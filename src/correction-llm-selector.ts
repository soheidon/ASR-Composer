import { LLM_API_KEY_PROVIDERS, findCorrectionApiProviderByAsrId } from "./features/gateway-api-settings";
import { getModelDisplayName } from "./config/modelDisplayNames";
import {
  MODEL_CAPABILITIES,
  getCodexReviewerModels,
  getDeepSeekReviewerModels,
  getAntigravityCliModels,
} from "./modelCapabilities";
import type { SupportedCorrectionProviderId } from "./correction-context";

export type CorrectionSelectorInvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export interface CorrectionSelectorProviderConfig {
  base_url?: string;
  default_model?: string;
  options?: Record<string, string>;
}

export interface CorrectionSelectorAppSettings {
  correction_provider?: string;
  correction_model?: string;
  providers?: Record<string, CorrectionSelectorProviderConfig | undefined>;
}

export interface CorrectionUiSelection {
  providerCategory: "ollama" | "api" | "cli";
  modelValue: string;
}

export interface CorrectionThinkingEffortConfig {
  mode: "none" | "toggleable" | "effort_only" | "forced" | "cli";
  implicitThinkingMode: string;
  thinkingOptions: { value: string; label: string }[];
  effortOptions: { value: string; label: string }[];
  defaultEffort?: string;
}

export interface CorrectionLlmSelection {
  providerId: SupportedCorrectionProviderId;
  baseUrl?: string;
  model: string;
  thinkingMode?: string;
  reasoningEffort?: string;
}

export function encodeCorrectionCompositeValue(subProvider: string, modelId: string): string {
  return JSON.stringify([subProvider, modelId]);
}

export function parseCompositeCorrectionSelection(
  category: string,
  raw: string,
): { provider: string; model: string } {
  if (category === "ollama") {
    return { provider: "ollama", model: raw };
  }
  if (!raw) {
    return { provider: category, model: "" };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string"
    ) {
      const subProvider = parsed[0].trim();
      const modelId = parsed[1].trim();
      const expectedPrefix = category === "api" ? "api:" : "cli:";
      if (subProvider.startsWith(expectedPrefix) && subProvider.length > expectedPrefix.length) {
        return { provider: subProvider, model: modelId };
      }
    }
  } catch {
    // Fall through to fail-closed category-only selection
  }
  return { provider: category, model: "" };
}

export function toCorrectionUiSelection(
  savedProvider: string | undefined,
  savedModel: string | undefined,
): CorrectionUiSelection {
  const provider = (savedProvider || "").trim();
  const model = (savedModel || "").trim();
  if (provider === "api") {
    return { providerCategory: "api", modelValue: "" };
  }
  if (provider.startsWith("api:") && provider.length > 4) {
    return {
      providerCategory: "api",
      modelValue: encodeCorrectionCompositeValue(provider, model),
    };
  }
  if (provider === "cli") {
    return { providerCategory: "cli", modelValue: "" };
  }
  if (provider.startsWith("cli:") && provider.length > 4) {
    return {
      providerCategory: "cli",
      modelValue: encodeCorrectionCompositeValue(provider, model),
    };
  }
  return { providerCategory: "ollama", modelValue: model };
}

export function buildCorrectionProviderSelectOptionsHtml(): string {
  return `
                <option value="ollama">Ollama</option>
                <option value="api">API</option>
                <option value="cli">CLI</option>`;
}

