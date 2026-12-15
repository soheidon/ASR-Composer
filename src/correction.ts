import { deriveSegmentStatus, type TranscriptDocument, type TranscriptSegment } from "./transcript";

/**
 * 補正根拠タイプ
 */
export type CorrectionEvidenceType = "dictionary" | "background" | "context";

/**
 * 補正根拠エントリー
 */
export interface CorrectionEvidence {
  type: CorrectionEvidenceType;
  sourceId?: string;
  description?: string;
}

/**
 * 用語辞書エントリー（Phase 2/3 Provider境界型）
 */
export interface CorrectionDictionaryEntry {
  id: string;
  canonical: string;
  variants: string[];
  category?: string;
  note?: string;
}

/**
 * プロンプト出力用に辞書 variants の四つ仮名ゆれ（づ↔ず、ぢ↔じ）を安全に展開する。
 * 元の表記順を維持し、重複を除去する。
 */
export function expandDictionaryVariantsForPrompt(variants: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const pushUnique = (value: string): void => {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };

  for (const raw of variants) {
    const base = raw.trim();
    if (!base) continue;
    pushUnique(base);

    if (/[づずぢじ]/.test(base)) {
      const toZuJi = base.replace(/づ/g, "ず").replace(/ぢ/g, "じ");
      const toDuDi = base.replace(/ず/g, "づ").replace(/じ/g, "ぢ");
      pushUnique(toZuJi);
      pushUnique(toDuDi);
    }
  }
  return result;
}

const BIGRAM_SPLIT_RE = /[\s,、。・/|()（）「」『』[\]]+/;

function extractBigrams(text: string): Set<string> {
  const bigrams = new Set<string>();
  const normalized = text.trim().toLowerCase();
  if (normalized.length < 2) return bigrams;
  for (const part of normalized.split(BIGRAM_SPLIT_RE)) {
    if (part.length < 2) continue;
    for (let i = 0; i <= part.length - 2; i++) {
      bigrams.add(part.slice(i, i + 2));
    }
  }
  return bigrams;
}

/**
 * 対象テキスト・前後文脈に関連性の高い辞書エントリを決定論的スコアリングで上位 maxEntries 件抽出する。
 * 元の dictionary 配列や CSV は変更しない。
 */
export function selectRelevantDictionaryEntries(
  dictionary: readonly CorrectionDictionaryEntry[],
  texts: readonly string[],
  maxEntries = 80
): CorrectionDictionaryEntry[] {
  if (maxEntries <= 0) {
    return [];
  }
  if (dictionary.length <= maxEntries) {
    return dictionary.slice();
  }

  const normalizedText = texts.join("\n").toLowerCase();
  if (!normalizedText.trim()) {
    return dictionary.slice(0, maxEntries);
  }

  const scored: Array<{ entry: CorrectionDictionaryEntry; index: number; score: number }> = [];

  for (let index = 0; index < dictionary.length; index++) {
    const entry = dictionary[index];
    let score = 0;

    const canonical = entry.canonical.trim().toLowerCase();
    if (canonical.length >= 1 && normalizedText.includes(canonical)) {
      score += 100;
    }

    const expandedVariants = expandDictionaryVariantsForPrompt(entry.variants);
    let matchedVariant = false;
    const termBigrams = extractBigrams(canonical);

    for (const rawVariant of expandedVariants) {
      const variant = rawVariant.trim().toLowerCase();
      if (!matchedVariant && variant.length >= 2 && normalizedText.includes(variant)) {
        score += 80;
        matchedVariant = true;
      }
      for (const bg of extractBigrams(variant)) {
        termBigrams.add(bg);
      }
    }

    let termBigramHits = 0;
    for (const bg of termBigrams) {
      if (normalizedText.includes(bg)) {
        termBigramHits++;
      }
    }
    score += Math.min(60, termBigramHits * 10);

    const metaBigrams = new Set<string>([
      ...extractBigrams(entry.note ?? ""),
      ...extractBigrams(entry.category ?? ""),
    ]);
    let metaBigramHits = 0;
    for (const bg of metaBigrams) {
      if (normalizedText.includes(bg)) {
        metaBigramHits++;
      }
    }
    score += Math.min(30, metaBigramHits * 5);

    if (score > 0) {
      scored.push({ entry, index, score });
    }
  }

  if (scored.length === 0) {
    return dictionary.slice(0, maxEntries);
  }

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
  return scored.slice(0, maxEntries).map((item) => item.entry);
}

/**
 * 背景情報コンテキスト（Phase 2/3 Provider境界型）
 */
export interface CorrectionContext {
  backgroundText: string;
  speakerNotes?: Record<string, string>;
}

/**
 * 外部/パース直後の補正提案候補型（LLM出力境界・IDなし）
 */
export interface ParsedProposalCandidate {
  segmentId: string;
  originalText: string;    // 提案生成時点の segment.text スナップショット
  correctedText: string;   // 補正後テキスト（採用時の正本データ）
  evidence: CorrectionEvidence[];
  explanation: string;
  confidence?: number;     // 0.0 - 1.0 (表示用メタデータ・自動採用には不使用)
}

/**
 * 内部で管理される信頼済み補正提案（一意IDを持つ）
 * ※ changes は含めず、originalText と correctedText を正本とする
 */
