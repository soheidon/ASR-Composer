import {
  expandDictionaryVariantsForPrompt,
  type CorrectionDictionaryEntry,
  type CorrectionContext,
} from "./correction";
import type { InvokeFn } from "./ollama-provider";
import {
  resolveCorrectionProviderDetailed,
  type SavedAppSettings,
  type SupportedCorrectionProviderId,
} from "./correction-settings";
export type { SupportedCorrectionProviderId };
import { findCorrectionApiProviderByAsrId } from "./features/gateway-api-settings";
import { formatCompareErrorMessage } from "./compare-correction";
import { appendAppLog } from "./app-log";

export interface CorrectionContextPaths {
  dir: string;
  dictionary_path: string;
  background_path: string;
}

export interface CorrectionContextFilesResponse {
  dictionary_content: string | null;
  background_content: string | null;
}

export interface CsvSyntaxError {
  line: number;
  message: string;
}

export type CsvParseResult =
  | { ok: true; rows: string[][] }
  | { ok: false; errors: CsvSyntaxError[] };

export type ParseDictionaryResult =
  | {
      ok: true;
      entries: CorrectionDictionaryEntry[];
      warnings: string[];
    }
  | {
      ok: false;
      status: "syntax_error" | "missing_canonical_header";
      errors: CsvSyntaxError[];
      message: string;
    };

export type CorrectionContextLoadResult =
  | {
      status: "success";
      dictionary: CorrectionDictionaryEntry[];
      context: CorrectionContext;
      warnings: string[];
    }
  | {
      status: "dictionary_syntax_error";
      errors: CsvSyntaxError[];
      message: string;
    }
  | {
      status: "read_error";
      message: string;
    };

/**
 * RFC 4180準拠の厳格なCSVパーサー
 * - 引用符（"）、引用符内のエスケープ（""）、カンマ、改行を処理
 * - 未閉じ引用符、引用符後の不正文字などの構文エラーを検出し { ok: false, errors } を返す
 */
export function parseCsv(text: string): CsvParseResult {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let quoteStartLine = 1;
  let justClosedQuote = false;
  let currentLine = 1;
  const errors: CsvSyntaxError[] = [];
  let i = 0;

  // BOMの除去
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  while (i < text.length) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          currentField += '"';
          i += 2;
          continue;
        } else {
          inQuotes = false;
          justClosedQuote = true;
          i++;
          continue;
        }
      } else if (char === "\r") {
        if (i + 1 < text.length && text[i + 1] === "\n") {
          i++;
        }
        currentLine++;
        currentField += "\n";
        i++;
        continue;
      } else if (char === "\n") {
        currentLine++;
        currentField += "\n";
        i++;
        continue;
      } else {
        currentField += char;
        i++;
        continue;
      }
    } else {
      if (justClosedQuote) {
        if (char === "," || char === "\r" || char === "\n") {
          justClosedQuote = false;
        } else if (char === " " || char === "\t") {
          // 閉じ引用符の後の空白は無視
          i++;
          continue;
        } else {
          errors.push({
            line: currentLine,
            message: "閉じ引用符（\"）の後に不正な文字があります。",
          });
          justClosedQuote = false;
        }
      }

      if (char === '"') {
        if (currentField.trim().length === 0) {
          inQuotes = true;
          quoteStartLine = currentLine;
          currentField = "";
          i++;
          continue;
        } else {
          errors.push({
            line: currentLine,
            message: "フィールドの途中に不正な引用符（\"）があります。",
          });
          inQuotes = true;
          quoteStartLine = currentLine;
          i++;
          continue;
        }
      } else if (char === ",") {
        currentRow.push(currentField);
        currentField = "";
        justClosedQuote = false;
        i++;
        continue;
      } else if (char === "\r") {
        if (i + 1 < text.length && text[i + 1] === "\n") {
          i++;
        }
        currentRow.push(currentField);
        currentField = "";
        rows.push(currentRow);
        currentRow = [];
        justClosedQuote = false;
        currentLine++;
        i++;
        continue;
      } else if (char === "\n") {
        currentRow.push(currentField);
        currentField = "";
        rows.push(currentRow);
        currentRow = [];
        justClosedQuote = false;
        currentLine++;
        i++;
        continue;
      } else {
        currentField += char;
        i++;
        continue;
      }
    }
  }

  if (inQuotes) {
    errors.push({
      line: quoteStartLine,
      message: "引用符（\"）が閉じられていません。",
    });
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, rows };
}

