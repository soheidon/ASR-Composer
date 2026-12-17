import { describe, it, expect, vi, beforeEach } from "vitest";
import { createAppUpdaterController, type UpdateHandle } from "./app-updater";

function mountHeaderDom(html: string): HTMLElement {
  document.body.innerHTML = `<div id="app"><div class="header-updater">${html}</div></div>`;
  return document.getElementById("app")!;
}

describe("app-updater icon-based header controller", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("renders only the unobtrusive grey 'update' local SVG icon in idle state with accessible label and tooltip", () => {
    const ctrl = createAppUpdaterController({
      checkForUpdate: vi.fn().mockResolvedValue(null),
      restartApp: vi.fn().mockResolvedValue(undefined),
      notify: vi.fn(),
    });

    const root = mountHeaderDom(ctrl.renderHtml());
    const checkBtn = root.querySelector<HTMLButtonElement>("#btnCheckAppUpdate")!;
    expect(checkBtn).toBeTruthy();
    expect(checkBtn.classList.contains("header-updater-btn--idle")).toBe(true);
    expect(checkBtn.getAttribute("title")).toBe("アップデートを確認");
    expect(checkBtn.getAttribute("aria-label")).toBe("アップデートを確認");
    expect(checkBtn.textContent?.trim()).toBe("");

    const svg = checkBtn.querySelector("svg.header-updater-svg");
    expect(svg).toBeTruthy();
    expect(svg!.getAttribute("data-icon")).toBe("update");
    expect(svg!.getAttribute("width")).toBe("20");
    expect(svg!.getAttribute("height")).toBe("20");
    expect(svg!.classList.contains("spin")).toBe(false);
  });

  it("spins the 'update' icon and prevents duplicate clicks while checking", async () => {
    let resolveCheck!: (val: UpdateHandle | null) => void;
    const checkForUpdate = vi.fn(
      () => new Promise<UpdateHandle | null>((resolve) => { resolveCheck = resolve; }),
    );
    const notify = vi.fn();
    const ctrl = createAppUpdaterController({
      checkForUpdate,
      restartApp: vi.fn().mockResolvedValue(undefined),
      notify,
    });

    const root = mountHeaderDom(ctrl.renderHtml());
    const pending = ctrl.checkForUpdates(root);

    const checkingBtn = root.querySelector<HTMLButtonElement>("#btnCheckAppUpdate")!;
    expect(checkingBtn.disabled).toBe(true);
    expect(checkingBtn.getAttribute("title")).toBe("アップデートを確認中");
    expect(checkingBtn.getAttribute("aria-label")).toBe("アップデートを確認中");
    expect(checkingBtn.querySelector("svg")?.classList.contains("spin")).toBe(true);

    // Duplicate check should be ignored while in-flight
    await ctrl.checkForUpdates(root);
    expect(checkForUpdate).toHaveBeenCalledTimes(1);

    resolveCheck(null);
    await pending;

    // Returns to grey 'update' icon without persistent text and notifies via existing dialog hook
    const afterBtn = root.querySelector<HTMLButtonElement>("#btnCheckAppUpdate")!;
    expect(afterBtn.disabled).toBe(false);
    expect(afterBtn.querySelector("svg")?.getAttribute("data-icon")).toBe("update");
    expect(afterBtn.querySelector("svg")?.classList.contains("spin")).toBe(false);
    expect(afterBtn.textContent?.trim()).toBe("");
    expect(notify).toHaveBeenCalledWith({
      title: "アップデート確認",
      message: "現在最新版です。",
      type: "info",
    });
  });

  it("switches to blue 'system_update_alt' icon and clickable 'アップデートがあります' text when available", async () => {
    const downloadAndInstall = vi.fn(async (onEvent) => {
      onEvent?.({ event: "Started", data: { contentLength: 100 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 50 } });
      onEvent?.({ event: "Finished" });
    });
    const closeMock = vi.fn().mockResolvedValue(undefined);
    const mockUpdate: UpdateHandle = {
      version: "0.10.1",
      downloadAndInstall,
      close: closeMock,
    };

    const checkForUpdate = vi.fn().mockResolvedValue(mockUpdate);
    const restartApp = vi.fn().mockResolvedValue(undefined);
    const ctrl = createAppUpdaterController({
      checkForUpdate,
      restartApp,
      notify: vi.fn(),
    });

    const root = mountHeaderDom(ctrl.renderHtml());
    await ctrl.checkForUpdates(root);

    const installBtn = root.querySelector<HTMLButtonElement>("#btnInstallAppUpdate")!;
    expect(installBtn).toBeTruthy();
    expect(installBtn.classList.contains("header-updater-btn--available")).toBe(true);
    expect(installBtn.getAttribute("title")).toBe("新しいバージョン v0.10.1 が利用可能です");
    expect(installBtn.getAttribute("aria-label")).toBe("アップデートがあります");

    const svg = installBtn.querySelector("svg.header-updater-svg");
    expect(svg?.getAttribute("data-icon")).toBe("system_update_alt");
    const label = installBtn.querySelector(".header-updater-label");
    expect(label?.textContent).toBe("アップデートがあります");

    // Simulate page re-render and click on text span inside the button
    const reRenderedRoot = mountHeaderDom(ctrl.renderHtml());
    const reRenderedLabel = reRenderedRoot.querySelector<HTMLElement>(".header-updater-label")!;
    expect(ctrl.handleClick(reRenderedLabel, reRenderedRoot)).toBe(true);

    await vi.waitFor(() => {
      expect(downloadAndInstall).toHaveBeenCalledTimes(1);
      expect(closeMock).toHaveBeenCalledTimes(1);
      expect(restartApp).toHaveBeenCalledTimes(1);
    });
  });

  it("returns to grey 'update' icon and notifies via notify() when check fails, and closes handle on dispose", async () => {
    const closeFirst = vi.fn().mockResolvedValue(undefined);
    const firstUpdate: UpdateHandle = {
      version: "0.10.1",
      downloadAndInstall: vi.fn(),
      close: closeFirst,
    };
    const checkForUpdate = vi
      .fn()
      .mockResolvedValueOnce(firstUpdate)
      .mockRejectedValueOnce(new Error("network offline"));
    const notify = vi.fn();

    const ctrl = createAppUpdaterController({
      checkForUpdate,
      restartApp: vi.fn().mockResolvedValue(undefined),
      notify,
    });
    const root = mountHeaderDom(ctrl.renderHtml());

    await ctrl.checkForUpdates(root);
    expect(ctrl.getSnapshot().state).toBe("available");

    await ctrl.checkForUpdates(root);
    expect(closeFirst).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot().state).toBe("error");

    const btn = root.querySelector<HTMLButtonElement>("#btnCheckAppUpdate")!;
    expect(btn).toBeTruthy();
    expect(btn.querySelector("svg")?.getAttribute("data-icon")).toBe("update");
    expect(btn.textContent?.trim()).toBe("");
    expect(notify).toHaveBeenCalledWith({
      title: "アップデート確認失敗",
      message: "アップデートの確認に失敗しました。\nnetwork offline",
      type: "error",
    });

    const closeSecond = vi.fn().mockResolvedValue(undefined);
    checkForUpdate.mockResolvedValueOnce({
      version: "0.10.2",
      downloadAndInstall: vi.fn(),
      close: closeSecond,
    });
    await ctrl.checkForUpdates(root);
    await ctrl.dispose();
    expect(closeSecond).toHaveBeenCalledTimes(1);
  });
});
