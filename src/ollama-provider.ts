import {
  type CorrectionProposal,
  type CorrectionProvider,
  type CorrectionRequest,
  type CorrectionCompareHint,
  type CorrectionDictionaryEntry,
  type CorrectionContext,
  type CorrectionMode,
  type CorrectionAdjustmentDirection,
  DEFAULT_CORRECTION_MODE,
  expandDictionaryVariantsForPrompt,
  selectRelevantDictionaryEntries,
  type CorrectionProgressCallback,
  createCorrectionProgress,
  parseRawProposalCandidates,
  validateProposalCandidate,
  promoteCandidateToProposal,
} from "./correction";
import type { TranscriptSegment } from "./transcript";
import { appendAppLog } from "./app-log";

export const CHUNK_SIZE = 15;
export const CONTEXT_BEFORE = 2;
export const CONTEXT_AFTER = 2;
export const CONTEXT_BEFORE_SEGMENT = 5;
export const CONTEXT_AFTER_SEGMENT = 5;

export interface OllamaModelExecutionProfile {
  /** Ollama が think: false を無視して思考出力し、think: "low" 等も拒否するモデルでは未送信にする */
  omitThink: boolean;
  /** 既定のタイムアウト秒数 */
  timeoutSecs: number;
  /** 既定の num_predict（思考トークン＋JSON本文の合算枠） */
  numPredict: number;
  /** 既定の 1 バッチあたりセグメント数 */
  chunkSize: number;
}

export function isLlmJp42ThinkingModel(model: string): boolean {
  return model.trim().toLowerCase().includes("llm-jp-4.2-8b-thinking");
}

export function resolveOllamaModelExecutionProfile(
  model: string,
): OllamaModelExecutionProfile | null {
  if (isLlmJp42ThinkingModel(model)) {
    return {
      omitThink: true,
      timeoutSecs: 1800,
      numPredict: 4096,
      chunkSize: 5,
    };
  }
  return null;
}

/**
 * Ollama Structured Outputs (JSON Schema)
 */
export const OLLAMA_PROPOSAL_SCHEMA = {
  type: "object",
  properties: {
    proposals: {
      type: "array",
      items: {
        type: "object",
        properties: {
          segmentId: { type: "string" },
          correctedText: { type: "string" },
          evidence: {
            type: "array",
            items: {
              type: "object",
              properties: {
                type: { type: "string", enum: ["dictionary", "background", "context"] },
                sourceId: { type: "string" },
                description: { type: "string" },
              },
              required: ["type"],
              additionalProperties: false,
            },
          },
          explanation: { type: "string" },
          confidence: { type: "number" },
        },
        required: ["segmentId", "correctedText", "evidence", "explanation"],
        additionalProperties: false,
      },
    },
  },
  required: ["proposals"],
  additionalProperties: false,
};

/**
 * 5段階修正幅に応じた補正モードディレクティブを返す（1エンジン・2エンジン比較共通）。
 */
