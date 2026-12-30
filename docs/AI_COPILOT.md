# Weather AI Copilot 工作空间架构与安全规范（AI_COPILOT.md）

> **模块归属**：Weather `v1.5.0`（智能化升级）→ `v2.0.0`（全局侧边栏整合）  
> **核心代码**：`src-tauri/src/services/ai_copilot.rs`、`src-tauri/src/providers/ai.rs`、`src-tauri/src/services/rule_engine.rs`、`src-tauri/src/services/secrets.rs`  
> **持久化表**：`ai_conversations`、`ai_messages`、`ai_contexts`、`ai_action_logs`

---

## 一、独立侧边栏工作空间架构

在 `v1.0.0` 中，AI 助手是一个独立标签页；从 `v1.5.0` 起，Weather 将其演进为**全局可随时呼出的独立 AI Copilot 侧边栏工作空间**（状态由 `useV2Store.ts` 中的 `copilotSidebarOpen` 控制）。用户在查看雷达、规划旅行、核对天气日历或评估多模型可信度时，无需切换页面即可呼出 Copilot 侧边栏进行上下文追问。

```mermaid
flowchart TD
    UI["全局 AI Copilot 侧边栏\n(Briefing 简报 + 主动洞察卡片 + 多轮对话 + 行动日志)"]
    UI -->|get_copilot_briefing| Brief["ai_copilot::build_copilot_briefing\n(纯本地计算, 零 Token 消耗)"]
    UI -->|ask_ai_assistant| Ask["AI 编排入口\n构建 WeatherContextSnapshot"]

    Brief --> Ins["generate_proactive_insights\n输入: 天气实况 + 生效预警 + 今日日程 + 6维生活指数"]
    Brief --> CredCheck["secrets::has_ai_api_key()\n决定 mode = ai_api / local_rule_engine"]

    Ask --> Snap["写入上下文快照 ai_contexts\n(schema_version = 2.0)"]
    Ask --> KeyRead["读取 Windows 凭据管理器\ncom.weather.desktop / ai_api_key"]

    KeyRead -->|存在有效 Key| Remote["AiProvider::chat_with_context\nPOST /chat/completions (Bearer Auth)"]
    Remote -->|成功| AuditOk["写入 ai_messages + ai_action_logs\n(mode=ai_api, status=success, latency_ms)"]
    Remote -->|网络超时/401/429/5xx| LocalFB["平滑降级至本地规则引擎\nrule_engine::generate_local_advice"]
    KeyRead -->|未配置 Key| LocalFB

    LocalFB --> AuditFB["写入 ai_messages + ai_action_logs\n(mode=local_rule_engine, status=fallback/success)"]
```

---

## 二、接地上下文注入与快照审计（`ai_contexts`）

Weather 坚持 **「Grounded Only（仅基于真实观测与预报数据推理）」** 原则，绝不允许大模型凭空捏造气象读数。

### 1. 上下文数据结构（`WeatherContextSnapshot`）

每次发起对话时，Rust 后端自动聚合当前真实本地状态组装结构化上下文：
- `primaryCity`：当前城市元数据（中英文名称、经纬度、时区）；
- `weather`：当前城市 `WeatherBundle`（实况 15 项字段、未来逐小时预报、16 天逐日预报、空气质量 AQI/PM2.5）；
- `activeAlerts`：当前城市生效气象预警列表；
- `comparisonCities`：多城市对比时的其他收藏城市实时天气包；
- `historicalDays` / `localRecords`：历史查询时的 Open-Meteo 历史再分析数据与本地运行期实况记录（严格分字段注入）；
- `temperatureUnit` / `windSpeedUnit`：用户单位偏好（系统提示词明确告知原始 JSON 单位为 `°C`、`km/h`、`m`，要求按用户偏好准确换算）。

### 2. Token 预算裁剪策略（`compact_context_for_prompt`）

为防止长上下文挤占模型窗口或造成高额 Token 费用，`providers/ai.rs` 在注入前执行无损关键信息裁剪：
- 主城市逐小时预报：从当前本地小时起最多保留 **`36` 个点**（`MAX_PRIMARY_HOURLY_POINTS = 36`）；
- 对比城市逐小时预报：每城最多保留 **`12` 个点**（`MAX_COMPARE_HOURLY_POINTS = 12`）；
- 历史再分析数据：最多保留最近 **`60` 天**（`MAX_HISTORICAL_DAYS = 60`）；
- 本地运行期记录：最多保留最近 **`30` 条**（`MAX_LOCAL_RECORDS = 30`）；
- 多轮对话历史：仅截取最近 **`8` 条** 有效 `user` / `assistant` 消息（`MAX_HISTORY_MESSAGES = 8`），过滤外部伪造的 `system` 角色。

