import { describe, it, expect, vi } from "vitest";
import {
  buildCompareCorrectionInput,
  validateCompareCorrectionBatchOutput,
  runCompareCorrection,
  OllamaCompareCorrectionProvider,
  type CompareCorrectionItem,
  type CompareCorrectionProvider,
} from "./compare-correction";
import type { MultiEngineSession } from "./multi-asr";
import { alignMultiEngineSession } from "./multi-asr";
import type { TranscriptDocument, TranscriptSegment } from "./transcript";

function makeSeg(
  id: string,
  start: number,
  end: number,
  text: string,
  speaker: string | null,
  sourceEngine: string,
): TranscriptSegment {
  return {
    id,
    start,
    end,
    text,
    speaker,
    originalText: text,
    originalSpeaker: speaker,
    sourceEngine,
    sourceSegmentId: id,
    sourceRunId: "run-1",
    status: "raw",
  };
}

function makeDoc(engine: string, segments: TranscriptSegment[], textWithoutTiming?: string): TranscriptDocument {
  return {
    schemaVersion: 1,
    mediaPath: "audio.wav",
    mediaFileName: "audio.wav",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    language: "ja",
    sourceEngine: engine,
    sourceRunId: "run-1",
    segments,
    ...(textWithoutTiming ? { transcriptTextWithoutTiming: textWithoutTiming } : {}),
  };
}

