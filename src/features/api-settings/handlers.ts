import type { SavedAppSettings } from "../../correction-settings";
import { asrProviders, llmProviders } from "../../providers";
import {
  ensureSelectValue,
  getGoogleSttConfiguredState,
  invalidateGoogleSttVerification,
  prepareProviderForModelFetch,
  saveDirtyProviderConfig,
  setGoogleSttStatus,
} from "../../provider-config-save";
import { classifyFetchError } from "../../status";
import type {
  ApiSettingsHost,
  ApiSettingsStatusBadgeLabel,
  MountProviderApiSettingsOptions,
  SaveProviderSecretResult,
} from "./types";

export function getModelValue(item: Element): string {
  const modelSelect = item.querySelector<HTMLSelectElement>('[data-field="model"]');
  const modelManualInput = item.querySelector<HTMLInputElement>('[data-field="model-manual"]');

  if (modelSelect) {
    if (modelSelect.value === "__manual__") {
      return modelManualInput?.value.trim() ?? "";
    }
    return modelSelect.value;
  }
  return modelManualInput?.value.trim() ?? "";
}

export async function loadSavedProviderSettings(
  container: ParentNode,
  host: ApiSettingsHost,
  navGeneration?: number,
): Promise<boolean> {
  if (!host.isNavigationCurrent(navGeneration)) return false;
  try {
    const settings = await host.invokeTauri<SavedAppSettings>("load_api_settings");
    if (!host.isNavigationCurrent(navGeneration)) return false;

    container.querySelectorAll<HTMLElement>(".accordion-item[data-provider-id]").forEach((item) => {
      const providerId = item.dataset.providerId;
      if (!providerId) return;
      const saved = settings.providers[providerId];

      const envInput = item.querySelector<HTMLInputElement>(".api-env-input");
      const baseUrlInput = item.querySelector<HTMLInputElement>('[data-field="base-url"]');
      const modelSelect = item.querySelector<HTMLSelectElement>('[data-field="model"]');
      const modelManualInput = item.querySelector<HTMLInputElement>('[data-field="model-manual"]');
      const statusBadgeEl = item.querySelector<HTMLElement>("[data-status-badge]");

      if (saved?.env_name && envInput) {
        envInput.value = saved.env_name;
      }

      if (saved?.base_url && baseUrlInput) {
        baseUrlInput.value = saved.base_url;
      }

      if (saved?.default_model) {
        if (modelSelect) {
          const options = Array.from(modelSelect.options);
          const match = options.find(o => o.value === saved.default_model);
          if (match) {
            modelSelect.value = saved.default_model;
          } else if (modelManualInput) {
            modelSelect.value = "__manual__";
            modelManualInput.style.display = "";
            modelManualInput.value = saved.default_model;
          }
        } else if (modelManualInput) {
          modelManualInput.value = saved.default_model;
        }
      }

      if (statusBadgeEl) {
        if (providerId === "google_stt") {
          const configuredState = getGoogleSttConfiguredState(item);
          setGoogleSttStatus(item, configuredState, (el, label) =>
            host.setStatusBadge(el, label as ApiSettingsStatusBadgeLabel),
          );
        } else if (saved?.env_name) {
          host.setStatusBadge(statusBadgeEl, "設定済み");
        }
      }

      if (saved?.options) {
        const locationSelect = item.querySelector<HTMLSelectElement>('[data-field="location"]');
        const recognizerInput = item.querySelector<HTMLInputElement>('[data-field="recognizer-id"]');
        const langSelect = item.querySelector<HTMLSelectElement>('[data-field="language-code"]');
        if (locationSelect && saved.options.location) locationSelect.value = saved.options.location;
        if (recognizerInput && saved.options.recognizer_id) recognizerInput.value = saved.options.recognizer_id;
        if (langSelect && saved.options.language_code) ensureSelectValue(langSelect, saved.options.language_code);
      }

      if (providerId === "google_stt") {
        host.refreshGoogleAuthAndProjects?.(item);
      }
    });
    return true;
  } catch (e) {
    console.error("Failed to load API settings:", e);
    return false;
  }
}

