use crate::{
    classify_http_error, is_anthropic_provider, load_settings, openai_token_limit_field,
    resolve_provider_config, CallOllamaChatInput, FetchErrorKind, FetchModelsError, TokenLimitField,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};

const MAX_STDOUT_BYTES: usize = 8 * 1024 * 1024;
const MAX_STDERR_BYTES: usize = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_SECS: u64 = 120;
const MIN_TIMEOUT_SECS: u64 = 10;
const MAX_TIMEOUT_SECS: u64 = 600;
const CLI_TEMP_PREFIX: &str = "asrc-cli-corr-";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CorrectionChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallCorrectionLlmInput {
    pub provider_id: String,
    pub model: String,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    #[serde(default)]
    pub thinking_mode: Option<String>,
    pub messages: Vec<CorrectionChatMessage>,
    #[serde(default)]
    pub json_schema: Option<serde_json::Value>,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CallCorrectionLlmResponse {
    pub content: String,
}

pub struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    pub fn new_in(base: &Path) -> Result<Self, FetchModelsError> {
        let dir = base.join(format!("{}{}", CLI_TEMP_PREFIX, uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("隔離一時ディレクトリの作成に失敗しました: {}", e),
        })?;
        Ok(Self { path: dir })
    }

    pub fn new() -> Result<Self, FetchModelsError> {
        Self::new_in(&std::env::temp_dir())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

pub fn clamp_timeout_secs(timeout_secs: Option<u64>) -> u64 {
    timeout_secs
        .unwrap_or(DEFAULT_TIMEOUT_SECS)
        .clamp(MIN_TIMEOUT_SECS, MAX_TIMEOUT_SECS)
}

pub fn validate_cli_model(model: &str) -> Result<String, FetchModelsError> {
    let trimmed = model.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | ':'))
    {
        return Err(FetchModelsError {
            kind: FetchErrorKind::Unsupported,
            message: format!("不正なCLIモデル名です: {}", trimmed),
        });
    }
    Ok(trimmed.to_string())
}

pub fn validate_reasoning_effort(effort: &str) -> Result<String, FetchModelsError> {
    let trimmed = effort.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err(FetchModelsError {
            kind: FetchErrorKind::Unsupported,
            message: format!("不正な推論強度指定です: {}", trimmed),
        });
    }
    Ok(trimmed.to_string())
}

pub fn redact_secret(text: &str, secret: &str) -> String {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return text.to_string();
    }
    text.replace(trimmed, "[REDACTED]")
}

pub fn extract_json_content(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    // 1. ```json ... ``` or ``` ... ``` fence extraction
    if let Some(fence_start) = trimmed.find("```") {
        let after_ticks = &trimmed[fence_start + 3..];
        let after_lang = if let Some(nl) = after_ticks.find('\n') {
            &after_ticks[nl + 1..]
        } else {
            after_ticks
        };
        if let Some(fence_end) = after_lang.rfind("```") {
            let inner = after_lang[..fence_end].trim();
            if !inner.is_empty() {
                return extract_outermost_json_object(inner);
            }
        }
    }

    // 2. Plain JSON or prose surrounding { ... }
    extract_outermost_json_object(trimmed)
}

fn extract_outermost_json_object(text: &str) -> String {
    if let (Some(start), Some(end)) = (text.find('{'), text.rfind('}')) {
        if end >= start {
            return text[start..=end].trim().to_string();
        }
    }
    text.trim().to_string()
}

pub fn combine_messages_for_cli(messages: &[CorrectionChatMessage]) -> String {
    let mut parts = Vec::new();
    for msg in messages {
        let role = msg.role.trim();
        let content = msg.content.trim();
        if content.is_empty() {
            continue;
        }
        if role.eq_ignore_ascii_case("system") {
            parts.push(format!("[System Instructions]\n{}", content));
        } else if role.eq_ignore_ascii_case("user") {
            parts.push(format!("[User Request]\n{}", content));
        } else {
            parts.push(format!("[{}]\n{}", role, content));
        }
    }
    parts.join("\n\n")
}

const MAX_ANTIGRAVITY_PROMPT_CHARS: usize = 28_000;

pub fn resolve_antigravity_cli_model(
    model: &str,
    reasoning_effort: Option<&str>,
) -> Result<String, FetchModelsError> {
    let valid_model = validate_cli_model(model)?;
    let effort = match reasoning_effort.filter(|s| !s.trim().is_empty()) {
        Some(raw) => validate_reasoning_effort(raw)?,
        None => "medium".to_string(),
    };

    match valid_model.as_str() {
        "neon" => Ok(format!("gemini-4-neon-{}", effort)),
        "carbon" => Ok(format!("gemini-4-carbon-{}", effort)),
        "hydrogen" => Ok(format!("gemini-4-hydrogen-{}", effort)),
        _ => Ok(valid_model),
    }
}

pub fn build_antigravity_cli_args(
    model: &str,
    reasoning_effort: Option<&str>,
    schema_path: Option<&Path>,
    timeout_secs: u64,
    prompt: &str,
) -> Result<Vec<String>, FetchModelsError> {
    if prompt.chars().count() > MAX_ANTIGRAVITY_PROMPT_CHARS {
        return Err(FetchModelsError {
            kind: FetchErrorKind::Unsupported,
            message: format!(
                "Antigravity CLI プロンプト長が上限 ({}文字) を超えています",
                MAX_ANTIGRAVITY_PROMPT_CHARS
            ),
        });
    }

    let resolved_model = resolve_antigravity_cli_model(model, reasoning_effort)?;
    let mut args = vec![
        "--disable-slash-commands".to_string(),
        "--sandbox".to_string(),
        "--output-format".to_string(),
        "json".to_string(),
        "--model".to_string(),
        resolved_model,
        "--print-timeout".to_string(),
        format!("{}s", timeout_secs),
    ];

    if let Some(path) = schema_path {
        args.push("--json-schema".to_string());
        args.push(path.to_string_lossy().to_string());
    }

    args.push("--print".to_string());
    args.push(prompt.to_string());
    Ok(args)
}