describe("compare-correction.ts", () => {
  it("builds compare input with aligned candidates, unaligned partner segments, and timeless partner text", () => {
    const anchorDoc = makeDoc("cloud:google_stt", [
      makeSeg("gword-1", 0, 0.5, "今日", "S1", "cloud:google_stt"),
      makeSeg("gword-2", 0.5, 1.0, "は", "S1", "cloud:google_stt"),
    ]);
    const partnerDoc = makeDoc("local:kotoba-whisper", [
      makeSeg("k-1", 0, 1.0, "今日は", null, "local:kotoba-whisper"),
      makeSeg("k-2", 3.0, 4.0, "未整列区間", null, "local:kotoba-whisper"),
    ]);

    const session: MultiEngineSession = {
      sessionId: "sess-1",
      mediaPath: "audio.wav",
      mediaFileName: "audio.wav",
      expectedDurationSec: 5,
      anchorEngineId: "cloud:google_stt",
      createdAt: "2026-01-01T00:00:00Z",
      results: {
        "cloud:google_stt": {
          engineId: "cloud:google_stt",
          displayName: "Google STT",
          document: anchorDoc,
          durationSec: 5,
          completedAt: "2026-01-01T00:00:00Z",
          timingGranularity: "segment",
        },
        "local:kotoba-whisper": {
          engineId: "local:kotoba-whisper",
          displayName: "Kotoba Whisper",
          document: partnerDoc,
          durationSec: 5,
          completedAt: "2026-01-01T00:00:00Z",
          timingGranularity: "segment",
        },
      },
    };

    const alignment = alignMultiEngineSession(session);
    const input = buildCompareCorrectionInput({
      session,
      alignment,
      anchorEngineId: "cloud:google_stt",
      partnerEngineId: "local:kotoba-whisper",
    });

    expect(input.items).toHaveLength(2);
    expect(input.items[0].partnerCandidates[0].text).toBe("今日は");
    expect(input.unalignedPartnerSegments).toHaveLength(1);
    expect(input.unalignedPartnerSegments[0].segmentId).toBe("k-2");

    // Timeless partner case
    const timelessSession: MultiEngineSession = {
      ...session,
      results: {
        ...session.results,
        "cloud:xiaomi_mimo_asr": {
          engineId: "cloud:xiaomi_mimo_asr",
          displayName: "Xiaomi MiMo",
          document: makeDoc("cloud:xiaomi_mimo_asr", [], "今日は晴れです"),
          durationSec: 5,
          completedAt: "2026-01-01T00:00:00Z",
          timingGranularity: "whole_audio",
        },
      },
    };
    const timelessAlignment = alignMultiEngineSession(timelessSession);
    const timelessInput = buildCompareCorrectionInput({
      session: timelessSession,
      alignment: timelessAlignment,
      anchorEngineId: "cloud:google_stt",
      partnerEngineId: "cloud:xiaomi_mimo_asr",
    });
    expect(timelessInput.partnerWholeTextWithoutTiming).toBe("今日は晴れです");
  });

  it("validates structured correction output and rejects unknown, duplicate, or missing segment IDs", () => {
    const targets: CompareCorrectionItem[] = [
      {
        segmentId: "s1",
        start: 0,
        end: 1,
        speaker: null,
        anchorEngineId: "a",
        anchorText: "A",
        partnerCandidates: [],
      },
      {
        segmentId: "s2",
        start: 1,
        end: 2,
        speaker: null,
        anchorEngineId: "a",
        anchorText: "B",
        partnerCandidates: [],
      },
    ];

    expect(
      validateCompareCorrectionBatchOutput(targets, [
        { segmentId: "s1", correctedText: "A" },
        { segmentId: "s2", correctedText: "B" },
      ]),
    ).toEqual([
      { segmentId: "s1", correctedText: "A" },
      { segmentId: "s2", correctedText: "B" },
    ]);

    expect(() =>
      validateCompareCorrectionBatchOutput(targets, [{ segmentId: "unknown", correctedText: "A" }]),
    ).toThrow(/未知/);

    expect(() =>
      validateCompareCorrectionBatchOutput(targets, [
        { segmentId: "s1", correctedText: "A" },
        { segmentId: "s1", correctedText: "A2" },
      ]),
    ).toThrow(/重複/);

    expect(() =>
      validateCompareCorrectionBatchOutput(targets, [{ segmentId: "s1", correctedText: "A" }]),
    ).toThrow(/欠落/);
  });

  it("runCompareCorrection preserves anchor id, start, end, and speaker in finalDocument", async () => {
    const anchorDoc = makeDoc("cloud:google_stt", [
      makeSeg("gword-1", 0.25, 0.75, "きょお", "SpeakerA", "cloud:google_stt"),
      makeSeg("gword-2", 0.75, 1.25, "は", "SpeakerA", "cloud:google_stt"),
    ]);
    const partnerDoc = makeDoc("local:kotoba-whisper", [
      makeSeg("k-1", 0.2, 1.3, "今日は", null, "local:kotoba-whisper"),
    ]);
    const session: MultiEngineSession = {
      sessionId: "sess-2",
      mediaPath: "audio.wav",
      mediaFileName: "audio.wav",
      expectedDurationSec: 5,
      anchorEngineId: "cloud:google_stt",
      createdAt: "2026-01-01T00:00:00Z",
      results: {
        "cloud:google_stt": {
          engineId: "cloud:google_stt",
          displayName: "Google STT",
          document: anchorDoc,
          durationSec: 5,
          completedAt: "2026-01-01T00:00:00Z",
          timingGranularity: "segment",
        },
        "local:kotoba-whisper": {
          engineId: "local:kotoba-whisper",
          displayName: "Kotoba Whisper",
          document: partnerDoc,
          durationSec: 5,
          completedAt: "2026-01-01T00:00:00Z",
          timingGranularity: "segment",
        },
      },
    };
    const alignment = alignMultiEngineSession(session);

    const mockProvider: CompareCorrectionProvider = {
      async correctBatch(req) {
        return req.targets.map((t) => ({
          segmentId: t.segmentId,
          correctedText: t.segmentId === "gword-1" ? "今日" : t.anchorText,
        }));
      },
    };

    const runResult = await runCompareCorrection({
      session,
      alignment,
      anchorEngineId: "cloud:google_stt",
      partnerEngineId: "local:kotoba-whisper",
      provider: mockProvider,
    });

    expect(runResult.status).toBe("success");
    if (runResult.status === "success") {
      expect(runResult.corrections).toHaveLength(2);
      expect(runResult.finalDocument.segments[0]).toMatchObject({
        id: "gword-1",
        start: 0.25,
        end: 0.75,
        text: "今日",
        speaker: "SpeakerA",
      });
      expect(runResult.finalDocument.segments[1].start).toBe(0.75);
      expect(runResult.finalDocument.segments[1].end).toBe(1.25);
    }
  });

  it("OllamaCompareCorrectionProvider が cli:antigravity / api:openai 指定時に call_correction_llm を呼び出す", async () => {
    const { OllamaCompareCorrectionProvider } = await import("./compare-correction");
    for (const providerId of ["cli:antigravity", "api:openai"]) {
      const mockInvoke = vi.fn().mockResolvedValue({
        content: JSON.stringify({
          corrections: [{ segmentId: "gword-1", correctedText: "今日" }],
        }),
      });
      const provider = new OllamaCompareCorrectionProvider({
        providerId,
        baseUrl: "",
        model: "test-model",
        reasoningEffort: "high",
        invokeTauri: mockInvoke as any,
      });

      const out = await provider.correctBatch({
        anchorEngineId: "e1",
        partnerEngineId: "e2",
        targets: [
          {
            segmentId: "gword-1",
            start: 0,
            end: 1,
            speaker: "S1",
            anchorEngineId: "e1",
            anchorText: "きょう",
            partnerCandidates: [],
          },
        ],
        unalignedPartnerSegments: [],
      });

      expect(mockInvoke).toHaveBeenCalledWith("call_correction_llm", {
        input: expect.objectContaining({
          providerId,
          model: "test-model",
          reasoningEffort: "high",
        }),
      });
      expect(out).toEqual([{ segmentId: "gword-1", correctedText: "今日" }]);
    }
  });

  it("OllamaCompareCorrectionProvider が ollama 指定時に call_ollama_chat を input ラッパー付きで呼び出す", async () => {
    const { OllamaCompareCorrectionProvider } = await import("./compare-correction");
    const mockInvoke = vi.fn().mockResolvedValue({
      message: {
        content: JSON.stringify({
          corrections: [{ segmentId: "gword-1", correctedText: "今日" }],
        }),
      },
    });
    const provider = new OllamaCompareCorrectionProvider({
      providerId: "ollama",
      baseUrl: "http://localhost:11434",
      model: "gemma4:e4b",
      invokeTauri: mockInvoke as any,
    });

    const out = await provider.correctBatch({
      anchorEngineId: "e1",
      partnerEngineId: "e2",
      targets: [
        {
          segmentId: "gword-1",
          start: 0,
          end: 1,
          speaker: "S1",
          anchorEngineId: "e1",
          anchorText: "きょう",
          partnerCandidates: [],
        },
      ],
      unalignedPartnerSegments: [],
    });

    expect(mockInvoke).toHaveBeenCalledWith("call_ollama_chat", {
      input: expect.objectContaining({
        baseUrl: "http://localhost:11434",
        model: "gemma4:e4b",
        messages: expect.any(Array),
        format: expect.any(Object),
        options: {
          temperature: 0,
          num_ctx: 8192,
          num_predict: 2048,
        },
        think: false,
        timeoutSecs: 120,
      }),
    });
    expect(out).toEqual([{ segmentId: "gword-1", correctedText: "今日" }]);
  });

  it("OllamaCompareCorrectionProvider がコンストラクタ引数で think / numCtx / numPredict / timeoutSecs を上書きできる", async () => {
    const { OllamaCompareCorrectionProvider } = await import("./compare-correction");
    const mockInvoke = vi.fn().mockResolvedValue({
      message: {
        content: JSON.stringify({
          corrections: [{ segmentId: "gword-1", correctedText: "今日" }],
        }),
      },
    });
    const provider = new OllamaCompareCorrectionProvider({
      providerId: "ollama",
      baseUrl: "http://localhost:11434",
      model: "gemma4:26b",
      think: true,
      numCtx: 16384,
      numPredict: 4096,
      timeoutSecs: 180,
      invokeTauri: mockInvoke as any,
    });

    await provider.correctBatch({
      anchorEngineId: "e1",
      partnerEngineId: "e2",
      targets: [
        {
          segmentId: "gword-1",
          start: 0,
          end: 1,
          speaker: "S1",
          anchorEngineId: "e1",
          anchorText: "きょう",
          partnerCandidates: [],
        },
      ],
      unalignedPartnerSegments: [],
    });

    expect(mockInvoke).toHaveBeenCalledWith("call_ollama_chat", {
      input: expect.objectContaining({
        options: {
          temperature: 0,
          num_ctx: 16384,
          num_predict: 4096,
        },
        think: true,
        timeoutSecs: 180,
      }),
    });
  });

  it("done_reason === 'length' による空応答・JSON途中切断時に上限到達エラーを返す", async () => {
    const { OllamaCompareCorrectionProvider } = await import("./compare-correction");
    const baseReq = {
      anchorEngineId: "e1",
      partnerEngineId: "e2",
      targets: [
        {
          segmentId: "gword-1",
          start: 0,
          end: 1,
          speaker: "S1",
          anchorEngineId: "e1",
          anchorText: "きょう",
          partnerCandidates: [],
        },
      ],
      unalignedPartnerSegments: [],
    };

    const emptyLengthInvoke = vi.fn().mockResolvedValue({
      message: { content: "" },
      done_reason: "length",
      eval_count: 579,
    });
    const p1 = new OllamaCompareCorrectionProvider({
      providerId: "ollama",
      baseUrl: "http://localhost:11434",
      model: "gemma4:26b",
      invokeTauri: emptyLengthInvoke as any,
    });
    await expect(p1.correctBatch(baseReq)).rejects.toThrow("done_reason: length, eval_count: 579");

    const truncatedJsonInvoke = vi.fn().mockResolvedValue({
      message: { content: "- incomplete" },
      done_reason: "length",
      eval_count: 579,
    });
    const p2 = new OllamaCompareCorrectionProvider({
      providerId: "ollama",
      baseUrl: "http://localhost:11434",
      model: "gemma4:26b",
      invokeTauri: truncatedJsonInvoke as any,
    });
    await expect(p2.correctBatch(baseReq)).rejects.toThrow("done_reason: length, eval_count: 579");
  });

  describe("Feature 20: mode directive, homophone context guidance, and batch contextBefore/contextAfter", () => {
    it("includes buildCorrectionModeDirective and homophone context correction instruction in system prompt", async () => {
      let capturedMessages: Array<{ role: string; content: string }> = [];
      const mockInvoke = vi.fn(async (_cmd: string, args: any) => {
        capturedMessages = args.input.messages;
        return {
          content: JSON.stringify({
            corrections: [{ segmentId: "s1", correctedText: "私、廃人のようなんだけど" }],
          }),
        };
      });

      const provider = new OllamaCompareCorrectionProvider({
        providerId: "cli:codex",
        baseUrl: "",
        model: "gpt-6-luna",
        invokeTauri: mockInvoke as any,
      });

      await provider.correctBatch({
        anchorEngineId: "local:kotoba-whisper",
        partnerEngineId: "local:reazonspeech",
        mode: "standard",
        targets: [
          {
            segmentId: "s1",
            start: 0,
            end: 2,
            speaker: "SPEAKER_00",
            anchorEngineId: "local:kotoba-whisper",
            anchorText: "私敗人のようなんだけど",
            partnerCandidates: [
              {
                engineId: "local:reazonspeech",
                segmentId: "p1",
                start: 0,
                end: 2,
                text: "私俳人のようなんだけど",
              },
            ],
          },
        ],
        contextBefore: [],
        contextAfter: [],
        unalignedPartnerSegments: [],
      });

      const sysMsg = capturedMessages.find((m) => m.role === "system")?.content ?? "";
      expect(sysMsg).toContain("【補正モード: 標準 (standard)】");
      expect(sysMsg).toContain("同音異義語");
      expect(sysMsg).toContain("contextBefore / contextAfter");
    });

    it("runCompareCorrection passes contextBefore/contextAfter (max 5) and partnerWholeTextWithoutTiming across batches", async () => {
      const segs = Array.from({ length: 12 }, (_, idx) => ({
        id: `s${idx + 1}`,
        start: idx * 2,
        end: idx * 2 + 1.5,
        speaker: "SPEAKER_00",
        originalSpeaker: "SPEAKER_00",
        text: `発話${idx + 1}`,
        originalText: `発話${idx + 1}`,
        sourceEngine: "kotoba-whisper",
        sourceSegmentId: null,
        sourceRunId: "r1",
        status: "raw" as const,
      }));
      const doc1 = {
        schemaVersion: 1 as const,
        mediaPath: "C:/test.wav",
        mediaFileName: "test.wav",
        createdAt: "2026-12-11T00:00:00Z",
        updatedAt: "2026-12-11T00:00:00Z",
        language: "ja",
        sourceEngine: "kotoba-whisper",
        sourceRunId: "r1",
        segments: segs,
      };
      const doc2 = {
        ...doc1,
        sourceEngine: "reazonspeech",
        segments: [],
        transcriptTextWithoutTiming: "相手全体テキスト",
      };
      const session: any = {
        sessionId: "sess-f20",
        mediaPath: "C:/test.wav",
        mediaFileName: "test.wav",
        expectedDurationSec: 30,
        anchorEngineId: "e1",
        createdAt: "2026-12-11T00:00:00Z",
        results: {
          e1: { engineId: "e1", displayName: "E1", durationSec: 30, completedAt: "2026-12-11T00:00:00Z", timingGranularity: "segment", document: doc1 },
          e2: { engineId: "e2", displayName: "E2", durationSec: 30, completedAt: "2026-12-11T00:00:00Z", timingGranularity: "whole_audio", document: doc2 },
        },
      };
      const alignment: any = {
        sessionId: "sess-f20",
        anchorEngineId: "e1",
        groups: segs.map((s) => ({ anchorSegment: s, candidates: [] })),
        unalignedSources: [],
        warnings: [],
      };

      const batchRequests: any[] = [];
      const mockProvider = {
        correctBatch: vi.fn(async (req: any) => {
          batchRequests.push(req);
          return req.targets.map((t: any) => ({ segmentId: t.segmentId, correctedText: t.anchorText }));
        }),
      };

      await runCompareCorrection({
        session,
        alignment,
        anchorEngineId: "e1",
        partnerEngineId: "e2",
        provider: mockProvider,
        chunkSize: 5,
      });

      expect(batchRequests).toHaveLength(3);
      // Batch 0: items 0..4 -> before=[], after=5..9 (5 items)
      expect(batchRequests[0].contextBefore).toHaveLength(0);
      expect(batchRequests[0].contextAfter.map((x: any) => x.segmentId)).toEqual(["s6", "s7", "s8", "s9", "s10"]);
      expect(batchRequests[0].partnerWholeTextWithoutTiming).toBe("相手全体テキスト");
      // Batch 1: items 5..9 -> before=0..4 (5 items), after=10..11 (2 items)
      expect(batchRequests[1].contextBefore.map((x: any) => x.segmentId)).toEqual(["s1", "s2", "s3", "s4", "s5"]);
      expect(batchRequests[1].contextAfter.map((x: any) => x.segmentId)).toEqual(["s11", "s12"]);
      expect(batchRequests[1].partnerWholeTextWithoutTiming).toBe("相手全体テキスト");
      // Batch 2: items 10..11 -> before=5..9 (5 items), after=[]
      expect(batchRequests[2].contextBefore.map((x: any) => x.segmentId)).toEqual(["s6", "s7", "s8", "s9", "s10"]);
      expect(batchRequests[2].contextAfter).toHaveLength(0);
      expect(batchRequests[2].partnerWholeTextWithoutTiming).toBe("相手全体テキスト");
    });
  });

  describe("v0.8.0 Phase 3: app-log DOM非依存動作と比較LLM補正ログ出力", () => {
    it("app-log works safely without document (typeof document === 'undefined')", async () => {
      const { appendAppLog, clearAppLog, getAppLogText } = await import("./app-log");
      vi.stubGlobal("document", undefined);
      try {
        clearAppLog();
        appendAppLog("info", "比較LLM補正", "非DOMテスト", { count: 1 });
        expect(getAppLogText()).toContain("[INFO] [比較LLM補正] 非DOMテスト");
        clearAppLog();
        expect(getAppLogText()).toBe("");
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("logs batch request, response metadata, and missing segmentId diagnostics to app-log", async () => {
      const { clearAppLog, getAppLogText } = await import("./app-log");
      const { OllamaCompareCorrectionProvider } = await import("./compare-correction");
      clearAppLog();

      const mockInvoke = vi.fn().mockResolvedValue({
        message: {
          content: JSON.stringify({
            corrections: [{ segmentId: "seg-1", correctedText: "補正済み1" }],
          }),
        },
        done_reason: "stop",
        prompt_eval_count: 3500,
        eval_count: 120,
      });

      const provider = new OllamaCompareCorrectionProvider({
        providerId: "ollama",
        baseUrl: "http://localhost:11434",
        model: "gemma4:26b",
        invokeTauri: mockInvoke as any,
      });

      await expect(
        provider.correctBatch({
          anchorEngineId: "e1",
          partnerEngineId: "e2",
          targets: [
            { segmentId: "seg-1", start: 0, end: 1, speaker: null, anchorEngineId: "e1", anchorText: "a", partnerCandidates: [] },
            { segmentId: "seg-2", start: 1, end: 2, speaker: null, anchorEngineId: "e1", anchorText: "b", partnerCandidates: [] },
          ],
          unalignedPartnerSegments: [],
        })
      ).rejects.toThrow('必須の segmentId が欠落しています: "seg-2"');

      const logText = getAppLogText();
      expect(logText).toContain("[INFO] [比較LLM補正] バッチリクエスト送信");
      expect(logText).toContain("[INFO] [比較LLM補正] バッチ応答を受信");
      expect(logText).toContain('"prompt_eval_count":3500');
      expect(logText).toContain('"eval_count":120');
      expect(logText).toContain('[ERROR] [比較LLM補正] LLM比較補正の出力に必須の segmentId が欠落しています: "seg-2"');
      expect(logText).toContain('"missingIds":["seg-2"]');
    });

    it("formats Tauri structured IPC error objects instead of [object Object] and logs them", async () => {
      const { clearAppLog, getAppLogText } = await import("./app-log");
      const { OllamaCompareCorrectionProvider } = await import("./compare-correction");
      clearAppLog();

      const mockInvoke = vi.fn().mockRejectedValue({
        kind: "timeout",
        message: "DeepSeek API timed out after 45s",
      });

      const provider = new OllamaCompareCorrectionProvider({
        providerId: "api:deepseek",
        baseUrl: "",
        model: "deepseek-v4-pro",
        invokeTauri: mockInvoke as any,
      });

      await expect(
        provider.correctBatch({
          anchorEngineId: "e1",
          partnerEngineId: "e2",
          targets: [
            { segmentId: "seg-1", start: 0, end: 1, speaker: null, anchorEngineId: "e1", anchorText: "a", partnerCandidates: [] },
          ],
          unalignedPartnerSegments: [],
        })
      ).rejects.toThrow("[timeout] DeepSeek API timed out after 45s");

      const logText = getAppLogText();
      expect(logText).toContain("[ERROR] [比較LLM補正] LLM呼び出しエラー");
      expect(logText).toContain("[timeout] DeepSeek API timed out after 45s");
      expect(logText).not.toContain("[object Object]");
    });

    it("includes dictionary priority rule and expanded yotsugana variants in compare prompt payload", async () => {
      const mockInvoke = vi.fn().mockResolvedValue({
        content: JSON.stringify({
          corrections: [{ segmentId: "seg-1", correctedText: "宇多津に住んでいます" }],
        }),
      });

      const provider = new OllamaCompareCorrectionProvider({
        providerId: "ollama",
        baseUrl: "http://127.0.0.1:11434",
        model: "gemma4:26b",
        invokeTauri: mockInvoke as any,
      });

      await provider.correctBatch({
        anchorEngineId: "e1",
        partnerEngineId: "e2",
        dictionary: [{ id: "d1", canonical: "宇多津", variants: ["うたづ"] }],
        targets: [
          {
            segmentId: "seg-1",
            start: 0,
            end: 1,
            speaker: null,
            anchorEngineId: "e1",
            anchorText: "うたずに住んでいます",
            partnerCandidates: [],
          },
        ],
        unalignedPartnerSegments: [],
      });

      const callArgs = mockInvoke.mock.calls[0][1];
      const messages = callArgs.input.messages as Array<{ role: string; content: string }>;
      expect(messages[0].content).toContain("用語辞書の優先適用");
      const userPayload = JSON.parse(messages[1].content);
      expect(userPayload.dictionary[0].variants).toEqual(["うたづ", "うたず"]);
    });

    it("includes longest compound & canonical protection rules and filters large dictionary using partnerCandidates and batch context", async () => {
      const mockInvoke = vi.fn().mockResolvedValue({
        content: JSON.stringify({
          corrections: [{ segmentId: "seg-1", correctedText: "イオンタウン宇多津で待ち合わせ" }],
        }),
      });

      const provider = new OllamaCompareCorrectionProvider({
        providerId: "ollama",
        baseUrl: "http://127.0.0.1:11434",
        model: "gemma4:26b",
        invokeTauri: mockInvoke as any,
      });

      const largeDict = Array.from({ length: 120 }, (_, i) => ({
        id: `noise-${i}`,
        canonical: `無関係項目${i}`,
        variants: [`むかんけい${i}`],
      }));
      largeDict.push({
        id: "target-compound",
        canonical: "イオンタウン宇多津",
        variants: ["いおんたうんうたづ"],
      });
      largeDict.push({
        id: "target-context",
        canonical: "宇多津臨海公園",
        variants: ["うたづりんかいこうえん"],
      });

      await provider.correctBatch({
        anchorEngineId: "e1",
        partnerEngineId: "e2",
        dictionary: largeDict,
        contextBefore: [
          {
            segmentId: "seg-0",
            start: 0,
            end: 1,
            speaker: null,
            anchorEngineId: "e1",
            anchorText: "打たず臨海公園の近くで",
            partnerCandidates: [],
          },
        ],
        targets: [
          {
            segmentId: "seg-1",
            start: 1,
            end: 2,
            speaker: null,
            anchorEngineId: "e1",
            anchorText: "待ち合わせ",
            partnerCandidates: [
              {
                engineId: "e2",
                segmentId: "p-1",
                start: 1,
                end: 2,
                text: "イオンタウンを打たずで待ち合わせ",
              },
            ],
          },
        ],
        unalignedPartnerSegments: [],
      });

      const callArgs = mockInvoke.mock.calls[0][1];
      const messages = callArgs.input.messages as Array<{ role: string; content: string }>;
      expect(messages[0].content).toContain("複合固有名詞（最長一致）と誤挿入助詞の吸収");
      expect(messages[0].content).toContain("既存正表記の保護");
      const userPayload = JSON.parse(messages[1].content);
      const ids = userPayload.dictionary.map((d: any) => d.id);
      expect(ids).toContain("target-compound");
      expect(ids).toContain("target-context");
      expect(ids).not.toContain("noise-119");
    });
  });
});
