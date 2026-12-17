import { invoke } from "@tauri-apps/api/core";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";

export type AppUpdaterState =
  | "idle"
  | "checking"
  | "current"
  | "available"
  | "installing"
  | "error";

export interface UpdateHandle {
  version: string;
  downloadAndInstall(onEvent?: (event: DownloadEvent) => void): Promise<void>;
  close(): Promise<void>;
}

export interface AppUpdaterDeps {
  checkForUpdate: () => Promise<UpdateHandle | null>;
  restartApp: () => Promise<void>;
}

export interface AppUpdaterSnapshot {
  state: AppUpdaterState;
  availableVersion: string | null;
  progressPercent: number | null;
  errorMessage: string | null;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const defaultDeps: AppUpdaterDeps = {
  checkForUpdate: async () => (await check()) as Update | null,
  restartApp: async () => {
    await invoke("restart_app_for_update");
  },
};

export function createAppUpdaterController(deps: AppUpdaterDeps = defaultDeps) {
  let state: AppUpdaterState = "idle";
  let availableVersion: string | null = null;
  let progressPercent: number | null = null;
  let errorMessage: string | null = null;
  let currentUpdate: UpdateHandle | null = null;

  function getSnapshot(): AppUpdaterSnapshot {
    return {
      state,
      availableVersion,
      progressPercent,
      errorMessage,
    };
  }

  function renderHtml(): string {
    const isBusy = state === "checking" || state === "installing";
    const checkLabel = state === "checking" ? "確認中..." : "アップデートを確かめる";

    let statusHtml = "";
    if (state === "available" && availableVersion) {
      statusHtml = `<button type="button" class="btn-primary btn-sm header-update-btn" id="btnInstallAppUpdate" data-testid="btn-install-app-update">アップデート (v${escapeHtml(availableVersion)})</button>`;
    } else if (state === "current") {
      statusHtml = `<span class="header-update-status is-current" id="appUpdateStatusText" data-testid="app-update-status">現在最新版です</span>`;
    } else if (state === "installing") {
      const pctText = progressPercent !== null ? ` (${progressPercent}%)` : "";
      statusHtml = `<span class="header-update-status is-installing" id="appUpdateStatusText" data-testid="app-update-status">アップデート中...${pctText}</span>`;
    } else if (state === "error") {
      const titleAttr = errorMessage ? ` title="${escapeHtml(errorMessage)}"` : "";
      statusHtml = `<span class="header-update-status is-error" id="appUpdateStatusText" data-testid="app-update-status"${titleAttr}>更新確認に失敗しました</span>`;
    }

    return `<button type="button" class="btn-ghost btn-sm header-check-update-btn" id="btnCheckAppUpdate" data-testid="btn-check-app-update"${isBusy ? " disabled" : ""}>${checkLabel}</button>${statusHtml}`;
  }

  function syncDom(root: ParentNode | null | undefined = typeof document !== "undefined" ? document : null): void {
    if (!root) return;
    const container = root.querySelector<HTMLElement>(".header-updater");
    if (container) {
      container.innerHTML = renderHtml();
    }
  }

  async function closeCurrentUpdate(except?: UpdateHandle | null): Promise<void> {
    if (currentUpdate && currentUpdate !== except) {
      const prev = currentUpdate;
      currentUpdate = null;
      try {
        await prev.close();
      } catch {
        // Ignore close errors during cleanup
      }
    }
  }

  async function checkForUpdates(
    root: ParentNode | null | undefined = typeof document !== "undefined" ? document : null,
  ): Promise<void> {
    if (state === "checking" || state === "installing") {
      return;
    }
    state = "checking";
    errorMessage = null;
    progressPercent = null;
    syncDom(root);

    try {
      const nextUpdate = await deps.checkForUpdate();
      await closeCurrentUpdate(nextUpdate);
      currentUpdate = nextUpdate;

      if (nextUpdate) {
        availableVersion = nextUpdate.version;
        state = "available";
      } else {
        availableVersion = null;
        state = "current";
      }
    } catch (err: unknown) {
      await closeCurrentUpdate();
      availableVersion = null;
      errorMessage = err instanceof Error ? err.message : String(err);
      state = "error";
    } finally {
      syncDom(root);
    }
  }

  async function installAvailableUpdate(
    root: ParentNode | null | undefined = typeof document !== "undefined" ? document : null,
  ): Promise<void> {
    if (state !== "available" || !currentUpdate) {
      return;
    }
    const targetUpdate = currentUpdate;
    state = "installing";
    progressPercent = 0;
    errorMessage = null;
    syncDom(root);

    let totalBytes = 0;
    let downloadedBytes = 0;

    try {
      await targetUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          progressPercent = totalBytes > 0 ? 0 : null;
          syncDom(root);
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes > 0) {
            progressPercent = Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
          }
          syncDom(root);
        } else if (event.event === "Finished") {
          progressPercent = 100;
          syncDom(root);
        }
      });

      await closeCurrentUpdate();
      await deps.restartApp();
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
      state = "error";
      syncDom(root);
    }
  }

  function handleClick(
    target: HTMLElement | null,
    root: ParentNode | null | undefined = typeof document !== "undefined" ? document : null,
  ): boolean {
    if (!target) return false;
    if (target.closest("#btnCheckAppUpdate")) {
      void checkForUpdates(root);
      return true;
    }
    if (target.closest("#btnInstallAppUpdate")) {
      void installAvailableUpdate(root);
      return true;
    }
    return false;
  }

  async function dispose(): Promise<void> {
    await closeCurrentUpdate();
  }

  return {
    getSnapshot,
    renderHtml,
    syncDom,
    checkForUpdates,
    installAvailableUpdate,
    handleClick,
    dispose,
  };
}
