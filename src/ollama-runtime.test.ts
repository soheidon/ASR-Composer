import { describe, expect, it } from "vitest";
import { renderOllamaRuntimeCard, type OllamaRuntimeStatus } from "./ollama-runtime";

function baseStatus(overrides: Partial<OllamaRuntimeStatus> = {}): OllamaRuntimeStatus {
  return {
    installed: true,
    cliPath: "/opt/homebrew/bin/ollama",
    cliVersion: "ollama version is 0.12.0",
    serviceRunning: true,
    serverVersion: "0.12.0",
    packageManager: "homebrew",
    packageManagerAvailable: true,
    managedByPackageManager: true,
    canStartService: true,
    updateChecked: false,
    updateAvailable: false,
    latestVersion: null,
    error: null,
    ...overrides,
  };
}

describe("renderOllamaRuntimeCard", () => {
  it("renders checking state when status is null", () => {
    const html = renderOllamaRuntimeCard(null);
    expect(html).toContain("docker-status-checking");
    expect(html).toContain("Ollamaランタイムの状態を確認しています");
  });

  it("renders uninstalled state with package manager available", () => {
    const html = renderOllamaRuntimeCard(
      baseStatus({
        installed: false,
        cliPath: null,
        cliVersion: null,
        serviceRunning: false,
        serverVersion: null,
        packageManager: "winget",
        packageManagerAvailable: true,
        managedByPackageManager: false,
      }),
    );
    expect(html).toContain("Ollama がインストールされていません");
    expect(html).toContain("WinGet");
    expect(html).toContain("data-ollama-runtime-install");
    expect(html).not.toMatch(/data-ollama-runtime-install\s+disabled/);
  });

  it("disables install button when package manager is unavailable", () => {
    const html = renderOllamaRuntimeCard(
      baseStatus({
        installed: false,
        cliPath: null,
        cliVersion: null,
        serviceRunning: false,
        serverVersion: null,
        packageManager: "homebrew",
        packageManagerAvailable: false,
        managedByPackageManager: false,
      }),
    );
    expect(html).toContain("Homebrew が見つかりません");
    expect(html).toContain("data-homebrew-install-guide");
    expect(html).toContain("data-copy-homebrew-cmd");
    expect(html).toMatch(/data-ollama-runtime-install\s+disabled/);
  });

  it("renders WinGet missing guide when winget is unavailable", () => {
    const html = renderOllamaRuntimeCard(
      baseStatus({
        installed: false,
        cliPath: null,
        cliVersion: null,
        serviceRunning: false,
        serverVersion: null,
        packageManager: "winget",
        packageManagerAvailable: false,
        managedByPackageManager: false,
      }),
    );
    expect(html).toContain("data-winget-missing-guide");
    expect(html).toMatch(/data-ollama-runtime-install\s+disabled/);
  });

  it("renders installed and stopped state with start button enabled", () => {
    const html = renderOllamaRuntimeCard(
      baseStatus({
        serviceRunning: false,
        serverVersion: null,
        canStartService: true,
      }),
    );
    expect(html).toContain("Ollama はインストール済みですが起動していません");
    expect(html).toContain("data-ollama-runtime-start");
    expect(html).not.toMatch(/data-ollama-runtime-start\s+disabled/);
  });

  it("renders running state without start button or upgrade button before check", () => {
    const html = renderOllamaRuntimeCard(baseStatus({ serviceRunning: true }));
    expect(html).toContain("Ollama は起動中で利用可能です");
    expect(html).not.toContain("data-ollama-runtime-start");
    expect(html).not.toContain("data-ollama-runtime-upgrade");
    expect(html).toContain("ollama version is 0.12.0");
  });

  it("renders update available and shows upgrade button", () => {
    const html = renderOllamaRuntimeCard(
      baseStatus({
        updateChecked: true,
        updateAvailable: true,
        latestVersion: "0.13.0",
      }),
    );
    expect(html).toContain("新しいバージョン (0.13.0) が利用可能です");
    expect(html).toContain("data-ollama-runtime-upgrade");
    expect(html).not.toMatch(/data-ollama-runtime-upgrade\s+disabled/);
  });

  it("renders up-to-date and hides upgrade button", () => {
    const html = renderOllamaRuntimeCard(
      baseStatus({
        updateChecked: true,
        updateAvailable: false,
      }),
    );
    expect(html).toContain("最新バージョンです");
    expect(html).not.toContain("data-ollama-runtime-upgrade");
  });

  it("disables update check and hides upgrade button for unmanaged installs", () => {
    const html = renderOllamaRuntimeCard(
      baseStatus({
        packageManager: "homebrew",
        managedByPackageManager: false,
      }),
    );
    expect(html).toContain("Homebrew 管理外で導入されているため、更新ボタンは無効です");
    expect(html).toMatch(/data-ollama-runtime-check-update\s+disabled/);
    expect(html).not.toContain("data-ollama-runtime-upgrade");
  });

  it("escapes dynamic HTML values", () => {
    const html = renderOllamaRuntimeCard(
      baseStatus({
        cliVersion: "<script>alert(1)</script>",
        updateChecked: true,
        updateAvailable: true,
        latestVersion: "<img src=x onerror=alert(2)>",
      }),
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(2)&gt;");
  });
});