pub fn extract_antigravity_json_response(stdout: &str) -> Result<String, FetchModelsError> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "Antigravity CLI から空の応答が返されました".to_string(),
        });
    }

    if let Ok(envelope) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if envelope
            .get("status")
            .and_then(|s| s.as_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("ERROR"))
        {
            let err_msg = envelope
                .get("error")
                .and_then(|e| e.as_str())
                .unwrap_or("Antigravity CLI がエラーを返しました");
            return Err(FetchModelsError {
                kind: FetchErrorKind::ConnectionError,
                message: err_msg.to_string(),
            });
        }

        if let Some(structured) = envelope.get("structured_output") {
            if structured.is_object() {
                return serde_json::to_string(structured).map_err(|e| FetchModelsError {
                    kind: FetchErrorKind::ConnectionError,
                    message: format!("Antigravity CLI 構造化出力の変換に失敗しました: {}", e),
                });
            }
        }

        if let Some(resp) = envelope.get("response").and_then(|r| r.as_str()) {
            let extracted = extract_json_content(resp);
            if !extracted.is_empty() {
                return Ok(extracted);
            }
        }
    }

    let fallback = extract_json_content(trimmed);
    if fallback.is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "Antigravity CLI から有効なJSON応答を取得できませんでした".to_string(),
        });
    }
    Ok(fallback)
}

pub fn normalize_strict_json_schema(schema: &serde_json::Value) -> serde_json::Value {
    match schema {
        serde_json::Value::Object(map) => {
            let mut out = serde_json::Map::new();
            let orig_required: std::collections::HashSet<String> = map
                .get("required")
                .and_then(|r| r.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();

            for (k, v) in map {
                if k == "properties" {
                    if let Some(props) = v.as_object() {
                        let mut new_props = serde_json::Map::new();
                        for (prop_name, prop_schema) in props {
                            let mut norm_prop = normalize_strict_json_schema(prop_schema);
                            if !orig_required.contains(prop_name) {
                                if let Some(prop_obj) = norm_prop.as_object_mut() {
                                    if let Some(t) = prop_obj.get("type").cloned() {
                                        if let Some(t_str) = t.as_str() {
                                            prop_obj.insert(
                                                "type".to_string(),
                                                serde_json::json!([t_str, "null"]),
                                            );
                                        }
                                    }
                                }
                            }
                            new_props.insert(prop_name.clone(), norm_prop);
                        }
                        out.insert(k.clone(), serde_json::Value::Object(new_props));
                        continue;
                    }
                }
                out.insert(k.clone(), normalize_strict_json_schema(v));
            }

            if let Some(serde_json::Value::Object(props)) = out.get("properties") {
                if out
                    .get("additionalProperties")
                    .and_then(|v| v.as_bool())
                    == Some(false)
                {
                    let all_keys: Vec<serde_json::Value> = props
                        .keys()
                        .map(|k| serde_json::Value::String(k.clone()))
                        .collect();
                    out.insert("required".to_string(), serde_json::Value::Array(all_keys));
                }
            }

            serde_json::Value::Object(out)
        }
        serde_json::Value::Array(arr) => {
            serde_json::Value::Array(arr.iter().map(normalize_strict_json_schema).collect())
        }
        other => other.clone(),
    }
}

pub fn strip_null_json_fields(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::Object(map) => {
            map.retain(|_, v| !v.is_null());
            for v in map.values_mut() {
                strip_null_json_fields(v);
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                strip_null_json_fields(item);
            }
        }
        _ => {}
    }
}

pub fn build_codex_cli_args(
    model: &str,
    reasoning_effort: Option<&str>,
    schema_path: Option<&Path>,
    out_path: &Path,
) -> Result<Vec<String>, FetchModelsError> {
    let valid_model = validate_cli_model(model)?;
    let mut args = vec![
        "exec".to_string(),
        "--skip-git-repo-check".to_string(),
        "-s".to_string(),
        "read-only".to_string(),
        "-m".to_string(),
        valid_model,
    ];

    if let Some(effort) = reasoning_effort.filter(|s| !s.trim().is_empty()) {
        let valid_effort = validate_reasoning_effort(effort)?;
        args.push("-c".to_string());
        args.push(format!("model_reasoning_effort={}", valid_effort));
    }

    if let Some(path) = schema_path {
        args.push("--output-schema".to_string());
        args.push(path.to_string_lossy().to_string());
    }

    args.push("--output-last-message".to_string());
    args.push(out_path.to_string_lossy().to_string());
    args.push("-".to_string());

    Ok(args)
}

#[derive(Debug, Clone)]
pub struct IsolatedCliOutput {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

async fn read_capped_stream<R: AsyncRead + Unpin>(
    mut reader: R,
    max_bytes: usize,
) -> std::io::Result<(Vec<u8>, bool)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut truncated = false;

    loop {
        let n = reader.read(&mut chunk).await?;
        if n == 0 {
            break;
        }
        if buf.len() < max_bytes {
            let remaining = max_bytes - buf.len();
            let take = n.min(remaining);
            buf.extend_from_slice(&chunk[..take]);
            if take < n {
                truncated = true;
            }
        } else {
            truncated = true;
        }
    }

    Ok((buf, truncated))
}

#[cfg(windows)]
fn is_windows_batch_file(exe: &Path) -> bool {
    exe.extension()
        .and_then(|e| e.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"))
        .unwrap_or(false)
}

#[cfg(windows)]
fn encode_cmd_arg(arg: &str) -> Result<String, FetchModelsError> {
    if arg.contains('"') || arg.contains('%') || arg.contains('!') || arg.contains('\r') || arg.contains('\n') {
        return Err(FetchModelsError {
            kind: FetchErrorKind::Unsupported,
            message: "CLI引数に安全でない文字が含まれています".to_string(),
        });
    }
    if arg.is_empty()
        || arg
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '&' | '|' | '<' | '>' | '^' | '(' | ')'))
    {
        Ok(format!("\"{}\"", arg))
    } else {
        Ok(arg.to_string())
    }
}

