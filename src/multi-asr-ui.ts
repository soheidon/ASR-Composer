import type { TranscriptDocument } from "./transcript";
import type {
  CorrectionProposal,
  CorrectionMode,
  CorrectionDictionaryEntry,
  CorrectionContext,
} from "./correction";
import {
  type MultiAsrOrchestrationResult,
  type MultiAsrProgress,
  type EngineExecutionRecord,
  type MultiAsrEngineSpec,
  type MultiAsrExecutionMode,
  runMultiAsrOrchestration,
} from "./multi-asr-orchestrator";
import {
  isEditorDirty,
  confirmDiscardChanges,
  type EditorCompareContext,
  type EditorCompareSegmentRow,
  type EditorCompareUnalignedSegment,
} from "./editor";
import { escapeHtml } from "./docker";
import { resolveCorrectionProvider, type SavedAppSettings } from "./correction-settings";
import { loadCorrectionContext } from "./correction-context";
import { OllamaSynthesisProvider } from "./synthesis-provider";
import {
  convertGoogleRawResponseToTranscriptDocument,
  type GoogleSttRawResponse,
} from "./google-stt";
import {
  OllamaCompareCorrectionProvider,
  formatCompareErrorMessage,
  runCompareCorrection,
  type CompareCorrectionProvider,
} from "./compare-correction";
import { alignMultiEngineSession, type TimingGranularity } from "./multi-asr";
import { formatOutputEngineToken } from "./output-filename";
import { appendAppLog } from "./app-log";

/**
 * 実行排他ロックのステータス型
 */
export type ActiveAsrExecutionType = "none" | "single" | "multi";

/**
 * Staging可能なMulti-ASR結果型 (success / partial_asr_only / compare_ready)
 */
export type StagedMultiAsrStatus = Extract<
  MultiAsrOrchestrationResult,
  { status: "success" | "partial_asr_only" | "compare_ready" }
>;

/**
 * Staged Multi-ASR 結果構造
 */
export interface StagedMultiAsrResult {
  runId: string;
  generation: number;
  result: StagedMultiAsrStatus;
  createdAt: string;
}

/**
 * Multi-ASR UI内部ステート
 */
export interface MultiAsrUiState {
  executionType: ActiveAsrExecutionType;
  currentExecutionOwnerId: string | null;
  multiAsrRunGeneration: number;
  fileSelectionGeneration: number;
  selectedAudioDurationSec: number | null;
  currentProgress: MultiAsrProgress | null;
  staging: StagedMultiAsrResult | null;
  lastFailedResult: {
    error: string;
    engineRecords: EngineExecutionRecord[];
  } | null;
}

const state: MultiAsrUiState = {
  executionType: "none",
  currentExecutionOwnerId: null,
  multiAsrRunGeneration: 0,
  fileSelectionGeneration: 0,
  selectedAudioDurationSec: null,
  currentProgress: null,
  staging: null,
  lastFailedResult: null,
};

// ==========================================
// 1. 排他制御ロック (Execution Lock)
// ==========================================

export function getActiveExecutionType(): ActiveAsrExecutionType {
  return state.executionType;
}

export function isAsrRunning(): boolean {
  return state.executionType !== "none";
}

export function acquireExecutionLock(
  type: "single" | "multi",
  ownerId: string
): boolean {
  if (state.executionType !== "none") {
    return false;
  }
  state.executionType = type;
  state.currentExecutionOwnerId = ownerId;
  updateStartButtonsDomState();
  return true;
}

export function releaseExecutionLock(ownerId: string): void {
  if (state.currentExecutionOwnerId === ownerId) {
    state.executionType = "none";
    state.currentExecutionOwnerId = null;
    updateStartButtonsDomState();
  }
}

export function updateStartButtonsDomState(): void {
  const singleBtn = document.getElementById("startBtn") as HTMLButtonElement | null;
  const multiBtn = document.getElementById("startMultiAsrBtn") as HTMLButtonElement | null;
  const cancelMultiBtn = document.getElementById("cancelMultiAsrBtn") as HTMLButtonElement | null;

  const running = state.executionType !== "none";
  const isMultiRunning = state.executionType === "multi";

  if (singleBtn) {
    singleBtn.disabled = running;
    if (!multiBtn) {
      singleBtn.innerHTML =
        state.executionType === "multi"
          ? `<span class="material-symbols-outlined transcription-hourglass">hourglass_top</span>
             <span class="btn-primary-text">Multi-ASR 実行中...</span>`
          : state.executionType === "single"
            ? `<span class="material-symbols-outlined transcription-hourglass">hourglass_top</span>
               <span class="btn-primary-text">文字起こし中...</span>`
            : `<span class="material-symbols-outlined">play_circle</span>
               <span class="btn-primary-text">文字起こしを開始</span>`;
    }
  }
  if (multiBtn) {
    // 音声長が未解決または実行中は disabled
    const durationValid =
      typeof state.selectedAudioDurationSec === "number" &&
      state.selectedAudioDurationSec > 0;
    multiBtn.disabled = running || !durationValid;
    multiBtn.innerHTML = isMultiRunning
      ? `<span class="material-symbols-outlined transcription-hourglass">hourglass_top</span>
         <span class="btn-primary-text">Multi-ASR 実行中...</span>`
      : `<span class="material-symbols-outlined">auto_awesome</span>
         <span class="btn-primary-text">Multi-ASRで文字起こし</span>`;
  }
  if (cancelMultiBtn) {
    cancelMultiBtn.style.display = isMultiRunning ? "inline-flex" : "none";
    cancelMultiBtn.disabled = !isMultiRunning;
    const cancelLabel = cancelMultiBtn.querySelector("span:last-child");
    if (cancelLabel) {
      cancelLabel.textContent = "中止";
    }
  }
  const retryCompareBtn = document.getElementById("btnRetryMultiAsrCompareCorrection") as HTMLButtonElement | null;
  if (retryCompareBtn) {
    retryCompareBtn.disabled = running;
  }
}

// ==========================================
// 2. 音声長取得 & ファイル選択世代ガード
// ==========================================

export function getSelectedAudioDurationSec(): number | null {
  return state.selectedAudioDurationSec;
}

export function setSelectedAudioDurationSecForTest(duration: number | null): void {
  state.selectedAudioDurationSec = duration;
}

export function getFileSelectionGeneration(): number {
  return state.fileSelectionGeneration;
}

let customAudioFactory: (() => any) | null = null;

export function setAudioFactoryForTest(factory: (() => any) | null): void {
  customAudioFactory = factory;
}

export async function resolveMediaDuration(
  filePath: string,
  isCurrentCheck: () => boolean,
  convertUrlFn?: (path: string) => string,
  invokeFn?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>
): Promise<number> {
  const isTauriRuntime =
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window &&
    !customAudioFactory &&
    !convertUrlFn;

  if (invokeFn || isTauriRuntime) {
    try {
      const tauriInvoke =
        invokeFn ??
        (async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
          const { invoke } = await import("@tauri-apps/api/core");
          return invoke<T>(cmd, args);
        });
      const dur = await tauriInvoke<number>("get_audio_duration_secs", { filePath });
      if (!isCurrentCheck()) {
        throw new Error("Superseded by newer file selection");
      }
      if (typeof dur === "number" && Number.isFinite(dur) && dur > 0) {
        return dur;
      }
    } catch (err) {
      if (err instanceof Error && err.message === "Superseded by newer file selection") {
        throw err;
      }
      // Rust WAV解析 / ffprobe 失敗時は従来の <audio> + convertFileSrc へフォールバック
    }
  }

  return new Promise(async (resolve, reject) => {
    try {
      let resolvedUrl: string;
      if (convertUrlFn) {
        resolvedUrl = convertUrlFn(filePath);
      } else {
        try {
          const { convertFileSrc } = await import("@tauri-apps/api/core");
          resolvedUrl = convertFileSrc(filePath);
        } catch {
          resolvedUrl = filePath;
        }
      }

      const audio = customAudioFactory ? customAudioFactory() : new Audio();
      let cleanedUp = false;

      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        audio.removeEventListener("loadedmetadata", onLoaded);
        audio.removeEventListener("error", onError);
        audio.src = "";
      };

      const timeoutId = setTimeout(() => {
        cleanup();
        reject(new Error("音声メタデータの取得がタイムアウトしました (5秒)"));
      }, 5000);

      const onLoaded = () => {
        clearTimeout(timeoutId);
        if (!isCurrentCheck()) {
          cleanup();
          reject(new Error("Superseded by newer file selection"));
          return;
        }
        const dur = audio.duration;
        cleanup();
        if (typeof dur === "number" && Number.isFinite(dur) && dur > 0) {
          resolve(dur);
        } else {
          reject(new Error(`無効な音声長が取得されました: ${dur}`));
        }
      };

      const onError = () => {
        clearTimeout(timeoutId);
        cleanup();
        reject(new Error("音声メタデータの読み込みに失敗しました"));
      };

      audio.addEventListener("loadedmetadata", onLoaded);
      audio.addEventListener("error", onError);
      audio.src = resolvedUrl;
    } catch (err) {
      reject(err);
    }
  });
}

export async function handleAudioFileSelection(
  filePath: string,
  convertUrlFn?: (path: string) => string,
  invokeFn?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>
): Promise<number | null> {
  state.fileSelectionGeneration++;
  const currentGen = state.fileSelectionGeneration;

  // 新規ファイル選択時に即時リセット
  state.selectedAudioDurationSec = null;
  updateStartButtonsDomState();

  try {
    const duration = await resolveMediaDuration(
      filePath,
      () => currentGen === state.fileSelectionGeneration,
      convertUrlFn,
      invokeFn
    );

    // 遅延完了時に世代が同一であることのみ採用
    if (currentGen === state.fileSelectionGeneration) {
      state.selectedAudioDurationSec = duration;
      updateStartButtonsDomState();
      return duration;
    }
    return null;
  } catch (err) {
    if (currentGen === state.fileSelectionGeneration) {
      state.selectedAudioDurationSec = null;
      updateStartButtonsDomState();
    }
    return null;
  }
}

