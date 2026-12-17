import { invoke } from "@tauri-apps/api/core";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { showAppDialog } from "./status";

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

export interface UpdaterNotification {
  title: string;
  message: string;
  type: "info" | "error";
}

export interface AppUpdaterDeps {
  checkForUpdate: () => Promise<UpdateHandle | null>;
  restartApp: () => Promise<void>;
  notify?: (notification: UpdaterNotification) => Promise<void> | void;
}

export interface AppUpdaterSnapshot {
  state: AppUpdaterState;
  availableVersion: string | null;
  progressPercent: number | null;
  errorMessage: string | null;
}

const UPDATE_SVG_PATH =
  "M480-120q-75 0-140.5-28.5t-114-77q-48.5-48.5-77-114T120-480q0-75 28.5-140.5t77-114q48.5-48.5 114-77T480-840q82 0 155.5 35T760-706v-94h80v240H600v-80h110q-41-56-101-88t-129-32q-117 0-198.5 81.5T200-480q0 117 81.5 198.5T480-200q105 0 183.5-68T756-440h82q-15 137-117.5 228.5T480-120Zm112-192L440-464v-216h80v184l128 128-56 56Z";

const SYSTEM_UPDATE_ALT_SVG_PATH =
  "M480-320 280-520l56-58 104 104v-326h80v326l104-104 56 58-200 200ZM160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h200v80H160v480h640v-480H600v-80h200q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Z";

function renderSvgIcon(pathData: string, iconName: string, spinning = false): string {
  const spinClass = spinning ? " spin" : "";
  return `<svg class="header-updater-svg${spinClass}" data-icon="${iconName}" viewBox="0 -960 960 960" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="${pathData}"/></svg>`;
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
  notify: async (notification) => {
    await showAppDialog({
      title: notification.title,
      message: notification.message,
      type: notification.type,
    });
  },
};

export function createAppUpdaterController(deps: AppUpdaterDeps = defaultDeps) {
  const notifyFn = deps.notify ?? defaultDeps.notify!;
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
    if (state === "available") {
      const tooltip = availableVersion
        ? `新しいバージョン v${escapeHtml(availableVersion)} が利用可能です`
        : "アップデートがあります";
      return `<button type="button" class="header-updater-btn header-updater-btn--available" id="btnInstallAppUpdate" data-testid="btn-install-app-update" title="${tooltip}" aria-label="アップデートがあります">${renderSvgIcon(SYSTEM_UPDATE_ALT_SVG_PATH, "system_update_alt")}<span class="header-updater-label">アップデートがあります</span></button>`;
    }

    if (state === "installing") {
      const pctText = progressPercent !== null ? ` (${progressPercent}%)` : "";
      return `<button type="button" class="header-updater-btn header-updater-btn--available" id="btnInstallAppUpdate" data-testid="btn-install-app-update" title="アップデート中" aria-label="アップデート中" disabled>${renderSvgIcon(UPDATE_SVG_PATH, "update", true)}<span class="header-updater-label">アップデート中...${pctText}</span></button>`;
    }

    const isChecking = state === "checking";
    const titleText = isChecking ? "アップデートを確認中" : "アップデートを確認";
    return `<button type="button" class="header-updater-btn header-updater-btn--idle" id="btnCheckAppUpdate" data-testid="btn-check-app-update" title="${titleText}" aria-label="${titleText}"${isChecking ? " disabled" : ""}>${renderSvgIcon(UPDATE_SVG_PATH, "update", isChecking)}</button>`;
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

    let notifyPayload: UpdaterNotification | null = null;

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
        notifyPayload = {
          title: "アップデート確認",
          message: "現在最新版です。",
          type: "info",
        };
      }
    } catch (err: unknown) {
      await closeCurrentUpdate();
      availableVersion = null;
      errorMessage = err instanceof Error ? err.message : String(err);
      state = "error";
      notifyPayload = {
        title: "アップデート確認失敗",
        message: `アップデートの確認に失敗しました。\n${errorMessage}`,
        type: "error",
      };
    } finally {
      syncDom(root);
    }

    if (notifyPayload) {
      await notifyFn(notifyPayload);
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
      await notifyFn({
        title: "アップデート失敗",
        message: `アップデートの適用に失敗しました。\n${errorMessage}`,
        type: "error",
      });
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
