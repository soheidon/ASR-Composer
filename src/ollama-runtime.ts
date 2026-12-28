import { escapeHtml } from "./docker";
import { renderHomebrewInstallGuide, renderWingetMissingGuide } from "./runtime-prereq-ui";

export interface OllamaRuntimeStatus {
  installed: boolean;
  cliPath: string | null;
  cliVersion: string | null;
  serviceRunning: boolean;
  serverVersion: string | null;
  packageManager: string | null;
  packageManagerAvailable: boolean;
  managedByPackageManager: boolean;
  canStartService: boolean;
  updateChecked: boolean;
  updateAvailable: boolean;
  latestVersion: string | null;
  error: string | null;
}

function packageManagerLabel(pm: string | null): string {
  if (pm === "homebrew") return "Homebrew";
  if (pm === "winget") return "WinGet";
  return "パッケージマネージャ";
}

export function renderOllamaRuntimeCard(status: OllamaRuntimeStatus | null): string {
  if (!status) {
    return `
      <div class="docker-status-card docker-status-checking">
        <div class="docker-status-row">
          <span class="material-symbols-outlined spin" style="color: var(--color-text-secondary);">progress_activity</span>
          <span>Ollamaランタイムの状態を確認しています…</span>
        </div>
      </div>`;
  }

  const pmLabel = packageManagerLabel(status.packageManager);

  if (!status.installed) {
    const desc = status.packageManagerAvailable
      ? `「インストール」ボタンから ${pmLabel} 経由で Ollama を導入できます。リモート Ollama サーバーを使う場合は下のエンドポイントURLを設定してください。`
      : `${pmLabel} が見つかりません。公式サイト（https://ollama.com）から導入するか、リモート Ollama サーバーのURLを設定してください。`;

    const prereqGuideHtml = !status.packageManagerAvailable
      ? status.packageManager === "homebrew"
        ? renderHomebrewInstallGuide()
        : status.packageManager === "winget"
          ? renderWingetMissingGuide()
          : ""
      : "";

    return `
      <div class="docker-status-card docker-status-error">
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="color: var(--color-error, #ef4444);">error</span>
          <span>Ollama がインストールされていません</span>
        </div>
        <p class="docker-status-desc">${escapeHtml(desc)}</p>
        ${prereqGuideHtml}
        <div class="docker-status-actions">
          <button class="btn-docker-start btn-ollama-runtime-action" type="button" data-ollama-runtime-install ${!status.packageManagerAvailable ? "disabled" : ""}>
            <span class="material-symbols-outlined">download</span>
            インストール
          </button>
          <button class="btn-docker-refresh" type="button" data-ollama-runtime-refresh>
            <span class="material-symbols-outlined">refresh</span>
            状態を再確認
          </button>
        </div>
      </div>`;
  }

  const isRunning = status.serviceRunning;
  const cardClass = isRunning ? "docker-status-ready" : "docker-status-warning";
  const iconHtml = isRunning
    ? `<span class="material-symbols-outlined" style="color: var(--color-success, #22c55e);">check_circle</span>`
    : `<span class="material-symbols-outlined" style="color: var(--color-warning, #f59e0b);">warning</span>`;
  const heading = isRunning
    ? "Ollama は起動中で利用可能です"
    : "Ollama はインストール済みですが起動していません";

  const versionLabel = status.cliVersion ?? status.serverVersion;
  const canUpdate = status.packageManagerAvailable && status.managedByPackageManager;
  const showUpgradeButton = canUpdate && status.updateChecked && status.updateAvailable;

  const updateInfoHtml = status.updateChecked
    ? status.updateAvailable
      ? `<p class="docker-detail-item" style="color: var(--color-warning, #f59e0b);"><strong>更新:</strong> 新しいバージョン (${escapeHtml(status.latestVersion ?? "最新")}) が利用可能です</p>`
      : `<p class="docker-detail-item" style="color: var(--color-success, #22c55e);"><strong>更新:</strong> 最新バージョンです</p>`
    : "";

  const unmanagedNote = !status.managedByPackageManager
    ? `<p class="docker-detail-item">※ ${escapeHtml(pmLabel)} 管理外で導入されているため、更新ボタンは無効です</p>`
    : "";

  return `
    <div class="docker-status-card ${cardClass}">
      <div class="docker-status-row">
        ${iconHtml}
        <span>${heading}</span>
      </div>
      <div class="docker-status-details">
        ${versionLabel ? `<p class="docker-detail-item"><strong>バージョン:</strong> ${escapeHtml(versionLabel)}</p>` : ""}
        ${updateInfoHtml}
        ${unmanagedNote}
      </div>
      <div class="docker-status-actions">
        ${
          !isRunning
            ? `<button class="btn-docker-start btn-ollama-runtime-action" type="button" data-ollama-runtime-start ${!status.canStartService ? "disabled" : ""}>
                <span class="material-symbols-outlined">play_arrow</span>
                Ollamaを起動
              </button>`
            : ""
        }
        <button class="btn-docker-refresh" type="button" data-ollama-runtime-check-update ${!canUpdate ? "disabled" : ""}>
          <span class="material-symbols-outlined">update</span>
          更新確認
        </button>
        ${
          showUpgradeButton
            ? `<button class="btn-docker-start btn-ollama-runtime-action" type="button" data-ollama-runtime-upgrade>
                <span class="material-symbols-outlined">upgrade</span>
                更新
              </button>`
            : ""
        }
        <button class="btn-docker-refresh" type="button" data-ollama-runtime-refresh>
          <span class="material-symbols-outlined">refresh</span>
          状態を再確認
        </button>
      </div>
    </div>`;
}