/**
 * 2次元配列の行データを RFC 4180 準拠の CSV 文字列へ直列化する。
 */
export function serializeCsvRows(rows: string[][]): string {
  if (rows.length === 0) return "";
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const val = cell ?? "";
          if (/[",\r\n]/.test(val)) {
            return `"${val.replace(/"/g, '""')}"`;
          }
          return val;
        })
        .join(","),
    )
    .join("\n");
}

/**
 * 辞書CSVの variants 列に含まれる各候補へ四つ仮名ゆれ（づ↔ず、ぢ↔じ）を重複なく自動追記する。
 * CSV構文エラーや canonical/variants 列がない場合は元の文字列をそのまま返す。
 */
export function enrichDictionaryCsvWithYotsuganaVariants(csvContent: string): string {
  const parsed = parseCsv(csvContent);
  if (!parsed.ok || parsed.rows.length === 0) {
    return csvContent;
  }
  const rows = parsed.rows.map((r) => r.slice());
  const headerLower = rows[0].map((col) => col.trim().toLowerCase());
  const canonicalIdx = headerLower.indexOf("canonical");
  const variantsIdx = headerLower.indexOf("variants");
  if (canonicalIdx < 0 || variantsIdx < 0) {
    return csvContent;
  }

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (variantsIdx >= row.length) continue;
    const rawCell = row[variantsIdx];
    if (!rawCell || !rawCell.trim()) continue;
    const rawParts = rawCell.split("|").map((s) => s.trim()).filter(Boolean);
    if (rawParts.length === 0) continue;
    const expanded = expandDictionaryVariantsForPrompt(rawParts);
    row[variantsIdx] = expanded.join("|");
  }

  const serialized = serializeCsvRows(rows);
  const hadTrailingNewline = /\r?\n$/.test(csvContent);
  return hadTrailingNewline ? `${serialized}\n` : serialized;
}

/**
 * dictionary.csv の内容を CorrectionDictionaryEntry[] へ変換する
 * - CSV構文エラー時: 全体を拒否し { ok: false, status: "syntax_error", errors, message } を返す
 * - 行セマンティックエラー時 (canonical空など): 当該行のみスキップして warnings に記録
 */
export function parseDictionaryCsv(csvContent: string): ParseDictionaryResult {
  if (!csvContent || csvContent.trim().length === 0) {
    return { ok: true, entries: [], warnings: [] };
  }

  const parseRes = parseCsv(csvContent);
  if (!parseRes.ok) {
    const errorDetails = parseRes.errors.map((e) => `行 ${e.line}: ${e.message}`).join("; ");
    return {
      ok: false,
      status: "syntax_error",
      errors: parseRes.errors,
      message: `dictionary.csv の形式に問題があります: ${errorDetails}`,
    };
  }

  const rows = parseRes.rows;
  if (rows.length === 0) {
    return { ok: true, entries: [], warnings: [] };
  }

  // 1行目をヘッダーとして解析（小文字・トリム比較）
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const canonicalIdx = header.indexOf("canonical");
  const variantsIdx = header.indexOf("variants");
  const categoryIdx = header.indexOf("category");
  const noteIdx = header.indexOf("note");

  if (canonicalIdx === -1) {
    return {
      ok: false,
      status: "missing_canonical_header",
      errors: [{ line: 1, message: "必須列 'canonical' が見つかりません。" }],
      message: "dictionary.csv に必須列 'canonical' が見つかりません。",
    };
  }

  const warnings: string[] = [];
  const entries: CorrectionDictionaryEntry[] = [];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    // 空行スキップ
    if (row.length === 0 || (row.length === 1 && row[0].trim() === "")) {
      continue;
    }

    const canonical = (row[canonicalIdx] ?? "").trim();
    if (!canonical) {
      warnings.push(`行 ${rowIndex + 1}: 'canonical' が空のためスキップしました。`);
      continue;
    }

    const rawVariants = variantsIdx !== -1 ? (row[variantsIdx] ?? "") : "";
    const variants = rawVariants
      .split("|")
      .map((v) => v.trim())
      .filter((v) => v.length > 0);

    const category = categoryIdx !== -1 ? (row[categoryIdx] ?? "").trim() : undefined;
    const note = noteIdx !== -1 ? (row[noteIdx] ?? "").trim() : undefined;

    entries.push({
      id: `dict-${entries.length + 1}`,
      canonical,
      variants,
      category: category || undefined,
      note: note || undefined,
    });
  }

  return { ok: true, entries, warnings };
}

