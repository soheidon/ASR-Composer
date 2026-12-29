import { describe, it, expect, vi } from "vitest";
import {
  OllamaCorrectionProvider,
  buildChunkUserPrompt,
  buildSystemPrompt,
  OLLAMA_PROPOSAL_SCHEMA,
  OLLAMA_CORRECTION_SYSTEM_PROMPT,
} from "./ollama-provider";
import { createCorrectionRequest, adjustCorrectionMode } from "./correction";
import type { TranscriptDocument, TranscriptSegment } from "./transcript";

function createDummySegment(id: string, text: string, overrides: Partial<TranscriptSegment> = {}): TranscriptSegment {
  return {
    id,
    start: 0.0,
    end: 5.0,
    speaker: "SPEAKER_00",
    originalSpeaker: "SPEAKER_00",
    text,
    originalText: text,
    sourceEngine: "test-engine",
    sourceSegmentId: id,
    sourceRunId: "run-1",
    status: "raw",
    ...overrides,
  };
}

function createDummyDoc(segments: TranscriptSegment[]): TranscriptDocument {
  return {
    schemaVersion: 1,
    mediaPath: "/test/audio.mp3",
    mediaFileName: "audio.mp3",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    language: "ja",
    sourceEngine: "test-engine",
    sourceRunId: "run-1",
    segments,
  };
}

