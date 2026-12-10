use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Mutex as StdMutex;
use std::time::{Duration, Instant};

use super::host::ProcessRunner;
use super::codex_dsh::*;
use super::types::*;

pub fn get_cli_tools_env_allowlist() -> Vec<(std::ffi::OsString, std::ffi::OsString)> {
    let mut vars = Vec::new();
    let keys = [
        "PATH",
        "SYSTEMROOT",
        "COMSPEC",
        "PATHEXT",
        "TMP",
        "TEMP",
        "USERPROFILE",
        "HOME",
    ];
    for k in keys {
        if let Ok(v) = std::env::var(k) {
            vars.push((k.into(), v.into()));
        }
    }
    vars
}

pub fn get_npm_env_allowlist() -> Vec<(std::ffi::OsString, std::ffi::OsString)> {
    let mut vars = get_cli_tools_env_allowlist();
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let trimmed = appdata.trim();
            if !trimmed.is_empty() {
                vars.push(("APPDATA".into(), trimmed.into()));
            }
        }
    }
    vars
}

pub(super) static STATE_FILE_OVERRIDE: StdMutex<Option<PathBuf>> = StdMutex::new(None);
pub(super) static PREFIX_OVERRIDE: StdMutex<Option<PathBuf>> = StdMutex::new(None);
pub(super) static PREREQS_OVERRIDE: StdMutex<Option<NodePrerequisiteStatus>> = StdMutex::new(None);

pub fn cli_tools_state_path() -> PathBuf {
    if let Ok(guard) = STATE_FILE_OVERRIDE.lock() {
        if let Some(ref path) = *guard {
            return path.clone();
        }
    }
    super::host::user_data_dir().join("cli_tools_state.json")
}

#[cfg(test)]
pub fn set_state_file_override(path: Option<PathBuf>) {
    let mut guard = STATE_FILE_OVERRIDE.lock().unwrap();
    *guard = path;
}

#[cfg(test)]
pub fn set_prefix_override(path: Option<PathBuf>) {
    let mut guard = PREFIX_OVERRIDE.lock().unwrap();
    *guard = path;
}

#[cfg(test)]
pub fn set_prereqs_override(status: Option<NodePrerequisiteStatus>) {
    let mut guard = PREREQS_OVERRIDE.lock().unwrap();
    *guard = status;
}

pub fn get_effective_npm_prefix(prereq_prefix: Option<&str>) -> Option<PathBuf> {
    if let Ok(guard) = PREFIX_OVERRIDE.lock() {
        if let Some(ref path) = *guard {
            return Some(path.clone());
        }
    }
    prereq_prefix.map(PathBuf::from)
}

pub fn read_cli_tools_state() -> CliToolsState {
    let p = cli_tools_state_path();
    if p.exists() {
        if let Ok(bytes) = std::fs::read(&p) {
            if let Ok(state) = serde_json::from_slice::<CliToolsState>(&bytes) {
                return state;
            }
        }
    }
    CliToolsState {
        outcome_unknown: None,
    }
}

pub fn write_cli_tools_state(state: &CliToolsState) -> Result<(), String> {
    let p = cli_tools_state_path();
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let data = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
    std::fs::write(&p, data).map_err(|e| e.to_string())
}

pub fn resolve_cli_path_with_prefix(name: &str, npm_prefix: Option<&Path>) -> Option<PathBuf> {
    // 1. Check custom npm_prefix first (if provided)
    if let Some(prefix) = npm_prefix {
        #[cfg(windows)]
        {
            let cmd_path = prefix.join(format!("{name}.cmd"));
            if cmd_path.is_file() {
                return Some(cmd_path);
            }
            let exe_path = prefix.join(format!("{name}.exe"));
            if exe_path.is_file() {
                return Some(exe_path);
            }
            let bat_path = prefix.join(format!("{name}.bat"));
            if bat_path.is_file() {
                return Some(bat_path);
            }
        }
        #[cfg(not(windows))]
        {
            let bin_path = prefix.join("bin").join(name);
            if bin_path.is_file() {
                return Some(bin_path);
            }
            let direct = prefix.join(name);
            if direct.is_file() {
                return Some(direct);
            }
        }
        // If an explicit test prefix override is active, do not leak host PATH / APPDATA
        let is_test_override = {
            let guard = PREFIX_OVERRIDE.lock().unwrap();
            guard.is_some()
        };
        if is_test_override {
            return None;
        }
    }

    // 2. Check npm global directory on Windows
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let npm_dir = PathBuf::from(appdata).join("npm");
            let cmd_path = npm_dir.join(format!("{name}.cmd"));
            if cmd_path.is_file() {
                return Some(cmd_path);
            }
            let exe_path = npm_dir.join(format!("{name}.exe"));
            if exe_path.is_file() {
                return Some(exe_path);
            }
            let bat_path = npm_dir.join(format!("{name}.bat"));
            if bat_path.is_file() {
                return Some(bat_path);
            }
        }
    }

    // 3. Scan PATH
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            #[cfg(windows)]
            {
                let cmd = dir.join(format!("{name}.cmd"));
                if cmd.is_file() {
                    return Some(cmd);
                }
                let exe = dir.join(format!("{name}.exe"));
                if exe.is_file() {
                    return Some(exe);
                }
                let bat = dir.join(format!("{name}.bat"));
                if bat.is_file() {
                    return Some(bat);
                }
            }
            #[cfg(not(windows))]
            {
                let bin = dir.join(name);
                if bin.is_file() {
                    return Some(bin);
                }
            }
        }
    }

    None
}

pub fn resolve_cli_path(name: &str) -> Option<PathBuf> {
    let prefix = {
        let guard = NODE_PREREQS_CACHE.lock().unwrap();
        guard
            .as_ref()
            .and_then(|(_, p)| p.npm_global_prefix.as_deref().map(PathBuf::from))
    };
    resolve_cli_path_with_prefix(name, prefix.as_deref())
}

pub fn resolve_node_path() -> Result<PathBuf, String> {
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            #[cfg(windows)]
            {
                let exe = dir.join("node.exe");
                if exe.is_file() {
                    return Ok(exe);
                }
                let cmd = dir.join("node.cmd");
                if cmd.is_file() {
                    return Ok(cmd);
                }
            }
            #[cfg(not(windows))]
            {
                let bin = dir.join("node");
                if bin.is_file() {
                    return Ok(bin);
                }
            }
        }
    }
    Err("Node.js executable ('node') not found on system PATH.".to_string())
}

pub fn resolve_npm_path() -> Result<PathBuf, String> {
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let npm_cmd = PathBuf::from(appdata).join("npm").join("npm.cmd");
            if npm_cmd.is_file() {
                return Ok(npm_cmd);
            }
        }
    }

    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            #[cfg(windows)]
            {
                let cmd = dir.join("npm.cmd");
                if cmd.is_file() {
                    return Ok(cmd);
                }
                let exe = dir.join("npm.exe");
                if exe.is_file() {
                    return Ok(exe);
                }
            }
            #[cfg(not(windows))]
            {
                let bin = dir.join("npm");
                if bin.is_file() {
                    return Ok(bin);
                }
            }
        }
    }

    Err(
        "npm executable not found on system PATH. Please ensure Node.js and npm are installed."
            .to_string(),
    )
}