export interface DictionaryValidationReport {
  status: "passed" | "failed";
  summary: string;
  entryCount: number;
  detectedHeaders: string[];
  errors: string[];
  warnings: string[];
}

/**
 * 設定画面の「辞書として使えるか判定」および保存前ゲート用の詳細バリデーション
 */
export function validateDictionaryCsvDetailed(csvContent: string): DictionaryValidationReport {
  if (!csvContent || csvContent.trim().length === 0) {
    return {
      status: "failed",
      summary: "不合格: 辞書ファイルが空です。",
      entryCount: 0,
      detectedHeaders: [],
      errors: [
        "辞書の内容が空です。1行目にヘッダー（canonical,variants,category,note）、2行目以降に単語を1件以上入力してください。",
      ],
      warnings: [],
    };
  }

  const csvRes = parseCsv(csvContent);
  if (!csvRes.ok) {
    const errors = csvRes.errors.map((e) => `行 ${e.line}: ${e.message}`);
    return {
      status: "failed",
      summary: `不合格: CSV構文エラーが ${errors.length} 件あります。`,
      entryCount: 0,
      detectedHeaders: [],
      errors,
      warnings: [],
    };
  }

  const rows = csvRes.rows;
  const rawHeaders = rows[0]?.map((h) => h.trim()) ?? [];
  const normalizedHeaders = rawHeaders.map((h) => h.toLowerCase());
  const canonicalIdx = normalizedHeaders.indexOf("canonical");

  if (canonicalIdx === -1) {
    const headerPreview = rawHeaders.length > 0 ? rawHeaders.join(", ") : "(空)";
    return {
      status: "failed",
      summary: "不合格: 必須列 'canonical' が1行目のヘッダーに見つかりません。",
      entryCount: 0,
      detectedHeaders: rawHeaders,
      errors: [
        `1行目の列名 [${headerPreview}] に必須列 'canonical' が含まれていません。`,
        "1行目にヘッダー行 `canonical,variants,category,note` を追加してください（ヘッダーなし2列CSVはそのままでは使用できません）。",
      ],
      warnings: [],
    };
  }

  const parsed = parseDictionaryCsv(csvContent);
  if (!parsed.ok) {
    return {
      status: "failed",
      summary: `不合格: ${parsed.message}`,
      entryCount: 0,
      detectedHeaders: rawHeaders,
      errors: parsed.errors.map((e) => `行 ${e.line}: ${e.message}`),
      warnings: [],
    };
  }

  const warnings: string[] = [...parsed.warnings];
  const knownCols = new Set(["canonical", "variants", "category", "note"]);
  if (!normalizedHeaders.includes("variants")) {
    warnings.push("任意列 'variants' がありません（読み・誤表記との照合を行う場合は追加を推奨します）。");
  }
  const unknownCols = rawHeaders.filter((h) => h.length > 0 && !knownCols.has(h.toLowerCase()));
  if (unknownCols.length > 0) {
    warnings.push(`認識されない列は無視されます: ${unknownCols.join(", ")}`);
  }

  const seenCanonical = new Set<string>();
  const duplicateCanonicals = new Set<string>();
  for (const entry of parsed.entries) {
    if (seenCanonical.has(entry.canonical)) {
      duplicateCanonicals.add(entry.canonical);
    }
    seenCanonical.add(entry.canonical);
  }
  if (duplicateCanonicals.size > 0) {
    warnings.push(
      `重複している canonical があります: ${Array.from(duplicateCanonicals).join(", ")}`
    );
  }

  if (parsed.entries.length === 0) {
    return {
      status: "failed",
      summary: "不合格: 有効な辞書エントリが 0 件です。",
      entryCount: 0,
      detectedHeaders: rawHeaders,
      errors: [
        "ヘッダー行のみ、または canonical が空の行のみのため辞書として使用できません。2行目以降に `正表記,誤表記1|誤表記2` の形式で1件以上登録してください。",
      ],
      warnings,
    };
  }

  return {
    status: "passed",
    summary:
      warnings.length > 0
        ? `合格（警告 ${warnings.length} 件）: 辞書として使用可能です（登録単語: ${parsed.entries.length} 件）。`
        : `合格: 辞書として使用可能です（登録単語: ${parsed.entries.length} 件）。`,
    entryCount: parsed.entries.length,
    detectedHeaders: rawHeaders,
    errors: [],
    warnings,
  };
}