export function populateCorrectionModelSelect(
  select: HTMLSelectElement,
  models: string[] | null | undefined,
  currentModel?: string,
  defaultLabel = "Ollamaの既定モデルを使用",
  labelFormatter?: (modelId: string) => string,
  fallbackModel = "",
): void {
  select.innerHTML = "";
  const modelList = Array.isArray(models) ? models : [];
  const targetModel =
    currentModel && currentModel.trim().length > 0
      ? currentModel.trim()
      : fallbackModel.trim();

  const defaultOpt = document.createElement("option");
  defaultOpt.value = "";
  defaultOpt.textContent = defaultLabel;
  if (!targetModel) {
    defaultOpt.selected = true;
  }
  select.appendChild(defaultOpt);

  if (modelList.length === 0) {
    if (targetModel) {
      const opt = document.createElement("option");
      opt.value = targetModel;
      opt.textContent = defaultLabel.includes("CLI") ? targetModel : `${targetModel} (一覧取得失敗・未確認)`;
      opt.selected = true;
      select.appendChild(opt);
    }
    return;
  }

  let matched = false;
  for (const m of modelList) {
    const opt = document.createElement("option");
    opt.value = m;
    opt.textContent = labelFormatter ? labelFormatter(m) : m;
    if (targetModel && m === targetModel) {
      opt.selected = true;
      matched = true;
    }
    select.appendChild(opt);
  }

  if (targetModel && !matched) {
    const opt = document.createElement("option");
    opt.value = targetModel;
    opt.textContent = `${targetModel} (未検出)`;
    opt.selected = true;
    select.insertBefore(opt, defaultOpt.nextSibling);
  }
}

export function getEffectiveModelForReasoning(provider: string, selectedModel: string): string {
  if (selectedModel.trim()) return selectedModel.trim();
  if (provider.startsWith("api:")) {
    const cat = findCorrectionApiProviderByAsrId(provider.slice(4));
    return cat?.preferredModels[0] || "";
  }
  if (provider === "cli:codex") return getCodexReviewerModels()[0]?.id || "";
  if (provider === "cli:dsh") return getDeepSeekReviewerModels()[0]?.id || "";
  if (provider === "cli:antigravity") return getAntigravityCliModels()[0]?.id || "";
  return "";
}

export function getCorrectionThinkingAndEffortConfig(
  provider: string,
  modelId: string,
): CorrectionThinkingEffortConfig {
  if (provider === "cli:codex" || provider === "cli:dsh" || provider === "cli:antigravity") {
    const models =
      provider === "cli:codex"
        ? getCodexReviewerModels()
        : provider === "cli:dsh"
          ? getDeepSeekReviewerModels()
          : getAntigravityCliModels();
    const m = models.find((x) => x.id === modelId) ?? models[0];
    const fallbackEfforts =
      provider === "cli:codex" ? ["low", "medium", "high", "xhigh"] : ["low", "medium", "high"];
    const efforts = m?.supportedEfforts?.length ? m.supportedEfforts : fallbackEfforts;
    return {
      mode: "cli",
      implicitThinkingMode: "",
      thinkingOptions: [],
      effortOptions: efforts.map((e) => ({ value: e, label: e })),
      defaultEffort: m?.defaultEffort || "",
    };
  }
  if (provider.startsWith("api:") && modelId) {
    const caps = MODEL_CAPABILITIES[modelId];
    if (!caps) {
      return { mode: "none", implicitThinkingMode: "", thinkingOptions: [], effortOptions: [] };
    }
    if (caps.thinkingModePolicy === "toggleable") {
      return {
        mode: "toggleable",
        implicitThinkingMode: "",
        thinkingOptions: [
          { value: "normal", label: "通常 (OFF)" },
          { value: "thinking", label: "思考 (ON)" },
        ],
        effortOptions: (caps.reasoningEffortOptions ?? []).map((e) => ({ value: e, label: e })),
      };
    }
    if (caps.reasoningEffortOptions?.length) {
      return {
        mode: "effort_only",
        implicitThinkingMode: caps.thinkingModePolicy === "thinking_only" ? "thinking" : "",
        thinkingOptions: [],
        effortOptions: caps.reasoningEffortOptions.map((e) => ({ value: e, label: e })),
      };
    }
    if (caps.forcedThinkingOptions?.length) {
      return {
        mode: "forced",
        implicitThinkingMode: "",
        thinkingOptions: caps.forcedThinkingOptions.map((o) => {
          if (o === "off") return { value: "normal:", label: "通常 (OFF)" };
          if (o === "on") return { value: "thinking:", label: "思考 (ON)" };
          return { value: `thinking:${o}`, label: `思考 (${o})` };
        }),
        effortOptions: [],
      };
    }
  }
  return { mode: "none", implicitThinkingMode: "", thinkingOptions: [], effortOptions: [] };
}

