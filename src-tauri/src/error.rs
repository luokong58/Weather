use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("数据库错误: {0}")]
    Database(#[from] rusqlite::Error),

    #[error("网络请求失败: {0}")]
    Network(#[from] reqwest::Error),

    #[error("数据解析失败: {0}")]
    Serialization(#[from] serde_json::Error),

    #[error("文件系统错误: {0}")]
    Io(#[from] std::io::Error),

    #[error("安全凭据存储错误: {0}")]
    Keyring(String),

    #[error("定位服务不可用: {0}")]
    Location(String),

    #[error("参数无效: {0}")]
    Validation(String),

    #[error("外部服务暂不可用: {0}")]
    ExternalService(String),

    #[error("资源未找到: {0}")]
    NotFound(String),

    #[error("窗口操作错误: {0}")]
    Window(String),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorPayload {
    pub code: String,
    pub message: String,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let code = match self {
            AppError::Database(_) => "DATABASE_ERROR",
            AppError::Network(_) => "NETWORK_ERROR",
            AppError::Serialization(_) => "SERIALIZATION_ERROR",
            AppError::Io(_) => "IO_ERROR",
            AppError::Keyring(_) => "KEYRING_ERROR",
            AppError::Location(_) => "LOCATION_ERROR",
            AppError::Validation(_) => "VALIDATION_ERROR",
            AppError::ExternalService(_) => "EXTERNAL_SERVICE_ERROR",
            AppError::NotFound(_) => "NOT_FOUND",
            AppError::Window(_) => "WINDOW_ERROR",
        };
        let payload = ErrorPayload {
            code: code.to_string(),
            message: self.to_string(),
        };
        payload.serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
