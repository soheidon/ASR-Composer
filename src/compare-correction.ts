import type { TranscriptDocument, TranscriptSegment } from "./transcript";
import type { MultiEngineSession, MultiEngineAlignmentResult } from "./multi-asr";
import type { CorrectionDictionaryEntry, CorrectionContext, CorrectionMode } from "./correction";
import {
  cloneTranscriptDocument,
  expandDictionaryVariantsForPrompt,
  selectRelevantDictionaryEntries,
} from "./correction";
import { buildCorrectionModeDirective, type InvokeFn } from "./ollama-provider";
import { appendAppLog } from "./app-log";

export function formatCompareErrorMessage(
  err: unknown,
  fallback = "LLM比較補正に失敗しました"
): string {
  if (err instanceof Error) {
    return err.message || fallback;
  }
  if (typeof err === "string") {
    return err.trim() || fallback;
  }
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === "string" && rec.message.trim()) {
      return typeof rec.kind === "string" && rec.kind.trim()
        ? `[${rec.kind.trim()}] ${rec.message.trim()}`
        : rec.message.trim();
    }
    try {
      const json = JSON.stringify(err);
      if (json && json !== "{}") return json;
    } catch {
      // ignore
    }
  }
  return fallback;
}

export const DEFAULT_COMPARE_CHUNK_SIZE = 15;
export const COMPARE_CONTEXT_BEFORE_SEGMENT = 5;
export const COMPARE_CONTEXT_AFTER_SEGMENT = 5;

export interface ComparePartnerCandidate {
  engineId: string;
  segmentId: string;
  start: number;
  end: number;
  text: string;
}

export interface CompareCorrectionItem {
  segmentId: string;
  start: number;
  end: number;
  speaker: string | null;
  anchorEngineId: string;
  anchorText: string;
  partnerCandidates: ComparePartnerCandidate[];
}

export interface UnalignedPartnerSegment {
  engineId: string;
  segmentId: string;
  start: number;
  end: number;
  text: string;
}

export interface CompareCorrectionInput {
  anchorEngineId: string;
  partnerEngineId: string;
  items: CompareCorrectionItem[];
  unalignedPartnerSegments: UnalignedPartnerSegment[];
  partnerWholeTextWithoutTiming?: string;
}

export interface CompareCorrectionOutputItem {
  segmentId: string;
  correctedText: string;
}

export interface CompareCorrectionBatchRequest {
  anchorEngineId: string;
  partnerEngineId: string;
  targets: CompareCorrectionItem[];
  contextBefore?: CompareCorrectionItem[];
  contextAfter?: CompareCorrectionItem[];
  unalignedPartnerSegments: UnalignedPartnerSegment[];
  partnerWholeTextWithoutTiming?: string;
  dictionary?: CorrectionDictionaryEntry[];
  context?: CorrectionContext;
  mode?: CorrectionMode;
}

export interface CompareCorrectionProvider {
  correctBatch(request: CompareCorrectionBatchRequest): Promise<CompareCorrectionOutputItem[]>;
}

/**
 * Alignment 結果と相手エンジン結果から 2 エンジン比較補正用の入力を構築する。
 */
export function buildCompareCorrectionInput(params: {
  session: MultiEngineSession;
  alignment: MultiEngineAlignmentResult;
  anchorEngineId: string;
  partnerEngineId: string;
}): CompareCorrectionInput {
  const { session, alignment, anchorEngineId, partnerEngineId } = params;
  const anchorDoc = session.results[anchorEngineId]?.document;
  const partnerDoc = session.results[partnerEngineId]?.document;

  const speakerById = new Map<string, string | null>();
  for (const seg of anchorDoc?.segments ?? []) {
    speakerById.set(seg.id, seg.speaker);
  }

  const usedPartnerSegmentIds = new Set<string>();
  const items: CompareCorrectionItem[] = alignment.groups.map((group) => {
    const partnerCandidates: ComparePartnerCandidate[] = group.candidates
      .filter((c) => c.engineId === partnerEngineId)
      .map((c) => {
        usedPartnerSegmentIds.add(c.sourceSegmentId);
        return {
          engineId: c.engineId,
          segmentId: c.sourceSegmentId,
          start: c.timeRange.start,
          end: c.timeRange.end,
          text: c.text,
        };
      });

    return {
      segmentId: group.anchorSegment.id,
      start: group.anchorSegment.start,
      end: group.anchorSegment.end,
      speaker: speakerById.get(group.anchorSegment.id) ?? group.anchorSegment.speaker ?? null,
      anchorEngineId,
      anchorText: group.anchorSegment.text,
      partnerCandidates,
    };
  });

  const unalignedPartnerSegments: UnalignedPartnerSegment[] = (partnerDoc?.segments ?? [])
    .filter((seg) => !usedPartnerSegmentIds.has(seg.id))
    .map((seg) => ({
      engineId: partnerEngineId,
      segmentId: seg.id,
      start: seg.start,
      end: seg.end,
      text: seg.text,
    }));

  const partnerWholeTextWithoutTiming = partnerDoc?.transcriptTextWithoutTiming?.trim()
    ? partnerDoc.transcriptTextWithoutTiming.trim()
    : undefined;

  return {
    anchorEngineId,
    partnerEngineId,
    items,
    unalignedPartnerSegments,
    partnerWholeTextWithoutTiming,
  };
}

