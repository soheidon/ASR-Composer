const appLogEntries: Array<{ level: "info" | "warn" | "error"; line: string }> = [];

export function syncAppLogUi(): void {
  if (typeof document === "undefined") {
    return;
  }
  const textArea = document.getElementById("appLogText") as HTMLTextAreaElement | null;
  if (textArea) {
    textArea.value = appLogEntries.map((e) => e.line).join("\n");
    textArea.scrollTop = textArea.scrollHeight;
  }
  const badge = document.getElementById("appLogCountBadge");
  if (badge) {
    const hasError = appLogEntries.some((e) => e.level === "error");
    badge.textContent = hasError ? `${appLogEntries.length}件 (エラーあり)` : `${appLogEntries.length}件`;
    badge.classList.toggle("has-error", hasError);
  }
}

export function appendAppLog(
  level: "info" | "warn" | "error",
  category: string,
  message: string,
  detail?: unknown,
): void {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const detailStr =
    detail === undefined
      ? ""
      : detail instanceof Error
        ? ` | ${detail.message}`
        : typeof detail === "string"
          ? ` | ${detail}`
          : (() => {
              try {
                return ` | ${JSON.stringify(detail)}`;
              } catch {
                return ` | ${String(detail)}`;
              }
            })();
  const line = `[${hh}:${mm}:${ss}] [${level.toUpperCase()}] [${category}] ${message}${detailStr}`;
  appLogEntries.push({ level, line });
  if (appLogEntries.length > 500) {
    appLogEntries.splice(0, appLogEntries.length - 500);
  }
  syncAppLogUi();
}

export function clearAppLog(): void {
  appLogEntries.length = 0;
  syncAppLogUi();
}

export function getAppLogText(): string {
  return appLogEntries.map((e) => e.line).join("\n");
}
