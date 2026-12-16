import { open as openTauriDialog } from "@tauri-apps/plugin-dialog";
import type { CorrectionMode } from "./correction";
import type { TranscriptDocument } from "./transcript";
import {
  buildOutputBaseName,
  formatCheckedPartsPreview,
  stripFileExtension,
} from "./output-filename";
import { escapeAttr } from "./correction";
import { escapeHtml } from "./docker";

export interface OutputSettingsState {
  outputPath: string;
  customBaseName: string;
  includeDate: boolean;
  includeEngine: boolean;
  includeMode: boolean;
  formats: string[];
}

export interface OutputPreviewContext {
  mediaFileName: string;
  engine: string;
  correctionEnabled: boolean;
  correctionMode: CorrectionMode;
}

const DEFAULT_OUTPUT_SETTINGS_STATE: OutputSettingsState = {
  outputPath: "",
  customBaseName: "",
  includeDate: false,
  includeEngine: false,
  includeMode: false,
  formats: ["txt"],
};

const DEFAULT_PREVIEW_CONTEXT: OutputPreviewContext = {
  mediaFileName: "",
  engine: "local",
  correctionEnabled: false,
  correctionMode: "standard",
};

let sharedState: OutputSettingsState = { ...DEFAULT_OUTPUT_SETTINGS_STATE, formats: ["txt"] };
let transcriptionPreviewContext: OutputPreviewContext = { ...DEFAULT_PREVIEW_CONTEXT };
let editorPreviewContext: OutputPreviewContext | null = null;

export function getOutputSettingsState(): OutputSettingsState {
  return { ...sharedState, formats: [...sharedState.formats] };
}

export function setOutputSettingsState(partial: Partial<OutputSettingsState>): OutputSettingsState {
  sharedState = {
    ...sharedState,
    ...partial,
    formats: partial.formats ? [...partial.formats] : [...sharedState.formats],
  };
  return getOutputSettingsState();
}

export function setOutputPreviewContext(partial: Partial<OutputPreviewContext>): void {
  transcriptionPreviewContext = {
    ...transcriptionPreviewContext,
    ...partial,
  };
}

export function setEditorPreviewContext(ctx: OutputPreviewContext | null): void {
  editorPreviewContext = ctx ? { ...ctx } : null;
}

export function getEffectivePreviewContext(idPrefix: string): OutputPreviewContext {
  if (idPrefix === "editor_" && editorPreviewContext) {
    return {
      ...transcriptionPreviewContext,
      ...editorPreviewContext,
    };
  }
  return { ...transcriptionPreviewContext };
}

export function resetOutputSettingsStateForTest(): void {
  sharedState = { ...DEFAULT_OUTPUT_SETTINGS_STATE, formats: ["txt"] };
  transcriptionPreviewContext = { ...DEFAULT_PREVIEW_CONTEXT };
  editorPreviewContext = null;
}

export function getOutputPanelName(idPrefix: string): string {
  return idPrefix === "" ? "transcription" : idPrefix.replace(/_+$/, "");
}

export function getPanelIds(idPrefix: string) {
  const cap = (name: string) =>
    idPrefix === "" ? name : `${idPrefix}${name}`;
  return {
    panelName: getOutputPanelName(idPrefix),
    outputPathInputId: cap("outputPathInput"),
    browseBtnId: cap("browseOutputPathBtn"),
    fileNameInputId: cap("outputFileNameInput"),
    includeDateId: cap("outputFileNameIncludeDateCheckbox"),
    includeEngineId: cap("outputFileNameIncludeEngineCheckbox"),
    includeModeId: cap("outputFileNameIncludeModeCheckbox"),
    resolvedId: cap("outputFileNameResolved"),
    exportBtnId: cap("exportFormattedBtn"),
  };
}

export function getSelectedOutputFormats(idPrefix = ""): string[] {
  const panelName = getOutputPanelName(idPrefix);
  if (typeof document !== "undefined") {
    const panelEl = document.querySelector(`[data-output-settings-panel="${panelName}"]`);
    if (panelEl) {
      return Array.from(
        panelEl.querySelectorAll<HTMLInputElement>(".output-format-checkbox:checked"),
      ).map((cb) => cb.value);
    }
  }
  return [...sharedState.formats];
}

