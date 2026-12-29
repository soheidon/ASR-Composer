import { renderHomebrewInstallGuide, renderWingetMissingGuide } from "./runtime-prereq-ui";

// ---- Docker Types & Pure Functions ----

export interface DockerStatus {
  cliFound: boolean;
  cliVersion: string | null;
  daemonRunning: boolean;
  serverVersion: string | null;
  desktopFound: boolean;
  cliPath: string | null;
  desktopPath: string | null;
  errorKind: string | null;
  errorMessage: string | null;
  dockerContext?: string | null;
  wingetAvailable?: boolean;
}

export type DockerDesktopInstallOutcome =
  | "installed"
  | "reboot_required"
  | "already_installed"
  | "cancelled"
  | "elevation_required"
  | "winget_missing"
  | "failed";

export interface DockerDesktopInstallResult {
  outcome: DockerDesktopInstallOutcome | string;
  message: string;
  detectedAfterInstall: boolean;
  status: DockerStatus;
}

export interface DockerStatusRenderOptions {
  installing?: boolean;
  lastInstallResult?: DockerDesktopInstallResult | null;
}

export type DockerUiState = "checking" | "not-installed" | "cli-missing" | "stopped" | "ready" | "error";

export function getDockerUiState(status: DockerStatus | null): DockerUiState {
  if (!status) return "checking";
  if (!status.cliFound && !status.desktopFound) return "not-installed";
  if (!status.cliFound && status.desktopFound) return "cli-missing";
  if (!status.daemonRunning) {
    if (status.errorKind === "permission_denied") return "error";
    return "stopped";
  }
  return "ready";
}