// ==========================================
// 3. Multi-ASR Run Generation & State
// ==========================================

export function getMultiAsrRunGeneration(): number {
  return state.multiAsrRunGeneration;
}

export function incrementMultiAsrRunGeneration(): number {
  state.multiAsrRunGeneration++;
  return state.multiAsrRunGeneration;
}

export function getMultiAsrStaging(): StagedMultiAsrResult | null {
  return state.staging;
}

export function setMultiAsrStaging(staging: StagedMultiAsrResult | null): void {
  state.staging = staging;
}

export function setMultiAsrProgress(progress: MultiAsrProgress | null): void {
  state.currentProgress = progress;
}

export function getMultiAsrProgress(): MultiAsrProgress | null {
  return state.currentProgress;
}

export function setMultiAsrLastFailed(
  failed: { error: string; engineRecords: EngineExecutionRecord[] } | null
): void {
  state.lastFailedResult = failed;
}

export function resetMultiAsrUiStateForTest(): void {
  state.executionType = "none";
  state.currentExecutionOwnerId = null;
  state.multiAsrRunGeneration = 0;
  state.fileSelectionGeneration = 0;
  state.selectedAudioDurationSec = null;
  state.currentProgress = null;
  state.staging = null;
  state.lastFailedResult = null;
}

// ==========================================
// 4. UI Rendering & DOM Sync
// ==========================================

export function formatPartialAsrReasonMessage(
  reason: "single_engine_only" | "no_segment_timing_anchor" | "no_aligned_candidates"
): { title: string; explanation: string } {
  switch (reason) {
    case "single_engine_only":
      return {
        title: "1つのASRエンジンのみ成功",
        explanation:
          "1つのASRエンジンのみ正常完了したため、複数ASRの統合補正はスキップされました。",
      };
    case "no_segment_timing_anchor":
      return {
        title: "区間タイムスタンプを持つAnchorが不在",
        explanation:
          "時間区間情報を持つASR結果が得られなかったため、複数ASRの統合補正はスキップされました。",
      };
    case "no_aligned_candidates":
      return {
        title: "照合候補なし (統合スキップ)",
        explanation:
          "複数ASRの結果を取得しましたが、同一区間として安全に対応付けられる候補がなかったため、統合補正はスキップされました。",
      };
  }
}

export function syncMultiAsrUiFromState(container: ParentNode = document): void {
  const progressSection = container.querySelector("#multiAsrProgressSection") as HTMLElement | null;
  const resultSection = container.querySelector("#multiAsrResultSection") as HTMLElement | null;

  updateStartButtonsDomState();

  // 1. 実行中 Progress
  if (state.executionType === "multi" && state.currentProgress) {
    const singleResultSection = container.querySelector("#resultSection") as HTMLElement | null;
    if (singleResultSection) {
      singleResultSection.style.display = "none";
    }
    if (progressSection) {
      progressSection.style.display = "";
      const textEl = progressSection.querySelector(".multi-asr-progress-text");
      const barEl = progressSection.querySelector(".multi-asr-progress-bar") as HTMLElement | null;
      if (textEl) {
        textEl.textContent = state.currentProgress.message;
      }
      if (barEl) {
        barEl.style.width = `${state.currentProgress.percent}%`;
      }
    }
  } else if (progressSection) {
    progressSection.style.display = "none";
  }

  // 2. Staging / Result Card
  if (state.executionType === "none" && resultSection) {
    let html = "";
    if (state.lastFailedResult) {
      html += renderFailedCardHtml(state.lastFailedResult);
    }
    if (state.staging) {
      html += renderStagingCardHtml(state.staging);
    }
    if (html) {
      resultSection.style.display = "";
      resultSection.innerHTML = html;
      const singleResultSection = container.querySelector("#resultSection") as HTMLElement | null;
      if (singleResultSection) {
        singleResultSection.style.display = "none";
      }
    } else {
      resultSection.style.display = "none";
      resultSection.innerHTML = "";
    }
  }
}

