import type { CorrectionMode } from "./correction";

export const OUTPUT_BASE_NAME_MAX_LEN = 120;

const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
]);

export type OutputBaseNameValidationResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

export interface BuildOutputBaseNameParams {
  customBaseName: string;
  mediaFileName: string;
  includeDate: boolean;
  includeEngine: boolean;
  includeMode: boolean;
  engine: string;
  correctionEnabled: boolean;
  correctionMode: CorrectionMode;
  now?: Date;
}

export function stripFileExtension(fileName: string): string {
  const leaf = fileName.split(/[\\/]/).pop() ?? fileName;
  const lastDot = leaf.lastIndexOf(".");
  if (lastDot <= 0) return leaf;
  return leaf.slice(0, lastDot);
}

export function sanitizeFilenameToken(value: string): string {
  return value
    .replace(/[\\/:*?"<>|\x00-\x1f\s]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
}

export function formatOutputEngineToken(engineIds: string[]): string {
  const tokens = Array.from(
    new Set(
      engineIds
        .map((id) => id.replace(/^(local|cloud):/, "").trim())
        .filter(Boolean),
    ),
  );
  return tokens.join("+");
}

export function formatLocalDateHyphen(date: Date): string {
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * TypeScript / Rust 共通の出力ベース名バリデーション契約。
 * 暗黙置換を行わず、不正な場合は明示エラーを返す。
 */
export function validateOutputBaseName(raw: string): OutputBaseNameValidationResult {
  if (raw.trim().length === 0) {
    return { ok: false, error: "出力ファイル名が空です。" };
  }
  if (raw.endsWith(".") || raw.endsWith(" ")) {
    return {
      ok: false,
      error: "出力ファイル名の末尾にドット（.）や空白は使用できません。",
    };
  }
  const value = raw.trimStart();
  if (value === "." || value === "..") {
    return { ok: false, error: "出力ファイル名に '.' または '..' は使用できません。" };
  }
  if (value.includes("/") || value.includes("\\") || value.includes("..")) {
    return {
      ok: false,
      error: "出力ファイル名にパス区切り文字（/ \\）や '..' は使用できません。",
    };
  }
  if (/[:*?"<>|\x00-\x1f]/.test(value)) {
    return {
      ok: false,
      error: '出力ファイル名に使用できない文字（: * ? " < > | や制御文字）が含まれています。',
    };
  }
  if (Array.from(value).length > OUTPUT_BASE_NAME_MAX_LEN) {
    return {
      ok: false,
      error: `出力ファイル名は ${OUTPUT_BASE_NAME_MAX_LEN} 文字以内で指定してください。`,
    };
  }
  const stemBeforeDot = value.split(".")[0].toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(stemBeforeDot)) {
    return {
      ok: false,
      error: `出力ファイル名 '${value}' は Windows の予約名のため使用できません。`,
    };
  }
  return { ok: true, value };
}

export interface CheckedPartsPreviewParams {
  includeDate: boolean;
  includeEngine: boolean;
  includeMode: boolean;
  engine: string;
  correctionEnabled: boolean;
  correctionMode: CorrectionMode;
  now?: Date;
}

function buildCheckedSuffixParts(params: {
  includeEngine: boolean;
  includeMode: boolean;
  engine: string;
  correctionEnabled: boolean;
  correctionMode: CorrectionMode;
}): string[] {
  const suffixes: string[] = [];
  if (params.includeEngine) {
    suffixes.push(sanitizeFilenameToken(params.engine || "asr") || "asr");
  }
  if (params.includeMode) {
    const modeToken = params.correctionEnabled ? params.correctionMode : "raw";
    suffixes.push(sanitizeFilenameToken(modeToken) || "raw");
  }
  return suffixes;
}

/**
 * 入力ファイル未選択かつベース名欄空欄時の表示専用プレビュー。
 * buildOutputBaseName() の区切り規則（日付と後ろは `-`、サフィックス同士は `_`）を保ちつつ、
 * 未定のベース部だけを省略してチェック済み要素のみを返す。
 */
export function formatCheckedPartsPreview(params: CheckedPartsPreviewParams): string {
  const now = params.now ?? new Date();
  const suffix = buildCheckedSuffixParts(params).join("_");
  if (params.includeDate && suffix) {
    return `${formatLocalDateHyphen(now)}-${suffix}`;
  }
  if (params.includeDate) {
    return formatLocalDateHyphen(now);
  }
  return suffix;
}

/**
 * チェックボックス（年月日 / ASR名 / モード）＋任意ベース名から出力ベース名を生成する。
 */
export function buildOutputBaseName(
  params: BuildOutputBaseNameParams,
): OutputBaseNameValidationResult {
  const rawCustom = params.customBaseName ?? "";
  let basePart: string;

  if (rawCustom.trim().length === 0) {
    const defaultStem = stripFileExtension(params.mediaFileName) || "transcript";
    const defaultCheck = validateOutputBaseName(defaultStem);
    if (!defaultCheck.ok) {
      return defaultCheck;
    }
    basePart = defaultCheck.value;
  } else {
    const customCheck = validateOutputBaseName(rawCustom);
    if (!customCheck.ok) {
      return customCheck;
    }
    basePart = customCheck.value;
  }

  const now = params.now ?? new Date();
  const suffixes = buildCheckedSuffixParts(params);
  const body = [basePart, ...suffixes].join("_");
  const combined = params.includeDate ? `${formatLocalDateHyphen(now)}-${body}` : body;

  return validateOutputBaseName(combined);
}

export function buildExpectedOutputFileNames(
  baseName: string,
  outputFormats: string[],
  includeAsrcJson: boolean,
): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const fmt of outputFormats) {
    const ext = fmt.trim();
    if (!ext) continue;
    const fileName = `${baseName}.${ext}`;
    if (!seen.has(fileName)) {
      seen.add(fileName);
      names.push(fileName);
    }
  }
  if (includeAsrcJson) {
    const asrc = `${baseName}.asrc.json`;
    if (!seen.has(asrc)) {
      seen.add(asrc);
      names.push(asrc);
    }
  }
  return names;
}