export function renderOutputSettingsPanelHtml(options: {
  idPrefix: string;
  showExportButton?: boolean;
  title?: string;
}): string {
  const { idPrefix, showExportButton = false, title = "出力設定" } = options;
  const ids = getPanelIds(idPrefix);
  const s = sharedState;
  const isChecked = (fmt: string) => (s.formats.includes(fmt) ? "checked" : "");

  const headerActionHtml = showExportButton
    ? `<button class="btn btn-primary btn-sm" id="${escapeAttr(ids.exportBtnId)}" type="button">
         <span class="material-symbols-outlined">download</span>
         <span>出力設定で書き出す</span>
       </button>`
    : "";

  return `
      <section class="section-card output-settings-panel" data-output-settings-panel="${escapeAttr(ids.panelName)}" data-id-prefix="${escapeAttr(idPrefix)}">
        <div class="section-header output-settings-header">
          <span class="section-title">${escapeHtml(title)}</span>
          ${headerActionHtml}
        </div>
        <div class="settings-grid">
          <div>
            <div class="path-label-row">
              <label class="field-label" for="${escapeAttr(ids.outputPathInputId)}">保存先パス</label>
              <p class="path-hint">指定しない場合はデフォルトのダウンロードフォルダに保存されます</p>
            </div>
            <div class="path-row">
              <input type="text" class="path-input" id="${escapeAttr(ids.outputPathInputId)}" placeholder="/Users/username/Documents/Transcripts" value="${escapeAttr(s.outputPath)}" />
              <button class="btn-icon" id="${escapeAttr(ids.browseBtnId)}" title="フォルダを参照" type="button">
                <span class="material-symbols-outlined">folder_open</span>
              </button>
            </div>
          </div>
          <div>
            <div class="path-label-row">
              <label class="field-label" for="${escapeAttr(ids.fileNameInputId)}">出力ファイル名（拡張子なし）</label>
              <p class="path-hint">空欄時は入力ファイル名を使用</p>
            </div>
            <div class="output-filename-row">
              <input type="text" class="path-input output-filename-input" id="${escapeAttr(ids.fileNameInputId)}" placeholder="空欄時は入力ファイル名を使用" value="${escapeAttr(s.customBaseName)}" />
              <div class="format-options output-filename-options">
                <label class="format-option"><input type="checkbox" id="${escapeAttr(ids.includeDateId)}" ${s.includeDate ? "checked" : ""} /><span>年月日</span></label>
                <label class="format-option"><input type="checkbox" id="${escapeAttr(ids.includeEngineId)}" ${s.includeEngine ? "checked" : ""} /><span>ASR名</span></label>
                <label class="format-option"><input type="checkbox" id="${escapeAttr(ids.includeModeId)}" ${s.includeMode ? "checked" : ""} /><span>モード</span></label>
              </div>
              <span class="output-filename-resolved" id="${escapeAttr(ids.resolvedId)}" aria-live="polite"></span>
            </div>
          </div>
          <div>
            <label class="field-label">出力形式</label>
            <div class="format-options">
              <label class="format-option"><input type="checkbox" class="output-format-checkbox" value="txt" ${isChecked("txt")} /><span>テキスト</span></label>
              <label class="format-option"><input type="checkbox" class="output-format-checkbox" value="json" ${isChecked("json")} /><span>JSON</span></label>
              <label class="format-option"><input type="checkbox" class="output-format-checkbox" value="md" ${isChecked("md")} /><span>Markdown</span></label>
              <label class="format-option"><input type="checkbox" class="output-format-checkbox" value="srt" ${isChecked("srt")} /><span>SRT</span></label>
              <label class="format-option"><input type="checkbox" class="output-format-checkbox" value="csv" ${isChecked("csv")} /><span>CSV</span></label>
              <label class="format-option"><input type="checkbox" class="output-format-checkbox" value="vtt" ${isChecked("vtt")} /><span>VTT</span></label>
            </div>
          </div>
        </div>
      </section>
  `;
}