export function buildCorrectionModeDirective(
  mode: CorrectionMode = DEFAULT_CORRECTION_MODE,
): string {
  const modeDirectives: Record<CorrectionMode, string> = {
    minimal: `【補正モード: 最小修正 (minimal)】
- 目的: 原文の構造・口語性を完全に維持し、ASRとしての明白な誤認識・固有名詞・専門用語・辞書合致語句のみを最小限修正します。
- 許可: 明白なASR誤変換、固有名詞、専門用語、用語辞書に基づく正式表記への訂正、明白な表記誤り、最低限の句読点。
- 禁止: 言い換え、助詞の補完、フィラーの削除、文の再構成、文体改善。`,

    conservative: `【補正モード: 控えめ (conservative)】
- 目的: 原文の表現とリズムを保ちつつ、前後文脈から確実性の高い同音異義語・表記ゆれ・最低限の句読点を補正します。
- 許可: 最小修正の全内容、前後文脈から明白な同音異義語・漢字変換誤り・表記ゆれの是正、最低限の読点・句点の補完。
- 禁止: 助詞の補完・変更、フィラーの削除、文の再構成、言い換え、文体改善。`,

    standard: `【補正モード: 標準 (standard)】
- 目的: 意味と口語表現を忠実に維持しながら、前後文脈から確実性の高いASR誤認識を訂正します。
- 許可: 最小修正・控えめの全内容、前後文脈に基づく高確度な誤認識補正、自然な句読点、ごく軽微な文法的不自然さの修正。
- 禁止: 要約、発話外の情報の追加、積極的な書き換え、不要なフィラー削除。`,

    moderate: `【補正モード: やや積極 (moderate)】
- 目的: 発話内容と口語ニュアンスを維持しながら、明白な助詞脱落や軽微な重複・言い直しを整えて読みやすくします。
- 許可: 標準の全内容、明白な助詞脱落の補正、明らかな語の重複・言い直しの整理。
- 禁止: 新事実の生成、要約、大幅なフィラー削除、語順の大きな組み替え、敬体/常体の全面変換。`,

    aggressive: `【補正モード: 積極修正 (aggressive)】
- 目的: 発話内容そのものを維持しながら、助詞の脱落や言い直し・重複を整理し、読みやすさを向上させます。
- 許可: やや積極の全内容、明白なフィラーの整理、軽微な語順整理。
- 禁止: 新事実の生成、要約、発話外の内容補完、専門的推論による加筆、敬体/常体の全面変換。`,
  };

  return modeDirectives[mode] || modeDirectives.standard;
}

/**
 * 補正モードおよびグローバル安全ポリシーに基づくシステムプロンプトを構築する（Pure Function）。
 */