export function bindApiSaveButtons(container: ParentNode, host: ApiSettingsHost): void {
  container.querySelectorAll<HTMLElement>(".btn-api-save").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const providerId = btn.dataset.providerId;
      if (!providerId) return;

      const item = btn.closest(".accordion-item");
      if (!item) return;

      const envInput = item.querySelector<HTMLInputElement>(".api-env-input");
      const keyInput = item.querySelector<HTMLInputElement>('[data-field="api-key"]');
      const baseUrlInput = item.querySelector<HTMLInputElement>('[data-field="base-url"]');

      const envName = envInput?.value.trim() ?? "";
      const apiKey = keyInput?.value.trim() ?? "";
      const baseUrl = baseUrlInput?.value.trim() ?? "";

      const isOllama = providerId === "ollama";

      if (!isOllama && !envName) {
        await host.showAppDialog({ title: "入力エラー", message: "環境変数名を入力してください。", type: "error" });
        return;
      }

      try {
        let secretWarning: string | undefined;
        if (!isOllama && apiKey) {
          const result = await host.invokeTauri<SaveProviderSecretResult>("save_provider_secret", {
            input: { envName, apiKey },
          });
          secretWarning = result.warning;
        }

        const modelValue = getModelValue(item);
        await host.invokeTauri("save_provider_config", {
          input: {
            providerId,
            envName: isOllama ? null : envName,
            baseUrl,
            defaultModel: modelValue || null,
          },
        });

        if (secretWarning) {
          await host.showAppDialog({ title: "警告", message: secretWarning, type: "error" });
        }

        const statusBadgeEl = item.querySelector<HTMLElement>("[data-status-badge]");
        host.setStatusBadge(statusBadgeEl, secretWarning ? "一時設定" : "設定済み");

        if (envName === "XIAOMI_API_KEY") {
          const relatedProviders = ["xiaomi_mimo", "xiaomi_mimo_asr"];
          for (const relatedId of relatedProviders) {
            const relatedItem = document.querySelector<HTMLElement>(`.accordion-item[data-provider-id="${relatedId}"]`);
            if (relatedItem) {
              const relatedBadge = relatedItem.querySelector<HTMLElement>("[data-status-badge]");
              const currentState = relatedBadge?.getAttribute("data-connection-state");
              if (currentState === "verified") {
                host.setStatusBadge(relatedBadge, "設定済み");
                relatedBadge?.setAttribute("data-connection-state", "configured");
              }
            }
          }
        }

        if (keyInput) keyInput.value = "";

        const originalText = btn.textContent;
        btn.textContent = "保存済み";
        btn.style.background = "var(--tertiary)";
        setTimeout(() => {
          btn.textContent = originalText;
          btn.style.background = "";
        }, 1500);
      } catch (e) {
        console.error("Failed to save:", e);
        await host.showAppDialog({ title: "保存エラー", message: "保存に失敗しました: " + String(e), type: "error" });
      }
    });
  });
}

export function bindVisibilityToggles(container: ParentNode = document): void {
  container.querySelectorAll<HTMLElement>(".api-visibility-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const wrap = btn.closest(".api-key-input-wrap");
      if (!wrap) return;
      const input = wrap.querySelector<HTMLInputElement>('[data-field="api-key"]');
      if (!input) return;

      const icon = btn.querySelector<HTMLElement>(".material-symbols-outlined");
      if (input.type === "password") {
        input.type = "text";
        if (icon) icon.textContent = "visibility_off";
      } else {
        input.type = "password";
        if (icon) icon.textContent = "visibility";
      }
    });
  });
}

export function bindResetUrlButtons(container: ParentNode = document): void {
  container.querySelectorAll<HTMLElement>(".btn-reset-url").forEach((btn) => {
    btn.addEventListener("click", () => {
      const row = btn.closest(".api-baseurl-row");
      if (!row) return;
      const input = row.querySelector<HTMLInputElement>('[data-field="base-url"]');
      if (!input) return;
      const defaultUrl = input.dataset.defaultUrl ?? "";
      input.value = defaultUrl;
      if (input.id === "ollamaBaseUrl") {
        input.dispatchEvent(new Event("change"));
      }
    });
  });
}

export function bindModelSelects(container: ParentNode = document): void {
  container.querySelectorAll<HTMLSelectElement>('[data-field="model"]').forEach((select) => {
    select.addEventListener("change", () => {
      const item = select.closest(".accordion-item");
      if (!item) return;
      const manualInput = item.querySelector<HTMLInputElement>('[data-field="model-manual"]');
      if (!manualInput) return;

      if (select.value === "__manual__") {
        manualInput.style.display = "";
        manualInput.focus();
      } else {
        manualInput.style.display = "none";
      }
    });
  });
}