export function formatCompareTimestamp(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) {
    return "--:--.-";
  }
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  const tenths = Math.floor((sec * 10) % 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

function isCloudAsrEngineId(engineId: string): boolean {
  return engineId === "google_stt" || engineId === "xiaomi_mimo_asr" ||
    engineId.endsWith(":google_stt") || engineId.endsWith(":xiaomi_mimo_asr");
}

export function buildCompareExportPayload(
  res: Extract<MultiAsrOrchestrationResult, { status: "compare_ready" }>
) {
  return {
    schemaVersion: 1,
    mode: "compare" as const,
    anchorEngineId: res.designatedAnchorEngineId,
    anchorAvailable: res.anchorAvailable,
    anchorUnavailableReason: res.anchorUnavailableReason ?? null,
    partialAsrFailure: Boolean(res.partialAsrFailure),
    correctionStatus: res.correctionStatus ?? null,
    correctionError: res.correctionError ?? null,
    engineOrder: [...res.engineOrder],
    mediaPath: res.session.mediaPath,
    mediaFileName: res.session.mediaFileName,
    rawGoogleResponses: res.rawGoogleResponses ?? null,
    compareInput: res.compareInput ?? null,
    llmCorrections: res.llmCorrections ?? null,
    finalDocument: res.finalDocument ?? null,
    results: res.engineOrder.map((engineId) => {
      const record = res.engineRecords.find((r) => r.engineId === engineId);
      const engineResult = res.session.results[engineId];
      return {
        engineId,
        displayName: engineResult?.displayName ?? record?.displayName ?? engineId,
        status: record?.status ?? (engineResult ? "success" : "failed"),
        error: record?.error ?? null,
        timingGranularity: engineResult?.timingGranularity ?? record?.timingGranularity ?? null,
        isDesignatedAnchor: engineId === res.designatedAnchorEngineId,
        document: engineResult?.document ?? null,
      };
    }),
  };
}

function renderCompareColumnsHtml(
  res: Extract<MultiAsrOrchestrationResult, { status: "compare_ready" }>
): string {
  const columns = res.engineOrder
    .map((engineId, index) => {
      const isAnchor = engineId === res.designatedAnchorEngineId;
      const roleLabel = isAnchor
        ? res.anchorAvailable ? `ASRエンジン ${index + 1} (基準)` : `ASRエンジン ${index + 1} (基準時刻なし)`
        : `ASRエンジン ${index + 1}`;
      const record = res.engineRecords.find((r) => r.engineId === engineId);
      const engineResult = res.session.results[engineId];
      const displayName = engineResult?.displayName ?? record?.displayName ?? engineId;
      const isSuccess = Boolean(engineResult);
      const isGoogle = engineId === "cloud:google_stt";
      const timingNote = !isSuccess
        ? "失敗"
        : isAnchor
          ? res.anchorAvailable
            ? isGoogle
              ? "基準タイムスタンプ (Google単語単位)"
              : "基準タイムスタンプ (区間単位)"
            : res.anchorUnavailableReason === "invalid_anchor_timestamps"
              ? "基準利用不可 (タイムスタンプ不正)"
              : isGoogle
                ? "基準利用不可 (単語時刻なし)"
                : "基準利用不可 (全体単位)"
          : isCloudAsrEngineId(engineId)
            ? isGoogle
              ? "Google単語タイムスタンプ"
              : "時間情報なし (テキストのみ)"
          : `ASRエンジン ${index + 1}の独立タイムスタンプ (再配置なし)`;

      const segmentsHtml = isSuccess && engineResult
        ? engineResult.document.segments.length > 0
          ? engineResult.document.segments
            .map(
              (seg) => `
                <div class="compare-segment-item">
              <span class="compare-segment-time">${engineResult?.timingGranularity === "whole_audio" && isCloudAsrEngineId(engineId) ? "[時間情報なし]" : `[${formatCompareTimestamp(seg.start)} - ${formatCompareTimestamp(seg.end)}]`}</span>
                  <span class="compare-segment-text">${escapeHtml(seg.text)}</span>
                </div>
              `
            )
            .join("")
          : engineResult.document.transcriptTextWithoutTiming
            ? `<div class="compare-segment-item"><span class="compare-segment-time">[時間情報なし]</span><span class="compare-segment-text">${escapeHtml(engineResult.document.transcriptTextWithoutTiming)}</span></div>`
            : `<p class="card-description">文字起こしテキストがありません。</p>`
        : `<p class="card-error-text">${escapeHtml(record?.error || "文字起こしに失敗しました")}</p>`;

      return `
        <div class="multi-asr-compare-column" data-compare-engine="${escapeHtml(engineId)}">
          <div class="compare-column-header">
            <span class="compare-role-badge">${escapeHtml(roleLabel)}</span>
            <strong class="compare-engine-name">${escapeHtml(displayName)}</strong>
            <span class="engine-badge ${isSuccess ? "status-success" : "status-failed"}">[${isSuccess ? "完了" : "失敗"}]</span>
          </div>
          <div class="compare-timing-note">${escapeHtml(timingNote)}</div>
          <div class="compare-segments-list">${segmentsHtml}</div>
        </div>
      `;
    })
    .join("");

  return `<div class="multi-asr-compare-grid">${columns}</div>`;
}

export function getMultiAsrResultText(res: MultiAsrOrchestrationResult): string {
  if (res.status !== "compare_ready") return "";
  const anchorResult = res.session.results[res.designatedAnchorEngineId];
  const firstFallbackId = res.engineOrder.find((id: string) => Boolean(res.session.results[id]));
  const firstFallbackResult = firstFallbackId ? res.session.results[firstFallbackId] : undefined;
  const targetDoc = res.finalDocument ?? anchorResult?.document ?? firstFallbackResult?.document;
  if (!targetDoc) return "";
  if (targetDoc.segments.length > 0) {
    return targetDoc.segments.map((s) => s.text).join("\n");
  }
  return targetDoc.transcriptTextWithoutTiming ?? "";
}

export function renderStagingCardHtml(staging: StagedMultiAsrResult): string {
  const res = staging.result;
  if (res.status === "success") {
    const isZeroProposal = res.staging.proposals.length === 0;
    const anchorEngine = res.staging.session.anchorEngineId;
    const proposalCount = res.staging.proposals.length;
    const totalCandidates = res.staging.alignment.groups.reduce(
      (sum, g) => sum + g.candidates.length,
      0
    );

    return `
      <div class="multi-asr-card card-success">
        <div class="card-header">
          <span class="material-symbols-outlined icon-success">
            ${isZeroProposal ? "check_circle" : "auto_awesome"}
          </span>
          <div class="card-header-titles">
            <h4 class="card-title">
              ${isZeroProposal ? "Multi-ASR 完了 (補正なし)" : `Multi-ASR 統合補正完了 (${proposalCount}件の提案)`}
            </h4>
            <span class="card-subtitle">Anchor: ${escapeHtml(anchorEngine)} | 照合候補: ${totalCandidates}件</span>
          </div>
        </div>
        <div class="card-body">
          <p class="card-description">
            ${
              isZeroProposal
                ? "複数ASRを比較照合しましたが、Anchorのテキストが最も妥当と判断されたため、修正提案はありませんでした。"
                : "複数ASRの時間軸照合とLLM統合補正が完了しました。エディターで差分をプレビュー・適用できます。"
            }
          </p>
          ${renderEngineSummaryList(res.staging.engineRecords)}
        </div>
        <div class="card-actions">
          <button id="btnOpenMultiAsrInEditor" class="btn btn-primary" type="button">
            <span class="material-symbols-outlined">edit_note</span>
            <span>${isZeroProposal ? "正本エディターで開く" : "統合候補をレビュー"}</span>
          </button>
        </div>
      </div>
    `;
  }

  if (res.status === "partial_asr_only") {
    const reasonInfo = formatPartialAsrReasonMessage(res.reason);
    const anchorEngine = res.session.anchorEngineId;

    return `
      <div class="multi-asr-card card-warning">
        <div class="card-header">
          <span class="material-symbols-outlined icon-warning">info</span>
          <div class="card-header-titles">
            <h4 class="card-title">${escapeHtml(reasonInfo.title)}</h4>
            <span class="card-subtitle">利用可能Engine: ${escapeHtml(anchorEngine)}</span>
          </div>
        </div>
        <div class="card-body">
          <p class="card-description">${escapeHtml(reasonInfo.explanation)}</p>
          ${renderEngineSummaryList(res.engineRecords)}
        </div>
        <div class="card-actions">
          <button id="btnOpenMultiAsrInEditor" class="btn btn-secondary" type="button">
            <span class="material-symbols-outlined">edit_note</span>
            <span>ASR結果を開く (${escapeHtml(anchorEngine)})</span>
          </button>
        </div>
      </div>
    `;
  }

  if (res.status === "compare_ready") {
    const anchorResult = res.session.results[res.designatedAnchorEngineId];
    const firstFallbackId = res.engineOrder.find((id) => Boolean(res.session.results[id]));
    const firstFallbackResult = firstFallbackId ? res.session.results[firstFallbackId] : undefined;
    const anchorRecord = res.engineRecords.find((r) => r.engineId === res.designatedAnchorEngineId);
    const anchorName = anchorResult?.displayName ?? anchorRecord?.displayName ?? res.designatedAnchorEngineId;

    const failedRecords = res.engineRecords.filter((r) => r.status === "failed");
    const hasCorrectedFinal =
      res.correctionStatus === "success" && Boolean(res.finalDocument);
    const hasCorrectionFailure = res.correctionStatus === "failed";

    const statusTitle = res.partialAsrFailure
      ? "Multi-ASR 部分成功 (片側ASR失敗・比較補正なし)"
      : hasCorrectedFinal
        ? "Multi-ASR 2エンジン比較LLM補正完了"
        : hasCorrectionFailure
          ? "Multi-ASR 比較LLM補正失敗 (生結果は保持)"
          : res.anchorAvailable
            ? "Multi-ASR 結果比較"
            : "Multi-ASR 結果比較 (基準時刻不在)";

    const anchorIndex = res.engineOrder.indexOf(res.designatedAnchorEngineId) + 1;
    const anchorLabel = `ASRエンジン ${anchorIndex || 1}`;
    const failedSummaryText = failedRecords
      .map((r) => `${r.displayName || r.engineId}: ${r.error || "不明なエラー"}`)
      .join(" / ");

    const statusDescription = res.partialAsrFailure
      ? `片方のASRが失敗したため比較補正は実行せず、成功した生結果のみを表示しています（単一ASR補正へ自動切替しません）。失敗: ${failedSummaryText}`
      : hasCorrectionFailure
        ? `LLM比較補正に失敗しました（${res.correctionError || "詳細不明"}）。補正済み最終結果は生成されていませんが、両エンジンの生結果は保持されています。`
        : hasCorrectedFinal
          ? `${anchorLabel}（${anchorName}）のタイムスタンプを基準として保持し、両エンジンの結果を比較してLLM補正済み最終結果を生成しました。`
          : res.anchorAvailable
            ? `${anchorLabel}（${anchorName}）の区間タイムスタンプを基準として保持し、両方の生結果を並べて比較しています。`
            : res.anchorUnavailableReason === "first_engine_failed"
              ? `${anchorLabel}（${anchorName}）が失敗したため基準タイムスタンプは不在です。もう一方を自動で基準へ切り替えず、時間基準付き比較は利用不可としています。`
              : res.anchorUnavailableReason === "invalid_anchor_timestamps"
                ? `${anchorLabel}（${anchorName}）のタイムスタンプが不正（負値・非有限・範囲外等）のため、基準タイムスタンプは不在です。もう一方を自動で基準へ切り替えず、時間基準付き比較は利用不可としています。`
                : `${anchorLabel}（${anchorName}）が区間タイムスタンプを持たないため、時間基準付き比較は利用不可です（生テキストのみ比較できます）。`;

    const apiAnchorHasNoTiming =
      !res.partialAsrFailure &&
      isCloudAsrEngineId(res.designatedAnchorEngineId) &&
      !res.anchorAvailable;
    const canOpenInEditor =
      !hasCorrectionFailure &&
      res.anchorUnavailableReason !== "invalid_anchor_timestamps" &&
      !apiAnchorHasNoTiming;
    const openTargetName = canOpenInEditor
      ? hasCorrectedFinal
        ? `${anchorName} 補正済み最終結果`
        : anchorResult?.displayName ?? firstFallbackResult?.displayName
      : undefined;
    const openBtnLabel = hasCorrectedFinal
      ? `補正済み最終結果を開く (${anchorName})`
      : res.anchorAvailable
        ? `基準結果を開く (${openTargetName})`
        : anchorResult
          ? `ASRエンジン ${anchorIndex || 1}の結果を開く (基準時刻なし: ${openTargetName})`
          : `結果を開く (基準外: ${openTargetName})`;

    const canRetryCompareCorrection =
      hasCorrectionFailure && !res.partialAsrFailure && res.anchorAvailable;
    const isSimpleSuccess =
      !res.partialAsrFailure &&
      !hasCorrectionFailure &&
      (hasCorrectedFinal || res.anchorAvailable) &&
      Boolean(openTargetName);

    if (isSimpleSuccess) {
      const targetDoc = res.finalDocument ?? anchorResult?.document ?? firstFallbackResult?.document;
      const segCount = targetDoc?.segments.length ?? 0;
      const subText = hasCorrectedFinal
        ? `基準: ${anchorName} (${segCount}件) | 比較LLM補正を適用しました`
        : `基準: ${anchorName} (${segCount}件)`;
      return `
      <div class="multi-asr-card card-success">
        <div class="card-header">
          <span class="material-symbols-outlined icon-success">check_circle</span>
          <div class="card-header-titles">
            <h4 class="card-title">${escapeHtml(statusTitle)}</h4>
            <p class="correction-status-badge" style="display:block; margin: 2px 0 0;">${escapeHtml(subText)}</p>
          </div>
        </div>
        <div class="card-actions">
          <button id="btnOpenMultiAsrInEditor" class="btn btn-primary" type="button">
            <span class="material-symbols-outlined">edit_note</span>
            <span>正本編集を開く</span>
          </button>
          <button id="btnCopyMultiAsrResultText" class="btn btn-secondary" type="button">
            <span class="material-symbols-outlined">content_copy</span>
            <span>コピー</span>
          </button>
          <button id="btnSaveMultiAsrResultText" class="btn btn-secondary" type="button">
            <span class="material-symbols-outlined">save</span>
            <span>保存</span>
          </button>
          <button id="btnCopyMultiAsrCompareJson" class="btn btn-secondary" type="button">
            <span class="material-symbols-outlined">data_object</span>
            <span>比較JSONをコピー</span>
          </button>
        </div>
      </div>
    `;
    }

    return `
      <div class="multi-asr-card ${res.anchorAvailable && !res.partialAsrFailure && !hasCorrectionFailure ? "card-success" : "card-warning"}">
        <div class="card-header">
          <span class="material-symbols-outlined ${res.anchorAvailable && !res.partialAsrFailure && !hasCorrectionFailure ? "icon-success" : "icon-warning"}">
            ${res.anchorAvailable && !res.partialAsrFailure && !hasCorrectionFailure ? "compare" : "info"}
          </span>
          <div class="card-header-titles">
            <h4 class="card-title">${escapeHtml(statusTitle)}</h4>
            <span class="card-subtitle">${res.anchorAvailable ? "基準エンジン" : "基準指定"}: ${escapeHtml(anchorLabel)} (${escapeHtml(anchorName)}) | 実行順: ${escapeHtml(res.engineOrder.map((id, index) => `エンジン${index + 1}: ${id}`).join(" → "))}</span>
          </div>
        </div>
        <div class="card-body">
          <p class="card-description">${escapeHtml(statusDescription)}</p>
          ${renderCompareColumnsHtml(res)}
        </div>
        <div class="card-actions">
          ${
            canRetryCompareCorrection
              ? `<button id="btnRetryMultiAsrCompareCorrection" class="btn btn-primary" type="button" ${isAsrRunning() ? "disabled" : ""}>
                   <span class="material-symbols-outlined">auto_fix_high</span>
                   <span>LLM比較補正を再実行</span>
                 </button>`
              : ""
          }
          ${
            openTargetName
              ? `<button id="btnOpenMultiAsrInEditor" class="btn btn-primary" type="button">
                   <span class="material-symbols-outlined">edit_note</span>
                   <span>${escapeHtml(openBtnLabel)}</span>
                 </button>`
              : ""
          }
          <button id="btnCopyMultiAsrCompareJson" class="btn btn-secondary" type="button">
            <span class="material-symbols-outlined">content_copy</span>
            <span>比較JSONをコピー</span>
          </button>
        </div>
      </div>
    `;
  }

  return "";
}

export function renderFailedCardHtml(failed: {
  error: string;
  engineRecords: EngineExecutionRecord[];
}): string {
  return `
    <div class="multi-asr-card card-error">
      <div class="card-header">
        <span class="material-symbols-outlined icon-error">error</span>
        <div class="card-header-titles">
          <h4 class="card-title">Multi-ASR 処理エラー</h4>
        </div>
      </div>
      <div class="card-body">
        <p class="card-error-text">${escapeHtml(failed.error)}</p>
        ${renderEngineSummaryList(failed.engineRecords)}
      </div>
    </div>
  `;
}

function renderEngineSummaryList(records: EngineExecutionRecord[]): string {
  if (!records || records.length === 0) return "";
  const items = records
    .map((r) => {
      const isSuccess = r.status === "success";
      const badgeClass = isSuccess ? "status-success" : "status-failed";
      const statusText = isSuccess ? "完了" : "失敗";
      const timingText = r.timingGranularity === "segment" ? "区間単位" : "全体単位";
      return `
        <li class="engine-record-item">
          <span class="engine-name">${escapeHtml(r.displayName || r.engineId)}</span>
          <span class="engine-badge ${badgeClass}">[${statusText}]</span>
          <span class="engine-timing">${isSuccess ? timingText : escapeHtml(r.error || "")}</span>
        </li>
      `;
    })
    .join("");

  return `
    <div class="engine-summary-container">
      <div class="engine-summary-header">各エンジン実行結果:</div>
      <ul class="engine-record-list">${items}</ul>
    </div>
  `;
}

// ==========================================
// 5. 安全な Editor Handoff トランザクション
// ==========================================

export interface PreparedHandoffData {
  document: TranscriptDocument;
  proposalsMap: Map<string, CorrectionProposal[]> | null;
  compareContext?: EditorCompareContext | null;
}

export function partitionCoarsePartnerTextForAnchors(
  partnerText: string,
  _partnerRange: { start: number; end: number },
  anchors: ReadonlyArray<{ id: string; start: number; end: number; text: string }>
): Map<string, string> {
  const result = new Map<string, string>();
  if (anchors.length === 0) return result;
  if (anchors.length === 1) {
    result.set(anchors[0].id, partnerText);
    return result;
  }

  const sorted = [...anchors].sort((a, b) => a.start - b.start);
  const totalAnchorDur = sorted.reduce((sum, a) => sum + Math.max(0, a.end - a.start), 0);
  const extractPrefixes = (text: string): string[] => {
    const cleaned = text.replace(/^[\s、。，．,.!?！？「」『』()（）]+/, "");
    const out: string[] = [];
    for (const len of [6, 4, 2]) {
      if (cleaned.length >= len) {
        const p = cleaned.slice(0, len);
        if (!out.includes(p)) out.push(p);
      }
    }
    return out;
  };

  const windowRadius = Math.max(40, Math.round(partnerText.length / sorted.length) * 3);
  let cursor = 0;
  let cumDur = 0;

  for (let k = 1; k < sorted.length; k++) {
    cumDur += Math.max(0, sorted[k - 1].end - sorted[k - 1].start);
    const ratio = totalAnchorDur > 0 ? cumDur / totalAnchorDur : k / sorted.length;
    const expectedPos = Math.max(cursor, Math.min(partnerText.length, Math.round(partnerText.length * ratio)));
    const winStart = Math.max(cursor, expectedPos - windowRadius);
    const winEnd = Math.min(partnerText.length, expectedPos + windowRadius);

    let splitPos: number | null = null;
    for (const prefix of extractPrefixes(sorted[k].text)) {
      let bestIdx = -1;
      let bestDist = Infinity;
      let searchFrom = winStart;
      while (searchFrom <= winEnd - prefix.length) {
        const found = partnerText.indexOf(prefix, searchFrom);
        if (found === -1 || found > winEnd - prefix.length) break;
        const dist = Math.abs(found - expectedPos);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = found;
        }
        searchFrom = found + 1;
      }
      if (bestIdx !== -1) {
        splitPos = bestIdx;
        break;
      }
    }

    if (splitPos === null) {
      const snapStart = Math.max(cursor, expectedPos - 25);
      const snapEnd = Math.min(partnerText.length, expectedPos + 25);
      const snapRegion = partnerText.slice(snapStart, snapEnd);
      const sentenceRe = /[。！？\n]/g;
      const commaRe = /[、]/g;
      for (const re of [sentenceRe, commaRe]) {
        let bestSnap = -1;
        let bestDist = Infinity;
        let m: RegExpExecArray | null;
        while ((m = re.exec(snapRegion)) !== null) {
          const candidatePos = snapStart + m.index + 1;
          const dist = Math.abs(candidatePos - expectedPos);
          if (dist < bestDist) {
            bestDist = dist;
            bestSnap = candidatePos;
          }
        }
        if (bestSnap !== -1) {
          splitPos = bestSnap;
          break;
        }
      }
    }

    const finalSplit = Math.max(cursor, Math.min(partnerText.length, splitPos ?? expectedPos));
    result.set(sorted[k - 1].id, partnerText.slice(cursor, finalSplit));
    cursor = finalSplit;
  }

  result.set(sorted[sorted.length - 1].id, partnerText.slice(cursor));
  return result;
}

