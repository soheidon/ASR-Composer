import { visibleAsrProviders, cloudLlmProviders, type ProviderDefinition } from "../../providers";

export function providerAccordionItem(p: ProviderDefinition, index: number): string {
  let detailBody: string;
  if (p.id === "google_stt") {
    detailBody = buildGoogleSttDetail(p);
  } else if (p.id === "xiaomi_mimo_asr") {
    detailBody = buildXiaomiMimoAsrDetail(p);
  } else {
    detailBody = buildStandardDetail(p);
  }

  return `
    <div class="accordion-item" data-index="${index}" data-provider-id="${p.id}">
      <button class="accordion-header accordion-header-collapsed" type="button" aria-expanded="false">
        <div class="accordion-header-left">
          <span class="material-symbols-outlined accordion-chevron">chevron_right</span>
          <div class="accordion-icon-circle">
            <span class="material-symbols-outlined">${p.icon}</span>
          </div>
          <span class="accordion-title">${p.company}</span>
          <span class="accordion-title-sub">${p.name}</span>
        </div>
        <div class="accordion-header-right">
          <span class="auto-save-status"></span>
          <span class="status-badge status-unconfigured" data-status-badge>
            <span class="status-dot status-dot-unconfigured"></span>未設定
          </span>
        </div>
      </button>
      <div class="accordion-detail" style="display:none">
        <div class="accordion-detail-inner">
          ${detailBody}
        </div>
      </div>
    </div>`;
}

function buildStandardDetail(p: ProviderDefinition): string {
  const modelSection = buildModelSection(p);
  return `
          <div class="api-field-group">
            <label class="api-field-label">環境変数 / APIキー</label>
            <div class="api-key-row">
              <input type="text" class="api-env-input" value="${p.env}" data-default-env="${p.env}" />
              <div class="api-key-input-wrap">
                <input type="password" class="api-key-input" placeholder="APIキーを入力" data-field="api-key" />
                <button class="api-visibility-btn" type="button" title="表示切替">
                  <span class="material-symbols-outlined">visibility</span>
                </button>
              </div>
              <button class="btn-api-save" type="button" data-provider-id="${p.id}">環境変数に保存</button>
            </div>
          </div>
          <div class="api-field-group">
            <label class="api-field-label">Base URL</label>
            <div class="api-baseurl-row">
              <input type="text" class="api-baseurl-input" value="${p.defaultBaseUrl}" data-default-url="${p.defaultBaseUrl}" data-field="base-url" />
              <button class="btn-reset-url" type="button">既定値に戻す</button>
            </div>
          </div>
          ${modelSection}
          <div class="api-actions">
            <button class="btn-test-send" type="button">
              <span class="material-symbols-outlined">cable</span>
              テスト送信
            </button>
          </div>`;
}