fn build_tokio_command(
    exe: &Path,
    args: &[String],
    temp_dir: &Path,
) -> Result<tokio::process::Command, FetchModelsError> {
    #[cfg(windows)]
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    #[cfg(windows)]
    if is_windows_batch_file(exe) {
        let sysroot = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        let cmd_exe = PathBuf::from(sysroot).join("System32").join("cmd.exe");
        let exe_str = exe.to_string_lossy();
        let mut command_line_parts = vec![encode_cmd_arg(&exe_str)?];
        for arg in args {
            command_line_parts.push(encode_cmd_arg(arg)?);
        }
        let inner_cmd = format!("\"{}\"", command_line_parts.join(" "));
        let mut cmd = tokio::process::Command::new(cmd_exe);
        cmd.arg("/D").arg("/S").arg("/C");
        #[allow(unused_imports)]
        use std::os::windows::process::CommandExt;
        cmd.raw_arg(&inner_cmd);
        cmd.current_dir(temp_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW);
        return Ok(cmd);
    }

    let mut cmd = tokio::process::Command::new(exe);
    cmd.args(args)
        .current_dir(temp_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    Ok(cmd)
}

pub async fn run_isolated_cli_command(
    exe: &Path,
    args: &[String],
    stdin_text: &str,
    temp_dir: &Path,
    timeout_secs: u64,
) -> Result<IsolatedCliOutput, FetchModelsError> {
    let mut cmd = build_tokio_command(exe, args, temp_dir)?;
    let mut child = cmd.spawn().map_err(|e| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: format!("CLIプロセスの起動に失敗しました: {}", e),
    })?;

    let mut child_stdin = child.stdin.take();
    let child_stdout = child.stdout.take().ok_or_else(|| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: "CLI標準出力の取得に失敗しました".to_string(),
    })?;
    let child_stderr = child.stderr.take().ok_or_else(|| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: "CLI標準エラーの取得に失敗しました".to_string(),
    })?;

    let stdin_bytes = stdin_text.as_bytes().to_vec();
    let total_timeout = Duration::from_secs(timeout_secs.saturating_add(10));

    let io_and_wait = async {
        let write_stdin_fut = async {
            if let Some(mut stdin) = child_stdin.take() {
                stdin.write_all(&stdin_bytes).await?;
                stdin.flush().await?;
                drop(stdin);
            }
            Ok::<(), std::io::Error>(())
        };

        let read_stdout_fut = read_capped_stream(child_stdout, MAX_STDOUT_BYTES);
        let read_stderr_fut = read_capped_stream(child_stderr, MAX_STDERR_BYTES);

        let (stdin_res, stdout_res, stderr_res) =
            tokio::join!(write_stdin_fut, read_stdout_fut, read_stderr_fut);

        // Wait for process exit even if stdin write had BrokenPipe (process exited early)
        let status = child.wait().await.map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("CLIプロセスの待機に失敗しました: {}", e),
        })?;

        if let Err(e) = stdin_res {
            if e.kind() != std::io::ErrorKind::BrokenPipe {
                return Err(FetchModelsError {
                    kind: FetchErrorKind::ConnectionError,
                    message: format!("CLI標準入力への書き込みに失敗しました: {}", e),
                });
            }
        }

        let (stdout_bytes, stdout_truncated) = stdout_res.map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("CLI標準出力の読み取りに失敗しました: {}", e),
        })?;
        let (stderr_bytes, _stderr_truncated) = stderr_res.map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("CLI標準エラーの読み取りに失敗しました: {}", e),
        })?;

        let mut stdout = String::from_utf8_lossy(&stdout_bytes).to_string();
        if stdout_truncated {
            stdout.push_str("\n...[truncated]");
        }
        let stderr = String::from_utf8_lossy(&stderr_bytes).to_string();

        Ok(IsolatedCliOutput {
            exit_code: status.code(),
            stdout,
            stderr,
        })
    };

    match tokio::time::timeout(total_timeout, io_and_wait).await {
        Ok(res) => res,
        Err(_) => {
            #[cfg(windows)]
            if let Some(pid) = child.id() {
                let _ = tokio::process::Command::new("taskkill")
                    .args(["/F", "/T", "/PID", &pid.to_string()])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .await;
            }
            let _ = child.kill().await;
            let _ = child.wait().await;
            Err(FetchModelsError {
                kind: FetchErrorKind::ConnectionError,
                message: format!("CLI補正処理がタイムアウトしました ({}秒)", timeout_secs),
            })
        }
    }
}

fn write_optional_schema_file(
    temp_dir: &Path,
    json_schema: Option<&serde_json::Value>,
) -> Result<Option<PathBuf>, FetchModelsError> {
    let Some(schema) = json_schema else {
        return Ok(None);
    };
    let schema_path = temp_dir.join("schema.json");
    let schema_bytes = serde_json::to_vec_pretty(schema).map_err(|e| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: format!("JSON Schema のシリアライズに失敗しました: {}", e),
    })?;
    std::fs::write(&schema_path, schema_bytes).map_err(|e| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: format!("JSON Schema ファイルの書き込みに失敗しました: {}", e),
    })?;
    Ok(Some(schema_path))
}