export function buildSystemPrompt(
  mode: CorrectionMode = DEFAULT_CORRECTION_MODE,
  adjustmentDirection?: CorrectionAdjustmentDirection,
): string {
  const directive = buildCorrectionModeDirective(mode);

  const contextGuidance =
    "【参照コンテキスト（前・後）】は同じ会話の連続した前後最大5件の発話です。前後の話題・指示語・同音異義語・話者の流れを必ず読み取った上で対象セグメントを補正してください（ただし提案出力は対象セグメントのみ）。";

  const directionDirective =
    adjustmentDirection === "stronger"
      ? `\n\n【個別再補正方針: 強め補正 (stronger)】
- ${contextGuidance}
- 現在の正本文は1次補正で文脈に反する誤変換になっている可能性があるため、各行に付記された [原文]・[比較（他エンジン候補）]・【参照コンテキスト（前・後）】の会話の流れを必ず照合してください。
- 対象セグメントの前後文脈・用語辞書・背景情報を最大限に活用し、見落とされた同音異義語・専門用語・助詞脱落・会話の流れとして不自然な言い回しをより踏み込んで精査・補正してください（Global Safety Rules の捏造・要約・数値改変禁止は厳格遵守）。`
      : adjustmentDirection === "gentler"
        ? `\n\n【個別再補正方針: 控えめ補正 (gentler)】
- ${contextGuidance}
- 現在の正本文が1次補正で文脈に反する誤変換になっている場合は、[原文]・[比較（他エンジン候補）]・【参照コンテキスト（前・後）】を照合して自然な元の表現または適切な候補へ戻してください。
- 補正のしすぎを避け、対象セグメントの口語性・元の言い回しを極力維持してください。明白なASR誤認識・固有名詞のみを最小限に補正し、言い換えや不要な整形は行わないでください。`
        : "";

  return `あなたは音声認識（ASR）誤認識補正エンジンです。
【対象セグメント (Target Segments)】のテキストに含まれる音声認識の誤りを補正してください。

${directive}${directionDirective}

【Global Safety Rules（全モード共通・厳格遵守）】
1. 発話内容の忠実維持: 発話に存在しない新事実・情報・推測を追加しないでください（創作・捏造・ハルシネーションの厳禁）。
2. 要約・省略の禁止: 原文の要約や発話内容の省略を行わないでください。
3. セグメント構造の維持: セグメントの結合・分割・ID変更を行わず、入力された segmentId と 1:1 で対応する proposal を出力してください。
4. 話し言葉のニュアンス維持: 「〜じゃなくて」「〜なんですけど」等の口語表現を勝手に書き言葉へ変えたり、敬体/常体を全面統一しないでください。
5. 参照コンテキストの保護: 【参照コンテキスト (Reference Context)】のセグメントは文脈理解のためだけに参照し、絶対に proposal を出力しないでください。
6. 背景情報の扱い: 背景情報（background.txt / 話者メモ）に記載されているだけの事実を発話へ勝手に追加しないでください。
7. 数値表記の維持: 原文中の算用数字と漢数字の表記形式（例:「2年生」「八十八か所」「78番」）を勝手に相互変換しないでください。

【コンテキストの権威性 (Authority Hierarchy)】
1. 対象セグメントの原文: 発話内容そのもの（最優先の正本）。
2. 用語辞書 (dictionary): 正式表記を判断する強い補助根拠（ただし発話にない語の無差別挿入は禁止）。
3. 背景情報 (background): 候補選択・専門領域理解のための弱い文脈情報。
4. 参照コンテキスト (context): 前後文脈理解のみ（補正対象外）。

【用語辞書の優先適用ルール】
- 修正幅（minimal / conservative / standard 等）に関わらず、発話中に用語辞書の正式表記（canonical）・誤読/表記ゆれ（variants、および づ/ず・ぢ/じ の音韻ゆれ）に一致する語、または同音異字・漢字誤変換（例:「打たず」→「宇多津」、「青野山」→「青ノ山」、「猪熊源一郎」→「猪熊弦一郎」、「富隈」→「富熊」）が含まれ、前後の話題・地名・文脈と整合する場合は、元の漢字が文として自然に見えても用語辞書の正式表記へ最優先で置換してください。
- 複合固有名詞（最長一致）と誤挿入助詞の吸収: 辞書に複合固有名詞（例:「イオンタウン宇多津」「宇多津臨海公園」等）が存在し、ASR が語の途中に不要な助詞（「を」「の」等）を誤挿入して分断している場合（例:「イオンタウンを打たずで」）は、部分置換（「イオンタウンを宇多津で」）にとどめず不要な助詞を取り除いて複合固有名詞の canonical（「イオンタウン宇多津で」）へ統合してください。
- 既存正表記の保護と厳密転写: 原文に既に辞書の正式表記（例:「宇多津町」）が正しく含まれている箇所を別の漢字や混成表記（例:「宇打津町」）へ改変しないでください。置換時は必ず辞書の canonical を一字一句そのまま転写してください。

【根拠 (evidence)】
- dictionary: 用語辞書に合致する表記
- background: 背景情報・登壇者メモに合致する表記
- context: 前後文脈から明らかな誤認識

指定された JSON Schema に従った JSON オブジェクトのみを出力してください。`;
}

/**
 * 後方互換用デフォルトシステムプロンプト
 */
export const OLLAMA_CORRECTION_SYSTEM_PROMPT = buildSystemPrompt("standard");

function formatPromptSegmentLine(
  seg: TranscriptSegment,
  compareHints?: Record<string, CorrectionCompareHint>,
): string {
  const speaker = seg.speaker ? ` [${seg.speaker}]` : "";
  const extras: string[] = [];
  if (seg.originalText && seg.originalText !== seg.text) {
    extras.push(`原文: ${seg.originalText}`);
  }
  const hint = compareHints?.[seg.id];
  if (hint) {
    const compareParts: string[] = [];
    if (hint.engine1Text) {
      compareParts.push(`${hint.engine1Label || "エンジン1"}: ${hint.engine1Text}`);
    }
    if (hint.engine2Text) {
      compareParts.push(`${hint.engine2Label || "エンジン2"}: ${hint.engine2Text}`);
    }
    if (compareParts.length > 0) {
      extras.push(`比較: ${compareParts.join(" / ")}`);
    }
  }
  const suffix = extras.length > 0 ? ` (${extras.join(" | ")})` : "";
  return `- (ID: ${seg.id})${speaker} ${seg.text}${suffix}`;
}

