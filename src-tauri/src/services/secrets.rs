use keyring::Entry;

use crate::error::{AppError, AppResult};

const KEYRING_SERVICE: &str = "com.weather.desktop";
const AI_API_KEY_ACCOUNT: &str = "ai_api_key";

fn ai_api_key_entry() -> AppResult<Entry> {
    Entry::new(KEYRING_SERVICE, AI_API_KEY_ACCOUNT)
        .map_err(|err| map_keyring_error("初始化系统凭据管理器失败", &err))
}

fn map_keyring_error(context: &str, err: &keyring::Error) -> AppError {
    let detail = match err {
        keyring::Error::NoEntry => "未找到对应凭据条目".to_string(),
        keyring::Error::Ambiguous(_) => "系统凭据管理器中存在重复条目".to_string(),
        keyring::Error::TooLong(..) => "凭据内容超出 Windows 凭据管理器允许的最大长度".to_string(),
        keyring::Error::Invalid(..) => "凭据参数无效，无法写入系统凭据管理器".to_string(),
        keyring::Error::BadEncoding(_) => "系统凭据编码格式异常，无法解析".to_string(),
        keyring::Error::NoStorageAccess(_) => "当前无法访问 Windows 凭据管理器存储".to_string(),
        keyring::Error::PlatformFailure(_) => "Windows 凭据管理器底层调用失败".to_string(),
        _ => "系统安全凭据服务发生未知错误".to_string(),
    };
    AppError::Keyring(format!("{context}: {detail}"))
}

/// Saves the AI API key securely in Windows Credential Manager.
/// Trims surrounding whitespace; if the trimmed key is empty, clears any stored key instead.
pub fn save_ai_api_key(key: &str) -> AppResult<()> {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return clear_ai_api_key();
    }

    let entry = ai_api_key_entry()?;
    entry
        .set_password(trimmed)
        .map_err(|err| map_keyring_error("保存 API Key 失败", &err))
}

/// Retrieves the stored AI API key from Windows Credential Manager.
/// Returns `Ok(None)` when no credential entry exists. Never panics and never logs the key.
pub fn get_ai_api_key() -> AppResult<Option<String>> {
    let entry = ai_api_key_entry()?;
    match entry.get_password() {
        Ok(secret) => {
            let trimmed = secret.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed.to_string()))
            }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(err) => Err(map_keyring_error("读取 API Key 失败", &err)),
    }
}

/// Deletes the stored AI API key from Windows Credential Manager.
/// Treats `keyring::Error::NoEntry` as `Ok(())`.
pub fn clear_ai_api_key() -> AppResult<()> {
    let entry = ai_api_key_entry()?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(err) => Err(map_keyring_error("清除 API Key 失败", &err)),
    }
}

/// Returns `true` if a non-empty AI API key is currently stored in Windows Credential Manager.
pub fn has_ai_api_key() -> bool {
    matches!(get_ai_api_key(), Ok(Some(ref key)) if !key.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bad_encoding_error_never_leaks_secret_bytes() {
        let fake_secret = b"sk-super-secret-do-not-leak-12345".to_vec();
        let err = keyring::Error::BadEncoding(fake_secret);
        let mapped = map_keyring_error("读取 API Key 失败", &err);
        let msg = mapped.to_string();
        assert!(!msg.contains("sk-super-secret"));
        assert!(!msg.contains("12345"));
        assert!(msg.contains("读取 API Key 失败"));
    }

    #[test]
    fn no_entry_error_maps_cleanly() {
        let mapped = map_keyring_error("测试", &keyring::Error::NoEntry);
        assert!(mapped.to_string().contains("未找到对应凭据条目"));
    }
}
