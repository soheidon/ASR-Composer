import { open as openTauriDialog, save as saveTauriDialog } from "@tauri-apps/plugin-dialog";
import {
  deriveSegmentStatus,
  isDocumentDirty,
  type TranscriptDocument,
  type TranscriptSegment,
} from "./transcript";
import { showAppConfirm, showAppDialog } from "./status";
import { escapeHtml } from "./docker";
import {
  applyProposal,
  rejectProposal,
  validateProposal,
  renderSideBySideDiff,
  cloneTranscriptDocument,
  escapeAttr,
  runCorrectionForDocument,
  formatCorrectionProgress,
  adjustCorrectionMode,
  type CorrectionAdjustmentDirection,
  type CorrectionCompareHint,
  type CorrectionProposal,
  type CorrectionProvider,
  type CorrectionDictionaryEntry,
  type CorrectionContext,
  type CorrectionMode,
} from "./correction";
import { OllamaCorrectionProvider } from "./ollama-provider";
import { resolveCorrectionProviderDetailed } from "./correction-settings";
import { loadCorrectionContext } from "./correction-context";
import {
  runContextConsistencyCheck,
  type ContextCheckIssue,
  type ContextCheckRequest,
} from "./context-check";
import { buildExpectedOutputFileNames, buildOutputBaseName, formatOutputEngineToken } from "./output-filename";
import {
  renderOutputSettingsPanelHtml,
  bindOutputSettingsPanel,
  setEditorPreviewContext,
  getOutputSettingsState,
  getEffectivePreviewContext,
  getSelectedOutputFormats,
  buildFormattedTranscriptOutputs,
} from "./output-settings-panel";

// Tauri invokeラッパー型
type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

let invokeFn: InvokeFn | null = null;

export function setEditorInvoke(fn: InvokeFn | null): void {
  invokeFn = fn;
}

async function invokeTauri<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!invokeFn) {
    throw new Error("この操作はTauriアプリ内でのみ利用できます");
  }
  return invokeFn<T>(command, args);
}

// エディター状態
let currentDoc: TranscriptDocument | null = null;
let savedBaselineDoc: TranscriptDocument | null = null;
let currentFilePath: string | null = null;
let activeProposals = new Map<string, CorrectionProposal[]>();
let currentCompareContext: EditorCompareContext | null = null;
let editorDocumentSessionId = 0;
let correctionRunGeneration = 0;
let currentActiveRunId = 0;

export interface EditorCompareSegmentRow {
  engine1Text: string;
  engine2Text: string;
  engine1Start?: number;
  engine1End?: number;
  engine2Start?: number;
  engine2End?: number;
}

export interface EditorCompareUnalignedSegment {
  engineIndex: 1 | 2;
  start: number;
  end: number;
  text: string;
}

export interface EditorCompareContext {
  engine1Label: string;
  engine2Label: string;
  mergedLabel: string;
  anchorEngineIndex: 1 | 2;
  outputEngineToken?: string;
  rowsBySegmentId: Record<string, EditorCompareSegmentRow>;
  unalignedPartnerSegments?: EditorCompareUnalignedSegment[];
  engine1WholeText?: string;
  engine2WholeText?: string;
}

export function getEditorCompareContext(): EditorCompareContext | null {
  return currentCompareContext;
}

interface CorrectionRunToken {
  isCancelled: boolean;
}
let activeCorrectionRun: CorrectionRunToken | null = null;
let customCorrectionProvider: CorrectionProvider | null = null;
let customContextCheckRunner:
  | ((req: ContextCheckRequest) => Promise<ContextCheckIssue[]>)
  | null = null;
let proposalSeqCounter = 0;

export function getEditorDocumentSessionId(): number {
  return editorDocumentSessionId;
}

export function getCurrentActiveRunId(): number {
  return currentActiveRunId;
}

export function setCorrectionProviderForTest(provider: CorrectionProvider | null): void {
  customCorrectionProvider = provider;
}

export function setContextCheckRunnerForTest(
  runner: ((req: ContextCheckRequest) => Promise<ContextCheckIssue[]>) | null,
): void {
  customContextCheckRunner = runner;
}

export function buildCompareHintsForDocument(
  doc: TranscriptDocument,
  compareCtx: EditorCompareContext | null,
): Record<string, CorrectionCompareHint> | undefined {
  if (!compareCtx) return undefined;
  const hints: Record<string, CorrectionCompareHint> = {};
  let hasAny = false;
  for (const seg of doc.segments) {
    const row = compareCtx.rowsBySegmentId[seg.id];
    if (!row) continue;
    const e1 = row.engine1Text?.trim() ? row.engine1Text : undefined;
    const e2 = row.engine2Text?.trim() ? row.engine2Text : undefined;
    if (!e1 && !e2) continue;
    hints[seg.id] = {
      engine1Label: compareCtx.engine1Label,
      engine1Text: e1,
      engine2Label: compareCtx.engine2Label,
      engine2Text: e2,
    };
    hasAny = true;
  }
  return hasAny ? hints : undefined;
}

export function cancelActiveCorrectionRunAndResetUi(): void {
  currentActiveRunId = 0;
  if (activeCorrectionRun) {
    activeCorrectionRun.isCancelled = true;
    activeCorrectionRun = null;
  }
  const btnLlm = document.getElementById("btnEditorLlmCorrection") as HTMLButtonElement | null;
  if (btnLlm) {
    btnLlm.disabled = false;
    btnLlm.innerHTML = `<span class="material-symbols-outlined">auto_fix_high</span> LLM補正`;
  }
  const btnCtx = document.getElementById("btnEditorContextCheck") as HTMLButtonElement | null;
  if (btnCtx) {
    btnCtx.disabled = false;
    btnCtx.innerHTML = `<span class="material-symbols-outlined">fact_check</span> 文脈チェック`;
  }
  document.getElementById("btnEditorContextCheckCancel")?.remove();
  document.querySelectorAll<HTMLButtonElement>(".btn-segment-llm-correct").forEach((btn) => {
    btn.disabled = false;
    const dir = btn.dataset.direction === "gentler" ? "gentler" : "stronger";
    btn.textContent = dir === "gentler" ? "控えめ補正" : "強め補正";
  });
  document.querySelectorAll(".btn-segment-llm-cancel").forEach((el) => el.remove());
}

export function cancelActiveCorrection(): void {
  cancelActiveCorrectionRunAndResetUi();
}

export function getActiveProposals(): Map<string, CorrectionProposal[]> {
  return activeProposals;
}

export function clearActiveProposalsForTest(): void {
  activeProposals.clear();
  updateBulkProposalsBar();
}

export function setActiveProposalsForTest(proposals: Map<string, CorrectionProposal[]>): void {
  activeProposals = proposals;
}

export function getEditorDocument(): TranscriptDocument | null {
  return currentDoc;
}

export function getSavedBaselineDoc(): TranscriptDocument | null {
  return savedBaselineDoc;
}

export function getEditorFilePath(): string | null {
  return currentFilePath;
}

/**
 * 現在のドキュメントが最後に保存/ロードされた状態と差分があるか判定する。
 * ファイルとして保存されていない場合 (currentFilePath === null) は常に true (未保存)。
 */
export function isEditorDirty(): boolean {
  if (!currentDoc) return false;
  if (currentFilePath === null || savedBaselineDoc === null) {
    return true;
  }
  return isDocumentDirty(currentDoc, savedBaselineDoc);
}

/**
 * 未保存の変更がある場合に破棄確認ダイアログを表示する共通ガード。
 * 変更がない場合、またはユーザーが破棄を承認した場合は true を返す。
 */
export async function confirmDiscardChanges(): Promise<boolean> {
  if (!isEditorDirty()) {
    return true;
  }
  return showAppConfirm({
    title: "未保存の確認",
    message: "保存されていない変更があります。変更を破棄して続行しますか？",
    confirmText: "破棄する",
    cancelText: "キャンセル",
    variant: "danger",
  });
}

/**
 * メモリ上の未保存変更を破棄し、クリーンな状態へ復元する。
 * - 保存済みファイル: savedBaselineDoc のクローンへ復元（isDirty = false）
 * - 未保存の新規作成: エディター状態をすべて null へリセット（isDirty = false）
 */