export interface RenderCorrectionLlmSelectorOptions {
  customModelDropdown?: boolean;
  controlsClassName?: string;
}

/**
 * Renders the shared Provider / Model / Thinking / Effort selector markup using a unique DOM ID prefix.
 */
export function renderCorrectionLlmSelectorHtml(
  prefix: string,
  options?: RenderCorrectionLlmSelectorOptions,
): string {
  const customDropdown = options?.customModelDropdown === true;
  const rowClass = options?.controlsClassName ?? "dict-llm-selector-row";

  const modelControlHtml = customDropdown
    ? `
            <div class="engine-select-wrap" id="${prefix}ModelWrap" style="flex: 0 1 250px; min-width: 180px; max-width: 260px;">
              <button
                type="button"
                class="engine-select model-dropdown-trigger"
                id="${prefix}ModelTrigger"
                aria-haspopup="listbox"
                aria-expanded="false"
              >（モデル一覧を取得中...）</button>
              <select class="engine-select" id="${prefix}ModelSelect" style="display: none;">
                <option value="">（モデル一覧を取得中...）</option>
              </select>
              <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
            </div>`
    : `
            <div class="engine-select-wrap" id="${prefix}ModelWrap" style="flex: 0 1 250px; min-width: 180px; max-width: 280px;">
              <select class="engine-select" id="${prefix}ModelSelect" aria-label="LLMモデル">
                <option value="">Ollamaの既定モデルを使用</option>
              </select>
              <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
            </div>`;

  return `
          <div id="${prefix}ControlsRow" class="${rowClass}" style="display: flex; align-items: center; flex-wrap: wrap; flex: 1; min-width: 0; gap: 8px;">
            <label class="field-label-inline" for="${prefix}ProviderSelect" style="margin-left: 0; white-space: nowrap;">Provider</label>
            <div class="engine-select-wrap engine-select-wrap-mode" style="flex: 0 0 110px;">
              <select class="engine-select" id="${prefix}ProviderSelect">
                ${buildCorrectionProviderSelectOptionsHtml()}
              </select>
              <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
            </div>
            <label class="field-label-inline" for="${prefix}ModelSelect" style="margin-left: 8px; white-space: nowrap;">モデル</label>
            ${modelControlHtml}
            <div id="${prefix}ReasoningWrap" style="display: none; align-items: center; flex-wrap: wrap; gap: 12px;">
              <div id="${prefix}ThinkingSubWrap" style="display: none; align-items: center; gap: 6px;">
                <label class="field-label-inline" for="${prefix}ReasoningSelect" style="margin-left: 0; white-space: nowrap;">思考モード</label>
                <div class="engine-select-wrap engine-select-wrap-mode" style="flex: 0 0 120px;">
                  <select class="engine-select" id="${prefix}ReasoningSelect" title="思考モードを選択"></select>
                  <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
                </div>
              </div>
              <div id="${prefix}EffortSubWrap" style="display: none; align-items: center; gap: 6px;">
                <label class="field-label-inline" for="${prefix}EffortSelect" style="margin-left: 0; white-space: nowrap;">エフォート</label>
                <div class="engine-select-wrap engine-select-wrap-mode" id="${prefix}EffortWrap" style="flex: 0 0 124px;">
                  <select class="engine-select" id="${prefix}EffortSelect" title="推論強度（エフォート）を選択"></select>
                  <span class="material-symbols-outlined engine-select-arrow">arrow_drop_down</span>
                </div>
              </div>
            </div>
          </div>`;
}

