import type { SavedAppSettings } from "../../correction-settings";
import { getProviderModels } from "../../modelCapabilities";
import type { InvokeFn } from "../../ollama-provider";
import type {
  AllApiKeyStatus,
  ApiKeyProviderItem,
  GatewayApiKeysClient,
  UpdateProviderModelSettingsArgs,
} from "./types";

export const LLM_API_KEY_PROVIDERS: readonly ApiKeyProviderItem[] = [
  {
    id: "deepseek",
    asrProviderId: "deepseek",
    displayName: "DeepSeek",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    defaultBaseUrl: "https://api.deepseek.com",
    preferredModels: getProviderModels("deepseek"),
  },
  {
    id: "mimo",
    asrProviderId: "xiaomi_mimo",
    displayName: "MiMo",
    apiKeyEnv: "XIAOMI_API_KEY",
    defaultBaseUrl: "https://api.xiaomimimo.com/v1",
    preferredModels: getProviderModels("mimo"),
  },
  {
    id: "zai",
    asrProviderId: "zai_glm",
    displayName: "GLM",
    apiKeyEnv: "ZAI_API_KEY",
    defaultBaseUrl: "https://api.z.ai/api/paas/v4",
    preferredModels: getProviderModels("zai"),
  },
  {
    id: "minimax",
    asrProviderId: "minimax",
    displayName: "MiniMax",
    apiKeyEnv: "MINIMAX_API_KEY",
    defaultBaseUrl: "https://api.minimax.io/v1",
    preferredModels: getProviderModels("minimax"),
  },
  {
    id: "kimi",
    asrProviderId: "moonshot",
    displayName: "Kimi",
    apiKeyEnv: "MOONSHOT_API_KEY",
    defaultBaseUrl: "https://api.moonshot.ai/v1",
    preferredModels: getProviderModels("kimi"),
  },
  {
    id: "kimi-code",
    asrProviderId: "kimi_code",
    displayName: "Kimi Code",
    apiKeyEnv: "KIMI_CODE_API_KEY",
    defaultBaseUrl: "https://api.kimi.com/coding/v1",
    preferredModels: getProviderModels("kimi-code"),
  },
  {
    id: "anthropic",
    asrProviderId: "anthropic",
    displayName: "Anthropic",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    defaultBaseUrl: "https://api.anthropic.com",
    preferredModels: getProviderModels("anthropic"),
  },
  {
    id: "openrouter",
    asrProviderId: "openrouter",
    displayName: "OpenRouter",
    apiKeyEnv: "OPENROUTER_API_KEY",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    preferredModels: getProviderModels("openrouter"),
  },
] as const;

export const CORRECTION_CLI_PROVIDERS: readonly { id: string; label: string }[] = [
  { id: "cli:codex", label: "Codex CLI" },
  { id: "cli:dsh", label: "DeepSeek Harness" },
  { id: "cli:antigravity", label: "Antigravity CLI" },
] as const;

export function findCorrectionApiProviderByAsrId(
  asrProviderId: string,
): ApiKeyProviderItem | undefined {
  return LLM_API_KEY_PROVIDERS.find((p) => p.asrProviderId === asrProviderId);
}

async function defaultInvokeTauri<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export async function loadGatewayApiProviderItems(
  invokeFn: InvokeFn = defaultInvokeTauri,
): Promise<ApiKeyProviderItem[]> {
  let settings: SavedAppSettings | null = null;
  try {
    settings = await invokeFn<SavedAppSettings>("load_api_settings");
  } catch {
    settings = null;
  }

  return LLM_API_KEY_PROVIDERS.map((item) => {
    const saved = settings?.providers?.[item.asrProviderId];
    const savedEnv = saved?.env_name?.trim();
    return {
      ...item,
      apiKeyEnv: savedEnv && savedEnv.length > 0 ? savedEnv : item.apiKeyEnv,
      defaultModel: saved?.default_model?.trim() || item.preferredModels[0] || "",
      thinkingMode: saved?.options?.thinking_mode?.trim() || undefined,
      reasoningEffort: saved?.options?.reasoning_effort?.trim() || undefined,
    };
  });
}

export function createAsrGatewayApiKeysClient(
  invokeFn: InvokeFn = defaultInvokeTauri,
): GatewayApiKeysClient {
  return {
    async checkAllApiKeys(): Promise<AllApiKeyStatus> {
      const items = await loadGatewayApiProviderItems(invokeFn);
      const entries = await Promise.all(
        items.map(async (item) => {
          let val: string | null | undefined = null;
          try {
            val = await invokeFn<string | null>("get_env_var", { name: item.apiKeyEnv });
          } catch {
            val = null;
          }
          return [
            item.id,
            {
              set: typeof val === "string" && val.trim().length > 0,
              env_var: item.apiKeyEnv,
            },
          ] as const;
        }),
      );
      return Object.fromEntries(entries);
    },

    async setEnvApiKey(key: string, envVarName: string): Promise<void> {
      const result = await invokeFn<{ persisted: boolean; warning?: string }>(
        "save_provider_secret",
        { input: { envName: envVarName, apiKey: key } },
      );
      if (result?.warning) {
        console.warn("save_provider_secret warning:", result.warning);
      }
    },

    async updateProviderApiKeyEnv(providerId: string, apiKeyEnv: string): Promise<void> {
      const target = LLM_API_KEY_PROVIDERS.find((p) => p.id === providerId);
      if (!target) {
        throw new Error(`Unknown provider: ${providerId}`);
      }
      let settings: SavedAppSettings | null = null;
      try {
        settings = await invokeFn<SavedAppSettings>("load_api_settings");
      } catch {
        settings = null;
      }
      const existing = settings?.providers?.[target.asrProviderId];
      await invokeFn("save_provider_config", {
        input: {
          providerId: target.asrProviderId,
          envName: apiKeyEnv,
          baseUrl: existing?.base_url || target.defaultBaseUrl,
          defaultModel: existing?.default_model || null,
          options: existing?.options ?? null,
        },
      });
    },

    async updateProviderModelSettings(
      providerId: string,
      args: UpdateProviderModelSettingsArgs,
    ): Promise<void> {
      const target = LLM_API_KEY_PROVIDERS.find((p) => p.id === providerId);
      if (!target) {
        throw new Error(`Unknown provider: ${providerId}`);
      }
      let settings: SavedAppSettings | null = null;
      try {
        settings = await invokeFn<SavedAppSettings>("load_api_settings");
      } catch {
        settings = null;
      }
      const existing = settings?.providers?.[target.asrProviderId];
      const nextOptions: Record<string, string> = { ...(existing?.options ?? {}) };
      if (args.thinkingMode) {
        nextOptions.thinking_mode = args.thinkingMode;
      } else {
        delete nextOptions.thinking_mode;
      }
      if (args.reasoningEffort) {
        nextOptions.reasoning_effort = args.reasoningEffort;
      } else {
        delete nextOptions.reasoning_effort;
      }

      await invokeFn("save_provider_config", {
        input: {
          providerId: target.asrProviderId,
          envName: existing?.env_name || target.apiKeyEnv,
          baseUrl: existing?.base_url || target.defaultBaseUrl,
          defaultModel: args.model.trim() || null,
          options: nextOptions,
        },
      });
    },
  };
}