/**
 * LLM が返した比較補正出力を検証する（未知ID・重複ID・欠落ID・不正形式を拒否）。
 */
export function validateCompareCorrectionBatchOutput(
  targets: readonly CompareCorrectionItem[],
  outputs: unknown
): CompareCorrectionOutputItem[] {
  if (!Array.isArray(outputs)) {
    throw new Error("LLM比較補正の出力が配列ではありません");
  }
  const expectedIds = new Set(targets.map((t) => t.segmentId));
  const seenIds = new Set<string>();
  const validated: CompareCorrectionOutputItem[] = [];

  for (const item of outputs) {
    if (!item || typeof item !== "object") {
      throw new Error("LLM比較補正の出力要素が不正なオブジェクトです");
    }
    const rec = item as Record<string, unknown>;
    const segmentId = typeof rec.segmentId === "string" ? rec.segmentId : "";
    if (!segmentId || !expectedIds.has(segmentId)) {
      throw new Error(`LLM比較補正が未知の segmentId を返しました: "${segmentId}"`);
    }
    if (seenIds.has(segmentId)) {
      throw new Error(`LLM比較補正が重複した segmentId を返しました: "${segmentId}"`);
    }
    if (typeof rec.correctedText !== "string") {
      throw new Error(`LLM比較補正の correctedText が文字列ではありません (${segmentId})`);
    }
    seenIds.add(segmentId);
    validated.push({
      segmentId,
      correctedText: rec.correctedText,
    });
  }

  for (const expectedId of expectedIds) {
    if (!seenIds.has(expectedId)) {
      throw new Error(`LLM比較補正の出力に必須の segmentId が欠落しています: "${expectedId}"`);
    }
  }

  return validated;
}

const COMPARE_CORRECTION_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    corrections: {
      type: "array",
      items: {
        type: "object",
        properties: {
          segmentId: { type: "string" },
          correctedText: { type: "string" },
        },
        required: ["segmentId", "correctedText"],
        additionalProperties: false,
      },
    },
  },
  required: ["corrections"],
  additionalProperties: false,
};

export class OllamaCompareCorrectionProvider implements CompareCorrectionProvider {
  private readonly providerId: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly reasoningEffort?: string;
  private readonly thinkingMode?: string;
  private readonly think: boolean;
  private readonly numCtx: number;
  private readonly numPredict: number;
  private readonly timeoutSecs: number;
  private readonly invokeTauri: InvokeFn;

