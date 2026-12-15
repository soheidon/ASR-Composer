import { parseCsv, serializeCsvRows } from "./correction-context";

const DEFAULT_HEADERS = ["canonical", "variants", "category", "note"];

export interface DictTableState {
  headers: string[];
  dataRows: string[][];
  hasHeaderRow: boolean;
}

export interface DictTableEditorController {
  loadFromCsv: (csvText: string) => { ok: true } | { ok: false; errors: string[] };
  getCsv: () => string;
  getState: () => DictTableState;
}

export function parseCsvToTableState(csvText: string):
  | { ok: true; state: DictTableState }
  | { ok: false; errors: string[] } {
  const trimmed = csvText.trim();
  if (!trimmed) {
    return {
      ok: true,
      state: {
        headers: [...DEFAULT_HEADERS],
        dataRows: [],
        hasHeaderRow: true,
      },
    };
  }

  const parsed = parseCsv(csvText);
  if (!parsed.ok) {
    return {
      ok: false,
      errors: parsed.errors.map((e) => `${e.line}行目: ${e.message}`),
    };
  }

  const nonEmptyRows = parsed.rows.filter((r) => !(r.length === 1 && r[0].trim() === ""));
  if (nonEmptyRows.length === 0) {
    return {
      ok: true,
      state: {
        headers: [...DEFAULT_HEADERS],
        dataRows: [],
        hasHeaderRow: true,
      },
    };
  }

  const firstRow = nonEmptyRows[0];
  const hasCanonicalHeader = firstRow.some((col) => col.trim().toLowerCase() === "canonical");
  const maxCols = Math.max(
    hasCanonicalHeader ? firstRow.length : 1,
    ...nonEmptyRows.map((r) => r.length),
  );

  const normalizeRow = (row: string[]): string[] => {
    const copy = row.slice();
    while (copy.length < maxCols) copy.push("");
    return copy;
  };

  if (hasCanonicalHeader) {
    const headers = firstRow.map((h) => h.trim());
    while (headers.length < maxCols) headers.push(`列${headers.length + 1}`);
    return {
      ok: true,
      state: {
        headers,
        dataRows: nonEmptyRows.slice(1).map(normalizeRow),
        hasHeaderRow: true,
      },
    };
  }

  const genericHeaders = Array.from({ length: maxCols }, (_, i) => `列${i + 1}`);
  return {
    ok: true,
    state: {
      headers: genericHeaders,
      dataRows: nonEmptyRows.map(normalizeRow),
      hasHeaderRow: false,
    },
  };
}

export function serializeTableStateToCsv(state: DictTableState): string {
  const allRows = state.hasHeaderRow ? [state.headers, ...state.dataRows] : state.dataRows;
  return serializeCsvRows(allRows);
}

/**
 * 設定 > 辞書用のエクセル風テーブルエディタをコンテナにマウントする。
 */