export interface MountCorrectionLlmSelectorOptions {
  prefix: string;
  invokeFn: CorrectionSelectorInvokeFn;
  rootEl?: HTMLElement;
  onModelsSynced?: () => void;
  onSelectionChange?: (kind: "provider" | "model" | "reasoning") => void | Promise<void>;
}

export interface CorrectionLlmSelectorController {
  bind: () => void;
  fetchModels: (selectedModel?: string, forceRefresh?: boolean) => Promise<void>;
  syncReasoning: () => Promise<void>;
  restoreFromSettings: (settings: CorrectionSelectorAppSettings | null | undefined) => Promise<void>;
  getSelection: () => CorrectionLlmSelection | null;
}

/**
 * Mounts an isolated, instance-scoped LLM selector controller for the given DOM prefix.
 */
export function mountCorrectionLlmSelector(
  options: MountCorrectionLlmSelectorOptions,
): CorrectionLlmSelectorController {
  const { prefix, invokeFn, rootEl, onModelsSynced, onSelectionChange } = options;
  let loadGen = 0;
  let reasoningGen = 0;
  let cachedOllamaModels: string[] | null = null;
  let cachedOllamaDefaultModel = "";
  let currentModelValue = "";
  let cachedSettings: CorrectionSelectorAppSettings | null = null;

  const getEl = <T extends HTMLElement>(suffix: string): T | null =>
    ((rootEl?.querySelector(`#${prefix}${suffix}`) ?? document.getElementById(`${prefix}${suffix}`)) as T | null);

  function resolveReasoningValues(
    provider: string,
    effectiveModel: string,
  ): { thinkingMode?: string; reasoningEffort?: string } {
    const config = getCorrectionThinkingAndEffortConfig(provider, effectiveModel);
    if (config.mode === "none") return {};
    const reasoningSelect = getEl<HTMLSelectElement>("ReasoningSelect");
    const effortSelect = getEl<HTMLSelectElement>("EffortSelect");

    if (config.mode === "cli") {
      const eff = effortSelect?.value?.trim();
      return eff ? { reasoningEffort: eff } : {};
    }
    if (config.mode === "toggleable") {
      const tm = reasoningSelect?.value?.trim();
      const eff = tm === "thinking" && config.effortOptions.length > 0 ? effortSelect?.value?.trim() : "";
      return {
        ...(tm ? { thinkingMode: tm } : {}),
        ...(eff ? { reasoningEffort: eff } : {}),
      };
    }
    if (config.mode === "forced") {
      const [tm, eff] = (reasoningSelect?.value || "").split(":");
      return {
        ...(tm?.trim() ? { thinkingMode: tm.trim() } : {}),
        ...(eff?.trim() ? { reasoningEffort: eff.trim() } : {}),
      };
    }
    const eff = effortSelect?.value?.trim();
    return {
      ...(config.implicitThinkingMode ? { thinkingMode: config.implicitThinkingMode } : {}),
      ...(eff ? { reasoningEffort: eff } : {}),
    };
  }

  async function syncReasoning(): Promise<void> {
    const myGen = ++reasoningGen;
    const wrap = getEl<HTMLElement>("ReasoningWrap");
    const thinkingSubWrap = getEl<HTMLElement>("ThinkingSubWrap");
    const effortSubWrap = getEl<HTMLElement>("EffortSubWrap");
    const reasoningSelect = getEl<HTMLSelectElement>("ReasoningSelect");
    const effortSelect = getEl<HTMLSelectElement>("EffortSelect");
    const providerSelect = getEl<HTMLSelectElement>("ProviderSelect");
    const modelSelect = getEl<HTMLSelectElement>("ModelSelect");
    if (!wrap || !reasoningSelect || !providerSelect) return;

    const parsed = parseCompositeCorrectionSelection(
      providerSelect.value || "ollama",
      modelSelect?.value || "",
    );
    const provider = parsed.provider;
    if (provider === "ollama" || provider === "api" || provider === "cli") {
      wrap.style.display = "none";
      if (thinkingSubWrap) thinkingSubWrap.style.display = "none";
      if (effortSubWrap) effortSubWrap.style.display = "none";
      reasoningSelect.innerHTML = "";
      if (effortSelect) effortSelect.innerHTML = "";
      return;
    }

    const effectiveModel = getEffectiveModelForReasoning(provider, parsed.model);
    const config = getCorrectionThinkingAndEffortConfig(provider, effectiveModel);
    if (config.mode === "none") {
      wrap.style.display = "none";
      if (thinkingSubWrap) thinkingSubWrap.style.display = "none";
      if (effortSubWrap) effortSubWrap.style.display = "none";
      reasoningSelect.innerHTML = "";
      if (effortSelect) effortSelect.innerHTML = "";
      return;
    }

    reasoningSelect.innerHTML = "";
    for (const o of config.thinkingOptions) {
      const optEl = document.createElement("option");
      optEl.value = o.value;
      optEl.textContent = o.label;
      reasoningSelect.appendChild(optEl);
    }
    if (thinkingSubWrap) {
      thinkingSubWrap.style.display = config.thinkingOptions.length > 0 ? "flex" : "none";
    }

    if (effortSelect) {
      effortSelect.innerHTML = "";
      for (const o of config.effortOptions) {
        const optEl = document.createElement("option");
        optEl.value = o.value;
        optEl.textContent = o.label;
        effortSelect.appendChild(optEl);
      }
    }
    if (effortSubWrap) {
      effortSubWrap.style.display = config.effortOptions.length > 0 ? "flex" : "none";
    }
    wrap.style.display = "flex";

    let savedOpts: Record<string, string> | undefined;
    try {
      const settings = await invokeFn<CorrectionSelectorAppSettings>("load_api_settings");
      if (myGen !== reasoningGen) return;
      cachedSettings = settings;
      const storageKey = provider.startsWith("api:") ? provider.slice(4) : provider;
      savedOpts = settings?.providers?.[storageKey]?.options;
    } catch {
      if (myGen !== reasoningGen) return;
    }

    if (config.mode === "cli" && effortSelect) {
      const eff = savedOpts?.reasoning_effort || "";
      if (eff && config.effortOptions.some((o) => o.value === eff)) {
        effortSelect.value = eff;
      } else if (config.defaultEffort && config.effortOptions.some((o) => o.value === config.defaultEffort)) {
        effortSelect.value = config.defaultEffort;
      }
    } else if (savedOpts) {
      if (config.mode === "toggleable") {
        const tm = savedOpts.thinking_mode || "";
        if (config.thinkingOptions.some((o) => o.value === tm)) reasoningSelect.value = tm;
        const eff = savedOpts.reasoning_effort || "";
        if (effortSelect && eff && config.effortOptions.some((o) => o.value === eff)) {
          effortSelect.value = eff;
        }
      } else if (config.mode === "forced") {
        const tm = savedOpts.thinking_mode || "";
        const eff = savedOpts.reasoning_effort || "";
        const combined = `${tm}:${eff}`;
        if (config.thinkingOptions.some((o) => o.value === combined)) {
          reasoningSelect.value = combined;
        } else if (config.thinkingOptions.some((o) => o.value === `:${eff}`)) {
          reasoningSelect.value = `:${eff}`;
        }
      } else if (config.mode === "effort_only" && effortSelect) {
        const eff = savedOpts.reasoning_effort || "";
        if (eff && config.effortOptions.some((o) => o.value === eff)) effortSelect.value = eff;
      }
    }

    if (config.mode === "toggleable" && effortSubWrap) {
      effortSubWrap.style.display =
        reasoningSelect.value === "thinking" && config.effortOptions.length > 0 ? "flex" : "none";
    }
  }

  async function fetchModels(selectedModel?: string, forceRefresh = false): Promise<void> {
    const myGen = ++loadGen;
    const modelSelect = getEl<HTMLSelectElement>("ModelSelect");
    const providerSelect = getEl<HTMLSelectElement>("ProviderSelect");
    if (!modelSelect || !providerSelect) return;

    const providerCategory = providerSelect.value || "ollama";
    const modelToPreserve = selectedModel !== undefined ? selectedModel : currentModelValue;

    if (providerCategory === "cli") {
      modelSelect.innerHTML = "";
      const cliGroups = [
        { id: "cli:codex", label: "Codex CLI", models: getCodexReviewerModels() },
        { id: "cli:dsh", label: "DeepSeek Harness CLI", models: getDeepSeekReviewerModels() },
        { id: "cli:antigravity", label: "Antigravity CLI", models: getAntigravityCliModels() },
      ];

      let matched = false;
      for (const group of cliGroups) {
        if (group.models.length === 0) continue;
        const optgroup = document.createElement("optgroup");
        optgroup.label = group.label;
        for (const m of group.models) {
          const opt = document.createElement("option");
          opt.value = encodeCorrectionCompositeValue(group.id, m.id);
          opt.textContent = m.displayName;
          if (modelToPreserve && opt.value === modelToPreserve) {
            opt.selected = true;
            matched = true;
          }
          optgroup.appendChild(opt);
        }
        modelSelect.appendChild(optgroup);
      }

      if (modelToPreserve && !matched) {
        const parsed = parseCompositeCorrectionSelection("cli", modelToPreserve);
        if (parsed.provider.startsWith("cli:")) {
          const opt = document.createElement("option");
          opt.value = modelToPreserve;
          opt.textContent = parsed.model
            ? `${parsed.provider.slice(4)}: ${parsed.model} (未検出)`
            : `${parsed.provider.slice(4)} (既定)`;
          opt.selected = true;
          modelSelect.insertBefore(opt, modelSelect.firstChild);
        }
      } else if (!modelToPreserve && modelSelect.options.length > 0) {
        modelSelect.options[0].selected = true;
        modelSelect.value = modelSelect.options[0].value;
      }

      currentModelValue = modelSelect.value;
      await syncReasoning();
      if (myGen !== loadGen) return;
      onModelsSynced?.();
      return;
    }

    if (providerCategory === "api") {
      if (forceRefresh) {
        modelSelect.innerHTML = '<option value="">（モデル一覧を取得中...）</option>';
        onModelsSynced?.();
      }

      let settings: CorrectionSelectorAppSettings | null = cachedSettings;
      try {
        settings = await invokeFn<CorrectionSelectorAppSettings>("load_api_settings");
        if (myGen !== loadGen) return;
        cachedSettings = settings;
      } catch {
        if (myGen !== loadGen) return;
      }

      const fetchedByProvider = new Map<string, string[]>();
      if (forceRefresh) {
        await Promise.allSettled(
          LLM_API_KEY_PROVIDERS.filter((p) => p.asrProviderId !== "kimi_code").map(async (p) => {
            try {
              const fetched = await invokeFn<string[]>("fetch_models", { providerId: p.asrProviderId });
              if (Array.isArray(fetched)) {
                fetchedByProvider.set(p.asrProviderId, fetched);
              }
            } catch (e) {
              console.warn(`fetch_models (${p.asrProviderId}) failed for correction:`, e);
            }
          }),
        );
        if (myGen !== loadGen) return;
      }

      modelSelect.innerHTML = "";
      let matched = false;
      for (const p of LLM_API_KEY_PROVIDERS) {
        const candidates = new Set<string>(p.preferredModels);
        const savedDefault = settings?.providers?.[p.asrProviderId]?.default_model?.trim();
        if (savedDefault) candidates.add(savedDefault);
        const fetched = fetchedByProvider.get(p.asrProviderId);
        if (fetched) {
          for (const m of fetched) {
            if (m && m.trim()) candidates.add(m.trim());
          }
        }
        if (candidates.size === 0) continue;

        const optgroup = document.createElement("optgroup");
        optgroup.label = p.displayName;
        for (const modelId of candidates) {
          const opt = document.createElement("option");
          opt.value = encodeCorrectionCompositeValue(`api:${p.asrProviderId}`, modelId);
          opt.textContent = getModelDisplayName(modelId, p.id);
          if (modelToPreserve && opt.value === modelToPreserve) {
            opt.selected = true;
            matched = true;
          }
          optgroup.appendChild(opt);
        }
        modelSelect.appendChild(optgroup);
      }

      if (modelToPreserve && !matched) {
        const parsed = parseCompositeCorrectionSelection("api", modelToPreserve);
        if (parsed.provider.startsWith("api:")) {
          const opt = document.createElement("option");
          opt.value = modelToPreserve;
          opt.textContent = parsed.model ? `${parsed.model} (未検出)` : `${parsed.provider.slice(4)} (既定)`;
          opt.selected = true;
          modelSelect.insertBefore(opt, modelSelect.firstChild);
        }
      } else if (!modelToPreserve && modelSelect.options.length > 0) {
        modelSelect.options[0].selected = true;
        modelSelect.value = modelSelect.options[0].value;
      }

      currentModelValue = modelSelect.value;
      await syncReasoning();
      if (myGen !== loadGen) return;
      onModelsSynced?.();
      return;
    }

    // Ollama
    if (!forceRefresh && cachedOllamaModels && cachedOllamaModels.length > 0) {
      populateCorrectionModelSelect(
        modelSelect,
        cachedOllamaModels,
        modelToPreserve,
        "Ollamaの既定モデルを使用",
        undefined,
        currentModelValue,
      );
      currentModelValue = modelSelect.value;
      await syncReasoning();
      if (myGen !== loadGen) return;
      onModelsSynced?.();
      return;
    }

    modelSelect.innerHTML = '<option value="">（モデル一覧を取得中...）</option>';
    onModelsSynced?.();

    try {
      const models = await invokeFn<string[]>("fetch_models", { providerId: "ollama" });
      if (myGen !== loadGen) return;
      cachedOllamaModels = models;
      populateCorrectionModelSelect(
        modelSelect,
        models,
        modelToPreserve,
        "Ollamaの既定モデルを使用",
        undefined,
        currentModelValue,
      );
    } catch (e) {
      if (myGen !== loadGen) return;
      console.error("fetch_models (ollama) error for correction:", e);
      modelSelect.innerHTML = "";
      if (modelToPreserve) {
        const defaultOpt = document.createElement("option");
        defaultOpt.value = "";
        defaultOpt.textContent = "Ollamaの既定モデルを使用";
        modelSelect.appendChild(defaultOpt);

        const opt = document.createElement("option");
        opt.value = modelToPreserve;
        opt.textContent = `${modelToPreserve} (一覧取得失敗・未確認)`;
        opt.selected = true;
        modelSelect.appendChild(opt);
      } else {
        const defaultOpt = document.createElement("option");
        defaultOpt.value = "";
        defaultOpt.textContent = "Ollamaの既定モデルを使用";
        defaultOpt.selected = true;
        modelSelect.appendChild(defaultOpt);
      }
    }

    currentModelValue = modelSelect.value;
    await syncReasoning();
    if (myGen !== loadGen) return;
    onModelsSynced?.();
  }

  async function restoreFromSettings(
    settings: CorrectionSelectorAppSettings | null | undefined,
  ): Promise<void> {
    if (!settings) return;
    cachedSettings = settings;
    cachedOllamaDefaultModel = settings.providers?.ollama?.default_model?.trim() || "";
    const providerSelect = getEl<HTMLSelectElement>("ProviderSelect");
    const uiSel = toCorrectionUiSelection(settings.correction_provider, settings.correction_model);
    if (providerSelect) {
      providerSelect.value = uiSel.providerCategory;
    }
    currentModelValue = uiSel.modelValue;
    await fetchModels(uiSel.modelValue, false);
  }

  function getSelection(): CorrectionLlmSelection | null {
    const providerSelect = getEl<HTMLSelectElement>("ProviderSelect");
    const modelSelect = getEl<HTMLSelectElement>("ModelSelect");
    const category = providerSelect?.value || "ollama";
    const rawModel = modelSelect?.value || "";
    const parsed = parseCompositeCorrectionSelection(category, rawModel);

    if (parsed.provider === "api" || parsed.provider === "cli") {
      return null;
    }

    const providerId = parsed.provider as SupportedCorrectionProviderId;
    let model = parsed.model.trim();
    if (providerId === "ollama" && !model) {
      model = cachedOllamaDefaultModel || cachedSettings?.providers?.ollama?.default_model?.trim() || "";
    }
    if (!model) {
      return null;
    }

    const effectiveModel = getEffectiveModelForReasoning(providerId, model);
    const reasoning = resolveReasoningValues(providerId, effectiveModel);
    const storageKey = providerId.startsWith("api:") ? providerId.slice(4) : providerId;
    const baseUrl =
      providerId === "ollama"
        ? cachedSettings?.providers?.ollama?.base_url?.trim() || undefined
        : providerId.startsWith("api:")
          ? cachedSettings?.providers?.[storageKey]?.base_url?.trim() ||
            findCorrectionApiProviderByAsrId(storageKey)?.defaultBaseUrl ||
            undefined
          : undefined;

    return {
      providerId,
      ...(baseUrl ? { baseUrl } : {}),
      model,
      ...reasoning,
    };
  }

  function bind(): void {
    const controlsRow = getEl<HTMLElement>("ControlsRow");
    if (!controlsRow || controlsRow.dataset.selectorBound === "1") return;
    controlsRow.dataset.selectorBound = "1";

    const providerSelect = getEl<HTMLSelectElement>("ProviderSelect");
    const modelSelect = getEl<HTMLSelectElement>("ModelSelect");
    const reasoningSelect = getEl<HTMLSelectElement>("ReasoningSelect");
    const effortSelect = getEl<HTMLSelectElement>("EffortSelect");
    const effortSubWrap = getEl<HTMLElement>("EffortSubWrap");

    providerSelect?.addEventListener("change", async () => {
      currentModelValue = "";
      await fetchModels("", false);
      if (modelSelect && modelSelect.value && modelSelect.value.trim() !== "") {
        currentModelValue = modelSelect.value.trim();
      }
      await onSelectionChange?.("provider");
    });

    modelSelect?.addEventListener("change", async () => {
      currentModelValue = modelSelect.value?.trim() || "";
      onModelsSynced?.();
      await syncReasoning();
      await onSelectionChange?.("model");
    });

    reasoningSelect?.addEventListener("change", async () => {
      const parsed = parseCompositeCorrectionSelection(
        providerSelect?.value || "ollama",
        modelSelect?.value || "",
      );
      if (parsed.provider !== "ollama" && parsed.provider !== "api" && parsed.provider !== "cli") {
        const effectiveModel = getEffectiveModelForReasoning(parsed.provider, parsed.model);
        const config = getCorrectionThinkingAndEffortConfig(parsed.provider, effectiveModel);
        if (config.mode === "toggleable" && effortSubWrap) {
          effortSubWrap.style.display =
            reasoningSelect.value === "thinking" && config.effortOptions.length > 0 ? "flex" : "none";
        }
      }
      await onSelectionChange?.("reasoning");
    });

    effortSelect?.addEventListener("change", async () => {
      await onSelectionChange?.("reasoning");
    });
  }

  return {
    bind,
    fetchModels,
    syncReasoning,
    restoreFromSettings,
    getSelection,
  };
}