pub async fn query_node_version(path: &Path) -> Result<(String, u32), String> {
    let runner = ProcessRunner::new();
    let res = runner
        .run(
            &path.to_string_lossy(),
            &["-v".to_string()],
            None,
            Duration::from_secs(5),
            None,
        )
        .await?;

    if res.exit_code == Some(0) {
        let raw = res.stdout.text.trim().to_string();
        let cleaned = raw.trim_start_matches('v').trim();
        let major = cleaned
            .split('.')
            .next()
            .and_then(|m| m.parse::<u32>().ok())
            .unwrap_or(0);
        Ok((cleaned.to_string(), major))
    } else {
        let diag = super::host::format_exit_code_diagnostic(res.exit_code);
        Err(format!("'node -v' failed with {}: {}", diag, res.stderr.text))
    }
}

pub async fn query_npm_version(path: &Path) -> Result<String, String> {
    let runner = ProcessRunner::new();
    let res = runner
        .run(
            &path.to_string_lossy(),
            &["-v".to_string()],
            None,
            Duration::from_secs(5),
            None,
        )
        .await?;

    if res.exit_code == Some(0) {
        Ok(res.stdout.text.trim().to_string())
    } else {
        let diag = super::host::format_exit_code_diagnostic(res.exit_code);
        Err(format!("'npm -v' failed with {}: {}", diag, res.stderr.text))
    }
}

pub fn validate_npm_global_prefix(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("npm global prefix is empty.".to_string());
    }
    if trimmed.contains("${") || trimmed.contains('}') || trimmed.contains('%') {
        return Err(format!(
            "npm global prefix contains an unexpanded environment variable: '{trimmed}'."
        ));
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err(format!(
            "npm global prefix must be an absolute path, got '{trimmed}'."
        ));
    }
    Ok(path)
}

pub async fn query_npm_global_prefix_validated(npm_path: &Path) -> Result<PathBuf, String> {
    let runner = ProcessRunner::new();
    let env_allowlist = get_npm_env_allowlist();
    let res = runner
        .run_with_stdin_in_environment(
            &npm_path.to_string_lossy(),
            &["prefix".to_string(), "-g".to_string()],
            None,
            None,
            Duration::from_secs(5),
            None,
            &env_allowlist,
        )
        .await?;

    if res.exit_code == Some(0) {
        validate_npm_global_prefix(&res.stdout.text)
    } else {
        let diag = super::host::format_exit_code_diagnostic(res.exit_code);
        Err(format!(
            "'npm prefix -g' failed with {}: {}",
            diag,
            res.stderr.text.trim()
        ))
    }
}

pub async fn query_npm_global_prefix(npm_path: &Path) -> Option<PathBuf> {
    query_npm_global_prefix_validated(npm_path).await.ok()
}

pub async fn get_prerequisites_status() -> NodePrerequisiteStatus {
    get_prerequisites_status_cached(false).await
}

pub async fn get_prerequisites_status_cached(force_refresh: bool) -> NodePrerequisiteStatus {
    {
        if let Ok(guard) = PREREQS_OVERRIDE.lock() {
            if let Some(ref override_status) = *guard {
                return override_status.clone();
            }
        }
    }

    if !force_refresh {
        let guard = NODE_PREREQS_CACHE.lock().unwrap();
        if let Some((instant, ref status)) = *guard {
            if instant.elapsed() < NODE_PREREQS_CACHE_TTL {
                return status.clone();
            }
        }
    }

    let _gate = NODE_PREREQS_GATE.lock().await;

    if !force_refresh {
        let guard = NODE_PREREQS_CACHE.lock().unwrap();
        if let Some((instant, ref status)) = *guard {
            if instant.elapsed() < NODE_PREREQS_CACHE_TTL {
                return status.clone();
            }
        }
    }

    let status = get_prerequisites_status_uncached().await;

    {
        let mut guard = NODE_PREREQS_CACHE.lock().unwrap();
        *guard = Some((Instant::now(), status.clone()));
    }

    status
}

pub async fn get_prerequisites_status_uncached() -> NodePrerequisiteStatus {
    let node_path_res = resolve_node_path();
    let npm_path_res = resolve_npm_path();

    let mut node_installed = false;
    let mut node_version = None;
    let mut node_major_version = None;
    let mut node_path = None;

    if let Ok(np) = node_path_res {
        node_path = Some(np.to_string_lossy().to_string());
        if let Ok((ver, major)) = query_node_version(&np).await {
            node_installed = true;
            node_version = Some(ver);
            node_major_version = Some(major);
        }
    }

    let mut npm_installed = false;
    let mut npm_version = None;
    let mut npm_path = None;
    let mut npm_global_prefix = None;

    if let Ok(np) = npm_path_res {
        npm_path = Some(np.to_string_lossy().to_string());
        if let Ok(ver) = query_npm_version(&np).await {
            npm_installed = true;
            npm_version = Some(ver);
            if let Some(prefix) = query_npm_global_prefix(&np).await {
                npm_global_prefix = Some(prefix.to_string_lossy().to_string());
            }
        }
    }

    let node_npm_ready = node_installed && npm_installed;
    let gemini_node_ready = node_npm_ready && node_major_version.unwrap_or(0) >= 20;

    let message = if !node_installed {
        Some("Node.js is not installed or not found on PATH.".to_string())
    } else if !npm_installed {
        Some("npm is not installed or not found on PATH.".to_string())
    } else if !gemini_node_ready {
        Some(format!(
            "Node.js v{} found. Gemini CLI requires Node.js >= 20.",
            node_version.as_deref().unwrap_or("unknown")
        ))
    } else {
        None
    };

    NodePrerequisiteStatus {
        node_installed,
        node_version,
        node_major_version,
        node_path,
        npm_installed,
        npm_version,
        npm_path,
        node_npm_ready,
        gemini_node_ready,
        message,
        npm_global_prefix,
    }
}


