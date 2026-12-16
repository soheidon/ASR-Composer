// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  setEditorDocument,
  setEditorDocumentWithProposals,
  getEditorDocument,
  getEditorCompareContext,
  getSavedBaselineDoc,
  getEditorFilePath,
  isEditorDirty,
  discardEditorChanges,
  renderEditorPage,
  formatTimestamp,
  confirmDiscardChanges,
  handleOpenFile,
  setEditorInvoke,
  getActiveProposals,
  clearActiveProposalsForTest,
  setActiveProposalsForTest,
  bindEditorEvents,
  getEditorDocumentSessionId,
  setCorrectionProviderForTest,
  setContextCheckRunnerForTest,
  runLlmCorrection,
  cancelActiveCorrectionRunAndResetUi,
  renderEditor,
} from "./editor";
import { deriveSegmentStatus, type TranscriptDocument } from "./transcript";
import type { CorrectionProposal } from "./correction";
import * as statusModule from "./status";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

import { open as mockOpenDialog } from "@tauri-apps/plugin-dialog";

function createSampleDocument(segmentCount = 3): TranscriptDocument {
  return {
    schemaVersion: 1,
    mediaPath: "C:\\audio\\sample.wav",
    mediaFileName: "sample.wav",
    createdAt: "2026-09-26T20:00:00Z",
    updatedAt: "2026-09-26T20:00:00Z",
    language: "ja",
    sourceEngine: "reazonspeech",
    sourceRunId: "job-001",
    segments: Array.from({ length: segmentCount }, (_, i) => ({
      id: `seg-${(i + 1).toString().padStart(6, "0")}`,
      start: i * 5.0,
      end: (i + 1) * 5.0,
      speaker: `SPEAKER_${(i % 2).toString().padStart(2, "0")}`,
      originalSpeaker: `SPEAKER_${(i % 2).toString().padStart(2, "0")}`,
      text: `これはセグメント ${i + 1} のテキストです。`,
      originalText: `これはセグメント ${i + 1} のテキストです。`,
      sourceEngine: "reazonspeech",
      sourceSegmentId: (i + 1).toString(),
      sourceRunId: "job-001",
      status: "raw",
    })),
  };
}

describe("Canonical Editor", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setEditorDocument(null);
    setEditorInvoke(null);
  });

  it("formats timestamps properly", () => {
    expect(formatTimestamp(0)).toBe("00:00:00.000");
    expect(formatTimestamp(65.123)).toBe("00:01:05.123");
    expect(formatTimestamp(3661.5)).toBe("01:01:01.500");
  });

  it("renders empty state when no document is loaded", () => {
    setEditorDocument(null);
    const html = renderEditorPage();
    expect(html).toContain("正本データがありません");
    expect(html).toContain("btnEditorOpenFile");
  });

  it("Case A: ASR完了直後 (filePath === null) -> status: raw, dirty: true (未保存)", () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, null);

    const active = getEditorDocument()!;
    expect(active.segments[0].status).toBe("raw");
    expect(getEditorFilePath()).toBeNull();
    expect(isEditorDirty()).toBe(true);

    const html = renderEditorPage();
    expect(html).toContain("未保存");
    expect(html).toContain("segment-status-raw");
  });

  it("Case B: 初回保存後 (filePath 設定) -> status: raw, dirty: false (保存済み)", () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const active = getEditorDocument()!;
    expect(active.segments[0].status).toBe("raw");
    expect(getEditorFilePath()).toBe("C:\\test.asrc.json");
    expect(isEditorDirty()).toBe(false);

    const html = renderEditorPage();
    expect(html).toContain("保存済み");
  });

  it("Case C: 本文変更 -> status: edited, dirty: true (未保存)", () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\test.asrc.json");
    expect(isEditorDirty()).toBe(false);

    const active = getEditorDocument()!;
    active.segments[0].text = "編集された本文";
    active.segments[0].status = deriveSegmentStatus(active.segments[0]);

    expect(active.segments[0].status).toBe("edited");
    expect(isEditorDirty()).toBe(true);
  });

  it("Case D: 変更した本文をASR原文へ戻すが、ディスクの保存内容と異なる場合 -> status: raw, dirty: true", () => {
    const savedDoc = createSampleDocument(1);
    savedDoc.segments[0].text = "保存済みの修正本文";
    savedDoc.segments[0].status = "edited";

    setEditorDocument(savedDoc, "C:\\test.asrc.json");
    expect(isEditorDirty()).toBe(false);

    const active = getEditorDocument()!;
    active.segments[0].text = active.segments[0].originalText;
    active.segments[0].status = deriveSegmentStatus(active.segments[0]);

    expect(active.segments[0].status).toBe("raw");
    expect(isEditorDirty()).toBe(true);
  });

  it("Case E: その状態を保存 -> status: raw, dirty: false", () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const active = getEditorDocument()!;
    expect(active.segments[0].status).toBe("raw");
    expect(isEditorDirty()).toBe(false);
  });

  it("Case F: .asrc.json から既に edited 状態の Document を読み込む -> status: edited, dirty: false", () => {
    const loadedDoc = createSampleDocument(1);
    loadedDoc.segments[0].text = "既に校正済みの正本文";
    loadedDoc.segments[0].status = "edited";

    setEditorDocument(loadedDoc, "C:\\saved.asrc.json");

    const active = getEditorDocument()!;
    expect(active.segments[0].status).toBe("edited");
    expect(isEditorDirty()).toBe(false);

    const html = renderEditorPage();
    expect(html).toContain("保存済み");
    expect(html).toContain("segment-status-edited");
  });

  it("evaluates performance with 1000 segments rendering", () => {
    const doc1000 = createSampleDocument(1000);
    const start = performance.now();
    setEditorDocument(doc1000, "C:\\test.asrc.json");
    const html = renderEditorPage();
    const duration = performance.now() - start;

    expect(html).toContain("seg-001000");
    expect(html).toContain("1000 セグメント");
    expect(duration).toBeLessThan(100);
  });

  // ---- Cases 1 to 4: Navigation & Guards ----

  it("Case 1: transcribe -> create new TranscriptDocument -> open editor without confirmation prompt", async () => {
    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm");
    const newDoc = createSampleDocument(1);

    // Initial state: editor is empty (not dirty)
    expect(isEditorDirty()).toBe(false);

    // Click "正本編集を開く": set new doc and enter editor
    setEditorDocument(newDoc, null);

    // confirmDiscardChanges was not called
    expect(confirmSpy).not.toHaveBeenCalled();

    // Editor state
    const active = getEditorDocument()!;
    expect(active.segments[0].status).toBe("raw");
    expect(getEditorFilePath()).toBeNull();
    expect(isEditorDirty()).toBe(true); // Unsaved
  });

  it("Case 2: editor with unsaved changes -> navigate away prompts confirm; cancel stays, approve discards", async () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\saved.asrc.json");

    const active = getEditorDocument()!;
    active.segments[0].text = "未保存の編集";
    expect(isEditorDirty()).toBe(true);

    // Cancel departure
    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(false);
    const approved1 = await confirmDiscardChanges();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(approved1).toBe(false);
    expect(isEditorDirty()).toBe(true); // still dirty

    // Approve departure
    confirmSpy.mockResolvedValue(true);
    const approved2 = await confirmDiscardChanges();
    expect(approved2).toBe(true);

    // When approved, discardEditorChanges resets dirty state
    discardEditorChanges();
    expect(isEditorDirty()).toBe(false);
    expect(getEditorDocument()!.segments[0].text).toBe("これはセグメント 1 のテキストです。");
  });

  it("Case 3: editor with unsaved changes -> open another file prompts confirm", async () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\saved.asrc.json");
    getEditorDocument()!.segments[0].text = "未保存";
    expect(isEditorDirty()).toBe(true);

    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(false);
    await handleOpenFile();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(mockOpenDialog).not.toHaveBeenCalled();
  });

  it("Case 4: editor with unsaved changes -> close window / Alt+F4 is guarded by isEditorDirty", () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, null);
    expect(isEditorDirty()).toBe(true);
  });

  // ---- Cases 5A, 5B, 5C: Discard & Lifecycle ----

  it("Case 5A: editor with unsaved changes -> navigate to transcribe -> approve discard clears dirty state", () => {
    // Unsaved fresh doc
    const newDoc = createSampleDocument(1);
    setEditorDocument(newDoc, null);
    expect(isEditorDirty()).toBe(true);

    discardEditorChanges();

    expect(getEditorDocument()).toBeNull();
    expect(getSavedBaselineDoc()).toBeNull();
    expect(getEditorFilePath()).toBeNull();
    expect(isEditorDirty()).toBe(false);
  });

  it("Case 5B: after Case 5A, new transcription completes -> click open editor opens without duplicate prompt", () => {
    // Start after discard (clean state)
    expect(isEditorDirty()).toBe(false);

    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm");
    const nextDoc = createSampleDocument(2);

    // openEditorBtn logic:
    if (isEditorDirty()) {
      // should not enter
      void confirmDiscardChanges();
    }
    setEditorDocument(nextDoc, null);

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(getEditorDocument()!.segments.length).toBe(2);
    expect(getEditorDocument()!.segments[0].status).toBe("raw");
    expect(isEditorDirty()).toBe(true); // new doc is unsaved
  });

  it("Case 5C: dirty editor document -> direct replace prompts confirm; cancel keeps old doc, approve replaces", async () => {
    const initialDoc = createSampleDocument(1);
    setEditorDocument(initialDoc, null);
    getEditorDocument()!.segments[0].text = "old dirty text";

    const newDoc = createSampleDocument(2);

    // User cancels
    const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(false);
    let approved = await confirmDiscardChanges();
    expect(approved).toBe(false);
    expect(getEditorDocument()!.segments[0].text).toBe("old dirty text");

    // User approves
    confirmSpy.mockResolvedValue(true);
    approved = await confirmDiscardChanges();
    expect(approved).toBe(true);
    setEditorDocument(newDoc, null);
    expect(getEditorDocument()!.segments.length).toBe(2);
    expect(getEditorDocument()!.segments[0].text).toBe("これはセグメント 1 のテキストです。");
  });

  // ---- Cases 6A, 6B, 6C: Transactional handleOpenFile ----

  it("Case 6A: dirty editor -> open -> approve discard -> cancel file dialog preserves existing doc and edits", async () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\existing.asrc.json");
    getEditorDocument()!.segments[0].text = "ユーザーの未保存編集";
    expect(isEditorDirty()).toBe(true);

    vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);
    (mockOpenDialog as any).mockResolvedValue(null); // user cancelled dialog

    await handleOpenFile();

    expect(getEditorDocument()!.segments[0].text).toBe("ユーザーの未保存編集");
    expect(getEditorFilePath()).toBe("C:\\existing.asrc.json");
    expect(isEditorDirty()).toBe(true);
  });

  it("Case 6B: dirty editor -> open -> approve discard -> corrupt file load error preserves existing doc and edits", async () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\existing.asrc.json");
    getEditorDocument()!.segments[0].text = "ユーザーの未保存編集";
    expect(isEditorDirty()).toBe(true);

    vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);
    const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue();
    (mockOpenDialog as any).mockResolvedValue("C:\\corrupt.asrc.json");

    setEditorInvoke(async <T>(cmd: string): Promise<T> => {
      if (cmd === "load_transcript_document") {
        throw new Error("Invalid schemaVersion: 99");
      }
      return null as T;
    });

    await handleOpenFile();

    expect(dialogSpy).toHaveBeenCalledWith(
      expect.objectContaining({ title: "読み込みエラー", type: "error" }),
    );
    expect(getEditorDocument()!.segments[0].text).toBe("ユーザーの未保存編集");
    expect(getEditorFilePath()).toBe("C:\\existing.asrc.json");
    expect(isEditorDirty()).toBe(true);
  });

  it("Case 6C: dirty editor -> open -> approve discard -> valid file loads and replaces document", async () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\existing.asrc.json");
    getEditorDocument()!.segments[0].text = "ユーザーの未保存編集";
    expect(isEditorDirty()).toBe(true);

    const loadedDoc = createSampleDocument(2);
    loadedDoc.mediaFileName = "loaded.wav";

    vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);
    (mockOpenDialog as any).mockResolvedValue("C:\\valid.asrc.json");

    setEditorInvoke(async <T>(cmd: string): Promise<T> => {
      if (cmd === "load_transcript_document") {
        return loadedDoc as T;
      }
      return null as T;
    });

    const navigateSpy = vi.fn().mockResolvedValue(undefined);
    await handleOpenFile(navigateSpy);

    expect(getEditorDocument()!.mediaFileName).toBe("loaded.wav");
    expect(getEditorFilePath()).toBe("C:\\valid.asrc.json");
    expect(isEditorDirty()).toBe(false);
    expect(navigateSpy).toHaveBeenCalledWith("editor");
  });

  it("Case 6D: Same-Page Open File DOM Re-rendering: 同一エディター画面内で開く成功後、ヘッダー・セグメント数・本文・dirty表示が新Documentへ即座に再描画される", async () => {
    // 1. Doc A を準備し DOM に描画
    const docA = createSampleDocument(2);
    docA.mediaFileName = "docA.wav";
    docA.segments[0].text = "Doc A セグメント 1 のテキスト";
    docA.segments[1].text = "Doc A セグメント 2 のテキスト";
    setEditorDocument(docA, "C:\\docA.asrc.json");

    // Doc A 用に補正提案を付与
    const propA: CorrectionProposal = {
      id: "prop-docA-1",
      segmentId: docA.segments[0].id,
      originalText: docA.segments[0].text,
      correctedText: "Doc A 補正後テキスト",
      evidence: [{ type: "context" }],
      explanation: "提案A",
    };
    setActiveProposalsForTest(new Map([[docA.segments[0].id, [propA]]]));

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    // 初期状態の確認
    expect(document.querySelector(".editor-filename")?.textContent).toBe("docA.wav");
    expect(document.querySelector(".editor-subtitle")?.textContent).toContain("2 セグメント");
    expect(document.querySelectorAll(".segment-card")).toHaveLength(2);
    expect(document.body.innerHTML).toContain("Doc A セグメント 1");
    expect(document.body.innerHTML).toContain("補正候補 (1件)");

    // 2. Doc B の準備
    const docB = createSampleDocument(3);
    docB.mediaFileName = "docB.wav";
    docB.segments[0].id = "seg-b-1";
    docB.segments[0].text = "Doc B セグメント 1";
    docB.segments[1].id = "seg-b-2";
    docB.segments[1].text = "Doc B セグメント 2";
    docB.segments[2].id = "seg-b-3";
    docB.segments[2].text = "Doc B セグメント 3";

    vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);
    (mockOpenDialog as any).mockResolvedValue("C:\\docB.asrc.json");

    setEditorInvoke(async <T>(cmd: string): Promise<T> => {
      if (cmd === "load_transcript_document") {
        return docB as T;
      }
      return null as T;
    });

    // 3. 開くを実行
    const openBtn = document.getElementById("btnEditorOpenFile") as HTMLButtonElement;
    openBtn.click();

    // 非同期処理の完了を待機
    await new Promise((r) => setTimeout(r, 0));

    // 4. 検証: DOM 全体が Doc B に再描画されていること
    expect(document.querySelector(".editor-filename")?.textContent).toBe("docB.wav");
    expect(document.querySelector(".editor-subtitle")?.textContent).toContain("3 セグメント");
    expect(document.querySelector(".editor-subtitle")?.textContent).toContain("C:\\docB.asrc.json");
    expect(document.querySelectorAll(".segment-card")).toHaveLength(3);

    const textareas = document.querySelectorAll<HTMLTextAreaElement>(".segment-text-input");
    expect(textareas[0].value).toBe("Doc B セグメント 1");
    expect(textareas[1].value).toBe("Doc B セグメント 2");
    expect(textareas[2].value).toBe("Doc B セグメント 3");

    // Doc A の内容が DOM に残っていないこと
    expect(document.body.innerHTML).not.toContain("docA.wav");
    expect(document.body.innerHTML).not.toContain("Doc A セグメント 1");
    expect(document.body.innerHTML).not.toContain("Doc A セグメント 2");
    expect(document.body.innerHTML).not.toContain("補正候補");

    // 内部状態の検証
    expect(getEditorDocument()!.mediaFileName).toBe("docB.wav");
    expect(getEditorFilePath()).toBe("C:\\docB.asrc.json");
    expect(isEditorDirty()).toBe(false);
    expect(getActiveProposals().size).toBe(0);

    // イベントが再バインドされていること（セグメント編集で dirty になる）
    textareas[0].value = "Doc B 編集済みテキスト";
    textareas[0].dispatchEvent(new Event("input", { bubbles: true }));
    expect(isEditorDirty()).toBe(true);
    expect(document.querySelector(".editor-status-badge")?.textContent).toContain("未保存");
  });

  it("Case 6E: Same-Page Open File during active LLM Correction: 補正実行中に別ファイルを開いた場合、旧RunがキャンセルされUIがアイドル化しDoc Bが描画される", async () => {
    const docA = createSampleDocument(2);
    docA.mediaFileName = "docA.wav";
    setEditorDocument(docA, "C:\\docA.asrc.json");

    let resolveProvider: (proposals: CorrectionProposal[]) => void = () => {};
    const deferredProvider = {
      correct: vi.fn().mockImplementation(() => {
        return new Promise<CorrectionProposal[]>((resolve) => {
          resolveProvider = resolve;
        });
      }),
    };
    setCorrectionProviderForTest(deferredProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const cardBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;

    // 1. Doc A 上で補正を開始
    const p1 = cardBtn.click();
    expect(cardBtn.disabled).toBe(true);
    expect(document.querySelector(".btn-segment-llm-cancel")).not.toBeNull();

    // 2. 補正実行中に Doc B を開く
    const docB = createSampleDocument(1);
    docB.mediaFileName = "docB.wav";
    docB.segments[0].text = "Doc B 単一セグメント";

    vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(true);
    (mockOpenDialog as any).mockResolvedValue("C:\\docB.asrc.json");

    setEditorInvoke(async <T>(cmd: string): Promise<T> => {
      if (cmd === "load_transcript_document") {
        return docB as T;
      }
      return null as T;
    });

    const openBtn = document.getElementById("btnEditorOpenFile") as HTMLButtonElement;
    openBtn.click();
    await new Promise((r) => setTimeout(r, 0));

    // 3. UI が Doc B に切り替わり、補正UIもアイドル化していること
    expect(document.querySelector(".editor-filename")?.textContent).toBe("docB.wav");
    const reloadedCardBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;
    expect(reloadedCardBtn.disabled).toBe(false);
    expect(document.querySelector(".btn-segment-llm-cancel")).toBeNull();

    // 4. 旧プロバイダーが後から解決しても Doc B は一切影響を受けない
    resolveProvider([
      {
        id: "prop-docA-late",
        segmentId: docA.segments[0].id,
        originalText: docA.segments[0].text,
        correctedText: "遅延提案",
        evidence: [{ type: "context" }],
        explanation: "late",
      },
    ]);
    await p1;

    expect(getActiveProposals().size).toBe(0);
    expect(document.body.innerHTML).not.toContain("遅延提案");
    expect(document.body.innerHTML).not.toContain("補正候補");

    setCorrectionProviderForTest(null);
  });

  it("renderEditor: 現在の currentDoc を用いて .editor-container を明示的に再描画しイベントを再バインドする", () => {
    const doc = createSampleDocument(1);
    doc.mediaFileName = "re-render-test.wav";
    setEditorDocument(doc, "C:\\re-render.asrc.json");

    document.body.innerHTML = `<div class="editor-container">旧コンテンツ</div>`;

    renderEditor();

    expect(document.querySelector(".editor-filename")?.textContent).toBe("re-render-test.wav");
    expect(document.querySelector(".segment-card")).not.toBeNull();
  });

  // ---- Cases 7A, 7B, 7C: Aliasing & Deep Cloning ----

  it("Case 7A: setEditorDocument(source, null) clones source independently (source not mutated)", () => {
    const source = createSampleDocument(1);
    const originalText = source.segments[0].text;

    setEditorDocument(source, null);

    const active = getEditorDocument()!;
    active.segments[0].text = "エディターで編集された本文";

    expect(active.segments[0].text).toBe("エディターで編集された本文");
    expect(source.segments[0].text).toBe(originalText);
    expect(active).not.toBe(source);
    expect(active.segments[0]).not.toBe(source.segments[0]);
  });

  it("Case 7B: setEditorDocument(savedDoc, path) clones savedBaselineDoc independently", () => {
    const savedDoc = createSampleDocument(1);
    const originalText = savedDoc.segments[0].text;

    setEditorDocument(savedDoc, "C:\\test.asrc.json");

    const active = getEditorDocument()!;
    const baseline = getSavedBaselineDoc()!;

    active.segments[0].text = "エディターで編集された本文";

    expect(active.segments[0].text).toBe("エディターで編集された本文");
    expect(baseline.segments[0].text).toBe(originalText);
    expect(active).not.toBe(savedDoc);
    expect(baseline).not.toBe(savedDoc);
    expect(active).not.toBe(baseline);
    expect(isEditorDirty()).toBe(true);
  });

  it("Case 7C: edit, discard, and reopen lastTranscriptionDocument opens clean ASR initial state", () => {
    const lastTranscription = createSampleDocument(1);
    const originalText = lastTranscription.segments[0].text;

    // 1st open
    setEditorDocument(lastTranscription, null);
    const active1 = getEditorDocument()!;
    active1.segments[0].text = "前回の未保存編集";
    expect(active1.segments[0].text).toBe("前回の未保存編集");

    // Discard
    discardEditorChanges();

    // 2nd open from same lastTranscriptionDocument object
    setEditorDocument(lastTranscription, null);
    const active2 = getEditorDocument()!;

    expect(active2.segments[0].text).toBe(originalText);
    expect(active2.segments[0].status).toBe("raw");
    expect(active2).not.toBe(lastTranscription);
    expect(isEditorDirty()).toBe(true); // new unsaved document
  });
});