async fn execute_antigravity_cli(
    input: &CallCorrectionLlmInput,
    timeout_secs: u64,
) -> Result<CallCorrectionLlmResponse, FetchModelsError> {
    let default_exe = crate::cli_tools::default_antigravity_cli_exe_path();
    let exe_path =
        crate::cli_tools::validate_antigravity_cli_exe_path(default_exe.as_deref())
            .map_err(|e| FetchModelsError {
                kind: FetchErrorKind::NotConfigured,
                message: format!("Antigravity CLI (agy.exe) が利用できません: {}", e),
            })?;

    let temp_guard = TempDirGuard::new()?;
    let normalized_schema = input.json_schema.as_ref().map(normalize_strict_json_schema);
    let schema_path = write_optional_schema_file(temp_guard.path(), normalized_schema.as_ref())?;
    let prompt = combine_messages_for_cli(&input.messages);
    let args = build_antigravity_cli_args(
        &input.model,
        input.reasoning_effort.as_deref(),
        schema_path.as_deref(),
        timeout_secs,
        &prompt,
    )?;

    let output =
        run_isolated_cli_command(&exe_path, &args, "", temp_guard.path(), timeout_secs).await?;

    if output.exit_code != Some(0) {
        let detail = if !output.stderr.trim().is_empty() {
            output.stderr.trim()
        } else {
            output.stdout.trim()
        };
        return Err(FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!(
                "Antigravity CLI がエラー終了しました (exit={:?}): {}",
                output.exit_code, detail
            ),
        });
    }

    let content = extract_antigravity_json_response(&output.stdout)?;
    Ok(CallCorrectionLlmResponse { content })
}

async fn execute_codex_cli(
    input: &CallCorrectionLlmInput,
    timeout_secs: u64,
) -> Result<CallCorrectionLlmResponse, FetchModelsError> {
    let exe_path =
        crate::cli_tools::resolve_cli_path("codex").ok_or_else(|| FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "Codex CLI (codex) が見つかりません".to_string(),
        })?;

    let temp_guard = TempDirGuard::new()?;
    let normalized_schema = input.json_schema.as_ref().map(normalize_strict_json_schema);
    let schema_path = write_optional_schema_file(temp_guard.path(), normalized_schema.as_ref())?;
    let out_path = temp_guard.path().join("out.txt");
    let args = build_codex_cli_args(
        &input.model,
        input.reasoning_effort.as_deref(),
        schema_path.as_deref(),
        &out_path,
    )?;
    let prompt = combine_messages_for_cli(&input.messages);

    let output =
        run_isolated_cli_command(&exe_path, &args, &prompt, temp_guard.path(), timeout_secs)
            .await?;

    if output.exit_code != Some(0) {
        let detail = if !output.stderr.trim().is_empty() {
            output.stderr.trim()
        } else {
            output.stdout.trim()
        };
        return Err(FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!(
                "Codex CLI がエラー終了しました (exit={:?}): {}",
                output.exit_code, detail
            ),
        });
    }

    let file_text = std::fs::read_to_string(&out_path).ok().unwrap_or_default();
    let raw = if !file_text.trim().is_empty() {
        file_text
    } else {
        output.stdout
    };

    let mut content = extract_json_content(&raw);
    if content.is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "Codex CLI から空の応答が返されました".to_string(),
        });
    }

    if let Ok(mut parsed) = serde_json::from_str::<serde_json::Value>(&content) {
        strip_null_json_fields(&mut parsed);
        if let Ok(serialized) = serde_json::to_string(&parsed) {
            content = serialized;
        }
    }

    Ok(CallCorrectionLlmResponse { content })
}

pub async fn execute_anthropic_api(
    base_url: &str,
    api_key: &str,
    model: &str,
    messages: &[CorrectionChatMessage],
    timeout_secs: u64,
) -> Result<CallCorrectionLlmResponse, FetchModelsError> {
    let url = format!("{}/v1/messages", base_url.trim_end_matches('/'));
    let system_parts: Vec<&str> = messages
        .iter()
        .filter(|m| m.role.eq_ignore_ascii_case("system") && !m.content.trim().is_empty())
        .map(|m| m.content.as_str())
        .collect();
    let non_system_messages: Vec<serde_json::Value> = messages
        .iter()
        .filter(|m| !m.role.eq_ignore_ascii_case("system"))
        .map(|m| {
            serde_json::json!({
                "role": if m.role.eq_ignore_ascii_case("assistant") { "assistant" } else { "user" },
                "content": m.content,
            })
        })
        .collect();

    let mut body = serde_json::json!({
        "model": model,
        "max_tokens": 4096,
        "messages": non_system_messages,
    });
    if !system_parts.is_empty() {
        body["system"] = serde_json::json!(system_parts.join("\n\n"));
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: redact_secret(&format!("HTTPクライアントの作成に失敗しました: {}", e), api_key),
        })?;

    let resp = client
        .post(&url)
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: redact_secret(&format!("Anthropic APIリクエスト送信に失敗しました: {}", e), api_key),
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        let mut err = classify_http_error(status, &body_text);
        err.message = redact_secret(&err.message, api_key);
        return Err(err);
    }

    let json: serde_json::Value = resp.json().await.map_err(|e| FetchModelsError {
        kind: FetchErrorKind::ConnectionError,
        message: redact_secret(&format!("Anthropic APIレスポンス解析に失敗しました: {}", e), api_key),
    })?;

    let blocks = json
        .get("content")
        .and_then(|c| c.as_array())
        .ok_or_else(|| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "Anthropic APIレスポンスに content 配列がありません".to_string(),
        })?;

    let mut text_parts = Vec::new();
    for block in blocks {
        if let Some(t) = block.get("text").and_then(|v| v.as_str()) {
            text_parts.push(t);
        }
    }
    let joined = text_parts.join("");
    let content = extract_json_content(&joined);
    if content.is_empty() {
        return Err(FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "Anthropic APIレスポンスの content[].text が空です".to_string(),
        });
    }

    Ok(CallCorrectionLlmResponse { content })
}

fn should_retry_without_response_format(status: reqwest::StatusCode, body_text: &str) -> bool {
    if status != reqwest::StatusCode::BAD_REQUEST {
        return false;
    }
    let lower = body_text.to_lowercase();
    lower.contains("response_format") || lower.contains("json_object")
}

pub fn resolve_openai_compatible_max_tokens(thinking_mode: Option<&str>) -> u32 {
    if thinking_mode.map(|s| s.trim()) == Some("thinking") {
        16384
    } else {
        8192
    }
}