function buildGoogleSttDetail(_p: ProviderDefinition): string {
  return `
          <div class="google-stt-oauth-section">
            <div class="google-stt-adc-status-row">
              <span class="google-stt-adc-status" data-field="auth-state">Googleに未接続</span>
              <span class="google-stt-adc-quota" data-field="auth-account" hidden></span>
            </div>
            <p class="google-stt-project-error" data-field="auth-error" style="display:none;"></p>
            <div class="google-stt-oauth-actions">
              <button class="btn-google-auth-login" type="button">
                <span class="material-symbols-outlined">login</span>
                Googleにログイン
              </button>
              <button class="btn-google-auth-retry-consent" type="button" hidden>
                <span class="material-symbols-outlined">refresh</span>
                同意を再取得してログイン
              </button>
              <button class="btn-google-auth-switch" type="button" hidden>
                <span class="material-symbols-outlined">switch_account</span>
                アカウントを切り替える
              </button>
              <button class="btn-google-auth-logout" type="button" hidden>
                <span class="material-symbols-outlined">logout</span>
                ログアウト
              </button>
              <button class="btn-google-auth-revoke" type="button" hidden>
                <span class="material-symbols-outlined">link_off</span>
                Google側のアクセス権も取り消す
              </button>
            </div>
            <p class="google-stt-login-notice" data-field="login-notice">※ ログイン後、短い同梱音声（ja-JP）で接続確認を自動で行います（追加クリック不要）。</p>
            <p class="google-stt-revoke-note">※ アクセス権の取り消しは同じGoogle Cloud OAuthプロジェクトの他クライアントやトークンにも影響する可能性があります。</p>
            <div class="google-stt-onboarding-status" data-field="onboarding-status-panel" hidden>
              <span class="material-symbols-outlined spin">sync</span>
              <span data-field="onboarding-status-text">Google Cloudを準備しています…</span>
            </div>
            <div class="google-stt-api-panel" data-field="onboarding-action-panel" hidden>
              <p class="google-stt-api-panel-title" data-field="onboarding-action-title"></p>
              <p class="google-stt-api-panel-body" data-field="onboarding-action-reason"></p>
              <p class="google-stt-api-panel-meta" data-field="onboarding-action-meta" hidden></p>
              <div class="google-stt-api-panel-actions">
                <button class="btn-google-onboarding-retry" type="button" hidden>再試行</button>
                <button class="btn-google-onboarding-switch" type="button" hidden>アカウントを切り替える</button>
              </div>
            </div>
            <div class="google-stt-diagnostics">
              <span data-field="diag-project-list">Project一覧: 未取得</span>
              <span data-field="diag-project-state">選択Project ID: 未接続</span>
            </div>
            <p class="google-stt-setup-guidance" data-field="setup-guidance"></p>
            <div class="google-stt-legacy-banner" data-field="legacy-project-banner" hidden>
              <span>以前の設定値（<code data-field="legacy-project-value"></code>）があります。現在のGoogleアカウントでは未確認です。</span>
              <button class="btn-google-stt-confirm-legacy-project" type="button">このProject IDを確定</button>
            </div>
          </div>

          <div class="api-field-group">
            <label class="api-field-label">リージョン <span class="api-field-required">*</span></label>
            <select class="google-stt-location" data-field="location">
              <option value="us-central1">us-central1</option>
              <option value="asia-southeast1">asia-southeast1</option>
              <option value="europe-west4">europe-west4</option>
            </select>
          </div>

          <div class="api-field-group">
            <label class="api-field-label">認識言語</label>
            <select class="google-stt-language-code" data-field="language-code">
              <option value="ja-JP" selected>日本語（ja-JP）</option>
              <option value="en-US">英語（en-US）</option>
            </select>
          </div>

          <div class="api-field-group">
            <label class="api-field-label">認識モデル</label>
            <select class="model-select" data-field="model" disabled>
              <option value="chirp_2" selected>chirp_2</option>
            </select>
          </div>

          <div class="google-stt-advanced-toggle">
            <button type="button" class="btn-google-stt-advanced" data-field="advanced-toggle" aria-expanded="false">
              <span class="material-symbols-outlined accordion-chevron">chevron_right</span>
              別のProjectを使う・詳細設定
            </button>
          </div>
          <div class="google-stt-advanced-content" data-field="advanced-content" hidden>
            <div class="api-field-group">
              <label class="api-field-label">Google Cloud プロジェクト <span class="api-field-required">*</span></label>
              <div class="google-stt-project-row">
                <select class="google-stt-project-select" data-field="project-id-select" disabled>
                  <option value="">詳細設定を開くと取得します</option>
                </select>
                <input type="text" class="google-stt-project-input" data-field="project-id-input"
                       placeholder="Project IDを入力" hidden disabled />
                <button class="btn-google-stt-confirm-project" type="button" hidden disabled>
                  このProjectを使う
                </button>
                <button class="btn-google-stt-refresh-projects" type="button" disabled>
                  <span class="material-symbols-outlined">refresh</span>
                  再取得
                </button>
              </div>
              <p class="google-stt-project-error" data-field="project-error" style="display:none;"></p>
            </div>
            <div class="api-field-group">
              <label class="api-field-label">Recognizer ID</label>
              <input type="text" class="google-stt-recognizer-id" data-field="recognizer-id"
                     value="_" />
            </div>
            <div class="api-field-group">
              <label class="api-field-label">詳細な確認</label>
              <p class="google-stt-test-description">同梱された短い日本語音声（ja-JP）で手動接続テストを行います</p>
              <button class="btn-google-stt-builtin-test" type="button">
                <span class="material-symbols-outlined">mic</span>
                準備して接続テスト
              </button>
              <button class="btn-google-stt-select-file" type="button">
                <span class="material-symbols-outlined">folder_open</span>
                別の音声ファイルで試す
              </button>
              <span class="google-stt-selected-file" data-field="selected-file" style="display:none;"></span>
            </div>
          </div>

          <div class="google-stt-recognize-section">
            <div class="google-stt-api-panel" data-field="api-enable-confirm-panel" hidden>
              <p class="google-stt-api-panel-title">Speech-to-Text API がまだ有効化されていません</p>
              <p class="google-stt-api-panel-body">
                対象Project（<code data-field="enable-target-project"></code>）で
                <code data-field="enable-target-service">speech.googleapis.com</code> を有効化してから接続テストを再実行しますか？
              </p>
              <div class="google-stt-api-panel-actions">
                <button class="btn-google-stt-confirm-enable-api" type="button">有効化してテストを続行</button>
                <button class="btn-google-stt-cancel-enable-api" type="button">キャンセル</button>
              </div>
            </div>
            <div class="google-stt-api-panel google-stt-api-fallback" data-field="api-fallback-panel" hidden>
              <p class="google-stt-api-panel-title" data-field="fallback-title">API準備を続行できませんでした</p>
              <p class="google-stt-api-panel-body" data-field="fallback-reason"></p>
              <p class="google-stt-api-panel-meta">
                対象Project: <code data-field="fallback-project"></code>
                <span data-field="fallback-permission-wrap" hidden> / 必要な権限: <code data-field="fallback-permission"></code></span>
              </p>
              <div class="google-stt-api-panel-actions">
                <button class="btn-google-stt-open-console" type="button">Google Cloud Console で開く</button>
                <button class="btn-google-stt-recheck-api" type="button">状態を再確認</button>
              </div>
            </div>
            <div class="google-stt-result" data-field="recognize-result" style="display:none;"></div>
          </div>`;
}