describe("Phase 1 LLM Correction UI Integration", () => {
  beforeEach(() => {
    clearActiveProposalsForTest();
    document.body.innerHTML = "";
  });

  it("Case H: Multiple proposals for same segment - adopting 1 proposal applies text, status=edited, dirty=true, and clears all proposals for that segment", async () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const seg = getEditorDocument()!.segments[0];
    const initialOrigText = seg.originalText;

    const prop1: CorrectionProposal = {
      id: "prop-1",
      segmentId: seg.id,
      originalText: seg.text,
      correctedText: "これはセグメント 1 の第一補正テキストです。",
      evidence: [
        { type: "dictionary", sourceId: "d-1", description: "医学辞書" },
      ],
      explanation: "第一候補",
      confidence: 0.95,
    };
    const prop2: CorrectionProposal = {
      id: "prop-2",
      segmentId: seg.id,
      originalText: seg.text,
      correctedText: "これはセグメント 1 の第二補正テキストです。",
      evidence: [{ type: "context", description: "前後文脈" }],
      explanation: "第二候補",
      confidence: 0.8,
    };

    const map = new Map<string, CorrectionProposal[]>();
    map.set(seg.id, [prop1, prop2]);
    setActiveProposalsForTest(map);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const applyBtns = document.querySelectorAll<HTMLButtonElement>(".btn-apply-proposal");
    expect(applyBtns.length).toBe(2);

    // 1件目を採用クリック
    applyBtns[0].click();

    // segment.text が更新される
    expect(seg.text).toBe("これはセグメント 1 の第一補正テキストです。");
    // originalText は絶対に不変
    expect(seg.originalText).toBe(initialOrigText);
    // status は edited
    expect(seg.status).toBe("edited");
    // dirty は自然に true
    expect(isEditorDirty()).toBe(true);
    // 当該セグメントの全 proposal がクリアされていること
    expect(getActiveProposals().has(seg.id)).toBe(false);
    // DOM上の proposal-card も除去されていること
    expect(document.querySelectorAll(".proposal-card").length).toBe(0);
  });

  it("Case I: Multiple proposals for same segment - rejecting 1 proposal removes only that proposal and keeps others", () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\test.asrc.json");
    const seg = getEditorDocument()!.segments[0];

    const prop1: CorrectionProposal = {
      id: "prop-1",
      segmentId: seg.id,
      originalText: seg.text,
      correctedText: "候補1",
      evidence: [{ type: "dictionary" }],
      explanation: "説明1",
    };
    const prop2: CorrectionProposal = {
      id: "prop-2",
      segmentId: seg.id,
      originalText: seg.text,
      correctedText: "候補2",
      evidence: [{ type: "context" }],
      explanation: "説明2",
    };

    const map = new Map<string, CorrectionProposal[]>();
    map.set(seg.id, [prop1, prop2]);
    setActiveProposalsForTest(map);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const rejectBtns = document.querySelectorAll<HTMLButtonElement>(".btn-reject-proposal");
    expect(rejectBtns.length).toBe(2);

    // 1件目を却下クリック
    rejectBtns[0].click();

    // prop1 は消え、prop2 だけが維持される
    const remaining = getActiveProposals().get(seg.id);
    expect(remaining).toHaveLength(1);
    expect(remaining![0].id).toBe("prop-2");

    // ドキュメントは一切不変
    expect(seg.text).toBe("これはセグメント 1 のテキストです。");
    expect(seg.status).toBe("raw");
    expect(isEditorDirty()).toBe(false);
  });

  it("Case J: Manual text edit in textarea marks proposal as stale and disables apply button", () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\test.asrc.json");
    const seg = getEditorDocument()!.segments[0];

    const prop: CorrectionProposal = {
      id: "prop-1",
      segmentId: seg.id,
      originalText: seg.text,
      correctedText: "これはセグメント 1 の補正テキストです。",
      evidence: [{ type: "dictionary" }],
      explanation: "説明",
    };

    const map = new Map<string, CorrectionProposal[]>();
    map.set(seg.id, [prop]);
    setActiveProposalsForTest(map);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const textarea = document.querySelector<HTMLTextAreaElement>(".segment-text-input")!;
    const applyBtnBefore = document.querySelector<HTMLButtonElement>(".btn-apply-proposal")!;
    expect(applyBtnBefore.disabled).toBe(false);

    // ユーザーが手動編集
    textarea.value = "手動で書き直した文章";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));

    // proposal card が再描画されて Stale 表示になり、ボタンが無効化されること
    const staleTag = document.querySelector<HTMLElement>(".proposal-stale-tag");
    expect(staleTag).not.toBeNull();
    expect(staleTag!.textContent).toContain("Stale");

    const applyBtnAfter = document.querySelector<HTMLButtonElement>(".btn-apply-proposal")!;
    expect(applyBtnAfter.disabled).toBe(true);

    // 無効化されたボタンをクリックしても採用されないこと
    applyBtnAfter.click();
    expect(seg.text).toBe("手動で書き直した文章");
    expect(getActiveProposals().has(seg.id)).toBe(true);
  });

  it("Case L: HTML escaping - untrusted strings in proposals cannot execute or inject raw tags into DOM", () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\test.asrc.json");
    const seg = getEditorDocument()!.segments[0];

    const xssProposal: CorrectionProposal = {
      id: "prop-xss",
      segmentId: seg.id,
      originalText: seg.text,
      correctedText: "<img src=x onerror=alert(1)>危険テキスト",
      evidence: [
        { type: "dictionary", sourceId: "<script>alert(2)</script>", description: "<b>危険説明</b>" },
      ],
      explanation: "<script>alert('xss')</script>説明文",
    };

    const map = new Map<string, CorrectionProposal[]>();
    map.set(seg.id, [xssProposal]);
    setActiveProposalsForTest(map);

    document.body.innerHTML = renderEditorPage();

    // DOM内に script タグや onerror 属性を持つ img タグが存在しないこと
    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector("img[onerror]")).toBeNull();

    // テキストとして安全にエスケープされてレンダリングされていること
    expect(document.body.innerHTML).not.toContain("<img");
    expect(document.body.innerHTML).toContain("&lt;script&gt;alert('xss')&lt;/script&gt;");
    expect(document.body.innerHTML).toContain("&lt;img");
    expect(document.body.innerHTML).toContain("onerror=alert(1)&gt;");
    expect(document.body.innerHTML).toContain("&lt;b&gt;危険説明&lt;/b&gt;");
  });

  it("Case P: Attribute quote breakout defense - proposal.id payloads cannot create new attributes or inject handlers", () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\test.asrc.json");
    const seg = getEditorDocument()!.segments[0];

    const breakoutProposal1: CorrectionProposal = {
      id: 'abc" onmouseover="alert(1)',
      segmentId: seg.id,
      originalText: seg.text,
      correctedText: "安全な補正テキスト1",
      evidence: [{ type: "dictionary" }],
      explanation: "説明1",
    };

    const breakoutProposal2: CorrectionProposal = {
      id: "'><img src=x onerror=alert(1)>",
      segmentId: seg.id,
      originalText: seg.text,
      correctedText: "安全な補正テキスト2",
      evidence: [{ type: "context" }],
      explanation: "説明2",
    };

    const map = new Map<string, CorrectionProposal[]>();
    map.set(seg.id, [breakoutProposal1, breakoutProposal2]);
    setActiveProposalsForTest(map);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    // 1. 新規属性（onmouseover）が作られていないこと
    const elementsWithMouseOver = document.querySelectorAll("[onmouseover]");
    expect(elementsWithMouseOver.length).toBe(0);

    // 2. img / script タグが生成されていないこと
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("script")).toBeNull();

    // 3. dataset / 属性を通じて安全に proposal.id が取得でき、採用処理が正常に動作すること
    const applyBtns = document.querySelectorAll<HTMLButtonElement>(".btn-apply-proposal");
    expect(applyBtns.length).toBe(2);

    // 1件目 (abc" onmouseover="alert(1)) の採用ボタンをクリック
    applyBtns[0].click();

    expect(seg.text).toBe("安全な補正テキスト1");
    expect(getActiveProposals().has(seg.id)).toBe(false);
  });

  it("Case N: Lifecycle - setEditorDocument and discardEditorChanges clear active proposals, but Save preserves them", async () => {
    const doc = createSampleDocument(1);
    setEditorDocument(doc, "C:\\test.asrc.json");
    const seg = doc.segments[0];

    const prop: CorrectionProposal = {
      id: "prop-1",
      segmentId: seg.id,
      originalText: seg.text,
      correctedText: "補正テキスト",
      evidence: [{ type: "dictionary" }],
      explanation: "説明",
    };

    const map = new Map<string, CorrectionProposal[]>();
    map.set(seg.id, [prop]);
    setActiveProposalsForTest(map);
    expect(getActiveProposals().size).toBe(1);

    // 1. setEditorDocument でクリアされる
    setEditorDocument(doc, "C:\\new.asrc.json");
    expect(getActiveProposals().size).toBe(0);

    // 2. discardEditorChanges でクリアされる
    setActiveProposalsForTest(new Map([[seg.id, [prop]]]));
    expect(getActiveProposals().size).toBe(1);
    discardEditorChanges();
    expect(getActiveProposals().size).toBe(0);

    // 3. 通常の保存 (Save) では保持される
    setEditorDocument(doc, "C:\\test.asrc.json");
    setActiveProposalsForTest(new Map([[seg.id, [prop]]]));

    const mockInvoke = vi.fn().mockResolvedValue(true);
    setEditorInvoke(mockInvoke);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const saveBtn = document.getElementById("btnEditorSave") as HTMLButtonElement;
    saveBtn.click();
    await Promise.resolve();

    expect(getActiveProposals().size).toBe(1);
    expect(getActiveProposals().get(seg.id)![0].id).toBe("prop-1");
  });

  it("Case O: LLM correction button in toolbar triggers correction and updates DOM", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const seg0 = doc.segments[0];
    const mockProvider = {
      correct: vi.fn().mockResolvedValue([
        {
          id: "prop-ollama-1",
          segmentId: seg0.id,
          originalText: seg0.text,
          correctedText: "補正後のセグメント1テキスト",
          evidence: [{ type: "context", description: "文脈" }],
          explanation: "LLM補正",
        },
      ]),
    };
    setCorrectionProviderForTest(mockProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    expect(document.querySelectorAll(".proposal-card").length).toBe(0);

    const cardBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;
    expect(cardBtn).not.toBeNull();

    cardBtn.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(mockProvider.correct).toHaveBeenCalled();
    const proposalCards = document.querySelectorAll(".proposal-card");
    expect(proposalCards.length).toBe(1);
    expect(getActiveProposals().size).toBe(1);
    expect(getActiveProposals().get(seg0.id)![0].correctedText).toBe("補正後のセグメント1テキスト");

    setCorrectionProviderForTest(null);
  });

  it("Case Q: 11-step E2E Correction Workflow Scenario (Steps 1-11)", async () => {
    // 準備: 2セグメントの保存済みドキュメント
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const mockInvoke = vi.fn().mockResolvedValue(true);
    setEditorInvoke(mockInvoke);

    const current = getEditorDocument()!;
    const seg0 = current.segments[0];
    const seg1 = current.segments[1];
    const initialOrigText0 = seg0.originalText;

    const prop0A: CorrectionProposal = {
      id: "prop-0A",
      segmentId: seg0.id,
      originalText: seg0.text,
      correctedText: "これはセグメント 1 の補正テキストAです。",
      evidence: [{ type: "dictionary", description: "辞書A" }],
      explanation: "説明A",
    };
    const prop0B: CorrectionProposal = {
      id: "prop-0B",
      segmentId: seg0.id,
      originalText: seg0.text,
      correctedText: "これはセグメント 1 の補正テキストBです。",
      evidence: [{ type: "context" }],
      explanation: "説明B",
    };
    const prop1A: CorrectionProposal = {
      id: "prop-1A",
      segmentId: seg1.id,
      originalText: seg1.text,
      correctedText: "これはセグメント 2 の補正テキストAです。",
      evidence: [{ type: "background" }],
      explanation: "説明1A",
    };

    const mockProvider = {
      correct: vi.fn().mockResolvedValue([prop0A, prop0B, prop1A]),
    };
    setCorrectionProviderForTest(mockProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    // Step 1: 正本エディターでプログラマティックに全体補正を実行
    await runLlmCorrection();

    // Step 2: 提案カードが表示される
    const proposalCards = document.querySelectorAll(".proposal-card");
    expect(proposalCards.length).toBe(3);

    // Step 3: 根拠バッジと左右比較diffが見える
    const badge = document.querySelector(".evidence-badge");
    const sideBySide = document.querySelector(".proposal-side-by-side");
    expect(badge).not.toBeNull();
    expect(sideBySide).not.toBeNull();
    expect(sideBySide!.innerHTML).toContain("diff-");

    // Step 4: 1件を採用する (prop-0A)
    const applyBtn0A = document.querySelector<HTMLButtonElement>(`button.btn-apply-proposal[data-proposal-id="prop-0A"]`)!;
    applyBtn0A.click();

    // Step 5: segment.textが変わり、そのセグメントがedited
    expect(seg0.text).toBe("これはセグメント 1 の補正テキストAです。");
    expect(seg0.originalText).toBe(initialOrigText0);
    expect(seg0.status).toBe("edited");

    // Step 6: 全体が未保存になる
    expect(isEditorDirty()).toBe(true);
    expect(document.getElementById("editorStatusContainer")?.textContent).toContain("未保存");

    // Step 7: 同一セグメントの他proposal (prop-0B) が消える
    expect(getActiveProposals().has(seg0.id)).toBe(false);
    expect(document.querySelectorAll(`[data-proposal-id="prop-0B"]`).length).toBe(0);

    // Step 8: 別のproposal (prop-1A) を却下して本文が変わらない
    const initialText1 = seg1.text;
    const rejectBtn1A = document.querySelector<HTMLButtonElement>(`button.btn-reject-proposal[data-proposal-id="prop-1A"]`)!;
    rejectBtn1A.click();
    expect(seg1.text).toBe(initialText1);
    expect(getActiveProposals().has(seg1.id)).toBe(false);

    // Step 9: proposal表示中に本文を手動編集してStale表示・採用不可になる
    const propStaleTest: CorrectionProposal = {
      id: "prop-stale-test",
      segmentId: seg1.id,
      originalText: seg1.text,
      correctedText: "新しい提案",
      evidence: [{ type: "context" }],
      explanation: "説明",
    };
    setActiveProposalsForTest(new Map([[seg1.id, [propStaleTest]]]));
    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const textarea1 = document.querySelectorAll<HTMLTextAreaElement>(".segment-text-input")[1];
    textarea1.value = "手動変更した文章";
    textarea1.dispatchEvent(new Event("input", { bubbles: true }));

    const staleTag = document.querySelector(".proposal-stale-tag");
    expect(staleTag).not.toBeNull();
    expect(staleTag!.textContent).toContain("Stale");

    const staleApplyBtn = document.querySelector<HTMLButtonElement>(`button.btn-apply-proposal[data-proposal-id="prop-stale-test"]`)!;
    expect(staleApplyBtn.disabled).toBe(true);
    staleApplyBtn.click();
    expect(seg1.text).toBe("手動変更した文章"); // 上書きされない

    // Step 10: 保存してもproposalが保持される
    const saveBtn = document.getElementById("btnEditorSave") as HTMLButtonElement;
    saveBtn.click();
    await Promise.resolve();
    expect(getActiveProposals().size).toBe(1);
    expect(getActiveProposals().has(seg1.id)).toBe(true);

    // Step 11: Document切替または破棄でproposalが消える
    discardEditorChanges();
    expect(getActiveProposals().size).toBe(0);

    setCorrectionProviderForTest(null);
  });

  it("Case R: Document Session Guard: 非同期実行中にDocumentが切り替わった場合、旧セッションの提案は安全に破棄される", async () => {
    const docA = createSampleDocument(2);
    setEditorDocument(docA, "C:\\docA.asrc.json");

    let resolveProvider: (proposals: CorrectionProposal[]) => void = () => {};
    const delayedProvider = {
      correct: vi.fn().mockImplementation(() => {
        return new Promise<CorrectionProposal[]>((resolve) => {
          resolveProvider = resolve;
        });
      }),
    };
    setCorrectionProviderForTest(delayedProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    // 非同期補正リクエストを開始（docA）
    const initialSession = getEditorDocumentSessionId();
    const correctionPromise = runLlmCorrection();

    // 途中でユーザーが別のドキュメント docB をロード
    const docB = createSampleDocument(3);
    setEditorDocument(docB, "C:\\docB.asrc.json");
    expect(getEditorDocumentSessionId()).toBeGreaterThan(initialSession);

    // 旧 docA のプロポーザルが遅れて到着
    resolveProvider([
      {
        id: "prop-delayed-docA",
        segmentId: docA.segments[0].id,
        originalText: docA.segments[0].text,
        correctedText: "遅延到着テキスト",
        evidence: [{ type: "context" }],
        explanation: "旧ドキュメント用提案",
      },
    ]);

    await correctionPromise;

    // 現在の activeProposals に旧ドキュメントの提案が混入していないことを検証
    expect(getActiveProposals().size).toBe(0);

    setCorrectionProviderForTest(null);
  });

  it("Case S: Logical Cancellation: ユーザーがキャンセルした場合、後続処理を中断し結果を破棄する", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    let resolveProvider: (proposals: CorrectionProposal[]) => void = () => {};
    const delayedProvider = {
      correct: vi.fn().mockImplementation(() => {
        return new Promise<CorrectionProposal[]>((resolve) => {
          resolveProvider = resolve;
        });
      }),
    };
    setCorrectionProviderForTest(delayedProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const cardBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;
    cardBtn.click();

    const cancelBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-cancel")!;
    expect(cancelBtn).not.toBeNull();

    // キャンセルボタンをクリック
    cancelBtn.click();
    expect(document.querySelector(".btn-segment-llm-cancel")).toBeNull();

    // その後プロバイダーが結果を返しても破棄される
    resolveProvider([
      {
        id: "prop-cancelled",
        segmentId: doc.segments[0].id,
        originalText: doc.segments[0].text,
        correctedText: "キャンセル後テキスト",
        evidence: [{ type: "context" }],
        explanation: "キャンセル後",
      },
    ]);

    await Promise.resolve();
    await Promise.resolve();
    expect(getActiveProposals().size).toBe(0);

    setCorrectionProviderForTest(null);
  });

  it("Case T: Error Boundary: プロバイダーがエラーを投げても既存の activeProposals は保持される", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const seg0 = doc.segments[0];
    const existingProp: CorrectionProposal = {
      id: "prop-existing",
      segmentId: seg0.id,
      originalText: seg0.text,
      correctedText: "既存の有効提案",
      evidence: [{ type: "dictionary" }],
      explanation: "既存提案",
    };
    setActiveProposalsForTest(new Map([[seg0.id, [existingProp]]]));

    const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue();

    const failingProvider = {
      correct: vi.fn().mockRejectedValue(new Error("Ollama connection refused (HTTP 500)")),
    };
    setCorrectionProviderForTest(failingProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    await runLlmCorrection();

    // エラーダイアログが表示される
    expect(dialogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "LLM補正エラー",
        type: "error",
      })
    );

    // 既存の提案は消去されずに保持される
    expect(getActiveProposals().size).toBe(1);
    expect(getActiveProposals().get(seg0.id)![0].id).toBe("prop-existing");

    setCorrectionProviderForTest(null);
  });

  it("Case U: Ollama Settings Connection & Model Presence Validation", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue();

    // 1. モデル未設定の場合 -> 実行中止 & ダイアログ表示
    setEditorInvoke((async <T>(cmd: string): Promise<T> => {
      if (cmd === "load_api_settings") {
        return { providers: { ollama: { base_url: "http://localhost:11434", default_model: "" } } } as unknown as T;
      }
      throw new Error(`Unexpected command: ${cmd}`);
    }));

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    await runLlmCorrection();
    expect(dialogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Ollamaモデル未設定",
        type: "info",
      })
    );

    // 2. モデル設定済みの場合 -> call_ollama_chat に渡る
    let capturedChatInput: any = null;
    setEditorInvoke((async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      if (cmd === "load_api_settings") {
        return {
          providers: {
            ollama: {
              base_url: "http://192.168.1.50:11434",
              default_model: "my-custom-qwen:9b",
            },
          },
        } as unknown as T;
      }
      if (cmd === "read_correction_context_files") {
        return { dictionary_content: null, background_content: null } as unknown as T;
      }
      if (cmd === "call_ollama_chat") {
        capturedChatInput = args;
        return {
          message: {
            role: "assistant",
            content: JSON.stringify({ proposals: [] }),
          },
        } as unknown as T;
      }
      throw new Error(`Unexpected command: ${cmd}`);
    }));

    await runLlmCorrection();
    expect(capturedChatInput).not.toBeNull();
    expect(capturedChatInput.input).toBeDefined();
    expect(capturedChatInput.input.baseUrl).toBe("http://192.168.1.50:11434");
    expect(capturedChatInput.input.model).toBe("my-custom-qwen:9b");
  });

  it("Case V: Transactional Replace: 成功した新RunのProposal集合でactiveProposalsを完全置換する", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const seg0 = doc.segments[0];
    const oldProp: CorrectionProposal = {
      id: "prop-old",
      segmentId: seg0.id,
      originalText: seg0.text,
      correctedText: "旧バージョンの補正候補",
      evidence: [{ type: "context" }],
      explanation: "旧",
    };
    setActiveProposalsForTest(new Map([[seg0.id, [oldProp]]]));
    expect(getActiveProposals().get(seg0.id)![0].id).toBe("prop-old");

    const newProp: CorrectionProposal = {
      id: "prop-new",
      segmentId: seg0.id,
      originalText: seg0.text,
      correctedText: "これはセグメント 1 の新バージョンの補正候補です。",
      evidence: [{ type: "dictionary" }],
      explanation: "新",
    };

    const mockProvider = {
      correct: vi.fn().mockResolvedValue([newProp]),
    };
    setCorrectionProviderForTest(mockProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    await runLlmCorrection();

    // 古い提案はマージされず、新しい提案セットだけで完全に置換されている
    expect(getActiveProposals().size).toBe(1);
    const props = getActiveProposals().get(seg0.id)!;
    expect(props).toHaveLength(1);
    expect(props[0].id).toBe("prop-new");
    expect(props[0].correctedText).toBe("これはセグメント 1 の新バージョンの補正候補です。");

    setCorrectionProviderForTest(null);
  });

  it("Case W: Run Generation UI Guard: Run A キャンセル直後に Run B が開始された場合、遅れて完了した Run A の finally が Run B の UI を壊さない", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    let resolveRunA: (proposals: CorrectionProposal[]) => void = () => {};
    let resolveRunB: (proposals: CorrectionProposal[]) => void = () => {};

    let callCount = 0;
    const multiRunProvider = {
      correct: vi.fn().mockImplementation(() => {
        callCount++;
        const currentCount = callCount;
        return new Promise<CorrectionProposal[]>((resolve) => {
          if (currentCount === 1) {
            resolveRunA = resolve;
          } else {
            resolveRunB = resolve;
          }
        });
      }),
    };
    setCorrectionProviderForTest(multiRunProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const cardBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;

    // 1. Run A を開始
    cardBtn.click();
    expect(cardBtn.disabled).toBe(true);
    const cancelBtnA = document.querySelector<HTMLButtonElement>(".btn-segment-llm-cancel")!;
    expect(cancelBtnA).not.toBeNull();

    // 2. キャンセルをクリック
    cancelBtnA.click();
    expect(cardBtn.disabled).toBe(false);
    expect(document.querySelector(".btn-segment-llm-cancel")).toBeNull();

    // 3. すぐに Run B を開始
    cardBtn.click();
    expect(cardBtn.disabled).toBe(true);
    expect(document.querySelector(".btn-segment-llm-cancel")).not.toBeNull();

    // 4. Run A が遅れて完了（resolve）
    resolveRunA([
      {
        id: "prop-run-A",
        segmentId: doc.segments[0].id,
        originalText: doc.segments[0].text,
        correctedText: "これはセグメント 1 の Run A の遅延提案です。",
        evidence: [{ type: "context" }],
        explanation: "A",
      },
    ]);
    await Promise.resolve();
    await Promise.resolve();

    // Run A の finally が実行された後も、実行中である Run B の UI（disabled, cancel表示）が維持されていること！
    expect(cardBtn.disabled).toBe(true);
    expect(document.querySelector(".btn-segment-llm-cancel")).not.toBeNull();

    // 5. Run B が正常完了
    resolveRunB([
      {
        id: "prop-run-B",
        segmentId: doc.segments[0].id,
        originalText: doc.segments[0].text,
        correctedText: "これはセグメント 1 の Run B の正当提案です。",
        evidence: [{ type: "dictionary" }],
        explanation: "B",
      },
    ]);
    await vi.waitFor(() => {
      expect(cardBtn.disabled).toBe(false);
    });

    // Run B 完了後は正常にアイドル状態へリセット
    expect(document.querySelector(".btn-segment-llm-cancel")).toBeNull();
    expect(getActiveProposals().get(doc.segments[0].id)![0].id).toBe("prop-run-B");

    setCorrectionProviderForTest(null);
  });

  it("Case X: 設定読み込み待ち中の二重起動防止 (Double-invocation Guard): load_api_settings 非同期待機中の多重呼び出しを確実に拒否する", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    let resolveSettings: (val: any) => void = () => {};
    let callCount = 0;

    setEditorInvoke(vi.fn().mockImplementation((cmd: string) => {
      if (cmd === "load_api_settings") {
        callCount++;
        return new Promise((resolve) => {
          resolveSettings = resolve;
        });
      }
      if (cmd === "read_context_files") {
        return Promise.resolve({
          dictionary_csv: null,
          background_txt: null,
          dictionary_error: null,
          background_error: null,
        });
      }
      if (cmd === "call_ollama_chat") {
        return Promise.resolve({
          message: {
            role: "assistant",
            content: JSON.stringify({ proposals: [] }),
          },
        });
      }
      throw new Error(`Unexpected command: ${cmd}`);
    }));

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const cardBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;

    // 1. 初回呼び出し開始（設定読み込み待ち）
    const p1 = runLlmCorrection();
    expect(callCount).toBe(1);

    // 2. 設定読み込み待ち中に二重呼び出し
    const p2 = runLlmCorrection();
    expect(callCount).toBe(1); // 2回目の load_api_settings は呼ばれない

    // 3. 設定を解決して完了させる
    resolveSettings({
      providers: {
        ollama: {
          base_url: "http://localhost:11434",
          default_model: "qwen2.5:7b",
        },
      },
    });

    await p1;
    await p2;

    expect(cardBtn.disabled).toBe(false);
  });

  it("Case Y: 設定読み込み待ち中のドキュメント切替: load_api_settings 待機中に別Docへ切り替わった場合、応答は破棄され新Docを汚染しない", async () => {
    const docA = createSampleDocument(2);
    const docB = createSampleDocument(2);
    docB.segments[0].id = "seg-doc-b-001";
    docB.segments[0].text = "ドキュメントBのテキスト";
    setEditorDocument(docA, "C:\\docA.asrc.json");

    let resolveSettings: (val: any) => void = () => {};
    let ollamaChatCalled = false;

    setEditorInvoke(vi.fn().mockImplementation((cmd: string) => {
      if (cmd === "load_api_settings") {
        return new Promise((resolve) => {
          resolveSettings = resolve;
        });
      }
      if (cmd === "read_context_files") {
        return Promise.resolve({
          dictionary_csv: null,
          background_txt: null,
          dictionary_error: null,
          background_error: null,
        });
      }
      if (cmd === "call_ollama_chat") {
        ollamaChatCalled = true;
        return Promise.resolve({
          message: {
            role: "assistant",
            content: JSON.stringify({
              proposals: [
                {
                  segmentId: docA.segments[0].id,
                  originalText: docA.segments[0].text,
                  correctedText: "ドキュメントAの補正提案",
                  evidence: [{ type: "context" }],
                  explanation: "test",
                },
              ],
            }),
          },
        });
      }
      throw new Error(`Unexpected command: ${cmd}`);
    }));

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    // 1. Doc A で補正開始
    const p1 = runLlmCorrection();

    // 2. 設定読み込み待機中に Doc B へ切替
    setEditorDocument(docB, "C:\\docB.asrc.json");

    // 3. 設定読み込みが完了
    resolveSettings({
      providers: {
        ollama: {
          base_url: "http://localhost:11434",
          default_model: "qwen2.5:7b",
        },
      },
    });

    await p1;

    // Doc B の提案は空のままで、Provider も呼び出されない
    expect(ollamaChatCalled).toBe(false);
    expect(getActiveProposals().size).toBe(0);
  });

  it("Case Z: 実行中ドキュメント切替時のUIリセット: 補正実行中に setEditorDocument が呼ばれた場合、UIが即座にアイドル状態へ戻る", async () => {
    const docA = createSampleDocument(2);
    const docB = createSampleDocument(2);
    setEditorDocument(docA, "C:\\docA.asrc.json");

    let resolveProvider: (proposals: CorrectionProposal[]) => void = () => {};
    const deferredProvider = {
      correct: vi.fn().mockImplementation(() => {
        return new Promise<CorrectionProposal[]>((resolve) => {
          resolveProvider = resolve;
        });
      }),
    };
    setCorrectionProviderForTest(deferredProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const cardBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;

    // 1. 補正開始
    cardBtn.click();
    expect(cardBtn.disabled).toBe(true);
    expect(document.querySelector(".btn-segment-llm-cancel")).not.toBeNull();

    // 2. 実行中に setEditorDocument で別ファイルを開く
    setEditorDocument(docB, "C:\\docB.asrc.json");

    // UI が即座にリセットされていること
    expect(cardBtn.disabled).toBe(false);
    expect(document.querySelector(".btn-segment-llm-cancel")).toBeNull();

    // 3. 旧プロバイダーが後から解決しても何もしない
    resolveProvider([
      {
        id: "prop-stale",
        segmentId: docA.segments[0].id,
        originalText: docA.segments[0].text,
        correctedText: "遅延提案",
        evidence: [{ type: "context" }],
        explanation: "stale",
      },
    ]);
    await Promise.resolve();
    await Promise.resolve();

    expect(getActiveProposals().size).toBe(0);
    setCorrectionProviderForTest(null);
  });

  it("Case AA: 実行中未保存変更破棄 (discardEditorChanges): 補正実行中に破棄された場合、UIが即座にリセットされ提案もクリアされる", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    // セグメントを変更して dirty にする
    doc.segments[0].text = "編集後のテキスト";

    let resolveProvider: (proposals: CorrectionProposal[]) => void = () => {};
    const deferredProvider = {
      correct: vi.fn().mockImplementation(() => {
        return new Promise<CorrectionProposal[]>((resolve) => {
          resolveProvider = resolve;
        });
      }),
    };
    setCorrectionProviderForTest(deferredProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    const cardBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;

    // 1. 補正開始
    cardBtn.click();
    expect(cardBtn.disabled).toBe(true);
    expect(document.querySelector(".btn-segment-llm-cancel")).not.toBeNull();

    // 2. 変更を破棄
    discardEditorChanges();

    // UI が即座にアイドルへリセットされていること
    expect(cardBtn.disabled).toBe(false);
    expect(document.querySelector(".btn-segment-llm-cancel")).toBeNull();

    resolveProvider([]);
    await Promise.resolve();
    await Promise.resolve();

    expect(getActiveProposals().size).toBe(0);
    setCorrectionProviderForTest(null);
  });

  it("Case AB: エラー時の既存Proposal保持 (Transactional Replace): 補正処理中にエラーが発生した場合、既存のactiveProposalsが100%保持される", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const seg0 = doc.segments[0];
    const existingProp: CorrectionProposal = {
      id: "prop-existing-1",
      segmentId: seg0.id,
      originalText: seg0.text,
      correctedText: "既存の補正提案",
      evidence: [{ type: "context" }],
      explanation: "既存",
    };
    setActiveProposalsForTest(new Map([[seg0.id, [existingProp]]]));

    const failingProvider = {
      correct: vi.fn().mockRejectedValue(new Error("Ollama connection failed (HTTP 500)")),
    };
    setCorrectionProviderForTest(failingProvider as any);

    const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue();

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    await runLlmCorrection();

    // エラーダイアログが表示されたこと
    expect(dialogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "LLM補正エラー",
        type: "error",
      })
    );

    // 既存の提案が削除・置換されずに完全に保持されていること
    expect(getActiveProposals().size).toBe(1);
    const props = getActiveProposals().get(seg0.id)!;
    expect(props[0].id).toBe("prop-existing-1");
    expect(props[0].correctedText).toBe("既存の補正提案");

    setCorrectionProviderForTest(null);
  });

  it("Case AC: キャンセル時の既存Proposal保持 (Transactional Replace): 補正実行を途中でキャンセルした場合、既存のactiveProposalsが100%保持される", async () => {
    const doc = createSampleDocument(2);
    setEditorDocument(doc, "C:\\test.asrc.json");

    const seg0 = doc.segments[0];
    const existingProp: CorrectionProposal = {
      id: "prop-existing-1",
      segmentId: seg0.id,
      originalText: seg0.text,
      correctedText: "既存の補正提案",
      evidence: [{ type: "context" }],
      explanation: "既存",
    };
    setActiveProposalsForTest(new Map([[seg0.id, [existingProp]]]));

    let resolveProvider: (proposals: CorrectionProposal[]) => void = () => {};
    const deferredProvider = {
      correct: vi.fn().mockImplementation(() => {
        return new Promise<CorrectionProposal[]>((resolve) => {
          resolveProvider = resolve;
        });
      }),
    };
    setCorrectionProviderForTest(deferredProvider as any);

    document.body.innerHTML = renderEditorPage();
    bindEditorEvents();

    // 1. 補正開始
    const cardBtn = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;
    cardBtn.click();

    // 2. キャンセル実行
    const btnCancel = document.querySelector<HTMLButtonElement>(".btn-segment-llm-cancel")!;
    btnCancel.click();

    // 3. プロバイダーが遅れて完了
    resolveProvider([
      {
        id: "prop-new-discarded",
        segmentId: seg0.id,
        originalText: seg0.text,
        correctedText: "破棄されるべき新提案",
        evidence: [{ type: "dictionary" }],
        explanation: "new",
      },
    ]);
    await Promise.resolve();
    await Promise.resolve();

    // キャンセルされたため、既存提案がそのまま残っていること
    expect(getActiveProposals().size).toBe(1);
    const props = getActiveProposals().get(seg0.id)!;
    expect(props[0].id).toBe("prop-existing-1");
    expect(props[0].correctedText).toBe("既存の補正提案");

    setCorrectionProviderForTest(null);
  });

  it("cancelActiveCorrectionRunAndResetUi: 呼び出し時に実行IDを0にし、カードボタンをアイドル状態に復元する", () => {
    document.body.innerHTML = `
      <button class="btn-segment-llm-correct btn-segment-llm-stronger" data-direction="stronger" disabled>補正中...</button>
      <button class="btn-segment-llm-cancel">キャンセル</button>
    `;

    cancelActiveCorrectionRunAndResetUi();

    const btnCard = document.querySelector<HTMLButtonElement>(".btn-segment-llm-correct")!;
    expect(btnCard.disabled).toBe(false);
    expect(btnCard.textContent).toBe("強め補正");
    expect(document.querySelector(".btn-segment-llm-cancel")).toBeNull();
  });

  // ---- Cases ND-1 to ND-5: No-Diarization (speaker === null) Rendering & Events ----

  describe("No-Diarization (speaker === null) and Diarization Layout Rendering", () => {
    it("Case ND-1: speaker === null (1 segment) -> no speaker row, metadata and text intact", () => {
      const doc: TranscriptDocument = {
        schemaVersion: 1,
        mediaPath: "C:\\audio\\test-tts.wav",
        mediaFileName: "test-tts.wav",
        createdAt: "2026-09-27T00:00:00Z",
        updatedAt: "2026-09-27T00:00:00Z",
        language: "ja",
        sourceEngine: "reazonspeech",
        sourceRunId: "job-reazon-001",
        segments: [
          {
            id: "seg-000001",
            start: 0.0,
            end: 22.48,
            speaker: null,
            originalSpeaker: null,
            text: "米中首脳会談を終え歓迎式典でスピーチしたトランプ大統領",
            originalText: "米中首脳会談を終え歓迎式典でスピーチしたトランプ大統領",
            sourceEngine: "reazonspeech",
            sourceSegmentId: "1",
            sourceRunId: "job-reazon-001",
            status: "raw",
          },
        ],
      };

      setEditorDocument(doc, "C:\\test-tts.asrc.json");
      document.body.innerHTML = renderEditorPage();

      const card = document.querySelector(".segment-card") as HTMLElement;
      expect(card).not.toBeNull();

      // 話者行・入力欄が一切描画されないこと
      expect(card.querySelector(".segment-speaker-row")).toBeNull();
      expect(card.querySelector('[data-field="speaker"]')).toBeNull();

      // メタデータ（時刻、ID、ステータス）が完全であること
      const timeWrap = card.querySelector(".segment-time-wrap");
      expect(timeWrap?.textContent).toContain("00:00:00.000 - 00:00:22.480");
      expect(timeWrap?.textContent).toContain("seg-000001");

      const statusBadge = card.querySelector(".segment-status-badge");
      expect(statusBadge?.textContent).toBe("原文");

      // 正本文textareaが存在すること
      const textarea = card.querySelector(".segment-text-input") as HTMLTextAreaElement;
      expect(textarea).not.toBeNull();
      expect(textarea.value).toContain("米中首脳会談を終え");
    });

    it("Case ND-2: speaker === null (multi-segment - Kotoba Whisper shape) -> all segments omit speaker row", () => {
      const doc: TranscriptDocument = {
        schemaVersion: 1,
        mediaPath: "C:\\audio\\test-tts.wav",
        mediaFileName: "test-tts.wav",
        createdAt: "2026-09-27T00:00:00Z",
        updatedAt: "2026-09-27T00:00:00Z",
        language: "ja",
        sourceEngine: "kotoba-whisper",
        sourceRunId: "job-kotoba-001",
        segments: Array.from({ length: 5 }, (_, i) => ({
          id: `seg-${(i + 1).toString().padStart(6, "0")}`,
          start: i * 4.0,
          end: (i + 1) * 4.0,
          speaker: null,
          originalSpeaker: null,
          text: `セグメント ${i + 1} の文章です。`,
          originalText: `セグメント ${i + 1} の文章です。`,
          sourceEngine: "kotoba-whisper",
          sourceSegmentId: (i + 1).toString(),
          sourceRunId: "job-kotoba-001",
          status: "raw",
        })),
      };

      setEditorDocument(doc, "C:\\test-tts-multi.asrc.json");
      document.body.innerHTML = renderEditorPage();

      const cards = document.querySelectorAll(".segment-card");
      expect(cards.length).toBe(5);

      const speakerRows = document.querySelectorAll(".segment-speaker-row");
      expect(speakerRows.length).toBe(0);

      const speakerInputs = document.querySelectorAll('[data-field="speaker"]');
      expect(speakerInputs.length).toBe(0);

      cards.forEach((card, idx) => {
        const timeWrap = card.querySelector(".segment-time-wrap");
        expect(timeWrap?.textContent).toContain(`seg-${(idx + 1).toString().padStart(6, "0")}`);
        const textarea = card.querySelector(".segment-text-input") as HTMLTextAreaElement;
        expect(textarea.value).toBe(`セグメント ${idx + 1} の文章です。`);
      });
    });

    it("Case ND-3: speaker !== null (Diarized transcript) -> speaker row is preserved", () => {
      const doc = createSampleDocument(1);
      doc.segments[0].speaker = "SPEAKER_00";
      doc.segments[0].originalSpeaker = "SPEAKER_00";

      setEditorDocument(doc, "C:\\diarized.asrc.json");
      document.body.innerHTML = renderEditorPage();

      const card = document.querySelector(".segment-card") as HTMLElement;
      expect(card).not.toBeNull();

      const speakerRow = card.querySelector(".segment-speaker-row");
      expect(speakerRow).not.toBeNull();

      const speakerInput = card.querySelector('[data-field="speaker"]') as HTMLInputElement;
      expect(speakerInput).not.toBeNull();
      expect(speakerInput.value).toBe("SPEAKER_00");
    });

    it("Case ND-4: Mixed document -> only segments with speaker !== null render speaker row", () => {
      const doc = createSampleDocument(2);
      doc.segments[0].speaker = "SPEAKER_01";
      doc.segments[0].originalSpeaker = "SPEAKER_01";
      doc.segments[1].speaker = null;
      doc.segments[1].originalSpeaker = null;

      setEditorDocument(doc, "C:\\mixed.asrc.json");
      document.body.innerHTML = renderEditorPage();

      const cards = document.querySelectorAll(".segment-card");
      expect(cards.length).toBe(2);

      expect(cards[0].querySelector(".segment-speaker-row")).not.toBeNull();
      expect((cards[0].querySelector('[data-field="speaker"]') as HTMLInputElement).value).toBe("SPEAKER_01");

      expect(cards[1].querySelector(".segment-speaker-row")).toBeNull();
      expect(cards[1].querySelector('[data-field="speaker"]')).toBeNull();
    });

    it("Case ND-5: Event delegation and dirty tracking work correctly for speaker=null and speaker!==null", () => {
      const doc = createSampleDocument(2);
      doc.segments[0].speaker = "SPEAKER_01";
      doc.segments[0].originalSpeaker = "SPEAKER_01";
      doc.segments[1].speaker = null;
      doc.segments[1].originalSpeaker = null;

      setEditorDocument(doc, "C:\\test.asrc.json");
      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const cards = document.querySelectorAll(".segment-card");

      // 1. speaker=null セグメントの text を編集
      const textarea1 = cards[1].querySelector(".segment-text-input") as HTMLTextAreaElement;
      textarea1.value = "本文を書き換えました";
      textarea1.dispatchEvent(new Event("input", { bubbles: true }));

      expect(getEditorDocument()!.segments[1].text).toBe("本文を書き換えました");
      expect(getEditorDocument()!.segments[1].status).toBe("edited");
      expect(isEditorDirty()).toBe(true);

      // 2. speaker!==null セグメントの speaker を編集
      const speakerInput0 = cards[0].querySelector('[data-field="speaker"]') as HTMLInputElement;
      speakerInput0.value = "SPEAKER_CHANGED";
      speakerInput0.dispatchEvent(new Event("input", { bubbles: true }));

      expect(getEditorDocument()!.segments[0].speaker).toBe("SPEAKER_CHANGED");
      expect(getEditorDocument()!.segments[0].status).toBe("edited");
    });
  });

  // ---- Phase 2E: Side-by-Side (左右比較) Review UI Tests (Cases 2E-A to 2E-L) ----

  describe("Phase 2E: Side-by-Side (左右比較) Proposal Review UI", () => {
    it("Case 2E-A: 補正候補が存在する場合、補正前とLLM補正後の2カラム領域が存在する", () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];
      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: seg0.text,
        correctedText: "補正後の正本文テキストです。",
        evidence: [{ type: "dictionary", description: "標準用語辞書" }],
        explanation: "誤認識の修正",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop]]]));

      document.body.innerHTML = renderEditorPage();

      const colBefore = document.querySelector(".proposal-col-before");
      const colAfter = document.querySelector(".proposal-col-after");

      expect(colBefore).not.toBeNull();
      expect(colAfter).not.toBeNull();
      expect(colBefore?.querySelector(".proposal-col-title")?.textContent).toBe("補正前");
      expect(colAfter?.querySelector(".proposal-col-title")?.textContent).toBe("LLM補正後");
    });

    it("Case 2E-B: 左側に proposal.originalText、右側に proposal.correctedText が表示される", () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];
      seg0.text = "児童せいしん科の研究です";
      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: "児童せいしん科の研究です",
        correctedText: "児童精神科の研究です",
        evidence: [{ type: "dictionary" }],
        explanation: "用語補正",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop]]]));

      document.body.innerHTML = renderEditorPage();

      const textBefore = document.querySelector(".proposal-col-before .proposal-col-text")?.textContent;
      const textAfter = document.querySelector(".proposal-col-after .proposal-col-text")?.textContent;

      expect(textBefore).toBe("児童せいしん科の研究です");
      expect(textAfter).toBe("児童精神科の研究です");
    });

    it("Case 2E-C: segment.originalText と proposal.originalText が異なる場合でも、左側は厳格に proposal.originalText を表示する", () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];
      seg0.originalText = "ASR生の完全初期テキスト";
      seg0.text = "ユーザーが手動で途中修正したテキスト";

      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: "ユーザーが手動で途中修正したテキスト", // 補正要求時点のsnapshot
        correctedText: "ユーザーが手動で途中修正したテキスト（LLM補正）",
        evidence: [{ type: "context" }],
        explanation: "文脈補正",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop]]]));

      document.body.innerHTML = renderEditorPage();

      const beforeHtml = document.querySelector(".proposal-col-before .proposal-col-text")?.innerHTML;
      expect(beforeHtml).toBeDefined();
      expect(beforeHtml).not.toContain("ASR生の完全初期テキスト");
      expect(beforeHtml).toContain("ユーザーが手動で途中修正したテキスト");
    });

    it("Case 2E-D: 差分ハイライトで削除部分に <del class=\"diff-del\">、追加部分に <ins class=\"diff-ins\"> が付与され、変更箇所のみがマークアップされる", () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];
      seg0.text = "児童せいしん科の研究です";

      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: "児童せいしん科の研究です",
        correctedText: "児童精神科の研究です",
        evidence: [{ type: "dictionary" }],
        explanation: "テスト",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop]]]));

      document.body.innerHTML = renderEditorPage();

      const beforeCol = document.querySelector(".proposal-col-before .proposal-col-text");
      const afterCol = document.querySelector(".proposal-col-after .proposal-col-text");

      expect(beforeCol?.innerHTML).toContain('<del class="diff-del">せいしん</del>');
      expect(afterCol?.innerHTML).toContain('<ins class="diff-ins">精神</ins>');
      // 全文がdelやinsで囲まれていないこと
      expect(beforeCol?.innerHTML).toMatch(/^児童<del.*<\/del>科の研究です$/);
      expect(afterCol?.innerHTML).toMatch(/^児童<ins.*<\/ins>科の研究です$/);
    });

    it("Case 2E-E: HTML特殊文字が左右両方で厳格にエスケープされ、XSSを防ぐ", () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];
      seg0.text = "<script>alert('xss')</script>";

      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: "<script>alert('xss')</script>",
        correctedText: "<b>safe & clean</b>",
        evidence: [{ type: "context", description: "<dangerous & desc>" }],
        explanation: "<dangerous & explanation>",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop]]]));

      document.body.innerHTML = renderEditorPage();

      const cardHtml = document.querySelector(".proposal-card")?.innerHTML;
      expect(cardHtml).toBeDefined();
      expect(cardHtml).not.toContain("<script>");
      expect(cardHtml).not.toContain("<b>safe");
      expect(cardHtml).toContain("&lt;");
      expect(cardHtml).toContain("&gt;");
      expect(cardHtml).toContain("&amp;");
      expect(cardHtml).toContain("&lt;dangerous &amp; desc&gt;");
      expect(cardHtml).toContain("&lt;dangerous &amp; explanation&gt;");
    });

    it("Case 2E-F: 根拠バッジ（辞書・背景・文脈）と説明文が表示される", () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];
      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: seg0.text,
        correctedText: "補正後",
        evidence: [
          { type: "dictionary", sourceId: "dict-1", description: "医学辞書" },
          { type: "background", description: "講演概要" },
          { type: "context", description: "文脈整合性" },
        ],
        explanation: "総合的な補正",
        confidence: 0.92,
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop]]]));

      document.body.innerHTML = renderEditorPage();

      expect(document.querySelector(".evidence-badge-dictionary")?.textContent).toContain("辞書: 医学辞書");
      expect(document.querySelector(".evidence-badge-background")?.textContent).toContain("背景: 講演概要");
      expect(document.querySelector(".evidence-badge-context")?.textContent).toContain("文脈: 文脈整合性");
      expect(document.querySelector(".confidence-badge")?.textContent).toContain("信頼度: 92%");
      expect(document.querySelector(".proposal-explanation")?.textContent).toContain("総合的な補正");
    });

    it("Case 2E-G: 「採用」ボタンクリックで segment.text が更新され、同セグメントの全Proposalがクリアされる", async () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];
      seg0.text = "誤認識テキスト";

      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: "誤認識テキスト",
        correctedText: "正しく補正されたテキスト",
        evidence: [{ type: "dictionary" }],
        explanation: "採用テスト",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop]]]));

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const applyBtn = document.querySelector(".btn-apply-proposal") as HTMLButtonElement;
      expect(applyBtn).not.toBeNull();
      applyBtn.click();

      // ドキュメントの text が更新され status が edited になること
      const current = getEditorDocument()!;
      expect(current.segments[0].text).toBe("正しく補正されたテキスト");
      expect(current.segments[0].status).toBe("edited");

      // 同セグメントの提案がクリアされること
      expect(getActiveProposals().has(seg0.id)).toBe(false);

      // textarea の値が更新されていること
      const textarea = document.querySelector(".segment-text-input") as HTMLTextAreaElement;
      expect(textarea.value).toBe("正しく補正されたテキスト");
    });

    it("Case 2E-H: 「却下」ボタンクリックで対象Proposalのみが削除され、ドキュメントは変更されない", () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];
      seg0.text = "元の文章";

      const prop1: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: "元の文章",
        correctedText: "候補1の文章",
        evidence: [{ type: "context" }],
        explanation: "1",
      };
      const prop2: CorrectionProposal = {
        id: "prop-2",
        segmentId: seg0.id,
        originalText: "元の文章",
        correctedText: "候補2の文章",
        evidence: [{ type: "dictionary" }],
        explanation: "2",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop1, prop2]]]));

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const rejectBtns = document.querySelectorAll(".btn-reject-proposal");
      expect(rejectBtns.length).toBe(2);

      // 候補1を却下
      (rejectBtns[0] as HTMLButtonElement).click();

      // prop-1 だけが削除され、prop-2 は残る
      const remaining = getActiveProposals().get(seg0.id)!;
      expect(remaining.length).toBe(1);
      expect(remaining[0].id).toBe("prop-2");

      // ドキュメントの文章は不変
      expect(getEditorDocument()!.segments[0].text).toBe("元の文章");
    });

    it("Case 2E-I: Stale Proposal は「採用」ボタンが無効化され、警告メッセージが表示される", () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];
      seg0.text = "ユーザーが手動変更した最新文章";

      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: "過去の古い文章", // Stale!
        correctedText: "過去の古い文章（補正後）",
        evidence: [{ type: "context" }],
        explanation: "stale",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop]]]));

      document.body.innerHTML = renderEditorPage();

      const staleTag = document.querySelector(".proposal-stale-tag");
      expect(staleTag).not.toBeNull();
      expect(staleTag?.textContent).toContain("現在の正本文が変更されたため無効 (Stale)");

      const applyBtn = document.querySelector(".btn-apply-proposal") as HTMLButtonElement;
      expect(applyBtn.disabled).toBe(true);
    });

    it("Case 2E-J: speaker === null (話者分離なし) の場合でも左右比較UIが正常に表示される", () => {
      const doc = createSampleDocument(1);
      doc.segments[0].speaker = null;
      doc.segments[0].originalSpeaker = null;

      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: doc.segments[0].id,
        originalText: doc.segments[0].text,
        correctedText: "話者分離なし補正後",
        evidence: [{ type: "background" }],
        explanation: "no-diarization test",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[doc.segments[0].id, [prop]]]));

      document.body.innerHTML = renderEditorPage();

      // 話者欄は非表示
      expect(document.querySelector(".segment-speaker-row")).toBeNull();

      // 左右比較UIは存在
      expect(document.querySelector(".proposal-col-before")).not.toBeNull();
      expect(document.querySelector(".proposal-col-after")).not.toBeNull();
    });

    it("Case 2E-K: speaker !== null (話者分離あり) の場合でも左右比較UIが正常に表示される", () => {
      const doc = createSampleDocument(1);
      doc.segments[0].speaker = "SPEAKER_00";
      doc.segments[0].originalSpeaker = "SPEAKER_00";

      const prop: CorrectionProposal = {
        id: "prop-1",
        segmentId: doc.segments[0].id,
        originalText: doc.segments[0].text,
        correctedText: "話者分離あり補正後",
        evidence: [{ type: "dictionary" }],
        explanation: "diarization test",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[doc.segments[0].id, [prop]]]));

      document.body.innerHTML = renderEditorPage();

      // 話者欄が存在
      expect(document.querySelector(".segment-speaker-row")).not.toBeNull();

      // 左右比較UIが存在
      expect(document.querySelector(".proposal-col-before")).not.toBeNull();
      expect(document.querySelector(".proposal-col-after")).not.toBeNull();
    });

    it("Case 2E-L: 同一セグメントに複数Proposalが存在する場合、候補番号バッジ（候補 1/2, 候補 2/2）が表示される", () => {
      const doc = createSampleDocument(1);
      const seg0 = doc.segments[0];

      const prop1: CorrectionProposal = {
        id: "prop-1",
        segmentId: seg0.id,
        originalText: seg0.text,
        correctedText: "候補1テキスト",
        evidence: [{ type: "context" }],
        explanation: "1",
      };
      const prop2: CorrectionProposal = {
        id: "prop-2",
        segmentId: seg0.id,
        originalText: seg0.text,
        correctedText: "候補2テキスト",
        evidence: [{ type: "dictionary" }],
        explanation: "2",
      };
      setEditorDocument(doc, "C:\\test.asrc.json");
      setActiveProposalsForTest(new Map([[seg0.id, [prop1, prop2]]]));

      document.body.innerHTML = renderEditorPage();

      const cards = document.querySelectorAll(".proposal-card");
      expect(cards.length).toBe(2);

      const badges = document.querySelectorAll(".proposal-number-badge");
      expect(badges.length).toBe(2);
      expect(badges[0].textContent).toBe("候補 1/2");
      expect(badges[1].textContent).toBe("候補 2/2");
    });
  });

  describe("Phase 2F: LLM Correction Progress, Logical Cancellation & Clean Re-run", () => {
    it("Test I, L & O: エディター手動補正で進捗が表示され、全完了時に新Proposalで置換され再実行可能になる", async () => {
      const doc = createSampleDocument(2);
      setEditorDocument(doc, "C:\\test.asrc.json");

      const existingProp: CorrectionProposal = {
        id: "prop-old",
        segmentId: doc.segments[0].id,
        originalText: doc.segments[0].text,
        correctedText: "これはセグメント 1 の古い補正です。",
        evidence: [{ type: "context" }],
        explanation: "old",
      };
      setActiveProposalsForTest(new Map([[doc.segments[0].id, [existingProp]]]));

      const newProp: CorrectionProposal = {
        id: "prop-new",
        segmentId: doc.segments[0].id,
        originalText: doc.segments[0].text,
        correctedText: "これはセグメント 1 の新しい補正です。",
        evidence: [{ type: "dictionary" }],
        explanation: "new",
      };

      const mockProvider: any = {
        correct: async (_req: any, onProgress?: any) => {
          if (onProgress) {
            onProgress({
              phase: "running",
              currentChunk: 1,
              completedChunks: 1,
              totalChunks: 1,
              completedSegments: 2,
              totalSegments: 2,
              segmentStart: 1,
              segmentEnd: 2,
              percentage: 100,
            });
          }
          return [newProp];
        },
      };
      setCorrectionProviderForTest(mockProvider);

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const btnCard = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;
      btnCard.click();
      await vi.waitFor(() => {
        expect(getActiveProposals().get(doc.segments[0].id)![0].id).toBe("prop-new");
      });

      // UIがリセットされ再実行可能
      expect(btnCard.disabled).toBe(false);
      expect(btnCard.textContent).toBe("強め補正");
    });

    it("Test G, H, I: キャンセル時に既存Proposalが完全維持され、UIが即座に復帰し再実行可能になる", async () => {
      const doc = createSampleDocument(2);
      setEditorDocument(doc, "C:\\test.asrc.json");

      const existingProp: CorrectionProposal = {
        id: "prop-preserved",
        segmentId: doc.segments[0].id,
        originalText: doc.segments[0].text,
        correctedText: "これはセグメント 1 の保持される補正です。",
        evidence: [{ type: "context" }],
        explanation: "preserved",
      };
      setActiveProposalsForTest(new Map([[doc.segments[0].id, [existingProp]]]));

      let resolveSlowCall: (props: CorrectionProposal[]) => void;
      const slowProvider: any = {
        correct: async () => {
          return new Promise((resolve) => {
            resolveSlowCall = resolve;
          });
        },
      };
      setCorrectionProviderForTest(slowProvider);

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const btnCard = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;

      // 補正開始
      btnCard.click();
      expect(btnCard.disabled).toBe(true);
      const btnCancel = document.querySelector<HTMLButtonElement>(".btn-segment-llm-cancel")!;
      expect(btnCancel).not.toBeNull();

      // キャンセル実行
      btnCancel.click();

      // UIが即座に復帰
      expect(btnCard.disabled).toBe(false);
      expect(document.querySelector(".btn-segment-llm-cancel")).toBeNull();

      // 既存提案が100%維持
      expect(getActiveProposals().get(doc.segments[0].id)![0].id).toBe("prop-preserved");

      // 遅延応答が後から到着しても破棄され既存提案を破壊しない
      resolveSlowCall!([
        {
          id: "prop-stale-discarded",
          segmentId: doc.segments[0].id,
          originalText: doc.segments[0].text,
          correctedText: "これはセグメント 1 の破棄される提案です。",
          evidence: [{ type: "context" }],
          explanation: "discarded",
        },
      ]);
      await Promise.resolve();
      await Promise.resolve();

      expect(getActiveProposals().get(doc.segments[0].id)![0].id).toBe("prop-preserved");
    });

    it("Test J & M: エラー発生時に既存Proposalが維持され、UIが復帰し再実行可能になる", async () => {
      const doc = createSampleDocument(1);
      setEditorDocument(doc, "C:\\test.asrc.json");

      const existingProp: CorrectionProposal = {
        id: "prop-safe",
        segmentId: doc.segments[0].id,
        originalText: doc.segments[0].text,
        correctedText: "これはセグメント 1 の安全な補正です。",
        evidence: [{ type: "context" }],
        explanation: "safe",
      };
      setActiveProposalsForTest(new Map([[doc.segments[0].id, [existingProp]]]));

      const errorProvider: any = {
        correct: async () => {
          throw new Error("Ollama connection timeout");
        },
      };
      setCorrectionProviderForTest(errorProvider);

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const btnCard = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;
      btnCard.click();

      await vi.waitFor(() => {
        expect(btnCard.disabled).toBe(false);
      });

      // 既存提案が維持されている
      expect(getActiveProposals().get(doc.segments[0].id)![0].id).toBe("prop-safe");
    });

    it("Test N: Run A キャンセル → Run B 開始 → Run A 遅延応答が Run B の状態を汚染しない", async () => {
      const doc = createSampleDocument(1);
      setEditorDocument(doc, "C:\\test.asrc.json");

      let resolveRunA: (props: CorrectionProposal[]) => void;
      let resolveRunB: (props: CorrectionProposal[]) => void;
      let callCount = 0;

      const stagedProvider: any = {
        correct: async () => {
          callCount++;
          if (callCount === 1) {
            return new Promise((resolve) => {
              resolveRunA = resolve;
            });
          } else {
            return new Promise((resolve) => {
              resolveRunB = resolve;
            });
          }
        },
      };
      setCorrectionProviderForTest(stagedProvider);

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const btnCard = document.querySelector<HTMLButtonElement>(".btn-segment-llm-stronger")!;

      // Run A 開始
      btnCard.click();
      expect(callCount).toBe(1);

      // Run A キャンセル
      const btnCancel = document.querySelector<HTMLButtonElement>(".btn-segment-llm-cancel")!;
      btnCancel.click();

      // Run B 開始
      btnCard.click();
      expect(callCount).toBe(2);

      // Run A の遅延応答が到着
      resolveRunA!([
        {
          id: "prop-run-a",
          segmentId: doc.segments[0].id,
          originalText: doc.segments[0].text,
          correctedText: "これはセグメント 1 の Run A テキストです。",
          evidence: [{ type: "context" }],
          explanation: "Run A",
        },
      ]);
      await Promise.resolve();

      // Run B の応答が到着
      resolveRunB!([
        {
          id: "prop-run-b",
          segmentId: doc.segments[0].id,
          originalText: doc.segments[0].text,
          correctedText: "これはセグメント 1 の Run B テキストです。",
          evidence: [{ type: "context" }],
          explanation: "Run B",
        },
      ]);

      await vi.waitFor(() => {
        expect(getActiveProposals().get(doc.segments[0].id)![0].id).toBe("prop-run-b");
      });
    });

    it("未対応Provider（api / cli / cli:dsh / unknown:foo）が選択されている場合はリクエスト送信・正本変更を行わず案内ダイアログを出して停止する", async () => {
      for (const providerId of ["api", "cli", "cli:dsh", "unknown:foo"]) {
        const doc = createSampleDocument(1);
        const originalText = doc.segments[0].text;
        setEditorDocument(doc, "C:\\test.asrc.json");
        setActiveProposalsForTest(new Map());
        setCorrectionProviderForTest(null);

        const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue();
        const mockInvoke = vi.fn(async (cmd: string) => {
          if (cmd === "load_api_settings") {
            return {
              providers: { ollama: { base_url: "http://localhost:11434", default_model: "gemma3:4b" } },
              correction_provider: providerId,
              correction_model: providerId.includes(":") ? "custom-model" : "",
            };
          }
          throw new Error(`Unexpected command call: ${cmd}`);
        });
        setEditorInvoke(mockInvoke as any);

        document.body.innerHTML = renderEditorPage();
        bindEditorEvents();

        try {
          await runLlmCorrection();

          expect(mockInvoke).toHaveBeenCalledTimes(1);
          expect(mockInvoke).toHaveBeenCalledWith("load_api_settings");
          expect(dialogSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              title: "未対応の補正Provider",
              type: "info",
            }),
          );
          expect(doc.segments[0].text).toBe(originalText);
          expect(getActiveProposals().size).toBe(0);
        } finally {
          setEditorInvoke(null);
        }
      }
    });

    it.each(["cli:antigravity", "cli:codex", "api:openai", "api:anthropic"] as const)(
      "正本編集の手動補正が %s 設定時に call_correction_llm 経由で提案を取得する",
      async (providerId) => {
        const doc = createSampleDocument(1);
        const seg = doc.segments[0];
        setEditorDocument(doc, "C:\\test.asrc.json");
        setActiveProposalsForTest(new Map());
        setCorrectionProviderForTest(null);

        const storageKey = providerId.startsWith("api:") ? providerId.slice(4) : providerId;
        const mockInvoke = vi.fn(async (cmd: string) => {
          if (cmd === "load_api_settings") {
            return {
              providers: {
                [storageKey]: { options: { reasoning_effort: "high" } },
              },
              correction_provider: providerId,
              correction_model: "test-model",
            };
          }
          if (cmd === "read_correction_context_files") {
            return {
              dictionary_content: null,
              background_content: null,
            };
          }
          if (cmd === "call_correction_llm") {
            return {
              content: JSON.stringify({
                proposals: [
                  {
                    segmentId: seg.id,
                    originalText: seg.text,
                    correctedText: "これはセグメント 1 の手動補正済みテキストです。",
                    evidence: [{ type: "context" }],
                    explanation: "test",
                  },
                ],
              }),
            };
          }
          throw new Error(`Unexpected command call: ${cmd}`);
        });
        setEditorInvoke(mockInvoke as any);
        document.body.innerHTML = renderEditorPage();
        bindEditorEvents();

        try {
          await runLlmCorrection();
          expect(mockInvoke).toHaveBeenCalledWith("call_correction_llm", {
            input: expect.objectContaining({
              providerId,
              model: "test-model",
              reasoningEffort: "high",
            }),
          });
          expect(getActiveProposals().get(seg.id)?.[0]?.correctedText).toBe(
            "これはセグメント 1 の手動補正済みテキストです。",
          );
        } finally {
          setEditorInvoke(null);
        }
      },
    );

    it("すべて採用 / すべて却下ボタンで一括反映・一括破棄でき、Stale候補がある場合はスキップ件数通知とバー残存表示が行われる", async () => {
      const doc = createSampleDocument(2);
      const seg0 = doc.segments[0];
      const seg1 = doc.segments[1];
      setEditorDocument(doc, "C:\\dialogue01_part02.asrc.json");

      const validProp0: CorrectionProposal = {
        id: "p0-valid",
        segmentId: seg0.id,
        originalText: seg0.text,
        correctedText: "これはセグメント 1 の一括補正後テキストです。",
        evidence: [{ type: "context" }],
        explanation: "test0",
      };
      const altProp0: CorrectionProposal = {
        id: "p0-alt",
        segmentId: seg0.id,
        originalText: seg0.text,
        correctedText: "これはセグメント 1 の別案テキストです。",
        evidence: [{ type: "context" }],
        explanation: "test0-alt",
      };
      const validProp1: CorrectionProposal = {
        id: "p1-valid",
        segmentId: seg1.id,
        originalText: seg1.text,
        correctedText: "これはセグメント 2 の一括補正後テキストです。",
        evidence: [{ type: "context" }],
        explanation: "test1",
      };

      setActiveProposalsForTest(
        new Map([
          [seg0.id, [validProp0, altProp0]],
          [seg1.id, [validProp1]],
        ]),
      );

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const bar = document.getElementById("editorBulkProposalsBar") as HTMLElement;
      const countEl = document.getElementById("editorBulkProposalsCount") as HTMLElement;
      expect(bar.style.display).not.toBe("none");
      expect(countEl.textContent).toContain("3件");

      (document.getElementById("btnEditorAcceptAllProposals") as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r, 10));

      expect(getEditorDocument()!.segments[0].text).toBe("これはセグメント 1 の一括補正後テキストです。");
      expect(getEditorDocument()!.segments[1].text).toBe("これはセグメント 2 の一括補正後テキストです。");
      expect(getActiveProposals().size).toBe(0);
      expect(isEditorDirty()).toBe(true);
      expect(bar.style.display).toBe("none");

      // Stale 候補混在時はスキップしてバーを残し通知する
      const staleProp0: CorrectionProposal = {
        id: "p0-stale",
        segmentId: seg0.id,
        originalText: "一致しない古い原文テキスト",
        correctedText: "これは反映されないはず",
        evidence: [{ type: "context" }],
        explanation: "stale",
      };
      setActiveProposalsForTest(new Map([[seg0.id, [staleProp0]]]));
      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue();
      (document.getElementById("btnEditorAcceptAllProposals") as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r, 10));

      expect(dialogSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "一括採用の結果",
          type: "info",
        }),
      );
      expect(getActiveProposals().size).toBe(1);
      expect((document.getElementById("editorBulkProposalsBar") as HTMLElement).style.display).not.toBe("none");

      // すべて却下で即時に全候補とバーが消える
      (document.getElementById("btnEditorRejectAllProposals") as HTMLButtonElement).click();
      expect(getActiveProposals().size).toBe(0);
      expect((document.getElementById("editorBulkProposalsBar") as HTMLElement).style.display).toBe("none");

      const builtinFs = (globalThis as any).process?.getBuiltinModule?.("fs") as {
        readFileSync: (path: string, encoding: string) => string;
      };
      const cssText = builtinFs.readFileSync("src/styles.css", "utf8");
      expect(cssText).toMatch(/\.editor-container\s*\{[\s\S]*?flex:\s*0\s+0\s+auto;[\s\S]*?padding:\s*24px\s+24px\s+64px;/);
      expect(cssText).toMatch(/\.editor-header-right\s+\.btn\s*\{[\s\S]*?min-width:\s*0[\s\S]*?white-space:\s*nowrap/);
      expect(cssText).toMatch(/\.proposal-actions\s+\.btn-sm\s*\{[\s\S]*?white-space:\s*nowrap/);
    });

    it("ヘッダーに一括LLM補正ボタンがなく、各カードに強め補正・控えめ補正の2択ボタンがあり、対象セグメントのみ部分更新し他セグメントの提案を保持する", async () => {
      const doc = createSampleDocument(2);
      const seg0 = doc.segments[0];
      const seg1 = doc.segments[1];
      setEditorDocument(doc, "C:\\test.asrc.json");

      const existingSeg1Prop: CorrectionProposal = {
        id: "seg1-existing",
        segmentId: seg1.id,
        originalText: seg1.text,
        correctedText: "これはセグメント 2 の既存候補です。",
        evidence: [{ type: "context" }],
        explanation: "existing",
      };
      setActiveProposalsForTest(new Map([[seg1.id, [existingSeg1Prop]]]));
      setCorrectionProviderForTest(null);

      const sentPayloads: any[] = [];
      const mockInvoke = vi.fn(async (cmd: string, args?: any) => {
        if (cmd === "load_api_settings") {
          return {
            providers: {},
            correction_provider: "cli:codex",
            correction_model: "gpt-6-luna",
            correction_mode: "standard",
          };
        }
        if (cmd === "read_correction_context_files") {
          return { dictionary_content: null, background_content: null };
        }
        if (cmd === "call_correction_llm") {
          sentPayloads.push(args.input);
          const isStronger = sentPayloads.length === 1;
          return {
            content: JSON.stringify({
              proposals: [
                {
                  segmentId: seg0.id,
                  originalText: seg0.text,
                  correctedText: isStronger
                    ? "これはセグメント 1 の強め補正後テキストです。"
                    : "これはセグメント 1 の控えめ補正後テキストです。",
                  evidence: [{ type: "context" }],
                  explanation: isStronger ? "stronger" : "gentler",
                },
              ],
            }),
          };
        }
        throw new Error(`Unexpected command: ${cmd}`);
      });
      setEditorInvoke(mockInvoke as any);

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      try {
        expect(document.getElementById("btnEditorLlmCorrection")).toBeNull();
        expect(document.getElementById("btnEditorCancelCorrection")).toBeNull();

        const strongerBtn = document.querySelector<HTMLButtonElement>(
          `.btn-segment-llm-stronger[data-segment-id="${seg0.id}"]`,
        )!;
        const gentlerBtn = document.querySelector<HTMLButtonElement>(
          `.btn-segment-llm-gentler[data-segment-id="${seg0.id}"]`,
        )!;
        expect(strongerBtn).not.toBeNull();
        expect(gentlerBtn).not.toBeNull();

        // 1. 強め補正 (standard -> moderate)
        strongerBtn.click();
        await vi.waitFor(() => {
          expect(getActiveProposals().get(seg0.id)?.[0]?.explanation).toBe("stronger");
        });
        expect(sentPayloads[0].messages[0].content).toContain("moderate");
        expect(sentPayloads[0].messages[0].content).toContain("強め補正");
        // seg1 の既存提案は破壊されない
        expect(getActiveProposals().get(seg1.id)?.[0]?.id).toBe("seg1-existing");
        expect(document.getElementById("editorBulkProposalsCount")?.textContent).toContain("2件");

        // 2. 控えめ補正 (standard -> conservative)
        gentlerBtn.click();
        await vi.waitFor(() => {
          expect(getActiveProposals().get(seg0.id)?.[0]?.explanation).toBe("gentler");
        });
        expect(sentPayloads[1].messages[0].content).toContain("conservative");
        expect(sentPayloads[1].messages[0].content).toContain("控えめ補正");
        expect(getActiveProposals().get(seg1.id)?.[0]?.id).toBe("seg1-existing");
      } finally {
        setEditorInvoke(null);
      }
    });
  });

  describe("Feature 19: 3-column compare editor", () => {
    it("renders 3 columns (engine1, engine2, merged), unaligned section, and whole-text block, and resets to 1 column when compareContext is omitted", () => {
      document.body.innerHTML = '<div id="page-editor"></div>';
      bindEditorEvents();
      const doc = createSampleDocument(1);
      doc.segments[0].text = "統合テキスト";
      const container = document.getElementById("page-editor")!;

      setEditorDocument(doc, null, null, {
        engine1Label: "エンジン1 (Kotoba Whisper)",
        engine2Label: "エンジン2 (ReazonSpeech)",
        mergedLabel: "統合",
        anchorEngineIndex: 1,
        rowsBySegmentId: {
          "seg-000001": { engine1Text: "エンジン1テキスト", engine2Text: "エンジン2テキスト" },
        },
        unalignedPartnerSegments: [
          { engineIndex: 2, start: 5, end: 7, text: "未一致テキスト" },
        ],
        engine2WholeText: "全体参照テキスト",
      });
      renderEditor();

      expect(container.querySelector(".editor-container.editor-compare-3col")).not.toBeNull();
      expect(document.getElementById("editorCompareHeader")?.textContent).toContain("エンジン1 (Kotoba Whisper)");
      expect(document.getElementById("editorCompareHeader")?.textContent).toContain("エンジン2 (ReazonSpeech)");
      expect(document.getElementById("editorCompareHeader")?.textContent).toContain("統合");
      expect(document.getElementById("editorCompareWholeText")?.textContent).toContain("全体参照テキスト");
      expect(document.getElementById("editorCompareUnaligned")?.textContent).toContain("未一致テキスト");

      const card = container.querySelector('.segment-card[data-segment-id="seg-000001"]')!;
      expect(card.querySelector('[data-col="engine1"] .segment-compare-source')?.textContent).toBe("エンジン1テキスト");
      expect(card.querySelector('[data-col="engine2"] .segment-compare-source')?.textContent).toBe("エンジン2テキスト");
      const textarea = card.querySelector<HTMLTextAreaElement>('[data-col="merged"] textarea[data-field="text"]')!;
      expect(textarea.value).toBe("統合テキスト");

      textarea.value = "手動編集後の統合テキスト";
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      expect(getEditorDocument()?.segments[0].text).toBe("手動編集後の統合テキスト");
      expect(isEditorDirty()).toBe(true);

      // Reset to 1-column when loading without compareContext
      setEditorDocument(doc, null);
      renderEditor();
      expect(getEditorCompareContext()).toBeNull();
      expect(container.querySelector(".editor-container.editor-compare-3col")).toBeNull();
      expect(document.getElementById("editorCompareHeader")).toBeNull();
      expect(container.querySelector(".segment-compare-3col-grid")).toBeNull();

      // Clean up
      setEditorDocument(null);
      expect(getEditorCompareContext()).toBeNull();
    });

    it("renders color-coded diff proposals (diff-del / diff-ins) and bulk bar inside 3-column merged column and applies on accept", () => {
      document.body.innerHTML = '<div id="page-editor"></div>';
      bindEditorEvents();
      const doc = createSampleDocument(1);
      doc.segments[0].text = "私敗人のよう";
      doc.segments[0].originalText = "私敗人のよう";

      const proposalsMap = new Map<string, CorrectionProposal[]>([
        [
          "seg-000001",
          [
            {
              id: "compare-prop-seg-000001",
              segmentId: "seg-000001",
              originalText: "私敗人のよう",
              correctedText: "私、廃人のよう",
              evidence: [{ type: "context", description: "2エンジン比較LLM補正" }],
              explanation: "2エンジン比較と前後文脈に基づくLLM補正候補",
            },
          ],
        ],
      ]);

      setEditorDocumentWithProposals(doc, proposalsMap, null, {
        engine1Label: "エンジン1 (Kotoba Whisper)",
        engine2Label: "エンジン2 (ReazonSpeech)",
        mergedLabel: "統合",
        anchorEngineIndex: 1,
        rowsBySegmentId: {
          "seg-000001": { engine1Text: "私敗人のよう", engine2Text: "私俳人のよう" },
        },
      });
      renderEditor();

      const mergedCol = document.querySelector('.segment-card[data-segment-id="seg-000001"] [data-col="merged"]')!;
      expect(mergedCol.querySelector("del.diff-del")?.textContent).toContain("敗");
      expect(mergedCol.querySelector("ins.diff-ins")?.textContent).toContain("廃");
      expect(document.getElementById("editorBulkProposalsBar")).not.toBeNull();

      const acceptBtn = mergedCol.querySelector<HTMLButtonElement>(".btn-apply-proposal")!;
      acceptBtn.click();
      expect(getEditorDocument()?.segments[0].text).toBe("私、廃人のよう");

      setEditorDocument(null);
    });

    it("Feature 22: shows adopt-timestamp button when engine2 timestamps differ and updates start/end and dirty state on click", () => {
      document.body.innerHTML = '<div id="page-editor"></div>';
      bindEditorEvents();
      const doc = createSampleDocument(1);
      doc.segments[0].start = 1.0;
      doc.segments[0].end = 4.0;

      setEditorDocument(doc, "C:\\saved.asrc.json", null, {
        engine1Label: "エンジン1 (Kotoba Whisper)",
        engine2Label: "エンジン2 (ReazonSpeech)",
        mergedLabel: "統合",
        anchorEngineIndex: 1,
        rowsBySegmentId: {
          "seg-000001": {
            engine1Text: "発話1",
            engine2Text: "発話2",
            engine1Start: 1.0,
            engine1End: 4.0,
            engine2Start: 1.2,
            engine2End: 4.5,
          },
        },
      });
      renderEditor();

      expect(isEditorDirty()).toBe(false);
      const adoptBtn = document.querySelector<HTMLButtonElement>(
        '.segment-card[data-segment-id="seg-000001"] [data-col="engine2"] .btn-adopt-compare-timestamp'
      )!;
      expect(adoptBtn).not.toBeNull();
      adoptBtn.click();

      expect(getEditorDocument()?.segments[0].start).toBe(1.2);
      expect(getEditorDocument()?.segments[0].end).toBe(4.5);
      expect(isEditorDirty()).toBe(true);
      expect(
        document.querySelector(
          '.segment-card[data-segment-id="seg-000001"] [data-col="engine2"] .btn-adopt-compare-timestamp'
        )
      ).toBeNull();

      setEditorDocument(null);
    });

    it("Feature 23: renders correction history (diff-del / diff-ins) for pre-applied text and reverts to originalText on click", () => {
      document.body.innerHTML = '<div id="page-editor"></div>';
      bindEditorEvents();
      const doc = createSampleDocument(1);
      doc.segments[0].originalText = "私敗人のよう";
      doc.segments[0].text = "私、廃人のよう";
      doc.segments[0].status = "edited";

      setEditorDocument(doc, null, null, {
        engine1Label: "エンジン1 (Kotoba Whisper)",
        engine2Label: "エンジン2 (ReazonSpeech)",
        mergedLabel: "統合",
        anchorEngineIndex: 1,
        rowsBySegmentId: {
          "seg-000001": { engine1Text: "私敗人のよう", engine2Text: "私俳人のよう" },
        },
      });
      renderEditor();

      const mergedCol = document.querySelector('.segment-card[data-segment-id="seg-000001"] [data-col="merged"]')!;
      const textarea = mergedCol.querySelector<HTMLTextAreaElement>('textarea[data-field="text"]')!;
      expect(textarea.value).toBe("私、廃人のよう");

      const historyBox = mergedCol.querySelector(".correction-history-box")!;
      expect(historyBox).not.toBeNull();
      expect(historyBox.textContent).toContain("補正履歴");
      expect(historyBox.querySelector("del.diff-del")?.textContent).toContain("敗");
      expect(historyBox.querySelector("ins.diff-ins")?.textContent).toContain("廃");
      expect(mergedCol.querySelector(".proposal-card")).toBeNull();

      const revertBtn = historyBox.querySelector<HTMLButtonElement>(".btn-revert-to-original")!;
      revertBtn.click();

      expect(getEditorDocument()?.segments[0].text).toBe("私敗人のよう");
      expect(getEditorDocument()?.segments[0].status).toBe("raw");
      expect(document.querySelector('.segment-card[data-segment-id="seg-000001"] .correction-history-box')).toBeNull();

      setEditorDocument(null);
    });

    it("Feature 24: renders Output Settings panel in editor and exports selected formats atomically with overwrite check", async () => {
      const { resetOutputSettingsStateForTest, setOutputSettingsState } = await import("./output-settings-panel");
      resetOutputSettingsStateForTest();
      setOutputSettingsState({
        outputPath: "C:\\Exports",
        customBaseName: "edited_out",
        formats: ["txt", "srt"],
      });

      document.body.innerHTML = '<div id="page-editor"></div>';
      const doc = createSampleDocument(1);
      doc.segments[0].text = "編集済み本文";

      const invokeMock = vi.fn(async (cmd: string): Promise<unknown> => {
        if (cmd === "resolve_output_directory") return "C:\\Exports";
        if (cmd === "check_existing_output_files") return [];
        if (cmd === "save_text_file") return null;
        if (cmd === "commit_staged_output_files") return null;
        return null;
      });
      setEditorInvoke(invokeMock as any);
      const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue(undefined);

      setEditorDocument(doc, null);
      renderEditor();

      const exportBtn = document.getElementById("editor_exportFormattedBtn") as HTMLButtonElement | null;
      expect(exportBtn).not.toBeNull();
      exportBtn!.click();

      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith(
          "commit_staged_output_files",
          expect.objectContaining({
            allowOverwrite: false,
            files: expect.arrayContaining([
              expect.objectContaining({
                tempPath: expect.stringContaining(".tmp-"),
                finalPath: "C:\\Exports\\edited_out.txt",
              }),
              expect.objectContaining({
                tempPath: expect.stringContaining(".tmp-"),
                finalPath: "C:\\Exports\\edited_out.srt",
              }),
            ]),
          }),
        );
      });

      // Overwrite declined -> aborts before save_text_file / commit_staged_output_files
      invokeMock.mockClear();
      invokeMock.mockImplementation(async (cmd: string) => {
        if (cmd === "resolve_output_directory") return "C:\\Exports";
        if (cmd === "check_existing_output_files") return ["edited_out.txt"];
        return null;
      });
      const confirmSpy = vi.spyOn(statusModule, "showAppConfirm").mockResolvedValue(false);
      exportBtn!.click();
      await vi.waitFor(() => {
        expect(confirmSpy).toHaveBeenCalled();
      });
      expect(invokeMock).not.toHaveBeenCalledWith("save_text_file", expect.anything());
      expect(invokeMock).not.toHaveBeenCalledWith("commit_staged_output_files", expect.anything());

      dialogSpy.mockRestore();
      confirmSpy.mockRestore();
      setEditorInvoke(null);
      setEditorDocument(null);
      resetOutputSettingsStateForTest();
    });

    it("uses both engine names in preview and export filenames when compareContext.outputEngineToken is present, and single engine when absent", async () => {
      const { resetOutputSettingsStateForTest, setOutputSettingsState } = await import("./output-settings-panel");
      document.body.innerHTML = `<div id="page-editor"></div>`;
      resetOutputSettingsStateForTest();
      setOutputSettingsState({
        outputPath: "C:\\Exports",
        customBaseName: "",
        includeDate: false,
        includeEngine: true,
        includeMode: true,
        formats: ["txt"],
      });

      const doc = createSampleDocument(1);
      doc.mediaFileName = "psychiatric-terminology.wav";
      doc.sourceEngine = "local:kotoba-whisper";

      const invokeMock = vi.fn(async (cmd: string) => {
        if (cmd === "resolve_output_directory") return "C:\\Exports";
        if (cmd === "check_existing_output_files") return [];
        if (cmd === "save_text_file") return null;
        if (cmd === "commit_staged_output_files") return null;
        return null;
      });
      setEditorInvoke(invokeMock as any);
      const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue(undefined);

      // 1. 2エンジン compareContext あり -> 両エンジン名がプレビューと書き出しファイル名に反映
      setEditorDocument(doc, null, null, {
        engine1Label: "エンジン1 (Kotoba Whisper v2.0)",
        engine2Label: "エンジン2 (ReazonSpeech v2.0)",
        mergedLabel: "統合",
        anchorEngineIndex: 1,
        outputEngineToken: "kotoba-whisper+reazonspeech",
        rowsBySegmentId: {},
      });
      renderEditor();
      const resolvedEl = document.getElementById("editor_outputFileNameResolved") as HTMLElement;
      expect(resolvedEl.textContent).toBe("psychiatric-terminology_kotoba-whisper+reazonspeech_raw");

      const exportBtn = document.getElementById("editor_exportFormattedBtn") as HTMLButtonElement;
      exportBtn.click();
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith(
          "commit_staged_output_files",
          expect.objectContaining({
            files: [
              expect.objectContaining({
                finalPath: "C:\\Exports\\psychiatric-terminology_kotoba-whisper+reazonspeech_raw.txt",
              }),
            ],
          }),
        );
      });

      // 2. 1エンジン (compareContext なし) -> local: プレフィックス除去済みの単一エンジン名
      setEditorDocument(doc, null);
      renderEditor();
      expect((document.getElementById("editor_outputFileNameResolved") as HTMLElement).textContent).toBe(
        "psychiatric-terminology_kotoba-whisper_raw",
      );

      dialogSpy.mockRestore();
      setEditorInvoke(null);
      setEditorDocument(null);
      resetOutputSettingsStateForTest();
    });
  });

  describe("Feature 26: Compare Hints in Segment Correction & Context Consistency Check", () => {
    it("runSegmentLlmCorrection passes compareHints built from currentCompareContext", async () => {
      const doc = createSampleDocument(3);
      doc.segments[0].text = "あってもあれか";
      doc.segments[1].text = "また会う。";
      doc.segments[1].originalText = "またおう";
      doc.segments[2].text = "あれだよね？";

      setEditorDocumentWithProposals(doc, new Map(), null, {
        engine1Label: "Kotoba Whisper v2.0",
        engine2Label: "ReazonSpeech v2.0",
        mergedLabel: "統合",
        anchorEngineIndex: 1,
        rowsBySegmentId: {
          [doc.segments[0].id]: { engine1Text: "あってもあれか", engine2Text: "あっでも俺か。" },
          [doc.segments[1].id]: { engine1Text: "またおう", engine2Text: "まだ。" },
          [doc.segments[2].id]: { engine1Text: "あれだよね?", engine2Text: "あれだよね。" },
        },
      });

      const correctMock = vi.fn().mockResolvedValue([
        {
          id: "prop-ctx-fix",
          segmentId: doc.segments[1].id,
          originalText: "また会う。",
          correctedText: "まだ。",
          evidence: [{ type: "context" as const }],
          explanation: "前後文脈とエンジン2候補に一致",
        },
      ]);
      setCorrectionProviderForTest({ correct: correctMock });

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const btn = document.querySelectorAll<HTMLButtonElement>(".btn-segment-llm-stronger")[1];
      btn.click();

      await vi.waitFor(() => {
        expect(correctMock).toHaveBeenCalledTimes(1);
      });

      const req = correctMock.mock.calls[0][0];
      expect(req.compareHints?.[doc.segments[1].id]).toEqual({
        engine1Label: "Kotoba Whisper v2.0",
        engine1Text: "またおう",
        engine2Label: "ReazonSpeech v2.0",
        engine2Text: "まだ。",
      });
      expect(getActiveProposals().get(doc.segments[1].id)?.[0]?.correctedText).toBe("まだ。");

      setCorrectionProviderForTest(null);
      setEditorDocument(null);
    });

    it("#btnEditorContextCheck runs context check, adds adoptable proposals, preserves manual proposals, and skips stale edits", async () => {
      const doc = createSampleDocument(2);
      doc.segments[0].text = "また会う。";
      doc.segments[1].text = "変更前の文";

      const manualProp: CorrectionProposal = {
        id: "manual-1",
        segmentId: doc.segments[0].id,
        originalText: "また会う。",
        correctedText: "別の手動候補",
        evidence: [{ type: "dictionary" }],
        explanation: "辞書",
      };
      setEditorDocumentWithProposals(doc, new Map([[doc.segments[0].id, [manualProp]]]), null);

      setContextCheckRunnerForTest(async () => {
        // Simulate user editing segment 2 in-flight -> should be skipped as stale
        getEditorDocument()!.segments[1].text = "ユーザーが編集済み";
        return [
          {
            segmentId: doc.segments[0].id,
            suggestedText: "まだ。",
            reason: "会話の流れに反するため修正",
          },
          {
            segmentId: doc.segments[1].id,
            suggestedText: "古い提案",
            reason: "stale",
          },
        ];
      });

      document.body.innerHTML = renderEditorPage();
      bindEditorEvents();

      const checkBtn = document.getElementById("btnEditorContextCheck") as HTMLButtonElement;
      expect(checkBtn).toBeTruthy();
      checkBtn.click();

      await vi.waitFor(() => {
        const list = getActiveProposals().get(doc.segments[0].id) || [];
        expect(list.some((p) => p.evidence.some((e) => e.sourceId === "context-check"))).toBe(true);
      });

      const seg0Props = getActiveProposals().get(doc.segments[0].id)!;
      expect(seg0Props).toHaveLength(2);
      expect(seg0Props[0].id).toBe("manual-1");
      expect(seg0Props[1].correctedText).toBe("まだ。");
      expect(seg0Props[1].explanation).toBe("会話の流れに反するため修正");
      // Stale segment 1 issue was skipped
      expect(getActiveProposals().get(doc.segments[1].id)).toBeUndefined();

      // 0 issues case preserves existing proposals and shows info dialog
      const dialogSpy = vi.spyOn(statusModule, "showAppDialog").mockResolvedValue();
      setContextCheckRunnerForTest(async () => []);
      checkBtn.click();
      await vi.waitFor(() => {
        expect(dialogSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            title: "文脈チェック完了",
          }),
        );
      });
      expect(getActiveProposals().get(doc.segments[0].id)).toHaveLength(2);

      dialogSpy.mockRestore();
      setContextCheckRunnerForTest(null);
      setEditorDocument(null);
    });
  });
});