pub async fn execute_openai_compatible_api(
    raw_provider_id: &str,
    base_url: &str,
    api_key: &str,
    model: &str,
    reasoning_effort: Option<&str>,
    thinking_mode: Option<&str>,
    messages: &[CorrectionChatMessage],
    timeout_secs: u64,
) -> Result<CallCorrectionLlmResponse, FetchModelsError> {
    let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: redact_secret(&format!("HTTPクライアントの作成に失敗しました: {}", e), api_key),
        })?;

    let build_body = |include_response_format: bool| {
        let mut body = serde_json::json!({
            "model": model,
            "messages": messages,
            "temperature": 0.1,
        });
        if include_response_format {
            body["response_format"] = serde_json::json!({ "type": "json_object" });
        }
        let max_tokens = resolve_openai_compatible_max_tokens(thinking_mode);
        match openai_token_limit_field(raw_provider_id, model) {
            TokenLimitField::MaxCompletionTokens => {
                body["max_completion_tokens"] = serde_json::json!(max_tokens);
            }
            TokenLimitField::MaxTokens => {
                body["max_tokens"] = serde_json::json!(max_tokens);
            }
        }
        if let Some(effort) = reasoning_effort.filter(|s| !s.trim().is_empty()) {
            if matches!(
                raw_provider_id,
                "openai" | "openai_audio" | "openrouter" | "azure_openai"
            ) {
                body["reasoning_effort"] = serde_json::json!(effort.trim());
            }
        }
        body
    };

    let mut include_response_format = true;
    let mut retried_without_response_format = false;

    let json: serde_json::Value = loop {
        let body = build_body(include_response_format);
        let resp = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|e| FetchModelsError {
                kind: FetchErrorKind::ConnectionError,
                message: redact_secret(&format!("APIリクエスト送信に失敗しました: {}", e), api_key),
            })?;

        if resp.status().is_success() {
            break resp.json().await.map_err(|e| FetchModelsError {
                kind: FetchErrorKind::ConnectionError,
                message: redact_secret(&format!("APIレスポンス解析に失敗しました: {}", e), api_key),
            })?;
        }

        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();

        if !retried_without_response_format && should_retry_without_response_format(status, &body_text) {
            retried_without_response_format = true;
            include_response_format = false;
            continue;
        }

        let mut err = classify_http_error(status, &body_text);
        err.message = redact_secret(&err.message, api_key);
        return Err(err);
    };

    let first_choice = json
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first());
    let finish_reason = first_choice
        .and_then(|choice| choice.get("finish_reason"))
        .and_then(|v| v.as_str());
    let has_reasoning_content = first_choice
        .and_then(|choice| choice.get("message"))
        .and_then(|msg| msg.get("reasoning_content"))
        .and_then(|v| v.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);

    let raw_content = first_choice
        .and_then(|choice| choice.get("message"))
        .and_then(|msg| msg.get("content"))
        .and_then(|c| c.as_str())
        .ok_or_else(|| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "APIレスポンスの choices[0].message.content が文字列ではありません".to_string(),
        })?;

    let content = extract_json_content(raw_content);
    if content.is_empty() {
        let diag = match (finish_reason, has_reasoning_content) {
            (Some("length"), true) => {
                " (finish_reason: length, reasoning_content あり — 思考出力でトークン上限に達した可能性があります)"
                    .to_string()
            }
            (Some(fr), true) => format!(" (finish_reason: {}, reasoning_content あり)", fr),
            (Some(fr), false) => format!(" (finish_reason: {})", fr),
            (None, true) => " (reasoning_content あり)".to_string(),
            (None, false) => String::new(),
        };
        return Err(FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: format!("APIレスポンスの choices[0].message.content が空です{}", diag),
        });
    }

    Ok(CallCorrectionLlmResponse { content })
}

async fn execute_ollama(
    input: &CallCorrectionLlmInput,
    timeout_secs: u64,
) -> Result<CallCorrectionLlmResponse, FetchModelsError> {
    let base_url = input
        .base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("http://localhost:11434")
        .to_string();

    let messages: Vec<serde_json::Value> = input
        .messages
        .iter()
        .filter_map(|m| serde_json::to_value(m).ok())
        .collect();

    let think = input
        .thinking_mode
        .as_deref()
        .map(|mode| mode == "thinking");

    let json = crate::call_ollama_chat_inner(CallOllamaChatInput {
        base_url,
        model: input.model.clone(),
        messages,
        format: input.json_schema.clone(),
        options: Some(serde_json::json!({
            "temperature": 0,
            "num_predict": 1024,
        })),
        think,
        timeout_secs: Some(timeout_secs),
    })
    .await?;

    let content_raw = json
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .ok_or_else(|| FetchModelsError {
            kind: FetchErrorKind::ConnectionError,
            message: "Ollamaレスポンスの message.content が文字列ではありません。".to_string(),
        })?;

    Ok(CallCorrectionLlmResponse {
        content: content_raw.to_string(),
    })
}

