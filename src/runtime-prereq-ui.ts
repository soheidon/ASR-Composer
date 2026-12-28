export const HOMEBREW_INSTALL_COMMAND =
  '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';

export const HOMEBREW_OFFICIAL_URL = "https://brew.sh/ja/";

function escapeAttrAndText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderHomebrewInstallGuide(): string {
  return `
    <div class="runtime-prereq-guide" data-homebrew-install-guide>
      <p class="runtime-prereq-desc">
        Homebrew が見つかりません。ターミナルで以下のコマンドを実行してインストールし、完了後に「状態を再確認」を押してください。
      </p>
      <div class="runtime-prereq-cmd-row">
        <code class="runtime-prereq-command">${escapeAttrAndText(HOMEBREW_INSTALL_COMMAND)}</code>
        <button class="btn-docker-refresh" type="button" data-copy-homebrew-cmd>
          <span class="material-symbols-outlined">content_copy</span>
          コマンドをコピー
        </button>
      </div>
      <p class="runtime-prereq-note">
        公式サイト: <a href="${HOMEBREW_OFFICIAL_URL}" target="_blank" rel="noopener noreferrer">${HOMEBREW_OFFICIAL_URL}</a>
      </p>
    </div>`;
}

export const WINGET_MISSING_MESSAGE =
  "WinGet（アプリ インストーラー）が見つからないため、自動インストールは利用できません。Microsoft Store から「アプリ インストーラー」を導入するか、公式ページから手動でインストールしてください。";

export function renderWingetMissingGuide(): string {
  return `
    <div class="runtime-prereq-guide" data-winget-missing-guide>
      <p class="runtime-prereq-desc">
        ${escapeAttrAndText(WINGET_MISSING_MESSAGE)}
      </p>
    </div>`;
}
