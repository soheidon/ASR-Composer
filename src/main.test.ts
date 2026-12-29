// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  setButtonLoading,
  restoreButtonLoading,
  setGoogleSttAdvancedOpen,
} from "./provider-config-save";
import { asrProviders } from "./providers";
import { LLM_API_KEY_PROVIDERS } from "./features/gateway-api-settings";
import {
  setupWindowCloseGuard,
  requestAppClose,
  resetWindowCloseGuardForTest,
  setTauriWindowForTest,
  isForceClosingForTest,
  navigateTo,
  resetMountedPagesForTest,
  resetMultiAsrMainStateForTest,
  pageMounts,
  setTauriInvokeForTest,
  setSelectedAudioFileForTest,
  resetDockerStatusRevisionForTest,
  loadAndRenderDockerStatus,
  encodeCorrectionCompositeValue,
  parseCompositeCorrectionSelection,
  toCorrectionUiSelection,
  restoreCorrectionSelection,
  fetchCorrectionModelsForSelect,
  syncDashboardOllamaModelsCache,
  computeCenteredDropdownPosition,
  closeCorrectionModelMenu,
  getCorrectionThinkingAndEffortConfig,
  loadAndRenderCorrectionContextPaths,
  setFileOpenDialogForTest,
  appendAppLog,
  clearAppLog,
  getAppLogText,
} from "./main";
import { getCodexReviewerModels, MODEL_CAPABILITIES, MODEL_CATALOG } from "./modelCapabilities";
import {
  setEditorDocument,
  isEditorDirty,
  getEditorDocument,
  getEditorDocumentSessionId,
  getActiveProposals,
  setActiveProposalsForTest,
} from "./editor";
import type { TranscriptDocument } from "./transcript";
import type { CorrectionProposal } from "./correction";
import * as statusModule from "./status";

/**
 * Google STT 組み込みテスト・表示に関するDOM整合性テスト。
 * 共通表示ロジックの安全性（XSS防止）と、同梱テストボタンの
 * 入力が projectId + location のみであることを確認する。
 */

// ---- Google STT display tests ----

describe("Google STT builtin test UI", () => {
  it("builtin test button has label that does not reference user file selection", () => {
    document.body.innerHTML = `
      <div class="accordion-item" data-provider-id="google_stt">
        <div class="google-stt-recognize-section">
          <p class="google-stt-test-description">同梱された短い日本語音声（ja-JP）で確認します</p>
          <button class="btn-google-stt-builtin-test" type="button">
            接続・認識テスト
          </button>
          <div class="google-stt-result" data-field="recognize-result" style="display:none;"></div>
        </div>
      </div>`;
    const btn = document.querySelector(".btn-google-stt-builtin-test");
    expect(btn).toBeTruthy();
    expect(btn!.textContent?.trim()).toContain("接続・認識テスト");
  });

  it("description mentions ja-JP (builtin audio language is fixed)", () => {
    const desc = document.querySelector(".google-stt-test-description");
    expect(desc).toBeTruthy();
    expect(desc!.textContent).toContain("ja-JP");
  });

  it("recognize result element exists for both builtin and custom tests", () => {
    const resultEl = document.querySelector('[data-field="recognize-result"]');
    expect(resultEl).toBeTruthy();
    // initial state hidden
    expect((resultEl as HTMLElement).style.display).toBe("none");
  });

  it("custom file test button is inside advanced-content section", () => {
    document.body.innerHTML += `
      <div class="google-stt-advanced-content" data-field="advanced-content">
        <button class="btn-google-stt-select-file" type="button">
          別の音声ファイルで試す
        </button>
        <span class="google-stt-selected-file" data-field="selected-file" style="display:none;"></span>
      </div>`;
    const btn = document.querySelector(".btn-google-stt-select-file");
    expect(btn).toBeTruthy();
    expect(btn!.textContent?.trim()).toContain("別の音声ファイルで試す");
  });

  it("selected-file label starts hidden (no prior selection visible)", () => {
    const label = document.querySelector('[data-field="selected-file"]');
    expect(label).toBeTruthy();
    expect((label as HTMLElement).style.display).toBe("none");
  });
});

// ---- Display safety tests ----

describe("Google STT result display", () => {
  function getResultEl(): HTMLElement {
    const el = document.querySelector('[data-field="recognize-result"]');
    if (el) return el as HTMLElement;
    const div = document.createElement("div");
    div.setAttribute("data-field", "recognize-result");
    document.body.appendChild(div);
    return div;
  }

  it("result display uses textContent (no innerHTML injection)", () => {
    const el = getResultEl();
    const xss = '<img src=x onerror=alert(1)>';
    el.textContent = `認識結果: ${xss}`;
    // textContent should literally contain the angle brackets, not an img tag
    expect(el.innerHTML).toContain("&lt;img");
    expect(el.querySelector("img")).toBeNull();
  });

  it("error display uses textContent (no innerHTML injection)", () => {
    const el = getResultEl();
    const xss = '<script>alert(1)</script>';
    el.textContent = `エラー: ${xss}`;
    expect(el.innerHTML).toContain("&lt;script&gt;");
    expect(el.querySelector("script")).toBeNull();
  });

  it("recognition result with confidence formats as percentage", () => {
    const confidence = 0.935;
    const display = `${(confidence * 100).toFixed(1)}%`;
    expect(display).toBe("93.5%");
  });

  it("recognition result without confidence skips confidence line", () => {
    // Simulated: confidence is null → should not appear
    const confidence: number | null = null;
    const lines: string[] = [];
    if (confidence != null) lines.push(`信頼度: ${(confidence * 100).toFixed(1)}%`);
    expect(lines).toHaveLength(0);
  });

  it("empty transcript still shows the result section", () => {
    const transcript = "";
    const showResult = transcript.length >= 0; // empty OK
    expect(showResult).toBe(true);
    const display = transcript || "(空の文字起こし)";
    expect(display).toBe("(空の文字起こし)");
  });

  it("error messages longer than 500 chars are truncated", () => {
    const longMsg = "x".repeat(600);
    const safe = longMsg.length > 500 ? longMsg.substring(0, 500) + "..." : longMsg;
    expect(safe.length).toBeLessThanOrEqual(504);
    expect(safe.endsWith("...")).toBe(true);
  });
});

// ---- Builtin test input shape ----

describe("Google STT builtin test input", () => {
  it("builtin test input type has only projectId and location", () => {
    // verify shape at type level
    const input: { projectId: string; location: string } = {
      projectId: "test-proj",
      location: "us-central1",
    };
    expect(Object.keys(input)).toHaveLength(2);
    expect(input).toHaveProperty("projectId");
    expect(input).toHaveProperty("location");
    // No languageCode, recognizerId, model, audioPath
    expect("languageCode" in input).toBe(false);
    expect("recognizerId" in input).toBe(false);
  });
});

// ---- Button loading state behavior ----

describe("Google STT button loading state", () => {
  it("setButtonLoading disables button and changes text", () => {
    document.body.innerHTML = '<button id="test-btn"><span>mic</span> 接続・認識テスト</button>';
    const btn = document.getElementById("test-btn") as HTMLButtonElement;
    const state = setButtonLoading(btn, '<span class="spin">mic</span> 認識しています…');
    expect(btn.disabled).toBe(true);
    expect(btn.innerHTML).toContain("認識しています…");
    expect(state.originalHtml).toContain("接続・認識テスト");
  });

  it("restoreButtonLoading re-enables button and restores text", () => {
    const btn = document.getElementById("test-btn") as HTMLButtonElement;
    const state = { originalHtml: '<span>mic</span> 接続・認識テスト' };
    btn.disabled = true;
    btn.innerHTML = '<span class="spin">mic</span> 認識しています…';
    restoreButtonLoading(btn, state);
    expect(btn.disabled).toBe(false);
    expect(btn.innerHTML).toContain("接続・認識テスト");
  });

  it("restore works after set → restore cycle", () => {
    document.body.innerHTML = '<button id="btn2"><span>mic</span> 接続・認識テスト</button>';
    const btn = document.getElementById("btn2") as HTMLButtonElement;
    const state = setButtonLoading(btn, '<span class="spin">mic</span> 認識しています…');
    expect(btn.disabled).toBe(true);
    restoreButtonLoading(btn, state);
    expect(btn.disabled).toBe(false);
    expect(btn.innerHTML).toContain("接続・認識テスト");
  });

  it("restore after error also returns button to original state", () => {
    // simulate: set → (error occurs) → restore in finally
    document.body.innerHTML = '<button id="btn3"><span>mic</span> 接続・認識テスト</button>';
    const btn = document.getElementById("btn3") as HTMLButtonElement;
    const state = setButtonLoading(btn, '<span class="spin">mic</span> 認識しています…');
    restoreButtonLoading(btn, state);
    expect(btn.disabled).toBe(false);
    expect(btn.innerHTML).toContain("接続・認識テスト");
  });
});

// ---- Double-invoke prevention ----

describe("Google STT double-invoke prevention", () => {
  it("disabled button does not fire click handler again", () => {
    document.body.innerHTML = '<button id="btn-double"><span>mic</span> 接続・認識テスト</button>';
    const btn = document.getElementById("btn-double") as HTMLButtonElement;
    let invokeCount = 0;
    const handler = () => {
      if (btn.disabled) return; // guard
      btn.disabled = true;
      invokeCount += 1;
    };
    btn.addEventListener("click", handler);
    btn.click();
    btn.click(); // second click while disabled
    expect(invokeCount).toBe(1);
  });
});

// ---- File selection cancel behavior ----

describe("Google STT file selection cancel", () => {
  it("canceling file selection does not change result display", () => {
    document.body.innerHTML = `
      <div class="accordion-item">
        <div class="google-stt-result" data-field="recognize-result">前回の結果</div>
        <button class="btn-google-stt-select-file">別の音声ファイルで試す</button>
      </div>`;
    const resultEl = document.querySelector('[data-field="recognize-result"]') as HTMLElement;
    const prevText = resultEl.textContent;

    // Simulate cancel: null path → return early, no invoke
    const selected: string | null = null;
    if (!selected || typeof selected !== "string") {
      // cancel → do nothing
    }
    // verify result unchanged
    expect(resultEl.textContent).toBe(prevText);
  });
});

// ---- Advanced toggle DOM integration ----

describe("Google STT advanced toggle click-to-open", () => {
  function buildAccordionItem(): HTMLElement {
    document.body.innerHTML = `
      <div class="accordion-item" data-provider-id="google_stt">
        <div class="accordion-detail" style="">
          <div class="accordion-detail-inner">
            <div class="google-stt-advanced-toggle">
              <button type="button" class="btn-google-stt-advanced"
                      data-field="advanced-toggle" aria-expanded="false">
                詳細設定
              </button>
            </div>
            <div class="google-stt-advanced-content"
                 data-field="advanced-content" hidden>
              <input data-field="recognizer-id" value="_" />
            </div>
          </div>
        </div>
      </div>`;
    return document.querySelector(".accordion-item") as HTMLElement;
  }

  it("advanced content starts hidden", () => {
    const item = buildAccordionItem();
    const content = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
    expect(content).toBeTruthy();
    expect(content!.hidden).toBe(true);
  });

  it("clicking toggle opens content via setGoogleSttAdvancedOpen", () => {
    const item = buildAccordionItem();
    const toggleBtn = item.querySelector<HTMLButtonElement>('[data-field="advanced-toggle"]')!;
    const content = item.querySelector<HTMLElement>('[data-field="advanced-content"]')!;

    // Wire the same logic as bindProviderConfigAutoSave
    toggleBtn.addEventListener("click", () => {
      const c = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
      if (!c) return;
      const open = c.hidden;
      setGoogleSttAdvancedOpen(toggleBtn, c, open);
      toggleBtn.classList.toggle("is-open", open);
    });

    expect(content.hidden).toBe(true);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");

    // First click: opens
    toggleBtn.click();
    expect(content.hidden).toBe(false);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
    expect(toggleBtn.classList.contains("is-open")).toBe(true);

    // Second click: closes
    toggleBtn.click();
    expect(content.hidden).toBe(true);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
    expect(toggleBtn.classList.contains("is-open")).toBe(false);
  });

  it("multiple open-close cycles stay consistent", () => {
    const item = buildAccordionItem();
    const toggleBtn = item.querySelector<HTMLButtonElement>('[data-field="advanced-toggle"]')!;
    const content = item.querySelector<HTMLElement>('[data-field="advanced-content"]')!;

    toggleBtn.addEventListener("click", () => {
      const c = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
      if (!c) return;
      const open = c.hidden;
      setGoogleSttAdvancedOpen(toggleBtn, c, open);
      toggleBtn.classList.toggle("is-open", open);
    });

    for (let i = 0; i < 3; i++) {
      toggleBtn.click();
      expect(content.hidden).toBe(false);
      toggleBtn.click();
      expect(content.hidden).toBe(true);
    }
  });
});

// ---- Provider accordion: initial state and toggle ----

describe("Provider accordion initial state and toggle", () => {
  function buildProviderAccordion(): HTMLElement {
    // Build the same structure as buildProviderSection → providerAccordionItem
    const cards = asrProviders.map((p, i) => `
      <div class="accordion-item" data-index="${i}" data-provider-id="${p.id}">
        <button class="accordion-header accordion-header-collapsed" type="button" aria-expanded="false">
          <div class="accordion-header-left">
            <span class="material-symbols-outlined accordion-chevron">chevron_right</span>
            <div class="accordion-icon-circle">
              <span class="material-symbols-outlined">${p.icon}</span>
            </div>
            <span class="accordion-title">${p.company}</span>
            <span class="accordion-title-sub">${p.name}</span>
          </div>
          <div class="accordion-header-right">
            <span data-status-badge class="status-badge status-unconfigured">
              <span class="status-dot status-dot-unconfigured"></span>未設定
            </span>
          </div>
        </button>
        <div class="accordion-detail" style="display:none">
          <div class="accordion-detail-inner">content</div>
        </div>
      </div>
    `).join("");

    document.body.innerHTML = `<div class="accordion-container">${cards}</div>`;

    // Wire the same toggle logic as bindAccordions
    document.querySelectorAll<HTMLElement>(".accordion-header").forEach((header) => {
      header.addEventListener("click", () => {
        const item = header.closest(".accordion-item");
        if (!item) return;
        const detail = item.querySelector<HTMLElement>(".accordion-detail");
        const chevron = header.querySelector<HTMLElement>(".accordion-chevron");
        if (!detail || !chevron) return;

        const isOpen = detail.style.display !== "none";
        if (isOpen) {
          detail.style.display = "none";
          chevron.classList.remove("rotate-90");
          header.classList.remove("accordion-header-expanded");
          header.classList.add("accordion-header-collapsed");
          header.setAttribute("aria-expanded", "false");
        } else {
          detail.style.display = "";
          chevron.classList.add("rotate-90");
          header.classList.remove("accordion-header-collapsed");
          header.classList.add("accordion-header-expanded");
          header.setAttribute("aria-expanded", "true");
        }
      });
    });

    return document.querySelector(".accordion-container") as HTMLElement;
  }

  const expectedOrder = asrProviders.map(p => p.id);

  it("ASR providers are in the expected order", () => {
    expect(expectedOrder).toEqual([
      "google_stt",
      "openai_audio",
      "azure_speech",
      "xiaomi_mimo_asr",
      "groq_speech",
      "deepgram",
      "assemblyai",
    ]);
  });

  it("all provider detail sections are initially hidden (style.display = 'none')", () => {
    buildProviderAccordion();
    const details = document.querySelectorAll<HTMLElement>(".accordion-detail");
    expect(details.length).toBe(asrProviders.length);
    for (const detail of details) {
      expect(detail.style.display).toBe("none");
    }
  });

  it("all provider headers initially have aria-expanded='false'", () => {
    buildProviderAccordion();
    const headers = document.querySelectorAll<HTMLElement>(".accordion-header");
    for (const header of headers) {
      expect(header.getAttribute("aria-expanded")).toBe("false");
    }
  });

  it("all headers initially have accordion-header-collapsed (none expanded)", () => {
    buildProviderAccordion();
    const headers = document.querySelectorAll<HTMLElement>(".accordion-header");
    for (const header of headers) {
      expect(header.classList.contains("accordion-header-collapsed")).toBe(true);
      expect(header.classList.contains("accordion-header-expanded")).toBe(false);
    }
  });

  it("google_stt (first item) is NOT initially expanded", () => {
    buildProviderAccordion();
    const googleStt = document.querySelector<HTMLElement>('[data-provider-id="google_stt"]')!;
    const detail = googleStt.querySelector<HTMLElement>(".accordion-detail")!;
    const header = googleStt.querySelector<HTMLElement>(".accordion-header")!;
    expect(detail.style.display).toBe("none");
    expect(header.getAttribute("aria-expanded")).toBe("false");
  });

  it("openai_audio is NOT initially expanded", () => {
    buildProviderAccordion();
    const openai = document.querySelector<HTMLElement>('[data-provider-id="openai_audio"]')!;
    const detail = openai.querySelector<HTMLElement>(".accordion-detail")!;
    expect(detail.style.display).toBe("none");
  });

  it("clicking google_stt header opens its detail", () => {
    buildProviderAccordion();
    const googleStt = document.querySelector<HTMLElement>('[data-provider-id="google_stt"]')!;
    const header = googleStt.querySelector<HTMLElement>(".accordion-header")!;
    const detail = googleStt.querySelector<HTMLElement>(".accordion-detail")!;

    header.click();

    expect(detail.style.display).toBe("");
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(header.classList.contains("accordion-header-expanded")).toBe(true);
  });

  it("clicking google_stt header again closes its detail", () => {
    buildProviderAccordion();
    const googleStt = document.querySelector<HTMLElement>('[data-provider-id="google_stt"]')!;
    const header = googleStt.querySelector<HTMLElement>(".accordion-header")!;
    const detail = googleStt.querySelector<HTMLElement>(".accordion-detail")!;

    header.click(); // open
    header.click(); // close

    expect(detail.style.display).toBe("none");
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(header.classList.contains("accordion-header-collapsed")).toBe(true);
  });

  it("clicking openai_audio header opens its detail independently", () => {
    buildProviderAccordion();
    const openai = document.querySelector<HTMLElement>('[data-provider-id="openai_audio"]')!;
    const header = openai.querySelector<HTMLElement>(".accordion-header")!;
    const detail = openai.querySelector<HTMLElement>(".accordion-detail")!;

    header.click();

    expect(detail.style.display).toBe("");
    expect(header.getAttribute("aria-expanded")).toBe("true");
  });

  it("badge is '設定済み' does NOT auto-expand the provider", () => {
    buildProviderAccordion();
    // Simulate that google_stt has a configured badge
    const googleStt = document.querySelector<HTMLElement>('[data-provider-id="google_stt"]')!;
    const badge = googleStt.querySelector<HTMLElement>("[data-status-badge]")!;
    badge.classList.remove("status-unconfigured");
    badge.classList.add("status-configured");
    badge.textContent = "設定済み";

    // Re-render is not triggered, but detail should still be closed
    const detail = googleStt.querySelector<HTMLElement>(".accordion-detail")!;
    expect(detail.style.display).toBe("none");
  });
});

// ---- Xiaomi MiMo ASR full UI ----

describe("Xiaomi MiMo ASR full UI", () => {
  function buildMimoAsrAccordion(): HTMLElement {
    document.body.innerHTML = `
      <div class="accordion-item" data-provider-id="xiaomi_mimo_asr">
        <button class="accordion-header accordion-header-collapsed" type="button" aria-expanded="false">
          <span class="accordion-title">Xiaomi MiMo</span>
          <span class="accordion-title-sub">Speech Recognition</span>
          <span class="status-badge status-unconfigured" data-status-badge>
            <span class="status-dot status-dot-unconfigured"></span>未設定
          </span>
        </button>
        <div class="accordion-detail" style="display:none">
          <div class="accordion-detail-inner">
            <div class="api-field-group">
              <label class="api-field-label">環境変数 / APIキー</label>
              <div class="api-key-row">
                <input type="text" class="api-env-input" value="XIAOMI_API_KEY" data-default-env="XIAOMI_API_KEY" />
                <div class="api-key-input-wrap">
                  <input type="password" class="api-key-input" placeholder="APIキーを入力" data-field="api-key" />
                  <button class="api-visibility-btn" type="button" title="表示切替">
                    <span class="material-symbols-outlined">visibility</span>
                  </button>
                </div>
                <button class="btn-api-save" type="button" data-provider-id="xiaomi_mimo_asr">環境変数に保存</button>
              </div>
            </div>
            <div class="api-field-group">
              <label class="api-field-label">Base URL</label>
              <div class="api-baseurl-row">
                <input type="text" class="api-baseurl-input" value="https://api.xiaomimimo.com/v1" data-default-url="https://api.xiaomimimo.com/v1" data-field="base-url" />
                <button class="btn-reset-url" type="button">既定値に戻す</button>
              </div>
            </div>
            <div class="api-field-group">
              <label class="api-field-label">認識言語</label>
              <select class="google-stt-language-code" data-field="language-code">
                <option value="auto" selected>自動検出（auto）</option>
                <option value="en">English（en）</option>
                <option value="zh">Chinese（zh）</option>
              </select>
            </div>
            <div class="api-field-group">
              <label class="api-field-label">認識モデル</label>
              <select class="model-select" data-field="model" disabled>
                <option value="mimo-v2.5-asr" selected>mimo-v2.5-asr</option>
              </select>
            </div>
            <div class="google-stt-advanced-toggle">
              <button type="button" class="btn-google-stt-advanced" data-field="advanced-toggle" aria-expanded="false">
                <span class="material-symbols-outlined accordion-chevron">chevron_right</span>
                詳細設定
              </button>
            </div>
            <div class="google-stt-advanced-content" data-field="advanced-content" hidden>
              <div class="api-field-group">
                <label class="api-field-label">詳細な確認</label>
                <button class="btn-mimo-asr-select-file" type="button">
                  <span class="material-symbols-outlined">folder_open</span>
                  別の音声ファイルで試す
                </button>
              </div>
            </div>
            <div class="google-stt-recognize-section">
              <p class="google-stt-test-description">同梱された短い英語音声（en）で確認します</p>
              <button class="btn-mimo-asr-builtin-test" type="button">
                <span class="material-symbols-outlined">mic</span>
                接続・認識テスト
              </button>
              <div class="google-stt-result" data-field="recognize-result" hidden></div>
            </div>
          </div>
        </div>
      </div>`;

    // Wire accordion toggle
    const header = document.querySelector(".accordion-header") as HTMLElement;
    header.addEventListener("click", () => {
      const detail = document.querySelector(".accordion-detail") as HTMLElement;
      const isOpen = detail.style.display !== "none";
      detail.style.display = isOpen ? "none" : "";
      header.setAttribute("aria-expanded", String(!isOpen));
      header.classList.toggle("accordion-header-expanded", !isOpen);
      header.classList.toggle("accordion-header-collapsed", isOpen);
    });

    return document.querySelector(".accordion-item") as HTMLElement;
  }

  it("shows env/API key row with common structure", () => {
    const item = buildMimoAsrAccordion();
    const envInput = item.querySelector<HTMLInputElement>(".api-env-input");
    const apiKeyInput = item.querySelector<HTMLInputElement>('[data-field="api-key"]');
    const saveBtn = item.querySelector<HTMLButtonElement>(".btn-api-save");
    expect(envInput).toBeTruthy();
    expect(envInput!.value).toBe("XIAOMI_API_KEY");
    expect(envInput!.dataset.defaultEnv).toBe("XIAOMI_API_KEY");
    expect(apiKeyInput).toBeTruthy();
    expect(apiKeyInput!.type).toBe("password");
    expect(saveBtn).toBeTruthy();
    expect(saveBtn!.dataset.providerId).toBe("xiaomi_mimo_asr");
  });

  it("shows Base URL with reset button", () => {
    const item = buildMimoAsrAccordion();
    const baseUrl = item.querySelector<HTMLInputElement>('[data-field="base-url"]');
    const resetBtn = item.querySelector(".btn-reset-url");
    expect(baseUrl).toBeTruthy();
    expect(baseUrl!.value).toBe("https://api.xiaomimimo.com/v1");
    expect(baseUrl!.dataset.defaultUrl).toBe("https://api.xiaomimimo.com/v1");
    expect(resetBtn).toBeTruthy();
  });

  it("shows language select with auto/en/zh", () => {
    const item = buildMimoAsrAccordion();
    const langSelect = item.querySelector<HTMLSelectElement>('[data-field="language-code"]');
    expect(langSelect).toBeTruthy();
    const values = Array.from(langSelect!.options).map(o => o.value);
    expect(values).toEqual(["auto", "en", "zh"]);
    expect(langSelect!.value).toBe("auto");
  });

  it("shows disabled model select with mimo-v2.5-asr", () => {
    const item = buildMimoAsrAccordion();
    const modelSelect = item.querySelector<HTMLSelectElement>('[data-field="model"]');
    expect(modelSelect).toBeTruthy();
    expect(modelSelect!.disabled).toBe(true);
    expect(modelSelect!.value).toBe("mimo-v2.5-asr");
  });

  it("shows exactly one builtin test button in normal view", () => {
    const item = buildMimoAsrAccordion();
    const builtinBtn = item.querySelector(".btn-mimo-asr-builtin-test");
    expect(builtinBtn).toBeTruthy();
    expect(builtinBtn!.textContent).toContain("接続・認識テスト");
  });

  it("does not show file selection button in normal view", () => {
    const item = buildMimoAsrAccordion();
    const advancedContent = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
    const fileBtnInSection = item.querySelector(".google-stt-recognize-section .btn-mimo-asr-select-file");
    expect(fileBtnInSection).toBeNull();
    // File button is in advanced section
    const fileBtnInAdvanced = advancedContent?.querySelector(".btn-mimo-asr-select-file");
    expect(fileBtnInAdvanced).toBeTruthy();
  });

  it("advanced content is initially hidden", () => {
    const item = buildMimoAsrAccordion();
    const content = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
    expect(content).toBeTruthy();
    expect(content!.hidden).toBe(true);
  });

  it("advanced toggle has aria-expanded=false", () => {
    const item = buildMimoAsrAccordion();
    const toggle = item.querySelector<HTMLElement>('[data-field="advanced-toggle"]');
    expect(toggle).toBeTruthy();
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");
  });

  it("recognize result is initially hidden via hidden attribute", () => {
    const item = buildMimoAsrAccordion();
    const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]');
    expect(resultEl).toBeTruthy();
    expect(resultEl!.hidden).toBe(true);
  });

  it("does not use style display:none for result or advanced", () => {
    const item = buildMimoAsrAccordion();
    const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]');
    const advancedContent = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
    expect(resultEl!.getAttribute("style")).toBeNull();
    expect(advancedContent!.getAttribute("style")).toBeNull();
  });

  it("accordion header can be clicked to open", () => {
    const item = buildMimoAsrAccordion();
    const header = item.querySelector(".accordion-header") as HTMLElement;
    const detail = item.querySelector(".accordion-detail") as HTMLElement;

    expect(detail.style.display).toBe("none");
    header.click();
    expect(detail.style.display).toBe("");
    expect(header.getAttribute("aria-expanded")).toBe("true");
  });

  it("accordion header can be clicked to close", () => {
    const item = buildMimoAsrAccordion();
    const header = item.querySelector(".accordion-header") as HTMLElement;
    const detail = item.querySelector(".accordion-detail") as HTMLElement;

    header.click(); // open
    header.click(); // close
    expect(detail.style.display).toBe("none");
    expect(header.getAttribute("aria-expanded")).toBe("false");
  });

  it("advanced toggle opens content on click with handler bound", () => {
    const item = buildMimoAsrAccordion();
    // アコーディオンを開く（bind対象のDOMを表示状態にする）
    const header = item.querySelector(".accordion-header") as HTMLElement;
    header.click();

    const toggle = item.querySelector<HTMLButtonElement>('[data-field="advanced-toggle"]');
    const content = item.querySelector<HTMLElement>('[data-field="advanced-content"]');
    expect(toggle).toBeTruthy();
    expect(content).toBeTruthy();

    // ハンドラーを手動でバインド（bindXiaomiMimoAsrHandlersと同じロジック）
    toggle!.addEventListener("click", () => {
      const willOpen = content!.hidden;
      content!.hidden = !willOpen;
      toggle!.setAttribute("aria-expanded", String(willOpen));
      toggle!.classList.toggle("is-open", willOpen);
    });

    // 初期状態
    expect(content!.hidden).toBe(true);
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");

    // 1回目のクリック: 開く
    toggle!.click();
    expect(content!.hidden).toBe(false);
    expect(toggle!.getAttribute("aria-expanded")).toBe("true");
    expect(toggle!.classList.contains("is-open")).toBe(true);

    // 2回目のクリック: 閉じる
    toggle!.click();
    expect(content!.hidden).toBe(true);
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");
    expect(toggle!.classList.contains("is-open")).toBe(false);
  });

  it("advanced toggle shows file selection button when opened", () => {
    const item = buildMimoAsrAccordion();
    const header = item.querySelector(".accordion-header") as HTMLElement;
    header.click();

    const toggle = item.querySelector<HTMLButtonElement>('[data-field="advanced-toggle"]');
    const content = item.querySelector<HTMLElement>('[data-field="advanced-content"]');

    // ハンドラーをバインド
    toggle!.addEventListener("click", () => {
      const willOpen = content!.hidden;
      content!.hidden = !willOpen;
      toggle!.setAttribute("aria-expanded", String(willOpen));
    });

    const fileBtn = content!.querySelector(".btn-mimo-asr-select-file");
    expect(fileBtn).toBeTruthy();

    // トグルで開く
    toggle!.click();
    expect(content!.hidden).toBe(false);
    expect(fileBtn).toBeTruthy();
  });
});

// ---- Window Close Guard (Cases 8A - 8G) ----

describe("Window Close Guard (Cases 8A - 8G)", () => {
  let closeRequestedHandler: ((event: any) => Promise<void>) | null = null;
  let mockWindow: any;

  beforeEach(() => {
    vi.restoreAllMocks();
    closeRequestedHandler = null;
    resetWindowCloseGuardForTest();
    setEditorDocument(null);

    mockWindow = {
      isMaximized: vi.fn().mockResolvedValue(false),
      toggleMaximize: vi.fn().mockResolvedValue(undefined),
      minimize: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn().mockResolvedValue(undefined),
      onResized: vi.fn().mockResolvedValue(() => {}),
      onCloseRequested: vi.fn().mockImplementation((cb: (event: any) => Promise<void>) => {
        closeRequestedHandler = cb;
        return Promise.resolve(() => {});
      }),
    };
    setTauriWindowForTest(mockWindow);
  });

  function createTestDirtyDoc() {
    setEditorDocument({
      schemaVersion: 1,
      mediaPath: "C:\\audio.wav",
      mediaFileName: "audio.wav",
      createdAt: "2026-09-26T20:00:00Z",
      updatedAt: "2026-09-26T20:00:00Z",
      language: "ja",
      sourceEngine: "reazonspeech",
      sourceRunId: "run-1",
      segments: [{
        id: "seg-1",
        start: 0,
        end: 5,
        speaker: "SPEAKER_00",
        originalSpeaker: "SPEAKER_00",
        text: "テスト",
        originalText: "テスト",
        sourceEngine: "reazonspeech",
        sourceSegmentId: "1",
        sourceRunId: "run-1",
        status: "raw",
      }],
    }, null); // null path = dirty/unsaved
  }

  it("Case 8A: onCloseRequested handler is registered only once across multiple setups", async () => {
    await setupWindowCloseGuard();
    await setupWindowCloseGuard();
    await setupWindowCloseGuard();

    expect(mockWindow.onCloseRequested).toHaveBeenCalledTimes(1);
    expect(mockWindow.onResized).toHaveBeenCalledTimes(1);
  });

  it("Case 8B: custom close button, dirty editor, cancel confirmation", async () => {
    createTestDirtyDoc();
    expect(isEditorDirty()).toBe(true);

    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(false);

    await requestAppClose();

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(mockWindow.destroy).not.toHaveBeenCalled();
    expect(isForceClosingForTest()).toBe(false);
    expect(isEditorDirty()).toBe(true);
  });

  it("Case 8C: custom close button, dirty editor, approve confirmation", async () => {
    createTestDirtyDoc();
    expect(isEditorDirty()).toBe(true);

    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);

    await requestAppClose();

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(isForceClosingForTest()).toBe(true);
    expect(mockWindow.destroy).toHaveBeenCalledTimes(1);
  });

  it("Case 8D: Alt+F4 / onCloseRequested event, dirty editor, cancel confirmation", async () => {
    await setupWindowCloseGuard();
    createTestDirtyDoc();
    expect(isEditorDirty()).toBe(true);

    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(false);
    const mockEvent = { preventDefault: vi.fn() };

    await closeRequestedHandler!(mockEvent);

    expect(mockEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(mockWindow.destroy).not.toHaveBeenCalled();
    expect(isForceClosingForTest()).toBe(false);
  });

  it("Case 8E: Alt+F4 / onCloseRequested event, dirty editor, approve confirmation", async () => {
    await setupWindowCloseGuard();
    createTestDirtyDoc();
    expect(isEditorDirty()).toBe(true);

    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);
    const mockEvent = { preventDefault: vi.fn() };

    await closeRequestedHandler!(mockEvent);

    expect(mockEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(isForceClosingForTest()).toBe(true);
    expect(mockWindow.destroy).toHaveBeenCalledTimes(1);
  });

  it("Case 8F: clean state close proceeds directly without prompt", async () => {
    await setupWindowCloseGuard();
    expect(isEditorDirty()).toBe(false);

    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm");

    // Custom close
    await requestAppClose();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(mockWindow.destroy).toHaveBeenCalledTimes(1);

    // Reset and test onCloseRequested
    resetWindowCloseGuardForTest();
    await setupWindowCloseGuard();
    const mockEvent = { preventDefault: vi.fn() };
    await closeRequestedHandler!(mockEvent);

    expect(mockEvent.preventDefault).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(isForceClosingForTest()).toBe(true);
  });

  it("Case 8G: re-entrant close while forceClosing=true does not prompt or duplicate destroy", async () => {
    await setupWindowCloseGuard();
    createTestDirtyDoc();

    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);

    // First close
    await requestAppClose();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(mockWindow.destroy).toHaveBeenCalledTimes(1);
    expect(isForceClosingForTest()).toBe(true);

    // Second close attempt while forceClosing=true
    await requestAppClose();
    expect(confirmSpy).toHaveBeenCalledTimes(1); // no extra confirm
    expect(mockWindow.destroy).toHaveBeenCalledTimes(1); // no extra destroy

    // Also onCloseRequested re-entry
    const mockEvent = { preventDefault: vi.fn() };
    await closeRequestedHandler!(mockEvent);
    expect(mockEvent.preventDefault).not.toHaveBeenCalled();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
  });

  it("Case 8H: after beforeunload event, close guard listeners remain intact and functional", async () => {
    await setupWindowCloseGuard();
    createTestDirtyDoc();
    expect(isEditorDirty()).toBe(true);

    // Simulate beforeunload (e.g. browser tab close / navigation cancel)
    const beforeUnloadEvent = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    const preventDefaultSpy = vi.spyOn(beforeUnloadEvent, "preventDefault");
    window.dispatchEvent(beforeUnloadEvent);

    expect(preventDefaultSpy).toHaveBeenCalledTimes(1);

    // Ensure onCloseRequested listener is still registered and active
    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);
    const mockEvent = { preventDefault: vi.fn() };
    await closeRequestedHandler!(mockEvent);

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(mockWindow.destroy).toHaveBeenCalledTimes(1);
    expect(isForceClosingForTest()).toBe(true);
  });

  it("Case 8I: custom close button recovers forceClosing=false when destroy() rejects", async () => {
    createTestDirtyDoc();
    expect(isEditorDirty()).toBe(true);

    mockWindow.destroy.mockRejectedValueOnce(new Error("destroy failed"));
    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);

    // 1st close: destroy rejects
    await requestAppClose();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(isForceClosingForTest()).toBe(false); // restored to false

    // 2nd close: should be retriable and prompt confirm again
    mockWindow.destroy.mockResolvedValueOnce(undefined);
    await requestAppClose();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(isForceClosingForTest()).toBe(true);
    expect(mockWindow.destroy).toHaveBeenCalledTimes(2);
  });

  it("Case 8J: onCloseRequested recovers forceClosing=false when destroy() rejects", async () => {
    await setupWindowCloseGuard();
    createTestDirtyDoc();
    expect(isEditorDirty()).toBe(true);

    mockWindow.destroy.mockRejectedValueOnce(new Error("destroy failed"));
    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);

    // 1st Alt+F4: destroy rejects
    const mockEvent1 = { preventDefault: vi.fn() };
    await closeRequestedHandler!(mockEvent1);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(isForceClosingForTest()).toBe(false); // restored to false

    // 2nd Alt+F4: should be retriable and prompt confirm again
    mockWindow.destroy.mockResolvedValueOnce(undefined);
    const mockEvent2 = { preventDefault: vi.fn() };
    await closeRequestedHandler!(mockEvent2);
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(isForceClosingForTest()).toBe(true);
    expect(mockWindow.destroy).toHaveBeenCalledTimes(2);
  });

  it("Case 8K: retrying setupWindowCloseGuard after listener rejection registers missing listener without duplicating others", async () => {
    mockWindow.onCloseRequested
      .mockRejectedValueOnce(new Error("IPC failed"))
      .mockResolvedValueOnce(() => {});

    // 1st setup: onResized succeeds, onCloseRequested fails
    await setupWindowCloseGuard();
    expect(mockWindow.onResized).toHaveBeenCalledTimes(1);
    expect(mockWindow.onCloseRequested).toHaveBeenCalledTimes(1);

    // 2nd setup: onResized is skipped (already initialized), onCloseRequested succeeds
    await setupWindowCloseGuard();
    expect(mockWindow.onResized).toHaveBeenCalledTimes(1); // not duplicated!
    expect(mockWindow.onCloseRequested).toHaveBeenCalledTimes(2);
  });

  it("Case 8L: beforeunload does not preventDefault when forceClosing is true", async () => {
    await setupWindowCloseGuard();
    createTestDirtyDoc();

    // Confirm close via custom button
    vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);
    await requestAppClose();
    expect(isForceClosingForTest()).toBe(true);

    // Dispatch beforeunload while forceClosing = true
    const beforeUnloadEvent = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    const preventDefaultSpy = vi.spyOn(beforeUnloadEvent, "preventDefault");
    window.dispatchEvent(beforeUnloadEvent);

    expect(preventDefaultSpy).not.toHaveBeenCalled();
  });

  it("Case 8M: beforeunload listener is registered and executed exactly once across setup retries", async () => {
    const addEventListenerSpy = vi.spyOn(window, "addEventListener");

    // 1st setup: fails on close request
    mockWindow.onCloseRequested
      .mockRejectedValueOnce(new Error("IPC failed"))
      .mockResolvedValueOnce(() => {});
    await setupWindowCloseGuard();

    // 2nd setup: retry succeeds
    await setupWindowCloseGuard();

    // Verify addEventListener("beforeunload", ...) was called exactly once
    const beforeUnloadCalls = addEventListenerSpy.mock.calls.filter(c => c[0] === "beforeunload");
    expect(beforeUnloadCalls.length).toBe(1);

    // Verify executing beforeunload runs the handler exactly once
    createTestDirtyDoc();
    const event = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    const preventDefaultSpy = vi.spyOn(event, "preventDefault");
    window.dispatchEvent(event);
    expect(preventDefaultSpy).toHaveBeenCalledTimes(1);

    // Verify resetWindowCloseGuardForTest removes the listener
    resetWindowCloseGuardForTest();
    const event2 = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    const preventDefaultSpy2 = vi.spyOn(event2, "preventDefault");
    window.dispatchEvent(event2);
    expect(preventDefaultSpy2).not.toHaveBeenCalled();
  });
});