export function buildEditorCompareContext(
  res: Extract<MultiAsrOrchestrationResult, { status: "compare_ready" }>
): EditorCompareContext | null {
  const engine1Id = res.engineOrder[0];
  const engine2Id = res.engineOrder[1];
  if (!engine1Id || !engine2Id) return null;

  const getDisplayName = (engineId: string) => {
    const engineRes = res.session.results[engineId];
    const rec = res.engineRecords.find((r) => r.engineId === engineId);
    return engineRes?.displayName ?? rec?.displayName ?? engineId;
  };

  const engine1Label = `エンジン1 (${getDisplayName(engine1Id)})`;
  const engine2Label = `エンジン2 (${getDisplayName(engine2Id)})`;
  const anchorEngineIndex: 1 | 2 = res.designatedAnchorEngineId === engine2Id ? 2 : 1;
  const partnerEngineIndex: 1 | 2 = anchorEngineIndex === 1 ? 2 : 1;
  const partnerEngineId = anchorEngineIndex === 1 ? engine2Id : engine1Id;

  const engine1Doc = res.session.results[engine1Id]?.document;
  const engine2Doc = res.session.results[engine2Id]?.document;
  const anchorDoc = res.session.results[res.designatedAnchorEngineId]?.document;
  const partnerDoc = res.session.results[partnerEngineId]?.document;
  const targetDoc = res.finalDocument ?? anchorDoc ?? engine1Doc ?? engine2Doc;
  if (!targetDoc) return null;

  let engine1WholeText: string | undefined =
    engine1Doc && engine1Doc.segments.length === 0 && engine1Doc.transcriptTextWithoutTiming
      ? engine1Doc.transcriptTextWithoutTiming
      : undefined;
  let engine2WholeText: string | undefined =
    engine2Doc && engine2Doc.segments.length === 0 && engine2Doc.transcriptTextWithoutTiming
      ? engine2Doc.transcriptTextWithoutTiming
      : undefined;

  if (res.compareInput?.partnerWholeTextWithoutTiming) {
    if (partnerEngineIndex === 1 && !engine1WholeText) {
      engine1WholeText = res.compareInput.partnerWholeTextWithoutTiming;
    } else if (partnerEngineIndex === 2 && !engine2WholeText) {
      engine2WholeText = res.compareInput.partnerWholeTextWithoutTiming;
    }
  }

  const rowsBySegmentId: Record<string, EditorCompareSegmentRow> = {};
  const unalignedPartnerSegments: EditorCompareUnalignedSegment[] = [];

  const engine1Untimed = res.session.results[engine1Id]?.timingGranularity === "whole_audio";
  const engine2Untimed = res.session.results[engine2Id]?.timingGranularity === "whole_audio";

  const makeRow = (
    anchorSeg: { start: number; end: number },
    anchorText: string,
    partnerText: string,
    partnerRange?: { start: number; end: number }
  ): EditorCompareSegmentRow => {
    const anchorValid = anchorSeg.end > anchorSeg.start && anchorSeg.start >= 0;
    const partnerValid =
      partnerRange !== undefined && partnerRange.end > partnerRange.start && partnerRange.start >= 0;
    if (anchorEngineIndex === 1) {
      return {
        engine1Text: anchorText,
        engine2Text: partnerText,
        engine1Start: !engine1Untimed && anchorValid ? anchorSeg.start : undefined,
        engine1End: !engine1Untimed && anchorValid ? anchorSeg.end : undefined,
        engine2Start: !engine2Untimed && partnerValid ? partnerRange.start : undefined,
        engine2End: !engine2Untimed && partnerValid ? partnerRange.end : undefined,
      };
    }
    return {
      engine1Text: partnerText,
      engine2Text: anchorText,
      engine1Start: !engine1Untimed && partnerValid ? partnerRange.start : undefined,
      engine1End: !engine1Untimed && partnerValid ? partnerRange.end : undefined,
      engine2Start: !engine2Untimed && anchorValid ? anchorSeg.start : undefined,
      engine2End: !engine2Untimed && anchorValid ? anchorSeg.end : undefined,
    };
  };

  if (res.compareInput) {
    const itemBySegId = new Map(res.compareInput.items.map((item) => [item.segmentId, item]));
    const matchedUnalignedIndices = new Set<number>();

    // 粗粒度パートナーセグメントが複数基準セグメントにまたがる場合は単調分割して割り当てる
    const unalignedSlicesBySegId = new Map<string, Array<{ text: string; start: number; end: number }>>();
    const anchorDocTextById = new Map<string, string>();
    for (const seg of targetDoc.segments) {
      const item = itemBySegId.get(seg.id);
      anchorDocTextById.set(
        seg.id,
        item ? item.anchorText : (anchorDoc?.segments.find((s) => s.id === seg.id)?.text ?? seg.text),
      );
    }

    res.compareInput.unalignedPartnerSegments.forEach((u, idx) => {
      if (!(u.end > u.start)) return;
      const overlappingAnchors = targetDoc.segments.filter((seg) => {
        const item = itemBySegId.get(seg.id);
        const hasCandidates = Boolean(item && item.partnerCandidates.length > 0);
        return !hasCandidates && seg.end > seg.start && u.start < seg.end && u.end > seg.start;
      });
      if (overlappingAnchors.length === 0) return;

      matchedUnalignedIndices.add(idx);
      const partitioned =
        overlappingAnchors.length >= 2
          ? partitionCoarsePartnerTextForAnchors(
              u.text,
              { start: u.start, end: u.end },
              overlappingAnchors.map((s) => ({
                id: s.id,
                start: s.start,
                end: s.end,
                text: anchorDocTextById.get(s.id) ?? s.text,
              })),
            )
          : new Map([[overlappingAnchors[0].id, u.text]]);

      for (const seg of overlappingAnchors) {
        const list = unalignedSlicesBySegId.get(seg.id) ?? [];
        list.push({
          text: partitioned.get(seg.id) ?? "",
          start: Math.max(u.start, seg.start),
          end: Math.min(u.end, seg.end),
        });
        unalignedSlicesBySegId.set(seg.id, list);
      }
    });

    // compareInput.items[].partnerCandidates に同一の粗粒度パートナーセグメントが複数行またいで含まれる場合も単調分割する
    const candidateOccurrences = new Map<
      string,
      {
        text: string;
        start: number;
        end: number;
        anchors: Array<{ id: string; start: number; end: number; text: string }>;
      }
    >();
    for (const seg of targetDoc.segments) {
      const item = itemBySegId.get(seg.id);
      if (!item || item.partnerCandidates.length === 0) continue;
      for (const c of item.partnerCandidates) {
        const key = `${c.engineId}::${c.segmentId}`;
        let group = candidateOccurrences.get(key);
        if (!group) {
          group = { text: c.text, start: c.start, end: c.end, anchors: [] };
          candidateOccurrences.set(key, group);
        }
        group.anchors.push({
          id: seg.id,
          start: seg.start,
          end: seg.end,
          text: anchorDocTextById.get(seg.id) ?? seg.text,
        });
      }
    }
    const partitionedCandidateSlices = new Map<string, string>();
    for (const [key, group] of candidateOccurrences.entries()) {
      if (group.anchors.length < 2) continue;
      const partitioned = partitionCoarsePartnerTextForAnchors(
        group.text,
        { start: group.start, end: group.end },
        group.anchors,
      );
      for (const anchor of group.anchors) {
        partitionedCandidateSlices.set(`${anchor.id}::${key}`, partitioned.get(anchor.id) ?? "");
      }
    }

    for (const seg of targetDoc.segments) {
      const item = itemBySegId.get(seg.id);
      const anchorText = anchorDocTextById.get(seg.id) ?? "";
      let partnerText = item
        ? item.partnerCandidates
            .map((c) => partitionedCandidateSlices.get(`${seg.id}::${c.engineId}::${c.segmentId}`) ?? c.text)
            .join("\n")
        : "";
      let partnerRange: { start: number; end: number } | undefined =
        item && item.partnerCandidates.length > 0
          ? {
              start: Math.min(...item.partnerCandidates.map((c) => c.start)),
              end: Math.max(...item.partnerCandidates.map((c) => c.end)),
            }
          : undefined;
      if (!partnerText) {
        const slices = unalignedSlicesBySegId.get(seg.id);
        if (slices && slices.length > 0) {
          partnerText = slices.map((s) => s.text).join("\n");
          partnerRange = {
            start: Math.min(...slices.map((s) => s.start)),
            end: Math.max(...slices.map((s) => s.end)),
          };
        }
      }
      rowsBySegmentId[seg.id] = makeRow(seg, anchorText, partnerText, partnerRange);
    }
    res.compareInput.unalignedPartnerSegments.forEach((u, idx) => {
      if (!matchedUnalignedIndices.has(idx)) {
        unalignedPartnerSegments.push({
          engineIndex: partnerEngineIndex,
          start: u.start,
          end: u.end,
          text: u.text,
        });
      }
    });
  } else {
    const partnerSegments = partnerDoc?.segments ?? [];
    const matchedPartnerIds = new Set<string>();
    const partnerSlicesBySegId = new Map<string, Array<{ text: string; start: number; end: number }>>();

    for (const p of partnerSegments) {
      const overlappingAnchors = targetDoc.segments.filter(
        (seg) => seg.end > seg.start && p.end > p.start && p.start < seg.end && p.end > seg.start,
      );
      if (overlappingAnchors.length === 0) continue;

      matchedPartnerIds.add(p.id);
      const partitioned =
        overlappingAnchors.length >= 2
          ? partitionCoarsePartnerTextForAnchors(
              p.text,
              { start: p.start, end: p.end },
              overlappingAnchors.map((s) => ({
                id: s.id,
                start: s.start,
                end: s.end,
                text: anchorDoc?.segments.find((a) => a.id === s.id)?.text ?? s.text,
              })),
            )
          : new Map([[overlappingAnchors[0].id, p.text]]);

      for (const seg of overlappingAnchors) {
        const list = partnerSlicesBySegId.get(seg.id) ?? [];
        list.push({
          text: partitioned.get(seg.id) ?? "",
          start: Math.max(p.start, seg.start),
          end: Math.min(p.end, seg.end),
        });
        partnerSlicesBySegId.set(seg.id, list);
      }
    }

    for (const seg of targetDoc.segments) {
      const anchorSegText = anchorDoc?.segments.find((s) => s.id === seg.id)?.text ?? seg.text;
      const slices = partnerSlicesBySegId.get(seg.id) ?? [];
      const partnerText = slices.map((s) => s.text).join("\n");
      const partnerRange =
        slices.length > 0
          ? {
              start: Math.min(...slices.map((s) => s.start)),
              end: Math.max(...slices.map((s) => s.end)),
            }
          : undefined;
      rowsBySegmentId[seg.id] = makeRow(seg, anchorSegText, partnerText, partnerRange);
    }
    for (const p of partnerSegments) {
      if (!matchedPartnerIds.has(p.id)) {
        unalignedPartnerSegments.push({
          engineIndex: partnerEngineIndex,
          start: p.start,
          end: p.end,
          text: p.text,
        });
      }
    }
  }

  const outputEngineToken = formatOutputEngineToken(res.engineOrder);
  return {
    engine1Label,
    engine2Label,
    mergedLabel: "統合",
    anchorEngineIndex,
    outputEngineToken: outputEngineToken || undefined,
    rowsBySegmentId,
    unalignedPartnerSegments: unalignedPartnerSegments.length > 0 ? unalignedPartnerSegments : undefined,
    engine1WholeText,
    engine2WholeText,
  };
}