export interface CorrectionProposal extends ParsedProposalCandidate {
  id: string;              // アプリ側で付与された一意ID
}

/**
 * 補正モード（Correction Mode / 修正幅・5段階）
 * - minimal: 明白なASR誤認識・用語のみを最小限修正（原文構造をほぼ完全に維持）
 * - conservative: minimal に加え、確実性の高い同音異義語・表記ゆれ・最低限の句読点のみ補正
 * - standard: 文脈を考慮した高確度なASR誤認識補正（推奨デフォルト）
 * - moderate: standard に加え、明白な助詞脱落の補正や軽微な重複・言い直しの整理
 * - aggressive: 発話内容を維持しながら助詞脱落・言い直し・フィラー・軽微な語順も整理
 */
export type CorrectionMode = "minimal" | "conservative" | "standard" | "moderate" | "aggressive";
export const DEFAULT_CORRECTION_MODE: CorrectionMode = "standard";
export type CorrectionAdjustmentDirection = "stronger" | "gentler";

const CORRECTION_MODE_ORDER: readonly CorrectionMode[] = [
  "minimal",
  "conservative",
  "standard",
  "moderate",
  "aggressive",
];

/**
 * 現在の補正モードを1段階強め ("stronger") または控えめ ("gentler") に調整する。
 */
export function adjustCorrectionMode(
  mode: CorrectionMode,
  direction: CorrectionAdjustmentDirection,
): CorrectionMode {
  const idx = CORRECTION_MODE_ORDER.indexOf(mode);
  const baseIdx = idx >= 0 ? idx : CORRECTION_MODE_ORDER.indexOf(DEFAULT_CORRECTION_MODE);
  const nextIdx =
    direction === "stronger"
      ? Math.min(CORRECTION_MODE_ORDER.length - 1, baseIdx + 1)
      : Math.max(0, baseIdx - 1);
  return CORRECTION_MODE_ORDER[nextIdx];
}

/**
 * UI表示用差分構造
 */
export interface TextChange {
  from: string;
  to: string;
}

/**
 * 受信時バリデーションエラー
 */
export type ValidationErrorType =
  | "MISSING_SEGMENT"
  | "TARGET_SEGMENT_MISMATCH" // Context専用セグメントへの補正提案を拒否
  | "TEXT_MISMATCH"          // 受信時点で segment.text と不一致
  | "EMPTY_TEXT"
  | "NO_CHANGE"              // originalText === correctedText
  | "NUMERIC_CHANGE"         // 数値トークンのシーケンス・値改変を検出（数値保護ガード）
  | "MISSING_EVIDENCE"       // evidence が空配列または未指定
  | "BAD_EVIDENCE_TYPE"
  | "INVALID_CONFIDENCE";

/**
 * 受信時バリデーション警告（非ブロック）
 */
export type ValidationWarningType =
  | "LARGE_CHANGE"         // 編集距離・変更量が大きい
  | "AMBIGUOUS_OCCURRENCE";

export interface ValidationResult {
  valid: boolean;
  errors: ValidationErrorType[];
  warnings: ValidationWarningType[];
}

/**
 * Ollama エラー分類型
 */
export type OllamaErrorKind =
  | "ConnectionRefused"
  | "HttpStatusError"
  | "ModelNotFound"
  | "Timeout"
  | "MalformedOllamaPayload"
  | "JsonParseError"
  | "SchemaError";

export interface OllamaError {
  kind: OllamaErrorKind;
  message: string;
  statusCode?: number;
}

/**
 * 採用時 (Apply) エラー型
 */
export type ApplyProposalError =
  | "STALE"                // 提案生成後に本文が手動編集された
  | "MISSING_SEGMENT"
  | "INVALID_PROPOSAL";

export interface ApplyProposalResult {
  ok: boolean;
  error?: ApplyProposalError;
}

export interface CorrectionCompareHint {
  engine1Label?: string;
  engine1Text?: string;
  engine2Label?: string;
  engine2Text?: string;
}

/**
 * 補正リクエスト
 */
export interface CorrectionRequest {
  document: TranscriptDocument; // 常に参照分離されたクローン
  dictionary?: CorrectionDictionaryEntry[];
  context?: CorrectionContext;
  mode?: CorrectionMode;
  targetSegmentIds?: string[];
  adjustmentDirection?: CorrectionAdjustmentDirection;
  compareHints?: Record<string, CorrectionCompareHint>;
}

/**
 * 補正プロバイダー抽象インターフェース
 */
export interface CorrectionProvider {
  correct(
    request: CorrectionRequest,
    onProgress?: CorrectionProgressCallback
  ): Promise<CorrectionProposal[]>;
}

/**
 * ドキュメントやオブジェクトをディープクローンする
 */
export function cloneTranscriptDocument<T>(doc: T): T {
  return typeof structuredClone === "function"
    ? structuredClone(doc)
    : (JSON.parse(JSON.stringify(doc)) as T);
}


/**
 * Provider呼び出し前の境界関数。
 * エディター状態と参照共有されていない独立した CorrectionRequest を生成する。
 */
