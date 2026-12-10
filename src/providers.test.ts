import { describe, it, expect } from "vitest";
import { asrProviders, visibleAsrProviders, llmProviders, cloudLlmProviders } from "./providers";

describe("asrProviders", () => {
  it("has the expected id, company, name in order", () => {
    expect(asrProviders.map(({ id, company, name }) => ({ id, company, name }))).toEqual([
      { id: "google_stt", company: "Google Cloud", name: "Speech-to-Text" },
      { id: "openai_audio", company: "OpenAI", name: "Audio API" },
      { id: "azure_speech", company: "Microsoft Azure", name: "Azure Speech" },
      { id: "xiaomi_mimo_asr", company: "Xiaomi MiMo", name: "Speech Recognition" },
      { id: "groq_speech", company: "Groq", name: "Speech API" },
      { id: "deepgram", company: "Deepgram", name: "Speech API" },
      { id: "assemblyai", company: "AssemblyAI", name: "Speech API" },
    ]);
  });

  it("visibleAsrProviders exposes only timestamp-supported GCP and Xiaomi MiMo providers", () => {
    expect(visibleAsrProviders.map((p) => p.id)).toEqual(["google_stt", "xiaomi_mimo_asr"]);
  });
});

describe("llmProviders", () => {
  it("has the expected id, company, name in order", () => {
    expect(llmProviders.map(({ id, company, name }) => ({ id, company, name }))).toEqual([
      { id: "openai", company: "OpenAI", name: "GPT" },
      { id: "anthropic", company: "Anthropic", name: "Claude" },
      { id: "gemini", company: "Google", name: "Gemini" },
      { id: "deepseek", company: "DeepSeek", name: "DeepSeek Models" },
      { id: "openrouter", company: "OpenRouter", name: "Model Gateway" },
      { id: "mistral", company: "Mistral AI", name: "Mistral" },
      { id: "groq", company: "Groq", name: "GroqCloud" },
      { id: "ollama", company: "Ollama", name: "ローカルLLMランタイム" },
      { id: "xiaomi_mimo", company: "Xiaomi MiMo", name: "MiMo" },
      { id: "moonshot", company: "Moonshot AI", name: "Kimi" },
      { id: "minimax", company: "MiniMax", name: "MiniMax Models" },
      { id: "zai_glm", company: "Z.AI", name: "GLM" },
    ]);
  });
});

describe("cloudLlmProviders", () => {
  it("excludes ollama", () => {
    expect(cloudLlmProviders.find(p => p.id === "ollama")).toBeUndefined();
  });

  it("maintains order from llmProviders with ollama removed", () => {
    const expected = llmProviders.filter(p => p.id !== "ollama").map(p => p.id);
    expect(cloudLlmProviders.map(p => p.id)).toEqual(expected);
  });
});

describe("provider ID uniqueness", () => {
  it("has no duplicate IDs within asrProviders", () => {
    const ids = asrProviders.map(p => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has no duplicate IDs within llmProviders", () => {
    const ids = llmProviders.map(p => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has no duplicate IDs across all providers", () => {
    const allIds = [...asrProviders.map(p => p.id), ...llmProviders.map(p => p.id)];
    expect(new Set(allIds).size).toBe(allIds.length);
  });
});

describe("model source classification", () => {
  it("lists API-backed providers in expected order", () => {
    const apiProviderIds = [...asrProviders, ...llmProviders]
      .filter(p => p.modelSource === "api")
      .map(p => p.id);
    expect(apiProviderIds).toEqual([
      "openai_audio",
      "groq_speech",
      "openai",
      "anthropic",
      "gemini",
      "deepseek",
      "openrouter",
      "mistral",
      "groq",
      "ollama",
      "xiaomi_mimo",
      "moonshot",
      "minimax",
    ]);
  });

  it("lists manual-entry providers in expected order", () => {
    const manualProviderIds = [...asrProviders, ...llmProviders]
      .filter(p => p.modelSource === "manual")
      .map(p => p.id);
    expect(manualProviderIds).toEqual([
      "google_stt",
      "azure_speech",
      "deepgram",
      "assemblyai",
      "zai_glm",
    ]);
  });

  it("lists static-model providers", () => {
    const staticProviderIds = [...asrProviders, ...llmProviders]
      .filter(p => p.modelSource === "static")
      .map(p => p.id);
    expect(staticProviderIds).toEqual(["xiaomi_mimo_asr"]);
  });

  it("allows manual fallback for every current API-backed provider", () => {
    const apiProviders = [...asrProviders, ...llmProviders]
      .filter(p => p.modelSource === "api");
    expect(apiProviders.every(p => p.allowManualModel)).toBe(true);
  });
});

describe("API provider env and defaultBaseUrl", () => {
  const apiProviders = [...asrProviders, ...llmProviders]
    .filter(p => p.modelSource === "api");

  // ollama はAPIキー不要のため env が空文字
  const nonOllamaApiProviders = apiProviders.filter(p => p.id !== "ollama");

  it.each(nonOllamaApiProviders)(
    "$id has non-empty env",
    (provider) => {
      expect(provider.env).toBeTruthy();
    }
  );

  it.each(apiProviders)(
    "$id has non-empty defaultBaseUrl",
    (provider) => {
      expect(provider.defaultBaseUrl).toBeTruthy();
    }
  );

  it("gemini uses GEMINI_API_KEY as default env", () => {
    const gemini = llmProviders.find(p => p.id === "gemini")!;
    expect(gemini.env).toBe("GEMINI_API_KEY");
  });
});

describe("Xiaomi MiMo LLM provider", () => {
  const mimo = llmProviders.find(p => p.id === "xiaomi_mimo")!;

  it("uses XIAOMI_API_KEY", () => {
    expect(mimo.env).toBe("XIAOMI_API_KEY");
  });

  it("has OpenAI-compatible base URL", () => {
    expect(mimo.defaultBaseUrl).toBe("https://api.xiaomimimo.com/v1");
  });

  it("has api model source (supports GET /models)", () => {
    expect(mimo.modelSource).toBe("api");
  });

  it("has preferred V2.5 models", () => {
    expect(mimo.preferredModels).toContain("mimo-v2.5");
    expect(mimo.preferredModels).toContain("mimo-v2.5-pro");
  });

  it("defaults to mimo-v2.5", () => {
    expect(mimo.defaultModel).toBe("mimo-v2.5");
  });

  it("allows manual model input", () => {
    expect(mimo.allowManualModel).toBe(true);
  });

  it("does not use MIMO_API_KEY", () => {
    expect(mimo.env).not.toBe("MIMO_API_KEY");
  });

  it("models URL has no double slash or double v1", () => {
    const url = `${mimo.defaultBaseUrl}/models`;
    expect(url).toBe("https://api.xiaomimimo.com/v1/models");
    const pathPortion = new URL(url).pathname;
    expect(pathPortion).not.toMatch(/\/\//);
  });

  it("chat completions URL is correct", () => {
    const url = `${mimo.defaultBaseUrl}/chat/completions`;
    expect(url).toBe("https://api.xiaomimimo.com/v1/chat/completions");
  });

  it("does not include deprecated V2 models", () => {
    expect(mimo.preferredModels?.some(m => m.includes("v2") && !m.includes("v2.5"))).toBeFalsy();
  });
});