describe("OllamaCorrectionProvider", () => {
  describe("buildSystemPrompt & Mode Directives", () => {
    it("minimal: 最小修正ディレクティブを含み、積極修正ディレクティブを含まない", () => {
      const prompt = buildSystemPrompt("minimal");
      expect(prompt).toContain("【補正モード: 最小修正 (minimal)】");
      expect(prompt).toContain("ASRとしての明白な誤認識・固有名詞・専門用語・辞書合致語句のみを最小限修正");
      expect(prompt).not.toContain("【補正モード: 積極修正 (aggressive)】");
    });

    it("standard: 標準補正ディレクティブを含む", () => {
      const prompt = buildSystemPrompt("standard");
      expect(prompt).toContain("【補正モード: 標準 (standard)】");
      expect(prompt).toContain("前後文脈から確実性の高いASR誤認識を訂正");
      expect(prompt).not.toContain("【補正モード: 最小修正 (minimal)】");
    });

    it("aggressive: 積極修正ディレクティブを含む", () => {
      const prompt = buildSystemPrompt("aggressive");
      expect(prompt).toContain("【補正モード: 積極修正 (aggressive)】");
      expect(prompt).toContain("助詞の脱落や言い直し・重複を整理");
      expect(prompt).not.toContain("【補正モード: 最小修正 (minimal)】");
    });

    it("conservative / moderate を含む5段階すべての補正モードで固有ディレクティブが構築される", () => {
      const conservativePrompt = buildSystemPrompt("conservative");
      expect(conservativePrompt).toContain("【補正モード: 控えめ (conservative)】");
      expect(conservativePrompt).not.toContain("【補正モード: 最小修正 (minimal)】");

      const moderatePrompt = buildSystemPrompt("moderate");
      expect(moderatePrompt).toContain("【補正モード: やや積極 (moderate)】");
      expect(moderatePrompt).not.toContain("【補正モード: 積極修正 (aggressive)】");
    });

    it("Global Safety Rules & Authority Hierarchy: 全てのモードで厳格に維持される", () => {
      for (const mode of ["minimal", "conservative", "standard", "moderate", "aggressive"] as const) {
        const prompt = buildSystemPrompt(mode);
        expect(prompt).toContain("【Global Safety Rules（全モード共通・厳格遵守）】");
        expect(prompt).toContain("発話に存在しない新事実・情報・推測を追加しないでください");
        expect(prompt).toContain("要約・省略の禁止");
        expect(prompt).toContain("セグメント構造の維持");
        expect(prompt).toContain("話し言葉のニュアンス維持");
        expect(prompt).toContain("背景情報（background.txt / 話者メモ）に記載されているだけの事実を発話へ勝手に追加しないでください");
        expect(prompt).toContain("【コンテキストの権威性 (Authority Hierarchy)】");
        expect(prompt).toContain("1. 対象セグメントの原文: 発話内容そのもの（最優先の正本）");
        expect(prompt).toContain("2. 用語辞書 (dictionary): 正式表記を判断する強い補助根拠");
        expect(prompt).toContain("3. 背景情報 (background): 候補選択・専門領域理解のための弱い文脈情報");
        expect(prompt).toContain("4. 参照コンテキスト (context): 前後文脈理解のみ（補正対象外）");
      }
    });
  });

  it("buildChunkUserPrompt: 辞書、背景情報、前後コンテキスト、対象セグメントを明示的権威性とともにフォーマットする", () => {
    const target = [createDummySegment("seg-1", "ターゲット本文")];
    const before = [createDummySegment("seg-0", "前文脈")];
    const after = [createDummySegment("seg-2", "後文脈")];
    const dict = [{ id: "d1", canonical: "アスピリン", variants: ["あすぴりん"], note: "解熱鎮痛剤" }];
    const ctx = {
      backgroundText: "医療系学会議事録",
      speakerNotes: { SPEAKER_00: "医師" },
    };

    const prompt = buildChunkUserPrompt(target, before, after, dict, ctx);
    expect(prompt).toContain("【用語辞書（正式表記の強い補助根拠・背景情報より優先）】");
    expect(prompt).toContain("アスピリン (誤読/表記ゆれ: あすぴりん) [注記: 解熱鎮痛剤]");
    expect(prompt).toContain("【背景情報（文脈理解のみ・発話外の事実追加禁止）】");
    expect(prompt).toContain("医療系学会議事録");
    expect(prompt).toContain("【話者情報】");
    expect(prompt).toContain("- SPEAKER_00: 医師");
    expect(prompt).toContain("【参照コンテキスト（前・補正対象外）】");
    expect(prompt).toContain("(ID: seg-0)");
    expect(prompt).toContain("【対象セグメント（補正対象）】");
    expect(prompt).toContain("(ID: seg-1)");
    expect(prompt).toContain("【参照コンテキスト（後・補正対象外）】");
    expect(prompt).toContain("(ID: seg-2)");
  });

  it("Ollama /api/chat リクエストに stream: false, format schema, options temperature: 0 が指定される", async () => {
    let capturedArgs: any = null;
    const mockInvoke = async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "call_ollama_chat") {
        capturedArgs = args;
        return {
          message: {
            role: "assistant",
            content: JSON.stringify({
              proposals: [
                {
                  segmentId: "seg-1",
                  originalText: "誤認識テキスト",
                  correctedText: "正常テキスト",
                  evidence: [{ type: "context", description: "文脈" }],
                  explanation: "誤りの修正",
                },
              ],
            }),
          },
        };
      }
      throw new Error(`Unexpected command: ${cmd}`);
    };

    const provider = new OllamaCorrectionProvider({
      invokeTauri: mockInvoke as any,
      model: "test-model:latest",
    });

    const doc = createDummyDoc([createDummySegment("seg-1", "誤認識テキスト")]);
    const request = createCorrectionRequest(doc);

    const proposals = await provider.correct(request);
    expect(capturedArgs).not.toBeNull();
    expect(capturedArgs.input).toBeDefined();
    // フラット構造のまま渡されていないことを保証
    expect(capturedArgs.model).toBeUndefined();
    expect(capturedArgs.input.baseUrl).toBe("http://localhost:11434");
    expect(capturedArgs.input.model).toBe("test-model:latest");
    expect(capturedArgs.input.format).toEqual(OLLAMA_PROPOSAL_SCHEMA);
    expect(capturedArgs.input.options).toEqual({ temperature: 0, num_ctx: 8192, num_predict: 4096 });
    expect(capturedArgs.input.think).toBe(false);
    expect(capturedArgs.input.messages[0].role).toBe("system");
    expect(capturedArgs.input.messages[0].content).toBe(OLLAMA_CORRECTION_SYSTEM_PROMPT);
    expect(capturedArgs.input.timeoutSecs).toBe(120);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].segmentId).toBe("seg-1");
    expect(proposals[0].correctedText).toBe("正常テキスト");
    expect(proposals[0].id).toBeDefined();
  });

  it("numPredict および think のカスタム設定が payload に反映される", async () => {
    let capturedArgs: any = null;
    const mockInvoke = async (_cmd: string, args?: Record<string, unknown>) => {
      capturedArgs = args;
      return {
        done_reason: "stop",
        eval_count: 50,
        prompt_eval_count: 300,
        message: {
          role: "assistant",
          content: JSON.stringify({ proposals: [] }),
        },
      };
    };

    const provider = new OllamaCorrectionProvider({
      invokeTauri: mockInvoke as any,
      numCtx: 16384,
      numPredict: 512,
      think: false,
    });

    const doc = createDummyDoc([createDummySegment("seg-1", "本文")]);
    await provider.correct(createCorrectionRequest(doc));

    expect(capturedArgs.input.think).toBe(false);
    expect(capturedArgs.input.options.num_ctx).toBe(16384);
    expect(capturedArgs.input.options.num_predict).toBe(512);
  });

  it("done_reason: length による出力上限到達時は明確な切断診断エラーをスローする", async () => {
    const provider = new OllamaCorrectionProvider({
      invokeTauri: async () => ({
        done_reason: "length",
        eval_count: 4096,
        prompt_eval_count: 392,
        message: {
          role: "assistant",
          content: '{"proposals": [{"segmentId": "seg-1", "correctedText": "途中で切れた',
        },
      }) as any,
    });
    const doc = createDummyDoc([createDummySegment("seg-1", "本文")]);
    await expect(provider.correct(createCorrectionRequest(doc))).rejects.toThrow(
      "モデル出力が上限に達して途中で切断されました (done_reason: length, eval_count: 4096)"
    );
  });

  it("Unexpected end of JSON input (done_reason !== length) 時は不完全JSON/途中切断可能性の診断エラーをスローする", async () => {
    const provider = new OllamaCorrectionProvider({
      invokeTauri: async () => ({
        done_reason: "stop",
        eval_count: 2000,
        prompt_eval_count: 392,
        message: {
          role: "assistant",
          content: '{"proposals": [{"segmentId": "seg-1"',
        },
      }) as any,
    });
    const doc = createDummyDoc([createDummySegment("seg-1", "本文")]);
    await expect(provider.correct(createCorrectionRequest(doc))).rejects.toThrow(
      "JSONが不完全です。出力が途中で切断された可能性があります (done_reason: stop, eval_count: 2000)"
    );
  });

  it("Ollamaレスポンスの message.content 抽出失敗や壊れたJSONで適切に例外をスローする", async () => {
    // message がない場合
    const provider1 = new OllamaCorrectionProvider({
      invokeTauri: async () => ({ invalid: true }) as any,
    });
    const doc = createDummyDoc([createDummySegment("seg-1", "本文")]);
    await expect(provider1.correct(createCorrectionRequest(doc))).rejects.toThrow("Ollamaレスポンス");

    // message.content が壊れたJSON文字列（末尾切断以外の構文エラー）の場合
    const provider2 = new OllamaCorrectionProvider({
      invokeTauri: async () => ({
        done_reason: "stop",
        message: { role: "assistant", content: "{ not a valid json }" },
      }) as any,
    });
    await expect(provider2.correct(createCorrectionRequest(doc))).rejects.toThrow("構文解析に失敗しました");
  });

  it("isCancelled が true になった場合、後続チャンクの送信を直ちに中止する", async () => {
    const segments: TranscriptSegment[] = [];
    for (let i = 0; i < 35; i++) {
      segments.push(createDummySegment(`seg-${i}`, `セグメントテキスト ${i}`));
    }
    const doc = createDummyDoc(segments);
    const request = createCorrectionRequest(doc);

    let chunkSendCount = 0;
    let cancelled = false;

    const mockInvoke = async (cmd: string) => {
      if (cmd === "call_ollama_chat") {
        chunkSendCount++;
        // 1チャンク目処理後にキャンセル状態へ変更
        cancelled = true;
        return {
          message: {
            role: "assistant",
            content: JSON.stringify({
              proposals: [
                {
                  segmentId: "seg-0",
                  originalText: "セグメントテキスト 0",
                  correctedText: "修正テキスト 0",
                  evidence: [{ type: "context" }],
                  explanation: "説明",
                },
              ],
            }),
          },
        };
      }
      throw new Error(`Unexpected command: ${cmd}`);
    };

    const provider = new OllamaCorrectionProvider({
      invokeTauri: mockInvoke as any,
      isCancelled: () => cancelled,
    });

    await provider.correct(request);
    // 35セグメント（3チャンク予定）だが、1チャンク目完了で即停止し2チャンク目以降は送信されない
    expect(chunkSendCount).toBe(1);
  });

  it("チャンク境界テスト (15セグメント=1チャンク, 30セグメント=2チャンク, 31セグメント=3チャンク)", async () => {
    const runForCount = async (count: number) => {
      const segs = Array.from({ length: count }, (_, i) => createDummySegment(`seg-${i}`, `テキスト ${i}`));
      let chunks = 0;
      const mock = async () => {
        chunks++;
        return {
          message: { role: "assistant", content: JSON.stringify({ proposals: [] }) },
        };
      };
      const p = new OllamaCorrectionProvider({ invokeTauri: mock as any });
      await p.correct(createCorrectionRequest(createDummyDoc(segs)));
      return chunks;
    };

    expect(await runForCount(15)).toBe(1);
    expect(await runForCount(30)).toBe(2);
    expect(await runForCount(31)).toBe(3);
  });

  it("空ドキュメントの場合は空配列を返しTauri呼び出しを行わない", async () => {
    const mockInvoke = vi.fn();
    const provider = new OllamaCorrectionProvider({
      invokeTauri: mockInvoke as any,
    });
    const doc = createDummyDoc([]);
    const res = await provider.correct(createCorrectionRequest(doc));
    expect(res).toEqual([]);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("Correction Mode (minimal / aggressive) がリクエストからスナップショットされ、対応する System Prompt が送信される", async () => {
    let capturedSystemPrompt: string | null = null;
    const mockInvoke = async (_cmd: string, args?: any) => {
      capturedSystemPrompt = args?.input?.messages?.[0]?.content ?? null;
      return {
        message: {
          role: "assistant",
          content: JSON.stringify({ proposals: [] }),
        },
      };
    };

    const provider = new OllamaCorrectionProvider({ invokeTauri: mockInvoke as any });
    const doc = createDummyDoc([createDummySegment("seg-1", "テスト")]);

    // minimal
    const reqMinimal = createCorrectionRequest(doc, undefined, undefined, "minimal");
    await provider.correct(reqMinimal);
    expect(capturedSystemPrompt).toContain("【補正モード: 最小修正 (minimal)】");
    expect(capturedSystemPrompt).not.toContain("【補正モード: 積極修正 (aggressive)】");

    // aggressive
    const reqAggressive = createCorrectionRequest(doc, undefined, undefined, "aggressive");
    await provider.correct(reqAggressive);
    expect(capturedSystemPrompt).toContain("【補正モード: 積極修正 (aggressive)】");
    expect(capturedSystemPrompt).not.toContain("【補正モード: 最小修正 (minimal)】");
  });

  it("Test B, C, D, E, F: 31セグメント（3チャンク）の進捗通知シーケンス・対象範囲・保守的パーセンテージ検証", async () => {
    const segs = Array.from({ length: 31 }, (_, i) => createDummySegment(`seg-${i + 1}`, `テキスト ${i + 1}`));
    const doc = createDummyDoc(segs);

    const mock = async () => ({
      message: { role: "assistant", content: JSON.stringify({ proposals: [] }) },
    });

    const provider = new OllamaCorrectionProvider({ invokeTauri: mock as any });
    const progressList: any[] = [];

    await provider.correct(createCorrectionRequest(doc), (p) => progressList.push(p));

    // 各チャンクごとに送信前(1) + 完了後(1) = 2回、計 3 chunks * 2 = 6回
    expect(progressList).toHaveLength(6);

    // Chunk 1 前: Batch 1/3, Segments 1-15, completed=0/31 -> 0%
    expect(progressList[0]).toMatchObject({
      phase: "running",
      currentChunk: 1,
      completedChunks: 0,
      totalChunks: 3,
      completedSegments: 0,
      totalSegments: 31,
      segmentStart: 1,
      segmentEnd: 15,
      percentage: 0,
    });

    // Chunk 1 後: Batch 1/3, completed=15/31 -> 48%
    expect(progressList[1]).toMatchObject({
      phase: "running",
      currentChunk: 1,
      completedChunks: 1,
      totalChunks: 3,
      completedSegments: 15,
      totalSegments: 31,
      segmentStart: 1,
      segmentEnd: 15,
      percentage: 48, // Math.floor(15/31*100) = 48
    });

    // Chunk 2 前: Batch 2/3, Segments 16-30, completed=15/31 -> 48%
    expect(progressList[2]).toMatchObject({
      phase: "running",
      currentChunk: 2,
      completedChunks: 1,
      totalChunks: 3,
      completedSegments: 15,
      totalSegments: 31,
      segmentStart: 16,
      segmentEnd: 30,
      percentage: 48,
    });

    // Chunk 2 後: Batch 2/3, completed=30/31 -> 96%
    expect(progressList[3]).toMatchObject({
      phase: "running",
      currentChunk: 2,
      completedChunks: 2,
      totalChunks: 3,
      completedSegments: 30,
      totalSegments: 31,
      segmentStart: 16,
      segmentEnd: 30,
      percentage: 96,
    });

    // Chunk 3 前: Batch 3/3, Segments 31-31, completed=30/31 -> 96%
    expect(progressList[4]).toMatchObject({
      phase: "running",
      currentChunk: 3,
      completedChunks: 2,
      totalChunks: 3,
      completedSegments: 30,
      totalSegments: 31,
      segmentStart: 31,
      segmentEnd: 31,
      percentage: 96,
    });

    // Chunk 3 後: Batch 3/3, completed=31/31 -> 100% (最終完了時のみ100%)
    expect(progressList[5]).toMatchObject({
      phase: "running",
      currentChunk: 3,
      completedChunks: 3,
      totalChunks: 3,
      completedSegments: 31,
      totalSegments: 31,
      segmentStart: 31,
      segmentEnd: 31,
      percentage: 100,
    });
  });

  it("providerId が cli:antigravity や api:openai の場合は call_correction_llm を呼び出し既存バリデーションを通す", async () => {
    for (const providerId of ["cli:antigravity", "api:openai"]) {
      const mockInvoke = vi.fn().mockResolvedValue({
        content: JSON.stringify({
          proposals: [
            {
              segmentId: "s1",
              originalText: "きょうはいい天気",
              correctedText: "今日はいい天気",
              evidence: [{ type: "context", description: "漢字変換" }],
              explanation: "漢字表記",
            },
          ],
        }),
      });

      const provider = new OllamaCorrectionProvider({
        providerId,
        baseUrl: "",
        model: "test-model",
        reasoningEffort: "medium",
        thinkingMode: "non_thinking",
        invokeTauri: mockInvoke,
      });

      const proposals = await provider.correct({
        document: createDummyDoc([createDummySegment("s1", "きょうはいい天気")]),
        mode: "standard",
      });

      expect(mockInvoke).toHaveBeenCalledWith("call_correction_llm", {
        input: expect.objectContaining({
          providerId,
          model: "test-model",
          reasoningEffort: "medium",
          thinkingMode: "non_thinking",
        }),
      });
      expect(proposals).toHaveLength(1);
      expect(proposals[0].correctedText).toBe("今日はいい天気");
    }
  });

  it("adjustCorrectionMode が全5段階を stronger / gentler の2方向へ1段階ずつ調整・クランプする", () => {
    expect(adjustCorrectionMode("minimal", "gentler")).toBe("minimal");
    expect(adjustCorrectionMode("minimal", "stronger")).toBe("conservative");
    expect(adjustCorrectionMode("conservative", "gentler")).toBe("minimal");
    expect(adjustCorrectionMode("conservative", "stronger")).toBe("standard");
    expect(adjustCorrectionMode("standard", "gentler")).toBe("conservative");
    expect(adjustCorrectionMode("standard", "stronger")).toBe("moderate");
    expect(adjustCorrectionMode("moderate", "gentler")).toBe("standard");
    expect(adjustCorrectionMode("moderate", "stronger")).toBe("aggressive");
    expect(adjustCorrectionMode("aggressive", "gentler")).toBe("moderate");
    expect(adjustCorrectionMode("aggressive", "stronger")).toBe("aggressive");
  });

  it("targetSegmentIds 指定時は重複排除・実在検証し、前後各5件の文脈付きで1リクエストのみ送信し対象外提案を拒否する", async () => {
    const segs = Array.from({ length: 14 }, (_, i) =>
      createDummySegment(`s${i + 1}`, `発話${i + 1}`),
    );
    const doc = createDummyDoc(segs);

    for (const direction of ["stronger", "gentler"] as const) {
      const mockInvoke = vi.fn().mockResolvedValue({
        message: {
          content: JSON.stringify({
            proposals: [
              {
                segmentId: "s7",
                originalText: "発話7",
                correctedText: direction === "stronger" ? "発話7（強め）" : "発話7（控えめ）",
                evidence: [{ type: "context" }],
                explanation: "テスト",
              },
              {
                segmentId: "s5",
                originalText: "発話5",
                correctedText: "対象外コンテキスト汚染",
                evidence: [{ type: "context" }],
                explanation: "不正",
              },
            ],
          }),
        },
      });

      const provider = new OllamaCorrectionProvider({
        baseUrl: "http://localhost:11434",
        model: "test-model",
        invokeTauri: mockInvoke,
      });

      const proposals = await provider.correct({
        document: doc,
        mode: "moderate",
        targetSegmentIds: ["s7", "s7"],
        adjustmentDirection: direction,
      });

      expect(mockInvoke).toHaveBeenCalledTimes(1);
      const sentMessages = mockInvoke.mock.calls[0][1].input.messages as Array<{
        role: string;
        content: string;
      }>;
      const sysPrompt = sentMessages.find((m) => m.role === "system")!.content;
      const userPrompt = sentMessages.find((m) => m.role === "user")!.content;

      expect(sysPrompt).toContain(direction === "stronger" ? "強め補正" : "控えめ補正");
      expect(sysPrompt).toContain("同じ会話の連続した前後最大5件の発話");
      // 前5件 (s2..s6) と 後5件 (s8..s12) が参照コンテキストに含まれ、s1/s13 は含まれない
      expect(userPrompt).toContain("(ID: s2)");
      expect(userPrompt).toContain("(ID: s6)");
      expect(userPrompt).toContain("(ID: s8)");
      expect(userPrompt).toContain("(ID: s12)");
      expect(userPrompt).not.toContain("(ID: s1)");
      expect(userPrompt).not.toContain("(ID: s13)");

      expect(proposals).toHaveLength(1);
      expect(proposals[0].segmentId).toBe("s7");
    }
  });

  it("存在しない targetSegmentIds 指定時は LLM を呼び出さず空配列を返す", async () => {
    const doc = createDummyDoc([createDummySegment("s1", "発話1")]);
    const mockInvoke = vi.fn();
    const provider = new OllamaCorrectionProvider({ invokeTauri: mockInvoke });

    const res = await provider.correct({
      document: doc,
      targetSegmentIds: ["non-existent-id"],
      adjustmentDirection: "stronger",
    });

    expect(res).toEqual([]);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("buildChunkUserPrompt に originalText と compareHints（2エンジン候補）を併記する", () => {
    const seg1 = createDummySegment("seg-22", "あってもあれか");
    const seg2 = {
      ...createDummySegment("seg-23", "また会う。"),
      originalText: "またおう",
    };
    const seg3 = createDummySegment("seg-24", "あれだよね？");

    const prompt = buildChunkUserPrompt(
      [seg2],
      [seg1],
      [seg3],
      undefined,
      undefined,
      {
        "seg-23": {
          engine1Label: "Kotoba Whisper v2.0",
          engine1Text: "またおう",
          engine2Label: "ReazonSpeech v2.0",
          engine2Text: "まだ。",
        },
      },
    );

    expect(prompt).toContain("(ID: seg-23) [SPEAKER_00] また会う。 (原文: またおう | 比較: Kotoba Whisper v2.0: またおう / ReazonSpeech v2.0: まだ。)");
  });

  it("buildSystemPrompt と buildChunkUserPrompt が用語辞書優先ルールと四つ仮名展開を含む", async () => {
    const { buildSystemPrompt } = await import("./ollama-provider");
    const sys = buildSystemPrompt("minimal");
    expect(sys).toContain("【用語辞書の優先適用ルール】");
    expect(sys).toContain("づ/ず・ぢ/じ");

    const userPrompt = buildChunkUserPrompt(
      [createDummySegment("seg-1", "打たずに住んでいます")],
      [],
      [],
      [{ id: "d1", canonical: "宇多津", variants: ["うたづ"] }],
    );
    expect(userPrompt).toContain("正式表記: 宇多津 (誤読/表記ゆれ: うたづ, うたず)");
  });

  it("複合固有名詞最長一致・不要助詞吸収・既存正表記保護ルールを含み、前後文脈も使って関連辞書を絞り込む", async () => {
    const { buildSystemPrompt } = await import("./ollama-provider");
    const sys = buildSystemPrompt("standard");
    expect(sys).toContain("複合固有名詞（最長一致）と誤挿入助詞の吸収");
    expect(sys).toContain("既存正表記の保護と厳密転写");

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

    const userPrompt = buildChunkUserPrompt(
      [createDummySegment("seg-2", "待ち合わせの予定です")],
      [createDummySegment("seg-1", "休日にはイオンタウンを打たずで")],
      [createDummySegment("seg-3", "坂出の方へ行きます")],
      largeDict,
    );
    expect(userPrompt).toContain("正式表記: イオンタウン宇多津");
    expect(userPrompt).not.toContain("無関係項目119");
  });

  it("OLLAMA_PROPOSAL_SCHEMA から originalText が除外され、数値表記維持ルールと書き写しズレ耐性・診断ログ出力が機能する", async () => {
    const { buildSystemPrompt } = await import("./ollama-provider");
    const { clearAppLog, getAppLogText } = await import("./app-log");

    expect((OLLAMA_PROPOSAL_SCHEMA.properties.proposals.items.properties as Record<string, unknown>).originalText).toBeUndefined();
    expect(OLLAMA_PROPOSAL_SCHEMA.properties.proposals.items.required).not.toContain("originalText");

    const sys = buildSystemPrompt("standard");
    expect(sys).toContain("数値表記の維持");

    clearAppLog();
    const seg1 = createDummySegment("seg-1", "打たずに住んでいます");
    const seg2 = createDummySegment("seg-2", "四国八十八か所の78番札所です");
    const segCtx = createDummySegment("seg-ctx", "参照コンテキストです");

    const mockInvoke = vi.fn().mockResolvedValue({
      done_reason: "stop",
      prompt_eval_count: 400,
      eval_count: 150,
      message: {
        role: "assistant",
        content: JSON.stringify({
          proposals: [
            // 1. originalText 省略 -> 正規 seg1.text で補完されて採用
            {
              segmentId: "seg-1",
              correctedText: "宇多津に住んでいます",
              evidence: [{ type: "dictionary" }],
              explanation: "辞書一致",
            },
            // 2. originalText 1文字書き写しズレ + 漢数字->算用数字変換(NUMERIC_CHANGE) -> 破棄ログ確認
            {
              segmentId: "seg-2",
              originalText: "四国八十八か所の78番札所でず",
              correctedText: "四国88箇所の78番札所です",
              evidence: [{ type: "dictionary" }],
              explanation: "漢数字変換",
            },
            // 3. 対象外セグメント -> TARGET_SEGMENT_MISMATCH として破棄ログ確認
            {
              segmentId: "seg-ctx",
              originalText: "参照コンテキストです",
              correctedText: "改変コンテキスト",
              evidence: [{ type: "context" }],
              explanation: "対象外",
            },
          ],
        }),
      },
    });

    const provider = new OllamaCorrectionProvider({ invokeTauri: mockInvoke as any });
    const proposals = await provider.correct({
      document: createDummyDoc([seg1, seg2, segCtx]),
      targetSegmentIds: ["seg-1", "seg-2"],
    });

    expect(proposals).toHaveLength(1);
    expect(proposals[0].segmentId).toBe("seg-1");
    expect(proposals[0].originalText).toBe("打たずに住んでいます");
    expect(proposals[0].correctedText).toBe("宇多津に住んでいます");

    // originalText に1文字ズレがあっても correctedText が有効なら採用されることも確認
    const mockInvokeTypoOk = vi.fn().mockResolvedValue({
      done_reason: "stop",
      message: {
        role: "assistant",
        content: JSON.stringify({
          proposals: [
            {
              segmentId: "seg-1",
              originalText: "打たずに住んでいまし", // 1文字ズレ
              correctedText: "宇多津に住んでいます",
              evidence: [{ type: "dictionary" }],
              explanation: "辞書一致",
            },
          ],
        }),
      },
    });
    const provider2 = new OllamaCorrectionProvider({ invokeTauri: mockInvokeTypoOk as any });
    const proposals2 = await provider2.correct(createCorrectionRequest(createDummyDoc([seg1])));
    expect(proposals2).toHaveLength(1);
    expect(proposals2[0].originalText).toBe("打たずに住んでいます");

    const logText = getAppLogText();
    expect(logText).toContain("[INFO] [LLM補正] チャンク応答を受信");
    expect(logText).toContain("[WARN] [LLM補正] 提案候補を破棄しました");
    expect(logText).toContain("NUMERIC_CHANGE");
    expect(logText).toContain("TARGET_SEGMENT_MISMATCH");
  });

  it("llm-jp-4.2-8b-thinking では think を未送信にし、chunkSize=5・numPredict=4096・timeoutSecs=1800 を既定適用する", async () => {
    const segs = Array.from({ length: 6 }, (_, i) => createDummySegment(`s${i + 1}`, `発話${i + 1}`));
    const mockInvoke = vi.fn().mockResolvedValue({
      message: { content: JSON.stringify({ proposals: [] }) },
    });
    const provider = new OllamaCorrectionProvider({
      providerId: "ollama",
      baseUrl: "http://localhost:11434",
      model: "hf.co/llm-jp/llm-jp-4.2-8b-thinking-GGUF:Q4_K_M",
      invokeTauri: mockInvoke as any,
    });
    await provider.correct(createCorrectionRequest(createDummyDoc(segs)));
    expect(mockInvoke).toHaveBeenCalledTimes(2);
    const firstInput = mockInvoke.mock.calls[0][1].input;
    expect("think" in firstInput).toBe(false);
    expect(firstInput.options.num_predict).toBe(4096);
    expect(firstInput.timeoutSecs).toBe(1800);
  });
});