  constructor(options: {
    providerId?: string;
    baseUrl: string;
    model: string;
    reasoningEffort?: string;
    thinkingMode?: string;
    think?: boolean;
    numCtx?: number;
    numPredict?: number;
    timeoutSecs?: number;
    invokeTauri?: InvokeFn;
  }) {
    this.providerId = options.providerId || "ollama";
    this.baseUrl = options.baseUrl;
    this.model = options.model;
    this.reasoningEffort = options.reasoningEffort;
    this.thinkingMode = options.thinkingMode;
    this.think = options.think ?? false;
    this.numCtx = options.numCtx ?? 8192;
    this.numPredict = options.numPredict ?? 2048;
    this.timeoutSecs = options.timeoutSecs ?? 120;
    this.invokeTauri =
      options.invokeTauri ??
      (async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        const { invoke } = await import("@tauri-apps/api/core");
        return invoke<T>(cmd, args);
      });
  }

  async correctBatch(request: CompareCorrectionBatchRequest): Promise<CompareCorrectionOutputItem[]> {
    const modeDirective = buildCorrectionModeDirective(request.mode ?? "standard");
    const systemPrompt = [
      "あなたは音声認識結果の比較補正アシスタントです。",
      "2つのASRエンジン（基準エンジン anchorText と相手エンジン partnerCandidates）の認識結果を比較し、誤認識や同音異義語・漢字変換誤りを補正した日本語/英語テキストを targets の各 segmentId ごとに返してください。",
      "",
      modeDirective,
      "",
      "厳守事項:",
      "1. 出力は JSON オブジェクト {\"corrections\": [{\"segmentId\": \"...\", \"correctedText\": \"...\"}]} のみ。",
      "2. 入力 targets に含まれるすべての segmentId を漏れなく、重複なく、そのままの ID で返すこと（contextBefore / contextAfter のセグメントは出力に含めない）。",
      "3. タイムスタンプ・話者・segmentId を生成または変更しないこと。",
      "4. 両エンジンの候補を比較してより正確な文言を採用するだけでなく、両エンジンとも同音異義語・漢字変換誤り・助詞抜け等のASR誤認識を含んでいる場合は、上記補正モードの方針に従い、前後文脈（targets 内および contextBefore / contextAfter）・辞書・背景情報を根拠に正しい表記へ補正すること（例: 文脈上「廃人」が正しい箇所で片方が「敗人」・他方が「俳人」と誤認識している場合、誤った候補をそのまま選ばず文脈に合う「廃人」へ補正する）。",
      "5. 会話の流れ・意味的整合性の最優先検証: 前後発話（contextBefore / contextAfter および targets 内）の繋がりに照らして意味が通らない単語や不自然な表現へ変換しないこと。音が似ていても文脈に反する別単語（例: 言い直しや接続途切れの「またおう / まだ。」を唐突な「また会う。」に変える等）を出力せず、相手エンジン候補（partnerCandidates / unalignedPartnerSegments）と前後の話の流れが自然に繋がる表現を優先すること。",
      "6. 用語辞書の優先適用: dictionary に登録された正式表記 (canonical) に対して、誤読・表記ゆれ (variants、づ/ず・ぢ/じ の音韻ゆれ含む) や同音異字・漢字誤変換（例:「打たず」→「宇多津」、「青野山」→「青ノ山」、「猪熊源一郎」→「猪熊弦一郎」、「富隈」→「富熊」）が片方または両方のASR候補に現れ、前後の地名・施設・話題と整合する場合は、元の漢字が自然に見えても必ず用語辞書の canonical へ統一・置換すること（発話に存在しない語の無差別挿入は禁止）。",
      "7. 複合固有名詞（最長一致）と誤挿入助詞の吸収・既存正表記の保護: 辞書に複合固有名詞（例:「イオンタウン宇多津」「宇多津臨海公園」等）があり ASR が途中に不要な助詞（「を」「の」等）を誤挿入して分断している場合（例:「イオンタウンを打たずで」）は、部分置換にとどめず不要な助詞を除いて複合固有名詞の canonical（「イオンタウン宇多津で」）へ統合すること。また、既に辞書の正式表記（例:「宇多津町」）が正しく含まれている箇所を別の漢字や混成表記（例:「宇打津町」）へ改変せず、置換時は canonical を一字一句そのまま転写すること。",
      "8. 発話に存在しない新事実の創作・捏造・要約・口語ニュアンスの勝手な書き言葉化は厳禁。",
    ].join("\n");

    const batchTexts: string[] = [];
    for (const item of [
      ...(request.contextBefore ?? []),
      ...request.targets,
      ...(request.contextAfter ?? []),
    ]) {
      if (item.anchorText) batchTexts.push(item.anchorText);
      for (const candidate of item.partnerCandidates) {
        if (candidate.text) batchTexts.push(candidate.text);
      }
    }
    for (const unaligned of request.unalignedPartnerSegments) {
      if (unaligned.text) batchTexts.push(unaligned.text);
    }

    const relevantDictionary = selectRelevantDictionaryEntries(
      request.dictionary ?? [],
      batchTexts,
    );
    const expandedDictionary = relevantDictionary.map((entry) => ({
      ...entry,
      variants: expandDictionaryVariantsForPrompt(entry.variants),
    }));

    const userPayload = {
      anchorEngineId: request.anchorEngineId,
      partnerEngineId: request.partnerEngineId,
      mode: request.mode ?? "standard",
      dictionary: expandedDictionary,
      backgroundContext: request.context?.backgroundText ?? "",
      contextBefore: request.contextBefore ?? [],
      contextAfter: request.contextAfter ?? [],
      unalignedPartnerSegments: request.unalignedPartnerSegments,
      partnerWholeTextWithoutTiming: request.partnerWholeTextWithoutTiming,
      targets: request.targets,
    };

    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: JSON.stringify(userPayload) },
    ];

    const expectedIds = request.targets.map((t) => t.segmentId);
    appendAppLog(
      "info",
      "比較LLM補正",
      "バッチリクエスト送信",
      this.providerId === "ollama"
        ? {
            providerId: this.providerId,
            model: this.model,
            targetsCount: request.targets.length,
            targetIds: expectedIds,
            think: this.think,
            numCtx: this.numCtx,
            numPredict: this.numPredict,
          }
        : {
            providerId: this.providerId,
            model: this.model,
            targetsCount: request.targets.length,
            targetIds: expectedIds,
          },
    );

    let rawResponse: {
      message?: { content?: string };
      content?: string;
      done_reason?: string;
      eval_count?: number;
      prompt_eval_count?: number;
    };
    try {
      rawResponse =
        this.providerId === "ollama"
          ? await this.invokeTauri<{
              message?: { content?: string };
              content?: string;
              done_reason?: string;
              eval_count?: number;
              prompt_eval_count?: number;
            }>("call_ollama_chat", {
              input: {
                baseUrl: this.baseUrl,
                model: this.model,
                messages,
                format: COMPARE_CORRECTION_RESPONSE_SCHEMA,
                options: {
                  temperature: 0,
                  num_ctx: this.numCtx,
                  num_predict: this.numPredict,
                },
                think: this.think,
                timeoutSecs: this.timeoutSecs,
              },
            })
          : await this.invokeTauri<{
              content?: string;
              message?: { content?: string };
              done_reason?: string;
              eval_count?: number;
              prompt_eval_count?: number;
            }>("call_correction_llm", {
              input: {
                providerId: this.providerId,
                model: this.model,
                baseUrl: this.baseUrl || undefined,
                reasoningEffort: this.reasoningEffort,
                thinkingMode: this.thinkingMode,
                messages,
                jsonSchema: COMPARE_CORRECTION_RESPONSE_SCHEMA,
              },
            });
    } catch (err) {
      const msg = formatCompareErrorMessage(err, "LLM呼び出しに失敗しました");
      appendAppLog("error", "比較LLM補正", "LLM呼び出しエラー", {
        providerId: this.providerId,
        model: this.model,
        error: msg,
      });
      throw new Error(msg);
    }

    const doneReason = rawResponse?.done_reason;
    const evalCount = rawResponse?.eval_count;
    const promptEvalCount = rawResponse?.prompt_eval_count;
    const content = rawResponse?.content ?? rawResponse?.message?.content;
    const contentLength = typeof content === "string" ? content.length : 0;

    appendAppLog("info", "比較LLM補正", "バッチ応答を受信", {
      providerId: this.providerId,
      done_reason: doneReason ?? null,
      prompt_eval_count: promptEvalCount ?? null,
      eval_count: evalCount ?? null,
      contentLength,
    });

    if (typeof content !== "string" || !content.trim()) {
      const msg =
        doneReason === "length"
          ? `LLM比較補正の出力が上限に達して途中で切断されました (done_reason: length, eval_count: ${evalCount ?? "unknown"})`
          : "LLM比較補正から空の応答が返されました";
      appendAppLog("error", "比較LLM補正", msg, {
        providerId: this.providerId,
        done_reason: doneReason ?? null,
        eval_count: evalCount ?? null,
        contentLength,
        expectedIds,
      });
      throw new Error(msg);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (e) {
      const msg =
        doneReason === "length"
          ? `LLM比較補正の出力が上限に達して途中で切断されました (done_reason: length, eval_count: ${evalCount ?? "unknown"})`
          : `LLM比較補正の応答JSON解析に失敗しました: ${e}`;
      appendAppLog("error", "比較LLM補正", msg, {
        providerId: this.providerId,
        done_reason: doneReason ?? null,
        eval_count: evalCount ?? null,
        contentLength,
        expectedIds,
      });
      throw new Error(msg);
    }

    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as any).corrections)) {
      const msg = "LLM比較補正の応答に corrections 配列が含まれていません";
      appendAppLog("error", "比較LLM補正", msg, {
        providerId: this.providerId,
        done_reason: doneReason ?? null,
        eval_count: evalCount ?? null,
        expectedIds,
      });
      throw new Error(msg);
    }

    const rawCorrections = (parsed as any).corrections as unknown[];
    const returnedIds = rawCorrections
      .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>).segmentId : undefined))
      .filter((id): id is string => typeof id === "string");

    try {
      const validated = validateCompareCorrectionBatchOutput(request.targets, rawCorrections);
      const missingIds = expectedIds.filter((id) => !returnedIds.includes(id));
      appendAppLog("info", "比較LLM補正", "バッチ検証完了", {
        providerId: this.providerId,
        expectedCount: expectedIds.length,
        returnedIds,
        missingIds,
      });
      return validated;
    } catch (err) {
      const missingIds = expectedIds.filter((id) => !returnedIds.includes(id));
      appendAppLog("error", "比較LLM補正", err instanceof Error ? err.message : String(err), {
        providerId: this.providerId,
        done_reason: doneReason ?? null,
        eval_count: evalCount ?? null,
        expectedIds,
        returnedIds,
        missingIds,
      });
      throw err;
    }
  }
}

