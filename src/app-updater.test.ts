import { describe, it, expect, vi, beforeEach } from "vitest";
import { createAppUpdaterController, type UpdateHandle } from "./app-updater";

function mountHeaderDom(html: string): HTMLElement {
  document.body.innerHTML = `<div id="app"><div class="header-updater">${html}</div></div>`;
  return document.getElementById("app")!;
}

describe("app-updater header controller", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("shows inline '現在最新版です' next to Settings without any popup when no update is available", async () => {
    const checkForUpdate = vi.fn().mockResolvedValue(null);
    const restartApp = vi.fn().mockResolvedValue(undefined);
    const ctrl = createAppUpdaterController({ checkForUpdate, restartApp });

    const root = mountHeaderDom(ctrl.renderHtml());
    const checkBtn = root.querySelector<HTMLButtonElement>("#btnCheckAppUpdate")!;
    expect(checkBtn).toBeTruthy();
    expect(checkBtn.textContent).toBe("アップデートを確かめる");

    await ctrl.checkForUpdates(root);

    expect(checkForUpdate).toHaveBeenCalledTimes(1);
    const statusEl = root.querySelector<HTMLElement>("#appUpdateStatusText");
    expect(statusEl).toBeTruthy();
    expect(statusEl!.textContent).toBe("現在最新版です");
    expect(statusEl!.classList.contains("is-current")).toBe(true);
    expect(root.querySelector("#btnInstallAppUpdate")).toBeNull();
  });

  it("shows blue update button (btn-primary) when update is available and triggers downloadAndInstall + restart", async () => {
    const downloadAndInstall = vi.fn(async (onEvent) => {
      onEvent?.({ event: "Started", data: { contentLength: 100 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 50 } });
      onEvent?.({ event: "Finished" });
    });
    const closeMock = vi.fn().mockResolvedValue(undefined);
    const mockUpdate: UpdateHandle = {
      version: "0.10.0",
      downloadAndInstall,
      close: closeMock,
    };

    const checkForUpdate = vi.fn().mockResolvedValue(mockUpdate);
    const restartApp = vi.fn().mockResolvedValue(undefined);
    const ctrl = createAppUpdaterController({ checkForUpdate, restartApp });

    const root = mountHeaderDom(ctrl.renderHtml());
    await ctrl.checkForUpdates(root);

    const installBtn = root.querySelector<HTMLButtonElement>("#btnInstallAppUpdate");
    expect(installBtn).toBeTruthy();
    expect(installBtn!.classList.contains("btn-primary")).toBe(true);
    expect(installBtn!.textContent).toContain("アップデート (v0.10.0)");

    // Simulate page re-render (e.g. navigating to Settings) and verify state persists
    const reRenderedRoot = mountHeaderDom(ctrl.renderHtml());
    expect(reRenderedRoot.querySelector("#btnInstallAppUpdate")).toBeTruthy();

    await ctrl.installAvailableUpdate(reRenderedRoot);

    expect(downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(restartApp).toHaveBeenCalledTimes(1);
  });

  it("closes previous Update handle on consecutive checks and on dispose, and shows inline error on failure", async () => {
    const closeFirst = vi.fn().mockResolvedValue(undefined);
    const firstUpdate: UpdateHandle = {
      version: "0.10.0",
      downloadAndInstall: vi.fn(),
      close: closeFirst,
    };
    const checkForUpdate = vi
      .fn()
      .mockResolvedValueOnce(firstUpdate)
      .mockRejectedValueOnce(new Error("network offline"));
    const restartApp = vi.fn().mockResolvedValue(undefined);

    const ctrl = createAppUpdaterController({ checkForUpdate, restartApp });
    const root = mountHeaderDom(ctrl.renderHtml());

    await ctrl.checkForUpdates(root);
    expect(ctrl.getSnapshot().state).toBe("available");

    await ctrl.checkForUpdates(root);
    expect(closeFirst).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot().state).toBe("error");
    const statusEl = root.querySelector<HTMLElement>("#appUpdateStatusText");
    expect(statusEl!.textContent).toBe("更新確認に失敗しました");
    expect(statusEl!.getAttribute("title")).toContain("network offline");

    // Dispose when holding an update
    const closeSecond = vi.fn().mockResolvedValue(undefined);
    checkForUpdate.mockResolvedValueOnce({
      version: "0.10.1",
      downloadAndInstall: vi.fn(),
      close: closeSecond,
    });
    await ctrl.checkForUpdates(root);
    await ctrl.dispose();
    expect(closeSecond).toHaveBeenCalledTimes(1);
  });
});