export function prepareHandoffData(
  staging: StagedMultiAsrResult
): PreparedHandoffData | null {
  if (!staging || !staging.result) return null;

  if (staging.result.status === "success") {
    const session = staging.result.staging.session;
    const anchorResult = session.results[session.anchorEngineId];
    if (!anchorResult?.document) return null;

    const proposalsMap = new Map<string, CorrectionProposal[]>();
    for (const prop of staging.result.staging.proposals) {
      const list = proposalsMap.get(prop.segmentId) || [];
      list.push(prop);
      proposalsMap.set(prop.segmentId, list);
    }

    return {
      document: anchorResult.document,
      proposalsMap,
    };
  }

  if (staging.result.status === "partial_asr_only") {
    const session = staging.result.session;
    const anchorResult = session.results[session.anchorEngineId];
    if (!anchorResult?.document) return null;

    return {
      document: anchorResult.document,
      proposalsMap: null,
    };
  }

  if (staging.result.status === "compare_ready") {
    const res = staging.result;
    if (res.correctionStatus === "failed") {
      return null;
    }
    if (res.correctionStatus === "success" && res.finalDocument) {
      return {
        document: res.finalDocument,
        proposalsMap: null,
        compareContext: buildEditorCompareContext(res),
      };
    }
    if (
      res.anchorUnavailableReason === "invalid_anchor_timestamps" ||
      (!res.partialAsrFailure && isCloudAsrEngineId(res.designatedAnchorEngineId) && !res.anchorAvailable)
    ) {
      return null;
    }
    const anchorDoc = res.session.results[res.designatedAnchorEngineId]?.document;
    if (anchorDoc) {
      return {
        document: anchorDoc,
        proposalsMap: null,
        compareContext: buildEditorCompareContext(res),
      };
    }
    const fallbackId = res.engineOrder.find((id) => Boolean(res.session.results[id]?.document));
    const fallbackDoc = fallbackId ? res.session.results[fallbackId]?.document : undefined;
    if (!fallbackDoc) return null;
    return {
      document: fallbackDoc,
      proposalsMap: null,
      compareContext: buildEditorCompareContext(res),
    };
  }

  return null;
}