function buildXiaomiMimoAsrDetail(p: ProviderDefinition): string {
  return `
          <div class="api-field-group">
            <label class="api-field-label">環境変数 / APIキー</label>
            <div class="api-key-row">
              <input type="text" class="api-env-input" value="${p.env}" data-default-env="${p.env}" />
              <div class="api-key-input-wrap">
                <input type="password" class="api-key-input" placeholder="APIキーを入力" data-field="api-key" />
                <button class="api-visibility-btn" type="button" title="表示切替">
                  <span class="material-symbols-outlined">visibility</span>
                </button>
              </div>
              <button class="btn-api-save" type="button" data-provider-id="${p.id}">環境変数に保存</button>
            </div>
          </div>
          <div class="api-field-group">
            <label class="api-field-label">Base URL</label>
            <div class="api-baseurl-row">
              <input type="text" class="api-baseurl-input" value="${p.defaultBaseUrl}" data-default-url="${p.defaultBaseUrl}" data-field="base-url" />
              <button class="btn-reset-url" type="button">既定値に戻す</button>
            </div>
          </div>
          <div class="api-field-group">
            <label class="api-field-label">認識言語</label>
            <select class="google-stt-language-code" data-field="language-code">
              <option value="auto" selected>自動検出（auto）</option>
              <option value="en">English（en）</option>
              <option value="zh">Chinese（zh）</option>
            </select>
          </div>
          <div class="api-field-group">
            <label class="api-field-label">認識モデル</label>
            <select class="model-select" data-field="model" disabled>
              <option value="mimo-v2.5-asr" selected>mimo-v2.5-asr</option>
            </select>
          </div>
          <div class="google-stt-advanced-toggle">
            <button type="button" class="btn-google-stt-advanced" data-field="advanced-toggle" aria-expanded="false">
              <span class="material-symbols-outlined accordion-chevron">chevron_right</span>
              詳細設定
            </button>
          </div>
          <div class="google-stt-advanced-content" data-field="advanced-content" hidden>
            <div class="api-field-group">
              <label class="api-field-label">詳細な確認</label>
              <button class="btn-google-stt-select-file btn-mimo-asr-select-file" type="button">
                <span class="material-symbols-outlined">folder_open</span>
                別の音声ファイルで試す
              </button>
            </div>
          </div>
          <div class="google-stt-recognize-section">
            <p class="google-stt-test-description">同梱された短い英語音声（en）で確認します</p>
            <button class="btn-google-stt-builtin-test btn-mimo-asr-builtin-test" type="button">
              <span class="material-symbols-outlined">mic</span>
              接続・認識テスト
            </button>
            <div class="google-stt-result" data-field="recognize-result" hidden></div>
          </div>`;
}