export function bindProviderConfigAutoSave(container: ParentNode, host: ApiSettingsHost): void {
  container.querySelectorAll<HTMLElement>(".accordion-item[data-provider-id]").forEach((item) => {
    const providerId = item.dataset.providerId;
    if (!providerId || providerId === "ollama") return;

    function scheduleSave() {
      saveDirtyProviderConfig({
        providerId: providerId!,
        section: item,
        state: host.providerConfigState,
        saveConfig: host.saveProviderConfigFromSection,
      });
    }

    host.bindGoogleSttAutoSaveFields?.(item, providerId);

    item.querySelectorAll<HTMLInputElement>('[data-field="recognizer-id"]').forEach((optInput) => {
      optInput.addEventListener("input", () => host.providerConfigState.markDirty(providerId));
      optInput.addEventListener("blur", () => {
        saveDirtyProviderConfig({
          providerId: providerId!,
          section: item,
          state: host.providerConfigState,
          saveConfig: host.saveProviderConfigFromSection,
        });
      });
    });

    item.querySelectorAll<HTMLSelectElement>('[data-field="location"]').forEach((optSelect) => {
      optSelect.addEventListener("change", () => {
        invalidateGoogleSttVerification(item, (el, label) =>
          host.setStatusBadge(el, label as ApiSettingsStatusBadgeLabel),
        );
        host.providerConfigState.markDirty(providerId);
        saveDirtyProviderConfig({
          providerId: providerId!,
          section: item,
          state: host.providerConfigState,
          saveConfig: host.saveProviderConfigFromSection,
        });
      });
    });

    item.querySelectorAll<HTMLSelectElement>('[data-field="language-code"]').forEach((optSelect) => {
      optSelect.addEventListener("change", () => {
        host.providerConfigState.markDirty(providerId);
        saveDirtyProviderConfig({
          providerId: providerId!,
          section: item,
          state: host.providerConfigState,
          saveConfig: host.saveProviderConfigFromSection,
        });
      });
    });

    const envInput = item.querySelector<HTMLInputElement>(".api-env-input");
    if (envInput) {
      envInput.addEventListener("input", () => host.providerConfigState.markDirty(providerId));
      envInput.addEventListener("blur", () => {
        if (!envInput.value.trim()) return;
        scheduleSave();
      });
    }

    const baseUrlInput = item.querySelector<HTMLInputElement>('[data-field="base-url"]');
    if (baseUrlInput) {
      baseUrlInput.addEventListener("input", () => host.providerConfigState.markDirty(providerId));
      baseUrlInput.addEventListener("blur", scheduleSave);
    }

    const modelSelect = item.querySelector<HTMLSelectElement>('[data-field="model"]');
    if (modelSelect) {
      modelSelect.addEventListener("change", () => {
        host.providerConfigState.markDirty(providerId);
        scheduleSave();
      });
    }

    const modelManualInput = item.querySelector<HTMLInputElement>('[data-field="model-manual"]');
    if (modelManualInput) {
      modelManualInput.addEventListener("input", () => host.providerConfigState.markDirty(providerId));
      modelManualInput.addEventListener("blur", scheduleSave);
    }
  });
}

