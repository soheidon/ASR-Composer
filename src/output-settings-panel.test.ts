// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  renderOutputSettingsPanelHtml,
  bindOutputSettingsPanel,
  setOutputPreviewContext,
  getSelectedOutputFormats,
  getOutputSettingsState,
  resetOutputSettingsStateForTest,
  buildFormattedTranscriptOutputs,
} from "./output-settings-panel";
import type { TranscriptDocument } from "./transcript";

describe("output-settings-panel two-way sync & formatting", () => {
  beforeEach(() => {
    resetOutputSettingsStateForTest();
    document.body.innerHTML = "";
  });

  it("synchronizes path, filename, checkboxes, and formats bidirectionally across transcription and editor panels without duplicating getSelectedOutputFormats", () => {
    setOutputPreviewContext({
      mediaFileName: "dialogue01.wav",
      engine: "kotoba-whisper",
      correctionEnabled: true,
      correctionMode: "standard",
    });

    document.body.innerHTML = `
      <div id="page-transcription">${renderOutputSettingsPanelHtml({ idPrefix: "" })}</div>
      <div id="page-editor">${renderOutputSettingsPanelHtml({ idPrefix: "editor_", showExportButton: true })}</div>
    `;

    const invokeMock = vi.fn(async () => null);
    bindOutputSettingsPanel({ idPrefix: "", invokeTauri: invokeMock as any });
    bindOutputSettingsPanel({ idPrefix: "editor_", invokeTauri: invokeMock as any });

    // 1. Editing path in editor panel immediately updates transcription panel
    const edPath = document.getElementById("editor_outputPathInput") as HTMLInputElement;
    const trPath = document.getElementById("outputPathInput") as HTMLInputElement;
    edPath.value = "C:\\Exports";
    edPath.dispatchEvent(new Event("input", { bubbles: true }));
    expect(trPath.value).toBe("C:\\Exports");
    expect(getOutputSettingsState().outputPath).toBe("C:\\Exports");

    // 2. Editing filename & checking Date in transcription panel immediately updates editor panel
    const trName = document.getElementById("outputFileNameInput") as HTMLInputElement;
    const edName = document.getElementById("editor_outputFileNameInput") as HTMLInputElement;
    const trDate = document.getElementById("outputFileNameIncludeDateCheckbox") as HTMLInputElement;
    const edDate = document.getElementById("editor_outputFileNameIncludeDateCheckbox") as HTMLInputElement;

    trName.value = "custom_memo";
    trName.dispatchEvent(new Event("input", { bubbles: true }));
    expect(edName.value).toBe("custom_memo");

    trDate.checked = true;
    trDate.dispatchEvent(new Event("change", { bubbles: true }));
    expect(edDate.checked).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(
      "save_output_file_name_settings",
      expect.objectContaining({
        customName: "custom_memo",
        includeDate: true,
      }),
    );

    // 3. Checking SRT format in editor panel updates transcription panel & scoped format read has no duplicates
    const edSrt = document.querySelector<HTMLInputElement>(
      '[data-output-settings-panel="editor"] .output-format-checkbox[value="srt"]',
    )!;
    const trSrt = document.querySelector<HTMLInputElement>(
      '[data-output-settings-panel="transcription"] .output-format-checkbox[value="srt"]',
    )!;
    edSrt.checked = true;
    edSrt.dispatchEvent(new Event("change", { bubbles: true }));
    expect(trSrt.checked).toBe(true);

    // Scoped read must return ["txt", "srt"] (not ["txt", "srt", "txt", "srt"])
    expect(getSelectedOutputFormats("")).toEqual(["txt", "srt"]);
    expect(getSelectedOutputFormats("editor_")).toEqual(["txt", "srt"]);
  });

  it("buildFormattedTranscriptOutputs generates txt, json, md, srt, csv, and vtt", () => {
    const doc: TranscriptDocument = {
      schemaVersion: 1,
      mediaPath: "C:\\sample.wav",
      mediaFileName: "sample.wav",
      createdAt: "2026-12-11T00:00:00Z",
      updatedAt: "2026-12-11T00:00:00Z",
      language: "ja",
      sourceEngine: "kotoba-whisper",
      sourceRunId: "r1",
      segments: [
        {
          id: "seg-1",
          start: 0,
          end: 2.5,
          speaker: "SPEAKER_00",
          originalSpeaker: "SPEAKER_00",
          text: "こんにちは",
          originalText: "こんにちは",
          sourceEngine: "kotoba-whisper",
          sourceSegmentId: "1",
          sourceRunId: "r1",
          status: "raw",
        },
      ],
    };

    const out = buildFormattedTranscriptOutputs(doc, "こんにちは", ["txt", "json", "md", "srt", "csv", "vtt"]);
    expect(out.skippedFormats).toEqual([]);
    expect(out.files.map((f) => f.ext)).toEqual(["txt", "json", "md", "srt", "csv", "vtt"]);
    expect(out.files.find((f) => f.ext === "srt")?.content).toContain("00:00:00,000 --> 00:00:02,500");
    expect(out.files.find((f) => f.ext === "vtt")?.content).toContain("WEBVTT");
  });
});
