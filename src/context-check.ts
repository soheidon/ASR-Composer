import type {
  CorrectionCompareHint,
  CorrectionContext,
  CorrectionDictionaryEntry,
} from "./correction";
import { buildChunkUserPrompt, type InvokeFn } from "./ollama-provider";
import type { TranscriptDocument } from "./transcript";

export interface ContextCheckIssue {
  segmentId: string;
  suggestedText: string;
  reason: string;
}

export interface ContextCheckRequest {
  document: TranscriptDocument;
  providerId: string;
  baseUrl?: string;
  model: string;
  reasoningEffort?: string;
  thinkingMode?: string;
  timeoutSecs?: number;
  dictionary?: CorrectionDictionaryEntry[];
  context?: CorrectionContext;
  compareHints?: Record<string, CorrectionCompareHint>;
  invokeTauri?: InvokeFn;
  isCancelled?: () => boolean;
}

export const CONTEXT_CHECK_BATCH_SIZE = 20;
export const CONTEXT_CHECK_WINDOW = 5;

export const CONTEXT_CHECK_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          segmentId: { type: "string" },
          suggestedText: { type: "string" },
          reason: { type: "string" },
        },
        required: ["segmentId", "suggestedText", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["issues"],
  additionalProperties: false,
};

export function buildContextCheckSystemPrompt(): string {
  return [
    "あなたは音声認識文字起こしデータの『会話の流れ・文脈整合性チェック』専門アシスタントです。",
    "【対象セグメント】の正本文が、前後の会話の流れ（【参照コンテキスト（前・後）】および対象セグメント連続発話）に照らして意味的・文脈的に不自然な箇所を検出してください。",
    "",
    "特に重点的にチェックする観点:",
    "1. 音が似ているが会話の流れと無関係・不自然な別単語への誤変換（例: 言い直しや接続の『またおう / まだ。』が唐突に『また会う。』になっている等）。",
    "2. 各行に付記された『原文』や『比較（他エンジン候補）』と照合し、正本文よりも原文や他エンジン候補の方が前後の会話に自然に繋がる箇所。",
    "3. 文脈から見て明らかに不自然な同音異義語・助詞誤り・固有名詞誤り。",
    "",
    "厳守事項:",
    "- 問題がない自然なセグメントは出力に含めないでください（不自然なセグメントのみを issues に列挙）。",
    "- 出力は JSON オブジェクト {\"issues\": [{\"segmentId\": \"...\", \"suggestedText\": \"...\", \"reason\": \"...\"}]} のみ。",
    "- segmentId は【対象セグメント】に含まれる ID のみを指定し、【参照コンテキスト（前・後）】の ID は含めないこと。",
    "- suggestedText にはそのセグメントの修正後テキスト全文（現在と異なる文言）を返し、reason にはなぜ会話の流れ上不自然か・何を根拠に修正したかを簡潔な日本語で記載すること。",
    "- 発話に存在しない新事実の創作・要約・口語ニュアンスの過度な書き言葉化は厳禁。",
  ].join("\n");
}

function extractResponseContent(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (!raw || typeof raw !== "object") return "";
  const obj = raw as Record<string, unknown>;
  if (typeof obj.content === "string") return obj.content;
  const message = obj.message as Record<string, unknown> | undefined;
  if (message && typeof message.content === "string") return message.content;
  return "";
}

function parseContextCheckIssues(
  content: string,
  allowedIds: Set<string>,
  currentTextById: Map<string, string>,
): ContextCheckIssue[] {
  const cleaned = content
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error("文脈チェック結果のJSON解析に失敗しました");
  }

  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { issues?: unknown }).issues)) {
    throw new Error("文脈チェック結果の形式が不正です（issues配列がありません）");
  }

  const results: ContextCheckIssue[] = [];
  const seen = new Set<string>();
  for (const item of (parsed as { issues: unknown[] }).issues) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const segmentId = typeof rec.segmentId === "string" ? rec.segmentId.trim() : "";
    const suggestedText = typeof rec.suggestedText === "string" ? rec.suggestedText.trim() : "";
    const reason = typeof rec.reason === "string" ? rec.reason.trim() : "";
    if (!segmentId || !allowedIds.has(segmentId) || seen.has(segmentId)) continue;
    if (!suggestedText) continue;
    const currentText = currentTextById.get(segmentId);
    if (currentText === undefined || suggestedText === currentText) continue;
    seen.add(segmentId);
    results.push({
      segmentId,
      suggestedText,
      reason: reason || "前後の会話の流れに照らして不自然な表現を検出",
    });
  }
  return results;
}

/**
 * ドキュメント全体に対して会話の流れ（文脈整合性）LLMチェックを実行する。
 * 注意: キャンセル確認はバッチ前後で行う（実行中リクエストの強制中断に非対応のプロバイダーでは結果を破棄する）。
 */
export async function runContextConsistencyCheck(
  request: ContextCheckRequest,
): Promise<ContextCheckIssue[]> {
  const segments = request.document.segments;
  if (segments.length === 0) return [];

  const callTauri: InvokeFn =
    request.invokeTauri ??
    (async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<T>(cmd, args);
    });

  const systemPrompt = buildContextCheckSystemPrompt();
  const currentTextById = new Map<string, string>(segments.map((s) => [s.id, s.text]));
  const allIssues: ContextCheckIssue[] = [];

  for (let start = 0; start < segments.length; start += CONTEXT_CHECK_BATCH_SIZE) {
    if (request.isCancelled?.()) return [];

    const end = Math.min(segments.length, start + CONTEXT_CHECK_BATCH_SIZE);
    const targetSegments = segments.slice(start, end);
    const contextBefore = segments.slice(Math.max(0, start - CONTEXT_CHECK_WINDOW), start);
    const contextAfter = segments.slice(end, Math.min(segments.length, end + CONTEXT_CHECK_WINDOW));
    const allowedIds = new Set(targetSegments.map((s) => s.id));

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
      request.providerId === "ollama"
        ? await callTauri<unknown>("call_ollama_chat", {
            input: {
              baseUrl: request.baseUrl,
              model: request.model,
              messages,
              format: CONTEXT_CHECK_RESPONSE_SCHEMA,
              options: {
                temperature: 0,
              },
              timeoutSecs: request.timeoutSecs ?? 120,
            },
          })
        : await callTauri<unknown>("call_correction_llm", {
            input: {
              providerId: request.providerId,
              model: request.model,
              baseUrl: request.baseUrl || undefined,
              reasoningEffort: request.reasoningEffort,
              thinkingMode: request.thinkingMode,
              messages,
              jsonSchema: CONTEXT_CHECK_RESPONSE_SCHEMA,
              timeoutSecs: request.timeoutSecs ?? 120,
            },
          });

    if (request.isCancelled?.()) return [];

    const content = extractResponseContent(rawResponse);
    if (!content.trim()) {
      throw new Error("文脈チェックLLMから空の応答が返されました");
    }

    const batchIssues = parseContextCheckIssues(content, allowedIds, currentTextById);
    allIssues.push(...batchIssues);
  }

  return request.isCancelled?.() ? [] : allIssues;
}
