import { describe, it, expect, vi } from "vitest";
import {
  runContextConsistencyCheck,
  CONTEXT_CHECK_BATCH_SIZE,
} from "./context-check";
import type { TranscriptDocument } from "./transcript";

function makeDoc(texts: Array<{ id: string; text: string; originalText?: string }>): TranscriptDocument {
  return {
    schemaVersion: 1,
    mediaPath: "C:\\audio\\sample.wav",
    mediaFileName: "sample.wav",
    createdAt: "2026-12-11T00:00:00Z",
    updatedAt: "2026-12-11T00:00:00Z",
    language: "ja",
    sourceEngine: "kotoba-whisper",
    sourceRunId: "run-1",
    segments: texts.map((item, idx) => ({
      id: item.id,
      start: idx * 2,
      end: idx * 2 + 1.5,
      speaker: idx % 2 === 0 ? "SPEAKER_00" : "SPEAKER_01",
      originalSpeaker: idx % 2 === 0 ? "SPEAKER_00" : "SPEAKER_01",
      text: item.text,
      originalText: item.originalText ?? item.text,
      sourceEngine: "kotoba-whisper",
      sourceSegmentId: String(idx + 1),
      sourceRunId: "run-1",
      status: item.originalText && item.originalText !== item.text ? "edited" : "raw",
    })),
  };
}

describe("Context Consistency Check", () => {
  it("detects conversation flow mismatch with originalText + compareHints over call_correction_llm", async () => {
    const doc = makeDoc([
      { id: "seg-000022", text: "あってもあれか" },
      { id: "seg-000023", text: "また会う。", originalText: "またおう" },
      { id: "seg-000024", text: "あれだよね？" },
    ]);

    const invokeMock = vi.fn().mockResolvedValue({
      content: JSON.stringify({
        issues: [
          {
            segmentId: "seg-000023",
            suggestedText: "まだ。",
            reason: "前後の流れから「また会う。」は不自然であり、エンジン2の「まだ。」と原文「またおう」に合致する。",
          },
          {
            segmentId: "seg-000022",
            suggestedText: "あってもあれか", // 無変更 -> 除外されるべき
            reason: "unchanged",
          },
          {
            segmentId: "non-existent",
            suggestedText: "dummy",
            reason: "invalid id",
          },
        ],
      }),
    });

    const issues = await runContextConsistencyCheck({
      document: doc,
      providerId: "cli:codex",
      model: "gpt-6-luna",
      compareHints: {
        "seg-000023": {
          engine1Label: "Kotoba Whisper v2.0",
          engine1Text: "またおう",
          engine2Label: "ReazonSpeech v2.0",
          engine2Text: "まだ。",
        },
      },
      invokeTauri: invokeMock,
    });

    expect(invokeMock).toHaveBeenCalledWith(
      "call_correction_llm",
      expect.objectContaining({
        input: expect.objectContaining({
          providerId: "cli:codex",
          model: "gpt-6-luna",
        }),
      }),
    );

    const sentUserPrompt = invokeMock.mock.calls[0][1].input.messages[1].content as string;
    expect(sentUserPrompt).toContain("原文: またおう");
    expect(sentUserPrompt).toContain("ReazonSpeech v2.0: まだ。");

    expect(issues).toEqual([
      {
        segmentId: "seg-000023",
        suggestedText: "まだ。",
        reason: "前後の流れから「また会う。」は不自然であり、エンジン2の「まだ。」と原文「またおう」に合致する。",
      },
    ]);
  });

  it("uses call_ollama_chat for ollama provider and discards partial results when cancelled in later batch", async () => {
    const items = Array.from({ length: CONTEXT_CHECK_BATCH_SIZE + 2 }, (_, i) => ({
      id: `seg-${i + 1}`,
      text: `発話${i + 1}`,
    }));
    const doc = makeDoc(items);
    let cancelled = false;
    let callCount = 0;
    const invokeMock = vi.fn().mockImplementation(async () => {
      callCount++;
      if (callCount === 2) {
        cancelled = true;
      }
      return {
        message: {
          content: JSON.stringify({
            issues:
              callCount === 1
                ? [
                    {
                      segmentId: "seg-1",
                      suggestedText: "修正1",
                      reason: "理由1",
                    },
                  ]
                : [],
          }),
        },
      };
    });

    const issues = await runContextConsistencyCheck({
      document: doc,
      providerId: "ollama",
      baseUrl: "http://localhost:11434",
      model: "gemma3:4b",
      invokeTauri: invokeMock,
      isCancelled: () => cancelled,
    });

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(invokeMock).toHaveBeenCalledWith(
      "call_ollama_chat",
      expect.objectContaining({
        input: expect.objectContaining({
          baseUrl: "http://localhost:11434",
          model: "gemma3:4b",
        }),
      }),
    );
    expect(issues).toEqual([]);
  });
});