const DICTIONARY_CSV_FIX_SCHEMA = {
  type: "object",
  properties: {
    csv: { type: "string" },
  },
  required: ["csv"],
  additionalProperties: false,
};

export interface FixDictionaryCsvWithLlmResult {
  csv: string;
  providerId: string;
  model: string;
}

export interface DictionaryFixProviderOverride {
  providerId: SupportedCorrectionProviderId;
  baseUrl?: string;
  model: string;
  reasoningEffort?: string;
  thinkingMode?: string;
}

async function resolveBaseUrlForProviderOverride(
  providerId: SupportedCorrectionProviderId,
  baseUrlOverride: string | undefined,
  invokeFn: InvokeFn,
): Promise<string> {
  const explicit = baseUrlOverride?.trim();
  if (explicit) return explicit;
  if (providerId.startsWith("cli:")) return "";

  let settings: SavedAppSettings | null = null;
  try {
    settings = await invokeFn<SavedAppSettings>("load_api_settings");
  } catch {
    // Fall back to defaults below when settings cannot be loaded
  }

  if (providerId === "ollama") {
    return settings?.providers?.ollama?.base_url?.trim() || "http://127.0.0.1:11434";
  }

  const subId = providerId.slice(4);
  return (
    settings?.providers?.[subId]?.base_url?.trim() ||
    findCorrectionApiProviderByAsrId(subId)?.defaultBaseUrl ||
    ""
  );
}

/**
 * 不合格の辞書CSVを、指定または設定済みの補完LLM（Ollama / API / CLI）を用いて
 * 必須ヘッダー `canonical,variants,category,note` 形式へ自動修正する。
 */
