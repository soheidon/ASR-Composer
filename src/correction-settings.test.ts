import { describe, it, expect, vi } from "vitest";
import {
  resolveCorrectionProvider,
  resolveCorrectionProviderDetailed,
  saveCorrectionSettings,
  parseOllamaTimeoutSecs,
  type SavedAppSettings,
} from "./correction-settings";

describe("correction-settings.ts", () => {
  describe("resolveCorrectionProvider", () => {
    it("Priority 1: correction_model が設定されている場合はそれを最優先で使用する", async () => {
      const mockSettings: SavedAppSettings = {
        providers: {
          ollama: {
            base_url: "http://localhost:11434",
            default_model: "fallback-model:7b",
          },
        },
        asr_mode: "local",
        asr_engine: "reazonspeech",
        asr_languages: {},
        speaker_diarization: true,
        num_speakers: "auto",
        output_path: "",
        correction_enabled: true,
        correction_provider: "ollama",
        correction_model: "maternion/mimo-v2.6:9b",
      };

      const mockInvoke = vi.fn().mockImplementation(async (cmd: string) => {
        if (cmd === "load_api_settings") return mockSettings;
        throw new Error(`Unexpected command: ${cmd}`);
      });

      const resolved = await resolveCorrectionProvider(mockInvoke as any);
      expect(resolved).toEqual({
        providerId: "ollama",
        baseUrl: "http://localhost:11434",
        model: "maternion/mimo-v2.6:9b",
        mode: "standard",
        useDictionary: true,
        useBackground: true,
      });
    });

    it("Priority 2: correction_model が空文字で Ollama default_model がある場合はフォールバックする", async () => {
      const mockSettings: SavedAppSettings = {
        providers: {
          ollama: {
            base_url: "http://192.168.1.100:11434",
            default_model: "default-ollama:latest",
          },
        },
        asr_mode: "local",
        asr_engine: "reazonspeech",
        asr_languages: {},
        speaker_diarization: true,
        num_speakers: "auto",
        output_path: "",
        correction_enabled: true,
        correction_provider: "ollama",
        correction_model: "",
        correction_mode: "minimal",
        correction_use_dictionary: false,
        correction_use_background: true,
      };

      const mockInvoke = vi.fn().mockImplementation(async (cmd: string) => {
        if (cmd === "load_api_settings") return mockSettings;
        throw new Error(`Unexpected command: ${cmd}`);
      });

      const resolved = await resolveCorrectionProvider(mockInvoke as any);
      expect(resolved).toEqual({
        providerId: "ollama",
        baseUrl: "http://192.168.1.100:11434",
        model: "default-ollama:latest",
        mode: "minimal",
        useDictionary: false,
        useBackground: true,
      });
    });

    it("Correction Mode: 5段階 (minimal / conservative / standard / moderate / aggressive) を正しく解決する", async () => {
      for (const mode of ["minimal", "conservative", "standard", "moderate", "aggressive"] as const) {
        const mockSettings: SavedAppSettings = {
          providers: { ollama: { base_url: "http://localhost:11434", default_model: "test-model" } },
          asr_mode: "local",
          asr_engine: "reazonspeech",
          asr_languages: {},
          speaker_diarization: true,
          num_speakers: "auto",
          output_path: "",
          correction_mode: mode,
        };
        const mockInvoke = vi.fn().mockResolvedValue(mockSettings);
        const resolved = await resolveCorrectionProvider(mockInvoke as any);
        expect(resolved?.mode).toBe(mode);
      }
    });

    it("Legacy Settings: correction_mode 未定義時は 'standard' にデフォルト設定される", async () => {
      const mockSettings: SavedAppSettings = {
        providers: { ollama: { base_url: "http://localhost:11434", default_model: "test-model" } },
        asr_mode: "local",
        asr_engine: "reazonspeech",
        asr_languages: {},
        speaker_diarization: true,
        num_speakers: "auto",
        output_path: "",
      };
      const mockInvoke = vi.fn().mockResolvedValue(mockSettings);
      const resolved = await resolveCorrectionProvider(mockInvoke as any);
      expect(resolved?.mode).toBe("standard");
    });

    it("Invalid Mode: 不正な mode 値が渡された場合は 'standard' に安全にフォールバックする", async () => {
      const mockSettings: SavedAppSettings = {
        providers: { ollama: { base_url: "http://localhost:11434", default_model: "test-model" } },
        asr_mode: "local",
        asr_engine: "reazonspeech",
        asr_languages: {},
        speaker_diarization: true,
        num_speakers: "auto",
        output_path: "",
        correction_mode: "invalid-mode" as any,
      };
      const mockInvoke = vi.fn().mockResolvedValue(mockSettings);
      const resolved = await resolveCorrectionProvider(mockInvoke as any);
      expect(resolved?.mode).toBe("standard");
    });

    it("Priority 3: correction_model も default_model も空の場合は null を返す", async () => {
      const mockSettings: SavedAppSettings = {
        providers: {
          ollama: {
            base_url: "http://localhost:11434",
            default_model: "",
          },
        },
        asr_mode: "local",
        asr_engine: "reazonspeech",
        asr_languages: {},
        speaker_diarization: true,
        num_speakers: "auto",
        output_path: "",
        correction_enabled: true,
        correction_provider: "ollama",
        correction_model: "",
      };

      const mockInvoke = vi.fn().mockImplementation(async (cmd: string) => {
        if (cmd === "load_api_settings") return mockSettings;
        throw new Error(`Unexpected command: ${cmd}`);
      });

      const resolved = await resolveCorrectionProvider(mockInvoke as any);
      expect(resolved).toBeNull();
    });

    it("load_api_settings が失敗した場合は null を返す", async () => {
      const mockInvoke = vi.fn().mockRejectedValue(new Error("Disk IO error"));
      const resolved = await resolveCorrectionProvider(mockInvoke as any);
      expect(resolved).toBeNull();
    });
  });

  describe("saveCorrectionSettings", () => {
    it("save_correction_settings コマンドを正しい引数（modeを含む）で呼び出す", async () => {
      const mockInvoke = vi.fn().mockResolvedValue(undefined);

      await saveCorrectionSettings(
        {
          correction_enabled: true,
          correction_provider: "ollama",
          correction_model: "maternion/mimo-v2.6:9b",
          correction_mode: "aggressive",
          correction_use_dictionary: true,
          correction_use_background: false,
        },
        mockInvoke as any,
      );

      expect(mockInvoke).toHaveBeenCalledWith("save_correction_settings", {
        enabled: true,
        provider: "ollama",
        model: "maternion/mimo-v2.6:9b",
        mode: "aggressive",
        useDictionary: true,
        useBackground: false,
      });
    });

    it("cli:dsh や bare な api / cli / openai / unknown:foo は unsupported_provider を返す", async () => {
      for (const [providerId, modelId] of [
        ["api", ""],
        ["cli", ""],
        ["cli:dsh", "deepseek-chat"],
        ["openai", "gpt-5"],
        ["unknown:foo", "bar"],
      ]) {
        const mockInvoke = vi.fn().mockResolvedValue({
          providers: { ollama: { base_url: "http://localhost:11434", default_model: "gemma3:4b" } },
          correction_provider: providerId,
          correction_model: modelId,
        });
        expect(await resolveCorrectionProvider(mockInvoke as any)).toBeNull();
        expect(await resolveCorrectionProviderDetailed(mockInvoke as any)).toEqual({
          status: "unsupported_provider",
          providerId,
        });
      }
    });

    it("cli:antigravity / cli:codex / api:openai / api:anthropic をオプション付きで解決する", async () => {
      for (const [providerId, storageKey, model, expectedBaseUrl] of [
        ["cli:antigravity", "cli:antigravity", "gemini-4-hydrogen", ""],
        ["cli:codex", "cli:codex", "gpt-6-luna", ""],
        ["api:openai", "openai", "gpt-5.4-mini", "https://api.openai.com/v1"],
        ["api:anthropic", "anthropic", "claude-sonnet", "https://api.anthropic.com"],
      ] as const) {
        const mockInvoke = vi.fn().mockResolvedValue({
          providers: {
            [storageKey]: {
              base_url: expectedBaseUrl || undefined,
              default_model: "fallback-model",
              options: {
                reasoning_effort: "high",
                thinking_mode: "thinking",
              },
            },
          },
          correction_provider: providerId,
          correction_model: model,
          correction_mode: "conservative",
        });

        const res = await resolveCorrectionProviderDetailed(mockInvoke as any);
        expect(res).toEqual({
          status: "ready",
          provider: {
            providerId,
            baseUrl: expectedBaseUrl,
            model,
            mode: "conservative",
            reasoningEffort: "high",
            thinkingMode: "thinking",
            useDictionary: true,
            useBackground: true,
          },
        });
      }
    });

    it("parseOllamaTimeoutSecs は 10〜7200 の整数のみ受け入れる", () => {
      expect(parseOllamaTimeoutSecs(undefined)).toBeUndefined();
      expect(parseOllamaTimeoutSecs(null)).toBeUndefined();
      expect(parseOllamaTimeoutSecs("")).toBeUndefined();
      expect(parseOllamaTimeoutSecs("0")).toBeUndefined();
      expect(parseOllamaTimeoutSecs("9")).toBeUndefined();
      expect(parseOllamaTimeoutSecs("10")).toBe(10);
      expect(parseOllamaTimeoutSecs("1800")).toBe(1800);
      expect(parseOllamaTimeoutSecs("7200")).toBe(7200);
      expect(parseOllamaTimeoutSecs("7201")).toBeUndefined();
      expect(parseOllamaTimeoutSecs("abc")).toBeUndefined();
      expect(parseOllamaTimeoutSecs("12.5")).toBeUndefined();
    });

    it("resolveCorrectionProviderDetailed は ollama の有効な timeout_secs のみ timeoutSecs として返す", async () => {
      const validInvoke = vi.fn().mockResolvedValue({
        providers: {
          ollama: {
            base_url: "http://localhost:11434",
            default_model: "gemma4:26b",
            options: { timeout_secs: "900" },
          },
        },
        correction_provider: "ollama",
        correction_model: "gemma4:26b",
      });
      const validRes = await resolveCorrectionProviderDetailed(validInvoke as any);
      expect(validRes.status).toBe("ready");
      if (validRes.status === "ready") {
        expect(validRes.provider.timeoutSecs).toBe(900);
      }

      const invalidInvoke = vi.fn().mockResolvedValue({
        providers: {
          ollama: {
            base_url: "http://localhost:11434",
            default_model: "gemma4:26b",
            options: { timeout_secs: "5" },
          },
        },
        correction_provider: "ollama",
        correction_model: "gemma4:26b",
      });
      const invalidRes = await resolveCorrectionProviderDetailed(invalidInvoke as any);
      expect(invalidRes.status).toBe("ready");
      if (invalidRes.status === "ready") {
        expect(invalidRes.provider.timeoutSecs).toBeUndefined();
      }
    });
  });
});
