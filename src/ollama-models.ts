import { escapeHtml } from "./docker";
import {
  renderOllamaBenchmarkResultHtml,
  type OllamaModelBenchmarkResult,
} from "./ollama-benchmark";

export interface OllamaCuratedModelStatus {
  id: string;
  modelTag: string;
  displayName: string;
  quantization: string;
  description: string;
  approxSizeLabel: string;
  recommendedRamLabel: string;
  gpuNote?: string | null;
  installed: boolean;
  installedSizeBytes: number | null;
  parameterSize: string | null;
  quantizationLevel: string | null;
}

export interface OllamaModelCatalogResponse {
  serviceRunning: boolean;
  isRemoteEndpoint: boolean;
  activePullId: number | null;
  activePullModel: string | null;
  models: OllamaCuratedModelStatus[];
  error: string | null;
}

export interface OllamaModelPullProgress {
  pullId: number;
  model: string;
  phase: "starting" | "downloading" | "verifying" | "completed" | "cancelled" | "error";
  status: string;
  digest: string | null;
  completedBytes: number | null;
  totalBytes: number | null;
  percent: number | null;
  message: string;
}

export interface OllamaModelPullResult {
  pullId: number;
  model: string;
  outcome: "completed" | "cancelled";
  catalog: OllamaModelCatalogResponse;
}

export function formatBytesGiB(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return null;
  const gib = bytes / (1024 * 1024 * 1024);
  if (gib >= 1) {
    return `${gib.toFixed(1)} GB`;
  }
  const mib = bytes / (1024 * 1024);
  return `${Math.max(1, Math.round(mib))} MB`;
}

