import { useState, useEffect, useCallback, useRef, type KeyboardEvent } from "react";
import { getModelDisplayName } from "../../config/modelDisplayNames";
import {
  CUSTOM_MODEL_DEFAULTS,
  CUSTOM_MODEL_SENTINEL,
  MODEL_CAPABILITIES,
  getProviderModels,
  isKnownModel,
  isOpenAiReasoningModel,
  type ReasoningEffortOption,
  type ThinkingModePolicy,
  type ThinkingOption,
} from "../../modelCapabilities";
import { isReasoningEffortOption, normalizeReasoningEffort } from "../../reasoningEffort";
import { useGatewayApiTranslation } from "./i18n";
import type {
  AllApiKeyStatus,
  ApiKeyProviderItem,
  ApiKeyStatus,
  GatewayApiKeysClient,
} from "./types";

type SaveStatus = "idle" | "saving" | "saved" | "error";

function resolveOpenAiEffort(
  rawEffort: string | undefined,
  mode: string | undefined,
  options: readonly ReasoningEffortOption[],
): ReasoningEffortOption {
  if (rawEffort === "normal" || rawEffort === "off" || (mode === "normal" && !rawEffort)) {
    return options.includes("none") ? "none" : options.includes("medium") ? "medium" : options[0] ?? "medium";
  }
  if (rawEffort && options.includes(rawEffort as ReasoningEffortOption)) {
    return rawEffort as ReasoningEffortOption;
  }
  return options.includes("medium") ? "medium" : options[0] ?? "medium";
}

interface ModelSelectorProps {
  providerId: string;
  label: string;
  currentModel: string;
  currentThinkingMode?: string;
  currentReasoningEffort?: string;
  client: GatewayApiKeysClient;
  onSaved: () => Promise<void>;
}