### 3. 防幻觉系统提示词约束与 `ai_contexts` 持久化

System Prompt 明确约束模型：
1. 严格仅引用 JSON 中真实数值，**绝对禁止编造或臆测**任何温度、降水概率、AQI、能见度、预警或历史数值；
2. 若 `weather` 为 `null` 或任意子字段缺失/为空数组，必须**诚实告知用户缺少该项真实数据**并建议刷新；
3. 回答历史天气时必须明确区分 `historicalDays`（Open-Meteo 再分析）与 `localRecords`（本机实况缓存）。

每次请求生成的上下文快照同步写入 SQLite `ai_contexts`（`context_type = "copilot_snapshot"`、`schema_version = "2.0"`、`context_json`），支撑事后排障与回答溯源。

---

## 三、主动天气洞察生成引擎（`generate_proactive_insights`）

打开 Copilot 侧边栏时，`get_copilot_briefing(cityId)` 在本地 Rust 层毫秒级生成主动洞察卡片，**不调用外部付费 LLM API**（零后台 Token 消耗、离线亦可用、绝无幻觉）。

### 确定性洞察规则与严重度优先级（`warning` → `advisory` → `info`）

| 优先级 | 触发条件（严格基于真实数据） | 严重度 | 关联意图 (`intent`) | 卡片行为 |
| :---: | --- | :---: | :---: | --- |
| 1 | 当前存在生效官方气象预警（按 `extreme → severe → moderate → minor` 排序，最多展示 3 条） | `warning` | `commute` | 展示标题、区域与官方防御指引，附带防灾通勤追问词 |
| 2 | 未来 12 小时最高降水概率 `≥ 50%`；或实时降水/降雪 > 0 / WMO 雨雪雷暴码 | `advisory` | `rain_risk` | 标注峰值本地小时与预计 12h 累计降水量（mm） |
| 3 | 今日高低温差 `≥ 10.0°C` | `advisory` | `clothing` | 提醒洋葱式分层穿搭 |
| 4 | 最低/实测/体感温度 `≤ 0°C`（`≤ -10°C` 升级为 `warning`）；或最高/实测/体感温度 `≥ 33°C`（`≥ 37°C` 升级为 `warning`） | `advisory` / `warning` | `clothing` | 冰冻防寒防滑或高温防暑补水健康提醒 |
| 5 | `max(US AQI, EU AQI) > 100`（`> 150` 升级为 `warning`） | `advisory` / `warning` | `exercise` | 展示 AQI 与 PM2.5 读数，提示减少户外高强度运动 |
| 6 | 当前或当日 UV 指数 `≥ 6.0` | `advisory` | `exercise` | 提醒 10:00~16:00 防晒措施 |
| 7 | 今日关联天气日历中存在 `risk_level = high`（`warning`）或 `medium`（`advisory`）的日程（最多 3 条） | `warning` / `advisory` | `commute` | 直接引用日程标题、地点、开始时间及风险评估摘要 |
| 8 | 6 维生活指数中存在评分 `< 50` 的低分维度 | `advisory` | 对应维度意图 | 提示最低分维度及并发低分项 |
| 9 | 当 `bundle == None` 时生成「尚未加载实时天气」诚实提示；若无任何风险且实况正常，生成「天气宜人 + 黄金时段摄影参考」正向卡片 | `info` | `summary` | 引导刷新数据或推荐黄金时段户外活动 |

每张卡片均携带精确的 `dataSource` 标识与可直接点击发送的 `suggestedPrompt`。

---

## 四、BYOK OpenAI 兼容协议与多服务商适配

- **协议标准**：遵循 OpenAI Chat Completions 规范（`POST {base_url}/chat/completions`，`Authorization: Bearer <API_KEY>`）。
- **URL 归一化与校验**：`build_chat_completions_url` 自动剔除尾部多余斜杠并补全 `/chat/completions`，严格要求以 `http://` 或 `https://` 开头、主机非空且不包含空白字符。
- **兼容性**：原生支持 OpenAI（GPT-4o / 4o-mini）、DeepSeek、通义千问（DashScope 兼容模式）、硅基流动、OpenRouter 以及本地私有部署的 **Ollama / LM Studio**，同时兼容字符串型与多段数组型（`content: [{ text }]`）响应体。
- **超时与参数护栏**：单次请求超时 30 秒（`REQUEST_TIMEOUT_SECS = 30`）；`temperature` 自动钳制在 `[0.0, 2.0]` 区间，无效浮点回退至 `0.4`。
- **友好错误与密钥脱敏**：
  - HTTP `401` / `403` / `404` / `429` / `5xx` 及网络超时/连接拒绝均映射为清晰中文故障提示；
  - 所有错误详情、响应回显与日志路径在返回前强制执行 `redact_secret(msg, api_key)`，将可能被上游反射的原始密钥替换为 `[REDACTED]`。