export function renderOllamaModelProgressHtml(progress: OllamaModelPullProgress): string {
  const isIndeterminate = progress.percent == null || !Number.isFinite(progress.percent);
  const pct = isIndeterminate ? 0 : Math.max(0, Math.min(100, progress.percent!));
  const completedLabel = formatBytesGiB(progress.completedBytes);
  const totalLabel = formatBytesGiB(progress.totalBytes);
  const sizeDetail =
    completedLabel && totalLabel ? ` (${completedLabel} / ${totalLabel})` : "";
  const pctLabel = isIndeterminate ? "" : `${Math.round(pct)}%`;

  return `
    <div class="local-asr-progress" data-ollama-model-progress="${escapeHtml(progress.model)}">
      <div class="local-asr-progress-header">
        <span class="local-asr-progress-message">${escapeHtml(progress.message)}${escapeHtml(sizeDetail)}</span>
        <span class="local-asr-progress-percent">${escapeHtml(pctLabel)}</span>
      </div>
      <div class="local-asr-progress-track${isIndeterminate ? " indeterminate" : ""}" role="progressbar" ${
        isIndeterminate
          ? 'aria-valuetext="進行中"'
          : `aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"`
      }>
        <div class="local-asr-progress-fill" style="width:${isIndeterminate ? "35" : pct.toFixed(1)}%;"></div>
      </div>
    </div>`;
}

export function renderOllamaModelCard(
  model: OllamaCuratedModelStatus,
  options: {
    serviceRunning: boolean;
    isRemoteEndpoint: boolean;
    activePullModel: string | null;
    progress: OllamaModelPullProgress | null;
    benchmarkingModel?: string | null;
    benchmarkResult?: OllamaModelBenchmarkResult | null;
  },
): string {
  const isPullingThis =
    options.activePullModel === model.modelTag ||
    (options.progress != null &&
      (options.progress.phase === "starting" ||
        options.progress.phase === "downloading" ||
        options.progress.phase === "verifying"));
  const isPullingOther =
    options.activePullModel != null && options.activePullModel !== model.modelTag;
  const isBenchmarkingThis = options.benchmarkingModel === model.modelTag;
  const isBenchmarkingAny = options.benchmarkingModel != null;
  const canMutate = options.serviceRunning && !options.isRemoteEndpoint;

  let badgeHtml: string;
  if (isPullingThis) {
    badgeHtml = `<span class="status-badge status-checking"><span class="material-symbols-outlined spin" style="font-size:14px;">progress_activity</span>ダウンロード中</span>`;
  } else if (model.installed) {
    badgeHtml = `<span class="status-badge status-ready"><span class="status-dot status-dot-ready"></span>インストール済み</span>`;
  } else {
    badgeHtml = `<span class="status-badge status-unconfigured"><span class="status-dot status-dot-unconfigured"></span>未インストール</span>`;
  }

  const installedSizeLabel = formatBytesGiB(model.installedSizeBytes);
  const metaParts = [
    `タグ: ${model.modelTag}`,
    `量子化: ${model.quantizationLevel ?? model.quantization}`,
    `サイズ目安: ${installedSizeLabel ?? model.approxSizeLabel}`,
    `推奨システムメモリ: ${model.recommendedRamLabel}`,
  ];
  if (model.gpuNote) {
    metaParts.push(`GPU: ${model.gpuNote}`);
  }

  const progressHtml =
    isPullingThis && options.progress
      ? renderOllamaModelProgressHtml(options.progress)
      : isPullingThis
        ? renderOllamaModelProgressHtml({
            pullId: 0,
            model: model.modelTag,
            phase: "starting",
            status: "starting",
            digest: null,
            completedBytes: null,
            totalBytes: null,
            percent: null,
            message: "ダウンロード中…",
          })
        : "";

  let actionsHtml: string;
  if (isPullingThis) {
    actionsHtml = `
      <button class="btn-docker-refresh" type="button" data-ollama-model-cancel="${escapeHtml(model.modelTag)}">
        <span class="material-symbols-outlined">close</span>
        キャンセル
      </button>`;
  } else if (model.installed) {
    actionsHtml = `
      <button class="btn-docker-refresh" type="button" data-ollama-model-benchmark="${escapeHtml(model.modelTag)}" ${!canMutate || isPullingOther || isBenchmarkingAny ? "disabled" : ""}>
        <span class="material-symbols-outlined${isBenchmarkingThis ? " spin" : ""}">${isBenchmarkingThis ? "progress_activity" : "speed"}</span>
        ${isBenchmarkingThis ? "計測中…" : "速度を計測"}
      </button>
      <button class="btn-docker-refresh" type="button" data-ollama-model-delete="${escapeHtml(model.modelTag)}" ${!canMutate || isPullingOther || isBenchmarkingAny ? "disabled" : ""}>
        <span class="material-symbols-outlined">delete</span>
        削除
      </button>`;
  } else {
    actionsHtml = `
      <button class="btn-docker-start btn-ollama-model-action" type="button" data-ollama-model-pull="${escapeHtml(model.modelTag)}" ${!canMutate || isPullingOther || isBenchmarkingAny ? "disabled" : ""}>
        <span class="material-symbols-outlined">download</span>
        ダウンロード
      </button>`;
  }

  const benchmarkHtml = options.benchmarkResult
    ? renderOllamaBenchmarkResultHtml(options.benchmarkResult)
    : "";

  return `
    <div class="docker-status-card ${model.installed ? "docker-status-ready" : ""}" data-ollama-model-card="${escapeHtml(model.modelTag)}" style="margin-bottom: 10px;">
      <div class="docker-status-row" style="justify-content: space-between;">
        <div>
          <strong>${escapeHtml(model.displayName)}</strong>
          <span style="margin-left: 8px; color: var(--color-text-secondary); font-size: 12px;">${escapeHtml(model.quantization)}</span>
        </div>
        ${badgeHtml}
      </div>
      <p class="docker-status-desc" style="margin: 6px 0;">${escapeHtml(model.description)}</p>
      <div class="docker-status-details">
        <p class="docker-detail-item">${escapeHtml(metaParts.join(" / "))}</p>
      </div>
      ${progressHtml}
      ${benchmarkHtml}
      <div class="docker-status-actions">
        ${actionsHtml}
      </div>
    </div>`;
}

export function renderOllamaModelsSection(
  catalog: OllamaModelCatalogResponse | null,
  progressMap: Map<string, OllamaModelPullProgress>,
  options?: {
    benchmarkingModel?: string | null;
    benchmarkResults?: Map<string, OllamaModelBenchmarkResult>;
  },
): string {
  if (!catalog) {
    return `
      <div class="docker-status-card docker-status-checking">
        <div class="docker-status-row">
          <span class="material-symbols-outlined spin" style="color: var(--color-text-secondary);">progress_activity</span>
          <span>推奨モデル一覧を確認しています…</span>
        </div>
      </div>`;
  }

  let noticeHtml = "";
  if (catalog.isRemoteEndpoint) {
    noticeHtml = `
      <div class="docker-status-card docker-status-warning" style="margin-bottom: 10px;">
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="color: var(--color-warning, #f59e0b);">info</span>
          <span>推奨モデルのダウンロード・削除はローカル Ollama (http://localhost:11434) 接続時のみ利用できます</span>
        </div>
      </div>`;
  } else if (!catalog.serviceRunning) {
    noticeHtml = `
      <div class="docker-status-card docker-status-warning" style="margin-bottom: 10px;">
        <div class="docker-status-row">
          <span class="material-symbols-outlined" style="color: var(--color-warning, #f59e0b);">warning</span>
          <span>Ollama を起動すると推奨モデルをダウンロードできます</span>
        </div>
      </div>`;
  }

  const cardsHtml = catalog.models
    .map((model) => {
      const progress = progressMap.get(model.modelTag) ?? null;
      return renderOllamaModelCard(model, {
        serviceRunning: catalog.serviceRunning,
        isRemoteEndpoint: catalog.isRemoteEndpoint,
        activePullModel: catalog.activePullModel,
        progress,
        benchmarkingModel: options?.benchmarkingModel ?? null,
        benchmarkResult: options?.benchmarkResults?.get(model.modelTag) ?? null,
      });
    })
    .join("");

  return `${noticeHtml}${cardsHtml}`;
}