export function syncOutputSettingsPanel(idPrefix: string): void {
  if (typeof document === "undefined") return;
  const ids = getPanelIds(idPrefix);
  const panelEl = document.querySelector<HTMLElement>(
    `[data-output-settings-panel="${ids.panelName}"]`,
  );
  if (!panelEl) return;

  const pathInput = document.getElementById(ids.outputPathInputId) as HTMLInputElement | null;
  if (pathInput && pathInput.value !== sharedState.outputPath) {
    pathInput.value = sharedState.outputPath;
  }

  const fileNameInput = document.getElementById(ids.fileNameInputId) as HTMLInputElement | null;
  if (fileNameInput && fileNameInput.value !== sharedState.customBaseName) {
    fileNameInput.value = sharedState.customBaseName;
  }

  const dateCb = document.getElementById(ids.includeDateId) as HTMLInputElement | null;
  if (dateCb) dateCb.checked = sharedState.includeDate;

  const engineCb = document.getElementById(ids.includeEngineId) as HTMLInputElement | null;
  if (engineCb) engineCb.checked = sharedState.includeEngine;

  const modeCb = document.getElementById(ids.includeModeId) as HTMLInputElement | null;
  if (modeCb) modeCb.checked = sharedState.includeMode;

  const formatCbs = panelEl.querySelectorAll<HTMLInputElement>(".output-format-checkbox");
  formatCbs.forEach((cb) => {
    cb.checked = sharedState.formats.includes(cb.value);
  });

  const ctx = getEffectivePreviewContext(idPrefix);
  const defaultStem = ctx.mediaFileName ? stripFileExtension(ctx.mediaFileName) : "";
  if (fileNameInput) {
    fileNameInput.placeholder = defaultStem
      ? `${defaultStem}（空欄時）`
      : "空欄時は入力ファイル名を使用";
  }

  const resolvedEl = document.getElementById(ids.resolvedId) as HTMLElement | null;
  if (!resolvedEl) return;

  if (!ctx.mediaFileName && sharedState.customBaseName.trim().length === 0) {
    const previewOnly = formatCheckedPartsPreview({
      includeDate: sharedState.includeDate,
      includeEngine: sharedState.includeEngine,
      includeMode: sharedState.includeMode,
      engine: ctx.engine || "local",
      correctionEnabled: ctx.correctionEnabled,
      correctionMode: ctx.correctionMode,
    });
    resolvedEl.textContent = previewOnly;
    resolvedEl.title = previewOnly;
    resolvedEl.classList.remove("is-error");
    return;
  }

  const res = buildOutputBaseName({
    customBaseName: sharedState.customBaseName,
    mediaFileName: ctx.mediaFileName || "transcript",
    includeDate: sharedState.includeDate,
    includeEngine: sharedState.includeEngine,
    includeMode: sharedState.includeMode,
    engine: ctx.engine || "local",
    correctionEnabled: ctx.correctionEnabled,
    correctionMode: ctx.correctionMode,
  });
  if (res.ok) {
    resolvedEl.textContent = res.value;
    resolvedEl.title = res.value;
    resolvedEl.classList.remove("is-error");
  } else {
    resolvedEl.textContent = res.error;
    resolvedEl.title = res.error;
    resolvedEl.classList.add("is-error");
  }
}

export function syncAllOutputSettingsPanels(): void {
  if (typeof document === "undefined") return;
  const panels = document.querySelectorAll<HTMLElement>("[data-output-settings-panel]");
  panels.forEach((panel) => {
    const idPrefix = panel.dataset.idPrefix ?? "";
    syncOutputSettingsPanel(idPrefix);
  });
}

export interface BindOutputSettingsPanelOptions {
  idPrefix: string;
  invokeTauri?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  browseDirectory?: () => Promise<string | null>;
  onExportClick?: () => void | Promise<unknown>;
}

export function bindOutputSettingsPanel(options: BindOutputSettingsPanelOptions): void {
  if (typeof document === "undefined") return;
  const { idPrefix, invokeTauri, browseDirectory, onExportClick } = options;
  const ids = getPanelIds(idPrefix);
  const panelEl = document.querySelector<HTMLElement>(
    `[data-output-settings-panel="${ids.panelName}"]`,
  );
  if (!panelEl) return;

  const persistPath = (path: string) => {
    if (!invokeTauri) return;
    void invokeTauri("save_output_path", { path }).catch((e: unknown) => {
      console.error("save_output_path error:", e);
    });
  };

  const persistFileNameSettings = () => {
    if (!invokeTauri) return;
    void invokeTauri("save_output_file_name_settings", {
      customName: sharedState.customBaseName,
      includeDate: sharedState.includeDate,
      includeEngine: sharedState.includeEngine,
      includeMode: sharedState.includeMode,
    }).catch((e: unknown) => {
      console.error("save_output_file_name_settings error:", e);
    });
  };

  const pathInput = document.getElementById(ids.outputPathInputId) as HTMLInputElement | null;
  if (pathInput) {
    pathInput.addEventListener("input", () => {
      setOutputSettingsState({ outputPath: pathInput.value });
      syncAllOutputSettingsPanels();
    });
    pathInput.addEventListener("change", () => {
      setOutputSettingsState({ outputPath: pathInput.value });
      syncAllOutputSettingsPanels();
      persistPath(pathInput.value);
    });
  }

  const browseBtn = document.getElementById(ids.browseBtnId);
  if (browseBtn) {
    browseBtn.addEventListener("click", async () => {
      try {
        const folder = browseDirectory
          ? await browseDirectory()
          : await (async () => {
              const selected = await openTauriDialog({ directory: true, multiple: false });
              return typeof selected === "string" ? selected : null;
            })();
        if (folder) {
          setOutputSettingsState({ outputPath: folder });
          syncAllOutputSettingsPanels();
          persistPath(folder);
        }
      } catch (e) {
        console.error("browseOutputPath error:", e);
      }
    });
  }

  const fileNameInput = document.getElementById(ids.fileNameInputId) as HTMLInputElement | null;
  const includeDateCb = document.getElementById(ids.includeDateId) as HTMLInputElement | null;
  const includeEngineCb = document.getElementById(ids.includeEngineId) as HTMLInputElement | null;
  const includeModeCb = document.getElementById(ids.includeModeId) as HTMLInputElement | null;

  const syncFileNameFromDom = (persist: boolean) => {
    setOutputSettingsState({
      customBaseName: fileNameInput?.value ?? "",
      includeDate: includeDateCb?.checked ?? false,
      includeEngine: includeEngineCb?.checked ?? false,
      includeMode: includeModeCb?.checked ?? false,
    });
    syncAllOutputSettingsPanels();
    if (persist) {
      persistFileNameSettings();
    }
  };

  if (fileNameInput) {
    fileNameInput.addEventListener("input", () => syncFileNameFromDom(false));
    fileNameInput.addEventListener("change", () => syncFileNameFromDom(true));
    fileNameInput.addEventListener("blur", () => syncFileNameFromDom(true));
  }
  includeDateCb?.addEventListener("change", () => syncFileNameFromDom(true));
  includeEngineCb?.addEventListener("change", () => syncFileNameFromDom(true));
  includeModeCb?.addEventListener("change", () => syncFileNameFromDom(true));

  const formatCbs = panelEl.querySelectorAll<HTMLInputElement>(".output-format-checkbox");
  formatCbs.forEach((cb) => {
    cb.addEventListener("change", () => {
      const formats = Array.from(
        panelEl.querySelectorAll<HTMLInputElement>(".output-format-checkbox:checked"),
      ).map((el) => el.value);
      setOutputSettingsState({ formats });
      syncAllOutputSettingsPanels();
    });
  });

  if (onExportClick) {
    const exportBtn = document.getElementById(ids.exportBtnId);
    exportBtn?.addEventListener("click", () => {
      void onExportClick();
    });
  }

  syncOutputSettingsPanel(idPrefix);
}

