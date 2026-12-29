import { escapeHtml } from "./docker";
import {
  CHUNK_SIZE,
  resolveOllamaModelExecutionProfile,
  type InvokeFn,
} from "./ollama-provider";
import {
  MIN_OLLAMA_TIMEOUT_SECS,
  MAX_OLLAMA_TIMEOUT_SECS,
} from "./correction-settings";

export const OLLAMA_BENCHMARK_SEGMENTS_COUNT = 3;

export const OLLAMA_BENCHMARK_SCHEMA = {
  type: "object",
  properties: {
    proposals: {
      type: "array",
      items: {
        type: "object",
        properties: {
          segmentId: { type: "string" },
          correctedText: { type: "string" },
          explanation: { type: "string" },
        },
        required: ["segmentId", "correctedText", "explanation"],
      },
    },
  },
  required: ["proposals"],
} as const;

export const OLLAMA_BENCHMARK_MESSAGES = [
  {
    role: "system",
    content:
      "次の文字起こしセグメント（3件）の明らかな誤変換・専門用語表記のみ補正し、JSONで返してください。不要な書き換えや言いよどみの削除はしないでください。",
  },
  {
    role: "user",
    content: JSON.stringify([
      { id: "bench-1", text: "今日は外来の診察をおこないました" },
      { id: "bench-2", text: "エーディーエイチディーの症状です" },
      { id: "bench-3", text: "えっと、そのときは学校に行けなくて" },
    ]),
  },
] as const;

export interface OllamaModelBenchmarkResult {
  status: "ok" | "error";
  modelTag: string;
  wallSecs: number;
  loadSecs: number | null;
  evalSecs: number | null;
  evalCount: number | null;
  tokensPerSec: number | null;
  hasThinking: boolean;
  thinkingChars: number;
  jsonValid: boolean;
  recommendedTimeoutSecs: number | null;
  doneReason: string | null;
  errorMessage: string | null;
}

const MIN_RECOMMENDED_TIMEOUT_SECS = Math.max(120, MIN_OLLAMA_TIMEOUT_SECS);

export function computeRecommendedTimeoutSecs(
  evalSecs: number | null,
  loadSecs: number | null,
  modelTag: string,
  fallbackWallSecs?: number,
): number {
  const profile = resolveOllamaModelExecutionProfile(modelTag);
  const targetChunkSize = profile?.chunkSize ?? CHUNK_SIZE;
  const baseEval =
    evalSecs != null && Number.isFinite(evalSecs) && evalSecs > 0
      ? evalSecs
      : fallbackWallSecs != null && Number.isFinite(fallbackWallSecs) && fallbackWallSecs > 0
        ? fallbackWallSecs
        : 10;
  const baseLoad =
    loadSecs != null && Number.isFinite(loadSecs) && loadSecs > 0 ? loadSecs : 0;
  const scaledEval = baseEval * (targetChunkSize / OLLAMA_BENCHMARK_SEGMENTS_COUNT);
  const raw = (scaledEval * 3 + baseLoad + 60);
  const rounded = Math.ceil(raw / 60) * 60;
  return Math.max(MIN_RECOMMENDED_TIMEOUT_SECS, Math.min(MAX_OLLAMA_TIMEOUT_SECS, rounded));
}

function isValidBenchmarkJson(content: string): boolean {
  if (!content.trim()) return false;
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    return Array.isArray(parsed?.proposals);
  } catch {
    return false;
  }
}

