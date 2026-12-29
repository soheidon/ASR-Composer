import { open as openTauriDialog, save as saveTauriDialog, ask as askTauriDialog } from "@tauri-apps/plugin-dialog";
import packageJson from "../package.json";
import { createAppUpdaterController } from "./app-updater";
import "./styles.css";
import { appendAppLog, clearAppLog, getAppLogText, syncAppLogUi } from "./app-log";
export { appendAppLog, clearAppLog, getAppLogText };
import { setStatusBadge, classifyFetchError, populateModelSelect, showAppDialog, showAppConfirm } from "./status";
import {
  encodeCorrectionCompositeValue,
  getCorrectionThinkingAndEffortConfig,
  mountCorrectionLlmSelector,
  parseCompositeCorrectionSelection,
  populateCorrectionModelSelect as populateCorrectionModelSelectBase,
  renderCorrectionLlmSelectorHtml,
  toCorrectionUiSelection,
  type CorrectionLlmSelectorController,
  type CorrectionUiSelection,
} from "./correction-llm-selector";
export {
  encodeCorrectionCompositeValue,
  getCorrectionThinkingAndEffortConfig,
  parseCompositeCorrectionSelection,
  toCorrectionUiSelection,
  type CorrectionUiSelection,
};
import {
  buildExpectedOutputFileNames,
  buildOutputBaseName,
  formatOutputEngineToken,
} from "./output-filename";
import {
  renderOutputSettingsPanelHtml,
  bindOutputSettingsPanel,
  syncAllOutputSettingsPanels,
  setOutputSettingsState,
  setOutputPreviewContext,
  getSelectedOutputFormats,
  buildFormattedTranscriptOutputs,
} from "./output-settings-panel";
import { asrProviders, llmProviders, type ProviderDefinition } from "./providers";
import {
  buildAsrApiSettingsPage,
  bindResetUrlButtons,
  bindModelSelects,
  mountProviderApiSettingsSubpage,
  type ApiSettingsHost,
} from "./features/api-settings";
import {
  ApiKeyPanel,
  LLM_API_KEY_PROVIDERS,
  createAsrGatewayApiKeysClient,
  findCorrectionApiProviderByAsrId,
  loadGatewayApiProviderItems,
  type ApiKeyPanelProps,
} from "./features/gateway-api-settings";
import { getModelDisplayName } from "./config/modelDisplayNames";
import {
  getCodexReviewerModels,
  getDeepSeekReviewerModels,
  getAntigravityCliModels,
} from "./modelCapabilities";
import {
  createProviderConfigState,
  getGoogleSttProjectId,
  buildGoogleSttProjectOptions,
  setGoogleSttAdvancedOpen,
  setGoogleSttStatus,
  getGoogleSttConfiguredState,
  setButtonLoading,
  restoreButtonLoading,
} from "./provider-config-save";
import {
  applyGoogleAuthStatusToSection,
  buildGoogleCloudSpeechConsoleUrl,
  canPromptSpeechApiEnable,
  isGoogleAuthResponseCurrent,
  isGoogleSttAvailableForTranscribe,
  parseGoogleApiError,
  shouldAutoRunDefaultOnboarding,
  type EnableSpeechApiResult,
  type GoogleAuthRevokeResult,
  type GoogleAuthStatus,
  type GoogleCloudListProjectsResult,
  type GoogleOnboardingResult,
  type SpeechApiEnableStateResult,
} from "./google-auth";
import {
  renderDockerStatusContent,
  renderMacRuntimeToolsContent,
  renderMacRuntimeToolCard,
  renderHuggingFaceTokenSection,
  renderLocalAsrSection,
  renderLocalAsrInstallCache,
  renderLocalAsrEngineCard,
  getLocalAsrProgressDisplay,
  getLocalAsrDisplayName,
  getLocalAsrOptionPresentation,
  resolveLocalAsrState,
  escapeHtml,
} from "./docker";
import type { DockerStatus, DockerDesktopInstallResult, MacRuntimeToolStatus, HuggingFaceTokenStatus, HuggingFaceTokenSaveResult, LocalAsrEngineStatus, LocalAsrProgress, LocalAsrInstallState, LocalAsrComputeModeInfo } from "./docker";
import { HOMEBREW_INSTALL_COMMAND } from "./runtime-prereq-ui";
import { renderOllamaRuntimeCard, type OllamaRuntimeStatus } from "./ollama-runtime";
import {
  renderOllamaModelsSection,
  type OllamaModelCatalogResponse,
  type OllamaModelPullProgress,
  type OllamaModelPullResult,
} from "./ollama-models";
import {
  runOllamaModelBenchmark,
  type OllamaModelBenchmarkResult,
} from "./ollama-benchmark";
import {
  renderEditorPage,
  renderEditor,
  bindEditorEvents,
  confirmDiscardChanges,
  setEditorDocument,
  setEditorDocumentWithProposals,
  setEditorInvoke,
  isEditorDirty,
} from "./editor";
import {
  createDictTableEditor,
  type DictTableEditorController,
} from "./dict-table-editor";
import {
  convertGoogleRawResponseToTranscriptDocument,
  type GoogleSttRawResponse,
} from "./google-stt";
import type { TranscriptDocument } from "./transcript";
import {
  type SavedAppSettings,
  type SavedProviderSettings,
  resolveCorrectionProviderDetailed,
  saveCorrectionSettings,
  parseOllamaTimeoutSecs,
  MIN_OLLAMA_TIMEOUT_SECS,
  MAX_OLLAMA_TIMEOUT_SECS,
} from "./correction-settings";
import {
  applyProposal,
  runCorrectionForDocument,
  formatCorrectionProgress,
  type CorrectionProposal,
  type CorrectionMode,
} from "./correction";
import { OllamaCorrectionProvider } from "./ollama-provider";
import {
  enrichDictionaryCsvWithYotsuganaVariants,
  loadCorrectionContext,
  getCorrectionContextPaths,
  parseCsv,
  setCorrectionContextPath,
  validateDictionaryCsvDetailed,
  fixDictionaryCsvWithLlm,
  type DictionaryValidationReport,
} from "./correction-context";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CliToolsSettingsPanel, type CliToolsSettingsPanelProps } from "./features/cli-tools";
import {
  acquireExecutionLock,
  isAsrRunning,
  releaseExecutionLock,
  handleAudioFileSelection,
  getSelectedAudioDurationSec,
  getMultiAsrStaging,
  syncMultiAsrUiFromState,
  executeEditorHandoff,
  startMultiAsrFromUi,
  retryMultiAsrCompareCorrectionFromUi,
  buildCompareExportPayload,
  getMultiAsrResultText,
  MULTI_ASR_ENGINE_CATALOG,
} from "./multi-asr-ui";
import type { MultiAsrExecutionMode } from "./multi-asr-orchestrator";

function getAppElement(): HTMLElement | null {
  return document.getElementById("app");
}

// ---- Tauri API Guard ----

type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

let tauriWindow: any = null;
let invokeFn: InvokeFn | null = null;
let isMacOsPlatform = false;

function renderMacUnsupportedNotice(featureTitle: string): string {
  return `
    <div class="docker-status-card docker-status-warning" style="margin: 16px 0;">
      <div class="docker-status-row">
        <span class="material-symbols-outlined" style="color: var(--color-warning, #f59e0b);">info</span>
        <span>${featureTitle} は Mac 版 v${escapeHtml(packageJson.version)} では未対応です</span>
      </div>
      <p class="docker-status-desc">
        現在の Apple Silicon Mac 版（v${escapeHtml(packageJson.version)}）はローカルASRモデルの実行を先行対応しています。
        クラウドASR・LLM/API補正・外部CLI連携は今後のバージョンで順次対応予定です。
      </p>
    </div>`;
}

function applyMacOsLocalOnlyGuards(): void {
  if (!isMacOsPlatform) return;
  document.body.classList.add("is-macos");

  const modeSelectIds = [
    "asrModeSelect",
    "multiAsrFirstSourceModeSelect",
    "multiAsrSecondSourceModeSelect",
  ];
  for (const id of modeSelectIds) {
    const select = document.getElementById(id) as HTMLSelectElement | null;
    if (!select) continue;
    const cloudOption = select.querySelector<HTMLOptionElement>('option[value="cloud"]');
    if (cloudOption) {
      cloudOption.disabled = true;
      cloudOption.textContent = "API (Mac版未対応)";
    }
    if (select.value === "cloud") {
      select.value = "local";
    }
  }

  const dockerSubpage = document.getElementById("subpage-settings-docker");
  if (dockerSubpage && !dockerSubpage.dataset.macCustomized) {
    dockerSubpage.dataset.macCustomized = "true";
    const pageTitle = dockerSubpage.querySelector<HTMLElement>(".settings-content-title");
    if (pageTitle) pageTitle.textContent = "ローカルASR環境設定";
    const firstSection = dockerSubpage.querySelector<HTMLElement>(".api-section");
    const firstTitle = firstSection?.querySelector<HTMLElement>(".api-section-title");
    const firstDesc = firstSection?.querySelector<HTMLElement>(".api-section-desc");
    if (firstTitle) firstTitle.textContent = "Apple Silicon ランタイム (uv / ffmpeg)";
    if (firstDesc) {
      firstDesc.remove();
    }
  }

  const correctionProviderSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  if (correctionProviderSelect) {
    for (const [value, label] of [
      ["api", "API (Mac版未対応)"],
    ] as const) {
      const option = correctionProviderSelect.querySelector<HTMLOptionElement>(`option[value="${value}"]`);
      if (option) {
        option.disabled = true;
        option.textContent = label;
      }
    }
    if (correctionProviderSelect.value === "api") {
      correctionProviderSelect.value = "ollama";
    }
  }

  const guardedSubpages: Array<{ id: string; title: string }> = [
    { id: "subpage-settings", title: "クラウドASR API設定" },
    { id: "subpage-settings-llm-api", title: "補正LLM用API連携" },
  ];
  for (const item of guardedSubpages) {
    const subEl = document.getElementById(item.id);
    if (!subEl || subEl.dataset.macGuarded === "true") continue;
    subEl.dataset.macGuarded = "true";
    const inner = subEl.querySelector<HTMLElement>(".settings-content-inner") ?? subEl;
    inner.innerHTML = renderMacUnsupportedNotice(item.title);
  }
}

async function initializeTauri(): Promise<void> {
  if (!("__TAURI_INTERNALS__" in window)) {
    return;
  }
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const core = await import("@tauri-apps/api/core");
  tauriWindow = getCurrentWindow();
  invokeFn = core.invoke;
  try {
    const platform = await core.invoke<string>("get_host_platform");
    isMacOsPlatform = platform === "macos";
    if (isMacOsPlatform) {
      document.body.classList.add("is-macos");
    }
  } catch {
    isMacOsPlatform = false;
  }
  setEditorInvoke(invokeFn);
  await setupWindowCloseGuard();
}

async function invokeTauri<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!invokeFn) {
    throw new Error("この操作はTauriアプリ内でのみ利用できます");
  }
  return invokeFn<T>(command, args);
}

export function setTauriInvokeForTest(fn: InvokeFn | null): void {
  invokeFn = fn;
}

// ---- Template Builders ----

export interface ParsedCorrectionSelection {
  provider: string;
  model: string;
}

const transcribePage = `
  <main class="main-content">
    <div class="content-wrapper transcribe-layout">
      <div class="transcribe-left-col">
        <div class="transcribe-brand">
          <img class="transcribe-brand-icon" src="/icon.png" alt="" width="44" height="44" />
          <span class="transcribe-brand-name">ASR Composer</span>
        </div>
        <section class="section-card" id="inputFileSection">
          <h3 class="section-header"><span class="section-title">入力ファイル</span></h3>
          <div class="drop-zone" id="dropZone">
            <div class="drop-zone-icon">
              <span class="material-symbols-outlined">upload_file</span>
            </div>
            <div class="drop-zone-content">
              <p class="drop-zone-text">音声ファイルをドロップするか<br />クリックして選択</p>
              <p class="drop-zone-hint">対応フォーマット: MP3, WAV, MP4, M4A, FLAC</p>
            </div>
            <button class="btn-ghost" id="selectFileBtn">ファイルを選択</button>
          </div>
        </section>

        <div class="action-row">
          <button class="btn-primary" id="startBtn">
            <span class="material-symbols-outlined">play_circle</span>
            <span class="btn-primary-text">文字起こしを開始</span>
          </button>
          <button class="btn-danger" id="cancelBtn" style="display:none">
            <span class="material-symbols-outlined">cancel</span>
            <span>中止</span>
          </button>
          <button class="btn-danger" id="cancelMultiAsrBtn" style="display:none">
            <span class="material-symbols-outlined">cancel</span>
            <span>中止</span>
          </button>
        </div>

        <section class="section-card" id="transcribeProgressSection" style="display:none">
          <h3 class="section-header"><span class="section-title">文字起こし中</span></h3>
          <div class="progress-stage" id="progressStage">準備中...</div>
        </section>

        <section class="section-card" id="multiAsrProgressSection" style="display:none">
          <h3 class="section-header"><span class="section-title">Multi-ASR 処理中</span></h3>
          <div class="multi-asr-progress-container">
            <div class="multi-asr-progress-text">準備中...</div>
            <div class="progress-bar-container">
              <div class="multi-asr-progress-bar" style="width: 0%;"></div>
            </div>
          </div>
        </section>

        <section class="section-card" id="multiAsrResultSection" style="display:none"></section>

        <section class="section-card" id="resultSection" style="display:none">
          <div class="multi-asr-card card-success" id="singleAsrResultCard">
            <h3 class="section-header card-header">
              <span class="material-symbols-outlined icon-success" id="singleAsrResultIcon">check_circle</span>
              <span class="card-header-titles">
                <span class="section-title card-title" id="singleAsrResultTitle">文字起こし完了</span>
              </span>
              <span id="correctionStatusBadge" style="margin-left: 12px; font-size: 13px; font-weight: normal; color: var(--color-primary, #2563eb); display: none;"></span>
              <button class="btn btn-secondary btn-sm" id="btnCancelAutoCorrection" type="button" style="display: none; margin-left: 8px; font-size: 12px; padding: 2px 8px; height: 26px;">
                <span class="material-symbols-outlined" style="font-size: 16px;">cancel</span>
                キャンセル
              </button>
            </h3>
            <textarea class="result-textarea" id="resultText" readonly rows="6" style="display: none;"></textarea>
            <div class="result-actions card-actions">
              <button class="btn btn-primary" id="btnRetrySingleAsrCorrection" type="button" style="display:none">
                <span class="material-symbols-outlined">auto_fix_high</span>
                <span>LLM補正を再実行</span>
              </button>
              <button class="btn btn-primary" id="openEditorBtn" type="button" style="display:none">
                <span class="material-symbols-outlined">edit_note</span>
                <span>正本編集を開く</span>
              </button>
              <button class="btn btn-secondary" id="copyResultBtn" type="button">
                <span class="material-symbols-outlined">content_copy</span>
                <span>コピー</span>
              </button>
              <button class="btn btn-secondary" id="saveResultBtn" type="button">
                <span class="material-symbols-outlined">save</span>
                <span>保存</span>
              </button>
            </div>
            <div class="saved-files-info" id="savedFilesInfo" style="display:none"></div>
          </div>
        </section>
      </div>

      <div class="transcribe-right-col">
        <section class="section-card">
        <h3 class="section-header"><span class="section-title">音声認識設定</span></h3>
        <div class="engine-row" id="asrExecutionModeRow">
          <label class="field-label" for="asrExecutionModeSelect">実行方式</label>
          <div class="engine-select-wrap engine-select-wrap-execution-mode">
            <select class="engine-select" id="asrExecutionModeSelect">
              <option value="single" selected>1エンジン</option>
              <option value="compare">2エンジン（比較）</option>
            </select>
            <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
          </div>
        </div>
        <div class="engine-row" id="singleAsrEngineRow">
          <label class="field-label">ASRエンジン</label>
          <div class="engine-select-wrap engine-select-wrap-mode">
            <select class="engine-select" id="asrModeSelect">
              <option value="cloud">API</option>
              <option value="local">ローカル</option>
            </select>
            <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
          </div>
          <div class="engine-select-wrap engine-select-wrap-engine">
            <select class="engine-select" id="engineSelect">
              <!-- TypeScriptで動的に生成 -->
            </select>
            <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
          </div>
          <button class="btn-icon" id="asrEngineSettingsBtn" title="ASRエンジン設定">
            <span class="material-symbols-outlined">tune</span>
          </button>
        </div>
        <div class="dual-asr-engine-group" id="dualAsrEngineRow" style="display:none;">
          <div class="engine-row dual-asr-engine-row">
            <label class="field-label dual-asr-engine-label" for="multiAsrFirstEngineSelect">
              <span>ASRエンジン 1</span>
            </label>
            <div class="engine-select-wrap engine-select-wrap-mode">
              <select class="engine-select" id="multiAsrFirstSourceModeSelect" aria-label="ASRエンジン1の実行先">
                <option value="local">ローカル</option>
                <option value="cloud">API</option>
              </select>
              <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
            </div>
            <div class="engine-select-wrap engine-select-wrap-dual">
              <select class="engine-select" id="multiAsrFirstEngineSelect"></select>
              <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
            </div>
          </div>
          <div class="engine-row dual-asr-engine-row">
            <label class="field-label dual-asr-engine-label" for="multiAsrSecondEngineSelect">ASRエンジン 2</label>
            <div class="engine-select-wrap engine-select-wrap-mode">
              <select class="engine-select" id="multiAsrSecondSourceModeSelect" aria-label="ASRエンジン2の実行先">
                <option value="local">ローカル</option>
                <option value="cloud">API</option>
              </select>
              <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
            </div>
            <div class="engine-select-wrap engine-select-wrap-dual">
              <select class="engine-select" id="multiAsrSecondEngineSelect"></select>
              <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
            </div>
          </div>
          <div class="engine-row dual-asr-engine-row" id="dualAsrAnchorRow">
            <label class="field-label dual-asr-engine-label" for="multiAsrAnchorSelect">タイムスタンプ基準</label>
            <div class="engine-select-wrap engine-select-wrap-dual">
              <select class="engine-select" id="multiAsrAnchorSelect" aria-label="タイムスタンプ基準エンジン">
                <option value="1">ASRエンジン 1</option>
                <option value="2">ASRエンジン 2</option>
              </select>
              <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
            </div>
          </div>
          <p class="dual-asr-duplicate-warning" id="dualAsrAnchorWarning" style="display:none;"></p>
          <p class="dual-asr-duplicate-warning" id="dualAsrDuplicateWarning" style="display:none;">
            ASRエンジン1と2に同じエンジンは設定できません（別のエンジンを選択してください）。
          </p>
        </div>
        <div class="engine-row">
          <label class="field-label">音声の言語</label>
          <div class="engine-select-wrap engine-select-wrap-fixed">
            <select class="engine-select" id="langSelect">
              <!-- TypeScriptで動的に生成 -->
            </select>
            <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
          </div>
          <label class="field-label-inline">話者分離</label>
          <div class="engine-select-wrap engine-select-wrap-compact">
            <select class="engine-select" id="speakerDiarizationSelect">
              <option value="true">する</option>
              <option value="false">しない</option>
            </select>
            <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
          </div>
          <label class="field-label-inline" id="numSpeakersLabel">話者数</label>
          <div class="engine-select-wrap engine-select-wrap-compact" id="numSpeakersRow">
            <select class="engine-select" id="numSpeakersSelect">
              <option value="auto">自動</option>
              <option value="1">1人</option>
              <option value="2">2人</option>
              <option value="3">3人</option>
              <option value="4">4人</option>
              <option value="5">5人</option>
              <option value="6">6人</option>
              <option value="7">7人</option>
              <option value="8">8人</option>
            </select>
            <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
          </div>
        </div>
      </section>

      <section class="section-card" id="correctionSection">
        <h3 class="section-header"><span class="section-title">補完</span></h3>
        <div class="engine-row" id="correctionRow" style="display: flex; align-items: center; flex-wrap: wrap; gap: 8px;">
          <label class="checkbox-label" style="margin-right: 12px; white-space: nowrap;">
            <input type="checkbox" id="correctionEnabledCheckbox" />
            <span>LLM補正</span>
          </label>
          ${renderCorrectionLlmSelectorHtml("correction", { customModelDropdown: true, controlsClassName: "" })}
        </div>
        <div class="engine-row" id="correctionModeReasoningRow" style="margin-top: 16px; display: flex; align-items: center; flex-wrap: wrap; gap: 12px;">
          <div id="correctionModeSubWrap" style="display: flex; align-items: center; gap: 10px;">
            <label id="correctionModeLabel" class="field-label-inline correction-mode-label" style="margin-left: 0; white-space: nowrap;">修正幅</label>
            <span class="correction-mode-state-label" id="correctionModeStateLabel">標準</span>
            <div class="correction-mode-switch-group">
              <span class="correction-mode-end-label">小</span>
              <div
                class="correction-mode-switch"
                id="correctionModeToggle"
                role="radiogroup"
                aria-label="修正幅"
                data-mode="standard"
              >
                <span class="correction-mode-switch-thumb" aria-hidden="true"></span>
                <button type="button" class="correction-mode-step" data-mode="minimal" role="radio" aria-checked="false" aria-label="最小修正" title="最小修正" tabindex="-1"></button>
                <button type="button" class="correction-mode-step" data-mode="conservative" role="radio" aria-checked="false" aria-label="控えめ" title="控えめ" tabindex="-1"></button>
                <button type="button" class="correction-mode-step" data-mode="standard" role="radio" aria-checked="true" aria-label="標準" title="標準" tabindex="0"></button>
                <button type="button" class="correction-mode-step" data-mode="moderate" role="radio" aria-checked="false" aria-label="やや積極" title="やや積極" tabindex="-1"></button>
                <button type="button" class="correction-mode-step" data-mode="aggressive" role="radio" aria-checked="false" aria-label="積極修正" title="積極修正" tabindex="-1"></button>
              </div>
              <span class="correction-mode-end-label">大</span>
              <span class="correction-mode-info-wrap" id="correctionModeInfoWrap">
                <button
                  type="button"
                  class="correction-mode-info-btn"
                  id="correctionModeInfoBtn"
                  aria-label="修正幅の説明"
                  aria-describedby="correctionModeTooltip"
                  aria-expanded="false"
                >
                  <span class="material-symbols-outlined" aria-hidden="true">info</span>
                </button>
                <div class="correction-mode-tooltip" id="correctionModeTooltip" role="tooltip">
                  <div class="correction-mode-tooltip-title">修正幅の補正方針</div>
                  <table class="correction-mode-tooltip-table">
                    <tbody>
                      <tr>
                        <th>minimal</th>
                        <td class="correction-mode-tooltip-label">最小修正</td>
                        <td>原文構造・口語性を完全維持。明白な ASR 誤認識・固有名詞・辞書合致語句・最低限の句読点のみ</td>
                      </tr>
                      <tr>
                        <th>conservative</th>
                        <td class="correction-mode-tooltip-label">控えめ</td>
                        <td>minimal ＋ 文脈から確実性の高い同音異義語・表記ゆれ・最低限の句読点</td>
                      </tr>
                      <tr>
                        <th>standard</th>
                        <td class="correction-mode-tooltip-label">標準（デフォルト）</td>
                        <td>文脈に基づく高確度な誤認識補正・自然な句読点・軽微な文法不自然さの修正</td>
                      </tr>
                      <tr>
                        <th>moderate</th>
                        <td class="correction-mode-tooltip-label">やや積極</td>
                        <td>standard ＋ 明白な助詞脱落の補正・明らかな語の重複や言い直しの整理</td>
                      </tr>
                      <tr>
                        <th>aggressive</th>
                        <td class="correction-mode-tooltip-label">積極修正</td>
                        <td>moderate ＋ 明白なフィラーの整理・軽微な語順整理（要約や新事実の追加は禁止）</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </span>
            </div>
            <select class="engine-select" id="correctionModeSelect" title="LLM補正の修正幅を選択" style="display: none;">
              <option value="minimal">最小修正</option>
              <option value="conservative">控えめ</option>
              <option value="standard" selected>標準</option>
              <option value="moderate">やや積極</option>
              <option value="aggressive">積極修正</option>
            </select>
          </div>
        </div>
        <div class="correction-context-section" id="correctionContextSection" style="margin-top: 16px; display: flex; flex-direction: column; align-items: stretch; gap: 8px;">
          <div class="field-row context-row" id="correctionDictRow" style="display: flex; align-items: center; width: 100%; min-width: 0; gap: 8px;">
            <label class="checkbox-label" style="min-width: 82px; white-space: nowrap;">
              <input type="checkbox" id="correctionDictCheckbox" checked />
              <span>辞書</span>
            </label>
            <input type="text" class="path-input" id="correctionDictFileInput" value="dictionary.csv" readonly style="flex: 1; min-width: 80px;" />
            <button class="btn-icon" id="btnOpenDictionaryFolder" type="button" title="ファイルを選択: 辞書ファイル（CSV）を選択します">
              <span class="material-symbols-outlined">folder_open</span>
            </button>
            <button class="btn-icon" id="btnOpenDictionaryFile" type="button" title="設定画面（辞書）で編集します">
              <span class="material-symbols-outlined">description</span>
            </button>
          </div>
          <div class="field-row context-row" id="correctionBgRow" style="display: flex; align-items: center; width: 100%; min-width: 0; gap: 8px;">
            <label class="checkbox-label" style="min-width: 82px; white-space: nowrap;">
              <input type="checkbox" id="correctionBgCheckbox" checked />
              <span>背景情報</span>
            </label>
            <input type="text" class="path-input" id="correctionBgFileInput" value="background.txt" readonly style="flex: 1; min-width: 80px;" />
            <button class="btn-icon" id="btnOpenBackgroundFolder" type="button" title="ファイルを選択: 背景情報ファイルを選択します">
              <span class="material-symbols-outlined">folder_open</span>
            </button>
            <button class="btn-icon" id="btnOpenBackgroundFile" type="button" title="設定画面（背景情報）で編集します">
              <span class="material-symbols-outlined">description</span>
            </button>
          </div>
        </div>
      </section>

      ${renderOutputSettingsPanelHtml({ idPrefix: "" })}

      <section class="section-card" id="appLogSection">
        <details id="appLogDetails" class="app-log-details">
          <summary class="app-log-summary">
            <span class="app-log-title-group">
              <span class="material-symbols-outlined app-log-chevron" aria-hidden="true">chevron_right</span>
              <span class="section-title">実行ログ</span>
              <span id="appLogCountBadge" class="app-log-count-badge">0件</span>
            </span>
            <span class="app-log-actions">
              <button type="button" class="btn-ghost btn-sm" id="copyAppLogBtn">コピー</button>
              <button type="button" class="btn-ghost btn-sm" id="clearAppLogBtn">クリア</button>
            </span>
          </summary>
          <textarea
            id="appLogText"
            class="app-log-textarea"
            readonly
            rows="8"
            placeholder="実行ログはまだありません"
          ></textarea>
        </details>
      </section>

      </div>

    </div>
  </main>
`;

type SettingsPageId = "general" | "dictionary" | "background" | "api" | "llm-api" | "ollama" | "docker" | "cli";

function settingsPageToRoute(page: SettingsPageId): PageName {
  switch (page) {
    case "general": return "settings-general";
    case "dictionary": return "settings-dictionary";
    case "background": return "settings-background";
    case "api": return "settings";
    case "llm-api": return "settings-llm-api";
    case "ollama": return "settings-ollama";
    case "docker": return "settings-docker";
    case "cli": return "settings-cli";
  }
}

function buildSettingsSidebar(activePage: SettingsPageId): string {
  const generalActive = activePage === "general" ? " settings-nav-active" : "";
  const dictionaryActive = activePage === "dictionary" ? " settings-nav-active" : "";
  const backgroundActive = activePage === "background" ? " settings-nav-active" : "";
  const apiActive = activePage === "api" ? " settings-nav-active" : "";
  const llmApiActive = activePage === "llm-api" ? " settings-nav-active" : "";
  const ollamaActive = activePage === "ollama" ? " settings-nav-active" : "";
  const dockerActive = activePage === "docker" ? " settings-nav-active" : "";
  const cliActive = activePage === "cli" ? " settings-nav-active" : "";
  return `
    <aside class="settings-sidebar">
      <h2 class="settings-sidebar-title">設定</h2>
      <nav class="settings-nav">
        <button class="settings-nav-item${generalActive}" type="button" data-settings-page="general" hidden>
          <span class="material-symbols-outlined">tune</span>
          <span>基本設定</span>
        </button>
        <button class="settings-nav-item${dictionaryActive}" type="button" data-settings-page="dictionary">
          <span class="material-symbols-outlined">dictionary</span>
          <span>辞書</span>
        </button>
        <button class="settings-nav-item${backgroundActive}" type="button" data-settings-page="background">
          <span class="material-symbols-outlined">info</span>
          <span>背景情報</span>
        </button>
        <button class="settings-nav-item${dockerActive}" type="button" data-settings-page="docker">
          <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' ${activePage === "docker" ? "1" : "0"};">terminal</span>
          <span>ローカルASR環境</span>
        </button>
        <button class="settings-nav-item${ollamaActive}" type="button" data-settings-page="ollama">
          <span class="material-symbols-outlined">smart_toy</span>
          <span>Ollama設定</span>
        </button>
        <button class="settings-nav-item${cliActive}" type="button" data-settings-page="cli">
          <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' ${activePage === "cli" ? "1" : "0"};">manufacturing</span>
          <span>CLI設定</span>
        </button>
        <button class="settings-nav-item${apiActive}" type="button" data-settings-page="api">
          <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' ${activePage === "api" ? "1" : "0"};">key</span>
          <span>ASR用API連携</span>
        </button>
        <button class="settings-nav-item${llmApiActive}" type="button" data-settings-page="llm-api">
          <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' ${activePage === "llm-api" ? "1" : "0"};">auto_awesome</span>
          <span>補正LLM用API連携</span>
        </button>
      </nav>
    </aside>`;
}

const settingsApiPage = buildAsrApiSettingsPage(buildSettingsSidebar("api"));
const settingsLlmApiPage = `
  <div class="settings-layout">
    ${buildSettingsSidebar("llm-api")}
    <div class="settings-content">
      <div class="settings-content-header">
        <h2 class="settings-content-title">補正LLM用API連携</h2>
      </div>
      <div class="settings-content-body">
        <div class="settings-content-inner" id="llmApiSettingsMount"></div>
      </div>
    </div>
  </div>
`;

const settingsOllamaPage = `
  <div class="settings-layout">
    ${buildSettingsSidebar("ollama")}
    <div class="settings-content">
      <div class="settings-content-header">
        <h2 class="settings-content-title">Ollama設定</h2>
      </div>
      <div class="settings-content-body">
        <div class="settings-content-inner">
          <div class="api-section">
            <div class="api-section-header">
              <h4 class="api-section-title">Ollama ランタイム</h4>
              <p class="api-section-desc">Ollama のインストール状態・起動状態・更新を管理します。</p>
            </div>
            <div id="ollamaRuntimeContainer"></div>
          </div>
          <div class="api-section">
            <div class="api-section-header">
              <h4 class="api-section-title">OllamaローカルLLM</h4>
              <p class="api-section-desc">ローカルで動作するOllamaモデルの接続先と既定モデルを設定します。</p>
            </div>
            <div class="accordion-item ollama-config-card" data-provider-id="ollama">
              <div class="accordion-header accordion-header-expanded" style="cursor:default;">
                <div class="accordion-header-left">
                  <div class="accordion-icon-circle">
                    <span class="material-symbols-outlined">smart_toy</span>
                  </div>
                  <span class="accordion-title">Ollama</span>
                  <span class="accordion-title-sub">ローカルLLMランタイム</span>
                </div>
                <div class="accordion-header-right">
                  <span class="ollama-save-status" id="ollamaSaveStatus"></span>
                  <span class="status-badge status-unconfigured" data-status-badge>
                    <span class="status-dot status-dot-unconfigured"></span>未設定
                  </span>
                </div>
              </div>
              <div class="accordion-detail">
                <div class="accordion-detail-inner">
                  <div class="api-field-group">
                    <label class="api-field-label">エンドポイントURL</label>
                    <div class="api-baseurl-row">
                      <input type="text" class="api-baseurl-input" id="ollamaBaseUrl" value="http://localhost:11434" data-default-url="http://localhost:11434" data-field="base-url" />
                      <button class="btn-reset-url" type="button">既定値に戻す</button>
                    </div>
                  </div>
                  <div class="api-field-group">
                    <label class="api-field-label">既定モデル</label>
                    <div class="model-select-row">
                      <select class="model-select" id="ollamaModelSelect" data-field="model">
                        <option value="">モデルを選択...</option>
                      </select>
                      <button class="btn-fetch-models" type="button" data-provider-id="ollama">
                        <span class="material-symbols-outlined">refresh</span>
                        モデル一覧を取得
                      </button>
                    </div>
                  </div>
                  <div class="api-field-group">
                    <label class="api-field-label" for="ollamaTimeoutSecs">リクエストタイムアウト（秒）</label>
                    <div class="api-baseurl-row">
                      <input type="number" class="api-baseurl-input" id="ollamaTimeoutSecs" min="10" max="7200" step="10" placeholder="自動（通常 120 / LLM-jp-4.2 は 1800）" data-field="timeout-secs" />
                    </div>
                    <p class="docker-status-desc" style="margin: 6px 0 0;">
                      下の「推奨ローカルLLMモデル」で「速度を計測」を実行すると、ばらつきや本番バッチ分の余裕を含めた値を自動計算して反映します（手動での変更や、空欄での既定値利用も可能です）。
                    </p>
                  </div>
                  <div class="api-actions">
                    <button class="btn-test-send" type="button">
                      <span class="material-symbols-outlined">cable</span>
                      接続テスト
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div class="api-section">
            <div class="api-section-header">
              <h4 class="api-section-title">推奨ローカルLLMモデル</h4>
              <p class="api-section-desc">文字起こし補正向けの推奨モデルを GUI からダウンロード・管理できます。</p>
            </div>
            <div id="ollamaModelsContainer"></div>
          </div>
        </div>
      </div>
    </div>
  </div>
`;

// renderDockerStatusContent is imported from ./docker

const settingsDockerPage = `
  <div class="settings-layout">
    ${buildSettingsSidebar("docker")}
    <div class="settings-content">
      <div class="settings-content-header">
        <h2 class="settings-content-title">Docker設定</h2>
      </div>
      <div class="settings-content-body">
        <div class="settings-content-inner">
          <div class="api-section">
            <div class="api-section-header">
              <h4 class="api-section-title">Docker Desktop</h4>
              <p class="api-section-desc">話者分離を行う場合、pyannote.audio、PyTorch、TorchAudio、CUDAなどの依存関係を特定の組み合わせに固定する必要があるため、Docker環境を使用します。</p>
            </div>
            <div class="docker-status-container" id="dockerStatusContainer">
              ${renderDockerStatusContent(null)}
            </div>
          </div>
          <div class="api-section">
            <div class="api-section-header">
              <h4 class="api-section-title">Hugging Face認証</h4>
              <p class="api-section-desc">話者分離モデルなど、Hugging Face上のモデルを取得するためのアクセストークンを設定します。pyannoteの話者分離モデルを利用するには、利用条件に同意したアカウントのトークンが必要です。トークンは環境変数に保存されます。</p>
            </div>
            <div class="hf-token-container" id="hfTokenContainer">
              ${renderHuggingFaceTokenSection(null)}
            </div>
          </div>
          <div class="api-section">
            <div class="api-section-header">
              <h4 class="api-section-title">ローカルASR環境</h4>
              <p class="api-section-desc">ローカル音声認識モデルを使用して文字起こしを行うための環境を設定します。</p>
            </div>
            <div class="local-asr-container" id="localAsrContainer">
              ${renderLocalAsrSection({ kind: "loading" })}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;

// ---- Render ----

const settingsGeneralPage = `
  <div class="settings-layout">
    ${buildSettingsSidebar("general")}
    <div class="settings-content">
      <div class="settings-content-header">
        <h2 class="settings-content-title">基本設定</h2>
      </div>
      <div class="settings-content-body">
        <div class="settings-content-inner">
          <p>基本設定は今後追加予定です。</p>
        </div>
      </div>
    </div>
  </div>
`;

const settingsDictionaryPage = `
  <div class="settings-layout">
    ${buildSettingsSidebar("dictionary")}
    <div class="settings-content">
      <div class="settings-content-header">
        <h2 class="settings-content-title">辞書</h2>
      </div>
      <div class="settings-content-body">
        <div class="settings-content-inner dict-settings-container">
          <div class="dict-spec-card">
            <h3 class="dict-card-title">辞書 CSV 形式仕様</h3>
            <p class="dict-spec-desc">
              1行目にヘッダー行が必要です。必須列は <code>canonical</code>（正表記）です。任意列として <code>variants</code>（読み・誤表記を <code>|</code> 区切りで複数指定）、<code>category</code>、<code>note</code> を指定できます。
            </p>
            <pre class="dict-spec-example">canonical,variants,category,note
宇多津,うたづ|うたつ,地名,香川県</pre>
          </div>

          <div class="dict-file-bar">
            <label for="settingsDictPathInput" class="dict-file-label">対象辞書ファイル:</label>
            <input type="text" id="settingsDictPathInput" class="path-input" readonly value="" placeholder="dictionary.csv" />
            <button type="button" class="btn-secondary btn-sm" id="btnSettingsDictSelectFile">ファイルを選択</button>
            <button type="button" class="btn-ghost btn-sm" id="btnSettingsDictReload">更新</button>
          </div>

          <div class="dict-editor-section">
            <div class="dict-editor-header">
              <div class="dict-editor-header-left">
                <label for="settingsDictCsvTextarea" class="dict-file-label">CSV 内容の編集</label>
                <div class="dict-view-tabs" role="tablist" aria-label="CSV表示切替">
                  <button type="button" id="btnDictViewTable" class="dict-view-tab is-active" role="tab" aria-selected="true">テーブル編集</button>
                  <button type="button" id="btnDictViewText" class="dict-view-tab" role="tab" aria-selected="false">CSVテキスト</button>
                </div>
              </div>
              <span id="settingsDictSaveStatus" class="dict-save-status"></span>
            </div>
            <div id="settingsDictTableContainer" class="dict-table-container"></div>
            <textarea
              id="settingsDictCsvTextarea"
              class="dict-csv-textarea"
              rows="14"
              spellcheck="false"
              style="display: none;"
              placeholder="canonical,variants,category,note&#10;宇多津,うたづ|うたつ,地名,香川県"
            ></textarea>
            <div class="dict-editor-actions">
              <button type="button" class="btn-secondary" id="btnValidateDictCsv">辞書として使えるか判定</button>
              <button type="button" class="btn-secondary" id="btnEnrichDictVariants">同音異表記を自動補完</button>
              <button type="button" class="btn-ghost" id="btnInsertDictTemplate">サンプルを挿入</button>
              <button type="button" class="btn-primary" id="btnSaveDictCsv">保存</button>
            </div>
          </div>

          <div id="settingsDictValidationResult" class="dict-validation-panel hidden" aria-live="polite"></div>
          <div id="settingsDictAutoFixControls" class="dict-llm-selector-controls" style="display: none;">
            ${renderCorrectionLlmSelectorHtml("dictAutoFix", { customModelDropdown: false })}
            <div class="dict-validation-actions">
              <button type="button" class="btn-secondary btn-sm" id="btnAutoFixDictCsvWithLlm">選択した LLM で自動修正</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
`;

const settingsBackgroundPage = `
  <div class="settings-layout">
    ${buildSettingsSidebar("background")}
    <div class="settings-content">
      <div class="settings-content-header">
        <h2 class="settings-content-title">背景情報</h2>
      </div>
      <div class="settings-content-body">
        <div class="settings-content-inner dict-settings-container">
          <div class="dict-spec-card">
            <h3 class="dict-card-title">背景情報ファイル（.txt / .md）</h3>
            <p class="dict-spec-desc">
              会議の議題・参加者・専門分野・文脈メモなどを自由記述で登録すると、LLM補正時の文脈判断に利用されます。
            </p>
          </div>

          <div class="dict-file-bar">
            <label for="settingsBgPathInput" class="dict-file-label">対象背景情報ファイル:</label>
            <input type="text" id="settingsBgPathInput" class="path-input" readonly value="" placeholder="background.txt" />
            <button type="button" class="btn-secondary btn-sm" id="btnSettingsBgSelectFile">ファイルを選択</button>
            <button type="button" class="btn-ghost btn-sm" id="btnSettingsBgReload">更新</button>
          </div>

          <div class="dict-editor-section">
            <div class="dict-editor-header">
              <label for="settingsBgTextarea" class="dict-file-label">背景情報の編集</label>
              <span id="settingsBgSaveStatus" class="dict-save-status"></span>
            </div>
            <textarea
              id="settingsBgTextarea"
              class="dict-csv-textarea"
              rows="14"
              placeholder="例: 宇多津町・丸亀市の地域紹介動画の文字起こしです。話者は2名です。"
            ></textarea>
            <div class="dict-editor-actions">
              <button type="button" class="btn-primary" id="btnSaveBgText">保存</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
`;

const settingsCliPage = `
  <div class="settings-layout">
    ${buildSettingsSidebar("cli")}
    <div class="settings-content">
      <div class="settings-content-header">
        <h2 class="settings-content-title">CLI設定</h2>
      </div>
      <div class="settings-content-body">
        <div class="settings-content-inner" id="cliToolsSettingsMount"></div>
      </div>
    </div>
  </div>
`;

export type WorkspacePage = "transcribe" | "editor" | "settings";
export type PageName =
  | "transcribe"
  | "editor"
  | "settings"
  | "settings-llm-api"
  | "settings-ollama"
  | "settings-docker"
  | "settings-cli"
  | "settings-dictionary"
  | "settings-background"
  | "settings-general";

function getWorkspaceForPage(page: PageName): WorkspacePage {
  if (page.startsWith("settings")) {
    return "settings";
  }
  if (page === "editor") return "editor";
  return "transcribe";
}

const appUpdater = createAppUpdaterController();
let appUpdaterListenersBound = false;

function renderHeader(activePage: PageName): string {
  const ws = getWorkspaceForPage(activePage);
  const transcribeActive = ws === "transcribe" ? "active" : "";
  const editorActive = ws === "editor" ? "active" : "";
  const settingsActive = ws === "settings" ? "active" : "";
  return `
  <header class="app-header">
    <div class="header-left">
      <nav class="header-nav">
        <a class="nav-link ${transcribeActive}" href="#" data-page="transcribe"${transcribeActive ? ' aria-current="page"' : ""}>文字起こし</a>
        <a class="nav-link ${editorActive}" href="#" data-page="editor"${editorActive ? ' aria-current="page"' : ""}>正本編集</a>
        <a class="nav-link ${settingsActive}" href="#" data-page="settings-dictionary"${settingsActive ? ' aria-current="page"' : ""}>設定</a>
      </nav>
      <div class="header-updater" data-testid="header-updater">
        ${appUpdater.renderHtml()}
      </div>
      <span class="header-version-badge" data-testid="header-version-badge">v${escapeHtml(packageJson.version)}</span>
    </div>
    <div class="header-drag-area" id="headerDragArea" aria-hidden="true"></div>
    <div class="header-right">
      <button type="button" class="window-btn" id="minimizeBtn" title="最小化" aria-label="最小化">
        <span class="material-symbols-outlined">remove</span>
      </button>
      <button type="button" class="window-btn" id="maximizeBtn" title="最大化" aria-label="最大化">
        <span class="material-symbols-outlined" id="maximizeIcon">crop_square</span>
      </button>
      <button type="button" class="window-btn window-btn-close" id="closeBtn" title="閉じる" aria-label="閉じる">
        <span class="material-symbols-outlined">close</span>
      </button>
    </div>
  </header>`;
}

let currentPage: PageName | null = null;
let sidebarDelegationBound = false;
let dockerPageLoadRevision = 0;

// ---- Local ASR Install State ----
const localAsrInstallStates = new Map<string, LocalAsrInstallState>();
const localAsrInstallPromises = new Map<string, Promise<void>>();
let localAsrProgressListenerPromise: Promise<void> | null = null;
let cachedLocalAsrStatuses: LocalAsrEngineStatus[] = [];
let cachedLocalAsrStatusesValid = false;
let transcribeLocalEnginesNeedRefresh = true;
let localAsrCacheEpoch = 0;
let localAsrTranscribePopulateRevision = 0;

function invalidateLocalAsrStatusCache(): void {
  localAsrCacheEpoch += 1;
  cachedLocalAsrStatusesValid = false;
  transcribeLocalEnginesNeedRefresh = true;
}

function hasTransientLocalAsrFailure(statuses: readonly LocalAsrEngineStatus[]): boolean {
  return statuses.some((s) => {
    const state = resolveLocalAsrState(s);
    return (
      state === "cli_missing" ||
      state === "engine_stopped" ||
      state === "context_error" ||
      state === "image_list_error"
    );
  });
}

function shouldRefreshTranscribeLocalEngines(): boolean {
  return (
    !cachedLocalAsrStatusesValid ||
    transcribeLocalEnginesNeedRefresh ||
    hasTransientLocalAsrFailure(cachedLocalAsrStatuses)
  );
}

// ---- Provider Config: Dirty / Revision / Save Queue ----

const providerConfigState = createProviderConfigState();

function showAutoSaveStatus(item: HTMLElement, message: string): void {
  const el = item.querySelector<HTMLElement>(".auto-save-status");
  if (!el) return;
  el.textContent = message;
  el.classList.add("visible");
  window.setTimeout(() => {
    if (el.isConnected) el.classList.remove("visible");
  }, 2000);
}

async function saveProviderConfigFromSection(
  providerId: string,
  section: HTMLElement,
): Promise<boolean> {
  const envInput = section.querySelector<HTMLInputElement>(".api-env-input");
  const baseUrlInput = section.querySelector<HTMLInputElement>('[data-field="base-url"]');
  const modelSelect = section.querySelector<HTMLSelectElement>('[data-field="model"]');
  const modelManualInput = section.querySelector<HTMLInputElement>('[data-field="model-manual"]');

  const envName = envInput?.value.trim() ?? "";
  const baseUrl = baseUrlInput?.value.trim() ?? "";

  // Google STT: options を読み取る
  const options: Record<string, string> = {};
  const projectId = getGoogleSttProjectId(section);
  const locationSelect = section.querySelector<HTMLSelectElement>('[data-field="location"]');
  const recognizerIdInput = section.querySelector<HTMLInputElement>('[data-field="recognizer-id"]');
  const languageCodeSelect = section.querySelector<HTMLSelectElement>('[data-field="language-code"]');

  if (projectId) options.project_id = projectId;
  if (locationSelect) {
    const v = locationSelect.value.trim();
    if (v) options.location = v;
  }
  if (recognizerIdInput) {
    const v = recognizerIdInput.value.trim();
    if (v) options.recognizer_id = v;
  }
  if (languageCodeSelect) {
    const v = languageCodeSelect.value.trim();
    if (v) options.language_code = v;
  }

  // Google STT 以外は envName が必須
  if (!envName && providerId !== "google_stt") return false;

  const selectedModel = modelSelect?.value.trim() ?? "";
  const defaultModel = selectedModel === "__manual__"
    ? (modelManualInput?.value.trim() ?? "")
    : selectedModel;

  const input: Record<string, unknown> = {
    providerId,
    envName: envName || null,
    baseUrl,
    defaultModel: defaultModel || null,
  };
  if (Object.keys(options).length > 0) {
    input.options = options;
  }

  try {
    await invokeTauri("save_provider_config", { input });

    showAutoSaveStatus(section, "自動保存済み");
    return true;
  } catch (e) {
    console.error("Failed to auto-save provider config:", e);
    showAutoSaveStatus(section, "保存に失敗しました");
    return false;
  }
}

// ---- ASR Engine Selection ----

type AvailableAsrProvider = {
  id: string;
  displayName: string;
};

function isAsrProviderConfigured(
  provider: ProviderDefinition,
  saved: SavedProviderSettings | undefined,
  googleAuthStatus: GoogleAuthStatus | null = currentGoogleAuthStatus,
): boolean {
  if (provider.id === "google_stt") {
    return isGoogleSttAvailableForTranscribe(googleAuthStatus, saved?.options?.location);
  }
  return Boolean(saved?.env_name);
}

let cloudEnginesPopulateGeneration = 0;

function updateCurrentGoogleAuthStatusIfNewer(status: GoogleAuthStatus): GoogleAuthStatus {
  if (
    !currentGoogleAuthStatus ||
    status.oauthClientIdFingerprint !== currentGoogleAuthStatus.oauthClientIdFingerprint ||
    status.state === "revoking" ||
    status.authGeneration >= currentGoogleAuthStatus.authGeneration
  ) {
    currentGoogleAuthStatus = status;
  }
  return currentGoogleAuthStatus;
}

async function loadConfiguredAsrProviders(): Promise<AvailableAsrProvider[]> {
  const settings = await invokeTauri<SavedAppSettings>("load_api_settings");
  const googleAuthStatus = await invokeTauri<GoogleAuthStatus>("google_auth_get_status")
    .then((status) => updateCurrentGoogleAuthStatusIfNewer(status))
    .catch(() => currentGoogleAuthStatus);
  return asrProviders
    .filter((provider) =>
      isAsrProviderConfigured(provider, settings.providers[provider.id], googleAuthStatus),
    )
    .map((provider) => ({
      id: provider.id,
      displayName: `${provider.company} ${provider.name}`,
    }));
}

async function populateCloudEngines(select: HTMLSelectElement): Promise<void> {
  const gen = ++cloudEnginesPopulateGeneration;
  const providers = await loadConfiguredAsrProviders();
  if (gen !== cloudEnginesPopulateGeneration || !select.isConnected) {
    return;
  }
  if (providers.length === 0) {
    select.innerHTML = `
      <option value="" selected disabled>
        設定済みのASR APIがありません
      </option>
    `;
    select.value = "";
    return;
  }
  select.innerHTML = providers
    .map(
      (provider) =>
        `<option value="${escapeHtml(provider.id)}">` +
        `${escapeHtml(provider.displayName)}` +
        `</option>`,
    )
    .join("");
}

async function populateLocalEngines(
  select: HTMLSelectElement,
  expectedNavId?: number,
): Promise<void> {
  const populateRevision = ++localAsrTranscribePopulateRevision;
  const epochAtStart = localAsrCacheEpoch;
  let statuses: LocalAsrEngineStatus[];
  try {
    statuses = await fetchLocalAsrStatuses(epochAtStart);
  } catch (e) {
    console.error("populateLocalEngines error:", e);
    if (
      populateRevision !== localAsrTranscribePopulateRevision ||
      (expectedNavId !== undefined && expectedNavId !== navigationGeneration) ||
      !select.isConnected
    ) {
      return;
    }
    transcribeLocalEnginesNeedRefresh = true;
    cachedLocalAsrStatusesValid = false;
    select.innerHTML = `
      <option value="" selected disabled>
        ローカルASR状態の確認に失敗しました（再試行してください）
      </option>
    `;
    select.value = "";
    return;
  }

  if (
    populateRevision !== localAsrTranscribePopulateRevision ||
    (expectedNavId !== undefined && expectedNavId !== navigationGeneration) ||
    !select.isConnected
  ) {
    return;
  }
  const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement | null;
  if (modeSelect && modeSelect.value !== "local") {
    return;
  }

  const presentations = statuses.map((status) => getLocalAsrOptionPresentation(status));
  const available = presentations.filter((p) => p.selectable);
  const optionHtml = presentations
    .map((p) => {
      const disabled = p.selectable ? "" : "disabled";
      const titleAttr = p.reason ? ` title="${escapeHtml(p.reason)}"` : "";
      return (
        `<option value="${escapeHtml(p.engine)}" ${disabled}${titleAttr}>` +
        `${escapeHtml(p.label)}` +
        `</option>`
      );
    })
    .join("");

  if (available.length === 0) {
    const hasFailure = presentations.some(
      (p) =>
        p.state === "cli_missing" ||
        p.state === "engine_stopped" ||
        p.state === "context_error" ||
        p.state === "image_list_error",
    );
    const placeholder = hasFailure
      ? "Docker状態の確認に失敗しました（設定確認・再試行してください）"
      : "利用可能なローカルASRがありません（要インストールまたは更新）";
    select.innerHTML =
      `<option value="" selected disabled>${escapeHtml(placeholder)}</option>` +
      optionHtml;
    select.value = "";
    if (epochAtStart === localAsrCacheEpoch) {
      transcribeLocalEnginesNeedRefresh = hasTransientLocalAsrFailure(statuses);
    }
    return;
  }

  select.innerHTML = optionHtml;
  if (epochAtStart === localAsrCacheEpoch) {
    transcribeLocalEnginesNeedRefresh = hasTransientLocalAsrFailure(statuses);
  }
}

async function refreshTranscribeLocalEnginesIfActive(expectedNavId?: number): Promise<void> {
  const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement | null;
  const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement | null;
  if (!modeSelect || !engineSelect || modeSelect.value !== "local") {
    return;
  }
  const previousValue = engineSelect.value || lastLocalEngine;
  await populateLocalEngines(engineSelect, expectedNavId);
  if (
    (expectedNavId !== undefined && expectedNavId !== navigationGeneration) ||
    !engineSelect.isConnected ||
    modeSelect.value !== "local"
  ) {
    return;
  }
  if (hasSelectableOption(engineSelect, previousValue)) {
    engineSelect.value = previousValue;
  }
  lastLocalEngine = engineSelect.value || "";
}

function hasSelectableOption(select: HTMLSelectElement, value: string): boolean {
  if (!value) {
    return false;
  }
  return Array.from(select.options).some(
    (option) => option.value === value && !option.disabled,
  );
}

async function saveAsrSelection(): Promise<void> {
  const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement | null;
  const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement | null;
  const languageSelect = document.getElementById("langSelect") as HTMLSelectElement | null;
  const speakerSelect = document.getElementById("speakerDiarizationSelect") as HTMLSelectElement | null;
  const numSpeakersSelect = document.getElementById("numSpeakersSelect") as HTMLSelectElement | null;
  if (!modeSelect || !engineSelect) {
    return;
  }
  try {
    await invokeTauri("save_asr_selection", {
      mode: modeSelect.value,
      engine: engineSelect.value || "",
      language: languageSelect?.value || "",
      speakerDiarization: speakerSelect?.value !== "false",
      numSpeakers: numSpeakersSelect?.value || "auto",
    });
  } catch (error) {
    console.error("save_asr_selection error:", error);
  }
}

let lastCloudEngine = "";
let lastLocalEngine = "";

async function restoreAsrSelection(): Promise<void> {
  const settings = await invokeTauri<SavedAppSettings>("load_api_settings");
  const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement | null;
  const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement | null;
  if (!modeSelect || !engineSelect) {
    return;
  }
  const savedMode = isMacOsPlatform ? "local" : (settings.asr_mode === "local" ? "local" : "cloud");
  modeSelect.value = savedMode;

  if (savedMode === "local") {
    await populateLocalEngines(engineSelect);
    if (hasSelectableOption(engineSelect, settings.asr_engine)) {
      engineSelect.value = settings.asr_engine;
    }
    lastLocalEngine = engineSelect.value;
  } else {
    await populateCloudEngines(engineSelect);
    if (hasSelectableOption(engineSelect, settings.asr_engine)) {
      engineSelect.value = settings.asr_engine;
    }
    lastCloudEngine = engineSelect.value;
  }

  const restoredEngine = engineSelect.value || "";
  const savedLanguage = settings.asr_languages?.[restoredEngine] ?? "";
  populateLanguagesForEngine(restoredEngine, savedLanguage);

  const speakerSelect = document.getElementById("speakerDiarizationSelect") as HTMLSelectElement | null;
  if (speakerSelect) {
    speakerSelect.value = settings.speaker_diarization !== false ? "true" : "false";
  }

  const numSpeakersSelect = document.getElementById("numSpeakersSelect") as HTMLSelectElement | null;
  const numSpeakersRow = document.getElementById("numSpeakersRow");
  if (numSpeakersSelect) {
    const savedNum = settings.num_speakers || "auto";
    const hasOption = Array.from(numSpeakersSelect.options).some((o) => o.value === savedNum);
    numSpeakersSelect.value = hasOption ? savedNum : "auto";
    const isEnabled = speakerSelect?.value !== "false";
    numSpeakersSelect.disabled = !isEnabled;
    if (numSpeakersRow) {
      numSpeakersRow.style.opacity = isEnabled ? "" : "0.5";
    }
  }

  if (settings.asr_mode !== savedMode || settings.asr_engine !== restoredEngine) {
    await saveAsrSelection();
  }

  const savedNameRaw = settings.output_file_name ?? settings.output_file_name_template ?? "";
  let restoredCustomName = savedNameRaw;
  let restoredIncludeDate = Boolean(settings.output_file_name_include_date);
  let restoredIncludeEngine = Boolean(settings.output_file_name_include_engine);
  let restoredIncludeMode = Boolean(settings.output_file_name_include_mode);
  // Migrate legacy Feature 2 template placeholders if present
  if (/\{(name|datetime|engine|mode)\}/.test(savedNameRaw)) {
    if (savedNameRaw.includes("{datetime}")) restoredIncludeDate = true;
    if (savedNameRaw.includes("{engine}")) restoredIncludeEngine = true;
    if (savedNameRaw.includes("{mode}")) restoredIncludeMode = true;
    restoredCustomName = savedNameRaw
      .replace(/\{(name|datetime|engine|mode)\}/g, "")
      .replace(/[_-]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }
  setOutputSettingsState({
    outputPath: settings.output_path || "",
    customBaseName: restoredCustomName,
    includeDate: restoredIncludeDate,
    includeEngine: restoredIncludeEngine,
    includeMode: restoredIncludeMode,
  });
  syncAllOutputSettingsPanels();
  updateOutputFileNameDisplay();

  const execModeSelect = document.getElementById("asrExecutionModeSelect") as HTMLSelectElement | null;
  if (execModeSelect) {
    execModeSelect.value = settings.asr_execution_mode === "compare" ? "compare" : "single";
  }
  const firstMultiSelect = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement | null;
  const secondMultiSelect = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement | null;
  if (firstMultiSelect && secondMultiSelect) {
    const saved = Array.isArray(settings.multi_asr_engines) ? settings.multi_asr_engines : [];
    await populateDualAsrEngineOptions(saved, settings.multi_asr_source_mode === "cloud" ? "cloud" : "local");
  }
  const anchorSelect = document.getElementById("multiAsrAnchorSelect") as HTMLSelectElement | null;
  if (anchorSelect) {
    anchorSelect.value = settings.multi_asr_anchor_index === 2 ? "2" : "1";
    lastValidAnchorValue = anchorSelect.value;
  }
  syncDualAsrOptionAvailability();
  syncAsrExecutionModeVisibility();
  syncDualAsrAnchorUi();
  updateOutputFileNameDisplay();
}

async function loadAsrLanguages(): Promise<Record<string, string>> {
  try {
    const settings = await invokeTauri<SavedAppSettings>("load_api_settings");
    return settings.asr_languages ?? {};
  } catch {
    return {};
  }
}

function bindAsrModeSelect(): void {
  const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement | null;
  const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement | null;
  const languageSelect = document.getElementById("langSelect") as HTMLSelectElement | null;
  if (!modeSelect || !engineSelect) {
    return;
  }
  modeSelect.addEventListener("change", async () => {
    try {
      const savedLanguages = await loadAsrLanguages();
      if (modeSelect.value === "local") {
        lastCloudEngine = engineSelect.value || "";
        await populateLocalEngines(engineSelect);
        if (hasSelectableOption(engineSelect, lastLocalEngine)) {
          engineSelect.value = lastLocalEngine;
        }
        lastLocalEngine = engineSelect.value || "";
      } else {
        lastLocalEngine = engineSelect.value || "";
        await populateCloudEngines(engineSelect);
        if (hasSelectableOption(engineSelect, lastCloudEngine)) {
          engineSelect.value = lastCloudEngine;
        }
        lastCloudEngine = engineSelect.value || "";
      }
      const currentEngine = engineSelect.value || "";
      const savedLanguage = savedLanguages[currentEngine] ?? "";
      populateLanguagesForEngine(currentEngine, savedLanguage);
      updateOutputFileNameDisplay();
      await saveAsrSelection();
    } catch (e) {
      console.error("bindAsrModeSelect change handler error:", e);
    }
  });
  engineSelect.addEventListener("change", async () => {
    if (modeSelect.value === "local") {
      lastLocalEngine = engineSelect.value || "";
    } else {
      lastCloudEngine = engineSelect.value || "";
    }
    const currentEngine = engineSelect.value || "";
    const savedLanguages = await loadAsrLanguages();
    const savedLanguage = savedLanguages[currentEngine] ?? "";
    populateLanguagesForEngine(currentEngine, savedLanguage);
    void saveAsrSelection();
    updateOutputFileNameDisplay();
  });
  if (languageSelect) {
    languageSelect.addEventListener("change", () => {
      void saveAsrSelection();
    });
  }
  const speakerSelectEl = document.getElementById("speakerDiarizationSelect") as HTMLSelectElement | null;
  if (speakerSelectEl) {
    speakerSelectEl.addEventListener("change", () => {
      const numSpeakersSelect = document.getElementById("numSpeakersSelect") as HTMLSelectElement | null;
      const numSpeakersRow = document.getElementById("numSpeakersRow");
      const enabled = speakerSelectEl.value !== "false";
      if (numSpeakersSelect) {
        numSpeakersSelect.disabled = !enabled;
      }
      if (numSpeakersRow) {
        numSpeakersRow.style.opacity = enabled ? "" : "0.5";
      }
      void saveAsrSelection();
    });
  }
  const numSpeakersSelect = document.getElementById("numSpeakersSelect") as HTMLSelectElement | null;
  if (numSpeakersSelect) {
    numSpeakersSelect.addEventListener("change", () => {
      void saveAsrSelection();
    });
  }
}

function bindAsrEngineSettingsButton(): void {
  const button = document.getElementById("asrEngineSettingsBtn");
  button?.addEventListener("click", () => {
    const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement | null;
    if (modeSelect?.value === "local") {
      void navigateTo("settings-docker");
    } else {
      void navigateTo("settings");
    }
  });
}

// ---- Correction Selection (補完) ----

export function updateCorrectionUiState(): void {
  const enabledCheckbox = document.getElementById("correctionEnabledCheckbox") as HTMLInputElement | null;
  const isEnabled = enabledCheckbox?.checked ?? false;

  const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  const modelTrigger = document.getElementById("correctionModelTrigger") as HTMLButtonElement | null;
  const modeSelect = document.getElementById("correctionModeSelect") as HTMLSelectElement | null;
  const reasoningSelect = document.getElementById("correctionReasoningSelect") as HTMLSelectElement | null;
  const effortSelect = document.getElementById("correctionEffortSelect") as HTMLSelectElement | null;
  const controlsRow = document.getElementById("correctionControlsRow") as HTMLElement | null;
  const modeReasoningRow = document.getElementById("correctionModeReasoningRow") as HTMLElement | null;

  const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement | null;
  const bgCheckbox = document.getElementById("correctionBgCheckbox") as HTMLInputElement | null;
  const dictRow = document.getElementById("correctionDictRow") as HTMLElement | null;
  const bgRow = document.getElementById("correctionBgRow") as HTMLElement | null;

  if (providerSelect) providerSelect.disabled = !isEnabled;
  if (modelSelect) modelSelect.disabled = !isEnabled;
  if (modelTrigger) {
    modelTrigger.disabled = !isEnabled;
    if (!isEnabled) closeCorrectionModelMenu();
  }
  if (modeSelect) modeSelect.disabled = !isEnabled;
  const modeToggle = document.getElementById("correctionModeToggle") as HTMLElement | null;
  if (modeToggle) {
    modeToggle.classList.toggle("is-disabled", !isEnabled);
    modeToggle.setAttribute("aria-disabled", !isEnabled ? "true" : "false");
    modeToggle.querySelectorAll<HTMLButtonElement>(".correction-mode-step").forEach((btn) => {
      btn.disabled = !isEnabled;
    });
  }
  if (reasoningSelect) reasoningSelect.disabled = !isEnabled;
  if (effortSelect) effortSelect.disabled = !isEnabled;
  if (controlsRow) controlsRow.style.opacity = isEnabled ? "" : "0.5";
  if (modeReasoningRow) modeReasoningRow.style.opacity = isEnabled ? "" : "0.5";

  if (dictCheckbox) dictCheckbox.disabled = !isEnabled;
  if (bgCheckbox) bgCheckbox.disabled = !isEnabled;
  if (dictRow) dictRow.style.opacity = isEnabled ? "" : "0.5";
  if (bgRow) bgRow.style.opacity = isEnabled ? "" : "0.5";
}

let savedCorrectionModel = "";
let correctionModelExplicitlySelected = false;

export function isCorrectionModelExplicitlySelectedForTest(): boolean {
  return correctionModelExplicitlySelected;
}

export function getSavedCorrectionModelForTest(): string {
  return savedCorrectionModel;
}

export function setSavedCorrectionModelForTest(model: string, explicitlySelected = true): void {
  savedCorrectionModel = model;
  correctionModelExplicitlySelected = explicitlySelected;
}

const CORRECTION_MODE_ORDER: readonly CorrectionMode[] = [
  "minimal",
  "conservative",
  "standard",
  "moderate",
  "aggressive",
];

const CORRECTION_MODE_LABELS: Record<CorrectionMode, string> = {
  minimal: "最小修正",
  conservative: "控えめ",
  standard: "標準",
  moderate: "やや積極",
  aggressive: "積極修正",
};

function normalizeCorrectionModeValue(raw: string | null | undefined): CorrectionMode {
  if (
    raw === "minimal" ||
    raw === "conservative" ||
    raw === "standard" ||
    raw === "moderate" ||
    raw === "aggressive"
  ) {
    return raw;
  }
  return "standard";
}

export function syncCorrectionModeToggleUi(): void {
  const modeSelect = document.getElementById("correctionModeSelect") as HTMLSelectElement | null;
  const toggle = document.getElementById("correctionModeToggle") as HTMLElement | null;
  const stateLabel = document.getElementById("correctionModeStateLabel") as HTMLElement | null;
  const mode = normalizeCorrectionModeValue(modeSelect?.value);
  if (modeSelect && modeSelect.value !== mode) {
    modeSelect.value = mode;
  }
  if (toggle) {
    toggle.dataset.mode = mode;
    toggle.querySelectorAll<HTMLButtonElement>(".correction-mode-step").forEach((btn) => {
      const isSelected = btn.dataset.mode === mode;
      btn.setAttribute("aria-checked", isSelected ? "true" : "false");
      btn.tabIndex = isSelected ? 0 : -1;
    });
  }
  if (stateLabel) {
    stateLabel.textContent = CORRECTION_MODE_LABELS[mode];
  }
  updateOutputFileNameDisplay();
}

export async function saveCorrectionSelection(): Promise<void> {
  const enabledCheckbox = document.getElementById("correctionEnabledCheckbox") as HTMLInputElement | null;
  const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  const modeSelect = document.getElementById("correctionModeSelect") as HTMLSelectElement | null;
  const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement | null;
  const bgCheckbox = document.getElementById("correctionBgCheckbox") as HTMLInputElement | null;

  const enabled = enabledCheckbox?.checked ?? false;
  const providerCategory = providerSelect?.value || "ollama";
  const rawModel = correctionModelExplicitlySelected ? savedCorrectionModel : "";
  const parsed = parseCompositeCorrectionSelection(providerCategory, rawModel);
  const provider = parsed.provider;
  const model = parsed.model;
  const mode = (modeSelect?.value as CorrectionMode) || "standard";
  const useDictionary = dictCheckbox?.checked ?? true;
  const useBackground = bgCheckbox?.checked ?? true;

  try {
    await saveCorrectionSettings({
      correction_enabled: enabled,
      correction_provider: provider,
      correction_model: model,
      correction_mode: mode,
      correction_use_dictionary: useDictionary,
      correction_use_background: useBackground,
    }, invokeTauri);
  } catch (error) {
    console.error("saveCorrectionSelection error:", error);
  }
}

export function populateCorrectionModelSelect(
  select: HTMLSelectElement,
  models: string[] | null | undefined,
  currentModel?: string,
  defaultLabel = "Ollamaの既定モデルを使用",
  labelFormatter?: (modelId: string) => string,
): void {
  populateCorrectionModelSelectBase(
    select,
    models,
    currentModel,
    defaultLabel,
    labelFormatter,
    savedCorrectionModel,
  );
}

function getEffectiveModelForReasoning(provider: string, selectedModel: string): string {
  if (selectedModel.trim()) return selectedModel.trim();
  if (provider.startsWith("api:")) {
    const cat = findCorrectionApiProviderByAsrId(provider.slice(4));
    return cat?.preferredModels[0] || "";
  }
  if (provider === "cli:codex") return getCodexReviewerModels()[0]?.id || "";
  if (provider === "cli:dsh") return getDeepSeekReviewerModels()[0]?.id || "";
  if (provider === "cli:antigravity") return getAntigravityCliModels()[0]?.id || "";
  return "";
}

async function updateCorrectionReasoningSelector(): Promise<void> {
  const wrap = document.getElementById("correctionReasoningWrap") as HTMLElement | null;
  const thinkingSubWrap = document.getElementById("correctionThinkingSubWrap") as HTMLElement | null;
  const effortSubWrap = document.getElementById("correctionEffortSubWrap") as HTMLElement | null;
  const reasoningSelect = document.getElementById("correctionReasoningSelect") as HTMLSelectElement | null;
  const effortSelect = document.getElementById("correctionEffortSelect") as HTMLSelectElement | null;
  const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  if (!wrap || !reasoningSelect || !providerSelect) return;

  const parsed = parseCompositeCorrectionSelection(providerSelect.value || "ollama", modelSelect?.value || "");
  const provider = parsed.provider;
  if (provider === "ollama" || provider === "api" || provider === "cli") {
    wrap.style.display = "none";
    if (thinkingSubWrap) thinkingSubWrap.style.display = "none";
    if (effortSubWrap) effortSubWrap.style.display = "none";
    reasoningSelect.innerHTML = "";
    if (effortSelect) effortSelect.innerHTML = "";
    return;
  }

  const effectiveModel = getEffectiveModelForReasoning(provider, parsed.model);
  const config = getCorrectionThinkingAndEffortConfig(provider, effectiveModel);

  if (config.mode === "none") {
    wrap.style.display = "none";
    if (thinkingSubWrap) thinkingSubWrap.style.display = "none";
    if (effortSubWrap) effortSubWrap.style.display = "none";
    reasoningSelect.innerHTML = "";
    if (effortSelect) effortSelect.innerHTML = "";
    return;
  }

  reasoningSelect.innerHTML = "";
  for (const o of config.thinkingOptions) {
    const optEl = document.createElement("option");
    optEl.value = o.value;
    optEl.textContent = o.label;
    reasoningSelect.appendChild(optEl);
  }
  if (thinkingSubWrap) {
    thinkingSubWrap.style.display = config.thinkingOptions.length > 0 ? "flex" : "none";
  }

  if (effortSelect) {
    effortSelect.innerHTML = "";
    for (const o of config.effortOptions) {
      const optEl = document.createElement("option");
      optEl.value = o.value;
      optEl.textContent = o.label;
      effortSelect.appendChild(optEl);
    }
  }
  if (effortSubWrap) {
    effortSubWrap.style.display = config.effortOptions.length > 0 ? "flex" : "none";
  }

  wrap.style.display = "flex";

  let savedOpts: Record<string, string> | undefined;
  try {
    const settings = await invokeTauri<SavedAppSettings>("load_api_settings");
    const storageKey = provider.startsWith("api:") ? provider.slice(4) : provider;
    savedOpts = settings?.providers?.[storageKey]?.options;
  } catch {
    // ignore load failure
  }

  if (config.mode === "cli" && effortSelect) {
    const eff = savedOpts?.reasoning_effort || "";
    if (eff && config.effortOptions.some((o) => o.value === eff)) {
      effortSelect.value = eff;
    } else if (config.defaultEffort && config.effortOptions.some((o) => o.value === config.defaultEffort)) {
      effortSelect.value = config.defaultEffort;
    }
  } else if (savedOpts) {
    if (config.mode === "toggleable") {
      const tm = savedOpts.thinking_mode || "";
      if (config.thinkingOptions.some((o) => o.value === tm)) reasoningSelect.value = tm;
      const eff = savedOpts.reasoning_effort || "";
      if (effortSelect && eff && config.effortOptions.some((o) => o.value === eff)) {
        effortSelect.value = eff;
      }
    } else if (config.mode === "forced") {
      const tm = savedOpts.thinking_mode || "";
      const eff = savedOpts.reasoning_effort || "";
      const combined = `${tm}:${eff}`;
      if (config.thinkingOptions.some((o) => o.value === combined)) {
        reasoningSelect.value = combined;
      } else if (config.thinkingOptions.some((o) => o.value === `:${eff}`)) {
        reasoningSelect.value = `:${eff}`;
      }
    } else if (config.mode === "effort_only" && effortSelect) {
      const eff = savedOpts.reasoning_effort || "";
      if (eff && config.effortOptions.some((o) => o.value === eff)) effortSelect.value = eff;
    }
  }

  if (config.mode === "toggleable" && effortSubWrap) {
    effortSubWrap.style.display =
      reasoningSelect.value === "thinking" && config.effortOptions.length > 0 ? "flex" : "none";
  }
}

async function saveCorrectionReasoningSelection(): Promise<void> {
  const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  const reasoningSelect = document.getElementById("correctionReasoningSelect") as HTMLSelectElement | null;
  const effortSelect = document.getElementById("correctionEffortSelect") as HTMLSelectElement | null;
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  if (!providerSelect || !reasoningSelect) return;

  const parsed = parseCompositeCorrectionSelection(providerSelect.value || "ollama", modelSelect?.value || "");
  const provider = parsed.provider;
  if (provider === "ollama" || provider === "api" || provider === "cli") return;

  const effectiveModel = getEffectiveModelForReasoning(provider, parsed.model);
  const config = getCorrectionThinkingAndEffortConfig(provider, effectiveModel);
  if (config.mode === "none") return;

  const storageKey = provider.startsWith("api:") ? provider.slice(4) : provider;
  const apiCatalog = provider.startsWith("api:") ? findCorrectionApiProviderByAsrId(storageKey) : undefined;

  try {
    const settings = await invokeTauri<SavedAppSettings>("load_api_settings");
    const existing = settings?.providers?.[storageKey];
    const nextOptions: Record<string, string> = { ...(existing?.options ?? {}) };

    if (config.mode === "cli") {
      const eff = effortSelect?.value || "";
      if (eff) nextOptions.reasoning_effort = eff;
      else delete nextOptions.reasoning_effort;
    } else if (config.mode === "toggleable") {
      const tm = reasoningSelect.value;
      if (tm) nextOptions.thinking_mode = tm;
      else delete nextOptions.thinking_mode;
      const eff = tm === "thinking" && config.effortOptions.length > 0 ? (effortSelect?.value || "") : "";
      if (eff) nextOptions.reasoning_effort = eff;
      else delete nextOptions.reasoning_effort;
    } else if (config.mode === "forced") {
      const [tm, eff] = reasoningSelect.value.split(":");
      if (tm) nextOptions.thinking_mode = tm;
      else delete nextOptions.thinking_mode;
      if (eff) nextOptions.reasoning_effort = eff;
      else delete nextOptions.reasoning_effort;
    } else {
      if (config.implicitThinkingMode) nextOptions.thinking_mode = config.implicitThinkingMode;
      else delete nextOptions.thinking_mode;
      const eff = effortSelect?.value || "";
      if (eff) nextOptions.reasoning_effort = eff;
      else delete nextOptions.reasoning_effort;
    }

    await invokeTauri("save_provider_config", {
      input: {
        providerId: storageKey,
        envName: existing?.env_name ?? apiCatalog?.apiKeyEnv ?? null,
        baseUrl: existing?.base_url ?? apiCatalog?.defaultBaseUrl ?? "",
        defaultModel: parsed.model || existing?.default_model || null,
        options: nextOptions,
      },
    });
  } catch (e) {
    console.warn("saveCorrectionReasoningSelection failed:", e);
  }
}

function updateCorrectionProviderControlsState(): void {
  // Refresh and settings icon buttons were removed from the correction card (§24).
}

export interface CenteredDropdownPosition {
  left: number;
  top: number;
  maxHeight: number;
  minWidth: number;
}

export function computeCenteredDropdownPosition(
  triggerRect: { left: number; top: number; width: number; height: number },
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): CenteredDropdownPosition {
  const margin = 8;
  const maxHeight = Math.max(120, viewportHeight - margin * 2);
  const effectiveHeight = Math.min(Math.max(0, menuHeight), maxHeight);
  const maxTop = Math.max(margin, viewportHeight - effectiveHeight - margin);
  const triggerCenterY = triggerRect.top + triggerRect.height / 2;
  const top = Math.max(margin, Math.min(maxTop, triggerCenterY - effectiveHeight / 2));

  const maxAllowedWidth = Math.max(120, viewportWidth - margin * 2);
  const minWidth = Math.min(Math.max(triggerRect.width, 240), maxAllowedWidth);
  const effectiveWidth = Math.min(Math.max(menuWidth, minWidth), maxAllowedWidth);
  const maxLeft = Math.max(margin, viewportWidth - effectiveWidth - margin);
  const left = Math.max(margin, Math.min(maxLeft, triggerRect.left));

  return { left, top, maxHeight, minWidth };
}

function ensureCorrectionModelMenuEl(): HTMLElement {
  let menu = document.getElementById("correctionModelMenu") as HTMLElement | null;
  if (!menu) {
    menu = document.createElement("div");
    menu.id = "correctionModelMenu";
    menu.className = "model-dropdown-menu";
    menu.setAttribute("role", "listbox");
    document.body.appendChild(menu);
  }
  return menu;
}

export function closeCorrectionModelMenu(): void {
  const menu = document.getElementById("correctionModelMenu") as HTMLElement | null;
  const trigger = document.getElementById("correctionModelTrigger") as HTMLButtonElement | null;
  if (menu) menu.style.display = "none";
  if (trigger) trigger.setAttribute("aria-expanded", "false");
}

function populateMenuFromSelect(menu: HTMLElement, modelSelect: HTMLSelectElement): HTMLElement | null {
  menu.innerHTML = "";
  let selectedBtn: HTMLElement | null = null;
  const currentVal = modelSelect.value;

  const appendOptionButton = (opt: HTMLOptionElement, parent: HTMLElement) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "model-dropdown-option";
    btn.setAttribute("role", "option");
    btn.dataset.value = opt.value;
    btn.textContent = opt.textContent || opt.value;
    const isSelected = opt.value === currentVal && (opt.selected || opt.value !== "");
    if (isSelected || (opt.selected && !selectedBtn)) {
      btn.classList.add("is-selected");
      btn.setAttribute("aria-selected", "true");
      selectedBtn = btn;
    } else {
      btn.setAttribute("aria-selected", "false");
    }
    btn.addEventListener("click", () => {
      modelSelect.value = opt.value;
      closeCorrectionModelMenu();
      syncCorrectionModelDropdownUi();
      modelSelect.dispatchEvent(new Event("change"));
    });
    parent.appendChild(btn);
  };

  for (const child of Array.from(modelSelect.children)) {
    if (child.tagName === "OPTGROUP") {
      const groupEl = child as HTMLOptGroupElement;
      const labelEl = document.createElement("div");
      labelEl.className = "model-dropdown-group-label";
      labelEl.textContent = groupEl.label;
      menu.appendChild(labelEl);
      for (const opt of Array.from(groupEl.children)) {
        if (opt.tagName === "OPTION") {
          appendOptionButton(opt as HTMLOptionElement, menu);
        }
      }
    } else if (child.tagName === "OPTION") {
      appendOptionButton(child as HTMLOptionElement, menu);
    }
  }
  return selectedBtn;
}

export function syncCorrectionModelDropdownUi(): void {
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  const trigger = document.getElementById("correctionModelTrigger") as HTMLButtonElement | null;
  if (!modelSelect || !trigger) return;

  trigger.disabled = modelSelect.disabled;
  const selectedOpt = modelSelect.selectedOptions?.[0] ?? modelSelect.options[modelSelect.selectedIndex];
  trigger.textContent = selectedOpt?.textContent || (modelSelect.options[0]?.textContent ?? "モデルなし");

  const menu = document.getElementById("correctionModelMenu") as HTMLElement | null;
  if (menu && menu.style.display === "block") {
    populateMenuFromSelect(menu, modelSelect);
  }
}

function openCorrectionModelMenu(): void {
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  const trigger = document.getElementById("correctionModelTrigger") as HTMLButtonElement | null;
  if (!modelSelect || !trigger || trigger.disabled) return;

  const menu = ensureCorrectionModelMenuEl();
  const selectedBtn = populateMenuFromSelect(menu, modelSelect);
  menu.style.visibility = "hidden";
  menu.style.display = "block";
  const measuredW = menu.offsetWidth || 280;
  const measuredH = Math.min(360, menu.scrollHeight || menu.offsetHeight || 300);
  const pos = computeCenteredDropdownPosition(
    trigger.getBoundingClientRect(),
    measuredW,
    measuredH,
    window.innerWidth || 1024,
    window.innerHeight || 768,
  );
  menu.style.left = `${pos.left}px`;
  menu.style.top = `${pos.top}px`;
  menu.style.maxHeight = `${Math.min(360, pos.maxHeight)}px`;
  menu.style.minWidth = `${pos.minWidth}px`;
  menu.style.visibility = "visible";
  trigger.setAttribute("aria-expanded", "true");
  selectedBtn?.scrollIntoView?.({ block: "center" });
}

let correctionModelMenuGlobalBound = false;
let correctionModeInfoGlobalBound = false;

function adjustCorrectionModeTooltipPosition(): void {
  const tooltip = document.getElementById("correctionModeTooltip") as HTMLElement | null;
  if (!tooltip) return;
  tooltip.style.left = "0px";
  const rect = tooltip.getBoundingClientRect();
  if (!rect || rect.width <= 0) return;
  const margin = 16;
  const maxRight = window.innerWidth - margin;
  let offset = 0;
  if (rect.right > maxRight) {
    offset -= rect.right - maxRight;
  }
  if (rect.left + offset < margin) {
    offset += margin - (rect.left + offset);
  }
  if (offset !== 0) {
    tooltip.style.left = `${Math.round(offset)}px`;
  }
}

function closeCorrectionModeTooltip(dismissed: boolean): void {
  const wrap = document.getElementById("correctionModeInfoWrap") as HTMLElement | null;
  const btn = document.getElementById("correctionModeInfoBtn") as HTMLButtonElement | null;
  if (!wrap) return;
  wrap.classList.remove("is-open");
  if (dismissed) {
    wrap.classList.add("is-dismissed");
  }
  btn?.setAttribute("aria-expanded", "false");
  btn?.blur();
}

function isCorrectionModelMenuOpen(): boolean {
  const menu = document.getElementById("correctionModelMenu") as HTMLElement | null;
  return !!menu && menu.style.display === "block";
}

export function syncDashboardOllamaModelsCache(models: string[]): void {
  ollamaDashboardFetchGeneration++;
  ollamaDashboardFetchInFlightGen = null;
  cachedOllamaModels = models;
  const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  if (!modelSelect || (providerSelect?.value || "ollama") !== "ollama") return;
  const currentVal = savedCorrectionModel || modelSelect.value || "";
  populateCorrectionModelSelect(modelSelect, models, currentVal);
  void updateCorrectionReasoningSelector();
  syncCorrectionModelDropdownUi();
  if (isCorrectionModelMenuOpen()) {
    openCorrectionModelMenu();
  }
}

export async function fetchCorrectionModelsForSelect(
  selectedModel?: string,
  forceRefresh = false,
): Promise<void> {
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  if (!modelSelect) return;

  const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  const providerCategory = providerSelect?.value || "ollama";
  const modelToPreserve = selectedModel !== undefined ? selectedModel : savedCorrectionModel;

  if (providerCategory === "cli") {
    modelSelect.innerHTML = "";

    const cliGroups: { id: string; label: string; models: { id: string; displayName: string }[] }[] = [
      {
        id: "cli:codex",
        label: "Codex CLI",
        models: getCodexReviewerModels(),
      },
      {
        id: "cli:dsh",
        label: "DeepSeek Harness CLI",
        models: getDeepSeekReviewerModels(),
      },
      {
        id: "cli:antigravity",
        label: "Antigravity CLI",
        models: getAntigravityCliModels(),
      },
    ];

    let matched = false;
    for (const group of cliGroups) {
      if (group.models.length === 0) continue;
      const optgroup = document.createElement("optgroup");
      optgroup.label = group.label;

      for (const m of group.models) {
        const opt = document.createElement("option");
        opt.value = encodeCorrectionCompositeValue(group.id, m.id);
        opt.textContent = m.displayName;
        if (modelToPreserve && opt.value === modelToPreserve) {
          opt.selected = true;
          matched = true;
        }
        optgroup.appendChild(opt);
      }
      modelSelect.appendChild(optgroup);
    }

    if (modelToPreserve && !matched) {
      const parsed = parseCompositeCorrectionSelection("cli", modelToPreserve);
      if (parsed.provider.startsWith("cli:")) {
        const opt = document.createElement("option");
        opt.value = modelToPreserve;
        opt.textContent = parsed.model
          ? `${parsed.provider.slice(4)}: ${parsed.model} (未検出)`
          : `${parsed.provider.slice(4)} (既定)`;
        opt.selected = true;
        modelSelect.insertBefore(opt, modelSelect.firstChild);
      }
    } else if (!modelToPreserve && modelSelect.options.length > 0) {
      modelSelect.options[0].selected = true;
      modelSelect.value = modelSelect.options[0].value;
    }

    await updateCorrectionReasoningSelector();
    syncCorrectionModelDropdownUi();
    return;
  }

  if (providerCategory === "api") {
    if (forceRefresh) {
      modelSelect.innerHTML = '<option value="">（モデル一覧を取得中...）</option>';
      syncCorrectionModelDropdownUi();
    }

    let settings: SavedAppSettings | null = null;
    try {
      settings = await invokeTauri<SavedAppSettings>("load_api_settings");
    } catch {
      // ignore load failure and fall back to catalog
    }

    const fetchedByProvider = new Map<string, string[]>();
    if (forceRefresh) {
      await Promise.allSettled(
        LLM_API_KEY_PROVIDERS
          .map(async (p) => {
            try {
              const fetched = await invokeTauri<string[]>("fetch_models", { providerId: p.asrProviderId });
              if (Array.isArray(fetched)) {
                fetchedByProvider.set(p.asrProviderId, fetched);
              }
            } catch (e) {
              console.warn(`fetch_models (${p.asrProviderId}) failed for correction:`, e);
            }
          }),
      );
    }

    modelSelect.innerHTML = "";

    let matched = false;
    for (const p of LLM_API_KEY_PROVIDERS) {
      const candidates = new Set<string>(p.preferredModels);
      const savedDefault = settings?.providers?.[p.asrProviderId]?.default_model?.trim();
      if (savedDefault) candidates.add(savedDefault);
      const fetched = fetchedByProvider.get(p.asrProviderId);
      if (fetched) {
        for (const m of fetched) {
          if (m && m.trim()) candidates.add(m.trim());
        }
      }
      if (candidates.size === 0) continue;

      const optgroup = document.createElement("optgroup");
      optgroup.label = p.displayName;

      for (const modelId of candidates) {
        const opt = document.createElement("option");
        opt.value = encodeCorrectionCompositeValue(`api:${p.asrProviderId}`, modelId);
        opt.textContent = getModelDisplayName(modelId, p.id);
        if (modelToPreserve && opt.value === modelToPreserve) {
          opt.selected = true;
          matched = true;
        }
        optgroup.appendChild(opt);
      }

      modelSelect.appendChild(optgroup);
    }

    if (modelToPreserve && !matched) {
      const parsed = parseCompositeCorrectionSelection("api", modelToPreserve);
      if (parsed.provider.startsWith("api:")) {
        const opt = document.createElement("option");
        opt.value = modelToPreserve;
        opt.textContent = parsed.model ? `${parsed.model} (未検出)` : `${parsed.provider.slice(4)} (既定)`;
        opt.selected = true;
        modelSelect.insertBefore(opt, modelSelect.firstChild);
      }
    } else if (!modelToPreserve && modelSelect.options.length > 0) {
      modelSelect.options[0].selected = true;
      modelSelect.value = modelSelect.options[0].value;
    }

    await updateCorrectionReasoningSelector();
    syncCorrectionModelDropdownUi();
    return;
  }

  if (!forceRefresh && cachedOllamaModels !== null) {
    populateCorrectionModelSelect(modelSelect, cachedOllamaModels, modelToPreserve);
    await updateCorrectionReasoningSelector();
    syncCorrectionModelDropdownUi();
    return;
  }

  if (!forceRefresh && ollamaDashboardFetchInFlightGen === ollamaDashboardFetchGeneration) {
    return;
  }

  const myGen = ++ollamaDashboardFetchGeneration;
  ollamaDashboardFetchInFlightGen = myGen;

  modelSelect.innerHTML = '<option value="">（モデル一覧を取得中...）</option>';
  syncCorrectionModelDropdownUi();
  if (isCorrectionModelMenuOpen()) {
    openCorrectionModelMenu();
  }

  try {
    const models = await invokeTauri<string[]>("fetch_models", { providerId: "ollama" });
    const currentProvider =
      (document.getElementById("correctionProviderSelect") as HTMLSelectElement | null)?.value || "ollama";
    if (myGen !== ollamaDashboardFetchGeneration || currentProvider !== "ollama") {
      return;
    }
    cachedOllamaModels = models;
    populateCorrectionModelSelect(modelSelect, models, modelToPreserve);
  } catch (e) {
    const currentProvider =
      (document.getElementById("correctionProviderSelect") as HTMLSelectElement | null)?.value || "ollama";
    if (myGen !== ollamaDashboardFetchGeneration || currentProvider !== "ollama") {
      return;
    }
    console.error("fetch_models (ollama) error for correction:", e);
    cachedOllamaModels = null;
    modelSelect.innerHTML = "";
    if (modelToPreserve) {
      const defaultOpt = document.createElement("option");
      defaultOpt.value = "";
      defaultOpt.textContent = "Ollamaの既定モデルを使用";
      selectAppendSafe(modelSelect, defaultOpt);

      const opt = document.createElement("option");
      opt.value = modelToPreserve;
      opt.textContent = `${modelToPreserve} (一覧取得失敗・未確認)`;
      opt.selected = true;
      modelSelect.appendChild(opt);
    } else {
      const defaultOpt = document.createElement("option");
      defaultOpt.value = "";
      defaultOpt.textContent = "Ollamaの既定モデルを使用";
      defaultOpt.selected = true;
      modelSelect.appendChild(defaultOpt);
    }
  } finally {
    if (ollamaDashboardFetchInFlightGen === myGen) {
      ollamaDashboardFetchInFlightGen = null;
    }
  }
  await updateCorrectionReasoningSelector();
  syncCorrectionModelDropdownUi();
  if (isCorrectionModelMenuOpen()) {
    openCorrectionModelMenu();
  }
}

function selectAppendSafe(select: HTMLSelectElement, opt: HTMLOptionElement): void {
  select.appendChild(opt);
}

export async function restoreCorrectionSelection(): Promise<void> {
  let settings: SavedAppSettings;
  try {
    settings = await invokeTauri<SavedAppSettings>("load_api_settings");
  } catch (e) {
    console.error("restoreCorrectionSelection failed to load settings:", e);
    return;
  }

  const enabledCheckbox = document.getElementById("correctionEnabledCheckbox") as HTMLInputElement | null;
  const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  const modeSelect = document.getElementById("correctionModeSelect") as HTMLSelectElement | null;
  const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement | null;
  const bgCheckbox = document.getElementById("correctionBgCheckbox") as HTMLInputElement | null;

  const uiSelection = toCorrectionUiSelection(settings.correction_provider, settings.correction_model);

  if (enabledCheckbox) {
    enabledCheckbox.checked = settings.correction_enabled === true;
  }
  if (providerSelect) {
    providerSelect.value = uiSelection.providerCategory;
  }
  if (modeSelect) {
    modeSelect.value = (settings.correction_mode as string) || "standard";
  }
  syncCorrectionModeToggleUi();
  if (dictCheckbox) {
    dictCheckbox.checked = settings.correction_use_dictionary !== false;
  }
  if (bgCheckbox) {
    bgCheckbox.checked = settings.correction_use_background !== false;
  }

  updateCorrectionUiState();
  updateCorrectionProviderControlsState();

  savedCorrectionModel = uiSelection.modelValue;
  correctionModelExplicitlySelected = uiSelection.modelValue.length > 0;

  await fetchCorrectionModelsForSelect(uiSelection.modelValue);
  if (modelSelect) {
    modelSelect.value = uiSelection.modelValue;
  }
  syncCorrectionModelDropdownUi();
}

type FileOpenDialogFn = (options?: {
  multiple?: boolean;
  directory?: boolean;
  defaultPath?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
}) => Promise<string | string[] | null>;

let fileOpenDialogOverrideForTest: FileOpenDialogFn | null = null;

export function setFileOpenDialogForTest(fn: FileOpenDialogFn | null): void {
  fileOpenDialogOverrideForTest = fn;
}

type FileSaveDialogFn = (options?: {
  defaultPath?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
}) => Promise<string | null>;

let fileSaveDialogOverrideForTest: FileSaveDialogFn | null = null;

export function setFileSaveDialogForTest(fn: FileSaveDialogFn | null): void {
  fileSaveDialogOverrideForTest = fn;
}

async function saveTranscriptTextWithDialog(content: string, defaultBaseName?: string): Promise<void> {
  const saveFn = fileSaveDialogOverrideForTest ?? saveTauriDialog;
  const trimmedBase = defaultBaseName?.trim();
  const path = await saveFn({
    filters: [{ name: "Text", extensions: ["txt"] }],
    defaultPath: trimmedBase ? `${trimmedBase}.txt` : "transcript.txt",
  });
  if (path) {
    await invokeTauri("save_text_file", { path, content });
  }
}

export async function selectCorrectionContextFile(
  fileType: "dictionary" | "background",
): Promise<boolean> {
  const inputEl = document.getElementById(
    fileType === "dictionary" ? "correctionDictFileInput" : "correctionBgFileInput",
  ) as HTMLInputElement | null;
  const settingsInputEl = document.getElementById(
    fileType === "dictionary" ? "settingsDictPathInput" : "settingsBgPathInput",
  ) as HTMLInputElement | null;
  const placeholderName = fileType === "dictionary" ? "dictionary.csv" : "background.txt";
  const filters = fileType === "dictionary"
    ? [{ name: "辞書ファイル", extensions: ["csv", "txt"] }]
    : [{ name: "背景情報ファイル", extensions: ["txt", "md"] }];

  const openFn: FileOpenDialogFn = fileOpenDialogOverrideForTest ?? openTauriDialog;
  const settingsPath = settingsInputEl?.value?.trim();
  const mainPath = inputEl?.value?.trim();
  const currentPath =
    (settingsPath && settingsPath !== placeholderName ? settingsPath : undefined)
    ?? (mainPath && mainPath !== placeholderName ? mainPath : undefined);
  const selected = await openFn({
    multiple: false,
    directory: false,
    defaultPath: currentPath,
    filters,
  });
  if (typeof selected !== "string" || !selected.trim()) return false;

  const updated = await setCorrectionContextPath(fileType, selected, invokeTauri);
  const nextPath = fileType === "dictionary" ? updated.dictionary_path : updated.background_path;
  const resolvedPath = (nextPath && nextPath.trim()) || selected.trim();
  if (inputEl) {
    inputEl.value = resolvedPath;
    inputEl.title = resolvedPath;
  }
  if (settingsInputEl) {
    settingsInputEl.value = resolvedPath;
    settingsInputEl.title = resolvedPath;
  }
  return true;
}

export async function loadAndRenderCorrectionContextPaths(): Promise<void> {
  const dictInput = document.getElementById("correctionDictFileInput") as HTMLInputElement | null;
  const bgInput = document.getElementById("correctionBgFileInput") as HTMLInputElement | null;
  if (!dictInput && !bgInput) return;

  const paths = await getCorrectionContextPaths(invokeTauri);
  if (!paths) return;

  const dictPath = typeof paths.dictionary_path === "string" ? paths.dictionary_path.trim() : "";
  const bgPath = typeof paths.background_path === "string" ? paths.background_path.trim() : "";
  if (dictInput && dictPath) {
    dictInput.value = dictPath;
    dictInput.title = dictPath;
  }
  if (bgInput && bgPath) {
    bgInput.value = bgPath;
    bgInput.title = bgPath;
  }
}

function bindCorrectionSelection(): void {
  const enabledCheckbox = document.getElementById("correctionEnabledCheckbox") as HTMLInputElement | null;
  const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  const modelTrigger = document.getElementById("correctionModelTrigger") as HTMLButtonElement | null;
  const modeSelect = document.getElementById("correctionModeSelect") as HTMLSelectElement | null;
  const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement | null;
  const bgCheckbox = document.getElementById("correctionBgCheckbox") as HTMLInputElement | null;

  enabledCheckbox?.addEventListener("change", async () => {
    updateCorrectionUiState();
    updateOutputFileNameDisplay();
    await saveCorrectionSelection();
  });

  providerSelect?.addEventListener("change", async () => {
    closeCorrectionModelMenu();
    savedCorrectionModel = "";
    correctionModelExplicitlySelected = false;
    updateCorrectionProviderControlsState();
    await fetchCorrectionModelsForSelect("");
    if (modelSelect && modelSelect.value && modelSelect.value.trim() !== "") {
      savedCorrectionModel = modelSelect.value.trim();
      correctionModelExplicitlySelected = true;
    }
    await saveCorrectionSelection();
  });

  modelTrigger?.addEventListener("click", (e) => {
    e.stopPropagation();
    const menu = document.getElementById("correctionModelMenu") as HTMLElement | null;
    if (menu && menu.style.display === "block") {
      closeCorrectionModelMenu();
    } else {
      openCorrectionModelMenu();
      const currentProvider =
        (document.getElementById("correctionProviderSelect") as HTMLSelectElement | null)?.value || "ollama";
      if (
        currentProvider === "ollama" &&
        cachedOllamaModels === null &&
        ollamaDashboardFetchInFlightGen !== ollamaDashboardFetchGeneration
      ) {
        void fetchCorrectionModelsForSelect(savedCorrectionModel, true);
      }
    }
  });

  if (!correctionModelMenuGlobalBound) {
    correctionModelMenuGlobalBound = true;
    document.addEventListener("click", (e) => {
      const menu = document.getElementById("correctionModelMenu") as HTMLElement | null;
      const trigger = document.getElementById("correctionModelTrigger") as HTMLElement | null;
      if (!menu || menu.style.display !== "block") return;
      const target = e.target as Node | null;
      if (target && (menu.contains(target) || trigger?.contains(target))) return;
      closeCorrectionModelMenu();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeCorrectionModelMenu();
    });
  }

  const modeToggle = document.getElementById("correctionModeToggle") as HTMLElement | null;
  modeToggle?.querySelectorAll<HTMLButtonElement>(".correction-mode-step").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      const nextMode = normalizeCorrectionModeValue(btn.dataset.mode);
      if (modeSelect) modeSelect.value = nextMode;
      syncCorrectionModeToggleUi();
      await saveCorrectionSelection();
    });
  });

  modeToggle?.addEventListener("keydown", async (e) => {
    if (modeToggle.classList.contains("is-disabled")) return;
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown"
      ? 1
      : e.key === "ArrowLeft" || e.key === "ArrowUp"
        ? -1
        : 0;
    if (delta === 0) return;
    e.preventDefault();
    const curMode = normalizeCorrectionModeValue(modeSelect?.value);
    const curIdx = CORRECTION_MODE_ORDER.indexOf(curMode);
    const nextIdx = Math.max(0, Math.min(CORRECTION_MODE_ORDER.length - 1, curIdx + delta));
    const nextMode = CORRECTION_MODE_ORDER[nextIdx];
    if (modeSelect) modeSelect.value = nextMode;
    syncCorrectionModeToggleUi();
    const nextBtn = modeToggle.querySelector<HTMLButtonElement>(`.correction-mode-step[data-mode="${nextMode}"]`);
    nextBtn?.focus();
    await saveCorrectionSelection();
  });

  modeSelect?.addEventListener("change", async () => {
    syncCorrectionModeToggleUi();
    await saveCorrectionSelection();
  });

  const infoWrap = document.getElementById("correctionModeInfoWrap") as HTMLElement | null;
  const infoBtn = document.getElementById("correctionModeInfoBtn") as HTMLButtonElement | null;

  infoBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!infoWrap) return;
    const isOpen = infoWrap.classList.contains("is-open");
    if (isOpen) {
      closeCorrectionModeTooltip(true);
    } else {
      infoWrap.classList.remove("is-dismissed");
      infoWrap.classList.add("is-open");
      infoBtn.setAttribute("aria-expanded", "true");
      adjustCorrectionModeTooltipPosition();
    }
  });

  infoWrap?.addEventListener("mouseenter", () => {
    adjustCorrectionModeTooltipPosition();
  });

  infoWrap?.addEventListener("focusin", () => {
    adjustCorrectionModeTooltipPosition();
  });

  infoWrap?.addEventListener("mouseleave", () => {
    infoWrap.classList.remove("is-dismissed");
  });

  if (!correctionModeInfoGlobalBound) {
    correctionModeInfoGlobalBound = true;
    document.addEventListener("click", (e) => {
      const wrap = document.getElementById("correctionModeInfoWrap") as HTMLElement | null;
      if (!wrap || !wrap.classList.contains("is-open")) return;
      const target = e.target as Node | null;
      if (target && wrap.contains(target)) return;
      closeCorrectionModeTooltip(true);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const wrap = document.getElementById("correctionModeInfoWrap") as HTMLElement | null;
      if (!wrap) return;
      const btn = document.getElementById("correctionModeInfoBtn") as HTMLButtonElement | null;
      const isFocused = document.activeElement === btn;
      if (wrap.classList.contains("is-open") || isFocused || wrap.matches(":hover")) {
        closeCorrectionModeTooltip(true);
      }
    });
  }

  dictCheckbox?.addEventListener("change", async () => {
    await saveCorrectionSelection();
  });

  bgCheckbox?.addEventListener("change", async () => {
    await saveCorrectionSelection();
  });

  modelSelect?.addEventListener("change", async () => {
    if (modelSelect.value && modelSelect.value.trim() !== "") {
      savedCorrectionModel = modelSelect.value.trim();
      correctionModelExplicitlySelected = true;
    } else {
      savedCorrectionModel = "";
      correctionModelExplicitlySelected = false;
    }
    syncCorrectionModelDropdownUi();
    await updateCorrectionReasoningSelector();
    await saveCorrectionSelection();
  });

  const reasoningSelect = document.getElementById("correctionReasoningSelect") as HTMLSelectElement | null;
  const effortSelect = document.getElementById("correctionEffortSelect") as HTMLSelectElement | null;
  reasoningSelect?.addEventListener("change", async () => {
    const effortSubWrap = document.getElementById("correctionEffortSubWrap") as HTMLElement | null;
    if (effortSubWrap && effortSelect && effortSelect.options.length > 0) {
      effortSubWrap.style.display = reasoningSelect.value === "thinking" ? "flex" : "none";
    }
    await saveCorrectionReasoningSelection();
  });
  effortSelect?.addEventListener("change", async () => {
    await saveCorrectionReasoningSelection();
  });

  const btnOpenDictFolder = document.getElementById("btnOpenDictionaryFolder");
  const btnOpenDictFile = document.getElementById("btnOpenDictionaryFile");
  const btnOpenBgFolder = document.getElementById("btnOpenBackgroundFolder");
  const btnOpenBgFile = document.getElementById("btnOpenBackgroundFile");

  btnOpenDictFolder?.addEventListener("click", async () => {
    try {
      await selectCorrectionContextFile("dictionary");
    } catch (e) {
      console.error("selectCorrectionContextFile(dictionary) error:", e);
      const { showAppDialog } = await import("./status");
      await showAppDialog({ title: "ファイル選択失敗", message: `辞書ファイルを選択できませんでした: ${e}`, type: "error" });
    }
  });

  btnOpenDictFile?.addEventListener("click", async () => {
    await navigateTo("settings-dictionary");
  });

  btnOpenBgFolder?.addEventListener("click", async () => {
    try {
      await selectCorrectionContextFile("background");
    } catch (e) {
      console.error("selectCorrectionContextFile(background) error:", e);
      const { showAppDialog } = await import("./status");
      await showAppDialog({ title: "ファイル選択失敗", message: `背景情報ファイルを選択できませんでした: ${e}`, type: "error" });
    }
  });

  btnOpenBgFile?.addEventListener("click", async () => {
    await navigateTo("settings-background");
  });
}

// ---- ASR Language Definitions ----

type AsrLanguageDefinition = {
  code: string;
  label: string;
  engineValue: string | null;
};

const CLOUD_ASR_LANGUAGES: AsrLanguageDefinition[] = [
  { code: "auto", label: "自動検出", engineValue: null },
  { code: "ja", label: "日本語", engineValue: "ja" },
  { code: "en", label: "英語", engineValue: "en" },
  { code: "zh", label: "中国語", engineValue: "zh" },
  { code: "ko", label: "韓国語", engineValue: "ko" },
];

const LOCAL_ASR_LANGUAGES: Record<string, AsrLanguageDefinition[]> = {
  reazonspeech: [
    { code: "ja", label: "日本語", engineValue: "ja" },
  ],
  "kotoba-whisper": [
    { code: "ja", label: "日本語", engineValue: "japanese" },
  ],
  "qwen3-asr": [
    { code: "auto", label: "自動判定", engineValue: null },
    { code: "ja", label: "日本語", engineValue: "Japanese" },
    { code: "en", label: "英語", engineValue: "English" },
    { code: "zh", label: "中国語", engineValue: "Chinese" },
    { code: "yue", label: "広東語", engineValue: "Cantonese" },
    { code: "ko", label: "韓国語", engineValue: "Korean" },
    { code: "fr", label: "フランス語", engineValue: "French" },
    { code: "de", label: "ドイツ語", engineValue: "German" },
    { code: "es", label: "スペイン語", engineValue: "Spanish" },
    { code: "pt", label: "ポルトガル語", engineValue: "Portuguese" },
    { code: "ar", label: "アラビア語", engineValue: "Arabic" },
    { code: "id", label: "インドネシア語", engineValue: "Indonesian" },
    { code: "it", label: "イタリア語", engineValue: "Italian" },
    { code: "ru", label: "ロシア語", engineValue: "Russian" },
    { code: "th", label: "タイ語", engineValue: "Thai" },
    { code: "vi", label: "ベトナム語", engineValue: "Vietnamese" },
    { code: "tr", label: "トルコ語", engineValue: "Turkish" },
    { code: "hi", label: "ヒンディー語", engineValue: "Hindi" },
    { code: "ms", label: "マレー語", engineValue: "Malay" },
    { code: "nl", label: "オランダ語", engineValue: "Dutch" },
    { code: "sv", label: "スウェーデン語", engineValue: "Swedish" },
    { code: "da", label: "デンマーク語", engineValue: "Danish" },
    { code: "fi", label: "フィンランド語", engineValue: "Finnish" },
    { code: "pl", label: "ポーランド語", engineValue: "Polish" },
    { code: "cs", label: "チェコ語", engineValue: "Czech" },
    { code: "fil", label: "フィリピン語", engineValue: "Filipino" },
    { code: "fa", label: "ペルシャ語", engineValue: "Persian" },
    { code: "el", label: "ギリシャ語", engineValue: "Greek" },
    { code: "hu", label: "ハンガリー語", engineValue: "Hungarian" },
    { code: "mk", label: "マケドニア語", engineValue: "Macedonian" },
    { code: "ro", label: "ルーマニア語", engineValue: "Romanian" },
  ],
};

function populateLanguagesForEngine(engineId: string, savedCode?: string): void {
  const languageSelect = document.getElementById("langSelect") as HTMLSelectElement | null;
  if (!languageSelect) {
    return;
  }
  const languages = LOCAL_ASR_LANGUAGES[engineId];
  if (!languages || languages.length === 0) {
    // クラウド/APIモードの既定表示
    languageSelect.innerHTML = CLOUD_ASR_LANGUAGES
      .map(
        (lang) =>
          `<option value="${escapeHtml(lang.code)}">${escapeHtml(lang.label)}</option>`,
      )
      .join("");
    const savedExists = CLOUD_ASR_LANGUAGES.some((lang) => lang.code === savedCode);
    if (savedExists && savedCode) {
      languageSelect.value = savedCode;
    } else {
      languageSelect.value = "ja";
    }
    return;
  }
  languageSelect.innerHTML = languages
    .map(
      (lang) =>
        `<option value="${escapeHtml(lang.code)}">${escapeHtml(lang.label)}</option>`,
    )
    .join("");
  const savedExists = languages.some((lang) => lang.code === savedCode);
  if (savedExists && savedCode) {
    languageSelect.value = savedCode;
    return;
  }
  const japanese = languages.find((lang) => lang.code === "ja");
  languageSelect.value = japanese?.code ?? languages[0].code;
}

export type MountResult = "mounted" | "cancelled";
export const pageMounts = new Map<string, Promise<MountResult>>();
export let navigationGeneration = 0;

export function resetMountedPagesForTest(): void {
  pageMounts.clear();
  currentPage = null;
  navigationGeneration = 0;
}

async function runMountWithRegistry(
  key: string,
  mountFn: () => Promise<MountResult>,
): Promise<MountResult> {
  const existing = pageMounts.get(key);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    try {
      const res = await mountFn();
      if (res === "cancelled") {
        pageMounts.delete(key);
      }
      return res;
    } catch (err) {
      pageMounts.delete(key);
      throw err;
    }
  })();

  pageMounts.set(key, promise);
  return promise;
}

async function ensureMountedForNavigation(
  key: string,
  mountFn: () => Promise<MountResult>,
  navId: number,
): Promise<boolean> {
  let result = await runMountWithRegistry(key, mountFn);

  if (navId !== navigationGeneration) {
    return false;
  }

  if (result === "mounted") {
    return true;
  }

  // If the shared in-flight mount was cancelled by an earlier navigation,
  // retry once since we are the current navigation.
  result = await runMountWithRegistry(key, mountFn);

  if (navId !== navigationGeneration) {
    return false;
  }

  return result === "mounted";
}

function updateHeaderActiveNav(page: PageName): void {
  const activeWorkspace = getWorkspaceForPage(page);
  const links = document.querySelectorAll<HTMLElement>(".header-nav .nav-link");
  links.forEach((link) => {
    const linkPage = link.dataset.page as PageName | undefined;
    if (!linkPage) return;
    const linkWorkspace = getWorkspaceForPage(linkPage);
    if (linkWorkspace === activeWorkspace) {
      link.classList.add("active");
      link.setAttribute("aria-current", "page");
    } else {
      link.classList.remove("active");
      link.removeAttribute("aria-current");
    }
  });
}

function ensureAppShell(activePage: PageName = "transcribe"): void {
  const appEl = getAppElement();
  if (!appEl) return;
  if (!appEl.querySelector(".workspace-viewport")) {
    appEl.innerHTML = `
      ${renderHeader(activePage)}
      <div class="workspace-viewport">
        <div id="page-transcribe" class="workspace-page"></div>
        <div id="page-editor" class="workspace-page hidden"></div>
        <div id="page-settings" class="workspace-page hidden"></div>
      </div>
    `;
    bindWindowControls();
    bindNavigation();
    bindSettingsSidebarNav();
  }
}

async function mountTranscribeWorkspace(): Promise<MountResult> {
  const container = document.getElementById("page-transcribe");
  if (!container) throw new Error("Missing #page-transcribe container");
  container.innerHTML = transcribePage;
  try {
    await restoreAsrSelection();
  } catch (e) {
    console.error("restoreAsrSelection failed:", e);
  }
  try {
    await restoreCorrectionSelection();
  } catch (e) {
    console.error("restoreCorrectionSelection failed:", e);
  }
  try {
    await loadAndRenderCorrectionContextPaths();
  } catch (e) {
    console.error("loadAndRenderCorrectionContextPaths failed:", e);
  }
  bindAsrModeSelect();
  bindAsrEngineSettingsButton();
  bindCorrectionSelection();
  bindFileSelection();
  bindStartButton();
  bindMultiAsrButtons();
  await bindTranscribeProgress();
  bindResultButtons();
  bindBrowseOutputPath();
  syncMultiAsrUiFromState();
  return "mounted";
}

function mountEditorWorkspace(): MountResult {
  const container = document.getElementById("page-editor");
  if (!container) throw new Error("Missing #page-editor container");
  container.innerHTML = renderEditorPage();
  bindEditorEvents(navigateTo);
  return "mounted";
}

function mountSettingsWorkspace(): MountResult {
  const container = document.getElementById("page-settings");
  if (!container) throw new Error("Missing #page-settings container");
  container.innerHTML = `
    <div id="subpage-settings-general" class="settings-subpage hidden">
      ${settingsGeneralPage}
    </div>
    <div id="subpage-settings-dictionary" class="settings-subpage hidden">
      ${settingsDictionaryPage}
    </div>
    <div id="subpage-settings-background" class="settings-subpage hidden">
      ${settingsBackgroundPage}
    </div>
    <div id="subpage-settings" class="settings-subpage hidden">
      ${settingsApiPage}
    </div>
    <div id="subpage-settings-llm-api" class="settings-subpage hidden">
      ${settingsLlmApiPage}
    </div>
    <div id="subpage-settings-ollama" class="settings-subpage hidden">
      ${settingsOllamaPage}
    </div>
    <div id="subpage-settings-docker" class="settings-subpage hidden">
      ${settingsDockerPage}
    </div>
    <div id="subpage-settings-cli" class="settings-subpage hidden">
      ${settingsCliPage}
    </div>
  `;
  bindAccordions(container);
  return "mounted";
}

let cliToolsReactRoot: Root | null = null;
let llmApiReactRoot: Root | null = null;
const asrGatewayApiKeysClient = createAsrGatewayApiKeysClient(invokeTauri);
const loadAsrGatewayApiProviders = () => loadGatewayApiProviderItems(invokeTauri);

function mountLlmApiSettings(): void {
  const mountEl = document.getElementById("llmApiSettingsMount");
  if (!mountEl) return;
  if (!llmApiReactRoot) {
    llmApiReactRoot = createRoot(mountEl);
  }
  llmApiReactRoot.render(
    createElement<ApiKeyPanelProps>(ApiKeyPanel, {
      client: asrGatewayApiKeysClient,
      loadProviders: loadAsrGatewayApiProviders,
    }),
  );
}

function unmountLlmApiSettings(): void {
  if (llmApiReactRoot) {
    llmApiReactRoot.unmount();
    llmApiReactRoot = null;
  }
}

function mountCliToolsSettings(): void {
  const mountEl = document.getElementById("cliToolsSettingsMount");
  if (!mountEl) return;
  if (!cliToolsReactRoot) {
    cliToolsReactRoot = createRoot(mountEl);
  }
  cliToolsReactRoot.render(
    createElement<CliToolsSettingsPanelProps>(CliToolsSettingsPanel, {
      enabledTools: ["codex", "dsh", "antigravity"],
      showNodePrerequisites: true,
    }),
  );
}

function unmountCliToolsSettings(): void {
  if (cliToolsReactRoot) {
    cliToolsReactRoot.unmount();
    cliToolsReactRoot = null;
  }
}

function getSettingsSubpageKey(page: PageName): { key: string; elementId: string } | null {
  switch (page) {
    case "settings":
      return { key: "settings:api", elementId: "subpage-settings" };
    case "settings-llm-api":
      return { key: "settings:llm-api", elementId: "subpage-settings-llm-api" };
    case "settings-ollama":
      return { key: "settings:ollama", elementId: "subpage-settings-ollama" };
    case "settings-docker":
      return { key: "settings:docker", elementId: "subpage-settings-docker" };
    case "settings-cli":
      return { key: "settings:cli", elementId: "subpage-settings-cli" };
    case "settings-general":
      return { key: "settings:general", elementId: "subpage-settings-general" };
    case "settings-dictionary":
      return { key: "settings:dictionary", elementId: "subpage-settings-dictionary" };
    case "settings-background":
      return { key: "settings:background", elementId: "subpage-settings-background" };
    default:
      return null;
  }
}

async function mountSettingsSubpage(
  subpageKey: string,
  subpageElementId: string,
  navGeneration: number,
): Promise<MountResult> {
  const subContainer = document.getElementById(subpageElementId);
  if (!subContainer) throw new Error(`Missing #${subpageElementId} container`);

  if (subpageKey === "settings:api") {
    return await mountProviderApiSettingsSubpage(subContainer, createApiSettingsHost(), {
      navGeneration,
      onAfterBind: (container) => {
        bindGoogleSttHandlers(container);
        bindXiaomiMimoAsrHandlers(container);
      },
    });
  } else if (subpageKey === "settings:llm-api") {
    return "mounted";
  } else if (subpageKey === "settings:ollama") {
    const loaded = await loadOllamaSettings(navGeneration, subContainer);
    if (!loaded) return "cancelled";
    bindOllamaAutoSave(subContainer);
    bindResetUrlButtons(subContainer);
    bindModelSelects(subContainer);
    bindOllamaFetchButton(subContainer);
    bindOllamaTestButton(subContainer);
    void loadAndRenderOllamaRuntimeStatus(subContainer);
    void loadAndRenderOllamaModels(subContainer);
    return "mounted";
  } else if (subpageKey === "settings:docker") {
    void loadAndRenderHuggingFaceToken();
    bindLocalAsrDelegation(subContainer);
    return "mounted";
  } else if (subpageKey === "settings:dictionary") {
    bindDictionarySettings(subContainer);
    void loadDictionarySettingsContent();
    return "mounted";
  } else if (subpageKey === "settings:background") {
    bindBackgroundSettings(subContainer);
    void loadBackgroundSettingsContent();
    return "mounted";
  } else {
    // general
    return "mounted";
  }
}

let dictEditorDirty = false;
let loadedDictPath = "";
let dictLoadGen = 0;
let lastDictValidationReport: DictionaryValidationReport | null = null;

let bgEditorDirty = false;
let loadedBgPath = "";
let bgLoadGen = 0;

let dictAutoFixSelector: CorrectionLlmSelectorController | null = null;
let dictAutoFixInitialized = false;
let dictTableEditor: DictTableEditorController | null = null;
let dictViewMode: "table" | "text" = "table";

function applyDictViewModeDom(): void {
  const tableContainer = document.getElementById("settingsDictTableContainer");
  const textarea = document.getElementById("settingsDictCsvTextarea") as HTMLTextAreaElement | null;
  const tableTab = document.getElementById("btnDictViewTable");
  const textTab = document.getElementById("btnDictViewText");
  const isTable = dictViewMode === "table";

  if (tableContainer) tableContainer.style.display = isTable ? "" : "none";
  if (textarea) textarea.style.display = isTable ? "none" : "";
  if (tableTab) {
    tableTab.classList.toggle("is-active", isTable);
    tableTab.setAttribute("aria-selected", isTable ? "true" : "false");
  }
  if (textTab) {
    textTab.classList.toggle("is-active", !isTable);
    textTab.setAttribute("aria-selected", !isTable ? "true" : "false");
  }
}

function syncDictTableFromTextarea(allowFallbackToText: boolean): boolean {
  const textarea = document.getElementById("settingsDictCsvTextarea") as HTMLTextAreaElement | null;
  if (!textarea || !dictTableEditor) return false;
  const res = dictTableEditor.loadFromCsv(textarea.value);
  if (!res.ok) {
    if (allowFallbackToText) {
      dictViewMode = "text";
      applyDictViewModeDom();
    }
    return false;
  }
  applyDictViewModeDom();
  return true;
}

function renderDictionaryValidationResult(report: DictionaryValidationReport | null): void {
  lastDictValidationReport = report;
  const panel = document.getElementById("settingsDictValidationResult");
  const autoFixControls = document.getElementById("settingsDictAutoFixControls");
  if (!panel) return;
  if (!report) {
    panel.classList.add("hidden");
    panel.classList.remove("is-passed", "is-failed");
    panel.innerHTML = "";
    if (autoFixControls) autoFixControls.style.display = "none";
    return;
  }
  const isPassed = report.status === "passed";
  panel.classList.remove("hidden", "is-passed", "is-failed");
  panel.classList.add(isPassed ? "is-passed" : "is-failed");
  if (autoFixControls) {
    autoFixControls.style.display = isPassed ? "none" : "flex";
  }

  const badgeText = isPassed ? "合格" : "不合格";
  const badgeClass = isPassed ? "dict-badge-passed" : "dict-badge-failed";
  const errorsHtml =
    report.errors.length > 0
      ? `<div class="dict-validation-section"><strong>エラー (${report.errors.length}件):</strong><ul class="dict-validation-list">${report.errors
          .map((e) => `<li>${escapeHtml(e)}</li>`)
          .join("")}</ul></div>`
      : "";
  const warningsHtml =
    report.warnings.length > 0
      ? `<div class="dict-validation-section"><strong>警告 (${report.warnings.length}件):</strong><ul class="dict-validation-list">${report.warnings
          .map((w) => `<li>${escapeHtml(w)}</li>`)
          .join("")}</ul></div>`
      : "";

  panel.innerHTML = `
    <div class="dict-validation-header">
      <span class="dict-validation-badge ${badgeClass}">${badgeText}</span>
      <span class="dict-validation-summary">${escapeHtml(report.summary)}</span>
    </div>
    ${errorsHtml}
    ${warningsHtml}
  `;
}

export async function loadDictionarySettingsContent(): Promise<void> {
  const pathInput = document.getElementById("settingsDictPathInput") as HTMLInputElement | null;
  const textarea = document.getElementById("settingsDictCsvTextarea") as HTMLTextAreaElement | null;
  const statusEl = document.getElementById("settingsDictSaveStatus");
  if (!pathInput || !textarea) return;

  const loadGen = ++dictLoadGen;
  if (dictAutoFixSelector && !dictAutoFixInitialized) {
    dictAutoFixInitialized = true;
    try {
      const settings = await invokeTauri<SavedAppSettings>("load_api_settings");
      await dictAutoFixSelector.restoreFromSettings(settings);
    } catch {
      // Ignore settings load failure for selector defaults
    }
  }
  try {
    const paths = await getCorrectionContextPaths(invokeTauri);
    if (loadGen !== dictLoadGen || dictEditorDirty) return;
    const dictPath = typeof paths?.dictionary_path === "string" ? paths.dictionary_path.trim() : "";

    const files = await invokeTauri<{ dictionary_content?: string | null }>(
      "read_correction_context_files",
      { useDictionary: true, useBackground: false },
    );
    if (loadGen !== dictLoadGen || dictEditorDirty) return;

    loadedDictPath = dictPath;
    pathInput.value = dictPath;
    pathInput.title = dictPath;
    const content = files?.dictionary_content ?? "";
    textarea.value = content;
    dictEditorDirty = false;
    if (statusEl) statusEl.textContent = "";
    syncDictTableFromTextarea(true);
    if (content.trim().length > 0) {
      renderDictionaryValidationResult(validateDictionaryCsvDetailed(content));
    } else {
      renderDictionaryValidationResult(null);
    }
  } catch (err) {
    if (loadGen !== dictLoadGen) return;
    if (statusEl) {
      statusEl.textContent = `読み込みエラー: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}

function bindDictionarySettings(container: HTMLElement): void {
  if (container.dataset.dictSettingsBound === "1") return;
  container.dataset.dictSettingsBound = "1";
  dictEditorDirty = false;

  const textarea = container.querySelector<HTMLTextAreaElement>("#settingsDictCsvTextarea");
  const selectBtn = container.querySelector<HTMLButtonElement>("#btnSettingsDictSelectFile");
  const reloadBtn = container.querySelector<HTMLButtonElement>("#btnSettingsDictReload");
  const validateBtn = container.querySelector<HTMLButtonElement>("#btnValidateDictCsv");
  const enrichVariantsBtn = container.querySelector<HTMLButtonElement>("#btnEnrichDictVariants");
  const templateBtn = container.querySelector<HTMLButtonElement>("#btnInsertDictTemplate");
  const saveBtn = container.querySelector<HTMLButtonElement>("#btnSaveDictCsv");
  const statusEl = container.querySelector<HTMLElement>("#settingsDictSaveStatus");
  const autoFixBtn = container.querySelector<HTMLButtonElement>("#btnAutoFixDictCsvWithLlm");
  const tableContainer = container.querySelector<HTMLElement>("#settingsDictTableContainer");
  const viewTableBtn = container.querySelector<HTMLButtonElement>("#btnDictViewTable");
  const viewTextBtn = container.querySelector<HTMLButtonElement>("#btnDictViewText");

  dictViewMode = "table";
  dictTableEditor = tableContainer && textarea
    ? createDictTableEditor({
        container: tableContainer,
        onChange: (nextCsv) => {
          textarea.value = nextCsv;
          dictEditorDirty = true;
          if (statusEl) statusEl.textContent = "未保存の変更があります";
        },
      })
    : null;
  if (dictTableEditor && textarea) {
    dictTableEditor.loadFromCsv(textarea.value);
  }
  applyDictViewModeDom();

  viewTableBtn?.addEventListener("click", () => {
    if (!textarea || !dictTableEditor) return;
    const res = dictTableEditor.loadFromCsv(textarea.value);
    if (!res.ok) {
      dictViewMode = "text";
      applyDictViewModeDom();
      if (statusEl) {
        statusEl.textContent =
          "CSV構文エラーがあるためテーブル表示に切り替えられません。テキスト編集またはLLM自動修正で構文を修正してください。";
      }
      return;
    }
    dictViewMode = "table";
    applyDictViewModeDom();
  });

  viewTextBtn?.addEventListener("click", () => {
    dictViewMode = "text";
    applyDictViewModeDom();
  });

  dictAutoFixInitialized = false;
  dictAutoFixSelector = mountCorrectionLlmSelector({
    prefix: "dictAutoFix",
    invokeFn: invokeTauri,
    rootEl: container,
  });
  dictAutoFixSelector.bind();

  autoFixBtn?.addEventListener("click", async () => {
    if (!textarea || autoFixBtn.disabled) return;

    const selection = dictAutoFixSelector?.getSelection() ?? null;
    if (!selection) {
      if (statusEl) statusEl.textContent = "自動修正エラー: 使用するLLMモデルを選択してください";
      return;
    }

    const originalCsv = textarea.value;
    const errors = lastDictValidationReport?.errors ?? [];
    autoFixBtn.disabled = true;
    const prevLabel = autoFixBtn.textContent;
    autoFixBtn.textContent = "LLMで自動修正中...";
    if (statusEl) statusEl.textContent = "LLMで辞書CSVを修正中...";

    try {
      const fixed = await fixDictionaryCsvWithLlm({
        csvContent: originalCsv,
        errors,
        invokeFn: invokeTauri,
        providerOverride: selection,
      });
      if (textarea.value !== originalCsv) {
        if (statusEl) statusEl.textContent = "LLM修正中に手動編集されたため自動反映をスキップしました";
        return;
      }
      textarea.value = fixed.csv;
      dictEditorDirty = true;
      syncDictTableFromTextarea(true);
      if (statusEl) {
        statusEl.textContent = `${fixed.providerId} (${fixed.model}) で修正案を反映しました（未保存）`;
      }
      renderDictionaryValidationResult(validateDictionaryCsvDetailed(fixed.csv));
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = `自動修正エラー: ${err instanceof Error ? err.message : String(err)}`;
      }
    } finally {
      autoFixBtn.disabled = false;
      if (prevLabel) autoFixBtn.textContent = prevLabel;
    }
  });

  textarea?.addEventListener("input", () => {
    dictEditorDirty = true;
    syncDictTableFromTextarea(true);
    if (statusEl) statusEl.textContent = "未保存の変更があります";
  });

  selectBtn?.addEventListener("click", async () => {
    if (dictEditorDirty) {
      const ok = await showAppConfirm({
        title: "未保存の変更",
        message: "編集中の辞書内容が保存されていません。破棄して別の辞書ファイルを選択しますか？",
      });
      if (!ok) return;
    }
    try {
      const selected = await selectCorrectionContextFile("dictionary");
      if (!selected) return;
      dictEditorDirty = false;
      await loadDictionarySettingsContent();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (statusEl) {
        statusEl.textContent = `選択エラー: ${msg}`;
      }
      await showAppDialog({
        title: "ファイル選択失敗",
        message: `辞書ファイルを選択できませんでした: ${msg}`,
        type: "error",
      });
    }
  });

  reloadBtn?.addEventListener("click", async () => {
    if (dictEditorDirty) {
      const ok = await showAppConfirm({
        title: "未保存の変更",
        message: "編集中の辞書内容が保存されていません。破棄してファイルから再読込しますか？",
      });
      if (!ok) return;
    }
    dictEditorDirty = false;
    await loadDictionarySettingsContent();
  });

  validateBtn?.addEventListener("click", () => {
    if (!textarea) return;
    const report = validateDictionaryCsvDetailed(textarea.value);
    renderDictionaryValidationResult(report);
  });

  enrichVariantsBtn?.addEventListener("click", () => {
    if (!textarea) return;
    const current = textarea.value;
    const parsed = parseCsv(current);
    const headerLower =
      parsed.ok && parsed.rows.length > 0 ? parsed.rows[0].map((c) => c.trim().toLowerCase()) : [];
    if (!parsed.ok || !headerLower.includes("canonical") || !headerLower.includes("variants")) {
      if (statusEl) {
        statusEl.textContent = "CSV構文エラーまたは canonical / variants 列がないため同音異表記を補完できません";
      }
      return;
    }

    const enriched = enrichDictionaryCsvWithYotsuganaVariants(current);
    if (enriched !== current) {
      textarea.value = enriched;
      dictEditorDirty = true;
      syncDictTableFromTextarea(true);
      renderDictionaryValidationResult(validateDictionaryCsvDetailed(enriched));
      if (statusEl) statusEl.textContent = "同音異表記（づ/ず・ぢ/じ）を variants 列へ補完しました（未保存）";
    } else if (statusEl) {
      statusEl.textContent = "追加できる新しい同音異表記はありませんでした";
    }
  });

  templateBtn?.addEventListener("click", () => {
    if (!textarea) return;
    const current = textarea.value;
    if (!current.trim()) {
      textarea.value = "canonical,variants,category,note\n宇多津,うたづ|うたつ,地名,香川県\n";
    } else {
      const firstLine = current.split(/\r?\n/)[0]?.toLowerCase() ?? "";
      if (!firstLine.includes("canonical")) {
        textarea.value = `canonical,variants,category,note\n${current}`;
      } else {
        const suffix = current.endsWith("\n") ? "" : "\n";
        textarea.value = `${current}${suffix}新語,しんご,カテゴリ,備考\n`;
      }
    }
    dictEditorDirty = true;
    syncDictTableFromTextarea(true);
    if (statusEl) statusEl.textContent = "未保存の変更があります";
    renderDictionaryValidationResult(validateDictionaryCsvDetailed(textarea.value));
  });

  saveBtn?.addEventListener("click", async () => {
    if (!textarea) return;
    const report = validateDictionaryCsvDetailed(textarea.value);
    renderDictionaryValidationResult(report);
    if (report.status === "failed") {
      if (statusEl) {
        statusEl.textContent = "不合格のため保存できません。判定結果のエラーを修正してください。";
      }
      return;
    }
    const pathInput = container.querySelector<HTMLInputElement>("#settingsDictPathInput");
    const expectedPath = (loadedDictPath || pathInput?.value || "").trim();
    const savedContent = textarea.value;
    try {
      const updated = await invokeTauri<{ dictionary_path?: string }>(
        "save_correction_dictionary_content",
        {
          expectedPath,
          content: savedContent,
        },
      );
      const savedPath = (updated?.dictionary_path || expectedPath).trim();
      loadedDictPath = savedPath;
      if (pathInput) {
        pathInput.value = savedPath;
        pathInput.title = savedPath;
      }
      const transcribeInput = document.getElementById("correctionDictFileInput") as HTMLInputElement | null;
      if (transcribeInput && savedPath) {
        transcribeInput.value = savedPath;
        transcribeInput.title = savedPath;
      }
      if (textarea.value === savedContent) {
        dictEditorDirty = false;
        if (statusEl) statusEl.textContent = "保存しました";
      } else {
        dictEditorDirty = true;
        if (statusEl) statusEl.textContent = "未保存の変更があります";
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = `保存エラー: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  });
}

export async function loadBackgroundSettingsContent(): Promise<void> {
  const pathInput = document.getElementById("settingsBgPathInput") as HTMLInputElement | null;
  const textarea = document.getElementById("settingsBgTextarea") as HTMLTextAreaElement | null;
  const statusEl = document.getElementById("settingsBgSaveStatus");
  if (!pathInput || !textarea) return;

  const loadGen = ++bgLoadGen;
  try {
    const paths = await getCorrectionContextPaths(invokeTauri);
    if (loadGen !== bgLoadGen || bgEditorDirty) return;
    const bgPath = typeof paths?.background_path === "string" ? paths.background_path.trim() : "";

    const files = await invokeTauri<{ background_content?: string | null }>(
      "read_correction_context_files",
      { useDictionary: false, useBackground: true },
    );
    if (loadGen !== bgLoadGen || bgEditorDirty) return;

    loadedBgPath = bgPath;
    pathInput.value = bgPath;
    pathInput.title = bgPath;
    textarea.value = files?.background_content ?? "";
    bgEditorDirty = false;
    if (statusEl) statusEl.textContent = "";
  } catch (err) {
    if (loadGen !== bgLoadGen) return;
    if (statusEl) {
      statusEl.textContent = `読み込みエラー: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}

function bindBackgroundSettings(container: HTMLElement): void {
  if (container.dataset.bgSettingsBound === "1") return;
  container.dataset.bgSettingsBound = "1";
  bgEditorDirty = false;

  const textarea = container.querySelector<HTMLTextAreaElement>("#settingsBgTextarea");
  const selectBtn = container.querySelector<HTMLButtonElement>("#btnSettingsBgSelectFile");
  const reloadBtn = container.querySelector<HTMLButtonElement>("#btnSettingsBgReload");
  const saveBtn = container.querySelector<HTMLButtonElement>("#btnSaveBgText");
  const statusEl = container.querySelector<HTMLElement>("#settingsBgSaveStatus");

  textarea?.addEventListener("input", () => {
    bgEditorDirty = true;
    if (statusEl) statusEl.textContent = "未保存の変更があります";
  });

  selectBtn?.addEventListener("click", async () => {
    if (bgEditorDirty) {
      const ok = await showAppConfirm({
        title: "未保存の変更",
        message: "編集中の背景情報が保存されていません。破棄して別のファイルを選択しますか？",
      });
      if (!ok) return;
    }
    try {
      const selected = await selectCorrectionContextFile("background");
      if (!selected) return;
      bgEditorDirty = false;
      await loadBackgroundSettingsContent();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (statusEl) {
        statusEl.textContent = `選択エラー: ${msg}`;
      }
      await showAppDialog({
        title: "ファイル選択失敗",
        message: `背景情報ファイルを選択できませんでした: ${msg}`,
        type: "error",
      });
    }
  });

  reloadBtn?.addEventListener("click", async () => {
    if (bgEditorDirty) {
      const ok = await showAppConfirm({
        title: "未保存の変更",
        message: "編集中の背景情報が保存されていません。破棄してファイルから再読込しますか？",
      });
      if (!ok) return;
    }
    bgEditorDirty = false;
    await loadBackgroundSettingsContent();
  });

  saveBtn?.addEventListener("click", async () => {
    if (!textarea) return;
    const pathInput = container.querySelector<HTMLInputElement>("#settingsBgPathInput");
    const expectedPath = (loadedBgPath || pathInput?.value || "").trim();
    const savedContent = textarea.value;
    try {
      const updated = await invokeTauri<{ background_path?: string }>(
        "save_correction_background_content",
        {
          expectedPath,
          content: savedContent,
        },
      );
      const savedPath = (updated?.background_path || expectedPath).trim();
      loadedBgPath = savedPath;
      if (pathInput) {
        pathInput.value = savedPath;
        pathInput.title = savedPath;
      }
      const transcribeInput = document.getElementById("correctionBgFileInput") as HTMLInputElement | null;
      if (transcribeInput && savedPath) {
        transcribeInput.value = savedPath;
        transcribeInput.title = savedPath;
      }
      if (textarea.value === savedContent) {
        bgEditorDirty = false;
        if (statusEl) statusEl.textContent = "保存しました";
      } else {
        bgEditorDirty = true;
        if (statusEl) statusEl.textContent = "未保存の変更があります";
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = `保存エラー: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  });
}

export type NavigationResult = "completed" | "superseded";

export async function navigateTo(page: PageName): Promise<NavigationResult> {
  closeCorrectionModelMenu();
  const navId = ++navigationGeneration;
  currentPage = page;

  ensureAppShell(page);

  const activeWorkspace = getWorkspaceForPage(page);
  const workspaceKey = `workspace:${activeWorkspace}`;
  const wasWorkspaceAlreadyMounted = pageMounts.has(workspaceKey);

  const workspaceMounted = await ensureMountedForNavigation(
    workspaceKey,
    async () => {
      if (activeWorkspace === "transcribe") {
        return await mountTranscribeWorkspace();
      } else if (activeWorkspace === "editor") {
        return mountEditorWorkspace();
      } else if (activeWorkspace === "settings") {
        return mountSettingsWorkspace();
      }
      return "mounted";
    },
    navId,
  );

  if (!workspaceMounted || navId !== navigationGeneration) return "superseded";

  const subpageInfo = getSettingsSubpageKey(page);
  const wasSubpageAlreadyMounted = subpageInfo ? pageMounts.has(subpageInfo.key) : false;
  if (subpageInfo) {
    const subpageMounted = await ensureMountedForNavigation(
      subpageInfo.key,
      async () => {
        return await mountSettingsSubpage(subpageInfo.key, subpageInfo.elementId, navId);
      },
      navId,
    );
    if (!subpageMounted || navId !== navigationGeneration) return "superseded";
  }

  if (navId !== navigationGeneration) return "superseded";

  if (page === "settings-dictionary" && wasSubpageAlreadyMounted && !dictEditorDirty) {
    void loadDictionarySettingsContent();
  } else if (page === "settings-background" && wasSubpageAlreadyMounted && !bgEditorDirty) {
    void loadBackgroundSettingsContent();
  }

  if (page === "settings-cli") {
    mountCliToolsSettings();
  } else {
    unmountCliToolsSettings();
  }

  if (page === "settings-llm-api") {
    if (!isMacOsPlatform) {
      mountLlmApiSettings();
    }
  } else {
    unmountLlmApiSettings();
  }

  if (page === "settings-docker") {
    invalidateLocalAsrStatusCache();
    void loadDockerPageStatuses();
  } else if (page === "transcribe" && wasWorkspaceAlreadyMounted) {
    if (shouldRefreshTranscribeLocalEngines()) {
      await refreshTranscribeLocalEnginesIfActive(navId);
    }
    await refreshTranscribeGoogleSttSelectors();
    const corrProvider =
      (document.getElementById("correctionProviderSelect") as HTMLSelectElement | null)?.value || "ollama";
    if (
      corrProvider === "ollama" &&
      cachedOllamaModels === null &&
      ollamaDashboardFetchInFlightGen !== ollamaDashboardFetchGeneration
    ) {
      void fetchCorrectionModelsForSelect(savedCorrectionModel, true);
    }
  }

  updateHeaderActiveNav(page);

  const workspaces: WorkspacePage[] = ["transcribe", "editor", "settings"];
  for (const ws of workspaces) {
    const wsEl = document.getElementById(`page-${ws}`);
    if (wsEl) {
      if (ws === activeWorkspace) {
        wsEl.classList.remove("hidden");
      } else {
        wsEl.classList.add("hidden");
      }
    }
  }

  if (activeWorkspace === "settings" && subpageInfo) {
    const allSubpages = [
      "subpage-settings-general",
      "subpage-settings-dictionary",
      "subpage-settings-background",
      "subpage-settings",
      "subpage-settings-llm-api",
      "subpage-settings-ollama",
      "subpage-settings-docker",
      "subpage-settings-cli",
    ];
    for (const subId of allSubpages) {
      const subEl = document.getElementById(subId);
      if (subEl) {
        if (subId === subpageInfo.elementId) {
          subEl.classList.remove("hidden");
        } else {
          subEl.classList.add("hidden");
        }
      }
    }
  }

  if (page === "transcribe") {
    syncMultiAsrUiFromState();
  }

  applyMacOsLocalOnlyGuards();

  return "completed";
}

function bindSettingsSidebarNav() {
  if (sidebarDelegationBound) return;
  sidebarDelegationBound = true;
  document.addEventListener("click", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>("[data-settings-page]");
    if (!target) return;
    e.preventDefault();
    const settingsPage = target.dataset.settingsPage as SettingsPageId | undefined;
    if (settingsPage) {
      void navigateTo(settingsPageToRoute(settingsPage));
    }
  });
}

// ---- Window Lifecycle & Close Guard ----

let forceClosing = false;
let resizeListenerInitialized = false;
let closeGuardInitialized = false;
let beforeUnloadInitialized = false;
let unlistenResize: (() => void) | undefined;
let unlistenCloseRequest: (() => void) | undefined;

const handleBeforeUnload = (e: BeforeUnloadEvent) => {
  if (!forceClosing && isEditorDirty()) {
    e.preventDefault();
    e.returnValue = "";
  }
};

export function setTauriWindowForTest(win: any): void {
  tauriWindow = win;
}

export function resetWindowCloseGuardForTest(): void {
  forceClosing = false;
  resizeListenerInitialized = false;
  closeGuardInitialized = false;
  if (beforeUnloadInitialized) {
    window.removeEventListener("beforeunload", handleBeforeUnload);
    beforeUnloadInitialized = false;
  }
  unlistenResize?.();
  unlistenCloseRequest?.();
  unlistenResize = undefined;
  unlistenCloseRequest = undefined;
}

export function isForceClosingForTest(): boolean {
  return forceClosing;
}

export async function requestAppClose(): Promise<void> {
  if (forceClosing || !tauriWindow) return;

  if (isEditorDirty()) {
    const confirmed = await confirmDiscardChanges();
    if (!confirmed) return;
  }

  forceClosing = true;
  try {
    await tauriWindow.destroy();
  } catch (err) {
    forceClosing = false;
    console.error("destroy failed:", err);
  }
}

export async function setupWindowCloseGuard(): Promise<void> {
  if (!tauriWindow) return;

  if (!resizeListenerInitialized) {
    try {
      unlistenResize = await tauriWindow.onResized(() => updateMaximizeIcon());
      resizeListenerInitialized = true;
    } catch (err) {
      console.error("Failed to listen onResized:", err);
    }
  }

  if (!closeGuardInitialized) {
    try {
      unlistenCloseRequest = await tauriWindow.onCloseRequested(async (event: any) => {
        if (forceClosing) return;
        if (isEditorDirty()) {
          event.preventDefault();
          const confirmed = await confirmDiscardChanges();
          if (confirmed) {
            forceClosing = true;
            try {
              await tauriWindow.destroy();
            } catch (err) {
              forceClosing = false;
              console.error("destroy failed:", err);
            }
          }
        } else {
          forceClosing = true;
        }
      });
      closeGuardInitialized = true;
    } catch (err) {
      console.error("Failed to listen onCloseRequested:", err);
    }
  }

  if (!beforeUnloadInitialized) {
    window.addEventListener("beforeunload", handleBeforeUnload);
    beforeUnloadInitialized = true;
  }
}

async function updateMaximizeIcon() {
  if (!tauriWindow) return;
  const maximizeBtn = document.getElementById("maximizeBtn");
  const maximizeIcon = document.getElementById("maximizeIcon");
  if (!maximizeBtn || !maximizeIcon) return;
  try {
    const isMaximized = await tauriWindow.isMaximized();
    maximizeIcon.textContent = isMaximized ? "filter_none" : "crop_square";
    maximizeBtn.title = isMaximized ? "元のサイズに戻す" : "最大化";
  } catch (e) {
    console.error("Failed to update maximize icon:", e);
  }
}

// ---- Window Controls Binding (per header render) ----

function bindWindowControls() {
  if (!tauriWindow) return; // browser preview mode

  const minimizeBtn = document.getElementById("minimizeBtn");
  const maximizeBtn = document.getElementById("maximizeBtn");
  const closeBtn = document.getElementById("closeBtn");
  const headerDragArea = document.getElementById("headerDragArea");

  void updateMaximizeIcon();

  minimizeBtn?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    try { await tauriWindow.minimize(); } catch (err) { console.error("minimize failed:", err); }
  });

  maximizeBtn?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await tauriWindow.toggleMaximize();
      await updateMaximizeIcon();
    } catch (err) { console.error("toggleMaximize failed:", err); }
  });

  closeBtn?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    await requestAppClose();
  });

  headerDragArea?.addEventListener("mousedown", async (event: MouseEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    try {
      if (event.detail === 2) {
        await tauriWindow.toggleMaximize();
        await updateMaximizeIcon();
      } else {
        await tauriWindow.startDragging();
      }
    } catch (error) {
      console.error("Failed to start window dragging:", error);
    }
  });
}

// ---- Navigation ----

function bindNavigation() {
  if (!appUpdaterListenersBound) {
    appUpdaterListenersBound = true;
    const appRoot = document.getElementById("app");
    appRoot?.addEventListener("click", (e) => {
      appUpdater.handleClick(e.target as HTMLElement | null, appRoot);
    });
    window.addEventListener("beforeunload", () => {
      void appUpdater.dispose();
    });
    window.addEventListener("pagehide", () => {
      void appUpdater.dispose();
    });
  }

  document.querySelectorAll<HTMLElement>("[data-page]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      const target = link.dataset.page as PageName;
      if (target && target !== currentPage) {
        navigateTo(target);
      }
    });
  });
}

// ---- Accordion ----

function bindAccordions(container: ParentNode = document) {
  container.querySelectorAll<HTMLElement>(".accordion-header").forEach((header) => {
    header.addEventListener("click", () => {
      const item = header.closest(".accordion-item");
      if (!item) return;
      const detail = item.querySelector<HTMLElement>(".accordion-detail");
      const chevron = header.querySelector<HTMLElement>(".accordion-chevron");
      if (!detail || !chevron) return;

      const isOpen = detail.style.display !== "none";
      if (isOpen) {
        detail.style.display = "none";
        chevron.classList.remove("rotate-90");
        header.classList.remove("accordion-header-expanded");
        header.classList.add("accordion-header-collapsed");
        header.setAttribute("aria-expanded", "false");
      } else {
        detail.style.display = "";
        chevron.classList.add("rotate-90");
        header.classList.remove("accordion-header-collapsed");
        header.classList.add("accordion-header-expanded");
        header.setAttribute("aria-expanded", "true");
      }
    });
  });
}

// ---- Transcription Pipeline ----

type SavedOutputFile = {
  format: string;
  path: string;
  fileName: string;
};

type TranscriptionResult = {
  txtContent: string;
  vttContent: string | null;
  engine: string;
  language: string;
  savedFiles: SavedOutputFile[];
  skippedFormats?: string[];
  document?: TranscriptDocument | null;
};

type TranscriptionProgress = {
  jobId: string;
  stage: string;
  message: string;
  logLine?: string;
};

let selectedFilePath: string | null = null;
let activeJobId: string | null = null;
let cancelRequested = false;
let isCommittingOutputs = false;
let unlistenTranscriptionProgress: (() => void) | null = null;
let unlistenFileDragDrop: (() => void) | null = null;

async function chooseAudioFile(): Promise<void> {
  const file = await openTauriDialog({
    multiple: false,
    filters: [{ name: "Audio", extensions: ["mp3", "wav", "mp4", "m4a", "flac"] }],
  });
  if (file) {
    selectedFilePath = file;
    updateFileDisplay(file);
    void handleAudioFileSelection(file);
  }
}

function updateFileDisplay(filePath: string): void {
  const dropZone = document.getElementById("dropZone");
  if (!dropZone) return;
  const name = filePath.split(/[\\/]/).pop() ?? filePath;
  const textEl = dropZone.querySelector(".drop-zone-text");
  if (textEl) {
    textEl.textContent = name;
  }
  const hintEl = dropZone.querySelector(".drop-zone-hint");
  if (hintEl) {
    hintEl.textContent = filePath;
  }
  updateOutputFileNameDisplay();
}

const ALLOWED_AUDIO_EXTENSIONS = new Set(["mp3", "wav", "mp4", "m4a", "flac"]);

function bindFileSelection(): void {
  const dropZone = document.getElementById("dropZone");
  const selectFileBtn = document.getElementById("selectFileBtn");
  selectFileBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    void chooseAudioFile();
  });
  dropZone?.addEventListener("click", () => {
    void chooseAudioFile();
  });

  void bindTauriFileDragDrop();
}

async function bindTauriFileDragDrop(): Promise<void> {
  try {
    unlistenFileDragDrop?.();
    unlistenFileDragDrop = null;

    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    const webview = getCurrentWebview();

    unlistenFileDragDrop = await webview.onDragDropEvent((event) => {
      const dz = document.getElementById("dropZone");
      if (!dz) return;

      if (event.payload.type === "leave") {
        dz.classList.remove("is-drag-over");
        return;
      }

      if (event.payload.type === "enter" || event.payload.type === "over") {
        dz.classList.add("is-drag-over");
        return;
      }

      if (event.payload.type !== "drop") return;

      dz.classList.remove("is-drag-over");

      const paths = event.payload.paths;
      if (!paths || paths.length === 0) return;

      const filePath = paths[0];
      const ext = filePath.split(".").pop()?.toLowerCase() ?? "";

      if (!ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
        void showAppDialog({
          title: "対応していないファイル形式",
          message: "対応フォーマット: MP3, WAV, MP4, M4A, FLAC",
          type: "error",
        });
        return;
      }

      selectedFilePath = filePath;
      updateFileDisplay(filePath);
      void handleAudioFileSelection(filePath);
    });

  } catch (error) {
    console.error("[drag-drop] listener registration failed", error);
  }
}

function showProgressSection(stage: string): void {
  const section = document.getElementById("transcribeProgressSection");
  const stageEl = document.getElementById("progressStage");
  if (section) section.style.display = "";
  if (stageEl) stageEl.textContent = stage;
}

function hideProgressSection(): void {
  const section = document.getElementById("transcribeProgressSection");
  if (section) section.style.display = "none";
}

function showResultSection(): void {
  const section = document.getElementById("resultSection");
  if (section) section.style.display = "";
  const multiSection = document.getElementById("multiAsrResultSection");
  if (multiSection) multiSection.style.display = "none";
}

function hideResultSection(): void {
  const section = document.getElementById("resultSection");
  if (section) section.style.display = "none";
}

async function bindTranscribeProgress(): Promise<void> {
  try {
    unlistenTranscriptionProgress?.();
    const { listen } = await import("@tauri-apps/api/event");
    unlistenTranscriptionProgress = await listen<TranscriptionProgress>(
      "local-asr-transcription-progress",
      (event) => {
        const { jobId, stage, message } = event.payload;
        if (jobId !== activeJobId) return;
        const stageEl = document.getElementById("progressStage");
        if (stageEl) {
          if (stage === "completed") {
            stageEl.textContent = "完了";
          } else if (message) {
            stageEl.textContent = message;
          }
        }
      },
    );
  } catch (error) {
    // browser preview / test environment
  }
}

function setTranscriptionRunning(running: boolean): void {
  const startBtn = document.getElementById("startBtn") as HTMLButtonElement | null;
  const cancelBtn = document.getElementById("cancelBtn") as HTMLButtonElement | null;
  if (!startBtn || !cancelBtn) return;

  startBtn.disabled = running;
  startBtn.innerHTML = running
    ? `<span class="material-symbols-outlined transcription-hourglass">hourglass_top</span>
       <span class="btn-primary-text">文字起こし中...</span>`
    : `<span class="material-symbols-outlined">play_circle</span>
       <span class="btn-primary-text">文字起こしを開始</span>`;

  cancelBtn.style.display = running ? "inline-flex" : "none";
  cancelBtn.disabled = false;
  const cancelLabel = cancelBtn.querySelector("span:last-child");
  if (cancelLabel) cancelLabel.textContent = "中止";
}

export const buildGoogleSttFormattedOutputs = buildFormattedTranscriptOutputs;

async function runSingleGoogleSttTranscription(params: {
  jobId: string;
  audioPath: string;
  language: string;
  outputPath: string;
  outputFormats: string[];
  outputFileName?: string;
  allowOverwrite?: boolean;
  isCancelled?: () => boolean;
}): Promise<TranscriptionResult> {
  const { jobId, audioPath, language, outputPath, outputFormats, outputFileName, allowOverwrite, isCancelled } = params;
  const assertNotCancelled = () => {
    if (isCancelled?.()) {
      throw new Error("Transcription cancelled");
    }
  };

  assertNotCancelled();
  const authStatus = await invokeTauri<GoogleAuthStatus>("google_auth_get_status");
  assertNotCancelled();
  if (authStatus.state !== "connected") {
    throw new Error("Googleアカウントにログインしてください");
  }
  const projectId = authStatus.projectId?.trim() ?? "";
  if (!projectId) {
    throw new Error("Google Cloud プロジェクトIDを設定してください");
  }
  const capturedMeta = {
    authGeneration: authStatus.authGeneration,
    sub: authStatus.sub,
    oauthClientIdFingerprint: authStatus.oauthClientIdFingerprint,
  };

  const resolvedOutputDir = await invokeTauri<string>("resolve_output_directory", {
    outputPath,
  });
  assertNotCancelled();

  const settings = await invokeTauri<SavedAppSettings>("load_api_settings");
  assertNotCancelled();
  const googleProvider = settings?.providers?.google_stt;
  const options = googleProvider?.options ?? {};
  const location = options.location?.trim() || "us-central1";
  const recognizerId = options.recognizer_id?.trim() || "_";
  const model = googleProvider?.default_model?.trim() || "chirp_2";
  const langCode = language.toLowerCase().startsWith("en")
    ? "en-US"
    : language.toLowerCase().startsWith("zh")
      ? "cmn-Hans-CN"
      : "ja-JP";

  showProgressSection("Google Speech-to-Text で認識中...");
  const result = await invokeTauri<{
    transcript?: string;
    rawResponse?: GoogleSttRawResponse;
    raw_response?: GoogleSttRawResponse;
    authGeneration?: number;
    sub?: string;
    oauthClientIdFingerprint?: string;
  }>("google_stt_recognize", {
    input: {
      projectId,
      location,
      recognizerId,
      languageCode: langCode,
      model,
      audioPath,
    },
  });
  assertNotCancelled();

  // Verify auth generation/sub/fingerprint did not change while recognition was in flight (fail closed on status error)
  const latestAuthStatus = await invokeTauri<GoogleAuthStatus>("google_auth_get_status")
    .then((s) => updateCurrentGoogleAuthStatusIfNewer(s));
  assertNotCancelled();
  if (
    !isGoogleAuthResponseCurrent(latestAuthStatus, {
      authGeneration: result.authGeneration ?? capturedMeta.authGeneration,
      sub: result.sub ?? capturedMeta.sub,
      oauthClientIdFingerprint:
        result.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
    })
  ) {
    throw new Error("認証状態が変更されたため、古いGoogle STT認識結果を破棄しました。");
  }

  const mediaFileName = audioPath.split(/[\\/]/).pop() || audioPath;
  const transcript = result.transcript ?? "";
  const rawResponse = result.rawResponse ?? result.raw_response;
  let doc: TranscriptDocument;

  if (rawResponse !== undefined) {
    const converted = convertGoogleRawResponseToTranscriptDocument({
      rawResponse,
      mediaPath: audioPath,
      mediaFileName,
      language,
      sourceRunId: jobId,
      expectedDurationSec: getSelectedAudioDurationSec() ?? undefined,
      transcriptFallback: transcript,
    });
    if (converted.ok) {
      doc = converted.document;
    } else if (
      transcript.trim() ||
      converted.documentWithoutTiming.transcriptTextWithoutTiming?.trim()
    ) {
      doc = converted.documentWithoutTiming;
    } else {
      throw new Error(
        converted.reason || "Google Speech-to-Text から有効な文字起こし結果が返されませんでした",
      );
    }
  } else if (transcript.trim()) {
    const nowIso = new Date().toISOString();
    doc = {
      schemaVersion: 1,
      mediaPath: audioPath,
      mediaFileName,
      createdAt: nowIso,
      updatedAt: nowIso,
      language,
      sourceEngine: "cloud:google_stt",
      sourceRunId: jobId,
      segments: [],
      transcriptTextWithoutTiming: transcript,
    };
  } else {
    throw new Error("Google Speech-to-Text から有効な文字起こし結果が返されませんでした");
  }

  const txtContent =
    doc.segments.length > 0
      ? doc.segments.map((s) => s.text).join("\n")
      : doc.transcriptTextWithoutTiming || transcript;

  const formatted = buildGoogleSttFormattedOutputs(doc, txtContent, outputFormats);
  if (formatted.files.length === 0 && formatted.skippedFormats.length > 0) {
    throw new Error(
      `タイムスタンプ情報が含まれていないため、選択された形式（${formatted.skippedFormats
        .map((f) => f.toUpperCase())
        .join(" / ")}）を出力できませんでした。テキストやJSON等の形式を選択してください。`,
    );
  }

  const savedFiles: SavedOutputFile[] = [];
  const stagedFiles: Array<{
    tempPath: string;
    finalPath: string;
    format: string;
    fileName: string;
  }> = [];
  const sep = resolvedOutputDir.includes("\\") ? "\\" : "/";
  const baseDir = resolvedOutputDir.replace(/[\\/]+$/, "");
  const baseName = outputFileName?.trim() || mediaFileName.replace(/\.[^.]+$/, "") || "transcript";

  const cleanupStagedFiles = async () => {
    for (const s of stagedFiles) {
      try {
        await invokeTauri("remove_output_file", { path: s.tempPath });
      } catch (cleanupErr) {
        console.warn("remove_output_file cleanup error:", cleanupErr);
      }
    }
  };

  try {
    for (const out of formatted.files) {
      assertNotCancelled();
      const fileName = `${baseName}.${out.ext}`;
      const fullPath = `${baseDir}${sep}${fileName}`;
      const tempPath = `${fullPath}.tmp-${jobId}`;
      stagedFiles.push({ tempPath, finalPath: fullPath, format: out.format, fileName });
      await invokeTauri("save_text_file", { path: tempPath, content: out.content });
      assertNotCancelled();
    }

    assertNotCancelled();
    const asrcFileName = `${baseName}.asrc.json`;
    const asrcPath = `${baseDir}${sep}${asrcFileName}`;
    const tempAsrcPath = `${asrcPath}.tmp-${jobId}`;
    stagedFiles.push({ tempPath: tempAsrcPath, finalPath: asrcPath, format: "asrc", fileName: asrcFileName });
    await invokeTauri("save_transcript_document", { path: tempAsrcPath, document: doc });
    assertNotCancelled();

    // Commit phase: lock out cancellation, indicate committing in UI, and complete atomically
    isCommittingOutputs = true;
    showProgressSection("出力ファイルを確定中...");
    const cancelBtnEl = document.getElementById("cancelBtn") as HTMLButtonElement | null;
    if (cancelBtnEl) {
      cancelBtnEl.disabled = true;
      const cancelLabel = cancelBtnEl.querySelector("span:last-child");
      if (cancelLabel) cancelLabel.textContent = "確定中...";
    }
    try {
      await invokeTauri("commit_staged_output_files", {
        files: stagedFiles.map(({ tempPath, finalPath }) => ({ tempPath, finalPath })),
        ...(allowOverwrite !== undefined ? { allowOverwrite } : {}),
      });
    } finally {
      isCommittingOutputs = false;
    }
    for (const s of stagedFiles) {
      savedFiles.push({ format: s.format, fileName: s.fileName, path: s.finalPath });
    }
  } catch (err) {
    await cleanupStagedFiles();
    throw err;
  }

  return {
    txtContent,
    vttContent: formatted.vttContent,
    engine: "google_stt",
    language,
    savedFiles,
    skippedFormats: formatted.skippedFormats,
    document: doc,
  };
}

function bindStartButton(): void {
  const startBtn = document.getElementById("startBtn");
  const cancelBtn = document.getElementById("cancelBtn") as HTMLButtonElement | null;

  startBtn?.addEventListener("click", async () => {
    if (!selectedFilePath) {
      const { showAppDialog } = await import("./status");
      showAppDialog({ title: "エラー", message: "音声ファイルを選択してください", type: "error" });
      return;
    }

    const { asrExecutionMode, executionMode, engineOrder, anchorEngineId, anchorError, hasDuplicate, hasTwoEngines } =
      getSelectedMultiAsrOptions();
    if (asrExecutionMode === "compare") {
      if (hasDuplicate || !hasTwoEngines) {
        syncDualAsrOptionAvailability();
        const { showAppDialog } = await import("./status");
        showAppDialog({
          title: "エラー",
          message: hasDuplicate
            ? "第1と第2に同一エンジンは設定できません。別のエンジンを選択してください。"
            : "選択した方式で実行できるエンジンが2つ必要です。API設定を確認してください。",
          type: "error",
        });
        return;
      }
      if (anchorError) {
        syncDualAsrAnchorUi();
        const { showAppDialog } = await import("./status");
        showAppDialog({
          title: "エラー",
          message: anchorError,
          type: "error",
        });
        return;
      }
      multiAsrCancelRequested = false;
      await startMultiAsrFromUi({
        targetFilePath: selectedFilePath ?? undefined,
        duration: getSelectedAudioDurationSec(),
        executionMode,
        engineOrder,
        anchorEngineId,
        language: (document.getElementById("langSelect") as HTMLSelectElement | null)?.value || "ja",
        invokeFn: invokeTauri,
        showDialogFn: async (dialog) => {
          const { showAppDialog } = await import("./status");
          await showAppDialog(dialog);
        },
        onJobIdChange: (jobId, engineId) => {
          activeMultiAsrJobId = engineId?.startsWith("local:") ? jobId : null;
        },
        isCancelled: () => multiAsrCancelRequested,
      });
      return;
    }

    const outputPath =
      (document.getElementById("outputPathInput") as HTMLInputElement | null)
        ?.value.trim() ?? "";
    const outputFormats = getSelectedOutputFormats("");

    if (outputFormats.length === 0) {
      const { showAppDialog } = await import("./status");
      showAppDialog({ title: "エラー", message: "出力を1形式以上選択してください", type: "error" });
      return;
    }

    const selectedMode =
      (document.getElementById("asrModeSelect") as HTMLSelectElement | null)?.value || "local";
    const selectedEngine =
      (document.getElementById("engineSelect") as HTMLSelectElement | null)?.value || "";
    const selectedLanguage =
      (document.getElementById("langSelect") as HTMLSelectElement | null)?.value || "ja";
    const isGoogleStt = selectedMode === "cloud" && selectedEngine === "google_stt";
    const mediaFileName = selectedFilePath.split(/[\\/]/).pop() ?? selectedFilePath;

    const resolvedNameResult = buildCurrentOutputBaseNameResult(mediaFileName);
    if (!resolvedNameResult.ok) {
      showAppDialog({
        title: "エラー",
        message: resolvedNameResult.error,
        type: "error",
      });
      return;
    }
    const resolvedOutputFileName = resolvedNameResult.value;

    let allowOverwrite: boolean | undefined;
    try {
      const resolvedDir = await invokeTauri<string>("resolve_output_directory", { outputPath });
      if (typeof resolvedDir === "string" && resolvedDir.length > 0) {
        const expectedNames = buildExpectedOutputFileNames(
          resolvedOutputFileName,
          outputFormats,
          isGoogleStt,
        );
        const existingFiles = await invokeTauri<string[]>("check_existing_output_files", {
          outputDir: resolvedDir,
          fileNames: expectedNames,
        });
        if (Array.isArray(existingFiles)) {
          if (existingFiles.length > 0) {
            const confirmed = await showAppConfirm({
              title: "ファイルの上書き確認",
              message:
                "保存先に同名のファイルが既に存在します。上書きして文字起こしを開始しますか？\n\n" +
                existingFiles.join("\n"),
              confirmText: "上書きして開始",
              cancelText: "キャンセル",
              variant: "danger",
            });
            if (!confirmed) {
              return;
            }
            allowOverwrite = true;
          } else {
            allowOverwrite = false;
          }
        }
      }
    } catch (preflightErr) {
      showAppDialog({
        title: "エラー",
        message: String(preflightErr),
        type: "error",
      });
      return;
    }

    const jobId = crypto.randomUUID();
    if (!acquireExecutionLock("single", jobId)) {
      return;
    }

    activeJobId = jobId;
    asrGeneration++;
    const generationAtStart = asrGeneration;
    activeAutoCorrectionRunId = null;
    activeAutoCorrectionGeneration = asrGeneration;
    cancelRequested = false;
    setTranscriptionRunning(true);
    showProgressSection("準備中...");
    hideResultSection();
    lastSavedOutputContext = null;
    const multiSection = document.getElementById("multiAsrResultSection");
    if (multiSection) multiSection.style.display = "none";
    appendAppLog("info", "ASR", "文字起こしを開始", {
      engine: selectedEngine,
      mode: selectedMode,
      language: selectedLanguage,
    });

    try {
      const result =
        isGoogleStt
          ? await runSingleGoogleSttTranscription({
              jobId,
              audioPath: selectedFilePath,
              language: selectedLanguage,
              outputPath,
              outputFormats,
              outputFileName: resolvedOutputFileName,
              allowOverwrite,
              isCancelled: () => cancelRequested || generationAtStart !== asrGeneration,
            })
          : await invokeTauri<TranscriptionResult>("local_asr_transcribe", {
              jobId,
              audioPath: selectedFilePath,
              outputPath,
              outputFormats,
              outputFileName: resolvedOutputFileName,
              ...(allowOverwrite !== undefined ? { allowOverwrite } : {}),
            });
      if (!cancelRequested) {
        appendAppLog("info", "ASR", "文字起こしが完了しました", {
          engine: selectedEngine,
          segments: result.document?.segments.length ?? 0,
        });
        displayTranscriptionResult(result);
        if (result.document) {
          const doc = result.document;
          const generationAtCompletion = asrGeneration;
          void invokeTauri<SavedAppSettings>("load_api_settings")
            .then((settings) => {
              if (generationAtCompletion !== asrGeneration || lastTranscriptionDocument !== doc) {
                return;
              }
              if (settings?.correction_enabled && !cancelRequested) {
                void runAsrAutoCorrection(jobId, doc, generationAtCompletion);
              }
            })
            .catch((e) => {
              console.warn("load_api_settings error for auto-correction:", e);
            });
        }
      }
    } catch (error) {
      if (!cancelRequested) {
        appendAppLog("error", "ASR", "文字起こしに失敗しました", error);
        const rawErr = String(error);
        const conflictMarker = "OUTPUT_FILE_CONFLICT:";
        const conflictIdx = rawErr.indexOf(conflictMarker);
        const message =
          conflictIdx >= 0
            ? `処理中に同名のファイルが作成されたため、既存ファイルを保護して保存を中止しました:\n${rawErr.slice(conflictIdx + conflictMarker.length).trim()}`
            : formatGoogleSttErrorMessage(error);
        showAppDialog({
          title: "文字起こしエラー",
          message,
          type: "error",
        });
      }
    } finally {
      isCommittingOutputs = false;
      releaseExecutionLock(jobId);
      setTranscriptionRunning(false);
      hideProgressSection();
      if (cancelRequested) {
        const stageEl = document.getElementById("progressStage");
        if (stageEl) stageEl.textContent = "中止済み";
        hideProgressSection();
      }
      if (activeJobId === jobId) {
        activeJobId = null;
      }
    }
  });

  cancelBtn?.addEventListener("click", async () => {
    if (!activeJobId || isCommittingOutputs) return;
    cancelRequested = true;
    cancelBtn.disabled = true;
    const cancelLabel = cancelBtn.querySelector("span:last-child");
    if (cancelLabel) cancelLabel.textContent = "中止中...";
    try {
      await invokeTauri("cancel_transcription", { jobId: activeJobId });
    } catch (e) {
      console.error("cancel_transcription error:", e);
    }
  });
}

let activeMultiAsrJobId: string | null = null;
let activeMultiAsrRunId: string | null = null;
let multiAsrCancelRequested = false;

export function getActiveMultiAsrRunIdForTest(): string | null {
  return activeMultiAsrRunId;
}

export function getActiveMultiAsrJobIdForTest(): string | null {
  return activeMultiAsrJobId;
}

let dualAsrOptionsGeneration = 0;

export function setSelectedAudioFileForTest(path: string | null): void {
  selectedFilePath = path;
  updateOutputFileNameDisplay();
}

export function resetMultiAsrMainStateForTest(): void {
  activeMultiAsrJobId = null;
  activeMultiAsrRunId = null;
  multiAsrCancelRequested = false;
  isCommittingOutputs = false;
  dualAsrOptionsGeneration = 0;
  cloudEnginesPopulateGeneration = 0;
  currentGoogleAuthStatus = null;
  clearPendingSpeechApiEnableContext();
  attemptedOnboardingSessionIds.clear();
  activeOnboardingRunSeq = 0;
  selectedFilePath = null;
}

async function populateDualAsrEngineOptions(
  preferredOrder?: string[],
  legacySourceMode: "local" | "cloud" = "local",
): Promise<void> {
  const generation = ++dualAsrOptionsGeneration;
  const firstSelect = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement | null;
  const secondSelect = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement | null;
  const firstSource = document.getElementById("multiAsrFirstSourceModeSelect") as HTMLSelectElement | null;
  const secondSource = document.getElementById("multiAsrSecondSourceModeSelect") as HTMLSelectElement | null;
  if (!firstSelect || !secondSelect || !firstSource || !secondSource) return;
  const previous = preferredOrder?.length ? preferredOrder : [
    `${firstSource.value}:${firstSelect.value}`,
    `${secondSource.value}:${secondSelect.value}`,
  ];
  const parseChoice = (value: string): { source: "local" | "cloud"; id: string } => {
    const idx = value.indexOf(":");
    if (idx > 0) {
      const source = value.slice(0, idx);
      if ((source === "local" || source === "cloud") && value.slice(idx + 1)) {
        return { source, id: value.slice(idx + 1) };
      }
    }
    const isApi = value === "google_stt" || value === "xiaomi_mimo_asr";
    return { source: isApi || legacySourceMode === "cloud" ? "cloud" : "local", id: value };
  };
  const decoded = previous.map((value) => parseChoice(value ?? ""));
  firstSource.value = decoded[0]?.source ?? "local";
  secondSource.value = decoded[1]?.source ?? "local";

  let configuredApis: Array<{ engineId: string; displayName: string }> = [];
  if (firstSource.value === "cloud" || secondSource.value === "cloud") {
    try {
      configuredApis = (await loadConfiguredAsrProviders())
        .filter((provider) => provider.id === "google_stt" || provider.id === "xiaomi_mimo_asr")
        .map((provider) => ({ engineId: provider.id, displayName: provider.displayName }));
    } catch (error) {
      console.error("Unable to load configured cloud ASR providers:", error);
    }
  }
  if (generation !== dualAsrOptionsGeneration) return;

  const optionsFor = (source: "local" | "cloud") => source === "local"
    ? MULTI_ASR_ENGINE_CATALOG.map(({ engineId, displayName }) => ({ engineId, displayName }))
    : configuredApis;
  const setOptions = (select: HTMLSelectElement, source: "local" | "cloud", preferred: string, fallback: string) => {
    const engines = optionsFor(source);
    select.innerHTML = engines.length
      ? engines.map((engine) => `<option value="${escapeHtml(engine.engineId)}">${escapeHtml(engine.displayName)}</option>`).join("")
      : `<option value="" disabled>設定済みで実行可能なASR APIがありません</option>`;
    const available = new Set(engines.map((engine) => engine.engineId));
    select.value = available.has(preferred) ? preferred : available.has(fallback) ? fallback : engines[0]?.engineId ?? "";
    return engines;
  };
  const firstEngines = setOptions(firstSelect, firstSource.value as "local" | "cloud", decoded[0]?.id ?? "", firstSource.value === "local" ? "kotoba-whisper" : "google_stt");
  const secondEngines = setOptions(secondSelect, secondSource.value as "local" | "cloud", decoded[1]?.id ?? "", secondSource.value === "local" ? "reazonspeech" : "xiaomi_mimo_asr");
  if (secondEngines.length === 0) {
    secondSelect.insertAdjacentHTML("beforeend", '<option value="" disabled>この方式の実行可能なASRを設定してください</option>');
    secondSelect.value = "";
  }
  if (firstEngines.length === 0) firstSelect.value = "";

  syncDualAsrOptionAvailability();
}

function syncDualAsrOptionAvailability(): boolean {
  const firstSelect = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement | null;
  const secondSelect = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement | null;
  const warningEl = document.getElementById("dualAsrDuplicateWarning") as HTMLElement | null;
  if (!firstSelect || !secondSelect) {
    return false;
  }

  const firstVal = firstSelect.value;
  const secondVal = secondSelect.value;
  const hasDuplicate = Boolean(firstVal && secondVal && firstVal === secondVal);

  for (const opt of Array.from(firstSelect.options)) {
    const isTakenBySecond = opt.value === secondVal && opt.value !== firstVal;
    opt.disabled = !opt.value || isTakenBySecond;
    opt.title = isTakenBySecond ? "第2エンジンで選択中のため選択できません" : "";
  }
  for (const opt of Array.from(secondSelect.options)) {
    const isTakenByFirst = opt.value === firstVal && opt.value !== secondVal;
    opt.disabled = !opt.value || isTakenByFirst;
    opt.title = isTakenByFirst ? "第1エンジンで選択中のため選択できません" : "";
  }

  if (warningEl) {
    warningEl.style.display = hasDuplicate ? "" : "none";
  }
  return hasDuplicate;
}

function syncAsrExecutionModeVisibility(): void {
  const execModeSelect = document.getElementById("asrExecutionModeSelect") as HTMLSelectElement | null;
  const singleRow = document.getElementById("singleAsrEngineRow") as HTMLElement | null;
  const dualRow = document.getElementById("dualAsrEngineRow") as HTMLElement | null;
  const isCompare = execModeSelect?.value === "compare";
  if (singleRow) singleRow.style.display = isCompare ? "none" : "";
  if (dualRow) dualRow.style.display = isCompare ? "" : "none";
  syncDualAsrOptionAvailability();
}

let lastValidAnchorValue = "1";

export function validateDualAsrAnchorSelection(
  engineOrder: string[],
  anchorIndex: 1 | 2,
): string | null {
  const anchorEngine = anchorIndex === 2 ? engineOrder[1] : engineOrder[0];
  const hasGoogle = engineOrder.includes("cloud:google_stt");
  if (hasGoogle && anchorEngine !== "cloud:google_stt") {
    return "Google Speech-to-Textを比較に含める場合は、Googleをタイムスタンプ基準に選択してください。";
  }
  if (anchorEngine === "cloud:xiaomi_mimo_asr") {
    return "Xiaomi MiMo Speech Recognitionはタイムスタンプを返さないため、基準エンジンに選択できません。";
  }
  return null;
}

function syncDualAsrAnchorUi(overrideMessage?: string | null): string | null {
  const anchorSelect = document.getElementById("multiAsrAnchorSelect") as HTMLSelectElement | null;
  const warningEl = document.getElementById("dualAsrAnchorWarning") as HTMLElement | null;
  const { engineOrder, anchorIndex, anchorError } = getSelectedMultiAsrOptions();

  if (anchorSelect) {
    const opt1 = anchorSelect.querySelector<HTMLOptionElement>('option[value="1"]');
    const opt2 = anchorSelect.querySelector<HTMLOptionElement>('option[value="2"]');
    const e1IsXiaomi = engineOrder[0] === "cloud:xiaomi_mimo_asr";
    const e2IsXiaomi = engineOrder[1] === "cloud:xiaomi_mimo_asr";
    if (opt1) {
      opt1.disabled = e1IsXiaomi && anchorIndex !== 1;
    }
    if (opt2) {
      opt2.disabled = e2IsXiaomi && anchorIndex !== 2;
    }
  }

  const displayMessage = overrideMessage ?? anchorError;
  if (warningEl) {
    warningEl.textContent = displayMessage ?? "";
    warningEl.style.display = displayMessage ? "" : "none";
  }
  if (!anchorError && anchorSelect) {
    lastValidAnchorValue = anchorSelect.value;
  }
  return anchorError;
}

function getSelectedMultiAsrOptions(): {
  asrExecutionMode: "single" | "compare";
  executionMode: MultiAsrExecutionMode;
  engineOrder: string[];
  anchorIndex: 1 | 2;
  anchorEngineId: string;
  anchorError: string | null;
  hasDuplicate: boolean;
  hasTwoEngines: boolean;
} {
  const execModeSelect = document.getElementById("asrExecutionModeSelect") as HTMLSelectElement | null;
  const firstSelect = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement | null;
  const secondSelect = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement | null;
  const firstSource = document.getElementById("multiAsrFirstSourceModeSelect") as HTMLSelectElement | null;
  const secondSource = document.getElementById("multiAsrSecondSourceModeSelect") as HTMLSelectElement | null;
  const anchorSelect = document.getElementById("multiAsrAnchorSelect") as HTMLSelectElement | null;
  const asrExecutionMode = execModeSelect?.value === "compare" ? "compare" : "single";
  const executionMode: MultiAsrExecutionMode = asrExecutionMode === "compare" ? "compare" : "synthesis";
  const first = firstSelect?.value || "";
  const second = secondSelect?.value || "";
  const source1 = firstSource?.value === "cloud" ? "cloud" : "local";
  const source2 = secondSource?.value === "cloud" ? "cloud" : "local";
  const engineOrder = [first ? `${source1}:${first}` : "", second ? `${source2}:${second}` : ""];
  const anchorIndex: 1 | 2 = anchorSelect?.value === "2" ? 2 : 1;
  const anchorEngineId = anchorIndex === 2 ? engineOrder[1] : engineOrder[0];
  const anchorError = validateDualAsrAnchorSelection(engineOrder, anchorIndex);
  return {
    asrExecutionMode,
    executionMode,
    engineOrder,
    anchorIndex,
    anchorEngineId,
    anchorError,
    hasDuplicate: Boolean(engineOrder[0] && engineOrder[1] && engineOrder[0] === engineOrder[1]),
    hasTwoEngines: Boolean(engineOrder[0] && engineOrder[1] && engineOrder[0] !== engineOrder[1]),
  };
}

let multiAsrSaveQueue: Promise<void> = Promise.resolve();
let multiAsrSaveGeneration = 0;

function saveMultiAsrSelection(): Promise<void> {
  const gen = ++multiAsrSaveGeneration;
  multiAsrSaveQueue = multiAsrSaveQueue
    .catch(() => {})
    .then(async () => {
      if (gen !== multiAsrSaveGeneration) {
        return;
      }
      const { asrExecutionMode, executionMode, engineOrder, anchorIndex, anchorError, hasDuplicate, hasTwoEngines } =
        getSelectedMultiAsrOptions();
      if (hasDuplicate || !hasTwoEngines || anchorError) {
        return;
      }
      try {
        await invokeTauri("save_multi_asr_settings", {
          executionMode: asrExecutionMode,
          mode: executionMode,
          sourceMode: "mixed",
          engines: engineOrder,
          anchorIndex,
        });
      } catch (error) {
        console.error("save_multi_asr_settings error:", error);
      }
    });
  return multiAsrSaveQueue;
}

function bindMultiAsrButtons(): void {
  const cancelMultiBtn = document.getElementById("cancelMultiAsrBtn") as HTMLButtonElement | null;
  const resultSection = document.getElementById("multiAsrResultSection");
  const execModeSelect = document.getElementById("asrExecutionModeSelect") as HTMLSelectElement | null;
  const firstSourceSelect = document.getElementById("multiAsrFirstSourceModeSelect") as HTMLSelectElement | null;
  const secondSourceSelect = document.getElementById("multiAsrSecondSourceModeSelect") as HTMLSelectElement | null;
  const firstSelect = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement | null;
  const secondSelect = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement | null;
  const anchorSelect = document.getElementById("multiAsrAnchorSelect") as HTMLSelectElement | null;

  execModeSelect?.addEventListener("change", () => {
    syncAsrExecutionModeVisibility();
    syncDualAsrAnchorUi();
    updateOutputFileNameDisplay();
    void saveMultiAsrSelection();
  });
  const onEngineSourceChange = () => {
    const current = getSelectedMultiAsrOptions();
    void populateDualAsrEngineOptions(current.engineOrder, "local")
      .then(() => {
        syncDualAsrAnchorUi();
        updateOutputFileNameDisplay();
        return saveMultiAsrSelection();
      });
  };
  firstSourceSelect?.addEventListener("change", onEngineSourceChange);
  secondSourceSelect?.addEventListener("change", onEngineSourceChange);
  firstSelect?.addEventListener("change", () => {
    const hasDuplicate = syncDualAsrOptionAvailability();
    syncDualAsrAnchorUi();
    updateOutputFileNameDisplay();
    if (!hasDuplicate) {
      void saveMultiAsrSelection();
    }
  });
  secondSelect?.addEventListener("change", () => {
    const hasDuplicate = syncDualAsrOptionAvailability();
    syncDualAsrAnchorUi();
    updateOutputFileNameDisplay();
    if (!hasDuplicate) {
      void saveMultiAsrSelection();
    }
  });
  anchorSelect?.addEventListener("change", () => {
    const { engineOrder, anchorIndex } = getSelectedMultiAsrOptions();
    const err = validateDualAsrAnchorSelection(engineOrder, anchorIndex);
    if (err) {
      anchorSelect.value = lastValidAnchorValue;
      syncDualAsrAnchorUi(err);
      return;
    }
    lastValidAnchorValue = anchorSelect.value;
    syncDualAsrAnchorUi(null);
    void saveMultiAsrSelection();
  });
  cancelMultiBtn?.addEventListener("click", async () => {
    multiAsrCancelRequested = true;
    cancelMultiBtn.disabled = true;
    const cancelLabel = cancelMultiBtn.querySelector("span:last-child");
    if (cancelLabel) cancelLabel.textContent = "中止中...";

    if (activeMultiAsrJobId) {
      try {
        await invokeTauri("cancel_transcription", { jobId: activeMultiAsrJobId });
      } catch (e) {
        console.error("cancel_transcription for Multi-ASR error:", e);
      }
    }
  });

  resultSection?.addEventListener("click", async (e) => {
    const retryCompareBtn = (e.target as HTMLElement).closest<HTMLElement>(
      "#btnRetryMultiAsrCompareCorrection"
    );
    if (retryCompareBtn) {
      multiAsrCancelRequested = false;
      activeMultiAsrJobId = null;
      void retryMultiAsrCompareCorrectionFromUi({
        invokeFn: invokeTauri,
        isCancelled: () => multiAsrCancelRequested,
      });
      return;
    }

    const copyTextBtn = (e.target as HTMLElement).closest<HTMLElement>("#btnCopyMultiAsrResultText");
    if (copyTextBtn) {
      const staging = getMultiAsrStaging();
      if (staging) {
        const text = getMultiAsrResultText(staging.result);
        try {
          await navigator.clipboard?.writeText(text);
        } catch (err) {
          console.error("Failed to copy Multi-ASR result text:", err);
        }
      }
      return;
    }

    const saveTextBtn = (e.target as HTMLElement).closest<HTMLElement>("#btnSaveMultiAsrResultText");
    if (saveTextBtn) {
      const staging = getMultiAsrStaging();
      if (staging) {
        const resObj = staging.result;
        const mediaName =
          ("session" in resObj ? resObj.session?.mediaFileName : undefined)
          || (selectedFilePath ? (selectedFilePath.split(/[\\/]/).pop() ?? selectedFilePath) : "");
        const baseRes = mediaName ? buildCurrentOutputBaseNameResult(mediaName) : null;
        await saveTranscriptTextWithDialog(
          getMultiAsrResultText(staging.result),
          baseRes?.ok ? baseRes.value : undefined,
        );
      }
      return;
    }

    const copyBtn = (e.target as HTMLElement).closest<HTMLElement>("#btnCopyMultiAsrCompareJson");
    if (copyBtn) {
      const staging = getMultiAsrStaging();
      if (staging && staging.result.status === "compare_ready") {
        const payload = buildCompareExportPayload(staging.result);
        try {
          await navigator.clipboard?.writeText(JSON.stringify(payload, null, 2));
        } catch (err) {
          console.error("Failed to copy compare JSON:", err);
        }
      }
      return;
    }

    const target = (e.target as HTMLElement).closest<HTMLElement>("#btnOpenMultiAsrInEditor");
    if (!target) return;
    const staging = getMultiAsrStaging();
    if (!staging) return;

    try {
      await executeEditorHandoff(
        staging,
        navigateTo,
        setEditorDocumentWithProposals,
        setEditorDocument,
        renderEditor
      );
      syncMultiAsrUiFromState();
    } catch (err) {
      console.error("Multi-ASR Editor handoff failed:", err);
    }
  });
}

export interface StagedCorrectionResult {
  asrRunId: string;
  document: TranscriptDocument;
  proposals: Map<string, CorrectionProposal[]>;
  correctionRunId: string;
}

let asrGeneration = 0;
let pendingCorrectionResult: StagedCorrectionResult | null = null;
let activeAutoCorrectionRunId: string | null = null;
let activeAutoCorrectionGeneration = 0;
let cachedOllamaModels: string[] | null = null;
let ollamaDashboardFetchGeneration = 0;
let ollamaDashboardFetchInFlightGen: number | null = null;
let lastTranscriptionDocument: TranscriptDocument | null = null;
let lastSavedOutputContext: { document: TranscriptDocument; files: SavedOutputFile[] } | null = null;

export function getAsrGenerationForTest(): number {
  return asrGeneration;
}

export function displayTranscriptionResultForTest(result: TranscriptionResult): void {
  displayTranscriptionResult(result);
}

export function setAsrGenerationForTest(gen: number): void {
  asrGeneration = gen;
}

export function getActiveAutoCorrectionGenerationForTest(): number {
  return activeAutoCorrectionGeneration;
}

export function getActiveAutoCorrectionRunIdForTest(): string | null {
  return activeAutoCorrectionRunId;
}

export function getPendingCorrectionResultForTest(): StagedCorrectionResult | null {
  return pendingCorrectionResult;
}

export function setPendingCorrectionResultForTest(staged: StagedCorrectionResult | null): void {
  pendingCorrectionResult = staged;
}

export function resetCorrectionStateForTest(): void {
  pendingCorrectionResult = null;
  activeAutoCorrectionRunId = null;
  activeAutoCorrectionGeneration = 0;
  cachedOllamaModels = null;
  ollamaDashboardFetchGeneration = 0;
  ollamaDashboardFetchInFlightGen = null;
  lastTranscriptionDocument = null;
  savedCorrectionModel = "";
  correctionModelExplicitlySelected = false;
  asrGeneration = 0;
}

export function setLastTranscriptionDocumentForTest(doc: TranscriptDocument | null): void {
  lastTranscriptionDocument = doc;
}

export function getLastTranscriptionDocumentForTest(): TranscriptDocument | null {
  return lastTranscriptionDocument;
}

// (appendAppLog/clearAppLog/getAppLogText moved to ./app-log)

export function bindResultButtonsForTest(): void {
  bindResultButtons();
}

function isCurrentAutoCorrectionRun(
  correctionRunId: string,
  generation: number,
  doc: TranscriptDocument,
): boolean {
  return (
    generation === asrGeneration &&
    activeAutoCorrectionRunId === correctionRunId &&
    lastTranscriptionDocument === doc
  );
}

function setSingleAsrResultCardState(
  mode: "success" | "warning",
  title: string,
  disableExports = false,
  showRetry = false,
): void {
  const card = document.getElementById("singleAsrResultCard");
  const icon = document.getElementById("singleAsrResultIcon");
  const titleEl = document.getElementById("singleAsrResultTitle");
  const copyBtn = document.getElementById("copyResultBtn") as HTMLButtonElement | null;
  const saveBtn = document.getElementById("saveResultBtn") as HTMLButtonElement | null;
  const retryBtn = document.getElementById("btnRetrySingleAsrCorrection") as HTMLButtonElement | null;

  if (card) {
    card.classList.remove("card-success", "card-warning", "card-error");
    card.classList.add(mode === "warning" ? "card-warning" : "card-success");
  }
  if (icon) {
    icon.classList.remove("icon-success", "icon-warning");
    icon.classList.add(mode === "warning" ? "icon-warning" : "icon-success");
    icon.textContent = mode === "warning" ? "info" : "check_circle";
  }
  if (titleEl) {
    titleEl.textContent = title;
  }
  if (copyBtn) copyBtn.disabled = disableExports;
  if (saveBtn) saveBtn.disabled = disableExports;
  if (retryBtn) {
    const canShow = showRetry && Boolean(lastTranscriptionDocument);
    retryBtn.style.display = canShow ? "" : "none";
    retryBtn.disabled = disableExports || isAsrRunning();
  }
}

export async function runAsrAutoCorrection(
  jobId: string,
  doc: TranscriptDocument,
  generation: number = asrGeneration,
): Promise<void> {
  if (generation !== asrGeneration || lastTranscriptionDocument !== doc) {
    return;
  }

  const correctionRunId = crypto.randomUUID();
  activeAutoCorrectionRunId = correctionRunId;
  activeAutoCorrectionGeneration = generation;

  const badgeEl = document.getElementById("correctionStatusBadge");
  const cancelAutoBtn = document.getElementById("btnCancelAutoCorrection") as HTMLButtonElement | null;

  if (badgeEl && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
    badgeEl.textContent = "LLM補正準備中...";
    badgeEl.style.display = "inline-block";
    badgeEl.style.color = "var(--color-primary, #2563eb)";
  }
  if (cancelAutoBtn && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
    cancelAutoBtn.style.display = "inline-flex";
  }
  if (isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
    setSingleAsrResultCardState("success", "文字起こし完了・LLM補正中...", true);
  }

  try {
    const resolution = await resolveCorrectionProviderDetailed(invokeTauri);
    if (!isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
      return;
    }

    if (resolution.status === "unsupported_provider") {
      console.warn(`自動LLM補正: 未対応の補正Provider (${resolution.providerId}) のためスキップします`);
      appendAppLog("warn", "LLM補正", `未対応の補正Provider (${resolution.providerId}) のためスキップしました`);
      if (badgeEl && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        badgeEl.textContent = "選択中の補正Providerは実行アダプター未対応のため自動補正をスキップしました";
        badgeEl.style.display = "inline-block";
        badgeEl.style.color = "var(--color-warning, #b45309)";
      }
      if (cancelAutoBtn && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        cancelAutoBtn.style.display = "none";
      }
      if (isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        setSingleAsrResultCardState("warning", "文字起こし完了 (LLM補正スキップ・生結果保持)", false, true);
      }
      return;
    }

    if (resolution.status !== "ready" || !resolution.provider.model) {
      console.warn("自動LLM補正: プロバイダーまたはモデルが解決できないためスキップします");
      appendAppLog("warn", "LLM補正", "プロバイダーまたはモデルが未設定のためスキップしました");
      if (badgeEl && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        badgeEl.style.display = "none";
      }
      if (cancelAutoBtn && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        cancelAutoBtn.style.display = "none";
      }
      if (isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        setSingleAsrResultCardState("warning", "文字起こし完了 (LLM補正未設定・生結果保持)", false, true);
      }
      return;
    }

    const resolved = resolution.provider;
    appendAppLog(
      "info",
      "LLM補正",
      `自動補正を開始 (provider=${resolved.providerId}, model=${resolved.model}, effort=${resolved.reasoningEffort ?? "-"}, mode=${resolved.mode}, segments=${doc.segments.length})`,
    );

    const provider = new OllamaCorrectionProvider({
      providerId: resolved.providerId,
      baseUrl: resolved.baseUrl,
      model: resolved.model,
      reasoningEffort: resolved.reasoningEffort,
      thinkingMode: resolved.thinkingMode,
      timeoutSecs: resolved.timeoutSecs,
      invokeTauri,
      isCancelled: () => !isCurrentAutoCorrectionRun(correctionRunId, generation, doc),
    });

    const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement | null;
    const bgCheckbox = document.getElementById("correctionBgCheckbox") as HTMLInputElement | null;
    const useDictionary = dictCheckbox ? dictCheckbox.checked : resolved.useDictionary;
    const useBackground = bgCheckbox ? bgCheckbox.checked : resolved.useBackground;

    const contextLoadResult = await loadCorrectionContext({
      useDictionary,
      useBackground,
      invokeFn: invokeTauri,
    });

    if (!isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
      return;
    }

    if (contextLoadResult.status !== "success") {
      console.warn("自動LLM補正中断:", contextLoadResult.message);
      appendAppLog("error", "LLM補正", `コンテキスト読込失敗 (${contextLoadResult.status}): ${contextLoadResult.message}`);
      if (badgeEl && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        badgeEl.textContent = contextLoadResult.status === "dictionary_syntax_error"
          ? "辞書ファイルの形式に問題があります (手動確認要)"
          : "コンテキスト読込失敗 (手動実行可)";
        badgeEl.style.display = "inline-block";
        badgeEl.style.color = "#dc2626";
      }
      if (cancelAutoBtn && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        cancelAutoBtn.style.display = "none";
      }
      if (isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        setSingleAsrResultCardState("warning", "文字起こし完了 (コンテキスト読込失敗・生結果保持)", false, true);
      }
      return;
    }

    const { dictionary, context, warnings } = contextLoadResult;
    if (warnings.length > 0) {
      console.warn("自動LLM補正: コンテキスト読み込み警告:", warnings);
    }
    if (!isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
      return;
    }
    appendAppLog("info", "LLM補正", "コンテキストを適用", {
      useDictionary,
      dictionaryEntries: dictionary.length,
      useBackground,
      backgroundChars: context.backgroundText.length,
      warnings: warnings.length,
    });

    const result = await runCorrectionForDocument({
      document: doc,
      provider,
      dictionary,
      context,
      mode: resolved.mode,
      isCancelled: () => !isCurrentAutoCorrectionRun(correctionRunId, generation, doc),
      onProgress: (progress) => {
        if (!isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) return;
        if (badgeEl) {
          badgeEl.textContent = `LLM補正中: ${formatCorrectionProgress(progress)}`;
          badgeEl.style.display = "inline-block";
          badgeEl.style.color = "var(--color-primary, #2563eb)";
        }
      },
    });

    if (result.status === "cancelled" || !isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
      if (generation === asrGeneration && lastTranscriptionDocument === doc && result.status === "cancelled") {
        setSingleAsrResultCardState("warning", "文字起こし完了 (LLM補正中止・生結果保持)", false, true);
      }
      return;
    }

    const proposals = result.proposals;
    if (isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
      let appliedCount = 0;
      for (const [, list] of Array.from(proposals.entries())) {
        if (list.length > 0) {
          const applied = applyProposal(list[0], doc, proposals);
          if (applied.ok) {
            appliedCount++;
          }
        }
      }

      if (doc.segments.length > 0) {
        const textArea = document.getElementById("resultText") as HTMLTextAreaElement | null;
        if (textArea) {
          textArea.value = doc.segments.map((s) => s.text).join("\n");
        }
      }

      pendingCorrectionResult = {
        asrRunId: jobId,
        document: doc,
        proposals,
        correctionRunId,
      };
      appendAppLog("info", "LLM補正", `自動補正が完了しました (自動適用 ${appliedCount}件)`);
      setSingleAsrResultCardState(
        "success",
        appliedCount > 0 ? "文字起こし・LLM補正完了" : "文字起こし完了 (補正箇所なし)",
        false,
      );
      if (badgeEl && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        badgeEl.textContent =
          appliedCount > 0 ? `LLM補正を自動適用しました (${appliedCount}件)` : `補正箇所はありませんでした (0件)`;
        badgeEl.style.display = "inline-block";
        badgeEl.style.color = "var(--color-primary, #2563eb)";
      }
      if (activeAutoCorrectionRunId === correctionRunId) {
        activeAutoCorrectionRunId = null;
      }
      if (cancelAutoBtn && activeAutoCorrectionRunId === null) {
        cancelAutoBtn.style.display = "none";
      }

      if (appliedCount > 0 && lastSavedOutputContext?.document === doc && lastSavedOutputContext.files.length > 0) {
        await updateSavedOutputFilesAfterCorrection(
          doc,
          lastSavedOutputContext.files,
          () => generation === asrGeneration && lastTranscriptionDocument === doc,
        );
      }
    }
  } catch (err) {
    if (isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
      console.warn("自動LLM補正中にエラーが発生しました (ASR結果は保持されます):", err);
      appendAppLog("error", "LLM補正", "自動LLM補正に失敗しました", err);
      setSingleAsrResultCardState("warning", "文字起こし完了 (LLM補正失敗・生結果保持)", false, true);
      if (badgeEl && isCurrentAutoCorrectionRun(correctionRunId, generation, doc)) {
        badgeEl.textContent = "LLM補正に失敗しました (手動実行可)";
        badgeEl.style.display = "inline-block";
        badgeEl.style.color = "#dc2626";
      }
    }
  } finally {
    if (activeAutoCorrectionRunId === correctionRunId) {
      activeAutoCorrectionRunId = null;
    }
    if (cancelAutoBtn && activeAutoCorrectionRunId === null) {
      cancelAutoBtn.style.display = "none";
    }
  }
}

async function updateSavedOutputFilesAfterCorrection(
  doc: TranscriptDocument,
  savedFiles: SavedOutputFile[],
  isStillCurrentDoc: () => boolean,
): Promise<void> {
  const correctedTxt =
    doc.segments.length > 0
      ? doc.segments.map((s) => (s.speaker ? `[${s.speaker}] ${s.text}` : s.text)).join("\n")
      : (doc.transcriptTextWithoutTiming ?? "");
  const supportedFormats = ["txt", "json", "md", "srt", "csv", "vtt"];
  const requestedFormats = Array.from(
    new Set(
      savedFiles
        .map((f) => f.format.toLowerCase())
        .filter((fmt) => supportedFormats.includes(fmt)),
    ),
  );
  const formatted =
    requestedFormats.length > 0
      ? buildFormattedTranscriptOutputs(doc, correctedTxt, requestedFormats)
      : { files: [] as Array<{ format: string; ext: string; content: string }>, vttContent: null, skippedFormats: [] as string[] };
  const formattedByFormat = new Map(formatted.files.map((f) => [f.format.toLowerCase(), f.content]));

  const targets: Array<{ finalPath: string; content: string }> = [];
  for (const saved of savedFiles) {
    const fmt = saved.format.toLowerCase();
    const isAsrc = fmt === "asrc" || fmt === "asrc.json" || saved.fileName.toLowerCase().endsWith(".asrc.json");
    const content = isAsrc ? JSON.stringify(doc, null, 2) : formattedByFormat.get(fmt);
    if (content !== undefined && saved.path.trim()) {
      targets.push({ finalPath: saved.path, content });
    }
  }
  if (targets.length === 0) return;

  const stagedFiles: Array<{ tempPath: string; finalPath: string }> = [];
  const cleanupStagedFiles = async () => {
    for (const s of stagedFiles) {
      try {
        await invokeTauri("remove_output_file", { path: s.tempPath });
      } catch (cleanupErr) {
        console.warn("remove_output_file cleanup error:", cleanupErr);
      }
    }
  };

  try {
    for (const target of targets) {
      if (!isStillCurrentDoc()) {
        await cleanupStagedFiles();
        return;
      }
      const tempPath = `${target.finalPath}.tmp-${crypto.randomUUID().slice(0, 8)}`;
      stagedFiles.push({ tempPath, finalPath: target.finalPath });
      await invokeTauri("save_text_file", { path: tempPath, content: target.content });
    }
    if (!isStillCurrentDoc()) {
      await cleanupStagedFiles();
      return;
    }
    await invokeTauri("commit_staged_output_files", {
      files: stagedFiles,
      allowOverwrite: true,
    });
    appendAppLog("info", "LLM補正", "補正後の出力ファイルを更新しました", { count: stagedFiles.length });
  } catch (fileErr) {
    await cleanupStagedFiles();
    appendAppLog("warn", "LLM補正", "補正後の出力ファイル更新に失敗しました", fileErr);
  }
}

function displayTranscriptionResult(result: TranscriptionResult): void {
  showResultSection();
  setSingleAsrResultCardState("success", "文字起こし完了", false);
  if (lastTranscriptionDocument !== result.document) {
    pendingCorrectionResult = null;
  }
  lastTranscriptionDocument = result.document ?? null;
  lastSavedOutputContext = result.document
    ? { document: result.document, files: Array.isArray(result.savedFiles) ? result.savedFiles : [] }
    : null;
  const badgeEl = document.getElementById("correctionStatusBadge");
  if (badgeEl) {
    badgeEl.style.display = "none";
    badgeEl.textContent = "";
  }
  const cancelAutoBtn = document.getElementById("btnCancelAutoCorrection") as HTMLButtonElement | null;
  if (cancelAutoBtn) {
    cancelAutoBtn.style.display = "none";
  }
  const textArea = document.getElementById("resultText") as HTMLTextAreaElement | null;
  if (textArea) {
    textArea.value = result.txtContent;
  }
  const savedFilesEl = document.getElementById("savedFilesInfo");
  if (savedFilesEl) {
    if (result.skippedFormats && result.skippedFormats.length > 0) {
      savedFilesEl.textContent = `未出力（タイムスタンプ情報なし）: ${result.skippedFormats.map((f) => f.toUpperCase()).join(", ")}`;
      savedFilesEl.style.display = "";
    } else {
      savedFilesEl.textContent = "";
      savedFilesEl.style.display = "none";
    }
  }

  const openEditorBtn = document.getElementById("openEditorBtn");
  if (openEditorBtn) {
    openEditorBtn.style.display = result.document ? "" : "none";
  }
}

function resolveActiveOutputEngineToken(): string {
  const execMode =
    (document.getElementById("asrExecutionModeSelect") as HTMLSelectElement | null)?.value || "single";
  if (execMode === "compare") {
    const { engineOrder } = getSelectedMultiAsrOptions();
    return formatOutputEngineToken(engineOrder) || "compare";
  }
  const selectedMode =
    (document.getElementById("asrModeSelect") as HTMLSelectElement | null)?.value || "local";
  const selectedEngine =
    (document.getElementById("engineSelect") as HTMLSelectElement | null)?.value || "";
  return selectedEngine || selectedMode;
}

function buildCurrentOutputBaseNameResult(mediaFileName: string) {
  const customBaseName =
    (document.getElementById("outputFileNameInput") as HTMLInputElement | null)?.value ?? "";
  const includeDate =
    (document.getElementById("outputFileNameIncludeDateCheckbox") as HTMLInputElement | null)?.checked ?? false;
  const includeEngine =
    (document.getElementById("outputFileNameIncludeEngineCheckbox") as HTMLInputElement | null)?.checked ?? false;
  const includeMode =
    (document.getElementById("outputFileNameIncludeModeCheckbox") as HTMLInputElement | null)?.checked ?? false;
  const correctionEnabled =
    (document.getElementById("correctionEnabledCheckbox") as HTMLInputElement | null)?.checked ?? false;
  const correctionMode = normalizeCorrectionModeValue(
    (document.getElementById("correctionModeSelect") as HTMLSelectElement | null)?.value,
  );
  return buildOutputBaseName({
    customBaseName,
    mediaFileName,
    includeDate,
    includeEngine,
    includeMode,
    engine: resolveActiveOutputEngineToken(),
    correctionEnabled,
    correctionMode,
  });
}

function updateOutputFileNameDisplay(): void {
  const mediaFileName = selectedFilePath
    ? (selectedFilePath.split(/[\\/]/).pop() ?? selectedFilePath)
    : "";
  const correctionEnabled =
    (document.getElementById("correctionEnabledCheckbox") as HTMLInputElement | null)?.checked ?? false;
  const correctionMode = normalizeCorrectionModeValue(
    (document.getElementById("correctionModeSelect") as HTMLSelectElement | null)?.value,
  );
  setOutputPreviewContext({
    mediaFileName,
    engine: resolveActiveOutputEngineToken(),
    correctionEnabled,
    correctionMode,
  });
  syncAllOutputSettingsPanels();
}

function bindBrowseOutputPath(): void {
  bindOutputSettingsPanel({
    idPrefix: "",
    invokeTauri,
  });
  updateOutputFileNameDisplay();
}

function bindResultButtons(): void {
  document.getElementById("copyAppLogBtn")?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const logText = getAppLogText();
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(logText);
    }
    const btn = document.getElementById("copyAppLogBtn");
    if (btn) {
      const prev = btn.textContent;
      btn.textContent = "コピー済み";
      setTimeout(() => {
        if (btn.textContent === "コピー済み") {
          btn.textContent = prev;
        }
      }, 1500);
    }
  });
  document.getElementById("clearAppLogBtn")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearAppLog();
  });
  syncAppLogUi();

  document.getElementById("copyResultBtn")?.addEventListener("click", async () => {
    const textArea = document.getElementById("resultText") as HTMLTextAreaElement | null;
    if (textArea) {
      await navigator.clipboard.writeText(textArea.value);
    }
  });
  document.getElementById("saveResultBtn")?.addEventListener("click", async () => {
    const textArea = document.getElementById("resultText") as HTMLTextAreaElement | null;
    if (!textArea) return;
    await saveTranscriptTextWithDialog(textArea.value);
  });

  document.getElementById("btnRetrySingleAsrCorrection")?.addEventListener("click", () => {
    if (!lastTranscriptionDocument || isAsrRunning() || activeAutoCorrectionRunId) {
      return;
    }
    void runAsrAutoCorrection(crypto.randomUUID(), lastTranscriptionDocument, asrGeneration);
  });

  document.getElementById("btnCancelAutoCorrection")?.addEventListener("click", () => {
    if (activeAutoCorrectionRunId) {
      activeAutoCorrectionRunId = null;
      const badgeEl = document.getElementById("correctionStatusBadge");
      const cancelAutoBtn = document.getElementById("btnCancelAutoCorrection") as HTMLButtonElement | null;
      if (badgeEl) {
        badgeEl.textContent = "補正をキャンセルしました";
        badgeEl.style.display = "inline-block";
        badgeEl.style.color = "var(--on-surface-variant)";
      }
      if (cancelAutoBtn) {
        cancelAutoBtn.style.display = "none";
      }
    }
  });
  document.getElementById("openEditorBtn")?.addEventListener("click", async () => {
    if (lastTranscriptionDocument) {
      if (isEditorDirty()) {
        const confirmed = await confirmDiscardChanges();
        if (!confirmed) return;
      }
      const targetDoc = lastTranscriptionDocument;
      const staged = (pendingCorrectionResult && pendingCorrectionResult.document === targetDoc)
        ? pendingCorrectionResult
        : null;

      try {
        if (staged) {
          setEditorDocumentWithProposals(targetDoc, staged.proposals, null);
        } else {
          setEditorDocument(targetDoc, null);
        }
        renderEditor(navigateTo);
        const navResult = await navigateTo("editor");

        if (navResult === "completed" && currentPage === "editor") {
          if (staged && pendingCorrectionResult === staged) {
            pendingCorrectionResult = null;
          }
        }
      } catch (err) {
        console.error("Editor handoff failed:", err);
        throw err;
      }
    }
  });
}

// ---- API Settings: Load ----

// ---- API Settings Host Adapter (delegates to src/features/api-settings) ----

function bindGoogleSttAutoSaveFields(item: HTMLElement, _providerId: string): void {
  // Google STT options: project_idはOAuth metadataで明示確定、それ以外はprovider settingsへ保存
  item.querySelectorAll<HTMLSelectElement>('[data-field="project-id-select"]').forEach((optSelect) => {
    optSelect.addEventListener("change", () => {
      if (optSelect.value === "__manual__") {
        switchToManualProjectInput(item, currentGoogleAuthStatus?.projectId ?? "", null);
        const input = item.querySelector<HTMLInputElement>('[data-field="project-id-input"]');
        if (input) input.focus();
        return;
      }
      const selectedPid = optSelect.value.trim();
      if (selectedPid) {
        void confirmGoogleSttProject(item, selectedPid);
      }
    });
  });

  item.querySelectorAll<HTMLInputElement>('[data-field="project-id-input"]').forEach((optInput) => {
    optInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        const pid = optInput.value.trim();
        if (pid) void confirmGoogleSttProject(item, pid);
      }
    });
  });

  // 再取得ボタン
  item.querySelectorAll<HTMLButtonElement>(".btn-google-stt-refresh-projects").forEach((refreshBtn) => {
    refreshBtn.addEventListener("click", () => {
      loadGoogleSttProjects(item);
    });
  });

  // 詳細設定トグル
  item.querySelectorAll<HTMLButtonElement>('[data-field="advanced-toggle"]').forEach((toggleBtn) => {
    toggleBtn.addEventListener("click", () => {
      const content = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
      if (!content) return;
      const open = content.hidden;
      setGoogleSttAdvancedOpen(toggleBtn, content, open);
      toggleBtn.classList.toggle("is-open", open);
      if (open && item.dataset.providerId === "google_stt") {
        ++activeOnboardingRunSeq;
        setGoogleOnboardingBusy(item, false);
        hideGoogleOnboardingPanels(item);
        if (currentGoogleAuthStatus?.state === "connected") {
          void loadGoogleSttProjects(item);
        }
      }
    });
  });
}

function createApiSettingsHost(): ApiSettingsHost {
  return {
    invokeTauri,
    isNavigationCurrent: (navGeneration?: number) =>
      navGeneration === undefined || navGeneration === navigationGeneration,
    showAppDialog,
    setStatusBadge,
    showAutoSaveStatus,
    populateModelSelect,
    providerConfigState,
    saveProviderConfigFromSection,
    refreshGoogleAuthAndProjects,
    bindGoogleSttAutoSaveFields,
  };
}

// ---- Google STT: loadGoogleSttProjects ----

function formatGoogleSttErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message !== "[object Object]") {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const message = typeof record.message === "string" ? record.message : "";
    const kind = typeof record.kind === "string" ? record.kind : "";
    if (message && kind) return `${message} (${kind})`;
    if (message) return message;
    try {
      return JSON.stringify(error);
    } catch {
      // Fall through to a stable generic message for cyclic/unserializable objects.
    }
  }
  return String(error);
}

let currentGoogleAuthStatus: GoogleAuthStatus | null = null;

function getGoogleAuthSessionKey(status: GoogleAuthStatus): string {
  // New backend versions always provide the random persisted session ID. Keep a
  // deterministic fallback for older test fixtures / mixed-version UI payloads.
  return status.authSessionId || `legacy:${status.oauthClientIdFingerprint}:${status.sub ?? ""}`;
}

async function refreshTranscribeGoogleSttSelectors(): Promise<void> {
  const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement | null;
  const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement | null;
  if (modeSelect?.value === "cloud" && engineSelect) {
    await populateCloudEngines(engineSelect);
  }
  const firstSource = document.getElementById("multiAsrFirstSourceModeSelect") as HTMLSelectElement | null;
  const secondSource = document.getElementById("multiAsrSecondSourceModeSelect") as HTMLSelectElement | null;
  if (firstSource?.value === "cloud" || secondSource?.value === "cloud") {
    await populateDualAsrEngineOptions();
  }
}

function applyAndSyncGoogleAuthStatus(
  item: HTMLElement,
  status: GoogleAuthStatus,
  options: { restoreProjectControls?: boolean } = {},
): void {
  const effective = updateCurrentGoogleAuthStatusIfNewer(status);
  if (!isPendingSpeechApiEnableContextCurrent(effective, pendingSpeechApiEnableContext)) {
    hideSpeechApiPanels(item);
  }
  applyGoogleAuthStatusToSection(item, effective, options);
  if (effective.state === "connected" && effective.projectId && effective.projectVerified) {
    setGoogleSttStatus(item, "verified", (el, label) =>
      setStatusBadge(el, label as "未設定" | "設定済み" | "接続確認済み" | "接続エラー"),
    );
  } else {
    const configuredState = getGoogleSttConfiguredState(item);
    setGoogleSttStatus(item, configuredState, (el, label) =>
      setStatusBadge(el, label as "未設定" | "設定済み" | "接続確認済み" | "接続エラー"),
    );
  }
  void refreshTranscribeGoogleSttSelectors();
}

async function refreshGoogleAuthAndProjects(item: HTMLElement): Promise<void> {
  try {
    const status = await invokeTauri<GoogleAuthStatus>("google_auth_get_status");
    applyAndSyncGoogleAuthStatus(item, status);
    const advancedContent = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
    if (status.state === "connected" && advancedContent && !advancedContent.hidden) {
      await loadGoogleSttProjects(item);
    } else if (status.state !== "connected") {
      const diagList = item.querySelector<HTMLElement>('[data-field="diag-project-list"]');
      if (diagList) diagList.textContent = "Project一覧: 未取得";
    }
    if (shouldAutoRunDefaultOnboarding(currentGoogleAuthStatus, attemptedOnboardingSessionIds)) {
      await runGoogleDefaultOnboarding(item);
    }
  } catch (e) {
    console.error("google_auth_get_status error:", e);
  }
}

let confirmGoogleSttProjectQueue: Promise<void> = Promise.resolve();

async function confirmGoogleSttProject(item: HTMLElement, projectId: string): Promise<void> {
  const errorEl = item.querySelector<HTMLElement>('[data-field="project-error"]');
  if (errorEl) errorEl.style.display = "none";
  ++activeOnboardingRunSeq;
  hideGoogleOnboardingPanels(item);
  hideSpeechApiPanels(item);
  const requestedProjectId = projectId.trim();
  const projectInput = item.querySelector<HTMLInputElement>('[data-field="project-id-input"]');
  const projectSelect = item.querySelector<HTMLSelectElement>('[data-field="project-id-select"]');
  const requestedControlValue = projectInput && !projectInput.hidden
    ? projectInput.value
    : projectSelect?.value ?? "";
  const requestedBy = currentGoogleAuthStatus;
  if (!requestedBy || requestedBy.state !== "connected" || !requestedBy.sub) return;
  const requestedIdentity = {
    sub: requestedBy.sub,
    oauthClientIdFingerprint: requestedBy.oauthClientIdFingerprint,
    authSessionId: getGoogleAuthSessionKey(requestedBy),
  };
  const operation = confirmGoogleSttProjectQueue.then(async () => {
    const snapshot = currentGoogleAuthStatus;
    if (
      !snapshot || snapshot.state !== "connected" || !snapshot.sub ||
      snapshot.sub !== requestedIdentity.sub ||
      snapshot.oauthClientIdFingerprint !== requestedIdentity.oauthClientIdFingerprint ||
      getGoogleAuthSessionKey(snapshot) !== requestedIdentity.authSessionId
    ) return;
    const capturedMeta = {
      authGeneration: snapshot.authGeneration,
      sub: snapshot.sub,
      oauthClientIdFingerprint: snapshot.oauthClientIdFingerprint,
      authSessionId: getGoogleAuthSessionKey(snapshot),
    };
    try {
      const status = await invokeTauri<GoogleAuthStatus>("google_auth_confirm_project", {
        projectId: requestedProjectId,
        ...capturedMeta,
      });
      if (
        !isGoogleAuthResponseCurrent(currentGoogleAuthStatus, capturedMeta) ||
        status.authGeneration !== capturedMeta.authGeneration + 1 ||
        status.state !== "connected" || status.projectId?.trim() !== requestedProjectId ||
        (status.sub ?? "") !== capturedMeta.sub ||
        status.oauthClientIdFingerprint !== capturedMeta.oauthClientIdFingerprint ||
        getGoogleAuthSessionKey(status) !== capturedMeta.authSessionId ||
        getGoogleAuthSessionKey(currentGoogleAuthStatus!) !== capturedMeta.authSessionId
      ) return;
      // The CAS response can become stale immediately after the backend releases its lock
      // (for example, another app instance switches accounts). Only render a fresh status.
      const latest = await invokeTauri<GoogleAuthStatus>("google_auth_get_status").catch(() => null);
      if (!latest) {
        if (errorEl) {
          errorEl.textContent = "Projectは確定しましたが、最新のGoogle認証状態を再取得できませんでした。状態を再確認してください。";
          errorEl.style.display = "";
        }
        return;
      }
      applyAndSyncGoogleAuthStatus(item, latest);
      if (
        latest.state !== "connected" ||
        getGoogleAuthSessionKey(latest) !== capturedMeta.authSessionId ||
        latest.projectId?.trim() !== requestedProjectId
      ) {
        if (errorEl) {
          errorEl.textContent = "確定後にGoogle認証状態またはProjectが変更されました。現在の状態を確認してください。";
          errorEl.style.display = "";
        }
      }
    } catch (e) {
      // A CAS rejection may mean another window/process changed auth or Project state.
      // Refresh and apply the authoritative status before reporting the failed selection.
      const latest = await invokeTauri<GoogleAuthStatus>("google_auth_get_status").catch(() => null);
      const controlsUnchanged = projectInput && !projectInput.hidden
        ? projectInput.value === requestedControlValue
        : (projectSelect?.value ?? "") === requestedControlValue;
      const isCasConflict = parseGoogleApiError(e).message.includes("認証状態が変更されたためProjectの確定を中止しました");
      if (latest) {
        applyAndSyncGoogleAuthStatus(item, latest, {
          restoreProjectControls: isCasConflict && controlsUnchanged,
        });
      }
      const active = currentGoogleAuthStatus;
      if (!active) return;
      const sameSession = getGoogleAuthSessionKey(active) === capturedMeta.authSessionId;
      const msg = sameSession
        ? formatGoogleSttErrorMessage(e)
        : "Google認証状態が変更されたため、Projectの確定を中止しました。現在の認証状態を確認してください。";
      if (errorEl) { errorEl.textContent = msg; errorEl.style.display = ""; }
    }
  });
  confirmGoogleSttProjectQueue = operation.catch(() => undefined);
  await operation;
}

async function loadGoogleSttProjects(section: Element): Promise<void> {
  const select = section.querySelector<HTMLSelectElement>(
    '[data-field="project-id-select"]',
  );
  const input = section.querySelector<HTMLInputElement>(
    '[data-field="project-id-input"]',
  );
  const confirmBtn = section.querySelector<HTMLButtonElement>(
    ".btn-google-stt-confirm-project",
  );
  const errorEl = section.querySelector<HTMLElement>(
    '[data-field="project-error"]',
  );
  const diagListEl = section.querySelector<HTMLElement>(
    '[data-field="diag-project-list"]',
  );
  if (!select) return;

  const snapshot = currentGoogleAuthStatus;
  if (!snapshot || snapshot.state !== "connected") {
    return;
  }
  const capturedMeta = {
    authGeneration: snapshot.authGeneration,
    sub: snapshot.sub,
    oauthClientIdFingerprint: snapshot.oauthClientIdFingerprint,
  };

  if (errorEl) errorEl.style.display = "none";
  select.hidden = false;
  if (input) input.hidden = true;
  if (confirmBtn) confirmBtn.hidden = true;
  select.innerHTML = '<option value="">読み込み中...</option>';

  try {
    const result = await invokeTauri<GoogleCloudListProjectsResult>("google_stt_list_projects");

    // Stale check: discard if generation/sub/fingerprint changed or revoking
    if (!isGoogleAuthResponseCurrent(currentGoogleAuthStatus, result)) {
      return;
    }

    if (diagListEl) {
      diagListEl.textContent = `Project一覧: 取得済み（${result.projects.length}件）`;
    }

    if (result.projects.length === 0) {
      switchToManualProjectInput(section, currentGoogleAuthStatus?.projectId ?? "", errorEl);
      return;
    }

    const savedProjectId = currentGoogleAuthStatus?.projectId ?? null;
    const optionsResult = buildGoogleSttProjectOptions({
      projects: result.projects,
      currentProject: null,
      savedProjectId,
    });

    select.replaceChildren();
    if (!savedProjectId) {
      select.add(new Option("プロジェクトを選択してください...", ""));
    }
    for (const opt of optionsResult.options) {
      select.add(new Option(opt.label, opt.value));
    }
    if (optionsResult.selectedValue) {
      select.value = optionsResult.selectedValue;
    } else {
      select.value = "";
    }
  } catch (e: unknown) {
    const parsed = parseGoogleApiError(e);
    const metaToCheck = {
      authGeneration: parsed.authGeneration ?? capturedMeta.authGeneration,
      sub: parsed.sub ?? capturedMeta.sub,
      oauthClientIdFingerprint:
        parsed.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
    };
    if (!isGoogleAuthResponseCurrent(currentGoogleAuthStatus, metaToCheck)) {
      return;
    }
    if (diagListEl) {
      diagListEl.textContent = "Project一覧: 取得失敗（手入力可能）";
    }
    const msg = formatGoogleSttErrorMessage(e);
    switchToManualProjectInput(section, currentGoogleAuthStatus?.projectId ?? "", errorEl, msg);
  }
}

function switchToManualProjectInput(
  section: Element,
  fallbackValue: string,
  errorEl: HTMLElement | null,
  errorMsg?: string,
): void {
  const select = section.querySelector<HTMLSelectElement>(
    '[data-field="project-id-select"]',
  );
  const input = section.querySelector<HTMLInputElement>(
    '[data-field="project-id-input"]',
  );
  const confirmBtn = section.querySelector<HTMLButtonElement>(
    ".btn-google-stt-confirm-project",
  );
  if (select) select.hidden = true;
  if (input) {
    input.hidden = false;
    input.value = fallbackValue;
  }
  if (confirmBtn) {
    confirmBtn.hidden = false;
  }
  if (errorEl) {
    if (errorMsg) {
      errorEl.textContent = errorMsg;
      errorEl.style.display = "";
    } else {
      errorEl.style.display = "none";
    }
  }
}

// ---- Common: fetchProviderModels ----

async function fetchProviderModels(providerId: string, item: Element, btn: HTMLElement): Promise<boolean> {
  const originalHtml = btn.innerHTML;
  btn.innerHTML = '<span class="material-symbols-outlined spin">refresh</span> 取得中...';
  (btn as HTMLButtonElement).disabled = true;

  try {
    const models = await invokeTauri<string[]>("fetch_models", { providerId });

    setStatusBadge(item.querySelector<HTMLElement>("[data-status-badge]"), "接続確認済み");

    const select = item.querySelector<HTMLSelectElement>('[data-field="model"]');
    if (select) {
      const provider = [...asrProviders, ...llmProviders].find(p => p.id === providerId);
      const currentModel = select.value === "__manual__" ? null : select.value || null;
      populateModelSelect(
        select,
        models,
        provider?.preferredModels || [],
        currentModel,
        provider?.allowManualModel ?? true,
      );
    }

    if (providerId === "ollama") {
      syncDashboardOllamaModelsCache(models);
    }

    btn.innerHTML = '<span class="material-symbols-outlined">refresh</span> 一覧を再取得';
    return true;
  } catch (e) {
    console.error("fetch_models error:", e);

    const classified = classifyFetchError(e);
    setStatusBadge(item.querySelector<HTMLElement>("[data-status-badge]"), classified.status);
    await showAppDialog({ title: "モデル取得エラー", message: "モデル一覧の取得に失敗しました。\n" + classified.message, type: "error" });
    btn.innerHTML = originalHtml;
    return false;
  } finally {
    (btn as HTMLButtonElement).disabled = false;
  }
}

// ---- Google STT ----

function bindGoogleSttHandlers(container: ParentNode = document) {
  // Googleにログイン
  container.querySelectorAll<HTMLButtonElement>(".btn-google-auth-login").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      await runGoogleOAuthLogin(item, btn, "google_auth_login", false);
    });
  });

  // 同意を再取得してログイン（refresh token未返却時の明示的再試行）
  container.querySelectorAll<HTMLButtonElement>(".btn-google-auth-retry-consent").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      const command =
        currentGoogleAuthStatus?.state === "connected"
          ? "google_auth_switch_account"
          : "google_auth_login";
      await runGoogleOAuthLogin(item, btn, command, true);
    });
  });

  // アカウントを切り替える
  container.querySelectorAll<HTMLButtonElement>(".btn-google-auth-switch").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      await runGoogleOAuthLogin(item, btn, "google_auth_switch_account", false);
    });
  });

  // 通常ログアウト
  container.querySelectorAll<HTMLButtonElement>(".btn-google-auth-logout").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      btn.disabled = true;
      try {
        const status = await invokeTauri<GoogleAuthStatus>("google_auth_logout");
        applyAndSyncGoogleAuthStatus(item, status);
        const diagList = item.querySelector<HTMLElement>('[data-field="diag-project-list"]');
        if (diagList) diagList.textContent = "Project一覧: 未取得";
      } catch (e) {
        const errorEl = item.querySelector<HTMLElement>('[data-field="auth-error"]');
        if (errorEl) {
          errorEl.textContent = formatGoogleSttErrorMessage(e);
          errorEl.style.display = "";
        }
      } finally {
        btn.disabled = false;
      }
    });
  });

  // Google側のアクセス権も取り消す
  container.querySelectorAll<HTMLButtonElement>(".btn-google-auth-revoke").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      const confirmed = await showAppConfirm({
        title: "Googleアクセス権の取り消し",
        message:
          "このPCからログアウトし、Google側のアクセス権も取り消します。同じGoogle Cloud OAuthプロジェクトの他クライアントやトークンにも影響する可能性があります。続行しますか？",
      });
      if (!confirmed) return;

      if (currentGoogleAuthStatus) {
        applyAndSyncGoogleAuthStatus(item, {
          ...currentGoogleAuthStatus,
          state: "revoking",
        });
      }

      try {
        const res = await invokeTauri<GoogleAuthRevokeResult>("google_auth_revoke");
        applyAndSyncGoogleAuthStatus(item, res.status);
        const diagList = item.querySelector<HTMLElement>('[data-field="diag-project-list"]');
        if (diagList) diagList.textContent = "Project一覧: 未取得";
        const authErrorEl = item.querySelector<HTMLElement>('[data-field="auth-error"]');
        if (authErrorEl && !res.revokedOnGoogle) {
          authErrorEl.textContent = res.message;
          authErrorEl.style.display = "";
        }
      } catch (e) {
        await refreshGoogleAuthAndProjects(item);
        const authErrorEl = item.querySelector<HTMLElement>('[data-field="auth-error"]');
        if (authErrorEl) {
          authErrorEl.textContent = formatGoogleSttErrorMessage(e);
          authErrorEl.style.display = "";
        }
      }
    });
  });

  // オンボーディング再試行 / アカウント切替（例外時パネル）
  container.querySelectorAll<HTMLButtonElement>(".btn-google-onboarding-retry").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      await runGoogleDefaultOnboarding(item, { allowRetrySameSession: true });
    });
  });

  container.querySelectorAll<HTMLButtonElement>(".btn-google-onboarding-switch").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      await runGoogleOAuthLogin(item, btn, "google_auth_switch_account", false);
    });
  });

  // 手入力 Project ID 確定
  container.querySelectorAll<HTMLButtonElement>(".btn-google-stt-confirm-project").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      const input = item.querySelector<HTMLInputElement>('[data-field="project-id-input"]');
      const pid = input?.value.trim() ?? "";
      await confirmGoogleSttProject(item, pid);
    });
  });

  // 旧 provider settings の Project ID 候補を明示確定
  container.querySelectorAll<HTMLButtonElement>(".btn-google-stt-confirm-legacy-project").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      const candidate = item.querySelector<HTMLElement>('[data-field="legacy-project-value"]')?.textContent?.trim() ?? "";
      if (!candidate) return;
      await confirmGoogleSttProject(item, candidate);
      await loadGoogleSttProjects(item);
    });
  });

  // 別の音声ファイルで試す（詳細設定内: 選択→即認識）
  container.querySelectorAll<HTMLElement>(".btn-google-stt-select-file").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]');
      try {
        const selected = await openTauriDialog({
          multiple: false,
          filters: [{ name: "音声ファイル", extensions: ["wav", "mp3", "ogg", "flac", "m4a", "webm", "opus", "aac", "wma"] }],
        });
        if (!selected || typeof selected !== "string") return; // キャンセル時は何もしない

        const fileName = selected.split(/[/\\]/).pop() || selected;
        const fileLabel = item.querySelector<HTMLElement>('[data-field="selected-file"]');
        if (fileLabel) {
          fileLabel.textContent = fileName;
          fileLabel.style.display = "";
        }

        if (resultEl) { resultEl.style.display = "none"; resultEl.textContent = ""; }

        const origHtml = btn.innerHTML;
        btn.innerHTML = '<span class="material-symbols-outlined spin">mic</span> 認識中...';
        (btn as HTMLButtonElement).disabled = true;

        const snapshot = currentGoogleAuthStatus;
        if (!snapshot || snapshot.state !== "connected" || !snapshot.projectId) {
          throw new Error("Googleアカウントにログインし、Project IDを確定してください。");
        }
        const capturedMeta = {
          authGeneration: snapshot.authGeneration,
          sub: snapshot.sub,
          oauthClientIdFingerprint: snapshot.oauthClientIdFingerprint,
        };
        try {
          const projectId = snapshot.projectId;
          const location = item.querySelector<HTMLSelectElement>('[data-field="location"]')?.value || "us-central1";
          const recognizerId = item.querySelector<HTMLInputElement>('[data-field="recognizer-id"]')?.value?.trim() || "_";
          const langSel = item.querySelector<HTMLSelectElement>('[data-field="language-code"]');
          const languageCode = langSel?.value?.trim() || "ja-JP";

          const result = await invokeTauri<GoogleSttRecognizeResult & {
            authGeneration?: number;
            sub?: string;
            oauthClientIdFingerprint?: string;
          }>("google_stt_recognize", {
            input: { projectId, location, recognizerId, languageCode, model: "chirp_2", audioPath: selected },
          });
          if (!isGoogleAuthResponseCurrent(currentGoogleAuthStatus, {
            authGeneration: result.authGeneration ?? capturedMeta.authGeneration,
            sub: result.sub ?? capturedMeta.sub,
            oauthClientIdFingerprint: result.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
          })) {
            return;
          }
          renderGoogleSttRecognitionSuccess(resultEl!, result, {
            sourceLabel: `使用ファイル: ${fileName}`,
            languageCode,
            model: "chirp_2",
          });
        } catch (e) {
          const parsed = parseGoogleApiError(e);
          if (!isGoogleAuthResponseCurrent(currentGoogleAuthStatus, {
            authGeneration: parsed.authGeneration ?? capturedMeta.authGeneration,
            sub: parsed.sub ?? capturedMeta.sub,
            oauthClientIdFingerprint: parsed.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
          })) {
            return;
          }
          renderGoogleSttRecognitionError(resultEl!, e, `使用ファイル: ${fileName}`);
        } finally {
          btn.innerHTML = origHtml;
          (btn as HTMLButtonElement).disabled = false;
        }
      } catch (e) {
        console.error("open_audio_file_dialog error:", e);
      }
    });
  });

  // 接続・認識テスト（同梱音声）- Google STTプロバイダー内のみ
  container.querySelectorAll<HTMLElement>('.accordion-item[data-provider-id="google_stt"] .btn-google-stt-builtin-test').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      await runBuiltinTest(item, btn);
    });
  });

  container.querySelectorAll<HTMLElement>('.accordion-item[data-provider-id="google_stt"] .btn-google-stt-confirm-enable-api').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      await runSpeechApiEnablementAndRetest(item, btn as HTMLButtonElement);
    });
  });

  container.querySelectorAll<HTMLElement>('.accordion-item[data-provider-id="google_stt"] .btn-google-stt-cancel-enable-api').forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      hideSpeechApiPanels(item);
    });
  });

  container.querySelectorAll<HTMLElement>('.accordion-item[data-provider-id="google_stt"] .btn-google-stt-open-console').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      const projectId = currentGoogleAuthStatus?.projectId?.trim() || "";
      if (!item || !projectId) return;
      try {
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        await openUrl(buildGoogleCloudSpeechConsoleUrl(projectId));
      } catch (e) {
        console.error("openUrl error:", e);
      }
    });
  });

  container.querySelectorAll<HTMLElement>('.accordion-item[data-provider-id="google_stt"] .btn-google-stt-recheck-api').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;
      await recheckSpeechApiStateAndContinue(item, btn as HTMLButtonElement);
    });
  });
}

// ---- Xiaomi MiMo ASR ----

type XiaomiMimoAsrResult = {
  transcript: string;
  language: string;
  model: string;
  provider: string;
  endpoint: string;
  httpStatus: number;
  requestId?: string;
};

function markXiaomiMimoAsrVerified(item: HTMLElement): void {
  setStatusBadge(item.querySelector<HTMLElement>("[data-status-badge]"), "接続確認済み");
  item.querySelector<HTMLElement>("[data-status-badge]")?.setAttribute("data-connection-state", "verified");
}

function invalidateXiaomiMimoAsrVerification(item: HTMLElement): void {
  const badge = item.querySelector<HTMLElement>("[data-status-badge]");
  const currentState = badge?.getAttribute("data-connection-state");
  if (currentState === "verified") {
    setStatusBadge(badge, "設定済み");
    badge?.setAttribute("data-connection-state", "configured");
  }
}

function renderXiaomiMimoAsrSuccess(
  resultEl: HTMLElement,
  result: XiaomiMimoAsrResult,
  context: { sourceLabel: string },
): void {
  const lines: string[] = [`✓ ${result.provider} APIへの接続と音声認識に成功しました`, ""];
  lines.push("認識結果:");
  lines.push(result.transcript || "(空の文字起こし)");
  lines.push("");
  lines.push(`接続先: ${result.endpoint}`);
  lines.push(`HTTP: ${result.httpStatus}`);
  lines.push(`音声: ${context.sourceLabel}`);
  lines.push(`認識言語: ${result.language}`);
  lines.push(`モデル: ${result.model}`);
  if (result.requestId) {
    lines.push(`Request ID: ${result.requestId}`);
  }
  resultEl.textContent = lines.join("\n");
  resultEl.className = "google-stt-result google-stt-result-success";
  resultEl.hidden = false;
}

function renderXiaomiMimoAsrError(resultEl: HTMLElement, error: unknown, sourceLabel: string): void {
  const msg = error instanceof Error ? error.message
    : typeof error === "object" && error !== null && "message" in error ? String((error as { message: unknown }).message)
    : String(error);
  const lines = [
    "✗ 音声認識に失敗しました",
    "",
    msg,
    "",
    `音声: ${sourceLabel}`,
  ];
  resultEl.textContent = lines.join("\n");
  resultEl.className = "google-stt-result google-stt-result-error";
  resultEl.hidden = false;
}

async function runXiaomiMimoAsrBuiltinTest(item: HTMLElement, btn: HTMLButtonElement): Promise<void> {
  const baseUrl = item.querySelector<HTMLInputElement>('[data-field="base-url"]')?.value?.trim() || "https://api.xiaomimimo.com/v1";
  const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]');

  const loadingState = setButtonLoading(btn, '<span class="material-symbols-outlined spin">mic</span> 認識しています…');
  if (resultEl) { resultEl.hidden = true; resultEl.textContent = ""; }

  try {
    const result = await invokeTauri<XiaomiMimoAsrResult>(
      "xiaomi_mimo_asr_run_builtin_test",
      { input: { baseUrl } },
    );

    if (resultEl) {
      renderXiaomiMimoAsrSuccess(resultEl, result, {
        sourceLabel: "同梱テスト音声（en）",
      });
    }
    markXiaomiMimoAsrVerified(item);
  } catch (e) {
    if (resultEl) {
      renderXiaomiMimoAsrError(resultEl, e, "同梱テスト音声（en）");
    }
  } finally {
    restoreButtonLoading(btn, loadingState);
  }
}

async function runXiaomiMimoAsrFileTest(item: HTMLElement, btn: HTMLButtonElement): Promise<void> {
  const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]');

  try {
    const selected = await openTauriDialog({
      multiple: false,
      filters: [{ name: "音声ファイル", extensions: ["wav", "mp3"] }],
    });
    if (!selected || typeof selected !== "string") return;

    const fileName = selected.split(/[/\\]/).pop() || selected;
    const baseUrl = item.querySelector<HTMLInputElement>('[data-field="base-url"]')?.value?.trim() || "https://api.xiaomimimo.com/v1";
    const language = item.querySelector<HTMLSelectElement>('[data-field="language-code"]')?.value || "auto";

    if (resultEl) { resultEl.hidden = true; resultEl.textContent = ""; }

    const loadingState = setButtonLoading(btn, '<span class="material-symbols-outlined spin">mic</span> 認識しています…');
    try {
      const result = await invokeTauri<XiaomiMimoAsrResult>("xiaomi_mimo_asr_recognize", {
        input: { baseUrl, model: "mimo-v2.5-asr", language, audioPath: selected },
      });
      if (resultEl) {
        renderXiaomiMimoAsrSuccess(resultEl, result, { sourceLabel: `使用ファイル: ${fileName}` });
      }
    } catch (e) {
      if (resultEl) {
        renderXiaomiMimoAsrError(resultEl, e, `使用ファイル: ${fileName}`);
      }
    } finally {
      restoreButtonLoading(btn, loadingState);
    }
  } catch (e) {
    console.error("open_audio_file_dialog error:", e);
  }
}

function bindXiaomiMimoAsrHandlers(container: ParentNode = document) {
  container.querySelectorAll<HTMLElement>('.accordion-item[data-provider-id="xiaomi_mimo_asr"]').forEach((item) => {
    // 注意: 詳細設定トグルは bindProviderConfigAutoSave() で全プロバイダー共通に登録済み
    // ここでは重複登録しない

    // 接続・認識テスト（同梱音声）
    item.querySelectorAll<HTMLButtonElement>(".btn-mimo-asr-builtin-test").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await runXiaomiMimoAsrBuiltinTest(item, btn);
      });
    });

    // 別の音声ファイルで試す（詳細設定内）
    item.querySelectorAll<HTMLButtonElement>(".btn-mimo-asr-select-file").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await runXiaomiMimoAsrFileTest(item, btn);
      });
    });

    // Base URL変更時に接続確認状態を無効化
    item.querySelectorAll<HTMLInputElement>('[data-field="base-url"]').forEach((input) => {
      input.addEventListener("change", () => {
        invalidateXiaomiMimoAsrVerification(item);
      });
    });
  });
}

async function runGoogleOAuthLogin(
  item: HTMLElement,
  btn: HTMLButtonElement,
  command: "google_auth_login" | "google_auth_switch_account",
  forceConsent: boolean = false,
): Promise<void> {
  const originalHtml = btn.innerHTML;
  btn.innerHTML = '<span class="material-symbols-outlined spin">login</span> ブラウザーで認証中...';
  btn.disabled = true;
  const authErrorEl = item.querySelector<HTMLElement>('[data-field="auth-error"]');
  if (authErrorEl) authErrorEl.style.display = "none";

  try {
    const status = await invokeTauri<GoogleAuthStatus>(command, { forceConsent });
    applyAndSyncGoogleAuthStatus(item, status);
    const advancedContent = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
    if (status.state === "connected" && advancedContent && !advancedContent.hidden) {
      await loadGoogleSttProjects(item);
    }
    if (shouldAutoRunDefaultOnboarding(currentGoogleAuthStatus, attemptedOnboardingSessionIds)) {
      await runGoogleDefaultOnboarding(item);
    }
  } catch (e) {
    const parsed = parseGoogleApiError(e);
    if (authErrorEl) {
      authErrorEl.textContent = parsed.isUserCancel
        ? "ログインがキャンセルされました。"
        : formatGoogleSttErrorMessage(e);
      authErrorEl.style.display = "";
    }
    const retryConsentBtn = item.querySelector<HTMLButtonElement>(".btn-google-auth-retry-consent");
    if (retryConsentBtn) {
      retryConsentBtn.hidden = parsed.kind !== "oauth_refresh_token_missing";
    }
    // Keep existing active account (if any) intact on pre-commit failure!
    const latest = await invokeTauri<GoogleAuthStatus>("google_auth_get_status").catch(() => null);
    if (latest) {
      applyAndSyncGoogleAuthStatus(item, latest);
    }
  } finally {
    btn.innerHTML = originalHtml;
    btn.disabled = false;
  }
}

// ---- Google STT: common display functions ----

type GoogleSttRecognizeResult = {
  transcript: string;
  segments: Array<{
    transcript: string;
    confidence?: number;
    languageCode?: string;
  }>;
};

function renderGoogleSttRecognitionSuccess(
  resultEl: HTMLElement,
  result: GoogleSttRecognizeResult,
  context: { sourceLabel: string; languageCode?: string; model: string },
): void {
  const lines: string[] = ["✓ API接続と音声認識に成功しました", "", `認識結果:`];
  lines.push(result.transcript || "(空の文字起こし)");
  lines.push("");
  lines.push(`音声: ${context.sourceLabel}`);
  if (context.languageCode) lines.push(`認識言語: ${context.languageCode}`);
  if (result.segments.length > 0) {
    for (const seg of result.segments) {
      if (seg.confidence != null) {
        lines.push(`信頼度: ${(seg.confidence * 100).toFixed(1)}%`);
        break;
      }
    }
  }
  lines.push(`モデル: ${context.model}`);
  resultEl.textContent = lines.join("\n");
  resultEl.style.display = "block";
}

const attemptedOnboardingSessionIds = new Set<string>();
let activeOnboardingRunSeq = 0;

function hideGoogleOnboardingPanels(item: HTMLElement): void {
  const statusPanel = item.querySelector<HTMLElement>('[data-field="onboarding-status-panel"]');
  const actionPanel = item.querySelector<HTMLElement>('[data-field="onboarding-action-panel"]');
  if (statusPanel) statusPanel.hidden = true;
  if (actionPanel) actionPanel.hidden = true;
}

function setGoogleOnboardingBusy(item: HTMLElement, busy: boolean, statusText?: string): void {
  const statusPanel = item.querySelector<HTMLElement>('[data-field="onboarding-status-panel"]');
  const statusTextEl = item.querySelector<HTMLElement>('[data-field="onboarding-status-text"]');
  if (statusPanel) {
    statusPanel.hidden = !busy;
  }
  if (statusTextEl && statusText) {
    statusTextEl.textContent = statusText;
  }
  const controls = item.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(
    ".btn-google-auth-login, .btn-google-auth-switch, .btn-google-stt-builtin-test",
  );
  controls.forEach((el) => {
    if (busy) {
      el.dataset.onboardingPrevDisabled = String(el.disabled);
      el.disabled = true;
    } else if (el.dataset.onboardingPrevDisabled !== undefined) {
      el.disabled = el.dataset.onboardingPrevDisabled === "true";
      delete el.dataset.onboardingPrevDisabled;
    }
  });
}

function showGoogleOnboardingActionPanel(
  item: HTMLElement,
  opts: {
    title: string;
    reason: string;
    email?: string;
    projectId?: string;
    requiredPermission?: string;
    showRetry?: boolean;
    showSwitchAccount?: boolean;
  },
): void {
  const panel = item.querySelector<HTMLElement>('[data-field="onboarding-action-panel"]');
  if (!panel) return;
  const titleEl = panel.querySelector<HTMLElement>('[data-field="onboarding-action-title"]');
  const reasonEl = panel.querySelector<HTMLElement>('[data-field="onboarding-action-reason"]');
  const metaEl = panel.querySelector<HTMLElement>('[data-field="onboarding-action-meta"]');
  const retryBtn = panel.querySelector<HTMLButtonElement>(".btn-google-onboarding-retry");
  const switchBtn = panel.querySelector<HTMLButtonElement>(".btn-google-onboarding-switch");
  if (titleEl) titleEl.textContent = opts.title;
  if (reasonEl) reasonEl.textContent = opts.reason;
  const metaParts: string[] = [];
  if (opts.email) metaParts.push(`アカウント: ${opts.email}`);
  if (opts.projectId) metaParts.push(`対象Project: ${opts.projectId}`);
  if (opts.requiredPermission) metaParts.push(`必要な権限: ${opts.requiredPermission}`);
  if (metaEl) {
    metaEl.textContent = metaParts.join(" / ");
    metaEl.hidden = metaParts.length === 0;
  }
  if (retryBtn) retryBtn.hidden = !opts.showRetry;
  if (switchBtn) switchBtn.hidden = !opts.showSwitchAccount;
  panel.hidden = false;
}

async function runGoogleDefaultOnboarding(
  item: HTMLElement,
  opts: {
    enableSpeechApiIfNeeded?: boolean;
    allowRetrySameSession?: boolean;
    confirmContext?: PendingSpeechApiEnableContext;
  } = {},
): Promise<void> {
  const snapshot = currentGoogleAuthStatus;
  if (!snapshot || snapshot.state !== "connected") return;
  const authSessionId = snapshot.authSessionId ?? "";
  if (!opts.allowRetrySameSession && authSessionId && attemptedOnboardingSessionIds.has(authSessionId)) {
    return;
  }
  const targetProject = opts.confirmContext?.projectId || snapshot.defaultProjectId?.trim() || "";
  if (!targetProject) return;

  if (authSessionId) {
    attemptedOnboardingSessionIds.add(authSessionId);
  }
  const runSeq = ++activeOnboardingRunSeq;
  const capturedIdentity = {
    authGeneration: snapshot.authGeneration,
    authSessionId,
    sub: snapshot.sub,
    oauthClientIdFingerprint: snapshot.oauthClientIdFingerprint,
  };

  hideGoogleOnboardingPanels(item);
  hideSpeechApiPanels(item);
  setGoogleOnboardingBusy(
    item,
    true,
    opts.enableSpeechApiIfNeeded
      ? `Google Cloudを準備しています（${snapshot.email || ""} / ${targetProject}: API有効化と接続確認中…）`
      : `Google Cloudを準備しています（${snapshot.email || ""} / ${targetProject}: 接続確認中…）`,
  );

  try {
    const res = await invokeTauri<GoogleOnboardingResult>("google_auth_complete_onboarding", {
      input: opts.enableSpeechApiIfNeeded && opts.confirmContext
        ? {
            enableSpeechApiIfNeeded: true,
            expectedAuthSessionId: opts.confirmContext.authSessionId ?? capturedIdentity.authSessionId,
            expectedAuthGeneration: opts.confirmContext.authGeneration,
            expectedSub: opts.confirmContext.sub,
            expectedOauthClientIdFingerprint: opts.confirmContext.oauthClientIdFingerprint,
            expectedProjectId: opts.confirmContext.projectId,
          }
        : { enableSpeechApiIfNeeded: false },
    });

    const latest = currentGoogleAuthStatus;
    if (
      runSeq !== activeOnboardingRunSeq ||
      !latest ||
      latest.state !== "connected" ||
      (latest.authSessionId ?? "") !== capturedIdentity.authSessionId ||
      (latest.sub ?? "") !== (capturedIdentity.sub ?? "") ||
      latest.oauthClientIdFingerprint !== capturedIdentity.oauthClientIdFingerprint ||
      latest.projectSource === "user_selected"
    ) {
      return;
    }

    setGoogleOnboardingBusy(item, false);
    applyAndSyncGoogleAuthStatus(item, res.status);

    const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]');
    switch (res.outcome) {
      case "ready":
      case "already_ready_user_project": {
        hideGoogleOnboardingPanels(item);
        if (resultEl) {
          resultEl.textContent = `✓ 利用可能: ${res.email || res.status.email || ""} / Project: ${res.projectId || res.status.projectId || ""}`;
          resultEl.style.display = "block";
        }
        break;
      }
      case "needs_api_enable_consent": {
        const pid = res.consumerProject || res.projectId || targetProject;
        showSpeechApiEnableConfirmPanel(item, pid, {
          authGeneration: res.authGeneration,
          sub: res.sub,
          oauthClientIdFingerprint: res.oauthClientIdFingerprint,
          authSessionId: res.authSessionId,
          mode: "onboarding",
        });
        break;
      }
      case "project_access_denied":
        showGoogleOnboardingActionPanel(item, {
          title: "既定の Google Cloud プロジェクトにアクセスできません（利用者対応が必要）",
          reason: res.message,
          email: res.email || res.status.email,
          projectId: res.projectId || targetProject,
          requiredPermission: res.requiredPermission,
          showRetry: true,
          showSwitchAccount: true,
        });
        break;
      case "workspace_denied":
        showGoogleOnboardingActionPanel(item, {
          title: "Google Workspace 管理ポリシーにより利用できません（利用者対応が必要）",
          reason: res.message,
          email: res.email || res.status.email,
          projectId: res.projectId || targetProject,
          showSwitchAccount: true,
        });
        break;
      case "billing_or_quota_error":
        showGoogleOnboardingActionPanel(item, {
          title: "課金設定または利用上限を確認してください（利用者対応が必要）",
          reason: res.message,
          email: res.email || res.status.email,
          projectId: res.projectId || targetProject,
          showRetry: true,
          showSwitchAccount: true,
        });
        break;
      case "network_or_timeout":
        showGoogleOnboardingActionPanel(item, {
          title: "接続確認がタイムアウトまたは通信エラーになりました",
          reason: res.message,
          email: res.email || res.status.email,
          projectId: res.projectId || targetProject,
          showRetry: true,
          showSwitchAccount: false,
        });
        break;
      case "reauth_required":
        showGoogleOnboardingActionPanel(item, {
          title: "Googleアカウントの再認証が必要です",
          reason: res.message,
          email: res.email || res.status.email,
          projectId: res.projectId || targetProject,
          showRetry: false,
          showSwitchAccount: true,
        });
        break;
      case "configuration_error":
        showGoogleOnboardingActionPanel(item, {
          title: "アプリの Google Cloud 設定が不完全です",
          reason: res.message,
          showRetry: false,
          showSwitchAccount: false,
        });
        break;
      case "cancelled_or_stale":
        hideGoogleOnboardingPanels(item);
        break;
      default:
        showGoogleOnboardingActionPanel(item, {
          title: "Google Cloud の準備を完了できませんでした",
          reason: res.message,
          email: res.email || res.status.email,
          projectId: res.projectId || targetProject,
          showRetry: true,
          showSwitchAccount: true,
        });
        break;
    }
  } catch (e) {
    setGoogleOnboardingBusy(item, false);
    const latest = currentGoogleAuthStatus;
    if (
      runSeq !== activeOnboardingRunSeq ||
      !latest ||
      latest.state !== "connected" ||
      (latest.authSessionId ?? "") !== capturedIdentity.authSessionId
    ) {
      return;
    }
    showGoogleOnboardingActionPanel(item, {
      title: "Google Cloud の準備に失敗しました",
      reason: formatGoogleSttErrorMessage(e),
      email: latest.email,
      projectId: targetProject,
      showRetry: true,
      showSwitchAccount: true,
    });
  } finally {
    if (runSeq === activeOnboardingRunSeq) {
      setGoogleOnboardingBusy(item, false);
    }
  }
}

interface PendingSpeechApiEnableContext {
  projectId: string;
  authGeneration: number;
  sub?: string;
  oauthClientIdFingerprint: string;
  authSessionId?: string;
  mode: "manual" | "onboarding";
}

let pendingSpeechApiEnableContext: PendingSpeechApiEnableContext | null = null;

function clearPendingSpeechApiEnableContext(): void {
  pendingSpeechApiEnableContext = null;
}

function isPendingSpeechApiEnableContextCurrent(
  status: GoogleAuthStatus | null,
  ctx: PendingSpeechApiEnableContext | null,
): boolean {
  if (!ctx || !status || status.state !== "connected") return false;
  if (ctx.mode === "onboarding") {
    const defaultPid = status.defaultProjectId?.trim() || "";
    return (
      defaultPid !== "" &&
      defaultPid === ctx.projectId &&
      !status.projectVerified &&
      status.projectSource !== "user_selected" &&
      (status.authSessionId ?? "") === (ctx.authSessionId ?? "") &&
      status.authGeneration === ctx.authGeneration &&
      (status.sub ?? "") === (ctx.sub ?? "") &&
      status.oauthClientIdFingerprint === ctx.oauthClientIdFingerprint
    );
  }
  const currentProjectId = status.projectId?.trim() || "";
  return (
    currentProjectId !== "" &&
    currentProjectId === ctx.projectId &&
    status.authGeneration === ctx.authGeneration &&
    (status.sub ?? "") === (ctx.sub ?? "") &&
    status.oauthClientIdFingerprint === ctx.oauthClientIdFingerprint
  );
}

function hideSpeechApiPanels(item: HTMLElement): void {
  clearPendingSpeechApiEnableContext();
  const confirmPanel = item.querySelector<HTMLElement>('[data-field="api-enable-confirm-panel"]');
  const fallbackPanel = item.querySelector<HTMLElement>('[data-field="api-fallback-panel"]');
  if (confirmPanel) {
    confirmPanel.hidden = true;
    delete confirmPanel.dataset.confirmProjectId;
    delete confirmPanel.dataset.confirmAuthGeneration;
    delete confirmPanel.dataset.confirmSub;
    delete confirmPanel.dataset.confirmOauthClientIdFingerprint;
    delete confirmPanel.dataset.confirmMode;
    delete confirmPanel.dataset.confirmAuthSessionId;
  }
  if (fallbackPanel) fallbackPanel.hidden = true;
}

function showSpeechApiEnableConfirmPanel(
  item: HTMLElement,
  projectId: string,
  meta?: {
    authGeneration: number;
    sub?: string;
    oauthClientIdFingerprint: string;
    authSessionId?: string;
    mode?: "manual" | "onboarding";
  },
): void {
  hideSpeechApiPanels(item);
  const snapshot = currentGoogleAuthStatus;
  const mode = meta?.mode ?? "manual";
  const resolvedMeta =
    meta ??
    (snapshot && snapshot.state === "connected"
      ? {
          authGeneration: snapshot.authGeneration,
          sub: snapshot.sub,
          oauthClientIdFingerprint: snapshot.oauthClientIdFingerprint,
          authSessionId: snapshot.authSessionId,
          mode: "manual" as const,
        }
      : null);
  const normalizedProjectId = projectId.trim();
  const expectedSnapshotProject =
    mode === "onboarding"
      ? snapshot?.defaultProjectId?.trim()
      : snapshot?.projectId?.trim();
  if (
    !resolvedMeta ||
    !normalizedProjectId ||
    !snapshot ||
    snapshot.state !== "connected" ||
    expectedSnapshotProject !== normalizedProjectId ||
    snapshot.authGeneration !== resolvedMeta.authGeneration ||
    (snapshot.sub ?? "") !== (resolvedMeta.sub ?? "") ||
    snapshot.oauthClientIdFingerprint !== resolvedMeta.oauthClientIdFingerprint ||
    (mode === "onboarding" &&
      (snapshot.authSessionId ?? "") !== (resolvedMeta.authSessionId ?? ""))
  ) {
    return;
  }
  pendingSpeechApiEnableContext = {
    projectId: normalizedProjectId,
    authGeneration: resolvedMeta.authGeneration,
    sub: resolvedMeta.sub,
    oauthClientIdFingerprint: resolvedMeta.oauthClientIdFingerprint,
    authSessionId: resolvedMeta.authSessionId ?? snapshot.authSessionId,
    mode,
  };
  const confirmPanel = item.querySelector<HTMLElement>('[data-field="api-enable-confirm-panel"]');
  const projectEl = confirmPanel?.querySelector<HTMLElement>('[data-field="enable-target-project"]');
  const serviceEl = confirmPanel?.querySelector<HTMLElement>('[data-field="enable-target-service"]');
  if (projectEl) projectEl.textContent = normalizedProjectId;
  if (serviceEl) serviceEl.textContent = "speech.googleapis.com";
  if (confirmPanel) {
    confirmPanel.dataset.confirmProjectId = normalizedProjectId;
    confirmPanel.dataset.confirmAuthGeneration = String(resolvedMeta.authGeneration);
    confirmPanel.dataset.confirmSub = resolvedMeta.sub ?? "";
    confirmPanel.dataset.confirmOauthClientIdFingerprint = resolvedMeta.oauthClientIdFingerprint;
    confirmPanel.dataset.confirmMode = mode;
    confirmPanel.dataset.confirmAuthSessionId = resolvedMeta.authSessionId ?? snapshot.authSessionId ?? "";
    confirmPanel.hidden = false;
  }
}

function showSpeechApiFallbackPanel(
  item: HTMLElement,
  opts: {
    title: string;
    reason: string;
    projectId: string;
    requiredPermission?: string;
  },
): void {
  hideSpeechApiPanels(item);
  const panel = item.querySelector<HTMLElement>('[data-field="api-fallback-panel"]');
  if (!panel) return;
  const titleEl = panel.querySelector<HTMLElement>('[data-field="fallback-title"]');
  const reasonEl = panel.querySelector<HTMLElement>('[data-field="fallback-reason"]');
  const projectEl = panel.querySelector<HTMLElement>('[data-field="fallback-project"]');
  const permWrap = panel.querySelector<HTMLElement>('[data-field="fallback-permission-wrap"]');
  const permEl = panel.querySelector<HTMLElement>('[data-field="fallback-permission"]');
  if (titleEl) titleEl.textContent = opts.title;
  if (reasonEl) reasonEl.textContent = opts.reason;
  if (projectEl) projectEl.textContent = opts.projectId;
  if (permWrap && permEl) {
    if (opts.requiredPermission) {
      permEl.textContent = opts.requiredPermission;
      permWrap.hidden = false;
    } else {
      permEl.textContent = "";
      permWrap.hidden = true;
    }
  }
  panel.hidden = false;
}

function renderGoogleSttRecognitionError(
  resultEl: HTMLElement,
  error: unknown,
  sourceLabel: string,
): void {
  const msg = formatGoogleSttErrorMessage(error);
  const safeMsg = msg.length > 500 ? msg.substring(0, 500) + "..." : msg;
  resultEl.textContent =
    `✗ 認識に失敗しました\n\n音声: ${sourceLabel}\nエラー: ${safeMsg}\n\n次の手段: 対象Projectやリージョンを確認して再テストするか、Google Cloud Console で API・権限の状態を確認してください。`;
  resultEl.style.display = "block";
}

function handleGoogleSpeechPreparationError(
  item: HTMLElement,
  projectId: string,
  error: unknown,
  resultEl: HTMLElement | null,
  sourceLabel: string,
  meta?: {
    authGeneration: number;
    sub?: string;
    oauthClientIdFingerprint: string;
  },
): void {
  const parsed = parseGoogleApiError(error);
  if (canPromptSpeechApiEnable(parsed, projectId)) {
    showSpeechApiEnableConfirmPanel(item, projectId, meta);
    return;
  }

  switch (parsed.kind) {
    case "speech_api_disabled":
      showSpeechApiFallbackPanel(item, {
        title: "Speech-to-Text API の有効化先を自動特定できませんでした",
        reason:
          "Googleの応答から有効化対象Projectの一致を確認できなかったため、自動有効化を行いませんでした。Consoleで確認するか「状態を再確認」を実行してください。",
        projectId,
      });
      return;
    case "service_usage_permission_denied":
      showSpeechApiFallbackPanel(item, {
        title: "APIを有効化する権限が不足しています",
        reason: parsed.message,
        projectId,
        requiredPermission: "serviceusage.services.enable",
      });
      return;
    case "service_usage_api_disabled":
      showSpeechApiFallbackPanel(item, {
        title: "Service Usage API が無効です",
        reason: parsed.message,
        projectId,
      });
      return;
    case "oauth_admin_policy_enforced":
      showSpeechApiFallbackPanel(item, {
        title: "Workspace管理ポリシーにより制限されています",
        reason: parsed.message,
        projectId,
      });
      return;
    case "oauth_scope_not_granted":
      showSpeechApiFallbackPanel(item, {
        title: "OAuth認証スコープが不足しています",
        reason: parsed.message,
        projectId,
      });
      return;
    case "service_usage_operation_timeout":
      showSpeechApiFallbackPanel(item, {
        title: "API有効化の結果を確認中です（タイムアウト）",
        reason: parsed.message,
        projectId,
      });
      return;
    case "service_usage_operation_failed":
      showSpeechApiFallbackPanel(item, {
        title: "API有効化に失敗しました",
        reason: parsed.message,
        projectId,
      });
      return;
    default:
      if (resultEl) renderGoogleSttRecognitionError(resultEl, error, sourceLabel);
  }
}

async function runSpeechApiEnablementAndRetest(
  item: HTMLElement,
  btn: HTMLButtonElement,
): Promise<void> {
  const snapshot = currentGoogleAuthStatus;
  const confirmPanel = item.querySelector<HTMLElement>('[data-field="api-enable-confirm-panel"]');
  const panelProjectId = confirmPanel?.dataset.confirmProjectId?.trim() || "";
  const panelGenRaw = confirmPanel?.dataset.confirmAuthGeneration;
  const panelSub = confirmPanel?.dataset.confirmSub ?? "";
  const panelFingerprint = confirmPanel?.dataset.confirmOauthClientIdFingerprint ?? "";
  const ctx = pendingSpeechApiEnableContext;
  const matchesDom =
    !!confirmPanel &&
    !confirmPanel.hidden &&
    !!ctx &&
    panelProjectId === ctx.projectId &&
    panelGenRaw === String(ctx.authGeneration) &&
    panelSub === (ctx.sub ?? "") &&
    panelFingerprint === ctx.oauthClientIdFingerprint;

  const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]');

  if (!matchesDom || !isPendingSpeechApiEnableContextCurrent(snapshot, ctx)) {
    hideSpeechApiPanels(item);
    const currentProjectId = snapshot?.projectId?.trim() || "";
    if (resultEl) {
      resultEl.textContent = currentProjectId
        ? `Projectまたは認証状態が変更されたため、確認パネルを閉じました。現在のProject（${currentProjectId}）で再度「準備して接続テスト」を実行してください。`
        : "Projectまたは認証状態が変更されたため、確認パネルを閉じました。Projectを選択して再度「準備して接続テスト」を実行してください。";
      resultEl.style.display = "block";
    }
    return;
  }

  if (ctx?.mode === "onboarding" && matchesDom && isPendingSpeechApiEnableContextCurrent(snapshot, ctx)) {
    const onboardingCtx = { ...ctx };
    await runGoogleDefaultOnboarding(item, {
      enableSpeechApiIfNeeded: true,
      allowRetrySameSession: true,
      confirmContext: onboardingCtx,
    });
    return;
  }

  const projectId = ctx.projectId;
  const capturedMeta = {
    authGeneration: ctx.authGeneration,
    sub: ctx.sub,
    oauthClientIdFingerprint: ctx.oauthClientIdFingerprint,
  };

  const originalText = btn.textContent || "有効化してテストを続行";
  btn.disabled = true;
  btn.textContent = "有効化中…";
  if (resultEl) {
    resultEl.textContent = `Project ${projectId} で speech.googleapis.com を有効化しています…`;
    resultEl.style.display = "block";
  }

  try {
    const res = await invokeTauri<EnableSpeechApiResult>("google_stt_enable_speech_api", {
      projectId,
      confirmed: true,
    });
    if (
      !isGoogleAuthResponseCurrent(currentGoogleAuthStatus, {
        authGeneration: res.authGeneration ?? capturedMeta.authGeneration,
        sub: res.sub ?? capturedMeta.sub,
        oauthClientIdFingerprint:
          res.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
      }) ||
      currentGoogleAuthStatus?.projectId?.trim() !== projectId
    ) {
      return;
    }

    hideSpeechApiPanels(item);
    const builtinBtn = item.querySelector<HTMLElement>(".btn-google-stt-builtin-test");
    if (builtinBtn) {
      await runBuiltinTest(item, builtinBtn);
    }
  } catch (e) {
    const parsed = parseGoogleApiError(e);
    if (
      !isGoogleAuthResponseCurrent(currentGoogleAuthStatus, {
        authGeneration: parsed.authGeneration ?? capturedMeta.authGeneration,
        sub: parsed.sub ?? capturedMeta.sub,
        oauthClientIdFingerprint:
          parsed.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
      }) ||
      currentGoogleAuthStatus?.projectId?.trim() !== projectId
    ) {
      return;
    }
    if (resultEl) {
      resultEl.style.display = "none";
      resultEl.textContent = "";
    }
    handleGoogleSpeechPreparationError(item, projectId, e, resultEl, "同梱テスト音声", capturedMeta);
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

async function recheckSpeechApiStateAndContinue(
  item: HTMLElement,
  btn: HTMLButtonElement,
): Promise<void> {
  const snapshot = currentGoogleAuthStatus;
  const projectId = snapshot?.projectId?.trim() || "";
  if (!snapshot || snapshot.state !== "connected" || !projectId) {
    return;
  }
  const capturedMeta = {
    authGeneration: snapshot.authGeneration,
    sub: snapshot.sub,
    oauthClientIdFingerprint: snapshot.oauthClientIdFingerprint,
  };

  const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]');
  const originalText = btn.textContent || "状態を再確認";
  btn.disabled = true;
  btn.textContent = "確認中…";

  try {
    const res = await invokeTauri<SpeechApiEnableStateResult>(
      "google_stt_check_speech_api_state",
      { projectId },
    );
    if (
      !isGoogleAuthResponseCurrent(currentGoogleAuthStatus, {
        authGeneration: res.authGeneration ?? capturedMeta.authGeneration,
        sub: res.sub ?? capturedMeta.sub,
        oauthClientIdFingerprint:
          res.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
      }) ||
      currentGoogleAuthStatus?.projectId?.trim() !== projectId
    ) {
      return;
    }

    if (res.state === "ENABLED") {
      hideSpeechApiPanels(item);
      const builtinBtn = item.querySelector<HTMLElement>(".btn-google-stt-builtin-test");
      if (builtinBtn) {
        await runBuiltinTest(item, builtinBtn);
      }
    } else if (res.state === "DISABLED") {
      showSpeechApiEnableConfirmPanel(item, projectId, capturedMeta);
    } else {
      showSpeechApiFallbackPanel(item, {
        title: "Speech-to-Text API の状態を確認できませんでした",
        reason: `Googleから返されたAPI状態が不明（${res.state || "空"}）のため、自動有効化を行いませんでした。「準備して接続テスト」を直接試すか、Google Cloud Consoleで確認してください。`,
        projectId,
      });
    }
  } catch (e) {
    const parsed = parseGoogleApiError(e);
    if (
      !isGoogleAuthResponseCurrent(currentGoogleAuthStatus, {
        authGeneration: parsed.authGeneration ?? capturedMeta.authGeneration,
        sub: parsed.sub ?? capturedMeta.sub,
        oauthClientIdFingerprint:
          parsed.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
      }) ||
      currentGoogleAuthStatus?.projectId?.trim() !== projectId
    ) {
      return;
    }
    // State lookup failure must NOT claim the API is disabled: show permission/fallback info and allow direct test.
    if (
      parsed.kind === "service_usage_permission_denied" ||
      parsed.kind === "service_usage_api_disabled" ||
      parsed.kind === "oauth_admin_policy_enforced" ||
      parsed.kind === "oauth_scope_not_granted"
    ) {
      showSpeechApiFallbackPanel(item, {
        title:
          parsed.kind === "oauth_scope_not_granted"
            ? "OAuth認証スコープが不足しています（「準備して接続テスト」も試せます）"
            : "API状態を確認できませんでした（「準備して接続テスト」を直接試せます）",
        reason: parsed.message,
        projectId,
        requiredPermission:
          parsed.kind === "service_usage_permission_denied"
            ? "serviceusage.services.get"
            : undefined,
      });
    } else if (resultEl) {
      renderGoogleSttRecognitionError(resultEl, e, "同梱テスト音声");
    }
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

// ---- Google STT: builtin test ----

async function runBuiltinTest(item: HTMLElement, btn: HTMLElement): Promise<void> {
  const snapshot = currentGoogleAuthStatus;
  if (!snapshot || snapshot.state !== "connected") {
    await showAppDialog({ title: "Google未接続", message: "Googleアカウントにログインしてください。", type: "error" });
    return;
  }
  const projectId = snapshot.projectId?.trim() || "";
  if (!projectId) {
    await showAppDialog({ title: "プロジェクト未確定", message: "Google Cloud プロジェクトを選択または入力して「このProjectを使う」を押してください。", type: "error" });
    return;
  }

  const capturedMeta = {
    authGeneration: snapshot.authGeneration,
    sub: snapshot.sub,
    oauthClientIdFingerprint: snapshot.oauthClientIdFingerprint,
  };
  const location = item.querySelector<HTMLSelectElement>('[data-field="location"]')?.value || "us-central1";

  hideSpeechApiPanels(item);
  const originalHtml = btn.innerHTML;
  btn.innerHTML = '<span class="material-symbols-outlined spin">mic</span> 準備・認識テスト中…';
  (btn as HTMLButtonElement).disabled = true;

  const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]');
  if (resultEl) { resultEl.style.display = "none"; resultEl.textContent = ""; }

  try {
    const result = await invokeTauri<GoogleSttRecognizeResult & {
      authGeneration?: number;
      sub?: string;
      oauthClientIdFingerprint?: string;
    }>(
      "google_stt_run_builtin_test",
      { input: { projectId, location } },
    );
    if (
      !isGoogleAuthResponseCurrent(currentGoogleAuthStatus, {
        authGeneration: result.authGeneration ?? capturedMeta.authGeneration,
        sub: result.sub ?? capturedMeta.sub,
        oauthClientIdFingerprint: result.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
      }) ||
      currentGoogleAuthStatus?.projectId?.trim() !== projectId
    ) {
      return;
    }
    const latest = await invokeTauri<GoogleAuthStatus>("google_auth_get_status").catch(() => null);
    if (
      !latest ||
      !isGoogleAuthResponseCurrent(latest, capturedMeta) ||
      latest.projectId?.trim() !== projectId ||
      !isGoogleAuthResponseCurrent(currentGoogleAuthStatus, capturedMeta) ||
      currentGoogleAuthStatus?.projectId?.trim() !== projectId
    ) {
      return;
    }
    if (resultEl) {
      renderGoogleSttRecognitionSuccess(resultEl, result, {
        sourceLabel: "同梱テスト音声",
        languageCode: "ja-JP",
        model: "chirp_2",
      });
    }
    applyAndSyncGoogleAuthStatus(item, latest);
  } catch (e) {
    console.error("google_stt_run_builtin_test error:", e);
    const parsed = parseGoogleApiError(e);
    if (
      !isGoogleAuthResponseCurrent(currentGoogleAuthStatus, {
        authGeneration: parsed.authGeneration ?? capturedMeta.authGeneration,
        sub: parsed.sub ?? capturedMeta.sub,
        oauthClientIdFingerprint: parsed.oauthClientIdFingerprint ?? capturedMeta.oauthClientIdFingerprint,
      }) ||
      currentGoogleAuthStatus?.projectId?.trim() !== projectId
    ) {
      return;
    }
    handleGoogleSpeechPreparationError(item, projectId, e, resultEl, "同梱テスト音声", capturedMeta);
    const configuredState = getGoogleSttConfiguredState(item);
    setGoogleSttStatus(item, configuredState === "configured" ? "error" : "unconfigured", (el, label) => setStatusBadge(el, label as "未設定" | "設定済み" | "接続確認済み" | "接続エラー"));
  } finally {
    btn.innerHTML = originalHtml;
    (btn as HTMLButtonElement).disabled = false;
  }
}

// ---- Ollama Settings Page ----

async function loadOllamaSettings(navGeneration?: number, container: ParentNode = document): Promise<boolean> {
  if (navGeneration !== undefined && navGeneration !== navigationGeneration) return false;
  try {
    const settings = await invokeTauri<SavedAppSettings>("load_api_settings");
    if (navGeneration !== undefined && navGeneration !== navigationGeneration) return false;

    const targetContainer = container instanceof HTMLElement && container.id === "subpage-settings-ollama"
      ? container
      : container.querySelector<HTMLElement>("#subpage-settings-ollama") ?? container;

    const item = targetContainer.querySelector<HTMLElement>(".accordion-item[data-provider-id='ollama']");
    if (!item) return true;

    const saved = settings.providers["ollama"];
    ollamaSavedOptionsCache = { ...(saved?.options ?? {}) };

    const baseUrlInput = item.querySelector<HTMLInputElement>('[data-field="base-url"]');
    if (baseUrlInput) {
      const baseUrl = saved?.base_url?.trim() || "http://localhost:11434";
      baseUrlInput.value = baseUrl;
    }

    const timeoutInput = item.querySelector<HTMLInputElement>('[data-field="timeout-secs"]');
    if (timeoutInput) {
      const parsedTimeout = parseOllamaTimeoutSecs(saved?.options?.timeout_secs);
      timeoutInput.value = parsedTimeout !== undefined ? String(parsedTimeout) : "";
    }

    const modelSelect = item.querySelector<HTMLSelectElement>('[data-field="model"]');
    const modelManualInput = item.querySelector<HTMLInputElement>('[data-field="model-manual"]');

    if (saved?.default_model) {
      if (modelSelect) {
        const options = Array.from(modelSelect.options);
        const match = options.find(o => o.value === saved.default_model);
        if (!match) {
          const opt = document.createElement("option");
          opt.value = saved.default_model;
          opt.textContent = saved.default_model;
          modelSelect.appendChild(opt);
        }
        modelSelect.value = saved.default_model;
      }
      if (modelManualInput) {
        modelManualInput.value = saved.default_model;
        modelManualInput.style.display = "none";
      }
    }

    const statusBadgeEl = item.querySelector<HTMLElement>("[data-status-badge]");
    if (statusBadgeEl && saved) {
      setStatusBadge(statusBadgeEl, "設定済み");
    }
    return true;
  } catch (e) {
    console.error("Failed to load Ollama settings:", e);
    return false;
  }
}

let ollamaSaveTimer: number | null = null;
let ollamaSaveQueue: Promise<void> = Promise.resolve();
let ollamaMessageTimer: number | null = null;
let ollamaSavedOptionsCache: Record<string, string> = {};

function showOllamaSaveMessage(message: string) {
  const el = document.getElementById("ollamaSaveStatus");
  if (!el) return;
  if (ollamaMessageTimer !== null) {
    window.clearTimeout(ollamaMessageTimer);
  }
  el.textContent = message;
  el.classList.add("visible");
  ollamaMessageTimer = window.setTimeout(() => {
    if (el.isConnected) {
      el.classList.remove("visible");
    }
  }, 2000);
}

async function saveOllamaSettings() {
  const baseUrl = document.getElementById("ollamaBaseUrl") as HTMLInputElement | null;
  const modelSelect = document.getElementById("ollamaModelSelect") as HTMLSelectElement | null;
  const modelManual = document.getElementById("ollamaModelManual") as HTMLInputElement | null;
  const timeoutInput = document.getElementById("ollamaTimeoutSecs") as HTMLInputElement | null;

  const baseUrlValue = baseUrl?.value.trim() ?? "";
  let modelValue = "";
  if (modelSelect) {
    if (modelSelect.value === "__manual__") {
      modelValue = modelManual?.value.trim() ?? "";
    } else {
      modelValue = modelSelect.value;
    }
  }

  const nextOptions: Record<string, string> = { ...ollamaSavedOptionsCache };
  if (timeoutInput) {
    const rawTimeout = timeoutInput.value.trim();
    if (rawTimeout === "") {
      delete nextOptions.timeout_secs;
    } else {
      const parsedTimeout = parseOllamaTimeoutSecs(rawTimeout);
      if (parsedTimeout === undefined) {
        showOllamaSaveMessage(
          `${MIN_OLLAMA_TIMEOUT_SECS}〜${MAX_OLLAMA_TIMEOUT_SECS}秒の整数で入力してください`,
        );
        return;
      }
      nextOptions.timeout_secs = String(parsedTimeout);
    }
  }

  try {
    await invokeTauri("save_provider_config", {
      input: {
        providerId: "ollama",
        envName: null,
        baseUrl: baseUrlValue,
        defaultModel: modelValue || null,
        options: nextOptions,
      }
    });
    ollamaSavedOptionsCache = nextOptions;

    showOllamaSaveMessage("自動保存済み");
    const statusBadgeEl = document.querySelector<HTMLElement>("[data-provider-id='ollama'] [data-status-badge]");
    setStatusBadge(statusBadgeEl, "設定済み");
  } catch (e) {
    console.error("Failed to save Ollama config:", e);
    showOllamaSaveMessage("保存に失敗しました");
  }
}

function scheduleOllamaSave() {
  if (ollamaSaveTimer !== null) {
    window.clearTimeout(ollamaSaveTimer);
  }
  ollamaSaveTimer = window.setTimeout(() => {
    ollamaSaveQueue = ollamaSaveQueue.catch(() => undefined).then(() => saveOllamaSettings());
  }, 300);
}

function bindOllamaAutoSave(container: ParentNode = document) {
  const c = container instanceof HTMLElement ? container : document;
  c.querySelector("#ollamaBaseUrl")?.addEventListener("change", () => { scheduleOllamaSave(); });
  c.querySelector("#ollamaModelSelect")?.addEventListener("change", () => { scheduleOllamaSave(); });
  c.querySelector("#ollamaModelManual")?.addEventListener("change", () => { scheduleOllamaSave(); });
  c.querySelector("#ollamaTimeoutSecs")?.addEventListener("change", () => { scheduleOllamaSave(); });
}

function bindOllamaFetchButton(container: ParentNode = document) {
  container.querySelectorAll<HTMLElement>(".btn-fetch-models").forEach((btn) => {
    if (btn.dataset.providerId !== "ollama") return;
    btn.addEventListener("click", async () => {
      const item = btn.closest(".accordion-item");
      if (!item) return;
      await fetchProviderModels("ollama", item, btn);
    });
  });
}

function bindOllamaTestButton(container: ParentNode = document) {
  const c = container instanceof HTMLElement ? container : document;
  const item = c.querySelector(".accordion-item[data-provider-id='ollama']");
  if (!item) return;
  const btn = item.querySelector<HTMLButtonElement>(".btn-test-send");
  if (!btn) return;

  btn.addEventListener("click", async () => {
    const baseUrl =
      document.querySelector<HTMLInputElement>("#ollamaBaseUrl")?.value.trim() ||
      "http://localhost:11434";

    const originalHtml = btn.innerHTML;
    btn.innerHTML = '<span class="material-symbols-outlined spin">cable</span> テスト中...';
    btn.disabled = true;

    try {
      const result = await invokeTauri<{ version: string; message: string }>(
        "test_connection_ollama",
        { input: { baseUrl } },
      );
      if (!item.isConnected) return;
      setStatusBadge(item.querySelector<HTMLElement>("[data-status-badge]"), "接続確認済み");
      await showAppDialog({ title: "接続テスト", message: result.message, type: "success" });
    } catch (e) {
      console.error("test_connection_ollama error:", e);
      if (!item.isConnected) return;
      const classified = classifyFetchError(e);
      setStatusBadge(item.querySelector<HTMLElement>("[data-status-badge]"), classified.status);
      await showAppDialog({ title: "接続テストに失敗しました", message: classified.message, type: "error" });
    } finally {
      if (item.isConnected) {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
      }
    }
  });
}

let ollamaRuntimeRequestRevision = 0;

function getOllamaBaseUrlValue(container: ParentNode = document): string {
  const input =
    container.querySelector<HTMLInputElement>("#ollamaBaseUrl") ??
    document.querySelector<HTMLInputElement>("#ollamaBaseUrl");
  return input?.value.trim() || "http://localhost:11434";
}

function renderAndBindOllamaRuntime(
  runtimeContainer: HTMLElement,
  rootContainer: ParentNode,
  status: OllamaRuntimeStatus,
): void {
  runtimeContainer.innerHTML = renderOllamaRuntimeCard(status);
  bindOllamaRuntimeButtons(runtimeContainer, rootContainer);
}

async function loadAndRenderOllamaRuntimeStatus(container: ParentNode = document): Promise<OllamaRuntimeStatus | null> {
  const runtimeContainer =
    container.querySelector<HTMLElement>("#ollamaRuntimeContainer") ??
    document.getElementById("ollamaRuntimeContainer");
  if (!runtimeContainer) return null;

  const reqRevision = ++ollamaRuntimeRequestRevision;
  const baseUrl = getOllamaBaseUrlValue(container);

  if (!invokeFn) {
    runtimeContainer.innerHTML = "";
    return null;
  }

  runtimeContainer.innerHTML = renderOllamaRuntimeCard(null);
  try {
    const status = await invokeTauri<OllamaRuntimeStatus>("ollama_runtime_get_status", { baseUrl });
    if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return null;
    renderAndBindOllamaRuntime(runtimeContainer, container, status);
    return status;
  } catch (e) {
    if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return null;
    console.warn("ollama_runtime_get_status error:", e);
    runtimeContainer.innerHTML = "";
    return null;
  }
}

function bindOllamaRuntimeButtons(runtimeContainer: HTMLElement, rootContainer: ParentNode): void {
  const setBusy = (btn: HTMLButtonElement, label: string): (() => void) => {
    const originalHtml = btn.innerHTML;
    const buttons = Array.from(runtimeContainer.querySelectorAll<HTMLButtonElement>("button"));
    const prevDisabled = buttons.map((b) => b.disabled);
    buttons.forEach((b) => {
      b.disabled = true;
    });
    btn.innerHTML = `<span class="material-symbols-outlined spin">progress_activity</span> ${label}`;
    return () => {
      if (btn.isConnected) {
        btn.innerHTML = originalHtml;
      }
      buttons.forEach((b, idx) => {
        if (b.isConnected) {
          b.disabled = prevDisabled[idx];
        }
      });
    };
  };

  runtimeContainer.querySelector<HTMLButtonElement>("[data-ollama-runtime-refresh]")?.addEventListener(
    "click",
    () => {
      void loadAndRenderOllamaRuntimeStatus(rootContainer);
    },
    { once: true },
  );

  runtimeContainer.querySelector<HTMLButtonElement>("[data-ollama-runtime-check-update]")?.addEventListener(
    "click",
    async (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      const reqRevision = ++ollamaRuntimeRequestRevision;
      const restore = setBusy(btn, "確認中…");
      try {
        const status = await invokeTauri<OllamaRuntimeStatus>("ollama_runtime_check_update", {
          baseUrl: getOllamaBaseUrlValue(rootContainer),
        });
        if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return;
        renderAndBindOllamaRuntime(runtimeContainer, rootContainer, status);
      } catch (e) {
        if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return;
        restore();
        await showAppDialog({
          title: "Ollama 更新確認",
          message: `更新確認に失敗しました: ${e}`,
          type: "error",
        });
        void loadAndRenderOllamaRuntimeStatus(rootContainer);
      }
    },
    { once: true },
  );

  const bindInstallOrUpgrade = (selector: string, action: "install" | "upgrade", busyLabel: string, title: string) => {
    runtimeContainer.querySelector<HTMLButtonElement>(selector)?.addEventListener(
      "click",
      async (ev) => {
        const btn = ev.currentTarget as HTMLButtonElement;
        const reqRevision = ++ollamaRuntimeRequestRevision;
        const restore = setBusy(btn, busyLabel);
        try {
          const status = await invokeTauri<OllamaRuntimeStatus>("ollama_runtime_install_or_upgrade", {
            action,
            baseUrl: getOllamaBaseUrlValue(rootContainer),
          });
          if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return;
          renderAndBindOllamaRuntime(runtimeContainer, rootContainer, status);
        } catch (e) {
          if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return;
          restore();
          await showAppDialog({
            title,
            message: `${action === "install" ? "インストール" : "更新"}に失敗しました: ${e}`,
            type: "error",
          });
          void loadAndRenderOllamaRuntimeStatus(rootContainer);
        }
      },
      { once: true },
    );
  };

  bindInstallOrUpgrade("[data-ollama-runtime-install]", "install", "インストール中…", "Ollama インストール");
  bindInstallOrUpgrade("[data-ollama-runtime-upgrade]", "upgrade", "更新中…", "Ollama 更新");

  runtimeContainer.querySelector<HTMLButtonElement>("[data-ollama-runtime-start]")?.addEventListener(
    "click",
    async (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      const reqRevision = ++ollamaRuntimeRequestRevision;
      const restore = setBusy(btn, "起動中…");
      const baseUrl = getOllamaBaseUrlValue(rootContainer);
      try {
        let status = await invokeTauri<OllamaRuntimeStatus>("ollama_runtime_start", { baseUrl });
        if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return;
        renderAndBindOllamaRuntime(runtimeContainer, rootContainer, status);

        if (!status.serviceRunning) {
          const maxAttempts = 10;
          for (let attempt = 0; attempt < maxAttempts; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return;
            status = await invokeTauri<OllamaRuntimeStatus>("ollama_runtime_get_status", { baseUrl });
            if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return;
            renderAndBindOllamaRuntime(runtimeContainer, rootContainer, status);
            if (status.serviceRunning) break;
          }
        }

        if (status.serviceRunning) {
          void loadAndRenderOllamaModels(rootContainer);
          invalidateAndRefreshOllamaModels(rootContainer);
        }
      } catch (e) {
        if (reqRevision !== ollamaRuntimeRequestRevision || !runtimeContainer.isConnected) return;
        restore();
        await showAppDialog({
          title: "Ollama 起動",
          message: `Ollamaの起動に失敗しました: ${e}`,
          type: "error",
        });
        void loadAndRenderOllamaRuntimeStatus(rootContainer);
      }
    },
    { once: true },
  );
}

let ollamaModelsRequestRevision = 0;
let ollamaModelsCatalogCache: OllamaModelCatalogResponse | null = null;
const ollamaModelPullProgressCache = new Map<string, OllamaModelPullProgress>();
const ollamaLatestPullIdByModel = new Map<string, number>();
let ollamaModelPullListenerPromise: Promise<void> | null = null;

async function ensureOllamaModelPullListener(): Promise<void> {
  if (ollamaModelPullListenerPromise || !invokeFn) return;
  ollamaModelPullListenerPromise = (async () => {
    try {
      const { listen } = await import("@tauri-apps/api/event");
      await listen<OllamaModelPullProgress>("ollama-model-pull-progress", (event) => {
        const payload = event.payload;
        if (!payload?.model) return;
        const lastSeenId = ollamaLatestPullIdByModel.get(payload.model) ?? 0;
        if (payload.pullId < lastSeenId) {
          return;
        }
        ollamaLatestPullIdByModel.set(payload.model, payload.pullId);
        const isTerminal =
          payload.phase === "completed" ||
          payload.phase === "cancelled" ||
          payload.phase === "error";
        if (isTerminal) {
          ollamaModelPullProgressCache.delete(payload.model);
          if (
            ollamaModelsCatalogCache &&
            ollamaModelsCatalogCache.activePullId === payload.pullId
          ) {
            ollamaModelsCatalogCache = {
              ...ollamaModelsCatalogCache,
              activePullId: null,
              activePullModel: null,
            };
          }
        } else {
          ollamaModelPullProgressCache.set(payload.model, payload);
          if (ollamaModelsCatalogCache) {
            ollamaModelsCatalogCache = {
              ...ollamaModelsCatalogCache,
              activePullId: payload.pullId,
              activePullModel: payload.model,
            };
          }
        }

        const modelsContainer = document.getElementById("ollamaModelsContainer");
        const ollamaSubpage = document.getElementById("subpage-settings-ollama") ?? document;
        if (modelsContainer && modelsContainer.isConnected && ollamaModelsCatalogCache) {
          renderAndBindOllamaModels(modelsContainer, ollamaSubpage, ollamaModelsCatalogCache);
        }
      });
    } catch (error) {
      ollamaModelPullListenerPromise = null;
      console.warn("Failed to install ollama-model-pull-progress listener:", error);
    }
  })();
  await ollamaModelPullListenerPromise;
}

let ollamaBenchmarkingModel: string | null = null;
const ollamaBenchmarkResultsCache = new Map<string, OllamaModelBenchmarkResult>();

function renderAndBindOllamaModels(
  modelsContainer: HTMLElement,
  rootContainer: ParentNode,
  catalog: OllamaModelCatalogResponse,
): void {
  ollamaModelsCatalogCache = catalog;
  modelsContainer.innerHTML = renderOllamaModelsSection(catalog, ollamaModelPullProgressCache, {
    benchmarkingModel: ollamaBenchmarkingModel,
    benchmarkResults: ollamaBenchmarkResultsCache,
  });
  bindOllamaModelButtons(modelsContainer, rootContainer);
}

function invalidateAndRefreshOllamaModels(rootContainer: ParentNode): void {
  cachedOllamaModels = null;
  ollamaDashboardFetchGeneration++;
  ollamaDashboardFetchInFlightGen = null;
  const item =
    rootContainer.querySelector<HTMLElement>(".accordion-item[data-provider-id='ollama']") ??
    document.querySelector<HTMLElement>(".accordion-item[data-provider-id='ollama']");
  const fetchBtn = item?.querySelector<HTMLElement>(".btn-fetch-models[data-provider-id='ollama']");
  if (item && fetchBtn && item.isConnected) {
    void fetchProviderModels("ollama", item, fetchBtn);
    return;
  }
  const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement | null;
  const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement | null;
  if (modelSelect && (providerSelect?.value || "ollama") === "ollama") {
    void fetchCorrectionModelsForSelect(savedCorrectionModel, true);
  }
}

function refreshOllamaModelSelect(rootContainer: ParentNode): void {
  invalidateAndRefreshOllamaModels(rootContainer);
}

async function loadAndRenderOllamaModels(
  container: ParentNode = document,
): Promise<OllamaModelCatalogResponse | null> {
  const modelsContainer =
    container.querySelector<HTMLElement>("#ollamaModelsContainer") ??
    document.getElementById("ollamaModelsContainer");
  if (!modelsContainer) return null;

  const reqRevision = ++ollamaModelsRequestRevision;
  const baseUrl = getOllamaBaseUrlValue(container);

  if (!invokeFn) {
    modelsContainer.innerHTML = "";
    return null;
  }

  void ensureOllamaModelPullListener();
  modelsContainer.innerHTML = renderOllamaModelsSection(
    ollamaModelsCatalogCache,
    ollamaModelPullProgressCache,
  );
  try {
    const catalog = await invokeTauri<OllamaModelCatalogResponse>("ollama_models_get_catalog", {
      baseUrl,
    });
    if (reqRevision !== ollamaModelsRequestRevision || !modelsContainer.isConnected) return null;
    if (!catalog.activePullModel) {
      ollamaModelPullProgressCache.clear();
    } else if (catalog.activePullId != null) {
      for (const [tag, p] of ollamaModelPullProgressCache.entries()) {
        if (tag !== catalog.activePullModel || p.pullId < catalog.activePullId) {
          ollamaModelPullProgressCache.delete(tag);
        }
      }
    }
    renderAndBindOllamaModels(modelsContainer, container, catalog);
    return catalog;
  } catch (e) {
    if (reqRevision !== ollamaModelsRequestRevision || !modelsContainer.isConnected) return null;
    console.warn("ollama_models_get_catalog error:", e);
    modelsContainer.innerHTML = "";
    return null;
  }
}

function bindOllamaModelButtons(modelsContainer: HTMLElement, rootContainer: ParentNode): void {
  modelsContainer.querySelectorAll<HTMLButtonElement>("[data-ollama-model-pull]").forEach((btn) => {
    btn.addEventListener(
      "click",
      async () => {
        const model = btn.dataset.ollamaModelPull;
        if (!model) return;
        const baseUrl = getOllamaBaseUrlValue(rootContainer);
        await ensureOllamaModelPullListener();
        if (ollamaModelsCatalogCache) {
          ollamaModelsCatalogCache = {
            ...ollamaModelsCatalogCache,
            activePullModel: model,
          };
          renderAndBindOllamaModels(modelsContainer, rootContainer, ollamaModelsCatalogCache);
        } else {
          btn.disabled = true;
        }
        try {
          const result = await invokeTauri<OllamaModelPullResult>("ollama_model_pull", {
            model,
            baseUrl,
          });
          ollamaModelPullProgressCache.delete(model);
          if (modelsContainer.isConnected) {
            renderAndBindOllamaModels(modelsContainer, rootContainer, result.catalog);
          }
          if (result.outcome === "completed") {
            refreshOllamaModelSelect(rootContainer);
            await showAppDialog({
              title: "モデルダウンロード",
              message: `${model} のダウンロードが完了しました。`,
              type: "success",
            });
          }
        } catch (e) {
          ollamaModelPullProgressCache.delete(model);
          await showAppDialog({
            title: "モデルダウンロード",
            message: `${model} のダウンロードに失敗しました: ${e}`,
            type: "error",
          });
          void loadAndRenderOllamaModels(rootContainer);
        }
      },
      { once: true },
    );
  });

  modelsContainer.querySelectorAll<HTMLButtonElement>("[data-ollama-model-cancel]").forEach((btn) => {
    btn.addEventListener(
      "click",
      async () => {
        const model = btn.dataset.ollamaModelCancel;
        if (!model) return;
        btn.disabled = true;
        try {
          await invokeTauri<boolean>("ollama_model_pull_cancel", { model });
        } catch (e) {
          if (btn.isConnected) btn.disabled = false;
          await showAppDialog({
            title: "ダウンロードキャンセル",
            message: `キャンセル要求に失敗しました: ${e}`,
            type: "error",
          });
        }
      },
      { once: true },
    );
  });

  modelsContainer.querySelectorAll<HTMLButtonElement>("[data-ollama-model-delete]").forEach((btn) => {
    btn.addEventListener(
      "click",
      async () => {
        const model = btn.dataset.ollamaModelDelete;
        if (!model) return;
        const confirmed = await showAppConfirm({
          title: "モデルの削除",
          message: `${model} をローカルの Ollama から削除します。よろしいですか？`,
          confirmText: "削除",
          variant: "danger",
        });
        if (!confirmed) {
          if (modelsContainer.isConnected && ollamaModelsCatalogCache) {
            renderAndBindOllamaModels(modelsContainer, rootContainer, ollamaModelsCatalogCache);
          }
          return;
        }
        const baseUrl = getOllamaBaseUrlValue(rootContainer);
        btn.disabled = true;
        try {
          const catalog = await invokeTauri<OllamaModelCatalogResponse>("ollama_model_delete", {
            model,
            baseUrl,
          });
          if (modelsContainer.isConnected) {
            renderAndBindOllamaModels(modelsContainer, rootContainer, catalog);
          }
          refreshOllamaModelSelect(rootContainer);
          await showAppDialog({
            title: "モデルの削除",
            message: `${model} を削除しました。`,
            type: "success",
          });
        } catch (e) {
          await showAppDialog({
            title: "モデルの削除",
            message: `${model} の削除に失敗しました: ${e}`,
            type: "error",
          });
          void loadAndRenderOllamaModels(rootContainer);
        }
      },
      { once: true },
    );
  });

  modelsContainer.querySelectorAll<HTMLButtonElement>("[data-ollama-model-benchmark]").forEach((btn) => {
    btn.addEventListener(
      "click",
      async () => {
        const model = btn.dataset.ollamaModelBenchmark;
        if (!model || ollamaBenchmarkingModel != null) return;
        const catalog = ollamaModelsCatalogCache;
        if (!catalog || !catalog.serviceRunning || catalog.isRemoteEndpoint) return;
        const baseUrl = getOllamaBaseUrlValue(rootContainer);
        const timeoutInput = document.getElementById("ollamaTimeoutSecs") as HTMLInputElement | null;
        const configuredTimeout = parseOllamaTimeoutSecs(timeoutInput?.value);
        ollamaBenchmarkingModel = model;
        renderAndBindOllamaModels(modelsContainer, rootContainer, catalog);
        try {
          const result = await runOllamaModelBenchmark({
            baseUrl,
            modelTag: model,
            timeoutSecs: configuredTimeout,
            invokeTauri,
          });
          ollamaBenchmarkResultsCache.set(model, result);
          if (result.status === "ok" && result.recommendedTimeoutSecs != null) {
            const targetInput = document.getElementById("ollamaTimeoutSecs") as HTMLInputElement | null;
            if (targetInput) {
              targetInput.value = String(result.recommendedTimeoutSecs);
              scheduleOllamaSave();
              showOllamaSaveMessage(`計測結果から ${result.recommendedTimeoutSecs}秒 を自動反映しました`);
            }
          }
        } finally {
          ollamaBenchmarkingModel = null;
          if (modelsContainer.isConnected && ollamaModelsCatalogCache) {
            renderAndBindOllamaModels(modelsContainer, rootContainer, ollamaModelsCatalogCache);
          }
        }
      },
      { once: true },
    );
  });

  modelsContainer.querySelectorAll<HTMLButtonElement>("[data-ollama-apply-timeout]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const secs = parseOllamaTimeoutSecs(btn.dataset.ollamaApplyTimeout);
      if (secs === undefined) return;
      const timeoutInput = document.getElementById("ollamaTimeoutSecs") as HTMLInputElement | null;
      if (!timeoutInput) return;
      timeoutInput.value = String(secs);
      scheduleOllamaSave();
      showOllamaSaveMessage(`タイムアウトを ${secs} 秒に反映中…`);
    });
  });
}

// ---- Docker Event Handlers ----

let dockerStatusRequestRevision = 0;

export function resetDockerStatusRevisionForTest(): void {
  dockerStatusRequestRevision = 0;
}

export async function loadAndRenderDockerStatus(): Promise<DockerStatus | null> {
  const container = document.getElementById("dockerStatusContainer");
  if (!container) return null;

  const reqRevision = ++dockerStatusRequestRevision;

  container.innerHTML = renderDockerStatusContent(null);
  bindDockerRefreshBtn();
  try {
    const status = await invokeTauri<DockerStatus>("docker_check_status");
    if (reqRevision !== dockerStatusRequestRevision) return null;
    if (!container.isConnected) return null;
    if (status.dockerContext === "macos-native") {
      try {
        const tools = await invokeTauri<MacRuntimeToolStatus[]>("macos_get_runtime_tools_status");
        if (reqRevision !== dockerStatusRequestRevision || !container.isConnected) return null;
        container.innerHTML = renderMacRuntimeToolsContent(tools);
      } catch {
        container.innerHTML = renderDockerStatusContent(status);
      }
      bindDockerRefreshBtn();
      bindMacRuntimeToolButtons();
      bindHomebrewCopyButtons();
    } else {
      if (status.daemonRunning) {
        lastDockerDesktopInstallResult = null;
      }
      container.innerHTML = renderDockerStatusContent(status, {
        installing: dockerDesktopInstalling,
        lastInstallResult: lastDockerDesktopInstallResult,
      });
      bindDockerRefreshBtn();
      bindDockerStartBtn();
      bindDockerDownloadBtn();
      bindDockerInstallBtn();
      bindMacosInstallRuntimeBtn();
      bindHomebrewCopyButtons();
    }
    return status;
  } catch (e) {
    console.error("docker_check_status error:", e);
    if (reqRevision !== dockerStatusRequestRevision) return null;
    if (!container.isConnected) return null;
    const errorStatus: DockerStatus = {
      cliFound: false,
      cliVersion: null,
      daemonRunning: false,
      serverVersion: null,
      desktopFound: false,
      cliPath: null,
      desktopPath: null,
      errorKind: "unknown",
      errorMessage: `状態確認中にエラーが発生しました: ${e}`,
    };
    container.innerHTML = renderDockerStatusContent(errorStatus);
    bindDockerRefreshBtn();
    return null;
  }
}

let dockerDesktopInstalling = false;
let lastDockerDesktopInstallResult: DockerDesktopInstallResult | null = null;

function bindHomebrewCopyButtons(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-copy-homebrew-cmd]").forEach((btn) => {
    if (btn.dataset.copyBound === "true") return;
    btn.dataset.copyBound = "true";
    btn.addEventListener("click", async () => {
      const originalHtml = btn.innerHTML;
      try {
        await navigator.clipboard.writeText(HOMEBREW_INSTALL_COMMAND);
        btn.innerHTML = '<span class="material-symbols-outlined">check</span> コピーしました';
        btn.disabled = true;
        setTimeout(() => {
          if (btn.isConnected) {
            btn.innerHTML = originalHtml;
            btn.disabled = false;
          }
        }, 2000);
      } catch {
        await showAppDialog({
          title: "コピーに失敗しました",
          message: "お手数ですが表示されているコマンドを選択して手動でコピーしてください。",
          type: "info",
        });
      }
    });
  });
}

function bindDockerInstallBtn(): void {
  document.querySelectorAll<HTMLButtonElement>(".btn-docker-install").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (dockerDesktopInstalling) return;
      dockerDesktopInstalling = true;
      lastDockerDesktopInstallResult = null;
      btn.disabled = true;
      btn.innerHTML = '<span class="material-symbols-outlined spin">progress_activity</span> インストール中…';
      try {
        const result = await invokeTauri<DockerDesktopInstallResult>("docker_install_desktop");
        lastDockerDesktopInstallResult = result;
        const container = document.getElementById("dockerStatusContainer");
        if (container?.isConnected) {
          if (result.status.daemonRunning) {
            lastDockerDesktopInstallResult = null;
          }
          container.innerHTML = renderDockerStatusContent(result.status, {
            installing: false,
            lastInstallResult: lastDockerDesktopInstallResult,
          });
          bindDockerRefreshBtn();
          bindDockerStartBtn();
          bindDockerDownloadBtn();
          bindDockerInstallBtn();
          bindHomebrewCopyButtons();
        }
      } catch (e) {
        console.error("docker_install_desktop error:", e);
        lastDockerDesktopInstallResult = {
          outcome: "failed",
          message: `Docker Desktop の自動インストールに失敗しました: ${String(e)}`,
          detectedAfterInstall: false,
          status: {
            cliFound: false,
            cliVersion: null,
            daemonRunning: false,
            serverVersion: null,
            desktopFound: false,
            cliPath: null,
            desktopPath: null,
            errorKind: "cli_not_found",
            errorMessage: null,
          },
        };
        await loadAndRenderDockerStatus();
      } finally {
        dockerDesktopInstalling = false;
      }
    });
  });
}

function bindDockerRefreshBtn(): void {
  document.querySelectorAll<HTMLButtonElement>(".btn-docker-refresh:not([data-mac-tool-check-update]):not([data-ollama-runtime-refresh]):not([data-ollama-runtime-check-update]):not([data-ollama-model-cancel]):not([data-ollama-model-delete]):not([data-copy-homebrew-cmd])").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!dockerDesktopInstalling) {
        lastDockerDesktopInstallResult = null;
      }
      void loadAndRenderDockerStatus();
    }, { once: true });
  });
}

function bindDockerStartBtn(): void {
  document.querySelectorAll<HTMLButtonElement>(".btn-docker-start:not(.btn-docker-install):not(.btn-macos-install-runtime):not(.btn-macos-tool-action):not(.btn-ollama-runtime-action):not(.btn-ollama-model-action)").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const originalHtml = btn.innerHTML;
      btn.innerHTML = '<span class="material-symbols-outlined spin">progress_activity</span> 起動中…';
      btn.disabled = true;
      try {
        const result = await invokeTauri<{ launched: boolean; message: string }>("docker_start_desktop");
        if (!btn.isConnected) return;
        if (!result.launched) {
          await showAppDialog({ title: "Docker Desktop", message: result.message, type: "error" });
          btn.disabled = false;
          btn.innerHTML = originalHtml;
          return;
        }
        // 起動要求成功 → daemon起動をポーリング
        const statusRow = btn.closest(".docker-status-card")?.querySelector(".docker-status-row");
        if (statusRow) {
          statusRow.innerHTML = '<span class="material-symbols-outlined spin" style="font-size:18px;color:var(--color-text-secondary);">progress_activity</span><span>Docker Desktopを起動しています…</span>';
        }
        for (let i = 0; i < 18; i++) {
          await new Promise(r => setTimeout(r, 5000));
          if (!btn.isConnected) return;
          try {
            const status = await invokeTauri<DockerStatus>("docker_check_status");
            if (status.daemonRunning) {
              await loadDockerPageStatuses();
              return;
            }
          } catch { /* retry */ }
        }
        // タイムアウト: 手動再確認を促す
        await loadDockerPageStatuses();
      } catch (e) {
        console.error("docker_start_desktop error:", e);
        if (!btn.isConnected) return;
        await showAppDialog({ title: "Docker Desktop", message: `起動に失敗しました: ${e}`, type: "error" });
        btn.disabled = false;
        btn.innerHTML = originalHtml;
      }
    }, { once: true });
  });
}

async function openDockerDownloadPage(): Promise<void> {
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl("https://www.docker.com/products/docker-desktop/");
  } catch (e) {
    console.error("openUrl failed, falling back to window.open:", e);
    window.open("https://www.docker.com/products/docker-desktop/", "_blank");
  }
}

function bindMacRuntimeToolButtons(): void {
  const container = document.getElementById("dockerStatusContainer");
  if (!container) return;

  container.querySelectorAll<HTMLButtonElement>("[data-mac-tool-check-update]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tool = btn.dataset.macToolCheckUpdate;
      if (!tool) return;
      const originalHtml = btn.innerHTML;
      btn.innerHTML = '<span class="material-symbols-outlined spin">progress_activity</span> 確認中…';
      btn.disabled = true;
      try {
        const updated = await invokeTauri<MacRuntimeToolStatus>("macos_check_runtime_tool_update", { tool });
        const card = container.querySelector<HTMLElement>(`[data-mac-runtime-tool="${CSS.escape(tool)}"]`);
        if (card?.isConnected) {
          card.outerHTML = renderMacRuntimeToolCard(updated);
          bindDockerRefreshBtn();
          bindMacRuntimeToolButtons();
        }
      } catch (e) {
        await showAppDialog({
          title: `${tool} 更新確認`,
          message: `更新確認に失敗しました: ${e}`,
          type: "error",
        });
        if (btn.isConnected) {
          btn.disabled = false;
          btn.innerHTML = originalHtml;
        }
      }
    }, { once: true });
  });

  const handleInstallOrUpgrade = (selector: string, attr: "macToolInstall" | "macToolUpgrade", action: "install" | "upgrade") => {
    container.querySelectorAll<HTMLButtonElement>(selector).forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tool = btn.dataset[attr];
        if (!tool) return;
        const originalHtml = btn.innerHTML;
        btn.innerHTML = `<span class="material-symbols-outlined spin">progress_activity</span> ${action === "install" ? "インストール中…" : "更新中…"}`;
        btn.disabled = true;
        try {
          await invokeTauri<MacRuntimeToolStatus>("macos_install_or_upgrade_runtime_tool", { tool, action });
          if (!container.isConnected) return;
          await loadDockerPageStatuses();
        } catch (e) {
          await showAppDialog({
            title: `${tool} ${action === "install" ? "インストール" : "更新"}`,
            message: `${action === "install" ? "インストール" : "更新"}に失敗しました: ${e}`,
            type: "error",
          });
          if (btn.isConnected) {
            btn.disabled = false;
            btn.innerHTML = originalHtml;
          }
        }
      }, { once: true });
    });
  };

  handleInstallOrUpgrade("[data-mac-tool-install]", "macToolInstall", "install");
  handleInstallOrUpgrade("[data-mac-tool-upgrade]", "macToolUpgrade", "upgrade");
}

function bindMacosInstallRuntimeBtn(): void {
  document.querySelectorAll<HTMLButtonElement>(".btn-macos-install-runtime").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const originalHtml = btn.innerHTML;
      btn.innerHTML = '<span class="material-symbols-outlined spin">progress_activity</span> インストール中…';
      btn.disabled = true;
      try {
        await invokeTauri<DockerStatus>("macos_install_runtime_deps");
        if (!btn.isConnected) return;
        await loadDockerPageStatuses();
      } catch (e) {
        console.error("macos_install_runtime_deps error:", e);
        if (!btn.isConnected) return;
        await showAppDialog({
          title: "ランタイムインストール",
          message: `インストールに失敗しました: ${e}`,
          type: "error",
        });
        btn.disabled = false;
        btn.innerHTML = originalHtml;
      }
    }, { once: true });
  });
}

function bindDockerDownloadBtn(): void {
  document.querySelectorAll<HTMLButtonElement>(".btn-docker-download").forEach((btn) => {
    btn.addEventListener("click", () => {
      void openDockerDownloadPage();
    }, { once: true });
  });
}

// ---- HuggingFace Token Event Handlers ----

async function loadAndRenderHuggingFaceToken(): Promise<void> {
  const container = document.getElementById("hfTokenContainer");
  if (!container) return;

  try {
    const status = await invokeTauri<HuggingFaceTokenStatus>("hf_token_get_status");
    if (!container.isConnected) return;
    container.innerHTML = renderHuggingFaceTokenSection(status);
    bindHfTokenButtons();
  } catch (e) {
    console.error("hf_token_get_status error:", e);
    if (!container.isConnected) return;
    container.innerHTML = renderHuggingFaceTokenSection(null);
    bindHfTokenButtons();
  }
}

function bindHfTokenButtons(): void {
  bindHfTokenSaveBtn();
  bindHfTokenEditBtn();
  bindHfTokenDeleteBtn();
  bindHfTokenVisibility();
}

function bindHfTokenSaveBtn(): void {
  document.querySelectorAll<HTMLButtonElement>(".btn-hf-token-save").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const input = document.querySelector<HTMLInputElement>(".hf-token-input");
      if (!input) return;
      const token = input.value.trim();
      if (!token) {
        await showAppDialog({ title: "Hugging Face", message: "アクセストークンを入力してください", type: "error" });
        return;
      }
      btn.disabled = true;
      try {
        const result = await invokeTauri<HuggingFaceTokenSaveResult>("hf_token_save", { input: { token } });
        if (!btn.isConnected) return;
        if (result.success) {
          input.value = "";
          await showAppDialog({ title: "Hugging Face", message: result.message, type: "success" });
          void loadAndRenderHuggingFaceToken();
        } else {
          await showAppDialog({ title: "Hugging Face", message: result.message, type: "error" });
        }
      } catch (e) {
        console.error("hf_token_save error:", e);
        if (!btn.isConnected) return;
        await showAppDialog({ title: "Hugging Face", message: `保存に失敗しました: ${e}`, type: "error" });
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    }, { once: true });
  });
}

function bindHfTokenEditBtn(): void {
  document.querySelectorAll<HTMLButtonElement>(".btn-hf-token-edit").forEach((btn) => {
    btn.addEventListener("click", () => {
      const container = document.getElementById("hfTokenContainer");
      if (!container) return;
      container.innerHTML = renderHuggingFaceTokenSection(null);
      bindHfTokenButtons();
    }, { once: true });
  });
}

function bindHfTokenDeleteBtn(): void {
  document.querySelectorAll<HTMLButtonElement>(".btn-hf-token-delete").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const confirmed = await askTauriDialog(
        "保存済みのHF_TOKENを削除しますか？\n\n削除後は、pyannoteモデルの新規取得や、認証が必要なモデルの実行ができなくなる場合があります。",
        { title: "HF_TOKENの削除", kind: "warning" },
      );
      if (!confirmed) return;
      btn.disabled = true;
      try {
        const result = await invokeTauri<HuggingFaceTokenSaveResult>("hf_token_delete");
        if (!btn.isConnected) return;
        if (result.success) {
          await showAppDialog({ title: "Hugging Face", message: result.message, type: "success" });
          void loadAndRenderHuggingFaceToken();
        } else {
          await showAppDialog({ title: "Hugging Face", message: result.message, type: "error" });
        }
      } catch (e) {
        console.error("hf_token_delete error:", e);
        if (!btn.isConnected) return;
        await showAppDialog({ title: "Hugging Face", message: `削除に失敗しました: ${e}`, type: "error" });
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    }, { once: true });
  });
}

function bindHfTokenVisibility(): void {
  document.querySelectorAll<HTMLButtonElement>(".hf-token-visibility").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = btn.closest(".api-key-input-wrap")?.querySelector<HTMLInputElement>(".hf-token-input");
      if (!input) return;
      const icon = btn.querySelector(".material-symbols-outlined");
      if (input.type === "password") {
        input.type = "text";
        if (icon) icon.textContent = "visibility_off";
      } else {
        input.type = "password";
        if (icon) icon.textContent = "visibility";
      }
    });
  });
}

// ---- Local ASR Event Handlers ----

function bindLocalAsrDelegation(container: ParentNode = document): void {
  const targetContainer = container instanceof HTMLElement && container.id === "localAsrContainer"
    ? container
    : container.querySelector<HTMLElement>("#localAsrContainer");
  if (!targetContainer) return;

  if (targetContainer.dataset.delegationBound === "true") return;
  targetContainer.dataset.delegationBound = "true";

  targetContainer.addEventListener("change", (e) => {
    const select = (e.target as HTMLElement).closest<HTMLSelectElement>("[data-local-asr-compute-mode]");
    if (!select || !targetContainer.contains(select)) return;
    const mode = select.value === "cpu" ? "cpu" : "auto";
    void handleLocalAsrComputeModeChange(mode);
  });

  targetContainer.addEventListener("click", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!target || !targetContainer.contains(target)) return;

    if (target.classList.contains("btn-local-asr-install")) {
      const engine = target.dataset.installEngine;
      if (engine) {
        target.disabled = true;
        void handleLocalAsrInstall(engine, target);
      }
      return;
    }

    if (target.hasAttribute("data-local-asr-refresh")) {
      const card = target.closest<HTMLElement>("[data-local-asr-engine]");
      const engine = card?.dataset.localAsrEngine;
      if (engine) {
        void refreshLocalAsrEngineStatus(engine);
      } else {
        // カード外の再確認ボタン（セクション全体）
        target.disabled = true;
        void loadDockerPageStatuses().finally(() => {
          if (target.isConnected) target.disabled = false;
        });
      }
      return;
    }

    if (target.hasAttribute("data-copy-install-error")) {
      const engine = target.dataset.copyInstallError;
      const errorDetail = engine ? localAsrInstallStates.get(engine)?.errorDetail : undefined;
      if (errorDetail) {
        const originalHtml = target.innerHTML;
        void (async () => {
          try {
            await navigator.clipboard.writeText(errorDetail);
            if (target.isConnected) {
              target.textContent = "コピーしました";
              setTimeout(() => {
                if (target.isConnected) {
                  target.innerHTML = originalHtml;
                }
              }, 1500);
            }
          } catch (copyErr) {
            console.error("Failed to copy local ASR install error log:", copyErr);
          }
        })();
      }
      return;
    }

    if (target.hasAttribute("data-uninstall-engine")) {
      const engine = target.dataset.uninstallEngine;
      if (engine) {
        void handleLocalAsrUninstall(engine, target);
      }
    }
  });
}

async function handleLocalAsrInstall(engine: string, _btn: HTMLButtonElement): Promise<void> {
  // 二重実行防止
  if (localAsrInstallPromises.has(engine)) return;
  if (localAsrInstallStates.get(engine)?.status === "installing") return;

  const promise = doLocalAsrInstall(engine);
  localAsrInstallPromises.set(engine, promise);
  try {
    await promise;
  } finally {
    localAsrInstallPromises.delete(engine);
  }
}

const MAX_LOCAL_ASR_ERROR_DETAIL_CHARS = 16_000;
const LOCAL_ASR_ERROR_TRUNCATION_PREFIX = "...(先頭を省略しました)\n";

function formatLocalAsrInstallErrorDetail(error: unknown): string | undefined {
  const raw = (error instanceof Error ? error.message : String(error)).trim();
  if (!raw) return undefined;
  if (raw.length <= MAX_LOCAL_ASR_ERROR_DETAIL_CHARS) return raw;
  const tailLen = MAX_LOCAL_ASR_ERROR_DETAIL_CHARS - LOCAL_ASR_ERROR_TRUNCATION_PREFIX.length;
  return `${LOCAL_ASR_ERROR_TRUNCATION_PREFIX}${raw.slice(-tailLen)}`;
}

async function doLocalAsrInstall(engine: string): Promise<void> {
  await ensureLocalAsrProgressListener();

  localAsrInstallStates.set(engine, {
    engine,
    status: "installing",
    progress: 0,
    message: "インストールを準備しています…",
  });

  // ページが表示中なら再描画
  if (currentPage === "settings-docker") {
    await loadAndRenderLocalAsrStatus();
  }

  try {
    await invokeTauri<LocalAsrEngineStatus>("local_asr_install", { engine });

    // succeeded を保持（installed 確認前）
    localAsrInstallStates.set(engine, {
      engine,
      status: "succeeded",
      progress: 100,
      message: "インストールを完了しました",
    });

    // installed=true を短時間ポーリングで確認
    invalidateLocalAsrStatusCache();
    const confirmed = await confirmLocalAsrInstalled(engine);
    if (confirmed) {
      localAsrInstallStates.delete(engine);
    }

    if (currentPage === "settings-docker") {
      await loadAndRenderLocalAsrStatus();
    } else {
      await refreshTranscribeLocalEnginesIfActive();
    }
  } catch (e) {
    console.error("Local ASR installation failed:", e);
    invalidateLocalAsrStatusCache();

    localAsrInstallStates.set(engine, {
      engine,
      status: "failed",
      progress: localAsrInstallStates.get(engine)?.progress ?? 0,
      message: "インストールに失敗しました",
      errorDetail: formatLocalAsrInstallErrorDetail(e),
    });

    if (currentPage === "settings-docker") {
      await loadAndRenderLocalAsrStatus();
    }
  }
}

async function handleLocalAsrUninstall(
  engine: string,
  button: HTMLButtonElement,
): Promise<void> {
  const originalHtml = button.innerHTML;
  const displayName = getLocalAsrDisplayName(engine);

  const confirmed = await showAppConfirm({
    title: `${displayName}環境を削除`,
    message: isMacOsPlatform
      ? "ローカルASR仮想環境（Python venv）を削除します。モデルキャッシュや出力ファイルは削除されません。"
      : "Dockerイメージを削除します。モデルキャッシュや出力ファイルは削除されません。",
    confirmText: "削除する",
    cancelText: "キャンセル",
    variant: "danger",
  });

  if (!confirmed) return;

  button.disabled = true;
  button.innerHTML =
    '<span class="material-symbols-outlined spin">progress_activity</span> 削除中…';

  try {
    await invokeTauri("local_asr_uninstall", { engine });
    invalidateLocalAsrStatusCache();
    await loadAndRenderLocalAsrStatus();
    await refreshTranscribeLocalEnginesIfActive();
  } catch (e) {
    console.error("local_asr_uninstall error:", e);

    if (button.isConnected) {
      button.disabled = false;
      button.innerHTML = originalHtml;
    }

    const message = e instanceof Error ? e.message : String(e);

    await showAppDialog({
      title: `${displayName}環境の削除`,
      message: `削除に失敗しました: ${message}`,
      type: "error",
    });
  }
}

// ---- Local ASR Install Helpers ----

function ensureLocalAsrProgressListener(): Promise<void> {
  if (localAsrProgressListenerPromise) return localAsrProgressListenerPromise;

  localAsrProgressListenerPromise = (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    await listen<LocalAsrProgress>(
      "local-asr-progress",
      ({ payload }) => {
        const state = localAsrInstallStates.get(payload.engine);
        if (!state || state.status !== "installing") return;
        const display = getLocalAsrProgressDisplay(payload.stage, payload.engine);
        state.progress = display.percent;
        state.message = display.message;
        updateVisibleLocalAsrProgress(payload.engine, display.percent, display.message);
      },
    );
  })().catch((error) => {
    localAsrProgressListenerPromise = null;
    console.error("Failed to install local-asr-progress listener:", error);
  });

  return localAsrProgressListenerPromise;
}

function updateVisibleLocalAsrProgress(engine: string, percent: number, message: string): void {
  const container = document.getElementById("localAsrContainer");
  const statusEl = container?.querySelector<HTMLElement>(
    `[data-install-engine-status="${CSS.escape(engine)}"]`,
  );
  if (!statusEl?.isConnected) return;

  const fill = statusEl.querySelector<HTMLElement>(".local-asr-progress-fill");
  const track = statusEl.querySelector<HTMLElement>(".local-asr-progress-track");
  const percentEl = statusEl.querySelector<HTMLElement>(".local-asr-progress-percent");
  const messageEl = statusEl.querySelector<HTMLElement>(".local-asr-progress-message");

  const current = Number(track?.getAttribute("aria-valuenow") ?? "0");
  const next = Math.max(current, percent);

  if (fill) fill.style.width = `${next}%`;
  if (track) track.setAttribute("aria-valuenow", String(next));
  if (percentEl) percentEl.textContent = `${next}%`;
  if (messageEl) messageEl.textContent = message;
}

function reconcileConfirmedInstalls(statuses: LocalAsrEngineStatus[]): void {
  for (const status of statuses) {
    if (status.installed && !status.needsUpdate && localAsrInstallStates.get(status.engine)?.status === "succeeded") {
      localAsrInstallStates.delete(status.engine);
    }
  }
}

async function fetchLocalAsrStatuses(expectedEpoch?: number): Promise<LocalAsrEngineStatus[]> {
  const epochAtStart = expectedEpoch ?? localAsrCacheEpoch;
  const statuses = await invokeTauri<LocalAsrEngineStatus[]>("local_asr_get_status");
  if (epochAtStart === localAsrCacheEpoch) {
    cachedLocalAsrStatuses = statuses;
    cachedLocalAsrStatusesValid = true;
    reconcileConfirmedInstalls(statuses);
  }
  return statuses;
}

async function fetchLocalAsrStatusesFast(
  dockerContext?: string | null,
  expectedEpoch?: number,
): Promise<LocalAsrEngineStatus[]> {
  const epochAtStart = expectedEpoch ?? localAsrCacheEpoch;
  const args = dockerContext !== undefined && dockerContext !== null ? { dockerContext } : undefined;
  const statuses = await invokeTauri<LocalAsrEngineStatus[]>("local_asr_get_status_fast", args);
  if (epochAtStart === localAsrCacheEpoch) {
    cachedLocalAsrStatuses = statuses;
    cachedLocalAsrStatusesValid = true;
    reconcileConfirmedInstalls(statuses);
  }
  return statuses;
}

function updateCachedLocalAsrStatus(nextStatus: LocalAsrEngineStatus): void {
  const index = cachedLocalAsrStatuses.findIndex(s => s.engine === nextStatus.engine);
  if (index >= 0) {
    cachedLocalAsrStatuses[index] = nextStatus;
  } else {
    cachedLocalAsrStatuses.push(nextStatus);
  }
  reconcileConfirmedInstalls([nextStatus]);
}

async function fetchLocalAsrEngineStatus(engine: string): Promise<LocalAsrEngineStatus> {
  const status = await invokeTauri<LocalAsrEngineStatus>("local_asr_get_engine_status", { engine });
  updateCachedLocalAsrStatus(status);
  return status;
}

async function refreshLocalAsrEngineStatus(engine: string): Promise<void> {
  const container = document.getElementById("localAsrContainer");
  const card = container?.querySelector<HTMLElement>(`[data-local-asr-engine="${CSS.escape(engine)}"]`);
  if (!card) return;

  const refreshBtn = card.querySelector<HTMLButtonElement>("[data-local-asr-refresh]");
  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.textContent = "確認中…";
  }

  const previousStatus = cachedLocalAsrStatuses.find(s => s.engine === engine);

  try {
    const status = await fetchLocalAsrEngineStatus(engine);
    const latestCard = container?.querySelector<HTMLElement>(`[data-local-asr-engine="${CSS.escape(engine)}"]`);
    if (!latestCard?.isConnected) return;

    latestCard.outerHTML = renderLocalAsrEngineCard(status, localAsrInstallStates.get(engine));
  } catch (e) {
    console.error(`local_asr_get_engine_status error (${engine}):`, e);
    const latestCard = container?.querySelector<HTMLElement>(`[data-local-asr-engine="${CSS.escape(engine)}"]`);
    if (!latestCard?.isConnected) return;

    // invoke失敗時は前の状態を保持し、エラーメッセージだけ表示
    if (previousStatus) {
      latestCard.outerHTML = renderLocalAsrEngineCard(
        { ...previousStatus, errorKind: "inspect-error", errorMessage: "状態を確認できませんでした" },
        localAsrInstallStates.get(engine),
      );
    }
  }
}

async function confirmLocalAsrInstalled(engine: string): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    try {
      const status = await fetchLocalAsrEngineStatus(engine);
      if (status.installed && !status.needsUpdate) return true;
      // daemon-unavailableやinspect-errorは即時終了
      if (status.errorKind && status.errorKind !== "timeout") return false;
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}

// ---- Docker Page Status Loading ----

let cachedLocalAsrComputeMode: LocalAsrComputeModeInfo | null = null;
let localAsrComputeModeSaving = false;
let localAsrComputeModeError: string | null = null;

async function fetchLocalAsrComputeMode(): Promise<LocalAsrComputeModeInfo | null> {
  if (isMacOsPlatform) return null;
  try {
    const info = await invokeTauri<LocalAsrComputeModeInfo>("local_asr_get_compute_mode");
    if (info && typeof info.mode === "string" && typeof info.effectiveVariant === "string") {
      cachedLocalAsrComputeMode = info;
      return info;
    }
  } catch (e) {
    console.warn("local_asr_get_compute_mode failed:", e);
  }
  return cachedLocalAsrComputeMode;
}

async function handleLocalAsrComputeModeChange(mode: "auto" | "cpu"): Promise<void> {
  if (isMacOsPlatform || localAsrComputeModeSaving) return;
  localAsrComputeModeSaving = true;
  localAsrComputeModeError = null;
  const container = document.getElementById("localAsrContainer");
  if (container?.isConnected && cachedLocalAsrStatuses.length > 0) {
    container.innerHTML = renderLocalAsrSection({
      kind: "engines",
      statuses: cachedLocalAsrStatuses,
      installStates: localAsrInstallStates,
      computeModeInfo: cachedLocalAsrComputeMode,
      computeModeSaving: true,
    });
  }
  try {
    const updated = await invokeTauri<LocalAsrComputeModeInfo>("local_asr_set_compute_mode", { mode });
    cachedLocalAsrComputeMode = updated;
    invalidateLocalAsrStatusCache();
    await loadAndRenderLocalAsrStatus(undefined, true, null);
  } catch (e) {
    console.error("local_asr_set_compute_mode failed:", e);
    localAsrComputeModeError = `実行モードの変更に失敗しました: ${String(e)}`;
    if (container?.isConnected && cachedLocalAsrStatuses.length > 0) {
      container.innerHTML = renderLocalAsrSection({
        kind: "engines",
        statuses: cachedLocalAsrStatuses,
        installStates: localAsrInstallStates,
        computeModeInfo: cachedLocalAsrComputeMode,
        computeModeSaving: false,
        computeModeError: localAsrComputeModeError,
      });
    }
  } finally {
    localAsrComputeModeSaving = false;
  }
}

async function loadDockerPageStatuses(): Promise<void> {
  const revision = ++dockerPageLoadRevision;
  invalidateLocalAsrStatusCache();
  const container = document.getElementById("localAsrContainer");
  if (!container) return;

  // 1. 保存済みのキャッシュで即時描画
  const hasActiveInstall = [...localAsrInstallStates.values()]
    .some(s => s.status === "installing" || s.status === "succeeded");

  if (hasActiveInstall && cachedLocalAsrStatuses.length > 0) {
    container.innerHTML = renderLocalAsrSection({
      kind: "engines",
      statuses: cachedLocalAsrStatuses,
      installStates: localAsrInstallStates,
      computeModeInfo: cachedLocalAsrComputeMode,
    });
  } else if (hasActiveInstall) {
    container.innerHTML = renderLocalAsrInstallCache([...localAsrInstallStates.values()]);
  } else {
    container.innerHTML = renderLocalAsrSection({ kind: "loading" });
  }

  // 2. Docker状態を取得
  const dockerStatus = await loadAndRenderDockerStatus();
  if (revision !== dockerPageLoadRevision || currentPage !== "settings-docker") return;

  if (!dockerStatus) {
    container.innerHTML = renderLocalAsrSection({
      kind: "load-error",
      message: isMacOsPlatform
        ? "ローカルASRランタイムの状態を取得できませんでした。"
        : "Dockerの状態を取得できませんでした。",
    });
    return;
  }

  if (dockerStatus.dockerContext === "macos-native") {
    if (!dockerStatus.daemonRunning) {
      invalidateLocalAsrStatusCache();
      container.innerHTML = renderLocalAsrSection({
        kind: "load-error",
        message:
          dockerStatus.errorMessage ??
          "uv と ffmpeg をインストールしてから再確認してください（例: brew install uv ffmpeg）。",
      });
      return;
    }
  } else {
    if (!dockerStatus.cliFound) {
      invalidateLocalAsrStatusCache();
      container.innerHTML = renderLocalAsrSection({ kind: "docker-unavailable" });
      return;
    }

    if (!dockerStatus.daemonRunning) {
      invalidateLocalAsrStatusCache();
      container.innerHTML = renderLocalAsrSection({ kind: "docker-stopped" });
      return;
    }
  }

  // 3. Local ASR状態を取得し、キャッシュ更新 + ストアと統合（docker_check_statusで解決した同一contextを引き継ぐ）
  await loadAndRenderLocalAsrStatus(revision, true, dockerStatus.dockerContext);
}

async function loadAndRenderLocalAsrStatus(
  revision?: number,
  useFast: boolean = false,
  dockerContext?: string | null,
): Promise<void> {
  const container = document.getElementById("localAsrContainer");
  if (!container?.isConnected) return;

  // 1. checking状態を表示
  container.innerHTML = renderLocalAsrSection({ kind: "loading" });

  const epochAtStart = localAsrCacheEpoch;
  try {
    const engines = useFast
      ? await fetchLocalAsrStatusesFast(dockerContext, epochAtStart)
      : await fetchLocalAsrStatuses(epochAtStart);
    const computeModeInfo = await fetchLocalAsrComputeMode();

    if (revision !== undefined && (revision !== dockerPageLoadRevision || currentPage !== "settings-docker")) return;
    if (!container?.isConnected) return;

    container.innerHTML = renderLocalAsrSection({
      kind: "engines",
      statuses: engines,
      installStates: localAsrInstallStates,
      computeModeInfo,
      computeModeSaving: localAsrComputeModeSaving,
      computeModeError: localAsrComputeModeError,
    });
  } catch (e) {
    console.error("local_asr_get_status error:", e);

    if (revision !== undefined && (revision !== dockerPageLoadRevision || currentPage !== "settings-docker")) return;
    if (!container?.isConnected) return;

    container.innerHTML = renderLocalAsrSection({
      kind: "load-error",
      message: "ローカルASRの状態を取得できませんでした。",
    });
  }
}

// ---- Init ----
initializeTauri().then(() => {
  if (getAppElement()) {
    void navigateTo("transcribe");
  }
});