pub fn open_node_download_page() -> Result<(), String> {
    const NODE_URL: &str = "https://nodejs.org/en/download/";
    #[cfg(windows)]
    {
        std::process::Command::new("cmd.exe")
            .arg("/c")
            .arg("start")
            .arg(NODE_URL)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    #[cfg(not(windows))]
    {
        std::process::Command::new("xdg-open")
            .arg(NODE_URL)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }
    Ok(())
}

// =============================================================================
// Node.js (WinGet) Check / Install / Upgrade Management
// =============================================================================

pub const NODE_WINGET_PACKAGE_ID: &str = "OpenJS.NodeJS.LTS";
pub(super) const NODE_WINGET_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
pub(super) const NODE_WINGET_ACTION_TIMEOUT: Duration = Duration::from_secs(600);
pub(super) const NODE_WINGET_MAX_OUTPUT_BYTES: usize = 256 * 1024;

// Documented WinGet CLI HRESULT exit codes (kept distinct from MSI / Win32 codes)
pub(super) const WINGET_EXIT_UPDATE_NOT_APPLICABLE: i32 = 0x8A15_002Bu32 as i32; // -1978335189
pub(super) const WINGET_EXIT_INSTALL_ALREADY_INSTALLED: i32 = 0x8A15_000Eu32 as i32; // -1978335218
pub(super) const WINGET_EXIT_REBOOT_REQUIRED_FOR_INSTALL: i32 = 0x8A15_0011u32 as i32;
pub(super) const WINGET_EXIT_REBOOT_REQUIRED_TO_FINISH: i32 = 0x8A15_0012u32 as i32;
pub(super) const WINGET_EXIT_REBOOT_REQUIRED_FOR_FINISH: i32 = 0x8A15_0013u32 as i32;
pub(super) const WINGET_EXIT_INSTALL_ELEVATION_REQUIRED: i32 = 0x8A15_0056u32 as i32;
pub(super) const HRESULT_ERROR_CANCELLED: i32 = 0x8007_04C7u32 as i32;
pub(super) const HRESULT_E_ACCESSDENIED: i32 = 0x8007_0005u32 as i32;

// Documented Windows Installer (MSI) & Win32 exit codes
pub(super) const MSI_EXIT_SUCCESS: i32 = 0;
pub(super) const MSI_EXIT_USER_CANCELLED: i32 = 1602;
pub(super) const MSI_EXIT_ANOTHER_INSTALL_IN_PROGRESS: i32 = 1618;
pub(super) const MSI_EXIT_SUCCESS_REBOOT_REQUIRED: i32 = 3010;
pub(super) const WIN32_EXIT_ELEVATION_REQUIRED: i32 = 740;
pub(super) const WIN32_EXIT_CANCELLED: i32 = 1223;

pub(super) static NODE_NPM_MUTATION_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NodeWingetCheckStatus {
    NotInstalled,
    UpToDate,
    UpdateAvailable,
    WingetUnavailable,
    UnmanagedInstall,
    CheckFailed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NodeWingetUpdateInfo {
    pub status: NodeWingetCheckStatus,
    pub winget_available: bool,
    pub package_id: String,
    pub installed_version: Option<String>,
    pub available_version: Option<String>,
    pub checked_at: Option<String>,
    pub can_install: bool,
    pub can_upgrade: bool,
    pub fallback_download_recommended: bool,
    pub error_detail: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NodeWingetAction {
    Install,
    Upgrade,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NodeWingetActionOutcome {
    Installed,
    Upgraded,
    AlreadyUpToDate,
    Cancelled,
    ElevationRequired,
    UnmanagedInstall,
    Busy,
    Failed,
    OutcomeUnknown,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NodeWingetActionResult {
    pub outcome: NodeWingetActionOutcome,
    pub exit_code: Option<i32>,
    pub before_node_version: Option<String>,
    pub after_node_version: Option<String>,
    pub after_npm_version: Option<String>,
    pub restart_recommended: bool,
    pub prerequisites: NodePrerequisiteStatus,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WingetCommandOutput {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct WingetListEntry {
    pub(super) installed_version: String,
    pub(super) available_version: Option<String>,
}

pub(super) struct AtomicFlagResetGuard<'a>(&'a std::sync::atomic::AtomicBool);

impl Drop for AtomicFlagResetGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

pub(super) fn extract_clean_semver_token(token: &str) -> Option<String> {
    let trimmed = token.trim().trim_start_matches('v').trim_start_matches('V');
    if trimmed.is_empty() {
        return None;
    }
    let parts: Vec<&str> = trimmed.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    if parts
        .iter()
        .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
    {
        Some(trimmed.to_string())
    } else {
        None
    }
}

pub(super) fn parse_winget_list_entry(output: &str, package_id: &str) -> Option<WingetListEntry> {
    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let tokens: Vec<&str> = line.split_whitespace().collect();
        let Some(id_idx) = tokens
            .iter()
            .position(|tok| tok.eq_ignore_ascii_case(package_id))
        else {
            continue;
        };
        let mut versions = Vec::new();
        for tok in &tokens[id_idx + 1..] {
            if *tok == "<" || *tok == ">" {
                continue;
            }
            if let Some(ver) = extract_clean_semver_token(tok) {
                versions.push(ver);
                if versions.len() == 2 {
                    break;
                }
            }
        }
        if let Some(installed_version) = versions.first().cloned() {
            let available_version = versions.get(1).cloned();
            return Some(WingetListEntry {
                installed_version,
                available_version,
            });
        }
    }
    None
}

pub(super) fn parse_winget_show_version(output: &str, package_id: &str) -> Option<String> {
    let has_package_id = output
        .to_ascii_lowercase()
        .contains(&package_id.to_ascii_lowercase());
    if !has_package_id {
        return None;
    }
    for raw_line in output.lines() {
        let line = raw_line.trim();
        if let Some((label, value)) = line.split_once(':') {
            let label_lower = label.trim().to_ascii_lowercase();
            let is_version_label = label_lower == "version"
                || label_lower == "バージョン"
                || label_lower.contains("version")
                || label_lower.contains("バージョン")
                || label_lower.contains("versión")
                || label_lower.contains("버전")
                || label_lower.contains("版本");
            if is_version_label {
                for tok in value.split_whitespace() {
                    if let Some(ver) = extract_clean_semver_token(tok) {
                        return Some(ver);
                    }
                }
            }
        }
    }
    None
}

pub(super) fn classify_winget_action_exit_code(
    exit_code: Option<i32>,
    timed_out: bool,
    action: NodeWingetAction,
) -> (NodeWingetActionOutcome, bool) {
    if timed_out {
        return (NodeWingetActionOutcome::OutcomeUnknown, false);
    }
    let Some(code) = exit_code else {
        return (NodeWingetActionOutcome::OutcomeUnknown, false);
    };

    match code {
        MSI_EXIT_SUCCESS => match action {
            NodeWingetAction::Install => (NodeWingetActionOutcome::Installed, false),
            NodeWingetAction::Upgrade => (NodeWingetActionOutcome::Upgraded, false),
        },
        MSI_EXIT_SUCCESS_REBOOT_REQUIRED
        | WINGET_EXIT_REBOOT_REQUIRED_TO_FINISH
        | WINGET_EXIT_REBOOT_REQUIRED_FOR_FINISH => match action {
            NodeWingetAction::Install => (NodeWingetActionOutcome::Installed, true),
            NodeWingetAction::Upgrade => (NodeWingetActionOutcome::Upgraded, true),
        },
        WINGET_EXIT_UPDATE_NOT_APPLICABLE | WINGET_EXIT_INSTALL_ALREADY_INSTALLED => {
            (NodeWingetActionOutcome::AlreadyUpToDate, false)
        }
        MSI_EXIT_USER_CANCELLED | WIN32_EXIT_CANCELLED | HRESULT_ERROR_CANCELLED => {
            (NodeWingetActionOutcome::Cancelled, false)
        }
        WIN32_EXIT_ELEVATION_REQUIRED
        | WINGET_EXIT_INSTALL_ELEVATION_REQUIRED
        | HRESULT_E_ACCESSDENIED => (NodeWingetActionOutcome::ElevationRequired, false),
        MSI_EXIT_ANOTHER_INSTALL_IN_PROGRESS | WINGET_EXIT_REBOOT_REQUIRED_FOR_INSTALL => {
            (NodeWingetActionOutcome::Failed, false)
        }
        _ => (NodeWingetActionOutcome::Failed, false),
    }
}

pub(super) fn sanitize_winget_detail(output: &WingetCommandOutput) -> Option<String> {
    let combined = if !output.stderr.trim().is_empty() {
        output.stderr.trim()
    } else {
        output.stdout.trim()
    };
    if combined.is_empty() {
        return output.exit_code.map(|c| format!("exit code {c}"));
    }
    let summary: String = combined
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(3)
        .collect::<Vec<_>>()
        .join(" | ");
    let truncated: String = summary.chars().take(240).collect();
    if truncated.is_empty() {
        output.exit_code.map(|c| format!("exit code {c}"))
    } else {
        Some(truncated)
    }
}

pub(super) fn invalidate_node_prereqs_cache() {
    if let Ok(mut guard) = NODE_PREREQS_CACHE.lock() {
        *guard = None;
    }
}

pub(super) fn resolve_winget_path() -> Option<PathBuf> {
    #[cfg(not(windows))]
    {
        None
    }
    #[cfg(windows)]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            let candidate = PathBuf::from(local_app_data)
                .join("Microsoft")
                .join("WindowsApps")
                .join("winget.exe");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        if let Ok(path_var) = std::env::var("PATH") {
            for dir in std::env::split_paths(&path_var) {
                let candidate = dir.join("winget.exe");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }
}

pub(super) async fn run_winget_process(
    winget_path: &Path,
    args: &[String],
    timeout: Duration,
) -> Result<WingetCommandOutput, String> {
    use tokio::io::AsyncReadExt;

    let mut cmd = tokio::process::Command::new(winget_path);
    cmd.args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn winget: {e}"))?;

    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let stdout_task = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(ref mut pipe) = stdout_pipe {
            let mut limited = pipe.take(NODE_WINGET_MAX_OUTPUT_BYTES as u64);
            let _ = limited.read_to_end(&mut buf).await;
        }
        String::from_utf8_lossy(&buf).to_string()
    });
    let stderr_task = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(ref mut pipe) = stderr_pipe {
            let mut limited = pipe.take(NODE_WINGET_MAX_OUTPUT_BYTES as u64);
            let _ = limited.read_to_end(&mut buf).await;
        }
        String::from_utf8_lossy(&buf).to_string()
    });

    match tokio::time::timeout(timeout, child.wait()).await {
        Ok(Ok(status)) => {
            let stdout = stdout_task.await.unwrap_or_default();
            let stderr = stderr_task.await.unwrap_or_default();
            Ok(WingetCommandOutput {
                exit_code: status.code(),
                stdout,
                stderr,
                timed_out: false,
            })
        }
        Ok(Err(e)) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            Err(format!("Failed waiting for winget: {e}"))
        }
        Err(_) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            let stdout = stdout_task.await.unwrap_or_default();
            let stderr = stderr_task.await.unwrap_or_default();
            Ok(WingetCommandOutput {
                exit_code: None,
                stdout,
                stderr,
                timed_out: true,
            })
        }
    }
}

