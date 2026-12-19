import { describe, it, expect, vi } from "vitest";
import {
  parseCsv,
  parseDictionaryCsv,
  loadCorrectionContext,
  openCorrectionFolder,
  openCorrectionFile,
  setCorrectionContextPath,
} from "./correction-context";

describe("Correction Context - CSV Parser & Loader", () => {
  describe("parseCsv", () => {
    it("基本的なカンマ区切りを正しくパースする (ok: true)", () => {
      const csv = "a,b,c\n1,2,3";
      const result = parseCsv(csv);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.rows).toEqual([
          ["a", "b", "c"],
          ["1", "2", "3"],
        ]);
      }
    });

    it("引用符付きのカンマや改行、エスケープ二重引用符を正しく処理する", () => {
      const csv = 'canonical,variants,category,note\n"統合失調症","統合,失調|病名","med","注記""正式""名"\n"rTMS","TMS|RTMS","med","line1\nline2"';
      const result = parseCsv(csv);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.rows.length).toBe(3);
        expect(result.rows[1]).toEqual(["統合失調症", "統合,失調|病名", "med", '注記"正式"名']);
        expect(result.rows[2]).toEqual(["rTMS", "TMS|RTMS", "med", "line1\nline2"]);
      }
    });

    it("UTF-8 BOM (\\uFEFF) を安全に除去する", () => {
      const csv = "\uFEFFcanonical,variants\nテスト,test";
      const result = parseCsv(csv);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.rows[0][0]).toBe("canonical");
        expect(result.rows[1]).toEqual(["テスト", "test"]);
      }
    });

    it("CRLF と LF の混在を正常に処理する", () => {
      const csv = "col1,col2\r\nval1,val2\nval3,val4\r\n";
      const result = parseCsv(csv);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.rows).toEqual([
          ["col1", "col2"],
          ["val1", "val2"],
          ["val3", "val4"],
        ]);
      }
    });

    it("未閉じ引用符がある場合は ok: false と行番号付きエラーを返す", () => {
      const csv = 'canonical,variants\n"統合失調症,病名\nrTMS,TMS';
      const result = parseCsv(csv);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.length).toBeGreaterThan(0);
        expect(result.errors.some((e) => e.message.includes("閉じられていません"))).toBe(true);
      }
    });

    it("閉じ引用符の直後に不正な文字がある場合は構文エラーを検出する", () => {
      const csv = 'canonical,variants\n"term"invalid,variants';
      const result = parseCsv(csv);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.some((e) => e.message.includes("閉じ引用符"))).toBe(true);
      }
    });
  });

  describe("parseDictionaryCsv", () => {
    it("標準スキーマ (canonical,variants,category,note) を正しくパースする (ok: true)", () => {
      const csv = `canonical,variants,category,note
統合失調症,"統合失調症候群|統合失調病",medical,
rTMS,"TMS|RTMS",medical,"正式表記"`;
      const res = parseDictionaryCsv(csv);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.warnings.length).toBe(0);
        expect(res.entries).toEqual([
          {
            id: "dict-1",
            canonical: "統合失調症",
            variants: ["統合失調症候群", "統合失調病"],
            category: "medical",
            note: undefined,
          },
          {
            id: "dict-2",
            canonical: "rTMS",
            variants: ["TMS", "RTMS"],
            category: "medical",
            note: "正式表記",
          },
        ]);
      }
    });

    it("大文字小文字のヘッダー名および余白を許容する", () => {
      const csv = ` Canonical , VARIANTS , Category 
テスト用語, " 類語1 | 類語2 " , IT `;
      const res = parseDictionaryCsv(csv);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.warnings.length).toBe(0);
        expect(res.entries.length).toBe(1);
        expect(res.entries[0].canonical).toBe("テスト用語");
        expect(res.entries[0].variants).toEqual(["類語1", "類語2"]);
        expect(res.entries[0].category).toBe("IT");
      }
    });

    it("空文字または空白のみの場合は空エントリを返す (ok: true)", () => {
      const res1 = parseDictionaryCsv("");
      expect(res1.ok).toBe(true);
      if (res1.ok) expect(res1.entries).toEqual([]);

      const res2 = parseDictionaryCsv("   \n\n  ");
      expect(res2.ok).toBe(true);
      if (res2.ok) expect(res2.entries).toEqual([]);
    });

    it("Test A: CSV構文エラー（未閉じquote）時は辞書全体を拒否し ok: false を返す", () => {
      const csv = `canonical,variants,category,note
"統合失調症,精神分裂病,medical,
rTMS,TMS,medical,
ADHD,注意欠如多動症,medical,`;
      const res = parseDictionaryCsv(csv);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.status).toBe("syntax_error");
        expect(res.message).toContain("dictionary.csv の形式に問題があります");
      }
    });

    it("canonical 列が存在しない場合は ok: false (missing_canonical_header) を返す", () => {
      const csv = "term,synonyms\n統合失調症,病名";
      const res = parseDictionaryCsv(csv);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.status).toBe("missing_canonical_header");
        expect(res.message).toContain("canonical");
      }
    });

    it("Test B: 行セマンティックエラー (canonical空) は当該行のみスキップし、他の正常行は使用する (ok: true)", () => {
      const csv = `canonical,variants
有効単語,alias
,invalid
別単語,alias2`;
      const res = parseDictionaryCsv(csv);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.entries.length).toBe(2);
        expect(res.entries[0].canonical).toBe("有効単語");
        expect(res.entries[1].canonical).toBe("別単語");
        expect(res.warnings.some((w) => w.includes("行 3"))).toBe(true);
      }
    });
  });

  describe("loadCorrectionContext", () => {
    it("辞書と背景情報の両方が存在する場合に正しくロードする (status: 'success')", async () => {
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string) => {
        if (cmd === "read_correction_context_files") {
          return {
            dictionary_content: "canonical,variants\nAI,人工知能",
            background_content: "本対談は医療AIに関する議論です。\n",
          };
        }
        throw new Error(`Unhandled: ${cmd}`);
      });

      const res = await loadCorrectionContext(mockInvoke as any);
      expect(res.status).toBe("success");
      if (res.status === "success") {
        expect(res.warnings.length).toBe(0);
        expect(res.dictionary.length).toBe(1);
        expect(res.dictionary[0].canonical).toBe("AI");
        expect(res.dictionary[0].variants).toEqual(["人工知能"]);
        expect(res.context.backgroundText).toBe("本対談は医療AIに関する議論です。");
      }
    });

    it("辞書に構文エラーがある場合は status: 'dictionary_syntax_error' を返す", async () => {
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string) => {
        if (cmd === "read_correction_context_files") {
          return {
            dictionary_content: 'canonical,variants\n"未閉じ引用符,病名',
            background_content: "背景情報テキスト",
          };
        }
        throw new Error(`Unhandled: ${cmd}`);
      });

      const res = await loadCorrectionContext(mockInvoke as any);
      expect(res.status).toBe("dictionary_syntax_error");
      if (res.status === "dictionary_syntax_error") {
        expect(res.message).toContain("dictionary.csv の形式に問題があります");
      }
    });

    it("ファイルが存在しない（null）場合は空で安全にフォールバックする (status: 'success')", async () => {
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string) => {
        if (cmd === "read_correction_context_files") {
          return {
            dictionary_content: null,
            background_content: null,
          };
        }
        throw new Error(`Unhandled: ${cmd}`);
      });

      const res = await loadCorrectionContext(mockInvoke as any);
      expect(res.status).toBe("success");
      if (res.status === "success") {
        expect(res.warnings.length).toBe(0);
        expect(res.dictionary).toEqual([]);
        expect(res.context.backgroundText).toBe("");
      }
    });

    it("Dictionary OFF / Background ON: dictionary.csv が読めない状態でも background.txt だけで正常に成功する", async () => {
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string, args?: any) => {
        if (cmd === "read_correction_context_files") {
          expect(args?.useDictionary).toBe(false);
          expect(args?.useBackground).toBe(true);
          // Rust側では dictionary.csv を読まないためエラーにならず None を返す
          return {
            dictionary_content: null,
            background_content: "背景情報テキストのみ",
          };
        }
        throw new Error(`Unhandled: ${cmd}`);
      });

      const res = await loadCorrectionContext({
        useDictionary: false,
        useBackground: true,
        invokeFn: mockInvoke as any,
      });

      expect(res.status).toBe("success");
      if (res.status === "success") {
        expect(res.dictionary).toEqual([]);
        expect(res.context.backgroundText).toBe("背景情報テキストのみ");
      }
    });

    it("Dictionary ON / Background OFF: background.txt が読めない状態でも dictionary.csv だけで正常に成功する", async () => {
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string, args?: any) => {
        if (cmd === "read_correction_context_files") {
          expect(args?.useDictionary).toBe(true);
          expect(args?.useBackground).toBe(false);
          return {
            dictionary_content: "canonical,variants\nAI,人工知能",
            background_content: null,
          };
        }
        throw new Error(`Unhandled: ${cmd}`);
      });

      const res = await loadCorrectionContext({
        useDictionary: true,
        useBackground: false,
        invokeFn: mockInvoke as any,
      });

      expect(res.status).toBe("success");
      if (res.status === "success") {
        expect(res.dictionary.length).toBe(1);
        expect(res.dictionary[0].canonical).toBe("AI");
        expect(res.context.backgroundText).toBe("");
      }
    });

    it("両方OFF: Rust read commandに両方falseを渡し、どちらも読まずに成功する", async () => {
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string, args?: any) => {
        if (cmd === "read_correction_context_files") {
          expect(args?.useDictionary).toBe(false);
          expect(args?.useBackground).toBe(false);
          return {
            dictionary_content: null,
            background_content: null,
          };
        }
        throw new Error(`Unhandled: ${cmd}`);
      });

      const res = await loadCorrectionContext({
        useDictionary: false,
        useBackground: false,
        invokeFn: mockInvoke as any,
      });

      expect(res.status).toBe("success");
      if (res.status === "success") {
        expect(res.dictionary).toEqual([]);
        expect(res.context.backgroundText).toBe("");
      }
    });

    it("Dictionary ON: dictionary read error 発生時は status: 'read_error' を返す", async () => {
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string, args?: any) => {
        if (cmd === "read_correction_context_files") {
          expect(args?.useDictionary).toBe(true);
          throw new Error("dictionary.csv の読み込みに失敗しました: Permission denied");
        }
        throw new Error(`Unhandled: ${cmd}`);
      });

      const res = await loadCorrectionContext({
        useDictionary: true,
        useBackground: false,
        invokeFn: mockInvoke as any,
      });

      expect(res.status).toBe("read_error");
      if (res.status === "read_error") {
        expect(res.message).toContain("dictionary.csv の読み込みに失敗しました");
      }
    });

    it("Background ON: background read error 発生時は status: 'read_error' を返す", async () => {
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string, args?: any) => {
        if (cmd === "read_correction_context_files") {
          expect(args?.useBackground).toBe(true);
          throw new Error("background.txt の読み込みに失敗しました: Permission denied");
        }
        throw new Error(`Unhandled: ${cmd}`);
      });

      const res = await loadCorrectionContext({
        useDictionary: false,
        useBackground: true,
        invokeFn: mockInvoke as any,
      });

      expect(res.status).toBe("read_error");
      if (res.status === "read_error") {
        expect(res.message).toContain("background.txt の読み込みに失敗しました");
      }
    });

    it("Dictionary OFF: dictionary.csv が malformed な場合でも syntax error にならず background だけで補正継続する", async () => {
      const mockInvoke = vi.fn().mockImplementation(async (cmd: string, args?: any) => {
        if (cmd === "read_correction_context_files") {
          expect(args?.useDictionary).toBe(false);
          expect(args?.useBackground).toBe(true);
          return {
            dictionary_content: null, // use_dict: falseによりRustは読まない
            background_content: "背景情報のみ",
          };
        }
        throw new Error(`Unhandled: ${cmd}`);
      });

      const res = await loadCorrectionContext({
        useDictionary: false,
        useBackground: true,
        invokeFn: mockInvoke as any,
      });

      expect(res.status).toBe("success");
      if (res.status === "success") {
        expect(res.dictionary).toEqual([]);
        expect(res.context.backgroundText).toBe("背景情報のみ");
      }
    });

    it("IPC例外発生時は status: 'read_error' を返す", async () => {
      const mockInvoke = vi.fn().mockImplementation(async () => {
        throw new Error("Disk IO failure");
      });

      const res = await loadCorrectionContext(mockInvoke as any);
      expect(res.status).toBe("read_error");
      if (res.status === "read_error") {
        expect(res.message).toContain("コンテキストファイルの読み込みに失敗しました");
      }
    });
  });

  describe("openCorrectionFolder & openCorrectionFile", () => {
    it("openCorrectionFolder が open_correction_folder コマンドを呼び出す", async () => {
      const mockInvoke = vi.fn().mockResolvedValue(undefined);
      await openCorrectionFolder(mockInvoke as any);
      expect(mockInvoke).toHaveBeenCalledWith("open_correction_folder");
    });

    it("openCorrectionFile が指定された fileType で open_correction_file を呼び出す", async () => {
      const mockInvoke = vi.fn().mockResolvedValue(undefined);
      await openCorrectionFile("dictionary", mockInvoke as any);
      expect(mockInvoke).toHaveBeenCalledWith("open_correction_file", { fileType: "dictionary" });

      await openCorrectionFile("background", mockInvoke as any);
      expect(mockInvoke).toHaveBeenCalledWith("open_correction_file", { fileType: "background" });
    });

    it("setCorrectionContextPath が set_correction_context_path コマンドを呼び出す", async () => {
      const mockInvoke = vi.fn().mockResolvedValue({
        dir: "C:\\corr",
        dictionary_path: "D:\\custom\\dict.csv",
        background_path: "C:\\corr\\background.txt",
      });
      const res = await setCorrectionContextPath("dictionary", "D:\\custom\\dict.csv", mockInvoke as any);
      expect(mockInvoke).toHaveBeenCalledWith("set_correction_context_path", {
        fileType: "dictionary",
        path: "D:\\custom\\dict.csv",
      });
      expect(res.dictionary_path).toBe("D:\\custom\\dict.csv");
    });
  });

  describe("v0.8.0 Phase 5: validateDictionaryCsvDetailed", () => {
    it("returns passed for valid CSV with canonical, variants, category, note", async () => {
      const { validateDictionaryCsvDetailed } = await import("./correction-context");
      const res = validateDictionaryCsvDetailed(
        "canonical,variants,category,note\n宇多津,うたづ|うたつ,地名,香川県\n"
      );
      expect(res.status).toBe("passed");
      expect(res.entryCount).toBe(1);
      expect(res.errors).toEqual([]);
      expect(res.warnings).toEqual([]);
      expect(res.summary).toContain("合格");
    });

    it("returns failed with specific header guidance for headerless 2-column CSV", async () => {
      const { validateDictionaryCsvDetailed } = await import("./correction-context");
      const res = validateDictionaryCsvDetailed("あべ,安部\nうたづ,宇多津\n");
      expect(res.status).toBe("failed");
      expect(res.errors.some((e) => e.includes("あべ, 安部"))).toBe(true);
      expect(res.errors.some((e) => e.includes("canonical"))).toBe(true);
      expect(res.summary).toContain("不合格");
    });

    it("returns failed for empty CSV, header-only CSV, and syntax errors", async () => {
      const { validateDictionaryCsvDetailed } = await import("./correction-context");

      const emptyRes = validateDictionaryCsvDetailed("");
      expect(emptyRes.status).toBe("failed");

      const headerOnlyRes = validateDictionaryCsvDetailed("canonical,variants,category,note\n");
      expect(headerOnlyRes.status).toBe("failed");
      expect(headerOnlyRes.errors.some((e) => e.includes("1件以上"))).toBe(true);

      const syntaxRes = validateDictionaryCsvDetailed('canonical,variants\n"unclosed,a\n');
      expect(syntaxRes.status).toBe("failed");
      expect(syntaxRes.errors.some((e) => e.includes("行 2"))).toBe(true);
    });

    it("returns passed with warnings for missing variants column and duplicate canonical", async () => {
      const { validateDictionaryCsvDetailed } = await import("./correction-context");
      const res = validateDictionaryCsvDetailed("canonical\n宇多津\n宇多津\n");
      expect(res.status).toBe("passed");
      expect(res.entryCount).toBe(2);
      expect(res.warnings.some((w) => w.includes("variants"))).toBe(true);
      expect(res.warnings.some((w) => w.includes("重複"))).toBe(true);
    });

    it("fixDictionaryCsvWithLlm calls call_ollama_chat for ollama and call_correction_llm for api/cli", async () => {
      const { fixDictionaryCsvWithLlm } = await import("./correction-context");

      // 1. Ollama
      const ollamaInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            correction_provider: "ollama",
            correction_model: "gemma4:26b",
            providers: { ollama: { base_url: "http://localhost:11434", default_model: "gemma4:26b" } },
          };
        }
        if (cmd === "call_ollama_chat") {
          return {
            message: {
              content: JSON.stringify({
                csv: "canonical,variants,category,note\n安部,あべ,,\n宇多津,うたづ,,\n",
              }),
            },
          };
        }
        throw new Error(`Unexpected: ${cmd}`);
      });

      const resOllama = await fixDictionaryCsvWithLlm({
        csvContent: "あべ,安部\nうたづ,宇多津\n",
        errors: ["必須列 'canonical' が含まれていません。"],
        invokeFn: ollamaInvoke as any,
      });
      expect(resOllama.providerId).toBe("ollama");
      expect(resOllama.csv).toContain("canonical,variants,category,note");
      expect(ollamaInvoke).toHaveBeenCalledWith("call_ollama_chat", {
        input: expect.objectContaining({ model: "gemma4:26b", think: false }),
      });

      // 2. CLI (cli:codex)
      const cliInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            correction_provider: "cli:codex",
            correction_model: "gpt-6-luna",
            providers: {},
          };
        }
        if (cmd === "call_correction_llm") {
          return {
            content: JSON.stringify({
              csv: "canonical,variants,category,note\n宇多津,うたづ,,\n",
            }),
          };
        }
        throw new Error(`Unexpected: ${cmd}`);
      });

      const resCli = await fixDictionaryCsvWithLlm({
        csvContent: "うたづ,宇多津\n",
        errors: ["必須列 'canonical' が含まれていません。"],
        invokeFn: cliInvoke as any,
      });
      expect(resCli.providerId).toBe("cli:codex");
      expect(cliInvoke).toHaveBeenCalledWith("call_correction_llm", {
        input: expect.objectContaining({ providerId: "cli:codex", model: "gpt-6-luna" }),
      });
    });

    it("supports providerOverride for ollama, api:*, cli:* with baseUrl fallback and rejects empty model", async () => {
      const { fixDictionaryCsvWithLlm } = await import("./correction-context");
      // 1. Empty / whitespace model is rejected immediately
      await expect(
        fixDictionaryCsvWithLlm({
          csvContent: "あべ,安部\n",
          errors: ["err"],
          invokeFn: vi.fn() as any,
          providerOverride: { providerId: "ollama", model: "   " },
        }),
      ).rejects.toThrow("使用");

      // 2. Ollama override with omitted baseUrl falls back to load_api_settings base_url and passes think=true
      const ollamaInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            correction_provider: "cli:codex",
            correction_model: "gpt-6-luna",
            providers: { ollama: { base_url: "http://127.0.0.1:11435" } },
          };
        }
        if (cmd === "call_ollama_chat") {
          return {
            message: {
              content: JSON.stringify({
                csv: "canonical,variants,category,note\n安部,あべ,,\n",
              }),
            },
          };
        }
        throw new Error(`Unexpected: ${cmd}`);
      });

      const resOllama = await fixDictionaryCsvWithLlm({
        csvContent: "あべ,安部\n",
        errors: ["err"],
        invokeFn: ollamaInvoke as any,
        providerOverride: {
          providerId: "ollama",
          model: "gemma4:26b",
          thinkingMode: "thinking",
        },
      });
      expect(resOllama.providerId).toBe("ollama");
      expect(resOllama.model).toBe("gemma4:26b");
      expect(ollamaInvoke).toHaveBeenCalledWith("call_ollama_chat", {
        input: expect.objectContaining({
          baseUrl: "http://127.0.0.1:11435",
          model: "gemma4:26b",
          think: true,
        }),
      });

      // 3. API override with omitted baseUrl falls back to catalog/settings and passes thinkingMode/reasoningEffort
      const apiInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "load_api_settings") {
          return {
            correction_provider: "ollama",
            correction_model: "gemma4:26b",
            providers: {},
          };
        }
        if (cmd === "call_correction_llm") {
          return {
            content: JSON.stringify({
              csv: "canonical,variants,category,note\n宇多津,うたづ,,\n",
            }),
          };
        }
        throw new Error(`Unexpected: ${cmd}`);
      });

      const resApi = await fixDictionaryCsvWithLlm({
        csvContent: "うたづ,宇多津\n",
        errors: ["err"],
        invokeFn: apiInvoke as any,
        providerOverride: {
          providerId: "api:deepseek",
          model: "deepseek-v4-pro",
          thinkingMode: "thinking",
          reasoningEffort: "high",
        },
      });
      expect(resApi.providerId).toBe("api:deepseek");
      expect(apiInvoke).toHaveBeenCalledWith("call_correction_llm", {
        input: expect.objectContaining({
          providerId: "api:deepseek",
          model: "deepseek-v4-pro",
          baseUrl: "https://api.deepseek.com",
          thinkingMode: "thinking",
          reasoningEffort: "high",
        }),
      });

      // 4. CLI override routes to call_correction_llm with reasoningEffort and no baseUrl
      const cliInvoke = vi.fn(async (cmd: string) => {
        if (cmd === "call_correction_llm") {
          return {
            content: JSON.stringify({
              csv: "canonical,variants,category,note\n宇多津,うたづ,,\n",
            }),
          };
        }
        throw new Error(`Unexpected: ${cmd}`);
      });

      const resCli = await fixDictionaryCsvWithLlm({
        csvContent: "うたづ,宇多津\n",
        errors: ["err"],
        invokeFn: cliInvoke as any,
        providerOverride: {
          providerId: "cli:codex",
          model: "gpt-6-luna",
          reasoningEffort: "xhigh",
        },
      });
      expect(resCli.providerId).toBe("cli:codex");
      expect(cliInvoke).toHaveBeenCalledWith("call_correction_llm", {
        input: expect.objectContaining({
          providerId: "cli:codex",
          model: "gpt-6-luna",
          baseUrl: undefined,
          reasoningEffort: "xhigh",
        }),
      });
    });

    it("serializeCsvRows formats RFC 4180 CSV and round-trips with parseCsv", async () => {
      const { parseCsv, serializeCsvRows } = await import("./correction-context");
      const rows = [
        ["canonical", "variants", "category", "note"],
        ["宇多津", "うたづ|うたつ", "地名", "香川県, 四国"],
        ["\"引用\"語", "いんよう", "", "改行\nあり"],
      ];
      const csv = serializeCsvRows(rows);
      expect(csv).toContain("\"香川県, 四国\"");
      expect(csv).toContain("\"\"\"引用\"\"語\"");
      expect(csv).toContain("\"改行\nあり\"");

      const parsed = parseCsv(csv);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.rows).toEqual(rows);
      }

      // CR / CRLF cells are quoted by serializeCsvRows and normalized to LF by parseCsv
      const crCsv = serializeCsvRows([["a\rb", "c\r\nd"]]);
      expect(crCsv).toBe("\"a\rb\",\"c\r\nd\"");
      const crParsed = parseCsv(crCsv);
      expect(crParsed.ok).toBe(true);
      if (crParsed.ok) {
        expect(crParsed.rows).toEqual([["a\nb", "c\nd"]]);
      }

      expect(serializeCsvRows([])).toBe("");
    });

    it("expandDictionaryVariantsForPrompt expands yotsugana variants (づ↔ず, ぢ↔じ) and leaves unrelated kana unchanged", async () => {
      const { expandDictionaryVariantsForPrompt } = await import("./correction");
      expect(expandDictionaryVariantsForPrompt(["うたづ"])).toEqual(["うたづ", "うたず"]);
      expect(expandDictionaryVariantsForPrompt(["うたづ", "うたず", "打たず"])).toEqual([
        "うたづ",
        "うたず",
        "打たず",
        "打たづ",
      ]);
      expect(expandDictionaryVariantsForPrompt(["ぢもと"])).toEqual(["ぢもと", "じもと"]);
      expect(expandDictionaryVariantsForPrompt(["たかまつ", "まるがめ"])).toEqual([
        "たかまつ",
        "まるがめ",
      ]);
    });

    const sampleGlossaryPath = ".sample/glossary/glossary_utazu.csv";
    const sampleGlossaryFs = (globalThis as any).process?.getBuiltinModule?.("fs") as
      | {
          existsSync: (path: string) => boolean;
          readFileSync: (path: string, encoding: string) => string;
        }
      | undefined;

    it.skipIf(!sampleGlossaryFs?.existsSync(sampleGlossaryPath))(
      ".sample/glossary/glossary_utazu.csv passes validation and includes strengthened misrecognition variants",
      async () => {
        const { validateDictionaryCsvDetailed, parseDictionaryCsv } = await import("./correction-context");
        const csvText = sampleGlossaryFs!.readFileSync(sampleGlossaryPath, "utf8");
      const validation = validateDictionaryCsvDetailed(csvText);
      expect(validation.status).toBe("passed");

      const parsed = parseDictionaryCsv(csvText);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      const byCanonical = new Map(parsed.entries.map((e) => [e.canonical, e]));
      expect(byCanonical.get("宇多津")?.variants).toEqual(
        expect.arrayContaining(["うたづ", "うたず", "打たず"]),
      );
      expect(byCanonical.get("宇多津臨海公園")?.variants).toEqual(
        expect.arrayContaining(["打たず臨海公園"]),
      );
      expect(byCanonical.get("青ノ山")?.variants).toEqual(expect.arrayContaining(["青野山"]));
      expect(byCanonical.get("郷照寺")?.variants).toEqual(expect.arrayContaining(["松隆寺"]));
      expect(byCanonical.get("猪熊弦一郎")?.variants).toEqual(
        expect.arrayContaining(["猪熊源一郎"]),
      );
      expect(byCanonical.get("富熊")?.variants).toEqual(expect.arrayContaining(["富隈"]));
    });

    it("enrichDictionaryCsvWithYotsuganaVariants adds づ↔ず/ぢ↔じ to CSV variants while preserving trailing newline and empty variants", async () => {
      const { enrichDictionaryCsvWithYotsuganaVariants } = await import("./correction-context");

      // With trailing newline
      const withNl = "canonical,variants,category,note\n宇多津,うたづ|打たず,地名,\n丸亀,まるがめ,,\n空白,,,\n";
      expect(enrichDictionaryCsvWithYotsuganaVariants(withNl)).toBe(
        "canonical,variants,category,note\n宇多津,うたづ|うたず|打たず|打たづ,地名,\n丸亀,まるがめ,,\n空白,,,\n",
      );

      // Without trailing newline
      const noNl = "canonical,variants\n宇多津,うたず";
      expect(enrichDictionaryCsvWithYotsuganaVariants(noNl)).toBe("canonical,variants\n宇多津,うたず|うたづ");

      // Missing variants column or syntax error -> unchanged
      expect(enrichDictionaryCsvWithYotsuganaVariants("canonical\n宇多津\n")).toBe("canonical\n宇多津\n");
      expect(enrichDictionaryCsvWithYotsuganaVariants('canonical,variants\n"unclosed')).toBe(
        'canonical,variants\n"unclosed',
      );
    });

    it("fixDictionaryCsvWithLlm automatically enriches returned CSV with yotsugana variants and instructs LLM to include homophone variants", async () => {
      const { fixDictionaryCsvWithLlm } = await import("./correction-context");
      const mockInvoke = vi.fn(async (cmd: string, _args?: any) => {
        if (cmd === "call_correction_llm") {
          return {
            content: JSON.stringify({
              csv: "canonical,variants,category,note\n宇多津,うたづ,,\n",
            }),
          };
        }
        throw new Error(`Unexpected: ${cmd}`);
      });

      const res = await fixDictionaryCsvWithLlm({
        csvContent: "うたづ,宇多津\n",
        errors: ["err"],
        invokeFn: mockInvoke as any,
        providerOverride: { providerId: "cli:codex", model: "gpt-6-luna" },
      });

      expect(res.csv).toBe("canonical,variants,category,note\n宇多津,うたづ|うたず,,\n");
      const callArgs = mockInvoke.mock.calls[0][1] as any;
      expect(callArgs.input.messages[0].content).toContain("うたづ|うたず|打たず");
    });
  });
});
