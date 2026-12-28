//! Host adapter for `cli_tools` in ASR Composer.

use std::path::PathBuf;

pub(super) use crate::process_runner::ProcessRunner;

pub(super) fn format_exit_code_diagnostic(exit_code: Option<i32>) -> String {
    crate::process_runner::format_exit_code_diagnostic(exit_code)
}

pub(super) fn is_dll_initialization_failure(exit_code: Option<i32>) -> bool {
    crate::process_runner::is_dll_initialization_failure(exit_code)
}

pub(super) fn user_data_dir() -> PathBuf {
    directories::ProjectDirs::from("com", "asr-composer", "ASR Composer")
        .map(|dirs| dirs.data_local_dir().to_path_buf())
        .or_else(|| {
            directories::BaseDirs::new().map(|base| base.data_local_dir().join("asr-composer"))
        })
        .unwrap_or_else(|| PathBuf::from("."))
}

pub(super) fn resolve_codex_home() -> Result<PathBuf, String> {
    std::env::var_os("CODEX_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| directories::BaseDirs::new().map(|base| base.home_dir().join(".codex")))
        .ok_or_else(|| "CODEX_HOME not found".to_string())
}

pub(super) fn resolve_api_key_env_var(name: &str) -> Option<String> {
    if name.trim().is_empty() {
        return None;
    }
    if let Ok(val) = std::env::var(name) {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(val) = crate::read_macos_keychain_env_var(name) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                std::env::set_var(name, trimmed);
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
pub(super) fn persist_macos_keychain_env_var(name: &str, value: &str) -> Result<(), String> {
    crate::persist_macos_keychain_env_var(name, value)
}

pub(super) fn redact_secrets(text: &str) -> String {
    crate::process_runner::SecretRedactor::new().redact_secrets(text)
}