function ModelSelector({
  providerId,
  label,
  currentModel,
  currentThinkingMode,
  currentReasoningEffort,
  client,
  onSaved,
}: ModelSelectorProps) {
  const { t } = useGatewayApiTranslation();
  const providerModels = getProviderModels(providerId);
  const isZai = providerId === "zai";
  const isAnthropic = providerId === "anthropic";
  const glmModels = ["glm-5.4", "glm-5.3", "glm-5.3-flash", "glm-5.3-flashx", "glm-5.2"];
  const modelOptions: string[] = isZai ? glmModels : providerModels;

  const isLegacySaved =
    !!currentModel &&
    currentModel !== "—" &&
    !modelOptions.includes(currentModel) &&
    (isKnownModel(currentModel) || isZai || isAnthropic);
  const isTrulyCustom =
    !!currentModel &&
    currentModel !== "—" &&
    !isKnownModel(currentModel) &&
    !isZai &&
    !isAnthropic;

  const [selected, setSelected] = useState(
    isTrulyCustom
      ? CUSTOM_MODEL_SENTINEL
      : currentModel && (modelOptions.includes(currentModel) || isLegacySaved)
        ? currentModel
        : modelOptions[0] ?? CUSTOM_MODEL_SENTINEL,
  );
  const [customText, setCustomText] = useState(isTrulyCustom ? currentModel : "");
  const [thinkingMode, setThinkingMode] = useState(
    currentThinkingMode === "normal" || currentThinkingMode === "thinking"
      ? currentThinkingMode
      : "normal",
  );
  const [reasoningEffort, setReasoningEffort] = useState(currentReasoningEffort || "");
  const [forcedOption, setForcedOption] = useState<ThinkingOption>(() => {
    if (currentThinkingMode === "normal") return "off";
    if (currentThinkingMode === "thinking" && currentReasoningEffort === "max") return "max";
    if (currentThinkingMode === "thinking") return "on";
    return "off";
  });

  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const pendingSaveRef = useRef<{
    model: string;
    thinkingMode?: string;
    reasoningEffort?: string;
  } | null>(null);
  const savingRef = useRef(false);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingSaveRef.current = null;
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (
      currentModel &&
      (providerModels.includes(currentModel) ||
        isKnownModel(currentModel) ||
        (isZai && currentModel !== "—"))
    ) {
      setSelected(currentModel);
      setCustomText("");
    } else if (!isZai && currentModel && currentModel !== "—" && !isKnownModel(currentModel)) {
      setSelected(CUSTOM_MODEL_SENTINEL);
      setCustomText(currentModel);
    }
  }, [currentModel, providerModels, isZai]);

  useEffect(() => {
    if (currentThinkingMode === "normal" || currentThinkingMode === "thinking") {
      setThinkingMode(currentThinkingMode);
    }
  }, [currentThinkingMode]);

  useEffect(() => {
    setReasoningEffort(currentReasoningEffort || "");
  }, [currentReasoningEffort]);

  const isCustom = selected === CUSTOM_MODEL_SENTINEL;
  const valueToSave = isCustom ? customText.trim() : selected;
  const selectedCaps = MODEL_CAPABILITIES[valueToSave] ?? CUSTOM_MODEL_DEFAULTS;
  const effectivePolicy: ThinkingModePolicy =
    selectedCaps.thinkingModePolicy !== "unknown"
      ? selectedCaps.thinkingModePolicy
      : isCustom
        ? "unknown"
        : "none";
  const supportsReasoningEffort =
    selectedCaps.supportsReasoningEffort || !!selectedCaps.forcedReasoningEffort;
  const forcedEffort = selectedCaps.forcedReasoningEffort;

  useEffect(() => {
    if (effectivePolicy !== "forced") return;
    if (currentThinkingMode === "normal") setForcedOption("off");
    else if (currentThinkingMode === "thinking" && currentReasoningEffort === "max") setForcedOption("max");
    else if (currentThinkingMode === "thinking") setForcedOption("on");
  }, [effectivePolicy, currentThinkingMode, currentReasoningEffort]);

  const autoSave = useCallback(
    async (
      model: string,
      nextThinkingMode: string | undefined,
      nextEffort: string | null,
      capsSupportsEffort: boolean,
    ) => {
      if (!model) return;
      const resolvedEffort = capsSupportsEffort && nextEffort ? nextEffort : undefined;
      pendingSaveRef.current = {
        model,
        thinkingMode: nextThinkingMode,
        reasoningEffort: resolvedEffort,
      };
      if (savingRef.current) return;
      savingRef.current = true;
      if (mountedRef.current) {
        setSaveStatus("saving");
        setSaveError(null);
      }
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);

      try {
        while (pendingSaveRef.current) {
          const req = pendingSaveRef.current;
          pendingSaveRef.current = null;
          await client.updateProviderModelSettings(providerId, req);
        }
        if (mountedRef.current) {
          setSaveStatus("saved");
          statusTimerRef.current = setTimeout(() => {
            if (mountedRef.current) setSaveStatus("idle");
          }, 2000);
        }
        await onSaved();
      } catch (e) {
        if (mountedRef.current) {
          setSaveStatus("error");
          setSaveError(String(e));
        }
      } finally {
        savingRef.current = false;
      }
    },
    [client, onSaved, providerId],
  );

  const handleModelChange = (nextModel: string) => {
    setSelected(nextModel);
    if (nextModel === CUSTOM_MODEL_SENTINEL) return;

    const caps = MODEL_CAPABILITIES[nextModel] ?? CUSTOM_MODEL_DEFAULTS;
    const nextPolicy = caps.thinkingModePolicy;
    const nextCapsSupportsEffort = caps.supportsReasoningEffort || !!caps.forcedReasoningEffort;
    let modeToSave: string | undefined = thinkingMode;
    let effortToSave: string | null = reasoningEffort || null;

    if (nextPolicy === "thinking_only") {
      modeToSave = "thinking";
      setThinkingMode("thinking");
      if (caps.forcedReasoningEffort) {
        effortToSave = caps.forcedReasoningEffort;
        setReasoningEffort(caps.forcedReasoningEffort);
      } else if (caps.reasoningEffortOptions?.length) {
        const normalized = normalizeReasoningEffort("thinking", reasoningEffort, caps.reasoningEffortOptions);
        effortToSave = normalized || null;
        setReasoningEffort(normalized);
      }
    } else if (nextPolicy === "none") {
      modeToSave = undefined;
      effortToSave = isOpenAiReasoningModel(nextModel)
        ? resolveOpenAiEffort(reasoningEffort, "normal", caps.reasoningEffortOptions ?? ["low", "medium", "high", "xhigh", "max"])
        : null;
      if (effortToSave) setReasoningEffort(effortToSave);
    } else if (nextPolicy === "forced") {
      const defOpt = caps.forcedThinkingOptions?.[0] ?? "off";
      setForcedOption(defOpt);
      modeToSave = defOpt === "off" ? "normal" : "thinking";
      effortToSave = defOpt === "max" ? "max" : null;
      setThinkingMode(modeToSave);
      setReasoningEffort(effortToSave || "");
    } else if (nextPolicy === "toggleable") {
      if (thinkingMode === "normal") {
        effortToSave = null;
        setReasoningEffort("");
      } else if (caps.reasoningEffortOptions?.length) {
        const normalized = normalizeReasoningEffort("thinking", reasoningEffort, caps.reasoningEffortOptions);
        effortToSave = normalized || null;
        setReasoningEffort(normalized);
      }
    }

    void autoSave(nextModel, modeToSave, effortToSave, nextCapsSupportsEffort);
  };

  const handleCustomTextBlur = () => {
    const trimmed = customText.trim();
    if (!trimmed) return;
    void autoSave(trimmed, effectivePolicy === "none" ? undefined : thinkingMode, reasoningEffort || null, supportsReasoningEffort);
  };

  const handleThinkingModeChange = (nextMode: string) => {
    setThinkingMode(nextMode);
    let nextEffort = reasoningEffort;
    if (nextMode === "normal") {
      nextEffort = "";
      setReasoningEffort("");
    } else if (selectedCaps.reasoningEffortOptions?.length) {
      nextEffort = normalizeReasoningEffort("thinking", reasoningEffort, selectedCaps.reasoningEffortOptions);
      setReasoningEffort(nextEffort);
    }
    if (valueToSave) {
      void autoSave(valueToSave, nextMode, nextEffort || null, supportsReasoningEffort);
    }
  };

  const handleForcedOptionChange = (opt: ThinkingOption) => {
    setForcedOption(opt);
    const nextMode = opt === "off" ? "normal" : "thinking";
    const nextEffort = opt === "max" ? "max" : null;
    setThinkingMode(nextMode);
    setReasoningEffort(nextEffort || "");
    if (valueToSave) {
      void autoSave(valueToSave, nextMode, nextEffort, true);
    }
  };

  const handleReasoningEffortChange = (nextEffort: string) => {
    setReasoningEffort(nextEffort);
    if (valueToSave) {
      const modeToSave =
        effectivePolicy === "thinking_only"
          ? "thinking"
          : effectivePolicy === "none"
            ? undefined
            : thinkingMode;
      void autoSave(valueToSave, modeToSave, nextEffort || null, supportsReasoningEffort);
    }
  };

  const getReasoningEffortLabel = (option: ReasoningEffortOption): string => {
    switch (option) {
      case "none":
        return t("apiKeyPanel.normalMode");
      case "low":
        return t("apiKeyPanel.reasoningEffortLow");
      case "medium":
        return t("apiKeyPanel.reasoningEffortMedium");
      case "high":
        return t("apiKeyPanel.reasoningEffortHigh");
      case "xhigh":
        return t("openRouterModels.reasoningExtraHigh") || "Extra High";
      case "max":
        return t("apiKeyPanel.reasoningEffortMaxFixed");
      default:
        return option;
    }
  };

  const isGpt61Sol = isOpenAiReasoningModel(selected);
  const gpt61EffortOptions: ReasoningEffortOption[] =
    selectedCaps.reasoningEffortOptions ?? ["low", "medium", "high", "xhigh", "max"];
  const effectiveGpt61Effort = resolveOpenAiEffort(reasoningEffort, thinkingMode, gpt61EffortOptions);

  const effortOptions = selectedCaps.reasoningEffortOptions;
  const shouldShowDeepSeekEffort =
    effectivePolicy === "thinking_only" ||
    (effectivePolicy === "toggleable" && thinkingMode === "thinking");
  const showDeepSeekEffort =
    providerId === "deepseek" &&
    supportsReasoningEffort &&
    !forcedEffort &&
    shouldShowDeepSeekEffort &&
    Boolean(effortOptions?.length);
  const showFallbackDeepSeekEffort =
    providerId === "deepseek" &&
    supportsReasoningEffort &&
    !forcedEffort &&
    shouldShowDeepSeekEffort &&
    !effortOptions?.length;
  const normalizedReasoningEffort = normalizeReasoningEffort(
    thinkingMode,
    reasoningEffort,
    effortOptions,
  );

  const glmEffortOptions: ReasoningEffortOption[] = effortOptions ?? ["low", "high", "max"];
  const glmEffort: ReasoningEffortOption =
    reasoningEffort === "low" || reasoningEffort === "high" || reasoningEffort === "max"
      ? reasoningEffort
      : "max";
  const glmShowsEffort = effectivePolicy !== "toggleable" || thinkingMode === "thinking";
  const glmLegacyEffort =
    reasoningEffort && !glmEffortOptions.includes(reasoningEffort as ReasoningEffortOption)
      ? reasoningEffort
      : null;

  const statusText =
    saveStatus === "saving"
      ? t("apiKeyPanel.savingStatus")
      : saveStatus === "saved"
        ? t("apiKeyPanel.savedStatus")
        : saveStatus === "error"
          ? t("apiKeyPanel.errorStatus")
          : null;

  const showReasoningSubRow =
    effectivePolicy === "forced" ||
    effectivePolicy === "toggleable" ||
    effectivePolicy === "thinking_only" ||
    (isZai && glmShowsEffort) ||
    isGpt61Sol ||
    (providerId === "kimi" && supportsReasoningEffort && !forcedEffort && Boolean(selectedCaps.forcedThinkingOptions)) ||
    showDeepSeekEffort ||
    showFallbackDeepSeekEffort;

  return (
    <>
      <div className="api-field-group">
        <label className="api-field-label">
          {label}
          {statusText && (
            <span
              className="auto-save-status visible"
              style={{
                marginLeft: 10,
                color: saveStatus === "error" ? "var(--error)" : undefined,
              }}
            >
              {statusText}
            </span>
          )}
        </label>
        <div className="model-select-row">
          <select
            className="model-select"
            aria-label={label}
            value={selected}
            onChange={(e) => handleModelChange(e.target.value)}
          >
            {modelOptions.map((m) => (
              <option key={m} value={m}>
                {getModelDisplayName(m, providerId)}
              </option>
            ))}
            {isLegacySaved && currentModel && (
              <option key={currentModel} value={currentModel}>
                {`${getModelDisplayName(currentModel, providerId)} (Legacy / saved)`}
              </option>
            )}
            {!isZai && !isAnthropic && (
              <option value={CUSTOM_MODEL_SENTINEL}>{t("apiKeyPanel.customModel")}</option>
            )}
          </select>
        </div>
        {isCustom && !isZai && !isAnthropic && (
          <input
            className="model-manual-input"
            style={{ marginTop: 8 }}
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            onBlur={handleCustomTextBlur}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
            }}
            placeholder={t("apiKeyPanel.customPlaceholder")}
            spellCheck={false}
          />
        )}
        {saveError && (
          <p className="model-hint" style={{ color: "var(--error)" }}>
            {saveError}
          </p>
        )}
      </div>

      {showReasoningSubRow && (
        <div className="api-field-group">
          <label className="api-field-label">
            {t("apiKeyPanel.thinkingMode")} / {t("apiKeyPanel.reasoningEffort")}
          </label>
          <div className="model-select-row" style={{ flexWrap: "wrap" }}>
            {effectivePolicy === "forced" && (
              <select
                className="model-select"
                style={{ flex: "0 1 180px" }}
                aria-label={t("apiKeyPanel.thinkingMode")}
                value={forcedOption}
                onChange={(e) => handleForcedOptionChange(e.target.value as ThinkingOption)}
              >
                {(selectedCaps.forcedThinkingOptions ?? ["max", "on", "off"]).map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === "max" ? "Max" : opt === "on" ? "On" : "Off"}
                  </option>
                ))}
              </select>
            )}

            {effectivePolicy === "toggleable" && (
              <select
                className="model-select"
                style={{ flex: "0 1 180px" }}
                aria-label={t("apiKeyPanel.thinkingMode")}
                value={thinkingMode}
                onChange={(e) => handleThinkingModeChange(e.target.value)}
              >
                <option value="normal">{t("apiKeyPanel.normalMode")}</option>
                <option value="thinking">{t("apiKeyPanel.thinkingModeOn")}</option>
              </select>
            )}

            {effectivePolicy === "thinking_only" && (
              <span className="model-hint" style={{ marginTop: 0 }}>
                {t("apiKeyPanel.thinkingOnly")}
              </span>
            )}

            {isZai && glmShowsEffort && (
              <select
                className="model-select"
                style={{ flex: "0 1 180px" }}
                aria-label={t("apiKeyPanel.reasoningEffort")}
                value={glmLegacyEffort ?? glmEffort}
                onChange={(e) => handleReasoningEffortChange(e.target.value)}
              >
                {glmLegacyEffort && (
                  <option key={glmLegacyEffort} value={glmLegacyEffort}>
                    {`${glmLegacyEffort} (Legacy / saved)`}
                  </option>
                )}
                {glmEffortOptions.map((option) => (
                  <option key={option} value={option}>
                    {getReasoningEffortLabel(option)}
                  </option>
                ))}
              </select>
            )}

            {isGpt61Sol && (
              <select
                className="model-select"
                style={{ flex: "0 1 180px" }}
                aria-label={t("apiKeyPanel.reasoningEffort")}
                value={effectiveGpt61Effort}
                onChange={(e) => handleReasoningEffortChange(e.target.value)}
              >
                {gpt61EffortOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {getReasoningEffortLabel(opt)}
                  </option>
                ))}
              </select>
            )}

            {providerId === "kimi" && supportsReasoningEffort && !forcedEffort && selectedCaps.forcedThinkingOptions && (
              <select
                className="model-select"
                style={{ flex: "0 1 180px" }}
                aria-label={t("apiKeyPanel.reasoningEffort")}
                value={reasoningEffort || "max"}
                onChange={(e) => handleReasoningEffortChange(e.target.value)}
              >
                {selectedCaps.forcedThinkingOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === "max"
                      ? t("apiKeyPanel.reasoningEffortMaxFixed")
                      : opt === "high"
                        ? t("apiKeyPanel.reasoningEffortHigh")
                        : t("apiKeyPanel.reasoningEffortLow")}
                  </option>
                ))}
              </select>
            )}

            {showDeepSeekEffort ? (
              <select
                className="model-select"
                style={{ flex: "0 1 180px" }}
                aria-label={t("apiKeyPanel.reasoningEffort")}
                value={normalizedReasoningEffort}
                onChange={(e) => {
                  const value = e.target.value;
                  if (isReasoningEffortOption(value)) {
                    handleReasoningEffortChange(value);
                  }
                }}
              >
                {effortOptions!.map((option) => (
                  <option key={option} value={option}>
                    {getReasoningEffortLabel(option)}
                  </option>
                ))}
              </select>
            ) : showFallbackDeepSeekEffort ? (
              <select
                className="model-select"
                style={{ flex: "0 1 180px" }}
                aria-label={t("apiKeyPanel.reasoningEffort")}
                value={reasoningEffort}
                onChange={(e) => handleReasoningEffortChange(e.target.value)}
              >
                <option value="">{t("apiKeyPanel.reasoningEffortUnset")}</option>
                <option value="high">{t("apiKeyPanel.reasoningEffortHigh")}</option>
                <option value="medium">{t("apiKeyPanel.reasoningEffortMedium")}</option>
                <option value="low">{t("apiKeyPanel.reasoningEffortLow")}</option>
              </select>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}

interface ProviderRowProps {
  provider: ApiKeyProviderItem;
  keyStatus: ApiKeyStatus | null;
  client: GatewayApiKeysClient;
  onRefresh: () => Promise<void>;
}

function ProviderRow({ provider, keyStatus, client, onRefresh }: ProviderRowProps) {
  const { t } = useGatewayApiTranslation();
  const [expanded, setExpanded] = useState(false);
  const [envVarName, setEnvVarName] = useState(provider.apiKeyEnv);
  const [envVarError, setEnvVarError] = useState<string | null>(null);
  const [envVarStatus, setEnvVarStatus] = useState<SaveStatus>("idle");
  const [keyText, setKeyText] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [keyStatus_, setKeyStatusLocal] = useState<SaveStatus>("idle");
  const envTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setEnvVarName(provider.apiKeyEnv);
  }, [provider.apiKeyEnv]);

  useEffect(() => {
    return () => {
      if (envTimerRef.current) clearTimeout(envTimerRef.current);
      if (keyTimerRef.current) clearTimeout(keyTimerRef.current);
    };
  }, []);

  const toggleExpanded = () => setExpanded((prev) => !prev);

  const handleHeaderKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleExpanded();
    }
  };

  const handleEnvVarSave = async () => {
    const trimmed = envVarName.trim();
    if (!trimmed || trimmed === provider.apiKeyEnv) return;
    if (!/^[A-Z][A-Z0-9_]*$/.test(trimmed)) {
      setEnvVarError(t("apiKeyPanel.envVarErrorFormat"));
      return;
    }
    setEnvVarError(null);
    setEnvVarStatus("saving");
    if (envTimerRef.current) clearTimeout(envTimerRef.current);
    try {
      await client.updateProviderApiKeyEnv(provider.id, trimmed);
      setEnvVarStatus("saved");
      envTimerRef.current = setTimeout(() => setEnvVarStatus("idle"), 2000);
      await onRefresh();
    } catch (e) {
      setEnvVarStatus("error");
      setEnvVarError(String(e));
    }
  };

  const handleKeySave = async () => {
    const trimmed = keyText.trim();
    const envVarToUse = keyStatus?.env_var || provider.apiKeyEnv;
    if (!trimmed || !envVarToUse || keyStatus_ === "saving") return;
    setKeyStatusLocal("saving");
    if (keyTimerRef.current) clearTimeout(keyTimerRef.current);
    try {
      await client.setEnvApiKey(trimmed, envVarToUse);
      setKeyStatusLocal("saved");
      setKeyText("");
      keyTimerRef.current = setTimeout(() => setKeyStatusLocal("idle"), 2000);
      await onRefresh();
    } catch {
      setKeyStatusLocal("error");
    }
  };

  const envStatusText =
    envVarStatus === "saving" ? t("apiKeyPanel.savingStatus") :
    envVarStatus === "saved" ? t("apiKeyPanel.savedStatus") :
    envVarStatus === "error" ? t("apiKeyPanel.errorStatus") : null;

  const keyStatusText =
    keyStatus_ === "saving" ? t("apiKeyPanel.savingStatus") :
    keyStatus_ === "saved" ? t("apiKeyPanel.savedStatus") :
    keyStatus_ === "error" ? t("apiKeyPanel.errorStatus") : null;

  const autoSaveText = keyStatusText || envStatusText || "";
  const isConfigured = Boolean(keyStatus?.set);

  return (
    <div
      className="accordion-item"
      data-provider-id={provider.asrProviderId}
      data-testid={`gateway-api-provider-row-${provider.id}`}
    >
      <button
        type="button"
        className={`accordion-header ${expanded ? "accordion-header-expanded" : "accordion-header-collapsed"}`}
        aria-expanded={expanded}
        onClick={toggleExpanded}
        onKeyDown={handleHeaderKeyDown}
      >
        <div className="accordion-header-left">
          <span className="material-symbols-outlined accordion-chevron">
            {expanded ? "expand_more" : "chevron_right"}
          </span>
          <div className="accordion-icon-circle">
            <span className="material-symbols-outlined">auto_awesome</span>
          </div>
          <span className="accordion-title">{provider.displayName}</span>
          <span className="accordion-title-sub" style={{ fontFamily: "var(--font-code)" }}>
            {provider.apiKeyEnv}
          </span>
        </div>
        <div className="accordion-header-right">
          <span className={`auto-save-status${autoSaveText ? " visible" : ""}`}>
            {autoSaveText}
          </span>
          <span
            className={`status-badge ${keyStatus === null ? "status-unconfigured" : isConfigured ? "status-configured" : "status-unconfigured"}`}
            data-status-badge
          >
            <span
              className={`status-dot ${keyStatus === null ? "status-dot-unconfigured" : isConfigured ? "status-dot-configured" : "status-dot-unconfigured"}`}
            />
            {keyStatus === null
              ? "..."
              : isConfigured
                ? t("apiKeyPanel.set")
                : t("apiKeyPanel.notSet")}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="accordion-detail">
          <div className="accordion-detail-inner">
            {provider.id === "kimi-code" && (
              <p className="model-hint" style={{ marginTop: 0, marginBottom: 12 }}>
                {t("apiKeyPanel.kimiCodeNote")} {t("modelPricing.notes.kimiCodeSubscription")}
              </p>
            )}

            <div className="api-field-group">
              <label className="api-field-label">環境変数 / APIキー</label>
              <div className="api-key-row">
                <input
                  type="text"
                  className="api-env-input"
                  aria-label={t("apiKeyPanel.envVarLabel")}
                  value={envVarName}
                  onChange={(e) => {
                    setEnvVarName(e.target.value.toUpperCase());
                    setEnvVarError(null);
                  }}
                  onBlur={handleEnvVarSave}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                  }}
                  placeholder="MOONSHOT_API_KEY"
                  spellCheck={false}
                />
                <div className="api-key-input-wrap">
                  <input
                    type={showKey ? "text" : "password"}
                    className="api-key-input"
                    value={keyText}
                    onChange={(e) => setKeyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleKeySave();
                      }
                    }}
                    placeholder={provider.id === "zai" ? t("apiKeyPanel.glmKeyPlaceholder") : "APIキーを入力"}
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="api-visibility-btn"
                    title="表示切替"
                    onClick={() => setShowKey((prev) => !prev)}
                  >
                    <span className="material-symbols-outlined">
                      {showKey ? "visibility_off" : "visibility"}
                    </span>
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-api-save"
                  onClick={handleKeySave}
                  disabled={!keyText.trim() || keyStatus_ === "saving"}
                >
                  {keyStatus_ === "saving" ? "..." : t("apiKeyPanel.saveKey")}
                </button>
              </div>
              {envVarError && (
                <p className="model-hint" style={{ color: "var(--error)" }}>
                  {envVarError}
                </p>
              )}
            </div>

            <ModelSelector
              providerId={provider.id}
              label={t("apiKeyPanel.defaultModelLabel")}
              currentModel={provider.defaultModel || provider.preferredModels[0] || ""}
              currentThinkingMode={provider.thinkingMode}
              currentReasoningEffort={provider.reasoningEffort}
              client={client}
              onSaved={onRefresh}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export interface ApiKeyPanelProps {
  client: GatewayApiKeysClient;
  loadProviders: () => Promise<ApiKeyProviderItem[]>;
}