export function bindFetchModelsButtons(container: ParentNode, host: ApiSettingsHost): void {
  container.querySelectorAll<HTMLElement>(".btn-fetch-models").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const providerId = btn.dataset.providerId;
      if (!providerId) return;

      const item = btn.closest<HTMLElement>(".accordion-item");
      if (!item) return;

      const envInput = item.querySelector<HTMLInputElement>(".api-env-input");
      if (envInput && !envInput.value.trim()) {
        await host.showAppDialog({
          title: "環境変数名が必要です",
          message: "APIキーの保存先となる環境変数名を入力してください。",
          type: "error",
        });
        envInput.focus();
        return;
      }

      const prepareResult = await prepareProviderForModelFetch({
        providerId,
        section: item,
        state: host.providerConfigState,
        saveConfig: host.saveProviderConfigFromSection,
      });
      if (!prepareResult.ok) {
        if (prepareResult.reason === "save-failed") {
          host.showAutoSaveStatus(item, "保存に失敗しました");
        }
        return;
      }

      const originalHtml = btn.innerHTML;
      btn.innerHTML = '<span class="material-symbols-outlined spin">refresh</span> 取得中...';
      (btn as HTMLButtonElement).disabled = true;

      try {
        const models = await host.invokeTauri<string[]>("fetch_models", { providerId });

        host.setStatusBadge(item.querySelector<HTMLElement>("[data-status-badge]"), "接続確認済み");

        const select = item.querySelector<HTMLSelectElement>('[data-field="model"]');
        if (select) {
          const provider = [...asrProviders, ...llmProviders].find(p => p.id === providerId);
          const currentModel = select.value === "__manual__" ? null : select.value || null;
          host.populateModelSelect(
            select,
            models,
            provider?.preferredModels || [],
            currentModel,
            provider?.allowManualModel ?? true,
          );
        }

        btn.innerHTML = '<span class="material-symbols-outlined">refresh</span> 一覧を再取得';
      } catch (e) {
        console.error("fetch_models error:", e);

        const classified = classifyFetchError(e);
        host.setStatusBadge(
          item.querySelector<HTMLElement>("[data-status-badge]"),
          classified.status as ApiSettingsStatusBadgeLabel,
        );

        let message = "モデル一覧を取得できませんでした。\n\n推奨モデルまたはモデルIDの直接入力は引き続き利用できます。";
        if (classified.status === "認証エラー") {
          const providerName = providerId === "moonshot" ? "Moonshot" : "";
          if (providerName) {
            message = `${providerName} APIキーが認証されませんでした。\n\n推奨モデルまたはモデルIDの直接入力は引き続き利用できます。`;
          }
        }
        await host.showAppDialog({ title: "モデル取得エラー", message, type: "error" });
        btn.innerHTML = originalHtml;
      } finally {
        (btn as HTMLButtonElement).disabled = false;
      }
    });
  });
}

export function bindTestSendButtons(container: ParentNode, host: ApiSettingsHost): void {
  container.querySelectorAll<HTMLElement>(".accordion-item[data-provider-id]").forEach((item) => {
    const providerId = item.dataset.providerId;
    if (!providerId || providerId === "ollama" || providerId === "google_stt") return;

    const btn = item.querySelector<HTMLButtonElement>(".btn-test-send");
    if (!btn) return;

    btn.addEventListener("click", async () => {
      const originalHtml = btn.innerHTML;
      btn.innerHTML = '<span class="material-symbols-outlined spin">cable</span> テスト中...';
      btn.disabled = true;

      try {
        const result = await host.invokeTauri<{ message: string; model: string; responseText: string }>(
          "test_llm_connection",
          { input: { providerId } },
        );
        if (!item.isConnected) return;
        host.setStatusBadge(item.querySelector<HTMLElement>("[data-status-badge]"), "接続確認済み");
        const detail = result.responseText ? `\n\n応答: ${result.responseText}` : "";
        await host.showAppDialog({ title: "接続テスト", message: `${result.message}${detail}`, type: "success" });
      } catch (e) {
        console.error("test_llm_connection error:", e);
        if (!item.isConnected) return;
        const classified = classifyFetchError(e);
        host.setStatusBadge(
          item.querySelector<HTMLElement>("[data-status-badge]"),
          classified.status as ApiSettingsStatusBadgeLabel,
        );
        await host.showAppDialog({ title: "接続テストに失敗しました", message: classified.message, type: "error" });
      } finally {
        if (item.isConnected) {
          btn.disabled = false;
          btn.innerHTML = originalHtml;
        }
      }
    });
  });
}

export async function mountProviderApiSettingsSubpage(
  container: ParentNode,
  host: ApiSettingsHost,
  options: MountProviderApiSettingsOptions = {},
): Promise<"mounted" | "cancelled"> {
  const loaded = await loadSavedProviderSettings(container, host, options.navGeneration);
  if (!loaded) return "cancelled";
  bindApiSaveButtons(container, host);
  bindVisibilityToggles(container);
  bindResetUrlButtons(container);
  bindModelSelects(container);
  bindProviderConfigAutoSave(container, host);
  bindFetchModelsButtons(container, host);
  bindTestSendButtons(container, host);
  options.onAfterBind?.(container);
  return "mounted";
}
