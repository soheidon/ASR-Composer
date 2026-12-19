import { describe, expect, it } from "vitest";
import {
  formatBytesGiB,
  renderOllamaModelCard,
  renderOllamaModelsSection,
  type OllamaCuratedModelStatus,
  type OllamaModelCatalogResponse,
  type OllamaModelPullProgress,
} from "./ollama-models";

function baseModel(overrides: Partial<OllamaCuratedModelStatus> = {}): OllamaCuratedModelStatus {
  return {
    id: "qwen3.5-9b",
    modelTag: "qwen3.5:9b",
    displayName: "Qwen 3.5 9B",
    quantization: "標準量子化",
    description: "軽量・高速モデル",
    approxSizeLabel: "約 6.6〜7.6 GB",
    recommendedRamLabel: "16 GB 以上",
    installed: false,
    installedSizeBytes: null,
    parameterSize: null,
    quantizationLevel: null,
    ...overrides,
  };
}

describe("formatBytesGiB", () => {
  it("formats GiB and MiB safely", () => {
    expect(formatBytesGiB(null)).toBeNull();
    expect(formatBytesGiB(0)).toBeNull();
    expect(formatBytesGiB(512 * 1024 * 1024)).toBe("512 MB");
    expect(formatBytesGiB(6.6 * 1024 * 1024 * 1024)).toBe("6.6 GB");
  });
});

describe("renderOllamaModelsSection", () => {
  it("renders checking state when catalog is null", () => {
    const html = renderOllamaModelsSection(null, new Map());
    expect(html).toContain("docker-status-checking");
    expect(html).toContain("推奨モデル一覧を確認しています");
  });

  it("disables buttons and shows notice when Ollama is not running", () => {
    const catalog: OllamaModelCatalogResponse = {
      serviceRunning: false,
      isRemoteEndpoint: false,
      activePullId: null,
      activePullModel: null,
      models: [baseModel()],
      error: null,
    };
    const html = renderOllamaModelsSection(catalog, new Map());
    expect(html).toContain("Ollama を起動すると推奨モデルをダウンロードできます");
    expect(html).toMatch(/data-ollama-model-pull="qwen3\.5:9b"\s+disabled/);
  });

  it("disables buttons and shows remote notice for remote endpoint", () => {
    const catalog: OllamaModelCatalogResponse = {
      serviceRunning: false,
      isRemoteEndpoint: true,
      activePullId: null,
      activePullModel: null,
      models: [baseModel()],
      error: null,
    };
    const html = renderOllamaModelsSection(catalog, new Map());
    expect(html).toContain("ローカル Ollama (http://localhost:11434) 接続時のみ利用できます");
    expect(html).toMatch(/data-ollama-model-pull="qwen3\.5:9b"\s+disabled/);
  });

  it("renders pulling progress bar and cancel button, disabling other models", () => {
    const progress: OllamaModelPullProgress = {
      pullId: 2,
      model: "qwen3.5:9b",
      phase: "downloading",
      status: "pulling abc",
      digest: "sha256:abc",
      completedBytes: 2 * 1024 * 1024 * 1024,
      totalBytes: 4 * 1024 * 1024 * 1024,
      percent: 50,
      message: "pulling abc",
    };
    const catalog: OllamaModelCatalogResponse = {
      serviceRunning: true,
      isRemoteEndpoint: false,
      activePullId: 2,
      activePullModel: "qwen3.5:9b",
      models: [
        baseModel(),
        baseModel({ id: "gemma4-26b", modelTag: "gemma4:26b", displayName: "Gemma 4 26B" }),
      ],
      error: null,
    };
    const html = renderOllamaModelsSection(catalog, new Map([["qwen3.5:9b", progress]]));
    expect(html).toContain("50%");
    expect(html).toContain("2.0 GB / 4.0 GB");
    expect(html).toContain('data-ollama-model-cancel="qwen3.5:9b"');
    expect(html).toMatch(/data-ollama-model-pull="gemma4:26b"\s+disabled/);
  });

  it("renders installed model with delete button only (no redundant set-default button)", () => {
    const html = renderOllamaModelCard(
      baseModel({
        installed: true,
        installedSizeBytes: 7 * 1024 * 1024 * 1024,
        quantizationLevel: "Q4_K_M",
      }),
      {
        serviceRunning: true,
        isRemoteEndpoint: false,
        activePullModel: null,
        progress: null,
      },
    );
    expect(html).toContain("インストール済み");
    expect(html).toContain("7.0 GB");
    expect(html).toContain("Q4_K_M");
    expect(html).not.toContain("data-ollama-model-use");
    expect(html).toContain('data-ollama-model-delete="qwen3.5:9b"');
  });

  it("escapes dynamic HTML payloads in progress messages", () => {
    const progress: OllamaModelPullProgress = {
      pullId: 1,
      model: "qwen3.5:9b",
      phase: "downloading",
      status: "<img src=x onerror=alert(1)>",
      digest: null,
      completedBytes: null,
      totalBytes: null,
      percent: null,
      message: "<script>alert(1)</script>",
    };
    const html = renderOllamaModelCard(baseModel(), {
      serviceRunning: true,
      isRemoteEndpoint: false,
      activePullModel: "qwen3.5:9b",
      progress,
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
  });
});