export function discardEditorChanges(): void {
  activeProposals.clear();
  editorDocumentSessionId++;
  cancelActiveCorrection();
  if (currentFilePath !== null && savedBaselineDoc !== null) {
    currentDoc = cloneTranscriptDocument(savedBaselineDoc);
    currentCompareContext = null;
  } else {
    currentDoc = null;
    savedBaselineDoc = null;
    currentFilePath = null;
    currentCompareContext = null;
  }
  updateBulkProposalsBar();
}

/**
 * 新しいドキュメントをエディターにロードする。
 * 入力Documentは独立してディープクローンされ、参照共有を防止する。
 * filePath が null の場合は新規作成（未保存状態）、
 * filePath がある場合はディスクから読み込まれた保存済み状態とする。
 * initialProposals が渡された場合、新ドキュメントのセグメントに適合する提案のみを atomic に activeProposals へ投入する。
 * compareContext が渡された場合は 3 カラム比較編集モードとして保持し、未指定時は null へリセットする。
 */
export function setEditorDocument(
  doc: TranscriptDocument | null,
  filePath: string | null = null,
  initialProposals?: Map<string, CorrectionProposal[]> | null,
  compareContext?: EditorCompareContext | null,
): void {
  if (doc === null) {
    activeProposals.clear();
    editorDocumentSessionId++;
    cancelActiveCorrection();
    currentDoc = null;
    savedBaselineDoc = null;
    currentFilePath = null;
    currentCompareContext = null;
    updateBulkProposalsBar();
    return;
  }

  const newDoc = cloneTranscriptDocument(doc);
  const newBaseline = filePath !== null ? cloneTranscriptDocument(doc) : null;
  const newProposals = new Map<string, CorrectionProposal[]>();

  if (initialProposals && initialProposals.size > 0) {
    for (const [segId, props] of initialProposals.entries()) {
      const seg = newDoc.segments.find((s) => s.id === segId);
      if (seg) {
        const validProps = props.filter((p) => validateProposal(p, seg).valid);
        if (validProps.length > 0) {
          newProposals.set(segId, cloneTranscriptDocument(validProps));
        }
      }
    }
  }

  // アトミックにエディター状態を更新
  activeProposals = newProposals;
  editorDocumentSessionId++;
  cancelActiveCorrection();
  currentDoc = newDoc;
  currentFilePath = filePath;
  savedBaselineDoc = newBaseline;
  currentCompareContext = compareContext ? cloneTranscriptDocument(compareContext) : null;
}

/**
 * ドキュメントと事前生成された補正提案をアトミックにエディターへ投入する。
 */
export function setEditorDocumentWithProposals(
  doc: TranscriptDocument,
  proposals: Map<string, CorrectionProposal[]>,
  filePath: string | null = null,
  compareContext?: EditorCompareContext | null,
): void {
  setEditorDocument(doc, filePath, proposals, compareContext);
}

/**
 * 秒数を HH:MM:SS.mmm 形式に変換
 */
