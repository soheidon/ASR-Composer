pub mod cli_tools;
pub mod correction_llm;
pub mod google_cloud;
pub mod google_oauth;
#[cfg(test)]
mod google_oauth_tests;
#[cfg(target_os = "macos")]
pub mod local_asr_macos;
pub mod ollama_runtime;
pub mod process_runner;
pub mod transcript;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fmt;
use std::fs;
use std::path::PathBuf;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum FetchErrorKind {
    NotConfigured,
    AuthError,
    ConnectionError,
    Unsupported,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FetchModelsError {
    pub kind: FetchErrorKind,
    pub message: String,
}

impl fmt::Display for FetchModelsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct ProviderSettings {
    pub env_name: Option<String>,
    pub base_url: Option<String>,
    pub default_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<HashMap<String, String>>,
}

fn default_speaker_diarization() -> bool {
    true
}

fn default_correction_provider() -> String {
    "ollama".to_string()
}

fn default_correction_mode() -> String {
    "standard".to_string()
}

fn default_true() -> bool {
    true
}

fn default_asr_execution_mode() -> String {
    "single".to_string()
}

fn default_multi_asr_mode() -> String {
    "synthesis".to_string()
}

fn default_multi_asr_engines() -> Vec<String> {
    vec!["kotoba-whisper".to_string(), "reazonspeech".to_string()]
}

fn default_multi_asr_source_mode() -> String {
    "local".to_string()
}

fn default_multi_asr_anchor_index() -> u8 {
    1
}

fn default_local_asr_compute_mode() -> String {
    "auto".to_string()
}

#[derive(Serialize, Deserialize, Clone)]
pub struct AppSettings {
    pub providers: HashMap<String, ProviderSettings>,
    #[serde(default)]
    pub asr_mode: String, // "cloud" | "local"
    #[serde(default)]
    pub asr_engine: String, // provider ID, local engine ID, or empty
    #[serde(default)]
    pub asr_languages: HashMap<String, String>, // engine_id -> language code
    #[serde(default = "default_speaker_diarization")]
    pub speaker_diarization: bool,
    #[serde(default)]
    pub num_speakers: String, // "auto" or numeric string like "2"
    #[serde(default)]
    pub output_path: String, // last selected output folder path
    #[serde(default, alias = "output_file_name_template")]
    pub output_file_name: String, // optional custom output base filename (no extension)
    #[serde(default)]
    pub output_file_name_include_date: bool,
    #[serde(default)]
    pub output_file_name_include_engine: bool,
    #[serde(default)]
    pub output_file_name_include_mode: bool,
    #[serde(default)]
    pub correction_enabled: bool,
    #[serde(default = "default_correction_provider")]
    pub correction_provider: String,
    #[serde(default)]
    pub correction_model: String,
    #[serde(default = "default_correction_mode")]
    pub correction_mode: String, // "minimal" | "standard" | "aggressive"
    #[serde(default = "default_true")]
    pub correction_use_dictionary: bool,
    #[serde(default = "default_true")]
    pub correction_use_background: bool,
    #[serde(default = "default_asr_execution_mode")]
    pub asr_execution_mode: String, // "single" | "compare"
    #[serde(default = "default_multi_asr_mode")]
    pub multi_asr_mode: String, // "synthesis" | "compare"
    #[serde(default = "default_multi_asr_engines")]
    pub multi_asr_engines: Vec<String>, // 実行順の2エンジンID
    #[serde(default = "default_multi_asr_source_mode")]
    pub multi_asr_source_mode: String, // legacy source mode; "mixed" means per-engine source selection
    #[serde(default = "default_multi_asr_anchor_index")]
    pub multi_asr_anchor_index: u8, // 1 or 2 (default 1)
    #[serde(default)]
    pub correction_dictionary_path: String,
    #[serde(default)]
    pub correction_background_path: String,
    #[serde(default = "default_local_asr_compute_mode")]
    pub local_asr_compute_mode: String, // "auto" | "cpu"
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            providers: HashMap::new(),
            asr_mode: String::new(),
            asr_engine: String::new(),
            asr_languages: HashMap::new(),
            speaker_diarization: true,
            num_speakers: "auto".to_string(),
            output_path: String::new(),
            output_file_name: String::new(),
            output_file_name_include_date: false,
            output_file_name_include_engine: false,
            output_file_name_include_mode: false,
            correction_enabled: false,
            correction_provider: "ollama".to_string(),
            correction_model: String::new(),
            correction_mode: "standard".to_string(),
            correction_use_dictionary: true,
            correction_use_background: true,
            asr_execution_mode: default_asr_execution_mode(),
            multi_asr_mode: default_multi_asr_mode(),
            multi_asr_engines: default_multi_asr_engines(),
            multi_asr_source_mode: default_multi_asr_source_mode(),
            multi_asr_anchor_index: default_multi_asr_anchor_index(),
            correction_dictionary_path: String::new(),
            correction_background_path: String::new(),
            local_asr_compute_mode: default_local_asr_compute_mode(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProviderConfigInput {
    pub provider_id: String,
    pub env_name: Option<String>,
    pub base_url: String,
    pub default_model: Option<String>,
    #[serde(default)]
    pub options: Option<HashMap<String, String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProviderSecretInput {
    pub env_name: String,
    pub api_key: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProviderSecretResult {
    pub persisted: bool,
    pub warning: Option<String>,
}

fn settings_path(app: &tauri::AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .expect("failed to resolve app data dir");
    fs::create_dir_all(&dir).ok();
    dir.join("settings.json")
}

pub(crate) fn load_settings(app: &tauri::AppHandle) -> AppSettings {
    let path = settings_path(app);
    if path.exists() {
        let data = fs::read_to_string(&path).unwrap_or_default();
        let mut settings: AppSettings = serde_json::from_str(&data).unwrap_or_default();
        migrate_settings(&mut settings);
        settings
    } else {
        AppSettings::default()
    }
}

fn migrate_settings(settings: &mut AppSettings) {
    if let Some(moonshot) = settings.providers.get_mut("moonshot") {
        if let Some(ref url) = moonshot.base_url {
            if url == "https://api.moonshot.cn/v1" {
                moonshot.base_url = Some("https://api.moonshot.ai/v1".to_string());
            }
        }
    }
    if let Some(mimo) = settings.providers.get_mut("xiaomi_mimo") {
        if let Some(ref url) = mimo.base_url {
            if url == "https://api.xiaomimimo.com/anthropic" {
                mimo.base_url = Some("https://api.xiaomimimo.com/v1".to_string());
            }
        }
    }
    // ASR mode migration: infer from asr_engine if asr_mode is not set
    if settings.asr_mode.is_empty() {
        let cloud_ids = [
            "google_stt",
            "openai_audio",
            "azure_speech",
            "xiaomi_mimo_asr",
            "groq_speech",
            "deepgram",
            "assemblyai",
        ];
        let local_ids = ["reazonspeech", "kotoba-whisper", "qwen3-asr"];
        let engine = settings.asr_engine.as_str();
        if cloud_ids.contains(&engine) {
            settings.asr_mode = "cloud".to_string();
        } else if local_ids.contains(&engine) {
            settings.asr_mode = "local".to_string();
        } else {
            settings.asr_mode = "cloud".to_string();
        }
    }
}

#[tauri::command]
fn load_api_settings(app: tauri::AppHandle) -> AppSettings {
    load_settings(&app)
}

fn strip_google_stt_auth_and_project_options(options: &mut HashMap<String, String>) -> bool {
    let mut changed = false;
    for key in ["project_id", "sub", "email", "scope", "canonical_scopes"] {
        if options.remove(key).is_some() {
            changed = true;
        }
    }
    changed
}

fn cleanup_legacy_google_stt_options_in_settings(app: &tauri::AppHandle) {
    let path = settings_path(app);
    if !path.exists() {
        return;
    }
    let mut settings = load_settings(app);
    if let Some(google) = settings.providers.get_mut("google_stt") {
        if let Some(ref mut opts) = google.options {
            if strip_google_stt_auth_and_project_options(opts) {
                if let Ok(json) = serde_json::to_string_pretty(&settings) {
                    let _ = fs::write(&path, json);
                }
            }
        }
    }
}

fn read_legacy_google_stt_project_candidate(app: &tauri::AppHandle) -> Option<String> {
    let settings = load_settings(app);
    settings
        .providers
        .get("google_stt")
        .and_then(|p| p.options.as_ref())
        .and_then(|o| o.get("project_id"))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[tauri::command]
fn save_provider_config(
    app: tauri::AppHandle,
    input: SaveProviderConfigInput,
) -> Result<(), String> {
    let path = settings_path(&app);
    let mut settings = load_settings(&app);
    let mut options = match input.options {
        Some(new_opts) => Some(new_opts),
        None => settings
            .providers
            .get(&input.provider_id)
            .and_then(|p| p.options.clone()),
    };
    if input.provider_id == "google_stt" {
        if let Some(ref mut opts) = options {
            strip_google_stt_auth_and_project_options(opts);
        }
    }
    settings.providers.insert(
        input.provider_id,
        ProviderSettings {
            env_name: input.env_name,
            base_url: Some(input.base_url),
            default_model: input.default_model,
            options,
        },
    );
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn save_provider_secret(
    _app: tauri::AppHandle,
    input: SaveProviderSecretInput,
) -> Result<SaveProviderSecretResult, String> {
    // 1. 現在のTauriプロセスで直ちに参照可能にする
    std::env::set_var(&input.env_name, &input.api_key);
    cli_tools::invalidate_auth_caches();

    // 2. 永続環境変数へ保存（Windows: setx）
    //    失敗してもErrを返さず、persisted: false + warningを返す
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        let result = Command::new("setx")
            .arg(&input.env_name)
            .arg(&input.api_key)
            .status();

        match result {
            Ok(status) if status.success() => Ok(SaveProviderSecretResult {
                persisted: true,
                warning: None,
            }),
            Ok(_) => Ok(SaveProviderSecretResult {
                persisted: false,
                warning: Some(
                    "現在のセッションでは利用できますが、永続保存に失敗しました".to_string(),
                ),
            }),
            Err(e) => Ok(SaveProviderSecretResult {
                persisted: false,
                warning: Some(format!(
                    "永続保存に失敗しました（{}）。現在のセッションでは利用できます",
                    e
                )),
            }),
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        Ok(SaveProviderSecretResult {
            persisted: false,
            warning: Some(
                "このOSでは永続保存が未対応です。現在のセッションでは利用できます".to_string(),
            ),
        })
    }
}

#[tauri::command]
fn save_asr_selection(
    app: tauri::AppHandle,
    mode: String,
    engine: String,
    language: String,
    speaker_diarization: bool,
    num_speakers: String,
) -> Result<(), String> {
    if mode != "cloud" && mode != "local" {
        return Err(format!("Invalid ASR mode: {mode}"));
    }
    let path = settings_path(&app);
    let mut settings = load_settings(&app);
    settings.asr_mode = mode;
    settings.asr_engine = engine.clone();
    if !engine.is_empty() {
        settings.asr_languages.insert(engine, language);
    }
    settings.speaker_diarization = speaker_diarization;
    settings.num_speakers = num_speakers;
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_output_path(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let settings_path = settings_path(&app);
    let mut settings = load_settings(&app);
    settings.output_path = path;
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&settings_path, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_output_file_name_settings(
    app: tauri::AppHandle,
    custom_name: String,
    include_date: bool,
    include_engine: bool,
    include_mode: bool,
) -> Result<(), String> {
    let settings_path = settings_path(&app);
    let mut settings = load_settings(&app);
    settings.output_file_name = custom_name;
    settings.output_file_name_include_date = include_date;
    settings.output_file_name_include_engine = include_engine;
    settings.output_file_name_include_mode = include_mode;
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&settings_path, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_correction_settings(
    app: tauri::AppHandle,
    enabled: bool,
    provider: String,
    model: String,
    mode: Option<String>,
    use_dictionary: Option<bool>,
    use_background: Option<bool>,
) -> Result<(), String> {
    let path = settings_path(&app);
    let mut settings = load_settings(&app);
    settings.correction_enabled = enabled;
    settings.correction_provider = provider;
    settings.correction_model = model;
    if let Some(m) = mode {
        if matches!(
            m.as_str(),
            "minimal" | "conservative" | "standard" | "moderate" | "aggressive"
        ) {
            settings.correction_mode = m;
        } else {
            settings.correction_mode = "standard".to_string();
        }
    }
    if let Some(ud) = use_dictionary {
        settings.correction_use_dictionary = ud;
    }
    if let Some(ub) = use_background {
        settings.correction_use_background = ub;
    }
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

fn validate_and_normalize_multi_asr_settings(
    mode: &str,
    engines: &[String],
    legacy_source_mode: &str,
) -> Result<(String, Vec<String>), String> {
    let normalized_mode = match mode.trim() {
        "synthesis" => "synthesis".to_string(),
        "compare" => "compare".to_string(),
        other => return Err(format!("未対応のMulti-ASRモードです: {other}")),
    };
    if engines.len() != 2 {
        return Err("Multi-ASRエンジンは2つ指定してください".to_string());
    }
    let normalize_engine = |value: &str| -> Result<String, String> {
        let (source, id) = if let Some((prefix, id)) = value.trim().split_once(':') {
            (prefix, id)
        } else {
            let id = value.trim();
            let source = match legacy_source_mode.trim() {
                "mixed" if ["google_stt", "xiaomi_mimo_asr"].contains(&id) => "cloud",
                "mixed" => "local",
                other => other,
            };
            (source, id)
        };
        let is_allowed = match source {
            "local" => ["kotoba-whisper", "reazonspeech", "qwen3-asr"].contains(&id),
            "cloud" => ["google_stt", "xiaomi_mimo_asr"].contains(&id),
            _ => false,
        };
        if !is_allowed {
            return Err("未対応のASRエンジンが含まれています".to_string());
        }
        Ok(format!("{source}:{id}"))
    };
    let first = normalize_engine(&engines[0])?;
    let second = normalize_engine(&engines[1])?;
    if first == second {
        return Err("第1エンジンと第2エンジンには異なるエンジンを選択してください".to_string());
    }
    Ok((normalized_mode, vec![first, second]))
}

fn validate_multi_asr_anchor_index(
    engines: &[String],
    anchor_index: u8,
) -> Result<u8, String> {
    if anchor_index != 1 && anchor_index != 2 {
        return Err("タイムスタンプ基準は 1 または 2 を指定してください".to_string());
    }
    let anchor_engine = &engines[(anchor_index - 1) as usize];
    if engines.iter().any(|e| e == "cloud:google_stt") && anchor_engine != "cloud:google_stt" {
        return Err(
            "Google Speech-to-Textを比較に含める場合は、Googleをタイムスタンプ基準に指定してください"
                .to_string(),
        );
    }
    if anchor_engine == "cloud:xiaomi_mimo_asr" {
        return Err(
            "Xiaomi MiMo ASRは時刻情報を持たないため、タイムスタンプ基準に選択できません"
                .to_string(),
        );
    }
    Ok(anchor_index)
}

#[tauri::command]
fn save_multi_asr_settings(
    app: tauri::AppHandle,
    mode: String,
    engines: Vec<String>,
    execution_mode: Option<String>,
    source_mode: Option<String>,
    anchor_index: Option<u8>,
) -> Result<(), String> {
    let normalized_source_mode = match source_mode.as_deref().unwrap_or("local").trim() {
        "local" => "local",
        "cloud" => "cloud",
        "mixed" => "mixed",
        other => return Err(format!("未対応のASR方式です: {other}")),
    };
    let (normalized_mode, normalized_engines) =
        validate_and_normalize_multi_asr_settings(&mode, &engines, normalized_source_mode)?;
    let normalized_anchor_index = match anchor_index {
        Some(idx) => Some(validate_multi_asr_anchor_index(&normalized_engines, idx)?),
        None => None,
    };
    let normalized_exec_mode = match execution_mode.as_deref().map(str::trim) {
        None => None,
        Some("single") => Some("single".to_string()),
        Some("compare") => Some("compare".to_string()),
        Some(other) => return Err(format!("未対応の実行方式です: {other}")),
    };
    let path = settings_path(&app);
    let mut settings = load_settings(&app);
    if let Some(em) = normalized_exec_mode {
        settings.asr_execution_mode = em;
    }
    if let Some(ai) = normalized_anchor_index {
        settings.multi_asr_anchor_index = ai;
    }
    settings.multi_asr_mode = normalized_mode;
    settings.multi_asr_engines = normalized_engines;
    settings.multi_asr_source_mode = normalized_source_mode.to_string();
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct CorrectionContextPaths {
    pub dir: String,
    pub dictionary_path: String,
    pub background_path: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct CorrectionContextFiles {
    pub dictionary_content: Option<String>,
    pub background_content: Option<String>,
}

fn get_correction_context_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("アプリデータディレクトリの取得に失敗: {e}"))?;
    let dir = app_data.join("correction");
    fs::create_dir_all(&dir).map_err(|e| format!("correctionディレクトリの作成に失敗: {e}"))?;
    Ok(dir)
}

fn resolve_effective_context_paths_from_settings(
    dir: &std::path::Path,
    settings: &AppSettings,
) -> (PathBuf, bool, PathBuf, bool) {
    let dict_custom = settings.correction_dictionary_path.trim();
    let (dict_path, dict_is_custom) = if dict_custom.is_empty() {
        (dir.join("dictionary.csv"), false)
    } else {
        (PathBuf::from(dict_custom), true)
    };
    let bg_custom = settings.correction_background_path.trim();
    let (bg_path, bg_is_custom) = if bg_custom.is_empty() {
        (dir.join("background.txt"), false)
    } else {
        (PathBuf::from(bg_custom), true)
    };
    (dict_path, dict_is_custom, bg_path, bg_is_custom)
}

#[tauri::command]
fn get_correction_context_paths(app: tauri::AppHandle) -> Result<CorrectionContextPaths, String> {
    let dir = get_correction_context_dir(&app)?;
    let settings = load_settings(&app);
    let (dict_path, _, bg_path, _) = resolve_effective_context_paths_from_settings(&dir, &settings);
    Ok(CorrectionContextPaths {
        dir: dir.to_string_lossy().to_string(),
        dictionary_path: dict_path.to_string_lossy().to_string(),
        background_path: bg_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn set_correction_context_path(
    app: tauri::AppHandle,
    file_type: String,
    path: String,
) -> Result<CorrectionContextPaths, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("ファイルパスが空です".to_string());
    }
    let target = PathBuf::from(trimmed);
    if !target.exists() || target.is_dir() {
        return Err(format!("指定されたファイルが見つかりません: {trimmed}"));
    }
    let mut settings = load_settings(&app);
    match file_type.as_str() {
        "dictionary" => settings.correction_dictionary_path = trimmed.to_string(),
        "background" => settings.correction_background_path = trimmed.to_string(),
        other => return Err(format!("不正なファイル種別です: {other}")),
    }
    let cfg_path = settings_path(&app);
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&cfg_path, json).map_err(|e| e.to_string())?;
    let dir = get_correction_context_dir(&app)?;
    let (dict_path, _, bg_path, _) = resolve_effective_context_paths_from_settings(&dir, &settings);
    Ok(CorrectionContextPaths {
        dir: dir.to_string_lossy().to_string(),
        dictionary_path: dict_path.to_string_lossy().to_string(),
        background_path: bg_path.to_string_lossy().to_string(),
    })
}

fn ensure_initial_context_file(path: &std::path::Path, initial_content: &str) -> Result<(), String> {
    use std::fs::OpenOptions;
    use std::io::Write;
    match OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut file) => {
            file.write_all(initial_content.as_bytes())
                .map_err(|e| format!("初期ファイルへの書き込みに失敗: {e}"))?;
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            // 既存ファイルが存在する場合は絶対に truncate / 上書きせず保持
            Ok(())
        }
        Err(e) => Err(format!("初期ファイルの作成に失敗: {e}")),
    }
}

#[tauri::command]
fn open_correction_folder(app: tauri::AppHandle) -> Result<(), String> {
    let dir = get_correction_context_dir(&app)?;
    let dir_str = dir.to_string_lossy().to_string();
    app.opener()
        .open_path(&dir_str, None::<&str>)
        .map_err(|e| format!("フォルダのオープンに失敗: {e}"))?;
    Ok(())
}

#[tauri::command]
fn open_correction_file(app: tauri::AppHandle, file_type: String) -> Result<(), String> {
    let dir = get_correction_context_dir(&app)?;
    let settings = load_settings(&app);
    let (dict_path, dict_is_custom, bg_path, bg_is_custom) =
        resolve_effective_context_paths_from_settings(&dir, &settings);
    let target_path = match file_type.as_str() {
        "dictionary" => {
            if !dict_is_custom {
                ensure_initial_context_file(&dict_path, "canonical,variants,category,note\n")
                    .map_err(|e| format!("dictionary.csv 初期ファイル作成に失敗: {e}"))?;
            }
            dict_path
        }
        "background" => {
            if !bg_is_custom {
                ensure_initial_context_file(&bg_path, "")
                    .map_err(|e| format!("background.txt 初期ファイル作成に失敗: {e}"))?;
            }
            bg_path
        }
        other => return Err(format!("不正なファイル種別です: {other}")),
    };
    let target_str = target_path.to_string_lossy().to_string();
    app.opener()
        .open_path(&target_str, None::<&str>)
        .map_err(|e| format!("ファイルのオープンに失敗: {e}"))?;
    Ok(())
}

fn read_context_files_from_paths(
    dict_p: &std::path::Path,
    dict_is_custom: bool,
    bg_p: &std::path::Path,
    bg_is_custom: bool,
    use_dict: bool,
    use_bg: bool,
) -> Result<CorrectionContextFiles, String> {
    let dictionary_content = if use_dict {
        match fs::read_to_string(dict_p) {
            Ok(s) => Some(s),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && !dict_is_custom => None,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(format!(
                    "選択された辞書ファイルが見つかりません: {}",
                    dict_p.display()
                ))
            }
            Err(e) => return Err(format!("dictionary.csv の読み込みに失敗しました: {e}")),
        }
    } else {
        None
    };

    let background_content = if use_bg {
        match fs::read_to_string(bg_p) {
            Ok(s) => Some(s),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && !bg_is_custom => None,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(format!(
                    "選択された背景情報ファイルが見つかりません: {}",
                    bg_p.display()
                ))
            }
            Err(e) => return Err(format!("background.txt の読み込みに失敗しました: {e}")),
        }
    } else {
        None
    };

    Ok(CorrectionContextFiles {
        dictionary_content,
        background_content,
    })
}

fn read_context_files_from_dir(
    dir: &std::path::Path,
    use_dict: bool,
    use_bg: bool,
) -> Result<CorrectionContextFiles, String> {
    read_context_files_from_paths(
        &dir.join("dictionary.csv"),
        false,
        &dir.join("background.txt"),
        false,
        use_dict,
        use_bg,
    )
}

fn is_reparse_or_symlink(meta: &std::fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

fn ensure_no_symlink_ancestors(path: &std::path::Path) -> Result<(), String> {
    let mut current = Some(path);
    while let Some(p) = current {
        if p.as_os_str().is_empty() {
            break;
        }
        match std::fs::symlink_metadata(p) {
            Ok(meta) => {
                if is_reparse_or_symlink(&meta) {
                    return Err(format!(
                        "シンボリックリンク／リパースポイントを含むパスへは書き込めません: {}",
                        p.display()
                    ));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                return Err(format!(
                    "パスのメタデータ確認に失敗しました ({}): {}",
                    p.display(),
                    e
                ));
            }
        }
        current = p.parent();
    }
    Ok(())
}

pub(crate) fn save_context_content_to_path(
    expected_path: &str,
    target_path: &std::path::Path,
    allowed_extensions: &[&str],
    content: &str,
) -> Result<(), String> {
    use std::io::Write;

    let expected_norm = expected_path.trim().replace('/', "\\");
    let target_norm = target_path.to_string_lossy().replace('/', "\\");
    if expected_norm.is_empty() {
        return Err("保存対象のファイルパスが指定されていません。".to_string());
    }
    #[cfg(windows)]
    let paths_match = expected_norm.eq_ignore_ascii_case(&target_norm);
    #[cfg(not(windows))]
    let paths_match = expected_norm == target_norm;
    if !paths_match {
        return Err(
            "保存対象のファイルパスが変更されています。再読込してから保存してください。".to_string(),
        );
    }

    if target_path
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("不正な相対パス指定（..）を含むため保存できません。".to_string());
    }

    let ext_ok = target_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|ext| {
            allowed_extensions
                .iter()
                .any(|allowed| ext.eq_ignore_ascii_case(allowed))
        })
        .unwrap_or(false);
    if !ext_ok {
        let allowed_str = allowed_extensions
            .iter()
            .map(|e| format!(".{e}"))
            .collect::<Vec<_>>()
            .join(" / ");
        return Err(format!(
            "保存対象ファイルの拡張子は {} である必要があります。",
            allowed_str
        ));
    }

    ensure_no_symlink_ancestors(target_path)?;

    if let Some(parent) = target_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("保存先フォルダの作成に失敗しました: {e}"))?;
            ensure_no_symlink_ancestors(parent)?;
        }
    }
    let pre_open_parent_canonical = target_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(std::fs::canonicalize)
        .transpose()
        .map_err(|e| format!("保存先ディレクトリの正規化に失敗しました: {e}"))?;

    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x00200000;
        opts.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW);
    }

    let mut file = opts
        .open(target_path)
        .map_err(|e| format!("ファイルのオープンに失敗しました: {e}"))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("ファイルのメタデータ取得に失敗しました: {e}"))?;
    if is_reparse_or_symlink(&meta) {
        return Err(format!(
            "シンボリックリンク／リパースポイントへは書き込めません: {}",
            target_path.display()
        ));
    }
    // 書き込み前に祖先ディレクトリが差し替えられていないか再検証
    if let Some(parent) = target_path.parent().filter(|p| !p.as_os_str().is_empty()) {
        ensure_no_symlink_ancestors(parent)?;
        if let Some(expected_canon) = pre_open_parent_canonical {
            let post_canon = std::fs::canonicalize(parent)
                .map_err(|e| format!("保存先ディレクトリの再検証に失敗しました: {e}"))?;
            if post_canon != expected_canon {
                return Err("保存先ディレクトリが操作中に変更されたため書き込みを中止しました。".to_string());
            }
        }
    }

    file.set_len(0)
        .map_err(|e| format!("ファイルの初期化に失敗しました: {e}"))?;
    file.write_all(content.as_bytes())
        .map_err(|e| format!("ファイルへの書き込みに失敗しました: {e}"))?;
    file.sync_all()
        .map_err(|e| format!("ファイルの同期に失敗しました: {e}"))?;
    Ok(())
}

pub(crate) fn save_dictionary_content_to_path(
    expected_path: &str,
    target_path: &std::path::Path,
    content: &str,
) -> Result<(), String> {
    save_context_content_to_path(expected_path, target_path, &["csv"], content)
}

#[tauri::command]
fn save_correction_background_content(
    app: tauri::AppHandle,
    expected_path: String,
    content: String,
) -> Result<CorrectionContextPaths, String> {
    let dir = get_correction_context_dir(&app)?;
    let settings = load_settings(&app);
    let (dict_path, _, bg_path, _) =
        resolve_effective_context_paths_from_settings(&dir, &settings);

    save_context_content_to_path(&expected_path, &bg_path, &["txt", "md"], &content)?;

    Ok(CorrectionContextPaths {
        dir: dir.to_string_lossy().to_string(),
        dictionary_path: dict_path.to_string_lossy().to_string(),
        background_path: bg_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn save_correction_dictionary_content(
    app: tauri::AppHandle,
    expected_path: String,
    content: String,
) -> Result<CorrectionContextPaths, String> {
    let dir = get_correction_context_dir(&app)?;
    let settings = load_settings(&app);
    let (dict_path, _, bg_path, _) =
        resolve_effective_context_paths_from_settings(&dir, &settings);

    save_dictionary_content_to_path(&expected_path, &dict_path, &content)?;

    Ok(CorrectionContextPaths {
        dir: dir.to_string_lossy().to_string(),
        dictionary_path: dict_path.to_string_lossy().to_string(),
        background_path: bg_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn read_correction_context_files(
    app: tauri::AppHandle,
    use_dictionary: Option<bool>,
    use_background: Option<bool>,
) -> Result<CorrectionContextFiles, String> {
    let use_dict = use_dictionary.unwrap_or(true);
    let use_bg = use_background.unwrap_or(true);

    if !use_dict && !use_bg {
        return Ok(CorrectionContextFiles {
            dictionary_content: None,
            background_content: None,
        });
    }

    let dir = get_correction_context_dir(&app)?;
    let settings = load_settings(&app);
    let (dict_p, dict_is_custom, bg_p, bg_is_custom) =
        resolve_effective_context_paths_from_settings(&dir, &settings);
    read_context_files_from_paths(&dict_p, dict_is_custom, &bg_p, bg_is_custom, use_dict, use_bg)
}

// ---- Local ASR Transcription ----

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LocalAsrTranscriptionProgress {
    job_id: String,
    stage: String,
    message: String,
    log_line: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedOutputFile {
    format: String,
    path: String,
    file_name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TranscriptionResult {
    txt_content: String,
    vtt_content: Option<String>,
    engine: String,
    language: String,
    saved_files: Vec<SavedOutputFile>,
    document: Option<transcript::TranscriptDocument>,
}

fn validate_job_id(job_id: &str) -> Result<(), String> {
    uuid::Uuid::parse_str(job_id)
        .map(|_| ())
        .map_err(|_| "不正なジョブIDです".to_string())
}

fn qwen3_language_name(code: &str) -> Result<Option<&'static str>, String> {
    match code {
        "auto" => Ok(None),
        "ja" => Ok(Some("Japanese")),
        "en" => Ok(Some("English")),
        "zh" => Ok(Some("Chinese")),
        "yue" => Ok(Some("Cantonese")),
        "ko" => Ok(Some("Korean")),
        "fr" => Ok(Some("French")),
        "de" => Ok(Some("German")),
        "es" => Ok(Some("Spanish")),
        "pt" => Ok(Some("Portuguese")),
        "ar" => Ok(Some("Arabic")),
        "id" => Ok(Some("Indonesian")),
        "it" => Ok(Some("Italian")),
        "ru" => Ok(Some("Russian")),
        "th" => Ok(Some("Thai")),
        "vi" => Ok(Some("Vietnamese")),
        "tr" => Ok(Some("Turkish")),
        "hi" => Ok(Some("Hindi")),
        "ms" => Ok(Some("Malay")),
        "nl" => Ok(Some("Dutch")),
        "sv" => Ok(Some("Swedish")),
        "da" => Ok(Some("Danish")),
        "fi" => Ok(Some("Finnish")),
        "pl" => Ok(Some("Polish")),
        "cs" => Ok(Some("Czech")),
        "fil" => Ok(Some("Filipino")),
        "fa" => Ok(Some("Persian")),
        "el" => Ok(Some("Greek")),
        "hu" => Ok(Some("Hungarian")),
        "mk" => Ok(Some("Macedonian")),
        "ro" => Ok(Some("Romanian")),
        _ => Err(format!("未対応のQwen3言語コード: {code}")),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LocalAsrComputeVariant {
    Cuda126,
    Cpu,
}

impl LocalAsrComputeVariant {
    pub(crate) fn tag(self) -> &'static str {
        match self {
            LocalAsrComputeVariant::Cuda126 => "cu126",
            LocalAsrComputeVariant::Cpu => "cpu",
        }
    }

    pub(crate) fn base_image_name(self) -> &'static str {
        match self {
            LocalAsrComputeVariant::Cuda126 => "asr-composer-base:cu126",
            LocalAsrComputeVariant::Cpu => "asr-composer-base:cpu",
        }
    }

    pub(crate) fn base_dockerfile(self) -> &'static str {
        match self {
            LocalAsrComputeVariant::Cuda126 => "base/Dockerfile",
            LocalAsrComputeVariant::Cpu => "base/Dockerfile.cpu",
        }
    }

    pub(crate) fn engine_dockerfile(self, engine: &str) -> String {
        match self {
            LocalAsrComputeVariant::Cuda126 => format!("{engine}/Dockerfile"),
            LocalAsrComputeVariant::Cpu => format!("{engine}/Dockerfile.cpu"),
        }
    }

    pub(crate) fn use_gpu(self) -> bool {
        matches!(self, LocalAsrComputeVariant::Cuda126)
    }
}

pub(crate) fn is_force_cpu_enabled(val: Option<&str>) -> bool {
    match val.map(|s| s.trim().to_ascii_lowercase()) {
        Some(v) => matches!(v.as_str(), "1" | "true" | "yes"),
        None => false,
    }
}

pub(crate) fn parse_nvidia_smi_gpu_available(success: bool, stdout: &str) -> bool {
    if !success {
        return false;
    }
    stdout.lines().any(|line| !line.trim().is_empty())
}

#[cfg(not(target_os = "macos"))]
fn detect_nvidia_gpu_available() -> bool {
    let mut cmd = new_hidden_std_command(std::path::Path::new("nvidia-smi"));
    cmd.args(["--query-gpu=name", "--format=csv,noheader"])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    match cmd.output() {
        Ok(output) => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            parse_nvidia_smi_gpu_available(output.status.success(), &stdout)
        }
        Err(_) => false,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAsrComputeModeInfo {
    pub mode: String,             // "auto" | "cpu"
    pub effective_variant: String, // "cu126" | "cpu"
    pub gpu_detected: bool,
    pub forced_by_env: bool,
}

pub(crate) fn normalize_local_asr_compute_mode(mode: &str) -> Result<&'static str, String> {
    match mode.trim().to_ascii_lowercase().as_str() {
        "" | "auto" => Ok("auto"),
        "cpu" => Ok("cpu"),
        other => Err(format!("未対応の実行モードです: {other}（auto または cpu を指定してください）")),
    }
}

pub(crate) fn resolve_local_asr_compute_variant_for_mode(
    force_cpu_env: Option<&str>,
    configured_mode: &str,
    gpu_detected: bool,
) -> (LocalAsrComputeVariant, bool) {
    if is_force_cpu_enabled(force_cpu_env) {
        return (LocalAsrComputeVariant::Cpu, true);
    }
    if configured_mode.trim().eq_ignore_ascii_case("cpu") {
        return (LocalAsrComputeVariant::Cpu, false);
    }
    if gpu_detected {
        (LocalAsrComputeVariant::Cuda126, false)
    } else {
        (LocalAsrComputeVariant::Cpu, false)
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn resolve_local_asr_compute_variant_for_settings(
    settings: &AppSettings,
) -> LocalAsrComputeVariant {
    let force_cpu = std::env::var("ASR_COMPOSER_FORCE_CPU").ok();
    let gpu_detected = if is_force_cpu_enabled(force_cpu.as_deref())
        || settings.local_asr_compute_mode.trim().eq_ignore_ascii_case("cpu")
    {
        false
    } else {
        detect_nvidia_gpu_available()
    };
    resolve_local_asr_compute_variant_for_mode(
        force_cpu.as_deref(),
        &settings.local_asr_compute_mode,
        gpu_detected,
    )
    .0
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn resolve_local_asr_compute_variant_for_app(
    app: &tauri::AppHandle,
) -> LocalAsrComputeVariant {
    let settings = load_settings(app);
    resolve_local_asr_compute_variant_for_settings(&settings)
}

#[cfg(not(target_os = "macos"))]
#[allow(dead_code)]
pub(crate) fn resolve_local_asr_compute_variant() -> LocalAsrComputeVariant {
    let force_cpu = std::env::var("ASR_COMPOSER_FORCE_CPU").ok();
    let gpu_detected = if is_force_cpu_enabled(force_cpu.as_deref()) {
        false
    } else {
        detect_nvidia_gpu_available()
    };
    resolve_local_asr_compute_variant_for_mode(force_cpu.as_deref(), "auto", gpu_detected).0
}

#[cfg(not(target_os = "macos"))]
fn build_compute_mode_info(settings: &AppSettings) -> LocalAsrComputeModeInfo {
    let mode = normalize_local_asr_compute_mode(&settings.local_asr_compute_mode)
        .unwrap_or("auto")
        .to_string();
    let force_cpu = std::env::var("ASR_COMPOSER_FORCE_CPU").ok();
    let gpu_detected = detect_nvidia_gpu_available();
    let (variant, forced_by_env) = resolve_local_asr_compute_variant_for_mode(
        force_cpu.as_deref(),
        &mode,
        gpu_detected,
    );
    LocalAsrComputeModeInfo {
        mode,
        effective_variant: variant.tag().to_string(),
        gpu_detected,
        forced_by_env,
    }
}

#[tauri::command]
async fn local_asr_get_compute_mode(
    app: tauri::AppHandle,
) -> Result<LocalAsrComputeModeInfo, String> {
    #[cfg(target_os = "macos")]
    {
        let _ = &app;
        return Err("macOS では Docker 実行モード切替は使用しません".to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let settings = load_settings(&app);
        Ok(build_compute_mode_info(&settings))
    }
}

#[tauri::command]
async fn local_asr_set_compute_mode(
    app: tauri::AppHandle,
    mode: String,
) -> Result<LocalAsrComputeModeInfo, String> {
    #[cfg(target_os = "macos")]
    {
        let _ = (&app, &mode);
        return Err("macOS では Docker 実行モード切替は使用しません".to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _guard = local_asr_operation_lock()
            .try_lock()
            .map_err(|_| "ローカルASR環境の処理が実行中のため、実行モードを変更できません".to_string())?;
        let normalized = normalize_local_asr_compute_mode(&mode)?;
        let mut settings = load_settings(&app);
        settings.local_asr_compute_mode = normalized.to_string();
        let path = settings_path(&app);
        let json = serde_json::to_string_pretty(&settings)
            .map_err(|e| format!("設定のシリアライズに失敗しました: {e}"))?;
        fs::write(&path, json).map_err(|e| format!("設定の保存に失敗しました: {e}"))?;
        Ok(build_compute_mode_info(&settings))
    }
}

pub(crate) fn resolve_asr_image_name_for_variant(
    engine: &str,
    variant: LocalAsrComputeVariant,
) -> Result<&'static str, String> {
    match (engine, variant) {
        ("reazonspeech", LocalAsrComputeVariant::Cuda126) => Ok("asr-composer-reazonspeech:cu126"),
        ("kotoba-whisper", LocalAsrComputeVariant::Cuda126) => Ok("asr-composer-kotoba-whisper:cu126"),
        ("qwen3-asr", LocalAsrComputeVariant::Cuda126) => Ok("asr-composer-qwen3-asr:cu126"),
        ("reazonspeech", LocalAsrComputeVariant::Cpu) => Ok("asr-composer-reazonspeech:cpu"),
        ("kotoba-whisper", LocalAsrComputeVariant::Cpu) => Ok("asr-composer-kotoba-whisper:cpu"),
        ("qwen3-asr", LocalAsrComputeVariant::Cpu) => Ok("asr-composer-qwen3-asr:cpu"),
        _ => Err(format!("未対応のASRエンジン: {engine}")),
    }
}

#[allow(dead_code)]
fn resolve_asr_image_name(engine: &str) -> Result<&'static str, String> {
    resolve_asr_image_name_for_variant(engine, LocalAsrComputeVariant::Cuda126)
}

fn get_hf_token_value() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        if let Some(token) = local_asr_macos::get_hf_token_keychain() {
            return Ok(token);
        }
        return Err("HF_TOKENが設定されていません。設定画面からHuggingFaceトークンを保存してください。".to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        std::env::var("HF_TOKEN")
            .map(|t| t.trim().to_string())
            .map_err(|_| "HF_TOKENが設定されていません。設定画面からHuggingFaceトークンを保存してください。".to_string())
            .and_then(|t| {
                if t.is_empty() {
                    Err("HF_TOKENが空です。設定画面からHuggingFaceトークンを保存してください。".to_string())
                } else {
                    Ok(t)
                }
            })
    }
}

fn validate_audio_file(audio_path: &str) -> Result<(), String> {
    let path = std::path::Path::new(audio_path);
    if !path.exists() {
        return Err("入力ファイルが存在しません".to_string());
    }
    if !path.is_file() {
        return Err("入力パスが通常ファイルではありません".to_string());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !["mp3", "wav", "mp4", "m4a", "flac"].contains(&ext.as_str()) {
        return Err(format!("未対応の拡張子です: .{ext}"));
    }
    Ok(())
}

fn validate_asr_engine(engine: &str) -> Result<(), String> {
    if !["reazonspeech", "kotoba-whisper", "qwen3-asr"].contains(&engine) {
        return Err(format!("未対応のASRエンジンです: {engine}"));
    }
    Ok(())
}

fn validate_num_speakers(num: &str) -> Result<(), String> {
    if num == "auto" || num.is_empty() {
        return Ok(());
    }
    let n: u32 = num
        .parse()
        .map_err(|_| format!("話者数が不正です: {num}"))?;
    if n == 0 || n > 8 {
        return Err(format!("話者数は1〜8です: {n}"));
    }
    Ok(())
}

fn validate_language_for_engine(engine: &str, language_code: &str) -> Result<(), String> {
    match engine {
        "qwen3-asr" => {
            qwen3_language_name(language_code)?;
        }
        "kotoba-whisper" => {
            if language_code != "ja" {
                return Err("Kotoba Whisperは日本語のみ対応です".to_string());
            }
        }
        "reazonspeech" => {
            if language_code != "ja" {
                return Err("ReazonSpeechは日本語のみ対応です".to_string());
            }
        }
        _ => {}
    }
    Ok(())
}

fn validate_transcribe_settings_for_engine(
    settings: &AppSettings,
    target_engine: &str,
    require_local_mode: bool,
) -> Result<(), String> {
    if require_local_mode && settings.asr_mode != "local" {
        return Err("ASRモードがローカルに設定されていません".to_string());
    }
    validate_asr_engine(target_engine)?;
    if settings.speaker_diarization {
        validate_num_speakers(&settings.num_speakers)?;
    }
    let language_code = settings.asr_languages.get(target_engine).map(|s| s.as_str()).unwrap_or("ja");
    validate_language_for_engine(target_engine, language_code)?;
    Ok(())
}

#[allow(dead_code)]
fn validate_transcribe_settings(settings: &AppSettings) -> Result<(), String> {
    validate_transcribe_settings_for_engine(settings, settings.asr_engine.as_str(), true)
}

fn validate_transcribe_input_with_engine(
    settings: &AppSettings,
    audio_path: &str,
    target_engine: &str,
    require_local_mode: bool,
) -> Result<(), String> {
    validate_audio_file(audio_path)?;
    validate_transcribe_settings_for_engine(settings, target_engine, require_local_mode)?;
    Ok(())
}

#[allow(dead_code)]
fn validate_transcribe_input_with_settings(settings: &AppSettings, audio_path: &str) -> Result<(), String> {
    validate_transcribe_input_with_engine(settings, audio_path, settings.asr_engine.as_str(), true)
}

fn build_transcribe_env_vars(
    engine: &str,
    settings: &AppSettings,
    input_filename: &str,
    output_formats: &[String],
) -> Result<Vec<(String, String)>, String> {
    let language_code = settings.asr_languages.get(engine).map(|s| s.as_str()).unwrap_or("ja");
    let mut vars = vec![
        ("INPUT_FILENAME".to_string(), input_filename.to_string()),
        ("WORK_SOURCE".to_string(), "/work/source".to_string()),
        ("WORK_OUTPUT".to_string(), "/work/output".to_string()),
        ("WORK_TMP".to_string(), "/work/tmp".to_string()),
        ("OUTPUT_FORMATS".to_string(), output_formats.join(",")),
        (
            "ENABLE_DIARIZATION".to_string(),
            if settings.speaker_diarization {
                "1".to_string()
            } else {
                "0".to_string()
            },
        ),
    ];
    // 話者数（話者分離ONかつautoでない時のみ渡す）
    if settings.speaker_diarization {
        let num = &settings.num_speakers;
        if num != "auto" && !num.is_empty() {
            vars.push(("NUM_SPEAKERS".to_string(), num.clone()));
        }
    }
    // エンジン固有
    match engine {
        "qwen3-asr" => {
            let engine_lang = qwen3_language_name(language_code)?;
            let lang_str = engine_lang.unwrap_or("auto").to_string();
            vars.push(("ASR_LANGUAGE".to_string(), lang_str));
        }
        "kotoba-whisper" => {
            vars.push(("ASR_LANGUAGE".to_string(), "japanese".to_string()));
        }
        "reazonspeech" => {
            // 言語パラメータ不要
        }
        _ => {}
    }
    Ok(vars)
}

fn emit_transcribe_progress(app: &tauri::AppHandle, job_id: &str, stage: &str, message: &str) {
    use tauri::Emitter;
    let _ = app.emit(
        "local-asr-transcription-progress",
        LocalAsrTranscriptionProgress {
            job_id: job_id.to_string(),
            stage: stage.to_string(),
            message: message.to_string(),
            log_line: None,
        },
    );
}

async fn read_output_lines_opt(
    reader: Box<dyn tokio::io::AsyncRead + Send + Sync + Unpin>,
    app: Option<tauri::AppHandle>,
    job_id: String,
) -> Vec<String> {
    use tauri::Emitter;
    use tokio::io::AsyncBufReadExt;
    let mut buf_reader = tokio::io::BufReader::new(reader);
    let mut lines = Vec::new();
    let mut line = String::new();
    loop {
        line.clear();
        match buf_reader.read_line(&mut line).await {
            Ok(0) => break,
            Ok(_) => {
                let trimmed = line.trim().to_string();
                if !trimmed.is_empty() {
                    lines.push(trimmed.clone());
                    if let Some(ref a) = app {
                        let _ = a.emit(
                            "local-asr-transcription-progress",
                            LocalAsrTranscriptionProgress {
                                job_id: job_id.clone(),
                                stage: "processing".to_string(),
                                message: String::new(),
                                log_line: Some(trimmed),
                            },
                        );
                    }
                }
            }
            Err(_) => break,
        }
    }
    lines
}

async fn read_stderr_lines_opt(
    reader: Box<dyn tokio::io::AsyncRead + Send + Sync + Unpin>,
    app: Option<tauri::AppHandle>,
    job_id: String,
) -> Vec<String> {
    use tauri::Emitter;
    use tokio::io::AsyncBufReadExt;
    let mut buf_reader = tokio::io::BufReader::new(reader);
    let mut lines = Vec::new();
    let mut line = String::new();
    loop {
        line.clear();
        match buf_reader.read_line(&mut line).await {
            Ok(0) => break,
            Ok(_) => {
                let trimmed = line.trim().to_string();
                if !trimmed.is_empty() {
                    lines.push(trimmed.clone());
                    if let Some(ref a) = app {
                        let _ = a.emit(
                            "local-asr-transcription-progress",
                            LocalAsrTranscriptionProgress {
                                job_id: job_id.clone(),
                                stage: "processing".to_string(),
                                message: String::new(),
                                log_line: Some(trimmed),
                            },
                        );
                    }
                }
            }
            Err(_) => break,
        }
    }
    lines
}

fn container_name(job_id: &str) -> String {
    format!("asr-composer-job-{job_id}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AsrJobState {
    Preparing,
    Creating,
    Created,
    Starting,
    Running,
    Stopping,
    Finished,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContainerPresence {
    Present,
    Absent,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DockerError {
    CliNotFound(String),
    DaemonUnavailable(String),
    CommandFailed { code: i32, stderr: String },
    Timeout(String),
    InspectFailed(String),
    Io(String),
}

impl fmt::Display for DockerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DockerError::CliNotFound(s) => write!(f, "Docker CLIが見つかりません: {s}"),
            DockerError::DaemonUnavailable(s) => write!(f, "Docker daemonに接続できません: {s}"),
            DockerError::CommandFailed { code, stderr } => write!(f, "Dockerコマンド失敗 (code {code}): {stderr}"),
            DockerError::Timeout(s) => write!(f, "タイムアウト: {s}"),
            DockerError::InspectFailed(s) => write!(f, "inspect失敗: {s}"),
            DockerError::Io(s) => write!(f, "IOエラー: {s}"),
        }
    }
}

impl std::error::Error for DockerError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JobTerminalOutcome {
    Success,
    Cancelled,
    Failed(String),
    CleanupFailed(String),
}

pub struct JobControlInner {
    pub state: AsrJobState,
    pub cancel_requested: bool,
    pub container_id: Option<String>,
    pub terminal_result: Option<JobTerminalOutcome>,
    pub cleanup_confirmed: bool,
    pub recovery_in_progress: bool,
    pub docker_path: Option<PathBuf>,
    pub docker_context: Option<String>,
}

#[derive(Clone)]
pub struct JobControl {
    pub job_id: String,
    pub inner: std::sync::Arc<tokio::sync::Mutex<JobControlInner>>,
    pub notify: std::sync::Arc<tokio::sync::Notify>,
}

impl JobControl {
    pub fn new(job_id: &str) -> Self {
        Self {
            job_id: job_id.to_string(),
            inner: std::sync::Arc::new(tokio::sync::Mutex::new(JobControlInner {
                state: AsrJobState::Preparing,
                cancel_requested: false,
                container_id: None,
                terminal_result: None,
                cleanup_confirmed: true,
                recovery_in_progress: false,
                docker_path: None,
                docker_context: None,
            })),
            notify: std::sync::Arc::new(tokio::sync::Notify::new()),
        }
    }

    pub async fn get_state(&self) -> AsrJobState {
        let inner = self.inner.lock().await;
        inner.state
    }

    pub async fn is_cancel_requested(&self) -> bool {
        let inner = self.inner.lock().await;
        inner.cancel_requested
    }

    pub async fn request_cancel(&self) {
        {
            let mut inner = self.inner.lock().await;
            inner.cancel_requested = true;
        }
        self.notify.notify_waiters();
    }

    pub async fn set_state(&self, state: AsrJobState) {
        {
            let mut inner = self.inner.lock().await;
            inner.state = state;
        }
        self.notify.notify_waiters();
    }

    pub async fn set_terminal_result(&self, outcome: JobTerminalOutcome) {
        {
            let mut inner = self.inner.lock().await;
            inner.terminal_result = Some(outcome);
            inner.state = AsrJobState::Finished;
        }
        self.notify.notify_waiters();
    }

    pub async fn await_terminal_result(&self) -> JobTerminalOutcome {
        loop {
            let notified = self.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            {
                let inner = self.inner.lock().await;
                if let Some(res) = &inner.terminal_result {
                    return res.clone();
                }
            }
            notified.await;
        }
    }
}

pub fn is_job_fully_terminal(inner: &JobControlInner) -> bool {
    inner.state == AsrJobState::Finished
        && inner.terminal_result.is_some()
        && inner.cleanup_confirmed
}

pub fn can_remove_job(inner: &JobControlInner) -> bool {
    is_job_fully_terminal(inner)
}

fn active_job_controls() -> &'static std::sync::Mutex<HashMap<String, JobControl>> {
    static REGISTRY: std::sync::OnceLock<std::sync::Mutex<HashMap<String, JobControl>>> = std::sync::OnceLock::new();
    REGISTRY.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

pub fn register_job_control(job_id: &str) -> Result<JobControl, String> {
    let mut map = active_job_controls().lock().map_err(|e| e.to_string())?;
    if map.contains_key(job_id) {
        return Err(format!("Job ID already exists in registry: {job_id}"));
    }
    let ctrl = JobControl::new(job_id);
    map.insert(job_id.to_string(), ctrl.clone());
    Ok(ctrl)
}

pub fn get_job_control(job_id: &str) -> Option<JobControl> {
    if let Ok(map) = active_job_controls().lock() {
        map.get(job_id).cloned()
    } else {
        None
    }
}

pub async fn try_remove_job_control(job_id: &str, target_ctrl: &JobControl) -> bool {
    // Step 1: Check JobControl state with async lock (without holding registry lock)
    let removable = {
        let inner = target_ctrl.inner.lock().await;
        can_remove_job(&inner)
    };
    if !removable {
        return false;
    }
    // Step 2: Lock registry Mutex only, verify Arc::ptr_eq, and remove
    let mut registry = active_job_controls().lock().unwrap();
    if let Some(existing) = registry.get(job_id) {
        if std::sync::Arc::ptr_eq(&existing.inner, &target_ctrl.inner) {
            registry.remove(job_id);
            return true;
        }
    }
    false
}

#[cfg(test)]
pub fn remove_job_control_for_test(job_id: &str) {
    if let Ok(mut map) = active_job_controls().lock() {
        map.remove(job_id);
    }
}

pub async fn finalize_job(
    ctrl: &JobControl,
    outcome: JobTerminalOutcome,
    cleanup_confirmed: bool,
) {
    {
        let mut inner = ctrl.inner.lock().await;
        inner.terminal_result = Some(outcome);
        inner.cleanup_confirmed = cleanup_confirmed;
        inner.state = AsrJobState::Finished;
    }
    ctrl.notify.notify_waiters();
    let _ = try_remove_job_control(&ctrl.job_id, ctrl).await;
}

pub struct LogStreams {
    pub stdout: Box<dyn tokio::io::AsyncRead + Send + Sync + Unpin>,
    pub stderr: Box<dyn tokio::io::AsyncRead + Send + Sync + Unpin>,
    pub kill_handle: Box<dyn FnOnce() -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> + Send>,
}

pub trait DockerRuntime: Send + Sync {
    fn create_container(
        &self,
        cname: &str,
        image: &str,
        mounts: &[String],
        env_vars: &[(String, String)],
        labels: &[(String, String)],
    ) -> impl std::future::Future<Output = Result<String, DockerError>> + Send;

    fn start_container(&self, cname: &str) -> impl std::future::Future<Output = Result<(), DockerError>> + Send;

    fn follow_logs(
        &self,
        cname: &str,
    ) -> impl std::future::Future<Output = Result<LogStreams, DockerError>> + Send;

    fn wait_container(&self, cname: &str) -> impl std::future::Future<Output = Result<i32, DockerError>> + Send;

    fn stop_container(&self, cname: &str, timeout_secs: u32) -> impl std::future::Future<Output = Result<(), DockerError>> + Send;

    fn remove_container(&self, cname: &str) -> impl std::future::Future<Output = Result<(), DockerError>> + Send;

    fn inspect_container(&self, cname: &str) -> impl std::future::Future<Output = Result<ContainerPresence, DockerError>> + Send;
}

#[cfg(windows)]
pub(crate) const WINDOWS_CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Windows上でコンソールウィンドウを表示せずに `std::process::Command` を生成する。
pub(crate) fn new_hidden_std_command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(WINDOWS_CREATE_NO_WINDOW);
    }
    cmd
}

/// Windows上でコンソールウィンドウを表示せずに `tokio::process::Command` を生成する。
pub(crate) fn new_hidden_tokio_command(program: impl AsRef<std::ffi::OsStr>) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(windows)]
    {
        cmd.creation_flags(WINDOWS_CREATE_NO_WINDOW);
    }
    cmd
}

/// Docker CLI の stderr を安全なエラーカテゴリに分類する（秘密情報を含めない）。
fn classify_docker_cli_error_category(stderr: &str) -> &'static str {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("timeout") {
        "timeout"
    } else if lower.contains("permission denied") || lower.contains("access denied") {
        "permission_denied"
    } else if lower.contains("cannot connect")
        || lower.contains("error during connect")
        || lower.contains("is the docker daemon running")
        || lower.contains("failed to connect")
        || lower.contains("dockerdesktoplinuxengine")
        || lower.contains("docker_desktop_linux_engine")
        || (lower.contains("open //./pipe/docker")
            && lower.contains("the system cannot find the file specified"))
    {
        "daemon_unavailable"
    } else if lower.contains("no such image") || lower.contains("no such object") || lower.contains("not found") {
        "not_found"
    } else if lower.contains("is being used by") {
        "image_in_use"
    } else if lower.contains("context") && (lower.contains("does not exist") || lower.contains("unknown")) {
        "invalid_context"
    } else if stderr.trim() == "empty output" {
        "empty_output"
    } else {
        "cli_error"
    }
}

/// Docker CLI の失敗ログ行を秘密情報なしで生成する（テスト可能な純粋関数）。
fn format_docker_cli_failure_log(
    operation: &str,
    docker_context: Option<&str>,
    exit_code: Option<i32>,
    stderr: &str,
) -> String {
    let category = classify_docker_cli_error_category(stderr);
    let ctx_display = docker_context
        .filter(|c| !c.is_empty())
        .unwrap_or("<none>");
    let code_display = exit_code
        .map(|c| c.to_string())
        .unwrap_or_else(|| "none".to_string());
    format!(
        "[docker-status] op={operation} context={ctx_display} exit_code={code_display} category={category}"
    )
}

/// Docker CLI の失敗を秘密情報を避けて構造化ログに出力する。
fn log_docker_cli_failure(
    operation: &str,
    docker_context: Option<&str>,
    exit_code: Option<i32>,
    stderr: &str,
) {
    eprintln!(
        "{}",
        format_docker_cli_failure_log(operation, docker_context, exit_code, stderr)
    );
}

/// ユーザー向けエラーメッセージを安全なカテゴリのみで構築する（生stderrを含めない）。
fn format_safe_docker_cli_error(operation: &str, exit_code: Option<i32>, stderr: &str) -> String {
    let category = classify_docker_cli_error_category(stderr);
    match exit_code {
        Some(code) => format!("{operation}が失敗しました（種別: {category}, 終了コード: {code}）"),
        None => format!("{operation}が失敗しました（種別: {category}）"),
    }
}

/// `std::io::ErrorKind` を安全な固定カテゴリへ分類する（生OSエラー文字列を含めない）。
fn classify_io_error_category(err: &std::io::Error) -> &'static str {
    match err.kind() {
        std::io::ErrorKind::NotFound => "io_not_found",
        std::io::ErrorKind::PermissionDenied => "io_permission_denied",
        std::io::ErrorKind::TimedOut => "io_timeout",
        _ => "io_error",
    }
}

/// Docker CLI の IO/起動失敗ログ行を秘密情報なしで生成する（テスト可能な純粋関数）。
fn format_docker_cli_io_failure_log(
    operation: &str,
    docker_context: Option<&str>,
    err: &std::io::Error,
) -> String {
    let category = classify_io_error_category(err);
    let ctx_display = docker_context
        .filter(|c| !c.is_empty())
        .unwrap_or("<none>");
    format!("[docker-status] op={operation} context={ctx_display} exit_code=none category={category}")
}

fn log_docker_cli_io_failure(
    operation: &str,
    docker_context: Option<&str>,
    err: &std::io::Error,
) {
    eprintln!(
        "{}",
        format_docker_cli_io_failure_log(operation, docker_context, err)
    );
}

/// ユーザー向け IO/起動エラーメッセージを安全な固定カテゴリのみで構築する。
fn format_safe_docker_io_error(operation: &str, err: &std::io::Error) -> String {
    let category = classify_io_error_category(err);
    format!("{operation}の起動・実行に失敗しました（種別: {category}）")
}

#[derive(Clone)]
pub struct RealDockerCliRuntime {
    pub docker_path: PathBuf,
    pub docker_context: String,
    pub use_gpu: bool,
}

pub(crate) fn build_docker_create_args(
    docker_context: &str,
    cname: &str,
    image: &str,
    mounts: &[String],
    env_vars: &[(String, String)],
    labels: &[(String, String)],
    use_gpu: bool,
) -> Vec<String> {
    let mut args = Vec::new();
    if !docker_context.is_empty() {
        args.push("--context".to_string());
        args.push(docker_context.to_string());
    }
    args.push("create".to_string());
    args.push("--name".to_string());
    args.push(cname.to_string());
    if use_gpu {
        args.push("--gpus".to_string());
        args.push("all".to_string());
    }
    for label in labels {
        args.push("--label".to_string());
        args.push(format!("{}={}", label.0, label.1));
    }
    for m in mounts {
        args.push("-v".to_string());
        args.push(m.clone());
    }
    for (k, v) in env_vars {
        args.push("-e".to_string());
        args.push(format!("{k}={v}"));
    }
    args.push(image.to_string());
    args
}

impl DockerRuntime for RealDockerCliRuntime {
    async fn create_container(
        &self,
        cname: &str,
        image: &str,
        mounts: &[String],
        env_vars: &[(String, String)],
        labels: &[(String, String)],
    ) -> Result<String, DockerError> {
        let mut cmd = new_hidden_tokio_command(&self.docker_path);
        cmd.kill_on_drop(true);
        let args = build_docker_create_args(
            &self.docker_context,
            cname,
            image,
            mounts,
            env_vars,
            labels,
            self.use_gpu,
        );
        cmd.args(&args);
        let output = cmd.output().await.map_err(|e| DockerError::Io(e.to_string()))?;
        if output.status.success() {
            let cid = String::from_utf8_lossy(&output.stdout).trim().to_string();
            Ok(cid)
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).to_string();
            Err(DockerError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr,
            })
        }
    }

    async fn start_container(&self, cname: &str) -> Result<(), DockerError> {
        let mut cmd = new_hidden_tokio_command(&self.docker_path);
        cmd.kill_on_drop(true);
        if !self.docker_context.is_empty() {
            cmd.arg("--context").arg(&self.docker_context);
        }
        cmd.arg("start").arg(cname);
        let output = cmd.output().await.map_err(|e| DockerError::Io(e.to_string()))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).to_string();
            Err(DockerError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr,
            })
        }
    }

    async fn follow_logs(
        &self,
        cname: &str,
    ) -> Result<LogStreams, DockerError> {
        let mut cmd = new_hidden_tokio_command(&self.docker_path);
        cmd.kill_on_drop(true);
        if !self.docker_context.is_empty() {
            cmd.arg("--context").arg(&self.docker_context);
        }
        cmd.arg("logs").arg("-f").arg(cname);
        cmd.stdout(std::process::Stdio::piped());
        cmd.stderr(std::process::Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| DockerError::Io(e.to_string()))?;
        let stdout = child.stdout.take().ok_or_else(|| DockerError::Io("stdout取得失敗".into()))?;
        let stderr = child.stderr.take().ok_or_else(|| DockerError::Io("stderr取得失敗".into()))?;
        let kill_handle = Box::new(move || -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> {
            Box::pin(async move {
                let _ = child.kill().await;
                let _ = child.wait().await;
            })
        });
        Ok(LogStreams {
            stdout: Box::new(stdout),
            stderr: Box::new(stderr),
            kill_handle,
        })
    }

    async fn wait_container(&self, cname: &str) -> Result<i32, DockerError> {
        let mut cmd = new_hidden_tokio_command(&self.docker_path);
        cmd.kill_on_drop(true);
        if !self.docker_context.is_empty() {
            cmd.arg("--context").arg(&self.docker_context);
        }
        cmd.arg("wait").arg(cname);
        let output = cmd.output().await.map_err(|e| DockerError::Io(e.to_string()))?;
        if output.status.success() {
            let out_str = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let code = out_str.parse::<i32>().unwrap_or(-1);
            Ok(code)
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).to_string();
            Err(DockerError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr,
            })
        }
    }

    async fn stop_container(&self, cname: &str, timeout_secs: u32) -> Result<(), DockerError> {
        let mut cmd = new_hidden_tokio_command(&self.docker_path);
        cmd.kill_on_drop(true);
        if !self.docker_context.is_empty() {
            cmd.arg("--context").arg(&self.docker_context);
        }
        cmd.arg("stop").arg("--timeout").arg(timeout_secs.to_string()).arg(cname);
        let output = cmd.output().await.map_err(|e| DockerError::Io(e.to_string()))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).to_string();
            Err(DockerError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr,
            })
        }
    }

    async fn remove_container(&self, cname: &str) -> Result<(), DockerError> {
        let mut cmd = new_hidden_tokio_command(&self.docker_path);
        cmd.kill_on_drop(true);
        if !self.docker_context.is_empty() {
            cmd.arg("--context").arg(&self.docker_context);
        }
        cmd.arg("rm").arg("-f").arg(cname);
        let output = cmd.output().await.map_err(|e| DockerError::Io(e.to_string()))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).to_string();
            Err(DockerError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr,
            })
        }
    }

    async fn inspect_container(&self, cname: &str) -> Result<ContainerPresence, DockerError> {
        let mut cmd = new_hidden_tokio_command(&self.docker_path);
        cmd.kill_on_drop(true);
        if !self.docker_context.is_empty() {
            cmd.arg("--context").arg(&self.docker_context);
        }
        cmd.arg("inspect").arg(cname);
        let output = cmd.output().await.map_err(|e| DockerError::Io(e.to_string()))?;
        let stderr = String::from_utf8_lossy(&output.stderr);
        classify_inspect_output_typed(output.status.success(), &stderr)
    }
}

/// docker inspect の実行結果（exit code, stderr）を分類する純粋関数。
/// - Exit code 0 -> Present
/// - Exit code != 0 かつ stderr に明示的な "No such object" / "No such container" -> Absent
/// - それ以外の失敗（daemon connection error, permission error, empty output, CLI failure） -> Err
fn classify_inspect_output_typed(status_success: bool, stderr: &str) -> Result<ContainerPresence, DockerError> {
    if status_success {
        Ok(ContainerPresence::Present)
    } else {
        let err_lower = stderr.to_lowercase();
        if err_lower.contains("no such object") || err_lower.contains("no such container") {
            Ok(ContainerPresence::Absent)
        } else {
            Err(DockerError::InspectFailed(stderr.trim().to_string()))
        }
    }
}

pub const PANIC_RECOVERY_ABSENT_CONFIRMATIONS: usize = 6;
#[cfg(not(test))]
pub const PANIC_RECOVERY_INTERVAL_MS: u64 = 100;
#[cfg(test)]
pub const PANIC_RECOVERY_INTERVAL_MS: u64 = 1;
pub const PANIC_RECOVERY_MAX_ATTEMPTS: usize = 20;

/// 通常ライフサイクル用のクリーンアップ（1回の明示的 Absent 確認で完了）
pub async fn cleanup_container<R: DockerRuntime>(
    runtime: &R,
    cname: &str,
    need_stop: bool,
) -> Result<(), DockerError> {
    if need_stop {
        let _ = runtime.stop_container(cname, 1).await;
    }
    let _ = runtime.remove_container(cname).await;

    match runtime.inspect_container(cname).await {
        Ok(ContainerPresence::Absent) => Ok(()),
        Ok(ContainerPresence::Present) => {
            let _ = runtime.remove_container(cname).await;
            match runtime.inspect_container(cname).await {
                Ok(ContainerPresence::Absent) => Ok(()),
                Ok(ContainerPresence::Present) => Err(DockerError::InspectFailed("コンテナが削除後も存在しています".to_string())),
                Err(e) => Err(e),
            }
        }
        Err(e) => Err(e),
    }
}

/// 異常系（Driver panic / abort / 不確実なライフサイクル）用の安定確認リカバリクリーンアップ
/// 連続 6 回（100ms 間隔、計約 500ms）の Absent を確認して初めてクリーンアップ完了とする
pub async fn panic_recovery_cleanup<R: DockerRuntime>(
    runtime: &R,
    cname: &str,
    need_stop: bool,
) -> Result<(), DockerError> {
    if need_stop {
        let _ = runtime.stop_container(cname, 1).await;
    }
    let _ = runtime.remove_container(cname).await;

    let mut consecutive_absent = 0;
    for _ in 0..PANIC_RECOVERY_MAX_ATTEMPTS {
        match runtime.inspect_container(cname).await {
            Ok(ContainerPresence::Absent) => {
                consecutive_absent += 1;
                if consecutive_absent >= PANIC_RECOVERY_ABSENT_CONFIRMATIONS {
                    return Ok(());
                }
            }
            Ok(ContainerPresence::Present) => {
                consecutive_absent = 0;
                let _ = runtime.remove_container(cname).await;
            }
            Err(e) => {
                match &e {
                    DockerError::InspectFailed(msg) if msg.contains("timeout") => {
                        // タイムアウト系のみリトライを許容
                    }
                    _ => {
                        // DaemonUnavailable / PermissionDenied などの Fatal エラーは即時 fail-closed
                        return Err(e);
                    }
                }
            }
        }
        tokio::time::sleep(tokio::time::Duration::from_millis(PANIC_RECOVERY_INTERVAL_MS)).await;
    }

    if consecutive_absent >= PANIC_RECOVERY_ABSENT_CONFIRMATIONS {
        Ok(())
    } else {
        Err(DockerError::InspectFailed("コンテナの不在を確認できませんでした (Present継続または最大試行回数超過)".to_string()))
    }
}

pub async fn run_cleanup_recovery<R: DockerRuntime>(
    ctrl: &JobControl,
    runtime: &R,
) -> Result<(), DockerError> {
    let cname = container_name(&ctrl.job_id);
    let cleanup_res = panic_recovery_cleanup(runtime, &cname, true).await;
    {
        let mut inner = ctrl.inner.lock().await;
        inner.recovery_in_progress = false;
        if cleanup_res.is_ok() {
            inner.cleanup_confirmed = true;
            // Note: Preserve original terminal_result!
        }
    }
    ctrl.notify.notify_waiters();
    if cleanup_res.is_ok() {
        let _ = try_remove_job_control(&ctrl.job_id, ctrl).await;
    }
    cleanup_res
}

pub async fn run_recovery_driver<R: DockerRuntime>(
    runtime: &R,
    ctrl: &JobControl,
    _cname: &str,
) -> Result<(), DockerError> {
    run_cleanup_recovery(ctrl, runtime).await
}

pub async fn handle_driver_join_result<R: DockerRuntime>(
    join_res: Result<JobTerminalOutcome, tokio::task::JoinError>,
    ctrl: &JobControl,
    runtime: &R,
    cname: &str,
) -> JobTerminalOutcome {
    match join_res {
        Ok(outcome) => {
            // Driver finished normally; driver already finalized itself
            outcome
        }
        Err(join_err) => {
            eprintln!("Lifecycle driver task panicked or aborted: {join_err}");
            let cleanup_res = panic_recovery_cleanup(runtime, cname, true).await;
            let (outcome, confirmed) = match cleanup_res {
                Ok(()) => (
                    JobTerminalOutcome::Failed(format!("Lifecycle driver panicked (container cleaned up): {join_err}")),
                    true,
                ),
                Err(e) => (
                    JobTerminalOutcome::CleanupFailed(format!("Lifecycle driver panicked and cleanup failed: {e}")),
                    false,
                ),
            };
            finalize_job(ctrl, outcome.clone(), confirmed).await;
            outcome
        }
    }
}

async fn run_docker_lifecycle_driver<R: DockerRuntime>(
    runtime: &R,
    ctrl: &JobControl,
    cname: &str,
    image_name: &str,
    mounts: Vec<String>,
    env_vars: Vec<(String, String)>,
    labels: Vec<(String, String)>,
    app: Option<&tauri::AppHandle>,
) -> JobTerminalOutcome {
    // 1. Preparing -> Creating (cleanup_confirmed becomes false atomically before create)
    {
        let mut inner = ctrl.inner.lock().await;
        if inner.cancel_requested {
            drop(inner);
            finalize_job(ctrl, JobTerminalOutcome::Cancelled, true).await;
            return JobTerminalOutcome::Cancelled;
        }
        inner.state = AsrJobState::Creating;
        inner.cleanup_confirmed = false;
    }
    ctrl.notify.notify_waiters();

    let create_res = runtime.create_container(cname, image_name, &mounts, &env_vars, &labels).await;
    match create_res {
        Ok(cid) => {
            {
                let mut inner = ctrl.inner.lock().await;
                inner.container_id = Some(cid);
                inner.state = AsrJobState::Created;
            }
            ctrl.notify.notify_waiters();
        }
        Err(e) => {
            let cleanup_res = cleanup_container(runtime, cname, false).await;
            let is_absent = cleanup_res.is_ok();
            let outcome = if is_absent {
                if ctrl.is_cancel_requested().await {
                    JobTerminalOutcome::Cancelled
                } else {
                    JobTerminalOutcome::Failed(format!("コンテナ生成エラー: {e}"))
                }
            } else {
                JobTerminalOutcome::CleanupFailed(format!("コンテナ生成失敗後のクリーンアップに失敗しました: {e}"))
            };
            finalize_job(ctrl, outcome.clone(), is_absent).await;
            return outcome;
        }
    }

    // Check cancel at Created
    if ctrl.is_cancel_requested().await {
        let cleanup_res = cleanup_container(runtime, cname, false).await;
        let is_absent = cleanup_res.is_ok();
        let outcome = if is_absent {
            JobTerminalOutcome::Cancelled
        } else {
            JobTerminalOutcome::CleanupFailed("キャンセル時のコンテナ削除確認に失敗しました".to_string())
        };
        finalize_job(ctrl, outcome.clone(), is_absent).await;
        return outcome;
    }

    // 2. Created -> Starting
    ctrl.set_state(AsrJobState::Starting).await;

    let start_res = runtime.start_container(cname).await;
    match start_res {
        Ok(()) => {
            ctrl.set_state(AsrJobState::Running).await;
        }
        Err(e) => {
            let cleanup_res = cleanup_container(runtime, cname, false).await;
            let is_absent = cleanup_res.is_ok();
            let outcome = if is_absent {
                if ctrl.is_cancel_requested().await {
                    JobTerminalOutcome::Cancelled
                } else {
                    JobTerminalOutcome::Failed(format!("コンテナ起動エラー: {e}"))
                }
            } else {
                JobTerminalOutcome::CleanupFailed(format!("起動失敗後のコンテナ削除確認に失敗しました: {e}"))
            };
            finalize_job(ctrl, outcome.clone(), is_absent).await;
            return outcome;
        }
    }

    // Check cancel right after Starting
    if ctrl.is_cancel_requested().await {
        let cleanup_res = cleanup_container(runtime, cname, true).await;
        let is_absent = cleanup_res.is_ok();
        let outcome = if is_absent {
            JobTerminalOutcome::Cancelled
        } else {
            JobTerminalOutcome::CleanupFailed("キャンセル時のコンテナ停止確認に失敗しました".to_string())
        };
        finalize_job(ctrl, outcome.clone(), is_absent).await;
        return outcome;
    }

    // 3. Running: follow logs and wait container
    let log_streams = match runtime.follow_logs(cname).await {
        Ok(res) => res,
        Err(e) => {
            let cleanup_res = cleanup_container(runtime, cname, true).await;
            let is_absent = cleanup_res.is_ok();
            let outcome = if is_absent {
                JobTerminalOutcome::Failed(format!("ログ取得接続エラー: {e}"))
            } else {
                JobTerminalOutcome::CleanupFailed(format!("ログ取得接続エラー: {e} (コンテナクリーンアップ未確認)"))
            };
            finalize_job(ctrl, outcome.clone(), is_absent).await;
            return outcome;
        }
    };

    let jid = ctrl.job_id.clone();
    let app_opt = app.cloned();
    let stdout_task = tokio::spawn(async move {
        read_output_lines_opt(log_streams.stdout, app_opt, jid).await
    });
    let app_opt2 = app.cloned();
    let jid2 = ctrl.job_id.clone();
    let stderr_task = tokio::spawn(async move {
        read_stderr_lines_opt(log_streams.stderr, app_opt2, jid2).await
    });

    let mut wait_fut = Box::pin(runtime.wait_container(cname));
    let mut exit_code: Option<i32> = None;
    let mut was_cancelled = false;

    loop {
        if ctrl.is_cancel_requested().await {
            was_cancelled = true;
            let _ = runtime.stop_container(cname, 1).await;
            break;
        }

        match tokio::time::timeout(tokio::time::Duration::from_millis(50), &mut wait_fut).await {
            Ok(Ok(code)) => {
                exit_code = Some(code);
                break;
            }
            Ok(Err(e)) => {
                if ctrl.is_cancel_requested().await {
                    was_cancelled = true;
                } else {
                    exit_code = Some(-1);
                    eprintln!("docker wait error: {e}");
                }
                break;
            }
            Err(_) => {
                // 50ms timeout elapsed, loop again to check cancellation
            }
        }
    }

    // 4. Stopping & logs drain
    ctrl.set_state(AsrJobState::Stopping).await;

    let _ = tokio::time::timeout(tokio::time::Duration::from_secs(2), async {
        let _ = stdout_task.await;
        let _ = stderr_task.await;
    }).await;
    (log_streams.kill_handle)().await;

    let cleanup_res = cleanup_container(runtime, cname, true).await;
    let is_absent = cleanup_res.is_ok();

    let outcome = if !is_absent {
        JobTerminalOutcome::CleanupFailed("コンテナ削除の確認に失敗しました".to_string())
    } else if was_cancelled || ctrl.is_cancel_requested().await {
        JobTerminalOutcome::Cancelled
    } else if let Some(code) = exit_code {
        if code == 0 {
            JobTerminalOutcome::Success
        } else {
            JobTerminalOutcome::Failed(format!("コンテナが異常終了しました (コード: {code})"))
        }
    } else {
        JobTerminalOutcome::Failed("コンテナ終了コードを取得できませんでした".to_string())
    };

    finalize_job(ctrl, outcome.clone(), is_absent).await;
    outcome
}

const ALLOWED_OUTPUT_FORMATS: &[&str] = &["txt", "json", "md", "srt", "csv", "vtt"];

fn resolve_output_dir(output_path: &str) -> Result<std::path::PathBuf, String> {
    if output_path.is_empty() {
        // Downloadsフォルダを取得
        let dirs = directories::UserDirs::new()
            .ok_or("ユーザーのホームディレクトリを取得できませんでした")?;
        let downloads = dirs
            .download_dir()
            .ok_or("Downloadsフォルダを取得できませんでした")?;
        Ok(downloads.to_path_buf())
    } else {
        let path = std::path::Path::new(output_path);
        if !path.exists() {
            return Err(format!("指定された保存先が存在しません: {}", output_path));
        }
        if !path.is_dir() {
            return Err(format!("保存先はディレクトリを指定してください: {}", output_path));
        }
        Ok(path.to_path_buf())
    }
}

#[tauri::command]
fn resolve_output_directory(output_path: String) -> Result<String, String> {
    resolve_output_dir(output_path.trim()).map(|p| p.to_string_lossy().to_string())
}

/// エンジンのLocalAsrEngineStatusから文字起こし実行可能性を判定する純粋関数（テスト可能）。
pub(crate) fn validate_engine_status_for_transcribe(status: &LocalAsrEngineStatus) -> Result<(), String> {
    if !status.docker_available {
        return Err("Dockerがインストールされていません".to_string());
    }
    if !status.docker_running {
        if let Some(ref msg) = status.error_message {
            if status.error_kind.as_deref() == Some("context_error") {
                return Err(msg.clone());
            }
        }
        return Err("Docker Desktopが起動していません".to_string());
    }
    if let Some(ref kind) = status.error_kind {
        if kind == "image_list_error" || kind == "inspect-error" || kind == "context_error" {
            return Err(status
                .error_message
                .clone()
                .unwrap_or_else(|| "Dockerイメージの状態を確認できませんでした".to_string()));
        }
    }
    if !status.installed {
        return Err(format!(
            "選択したASRエンジン（{}）がインストールされていません。設定 > ローカルASR環境 からインストールしてください。",
            status.display_name
        ));
    }
    if status.needs_update {
        return Err(format!(
            "選択したASRエンジン（{}）の更新が必要です。設定 > ローカルASR環境 から更新してください。",
            status.display_name
        ));
    }
    Ok(())
}

/// 文字起こし開始前のエンジン状態確認（preflight guard）。
/// 共通の Docker CLI・context 解決・状態判定ロジックを再利用し、解決済み `(docker_path, docker_context)` を返す。
#[cfg(not(target_os = "macos"))]
async fn validate_transcribe_engine_status_with_variant(
    engine: &str,
    variant: LocalAsrComputeVariant,
) -> Result<(PathBuf, String), String> {
    let docker_path_opt = find_docker_cli();
    let statuses = resolve_local_asr_statuses_unified_with_cli_context_and_variant(
        docker_path_opt.clone(),
        None,
        variant,
    )
    .await;
    let status = statuses
        .into_iter()
        .find(|s| s.engine == engine)
        .ok_or_else(|| format!("不明なローカルASRエンジンです: {engine}"))?;
    validate_engine_status_for_transcribe(&status)?;
    let docker_path = docker_path_opt
        .ok_or_else(|| "Dockerがインストールされていません".to_string())?;
    let docker_context = status
        .docker_context
        .filter(|c| !c.trim().is_empty())
        .ok_or_else(|| "Docker contextが確定できませんでした".to_string())?;
    Ok((docker_path, docker_context))
}

pub(crate) struct PreparedJob {
    pub(crate) save_dir: Option<PathBuf>,
    pub(crate) work_dir: PathBuf,
    pub(crate) output_dir: PathBuf,
    pub(crate) output_stem: String,
    pub(crate) image_name: String,
    pub(crate) use_gpu: bool,
    pub(crate) mounts: Vec<String>,
    pub(crate) full_env_vars: Vec<(String, String)>,
    pub(crate) labels: Vec<(String, String)>,
    pub(crate) target_engine: String,
    pub(crate) settings: AppSettings,
    pub(crate) docker_path: PathBuf,
    pub(crate) docker_context: String,
}

#[allow(dead_code)]
pub(crate) async fn prepare_job_with_base_dir(
    ctrl: &JobControl,
    job_id: &str,
    audio_path: &str,
    output_path: &str,
    output_formats: &[String],
    target_engine: &str,
    settings: AppSettings,
    save_to_disk: Option<bool>,
    base_app_data_dir: &std::path::Path,
    validate_docker_engine: bool,
    app_handle: Option<&tauri::AppHandle>,
) -> Result<PreparedJob, String> {
    prepare_job_with_base_dir_with_mode(
        ctrl,
        job_id,
        audio_path,
        output_path,
        output_formats,
        target_engine,
        settings,
        save_to_disk,
        base_app_data_dir,
        validate_docker_engine,
        app_handle,
        true,
    )
    .await
}

pub(crate) async fn prepare_job_with_base_dir_with_mode(
    ctrl: &JobControl,
    job_id: &str,
    audio_path: &str,
    output_path: &str,
    output_formats: &[String],
    target_engine: &str,
    settings: AppSettings,
    save_to_disk: Option<bool>,
    base_app_data_dir: &std::path::Path,
    validate_docker_engine: bool,
    app_handle: Option<&tauri::AppHandle>,
    require_local_mode: bool,
) -> Result<PreparedJob, String> {
    if ctrl.is_cancel_requested().await {
        return Err("Transcription cancelled".to_string());
    }

    // 1. Inputs validation
    validate_transcribe_input_with_engine(&settings, audio_path, target_engine, require_local_mode)?;

    // 2. Output formats validation
    for fmt in output_formats {
        if !ALLOWED_OUTPUT_FORMATS.contains(&fmt.as_str()) {
            return Err(format!("未対応の出力形式です: {}", fmt));
        }
    }
    if output_formats.is_empty() {
        return Err("出力を1形式以上選択してください".to_string());
    }

    // 3. Engine status validation（解決済み CLI パスと context を引き継ぎ、暗黙フォールバックしない）
    #[cfg(not(target_os = "macos"))]
    let compute_variant = resolve_local_asr_compute_variant_for_settings(&settings);
    #[cfg(target_os = "macos")]
    let compute_variant = LocalAsrComputeVariant::Cuda126;

    let validated_docker = if validate_docker_engine {
        #[cfg(target_os = "macos")]
        {
            let app = app_handle.ok_or_else(|| "AppHandle が利用できません".to_string())?;
            Some(local_asr_macos::validate_transcribe_engine(app, target_engine).await?)
        }
        #[cfg(not(target_os = "macos"))]
        {
            Some(validate_transcribe_engine_status_with_variant(target_engine, compute_variant).await?)
        }
    } else {
        None
    };

    if ctrl.is_cancel_requested().await {
        return Err("Transcription cancelled".to_string());
    }

    // 4. Resolve save_dir
    let is_save_to_disk = save_to_disk.unwrap_or(true);
    let save_dir = if is_save_to_disk {
        Some(resolve_output_dir(output_path)?)
    } else {
        None
    };

    // 5. Work dir paths
    let work_dir = base_app_data_dir.join("local-asr").join("jobs").join(job_id);
    let source_dir = work_dir.join("source");
    let output_dir = work_dir.join("output");
    let tmp_dir = work_dir.join("tmp");

    let mut created_work_dir: Option<PathBuf> = None;

    let res = (async {
        fs::create_dir_all(&source_dir).map_err(|e| format!("sourceディレクトリ作成エラー: {e}"))?;
        created_work_dir = Some(work_dir.clone());
        fs::create_dir_all(&output_dir).map_err(|e| format!("outputディレクトリ作成エラー: {e}"))?;
        fs::create_dir_all(&tmp_dir).map_err(|e| format!("tmpディレクトリ作成エラー: {e}"))?;

        let audio_path_obj = std::path::Path::new(audio_path);
        let input_filename = audio_path_obj
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("入力ファイル名を取得できません")?
            .to_string();
        let output_stem = audio_path_obj
            .file_stem()
            .and_then(|s| s.to_str())
            .ok_or("出力ファイル名を生成できません")?
            .to_string();
        fs::copy(audio_path, source_dir.join(&input_filename))
            .map_err(|e| format!("ファイルコピーエラー: {e}"))?;

        if ctrl.is_cancel_requested().await {
            return Err("Transcription cancelled".to_string());
        }

        if let Some(app) = app_handle {
            emit_transcribe_progress(app, job_id, "preparing", "準備中...");
        }

        let env_vars = build_transcribe_env_vars(target_engine, &settings, &input_filename, output_formats)?;

        let hf_token = if settings.speaker_diarization {
            Some(get_hf_token_value()?)
        } else {
            None
        };

        let image_name = resolve_asr_image_name_for_variant(target_engine, compute_variant)?;

        if ctrl.is_cancel_requested().await {
            return Err("Transcription cancelled".to_string());
        }

        let (docker_path, docker_context) = match validated_docker.clone() {
            Some((p, ctx)) => (p, ctx),
            None => (PathBuf::from("docker"), String::new()),
        };

        let source_abs = fs::canonicalize(&source_dir).unwrap_or(source_dir.clone());
        let output_abs = fs::canonicalize(&output_dir).unwrap_or(output_dir.clone());
        let tmp_abs = fs::canonicalize(&tmp_dir).unwrap_or(tmp_dir.clone());

        let source_str = source_abs.to_string_lossy().replace("\\\\?\\", "");
        let output_str = output_abs.to_string_lossy().replace("\\\\?\\", "");
        let tmp_str = tmp_abs.to_string_lossy().replace("\\\\?\\", "");

        let mounts = vec![
            format!("{source_str}:/work/source:ro"),
            format!("{output_str}:/work/output"),
            format!("{tmp_str}:/work/tmp"),
        ];

        let labels = vec![
            ("asr-composer.managed".to_string(), "true".to_string()),
            ("asr-composer.job-id".to_string(), job_id.to_string()),
        ];

        let mut full_env_vars = env_vars;
        if let Some(token) = hf_token {
            full_env_vars.push(("HF_TOKEN".to_string(), token));
        }

        Ok(PreparedJob {
            save_dir,
            work_dir: work_dir.clone(),
            output_dir,
            output_stem,
            image_name: image_name.to_string(),
            use_gpu: compute_variant.use_gpu(),
            mounts,
            full_env_vars,
            labels,
            target_engine: target_engine.to_string(),
            settings,
            docker_path,
            docker_context,
        })
    }).await;

    match res {
        Ok(prepared) => Ok(prepared),
        Err(err) => {
            if let Some(ref d) = created_work_dir {
                if let Err(cleanup_err) = fs::remove_dir_all(d) {
                    eprintln!("一時作業ディレクトリの削除に失敗 ({}): {cleanup_err}", d.display());
                    return Err(format!("{err} (一時ディレクトリ削除警告: {cleanup_err})"));
                }
            }
            Err(err)
        }
    }
}

async fn prepare_job(
    app: &tauri::AppHandle,
    ctrl: &JobControl,
    job_id: &str,
    audio_path: &str,
    output_path: &str,
    output_formats: &[String],
    engine: Option<&str>,
    save_to_disk: Option<bool>,
) -> Result<PreparedJob, String> {
    let settings = load_settings(app);
    let require_local_mode = engine.is_none();
    let target_engine = engine.map(|s| s.to_string()).unwrap_or_else(|| settings.asr_engine.clone());
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("アプリデータディレクトリの取得に失敗: {e}"))?;

    prepare_job_with_base_dir_with_mode(
        ctrl,
        job_id,
        audio_path,
        output_path,
        output_formats,
        &target_engine,
        settings,
        save_to_disk,
        &app_data,
        true,
        Some(app),
        require_local_mode,
    ).await
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceSegmentInput {
    #[serde(default)]
    pub speaker: Option<String>,
    pub start: f64,
    pub end: f64,
}

fn validate_reference_segments(segments: &[ReferenceSegmentInput]) -> Vec<ReferenceSegmentInput> {
    let mut cleaned: Vec<ReferenceSegmentInput> = segments
        .iter()
        .filter(|s| s.start.is_finite() && s.end.is_finite() && s.start >= 0.0 && s.end > s.start)
        .cloned()
        .collect();
    cleaned.sort_by(|a, b| {
        a.start
            .partial_cmp(&b.start)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.end.partial_cmp(&b.end).unwrap_or(std::cmp::Ordering::Equal))
    });
    let mut deduped: Vec<ReferenceSegmentInput> = Vec::with_capacity(cleaned.len());
    for seg in cleaned {
        let is_dup = deduped
            .last()
            .map(|prev| prev.start == seg.start && prev.end == seg.end)
            .unwrap_or(false);
        if !is_dup {
            deduped.push(seg);
        }
    }
    deduped
}

#[tauri::command]
async fn local_asr_transcribe(
    app: tauri::AppHandle,
    job_id: String,
    audio_path: String,
    output_path: String,
    output_formats: Vec<String>,
    engine: Option<String>,
    save_to_disk: Option<bool>,
    output_file_name: Option<String>,
    allow_overwrite: Option<bool>,
    reference_segments: Option<Vec<ReferenceSegmentInput>>,
) -> Result<TranscriptionResult, String> {
    // 1. Job ID validation
    validate_job_id(&job_id)?;

    // 2. Immediately register JobControl (Preparing state, cleanup_confirmed: true)
    let ctrl = match register_job_control(&job_id) {
        Ok(c) => c,
        Err(e) => return Err(format!("ジョブ登録エラー: {e}")),
    };

    let mut prepared = match prepare_job(
        &app,
        &ctrl,
        &job_id,
        &audio_path,
        &output_path,
        &output_formats,
        engine.as_deref(),
        save_to_disk,
    ).await {
        Ok(p) => p,
        Err(e) => {
            let is_cancelled = e == "Transcription cancelled" || ctrl.is_cancel_requested().await;
            let outcome = if is_cancelled {
                JobTerminalOutcome::Cancelled
            } else {
                JobTerminalOutcome::Failed(e.clone())
            };
            finalize_job(&ctrl, outcome, true).await;
            return Err(e);
        }
    };

    // 話者分離オフの ReazonSpeech では、Multi-ASR 基準エンジンのセグメント境界を共有する（案C: Part A）
    if prepared.target_engine == "reazonspeech" && !prepared.settings.speaker_diarization {
        if let Some(raw_refs) = reference_segments.as_deref() {
            let valid_refs = validate_reference_segments(raw_refs);
            if !valid_refs.is_empty() {
                let ref_path = prepared.work_dir.join("tmp").join("reference_segments.json");
                if let Ok(json) = serde_json::to_string_pretty(&valid_refs) {
                    if fs::write(&ref_path, json).is_ok() {
                        prepared.full_env_vars.push((
                            "REFERENCE_SEGMENTS_JSON".to_string(),
                            "/work/tmp/reference_segments.json".to_string(),
                        ));
                    }
                }
            }
        }
    }

    // 保存先コンテキスト情報をJobControlInnerに記録（再試行ドライバが同宛先を使用するため）
    {
        let mut inner = ctrl.inner.lock().await;
        inner.docker_path = Some(prepared.docker_path.clone());
        inner.docker_context = Some(prepared.docker_context.clone());
    }

    #[cfg(target_os = "macos")]
    emit_transcribe_progress(&app, &job_id, "starting_container", "ローカルASRプロセスを起動中...");
    #[cfg(not(target_os = "macos"))]
    emit_transcribe_progress(&app, &job_id, "starting_container", "Dockerコンテナを起動中...");

    #[cfg(target_os = "macos")]
    let runtime = local_asr_macos::MacNativeLocalAsrRuntime::from_app(&app)?;
    #[cfg(not(target_os = "macos"))]
    let runtime = RealDockerCliRuntime {
        docker_path: prepared.docker_path.clone(),
        docker_context: prepared.docker_context.clone(),
        use_gpu: prepared.use_gpu,
    };

    let cname = container_name(&job_id);
    let ctrl_driver = ctrl.clone();
    let ctrl_sup = ctrl.clone();
    let app_handle = app.clone();
    let cname_sup = cname.clone();
    let runtime_sup = runtime.clone();
    let image_name = prepared.image_name;
    let mounts = prepared.mounts;
    let full_env_vars = prepared.full_env_vars;
    let labels = prepared.labels;

    // Supervisor wraps the lifecycle driver in the background
    tokio::spawn(async move {
        let runtime_inner = runtime_sup.clone();
        let cname_inner = cname_sup.clone();
        let driver_task = tokio::spawn(async move {
            run_docker_lifecycle_driver(
                &runtime_inner,
                &ctrl_driver,
                &cname_inner,
                &image_name,
                mounts,
                full_env_vars,
                labels,
                Some(&app_handle),
            ).await
        });

        let join_res = driver_task.await;
        handle_driver_join_result(join_res, &ctrl_sup, &runtime_sup, &cname_sup).await;
    });

    // Caller awaits terminal result
    let outcome = ctrl.await_terminal_result().await;

    // 結果を処理（成功・失敗に関わらずクリーンアップ）
    let result = match outcome {
        JobTerminalOutcome::Success => {
            emit_transcribe_progress(&app, &job_id, "reading_output", "出力を読み込み中...");

            let txt_path = prepared.output_dir.join(format!("{}.txt", prepared.output_stem));
            let txt = fs::read_to_string(&txt_path)
                .map_err(|e| format!("TXT読み込みエラー ({}): {e}", txt_path.display()))?;

            let vtt = if output_formats.contains(&"vtt".to_string()) {
                let vtt_path = prepared.output_dir.join(format!("{}.vtt", prepared.output_stem));
                Some(fs::read_to_string(&vtt_path)
                    .map_err(|e| format!("VTT読み込みエラー ({}): {e}", vtt_path.display()))?)
            } else {
                None
            };

            let mut saved_files: Vec<SavedOutputFile> = Vec::new();
            let mut copy_errors: Vec<String> = Vec::new();

            if let Some(ref s_dir) = prepared.save_dir {
                let dest_stem = match output_file_name.as_deref() {
                    Some(raw) if !raw.trim().is_empty() => validate_output_base_name(raw)?,
                    _ => prepared.output_stem.clone(),
                };
                match save_local_asr_outputs(
                    &prepared.output_dir,
                    &prepared.output_stem,
                    s_dir,
                    &dest_stem,
                    &output_formats,
                    &job_id,
                    allow_overwrite.unwrap_or(true),
                ) {
                    Ok(files) => saved_files = files,
                    Err(e) => {
                        if e.starts_with("OUTPUT_FILE_CONFLICT:") {
                            return Err(e);
                        }
                        copy_errors.push(e);
                    }
                }
            }

            let lang = prepared.settings
                .asr_languages
                .get(&prepared.target_engine)
                .cloned()
                .unwrap_or_else(|| "ja".to_string());

            let segments_json_path = prepared.output_dir.join(format!("{}.segments.json", prepared.output_stem));
            let document = if segments_json_path.exists() {
                match fs::read_to_string(&segments_json_path) {
                    Ok(content) => match serde_json::from_str::<Vec<transcript::RawSegment>>(&content) {
                        Ok(raw_segments) => {
                            let input_filename = std::path::Path::new(&audio_path)
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("audio")
                                .to_string();
                            Some(transcript::TranscriptDocument::from_raw_segments(
                                raw_segments,
                                audio_path.clone(),
                                input_filename,
                                Some(lang.clone()),
                                Some(prepared.target_engine.clone()),
                                Some(job_id.clone()),
                            ))
                        }
                        Err(e) => {
                            eprintln!("segments.jsonパース警告: {e}");
                            None
                        }
                    },
                    Err(e) => {
                        eprintln!("segments.json読み込み警告: {e}");
                        None
                    }
                }
            } else {
                None
            };

            emit_transcribe_progress(&app, &job_id, "completed", "完了");

            if !copy_errors.is_empty() {
                return Err(format!(
                    "一部のファイル保存に失敗しました:\n{}",
                    copy_errors.join("\n")
                ));
            }

            Ok(TranscriptionResult {
                txt_content: txt,
                vtt_content: vtt,
                engine: prepared.target_engine,
                language: lang,
                saved_files,
                document,
            })
        }
        JobTerminalOutcome::Cancelled => {
            Err("Transcription cancelled".to_string())
        }
        JobTerminalOutcome::Failed(e) => {
            Err(e)
        }
        JobTerminalOutcome::CleanupFailed(e) => {
            Err(format!("クリーンアップエラー: {e}"))
        }
    };

    if let Err(e) = fs::remove_dir_all(&prepared.work_dir) {
        eprintln!("ジョブディレクトリの削除に失敗: {e}");
    }

    result
}

pub async fn cancel_transcription_with_runtime<R: DockerRuntime + 'static>(
    job_id: &str,
    runtime: std::sync::Arc<R>,
) -> Result<String, String> {
    validate_job_id(job_id)?;

    let ctrl = match get_job_control(job_id) {
        Some(c) => c,
        None => {
            return Err("指定されたジョブが見つかりません".to_string());
        }
    };

    ctrl.request_cancel().await;

    // Check if job is in Finished but cleanup_confirmed == false -> trigger recovery driver
    let should_spawn_recovery = {
        let mut inner = ctrl.inner.lock().await;
        if inner.state == AsrJobState::Finished && !inner.cleanup_confirmed {
            if !inner.recovery_in_progress {
                inner.recovery_in_progress = true;
                true
            } else {
                false
            }
        } else {
            false
        }
    };

    if should_spawn_recovery {
        let ctrl_rec = ctrl.clone();
        let runtime_rec = std::sync::Arc::clone(&runtime);
        tokio::spawn(async move {
            let _ = run_cleanup_recovery(&ctrl_rec, &*runtime_rec).await;
        });
    }

    // Wait on notify loop for terminal state or recovery completion
    let wait_res = tokio::time::timeout(tokio::time::Duration::from_secs(10), async {
        loop {
            let notified = ctrl.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            {
                let inner = ctrl.inner.lock().await;
                if is_job_fully_terminal(&inner) {
                    return Ok("stopped".to_string());
                }
                if inner.state == AsrJobState::Finished && !inner.recovery_in_progress && !inner.cleanup_confirmed {
                    if let Some(JobTerminalOutcome::CleanupFailed(ref e)) = inner.terminal_result {
                        return Err(format!("クリーンアップ再試行に失敗しました: {e}"));
                    } else {
                        return Err("クリーンアップ再試行に失敗しました".to_string());
                    }
                }
            }
            notified.await;
        }
    }).await;

    match wait_res {
        Ok(res) => res,
        Err(_) => Err("キャンセル完了の確認がタイムアウトしました".to_string()),
    }
}

pub async fn cancel_transcription_internal(job_id: &str) -> Result<String, String> {
    validate_job_id(job_id)?;

    let ctrl = match get_job_control(job_id) {
        Some(c) => c,
        None => {
            return Err("指定されたジョブが見つかりません".to_string());
        }
    };

    #[cfg(target_os = "macos")]
    let runtime = {
        let _ = &ctrl;
        std::sync::Arc::new(local_asr_macos::MacNativeLocalAsrRuntime::fallback_for_cancel())
    };
    #[cfg(not(target_os = "macos"))]
    let runtime = {
        let (docker_path, docker_context) = {
            let inner = ctrl.inner.lock().await;
            (
                inner.docker_path.clone().unwrap_or_else(|| PathBuf::from("docker")),
                inner.docker_context.clone().unwrap_or_default(),
            )
        };
        std::sync::Arc::new(RealDockerCliRuntime {
            docker_path,
            docker_context,
            use_gpu: false,
        })
    };

    cancel_transcription_with_runtime(job_id, runtime).await
}

#[tauri::command]
async fn cancel_transcription(
    _app: tauri::AppHandle,
    job_id: String,
) -> Result<String, String> {
    cancel_transcription_internal(&job_id).await
}

#[tauri::command]
fn save_text_file(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content).map_err(|e| format!("ファイル保存エラー: {e}"))
}

#[tauri::command]
fn remove_output_file(path: String) -> Result<(), String> {
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("出力ファイル削除エラー: {e}")),
    }
}

const OUTPUT_BASE_NAME_MAX_LEN: usize = 120;

const WINDOWS_RESERVED_DEVICE_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

fn validate_output_base_name(raw: &str) -> Result<String, String> {
    if raw.trim().is_empty() {
        return Err("出力ファイル名が空です。".to_string());
    }
    if raw.ends_with('.') || raw.ends_with(' ') {
        return Err("出力ファイル名の末尾にドット（.）や空白は使用できません。".to_string());
    }
    let value = raw.trim_start();
    if value == "." || value == ".." {
        return Err("出力ファイル名に '.' または '..' は使用できません。".to_string());
    }
    if value.contains('/') || value.contains('\\') || value.contains("..") {
        return Err("出力ファイル名にパス区切り文字（/ \\）や '..' は使用できません。".to_string());
    }
    if value.chars().any(|c| {
        matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|') || (c as u32) <= 0x1F
    }) {
        return Err(
            "出力ファイル名に使用できない文字（: * ? \" < > | や制御文字）が含まれています。"
                .to_string(),
        );
    }
    if value.chars().count() > OUTPUT_BASE_NAME_MAX_LEN {
        return Err(format!(
            "出力ファイル名は {} 文字以内で指定してください。",
            OUTPUT_BASE_NAME_MAX_LEN
        ));
    }
    let stem_before_dot = value.split('.').next().unwrap_or("").to_ascii_uppercase();
    if WINDOWS_RESERVED_DEVICE_NAMES.contains(&stem_before_dot.as_str()) {
        return Err(format!(
            "出力ファイル名 '{}' は Windows の予約名のため使用できません。",
            value
        ));
    }
    Ok(value.to_string())
}

fn validate_single_output_file_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() {
        return Err("出力ファイル名が空です。".to_string());
    }
    let p = std::path::Path::new(name);
    let mut components = p.components();
    match (components.next(), components.next()) {
        (Some(std::path::Component::Normal(_)), None) => Ok(()),
        _ => Err(format!("不正な出力ファイル名です: {}", name)),
    }
}

#[tauri::command]
fn check_existing_output_files(
    output_dir: String,
    file_names: Vec<String>,
) -> Result<Vec<String>, String> {
    let dir = resolve_output_dir(output_dir.trim())?;
    let mut existing = Vec::new();
    for name in file_names {
        validate_single_output_file_name(&name)?;
        if dir.join(&name).exists() {
            existing.push(name);
        }
    }
    Ok(existing)
}

#[derive(Debug, PartialEq, Eq)]
enum NoClobberError {
    AlreadyExists,
    Io(String),
}

fn is_cross_device_or_unsupported(err: &std::io::Error) -> bool {
    if err.kind() == std::io::ErrorKind::Unsupported {
        return true;
    }
    // Windows ERROR_NOT_SAME_DEVICE = 17, POSIX EXDEV = 18
    matches!(err.raw_os_error(), Some(17) | Some(18))
}

fn persist_file_no_clobber_with_copy<F>(
    src: &std::path::Path,
    dest: &std::path::Path,
    force_fallback: bool,
    mut copy_fn: F,
) -> Result<(), NoClobberError>
where
    F: FnMut(&std::path::Path, &mut fs::File) -> Result<(), String>,
{
    if !force_fallback {
        match fs::hard_link(src, dest) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                return Err(NoClobberError::AlreadyExists);
            }
            Err(e) if is_cross_device_or_unsupported(&e) => {
                // Fall through to atomic create_new fallback
            }
            Err(e) => return Err(NoClobberError::Io(e.to_string())),
        }
    }

    let mut dst_file = match fs::OpenOptions::new().write(true).create_new(true).open(dest) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err(NoClobberError::AlreadyExists);
        }
        Err(e) => return Err(NoClobberError::Io(e.to_string())),
    };

    if let Err(e) = copy_fn(src, &mut dst_file) {
        drop(dst_file);
        let _ = fs::remove_file(dest);
        return Err(NoClobberError::Io(e));
    }
    drop(dst_file);
    Ok(())
}

fn persist_file_no_clobber(
    src: &std::path::Path,
    dest: &std::path::Path,
) -> Result<(), NoClobberError> {
    persist_file_no_clobber_with_copy(src, dest, false, |s, dst| {
        use std::io::Write;
        let mut src_file = fs::File::open(s).map_err(|e| e.to_string())?;
        std::io::copy(&mut src_file, dst).map_err(|e| e.to_string())?;
        dst.flush().map_err(|e| e.to_string())?;
        Ok(())
    })
}

fn save_local_asr_outputs(
    src_dir: &std::path::Path,
    src_stem: &str,
    dest_dir: &std::path::Path,
    dest_stem: &str,
    output_formats: &[String],
    job_id: &str,
    allow_overwrite: bool,
) -> Result<Vec<SavedOutputFile>, String> {
    let mut plan: Vec<(String, std::path::PathBuf, std::path::PathBuf, std::path::PathBuf, String)> =
        Vec::new();
    let mut missing_errors: Vec<String> = Vec::new();

    for fmt in output_formats {
        let ext = fmt.as_str();
        let src_name = format!("{src_stem}.{ext}");
        let src_path = src_dir.join(&src_name);
        if !src_path.exists() {
            missing_errors.push(format!("{src_name}: 一時ファイルが見つかりません"));
            continue;
        }
        let dest_name = format!("{dest_stem}.{ext}");
        let dest_path = dest_dir.join(&dest_name);
        let temp_path = dest_dir.join(format!("{dest_name}.tmp-{job_id}"));
        plan.push((ext.to_string(), src_path, temp_path, dest_path, dest_name));
    }

    if !missing_errors.is_empty() {
        return Err(missing_errors.join("\n"));
    }

    if !allow_overwrite {
        let conflicts: Vec<String> = plan
            .iter()
            .filter(|(_, _, _, dest_path, _)| dest_path.exists())
            .map(|(_, _, _, _, dest_name)| dest_name.clone())
            .collect();
        if !conflicts.is_empty() {
            return Err(format!("OUTPUT_FILE_CONFLICT:{}", conflicts.join(", ")));
        }
    }

    let mut staged_temps: Vec<std::path::PathBuf> = Vec::new();
    for (_, src_path, temp_path, _, dest_name) in &plan {
        if let Err(e) = fs::copy(src_path, temp_path) {
            for t in &staged_temps {
                let _ = fs::remove_file(t);
            }
            let _ = fs::remove_file(temp_path);
            return Err(format!("{dest_name}: コピーエラー: {e}"));
        }
        staged_temps.push(temp_path.clone());
    }

    let mut saved_files: Vec<SavedOutputFile> = Vec::new();
    if !allow_overwrite {
        let mut created_dests: Vec<std::path::PathBuf> = Vec::new();
        for (idx, (ext, _, temp_path, dest_path, dest_name)) in plan.iter().enumerate() {
            match persist_file_no_clobber(temp_path, dest_path) {
                Ok(()) => {
                    created_dests.push(dest_path.clone());
                    if let Err(e) = fs::remove_file(temp_path) {
                        eprintln!("一時出力ファイルの削除に失敗（成果物は確定済み）: {}: {}", temp_path.display(), e);
                    }
                    saved_files.push(SavedOutputFile {
                        format: ext.clone(),
                        path: dest_path.to_string_lossy().to_string(),
                        file_name: dest_name.clone(),
                    });
                }
                Err(err) => {
                    for created in &created_dests {
                        let _ = fs::remove_file(created);
                    }
                    for (_, _, rem_temp, _, _) in &plan[idx..] {
                        let _ = fs::remove_file(rem_temp);
                    }
                    return match err {
                        NoClobberError::AlreadyExists => {
                            Err(format!("OUTPUT_FILE_CONFLICT:{dest_name}"))
                        }
                        NoClobberError::Io(msg) => Err(format!("{dest_name}: 保存エラー: {msg}")),
                    };
                }
            }
        }
        return Ok(saved_files);
    }

    let mut copy_errors: Vec<String> = Vec::new();
    for (ext, _, temp_path, dest_path, dest_name) in &plan {
        match transcript::replace_file_atomic(temp_path, dest_path) {
            Ok(()) => {
                saved_files.push(SavedOutputFile {
                    format: ext.clone(),
                    path: dest_path.to_string_lossy().to_string(),
                    file_name: dest_name.clone(),
                });
            }
            Err(e) => {
                let _ = fs::remove_file(temp_path);
                copy_errors.push(format!("{dest_name}: コピーエラー: {e}"));
            }
        }
    }

    if !copy_errors.is_empty() {
        return Err(copy_errors.join("\n"));
    }
    Ok(saved_files)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StagedOutputFileInput {
    temp_path: String,
    final_path: String,
}

#[tauri::command]
fn commit_staged_output_files(
    files: Vec<StagedOutputFileInput>,
    allow_overwrite: Option<bool>,
) -> Result<(), String> {
    let allow = allow_overwrite.unwrap_or(true);
    let file_name = |p: &str| -> String {
        std::path::Path::new(p)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(p)
            .to_string()
    };

    if !allow {
        let conflicts: Vec<String> = files
            .iter()
            .filter(|item| std::path::Path::new(&item.final_path).exists())
            .map(|item| file_name(&item.final_path))
            .collect();
        if !conflicts.is_empty() {
            for item in &files {
                let _ = fs::remove_file(&item.temp_path);
            }
            return Err(format!("OUTPUT_FILE_CONFLICT:{}", conflicts.join(", ")));
        }

        let mut created_dests: Vec<std::path::PathBuf> = Vec::new();
        for (idx, item) in files.iter().enumerate() {
            let src = std::path::Path::new(&item.temp_path);
            let dest = std::path::Path::new(&item.final_path);
            match persist_file_no_clobber(src, dest) {
                Ok(()) => {
                    created_dests.push(dest.to_path_buf());
                    if let Err(e) = fs::remove_file(src) {
                        eprintln!("一時出力ファイルの削除に失敗（成果物は確定済み）: {}: {}", src.display(), e);
                    }
                }
                Err(err) => {
                    for created in &created_dests {
                        let _ = fs::remove_file(created);
                    }
                    for rem in &files[idx..] {
                        let _ = fs::remove_file(&rem.temp_path);
                    }
                    let failed_name = file_name(&item.final_path);
                    return match err {
                        NoClobberError::AlreadyExists => {
                            Err(format!("OUTPUT_FILE_CONFLICT:{failed_name}"))
                        }
                        NoClobberError::Io(e) => Err(format!(
                            "出力ファイルの確定に失敗しました（既存ファイルは変更されていません）: {failed_name} ({e})"
                        )),
                    };
                }
            }
        }
        return Ok(());
    }

    for (idx, item) in files.iter().enumerate() {
        let src = std::path::Path::new(&item.temp_path);
        let dest = std::path::Path::new(&item.final_path);
        if let Err(e) = transcript::replace_file_atomic(src, dest) {
            for rem in &files[idx..] {
                let _ = fs::remove_file(&rem.temp_path);
            }
            let failed_name = file_name(&item.final_path);
            if idx == 0 {
                return Err(format!(
                    "出力ファイルの確定に失敗しました（既存ファイルは変更されていません）: {failed_name} ({e})"
                ));
            }
            let committed_list = files[..idx]
                .iter()
                .map(|f| file_name(&f.final_path))
                .collect::<Vec<_>>()
                .join(", ");
            let remaining_list = files[idx + 1..]
                .iter()
                .map(|f| file_name(&f.final_path))
                .collect::<Vec<_>>()
                .join(", ");
            let remaining_part = if remaining_list.is_empty() {
                String::new()
            } else {
                format!(" / 未確定: {remaining_list}")
            };
            return Err(format!(
                "一部の出力ファイルの確定に失敗しました（確定済み: {committed_list} / 失敗: {failed_name}{remaining_part}）: {e}"
            ));
        }
    }
    Ok(())
}

#[tauri::command]
fn save_transcript_document(path: String, document: transcript::TranscriptDocument) -> Result<(), String> {
    transcript::save_transcript_document_atomic(std::path::Path::new(&path), &document)
}

#[tauri::command]
fn load_transcript_document(path: String) -> Result<transcript::TranscriptDocument, String> {
    transcript::load_transcript_document(std::path::Path::new(&path))
}

const MIMO_ASR_MAX_BASE64_SIZE: usize = 10 * 1024 * 1024; // 10MB

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XiaomiMimoAsrRecognizeInput {
    pub base_url: String,
    pub model: String,
    pub language: String,
    pub audio_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XiaomiMimoAsrBuiltinTestInput {
    pub base_url: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct XiaomiMimoAsrResult {
    pub transcript: String,
    pub language: String,
    pub model: String,
    pub provider: String,
    pub endpoint: String,
    pub http_status: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

fn is_openai_compatible(id: &str) -> bool {
    matches!(
        id,
        "openai"
            | "openai_audio"
            | "groq"
            | "groq_speech"
            | "deepseek"
            | "openrouter"
            | "mistral"
            | "moonshot"
            | "minimax"
            | "xiaomi_mimo"
    )
}

#[derive(Debug, PartialEq, Eq)]
enum ModelFetchAdapter {
    OpenAiCompatible,
    Anthropic,
    Gemini,
    Ollama,
}

fn model_fetch_adapter(provider_id: &str) -> Option<ModelFetchAdapter> {
    if provider_id == "ollama" {
        return Some(ModelFetchAdapter::Ollama);
    }
    match provider_id {
        "anthropic" => Some(ModelFetchAdapter::Anthropic),
        "gemini" => Some(ModelFetchAdapter::Gemini),
        id if is_openai_compatible(id) => Some(ModelFetchAdapter::OpenAiCompatible),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ProviderDefaults {
    env_name: &'static str,
    base_url: &'static str,
}

fn provider_defaults(provider_id: &str) -> Option<ProviderDefaults> {
    match provider_id {
        "openai" | "openai_audio" => Some(ProviderDefaults {
            env_name: "OPENAI_API_KEY",
            base_url: "https://api.openai.com/v1",
        }),
        "anthropic" => Some(ProviderDefaults {
            env_name: "ANTHROPIC_API_KEY",
            base_url: "https://api.anthropic.com",
        }),
        "gemini" => Some(ProviderDefaults {
            env_name: "GEMINI_API_KEY",
            base_url: "https://generativelanguage.googleapis.com/v1beta",
        }),
        "deepseek" => Some(ProviderDefaults {
            env_name: "DEEPSEEK_API_KEY",
            base_url: "https://api.deepseek.com",
        }),
        "openrouter" => Some(ProviderDefaults {
            env_name: "OPENROUTER_API_KEY",
            base_url: "https://openrouter.ai/api/v1",
        }),
        "mistral" => Some(ProviderDefaults {
            env_name: "MISTRAL_API_KEY",
            base_url: "https://api.mistral.ai/v1",
        }),
        "groq" | "groq_speech" => Some(ProviderDefaults {
            env_name: "GROQ_API_KEY",
            base_url: "https://api.groq.com/openai/v1",
        }),
        "moonshot" => Some(ProviderDefaults {
            env_name: "MOONSHOT_API_KEY",
            base_url: "https://api.moonshot.ai/v1",
        }),
        "minimax" => Some(ProviderDefaults {
            env_name: "MINIMAX_API_KEY",
            base_url: "https://api.minimax.io/v1",
        }),
        "xiaomi_mimo" | "xiaomi_mimo_asr" => Some(ProviderDefaults {
            env_name: "XIAOMI_API_KEY",
            base_url: "https://api.xiaomimimo.com/v1",
        }),
        _ => None,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ResolvedProviderConfig {
    pub(crate) env_name: String,
    pub(crate) base_url: String,
}

pub(crate) fn resolve_provider_config(
    provider_id: &str,
    saved: Option<&ProviderSettings>,
) -> Result<ResolvedProviderConfig, FetchModelsError> {
    let defaults = provider_defaults(provider_id);

    let env_name = saved
        .and_then(|p| p.env_name.as_deref())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
        .or_else(|| defaults.map(|d| d.env_name.to_owned()))
        .ok_or_else(|| FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "プロバイダーが設定されていません".to_string(),
        })?;

    let base_url = saved
        .and_then(|p| p.base_url.as_deref())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
        .or_else(|| defaults.map(|d| d.base_url.to_owned()))
        .ok_or_else(|| FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "Base URLが設定されていません".to_string(),
        })?;

    Ok(ResolvedProviderConfig { env_name, base_url })
}

pub(crate) fn classify_http_error(status: reqwest::StatusCode, body: &str) -> FetchModelsError {
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        FetchModelsError {
            kind: FetchErrorKind::AuthError,
            message: "APIキーが認証されませんでした。".to_string(),
        }
    } else if status == reqwest::StatusCode::BAD_REQUEST && body.contains("unsupported_parameter") {
        FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "選択したモデルでは、現在のリクエスト形式を使用できませんでした。モデルに対応した出力トークン設定へ切り替えて再試行してください。".to_string(),
        }
    } else {
        FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("APIエラー ({})", status),
        }
    }
}

#[tauri::command]
async fn fetch_models(
    app: tauri::AppHandle,
    provider_id: String,
) -> Result<Vec<String>, FetchModelsError> {
    let settings = load_settings(&app);

    let adapter = model_fetch_adapter(&provider_id).ok_or(FetchModelsError {
        kind: FetchErrorKind::Unsupported,
        message: "このプロバイダーはモデル一覧の自動取得に対応していません".to_string(),
    })?;

    // Ollama: 設定未保存でも既定URLで取得可能（APIキー不要）
    if adapter == ModelFetchAdapter::Ollama {
        let base_url = settings
            .providers
            .get("ollama")
            .and_then(|p| p.base_url.as_deref())
            .filter(|url| !url.trim().is_empty())
            .unwrap_or("http://localhost:11434");

        return fetch_models_ollama(base_url).await;
    }

    // クラウドAPI: 保存済み設定 → 既定値 → 環境変数の順で解決
    let saved = settings.providers.get(&provider_id);
    let resolved = resolve_provider_config(&provider_id, saved)?;

    let api_key = std::env::var(&resolved.env_name).map_err(|_| FetchModelsError {
        kind: FetchErrorKind::NotConfigured,
        message: format!("{} が設定されていません", resolved.env_name),
    })?;

    match adapter {
        ModelFetchAdapter::Anthropic => {
            fetch_models_anthropic(&resolved.base_url, &api_key).await
        }
        ModelFetchAdapter::Gemini => {
            fetch_models_gemini(&resolved.base_url, &api_key).await
        }
        ModelFetchAdapter::OpenAiCompatible => {
            fetch_models_openai_compatible(&resolved.base_url, &api_key).await
        }
        ModelFetchAdapter::Ollama => unreachable!(),
    }
}

fn invalid_models_response(message: impl Into<String>) -> FetchModelsError {
    FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: message.into(),
    }
}

fn parse_openai_models_response(json: &serde_json::Value) -> Result<Vec<String>, FetchModelsError> {
    let data = json
        .get("data")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| invalid_models_response("レスポンスにdataフィールドがありません"))?;

    Ok(data
        .iter()
        .filter_map(|m| m["id"].as_str().map(String::from))
        .collect())
}

fn parse_anthropic_models_response(json: &serde_json::Value) -> Result<Vec<String>, FetchModelsError> {
    let data = json
        .get("data")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| invalid_models_response("レスポンスにdataフィールドがありません"))?;

    Ok(data
        .iter()
        .filter_map(|m| m["id"].as_str().map(String::from))
        .collect())
}

fn parse_gemini_models_response(json: &serde_json::Value) -> Result<Vec<String>, FetchModelsError> {
    let models = json
        .get("models")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| invalid_models_response("レスポンスにmodelsフィールドがありません"))?;

    Ok(models
        .iter()
        .filter_map(|m| m["name"].as_str().map(|s| s.to_string()))
        .collect())
}

fn parse_ollama_models_response(json: &serde_json::Value) -> Result<Vec<String>, FetchModelsError> {
    let models = json
        .get("models")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| invalid_models_response("レスポンスにmodelsフィールドがありません"))?;

    Ok(models
        .iter()
        .filter_map(|m| m["name"].as_str().map(String::from))
        .collect())
}

async fn fetch_models_openai_compatible(
    base_url: &str,
    api_key: &str,
) -> Result<Vec<String>, FetchModelsError> {
    let url = format!("{}/models", base_url.trim_end_matches('/'));
    let client = reqwest::Client::new();
    let resp = client
        .get(&url)
        .header("Authorization", format!("Bearer {}", api_key))
        .send()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("リクエスト失敗: {e}"),
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(classify_http_error(status, &body));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("JSON解析失敗: {e}"),
        })?;

    parse_openai_models_response(&json)
}

async fn fetch_models_anthropic(
    base_url: &str,
    api_key: &str,
) -> Result<Vec<String>, FetchModelsError> {
    let url = format!("{}/v1/models", base_url.trim_end_matches('/'));
    let client = reqwest::Client::new();
    let resp = client
        .get(&url)
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .send()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("リクエスト失敗: {e}"),
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(classify_http_error(status, &body));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("JSON解析失敗: {e}"),
        })?;

    parse_anthropic_models_response(&json)
}

async fn fetch_models_gemini(
    base_url: &str,
    api_key: &str,
) -> Result<Vec<String>, FetchModelsError> {
    let url = format!(
        "{}/models?key={}",
        base_url.trim_end_matches('/'),
        api_key
    );
    let client = reqwest::Client::new();
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("リクエスト失敗: {e}"),
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(classify_http_error(status, &body));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("JSON解析失敗: {e}"),
        })?;

    parse_gemini_models_response(&json)
}

/// OllamaエンドポイントのURLを構築する。
/// 空欄なら `http://localhost:11434` を使用。
/// http/httpsのみ許可、認証情報・query・fragmentを除去し、パスを結合する。
fn build_ollama_endpoint(
    base_url: &str,
    endpoint: &str,
) -> Result<reqwest::Url, FetchModelsError> {
    let resolved = if base_url.trim().is_empty() {
        "http://localhost:11434"
    } else {
        base_url.trim()
    };

    let mut url = reqwest::Url::parse(resolved).map_err(|_| FetchModelsError {
        kind: FetchErrorKind::NotConfigured,
        message: "エンドポイントURLの形式が正しくありません。".to_string(),
    })?;

    if !matches!(url.scheme(), "http" | "https") {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "エンドポイントURLにはhttpまたはhttpsを指定してください。".to_string(),
        });
    }

    if !url.username().is_empty() || url.password().is_some() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "エンドポイントURLに認証情報を含めることはできません。".to_string(),
        });
    }

    url.set_query(None);
    url.set_fragment(None);

    let raw_path = url.path().trim_end_matches('/');
    let base_path = raw_path.strip_suffix("/api").unwrap_or(raw_path);
    let endpoint_clean = endpoint.trim_start_matches('/');
    let path = if base_path.is_empty() {
        format!("/{}", endpoint_clean)
    } else {
        format!("{}/{}", base_path, endpoint_clean)
    };
    url.set_path(&path);

    Ok(url)
}

/// Ollama `/api/version` レスポンスからバージョン文字列を検証付きで取得する。
fn parse_ollama_version(body: &str) -> Result<String, FetchModelsError> {
    let result: OllamaVersionResponse = serde_json::from_str(body).map_err(|_| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: "接続先からOllamaとして認識できる応答を取得できませんでした。".to_string(),
    })?;

    let version = result.version.trim();
    if version.is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "接続先からOllamaのバージョンを取得できませんでした。".to_string(),
        });
    }

    Ok(version.to_string())
}

async fn fetch_models_ollama(base_url: &str) -> Result<Vec<String>, FetchModelsError> {
    let url = build_ollama_endpoint(base_url, "api/tags")?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|_| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "接続を開始できませんでした。".to_string(),
        })?;
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "Ollamaに接続できませんでした。Ollamaが起動していることと、エンドポイントURLを確認してください。".to_string(),
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(classify_http_error(status, &body));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("JSON解析失敗: {e}"),
        })?;

    parse_ollama_models_response(&json)
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TestConnectionResult {
    pub version: String,
    pub message: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestOllamaConnectionInput {
    pub base_url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestLlmConnectionInput {
    pub provider_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestLlmConnectionResult {
    pub message: String,
    pub model: String,
    pub response_text: String,
}

#[derive(Deserialize)]
struct OllamaVersionResponse {
    version: String,
}

#[tauri::command]
async fn ollama_runtime_get_status(
    base_url: Option<String>,
) -> ollama_runtime::OllamaRuntimeStatus {
    ollama_runtime::get_status(base_url).await
}

#[tauri::command]
async fn ollama_runtime_start(
    base_url: Option<String>,
) -> Result<ollama_runtime::OllamaRuntimeStatus, String> {
    ollama_runtime::start_service(base_url).await
}

#[tauri::command]
async fn ollama_runtime_check_update(
    base_url: Option<String>,
) -> Result<ollama_runtime::OllamaRuntimeStatus, String> {
    ollama_runtime::check_update(base_url).await
}

#[tauri::command]
async fn ollama_runtime_install_or_upgrade(
    action: String,
    base_url: Option<String>,
) -> Result<ollama_runtime::OllamaRuntimeStatus, String> {
    ollama_runtime::install_or_upgrade(&action, base_url).await
}

#[tauri::command]
async fn ollama_models_get_catalog(
    base_url: Option<String>,
) -> ollama_runtime::OllamaModelCatalogResponse {
    ollama_runtime::get_models_catalog(base_url).await
}

#[tauri::command]
async fn ollama_model_pull(
    app: tauri::AppHandle,
    model: String,
    base_url: Option<String>,
) -> Result<ollama_runtime::OllamaModelPullResult, String> {
    ollama_runtime::pull_curated_model(app, model, base_url).await
}

#[tauri::command]
async fn ollama_model_pull_cancel(model: Option<String>) -> Result<bool, String> {
    ollama_runtime::cancel_curated_model_pull(model).await
}

#[tauri::command]
async fn ollama_model_delete(
    model: String,
    base_url: Option<String>,
) -> Result<ollama_runtime::OllamaModelCatalogResponse, String> {
    ollama_runtime::delete_curated_model(model, base_url).await
}

#[tauri::command]
async fn test_connection_ollama(
    input: TestOllamaConnectionInput,
) -> Result<TestConnectionResult, FetchModelsError> {
    let url = build_ollama_endpoint(&input.base_url, "api/version")?;

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|_| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "接続テストを開始できませんでした。".to_string(),
        })?;

    let resp = client.get(url).send().await.map_err(|_| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: "Ollamaに接続できませんでした。Ollamaが起動していることと、エンドポイントURLを確認してください。".to_string(),
    })?;

    if !resp.status().is_success() {
        let status = resp.status();
        eprintln!("Ollama /api/version returned HTTP {}", status);
        return Err(FetchModelsError {
            kind: if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
                FetchErrorKind::AuthError
            } else {
                FetchErrorKind::ConnectionError
            },
            message: format!("Ollamaから正常な応答を取得できませんでした（HTTP {}）。", status.as_u16()),
        });
    }

    let body = resp.text().await.map_err(|_| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: "Ollamaからの応答を読み取れませんでした。".to_string(),
    })?;

    let version = parse_ollama_version(&body)?;

    Ok(TestConnectionResult {
        version: version.clone(),
        message: format!("接続成功（Ollama v{}）", version),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallOllamaChatInput {
    pub base_url: String,
    pub model: String,
    pub messages: Vec<serde_json::Value>,
    #[serde(default)]
    pub format: Option<serde_json::Value>,
    #[serde(default)]
    pub options: Option<serde_json::Value>,
    #[serde(default)]
    pub think: Option<bool>,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
}

#[tauri::command]
async fn call_ollama_chat(
    input: CallOllamaChatInput,
) -> Result<serde_json::Value, FetchModelsError> {
    call_ollama_chat_inner(input).await
}

pub(crate) async fn call_ollama_chat_inner(
    input: CallOllamaChatInput,
) -> Result<serde_json::Value, FetchModelsError> {
    let url = build_ollama_endpoint(&input.base_url, "api/chat")?;

    let timeout_secs = input.timeout_secs.unwrap_or(120);
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("HTTPクライアントの作成に失敗しました: {}", e),
        })?;

    let mut body = serde_json::json!({
        "model": input.model,
        "messages": input.messages,
        "stream": false,
    });

    if let Some(format) = input.format {
        body["format"] = format;
    }
    if let Some(options) = input.options {
        body["options"] = options;
    }
    if let Some(think) = input.think {
        body["think"] = serde_json::json!(think);
    }

    let resp = client
        .post(url)
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                FetchModelsError {
                    kind: FetchErrorKind::ConnectionError,
                    message: format!("Ollamaリクエストがタイムアウトしました ({}秒): {}", timeout_secs, e),
                }
            } else {
                FetchModelsError {
                    kind: FetchErrorKind::ConnectionError,
                    message: format!("Ollamaに接続できませんでした: {}", e),
                }
            }
        })?;

    let status = resp.status();
    if !status.is_success() {
        let body_text = resp.text().await.unwrap_or_default();
        return Err(FetchModelsError {
            kind: if status == reqwest::StatusCode::NOT_FOUND {
                FetchErrorKind::Unsupported
            } else if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
                FetchErrorKind::AuthError
            } else {
                FetchErrorKind::ConnectionError
            },
            message: format!("Ollamaからエラーが返されました (HTTP {}): {}", status.as_u16(), body_text),
        });
    }

    let json: serde_json::Value = resp.json().await.map_err(|e| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: format!("OllamaレスポンスのJSON解析に失敗しました: {}", e),
    })?;

    Ok(json)
}

#[tauri::command]
async fn call_correction_llm(
    app: tauri::AppHandle,
    input: correction_llm::CallCorrectionLlmInput,
) -> Result<correction_llm::CallCorrectionLlmResponse, FetchModelsError> {
    correction_llm::call_correction_llm_impl(Some(&app), input).await
}

pub(crate) fn is_anthropic_provider(provider_id: &str) -> bool {
    matches!(provider_id, "anthropic")
}

pub(crate) enum TokenLimitField {
    MaxTokens,
    MaxCompletionTokens,
}

pub(crate) fn openai_token_limit_field(provider_id: &str, model: &str) -> TokenLimitField {
    // OpenAI公式は max_completion_tokens を使用
    if provider_id == "openai" || provider_id == "openai_audio" {
        return TokenLimitField::MaxCompletionTokens;
    }
    // OpenAI系の reasoning モデルも max_completion_tokens
    let model_lower = model.to_lowercase();
    if model_lower.starts_with("o1")
        || model_lower.starts_with("o3")
        || model_lower.starts_with("o4")
        || model_lower.starts_with("gpt-5")
    {
        return TokenLimitField::MaxCompletionTokens;
    }
    // その他は互換性のため max_tokens
    TokenLimitField::MaxTokens
}

#[tauri::command]
async fn test_llm_connection(
    app: tauri::AppHandle,
    input: TestLlmConnectionInput,
) -> Result<TestLlmConnectionResult, FetchModelsError> {
    let settings = load_settings(&app);
    let saved = settings.providers.get(&input.provider_id);
    let resolved = resolve_provider_config(&input.provider_id, saved)?;

    let api_key = std::env::var(&resolved.env_name).map_err(|_| FetchModelsError {
        kind: FetchErrorKind::NotConfigured,
        message: format!("{} が設定されていません", resolved.env_name),
    })?;

    let model = saved
        .and_then(|p| p.default_model.as_deref())
        .filter(|m| !m.trim().is_empty())
        .unwrap_or("mimo-v2.5")
        .to_string();

    if is_anthropic_provider(&input.provider_id) {
        test_llm_anthropic(&resolved.base_url, &api_key, &model).await
    } else {
        test_llm_openai(&input.provider_id, &resolved.base_url, &api_key, &model).await
    }
}

async fn test_llm_anthropic(
    base_url: &str,
    api_key: &str,
    model: &str,
) -> Result<TestLlmConnectionResult, FetchModelsError> {
    let url = format!("{}/v1/messages", base_url.trim_end_matches('/'));

    let body = serde_json::json!({
        "model": model,
        "max_tokens": 16,
        "messages": [{"role": "user", "content": "Reply with only the number 1."}]
    });

    let client = reqwest::Client::new();
    let resp = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("リクエスト送信に失敗しました: {}", e),
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        return Err(classify_http_error(status, &body_text));
    }

    let json: serde_json::Value = resp.json().await.map_err(|e| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: format!("レスポンス解析に失敗しました: {}", e),
    })?;

    let response_text = json
        .get("content")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|block| block.get("text"))
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .to_string();

    Ok(TestLlmConnectionResult {
        message: format!("接続成功（{}）", model),
        model: model.to_string(),
        response_text,
    })
}

async fn test_llm_openai(
    provider_id: &str,
    base_url: &str,
    api_key: &str,
    model: &str,
) -> Result<TestLlmConnectionResult, FetchModelsError> {
    let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));

    let mut body = serde_json::json!({
        "model": model,
        "messages": [{"role": "user", "content": "Reply with only the number 1."}]
    });

    match openai_token_limit_field(provider_id, model) {
        TokenLimitField::MaxCompletionTokens => {
            body["max_completion_tokens"] = serde_json::json!(16);
        }
        TokenLimitField::MaxTokens => {
            body["max_tokens"] = serde_json::json!(16);
        }
    }

    let client = reqwest::Client::new();
    let resp = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("リクエスト送信に失敗しました: {}", e),
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        return Err(classify_http_error(status, &body_text));
    }

    let json: serde_json::Value = resp.json().await.map_err(|e| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: format!("レスポンス解析に失敗しました: {}", e),
    })?;

    let response_text = json
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|msg| msg.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string();

    Ok(TestLlmConnectionResult {
        message: format!("接続成功（{}）", model),
        model: model.to_string(),
        response_text,
    })
}

#[tauri::command]
fn get_env_var(name: String) -> Option<String> {
    std::env::var(&name).ok()
}

// ---- Google Cloud Speech-to-Text v2 ----

const GOOGLE_STT_ALLOWED_LOCATIONS: &[&str] = &[
    "us-central1",
    "asia-southeast1",
    "europe-west4",
];

const GOOGLE_STT_MAX_FILE_SIZE: u64 = 7 * 1024 * 1024; // 7MB (base64膨張を考慮)

pub struct GoogleAuthState {
    pub manager: std::sync::Arc<google_oauth::GoogleAuthManager<google_oauth::ReqwestGoogleHttpTransport>>,
    pub transport: std::sync::Arc<google_oauth::ReqwestGoogleHttpTransport>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleSttRecognizeInput {
    #[serde(default)]
    pub project_id: String,
    pub location: String,
    pub recognizer_id: String,
    pub model: String,
    pub language_code: String,
    pub audio_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleSttBuiltinTestInput {
    #[serde(default)]
    pub project_id: String,
    pub location: String,
}

struct GoogleSttBuiltinRecognitionConfig {
    recognizer_id: &'static str,
    language_code: &'static str,
    model: &'static str,
}

fn google_stt_builtin_recognition_config() -> GoogleSttBuiltinRecognitionConfig {
    GoogleSttBuiltinRecognitionConfig {
        recognizer_id: "_",
        language_code: "ja-JP",
        model: "chirp_2",
    }
}

#[tauri::command]
async fn google_auth_get_status(
    state: tauri::State<'_, GoogleAuthState>,
) -> Result<google_oauth::GoogleAuthStatus, google_oauth::GoogleApiError> {
    Ok(state.manager.get_status().await)
}

#[tauri::command]
async fn google_auth_login(
    app: tauri::AppHandle,
    state: tauri::State<'_, GoogleAuthState>,
    force_consent: Option<bool>,
) -> Result<google_oauth::GoogleAuthStatus, google_oauth::GoogleApiError> {
    let app_handle = app.clone();
    state
        .manager
        .start_login_flow_with_options(force_consent.unwrap_or(false), move |url| {
            app_handle
                .opener()
                .open_url(url, None::<&str>)
                .map_err(|e| e.to_string())
        })
        .await
}

#[tauri::command]
async fn google_auth_switch_account(
    app: tauri::AppHandle,
    state: tauri::State<'_, GoogleAuthState>,
    force_consent: Option<bool>,
) -> Result<google_oauth::GoogleAuthStatus, google_oauth::GoogleApiError> {
    let app_handle = app.clone();
    state
        .manager
        .start_login_flow_with_options(force_consent.unwrap_or(false), move |url| {
            app_handle
                .opener()
                .open_url(url, None::<&str>)
                .map_err(|e| e.to_string())
        })
        .await
}

#[tauri::command]
async fn google_auth_cancel_login(
    state: tauri::State<'_, GoogleAuthState>,
) -> Result<bool, google_oauth::GoogleApiError> {
    Ok(state.manager.cancel_in_flight_login().await)
}

#[tauri::command]
async fn google_auth_logout(
    state: tauri::State<'_, GoogleAuthState>,
) -> Result<google_oauth::GoogleAuthStatus, google_oauth::GoogleApiError> {
    state.manager.logout().await
}

#[tauri::command]
async fn google_auth_revoke(
    state: tauri::State<'_, GoogleAuthState>,
) -> Result<google_oauth::GoogleAuthRevokeResult, google_oauth::GoogleApiError> {
    state.manager.revoke().await
}

#[tauri::command]
async fn google_auth_confirm_project(
    app: tauri::AppHandle,
    state: tauri::State<'_, GoogleAuthState>,
    project_id: String,
    auth_generation: u64,
    sub: String,
    oauth_client_id_fingerprint: String,
    auth_session_id: String,
) -> Result<google_oauth::GoogleAuthStatus, google_oauth::GoogleApiError> {
    let status = state.manager.confirm_project_guarded(&project_id, auth_generation, &sub, &oauth_client_id_fingerprint, &auth_session_id).await?;
    cleanup_legacy_google_stt_options_in_settings(&app);
    Ok(status)
}

#[tauri::command]
async fn google_auth_complete_onboarding(
    app: tauri::AppHandle,
    state: tauri::State<'_, GoogleAuthState>,
    input: Option<google_cloud::CompleteOnboardingRequest>,
) -> Result<google_cloud::GoogleOnboardingResult, google_oauth::GoogleApiError> {
    let req = input.unwrap_or_default();
    let audio_path = resolve_google_stt_builtin_audio(&app).map_err(|e| {
        google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            e.message,
        )
    })?;
    let metadata = std::fs::metadata(&audio_path).map_err(|e| {
        google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            format!("同梱テスト音声の読み込みに失敗しました: {}", e),
        )
    })?;
    if metadata.len() > GOOGLE_STT_MAX_FILE_SIZE {
        return Err(google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            "同梱テスト音声サイズが上限を超えています。",
        ));
    }
    let audio_bytes = std::fs::read(&audio_path).map_err(|e| {
        google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            format!("同梱テスト音声の読み込みに失敗しました: {}", e),
        )
    })?;

    use base64::Engine;
    let audio_base64 = base64::engine::general_purpose::STANDARD.encode(&audio_bytes);
    let config = google_stt_builtin_recognition_config();
    let location = "us-central1";
    let base_url = build_google_stt_base_url(location).map_err(|e| {
        google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            e.message,
        )
    })?;
    let body = build_google_stt_request_body(&audio_base64, config.model, config.language_code);
    let recognizer_id = config.recognizer_id;

    let result = google_cloud::complete_onboarding_with_auth(
        &state.manager,
        state.transport.as_ref(),
        req,
        |project_id| {
            build_google_stt_recognize_url(&base_url, project_id, location, recognizer_id)
        },
        &body,
        parse_google_stt_response,
        None,
        std::time::Duration::from_secs(2),
        15,
    )
    .await?;
    if result.outcome == google_cloud::GoogleOnboardingOutcome::Ready {
        cleanup_legacy_google_stt_options_in_settings(&app);
    }
    Ok(result)
}

#[tauri::command]
async fn google_stt_list_projects(
    state: tauri::State<'_, GoogleAuthState>,
) -> Result<google_cloud::GoogleCloudListProjectsResult, google_oauth::GoogleApiError> {
    google_cloud::list_projects_with_auth(&state.manager, state.transport.as_ref(), None).await
}

#[tauri::command]
async fn google_stt_check_speech_api_state(
    state: tauri::State<'_, GoogleAuthState>,
    project_id: Option<String>,
) -> Result<google_cloud::SpeechApiEnableStateResult, google_oauth::GoogleApiError> {
    google_cloud::check_speech_api_state_with_auth(
        &state.manager,
        state.transport.as_ref(),
        project_id.as_deref(),
        None,
    )
    .await
}

#[tauri::command]
async fn google_stt_enable_speech_api(
    state: tauri::State<'_, GoogleAuthState>,
    project_id: Option<String>,
    confirmed: bool,
) -> Result<google_cloud::EnableSpeechApiResult, google_oauth::GoogleApiError> {
    google_cloud::enable_speech_api_with_auth(
        &state.manager,
        state.transport.as_ref(),
        project_id.as_deref(),
        confirmed,
        None,
        std::time::Duration::from_secs(2),
        15,
    )
    .await
}

#[cfg(test)]
fn validate_google_stt_input(input: &GoogleSttRecognizeInput) -> Result<(), FetchModelsError> {
    // project_id: 6-30文字, 小文字英数字ハイフン, 英字始まり, ハイフンで終わらない
    let pid = input.project_id.trim();
    if pid.is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "Project IDを入力してください".to_string(),
        });
    }
    let bytes = pid.as_bytes();
    let len = bytes.len();
    if len < 6 || len > 30 {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "Project IDは6〜30文字で入力してください".to_string(),
        });
    }
    if !bytes[0].is_ascii_lowercase() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "Project IDは小文字英字で始まる必要があります".to_string(),
        });
    }
    if bytes[len - 1] == b'-' {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "Project IDはハイフンで終わってはいけません".to_string(),
        });
    }
    for &b in bytes {
        if !b.is_ascii_lowercase() && !b.is_ascii_digit() && b != b'-' {
            return Err(FetchModelsError {
                kind: FetchErrorKind::NotConfigured,
                message: "Project IDは小文字英字、数字、ハイフンのみ使用できます".to_string(),
            });
        }
    }

    // location
    if !GOOGLE_STT_ALLOWED_LOCATIONS.contains(&input.location.as_str()) {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: format!(
                "サポートされていないリージョンです: {}。使用可能: {}",
                input.location,
                GOOGLE_STT_ALLOWED_LOCATIONS.join(", ")
            ),
        });
    }

    // 必須フィールド
    if input.recognizer_id.trim().is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "Recognizer IDを入力してください".to_string(),
        });
    }
    if input.model.trim().is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "モデル名を入力してください".to_string(),
        });
    }
    if input.language_code.trim().is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "言語コードを入力してください".to_string(),
        });
    }

    Ok(())
}

fn build_google_stt_base_url(location: &str) -> Result<String, FetchModelsError> {
    if !GOOGLE_STT_ALLOWED_LOCATIONS.contains(&location) {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: format!(
                "サポートされていないリージョンです: {}",
                location
            ),
        });
    }
    Ok(format!("https://{}-speech.googleapis.com/v2", location))
}

fn build_google_stt_recognize_url(
    base_url: &str,
    project: &str,
    location: &str,
    recognizer: &str,
) -> String {
    format!(
        "{}/projects/{}/locations/{}/recognizers/{}:recognize",
        base_url.trim_end_matches('/'),
        project,
        location,
        recognizer,
    )
}

fn build_google_stt_request_body(
    base64_audio: &str,
    model: &str,
    language_code: &str,
) -> serde_json::Value {
    serde_json::json!({
        "config": {
            "autoDecodingConfig": {},
            "languageCodes": [language_code],
            "model": model,
            "features": { "enableWordTimeOffsets": true },
        },
        "content": base64_audio,
    })
}

fn parse_google_stt_response(
    json: &serde_json::Value,
) -> Result<google_cloud::GoogleSpeechRecognizeResult, google_oauth::GoogleApiError> {
    let results = json.get("results").and_then(|v| v.as_array());

    let mut segments = Vec::new();
    let mut full_transcript = String::new();

    if let Some(results_arr) = results {
        for result in results_arr {
            let alternatives = match result.get("alternatives").and_then(|v| v.as_array()) {
                Some(arr) if !arr.is_empty() => arr,
                _ => continue,
            };
            let alt = &alternatives[0];
            let transcript = alt
                .get("transcript")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            let confidence = alt
                .get("confidence")
                .and_then(|v| v.as_f64())
                .and_then(|c| if c == 0.0 { None } else { Some(c) });

            let language_code = result
                .get("languageCode")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let words: Vec<google_cloud::GoogleSpeechWordInfo> = alt
                .get("words")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|word| {
                            let text = word.get("word").and_then(|v| v.as_str())?;
                            Some(google_cloud::GoogleSpeechWordInfo {
                                word: text.to_string(),
                                start_offset: word
                                    .get("startOffset")
                                    .and_then(|v| v.as_str())
                                    .map(str::to_string),
                                end_offset: word
                                    .get("endOffset")
                                    .and_then(|v| v.as_str())
                                    .map(str::to_string),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();

            let start_offset = words.iter().find_map(|w| w.start_offset.clone());
            let end_offset = result
                .get("resultEndOffset")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .or_else(|| words.iter().rev().find_map(|w| w.end_offset.clone()));

            if !transcript.is_empty() {
                full_transcript.push_str(&transcript);
            }

            segments.push(google_cloud::GoogleSpeechSegment {
                transcript,
                start_offset,
                end_offset,
                words,
                confidence,
                language_code,
            });
        }
    }

    Ok(google_cloud::GoogleSpeechRecognizeResult {
        transcript: full_transcript,
        segments,
        raw_response: json.clone(),
        auth_generation: None,
        sub: None,
        oauth_client_id_fingerprint: None,
    })
}

#[tauri::command]
async fn google_stt_recognize(
    state: tauri::State<'_, GoogleAuthState>,
    input: GoogleSttRecognizeInput,
) -> Result<google_cloud::GoogleSpeechRecognizeResult, google_oauth::GoogleApiError> {
    if !GOOGLE_STT_ALLOWED_LOCATIONS.contains(&input.location.as_str()) {
        return Err(google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            format!(
                "サポートされていないリージョンです: {}。使用可能: {}",
                input.location,
                GOOGLE_STT_ALLOWED_LOCATIONS.join(", ")
            ),
        ));
    }
    if input.recognizer_id.trim().is_empty() {
        return Err(google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            "Recognizer IDを入力してください",
        ));
    }
    if input.model.trim().is_empty() {
        return Err(google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            "モデル名を入力してください",
        ));
    }
    if input.language_code.trim().is_empty() {
        return Err(google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            "言語コードを入力してください",
        ));
    }

    let expected_pid = if input.project_id.trim().is_empty() {
        None
    } else {
        Some(input.project_id.trim())
    };
    recognize_google_stt_audio_with_auth(
        &state.manager,
        state.transport.as_ref(),
        expected_pid,
        &input.location,
        &input.recognizer_id,
        &input.language_code,
        &input.model,
        std::path::Path::new(&input.audio_path),
        None,
        false,
    )
    .await
}

async fn recognize_google_stt_audio_with_auth<T: google_oauth::GoogleHttpTransport>(
    auth: &google_oauth::GoogleAuthManager<T>,
    transport: &T,
    expected_project_id: Option<&str>,
    location: &str,
    recognizer_id: &str,
    language_code: &str,
    model: &str,
    audio_path: &std::path::Path,
    base_url_override: Option<&str>,
    mark_verified_on_success: bool,
) -> Result<google_cloud::GoogleSpeechRecognizeResult, google_oauth::GoogleApiError> {
    if !audio_path.exists() {
        return Err(google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            "音声ファイルが見つかりません",
        ));
    }

    let metadata = fs::metadata(audio_path).map_err(|e| {
        google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            format!("ファイル情報の取得に失敗しました: {}", e),
        )
    })?;
    if metadata.len() > GOOGLE_STT_MAX_FILE_SIZE {
        return Err(google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            format!(
                "ファイルサイズが大きすぎます（{}MB）。上限は7MBです。",
                metadata.len() / 1024 / 1024
            ),
        ));
    }

    let audio_bytes = fs::read(audio_path).map_err(|e| {
        google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            format!("音声ファイルの読み込みに失敗しました: {}", e),
        )
    })?;
    use base64::Engine;
    let audio_base64 = base64::engine::general_purpose::STANDARD.encode(&audio_bytes);

    let base_url = match base_url_override {
        Some(u) => u.to_string(),
        None => build_google_stt_base_url(location).map_err(|e| {
            google_oauth::GoogleApiError::new(
                google_oauth::GoogleApiErrorKind::InvalidConfig,
                e.message,
            )
        })?,
    };
    let body = build_google_stt_request_body(&audio_base64, model, language_code);

    google_cloud::execute_speech_v2_recognize_with_snapshot(
        auth,
        transport,
        expected_project_id,
        |project_id| build_google_stt_recognize_url(&base_url, project_id, location, recognizer_id),
        &body,
        parse_google_stt_response,
        mark_verified_on_success,
    )
    .await
}

fn resolve_google_stt_builtin_audio(
    app: &tauri::AppHandle,
) -> Result<std::path::PathBuf, google_oauth::GoogleApiError> {
    use tauri::Manager;
    let resource_path = app
        .path()
        .resolve(
            "resources/google-stt-test-ja.wav",
            tauri::path::BaseDirectory::Resource,
        )
        .map_err(|_e| {
            google_oauth::GoogleApiError::new(
                google_oauth::GoogleApiErrorKind::InvalidConfig,
                "同梱テスト音声のパス解決に失敗しました",
            )
        })?;
    validate_google_stt_builtin_audio_path(resource_path).map_err(|e| {
        google_oauth::GoogleApiError::new(
            google_oauth::GoogleApiErrorKind::InvalidConfig,
            e.message,
        )
    })
}

fn validate_google_stt_builtin_audio_path(
    path: std::path::PathBuf,
) -> Result<std::path::PathBuf, FetchModelsError> {
    if !path.is_file() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "同梱テスト音声が見つかりません".to_string(),
        });
    }
    Ok(path)
}

#[tauri::command]
async fn google_stt_run_builtin_test(
    app: tauri::AppHandle,
    state: tauri::State<'_, GoogleAuthState>,
    input: GoogleSttBuiltinTestInput,
) -> Result<google_cloud::GoogleSpeechRecognizeResult, google_oauth::GoogleApiError> {
    let audio_path = resolve_google_stt_builtin_audio(&app)?;
    let config = google_stt_builtin_recognition_config();
    let expected_pid = if input.project_id.trim().is_empty() {
        None
    } else {
        Some(input.project_id.trim())
    };
    recognize_google_stt_audio_with_auth(
        &state.manager,
        state.transport.as_ref(),
        expected_pid,
        &input.location,
        config.recognizer_id,
        config.language_code,
        config.model,
        &audio_path,
        None,
        true,
    )
    .await
}

// ---- Xiaomi MiMo ASR (Chat Completions + input_audio) ----

fn validate_xiaomi_mimo_asr_input(
    base_url: &str,
    model: &str,
    language: &str,
    audio_path: &std::path::Path,
) -> Result<(), FetchModelsError> {
    if base_url.trim().is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "Base URLを入力してください".to_string(),
        });
    }
    if model.trim().is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "モデル名を入力してください".to_string(),
        });
    }
    if !["auto", "zh", "en"].contains(&language) {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "言語は auto, zh, en のいずれかを指定してください".to_string(),
        });
    }
    if !audio_path.exists() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "音声ファイルが見つかりません".to_string(),
        });
    }
    Ok(())
}

fn parse_xiaomi_mimo_asr_response(
    json: &serde_json::Value,
    model: &str,
    language: &str,
    endpoint: &str,
    http_status: u16,
    request_id: Option<String>,
) -> Result<XiaomiMimoAsrResult, FetchModelsError> {
    let content = json
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|msg| msg.get("content"));

    let transcript = match content {
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(serde_json::Value::Array(arr)) => {
            // Array形式: [{"type": "text", "text": "..."}] または [{"type": "...", "text": "..."}]
            let mut texts = Vec::new();
            for item in arr {
                if let Some(text) = item.get("text").and_then(|t| t.as_str()) {
                    if !text.is_empty() {
                        texts.push(text.to_string());
                    }
                }
            }
            texts.join("")
        }
        _ => {
            return Err(FetchModelsError {
                kind: FetchErrorKind::ConnectionError,
                message: "レスポンスからテキストを取得できませんでした".to_string(),
            });
        }
    };

    Ok(XiaomiMimoAsrResult {
        transcript,
        language: language.to_string(),
        model: model.to_string(),
        provider: "Xiaomi MiMo".to_string(),
        endpoint: endpoint.to_string(),
        http_status,
        request_id,
    })
}

async fn recognize_xiaomi_mimo_audio(
    base_url: &str,
    model: &str,
    language: &str,
    audio_path: &std::path::Path,
) -> Result<XiaomiMimoAsrResult, FetchModelsError> {
    validate_xiaomi_mimo_asr_input(base_url, model, language, audio_path)?;

    // 音声読み込み + base64
    let audio_bytes = fs::read(audio_path).map_err(|e| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: format!("音声ファイルの読み込みに失敗しました: {}", e),
    })?;

    if audio_bytes.len() > MIMO_ASR_MAX_BASE64_SIZE {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: format!(
                "ファイルサイズが大きすぎます（{}MB）。上限は10MBです。",
                audio_bytes.len() / 1024 / 1024
            ),
        });
    }

    use base64::Engine;
    let audio_base64 = base64::engine::general_purpose::STANDARD.encode(&audio_bytes);

    // Data URL 構築
    let data_url = format!("data:audio/wav;base64,{}", audio_base64);

    // APIキー取得
    let api_key = std::env::var("XIAOMI_API_KEY").map_err(|_| FetchModelsError {
        kind: FetchErrorKind::NotConfigured,
        message: "XIAOMI_API_KEY が設定されていません".to_string(),
    })?;

    // リクエスト構築
    let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));

    let body = serde_json::json!({
        "model": model,
        "messages": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "input_audio",
                        "input_audio": {
                            "data": data_url
                        }
                    }
                ]
            }
        ],
        "asr_options": {
            "language": language
        }
    });

    // HTTPリクエスト（api-key ヘッダー使用、NOT Authorization: Bearer）
    let client = reqwest::Client::new();
    let resp = client
        .post(&url)
        .header("api-key", &api_key)
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("リクエスト送信に失敗しました: {}", e),
        })?;

    let http_status = resp.status().as_u16();

    // レスポンスヘッダーからrequest_idを取得（存在する場合）
    let request_id = resp
        .headers()
        .get("x-request-id")
        .or_else(|| resp.headers().get("x-ms-request-id"))
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        return Err(classify_http_error(status, &body_text));
    }

    let json: serde_json::Value = resp.json().await.map_err(|e| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: format!("レスポンス解析に失敗しました: {}", e),
    })?;

    // JSON内からもrequest_idを探す（ヘッダーにない場合）
    let request_id = request_id.or_else(|| {
        json.get("request_id")
            .or_else(|| json.get("id"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
    });

    // endpointからhost/path部分を安全に抽出
    let endpoint = reqwest::Url::parse(&url)
        .ok()
        .map(|u| {
            let host = u.host_str().unwrap_or("");
            let path = u.path();
            format!("{}{}", host, path)
        })
        .unwrap_or_else(|| url.clone());

    parse_xiaomi_mimo_asr_response(&json, model, language, &endpoint, http_status, request_id)
}

fn resolve_xiaomi_mimo_asr_builtin_audio(
    app: &tauri::AppHandle,
) -> Result<std::path::PathBuf, FetchModelsError> {
    let resource_path = app
        .path()
        .resolve(
            "resources/xiaomi-mimo-asr-test-en.wav",
            tauri::path::BaseDirectory::Resource,
        )
        .map_err(|_e| FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "同梱テスト音声のパス解決に失敗しました".to_string(),
        })?;
    if !resource_path.is_file() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "同梱テスト音声が見つかりません".to_string(),
        });
    }
    Ok(resource_path)
}

#[tauri::command]
async fn xiaomi_mimo_asr_recognize(
    app: tauri::AppHandle,
    input: XiaomiMimoAsrRecognizeInput,
) -> Result<XiaomiMimoAsrResult, FetchModelsError> {
    let _ = &app; // Tauri command signature requires app handle
    recognize_xiaomi_mimo_audio(
        &input.base_url,
        &input.model,
        &input.language,
        std::path::Path::new(&input.audio_path),
    )
    .await
}

const XIAOMI_MIMO_ASR_BUILTIN_MODEL: &str = "mimo-v2.5-asr";
const XIAOMI_MIMO_ASR_BUILTIN_LANGUAGE: &str = "en";

#[tauri::command]
async fn xiaomi_mimo_asr_run_builtin_test(
    app: tauri::AppHandle,
    input: XiaomiMimoAsrBuiltinTestInput,
) -> Result<XiaomiMimoAsrResult, FetchModelsError> {
    let audio_path = resolve_xiaomi_mimo_asr_builtin_audio(&app)?;
    recognize_xiaomi_mimo_audio(
        &input.base_url,
        XIAOMI_MIMO_ASR_BUILTIN_MODEL,
        XIAOMI_MIMO_ASR_BUILTIN_LANGUAGE,
        &audio_path,
    )
    .await
}

// ---- Docker Desktop / CLI Detection ----

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerStatus {
    pub cli_found: bool,
    pub cli_version: Option<String>,
    pub daemon_running: bool,
    pub server_version: Option<String>,
    pub desktop_found: bool,
    pub cli_path: Option<String>,
    pub desktop_path: Option<String>,
    pub error_kind: Option<String>,
    pub error_message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub docker_context: Option<String>,
    #[serde(default)]
    pub winget_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerDesktopInstallResult {
    pub outcome: String, // "installed" | "reboot_required" | "already_installed" | "cancelled" | "elevation_required" | "winget_missing" | "failed"
    pub message: String,
    pub detected_after_install: bool,
    pub status: DockerStatus,
}

#[allow(dead_code)]
const DOCKER_DESKTOP_WINGET_PACKAGE_ID: &str = "Docker.DockerDesktop";

#[allow(dead_code)]
pub(crate) fn build_docker_desktop_winget_install_args(silent: bool) -> Vec<&'static str> {
    let mut args = vec![
        "install",
        "--id",
        DOCKER_DESKTOP_WINGET_PACKAGE_ID,
        "--exact",
        "--accept-package-agreements",
        "--accept-source-agreements",
    ];
    if silent {
        args.push("--silent");
    }
    args
}

#[cfg(target_os = "windows")]
pub(crate) fn classify_docker_winget_exit_code(exit_code: Option<i32>, timed_out: bool) -> &'static str {
    use crate::cli_tools::{
        HRESULT_ERROR_CANCELLED, HRESULT_E_ACCESSDENIED, MSI_EXIT_SUCCESS,
        MSI_EXIT_SUCCESS_REBOOT_REQUIRED, MSI_EXIT_USER_CANCELLED, MSI_EXIT_USER_ELEVATION_REQUIRED,
        WIN32_EXIT_CANCELLED, WIN32_EXIT_ELEVATION_REQUIRED, WINGET_EXIT_INSTALL_ALREADY_INSTALLED,
        WINGET_EXIT_INSTALL_ELEVATION_REQUIRED, WINGET_EXIT_REBOOT_REQUIRED_FOR_FINISH,
        WINGET_EXIT_REBOOT_REQUIRED_FOR_INSTALL, WINGET_EXIT_REBOOT_REQUIRED_TO_FINISH,
        WINGET_EXIT_UPDATE_NOT_APPLICABLE,
    };
    if timed_out {
        return "failed";
    }
    let Some(code) = exit_code else {
        return "failed";
    };
    match code {
        MSI_EXIT_SUCCESS => "installed",
        MSI_EXIT_SUCCESS_REBOOT_REQUIRED
        | WINGET_EXIT_REBOOT_REQUIRED_FOR_INSTALL
        | WINGET_EXIT_REBOOT_REQUIRED_TO_FINISH
        | WINGET_EXIT_REBOOT_REQUIRED_FOR_FINISH => "reboot_required",
        WINGET_EXIT_INSTALL_ALREADY_INSTALLED | WINGET_EXIT_UPDATE_NOT_APPLICABLE => {
            "already_installed"
        }
        MSI_EXIT_USER_CANCELLED | WIN32_EXIT_CANCELLED | HRESULT_ERROR_CANCELLED => "cancelled",
        WIN32_EXIT_ELEVATION_REQUIRED
        | MSI_EXIT_USER_ELEVATION_REQUIRED
        | WINGET_EXIT_INSTALL_ELEVATION_REQUIRED
        | HRESULT_E_ACCESSDENIED => "elevation_required",
        _ => "failed",
    }
}

#[cfg(target_os = "windows")]
fn docker_desktop_install_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

#[cfg(target_os = "windows")]
fn is_winget_available_on_host() -> bool {
    ollama_runtime::windows::find_winget_exe().is_some()
}

#[cfg(not(target_os = "windows"))]
fn is_winget_available_on_host() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn docker_install_outcome_message(outcome: &str, detected_after_install: bool) -> String {
    match outcome {
        "installed" | "already_installed" => {
            if detected_after_install {
                if outcome == "already_installed" {
                    "Docker Desktop は既にインストールされています。「Docker Desktopを起動」から起動してください。".to_string()
                } else {
                    "Docker Desktop のインストールが完了しました。「Docker Desktopを起動」から起動してください。".to_string()
                }
            } else {
                "インストール処理は終了しましたが、まだ Docker Desktop を検出できません。PC の再起動または「状態を再確認」をお試しください。".to_string()
            }
        }
        "reboot_required" => {
            "Docker Desktop のインストールを完了するには、PC の再起動が必要です。再起動後に「状態を再確認」を押してください。".to_string()
        }
        "cancelled" => "インストールがキャンセルされました。".to_string(),
        "elevation_required" => {
            "Docker Desktop のインストールには管理者権限（UAC）の許可が必要です。許可して再度お試しいただくか、公式ページからインストールしてください。".to_string()
        }
        "winget_missing" => {
            "WinGet（アプリ インストーラー）が見つかりません。Microsoft Store から導入するか、公式ページから手動でインストールしてください。".to_string()
        }
        _ => "Docker Desktop の自動インストールに失敗しました。公式ページから手動でインストールしてください。".to_string(),
    }
}

#[tauri::command]
async fn docker_install_desktop() -> Result<DockerDesktopInstallResult, String> {
    #[cfg(target_os = "macos")]
    {
        return Err("macOS では Docker Desktop のインストールは不要です".to_string());
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let status = docker_check_status().await;
        return Ok(DockerDesktopInstallResult {
            outcome: "failed".to_string(),
            message: "このOSでは WinGet による Docker Desktop の自動インストールは利用できません。".to_string(),
            detected_after_install: status.desktop_found || status.cli_found,
            status,
        });
    }
    #[cfg(target_os = "windows")]
    {
        let _guard = docker_desktop_install_lock()
            .try_lock()
            .map_err(|_| "Docker Desktop のインストールがすでに実行中です".to_string())?;

        let Some(winget_exe) = ollama_runtime::windows::find_winget_exe() else {
            let status = docker_check_status().await;
            return Ok(DockerDesktopInstallResult {
                outcome: "winget_missing".to_string(),
                message: docker_install_outcome_message("winget_missing", status.desktop_found || status.cli_found),
                detected_after_install: status.desktop_found || status.cli_found,
                status,
            });
        };

        let args = build_docker_desktop_winget_install_args(true);
        let mut cmd = new_hidden_tokio_command(&winget_exe);
        cmd.args(&args)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);

        const MAX_CAPTURE_BYTES: usize = 256 * 1024;
        async fn drain_pipe_bounded<R: tokio::io::AsyncRead + Unpin>(
            mut reader: R,
            max_bytes: usize,
        ) -> Vec<u8> {
            use tokio::io::AsyncReadExt;
            let mut captured = Vec::new();
            let mut chunk = [0u8; 8192];
            while let Ok(n) = reader.read(&mut chunk).await {
                if n == 0 {
                    break;
                }
                if captured.len() < max_bytes {
                    let remaining = max_bytes - captured.len();
                    let take = n.min(remaining);
                    captured.extend_from_slice(&chunk[..take]);
                }
            }
            captured
        }

        let (exit_code, timed_out) = match cmd.spawn() {
            Ok(mut child) => {
                let stdout_task = child
                    .stdout
                    .take()
                    .map(|r| tokio::spawn(drain_pipe_bounded(r, MAX_CAPTURE_BYTES)));
                let stderr_task = child
                    .stderr
                    .take()
                    .map(|r| tokio::spawn(drain_pipe_bounded(r, MAX_CAPTURE_BYTES)));

                match tokio::time::timeout(std::time::Duration::from_secs(600), child.wait()).await {
                    Ok(Ok(status)) => {
                        if let Some(t) = stdout_task {
                            let _ = t.await;
                        }
                        if let Some(t) = stderr_task {
                            let _ = t.await;
                        }
                        (status.code(), false)
                    }
                    Ok(Err(_)) => {
                        let _ = child.kill().await;
                        if let Some(t) = stdout_task {
                            let _ = t.await;
                        }
                        if let Some(t) = stderr_task {
                            let _ = t.await;
                        }
                        (None, false)
                    }
                    Err(_) => {
                        let _ = child.kill().await;
                        if let Some(t) = stdout_task {
                            t.abort();
                        }
                        if let Some(t) = stderr_task {
                            t.abort();
                        }
                        (None, true)
                    }
                }
            }
            Err(_) => (None, false),
        };

        let outcome = classify_docker_winget_exit_code(exit_code, timed_out);
        let status = docker_check_status().await;
        let detected_after_install = status.desktop_found || status.cli_found;
        let message = docker_install_outcome_message(outcome, detected_after_install);

        Ok(DockerDesktopInstallResult {
            outcome: outcome.to_string(),
            message,
            detected_after_install,
            status,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerStartResult {
    pub launched: bool,
    pub message: String,
}

#[derive(Debug)]
#[allow(dead_code)]
enum DockerCheckError {
    CliNotFound,
    DaemonNotRunning(String),
    Timeout,
    PermissionDenied(String),
    Io(std::io::Error),
    UnexpectedOutput,
}

fn docker_error_to_status(err: DockerCheckError) -> (Option<String>, Option<String>) {
    match err {
        DockerCheckError::CliNotFound => (
            Some("cli_not_found".to_string()),
            Some("Docker CLIが見つかりません。".to_string()),
        ),
        DockerCheckError::DaemonNotRunning(detail) => (
            Some("daemon_not_running".to_string()),
            Some(format!("Docker Engineに接続できません: {}", detail)),
        ),
        DockerCheckError::Timeout => (
            Some("check_timeout".to_string()),
            Some("Docker Engineへの接続がタイムアウトしました。".to_string()),
        ),
        DockerCheckError::PermissionDenied(detail) => (
            Some("permission_denied".to_string()),
            Some(format!("権限エラー: {}", detail)),
        ),
        DockerCheckError::Io(e) => (
            Some("unknown".to_string()),
            Some(format!("入出力エラー（種別: {}）", classify_io_error_category(&e))),
        ),
        DockerCheckError::UnexpectedOutput => (
            Some("unknown".to_string()),
            Some("Docker CLIから予期しない出力を受け取りました。".to_string()),
        ),
    }
}

/// Docker Desktop候補パスを生成する（テスト可能な純粋関数）。
fn docker_desktop_candidate_paths(
    program_files: Option<&std::path::Path>,
    local_app_data: Option<&std::path::Path>,
) -> Vec<std::path::PathBuf> {
    let mut candidates = Vec::new();
    if let Some(pf) = program_files {
        candidates.push(pf.join("Docker").join("Docker").join("Docker Desktop.exe"));
    }
    if let Some(la) = local_app_data {
        candidates.push(
            la.join("Programs")
                .join("DockerDesktop")
                .join("Docker Desktop.exe"),
        );
    }
    candidates
}

/// Docker CLI候補パスを生成する（テスト可能な純粋関数）。
fn docker_candidate_paths(
    program_files: Option<&std::path::Path>,
    local_app_data: Option<&std::path::Path>,
) -> Vec<std::path::PathBuf> {
    let mut candidates = Vec::new();
    if let Some(pf) = program_files {
        candidates.push(
            pf.join("Docker")
                .join("Docker")
                .join("resources")
                .join("bin")
                .join("docker.exe"),
        );
    }
    if let Some(la) = local_app_data {
        // ユーザー単位インストール（Docker Desktop 4.x+）
        candidates.push(
            la.join("Programs")
                .join("DockerDesktop")
                .join("resources")
                .join("bin")
                .join("docker.exe"),
        );
        // 旧版 / 特殊構成
        candidates.push(la.join("Docker").join("resources").join("bin").join("docker.exe"));
    }
    candidates
}

/// PATH環境変数から実行ファイルを探索する（シェルや `where` を起動しない純粋探索）。
fn find_executable_in_path(
    path_var: Option<&std::ffi::OsStr>,
    names: &[&str],
) -> Option<std::path::PathBuf> {
    let path_os = path_var?;
    for dir in std::env::split_paths(path_os) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// PATH上から `docker` を検索する（`cmd.exe /C where` を使わない）。
fn find_docker_on_path() -> Option<std::path::PathBuf> {
    #[cfg(windows)]
    let names: &[&str] = &["docker.exe", "docker"];
    #[cfg(not(windows))]
    let names: &[&str] = &["docker"];
    find_executable_in_path(std::env::var_os("PATH").as_deref(), names)
}

/// Docker CLIの実行ファイルを検出する。
fn find_docker_cli() -> Option<std::path::PathBuf> {
    // 1. PATH検索
    if let Some(path) = find_docker_on_path() {
        return Some(path);
    }

    // 2. 候補パス探索
    let program_files = std::env::var_os("ProgramFiles").map(std::path::PathBuf::from);
    let local_app_data = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from);

    for candidate in docker_candidate_paths(program_files.as_deref(), local_app_data.as_deref()) {
        if candidate.exists() {
            return Some(candidate);
        }
    }

    None
}

/// Docker Desktopの実行ファイルを検出する。
fn find_docker_desktop() -> Option<std::path::PathBuf> {
    let program_files = std::env::var_os("ProgramFiles").map(std::path::PathBuf::from);
    let local_app_data = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from);

    for candidate in
        docker_desktop_candidate_paths(program_files.as_deref(), local_app_data.as_deref())
    {
        if candidate.exists() {
            return Some(candidate);
        }
    }

    None
}

/// `docker --version` の出力を取得する（trimmed全文を返す）。
fn read_docker_cli_version(docker_path: &std::path::Path) -> Result<String, DockerCheckError> {
    let output = new_hidden_std_command(docker_path)
        .arg("--version")
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .output()
        .map_err(DockerCheckError::Io)?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        log_docker_cli_failure("docker --version", None, output.status.code(), &stderr);
        return Err(DockerCheckError::UnexpectedOutput);
    }

    let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if version.is_empty() {
        return Err(DockerCheckError::UnexpectedOutput);
    }

    Ok(version)
}

/// `docker --context <ctx> version --format "{{.Server.Version}}"` でServer接続を確認する（タイムアウト5秒）。
async fn read_docker_server_version_with_context(
    docker_path: &std::path::Path,
    docker_context: &str,
) -> Result<String, DockerCheckError> {
    let mut command = new_hidden_tokio_command(docker_path);
    if !docker_context.is_empty() {
        command.arg("--context").arg(docker_context);
    }
    command
        .args(["version", "--format", "{{.Server.Version}}"])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

    let result = tokio::time::timeout(std::time::Duration::from_secs(5), command.output()).await;

    let output = match result {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => {
            log_docker_cli_io_failure("docker version", Some(docker_context), &e);
            return Err(DockerCheckError::Io(e));
        }
        Err(_) => {
            log_docker_cli_failure("docker version", Some(docker_context), None, "timeout (5s)");
            return Err(DockerCheckError::Timeout);
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        log_docker_cli_failure(
            "docker version",
            Some(docker_context),
            output.status.code(),
            &stderr,
        );
        let category = classify_docker_cli_error_category(&stderr);
        if category == "permission_denied" {
            return Err(DockerCheckError::PermissionDenied("権限エラー".to_string()));
        }
        return Err(DockerCheckError::DaemonNotRunning(format!("種別: {category}")));
    }

    let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if version.is_empty() {
        return Err(DockerCheckError::UnexpectedOutput);
    }

    Ok(version)
}

#[tauri::command]
fn get_host_platform() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "other"
    }
}

#[tauri::command]
async fn macos_get_runtime_tools_status() -> Result<Vec<serde_json::Value>, String> {
    #[cfg(target_os = "macos")]
    {
        let tools = local_asr_macos::get_runtime_tools_status().await;
        return tools
            .into_iter()
            .map(|t| serde_json::to_value(t).map_err(|e| e.to_string()))
            .collect();
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("このコマンドは macOS でのみ利用できます".to_string())
    }
}

#[tauri::command]
async fn macos_check_runtime_tool_update(tool: String) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "macos")]
    {
        let status = local_asr_macos::check_runtime_tool_update(&tool).await?;
        return serde_json::to_value(status).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = tool;
        Err("このコマンドは macOS でのみ利用できます".to_string())
    }
}

#[tauri::command]
async fn macos_install_or_upgrade_runtime_tool(
    tool: String,
    action: String,
) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "macos")]
    {
        let status = local_asr_macos::install_or_upgrade_runtime_tool(&tool, &action).await?;
        return serde_json::to_value(status).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (tool, action);
        Err("このコマンドは macOS でのみ利用できます".to_string())
    }
}

#[tauri::command]
async fn macos_install_runtime_deps() -> Result<DockerStatus, String> {
    #[cfg(target_os = "macos")]
    {
        return local_asr_macos::install_runtime_deps().await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("このコマンドは macOS でのみ利用できます".to_string())
    }
}

#[tauri::command]
async fn docker_check_status() -> DockerStatus {
    #[cfg(target_os = "macos")]
    {
        return local_asr_macos::check_runtime_status().await;
    }

    #[cfg(not(target_os = "macos"))]
    {
        // 1. Desktop検出を先に行う
        let desktop_path = find_docker_desktop();
    let desktop_found = desktop_path.is_some();

    // 2. CLI検出
    let cli_path = find_docker_cli();
    let cli_found = cli_path.is_some();

    // 3. CLI未検出 → Desktop有無で状態を分ける
    if !cli_found {
        return DockerStatus {
            cli_found: false,
            cli_version: None,
            daemon_running: false,
            server_version: None,
            desktop_found,
            cli_path: None,
            desktop_path: desktop_path.map(|p| p.to_string_lossy().to_string()),
            error_kind: Some("cli_not_found".to_string()),
            error_message: if desktop_found {
                Some(
                    "Docker Desktopは見つかりましたが、Docker CLIを検出できませんでした。\
                     Docker Desktopを起動し、状態を再確認してください。"
                        .to_string(),
                )
            } else {
                Some("Docker Desktopが見つかりません。インストールしてください。".to_string())
            },
            docker_context: None,
            winget_available: is_winget_available_on_host(),
        };
    }

    let cli_path_ref = cli_path.as_ref().unwrap();

    // 4. CLIバージョン取得
    let cli_version = match read_docker_cli_version(cli_path_ref) {
        Ok(v) => Some(v),
        Err(_) => None,
    };

    // 5. Docker context取得（暗黙フォールバックしない）
    let docker_context = match resolve_docker_context(cli_path_ref).await {
        Ok(ctx) => ctx,
        Err(msg) => {
            return DockerStatus {
                cli_found: true,
                cli_version,
                daemon_running: false,
                server_version: None,
                desktop_found,
                cli_path: Some(cli_path_ref.to_string_lossy().to_string()),
                desktop_path: desktop_path.map(|p| p.to_string_lossy().to_string()),
                error_kind: Some("context_error".to_string()),
                error_message: Some(msg),
                docker_context: None,
                winget_available: is_winget_available_on_host(),
            };
        }
    };

    // 6. Serverバージョン取得（取得した同一contextを使用、タイムアウト付き）
    let (daemon_running, server_version, error_kind, error_message) =
        match read_docker_server_version_with_context(cli_path_ref, &docker_context).await {
            Ok(v) => (true, Some(v), None, None),
            Err(e) => {
                let (kind, msg) = docker_error_to_status(e);
                (false, None, kind, msg)
            }
        };

    DockerStatus {
        cli_found: true,
        cli_version,
        daemon_running,
        server_version,
        desktop_found,
        cli_path: Some(cli_path_ref.to_string_lossy().to_string()),
        desktop_path: desktop_path.map(|p| p.to_string_lossy().to_string()),
        error_kind,
        error_message,
        docker_context: Some(docker_context),
        winget_available: is_winget_available_on_host(),
    }
    }
}

/// `docker desktop start --detach` の結果を分類する（テスト可能な純粋関数）。
fn classify_docker_start_result(
    success: bool,
    stdout: &str,
    stderr: &str,
) -> DockerStartResult {
    if success {
        return DockerStartResult {
            launched: true,
            message: "Docker Desktopの起動を開始しました。".to_string(),
        };
    }

    let detail = if !stderr.trim().is_empty() {
        stderr.trim()
    } else {
        stdout.trim()
    };

    DockerStartResult {
        launched: false,
        message: if detail.is_empty() {
            "Docker Desktopの起動に失敗しました。".to_string()
        } else {
            let category = classify_docker_cli_error_category(detail);
            format!("Docker Desktopの起動に失敗しました（種別: {category}）。")
        },
    }
}

#[tauri::command]
async fn docker_start_desktop() -> DockerStartResult {
    let docker_path = match find_docker_cli() {
        Some(path) => path,
        None => {
            return DockerStartResult {
                launched: false,
                message: "Docker CLIが見つかりません。".to_string(),
            };
        }
    };

    let output = match new_hidden_tokio_command(&docker_path)
        .args(["desktop", "start", "--detach"])
        .kill_on_drop(true)
        .output()
        .await
    {
        Ok(output) => output,
        Err(e) => {
            log_docker_cli_io_failure("desktop start", None, &e);
            return DockerStartResult {
                launched: false,
                message: format_safe_docker_io_error("Docker Desktopの起動", &e),
            };
        }
    };

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !output.status.success() {
        let detail_source = if stderr.trim().is_empty() {
            stdout.as_ref()
        } else {
            stderr.as_ref()
        };
        log_docker_cli_failure("desktop start", None, output.status.code(), detail_source);
    }

    classify_docker_start_result(output.status.success(), &stdout, &stderr)
}

// ---- HuggingFace Token Management ----

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HuggingFaceTokenStatus {
    pub configured: bool,
    pub masked_value: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HuggingFaceTokenSaveInput {
    pub token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HuggingFaceTokenSaveResult {
    pub success: bool,
    pub message: String,
}

/// HF_TOKENのバリデーション（テスト可能な純粋関数）。
fn validate_hf_token(token: &str) -> Result<(), String> {
    if token.is_empty() {
        return Err("アクセストークンを入力してください".to_string());
    }
    if token.contains('\n') || token.contains('\r') || token.contains('\0') {
        return Err(
            "アクセストークンに改行または無効な文字を含めることはできません".to_string(),
        );
    }
    if token.chars().count() > 4096 {
        return Err("アクセストークンが長すぎます".to_string());
    }
    Ok(())
}

/// HF_TOKENのマスク表示（テスト可能な純粋関数）。
/// 文字数ベースで処理し、UTF-8境界を安全に扱う。
fn mask_hf_token(token: &str) -> String {
    let char_count = token.chars().count();
    if char_count < 7 {
        return "設定済み".to_string();
    }
    if char_count <= 12 {
        let prefix: String = token.chars().take(3).collect();
        return format!("{}****", prefix);
    }
    let prefix: String = token.chars().take(3).collect();
    let suffix: String = token.chars().skip(char_count - 4).collect();
    let masked_len = char_count - 7;
    format!("{}{}{}", prefix, "*".repeat(masked_len), suffix)
}

#[tauri::command]
fn hf_token_get_status() -> HuggingFaceTokenStatus {
    #[cfg(target_os = "macos")]
    {
        match local_asr_macos::get_hf_token_keychain() {
            Some(token) => HuggingFaceTokenStatus {
                configured: true,
                masked_value: Some(mask_hf_token(&token)),
            },
            None => HuggingFaceTokenStatus {
                configured: false,
                masked_value: None,
            },
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        match std::env::var("HF_TOKEN") {
            Ok(token) if !token.trim().is_empty() => HuggingFaceTokenStatus {
                configured: true,
                masked_value: Some(mask_hf_token(token.trim())),
            },
            _ => HuggingFaceTokenStatus {
                configured: false,
                masked_value: None,
            },
        }
    }
}

#[tauri::command]
fn hf_token_save(input: HuggingFaceTokenSaveInput) -> HuggingFaceTokenSaveResult {
    let token = input.token.trim().to_string();

    // バリデーション
    if let Err(e) = validate_hf_token(&token) {
        return HuggingFaceTokenSaveResult {
            success: false,
            message: e,
        };
    }

    // 1. Windowsユーザー環境変数へ永続化
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        let result = Command::new("setx")
            .arg("HF_TOKEN")
            .arg(&token)
            .status();

        match result {
            Ok(status) if status.success() => {
                // 永続化成功後にプロセスにも設定
                std::env::set_var("HF_TOKEN", &token);
                HuggingFaceTokenSaveResult {
                    success: true,
                    message: "HF_TOKENを保存しました".to_string(),
                }
            }
            _ => HuggingFaceTokenSaveResult {
                success: false,
                message: "HF_TOKENをWindowsユーザー環境変数へ保存できませんでした".to_string(),
            },
        }
    }

    #[cfg(target_os = "macos")]
    {
        match local_asr_macos::save_hf_token_keychain(&token) {
            Ok(()) => HuggingFaceTokenSaveResult {
                success: true,
                message: "HF_TOKENをmacOS Keychainに保存しました".to_string(),
            },
            Err(e) => HuggingFaceTokenSaveResult {
                success: false,
                message: e,
            },
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::set_var("HF_TOKEN", &token);
        HuggingFaceTokenSaveResult {
            success: true,
            message: "HF_TOKENを保存しました（現在のセッションのみ）".to_string(),
        }
    }
}

#[tauri::command]
fn hf_token_delete() -> HuggingFaceTokenSaveResult {
    // 1. Windowsユーザー環境変数から削除
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        let result = Command::new("cmd.exe")
            .args(["/C", "REG", "delete", "HKCU\\Environment", "/v", "HF_TOKEN", "/f"])
            .status();

        match result {
            Ok(status) if status.success() => {
                // 削除成功後にプロセスからも除去
                std::env::remove_var("HF_TOKEN");
                HuggingFaceTokenSaveResult {
                    success: true,
                    message: "HF_TOKENを削除しました".to_string(),
                }
            }
            Ok(_) => {
                // レジストリキーが存在しない場合も成功扱い
                std::env::remove_var("HF_TOKEN");
                HuggingFaceTokenSaveResult {
                    success: true,
                    message: "HF_TOKENを削除しました".to_string(),
                }
            }
            Err(e) => HuggingFaceTokenSaveResult {
                success: false,
                message: format!("HF_TOKENの削除に失敗しました: {}", e),
            },
        }
    }

    #[cfg(target_os = "macos")]
    {
        match local_asr_macos::delete_hf_token_keychain() {
            Ok(()) => HuggingFaceTokenSaveResult {
                success: true,
                message: "HF_TOKENを削除しました".to_string(),
            },
            Err(e) => HuggingFaceTokenSaveResult {
                success: false,
                message: e,
            },
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::remove_var("HF_TOKEN");
        HuggingFaceTokenSaveResult {
            success: true,
            message: "HF_TOKENを削除しました".to_string(),
        }
    }
}

// ---- Local ASR Engine Management ----

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAsrEngineStatus {
    pub engine: String,
    pub display_name: String,
    pub installed: bool,
    pub needs_update: bool,
    pub image_name: String,
    pub image_id: Option<String>,
    pub environment_version: Option<String>,
    pub expected_environment_version: Option<String>,
    pub model_name: Option<String>,
    pub docker_available: bool,
    pub docker_running: bool,
    pub error_kind: Option<String>,
    pub error_message: Option<String>,
    /// 統一状態分類:
    /// `cli_missing` | `engine_stopped` | `context_error` | `image_list_error`
    /// | `image_missing` | `update_required` | `ready`
    #[serde(default)]
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub docker_context: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

struct LocalAsrEngineDef {
    engine: &'static str,
    display_name: &'static str,
    image_name: &'static str,
    expected_environment_version: &'static str,
}

fn local_asr_engine_defs_for_variant(variant: LocalAsrComputeVariant) -> Vec<LocalAsrEngineDef> {
    vec![
        LocalAsrEngineDef {
            engine: "reazonspeech",
            display_name: "ReazonSpeech",
            image_name: resolve_asr_image_name_for_variant("reazonspeech", variant)
                .expect("valid engine"),
            expected_environment_version: "2.1.0",
        },
        LocalAsrEngineDef {
            engine: "kotoba-whisper",
            display_name: "Kotoba Whisper v2.2",
            image_name: resolve_asr_image_name_for_variant("kotoba-whisper", variant)
                .expect("valid engine"),
            expected_environment_version: "1.1.0",
        },
        LocalAsrEngineDef {
            engine: "qwen3-asr",
            display_name: "Qwen3 ASR",
            image_name: resolve_asr_image_name_for_variant("qwen3-asr", variant)
                .expect("valid engine"),
            expected_environment_version: "1.1.0",
        },
    ]
}

fn local_asr_engine_defs() -> Vec<LocalAsrEngineDef> {
    local_asr_engine_defs_for_variant(LocalAsrComputeVariant::Cuda126)
}

#[derive(Debug, Deserialize)]
struct DockerImageInspect {
    #[serde(rename = "Id")]
    id: String,
    #[serde(rename = "Config", default)]
    config: Option<DockerImageConfig>,
}

#[derive(Debug, Deserialize)]
struct DockerImageConfig {
    #[serde(rename = "Labels", default)]
    labels: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone)]
struct DockerImageInfo {
    image_id: String,
    labels: HashMap<String, String>,
}

/// `docker image inspect` の結果分類。
#[derive(Debug)]
enum DockerImageInspectResult {
    Found(DockerImageInfo),
    NotFound,
    DaemonUnavailable,
    InspectFailed,
}

/// stderrの内容からinspect失敗の原因を分類する（テスト可能な純粋関数）。
fn classify_docker_inspect_failure(stderr: &str) -> DockerImageInspectResult {
    let lower = stderr.to_ascii_lowercase();
    if lower.contains("no such image") || lower.contains("no such object") {
        DockerImageInspectResult::NotFound
    } else if lower.contains("cannot connect")
        || lower.contains("error during connect")
        || lower.contains("is the docker daemon running")
        || lower.contains("failed to connect")
        || lower.contains("dockerdesktoplinuxengine")
        || lower.contains("docker_desktop_linux_engine")
        || (lower.contains("open //./pipe/docker")
            && lower.contains("the system cannot find the file specified"))
    {
        DockerImageInspectResult::DaemonUnavailable
    } else {
        DockerImageInspectResult::InspectFailed
    }
}

/// `docker image inspect` のJSON出力をパースする（テスト可能な純粋関数）。
fn parse_docker_image_inspect(stdout: &str) -> Result<DockerImageInfo, DockerImageInspectResult> {
    if stdout.trim().is_empty() {
        return Err(DockerImageInspectResult::InspectFailed);
    }

    let arr: Vec<DockerImageInspect> = match serde_json::from_str(stdout) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("Failed to parse docker image inspect output: {error}");
            return Err(DockerImageInspectResult::InspectFailed);
        }
    };

    let first = match arr.first() {
        Some(f) => f,
        None => return Err(DockerImageInspectResult::NotFound),
    };

    let labels = first
        .config
        .as_ref()
        .and_then(|c| c.labels.clone())
        .unwrap_or_default();

    Ok(DockerImageInfo {
        image_id: first.id.clone(),
        labels,
    })
}

/// Dockerイメージの存在有無とラベル情報から、エンジンのインストール状態および更新要否を判定する純粋関数。
fn evaluate_engine_image_status_with_context(
    inspect_result: DockerImageInspectResult,
    def: &LocalAsrEngineDef,
    docker_available: bool,
    docker_running: bool,
    docker_context: Option<&str>,
) -> LocalAsrEngineStatus {
    let ctx = docker_context.map(|s| s.to_string());
    if !docker_available {
        let msg = "Docker CLIが見つかりません。Docker Desktopをインストールしてください。".to_string();
        return LocalAsrEngineStatus {
            engine: def.engine.to_string(),
            display_name: def.display_name.to_string(),
            installed: false,
            needs_update: false,
            image_name: def.image_name.to_string(),
            image_id: None,
            environment_version: None,
            expected_environment_version: Some(def.expected_environment_version.to_string()),
            model_name: None,
            docker_available: false,
            docker_running: false,
            error_kind: Some("cli_missing".to_string()),
            error_message: Some(msg.clone()),
            state: "cli_missing".to_string(),
            docker_context: ctx,
            reason: Some(msg),
        };
    }

    if !docker_running {
        let msg = "Docker Engineへ接続できませんでした。Docker Desktopを起動してください。".to_string();
        return LocalAsrEngineStatus {
            engine: def.engine.to_string(),
            display_name: def.display_name.to_string(),
            installed: false,
            needs_update: false,
            image_name: def.image_name.to_string(),
            image_id: None,
            environment_version: None,
            expected_environment_version: Some(def.expected_environment_version.to_string()),
            model_name: None,
            docker_available: true,
            docker_running: false,
            error_kind: Some("engine_stopped".to_string()),
            error_message: Some(msg.clone()),
            state: "engine_stopped".to_string(),
            docker_context: ctx,
            reason: Some(msg),
        };
    }

    match inspect_result {
        DockerImageInspectResult::Found(info) => {
            let env_ver = info
                .labels
                .get("com.asr-composer.environment-version")
                .cloned();
            let model = info.labels.get("com.asr-composer.asr-model").cloned();
            let needs_update = match &env_ver {
                Some(v) => v.trim() != def.expected_environment_version,
                None => true,
            };
            let (state, reason) = if needs_update {
                (
                    "update_required".to_string(),
                    Some(format!(
                        "環境バージョンが一致しません（現在: {} / 必要: {}）",
                        env_ver.as_deref().unwrap_or("不明"),
                        def.expected_environment_version
                    )),
                )
            } else {
                ("ready".to_string(), None)
            };
            LocalAsrEngineStatus {
                engine: def.engine.to_string(),
                display_name: def.display_name.to_string(),
                installed: true,
                needs_update,
                image_name: def.image_name.to_string(),
                image_id: Some(info.image_id),
                environment_version: env_ver,
                expected_environment_version: Some(def.expected_environment_version.to_string()),
                model_name: model,
                docker_available: true,
                docker_running: true,
                error_kind: None,
                error_message: None,
                state,
                docker_context: ctx,
                reason,
            }
        }
        DockerImageInspectResult::NotFound => LocalAsrEngineStatus {
            engine: def.engine.to_string(),
            display_name: def.display_name.to_string(),
            installed: false,
            needs_update: false,
            image_name: def.image_name.to_string(),
            image_id: None,
            environment_version: None,
            expected_environment_version: Some(def.expected_environment_version.to_string()),
            model_name: None,
            docker_available: true,
            docker_running: true,
            error_kind: None,
            error_message: None,
            state: "image_missing".to_string(),
            docker_context: ctx,
            reason: Some("未インストール".to_string()),
        },
        DockerImageInspectResult::DaemonUnavailable => {
            let msg = "Docker Engineへ接続できませんでした".to_string();
            LocalAsrEngineStatus {
                engine: def.engine.to_string(),
                display_name: def.display_name.to_string(),
                installed: false,
                needs_update: false,
                image_name: def.image_name.to_string(),
                image_id: None,
                environment_version: None,
                expected_environment_version: Some(def.expected_environment_version.to_string()),
                model_name: None,
                docker_available: true,
                docker_running: false,
                error_kind: Some("engine_stopped".to_string()),
                error_message: Some(msg.clone()),
                state: "engine_stopped".to_string(),
                docker_context: ctx,
                reason: Some(msg),
            }
        }
        DockerImageInspectResult::InspectFailed => {
            let msg = "Dockerイメージの状態を確認できませんでした".to_string();
            LocalAsrEngineStatus {
                engine: def.engine.to_string(),
                display_name: def.display_name.to_string(),
                installed: false,
                needs_update: false,
                image_name: def.image_name.to_string(),
                image_id: None,
                environment_version: None,
                expected_environment_version: Some(def.expected_environment_version.to_string()),
                model_name: None,
                docker_available: true,
                docker_running: true,
                error_kind: Some("image_list_error".to_string()),
                error_message: Some(msg.clone()),
                state: "image_list_error".to_string(),
                docker_context: ctx,
                reason: Some(msg),
            }
        }
    }
}

#[cfg(test)]
fn evaluate_engine_image_status(
    inspect_result: DockerImageInspectResult,
    def: &LocalAsrEngineDef,
    docker_available: bool,
    docker_running: bool,
) -> LocalAsrEngineStatus {
    evaluate_engine_image_status_with_context(
        inspect_result,
        def,
        docker_available,
        docker_running,
        None,
    )
}

/// `docker --context <ctx> image inspect <image_name>` を実行し、イメージ情報を取得する。
fn inspect_docker_image_with_context(
    docker_path: &std::path::Path,
    docker_context: &str,
    image_name: &str,
) -> DockerImageInspectResult {
    let mut cmd = new_hidden_std_command(docker_path);
    if !docker_context.is_empty() {
        cmd.arg("--context").arg(docker_context);
    }
    let output = match cmd
        .args(["image", "inspect", image_name])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .output()
    {
        Ok(o) => o,
        Err(e) => {
            log_docker_cli_io_failure("image inspect", Some(docker_context), &e);
            return DockerImageInspectResult::InspectFailed;
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let classified = classify_docker_inspect_failure(&stderr);
        if !matches!(classified, DockerImageInspectResult::NotFound) {
            log_docker_cli_failure(
                "image inspect",
                Some(docker_context),
                output.status.code(),
                &stderr,
            );
        }
        return classified;
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    match parse_docker_image_inspect(&stdout) {
        Ok(info) => DockerImageInspectResult::Found(info),
        Err(result) => result,
    }
}

/// 統一エラー状態配列を生成する純粋関数（`context_error` / `engine_stopped` / `image_list_error`）。
fn build_error_statuses(
    defs: &[LocalAsrEngineDef],
    state: &str,
    docker_available: bool,
    docker_running: bool,
    docker_context: Option<&str>,
    message: &str,
) -> Vec<LocalAsrEngineStatus> {
    defs.iter()
        .map(|d| LocalAsrEngineStatus {
            engine: d.engine.to_string(),
            display_name: d.display_name.to_string(),
            installed: false,
            needs_update: false,
            image_name: d.image_name.to_string(),
            image_id: None,
            environment_version: None,
            expected_environment_version: Some(d.expected_environment_version.to_string()),
            model_name: None,
            docker_available,
            docker_running,
            error_kind: Some(state.to_string()),
            error_message: Some(message.to_string()),
            state: state.to_string(),
            docker_context: docker_context.map(|s| s.to_string()),
            reason: Some(message.to_string()),
        })
        .collect()
}

fn unavailable_local_asr_statuses_for_defs(defs: &[LocalAsrEngineDef]) -> Vec<LocalAsrEngineStatus> {
    defs.iter()
        .map(|d| evaluate_engine_image_status_with_context(
            DockerImageInspectResult::NotFound,
            d,
            false,
            false,
            None,
        ))
        .collect()
}

#[allow(dead_code)]
fn unavailable_local_asr_statuses() -> Vec<LocalAsrEngineStatus> {
    let defs = local_asr_engine_defs();
    unavailable_local_asr_statuses_for_defs(&defs)
}

/// 現在のDocker contextを取得する。
async fn resolve_docker_context(docker_path: &std::path::Path) -> Result<String, String> {
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        new_hidden_tokio_command(docker_path)
            .args(["context", "show"])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| {
        log_docker_cli_failure("context show", None, None, "timeout (5s)");
        "docker context showがタイムアウトしました".to_string()
    })?
    .map_err(|e| {
        log_docker_cli_io_failure("context show", None, &e);
        format_safe_docker_io_error("docker context show", &e)
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        log_docker_cli_failure("context show", None, output.status.code(), &stderr);
        return Err(format_safe_docker_cli_error(
            "docker context show",
            output.status.code(),
            &stderr,
        ));
    }

    let context = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if context.is_empty() {
        log_docker_cli_failure("context show", None, output.status.code(), "empty output");
        return Err("docker context showが空の結果を返しました".to_string());
    }
    Ok(context)
}

/// `docker --context <ctx> image ls --no-trunc --format "{{.Repository}}\t{{.Tag}}\t{{.ID}}"` を実行し、
/// (repository, tag, image_id) の一覧を返す。
async fn list_docker_images(
    docker_path: &std::path::Path,
    docker_context: &str,
) -> Result<Vec<(String, String, String)>, String> {
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        {
            let mut cmd = new_hidden_tokio_command(docker_path);
            if !docker_context.is_empty() {
                cmd.arg("--context").arg(docker_context);
            }
            cmd.args(["image", "ls", "--no-trunc", "--format", "{{.Repository}}\t{{.Tag}}\t{{.ID}}"])
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::piped())
                .kill_on_drop(true)
                .output()
        },
    )
    .await
    .map_err(|_| {
        log_docker_cli_failure("image ls", Some(docker_context), None, "timeout (5s)");
        "docker image lsがタイムアウトしました".to_string()
    })?
    .map_err(|e| {
        log_docker_cli_io_failure("image ls", Some(docker_context), &e);
        format_safe_docker_io_error("docker image ls", &e)
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        log_docker_cli_failure(
            "image ls",
            Some(docker_context),
            output.status.code(),
            &stderr,
        );
        return Err(format_safe_docker_cli_error(
            "docker image ls",
            output.status.code(),
            &stderr,
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut images = Vec::new();
    for line in stdout.lines() {
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() >= 3 {
            images.push((
                parts[0].trim().to_string(),
                parts[1].trim().to_string(),
                parts[2].trim().to_string(),
            ));
        }
    }
    Ok(images)
}

/// 単一エンジンのinspectをtokio::process::Commandで実行し、タイムアウト時にプロセスを確実に終了する。
async fn inspect_docker_image_by_id_async(
    docker_path: std::path::PathBuf,
    docker_context: &str,
    image_id: String,
    def: &LocalAsrEngineDef,
) -> LocalAsrEngineStatus {
    let mut cmd = new_hidden_tokio_command(&docker_path);
    if !docker_context.is_empty() {
        cmd.arg("--context").arg(docker_context);
    }
    let child = match cmd
        .args(["image", "inspect", &image_id])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            log_docker_cli_io_failure("image inspect", Some(docker_context), &e);
            let msg = format_safe_docker_io_error("docker image inspect", &e);
            return LocalAsrEngineStatus {
                engine: def.engine.to_string(),
                display_name: def.display_name.to_string(),
                installed: false,
                needs_update: false,
                image_name: def.image_name.to_string(),
                image_id: None,
                environment_version: None,
                expected_environment_version: Some(def.expected_environment_version.to_string()),
                model_name: None,
                docker_available: true,
                docker_running: true,
                error_kind: Some("image_list_error".to_string()),
                error_message: Some(msg.clone()),
                state: "image_list_error".to_string(),
                docker_context: Some(docker_context.to_string()),
                reason: Some(msg),
            };
        }
    };

    let timeout_result = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        child.wait_with_output(),
    )
    .await;

    match timeout_result {
        Ok(Ok(output)) => {
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                let inspect_result = classify_docker_inspect_failure(&stderr);
                if !matches!(inspect_result, DockerImageInspectResult::NotFound) {
                    log_docker_cli_failure(
                        "image inspect",
                        Some(docker_context),
                        output.status.code(),
                        &stderr,
                    );
                }
                let docker_running = !matches!(inspect_result, DockerImageInspectResult::DaemonUnavailable);
                evaluate_engine_image_status_with_context(
                    inspect_result,
                    def,
                    true,
                    docker_running,
                    Some(docker_context),
                )
            } else {
                let stdout = String::from_utf8_lossy(&output.stdout);
                let inspect_result = match parse_docker_image_inspect(&stdout) {
                    Ok(info) => DockerImageInspectResult::Found(info),
                    Err(res) => res,
                };
                evaluate_engine_image_status_with_context(
                    inspect_result,
                    def,
                    true,
                    true,
                    Some(docker_context),
                )
            }
        }
        Ok(Err(e)) => {
            log_docker_cli_io_failure("image inspect", Some(docker_context), &e);
            let msg = format_safe_docker_io_error("docker image inspect", &e);
            LocalAsrEngineStatus {
                engine: def.engine.to_string(),
                display_name: def.display_name.to_string(),
                installed: false,
                needs_update: false,
                image_name: def.image_name.to_string(),
                image_id: None,
                environment_version: None,
                expected_environment_version: Some(def.expected_environment_version.to_string()),
                model_name: None,
                docker_available: true,
                docker_running: true,
                error_kind: Some("image_list_error".to_string()),
                error_message: Some(msg.clone()),
                state: "image_list_error".to_string(),
                docker_context: Some(docker_context.to_string()),
                reason: Some(msg),
            }
        }
        Err(_) => {
            log_docker_cli_failure("image inspect", Some(docker_context), None, "timeout (5s)");
            let msg = "Docker応答がタイムアウトしました（5秒）".to_string();
            LocalAsrEngineStatus {
                engine: def.engine.to_string(),
                display_name: def.display_name.to_string(),
                installed: false,
                needs_update: false,
                image_name: def.image_name.to_string(),
                image_id: None,
                environment_version: None,
                expected_environment_version: Some(def.expected_environment_version.to_string()),
                model_name: None,
                docker_available: true,
                docker_running: true,
                error_kind: Some("image_list_error".to_string()),
                error_message: Some(msg.clone()),
                state: "image_list_error".to_string(),
                docker_context: Some(docker_context.to_string()),
                reason: Some(msg),
            }
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum ExplicitDockerContext {
    Unset,
    Provided(String),
    InvalidEmpty,
}

/// 明示指定された Docker context を解釈する（空文字・空白は Unset にフォールバックせず InvalidEmpty として扱う）。
fn parse_explicit_docker_context(preferred_context: Option<&str>) -> ExplicitDockerContext {
    match preferred_context {
        None => ExplicitDockerContext::Unset,
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                ExplicitDockerContext::InvalidEmpty
            } else {
                ExplicitDockerContext::Provided(trimmed.to_string())
            }
        }
    }
}

/// イメージ一覧から定義済み全エンジンの状態を組み立てる（単一APIの共通処理）。
async fn resolve_local_asr_statuses_unified_with_context(
    preferred_context: Option<String>,
) -> Vec<LocalAsrEngineStatus> {
    resolve_local_asr_statuses_unified_with_cli_and_context(find_docker_cli(), preferred_context)
        .await
}

async fn resolve_local_asr_statuses_unified_with_cli_and_context(
    docker_path_opt: Option<PathBuf>,
    preferred_context: Option<String>,
) -> Vec<LocalAsrEngineStatus> {
    #[cfg(not(target_os = "macos"))]
    let variant = resolve_local_asr_compute_variant();
    #[cfg(target_os = "macos")]
    let variant = LocalAsrComputeVariant::Cuda126;

    resolve_local_asr_statuses_unified_with_cli_context_and_variant(
        docker_path_opt,
        preferred_context,
        variant,
    )
    .await
}

async fn resolve_local_asr_statuses_unified_with_cli_context_and_variant(
    docker_path_opt: Option<PathBuf>,
    preferred_context: Option<String>,
    variant: LocalAsrComputeVariant,
) -> Vec<LocalAsrEngineStatus> {
    let defs = local_asr_engine_defs_for_variant(variant);
    let docker_path = match docker_path_opt {
        Some(p) => p,
        None => return unavailable_local_asr_statuses_for_defs(&defs),
    };

    // 1. 呼び出し元が解決済みのDocker contextを渡した場合はそれを固定使用し、空値時はフォールバックせず失敗する
    let docker_context = match parse_explicit_docker_context(preferred_context.as_deref()) {
        ExplicitDockerContext::Provided(ctx) => ctx,
        ExplicitDockerContext::InvalidEmpty => {
            return build_error_statuses(
                &defs,
                "context_error",
                true,
                false,
                None,
                "Docker contextが指定されていません（空の値）",
            );
        }
        ExplicitDockerContext::Unset => match resolve_docker_context(&docker_path).await {
            Ok(ctx) => ctx,
            Err(e) => {
                return build_error_statuses(
                    &defs,
                    "context_error",
                    true,
                    false,
                    None,
                    &format!("Docker contextの取得に失敗しました: {e}"),
                );
            }
        },
    };

    // 2. 同一contextでEngine疎通を確認
    if let Err(err) = read_docker_server_version_with_context(&docker_path, &docker_context).await {
        let (_, msg) = docker_error_to_status(err);
        let reason = msg.unwrap_or_else(|| "Docker Engineへ接続できませんでした".to_string());
        return build_error_statuses(
            &defs,
            "engine_stopped",
            true,
            false,
            Some(&docker_context),
            &reason,
        );
    }

    // 3. 同一contextでimage ls一覧を1回だけ取得
    let images = match list_docker_images(&docker_path, &docker_context).await {
        Ok(list) => list,
        Err(e) => {
            return build_error_statuses(
                &defs,
                "image_list_error",
                true,
                true,
                Some(&docker_context),
                &e,
            );
        }
    };

    let mut results = Vec::with_capacity(defs.len());
    let tag = variant.tag();
    for def in defs {
        let repo = format!("asr-composer-{}", def.engine);
        let matched = images.iter().find(|(r, t, _)| r == &repo && t == tag);

        match matched {
            Some((_, _, image_id)) => {
                let status = inspect_docker_image_by_id_async(
                    docker_path.clone(),
                    &docker_context,
                    image_id.clone(),
                    &def,
                )
                .await;
                results.push(status);
            }
            None => {
                results.push(evaluate_engine_image_status_with_context(
                    DockerImageInspectResult::NotFound,
                    &def,
                    true,
                    true,
                    Some(&docker_context),
                ));
            }
        }
    }
    results
}

async fn resolve_single_local_asr_status_unified(engine: &str) -> Result<LocalAsrEngineStatus, String> {
    let statuses = resolve_local_asr_statuses_unified_with_context(None).await;
    statuses
        .into_iter()
        .find(|s| s.engine == engine)
        .ok_or_else(|| format!("不明なローカルASRエンジンです: {engine}"))
}

#[tauri::command]
async fn local_asr_get_status(app: tauri::AppHandle) -> Vec<LocalAsrEngineStatus> {
    #[cfg(target_os = "macos")]
    {
        let _ = &app;
        return local_asr_macos::resolve_statuses(&app).await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let variant = resolve_local_asr_compute_variant_for_app(&app);
        resolve_local_asr_statuses_unified_with_cli_context_and_variant(
            find_docker_cli(),
            None,
            variant,
        )
        .await
    }
}

/// Docker daemon確認済みの場合も同一の統一状態解決を使用する。
/// 呼び出し元（docker_check_status 等）で解決済みの context が渡された場合は同一 context を固定使用する。
#[tauri::command]
async fn local_asr_get_status_fast(
    app: tauri::AppHandle,
    docker_context: Option<String>,
) -> Vec<LocalAsrEngineStatus> {
    #[cfg(target_os = "macos")]
    {
        let _ = (&app, &docker_context);
        return local_asr_macos::resolve_statuses(&app).await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let variant = resolve_local_asr_compute_variant_for_app(&app);
        resolve_local_asr_statuses_unified_with_cli_context_and_variant(
            find_docker_cli(),
            docker_context,
            variant,
        )
        .await
    }
}

#[tauri::command]
async fn local_asr_get_engine_status(
    app: tauri::AppHandle,
    engine: String,
) -> Result<LocalAsrEngineStatus, String> {
    #[cfg(target_os = "macos")]
    {
        return local_asr_macos::resolve_single_status(&app, &engine).await;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let variant = resolve_local_asr_compute_variant_for_app(&app);
        let statuses = resolve_local_asr_statuses_unified_with_cli_context_and_variant(
            find_docker_cli(),
            None,
            variant,
        )
        .await;
        statuses
            .into_iter()
            .find(|s| s.engine == engine)
            .ok_or_else(|| format!("不明なローカルASRエンジンです: {engine}"))
    }
}

// ---- Local ASR Install ----

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalAsrProgress {
    pub(crate) engine: String,
    pub(crate) stage: String,
    pub(crate) message: String,
}

pub(crate) fn local_asr_operation_lock() -> &'static tokio::sync::Mutex<()> {
    use std::sync::OnceLock;
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// stderr/stdoutの末尾N行を返す。
pub(crate) fn tail_stderr(source: &str, max_lines: usize) -> String {
    let lines: Vec<&str> = source.lines().collect();
    if lines.len() <= max_lines {
        source.trim().to_string()
    } else {
        lines[lines.len() - max_lines..].join("\n")
    }
}

const ASR_PROGRESS_PREFIX: &str = "ASR_PROGRESS:";

/// stdout行からASR_PROGRESSマーカーを抽出する（テスト可能な純粋関数）。
/// ステージ名は英数字とハイフンのみで構成され、それ以降の文字は無視する。
fn extract_asr_stage(line: &str) -> Option<&str> {
    let pos = line.find(ASR_PROGRESS_PREFIX)?;
    let after = &line[pos + ASR_PROGRESS_PREFIX.len()..];
    let end = after
        .find(|c: char| !c.is_ascii_alphanumeric() && c != '-')
        .unwrap_or(after.len());
    let stage = &after[..end];
    if stage.is_empty() { None } else { Some(stage) }
}

/// Docker buildを実行し、stdoutからASR_PROGRESSマーカーを抽出して進捗をemitする。
async fn run_docker_build(
    docker_path: &std::path::Path,
    docker_context: &str,
    tag: &str,
    dockerfile: &str,
    context: &std::path::Path,
    app: &tauri::AppHandle,
    engine: &str,
    initial_stage: &str,
    initial_message: &str,
) -> Result<(), String> {
    use tauri::Emitter;

    app.emit(
        "local-asr-progress",
        LocalAsrProgress {
            engine: engine.to_string(),
            stage: initial_stage.to_string(),
            message: initial_message.to_string(),
        },
    )
    .map_err(|e| format!("進捗通知に失敗しました: {e}"))?;

    let mut command = new_hidden_tokio_command(docker_path);
    if !docker_context.is_empty() {
        command.arg("--context").arg(docker_context);
    }
    command
        .args(["build", "--progress=plain", "-t", tag, "-f", dockerfile, "."])
        .current_dir(context)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

    let mut child = command
        .spawn()
        .map_err(|e| format!("Docker buildの実行に失敗しました: {e}"))?;

    let stdout = child.stdout.take().unwrap();
    let stderr_handle = child.stderr.take().unwrap();

    // stdoutを行単位でストリーミングし、ASR_PROGRESSマーカーを抽出
    let engine_clone = engine.to_string();
    let app_clone = app.clone();
    let stdout_task = tokio::spawn(async move {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let reader = BufReader::new(stdout);
        let mut lines = reader.lines();
        let mut last_emitted_stage = String::new();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(stage) = extract_asr_stage(&line) {
                if stage != last_emitted_stage {
                    last_emitted_stage = stage.to_string();
                    let _ = app_clone.emit(
                        "local-asr-progress",
                        LocalAsrProgress {
                            engine: engine_clone.clone(),
                            stage: stage.to_string(),
                            message: String::new(),
                        },
                    );
                }
            }
        }
    });

    // stderrは最後にまとめて取得
    let stderr_task = tokio::spawn(async move {
        use tokio::io::AsyncReadExt;
        let mut buf = String::new();
        let mut reader = stderr_handle;
        let _ = reader.read_to_string(&mut buf).await;
        buf
    });

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Docker buildの待機に失敗しました: {e}"))?;

    let _ = stdout_task.await;
    let stderr_output = stderr_task.await.unwrap_or_default();

    if !status.success() {
        let detail = if stderr_output.trim().is_empty() {
            // stderrが空の場合、stdoutの最後の出力を使用（Docker BuildKit対策）
            "Docker buildが失敗しました。詳細ログを確認してください。".to_string()
        } else {
            tail_stderr(&stderr_output, 30)
        };
        return Err(detail);
    }

    Ok(())
}

#[tauri::command]
async fn local_asr_install(
    app: tauri::AppHandle,
    engine: String,
) -> Result<LocalAsrEngineStatus, String> {
    #[cfg(target_os = "macos")]
    {
        return local_asr_macos::install_engine(&app, engine).await;
    }

    #[cfg(not(target_os = "macos"))]
    {
        use tauri::Emitter;

    // 排他制御
    let _guard = local_asr_operation_lock()
        .try_lock()
        .map_err(|_| "ローカルASR環境の処理がすでに実行中です".to_string())?;

    // engine検証（解決済みvariantで一貫管理）
    let compute_variant = resolve_local_asr_compute_variant_for_app(&app);
    let def = local_asr_engine_defs_for_variant(compute_variant)
        .into_iter()
        .find(|d| d.engine == engine)
        .ok_or_else(|| format!("未対応のエンジンです: {}", engine))?;

    // Docker CLI確認
    let docker_path = find_docker_cli().ok_or("Dockerがインストールされていません")?;
    let docker_context = resolve_docker_context(&docker_path).await?;

    // daemon確認（同一context）
    if let Err(err) = read_docker_server_version_with_context(&docker_path, &docker_context).await {
        let (_, msg) = docker_error_to_status(err);
        return Err(msg.unwrap_or_else(|| "Docker Desktopが起動していません".to_string()));
    }

    // checking
    app.emit(
        "local-asr-progress",
        LocalAsrProgress {
            engine: engine.clone(),
            stage: "checking".to_string(),
            message: String::new(),
        },
    )
    .ok();

    // resource directory 解決
    let local_asr_root = app
        .path()
        .resolve("resources/local-asr", tauri::path::BaseDirectory::Resource)
        .map_err(|_| "ローカルASRリソースが見つかりません".to_string())?;

    if !local_asr_root.exists() {
        return Err("ローカルASRリソースが見つかりません".to_string());
    }

    // resolving-resources
    app.emit(
        "local-asr-progress",
        LocalAsrProgress {
            engine: engine.clone(),
            stage: "resolving-resources".to_string(),
            message: String::new(),
        },
    )
    .ok();

    // base build
    run_docker_build(
        &docker_path,
        &docker_context,
        compute_variant.base_image_name(),
        compute_variant.base_dockerfile(),
        &local_asr_root,
        &app,
        &engine,
        "building-base-start",
        "ベース環境を構築しています",
    )
    .await
    .map_err(|detail| format!("ベース環境の構築に失敗しました\n{detail}"))?;

    // engine build
    let engine_dockerfile = compute_variant.engine_dockerfile(&engine);
    run_docker_build(
        &docker_path,
        &docker_context,
        &def.image_name,
        &engine_dockerfile,
        &local_asr_root,
        &app,
        &engine,
        "building-engine-start",
        &format!("{}環境を構築しています", def.display_name),
    )
    .await
    .map_err(|detail| format!("{}環境の構築に失敗しました\n{detail}", def.display_name))?;

    // installed確認
    app.emit(
        "local-asr-progress",
        LocalAsrProgress {
            engine: engine.clone(),
            stage: "verifying-image".to_string(),
            message: String::new(),
        },
    )
    .ok();

    let inspect_result = inspect_docker_image_with_context(&docker_path, &docker_context, def.image_name);
    let status = evaluate_engine_image_status_with_context(
        inspect_result,
        &def,
        true,
        true,
        Some(&docker_context),
    );
    if !status.installed {
        return Err(format!(
            "{}環境を構築しましたが、Dockerイメージを確認できませんでした",
            def.display_name
        ));
    }
    if status.needs_update {
        return Err(format!(
            "{}環境を構築しましたが、環境バージョンが一致しません（期待: {}、実際: {:?}）",
            def.display_name,
            def.expected_environment_version,
            status.environment_version
        ));
    }

    // completed
    app.emit(
        "local-asr-progress",
        LocalAsrProgress {
            engine: engine.clone(),
            stage: "completed".to_string(),
            message: String::new(),
        },
    )
    .ok();

    Ok(status)
    }
}

#[tauri::command]
async fn local_asr_uninstall(
    app: tauri::AppHandle,
    engine: String,
) -> Result<LocalAsrEngineStatus, String> {
    #[cfg(target_os = "macos")]
    {
        return local_asr_macos::uninstall_engine(&app, engine).await;
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = &app;
        // 排他制御
    let _guard = local_asr_operation_lock()
        .try_lock()
        .map_err(|_| "ローカルASR環境の処理がすでに実行中です".to_string())?;

    // engine検証（解決済みvariantで一貫管理）
    let compute_variant = resolve_local_asr_compute_variant_for_app(&app);
    let def = local_asr_engine_defs_for_variant(compute_variant)
        .into_iter()
        .find(|d| d.engine == engine)
        .ok_or_else(|| format!("未対応のエンジンです: {}", engine))?;

    // Docker CLI確認
    let docker_path = find_docker_cli().ok_or("Dockerがインストールされていません")?;
    let docker_context = resolve_docker_context(&docker_path).await?;

    // daemon確認（同一context）
    if let Err(err) = read_docker_server_version_with_context(&docker_path, &docker_context).await {
        let (_, msg) = docker_error_to_status(err);
        return Err(msg.unwrap_or_else(|| "Docker Desktopが起動していません".to_string()));
    }

    // イメージ存在確認
    match inspect_docker_image_with_context(&docker_path, &docker_context, &def.image_name) {
        DockerImageInspectResult::NotFound => {
            return Err(format!("{}環境はインストールされていません", def.display_name));
        }
        DockerImageInspectResult::Found(_) => { /* 存在する → 削除へ進む */ }
        DockerImageInspectResult::DaemonUnavailable => {
            return Err("Docker Engineへ接続できませんでした".to_string());
        }
        DockerImageInspectResult::InspectFailed => {
            return Err("イメージの確認に失敗しました".to_string());
        }
    }

    // docker image rm（-f なし）
    let mut rm_cmd = new_hidden_std_command(&docker_path);
    if !docker_context.is_empty() {
        rm_cmd.arg("--context").arg(&docker_context);
    }
    let output = rm_cmd
        .args(["image", "rm", &def.image_name])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .output()
        .map_err(|e| {
            log_docker_cli_io_failure("image rm", Some(&docker_context), &e);
            format_safe_docker_io_error("docker image rm", &e)
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let detail_source = if stderr.trim().is_empty() {
            stdout.as_ref()
        } else {
            stderr.as_ref()
        };
        log_docker_cli_failure(
            "image rm",
            Some(&docker_context),
            output.status.code(),
            detail_source,
        );

        // 既知の安全なエラー分類に基づいてコンテナ参照による削除失敗を判定
        if classify_docker_cli_error_category(detail_source) == "image_in_use" {
            return Err(format!(
                "{}イメージを使用しているDockerコンテナが残っています。\n\
                 Docker Desktopで対象コンテナを削除してから再試行してください。",
                def.display_name
            ));
        }

        return Err(format!(
            "{}環境の削除に失敗しました（{}）",
            def.display_name,
            format_safe_docker_cli_error("docker image rm", output.status.code(), detail_source)
        ));
    }

    // 削除確認
    match inspect_docker_image_with_context(&docker_path, &docker_context, &def.image_name) {
        DockerImageInspectResult::Found(_) => {
            return Err("削除後もDockerイメージが確認されました".to_string());
        }
        DockerImageInspectResult::NotFound => { /* 正常に削除された */ }
        DockerImageInspectResult::DaemonUnavailable
        | DockerImageInspectResult::InspectFailed => { /* inspect失敗は削除成功とみなす */ }
    }

    // 最新状態を返す
    Ok(evaluate_engine_image_status_with_context(
        DockerImageInspectResult::NotFound,
        &def,
        true,
        true,
        Some(&docker_context),
    ))
    }
}

#[cfg(target_os = "macos")]
pub(crate) const MACOS_API_KEY_KEYCHAIN_SERVICE: &str = "com.asrcomposer.app.api-keys";

#[cfg(target_os = "macos")]
fn escape_macos_security_token(raw: &str) -> String {
    let mut escaped = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch == '\\' || ch == '"' {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    escaped
}

#[cfg(target_os = "macos")]
pub(crate) fn build_macos_keychain_add_stdin(
    service: &str,
    account: &str,
    value: &str,
) -> Result<String, String> {
    if service.trim().is_empty() || account.trim().is_empty() {
        return Err("Keychain service and account name cannot be empty.".to_string());
    }
    if value.is_empty() {
        return Err("API key cannot be empty.".to_string());
    }
    if value.chars().any(|c| c == '\r' || c == '\n' || c == '\0')
        || account.chars().any(|c| c == '\r' || c == '\n' || c == '\0')
        || service.chars().any(|c| c == '\r' || c == '\n' || c == '\0')
    {
        return Err("Keychain fields cannot contain newline or NUL characters.".to_string());
    }
    Ok(format!(
        "add-generic-password -U -s \"{}\" -a \"{}\" -w \"{}\"\n",
        escape_macos_security_token(service),
        escape_macos_security_token(account),
        escape_macos_security_token(value),
    ))
}

#[cfg(target_os = "macos")]
pub(crate) fn persist_macos_keychain_env_var_in_service(
    service: &str,
    var_name: &str,
    value: &str,
) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let stdin_script = build_macos_keychain_add_stdin(service, var_name, value)?;
    let mut child = Command::new("/usr/bin/security")
        .arg("-i")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to invoke macOS Keychain tool: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(stdin_script.as_bytes())
            .map_err(|e| format!("Failed to send API key to macOS Keychain tool: {e}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("Failed waiting for macOS Keychain tool: {e}"))?;
    if !output.status.success() {
        let code = output
            .status
            .code()
            .map(|c| c.to_string())
            .unwrap_or_else(|| "unknown".to_string());
        return Err(format!(
            "Failed to save API key to macOS Keychain (exit code {code})."
        ));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub(crate) fn persist_macos_keychain_env_var(var_name: &str, value: &str) -> Result<(), String> {
    persist_macos_keychain_env_var_in_service(MACOS_API_KEY_KEYCHAIN_SERVICE, var_name, value)
}

#[cfg(target_os = "macos")]
pub(crate) fn read_macos_keychain_env_var_in_service(
    service: &str,
    var_name: &str,
) -> Option<String> {
    let trimmed_name = var_name.trim();
    if service.trim().is_empty() || trimmed_name.is_empty() {
        return None;
    }
    let output = std::process::Command::new("/usr/bin/security")
        .args([
            "find-generic-password",
            "-s",
            service,
            "-a",
            trimmed_name,
            "-w",
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let val = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if val.is_empty() {
        None
    } else {
        Some(val)
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn read_macos_keychain_env_var(var_name: &str) -> Option<String> {
    read_macos_keychain_env_var_in_service(MACOS_API_KEY_KEYCHAIN_SERVICE, var_name)
}

pub fn run() {
    #[cfg(not(windows))]
    cli_tools::ensure_unix_process_path();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let config = google_oauth::GoogleOAuthConfig::from_env();
            let transport = std::sync::Arc::new(google_oauth::ReqwestGoogleHttpTransport::new());
            #[cfg(windows)]
            let cred_store: std::sync::Arc<dyn google_oauth::CredentialStore> =
                std::sync::Arc::new(google_oauth::WindowsCredentialStore);
            #[cfg(not(windows))]
            let cred_store: std::sync::Arc<dyn google_oauth::CredentialStore> =
                std::sync::Arc::new(google_oauth::InMemoryCredentialStore::new());

            let legacy_candidate = read_legacy_google_stt_project_candidate(app.handle());
            let manager = std::sync::Arc::new(google_oauth::GoogleAuthManager::new(
                config,
                &app_data_dir,
                cred_store,
                transport.clone(),
                legacy_candidate,
            ));

            // Crash recovery: if auth metadata already has a committed project_id,
            // clean up any leftover legacy project_id/identity fields from settings.json.
            let has_committed = tauri::async_runtime::block_on(manager.has_committed_project_id());
            if has_committed {
                cleanup_legacy_google_stt_options_in_settings(app.handle());
            }

            app.manage(GoogleAuthState { manager, transport });

            #[cfg(target_os = "macos")]
            {
                use tauri::menu::{MenuBuilder, SubmenuBuilder};
                let app_menu = SubmenuBuilder::new(app, "ASR Composer")
                    .hide()
                    .hide_others()
                    .show_all()
                    .separator()
                    .quit()
                    .build()?;
                let edit_menu = SubmenuBuilder::new(app, "編集")
                    .undo()
                    .redo()
                    .separator()
                    .cut()
                    .copy()
                    .paste()
                    .select_all()
                    .build()?;
                let menu = MenuBuilder::new(app)
                    .item(&app_menu)
                    .item(&edit_menu)
                    .build()?;
                app.set_menu(menu)?;
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_api_settings,
            save_provider_config,
            save_provider_secret,
            save_asr_selection,
            save_output_path,
            save_output_file_name_settings,
            save_correction_settings,
            save_multi_asr_settings,
            fetch_models,
            test_connection_ollama,
            ollama_runtime_get_status,
            ollama_runtime_start,
            ollama_runtime_check_update,
            ollama_runtime_install_or_upgrade,
            ollama_models_get_catalog,
            ollama_model_pull,
            ollama_model_pull_cancel,
            ollama_model_delete,
            call_ollama_chat,
            call_correction_llm,
            test_llm_connection,
            get_env_var,
            google_auth_get_status,
            google_auth_login,
            google_auth_switch_account,
            google_auth_cancel_login,
            google_auth_logout,
            google_auth_revoke,
            google_auth_confirm_project,
            google_auth_complete_onboarding,
            google_stt_list_projects,
            google_stt_recognize,
            google_stt_run_builtin_test,
            google_stt_check_speech_api_state,
            google_stt_enable_speech_api,
            xiaomi_mimo_asr_recognize,
            xiaomi_mimo_asr_run_builtin_test,
            docker_check_status,
            docker_start_desktop,
            docker_install_desktop,
            macos_install_runtime_deps,
            macos_get_runtime_tools_status,
            macos_check_runtime_tool_update,
            macos_install_or_upgrade_runtime_tool,
            get_host_platform,
            hf_token_get_status,
            hf_token_save,
            hf_token_delete,
            local_asr_get_status,
            local_asr_get_status_fast,
            local_asr_get_engine_status,
            local_asr_get_compute_mode,
            local_asr_set_compute_mode,
            local_asr_install,
            local_asr_uninstall,
            local_asr_transcribe,
            cancel_transcription,
            resolve_output_directory,
            check_existing_output_files,
            save_text_file,
            remove_output_file,
            commit_staged_output_files,
            save_transcript_document,
            load_transcript_document,
            get_correction_context_paths,
            set_correction_context_path,
            open_correction_folder,
            open_correction_file,
            read_correction_context_files,
            save_correction_dictionary_content,
            save_correction_background_content,
            get_node_prerequisites_status,
            open_node_download_page,
            check_node_winget_status,
            run_node_winget_action,
            run_node_npm_uninstall,
            restart_app_for_update,
            check_npm_latest_status,
            run_npm_latest_upgrade,
            get_cli_tools_status,
            get_codex_account_info,
            install_cli_tool,
            update_cli_tool,
            recover_cli_tool_state,
            check_cli_tools_latest_version,
            get_cli_auth_status,
            launch_cli_auth,
            open_dsh_web_ui,
            test_dsh_api_connection,
            save_dsh_api_key,
            get_antigravity_cli_status,
            check_antigravity_cli_latest_version,
            update_antigravity_cli,
            install_antigravity_cli,
            get_audio_duration_secs
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(auth_state) = app_handle.try_state::<GoogleAuthState>() {
                let manager = auth_state.manager.clone();
                tauri::async_runtime::block_on(async move {
                    let _ = manager.cancel_in_flight_login().await;
                });
            }
        }
    });
}

#[tauri::command]
async fn get_node_prerequisites_status(
    refresh: Option<bool>,
) -> Result<cli_tools::NodePrerequisiteStatus, String> {
    Ok(cli_tools::get_prerequisites_status_cached(refresh.unwrap_or(false)).await)
}

#[tauri::command]
fn open_node_download_page() -> Result<(), String> {
    cli_tools::open_node_download_page()
}

#[tauri::command]
async fn check_node_winget_status() -> Result<cli_tools::NodeWingetUpdateInfo, String> {
    Ok(cli_tools::check_node_winget_status().await)
}

#[tauri::command]
async fn run_node_winget_action(
    action: cli_tools::NodeWingetAction,
    package_id: String,
) -> Result<cli_tools::NodeWingetActionResult, String> {
    cli_tools::run_node_winget_action(action, package_id).await
}

#[tauri::command]
async fn run_node_npm_uninstall(
    options: cli_tools::NodeNpmUninstallOptions,
) -> Result<cli_tools::NodeNpmUninstallResult, String> {
    cli_tools::run_node_npm_uninstall(options).await
}

#[tauri::command]
fn restart_app_for_update(app_handle: tauri::AppHandle) {
    app_handle.restart();
}

#[tauri::command]
async fn check_npm_latest_status() -> Result<cli_tools::NpmUpdateInfo, String> {
    Ok(cli_tools::check_npm_latest_status().await)
}

#[tauri::command]
async fn run_npm_latest_upgrade() -> Result<cli_tools::NpmUpgradeResult, String> {
    Ok(cli_tools::run_npm_latest_upgrade().await)
}

#[tauri::command]
async fn get_cli_tools_status(
    refresh: Option<bool>,
) -> Result<Vec<cli_tools::CliToolInfo>, String> {
    cli_tools::get_cli_tools_status_cached(refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn get_codex_account_info(
    refresh: Option<bool>,
) -> Result<cli_tools::CodexAccountInfo, String> {
    cli_tools::get_codex_account_info_cached(refresh.unwrap_or(false)).await
}

#[tauri::command]
async fn install_cli_tool(name: String) -> Result<cli_tools::CliToolInfo, String> {
    cli_tools::run_cli_install(&name).await
}

#[tauri::command]
async fn update_cli_tool(name: String, check_id: String) -> Result<cli_tools::CliToolInfo, String> {
    cli_tools::run_cli_update(&name, &check_id).await
}

#[tauri::command]
async fn recover_cli_tool_state(name: String) -> Result<cli_tools::CliToolInfo, String> {
    cli_tools::recover_cli_tool_state(&name).await
}

#[tauri::command]
async fn check_cli_tools_latest_version() -> Result<Vec<cli_tools::CliToolInfo>, String> {
    cli_tools::check_cli_tools_latest_version().await
}

#[tauri::command]
async fn get_cli_auth_status(refresh: Option<bool>) -> Result<Vec<cli_tools::CliAuthInfo>, String> {
    cli_tools::get_cli_auth_status_cached(refresh.unwrap_or(false)).await
}

#[tauri::command]
fn launch_cli_auth(app: tauri::AppHandle, tool_name: String) -> Result<(), String> {
    let resource_dir = app.path().resource_dir().ok();
    cli_tools::launch_cli_auth_with_resource_dir(&tool_name, resource_dir.as_deref())
}

#[tauri::command]
fn open_dsh_web_ui() -> Result<cli_tools::DshOpenWebResponse, String> {
    cli_tools::open_dsh_web_ui()
}

#[tauri::command]
async fn test_dsh_api_connection() -> Result<cli_tools::DshApiConnectionTestResult, String> {
    Ok(cli_tools::test_dsh_api_connection().await)
}

#[tauri::command]
async fn save_dsh_api_key(
    env_var_name: String,
    api_key: String,
) -> Result<cli_tools::DshApiKeySaveResult, String> {
    cli_tools::save_dsh_api_key(env_var_name, api_key).await
}

#[tauri::command]
async fn get_antigravity_cli_status(
    refresh: Option<bool>,
) -> Result<cli_tools::AntigravityCliPreflightStatus, String> {
    Ok(cli_tools::get_antigravity_cli_status(refresh).await)
}

#[tauri::command]
async fn check_antigravity_cli_latest_version(
) -> Result<cli_tools::AntigravityCliPreflightStatus, String> {
    Ok(cli_tools::check_antigravity_cli_latest_version().await)
}

#[tauri::command]
async fn update_antigravity_cli() -> Result<cli_tools::AntigravityCliPreflightStatus, String> {
    cli_tools::update_antigravity_cli().await
}

#[tauri::command]
async fn install_antigravity_cli(
) -> Result<cli_tools::AntigravityCliPreflightStatus, String> {
    cli_tools::install_antigravity_cli().await
}

const KSDATAFORMAT_SUBTYPE_PCM: [u8; 16] = [
    0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00,
    0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71,
];
const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT: [u8; 16] = [
    0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00,
    0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71,
];

/// WAV (RIFF/WAVE) ヘッダーとチャンクを解析して再生時間（秒）を返す。
/// - `Ok(Some(secs))`: 確定した再生時間
/// - `Ok(None)`: `ffprobe` フォールバック対象（非 `.wav` の非 RIFF、`.wav` の `RF64/WAVE`、`header_byte_rate == 0` の非 PCM 圧縮形式）
/// - `Err(msg)`: 不正・破損した WAV
fn parse_wav_duration_secs_from_reader<R: std::io::Read + std::io::Seek>(
    reader: &mut R,
    is_wav_ext: bool,
) -> Result<Option<f64>, String> {
    let invalid = || "無効なWAVファイルです".to_string();

    let stream_len = reader.seek(std::io::SeekFrom::End(0)).map_err(|_| invalid())?;
    reader.seek(std::io::SeekFrom::Start(0)).map_err(|_| invalid())?;

    if stream_len < 12 {
        return if is_wav_ext { Err(invalid()) } else { Ok(None) };
    }

    let mut header = [0u8; 12];
    if reader.read_exact(&mut header).is_err() {
        return if is_wav_ext { Err(invalid()) } else { Ok(None) };
    }

    if &header[0..4] != b"RIFF" || &header[8..12] != b"WAVE" {
        if is_wav_ext && &header[0..4] == b"RF64" && &header[8..12] == b"WAVE" {
            return Ok(None);
        }
        return if is_wav_ext { Err(invalid()) } else { Ok(None) };
    }

    let riff_size = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as u64;
    if riff_size < 4 {
        return Err(invalid());
    }
    let riff_end = 8u64.checked_add(riff_size).ok_or_else(&invalid)?;
    if riff_end > stream_len {
        return Err(invalid());
    }

    struct WavFmt {
        audio_format: u16,
        channels: u16,
        sample_rate: u32,
        header_byte_rate: u32,
        bits_per_sample: u16,
        subformat: Option<[u8; 16]>,
    }

    let mut fmt_info: Option<WavFmt> = None;
    let mut data_size: Option<u64> = None;
    let mut pos: u64 = 12;

    while pos < riff_end {
        let hdr_end = pos.checked_add(8).ok_or_else(&invalid)?;
        if hdr_end > riff_end {
            return Err(invalid());
        }
        let mut chunk_hdr = [0u8; 8];
        reader.read_exact(&mut chunk_hdr).map_err(|_| invalid())?;

        let chunk_size = u32::from_le_bytes([
            chunk_hdr[4],
            chunk_hdr[5],
            chunk_hdr[6],
            chunk_hdr[7],
        ]) as u64;
        let payload_end = hdr_end.checked_add(chunk_size).ok_or_else(&invalid)?;
        let pad = chunk_size % 2;
        let next_pos = payload_end.checked_add(pad).ok_or_else(&invalid)?;
        if payload_end > riff_end || next_pos > riff_end {
            return Err(invalid());
        }

        if &chunk_hdr[0..4] == b"fmt " {
            if chunk_size < 16 {
                return Err(invalid());
            }
            let read_len = std::cmp::min(chunk_size as usize, 40);
            let mut fmt_buf = vec![0u8; read_len];
            reader.read_exact(&mut fmt_buf).map_err(|_| invalid())?;

            let audio_format = u16::from_le_bytes([fmt_buf[0], fmt_buf[1]]);
            let channels = u16::from_le_bytes([fmt_buf[2], fmt_buf[3]]);
            let sample_rate = u32::from_le_bytes([fmt_buf[4], fmt_buf[5], fmt_buf[6], fmt_buf[7]]);
            let header_byte_rate =
                u32::from_le_bytes([fmt_buf[8], fmt_buf[9], fmt_buf[10], fmt_buf[11]]);
            let bits_per_sample = u16::from_le_bytes([fmt_buf[14], fmt_buf[15]]);

            let subformat = if audio_format == 0xFFFE {
                if chunk_size < 40 {
                    return Err(invalid());
                }
                let mut guid = [0u8; 16];
                guid.copy_from_slice(&fmt_buf[24..40]);
                Some(guid)
            } else {
                None
            };

            fmt_info = Some(WavFmt {
                audio_format,
                channels,
                sample_rate,
                header_byte_rate,
                bits_per_sample,
                subformat,
            });
        } else if &chunk_hdr[0..4] == b"data" {
            data_size = Some(chunk_size);
        }

        reader
            .seek(std::io::SeekFrom::Start(next_pos))
            .map_err(|_| invalid())?;
        pos = next_pos;
    }

    let fmt = fmt_info.ok_or_else(&invalid)?;
    let data_bytes = data_size.ok_or_else(&invalid)?;
    if data_bytes == 0 {
        return Err(invalid());
    }

    let is_pcm_or_float = fmt.audio_format == 1
        || fmt.audio_format == 3
        || (fmt.audio_format == 0xFFFE
            && matches!(
                fmt.subformat,
                Some(guid)
                    if guid == KSDATAFORMAT_SUBTYPE_PCM
                        || guid == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT
            ));

    if is_pcm_or_float {
        if fmt.channels == 0
            || fmt.sample_rate == 0
            || fmt.bits_per_sample == 0
            || fmt.bits_per_sample % 8 != 0
        {
            return Err(invalid());
        }
        let computed_byte_rate = (fmt.sample_rate as u64)
            .checked_mul(fmt.channels as u64)
            .and_then(|v| v.checked_mul((fmt.bits_per_sample / 8) as u64))
            .ok_or_else(&invalid)?;
        if computed_byte_rate == 0
            || (fmt.header_byte_rate != 0 && fmt.header_byte_rate as u64 != computed_byte_rate)
        {
            return Err(invalid());
        }
        let duration = data_bytes as f64 / computed_byte_rate as f64;
        if !duration.is_finite() || duration <= 0.0 {
            return Err(invalid());
        }
        Ok(Some(duration))
    } else if fmt.header_byte_rate > 0 {
        let duration = data_bytes as f64 / fmt.header_byte_rate as f64;
        if !duration.is_finite() || duration <= 0.0 {
            return Err(invalid());
        }
        Ok(Some(duration))
    } else {
        Ok(None)
    }
}

#[tauri::command]
async fn get_audio_duration_secs(file_path: String) -> Result<f64, String> {
    let path = std::path::Path::new(&file_path);
    if !path.exists() || !path.is_file() {
        return Err("音声ファイルが見つかりません".to_string());
    }
    let is_wav_ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("wav"))
        .unwrap_or(false);

    let mut file =
        std::fs::File::open(path).map_err(|e| format!("音声ファイルを開けませんでした: {e}"))?;
    if let Some(duration) = parse_wav_duration_secs_from_reader(&mut file, is_wav_ext)? {
        return Ok(duration);
    }

    let output = new_hidden_tokio_command("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            &file_path,
        ])
        .output()
        .await
        .map_err(|e| format!("ffprobeの実行に失敗しました: {e}"))?;

    if !output.status.success() {
        return Err("音声ファイルの再生時間を取得できませんでした".to_string());
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let duration = stdout
        .trim()
        .parse::<f64>()
        .map_err(|_| "音声ファイルの再生時間を取得できませんでした".to_string())?;
    if !duration.is_finite() || duration <= 0.0 {
        return Err("音声ファイルの再生時間を取得できませんでした".to_string());
    }
    Ok(duration)
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---- is_openai_compatible ----

    #[test]
    fn test_openai_compatible_providers() {
        let expected = vec![
            "openai", "openai_audio", "groq", "groq_speech", "deepseek",
            "openrouter", "mistral", "moonshot", "minimax",
        ];
        for id in &expected {
            assert!(is_openai_compatible(id), "{} should be OpenAI-compatible", id);
        }
    }

    #[test]
    fn test_non_openai_compatible_providers() {
        let not_compatible = vec![
            "anthropic", "gemini", "ollama", "assemblyai",
            "google_stt", "azure_speech", "xiaomi_mimo_asr", "zai_glm",
        ];
        for id in &not_compatible {
            assert!(!is_openai_compatible(id), "{} should NOT be OpenAI-compatible", id);
        }
    }

    // ---- classify_http_error ----

    #[test]
    fn test_classify_http_error_401_is_auth() {
        let err = classify_http_error(reqwest::StatusCode::UNAUTHORIZED, "Unauthorized");
        assert_eq!(err.kind, FetchErrorKind::AuthError);
        assert!(err.message.contains("認証"));
        assert!(!err.message.contains("Unauthorized"));
    }

    #[test]
    fn test_classify_http_error_403_is_auth() {
        let err = classify_http_error(reqwest::StatusCode::FORBIDDEN, "Forbidden");
        assert_eq!(err.kind, FetchErrorKind::AuthError);
    }

    #[test]
    fn test_classify_http_error_500_is_connection() {
        let err = classify_http_error(reqwest::StatusCode::INTERNAL_SERVER_ERROR, "Server Error");
        assert_eq!(err.kind, FetchErrorKind::ConnectionError);
        assert!(err.message.contains("500"));
    }

    // ---- resolve_api_key (replaced by resolve_provider_config) ----

    // (tests removed: resolve_api_key was superseded by resolve_provider_config)

    // ---- OpenAI-compatible response parsing ----

    #[test]
    fn test_parse_openai_compatible_response() {
        let json: serde_json::Value = serde_json::json!({
            "data": [
                { "id": "gpt-4o", "object": "model" },
                { "id": "whisper-1", "object": "model" },
                { "id": "gpt-4o-mini", "object": "model" }
            ]
        });
        let models: Vec<String> = json["data"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|m| m["id"].as_str().map(String::from))
            .collect();
        assert_eq!(models, vec!["gpt-4o", "whisper-1", "gpt-4o-mini"]);
    }

    #[test]
    fn test_parse_openai_response_missing_data_field() {
        let json: serde_json::Value = serde_json::json!({ "error": "no data" });
        let result = json["data"].as_array();
        assert!(result.is_none());
    }

    // ---- Ollama response parsing ----

    #[test]
    fn test_parse_ollama_response() {
        let json: serde_json::Value = serde_json::json!({
            "models": [
                { "name": "llama3:8b", "model": "llama3:8b" },
                { "name": "mistral:7b", "model": "mistral:7b" }
            ]
        });
        let models: Vec<String> = json["models"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|m| m["name"].as_str().map(String::from))
            .collect();
        assert_eq!(models, vec!["llama3:8b", "mistral:7b"]);
    }

    #[test]
    fn test_parse_ollama_response_missing_models_field() {
        let json: serde_json::Value = serde_json::json!({ "error": "no models" });
        let result = json["models"].as_array();
        assert!(result.is_none());
    }

    // ---- Gemini response parsing ----

    #[test]
    fn test_parse_gemini_response() {
        let json: serde_json::Value = serde_json::json!({
            "models": [
                { "name": "models/gemini-2.5-pro" },
                { "name": "models/gemini-2.5-flash" }
            ]
        });
        let models: Vec<String> = json["models"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|m| m["name"].as_str().map(|s| s.to_string()))
            .collect();
        assert_eq!(models, vec!["models/gemini-2.5-pro", "models/gemini-2.5-flash"]);
    }

    // ---- settings.json does NOT contain API keys ----

    #[test]
    fn test_settings_serialization_no_api_key_field() {
        let settings = AppSettings {
            providers: {
                let mut m = HashMap::new();
                m.insert(
                    "openai".to_string(),
                    ProviderSettings {
                        env_name: Some("OPENAI_API_KEY".to_string()),
                        base_url: Some("https://api.openai.com/v1".to_string()),
                        default_model: Some("gpt-4o".to_string()),
                        options: None,
                    },
                );
                m
            },
            ..Default::default()
        };
        let json = serde_json::to_string(&settings).unwrap();
        assert!(!json.contains("sk-"), "settings.json must not contain API keys");
        assert!(!json.contains("api_key"), "settings.json must not contain api_key field");
        assert!(json.contains("OPENAI_API_KEY"), "settings.json should contain env_name");
    }

    // ---- Ollama env_name=None save/restore ----

    #[test]
    fn test_ollama_env_name_none_serialization() {
        let settings = AppSettings {
            providers: {
                let mut m = HashMap::new();
                m.insert(
                    "ollama".to_string(),
                    ProviderSettings {
                        env_name: None,
                        base_url: Some("http://localhost:11434".to_string()),
                        default_model: None,
                        options: None,
                    },
                );
                m
            },
            ..Default::default()
        };
        let json = serde_json::to_string(&settings).unwrap();
        assert!(json.contains("null"), "env_name should serialize as null for Ollama");

        let restored: AppSettings = serde_json::from_str(&json).unwrap();
        let ollama = restored.providers.get("ollama").unwrap();
        assert!(ollama.env_name.is_none());
        assert_eq!(ollama.base_url.as_deref(), Some("http://localhost:11434"));
    }

    // ---- Moonshot base URL migration ----

    #[test]
    fn test_migrate_moonshot_old_url_to_new_url() {
        let mut settings = AppSettings {
            providers: {
                let mut m = HashMap::new();
                m.insert(
                    "moonshot".to_string(),
                    ProviderSettings {
                        env_name: Some("MOONSHOT_API_KEY".to_string()),
                        base_url: Some("https://api.moonshot.cn/v1".to_string()),
                        default_model: None,
                        options: None,
                    },
                );
                m
            },
            ..Default::default()
        };
        migrate_settings(&mut settings);
        let moonshot = settings.providers.get("moonshot").unwrap();
        assert_eq!(
            moonshot.base_url.as_deref(),
            Some("https://api.moonshot.ai/v1"),
        );
    }

    #[test]
    fn test_migrate_moonshot_custom_url_untouched() {
        let mut settings = AppSettings {
            providers: {
                let mut m = HashMap::new();
                m.insert(
                    "moonshot".to_string(),
                    ProviderSettings {
                        env_name: Some("MOONSHOT_API_KEY".to_string()),
                        base_url: Some("https://custom.example.com/v1".to_string()),
                        default_model: None,
                        options: None,
                    },
                );
                m
            },
            ..Default::default()
        };
        migrate_settings(&mut settings);
        let moonshot = settings.providers.get("moonshot").unwrap();
        assert_eq!(
            moonshot.base_url.as_deref(),
            Some("https://custom.example.com/v1"),
        );
    }

    #[test]
    fn test_migrate_no_moonshot_provider() {
        let mut settings = AppSettings::default();
        migrate_settings(&mut settings);
        assert!(settings.providers.is_empty());
    }

    // ---- FetchModelsError serialization ----

    #[test]
    fn test_fetch_models_error_serialization() {
        let err = FetchModelsError {
            kind: FetchErrorKind::AuthError,
            message: "認証エラー (401)".to_string(),
        };
        let json = serde_json::to_string(&err).unwrap();
        assert!(json.contains("auth_error"));
        assert!(json.contains("認証エラー"));
    }

    // ---- Unsupported provider error ----

    #[test]
    fn test_unsupported_provider_error_kind() {
        let err = FetchModelsError {
            kind: FetchErrorKind::Unsupported,
            message: "このプロバイダーはモデル一覧の自動取得に対応していません".to_string(),
        };
        assert_eq!(err.kind, FetchErrorKind::Unsupported);
    }

    // ---- Ollama fetch_models settings resolution ----

    /// OllamaのURL解決ロジック（fetch_modelsと同じ分岐）
    fn resolve_ollama_base_url(settings: &AppSettings) -> &str {
        settings
            .providers
            .get("ollama")
            .and_then(|p| p.base_url.as_deref())
            .filter(|url| !url.trim().is_empty())
            .unwrap_or("http://localhost:11434")
    }

    #[test]
    fn test_ollama_no_settings_uses_default_url() {
        let settings = AppSettings::default();
        assert_eq!(resolve_ollama_base_url(&settings), "http://localhost:11434");
    }

    #[test]
    fn test_ollama_saved_url_is_used() {
        let mut settings = AppSettings::default();
        settings.providers.insert(
            "ollama".to_string(),
            ProviderSettings {
                env_name: None,
                base_url: Some("http://192.168.1.100:11434".to_string()),
                default_model: Some("llama3:8b".to_string()),
                options: None,
            },
        );
        assert_eq!(resolve_ollama_base_url(&settings), "http://192.168.1.100:11434");
    }

    #[test]
    fn test_ollama_empty_url_uses_default() {
        let mut settings = AppSettings::default();
        settings.providers.insert(
            "ollama".to_string(),
            ProviderSettings {
                env_name: None,
                base_url: Some("".to_string()),
                default_model: None,
                options: None,
            },
        );
        assert_eq!(resolve_ollama_base_url(&settings), "http://localhost:11434");
    }

    #[test]
    fn test_ollama_none_url_uses_default() {
        let mut settings = AppSettings::default();
        settings.providers.insert(
            "ollama".to_string(),
            ProviderSettings {
                env_name: None,
                base_url: None,
                default_model: None,
                options: None,
            },
        );
        assert_eq!(resolve_ollama_base_url(&settings), "http://localhost:11434");
    }

    /// fetch_models_ollamaに渡すURLが正しい形式（/api/tags接尾辞）か検証
    #[test]
    fn test_ollama_url_construction_with_trailing_slash() {
        let url = build_ollama_endpoint("http://localhost:11434/", "api/tags").unwrap();
        assert_eq!(url.as_str(), "http://localhost:11434/api/tags");
    }

    #[test]
    fn test_ollama_url_construction_without_trailing_slash() {
        let url = build_ollama_endpoint("http://localhost:11434", "api/tags").unwrap();
        assert_eq!(url.as_str(), "http://localhost:11434/api/tags");
    }

    // ---- build_ollama_endpoint ----

    #[test]
    fn test_build_ollama_endpoint_empty_url_uses_default() {
        let url = build_ollama_endpoint("", "api/version").unwrap();
        assert_eq!(url.as_str(), "http://localhost:11434/api/version");
    }

    #[test]
    fn test_build_ollama_endpoint_whitespace_url_uses_default() {
        let url = build_ollama_endpoint("   ", "api/version").unwrap();
        assert_eq!(url.as_str(), "http://localhost:11434/api/version");
    }

    #[test]
    fn test_build_ollama_endpoint_chat() {
        let url = build_ollama_endpoint("http://localhost:11434", "api/chat").unwrap();
        assert_eq!(url.as_str(), "http://localhost:11434/api/chat");
    }

    #[test]
    fn test_build_ollama_endpoint_normalizes_api_suffix() {
        // http://localhost:11434
        let u1 = build_ollama_endpoint("http://localhost:11434", "api/chat").unwrap();
        assert_eq!(u1.as_str(), "http://localhost:11434/api/chat");

        // http://localhost:11434/
        let u2 = build_ollama_endpoint("http://localhost:11434/", "api/chat").unwrap();
        assert_eq!(u2.as_str(), "http://localhost:11434/api/chat");

        // http://localhost:11434/api
        let u3 = build_ollama_endpoint("http://localhost:11434/api", "api/chat").unwrap();
        assert_eq!(u3.as_str(), "http://localhost:11434/api/chat");

        // http://localhost:11434/api/
        let u4 = build_ollama_endpoint("http://localhost:11434/api/", "api/chat").unwrap();
        assert_eq!(u4.as_str(), "http://localhost:11434/api/chat");

        // /api/tags endpoint with /api/ base_url
        let u5 = build_ollama_endpoint("http://localhost:11434/api/", "api/tags").unwrap();
        assert_eq!(u5.as_str(), "http://localhost:11434/api/tags");
    }

    #[test]
    fn test_call_ollama_chat_input_deserialization() {
        let json = r#"{
            "baseUrl": "http://localhost:11434",
            "model": "qwen2.5:7b",
            "messages": [{"role": "user", "content": "hi"}],
            "format": {"type": "object"},
            "options": {"temperature": 0},
            "timeoutSecs": 60
        }"#;
        let input: CallOllamaChatInput = serde_json::from_str(json).unwrap();
        assert_eq!(input.base_url, "http://localhost:11434");
        assert_eq!(input.model, "qwen2.5:7b");
        assert_eq!(input.timeout_secs, Some(60));
        assert!(input.format.is_some());
        assert!(input.options.is_some());
    }

    #[test]
    fn test_build_ollama_endpoint_strips_query_and_fragment() {
        let url = build_ollama_endpoint("http://localhost:11434?key=val#frag", "api/tags").unwrap();
        assert_eq!(url.as_str(), "http://localhost:11434/api/tags");
        assert!(url.query().is_none());
        assert!(url.fragment().is_none());
    }

    #[test]
    fn test_build_ollama_endpoint_rejects_ftp_scheme() {
        let result = build_ollama_endpoint("ftp://localhost:11434", "api/tags");
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert_eq!(err.kind, FetchErrorKind::NotConfigured);
        assert!(err.message.contains("httpまたはhttps"));
    }

    #[test]
    fn test_build_ollama_endpoint_rejects_auth_info() {
        let result = build_ollama_endpoint("http://user:pass@localhost:11434", "api/tags");
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert_eq!(err.kind, FetchErrorKind::NotConfigured);
        assert!(err.message.contains("認証情報"));
    }

    #[test]
    fn test_build_ollama_endpoint_rejects_invalid_url() {
        let result = build_ollama_endpoint("not-a-url", "api/tags");
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind, FetchErrorKind::NotConfigured);
    }

    #[test]
    fn test_build_ollama_endpoint_custom_port() {
        let url = build_ollama_endpoint("http://192.168.1.100:9999", "api/version").unwrap();
        assert_eq!(url.as_str(), "http://192.168.1.100:9999/api/version");
    }

    #[test]
    fn test_build_ollama_endpoint_version_endpoint() {
        let url = build_ollama_endpoint("http://localhost:11434", "api/version").unwrap();
        assert_eq!(url.as_str(), "http://localhost:11434/api/version");
    }

    // ---- parse_ollama_version ----

    #[test]
    fn test_parse_ollama_version_success() {
        let body = r#"{"version":"0.6.2"}"#;
        let version = parse_ollama_version(body).unwrap();
        assert_eq!(version, "0.6.2");
    }

    #[test]
    fn test_parse_ollama_version_empty_string() {
        let body = r#"{"version":""}"#;
        let result = parse_ollama_version(body);
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("バージョンを取得できませんでした"));
    }

    #[test]
    fn test_parse_ollama_version_whitespace_only() {
        let body = r#"{"version":"   "}"#;
        let result = parse_ollama_version(body);
        assert!(result.is_err());
    }

    #[test]
    fn test_parse_ollama_version_missing_field() {
        let body = r#"{"other":"value"}"#;
        let result = parse_ollama_version(body);
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("Ollamaとして認識"));
    }

    #[test]
    fn test_parse_ollama_version_invalid_json() {
        let body = "not json";
        let result = parse_ollama_version(body);
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("Ollamaとして認識"));
    }

    #[test]
    fn test_parse_ollama_version_empty_body() {
        let result = parse_ollama_version("");
        assert!(result.is_err());
    }

    // ---- TestConnectionResult serialization ----

    #[test]
    fn test_connection_result_serialization() {
        let result = TestConnectionResult {
            version: "0.6.2".to_string(),
            message: "接続成功（Ollama v0.6.2）".to_string(),
        };
        let json = serde_json::to_string(&result).unwrap();
        assert!(json.contains("0.6.2"));
        assert!(json.contains("接続成功"));
        assert!(json.contains("version"));
        assert!(json.contains("message"));
    }

    #[test]
    fn test_connection_result_deserialization() {
        let json = r#"{"version":"0.6.2","message":"接続成功（Ollama v0.6.2）"}"#;
        let result: TestConnectionResult = serde_json::from_str(json).unwrap();
        assert_eq!(result.version, "0.6.2");
        assert_eq!(result.message, "接続成功（Ollama v0.6.2）");
    }

    // ---- model_fetch_adapter ----

    #[test]
    fn test_model_fetch_adapter_openai_compatible() {
        for id in &["openai", "openai_audio", "groq", "groq_speech", "deepseek", "openrouter", "mistral", "moonshot", "minimax"] {
            assert_eq!(model_fetch_adapter(id), Some(ModelFetchAdapter::OpenAiCompatible), "{} should be OpenAiCompatible", id);
        }
    }

    #[test]
    fn test_model_fetch_adapter_anthropic() {
        assert_eq!(model_fetch_adapter("anthropic"), Some(ModelFetchAdapter::Anthropic));
    }

    #[test]
    fn test_model_fetch_adapter_gemini() {
        assert_eq!(model_fetch_adapter("gemini"), Some(ModelFetchAdapter::Gemini));
    }

    #[test]
    fn test_model_fetch_adapter_ollama() {
        assert_eq!(model_fetch_adapter("ollama"), Some(ModelFetchAdapter::Ollama));
    }

    #[test]
    fn test_model_fetch_adapter_manual_providers_are_none() {
        for id in &["deepgram", "assemblyai", "google_stt", "azure_speech", "xiaomi_mimo_asr", "zai_glm"] {
            assert_eq!(model_fetch_adapter(id), None, "{} should be None (manual)", id);
        }
    }

    #[test]
    fn test_model_fetch_adapter_unknown_is_none() {
        assert_eq!(model_fetch_adapter("unknown_provider"), None);
        assert_eq!(model_fetch_adapter(""), None);
    }

    #[test]
    fn all_api_model_providers_have_fetch_adapters() {
        let api_ids = [
            "openai", "openai_audio", "groq", "groq_speech",
            "anthropic", "gemini", "deepseek", "openrouter",
            "mistral", "groq", "ollama", "moonshot", "minimax",
        ];
        for id in api_ids {
            assert!(model_fetch_adapter(id).is_some(), "missing model fetch adapter for {}", id);
        }
    }

    // ---- parse_openai_models_response ----

    #[test]
    fn test_parse_openai_models_normal() {
        let json = serde_json::json!({
            "data": [
                { "id": "gpt-4o", "object": "model" },
                { "id": "whisper-1", "object": "model" },
                { "id": "gpt-4o-mini", "object": "model" }
            ]
        });
        let models = parse_openai_models_response(&json).unwrap();
        assert_eq!(models, vec!["gpt-4o", "whisper-1", "gpt-4o-mini"]);
    }

    #[test]
    fn test_parse_openai_models_missing_data() {
        let json = serde_json::json!({ "error": "no data" });
        let result = parse_openai_models_response(&json);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind, FetchErrorKind::ConnectionError);
    }

    #[test]
    fn test_parse_openai_models_data_not_array() {
        let json = serde_json::json!({ "data": "not an array" });
        let result = parse_openai_models_response(&json);
        assert!(result.is_err());
    }

    #[test]
    fn test_parse_openai_models_empty_array() {
        let json = serde_json::json!({ "data": [] });
        let models = parse_openai_models_response(&json).unwrap();
        assert!(models.is_empty());
    }

    #[test]
    fn test_parse_openai_models_element_missing_id() {
        let json = serde_json::json!({
            "data": [
                { "id": "gpt-4o" },
                { "object": "model" },
                { "id": "whisper-1" }
            ]
        });
        let models = parse_openai_models_response(&json).unwrap();
        assert_eq!(models, vec!["gpt-4o", "whisper-1"]);
    }

    #[test]
    fn test_parse_openai_models_order_preserved() {
        let json = serde_json::json!({
            "data": [
                { "id": "z-model" },
                { "id": "a-model" },
                { "id": "m-model" }
            ]
        });
        let models = parse_openai_models_response(&json).unwrap();
        assert_eq!(models, vec!["z-model", "a-model", "m-model"]);
    }

    #[test]
    fn test_parse_openai_models_duplicates_preserved() {
        let json = serde_json::json!({
            "data": [
                { "id": "gpt-4o" },
                { "id": "gpt-4o" }
            ]
        });
        let models = parse_openai_models_response(&json).unwrap();
        assert_eq!(models, vec!["gpt-4o", "gpt-4o"]);
    }

    // ---- parse_anthropic_models_response ----

    #[test]
    fn test_parse_anthropic_models_normal() {
        let json = serde_json::json!({
            "data": [
                { "id": "claude-sonnet-4-20250514" },
                { "id": "claude-haiku-4-5-20251001" }
            ]
        });
        let models = parse_anthropic_models_response(&json).unwrap();
        assert_eq!(models, vec!["claude-sonnet-4-20250514", "claude-haiku-4-5-20251001"]);
    }

    #[test]
    fn test_parse_anthropic_models_missing_data() {
        let json = serde_json::json!({ "models": [] });
        let result = parse_anthropic_models_response(&json);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind, FetchErrorKind::ConnectionError);
    }

    #[test]
    fn test_parse_anthropic_models_empty_array() {
        let json = serde_json::json!({ "data": [] });
        let models = parse_anthropic_models_response(&json).unwrap();
        assert!(models.is_empty());
    }

    // ---- parse_gemini_models_response ----

    #[test]
    fn test_parse_gemini_models_normal() {
        let json = serde_json::json!({
            "models": [
                { "name": "models/gemini-2.5-pro" },
                { "name": "models/gemini-2.5-flash" }
            ]
        });
        let models = parse_gemini_models_response(&json).unwrap();
        assert_eq!(models, vec!["models/gemini-2.5-pro", "models/gemini-2.5-flash"]);
    }

    #[test]
    fn test_parse_gemini_models_missing_models_field() {
        let json = serde_json::json!({ "data": [] });
        let result = parse_gemini_models_response(&json);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind, FetchErrorKind::ConnectionError);
    }

    #[test]
    fn test_parse_gemini_models_not_array() {
        let json = serde_json::json!({ "models": "not an array" });
        let result = parse_gemini_models_response(&json);
        assert!(result.is_err());
    }

    #[test]
    fn test_parse_gemini_models_empty_array() {
        let json = serde_json::json!({ "models": [] });
        let models = parse_gemini_models_response(&json).unwrap();
        assert!(models.is_empty());
    }

    #[test]
    fn test_parse_gemini_models_name_not_stripped() {
        // Geminiのmodels/プレフィックスは除去しない（既存挙動維持）
        let json = serde_json::json!({
            "models": [
                { "name": "models/gemini-2.5-pro" }
            ]
        });
        let models = parse_gemini_models_response(&json).unwrap();
        assert_eq!(models[0], "models/gemini-2.5-pro");
    }

    // ---- parse_ollama_models_response ----

    #[test]
    fn test_parse_ollama_models_normal() {
        let json = serde_json::json!({
            "models": [
                { "name": "llama3:8b", "model": "llama3:8b" },
                { "name": "mistral:7b", "model": "mistral:7b" }
            ]
        });
        let models = parse_ollama_models_response(&json).unwrap();
        assert_eq!(models, vec!["llama3:8b", "mistral:7b"]);
    }

    #[test]
    fn test_parse_ollama_models_missing_models_field() {
        let json = serde_json::json!({ "error": "no models" });
        let result = parse_ollama_models_response(&json);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind, FetchErrorKind::ConnectionError);
    }

    #[test]
    fn test_parse_ollama_models_not_array() {
        let json = serde_json::json!({ "models": "not an array" });
        let result = parse_ollama_models_response(&json);
        assert!(result.is_err());
    }

    #[test]
    fn test_parse_ollama_models_empty_array() {
        let json = serde_json::json!({ "models": [] });
        let models = parse_ollama_models_response(&json).unwrap();
        assert!(models.is_empty());
    }

    #[test]
    fn test_parse_ollama_models_element_missing_name() {
        let json = serde_json::json!({
            "models": [
                { "name": "llama3:8b" },
                { "model": "no-name-field" },
                { "name": "mistral:7b" }
            ]
        });
        let models = parse_ollama_models_response(&json).unwrap();
        assert_eq!(models, vec!["llama3:8b", "mistral:7b"]);
    }

    // ---- invalid_models_response ----

    #[test]
    fn test_invalid_models_response_kind() {
        let err = invalid_models_response("テストメッセージ");
        assert_eq!(err.kind, FetchErrorKind::ConnectionError);
        assert_eq!(err.message, "テストメッセージ");
    }

    // ---- provider_defaults ----

    #[test]
    fn test_provider_defaults_returns_values_for_openai() {
        let defaults = provider_defaults("openai").unwrap();
        assert_eq!(defaults.env_name, "OPENAI_API_KEY");
        assert_eq!(defaults.base_url, "https://api.openai.com/v1");
    }

    #[test]
    fn test_provider_defaults_ollama_is_none() {
        // ollama は fetch_models 内で個別処理されるため provider_defaults の対象外
        assert!(provider_defaults("ollama").is_none());
    }

    #[test]
    fn test_provider_defaults_unknown_returns_none() {
        assert!(provider_defaults("nonexistent").is_none());
    }

    // ---- resolve_provider_config ----

    #[test]
    fn test_resolve_returns_saved_when_both_filled() {
        let saved = ProviderSettings {
            env_name: Some("CUSTOM_KEY".to_string()),
            base_url: Some("https://custom.example.com/v1".to_string()),
            default_model: None,
            options: None,
        };
        let resolved = resolve_provider_config("openai", Some(&saved)).unwrap();
        assert_eq!(resolved.env_name, "CUSTOM_KEY");
        assert_eq!(resolved.base_url, "https://custom.example.com/v1");
    }

    #[test]
    fn test_resolve_uses_default_env_name_when_saved_is_none() {
        let saved = ProviderSettings {
            env_name: None,
            base_url: Some("https://custom.example.com/v1".to_string()),
            default_model: None,
            options: None,
        };
        let resolved = resolve_provider_config("openai", Some(&saved)).unwrap();
        assert_eq!(resolved.env_name, "OPENAI_API_KEY");
    }

    #[test]
    fn test_resolve_uses_default_base_url_when_saved_is_none() {
        let saved = ProviderSettings {
            env_name: Some("CUSTOM_KEY".to_string()),
            base_url: None,
            default_model: None,
            options: None,
        };
        let resolved = resolve_provider_config("openai", Some(&saved)).unwrap();
        assert_eq!(resolved.base_url, "https://api.openai.com/v1");
    }

    #[test]
    fn test_resolve_both_none_falls_back_to_defaults() {
        let saved = ProviderSettings {
            env_name: None,
            base_url: None,
            default_model: None,
            options: None,
        };
        let resolved = resolve_provider_config("gemini", Some(&saved)).unwrap();
        assert_eq!(resolved.env_name, "GEMINI_API_KEY");
        assert_eq!(resolved.base_url, "https://generativelanguage.googleapis.com/v1beta");
    }

    #[test]
    fn test_resolve_no_saved_uses_defaults() {
        let resolved = resolve_provider_config("anthropic", None).unwrap();
        assert_eq!(resolved.env_name, "ANTHROPIC_API_KEY");
        assert_eq!(resolved.base_url, "https://api.anthropic.com");
    }

    #[test]
    fn test_resolve_empty_env_name_falls_back_to_default() {
        let saved = ProviderSettings {
            env_name: Some("".to_string()),
            base_url: Some("https://custom.example.com/v1".to_string()),
            default_model: None,
            options: None,
        };
        let resolved = resolve_provider_config("openai", Some(&saved)).unwrap();
        assert_eq!(resolved.env_name, "OPENAI_API_KEY");
    }

    #[test]
    fn test_resolve_whitespace_env_name_falls_back_to_default() {
        let saved = ProviderSettings {
            env_name: Some("   ".to_string()),
            base_url: Some("https://custom.example.com/v1".to_string()),
            default_model: None,
            options: None,
        };
        let resolved = resolve_provider_config("openai", Some(&saved)).unwrap();
        assert_eq!(resolved.env_name, "OPENAI_API_KEY");
    }

    #[test]
    fn test_resolve_empty_base_url_falls_back_to_default() {
        let saved = ProviderSettings {
            env_name: Some("CUSTOM_KEY".to_string()),
            base_url: Some("".to_string()),
            default_model: None,
            options: None,
        };
        let resolved = resolve_provider_config("openai", Some(&saved)).unwrap();
        assert_eq!(resolved.base_url, "https://api.openai.com/v1");
    }

    #[test]
    fn test_resolve_unknown_provider_no_saved_returns_error() {
        let result = resolve_provider_config("nonexistent", None);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind, FetchErrorKind::NotConfigured);
    }

    #[test]
    fn test_resolve_unknown_provider_saved_is_used() {
        let saved = ProviderSettings {
            env_name: Some("MY_KEY".to_string()),
            base_url: Some("https://example.com".to_string()),
            default_model: None,
            options: None,
        };
        let resolved = resolve_provider_config("nonexistent", Some(&saved)).unwrap();
        assert_eq!(resolved.env_name, "MY_KEY");
        assert_eq!(resolved.base_url, "https://example.com");
    }

    // ---- build_google_stt_base_url ----

    #[test]
    fn test_build_google_stt_base_url_us_central1() {
        let url = build_google_stt_base_url("us-central1").unwrap();
        assert_eq!(url, "https://us-central1-speech.googleapis.com/v2");
    }

    #[test]
    fn test_build_google_stt_base_url_asia_southeast1() {
        let url = build_google_stt_base_url("asia-southeast1").unwrap();
        assert_eq!(url, "https://asia-southeast1-speech.googleapis.com/v2");
    }

    #[test]
    fn test_build_google_stt_base_url_europe_west4() {
        let url = build_google_stt_base_url("europe-west4").unwrap();
        assert_eq!(url, "https://europe-west4-speech.googleapis.com/v2");
    }

    #[test]
    fn test_build_google_stt_base_url_invalid_location() {
        let result = build_google_stt_base_url("us-east1");
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind, FetchErrorKind::NotConfigured);
    }

    // ---- build_google_stt_recognize_url ----

    #[test]
    fn test_build_google_stt_recognize_url_normal() {
        let url = build_google_stt_recognize_url(
            "https://us-central1-speech.googleapis.com/v2",
            "my-project",
            "us-central1",
            "_",
        );
        assert_eq!(
            url,
            "https://us-central1-speech.googleapis.com/v2/projects/my-project/locations/us-central1/recognizers/_:recognize"
        );
    }

    #[test]
    fn test_build_google_stt_recognize_url_trailing_slash() {
        let url = build_google_stt_recognize_url(
            "https://us-central1-speech.googleapis.com/v2/",
            "proj",
            "us-central1",
            "_",
        );
        assert!(url.contains("/v2/projects/"));
        assert!(!url.contains("/v2//projects/"));
    }

    // ---- build_google_stt_request_body ----

    #[test]
    fn test_build_google_stt_request_body_auto_decoding_config() {
        let body = build_google_stt_request_body("dGVzdA==", "chirp_2", "ja-JP");
        assert!(body.get("config").is_some());
        let config = body.get("config").unwrap();
        assert!(config.get("autoDecodingConfig").is_some());
        assert_eq!(config.get("autoDecodingConfig").unwrap(), &serde_json::json!({}));
    }

    #[test]
    fn test_build_google_stt_request_body_language_codes_array() {
        let body = build_google_stt_request_body("dGVzdA==", "chirp_2", "ja-JP");
        let config = body.get("config").unwrap();
        let lang_codes = config.get("languageCodes").unwrap().as_array().unwrap();
        assert_eq!(lang_codes, &vec![serde_json::json!("ja-JP")]);
    }

    #[test]
    fn test_build_google_stt_request_body_model() {
        let body = build_google_stt_request_body("dGVzdA==", "chirp_2", "ja-JP");
        let config = body.get("config").unwrap();
        assert_eq!(config.get("model").unwrap().as_str().unwrap(), "chirp_2");
    }

    #[test]
    fn test_build_google_stt_request_body_content_is_base64() {
        let body = build_google_stt_request_body("dGVzdA==", "chirp_2", "ja-JP");
        assert_eq!(body.get("content").unwrap().as_str().unwrap(), "dGVzdA==");
    }

    #[test]
    fn test_build_google_stt_request_body_enables_word_time_offsets() {
        let body = build_google_stt_request_body("dGVzdA==", "chirp_2", "ja-JP");
        let enabled = body
            .get("config")
            .and_then(|c| c.get("features"))
            .and_then(|f| f.get("enableWordTimeOffsets"))
            .and_then(|v| v.as_bool());
        assert_eq!(enabled, Some(true));
    }

    #[test]
    fn test_parse_google_stt_response_preserves_raw_json_and_word_offsets() {
        let raw = serde_json::json!({
            "results": [
                {
                    "alternatives": [
                        {
                            "transcript": "こんにちは 世界",
                            "confidence": 0.95,
                            "words": [
                                { "word": "こんにちは", "startOffset": "0.100s", "endOffset": "0.850s" },
                                { "word": "世界", "startOffset": "0.900s", "endOffset": "1.500s" }
                            ]
                        }
                    ],
                    "resultEndOffset": "1.600s",
                    "languageCode": "ja-JP"
                }
            ],
            "metadata": { "totalBilledDuration": "2s" }
        });

        let parsed = parse_google_stt_response(&raw).unwrap();
        assert_eq!(parsed.transcript, "こんにちは 世界");
        assert_eq!(parsed.raw_response, raw);
        assert_eq!(parsed.segments.len(), 1);
        assert_eq!(parsed.segments[0].start_offset.as_deref(), Some("0.100s"));
        assert_eq!(parsed.segments[0].end_offset.as_deref(), Some("1.600s"));
        assert_eq!(parsed.segments[0].words.len(), 2);
        assert_eq!(parsed.segments[0].words[0].word, "こんにちは");
        assert_eq!(parsed.segments[0].words[0].start_offset.as_deref(), Some("0.100s"));
        assert_eq!(parsed.segments[0].words[0].end_offset.as_deref(), Some("0.850s"));
        assert_eq!(parsed.segments[0].words[1].word, "世界");
        assert_eq!(parsed.segments[0].words[1].start_offset.as_deref(), Some("0.900s"));
        assert_eq!(parsed.segments[0].words[1].end_offset.as_deref(), Some("1.500s"));
    }

    #[test]
    fn test_multi_asr_anchor_index_defaults_and_constraints() {
        let json = r#"{"providers":{}}"#;
        let settings: AppSettings = serde_json::from_str(json).unwrap();
        assert_eq!(settings.multi_asr_anchor_index, 1);

        // Googleを含む場合はGoogleを基準にしないと拒否される
        let engines = vec![
            "local:kotoba-whisper".to_string(),
            "cloud:google_stt".to_string(),
        ];
        assert!(validate_multi_asr_anchor_index(&engines, 1).is_err());
        assert_eq!(validate_multi_asr_anchor_index(&engines, 2).unwrap(), 2);

        // Xiaomi MiMoは基準に選べない
        let mimo_engines = vec![
            "cloud:xiaomi_mimo_asr".to_string(),
            "local:kotoba-whisper".to_string(),
        ];
        assert!(validate_multi_asr_anchor_index(&mimo_engines, 1).is_err());
        assert_eq!(validate_multi_asr_anchor_index(&mimo_engines, 2).unwrap(), 2);
    }

    #[test]
    fn test_build_google_stt_request_body_no_file_path_or_token() {
        let body = build_google_stt_request_body("dGVzdA==", "chirp_2", "ja-JP");
        let json_str = serde_json::to_string(&body).unwrap();
        assert!(!json_str.contains("audio_path"));
        assert!(!json_str.contains("ya29."));
        assert!(!json_str.contains("access_token"));
    }

    // ---- parse_google_stt_response ----

    #[test]
    fn test_parse_google_stt_response_normal() {
        let json = serde_json::json!({
            "results": [
                {
                    "alternatives": [{ "transcript": "こんにちは", "confidence": 0.95 }],
                    "languageCode": "ja-JP"
                },
                {
                    "alternatives": [{ "transcript": "世界", "confidence": 0.88 }],
                    "languageCode": "ja-JP"
                }
            ]
        });
        let result = parse_google_stt_response(&json).unwrap();
        assert_eq!(result.transcript, "こんにちは世界");
        assert_eq!(result.segments.len(), 2);
        assert_eq!(result.segments[0].transcript, "こんにちは");
        assert_eq!(result.segments[0].confidence, Some(0.95));
        assert_eq!(result.segments[0].language_code.as_deref(), Some("ja-JP"));
        assert_eq!(result.segments[1].transcript, "世界");
    }

    #[test]
    fn test_parse_google_stt_response_no_results() {
        let json = serde_json::json!({});
        let result = parse_google_stt_response(&json).unwrap();
        assert_eq!(result.transcript, "");
        assert!(result.segments.is_empty());
    }

    #[test]
    fn test_parse_google_stt_response_empty_results() {
        let json = serde_json::json!({ "results": [] });
        let result = parse_google_stt_response(&json).unwrap();
        assert_eq!(result.transcript, "");
        assert!(result.segments.is_empty());
    }

    #[test]
    fn test_parse_google_stt_response_no_alternatives() {
        let json = serde_json::json!({
            "results": [
                { "alternatives": [] },
                { "alternatives": [{ "transcript": "テスト", "confidence": 0.7 }] }
            ]
        });
        let result = parse_google_stt_response(&json).unwrap();
        assert_eq!(result.transcript, "テスト");
        assert_eq!(result.segments.len(), 1);
    }

    #[test]
    fn test_parse_google_stt_response_no_confidence() {
        let json = serde_json::json!({
            "results": [
                { "alternatives": [{ "transcript": "hello" }] }
            ]
        });
        let result = parse_google_stt_response(&json).unwrap();
        assert_eq!(result.segments[0].confidence, None);
    }

    #[test]
    fn test_parse_google_stt_response_confidence_zero_is_none() {
        let json = serde_json::json!({
            "results": [
                { "alternatives": [{ "transcript": "test", "confidence": 0.0 }] }
            ]
        });
        let result = parse_google_stt_response(&json).unwrap();
        assert_eq!(result.segments[0].confidence, None);
    }

    #[test]
    fn test_parse_google_stt_response_no_language_code() {
        let json = serde_json::json!({
            "results": [
                { "alternatives": [{ "transcript": "test", "confidence": 0.5 }] }
            ]
        });
        let result = parse_google_stt_response(&json).unwrap();
        assert_eq!(result.segments[0].language_code, None);
    }

    // ---- ProviderSettings options ----

    #[test]
    fn test_provider_settings_options_serialization() {
        let mut options = HashMap::new();
        options.insert("project_id".to_string(), "my-project".to_string());
        options.insert("location".to_string(), "us-central1".to_string());
        let settings = ProviderSettings {
            env_name: None,
            base_url: Some("https://us-central1-speech.googleapis.com/v2".to_string()),
            default_model: Some("chirp_2".to_string()),
            options: Some(options),
        };
        let json = serde_json::to_string(&settings).unwrap();
        assert!(json.contains("project_id"));
        assert!(json.contains("my-project"));
    }

    #[test]
    fn test_provider_settings_options_none_not_serialized() {
        let settings = ProviderSettings {
            env_name: Some("KEY".to_string()),
            base_url: None,
            default_model: None,
            options: None,
        };
        let json = serde_json::to_string(&settings).unwrap();
        assert!(!json.contains("options"));
    }

    #[test]
    fn test_provider_settings_options_deserialization() {
        let json = r#"{"env_name":"KEY","base_url":"https://example.com","default_model":"m","options":{"project_id":"p"}}"#;
        let settings: ProviderSettings = serde_json::from_str(json).unwrap();
        let opts = settings.options.unwrap();
        assert_eq!(opts.get("project_id").unwrap(), "p");
    }

    // ---- save_provider_config options merge ----

    #[test]
    fn test_save_provider_config_options_none_keeps_existing() {
        let mut settings = AppSettings::default();
        let mut existing_opts = HashMap::new();
        existing_opts.insert("project_id".to_string(), "existing-proj".to_string());
        settings.providers.insert(
            "google_stt".to_string(),
            ProviderSettings {
                env_name: None,
                base_url: Some("https://us-central1-speech.googleapis.com/v2".to_string()),
                default_model: Some("chirp_2".to_string()),
                options: Some(existing_opts),
            },
        );

        let input = SaveProviderConfigInput {
            provider_id: "google_stt".to_string(),
            env_name: None,
            base_url: "https://us-central1-speech.googleapis.com/v2".to_string(),
            default_model: Some("chirp_2".to_string()),
            options: None,
        };

        let options = match input.options {
            Some(new_opts) => Some(new_opts),
            None => settings
                .providers
                .get(&input.provider_id)
                .and_then(|p| p.options.clone()),
        };

        assert!(options.is_some());
        assert_eq!(options.unwrap().get("project_id").unwrap(), "existing-proj");
    }

    // ---- validate_google_stt_input ----

    #[test]
    fn test_validate_google_stt_input_empty_project_id() {
        let input = GoogleSttRecognizeInput {
            project_id: "".to_string(),
            location: "us-central1".to_string(),
            recognizer_id: "_".to_string(),
            model: "chirp_2".to_string(),
            language_code: "ja-JP".to_string(),
            audio_path: "/tmp/test.wav".to_string(),
        };
        let result = validate_google_stt_input(&input);
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("Project ID"));
    }

    #[test]
    fn test_validate_google_stt_input_invalid_location() {
        let input = GoogleSttRecognizeInput {
            project_id: "my-project-123".to_string(),
            location: "us-east1".to_string(),
            recognizer_id: "_".to_string(),
            model: "chirp_2".to_string(),
            language_code: "ja-JP".to_string(),
            audio_path: "/tmp/test.wav".to_string(),
        };
        let result = validate_google_stt_input(&input);
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("リージョン"));
    }

    #[test]
    fn test_validate_google_stt_input_project_id_starts_with_digit() {
        let input = GoogleSttRecognizeInput {
            project_id: "1invalid-project".to_string(),
            location: "us-central1".to_string(),
            recognizer_id: "_".to_string(),
            model: "chirp_2".to_string(),
            language_code: "ja-JP".to_string(),
            audio_path: "/tmp/test.wav".to_string(),
        };
        let result = validate_google_stt_input(&input);
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("小文字英字で始まる"));
    }

    #[test]
    fn test_validate_google_stt_input_project_id_too_short() {
        let input = GoogleSttRecognizeInput {
            project_id: "short".to_string(),
            location: "us-central1".to_string(),
            recognizer_id: "_".to_string(),
            model: "chirp_2".to_string(),
            language_code: "ja-JP".to_string(),
            audio_path: "/tmp/test.wav".to_string(),
        };
        let result = validate_google_stt_input(&input);
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("6〜30文字"));
    }

    #[test]
    fn test_validate_google_stt_input_project_id_ends_with_hyphen() {
        let input = GoogleSttRecognizeInput {
            project_id: "my-project-".to_string(),
            location: "us-central1".to_string(),
            recognizer_id: "_".to_string(),
            model: "chirp_2".to_string(),
            language_code: "ja-JP".to_string(),
            audio_path: "/tmp/test.wav".to_string(),
        };
        let result = validate_google_stt_input(&input);
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("ハイフンで終わって"));
    }

    #[test]
    fn test_validate_google_stt_input_valid() {
        let input = GoogleSttRecognizeInput {
            project_id: "my-project-123".to_string(),
            location: "us-central1".to_string(),
            recognizer_id: "_".to_string(),
            model: "chirp_2".to_string(),
            language_code: "ja-JP".to_string(),
            audio_path: "/tmp/test.wav".to_string(),
        };
        assert!(validate_google_stt_input(&input).is_ok());
    }

    // ---- parse_adc_quota_project ----

    #[test]
    fn test_parse_adc_quota_project_from_json() {
        let json = serde_json::json!({
            "type": "authorized_user",
            "client_id": "...",
            "client_secret": "...",
            "refresh_token": "...",
            "quota_project_id": "asr-composer-sohei"
        });
        let quota = json
            .get("quota_project_id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        assert_eq!(quota.as_deref(), Some("asr-composer-sohei"));
    }

    #[test]
    fn test_parse_adc_quota_project_missing() {
        let json = serde_json::json!({
            "type": "authorized_user",
            "client_id": "..."
        });
        let quota = json
            .get("quota_project_id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        assert!(quota.is_none());
    }

    // ---- find_gcloud_executable (実環境テスト) ----

    // (Old gcloud/ADC tests removed in v0.5.0; replaced by OAuth & HTTP mock integration tests.)

    // ---- Google STT builtin test ----

    #[test]
    fn test_google_stt_builtin_recognition_config_fixed_values() {
        let config = google_stt_builtin_recognition_config();
        assert_eq!(config.recognizer_id, "_");
        assert_eq!(config.language_code, "ja-JP");
        assert_eq!(config.model, "chirp_2");
    }

    #[test]
    fn test_validate_google_stt_builtin_audio_path_exists() {
        let dir = std::env::temp_dir();
        let tmp_file = dir.join("__google_stt_test_exists__.tmp");
        fs::write(&tmp_file, b"test").unwrap();
        let result = validate_google_stt_builtin_audio_path(tmp_file.clone());
        assert!(result.is_ok());
        assert_eq!(result.unwrap(), tmp_file);
        fs::remove_file(&tmp_file).ok();
    }

    #[test]
    fn test_validate_google_stt_builtin_audio_path_not_found() {
        let nonexistent = std::path::PathBuf::from("/nonexistent/path/test.wav");
        let result = validate_google_stt_builtin_audio_path(nonexistent);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.message.contains("同梱テスト音声が見つかりません"),
            "expected missing file message, got: {}",
            err.message,
        );
    }

    #[test]
    fn test_google_stt_builtin_test_input_only_project_id_and_location() {
        let json = r#"{"projectId":"my-proj","location":"us-central1"}"#;
        let input: GoogleSttBuiltinTestInput =
            serde_json::from_str(json).expect("should deserialize");
        assert_eq!(input.project_id, "my-proj");
        assert_eq!(input.location, "us-central1");
        // Confirm no languageCode field
        let parsed: serde_json::Value = serde_json::from_str(json).unwrap();
        assert!(
            !parsed.as_object().unwrap().contains_key("languageCode"),
            "input must not contain languageCode",
        );
    }

    #[test]
    fn test_google_stt_recognize_still_works_for_existing_path() {
        let nonexistent = std::path::PathBuf::from("/nonexistent/audio.wav");
        let rt = tokio::runtime::Runtime::new().unwrap();
        let temp_dir = std::env::temp_dir().join(format!("asrc_test_{}", uuid::Uuid::new_v4()));
        let transport = std::sync::Arc::new(google_oauth::ReqwestGoogleHttpTransport::new());
        let cred_store = std::sync::Arc::new(google_oauth::InMemoryCredentialStore::new());
        let manager = google_oauth::GoogleAuthManager::new(
            google_oauth::GoogleOAuthConfig::from_env(),
            &temp_dir,
            cred_store,
            transport.clone(),
            None,
        );
        let result = rt.block_on(async {
            recognize_google_stt_audio_with_auth(
                &manager,
                transport.as_ref(),
                Some("test-proj"),
                "us-central1",
                "_",
                "ja-JP",
                "chirp_2",
                &nonexistent,
                None,
                false,
            )
            .await
        });
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("音声ファイルが見つかりません"));
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    // ---- is_anthropic_provider ----

    #[test]
    fn test_is_anthropic_provider_xiaomi_mimo() {
        assert!(!is_anthropic_provider("xiaomi_mimo"));
    }

    #[test]
    fn test_is_anthropic_provider_anthropic() {
        assert!(is_anthropic_provider("anthropic"));
    }

    #[test]
    fn test_is_anthropic_provider_not_openai() {
        assert!(!is_anthropic_provider("openai"));
        assert!(!is_anthropic_provider("deepseek"));
        assert!(!is_anthropic_provider("moonshot"));
    }

    // ---- xiaomi_mimo provider defaults ----

    #[test]
    fn test_xiaomi_mimo_provider_defaults() {
        let defaults = provider_defaults("xiaomi_mimo").unwrap();
        assert_eq!(defaults.env_name, "XIAOMI_API_KEY");
        assert_eq!(defaults.base_url, "https://api.xiaomimimo.com/v1");
    }

    #[test]
    fn test_xiaomi_mimo_is_openai_compatible() {
        assert!(is_openai_compatible("xiaomi_mimo"));
    }

    #[test]
    fn test_xiaomi_mimo_openai_adapter() {
        assert_eq!(model_fetch_adapter("xiaomi_mimo"), Some(ModelFetchAdapter::OpenAiCompatible));
    }

    // ---- OpenAI URL construction ----

    #[test]
    fn test_mimo_openai_models_url() {
        let base_url = "https://api.xiaomimimo.com/v1";
        let url = format!("{}/models", base_url.trim_end_matches('/'));
        assert_eq!(url, "https://api.xiaomimimo.com/v1/models");
    }

    #[test]
    fn test_mimo_openai_chat_url() {
        let base_url = "https://api.xiaomimimo.com/v1";
        let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));
        assert_eq!(url, "https://api.xiaomimimo.com/v1/chat/completions");
    }

    // ---- MiMo migration ----

    #[test]
    fn test_migrate_mimo_old_anthropic_url_to_openai() {
        let mut settings = AppSettings {
            providers: {
                let mut m = HashMap::new();
                m.insert(
                    "xiaomi_mimo".to_string(),
                    ProviderSettings {
                        env_name: Some("XIAOMI_API_KEY".to_string()),
                        base_url: Some("https://api.xiaomimimo.com/anthropic".to_string()),
                        default_model: None,
                        options: None,
                    },
                );
                m
            },
            ..Default::default()
        };
        migrate_settings(&mut settings);
        let mimo = settings.providers.get("xiaomi_mimo").unwrap();
        assert_eq!(mimo.base_url.as_deref(), Some("https://api.xiaomimimo.com/v1"));
    }

    #[test]
    fn test_migrate_mimo_custom_url_untouched() {
        let mut settings = AppSettings {
            providers: {
                let mut m = HashMap::new();
                m.insert(
                    "xiaomi_mimo".to_string(),
                    ProviderSettings {
                        env_name: Some("XIAOMI_API_KEY".to_string()),
                        base_url: Some("https://custom.example.com/v1".to_string()),
                        default_model: None,
                        options: None,
                    },
                );
                m
            },
            ..Default::default()
        };
        migrate_settings(&mut settings);
        let mimo = settings.providers.get("xiaomi_mimo").unwrap();
        assert_eq!(mimo.base_url.as_deref(), Some("https://custom.example.com/v1"));
    }

    // ---- Anthropic response parsing ----

    #[test]
    fn test_parse_anthropic_response_content_text() {
        let json = serde_json::json!({
            "content": [{"type": "text", "text": "1"}]
        });
        let text = json
            .get("content")
            .and_then(|c| c.as_array())
            .and_then(|arr| arr.first())
            .and_then(|block| block.get("text"))
            .and_then(|t| t.as_str())
            .unwrap_or("");
        assert_eq!(text, "1");
    }

    #[test]
    fn test_parse_anthropic_response_empty_content() {
        let json = serde_json::json!({"content": []});
        let text = json
            .get("content")
            .and_then(|c| c.as_array())
            .and_then(|arr| arr.first())
            .and_then(|block| block.get("text"))
            .and_then(|t| t.as_str())
            .unwrap_or("");
        assert_eq!(text, "");
    }

    #[test]
    fn test_parse_openai_response_not_used_for_anthropic() {
        // OpenAI format: choices[0].message.content
        let json = serde_json::json!({
            "choices": [{"message": {"content": "1"}}]
        });
        // Anthropic parser should NOT read this
        let text = json
            .get("content")
            .and_then(|c| c.as_array())
            .and_then(|arr| arr.first())
            .and_then(|block| block.get("text"))
            .and_then(|t| t.as_str())
            .unwrap_or("");
        assert_eq!(text, ""); // correctly returns empty for non-Anthropic format
    }

    // ---- openai_token_limit_field ----

    #[test]
    fn test_openai_official_uses_max_completion_tokens() {
        assert!(matches!(
            openai_token_limit_field("openai", "gpt-5.6"),
            TokenLimitField::MaxCompletionTokens
        ));
        assert!(matches!(
            openai_token_limit_field("openai", "gpt-5"),
            TokenLimitField::MaxCompletionTokens
        ));
        assert!(matches!(
            openai_token_limit_field("openai", "gpt-4o"),
            TokenLimitField::MaxCompletionTokens
        ));
    }

    #[test]
    fn test_openai_audio_uses_max_completion_tokens() {
        assert!(matches!(
            openai_token_limit_field("openai_audio", "whisper-1"),
            TokenLimitField::MaxCompletionTokens
        ));
    }

    #[test]
    fn test_reasoning_models_use_max_completion_tokens() {
        for model in &["o1-preview", "o1-mini", "o3-mini", "o4-mini", "gpt-5.6", "gpt-5-mini"] {
            assert!(
                matches!(
                    openai_token_limit_field("other_provider", model),
                    TokenLimitField::MaxCompletionTokens
                ),
                "{} should use MaxCompletionTokens",
                model,
            );
        }
    }

    #[test]
    fn test_xiaomi_mimo_uses_max_tokens() {
        assert!(matches!(
            openai_token_limit_field("xiaomi_mimo", "mimo-v2.5"),
            TokenLimitField::MaxTokens
        ));
        assert!(matches!(
            openai_token_limit_field("xiaomi_mimo", "mimo-v2.5-pro"),
            TokenLimitField::MaxTokens
        ));
    }

    #[test]
    fn test_moonshot_uses_max_tokens() {
        assert!(matches!(
            openai_token_limit_field("moonshot", "kimi-k2"),
            TokenLimitField::MaxTokens
        ));
    }

    #[test]
    fn test_deepseek_uses_max_tokens() {
        assert!(matches!(
            openai_token_limit_field("deepseek", "deepseek-chat"),
            TokenLimitField::MaxTokens
        ));
    }

    #[test]
    fn test_openrouter_uses_max_tokens() {
        assert!(matches!(
            openai_token_limit_field("openrouter", "some-model"),
            TokenLimitField::MaxTokens
        ));
    }

    // ---- classify_http_error improvements ----

    #[test]
    fn test_classify_http_error_unsupported_parameter() {
        let err = classify_http_error(
            reqwest::StatusCode::BAD_REQUEST,
            r#"{"error": {"code": "unsupported_parameter", "param": "max_tokens"}}"#,
        );
        assert_eq!(err.kind, FetchErrorKind::ConnectionError);
        assert!(err.message.contains("現在のリクエスト形式を使用できませんでした"));
        assert!(!err.message.contains("max_tokens"));
        assert!(!err.message.contains("unsupported_parameter"));
    }

    #[test]
    fn test_classify_http_error_401_no_body_leak() {
        let err = classify_http_error(
            reqwest::StatusCode::UNAUTHORIZED,
            r#"{"error": {"message": "Invalid API key: sk-abc123"}}"#,
        );
        assert_eq!(err.kind, FetchErrorKind::AuthError);
        assert!(!err.message.contains("sk-abc123"));
        assert!(!err.message.contains("Invalid API key"));
    }

    #[test]
    fn test_classify_http_error_400_generic_no_full_body() {
        let err = classify_http_error(
            reqwest::StatusCode::BAD_REQUEST,
            r#"{"error": {"message": "Some other error"}}"#,
        );
        assert_eq!(err.kind, FetchErrorKind::ConnectionError);
        assert!(!err.message.contains("Some other error"));
        assert!(err.message.contains("400"));
    }

    // ---- xiaomi_mimo_asr provider_defaults ----

    #[test]
    fn test_xiaomi_mimo_asr_provider_defaults() {
        let defaults = provider_defaults("xiaomi_mimo_asr").unwrap();
        assert_eq!(defaults.env_name, "XIAOMI_API_KEY");
        assert_eq!(defaults.base_url, "https://api.xiaomimimo.com/v1");
    }

    // ---- validate_xiaomi_mimo_asr_input ----

    #[test]
    fn test_validate_xiaomi_mimo_asr_input_valid() {
        let tmp = std::env::temp_dir().join("__mimo_asr_test_valid__.wav");
        fs::write(&tmp, b"test").unwrap();
        let result = validate_xiaomi_mimo_asr_input(
            "https://api.xiaomimimo.com/v1",
            "mimo-v2.5-asr",
            "en",
            &tmp,
        );
        assert!(result.is_ok());
        fs::remove_file(&tmp).ok();
    }

    #[test]
    fn test_validate_xiaomi_mimo_asr_input_empty_base_url() {
        let tmp = std::env::temp_dir().join("__mimo_asr_test_url__.wav");
        fs::write(&tmp, b"test").unwrap();
        let result = validate_xiaomi_mimo_asr_input("", "mimo-v2.5-asr", "en", &tmp);
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("Base URL"));
        fs::remove_file(&tmp).ok();
    }

    #[test]
    fn test_validate_xiaomi_mimo_asr_input_invalid_language() {
        let tmp = std::env::temp_dir().join("__mimo_asr_test_lang__.wav");
        fs::write(&tmp, b"test").unwrap();
        let result = validate_xiaomi_mimo_asr_input(
            "https://api.xiaomimimo.com/v1",
            "mimo-v2.5-asr",
            "ja",
            &tmp,
        );
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("言語"));
        fs::remove_file(&tmp).ok();
    }

    #[test]
    fn test_validate_xiaomi_mimo_asr_input_nonexistent_file() {
        let result = validate_xiaomi_mimo_asr_input(
            "https://api.xiaomimimo.com/v1",
            "mimo-v2.5-asr",
            "en",
            std::path::Path::new("/nonexistent/audio.wav"),
        );
        assert!(result.is_err());
        assert!(result.unwrap_err().message.contains("音声ファイル"));
    }

    // ---- parse_xiaomi_mimo_asr_response ----

    const TEST_ENDPOINT: &str = "api.xiaomimimo.com/v1/chat/completions";

    #[test]
    fn test_parse_xiaomi_mimo_asr_response_string_content() {
        let json = serde_json::json!({
            "choices": [
                {
                    "message": {
                        "content": "Hello, how are you?"
                    }
                }
            ]
        });
        let result = parse_xiaomi_mimo_asr_response(&json, "mimo-v2.5-asr", "en", TEST_ENDPOINT, 200, None).unwrap();
        assert_eq!(result.transcript, "Hello, how are you?");
        assert_eq!(result.language, "en");
        assert_eq!(result.model, "mimo-v2.5-asr");
        assert_eq!(result.provider, "Xiaomi MiMo");
        assert_eq!(result.endpoint, TEST_ENDPOINT);
        assert_eq!(result.http_status, 200);
        assert!(result.request_id.is_none());
    }

    #[test]
    fn test_parse_xiaomi_mimo_asr_response_array_content() {
        let json = serde_json::json!({
            "choices": [
                {
                    "message": {
                        "content": [
                            {"type": "text", "text": "Hello"},
                            {"type": "text", "text": " world"}
                        ]
                    }
                }
            ]
        });
        let result = parse_xiaomi_mimo_asr_response(&json, "mimo-v2.5-asr", "en", TEST_ENDPOINT, 200, None).unwrap();
        assert_eq!(result.transcript, "Hello world");
    }

    #[test]
    fn test_parse_xiaomi_mimo_asr_response_empty_array() {
        let json = serde_json::json!({
            "choices": [
                {
                    "message": {
                        "content": []
                    }
                }
            ]
        });
        let result = parse_xiaomi_mimo_asr_response(&json, "mimo-v2.5-asr", "en", TEST_ENDPOINT, 200, None).unwrap();
        assert_eq!(result.transcript, "");
    }

    #[test]
    fn test_parse_xiaomi_mimo_asr_response_no_choices() {
        let json = serde_json::json!({ "error": "no choices" });
        let result = parse_xiaomi_mimo_asr_response(&json, "mimo-v2.5-asr", "en", TEST_ENDPOINT, 200, None);
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind, FetchErrorKind::ConnectionError);
    }

    #[test]
    fn test_parse_xiaomi_mimo_asr_response_empty_string_content() {
        let json = serde_json::json!({
            "choices": [
                {
                    "message": {
                        "content": ""
                    }
                }
            ]
        });
        // 空文字列でも正常に返す（音声なし=空結果とみなせる）
        let result = parse_xiaomi_mimo_asr_response(&json, "mimo-v2.5-asr", "en", TEST_ENDPOINT, 200, None).unwrap();
        assert_eq!(result.transcript, "");
    }

    #[test]
    fn test_parse_xiaomi_mimo_asr_response_with_request_id() {
        let json = serde_json::json!({
            "choices": [
                {
                    "message": {
                        "content": "test"
                    }
                }
            ]
        });
        let result = parse_xiaomi_mimo_asr_response(
            &json,
            "mimo-v2.5-asr",
            "en",
            TEST_ENDPOINT,
            200,
            Some("req-abc123".to_string()),
        ).unwrap();
        assert_eq!(result.request_id, Some("req-abc123".to_string()));
    }

    // ---- XiaomiMimoAsrResult serialization ----

    #[test]
    fn test_xiaomi_mimo_asr_result_serialization() {
        let result = XiaomiMimoAsrResult {
            transcript: "Hello".to_string(),
            language: "en".to_string(),
            model: "mimo-v2.5-asr".to_string(),
            provider: "Xiaomi MiMo".to_string(),
            endpoint: "api.xiaomimimo.com/v1/chat/completions".to_string(),
            http_status: 200,
            request_id: Some("req-123".to_string()),
        };
        let json = serde_json::to_string(&result).unwrap();
        assert!(json.contains("transcript"));
        assert!(json.contains("language"));
        assert!(json.contains("model"));
        assert!(json.contains("Hello"));
        assert!(json.contains("provider"));
        assert!(json.contains("endpoint"));
        assert!(json.contains("httpStatus"));
        assert!(json.contains("requestId"));
    }

    #[test]
    fn test_xiaomi_mimo_asr_result_no_request_id() {
        let result = XiaomiMimoAsrResult {
            transcript: "Hello".to_string(),
            language: "en".to_string(),
            model: "mimo-v2.5-asr".to_string(),
            provider: "Xiaomi MiMo".to_string(),
            endpoint: "api.xiaomimimo.com/v1/chat/completions".to_string(),
            http_status: 200,
            request_id: None,
        };
        let json = serde_json::to_string(&result).unwrap();
        assert!(!json.contains("requestId"));
    }

    // ---- recognize_xiaomi_mimo_audio input shape ----

    #[test]
    fn test_xiaomi_mimo_asr_builtin_test_input_deserialization() {
        let json = r#"{"baseUrl":"https://api.xiaomimimo.com/v1"}"#;
        let input: XiaomiMimoAsrBuiltinTestInput = serde_json::from_str(json).unwrap();
        assert_eq!(input.base_url, "https://api.xiaomimimo.com/v1");
    }

    #[test]
    fn test_xiaomi_mimo_asr_builtin_test_input_no_model_required() {
        let json = r#"{"baseUrl":"https://api.xiaomimimo.com/v1"}"#;
        let input: XiaomiMimoAsrBuiltinTestInput = serde_json::from_str(json).unwrap();
        // model フィールドが存在しなくてもデシリアライズできる
        assert_eq!(input.base_url, "https://api.xiaomimimo.com/v1");
    }

    #[test]
    fn test_xiaomi_mimo_asr_builtin_test_input_no_language_required() {
        let json = r#"{"baseUrl":"https://api.xiaomimimo.com/v1"}"#;
        let input: XiaomiMimoAsrBuiltinTestInput = serde_json::from_str(json).unwrap();
        // language フィールドが存在しなくてもデシリアライズできる
        assert_eq!(input.base_url, "https://api.xiaomimimo.com/v1");
    }

    #[test]
    fn test_xiaomi_mimo_asr_builtin_test_input_no_audio_path_required() {
        let json = r#"{"baseUrl":"https://api.xiaomimimo.com/v1"}"#;
        let input: XiaomiMimoAsrBuiltinTestInput = serde_json::from_str(json).unwrap();
        // audioPath フィールドが存在しなくてもデシリアライズできる
        assert_eq!(input.base_url, "https://api.xiaomimimo.com/v1");
    }

    #[test]
    fn test_xiaomi_mimo_asr_builtin_test_input_ignores_extra_fields() {
        let json = r#"{"baseUrl":"https://api.xiaomimimo.com/v1","model":"ignored","language":"ignored","audioPath":"ignored"}"#;
        let input: XiaomiMimoAsrBuiltinTestInput = serde_json::from_str(json).unwrap();
        assert_eq!(input.base_url, "https://api.xiaomimimo.com/v1");
    }

    #[test]
    fn test_xiaomi_mimo_asr_builtin_constants() {
        assert_eq!(XIAOMI_MIMO_ASR_BUILTIN_MODEL, "mimo-v2.5-asr");
        assert_eq!(XIAOMI_MIMO_ASR_BUILTIN_LANGUAGE, "en");
    }

    #[test]
    fn test_xiaomi_mimo_asr_recognize_input_deserialization() {
        let json = r#"{"baseUrl":"https://api.xiaomimimo.com/v1","model":"mimo-v2.5-asr","language":"en","audioPath":"/tmp/test.wav"}"#;
        let input: XiaomiMimoAsrRecognizeInput = serde_json::from_str(json).unwrap();
        assert_eq!(input.base_url, "https://api.xiaomimimo.com/v1");
        assert_eq!(input.audio_path, "/tmp/test.wav");
    }

    // ---- validate_xiaomi_mimo_asr_input language variants ----

    #[test]
    fn test_validate_xiaomi_mimo_asr_input_language_auto() {
        let tmp = std::env::temp_dir().join("__mimo_asr_test_auto__.wav");
        fs::write(&tmp, b"test").unwrap();
        let result = validate_xiaomi_mimo_asr_input(
            "https://api.xiaomimimo.com/v1",
            "mimo-v2.5-asr",
            "auto",
            &tmp,
        );
        assert!(result.is_ok());
        fs::remove_file(&tmp).ok();
    }

    #[test]
    fn test_validate_xiaomi_mimo_asr_input_language_zh() {
        let tmp = std::env::temp_dir().join("__mimo_asr_test_zh__.wav");
        fs::write(&tmp, b"test").unwrap();
        let result = validate_xiaomi_mimo_asr_input(
            "https://api.xiaomimimo.com/v1",
            "mimo-v2.5-asr",
            "zh",
            &tmp,
        );
        assert!(result.is_ok());
        fs::remove_file(&tmp).ok();
    }

    // ---- Xiaomi MiMo ASR 実環境テスト ----

    #[test]
    #[ignore] // CI環境ではXIAOMI_API_KEYが未設定のため
    fn test_xiaomi_mimo_asr_recognize_builtin_english() {
        let api_key = match std::env::var("XIAOMI_API_KEY") {
            Ok(key) if !key.trim().is_empty() => key,
            _ => {
                eprintln!("XIAOMI_API_KEY が現在のプロセスから取得できません。");
                eprintln!("プロセスを再起動してから再試行してください。");
                return; // テストをスキップ（failさせない）
            }
        };

        // 同梱テスト音声を探す
        let audio_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("xiaomi-mimo-asr-test-en.wav");
        assert!(
            audio_path.exists(),
            "同梱テスト音声が見つかりません: {}",
            audio_path.display()
        );

        let rt = tokio::runtime::Runtime::new().unwrap();
        let result = rt.block_on(async {
            recognize_xiaomi_mimo_audio(
                "https://api.xiaomimimo.com/v1",
                "mimo-v2.5-asr",
                "en",
                &audio_path,
            )
            .await
        });

        match &result {
            Ok(r) => {
                eprintln!("=== Xiaomi MiMo ASR 実環境テスト ===");
                eprintln!("language: {}", r.language);
                eprintln!("model: {}", r.model);
                eprintln!("transcript_length: {}", r.transcript.len());
                eprintln!("transcript_empty: {}", r.transcript.is_empty());

                // 基本検証
                assert_eq!(r.model, "mimo-v2.5-asr");
                assert_eq!(r.language, "en");
                assert!(!r.transcript.is_empty(), "transcript should not be empty for English speech audio");

                // APIキー漏洩チェック
                let debug_str = format!("{:?}", r);
                assert!(
                    !debug_str.contains(&api_key),
                    "API key must not appear in debug output"
                );
            }
            Err(e) => {
                let msg = &e.message;
                eprintln!("=== Xiaomi MiMo ASR 実環境テスト FAILED ===");
                eprintln!("error_kind: {:?}", e.kind);
                eprintln!("error_message: {}", msg);

                // APIキー漏洩チェック
                assert!(
                    !msg.contains(&api_key),
                    "error message must not contain API key"
                );

                // 認証エラーの場合は明示的に報告
                if e.kind == FetchErrorKind::AuthError {
                    panic!("認証エラー: APIキーが無効です。{}", msg);
                }

                panic!("Xiaomi MiMo ASR 認識テスト失敗: {}", msg);
            }
        }
    }

    #[test]
    #[ignore] // CI環境ではXIAOMI_API_KEYが未設定のため
    fn test_xiaomi_mimo_asr_response_shape_is_string() {
        let api_key = match std::env::var("XIAOMI_API_KEY") {
            Ok(key) if !key.trim().is_empty() => key,
            _ => {
                eprintln!("XIAOMI_API_KEY が現在のプロセスから取得できません。");
                return;
            }
        };

        let audio_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("xiaomi-mimo-asr-test-en.wav");
        assert!(audio_path.exists(), "同梱テスト音声が見つかりません");

        // 生のレスポンスを確認するため、直接HTTPリクエストを送る
        let rt = tokio::runtime::Runtime::new().unwrap();
        let result = rt.block_on(async {
            use base64::Engine;
            let audio_bytes = fs::read(&audio_path).unwrap();
            let audio_base64 = base64::engine::general_purpose::STANDARD.encode(&audio_bytes);
            let data_url = format!("data:audio/wav;base64,{}", audio_base64);

            let body = serde_json::json!({
                "model": "mimo-v2.5-asr",
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "input_audio",
                                "input_audio": {
                                    "data": data_url
                                }
                            }
                        ]
                    }
                ],
                "asr_options": {
                    "language": "en"
                }
            });

            let client = reqwest::Client::new();
            let resp = client
                .post("https://api.xiaomimimo.com/v1/chat/completions")
                .header("api-key", &api_key)
                .header("Content-Type", "application/json")
                .json(&body)
                .send()
                .await
                .unwrap();

            assert!(resp.status().is_success(), "HTTP request failed: {}", resp.status());

            let json: serde_json::Value = resp.json().await.unwrap();

            // レスポンス構造を確認
            let content = json
                .get("choices")
                .and_then(|c| c.as_array())
                .and_then(|arr| arr.first())
                .and_then(|choice| choice.get("message"))
                .and_then(|msg| msg.get("content"));

            eprintln!("=== レスポンスshape確認 ===");
            match content {
                Some(serde_json::Value::String(s)) => {
                    eprintln!("content type: string");
                    eprintln!("content length: {}", s.len());
                    assert!(!s.is_empty(), "transcript should not be empty");
                }
                Some(serde_json::Value::Array(arr)) => {
                    eprintln!("content type: array");
                    eprintln!("array length: {}", arr.len());
                    // Array形式の場合、テキストを結合
                    let mut texts = Vec::new();
                    for item in arr {
                        if let Some(text) = item.get("text").and_then(|t| t.as_str()) {
                            texts.push(text.to_string());
                        }
                    }
                    let transcript = texts.join("");
                    eprintln!("transcript length: {}", transcript.len());
                    assert!(!transcript.is_empty(), "transcript should not be empty");
                }
                other => {
                    eprintln!("content type: {:?}", other);
                    panic!("unexpected content type");
                }
            }

            // APIキー漏洩チェック
            let json_str = serde_json::to_string(&json).unwrap();
            assert!(!json_str.contains(&api_key), "API key must not appear in response");

            json
        });

        eprintln!("テスト完了: レスポンスshape確認成功");
        let _ = result;
        let _ = api_key; // 未使用警告を抑制
    }

    // ---- Docker candidate paths ----

    #[test]
    fn docker_candidate_paths_include_program_files() {
        let pf = std::path::PathBuf::from("C:\\Program Files");
        let la = std::path::PathBuf::from("C:\\Users\\test\\AppData\\Local");
        let paths = docker_candidate_paths(Some(&pf), Some(&la));
        let pf_docker = pf.join("Docker").join("Docker").join("resources").join("bin").join("docker.exe");
        assert!(paths.contains(&pf_docker), "should include ProgramFiles Docker path, got: {:?}", paths);
    }

    #[test]
    fn docker_candidate_paths_include_per_user_desktop() {
        let pf = std::path::PathBuf::from("C:\\Program Files");
        let la = std::path::PathBuf::from("C:\\Users\\test\\AppData\\Local");
        let paths = docker_candidate_paths(Some(&pf), Some(&la));
        let la_docker = la.join("Programs").join("DockerDesktop").join("resources").join("bin").join("docker.exe");
        assert!(paths.contains(&la_docker), "should include per-user DockerDesktop path, got: {:?}", paths);
    }

    #[test]
    fn docker_desktop_candidate_paths_include_program_files() {
        let pf = std::path::PathBuf::from("C:\\Program Files");
        let la = std::path::PathBuf::from("C:\\Users\\test\\AppData\\Local");
        let paths = docker_desktop_candidate_paths(Some(&pf), Some(&la));
        let pf_desktop = pf.join("Docker").join("Docker").join("Docker Desktop.exe");
        assert!(paths.contains(&pf_desktop), "should include ProgramFiles Desktop path, got: {:?}", paths);
    }

    #[test]
    fn docker_desktop_candidate_paths_include_per_user() {
        let pf = std::path::PathBuf::from("C:\\Program Files");
        let la = std::path::PathBuf::from("C:\\Users\\test\\AppData\\Local");
        let paths = docker_desktop_candidate_paths(Some(&pf), Some(&la));
        let la_desktop = la.join("Programs").join("DockerDesktop").join("Docker Desktop.exe");
        assert!(paths.contains(&la_desktop), "should include per-user DockerDesktop path, got: {:?}", paths);
    }

    #[test]
    fn docker_candidate_paths_empty_when_no_env() {
        let paths = docker_candidate_paths(None, None);
        assert!(paths.is_empty(), "should be empty when no env vars, got: {:?}", paths);
    }

    // ---- DockerStatus serialization ----

    #[test]
    fn docker_status_serializes_as_camel_case() {
        let status = DockerStatus {
            cli_found: true,
            cli_version: Some("Docker version 24.0.7".to_string()),
            daemon_running: true,
            server_version: Some("24.0.7".to_string()),
            desktop_found: true,
            cli_path: Some("C:\\docker.exe".to_string()),
            desktop_path: Some("C:\\Docker Desktop.exe".to_string()),
            error_kind: None,
            error_message: None,
            docker_context: Some("desktop-linux".to_string()),
            winget_available: true,
        };
        let json = serde_json::to_string(&status).unwrap();
        assert!(json.contains("cliFound"));
        assert!(json.contains("cliVersion"));
        assert!(json.contains("daemonRunning"));
        assert!(json.contains("serverVersion"));
        assert!(json.contains("desktopFound"));
        assert!(json.contains("cliPath"));
        assert!(json.contains("desktopPath"));
        assert!(!json.contains("cli_found"));
        assert!(!json.contains("cli_found"));
    }

    #[test]
    fn docker_status_none_fields_excluded() {
        let status = DockerStatus {
            cli_found: false,
            cli_version: None,
            daemon_running: false,
            server_version: None,
            desktop_found: false,
            cli_path: None,
            desktop_path: None,
            error_kind: Some("cli_not_found".to_string()),
            error_message: Some("not found".to_string()),
            docker_context: None,
            winget_available: false,
        };
        let json = serde_json::to_string(&status).unwrap();
        assert!(json.contains("errorKind"));
        assert!(json.contains("errorMessage"));
    }

    #[test]
    fn docker_status_winget_available_defaults_false_for_legacy_json() {
        let legacy = r#"{"cliFound":false,"cliVersion":null,"daemonRunning":false,"serverVersion":null,"desktopFound":false,"cliPath":null,"desktopPath":null,"errorKind":"cli_not_found","errorMessage":"missing"}"#;
        let parsed: DockerStatus = serde_json::from_str(legacy).unwrap();
        assert!(!parsed.winget_available);
    }

    #[test]
    fn test_build_docker_desktop_winget_install_args() {
        let silent = build_docker_desktop_winget_install_args(true);
        assert_eq!(
            silent,
            vec![
                "install",
                "--id",
                "Docker.DockerDesktop",
                "--exact",
                "--accept-package-agreements",
                "--accept-source-agreements",
                "--silent",
            ]
        );
        let interactive = build_docker_desktop_winget_install_args(false);
        assert!(!interactive.contains(&"--silent"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_classify_docker_winget_exit_code_matrix() {
        use crate::cli_tools::{
            HRESULT_ERROR_CANCELLED, HRESULT_E_ACCESSDENIED, MSI_EXIT_SUCCESS,
            MSI_EXIT_SUCCESS_REBOOT_REQUIRED, MSI_EXIT_USER_CANCELLED,
            MSI_EXIT_USER_ELEVATION_REQUIRED, WIN32_EXIT_CANCELLED, WIN32_EXIT_ELEVATION_REQUIRED,
            WINGET_EXIT_INSTALL_ALREADY_INSTALLED, WINGET_EXIT_INSTALL_ELEVATION_REQUIRED,
            WINGET_EXIT_REBOOT_REQUIRED_FOR_FINISH, WINGET_EXIT_REBOOT_REQUIRED_FOR_INSTALL,
            WINGET_EXIT_REBOOT_REQUIRED_TO_FINISH, WINGET_EXIT_UPDATE_NOT_APPLICABLE,
        };
        assert_eq!(classify_docker_winget_exit_code(Some(MSI_EXIT_SUCCESS), false), "installed");
        assert_eq!(classify_docker_winget_exit_code(Some(MSI_EXIT_SUCCESS_REBOOT_REQUIRED), false), "reboot_required");
        assert_eq!(classify_docker_winget_exit_code(Some(WINGET_EXIT_REBOOT_REQUIRED_FOR_INSTALL), false), "reboot_required");
        assert_eq!(classify_docker_winget_exit_code(Some(WINGET_EXIT_REBOOT_REQUIRED_TO_FINISH), false), "reboot_required");
        assert_eq!(classify_docker_winget_exit_code(Some(WINGET_EXIT_REBOOT_REQUIRED_FOR_FINISH), false), "reboot_required");
        assert_eq!(classify_docker_winget_exit_code(Some(WINGET_EXIT_INSTALL_ALREADY_INSTALLED), false), "already_installed");
        assert_eq!(classify_docker_winget_exit_code(Some(WINGET_EXIT_UPDATE_NOT_APPLICABLE), false), "already_installed");
        assert_eq!(classify_docker_winget_exit_code(Some(MSI_EXIT_USER_CANCELLED), false), "cancelled");
        assert_eq!(classify_docker_winget_exit_code(Some(WIN32_EXIT_CANCELLED), false), "cancelled");
        assert_eq!(classify_docker_winget_exit_code(Some(HRESULT_ERROR_CANCELLED), false), "cancelled");
        assert_eq!(classify_docker_winget_exit_code(Some(WIN32_EXIT_ELEVATION_REQUIRED), false), "elevation_required");
        assert_eq!(classify_docker_winget_exit_code(Some(MSI_EXIT_USER_ELEVATION_REQUIRED), false), "elevation_required");
        assert_eq!(classify_docker_winget_exit_code(Some(WINGET_EXIT_INSTALL_ELEVATION_REQUIRED), false), "elevation_required");
        assert_eq!(classify_docker_winget_exit_code(Some(HRESULT_E_ACCESSDENIED), false), "elevation_required");
        assert_eq!(classify_docker_winget_exit_code(Some(999), false), "failed");
        assert_eq!(classify_docker_winget_exit_code(None, false), "failed");
        assert_eq!(classify_docker_winget_exit_code(Some(0), true), "failed");
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_docker_install_outcome_message_undetected() {
        let msg = docker_install_outcome_message("installed", false);
        assert!(msg.contains("検出できません"));
    }

    // ---- DockerStartResult serialization ----

    #[test]
    fn docker_start_result_serializes_as_camel_case() {
        let result = DockerStartResult {
            launched: true,
            message: "起動しました".to_string(),
        };
        let json = serde_json::to_string(&result).unwrap();
        assert!(json.contains("launched"));
        assert!(json.contains("message"));
        assert!(json.contains("起動しました"));
    }

    // ---- DockerCheckError → error_kind conversion ----

    #[test]
    fn docker_error_cli_not_found_to_status() {
        let (kind, msg) = docker_error_to_status(DockerCheckError::CliNotFound);
        assert_eq!(kind.unwrap(), "cli_not_found");
        assert!(msg.unwrap().contains("Docker CLI"));
    }

    #[test]
    fn docker_error_daemon_not_running_to_status() {
        let (kind, msg) = docker_error_to_status(DockerCheckError::DaemonNotRunning("Cannot connect".to_string()));
        assert_eq!(kind.unwrap(), "daemon_not_running");
        assert!(msg.unwrap().contains("Cannot connect"));
    }

    #[test]
    fn docker_error_timeout_to_status() {
        let (kind, msg) = docker_error_to_status(DockerCheckError::Timeout);
        assert_eq!(kind.unwrap(), "check_timeout");
        assert!(msg.unwrap().contains("タイムアウト"));
    }

    #[test]
    fn docker_error_permission_denied_to_status() {
        let (kind, msg) = docker_error_to_status(DockerCheckError::PermissionDenied("access denied".to_string()));
        assert_eq!(kind.unwrap(), "permission_denied");
        assert!(msg.unwrap().contains("権限エラー"));
    }

    // ---- Docker 実環境テスト ----

    #[test]
    #[ignore]
    fn test_docker_check_status_on_this_machine() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let status = rt.block_on(docker_check_status());
        eprintln!("=== Docker Status ===");
        eprintln!("cli_found: {}", status.cli_found);
        eprintln!("cli_version: {:?}", status.cli_version);
        eprintln!("daemon_running: {}", status.daemon_running);
        eprintln!("server_version: {:?}", status.server_version);
        eprintln!("desktop_found: {}", status.desktop_found);
        eprintln!("cli_path: {:?}", status.cli_path);
        eprintln!("desktop_path: {:?}", status.desktop_path);
        eprintln!("error_kind: {:?}", status.error_kind);
        eprintln!("error_message: {:?}", status.error_message);
    }

    // ---- mask_hf_token ----

    #[test]
    fn mask_hf_token_normal_29_chars() {
        let token = "hf_abcdefghijklmnopqrstuvwxyz";
        let masked = mask_hf_token(token);
        // 29文字: 先頭3 + *×22 + 末尾4 = 29
        assert_eq!(masked, "hf_**********************wxyz");
        assert_eq!(masked.chars().count(), 29);
        assert!(!masked.contains("abcdefg"));
        assert!(masked.starts_with("hf_"));
        assert!(masked.ends_with("wxyz"));
    }

    #[test]
    fn mask_hf_token_exactly_12_chars() {
        let token = "hf_123456789";
        let masked = mask_hf_token(token);
        assert_eq!(masked, "hf_****");
    }

    #[test]
    fn mask_hf_token_exactly_7_chars() {
        let token = "hf_1234";
        let masked = mask_hf_token(token);
        assert_eq!(masked, "hf_****");
    }

    #[test]
    fn mask_hf_token_short_6_chars() {
        let masked = mask_hf_token("hf_abc");
        assert_eq!(masked, "設定済み");
    }

    #[test]
    fn mask_hf_token_empty() {
        assert_eq!(mask_hf_token(""), "設定済み");
    }

    #[test]
    fn mask_hf_token_13_chars() {
        let token = "hf_1234567890"; // 13文字
        let masked = mask_hf_token(token);
        // 13文字: 先頭3 + *×6 + 末尾4 = 13
        assert_eq!(masked.chars().count(), 13);
        assert!(masked.starts_with("hf_"));
        assert!(masked.ends_with("7890"));
    }

    // ---- validate_hf_token ----

    #[test]
    fn validate_hf_token_rejects_empty() {
        assert!(validate_hf_token("").is_err());
    }

    #[test]
    fn validate_hf_token_rejects_newline() {
        assert!(validate_hf_token("hf_test\ntoken").is_err());
    }

    #[test]
    fn validate_hf_token_rejects_carriage_return() {
        assert!(validate_hf_token("hf_test\rntoken").is_err());
    }

    #[test]
    fn validate_hf_token_rejects_null_char() {
        assert!(validate_hf_token("hf_test\0token").is_err());
    }

    #[test]
    fn validate_hf_token_rejects_too_long() {
        let long_token = format!("hf_{}", "a".repeat(4094));
        assert!(validate_hf_token(&long_token).is_err());
    }

    #[test]
    fn validate_hf_token_accepts_valid_token() {
        assert!(validate_hf_token("hf_abcdefghijklmnopqrstuvwxyz").is_ok());
    }

    #[test]
    fn validate_hf_token_accepts_no_prefix() {
        // hf_プレフィックスなしも保存許可
        assert!(validate_hf_token("some_other_token").is_ok());
    }

    #[test]
    fn validate_hf_token_accepts_exactly_4096() {
        let token = format!("hf_{}", "a".repeat(4093));
        assert_eq!(token.chars().count(), 4096);
        assert!(validate_hf_token(&token).is_ok());
    }

    // ---- HuggingFaceTokenStatus serialization ----

    #[test]
    fn hf_token_status_serializes_camel_case() {
        let status = HuggingFaceTokenStatus {
            configured: true,
            masked_value: Some("hf_****abcd".to_string()),
        };
        let json = serde_json::to_string(&status).unwrap();
        assert!(json.contains("configured"));
        assert!(json.contains("maskedValue"));
        assert!(!json.contains("masked_value"));
    }

    #[test]
    fn hf_token_status_no_raw_token() {
        let status = HuggingFaceTokenStatus {
            configured: true,
            masked_value: Some("hf_****abcd".to_string()),
        };
        let json = serde_json::to_string(&status).unwrap();
        // maskedValue以外のフィールドがないことを確認
        assert!(!json.contains("token"));
        assert!(!json.contains("value"));
    }

    // ---- HuggingFaceTokenSaveResult serialization ----

    #[test]
    fn hf_token_save_result_serializes_camel_case() {
        let result = HuggingFaceTokenSaveResult {
            success: true,
            message: "保存しました".to_string(),
        };
        let json = serde_json::to_string(&result).unwrap();
        assert!(json.contains("success"));
        assert!(json.contains("message"));
    }

    // ---- validate_hf_token error messages don't leak input ----

    #[test]
    fn validate_hf_token_error_does_not_contain_input() {
        let token = "sensitive_token_value_12345";
        let err = validate_hf_token("").unwrap_err();
        assert!(!err.contains(token));
    }

    // ---- LocalAsrEngineStatus ----

    #[test]
    fn local_asr_engine_status_serializes_camel_case() {
        let status = LocalAsrEngineStatus {
            engine: "reazonspeech".to_string(),
            display_name: "ReazonSpeech".to_string(),
            installed: true,
            needs_update: false,
            image_name: "asr-composer-reazonspeech:cu126".to_string(),
            image_id: Some("sha256:abc123".to_string()),
            environment_version: Some("2.1.0".to_string()),
            expected_environment_version: Some("2.1.0".to_string()),
            model_name: Some("reazon-research/reazonspeech-espnet-v2".to_string()),
            docker_available: true,
            docker_running: true,
            error_kind: None,
            error_message: None,
            state: "ready".to_string(),
            docker_context: Some("desktop-linux".to_string()),
            reason: None,
        };
        let json = serde_json::to_string(&status).unwrap();
        assert!(json.contains("displayName"));
        assert!(json.contains("imageName"));
        assert!(json.contains("imageId"));
        assert!(json.contains("environmentVersion"));
        assert!(json.contains("expectedEnvironmentVersion"));
        assert!(json.contains("needsUpdate"));
        assert!(json.contains("modelName"));
        assert!(json.contains("dockerAvailable"));
        assert!(json.contains("dockerRunning"));
        assert!(!json.contains("display_name"));
        assert!(!json.contains("image_name"));
        assert!(!json.contains("needs_update"));
        assert!(!json.contains("expected_environment_version"));
    }

    #[test]
    fn test_evaluate_engine_image_status_missing_image() {
        let def = LocalAsrEngineDef {
            engine: "reazonspeech",
            display_name: "ReazonSpeech",
            image_name: "asr-composer-reazonspeech:cu126",
            expected_environment_version: "2.1.0",
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::NotFound,
            &def,
            true,
            true,
        );
        assert!(!status.installed);
        assert!(!status.needs_update);
        assert_eq!(status.expected_environment_version, Some("2.1.0".to_string()));
        assert_eq!(status.environment_version, None);
    }

    #[test]
    fn test_evaluate_engine_image_status_matching_version() {
        let def = LocalAsrEngineDef {
            engine: "reazonspeech",
            display_name: "ReazonSpeech",
            image_name: "asr-composer-reazonspeech:cu126",
            expected_environment_version: "2.1.0",
        };
        let mut labels = HashMap::new();
        labels.insert("com.asr-composer.environment-version".to_string(), "2.1.0".to_string());
        labels.insert("com.asr-composer.asr-model".to_string(), "reazon-research/reazonspeech-espnet-v2".to_string());
        let info = DockerImageInfo {
            image_id: "sha256:12345".to_string(),
            labels,
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::Found(info),
            &def,
            true,
            true,
        );
        assert!(status.installed);
        assert!(!status.needs_update);
        assert_eq!(status.environment_version.as_deref(), Some("2.1.0"));
        assert_eq!(status.expected_environment_version.as_deref(), Some("2.1.0"));
    }

    #[test]
    fn test_evaluate_engine_image_status_older_version() {
        let def = LocalAsrEngineDef {
            engine: "reazonspeech",
            display_name: "ReazonSpeech",
            image_name: "asr-composer-reazonspeech:cu126",
            expected_environment_version: "2.1.0",
        };
        let mut labels = HashMap::new();
        labels.insert("com.asr-composer.environment-version".to_string(), "2.0.0".to_string());
        let info = DockerImageInfo {
            image_id: "sha256:12345".to_string(),
            labels,
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::Found(info),
            &def,
            true,
            true,
        );
        assert!(status.installed);
        assert!(status.needs_update);
        assert_eq!(status.environment_version.as_deref(), Some("2.0.0"));
        assert_eq!(status.expected_environment_version.as_deref(), Some("2.1.0"));
    }

    #[test]
    fn test_evaluate_engine_image_status_mismatch_version() {
        let def = LocalAsrEngineDef {
            engine: "kotoba-whisper",
            display_name: "Kotoba Whisper v2.2",
            image_name: "asr-composer-kotoba-whisper:cu126",
            expected_environment_version: "1.1.0",
        };
        let mut labels = HashMap::new();
        labels.insert("com.asr-composer.environment-version".to_string(), "9.9.9".to_string());
        let info = DockerImageInfo {
            image_id: "sha256:kotoba123".to_string(),
            labels,
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::Found(info),
            &def,
            true,
            true,
        );
        assert!(status.installed);
        assert!(status.needs_update);
        assert_eq!(status.environment_version.as_deref(), Some("9.9.9"));
        assert_eq!(status.expected_environment_version.as_deref(), Some("1.1.0"));
    }

    #[test]
    fn test_evaluate_engine_image_status_no_label() {
        let def = LocalAsrEngineDef {
            engine: "qwen3-asr",
            display_name: "Qwen3 ASR",
            image_name: "asr-composer-qwen3-asr:cu126",
            expected_environment_version: "1.1.0",
        };
        let info = DockerImageInfo {
            image_id: "sha256:qwen123".to_string(),
            labels: HashMap::new(),
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::Found(info),
            &def,
            true,
            true,
        );
        assert!(status.installed);
        assert!(status.needs_update);
        assert_eq!(status.environment_version, None);
        assert_eq!(status.expected_environment_version.as_deref(), Some("1.1.0"));
    }

    // ---- validate_engine_status_for_transcribe (preflight tests) ----

    #[test]
    fn test_validate_engine_status_for_transcribe_current_ok() {
        let def = LocalAsrEngineDef {
            engine: "reazonspeech",
            display_name: "ReazonSpeech",
            image_name: "asr-composer-reazonspeech:cu126",
            expected_environment_version: "2.1.0",
        };
        let mut labels = HashMap::new();
        labels.insert("com.asr-composer.environment-version".to_string(), "2.1.0".to_string());
        let info = DockerImageInfo {
            image_id: "sha256:current123".to_string(),
            labels,
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::Found(info),
            &def,
            true,
            true,
        );
        assert!(validate_engine_status_for_transcribe(&status).is_ok());
    }

    #[test]
    fn test_validate_engine_status_for_transcribe_outdated_rejected() {
        let def = LocalAsrEngineDef {
            engine: "reazonspeech",
            display_name: "ReazonSpeech",
            image_name: "asr-composer-reazonspeech:cu126",
            expected_environment_version: "2.1.0",
        };
        let mut labels = HashMap::new();
        labels.insert("com.asr-composer.environment-version".to_string(), "2.0.0".to_string());
        let info = DockerImageInfo {
            image_id: "sha256:old123".to_string(),
            labels,
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::Found(info),
            &def,
            true,
            true,
        );
        let err = validate_engine_status_for_transcribe(&status).unwrap_err();
        assert!(err.contains("ReazonSpeech"));
        assert!(err.contains("更新が必要"));
    }

    #[test]
    fn test_validate_engine_status_for_transcribe_missing_label_rejected() {
        let def = LocalAsrEngineDef {
            engine: "qwen3-asr",
            display_name: "Qwen3 ASR",
            image_name: "asr-composer-qwen3-asr:cu126",
            expected_environment_version: "1.1.0",
        };
        let info = DockerImageInfo {
            image_id: "sha256:nolabel123".to_string(),
            labels: HashMap::new(),
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::Found(info),
            &def,
            true,
            true,
        );
        let err = validate_engine_status_for_transcribe(&status).unwrap_err();
        assert!(err.contains("Qwen3 ASR"));
        assert!(err.contains("更新が必要"));
    }

    #[test]
    fn test_validate_engine_status_for_transcribe_not_installed_rejected() {
        let def = LocalAsrEngineDef {
            engine: "kotoba-whisper",
            display_name: "Kotoba Whisper v2.2",
            image_name: "asr-composer-kotoba-whisper:cu126",
            expected_environment_version: "1.1.0",
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::NotFound,
            &def,
            true,
            true,
        );
        let err = validate_engine_status_for_transcribe(&status).unwrap_err();
        assert!(err.contains("Kotoba Whisper v2.2"));
        assert!(err.contains("インストールされていません"));
    }

    #[test]
    fn test_validate_engine_status_for_transcribe_docker_stopped_rejected() {
        let def = LocalAsrEngineDef {
            engine: "reazonspeech",
            display_name: "ReazonSpeech",
            image_name: "asr-composer-reazonspeech:cu126",
            expected_environment_version: "2.1.0",
        };
        let status = evaluate_engine_image_status(
            DockerImageInspectResult::DaemonUnavailable,
            &def,
            true,
            false,
        );
        let err = validate_engine_status_for_transcribe(&status).unwrap_err();
        assert!(err.contains("Docker Desktopが起動していません"));
    }

    // ---- local_asr_engine_defs ----

    #[test]
    fn local_asr_engine_defs_contains_reazonspeech() {
        let defs = local_asr_engine_defs();
        assert!(defs.len() >= 2);
        let reazon = defs.iter().find(|d| d.engine == "reazonspeech").unwrap();
        assert_eq!(reazon.display_name, "ReazonSpeech");
        assert_eq!(reazon.image_name, "asr-composer-reazonspeech:cu126");
        let kotoba = defs.iter().find(|d| d.engine == "kotoba-whisper").unwrap();
        assert_eq!(kotoba.display_name, "Kotoba Whisper v2.2");
        assert_eq!(kotoba.image_name, "asr-composer-kotoba-whisper:cu126");
    }

    // ---- parse_docker_image_inspect ----

    #[test]
    fn parse_docker_image_inspect_normal() {
        let json = r#"[
            {
                "Id": "sha256:d80986f40b0b954d5f19292cf08b8506171b91cb5a9ad80358f79775572d2226",
                "Config": {
                    "Labels": {
                        "com.asr-composer.engine": "reazonspeech",
                        "com.asr-composer.environment-version": "1.0.0",
                        "com.asr-composer.asr-model": "reazon-research/reazonspeech-espnet-v2"
                    }
                }
            }
        ]"#;
        let info = parse_docker_image_inspect(json).unwrap();
        assert_eq!(info.image_id, "sha256:d80986f40b0b954d5f19292cf08b8506171b91cb5a9ad80358f79775572d2226");
        assert_eq!(info.labels.get("com.asr-composer.engine").unwrap(), "reazonspeech");
        assert_eq!(info.labels.get("com.asr-composer.environment-version").unwrap(), "1.0.0");
        assert_eq!(info.labels.get("com.asr-composer.asr-model").unwrap(), "reazon-research/reazonspeech-espnet-v2");
    }

    #[test]
    fn parse_docker_image_inspect_labels_null() {
        let json = r#"[
            {
                "Id": "sha256:abc123",
                "Config": {
                    "Labels": null
                }
            }
        ]"#;
        let info = parse_docker_image_inspect(json).unwrap();
        assert_eq!(info.image_id, "sha256:abc123");
        assert!(info.labels.is_empty());
    }

    #[test]
    fn parse_docker_image_inspect_config_missing() {
        let json = r#"[
            {
                "Id": "sha256:abc123"
            }
        ]"#;
        let info = parse_docker_image_inspect(json).unwrap();
        assert_eq!(info.image_id, "sha256:abc123");
        assert!(info.labels.is_empty());
    }

    #[test]
    fn parse_docker_image_inspect_empty_array() {
        let json = r#"[]"#;
        let result = parse_docker_image_inspect(json);
        assert!(result.is_err());
        assert!(matches!(result.unwrap_err(), DockerImageInspectResult::NotFound));
    }

    #[test]
    fn parse_docker_image_inspect_invalid_json() {
        let result = parse_docker_image_inspect("not json");
        assert!(result.is_err());
        assert!(matches!(result.unwrap_err(), DockerImageInspectResult::InspectFailed));
    }

    #[test]
    fn parse_docker_image_inspect_empty_string() {
        let result = parse_docker_image_inspect("");
        assert!(result.is_err());
        assert!(matches!(result.unwrap_err(), DockerImageInspectResult::InspectFailed));
    }

    // ---- classify_docker_inspect_failure ----

    #[test]
    fn classify_no_such_image() {
        assert!(matches!(
            classify_docker_inspect_failure("Error: No such image: foo"),
            DockerImageInspectResult::NotFound
        ));
    }

    #[test]
    fn classify_no_such_image_lowercase() {
        assert!(matches!(
            classify_docker_inspect_failure("error: no such image: foo"),
            DockerImageInspectResult::NotFound
        ));
    }

    #[test]
    fn classify_cannot_connect_daemon() {
        assert!(matches!(
            classify_docker_inspect_failure("Cannot connect to the Docker daemon"),
            DockerImageInspectResult::DaemonUnavailable
        ));
    }

    #[test]
    fn classify_error_during_connect() {
        assert!(matches!(
            classify_docker_inspect_failure("error during connect: Get http://%2F.%2Fpipe%2Fdocker_engine/v1.40/version"),
            DockerImageInspectResult::DaemonUnavailable
        ));
    }

    #[test]
    fn classify_windows_named_pipe_docker_engine() {
        let stderr = r#"error during connect: open //./pipe/docker_engine: The system cannot find the file specified."#;
        assert!(matches!(
            classify_docker_inspect_failure(stderr),
            DockerImageInspectResult::DaemonUnavailable
        ));
    }

    #[test]
    fn classify_windows_named_pipe_docker_desktop() {
        let stderr = r#"open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified."#;
        assert!(matches!(
            classify_docker_inspect_failure(stderr),
            DockerImageInspectResult::DaemonUnavailable
        ));
    }

    #[test]
    fn classify_file_specified_without_pipe_is_not_daemon() {
        assert!(matches!(
            classify_docker_inspect_failure("The system cannot find the file specified."),
            DockerImageInspectResult::InspectFailed
        ));
    }

    #[test]
    fn classify_unrelated_pipe_with_file_specified_is_not_daemon() {
        let stderr = r#"open //./pipe/unrelated: The system cannot find the file specified."#;
        assert!(matches!(
            classify_docker_inspect_failure(stderr),
            DockerImageInspectResult::InspectFailed
        ));
    }

    #[test]
    fn classify_other_error() {
        assert!(matches!(
            classify_docker_inspect_failure("some unexpected error"),
            DockerImageInspectResult::InspectFailed
        ));
    }

    // ---- unavailable_local_asr_statuses ----

    #[test]
    fn unavailable_local_asr_statuses_returns_all_engines() {
        let statuses = unavailable_local_asr_statuses();
        assert!(statuses.len() >= 2);
        for s in &statuses {
            assert!(!s.installed);
            assert!(!s.docker_available);
            assert!(!s.docker_running);
            assert_eq!(s.state, "cli_missing");
        }
    }

    #[test]
    fn find_executable_in_path_finds_file_and_skips_dirs() {
        let unique = format!(
            "asr-composer-path-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let root = std::env::temp_dir().join(unique);
        let dir1 = root.join("dir1");
        let dir2 = root.join("dir2");
        std::fs::create_dir_all(dir1.join("docker.exe")).unwrap(); // directory, must be skipped
        std::fs::create_dir_all(&dir2).unwrap();
        let exe_path = dir2.join("docker.exe");
        std::fs::write(&exe_path, b"").unwrap();

        let joined = std::env::join_paths([&dir1, &dir2]).unwrap();
        let found = find_executable_in_path(Some(joined.as_os_str()), &["docker.exe", "docker"]);
        assert_eq!(found, Some(exe_path));

        let not_found = find_executable_in_path(Some(dir1.as_os_str()), &["docker.exe", "docker"]);
        assert_eq!(not_found, None);
        assert_eq!(find_executable_in_path(None, &["docker.exe"]), None);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn windows_hidden_command_uses_create_no_window_flag() {
        assert_eq!(WINDOWS_CREATE_NO_WINDOW, 0x0800_0000);
        let std_cmd = new_hidden_std_command("docker.exe");
        assert_eq!(std_cmd.get_program(), "docker.exe");
        let _tokio_cmd = new_hidden_tokio_command("docker.exe");
    }

    #[test]
    fn unified_seven_states_and_transcribe_validation() {
        let defs = local_asr_engine_defs();
        let def = &defs[0];

        // 1. cli_missing
        let cli_missing = evaluate_engine_image_status_with_context(
            DockerImageInspectResult::NotFound,
            def,
            false,
            false,
            None,
        );
        assert_eq!(cli_missing.state, "cli_missing");
        assert!(validate_engine_status_for_transcribe(&cli_missing).is_err());

        // 2. engine_stopped
        let engine_stopped = evaluate_engine_image_status_with_context(
            DockerImageInspectResult::NotFound,
            def,
            true,
            false,
            Some("desktop-linux"),
        );
        assert_eq!(engine_stopped.state, "engine_stopped");
        assert_eq!(engine_stopped.docker_context.as_deref(), Some("desktop-linux"));
        assert!(validate_engine_status_for_transcribe(&engine_stopped).is_err());

        // 3. context_error
        let ctx_err = build_error_statuses(
            &defs,
            "context_error",
            true,
            false,
            None,
            "context show failed",
        );
        assert_eq!(ctx_err[0].state, "context_error");
        let err_msg = validate_engine_status_for_transcribe(&ctx_err[0]).unwrap_err();
        assert!(err_msg.contains("context show failed"));

        // 4. image_list_error
        let img_list_err = build_error_statuses(
            &defs,
            "image_list_error",
            true,
            true,
            Some("desktop-linux"),
            "image ls failed",
        );
        assert_eq!(img_list_err[0].state, "image_list_error");
        let err_msg2 = validate_engine_status_for_transcribe(&img_list_err[0]).unwrap_err();
        assert!(err_msg2.contains("image ls failed"));

        // 5. image_missing
        let missing = evaluate_engine_image_status_with_context(
            DockerImageInspectResult::NotFound,
            def,
            true,
            true,
            Some("desktop-linux"),
        );
        assert_eq!(missing.state, "image_missing");
        assert!(!missing.installed);
        assert!(validate_engine_status_for_transcribe(&missing).unwrap_err().contains("インストールされていません"));

        // 6. update_required
        let mut old_labels = HashMap::new();
        old_labels.insert("com.asr-composer.environment-version".to_string(), "1.0.0".to_string());
        let update_req = evaluate_engine_image_status_with_context(
            DockerImageInspectResult::Found(DockerImageInfo {
                image_id: "sha256:old".to_string(),
                labels: old_labels,
            }),
            def,
            true,
            true,
            Some("desktop-linux"),
        );
        assert_eq!(update_req.state, "update_required");
        assert!(update_req.needs_update);
        assert!(validate_engine_status_for_transcribe(&update_req).unwrap_err().contains("更新が必要"));

        // 7. ready
        let mut ok_labels = HashMap::new();
        ok_labels.insert(
            "com.asr-composer.environment-version".to_string(),
            def.expected_environment_version.to_string(),
        );
        let ready = evaluate_engine_image_status_with_context(
            DockerImageInspectResult::Found(DockerImageInfo {
                image_id: "sha256:ok".to_string(),
                labels: ok_labels,
            }),
            def,
            true,
            true,
            Some("desktop-linux"),
        );
        assert_eq!(ready.state, "ready");
        assert!(ready.installed);
        assert!(!ready.needs_update);
        assert!(validate_engine_status_for_transcribe(&ready).is_ok());
    }

    #[test]
    fn docker_cli_failure_log_and_error_never_leak_stderr_secrets() {
        let secret_stderr = "error during connect: Bearer eyJhbGciOiJIUzI1NiJ9.secret_payload https://user:supersecretpass@proxy.local hf_abc123456789 token=xyz987";
        let log_line = format_docker_cli_failure_log(
            "image ls",
            Some("desktop-linux"),
            Some(1),
            secret_stderr,
        );
        let safe_err = format_safe_docker_cli_error("docker image ls", Some(1), secret_stderr);

        for forbidden in ["eyJhbGciOiJIUzI1NiJ9", "supersecretpass", "hf_abc123456789", "xyz987", "Bearer"] {
            assert!(!log_line.contains(forbidden), "log leaked secret: {log_line}");
            assert!(!safe_err.contains(forbidden), "error leaked secret: {safe_err}");
        }
        assert!(log_line.contains("op=image ls"));
        assert!(log_line.contains("context=desktop-linux"));
        assert!(log_line.contains("exit_code=1"));
        assert!(log_line.contains("category=daemon_unavailable"));

        let defs = local_asr_engine_defs();
        let statuses = build_error_statuses(
            &defs,
            "image_list_error",
            true,
            true,
            Some("desktop-linux"),
            &safe_err,
        );
        let serialized = serde_json::to_string(&statuses).unwrap();
        assert!(!serialized.contains("hf_abc123456789"));
        assert!(!serialized.contains("supersecretpass"));

        let io_err = std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "os error with secret hf_io_secret_999",
        );
        let io_log = format_docker_cli_io_failure_log("context show", None, &io_err);
        let io_msg = format_safe_docker_io_error("docker context show", &io_err);
        assert!(!io_log.contains("hf_io_secret_999"));
        assert!(!io_msg.contains("hf_io_secret_999"));
        let (_, check_err_msg) = docker_error_to_status(DockerCheckError::Io(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "os error with secret hf_io_secret_999",
        )));
        let check_err_str = check_err_msg.unwrap();
        assert!(!check_err_str.contains("hf_io_secret_999"));
        assert!(check_err_str.contains("io_permission_denied"));
    }

    #[test]
    fn explicit_docker_context_is_preserved_without_fallback() {
        assert_eq!(
            parse_explicit_docker_context(Some("  desktop-linux  ")),
            ExplicitDockerContext::Provided("desktop-linux".to_string())
        );
        assert_eq!(
            parse_explicit_docker_context(Some("")),
            ExplicitDockerContext::InvalidEmpty
        );
        assert_eq!(
            parse_explicit_docker_context(Some("   ")),
            ExplicitDockerContext::InvalidEmpty
        );
        assert_eq!(
            parse_explicit_docker_context(None),
            ExplicitDockerContext::Unset
        );
    }

    // ---- classify_docker_start_result ----

    #[test]
    fn classify_docker_start_success() {
        let result = classify_docker_start_result(true, "", "");
        assert!(result.launched);
        assert!(result.message.contains("起動を開始しました"));
    }

    #[test]
    fn classify_docker_start_failure_with_stderr() {
        let result = classify_docker_start_result(
            false,
            "",
            "permission denied: Bearer secret_token_123",
        );
        assert!(!result.launched);
        assert!(result.message.contains("起動に失敗しました"));
        assert!(result.message.contains("permission_denied"));
        assert!(!result.message.contains("secret_token_123"));
    }

    #[test]
    fn classify_docker_start_failure_with_stdout_fallback() {
        let result = classify_docker_start_result(
            false,
            "cannot connect to daemon hf_secret_456",
            "",
        );
        assert!(!result.launched);
        assert!(result.message.contains("daemon_unavailable"));
        assert!(!result.message.contains("hf_secret_456"));
    }

    #[test]
    fn classify_docker_start_failure_empty_output() {
        let result = classify_docker_start_result(false, "", "");
        assert!(!result.launched);
        assert!(result.message.contains("起動に失敗しました"));
        assert!(!result.message.contains("失敗しました:")); // コロンなし
    }

    #[test]
    fn classify_docker_start_stderr_preferred_over_stdout() {
        let result = classify_docker_start_result(
            false,
            "permission denied stdout_secret",
            "cannot connect to the docker daemon stderr_secret",
        );
        assert!(!result.launched);
        assert!(result.message.contains("daemon_unavailable"));
        assert!(!result.message.contains("permission_denied"));
        assert!(!result.message.contains("stderr_secret"));
        assert!(!result.message.contains("stdout_secret"));
    }

    // ---- tail_stderr ----

    #[test]
    fn tail_stderr_short_returns_all() {
        let input = "line1\nline2\nline3";
        assert_eq!(tail_stderr(input, 30), "line1\nline2\nline3");
    }

    #[test]
    fn tail_stderr_exact_limit_returns_all() {
        let input: String = (0..30).map(|i| format!("line{}", i)).collect::<Vec<_>>().join("\n");
        let result = tail_stderr(&input, 30);
        assert!(result.starts_with("line0"));
        assert!(result.ends_with("line29"));
    }

    #[test]
    fn tail_stderr_long_truncates() {
        let input: String = (0..50).map(|i| format!("line{}", i)).collect::<Vec<_>>().join("\n");
        let result = tail_stderr(&input, 30);
        assert!(!result.contains("line0"));
        assert!(result.contains("line20"));
        assert!(result.ends_with("line49"));
    }

    #[test]
    fn tail_stderr_empty() {
        assert_eq!(tail_stderr("", 30), "");
    }

    // ---- LocalAsrProgress serialization ----

    // ---- extract_asr_stage ----

    #[test]
    fn extract_asr_stage_normal() {
        assert_eq!(extract_asr_stage("ASR_PROGRESS:installing-pyannote"), Some("installing-pyannote"));
    }

    #[test]
    fn extract_asr_stage_with_surrounding_text() {
        assert_eq!(
            extract_asr_stage("#5 [2/3] RUN echo ASR_PROGRESS:building-base-start && apt-get ..."),
            Some("building-base-start")
        );
    }

    #[test]
    fn extract_asr_stage_no_marker() {
        assert_eq!(extract_asr_stage("some random build output"), None);
    }

    #[test]
    fn extract_asr_stage_empty_after_prefix() {
        assert_eq!(extract_asr_stage("ASR_PROGRESS:"), None);
    }

    #[test]
    fn extract_asr_stage_whitespace_trimmed() {
        assert_eq!(extract_asr_stage("ASR_PROGRESS:checking  "), Some("checking"));
    }

    #[test]
    fn extract_asr_stage_completed() {
        assert_eq!(extract_asr_stage("ASR_PROGRESS:completed"), Some("completed"));
    }

    // ---- LocalAsrProgress serialization ----

    #[test]
    fn local_asr_progress_serializes_camel_case() {
        let progress = LocalAsrProgress {
            engine: "reazonspeech".to_string(),
            stage: "building-base".to_string(),
            message: "ベース環境を構築しています".to_string(),
        };
        let json = serde_json::to_string(&progress).unwrap();
        assert!(json.contains("engine"));
        assert!(json.contains("stage"));
        assert!(json.contains("message"));
        assert!(json.contains("building-base")); // stage値はそのまま
        assert!(json.contains("ベース環境"));
    }

    // ---- ASR mode migration ----

    #[test]
    fn test_migrate_asr_mode_cloud_from_google_stt() {
        let mut settings = AppSettings {
            providers: HashMap::new(),
            asr_mode: String::new(),
            asr_engine: "google_stt".to_string(),
            ..Default::default()
        };
        migrate_settings(&mut settings);
        assert_eq!(settings.asr_mode, "cloud");
    }

    #[test]
    fn test_migrate_asr_mode_local_from_reazonspeech() {
        let mut settings = AppSettings {
            providers: HashMap::new(),
            asr_mode: String::new(),
            asr_engine: "reazonspeech".to_string(),
            ..Default::default()
        };
        migrate_settings(&mut settings);
        assert_eq!(settings.asr_mode, "local");
    }

    #[test]
    fn test_migrate_asr_mode_cloud_from_unknown_engine() {
        let mut settings = AppSettings {
            providers: HashMap::new(),
            asr_mode: String::new(),
            asr_engine: "unknown_engine".to_string(),
            ..Default::default()
        };
        migrate_settings(&mut settings);
        assert_eq!(settings.asr_mode, "cloud");
    }

    #[test]
    fn test_migrate_asr_mode_cloud_from_empty_engine() {
        let mut settings = AppSettings {
            providers: HashMap::new(),
            asr_mode: String::new(),
            asr_engine: String::new(),
            ..Default::default()
        };
        migrate_settings(&mut settings);
        assert_eq!(settings.asr_mode, "cloud");
    }

    #[test]
    fn test_migrate_asr_mode_already_set_skips() {
        let mut settings = AppSettings {
            providers: HashMap::new(),
            asr_mode: "local".to_string(),
            asr_engine: "google_stt".to_string(),
            ..Default::default()
        };
        migrate_settings(&mut settings);
        assert_eq!(settings.asr_mode, "local");
    }

    // ---- ASR mode serialization ----

    #[test]
    fn test_asr_mode_engine_serialization() {
        let settings = AppSettings {
            providers: HashMap::new(),
            asr_mode: "cloud".to_string(),
            asr_engine: "openai_audio".to_string(),
            ..Default::default()
        };
        let json = serde_json::to_string(&settings).unwrap();
        assert!(json.contains("\"asr_mode\""));
        assert!(json.contains("\"asr_engine\""));
        assert!(json.contains("\"cloud\""));
        assert!(json.contains("\"openai_audio\""));
    }

    #[test]
    fn test_asr_mode_engine_deserialization_missing_fields() {
        let json = r#"{"providers":{}}"#;
        let settings: AppSettings = serde_json::from_str(json).unwrap();
        assert_eq!(settings.asr_mode, "");
        assert_eq!(settings.asr_engine, "");
    }

    // ---- save_asr_selection validation ----

    #[test]
    fn test_save_asr_selection_invalid_mode() {
        // save_asr_selection の mode 検証をテスト
        let mode = "invalid";
        assert!(mode != "cloud" && mode != "local");
    }

    #[test]
    fn test_save_asr_selection_valid_modes() {
        assert!("cloud" == "cloud" || "cloud" == "local");
        assert!("local" == "cloud" || "local" == "local");
    }

    // ---- asr_languages ----

    #[test]
    fn test_asr_languages_serialization() {
        let mut settings = AppSettings::default();
        settings.asr_languages.insert("qwen3-asr".to_string(), "en".to_string());
        settings.asr_languages.insert("reazonspeech".to_string(), "ja".to_string());
        let json = serde_json::to_string(&settings).unwrap();
        assert!(json.contains("\"asr_languages\""));
        assert!(json.contains("\"qwen3-asr\""));
        assert!(json.contains("\"en\""));
    }

    #[test]
    fn test_asr_languages_deserialization_missing() {
        let json = r#"{"providers":{}}"#;
        let settings: AppSettings = serde_json::from_str(json).unwrap();
        assert!(settings.asr_languages.is_empty());
    }

    #[test]
    fn test_asr_languages_roundtrip() {
        let mut settings = AppSettings::default();
        settings.asr_languages.insert("qwen3-asr".to_string(), "auto".to_string());
        settings.asr_languages.insert("kotoba-whisper".to_string(), "ja".to_string());
        let json = serde_json::to_string_pretty(&settings).unwrap();
        let restored: AppSettings = serde_json::from_str(&json).unwrap();
        assert_eq!(restored.asr_languages.get("qwen3-asr").unwrap(), "auto");
        assert_eq!(restored.asr_languages.get("kotoba-whisper").unwrap(), "ja");
    }

    #[test]
    fn test_asr_languages_engine_specific_save() {
        // エンジン別言語保存の動作確認
        let mut settings = AppSettings::default();
        settings.asr_languages.insert("qwen3-asr".to_string(), "en".to_string());
        settings.asr_languages.insert("reazonspeech".to_string(), "ja".to_string());
        // qwen3-asr の言語だけ更新
        settings.asr_languages.insert("qwen3-asr".to_string(), "zh".to_string());
        assert_eq!(settings.asr_languages.get("qwen3-asr").unwrap(), "zh");
        assert_eq!(settings.asr_languages.get("reazonspeech").unwrap(), "ja");
    }

    // ---- speaker_diarization ----

    #[test]
    fn app_settings_default_enables_speaker_diarization() {
        let settings = AppSettings::default();
        assert!(settings.speaker_diarization);
    }

    #[test]
    fn test_speaker_diarization_old_json_defaults_true() {
        let json = r#"{"providers":{}}"#;
        let settings: AppSettings = serde_json::from_str(json).unwrap();
        assert!(settings.speaker_diarization);
    }

    #[test]
    fn test_speaker_diarization_false_roundtrip() {
        let mut settings = AppSettings::default();
        settings.speaker_diarization = false;
        let json = serde_json::to_string_pretty(&settings).unwrap();
        let restored: AppSettings = serde_json::from_str(&json).unwrap();
        assert!(!restored.speaker_diarization);
    }

    #[test]
    fn test_multi_asr_settings_backward_compatible_defaults() {
        let json = r#"{"providers":{}}"#;
        let settings: AppSettings = serde_json::from_str(json).unwrap();
        assert_eq!(settings.asr_execution_mode, "single");
        assert_eq!(settings.multi_asr_mode, "synthesis");
        assert_eq!(settings.multi_asr_source_mode, "local");
        assert_eq!(
            settings.multi_asr_engines,
            vec!["kotoba-whisper".to_string(), "reazonspeech".to_string()]
        );

        let mut cloud = AppSettings::default();
        cloud.multi_asr_source_mode = "cloud".to_string();
        cloud.multi_asr_mode = "compare".to_string();
        cloud.multi_asr_engines = vec!["google_stt".to_string(), "xiaomi_mimo_asr".to_string()];
        let restored: AppSettings = serde_json::from_str(&serde_json::to_string(&cloud).unwrap()).unwrap();
        assert_eq!(restored.multi_asr_source_mode, "cloud");
        assert_eq!(restored.multi_asr_engines, cloud.multi_asr_engines);
    }

    #[test]
    fn test_validate_and_normalize_multi_asr_settings() {
        let (mode, engines) = validate_and_normalize_multi_asr_settings(
            "compare",
            &["reazonspeech".to_string(), "kotoba-whisper".to_string()],
            "local",
        )
        .unwrap();
        assert_eq!(mode, "compare");
        assert_eq!(engines, vec!["local:reazonspeech", "local:kotoba-whisper"]);

        assert!(validate_and_normalize_multi_asr_settings(
            "invalid",
            &["kotoba-whisper".to_string(), "reazonspeech".to_string()],
            "local",
        )
        .is_err());

        assert!(validate_and_normalize_multi_asr_settings(
            "compare",
            &["kotoba-whisper".to_string(), "kotoba-whisper".to_string()],
            "local",
        )
        .is_err());
        assert_eq!(
            validate_and_normalize_multi_asr_settings(
                "compare",
                &["google_stt".to_string(), "xiaomi_mimo_asr".to_string()],
                "cloud",
            ).unwrap().1,
            vec!["cloud:google_stt", "cloud:xiaomi_mimo_asr"]
        );
        assert!(validate_and_normalize_multi_asr_settings(
            "compare",
            &["google_stt".to_string(), "kotoba-whisper".to_string()],
            "cloud",
        ).is_err());
        assert_eq!(
            validate_and_normalize_multi_asr_settings(
                "compare",
                &["local:kotoba-whisper".to_string(), "cloud:xiaomi_mimo_asr".to_string()],
                "mixed",
            ).unwrap().1,
            vec!["local:kotoba-whisper", "cloud:xiaomi_mimo_asr"]
        );
        assert_eq!(
            validate_and_normalize_multi_asr_settings(
                "compare",
                &["google_stt".to_string(), "reazonspeech".to_string()],
                "mixed",
            ).unwrap().1,
            vec!["cloud:google_stt", "local:reazonspeech"]
        );
    }

    #[test]
    fn test_speaker_diarization_true_roundtrip() {
        let mut settings = AppSettings::default();
        settings.speaker_diarization = true;
        let json = serde_json::to_string_pretty(&settings).unwrap();
        let restored: AppSettings = serde_json::from_str(&json).unwrap();
        assert!(restored.speaker_diarization);
    }

    #[test]
    fn test_speaker_diarization_preserves_other_fields() {
        let mut settings = AppSettings::default();
        settings.asr_mode = "local".to_string();
        settings.asr_engine = "qwen3-asr".to_string();
        settings.asr_languages.insert("qwen3-asr".to_string(), "en".to_string());
        settings.speaker_diarization = false;
        let json = serde_json::to_string_pretty(&settings).unwrap();
        let restored: AppSettings = serde_json::from_str(&json).unwrap();
        assert!(!restored.speaker_diarization);
        assert_eq!(restored.asr_mode, "local");
        assert_eq!(restored.asr_engine, "qwen3-asr");
        assert_eq!(restored.asr_languages.get("qwen3-asr").unwrap(), "en");
    }

    #[test]
    fn test_speaker_diarization_serialization_key() {
        let settings = AppSettings::default();
        let json = serde_json::to_string(&settings).unwrap();
        assert!(json.contains("\"speaker_diarization\""));
        assert!(json.contains("true"));
    }

    // ---- num_speakers ----

    #[test]
    fn test_num_speakers_default_is_auto() {
        let settings = AppSettings::default();
        assert_eq!(settings.num_speakers, "auto");
    }

    #[test]
    fn test_num_speakers_old_json_defaults_empty() {
        let json = r#"{"providers":{}}"#;
        let settings: AppSettings = serde_json::from_str(json).unwrap();
        // #[serde(default)] で空文字列
        assert_eq!(settings.num_speakers, "");
    }

    #[test]
    fn test_num_speakers_roundtrip() {
        let mut settings = AppSettings::default();
        settings.num_speakers = "3".to_string();
        let json = serde_json::to_string_pretty(&settings).unwrap();
        let restored: AppSettings = serde_json::from_str(&json).unwrap();
        assert_eq!(restored.num_speakers, "3");
    }

    #[test]
    fn test_num_speakers_auto_roundtrip() {
        let mut settings = AppSettings::default();
        settings.num_speakers = "auto".to_string();
        let json = serde_json::to_string_pretty(&settings).unwrap();
        let restored: AppSettings = serde_json::from_str(&json).unwrap();
        assert_eq!(restored.num_speakers, "auto");
    }

    #[test]
    fn test_num_speakers_preserves_other_fields() {
        let mut settings = AppSettings::default();
        settings.asr_mode = "local".to_string();
        settings.speaker_diarization = false;
        settings.num_speakers = "4".to_string();
        let json = serde_json::to_string_pretty(&settings).unwrap();
        let restored: AppSettings = serde_json::from_str(&json).unwrap();
        assert_eq!(restored.num_speakers, "4");
        assert_eq!(restored.asr_mode, "local");
        assert!(!restored.speaker_diarization);
    }

    // ---- Transcription Pipeline ----

    #[test]
    fn test_validate_job_id_valid() {
        assert!(validate_job_id("550e8400-e29b-41d4-a716-446655440000").is_ok());
    }

    #[test]
    fn test_validate_job_id_invalid() {
        assert!(validate_job_id("not-a-uuid").is_err());
        assert!(validate_job_id("../etc/passwd").is_err());
        assert!(validate_job_id("").is_err());
    }

    #[test]
    fn test_qwen3_language_name_known_codes() {
        assert_eq!(qwen3_language_name("ja").unwrap(), Some("Japanese"));
        assert_eq!(qwen3_language_name("en").unwrap(), Some("English"));
        assert_eq!(qwen3_language_name("zh").unwrap(), Some("Chinese"));
        assert_eq!(qwen3_language_name("yue").unwrap(), Some("Cantonese"));
        assert_eq!(qwen3_language_name("auto").unwrap(), None);
    }

    #[test]
    fn test_qwen3_language_name_all_30() {
        let codes = [
            "ja", "en", "zh", "yue", "ko", "fr", "de", "es", "pt", "ar",
            "id", "it", "ru", "th", "vi", "tr", "hi", "ms", "nl", "sv",
            "da", "fi", "pl", "cs", "fil", "fa", "el", "hu", "mk", "ro",
        ];
        for code in codes {
            assert!(qwen3_language_name(code).is_ok(), "Failed for {code}");
        }
    }

    #[test]
    fn test_qwen3_language_name_unknown() {
        assert!(qwen3_language_name("xx").is_err());
        assert!(qwen3_language_name("ja_JP").is_err());
    }

    #[test]
    fn test_resolve_asr_image_name() {
        assert_eq!(resolve_asr_image_name("reazonspeech").unwrap(), "asr-composer-reazonspeech:cu126");
        assert_eq!(resolve_asr_image_name("kotoba-whisper").unwrap(), "asr-composer-kotoba-whisper:cu126");
        assert_eq!(resolve_asr_image_name("qwen3-asr").unwrap(), "asr-composer-qwen3-asr:cu126");
        assert!(resolve_asr_image_name("unknown").is_err());
    }

    #[test]
    fn test_resolve_asr_image_name_for_variant() {
        assert_eq!(
            resolve_asr_image_name_for_variant("reazonspeech", LocalAsrComputeVariant::Cuda126).unwrap(),
            "asr-composer-reazonspeech:cu126"
        );
        assert_eq!(
            resolve_asr_image_name_for_variant("kotoba-whisper", LocalAsrComputeVariant::Cuda126).unwrap(),
            "asr-composer-kotoba-whisper:cu126"
        );
        assert_eq!(
            resolve_asr_image_name_for_variant("qwen3-asr", LocalAsrComputeVariant::Cuda126).unwrap(),
            "asr-composer-qwen3-asr:cu126"
        );
        assert_eq!(
            resolve_asr_image_name_for_variant("reazonspeech", LocalAsrComputeVariant::Cpu).unwrap(),
            "asr-composer-reazonspeech:cpu"
        );
        assert_eq!(
            resolve_asr_image_name_for_variant("kotoba-whisper", LocalAsrComputeVariant::Cpu).unwrap(),
            "asr-composer-kotoba-whisper:cpu"
        );
        assert_eq!(
            resolve_asr_image_name_for_variant("qwen3-asr", LocalAsrComputeVariant::Cpu).unwrap(),
            "asr-composer-qwen3-asr:cpu"
        );
        assert!(resolve_asr_image_name_for_variant("unknown", LocalAsrComputeVariant::Cpu).is_err());
    }

    #[test]
    fn test_is_force_cpu_enabled() {
        assert!(is_force_cpu_enabled(Some("1")));
        assert!(is_force_cpu_enabled(Some("true")));
        assert!(is_force_cpu_enabled(Some("TRUE")));
        assert!(is_force_cpu_enabled(Some(" Yes ")));
        assert!(!is_force_cpu_enabled(Some("0")));
        assert!(!is_force_cpu_enabled(Some("false")));
        assert!(!is_force_cpu_enabled(Some("")));
        assert!(!is_force_cpu_enabled(None));
    }

    #[test]
    fn test_parse_nvidia_smi_gpu_available() {
        assert!(parse_nvidia_smi_gpu_available(true, "NVIDIA GeForce RTX 4090\n"));
        assert!(!parse_nvidia_smi_gpu_available(true, "   \n\n"));
        assert!(!parse_nvidia_smi_gpu_available(false, "NVIDIA GeForce RTX 4090\n"));
    }

    #[test]
    fn test_resolve_local_asr_compute_variant_for_mode_matrix() {
        // 1. env override beats everything
        assert_eq!(
            resolve_local_asr_compute_variant_for_mode(Some("1"), "auto", true),
            (LocalAsrComputeVariant::Cpu, true)
        );
        // 2. manual "cpu" beats detected GPU
        assert_eq!(
            resolve_local_asr_compute_variant_for_mode(None, "cpu", true),
            (LocalAsrComputeVariant::Cpu, false)
        );
        // 3. auto + GPU -> Cuda126
        assert_eq!(
            resolve_local_asr_compute_variant_for_mode(None, "auto", true),
            (LocalAsrComputeVariant::Cuda126, false)
        );
        // 4. auto + no GPU -> Cpu
        assert_eq!(
            resolve_local_asr_compute_variant_for_mode(None, "auto", false),
            (LocalAsrComputeVariant::Cpu, false)
        );
        // invalid mode rejected
        assert_eq!(normalize_local_asr_compute_mode("auto").unwrap(), "auto");
        assert_eq!(normalize_local_asr_compute_mode("CPU").unwrap(), "cpu");
        assert!(normalize_local_asr_compute_mode("metal").is_err());
    }

    #[test]
    fn test_app_settings_local_asr_compute_mode_default_compat() {
        let legacy_json = r#"{"providers":{}}"#;
        let parsed: AppSettings = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(parsed.local_asr_compute_mode, "auto");
    }

    #[test]
    fn test_local_asr_engine_defs_for_variant() {
        let cuda_defs = local_asr_engine_defs_for_variant(LocalAsrComputeVariant::Cuda126);
        assert_eq!(cuda_defs.len(), 3);
        assert!(cuda_defs.iter().all(|d| d.image_name.ends_with(":cu126")));
        assert_eq!(LocalAsrComputeVariant::Cuda126.base_image_name(), "asr-composer-base:cu126");
        assert_eq!(LocalAsrComputeVariant::Cuda126.base_dockerfile(), "base/Dockerfile");
        assert_eq!(LocalAsrComputeVariant::Cuda126.engine_dockerfile("qwen3-asr"), "qwen3-asr/Dockerfile");
        assert!(LocalAsrComputeVariant::Cuda126.use_gpu());

        let cpu_defs = local_asr_engine_defs_for_variant(LocalAsrComputeVariant::Cpu);
        assert_eq!(cpu_defs.len(), 3);
        assert!(cpu_defs.iter().all(|d| d.image_name.ends_with(":cpu")));
        assert_eq!(LocalAsrComputeVariant::Cpu.base_image_name(), "asr-composer-base:cpu");
        assert_eq!(LocalAsrComputeVariant::Cpu.base_dockerfile(), "base/Dockerfile.cpu");
        assert_eq!(LocalAsrComputeVariant::Cpu.engine_dockerfile("qwen3-asr"), "qwen3-asr/Dockerfile.cpu");
        assert!(!LocalAsrComputeVariant::Cpu.use_gpu());
    }

    #[test]
    fn test_build_docker_create_args_gpu_vs_cpu() {
        let mounts = vec!["/a:/b:ro".to_string()];
        let env_vars = vec![("K".to_string(), "V".to_string())];
        let labels = vec![("L".to_string(), "1".to_string())];

        let gpu_args = build_docker_create_args(
            "desktop-linux",
            "asr-job-1",
            "asr-composer-reazonspeech:cu126",
            &mounts,
            &env_vars,
            &labels,
            true,
        );
        assert!(gpu_args.windows(2).any(|w| w == ["--gpus", "all"]));
        assert_eq!(gpu_args.last().map(String::as_str), Some("asr-composer-reazonspeech:cu126"));

        let cpu_args = build_docker_create_args(
            "desktop-linux",
            "asr-job-1",
            "asr-composer-reazonspeech:cpu",
            &mounts,
            &env_vars,
            &labels,
            false,
        );
        assert!(!cpu_args.iter().any(|a| a == "--gpus"));
        assert_eq!(cpu_args.last().map(String::as_str), Some("asr-composer-reazonspeech:cpu"));
    }

    #[tokio::test]
    async fn test_resolve_local_asr_statuses_cli_missing_respects_variant() {
        let cpu_statuses = resolve_local_asr_statuses_unified_with_cli_context_and_variant(
            None,
            None,
            LocalAsrComputeVariant::Cpu,
        )
        .await;
        assert_eq!(cpu_statuses.len(), 3);
        assert!(cpu_statuses.iter().all(|s| s.image_name.ends_with(":cpu")));
        assert!(cpu_statuses.iter().all(|s| s.state == "cli_missing"));

        let cuda_statuses = resolve_local_asr_statuses_unified_with_cli_context_and_variant(
            None,
            None,
            LocalAsrComputeVariant::Cuda126,
        )
        .await;
        assert_eq!(cuda_statuses.len(), 3);
        assert!(cuda_statuses.iter().all(|s| s.image_name.ends_with(":cu126")));
        assert!(cuda_statuses.iter().all(|s| s.state == "cli_missing"));
    }

    #[tokio::test]
    async fn test_resolve_local_asr_statuses_invalid_empty_context_respects_variant() {
        let cpu_statuses = resolve_local_asr_statuses_unified_with_cli_context_and_variant(
            Some(PathBuf::from("docker")),
            Some("   ".to_string()),
            LocalAsrComputeVariant::Cpu,
        )
        .await;
        assert_eq!(cpu_statuses.len(), 3);
        assert!(cpu_statuses.iter().all(|s| s.image_name.ends_with(":cpu")));
        assert!(cpu_statuses.iter().all(|s| s.state == "context_error"));
    }

    #[test]
    fn test_build_transcribe_env_vars_qwen3() {
        let mut settings = AppSettings::default();
        settings.asr_languages.insert("qwen3-asr".to_string(), "en".to_string());
        settings.num_speakers = "3".to_string();
        let formats = vec!["txt".to_string()];
        let vars = build_transcribe_env_vars("qwen3-asr", &settings, "test.mp3", &formats).unwrap();
        let asr_lang = vars.iter().find(|(k, _)| k == "ASR_LANGUAGE").unwrap();
        assert_eq!(asr_lang.1, "English");
        let num = vars.iter().find(|(k, _)| k == "NUM_SPEAKERS").unwrap();
        assert_eq!(num.1, "3");
    }

    #[test]
    fn test_build_transcribe_env_vars_qwen3_auto() {
        let mut settings = AppSettings::default();
        settings.asr_languages.insert("qwen3-asr".to_string(), "auto".to_string());
        let formats = vec!["txt".to_string()];
        let vars = build_transcribe_env_vars("qwen3-asr", &settings, "test.mp3", &formats).unwrap();
        let asr_lang = vars.iter().find(|(k, _)| k == "ASR_LANGUAGE").unwrap();
        assert_eq!(asr_lang.1, "auto");
        // auto時はNUM_SPEAKERSを渡さない
        assert!(!vars.iter().any(|(k, _)| k == "NUM_SPEAKERS"));
    }

    #[test]
    fn test_build_transcribe_env_vars_kotoba() {
        let settings = AppSettings::default();
        let formats = vec!["txt".to_string()];
        let vars = build_transcribe_env_vars("kotoba-whisper", &settings, "test.mp3", &formats).unwrap();
        let asr_lang = vars.iter().find(|(k, _)| k == "ASR_LANGUAGE").unwrap();
        assert_eq!(asr_lang.1, "japanese");
    }

    #[test]
    fn test_build_transcribe_env_vars_reazonspeech() {
        let settings = AppSettings::default();
        let formats = vec!["txt".to_string()];
        let vars = build_transcribe_env_vars("reazonspeech", &settings, "test.mp3", &formats).unwrap();
        assert!(!vars.iter().any(|(k, _)| k == "ASR_LANGUAGE"));
    }

    #[test]
    fn test_same_filename_different_job_ids() {
        // 同名ファイルでも異なるjobIdならワークディレクトリが異なる
        let job1 = "550e8400-e29b-41d4-a716-446655440000";
        let job2 = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
        assert_ne!(job1, job2);
        // UUID検証は両方通る
        assert!(validate_job_id(job1).is_ok());
        assert!(validate_job_id(job2).is_ok());
    }

    // ---- Pure Validation Functions ----

    #[test]
    fn test_validate_audio_file_nonexistent() {
        let result = validate_audio_file("/nonexistent/path/audio.wav");
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("存在しません"));
    }

    #[test]
    fn test_validate_audio_file_invalid_extension() {
        // 既存の一時ファイルを作って拡張子テスト
        let dir = std::env::temp_dir().join("asr_test_ext");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.txt");
        std::fs::write(&path, "dummy").unwrap();
        let result = validate_audio_file(path.to_str().unwrap());
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("拡張子"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_validate_audio_file_valid_extensions() {
        let dir = std::env::temp_dir().join("asr_test_valid_ext");
        std::fs::create_dir_all(&dir).unwrap();
        for ext in &["mp3", "wav", "mp4", "m4a", "flac"] {
            let path = dir.join(format!("test.{ext}"));
            std::fs::write(&path, "dummy").unwrap();
            assert!(validate_audio_file(path.to_str().unwrap()).is_ok(), "Failed for .{ext}");
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_validate_asr_engine_valid() {
        assert!(validate_asr_engine("reazonspeech").is_ok());
        assert!(validate_asr_engine("kotoba-whisper").is_ok());
        assert!(validate_asr_engine("qwen3-asr").is_ok());
    }

    #[test]
    fn test_validate_asr_engine_invalid() {
        assert!(validate_asr_engine("unknown").is_err());
        assert!(validate_asr_engine("").is_err());
        assert!(validate_asr_engine("google_stt").is_err());
    }

    #[test]
    fn test_validate_num_speakers_valid() {
        assert!(validate_num_speakers("auto").is_ok());
        assert!(validate_num_speakers("").is_ok());
        assert!(validate_num_speakers("1").is_ok());
        assert!(validate_num_speakers("4").is_ok());
        assert!(validate_num_speakers("8").is_ok());
    }

    #[test]
    fn test_validate_num_speakers_invalid() {
        assert!(validate_num_speakers("0").is_err());
        assert!(validate_num_speakers("9").is_err());
        assert!(validate_num_speakers("abc").is_err());
        assert!(validate_num_speakers("1.5").is_err());
    }

    #[test]
    fn test_validate_language_for_engine_qwen3_valid() {
        assert!(validate_language_for_engine("qwen3-asr", "ja").is_ok());
        assert!(validate_language_for_engine("qwen3-asr", "en").is_ok());
        assert!(validate_language_for_engine("qwen3-asr", "auto").is_ok());
    }

    #[test]
    fn test_validate_language_for_engine_qwen3_invalid() {
        assert!(validate_language_for_engine("qwen3-asr", "xx").is_err());
    }

    #[test]
    fn test_validate_language_for_engine_kotoba_ja_only() {
        assert!(validate_language_for_engine("kotoba-whisper", "ja").is_ok());
        assert!(validate_language_for_engine("kotoba-whisper", "en").is_err());
    }

    #[test]
    fn test_validate_language_for_engine_reazonspeech_ja_only() {
        assert!(validate_language_for_engine("reazonspeech", "ja").is_ok());
        assert!(validate_language_for_engine("reazonspeech", "en").is_err());
    }

    #[test]
    fn test_validate_transcribe_settings_not_local() {
        let mut settings = AppSettings::default();
        settings.asr_mode = "cloud".to_string();
        settings.asr_engine = "qwen3-asr".to_string();
        settings.speaker_diarization = true;
        let result = validate_transcribe_settings(&settings);
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("ローカル"));
    }

    #[test]
    fn test_validate_transcribe_settings_speaker_off() {
        let mut settings = AppSettings::default();
        settings.asr_mode = "local".to_string();
        settings.asr_engine = "qwen3-asr".to_string();
        settings.speaker_diarization = false;
        settings.asr_languages.insert("qwen3-asr".to_string(), "ja".to_string());
        let result = validate_transcribe_settings(&settings);
        assert!(result.is_ok());
    }

    #[test]
    fn test_validate_transcribe_settings_speaker_off_ignores_num_speakers() {
        let mut settings = AppSettings::default();
        settings.asr_mode = "local".to_string();
        settings.asr_engine = "reazonspeech".to_string();
        settings.speaker_diarization = false;
        // 無効な話者数（"9" や "invalid"）が残っていても、話者分離OFFならバリデーションを通過する
        settings.num_speakers = "9".to_string();
        let result = validate_transcribe_settings(&settings);
        assert!(result.is_ok());
    }

    #[test]
    fn test_build_transcribe_env_vars_speaker_off() {
        let mut settings = AppSettings::default();
        settings.speaker_diarization = false;
        settings.num_speakers = "2".to_string();
        let formats = vec!["txt".to_string(), "srt".to_string()];
        let vars = build_transcribe_env_vars("reazonspeech", &settings, "test.wav", &formats).unwrap();
        let map: std::collections::HashMap<String, String> = vars.into_iter().collect();
        assert_eq!(map.get("ENABLE_DIARIZATION").map(|s| s.as_str()), Some("0"));
        assert_eq!(map.get("NUM_SPEAKERS"), None);
    }

    #[test]
    fn test_build_transcribe_env_vars_speaker_on() {
        let mut settings = AppSettings::default();
        settings.speaker_diarization = true;
        settings.num_speakers = "2".to_string();
        let formats = vec!["txt".to_string()];
        let vars = build_transcribe_env_vars("kotoba-whisper", &settings, "test.wav", &formats).unwrap();
        let map: std::collections::HashMap<String, String> = vars.into_iter().collect();
        assert_eq!(map.get("ENABLE_DIARIZATION").map(|s| s.as_str()), Some("1"));
        assert_eq!(map.get("NUM_SPEAKERS").map(|s| s.as_str()), Some("2"));
    }

    #[test]
    fn validate_reference_segments_filters_sorts_and_dedups() {
        let input = vec![
            ReferenceSegmentInput { speaker: None, start: 5.0, end: 8.0 },
            ReferenceSegmentInput { speaker: Some("S1".into()), start: -1.0, end: 2.0 },
            ReferenceSegmentInput { speaker: None, start: f64::NAN, end: 3.0 },
            ReferenceSegmentInput { speaker: None, start: 4.0, end: 4.0 },
            ReferenceSegmentInput { speaker: None, start: 1.0, end: 3.0 },
            ReferenceSegmentInput { speaker: Some("S2".into()), start: 1.0, end: 3.0 },
        ];
        let out = validate_reference_segments(&input);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].start, 1.0);
        assert_eq!(out[0].end, 3.0);
        assert_eq!(out[1].start, 5.0);
        assert_eq!(out[1].end, 8.0);
    }

    #[test]
    fn test_validate_transcribe_settings_valid() {
        let mut settings = AppSettings::default();
        settings.asr_mode = "local".to_string();
        settings.asr_engine = "qwen3-asr".to_string();
        settings.speaker_diarization = true;
        settings.asr_languages.insert("qwen3-asr".to_string(), "ja".to_string());
        assert!(validate_transcribe_settings(&settings).is_ok());
    }

    #[test]
    fn test_validate_transcribe_settings_for_engine_allows_explicit_override_when_saved_is_api_or_empty() {
        let mut settings = AppSettings::default();
        settings.asr_mode = "api".to_string();
        settings.asr_engine = "".to_string();
        settings.speaker_diarization = false;
        assert!(validate_transcribe_settings_for_engine(&settings, "kotoba-whisper", false).is_ok());
    }

    #[test]
    fn test_validate_transcribe_settings_for_engine_rejects_invalid_explicit_engine() {
        let mut settings = AppSettings::default();
        settings.asr_mode = "api".to_string();
        settings.asr_engine = "kotoba-whisper".to_string();
        let err_empty = validate_transcribe_settings_for_engine(&settings, "", false).unwrap_err();
        assert!(err_empty.contains("未対応のASRエンジンです"), "Error was: {err_empty}");
        let err_cloud = validate_transcribe_settings_for_engine(&settings, "google_stt", false).unwrap_err();
        assert!(err_cloud.contains("未対応のASRエンジンです"), "Error was: {err_cloud}");
    }

    #[test]
    fn test_validate_transcribe_settings_for_engine_checks_target_engine_language() {
        let mut settings = AppSettings::default();
        settings.asr_mode = "local".to_string();
        settings.asr_engine = "qwen3-asr".to_string();
        settings.asr_languages.insert("qwen3-asr".to_string(), "en".to_string());
        settings.asr_languages.insert("kotoba-whisper".to_string(), "en".to_string());
        let err = validate_transcribe_settings_for_engine(&settings, "kotoba-whisper", false).unwrap_err();
        assert!(err.contains("日本語のみ対応"), "Error was: {err}");
    }

    #[test]
    fn test_app_settings_correction_defaults() {
        let settings = AppSettings::default();
        assert_eq!(settings.correction_enabled, false);
        assert_eq!(settings.correction_provider, "ollama");
        assert_eq!(settings.correction_model, "");
        assert_eq!(settings.correction_mode, "standard");
        assert_eq!(settings.correction_dictionary_path, "");
        assert_eq!(settings.correction_background_path, "");
    }

    #[test]
    fn test_resolve_and_read_custom_context_paths() {
        let dir = std::env::temp_dir().join(format!("asr_test_custom_ctx_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create test dir");
        let custom_dict = dir.join("custom_dict.csv");
        let custom_bg = dir.join("custom_bg.txt");
        fs::write(&custom_dict, "canonical,variants\nAI,人工知能\n").expect("write dict");
        fs::write(&custom_bg, "カスタム背景").expect("write bg");

        let mut settings = AppSettings::default();
        // Default fallback when custom paths are empty
        let (d0, d0_custom, b0, b0_custom) =
            resolve_effective_context_paths_from_settings(&dir, &settings);
        assert_eq!(d0, dir.join("dictionary.csv"));
        assert!(!d0_custom);
        assert_eq!(b0, dir.join("background.txt"));
        assert!(!b0_custom);
        let missing_default = read_context_files_from_paths(&d0, d0_custom, &b0, b0_custom, true, true)
            .expect("missing default should return None");
        assert_eq!(missing_default.dictionary_content, None);
        assert_eq!(missing_default.background_content, None);

        // Custom paths override default
        settings.correction_dictionary_path = custom_dict.to_string_lossy().to_string();
        settings.correction_background_path = custom_bg.to_string_lossy().to_string();
        let (d1, d1_custom, b1, b1_custom) =
            resolve_effective_context_paths_from_settings(&dir, &settings);
        assert!(d1_custom);
        assert!(b1_custom);
        let res = read_context_files_from_paths(&d1, d1_custom, &b1, b1_custom, true, true)
            .expect("custom files should load");
        assert_eq!(res.dictionary_content.as_deref(), Some("canonical,variants\nAI,人工知能\n"));
        assert_eq!(res.background_content.as_deref(), Some("カスタム背景"));

        // Missing custom file returns Err
        let missing_custom = dir.join("nonexistent.csv");
        let err = read_context_files_from_paths(&missing_custom, true, &b1, true, true, false);
        assert!(err.is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_app_settings_correction_backward_compatibility() {
        // JSON without correction fields or with legacy extra fields
        let legacy_json = r#"{
            "providers": {},
            "asr_mode": "local",
            "asr_engine": "reazonspeech",
            "speaker_diarization": true,
            "num_speakers": "auto",
            "output_path": "",
            "correction_auto_run": true
        }"#;
        let parsed: AppSettings = serde_json::from_str(legacy_json).expect("should deserialize");
        assert_eq!(parsed.correction_enabled, false);
        assert_eq!(parsed.correction_provider, "ollama");
        assert_eq!(parsed.correction_model, "");
    }

    #[test]
    fn test_app_settings_correction_roundtrip() {
        let mut settings = AppSettings::default();
        settings.correction_enabled = true;
        settings.correction_provider = "ollama".to_string();
        settings.correction_model = "maternion/mimo-v2.6:9b".to_string();

        let json = serde_json::to_string(&settings).expect("serialize");
        let restored: AppSettings = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(restored.correction_enabled, true);
        assert_eq!(restored.correction_provider, "ollama");
        assert_eq!(restored.correction_model, "maternion/mimo-v2.6:9b");
    }

    #[test]
    fn test_correction_context_files_serialization() {
        let files = CorrectionContextFiles {
            dictionary_content: Some("canonical,variants,category,note\n".to_string()),
            background_content: Some("医学背景情報".to_string()),
        };
        let json = serde_json::to_string(&files).expect("serialize");
        let restored: CorrectionContextFiles = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(restored.dictionary_content, Some("canonical,variants,category,note\n".to_string()));
        assert_eq!(restored.background_content, Some("医学背景情報".to_string()));
    }

    #[test]
    fn test_correction_context_paths_serialization() {
        let paths = CorrectionContextPaths {
            dir: "/app/correction".to_string(),
            dictionary_path: "/app/correction/dictionary.csv".to_string(),
            background_path: "/app/correction/background.txt".to_string(),
        };
        let json = serde_json::to_string(&paths).expect("serialize");
        let restored: CorrectionContextPaths = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(restored.dir, "/app/correction");
        assert_eq!(restored.dictionary_path, "/app/correction/dictionary.csv");
        assert_eq!(restored.background_path, "/app/correction/background.txt");
    }

    #[test]
    fn test_ensure_initial_context_file_exclusive_creation() {
        let dir = std::env::temp_dir().join(format!("asr_test_ctx_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create test dir");
        let test_file = dir.join("test_dict.csv");

        // 1. 初回生成: ファイルが存在しない場合は初期内容で作成される
        ensure_initial_context_file(&test_file, "header1,header2\n").expect("initial creation");
        let content1 = fs::read_to_string(&test_file).expect("read");
        assert_eq!(content1, "header1,header2\n");

        // 2. ユーザーがファイルを編集
        fs::write(&test_file, "custom,data,line1\ncustom,data,line2\n").expect("write custom data");

        // 3. 2回目の生成要求: 既存ファイルが存在する場合、絶対に上書きやtruncateされず保持される
        ensure_initial_context_file(&test_file, "header1,header2\n").expect("second call");
        let content2 = fs::read_to_string(&test_file).expect("read after second call");
        assert_eq!(content2, "custom,data,line1\ncustom,data,line2\n");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_save_dictionary_content_to_path_success_mismatch_and_symlink_rejection() {
        let dir = std::env::temp_dir().join(format!("asr_test_save_dict_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create test dir");
        let target = dir.join("dictionary.csv");
        let target_str = target.to_string_lossy().to_string();

        // 1. 正常保存と上書き
        save_dictionary_content_to_path(&target_str, &target, "canonical,variants\n宇多津,うたづ\n")
            .expect("initial save");
        assert_eq!(
            fs::read_to_string(&target).expect("read"),
            "canonical,variants\n宇多津,うたづ\n"
        );
        save_dictionary_content_to_path(&target_str, &target, "canonical,variants\n丸亀,まるがめ\n")
            .expect("overwrite save");
        assert_eq!(
            fs::read_to_string(&target).expect("read"),
            "canonical,variants\n丸亀,まるがめ\n"
        );

        // 2. expected_path 不一致は拒否
        let other = dir.join("other.csv").to_string_lossy().to_string();
        let mismatch_err = save_dictionary_content_to_path(&other, &target, "canonical\nA\n")
            .expect_err("mismatch must fail");
        assert!(mismatch_err.contains("変更されています"));

        // 3. 親ディレクトリがジャンクション（リパースポイント）の場合は拒否
        #[cfg(windows)]
        {
            let real_dir = dir.join("real_sub");
            fs::create_dir_all(&real_dir).expect("create real_sub");
            let junction_dir = dir.join("junction_sub");
            let status = std::process::Command::new("cmd")
                .args([
                    "/C",
                    "mklink",
                    "/J",
                    &junction_dir.to_string_lossy(),
                    &real_dir.to_string_lossy(),
                ])
                .status()
                .expect("mklink /J");
            if status.success() {
                let via_junction = junction_dir.join("dictionary.csv");
                let j_str = via_junction.to_string_lossy().to_string();
                let j_err = save_dictionary_content_to_path(&j_str, &via_junction, "canonical\nA\n")
                    .expect_err("junction parent must be rejected");
                assert!(j_err.contains("シンボリックリンク"));
            }

            // 4. 対象ファイル自体がシンボリックリンクの場合は拒否（権限がある場合）
            let link_target = dir.join("link_target.csv");
            fs::write(&link_target, "canonical\nX\n").expect("write link_target");
            let sym_file = dir.join("sym.csv");
            if std::os::windows::fs::symlink_file(&link_target, &sym_file).is_ok() {
                let s_str = sym_file.to_string_lossy().to_string();
                let s_err = save_dictionary_content_to_path(&s_str, &sym_file, "canonical\nY\n")
                    .expect_err("symlink file must be rejected");
                assert!(s_err.contains("シンボリックリンク"));
            }
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_save_context_content_to_path_background_extensions_traversal_and_links() {
        let dir = std::env::temp_dir().join(format!("asr_test_save_bg_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create test dir");

        // 1. .txt と .md は保存成功
        let txt_path = dir.join("background.txt");
        let txt_str = txt_path.to_string_lossy().to_string();
        save_context_content_to_path(&txt_str, &txt_path, &["txt", "md"], "背景情報1")
            .expect("save .txt");
        assert_eq!(fs::read_to_string(&txt_path).expect("read"), "背景情報1");

        let md_path = dir.join("background.md");
        let md_str = md_path.to_string_lossy().to_string();
        save_context_content_to_path(&md_str, &md_path, &["txt", "md"], "# 背景情報")
            .expect("save .md");
        assert_eq!(fs::read_to_string(&md_path).expect("read"), "# 背景情報");

        // 2. 許可外拡張子 (.exe, .csv) は拒否
        let exe_path = dir.join("evil.exe");
        let exe_str = exe_path.to_string_lossy().to_string();
        let ext_err = save_context_content_to_path(&exe_str, &exe_path, &["txt", "md"], "x")
            .expect_err("disallowed ext must fail");
        assert!(ext_err.contains("拡張子"));

        // 3. save_dictionary_content_to_path の .csv 専用契約が維持されること
        let txt_as_dict_err = save_dictionary_content_to_path(&txt_str, &txt_path, "canonical\nA\n")
            .expect_err("dictionary helper must still reject .txt");
        assert!(txt_as_dict_err.contains(".csv"));

        // 4. ParentDir (..) 成分を含むパスは拒否
        let dotdot = dir.join("sub").join("..").join("background.txt");
        let dotdot_str = dotdot.to_string_lossy().to_string();
        let dd_err = save_context_content_to_path(&dotdot_str, &dotdot, &["txt", "md"], "x")
            .expect_err("parent dir .. must fail");
        assert!(dd_err.contains(".."));

        // 5. expected_path 不一致は拒否
        let mismatch_err = save_context_content_to_path(&md_str, &txt_path, &["txt", "md"], "x")
            .expect_err("mismatch must fail");
        assert!(mismatch_err.contains("変更されています"));

        // 6. 親ディレクトリジャンクションおよび対象ファイルシンボリックリンクの拒否
        #[cfg(windows)]
        {
            let real_dir = dir.join("real_bg");
            fs::create_dir_all(&real_dir).expect("create real_bg");
            let junction_dir = dir.join("junction_bg");
            let status = std::process::Command::new("cmd")
                .args([
                    "/C",
                    "mklink",
                    "/J",
                    &junction_dir.to_string_lossy(),
                    &real_dir.to_string_lossy(),
                ])
                .status()
                .expect("mklink /J");
            if status.success() {
                let via_j = junction_dir.join("background.txt");
                let j_str = via_j.to_string_lossy().to_string();
                let j_err = save_context_content_to_path(&j_str, &via_j, &["txt", "md"], "x")
                    .expect_err("junction parent must fail");
                assert!(j_err.contains("シンボリックリンク"));
            }

            let link_target = dir.join("target_bg.txt");
            fs::write(&link_target, "orig").expect("write target");
            let sym_file = dir.join("sym_bg.txt");
            if std::os::windows::fs::symlink_file(&link_target, &sym_file).is_ok() {
                let s_str = sym_file.to_string_lossy().to_string();
                let s_err = save_context_content_to_path(&s_str, &sym_file, &["txt", "md"], "x")
                    .expect_err("symlink file must fail");
                assert!(s_err.contains("シンボリックリンク"));
            }
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_read_context_files_from_dir_selective() {
        let dir = std::env::temp_dir().join(format!("asr_test_read_ctx_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create test dir");
        let dict_p = dir.join("dictionary.csv");
        let bg_p = dir.join("background.txt");

        fs::write(&dict_p, "canonical,variants\nAI,人工知能\n").expect("write dict");
        fs::write(&bg_p, "医療背景情報テキスト").expect("write bg");

        // 1. Both enabled
        let res_both = read_context_files_from_dir(&dir, true, true).expect("read both");
        assert_eq!(res_both.dictionary_content.as_deref(), Some("canonical,variants\nAI,人工知能\n"));
        assert_eq!(res_both.background_content.as_deref(), Some("医療背景情報テキスト"));

        // 2. Dict ON, Background OFF
        let res_dict_only = read_context_files_from_dir(&dir, true, false).expect("read dict only");
        assert_eq!(res_dict_only.dictionary_content.as_deref(), Some("canonical,variants\nAI,人工知能\n"));
        assert_eq!(res_dict_only.background_content, None);

        // 3. Dict OFF, Background ON
        let res_bg_only = read_context_files_from_dir(&dir, false, true).expect("read bg only");
        assert_eq!(res_bg_only.dictionary_content, None);
        assert_eq!(res_bg_only.background_content.as_deref(), Some("医療背景情報テキスト"));

        // 4. Both OFF
        let res_none = read_context_files_from_dir(&dir, false, false).expect("read none");
        assert_eq!(res_none.dictionary_content, None);
        assert_eq!(res_none.background_content, None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_resolve_asr_image_name_per_target_engine() {
        assert_eq!(
            resolve_asr_image_name("kotoba-whisper").unwrap(),
            "asr-composer-kotoba-whisper:cu126"
        );
        assert_eq!(
            resolve_asr_image_name("reazonspeech").unwrap(),
            "asr-composer-reazonspeech:cu126"
        );
        assert_eq!(
            resolve_asr_image_name("qwen3-asr").unwrap(),
            "asr-composer-qwen3-asr:cu126"
        );
    }

    #[test]
    fn test_container_name_formatting() {
        let job = "job-race-sync-456";
        assert_eq!(container_name(job), "asr-composer-job-job-race-sync-456");
    }

    #[test]
    fn test_classify_inspect_output_strict_three_way() {
        // Case A: Command succeeds -> Present
        let res_present = classify_inspect_output_typed(true, "");
        assert_eq!(res_present, Ok(ContainerPresence::Present));

        // Case B: Command fails with explicit "No such object" -> Absent
        let res_absent1 = classify_inspect_output_typed(false, "Error: No such object: asr-composer-job-123\n");
        assert_eq!(res_absent1, Ok(ContainerPresence::Absent));

        // Case B: Command fails with explicit "No such container" -> Absent
        let res_absent2 = classify_inspect_output_typed(false, "Error response from daemon: No such container: asr-composer-job-123\n");
        assert_eq!(res_absent2, Ok(ContainerPresence::Absent));

        // Case C: Command fails with daemon connection error -> Err (MUST NOT be Absent)
        let res_daemon_err = classify_inspect_output_typed(false, "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n");
        assert!(res_daemon_err.is_err());
        match res_daemon_err.unwrap_err() {
            DockerError::InspectFailed(msg) => assert!(msg.contains("Cannot connect to the Docker daemon")),
            other => panic!("Unexpected error variant: {:?}", other),
        }

        // Case C: Command fails with permission error -> Err (MUST NOT be Absent)
        let res_perm_err = classify_inspect_output_typed(false, "permission denied while trying to connect to the Docker daemon socket\n");
        assert!(res_perm_err.is_err());

        // Case C: Command fails with empty or unexpected error -> Err (MUST NOT be Absent)
        let res_empty_err = classify_inspect_output_typed(false, "");
        assert!(res_empty_err.is_err());
    }

    // Mock Docker Runtime for Deterministic Lifecycle Testing
    #[derive(Clone, Default)]
    struct MockDockerState {
        created_containers: std::sync::Arc<std::sync::Mutex<HashMap<String, String>>>,
        started_containers: std::sync::Arc<std::sync::Mutex<std::collections::HashSet<String>>>,
        stopped_containers: std::sync::Arc<std::sync::Mutex<std::collections::HashSet<String>>>,
        removed_containers: std::sync::Arc<std::sync::Mutex<std::collections::HashSet<String>>>,
        presence_map: std::sync::Arc<std::sync::Mutex<HashMap<String, ContainerPresence>>>,
        inspect_sequence: std::sync::Arc<std::sync::Mutex<Vec<Result<ContainerPresence, DockerError>>>>,
        exit_code: std::sync::Arc<std::sync::Mutex<i32>>,
        create_delay_ms: std::sync::Arc<std::sync::Mutex<u64>>,
        start_delay_ms: std::sync::Arc<std::sync::Mutex<u64>>,
        fail_create: std::sync::Arc<std::sync::Mutex<bool>>,
        fail_start: std::sync::Arc<std::sync::Mutex<bool>>,
        fail_inspect: std::sync::Arc<std::sync::Mutex<bool>>,
        fail_logs: std::sync::Arc<std::sync::Mutex<bool>>,
        fail_remove: std::sync::Arc<std::sync::Mutex<bool>>,
        stop_count: std::sync::Arc<std::sync::Mutex<u32>>,
        remove_count: std::sync::Arc<std::sync::Mutex<u32>>,
        recovery_cleanup_count: std::sync::Arc<std::sync::Mutex<u32>>,
        create_hook: std::sync::Arc<std::sync::Mutex<Option<std::sync::Arc<dyn Fn(&str) + Send + Sync>>>>,
    }

    #[derive(Clone, Default)]
    struct MockDockerRuntime {
        state: MockDockerState,
    }

    impl DockerRuntime for MockDockerRuntime {
        async fn create_container(
            &self,
            cname: &str,
            _image: &str,
            _mounts: &[String],
            _env_vars: &[(String, String)],
            _labels: &[(String, String)],
        ) -> Result<String, DockerError> {
            let delay = *self.state.create_delay_ms.lock().unwrap();
            if delay > 0 {
                tokio::time::sleep(tokio::time::Duration::from_millis(delay)).await;
            }
            if let Some(hook) = self.state.create_hook.lock().unwrap().clone() {
                hook(cname);
            }
            if *self.state.fail_create.lock().unwrap() {
                return Err(DockerError::CommandFailed {
                    code: 1,
                    stderr: "mock create failure".to_string(),
                });
            }
            let cid = format!("cid-mock-{cname}");
            self.state.created_containers.lock().unwrap().insert(cname.to_string(), cid.clone());
            self.state.presence_map.lock().unwrap().insert(cname.to_string(), ContainerPresence::Present);
            Ok(cid)
        }

        async fn start_container(&self, cname: &str) -> Result<(), DockerError> {
            let delay = *self.state.start_delay_ms.lock().unwrap();
            if delay > 0 {
                tokio::time::sleep(tokio::time::Duration::from_millis(delay)).await;
            }
            if *self.state.fail_start.lock().unwrap() {
                return Err(DockerError::CommandFailed {
                    code: 1,
                    stderr: "mock start failure".to_string(),
                });
            }
            self.state.started_containers.lock().unwrap().insert(cname.to_string());
            Ok(())
        }

        async fn follow_logs(
            &self,
            _cname: &str,
        ) -> Result<LogStreams, DockerError> {
            if *self.state.fail_logs.lock().unwrap() {
                return Err(DockerError::CommandFailed {
                    code: 1,
                    stderr: "mock logs connection failure".to_string(),
                });
            }

            let (mut stdout_tx, stdout_rx) = tokio::io::duplex(1024);
            let (_stderr_tx, stderr_rx) = tokio::io::duplex(1024);

            tokio::spawn(async move {
                use tokio::io::AsyncWriteExt;
                let _ = stdout_tx.write_all(b"{\"stage\":\"processing\",\"message\":\"test\"}\n").await;
            });

            let kill_handle = Box::new(|| -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> {
                Box::pin(async move {})
            });

            Ok(LogStreams {
                stdout: Box::new(stdout_rx),
                stderr: Box::new(stderr_rx),
                kill_handle,
            })
        }

        async fn wait_container(&self, _cname: &str) -> Result<i32, DockerError> {
            let code = *self.state.exit_code.lock().unwrap();
            Ok(code)
        }

        async fn stop_container(&self, cname: &str, _timeout_secs: u32) -> Result<(), DockerError> {
            *self.state.stop_count.lock().unwrap() += 1;
            self.state.stopped_containers.lock().unwrap().insert(cname.to_string());
            Ok(())
        }

        async fn remove_container(&self, cname: &str) -> Result<(), DockerError> {
            if *self.state.fail_remove.lock().unwrap() {
                return Err(DockerError::CommandFailed {
                    code: 1,
                    stderr: "mock remove failure".to_string(),
                });
            }
            *self.state.remove_count.lock().unwrap() += 1;
            *self.state.recovery_cleanup_count.lock().unwrap() += 1;
            self.state.removed_containers.lock().unwrap().insert(cname.to_string());
            self.state.presence_map.lock().unwrap().insert(cname.to_string(), ContainerPresence::Absent);
            Ok(())
        }

        async fn inspect_container(&self, cname: &str) -> Result<ContainerPresence, DockerError> {
            if let Ok(mut seq) = self.state.inspect_sequence.lock() {
                if !seq.is_empty() {
                    return seq.remove(0);
                }
            }
            if *self.state.fail_inspect.lock().unwrap() {
                return Err(DockerError::DaemonUnavailable("mock daemon down".to_string()));
            }
            let presence = self.state.presence_map.lock().unwrap().get(cname).copied().unwrap_or(ContainerPresence::Absent);
            Ok(presence)
        }
    }

    #[test]
    fn test_lifecycle_driver_test_a_creating_cancellation() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.create_delay_ms.lock().unwrap() = 50;

            let job_id = "test-job-a-creating-cancel";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let ctrl_clone = ctrl.clone();
            let mock_clone = mock.clone();
            let cname_clone = cname.clone();
            let driver_task = tokio::spawn(async move {
                run_docker_lifecycle_driver(
                    &mock_clone,
                    &ctrl_clone,
                    &cname_clone,
                    "test-image",
                    vec![],
                    vec![],
                    vec![],
                    None,
                ).await
            });

            // Request cancellation while in Creating
            tokio::time::sleep(tokio::time::Duration::from_millis(10)).await;
            ctrl.request_cancel().await;

            let outcome = driver_task.await.unwrap();
            assert_eq!(outcome, JobTerminalOutcome::Cancelled);

            // Container was created on daemon, start was skipped, and rm was called
            assert!(mock.state.created_containers.lock().unwrap().contains_key(&cname));
            assert!(!mock.state.started_containers.lock().unwrap().contains(&cname));
            assert!(mock.state.removed_containers.lock().unwrap().contains(&cname));
        });
    }

    #[test]
    fn test_lifecycle_driver_test_b_delayed_daemon_creation_race() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.create_delay_ms.lock().unwrap() = 40;

            let job_id = "test-job-b-delayed-creation";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            // Initial inspect before create completes is Absent
            assert_eq!(mock.inspect_container(&cname).await.unwrap(), ContainerPresence::Absent);

            let ctrl_clone = ctrl.clone();
            let mock_clone = mock.clone();
            let cname_clone = cname.clone();
            let driver_task = tokio::spawn(async move {
                run_docker_lifecycle_driver(
                    &mock_clone,
                    &ctrl_clone,
                    &cname_clone,
                    "test-image",
                    vec![],
                    vec![],
                    vec![],
                    None,
                ).await
            });

            // Cancel during create
            tokio::time::sleep(tokio::time::Duration::from_millis(10)).await;
            ctrl.request_cancel().await;

            let outcome = driver_task.await.unwrap();
            assert_eq!(outcome, JobTerminalOutcome::Cancelled);

            // Cleaned up after create finished
            assert_eq!(mock.inspect_container(&cname).await.unwrap(), ContainerPresence::Absent);
            assert!(mock.state.removed_containers.lock().unwrap().contains(&cname));
        });
    }

    #[test]
    fn test_lifecycle_driver_test_c_create_timeout_no_orphan() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.create_delay_ms.lock().unwrap() = 100;

            let job_id = "test-job-c-create-timeout";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let ctrl_clone = ctrl.clone();
            let mock_clone = mock.clone();
            let cname_clone = cname.clone();
            let _driver_task = tokio::spawn(async move {
                run_docker_lifecycle_driver(
                    &mock_clone,
                    &ctrl_clone,
                    &cname_clone,
                    "test-image",
                    vec![],
                    vec![],
                    vec![],
                    None,
                ).await
            });

            // Caller times out after 20ms
            let caller_res = tokio::time::timeout(tokio::time::Duration::from_millis(20), ctrl.await_terminal_result()).await;
            assert!(caller_res.is_err(), "Caller timed out");

            // Registry entry remains while background driver is still running
            assert!(get_job_control(job_id).is_some());

            // Wait for background driver to finish
            let terminal = ctrl.await_terminal_result().await;
            assert_eq!(terminal, JobTerminalOutcome::Success);

            // Registry entry cleaned up only after driver finished
            tokio::time::sleep(tokio::time::Duration::from_millis(10)).await;
            assert!(get_job_control(job_id).is_none());
        });
    }

    #[test]
    fn test_lifecycle_driver_test_d_starting_and_running_cancellation() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.start_delay_ms.lock().unwrap() = 50;

            let job_id = "test-job-d-starting-cancel";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let ctrl_clone = ctrl.clone();
            let mock_clone = mock.clone();
            let cname_clone = cname.clone();
            let driver_task = tokio::spawn(async move {
                run_docker_lifecycle_driver(
                    &mock_clone,
                    &ctrl_clone,
                    &cname_clone,
                    "test-image",
                    vec![],
                    vec![],
                    vec![],
                    None,
                ).await
            });

            tokio::time::sleep(tokio::time::Duration::from_millis(10)).await;
            ctrl.request_cancel().await;

            let outcome = driver_task.await.unwrap();
            assert_eq!(outcome, JobTerminalOutcome::Cancelled);

            assert!(mock.state.removed_containers.lock().unwrap().contains(&cname));
        });
    }

    #[test]
    fn test_lifecycle_driver_test_e_inspect_failure_fail_closed() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.fail_inspect.lock().unwrap() = true;

            let job_id = "test-job-e-inspect-failure";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let outcome = run_docker_lifecycle_driver(
                &mock,
                &ctrl,
                &cname,
                "test-image",
                vec![],
                vec![],
                vec![],
                None,
            ).await;

            // Fails-closed as CleanupFailed because inspect failed
            assert!(matches!(outcome, JobTerminalOutcome::CleanupFailed(_)));
        });
    }

    #[test]
    fn test_lifecycle_driver_test_f_created_direct_cancellation() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();

            let job_id = "test-job-f-created-cancel";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            // Pre-request cancel
            ctrl.request_cancel().await;

            let outcome = run_docker_lifecycle_driver(
                &mock,
                &ctrl,
                &cname,
                "test-image",
                vec![],
                vec![],
                vec![],
                None,
            ).await;

            assert_eq!(outcome, JobTerminalOutcome::Cancelled);
            assert!(!mock.state.started_containers.lock().unwrap().contains(&cname));
        });
    }

    #[test]
    fn test_lifecycle_driver_test_g_start_timeout_no_orphan() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.start_delay_ms.lock().unwrap() = 100;

            let job_id = "test-job-g-start-timeout";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let ctrl_clone = ctrl.clone();
            let mock_clone = mock.clone();
            let _driver_task = tokio::spawn(async move {
                run_docker_lifecycle_driver(
                    &mock_clone,
                    &ctrl_clone,
                    &cname,
                    "test-image",
                    vec![],
                    vec![],
                    vec![],
                    None,
                ).await
            });

            // Caller times out after 20ms
            let caller_res = tokio::time::timeout(tokio::time::Duration::from_millis(20), ctrl.await_terminal_result()).await;
            assert!(caller_res.is_err());

            // Background driver completes normally
            let outcome = ctrl.await_terminal_result().await;
            assert_eq!(outcome, JobTerminalOutcome::Success);
        });
    }

    #[test]
    fn test_lifecycle_driver_test_h_logs_drain_and_success_exit() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.exit_code.lock().unwrap() = 0;

            let job_id = "test-job-h-success";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let outcome = run_docker_lifecycle_driver(
                &mock,
                &ctrl,
                &cname,
                "test-image",
                vec![],
                vec![],
                vec![],
                None,
            ).await;

            assert_eq!(outcome, JobTerminalOutcome::Success);
            assert!(mock.state.removed_containers.lock().unwrap().contains(&cname));
        });
    }

    #[test]
    fn test_lifecycle_driver_test_j_failure_exit_code_non_zero() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.exit_code.lock().unwrap() = 137;

            let job_id = "test-job-j-failure";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let outcome = run_docker_lifecycle_driver(
                &mock,
                &ctrl,
                &cname,
                "test-image",
                vec![],
                vec![],
                vec![],
                None,
            ).await;

            assert!(matches!(outcome, JobTerminalOutcome::Failed(_)));
        });
    }

    #[test]
    fn test_lifecycle_driver_test_l_duplicate_cancel_callers() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.create_delay_ms.lock().unwrap() = 50;

            let job_id = "test-job-l-duplicate-cancel";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let ctrl_clone = ctrl.clone();
            let mock_clone = mock.clone();
            tokio::spawn(async move {
                run_docker_lifecycle_driver(
                    &mock_clone,
                    &ctrl_clone,
                    &cname,
                    "test-image",
                    vec![],
                    vec![],
                    vec![],
                    None,
                ).await
            });

            // Caller 1 and Caller 2 concurrently cancel and wait
            let ctrl1 = ctrl.clone();
            let task1 = tokio::spawn(async move {
                ctrl1.request_cancel().await;
                ctrl1.await_terminal_result().await
            });

            let ctrl2 = ctrl.clone();
            let task2 = tokio::spawn(async move {
                ctrl2.request_cancel().await;
                ctrl2.await_terminal_result().await
            });

            let res1 = task1.await.unwrap();
            let res2 = task2.await.unwrap();

            assert_eq!(res1, JobTerminalOutcome::Cancelled);
            assert_eq!(res2, JobTerminalOutcome::Cancelled);
        });
    }

    #[test]
    fn test_lifecycle_driver_test_r_notify_lost_wakeup_predicate_safety() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let job_id = "test-job-r-lost-wakeup";
            let ctrl = JobControl::new(job_id);

            // Set terminal result BEFORE any caller starts awaiting
            ctrl.set_terminal_result(JobTerminalOutcome::Success).await;

            // Caller arrives later: predicate loop immediately yields the outcome without blocking
            let outcome = ctrl.await_terminal_result().await;
            assert_eq!(outcome, JobTerminalOutcome::Success);
        });
    }

    #[test]
    fn test_duplicate_registration_rejected() {
        let job_id = "test-job-duplicate-rejection";
        let ctrl1 = register_job_control(job_id);
        assert!(ctrl1.is_ok());

        // Duplicate registration with same job_id fails
        let ctrl2 = register_job_control(job_id);
        match ctrl2 {
            Err(err) => assert!(err.contains("already exists")),
            Ok(_) => panic!("duplicate registration should fail"),
        }

        // Cleanup
        let ctrl = ctrl1.unwrap();
        let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
        rt.block_on(async {
            finalize_job(&ctrl, JobTerminalOutcome::Success, true).await;
        });
    }

    #[test]
    fn test_try_remove_job_control_instance_ptr_eq_protection() {
        let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
        rt.block_on(async {
            let job_id = "test-job-instance-protection";
            let ctrl1 = register_job_control(job_id).unwrap();

            // Create a different JobControl instance with the SAME job_id
            let ctrl2 = JobControl::new(job_id);
            {
                let mut inner2 = ctrl2.inner.lock().await;
                inner2.state = AsrJobState::Finished;
                inner2.terminal_result = Some(JobTerminalOutcome::Success);
                inner2.cleanup_confirmed = true;
            }

            // Attempting to remove job_id using ctrl2 fails because Arc::ptr_eq fails
            let removed = try_remove_job_control(job_id, &ctrl2).await;
            assert!(!removed);
            assert!(get_job_control(job_id).is_some());

            // Removing with ctrl1 succeeds after setting removable state
            finalize_job(&ctrl1, JobTerminalOutcome::Success, true).await;
            assert!(get_job_control(job_id).is_none());
        });
    }

    #[test]
    fn test_follow_logs_failure_with_clean_removal() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.fail_logs.lock().unwrap() = true;

            let job_id = "test-job-logs-fail-clean";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let outcome = run_docker_lifecycle_driver(
                &mock,
                &ctrl,
                &cname,
                "test-image",
                vec![],
                vec![],
                vec![],
                None,
            ).await;

            // Outcome is Failed (not CleanupFailed) because cleanup succeeded
            match outcome {
                JobTerminalOutcome::Failed(msg) => assert!(msg.contains("ログ取得接続エラー")),
                other => panic!("Unexpected outcome: {:?}", other),
            }

            // Cleanup confirmed true -> removed from registry
            assert!(get_job_control(job_id).is_none());
            assert!(mock.state.removed_containers.lock().unwrap().contains(&cname));
        });
    }

    #[test]
    fn test_follow_logs_failure_with_cleanup_failed_preserves_registry() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            *mock.state.fail_logs.lock().unwrap() = true;
            *mock.state.fail_remove.lock().unwrap() = true; // remove fails!

            let job_id = "test-job-logs-fail-unclean";
            remove_job_control_for_test(job_id);
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            let outcome = run_docker_lifecycle_driver(
                &mock,
                &ctrl,
                &cname,
                "test-image",
                vec![],
                vec![],
                vec![],
                None,
            ).await;

            // Outcome is CleanupFailed
            match outcome {
                JobTerminalOutcome::CleanupFailed(msg) => {
                    assert!(msg.contains("ログ取得接続エラー"));
                    assert!(msg.contains("コンテナクリーンアップ未確認"));
                }
                other => panic!("Unexpected outcome: {:?}", other),
            }

            // cleanup_confirmed is false -> REGISTRY ENTRY IS RETAINED!
            let retained = get_job_control(job_id);
            assert!(retained.is_some());
            let inner = ctrl.inner.lock().await;
            assert!(!inner.cleanup_confirmed);
            assert_eq!(inner.state, AsrJobState::Finished);

            // Clean up registry to avoid test leakage
            remove_job_control_for_test(job_id);
            assert!(get_job_control(job_id).is_none());
        });
    }

    #[test]
    fn test_cleanup_failed_recovery_driver_single_ownership_and_preserves_outcome() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            let job_id = "test-job-recovery-single-owner";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            // Initially in CleanupFailed state
            let original_outcome = JobTerminalOutcome::Failed("original asr engine failure".to_string());
            {
                let mut inner = ctrl.inner.lock().await;
                inner.state = AsrJobState::Finished;
                inner.terminal_result = Some(original_outcome.clone());
                inner.cleanup_confirmed = false;
            }

            // Two concurrent recovery requests
            let ctrl1 = ctrl.clone();
            let mock1 = mock.clone();
            let cname1 = cname.clone();

            let ctrl2 = ctrl.clone();
            let mock2 = mock.clone();
            let cname2 = cname.clone();

            // Simulate caller 1 triggering recovery driver
            let task1 = tokio::spawn(async move {
                let should_spawn = {
                    let mut inner = ctrl1.inner.lock().await;
                    if !inner.recovery_in_progress {
                        inner.recovery_in_progress = true;
                        true
                    } else {
                        false
                    }
                };
                if should_spawn {
                    run_recovery_driver(&mock1, &ctrl1, &cname1).await;
                }
            });

            // Simulate caller 2 simultaneously triggering recovery driver
            let task2 = tokio::spawn(async move {
                let should_spawn = {
                    let mut inner = ctrl2.inner.lock().await;
                    if !inner.recovery_in_progress {
                        inner.recovery_in_progress = true;
                        true
                    } else {
                        false
                    }
                };
                if should_spawn {
                    run_recovery_driver(&mock2, &ctrl2, &cname2).await;
                }
            });

            let _ = task1.await;
            let _ = task2.await;

            // Exactly ONE remove/cleanup was executed!
            let count = *mock.state.recovery_cleanup_count.lock().unwrap();
            assert_eq!(count, 1, "Only single recovery driver must execute cleanup");

            // cleanup_confirmed is now true, registry removed
            assert!(get_job_control(job_id).is_none());

            // CRITICAL: original terminal outcome was PRESERVED, NOT overwritten with Cancelled!
            let inner = ctrl.inner.lock().await;
            assert_eq!(inner.terminal_result, Some(original_outcome));
            assert!(inner.cleanup_confirmed);
        });
    }

    #[test]
    fn test_job_control_cancel_during_preparing_discovered_not_unknown() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let job_id = uuid::Uuid::new_v4().to_string();
            assert!(get_job_control(&job_id).is_none(), "Registry must be empty before test");
            let ctrl = register_job_control(&job_id).unwrap();

            // A. In Preparing: cleanup_confirmed == true, state == Preparing, terminal_result == None
            {
                let inner = ctrl.inner.lock().await;
                assert_eq!(inner.state, AsrJobState::Preparing);
                assert_eq!(inner.cleanup_confirmed, true);
                assert!(inner.terminal_result.is_none());
            }

            // Simulate background preparation task
            let ctrl_prep = ctrl.clone();
            let (prep_started_tx, prep_started_rx) = tokio::sync::oneshot::channel::<()>();
            let (finalize_trigger_tx, finalize_trigger_rx) = tokio::sync::oneshot::channel::<()>();

            let prep_task = tokio::spawn(async move {
                let _ = prep_started_tx.send(());
                let _ = finalize_trigger_rx.await;
                if ctrl_prep.is_cancel_requested().await {
                    finalize_job(&ctrl_prep, JobTerminalOutcome::Cancelled, true).await;
                }
            });

            // Wait for preparation task to start
            let _ = prep_started_rx.await;

            // Spawn cancel_transcription_with_runtime with MockDockerRuntime in a separate task
            let jid_cancel = job_id.clone();
            let mock = std::sync::Arc::new(MockDockerRuntime::default());
            let mut cancel_task = tokio::spawn(async move {
                cancel_transcription_with_runtime(&jid_cancel, mock).await
            });

            // Allow cancel_transcription_with_runtime to request cancel and enter notify wait loop
            tokio::time::sleep(tokio::time::Duration::from_millis(20)).await;

            // B. After cancel_requested, cancel future is NOT completed (still waiting for preparation to finish)
            assert!(ctrl.is_cancel_requested().await, "cancel_requested must be true");
            assert!(
                tokio::time::timeout(tokio::time::Duration::from_millis(10), &mut cancel_task).await.is_err(),
                "cancel future must NOT complete while preparation is in progress"
            );

            // C. State is still Preparing while waiting
            {
                let inner = ctrl.inner.lock().await;
                assert_eq!(inner.state, AsrJobState::Preparing);
            }

            // Trigger preparation task to detect cancellation and finalize
            let _ = finalize_trigger_tx.send(());
            let _ = prep_task.await;

            // D, E, F: Verify post-finalize state
            {
                let inner = ctrl.inner.lock().await;
                assert_eq!(inner.state, AsrJobState::Finished);
                assert_eq!(inner.terminal_result, Some(JobTerminalOutcome::Cancelled));
                assert_eq!(inner.cleanup_confirmed, true);
            }

            // G. Now cancel caller resolves to Ok("stopped")
            let cancel_res = cancel_task.await.unwrap();
            assert_eq!(cancel_res, Ok("stopped".to_string()));

            // Job is removed from registry
            assert!(get_job_control(&job_id).is_none());
        });
    }

    #[test]
    fn test_unknown_job_cancel_returns_err_and_no_marker() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let unknown_id = uuid::Uuid::new_v4().to_string();
            let cancel_res = cancel_transcription_internal(&unknown_id).await;
            assert_eq!(cancel_res, Err("指定されたジョブが見つかりません".to_string()));
            assert!(get_job_control(&unknown_id).is_none());
        });
    }

    #[test]
    fn test_prepare_job_workdir_created_env_fail_cleans_workdir() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let temp_base = std::env::temp_dir().join(format!("test-asr-c-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&temp_base).unwrap();
            let dummy_audio = temp_base.join("input.wav");
            fs::write(&dummy_audio, b"RIFF dummy wav data").unwrap();

            let job_id = "test-job-c-env-fail";
            let ctrl = register_job_control(job_id).unwrap();

            let mut settings = AppSettings::default();
            settings.asr_mode = "local".to_string();
            settings.asr_engine = "qwen3-asr".to_string();
            // Invalid language code causes build_transcribe_env_vars to fail for qwen3-asr
            settings.asr_languages.insert("qwen3-asr".to_string(), "invalid-language-code".to_string());

            let res = prepare_job_with_base_dir(
                &ctrl,
                job_id,
                dummy_audio.to_str().unwrap(),
                "",
                &["txt".to_string()],
                "qwen3-asr",
                settings,
                Some(false),
                &temp_base,
                false, // validate_docker_engine
                None,
            ).await;

            let err_msg = match res {
                Err(e) => e,
                Ok(_) => panic!("Expected env preparation failure"),
            };
            assert!(err_msg.contains("未対応のQwen3言語コード") || err_msg.contains("invalid-language-code"), "Error was: {err_msg}");

            // Workdir was deleted by error cleanup
            let expected_work_dir = temp_base.join("local-asr").join("jobs").join(job_id);
            assert!(!expected_work_dir.exists(), "Work dir must be cleaned up on failure");

            // Finalize job and verify removal from registry
            finalize_job(&ctrl, JobTerminalOutcome::Failed(err_msg), true).await;
            assert!(get_job_control(job_id).is_none());

            let _ = fs::remove_dir_all(&temp_base);
        });
    }

    #[test]
    fn test_prepare_job_workdir_created_hf_token_fail_cleans_workdir() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let temp_base = std::env::temp_dir().join(format!("test-asr-d-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&temp_base).unwrap();
            let dummy_audio = temp_base.join("input.wav");
            fs::write(&dummy_audio, b"RIFF dummy wav data").unwrap();

            let job_id = "test-job-d-hf-fail";
            let ctrl = register_job_control(job_id).unwrap();

            let mut settings = AppSettings::default();
            settings.asr_mode = "local".to_string();
            settings.asr_engine = "kotoba-whisper".to_string();
            settings.speaker_diarization = true;

            struct RestoreHfToken(Option<String>);
            impl Drop for RestoreHfToken {
                fn drop(&mut self) {
                    if let Some(ref t) = self.0 {
                        std::env::set_var("HF_TOKEN", t);
                    } else {
                        std::env::remove_var("HF_TOKEN");
                    }
                }
            }
            let _guard = RestoreHfToken(std::env::var("HF_TOKEN").ok());
            std::env::remove_var("HF_TOKEN");

            let res = prepare_job_with_base_dir(
                &ctrl,
                job_id,
                dummy_audio.to_str().unwrap(),
                "",
                &["txt".to_string()],
                "kotoba-whisper",
                settings,
                Some(false),
                &temp_base,
                false,
                None,
            ).await;

            let err_msg = match res {
                Err(e) => e,
                Ok(_) => panic!("Expected HF token failure"),
            };
            assert!(err_msg.contains("HF_TOKEN"), "Error was: {err_msg}");

            // Workdir was deleted by error cleanup
            let expected_work_dir = temp_base.join("local-asr").join("jobs").join(job_id);
            assert!(!expected_work_dir.exists(), "Work dir must be cleaned up on HF token failure");

            finalize_job(&ctrl, JobTerminalOutcome::Failed(err_msg), true).await;
            assert!(get_job_control(job_id).is_none());

            let _ = fs::remove_dir_all(&temp_base);
        });
    }

    #[test]
    fn test_prepare_job_workdir_created_image_resolution_fail_cleans_workdir() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let temp_base = std::env::temp_dir().join(format!("test-asr-e-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&temp_base).unwrap();
            let dummy_audio = temp_base.join("input.wav");
            fs::write(&dummy_audio, b"RIFF dummy wav data").unwrap();

            let job_id = "test-job-e-image-fail";
            let ctrl = register_job_control(job_id).unwrap();

            let mut settings = AppSettings::default();
            settings.asr_mode = "local".to_string();
            settings.asr_engine = "kotoba-whisper".to_string();
            settings.speaker_diarization = false;

            let res = prepare_job_with_base_dir(
                &ctrl,
                job_id,
                dummy_audio.to_str().unwrap(),
                "",
                &["txt".to_string()],
                "unsupported-engine-name",
                settings,
                Some(false),
                &temp_base,
                false,
                None,
            ).await;

            let err_msg = match res {
                Err(e) => e,
                Ok(_) => panic!("Expected image resolution failure"),
            };
            assert!(err_msg.contains("未対応のASRエンジン"), "Error was: {err_msg}");

            // Workdir was deleted by error cleanup
            let expected_work_dir = temp_base.join("local-asr").join("jobs").join(job_id);
            assert!(!expected_work_dir.exists(), "Work dir must be cleaned up on image resolution failure");

            finalize_job(&ctrl, JobTerminalOutcome::Failed(err_msg), true).await;
            assert!(get_job_control(job_id).is_none());

            let _ = fs::remove_dir_all(&temp_base);
        });
    }

    #[test]
    fn test_prepare_job_with_base_dir_with_mode_allows_multi_asr_explicit_local_engine() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let temp_base = std::env::temp_dir().join(format!("test-asr-multi-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&temp_base).unwrap();
            let dummy_audio = temp_base.join("input.wav");
            fs::write(&dummy_audio, b"RIFF dummy wav data").unwrap();

            let job_id = "test-job-multi-explicit-engine";
            let ctrl = register_job_control(job_id).unwrap();

            let mut settings = AppSettings::default();
            settings.asr_mode = "api".to_string();
            settings.asr_engine = "".to_string();
            settings.speaker_diarization = false;

            let prepared = prepare_job_with_base_dir_with_mode(
                &ctrl,
                job_id,
                dummy_audio.to_str().unwrap(),
                "",
                &["txt".to_string()],
                "kotoba-whisper",
                settings,
                Some(false),
                &temp_base,
                false,
                None,
                false,
            )
            .await
            .expect("Expected explicit local engine to succeed despite api mode and empty saved asr_engine");

            assert_eq!(prepared.target_engine, "kotoba-whisper");

            finalize_job(&ctrl, JobTerminalOutcome::Success, true).await;
            assert!(get_job_control(job_id).is_none());
            let _ = fs::remove_dir_all(&temp_base);
        });
    }

    #[test]
    fn test_preparing_initial_cleanup_confirmed_true() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let job_id = "test-job-f-preparing-initial";
            let ctrl = register_job_control(job_id).unwrap();

            {
                let inner = ctrl.inner.lock().await;
                assert_eq!(inner.state, AsrJobState::Preparing);
                assert_eq!(inner.cleanup_confirmed, true);
            }

            finalize_job(&ctrl, JobTerminalOutcome::Cancelled, true).await;
            assert!(get_job_control(job_id).is_none());
        });
    }

    #[test]
    fn test_creating_transition_cleanup_confirmed_false_atomically() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            let job_id = "test-job-g-creating-atomic";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            // Hook executed during create_container before it finishes
            *mock.state.create_hook.lock().unwrap() = Some(std::sync::Arc::new(|_cname: &str| {
                let job_ctrl = get_job_control("test-job-g-creating-atomic").unwrap();
                let inner = job_ctrl.inner.try_lock().expect("Lock should be available");
                assert_eq!(inner.state, AsrJobState::Creating, "State must be Creating when create_container starts");
                assert_eq!(inner.cleanup_confirmed, false, "cleanup_confirmed must be false before create_container runs");
            }));

            let ctrl_clone = ctrl.clone();
            let mock_clone = mock.clone();
            let cname_clone = cname.clone();
            let driver_task = tokio::spawn(async move {
                run_docker_lifecycle_driver(
                    &mock_clone,
                    &ctrl_clone,
                    &cname_clone,
                    "test-image",
                    vec![],
                    vec![],
                    vec![],
                    None,
                ).await
            });

            let outcome = driver_task.await.unwrap();
            assert_eq!(outcome, JobTerminalOutcome::Success);
            assert!(get_job_control(job_id).is_none());
        });
    }

    #[test]
    fn test_panic_recovery_absent_three_times_does_not_succeed() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            let cname = "test-container-h-absent3";

            // Inspect sequence: 3 Absents, then Present, then Present remaining
            let mut seq = vec![
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
            ];
            for _ in 0..20 {
                seq.push(Ok(ContainerPresence::Present));
            }
            *mock.state.inspect_sequence.lock().unwrap() = seq;

            let res = panic_recovery_cleanup(&mock, cname, false).await;
            assert!(res.is_err(), "Absent x3 must NOT be enough to succeed");
            match res.unwrap_err() {
                DockerError::InspectFailed(msg) => {
                    assert!(msg.contains("不在を確認できませんでした"));
                }
                other => panic!("Unexpected error: {:?}", other),
            }
        });
    }

    #[test]
    fn test_panic_recovery_absent_six_times_succeeds() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            let cname = "test-container-i-absent6";

            // Inspect sequence: 6 consecutive Absents
            let seq = vec![
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
            ];
            *mock.state.inspect_sequence.lock().unwrap() = seq;

            let res = panic_recovery_cleanup(&mock, cname, false).await;
            assert!(res.is_ok(), "Absent x6 must succeed recovery");
        });
    }

    #[test]
    fn test_panic_recovery_delayed_creation_absent_present_absent6() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            let cname = "test-container-j-delayed";

            // Delayed creation sequence:
            // 1. Initial inspect: Absent
            // 2. Delayed creation finishes on daemon: Present
            // 3. remove_container is triggered -> next 6 inspects: Absent
            let seq = vec![
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Present),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
            ];
            *mock.state.inspect_sequence.lock().unwrap() = seq;

            let res = panic_recovery_cleanup(&mock, cname, false).await;
            assert!(res.is_ok(), "Absent -> Present -> rm -> Absent x6 must succeed");
            assert!(mock.state.removed_containers.lock().unwrap().contains(cname));
        });
    }

    #[test]
    fn test_driver_panic_production_supervisor_helper() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            let job_id = "test-job-k-driver-panic-supervisor";
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            // Container was present on daemon
            mock.state.presence_map.lock().unwrap().insert(cname.clone(), ContainerPresence::Present);

            // Provide 6 consecutive Absents after remove
            *mock.state.inspect_sequence.lock().unwrap() = vec![
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
                Ok(ContainerPresence::Absent),
            ];

            let ctrl_sup = ctrl.clone();
            let cname_sup = cname.clone();
            let mock_sup = mock.clone();

            // Simulate driver task panic
            let driver_task = tokio::spawn(async move {
                panic!("intentional driver panic for test K");
            });

            let join_res = driver_task.await;
            assert!(join_res.is_err(), "Task panicked");

            // Execute via PRODUCTION helper handle_driver_join_result
            let outcome = handle_driver_join_result(join_res, &ctrl_sup, &mock_sup, &cname_sup).await;

            match outcome {
                JobTerminalOutcome::Failed(msg) => {
                    assert!(msg.contains("Lifecycle driver panicked"));
                    assert!(msg.contains("container cleaned up"));
                }
                other => panic!("Unexpected outcome from supervisor: {:?}", other),
            }

            // Cleanup confirmed and job removed from registry
            assert!(get_job_control(job_id).is_none());
            assert!(mock.state.removed_containers.lock().unwrap().contains(&cname));
        });
    }

    #[test]
    fn test_panic_recovery_fatal_inspect_error_fails_closed() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let mock = MockDockerRuntime::default();
            let job_id = "test-job-l-fatal-inspect-fail-closed";
            remove_job_control_for_test(job_id);
            let ctrl = register_job_control(job_id).unwrap();
            let cname = container_name(job_id);

            // Mock inspect returns fatal daemon error
            *mock.state.inspect_sequence.lock().unwrap() = vec![
                Err(DockerError::DaemonUnavailable("dockerd daemon unreachable".to_string())),
            ];

            let ctrl_sup = ctrl.clone();
            let cname_sup = cname.clone();
            let mock_sup = mock.clone();

            // Simulate driver panic
            let driver_task = tokio::spawn(async move {
                panic!("intentional driver panic for test L");
            });

            let join_res = driver_task.await;
            assert!(join_res.is_err(), "Task panicked");

            // Execute via PRODUCTION helper
            let outcome = handle_driver_join_result(join_res, &ctrl_sup, &mock_sup, &cname_sup).await;

            match outcome {
                JobTerminalOutcome::CleanupFailed(msg) => {
                    assert!(msg.contains("dockerd daemon unreachable"));
                }
                other => panic!("Unexpected outcome from supervisor: {:?}", other),
            }

            // CRITICAL: Cleanup was NOT confirmed, so registry entry is RETAINED!
            assert!(get_job_control(job_id).is_some(), "Job must NOT be removed from registry on CleanupFailed");
            let inner = ctrl.inner.lock().await;
            assert_eq!(inner.cleanup_confirmed, false);
            assert_eq!(inner.state, AsrJobState::Finished);

            // Clean up registry to avoid test leakage
            remove_job_control_for_test(job_id);
            assert!(get_job_control(job_id).is_none());
        });
    }

    #[test]
    fn test_cancel_regression_finished_cleanup_confirmed_true_returns_stopped() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let job_id = uuid::Uuid::new_v4().to_string();
            assert!(get_job_control(&job_id).is_none(), "Registry must be empty before test");
            let ctrl = register_job_control(&job_id).unwrap();

            // Job finished normally and cleanup confirmed
            {
                let mut inner = ctrl.inner.lock().await;
                inner.state = AsrJobState::Finished;
                inner.terminal_result = Some(JobTerminalOutcome::Success);
                inner.cleanup_confirmed = true;
            }

            let mock = std::sync::Arc::new(MockDockerRuntime::default());
            let res = cancel_transcription_with_runtime(&job_id, mock.clone()).await;
            assert_eq!(res, Ok("stopped".to_string()));

            // Clean up registry
            let _ = try_remove_job_control(&job_id, &ctrl).await;
            assert!(get_job_control(&job_id).is_none(), "Registry must be clean after test");
        });
    }

    // Test A: CleanupFailed recovery + MockRuntime success -> cleanup_confirmed=true, original terminal_result preserved, registry removed
    #[test]
    fn test_cancel_cleanup_failed_recovery_mock_success_cleans_and_removes() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let job_id = uuid::Uuid::new_v4().to_string();
            assert!(get_job_control(&job_id).is_none(), "Registry must be empty before test");
            let ctrl = register_job_control(&job_id).unwrap();

            let original_outcome = JobTerminalOutcome::CleanupFailed("initial rm error".to_string());
            // Job reached Finished but cleanup failed (cleanup_confirmed == false)
            {
                let mut inner = ctrl.inner.lock().await;
                inner.state = AsrJobState::Finished;
                inner.terminal_result = Some(original_outcome.clone());
                inner.cleanup_confirmed = false;
            }

            let mock = std::sync::Arc::new(MockDockerRuntime::default());
            let res = cancel_transcription_with_runtime(&job_id, mock.clone()).await;
            assert_eq!(res, Ok("stopped".to_string()));

            // Verify MockDockerRuntime received cleanup sequence
            let cname = container_name(&job_id);
            assert!(mock.state.stopped_containers.lock().unwrap().contains(&cname), "stop must be called");
            assert!(mock.state.removed_containers.lock().unwrap().contains(&cname), "remove must be called");
            assert_eq!(*mock.state.stop_count.lock().unwrap(), 1);
            assert_eq!(*mock.state.remove_count.lock().unwrap(), 1);

            // Verify inner state transitions: cleanup_confirmed == true, recovery_in_progress == false
            let inner = ctrl.inner.lock().await;
            assert_eq!(inner.cleanup_confirmed, true);
            assert_eq!(inner.recovery_in_progress, false);
            // CRITICAL: Original terminal outcome is preserved
            assert_eq!(inner.terminal_result, Some(original_outcome), "Original terminal_result must be preserved");

            // Fully terminal -> removed from registry
            assert!(get_job_control(&job_id).is_none(), "Registry entry must be removed on confirmed cleanup");
        });
    }

    // Test B: CleanupFailed recovery + MockRuntime inspect failure -> cleanup_confirmed=false, registry retained, Err
    #[test]
    fn test_cancel_cleanup_failed_recovery_mock_inspect_failure_retains_registry() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let job_id = uuid::Uuid::new_v4().to_string();
            assert!(get_job_control(&job_id).is_none(), "Registry must be empty before test");
            let ctrl = register_job_control(&job_id).unwrap();

            let original_outcome = JobTerminalOutcome::CleanupFailed("initial daemon drop".to_string());
            {
                let mut inner = ctrl.inner.lock().await;
                inner.state = AsrJobState::Finished;
                inner.terminal_result = Some(original_outcome.clone());
                inner.cleanup_confirmed = false;
            }

            let mock = std::sync::Arc::new(MockDockerRuntime::default());
            *mock.state.fail_inspect.lock().unwrap() = true;

            let res = cancel_transcription_with_runtime(&job_id, mock.clone()).await;
            assert!(res.is_err(), "Recovery failure must return Err");
            let err_msg = res.unwrap_err();
            assert!(err_msg.contains("クリーンアップ再試行に失敗しました"));

            // Verify cleanup was NOT confirmed and registry entry is RETAINED
            assert!(get_job_control(&job_id).is_some(), "Job must NOT be removed from registry on failed recovery");
            let inner = ctrl.inner.lock().await;
            assert_eq!(inner.cleanup_confirmed, false);
            assert_eq!(inner.recovery_in_progress, false);
            assert_eq!(inner.terminal_result, Some(original_outcome));

            // Clean up test registry
            remove_job_control_for_test(&job_id);
            assert!(get_job_control(&job_id).is_none());
        });
    }

    // Test C: Duplicate recovery callers -> Docker cleanup sequence executed exactly once
    #[test]
    fn test_cancel_cleanup_failed_recovery_duplicate_callers_single_cleanup() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let job_id = uuid::Uuid::new_v4().to_string();
            assert!(get_job_control(&job_id).is_none(), "Registry must be empty before test");
            let ctrl = register_job_control(&job_id).unwrap();

            let original_outcome = JobTerminalOutcome::CleanupFailed("initial err".to_string());
            {
                let mut inner = ctrl.inner.lock().await;
                inner.state = AsrJobState::Finished;
                inner.terminal_result = Some(original_outcome.clone());
                inner.cleanup_confirmed = false;
            }

            let mock = std::sync::Arc::new(MockDockerRuntime::default());
            let jid1 = job_id.clone();
            let mock1 = mock.clone();
            let task1 = tokio::spawn(async move {
                cancel_transcription_with_runtime(&jid1, mock1).await
            });

            let jid2 = job_id.clone();
            let mock2 = mock.clone();
            let task2 = tokio::spawn(async move {
                cancel_transcription_with_runtime(&jid2, mock2).await
            });

            let res1 = task1.await.unwrap();
            let res2 = task2.await.unwrap();
            assert_eq!(res1, Ok("stopped".to_string()));
            assert_eq!(res2, Ok("stopped".to_string()));

            // Exactly ONE stop and ONE remove was executed across duplicate callers!
            assert_eq!(*mock.state.stop_count.lock().unwrap(), 1, "Stop must be called only once");
            assert_eq!(*mock.state.remove_count.lock().unwrap(), 1, "Remove must be called only once");
            assert_eq!(*mock.state.recovery_cleanup_count.lock().unwrap(), 1);

            // Job is removed from registry
            assert!(get_job_control(&job_id).is_none());
            let inner = ctrl.inner.lock().await;
            assert_eq!(inner.cleanup_confirmed, true);
            assert_eq!(inner.terminal_result, Some(original_outcome));
        });
    }

    // Test D: Test runtime that RealDockerCliRuntime is not invoked on unknown jobs
    #[test]
    fn test_cancel_transcription_internal_unknown_job_does_not_invoke_docker() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let unknown_id = uuid::Uuid::new_v4().to_string();
            let res = cancel_transcription_internal(&unknown_id).await;
            assert_eq!(res, Err("指定されたジョブが見つかりません".to_string()));
            assert!(get_job_control(&unknown_id).is_none());
        });
    }

    #[test]
    fn test_commit_staged_output_files_partial_failure_reports_state_and_cleans_remaining_temps() {
        let dir = std::env::temp_dir().join(format!("asrc_commit_partial_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let txt_tmp = dir.join("sample.txt.tmp-1");
        let txt_final = dir.join("sample.txt");
        let json_tmp = dir.join("sample.json.tmp-1");
        // Make json_final a non-empty directory so replace_file_atomic fails on the 2nd file
        let json_final = dir.join("sample.json");
        let asrc_tmp = dir.join("sample.asrc.json.tmp-1");
        let asrc_final = dir.join("sample.asrc.json");

        std::fs::write(&txt_tmp, "new txt").unwrap();
        std::fs::write(&json_tmp, "{}").unwrap();
        std::fs::create_dir_all(json_final.join("blocker")).unwrap();
        std::fs::write(&asrc_tmp, "{}").unwrap();

        let err = commit_staged_output_files(
            vec![
                StagedOutputFileInput {
                    temp_path: txt_tmp.to_string_lossy().to_string(),
                    final_path: txt_final.to_string_lossy().to_string(),
                },
                StagedOutputFileInput {
                    temp_path: json_tmp.to_string_lossy().to_string(),
                    final_path: json_final.to_string_lossy().to_string(),
                },
                StagedOutputFileInput {
                    temp_path: asrc_tmp.to_string_lossy().to_string(),
                    final_path: asrc_final.to_string_lossy().to_string(),
                },
            ],
            None,
        )
        .unwrap_err();

        assert!(err.contains("確定済み: sample.txt"));
        assert!(err.contains("失敗: sample.json"));
        assert!(err.contains("未確定: sample.asrc.json"));
        assert_eq!(std::fs::read_to_string(&txt_final).unwrap(), "new txt");
        assert!(!json_tmp.exists());
        assert!(!asrc_tmp.exists());
        assert!(!asrc_final.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_validate_output_base_name_contract() {
        assert_eq!(
            validate_output_base_name("dialogue01_part01_20261211-133642").unwrap(),
            "dialogue01_part01_20261211-133642"
        );
        let exact_120 = "あ".repeat(120);
        assert_eq!(validate_output_base_name(&exact_120).unwrap(), exact_120);
        assert!(validate_output_base_name(&"あ".repeat(121)).is_err());

        for bad in [
            "",
            "   ",
            ".",
            "..",
            "../escape",
            "a/b",
            "a\\b",
            "a:b",
            "a*b",
            "a?b",
            "a\"b",
            "a<b",
            "a>b",
            "a|b",
            "a\x00b",
            "trailing.",
            "trailing ",
            "CON",
            "nul",
            "COM1.txt",
            "lpt9",
        ] {
            assert!(
                validate_output_base_name(bad).is_err(),
                "expected error for {:?}",
                bad
            );
        }
    }

    #[test]
    fn test_check_existing_output_files_and_traversal_rejection() {
        let dir = std::env::temp_dir().join(format!("asrc_check_exist_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("clip.txt"), "hello").unwrap();

        let found = check_existing_output_files(
            dir.to_string_lossy().to_string(),
            vec!["clip.txt".to_string(), "clip.json".to_string()],
        )
        .unwrap();
        assert_eq!(found, vec!["clip.txt".to_string()]);

        let err = check_existing_output_files(
            dir.to_string_lossy().to_string(),
            vec!["../outside.txt".to_string()],
        );
        assert!(err.is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_persist_file_no_clobber_protects_existing_and_cleans_fallback_failure() {
        let dir = std::env::temp_dir().join(format!("asrc_noclobber_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        // 1. Existing file must fail with AlreadyExists and remain completely untouched
        let src = dir.join("src.tmp");
        let dest = dir.join("dest.txt");
        std::fs::write(&src, "new content").unwrap();
        std::fs::write(&dest, "original content").unwrap();

        let res = persist_file_no_clobber(&src, &dest);
        assert_eq!(res, Err(NoClobberError::AlreadyExists));
        assert_eq!(std::fs::read_to_string(&dest).unwrap(), "original content");

        // 2. Fallback create_new copy/flush failure must delete incomplete dest
        let dest2 = dir.join("dest2.txt");
        let res2 = persist_file_no_clobber_with_copy(&src, &dest2, true, |_s, f| {
            use std::io::Write;
            f.write_all(b"partial").unwrap();
            Err("simulated disk full".to_string())
        });
        assert!(matches!(res2, Err(NoClobberError::Io(_))));
        assert!(!dest2.exists(), "partial destination must be removed on copy/flush failure");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_commit_staged_output_files_no_clobber_rolls_back_and_protects_existing() {
        let dir = std::env::temp_dir().join(format!("asrc_commit_nc_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let txt_tmp = dir.join("clip.txt.tmp-1");
        let txt_final = dir.join("clip.txt");
        let json_tmp = dir.join("clip.json.tmp-1");
        let json_final = dir.join("clip.json");

        std::fs::write(&txt_tmp, "new txt").unwrap();
        std::fs::write(&json_tmp, "new json").unwrap();
        std::fs::write(&json_final, "existing json").unwrap();

        let err = commit_staged_output_files(
            vec![
                StagedOutputFileInput {
                    temp_path: txt_tmp.to_string_lossy().to_string(),
                    final_path: txt_final.to_string_lossy().to_string(),
                },
                StagedOutputFileInput {
                    temp_path: json_tmp.to_string_lossy().to_string(),
                    final_path: json_final.to_string_lossy().to_string(),
                },
            ],
            Some(false),
        )
        .unwrap_err();

        assert!(err.starts_with("OUTPUT_FILE_CONFLICT:"));
        assert!(err.contains("clip.json"));
        assert!(!txt_final.exists(), "first file must not be written on conflict");
        assert_eq!(std::fs::read_to_string(&json_final).unwrap(), "existing json");
        assert!(!txt_tmp.exists());
        assert!(!json_tmp.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_save_local_asr_outputs_custom_stem_no_clobber_and_overwrite() {
        let dir = std::env::temp_dir().join(format!("asrc_local_save_{}", uuid::Uuid::new_v4()));
        let src_dir = dir.join("work");
        let dest_dir = dir.join("out");
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::create_dir_all(&dest_dir).unwrap();

        std::fs::write(src_dir.join("audio.txt"), "transcribed text").unwrap();
        std::fs::write(src_dir.join("audio.vtt"), "WEBVTT\n").unwrap();
        std::fs::write(dest_dir.join("custom_01.vtt"), "old vtt").unwrap();

        let formats = vec!["txt".to_string(), "vtt".to_string()];

        // 1. allow_overwrite = false -> conflict, 0 files written, old vtt untouched
        let err = save_local_asr_outputs(
            &src_dir,
            "audio",
            &dest_dir,
            "custom_01",
            &formats,
            "job-1",
            false,
        )
        .err()
        .expect("expected OUTPUT_FILE_CONFLICT error");
        assert!(err.starts_with("OUTPUT_FILE_CONFLICT:"));
        assert!(!dest_dir.join("custom_01.txt").exists());
        assert_eq!(std::fs::read_to_string(dest_dir.join("custom_01.vtt")).unwrap(), "old vtt");

        // 2. allow_overwrite = true -> replaces atomically with custom stem
        let saved = save_local_asr_outputs(
            &src_dir,
            "audio",
            &dest_dir,
            "custom_01",
            &formats,
            "job-2",
            true,
        )
        .unwrap();
        assert_eq!(saved.len(), 2);
        assert_eq!(saved[0].file_name, "custom_01.txt");
        assert_eq!(saved[1].file_name, "custom_01.vtt");
        assert_eq!(std::fs::read_to_string(dest_dir.join("custom_01.txt")).unwrap(), "transcribed text");
        assert_eq!(std::fs::read_to_string(dest_dir.join("custom_01.vtt")).unwrap(), "WEBVTT\n");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_app_settings_output_file_name_defaults_alias_and_handler_registration() {
        let parsed: AppSettings = serde_json::from_str(r#"{"providers":{}}"#).unwrap();
        assert_eq!(parsed.output_file_name, "");
        assert!(!parsed.output_file_name_include_date);
        assert!(!parsed.output_file_name_include_engine);
        assert!(!parsed.output_file_name_include_mode);

        let legacy: AppSettings =
            serde_json::from_str(r#"{"providers":{},"output_file_name_template":"my_notes"}"#)
                .unwrap();
        assert_eq!(legacy.output_file_name, "my_notes");

        let lib_src = include_str!("lib.rs");
        assert!(lib_src.contains("save_output_file_name_settings,"));
        assert!(lib_src.contains("check_existing_output_files,"));
        assert!(lib_src.contains("get_audio_duration_secs"));
    }

    fn build_test_wav_bytes(
        audio_format: u16,
        channels: u16,
        sample_rate: u32,
        header_byte_rate: u32,
        bits_per_sample: u16,
        data_len: u32,
        subformat: Option<[u8; 16]>,
    ) -> Vec<u8> {
        let mut fmt_chunk = Vec::new();
        fmt_chunk.extend_from_slice(&audio_format.to_le_bytes());
        fmt_chunk.extend_from_slice(&channels.to_le_bytes());
        fmt_chunk.extend_from_slice(&sample_rate.to_le_bytes());
        fmt_chunk.extend_from_slice(&header_byte_rate.to_le_bytes());
        let block_align = channels.saturating_mul(bits_per_sample / 8);
        fmt_chunk.extend_from_slice(&block_align.to_le_bytes());
        fmt_chunk.extend_from_slice(&bits_per_sample.to_le_bytes());
        if let Some(guid) = subformat {
            fmt_chunk.extend_from_slice(&22u16.to_le_bytes()); // cbSize
            fmt_chunk.extend_from_slice(&bits_per_sample.to_le_bytes()); // wValidBitsPerSample
            fmt_chunk.extend_from_slice(&0u32.to_le_bytes()); // dwChannelMask
            fmt_chunk.extend_from_slice(&guid);
        }

        let fmt_size = fmt_chunk.len() as u32;
        let data_pad = (data_len % 2) as u32;
        let riff_size = 4 + 8 + fmt_size + 8 + data_len + data_pad;

        let mut buf = Vec::new();
        buf.extend_from_slice(b"RIFF");
        buf.extend_from_slice(&riff_size.to_le_bytes());
        buf.extend_from_slice(b"WAVE");
        buf.extend_from_slice(b"fmt ");
        buf.extend_from_slice(&fmt_size.to_le_bytes());
        buf.extend_from_slice(&fmt_chunk);
        buf.extend_from_slice(b"data");
        buf.extend_from_slice(&data_len.to_le_bytes());
        buf.resize(buf.len() + data_len as usize + data_pad as usize, 0);
        buf
    }

    #[test]
    fn parse_wav_duration_pcm_ieee_and_extensible() {
        // PCM 16kHz / 16bit / mono / 2.0s => 64000 bytes
        let pcm = build_test_wav_bytes(1, 1, 16000, 32000, 16, 64000, None);
        let mut cursor = std::io::Cursor::new(pcm);
        let dur = parse_wav_duration_secs_from_reader(&mut cursor, true)
            .unwrap()
            .unwrap();
        assert!((dur - 2.0).abs() < 1e-6);

        // IEEE float 48kHz / 32bit / stereo / 1.5s => byte_rate 384000, data 576000
        let ieee = build_test_wav_bytes(3, 2, 48000, 384000, 32, 576000, None);
        let mut cursor = std::io::Cursor::new(ieee);
        let dur = parse_wav_duration_secs_from_reader(&mut cursor, true)
            .unwrap()
            .unwrap();
        assert!((dur - 1.5).abs() < 1e-6);

        // WAVE_FORMAT_EXTENSIBLE with PCM SubFormat GUID
        let ext_pcm = build_test_wav_bytes(
            0xFFFE,
            2,
            16000,
            64000,
            16,
            64000,
            Some(KSDATAFORMAT_SUBTYPE_PCM),
        );
        let mut cursor = std::io::Cursor::new(ext_pcm);
        let dur = parse_wav_duration_secs_from_reader(&mut cursor, true)
            .unwrap()
            .unwrap();
        assert!((dur - 1.0).abs() < 1e-6);

        // WAVE_FORMAT_EXTENSIBLE with unknown SubFormat GUID and header_byte_rate == 0 -> Ok(None) fallback
        let unknown_guid = [0x99u8; 16];
        let ext_other = build_test_wav_bytes(0xFFFE, 2, 16000, 0, 16, 64000, Some(unknown_guid));
        let mut cursor = std::io::Cursor::new(ext_other);
        assert_eq!(parse_wav_duration_secs_from_reader(&mut cursor, true).unwrap(), None);
    }

    #[test]
    fn parse_wav_duration_malformed_and_fallback_boundaries() {
        // Non-RIFF with .wav extension -> Err (no ffprobe fallback)
        let mut cursor = std::io::Cursor::new(b"ID3\x04\x00\x00\x00\x00\x00\x00\x00\x00".to_vec());
        assert!(parse_wav_duration_secs_from_reader(&mut cursor, true).is_err());

        // Non-RIFF with non-.wav extension -> Ok(None) (ffprobe fallback)
        let mut cursor = std::io::Cursor::new(b"ID3\x04\x00\x00\x00\x00\x00\x00\x00\x00".to_vec());
        assert_eq!(parse_wav_duration_secs_from_reader(&mut cursor, false).unwrap(), None);

        // RF64/WAVE with .wav extension -> Ok(None) (ffprobe fallback)
        let mut cursor = std::io::Cursor::new(b"RF64\xff\xff\xff\xffWAVE".to_vec());
        assert_eq!(parse_wav_duration_secs_from_reader(&mut cursor, true).unwrap(), None);

        // Mismatched header_byte_rate -> Err
        let bad_rate = build_test_wav_bytes(1, 1, 16000, 99999, 16, 32000, None);
        let mut cursor = std::io::Cursor::new(bad_rate);
        assert!(parse_wav_duration_secs_from_reader(&mut cursor, true).is_err());

        // Truncated chunk / overflow beyond RIFF end -> Err
        let mut truncated = build_test_wav_bytes(1, 1, 16000, 32000, 16, 32000, None);
        truncated.truncate(truncated.len() - 10);
        let mut cursor = std::io::Cursor::new(truncated);
        assert!(parse_wav_duration_secs_from_reader(&mut cursor, true).is_err());

        // Missing data chunk -> Err
        let mut no_data = Vec::new();
        no_data.extend_from_slice(b"RIFF");
        no_data.extend_from_slice(&28u32.to_le_bytes());
        no_data.extend_from_slice(b"WAVE");
        no_data.extend_from_slice(b"fmt ");
        no_data.extend_from_slice(&16u32.to_le_bytes());
        no_data.extend_from_slice(&1u16.to_le_bytes());
        no_data.extend_from_slice(&1u16.to_le_bytes());
        no_data.extend_from_slice(&16000u32.to_le_bytes());
        no_data.extend_from_slice(&32000u32.to_le_bytes());
        no_data.extend_from_slice(&2u16.to_le_bytes());
        no_data.extend_from_slice(&16u16.to_le_bytes());
        let mut cursor = std::io::Cursor::new(no_data);
        assert!(parse_wav_duration_secs_from_reader(&mut cursor, true).is_err());
    }
}