pub async fn check_node_winget_status_with<FRun, FutRun, FPrereq, FutPrereq>(
    winget_path: Option<&Path>,
    mut prereq_fn: FPrereq,
    mut run_fn: FRun,
) -> NodeWingetUpdateInfo
where
    FRun: FnMut(Vec<String>, Duration) -> FutRun,
    FutRun: std::future::Future<Output = Result<WingetCommandOutput, String>>,
    FPrereq: FnMut() -> FutPrereq,
    FutPrereq: std::future::Future<Output = NodePrerequisiteStatus>,
{
    let checked_at = Some(chrono::Utc::now().to_rfc3339());
    let prereqs = prereq_fn().await;

    if winget_path.is_none() {
        return NodeWingetUpdateInfo {
            status: NodeWingetCheckStatus::WingetUnavailable,
            winget_available: false,
            package_id: NODE_WINGET_PACKAGE_ID.to_string(),
            installed_version: prereqs.node_version,
            available_version: None,
            checked_at,
            can_install: false,
            can_upgrade: false,
            fallback_download_recommended: true,
            error_detail: None,
        };
    }

    let list_args = vec![
        "list".to_string(),
        "--id".to_string(),
        NODE_WINGET_PACKAGE_ID.to_string(),
        "--exact".to_string(),
        "--source".to_string(),
        "winget".to_string(),
        "--accept-source-agreements".to_string(),
        "--disable-interactivity".to_string(),
    ];

    let list_out = match run_fn(list_args, NODE_WINGET_CHECK_TIMEOUT).await {
        Ok(out) => out,
        Err(err) => {
            return NodeWingetUpdateInfo {
                status: NodeWingetCheckStatus::CheckFailed,
                winget_available: true,
                package_id: NODE_WINGET_PACKAGE_ID.to_string(),
                installed_version: prereqs.node_version,
                available_version: None,
                checked_at,
                can_install: false,
                can_upgrade: false,
                fallback_download_recommended: true,
                error_detail: Some(err),
            };
        }
    };

    if list_out.timed_out {
        return NodeWingetUpdateInfo {
            status: NodeWingetCheckStatus::CheckFailed,
            winget_available: true,
            package_id: NODE_WINGET_PACKAGE_ID.to_string(),
            installed_version: prereqs.node_version,
            available_version: None,
            checked_at,
            can_install: false,
            can_upgrade: false,
            fallback_download_recommended: true,
            error_detail: Some("WinGet status check timed out.".to_string()),
        };
    }

    if let Some(entry) = parse_winget_list_entry(&list_out.stdout, NODE_WINGET_PACKAGE_ID) {
        let installed_ver = prereqs
            .node_version
            .clone()
            .unwrap_or_else(|| entry.installed_version.clone());

        // Prefer available version from `winget list` if present, otherwise query `winget upgrade --id ...`
        let mut available_ver = entry.available_version;
        if available_ver.is_none() {
            let upgrade_args = vec![
                "upgrade".to_string(),
                "--id".to_string(),
                NODE_WINGET_PACKAGE_ID.to_string(),
                "--exact".to_string(),
                "--source".to_string(),
                "winget".to_string(),
                "--accept-source-agreements".to_string(),
                "--disable-interactivity".to_string(),
            ];
            if let Ok(upg_out) = run_fn(upgrade_args, NODE_WINGET_CHECK_TIMEOUT).await {
                if !upg_out.timed_out {
                    if let Some(upg_entry) =
                        parse_winget_list_entry(&upg_out.stdout, NODE_WINGET_PACKAGE_ID)
                    {
                        available_ver = upg_entry.available_version;
                    }
                }
            }
        }

        let has_update = available_ver
            .as_deref()
            .map(|avail| compare_semver_update(&installed_ver, avail))
            .unwrap_or(false);

        if has_update {
            return NodeWingetUpdateInfo {
                status: NodeWingetCheckStatus::UpdateAvailable,
                winget_available: true,
                package_id: NODE_WINGET_PACKAGE_ID.to_string(),
                installed_version: Some(installed_ver),
                available_version: available_ver,
                checked_at,
                can_install: false,
                can_upgrade: true,
                fallback_download_recommended: false,
                error_detail: None,
            };
        }

        return NodeWingetUpdateInfo {
            status: NodeWingetCheckStatus::UpToDate,
            winget_available: true,
            package_id: NODE_WINGET_PACKAGE_ID.to_string(),
            installed_version: Some(installed_ver),
            available_version: available_ver.or_else(|| Some(entry.installed_version)),
            checked_at,
            can_install: false,
            can_upgrade: false,
            fallback_download_recommended: false,
            error_detail: None,
        };
    }

    // OpenJS.NodeJS.LTS was NOT found in `winget list`.
    // If Node.js is already installed on the machine, treat as unmanaged to avoid unsafe overwrite.
    if prereqs.node_installed {
        return NodeWingetUpdateInfo {
            status: NodeWingetCheckStatus::UnmanagedInstall,
            winget_available: true,
            package_id: NODE_WINGET_PACKAGE_ID.to_string(),
            installed_version: prereqs.node_version,
            available_version: None,
            checked_at,
            can_install: false,
            can_upgrade: false,
            fallback_download_recommended: true,
            error_detail: None,
        };
    }

    // Node.js is not installed -> query `winget show` for target LTS version.
    let show_args = vec![
        "show".to_string(),
        "--id".to_string(),
        NODE_WINGET_PACKAGE_ID.to_string(),
        "--exact".to_string(),
        "--source".to_string(),
        "winget".to_string(),
        "--accept-source-agreements".to_string(),
        "--disable-interactivity".to_string(),
    ];
    let show_out = match run_fn(show_args, NODE_WINGET_CHECK_TIMEOUT).await {
        Ok(out) => out,
        Err(err) => {
            return NodeWingetUpdateInfo {
                status: NodeWingetCheckStatus::CheckFailed,
                winget_available: true,
                package_id: NODE_WINGET_PACKAGE_ID.to_string(),
                installed_version: None,
                available_version: None,
                checked_at,
                can_install: false,
                can_upgrade: false,
                fallback_download_recommended: true,
                error_detail: Some(err),
            };
        }
    };
    if show_out.timed_out {
        return NodeWingetUpdateInfo {
            status: NodeWingetCheckStatus::CheckFailed,
            winget_available: true,
            package_id: NODE_WINGET_PACKAGE_ID.to_string(),
            installed_version: None,
            available_version: None,
            checked_at,
            can_install: false,
            can_upgrade: false,
            fallback_download_recommended: true,
            error_detail: Some("WinGet package lookup timed out.".to_string()),
        };
    }
    let target_ver = parse_winget_show_version(&show_out.stdout, NODE_WINGET_PACKAGE_ID);
    if target_ver.is_none() && show_out.exit_code != Some(0) {
        return NodeWingetUpdateInfo {
            status: NodeWingetCheckStatus::CheckFailed,
            winget_available: true,
            package_id: NODE_WINGET_PACKAGE_ID.to_string(),
            installed_version: None,
            available_version: None,
            checked_at,
            can_install: false,
            can_upgrade: false,
            fallback_download_recommended: true,
            error_detail: sanitize_winget_detail(&show_out),
        };
    }

    NodeWingetUpdateInfo {
        status: NodeWingetCheckStatus::NotInstalled,
        winget_available: true,
        package_id: NODE_WINGET_PACKAGE_ID.to_string(),
        installed_version: None,
        available_version: target_ver,
        checked_at,
        can_install: true,
        can_upgrade: false,
        fallback_download_recommended: false,
        error_detail: None,
    }
}