export async function runOllamaModelBenchmark(params: {
  baseUrl: string;
  modelTag: string;
  timeoutSecs?: number;
  invokeTauri: InvokeFn;
  now?: () => number;
}): Promise<OllamaModelBenchmarkResult> {
  const now = params.now ?? (() => Date.now());
  const profile = resolveOllamaModelExecutionProfile(params.modelTag);
  const omitThink = profile?.omitThink ?? false;
  const numPredict = profile?.numPredict ?? 2048;
  const timeoutSecs = params.timeoutSecs ?? profile?.timeoutSecs ?? 120;

  const startMs = now();
  try {
    const raw = await params.invokeTauri<Record<string, unknown>>("call_ollama_chat", {
      input: {
        baseUrl: params.baseUrl,
        model: params.modelTag,
        messages: OLLAMA_BENCHMARK_MESSAGES,
        format: OLLAMA_BENCHMARK_SCHEMA,
        options: {
          temperature: 0,
          num_ctx: 4096,
          num_predict: numPredict,
        },
        ...(omitThink ? {} : { think: false }),
        timeoutSecs,
      },
    });
    const wallSecs = Math.max(0, (now() - startMs) / 1000);
    const msg =
      raw && typeof raw === "object" && raw.message && typeof raw.message === "object"
        ? (raw.message as Record<string, unknown>)
        : {};
    const content = typeof msg.content === "string" ? msg.content : "";
    const thinking = typeof msg.thinking === "string" ? msg.thinking : "";
    const loadSecs =
      typeof raw?.load_duration === "number" && Number.isFinite(raw.load_duration)
        ? raw.load_duration / 1e9
        : null;
    const evalSecs =
      typeof raw?.eval_duration === "number" && Number.isFinite(raw.eval_duration)
        ? raw.eval_duration / 1e9
        : null;
    const evalCount =
      typeof raw?.eval_count === "number" && Number.isFinite(raw.eval_count)
        ? raw.eval_count
        : null;
    const tokensPerSec =
      evalCount != null && evalSecs != null && evalSecs > 0
        ? evalCount / evalSecs
        : null;
    const doneReason = typeof raw?.done_reason === "string" ? raw.done_reason : null;
    const jsonValid = isValidBenchmarkJson(content);
    const recommendedTimeoutSecs = computeRecommendedTimeoutSecs(
      evalSecs,
      loadSecs,
      params.modelTag,
      wallSecs,
    );

    return {
      status: "ok",
      modelTag: params.modelTag,
      wallSecs,
      loadSecs,
      evalSecs,
      evalCount,
      tokensPerSec,
      hasThinking: thinking.length > 0,
      thinkingChars: thinking.length,
      jsonValid,
      recommendedTimeoutSecs,
      doneReason,
      errorMessage: null,
    };
  } catch (e) {
    const wallSecs = Math.max(0, (now() - startMs) / 1000);
    const message =
      e instanceof Error
        ? e.message
        : typeof e === "object" && e !== null && "message" in e
          ? String((e as { message?: unknown }).message ?? e)
          : String(e);
    return {
      status: "error",
      modelTag: params.modelTag,
      wallSecs,
      loadSecs: null,
      evalSecs: null,
      evalCount: null,
      tokensPerSec: null,
      hasThinking: false,
      thinkingChars: 0,
      jsonValid: false,
      recommendedTimeoutSecs: null,
      doneReason: null,
      errorMessage: message,
    };
  }
}

export function renderOllamaBenchmarkResultHtml(result: OllamaModelBenchmarkResult): string {
  if (result.status === "error") {
    return `
      <div class="docker-status-details" data-ollama-benchmark-result="${escapeHtml(result.modelTag)}" style="margin-top: 8px; padding: 8px 10px; border-radius: 6px; background: var(--surface-variant, #f5f5f5);">
        <p class="docker-detail-item" style="color: var(--error, #dc2626);">計測失敗（${escapeHtml(result.wallSecs.toFixed(1))}秒）: ${escapeHtml(result.errorMessage ?? "不明なエラー")}</p>
      </div>`;
  }

  const speedLabel =
    result.tokensPerSec != null ? `${result.tokensPerSec.toFixed(1)} tok/s` : "不明";
  const tokensLabel = result.evalCount != null ? `${result.evalCount} tok` : "不明";
  const thinkingLabel = result.hasThinking
    ? `有（${result.thinkingChars}文字）`
    : "なし";
  const jsonLabel = result.jsonValid ? "OK" : "NG";
  const parts = [
    `所要時間: ${result.wallSecs.toFixed(1)}秒`,
    `速度: ${speedLabel}`,
    `生成: ${tokensLabel}`,
    `思考: ${thinkingLabel}`,
    `JSON: ${jsonLabel}`,
  ];
  if (result.loadSecs != null) {
    parts.push(`読込: ${result.loadSecs.toFixed(1)}秒`);
  }

  const recommendHtml =
    result.recommendedTimeoutSecs != null
      ? `<div class="docker-status-row" style="margin-top: 6px; gap: 8px; align-items: center;">
           <span class="docker-detail-item">推奨タイムアウト目安（余裕込み）: <strong>${result.recommendedTimeoutSecs}秒</strong></span>
           <button class="btn-docker-refresh" type="button" data-ollama-apply-timeout="${result.recommendedTimeoutSecs}" style="padding: 2px 10px; font-size: 12px;">
             この値を反映
           </button>
         </div>
         <p class="docker-detail-item" style="margin-top: 4px; color: var(--color-text-secondary, #666);">※ ばらつきや本番バッチ分の余裕を含めた自動計算値です（計測完了時にタイムアウト欄へ自動反映）。</p>`
      : "";

  return `
    <div class="docker-status-details" data-ollama-benchmark-result="${escapeHtml(result.modelTag)}" style="margin-top: 8px; padding: 8px 10px; border-radius: 6px; background: var(--surface-variant, #f5f5f5);">
      <p class="docker-detail-item">${escapeHtml(parts.join(" / "))}</p>
      ${recommendHtml}
    </div>`;
}