export function createCorrectionRequest(
  doc: TranscriptDocument,
  dictionary?: CorrectionDictionaryEntry[],
  context?: CorrectionContext,
  mode?: CorrectionMode
): CorrectionRequest {
  return {
    document: cloneTranscriptDocument(doc),
    dictionary: dictionary ? cloneTranscriptDocument(dictionary) : undefined,
    context: context ? cloneTranscriptDocument(context) : undefined,
    mode: mode ?? DEFAULT_CORRECTION_MODE,
  };
}

/**
 * HTML属性値用の安全なエスケープ関数
 * ダブルクォートやシングルクォートを含む危険文字（&, <, >, ", '）をすべてエスケープする。
 */
export function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * unknown 値をランタイムで検査し、安全な CorrectionEvidence オブジェクトであるか検証する
 */
export function parseCorrectionEvidence(value: unknown): CorrectionEvidence | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.type !== "string") {
    return null;
  }
  const sourceId = obj.sourceId === undefined ? undefined : typeof obj.sourceId === "string" ? obj.sourceId : null;
  if (sourceId === null) return null;

  const description = obj.description === undefined ? undefined : typeof obj.description === "string" ? obj.description : null;
  if (description === null) return null;

  return {
    type: obj.type as CorrectionEvidenceType,
    sourceId,
    description,
  };
}

export interface ParseRawProposalOptions {
  defaultOriginalTextBySegmentId?: ReadonlyMap<string, string>;
}

/**
 * unknown 値をランタイムで検査し、安全な ParsedProposalCandidate オブジェクト（IDなし）であるか検証する
 */
export function parseRawProposalCandidate(
  value: unknown,
  options?: ParseRawProposalOptions
): ParsedProposalCandidate | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const obj = value as Record<string, unknown>;

  if (
    typeof obj.segmentId !== "string" ||
    typeof obj.correctedText !== "string" ||
    typeof obj.explanation !== "string"
  ) {
    return null;
  }

  let originalText: string;
  if (typeof obj.originalText === "string") {
    originalText = obj.originalText;
  } else if (
    obj.originalText === undefined &&
    options?.defaultOriginalTextBySegmentId?.has(obj.segmentId)
  ) {
    originalText = options.defaultOriginalTextBySegmentId.get(obj.segmentId)!;
  } else {
    return null;
  }

  if (!Array.isArray(obj.evidence)) {
    return null;
  }

  const parsedEvidences: CorrectionEvidence[] = [];
  for (const ev of obj.evidence) {
    const parsed = parseCorrectionEvidence(ev);
    if (!parsed) {
      return null;
    }
    parsedEvidences.push(parsed);
  }

  let confidence: number | undefined = undefined;
  if (obj.confidence !== undefined) {
    if (typeof obj.confidence !== "number" || !Number.isFinite(obj.confidence)) {
      return null;
    }
    confidence = obj.confidence;
  }

  return {
    segmentId: obj.segmentId,
    originalText,
    correctedText: obj.correctedText,
    evidence: parsedEvidences,
    explanation: obj.explanation,
    confidence,
  };
}

/**
 * unknown 値（配列または { proposals: [...] }）を検査し、有効な候補リスト（IDなし）を抽出する
 */
export function parseRawProposalCandidates(
  value: unknown,
  options?: ParseRawProposalOptions
): {
  candidates: ParsedProposalCandidate[];
  discardedCount: number;
} {
  let list: unknown[];
  if (Array.isArray(value)) {
    list = value;
  } else if (typeof value === "object" && value !== null && Array.isArray((value as Record<string, unknown>).proposals)) {
    list = (value as Record<string, unknown>).proposals as unknown[];
  } else {
    throw new Error("プロポーザルデータが配列または { proposals: [...] } 形式ではありません。");
  }

  const candidates: ParsedProposalCandidate[] = [];
  let discardedCount = 0;

  for (const item of list) {
    const parsed = parseRawProposalCandidate(item, options);
    if (parsed) {
      candidates.push(parsed);
    } else {
      discardedCount++;
    }
  }

  return { candidates, discardedCount };
}

/**
 * 有効な ParsedProposalCandidate に一意な ID を付与して CorrectionProposal へ昇格させる
 */