pub async fn run_node_winget_action_with<FRun, FutRun, FPrereq, FutPrereq, FFallback, FutFallback>(
    winget_path: Option<&Path>,
    action: NodeWingetAction,
    package_id: &str,
    in_flight: &std::sync::atomic::AtomicBool,
    mut prereq_fn: FPrereq,
    mut run_fn: FRun,
    mut fallback_node_version_fn: FFallback,
) -> Result<NodeWingetActionResult, String>
where
    FRun: FnMut(Vec<String>, Duration) -> FutRun,
    FutRun: std::future::Future<Output = Result<WingetCommandOutput, String>>,
    FPrereq: FnMut() -> FutPrereq,
    FutPrereq: std::future::Future<Output = NodePrerequisiteStatus>,
    FFallback: FnMut() -> FutFallback,
    FutFallback: std::future::Future<Output = Option<String>>,
{
    if package_id != NODE_WINGET_PACKAGE_ID {
        return Err(format!(
            "Unsupported WinGet package ID '{package_id}'. Only '{NODE_WINGET_PACKAGE_ID}' is permitted."
        ));
    }

    if in_flight
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        let prerequisites = prereq_fn().await;
        return Ok(NodeWingetActionResult {
            outcome: NodeWingetActionOutcome::Busy,
            exit_code: None,
            before_node_version: prerequisites.node_version.clone(),
            after_node_version: prerequisites.node_version.clone(),
            after_npm_version: prerequisites.npm_version.clone(),
            restart_recommended: false,
            prerequisites,
            detail: Some("Another Node.js WinGet operation is already in progress.".to_string()),
        });
    }
    let _guard = AtomicFlagResetGuard(in_flight);

    let before_prereqs = prereq_fn().await;
    let before_node_version = before_prereqs.node_version.clone();

    if winget_path.is_none() {
        return Ok(NodeWingetActionResult {
            outcome: NodeWingetActionOutcome::Failed,
            exit_code: None,
            before_node_version: before_node_version.clone(),
            after_node_version: before_node_version,
            after_npm_version: before_prereqs.npm_version.clone(),
            restart_recommended: false,
            prerequisites: before_prereqs,
            detail: Some("WinGet is not available on this system.".to_string()),
        });
    }

    // Re-verify existing installation state right before executing install/upgrade
    let preflight_list_args = vec![
        "list".to_string(),
        "--id".to_string(),
        NODE_WINGET_PACKAGE_ID.to_string(),
        "--exact".to_string(),
        "--source".to_string(),
        "winget".to_string(),
        "--accept-source-agreements".to_string(),
        "--disable-interactivity".to_string(),
    ];
    let preflight_list = run_fn(preflight_list_args, NODE_WINGET_CHECK_TIMEOUT)
        .await
        .ok();
    let winget_managed = preflight_list
        .as_ref()
        .filter(|o| !o.timed_out)
        .and_then(|o| parse_winget_list_entry(&o.stdout, NODE_WINGET_PACKAGE_ID))
        .is_some();

    if action == NodeWingetAction::Upgrade && !winget_managed {
        return Ok(NodeWingetActionResult {
            outcome: NodeWingetActionOutcome::UnmanagedInstall,
            exit_code: None,
            before_node_version: before_node_version.clone(),
            after_node_version: before_node_version,
            after_npm_version: before_prereqs.npm_version.clone(),
            restart_recommended: false,
            prerequisites: before_prereqs,
            detail: Some(
                "Existing Node.js installation is not managed as OpenJS.NodeJS.LTS in WinGet."
                    .to_string(),
            ),
        });
    }

    if action == NodeWingetAction::Install && before_prereqs.node_installed && !winget_managed {
        return Ok(NodeWingetActionResult {
            outcome: NodeWingetActionOutcome::UnmanagedInstall,
            exit_code: None,
            before_node_version: before_node_version.clone(),
            after_node_version: before_node_version,
            after_npm_version: before_prereqs.npm_version.clone(),
            restart_recommended: false,
            prerequisites: before_prereqs,
            detail: Some(
                "Node.js is already installed outside WinGet OpenJS.NodeJS.LTS.".to_string(),
            ),
        });
    }

    let subcommand = match action {
        NodeWingetAction::Install => "install",
        NodeWingetAction::Upgrade => "upgrade",
    };
    let action_args = vec![
        subcommand.to_string(),
        "--id".to_string(),
        NODE_WINGET_PACKAGE_ID.to_string(),
        "--exact".to_string(),
        "--source".to_string(),
        "winget".to_string(),
        "--accept-package-agreements".to_string(),
        "--accept-source-agreements".to_string(),
    ];

    let action_out = match run_fn(action_args, NODE_WINGET_ACTION_TIMEOUT).await {
        Ok(out) => out,
        Err(err) => {
            invalidate_node_prereqs_cache();
            let after_prereqs = prereq_fn().await;
            return Ok(NodeWingetActionResult {
                outcome: NodeWingetActionOutcome::Failed,
                exit_code: None,
                before_node_version,
                after_node_version: after_prereqs.node_version.clone(),
                after_npm_version: after_prereqs.npm_version.clone(),
                restart_recommended: false,
                prerequisites: after_prereqs,
                detail: Some(err),
            });
        }
    };

    let (outcome, restart_from_exit_code) =
        classify_winget_action_exit_code(action_out.exit_code, action_out.timed_out, action);

    invalidate_node_prereqs_cache();
    let after_prereqs = prereq_fn().await;
    let fallback_ver = if !after_prereqs.node_installed
        && matches!(
            outcome,
            NodeWingetActionOutcome::Installed | NodeWingetActionOutcome::Upgraded
        ) {
        fallback_node_version_fn().await
    } else {
        None
    };

    let after_node_version = after_prereqs.node_version.clone().or_else(|| fallback_ver.clone());
    let after_npm_version = after_prereqs.npm_version.clone();

    let path_not_reflected = !after_prereqs.node_installed && fallback_ver.is_some();
    let newly_installed =
        !before_prereqs.node_installed && matches!(outcome, NodeWingetActionOutcome::Installed);
    let restart_recommended = restart_from_exit_code || path_not_reflected || newly_installed;

    let detail = match outcome {
        NodeWingetActionOutcome::Installed
        | NodeWingetActionOutcome::Upgraded
        | NodeWingetActionOutcome::AlreadyUpToDate => None,
        _ => sanitize_winget_detail(&action_out),
    };

    Ok(NodeWingetActionResult {
        outcome,
        exit_code: action_out.exit_code,
        before_node_version,
        after_node_version,
        after_npm_version,
        restart_recommended,
        prerequisites: after_prereqs,
        detail,
    })
}