function buildModelSection(p: ProviderDefinition): string {
  if (p.modelSource === "manual" && !p.staticModels?.length) {
    return `
    <div class="api-field-group">
      <label class="api-field-label">既定モデル</label>
      <div class="model-manual-row">
        <input type="text" class="model-manual-input" placeholder="モデルIDを入力" value="${p.defaultModel || ""}" data-field="model" />
      </div>
      <p class="model-hint">このプロバイダーはモデル一覧の自動取得に対応していません。モデルIDを直接入力してください。</p>
    </div>`;
  }

  if (p.modelSource === "static" && p.staticModels?.length) {
    const options = p.staticModels.map(m =>
      `<option value="${m}" ${m === p.defaultModel ? "selected" : ""}>${m}</option>`
    ).join("");
    return `
    <div class="api-field-group">
      <label class="api-field-label">既定モデル</label>
      <div class="model-select-row">
        <select class="model-select" data-field="model">
          <option value="">モデルを選択...</option>
          ${options}
          ${p.allowManualModel ? '<option value="__manual__">モデルIDを直接入力...</option>' : ""}
        </select>
      </div>
      ${p.allowManualModel ? '<input type="text" class="model-manual-input" placeholder="モデルIDを入力" style="display:none;" data-field="model-manual" />' : ""}
    </div>`;
  }

  const preferredOpts = (p.preferredModels || []).map(m =>
    `<option value="${m}" ${m === p.defaultModel ? "selected" : ""}>${m}</option>`
  ).join("");

  const fetchBtnLabel = "モデル一覧を取得";

  return `
    <div class="api-field-group">
      <label class="api-field-label">既定モデル</label>
      <div class="model-select-row">
        <select class="model-select" data-field="model">
          <option value="">モデルを選択...</option>
          ${preferredOpts ? `<optgroup label="推奨モデル">${preferredOpts}</optgroup>` : ""}
          ${p.allowManualModel ? '<option value="__manual__">モデルIDを直接入力...</option>' : ""}
        </select>
        <button class="btn-fetch-models" type="button" data-provider-id="${p.id}">
          <span class="material-symbols-outlined">refresh</span>
          ${fetchBtnLabel}
        </button>
      </div>
      ${p.allowManualModel ? '<input type="text" class="model-manual-input" placeholder="モデルIDを入力" style="display:none;" data-field="model-manual" />' : ""}
    </div>`;
}

export function buildProviderSection(
  title: string,
  description: string,
  providers: ProviderDefinition[],
): string {
  const cards = providers.map((p, i) => providerAccordionItem(p, i)).join("");
  return `
    <div class="api-section">
      <div class="api-section-header">
        <h4 class="api-section-title">${title}</h4>
        <p class="api-section-desc">${description}</p>
      </div>
      <div class="accordion-container">
        ${cards}
      </div>
    </div>`;
}

export function buildAsrApiSettingsPage(sidebarHtml: string): string {
  return `
  <div class="settings-layout">
    ${sidebarHtml}
    <div class="settings-content">
      <div class="settings-content-header">
        <h2 class="settings-content-title">ASR用API連携</h2>
      </div>
      <div class="settings-content-body">
        <div class="settings-content-inner">
          ${buildProviderSection("ASR用API連携", "文字起こしエンジン（ASR）の認証情報を管理します。", visibleAsrProviders)}
        </div>
      </div>
    </div>
  </div>
`;
}

export function buildLlmApiSettingsPage(sidebarHtml: string): string {
  return `
  <div class="settings-layout">
    ${sidebarHtml}
    <div class="settings-content">
      <div class="settings-content-header">
        <h2 class="settings-content-title">補正LLM用API連携</h2>
      </div>
      <div class="settings-content-body">
        <div class="settings-content-inner">
          ${buildProviderSection("補正LLM用API連携", "文字起こしの補正、翻訳、要約、統合処理に使用する言語モデル（LLM）の認証情報を管理します。", cloudLlmProviders)}
        </div>
      </div>
    </div>
  </div>
`;
}