export function promoteCandidateToProposal(
  candidate: ParsedProposalCandidate,
  idGenerator: () => string = () =>
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `prop-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
): CorrectionProposal {
  return {
    ...candidate,
    id: idGenerator(),
  };
}

/**
 * unknown 値をランタイムで検査し、安全な CorrectionProposal オブジェクトであるか検証する
 */
export function parseCorrectionProposal(value: unknown): CorrectionProposal | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.id !== "string" || obj.id.trim() === "") {
    return null;
  }

  const candidate = parseRawProposalCandidate(value);
  if (!candidate) return null;

  return {
    id: obj.id,
    ...candidate,
  };
}

/**
 * Providerレスポンス（unknown）全体を検査し、有効な CorrectionProposal のリストを返す
 * - トップレベルが配列でない場合はエラーをスロー
 * - 配列内の不正な proposal は破棄し、有効なものだけを抽出する
 */
export interface ParseProposalsResult {
  proposals: CorrectionProposal[];
  discardedCount: number;
}

export function parseCorrectionProposals(value: unknown): ParseProposalsResult {
  if (!Array.isArray(value)) {
    throw new Error("Providerレスポンスが配列形式ではありません。");
  }

  const proposals: CorrectionProposal[] = [];
  let discardedCount = 0;

  for (const item of value) {
    const parsed = parseCorrectionProposal(item);
    if (parsed) {
      proposals.push(parsed);
    } else {
      discardedCount++;
    }
  }

  return { proposals, discardedCount };
}

/**
 * 簡易diff導出関数（Phase 1仕様）
 * 先頭・末尾の共通部分（Common Prefix / Common Suffix）を除外して変化部分の { from, to } を抽出する。
 * ※ 複数箇所の変更を精密に分解するdiffではなく、1つのまとまりとして返す簡易diffです。
 * ※ Phase 1ではUTF-16インデックス単位で比較を行っています（サロゲートペア等の複雑な異体字処理はPhase 2以降で検討）。
 */
export function deriveTextChanges(originalText: string, correctedText: string): TextChange[] {
  if (originalText === correctedText) return [];
  let start = 0;
  while (
    start < originalText.length &&
    start < correctedText.length &&
    originalText[start] === correctedText[start]
  ) {
    start++;
  }
  let endOrig = originalText.length - 1;
  let endCorr = correctedText.length - 1;
  while (
    endOrig >= start &&
    endCorr >= start &&
    originalText[endOrig] === correctedText[endCorr]
  ) {
    endOrig--;
    endCorr--;
  }
  return [
    {
      from: originalText.slice(start, endOrig + 1),
      to: correctedText.slice(start, endCorr + 1),
    },
  ];
}

export type DiffOpType = "equal" | "delete" | "insert";

export interface DiffOp {
  type: DiffOpType;
  text: string;
}

export type DiffMode = "precise" | "coarse";

export interface ComputeDiffResult {
  ops: DiffOp[];
  mode: DiffMode;
}

export interface SideBySideDiffResult {
  originalHtml: string;
  correctedHtml: string;
  diffOps: DiffOp[];
  mode: DiffMode;
}

/**
 * LCS DP テーブルの最大セル数上限 (N * M)。
 * 200,000セル（例: 400文字 × 500文字 程度）以下の場合のみ精密LCSを実行する。
 * これを超える場合は同期描画のUIフリーズ・メモリ枯渇を防ぐため安全な O(N + M) フォールバックdiffに移行する。
 */
export const MAX_LCS_CELLS = 200_000;

/**
 * LCS DP 計算の片側最大書記素数上限。
 * 片側が2,000文字を超える場合はセル数に関わらずフォールバックdiffに移行する。
 */
export const MAX_LCS_GRAPHEMES = 2_000;

/**
 * 文字列を安全なGrapheme（書記素クラスタ）配列に分割する。
 * - Intl.Segmenter が利用可能な環境では ZWJ結合絵文字（👨‍👩‍👧‍👦）や異体字セレクタを完全保持
 * - フォールバック（または useIntlSegmenter=false）として Array.from(text) （Unicode code point単位）を使用
 */
export function splitGraphemes(
  text: string,
  useIntlSegmenter: boolean = true
): string[] {
  if (
    useIntlSegmenter &&
    typeof Intl !== "undefined" &&
    typeof (Intl as any).Segmenter === "function"
  ) {
    const segmenter = new (Intl as any).Segmenter(undefined, { granularity: "grapheme" });
    return Array.from(segmenter.segment(text), (s: any) => s.segment);
  }
  return Array.from(text);
}

/**
 * Unicode Grapheme 単位の文字シーケンスdiffを計算する。
 * - `splitGraphemes(text)` でサロゲートペアやZWJ結合絵文字を保護
 * - 先頭・末尾の共通部分（Common Prefix / Suffix）をO(min(n, m))でトリミングして高速化
 * - 制限チェック（MAX_LCS_CELLS, MAX_LCS_GRAPHEMES）:
 *   - 制限内: O(N*M) 精密LCS DPテーブルを構築し、複数箇所の離れた差分を精密抽出 (mode: "precise")
 *   - 制限超過: DPテーブルを一切割り当てず、中央部全体を1ブロックの置換として安全にフォールバック (mode: "coarse")
 * - 連続する同種操作（equal, delete, insert）をマージして出力
 */
export function computeCharacterDiff(
  originalText: string,
  correctedText: string,
  options?: {
    maxCells?: number;
    maxGraphemes?: number;
    useIntlSegmenter?: boolean;
  }
): ComputeDiffResult {
  const maxCells = options?.maxCells ?? MAX_LCS_CELLS;
  const maxGraphemes = options?.maxGraphemes ?? MAX_LCS_GRAPHEMES;
  const useIntl = options?.useIntlSegmenter ?? true;

  if (originalText === correctedText) {
    return {
      ops: originalText.length > 0 ? [{ type: "equal", text: originalText }] : [],
      mode: "precise",
    };
  }

  const origChars = splitGraphemes(originalText, useIntl);
  const corrChars = splitGraphemes(correctedText, useIntl);

  let prefixLen = 0;
  while (
    prefixLen < origChars.length &&
    prefixLen < corrChars.length &&
    origChars[prefixLen] === corrChars[prefixLen]
  ) {
    prefixLen++;
  }

  let suffixLen = 0;
  while (
    suffixLen < origChars.length - prefixLen &&
    suffixLen < corrChars.length - prefixLen &&
    origChars[origChars.length - 1 - suffixLen] === corrChars[corrChars.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const midOrig = origChars.slice(prefixLen, origChars.length - suffixLen);
  const midCorr = corrChars.slice(prefixLen, corrChars.length - suffixLen);

  const n = midOrig.length;
  const m = midCorr.length;

  const rawOps: DiffOp[] = [];

  if (prefixLen > 0) {
    rawOps.push({ type: "equal", text: origChars.slice(0, prefixLen).join("") });
  }

  let mode: DiffMode = "precise";

  if (n === 0 && m > 0) {
    rawOps.push({ type: "insert", text: midCorr.join("") });
  } else if (m === 0 && n > 0) {
    rawOps.push({ type: "delete", text: midOrig.join("") });
  } else if (n > 0 && m > 0) {
    const totalCells = n * m;

    // Hard Upper Bound Check: DP 配列アロケーション前に必ず判定
    if (n > maxGraphemes || m > maxGraphemes || totalCells > maxCells) {
      mode = "coarse"; // 安全なフォールバック (O(N+M) メモリ)
      rawOps.push({ type: "delete", text: midOrig.join("") });
      rawOps.push({ type: "insert", text: midCorr.join("") });
    } else {
      // DP テーブルの構築 (LCS)
      const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));

      for (let i = 1; i <= n; i++) {
        for (let j = 1; j <= m; j++) {
          if (midOrig[i - 1] === midCorr[j - 1]) {
            dp[i][j] = dp[i - 1][j - 1] + 1;
          } else {
            dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
          }
        }
      }

      // バックトラックで diff シーケンスを再構築
      let i = n;
      let j = m;
      const midOps: DiffOp[] = [];

      while (i > 0 || j > 0) {
        if (i > 0 && j > 0 && midOrig[i - 1] === midCorr[j - 1]) {
          midOps.push({ type: "equal", text: midOrig[i - 1] });
          i--;
          j--;
        } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
          midOps.push({ type: "insert", text: midCorr[j - 1] });
          j--;
        } else if (i > 0) {
          midOps.push({ type: "delete", text: midOrig[i - 1] });
          i--;
        }
      }

      midOps.reverse();
      rawOps.push(...midOps);
    }
  }

  if (suffixLen > 0) {
    rawOps.push({
      type: "equal",
      text: origChars.slice(origChars.length - suffixLen).join(""),
    });
  }

  // 連続する同種操作をマージ
  const mergedOps: DiffOp[] = [];
  for (const op of rawOps) {
    if (op.text.length === 0) continue;
    if (mergedOps.length > 0 && mergedOps[mergedOps.length - 1].type === op.type) {
      mergedOps[mergedOps.length - 1].text += op.text;
    } else {
      mergedOps.push({ ...op });
    }
  }

  return {
    ops: mergedOps,
    mode,
  };
}

/**
 * 補正前テキスト（proposal.originalText）と補正後テキスト（proposal.correctedText）の差分を抽出し、
 * 左右それぞれのHTML表示用文字列を生成する。
 * - computeCharacterDiff による Bounded Unicode-safe 文字シーケンスLCS diff
 * - 左右両方で HTML 特殊文字を厳格にエスケープ
 * - 変更・置換部分のみを <del class="diff-del">（左）と <ins class="diff-ins">（右）でハイライト
 * - 複数箇所の離れた変更もそれぞれの箇所で独立してハイライト
 */
export function renderSideBySideDiff(
  originalText: string,
  correctedText: string,
  options?: {
    maxCells?: number;
    maxGraphemes?: number;
    useIntlSegmenter?: boolean;
  }
): SideBySideDiffResult {
  const escape = (text: string) =>
    text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const { ops: diffOps, mode } = computeCharacterDiff(originalText, correctedText, options);

  let originalHtml = "";
  let correctedHtml = "";

  for (const op of diffOps) {
    const escapedText = escape(op.text);
    if (op.type === "equal") {
      originalHtml += escapedText;
      correctedHtml += escapedText;
    } else if (op.type === "delete") {
      originalHtml += `<del class="diff-del">${escapedText}</del>`;
    } else if (op.type === "insert") {
      correctedHtml += `<ins class="diff-ins">${escapedText}</ins>`;
    }
  }

  return {
    originalHtml,
    correctedHtml,
    diffOps,
    mode,
  };
}

/**
 * テキストから数値トークン列（アラビア数字・半角/全角・整数・小数・符号付き）を抽出・正規化する。
 * - 全角数字（０-９）-> 半角 (0-9)
 * - 全角ピリオド（．）-> 半角 (.)
 * - 全角カンマ（，）-> 半角 (,)
 * - 負号（－, −, –, —）-> 半角ハイフン (-)
 * - 正号（＋）-> 半角プラス (+)
 * - 正しい桁区切りカンマ (例: 1,000 / 12,345,678) のみ除去
 * - 不正な桁区切り (例: 1,2 / 12,34) は個別トークンとして分離し、結合・同一視しない
 * - parseFloat / Number 変換を一切行わず、文字列トークンとして厳密に比較（任意精度整数・小数の精度落ち防止）
 */
export function extractNumericTokens(text: string): string[] {
  if (!text) return [];

  // 1. 全角数字 (０-９) -> 半角 (0-9)
  let normalized = text.replace(/[０-９]/g, (s) =>
    String.fromCharCode(s.charCodeAt(0) - 0xfee0)
  );

  // 2. 全角ピリオド・全角カンマを半角化
  normalized = normalized
    .replace(/．/g, ".")
    .replace(/，/g, ",");

  // 3. 符号の正規化（ASCII '-' / '+' へ統一）
  // 負号: － (\uFF0D), − (\u2212), – (\u2013), — (\u2014) -> '-'
  normalized = normalized.replace(/[－−–—]/g, "-");
  // 正号: ＋ (\uFF0B) -> '+'
  normalized = normalized.replace(/＋/g, "+");

  // 4. 数値トークンの抽出
  // 優先順位:
  // 1) 符号付き 正しい桁区切り整数 + オプション小数 (例: -1,000.50, +12,345,678)
  // 2) 符号付き 通常整数 + オプション小数 (例: -123, 0.5, 9007199254740993)
  // 3) 符号付き 小数点始まり (例: -.5, +.05)
  const regex = /[+-]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)/g;
  const matches = normalized.match(regex);
  if (!matches) return [];

  return matches.map((m) => {
    // 正しい桁区切りカンマのみを除去して正規化文字列トークンとする
    if (m.includes(",")) {
      return m.replace(/,/g, "");
    }
    return m;
  });
}

const VALID_EVIDENCE_TYPES = new Set<CorrectionEvidenceType>(["dictionary", "background", "context"]);

/**
 * 提案候補の妥当性検証
 * @param candidate 検証対象の提案候補
 * @param segment 対象セグメント
 * @param allowedTargetSegmentIds 補正対象として許可されたセグメントIDの集合（Context専用セグメントへの提案を TARGET_SEGMENT_MISMATCH で拒否）
 */
export function validateProposalCandidate(
  candidate: ParsedProposalCandidate,
  segment: TranscriptSegment | undefined,
  allowedTargetSegmentIds?: Set<string>
): ValidationResult {
  const errors: ValidationErrorType[] = [];
  const warnings: ValidationWarningType[] = [];

  // 1. セグメント存在
  if (!segment) {
    errors.push("MISSING_SEGMENT");
    return { valid: false, errors, warnings };
  }

  // 2. チャンク内対象範囲外（コンテキスト専用セグメントへの提案）
  if (allowedTargetSegmentIds && !allowedTargetSegmentIds.has(candidate.segmentId)) {
    errors.push("TARGET_SEGMENT_MISMATCH");
  }

  // 3. 本文一致 (Stale / Mismatch)
  if (candidate.originalText !== segment.text) {
    errors.push("TEXT_MISMATCH");
  }

  // 4. 空文字
  if (!candidate.correctedText || candidate.correctedText.trim() === "") {
    errors.push("EMPTY_TEXT");
  }

  // 5. NO_CHANGE
  if (candidate.originalText === candidate.correctedText) {
    errors.push("NO_CHANGE");
  }

  // 6. NUMERIC_CHANGE (数値保護ガード: 値や順序が改変された提案を安全に排除)
  const origNumeric = extractNumericTokens(candidate.originalText);
  const corrNumeric = extractNumericTokens(candidate.correctedText);
  if (
    origNumeric.length !== corrNumeric.length ||
    origNumeric.some((token, idx) => token !== corrNumeric[idx])
  ) {
    errors.push("NUMERIC_CHANGE");
  }

  // 7. MISSING_EVIDENCE
  if (!Array.isArray(candidate.evidence) || candidate.evidence.length === 0) {
    errors.push("MISSING_EVIDENCE");
  } else {
    // 8. BAD_EVIDENCE_TYPE
    for (const ev of candidate.evidence) {
      if (!ev || !VALID_EVIDENCE_TYPES.has(ev.type)) {
        errors.push("BAD_EVIDENCE_TYPE");
        break;
      }
    }
  }

  // 9. INVALID_CONFIDENCE
  if (candidate.confidence !== undefined) {
    if (
      typeof candidate.confidence !== "number" ||
      !Number.isFinite(candidate.confidence) ||
      candidate.confidence < 0 ||
      candidate.confidence > 1
    ) {
      errors.push("INVALID_CONFIDENCE");
    }
  }

  // Warnings チェック (validの場合に評価)
  if (errors.length === 0) {
    // LARGE_CHANGE warning: 文字数差が20文字以上、または元テキストが10文字以上で変化比率50%超
    const lenDiff = Math.abs(candidate.correctedText.length - candidate.originalText.length);
    const origLen = candidate.originalText.length;
    if (lenDiff >= 20 || (origLen >= 10 && lenDiff / origLen >= 0.5)) {
      warnings.push("LARGE_CHANGE");
    }

    // AMBIGUOUS_OCCURRENCE: 簡易diffで得られた from が元テキスト内に2箇所以上出現する場合
    const changes = deriveTextChanges(candidate.originalText, candidate.correctedText);
    for (const ch of changes) {
      if (ch.from.length > 0) {
        const count = candidate.originalText.split(ch.from).length - 1;
        if (count > 1) {
          warnings.push("AMBIGUOUS_OCCURRENCE");
          break;
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * 提案の妥当性検証（CorrectionProposal / ParsedProposalCandidate 共通）
 */
export function validateProposal(
  proposal: CorrectionProposal,
  segment: TranscriptSegment | undefined,
  allowedTargetSegmentIds?: Set<string>
): ValidationResult {
  return validateProposalCandidate(proposal, segment, allowedTargetSegmentIds);
}

/**
 * 補正提案の採用
 * - Staleチェック: proposal.originalText !== segment.text なら "STALE" を返して中止
 * - 成功時: segment.text を更新、status を deriveSegmentStatus で 'edited' に更新
 * - segment.originalText は絶対に更新しない
 * - 同一セグメントの全提案をクリアする
 */
export function applyProposal(
  proposal: CorrectionProposal,
  currentDoc: TranscriptDocument,
  activeProposals: Map<string, CorrectionProposal[]>
): ApplyProposalResult {
  const segment = currentDoc.segments.find((s) => s.id === proposal.segmentId);
  if (!segment) {
    return { ok: false, error: "MISSING_SEGMENT" };
  }

  // Stale チェック: 提案作成後にユーザーが手動編集している場合は拒否
  if (proposal.originalText !== segment.text) {
    return { ok: false, error: "STALE" };
  }

  // バリデーションチェック
  const val = validateProposal(proposal, segment);
  if (!val.valid) {
    return { ok: false, error: "INVALID_PROPOSAL" };
  }

  // 採用反映
  segment.text = proposal.correctedText;
  segment.status = deriveSegmentStatus(segment); // 'edited'

  // 同一セグメントの全提案をクリア
  activeProposals.delete(segment.id);

  return { ok: true };
}

/**
 * 補正提案の却下
 * - 対象提案のみをアクティブリストから削除
 * - ドキュメントは一切不変
 */
export function rejectProposal(
  proposalId: string,
  segmentId: string,
  activeProposals: Map<string, CorrectionProposal[]>
): void {
  const current = activeProposals.get(segmentId);
  if (!current) return;

  const remaining = current.filter((p) => p.id !== proposalId);
  if (remaining.length === 0) {
    activeProposals.delete(segmentId);
  } else {
    activeProposals.set(segmentId, remaining);
  }
}

/**
 * 補正実行の進捗フェーズ
 */
export type CorrectionProgressPhase = "starting" | "running" | "completed";

/**
 * 統一進捗データ構造 (Correction Execution Layer主導・Provider非依存)
 */
export interface CorrectionProgress {
  /** 実行フェーズ */
  phase: CorrectionProgressPhase;
  /** 現在処理中のチャンク番号 (1-based, starting/completed時はnull) */
  currentChunk: number | null;
  /** 完了済みチャンク数 */
  completedChunks: number;
  /** 全チャンク数 (starting時はnull、0 segment時は0、running/completed時はProvider等の値) */
  totalChunks: number | null;
  /** 完了済みセグメント数 */
  completedSegments: number;
  /** 全補正対象セグメント数 */
  totalSegments: number;
  /** 進捗率 (0〜100 の整数) */
  percentage: number;
  /** 現在の対象セグメント開始位置 (1-based, targetSegmentsのみ、running時以外はnull) */
  segmentStart: number | null;
  /** 現在の対象セグメント終了位置 (1-based, targetSegmentsのみ、running時以外はnull) */
  segmentEnd: number | null;
}

export type CorrectionProgressCallback = (progress: CorrectionProgress) => void;

/**
 * CorrectionProgress オブジェクトを安全に生成するヘルパー関数
 */
export function createCorrectionProgress(params: {
  phase: CorrectionProgressPhase;
  currentChunk?: number | null;
  completedChunks: number;
  totalChunks?: number | null;
  completedSegments: number;
  totalSegments: number;
  segmentStart?: number | null;
  segmentEnd?: number | null;
}): CorrectionProgress {
  const {
    phase,
    currentChunk = null,
    completedChunks,
    totalChunks = null,
    completedSegments,
    totalSegments,
    segmentStart = null,
    segmentEnd = null,
  } = params;

  let percentage = 0;
  if (phase === "completed" || totalSegments === 0) {
    percentage = 100;
  } else if (totalSegments > 0) {
    percentage = Math.floor((completedSegments / totalSegments) * 100);
  }

  return {
    phase,
    currentChunk: phase === "running" ? (currentChunk ?? null) : null,
    completedChunks,
    totalChunks: phase === "starting" ? (totalChunks ?? null) : (totalChunks ?? null),
    completedSegments,
    totalSegments,
    percentage,
    segmentStart: phase === "running" ? (segmentStart ?? null) : null,
    segmentEnd: phase === "running" ? (segmentEnd ?? null) : null,
  };
}

/**
 * CorrectionProgress オブジェクトを人間が読みやすい文字列にフォーマットする
 */
export function formatCorrectionProgress(p: CorrectionProgress): string {
  if (p.phase === "starting") {
    return "準備中... 0%";
  }
  if (p.phase === "completed") {
    return "完了 (100%)";
  }
  if (p.currentChunk != null && p.totalChunks != null && p.segmentStart != null && p.segmentEnd != null) {
    return `Batch ${p.currentChunk}/${p.totalChunks} (${p.segmentStart}–${p.segmentEnd}) ${p.percentage}%`;
  }
  if (p.currentChunk != null && p.totalChunks != null) {
    return `Batch ${p.currentChunk}/${p.totalChunks} ${p.percentage}%`;
  }
  return `${p.percentage}%`;
}

/**
 * Phase 1 Mock Provider（決定論的 fixture 返却）
 */
export class MockCorrectionProvider implements CorrectionProvider {
  private fixtures: CorrectionProposal[];

  constructor(fixtures: CorrectionProposal[] = []) {
    this.fixtures = fixtures;
  }

  async correct(
    request: CorrectionRequest,
    onProgress?: CorrectionProgressCallback
  ): Promise<CorrectionProposal[]> {
    const validSegmentIds = new Set(request.document.segments.map((s) => s.id));
    const totalSegs = request.document.segments.length;
    if (onProgress && totalSegs > 0) {
      onProgress(
        createCorrectionProgress({
          phase: "running",
          currentChunk: 1,
          completedChunks: 1,
          totalChunks: 1,
          completedSegments: totalSegs,
          totalSegments: totalSegs,
          segmentStart: 1,
          segmentEnd: totalSegs,
        })
      );
    }
    return this.fixtures.filter((f) => validSegmentIds.has(f.segmentId));
  }
}

export interface RunCorrectionOptions {
  document: TranscriptDocument;
  provider: CorrectionProvider;
  dictionary?: CorrectionDictionaryEntry[];
  context?: CorrectionContext;
  mode?: CorrectionMode;
  isCancelled?: () => boolean;
  onProgress?: CorrectionProgressCallback;
}

export type RunCorrectionResult =
  | { status: "success"; proposals: Map<string, CorrectionProposal[]> }
  | { status: "cancelled" };

export async function runCorrectionForDocument(
  options: RunCorrectionOptions,
  onSuccess?: (proposals: Map<string, CorrectionProposal[]>) => void,
): Promise<RunCorrectionResult> {
  const { document, provider, dictionary, context, mode, isCancelled = () => false, onProgress } = options;
  if (isCancelled()) {
    return { status: "cancelled" };
  }

  const totalSegments = document.segments.length;

  // 0セグメントドキュメントの場合: Providerを呼ばずクリーンに即座成功
  if (totalSegments === 0) {
    if (onProgress && !isCancelled()) {
      onProgress(
        createCorrectionProgress({
          phase: "completed",
          completedChunks: 0,
          totalChunks: 0,
          completedSegments: 0,
          totalSegments: 0,
        })
      );
    }
    const emptyMap = new Map<string, CorrectionProposal[]>();
    if (onSuccess && !isCancelled()) {
      onSuccess(emptyMap);
    }
    return { status: "success", proposals: emptyMap };
  }

  // 開始進捗通知 (phase: 'starting') - Provider固有のchunkingは推測せず totalChunks: null
  if (onProgress && !isCancelled()) {
    onProgress(
      createCorrectionProgress({
        phase: "starting",
        completedChunks: 0,
        totalChunks: null,
        completedSegments: 0,
        totalSegments,
      })
    );
  }

  let lastReportedTotalChunks: number | null = null;
  let lastReportedCompletedChunks = 0;

  const wrappedOnProgress: CorrectionProgressCallback | undefined = onProgress
    ? (progress: CorrectionProgress) => {
        if (progress.totalChunks != null) {
          lastReportedTotalChunks = progress.totalChunks;
        }
        lastReportedCompletedChunks = progress.completedChunks;
        onProgress(progress);
      }
    : undefined;

  const request = createCorrectionRequest(document, dictionary, context, mode);
  const proposals = await provider.correct(request, wrappedOnProgress);

  if (isCancelled()) {
    return { status: "cancelled" };
  }

  const validProposalsMap = new Map<string, CorrectionProposal[]>();
  for (const prop of proposals) {
    const seg = document.segments.find((s) => s.id === prop.segmentId);
    const val = validateProposal(prop, seg);
    if (val.valid) {
      const existing = validProposalsMap.get(prop.segmentId) || [];
      if (!existing.some((p) => p.id === prop.id)) {
        existing.push(prop);
        validProposalsMap.set(prop.segmentId, existing);
      }
    }
  }

  if (isCancelled()) {
    return { status: "cancelled" };
  }

  // 完了進捗通知 (phase: 'completed')
  if (onProgress && !isCancelled()) {
    const finalTotalChunks = lastReportedTotalChunks ?? (totalSegments > 0 ? 1 : 0);
    onProgress(
      createCorrectionProgress({
        phase: "completed",
        completedChunks: lastReportedCompletedChunks || finalTotalChunks,
        totalChunks: finalTotalChunks,
        completedSegments: totalSegments,
        totalSegments,
      })
    );
  }

  if (onSuccess) {
    onSuccess(validProposalsMap);
  }

  return { status: "success", proposals: validProposalsMap };
}