export function escapeHtml(text: string): string {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

export interface MacRuntimeToolStatus {
  tool: "uv" | "ffmpeg" | string;
  displayName: string;
  installed: boolean;
  version: string | null;
  path: string | null;
  brewAvailable: boolean;
  managedByBrew: boolean;
  updateChecked: boolean;
  updateAvailable: boolean;
  latestVersion: string | null;
  error: string | null;
}

export function renderMacRuntimeToolCard(t: MacRuntimeToolStatus): string {
  const statusIcon = t.installed
    ? `<span class="material-symbols-outlined" style="color: var(--color-success, #22c55e);">check_circle</span>`
    : `<span class="material-symbols-outlined" style="color: var(--color-error, #ef4444);">error</span>`;

  const statusText = t.installed
    ? `${escapeHtml(t.displayName)} は利用可能です`
    : `${escapeHtml(t.displayName)} がインストールされていません`;

  const detailsHtml = t.installed
    ? `<div class="docker-status-details">
        ${t.version ? `<p class="docker-detail-item"><strong>バージョン:</strong> ${escapeHtml(t.version)}</p>` : ""}
        ${
          t.updateChecked
            ? t.updateAvailable
              ? `<p class="docker-detail-item" style="color: var(--color-warning, #f59e0b);"><strong>更新:</strong> 新しいバージョン (${escapeHtml(t.latestVersion ?? "最新")}) が利用可能です</p>`
              : `<p class="docker-detail-item" style="color: var(--color-success, #22c55e);"><strong>更新:</strong> 最新バージョンです</p>`
            : ""
        }
        ${!t.managedByBrew ? `<p class="docker-detail-item">※ Homebrew 管理外のため更新ボタンは無効です</p>` : ""}
      </div>`
    : `<p class="docker-status-desc">${
        t.brewAvailable
          ? "「インストール」ボタンから Homebrew 経由で導入できます。"
          : "Homebrew が見つかりません。Homebrew を導入するか、手動でインストールしてください。"
      }</p>`;

  const showUpgradeButton = t.brewAvailable && t.managedByBrew && t.updateChecked && t.updateAvailable;
  const actionsHtml = t.installed
    ? `<button class="btn-docker-refresh" type="button" data-mac-tool-check-update="${escapeHtml(t.tool)}" ${!t.brewAvailable || !t.managedByBrew ? "disabled" : ""}>
        <span class="material-symbols-outlined">update</span>
        更新確認
      </button>
      ${
        showUpgradeButton
          ? `<button class="btn-docker-start btn-macos-tool-action" type="button" data-mac-tool-upgrade="${escapeHtml(t.tool)}">
              <span class="material-symbols-outlined">upgrade</span>
              更新
            </button>`
          : ""
      }`
    : `<button class="btn-docker-start btn-macos-tool-action" type="button" data-mac-tool-install="${escapeHtml(t.tool)}" ${!t.brewAvailable ? "disabled" : ""}>
        <span class="material-symbols-outlined">download</span>
        インストール
      </button>`;

  return `
    <div class="docker-status-card ${t.installed ? "docker-status-ready" : "docker-status-error"}" data-mac-runtime-tool="${escapeHtml(t.tool)}" style="margin-bottom: 10px;">
      <div class="docker-status-row">
        ${statusIcon}
        <span>${statusText}</span>
      </div>
      ${detailsHtml}
      ${!t.installed && !t.brewAvailable ? renderHomebrewInstallGuide() : ""}
      <div class="docker-status-actions">
        ${actionsHtml}
        <button class="btn-docker-refresh" type="button">
          <span class="material-symbols-outlined">refresh</span>
          状態を再確認
        </button>
      </div>
    </div>`;
}

export function renderMacRuntimeToolsContent(tools: MacRuntimeToolStatus[]): string {
  return tools.map(renderMacRuntimeToolCard).join("");
}

export function renderMacNativeRuntimeContent(status: DockerStatus): string {
  if (status.daemonRunning) {
    return `
      <div class="docker-status-card docker-status-ready">
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="color: var(--color-success, #22c55e);">check_circle</span>
          <span>Apple Silicon ローカルASRランタイムは利用可能です</span>
        </div>
        <div class="docker-status-details">
          ${status.cliVersion ? `<p class="docker-detail-item"><strong>Python環境管理:</strong> ${escapeHtml(status.cliVersion)}</p>` : ""}
          ${status.serverVersion ? `<p class="docker-detail-item"><strong>音声変換:</strong> ${escapeHtml(status.serverVersion)}</p>` : ""}
        </div>
        <div class="docker-status-actions">
          <button class="btn-docker-refresh" type="button">
            <span class="material-symbols-outlined">refresh</span>
            状態を再確認
          </button>
        </div>
      </div>`;
  }

  const missingTools: string[] = [];
  if (!status.cliFound) missingTools.push("uv");
  if (!status.desktopPath) missingTools.push("ffmpeg");
  const installLabel =
    missingTools.length > 0
      ? `${missingTools.join(" / ")} をインストール`
      : "ランタイムをインストール";

  return `
    <div class="docker-status-card docker-status-error">
      <div class="docker-status-row">
        <span class="material-symbols-outlined" style="color: var(--color-error, #ef4444);">error</span>
        <span>Apple Silicon ローカルASRランタイムが未設定です</span>
      </div>
      <div class="docker-status-details">
        <p class="docker-detail-item"><strong>uv (Python環境管理):</strong> ${status.cliFound ? escapeHtml(status.cliVersion ?? "導入済み") : "未インストール"}</p>
        <p class="docker-detail-item"><strong>ffmpeg (音声変換):</strong> ${status.desktopPath ? escapeHtml(status.serverVersion ?? "導入済み") : "未インストール"}</p>
      </div>
      ${status.errorMessage ? `<p class="docker-status-desc">${escapeHtml(status.errorMessage)}</p>` : '<p class="docker-status-desc">uv と ffmpeg をインストールしてください。</p>'}
      <div class="docker-status-actions">
        <button class="btn-docker-start btn-macos-install-runtime" type="button">
          <span class="material-symbols-outlined">download</span>
          ${escapeHtml(installLabel)}
        </button>
        <button class="btn-docker-refresh" type="button">
          <span class="material-symbols-outlined">refresh</span>
          状態を再確認
        </button>
      </div>
    </div>`;
}

function renderDockerInstallResultBanner(result: DockerDesktopInstallResult): string {
  let bannerClass = "docker-install-banner-error";
  let icon = "error";
  switch (result.outcome) {
    case "installed":
    case "already_installed":
      bannerClass = result.detectedAfterInstall ? "docker-install-banner-success" : "docker-install-banner-warning";
      icon = result.detectedAfterInstall ? "check_circle" : "warning";
      break;
    case "reboot_required":
    case "elevation_required":
      bannerClass = "docker-install-banner-warning";
      icon = "warning";
      break;
    case "cancelled":
      bannerClass = "docker-install-banner-neutral";
      icon = "info";
      break;
    default:
      bannerClass = "docker-install-banner-error";
      icon = "error";
      break;
  }
  return `
    <div class="docker-install-banner ${bannerClass}" data-docker-install-result="${escapeHtml(result.outcome)}">
      <span class="material-symbols-outlined">${icon}</span>
      <span>${escapeHtml(result.message)}</span>
    </div>`;
}

export function renderDockerStatusContent(
  status: DockerStatus | null,
  options?: DockerStatusRenderOptions,
): string {
  if (status?.dockerContext === "macos-native") {
    return renderMacNativeRuntimeContent(status);
  }
  const state = getDockerUiState(status);
  const installBannerHtml =
    options?.lastInstallResult && state !== "ready"
      ? renderDockerInstallResultBanner(options.lastInstallResult)
      : "";

  switch (state) {
    case "checking":
      return `
        <div class="docker-status-card docker-status-checking">
          <div class="docker-status-row">
            <span class="material-symbols-outlined spin" style="color: var(--color-text-secondary);">progress_activity</span>
            <span>Dockerの状態を確認しています…</span>
          </div>
        </div>`;

    case "not-installed": {
      const wingetAvailable = status?.wingetAvailable === true;
      const isInstalling = options?.installing === true;
      const installBtnDisabled = isInstalling || !wingetAvailable ? " disabled" : "";
      const installBtnContent = isInstalling
        ? `<span class="material-symbols-outlined spin">progress_activity</span> インストール中…`
        : `<span class="material-symbols-outlined">download</span> Docker Desktopをインストール`;
      const wingetGuideHtml = !wingetAvailable ? renderWingetMissingGuide() : "";
      return `
        <div class="docker-status-card docker-status-error">
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="color: var(--color-error, #ef4444);">error</span>
            <span>Docker Desktopが見つかりません</span>
          </div>
          <p class="docker-status-desc">ローカルASRを使用するには、Docker Desktop for Windowsのインストールが必要です。</p>
          ${installBannerHtml}
          ${wingetGuideHtml}
          <ol class="docker-install-steps">
            <li>「Docker Desktopをインストール」を押すと WinGet 経由で自動導入できます</li>
            <li>自動導入できない場合は「Docker Desktop公式ページを開く」から手動で導入してください</li>
            <li>インストール後、必要に応じて PC を再起動し、Docker Desktop を起動します</li>
            <li>この画面に戻り「状態を再確認」を押します</li>
          </ol>
          <p class="docker-install-note">※ インストール中にWindowsの確認画面（UAC）や再起動の案内が表示される場合があります。</p>
          <div class="docker-status-actions">
            <button class="btn-docker-start btn-docker-install" type="button" data-docker-install-desktop${installBtnDisabled}>
              ${installBtnContent}
            </button>
            <button class="btn-docker-download" type="button">
              <span class="material-symbols-outlined">open_in_new</span>
              Docker Desktop公式ページを開く
            </button>
            <button class="btn-docker-refresh" type="button">
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>
        </div>`;
    }

    case "cli-missing":
      return `
        <div class="docker-status-card docker-status-warning">
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="color: var(--color-warning, #f59e0b);">warning</span>
            <span>Docker CLIを検出できませんでした</span>
          </div>
          <p class="docker-status-desc">Docker Desktopは見つかりましたが、Docker CLIを検出できませんでした。Docker Desktopを起動し、状態を再確認してください。</p>
          <div class="docker-status-actions">
            <button class="btn-docker-start" type="button">
              <span class="material-symbols-outlined">play_arrow</span>
              Docker Desktopを起動
            </button>
            <button class="btn-docker-refresh" type="button">
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>
        </div>`;

    case "stopped":
      return `
        <div class="docker-status-card docker-status-warning">
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="color: var(--color-warning, #f59e0b);">warning</span>
            <span>Docker Engineは起動していません</span>
          </div>
          ${installBannerHtml}
        ${status?.errorMessage ? `<p class="docker-status-desc">${escapeHtml(status.errorMessage)}</p>` : '<p class="docker-status-desc">Docker Desktopを起動して、Docker Engineを開始してください。</p>'}
          <div class="docker-status-actions">
            <button class="btn-docker-start" type="button">
              <span class="material-symbols-outlined">play_arrow</span>
              Docker Desktopを起動
            </button>
            <button class="btn-docker-refresh" type="button">
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>
        </div>`;

    case "ready":
      return `
        <div class="docker-status-card docker-status-ready">
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="color: var(--color-success, #22c55e);">check_circle</span>
            <span>Docker Desktopは利用可能です</span>
          </div>
          <div class="docker-status-details">
            ${status?.cliVersion ? `<p class="docker-detail-item"><strong>CLI:</strong> ${escapeHtml(status.cliVersion)}</p>` : ""}
            ${status?.serverVersion ? `<p class="docker-detail-item"><strong>Docker Engine:</strong> v${escapeHtml(status.serverVersion)}</p>` : ""}
          </div>
          <div class="docker-status-actions">
            <button class="btn-docker-refresh" type="button">
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>
        </div>`;

    case "error":
      return `
        <div class="docker-status-card docker-status-error">
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="color: var(--color-error, #ef4444);">error</span>
            <span>状態確認中にエラーが発生しました</span>
          </div>
          ${status?.errorMessage ? `<p class="docker-status-desc">${escapeHtml(status.errorMessage)}</p>` : ""}
          <div class="docker-status-actions">
            <button class="btn-docker-refresh" type="button">
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>
        </div>`;
  }
}

// ---- HuggingFace Token ----

export interface HuggingFaceTokenStatus {
  configured: boolean;
  maskedValue: string | null;
}

export interface HuggingFaceTokenSaveResult {
  success: boolean;
  message: string;
}

export function renderHuggingFaceTokenSection(status: HuggingFaceTokenStatus | null): string {
  if (!status || !status.configured) {
    return `
      <div class="docker-status-card">
        <div class="api-field-group">
          <label class="api-field-label">アクセストークン</label>
          <div class="hf-token-input-row">
            <div class="api-key-input-wrap">
              <input type="password" class="api-key-input hf-token-input"
                     placeholder="hf_..." autocomplete="new-password"
                     spellcheck="false" data-field="hf-token" />
              <button class="api-visibility-btn hf-token-visibility" type="button" title="表示切替">
                <span class="material-symbols-outlined">visibility</span>
              </button>
            </div>
            <button class="btn-docker-start btn-hf-token-save" type="button">
              <span class="material-symbols-outlined">save</span>
              保存
            </button>
          </div>
          <p class="hf-token-hint">環境変数: HF_TOKEN</p>
        </div>
      </div>`;
  }

  return `
    <div class="docker-status-card docker-status-ready">
      <div class="hf-token-status-row">
        <span class="material-symbols-outlined" style="color: var(--color-success, #22c55e); font-size: 18px;">check_circle</span>
        <span>HF_TOKENは設定済みです</span>
      </div>
      <div class="hf-token-detail">
        <code class="hf-token-masked">${escapeHtml(status.maskedValue ?? "設定済み")}</code>
        <span class="hf-token-env-label">環境変数: HF_TOKEN</span>
      </div>
      <div class="docker-status-actions">
        <button class="btn-docker-refresh btn-hf-token-edit" type="button">
          <span class="material-symbols-outlined">edit</span>
          トークンを変更
        </button>
        <button class="btn-docker-refresh btn-hf-token-delete" type="button">
          <span class="material-symbols-outlined">delete</span>
          削除
        </button>
      </div>
    </div>`;
}

// ---- Local ASR Engine ----

export type LocalAsrBackendState =
  | "cli_missing"
  | "engine_stopped"
  | "context_error"
  | "image_list_error"
  | "image_missing"
  | "update_required"
  | "ready";

const VALID_LOCAL_ASR_STATES: ReadonlySet<string> = new Set<LocalAsrBackendState>([
  "cli_missing",
  "engine_stopped",
  "context_error",
  "image_list_error",
  "image_missing",
  "update_required",
  "ready",
]);

export interface LocalAsrEngineStatus {
  engine: string;
  displayName: string;
  installed: boolean;
  needsUpdate: boolean;
  imageName: string;
  imageId: string | null;
  environmentVersion: string | null;
  expectedEnvironmentVersion?: string | null;
  modelName: string | null;
  dockerAvailable: boolean;
  dockerRunning: boolean;
  errorKind: string | null;
  errorMessage: string | null;
  state?: LocalAsrBackendState | string;
  dockerContext?: string | null;
  reason?: string | null;
}

export function resolveLocalAsrState(status: LocalAsrEngineStatus): LocalAsrBackendState {
  if (status.state && VALID_LOCAL_ASR_STATES.has(status.state)) {
    return status.state as LocalAsrBackendState;
  }
  if (!status.dockerAvailable) return "cli_missing";
  if (status.errorKind === "context_error") return "context_error";
  if (!status.dockerRunning || status.errorKind === "daemon-unavailable" || status.errorKind === "engine_stopped") {
    return "engine_stopped";
  }
  if (status.errorKind === "inspect-error" || status.errorKind === "image_list_error") {
    return "image_list_error";
  }
  if (!status.installed) return "image_missing";
  if (status.needsUpdate) return "update_required";
  return "ready";
}

export interface LocalAsrOptionPresentation {
  engine: string;
  label: string;
  selectable: boolean;
  state: LocalAsrBackendState;
  reason: string | null;
}

export function getLocalAsrOptionPresentation(
  status: LocalAsrEngineStatus,
): LocalAsrOptionPresentation {
  const state = resolveLocalAsrState(status);
  const reason = status.reason ?? status.errorMessage ?? null;
  switch (state) {
    case "ready":
      return {
        engine: status.engine,
        label: status.displayName,
        selectable: true,
        state,
        reason: null,
      };
    case "image_missing":
      return {
        engine: status.engine,
        label: `${status.displayName}（未インストール）`,
        selectable: false,
        state,
        reason: reason ?? "未インストール",
      };
    case "update_required":
      return {
        engine: status.engine,
        label: `${status.displayName}（更新が必要）`,
        selectable: false,
        state,
        reason: reason ?? "更新が必要",
      };
    case "cli_missing":
      return {
        engine: status.engine,
        label: `${status.displayName}（Docker未導入）`,
        selectable: false,
        state,
        reason: reason ?? "Docker CLIが見つかりません",
      };
    case "engine_stopped":
      return {
        engine: status.engine,
        label: `${status.displayName}（Docker未起動）`,
        selectable: false,
        state,
        reason: reason ?? "Docker Engineが起動していません",
      };
    case "context_error":
    case "image_list_error":
      return {
        engine: status.engine,
        label: `${status.displayName}（状態取得失敗・要再試行）`,
        selectable: false,
        state,
        reason: reason ?? "Dockerイメージの状態を取得できませんでした",
      };
  }
}

export type LocalAsrUiState =
  | "loading"
  | "no-docker"
  | "docker-stopped"
  | "daemon-unavailable"
  | "inspect-error"
  | "installing"
  | "install-succeeded"
  | "install-failed"
  | "not-installed"
  | "needs-update"
  | "installed";

export interface LocalAsrInstallState {
  engine: string;
  status: "installing" | "succeeded" | "failed";
  progress: number;
  message: string;
  errorDetail?: string;
}

export interface LocalAsrProgress {
  engine: string;
  stage: string;
  message: string;
}

export function getLocalAsrUiState(
  status: LocalAsrEngineStatus | null,
  installState?: LocalAsrInstallState,
): LocalAsrUiState {
  if (status) {
    const resolved = resolveLocalAsrState(status);
    // Docker異常は常に最優先
    if (resolved === "cli_missing") return "no-docker";
    if (resolved === "engine_stopped") {
      return !status.dockerRunning ? "docker-stopped" : "daemon-unavailable";
    }
    if (resolved === "context_error" || resolved === "image_list_error") return "inspect-error";
  }

  // インストール状態（loading より優先）
  if (installState?.status === "installing") return "installing";
  if (installState?.status === "succeeded") {
    return status?.installed && !status.needsUpdate ? "installed" : "install-succeeded";
  }
  if (installState?.status === "failed") return "install-failed";

  // 通常判定
  if (!status) return "loading";
  const resolved = resolveLocalAsrState(status);
  if (resolved === "image_missing") return "not-installed";
  if (resolved === "update_required") return "needs-update";
  return "installed";
}

export const LOCAL_ASR_DISPLAY_NAMES: Record<string, string> = {
  "reazonspeech": "ReazonSpeech",
  "kotoba-whisper": "Kotoba Whisper",
  "qwen3-asr": "Qwen3 ASR",
};

export function getLocalAsrDisplayName(engineId: string): string {
  return LOCAL_ASR_DISPLAY_NAMES[engineId] ?? engineId;
}

export interface LocalAsrProgressDisplay {
  percent: number;
  message: string;
}

const LOCAL_ASR_STAGES: Record<string, LocalAsrProgressDisplay> = {
  "checking": { percent: 5, message: "Docker環境を確認しています" },
  "resolving-resources": { percent: 10, message: "ローカルASRファイルを確認しています" },
  "building-base-start": { percent: 15, message: "ベースイメージの構築を開始しています" },
  "installing-system-packages": { percent: 25, message: "Python・FFmpegなどをインストールしています" },
  "building-base-export": { percent: 35, message: "ベースイメージを書き出しています" },
  "building-engine-start": { percent: 40, message: "ReazonSpeech環境の構築を開始しています" },
  "installing-diar-torch": { percent: 50, message: "話者分離用PyTorchをインストールしています" },
  "installing-pyannote": { percent: 60, message: "pyannoteをインストールしています" },
  "installing-asr-torch": { percent: 67, message: "音声認識用PyTorchをインストールしています" },
  "installing-reazonspeech": { percent: 78, message: "ReazonSpeech・ESPnetをインストールしています" },
  "rebuilding-ctc": { percent: 84, message: "ctc-segmentationを再構築しています" },
  "checking-dependencies": { percent: 88, message: "依存関係を確認しています" },
  "exporting-engine-image": { percent: 94, message: "ReazonSpeechイメージを書き出しています" },
  "verifying-image": { percent: 98, message: "作成したイメージを確認しています" },
  "completed": { percent: 100, message: "インストールが完了しました" },
};

export function getLocalAsrProgressDisplay(stage: string, engineId?: string): LocalAsrProgressDisplay {
  const base = LOCAL_ASR_STAGES[stage] ?? { percent: 0, message: "処理を開始しています" };
  const displayName = engineId ? getLocalAsrDisplayName(engineId) : "ReazonSpeech";

  if (stage === "building-engine-start") {
    return {
      percent: base.percent,
      message: `${displayName}環境の構築を開始しています`,
    };
  }

  if (stage === "exporting-engine-image") {
    return {
      percent: base.percent,
      message: `${displayName}イメージを書き出しています`,
    };
  }

  return base;
}

export interface LocalAsrComputeModeInfo {
  mode: "auto" | "cpu" | string;
  effectiveVariant: "cu126" | "cpu" | string;
  gpuDetected: boolean;
  forcedByEnv: boolean;
}

export function getLocalAsrEngineVariant(e: LocalAsrEngineStatus): "cpu" | "cu126" | null {
  if (e.dockerContext === "macos-native") return null;
  if (e.imageName.endsWith(":cpu")) return "cpu";
  if (e.imageName.endsWith(":cu126")) return "cu126";
  return null;
}

export function renderLocalAsrComputeModeBanner(
  info: LocalAsrComputeModeInfo | null,
  options?: { saving?: boolean; errorMessage?: string | null },
): string {
  if (!info) return "";
  const isCpu = info.effectiveVariant === "cpu";
  const selectedMode = info.mode === "cpu" ? "cpu" : "auto";
  const modeLabel = isCpu ? "CPU" : "GPU (CUDA 12.6)";
  const badgeClass = isCpu ? "local-asr-variant-badge-cpu" : "local-asr-variant-badge-gpu";

  let detailText: string;
  if (info.forcedByEnv) {
    detailText = "環境変数 ASR_COMPOSER_FORCE_CPU により CPU モードが強制されています。";
  } else if (selectedMode === "cpu") {
    detailText = "手動設定により CPU 版イメージを使用します。GPU より処理に時間がかかります。";
  } else if (info.gpuDetected) {
    detailText = "NVIDIA GPU を検出したため CUDA 版イメージを使用します。";
  } else {
    detailText = "NVIDIA GPU が検出されないため CPU 版イメージを使用します。GPU より処理に時間がかかります。";
  }

  const disabledAttr = info.forcedByEnv || options?.saving ? " disabled" : "";
  const errorHtml = options?.errorMessage
    ? `<p class="local-asr-compute-error">${escapeHtml(options.errorMessage)}</p>`
    : "";

  return `
    <div class="local-asr-compute-banner" data-local-asr-compute-banner>
      <div class="local-asr-compute-banner-top">
        <div class="local-asr-compute-banner-summary">
          <span class="local-asr-variant-badge ${badgeClass}">${escapeHtml(modeLabel)}</span>
          <span class="local-asr-compute-banner-title">実行モード: ${escapeHtml(modeLabel)}</span>
        </div>
        <div class="local-asr-compute-banner-control">
          <label class="local-asr-compute-select-label" for="localAsrComputeModeSelect">モード切替</label>
          <select id="localAsrComputeModeSelect" class="local-asr-compute-select" data-local-asr-compute-mode${disabledAttr}>
            <option value="auto"${selectedMode === "auto" ? " selected" : ""}>自動判定（推奨）</option>
            <option value="cpu"${selectedMode === "cpu" ? " selected" : ""}>CPU版を強制</option>
          </select>
        </div>
      </div>
      <p class="local-asr-compute-banner-desc">${escapeHtml(detailText)}</p>
      ${errorHtml}
    </div>`;
}

export type LocalAsrSectionState =
  | { kind: "loading" }
  | { kind: "docker-unavailable" }
  | { kind: "docker-stopped" }
  | { kind: "load-error"; message: string }
  | {
      kind: "engines";
      statuses: LocalAsrEngineStatus[];
      installStates?: ReadonlyMap<string, LocalAsrInstallState>;
      computeModeInfo?: LocalAsrComputeModeInfo | null;
      computeModeSaving?: boolean;
      computeModeError?: string | null;
    };

export function renderLocalAsrSection(state: LocalAsrSectionState): string {
  switch (state.kind) {
    case "loading":
      return `
        <div class="local-asr-engine-card">
          <div class="docker-status-row">
            <span class="material-symbols-outlined spin" style="font-size: 18px; color: var(--color-text-secondary);">progress_activity</span>
            <span>状態を確認しています…</span>
          </div>
        </div>`;
    case "docker-unavailable":
      return `
        <div class="local-asr-engine-card">
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-error, #ef4444);">error</span>
            <span>Dockerがインストールされていません</span>
          </div>
          <p class="docker-status-desc">ローカルASRを使用するには、Docker Desktopのインストールが必要です。上の「Docker Desktop」セクションを確認してください。</p>
          <div class="docker-status-actions">
            <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>
        </div>`;
    case "docker-stopped":
      return `
        <div class="local-asr-engine-card">
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-warning, #f59e0b);">warning</span>
            <span>Docker Desktopが起動していません</span>
          </div>
          <p class="docker-status-desc">Docker Desktopを起動してから、状態を再確認してください。</p>
          <div class="docker-status-actions">
            <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>
        </div>`;
    case "load-error":
      return `
        <div class="local-asr-engine-card">
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-error, #ef4444);">error</span>
            <span>${escapeHtml(state.message)}</span>
          </div>
          <div class="docker-status-actions">
            <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>
        </div>`;
    case "engines": {
      if (state.statuses.length === 0) {
        // ステータスが空でもactiveなinstall状態があれば描画
        if (state.installStates && state.installStates.size > 0) {
          return renderLocalAsrInstallCache([...state.installStates.values()]);
        }
        return `
          <div class="local-asr-engine-card">
            <div class="docker-status-row">
              <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-text-secondary);">info</span>
              <span>エンジンが定義されていません</span>
            </div>
          </div>`;
      }
      const isMacNative = state.statuses.some(e => e.dockerContext === "macos-native");
      const bannerHtml = !isMacNative && state.computeModeInfo
        ? renderLocalAsrComputeModeBanner(state.computeModeInfo, {
            saving: state.computeModeSaving,
            errorMessage: state.computeModeError,
          })
        : "";
      return bannerHtml + state.statuses.map(e =>
        renderLocalAsrEngineCard(e, state.installStates?.get(e.engine))
      ).join("");
    }
  }
}

/** キャッシュされたinstall状態だけから最低限のカードを描画するフォールバック */
export function renderLocalAsrInstallCache(installStates: LocalAsrInstallState[]): string {
  return installStates
    .filter(s => s.status === "installing" || s.status === "succeeded")
    .map(s => `
      <div class="local-asr-engine-card">
        <div class="local-asr-engine-header">
          <span class="local-asr-engine-name">${escapeHtml(s.engine)}</span>
          <span class="local-asr-engine-desc">日本語音声認識</span>
        </div>
        <div class="local-asr-engine-status" data-install-engine-status="${escapeHtml(s.engine)}">
          ${renderLocalAsrProgressBar(s.progress, s.message)}
        </div>
      </div>`)
    .join("");
}

export function renderLocalAsrProgressBar(percent: number, message: string): string {
  return `
    <div class="local-asr-install-progress">
      <div class="local-asr-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}">
        <div class="local-asr-progress-fill" style="width: ${percent}%"></div>
      </div>
      <div class="local-asr-progress-percent">${percent}%</div>
      <div class="local-asr-progress-message">${escapeHtml(message)}</div>
    </div>`;
}

export function renderLocalAsrEngineCard(e: LocalAsrEngineStatus, installState?: LocalAsrInstallState): string {
  const state = getLocalAsrUiState(e, installState);
  const variant = getLocalAsrEngineVariant(e);
  const installBtnLabel =
    variant === "cpu"
      ? "CPU版をインストール"
      : variant === "cu126"
        ? "GPU版をインストール"
        : "インストール";
  const updateBtnLabel =
    variant === "cpu"
      ? "CPU版に更新"
      : variant === "cu126"
        ? "GPU版に更新"
        : "更新";
  const installedLabel =
    variant === "cpu"
      ? "インストール済み（CPU）"
      : variant === "cu126"
        ? "インストール済み（GPU / CUDA）"
        : "インストール済み";
  const variantBadgeHtml =
    variant === "cpu"
      ? `<span class="local-asr-variant-badge local-asr-variant-badge-cpu">CPU</span>`
      : variant === "cu126"
        ? `<span class="local-asr-variant-badge local-asr-variant-badge-gpu">GPU (CUDA)</span>`
        : "";
  const cpuNoteHtml =
    variant === "cpu"
      ? `<p class="docker-status-desc">NVIDIA GPU が使用できない（または手動で CPU 版を選択中の）ため、CPU 版で動作します。処理に時間がかかる場合があります。</p>`
      : "";

  let statusHtml: string;
  switch (state) {
    case "loading":
      statusHtml = `
        <div class="docker-status-row">
          <span class="material-symbols-outlined spin" style="font-size: 18px; color: var(--color-text-secondary);">progress_activity</span>
          <span>状態を確認しています…</span>
        </div>`;
      break;
    case "no-docker":
    case "docker-stopped":
      if (e.dockerContext === "macos-native") {
        statusHtml = `
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-error, #ef4444);">error</span>
            <span>ランタイム（uv / ffmpeg）が見つかりません</span>
          </div>
          <p class="docker-status-desc">${escapeHtml(e.errorMessage ?? "uv と ffmpeg をインストールしてから、状態を再確認してください。")}</p>
          <div class="docker-status-actions">
            <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>`;
        break;
      }
      if (state === "no-docker") {
        statusHtml = `
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-error, #ef4444);">error</span>
            <span>Dockerがインストールされていません</span>
          </div>
          <p class="docker-status-desc">ローカルASRを使用するには、Docker Desktopのインストールが必要です。上の「Docker Desktop」セクションを確認してください。</p>
          <div class="docker-status-actions">
            <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>`;
      } else {
        statusHtml = `
          <div class="docker-status-row">
            <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-warning, #f59e0b);">warning</span>
            <span>Docker Desktopが起動していません</span>
          </div>
          <p class="docker-status-desc">Docker Desktopを起動してから、状態を再確認してください。</p>
          <div class="docker-status-actions">
            <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
              <span class="material-symbols-outlined">refresh</span>
              状態を再確認
            </button>
          </div>`;
      }
      break;
    case "installing":
      statusHtml = `
        <div class="local-asr-engine-status" data-install-engine-status="${escapeHtml(e.engine)}">
          ${renderLocalAsrProgressBar(installState?.progress ?? 0, installState?.message ?? "インストールを準備しています…")}
        </div>`;
      break;
    case "install-succeeded":
      statusHtml = `
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-success, #22c55e);">check_circle</span>
          <span>インストール完了。状態を確認しています…</span>
        </div>
        <div class="docker-status-actions">
          <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
            <span class="material-symbols-outlined">refresh</span>
            状態を再確認
          </button>
        </div>`;
      break;
    case "install-failed": {
      const errorDetail = installState?.errorDetail?.trim() ?? "";
      const errorLogHtml = errorDetail
        ? `
        <details class="local-asr-error-details" open>
          <summary>エラーログ</summary>
          <pre class="local-asr-error-log">${escapeHtml(errorDetail)}</pre>
        </details>`
        : "";
      const copyErrorBtnHtml = errorDetail
        ? `
          <button class="btn-docker-refresh" type="button" data-copy-install-error="${escapeHtml(e.engine)}">
            <span class="material-symbols-outlined">content_copy</span>
            ログをコピー
          </button>`
        : "";
      statusHtml = `
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-error, #ef4444);">error</span>
          <span>${escapeHtml(installState?.message ?? "インストールに失敗しました")}</span>
        </div>
        ${errorLogHtml}
        <div class="docker-status-actions">
          <button class="btn-docker-start btn-local-asr-install" type="button" data-install-engine="${escapeHtml(e.engine)}">
            再試行
          </button>${copyErrorBtnHtml}
        </div>`;
      break;
    }
    case "not-installed":
      statusHtml = `
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="font-size: 18px; color: var(--outline);">info</span>
          <span>未インストール</span>
        </div>
        ${cpuNoteHtml}
        <div class="docker-status-actions">
          <button class="btn-docker-start btn-local-asr-install" type="button" data-install-engine="${escapeHtml(e.engine)}">
            <span class="material-symbols-outlined">download</span>
            ${escapeHtml(installBtnLabel)}
          </button>
          <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
            <span class="material-symbols-outlined">refresh</span>
            状態を再確認
          </button>
        </div>`;
      break;
    case "needs-update": {
      const details: string[] = [];
      if (e.environmentVersion) details.push(`現在のバージョン: ${escapeHtml(e.environmentVersion)}`);
      if (e.expectedEnvironmentVersion) details.push(`必要バージョン: ${escapeHtml(e.expectedEnvironmentVersion)}`);
      if (e.modelName) details.push(`モデル: ${escapeHtml(e.modelName)}`);
      statusHtml = `
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-warning, #f59e0b);">update</span>
          <span>更新が必要</span>
        </div>
        ${details.length > 0 ? `<div class="local-asr-details">${details.map(d => `<p class="docker-detail-item">${d}</p>`).join("")}</div>` : ""}
        <div class="docker-status-actions">
          <button class="btn-docker-start btn-local-asr-install" type="button" data-install-engine="${escapeHtml(e.engine)}">
            <span class="material-symbols-outlined">update</span>
            ${escapeHtml(updateBtnLabel)}
          </button>
          <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
            <span class="material-symbols-outlined">refresh</span>
            状態を再確認
          </button>
          <button class="btn-danger-outline" type="button" data-uninstall-engine="${escapeHtml(e.engine)}">
            削除
          </button>
        </div>`;
      break;
    }
    case "installed": {
      const details: string[] = [];
      if (e.environmentVersion) details.push(`環境バージョン: ${escapeHtml(e.environmentVersion)}`);
      if (e.modelName) details.push(`モデル: ${escapeHtml(e.modelName)}`);
      statusHtml = `
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-success, #22c55e);">check_circle</span>
          <span>${escapeHtml(installedLabel)}</span>
        </div>
        ${details.length > 0 ? `<div class="local-asr-details">${details.map(d => `<p class="docker-detail-item">${d}</p>`).join("")}</div>` : ""}
        <div class="docker-status-actions">
          <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
            <span class="material-symbols-outlined">refresh</span>
            状態を再確認
          </button>
          <button class="btn-danger-outline" type="button" data-uninstall-engine="${escapeHtml(e.engine)}">
            削除
          </button>
        </div>`;
      break;
    }
    case "daemon-unavailable": {
      const desc = e.reason ?? e.errorMessage ?? "Docker Desktopの起動完了後に再確認してください。";
      statusHtml = `
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-warning, #f59e0b);">warning</span>
          <span>Docker Engineへ接続できませんでした</span>
        </div>
        <p class="docker-status-desc">${escapeHtml(desc)}</p>
        <div class="docker-status-actions">
          <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
            <span class="material-symbols-outlined">refresh</span>
            状態を再確認
          </button>
        </div>`;
      break;
    }
    case "inspect-error": {
      const desc = e.reason ?? e.errorMessage ?? "しばらく待ってから再確認してください。";
      const ctxLine = e.dockerContext ? `<p class="docker-detail-item">Docker context: ${escapeHtml(e.dockerContext)}</p>` : "";
      statusHtml = `
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="font-size: 18px; color: var(--color-error, #ef4444);">error</span>
          <span>インストール状態を確認できませんでした</span>
        </div>
        <p class="docker-status-desc">${escapeHtml(desc)}</p>
        ${ctxLine ? `<div class="local-asr-details">${ctxLine}</div>` : ""}
        <div class="docker-status-actions">
          <button class="btn-docker-refresh" type="button" data-local-asr-refresh>
            <span class="material-symbols-outlined">refresh</span>
            状態を再確認
          </button>
        </div>`;
      break;
    }
  }

  return `
    <div class="local-asr-engine-card" data-local-asr-engine="${escapeHtml(e.engine)}">
      <div class="local-asr-engine-header">
        <span class="local-asr-engine-name">${escapeHtml(e.displayName)}</span>
        ${variantBadgeHtml}
        <span class="local-asr-engine-desc">日本語音声認識</span>
      </div>
      <div class="local-asr-engine-status">
        ${statusHtml}
      </div>
    </div>`;
}