export type CompareCorrectionRunResult =
  | {
      status: "success";
      input: CompareCorrectionInput;
      corrections: CompareCorrectionOutputItem[];
      finalDocument: TranscriptDocument;
    }
  | {
      status: "cancelled";
    };

/**
 * 2エンジン比較結果に対して LLM 比較補正を実行し、基準時刻・ID・話者を不変のまま最終 TranscriptDocument を生成する。
 */
export async function runCompareCorrection(params: {
  session: MultiEngineSession;
  alignment: MultiEngineAlignmentResult;
  anchorEngineId: string;
  partnerEngineId: string;
  provider: CompareCorrectionProvider;
  dictionary?: CorrectionDictionaryEntry[];
  context?: CorrectionContext;
  mode?: CorrectionMode;
  chunkSize?: number;
  isCancelled?: () => boolean;
}): Promise<CompareCorrectionRunResult> {
  const {
    session,
    alignment,
    anchorEngineId,
    partnerEngineId,
    provider,
    dictionary,
    context,
    mode,
    chunkSize = DEFAULT_COMPARE_CHUNK_SIZE,
    isCancelled,
  } = params;

  const anchorDoc = session.results[anchorEngineId]?.document;
  if (!anchorDoc) {
    throw new Error(`基準エンジン (${anchorEngineId}) の TranscriptDocument が見つかりません`);
  }

  const input = buildCompareCorrectionInput({
    session,
    alignment,
    anchorEngineId,
    partnerEngineId,
  });

  const allCorrections: CompareCorrectionOutputItem[] = [];
  for (let i = 0; i < input.items.length; i += chunkSize) {
    if (isCancelled?.()) {
      return { status: "cancelled" };
    }
    const targets = input.items.slice(i, i + chunkSize);
    const contextBefore = input.items.slice(
      Math.max(0, i - COMPARE_CONTEXT_BEFORE_SEGMENT),
      i
    );
    const contextAfter = input.items.slice(
      i + targets.length,
      i + targets.length + COMPARE_CONTEXT_AFTER_SEGMENT
    );
    const windowItems = [...contextBefore, ...targets, ...contextAfter];
    const windowStart = Math.max(0, (windowItems[0]?.start ?? 0) - 5.0);
    const windowEnd = (windowItems[windowItems.length - 1]?.end ?? Number.POSITIVE_INFINITY) + 5.0;
    const batchUnaligned =
      input.unalignedPartnerSegments.length <= 20
        ? input.unalignedPartnerSegments
        : input.unalignedPartnerSegments.filter(
            (u) => u.start < windowEnd && u.end > windowStart
          );

    const batchOutputs = await provider.correctBatch({
      anchorEngineId,
      partnerEngineId,
      targets,
      contextBefore,
      contextAfter,
      unalignedPartnerSegments: batchUnaligned,
      partnerWholeTextWithoutTiming: input.partnerWholeTextWithoutTiming,
      dictionary,
      context,
      mode,
    });
    const validated = validateCompareCorrectionBatchOutput(targets, batchOutputs);
    allCorrections.push(...validated);
  }

  if (isCancelled?.()) {
    return { status: "cancelled" };
  }

  const correctionById = new Map<string, string>();
  for (const c of allCorrections) {
    correctionById.set(c.segmentId, c.correctedText);
  }

  const finalDocument = cloneTranscriptDocument(anchorDoc);
  finalDocument.updatedAt = new Date().toISOString();
  finalDocument.segments = finalDocument.segments.map((seg): TranscriptSegment => {
    const corrected = correctionById.get(seg.id);
    if (corrected === undefined) {
      return seg;
    }
    return {
      ...seg,
      text: corrected,
      status: corrected !== seg.originalText ? "edited" : "raw",
    };
  });

  return {
    status: "success",
    input,
    corrections: allCorrections,
    finalDocument,
  };
}