export async function fixDictionaryCsvWithLlm(params: {
  csvContent: string;
  errors: string[];
  invokeFn?: InvokeFn;
  providerOverride?: DictionaryFixProviderOverride;
}): Promise<FixDictionaryCsvWithLlmResult> {
  const effectiveInvoke = params.invokeFn ?? defaultInvokeTauri;
  let providerId: SupportedCorrectionProviderId;
  let baseUrl: string;
  let model: string;
  let reasoningEffort: string | undefined;
  let thinkingMode: string | undefined;

  if (params.providerOverride) {
    const trimmedModel = params.providerOverride.model?.trim() || "";
    if (!trimmedModel) {
      throw new Error("自動修正に使用するLLMモデルが選択されていません。モデルを選択してください。");
    }
    providerId = params.providerOverride.providerId;
    model = trimmedModel;
    baseUrl = await resolveBaseUrlForProviderOverride(
      providerId,
      params.providerOverride.baseUrl,
      effectiveInvoke,
    );
    reasoningEffort = params.providerOverride.reasoningEffort?.trim() || undefined;
    thinkingMode = params.providerOverride.thinkingMode?.trim() || undefined;
  } else {
    const resolution = await resolveCorrectionProviderDetailed(effectiveInvoke);
    if (resolution.status !== "ready") {
      throw new Error(
        resolution.status === "unsupported_provider"
          ? `未対応のLLMプロバイダー (${resolution.providerId}) です。設定画面で Ollama / API / CLI を選択してください。`
          : "LLM補正プロバイダーまたはモデルが設定されていません。文字起こし画面または設定画面で LLM（Ollama / API / CLI）を設定してください。"
      );
    }
    providerId = resolution.provider.providerId;
    baseUrl = resolution.provider.baseUrl;
    model = resolution.provider.model;
    reasoningEffort = resolution.provider.reasoningEffort;
    thinkingMode = resolution.provider.thinkingMode;
  }
  const systemPrompt = [
    "あなたは音声認識辞書CSVの整形アシスタントです。",
    "入力された辞書CSV（または不正なCSVテキスト）を、以下の仕様に厳密に準拠したCSV文字列へ変換して JSON オブジェクト {\"csv\": \"...\"} のみで返してください。",
    "",
    "仕様:",
    "1. 1行目は必ずヘッダー行 `canonical,variants,category,note` とする。",
    "2. `canonical` は正しい表記（必須）。`variants` は読みや代表的な同音異字・音声認識の誤変換候補（例: `うたづ|うたず|打たず`、`青ノ山` に対する `あおのやま|青野山` 等）を `|` 区切りで列挙すること。",
    "3. 入力がヘッダーなし2列CSV（例: `あべ,安部` や `うたづ,宇多津`）の場合は、読み・誤表記を `variants`、正表記を `canonical` に割り当てる。同じ `canonical` が複数行に分かれている場合は1行に統合し、`variants` を `|` で結合する。",
    "4. 元の単語や読みを勝手に削除・捏造・改変しない。カンマや引用符を含む値がある場合は RFC 4180 に従ってダブルクォートで囲む。",
    "5. 出力は JSON オブジェクト {\"csv\": \"...\"} のみ。説明文やコードブロック記法は含めない。",
  ].join("\n");

  const userPayload = {
    validationErrors: params.errors,
    inputCsv: params.csvContent,
  };

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: JSON.stringify(userPayload) },
  ];

  appendAppLog("info", "辞書修正LLM", "辞書CSV自動修正リクエスト送信", {
    providerId,
    model,
    inputLength: params.csvContent.length,
  });

  let rawResponse: { content?: string; message?: { content?: string } };
  try {
    rawResponse =
      providerId === "ollama"
        ? await effectiveInvoke<{ content?: string; message?: { content?: string } }>(
            "call_ollama_chat",
            {
              input: {
                baseUrl,
                model,
                messages,
                format: DICTIONARY_CSV_FIX_SCHEMA,
                options: {
                  temperature: 0,
                  num_ctx: 16384,
                  num_predict: 8192,
                },
                think: thinkingMode === "thinking",
                timeoutSecs: 180,
              },
            },
          )
        : await effectiveInvoke<{ content?: string; message?: { content?: string } }>(
            "call_correction_llm",
            {
              input: {
                providerId,
                model,
                baseUrl: baseUrl || undefined,
                reasoningEffort,
                thinkingMode,
                messages,
                jsonSchema: DICTIONARY_CSV_FIX_SCHEMA,
                timeoutSecs: 180,
              },
            },
          );
  } catch (err) {
    const msg = formatCompareErrorMessage(err, "LLMによる辞書CSV修正に失敗しました");
    appendAppLog("error", "辞書修正LLM", "辞書CSV自動修正エラー", { providerId, model, error: msg });
    throw new Error(msg);
  }

  const content = rawResponse?.content ?? rawResponse?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("LLMから空の応答が返されました");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (e) {
    throw new Error(`LLM応答のJSON解析に失敗しました: ${e}`);
  }

  const fixedCsv =
    parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>).csv : undefined;
  if (typeof fixedCsv !== "string" || !fixedCsv.trim()) {
    throw new Error("LLM応答に有効な csv フィールドが含まれていません");
  }

  const enrichedCsv = enrichDictionaryCsvWithYotsuganaVariants(fixedCsv);

  appendAppLog("info", "辞書修正LLM", "辞書CSV自動修正が完了しました", {
    providerId,
    model,
    outputLength: enrichedCsv.length,
  });

  return { csv: enrichedCsv, providerId, model };
}