export function formatTimestamp(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const sStr = s.toFixed(3).padStart(6, "0");
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${sStr}`;
}

/**
 * 正本エディターページのHTMLをレンダリングする
 */
export function renderEditorPage(): string {
  if (!currentDoc) {
    return `
      <div class="editor-empty-state">
        <span class="material-symbols-outlined editor-empty-icon">edit_document</span>
        <h2>正本データがありません</h2>
        <p>文字起こしを実行するか、既存の <code>.asrc.json</code> ファイルを開いてください。</p>
        <div class="editor-empty-actions">
          <button class="btn btn-primary" id="btnEditorOpenFile">
            <span class="material-symbols-outlined">folder_open</span>
            .asrc.json を開く
          </button>
        </div>
      </div>
    `;
  }

  const dirty = isEditorDirty();
  const dirtyBadge = dirty
    ? `<span class="editor-status-badge status-dirty"><span class="status-dot status-dot-dirty"></span>未保存</span>`
    : `<span class="editor-status-badge status-saved"><span class="status-dot status-dot-saved"></span>保存済み</span>`;

  const fileName = currentDoc.mediaFileName || "新規文字起こし";
  const segmentCount = currentDoc.segments.length;

  const segmentRows = currentDoc.segments
    .map((seg, idx) => renderSegmentCard(seg, idx))
    .join("");

  const compareCtx = currentCompareContext;
  const containerClass = compareCtx ? "editor-container editor-compare-3col" : "editor-container";

  const compareHeaderHtml = compareCtx
    ? `
      <div class="editor-compare-header" id="editorCompareHeader">
        <div class="editor-compare-header-col">${escapeHtml(compareCtx.engine1Label)}</div>
        <div class="editor-compare-header-col">${escapeHtml(compareCtx.engine2Label)}</div>
        <div class="editor-compare-header-col editor-compare-header-merged">${escapeHtml(compareCtx.mergedLabel)}</div>
      </div>
    `
    : "";

  const wholeTextHtml =
    compareCtx &&
    (compareCtx.engine1WholeText || compareCtx.engine2WholeText || currentDoc.segments.length === 0)
      ? `
      <div class="editor-compare-whole-text" id="editorCompareWholeText">
        <div class="editor-compare-whole-title">全体テキスト参照（時間情報なし）</div>
        <div class="segment-compare-3col-grid">
          <div class="segment-compare-col" data-col="engine1">
            <div class="segment-compare-mobile-label">${escapeHtml(compareCtx.engine1Label)}</div>
            <div class="segment-compare-source${compareCtx.engine1WholeText ? "" : " is-empty"}">${compareCtx.engine1WholeText ? escapeHtml(compareCtx.engine1WholeText) : "（該当なし）"}</div>
          </div>
          <div class="segment-compare-col" data-col="engine2">
            <div class="segment-compare-mobile-label">${escapeHtml(compareCtx.engine2Label)}</div>
            <div class="segment-compare-source${compareCtx.engine2WholeText ? "" : " is-empty"}">${compareCtx.engine2WholeText ? escapeHtml(compareCtx.engine2WholeText) : "（該当なし）"}</div>
          </div>
          <div class="segment-compare-col segment-compare-merged" data-col="merged">
            <div class="segment-compare-mobile-label">${escapeHtml(compareCtx.mergedLabel)}</div>
            <div class="segment-compare-source${currentDoc.transcriptTextWithoutTiming ? "" : " is-empty"}">${currentDoc.transcriptTextWithoutTiming ? escapeHtml(currentDoc.transcriptTextWithoutTiming) : "（セグメントなし）"}</div>
          </div>
        </div>
      </div>
    `
      : "";

  const unalignedHtml =
    compareCtx &&
    compareCtx.unalignedPartnerSegments &&
    compareCtx.unalignedPartnerSegments.length > 0
      ? `
      <div class="editor-compare-unaligned" id="editorCompareUnaligned">
        <div class="editor-compare-unaligned-title">時刻未一致の相手エンジン発話（参照用）</div>
        <div class="editor-compare-unaligned-list">
          ${compareCtx.unalignedPartnerSegments
            .map(
              (u) => `
              <div class="editor-compare-unaligned-item">
                <span class="editor-compare-unaligned-meta">エンジン${u.engineIndex} [${formatTimestamp(u.start)} - ${formatTimestamp(u.end)}]</span>
                <span class="editor-compare-unaligned-text">${escapeHtml(u.text)}</span>
              </div>
            `,
            )
            .join("")}
        </div>
      </div>
    `
      : "";

  return `
    <div class="${containerClass}">
      <!-- ツールバー -->
      <div class="editor-header-card">
        <div class="editor-header-left">
          <div class="editor-title-wrap">
            <span class="material-symbols-outlined editor-icon">edit_note</span>
            <div class="editor-title-meta">
              <h2 class="editor-filename" title="${escapeHtml(fileName)}">${escapeHtml(fileName)}</h2>
              <span class="editor-subtitle">${segmentCount} セグメント ${currentFilePath ? `(${escapeHtml(currentFilePath)})` : "(未保存ファイル)"}</span>
            </div>
          </div>
        </div>
        <div class="editor-header-right">
          <div class="editor-status-container" id="editorStatusContainer">
            ${dirtyBadge}
          </div>
          <button class="btn btn-secondary" id="btnEditorContextCheck" type="button" title="会話の流れに照らして不自然な箇所をLLMでチェック">
            <span class="material-symbols-outlined">fact_check</span>
            文脈チェック
          </button>
          <button class="btn btn-secondary" id="btnEditorOpenFile" type="button" title="別の正本ファイルを開く">
            <span class="material-symbols-outlined">folder_open</span>
            開く
          </button>
          <button class="btn btn-secondary" id="btnEditorSaveAs" type="button" title="名前を付けて保存">
            <span class="material-symbols-outlined">save_as</span>
            名前を付けて保存
          </button>
          <button class="btn btn-primary" id="btnEditorSave" type="button" title="正本を保存 (.asrc.json)">
            <span class="material-symbols-outlined">save</span>
            保存
          </button>
        </div>
      </div>

      ${renderOutputSettingsPanelHtml({ idPrefix: "editor_", showExportButton: true })}

      ${renderBulkProposalsBarHtml()}

      ${compareHeaderHtml}
      ${wholeTextHtml}

      <!-- セグメントリスト -->
      <div class="editor-segments-list" id="editorSegmentsList">
        ${segmentRows}
      </div>

      ${unalignedHtml}
    </div>
  `;
}

/**
 * セグメントの補正候補ボックスをレンダリングする
 * - HTML escaping: すべてのLLM由来文字列（originalText, correctedText, explanation, evidence, diff chunks）をエスケープ
 * - Validation & Stale: 描画時に validateProposal(prop, seg) を再評価し、Stale/Warning/Invalid を判定
 * - 左右比較レビューUI (Phase 2E):
 *   - 左カラム「補正前」: proposal.originalText (LLM投入時スナップショット) を削除部分ハイライト付きで表示
 *   - 右カラム「LLM補正後」: proposal.correctedText を追加部分ハイライト付きで表示
 */
export function renderProposalBox(seg: TranscriptSegment): string {
  const proposals = activeProposals.get(seg.id);
  if (!proposals || proposals.length === 0) return "";

  const proposalItems = proposals.map((prop, pIdx) => {
    const val = validateProposal(prop, seg);
    const isStale = prop.originalText !== seg.text;
    const diff = renderSideBySideDiff(prop.originalText, prop.correctedText);

    const evidenceBadges = prop.evidence.map((ev) => {
      const typeLabel = ev.type === "dictionary" ? "辞書" : ev.type === "background" ? "背景" : "文脈";
      const desc = ev.description ? `: ${escapeHtml(ev.description)}` : ev.sourceId ? `: ${escapeHtml(ev.sourceId)}` : "";
      return `<span class="evidence-badge evidence-badge-${escapeAttr(ev.type)}">[${typeLabel}${desc}]</span>`;
    }).join(" ");

    const confidenceBadge = prop.confidence !== undefined
      ? `<span class="confidence-badge">信頼度: ${Math.round(prop.confidence * 100)}%</span>`
      : "";

    const warningBadges = val.warnings.map((w) => {
      const label = w === "LARGE_CHANGE" ? "⚠️ 変更大" : "⚠️ 曖昧な置換";
      return `<span class="proposal-warning-tag">${label}</span>`;
    }).join(" ");

    const explanationHtml = prop.explanation
      ? `<div class="proposal-explanation"><span class="proposal-explanation-label">💡 補正理由:</span> ${escapeHtml(prop.explanation)}</div>`
      : "";

    const staleHtml = isStale
      ? `<div class="proposal-stale-tag">⚠️ 現在の正本文が変更されたため無効 (Stale)</div>`
      : "";

    const applyDisabled = isStale || !val.valid ? "disabled" : "";

    const proposalNumberBadge = proposals.length > 1
      ? `<span class="proposal-number-badge">候補 ${pIdx + 1}/${proposals.length}</span>`
      : "";

    return `
      <div class="proposal-card" data-proposal-id="${escapeAttr(prop.id)}">
        <div class="proposal-header">
          <div class="proposal-badges">
            ${proposalNumberBadge}
            ${evidenceBadges}
            ${warningBadges}
            ${confidenceBadge}
          </div>
          <div class="proposal-actions">
            <button class="btn btn-sm btn-primary btn-apply-proposal" type="button" data-proposal-id="${escapeAttr(prop.id)}" data-segment-id="${escapeAttr(seg.id)}" ${applyDisabled}>採用</button>
            <button class="btn btn-sm btn-secondary btn-reject-proposal" type="button" data-proposal-id="${escapeAttr(prop.id)}" data-segment-id="${escapeAttr(seg.id)}">却下</button>
          </div>
        </div>
        <div class="proposal-side-by-side">
          <div class="proposal-col proposal-col-before">
            <div class="proposal-col-title">補正前</div>
            <div class="proposal-col-text">${diff.originalHtml}</div>
          </div>
          <div class="proposal-col proposal-col-after">
            <div class="proposal-col-title">LLM補正後</div>
            <div class="proposal-col-text">${diff.correctedHtml}</div>
          </div>
        </div>
        ${explanationHtml}
        ${staleHtml}
      </div>
    `;
  }).join("");

  return `
    <div class="segment-proposals-container">
      <div class="segment-proposals-header">
        <span class="material-symbols-outlined proposal-icon">tips_and_updates</span>
        <span class="proposal-header-title">補正候補 (${proposals.length}件)</span>
      </div>
      <div class="segment-proposals-list">
        ${proposalItems}
      </div>
    </div>
  `;
}

/**
 * 事前反映済み補正の履歴（原文 vs 現在テキストの色分け差分 ＋ 原文に戻すボタン）を描画する
 */
export function renderCorrectionHistoryBox(seg: TranscriptSegment): string {
  const proposals = activeProposals.get(seg.id);
  if ((proposals && proposals.length > 0) || seg.text === seg.originalText) {
    return "";
  }
  const diff = renderSideBySideDiff(seg.originalText, seg.text);
  return `
    <div class="correction-history-box" data-segment-id="${escapeAttr(seg.id)}">
      <div class="correction-history-header">
        <div class="correction-history-title-wrap">
          <span class="material-symbols-outlined correction-history-icon">history</span>
          <span class="correction-history-title">補正履歴</span>
        </div>
        <button
          class="btn btn-sm btn-secondary btn-revert-to-original"
          type="button"
          data-segment-id="${escapeAttr(seg.id)}"
        >原文に戻す</button>
      </div>
      <div class="proposal-side-by-side">
        <div class="proposal-col proposal-col-before">
          <div class="proposal-col-title">補正前（原文）</div>
          <div class="proposal-col-text">${diff.originalHtml}</div>
        </div>
        <div class="proposal-col proposal-col-after">
          <div class="proposal-col-title">現在（補正後）</div>
          <div class="proposal-col-text">${diff.correctedHtml}</div>
        </div>
      </div>
    </div>
  `;
}

function refreshSegmentCardProposal(card: HTMLElement, seg: TranscriptSegment): void {
  const container = card.querySelector<HTMLElement>(".segment-proposals-container");
  const newHtml = renderProposalBox(seg);
  if (container) {
    if (newHtml) {
      container.outerHTML = newHtml;
    } else {
      container.remove();
    }
  } else if (newHtml) {
    card.querySelector(".segment-card-body")?.insertAdjacentHTML("beforeend", newHtml);
  }
}

function countTotalActiveProposals(): number {
  let count = 0;
  for (const list of activeProposals.values()) {
    count += list.length;
  }
  return count;
}

function renderBulkProposalsBarInnerHtml(totalCount: number): string {
  if (totalCount <= 0) return "";
  return `
    <span class="editor-bulk-proposals-count" id="editorBulkProposalsCount">未処理の補正候補: ${totalCount}件</span>
    <div class="editor-bulk-proposals-actions">
      <button class="btn btn-primary btn-sm" id="btnEditorAcceptAllProposals" type="button">すべて採用</button>
      <button class="btn btn-secondary btn-sm" id="btnEditorRejectAllProposals" type="button">すべて却下</button>
    </div>
  `;
}

function renderBulkProposalsBarHtml(): string {
  const totalCount = countTotalActiveProposals();
  const displayStyle = totalCount > 0 ? "" : "display: none;";
  return `<div class="editor-bulk-proposals-bar" id="editorBulkProposalsBar" style="${displayStyle}">${renderBulkProposalsBarInnerHtml(totalCount)}</div>`;
}

function updateBulkProposalsBar(): void {
  const bar = document.getElementById("editorBulkProposalsBar");
  if (!bar) return;
  const totalCount = countTotalActiveProposals();
  if (totalCount > 0) {
    bar.innerHTML = renderBulkProposalsBarInnerHtml(totalCount);
    bar.style.display = "";
  } else {
    bar.innerHTML = "";
    bar.style.display = "none";
  }
}

export async function acceptAllProposals(): Promise<void> {
  if (!currentDoc || activeProposals.size === 0) return;
  const entries = Array.from(activeProposals.entries()).map(([segId, props]) => [segId, [...props]] as const);
  let appliedCount = 0;
  let skippedSegments = 0;

  for (const [, candidates] of entries) {
    let appliedForSegment = false;
    for (const prop of candidates) {
      const res = applyProposal(prop, currentDoc, activeProposals);
      if (res.ok) {
        appliedCount++;
        appliedForSegment = true;
        break;
      }
    }
    if (!appliedForSegment && candidates.length > 0) {
      skippedSegments++;
    }
  }

  renderSegmentsList();
  updateDirtyBadge();

  if (skippedSegments > 0) {
    await showAppDialog({
      title: "一括採用の結果",
      message: `${appliedCount}件を採用し、${skippedSegments}件のセグメント（Staleまたは無効な候補）をスキップしました。`,
      type: "info",
    });
  }
}

export function rejectAllProposals(): void {
  if (activeProposals.size === 0) return;
  activeProposals.clear();
  renderSegmentsList();
}

export function renderSegmentsList(): void {
  const list = document.getElementById("editorSegmentsList");
  if (list && currentDoc) {
    list.innerHTML = currentDoc.segments
      .map((seg, idx) => renderSegmentCard(seg, idx))
      .join("");
  }
  updateBulkProposalsBar();
}

export function generateMockFixturesForDoc(doc: TranscriptDocument): CorrectionProposal[] {
  const fixtures: CorrectionProposal[] = [];
  if (doc.segments.length > 0) {
    const s0 = doc.segments[0];
    const text0 = s0.text;
    const corrected0 = text0.includes("です")
      ? text0.replace(/です/g, "でございます")
      : `${text0}（確認済）`;

    fixtures.push({
      id: `prop-${s0.id}-1`,
      segmentId: s0.id,
      originalText: text0,
      correctedText: corrected0,
      evidence: [
        { type: "dictionary", sourceId: "dict-sample", description: "標準敬語辞書" },
        { type: "context", description: "文末敬体の一貫性" },
      ],
      explanation: "丁寧表現および文脈に基づく補正候補（モック）",
      confidence: 0.95,
    });

    if (doc.segments.length > 1) {
      const s1 = doc.segments[1];
      const text1 = s1.text;
      fixtures.push({
        id: `prop-${s1.id}-1`,
        segmentId: s1.id,
        originalText: text1,
        correctedText: `${text1}（背景補正）`,
        evidence: [
          { type: "background", description: "面接概要資料" },
        ],
        explanation: "背景情報に基づく補正候補（モック）",
        confidence: 0.88,
      });
    }
  }
  return fixtures;
}

/**
 * LLM（Ollama）による補正処理を実行する
 */
export async function runLlmCorrection(): Promise<void> {
  if (!currentDoc || currentDoc.segments.length === 0) {
    await showAppDialog({
      title: "情報",
      message: "補正対象のセグメントがありません。",
      type: "info",
    });
    return;
  }

  if (currentActiveRunId !== 0) {
    return; // 既に実行中
  }

  // 1. Run ID・Session ID の即時確保と実行中登録
  const runId = ++correctionRunGeneration;
  const requestSessionId = editorDocumentSessionId;
  currentActiveRunId = runId;

  const runToken: CorrectionRunToken = { isCancelled: false };
  activeCorrectionRun = runToken;

  const isCancelled = () =>
    runId !== currentActiveRunId ||
    requestSessionId !== editorDocumentSessionId ||
    runToken.isCancelled;

  // 2. UI を即座に「補正中」状態へ移行
  const btnLlm = document.getElementById("btnEditorLlmCorrection") as HTMLButtonElement | null;
  const btnCancel = document.getElementById("btnEditorCancelCorrection") as HTMLButtonElement | null;

  if (btnLlm) {
    btnLlm.disabled = true;
    btnLlm.innerHTML = `<span class="material-symbols-outlined">sync</span> 補正中...`;
  }
  if (btnCancel) {
    btnCancel.style.display = "inline-flex";
  }

  try {
    // 3. 設定読み込み（Ollama設定・correction設定のsource of truthを一本化）
    let provider: CorrectionProvider;
    let dictionary: CorrectionDictionaryEntry[] | undefined;
    let context: CorrectionContext | undefined;
    let mode: CorrectionMode | undefined;

    if (customCorrectionProvider) {
      provider = customCorrectionProvider;
    } else {
      const resolution = await resolveCorrectionProviderDetailed(invokeFn || invokeTauri);

      if (isCancelled()) {
        return;
      }

      if (resolution.status === "unsupported_provider") {
        await showAppDialog({
          title: "未対応の補正Provider",
          message: `選択中の補正Provider（${resolution.providerId}）は実行アダプター未対応のため補正を実行できません。Ollamaを選択してください。`,
          type: "info",
        });
        return;
      }

      if (resolution.status !== "ready" || !resolution.provider.model) {
        await showAppDialog({
          title: "Ollamaモデル未設定",
          message: "Ollamaのモデルが選択されていません。設定画面でモデルを選択してください。",
          type: "info",
        });
        return;
      }

      const resolved = resolution.provider;
      mode = resolved.mode;

      provider = new OllamaCorrectionProvider({
        providerId: resolved.providerId,
        baseUrl: resolved.baseUrl,
        model: resolved.model,
        reasoningEffort: resolved.reasoningEffort,
        thinkingMode: resolved.thinkingMode,
        timeoutSecs: resolved.timeoutSecs,
        invokeTauri: invokeFn || undefined,
        isCancelled,
      });

      if (isCancelled()) {
        return;
      }

      const contextRes = await loadCorrectionContext({
        useDictionary: resolved.useDictionary,
        useBackground: resolved.useBackground,
        invokeFn: invokeFn || undefined,
      });

      if (isCancelled()) {
        return;
      }

      if (contextRes.status !== "success") {
        await showAppDialog({
          title: contextRes.status === "dictionary_syntax_error" ? "辞書ファイル形式エラー" : "コンテキスト読み込みエラー",
          message: contextRes.message,
          type: "error",
        });
        return;
      }

      dictionary = contextRes.dictionary;
      context = contextRes.context;
      if (contextRes.warnings.length > 0) {
        console.warn("Editor correction context warnings:", contextRes.warnings);
      }
    }

    if (isCancelled()) {
      return;
    }

    const result = await runCorrectionForDocument(
      {
        document: currentDoc,
        provider,
        dictionary,
        context,
        mode,
        isCancelled,
        onProgress: (progress) => {
          if (isCancelled()) return;
          if (btnLlm && runId === currentActiveRunId) {
            btnLlm.innerHTML = `<span class="material-symbols-outlined">sync</span> 補正中: ${formatCorrectionProgress(progress)}`;
          }
        },
      },
      (nextProposals) => {
        // 早期キャンセルまたはセッション不一致の確認
        if (isCancelled() || !currentDoc) {
          return; // 破棄（activeProposals は一切変更しない）
        }

        // Transactional Replace: 新提案セットで完全置換
        activeProposals = nextProposals;
        renderSegmentsList();
      },
    );

    if (result.status === "cancelled") {
      return;
    }
  } catch (err: unknown) {
    if (isCancelled()) {
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    await showAppDialog({
      title: "LLM補正エラー",
      message: `補正処理中にエラーが発生しました。\n${msg}`,
      type: "error",
    });
    // ※ 失敗時は既存の activeProposals を 100% 保持
  } finally {
    if (runId === currentActiveRunId) {
      cancelActiveCorrectionRunAndResetUi();
    }
  }
}

/**
 * 単一セグメントカードに対して「強め補正」または「控えめ補正」を前後文脈込みで実行する。
 */
export async function runSegmentLlmCorrection(
  segmentId: string,
  direction: CorrectionAdjustmentDirection = "stronger",
): Promise<void> {
  if (!currentDoc || currentDoc.segments.length === 0) return;
  const targetSeg = currentDoc.segments.find((s) => s.id === segmentId);
  if (!targetSeg) return;
  if (currentActiveRunId !== 0) return;

  const runId = ++correctionRunGeneration;
  const requestSessionId = editorDocumentSessionId;
  currentActiveRunId = runId;

  const runToken: CorrectionRunToken = { isCancelled: false };
  activeCorrectionRun = runToken;

  const isCancelled = () =>
    runId !== currentActiveRunId ||
    requestSessionId !== editorDocumentSessionId ||
    runToken.isCancelled;

  // 実行中UI: 全カードの補正ボタンを無効化し、対象カードに「補正中...」＋キャンセルボタンを表示
  document.querySelectorAll<HTMLButtonElement>(".btn-segment-llm-correct").forEach((btn) => {
    btn.disabled = true;
    if (btn.dataset.segmentId === segmentId && btn.dataset.direction === direction) {
      btn.textContent = "補正中...";
      if (!btn.parentElement?.querySelector(".btn-segment-llm-cancel")) {
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn btn-secondary btn-sm btn-segment-llm-cancel";
        cancelBtn.dataset.segmentId = segmentId;
        cancelBtn.textContent = "キャンセル";
        btn.insertAdjacentElement("afterend", cancelBtn);
      }
    }
  });

  try {
    let provider: CorrectionProvider;
    let dictionary: CorrectionDictionaryEntry[] | undefined;
    let context: CorrectionContext | undefined;
    let adjustedMode: CorrectionMode | undefined;

    if (customCorrectionProvider) {
      provider = customCorrectionProvider;
      adjustedMode = adjustCorrectionMode("standard", direction);
    } else {
      const resolution = await resolveCorrectionProviderDetailed(invokeFn || invokeTauri);
      if (isCancelled()) return;

      if (resolution.status === "unsupported_provider") {
        await showAppDialog({
          title: "未対応の補正Provider",
          message: `選択中の補正Provider（${resolution.providerId}）は実行アダプター未対応のため補正を実行できません。`,
          type: "info",
        });
        return;
      }

      if (resolution.status !== "ready" || !resolution.provider.model) {
        await showAppDialog({
          title: "LLMモデル未設定",
          message: "LLM補正のモデルが選択されていません。設定画面でモデルを選択してください。",
          type: "info",
        });
        return;
      }

      const resolved = resolution.provider;
      adjustedMode = adjustCorrectionMode(resolved.mode, direction);

      provider = new OllamaCorrectionProvider({
        providerId: resolved.providerId,
        baseUrl: resolved.baseUrl,
        model: resolved.model,
        reasoningEffort: resolved.reasoningEffort,
        thinkingMode: resolved.thinkingMode,
        timeoutSecs: resolved.timeoutSecs,
        invokeTauri: invokeFn || undefined,
        isCancelled,
      });

      if (isCancelled()) return;

      const contextRes = await loadCorrectionContext({
        useDictionary: resolved.useDictionary,
        useBackground: resolved.useBackground,
        invokeFn: invokeFn || undefined,
      });

      if (isCancelled()) return;

      if (contextRes.status !== "success") {
        await showAppDialog({
          title: contextRes.status === "dictionary_syntax_error" ? "辞書ファイル形式エラー" : "コンテキスト読み込みエラー",
          message: contextRes.message,
          type: "error",
        });
        return;
      }

      dictionary = contextRes.dictionary;
      context = contextRes.context;
    }

    if (isCancelled()) return;

    const proposals = await provider.correct({
      document: cloneTranscriptDocument(currentDoc),
      dictionary,
      context,
      mode: adjustedMode,
      targetSegmentIds: [segmentId],
      adjustmentDirection: direction,
      compareHints: buildCompareHintsForDocument(currentDoc, currentCompareContext),
    });

    if (isCancelled() || !currentDoc) return;

    const nextForSegment = proposals.filter((p) => p.segmentId === segmentId);
    if (nextForSegment.length > 0) {
      activeProposals.set(segmentId, nextForSegment);
    } else {
      activeProposals.delete(segmentId);
      await showAppDialog({
        title: "補正候補なし",
        message: "このセグメントに対する追加の補正候補は見つかりませんでした。",
        type: "info",
      });
    }

    const card = document.querySelector<HTMLElement>(
      `.segment-card[data-segment-id="${CSS.escape ? CSS.escape(segmentId) : segmentId}"]`,
    );
    const liveSeg = currentDoc.segments.find((s) => s.id === segmentId);
    if (card && liveSeg) {
      refreshSegmentCardProposal(card, liveSeg);
    } else {
      renderSegmentsList();
    }
    updateBulkProposalsBar();
  } catch (err: unknown) {
    if (isCancelled()) return;
    const msg = err instanceof Error ? err.message : String(err);
    await showAppDialog({
      title: "LLM補正エラー",
      message: `補正処理中にエラーが発生しました。\n${msg}`,
      type: "error",
    });
  } finally {
    if (runId === currentActiveRunId) {
      cancelActiveCorrectionRunAndResetUi();
    }
  }
}

/**
 * ドキュメント全体に対して「会話の流れ・文脈整合性チェック」を実行し、不自然な箇所を補正候補として提示する。
 */
export async function runContextCheckForEditor(): Promise<void> {
  if (!currentDoc || currentDoc.segments.length === 0) return;
  if (currentActiveRunId !== 0) return;

  const runId = ++correctionRunGeneration;
  const requestSessionId = editorDocumentSessionId;
  currentActiveRunId = runId;

  const runToken: CorrectionRunToken = { isCancelled: false };
  activeCorrectionRun = runToken;

  const isCancelled = () =>
    runId !== currentActiveRunId ||
    requestSessionId !== editorDocumentSessionId ||
    runToken.isCancelled;

  const btnCtx = document.getElementById("btnEditorContextCheck") as HTMLButtonElement | null;
  if (btnCtx) {
    btnCtx.disabled = true;
    btnCtx.textContent = "チェック中...";
    if (!document.getElementById("btnEditorContextCheckCancel")) {
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.id = "btnEditorContextCheckCancel";
      cancelBtn.className = "btn btn-secondary btn-editor-context-check-cancel";
      cancelBtn.textContent = "キャンセル";
      cancelBtn.addEventListener("click", () => {
        cancelActiveCorrectionRunAndResetUi();
      });
      btnCtx.insertAdjacentElement("afterend", cancelBtn);
    }
  }
  document.querySelectorAll<HTMLButtonElement>(".btn-segment-llm-correct").forEach((btn) => {
    btn.disabled = true;
  });

  try {
    let providerId = "ollama";
    let baseUrl: string | undefined;
    let model = "";
    let reasoningEffort: string | undefined;
    let thinkingMode: string | undefined;
    let dictionary: CorrectionDictionaryEntry[] | undefined;
    let context: CorrectionContext | undefined;

    if (!customContextCheckRunner) {
      const resolution = await resolveCorrectionProviderDetailed(invokeFn || invokeTauri);
      if (isCancelled()) return;

      if (resolution.status === "unsupported_provider") {
        await showAppDialog({
          title: "未対応の補正Provider",
          message: `選択中の補正Provider（${resolution.providerId}）は実行アダプター未対応のため文脈チェックを実行できません。`,
          type: "info",
        });
        return;
      }

      if (resolution.status !== "ready" || !resolution.provider.model) {
        await showAppDialog({
          title: "LLMモデル未設定",
          message: "LLM補正のモデルが選択されていません。設定画面でモデルを選択してください。",
          type: "info",
        });
        return;
      }

      providerId = resolution.provider.providerId;
      baseUrl = resolution.provider.baseUrl;
      model = resolution.provider.model;
      reasoningEffort = resolution.provider.reasoningEffort;
      thinkingMode = resolution.provider.thinkingMode;

      const contextRes = await loadCorrectionContext({
        useDictionary: resolution.provider.useDictionary,
        useBackground: resolution.provider.useBackground,
        invokeFn: invokeFn || undefined,
      });

      if (isCancelled()) return;

      if (contextRes.status !== "success") {
        await showAppDialog({
          title: contextRes.status === "dictionary_syntax_error" ? "辞書ファイル形式エラー" : "コンテキスト読み込みエラー",
          message: contextRes.message,
          type: "error",
        });
        return;
      }

      dictionary = contextRes.dictionary;
      context = contextRes.context;
    }

    if (isCancelled() || !currentDoc) return;

    const snapshotDoc = cloneTranscriptDocument(currentDoc);
    const compareHints = buildCompareHintsForDocument(snapshotDoc, currentCompareContext);
    const checkRequest: ContextCheckRequest = {
      document: snapshotDoc,
      providerId,
      baseUrl,
      model,
      reasoningEffort,
      thinkingMode,
      dictionary,
      context,
      compareHints,
      invokeTauri: invokeFn || undefined,
      isCancelled,
    };

    const issues = customContextCheckRunner
      ? await customContextCheckRunner(checkRequest)
      : await runContextConsistencyCheck(checkRequest);

    if (isCancelled() || !currentDoc) return;

    const validProposals: CorrectionProposal[] = [];
    for (const issue of issues) {
      const liveSeg = currentDoc.segments.find((s) => s.id === issue.segmentId);
      const snapshotSeg = snapshotDoc.segments.find((s) => s.id === issue.segmentId);
      if (!liveSeg || !snapshotSeg) continue;
      // 陳腐化チェック: 実行中にユーザーが手動編集したセグメントはスキップ
      if (liveSeg.text !== snapshotSeg.text) continue;
      if (!issue.suggestedText || issue.suggestedText === liveSeg.text) continue;

      const proposalId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `ctxcheck-${crypto.randomUUID()}`
          : `ctxcheck-${Date.now()}-${++proposalSeqCounter}`;

      const proposal: CorrectionProposal = {
        id: proposalId,
        segmentId: issue.segmentId,
        originalText: liveSeg.text,
        correctedText: issue.suggestedText,
        explanation: issue.reason,
        evidence: [{ type: "context", sourceId: "context-check", description: "文脈チェック" }],
      };

      const val = validateProposal(proposal, liveSeg);
      if (val.valid) {
        validProposals.push(proposal);
      }
    }

    if (validProposals.length === 0) {
      await showAppDialog({
        title: "文脈チェック完了",
        message: "会話の流れに照らして不自然な箇所は見つかりませんでした。",
        type: "info",
      });
      return;
    }

    for (const proposal of validProposals) {
      const existing = activeProposals.get(proposal.segmentId) || [];
      const preserved = existing.filter(
        (p) => !p.evidence.some((e) => e.sourceId === "context-check"),
      );
      activeProposals.set(proposal.segmentId, [...preserved, proposal]);

      const card = document.querySelector<HTMLElement>(
        `.segment-card[data-segment-id="${CSS.escape ? CSS.escape(proposal.segmentId) : proposal.segmentId}"]`,
      );
      const liveSeg = currentDoc.segments.find((s) => s.id === proposal.segmentId);
      if (card && liveSeg) {
        refreshSegmentCardProposal(card, liveSeg);
      }
    }
    updateBulkProposalsBar();
  } catch (err: unknown) {
    if (isCancelled()) return;
    const msg = err instanceof Error ? err.message : String(err);
    await showAppDialog({
      title: "文脈チェックエラー",
      message: `文脈チェック処理中にエラーが発生しました。\n${msg}`,
      type: "error",
    });
  } finally {
    if (runId === currentActiveRunId) {
      cancelActiveCorrectionRunAndResetUi();
    }
  }
}

function renderSegmentCard(seg: TranscriptSegment, index: number): string {
  const timeRange = `${formatTimestamp(seg.start)} - ${formatTimestamp(seg.end)}`;
  const statusLabel = seg.status === "edited" ? "編集済" : "原文";
  const statusClass = seg.status === "edited" ? "segment-status-edited" : "segment-status-raw";
  const proposalsHtml = renderProposalBox(seg);
  const historyHtml = renderCorrectionHistoryBox(seg);

  const speakerRowHtml =
    seg.speaker !== null
      ? `
        <div class="segment-speaker-row">
          <label class="segment-field-label">話者</label>
          <input
            type="text"
            class="segment-speaker-input"
            value="${escapeAttr(seg.speaker)}"
            placeholder="話者名（例: SPEAKER_00）"
            data-field="speaker"
          />
        </div>`
      : "";

  const compareCtx = currentCompareContext;
  const bodyHtml = compareCtx
    ? (() => {
        const row = compareCtx.rowsBySegmentId[seg.id];
        const e1Text = row?.engine1Text ?? "";
        const e2Text = row?.engine2Text ?? "";
        const renderCompareTimeRow = (start?: number, end?: number) => {
          if (
            typeof start !== "number" ||
            typeof end !== "number" ||
            !Number.isFinite(start) ||
            !Number.isFinite(end) ||
            start < 0 ||
            end <= start
          ) {
            return "";
          }
          const differs = Math.abs(start - seg.start) >= 0.05 || Math.abs(end - seg.end) >= 0.05;
          const timeLabel = `${formatTimestamp(start)} - ${formatTimestamp(end)}`;
          if (!differs) return "";
          return `
            <div class="segment-compare-time-row">
              <span class="segment-compare-time">${timeLabel}</span>
              <button
                class="btn btn-secondary btn-sm btn-adopt-compare-timestamp"
                type="button"
                data-segment-id="${escapeAttr(seg.id)}"
                data-start="${start}"
                data-end="${end}"
              >この時刻を採用</button>
            </div>
          `;
        };
        const e1TimeHtml = renderCompareTimeRow(row?.engine1Start, row?.engine1End);
        const e2TimeHtml = renderCompareTimeRow(row?.engine2Start, row?.engine2End);
        return `
          <div class="segment-compare-3col-grid">
            <div class="segment-compare-col" data-col="engine1">
              <div class="segment-compare-mobile-label">${escapeHtml(compareCtx.engine1Label)}</div>
              <div class="segment-compare-source${e1Text ? "" : " is-empty"}">${e1Text ? escapeHtml(e1Text) : "（該当なし）"}</div>
              ${e1TimeHtml}
            </div>
            <div class="segment-compare-col" data-col="engine2">
              <div class="segment-compare-mobile-label">${escapeHtml(compareCtx.engine2Label)}</div>
              <div class="segment-compare-source${e2Text ? "" : " is-empty"}">${e2Text ? escapeHtml(e2Text) : "（該当なし）"}</div>
              ${e2TimeHtml}
            </div>
            <div class="segment-compare-col segment-compare-merged" data-col="merged">
              <div class="segment-compare-mobile-label">${escapeHtml(compareCtx.mergedLabel)}</div>
              ${speakerRowHtml}
              <div class="segment-text-row">
                <label class="segment-field-label">正本文</label>
                <textarea
                  class="segment-text-input"
                  rows="2"
                  placeholder="文字起こしテキスト"
                  data-field="text"
                >${escapeHtml(seg.text)}</textarea>
              </div>
              ${proposalsHtml}
              ${historyHtml}
            </div>
          </div>
        `;
      })()
    : `
        ${speakerRowHtml}
        <div class="segment-text-row">
          <label class="segment-field-label">正本文</label>
          <textarea
            class="segment-text-input"
            rows="2"
            placeholder="文字起こしテキスト"
            data-field="text"
          >${escapeHtml(seg.text)}</textarea>
        </div>
        ${proposalsHtml}
        ${historyHtml}
      `;

  return `
    <div class="segment-card" data-index="${index}" data-segment-id="${escapeAttr(seg.id)}">
      <div class="segment-card-header">
        <div class="segment-time-wrap">
          <span class="material-symbols-outlined segment-time-icon">schedule</span>
          <span class="segment-time-text">${timeRange}</span>
          <span class="segment-id-tag">${escapeHtml(seg.id)}</span>
        </div>
        <div class="segment-status-wrap">
          <button
            class="btn btn-secondary btn-sm btn-segment-llm-correct btn-segment-llm-stronger"
            type="button"
            data-segment-id="${escapeAttr(seg.id)}"
            data-direction="stronger"
            title="現在の修正幅より強めにLLM再補正"
          >強め補正</button>
          <button
            class="btn btn-secondary btn-sm btn-segment-llm-correct btn-segment-llm-gentler"
            type="button"
            data-segment-id="${escapeAttr(seg.id)}"
            data-direction="gentler"
            title="補正しすぎを抑えて控えめにLLM再補正"
          >控えめ補正</button>
          <span class="segment-status-badge ${statusClass}" data-segment-status>${statusLabel}</span>
        </div>
      </div>
      <div class="segment-card-body">
        ${bodyHtml}
      </div>
    </div>
  `;
}

/**
 * エディター画面のイベントリスナーをバインドする
 */
export function bindEditorEvents(onNavigate?: (page: any) => Promise<unknown>): void {
  const list = document.getElementById("editorSegmentsList");
  if (list) {
    // セグメント編集イベントの委譲
    list.addEventListener("input", (event) => {
      const target = event.target as HTMLElement;
      const card = target.closest<HTMLElement>(".segment-card");
      if (!card || !currentDoc) return;

      const index = parseInt(card.dataset.index ?? "-1", 10);
      if (index < 0 || index >= currentDoc.segments.length) return;

      const seg = currentDoc.segments[index];
      const field = target.dataset.field;

      if (field === "speaker") {
        const val = (target as HTMLInputElement).value.trim();
        seg.speaker = val === "" ? null : val;
      } else if (field === "text") {
        seg.text = (target as HTMLTextAreaElement).value;
      }

      // status を再計算
      const newStatus = deriveSegmentStatus(seg);
      seg.status = newStatus;

      // バッジのUI更新
      const badge = card.querySelector<HTMLElement>("[data-segment-status]");
      if (badge) {
        badge.className = `segment-status-badge ${newStatus === "edited" ? "segment-status-edited" : "segment-status-raw"}`;
        badge.textContent = newStatus === "edited" ? "編集済" : "原文";
      }

      // 補正候補の Stale 判定とボタン状態を更新
      refreshSegmentCardProposal(card, seg);

      // ドキュメントのDirtyバッジ更新
      updateDirtyBadge();
    });

    // 補正候補の採用・却下クリック
    list.addEventListener("click", async (event) => {
      const target = event.target as HTMLElement;
      const applyBtn = target.closest<HTMLElement>(".btn-apply-proposal");
      if (applyBtn && currentDoc) {
        const proposalId = applyBtn.dataset.proposalId;
        const segmentId = applyBtn.dataset.segmentId;
        if (!proposalId || !segmentId) return;

        const proposals = activeProposals.get(segmentId);
        const prop = proposals?.find((p) => p.id === proposalId);
        if (prop) {
          const res = applyProposal(prop, currentDoc, activeProposals);
          if (res.ok) {
            renderSegmentsList();
            updateDirtyBadge();
          } else {
            await showAppDialog({
              title: "採用不可",
              message: `補正候補を採用できませんでした: ${res.error}`,
              type: "error",
            });
          }
        }
        return;
      }

      const rejectBtn = target.closest<HTMLElement>(".btn-reject-proposal");
      if (rejectBtn) {
        const proposalId = rejectBtn.dataset.proposalId;
        const segmentId = rejectBtn.dataset.segmentId;
        if (!proposalId || !segmentId) return;

        rejectProposal(proposalId, segmentId, activeProposals);
        renderSegmentsList();
        return;
      }

      const segmentLlmBtn = target.closest<HTMLElement>(".btn-segment-llm-correct");
      if (segmentLlmBtn) {
        const segmentId = segmentLlmBtn.dataset.segmentId;
        const direction = segmentLlmBtn.dataset.direction === "gentler" ? "gentler" : "stronger";
        if (!segmentId) return;
        await runSegmentLlmCorrection(segmentId, direction);
        return;
      }

      const adoptTimeBtn = target.closest<HTMLElement>(".btn-adopt-compare-timestamp");
      if (adoptTimeBtn && currentDoc) {
        const segmentId = adoptTimeBtn.dataset.segmentId;
        const nextStart = Number(adoptTimeBtn.dataset.start);
        const nextEnd = Number(adoptTimeBtn.dataset.end);
        if (
          !segmentId ||
          !Number.isFinite(nextStart) ||
          !Number.isFinite(nextEnd) ||
          nextStart < 0 ||
          nextEnd <= nextStart
        ) {
          return;
        }
        const seg = currentDoc.segments.find((s) => s.id === segmentId);
        if (!seg) return;
        seg.start = nextStart;
        seg.end = nextEnd;
        currentDoc.updatedAt = new Date().toISOString();
        renderSegmentsList();
        updateDirtyBadge();
        return;
      }

      const revertBtn = target.closest<HTMLElement>(".btn-revert-to-original");
      if (revertBtn && currentDoc) {
        const segmentId = revertBtn.dataset.segmentId;
        if (!segmentId) return;
        const seg = currentDoc.segments.find((s) => s.id === segmentId);
        if (!seg) return;
        seg.text = seg.originalText;
        seg.status = deriveSegmentStatus(seg);
        currentDoc.updatedAt = new Date().toISOString();
        renderSegmentsList();
        updateDirtyBadge();
        return;
      }

      const segmentCancelBtn = target.closest<HTMLElement>(".btn-segment-llm-cancel");
      if (segmentCancelBtn) {
        cancelActiveCorrectionRunAndResetUi();
        return;
      }
    });
  }

  // 一括採用・一括却下ボタン（動的再描画にも対応するため委譲）
  document.getElementById("editorBulkProposalsBar")?.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("#btnEditorAcceptAllProposals")) {
      await acceptAllProposals();
    } else if (target.closest("#btnEditorRejectAllProposals")) {
      rejectAllProposals();
    }
  });

  // LLM補正ボタン
  document.getElementById("btnEditorLlmCorrection")?.addEventListener("click", async () => {
    await runLlmCorrection();
  });

  // キャンセルボタン
  document.getElementById("btnEditorCancelCorrection")?.addEventListener("click", () => {
    cancelActiveCorrectionRunAndResetUi();
  });

  // 文脈チェックボタン
  document.getElementById("btnEditorContextCheck")?.addEventListener("click", async () => {
    await runContextCheckForEditor();
  });

  // 保存ボタン
  document.getElementById("btnEditorSave")?.addEventListener("click", async () => {
    await handleSave();
  });

  // 名前を付けて保存ボタン
  document.getElementById("btnEditorSaveAs")?.addEventListener("click", async () => {
    await handleSaveAs();
  });

  // 開くボタン
  document.getElementById("btnEditorOpenFile")?.addEventListener("click", async () => {
    await handleOpenFile(onNavigate);
  });
}

function updateDirtyBadge(): void {
  const container = document.getElementById("editorStatusContainer");
  if (!container) return;
  const dirty = isEditorDirty();
  container.innerHTML = dirty
    ? `<span class="editor-status-badge status-dirty"><span class="status-dot status-dot-dirty"></span>未保存</span>`
    : `<span class="editor-status-badge status-saved"><span class="status-dot status-dot-saved"></span>保存済み</span>`;
}

/**
 * 保存処理（初回はダイアログ、2回目以降は上書き）
 */
async function handleSave(): Promise<boolean> {
  if (!currentDoc) return false;

  let targetPath = currentFilePath;
  if (!targetPath) {
    targetPath = await promptSaveDialog(currentDoc.mediaFileName);
    if (!targetPath) return false;
  }

  return executeSaveDocument(targetPath);
}

/**
 * 名前を付けて保存
 */
async function handleSaveAs(): Promise<boolean> {
  if (!currentDoc) return false;

  const targetPath = await promptSaveDialog(currentDoc.mediaFileName);
  if (!targetPath) return false;

  return executeSaveDocument(targetPath);
}

async function promptSaveDialog(mediaFileName: string): Promise<string | null> {
  try {
    const stem = mediaFileName.replace(/\.[^/.]+$/, "") || "transcript";
    const selected = await saveTauriDialog({
      defaultPath: `${stem}.asrc.json`,
      filters: [{ name: "ASR Composer 正本", extensions: ["asrc.json", "json"] }],
    });
    return selected;
  } catch (err) {
    console.error("保存ダイアログエラー:", err);
    await showAppDialog({ title: "ダイアログエラー", message: `ファイル保存ダイアログを開けませんでした: ${err}`, type: "error" });
    return null;
  }
}

async function executeSaveDocument(path: string): Promise<boolean> {
  if (!currentDoc) return false;

  try {
    // updatedAt を更新
    currentDoc.updatedAt = new Date().toISOString();

    await invokeTauri("save_transcript_document", {
      path,
      document: currentDoc,
    });

    currentFilePath = path;
    savedBaselineDoc = cloneTranscriptDocument(currentDoc);
    updateDirtyBadge();

    // サブタイトルのパス表示更新
    const subtitle = document.querySelector<HTMLElement>(".editor-subtitle");
    if (subtitle && currentDoc) {
      subtitle.textContent = `${currentDoc.segments.length} セグメント (${path})`;
    }

    await showAppDialog({ title: "保存完了", message: "正本ファイルを保存しました。", type: "success" });
    return true;
  } catch (err) {
    console.error("保存エラー:", err);
    await showAppDialog({ title: "保存エラー", message: `保存に失敗しました:\n${err}`, type: "error" });
    return false;
  }
}

/**
 * エディターUIを現在の currentDoc で明示的に再描画し、イベントリスナーを再バインドする
 */
function resolveEditorOutputEngineToken(
  doc: TranscriptDocument,
  compareCtx: EditorCompareContext | null,
  fallbackEngine?: string,
): string {
  const compareToken = compareCtx?.outputEngineToken?.trim();
  if (compareToken) return compareToken;
  return (
    formatOutputEngineToken([doc.sourceEngine || ""])
    || formatOutputEngineToken([fallbackEngine || ""])
    || "local"
  );
}

export async function exportEditorWithOutputSettings(): Promise<boolean> {
  if (!currentDoc) return false;
  const shared = getOutputSettingsState();
  const formats = getSelectedOutputFormats("editor_");
  if (formats.length === 0) {
    await showAppDialog({
      title: "出力エラー",
      message: "出力を1形式以上選択してください。",
      type: "error",
    });
    return false;
  }

  const ctx = getEffectivePreviewContext("editor_");
  const mediaFileName = currentDoc.mediaFileName || ctx.mediaFileName || "transcript";
  const engine = resolveEditorOutputEngineToken(currentDoc, currentCompareContext, ctx.engine);
  const hasEdited = currentDoc.segments.some((s) => s.status === "edited");
  const correctionEnabled = ctx.correctionEnabled || hasEdited;

  const baseRes = buildOutputBaseName({
    customBaseName: shared.customBaseName,
    mediaFileName,
    includeDate: shared.includeDate,
    includeEngine: shared.includeEngine,
    includeMode: shared.includeMode,
    engine,
    correctionEnabled,
    correctionMode: ctx.correctionMode,
  });
  if (!baseRes.ok) {
    await showAppDialog({
      title: "ファイル名エラー",
      message: baseRes.error,
      type: "error",
    });
    return false;
  }

  const txtContent =
    currentDoc.segments.length > 0
      ? currentDoc.segments.map((s) => s.text).join("\n")
      : currentDoc.transcriptTextWithoutTiming || "";
  const formatted = buildFormattedTranscriptOutputs(currentDoc, txtContent, formats);
  if (formatted.files.length === 0 && formatted.skippedFormats.length > 0) {
    await showAppDialog({
      title: "出力エラー",
      message: `タイムスタンプ情報が含まれていないため、選択された形式（${formatted.skippedFormats
        .map((f) => f.toUpperCase())
        .join(" / ")}）を出力できませんでした。テキストやJSON等の形式を選択してください。`,
      type: "error",
    });
    return false;
  }

  const stagedFiles: Array<{ tempPath: string; finalPath: string }> = [];
  const cleanupStaged = async () => {
    for (const s of stagedFiles) {
      try {
        await invokeTauri("remove_output_file", { path: s.tempPath });
      } catch {
        // ignore cleanup error
      }
    }
  };

  try {
    const resolvedDir = await invokeTauri<string>("resolve_output_directory", {
      outputPath: shared.outputPath,
    });
    const expectedNames = buildExpectedOutputFileNames(
      baseRes.value,
      formatted.files.map((f) => f.ext),
      false,
    );
    const existingFiles = await invokeTauri<string[]>("check_existing_output_files", {
      outputDir: resolvedDir,
      fileNames: expectedNames,
    });

    let allowOverwrite = false;
    if (existingFiles.length > 0) {
      const confirmed = await showAppConfirm({
        title: "上書き確認",
        message: `以下のファイルは既に存在します。上書きして保存しますか？\n\n${existingFiles.join("\n")}`,
        confirmText: "上書き保存",
        cancelText: "キャンセル",
      });
      if (!confirmed) {
        return false;
      }
      allowOverwrite = true;
    }

    const sep = resolvedDir.includes("\\") ? "\\" : "/";
    const baseDir = resolvedDir.replace(/[\\/]+$/, "");
    const exportId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : String(Date.now());

    const writtenNames: string[] = [];
    for (const out of formatted.files) {
      const fileName = `${baseRes.value}.${out.ext}`;
      const finalPath = `${baseDir}${sep}${fileName}`;
      const tempPath = `${finalPath}.tmp-${exportId}`;
      stagedFiles.push({ tempPath, finalPath });
      await invokeTauri("save_text_file", { path: tempPath, content: out.content });
      writtenNames.push(fileName);
    }

    await invokeTauri("commit_staged_output_files", {
      files: stagedFiles,
      allowOverwrite,
    });

    await showAppDialog({
      title: "書き出し完了",
      message: `以下のファイルを書き出しました:\n${writtenNames.join("\n")}\n\n保存先: ${resolvedDir}`,
      type: "success",
    });
    return true;
  } catch (err) {
    await cleanupStaged();
    await showAppDialog({
      title: "書き出しエラー",
      message: `ファイルの書き出しに失敗しました: ${err}`,
      type: "error",
    });
    return false;
  }
}

export function renderEditor(onNavigate?: (page: any) => Promise<unknown>): void {
  if (currentDoc) {
    const baseCtx = getEffectivePreviewContext("");
    const hasEdited = currentDoc.segments.some((s) => s.status === "edited");
    setEditorPreviewContext({
      mediaFileName: currentDoc.mediaFileName || baseCtx.mediaFileName || "",
      engine: resolveEditorOutputEngineToken(currentDoc, currentCompareContext, baseCtx.engine),
      correctionEnabled: baseCtx.correctionEnabled || hasEdited,
      correctionMode: baseCtx.correctionMode,
    });
  } else {
    setEditorPreviewContext(null);
  }

  const bindAfterRender = () => {
    bindEditorEvents(onNavigate);
    if (currentDoc) {
      bindOutputSettingsPanel({
        idPrefix: "editor_",
        invokeTauri: invokeFn ?? undefined,
        onExportClick: exportEditorWithOutputSettings,
      });
    }
  };

  const pageContainer = document.getElementById("page-editor");
  if (pageContainer) {
    const editorEl = pageContainer.querySelector(".editor-container, .editor-empty-state");
    if (editorEl) {
      editorEl.outerHTML = renderEditorPage();
    } else {
      pageContainer.innerHTML = renderEditorPage();
    }
    bindAfterRender();
    return;
  }
  const editorEl = document.querySelector(".editor-container, .editor-empty-state");
  if (editorEl) {
    editorEl.outerHTML = renderEditorPage();
    bindAfterRender();
  }
}

/**
 * 既存の .asrc.json を開く
 */
export async function handleOpenFile(onNavigate?: (page: any) => Promise<unknown>): Promise<void> {
  const canDiscard = await confirmDiscardChanges();
  if (!canDiscard) return;

  try {
    const selected = await openTauriDialog({
      multiple: false,
      directory: false,
      filters: [{ name: "ASR Composer 正本", extensions: ["asrc.json", "json"] }],
    });

    if (!selected || typeof selected !== "string") {
      return;
    }

    const doc = await invokeTauri<TranscriptDocument>("load_transcript_document", {
      path: selected,
    });

    setEditorDocument(doc, selected);
    renderEditor(onNavigate);
    if (onNavigate) {
      await onNavigate("editor");
    }
  } catch (err) {
    console.error("ファイル読み込みエラー:", err);
    await showAppDialog({ title: "読み込みエラー", message: `正本ファイルの読み込みに失敗しました:\n${err}`, type: "error" });
  }
}

