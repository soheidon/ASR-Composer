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

  it("renders LLM-jp-4.2 8B card with HF GGUF tag and without unverified speed claims", () => {
    const llmJp = baseModel({
      id: "llm-jp-4.2-8b",
      modelTag: "hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M",
      displayName: "LLM-jp-4.2 8B",
      quantization: "4bit (Q4_K_M)",
      description:
        "国立情報学研究所が開発した日本語重視のローカルモデル。GPUを搭載していないPCでの利用候補です。CPU実行時は処理に時間がかかる場合があります（推奨システムメモリはアプリ側の目安で、文脈長などに応じて追加メモリを使用します）。",
      approxSizeLabel: "約 5.5 GB",
      recommendedRamLabel: "16 GB 以上",
      gpuNote: "必須ではありません",
      installed: false,
    });
    const uninstalledHtml = renderOllamaModelCard(llmJp, {
      serviceRunning: true,
      isRemoteEndpoint: false,
      activePullModel: null,
      progress: null,
    });
    expect(uninstalledHtml).toContain("LLM-jp-4.2 8B");
    expect(uninstalledHtml).toContain("4bit (Q4_K_M)");
    expect(uninstalledHtml).toContain("hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M");
    expect(uninstalledHtml).toContain("約 5.5 GB");
    expect(uninstalledHtml).toContain("推奨システムメモリ: 16 GB 以上");
    expect(uninstalledHtml).toContain("GPU: 必須ではありません");
    expect(uninstalledHtml).toContain("文脈長などに応じて追加メモリを使用します");
    expect(uninstalledHtml).toContain("CPU実行時は処理に時間がかかる場合があります");
    expect(uninstalledHtml).toContain(
      'data-ollama-model-pull="hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M"',
    );
    expect(uninstalledHtml).not.toContain("高速");
    expect(uninstalledHtml).not.toContain("CPUでも快適");

    const withoutGpuNoteHtml = renderOllamaModelCard(baseModel(), {
      serviceRunning: true,
      isRemoteEndpoint: false,
      activePullModel: null,
      progress: null,
    });
    expect(withoutGpuNoteHtml).toContain("推奨システムメモリ: 16 GB 以上");
    expect(withoutGpuNoteHtml).not.toContain("GPU:");

    const installedHtml = renderOllamaModelCard(
      { ...llmJp, installed: true },
      {
        serviceRunning: true,
        isRemoteEndpoint: false,
        activePullModel: null,
        progress: null,
      },
    );
    expect(installedHtml).toContain("インストール済み");
    expect(installedHtml).toContain(
      'data-ollama-model-benchmark="hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M"',
    );
    expect(installedHtml).toContain("速度を計測");
    expect(installedHtml).toContain(
      'data-ollama-model-delete="hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M"',
    );
    expect(uninstalledHtml).not.toContain("data-ollama-model-benchmark");

    const remoteInstalledHtml = renderOllamaModelCard(
      { ...llmJp, installed: true },
      {
        serviceRunning: true,
        isRemoteEndpoint: true,
        activePullModel: null,
        progress: null,
      },
    );
    expect(remoteInstalledHtml).toMatch(
      /data-ollama-model-benchmark="hf\.co\/llm-jp\/llm-jp-4\.2-8b-thinking-GGUF:Q4_K_M"\s+disabled/,
    );
  });
});