/**
 * チャンク単位のユーザープロンプトを構築する
 */
export function buildChunkUserPrompt(
  targetSegments: TranscriptSegment[],
  contextBefore: TranscriptSegment[],
  contextAfter: TranscriptSegment[],
  dictionary?: CorrectionDictionaryEntry[],
  context?: CorrectionContext,
  compareHints?: Record<string, CorrectionCompareHint>,
): string {
  const parts: string[] = [];

  if (dictionary && dictionary.length > 0) {
    const chunkTexts: string[] = [];
    for (const seg of [...contextBefore, ...targetSegments, ...contextAfter]) {
      if (seg.text) chunkTexts.push(seg.text);
      if (seg.originalText && seg.originalText !== seg.text) chunkTexts.push(seg.originalText);
      const hint = compareHints?.[seg.id];
      if (hint?.engine1Text) chunkTexts.push(hint.engine1Text);
      if (hint?.engine2Text) chunkTexts.push(hint.engine2Text);
    }
    const relevantDictionary = selectRelevantDictionaryEntries(dictionary, chunkTexts);
    if (relevantDictionary.length > 0) {
      parts.push("【用語辞書（正式表記の強い補助根拠・背景情報より優先）】");
      for (const entry of relevantDictionary) {
        const expanded = expandDictionaryVariantsForPrompt(entry.variants);
        const vars = expanded.length > 0 ? ` (誤読/表記ゆれ: ${expanded.join(", ")})` : "";
        const note = entry.note ? ` [注記: ${entry.note}]` : "";
        parts.push(`- 正式表記: ${entry.canonical}${vars}${note}`);
      }
      parts.push("");
    }
  }

  if (context && context.backgroundText.trim().length > 0) {
    parts.push("【背景情報（文脈理解のみ・発話外の事実追加禁止）】");
    parts.push(context.backgroundText.trim());
    if (context.speakerNotes && Object.keys(context.speakerNotes).length > 0) {
      parts.push("【話者情報】");
      for (const [speaker, note] of Object.entries(context.speakerNotes)) {
        parts.push(`- ${speaker}: ${note}`);
      }
    }
    parts.push("");
  }

  if (contextBefore.length > 0) {
    parts.push("【参照コンテキスト（前・補正対象外）】");
    for (const seg of contextBefore) {
      parts.push(formatPromptSegmentLine(seg, compareHints));
    }
    parts.push("");
  }

  parts.push("【対象セグメント（補正対象）】");
  for (const seg of targetSegments) {
    parts.push(formatPromptSegmentLine(seg, compareHints));
  }
  parts.push("");

  if (contextAfter.length > 0) {
    parts.push("【参照コンテキスト（後・補正対象外）】");
    for (const seg of contextAfter) {
      parts.push(formatPromptSegmentLine(seg, compareHints));
    }
    parts.push("");
  }

  return parts.join("\n");
}

export const DEFAULT_NUM_PREDICT = 4096;
export const DEFAULT_NUM_CTX = 8192;

export type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export interface OllamaCorrectionProviderConfig {
  providerId?: string;
  baseUrl?: string;
  model?: string;
  reasoningEffort?: string;
  thinkingMode?: string;
  timeoutSecs?: number;
  numCtx?: number;
  numPredict?: number;
  think?: boolean;
  invokeTauri?: InvokeFn;
  idGenerator?: () => string;
  isCancelled?: () => boolean;
}