async function defaultInvokeTauri<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return null as any;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export interface LoadCorrectionContextOptions {
  useDictionary?: boolean;
  useBackground?: boolean;
  invokeFn?: InvokeFn;
}

/**
 * 辞書CSVと背景TXTを読み込み、Correction用のデータ構造に変換する共通ローダー
 */
export async function loadCorrectionContext(
  optionsOrInvokeFn?: LoadCorrectionContextOptions | InvokeFn,
): Promise<CorrectionContextLoadResult> {
  let useDictionary = true;
  let useBackground = true;
  let invokeFn: InvokeFn | undefined;

  if (typeof optionsOrInvokeFn === "function") {
    invokeFn = optionsOrInvokeFn;
  } else if (optionsOrInvokeFn) {
    useDictionary = optionsOrInvokeFn.useDictionary ?? true;
    useBackground = optionsOrInvokeFn.useBackground ?? true;
    invokeFn = optionsOrInvokeFn.invokeFn;
  }

  const effectiveInvoke =
    invokeFn ??
    (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
      ? defaultInvokeTauri
      : null);

  if (!effectiveInvoke) {
    return {
      status: "success",
      dictionary: [],
      context: { backgroundText: "" },
      warnings: [],
    };
  }

  let files: CorrectionContextFilesResponse;
  try {
    files = await effectiveInvoke<CorrectionContextFilesResponse>(
      "read_correction_context_files",
      {
        useDictionary,
        useBackground,
      },
    );
  } catch (err) {
    return {
      status: "read_error",
      message: `コンテキストファイルの読み込みに失敗しました: ${String(err)}`,
    };
  }

  let parsedDict: CorrectionDictionaryEntry[] = [];
  const warnings: string[] = [];

  if (useDictionary && files?.dictionary_content) {
    const dictRes = parseDictionaryCsv(files.dictionary_content);
    if (!dictRes.ok) {
      return {
        status: "dictionary_syntax_error",
        errors: dictRes.errors,
        message: dictRes.message,
      };
    }
    parsedDict = dictRes.entries;
    warnings.push(...dictRes.warnings);
  }

  const backgroundText =
    useBackground && files?.background_content ? files.background_content.trim() : "";

  return {
    status: "success",
    dictionary: parsedDict,
    context: {
      backgroundText,
    },
    warnings,
  };
}

export async function openCorrectionFolder(
  invokeFn: InvokeFn = defaultInvokeTauri,
): Promise<void> {
  await invokeFn("open_correction_folder");
}

export async function openCorrectionFile(
  fileType: "dictionary" | "background",
  invokeFn: InvokeFn = defaultInvokeTauri,
): Promise<void> {
  await invokeFn("open_correction_file", { fileType });
}

export async function getCorrectionContextPaths(
  invokeFn: InvokeFn = defaultInvokeTauri,
): Promise<CorrectionContextPaths | null> {
  try {
    const res = await invokeFn<CorrectionContextPaths | null | undefined>("get_correction_context_paths");
    if (!res || typeof res !== "object") return null;
    return res;
  } catch (e) {
    console.warn("get_correction_context_paths failed:", e);
    return null;
  }
}

export async function setCorrectionContextPath(
  fileType: "dictionary" | "background",
  path: string,
  invokeFn: InvokeFn = defaultInvokeTauri,
): Promise<CorrectionContextPaths> {
  return invokeFn<CorrectionContextPaths>("set_correction_context_path", { fileType, path });
}
