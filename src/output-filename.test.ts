import { describe, expect, it } from "vitest";
import {
  OUTPUT_BASE_NAME_MAX_LEN,
  buildExpectedOutputFileNames,
  buildOutputBaseName,
  formatCheckedPartsPreview,
  stripFileExtension,
  validateOutputBaseName,
} from "./output-filename";

describe("output-filename", () => {
  const fixedDate = new Date(2026, 11, 11, 14, 0, 11); // 2026-12-11

  it("strips file extensions accurately including multi-dot and no-extension files", () => {
    expect(stripFileExtension("dialogue01_part01.wav")).toBe("dialogue01_part01");
    expect(stripFileExtension("meeting.2026.final.mp3")).toBe("meeting.2026.final");
    expect(stripFileExtension("noext")).toBe("noext");
    expect(stripFileExtension("C:\\foo\\bar\\clip.wav")).toBe("clip");
  });

  it("uses input filename stem unchanged when customBaseName is empty and all checkboxes are off", () => {
    const res = buildOutputBaseName({
      customBaseName: "   ",
      mediaFileName: "dialogue01_part01.wav",
      includeDate: false,
      includeEngine: false,
      includeMode: false,
      engine: "kotoba-whisper-v2",
      correctionEnabled: true,
      correctionMode: "standard",
      now: fixedDate,
    });
    expect(res).toEqual({ ok: true, value: "dialogue01_part01" });
  });

  it("prefixes YYYY-MM-DD- when 年月日 is checked and appends ASR名/モード with underscores", () => {
    const dateWithCustom = buildOutputBaseName({
      customBaseName: "テスト",
      mediaFileName: "dialogue01_part01.wav",
      includeDate: true,
      includeEngine: false,
      includeMode: false,
      engine: "kotoba-whisper-v2",
      correctionEnabled: true,
      correctionMode: "standard",
      now: fixedDate,
    });
    expect(dateWithCustom).toEqual({
      ok: true,
      value: "2026-12-11-テスト",
    });

    const dateWithDefaultStem = buildOutputBaseName({
      customBaseName: "",
      mediaFileName: "dialogue01_part01.wav",
      includeDate: true,
      includeEngine: false,
      includeMode: false,
      engine: "kotoba-whisper-v2",
      correctionEnabled: true,
      correctionMode: "standard",
      now: fixedDate,
    });
    expect(dateWithDefaultStem).toEqual({
      ok: true,
      value: "2026-12-11-dialogue01_part01",
    });

    const allOn = buildOutputBaseName({
      customBaseName: "",
      mediaFileName: "dialogue01_part01.wav",
      includeDate: true,
      includeEngine: true,
      includeMode: true,
      engine: "kotoba-whisper-v2",
      correctionEnabled: true,
      correctionMode: "moderate",
      now: fixedDate,
    });
    expect(allOn).toEqual({
      ok: true,
      value: "2026-12-11-dialogue01_part01_kotoba-whisper-v2_moderate",
    });

    const dateAndModeOffLlm = buildOutputBaseName({
      customBaseName: "meeting_notes",
      mediaFileName: "dialogue01_part01.wav",
      includeDate: true,
      includeEngine: false,
      includeMode: true,
      engine: "google_stt",
      correctionEnabled: false,
      correctionMode: "aggressive",
      now: fixedDate,
    });
    expect(dateAndModeOffLlm).toEqual({
      ok: true,
      value: "2026-12-11-meeting_notes_raw",
    });

    const engineSanitized = buildOutputBaseName({
      customBaseName: "test",
      mediaFileName: "clip.wav",
      includeDate: false,
      includeEngine: true,
      includeMode: false,
      engine: "local/whisper:v2",
      correctionEnabled: true,
      correctionMode: "standard",
      now: fixedDate,
    });
    expect(engineSanitized).toEqual({
      ok: true,
      value: "test_local-whisper-v2",
    });
  });

  it("rejects total length exceeding 120 chars after suffixes are appended", () => {
    const longBase = "a".repeat(115);
    const res = buildOutputBaseName({
      customBaseName: longBase,
      mediaFileName: "clip.wav",
      includeDate: true, // +11 chars ("2026-12-11-") -> 126 > 120
      includeEngine: false,
      includeMode: false,
      engine: "kotoba-whisper-v2",
      correctionEnabled: false,
      correctionMode: "standard",
      now: fixedDate,
    });
    expect(res.ok).toBe(false);
  });

  it("rejects path traversal, Windows forbidden chars, control chars, trailing dot/space, reserved names, and >120 chars", () => {
    expect(validateOutputBaseName("").ok).toBe(false);
    expect(validateOutputBaseName("   ").ok).toBe(false);
    expect(validateOutputBaseName(".").ok).toBe(false);
    expect(validateOutputBaseName("..").ok).toBe(false);
    expect(validateOutputBaseName("../escape").ok).toBe(false);
    expect(validateOutputBaseName("sub/name").ok).toBe(false);
    expect(validateOutputBaseName("sub\\name").ok).toBe(false);
    expect(validateOutputBaseName("a:b").ok).toBe(false);
    expect(validateOutputBaseName("a*b").ok).toBe(false);
    expect(validateOutputBaseName("a?b").ok).toBe(false);
    expect(validateOutputBaseName('a"b').ok).toBe(false);
    expect(validateOutputBaseName("a<b").ok).toBe(false);
    expect(validateOutputBaseName("a>b").ok).toBe(false);
    expect(validateOutputBaseName("a|b").ok).toBe(false);
    expect(validateOutputBaseName("a\x00b").ok).toBe(false);
    expect(validateOutputBaseName("trailing.").ok).toBe(false);
    expect(validateOutputBaseName("trailing ").ok).toBe(false);
    expect(validateOutputBaseName("CON").ok).toBe(false);
    expect(validateOutputBaseName("nul").ok).toBe(false);
    expect(validateOutputBaseName("COM1.txt").ok).toBe(false);
    expect(validateOutputBaseName("lpt9").ok).toBe(false);

    const exact120 = "あ".repeat(OUTPUT_BASE_NAME_MAX_LEN);
    const over120 = "あ".repeat(OUTPUT_BASE_NAME_MAX_LEN + 1);
    expect(validateOutputBaseName(exact120)).toEqual({ ok: true, value: exact120 });
    expect(validateOutputBaseName(over120).ok).toBe(false);
  });

  it("formats display-only checked parts preview when no input file or custom name is set", () => {
    expect(
      formatCheckedPartsPreview({
        includeDate: false,
        includeEngine: false,
        includeMode: false,
        engine: "kotoba-whisper-v2",
        correctionEnabled: true,
        correctionMode: "standard",
        now: fixedDate,
      }),
    ).toBe("");

    expect(
      formatCheckedPartsPreview({
        includeDate: true,
        includeEngine: false,
        includeMode: false,
        engine: "kotoba-whisper-v2",
        correctionEnabled: true,
        correctionMode: "standard",
        now: fixedDate,
      }),
    ).toBe("2026-12-11");

    expect(
      formatCheckedPartsPreview({
        includeDate: true,
        includeEngine: true,
        includeMode: true,
        engine: "kotoba-whisper-v2",
        correctionEnabled: true,
        correctionMode: "moderate",
        now: fixedDate,
      }),
    ).toBe("2026-12-11-kotoba-whisper-v2_moderate");

    expect(
      formatCheckedPartsPreview({
        includeDate: false,
        includeEngine: false,
        includeMode: true,
        engine: "kotoba-whisper-v2",
        correctionEnabled: false,
        correctionMode: "standard",
        now: fixedDate,
      }),
    ).toBe("raw");
  });

  it("builds expected output filenames with optional .asrc.json", () => {
    expect(buildExpectedOutputFileNames("clip_01", ["txt", "json", "vtt"], false)).toEqual([
      "clip_01.txt",
      "clip_01.json",
      "clip_01.vtt",
    ]);
    expect(buildExpectedOutputFileNames("clip_01", ["txt", "vtt"], true)).toEqual([
      "clip_01.txt",
      "clip_01.vtt",
      "clip_01.asrc.json",
    ]);
  });
});
