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

export interface ResolvedCorrectionProvider {
  providerId: "ollama";
  baseUrl: string;
  model: string;
  mode: CorrectionMode;
  useDictionary: boolean;
  useBackground: boolean;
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

  const providerId = settings?.correction_provider?.trim() || "ollama";
  if (providerId !== "ollama") {
    console.warn(`Unsupported correction_provider: "${providerId}". Only "ollama" is currently supported.`);
    return { status: "unsupported_provider", providerId };
  }

  const ollama = settings?.providers?.["ollama"];
  let baseUrl = "http://localhost:11434";
  if (ollama?.base_url && ollama.base_url.trim().length > 0) {
    baseUrl = ollama.base_url.trim();
  }

  // 1. correction_model 優先
  let selectedModel = settings?.correction_model?.trim() || "";
  // 2. 空なら Ollama default_model フォールバック
  if (!selectedModel && ollama?.default_model && ollama.default_model.trim().length > 0) {
    selectedModel = ollama.default_model.trim();
  }

  if (!selectedModel) {
    return { status: "unconfigured" };
  }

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
      providerId: "ollama",
      baseUrl,
      model: selectedModel,
      mode,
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