export class OllamaCorrectionProvider implements CorrectionProvider {
  private providerId: string;
  private baseUrl: string;
  private model: string;
  private reasoningEffort?: string;
  private thinkingMode?: string;
  private timeoutSecs: number;
  private numCtx: number;
  private numPredict: number;
  private think: boolean;
  private omitThink: boolean;
  private chunkSize: number;
  private invokeTauriFn?: InvokeFn;
  private idGenerator: () => string;
  private isCancelledFn?: () => boolean;

  constructor(config: OllamaCorrectionProviderConfig = {}) {
    this.providerId = config.providerId || "ollama";
    this.baseUrl = config.baseUrl || "http://localhost:11434";
    this.model = config.model || "qwen2.5:7b";
    this.reasoningEffort = config.reasoningEffort;
    this.thinkingMode = config.thinkingMode;
    const profile =
      this.providerId === "ollama" ? resolveOllamaModelExecutionProfile(this.model) : null;
    this.timeoutSecs = config.timeoutSecs ?? profile?.timeoutSecs ?? 120;
    this.numCtx = config.numCtx ?? DEFAULT_NUM_CTX;
    this.numPredict = config.numPredict ?? profile?.numPredict ?? DEFAULT_NUM_PREDICT;
    this.think = config.think ?? false;
    this.omitThink = profile?.omitThink ?? false;
    this.chunkSize = profile?.chunkSize ?? CHUNK_SIZE;
    this.invokeTauriFn = config.invokeTauri;
    this.isCancelledFn = config.isCancelled;
    this.idGenerator =
      config.idGenerator ||
      (() =>
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `prop-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`);
  }

