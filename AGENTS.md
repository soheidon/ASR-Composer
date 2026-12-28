# ASR-Composer Agent Guidance

## Release Notes Requirements

GitHub Releases のリリースノート（またはリリース向け変更まとめ）を作成する際は、macOS 版（`.dmg`）を配布する限り、**必ず以下のセクションをそのまま含めること**。

````markdown
### macOS 版（`.dmg`）インストール時の注意
macOS 版は Apple Developer によるコード署名・公証が未設定のため、初回起動時に Gatekeeper の警告（「壊れているため開けません」「開発元を検証できません」等）が表示される場合があります。以下のいずれかの方法で許可して起動してください（アプリ内自動更新の署名検証自体は Tauri の minisign 鍵で動作します）。

1. **システム設定から許可する（macOS Sequoia 以降推奨）**
   1. `ASR Composer.app` を `Applications` フォルダにコピーし、一度開いて警告を閉じる
   2. 「システム設定」→「プライバシーとセキュリティ」を開く
   3. 下部の「“ASR Composer”は開発元を確認できないためブロックされました」の横にある **「このまま開く」** をクリック
   - macOS Sonoma 以前では、`Applications` 内の `ASR Composer.app` を **右クリック（Control + クリック）→「開く」** から起動することもできます

2. **ターミナルで quarantine 属性を削除する**
   （「壊れているため開けません」と表示される場合）
   ```bash
   xattr -cr "/Applications/ASR Composer.app"
   ```
````
