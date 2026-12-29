import type { InvokeFn } from "./ollama-provider";
import { type CorrectionMode, DEFAULT_CORRECTION_MODE } from "./correction";

export interface SavedProviderSettings {
  env_name?: string;
  base_url?: string;
  default_model?: string;
  options?: Record<string, string>;
}

export interface SavedAppSettings {
  providers: Record<string, SavedProviderSettings>;
  asr_mode: string;
  asr_engine: string;
  asr_languages: Record<string, string>;
  speaker_diarization: boolean;
  num_speakers: string;
  output_path: string;
  output_file_name?: string;
  output_file_name_template?: string;
  output_file_name_include_date?: boolean;
  output_file_name_include_engine?: boolean;
  output_file_name_include_mode?: boolean;
  correction_enabled?: boolean;
  correction_provider?: string;
  correction_model?: string;
  correction_mode?: CorrectionMode | string;
  correction_use_dictionary?: boolean;
  correction_use_background?: boolean;
  asr_execution_mode?: "single" | "compare" | string;
  multi_asr_mode?: "synthesis" | "compare" | string;
  multi_asr_engines?: string[];
  multi_asr_source_mode?: "local" | "cloud" | string;
  multi_asr_anchor_index?: number;
}

export interface SavedCorrectionSettings {
  correction_enabled: boolean;
  correction_provider: string;
  correction_model: string;
  correction_mode?: CorrectionMode;
  correction_use_dictionary?: boolean;
  correction_use_background?: boolean;
  asr_execution_mode?: "single" | "compare" | string;
  multi_asr_mode?: "synthesis" | "compare" | string;
  multi_asr_engines?: string[];
  multi_asr_source_mode?: "local" | "cloud" | string;
  multi_asr_anchor_index?: number;
}

export type SupportedCorrectionProviderId =
  | "ollama"
  | `api:${string}`
  | "cli:antigravity"
  | "cli:codex";

export interface ResolvedCorrectionProvider {
  providerId: SupportedCorrectionProviderId;
  baseUrl: string;
  model: string;
  mode: CorrectionMode;
  reasoningEffort?: string;
  thinkingMode?: string;
  timeoutSecs?: number;
  useDictionary: boolean;
  useBackground: boolean;
}

export const MIN_OLLAMA_TIMEOUT_SECS = 10;
export const MAX_OLLAMA_TIMEOUT_SECS = 7200;

export function parseOllamaTimeoutSecs(raw: string | undefined | null): number | undefined {
  if (raw == null) return undefined;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < MIN_OLLAMA_TIMEOUT_SECS ||
    parsed > MAX_OLLAMA_TIMEOUT_SECS
  ) {
    return undefined;
  }
  return parsed;
}

async function defaultInvokeTauri<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export type CorrectionProviderResolution =
  | { status: "ready"; provider: ResolvedCorrectionProvider }
  | { status: "unsupported_provider"; providerId: string }
  | { status: "unconfigured" };

/**
 * 補完LLMの設定とモデルを詳細理由付きで解決する共通ヘルパー。
 * 非 ollama（api:* / cli:*）が選択されている場合は暗黙フォールバックせず unsupported_provider を返す。
 */
export async function resolveCorrectionProviderDetailed(
  invokeFn: InvokeFn = defaultInvokeTauri,
): Promise<CorrectionProviderResolution> {
  let settings: SavedAppSettings;
  try {
    settings = await invokeFn<SavedAppSettings>("load_api_settings");
  } catch (e) {
    console.warn("load_api_settings failed in resolveCorrectionProvider:", e);
    return { status: "unconfigured" };
  }

  const rawProviderId = settings?.correction_provider?.trim() || "ollama";
  let providerId: SupportedCorrectionProviderId;
  if (
    rawProviderId === "ollama" ||
    rawProviderId === "cli:antigravity" ||
    rawProviderId === "cli:codex"
  ) {
    providerId = rawProviderId;
  } else if (rawProviderId.startsWith("api:") && rawProviderId.slice(4).trim().length > 0) {
    providerId = `api:${rawProviderId.slice(4).trim()}`;
  } else {
    console.warn(`Unsupported correction_provider: "${rawProviderId}".`);
    return { status: "unsupported_provider", providerId: rawProviderId };
  }

  const storageKey = providerId.startsWith("api:") ? providerId.slice(4) : providerId;
  const providerSettings = settings?.providers?.[storageKey];

  let baseUrl = "";
  if (providerId === "ollama") {
    baseUrl =
      providerSettings?.base_url && providerSettings.base_url.trim().length > 0
        ? providerSettings.base_url.trim()
        : "http://localhost:11434";
  } else if (providerId.startsWith("api:")) {
    baseUrl = providerSettings?.base_url?.trim() || "";
  }

  // 1. correction_model 優先
  let selectedModel = settings?.correction_model?.trim() || "";
  // 2. 空なら各プロバイダーの default_model フォールバック（ollama / api:*）
  if (
    !selectedModel &&
    (providerId === "ollama" || providerId.startsWith("api:")) &&
    providerSettings?.default_model &&
    providerSettings.default_model.trim().length > 0
  ) {
    selectedModel = providerSettings.default_model.trim();
  }

  if (!selectedModel) {
    return { status: "unconfigured" };
  }

  const reasoningEffort = providerSettings?.options?.reasoning_effort?.trim() || undefined;
  const thinkingMode = providerSettings?.options?.thinking_mode?.trim() || undefined;
  const timeoutSecs =
    providerId === "ollama"
      ? parseOllamaTimeoutSecs(providerSettings?.options?.timeout_secs)
      : undefined;

  // 3. correction_mode の解決（無効値・旧設定は "standard" にフォールバック）
  let mode: CorrectionMode = DEFAULT_CORRECTION_MODE;
  if (
    settings?.correction_mode === "minimal" ||
    settings?.correction_mode === "conservative" ||
    settings?.correction_mode === "standard" ||
    settings?.correction_mode === "moderate" ||
    settings?.correction_mode === "aggressive"
  ) {
    mode = settings.correction_mode;
  }

  return {
    status: "ready",
    provider: {
      providerId,
      baseUrl,
      model: selectedModel,
      mode,
      reasoningEffort,
      thinkingMode,
      timeoutSecs,
      useDictionary: settings?.correction_use_dictionary !== false,
      useBackground: settings?.correction_use_background !== false,
    },
  };
}

/**
 * 補完LLMの設定とモデルを解決する共通ヘルパー。
 * 優先順位:
 * 1. correction_model (明示設定)
 * 2. Ollama設定の default_model (フォールバック)
 * 3. どちらも未設定なら null
 */
export async function resolveCorrectionProvider(
  invokeFn: InvokeFn = defaultInvokeTauri,
): Promise<ResolvedCorrectionProvider | null> {
  const resolution = await resolveCorrectionProviderDetailed(invokeFn);
  return resolution.status === "ready" ? resolution.provider : null;
}

export async function saveCorrectionSettings(
  settings: SavedCorrectionSettings,
  invokeFn: InvokeFn = defaultInvokeTauri,
): Promise<void> {
  await invokeFn("save_correction_settings", {
    enabled: settings.correction_enabled,
    provider: settings.correction_provider,
    model: settings.correction_model,
    mode: settings.correction_mode,
    useDictionary: settings.correction_use_dictionary,
    useBackground: settings.correction_use_background,
  });
}