  private async callTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    if (this.invokeTauriFn) {
      return this.invokeTauriFn<T>(cmd, args);
    }
    const globalTauri = (window as unknown as { __TAURI_INTERNALS__?: { invoke: InvokeFn } })
      ?.__TAURI_INTERNALS__;
    if (globalTauri?.invoke) {
      return globalTauri.invoke<T>(cmd, args);
    }
    throw new Error("Tauri環境が利用できません。");
  }

  async correct(
    request: CorrectionRequest,
    onProgress?: CorrectionProgressCallback
  ): Promise<CorrectionProposal[]> {
    const segments = request.document.segments;
    if (segments.length === 0) {
      return [];
    }

    const allProposals: CorrectionProposal[] = [];
    const allSegmentsMap = new Map(segments.map((s) => [s.id, s]));

    const mode = request.mode ?? DEFAULT_CORRECTION_MODE;
    const systemPrompt = buildSystemPrompt(mode, request.adjustmentDirection);

    interface ChunkPlan {
      targetSegments: TranscriptSegment[];
      contextBefore: TranscriptSegment[];
      contextAfter: TranscriptSegment[];
      segmentStart: number;
      segmentEnd: number;
    }

    const chunks: ChunkPlan[] = [];
    if (request.targetSegmentIds !== undefined) {
      const requestedSet = new Set(request.targetSegmentIds);
      const matchedIndices: number[] = [];
      for (let i = 0; i < segments.length; i++) {
        if (requestedSet.has(segments[i].id)) {
          matchedIndices.push(i);
        }
      }
      if (matchedIndices.length === 0) {
        return [];
      }
      const firstIdx = matchedIndices[0];
      const lastIdx = matchedIndices[matchedIndices.length - 1];
      const matchedSet = new Set(matchedIndices);
      const targetSegments = matchedIndices.map((idx) => segments[idx]);
      const contextBefore = segments
        .slice(Math.max(0, firstIdx - CONTEXT_BEFORE_SEGMENT), firstIdx)
        .filter((_, offset) => {
          const origIdx = Math.max(0, firstIdx - CONTEXT_BEFORE_SEGMENT) + offset;
          return !matchedSet.has(origIdx);
        });
      const contextAfter = segments
        .slice(lastIdx + 1, Math.min(segments.length, lastIdx + 1 + CONTEXT_AFTER_SEGMENT))
        .filter((_, offset) => !matchedSet.has(lastIdx + 1 + offset));
      chunks.push({
        targetSegments,
        contextBefore,
        contextAfter,
        segmentStart: firstIdx + 1,
        segmentEnd: lastIdx + 1,
      });
    } else {
      const totalChunks = Math.ceil(segments.length / this.chunkSize);
      for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
        const targetStart = chunkIdx * this.chunkSize;
        const targetEnd = Math.min((chunkIdx + 1) * this.chunkSize, segments.length);
        chunks.push({
          targetSegments: segments.slice(targetStart, targetEnd),
          contextBefore: segments.slice(Math.max(0, targetStart - CONTEXT_BEFORE), targetStart),
          contextAfter: segments.slice(targetEnd, Math.min(segments.length, targetEnd + CONTEXT_AFTER)),
          segmentStart: targetStart + 1,
          segmentEnd: targetEnd,
        });
      }
    }

    const totalChunks = chunks.length;
    const totalTargetSegments = chunks.reduce((sum, c) => sum + c.targetSegments.length, 0);
    let completedSegments = 0;

    for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
      // チャンク送信前のキャンセル確認
      if (this.isCancelledFn?.()) {
        break;
      }

      const plan = chunks[chunkIdx];
      const { targetSegments, contextBefore, contextAfter, segmentStart, segmentEnd } = plan;

      // バッチ送信前の進捗通知 (phase: 'running', percentageは前バッチまでの完了率)
      if (onProgress && !this.isCancelledFn?.()) {
        onProgress(
          createCorrectionProgress({
            phase: "running",
            currentChunk: chunkIdx + 1,
            completedChunks: chunkIdx,
            totalChunks,
            completedSegments,
            totalSegments: totalTargetSegments,
            segmentStart,
            segmentEnd,
          })
        );
      }

      const allowedTargetIds = new Set(targetSegments.map((s) => s.id));

      const userPrompt = buildChunkUserPrompt(
        targetSegments,
        contextBefore,
        contextAfter,
        request.dictionary,
        request.context,
        request.compareHints,
      );

      const messages = [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ];

      const rawResponse =
        this.providerId === "ollama"
          ? await this.callTauri<unknown>("call_ollama_chat", {
              input: {
                baseUrl: this.baseUrl,
                model: this.model,
                messages,
                format: OLLAMA_PROPOSAL_SCHEMA,
                options: {
                  temperature: 0,
                  num_ctx: this.numCtx,
                  num_predict: this.numPredict,
                },
                ...(this.omitThink ? {} : { think: this.think }),
                timeoutSecs: this.timeoutSecs,
              },
            })
          : await this.callTauri<unknown>("call_correction_llm", {
              input: {
                providerId: this.providerId,
                model: this.model,
                baseUrl: this.baseUrl || undefined,
                reasoningEffort: this.reasoningEffort,
                thinkingMode: this.thinkingMode,
                messages,
                jsonSchema: OLLAMA_PROPOSAL_SCHEMA,
                timeoutSecs: this.timeoutSecs,
              },
            });

      // チャンク受信後のキャンセル確認
      if (this.isCancelledFn?.()) {
        break;
      }

      // レスポンスから message.content (string) およびメタデータを安全に抽出
      let contentStr: string;
      let doneReason: string | undefined;
      let evalCount: number | undefined;
      let promptEvalCount: number | undefined;

      if (typeof rawResponse === "object" && rawResponse !== null) {
        const respObj = rawResponse as Record<string, unknown>;
        if (typeof respObj.done_reason === "string") {
          doneReason = respObj.done_reason;
        }
        if (typeof respObj.eval_count === "number") {
          evalCount = respObj.eval_count;
        }
        if (typeof respObj.prompt_eval_count === "number") {
          promptEvalCount = respObj.prompt_eval_count;
        }

        if ("content" in respObj && typeof respObj.content === "string") {
          contentStr = respObj.content;
        } else if ("message" in respObj) {
          const msg = (respObj as { message?: { content?: unknown } }).message;
          if (typeof msg?.content === "string") {
            contentStr = msg.content;
          } else {
            throw new Error("Ollamaレスポンスの message.content が文字列ではありません。");
          }
        } else {
          throw new Error("Ollamaレスポンスの形式が不正です。");
        }
      } else if (typeof rawResponse === "string") {
        contentStr = rawResponse;
      } else {
        throw new Error("Ollamaレスポンスの形式が不正です。");
      }

      // デバッグメタデータログ（プライバシー保護のため本文データは出力しない）
      console.debug("[OllamaCorrectionProvider] Chunk response metadata:", {
        chunk: `${chunkIdx + 1}/${totalChunks}`,
        doneReason,
        evalCount,
        promptEvalCount,
        contentLength: contentStr.length,
      });

      // JSON パース & 切断エラー診断
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(contentStr);
      } catch (e) {
        const parseMsg = e instanceof Error ? e.message : String(e);
        if (doneReason === "length") {
          throw new Error(
            `モデル出力が上限に達して途中で切断されました (done_reason: length, eval_count: ${evalCount ?? "unknown"})`
          );
        }
        if (
          parseMsg.includes("Unexpected end of JSON input") ||
          parseMsg.includes("Unexpected end of data") ||
          parseMsg.includes("Unterminated string") ||
          parseMsg.includes("Expected ',' or '}' after property value") ||
          parseMsg.includes("Expected double-quoted property name") ||
          parseMsg.includes("Expected ':' after property name")
        ) {
          throw new Error(
            `JSONが不完全です。出力が途中で切断された可能性があります (done_reason: ${doneReason ?? "unknown"}, eval_count: ${evalCount ?? "unknown"})`
          );
        }
        throw new Error(
          `Ollamaから返却された補正JSONの構文解析に失敗しました: ${parseMsg}`
        );
      }

      // 候補抽出（originalText 省略時は対象セグメントの正規テキストで補完）
      const targetTextById = new Map(targetSegments.map((s) => [s.id, s.text]));
      const { candidates, discardedCount } = parseRawProposalCandidates(parsedJson, {
        defaultOriginalTextBySegmentId: targetTextById,
      });

      appendAppLog("info", "LLM補正", "チャンク応答を受信", {
        chunk: `${chunkIdx + 1}/${totalChunks}`,
        providerId: this.providerId,
        doneReason: doneReason ?? null,
        promptEvalCount: promptEvalCount ?? null,
        evalCount: evalCount ?? null,
        contentLength: contentStr.length,
        candidatesCount: candidates.length,
        discardedCount,
      });

      // セマンティックバリデーション ＆ 信頼済み提案への昇格
      for (const cand of candidates) {
        const seg = allSegmentsMap.get(cand.segmentId);
        const normalizedCand =
          seg && allowedTargetIds.has(cand.segmentId)
            ? { ...cand, originalText: seg.text }
            : cand;
        const val = validateProposalCandidate(normalizedCand, seg, allowedTargetIds);
        if (val.valid) {
          allProposals.push(promoteCandidateToProposal(normalizedCand, this.idGenerator));
        } else {
          appendAppLog("warn", "LLM補正", "提案候補を破棄しました", {
            chunk: `${chunkIdx + 1}/${totalChunks}`,
            segmentId: cand.segmentId,
            errors: val.errors,
          });
        }
      }

      // バッチ成功時に completedSegments を加算
      completedSegments += targetSegments.length;

      // バッチ成功後の進捗通知 (phase: 'running')
      if (onProgress && !this.isCancelledFn?.()) {
        onProgress(
          createCorrectionProgress({
            phase: "running",
            currentChunk: chunkIdx + 1,
            completedChunks: chunkIdx + 1,
            totalChunks,
            completedSegments,
            totalSegments: totalTargetSegments,
            segmentStart,
            segmentEnd,
          })
        );
      }
    }

    return allProposals;
  }
}
