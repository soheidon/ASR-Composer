import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { clearAppLog, getAppLogText } from "./app-log";
import type { TranscriptDocument } from "./transcript";
import type { MultiEngineSession, MultiEngineAlignmentResult } from "./multi-asr";
import type { SynthesisProposal } from "./synthesis";
import {
  acquireExecutionLock,
  releaseExecutionLock,
  isAsrRunning,
  getActiveExecutionType,
  handleAudioFileSelection,
  resolveMediaDuration,
  getSelectedAudioDurationSec,
  getMultiAsrStaging,
  setMultiAsrStaging,
  setMultiAsrProgress,
  setMultiAsrLastFailed,
  resetMultiAsrUiStateForTest,
  syncMultiAsrUiFromState,
  executeEditorHandoff,
  setAudioFactoryForTest,
  setSelectedAudioDurationSecForTest,
  startMultiAsrFromUi,
  retryMultiAsrCompareCorrectionFromUi,
  createMultiAsrEnginesByOrder,
  renderStagingCardHtml,
  prepareHandoffData,
  buildCompareExportPayload,
  type StagedMultiAsrResult,
} from "./multi-asr-ui";
import * as editorModule from "./editor";
import { runMultiAsrOrchestration } from "./multi-asr-orchestrator";

function createMockDocument(
  mediaPath: string,
  mediaFileName: string,
  segments: Array<{ id: string; start: number; end: number; text: string }>
): TranscriptDocument {
  return {
    schemaVersion: 1,
    mediaPath,
    mediaFileName,
    createdAt: "2026-09-28T00:00:00Z",
    updatedAt: "2026-09-28T00:00:00Z",
    language: "ja",
    sourceEngine: "kotoba-whisper",
    sourceRunId: "run-1",
    segments: segments.map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      speaker: null,
      originalSpeaker: null,
      text: s.text,
      originalText: s.text,
      sourceEngine: "kotoba-whisper",
      sourceSegmentId: null,
      sourceRunId: "run-1",
      status: "raw",
    })),
  };
}