export async function executeEditorHandoff(
  staging: StagedMultiAsrResult,
  navigateTo: (page: any) => Promise<any>,
  setEditorDocWithProposals: (
    doc: TranscriptDocument,
    proposals: Map<string, CorrectionProposal[]>,
    filePath: string | null,
    compareContext?: EditorCompareContext | null
  ) => void,
  setEditorDoc: (
    doc: TranscriptDocument,
    filePath: string | null,
    initialProposals?: Map<string, CorrectionProposal[]> | null,
    compareContext?: EditorCompareContext | null
  ) => void,
  renderEditor: (nav: any) => void
): Promise<boolean> {
  // 1. 事前準備 & 検証 (失敗時はEditor状態に一切触らない)
  const prepared = prepareHandoffData(staging);
  if (!prepared) {
    throw new Error("Multi-ASR Staging データの準備に失敗しました");
  }

  // 2. Dirty Guard
  if (isEditorDirty()) {
    const confirmed = await confirmDiscardChanges();
    if (!confirmed) {
      return false; // キャンセルされたため何もしない
    }
  }

  // 3. ナビゲーション実行
  const navResult = await navigateTo("editor");
  if (navResult !== "completed") {
    return false; // ナビゲーションが完了しなかった場合はEditor状態を変更しない
  }

  // 4. ナビゲーション確定後にアトミックにドキュメント置換
  const compareCtx = prepared.compareContext ?? null;
  if (prepared.proposalsMap && prepared.proposalsMap.size > 0) {
    setEditorDocWithProposals(prepared.document, prepared.proposalsMap, null, compareCtx);
  } else {
    setEditorDoc(prepared.document, null, null, compareCtx);
  }
  renderEditor(navigateTo);

  // 5. Staging を安全にクリア
  if (state.staging === staging) {
    state.staging = null;
  }

  return true;
}

// ==========================================
// 6. Multi-ASR UI 実行エントリポイント
// ==========================================

export interface StartMultiAsrUiOptions {
  targetFilePath?: string;
  duration?: number | null;
  invokeFn?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  engines?: MultiAsrEngineSpec[];
  executionMode?: MultiAsrExecutionMode;
  engineOrder?: string[];
  anchorEngineId?: string;
  compareCorrectionProvider?: CompareCorrectionProvider;
  showDialogFn?: (dialog: { title: string; message: string; type?: "error" | "info" | "success" }) => Promise<void> | void;
  onJobIdChange?: (jobId: string | null, engineId?: string) => void;
  isCancelled?: () => boolean;
  useDictionary?: boolean;
  useBackground?: boolean;
  language?: string;
}

export const MULTI_ASR_ENGINE_CATALOG: ReadonlyArray<{
  engineId: string;
  displayName: string;
  timingGranularity: "segment" | "whole_audio";
}> = [
  { engineId: "kotoba-whisper", displayName: "Kotoba Whisper v2.0", timingGranularity: "segment" },
  { engineId: "reazonspeech", displayName: "ReazonSpeech v2.0", timingGranularity: "whole_audio" },
  { engineId: "qwen3-asr", displayName: "Qwen3 ASR", timingGranularity: "whole_audio" },
];

export const MULTI_ASR_API_ENGINE_CATALOG: ReadonlyArray<{ engineId: string; displayName: string }> = [
  { engineId: "google_stt", displayName: "Google Cloud Speech-to-Text" },
  { engineId: "xiaomi_mimo_asr", displayName: "Xiaomi MiMo Speech Recognition" },
];