function formatSecTimestamp(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const sStr = s.toFixed(3).padStart(6, "0");
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${sStr}`;
}

function escapeCsvCell(value: string): string {
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildFormattedTranscriptOutputs(
  doc: TranscriptDocument,
  txtContent: string,
  outputFormats: string[],
): {
  files: Array<{ format: string; ext: string; content: string }>;
  vttContent: string | null;
  skippedFormats: string[];
} {
  const vttContent =
    doc.segments.length > 0
      ? [
          "WEBVTT",
          ...doc.segments.map(
            (s, idx) =>
              `${idx + 1}\n${formatSecTimestamp(s.start)} --> ${formatSecTimestamp(s.end)}\n${s.text}`,
          ),
        ].join("\n\n")
      : null;

  const files: Array<{ format: string; ext: string; content: string }> = [];
  const skippedFormats: string[] = [];

  for (const fmt of outputFormats) {
    switch (fmt) {
      case "txt":
        files.push({ format: "txt", ext: "txt", content: txtContent });
        break;
      case "json":
        files.push({ format: "json", ext: "json", content: JSON.stringify(doc, null, 2) });
        break;
      case "md": {
        const header = [
          `# ${doc.mediaFileName}`,
          "",
          `- Engine: ${doc.sourceEngine || "cloud:google_stt"}`,
          `- Language: ${doc.language || ""}`,
          "",
        ].join("\n");
        const body =
          doc.segments.length > 0
            ? doc.segments
                .map((s) => `- **[${formatSecTimestamp(s.start)} - ${formatSecTimestamp(s.end)}]** ${s.text}`)
                .join("\n")
            : txtContent;
        files.push({ format: "md", ext: "md", content: `${header}${body}\n` });
        break;
      }
      case "csv": {
        const rows =
          doc.segments.length > 0
            ? doc.segments.map(
                (s) =>
                  `${formatSecTimestamp(s.start)},${formatSecTimestamp(s.end)},${escapeCsvCell(s.text)}`,
              )
            : [`, ,${escapeCsvCell(txtContent)}`.replace(", ,", ",,")];
        files.push({
          format: "csv",
          ext: "csv",
          content: ["start,end,text", ...rows].join("\n") + "\n",
        });
        break;
      }
      case "srt": {
        if (doc.segments.length === 0) {
          skippedFormats.push("srt");
        } else {
          const srtContent = doc.segments
            .map(
              (s, idx) =>
                `${idx + 1}\n${formatSecTimestamp(s.start).replace(".", ",")} --> ${formatSecTimestamp(s.end).replace(".", ",")}\n${s.text}`,
            )
            .join("\n\n");
          files.push({ format: "srt", ext: "srt", content: srtContent });
        }
        break;
      }
      case "vtt": {
        if (vttContent === null) {
          skippedFormats.push("vtt");
        } else {
          files.push({ format: "vtt", ext: "vtt", content: vttContent });
        }
        break;
      }
      default:
        break;
    }
  }

  return { files, vttContent, skippedFormats };
}