---

## 五、Windows 凭据管理器安全机制（`secrets.rs`）

1. **存储介质**：基于 `keyring 3`（启用 `windows-native` 特性）调用 Windows 原生凭据管理器（Credential Manager），底层由当前登录 Windows 用户的 **DPAPI（Data Protection API）** 加密保护。
2. **凭据定位**：固定服务名为 `com.weather.desktop`，账户名为 `ai_api_key`。
3. **零明文落库与零前端暴露**：
   - SQLite `user_settings` 仅保存非敏感字段（`ai_base_url`、`ai_model`、`ai_temperature`），**绝对不存储 API Key**；
   - 前端 `get_ai_config()` 返回的 DTO 仅包含布尔状态 `hasApiKey: boolean`，WebView 永远无法读取原始密钥字符串；
   - 保存空白 Key 自动触发 `clear_ai_api_key()` 清除系统凭据条目；
   - `map_keyring_error` 显式屏蔽底层 `keyring::Error::BadEncoding(Vec<u8>)` 中的字节内容，确保即使凭据损坏也不会在错误消息或日志中泄漏密钥片段。

---

## 六、本地规则引擎降级策略（`rule_engine.rs` & 生活建议降级）

Weather 保证**在完全不配置 API Key、离线断网、额度耗尽（HTTP 429）或上游服务异常时，AI Copilot 与生活建议功能仍 100% 可用**。

### 1. 9 场景本地规则引擎（`RuleIntent`）
当无法调用远程模型时，自动平滑回退至 `rule_engine::generate_local_advice`，按中英文关键词与显式意图识别 9 类场景：
- `Summary`（今日天气总结）、`Clothing`（穿衣建议）、`Commute`（出行建议）、`Exercise`（户外运动建议）、`Laundry`（洗晒建议）、`RainRisk`（降雨风险分析）、`Compare`（多城市天气比较）、`Travel`（未来 7 天旅行规划）、`History`（历史天气查询，严格区分再分析与本地记录）。
- 回复顶部强制附带透明标识：
  > `【本地规则引擎模式】基于当前真实天气数据生成（未调用外部 AI 模型）。`
- 若当前尚未加载实况天气（`weather == None`），诚实返回缺数提示并引导刷新，绝不编造内容。

### 2. 生活建议 AI 解读降级（`lifestyle_engine::enrich_with_ai_if_requested`）
当用户在生活建议页请求 AI 深度解读时：
- 有 Key 且上游返回合法 JSON（按 `clothing/exercise/commute/laundry/photography/outdoor` 解析）→ 写入自然语言解读并返回 `aiMode = "ai_api"`；
- 无 Key、超时或返回不可解析文本 → 自动为每一维度生成引用真实 `evidence[]` 数值的 `【本地规则解读】...` 并返回 `aiMode = "local_rule_engine"`。

---

## 七、AI 行动审计日志（`ai_action_logs`）

每次 AI Copilot 请求（无论成功走外部模型、自动降级本地规则引擎或发生异常）均记录一条结构化审计日志：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `conversation_id` / `city_id` | `INTEGER` | 关联会话与城市（删除会话时 `ON DELETE SET NULL` 保留审计轨迹） |
| `intent` | `TEXT` | 识别出的场景意图（如 `summary`, `rain_risk`, `clothing`, `commute`） |
| `mode` | `TEXT` | 实际执行模式：`ai_api` 或 `local_rule_engine` |
| `status` | `TEXT` | 执行结果：`success`、`fallback`（上游失败后自动降级成功）、`error` |
| `latency_ms` | `INTEGER` | 端到端耗时（毫秒） |
| `summary` | `TEXT` | 精简执行摘要（不含敏感密钥） |
| `data_source` | `TEXT` | 数据来源标识（默认 `ai_copilot`） |
| `created_at` | `TEXT` | RFC 3339 时间戳（按时间倒序建索引 `idx_ai_action_logs_created`） |

---

## 八、关键架构决策说明

1. **为什么主动洞察采用确定性本地规则而非后台轮询调用 LLM？**  
   后台自动调用用户的 BYOK API 会在用户无感知情况下持续消耗余额并引入幻觉风险；基于实测数值、预警与日历风险的本地确定性规则既实现了毫秒级零成本主动提醒，又保证每一条洞察都可 100% 溯源。
2. **为什么选择 Windows 凭据管理器而非自行加密存 SQLite？**  
   在本地 SQLite 中自行加密必须将对称密钥硬编码在二进制中（易被逆向提取）或要求用户每次启动输主密码（严重破坏桌面小组件无感体验）；Windows 凭据管理器依托系统 DPAPI 绑定当前 OS 用户账户，兼顾高安全性与零额外密码负担。