pub(super) async fn query_known_windows_node_fallback_version() -> Option<String> {
    #[cfg(windows)]
    {
        let known = PathBuf::from(r"C:\Program Files\nodejs\node.exe");
        if known.is_file() {
            if let Ok((ver, _)) = query_node_version(&known).await {
                return Some(ver);
            }
        }
        None
    }
    #[cfg(not(windows))]
    {
        None
    }
}

pub async fn check_node_winget_status() -> NodeWingetUpdateInfo {
    let winget_path = resolve_winget_path();
    let winget_clone = winget_path.clone();
    check_node_winget_status_with(
        winget_path.as_deref(),
        || async { get_prerequisites_status_uncached().await },
        move |args, timeout| {
            let p = winget_clone.clone();
            async move {
                let path = p.ok_or_else(|| "WinGet not available".to_string())?;
                run_winget_process(&path, &args, timeout).await
            }
        },
    )
    .await
}

pub async fn run_node_winget_action(
    action: NodeWingetAction,
    package_id: String,
) -> Result<NodeWingetActionResult, String> {
    let winget_path = resolve_winget_path();
    let winget_clone = winget_path.clone();
    run_node_winget_action_with(
        winget_path.as_deref(),
        action,
        &package_id,
        &NODE_NPM_MUTATION_IN_FLIGHT,
        || async { get_prerequisites_status_uncached().await },
        move |args, timeout| {
            let p = winget_clone.clone();
            async move {
                let path = p.ok_or_else(|| "WinGet not available".to_string())?;
                run_winget_process(&path, &args, timeout).await
            }
        },
        || async { query_known_windows_node_fallback_version().await },
    )
    .await
}

// =============================================================================
// npm (`latest` Stable Tag) Check & Compatibility-Gated Upgrade Management
// =============================================================================