describe("multi-asr-ui", () => {
  beforeEach(() => {
    resetMultiAsrUiStateForTest();
    setAudioFactoryForTest(null);
    document.body.innerHTML = `
      <div id="page-transcribe">
        <button id="startBtn">Single ASR</button>
        <button id="startMultiAsrBtn">Multi-ASR</button>
        <button id="cancelMultiAsrBtn" style="display: none;">Cancel</button>
        <div id="multiAsrProgressSection" style="display: none;">
          <span class="multi-asr-progress-text"></span>
          <div class="multi-asr-progress-bar" style="width: 0%;"></div>
        </div>
        <div id="multiAsrResultSection" style="display: none;"></div>
      </div>
    `;
  });

  it("runs configured cloud ASR engines sequentially and treats their text-only output as untimed", async () => {
    const calls: string[] = [];
    const invoke = (async <T>(command: string, _args?: Record<string, unknown>): Promise<T> => {
      calls.push(command);
      if (command === "load_api_settings") {
        return {
          providers: {
            google_stt: { options: { location: "us-central1" } },
            xiaomi_mimo_asr: { env_name: "XIAOMI_API_KEY", base_url: "https://api.xiaomimimo.com/v1" },
          },
        } as T;
      }
      if (command === "google_auth_get_status") {
        return { state: "connected", projectId: "project" } as T;
      }
      if (command === "google_stt_recognize") return { transcript: "Google result" } as T;
      if (command === "xiaomi_mimo_asr_recognize") return { transcript: "Xiaomi result" } as T;
      throw new Error(`unexpected command ${command}`);
    }) as <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
    const engines = createMultiAsrEnginesByOrder(
      ["cloud:google_stt", "cloud:xiaomi_mimo_asr"], invoke, undefined, "ja",
    );
    const result = await runMultiAsrOrchestration({
      mediaPath: "C:/audio.wav",
      mediaFileName: "audio.wav",
      expectedDurationSec: 20,
      engines,
      executionMode: "compare",
    });

    expect(calls.filter((command) => command.endsWith("recognize"))).toEqual([
      "google_stt_recognize",
      "xiaomi_mimo_asr_recognize",
    ]);
    expect(result.status).toBe("compare_ready");
    if (result.status === "compare_ready") {
      expect(result.anchorUnavailableReason).toBe("no_segment_timing_anchor");
      expect(result.session.results["cloud:google_stt"].document.transcriptTextWithoutTiming).toBe("Google result");
      expect(result.session.results["cloud:xiaomi_mimo_asr"].document.transcriptTextWithoutTiming).toBe("Xiaomi result");
      expect(result.session.results["cloud:google_stt"].document.segments).toEqual([]);
      expect(result.session.results["cloud:google_stt"].timingGranularity).toBe("segment");
      const staging = {
        runId: "cloud-compare",
        generation: 1,
        createdAt: new Date().toISOString(),
        result,
      } as StagedMultiAsrResult;
      const html = renderStagingCardHtml(staging);
      expect(html).toContain("[時間情報なし]");
      expect(html).not.toContain('id="btnOpenMultiAsrInEditor"');
      expect(prepareHandoffData(staging)).toBeNull();
    }
    expect(calls.indexOf("google_stt_recognize")).toBeLessThan(calls.indexOf("xiaomi_mimo_asr_recognize"));
  });

  afterEach(() => {
    setAudioFactoryForTest(null);
    vi.restoreAllMocks();
  });

  describe("Test A & B: Execution Lock & Mutex", () => {
    it("Test A: acquires multi-ASR execution lock successfully", () => {
      expect(isAsrRunning()).toBe(false);
      const acquired = acquireExecutionLock("multi", "run-1");
      expect(acquired).toBe(true);
      expect(isAsrRunning()).toBe(true);
      expect(getActiveExecutionType()).toBe("multi");

      const singleBtn = document.getElementById("startBtn") as HTMLButtonElement;
      const multiBtn = document.getElementById("startMultiAsrBtn") as HTMLButtonElement;
      expect(singleBtn.disabled).toBe(true);
      expect(multiBtn.disabled).toBe(true);
    });

    it("Test B: prevents single-ASR while multi-ASR is running and vice versa", () => {
      expect(acquireExecutionLock("single", "single-run-1")).toBe(true);
      expect(acquireExecutionLock("multi", "multi-run-1")).toBe(false);

      // Releasing with wrong owner ID should NOT release lock
      releaseExecutionLock("wrong-id");
      expect(isAsrRunning()).toBe(true);

      // Releasing with correct owner ID releases lock
      releaseExecutionLock("single-run-1");
      expect(isAsrRunning()).toBe(false);

      expect(acquireExecutionLock("multi", "multi-run-1")).toBe(true);
      expect(acquireExecutionLock("single", "single-run-2")).toBe(false);
    });
  });

  describe("Test D, D2, D3: Media Duration Resolution & Generation Guard", () => {
    it("Test D: sets duration on successful metadata load", async () => {
      // Mock Audio
      const mockAudio = {
        duration: 12.5,
        addEventListener: vi.fn((event, handler) => {
          if (event === "loadedmetadata") {
            setTimeout(handler, 10);
          }
        }),
        removeEventListener: vi.fn(),
        src: "",
      };
      setAudioFactoryForTest(() => mockAudio);

      const duration = await handleAudioFileSelection("C:/test/sample.wav", (p) => p);
      expect(duration).toBe(12.5);
      expect(getSelectedAudioDurationSec()).toBe(12.5);
      expect(mockAudio.removeEventListener).toHaveBeenCalled();
    });

    it("Test D2: handles duration probe error without crashing and leaves duration null", async () => {
      const mockAudio = {
        duration: NaN,
        addEventListener: vi.fn((event, handler) => {
          if (event === "error") {
            setTimeout(handler, 10);
          }
        }),
        removeEventListener: vi.fn(),
        src: "",
      };
      setAudioFactoryForTest(() => mockAudio);

      const duration = await handleAudioFileSelection("C:/test/corrupt.wav", (p) => p);
      expect(duration).toBeNull();
      expect(getSelectedAudioDurationSec()).toBeNull();
    });

    it("Test D3: discards delayed response from previous file selection generation", async () => {
      let triggerA: (() => void) | undefined;
      let triggerB: (() => void) | undefined;
      let count = 0;

      setAudioFactoryForTest(() => {
        count++;
        const currentCount = count;
        return {
          duration: currentCount === 1 ? 10.0 : 25.0,
          addEventListener: vi.fn((event, handler) => {
            if (event === "loadedmetadata") {
              if (currentCount === 1) triggerA = handler;
              if (currentCount === 2) triggerB = handler;
            }
          }),
          removeEventListener: vi.fn(),
          src: "",
        };
      });

      // Select File A
      const promiseA = handleAudioFileSelection("C:/test/fileA.wav", (p) => p);
      // Select File B immediately
      const promiseB = handleAudioFileSelection("C:/test/fileB.wav", (p) => p);

      // Trigger File B first, then File A later
      if (triggerB) (triggerB as () => void)();
      const resB = await promiseB;
      expect(resB).toBe(25.0);
      expect(getSelectedAudioDurationSec()).toBe(25.0);

      if (triggerA) (triggerA as () => void)();
      const resA = await promiseA;
      // File A's result must be discarded (null) and not overwrite File B's 25.0
      expect(resA).toBeNull();
      expect(getSelectedAudioDurationSec()).toBe(25.0);
    });
  });

  describe("Test E, F, H, I, J, K, L, M, N: UI Progress & Result Rendering", () => {
    it("Test E & F: renders transcribing, aligning, and synthesizing progress", () => {
      acquireExecutionLock("multi", "run-1");
      setMultiAsrProgress({
        phase: "transcribing",
        currentEngineId: "kotoba-whisper",
        engineIndex: 0,
        totalEngines: 3,
        percent: 33,
        message: "1/3 Kotoba Whisper 文字起こし中...",
      });
      syncMultiAsrUiFromState();

      const progressSection = document.getElementById("multiAsrProgressSection")!;
      const textEl = progressSection.querySelector(".multi-asr-progress-text")!;
      const barEl = progressSection.querySelector(".multi-asr-progress-bar") as HTMLElement;

      expect(progressSection.style.display).toBe("");
      expect(textEl.textContent).toBe("1/3 Kotoba Whisper 文字起こし中...");
      expect(barEl.style.width).toBe("33%");
    });

    it("Test I: renders Staging Card for success with proposals > 0", () => {
      const doc = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 4, text: "こんにちは" },
      ]);
      const session: MultiEngineSession = {
        sessionId: "s-1",
        mediaPath: "C:/test.wav",
        mediaFileName: "test.wav",
        expectedDurationSec: 10,
        anchorEngineId: "kotoba-whisper",
        results: {
          "kotoba-whisper": {
            engineId: "kotoba-whisper",
            displayName: "Kotoba Whisper",
            document: doc,
            durationSec: 10,
            completedAt: "2026-09-28T00:00:00Z",
            timingGranularity: "segment",
          },
        },
        createdAt: "2026-09-28T00:00:00Z",
      };
      const alignment: MultiEngineAlignmentResult = {
        sessionId: "s-1",
        anchorEngineId: "kotoba-whisper",
        groups: [
          {
            anchorSegment: doc.segments[0],
            candidates: [
              {
                engineId: "mock-engine",
                sourceSegmentId: "m1",
                timeRange: { start: 0, end: 4 },
                text: "こんにちは世界",
                metrics: { overlapDurationSec: 4, anchorCoverage: 1, candidateCoverage: 1, iou: 1 },
              },
            ],
          },
        ],
        unalignedSources: [],
        warnings: [],
      };
      const proposal: SynthesisProposal = {
        id: "prop-1",
        kind: "multi_asr_synthesis",
        segmentId: "s1",
        originalText: "こんにちは",
        correctedText: "こんにちは、世界！",
        anchorEngineId: "kotoba-whisper",
        supportingSources: [{ engineId: "mock-engine", sourceSegmentId: "m1" }],
        evidence: [{ type: "context" }],
        explanation: "Punctuation and completeness",
      };

      const staging: StagedMultiAsrResult = {
        runId: "run-1",
        generation: 1,
        result: {
          status: "success",
          staging: {
            session,
            alignment,
            proposals: [proposal],
            engineRecords: [
              { engineId: "kotoba-whisper", displayName: "Kotoba Whisper", status: "success", timingGranularity: "segment" },
            ],
          },
        },
        createdAt: "2026-09-28T00:00:00Z",
      };

      setMultiAsrStaging(staging);
      syncMultiAsrUiFromState();

      const resultSection = document.getElementById("multiAsrResultSection")!;
      expect(resultSection.style.display).toBe("");
      expect(resultSection.innerHTML).toContain("Multi-ASR 統合補正完了 (1件の提案)");
      expect(resultSection.innerHTML).toContain("統合候補をレビュー");
    });

    it("Test J: renders Staging Card for success with proposals === 0 (Anchor supported)", () => {
      const doc = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 4, text: "こんにちは" },
      ]);
      const session: MultiEngineSession = {
        sessionId: "s-1",
        mediaPath: "C:/test.wav",
        mediaFileName: "test.wav",
        expectedDurationSec: 10,
        anchorEngineId: "kotoba-whisper",
        results: {
          "kotoba-whisper": {
            engineId: "kotoba-whisper",
            displayName: "Kotoba Whisper",
            document: doc,
            durationSec: 10,
            completedAt: "2026-09-28T00:00:00Z",
            timingGranularity: "segment",
          },
        },
        createdAt: "2026-09-28T00:00:00Z",
      };

      const staging: StagedMultiAsrResult = {
        runId: "run-1",
        generation: 1,
        result: {
          status: "success",
          staging: {
            session,
            alignment: { sessionId: "s-1", anchorEngineId: "kotoba-whisper", groups: [], unalignedSources: [], warnings: [] },
            proposals: [], // 0 proposals
            engineRecords: [
              { engineId: "kotoba-whisper", displayName: "Kotoba Whisper", status: "success", timingGranularity: "segment" },
            ],
          },
        },
        createdAt: "2026-09-28T00:00:00Z",
      };

      setMultiAsrStaging(staging);
      syncMultiAsrUiFromState();

      const resultSection = document.getElementById("multiAsrResultSection")!;
      expect(resultSection.innerHTML).toContain("Multi-ASR 完了 (補正なし)");
      expect(resultSection.innerHTML).toContain("正本エディターで開く");
    });

    it("Test K, L, M: renders partial_asr_only cards with specific reason messages", () => {
      const doc = createMockDocument("C:/test.wav", "test.wav", []);
      const session: MultiEngineSession = {
        sessionId: "s-1",
        mediaPath: "C:/test.wav",
        mediaFileName: "test.wav",
        expectedDurationSec: 10,
        anchorEngineId: "kotoba-whisper",
        results: {
          "kotoba-whisper": {
            engineId: "kotoba-whisper",
            displayName: "Kotoba Whisper",
            document: doc,
            durationSec: 10,
            completedAt: "2026-09-28T00:00:00Z",
            timingGranularity: "segment",
          },
        },
        createdAt: "2026-09-28T00:00:00Z",
      };

      // no_aligned_candidates
      const stagingNoCand: StagedMultiAsrResult = {
        runId: "run-1",
        generation: 1,
        result: {
          status: "partial_asr_only",
          reason: "no_aligned_candidates",
          session,
          engineRecords: [],
        },
        createdAt: "2026-09-28T00:00:00Z",
      };

      setMultiAsrStaging(stagingNoCand);
      syncMultiAsrUiFromState();

      const resultSection = document.getElementById("multiAsrResultSection")!;
      expect(resultSection.innerHTML).toContain("照合候補なし (統合スキップ)");
      expect(resultSection.innerHTML).toContain("ASR結果を開く (kotoba-whisper)");
    });

    it("Test N: renders failed card when lastFailedResult is set", () => {
      setMultiAsrLastFailed({
        error: "All ASR engines failed: Docker daemon not running",
        engineRecords: [
          { engineId: "kotoba-whisper", displayName: "Kotoba Whisper", status: "failed", error: "Connection error" },
        ],
      });
      syncMultiAsrUiFromState();

      const resultSection = document.getElementById("multiAsrResultSection")!;
      expect(resultSection.innerHTML).toContain("Multi-ASR 処理エラー");
      expect(resultSection.innerHTML).toContain("Docker daemon not running");
    });
  });

  describe("Test O, P, Q, R, S: Editor Handoff & Atomic Transaction", () => {
    it("Test O & P: aborts handoff when editor is dirty and user cancels discard confirm", async () => {
      vi.spyOn(editorModule, "isEditorDirty").mockReturnValue(true);
      vi.spyOn(editorModule, "confirmDiscardChanges").mockResolvedValue(false);

      const setDocWithProps = vi.fn();
      const setDoc = vi.fn();
      const renderEd = vi.fn();
      const navigateTo = vi.fn().mockResolvedValue("completed");

      const doc = createMockDocument("C:/test.wav", "test.wav", [{ id: "s1", start: 0, end: 4, text: "A" }]);
      const staging: StagedMultiAsrResult = {
        runId: "run-1",
        generation: 1,
        result: {
          status: "partial_asr_only",
          reason: "single_engine_only",
          session: {
            sessionId: "s1",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "kotoba-whisper",
            results: {
              "kotoba-whisper": {
                engineId: "kotoba-whisper",
                displayName: "Kotoba",
                document: doc,
                durationSec: 10,
                completedAt: "2026-09-28T00:00:00Z",
                timingGranularity: "segment",
              },
            },
            createdAt: "2026-09-28T00:00:00Z",
          },
          engineRecords: [],
        },
        createdAt: "2026-09-28T00:00:00Z",
      };
      setMultiAsrStaging(staging);

      const res = await executeEditorHandoff(staging, navigateTo, setDocWithProps, setDoc, renderEd);
      expect(res).toBe(false);
      expect(navigateTo).not.toHaveBeenCalled();
      expect(setDoc).not.toHaveBeenCalled();
      // Staging must NOT be cleared
      expect(getMultiAsrStaging()).toBe(staging);
    });

    it("Test Q: atomically hands off document and clears staging when navigation completes", async () => {
      vi.spyOn(editorModule, "isEditorDirty").mockReturnValue(false);

      const setDocWithProps = vi.fn();
      const setDoc = vi.fn();
      const renderEd = vi.fn();
      const navigateTo = vi.fn().mockResolvedValue("completed");

      const doc = createMockDocument("C:/test.wav", "test.wav", [{ id: "s1", start: 0, end: 4, text: "A" }]);
      const proposal: SynthesisProposal = {
        id: "prop-1",
        kind: "multi_asr_synthesis",
        segmentId: "s1",
        originalText: "A",
        correctedText: "A+",
        anchorEngineId: "kotoba-whisper",
        supportingSources: [],
        evidence: [{ type: "context" }],
        explanation: "Fix",
      };

      const staging: StagedMultiAsrResult = {
        runId: "run-1",
        generation: 1,
        result: {
          status: "success",
          staging: {
            session: {
              sessionId: "s1",
              mediaPath: "C:/test.wav",
              mediaFileName: "test.wav",
              expectedDurationSec: 10,
              anchorEngineId: "kotoba-whisper",
              results: {
                "kotoba-whisper": {
                  engineId: "kotoba-whisper",
                  displayName: "Kotoba",
                  document: doc,
                  durationSec: 10,
                  completedAt: "2026-09-28T00:00:00Z",
                  timingGranularity: "segment",
                },
              },
              createdAt: "2026-09-28T00:00:00Z",
            },
            alignment: { sessionId: "s1", anchorEngineId: "kotoba-whisper", groups: [], unalignedSources: [], warnings: [] },
            proposals: [proposal],
            engineRecords: [],
          },
        },
        createdAt: "2026-09-28T00:00:00Z",
      };
      setMultiAsrStaging(staging);

      const res = await executeEditorHandoff(staging, navigateTo, setDocWithProps, setDoc, renderEd);
      expect(res).toBe(true);
      expect(navigateTo).toHaveBeenCalledWith("editor");
      expect(setDocWithProps).toHaveBeenCalledTimes(1);
      expect(renderEd).toHaveBeenCalledTimes(1);
      // Staging must be cleared
      expect(getMultiAsrStaging()).toBeNull();
    });

    it("Test S: new success atomically replaces old staging", () => {
      const staging1: StagedMultiAsrResult = {
        runId: "run-1",
        generation: 1,
        result: {
          status: "partial_asr_only",
          reason: "single_engine_only",
          session: {
            sessionId: "s1",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "kotoba-whisper",
            results: {},
            createdAt: "2026-09-28T00:00:00Z",
          },
          engineRecords: [],
        },
        createdAt: "2026-09-28T00:00:00Z",
      };
      const staging2: StagedMultiAsrResult = {
        runId: "run-2",
        generation: 2,
        result: {
          status: "partial_asr_only",
          reason: "no_aligned_candidates",
          session: {
            sessionId: "s2",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "kotoba-whisper",
            results: {},
            createdAt: "2026-09-28T00:00:00Z",
          },
          engineRecords: [],
        },
        createdAt: "2026-09-28T00:00:00Z",
      };

      setMultiAsrStaging(staging1);
      expect(getMultiAsrStaging()?.runId).toBe("run-1");

      setMultiAsrStaging(staging2);
      expect(getMultiAsrStaging()?.runId).toBe("run-2");
    });

    it("Test T: renders both failed notice and staging card when both are in state", () => {
      const staging: StagedMultiAsrResult = {
        runId: "run-1",
        generation: 1,
        result: {
          status: "partial_asr_only",
          reason: "single_engine_only",
          session: {
            sessionId: "s1",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "kotoba-whisper",
            results: {},
            createdAt: "2026-09-28T00:00:00Z",
          },
          engineRecords: [],
        },
        createdAt: "2026-09-28T00:00:00Z",
      };
      setMultiAsrStaging(staging);
      setMultiAsrLastFailed({
        error: "Subsequent run failed",
        engineRecords: [],
      });
      syncMultiAsrUiFromState();

      const resultSection = document.getElementById("multiAsrResultSection");
      expect(resultSection?.style.display).not.toBe("none");
      expect(resultSection?.innerHTML).toContain("card-error");
      expect(resultSection?.innerHTML).toContain("card-warning");
      expect(resultSection?.innerHTML).toContain("Subsequent run failed");
    });

    it("Test U: resets cancel button label in DOM state updates", () => {
      const cancelBtn = document.getElementById("cancelMultiAsrBtn") as HTMLButtonElement;
      cancelBtn.innerHTML = `<span>icon</span><span>中止中...</span>`;
      
      acquireExecutionLock("multi", "run-1");
      expect(cancelBtn.querySelector("span:last-child")?.textContent).toBe("中止");

      releaseExecutionLock("run-1");
      expect(cancelBtn.style.display).toBe("none");
    });

    it.each([
      { modeInput: "minimal", expectedMode: "minimal" as const },
      { modeInput: "standard", expectedMode: "standard" as const },
      { modeInput: "aggressive", expectedMode: "aggressive" as const },
      { modeInput: undefined, expectedMode: "standard" as const },
      { modeInput: "invalid_mode", expectedMode: "standard" as const },
    ])("Test V: Mode propagation through startMultiAsrFromUi ($modeInput -> $expectedMode)", async ({ modeInput, expectedMode }) => {
      const orchestratorModule = await import("./multi-asr-orchestrator");
      const orchSpy = vi.spyOn(orchestratorModule, "runMultiAsrOrchestration");

      const doc = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 4, text: "テスト音声" },
      ]);
      const mockEngine = {
        engineId: "kotoba-whisper",
        displayName: "Kotoba Whisper",
        timingGranularity: "segment" as const,
        runTranscription: vi.fn().mockResolvedValue(doc),
      };

      const mockInvoke = vi.fn().mockImplementation(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            providers: {
              ollama: {
                base_url: "http://localhost:11434",
                default_model: "qwen2.5:7b-instruct",
              },
            },
            correction_model: "qwen2.5:7b-instruct",
            correction_mode: modeInput,
            correction_use_dictionary: false,
            correction_use_background: false,
          };
        }
        if (cmd === "read_correction_context_files") {
          return { dictionary_content: null, background_content: null };
        }
        return null;
      });

      setSelectedAudioDurationSecForTest(10);

      // Execute through the real UI trigger path startMultiAsrFromUi
      await startMultiAsrFromUi({
        targetFilePath: "C:/test.wav",
        duration: 10,
        invokeFn: mockInvoke,
        engines: [mockEngine],
        useDictionary: false,
        useBackground: false,
      });

      // Verify that runMultiAsrOrchestration was invoked with mode resolved to expectedMode
      expect(orchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: expectedMode,
          mediaPath: "C:/test.wav",
        })
      );

      // Verify staging was populated through the real UI entrypoint
      const staging = getMultiAsrStaging();
      expect(staging).not.toBeNull();
      expect(staging?.result.status).toBe("partial_asr_only");

      orchSpy.mockRestore();
    });
  });

  describe("Compare Mode UI & Export", () => {
    it("Test UI-CMP-1: Compare mode runs without LLM provider configured and preserves engine order", async () => {
      const invokedEngines: string[] = [];
      const mockInvoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "load_api_settings") {
          // LLM未設定状態
          return {
            providers: {},
            asr_mode: "local",
            asr_engine: "kotoba-whisper",
            asr_languages: {},
            speaker_diarization: false,
            num_speakers: "auto",
            output_path: "",
            correction_enabled: false,
            correction_provider: "ollama",
            correction_model: "",
          };
        }
        if (cmd === "local_asr_transcribe") {
          const eng = String(args?.engine ?? "");
          invokedEngines.push(eng);
          return {
            document: {
              schemaVersion: 1,
              mediaPath: "C:/test.wav",
              mediaFileName: "test.wav",
              segments: [
                {
                  id: `${eng}-1`,
                  start: 0.0,
                  end: eng === "kotoba-whisper" ? 2.5 : 10.0,
                  speaker: null,
                  text: `${eng} raw output`,
                },
              ],
            },
          };
        }
        if (cmd === "call_ollama_chat") {
          throw new Error("LLM must not be called in compare mode");
        }
        return null;
      });

      setSelectedAudioDurationSecForTest(10);

      await startMultiAsrFromUi({
        targetFilePath: "C:/test.wav",
        duration: 10,
        executionMode: "compare",
        engineOrder: ["reazonspeech", "kotoba-whisper"],
        invokeFn: mockInvoke as any,
      });

      expect(invokedEngines).toEqual(["reazonspeech", "kotoba-whisper"]);
      expect(mockInvoke).not.toHaveBeenCalledWith("call_ollama_chat", expect.anything());

      const staging = getMultiAsrStaging();
      expect(staging).not.toBeNull();
      expect(staging?.result.status).toBe("compare_ready");
      if (staging && staging.result.status === "compare_ready") {
        expect(staging.result.designatedAnchorEngineId).toBe("local:reazonspeech");
        expect(staging.result.anchorAvailable).toBe(false);
        expect(staging.result.anchorUnavailableReason).toBe("no_segment_timing_anchor");

        const html = renderStagingCardHtml(staging);
        expect(html).toContain("ReazonSpeech v2.0");
        expect(html).toContain("Kotoba Whisper v2.0");
        expect(html).toContain("reazonspeech raw output");
        expect(html).toContain("kotoba-whisper raw output");
      }
    });

    it("renders AI 1 as the fixed timestamp anchor", () => {
      const staging = {
        runId: "run-anchor-2",
        generation: 1,
        createdAt: new Date().toISOString(),
        result: {
          status: "compare_ready" as const,
          engineOrder: ["local:reazonspeech", "cloud:google_stt"],
          designatedAnchorEngineId: "local:reazonspeech",
          anchorAvailable: true,
          engineRecords: [
            { engineId: "local:reazonspeech", displayName: "ReazonSpeech", status: "success" as const, timingGranularity: "whole_audio" as const },
            { engineId: "cloud:google_stt", displayName: "Google STT", status: "success" as const, timingGranularity: "segment" as const },
          ],
          session: {
            sessionId: "anchor-2",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "local:reazonspeech",
            results: {
              "local:reazonspeech": { engineId: "local:reazonspeech", displayName: "ReazonSpeech", durationSec: 10, completedAt: new Date().toISOString(), timingGranularity: "whole_audio" as const, document: { schemaVersion: 1, mediaPath: "C:/test.wav", mediaFileName: "test.wav", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), language: "ja", sourceEngine: "reazonspeech", sourceRunId: "a", segments: [], transcriptTextWithoutTiming: "local result" } },
              "cloud:google_stt": { engineId: "cloud:google_stt", displayName: "Google STT", durationSec: 10, completedAt: new Date().toISOString(), timingGranularity: "segment" as const, document: { schemaVersion: 1, mediaPath: "C:/test.wav", mediaFileName: "test.wav", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), language: "ja", sourceEngine: "google_stt", sourceRunId: "b", segments: [{ id: "g1", start: 0, end: 2, text: "api result", speaker: null, originalSpeaker: null, originalText: "api result", sourceEngine: "google_stt", sourceSegmentId: "g1", sourceRunId: "b", status: "raw" as const }] } },
            },
            createdAt: new Date().toISOString(),
          },
        },
      } as StagedMultiAsrResult;
      const html = renderStagingCardHtml(staging);
      expect(html).toContain("Multi-ASR 結果比較");
      expect(html).toContain('id="btnOpenMultiAsrInEditor"');
      expect(html).not.toContain("multi-asr-compare-grid");
      const handoff = prepareHandoffData(staging);
      expect(handoff?.compareContext?.anchorEngineIndex).toBe(1);
      expect(handoff?.compareContext?.engine1Label).toBe("エンジン1 (ReazonSpeech)");
      expect(handoff?.compareContext?.engine1WholeText).toBe("local result");
    });

    it("Test UI-CMP-2: Compare export payload and failed-anchor rendering do not promote 2nd engine", async () => {
      const staging = {
        runId: "run-cmp",
        generation: 1,
        createdAt: "2026-11-23T00:00:00.000Z",
        result: {
          status: "compare_ready" as const,
          engineOrder: ["kotoba-whisper", "reazonspeech"],
          designatedAnchorEngineId: "kotoba-whisper",
          anchorAvailable: false,
          anchorUnavailableReason: "first_engine_failed" as const,
          engineRecords: [
            { engineId: "kotoba-whisper", displayName: "Kotoba Whisper v2.0", status: "failed" as const, error: "OOM" },
            { engineId: "reazonspeech", displayName: "ReazonSpeech v2.0", status: "success" as const, timingGranularity: "whole_audio" as const },
          ],
          session: {
            sessionId: "sess-1",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "",
            results: {
              reazonspeech: {
                engineId: "reazonspeech",
                displayName: "ReazonSpeech v2.0",
                durationSec: 10,
                completedAt: "2026-11-23T00:00:00.000Z",
                timingGranularity: "whole_audio" as const,
                document: {
                  schemaVersion: 1 as const,
                  mediaPath: "C:/test.wav",
                  mediaFileName: "test.wav",
                  createdAt: "2026-11-23T00:00:00.000Z",
                  updatedAt: "2026-11-23T00:00:00.000Z",
                  language: "ja",
                  sourceEngine: "reazonspeech",
                  sourceRunId: "run-cmp",
                  segments: [
                    {
                      id: "r1",
                      start: 0,
                      end: 10,
                      speaker: null,
                      text: "Reazon only",
                      originalSpeaker: null,
                      originalText: "Reazon only",
                      sourceEngine: "reazonspeech",
                      sourceSegmentId: "r1",
                      sourceRunId: "run-cmp",
                      status: "raw" as const,
                    },
                  ],
                },
              },
            },
            createdAt: "2026-11-23T00:00:00.000Z",
          },
        },
      };

      const html = renderStagingCardHtml(staging);
      expect(html).toContain("もう一方を自動で基準へ切り替えず");
      expect(html).toContain("Reazon only");
      expect(html).toContain("OOM");

      const payload = buildCompareExportPayload(staging.result);
      expect(payload.mode).toBe("compare");
      expect(payload.anchorEngineId).toBe("kotoba-whisper");
      expect(payload.anchorAvailable).toBe(false);
      expect(payload.engineOrder).toEqual(["kotoba-whisper", "reazonspeech"]);
      expect(payload.results).toHaveLength(2);
    });

    it("Test UI-CMP-3: Invalid timestamps render as --:--.- and invalid_anchor_timestamps displays explicit warning", async () => {
      const { formatCompareTimestamp } = await import("./multi-asr-ui");
      expect(formatCompareTimestamp(-1)).toBe("--:--.-");
      expect(formatCompareTimestamp(Number.NaN)).toBe("--:--.-");
      expect(formatCompareTimestamp(12.3)).toBe("00:12.3");

      const invalidStaging = {
        runId: "run-inv",
        generation: 1,
        createdAt: "2026-11-23T00:00:00.000Z",
        result: {
          status: "compare_ready" as const,
          engineOrder: ["kotoba-whisper", "reazonspeech"],
          designatedAnchorEngineId: "kotoba-whisper",
          anchorAvailable: false,
          anchorUnavailableReason: "invalid_anchor_timestamps" as const,
          engineRecords: [
            { engineId: "kotoba-whisper", displayName: "Kotoba Whisper v2.0", status: "success" as const, timingGranularity: "segment" as const },
            { engineId: "reazonspeech", displayName: "ReazonSpeech v2.0", status: "success" as const, timingGranularity: "whole_audio" as const },
          ],
          session: {
            sessionId: "sess-inv",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "",
            results: {
              "kotoba-whisper": {
                engineId: "kotoba-whisper",
                displayName: "Kotoba Whisper v2.0",
                durationSec: 10,
                completedAt: "2026-11-23T00:00:00.000Z",
                timingGranularity: "segment" as const,
                document: {
                  schemaVersion: 1 as const,
                  mediaPath: "C:/test.wav",
                  mediaFileName: "test.wav",
                  createdAt: "2026-11-23T00:00:00.000Z",
                  updatedAt: "2026-11-23T00:00:00.000Z",
                  language: "ja",
                  sourceEngine: "kotoba-whisper",
                  sourceRunId: "run-inv",
                  segments: [
                    {
                      id: "k1",
                      start: -2,
                      end: 3,
                      speaker: null,
                      text: "Bad timing",
                      originalSpeaker: null,
                      originalText: "Bad timing",
                      sourceEngine: "kotoba-whisper",
                      sourceSegmentId: "k1",
                      sourceRunId: "run-inv",
                      status: "raw" as const,
                    },
                  ],
                },
              },
            },
            createdAt: "2026-11-23T00:00:00.000Z",
          },
        },
      };
      const html = renderStagingCardHtml(invalidStaging);
      expect(html).toContain("基準利用不可 (タイムスタンプ不正)");
      expect(html).toContain("--:--.-");
      expect(html).toContain("タイムスタンプが不正");
      expect(html).not.toContain("基準結果を開く");
      expect(html).not.toContain("btnOpenMultiAsrInEditor");

      const { prepareHandoffData } = await import("./multi-asr-ui");
      expect(prepareHandoffData(invalidStaging)).toBeNull();
    });

    it("Test UI-CMP-4: renders partial failure notice with survivor handoff, and blocks handoff when LLM compare correction fails", async () => {
      const { prepareHandoffData } = await import("./multi-asr-ui");

      const sharedSession = {
        sessionId: "s-partial",
        mediaPath: "C:/test.wav",
        mediaFileName: "test.wav",
        expectedDurationSec: 10,
        anchorEngineId: "",
        results: {
          "local:reazonspeech": {
            engineId: "local:reazonspeech",
            displayName: "ReazonSpeech v2.0",
            durationSec: 10,
            completedAt: "2026-11-23T00:00:00.000Z",
            timingGranularity: "segment" as const,
            document: {
              schemaVersion: 1 as const,
              mediaPath: "C:/test.wav",
              mediaFileName: "test.wav",
              createdAt: "2026-11-23T00:00:00.000Z",
              updatedAt: "2026-11-23T00:00:00.000Z",
              language: "ja",
              sourceEngine: "local:reazonspeech",
              sourceRunId: "r-surv",
              segments: [
                {
                  id: "r1",
                  start: 0,
                  end: 2,
                  speaker: null,
                  text: "生存結果",
                  originalSpeaker: null,
                  originalText: "生存結果",
                  sourceEngine: "local:reazonspeech",
                  sourceSegmentId: "r1",
                  sourceRunId: "r-surv",
                  status: "raw" as const,
                },
              ],
            },
          },
        },
        createdAt: "2026-11-23T00:00:00.000Z",
      };

      const partialStaging: StagedMultiAsrResult = {
        runId: "run-partial",
        generation: 1,
        createdAt: "2026-11-23T00:00:00.000Z",
        result: {
          status: "compare_ready",
          engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
          designatedAnchorEngineId: "local:kotoba-whisper",
          anchorAvailable: false,
          anchorUnavailableReason: "first_engine_failed",
          correctionStatus: "skipped_partial_failure",
          partialAsrFailure: true,
          engineRecords: [
            { engineId: "local:kotoba-whisper", displayName: "Kotoba Whisper v2.0", status: "failed", error: "CUDA OOM" },
            { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", status: "success", timingGranularity: "segment" },
          ],
          session: sharedSession,
        },
      };

      const partialHtml = renderStagingCardHtml(partialStaging);
      expect(partialHtml).toContain("Kotoba Whisper v2.0");
      expect(partialHtml).toContain("CUDA OOM");
      expect(prepareHandoffData(partialStaging)?.document.segments[0].text).toBe("生存結果");

      // Google 基準自体が失敗した部分成功でも、生存側結果を保存・引き継ぎ可能
      const googleFailedPartialStaging: StagedMultiAsrResult = {
        runId: "run-google-partial",
        generation: 1,
        createdAt: "2026-11-23T00:00:00.000Z",
        result: {
          status: "compare_ready",
          engineOrder: ["cloud:google_stt", "local:reazonspeech"],
          designatedAnchorEngineId: "cloud:google_stt",
          anchorAvailable: false,
          anchorUnavailableReason: "first_engine_failed",
          correctionStatus: "skipped_partial_failure",
          partialAsrFailure: true,
          engineRecords: [
            { engineId: "cloud:google_stt", displayName: "Google Cloud Speech-to-Text", status: "failed", error: "403 Forbidden" },
            { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", status: "success", timingGranularity: "segment" },
          ],
          session: sharedSession,
        },
      };
      const googleFailedHtml = renderStagingCardHtml(googleFailedPartialStaging);
      expect(googleFailedHtml).toContain('id="btnOpenMultiAsrInEditor"');
      expect(prepareHandoffData(googleFailedPartialStaging)?.document.segments[0].text).toBe("生存結果");

      const failedLlmStaging: StagedMultiAsrResult = {
        runId: "run-llm-fail",
        generation: 1,
        createdAt: "2026-11-23T00:00:00.000Z",
        result: {
          status: "compare_ready",
          engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
          designatedAnchorEngineId: "local:kotoba-whisper",
          anchorAvailable: true,
          correctionStatus: "failed",
          correctionError: "Ollama model missing",
          engineRecords: [
            { engineId: "local:kotoba-whisper", displayName: "Kotoba Whisper v2.0", status: "success", timingGranularity: "segment" },
            { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", status: "success", timingGranularity: "segment" },
          ],
          session: sharedSession,
        },
      };
      const failedHtml = renderStagingCardHtml(failedLlmStaging);
      expect(failedHtml).toContain("Ollama model missing");
      expect(prepareHandoffData(failedLlmStaging)).toBeNull();
    });

    it.each([
      { modeInput: "minimal", expectedMode: "minimal" },
      { modeInput: "aggressive", expectedMode: "aggressive" },
    ])("Test UI-CMP-5: Compare mode propagates resolved correctionMode ($modeInput -> $expectedMode) through startMultiAsrFromUi", async ({ modeInput, expectedMode }) => {
      const doc1 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 2, text: "生結果1" },
      ]);
      const doc2 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s2", start: 0, end: 2, text: "生結果2" },
      ]);
      const engines = [
        {
          engineId: "local:kotoba-whisper",
          displayName: "Kotoba Whisper v2.0",
          timingGranularity: "segment" as const,
          runTranscription: vi.fn().mockResolvedValue(doc1),
        },
        {
          engineId: "local:reazonspeech",
          displayName: "ReazonSpeech v2.0",
          timingGranularity: "segment" as const,
          runTranscription: vi.fn().mockResolvedValue(doc2),
        },
      ];

      let capturedMode: string | undefined;
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string, args?: any) => {
        if (cmd === "load_api_settings") {
          return {
            providers: {
              ollama: {
                base_url: "http://localhost:11434",
                default_model: "qwen2.5:7b-instruct",
              },
            },
            correction_model: "qwen2.5:7b-instruct",
            correction_mode: modeInput,
            correction_use_dictionary: false,
            correction_use_background: false,
          };
        }
        if (cmd === "read_correction_context_files") {
          return { dictionary_content: null, background_content: null };
        }
        if (cmd === "call_ollama_chat") {
          const userMsg = args?.input?.messages?.find((m: any) => m.role === "user")?.content ?? "";
          capturedMode = JSON.parse(userMsg).mode;
          return {
            message: {
              content: JSON.stringify({
                corrections: [{ segmentId: "s1", correctedText: "補正済み" }],
              }),
            },
          };
        }
        return null;
      });

      setSelectedAudioDurationSecForTest(10);
      await startMultiAsrFromUi({
        targetFilePath: "C:/test.wav",
        duration: 10,
        executionMode: "compare",
        engines,
        invokeFn: mockInvoke,
        useDictionary: false,
        useBackground: false,
      });

      expect(capturedMode).toBe(expectedMode);
    });

    it.each(["cli:antigravity", "cli:codex", "api:openai", "api:anthropic"] as const)(
      "compareモードで %s 設定時に call_correction_llm が呼び出される",
      async (providerId) => {
        const doc1 = createMockDocument("C:/test.wav", "test.wav", [
          { id: "s1", start: 0, end: 2, text: "きょうは晴れ" },
        ]);
        const doc2 = createMockDocument("C:/test.wav", "test.wav", [
          { id: "s2", start: 0, end: 2, text: "今日は晴れ" },
        ]);
        const engines = [
          {
            engineId: "local:kotoba-whisper",
            displayName: "Kotoba Whisper",
            timingGranularity: "segment" as const,
            runTranscription: vi.fn().mockResolvedValue(doc1),
          },
          {
            engineId: "local:reazonspeech",
            displayName: "ReazonSpeech v2.0",
            timingGranularity: "segment" as const,
            runTranscription: vi.fn().mockResolvedValue(doc2),
          },
        ];

        const storageKey = providerId.startsWith("api:") ? providerId.slice(4) : providerId;
        const mockInvoke = vi.fn().mockImplementation(async (cmd: string) => {
          if (cmd === "load_api_settings") {
            return {
              providers: {
                [storageKey]: { options: { reasoning_effort: "medium" } },
              },
              correction_provider: providerId,
              correction_model: "test-model",
              correction_mode: "standard",
              correction_use_dictionary: false,
              correction_use_background: false,
            };
          }
          if (cmd === "get_context_files") {
            return [];
          }
          if (cmd === "call_correction_llm") {
            return {
              content: JSON.stringify({
                corrections: [{ segmentId: "s1", correctedText: "今日は晴れ" }],
              }),
            };
          }
          return null;
        });

        setSelectedAudioDurationSecForTest(10);
        await startMultiAsrFromUi({
          targetFilePath: "C:/test.wav",
          duration: 10,
          executionMode: "compare",
          engines,
          invokeFn: mockInvoke,
          useDictionary: false,
          useBackground: false,
        });

        expect(mockInvoke).toHaveBeenCalledWith("call_correction_llm", {
          input: expect.objectContaining({
            providerId,
            model: "test-model",
            reasoningEffort: "medium",
          }),
        });
      },
    );
  });

  describe("Feature 17: Rust WAV duration & startMultiAsrFromUi retry", () => {
    it("resolveMediaDuration resolves via get_audio_duration_secs when invokeFn is provided", async () => {
      const mockInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "get_audio_duration_secs") return 42.5;
        return null;
      });
      const dur = await resolveMediaDuration(
        "C:/test/sample.wav",
        () => true,
        undefined,
        mockInvoke as <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>
      );
      expect(dur).toBe(42.5);
      expect(mockInvoke).toHaveBeenCalledWith("get_audio_duration_secs", {
        filePath: "C:/test/sample.wav",
      });
    });

    it("startMultiAsrFromUi retries handleAudioFileSelection with invokeFn when duration is null and succeeds", async () => {
      setSelectedAudioDurationSecForTest(null);
      const mockInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "get_audio_duration_secs") return 15;
        return null;
      });

      const runMock = vi.fn(async () =>
        createMockDocument("C:/test/retry.wav", "retry.wav", [
          { id: "seg-1", start: 0, end: 5, text: "テスト結果" },
        ])
      );
      const engines = [
        {
          engineId: "kotoba-whisper",
          displayName: "Kotoba Whisper",
          runTranscription: runMock,
        },
        {
          engineId: "reazonspeech",
          displayName: "ReazonSpeech",
          runTranscription: runMock,
        },
      ];

      await startMultiAsrFromUi({
        targetFilePath: "C:/test/retry.wav",
        executionMode: "compare",
        engines,
        invokeFn: mockInvoke as <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>,
        showDialogFn: vi.fn(async () => {}),
        useDictionary: false,
        useBackground: false,
      });

      expect(mockInvoke).toHaveBeenCalledWith("get_audio_duration_secs", {
        filePath: "C:/test/retry.wav",
      });
      expect(getSelectedAudioDurationSec()).toBe(15);
      expect(runMock).toHaveBeenCalledTimes(2);
    });

    it("startMultiAsrFromUi shows error dialog when retry via get_audio_duration_secs and audio fallback both fail", async () => {
      setSelectedAudioDurationSecForTest(null);
      setAudioFactoryForTest(() => {
        const listeners: Record<string, Array<() => void>> = {};
        return {
          duration: NaN,
          addEventListener: (ev: string, fn: () => void) => {
            (listeners[ev] ||= []).push(fn);
          },
          removeEventListener: vi.fn(),
          set src(_v: string) {
            queueMicrotask(() => {
              (listeners["error"] || []).forEach((fn) => fn());
            });
          },
        } as unknown as HTMLAudioElement;
      });

      const showDialogMock = vi.fn(async () => {});
      const mockInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "get_audio_duration_secs") {
          throw new Error("無効なWAVファイルです");
        }
        return null;
      });

      await startMultiAsrFromUi({
        targetFilePath: "C:/test/broken.wav",
        executionMode: "compare",
        invokeFn: mockInvoke as <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>,
        showDialogFn: showDialogMock,
      });

      expect(mockInvoke).toHaveBeenCalledWith("get_audio_duration_secs", {
        filePath: "C:/test/broken.wav",
      });
      expect(showDialogMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "エラー",
          type: "error",
        })
      );
      expect(getSelectedAudioDurationSec()).toBeNull();
    });
  });

  describe("Feature 18: 2-engine compare card scroll & button wrapping CSS", () => {
    it("styles.css bounds compare-segments-list height with vertical scroll and wraps multi-asr card-actions", () => {
      const builtinFs = (
        globalThis as unknown as {
          process: {
            getBuiltinModule: (id: string) => {
              readFileSync: (path: string, encoding: string) => string;
            };
          };
        }
      ).process.getBuiltinModule("node:fs");
      const css = builtinFs.readFileSync("src/styles.css", "utf8");

      expect(css).toMatch(/#multiAsrResultSection(?:,\s*#resultSection)?\s*\{[^}]*padding:\s*12px;/s);
      expect(css).toMatch(/\.compare-segments-list\s*\{[^}]*max-height:\s*220px;[^}]*overflow-y:\s*auto;/s);
      expect(css).toMatch(/\.multi-asr-compare-column\s+\.compare-segments-list\s*\{[^}]*max-height:\s*110px;/s);
      expect(css).toMatch(/\.multi-asr-card\s+\.card-actions\s*\{[^}]*flex-wrap:\s*wrap;/s);
      expect(css).toMatch(/\.multi-asr-card\s+\.card-actions\s+\.btn\s*\{[^}]*min-width:\s*0;[^}]*padding:\s*8px 12px;/s);
    });
  });

  describe("Feature 19: simplified compare card & 3-column compareContext handoff", () => {
    it("renders simplified title + action buttons only for normal compare_ready LLM-corrected completion", () => {
      const doc1 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 2, text: "生テキスト1" },
      ]);
      const doc2 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s2", start: 0, end: 2, text: "生テキスト2" },
      ]);
      const finalDoc = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 2, text: "補正済み統合テキスト" },
      ]);

      const staging: StagedMultiAsrResult = {
        runId: "run-f19-simple",
        generation: 1,
        createdAt: "2026-12-11T00:00:00.000Z",
        result: {
          status: "compare_ready",
          engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
          designatedAnchorEngineId: "local:kotoba-whisper",
          anchorAvailable: true,
          correctionStatus: "success",
          finalDocument: finalDoc,
          engineRecords: [
            { engineId: "local:kotoba-whisper", displayName: "Kotoba Whisper v2.0", status: "success", timingGranularity: "segment" },
            { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", status: "success", timingGranularity: "segment" },
          ],
          session: {
            sessionId: "sess-f19",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "local:kotoba-whisper",
            results: {
              "local:kotoba-whisper": { engineId: "local:kotoba-whisper", displayName: "Kotoba Whisper v2.0", durationSec: 10, completedAt: "2026-12-11T00:00:00.000Z", timingGranularity: "segment", document: doc1 },
              "local:reazonspeech": { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", durationSec: 10, completedAt: "2026-12-11T00:00:00.000Z", timingGranularity: "segment", document: doc2 },
            },
            createdAt: "2026-12-11T00:00:00.000Z",
          },
        },
      };

      const html = renderStagingCardHtml(staging);
      expect(html).toContain("Multi-ASR 2エンジン比較LLM補正完了");
      expect(html).toContain('id="btnOpenMultiAsrInEditor"');
      expect(html).toContain("正本編集を開く");
      expect(html).toContain('id="btnCopyMultiAsrCompareJson"');
      expect(html).not.toContain("card-subtitle");
      expect(html).not.toContain("card-description");
      expect(html).not.toContain("compareFinalResultSection");
      expect(html).not.toContain("multi-asr-compare-grid");
    });

    it("prepareHandoffData and executeEditorHandoff pass compareContext with aligned rows and unalignedPartnerSegments", async () => {
      vi.spyOn(editorModule, "isEditorDirty").mockReturnValue(false);
      const doc1 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 2, text: "エンジン1発話" },
      ]);
      const doc2 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "p1", start: 0, end: 2, text: "エンジン2発話" },
        { id: "p2", start: 8, end: 10, text: "未一致発話" },
      ]);
      const finalDoc = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 2, text: "統合発話" },
      ]);

      const staging: StagedMultiAsrResult = {
        runId: "run-f19-handoff",
        generation: 1,
        createdAt: "2026-12-11T00:00:00.000Z",
        result: {
          status: "compare_ready",
          engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
          designatedAnchorEngineId: "local:kotoba-whisper",
          anchorAvailable: true,
          correctionStatus: "success",
          finalDocument: finalDoc,
          compareInput: {
            anchorEngineId: "local:kotoba-whisper",
            partnerEngineId: "local:reazonspeech",
            items: [
              {
                segmentId: "s1",
                start: 0,
                end: 2,
                speaker: null,
                anchorEngineId: "local:kotoba-whisper",
                anchorText: "エンジン1発話",
                partnerCandidates: [
                  { engineId: "local:reazonspeech", segmentId: "p1", start: 0, end: 2, text: "エンジン2発話" },
                ],
              },
            ],
            unalignedPartnerSegments: [
              { engineId: "local:reazonspeech", segmentId: "p2", start: 8, end: 10, text: "未一致発話" },
            ],
          },
          engineRecords: [
            { engineId: "local:kotoba-whisper", displayName: "Kotoba Whisper v2.0", status: "success", timingGranularity: "segment" },
            { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", status: "success", timingGranularity: "segment" },
          ],
          session: {
            sessionId: "sess-f19-2",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "local:kotoba-whisper",
            results: {
              "local:kotoba-whisper": { engineId: "local:kotoba-whisper", displayName: "Kotoba Whisper v2.0", durationSec: 10, completedAt: "2026-12-11T00:00:00.000Z", timingGranularity: "segment", document: doc1 },
              "local:reazonspeech": { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", durationSec: 10, completedAt: "2026-12-11T00:00:00.000Z", timingGranularity: "segment", document: doc2 },
            },
            createdAt: "2026-12-11T00:00:00.000Z",
          },
        },
      };

      const prepared = prepareHandoffData(staging);
      expect(prepared?.document).toBe(finalDoc);
      expect(prepared?.proposalsMap).toBeNull();
      expect(prepared?.compareContext).toEqual({
        engine1Label: "エンジン1 (Kotoba Whisper v2.0)",
        engine2Label: "エンジン2 (ReazonSpeech v2.0)",
        mergedLabel: "統合",
        anchorEngineIndex: 1,
        outputEngineToken: "kotoba-whisper+reazonspeech",
        rowsBySegmentId: {
          s1: {
            engine1Text: "エンジン1発話",
            engine2Text: "エンジン2発話",
            engine1Start: 0,
            engine1End: 2,
            engine2Start: 0,
            engine2End: 2,
          },
        },
        unalignedPartnerSegments: [
          { engineIndex: 2, start: 8, end: 10, text: "未一致発話" },
        ],
        engine1WholeText: undefined,
        engine2WholeText: undefined,
      });

      const setDocWithProps = vi.fn();
      const setDoc = vi.fn();
      const renderEd = vi.fn();
      const navigateTo = vi.fn().mockResolvedValue("completed");
      await executeEditorHandoff(staging, navigateTo, setDocWithProps, setDoc, renderEd);
      expect(setDoc).toHaveBeenCalledWith(finalDoc, null, null, prepared?.compareContext);
      expect(setDocWithProps).not.toHaveBeenCalled();
    });

    it("createMultiAsrEnginesByOrder defers timingGranularity to dynamic derivation for local engines, and buildEditorCompareContext overlaps unalignedPartnerSegments when partnerCandidates is empty", () => {
      const engines = createMultiAsrEnginesByOrder(["kotoba-whisper", "reazonspeech"], async () => null as never);
      expect(engines[0].timingGranularity).toBeUndefined();
      expect(engines[1].timingGranularity).toBeUndefined();

      const doc1 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 2, text: "私敗人のよう" },
      ]);
      const doc2 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "p1", start: 0, end: 2, text: "私俳人のよう" },
        { id: "p2", start: 8, end: 10, text: "本当に未一致" },
      ]);
      const finalDoc = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 2, text: "私、俳人のよう" },
      ]);

      const prepared = prepareHandoffData({
        runId: "run-f19-fallback",
        generation: 1,
        createdAt: "2026-12-11T00:00:00.000Z",
        result: {
          status: "compare_ready",
          engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
          designatedAnchorEngineId: "local:kotoba-whisper",
          anchorAvailable: true,
          correctionStatus: "success",
          finalDocument: finalDoc,
          compareInput: {
            anchorEngineId: "local:kotoba-whisper",
            partnerEngineId: "local:reazonspeech",
            items: [
              {
                segmentId: "s1",
                start: 0,
                end: 2,
                speaker: null,
                anchorEngineId: "local:kotoba-whisper",
                anchorText: "私敗人のよう",
                partnerCandidates: [],
              },
            ],
            unalignedPartnerSegments: [
              { engineId: "local:reazonspeech", segmentId: "p1", start: 0, end: 2, text: "私俳人のよう" },
              { engineId: "local:reazonspeech", segmentId: "p2", start: 8, end: 10, text: "本当に未一致" },
            ],
          },
          engineRecords: [
            { engineId: "local:kotoba-whisper", displayName: "Kotoba Whisper v2.0", status: "success", timingGranularity: "segment" },
            { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", status: "success", timingGranularity: "whole_audio" },
          ],
          session: {
            sessionId: "sess-f19-fallback",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "local:kotoba-whisper",
            results: {
              "local:kotoba-whisper": { engineId: "local:kotoba-whisper", displayName: "Kotoba Whisper v2.0", durationSec: 10, completedAt: "2026-12-11T00:00:00.000Z", timingGranularity: "segment", document: doc1 },
              "local:reazonspeech": { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", durationSec: 10, completedAt: "2026-12-11T00:00:00.000Z", timingGranularity: "whole_audio", document: doc2 },
            },
            createdAt: "2026-12-11T00:00:00.000Z",
          },
        },
      });

      expect(prepared?.compareContext?.rowsBySegmentId["s1"]).toEqual({
        engine1Text: "私敗人のよう",
        engine2Text: "私俳人のよう",
        engine1Start: 0,
        engine1End: 2,
        engine2Start: undefined,
        engine2End: undefined,
      });
      expect(prepared?.compareContext?.unalignedPartnerSegments).toEqual([
        { engineIndex: 2, start: 8, end: 10, text: "本当に未一致" },
      ]);
    });
  });

  describe("v0.8.0: Multi-ASR 比較LLM補正失敗時の再実行ボタンと retryMultiAsrCompareCorrectionFromUi", () => {
    function createFailedCompareStaging(overrides: Partial<Extract<StagedMultiAsrResult["result"], { status: "compare_ready" }>> = {}): StagedMultiAsrResult {
      const doc1 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "s1", start: 0, end: 2, text: "きょうはいい天気" },
      ]);
      const doc2 = createMockDocument("C:/test.wav", "test.wav", [
        { id: "p1", start: 0, end: 2, text: "今日はいい天気" },
      ]);
      return {
        runId: "run-failed-1",
        generation: 1,
        createdAt: "2026-12-13T05:00:00.000Z",
        result: {
          status: "compare_ready",
          engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
          designatedAnchorEngineId: "local:kotoba-whisper",
          anchorAvailable: true,
          partialAsrFailure: false,
          correctionStatus: "failed",
          correctionError: "LLM比較補正から空の応答が返されました",
          engineRecords: [
            { engineId: "local:kotoba-whisper", displayName: "Kotoba Whisper v2.0", status: "success", timingGranularity: "segment" },
            { engineId: "local:reazonspeech", displayName: "ReazonSpeech v2.0", status: "success", timingGranularity: "whole_audio" },
          ],
          session: {
            sessionId: "sess-retry-1",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "local:kotoba-whisper",
            results: {
              "local:kotoba-whisper": {
                engineId: "local:kotoba-whisper",
                displayName: "Kotoba Whisper v2.0",
                durationSec: 10,
                completedAt: "2026-12-13T05:00:00.000Z",
                timingGranularity: "segment",
                document: doc1,
              },
              "local:reazonspeech": {
                engineId: "local:reazonspeech",
                displayName: "ReazonSpeech v2.0",
                durationSec: 10,
                completedAt: "2026-12-13T05:00:00.000Z",
                timingGranularity: "whole_audio",
                document: doc2,
              },
            },
            createdAt: "2026-12-13T05:00:00.000Z",
          },
          ...overrides,
        },
      };
    }

    it("renders #btnRetryMultiAsrCompareCorrection only when compare_ready has correctionStatus=failed, !partialAsrFailure, anchorAvailable=true", () => {
      const failedHtml = renderStagingCardHtml(createFailedCompareStaging());
      expect(failedHtml).toContain('id="btnRetryMultiAsrCompareCorrection"');
      expect(failedHtml).toContain("LLM比較補正を再実行");
      expect(failedHtml).not.toContain('id="btnOpenMultiAsrInEditor"');

      const successHtml = renderStagingCardHtml(
        createFailedCompareStaging({
          correctionStatus: "success",
          correctionError: undefined,
          finalDocument: createMockDocument("C:/test.wav", "test.wav", [{ id: "s1", start: 0, end: 2, text: "今日はいい天気" }]),
        })
      );
      expect(successHtml).not.toContain('id="btnRetryMultiAsrCompareCorrection"');

      const partialHtml = renderStagingCardHtml(
        createFailedCompareStaging({
          partialAsrFailure: true,
          correctionStatus: "skipped_partial_failure",
        })
      );
      expect(partialHtml).not.toContain('id="btnRetryMultiAsrCompareCorrection"');

      const noAnchorHtml = renderStagingCardHtml(
        createFailedCompareStaging({
          anchorAvailable: false,
        })
      );
      expect(noAnchorHtml).not.toContain('id="btnRetryMultiAsrCompareCorrection"');
    });

    it("retryMultiAsrCompareCorrectionFromUi re-runs only LLM compare correction and preserves raw session on success, disabling button while running", async () => {
      document.body.innerHTML = `
        <div id="multiAsrProgressSection" style="display:none"><span class="multi-asr-progress-text"></span><div class="multi-asr-progress-bar"></div></div>
        <div id="multiAsrResultSection" style="display:none"></div>
      `;
      const initialStaging = createFailedCompareStaging();
      setMultiAsrStaging(initialStaging);
      syncMultiAsrUiFromState();

      const btnBefore = document.getElementById("btnRetryMultiAsrCompareCorrection") as HTMLButtonElement | null;
      expect(btnBefore).not.toBeNull();
      expect(btnBefore?.disabled).toBe(false);

      let disabledDuringRun: boolean | undefined;
      const mockInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          disabledDuringRun = (document.getElementById("btnRetryMultiAsrCompareCorrection") as HTMLButtonElement | null)?.disabled;
          return {
            providers: {
              ollama: {
                base_url: "http://localhost:11434",
                default_model: "gemma4:e4b",
              },
            },
            correction_model: "gemma4:e4b",
            correction_mode: "standard",
          };
        }
        if (cmd === "read_correction_context_files") {
          return { dictionary_content: null, background_content: null };
        }
        if (cmd === "call_ollama_chat") {
          return {
            message: {
              content: JSON.stringify({
                corrections: [{ segmentId: "s1", correctedText: "今日はいい天気" }],
              }),
            },
          };
        }
        throw new Error(`Unexpected command: ${cmd}`);
      });

      await retryMultiAsrCompareCorrectionFromUi({
        invokeFn: mockInvoke as any,
        useDictionary: false,
        useBackground: false,
      });

      expect(disabledDuringRun).toBe(true);
      expect(isAsrRunning()).toBe(false);
      // ASR commands must not be invoked
      expect(mockInvoke).not.toHaveBeenCalledWith("transcribe_audio", expect.anything());

      const updated = getMultiAsrStaging();
      expect(updated?.result.status).toBe("compare_ready");
      if (updated?.result.status === "compare_ready") {
        expect(updated.result.correctionStatus).toBe("success");
        expect(updated.result.correctionError).toBeUndefined();
        expect(updated.result.finalDocument?.segments[0].text).toBe("今日はいい天気");
        expect(updated.result.session).toBe(initialStaging.result.status === "compare_ready" ? initialStaging.result.session : undefined);
      }

      const resultHtml = document.getElementById("multiAsrResultSection")?.innerHTML ?? "";
      expect(resultHtml).toContain("Multi-ASR 2エンジン比較LLM補正完了");
      expect(resultHtml).not.toContain('id="btnRetryMultiAsrCompareCorrection"');
    });

    it("retryMultiAsrCompareCorrectionFromUi keeps raw results and re-enables retry button when LLM fails again", async () => {
      document.body.innerHTML = `
        <div id="multiAsrProgressSection" style="display:none"><span class="multi-asr-progress-text"></span><div class="multi-asr-progress-bar"></div></div>
        <div id="multiAsrResultSection" style="display:none"></div>
      `;
      const initialStaging = createFailedCompareStaging();
      setMultiAsrStaging(initialStaging);
      syncMultiAsrUiFromState();

      const mockInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            providers: {
              ollama: {
                base_url: "http://localhost:11434",
                default_model: "gemma4:e4b",
              },
            },
            correction_model: "gemma4:e4b",
          };
        }
        if (cmd === "read_correction_context_files") {
          return { dictionary_content: null, background_content: null };
        }
        if (cmd === "call_ollama_chat") {
          return { message: { content: "" } };
        }
        return null;
      });

      await retryMultiAsrCompareCorrectionFromUi({
        invokeFn: mockInvoke as any,
        useDictionary: false,
        useBackground: false,
      });

      expect(isAsrRunning()).toBe(false);
      const updated = getMultiAsrStaging();
      expect(updated?.result.status).toBe("compare_ready");
      if (updated?.result.status === "compare_ready") {
        expect(updated.result.correctionStatus).toBe("failed");
        expect(updated.result.correctionError).toContain("空の応答");
        expect(updated.result.session.results["local:kotoba-whisper"]?.document?.segments[0].text).toBe("きょうはいい天気");
        expect(updated.result.session.results["local:reazonspeech"]?.document?.segments[0].text).toBe("今日はいい天気");
      }

      const btnAfter = document.getElementById("btnRetryMultiAsrCompareCorrection") as HTMLButtonElement | null;
      expect(btnAfter).not.toBeNull();
      expect(btnAfter?.disabled).toBe(false);
    });

    it("retryMultiAsrCompareCorrectionFromUi respects execution lock and cancellation without overwriting raw staging", async () => {
      const initialStaging = createFailedCompareStaging();
      setMultiAsrStaging(initialStaging);

      // 1. Execution lock held -> no-op
      expect(acquireExecutionLock("multi", "other-owner")).toBe(true);
      const lockedInvoke = vi.fn();
      await retryMultiAsrCompareCorrectionFromUi({ invokeFn: lockedInvoke });
      expect(lockedInvoke).not.toHaveBeenCalled();
      releaseExecutionLock("other-owner");

      // 2. Cancelled mid-flight -> staging untouched
      let cancelled = false;
      const cancelInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            providers: {
              ollama: {
                base_url: "http://localhost:11434",
                default_model: "gemma4:e4b",
              },
            },
            correction_model: "gemma4:e4b",
          };
        }
        if (cmd === "call_ollama_chat") {
          cancelled = true;
          return {
            message: {
              content: JSON.stringify({
                corrections: [{ segmentId: "s1", correctedText: "今日はいい天気" }],
              }),
            },
          };
        }
        return null;
      });

      await retryMultiAsrCompareCorrectionFromUi({
        invokeFn: cancelInvoke as any,
        useDictionary: false,
        useBackground: false,
        isCancelled: () => cancelled,
      });

      expect(isAsrRunning()).toBe(false);
      expect(getMultiAsrStaging()).toEqual(initialStaging);
    });

    it("writes Multi-ASR retry logs into #appLogText and #appLogCountBadge", async () => {
      const { clearAppLog, getAppLogText } = await import("./app-log");
      clearAppLog();
      document.body.innerHTML = `
        <div id="multiAsrProgressSection" style="display:none"><span class="multi-asr-progress-text"></span><div class="multi-asr-progress-bar"></div></div>
        <div id="multiAsrResultSection" style="display:none"></div>
        <textarea id="appLogText"></textarea>
        <span id="appLogCountBadge">0件</span>
      `;
      setMultiAsrStaging(createFailedCompareStaging());

      const mockInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            providers: {
              ollama: { base_url: "http://localhost:11434", default_model: "gemma4:e4b" },
            },
            correction_model: "gemma4:e4b",
          };
        }
        if (cmd === "call_ollama_chat") {
          return {
            message: {
              content: JSON.stringify({
                corrections: [{ segmentId: "s1", correctedText: "今日はいい天気" }],
              }),
            },
            done_reason: "stop",
            eval_count: 42,
          };
        }
        return null;
      });

      await retryMultiAsrCompareCorrectionFromUi({
        invokeFn: mockInvoke as any,
        useDictionary: false,
        useBackground: false,
      });

      const textArea = document.getElementById("appLogText") as HTMLTextAreaElement;
      const badge = document.getElementById("appLogCountBadge")!;
      expect(getAppLogText()).toContain("[INFO] [比較LLM補正] LLM比較補正のみを再実行します");
      expect(getAppLogText()).toContain("[INFO] [比較LLM補正] LLM比較補正の再実行が完了しました");
      expect(textArea.value).toContain("[INFO] [比較LLM補正] バッチ検証完了");
      expect(badge.textContent).toContain("件");
    });
  });

  describe("v0.8.0 Phase 16: 1/2エンジン結果カード統一 & 粗粒度セグメント単調分割", () => {
    it("renders Copy, Save, Compare JSON buttons and subtitle on 2-engine simple success card", async () => {
      const { renderStagingCardHtml } = await import("./multi-asr-ui");
      const doc1 = createMockDocument("C:\\test.wav", "test.wav", [
        { id: "s1", start: 0, end: 5, text: "テスト1" },
        { id: "s2", start: 5, end: 10, text: "テスト2" },
      ]);
      const doc2 = createMockDocument("C:\\test.wav", "test.wav", [
        { id: "p1", start: 0, end: 10, text: "テスト1" },
      ]);
      const html = renderStagingCardHtml({
        runId: "exec-p16",
        generation: 1,
        createdAt: "2026-12-16T00:00:00Z",
        result: {
          status: "compare_ready",
          session: {
            sessionId: "s-p16",
            mediaPath: "C:\\test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 10,
            anchorEngineId: "local:kotoba-whisper",
            createdAt: "2026-12-16T00:00:00Z",
            results: {
              "local:kotoba-whisper": {
                engineId: "local:kotoba-whisper",
                displayName: "Kotoba Whisper v2.0",
                durationSec: 10,
                completedAt: "2026-12-16T00:00:00Z",
                timingGranularity: "segment",
                document: doc1,
              },
              "local:reazonspeech": {
                engineId: "local:reazonspeech",
                displayName: "ReazonSpeech v2.0",
                durationSec: 10,
                completedAt: "2026-12-16T00:00:00Z",
                timingGranularity: "segment",
                document: doc2,
              },
            },
          },
          engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
          designatedAnchorEngineId: "local:kotoba-whisper",
          anchorAvailable: true,
          partialAsrFailure: false,
          engineRecords: [],
          correctionStatus: "success",
          finalDocument: doc1,
        } as any,
      });

      expect(html).toContain("check_circle");
      expect(html).toContain('id="btnOpenMultiAsrInEditor"');
      expect(html).toContain('id="btnCopyMultiAsrResultText"');
      expect(html).toContain('id="btnSaveMultiAsrResultText"');
      expect(html).toContain('id="btnCopyMultiAsrCompareJson"');
      expect(html).toContain("比較LLM補正を適用しました");
    });

    it("partitionCoarsePartnerTextForAnchors splits coarse partner text monotonically without duplication or omission", async () => {
      const { partitionCoarsePartnerTextForAnchors } = await import("./multi-asr-ui");
      const partnerText =
        "うちの娘ももう中学2年生になりました。宇多津中学校に通っているんですけど最近は部活動と塾で忙しくしています。定期テストの勉強も増えてきました。";
      const anchors = [
        { id: "s1", start: 0, end: 3.5, text: "うちの娘ももう中学2年生になりました" },
        { id: "s2", start: 3.5, end: 8.0, text: "宇多津中学校に通っているんですけど最近は部活動と塾で忙しくしています" },
        { id: "s3", start: 8.0, end: 11.5, text: "定期テストの勉強も増えてきました" },
      ];
      const map = partitionCoarsePartnerTextForAnchors(partnerText, { start: 0, end: 11.5 }, anchors);
      expect(map.get("s1")).toBe("うちの娘ももう中学2年生になりました。");
      expect(map.get("s2")).toBe("宇多津中学校に通っているんですけど最近は部活動と塾で忙しくしています。");
      expect(map.get("s3")).toBe("定期テストの勉強も増えてきました。");
      expect(anchors.map((a) => map.get(a.id) ?? "").join("")).toBe(partnerText);
    });

    it("buildEditorCompareContext partitions 1-segment partner text across anchors on both compareInput and fallback paths", async () => {
      const { buildEditorCompareContext } = await import("./multi-asr-ui");
      const partnerFullText =
        "うちの娘ももう中学2年生になりました。宇多津中学校に通っています。定期テストの勉強も増えました。";
      const anchorDoc = {
        ...createMockDocument("C:\\test.wav", "test.wav", []),
        sourceEngine: "local:kotoba-whisper",
        segments: [
          {
            id: "seg-1",
            start: 0,
            end: 3,
            speaker: null,
            originalSpeaker: null,
            text: "うちの娘ももう中学2年生になりました",
            originalText: "うちの娘ももう中学2年生になりました",
            sourceEngine: "local:kotoba-whisper",
            sourceSegmentId: "1",
            sourceRunId: "r1",
            status: "raw" as const,
          },
          {
            id: "seg-2",
            start: 3,
            end: 6,
            speaker: null,
            originalSpeaker: null,
            text: "宇多津中学校に通っています",
            originalText: "宇多津中学校に通っています",
            sourceEngine: "local:kotoba-whisper",
            sourceSegmentId: "2",
            sourceRunId: "r1",
            status: "raw" as const,
          },
          {
            id: "seg-3",
            start: 6,
            end: 9,
            speaker: null,
            originalSpeaker: null,
            text: "定期テストの勉強も増えました",
            originalText: "定期テストの勉強も増えました",
            sourceEngine: "local:kotoba-whisper",
            sourceSegmentId: "3",
            sourceRunId: "r1",
            status: "raw" as const,
          },
        ],
      };
      const partnerDoc = {
        ...createMockDocument("C:\\test.wav", "test.wav", []),
        sourceEngine: "local:reazonspeech",
        segments: [
          {
            id: "p-1",
            start: 0,
            end: 9,
            speaker: null,
            originalSpeaker: null,
            text: partnerFullText,
            originalText: partnerFullText,
            sourceEngine: "local:reazonspeech",
            sourceSegmentId: "1",
            sourceRunId: "r2",
            status: "raw" as const,
          },
        ],
      };

      const baseSession = {
        sessionId: "s-coarse",
        mediaPath: "C:\\test.wav",
        mediaFileName: "test.wav",
        expectedDurationSec: 9,
        anchorEngineId: "local:kotoba-whisper",
        createdAt: "2026-12-16T00:00:00Z",
        results: {
          "local:kotoba-whisper": {
            engineId: "local:kotoba-whisper",
            displayName: "Kotoba Whisper v2.0",
            durationSec: 9,
            completedAt: "2026-12-16T00:00:00Z",
            timingGranularity: "segment" as const,
            document: anchorDoc,
          },
          "local:reazonspeech": {
            engineId: "local:reazonspeech",
            displayName: "ReazonSpeech v2.0",
            durationSec: 9,
            completedAt: "2026-12-16T00:00:00Z",
            timingGranularity: "segment" as const,
            document: partnerDoc,
          },
        },
      };

      // Path 1: res.compareInput present (unalignedPartnerSegments)
      const ctxWithCompareInput = buildEditorCompareContext({
        status: "compare_ready",
        session: baseSession,
        engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
        designatedAnchorEngineId: "local:kotoba-whisper",
        anchorAvailable: true,
        partialAsrFailure: false,
        engineRecords: [],
        compareInput: {
          anchorEngineId: "local:kotoba-whisper",
          partnerEngineId: "local:reazonspeech",
          items: anchorDoc.segments.map((s: any) => ({
            segmentId: s.id,
            start: s.start,
            end: s.end,
            speaker: null,
            anchorEngineId: "local:kotoba-whisper",
            anchorText: s.text,
            partnerCandidates: [],
          })),
          unalignedPartnerSegments: [
            {
              engineId: "local:reazonspeech",
              segmentId: "p-1",
              start: 0,
              end: 9,
              text: partnerFullText,
            },
          ],
        },
      } as any)!;

      const joined1 = ["seg-1", "seg-2", "seg-3"]
        .map((id) => ctxWithCompareInput.rowsBySegmentId[id].engine2Text)
        .join("");
      expect(joined1).toBe(partnerFullText);
      expect(ctxWithCompareInput.rowsBySegmentId["seg-1"].engine2Text).not.toBe(partnerFullText);
      expect(ctxWithCompareInput.unalignedPartnerSegments).toBeUndefined();

      // Path 2: !res.compareInput fallback (partnerDoc.segments)
      const ctxFallback = buildEditorCompareContext({
        status: "compare_ready",
        session: baseSession,
        engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
        designatedAnchorEngineId: "local:kotoba-whisper",
        anchorAvailable: true,
        partialAsrFailure: false,
        engineRecords: [],
      } as any)!;

      const joined2 = ["seg-1", "seg-2", "seg-3"]
        .map((id) => ctxFallback.rowsBySegmentId[id].engine2Text)
        .join("");
      expect(joined2).toBe(partnerFullText);
      expect(ctxFallback.rowsBySegmentId["seg-2"].engine2Text).not.toBe(partnerFullText);
      expect(ctxFallback.unalignedPartnerSegments).toBeUndefined();

      // Path 3: compareInput.items[].partnerCandidates sharing the same coarse partner segment
      const ctxCandidates = buildEditorCompareContext({
        status: "compare_ready",
        session: baseSession,
        engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
        designatedAnchorEngineId: "local:kotoba-whisper",
        anchorAvailable: true,
        partialAsrFailure: false,
        engineRecords: [],
        compareInput: {
          anchorEngineId: "local:kotoba-whisper",
          partnerEngineId: "local:reazonspeech",
          items: anchorDoc.segments.map((s) => ({
            segmentId: s.id,
            start: s.start,
            end: s.end,
            speaker: null,
            anchorEngineId: "local:kotoba-whisper",
            anchorText: s.text,
            partnerCandidates: [
              {
                engineId: "local:reazonspeech",
                segmentId: "p-1",
                start: 0,
                end: 9,
                text: partnerFullText,
              },
            ],
          })),
          unalignedPartnerSegments: [],
        },
      } as any)!;

      const joined3 = ["seg-1", "seg-2", "seg-3"]
        .map((id) => ctxCandidates.rowsBySegmentId[id].engine2Text)
        .join("");
      expect(joined3).toBe(partnerFullText);
      expect(ctxCandidates.rowsBySegmentId["seg-1"].engine2Text).not.toBe(partnerFullText);
    });
  });

  describe("v0.8.0 Phase 17: 統合 #startBtn 実行中表示切替", () => {
    it("updates integrated #startBtn label and icon for multi/single/idle when #startMultiAsrBtn is absent", () => {
      document.body.innerHTML = `
        <button class="btn-primary" id="startBtn">
          <span class="material-symbols-outlined">play_circle</span>
          <span class="btn-primary-text">文字起こしを開始</span>
        </button>
        <button class="btn-danger" id="cancelMultiAsrBtn" style="display:none">
          <span class="material-symbols-outlined">cancel</span>
          <span>中止</span>
        </button>
      `;
      const startBtn = document.getElementById("startBtn") as HTMLButtonElement;

      expect(acquireExecutionLock("multi", "job-m1")).toBe(true);
      expect(startBtn.disabled).toBe(true);
      expect(startBtn.textContent).toContain("Multi-ASR 実行中...");
      expect(startBtn.innerHTML).toContain("hourglass_top");

      releaseExecutionLock("job-m1");
      expect(startBtn.disabled).toBe(false);
      expect(startBtn.textContent).toContain("文字起こしを開始");
      expect(startBtn.innerHTML).toContain("play_circle");

      expect(acquireExecutionLock("single", "job-s1")).toBe(true);
      expect(startBtn.disabled).toBe(true);
      expect(startBtn.textContent).toContain("文字起こし中...");
      expect(startBtn.innerHTML).toContain("hourglass_top");

      releaseExecutionLock("job-s1");
      expect(startBtn.disabled).toBe(false);
      expect(startBtn.textContent).toContain("文字起こしを開始");
    });
  });

  describe("v0.9.0 Phase 3: Multi-ASR コンテキスト適用ログ", () => {
    it("logs context usage (backgroundChars / dictionaryEntries) on compare, retry, and synthesis when context loads", async () => {
      clearAppLog();
      setSelectedAudioDurationSecForTest(10);
      const invokeFn = vi.fn(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            correction_provider: "cli:codex",
            correction_model: "gpt-6-luna",
            correction_mode: "standard",
            providers: {},
          };
        }
        if (cmd === "read_correction_context_files") {
          return {
            dictionary_content: "canonical,variants\n寛解,感界\n",
            background_content: "精神医学の講義",
          };
        }
        if (cmd === "call_correction_llm") {
          return JSON.stringify({ proposals: [] });
        }
        if (cmd === "local_asr_transcribe") {
          return {
            document: {
              schemaVersion: 1,
              mediaPath: "C:/test.wav",
              mediaFileName: "test.wav",
              createdAt: "2026-12-16T00:00:00Z",
              updatedAt: "2026-12-16T00:00:00Z",
              language: "ja",
              sourceEngine: "local:kotoba-whisper",
              sourceRunId: "r1",
              segments: [
                {
                  id: "s1",
                  start: 0,
                  end: 1,
                  text: "感界です",
                  originalText: "感界です",
                  status: "raw",
                  speaker: null,
                  originalSpeaker: null,
                  sourceEngine: "local:kotoba-whisper",
                  sourceSegmentId: "s1",
                  sourceRunId: "r1",
                },
              ],
            },
          };
        }
        return undefined;
      });

      const fakeCompareProvider = {
        correctCompare: vi.fn(async () => ({
          status: "completed",
          corrections: [],
        })),
      };

      await startMultiAsrFromUi({
        targetFilePath: "C:/test.wav",
        executionMode: "compare",
        engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
        anchorEngineId: "local:kotoba-whisper",
        useDictionary: true,
        useBackground: true,
        invokeFn: invokeFn as any,
        compareCorrectionProvider: fakeCompareProvider as any,
        showDialogFn: vi.fn(async () => undefined),
      });

      const logAfterCompare = getAppLogText();
      expect(logAfterCompare).toContain("コンテキストを適用");
      expect(logAfterCompare).toContain('"dictionaryEntries":1');
      expect(logAfterCompare).toContain('"backgroundChars":7');

      // Retry compare
      clearAppLog();
      setMultiAsrStaging({
        runId: "exec-p3",
        generation: 1,
        createdAt: "2026-12-16T00:00:00Z",
        result: {
          status: "compare_ready",
          session: {
            sessionId: "sess-p3-1",
            mediaPath: "C:/test.wav",
            mediaFileName: "test.wav",
            expectedDurationSec: 1,
            createdAt: "2026-12-16T00:00:00Z",
            anchorEngineId: "local:kotoba-whisper",
            results: {
              "local:kotoba-whisper": {
                engineId: "local:kotoba-whisper",
                displayName: "Kotoba Whisper v2.0",
                durationSec: 1,
                completedAt: "2026-12-16T00:00:00Z",
                timingGranularity: "segment",
                document: {
                  schemaVersion: 1,
                  mediaPath: "C:/test.wav",
                  mediaFileName: "test.wav",
                  createdAt: "2026-12-16T00:00:00Z",
                  updatedAt: "2026-12-16T00:00:00Z",
                  language: "ja",
                  sourceEngine: "local:kotoba-whisper",
                  sourceRunId: "r1",
                  segments: [
                    {
                      id: "s1",
                      start: 0,
                      end: 1,
                      text: "感界です",
                      originalText: "感界です",
                      status: "raw",
                      speaker: null,
                      originalSpeaker: null,
                      sourceEngine: "local:kotoba-whisper",
                      sourceSegmentId: "s1",
                      sourceRunId: "r1",
                    },
                  ],
                },
              },
              "local:reazonspeech": {
                engineId: "local:reazonspeech",
                displayName: "ReazonSpeech v2.0",
                durationSec: 1,
                completedAt: "2026-12-16T00:00:00Z",
                timingGranularity: "whole_audio",
                document: {
                  schemaVersion: 1,
                  mediaPath: "C:/test.wav",
                  mediaFileName: "test.wav",
                  createdAt: "2026-12-16T00:00:00Z",
                  updatedAt: "2026-12-16T00:00:00Z",
                  language: "ja",
                  sourceEngine: "local:reazonspeech",
                  sourceRunId: "r2",
                  segments: [
                    {
                      id: "s2",
                      start: 0,
                      end: 1,
                      text: "寛解です",
                      originalText: "寛解です",
                      status: "raw",
                      speaker: null,
                      originalSpeaker: null,
                      sourceEngine: "local:reazonspeech",
                      sourceSegmentId: "s2",
                      sourceRunId: "r2",
                    },
                  ],
                },
              },
            },
          },
          engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
          designatedAnchorEngineId: "local:kotoba-whisper",
          anchorAvailable: true,
          partialAsrFailure: false,
          engineRecords: [],
          correctionStatus: "failed",
          correctionError: "boom",
        },
      });

      await retryMultiAsrCompareCorrectionFromUi({
        useDictionary: false,
        useBackground: true,
        invokeFn: invokeFn as any,
        compareCorrectionProvider: fakeCompareProvider as any,
      });

      const logAfterRetry = getAppLogText();
      expect(logAfterRetry).toContain("コンテキストを適用");
      expect(logAfterRetry).toContain('"useDictionary":false');
      expect(logAfterRetry).toContain('"backgroundChars":7');

      // Synthesis mode
      clearAppLog();
      await startMultiAsrFromUi({
        targetFilePath: "C:/test.wav",
        executionMode: "synthesis",
        engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
        useDictionary: true,
        useBackground: true,
        invokeFn: invokeFn as any,
        showDialogFn: vi.fn(async () => undefined),
      });
      const logAfterSynthesis = getAppLogText();
      expect(logAfterSynthesis).toContain("コンテキストを適用");
      expect(logAfterSynthesis).toContain('"dictionaryEntries":1');
      expect(logAfterSynthesis).toContain('"backgroundChars":7');
      resetMultiAsrUiStateForTest();
    });
  });

  describe("v0.9.0 Phase 5: buildEditorCompareContext outputEngineToken", () => {
    it("sets outputEngineToken with both engines (stripped of local:/cloud: prefixes) for Editor handoff", async () => {
      const { buildEditorCompareContext } = await import("./multi-asr-ui");
      const doc1 = createMockDocument("C:\\test.wav", "test.wav", [{ id: "s1", start: 0, end: 1, text: "a" }]);
      const doc2 = createMockDocument("C:\\test.wav", "test.wav", [{ id: "s2", start: 0, end: 1, text: "a" }]);
      const ctx = buildEditorCompareContext({
        status: "compare_ready",
        session: {
          sessionId: "s-p5",
          mediaPath: "C:\\test.wav",
          mediaFileName: "test.wav",
          expectedDurationSec: 1,
          createdAt: "2026-12-16T00:00:00Z",
          anchorEngineId: "local:kotoba-whisper",
          results: {
            "local:kotoba-whisper": {
              engineId: "local:kotoba-whisper",
              displayName: "Kotoba Whisper v2.0",
              durationSec: 1,
              completedAt: "2026-12-16T00:00:00Z",
              timingGranularity: "segment",
              document: doc1,
            },
            "local:reazonspeech": {
              engineId: "local:reazonspeech",
              displayName: "ReazonSpeech v2.0",
              durationSec: 1,
              completedAt: "2026-12-16T00:00:00Z",
              timingGranularity: "whole_audio",
              document: doc2,
            },
          },
        },
        engineOrder: ["local:kotoba-whisper", "local:reazonspeech"],
        designatedAnchorEngineId: "local:kotoba-whisper",
        anchorAvailable: true,
        partialAsrFailure: false,
        engineRecords: [],
        correctionStatus: "success",
        finalDocument: doc1,
      } as any);
      expect(ctx?.outputEngineToken).toBe("kotoba-whisper+reazonspeech");
    });
  });

  describe("Section 25 (案C Part A): referenceSegments sharing to reazonspeech", () => {
    it("passes anchor segments from kotoba-whisper to reazonspeech when kotoba runs first", async () => {
      const { createMultiAsrEnginesByOrder } = await import("./multi-asr-ui");
      const { runMultiAsrOrchestration } = await import("./multi-asr-orchestrator");
      const calls: Array<{ engine: string; referenceSegments?: unknown }> = [];
      const mockInvoke = vi.fn(async (cmd: string, args: any) => {
        if (cmd === "local_asr_transcribe") {
          calls.push({ engine: args.engine, referenceSegments: args.referenceSegments });
          const segs =
            args.engine === "kotoba-whisper"
              ? [
                  {
                    id: "seg-1",
                    start: 0,
                    end: 4,
                    text: "前半",
                    originalText: "前半",
                    status: "raw",
                    speaker: null,
                    originalSpeaker: null,
                    sourceEngine: "kotoba-whisper",
                    sourceSegmentId: "seg-1",
                    sourceRunId: "r1",
                  },
                  {
                    id: "seg-2",
                    start: 4,
                    end: 9,
                    text: "後半",
                    originalText: "後半",
                    status: "raw",
                    speaker: null,
                    originalSpeaker: null,
                    sourceEngine: "kotoba-whisper",
                    sourceSegmentId: "seg-2",
                    sourceRunId: "r1",
                  },
                ]
              : [
                  {
                    id: "seg-r1",
                    start: 0,
                    end: 4,
                    text: "前半",
                    originalText: "前半",
                    status: "raw",
                    speaker: null,
                    originalSpeaker: null,
                    sourceEngine: "reazonspeech",
                    sourceSegmentId: "seg-r1",
                    sourceRunId: "r2",
                  },
                ];
          return {
            document: {
              schemaVersion: 1,
              mediaPath: "test.wav",
              mediaFileName: "test.wav",
              createdAt: "2026-12-29T00:00:00Z",
              updatedAt: "2026-12-29T00:00:00Z",
              language: "ja",
              sourceEngine: args.engine,
              sourceRunId: "r1",
              segments: segs,
            },
          };
        }
        return undefined;
      });

      const engines = createMultiAsrEnginesByOrder(
        ["local:kotoba-whisper", "local:reazonspeech"],
        mockInvoke as any,
      );
      await runMultiAsrOrchestration({
        mediaPath: "test.wav",
        mediaFileName: "test.wav",
        expectedDurationSec: 9,
        engines,
        anchorEngineId: "local:kotoba-whisper",
        executionMode: "compare",
      });

      expect(calls).toHaveLength(2);
      expect(calls[0].engine).toBe("kotoba-whisper");
      expect(calls[0].referenceSegments).toBeUndefined();
      expect(calls[1].engine).toBe("reazonspeech");
      expect(calls[1].referenceSegments).toEqual([
        { speaker: null, start: 0, end: 4 },
        { speaker: null, start: 4, end: 9 },
      ]);
    });

    it("omits referenceSegments when reazonspeech runs before anchor", async () => {
      const { createMultiAsrEnginesByOrder } = await import("./multi-asr-ui");
      const { runMultiAsrOrchestration } = await import("./multi-asr-orchestrator");
      const calls: Array<{ engine: string; referenceSegments?: unknown }> = [];
      const mockInvoke = vi.fn(async (cmd: string, args: any) => {
        if (cmd === "local_asr_transcribe") {
          calls.push({ engine: args.engine, referenceSegments: args.referenceSegments });
          return {
            document: {
              schemaVersion: 1,
              mediaPath: "test.wav",
              mediaFileName: "test.wav",
              createdAt: "2026-12-29T00:00:00Z",
              updatedAt: "2026-12-29T00:00:00Z",
              language: "ja",
              sourceEngine: args.engine,
              sourceRunId: "r1",
              segments: [
                {
                  id: "seg-1",
                  start: 0,
                  end: 9,
                  text: "全体",
                  originalText: "全体",
                  status: "raw",
                  speaker: null,
                  originalSpeaker: null,
                  sourceEngine: args.engine,
                  sourceSegmentId: "seg-1",
                  sourceRunId: "r1",
                },
              ],
            },
          };
        }
        return undefined;
      });

      const engines = createMultiAsrEnginesByOrder(
        ["local:reazonspeech", "local:kotoba-whisper"],
        mockInvoke as any,
      );
      await runMultiAsrOrchestration({
        mediaPath: "test.wav",
        mediaFileName: "test.wav",
        expectedDurationSec: 9,
        engines,
        anchorEngineId: "local:kotoba-whisper",
        executionMode: "compare",
      });

      expect(calls[0].engine).toBe("reazonspeech");
      expect(calls[0].referenceSegments).toBeUndefined();
    });
  });
});