export default function ApiKeyPanel({ client, loadProviders }: ApiKeyPanelProps) {
  const { t } = useGatewayApiTranslation();
  const [providers, setProviders] = useState<ApiKeyProviderItem[] | null>(null);
  const [allKeyStatus, setAllKeyStatus] = useState<AllApiKeyStatus | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [items, statuses] = await Promise.all([
        loadProviders(),
        client.checkAllApiKeys().catch(() => null),
      ]);
      setProviders(items);
      setAllKeyStatus(statuses);
    } catch {
      setProviders([]);
      setAllKeyStatus(null);
    }
  }, [client, loadProviders]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (providers === null) {
    return <div className="loading" data-testid="gateway-api-loading" />;
  }

  return (
    <div className="api-section" data-testid="gateway-api-key-panel">
      <div className="api-section-header">
        <h4 className="api-section-title">{t("apiKeyPanel.header")}</h4>
        <p className="api-section-desc">
          文字起こしの補正、翻訳、要約、統合処理に使用する言語モデル（LLM）の認証情報と既定モデル・推論設定を管理します。
        </p>
      </div>
      <div className="accordion-container">
        {providers.map((provider) => (
          <ProviderRow
            key={provider.id}
            provider={provider}
            keyStatus={allKeyStatus?.[provider.id] ?? null}
            client={client}
            onRefresh={refresh}
          />
        ))}
      </div>
    </div>
  );
}
