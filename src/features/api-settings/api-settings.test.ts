import { describe, it, expect, vi, beforeEach } from "vitest";
import { visibleAsrProviders, cloudLlmProviders } from "../../providers";
import { createProviderConfigState } from "../../provider-config-save";
import {
  buildAsrApiSettingsPage,
  buildLlmApiSettingsPage,
  bindVisibilityToggles,
  bindResetUrlButtons,
  bindModelSelects,
  loadSavedProviderSettings,
  mountProviderApiSettingsSubpage,
  type ApiSettingsHost,
} from "./index";

function createMockHost(overrides: Partial<ApiSettingsHost> = {}): ApiSettingsHost {
  return {
    invokeTauri: vi.fn().mockResolvedValue({ providers: {} }),
    isNavigationCurrent: vi.fn().mockReturnValue(true),
    showAppDialog: vi.fn().mockResolvedValue(undefined),
    setStatusBadge: vi.fn((el, label) => {
      if (el) el.textContent = label;
    }),
    showAutoSaveStatus: vi.fn(),
    populateModelSelect: vi.fn(),
    providerConfigState: createProviderConfigState(),
    saveProviderConfigFromSection: vi.fn().mockResolvedValue(true),
    refreshGoogleAuthAndProjects: vi.fn(),
    bindGoogleSttAutoSaveFields: vi.fn(),
    ...overrides,
  };
}

describe("features/api-settings", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  it("partitions ASR providers and cloud LLM providers into separate page templates with no overlap", () => {
    const asrRoot = document.createElement("div");
    asrRoot.innerHTML = buildAsrApiSettingsPage("<aside></aside>");
    const asrIds = Array.from(asrRoot.querySelectorAll<HTMLElement>(".accordion-item[data-provider-id]"))
      .map((el) => el.dataset.providerId);

    const llmRoot = document.createElement("div");
    llmRoot.innerHTML = buildLlmApiSettingsPage("<aside></aside>");
    const llmIds = Array.from(llmRoot.querySelectorAll<HTMLElement>(".accordion-item[data-provider-id]"))
      .map((el) => el.dataset.providerId);

    expect(asrIds).toEqual(visibleAsrProviders.map((p) => p.id));
    expect(asrIds).toEqual(["google_stt", "xiaomi_mimo_asr"]);
    for (const hiddenId of ["openai_audio", "azure_speech", "groq_speech", "deepgram", "assemblyai"]) {
      expect(asrIds).not.toContain(hiddenId);
    }
    expect(llmIds).toEqual(cloudLlmProviders.map((p) => p.id));
    expect(asrIds.filter((id) => llmIds.includes(id))).toEqual([]);
    expect(llmIds).not.toContain("ollama");
  });

  it("loads saved settings strictly within the passed container without falling back to #subpage-settings", async () => {
    document.body.innerHTML = `
      <div id="subpage-settings">${buildAsrApiSettingsPage("")}</div>
      <div id="subpage-settings-llm-api">${buildLlmApiSettingsPage("")}</div>
    `;
    const asrContainer = document.getElementById("subpage-settings")!;
    const llmContainer = document.getElementById("subpage-settings-llm-api")!;

    const host = createMockHost({
      invokeTauri: vi.fn().mockResolvedValue({
        providers: {
          xiaomi_mimo_asr: { env_name: "CUSTOM_MIMO_KEY", base_url: "https://mimo.example/v1" },
          deepseek: {
            env_name: "DEEPSEEK_API_KEY",
            base_url: "https://api.deepseek.com",
            default_model: "deepseek-reasoner",
          },
        },
      }),
    });

    const ok = await loadSavedProviderSettings(llmContainer, host, 1);
    expect(ok).toBe(true);

    // LLM container updated
    const deepseekItem = llmContainer.querySelector<HTMLElement>('.accordion-item[data-provider-id="deepseek"]')!;
    expect(deepseekItem.querySelector<HTMLSelectElement>('[data-field="model"]')?.value).toBe("deepseek-reasoner");
    expect(deepseekItem.querySelector<HTMLElement>("[data-status-badge]")?.textContent).toBe("設定済み");

    // ASR container untouched when loading LLM container
    const mimoItem = asrContainer.querySelector<HTMLElement>('.accordion-item[data-provider-id="xiaomi_mimo_asr"]')!;
    expect(mimoItem.querySelector<HTMLInputElement>(".api-env-input")?.value).toBe("XIAOMI_API_KEY");
    expect(host.refreshGoogleAuthAndProjects).not.toHaveBeenCalled();
  });

  it("cancels mounting when navigation generation is stale", async () => {
    const container = document.createElement("div");
    container.innerHTML = buildLlmApiSettingsPage("");
    const host = createMockHost({
      isNavigationCurrent: vi.fn().mockReturnValue(false),
    });

    const res = await mountProviderApiSettingsSubpage(container, host, { navGeneration: 99 });
    expect(res).toBe("cancelled");
    expect(host.invokeTauri).not.toHaveBeenCalled();
  });

  it("binds visibility toggle, URL reset, and manual model input toggle", () => {
    const container = document.createElement("div");
    container.innerHTML = buildLlmApiSettingsPage("");
    bindVisibilityToggles(container);
    bindResetUrlButtons(container);
    bindModelSelects(container);

    const deepseekItem = container.querySelector<HTMLElement>('.accordion-item[data-provider-id="deepseek"]')!;
    const keyInput = deepseekItem.querySelector<HTMLInputElement>('[data-field="api-key"]')!;
    const visBtn = deepseekItem.querySelector<HTMLButtonElement>(".api-visibility-btn")!;
    expect(keyInput.type).toBe("password");
    visBtn.click();
    expect(keyInput.type).toBe("text");
    visBtn.click();
    expect(keyInput.type).toBe("password");

    const baseUrlInput = deepseekItem.querySelector<HTMLInputElement>('[data-field="base-url"]')!;
    const resetBtn = deepseekItem.querySelector<HTMLButtonElement>(".btn-reset-url")!;
    baseUrlInput.value = "https://custom.example";
    resetBtn.click();
    expect(baseUrlInput.value).toBe("https://api.deepseek.com");

    const modelSelect = deepseekItem.querySelector<HTMLSelectElement>('[data-field="model"]')!;
    const manualInput = deepseekItem.querySelector<HTMLInputElement>('[data-field="model-manual"]')!;
    expect(manualInput.style.display).toBe("none");
    modelSelect.value = "__manual__";
    modelSelect.dispatchEvent(new Event("change"));
    expect(manualInput.style.display).toBe("");
  });
});