pub(super) const NPM_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
pub(super) const NPM_UPGRADE_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NpmUpdateCheckStatus {
    UpToDate,
    UpdateAvailable,
    NodeIncompatible,
    NodeOrNpmMissing,
    CheckFailed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NpmUpdateInfo {
    pub status: NpmUpdateCheckStatus,
    pub installed_version: Option<String>,
    pub latest_version: Option<String>,
    pub required_node_engines: Option<String>,
    pub node_version: Option<String>,
    pub checked_at: Option<String>,
    pub can_upgrade: bool,
    pub error_detail: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NpmUpgradeOutcome {
    Upgraded,
    AlreadyUpToDate,
    NodeIncompatible,
    ElevationRequired,
    Busy,
    Failed,
    OutcomeUnknown,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NpmUpgradeResult {
    pub outcome: NpmUpgradeOutcome,
    pub exit_code: Option<i32>,
    pub before_npm_version: Option<String>,
    pub after_npm_version: Option<String>,
    pub prerequisites: NodePrerequisiteStatus,
    pub detail: Option<String>,
}

pub(super) fn normalize_npm_semver_branch(branch: &str) -> Result<semver::VersionReq, String> {
    let raw_tokens: Vec<&str> = branch.split_whitespace().collect();
    if raw_tokens.is_empty() {
        return Err("Empty semver range branch".to_string());
    }
    let mut merged: Vec<String> = Vec::new();
    let mut idx = 0;
    while idx < raw_tokens.len() {
        let tok = raw_tokens[idx];
        let is_bare_op = matches!(tok, ">=" | "<=" | ">" | "<" | "=" | "^" | "~");
        if is_bare_op && idx + 1 < raw_tokens.len() {
            merged.push(format!("{}{}", tok, raw_tokens[idx + 1]));
            idx += 2;
        } else {
            merged.push(tok.to_string());
            idx += 1;
        }
    }
    let joined = merged.join(", ");
    semver::VersionReq::parse(&joined)
        .map_err(|e| format!("Invalid semver requirement '{joined}': {e}"))
}

pub fn evaluate_npm_node_compatibility(
    node_version: &str,
    engines_node: Option<&str>,
) -> bool {
    let clean_node = node_version.trim().trim_start_matches('v').trim_start_matches('V');
    let Ok(parsed_node) = semver::Version::parse(clean_node) else {
        return false;
    };
    let Some(range_str) = engines_node.map(str::trim).filter(|s| !s.is_empty()) else {
        return false;
    };

    let branches: Vec<&str> = range_str.split("||").collect();
    let mut parsed_branches = Vec::with_capacity(branches.len());
    for branch in branches {
        match normalize_npm_semver_branch(branch) {
            Ok(req) => parsed_branches.push(req),
            Err(_) => return false,
        }
    }
    parsed_branches.iter().any(|req| req.matches(&parsed_node))
}

pub(super) fn parse_npm_latest_metadata(stdout: &str) -> Result<(String, Option<String>), String> {
    let json: serde_json::Value = serde_json::from_str(stdout.trim())
        .map_err(|e| format!("Failed to parse npm metadata JSON: {e}"))?;
    let meta = match &json {
        serde_json::Value::Object(_) => &json,
        serde_json::Value::Array(items) => {
            if items.len() != 1 {
                return Err("npm metadata JSON is missing 'version'.".to_string());
            }
            match &items[0] {
                obj @ serde_json::Value::Object(_) => obj,
                _ => return Err("npm metadata JSON is missing 'version'.".to_string()),
            }
        }
        _ => return Err("npm metadata JSON is missing 'version'.".to_string()),
    };

    let version_raw = meta
        .get("version")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "npm metadata JSON is missing 'version'.".to_string())?;

    let clean_version = version_raw.trim_start_matches('v').trim_start_matches('V');
    semver::Version::parse(clean_version)
        .map_err(|e| format!("Invalid npm version '{version_raw}': {e}"))?;

    let engines_node = meta
        .get("engines")
        .and_then(|e| e.get("node"))
        .and_then(|n| n.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    Ok((clean_version.to_string(), engines_node))
}

pub(super) fn classify_npm_upgrade_failure(
    exit_code: Option<i32>,
    timed_out: bool,
    stdout: &str,
    stderr: &str,
) -> NpmUpgradeOutcome {
    if timed_out || exit_code.is_none() {
        return NpmUpgradeOutcome::OutcomeUnknown;
    }
    let combined = format!("{stderr}\n{stdout}").to_ascii_lowercase();
    if combined.contains("eacces")
        || combined.contains("eperm")
        || combined.contains("access is denied")
        || combined.contains("permission denied")
        || exit_code == Some(WIN32_EXIT_ELEVATION_REQUIRED)
        || exit_code == Some(HRESULT_E_ACCESSDENIED)
    {
        return NpmUpgradeOutcome::ElevationRequired;
    }
    NpmUpgradeOutcome::Failed
}

pub(super) fn sanitize_npm_detail(exit_code: Option<i32>, stdout: &str, stderr: &str) -> Option<String> {
    let text = if !stderr.trim().is_empty() {
        stderr.trim()
    } else {
        stdout.trim()
    };
    if text.is_empty() {
        return exit_code.map(|c| format!("exit code {c}"));
    }
    let summary: String = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(3)
        .collect::<Vec<_>>()
        .join(" | ");
    let truncated: String = summary.chars().take(240).collect();
    if truncated.is_empty() {
        exit_code.map(|c| format!("exit code {c}"))
    } else {
        Some(truncated)
    }
}

pub(super) async fn run_npm_allowlisted_command(
    npm_path: &Path,
    args: &[String],
    timeout: Duration,
) -> Result<WingetCommandOutput, String> {
    let runner = ProcessRunner::new();
    let env_allowlist = get_npm_env_allowlist();
    match runner
        .run_with_stdin_in_environment(
            &npm_path.to_string_lossy(),
            args,
            None,
            None,
            timeout,
            None,
            &env_allowlist,
        )
        .await
    {
        Ok(res) => Ok(WingetCommandOutput {
            exit_code: res.exit_code,
            stdout: res.stdout.text,
            stderr: res.stderr.text,
            timed_out: false,
        }),
        Err(err) => {
            if err.to_ascii_lowercase().contains("timed out") {
                Ok(WingetCommandOutput {
                    exit_code: None,
                    stdout: String::new(),
                    stderr: err,
                    timed_out: true,
                })
            } else {
                Err(err)
            }
        }
    }
}

pub async fn check_npm_latest_status_with<FRun, FutRun, FPrereq, FutPrereq>(
    mut prereq_fn: FPrereq,
    mut run_fn: FRun,
) -> NpmUpdateInfo
where
    FRun: FnMut(PathBuf, Vec<String>, Duration) -> FutRun,
    FutRun: std::future::Future<Output = Result<WingetCommandOutput, String>>,
    FPrereq: FnMut() -> FutPrereq,
    FutPrereq: std::future::Future<Output = NodePrerequisiteStatus>,
{
    let checked_at = Some(chrono::Utc::now().to_rfc3339());
    let prereqs = prereq_fn().await;

    let (Some(node_ver), Some(npm_ver), Some(npm_path_str)) = (
        prereqs.node_version.clone().filter(|_| prereqs.node_installed),
        prereqs.npm_version.clone().filter(|_| prereqs.npm_installed),
        prereqs.npm_path.clone(),
    ) else {
        return NpmUpdateInfo {
            status: NpmUpdateCheckStatus::NodeOrNpmMissing,
            installed_version: prereqs.npm_version,
            latest_version: None,
            required_node_engines: None,
            node_version: prereqs.node_version,
            checked_at,
            can_upgrade: false,
            error_detail: None,
        };
    };

    let args = vec![
        "view".to_string(),
        "npm@latest".to_string(),
        "--json".to_string(),
    ];
    let out = match run_fn(PathBuf::from(npm_path_str), args, NPM_CHECK_TIMEOUT).await {
        Ok(o) => o,
        Err(err) => {
            return NpmUpdateInfo {
                status: NpmUpdateCheckStatus::CheckFailed,
                installed_version: Some(npm_ver),
                latest_version: None,
                required_node_engines: None,
                node_version: Some(node_ver),
                checked_at,
                can_upgrade: false,
                error_detail: Some(err),
            };
        }
    };

    if out.timed_out || out.exit_code != Some(0) {
        return NpmUpdateInfo {
            status: NpmUpdateCheckStatus::CheckFailed,
            installed_version: Some(npm_ver),
            latest_version: None,
            required_node_engines: None,
            node_version: Some(node_ver),
            checked_at,
            can_upgrade: false,
            error_detail: if out.timed_out {
                Some("npm update check timed out.".to_string())
            } else {
                sanitize_npm_detail(out.exit_code, &out.stdout, &out.stderr)
            },
        };
    }

    let (latest_ver, engines_node) = match parse_npm_latest_metadata(&out.stdout) {
        Ok(parsed) => parsed,
        Err(err) => {
            return NpmUpdateInfo {
                status: NpmUpdateCheckStatus::CheckFailed,
                installed_version: Some(npm_ver),
                latest_version: None,
                required_node_engines: None,
                node_version: Some(node_ver),
                checked_at,
                can_upgrade: false,
                error_detail: Some(err),
            };
        }
    };

    if !compare_semver_update(&npm_ver, &latest_ver) {
        return NpmUpdateInfo {
            status: NpmUpdateCheckStatus::UpToDate,
            installed_version: Some(npm_ver),
            latest_version: Some(latest_ver),
            required_node_engines: engines_node,
            node_version: Some(node_ver),
            checked_at,
            can_upgrade: false,
            error_detail: None,
        };
    }

    let compatible = evaluate_npm_node_compatibility(&node_ver, engines_node.as_deref());
    if compatible {
        NpmUpdateInfo {
            status: NpmUpdateCheckStatus::UpdateAvailable,
            installed_version: Some(npm_ver),
            latest_version: Some(latest_ver),
            required_node_engines: engines_node,
            node_version: Some(node_ver),
            checked_at,
            can_upgrade: true,
            error_detail: None,
        }
    } else {
        NpmUpdateInfo {
            status: NpmUpdateCheckStatus::NodeIncompatible,
            installed_version: Some(npm_ver),
            latest_version: Some(latest_ver),
            required_node_engines: engines_node,
            node_version: Some(node_ver),
            checked_at,
            can_upgrade: false,
            error_detail: None,
        }
    }
}

pub async fn run_npm_latest_upgrade_with<FRun, FutRun, FPrereq, FutPrereq>(
    in_flight: &std::sync::atomic::AtomicBool,
    mut prereq_fn: FPrereq,
    mut run_fn: FRun,
) -> NpmUpgradeResult
where
    FRun: FnMut(PathBuf, Vec<String>, Duration) -> FutRun,
    FutRun: std::future::Future<Output = Result<WingetCommandOutput, String>>,
    FPrereq: FnMut() -> FutPrereq,
    FutPrereq: std::future::Future<Output = NodePrerequisiteStatus>,
{
    if in_flight
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        let prerequisites = prereq_fn().await;
        return NpmUpgradeResult {
            outcome: NpmUpgradeOutcome::Busy,
            exit_code: None,
            before_npm_version: prerequisites.npm_version.clone(),
            after_npm_version: prerequisites.npm_version.clone(),
            prerequisites,
            detail: Some("Another Node.js or npm operation is already in progress.".to_string()),
        };
    }
    let _guard = AtomicFlagResetGuard(in_flight);

    // Pre-execution re-verification: never run npm install -g npm@latest unless UpdateAvailable
    let check_info = check_npm_latest_status_with(&mut prereq_fn, &mut run_fn).await;
    let before_prereqs = prereq_fn().await;
    let before_npm_version = before_prereqs.npm_version.clone();

    match check_info.status {
        NpmUpdateCheckStatus::UpToDate => {
            return NpmUpgradeResult {
                outcome: NpmUpgradeOutcome::AlreadyUpToDate,
                exit_code: None,
                before_npm_version: before_npm_version.clone(),
                after_npm_version: before_npm_version,
                prerequisites: before_prereqs,
                detail: None,
            };
        }
        NpmUpdateCheckStatus::NodeIncompatible => {
            return NpmUpgradeResult {
                outcome: NpmUpgradeOutcome::NodeIncompatible,
                exit_code: None,
                before_npm_version: before_npm_version.clone(),
                after_npm_version: before_npm_version,
                prerequisites: before_prereqs,
                detail: check_info.required_node_engines.map(|req| {
                    format!("Installed Node.js does not satisfy npm@latest engines.node ({req}).")
                }),
            };
        }
        NpmUpdateCheckStatus::NodeOrNpmMissing | NpmUpdateCheckStatus::CheckFailed => {
            return NpmUpgradeResult {
                outcome: NpmUpgradeOutcome::Failed,
                exit_code: None,
                before_npm_version: before_npm_version.clone(),
                after_npm_version: before_npm_version,
                prerequisites: before_prereqs,
                detail: check_info
                    .error_detail
                    .or_else(|| Some("Node.js or npm is missing.".to_string())),
            };
        }
        NpmUpdateCheckStatus::UpdateAvailable => {}
    }

    let Some(npm_path_str) = before_prereqs.npm_path.clone() else {
        return NpmUpgradeResult {
            outcome: NpmUpgradeOutcome::Failed,
            exit_code: None,
            before_npm_version: before_npm_version.clone(),
            after_npm_version: before_npm_version,
            prerequisites: before_prereqs,
            detail: Some("npm executable path not found.".to_string()),
        };
    };

    let install_args = vec![
        "install".to_string(),
        "-g".to_string(),
        "npm@latest".to_string(),
    ];
    let out = match run_fn(PathBuf::from(npm_path_str), install_args, NPM_UPGRADE_TIMEOUT).await {
        Ok(o) => o,
        Err(err) => {
            invalidate_node_prereqs_cache();
            let after_prereqs = prereq_fn().await;
            return NpmUpgradeResult {
                outcome: NpmUpgradeOutcome::Failed,
                exit_code: None,
                before_npm_version,
                after_npm_version: after_prereqs.npm_version.clone(),
                prerequisites: after_prereqs,
                detail: Some(err),
            };
        }
    };

    invalidate_node_prereqs_cache();
    let after_prereqs = prereq_fn().await;
    let after_npm_version = after_prereqs.npm_version.clone();

    if out.timed_out || out.exit_code.is_none() {
        return NpmUpgradeResult {
            outcome: NpmUpgradeOutcome::OutcomeUnknown,
            exit_code: out.exit_code,
            before_npm_version,
            after_npm_version,
            prerequisites: after_prereqs,
            detail: sanitize_npm_detail(out.exit_code, &out.stdout, &out.stderr)
                .or_else(|| Some("npm upgrade timed out.".to_string())),
        };
    }

    if out.exit_code == Some(0) {
        if after_prereqs.npm_installed && after_npm_version.is_some() {
            return NpmUpgradeResult {
                outcome: NpmUpgradeOutcome::Upgraded,
                exit_code: out.exit_code,
                before_npm_version,
                after_npm_version,
                prerequisites: after_prereqs,
                detail: None,
            };
        }
        return NpmUpgradeResult {
            outcome: NpmUpgradeOutcome::OutcomeUnknown,
            exit_code: out.exit_code,
            before_npm_version,
            after_npm_version,
            prerequisites: after_prereqs,
            detail: Some(
                "npm upgrade exited 0, but post-upgrade npm version could not be confirmed."
                    .to_string(),
            ),
        };
    }

    let outcome = classify_npm_upgrade_failure(out.exit_code, out.timed_out, &out.stdout, &out.stderr);
    NpmUpgradeResult {
        outcome,
        exit_code: out.exit_code,
        before_npm_version,
        after_npm_version,
        prerequisites: after_prereqs,
        detail: sanitize_npm_detail(out.exit_code, &out.stdout, &out.stderr),
    }
}

pub async fn check_npm_latest_status() -> NpmUpdateInfo {
    check_npm_latest_status_with(
        || async { get_prerequisites_status_uncached().await },
        |npm_path, args, timeout| async move {
            run_npm_allowlisted_command(&npm_path, &args, timeout).await
        },
    )
    .await
}

pub async fn run_npm_latest_upgrade() -> NpmUpgradeResult {
    run_npm_latest_upgrade_with(
        &NODE_NPM_MUTATION_IN_FLIGHT,
        || async { get_prerequisites_status_uncached().await },
        |npm_path, args, timeout| async move {
            run_npm_allowlisted_command(&npm_path, &args, timeout).await
        },
    )
    .await
}