export function createMultiAsrEnginesByOrder(
  engineOrder: string[] | undefined,
  invokeFn: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>,
  onJobIdChange?: (jobId: string | null, engineId?: string) => void,
  language = "ja",
  rawGoogleResponses?: Record<string, GoogleSttRawResponse>,
  expectedDurationSec?: number,
): MultiAsrEngineSpec[] {
  const requested = engineOrder?.length ? engineOrder : ["local:kotoba-whisper", "local:reazonspeech", "local:qwen3-asr"];
  const configs = requested.map((choice) => {
    const separator = choice.indexOf(":");
    const sourceMode = separator > 0
      ? choice.slice(0, separator)
      : choice === "google_stt" || choice === "xiaomi_mimo_asr" ? "cloud" : "local";
    const engineId = separator > 0 ? choice.slice(separator + 1) : choice;
    const catalog = sourceMode === "cloud" ? MULTI_ASR_API_ENGINE_CATALOG : MULTI_ASR_ENGINE_CATALOG;
    const entry = catalog.find((item) => item.engineId === engineId);
    if (!entry || (sourceMode !== "cloud" && sourceMode !== "local")) return null;
    const timingGranularity: TimingGranularity | undefined =
      sourceMode === "cloud"
        ? (engineId === "google_stt" ? "segment" : "whole_audio")
        : undefined;
    return {
      choiceId: `${sourceMode}:${engineId}`,
      sourceMode,
      engineId,
      displayName: entry.displayName,
      timingGranularity,
    };
  }).filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  return configs.map(({ choiceId, sourceMode, engineId, displayName, timingGranularity }) => ({
    engineId: choiceId,
    displayName,
    timingGranularity,
    runTranscription: async (
      mediaPath: string,
      runOptions?: {
        isCancelled?: () => boolean;
        referenceSegments?: Array<{ speaker: string | null; start: number; end: number }>;
      },
    ) => {
      const currentEngineJobId = crypto.randomUUID();
      onJobIdChange?.(currentEngineJobId, choiceId);
      try {
        if (sourceMode === "cloud") {
          const settings = await invokeFn<SavedAppSettings>("load_api_settings");
          const provider = settings.providers?.[engineId];
          let transcript = "";
          const mediaFileName = mediaPath.split(/[\\/]/).pop() || mediaPath;
          if (engineId === "google_stt") {
            const options = provider?.options ?? {};
            const authStatus = await invokeFn<{
              state: string;
              projectId?: string;
            }>("google_auth_get_status");
            if (authStatus.state !== "connected") {
              throw new Error("Googleアカウントにログインしてください");
            }
            const projectId = authStatus.projectId?.trim() ?? "";
            const location = options.location?.trim() || "us-central1";
            if (!projectId) throw new Error("Google Speech-to-TextのプロジェクトIDを設定してください");
            const langCode = language.toLowerCase().startsWith("en") ? "en-US" : language.toLowerCase().startsWith("zh") ? "cmn-Hans-CN" : "ja-JP";
            const result = await invokeFn<{
              transcript?: string;
              rawResponse?: GoogleSttRawResponse;
              raw_response?: GoogleSttRawResponse;
            }>("google_stt_recognize", {
              input: {
                projectId,
                location,
                recognizerId: options.recognizer_id?.trim() || "_",
                languageCode: langCode,
                model: "chirp_2",
                audioPath: mediaPath,
              },
            });
            transcript = result.transcript ?? "";
            const rawResponse = result.rawResponse ?? result.raw_response;
            if (rawResponse !== undefined) {
              if (rawGoogleResponses) {
                rawGoogleResponses[choiceId] = rawResponse;
              }
              const converted = convertGoogleRawResponseToTranscriptDocument({
                rawResponse,
                mediaPath,
                mediaFileName,
                language,
                sourceRunId: currentEngineJobId,
                expectedDurationSec,
                transcriptFallback: transcript,
              });
              if (converted.ok) {
                return converted.document;
              }
              if (transcript.trim() || converted.documentWithoutTiming.transcriptTextWithoutTiming?.trim()) {
                return converted.documentWithoutTiming;
              }
              throw new Error(converted.reason || `${displayName} から有効な単語タイムスタンプ付き結果が返されませんでした`);
            }
          } else if (engineId === "xiaomi_mimo_asr") {
            const apiLanguage = language.toLowerCase().startsWith("en") ? "en" : language.toLowerCase().startsWith("zh") ? "zh" : "auto";
            const result = await invokeFn<{ transcript?: string }>("xiaomi_mimo_asr_recognize", {
              input: {
                baseUrl: provider?.base_url?.trim() || "https://api.xiaomimimo.com/v1",
                model: provider?.default_model?.trim() || "mimo-v2.5-asr",
                language: apiLanguage,
                audioPath: mediaPath,
              },
            });
            transcript = result.transcript ?? "";
          } else {
            throw new Error(`未対応のASR APIです: ${engineId}`);
          }
          if (!transcript.trim()) {
            throw new Error(`${displayName} から文字起こしテキストが返されませんでした`);
          }
          const now = new Date().toISOString();
          return {
            schemaVersion: 1,
            mediaPath,
            mediaFileName,
            createdAt: now,
            updatedAt: now,
            language,
            sourceEngine: choiceId,
            sourceRunId: currentEngineJobId,
            // Keep text-only output out of timed segments: 0..0 would fabricate a timestamp.
            segments: [],
            transcriptTextWithoutTiming: transcript,
          };
        }
        const refSegments =
          engineId === "reazonspeech" &&
          Array.isArray(runOptions?.referenceSegments) &&
          runOptions.referenceSegments.length > 0
            ? runOptions.referenceSegments
            : undefined;
        const res = await invokeFn<{ document?: TranscriptDocument }>("local_asr_transcribe", {
          jobId: currentEngineJobId,
          audioPath: mediaPath,
          outputPath: "",
          outputFormats: ["txt", "vtt"],
          engine: engineId,
          saveToDisk: false,
          ...(refSegments ? { referenceSegments: refSegments } : {}),
        });
        if (!res || !res.document) {
          throw new Error(`${displayName} の Document が生成されませんでした`);
        }
        appendAppLog("info", "Multi-ASR", `エンジン完了: ${displayName}`, {
          engineId: choiceId,
          segments: res.document.segments.length,
        });
        return res.document;
      } catch (err) {
        appendAppLog("error", "Multi-ASR", `エンジン失敗: ${displayName}`, {
          engineId: choiceId,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      } finally {
        onJobIdChange?.(null, choiceId);
      }
    },
  }));
}

function logAppliedCorrectionContext(
  useDictionary: boolean,
  dictionaryEntries: number,
  useBackground: boolean,
  backgroundChars: number,
  warningsCount: number,
): void {
  appendAppLog("info", "LLM補正", "コンテキストを適用", {
    useDictionary,
    dictionaryEntries,
    useBackground,
    backgroundChars,
    warnings: warningsCount,
  });
}

export function createDefaultMultiAsrEngines(
  invokeFn: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>,
  onJobIdChange?: (jobId: string | null, engineId?: string) => void
): MultiAsrEngineSpec[] {
  return createMultiAsrEnginesByOrder(undefined, invokeFn, onJobIdChange);
}

export async function startMultiAsrFromUi(options: StartMultiAsrUiOptions = {}): Promise<void> {
  const targetFilePath = options.targetFilePath;
  const showDialog = options.showDialogFn ?? (async (dialog) => {
    try {
      const { showAppDialog } = await import("./status");
      await showAppDialog(dialog);
    } catch {
      console.error(dialog.title, dialog.message);
    }
  });

  if (!targetFilePath) {
    await showDialog({ title: "エラー", message: "音声ファイルを選択してください", type: "error" });
    return;
  }

  const invokeFn = options.invokeFn ?? (async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(cmd, args);
  });

  let duration = options.duration !== undefined ? options.duration : getSelectedAudioDurationSec();
  if (!duration || duration <= 0) {
    duration = await handleAudioFileSelection(targetFilePath, undefined, invokeFn);
  }
  if (!duration || duration <= 0) {
    await showDialog({
      title: "エラー",
      message: "音声ファイルの再生時間を取得できませんでした。対応フォーマットの有効な音声ファイルであるか確認してください。",
      type: "error",
    });
    return;
  }

  const initialFileGen = getFileSelectionGeneration();
  const runId = crypto.randomUUID();
  if (!acquireExecutionLock("multi", runId)) {
    return;
  }

  const runGeneration = incrementMultiAsrRunGeneration();
  setMultiAsrLastFailed(null);
  syncMultiAsrUiFromState();

  const executionMode: MultiAsrExecutionMode = options.executionMode ?? "synthesis";
  appendAppLog("info", "Multi-ASR", "Multi-ASRを実行開始", {
    executionMode,
    engineOrder: options.engineOrder,
    anchorEngineId: options.anchorEngineId,
  });
  const rawGoogleResponses: Record<string, GoogleSttRawResponse> = {};
  const engines =
    options.engines ??
    createMultiAsrEnginesByOrder(
      options.engineOrder,
      invokeFn,
      options.onJobIdChange,
      options.language ?? "ja",
      rawGoogleResponses,
      duration,
    );
  const anchorEngineId = executionMode === "compare" ? (options.anchorEngineId ?? engines[0]?.engineId) : undefined;
  if (executionMode === "compare" && anchorEngineId) {
    const hasGoogle = engines.some((e) => e.engineId === "cloud:google_stt" || e.engineId === "google_stt");
    if (hasGoogle && anchorEngineId !== "cloud:google_stt" && anchorEngineId !== "google_stt") {
      releaseExecutionLock(runId);
      setMultiAsrProgress(null);
      syncMultiAsrUiFromState();
      await showDialog({
        title: "エラー",
        message: "Google Speech-to-Textを比較に含める場合は、Googleをタイムスタンプ基準に選択してください。",
        type: "error",
      });
      return;
    }
    if (anchorEngineId === "cloud:xiaomi_mimo_asr" || anchorEngineId === "xiaomi_mimo_asr") {
      releaseExecutionLock(runId);
      setMultiAsrProgress(null);
      syncMultiAsrUiFromState();
      await showDialog({
        title: "エラー",
        message: "Xiaomi MiMo Speech Recognitionはタイムスタンプを返さないため、基準エンジンに選択できません。",
        type: "error",
      });
      return;
    }
  }
  const isCancelled = options.isCancelled ?? (() => false);

  const isStillCurrentRun = () =>
    runGeneration === getMultiAsrRunGeneration() &&
    initialFileGen === getFileSelectionGeneration();

  try {
    let synthesisProvider: OllamaSynthesisProvider | undefined;
    let compareCorrectionProvider: CompareCorrectionProvider | undefined = options.compareCorrectionProvider;
    let compareCorrectionInitError: string | undefined;
    let correctionMode: CorrectionMode | undefined;
    let dictionary: CorrectionDictionaryEntry[] | undefined;
    let context: CorrectionContext | undefined;

    if (executionMode === "synthesis") {
      try {
        const resolved = await resolveCorrectionProvider(invokeFn);
        if (!resolved || !resolved.model) {
          throw new Error("LLM補正プロバイダーまたはモデルが設定されていません。設定画面でLLMプロバイダーとモデルを設定してください。");
        }
        correctionMode = resolved.mode;
        synthesisProvider = new OllamaSynthesisProvider({
          providerId: resolved.providerId,
          baseUrl: resolved.baseUrl,
          model: resolved.model,
          reasoningEffort: resolved.reasoningEffort,
          thinkingMode: resolved.thinkingMode,
          invokeTauri: invokeFn,
        });
      } catch (e) {
        const errorMsg = e instanceof Error ? e.message : String(e);
        await showDialog({
          title: "エラー",
          message: `LLM補正プロバイダーの初期化に失敗しました: ${errorMsg}`,
          type: "error",
        });
        return;
      }

      if (!isStillCurrentRun() || isCancelled()) {
        return;
      }

      let useDictionary = options.useDictionary;
      if (useDictionary === undefined) {
        const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement | null;
        useDictionary = dictCheckbox ? dictCheckbox.checked : true;
      }

      let useBackground = options.useBackground;
      if (useBackground === undefined) {
        const bgCheckbox = document.getElementById("correctionBgCheckbox") as HTMLInputElement | null;
        useBackground = bgCheckbox ? bgCheckbox.checked : true;
      }

      const contextLoadResult = await loadCorrectionContext({
        useDictionary,
        useBackground,
        invokeFn,
      });

      if (contextLoadResult.status !== "success") {
        throw new Error(contextLoadResult.message || "用語辞書・背景情報の読み込みに失敗しました");
      }

      dictionary = contextLoadResult.dictionary;
      context = contextLoadResult.context;

      if (!isStillCurrentRun() || isCancelled()) {
        return;
      }
      logAppliedCorrectionContext(
        useDictionary,
        dictionary.length,
        useBackground,
        context.backgroundText.length,
        contextLoadResult.warnings.length,
      );
    } else if (executionMode === "compare") {
      if (!compareCorrectionProvider) {
        try {
          const resolved = await resolveCorrectionProvider(invokeFn);
          if (!resolved || !resolved.model) {
            throw new Error("LLM補正プロバイダーまたはモデルが設定されていません。設定画面でLLMプロバイダーとモデルを設定してください。");
          }
          correctionMode = resolved.mode;
          compareCorrectionProvider = new OllamaCompareCorrectionProvider({
            providerId: resolved.providerId,
            baseUrl: resolved.baseUrl,
            model: resolved.model,
            reasoningEffort: resolved.reasoningEffort,
            thinkingMode: resolved.thinkingMode,
            timeoutSecs: resolved.timeoutSecs,
            invokeTauri: invokeFn,
          });
        } catch (e) {
          compareCorrectionInitError = e instanceof Error ? e.message : String(e);
        }
      } else {
        const resolved = await resolveCorrectionProvider(invokeFn).catch(() => null);
        if (resolved) {
          correctionMode = resolved.mode;
        }
      }

      if (!isStillCurrentRun() || isCancelled()) {
        return;
      }

      let useDictionary = options.useDictionary;
      if (useDictionary === undefined) {
        const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement | null;
        useDictionary = dictCheckbox ? dictCheckbox.checked : true;
      }

      let useBackground = options.useBackground;
      if (useBackground === undefined) {
        const bgCheckbox = document.getElementById("correctionBgCheckbox") as HTMLInputElement | null;
        useBackground = bgCheckbox ? bgCheckbox.checked : true;
      }

      let contextLoadedOk = false;
      let contextWarningsCount = 0;
      try {
        const contextLoadResult = await loadCorrectionContext({
          useDictionary,
          useBackground,
          invokeFn,
        });
        if (contextLoadResult.status === "success") {
          dictionary = contextLoadResult.dictionary;
          context = contextLoadResult.context;
          contextLoadedOk = true;
          contextWarningsCount = contextLoadResult.warnings.length;
        } else if (!compareCorrectionInitError) {
          compareCorrectionInitError = contextLoadResult.message || "用語辞書・背景情報の読み込みに失敗しました";
        }
      } catch (e) {
        if (!compareCorrectionInitError) {
          compareCorrectionInitError = e instanceof Error ? e.message : String(e);
        }
      }

      if (!isStillCurrentRun() || isCancelled()) {
        return;
      }
      if (!compareCorrectionInitError && contextLoadedOk && dictionary && context) {
        logAppliedCorrectionContext(
          useDictionary,
          dictionary.length,
          useBackground,
          context.backgroundText.length,
          contextWarningsCount,
        );
      }
    }

    const result = await runMultiAsrOrchestration({
      mediaPath: targetFilePath,
      mediaFileName: targetFilePath.split(/[\\/]/).pop() ?? targetFilePath,
      expectedDurationSec: duration,
      engines,
      executionMode,
      anchorEngineId,
      synthesisProvider,
      compareCorrectionProvider,
      compareCorrectionInitError,
      rawGoogleResponses,
      dictionary,
      context,
      mode: correctionMode,
      isCancelled,
      isCurrentRun: isStillCurrentRun,
      onProgress: (prog) => {
        if (!isStillCurrentRun() || isCancelled()) return;
        setMultiAsrProgress(prog);
        syncMultiAsrUiFromState();
      },
    });

    if (isStillCurrentRun()) {
      if (result.status === "compare_ready") {
        if (result.correctionStatus === "success") {
          appendAppLog("info", "Multi-ASR", "2エンジン比較LLM補正が完了しました", {
            anchorEngineId: result.designatedAnchorEngineId,
            corrections: result.llmCorrections?.length ?? 0,
          });
        } else if (result.correctionStatus === "failed") {
          appendAppLog("error", "Multi-ASR", "比較LLM補正に失敗しました（生結果は保持）", result.correctionError);
        } else if (result.partialAsrFailure) {
          appendAppLog("warn", "Multi-ASR", "片側ASRエンジンが失敗したため比較補正をスキップしました");
        }
      } else if (result.status === "success") {
        appendAppLog("info", "Multi-ASR", "Multi-ASR統合処理が完了しました");
      } else if (result.status === "partial_asr_only") {
        appendAppLog("warn", "Multi-ASR", "一部ASRエンジンが失敗しました", result.reason);
      } else if (result.status === "failed") {
        appendAppLog("error", "Multi-ASR", "Multi-ASR処理が失敗しました", result.error);
      } else if (result.status === "cancelled") {
        appendAppLog("warn", "Multi-ASR", "Multi-ASRがキャンセルされました");
      }

      if (
        result.status === "success" ||
        result.status === "partial_asr_only" ||
        result.status === "compare_ready"
      ) {
        setMultiAsrStaging({
          runId,
          generation: runGeneration,
          result,
          createdAt: new Date().toISOString(),
        });
      } else if (result.status === "failed") {
        setMultiAsrLastFailed({
          error: result.error,
          engineRecords: result.engineRecords,
        });
      }
    }
  } catch (err) {
    if (isStillCurrentRun() && !isCancelled()) {
      appendAppLog("error", "Multi-ASR", "Multi-ASR実行中にエラーが発生しました", err);
      setMultiAsrLastFailed({
        error: String(err),
        engineRecords: [],
      });
    }
  } finally {
    releaseExecutionLock(runId);
    setMultiAsrProgress(null);
    syncMultiAsrUiFromState();
  }
}

export interface RetryMultiAsrCompareCorrectionOptions {
  invokeFn?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  compareCorrectionProvider?: CompareCorrectionProvider;
  isCancelled?: () => boolean;
  useDictionary?: boolean;
  useBackground?: boolean;
}

/**
 * 保持されている両エンジンの生結果（compare_ready / correctionStatus === "failed"）に対して
 * LLM比較補正のみを再実行し、成功時は補正済み最終結果をステージングへ反映する。
 * 失敗・キャンセル時は両エンジンの生結果を保持したまま状態を維持/更新する。
 */
export async function retryMultiAsrCompareCorrectionFromUi(
  options: RetryMultiAsrCompareCorrectionOptions = {}
): Promise<void> {
  const targetStaging = state.staging;
  if (
    !targetStaging ||
    targetStaging.result.status !== "compare_ready" ||
    targetStaging.result.correctionStatus !== "failed" ||
    targetStaging.result.partialAsrFailure ||
    !targetStaging.result.anchorAvailable
  ) {
    return;
  }

  const runId = crypto.randomUUID();
  if (!acquireExecutionLock("multi", runId)) {
    return;
  }

  const initialFileGen = getFileSelectionGeneration();
  const runGeneration = incrementMultiAsrRunGeneration();
  const isCancelled = options.isCancelled ?? (() => false);
  const isStillCurrentRun = () =>
    runGeneration === getMultiAsrRunGeneration() &&
    initialFileGen === getFileSelectionGeneration();

  const invokeFn =
    options.invokeFn ??
    (async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<T>(cmd, args);
    });

  const currentRes = targetStaging.result;
  appendAppLog("info", "比較LLM補正", "LLM比較補正のみを再実行します", {
    anchorEngineId: currentRes.designatedAnchorEngineId,
    engineOrder: currentRes.engineOrder,
  });

  try {
    let compareCorrectionProvider: CompareCorrectionProvider | undefined =
      options.compareCorrectionProvider;
    let correctionMode: CorrectionMode | undefined;

    if (!compareCorrectionProvider) {
      const resolved = await resolveCorrectionProvider(invokeFn);
      if (!resolved || !resolved.model) {
        throw new Error(
          "LLM補正プロバイダーまたはモデルが設定されていません。設定画面でLLMプロバイダーとモデルを設定してください。"
        );
      }
      correctionMode = resolved.mode;
      appendAppLog("info", "比較LLM補正", "補正プロバイダーを解決しました", {
        providerId: resolved.providerId,
        model: resolved.model,
        mode: resolved.mode,
      });
      compareCorrectionProvider = new OllamaCompareCorrectionProvider({
        providerId: resolved.providerId,
        baseUrl: resolved.baseUrl,
        model: resolved.model,
        reasoningEffort: resolved.reasoningEffort,
        thinkingMode: resolved.thinkingMode,
        timeoutSecs: resolved.timeoutSecs,
        invokeTauri: invokeFn,
      });
    } else {
      const resolved = await resolveCorrectionProvider(invokeFn).catch(() => null);
      if (resolved) {
        correctionMode = resolved.mode;
      }
    }

    if (!isStillCurrentRun() || isCancelled()) {
      return;
    }

    let useDictionary = options.useDictionary;
    if (useDictionary === undefined) {
      const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement | null;
      useDictionary = dictCheckbox ? dictCheckbox.checked : true;
    }

    let useBackground = options.useBackground;
    if (useBackground === undefined) {
      const bgCheckbox = document.getElementById("correctionBgCheckbox") as HTMLInputElement | null;
      useBackground = bgCheckbox ? bgCheckbox.checked : true;
    }

    const contextLoadResult = await loadCorrectionContext({
      useDictionary,
      useBackground,
      invokeFn,
    });
    if (contextLoadResult.status !== "success") {
      throw new Error(contextLoadResult.message || "用語辞書・背景情報の読み込みに失敗しました");
    }

    if (!isStillCurrentRun() || isCancelled()) {
      return;
    }
    logAppliedCorrectionContext(
      useDictionary,
      contextLoadResult.dictionary.length,
      useBackground,
      contextLoadResult.context.backgroundText.length,
      contextLoadResult.warnings.length,
    );

    const partnerEngineId = currentRes.engineOrder.find(
      (id) => id !== currentRes.designatedAnchorEngineId
    );
    if (!partnerEngineId) {
      throw new Error("比較対象の相手エンジンが見つかりません。");
    }

    setMultiAsrProgress({
      phase: "aligning",
      percent: 75,
      message: "基準タイムスタンプで両エンジン結果を照合中...",
    });
    syncMultiAsrUiFromState();

    const alignment = alignMultiEngineSession(currentRes.session);
    if (!isStillCurrentRun() || isCancelled()) {
      return;
    }

    setMultiAsrProgress({
      phase: "synthesizing",
      percent: 85,
      message: "2エンジン比較によるLLM補正を実行中...",
    });
    syncMultiAsrUiFromState();

    const compareRes = await runCompareCorrection({
      session: currentRes.session,
      alignment,
      anchorEngineId: currentRes.designatedAnchorEngineId,
      partnerEngineId,
      provider: compareCorrectionProvider,
      dictionary: contextLoadResult.dictionary,
      context: contextLoadResult.context,
      mode: correctionMode,
      isCancelled: () => isCancelled() || !isStillCurrentRun(),
    });

    if (compareRes.status === "cancelled" || !isStillCurrentRun()) {
      if (compareRes.status === "cancelled") {
        appendAppLog("warn", "比較LLM補正", "LLM比較補正の再実行がキャンセルされました");
      }
      return;
    }

    appendAppLog("info", "比較LLM補正", "LLM比較補正の再実行が完了しました", {
      corrections: compareRes.corrections.length,
    });

    setMultiAsrStaging({
      runId,
      generation: runGeneration,
      result: {
        ...currentRes,
        correctionStatus: "success",
        correctionError: undefined,
        compareInput: compareRes.input,
        llmCorrections: compareRes.corrections,
        finalDocument: compareRes.finalDocument,
      },
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    if (isStillCurrentRun() && !isCancelled()) {
      const message = formatCompareErrorMessage(err, "LLM比較補正に失敗しました");
      appendAppLog("error", "比較LLM補正", "LLM比較補正の再実行に失敗しました", message);
      setMultiAsrStaging({
        runId,
        generation: runGeneration,
        result: {
          ...currentRes,
          correctionStatus: "failed",
          correctionError: message,
        },
        createdAt: targetStaging.createdAt,
      });
    }
  } finally {
    releaseExecutionLock(runId);
    setMultiAsrProgress(null);
    syncMultiAsrUiFromState();
  }
}