pub async fn call_correction_llm_impl(
    app: Option<&tauri::AppHandle>,
    input: CallCorrectionLlmInput,
) -> Result<CallCorrectionLlmResponse, FetchModelsError> {
    let provider_id = input.provider_id.trim();
    let timeout_secs = clamp_timeout_secs(input.timeout_secs);

    if provider_id == "ollama" {
        return execute_ollama(&input, timeout_secs).await;
    }

    if provider_id == "cli:antigravity" {
        return execute_antigravity_cli(&input, timeout_secs).await;
    }

    if provider_id == "cli:codex" {
        return execute_codex_cli(&input, timeout_secs).await;
    }

    if provider_id == "cli:dsh" {
        return Err(FetchModelsError {
            kind: FetchErrorKind::Unsupported,
            message: "DeepSeek CLI (cli:dsh) は Windows 読み取り専用サンドボックス契約が未確定のため現在サポートされていません".to_string(),
        });
    }

    if let Some(raw_id) = provider_id.strip_prefix("api:") {
        let raw_id = raw_id.trim();
        if raw_id.is_empty() {
            return Err(FetchModelsError {
                kind: FetchErrorKind::Unsupported,
                message: format!("未対応の補正Providerです: {}", provider_id),
            });
        }
        let app_handle = app.ok_or_else(|| FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: "アプリケーション設定を読み込めません".to_string(),
        })?;
        let settings = load_settings(app_handle);
        let saved = settings.providers.get(raw_id);
        let resolved = resolve_provider_config(raw_id, saved)?;
        let api_key = std::env::var(&resolved.env_name).map_err(|_| FetchModelsError {
            kind: FetchErrorKind::NotConfigured,
            message: format!("{} が設定されていません", resolved.env_name),
        })?;

        // セキュリティ上の境界: APIキーをIPC引数由来の任意URLへ送信しないよう、保存済み設定由来の resolved.base_url のみを使用する
        return if is_anthropic_provider(raw_id) {
            execute_anthropic_api(
                &resolved.base_url,
                &api_key,
                &input.model,
                &input.messages,
                timeout_secs,
            )
            .await
        } else {
            execute_openai_compatible_api(
                raw_id,
                &resolved.base_url,
                &api_key,
                &input.model,
                input.reasoning_effort.as_deref(),
                input.thinking_mode.as_deref(),
                &input.messages,
                timeout_secs,
            )
            .await
        };
    }

    Err(FetchModelsError {
        kind: FetchErrorKind::Unsupported,
        message: format!("未対応の補正Providerです: {}", provider_id),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn test_resolve_antigravity_cli_model_and_args() {
        assert_eq!(
            resolve_antigravity_cli_model("hydrogen", Some("medium")).unwrap(),
            "gemini-4-hydrogen-medium"
        );
        assert_eq!(
            resolve_antigravity_cli_model("neon", Some("high")).unwrap(),
            "gemini-4-neon-high"
        );
        assert_eq!(
            resolve_antigravity_cli_model("carbon", None).unwrap(),
            "gemini-4-carbon-medium"
        );
        assert_eq!(
            resolve_antigravity_cli_model("gemini-4-hydrogen-low", Some("high")).unwrap(),
            "gemini-4-hydrogen-low"
        );

        let schema = PathBuf::from("C:\\temp\\schema.json");
        let args = build_antigravity_cli_args(
            "hydrogen",
            Some("medium"),
            Some(&schema),
            120,
            "prompt body",
        )
        .expect("valid args");
        assert!(args.windows(2).any(|w| w == ["--output-format", "json"]));
        assert!(args
            .windows(2)
            .any(|w| w == ["--model", "gemini-4-hydrogen-medium"]));
        assert!(!args.contains(&"--effort".to_string()));
        assert_eq!(args[args.len() - 2], "--print");
        assert_eq!(args[args.len() - 1], "prompt body");

        assert!(build_antigravity_cli_args("--bad-flag", None, None, 120, "p").is_err());
        assert!(build_antigravity_cli_args("model with space", None, None, 120, "p").is_err());
        assert!(build_antigravity_cli_args("hydrogen", Some("high;rm"), None, 120, "p").is_err());
        let too_long = "a".repeat(MAX_ANTIGRAVITY_PROMPT_CHARS + 1);
        assert!(build_antigravity_cli_args("hydrogen", Some("medium"), None, 120, &too_long).is_err());
    }

    #[test]
    fn test_extract_antigravity_json_response() {
        let with_structured =
            r#"{"status":"SUCCESS","response":"ignored","structured_output":{"proposals":[]}}"#;
        assert_eq!(
            extract_antigravity_json_response(with_structured).unwrap(),
            r#"{"proposals":[]}"#
        );

        let with_response_only =
            r#"{"status":"SUCCESS","response":"```json\n{\"proposals\":[]}\n```"}"#;
        assert_eq!(
            extract_antigravity_json_response(with_response_only).unwrap(),
            r#"{"proposals":[]}"#
        );

        let with_error = r#"{"status":"ERROR","error":"bad model"}"#;
        let err = extract_antigravity_json_response(with_error).unwrap_err();
        assert!(err.message.contains("bad model"));
    }

    #[test]
    fn test_build_codex_cli_args_valid_and_invalid() {
        let schema = PathBuf::from("C:\\temp\\schema.json");
        let out = PathBuf::from("C:\\temp\\out.txt");
        let args = build_codex_cli_args("gpt-6-luna", Some("high"), Some(&schema), &out)
            .expect("valid codex args");
        assert_eq!(args[0], "exec");
        assert!(args.contains(&"--skip-git-repo-check".to_string()));
        assert!(args.windows(2).any(|w| w == ["-s", "read-only"]));
        assert!(args.windows(2).any(|w| w == ["-m", "gpt-6-luna"]));
        assert!(args.contains(&"model_reasoning_effort=high".to_string()));
        assert!(!args.iter().any(|a| a.contains('"')));
        assert!(args.contains(&"--output-schema".to_string()));
        assert!(args.contains(&"--output-last-message".to_string()));
        assert_eq!(args.last().map(String::as_str), Some("-"));

        assert!(build_codex_cli_args("-bad", None, None, &out).is_err());
        assert!(build_codex_cli_args("gpt-6", Some("-bad"), None, &out).is_err());
    }

    #[test]
    fn test_normalize_strict_json_schema_and_strip_nulls() {
        let raw_schema = serde_json::json!({
            "type": "object",
            "properties": {
                "proposals": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "segmentId": { "type": "string" },
                            "confidence": { "type": "number" }
                        },
                        "required": ["segmentId"],
                        "additionalProperties": false
                    }
                }
            },
            "required": ["proposals"],
            "additionalProperties": false
        });
        let norm = normalize_strict_json_schema(&raw_schema);
        let item_obj = &norm["properties"]["proposals"]["items"];
        let req = item_obj["required"].as_array().unwrap();
        assert!(req.iter().any(|v| v == "segmentId"));
        assert!(req.iter().any(|v| v == "confidence"));
        assert_eq!(
            item_obj["properties"]["confidence"]["type"],
            serde_json::json!(["number", "null"])
        );

        let mut payload = serde_json::json!({
            "proposals": [{ "segmentId": "s1", "confidence": null }]
        });
        strip_null_json_fields(&mut payload);
        assert!(payload["proposals"][0].get("confidence").is_none());
    }

    #[tokio::test]
    async fn test_fail_closed_dsh_and_unknown_provider() {
        let base_input = CallCorrectionLlmInput {
            provider_id: "cli:dsh".to_string(),
            model: "deepseek-chat".to_string(),
            base_url: None,
            reasoning_effort: None,
            thinking_mode: None,
            messages: vec![CorrectionChatMessage {
                role: "user".to_string(),
                content: "hello".to_string(),
            }],
            json_schema: None,
            timeout_secs: Some(30),
        };
        let dsh_err = call_correction_llm_impl(None, base_input)
            .await
            .expect_err("cli:dsh must fail closed");
        assert_eq!(dsh_err.kind, FetchErrorKind::Unsupported);

        let unknown_input = CallCorrectionLlmInput {
            provider_id: "unknown:foo".to_string(),
            model: "m".to_string(),
            base_url: None,
            reasoning_effort: None,
            thinking_mode: None,
            messages: vec![],
            json_schema: None,
            timeout_secs: None,
        };
        let unknown_err = call_correction_llm_impl(None, unknown_input)
            .await
            .expect_err("unknown provider must fail closed");
        assert_eq!(unknown_err.kind, FetchErrorKind::Unsupported);
    }

    #[test]
    fn test_extract_json_content_variants() {
        assert_eq!(extract_json_content(r#"{"proposals":[]}"#), r#"{"proposals":[]}"#);
        assert_eq!(
            extract_json_content("```json\n{\"proposals\": [1]}\n```"),
            "{\"proposals\": [1]}"
        );
        assert_eq!(
            extract_json_content("Here is the result:\n{\"proposals\":[]}\nDone."),
            "{\"proposals\":[]}"
        );
    }

    #[test]
    fn test_redact_secret() {
        let msg = "Request failed for sk-secret-12345 at endpoint";
        let redacted = redact_secret(msg, "sk-secret-12345");
        assert!(!redacted.contains("sk-secret-12345"));
        assert!(redacted.contains("[REDACTED]"));
    }

    #[tokio::test]
    async fn test_isolated_cli_temp_dir_cleanup_on_spawn_failure() {
        let root = tempfile::tempdir().unwrap();
        let leaked_path: PathBuf;
        {
            let guard = TempDirGuard::new_in(root.path()).unwrap();
            leaked_path = guard.path().to_path_buf();
            assert!(leaked_path.exists());
            let missing_exe = root.path().join("does-not-exist.exe");
            let res = run_isolated_cli_command(&missing_exe, &[], "hi", guard.path(), 10).await;
            assert!(res.is_err());
        }
        assert!(!leaked_path.exists(), "TempDirGuard must clean up after spawn failure");
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn test_isolated_cli_exit_paths_and_large_pipe_drain() {
        let root = tempfile::tempdir().unwrap();
        let cmd_exe = PathBuf::from(
            std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string()),
        )
        .join("System32")
        .join("cmd.exe");

        // 1. Non-zero exit cleans up temp dir
        let path_nonzero: PathBuf;
        {
            let guard = TempDirGuard::new_in(root.path()).unwrap();
            path_nonzero = guard.path().to_path_buf();
            std::fs::write(guard.path().join("schema.json"), "{}").unwrap();
            let res = run_isolated_cli_command(
                &cmd_exe,
                &["/C".into(), "echo err 1>&2 & exit 3".into()],
                "input",
                guard.path(),
                10,
            )
            .await
            .unwrap();
            assert_eq!(res.exit_code, Some(3));
            assert!(res.stderr.contains("err"));
        }
        assert!(!path_nonzero.exists());

        // 2. Large concurrent stdout + stderr drains without deadlock
        let ps_exe = PathBuf::from(
            std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string()),
        )
        .join("System32")
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe");
        if ps_exe.exists() {
            let guard = TempDirGuard::new_in(root.path()).unwrap();
            let ps_script = "$s = 'A' * 131072; [Console]::Out.WriteLine($s); [Console]::Error.WriteLine($s)";
            let res = run_isolated_cli_command(
                &ps_exe,
                &["-NoProfile".into(), "-Command".into(), ps_script.into()],
                "stdin-payload",
                guard.path(),
                15,
            )
            .await
            .unwrap();
            assert_eq!(res.exit_code, Some(0));
            assert!(res.stdout.len() >= 131072);
            assert!(res.stderr.len() >= 131072);
        }

        // 3. Timeout kills process and cleans up temp dir
        let path_timeout: PathBuf;
        {
            let guard = TempDirGuard::new_in(root.path()).unwrap();
            path_timeout = guard.path().to_path_buf();
            // total_timeout is timeout_secs + 10; use ping 15s wait with timeout_secs=0 (clamped test calls run_isolated_cli_command directly with 0 -> 10s? No, run_isolated_cli_command uses timeout_secs + 10 = 11s; ping -n 20 takes ~19s)
            let res = run_isolated_cli_command(
                &cmd_exe,
                &["/C".into(), "ping -n 20 127.0.0.1 >nul".into()],
                "",
                guard.path(),
                0,
            )
            .await;
            assert!(res.is_err());
        }
        assert!(!path_timeout.exists());
    }

    async fn spawn_mock_http_server(
        responses: Vec<(u16, &'static str)>,
    ) -> (String, tokio::sync::mpsc::UnboundedReceiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();

        tokio::spawn(async move {
            for (status, body) in responses {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 65536];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let req_str = String::from_utf8_lossy(&buf[..n]).to_string();
                let _ = tx.send(req_str);

                let status_line = match status {
                    200 => "200 OK",
                    400 => "400 Bad Request",
                    401 => "401 Unauthorized",
                    _ => "500 Internal Server Error",
                };
                let resp = format!(
                    "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    status_line,
                    body.len(),
                    body
                );
                let _ = socket.write_all(resp.as_bytes()).await;
            }
        });

        (format!("http://{}", addr), rx)
    }

    #[tokio::test]
    async fn test_anthropic_api_adapter_headers_system_and_parse() {
        let body = r#"{"content":[{"type":"text","text":"```json\n{\"proposals\":[]}\n```"}]}"#;
        let (base_url, mut rx) = spawn_mock_http_server(vec![(200, body)]).await;

        let messages = vec![
            CorrectionChatMessage {
                role: "system".to_string(),
                content: "sys-rule".to_string(),
            },
            CorrectionChatMessage {
                role: "user".to_string(),
                content: "user-prompt".to_string(),
            },
        ];

        let res = execute_anthropic_api(&base_url, "ant-secret-key", "claude-sonnet", &messages, 10)
            .await
            .unwrap();
        assert_eq!(res.content, r#"{"proposals":[]}"#);

        let raw_req = rx.recv().await.unwrap();
        let lower = raw_req.to_lowercase();
        assert!(raw_req.starts_with("POST /v1/messages "));
        assert!(lower.contains("x-api-key: ant-secret-key"));
        assert!(lower.contains("anthropic-version: 2023-06-01"));
        assert!(!lower.contains("authorization: bearer"));
        assert!(raw_req.contains("\"system\":\"sys-rule\""));
    }

    #[tokio::test]
    async fn test_openai_api_response_format_fallback_and_401_no_retry_redacted() {
        // 1. 400 response_format -> 1 retry without response_format -> 200
        let err_400 = r#"{"error":{"message":"response_format json_object is not supported"}}"#;
        let ok_200 = r#"{"choices":[{"message":{"content":"{\"proposals\":[]}"}}]}"#;
        let (base_url, mut rx) = spawn_mock_http_server(vec![(400, err_400), (200, ok_200)]).await;

        let messages = vec![CorrectionChatMessage {
            role: "user".to_string(),
            content: "hello".to_string(),
        }];
        let res = execute_openai_compatible_api(
            "openai",
            &base_url,
            "sk-test-secret",
            "gpt-5.4-mini",
            Some("medium"),
            None,
            &messages,
            10,
        )
        .await
        .unwrap();
        assert_eq!(res.content, r#"{"proposals":[]}"#);

        let req1 = rx.recv().await.unwrap();
        let req2 = rx.recv().await.unwrap();
        assert!(req1.starts_with("POST /chat/completions "));
        assert!(req1.contains("response_format"));
        assert!(req1.contains("max_completion_tokens"));
        assert!(!req2.contains("response_format"));

        // 2. 401 Auth error -> immediate fail without retry, secret redacted
        let (base_url_401, mut rx_401) =
            spawn_mock_http_server(vec![(401, r#"{"error":"bad key sk-secret-xyz"}"#)]).await;
        let err = execute_openai_compatible_api(
            "openai",
            &base_url_401,
            "sk-secret-xyz",
            "gpt-4o",
            None,
            None,
            &messages,
            10,
        )
        .await
        .expect_err("401 must fail");
        assert_eq!(err.kind, FetchErrorKind::AuthError);
        assert!(!err.message.contains("sk-secret-xyz"));
        assert!(rx_401.recv().await.is_some());
        assert!(rx_401.try_recv().is_err(), "401 must not retry");
    }

    #[tokio::test]
    async fn test_openai_compatible_max_tokens_by_thinking_mode_and_empty_content_diagnostics() {
        let ok_200 = r#"{"choices":[{"message":{"content":"{\"corrections\":[]}"}}]}"#;
        let (base_url, mut rx) = spawn_mock_http_server(vec![
            (200, ok_200),
            (200, ok_200),
            (200, ok_200),
        ])
        .await;
        let messages = vec![CorrectionChatMessage {
            role: "user".to_string(),
            content: "hello".to_string(),
        }];

        // DeepSeek + thinking -> max_tokens = 16384
        execute_openai_compatible_api(
            "deepseek",
            &base_url,
            "sk-ds",
            "deepseek-v4-pro",
            Some("high"),
            Some("thinking"),
            &messages,
            10,
        )
        .await
        .unwrap();
        let req_ds_thinking = rx.recv().await.unwrap();
        assert!(req_ds_thinking.contains("\"max_tokens\":16384"));
        assert!(!req_ds_thinking.contains("max_completion_tokens"));

        // DeepSeek + None -> max_tokens = 8192
        execute_openai_compatible_api(
            "deepseek",
            &base_url,
            "sk-ds",
            "deepseek-v4-pro",
            None,
            None,
            &messages,
            10,
        )
        .await
        .unwrap();
        let req_ds_default = rx.recv().await.unwrap();
        assert!(req_ds_default.contains("\"max_tokens\":8192"));

        // OpenAI + thinking -> max_completion_tokens = 16384
        execute_openai_compatible_api(
            "openai",
            &base_url,
            "sk-oa",
            "gpt-5.4",
            None,
            Some("thinking"),
            &messages,
            10,
        )
        .await
        .unwrap();
        let req_oa_thinking = rx.recv().await.unwrap();
        assert!(req_oa_thinking.contains("\"max_completion_tokens\":16384"));
        assert!(!req_oa_thinking.contains("\"max_tokens\""));

        // Empty content with finish_reason: length and reasoning_content -> diagnostic error
        let length_empty = r#"{"choices":[{"finish_reason":"length","message":{"content":"","reasoning_content":"thinking..."}}]}"#;
        let (base_url_len, _rx_len) = spawn_mock_http_server(vec![(200, length_empty)]).await;
        let err = execute_openai_compatible_api(
            "deepseek",
            &base_url_len,
            "sk-ds",
            "deepseek-v4-pro",
            Some("high"),
            Some("thinking"),
            &messages,
            10,
        )
        .await
        .expect_err("empty content must fail");
        assert!(err.message.contains("finish_reason: length"));
        assert!(err.message.contains("reasoning_content あり"));
    }
}