export function createDictTableEditor(options: {
  container: HTMLElement;
  onChange: (nextCsv: string) => void;
}): DictTableEditorController {
  const { container, onChange } = options;
  let state: DictTableState = {
    headers: [...DEFAULT_HEADERS],
    dataRows: [],
    hasHeaderRow: true,
  };

  function emitChange(): void {
    onChange(serializeTableStateToCsv(state));
  }

  function focusCell(rowIdx: number, colIdx: number): void {
    const target = container.querySelector<HTMLInputElement>(
      `input.dict-cell-input[data-row="${rowIdx}"][data-col="${colIdx}"]`,
    );
    target?.focus();
    target?.select?.();
  }

  function render(): void {
    container.innerHTML = "";

    const scrollWrap = document.createElement("div");
    scrollWrap.className = "dict-table-scroll";

    const table = document.createElement("table");
    table.id = "settingsDictTable";
    table.className = "dict-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");

    const thNum = document.createElement("th");
    thNum.className = "dict-table-col-num";
    thNum.textContent = "#";
    headRow.appendChild(thNum);

    for (const h of state.headers) {
      const th = document.createElement("th");
      th.textContent = h;
      headRow.appendChild(th);
    }

    const thAct = document.createElement("th");
    thAct.className = "dict-table-col-action";
    thAct.textContent = "削除";
    headRow.appendChild(thAct);

    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    const colCount = state.headers.length;

    if (state.dataRows.length === 0) {
      const emptyTr = document.createElement("tr");
      const emptyTd = document.createElement("td");
      emptyTd.colSpan = colCount + 2;
      emptyTd.className = "dict-table-empty";
      emptyTd.textContent = "データ行がありません。「+ 行を追加」で行を追加できます。";
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    } else {
      state.dataRows.forEach((row, rIdx) => {
        const tr = document.createElement("tr");

        const tdNum = document.createElement("td");
        tdNum.className = "dict-table-row-num";
        tdNum.textContent = String(rIdx + 1);
        tr.appendChild(tdNum);

        for (let cIdx = 0; cIdx < colCount; cIdx++) {
          const td = document.createElement("td");
          td.className = "dict-table-cell";

          const input = document.createElement("input");
          input.type = "text";
          input.className = "dict-cell-input";
          input.dataset.row = String(rIdx);
          input.dataset.col = String(cIdx);
          input.value = row[cIdx] ?? "";
          input.setAttribute("aria-label", `${state.headers[cIdx] ?? `列${cIdx + 1}`} ${rIdx + 1}行目`);

          input.addEventListener("input", () => {
            state.dataRows[rIdx][cIdx] = input.value;
            emitChange();
          });

          input.addEventListener("keydown", (e: KeyboardEvent) => {
            if (e.key === "Enter" || e.key === "ArrowDown") {
              if (rIdx + 1 < state.dataRows.length) {
                e.preventDefault();
                focusCell(rIdx + 1, cIdx);
              }
              return;
            }
            if (e.key === "ArrowUp") {
              if (rIdx - 1 >= 0) {
                e.preventDefault();
                focusCell(rIdx - 1, cIdx);
              }
              return;
            }
            if (e.key === "Tab") {
              if (!e.shiftKey) {
                if (cIdx + 1 < colCount) {
                  e.preventDefault();
                  focusCell(rIdx, cIdx + 1);
                } else if (rIdx + 1 < state.dataRows.length) {
                  e.preventDefault();
                  focusCell(rIdx + 1, 0);
                }
                // At last cell (lastRow, lastCol), allow native Tab to exit the table.
              } else {
                if (cIdx - 1 >= 0) {
                  e.preventDefault();
                  focusCell(rIdx, cIdx - 1);
                } else if (rIdx - 1 >= 0) {
                  e.preventDefault();
                  focusCell(rIdx - 1, colCount - 1);
                }
                // At first cell (0, 0), allow native Shift+Tab to exit the table.
              }
            }
          });

          td.appendChild(input);
          tr.appendChild(td);
        }

        const tdAct = document.createElement("td");
        tdAct.className = "dict-table-col-action";
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn-dict-delete-row";
        delBtn.dataset.row = String(rIdx);
        delBtn.title = "この行を削除";
        delBtn.setAttribute("aria-label", `${rIdx + 1}行目を削除`);
        delBtn.textContent = "×";
        delBtn.addEventListener("click", () => {
          state.dataRows.splice(rIdx, 1);
          emitChange();
          render();
        });
        tdAct.appendChild(delBtn);
        tr.appendChild(tdAct);

        tbody.appendChild(tr);
      });
    }

    table.appendChild(tbody);
    scrollWrap.appendChild(table);
    container.appendChild(scrollWrap);

    const toolbar = document.createElement("div");
    toolbar.className = "dict-table-toolbar";

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.id = "btnAddDictTableRow";
    addBtn.className = "btn-secondary btn-sm";
    addBtn.textContent = "+ 行を追加";
    addBtn.addEventListener("click", () => {
      const emptyRow = Array.from({ length: state.headers.length }, () => "");
      state.dataRows.push(emptyRow);
      emitChange();
      render();
      focusCell(state.dataRows.length - 1, 0);
    });
    toolbar.appendChild(addBtn);

    const countSpan = document.createElement("span");
    countSpan.className = "dict-table-row-count";
    countSpan.textContent = `${state.dataRows.length} 行`;
    toolbar.appendChild(countSpan);

    container.appendChild(toolbar);
  }

  function loadFromCsv(csvText: string): { ok: true } | { ok: false; errors: string[] } {
    const parsed = parseCsvToTableState(csvText);
    if (!parsed.ok) {
      return parsed;
    }
    state = parsed.state;
    render();
    return { ok: true };
  }

  return {
    loadFromCsv,
    getCsv: () => serializeTableStateToCsv(state),
    getState: () => state,
  };
}