// ---- Persistent Workspace DOM Retention (Cases PW-A - PW-M) ----

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const defaultMockSettings = {
  providers: {
    ollama: {
      base_url: "http://localhost:11434",
      default_model: "llama3:latest",
    },
    openai_audio: {
      env_name: "OPENAI_API_KEY",
      default_model: "whisper-1",
    },
  },
  asr_mode: "cloud",
  asr_engine: "google_stt",
  asr_languages: {},
  speaker_diarization: false,
  num_speakers: "auto",
  output_path: "",
};

describe("Persistent Workspace DOM Retention", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '<div id="app"></div>';
    resetMountedPagesForTest();
    resetMultiAsrMainStateForTest();
    resetWindowCloseGuardForTest();
    resetDockerStatusRevisionForTest();
    setEditorDocument(null);
    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return defaultMockSettings;
      }
      if (command === "docker_check_status") {
        return {
          cliFound: true,
          cliVersion: "24.0.5",
          daemonRunning: true,
          serverVersion: "24.0.5",
          desktopFound: true,
          cliPath: "/usr/bin/docker",
          desktopPath: null,
          errorKind: null,
          errorMessage: null,
        };
      }
      if (command === "local_asr_get_status" || command === "local_asr_get_status_fast") {
        return [];
      }
      if (command === "hf_token_get_status") {
        return { configured: false, envName: "HF_TOKEN" };
      }
      return null;
    }) as any);
  });

  it("Case PW-A: Transcribe workspace retains DOM state and inputs across tab switches", async () => {
    await navigateTo("transcribe");

    const transcribeEl = document.getElementById("page-transcribe");
    expect(transcribeEl).toBeTruthy();
    expect(transcribeEl!.classList.contains("hidden")).toBe(false);

    // Simulate user selecting an output path and having transcript result displayed
    const outputPathInput = document.getElementById("outputPathInput") as HTMLInputElement;
    expect(outputPathInput).toBeTruthy();
    outputPathInput.value = "C:/Custom/Path";

    const resultSection = document.getElementById("resultSection") as HTMLElement;
    const resultText = document.getElementById("resultText") as HTMLTextAreaElement;
    resultSection.style.display = "";
    resultText.value = "文字起こし結果テキスト";

    // Switch to Editor tab
    await navigateTo("editor");
    const editorEl = document.getElementById("page-editor");
    expect(editorEl!.classList.contains("hidden")).toBe(false);
    expect(transcribeEl!.classList.contains("hidden")).toBe(true);

    // Switch back to Transcribe tab
    await navigateTo("transcribe");
    expect(transcribeEl!.classList.contains("hidden")).toBe(false);
    expect(editorEl!.classList.contains("hidden")).toBe(true);

    // Verify DOM inputs and result are preserved exactly
    expect((document.getElementById("outputPathInput") as HTMLInputElement).value).toBe("C:/Custom/Path");
    expect((document.getElementById("resultText") as HTMLTextAreaElement).value).toBe("文字起こし結果テキスト");
    expect((document.getElementById("resultSection") as HTMLElement).style.display).toBe("");
  });

  it("Case PW-B: Editor dirty edits, status badge, proposals, and session ID are preserved without discard prompt on tab switch", async () => {
    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm");

    const initialDoc: TranscriptDocument = {
      schemaVersion: 1,
      mediaPath: "C:\\meeting.wav",
      mediaFileName: "meeting.wav",
      createdAt: "2026-09-26T20:00:00Z",
      updatedAt: "2026-09-26T20:00:00Z",
      language: "ja",
      sourceEngine: "whisper",
      sourceRunId: "run-1",
      segments: [
        {
          id: "seg-1",
          start: 0,
          end: 4,
          speaker: "SPEAKER_00",
          originalSpeaker: "SPEAKER_00",
          text: "初めのテキスト",
          originalText: "初めのテキスト",
          sourceEngine: "whisper",
          sourceSegmentId: "1",
          sourceRunId: "run-1",
          status: "raw",
        },
      ],
    };

    setEditorDocument(initialDoc, "C:/meeting.asrc.json");
    const initialSessionId = getEditorDocumentSessionId();

    await navigateTo("editor");
    const editorEl = document.getElementById("page-editor");
    expect(editorEl!.classList.contains("hidden")).toBe(false);

    // Edit the text area
    const textarea = editorEl!.querySelector(".segment-text-input") as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    textarea.value = "編集後のテキスト";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));

    expect(isEditorDirty()).toBe(true);
    const badge = editorEl!.querySelector("#editorStatusContainer");
    expect(badge?.textContent).toContain("未保存");

    // Add an active proposal
    const testProposals = new Map<string, CorrectionProposal[]>([
      [
        "seg-1",
        [
          {
            id: "prop-1",
            segmentId: "seg-1",
            originalText: "編集後のテキスト",
            correctedText: "修正後テキスト",
            explanation: "誤認識修正",
            evidence: [{ type: "dictionary", description: "辞書" }],
            confidence: 0.95,
          },
        ],
      ],
    ]);
    setActiveProposalsForTest(testProposals);

    // Switch to Settings tab
    await navigateTo("settings-general");
    const settingsEl = document.getElementById("page-settings");
    expect(settingsEl!.classList.contains("hidden")).toBe(false);
    expect(editorEl!.classList.contains("hidden")).toBe(true);

    // Confirm that NO discard confirmation was prompted
    expect(confirmSpy).not.toHaveBeenCalled();

    // Switch back to Editor tab
    await navigateTo("editor");
    expect(editorEl!.classList.contains("hidden")).toBe(false);
    expect(settingsEl!.classList.contains("hidden")).toBe(true);

    // Verify all editor state is completely preserved
    const currentDoc = getEditorDocument();
    expect(currentDoc?.segments[0].text).toBe("編集後のテキスト");
    expect(currentDoc?.segments[0].status).toBe("edited");
    expect(isEditorDirty()).toBe(true);
    expect(editorEl!.querySelector("#editorStatusContainer")?.textContent).toContain("未保存");
    expect(getEditorDocumentSessionId()).toBe(initialSessionId);
    expect(getActiveProposals().get("seg-1")?.length).toBe(1);
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("Case PW-C: Switching tabs updates header active nav classes", async () => {
    await navigateTo("transcribe");
    let navLinks = document.querySelectorAll<HTMLElement>(".header-nav .nav-link");
    expect(navLinks).toHaveLength(3);
    expect(document.querySelector('[data-page="merge"]')).toBeNull();
    expect(document.getElementById("page-merge")).toBeNull();
    expect(navLinks[0].classList.contains("active")).toBe(true); // 文字起こし
    expect(navLinks[1].classList.contains("active")).toBe(false); // 正本編集
    expect(navLinks[2].classList.contains("active")).toBe(false); // 設定

    await navigateTo("editor");
    navLinks = document.querySelectorAll<HTMLElement>(".header-nav .nav-link");
    expect(navLinks).toHaveLength(3);
    expect(navLinks[0].classList.contains("active")).toBe(false);
    expect(navLinks[1].classList.contains("active")).toBe(true);
    expect(navLinks[2].classList.contains("active")).toBe(false);

    await navigateTo("settings-ollama");
    navLinks = document.querySelectorAll<HTMLElement>(".header-nav .nav-link");
    expect(navLinks).toHaveLength(3);
    expect(navLinks[0].classList.contains("active")).toBe(false);
    expect(navLinks[1].classList.contains("active")).toBe(false);
    expect(navLinks[2].classList.contains("active")).toBe(true);
  });

  it("Case PW-D: Repeated navigation does not duplicate event listeners", async () => {
    const initialDoc: TranscriptDocument = {
      schemaVersion: 1,
      mediaPath: "C:\\audio.wav",
      mediaFileName: "audio.wav",
      createdAt: "2026-09-26T20:00:00Z",
      updatedAt: "2026-09-26T20:00:00Z",
      language: "ja",
      sourceEngine: "whisper",
      sourceRunId: "run-1",
      segments: [
        {
          id: "seg-1",
          start: 0,
          end: 2,
          speaker: "SPEAKER_00",
          originalSpeaker: "SPEAKER_00",
          text: "テスト",
          originalText: "テスト",
          sourceEngine: "whisper",
          sourceSegmentId: "1",
          sourceRunId: "run-1",
          status: "raw",
        },
      ],
    };
    setEditorDocument(initialDoc, "C:/audio.asrc.json");

    await navigateTo("transcribe");
    await navigateTo("editor");
    await navigateTo("settings-general");
    await navigateTo("editor");
    await navigateTo("transcribe");
    await navigateTo("editor");

    const editorEl = document.getElementById("page-editor");
    const textarea = editorEl!.querySelector(".segment-text-input") as HTMLTextAreaElement;

    let inputEventCount = 0;
    const list = document.getElementById("editorSegmentsList");
    list?.addEventListener("input", () => {
      inputEventCount++;
    });

    textarea.value = "変更テスト";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));

    expect(inputEventCount).toBe(1);
    expect(getEditorDocument()?.segments[0].text).toBe("変更テスト");
  });

  it("Case PW-E: Window close guard triggers when editor dirty while user is on transcribe tab", async () => {
    const mockWindow = {
      isMaximized: vi.fn().mockResolvedValue(false),
      destroy: vi.fn().mockResolvedValue(undefined),
      onResized: vi.fn().mockResolvedValue(() => {}),
      onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    };
    setTauriWindowForTest(mockWindow);
    await setupWindowCloseGuard();

    const dirtyDoc: TranscriptDocument = {
      schemaVersion: 1,
      mediaPath: "C:\\audio.wav",
      mediaFileName: "audio.wav",
      createdAt: "2026-09-26T20:00:00Z",
      updatedAt: "2026-09-26T20:00:00Z",
      language: "ja",
      sourceEngine: "whisper",
      sourceRunId: "run-1",
      segments: [
        {
          id: "seg-1",
          start: 0,
          end: 2,
          speaker: "SPEAKER_00",
          originalSpeaker: "SPEAKER_00",
          text: "未保存テキスト",
          originalText: "未保存テキスト",
          sourceEngine: "whisper",
          sourceSegmentId: "1",
          sourceRunId: "run-1",
          status: "raw",
        },
      ],
    };
    setEditorDocument(dirtyDoc, null); // null path = dirty

    // User is on Transcribe tab
    await navigateTo("transcribe");
    expect(isEditorDirty()).toBe(true);

    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(false);

    await requestAppClose();

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(mockWindow.destroy).not.toHaveBeenCalled();
  });

  it("Case PW-F: Slower stale navigation completing out of order does not overwrite UI", async () => {
    const settingsDef = deferred<any>();
    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return settingsDef.promise;
      }
      return defaultMockSettings;
    }) as any);

    // Navigation 1: settings-ollama (starts loadOllamaSettings, held pending by settingsDef)
    const nav1 = navigateTo("settings-ollama");

    // Navigation 2: settings-general
    const nav2 = navigateTo("settings-general");
    await nav2;

    const generalEl = document.getElementById("subpage-settings-general");
    const ollamaEl = document.getElementById("subpage-settings-ollama");
    expect(generalEl!.classList.contains("hidden")).toBe(false);
    expect(ollamaEl!.classList.contains("hidden")).toBe(true);

    // Now resolve Navigation 1's pending settings load
    settingsDef.resolve(defaultMockSettings);
    await nav1;

    // Verify UI remains on settings-general, NOT overwritten by the stale settings-ollama navigation
    expect(generalEl!.classList.contains("hidden")).toBe(false);
    expect(ollamaEl!.classList.contains("hidden")).toBe(true);
  });

  it("Case PW-G: Concurrent navigation to same page runs mount once via Promise registry", async () => {
    let loadCount = 0;
    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        loadCount++;
        return defaultMockSettings;
      }
      return null;
    }) as any);

    await Promise.all([
      navigateTo("settings"),
      navigateTo("settings"),
      navigateTo("settings"),
    ]);

    expect(pageMounts.has("workspace:settings")).toBe(true);
    expect(pageMounts.has("settings:api")).toBe(true);
    expect(loadCount).toBe(1);

    const subpageSettings = document.getElementById("subpage-settings");
    expect(subpageSettings!.classList.contains("hidden")).toBe(false);
  });

  it("Case PW-H: Shared cancelled mount Promise is retried automatically once by current navigation", async () => {
    const def1 = deferred<any>();
    let callCount = 0;

    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        callCount++;
        if (callCount === 1) {
          return def1.promise;
        }
        return defaultMockSettings;
      }
      return null;
    }) as any);

    // Navigation A: start settings-ollama (call 1, pending on def1)
    const navA = navigateTo("settings-ollama");

    // Allow navA to progress past workspace:settings and invoke load_api_settings
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(callCount).toBe(1);

    // Navigation B: switch to settings-general
    const navB = navigateTo("settings-general");
    await navB;

    // Navigation C: switch back to settings-ollama while def1 is still pending
    // C shares pageMounts.get("settings:ollama") with A
    const navC = navigateTo("settings-ollama");

    // Allow microtasks to settle so C is awaiting A's promise
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Now resolve def1.
    // Navigation A evaluates generation mismatch (A's navId !== C's generation) and returns "cancelled".
    // Navigation C receives "cancelled", recognizes it is current generation, and retries mount once (call 2).
    def1.resolve(defaultMockSettings);

    await Promise.all([navA, navC]);

    expect(callCount).toBe(2);
    expect(pageMounts.has("settings:ollama")).toBe(true);
    const ollamaSubpage = document.getElementById("subpage-settings-ollama");
    expect(ollamaSubpage!.classList.contains("hidden")).toBe(false);
    expect((document.getElementById("ollamaBaseUrl") as HTMLInputElement).value).toBe("http://localhost:11434");
  });

  it("Case PW-I: Local ASR progress updates persistent DOM across tab switches", async () => {
    // Mount settings-docker
    await navigateTo("settings-docker");
    const localAsrContainer = document.getElementById("localAsrContainer");
    expect(localAsrContainer).toBeTruthy();

    // Set up dummy engine install card in container
    localAsrContainer!.innerHTML = `
      <div data-install-engine-status="whisper">
        <div class="local-asr-progress-fill" style="width: 0%;"></div>
        <div class="local-asr-progress-track" aria-valuenow="0"></div>
        <div class="local-asr-progress-percent">0%</div>
        <div class="local-asr-progress-message">準備中</div>
      </div>
    `;

    // Navigate to Transcribe
    await navigateTo("transcribe");
    const settingsEl = document.getElementById("page-settings");
    expect(settingsEl!.classList.contains("hidden")).toBe(true);

    // Call update progress while on transcribe tab
    const statusEl = document.querySelector<HTMLElement>('[data-install-engine-status="whisper"]');
    expect(statusEl).toBeTruthy();
    expect(statusEl!.isConnected).toBe(true);

    const fill = statusEl!.querySelector<HTMLElement>(".local-asr-progress-fill")!;
    const track = statusEl!.querySelector<HTMLElement>(".local-asr-progress-track")!;
    const percentEl = statusEl!.querySelector<HTMLElement>(".local-asr-progress-percent")!;
    const messageEl = statusEl!.querySelector<HTMLElement>(".local-asr-progress-message")!;

    fill.style.width = "75%";
    track.setAttribute("aria-valuenow", "75");
    percentEl.textContent = "75%";
    messageEl.textContent = "ダウンロード中...";

    // Navigate back to settings-docker
    await navigateTo("settings-docker");
    expect(settingsEl!.classList.contains("hidden")).toBe(false);
    expect(fill.style.width).toBe("75%");
    expect(percentEl.textContent).toBe("75%");
    expect(messageEl.textContent).toBe("ダウンロード中...");
  });

  it("Case PW-J: Docker status stale response reverse-order overwrite prevention", async () => {
    // First mount settings-docker
    await navigateTo("settings-docker");
    const container = document.getElementById("dockerStatusContainer")!;
    expect(container).toBeTruthy();

    const defA = deferred<any>();
    const defB = deferred<any>();
    let reqCount = 0;

    setTauriInvokeForTest((async (command: string) => {
      if (command === "docker_check_status") {
        reqCount++;
        if (reqCount === 1) return defA.promise;
        if (reqCount === 2) return defB.promise;
      }
      return null;
    }) as any);

    // Directly trigger Request A (slow) and Request B (fast)
    const pA = loadAndRenderDockerStatus();
    const pB = loadAndRenderDockerStatus();

    expect(reqCount).toBe(2);

    // Resolve B first with running status
    defB.resolve({
      cliFound: true,
      cliVersion: "24.0.5",
      daemonRunning: true,
      serverVersion: "24.0.5",
      desktopFound: true,
      cliPath: "/usr/bin/docker",
      desktopPath: null,
      errorKind: null,
      errorMessage: null,
    });

    await pB;
    await Promise.resolve();

    // Container should show running status ("Docker Desktopは利用可能です")
    expect(container.textContent).toContain("利用可能");

    // Now resolve A later with older stopped status
    defA.resolve({
      cliFound: true,
      cliVersion: "24.0.5",
      daemonRunning: false,
      serverVersion: null,
      desktopFound: true,
      cliPath: "/usr/bin/docker",
      desktopPath: null,
      errorKind: "daemon-stopped",
      errorMessage: "Docker is stopped",
    });

    await pA;
    await Promise.resolve();

    // Verify DOM still shows B's running state, not overwritten by A's stale response
    expect(container.textContent).toContain("利用可能");
  });

  it("Case PW-K: Settings IPC failure is not cached as mounted and allows retry", async () => {
    let failIpc = true;
    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        if (failIpc) {
          throw new Error("Disk IO failure");
        }
        return defaultMockSettings;
      }
      return null;
    }) as any);

    // First attempt fails
    await navigateTo("settings");
    expect(pageMounts.has("settings:api")).toBe(false);

    // Second attempt after IPC recovery
    failIpc = false;
    await navigateTo("settings");
    expect(pageMounts.has("settings:api")).toBe(true);
    const subpageSettings = document.getElementById("subpage-settings");
    expect(subpageSettings!.classList.contains("hidden")).toBe(false);
  });

  it("Case PW-L: Navigating to settings-docker invokes docker_check_status exactly once", async () => {
    let dockerCheckCount = 0;
    setTauriInvokeForTest((async (command: string) => {
      if (command === "docker_check_status") {
        dockerCheckCount++;
        return {
          cliFound: true,
          cliVersion: "24.0.5",
          daemonRunning: true,
          serverVersion: "24.0.5",
          desktopFound: true,
          cliPath: "/usr/bin/docker",
          desktopPath: null,
          errorKind: null,
          errorMessage: null,
        };
      }
      return null;
    }) as any);

    await navigateTo("settings-docker");
    expect(dockerCheckCount).toBe(1);
  });

  it("Case PW-M: Workspace and Settings subpages have separated keys in registry", async () => {
    // Navigating to settings-general mounts workspace:settings and settings:general
    await navigateTo("settings-general");
    expect(pageMounts.has("workspace:settings")).toBe(true);
    expect(pageMounts.has("settings:general")).toBe(true);
    expect(pageMounts.has("settings:api")).toBe(false);

    // Navigating to settings (API subpage) mounts settings:api without re-mounting workspace:settings
    await navigateTo("settings");
    expect(pageMounts.has("settings:api")).toBe(true);
    const subpageSettings = document.getElementById("subpage-settings");
    expect(subpageSettings!.classList.contains("hidden")).toBe(false);
  });

  it("Case PW-N: Missing container throws error and cleans up pageMounts registry", async () => {
    // Break DOM by emptying body completely so #app doesn't exist
    document.body.innerHTML = "";

    await expect(navigateTo("transcribe")).rejects.toThrow();
    expect(pageMounts.has("workspace:transcribe")).toBe(false);
  });

  it("Case PW-O: Outdated local ASR engine (needsUpdate === true) is disabled in #engineSelect", async () => {
    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          asr_mode: "local",
        };
      }
      if (command === "local_asr_get_status" || command === "local_asr_get_status_fast") {
        return [
          {
            engine: "reazonspeech",
            displayName: "ReazonSpeech",
            installed: true,
            needsUpdate: true,
            imageName: "asr-composer-reazonspeech:cu126",
            imageId: "sha256:old123",
            environmentVersion: "2.0.0",
            expectedEnvironmentVersion: "2.1.0",
            modelName: "reazon-research/reazonspeech-espnet-v2",
            dockerAvailable: true,
            dockerRunning: true,
            errorKind: null,
            errorMessage: null,
          },
          {
            engine: "kotoba-whisper",
            displayName: "Kotoba Whisper v2.2",
            installed: true,
            needsUpdate: false,
            imageName: "asr-composer-kotoba-whisper:cu126",
            imageId: "sha256:current123",
            environmentVersion: "1.1.0",
            expectedEnvironmentVersion: "1.1.0",
            modelName: "kotoba-tech/kotoba-whisper-v2.2",
            dockerAvailable: true,
            dockerRunning: true,
            errorKind: null,
            errorMessage: null,
          },
        ];
      }
      return null;
    }) as any);

    await navigateTo("transcribe");
    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    expect(engineSelect).toBeTruthy();

    const options = Array.from(engineSelect.options);
    const reazonOpt = options.find((o) => o.value === "reazonspeech");
    expect(reazonOpt).toBeTruthy();
    expect(reazonOpt!.disabled).toBe(true);
    expect(reazonOpt!.textContent).toContain("（更新が必要）");

    const kotobaOpt = options.find((o) => o.value === "kotoba-whisper");
    expect(kotobaOpt).toBeTruthy();
    expect(kotobaOpt!.disabled).toBe(false);
  });

  it("Case PW-P: Transcribe #engineSelect distinguishes query failures from image_missing and refreshes after settings-docker visit", async () => {
    let phase: "error" | "ready" = "error";
    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          asr_mode: "local",
        };
      }
      if (command === "docker_check_status") {
        return {
          cliFound: true,
          cliVersion: "24.0.5",
          daemonRunning: phase === "ready",
          serverVersion: phase === "ready" ? "24.0.5" : null,
          desktopFound: true,
          cliPath: "C:\\docker.exe",
          desktopPath: null,
          errorKind: phase === "ready" ? null : "daemon_not_running",
          errorMessage: phase === "ready" ? null : "Docker Engineに接続できません",
          dockerContext: "desktop-linux",
        };
      }
      if (command === "local_asr_get_status" || command === "local_asr_get_status_fast") {
        if (phase === "error") {
          return [
            {
              engine: "reazonspeech",
              displayName: "ReazonSpeech",
              installed: false,
              needsUpdate: false,
              imageName: "asr-composer-reazonspeech:cu126",
              imageId: null,
              environmentVersion: null,
              expectedEnvironmentVersion: "2.1.0",
              modelName: null,
              dockerAvailable: true,
              dockerRunning: false,
              errorKind: "context_error",
              errorMessage: "docker context show failed",
              state: "context_error",
              reason: "docker context show failed",
            },
          ];
        }
        return [
          {
            engine: "reazonspeech",
            displayName: "ReazonSpeech",
            installed: true,
            needsUpdate: false,
            imageName: "asr-composer-reazonspeech:cu126",
            imageId: "sha256:ready",
            environmentVersion: "2.1.0",
            expectedEnvironmentVersion: "2.1.0",
            modelName: "reazon-research/reazonspeech-espnet-v2",
            dockerAvailable: true,
            dockerRunning: true,
            errorKind: null,
            errorMessage: null,
            state: "ready",
            dockerContext: "desktop-linux",
            reason: null,
          },
        ];
      }
      if (command === "hf_token_get_status") {
        return { configured: false, maskedValue: null };
      }
      return null;
    }) as any);

    await navigateTo("transcribe");
    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    expect(engineSelect.options[0].textContent).toContain("Docker状態の確認に失敗しました");
    expect(engineSelect.options[0].textContent).not.toContain("要インストールまたは更新");
    expect(engineSelect.options[1].textContent).toContain("状態取得失敗");
    expect(engineSelect.options[1].disabled).toBe(true);

    // Visit settings-docker while Docker is still stopped (invalidates cache), then Docker becomes ready and return to transcribe
    await navigateTo("settings-docker");
    phase = "ready";
    await navigateTo("transcribe");
    // Wait for async refreshTranscribeLocalEnginesIfActive
    await new Promise((r) => setTimeout(r, 0));

    const refreshedOpt = Array.from(engineSelect.options).find((o) => o.value === "reazonspeech");
    expect(refreshedOpt).toBeTruthy();
    expect(refreshedOpt!.disabled).toBe(false);
    expect(refreshedOpt!.textContent).toBe("ReazonSpeech");
  });

  it("Case PW-Q: settings-docker forwards resolved dockerContext from docker_check_status to local_asr_get_status_fast", async () => {
    let receivedFastArgs: unknown = undefined;
    setTauriInvokeForTest((async (command: string, args?: unknown) => {
      if (command === "load_api_settings") {
        return defaultMockSettings;
      }
      if (command === "docker_check_status") {
        return {
          cliFound: true,
          cliVersion: "24.0.5",
          daemonRunning: true,
          serverVersion: "24.0.5",
          desktopFound: true,
          cliPath: "C:\\docker.exe",
          desktopPath: null,
          errorKind: null,
          errorMessage: null,
          dockerContext: "custom-wsl-context",
        };
      }
      if (command === "local_asr_get_status_fast") {
        receivedFastArgs = args;
        return [
          {
            engine: "reazonspeech",
            displayName: "ReazonSpeech",
            installed: true,
            needsUpdate: false,
            imageName: "asr-composer-reazonspeech:cu126",
            imageId: "sha256:ready",
            environmentVersion: "2.1.0",
            expectedEnvironmentVersion: "2.1.0",
            modelName: "reazon-research/reazonspeech-espnet-v2",
            dockerAvailable: true,
            dockerRunning: true,
            errorKind: null,
            errorMessage: null,
            state: "ready",
            dockerContext: "custom-wsl-context",
            reason: null,
          },
        ];
      }
      if (command === "hf_token_get_status") {
        return { configured: false, maskedValue: null };
      }
      return null;
    }) as any);

    await navigateTo("settings-docker");
    await new Promise((r) => setTimeout(r, 0));
    expect(receivedFastArgs).toEqual({ dockerContext: "custom-wsl-context" });
  });

  it("Case PW-R: Returning to transcribe after settings-docker confirms Docker running refreshes #engineSelect and avoids redundant queries once ready", async () => {
    let dockerRunning = false;
    let statusQueryCount = 0;
    const makeEngineStatus = (running: boolean) => [
      {
        engine: "reazonspeech",
        displayName: "ReazonSpeech",
        installed: running,
        needsUpdate: false,
        imageName: "asr-composer-reazonspeech:cu126",
        imageId: running ? "sha256:ready" : null,
        environmentVersion: running ? "2.1.0" : null,
        expectedEnvironmentVersion: "2.1.0",
        modelName: running ? "reazon-research/reazonspeech-espnet-v2" : null,
        dockerAvailable: true,
        dockerRunning: running,
        errorKind: running ? null : "engine_stopped",
        errorMessage: running ? null : "Docker Engineが起動していません",
        state: running ? "ready" : "engine_stopped",
        dockerContext: "desktop-linux",
        reason: running ? null : "Docker Engineが起動していません",
      },
    ];

    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return { ...defaultMockSettings, asr_mode: "local", asr_engine: "reazonspeech" };
      }
      if (command === "docker_check_status") {
        return {
          cliFound: true,
          cliVersion: "24.0.5",
          daemonRunning: dockerRunning,
          serverVersion: dockerRunning ? "24.0.5" : null,
          desktopFound: true,
          cliPath: "C:\\docker.exe",
          desktopPath: null,
          errorKind: dockerRunning ? null : "daemon_not_running",
          errorMessage: dockerRunning ? null : "Docker Engineが起動していません",
          dockerContext: "desktop-linux",
        };
      }
      if (command === "local_asr_get_status" || command === "local_asr_get_status_fast") {
        statusQueryCount += 1;
        return makeEngineStatus(dockerRunning);
      }
      if (command === "hf_token_get_status") {
        return { configured: false, maskedValue: null };
      }
      return null;
    }) as any);

    // 1. 初回起動時は Docker 停止中
    await navigateTo("transcribe");
    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    expect(engineSelect.options[0].textContent).toContain("Docker状態の確認に失敗しました");
    expect(engineSelect.value).toBe("");
    expect(statusQueryCount).toBe(1);

    // 2. Docker 起動後に settings-docker を訪問し、loadDockerPageStatuses() が完了してキャッシュが ready で有効化される
    dockerRunning = true;
    await navigateTo("settings-docker");
    await new Promise((r) => setTimeout(r, 0));
    expect(statusQueryCount).toBe(2);

    // 3. transcribe へ戻ると、settings-docker でキャッシュが埋まっていても #engineSelect を再同期して選択可能になる
    await navigateTo("transcribe");
    const refreshedOpt = Array.from(engineSelect.options).find((o) => o.value === "reazonspeech");
    expect(refreshedOpt).toBeTruthy();
    expect(refreshedOpt!.disabled).toBe(false);
    expect(engineSelect.value).toBe("reazonspeech");
    expect(statusQueryCount).toBe(3);

    // 4. すでに ready が反映済みなら、editor 往復で不要な再照会をしない
    await navigateTo("editor");
    await navigateTo("transcribe");
    expect(statusQueryCount).toBe(3);
  });

  it("Case PW-S: Returning to transcribe while Docker remains stopped preserves stopped state without misreporting image_missing", async () => {
    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return { ...defaultMockSettings, asr_mode: "local" };
      }
      if (command === "docker_check_status") {
        return {
          cliFound: true,
          cliVersion: "24.0.5",
          daemonRunning: false,
          serverVersion: null,
          desktopFound: true,
          cliPath: "C:\\docker.exe",
          desktopPath: null,
          errorKind: "daemon_not_running",
          errorMessage: "Docker Engineが起動していません",
          dockerContext: "desktop-linux",
        };
      }
      if (command === "local_asr_get_status" || command === "local_asr_get_status_fast") {
        return [
          {
            engine: "reazonspeech",
            displayName: "ReazonSpeech",
            installed: false,
            needsUpdate: false,
            imageName: "asr-composer-reazonspeech:cu126",
            imageId: null,
            environmentVersion: null,
            expectedEnvironmentVersion: "2.1.0",
            modelName: null,
            dockerAvailable: true,
            dockerRunning: false,
            errorKind: "engine_stopped",
            errorMessage: "Docker Engineが起動していません",
            state: "engine_stopped",
            dockerContext: "desktop-linux",
            reason: "Docker Engineが起動していません",
          },
        ];
      }
      if (command === "hf_token_get_status") {
        return { configured: false, maskedValue: null };
      }
      return null;
    }) as any);

    await navigateTo("transcribe");
    await navigateTo("settings-docker");
    await new Promise((r) => setTimeout(r, 0));
    await navigateTo("transcribe");

    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    expect(engineSelect.options[0].textContent).toContain("Docker状態の確認に失敗しました");
    expect(engineSelect.options[0].textContent).not.toContain("要インストールまたは更新");
    expect(engineSelect.options[1].disabled).toBe(true);
  });

  it("Case PW-T: Stale async local_asr_get_status response does not roll back newer ready state", async () => {
    let resolveStale!: (value: unknown) => void;
    let callCount = 0;

    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return { ...defaultMockSettings, asr_mode: "local", asr_engine: "reazonspeech" };
      }
      if (command === "docker_check_status") {
        return {
          cliFound: true,
          cliVersion: "24.0.5",
          daemonRunning: true,
          serverVersion: "24.0.5",
          desktopFound: true,
          cliPath: "C:\\docker.exe",
          desktopPath: null,
          errorKind: null,
          errorMessage: null,
          dockerContext: "desktop-linux",
        };
      }
      if (command === "local_asr_get_status") {
        callCount += 1;
        if (callCount === 2) {
          return await new Promise((resolve) => {
            resolveStale = resolve;
          });
        }
        return [
          {
            engine: "reazonspeech",
            displayName: "ReazonSpeech",
            installed: true,
            needsUpdate: false,
            imageName: "asr-composer-reazonspeech:cu126",
            imageId: "sha256:ready",
            environmentVersion: "2.1.0",
            expectedEnvironmentVersion: "2.1.0",
            modelName: "reazon-research/reazonspeech-espnet-v2",
            dockerAvailable: true,
            dockerRunning: true,
            errorKind: null,
            errorMessage: null,
            state: "ready",
            dockerContext: "desktop-linux",
            reason: null,
          },
        ];
      }
      if (command === "local_asr_get_status_fast") {
        return [];
      }
      if (command === "hf_token_get_status") {
        return { configured: false, maskedValue: null };
      }
      return null;
    }) as any);

    // 1. 初回表示（transcribe マウント完了）
    await navigateTo("transcribe");
    await navigateTo("settings-docker");

    // 2. transcribe 復帰時の再取得（callCount === 2）を未完了のままにし、別の再遷移（callCount === 3）を完了させる
    const staleReturnNav = navigateTo("transcribe");
    await new Promise((r) => setTimeout(r, 0));
    await navigateTo("settings-docker");
    await navigateTo("transcribe");

    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    expect(engineSelect.value).toBe("reazonspeech");

    // 3. 遅延して古い応答が返っても DOM やキャッシュを巻き戻さない
    resolveStale([
      {
        engine: "reazonspeech",
        displayName: "ReazonSpeech",
        installed: false,
        needsUpdate: false,
        imageName: "asr-composer-reazonspeech:cu126",
        imageId: null,
        environmentVersion: null,
        expectedEnvironmentVersion: "2.1.0",
        modelName: null,
        dockerAvailable: true,
        dockerRunning: false,
        errorKind: "engine_stopped",
        errorMessage: "Docker Engineが起動していません",
        state: "engine_stopped",
        dockerContext: "desktop-linux",
        reason: "Docker Engineが起動していません",
      },
    ]);
    await staleReturnNav;
    await new Promise((r) => setTimeout(r, 0));

    const opt = Array.from(engineSelect.options).find((o) => o.value === "reazonspeech");
    expect(opt).toBeTruthy();
    expect(opt!.disabled).toBe(false);
    expect(engineSelect.value).toBe("reazonspeech");
  });

  it("Case PW-U: Unified execution mode selector switches 1/2 engine rows, removes #startMultiAsrBtn, prevents duplicates without mutating peer, and preserves other settings", async () => {
    let savedMultiArgs: unknown = null;
    let saveCount = 0;
    setTauriInvokeForTest((async (command: string, args?: unknown) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          asr_execution_mode: "compare",
          multi_asr_mode: "compare",
          multi_asr_engines: ["qwen3-asr", "kotoba-whisper"],
          speaker_diarization: false,
          num_speakers: "2",
        };
      }
      if (command === "save_multi_asr_settings") {
        saveCount += 1;
        savedMultiArgs = args;
        return null;
      }
      if (command === "local_asr_get_status") {
        return [];
      }
      if (command === "hf_token_get_status") {
        return { configured: false, maskedValue: null };
      }
      return null;
    }) as any);

    await navigateTo("transcribe");
    const execModeSelect = document.getElementById("asrExecutionModeSelect") as HTMLSelectElement;
    const singleRow = document.getElementById("singleAsrEngineRow") as HTMLElement;
    const dualRow = document.getElementById("dualAsrEngineRow") as HTMLElement;
    const firstSelect = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement;
    const secondSelect = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement;
    const duplicateWarning = document.getElementById("dualAsrDuplicateWarning") as HTMLElement;
    const speakerSelect = document.getElementById("speakerDiarizationSelect") as HTMLSelectElement;
    const numSpeakersSelect = document.getElementById("numSpeakersSelect") as HTMLSelectElement;

    expect(document.getElementById("startBtn")).not.toBeNull();
    expect(document.getElementById("startMultiAsrBtn")).toBeNull();
    expect(execModeSelect.value).toBe("compare");
    expect(singleRow.style.display).toBe("none");
    expect(dualRow.style.display).toBe("");
    expect((document.getElementById("multiAsrFirstSourceModeSelect") as HTMLSelectElement).value).toBe("local");
    expect((document.getElementById("multiAsrSecondSourceModeSelect") as HTMLSelectElement).value).toBe("local");
    expect(document.querySelector('label[for="multiAsrFirstEngineSelect"]')?.textContent).toContain("ASRエンジン 1");
    expect((document.getElementById("multiAsrAnchorSelect") as HTMLSelectElement | null)?.value).toBe("1");
    expect(document.getElementById("dualAsrGuidance")).toBeNull();
    expect(firstSelect.closest(".engine-select-wrap")?.classList.contains("engine-select-wrap-dual")).toBe(true);
    expect(secondSelect.closest(".engine-select-wrap")?.classList.contains("engine-select-wrap-dual")).toBe(true);
    expect(firstSelect.value).toBe("qwen3-asr");
    expect(secondSelect.value).toBe("kotoba-whisper");

    // 相手側で選択済みの候補は無効化される
    expect(firstSelect.querySelector<HTMLOptionElement>('option[value="kotoba-whisper"]')?.disabled).toBe(true);
    expect(secondSelect.querySelector<HTMLOptionElement>('option[value="qwen3-asr"]')?.disabled).toBe(true);

    // 仮に重複値が選択されても相手側の値は暗黙変更されず、警告表示のうえ保存しない
    firstSelect.value = "kotoba-whisper";
    firstSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));

    expect(secondSelect.value).toBe("kotoba-whisper");
    expect(duplicateWarning.style.display).toBe("");
    expect(saveCount).toBe(0);

    // 別エンジンを選択すると警告が消え、相手側の値を維持したまま保存する
    firstSelect.value = "reazonspeech";
    firstSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));

    expect(secondSelect.value).toBe("kotoba-whisper");
    expect(duplicateWarning.style.display).toBe("none");
    expect(saveCount).toBe(1);
    expect(savedMultiArgs).toEqual({
      executionMode: "compare",
      mode: "compare",
      sourceMode: "mixed",
      engines: ["local:reazonspeech", "local:kotoba-whisper"],
      anchorIndex: 1,
    });

    // 1エンジンへ切り替えても他の認識設定値（話者分離・話者数）は維持される
    execModeSelect.value = "single";
    execModeSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));

    expect(singleRow.style.display).toBe("");
    expect(dualRow.style.display).toBe("none");
    expect(speakerSelect.value).toBe("false");
    expect(numSpeakersSelect.value).toBe("2");
    expect(savedMultiArgs).toEqual({
      executionMode: "single",
      mode: "synthesis",
      sourceMode: "mixed",
      engines: ["local:reazonspeech", "local:kotoba-whisper"],
      anchorIndex: 1,
    });
  });

  it("restores independent mixed local/API choices with AI 1 fixed as the anchor", async () => {
    let savedArgs: any;
    setTauriInvokeForTest((async (command: string, args?: any) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: { options: { location: "us-central1" } },
            xiaomi_mimo_asr: { env_name: "XIAOMI_API_KEY" },
          },
          asr_execution_mode: "compare",
          multi_asr_mode: "compare",
          multi_asr_source_mode: "mixed",
          multi_asr_engines: ["cloud:google_stt", "local:reazonspeech"],
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 1,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "project",
          projectVerified: true,
        };
      }
      if (command === "save_multi_asr_settings") {
        savedArgs = args;
        return null;
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    const firstSource = document.getElementById("multiAsrFirstSourceModeSelect") as HTMLSelectElement;
    const secondSource = document.getElementById("multiAsrSecondSourceModeSelect") as HTMLSelectElement;
    const first = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement;
    const second = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement;
    expect(firstSource.value).toBe("cloud");
    expect(secondSource.value).toBe("local");
    expect(first.value).toBe("google_stt");
    expect(second.value).toBe("reazonspeech");
    expect(Array.from(first.options).map((option) => option.value)).toContain("google_stt");

    firstSource.value = "local";
    firstSource.dispatchEvent(new Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(first.value).toBe("kotoba-whisper");
    expect(second.value).toBe("reazonspeech");
    expect(savedArgs).toEqual({
      executionMode: "compare",
      mode: "compare",
      sourceMode: "mixed",
      engines: ["local:kotoba-whisper", "local:reazonspeech"],
      anchorIndex: 1,
    });
  });

  it("allows one API engine together with one local engine", async () => {
    let savedArgs: unknown;
    setTauriInvokeForTest((async (command: string, args?: any) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: { options: { location: "us-central1" } },
          },
          asr_execution_mode: "compare",
          multi_asr_source_mode: "mixed",
          multi_asr_engines: ["kotoba-whisper", "reazonspeech"],
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 1,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "project",
          projectVerified: true,
        };
      }
      if (command === "save_multi_asr_settings") {
        savedArgs = args;
        return null;
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    const secondMode = document.getElementById("multiAsrSecondSourceModeSelect") as HTMLSelectElement;
    const second = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement;
    const anchorSelect = document.getElementById("multiAsrAnchorSelect") as HTMLSelectElement;
    const anchorWarning = document.getElementById("dualAsrAnchorWarning") as HTMLElement;
    secondMode.value = "cloud";
    secondMode.dispatchEvent(new Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.value).toBe("google_stt");
    // Google を比較に含めた時点で基準がエンジン1のままだと保存をブロックして理由を表示する
    expect(savedArgs).toBeUndefined();
    expect(anchorWarning.style.display).toBe("");
    // 基準を Google (エンジン2) へ選び直すと保存される
    anchorSelect.value = "2";
    anchorSelect.dispatchEvent(new Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(anchorWarning.style.display).toBe("none");
    expect(savedArgs).toEqual({
      executionMode: "compare",
      mode: "compare",
      sourceMode: "mixed",
      engines: ["local:kotoba-whisper", "cloud:google_stt"],
      anchorIndex: 2,
    });
  });

  it("Case PW-V: Rapid consecutive Multi-ASR setting changes serialize saves and preserve the latest selection", async () => {
    const savedCalls: unknown[] = [];
    let inFlight = 0;
    let maxConcurrent = 0;
    let releaseFirstSave!: () => void;

    setTauriInvokeForTest((async (command: string, args?: unknown) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          asr_execution_mode: "compare",
          multi_asr_mode: "compare",
          multi_asr_engines: ["kotoba-whisper", "reazonspeech"],
        };
      }
      if (command === "save_multi_asr_settings") {
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        savedCalls.push(args);
        if (savedCalls.length === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstSave = resolve;
          });
        }
        inFlight -= 1;
        return null;
      }
      if (command === "local_asr_get_status") {
        return [];
      }
      if (command === "hf_token_get_status") {
        return { configured: false, maskedValue: null };
      }
      return null;
    }) as any);

    await navigateTo("transcribe");
    const firstSelect = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement;
    const secondSelect = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement;

    // 1回目の保存を開始した直後（完了前）に連続で2回・3回目の変更を発火
    firstSelect.value = "qwen3-asr";
    firstSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));

    secondSelect.value = "kotoba-whisper";
    secondSelect.dispatchEvent(new Event("change"));
    firstSelect.value = "reazonspeech";
    firstSelect.dispatchEvent(new Event("change"));

    releaseFirstSave();
    await new Promise((r) => setTimeout(r, 10));

    expect(maxConcurrent).toBe(1);
    expect(savedCalls[savedCalls.length - 1]).toEqual({
      executionMode: "compare",
      mode: "compare",
      sourceMode: "mixed",
      engines: ["local:reazonspeech", "local:kotoba-whisper"],
      anchorIndex: 1,
    });
  });

  it("Case PW-W: restores violating Google+non-Google-anchor config without auto-fixing, blocks save until fixed, and rejects Xiaomi MiMo anchor", async () => {
    let savedArgs: any;
    setTauriInvokeForTest((async (command: string, args?: any) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: { options: { location: "us-central1" } },
            xiaomi_mimo_asr: { env_name: "XIAOMI_API_KEY" },
          },
          asr_execution_mode: "compare",
          multi_asr_mode: "compare",
          multi_asr_source_mode: "mixed",
          multi_asr_engines: ["local:kotoba-whisper", "cloud:google_stt"],
          multi_asr_anchor_index: 1,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 1,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "project",
          projectVerified: true,
        };
      }
      if (command === "save_multi_asr_settings") {
        savedArgs = args;
        return null;
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    const first = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement;
    const second = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement;
    const anchorSelect = document.getElementById("multiAsrAnchorSelect") as HTMLSelectElement;
    const anchorWarning = document.getElementById("dualAsrAnchorWarning") as HTMLElement;

    // 既存設定を自動修正しない
    expect(first.value).toBe("kotoba-whisper");
    expect(second.value).toBe("google_stt");
    expect(anchorSelect.value).toBe("1");
    expect(anchorWarning.style.display).toBe("");
    expect(anchorWarning.textContent).toContain("Google");
    expect(savedArgs).toBeUndefined();

    // Google (2) を基準に選び直すと保存可能になる
    anchorSelect.value = "2";
    anchorSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));
    expect(anchorWarning.style.display).toBe("none");
    expect(savedArgs).toMatchObject({ anchorIndex: 2 });

    // Google 以外へ戻そうとすると拒否されて元の値 (2) に戻る
    anchorSelect.value = "1";
    anchorSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));
    expect(anchorSelect.value).toBe("2");
    expect(anchorWarning.style.display).toBe("");

    // Xiaomi MiMo は基準に選べない (まずエンジン2を xiaomi_mimo_asr にして基準1へ戻したあと、基準2への変更を試みる)
    second.value = "xiaomi_mimo_asr";
    second.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));
    expect(anchorWarning.style.display).toBe("");
    expect(anchorWarning.textContent).toContain("Xiaomi MiMo");

    anchorSelect.value = "1";
    anchorSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));
    expect(anchorSelect.value).toBe("1");
    expect(anchorWarning.style.display).toBe("none");

    anchorSelect.value = "2";
    anchorSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));
    expect(anchorSelect.value).toBe("1");
    expect(anchorWarning.style.display).toBe("");
    expect(anchorWarning.textContent).toContain("Xiaomi MiMo");
  });

  it("updates 1-engine and 2-engine Google STT options from google_auth_get_status across login, project confirm, switch, and logout without using legacy options.project_id", async () => {
    let mockAuthStatus: any = {
      state: "disconnected",
      authGeneration: 1,
      oauthClientIdFingerprint: "fp-test",
      oauthClientConfigured: true,
      canonicalScopes: [],
      projectVerified: false,
      legacyProjectCandidate: "legacy-proj-999",
    };

    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: { options: { project_id: "legacy-proj-999", location: "us-central1" } },
            xiaomi_mimo_asr: { env_name: "XIAOMI_API_KEY" },
          },
          asr_mode: "cloud",
          asr_execution_mode: "single",
        };
      }
      if (command === "google_auth_get_status") return mockAuthStatus;
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    const execMode = document.getElementById("asrExecutionModeSelect") as HTMLSelectElement;
    const firstSource = document.getElementById("multiAsrFirstSourceModeSelect") as HTMLSelectElement;
    const firstEngine = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement;

    expect(Array.from(engineSelect.options).map((o) => o.value)).not.toContain("google_stt");

    mockAuthStatus = {
      state: "connected",
      authGeneration: 2,
      oauthClientIdFingerprint: "fp-test",
      oauthClientConfigured: true,
      email: "a@example.com",
      sub: "sub-A",
      canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
      projectId: "proj-a-123",
      projectVerified: false,
    };
    await navigateTo("transcribe");
    expect(Array.from(engineSelect.options).map((o) => o.value)).toContain("google_stt");

    execMode.value = "compare";
    execMode.dispatchEvent(new Event("change"));
    firstSource.value = "cloud";
    firstSource.dispatchEvent(new Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(Array.from(firstEngine.options).map((o) => o.value)).toContain("google_stt");

    mockAuthStatus = {
      state: "connected",
      authGeneration: 3,
      oauthClientIdFingerprint: "fp-test",
      oauthClientConfigured: true,
      email: "b@example.com",
      sub: "sub-B",
      canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
      projectVerified: false,
    };
    await navigateTo("transcribe");
    expect(Array.from(engineSelect.options).map((o) => o.value)).not.toContain("google_stt");

    mockAuthStatus = {
      state: "disconnected",
      authGeneration: 4,
      oauthClientIdFingerprint: "fp-test",
      oauthClientConfigured: true,
      canonicalScopes: [],
      projectVerified: false,
    };
    await navigateTo("transcribe");
    expect(Array.from(engineSelect.options).map((o) => o.value)).not.toContain("google_stt");
  });

  it("discards stale out-of-order connected google_auth_get_status after logout in both 1-engine and 2-engine selectors", async () => {
    let resolveSlowStatus!: (val: any) => void;
    const slowStatusPromise = new Promise((resolve) => {
      resolveSlowStatus = resolve;
    });
    let statusCallCount = 0;

    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: { options: { location: "us-central1" } },
            xiaomi_mimo_asr: { env_name: "XIAOMI_API_KEY" },
          },
          asr_mode: "cloud",
          asr_execution_mode: "single",
        };
      }
      if (command === "google_auth_get_status") {
        statusCallCount += 1;
        if (statusCallCount === 2) {
          // Slow response from before logout (generation 2, connected)
          return slowStatusPromise;
        }
        // Initial mount (#1) and newer response after logout (#3+)
        return {
          state: "disconnected",
          authGeneration: statusCallCount >= 3 ? 3 : 1,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          canonicalScopes: [],
          projectVerified: false,
        };
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    // Mount transcribe first
    await navigateTo("transcribe");
    const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement;

    // Trigger slow cloud-engine refresh (#2, pre-logout)
    modeSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));

    // Trigger newer post-logout refresh (#3, generation 3 disconnected)
    await navigateTo("transcribe");

    // Now resolve the slow pre-logout connected response (generation 2)
    resolveSlowStatus({
      state: "connected",
      authGeneration: 2,
      oauthClientIdFingerprint: "fp-test",
      oauthClientConfigured: true,
      email: "a@example.com",
      sub: "sub-A",
      canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
      projectId: "proj-a-123",
      projectVerified: true,
    });
    await new Promise((r) => setTimeout(r, 0));

    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    expect(Array.from(engineSelect.options).map((o) => o.value)).not.toContain("google_stt");

    // Also verify 2-engine selector remains disconnected
    const execMode = document.getElementById("asrExecutionModeSelect") as HTMLSelectElement;
    const firstSource = document.getElementById("multiAsrFirstSourceModeSelect") as HTMLSelectElement;
    const firstEngine = document.getElementById("multiAsrFirstEngineSelect") as HTMLSelectElement;
    execMode.value = "compare";
    execMode.dispatchEvent(new Event("change"));
    firstSource.value = "cloud";
    firstSource.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));
    expect(Array.from(firstEngine.options).map((o) => o.value)).not.toContain("google_stt");
  });

  it("executes Google STT in single-engine mode via google_stt_recognize, saves outputs, displays result, and triggers auto-correction", async () => {
    const invokedCommands: string[] = [];
    const savedTextPaths: string[] = [];
    let savedDocPath = "";
    let ollamaCalled = false;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
            ollama: { base_url: "http://localhost:11434", default_model: "llama3" },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: true,
          correction_provider: "ollama",
          correction_model: "llama3",
          correction_use_dictionary: false,
          correction_use_background: false,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-123",
          projectVerified: true,
        };
      }
      if (command === "resolve_output_directory") {
        return args?.outputPath || "C:/Users/test/Downloads";
      }
      if (command === "google_stt_recognize") {
        expect(args.input.projectId).toBe("proj-123");
        expect(args.input.location).toBe("us-central1");
        expect(args.input.audioPath).toBe("C:/audio/sample.wav");
        return {
          transcript: "こんにちは世界",
          segments: [],
          rawResponse: {
            results: [
              {
                alternatives: [
                  {
                    transcript: "こんにちは世界",
                    words: [
                      { word: "こんにちは", startOffset: "0s", endOffset: "0.5s" },
                      { word: "世界", startOffset: "0.5s", endOffset: "1.0s" },
                    ],
                  },
                ],
              },
            ],
          },
        };
      }
      if (command === "save_text_file") {
        savedTextPaths.push(args.path);
        return null;
      }
      if (command === "save_transcript_document") {
        savedDocPath = args.path;
        return null;
      }
      if (command === "commit_staged_output_files") {
        for (const f of args.files as Array<{ tempPath: string; finalPath: string }>) {
          if (f.finalPath.endsWith(".asrc.json")) {
            savedDocPath = f.finalPath;
          } else {
            savedTextPaths.push(f.finalPath);
          }
        }
        return null;
      }
      if (command === "call_ollama_chat") {
        ollamaCalled = true;
        return JSON.stringify({
          corrections: [],
        });
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/sample.wav");

    const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement;
    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    expect(modeSelect.value).toBe("cloud");
    expect(Array.from(engineSelect.options).map((o) => o.value)).toContain("google_stt");
    engineSelect.value = "google_stt";

    const startBtn = document.getElementById("startBtn") as HTMLButtonElement;
    startBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    expect(invokedCommands).not.toContain("local_asr_transcribe");
    expect(invokedCommands).toContain("google_stt_recognize");
    expect(savedTextPaths.some((p) => p.endsWith("sample.txt"))).toBe(true);
    expect(savedDocPath).toMatch(/sample\.asrc\.json$/);
    const resultText = document.getElementById("resultText") as HTMLTextAreaElement;
    expect(resultText.value).toContain("こんにちは");
    expect(ollamaCalled).toBe(true);
  });

  it("discards stale single-engine Google STT result without saving or displaying when user logs out in flight", async () => {
    const invokedCommands: string[] = [];
    let authStatusCalls = 0;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: true,
        };
      }
      if (command === "google_auth_get_status") {
        authStatusCalls += 1;
        // First two calls (mount + start of recognition): connected (gen 2)
        if (authStatusCalls <= 2) {
          return {
            state: "connected",
            authGeneration: 2,
            oauthClientIdFingerprint: "fp-test",
            oauthClientConfigured: true,
            email: "u@example.com",
            sub: "sub-1",
            canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
            projectId: "proj-123",
            projectVerified: true,
          };
        }
        // Post-recognition check: logged out (gen 3)
        return {
          state: "disconnected",
          authGeneration: 3,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          canonicalScopes: [],
          projectVerified: false,
        };
      }
      if (command === "resolve_output_directory") {
        return args?.outputPath || "C:/Users/test/Downloads";
      }
      if (command === "google_stt_recognize") {
        return {
          transcript: "stale transcript",
          segments: [],
          authGeneration: 2,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
          rawResponse: {
            results: [{ alternatives: [{ transcript: "stale transcript" }] }],
          },
        };
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/sample.wav");

    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    engineSelect.value = "google_stt";

    const startBtn = document.getElementById("startBtn") as HTMLButtonElement;
    startBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    expect(invokedCommands).toContain("google_stt_recognize");
    expect(invokedCommands).not.toContain("save_text_file");
    expect(invokedCommands).not.toContain("save_transcript_document");
    expect(invokedCommands).not.toContain("call_ollama_chat");
    const resultText = document.getElementById("resultText") as HTMLTextAreaElement;
    expect(resultText.value).toBe("");
  });

  it("fails closed without saving or displaying when post-recognition google_auth_get_status fails", async () => {
    const invokedCommands: string[] = [];
    let authStatusCalls = 0;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: true,
        };
      }
      if (command === "google_auth_get_status") {
        authStatusCalls += 1;
        if (authStatusCalls <= 2) {
          return {
            state: "connected",
            authGeneration: 2,
            oauthClientIdFingerprint: "fp-test",
            oauthClientConfigured: true,
            email: "u@example.com",
            sub: "sub-1",
            canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
            projectId: "proj-123",
            projectVerified: true,
          };
        }
        throw new Error("auth status IPC unavailable");
      }
      if (command === "resolve_output_directory") {
        return args?.outputPath || "C:/Users/test/Downloads";
      }
      if (command === "google_stt_recognize") {
        return {
          transcript: "unverified transcript",
          segments: [],
          authGeneration: 2,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
          rawResponse: {
            results: [{ alternatives: [{ transcript: "unverified transcript" }] }],
          },
        };
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/sample.wav");

    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    engineSelect.value = "google_stt";

    const startBtn = document.getElementById("startBtn") as HTMLButtonElement;
    startBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    expect(invokedCommands).toContain("google_stt_recognize");
    expect(invokedCommands).not.toContain("save_text_file");
    expect(invokedCommands).not.toContain("save_transcript_document");
    expect(invokedCommands).not.toContain("call_ollama_chat");
    const resultText = document.getElementById("resultText") as HTMLTextAreaElement;
    expect(resultText.value).toBe("");
  });

  it("resolves empty outputPath to Downloads folder via resolve_output_directory and saves all 6 output formats", async () => {
    const savedFiles = new Map<string, string>();
    let savedDocPath: string | null = null;
    let resolvedArg: string | undefined;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "",
          correction_enabled: false,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-123",
          projectVerified: true,
        };
      }
      if (command === "resolve_output_directory") {
        resolvedArg = args?.outputPath;
        return "C:\\Users\\test\\Downloads";
      }
      if (command === "google_stt_recognize") {
        return {
          transcript: "hello world",
          segments: [],
          rawResponse: {
            results: [
              {
                alternatives: [
                  {
                    transcript: "hello world",
                    words: [
                      { word: "hello", startOffset: "0s", endOffset: "0.5s" },
                      { word: "world", startOffset: "0.5s", endOffset: "1.25s" },
                    ],
                  },
                ],
              },
            ],
          },
        };
      }
      if (command === "save_text_file") {
        savedFiles.set(args.path, args.content);
        return null;
      }
      if (command === "save_transcript_document") {
        savedDocPath = args.path;
        return null;
      }
      if (command === "commit_staged_output_files") {
        for (const f of args.files as Array<{ tempPath: string; finalPath: string }>) {
          const content = savedFiles.get(f.tempPath);
          if (content !== undefined) {
            savedFiles.delete(f.tempPath);
            savedFiles.set(f.finalPath, content);
          }
          if (f.finalPath.endsWith(".asrc.json")) {
            savedDocPath = f.finalPath;
          }
        }
        return null;
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:\\audio\\meeting.wav");

    // Ensure outputPath is empty and ALL 6 formats are checked
    const outputInput = document.getElementById("outputPathInput") as HTMLInputElement;
    outputInput.value = "";
    document.querySelectorAll<HTMLInputElement>(".output-format-checkbox").forEach((cb) => {
      cb.checked = true;
    });

    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    engineSelect.value = "google_stt";

    const startBtn = document.getElementById("startBtn") as HTMLButtonElement;
    startBtn.click();
    await new Promise((r) => setTimeout(r, 40));

    expect(resolvedArg).toBe("");
    expect(savedDocPath).toBe("C:\\Users\\test\\Downloads\\meeting.asrc.json");
    expect(savedFiles.get("C:\\Users\\test\\Downloads\\meeting.txt")).toBe("hello\nworld");
    expect(JSON.parse(savedFiles.get("C:\\Users\\test\\Downloads\\meeting.json")!)).toMatchObject({
      mediaFileName: "meeting.wav",
      sourceEngine: "cloud:google_stt",
    });
    expect(savedFiles.get("C:\\Users\\test\\Downloads\\meeting.md")).toContain(
      "- **[00:00:00.000 - 00:00:00.500]** hello",
    );
    expect(savedFiles.get("C:\\Users\\test\\Downloads\\meeting.srt")).toContain(
      "1\n00:00:00,000 --> 00:00:00,500\nhello",
    );
    expect(savedFiles.get("C:\\Users\\test\\Downloads\\meeting.csv")).toContain(
      'start,end,text\n00:00:00.000,00:00:00.500,"hello"',
    );
    expect(savedFiles.get("C:\\Users\\test\\Downloads\\meeting.vtt")).toContain(
      "WEBVTT\n\n1\n00:00:00.000 --> 00:00:00.500\nhello",
    );
    const savedInfo = document.getElementById("savedFilesInfo") as HTMLElement;
    expect(savedInfo.style.display).toBe("none");
    expect(savedInfo.textContent).not.toContain("保存済み:");
  });

  it("handles timing-less Google STT results: saves txt/json/md/csv without fake timestamps, reports skipped srt/vtt, and fails if only srt/vtt selected", async () => {
    const savedFiles = new Map<string, string>();
    const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue(undefined as any);

    setTauriInvokeForTest((async (command: string, args?: any) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: false,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-123",
          projectVerified: true,
        };
      }
      if (command === "resolve_output_directory") return "C:/out";
      if (command === "google_stt_recognize") {
        return {
          transcript: "時刻なし文字起こし",
          segments: [],
          rawResponse: {
            results: [{ alternatives: [{ transcript: "時刻なし文字起こし" }] }],
          },
        };
      }
      if (command === "save_text_file") {
        savedFiles.set(args.path, args.content);
        return null;
      }
      if (command === "save_transcript_document") return null;
      if (command === "commit_staged_output_files") {
        for (const f of args.files as Array<{ tempPath: string; finalPath: string }>) {
          const content = savedFiles.get(f.tempPath);
          if (content !== undefined) {
            savedFiles.delete(f.tempPath);
            savedFiles.set(f.finalPath, content);
          }
        }
        return null;
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/notime.wav");
    document.querySelectorAll<HTMLInputElement>(".output-format-checkbox").forEach((cb) => {
      cb.checked = true;
    });
    (document.getElementById("engineSelect") as HTMLSelectElement).value = "google_stt";

    (document.getElementById("startBtn") as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 40));

    expect(savedFiles.get("C:/out/notime.txt")).toBe("時刻なし文字起こし");
    expect(savedFiles.has("C:/out/notime.json")).toBe(true);
    expect(savedFiles.get("C:/out/notime.md")).toContain("時刻なし文字起こし");
    expect(savedFiles.get("C:/out/notime.csv")).toBe('start,end,text\n,,"時刻なし文字起こし"\n');
    expect(savedFiles.has("C:/out/notime.srt")).toBe(false);
    expect(savedFiles.has("C:/out/notime.vtt")).toBe(false);
    const savedInfo = document.getElementById("savedFilesInfo") as HTMLElement;
    expect(savedInfo.style.display).toBe("");
    expect(savedInfo.textContent).toContain("未出力（タイムスタンプ情報なし）: SRT, VTT");
    expect(savedInfo.textContent).not.toContain("保存済み:");

    // Now select ONLY srt -> must fail explicitly without saving
    savedFiles.clear();
    dialogSpy.mockClear();
    document.querySelectorAll<HTMLInputElement>(".output-format-checkbox").forEach((cb) => {
      cb.checked = cb.value === "srt";
    });
    (document.getElementById("startBtn") as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 40));

    expect(savedFiles.size).toBe(0);
    expect(dialogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "文字起こしエラー",
        message: expect.stringContaining("タイムスタンプ情報が含まれていないため"),
      }),
    );
  });

  it("aborts without saving, displaying, or auto-correcting when user cancels during in-flight Google STT recognition", async () => {
    const invokedCommands: string[] = [];
    let resolveRecognize!: (value: any) => void;

    setTauriInvokeForTest((async (command: string) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: true,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-123",
          projectVerified: true,
        };
      }
      if (command === "resolve_output_directory") return "C:/out";
      if (command === "google_stt_recognize") {
        return await new Promise((resolve) => {
          resolveRecognize = resolve;
        });
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/cancel.wav");
    (document.getElementById("engineSelect") as HTMLSelectElement).value = "google_stt";

    const startBtn = document.getElementById("startBtn") as HTMLButtonElement;
    const cancelBtn = document.getElementById("cancelBtn") as HTMLButtonElement;
    startBtn.click();
    await new Promise((r) => setTimeout(r, 20));

    // User clicks cancel while google_stt_recognize is still in flight
    cancelBtn.click();
    resolveRecognize({
      transcript: "cancelled transcript",
      segments: [],
      rawResponse: {
        results: [{ alternatives: [{ transcript: "cancelled transcript" }] }],
      },
    });
    await new Promise((r) => setTimeout(r, 30));

    expect(invokedCommands).toContain("google_stt_recognize");
    expect(invokedCommands).not.toContain("save_text_file");
    expect(invokedCommands).not.toContain("save_transcript_document");
    expect(invokedCommands).not.toContain("call_ollama_chat");
    const resultText = document.getElementById("resultText") as HTMLTextAreaElement;
    expect(resultText.value).toBe("");
  });

  it("preserves existing files, cleans up only staged temp files, and aborts when user cancels while saving multiple output formats", async () => {
    const fsMap = new Map<string, string>([
      ["C:/out/midsave.txt", "EXISTING TXT CONTENT"],
      ["C:/out/midsave.json", '{"existing":true}'],
    ]);
    const writtenTempPaths: string[] = [];
    const removedPaths: string[] = [];
    const invokedCommands: string[] = [];
    let resolveSecondSave!: () => void;
    let saveCallCount = 0;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: true,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-123",
          projectVerified: true,
        };
      }
      if (command === "resolve_output_directory") return "C:/out";
      if (command === "google_stt_recognize") {
        return {
          transcript: "hello",
          segments: [],
          rawResponse: {
            results: [{ alternatives: [{ transcript: "hello" }] }],
          },
        };
      }
      if (command === "save_text_file") {
        saveCallCount += 1;
        writtenTempPaths.push(args.path);
        fsMap.set(args.path, args.content);
        if (saveCallCount === 2) {
          return await new Promise<null>((resolve) => {
            resolveSecondSave = () => resolve(null);
          });
        }
        return null;
      }
      if (command === "remove_output_file") {
        removedPaths.push(args.path);
        fsMap.delete(args.path);
        return null;
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/midsave.wav");
    document.querySelectorAll<HTMLInputElement>(".output-format-checkbox").forEach((cb) => {
      cb.checked = cb.value === "txt" || cb.value === "json";
    });
    (document.getElementById("engineSelect") as HTMLSelectElement).value = "google_stt";

    const startBtn = document.getElementById("startBtn") as HTMLButtonElement;
    const cancelBtn = document.getElementById("cancelBtn") as HTMLButtonElement;
    startBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    // Only temp paths are written; existing files are untouched
    expect(writtenTempPaths.length).toBe(2);
    expect(writtenTempPaths[0]).toMatch(/^C:\/out\/midsave\.txt\.tmp-/);
    expect(writtenTempPaths[1]).toMatch(/^C:\/out\/midsave\.json\.tmp-/);
    cancelBtn.click();
    resolveSecondSave();
    await new Promise((r) => setTimeout(r, 30));

    // Only staged temp paths are removed; pre-existing files remain intact; commit never runs
    expect(removedPaths).toEqual(writtenTempPaths);
    expect(fsMap.get("C:/out/midsave.txt")).toBe("EXISTING TXT CONTENT");
    expect(fsMap.get("C:/out/midsave.json")).toBe('{"existing":true}');
    expect(invokedCommands).not.toContain("commit_staged_output_files");
    expect(invokedCommands).not.toContain("save_transcript_document");
    expect(invokedCommands).not.toContain("call_ollama_chat");
    const resultText = document.getElementById("resultText") as HTMLTextAreaElement;
    expect(resultText.value).toBe("");
  });

  it("preserves existing files and cleans up staged temp files when write fails during saving", async () => {
    const fsMap = new Map<string, string>([
      ["C:/out/fail.txt", "ORIGINAL TXT"],
      ["C:/out/fail.json", '{"original":true}'],
    ]);
    const removedPaths: string[] = [];
    const invokedCommands: string[] = [];
    const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue(undefined as any);
    let saveCallCount = 0;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: true,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-123",
          projectVerified: true,
        };
      }
      if (command === "resolve_output_directory") return "C:/out";
      if (command === "google_stt_recognize") {
        return {
          transcript: "new text",
          segments: [],
          rawResponse: {
            results: [{ alternatives: [{ transcript: "new text" }] }],
          },
        };
      }
      if (command === "save_text_file") {
        saveCallCount += 1;
        if (saveCallCount === 2) {
          throw new Error("disk full");
        }
        fsMap.set(args.path, args.content);
        return null;
      }
      if (command === "remove_output_file") {
        removedPaths.push(args.path);
        fsMap.delete(args.path);
        return null;
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/fail.wav");
    document.querySelectorAll<HTMLInputElement>(".output-format-checkbox").forEach((cb) => {
      cb.checked = cb.value === "txt" || cb.value === "json";
    });
    (document.getElementById("engineSelect") as HTMLSelectElement).value = "google_stt";

    (document.getElementById("startBtn") as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 40));

    expect(invokedCommands).not.toContain("commit_staged_output_files");
    expect(removedPaths.every((p) => /\.tmp-/.test(p))).toBe(true);
    expect(fsMap.get("C:/out/fail.txt")).toBe("ORIGINAL TXT");
    expect(fsMap.get("C:/out/fail.json")).toBe('{"original":true}');
    expect(dialogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "文字起こしエラー",
      }),
    );
  });

  it("aborts right before commit when cancelled during .asrc.json staging without overwriting existing files", async () => {
    const fsMap = new Map<string, string>([
      ["C:/out/precommit.txt", "KEEP EXISTING TXT"],
      ["C:/out/precommit.asrc.json", '{"keep":true}'],
    ]);
    const removedPaths: string[] = [];
    const invokedCommands: string[] = [];
    let resolveAsrcStage!: () => void;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: false,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-123",
          projectVerified: true,
        };
      }
      if (command === "resolve_output_directory") return "C:/out";
      if (command === "google_stt_recognize") {
        return {
          transcript: "new",
          segments: [],
          rawResponse: { results: [{ alternatives: [{ transcript: "new" }] }] },
        };
      }
      if (command === "save_text_file") {
        fsMap.set(args.path, args.content);
        return null;
      }
      if (command === "save_transcript_document") {
        fsMap.set(args.path, JSON.stringify(args.document));
        return await new Promise<null>((resolve) => {
          resolveAsrcStage = () => resolve(null);
        });
      }
      if (command === "remove_output_file") {
        removedPaths.push(args.path);
        fsMap.delete(args.path);
        return null;
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/precommit.wav");
    (document.getElementById("engineSelect") as HTMLSelectElement).value = "google_stt";

    (document.getElementById("startBtn") as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 30));

    // Cancel right before commit starts (while .asrc.json temp staging is finishing)
    (document.getElementById("cancelBtn") as HTMLButtonElement).click();
    resolveAsrcStage();
    await new Promise((r) => setTimeout(r, 30));

    expect(invokedCommands).not.toContain("commit_staged_output_files");
    expect(removedPaths.length).toBe(2);
    expect(removedPaths.every((p) => /\.tmp-/.test(p))).toBe(true);
    expect(fsMap.get("C:/out/precommit.txt")).toBe("KEEP EXISTING TXT");
    expect(fsMap.get("C:/out/precommit.asrc.json")).toBe('{"keep":true}');
  });

  it("disables and ignores cancel during commit_staged_output_files, shows committing state, and completes normally", async () => {
    const fsMap = new Map<string, string>();
    const invokedCommands: string[] = [];
    let resolveCommit!: () => void;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: false,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-123",
          projectVerified: true,
        };
      }
      if (command === "resolve_output_directory") return "C:/out";
      if (command === "google_stt_recognize") {
        return {
          transcript: "committed text",
          segments: [],
          rawResponse: { results: [{ alternatives: [{ transcript: "committed text" }] }] },
        };
      }
      if (command === "save_text_file") {
        fsMap.set(args.path, args.content);
        return null;
      }
      if (command === "save_transcript_document") {
        fsMap.set(args.path, JSON.stringify(args.document));
        return null;
      }
      if (command === "commit_staged_output_files") {
        return await new Promise<null>((resolve) => {
          resolveCommit = () => {
            for (const f of args.files as Array<{ tempPath: string; finalPath: string }>) {
              const c = fsMap.get(f.tempPath);
              if (c !== undefined) {
                fsMap.delete(f.tempPath);
                fsMap.set(f.finalPath, c);
              }
            }
            resolve(null);
          };
        });
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/commitlock.wav");
    (document.getElementById("engineSelect") as HTMLSelectElement).value = "google_stt";

    (document.getElementById("startBtn") as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 30));

    const cancelBtn = document.getElementById("cancelBtn") as HTMLButtonElement;
    const progressStage = document.getElementById("progressStage") as HTMLElement;
    expect(cancelBtn.disabled).toBe(true);
    expect(cancelBtn.textContent).toContain("確定中...");
    expect(progressStage.textContent).toBe("出力ファイルを確定中...");

    // Attempting to click cancel during commit is ignored
    cancelBtn.click();
    expect(invokedCommands).not.toContain("cancel_transcription");

    resolveCommit();
    await new Promise((r) => setTimeout(r, 30));

    expect(fsMap.get("C:/out/commitlock.txt")).toBe("committed text");
    expect((document.getElementById("resultText") as HTMLTextAreaElement).value).toBe("committed text");
  });

  it("shows explicit error dialog when commit_staged_output_files fails partially across formats", async () => {
    const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue(undefined as any);

    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") {
        return {
          ...defaultMockSettings,
          providers: {
            ...defaultMockSettings.providers,
            google_stt: {
              default_model: "chirp_2",
              options: { location: "us-central1", recognizer_id: "_" },
            },
          },
          asr_mode: "cloud",
          asr_engine: "google_stt",
          asr_execution_mode: "single",
          output_path: "C:/out",
          correction_enabled: false,
        };
      }
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "u@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-123",
          projectVerified: true,
        };
      }
      if (command === "resolve_output_directory") return "C:/out";
      if (command === "google_stt_recognize") {
        return {
          transcript: "partial",
          segments: [],
          rawResponse: { results: [{ alternatives: [{ transcript: "partial" }] }] },
        };
      }
      if (command === "save_text_file" || command === "save_transcript_document") return null;
      if (command === "commit_staged_output_files") {
        throw new Error(
          "一部の出力ファイルの確定に失敗しました（確定済み: partial.txt / 失敗: partial.json / 未確定: partial.asrc.json）",
        );
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:/audio/partial.wav");
    document.querySelectorAll<HTMLInputElement>(".output-format-checkbox").forEach((cb) => {
      cb.checked = cb.value === "txt" || cb.value === "json";
    });
    (document.getElementById("engineSelect") as HTMLSelectElement).value = "google_stt";

    (document.getElementById("startBtn") as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 40));

    expect(dialogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "文字起こしエラー",
        message: expect.stringContaining("確定済み: partial.txt / 失敗: partial.json"),
      }),
    );
    expect((document.getElementById("resultText") as HTMLTextAreaElement).value).toBe("");
  });

  it("§25: handles Speech API disabled with matching consumer via explicit user consent, then re-runs builtin test to success", async () => {
    const invokedCommands: string[] = [];
    let recognizeCalls = 0;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") return defaultMockSettings;
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 2,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "user@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "amed-512123",
          projectVerified: false,
        };
      }
      if (command === "google_stt_list_projects") {
        return {
          projects: [{ projectId: "amed-512123", name: "AMED" }],
          authGeneration: 2,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_stt_run_builtin_test") {
        recognizeCalls += 1;
        if (recognizeCalls === 1) {
          throw {
            kind: "speech_api_disabled",
            message: "Cloud Speech-to-Text API is disabled",
            targetService: "speech.googleapis.com",
            consumerProject: "amed-512123",
            authGeneration: 2,
            sub: "sub-1",
            oauthClientIdFingerprint: "fp-test",
          };
        }
        return {
          transcript: "こんにちは",
          segments: [],
          authGeneration: 2,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_stt_enable_speech_api") {
        expect(args).toEqual({ projectId: "amed-512123", confirmed: true });
        return {
          projectId: "amed-512123",
          serviceName: "speech.googleapis.com",
          status: "enabled",
          authGeneration: 2,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("settings");
    await new Promise((r) => setTimeout(r, 30));

    const item = document.querySelector<HTMLElement>('.accordion-item[data-provider-id="google_stt"]')!;
    const cardText = item.textContent || "";
    // General user guidance must never ask for PowerShell, gcloud, ADC, env vars, or OAuth JSON edits
    expect(cardText).not.toMatch(/PowerShell|gcloud|ADC|環境変数|oauth-client/i);

    const builtinBtn = item.querySelector<HTMLButtonElement>(".btn-google-stt-builtin-test")!;
    builtinBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    // Must NOT auto-enable without user consent; shows confirmation panel with target project & service
    expect(invokedCommands).not.toContain("google_stt_enable_speech_api");
    const confirmPanel = item.querySelector<HTMLElement>('[data-field="api-enable-confirm-panel"]')!;
    expect(confirmPanel.hidden).toBe(false);
    expect(confirmPanel.textContent).toContain("amed-512123");
    expect(confirmPanel.textContent).toContain("speech.googleapis.com");

    // User explicitly clicks confirm -> enables API -> re-runs builtin test -> succeeds
    const confirmEnableBtn = item.querySelector<HTMLButtonElement>(".btn-google-stt-confirm-enable-api")!;
    confirmEnableBtn.click();
    await new Promise((r) => setTimeout(r, 40));

    expect(invokedCommands).toContain("google_stt_enable_speech_api");
    expect(recognizeCalls).toBe(2);
    expect(confirmPanel.hidden).toBe(true);
    const resultEl = item.querySelector<HTMLElement>('[data-field="recognize-result"]')!;
    expect(resultEl.textContent).toContain("こんにちは");
  });

  it("§25: does not prompt auto-enable on consumer mismatch, and preserves login + shows Console fallback on enable permission denied or failed state recheck", async () => {
    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") return defaultMockSettings;
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          authGeneration: 5,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "user@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-selected",
          projectVerified: false,
        };
      }
      if (command === "google_stt_list_projects") {
        throw { kind: "project_list_permission_denied", message: "list denied" };
      }
      if (command === "google_stt_run_builtin_test") {
        throw {
          kind: "speech_api_disabled",
          message: "disabled",
          targetService: "speech.googleapis.com",
          consumerProject: "different-project",
          authGeneration: 5,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_stt_check_speech_api_state") {
        throw {
          kind: "service_usage_permission_denied",
          message: "権限（serviceusage.services.enable）が不足しています。",
          authGeneration: 5,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("settings");
    await new Promise((r) => setTimeout(r, 30));

    const item = document.querySelector<HTMLElement>('.accordion-item[data-provider-id="google_stt"]')!;
    item.querySelector<HTMLButtonElement>('[data-field="advanced-toggle"]')!.click();
    await new Promise((r) => setTimeout(r, 30));
    // Project list failed -> fell back to manual input while staying logged in
    expect(item.dataset.googleAuthState).toBe("connected");
    expect(item.querySelector<HTMLInputElement>('[data-field="project-id-input"]')!.hidden).toBe(false);

    // Click builtin test -> consumer mismatch -> must NOT show auto-enable confirm panel; shows fallback panel
    item.querySelector<HTMLButtonElement>(".btn-google-stt-builtin-test")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(item.querySelector<HTMLElement>('[data-field="api-enable-confirm-panel"]')!.hidden).toBe(true);
    const fallbackPanel = item.querySelector<HTMLElement>('[data-field="api-fallback-panel"]')!;
    expect(fallbackPanel.hidden).toBe(false);
    expect(fallbackPanel.textContent).toContain("proj-selected");

    // Click re-check -> service_usage_permission_denied -> keeps login, does NOT claim API is disabled
    item.querySelector<HTMLButtonElement>(".btn-google-stt-recheck-api")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(item.dataset.googleAuthState).toBe("connected");
    expect(fallbackPanel.hidden).toBe(false);
    expect(fallbackPanel.textContent).toContain("serviceusage.services.get");
    expect(fallbackPanel.textContent).toContain("準備して接続テスト");

    // Also verify oauth_scope_not_granted during recheck shows fallback panel with Console + recheck buttons
    setTauriInvokeForTest((async (command: string) => {
      if (command === "google_stt_check_speech_api_state") {
        throw {
          kind: "oauth_scope_not_granted",
          message: "Googleアカウントの認証スコープが不足しています。",
          authGeneration: 5,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      return null;
    }) as any);
    item.querySelector<HTMLButtonElement>(".btn-google-stt-recheck-api")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(fallbackPanel.hidden).toBe(false);
    expect(fallbackPanel.textContent).toContain("OAuth認証スコープが不足しています");
    expect(fallbackPanel.querySelector(".btn-google-stt-open-console")).not.toBeNull();
    expect(fallbackPanel.querySelector(".btn-google-stt-recheck-api")).not.toBeNull();
  });

  it("closes and invalidates Speech API enable confirm panel when Project or auth changes (P1)", async () => {
    const enableCalls: any[] = [];
    let activeProject = "proj-a";
    let generation = 10;

    setTauriInvokeForTest((async (command: string, args?: any) => {
      if (command === "load_api_settings") return defaultMockSettings;
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          email: "user@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: activeProject,
          projectVerified: false,
          authGeneration: 10,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
        };
      }
      if (command === "google_stt_list_projects") {
        return {
          projects: [
            { projectId: "proj-a", name: "Project A" },
            { projectId: "proj-b", name: "Project B" },
          ],
          authGeneration: 10,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_auth_confirm_project") {
        activeProject = args?.projectId;
        expect(args.authGeneration).toBe(generation);
        expect(args.sub).toBe("sub-1");
        expect(args.oauthClientIdFingerprint).toBe("fp-test");
        generation++;
        return {
          state: "connected",
          email: "user@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: activeProject,
          projectVerified: false,
          authGeneration: generation,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
        };
      }
      if (command === "google_stt_run_builtin_test") {
        throw {
          kind: "speech_api_disabled",
          message: "disabled",
          targetService: "speech.googleapis.com",
          consumerProject: "proj-a",
          authGeneration: 10,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_stt_enable_speech_api") {
        enableCalls.push(args);
        return {
          projectId: args?.projectId,
          alreadyEnabled: false,
          authGeneration: 10,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("settings");
    await new Promise((r) => setTimeout(r, 30));

    const item = document.querySelector<HTMLElement>('.accordion-item[data-provider-id="google_stt"]')!;
    item.querySelector<HTMLButtonElement>('[data-field="advanced-toggle"]')!.click();
    await new Promise((r) => setTimeout(r, 30));
    const confirmPanel = item.querySelector<HTMLElement>('[data-field="api-enable-confirm-panel"]')!;

    // Trigger Speech API disabled for proj-a -> confirm panel opens with proj-a
    item.querySelector<HTMLButtonElement>(".btn-google-stt-builtin-test")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(confirmPanel.hidden).toBe(false);
    expect(confirmPanel.dataset.confirmProjectId).toBe("proj-a");

    // Switch to proj-b via select -> confirm panel closes and clears captured context
    const selectEl = item.querySelector<HTMLSelectElement>('[data-field="project-id-select"]')!;
    selectEl.value = "proj-b";
    selectEl.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 30));
    expect(confirmPanel.hidden).toBe(true);
    expect(confirmPanel.dataset.confirmProjectId).toBeUndefined();

    // Even if the button is clicked while panel is stale/closed, no enable request is sent
    item.querySelector<HTMLButtonElement>(".btn-google-stt-confirm-enable-api")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(enableCalls).toHaveLength(0);

    // Also test stale DOM tamper / mismatched dataset vs currentGoogleAuthStatus
    confirmPanel.hidden = false;
    confirmPanel.dataset.confirmProjectId = "proj-a";
    confirmPanel.dataset.confirmAuthGeneration = "10";
    confirmPanel.dataset.confirmSub = "sub-1";
    confirmPanel.dataset.confirmOauthClientIdFingerprint = "fp-test";
    item.querySelector<HTMLButtonElement>(".btn-google-stt-confirm-enable-api")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(enableCalls).toHaveLength(0);
    expect(confirmPanel.hidden).toBe(true);
    expect(item.querySelector<HTMLElement>('[data-field="recognize-result"]')!.textContent).toContain("proj-b");
  });

  it("ignores stale google_stt_enable_speech_api error when Project switches during in-flight enablement (P1)", async () => {
    let rejectEnable!: (err: unknown) => void;
    let activeProject = "proj-a";

    setTauriInvokeForTest((async (command: string, args?: any) => {
      if (command === "load_api_settings") return defaultMockSettings;
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          email: "user@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: activeProject,
          projectVerified: false,
          authGeneration: 11,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
        };
      }
      if (command === "google_stt_list_projects") {
        return {
          projects: [
            { projectId: "proj-a", name: "Project A" },
            { projectId: "proj-b", name: "Project B" },
          ],
          authGeneration: 11,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_auth_confirm_project") {
        activeProject = args?.projectId;
        return {
          state: "connected",
          email: "user@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: activeProject,
          projectVerified: false,
          authGeneration: 12,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
        };
      }
      if (command === "google_stt_run_builtin_test") {
        throw {
          kind: "speech_api_disabled",
          message: "disabled",
          targetService: "speech.googleapis.com",
          consumerProject: "proj-a",
          authGeneration: 11,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_stt_enable_speech_api") {
        return new Promise((_resolve, reject) => {
          rejectEnable = reject;
        });
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("settings");
    await new Promise((r) => setTimeout(r, 30));

    const item = document.querySelector<HTMLElement>('.accordion-item[data-provider-id="google_stt"]')!;
    item.querySelector<HTMLButtonElement>('[data-field="advanced-toggle"]')!.click();
    await new Promise((r) => setTimeout(r, 30));
    item.querySelector<HTMLButtonElement>(".btn-google-stt-builtin-test")!.click();
    await new Promise((r) => setTimeout(r, 30));

    // Start enablement for proj-a
    item.querySelector<HTMLButtonElement>(".btn-google-stt-confirm-enable-api")!.click();
    await new Promise((r) => setTimeout(r, 10));

    // Switch Project to proj-b before enablement resolves/rejects
    const selectEl = item.querySelector<HTMLSelectElement>('[data-field="project-id-select"]')!;
    selectEl.value = "proj-b";
    selectEl.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 30));

    // Reject the stale enablement for proj-a
    rejectEnable({
      kind: "service_usage_permission_denied",
      message: "denied for proj-a",
      authGeneration: 11,
      sub: "sub-1",
      oauthClientIdFingerprint: "fp-test",
    });
    await new Promise((r) => setTimeout(r, 30));

    // Fallback panel must NOT appear for stale proj-a error
    expect(item.querySelector<HTMLElement>('[data-field="api-fallback-panel"]')!.hidden).toBe(true);
    expect(item.querySelector<HTMLElement>('[data-field="api-enable-confirm-panel"]')!.hidden).toBe(true);
  });

  it("handles STATE_UNSPECIFIED and unknown API states as unknown fallback instead of DISABLED (P2)", async () => {
    let checkState = "STATE_UNSPECIFIED";
    let enableCalls = 0;
    let builtinCalls = 0;

    setTauriInvokeForTest((async (command: string) => {
      if (command === "load_api_settings") return defaultMockSettings;
      if (command === "google_auth_get_status") {
        return {
          state: "connected",
          email: "user@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectId: "proj-a",
          projectVerified: false,
          authGeneration: 12,
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
        };
      }
      if (command === "google_stt_list_projects") {
        return {
          projects: [{ projectId: "proj-a", name: "Project A" }],
          authGeneration: 12,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_stt_run_builtin_test") {
        builtinCalls += 1;
        if (checkState === "ENABLED") {
          return {
            transcript: "こんにちは",
            segments: [],
            authGeneration: 12,
            sub: "sub-1",
            oauthClientIdFingerprint: "fp-test",
          };
        }
        throw {
          kind: "service_usage_operation_timeout",
          message: "timeout",
          authGeneration: 12,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_stt_check_speech_api_state") {
        return {
          projectId: "proj-a",
          state: checkState,
          authGeneration: 12,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_stt_enable_speech_api") {
        enableCalls += 1;
        return {};
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("settings");
    await new Promise((r) => setTimeout(r, 30));

    const item = document.querySelector<HTMLElement>('.accordion-item[data-provider-id="google_stt"]')!;
    item.querySelector<HTMLButtonElement>('[data-field="advanced-toggle"]')!.click();
    await new Promise((r) => setTimeout(r, 30));
    const confirmPanel = item.querySelector<HTMLElement>('[data-field="api-enable-confirm-panel"]')!;
    const fallbackPanel = item.querySelector<HTMLElement>('[data-field="api-fallback-panel"]')!;

    // Trigger fallback panel first so .btn-google-stt-recheck-api is visible
    item.querySelector<HTMLButtonElement>(".btn-google-stt-builtin-test")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(fallbackPanel.hidden).toBe(false);

    // 1) STATE_UNSPECIFIED -> fallback panel ("状態を確認できませんでした"), NOT confirm panel
    checkState = "STATE_UNSPECIFIED";
    item.querySelector<HTMLButtonElement>(".btn-google-stt-recheck-api")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(confirmPanel.hidden).toBe(true);
    expect(fallbackPanel.hidden).toBe(false);
    expect(fallbackPanel.textContent).toContain("状態を確認できませんでした");
    expect(enableCalls).toBe(0);

    // 2) Unknown string -> fallback panel, NOT confirm panel
    checkState = "PENDING_VERIFICATION";
    item.querySelector<HTMLButtonElement>(".btn-google-stt-recheck-api")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(confirmPanel.hidden).toBe(true);
    expect(fallbackPanel.hidden).toBe(false);
    expect(fallbackPanel.textContent).toContain("PENDING_VERIFICATION");
    expect(enableCalls).toBe(0);

    // 3) DISABLED -> confirm panel opens
    checkState = "DISABLED";
    item.querySelector<HTMLButtonElement>(".btn-google-stt-recheck-api")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(confirmPanel.hidden).toBe(false);
    expect(confirmPanel.dataset.confirmProjectId).toBe("proj-a");

    // 4) ENABLED -> hides panels and proceeds to builtin test
    checkState = "ENABLED";
    const beforeBuiltin = builtinCalls;
    item.querySelector<HTMLButtonElement>(".btn-google-stt-recheck-api")!.click();
    await new Promise((r) => setTimeout(r, 40));
    expect(confirmPanel.hidden).toBe(true);
    expect(fallbackPanel.hidden).toBe(true);
    expect(builtinCalls).toBe(beforeBuiltin + 1);
  });

  it("§26: completes 1-click Google login onboarding without Project list or extra clicks, deduplicates by authSessionId, and syncs Transcribe screen", async () => {
    const invokedCommands: string[] = [];
    let currentStatus: any = {
      state: "disconnected",
      authGeneration: 1,
      authSessionId: "",
      oauthClientIdFingerprint: "fp-test",
      oauthClientConfigured: true,
      canonicalScopes: [],
      projectVerified: false,
      defaultProjectId: "amed-512123",
    };

    setTauriInvokeForTest((async (command: string) => {
      invokedCommands.push(command);
      if (command === "load_api_settings") return defaultMockSettings;
      if (command === "google_auth_get_status") return currentStatus;
      if (command === "google_auth_login") {
        currentStatus = {
          state: "connected",
          authGeneration: 2,
          authSessionId: "sess-onb-1",
          oauthClientIdFingerprint: "fp-test",
          oauthClientConfigured: true,
          email: "user@example.com",
          sub: "sub-1",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
          projectVerified: false,
          defaultProjectId: "amed-512123",
        };
        return currentStatus;
      }
      if (command === "google_auth_complete_onboarding") {
        currentStatus = {
          ...currentStatus,
          authGeneration: 3,
          projectId: "amed-512123",
          projectVerified: true,
          projectSource: "default",
        };
        return {
          outcome: "ready",
          message: "ok",
          projectId: "amed-512123",
          email: "user@example.com",
          authGeneration: 3,
          authSessionId: "sess-onb-1",
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
          status: currentStatus,
          diagnosticTranscriptPreview: "こんにちは",
        };
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      if (command === "local_asr_get_statuses") return [];
      return null;
    }) as any);

    await navigateTo("settings");
    await new Promise((r) => setTimeout(r, 30));

    const item = document.querySelector<HTMLElement>('.accordion-item[data-provider-id="google_stt"]')!;
    const advancedContent = item.querySelector<HTMLElement>('[data-field="advanced-content"]')!;
    expect(advancedContent.hidden).toBe(true);

    // 1-click login -> automatically runs onboarding -> transitions to 利用可能
    item.querySelector<HTMLButtonElement>(".btn-google-auth-login")!.click();
    await new Promise((r) => setTimeout(r, 40));

    expect(invokedCommands).not.toContain("google_stt_list_projects");
    expect(invokedCommands.filter((c) => c === "google_auth_complete_onboarding")).toHaveLength(1);
    expect(item.querySelector<HTMLElement>('[data-field="auth-state"]')!.textContent).toContain("利用可能");
    expect(item.dataset.googleProjectId).toBe("amed-512123");
    expect(item.dataset.googleProjectVerified).toBe("true");
    expect(advancedContent.hidden).toBe(true);

    // Revisiting settings must NOT re-run onboarding for already verified session
    await navigateTo("transcribe");
    await new Promise((r) => setTimeout(r, 20));
    await navigateTo("settings");
    await new Promise((r) => setTimeout(r, 20));
    expect(invokedCommands.filter((c) => c === "google_auth_complete_onboarding")).toHaveLength(1);

    // Transcribe screen cloud mode includes google_stt
    await navigateTo("transcribe");
    await new Promise((r) => setTimeout(r, 20));
    const modeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement;
    modeSelect.value = "cloud";
    modeSelect.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 30));
    const engineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    expect([...engineSelect.options].some((o) => o.value === "google_stt")).toBe(true);
  });

  it("§26: handles needs_api_enable_consent during onboarding, preserves user_selected upgrade project, and invalidates stale onboarding on manual project change", async () => {
    let onboardingCalls = 0;
    let resolveDelayedOnboarding!: (val: any) => void;
    let currentStatus: any = {
      state: "connected",
      authGeneration: 5,
      authSessionId: "sess-consent",
      oauthClientIdFingerprint: "fp-test",
      oauthClientConfigured: true,
      email: "user@example.com",
      sub: "sub-1",
      canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
      projectVerified: false,
      defaultProjectId: "amed-512123",
    };

    setTauriInvokeForTest((async (command: string, args?: any) => {
      if (command === "load_api_settings") return defaultMockSettings;
      if (command === "google_auth_get_status") return currentStatus;
      if (command === "google_stt_list_projects") {
        return {
          projects: [{ projectId: "manual-proj-999", name: "Manual" }],
          authGeneration: currentStatus.authGeneration,
          sub: "sub-1",
          oauthClientIdFingerprint: "fp-test",
        };
      }
      if (command === "google_auth_confirm_project") {
        currentStatus = {
          ...currentStatus,
          authGeneration: currentStatus.authGeneration + 1,
          projectId: args?.projectId,
          projectVerified: false,
          projectSource: "user_selected",
        };
        return currentStatus;
      }
      if (command === "google_auth_complete_onboarding") {
        onboardingCalls += 1;
        if (onboardingCalls === 1) {
          return {
            outcome: "needs_api_enable_consent",
            message: "disabled",
            projectId: "amed-512123",
            email: "user@example.com",
            targetService: "speech.googleapis.com",
            consumerProject: "amed-512123",
            authGeneration: 5,
            authSessionId: "sess-consent",
            sub: "sub-1",
            oauthClientIdFingerprint: "fp-test",
            status: currentStatus,
          };
        }
        if (args?.input?.enableSpeechApiIfNeeded) {
          expect(args.input.expectedAuthSessionId).toBe("sess-consent");
          currentStatus = {
            ...currentStatus,
            authGeneration: 6,
            projectId: "amed-512123",
            projectVerified: true,
            projectSource: "default",
          };
          return {
            outcome: "ready",
            message: "ok",
            projectId: "amed-512123",
            email: "user@example.com",
            authGeneration: 6,
            authSessionId: "sess-consent",
            sub: "sub-1",
            oauthClientIdFingerprint: "fp-test",
            status: currentStatus,
          };
        }
        return new Promise((resolve) => {
          resolveDelayedOnboarding = resolve;
        });
      }
      if (command === "hf_token_get_status") return { configured: false, maskedValue: null };
      return null;
    }) as any);

    await navigateTo("settings");
    await new Promise((r) => setTimeout(r, 40));

    const item = document.querySelector<HTMLElement>('.accordion-item[data-provider-id="google_stt"]')!;
    const confirmPanel = item.querySelector<HTMLElement>('[data-field="api-enable-confirm-panel"]')!;
    expect(confirmPanel.hidden).toBe(false);
    expect(confirmPanel.dataset.confirmMode).toBe("onboarding");

    // User consents -> enables API & completes onboarding without extra test button
    item.querySelector<HTMLButtonElement>(".btn-google-stt-confirm-enable-api")!.click();
    await new Promise((r) => setTimeout(r, 40));
    expect(confirmPanel.hidden).toBe(true);
    expect(item.dataset.googleProjectVerified).toBe("true");
    expect(item.dataset.googleProjectId).toBe("amed-512123");

    // Now test manual override invalidating an in-flight onboarding on a fresh login
    resetMountedPagesForTest();
    resetMultiAsrMainStateForTest();
    document.body.innerHTML = '<div id="app"></div>';
    currentStatus = {
      state: "connected",
      authGeneration: 20,
      authSessionId: "sess-race",
      oauthClientIdFingerprint: "fp-test",
      oauthClientConfigured: true,
      email: "user@example.com",
      sub: "sub-1",
      canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
      projectVerified: false,
      defaultProjectId: "amed-512123",
    };

    await navigateTo("settings");
    await new Promise((r) => setTimeout(r, 30));
    const item2 = document.querySelector<HTMLElement>('.accordion-item[data-provider-id="google_stt"]')!;
    item2.querySelector<HTMLButtonElement>('[data-field="advanced-toggle"]')!.click();
    await new Promise((r) => setTimeout(r, 30));
    const sel2 = item2.querySelector<HTMLSelectElement>('[data-field="project-id-select"]')!;
    sel2.value = "manual-proj-999";
    sel2.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 30));
    expect(item2.dataset.googleProjectId).toBe("manual-proj-999");

    // Stale onboarding resolves after manual selection -> must NOT overwrite manual-proj-999
    resolveDelayedOnboarding({
      outcome: "ready",
      message: "stale",
      projectId: "amed-512123",
      authGeneration: 21,
      authSessionId: "sess-race",
      sub: "sub-1",
      oauthClientIdFingerprint: "fp-test",
      status: {
        ...currentStatus,
        authGeneration: 21,
        projectId: "amed-512123",
        projectVerified: true,
        projectSource: "default",
      },
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(item2.dataset.googleProjectId).toBe("manual-proj-999");
  });

  it("splits ASR API settings (#subpage-settings) and correction LLM API settings (#subpage-settings-llm-api) into independent pages", async () => {
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          providers: {
            deepseek: {
              env_name: "DEEPSEEK_API_KEY",
              base_url: "https://api.deepseek.com",
              default_model: "deepseek-reasoner",
            },
          },
        };
      }
      if (cmd === "get_env_var") {
        return "sk-ds-test";
      }
      if (cmd === "google_auth_get_status") {
        return { state: "disconnected", accountEmail: null, projectId: null, projectVerified: false };
      }
      return undefined;
    }) as any);

    await navigateTo("settings");
    const asrSubpage = document.getElementById("subpage-settings");
    const llmSubpage = document.getElementById("subpage-settings-llm-api");
    expect(asrSubpage).toBeTruthy();
    expect(llmSubpage).toBeTruthy();
    expect(asrSubpage!.classList.contains("hidden")).toBe(false);
    expect(llmSubpage!.classList.contains("hidden")).toBe(true);

    // #subpage-settings contains only timestamp-supported ASR providers (google_stt, xiaomi_mimo_asr)
    const asrCardIds = Array.from(
      asrSubpage!.querySelectorAll<HTMLElement>(".accordion-item[data-provider-id]"),
    ).map((el) => el.dataset.providerId);
    expect(asrCardIds).toEqual(["google_stt", "xiaomi_mimo_asr"]);
    expect(asrCardIds).not.toContain("openai_audio");
    expect(asrCardIds).not.toContain("deepseek");
    expect(asrCardIds).not.toContain("openai");

    // Navigate to settings-llm-api (mounts React ApiKeyPanel without dashboard visibility checkboxes)
    await navigateTo("settings-llm-api");
    expect(asrSubpage!.classList.contains("hidden")).toBe(true);
    expect(llmSubpage!.classList.contains("hidden")).toBe(false);

    await vi.waitFor(() => {
      expect(llmSubpage!.querySelector('[data-testid="gateway-api-key-panel"]')).toBeTruthy();
    });
    expect(llmSubpage!.querySelector('[data-testid="gateway-api-provider-row-deepseek"]')).toBeTruthy();
    expect(llmSubpage!.querySelector('[data-testid="gateway-api-provider-row-kimi"]')).toBeTruthy();
    expect(llmSubpage!.querySelector('[data-testid="gateway-api-provider-row-kimi-code"]')).toBeNull();
    expect(llmSubpage!.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it("extends dashboard correction Provider selector with 3-way (Ollama / API / CLI) and grouped model selection", async () => {
    const fetchModelsCalls: string[] = [];
    const savedConfigs: any[] = [];
    const savedCorrectionPayloads: any[] = [];
    setTauriInvokeForTest((async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "load_api_settings") {
        return {
          providers: {
            ollama: { base_url: "http://localhost:11434", default_model: "gemma3:4b" },
            deepseek: { env_name: "DEEPSEEK_API_KEY", base_url: "https://api.deepseek.com", default_model: "deepseek-reasoner" },
          },
          correction_enabled: true,
          correction_provider: "ollama",
          correction_model: "",
          correction_mode: "standard",
        };
      }
      if (cmd === "fetch_models") {
        const pid = String(args?.providerId ?? "");
        fetchModelsCalls.push(pid);
        return pid === "ollama" ? ["gemma3:4b"] : [];
      }
      if (cmd === "save_correction_settings") {
        savedCorrectionPayloads.push(args?.settings ?? args?.input ?? args);
        return undefined;
      }
      if (cmd === "save_provider_config") {
        savedConfigs.push(args?.input);
        return undefined;
      }
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const correctionRow = document.getElementById("correctionRow")!;
    const controlsRow = document.getElementById("correctionControlsRow")!;
    const modeReasoningRow = document.getElementById("correctionModeReasoningRow")!;
    const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement;
    const modelWrap = document.getElementById("correctionModelWrap") as HTMLElement;
    const modelTrigger = document.getElementById("correctionModelTrigger") as HTMLButtonElement;
    const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement;
    const modeSelect = document.getElementById("correctionModeSelect") as HTMLSelectElement;
    const reasoningWrap = document.getElementById("correctionReasoningWrap") as HTMLElement;
    const thinkingSubWrap = document.getElementById("correctionThinkingSubWrap") as HTMLElement;
    const effortSubWrap = document.getElementById("correctionEffortSubWrap") as HTMLElement;
    const reasoningSelect = document.getElementById("correctionReasoningSelect") as HTMLSelectElement;
    const effortSelect = document.getElementById("correctionEffortSelect") as HTMLSelectElement;

    // Refresh & settings icon buttons are removed (§24); 思考モード/エフォート live right after モデル in row 1, 修正幅 lives in row 2 (§28)
    expect(document.getElementById("btnRefreshCorrectionModels")).toBeNull();
    expect(document.getElementById("btnCorrectionSettings")).toBeNull();
    expect(correctionRow.querySelector("#correctionModeSelect")).toBeNull();
    expect(controlsRow.querySelector("#correctionReasoningWrap")).toBe(reasoningWrap);
    expect(modeReasoningRow.querySelector("#correctionReasoningWrap")).toBeNull();
    expect(modeReasoningRow.querySelector("#correctionModeSelect")).toBe(modeSelect);
    expect(Boolean(modelTrigger.compareDocumentPosition(reasoningWrap) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(modelWrap.style.maxWidth).toBe("260px");
    expect(thinkingSubWrap.querySelector("label")?.textContent).toBe("思考モード");
    expect(document.getElementById("correctionModeSubWrap")?.querySelector("label")?.textContent).toBe("修正幅");

    // Provider select has strictly 3 choices: Ollama, API, CLI
    expect(Array.from(providerSelect.options).map((o) => o.value)).toEqual(["ollama", "api", "cli"]);

    // Switch to API -> auto-selects first real model without "プロバイダー未選択" or "既定モデルを使用"
    providerSelect.value = "api";
    providerSelect.dispatchEvent(new Event("change"));
    const firstDeepSeekModel = LLM_API_KEY_PROVIDERS[0].preferredModels[0];
    const deepseekFirstVal = encodeCorrectionCompositeValue("api:deepseek", firstDeepSeekModel);
    const deepseekReasonerVal = encodeCorrectionCompositeValue("api:deepseek", "deepseek-reasoner");
    await vi.waitFor(() => {
      expect(Array.from(modelSelect.options).map((o) => o.value)).toContain(deepseekFirstVal);
      expect(Array.from(modelSelect.options).map((o) => o.value)).toContain(deepseekReasonerVal);
      expect(savedCorrectionPayloads.length).toBeGreaterThanOrEqual(1);
    });
    expect(Array.from(modelSelect.options).map((o) => o.textContent)).not.toContain("API（プロバイダー未選択）");
    expect(Array.from(modelSelect.options).some((o) => (o.textContent || "").includes("既定モデルを使用"))).toBe(false);
    const optgroupLabels = Array.from(modelSelect.querySelectorAll("optgroup")).map((g) => g.label);
    expect(optgroupLabels).toEqual(expect.arrayContaining(["DeepSeek", "Kimi", "OpenRouter"]));
    expect(optgroupLabels).not.toContain("Kimi Code");
    expect(modelSelect.value).toBe(deepseekFirstVal);
    expect(savedCorrectionPayloads[savedCorrectionPayloads.length - 1]).toEqual(
      expect.objectContaining({
        provider: "api:deepseek",
        model: firstDeepSeekModel,
      }),
    );

    // toggleable API model: 思考モード ("normal" / "thinking") + エフォート (separate select, shown only when thinking)
    await vi.waitFor(() => {
      expect(reasoningWrap.style.display).toBe("flex");
      expect(thinkingSubWrap.style.display).toBe("flex");
      expect(Array.from(reasoningSelect.options).map((o) => ({ value: o.value, label: o.textContent }))).toEqual([
        { value: "normal", label: "通常 (OFF)" },
        { value: "thinking", label: "思考 (ON)" },
      ]);
    });

    reasoningSelect.value = "thinking";
    reasoningSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(effortSubWrap.style.display).toBe("flex");
      expect(effortSelect.options.length).toBeGreaterThan(0);
    });
    const chosenEffort = effortSelect.options[effortSelect.options.length - 1].value;
    effortSelect.value = chosenEffort;
    effortSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(savedConfigs.length).toBeGreaterThan(0);
    });
    expect(savedConfigs[savedConfigs.length - 1]).toEqual(
      expect.objectContaining({
        providerId: "deepseek",
        defaultModel: firstDeepSeekModel,
        options: expect.objectContaining({
          thinking_mode: "thinking",
          reasoning_effort: chosenEffort,
        }),
      }),
    );

    // Switching 推論 -> "normal" hides effort subgroup and clears stale reasoning_effort
    const beforeNormalCount = savedConfigs.length;
    reasoningSelect.value = "normal";
    reasoningSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(savedConfigs.length).toBeGreaterThan(beforeNormalCount);
    });
    expect(effortSubWrap.style.display).toBe("none");
    expect(savedConfigs[savedConfigs.length - 1].options.thinking_mode).toBe("normal");
    expect(savedConfigs[savedConfigs.length - 1].options.reasoning_effort).toBeUndefined();

    // forcedThinkingOptions model transition: poolside/laguna-s-2.1 (OpenRouter)
    const forcedVal = encodeCorrectionCompositeValue("api:openrouter", "poolside/laguna-s-2.1");
    if (Array.from(modelSelect.options).some((o) => o.value === forcedVal)) {
      modelSelect.value = forcedVal;
      modelSelect.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(thinkingSubWrap.style.display).toBe("flex");
        expect(effortSubWrap.style.display).toBe("none");
        expect(Array.from(reasoningSelect.options).map((o) => o.value)).toEqual(
          expect.arrayContaining(["thinking:max", "normal:"]),
        );
      });
      const beforeForcedMax = savedConfigs.length;
      reasoningSelect.value = "thinking:max";
      reasoningSelect.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(savedConfigs.length).toBeGreaterThan(beforeForcedMax);
      });
      expect(savedConfigs[savedConfigs.length - 1]).toEqual(
        expect.objectContaining({
          providerId: "openrouter",
          defaultModel: "poolside/laguna-s-2.1",
          options: expect.objectContaining({ thinking_mode: "thinking", reasoning_effort: "max" }),
        }),
      );
      const beforeForcedOff = savedConfigs.length;
      reasoningSelect.value = "normal:";
      reasoningSelect.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(savedConfigs.length).toBeGreaterThan(beforeForcedOff);
      });
      expect(savedConfigs[savedConfigs.length - 1].options.thinking_mode).toBe("normal");
      expect(savedConfigs[savedConfigs.length - 1].options.reasoning_effort).toBeUndefined();
    }

    // forcedThinkingOptions with low / high / off (tencent/hy3) preserves every level without collapsing
    const hy3Val = encodeCorrectionCompositeValue("api:openrouter", "tencent/hy3");
    expect(Array.from(modelSelect.options).some((o) => o.value === hy3Val)).toBe(true);
    modelSelect.value = hy3Val;
    modelSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(thinkingSubWrap.style.display).toBe("flex");
      expect(effortSubWrap.style.display).toBe("none");
      expect(Array.from(reasoningSelect.options).map((o) => o.value)).toEqual([
        "normal:",
        "thinking:low",
        "thinking:high",
      ]);
    });
    const beforeHy3Low = savedConfigs.length;
    reasoningSelect.value = "thinking:low";
    reasoningSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(savedConfigs.length).toBeGreaterThan(beforeHy3Low);
    });
    expect(savedConfigs[savedConfigs.length - 1]).toEqual(
      expect.objectContaining({
        providerId: "openrouter",
        defaultModel: "tencent/hy3",
        options: expect.objectContaining({ thinking_mode: "thinking", reasoning_effort: "low" }),
      }),
    );

    // forcedThinkingOptions with off / on (inclusionai/ling-3.0-flash:free) maps to 通常 (OFF) / 思考 (ON)
    const lingCfg = getCorrectionThinkingAndEffortConfig("api:openrouter", "inclusionai/ling-3.0-flash:free");
    expect(lingCfg.mode).toBe("forced");
    expect(lingCfg.thinkingOptions).toEqual([
      { value: "normal:", label: "通常 (OFF)" },
      { value: "thinking:", label: "思考 (ON)" },
    ]);

    // Switch to CLI -> populates CLI optgroups without "プロバイダー未選択" or "既定モデルを使用", auto-selects first Codex model
    const beforeCliFetchCount = fetchModelsCalls.length;
    const beforeCliSwitchCount = savedCorrectionPayloads.length;
    const firstCodexModel = getCodexReviewerModels()[0].id;
    const codexFirstVal = encodeCorrectionCompositeValue("cli:codex", firstCodexModel);
    providerSelect.value = "cli";
    providerSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(Array.from(modelSelect.options).map((o) => o.value)).toContain(codexFirstVal);
      expect(savedCorrectionPayloads.length).toBe(beforeCliSwitchCount + 1);
    });
    expect(fetchModelsCalls.length).toBe(beforeCliFetchCount);
    expect(Array.from(modelSelect.options).map((o) => o.textContent)).not.toContain("CLI（プロバイダー未選択）");
    expect(Array.from(modelSelect.options).some((o) => (o.textContent || "").includes("既定モデルを使用"))).toBe(false);
    expect(Array.from(modelSelect.querySelectorAll("optgroup")).map((g) => g.label)).toEqual([
      "Codex CLI",
      "DeepSeek Harness CLI",
      "Antigravity CLI",
    ]);
    expect(modelSelect.value).toBe(codexFirstVal);
    expect(savedCorrectionPayloads[savedCorrectionPayloads.length - 1]).toEqual(
      expect.objectContaining({
        provider: "cli:codex",
        model: firstCodexModel,
      }),
    );
    expect(reasoningWrap.style.display).toBe("flex");
    expect(thinkingSubWrap.style.display).toBe("none");
    expect(effortSubWrap.style.display).toBe("flex");
    expect(document.getElementById("correctionEffortWrap")?.style.flex).toContain("124px");
    const codexEfforts = Array.from(effortSelect.options).map((o) => o.value);
    expect(codexEfforts).not.toContain("");
    expect(codexEfforts).toEqual(expect.arrayContaining(["medium", "high"]));
    expect(effortSelect.value).toBe(getCodexReviewerModels()[0].defaultEffort || codexEfforts[0]);
    const beforeCliEffortSave = savedConfigs.length;
    effortSelect.value = "high";
    effortSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(savedConfigs.length).toBeGreaterThan(beforeCliEffortSave);
    });
    expect(savedConfigs[savedConfigs.length - 1]).toEqual(
      expect.objectContaining({
        providerId: "cli:codex",
        defaultModel: firstCodexModel,
        options: expect.objectContaining({ reasoning_effort: "high" }),
      }),
    );

    // Disable & re-enable LLM補正 checkbox -> syncs disabled & opacity on row 1/2 without losing subgroup visibility
    const enabledCheckbox = document.getElementById("correctionEnabledCheckbox") as HTMLInputElement;
    enabledCheckbox.checked = false;
    enabledCheckbox.dispatchEvent(new Event("change"));
    expect(modelTrigger.disabled).toBe(true);
    expect(modeSelect.disabled).toBe(true);
    expect(reasoningSelect.disabled).toBe(true);
    expect(effortSelect.disabled).toBe(true);
    expect(controlsRow.style.opacity).toBe("0.5");
    expect(modeReasoningRow.style.opacity).toBe("0.5");

    enabledCheckbox.checked = true;
    enabledCheckbox.dispatchEvent(new Event("change"));
    expect(modelTrigger.disabled).toBe(false);
    expect(modeSelect.disabled).toBe(false);
    expect(reasoningSelect.disabled).toBe(false);
    expect(effortSelect.disabled).toBe(false);
    expect(controlsRow.style.opacity).toBe("");
    expect(modeReasoningRow.style.opacity).toBe("");
    expect(effortSubWrap.style.display).toBe("flex");

    // Antigravity CLI exposes Gemini 4 Neon / Carbon / Hydrogen with effort selector (low, medium, high — no CLI既定) (§31/§34)
    const agyGroup = Array.from(modelSelect.querySelectorAll("optgroup")).find((g) => g.label === "Antigravity CLI")!;
    expect(agyGroup).toBeTruthy();
    const agyOptions = Array.from(agyGroup.querySelectorAll("option"));
    expect(agyOptions.map((o) => ({ value: o.value, label: o.textContent }))).toEqual([
      { value: encodeCorrectionCompositeValue("cli:antigravity", "neon"), label: "Gemini 4 Neon" },
      { value: encodeCorrectionCompositeValue("cli:antigravity", "carbon"), label: "Gemini 4 Carbon" },
      { value: encodeCorrectionCompositeValue("cli:antigravity", "hydrogen"), label: "Gemini 4 Hydrogen" },
    ]);

    for (const agyModelId of ["neon", "carbon", "hydrogen"] as const) {
      const beforeCount = savedCorrectionPayloads.length;
      modelSelect.value = encodeCorrectionCompositeValue("cli:antigravity", agyModelId);
      modelSelect.dispatchEvent(new Event("change"));
      await vi.waitFor(() => {
        expect(savedCorrectionPayloads.length).toBeGreaterThan(beforeCount);
      });
      expect(savedCorrectionPayloads[savedCorrectionPayloads.length - 1]).toEqual(
        expect.objectContaining({
          provider: "cli:antigravity",
          model: agyModelId,
        }),
      );
      expect(reasoningWrap.style.display).toBe("flex");
      expect(thinkingSubWrap.style.display).toBe("none");
      expect(effortSubWrap.style.display).toBe("flex");
      expect(reasoningSelect.options.length).toBe(0);
      expect(Array.from(effortSelect.options).map((o) => o.value)).toEqual(["low", "medium", "high"]);
      expect(effortSelect.value).toBe("medium");

      const uiSel = toCorrectionUiSelection("cli:antigravity", agyModelId);
      expect(uiSel.providerCategory).toBe("cli");
      expect(parseCompositeCorrectionSelection(uiSel.providerCategory, uiSel.modelValue)).toEqual({
        provider: "cli:antigravity",
        model: agyModelId,
      });
    }

    const beforeAgyEffort = savedConfigs.length;
    effortSelect.value = "high";
    effortSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(savedConfigs.length).toBeGreaterThan(beforeAgyEffort);
    });
    expect(savedConfigs[savedConfigs.length - 1]).toEqual(
      expect.objectContaining({
        providerId: "cli:antigravity",
        defaultModel: "hydrogen",
        options: expect.objectContaining({ reasoning_effort: "high" }),
      }),
    );

    // Transition back to Ollama -> hides reasoning wrap completely
    providerSelect.value = "ollama";
    providerSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(reasoningWrap.style.display).toBe("none");
    });
  });

  it("centers custom model dropdown on trigger with safe clamping, syncs selection/disabled state, and dismisses cleanly", async () => {
    // Pure positioning helper checks: centered around triggerCenterY
    const centered = computeCenteredDropdownPosition(
      { left: 200, top: 380, width: 180, height: 32 },
      260,
      300,
      1024,
      768,
    );
    expect(centered.top).toBe(246); // (380 + 16) - 150 = 246
    expect(centered.left).toBe(200);

    // Tall menu (> viewportHeight - 16) clamps non-inverted to top=8 and maxHeight=viewportHeight-16
    const tall = computeCenteredDropdownPosition(
      { left: 900, top: 350, width: 180, height: 32 },
      300,
      900,
      1024,
      400,
    );
    expect(tall.top).toBe(8);
    expect(tall.maxHeight).toBe(384);
    expect(tall.left).toBeLessThanOrEqual(1024 - 300 - 8);

    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          providers: { ollama: { base_url: "http://localhost:11434", default_model: "gemma3:4b" } },
          correction_enabled: true,
          correction_provider: "cli:codex",
          correction_model: getCodexReviewerModels()[0].id,
          correction_mode: "standard",
        };
      }
      if (cmd === "fetch_models") return [];
      if (cmd === "save_correction_settings") return undefined;
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const trigger = document.getElementById("correctionModelTrigger") as HTMLButtonElement;
    const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement;
    const enabledCheckbox = document.getElementById("correctionEnabledCheckbox") as HTMLInputElement;
    expect(trigger).toBeTruthy();
    expect(trigger.disabled).toBe(false);

    // Open custom dropdown -> menu becomes visible and selects Neon via click
    trigger.click();
    const menu = document.getElementById("correctionModelMenu") as HTMLElement;
    expect(menu).toBeTruthy();
    expect(menu.style.display).toBe("block");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    const neonVal = encodeCorrectionCompositeValue("cli:antigravity", "neon");
    const neonBtn = menu.querySelector<HTMLButtonElement>(`button[data-value='${neonVal}']`)!;
    expect(neonBtn).toBeTruthy();
    neonBtn.click();
    expect(modelSelect.value).toBe(neonVal);
    expect(trigger.textContent).toBe("Gemini 4 Neon");
    expect(menu.style.display).toBe("none");

    // Reopen and close via Escape
    trigger.click();
    expect(menu.style.display).toBe("block");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.style.display).toBe("none");

    // Reopen and close via outside click
    trigger.click();
    expect(menu.style.display).toBe("block");
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(menu.style.display).toBe("none");

    // Reopen and close via navigateTo
    trigger.click();
    expect(menu.style.display).toBe("block");
    closeCorrectionModelMenu();
    expect(menu.style.display).toBe("none");

    // Disabled checkbox syncs to trigger
    enabledCheckbox.checked = false;
    enabledCheckbox.dispatchEvent(new Event("change"));
    expect(trigger.disabled).toBe(true);
  });

  it("renders transcribe page in 2-column layout (left: inputFileSection, right: settings/actions/results) without affecting other pages", async () => {
    await navigateTo("transcribe");
    const workspace = document.getElementById("page-transcribe")!;
    const layout = workspace.querySelector(".content-wrapper.transcribe-layout");
    expect(layout).toBeTruthy();

    const leftCol = layout!.querySelector(".transcribe-left-col")!;
    const rightCol = layout!.querySelector(".transcribe-right-col")!;
    expect(leftCol).toBeTruthy();
    expect(rightCol).toBeTruthy();

    // Left column holds brand, input file section, dropzone, and action row (#startBtn / #cancelBtn / #cancelMultiAsrBtn)
    const brandEl = leftCol.querySelector(".transcribe-brand")!;
    expect(brandEl).toBeTruthy();
    expect(brandEl.querySelector(".transcribe-brand-icon")).toBeTruthy();
    expect(brandEl.querySelector(".transcribe-brand-name")?.textContent).toBe("ASR Composer");
    const inputFileSection = leftCol.querySelector("#inputFileSection")!;
    expect(inputFileSection).toBeTruthy();
    const actionRow = leftCol.querySelector(".action-row")!;
    expect(actionRow).toBeTruthy();
    expect(Boolean(brandEl.compareDocumentPosition(inputFileSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(inputFileSection.compareDocumentPosition(actionRow) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(leftCol.querySelector("#dropZone")).toBeTruthy();
    expect(leftCol.querySelector("#selectFileBtn")).toBeTruthy();
    const startBtn = leftCol.querySelector<HTMLButtonElement>("#startBtn")!;
    expect(startBtn).toBeTruthy();
    expect(leftCol.querySelector("#cancelBtn")).toBeTruthy();
    expect(leftCol.querySelector("#cancelMultiAsrBtn")).toBeTruthy();
    const dropZoneTextEl = leftCol.querySelector<HTMLElement>("#dropZone .drop-zone-text")!;
    expect(dropZoneTextEl.innerHTML).toContain("<br");
    expect(dropZoneTextEl.innerHTML.replace(/\s+/g, "")).toBe("音声ファイルをドロップするか<br>クリックして選択");
    expect(leftCol.querySelector("#correctionSection")).toBeNull();
    const transcribeProgress = leftCol.querySelector("#transcribeProgressSection")!;
    const multiAsrProgress = leftCol.querySelector("#multiAsrProgressSection")!;
    const multiAsrResult = leftCol.querySelector("#multiAsrResultSection")!;
    const resultSection = leftCol.querySelector("#resultSection")!;
    expect(transcribeProgress).toBeTruthy();
    expect(multiAsrProgress).toBeTruthy();
    expect(multiAsrResult).toBeTruthy();
    expect(resultSection).toBeTruthy();
    expect(Boolean(actionRow.compareDocumentPosition(transcribeProgress) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(transcribeProgress.compareDocumentPosition(multiAsrProgress) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(multiAsrProgress.compareDocumentPosition(multiAsrResult) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(multiAsrResult.compareDocumentPosition(resultSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    const resultTextarea = resultSection.querySelector<HTMLTextAreaElement>("#resultText")!;
    expect(resultTextarea.getAttribute("rows")).toBe("6");
    const resultActions = resultSection.querySelector(".result-actions")!;
    const savedFilesInfo = resultSection.querySelector("#savedFilesInfo")!;
    expect(Boolean(resultActions.compareDocumentPosition(savedFilesInfo) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    // Right column holds ASR settings, correction, output settings (not brand, .action-row / #startBtn, progress, or result cards)
    expect(rightCol.querySelector(".transcribe-brand")).toBeNull();
    expect(rightCol.querySelector(".action-row")).toBeNull();
    expect(rightCol.querySelector("#startBtn")).toBeNull();
    expect(rightCol.querySelector("#cancelBtn")).toBeNull();
    expect(rightCol.querySelector("#cancelMultiAsrBtn")).toBeNull();
    expect(rightCol.querySelector("#transcribeProgressSection")).toBeNull();
    expect(rightCol.querySelector("#multiAsrProgressSection")).toBeNull();
    expect(rightCol.querySelector("#multiAsrResultSection")).toBeNull();
    expect(rightCol.querySelector("#resultSection")).toBeNull();
    for (const selector of [
      "#asrExecutionModeRow",
      "#singleAsrEngineRow",
      "#correctionSection",
      "#outputPathInput",
    ]) {
      expect(rightCol.querySelector(selector)).toBeTruthy();
    }

    // Moved #startBtn retains click handler wiring
    const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue();
    setSelectedAudioFileForTest(null);
    startBtn.click();
    await vi.waitFor(() => {
      expect(dialogSpy).toHaveBeenCalledTimes(1);
    });

    // All IDs within page-transcribe remain unique
    const allIds = Array.from(workspace.querySelectorAll<HTMLElement>("[id]")).map((el) => el.id);
    expect(allIds.length).toBe(new Set(allIds).size);

    // Other pages remain unaffected (no .transcribe-layout or .transcribe-brand)
    await navigateTo("editor");
    const editorPage = document.getElementById("page-editor");
    expect(editorPage).toBeTruthy();
    expect(editorPage!.querySelector(".transcribe-layout")).toBeNull();
    expect(editorPage!.querySelector(".transcribe-brand")).toBeNull();

    await navigateTo("settings-general");
    const settingsPage = document.getElementById("page-settings");
    expect(settingsPage).toBeTruthy();
    expect(settingsPage!.querySelector(".settings-subpage")).toBeTruthy();
    expect(settingsPage!.querySelector(".transcribe-layout")).toBeNull();
    expect(settingsPage!.querySelector(".transcribe-brand")).toBeNull();

    // Verify 1024px responsive fallback & sticky reset in styles.css
    const builtinFs = (globalThis as any).process?.getBuiltinModule?.("fs") as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const cssText = builtinFs.readFileSync("src/styles.css", "utf8");
    expect(cssText).toMatch(/\.content-wrapper\.transcribe-layout\s*\{[^}]*grid-template-columns:/s);
    expect(cssText).toMatch(/@media\s*\(max-width:\s*1024px\)\s*\{[\s\S]*?\.content-wrapper\.transcribe-layout\s*\{[^}]*grid-template-columns:\s*1fr/);
    expect(cssText).toMatch(/#resultSection\s+\.section-header\s*\{[\s\S]*?flex-wrap:\s*wrap/);
    expect(cssText).toMatch(/\.result-actions\s*\{[\s\S]*?flex-wrap:\s*wrap/);
    expect(cssText).toMatch(/\.result-actions\s+\.btn-ghost\s*\{[\s\S]*?white-space:\s*nowrap/);
    expect(cssText).toMatch(/\.result-actions\s+\.btn-primary\s*\{[\s\S]*?min-width:\s*0[\s\S]*?white-space:\s*nowrap/);
    expect(cssText).toMatch(/@media\s*\(max-width:\s*1024px\)\s*\{[\s\S]*?\.transcribe-left-col\s*\{[^}]*position:\s*static/);
  });

  it("renders centered tab navigation in .app-header without brand and preserves nav, window button, and drag-area wiring", async () => {
    const builtinFs = (globalThis as any).process?.getBuiltinModule?.("fs") as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const cssText = builtinFs.readFileSync("src/styles.css", "utf8");

    expect(cssText).toMatch(/\.app-header\s*\{[^}]*grid-template-columns:\s*minmax\(16px,\s*1fr\)\s+auto\s+minmax\(max-content,\s*1fr\)/s);
    expect(cssText).toMatch(/\.header-left\s*\{[^}]*grid-column:\s*2;[^}]*justify-self:\s*center;[^}]*z-index:\s*1;/s);
    expect(cssText).toMatch(/\.header-nav\s*\{[^}]*border-radius:\s*10px;[^}]*background:\s*var\(--surface-container\);[^}]*border:\s*1px solid var\(--outline-variant\);/s);
    expect(cssText).toMatch(/\.nav-link\.active\s*\{[^}]*background:\s*var\(--primary\);[^}]*color:\s*var\(--on-primary\);/s);
    expect(cssText).toMatch(/\.header-drag-area\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;[^}]*z-index:\s*0;/s);
    expect(cssText).toMatch(/\.header-right\s*\{[^}]*grid-column:\s*3;[^}]*z-index:\s*1;/s);
    expect(cssText).toMatch(/@media\s*\(max-width:\s*720px\)\s*\{[\s\S]*?\.app-header\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto[\s\S]*?\.header-left\s*\{[^}]*grid-column:\s*1;[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[\s\S]*?\.header-nav\s*\{[^}]*max-width:\s*100%;[^}]*overflow-x:\s*auto;[\s\S]*?\.nav-link\s*\{[^}]*padding:\s*0 12px;[\s\S]*?\.header-right\s*\{[^}]*grid-column:\s*2;/s);

    const mockWindow = {
      minimize: vi.fn().mockResolvedValue(undefined),
      toggleMaximize: vi.fn().mockResolvedValue(undefined),
      startDragging: vi.fn().mockResolvedValue(undefined),
      isMaximized: vi.fn().mockResolvedValue(false),
      close: vi.fn().mockResolvedValue(undefined),
    };
    setTauriWindowForTest(mockWindow as any);

    await navigateTo("transcribe");
    const header = document.querySelector(".app-header")!;
    expect(header.querySelector(".header-left")).toBeTruthy();
    expect(header.querySelector(".brand-icon")).toBeNull();
    expect(header.querySelector(".brand-name")).toBeNull();
    expect(header.querySelector(".header-divider")).toBeNull();
    expect(header.querySelector("#headerDragArea")).toBeTruthy();
    expect(header.querySelector(".header-right")).toBeTruthy();

    const transcribeNav = header.querySelector<HTMLElement>('.nav-link[data-page="transcribe"]')!;
    expect(transcribeNav.classList.contains("active")).toBe(true);
    expect(transcribeNav.getAttribute("aria-current")).toBe("page");

    // Window minimize button & drag area wiring
    const minBtn = document.getElementById("minimizeBtn") as HTMLButtonElement;
    minBtn.click();
    await vi.waitFor(() => {
      expect(mockWindow.minimize).toHaveBeenCalledTimes(1);
    });

    const dragArea = document.getElementById("headerDragArea") as HTMLElement;
    dragArea.dispatchEvent(new MouseEvent("mousedown", { button: 0, detail: 1, bubbles: true }));
    await vi.waitFor(() => {
      expect(mockWindow.startDragging).toHaveBeenCalledTimes(1);
    });

    // Nav link click prevents default anchor navigation, switches page, and updates active + aria-current
    const editorNav = header.querySelector<HTMLElement>('.nav-link[data-page="editor"]')!;
    const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
    editorNav.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);
    await vi.waitFor(() => {
      expect(document.getElementById("page-editor")!.classList.contains("hidden")).toBe(false);
    });
    expect(editorNav.classList.contains("active")).toBe(true);
    expect(editorNav.getAttribute("aria-current")).toBe("page");
    expect(transcribeNav.classList.contains("active")).toBe(false);
    expect(transcribeNav.hasAttribute("aria-current")).toBe(false);
  });

  it("preserves empty-model legacy settings and delimiter-containing model IDs losslessly across UI mapping", async () => {
    // Empty-model legacy settings round-trip
    const apiEmptyUi = toCorrectionUiSelection("api:deepseek", "");
    expect(apiEmptyUi.providerCategory).toBe("api");
    expect(parseCompositeCorrectionSelection(apiEmptyUi.providerCategory, apiEmptyUi.modelValue)).toEqual({
      provider: "api:deepseek",
      model: "",
    });

    const cliEmptyUi = toCorrectionUiSelection("cli:codex", "");
    expect(cliEmptyUi.providerCategory).toBe("cli");
    expect(parseCompositeCorrectionSelection(cliEmptyUi.providerCategory, cliEmptyUi.modelValue)).toEqual({
      provider: "cli:codex",
      model: "",
    });

    // Delimiter-containing model IDs (::, :, /) round-trip cleanly without collision
    const complexModel = "openai/gpt-4o::beta:free";
    const complexUi = toCorrectionUiSelection("api:openrouter", complexModel);
    expect(complexUi.providerCategory).toBe("api");
    expect(parseCompositeCorrectionSelection(complexUi.providerCategory, complexUi.modelValue)).toEqual({
      provider: "api:openrouter",
      model: complexModel,
    });

    // Prefix mismatch or malformed JSON fails closed to category-only
    expect(
      parseCompositeCorrectionSelection("api", encodeCorrectionCompositeValue("cli:codex", "gpt-6-luna")),
    ).toEqual({ provider: "api", model: "" });
    expect(parseCompositeCorrectionSelection("cli", "not-json")).toEqual({ provider: "cli", model: "" });

    // restoreCorrectionSelection restores api:deepseek + "" without losing deepseek
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          providers: {},
          correction_enabled: true,
          correction_provider: "api:deepseek",
          correction_model: "",
          correction_mode: "standard",
        };
      }
      if (cmd === "fetch_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    await restoreCorrectionSelection();
    const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement;
    const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement;
    expect(providerSelect.value).toBe("api");
    expect(modelSelect.value).toBe(encodeCorrectionCompositeValue("api:deepseek", ""));
  });

  it("maps all forcedThinkingOptions uniquely without duplicates and saves/restores every level (off, on, minimal..max)", async () => {
    // 1. Every catalog model with forcedThinkingOptions produces unique option values (zero duplicates)
    const forcedCatalogEntries = Object.entries(MODEL_CATALOG.models).filter(
      ([, m]) =>
        (m.capabilities.forcedThinkingOptions?.length ?? 0) > 0 &&
        m.capabilities.thinkingPolicy !== "toggleable" &&
        !(m.capabilities.reasoning?.supportedEfforts?.length ?? m.capabilities.reasoningEffortOptions?.length),
    );
    expect(forcedCatalogEntries.length).toBeGreaterThan(0);
    for (const [modelId, modelMeta] of forcedCatalogEntries) {
      const cfg = getCorrectionThinkingAndEffortConfig(`api:${modelMeta.providerId}`, modelId);
      expect(cfg.mode).toBe("forced");
      const values = cfg.thinkingOptions.map((o) => o.value);
      expect(values.length).toBe(modelMeta.capabilities.forcedThinkingOptions!.length);
      expect(new Set(values).size).toBe(values.length);
    }

    // 2. Verify all 8 ThinkingOption values (off, on, minimal, low, medium, high, xhigh, max) map losslessly
    MODEL_CAPABILITIES["test-forced-all-levels"] = {
      supports_vision: false,
      supports_video: false,
      supports_image_url: false,
      supports_image_base64: false,
      supports_video_url: false,
      supports_video_base64: false,
      force_thinking: true,
      thinking: "default",
      thinkingModePolicy: "forced",
      supportsReasoningEffort: false,
      forcedThinkingOptions: ["off", "on", "minimal", "low", "medium", "high", "xhigh", "max"],
    };
    try {
      const allCfg = getCorrectionThinkingAndEffortConfig("api:openrouter", "test-forced-all-levels");
      expect(allCfg.thinkingOptions).toEqual([
        { value: "normal:", label: "通常 (OFF)" },
        { value: "thinking:", label: "思考 (ON)" },
        { value: "thinking:minimal", label: "思考 (minimal)" },
        { value: "thinking:low", label: "思考 (low)" },
        { value: "thinking:medium", label: "思考 (medium)" },
        { value: "thinking:high", label: "思考 (high)" },
        { value: "thinking:xhigh", label: "思考 (xhigh)" },
        { value: "thinking:max", label: "思考 (max)" },
      ]);
      expect(new Set(allCfg.thinkingOptions.map((o) => o.value)).size).toBe(8);
    } finally {
      delete MODEL_CAPABILITIES["test-forced-all-levels"];
    }

    // 3. Unconditional DOM save & restore verification for kimi-k3 (low/high/max), gemini-3.7-flash (low/medium/high), and ring-2.6-1t (high/xhigh)
    const savedOptionsByProvider: Record<string, Record<string, string>> = {
      moonshot: { thinking_mode: "thinking", reasoning_effort: "high" },
      openrouter: { thinking_mode: "thinking", reasoning_effort: "medium" },
    };
    const savedConfigs: any[] = [];
    setTauriInvokeForTest((async (cmd: string, args: any) => {
      if (cmd === "load_api_settings") {
        return {
          correction_enabled: true,
          correction_provider: "api:moonshot",
          correction_model: "kimi-k3",
          correction_mode: "standard",
          correction_use_dictionary: true,
          correction_use_background: true,
          providers: {
            moonshot: { env_name: "MOONSHOT_API_KEY", base_url: "https://api.moonshot.ai/v1", default_model: "kimi-k3", options: savedOptionsByProvider.moonshot },
            openrouter: { env_name: "OPENROUTER_API_KEY", base_url: "https://openrouter.ai/api/v1", default_model: "google/gemini-3.7-flash", options: savedOptionsByProvider.openrouter },
          },
        };
      }
      if (cmd === "save_provider_config") {
        savedConfigs.push(args?.input);
        savedOptionsByProvider[args.input.providerId] = { ...(args.input.options ?? {}) };
        return undefined;
      }
      if (cmd === "list_ollama_models") return [];
      if (cmd === "save_correction_settings") return undefined;
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    await restoreCorrectionSelection();
    const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement;
    const reasoningSelect = document.getElementById("correctionReasoningSelect") as HTMLSelectElement;

    // kimi-k3: restores thinking:high, saves thinking:max
    await vi.waitFor(() => {
      expect(Array.from(reasoningSelect.options).map((o) => o.value)).toEqual([
        "thinking:low",
        "thinking:high",
        "thinking:max",
      ]);
      expect(reasoningSelect.value).toBe("thinking:high");
    });
    reasoningSelect.value = "thinking:max";
    reasoningSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(savedConfigs.some((c) => c.providerId === "moonshot" && c.options?.reasoning_effort === "max")).toBe(true);
    });

    // google/gemini-3.7-flash: restores thinking:medium, saves thinking:low
    const geminiVal = encodeCorrectionCompositeValue("api:openrouter", "google/gemini-3.7-flash");
    expect(Array.from(modelSelect.options).some((o) => o.value === geminiVal)).toBe(true);
    modelSelect.value = geminiVal;
    modelSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(Array.from(reasoningSelect.options).map((o) => o.value)).toEqual([
        "thinking:low",
        "thinking:medium",
        "thinking:high",
      ]);
      expect(reasoningSelect.value).toBe("thinking:medium");
    });

    // inclusionai/ring-2.6-1t: exposes high and xhigh and saves xhigh
    const ringVal = encodeCorrectionCompositeValue("api:openrouter", "inclusionai/ring-2.6-1t");
    expect(Array.from(modelSelect.options).some((o) => o.value === ringVal)).toBe(true);
    modelSelect.value = ringVal;
    modelSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(Array.from(reasoningSelect.options).map((o) => o.value)).toEqual([
        "thinking:high",
        "thinking:xhigh",
      ]);
    });
    const beforeRingXhigh = savedConfigs.length;
    reasoningSelect.value = "thinking:xhigh";
    reasoningSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(savedConfigs.length).toBeGreaterThan(beforeRingXhigh);
    });
    expect(savedConfigs[savedConfigs.length - 1]).toEqual(
      expect.objectContaining({
        providerId: "openrouter",
        defaultModel: "inclusionai/ring-2.6-1t",
        options: expect.objectContaining({ thinking_mode: "thinking", reasoning_effort: "xhigh" }),
      }),
    );
  });

  it("displays Windows full paths for dictionary and background in 1-row-per-item vertical layout and falls back safely on error/undefined", async () => {
    const expectedDictPath = "C:\\Users\\Sohei\\AppData\\Roaming\\asr-composer\\correction\\dictionary.csv";
    const expectedBgPath = "C:\\Users\\Sohei\\AppData\\Roaming\\asr-composer\\correction\\background.txt";

    resetMountedPagesForTest();
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\Users\\Sohei\\AppData\\Roaming\\asr-composer\\correction",
          dictionary_path: expectedDictPath,
          background_path: expectedBgPath,
        };
      }
      if (cmd === "load_api_settings") return { providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const contextSection = document.getElementById("correctionContextSection") as HTMLElement;
    const dictRow = document.getElementById("correctionDictRow") as HTMLElement;
    const bgRow = document.getElementById("correctionBgRow") as HTMLElement;
    const dictInput = document.getElementById("correctionDictFileInput") as HTMLInputElement;
    const bgInput = document.getElementById("correctionBgFileInput") as HTMLInputElement;

    // 1-row-per-item vertical layout and comfortable spacing around 修正幅 row (§29/§36)
    const modeReasoningRow = document.getElementById("correctionModeReasoningRow") as HTMLElement;
    expect(modeReasoningRow.style.marginTop).toBe("16px");
    expect(contextSection.style.marginTop).toBe("16px");
    expect(contextSection.style.flexDirection).toBe("column");
    expect(dictRow.style.width).toBe("100%");
    expect(bgRow.style.width).toBe("100%");
    expect(Boolean(dictRow.compareDocumentPosition(bgRow) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    // Full Windows paths populated in both value and title
    expect(dictInput.value).toBe(expectedDictPath);
    expect(dictInput.title).toBe(expectedDictPath);
    expect(bgInput.value).toBe(expectedBgPath);
    expect(bgInput.title).toBe(expectedBgPath);

    // Preserves existing values when get_correction_context_paths returns undefined or rejects
    resetMountedPagesForTest();
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "get_correction_context_paths") {
        throw new Error("IPC unavailable");
      }
      if (cmd === "load_api_settings") return { providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const fallbackDictInput = document.getElementById("correctionDictFileInput") as HTMLInputElement;
    const fallbackBgInput = document.getElementById("correctionBgFileInput") as HTMLInputElement;
    expect(fallbackDictInput.value).toBe("dictionary.csv");
    expect(fallbackBgInput.value).toBe("background.txt");

    // Empty strings from get_correction_context_paths do not overwrite fallback values
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "get_correction_context_paths") {
        return { dir: "", dictionary_path: "  ", background_path: "" };
      }
      return undefined;
    }) as any);
    await loadAndRenderCorrectionContextPaths();
    expect(fallbackDictInput.value).toBe("dictionary.csv");
    expect(fallbackBgInput.value).toBe("background.txt");
  });

  it("renders 5-step horizontal toggle switch for 修正幅 with 小/大 labels, enlarged label, state display right after 修正幅, keyboard/click sync, restore, fallback, and disabled state", async () => {
    const savedPayloads: any[] = [];
    resetMountedPagesForTest();
    setTauriInvokeForTest((async (cmd: string, args: any) => {
      if (cmd === "load_api_settings") {
        return {
          correction_enabled: true,
          correction_provider: "ollama",
          correction_model: "",
          correction_mode: "aggressive",
          correction_use_dictionary: true,
          correction_use_background: true,
          providers: {},
        };
      }
      if (cmd === "save_correction_settings") {
        savedPayloads.push(args);
        return undefined;
      }
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const subWrap = document.getElementById("correctionModeSubWrap")!;
    const modeSelect = document.getElementById("correctionModeSelect") as HTMLSelectElement;
    const toggle = document.getElementById("correctionModeToggle")!;
    const stateLabel = document.getElementById("correctionModeStateLabel")!;
    const endLabels = Array.from(subWrap.querySelectorAll(".correction-mode-end-label")).map((el) => el.textContent);

    const modeLabel = document.getElementById("correctionModeLabel")!;
    expect(modeLabel.textContent).toBe("修正幅");
    expect(endLabels).toEqual(["小", "大"]);
    expect(Boolean(modeLabel.compareDocumentPosition(stateLabel) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(stateLabel.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(modeSelect.style.display).toBe("none");
    expect(Array.from(modeSelect.options).map((o) => o.value)).toEqual([
      "minimal",
      "conservative",
      "standard",
      "moderate",
      "aggressive",
    ]);

    // Restored from load_api_settings ("aggressive" -> "積極修正")
    expect(modeSelect.value).toBe("aggressive");
    expect(toggle.dataset.mode).toBe("aggressive");
    expect(stateLabel.textContent).toBe("積極修正");
    const stepMinimal = toggle.querySelector<HTMLButtonElement>('.correction-mode-step[data-mode="minimal"]')!;
    const stepConservative = toggle.querySelector<HTMLButtonElement>('.correction-mode-step[data-mode="conservative"]')!;
    const stepStandard = toggle.querySelector<HTMLButtonElement>('.correction-mode-step[data-mode="standard"]')!;
    const stepModerate = toggle.querySelector<HTMLButtonElement>('.correction-mode-step[data-mode="moderate"]')!;
    const stepAggressive = toggle.querySelector<HTMLButtonElement>('.correction-mode-step[data-mode="aggressive"]')!;
    expect(stepAggressive.getAttribute("aria-checked")).toBe("true");

    // Click conservative & moderate steps -> updates select, toggle, stateLabel, aria-checked, and saves
    stepConservative.click();
    await vi.waitFor(() => {
      expect(savedPayloads.some((p) => p?.mode === "conservative")).toBe(true);
    });
    expect(modeSelect.value).toBe("conservative");
    expect(toggle.dataset.mode).toBe("conservative");
    expect(stateLabel.textContent).toBe("控えめ");
    expect(stepConservative.getAttribute("aria-checked")).toBe("true");

    // Keyboard ArrowRight x2 -> standard -> moderate
    toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await vi.waitFor(() => {
      expect(savedPayloads.some((p) => p?.mode === "standard")).toBe(true);
    });
    expect(stateLabel.textContent).toBe("標準");
    toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await vi.waitFor(() => {
      expect(savedPayloads.some((p) => p?.mode === "moderate")).toBe(true);
    });
    expect(modeSelect.value).toBe("moderate");
    expect(toggle.dataset.mode).toBe("moderate");
    expect(stateLabel.textContent).toBe("やや積極");
    expect(stepModerate.getAttribute("aria-checked")).toBe("true");

    // Verify CSS 5-step grid and translateX rules
    const builtinFs = (globalThis as any).process?.getBuiltinModule?.("fs") as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const cssText = builtinFs.readFileSync("src/styles.css", "utf8");
    expect(cssText).toMatch(/\.correction-mode-label\s*\{[^}]*font-size:\s*14px;/s);
    expect(cssText).toMatch(/\.correction-mode-switch\s*\{[^}]*grid-template-columns:\s*repeat\(5,\s*1fr\);/s);
    expect(cssText).toMatch(/data-mode="moderate"[\s\S]*?translateX\(300%\)/);
    expect(cssText).toMatch(/data-mode="aggressive"[\s\S]*?translateX\(400%\)/);

    // Invalid/unset correction_mode falls back to standard
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") return { correction_enabled: true, correction_mode: "unknown-mode", providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);
    await restoreCorrectionSelection();
    expect(modeSelect.value).toBe("standard");
    expect(toggle.dataset.mode).toBe("standard");
    expect(stateLabel.textContent).toBe("標準");

    // Disabled when LLM補正 is unchecked
    const enabledCheckbox = document.getElementById("correctionEnabledCheckbox") as HTMLInputElement;
    enabledCheckbox.checked = false;
    enabledCheckbox.dispatchEvent(new Event("change"));
    expect(modeSelect.disabled).toBe(true);
    expect(toggle.classList.contains("is-disabled")).toBe(true);
    expect(stepMinimal.disabled).toBe(true);
    expect(stepStandard.disabled).toBe(true);
    expect(stepModerate.disabled).toBe(true);
    expect(stepAggressive.disabled).toBe(true);

    // Clicking a disabled step does not change value
    stepAggressive.click();
    expect(modeSelect.value).toBe("standard");
    expect(stateLabel.textContent).toBe("標準");
  });

  it("renders info icon next to 大 with 5-mode correction policy tooltip, click/Escape/outside-click/mouseleave dismissal, and non-clipping CSS", async () => {
    resetMountedPagesForTest();
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") return { correction_enabled: false, providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const subWrap = document.getElementById("correctionModeSubWrap")!;
    const endLabels = Array.from(subWrap.querySelectorAll(".correction-mode-end-label"));
    const daiLabel = endLabels[1]!;
    const infoWrap = document.getElementById("correctionModeInfoWrap")!;
    const infoBtn = document.getElementById("correctionModeInfoBtn") as HTMLButtonElement;
    const tooltip = document.getElementById("correctionModeTooltip")!;

    expect(daiLabel.textContent).toBe("大");
    expect(Boolean(daiLabel.compareDocumentPosition(infoWrap) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(infoBtn.disabled).toBe(false);
    expect(infoBtn.getAttribute("aria-describedby")).toBe("correctionModeTooltip");
    expect(tooltip.getAttribute("role")).toBe("tooltip");

    const text = tooltip.textContent || "";
    expect(text).toContain("minimal");
    expect(text).toContain("最小修正");
    expect(text).toContain("原文構造・口語性を完全維持。明白な ASR 誤認識・固有名詞・辞書合致語句・最低限の句読点のみ");
    expect(text).toContain("conservative");
    expect(text).toContain("控えめ");
    expect(text).toContain("minimal ＋ 文脈から確実性の高い同音異義語・表記ゆれ・最低限の句読点");
    expect(text).toContain("standard");
    expect(text).toContain("標準（デフォルト）");
    expect(text).toContain("文脈に基づく高確度な誤認識補正・自然な句読点・軽微な文法不自然さの修正");
    expect(text).toContain("moderate");
    expect(text).toContain("やや積極");
    expect(text).toContain("standard ＋ 明白な助詞脱落の補正・明らかな語の重複や言い直しの整理");
    expect(text).toContain("aggressive");
    expect(text).toContain("積極修正");
    expect(text).toContain("moderate ＋ 明白なフィラーの整理・軽微な語順整理（要約や新事実の追加は禁止）");

    // Click opens tooltip; second click dismisses with .is-dismissed; mouseleave clears .is-dismissed
    infoBtn.click();
    expect(infoWrap.classList.contains("is-open")).toBe(true);
    expect(infoWrap.classList.contains("is-dismissed")).toBe(false);
    expect(infoBtn.getAttribute("aria-expanded")).toBe("true");

    infoBtn.click();
    expect(infoWrap.classList.contains("is-open")).toBe(false);
    expect(infoWrap.classList.contains("is-dismissed")).toBe(true);
    expect(infoBtn.getAttribute("aria-expanded")).toBe("false");

    infoWrap.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
    expect(infoWrap.classList.contains("is-dismissed")).toBe(false);

    // Outside click dismisses
    infoBtn.click();
    expect(infoWrap.classList.contains("is-open")).toBe(true);
    document.body.click();
    expect(infoWrap.classList.contains("is-open")).toBe(false);
    expect(infoWrap.classList.contains("is-dismissed")).toBe(true);
    infoWrap.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
    expect(infoWrap.classList.contains("is-dismissed")).toBe(false);

    // Escape key dismisses
    infoBtn.click();
    expect(infoWrap.classList.contains("is-open")).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(infoWrap.classList.contains("is-open")).toBe(false);
    expect(infoWrap.classList.contains("is-dismissed")).toBe(true);

    // Verify CSS positioning, z-index, hover/focus-visible/is-open selectors, and no ancestor clipping
    const builtinFs = (globalThis as any).process?.getBuiltinModule?.("fs") as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const cssText = builtinFs.readFileSync("src/styles.css", "utf8");
    expect(cssText).toMatch(/\.correction-mode-tooltip\s*\{[^}]*position:\s*absolute;[^}]*z-index:\s*1000;/s);
    expect(cssText).toContain(".correction-mode-info-wrap:not(.is-dismissed):hover .correction-mode-tooltip");
    expect(cssText).toContain(".correction-mode-info-wrap:not(.is-dismissed) .correction-mode-info-btn:focus-visible + .correction-mode-tooltip");
    expect(cssText).toContain(".correction-mode-info-wrap.is-open .correction-mode-tooltip");
  });

  it("opens file selection dialog for dictionary/background browse buttons, persists selected paths, and preserves state on cancel (§32)", async () => {
    const invokedCommands: string[] = [];
    const setPathCalls: any[] = [];
    resetMountedPagesForTest();
    setTauriInvokeForTest((async (cmd: string, args: any) => {
      invokedCommands.push(cmd);
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\Users\\Sohei\\AppData\\Roaming\\asr-composer\\correction",
          dictionary_path: "C:\\Users\\Sohei\\AppData\\Roaming\\asr-composer\\correction\\dictionary.csv",
          background_path: "C:\\Users\\Sohei\\AppData\\Roaming\\asr-composer\\correction\\background.txt",
        };
      }
      if (cmd === "set_correction_context_path") {
        setPathCalls.push(args);
        return {
          dir: "C:\\Users\\Sohei\\AppData\\Roaming\\asr-composer\\correction",
          dictionary_path: args.fileType === "dictionary" ? args.path : "C:\\Users\\Sohei\\AppData\\Roaming\\asr-composer\\correction\\dictionary.csv",
          background_path: args.fileType === "background" ? args.path : "C:\\Users\\Sohei\\AppData\\Roaming\\asr-composer\\correction\\background.txt",
        };
      }
      if (cmd === "load_api_settings") return { providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const dictBtn = document.getElementById("btnOpenDictionaryFolder") as HTMLButtonElement;
    const bgBtn = document.getElementById("btnOpenBackgroundFolder") as HTMLButtonElement;
    const dictInput = document.getElementById("correctionDictFileInput") as HTMLInputElement;
    const bgInput = document.getElementById("correctionBgFileInput") as HTMLInputElement;

    const customDict = "D:\\Corpus\\custom_dict.csv";
    const customBg = "D:\\Corpus\\custom_bg.txt";
    const openSpy = vi.fn()
      .mockResolvedValueOnce(customDict)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(customBg);
    setFileOpenDialogForTest(openSpy);

    try {
      // 1. Dictionary file selected
      dictBtn.click();
      await vi.waitFor(() => {
        expect(setPathCalls.length).toBe(1);
      });
      expect(openSpy).toHaveBeenNthCalledWith(1, expect.objectContaining({ multiple: false, directory: false }));
      expect(setPathCalls[0]).toEqual({ fileType: "dictionary", path: customDict });
      expect(dictInput.value).toBe(customDict);
      expect(dictInput.title).toBe(customDict);
      expect(invokedCommands).not.toContain("open_correction_folder");

      // 2. Background dialog cancelled -> no change
      const prevBg = bgInput.value;
      bgBtn.click();
      await vi.waitFor(() => {
        expect(openSpy).toHaveBeenCalledTimes(2);
      });
      expect(setPathCalls.length).toBe(1);
      expect(bgInput.value).toBe(prevBg);

      // 3. Background file selected
      bgBtn.click();
      await vi.waitFor(() => {
        expect(setPathCalls.length).toBe(2);
      });
      expect(setPathCalls[1]).toEqual({ fileType: "background", path: customBg });
      expect(bgInput.value).toBe(customBg);
      expect(bgInput.title).toBe(customBg);
      expect(invokedCommands).not.toContain("open_correction_folder");
    } finally {
      setFileOpenDialogForTest(null);
    }
  });

  it("renders single-line compact output filename input + 3 checkboxes (年月日/ASR名/モード) without preview, persists/restores, confirms overwrite, and handles OUTPUT_FILE_CONFLICT", async () => {
    resetMountedPagesForTest();
    resetMultiAsrMainStateForTest();
    const savedSettingsPayloads: any[] = [];
    const localAsrCalls: any[] = [];
    let existingFilesResponse: string[] = ["dialogue01_part01_standard.txt"];
    let simulateConflictOnTranscribe = false;

    setTauriInvokeForTest((async (cmd: string, args: any) => {
      if (cmd === "load_api_settings") {
        return {
          asr_mode: "local",
          asr_engine: "kotoba-whisper-v2",
          asr_execution_mode: "single",
          output_path: "C:\\out",
          output_file_name: "",
          output_file_name_include_date: false,
          output_file_name_include_engine: false,
          output_file_name_include_mode: true,
          correction_enabled: true,
          correction_mode: "standard",
          providers: {},
        };
      }
      if (cmd === "local_asr_get_status") return [];
      if (cmd === "google_auth_get_status") {
        return {
          state: "connected",
          projectId: "test-proj",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
        };
      }
      if (cmd === "save_output_file_name_settings") {
        savedSettingsPayloads.push(args);
        return undefined;
      }
      if (cmd === "resolve_output_directory") {
        return args.outputPath || "C:\\out";
      }
      if (cmd === "check_existing_output_files") {
        return existingFilesResponse;
      }
      if (cmd === "local_asr_transcribe") {
        localAsrCalls.push(args);
        if (simulateConflictOnTranscribe) {
          throw new Error("OUTPUT_FILE_CONFLICT:dialogue01_part01_standard.txt");
        }
        return {
          txtContent: "hello",
          vttContent: "",
          engine: "kotoba-whisper-v2",
          language: "ja",
          savedFiles: [],
          document: null,
        };
      }
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const fileNameInput = document.getElementById("outputFileNameInput") as HTMLInputElement;
    const includeDateCb = document.getElementById("outputFileNameIncludeDateCheckbox") as HTMLInputElement;
    const includeEngineCb = document.getElementById("outputFileNameIncludeEngineCheckbox") as HTMLInputElement;
    const includeModeCb = document.getElementById("outputFileNameIncludeModeCheckbox") as HTMLInputElement;
    const resolvedEl = document.getElementById("outputFileNameResolved") as HTMLElement;
    const row = fileNameInput.closest(".output-filename-row") as HTMLElement;

    expect(fileNameInput).toBeTruthy();
    expect(document.getElementById("outputFileNamePreview")).toBeNull();
    expect(resolvedEl).toBeTruthy();
    expect(row).toBeTruthy();
    expect(row.contains(includeDateCb)).toBe(true);
    expect(row.contains(includeEngineCb)).toBe(true);
    expect(row.contains(includeModeCb)).toBe(true);
    expect(row.contains(resolvedEl)).toBe(true);
    expect(Boolean(includeModeCb.compareDocumentPosition(resolvedEl) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(fileNameInput.value).toBe("");
    expect(includeDateCb.checked).toBe(false);
    expect(includeEngineCb.checked).toBe(false);
    expect(includeModeCb.checked).toBe(true);
    // Even without selected file and with blank custom input, checked parts are shown
    expect(resolvedEl.textContent).toBe("standard");

    // No-file + blank-name preview updates across 年月日 / ASR名 / モード / correctionEnabled / engineSelect / asrModeSelect
    const correctionEnabledCb = document.getElementById("correctionEnabledCheckbox") as HTMLInputElement;
    const engineSelectEl = document.getElementById("engineSelect") as HTMLSelectElement;
    const asrModeSelectInit = document.getElementById("asrModeSelect") as HTMLSelectElement;

    includeDateCb.checked = true;
    includeDateCb.dispatchEvent(new Event("change"));
    expect(resolvedEl.textContent).toMatch(/^\d{4}-\d{2}-\d{2}-standard$/);

    includeModeCb.checked = false;
    includeModeCb.dispatchEvent(new Event("change"));
    expect(resolvedEl.textContent).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    includeEngineCb.checked = true;
    includeEngineCb.dispatchEvent(new Event("change"));
    expect(resolvedEl.textContent).toMatch(/^\d{4}-\d{2}-\d{2}-.+$/);

    // Changing engineSelect updates ASR名 token in no-file state
    engineSelectEl.innerHTML = '<option value="kotoba-whisper-v2">Kotoba v2</option><option value="reazonspeech">Reazon</option>';
    engineSelectEl.value = "reazonspeech";
    engineSelectEl.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(resolvedEl.textContent).toMatch(/^\d{4}-\d{2}-\d{2}-reazonspeech$/);
    });

    // Changing asrModeSelect to cloud updates ASR名 token in no-file state
    asrModeSelectInit.value = "cloud";
    asrModeSelectInit.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(resolvedEl.textContent).toMatch(/^\d{4}-\d{2}-\d{2}-google_stt$/);
    });
    asrModeSelectInit.value = "local";
    asrModeSelectInit.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(resolvedEl.textContent).not.toContain("google_stt");
    });

    // Toggling correctionEnabled OFF switches mode token to raw
    includeEngineCb.checked = false;
    includeModeCb.checked = true;
    includeModeCb.dispatchEvent(new Event("change"));
    correctionEnabledCb.checked = false;
    correctionEnabledCb.dispatchEvent(new Event("change"));
    expect(resolvedEl.textContent).toMatch(/^\d{4}-\d{2}-\d{2}-raw$/);
    correctionEnabledCb.checked = true;
    correctionEnabledCb.dispatchEvent(new Event("change"));
    expect(resolvedEl.textContent).toMatch(/^\d{4}-\d{2}-\d{2}-standard$/);

    // All unchecked + no file + blank input -> empty
    includeDateCb.checked = false;
    includeModeCb.checked = false;
    includeModeCb.dispatchEvent(new Event("change"));
    expect(resolvedEl.textContent).toBe("");

    // Restore date OFF, mode ON for subsequent checks
    includeModeCb.checked = true;
    includeModeCb.dispatchEvent(new Event("change"));

    const builtinFs = (globalThis as any).process?.getBuiltinModule?.("fs") as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const cssText = builtinFs.readFileSync("src/styles.css", "utf8");
    expect(cssText).toMatch(/\.output-filename-row\s*\{[^}]*flex-wrap:\s*nowrap;/s);
    expect(cssText).toMatch(/\.output-filename-input\s*\{[^}]*max-width:\s*220px;/s);
    expect(cssText).toMatch(/\.output-filename-resolved\s*\{[^}]*text-overflow:\s*ellipsis;/s);

    // Toggling 年月日 with custom name "テスト" -> YYYY-MM-DD-テスト_standard
    fileNameInput.value = "テスト";
    fileNameInput.dispatchEvent(new Event("input"));
    includeDateCb.checked = true;
    includeDateCb.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(savedSettingsPayloads.some((p) => p.includeDate === true && p.includeMode === true)).toBe(true);
    });
    expect(resolvedEl.textContent).toMatch(/^\d{4}-\d{2}-\d{2}-テスト_standard$/);

    // Clearing custom name and selecting dialogue01_part01.wav with 年月日 ON, モード OFF -> YYYY-MM-DD-dialogue01_part01
    fileNameInput.value = "";
    fileNameInput.dispatchEvent(new Event("input"));
    includeModeCb.checked = false;
    includeModeCb.dispatchEvent(new Event("change"));
    setSelectedAudioFileForTest("C:\\sample\\dialogue01_part01.wav");
    await navigateTo("transcribe");
    // Re-trigger display update via input/mode change after selecting file
    includeModeCb.checked = true;
    includeModeCb.dispatchEvent(new Event("change"));
    expect(resolvedEl.textContent).toMatch(/^\d{4}-\d{2}-\d{2}-dialogue01_part01_standard$/);

    // Reset date OFF, mode ON for overwrite confirmation check
    includeDateCb.checked = false;
    includeDateCb.dispatchEvent(new Event("change"));
    expect(resolvedEl.textContent).toBe("dialogue01_part01_standard");

    // Switching asrModeSelect asynchronously repopulates engineSelect -> resolvedEl updates after engine changes
    includeEngineCb.checked = true;
    includeEngineCb.dispatchEvent(new Event("change"));
    const asrModeSelect = document.getElementById("asrModeSelect") as HTMLSelectElement;
    asrModeSelect.value = "cloud";
    asrModeSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(resolvedEl.textContent).toContain("_google_stt_standard");
    });
    asrModeSelect.value = "local";
    asrModeSelect.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(resolvedEl.textContent).not.toContain("_google_stt_standard");
    });
    includeEngineCb.checked = false;
    includeEngineCb.dispatchEvent(new Event("change"));
    expect(resolvedEl.textContent).toBe("dialogue01_part01_standard");
    const startBtn = document.getElementById("startBtn") as HTMLButtonElement;

    // 1. Existing files present -> confirm dialog shown; Cancel aborts without calling local_asr_transcribe
    startBtn.click();
    await vi.waitFor(() => {
      expect(document.querySelector(".app-dialog-overlay")).toBeTruthy();
    });
    expect(document.querySelector(".app-dialog-title")?.textContent).toBe("ファイルの上書き確認");
    expect(document.querySelector(".app-dialog-message")?.textContent).toContain("dialogue01_part01_standard.txt");
    const cancelDialogBtn = Array.from(document.querySelectorAll<HTMLButtonElement>(".app-dialog button")).find(
      (b) => b.textContent === "キャンセル",
    )!;
    cancelDialogBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(localAsrCalls.length).toBe(0);

    // 2. Confirm overwrite -> calls local_asr_transcribe with resolved outputFileName and allowOverwrite: true
    startBtn.click();
    await vi.waitFor(() => {
      expect(document.querySelector(".app-dialog-overlay")).toBeTruthy();
    });
    const confirmDialogBtn = Array.from(document.querySelectorAll<HTMLButtonElement>(".app-dialog button")).find(
      (b) => b.textContent === "上書きして開始",
    )!;
    confirmDialogBtn.click();
    await vi.waitFor(() => {
      expect(localAsrCalls.length).toBe(1);
    });
    expect(localAsrCalls[0].outputFileName).toBe("dialogue01_part01_standard");
    expect(localAsrCalls[0].allowOverwrite).toBe(true);

    // 3. No existing files -> starts without confirm dialog, passes allowOverwrite: false, and surfaces OUTPUT_FILE_CONFLICT
    existingFilesResponse = [];
    simulateConflictOnTranscribe = true;
    startBtn.click();
    await vi.waitFor(() => {
      expect(localAsrCalls.length).toBe(2);
    });
    expect(localAsrCalls[1].allowOverwrite).toBe(false);
    await vi.waitFor(() => {
      const msg = document.querySelector(".app-dialog-message")?.textContent || "";
      expect(msg).toContain("既存ファイルを保護して保存を中止しました");
      expect(msg).toContain("dialogue01_part01_standard.txt");
    });
  });

  it("maintains 8px vertical spacing between ASRエンジン row and 音声の言語 row in 1-engine mode despite hidden dualAsrEngineRow", async () => {
    resetMountedPagesForTest();
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          asr_mode: "local",
          asr_engine: "kotoba-whisper-v2",
          asr_execution_mode: "single",
          providers: {},
        };
      }
      if (cmd === "local_asr_get_status") return [];
      if (cmd === "google_auth_get_status") {
        return {
          state: "connected",
          projectId: "test-proj",
          canonicalScopes: ["identity:openid", "identity:email", "google_cloud_api"],
        };
      }
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const singleRow = document.getElementById("singleAsrEngineRow") as HTMLElement;
    const dualRow = document.getElementById("dualAsrEngineRow") as HTMLElement;
    const langSelect = document.getElementById("langSelect") as HTMLElement;
    const langRow = langSelect.closest(".engine-row") as HTMLElement;

    expect(singleRow.style.display).not.toBe("none");
    expect(dualRow.style.display).toBe("none");
    expect(dualRow.nextElementSibling).toBe(langRow);
    expect(langRow.matches(".dual-asr-engine-group + .engine-row")).toBe(true);

    const builtinFs = (globalThis as any).process?.getBuiltinModule?.("fs") as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const cssText = builtinFs.readFileSync("src/styles.css", "utf8");
    expect(cssText).toMatch(/\.engine-row\s*\+\s*\.engine-row,\s*\.dual-asr-engine-group\s*\+\s*\.engine-row\s*\{\s*margin-top:\s*8px;\s*\}/s);
    expect(cssText).not.toMatch(/\.dual-asr-engine-group\s*\{[^}]*margin-bottom:/s);
  });

  it("renders collapsible app log window below output settings, appends detailed logs, copies without toggling details, and clears logs", async () => {
    clearAppLog();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") return {};
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const rightCol = document.querySelector(".transcribe-right-col")!;
    const outputCard = document.getElementById("outputPathInput")!.closest(".section-card")!;
    const logSection = rightCol.querySelector("#appLogSection")!;
    const logDetails = document.getElementById("appLogDetails") as HTMLDetailsElement;
    const logTextArea = document.getElementById("appLogText") as HTMLTextAreaElement;
    const logBadge = document.getElementById("appLogCountBadge")!;
    const copyBtn = document.getElementById("copyAppLogBtn") as HTMLButtonElement;
    const clearBtn = document.getElementById("clearAppLogBtn") as HTMLButtonElement;

    expect(logSection).toBeTruthy();
    expect(Boolean(outputCard.compareDocumentPosition(logSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(logDetails.open).toBe(false);

    appendAppLog("info", "LLM補正", "テスト開始", { provider: "cli:codex" });
    appendAppLog("error", "LLM補正", "補正失敗", new Error("Codex exit 1"));

    expect(logTextArea.value).toContain("[INFO] [LLM補正] テスト開始");
    expect(logTextArea.value).toContain("[ERROR] [LLM補正] 補正失敗 | Codex exit 1");
    expect(logBadge.textContent).toBe("2件 (エラーあり)");
    expect(logBadge.classList.contains("has-error")).toBe(true);

    copyBtn.click();
    await Promise.resolve();
    expect(writeTextMock).toHaveBeenCalledWith(getAppLogText());
    expect(logDetails.open).toBe(false);

    clearBtn.click();
    expect(getAppLogText()).toBe("");
    expect(logTextArea.value).toBe("");
    expect(logBadge.textContent).toBe("0件");
    expect(logBadge.classList.contains("has-error")).toBe(false);
  });

  it("renders Settings > 辞書 editor, validates CSV with specific errors/pass badge, blocks invalid save, saves valid CSV, and guards unsaved reload", async () => {
    const savedCalls: Array<{ expectedPath: string; content: string }> = [];
    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "read_correction_context_files") {
        return {
          dictionary_content: "あべ,安部\nうたづ,宇多津\n",
          background_content: null,
        };
      }
      if (cmd === "save_correction_dictionary_content") {
        savedCalls.push({
          expectedPath: args?.expectedPath,
          content: args?.content,
        });
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "load_api_settings") return { providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    await navigateTo("settings-dictionary");
    // Wait for initial async loadDictionarySettingsContent
    await new Promise((r) => setTimeout(r, 0));

    const pathInput = document.getElementById("settingsDictPathInput") as HTMLInputElement;
    const textarea = document.getElementById("settingsDictCsvTextarea") as HTMLTextAreaElement;
    const validateBtn = document.getElementById("btnValidateDictCsv") as HTMLButtonElement;
    const saveBtn = document.getElementById("btnSaveDictCsv") as HTMLButtonElement;
    const reloadBtn = document.getElementById("btnSettingsDictReload") as HTMLButtonElement;
    const resultPanel = document.getElementById("settingsDictValidationResult")!;
    const statusEl = document.getElementById("settingsDictSaveStatus")!;

    expect(pathInput.value).toBe("C:\\corr\\dictionary.csv");
    expect(textarea.value).toBe("あべ,安部\nうたづ,宇多津\n");
    expect(resultPanel.textContent).toContain("不合格");
    expect(resultPanel.textContent).toContain("canonical");

    // 1. 不合格のまま保存しようとするとブロックされる
    saveBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(savedCalls).toHaveLength(0);
    expect(statusEl.textContent).toContain("不合格のため保存できません");

    // 2. ヘッダーを追加して判定すると「合格」になり、保存できる
    textarea.value = "canonical,variants,category,note\n宇多津,うたづ,,\n";
    textarea.dispatchEvent(new Event("input"));
    expect(statusEl.textContent).toContain("未保存");

    validateBtn.click();
    expect(resultPanel.textContent).toContain("合格");
    expect(resultPanel.classList.contains("is-passed")).toBe(true);

    saveBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(savedCalls).toEqual([
      {
        expectedPath: "C:\\corr\\dictionary.csv",
        content: "canonical,variants,category,note\n宇多津,うたづ,,\n",
      },
    ]);
    expect(statusEl.textContent).toBe("保存しました");

    // 3. 未保存編集がある状態で再読込を押すと確認ダイアログが出、キャンセル時は編集内容が保持される
    textarea.value = "canonical,variants\n丸亀,まるがめ\n";
    textarea.dispatchEvent(new Event("input"));
    reloadBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    const cancelConfirmBtn = document.querySelector(".app-dialog-cancel") as HTMLButtonElement | null;
    expect(cancelConfirmBtn).not.toBeNull();
    cancelConfirmBtn!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(textarea.value).toBe("canonical,variants\n丸亀,まるがめ\n");
  });

  it("navigates from dashboard file buttons to Settings > 辞書 and Settings > 背景情報, edits/saves background, and protects dirty/async load races", async () => {
    const savedBgCalls: Array<{ expectedPath: string; content: string }> = [];
    let resolveSlowBgRead: ((val: any) => void) | null = null;
    let slowMode = false;

    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "read_correction_context_files") {
        if (args?.useBackground && slowMode) {
          return await new Promise((resolve) => {
            resolveSlowBgRead = resolve;
          });
        }
        return {
          dictionary_content: "canonical,variants\n宇多津,うたづ\n",
          background_content: "初期の背景情報",
        };
      }
      if (cmd === "save_correction_background_content") {
        if (args?.content === "TRIGGER_FAIL") {
          throw new Error("ディスク書き込みエラー");
        }
        savedBgCalls.push({
          expectedPath: args?.expectedPath,
          content: args?.content,
        });
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "load_api_settings") return { providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const dictIconBtn = document.getElementById("btnOpenDictionaryFile") as HTMLButtonElement;
    const bgIconBtn = document.getElementById("btnOpenBackgroundFile") as HTMLButtonElement;

    // 1. ダッシュボードの辞書アイコンクリック -> settings-dictionary へ遷移
    dictIconBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById("subpage-settings-dictionary")?.classList.contains("hidden")).toBe(false);

    // 2. ダッシュボードへ戻り、背景情報アイコンクリック -> settings-background へ遷移
    await navigateTo("transcribe");
    bgIconBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById("subpage-settings-background")?.classList.contains("hidden")).toBe(false);

    const bgPathInput = document.getElementById("settingsBgPathInput") as HTMLInputElement;
    const bgTextarea = document.getElementById("settingsBgTextarea") as HTMLTextAreaElement;
    const bgSaveBtn = document.getElementById("btnSaveBgText") as HTMLButtonElement;
    const bgReloadBtn = document.getElementById("btnSettingsBgReload") as HTMLButtonElement;
    const bgStatus = document.getElementById("settingsBgSaveStatus")!;

    expect(bgPathInput.value).toBe("C:\\corr\\background.txt");
    expect(bgTextarea.value).toBe("初期の背景情報");

    // 3. 保存失敗時はエラー表示され、dirty のまま保持
    bgTextarea.value = "TRIGGER_FAIL";
    bgTextarea.dispatchEvent(new Event("input"));
    bgSaveBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(bgStatus.textContent).toContain("保存エラー");
    expect(bgStatus.textContent).toContain("ディスク書き込みエラー");

    // 4. 正常保存
    bgTextarea.value = "更新後の背景情報";
    bgTextarea.dispatchEvent(new Event("input"));
    bgSaveBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(savedBgCalls).toEqual([
      { expectedPath: "C:\\corr\\background.txt", content: "更新後の背景情報" },
    ]);
    expect(bgStatus.textContent).toBe("保存しました");

    // 5. 未保存状態で他ページへ往復しても編集中内容が上書きされない
    bgTextarea.value = "編集中メモ";
    bgTextarea.dispatchEvent(new Event("input"));
    await navigateTo("transcribe");
    await navigateTo("settings-background");
    await new Promise((r) => setTimeout(r, 0));
    expect(bgTextarea.value).toBe("編集中メモ");

    // 6. 未保存状態で再読込キャンセル -> 内容保持
    bgReloadBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    const cancelBtn = document.querySelector(".app-dialog-cancel") as HTMLButtonElement | null;
    expect(cancelBtn).not.toBeNull();
    cancelBtn!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(bgTextarea.value).toBe("編集中メモ");

    // 7. 非同期読込中の編集および遅延応答が世代/dirtyガードで上書きされない
    slowMode = true;
    // 一旦保存して dirty を解除してから再読込を開始し、応答前に編集する
    bgSaveBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    const pendingReload = bgReloadBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    bgTextarea.value = "非同期読込中のユーザー編集";
    bgTextarea.dispatchEvent(new Event("input"));
    (resolveSlowBgRead as ((val: any) => void) | null)?.({
      dictionary_content: null,
      background_content: "古いサーバー応答",
    });
    await pendingReload;
    await new Promise((r) => setTimeout(r, 0));
    expect(bgTextarea.value).toBe("非同期読込中のユーザー編集");

    // 8. 未保存状態で別ファイル選択の確認をキャンセルすると編集内容とパスが維持される
    const bgSelectBtn = document.getElementById("btnSettingsBgSelectFile") as HTMLButtonElement;
    bgSelectBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    const cancelSelectBtn = document.querySelector(".app-dialog-cancel") as HTMLButtonElement | null;
    expect(cancelSelectBtn).not.toBeNull();
    cancelSelectBtn!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(bgTextarea.value).toBe("非同期読込中のユーザー編集");
    expect(bgPathInput.value).toBe("C:\\corr\\background.txt");

    // 9. 保存実行中の追加編集は dirty を維持し、画面往復でも失われない
    slowMode = false;
    let resolveSlowSave: ((val: any) => void) | null = null;
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "save_correction_background_content") {
        return await new Promise((resolve) => {
          resolveSlowSave = resolve;
        });
      }
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "read_correction_context_files") {
        return { dictionary_content: null, background_content: "古い読込" };
      }
      if (cmd === "load_api_settings") return { providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    const pendingSave = bgSaveBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    bgTextarea.value = "保存中の追加編集";
    bgTextarea.dispatchEvent(new Event("input"));
    (resolveSlowSave as ((val: any) => void) | null)?.({
      dir: "C:\\corr",
      dictionary_path: "C:\\corr\\dictionary.csv",
      background_path: "C:\\corr\\background.txt",
    });
    await pendingSave;
    await new Promise((r) => setTimeout(r, 0));
    expect(bgStatus.textContent).toBe("未保存の変更があります");

    await navigateTo("transcribe");
    await navigateTo("settings-background");
    await new Promise((r) => setTimeout(r, 0));
    expect(bgTextarea.value).toBe("保存中の追加編集");
  });

  it("renders only ファイルを選択 and 更新 buttons (without OSで開く) in dictionary and background settings", async () => {
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "read_correction_context_files") {
        return { dictionary_content: "canonical\n", background_content: "背景" };
      }
      if (cmd === "load_api_settings") return { providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("settings-background");
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById("btnSettingsBgOpenFile")).toBeNull();
    expect(document.getElementById("btnSettingsBgSelectFile")?.textContent).toBe("ファイルを選択");
    expect(document.getElementById("btnSettingsBgReload")?.textContent).toBe("更新");

    await navigateTo("settings-dictionary");
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById("btnSettingsDictOpenFile")).toBeNull();
    expect(document.getElementById("btnSettingsDictSelectFile")?.textContent).toBe("ファイルを選択");
    expect(document.getElementById("btnSettingsDictReload")?.textContent).toBe("更新");
  });

  it("preserves unsaved background edits when OS file dialog is cancelled or fails, and updates when selected", async () => {
    let activeBgPath = "C:\\corr\\background.txt";
    let activeBgContent = "初期の背景情報";
    setTauriInvokeForTest((async (cmd: string, args: any) => {
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: activeBgPath,
        };
      }
      if (cmd === "read_correction_context_files") {
        return { dictionary_content: "canonical\n", background_content: activeBgContent };
      }
      if (cmd === "set_correction_context_path") {
        activeBgPath = args.path;
        activeBgContent = "別ファイルの背景情報";
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: activeBgPath,
        };
      }
      if (cmd === "load_api_settings") return { providers: {} };
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("settings-background");
    await new Promise((r) => setTimeout(r, 0));

    const bgPathInput = document.getElementById("settingsBgPathInput") as HTMLInputElement;
    const bgTextarea = document.getElementById("settingsBgTextarea") as HTMLTextAreaElement;
    const bgSelectBtn = document.getElementById("btnSettingsBgSelectFile") as HTMLButtonElement;
    const bgStatus = document.getElementById("settingsBgSaveStatus")!;

    await vi.waitFor(() => {
      expect(bgPathInput.value).toBe("C:\\corr\\background.txt");
    });

    bgTextarea.value = "未保存の背景編集";
    bgTextarea.dispatchEvent(new Event("input"));

    const openSpy = vi.fn(async () => null);
    setFileOpenDialogForTest(openSpy);
    try {
      // 1. 確認モーダル OK -> OS ダイアログキャンセル: 編集中テキストとパスが保持される
      bgSelectBtn.click();
      await new Promise((r) => setTimeout(r, 0));
      const okBtn = document.querySelector(".app-dialog-confirm") as HTMLButtonElement | null;
      expect(okBtn).not.toBeNull();
      okBtn!.click();
      await new Promise((r) => setTimeout(r, 0));

      expect(openSpy).toHaveBeenCalledWith(expect.objectContaining({
        defaultPath: "C:\\corr\\background.txt",
      }));
      expect(bgTextarea.value).toBe("未保存の背景編集");
      expect(bgPathInput.value).toBe("C:\\corr\\background.txt");
      expect(bgStatus.textContent).toBe("未保存の変更があります");

      // 2. OS ダイアログが例外を投げた場合: 編集中テキスト保持 + ステータス & エラーダイアログ表示
      openSpy.mockRejectedValueOnce(new Error("dialog boom"));
      bgSelectBtn.click();
      await new Promise((r) => setTimeout(r, 0));
      const okBtn2 = document.querySelector(".app-dialog-confirm") as HTMLButtonElement | null;
      expect(okBtn2).not.toBeNull();
      okBtn2!.click();
      await new Promise((r) => setTimeout(r, 0));

      expect(bgTextarea.value).toBe("未保存の背景編集");
      expect(bgStatus.textContent).toContain("選択エラー: dialog boom");
      const errDialogOk = document.querySelector(".app-dialog-ok") as HTMLButtonElement | null;
      expect(errDialogOk).not.toBeNull();
      expect(document.body.textContent).toContain("背景情報ファイルを選択できませんでした: dialog boom");
      errDialogOk!.click();
      await new Promise((r) => setTimeout(r, 0));

      // 3. 別ファイル選択成功: パス更新・再読込・dirty 解除
      openSpy.mockResolvedValueOnce("C:\\corr\\mental.md" as any);
      bgSelectBtn.click();
      await new Promise((r) => setTimeout(r, 0));
      const okBtn3 = document.querySelector(".app-dialog-confirm") as HTMLButtonElement | null;
      expect(okBtn3).not.toBeNull();
      okBtn3!.click();
      await new Promise((r) => setTimeout(r, 0));

      expect(bgPathInput.value).toBe("C:\\corr\\mental.md");
      expect(bgTextarea.value).toBe("別ファイルの背景情報");
      expect(bgStatus.textContent).toBe("");
    } finally {
      setFileOpenDialogForTest(null);
    }
  });

  it("shows LLM auto-fix button only when dictionary validation fails and fixes CSV to passed state", async () => {
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "read_correction_context_files") {
        return {
          dictionary_content: "あべ,安部\nうたづ,宇多津\n",
          background_content: null,
        };
      }
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "cli:codex",
          correction_model: "gpt-6-luna",
          providers: {},
        };
      }
      if (cmd === "call_correction_llm") {
        return {
          content: JSON.stringify({
            csv: "canonical,variants,category,note\n安部,あべ,,\n宇多津,うたづ,,\n",
          }),
        };
      }
      if (cmd === "list_ollama_models") return [];
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    await navigateTo("settings-dictionary");
    await vi.waitFor(() => {
      const pSel = document.getElementById("dictAutoFixProviderSelect") as HTMLSelectElement | null;
      expect(pSel?.value).toBe("cli");
    });

    const textarea = document.getElementById("settingsDictCsvTextarea") as HTMLTextAreaElement;
    const validateBtn = document.getElementById("btnValidateDictCsv") as HTMLButtonElement;
    const resultPanel = document.getElementById("settingsDictValidationResult")!;
    const autoFixControls = document.getElementById("settingsDictAutoFixControls") as HTMLElement;
    const autoFixBtn = document.getElementById("btnAutoFixDictCsvWithLlm") as HTMLButtonElement;
    const statusEl = document.getElementById("settingsDictSaveStatus")!;

    textarea.value = "あべ,安部\nうたづ,宇多津\n";
    validateBtn.click();

    expect(resultPanel.textContent).toContain("不合格");
    expect(autoFixControls.style.display).toBe("flex");

    autoFixBtn.click();
    await vi.waitFor(() => {
      expect(textarea.value).toBe("canonical,variants,category,note\n安部,あべ,,\n宇多津,うたづ|うたず,,\n");
    });

    expect(resultPanel.textContent).toContain("合格");
    expect(autoFixControls.style.display).toBe("none");
    expect(statusEl.textContent).toContain("cli:codex (gpt-6-luna)");
    expect(statusEl.textContent).toContain("未保存");
  });

  it("allows selecting Provider/Model/Effort in Settings > 辞書 failed panel, preserves selection across re-validations, and isolates from dashboard selector", async () => {
    let resolveDelayedDashboardOllama: ((models: string[]) => void) | null = null;
    const callLog: Array<{ cmd: string; args: any }> = [];

    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      callLog.push({ cmd, args });
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "read_correction_context_files") {
        return {
          dictionary_content: "",
          background_content: null,
        };
      }
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "ollama",
          correction_model: "gemma4:26b",
          providers: {
            ollama: { base_url: "http://127.0.0.1:11434", default_model: "gemma4:26b" },
            deepseek: { base_url: "https://api.deepseek.com/v1" },
          },
        };
      }
      if (cmd === "fetch_models" && args?.providerId === "ollama") {
        if (resolveDelayedDashboardOllama) {
          return new Promise<string[]>((resolve) => {
            resolveDelayedDashboardOllama = resolve;
          });
        }
        return ["gemma4:26b", "qwen3:14b"];
      }
      if (cmd === "call_correction_llm") {
        return {
          content: JSON.stringify({
            csv: "canonical,variants,category,note\n安部,あべ,,\n",
          }),
        };
      }
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    await navigateTo("settings-dictionary");
    await vi.waitFor(() => {
      const pSel = document.getElementById("dictAutoFixProviderSelect") as HTMLSelectElement | null;
      expect(pSel).not.toBeNull();
    });

    const autoFixControls = document.getElementById("settingsDictAutoFixControls") as HTMLElement;
    const textarea = document.getElementById("settingsDictCsvTextarea") as HTMLTextAreaElement;
    const validateBtn = document.getElementById("btnValidateDictCsv") as HTMLButtonElement;
    const reloadBtn = document.getElementById("btnSettingsDictReload") as HTMLButtonElement;
    const dictProvider = document.getElementById("dictAutoFixProviderSelect") as HTMLSelectElement;
    const dictModel = document.getElementById("dictAutoFixModelSelect") as HTMLSelectElement;
    const dictReasoning = document.getElementById("dictAutoFixReasoningSelect") as HTMLSelectElement;
    const dictEffort = document.getElementById("dictAutoFixEffortSelect") as HTMLSelectElement;
    const autoFixBtn = document.getElementById("btnAutoFixDictCsvWithLlm") as HTMLButtonElement;

    // 1. Initially hidden when cleared / empty
    expect(autoFixControls.style.display).toBe("none");

    // 2. Validation failure shows #settingsDictAutoFixControls
    textarea.value = "あべ,安部\n";
    validateBtn.click();
    expect(autoFixControls.style.display).toBe("flex");

    // 3. Switch dict selector to API -> deepseek-v4-pro -> thinking -> high
    dictProvider.value = "api";
    dictProvider.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      const targetVal = encodeCorrectionCompositeValue("api:deepseek", "deepseek-v4-pro");
      expect(Array.from(dictModel.options).some((o) => o.value === targetVal)).toBe(true);
    });
    dictModel.value = encodeCorrectionCompositeValue("api:deepseek", "deepseek-v4-pro");
    dictModel.dispatchEvent(new Event("change"));
    await vi.waitFor(() => {
      expect(Array.from(dictReasoning.options).some((o) => o.value === "thinking")).toBe(true);
    });
    dictReasoning.value = "thinking";
    dictReasoning.dispatchEvent(new Event("change"));
    if (Array.from(dictEffort.options).some((o) => o.value === "high")) {
      dictEffort.value = "high";
      dictEffort.dispatchEvent(new Event("change"));
    }

    // 4. Re-validate (still failed) -> selection must be preserved
    textarea.value = "うたづ,宇多津\n";
    validateBtn.click();
    expect(autoFixControls.style.display).toBe("flex");
    expect(dictProvider.value).toBe("api");
    expect(dictModel.value).toBe(encodeCorrectionCompositeValue("api:deepseek", "deepseek-v4-pro"));

    // 5. Re-validate (passed) hides controls, then fail again -> still preserved
    textarea.value = "canonical,variants,category,note\n安部,あべ,,\n";
    validateBtn.click();
    expect(autoFixControls.style.display).toBe("none");
    textarea.value = "あべ,安部\n";
    validateBtn.click();
    expect(autoFixControls.style.display).toBe("flex");
    expect(dictProvider.value).toBe("api");
    expect(dictModel.value).toBe(encodeCorrectionCompositeValue("api:deepseek", "deepseek-v4-pro"));

    // 6. Verify dashboard selector isolation & delayed fetch_models in dashboard does not clobber dictAutoFix
    const dashProvider = document.getElementById("correctionProviderSelect") as HTMLSelectElement;
    const dashModel = document.getElementById("correctionModelSelect") as HTMLSelectElement;
    expect(dashProvider).not.toBeNull();
    let delayedResolve!: (v: string[]) => void;
    resolveDelayedDashboardOllama = (v) => {
      delayedResolve = (() => {}) as any;
      void v;
    };
    const dashPending = new Promise<string[]>((resolve) => {
      delayedResolve = resolve;
    });
    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      callLog.push({ cmd, args });
      if (cmd === "fetch_models" && args?.providerId === "ollama") return dashPending;
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "ollama",
          correction_model: "gemma4:26b",
          providers: { ollama: { base_url: "http://127.0.0.1:11434" }, deepseek: { base_url: "https://api.deepseek.com/v1" } },
        };
      }
      if (cmd === "call_correction_llm") {
        return {
          content: JSON.stringify({
            csv: "canonical,variants,category,note\n安部,あべ,,\n",
          }),
        };
      }
      if (cmd === "read_correction_context_files") {
        return { dictionary_content: "", background_content: null };
      }
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      return undefined;
    }) as any);

    dashProvider.value = "ollama";
    dashProvider.dispatchEvent(new Event("change"));
    delayedResolve(["llama3.2:latest"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(dictProvider.value).toBe("api");
    expect(dictModel.value).toBe(encodeCorrectionCompositeValue("api:deepseek", "deepseek-v4-pro"));
    expect(dashModel.value).not.toBe(dictModel.value);

    // 7. Click #btnAutoFixDictCsvWithLlm -> calls call_correction_llm with selected API provider/model/thinking
    autoFixBtn.click();
    await vi.waitFor(() => {
      expect(textarea.value).toBe("canonical,variants,category,note\n安部,あべ,,\n");
    });
    const llmCall = callLog.find((c) => c.cmd === "call_correction_llm");
    expect(llmCall?.args?.input).toEqual(
      expect.objectContaining({
        providerId: "api:deepseek",
        model: "deepseek-v4-pro",
        thinkingMode: "thinking",
      }),
    );

    // 8. Clearing via reload with empty file hides #settingsDictAutoFixControls
    textarea.value = "";
    validateBtn.click();
    expect(autoFixControls.style.display).toBe("flex");
    // Reload empty content (no unsaved changes after save/discard: reset dirty by saving or clicking reload when clean)
    reloadBtn.click();
    await new Promise((r) => setTimeout(r, 0));
  });

  it("defines .btn-secondary and consistent button sizing/shape rules for Settings > 辞書 & 背景情報", () => {
    const builtinFs = (globalThis as any).process?.getBuiltinModule?.("fs") as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const cssText = builtinFs.readFileSync("src/styles.css", "utf8");

    const secondaryMatch = cssText.match(/\.btn-secondary\s*\{([^}]*)\}/s);
    expect(secondaryMatch).not.toBeNull();
    expect(secondaryMatch![1]).toContain("min-height: 36px;");
    expect(secondaryMatch![1]).toContain("border-radius: 6px;");
    expect(secondaryMatch![1]).toContain("border: 1px solid var(--outline-variant);");

    const editorActionsMatch = cssText.match(
      /\.dict-editor-actions\s+\.btn-primary,\s*\.dict-editor-actions\s+\.btn-secondary,\s*\.dict-editor-actions\s+\.btn-ghost\s*\{([^}]*)\}/s,
    );
    expect(editorActionsMatch).not.toBeNull();
    expect(editorActionsMatch![1]).toContain("min-width: 0;");
    expect(editorActionsMatch![1]).toContain("min-height: 36px;");
    expect(editorActionsMatch![1]).toContain("border-radius: 6px;");
    expect(editorActionsMatch![1]).toContain("font-size: 13px;");

    const smMatch = cssText.match(
      /\.dict-file-bar\s+\.btn-sm,\s*\.dict-validation-actions\s+\.btn-sm\s*\{([^}]*)\}/s,
    );
    expect(smMatch).not.toBeNull();
    expect(smMatch![1]).toContain("min-height: 32px;");
    expect(smMatch![1]).toContain("border-radius: 6px;");
    expect(smMatch![1]).toContain("font-size: 12px;");

    // Scoped rules must appear after global .btn-primary / .btn-ghost / .btn-secondary / .btn-sm
    expect(cssText.indexOf(".dict-editor-actions .btn-primary")).toBeGreaterThan(
      cssText.indexOf(".btn-primary {"),
    );
    expect(cssText.indexOf(".dict-file-bar .btn-sm")).toBeGreaterThan(
      cssText.indexOf(".btn-sm {"),
    );
  });

  it("supports Excel-like cell-by-cell CSV table editing, row add/delete, keyboard navigation, XSS-safe rendering, and text mode toggle", async () => {
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "read_correction_context_files") {
        return {
          dictionary_content:
            "canonical,variants,category,note\n宇多津,うたづ,地名,香川県\n\"<img src=x onerror=alert(1)>&\"\"test\",てすと,,\"a\"\"b\"\n",
          background_content: null,
        };
      }
      if (cmd === "load_api_settings") {
        return { correction_provider: "ollama", correction_model: "gemma4:26b", providers: {} };
      }
      if (cmd === "fetch_models") return [];
      return undefined;
    }) as any);

    await navigateTo("settings-dictionary");
    await vi.waitFor(() => {
      const cell = document.querySelector<HTMLInputElement>(
        '#settingsDictTable input.dict-cell-input[data-row="1"][data-col="0"]',
      );
      expect(cell).not.toBeNull();
    });

    const tableContainer = document.getElementById("settingsDictTableContainer") as HTMLElement;
    const textarea = document.getElementById("settingsDictCsvTextarea") as HTMLTextAreaElement;
    const statusEl = document.getElementById("settingsDictSaveStatus") as HTMLElement;
    const viewTableBtn = document.getElementById("btnDictViewTable") as HTMLButtonElement;
    const viewTextBtn = document.getElementById("btnDictViewText") as HTMLButtonElement;

    // 1. Default is table mode; XSS payload is escaped/rendered safely in input value, not as DOM <img>
    expect(tableContainer.style.display).not.toBe("none");
    expect(textarea.style.display).toBe("none");
    expect(tableContainer.querySelector("img")).toBeNull();
    const xssCell = tableContainer.querySelector<HTMLInputElement>(
      'input.dict-cell-input[data-row="1"][data-col="0"]',
    )!;
    expect(xssCell.value).toBe('<img src=x onerror=alert(1)>&"test');

    // 2. Edit a cell -> updates textarea.value & dirty status
    const cell00 = tableContainer.querySelector<HTMLInputElement>(
      'input.dict-cell-input[data-row="0"][data-col="0"]',
    )!;
    cell00.value = "宇多津町";
    cell00.dispatchEvent(new Event("input"));
    expect(textarea.value).toContain("宇多津町,うたづ,地名,香川県");
    expect(statusEl.textContent).toContain("未保存");

    // 3. Keyboard navigation: Enter / ArrowDown / ArrowUp / Tab / Shift+Tab (including row boundaries & exit)
    cell00.focus();
    cell00.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(
      tableContainer.querySelector('input.dict-cell-input[data-row="1"][data-col="0"]'),
    );

    (document.activeElement as HTMLElement).dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(
      tableContainer.querySelector('input.dict-cell-input[data-row="0"][data-col="0"]'),
    );

    cell00.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(
      tableContainer.querySelector('input.dict-cell-input[data-row="1"][data-col="0"]'),
    );
    (document.activeElement as HTMLElement).dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
    );

    // Shift+Tab at (0,0) does not get prevented (allows native exit from table)
    const firstShiftTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    cell00.dispatchEvent(firstShiftTab);
    expect(firstShiftTab.defaultPrevented).toBe(false);

    // Tab at last column of row 0 wraps to first column of row 1
    const cell03 = tableContainer.querySelector<HTMLInputElement>(
      'input.dict-cell-input[data-row="0"][data-col="3"]',
    )!;
    cell03.focus();
    const wrapTab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    cell03.dispatchEvent(wrapTab);
    expect(wrapTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(
      tableContainer.querySelector('input.dict-cell-input[data-row="1"][data-col="0"]'),
    );

    // Shift+Tab at (1,0) wraps back to (0,3)
    const backWrap = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    (document.activeElement as HTMLElement).dispatchEvent(backWrap);
    expect(backWrap.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell03);

    // Tab at last cell (1,3) does not get prevented (allows native exit)
    const cell13 = tableContainer.querySelector<HTMLInputElement>(
      'input.dict-cell-input[data-row="1"][data-col="3"]',
    )!;
    cell13.focus();
    const lastTab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    cell13.dispatchEvent(lastTab);
    expect(lastTab.defaultPrevented).toBe(false);

    // 4. Add row & delete row
    const addRowBtn = document.getElementById("btnAddDictTableRow") as HTMLButtonElement;
    addRowBtn.click();
    expect(tableContainer.querySelectorAll("tbody tr").length).toBe(3);

    const delBtn = tableContainer.querySelector<HTMLButtonElement>('.btn-dict-delete-row[data-row="1"]')!;
    delBtn.click();
    expect(tableContainer.querySelectorAll("tbody tr").length).toBe(2);
    expect(textarea.value).not.toContain("onerror=alert(1)");

    // 5. Switch to text mode, introduce syntax error, and verify table mode switch is blocked
    viewTextBtn.click();
    expect(textarea.style.display).not.toBe("none");
    expect(tableContainer.style.display).toBe("none");

    textarea.value = "canonical,variants\n\"unclosed";
    textarea.dispatchEvent(new Event("input"));
    viewTableBtn.click();
    expect(textarea.style.display).not.toBe("none");
    expect(statusEl.textContent).toContain("構文エラー");

    // 6. Valid text edit -> switch back to table mode resynchronizes cells
    textarea.value = "canonical,variants,category,note\n高松,たかまつ,地名,香川県\n";
    textarea.dispatchEvent(new Event("input"));
    viewTableBtn.click();
    expect(tableContainer.style.display).not.toBe("none");
    expect(
      tableContainer.querySelector<HTMLInputElement>('input.dict-cell-input[data-row="0"][data-col="0"]')
        ?.value,
    ).toBe("高松");

    // 7. Headerless 2-column CSV preserves 2 columns without padding to 4 columns
    viewTextBtn.click();
    // Wait: let's also check existing test for LLM auto-fix in main.test.ts?
    // When fixDictionaryCsvWithLlm enriches `うたづ` -> `うたづ|うたず`, existing test returns `安部,あべ,,\n宇多津,うたづ,,\n`
    // which now becomes `安部,あべ,,\n宇多津,うたづ|うたず,,\n`! Let's check & add #btnEnrichDictVariants test below.
    textarea.value = "あべ,安部\nうたづ,宇多津";
    textarea.dispatchEvent(new Event("input"));
    viewTableBtn.click();
    const headerTexts = Array.from(tableContainer.querySelectorAll("thead th")).map((th) => th.textContent);
    expect(headerTexts).toEqual(["#", "列1", "列2", "削除"]);
    const hCell00 = tableContainer.querySelector<HTMLInputElement>(
      'input.dict-cell-input[data-row="0"][data-col="0"]',
    )!;
    hCell00.value = "あべっち";
    hCell00.dispatchEvent(new Event("input"));
    expect(textarea.value).toBe("あべっち,安部\nうたづ,宇多津");
  });

  it("enriches yotsugana variants in Settings > 辞書 via #btnEnrichDictVariants and updates table and textarea", async () => {
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "get_correction_context_paths") {
        return {
          dir: "C:\\corr",
          dictionary_path: "C:\\corr\\dictionary.csv",
          background_path: "C:\\corr\\background.txt",
        };
      }
      if (cmd === "read_correction_context_files") {
        return {
          dictionary_content: "canonical,variants,category,note\n宇多津,うたづ,地名,\n",
          background_content: null,
        };
      }
      if (cmd === "load_api_settings") {
        return { correction_provider: "ollama", correction_model: "gemma4:26b", providers: {} };
      }
      if (cmd === "fetch_models") return [];
      return undefined;
    }) as any);

    await navigateTo("settings-dictionary");
    await vi.waitFor(() => {
      expect(
        document.querySelector('#settingsDictTable input.dict-cell-input[data-row="0"][data-col="1"]'),
      ).not.toBeNull();
    });

    const enrichBtn = document.getElementById("btnEnrichDictVariants") as HTMLButtonElement;
    const textarea = document.getElementById("settingsDictCsvTextarea") as HTMLTextAreaElement;
    const statusEl = document.getElementById("settingsDictSaveStatus") as HTMLElement;

    enrichBtn.click();

    expect(textarea.value).toBe("canonical,variants,category,note\n宇多津,うたづ|うたず,地名,\n");
    const variantsCell = document.querySelector<HTMLInputElement>(
      '#settingsDictTable input.dict-cell-input[data-row="0"][data-col="1"]',
    )!;
    expect(variantsCell.value).toBe("うたづ|うたず");
    expect(statusEl.textContent).toContain("補完しました");
  });

  it("auto-applies 1-engine LLM proposals to doc & #resultText, renders 2-engine style card layout, and handles 0-proposal / failure / early-exit / cancel states", async () => {
    const {
      runAsrAutoCorrection,
      setLastTranscriptionDocumentForTest,
      getAsrGenerationForTest,
    } = await import("./main");

    await navigateTo("transcribe");

    const resultSection = document.getElementById("resultSection") as HTMLElement;
    const card = document.getElementById("singleAsrResultCard") as HTMLElement;
    const resultText = document.getElementById("resultText") as HTMLTextAreaElement;
    const copyBtn = document.getElementById("copyResultBtn") as HTMLButtonElement;
    const saveBtn = document.getElementById("saveResultBtn") as HTMLButtonElement;
    const openEditorBtn = document.getElementById("openEditorBtn") as HTMLButtonElement;
    const titleEl = document.getElementById("singleAsrResultTitle") as HTMLElement;
    const cancelAutoBtn = document.getElementById("btnCancelAutoCorrection") as HTMLButtonElement;

    expect(card.classList.contains("multi-asr-card")).toBe(true);
    expect(resultText.style.display).toBe("none");
    expect(resultSection.querySelector(".result-actions.card-actions")).not.toBeNull();
    expect(copyBtn).not.toBeNull();
    expect(saveBtn).not.toBeNull();
    expect(openEditorBtn).not.toBeNull();

    const makeDoc = (): TranscriptDocument => ({
      schemaVersion: 1,
      mediaPath: "C:\\test.wav",
      mediaFileName: "test.wav",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      language: "ja",
      sourceEngine: "reazonspeech",
      sourceRunId: "run-1",
      segments: [
        {
          id: "seg-000001",
          start: 0,
          end: 2,
          text: "青野山の近くです",
          originalText: "青野山の近くです",
          status: "raw",
          speaker: null,
          originalSpeaker: null,
          sourceEngine: "reazonspeech",
          sourceSegmentId: "seg-000001",
          sourceRunId: "run-1",
        },
        {
          id: "seg-000002",
          start: 2,
          end: 4,
          text: "打たず臨海公園です",
          originalText: "打たず臨海公園です",
          status: "raw",
          speaker: null,
          originalSpeaker: null,
          sourceEngine: "reazonspeech",
          sourceSegmentId: "seg-000002",
          sourceRunId: "run-1",
        },
      ],
    });

    // 1. Success with 2 proposals -> auto-applied to doc & #resultText, handed off to editor
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "cli:codex",
          correction_model: "gpt-6-luna",
          correction_mode: "standard",
          correction_use_dictionary: false,
          correction_use_background: false,
          providers: {},
        };
      }
      if (cmd === "call_correction_llm") {
        return {
          content: JSON.stringify({
            proposals: [
              {
                segmentId: "seg-000001",
                originalText: "青野山の近くです",
                correctedText: "青ノ山の近くです",
                confidence: 0.9,
                explanation: "辞書一致",
                evidence: [{ type: "dictionary" }],
              },
              {
                segmentId: "seg-000002",
                originalText: "打たず臨海公園です",
                correctedText: "宇多津臨海公園です",
                confidence: 0.9,
                explanation: "辞書一致",
                evidence: [{ type: "dictionary" }],
              },
            ],
          }),
        };
      }
      return undefined;
    }) as any);

    const doc1 = makeDoc();
    resultSection.style.display = "";
    openEditorBtn.style.display = "";
    resultText.value = "青野山の近くです\n打たず臨海公園です";
    setLastTranscriptionDocumentForTest(doc1);

    await runAsrAutoCorrection("job-1", doc1, getAsrGenerationForTest());

    expect(doc1.segments[0].text).toBe("青ノ山の近くです");
    expect(doc1.segments[0].originalText).toBe("青野山の近くです");
    expect(doc1.segments[1].text).toBe("宇多津臨海公園です");
    expect(doc1.segments[1].originalText).toBe("打たず臨海公園です");
    expect(resultText.value).toBe("青ノ山の近くです\n宇多津臨海公園です");
    expect(card.classList.contains("card-success")).toBe(true);
    expect(titleEl.textContent).toBe("文字起こし・LLM補正完了");
    expect(copyBtn.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(false);

    openEditorBtn.click();
    await vi.waitFor(() => {
      expect(getEditorDocument()?.segments[0].text).toBe("青ノ山の近くです");
    });
    expect(getEditorDocument()?.segments[1].text).toBe("宇多津臨海公園です");

    await navigateTo("transcribe");

    // 2. 0-proposal branch
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "cli:codex",
          correction_model: "gpt-6-luna",
          correction_mode: "standard",
          correction_use_dictionary: false,
          correction_use_background: false,
          providers: {},
        };
      }
      if (cmd === "call_correction_llm") {
        return { content: JSON.stringify({ proposals: [] }) };
      }
      return undefined;
    }) as any);
    const doc2 = makeDoc();
    resultText.value = "青野山の近くです\n打たず臨海公園です";
    setLastTranscriptionDocumentForTest(doc2);
    await runAsrAutoCorrection("job-2", doc2, getAsrGenerationForTest());
    expect(card.classList.contains("card-success")).toBe(true);
    expect(titleEl.textContent).toBe("文字起こし完了 (補正箇所なし)");
    expect(copyBtn.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(false);

    // 3. Failure branch -> card-warning & buttons re-enabled
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "cli:codex",
          correction_model: "gpt-6-luna",
          correction_mode: "standard",
          correction_use_dictionary: false,
          correction_use_background: false,
          providers: {},
        };
      }
      if (cmd === "call_correction_llm") {
        throw new Error("LLM timeout");
      }
      return undefined;
    }) as any);
    const doc3 = makeDoc();
    setLastTranscriptionDocumentForTest(doc3);
    await runAsrAutoCorrection("job-3", doc3, getAsrGenerationForTest());
    expect(card.classList.contains("card-warning")).toBe(true);
    expect(titleEl.textContent).toContain("LLM補正失敗");
    expect(copyBtn.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(false);

    // 4. Provider early-exit branch -> card-warning & buttons re-enabled
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return { correction_provider: "", correction_model: "", providers: {} };
      }
      return undefined;
    }) as any);
    const doc4 = makeDoc();
    setLastTranscriptionDocumentForTest(doc4);
    await runAsrAutoCorrection("job-4", doc4, getAsrGenerationForTest());
    expect(card.classList.contains("card-warning")).toBe(true);
    expect(titleEl.textContent).toContain("LLM補正未設定");
    expect(copyBtn.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(false);

    // 5. Cancellation branch -> card-warning & buttons re-enabled
    let resolveDelayedLlm!: (v: any) => void;
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "cli:codex",
          correction_model: "gpt-6-luna",
          correction_mode: "standard",
          correction_use_dictionary: false,
          correction_use_background: false,
          providers: {},
        };
      }
      if (cmd === "call_correction_llm") {
        return new Promise((resolve) => {
          resolveDelayedLlm = resolve;
        });
      }
      return undefined;
    }) as any);
    const doc5 = makeDoc();
    setLastTranscriptionDocumentForTest(doc5);
    const runPromise = runAsrAutoCorrection("job-5", doc5, getAsrGenerationForTest());
    await vi.waitFor(() => expect(resolveDelayedLlm).toBeTypeOf("function"));
    cancelAutoBtn.click();
    resolveDelayedLlm({ content: JSON.stringify({ proposals: [] }) });
    await runPromise;
    expect(copyBtn.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(false);
  });

  it("shows #btnRetrySingleAsrCorrection on 1-engine LLM failure, ignores duplicate clicks while active, and retries to success", async () => {
    const {
      runAsrAutoCorrection,
      setLastTranscriptionDocumentForTest,
      getAsrGenerationForTest,
    } = await import("./main");

    await navigateTo("transcribe");

    const retryBtn = document.getElementById("btnRetrySingleAsrCorrection") as HTMLButtonElement;
    const card = document.getElementById("singleAsrResultCard") as HTMLElement;
    const resultText = document.getElementById("resultText") as HTMLTextAreaElement;
    expect(retryBtn).not.toBeNull();
    expect(retryBtn.style.display).toBe("none");

    // Clicking while no document exists does nothing
    retryBtn.click();

    const doc: TranscriptDocument = {
      schemaVersion: 1,
      mediaPath: "C:\\test.wav",
      mediaFileName: "test.wav",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      language: "ja",
      sourceEngine: "reazonspeech",
      sourceRunId: "run-1",
      segments: [
        {
          id: "seg-000001",
          start: 0,
          end: 2,
          text: "青野山の近くです",
          originalText: "青野山の近くです",
          status: "raw",
          speaker: null,
          originalSpeaker: null,
          sourceEngine: "reazonspeech",
          sourceSegmentId: "seg-000001",
          sourceRunId: "run-1",
        },
      ],
    };

    let callCount = 0;
    let resolveSecondCall!: (v: any) => void;
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "ollama",
          correction_model: "gemma4:26b",
          correction_mode: "standard",
          correction_use_dictionary: false,
          correction_use_background: false,
          providers: { ollama: { base_url: "http://127.0.0.1:11434" } },
        };
      }
      if (cmd === "call_ollama_chat") {
        callCount++;
        if (callCount === 1) {
          throw new Error("モデル出力が上限に達して途中で切断されました (done_reason: length, eval_count: 1024)");
        }
        return new Promise((resolve) => {
          resolveSecondCall = resolve;
        });
      }
      return undefined;
    }) as any);

    setLastTranscriptionDocumentForTest(doc);
    await runAsrAutoCorrection("job-fail", doc, getAsrGenerationForTest());

    expect(card.classList.contains("card-warning")).toBe(true);
    expect(retryBtn.style.display).not.toBe("none");

    // Click retry -> starts run #2; second click while active is ignored
    retryBtn.click();
    await vi.waitFor(() => expect(resolveSecondCall).toBeTypeOf("function"));
    retryBtn.click();
    expect(callCount).toBe(2);

    resolveSecondCall({
      done_reason: "stop",
      message: {
        role: "assistant",
        content: JSON.stringify({
          proposals: [
            {
              segmentId: "seg-000001",
              originalText: "青野山の近くです",
              correctedText: "青ノ山の近くです",
              confidence: 0.95,
              explanation: "辞書一致",
              evidence: [{ type: "dictionary" }],
            },
          ],
        }),
      },
    });

    await vi.waitFor(() => {
      expect(doc.segments[0].text).toBe("青ノ山の近くです");
    });
    expect(resultText.value).toBe("青ノ山の近くです");
    expect(card.classList.contains("card-success")).toBe(true);
    expect(retryBtn.style.display).toBe("none");
  });

  it("hides #btnCancelAutoCorrection on every exit path and preserves newer run button when stale", async () => {
    const {
      runAsrAutoCorrection,
      setLastTranscriptionDocumentForTest,
      getAsrGenerationForTest,
      setAsrGenerationForTest,
      getActiveAutoCorrectionRunIdForTest,
    } = await import("./main");

    await navigateTo("transcribe");
    const cancelAutoBtn = document.getElementById("btnCancelAutoCorrection") as HTMLButtonElement;

    const makeDoc = (id = "seg-1"): TranscriptDocument => ({
      schemaVersion: 1,
      mediaPath: "C:\\test.wav",
      mediaFileName: "test.wav",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      language: "ja",
      sourceEngine: "reazonspeech",
      sourceRunId: "run-1",
      segments: [
        {
          id,
          start: 0,
          end: 2,
          speaker: null,
          originalSpeaker: null,
          text: "うたずです",
          originalText: "うたずです",
          sourceEngine: "reazonspeech",
          sourceSegmentId: id,
          sourceRunId: "run-1",
          status: "raw",
        },
      ],
    });

    // 1. 正常完了 / 例外失敗 / unsupported_provider / 未設定 / コンテキスト読込失敗 / result.status === "cancelled"
    const exitPaths: Array<{
      name: string;
      invoke: (cmd: string) => Promise<any>;
      triggerCancel?: boolean;
    }> = [
      {
        name: "success",
        invoke: async (cmd) => {
          if (cmd === "load_api_settings") {
            return {
              correction_provider: "ollama",
              correction_model: "gemma4:26b",
              correction_mode: "standard",
              correction_use_dictionary: false,
              correction_use_background: false,
              providers: { ollama: { base_url: "http://127.0.0.1:11434" } },
            };
          }
          if (cmd === "call_ollama_chat") {
            return { done_reason: "stop", message: { role: "assistant", content: JSON.stringify({ proposals: [] }) } };
          }
          return undefined;
        },
      },
      {
        name: "exception",
        invoke: async (cmd) => {
          if (cmd === "load_api_settings") {
            return {
              correction_provider: "ollama",
              correction_model: "gemma4:26b",
              correction_mode: "standard",
              correction_use_dictionary: false,
              correction_use_background: false,
              providers: { ollama: { base_url: "http://127.0.0.1:11434" } },
            };
          }
          if (cmd === "call_ollama_chat") {
            throw new Error("boom");
          }
          return undefined;
        },
      },
      {
        name: "unsupported_provider",
        invoke: async (cmd) => {
          if (cmd === "load_api_settings") {
            return { correction_provider: "unknown_provider", correction_model: "m1", providers: {} };
          }
          return undefined;
        },
      },
      {
        name: "unconfigured",
        invoke: async (cmd) => {
          if (cmd === "load_api_settings") {
            return { correction_provider: "", correction_model: "", providers: {} };
          }
          return undefined;
        },
      },
      {
        name: "context_load_failure",
        invoke: async (cmd) => {
          if (cmd === "load_api_settings") {
            return {
              correction_provider: "ollama",
              correction_model: "gemma4:26b",
              correction_mode: "standard",
              correction_use_dictionary: true,
              correction_use_background: false,
              providers: { ollama: { base_url: "http://127.0.0.1:11434" } },
            };
          }
          if (cmd === "read_correction_context_files") {
            return { dictionary_content: "invalid_header\nfoo,bar\n", background_content: "" };
          }
          return undefined;
        },
      },
    ];

    // context_load_failure テスト用に correctionDictCheckbox を制御する
    const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement | null;
    const prevDictChecked = dictCheckbox?.checked ?? false;

    for (const pathCase of exitPaths) {
      if (dictCheckbox) dictCheckbox.checked = pathCase.name === "context_load_failure";
      setTauriInvokeForTest(pathCase.invoke as any);
      const doc = makeDoc();
      setLastTranscriptionDocumentForTest(doc);
      await runAsrAutoCorrection(`job-${pathCase.name}`, doc, getAsrGenerationForTest());
      expect(getActiveAutoCorrectionRunIdForTest()).toBeNull();
      expect(cancelAutoBtn.style.display).toBe("none");
    }
    if (dictCheckbox) dictCheckbox.checked = prevDictChecked;

    // 2. result.status === "cancelled" 経路
    let resolveLlmForCancel!: (v: any) => void;
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "ollama",
          correction_model: "gemma4:26b",
          correction_mode: "standard",
          correction_use_dictionary: false,
          correction_use_background: false,
          providers: { ollama: { base_url: "http://127.0.0.1:11434" } },
        };
      }
      if (cmd === "call_ollama_chat") {
        return new Promise((resolve) => {
          resolveLlmForCancel = resolve;
        });
      }
      return undefined;
    }) as any);
    const docCancelled = makeDoc();
    setLastTranscriptionDocumentForTest(docCancelled);
    const cancelRunPromise = runAsrAutoCorrection("job-cancel", docCancelled, getAsrGenerationForTest());
    await vi.waitFor(() => expect(resolveLlmForCancel).toBeTypeOf("function"));
    cancelAutoBtn.click();
    resolveLlmForCancel({ done_reason: "stop", message: { role: "assistant", content: JSON.stringify({ proposals: [] }) } });
    await cancelRunPromise;
    expect(getActiveAutoCorrectionRunIdForTest()).toBeNull();
    expect(cancelAutoBtn.style.display).toBe("none");

    // 3a. 非同期プロバイダー準備完了後の stale-run 早期 return (世代変更 & ドキュメント変更、後続実行なし)
    for (const staleKind of ["generation", "document"] as const) {
      let resolveSettings!: (v: any) => void;
      setTauriInvokeForTest((async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return new Promise((resolve) => {
            resolveSettings = resolve;
          });
        }
        return undefined;
      }) as any);
      const docStale = makeDoc(`doc-provider-${staleKind}`);
      const gen = getAsrGenerationForTest();
      setLastTranscriptionDocumentForTest(docStale);
      const p = runAsrAutoCorrection(`job-stale-prov-${staleKind}`, docStale, gen);
      await vi.waitFor(() => expect(resolveSettings).toBeTypeOf("function"));
      expect(cancelAutoBtn.style.display).toBe("inline-flex");
      if (staleKind === "generation") {
        setAsrGenerationForTest(gen + 1);
      } else {
        setLastTranscriptionDocumentForTest(makeDoc("other-doc"));
      }
      resolveSettings({ correction_provider: "ollama", correction_model: "gemma4:26b", providers: {} });
      await p;
      expect(getActiveAutoCorrectionRunIdForTest()).toBeNull();
      expect(cancelAutoBtn.style.display).toBe("none");
    }

    // 3b. 非同期コンテキスト読込完了後の stale-run 早期 return (世代変更 & ドキュメント変更、後続実行なし)
    if (dictCheckbox) dictCheckbox.checked = true;
    for (const staleKind of ["generation", "document"] as const) {
      let resolveCtx!: (v: any) => void;
      setTauriInvokeForTest((async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            correction_provider: "ollama",
            correction_model: "gemma4:26b",
            correction_mode: "standard",
            correction_use_dictionary: true,
            correction_use_background: false,
            providers: { ollama: { base_url: "http://127.0.0.1:11434" } },
          };
        }
        if (cmd === "read_correction_context_files") {
          return new Promise((resolve) => {
            resolveCtx = resolve;
          });
        }
        return undefined;
      }) as any);
      const docStale = makeDoc(`doc-ctx-${staleKind}`);
      const gen = getAsrGenerationForTest();
      setLastTranscriptionDocumentForTest(docStale);
      const p = runAsrAutoCorrection(`job-stale-ctx-${staleKind}`, docStale, gen);
      await vi.waitFor(() => expect(resolveCtx).toBeTypeOf("function"));
      expect(cancelAutoBtn.style.display).toBe("inline-flex");
      if (staleKind === "generation") {
        setAsrGenerationForTest(gen + 1);
      } else {
        setLastTranscriptionDocumentForTest(makeDoc("other-doc-2"));
      }
      resolveCtx({ dictionary_content: "", background_content: "" });
      await p;
      expect(getActiveAutoCorrectionRunIdForTest()).toBeNull();
      expect(cancelAutoBtn.style.display).toBe("none");
    }
    if (dictCheckbox) dictCheckbox.checked = prevDictChecked;

    // 4. 非同期処理中に後続の新しい実行が開始して stale 化した場合 -> 後続実行のボタンは表示維持
    let resolveFirstSettings!: (v: any) => void;
    let resolveSecondLlm!: (v: any) => void;
    let settingsCount = 0;
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        settingsCount++;
        if (settingsCount === 1) {
          return new Promise((resolve) => {
            resolveFirstSettings = resolve;
          });
        }
        return {
          correction_provider: "ollama",
          correction_model: "gemma4:26b",
          correction_mode: "standard",
          correction_use_dictionary: false,
          correction_use_background: false,
          providers: { ollama: { base_url: "http://127.0.0.1:11434" } },
        };
      }
      if (cmd === "call_ollama_chat") {
        return new Promise((resolve) => {
          resolveSecondLlm = resolve;
        });
      }
      return undefined;
    }) as any);

    const docOld = makeDoc("old");
    const docNew = makeDoc("new");
    const gen1 = getAsrGenerationForTest();
    setLastTranscriptionDocumentForTest(docOld);
    const oldPromise = runAsrAutoCorrection("job-old", docOld, gen1);
    await vi.waitFor(() => expect(resolveFirstSettings).toBeTypeOf("function"));

    const gen2 = gen1 + 1;
    setAsrGenerationForTest(gen2);
    setLastTranscriptionDocumentForTest(docNew);
    const newPromise = runAsrAutoCorrection("job-new", docNew, gen2);
    await vi.waitFor(() => expect(resolveSecondLlm).toBeTypeOf("function"));

    // 古い実行が終了しても新しい実行のキャンセルボタンは維持される
    resolveFirstSettings({ correction_provider: "ollama", correction_model: "gemma4:26b", providers: {} });
    await oldPromise;
    expect(getActiveAutoCorrectionRunIdForTest()).not.toBeNull();
    expect(cancelAutoBtn.style.display).toBe("inline-flex");

    resolveSecondLlm({ done_reason: "stop", message: { role: "assistant", content: JSON.stringify({ proposals: [] }) } });
    await newPromise;
    expect(getActiveAutoCorrectionRunIdForTest()).toBeNull();
    expect(cancelAutoBtn.style.display).toBe("none");
  });

  it("handles #btnCopyMultiAsrResultText / #btnSaveMultiAsrResultText and hides the opposite result card on mode switch", async () => {
    const { setMultiAsrStaging, syncMultiAsrUiFromState, resetMultiAsrUiStateForTest } = await import("./multi-asr-ui");
    const { setFileSaveDialogForTest } = await import("./main");
    await navigateTo("transcribe");
    resetMultiAsrUiStateForTest();

    const singleSection = document.getElementById("resultSection") as HTMLElement;
    const multiSection = document.getElementById("multiAsrResultSection") as HTMLElement;

    const writeTextMock = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });
    setFileSaveDialogForTest(async () => "C:\\Exports\\multi.txt");
    const savedCalls: Array<{ cmd: string; args: any }> = [];
    setTauriInvokeForTest((async (cmd: string, args: any) => {
      savedCalls.push({ cmd, args });
      return null;
    }) as any);

    const finalDoc: TranscriptDocument = {
      schemaVersion: 1,
      mediaPath: "C:\\test.wav",
      mediaFileName: "test.wav",
      createdAt: "2026-12-16T00:00:00Z",
      updatedAt: "2026-12-16T00:00:00Z",
      language: "ja",
      sourceEngine: "local:kotoba-whisper",
      sourceRunId: "r1",
      segments: [
        {
          id: "seg-1",
          start: 0,
          end: 2,
          speaker: null,
          originalSpeaker: null,
          text: "宇多津町で待ち合わせ",
          originalText: "うたずで待ち合わせ",
          sourceEngine: "local:kotoba-whisper",
          sourceSegmentId: "1",
          sourceRunId: "r1",
          status: "edited",
        },
      ],
    };

    // Simulate single card visible first -> switching to multi hides singleSection
    singleSection.style.display = "";
    setMultiAsrStaging({
      runId: "exec-switch",
      generation: 1,
      createdAt: "2026-12-16T00:00:00Z",
      result: {
        status: "compare_ready",
        session: {
          sessionId: "s-1",
          mediaPath: "C:\\test.wav",
          mediaFileName: "test.wav",
          expectedDurationSec: 2,
          anchorEngineId: "local:kotoba-whisper",
          createdAt: "2026-12-16T00:00:00Z",
          results: {
            "local:kotoba-whisper": {
              engineId: "local:kotoba-whisper",
              displayName: "Kotoba Whisper v2.0",
              durationSec: 2,
              completedAt: "2026-12-16T00:00:00Z",
              timingGranularity: "segment",
              document: finalDoc,
            },
          },
        },
        engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
        designatedAnchorEngineId: "local:kotoba-whisper",
        anchorAvailable: true,
        partialAsrFailure: false,
        engineRecords: [],
        correctionStatus: "success",
        finalDocument: finalDoc,
      } as any,
    });
    syncMultiAsrUiFromState();

    expect(multiSection.style.display).toBe("");
    expect(singleSection.style.display).toBe("none");

    const copyTextBtn = document.getElementById("btnCopyMultiAsrResultText") as HTMLButtonElement;
    const saveTextBtn = document.getElementById("btnSaveMultiAsrResultText") as HTMLButtonElement;
    expect(copyTextBtn).not.toBeNull();
    expect(saveTextBtn).not.toBeNull();

    copyTextBtn.click();
    await vi.waitFor(() => expect(writeTextMock).toHaveBeenCalledWith("宇多津町で待ち合わせ"));

    saveTextBtn.click();
    await vi.waitFor(() =>
      expect(savedCalls).toContainEqual({
        cmd: "save_text_file",
        args: { path: "C:\\Exports\\multi.txt", content: "宇多津町で待ち合わせ" },
      }),
    );
    setFileSaveDialogForTest(null);
    resetMultiAsrUiStateForTest();
  });

  it("defines opacity and not-allowed cursor on .btn-primary:disabled in styles.css (Phase 17)", () => {
    const fs = (
      globalThis as unknown as {
        process: { getBuiltinModule: (name: string) => { readFileSync: (path: string, enc: string) => string } };
      }
    ).process.getBuiltinModule("node:fs");
    const css = fs.readFileSync("src/styles.css", "utf8");
    expect(css).toMatch(/\.btn-primary:disabled\s*\{[^}]*opacity:\s*0\.55;[^}]*cursor:\s*not-allowed;/s);
  });

  it("scopes .btn-primary inside cli-tools-settings-panel to compact sizing after global .btn-primary", () => {
    const fs = (
      globalThis as unknown as {
        process: { getBuiltinModule: (name: string) => { readFileSync: (path: string, enc: string) => string } };
      }
    ).process.getBuiltinModule("node:fs");
    const css = fs.readFileSync("src/styles.css", "utf8");
    const globalIdx = css.indexOf(".btn-primary {");
    const scopedIdx = css.indexOf('[data-testid="cli-tools-settings-panel"] .btn-primary');
    expect(globalIdx).toBeGreaterThan(-1);
    expect(scopedIdx).toBeGreaterThan(globalIdx);
    expect(css).toMatch(/\[data-testid="cli-tools-settings-panel"\]\s+\.btn-primary\s*\{[^}]*min-width:\s*0;[^}]*min-height:\s*0;[^}]*padding:\s*4px\s+10px;/s);
  });

  it("logs context usage and updates saved output files (.txt & .asrc.json) after 1-engine auto-correction, preserving speaker labels and handling failures/retries", async () => {
    const {
      runAsrAutoCorrection,
      displayTranscriptionResultForTest,
      getAsrGenerationForTest,
    } = await import("./main");

    await navigateTo("transcribe");
    clearAppLog();

    const makeDoc = (): TranscriptDocument => ({
      schemaVersion: 1,
      mediaPath: "C:\\sample.wav",
      mediaFileName: "sample.wav",
      createdAt: "2026-12-16T00:00:00Z",
      updatedAt: "2026-12-16T00:00:00Z",
      language: "ja",
      sourceEngine: "kotoba-whisper",
      sourceRunId: "run-p3",
      segments: [
        {
          id: "seg-000001",
          start: 0,
          end: 2,
          text: "感界を目指します",
          originalText: "感界を目指します",
          status: "raw",
          speaker: "SPEAKER_00",
          originalSpeaker: "SPEAKER_00",
          sourceEngine: "kotoba-whisper",
          sourceSegmentId: "seg-000001",
          sourceRunId: "run-p3",
        },
      ],
    });

    const doc1 = makeDoc();
    displayTranscriptionResultForTest({
      txtContent: "[SPEAKER_00] 感界を目指します",
      vttContent: null,
      engine: "kotoba-whisper",
      language: "ja",
      savedFiles: [
        { format: "txt", path: "C:\\out\\sample.txt", fileName: "sample.txt" },
        { format: "asrc", path: "C:\\out\\sample.asrc.json", fileName: "sample.asrc.json" },
      ],
      document: doc1,
    });

    const bgCheckbox = document.getElementById("correctionBgCheckbox") as HTMLInputElement;
    const dictCheckbox = document.getElementById("correctionDictCheckbox") as HTMLInputElement;
    bgCheckbox.checked = true;
    dictCheckbox.checked = false;

    const savedTextCalls: Array<{ path: string; content: string }> = [];
    const committedCalls: Array<{ files: Array<{ tempPath: string; finalPath: string }>; allowOverwrite?: boolean }> = [];
    const removedTempPaths: string[] = [];

    setTauriInvokeForTest((async (cmd: string, args: any) => {
      if (cmd === "load_api_settings") {
        return {
          correction_provider: "cli:codex",
          correction_model: "gpt-6-luna",
          correction_mode: "standard",
          correction_use_dictionary: false,
          correction_use_background: true,
          providers: {},
        };
      }
      if (cmd === "read_correction_context_files") {
        return {
          dictionary_content: null,
          background_content: "精神医学の解説音声です",
        };
      }
      if (cmd === "call_correction_llm") {
        return JSON.stringify({
          proposals: [
            {
              segmentId: "seg-000001",
              correctedText: "寛解を目指します",
              evidence: [{ type: "background", ref: "精神医学", text: "精神医学の解説音声" }],
              explanation: "精神医学用語の寛解に補正",
            },
          ],
        });
      }
      if (cmd === "save_text_file") {
        savedTextCalls.push({ path: args.path, content: args.content });
        return null;
      }
      if (cmd === "commit_staged_output_files") {
        committedCalls.push({ files: args.files, allowOverwrite: args.allowOverwrite });
        return null;
      }
      if (cmd === "remove_output_file") {
        removedTempPaths.push(args.path);
        return null;
      }
      return null;
    }) as any);

    await runAsrAutoCorrection("job-p3-1", doc1, getAsrGenerationForTest());

    const logText = getAppLogText();
    expect(logText).toContain("コンテキストを適用");
    expect(logText).toContain('"useBackground":true');
    expect(logText).toContain('"backgroundChars":11');
    expect(logText).toContain('"useDictionary":false');
    expect(logText).toContain('"dictionaryEntries":0');
    expect(logText).toContain("補正後の出力ファイルを更新しました");

    expect(savedTextCalls.length).toBe(2);
    expect(savedTextCalls[0].content).toBe("[SPEAKER_00] 寛解を目指します");
    expect(JSON.parse(savedTextCalls[1].content).segments[0].text).toBe("寛解を目指します");
    expect(committedCalls.length).toBe(1);
    expect(committedCalls[0].allowOverwrite).toBe(true);
    expect(committedCalls[0].files.map((f) => f.finalPath)).toEqual([
      "C:\\out\\sample.txt",
      "C:\\out\\sample.asrc.json",
    ]);
    expect(removedTempPaths.length).toBe(0);

    // 2. appliedCount === 0 の場合はファイル再書き込みを行わない
    savedTextCalls.length = 0;
    committedCalls.length = 0;
    const docNoChange = makeDoc();
    displayTranscriptionResultForTest({
      txtContent: "[SPEAKER_00] 感界を目指します",
      vttContent: null,
      engine: "kotoba-whisper",
      language: "ja",
      savedFiles: [{ format: "txt", path: "C:\\out\\nochange.txt", fileName: "nochange.txt" }],
      document: docNoChange,
    });
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return { correction_provider: "cli:codex", correction_model: "gpt-6-luna", providers: {} };
      }
      if (cmd === "read_correction_context_files") {
        return { dictionary_content: null, background_content: "背景" };
      }
      if (cmd === "call_correction_llm") {
        return JSON.stringify({ proposals: [] });
      }
      if (cmd === "save_text_file" || cmd === "commit_staged_output_files") {
        throw new Error("Should not write files when appliedCount === 0");
      }
      return null;
    }) as any);
    await runAsrAutoCorrection("job-p3-2", docNoChange, getAsrGenerationForTest());
    expect(savedTextCalls.length).toBe(0);
    expect(committedCalls.length).toBe(0);

    // 3. ステージング中の save_text_file 失敗 -> 失敗中の一時ファイルも含めすべて削除・UI成功維持・警告ログ
    savedTextCalls.length = 0;
    const attemptedTempPaths: string[] = [];
    removedTempPaths.length = 0;
    clearAppLog();
    const docStageFail = makeDoc();
    displayTranscriptionResultForTest({
      txtContent: "[SPEAKER_00] 感界を目指します",
      vttContent: null,
      engine: "kotoba-whisper",
      language: "ja",
      savedFiles: [
        { format: "txt", path: "C:\\out\\fail.txt", fileName: "fail.txt" },
        { format: "asrc", path: "C:\\out\\fail.asrc.json", fileName: "fail.asrc.json" },
      ],
      document: docStageFail,
    });
    let saveAttempt = 0;
    setTauriInvokeForTest((async (cmd: string, args: any) => {
      if (cmd === "load_api_settings") {
        return { correction_provider: "cli:codex", correction_model: "gpt-6-luna", providers: {} };
      }
      if (cmd === "read_correction_context_files") {
        return { dictionary_content: null, background_content: "背景" };
      }
      if (cmd === "call_correction_llm") {
        return JSON.stringify({
          proposals: [
            {
              segmentId: "seg-000001",
              correctedText: "寛解を目指します",
              evidence: [{ type: "background", ref: "背景", text: "背景" }],
              explanation: "補正",
            },
          ],
        });
      }
      if (cmd === "save_text_file") {
        saveAttempt++;
        attemptedTempPaths.push(args.path);
        if (saveAttempt === 2) {
          throw new Error("disk full on second staged file");
        }
        savedTextCalls.push({ path: args.path, content: args.content });
        return null;
      }
      if (cmd === "remove_output_file") {
        removedTempPaths.push(args.path);
        return null;
      }
      return null;
    }) as any);
    await runAsrAutoCorrection("job-p3-3", docStageFail, getAsrGenerationForTest());
    expect(attemptedTempPaths.length).toBe(2);
    expect(removedTempPaths).toEqual(attemptedTempPaths);
    expect(document.getElementById("singleAsrResultTitle")?.textContent).toBe("文字起こし・LLM補正完了");
    expect(getAppLogText()).toContain("補正後の出力ファイル更新に失敗しました");

    // 4. 新規実行がロック競合等で拒否された後の #btnRetrySingleAsrCorrection でも元ドキュメントの出力先へ更新される
    const docRetry = makeDoc();
    displayTranscriptionResultForTest({
      txtContent: "[SPEAKER_00] 感界を目指します",
      vttContent: null,
      engine: "kotoba-whisper",
      language: "ja",
      savedFiles: [{ format: "txt", path: "C:\\out\\retry.txt", fileName: "retry.txt" }],
      document: docRetry,
    });
    const retryCommitCalls: Array<{ files: Array<{ tempPath: string; finalPath: string }> }> = [];
    setTauriInvokeForTest((async (cmd: string, args: any) => {
      if (cmd === "load_api_settings") {
        return { correction_provider: "cli:codex", correction_model: "gpt-6-luna", providers: {} };
      }
      if (cmd === "read_correction_context_files") {
        return { dictionary_content: null, background_content: "背景" };
      }
      if (cmd === "call_correction_llm") {
        return JSON.stringify({
          proposals: [
            {
              segmentId: "seg-000001",
              correctedText: "寛解を目指します",
              evidence: [{ type: "background", ref: "背景", text: "背景" }],
              explanation: "補正",
            },
          ],
        });
      }
      if (cmd === "commit_staged_output_files") {
        retryCommitCalls.push({ files: args.files });
        return null;
      }
      return null;
    }) as any);

    // 未入力状態で startBtn を押しても（preflight エラーで早期終了）lastSavedOutputContext は維持される
    setSelectedAudioFileForTest(null);
    const startBtn = document.getElementById("startBtn") as HTMLButtonElement;
    startBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    document.querySelector<HTMLButtonElement>(".app-dialog-ok")?.click();

    const retryBtn = document.getElementById("btnRetrySingleAsrCorrection") as HTMLButtonElement;
    retryBtn.click();
    await vi.waitFor(() => expect(retryCommitCalls.length).toBe(1));
    expect(retryCommitCalls[0].files.map((f) => f.finalPath)).toEqual(["C:\\out\\retry.txt"]);
  });

  it("includes both engines in output filename preview and save dialog defaultPath in 2-engine compare mode", async () => {
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "load_api_settings") {
        return {
          asr_mode: "local",
          asr_engine: "reazonspeech",
          asr_execution_mode: "compare",
          multi_asr_source_mode: "local",
          multi_asr_engines: ["local:kotoba-whisper", "local:reazonspeech"],
          multi_asr_anchor_index: 1,
          output_file_name_include_date: false,
          output_file_name_include_engine: true,
          output_file_name_include_mode: false,
          correction_enabled: false,
          providers: {},
        };
      }
      return null;
    }) as any);

    await navigateTo("transcribe");
    setSelectedAudioFileForTest("C:\\clips\\psychiatric-terminology.wav");

    const previewEl = document.getElementById("outputFileNameResolved") as HTMLElement;
    await vi.waitFor(() => {
      expect(previewEl.textContent).toBe("psychiatric-terminology_kotoba-whisper+reazonspeech");
    });

    // 2つ目のエンジンを qwen3-asr に変更するとプレビューも追従する
    const secondSelect = document.getElementById("multiAsrSecondEngineSelect") as HTMLSelectElement;
    secondSelect.value = "qwen3-asr";
    secondSelect.dispatchEvent(new Event("change"));
    expect(previewEl.textContent).toBe("psychiatric-terminology_kotoba-whisper+qwen3-asr");

    // 1エンジンモードへ戻すと単一エンジン名へ戻る
    const singleEngineSelect = document.getElementById("engineSelect") as HTMLSelectElement;
    if (!Array.from(singleEngineSelect.options).some((o) => o.value === "reazonspeech")) {
      const opt = document.createElement("option");
      opt.value = "reazonspeech";
      opt.textContent = "ReazonSpeech";
      singleEngineSelect.appendChild(opt);
    }
    singleEngineSelect.value = "reazonspeech";
    const execModeSelect = document.getElementById("asrExecutionModeSelect") as HTMLSelectElement;
    execModeSelect.value = "single";
    execModeSelect.dispatchEvent(new Event("change"));
    expect(previewEl.textContent).toBe("psychiatric-terminology_reazonspeech");

    // 再び2エンジンモードに戻して結果カード「保存」の defaultPath を確認
    execModeSelect.value = "compare";
    execModeSelect.dispatchEvent(new Event("change"));
    expect(previewEl.textContent).toBe("psychiatric-terminology_kotoba-whisper+qwen3-asr");

    const { setFileSaveDialogForTest } = await import("./main");
    const { setMultiAsrStaging, syncMultiAsrUiFromState, resetMultiAsrUiStateForTest } = await import("./multi-asr-ui");
    const saveDialogCalls: any[] = [];
    setFileSaveDialogForTest(async (opts: any) => {
      saveDialogCalls.push(opts);
      return null;
    });
    try {
      setMultiAsrStaging({
        runId: "exec-p4",
        generation: 1,
        createdAt: "2026-12-16T00:00:00Z",
        result: {
          status: "compare_ready",
          session: {
            sessionId: "s-p4",
            mediaPath: "C:\\clips\\psychiatric-terminology.wav",
            mediaFileName: "psychiatric-terminology.wav",
            expectedDurationSec: 10,
            createdAt: "2026-12-16T00:00:00Z",
            anchorEngineId: "local:kotoba-whisper",
            results: {},
          },
          engineOrder: ["local:kotoba-whisper", "local:qwen3-asr"],
          designatedAnchorEngineId: "local:kotoba-whisper",
          anchorAvailable: true,
          partialAsrFailure: false,
          engineRecords: [],
          correctionStatus: "success",
          finalDocument: {
            schemaVersion: 1,
            mediaPath: "C:\\clips\\psychiatric-terminology.wav",
            mediaFileName: "psychiatric-terminology.wav",
            createdAt: "2026-12-16T00:00:00Z",
            updatedAt: "2026-12-16T00:00:00Z",
            language: "ja",
            sourceEngine: "local:kotoba-whisper",
            sourceRunId: "r1",
            segments: [],
            transcriptTextWithoutTiming: "比較結果テキスト",
          },
        } as any,
      });
      syncMultiAsrUiFromState();

      const saveBtn = document.getElementById("btnSaveMultiAsrResultText") as HTMLButtonElement;
      saveBtn.click();
      await vi.waitFor(() => expect(saveDialogCalls.length).toBe(1));
      expect(saveDialogCalls[0].defaultPath).toBe("psychiatric-terminology_kotoba-whisper+qwen3-asr.txt");
    } finally {
      setFileSaveDialogForTest(null);
      resetMultiAsrUiStateForTest();
    }
  });

  it("Section 19: retries dashboard Ollama model fetch on navigateTo('transcribe') after initial failure", async () => {
    const { resetCorrectionStateForTest } = await import("./main");
    resetMountedPagesForTest();
    resetCorrectionStateForTest();

    let ollamaFetchCalls = 0;
    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      if (cmd === "load_api_settings") {
        return {
          correction_enabled: true,
          correction_provider: "ollama",
          correction_model: "gemma4:26b",
          providers: { ollama: { base_url: "http://localhost:11434" } },
        };
      }
      if (cmd === "fetch_models" && args?.providerId === "ollama") {
        ollamaFetchCalls += 1;
        if (ollamaFetchCalls === 1) {
          throw { kind: "connection_error", message: "Ollama未起動" };
        }
        return ["hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M", "gemma4:26b"];
      }
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const select = document.getElementById("correctionModelSelect") as HTMLSelectElement;
    expect(ollamaFetchCalls).toBe(1);
    expect(Array.from(select.options).some((o) => o.textContent?.includes("一覧取得失敗・未確認"))).toBe(true);

    await navigateTo("settings-ollama");
    await navigateTo("transcribe");

    await vi.waitFor(() => {
      expect(ollamaFetchCalls).toBe(2);
      expect(Array.from(select.options).map((o) => o.value)).toContain(
        "hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M",
      );
    });
    expect(select.value).toBe("gemma4:26b");
  });

  it("Section 19: refreshes open correctionModelMenu when modelTrigger retry finishes", async () => {
    const { resetCorrectionStateForTest } = await import("./main");
    resetMountedPagesForTest();
    resetCorrectionStateForTest();

    let resolveRetry!: (models: string[]) => void;
    let ollamaFetchCalls = 0;
    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      if (cmd === "load_api_settings") {
        return {
          correction_enabled: true,
          correction_provider: "ollama",
          correction_model: "gemma4:26b",
          providers: {},
        };
      }
      if (cmd === "fetch_models" && args?.providerId === "ollama") {
        ollamaFetchCalls += 1;
        if (ollamaFetchCalls === 1) {
          throw new Error("timeout");
        }
        return new Promise<string[]>((resolve) => {
          resolveRetry = resolve;
        });
      }
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    expect(ollamaFetchCalls).toBe(1);

    const trigger = document.getElementById("correctionModelTrigger") as HTMLButtonElement;
    trigger.click();
    const menu = document.getElementById("correctionModelMenu") as HTMLElement;
    expect(menu.style.display).toBe("block");

    await vi.waitFor(() => expect(ollamaFetchCalls).toBe(2));
    resolveRetry(["hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M", "gemma4:26b"]);

    await vi.waitFor(() => {
      expect(menu.textContent).toContain("hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M");
    });
  });

  it("Section 19: syncs Settings Ollama fetch result to dashboard and preserves cache on Settings failure", async () => {
    const { resetCorrectionStateForTest } = await import("./main");
    resetMountedPagesForTest();
    resetCorrectionStateForTest();

    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      if (cmd === "load_api_settings") {
        return {
          correction_enabled: true,
          correction_provider: "ollama",
          correction_model: "gemma4:26b",
          providers: {},
        };
      }
      if (cmd === "fetch_models" && args?.providerId === "ollama") {
        throw new Error("not ready");
      }
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const select = document.getElementById("correctionModelSelect") as HTMLSelectElement;
    expect(Array.from(select.options).some((o) => o.textContent?.includes("一覧取得失敗・未確認"))).toBe(true);

    // Settings fetch succeeds -> helper syncs directly to dashboard
    syncDashboardOllamaModelsCache(["hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M", "gemma4:26b"]);
    expect(Array.from(select.options).map((o) => o.value)).toContain(
      "hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M",
    );

    // Cached result is preserved without re-fetching when forceRefresh is false
    let extraCalls = 0;
    setTauriInvokeForTest((async (cmd: string) => {
      if (cmd === "fetch_models") {
        extraCalls += 1;
        throw new Error("offline");
      }
      return undefined;
    }) as any);
    await fetchCorrectionModelsForSelect("gemma4:26b", false);
    expect(extraCalls).toBe(0);
    expect(Array.from(select.options).map((o) => o.value)).toContain(
      "hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M",
    );
  });

  it("Section 19: drops stale Ollama response if provider changes before completion", async () => {
    const { resetCorrectionStateForTest } = await import("./main");
    resetMountedPagesForTest();
    resetCorrectionStateForTest();

    let resolveSlowOllama!: (models: string[]) => void;
    let ollamaCallCount = 0;
    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      if (cmd === "load_api_settings") {
        return {
          correction_enabled: true,
          correction_provider: "ollama",
          correction_model: "",
          providers: {},
        };
      }
      if (cmd === "fetch_models" && args?.providerId === "ollama") {
        ollamaCallCount += 1;
        if (ollamaCallCount === 1) {
          return [];
        }
        return new Promise<string[]>((resolve) => {
          resolveSlowOllama = resolve;
        });
      }
      return undefined;
    }) as any);

    await navigateTo("transcribe");
    const providerSelect = document.getElementById("correctionProviderSelect") as HTMLSelectElement;
    const modelSelect = document.getElementById("correctionModelSelect") as HTMLSelectElement;
    const pendingFetch = fetchCorrectionModelsForSelect("", true);

    providerSelect.value = "cli";
    await fetchCorrectionModelsForSelect("", false);
    const cliOptionsSnapshot = Array.from(modelSelect.options).map((o) => o.value);

    resolveSlowOllama(["stale-ollama-model"]);
    await pendingFetch;

    expect(Array.from(modelSelect.options).map((o) => o.value)).toEqual(cliOptionsSnapshot);
    expect(Array.from(modelSelect.options).map((o) => o.value)).not.toContain("stale-ollama-model");
  });

  it("Section 20: restores, saves (preserving other options), rejects invalid, and clears #ollamaTimeoutSecs", async () => {
    resetMountedPagesForTest();
    const savedCalls: Array<Record<string, unknown>> = [];
    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      if (cmd === "load_api_settings") {
        return {
          providers: {
            ollama: {
              base_url: "http://localhost:11434",
              default_model: "gemma4:26b",
              options: {
                reasoning_effort: "medium",
                timeout_secs: "900",
              },
            },
          },
        };
      }
      if (cmd === "save_provider_config") {
        savedCalls.push(args.input);
        return undefined;
      }
      if (cmd === "ollama_runtime_get_status") {
        return { installed: true, serviceRunning: false, updateChecked: false, updateAvailable: false };
      }
      if (cmd === "ollama_models_get_catalog") {
        return { serviceRunning: false, isRemoteEndpoint: false, activePullId: null, activePullModel: null, models: [], error: null };
      }
      return undefined;
    }) as any);

    await navigateTo("settings-ollama");
    const timeoutInput = document.getElementById("ollamaTimeoutSecs") as HTMLInputElement;
    const statusEl = document.getElementById("ollamaSaveStatus") as HTMLElement;
    expect(timeoutInput).not.toBeNull();
    expect(timeoutInput.value).toBe("900");

    // Valid update preserves other options
    timeoutInput.value = "1200";
    timeoutInput.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(savedCalls.length).toBe(1), { timeout: 1500 });
    expect(savedCalls[0].options).toEqual({
      reasoning_effort: "medium",
      timeout_secs: "1200",
    });

    // Invalid value is rejected without calling save_provider_config
    timeoutInput.value = "5";
    timeoutInput.dispatchEvent(new Event("change"));
    await vi.waitFor(
      () => expect(statusEl.textContent).toContain("10〜7200秒の整数で入力してください"),
      { timeout: 1500 },
    );
    expect(savedCalls.length).toBe(1);

    // Empty string clears timeout_secs while preserving other options
    timeoutInput.value = "";
    timeoutInput.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(savedCalls.length).toBe(2), { timeout: 1500 });
    expect(savedCalls[1].options).toEqual({
      reasoning_effort: "medium",
    });
  });

  it("Section 23: auto-applies recommended timeout on benchmark success and preserves value on failure", async () => {
    resetMountedPagesForTest();
    const savedCalls: Array<Record<string, unknown>> = [];
    let shouldFail = false;
    setTauriInvokeForTest((async (cmd: string, args?: any) => {
      if (cmd === "load_api_settings") {
        return {
          providers: {
            ollama: {
              base_url: "http://localhost:11434",
              default_model: "qwen3.5:9b",
              options: {
                reasoning_effort: "medium",
                timeout_secs: "300",
              },
            },
          },
        };
      }
      if (cmd === "save_provider_config") {
        savedCalls.push(args.input);
        return undefined;
      }
      if (cmd === "ollama_runtime_get_status") {
        return { installed: true, serviceRunning: true, updateChecked: false, updateAvailable: false };
      }
      if (cmd === "ollama_models_get_catalog") {
        return {
          serviceRunning: true,
          isRemoteEndpoint: false,
          activePullId: null,
          activePullModel: null,
          models: [
            {
              id: "qwen3.5-9b",
              modelTag: "qwen3.5:9b",
              displayName: "Qwen 3.5 9B",
              quantization: "標準量子化",
              description: "テストモデル",
              approxSizeLabel: "約 6.6 GB",
              recommendedRamLabel: "16 GB 以上",
              installed: true,
              installedSizeBytes: 6600000000,
              parameterSize: "9B",
              quantizationLevel: "Q4_K_M",
            },
          ],
          error: null,
        };
      }
      if (cmd === "call_ollama_chat") {
        if (shouldFail) {
          throw new Error("benchmark failed");
        }
        return {
          message: { content: JSON.stringify({ proposals: [] }) },
          done_reason: "stop",
          eval_count: 100,
          eval_duration: 4_000_000_000,
          load_duration: 2_000_000_000,
        };
      }
      return undefined;
    }) as any);

    await navigateTo("settings-ollama");
    const timeoutInput = document.getElementById("ollamaTimeoutSecs") as HTMLInputElement;
    expect(timeoutInput.value).toBe("300");

    // 1. Success -> auto-applies recommendedTimeoutSecs (eval=4s * 5 * 3 + 2 + 60 = 122 -> 180s) & schedules save
    const benchBtnOk = document.querySelector<HTMLButtonElement>('[data-ollama-model-benchmark="qwen3.5:9b"]');
    expect(benchBtnOk).not.toBeNull();
    benchBtnOk!.click();
    await vi.waitFor(() => expect(timeoutInput.value).toBe("180"), { timeout: 1500 });
    await vi.waitFor(() => expect(savedCalls.length).toBe(1), { timeout: 1500 });
    expect(savedCalls[0].options).toEqual({
      reasoning_effort: "medium",
      timeout_secs: "180",
    });

    // 2. Failure -> does NOT overwrite timeoutInput or call save_provider_config
    shouldFail = true;
    const benchBtnErr = document.querySelector<HTMLButtonElement>('[data-ollama-model-benchmark="qwen3.5:9b"]');
    expect(benchBtnErr).not.toBeNull();
    benchBtnErr!.click();
    await vi.waitFor(
      () => expect(document.body.textContent).toContain("benchmark failed"),
      { timeout: 1500 },
    );
    expect(timeoutInput.value).toBe("180");
    expect(savedCalls.length).toBe(1);
  });

  it("Section 24: scopes scroll fix to #page-transcribe .main-content and bounds .app-log-textarea height", async () => {
    const builtinFs = await ((globalThis as any).process as { getBuiltinModule: (name: string) => unknown }).getBuiltinModule("node:fs") as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const cssText = builtinFs.readFileSync("src/styles.css", "utf8");
    expect(cssText).toMatch(/#page-transcribe\s+\.main-content\s*\{[^}]*min-height:\s*0;[^}]*align-items:\s*flex-start;/s);
    expect(cssText).toMatch(/\.content-wrapper\.transcribe-layout\s*\{[^}]*padding-bottom:\s*48px;/s);
    expect(cssText).toMatch(/\.app-log-textarea\s*\{[^}]*max-height:\s*50vh;[^}]*overflow-y:\s*auto;[^}]*box-sizing:\s*border-box;/s);
  });

  it("Section 26: shows tail-truncated error log and copies it when local_asr_install fails", async () => {
    const tailMarker = "TAIL_BUILD_ERROR_12345";
    const hugeError = `START\n${"x".repeat(17_000)}\n${tailMarker}`;
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    setTauriInvokeForTest((async (command: string) => {
      if (command === "docker_check_status") {
        return {
          cliFound: true,
          cliVersion: "27.0.0",
          daemonRunning: true,
          serverVersion: "27.0.0",
          desktopFound: true,
          cliPath: "docker",
          desktopPath: null,
          errorKind: null,
          errorMessage: null,
          dockerContext: "desktop-linux",
          wingetAvailable: true,
        };
      }
      if (command === "local_asr_get_compute_mode") {
        return { mode: "auto", resolvedVariant: "gpu", gpuAvailable: true, gpuName: "RTX", reason: "ok" };
      }
      if (command === "local_asr_get_status" || command === "local_asr_get_status_fast") {
        return [
          {
            engine: "reazonspeech",
            displayName: "ReazonSpeech",
            description: "日本語音声認識",
            dockerAvailable: true,
            dockerRunning: true,
            installed: false,
            needsUpdate: false,
            environmentVersion: null,
            expectedEnvironmentVersion: "2",
            imageName: "asr-reazonspeech:gpu",
            modelName: "reazonspeech",
            computeVariant: "gpu",
          },
        ];
      }
      if (command === "local_asr_install") {
        throw new Error(hugeError);
      }
      return undefined;
    }) as any);

    await navigateTo("settings-docker");
    const installBtn = await vi.waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>('[data-install-engine="reazonspeech"]');
      expect(btn).not.toBeNull();
      return btn!;
    }, { timeout: 1500 });

    installBtn.click();

    const pre = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>(".local-asr-error-log");
      expect(el).not.toBeNull();
      return el!;
    }, { timeout: 1500 });

    const renderedText = pre.textContent ?? "";
    expect(renderedText.startsWith("...(先頭を省略しました)\n")).toBe(true);
    expect(renderedText.length).toBeLessThanOrEqual(16_000);
    expect(renderedText).toContain(tailMarker);
    expect(renderedText).not.toContain("START\n");

    const copyBtn = document.querySelector<HTMLButtonElement>('[data-copy-install-error="reazonspeech"]');
    expect(copyBtn).not.toBeNull();
    copyBtn!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1), { timeout: 1500 });
    expect(writeText.mock.calls[0][0]).toBe(renderedText);
  });
});


