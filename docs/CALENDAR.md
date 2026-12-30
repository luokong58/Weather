# Weather Calendar 与最小权限只读日历连接器设计（CALENDAR.md）

> **模块归属**：Weather `v1.5.0`（核心日历与 ICS 解析）→ `v2.0.0`（外部只读日历连接器与撤销机制）  
> **核心代码**：`src-tauri/src/services/calendar_service.rs`、`src-tauri/src/database/v2.rs`  
> **持久化表**：`calendar_sources`、`calendar_events`、`calendar_weather_links`（`002_v150_intelligence.sql`）  
> **IPC 接口域**：`src/services/ipcV2.ts`（9 个强类型命令）

---

## 一、月 / 周 / 日三视图天气日历设计

**Weather Calendar** 将用户的日程安排与城市级真实气象预报有机结合，提供统一的月（Month）、周（Week）、日（Day）三视图体验，帮助用户在排程前直观识别降雨、大风、雷暴或极端温度对出行与户外活动的干扰。

### 1. 三视图交互布局

| 视图模式 | 核心展示内容 | 气象信息叠加方式 |
| --- | --- | --- |
| **月视图（Month）** | 标准 7 列日历网格，按日展示事件胶囊条与来源色标 | 16 天预报窗口内的日期格右上角展示 WMO 图标与高低温；存在中高风险日程时高亮红/琥珀风险圆点 |
| **周视图（Week）** | 连续 7 天时间轴列视图，支持全天条与分时事件块 | 顶部每日预报条 + 48 小时内定时事件直接挂载逐小时预报温度与降水概率微章 |
| **日视图（Day）** | 单日详尽日程时间线 + 选中事件详情侧栏 | 每条日程展示完整的 `CalendarWeatherLink` 风险评估卡（风险等级、逐小时/每日粒度、预计气温、降水概率、风速、中文行动建议）及「问 AI Copilot」一键备选方案按钮 |

### 2. 本地日历与外部只读源共存模型

- 初始化迁移时自动幂等创建默认本地源：`本地天气日程`（`provider = "local"`, `auth_status = "connected"`），支持直接在应用内新增与删除本地日程（`add_calendar_event` / `delete_calendar_event`）。
- 外部日历源（`ics` / `outlook` / `google`）仅负责单向拉取同步到本地 `calendar_events` 表（以 `(source_id, external_uid)` 唯一索引幂等 Upsert），绝不反向写回远端日历。

---

## 二、RFC 5545 ICS 解析器与容错机制（`parse_ics`）

外部日历导出与订阅链接在真实世界中格式参差不齐（含长行折叠、Windows 私有厂商时区名、缺失 `UID`、夏令时跳变边缘值或嵌套 `VALARM`）。`calendar_service::parse_ics` 严格遵循 RFC 5545 规范并针对健壮性做了全面加固：

### 1. 解析流水线

```mermaid
flowchart LR
    Raw["原始 ICS 文本\n(体积上限 10 MiB)"] --> Unfold["1. 去除 UTF-8 BOM\n展开折行 (CRLF/LF + 空格/Tab)"]
    Unfold --> Split["2. 引号感知行拆分\n属性名 + 参数列表 + 属性值"]
    Split --> Stack["3. 组件栈解析\nVCALENDAR / VEVENT\n安全忽略 VALARM & VTIMEZONE 子块"]
    Stack --> Time["4. 时区与时间归一化\nUTC / IANA / Windows TZ / DST / VALUE=DATE / DURATION"]
    Time --> Final["5. 单条容错落地\n缺失 UID 生成 FNV-1a 确定性 ID\n异常 VEVENT 隔离跳过并记入 warnings"]
```

### 2. 关键标准兼容细节
- **文本反转义**：完整处理 RFC 5545 转义序列（`\n`/`\N` → 换行、`\,` → `,`、`\;` → `;`、`\\` → `\`）。
- **全天事件与时长**：支持 `VALUE=DATE`、`YYYYMMDD`、`YYYY-MM-DD` 全天日程；缺失 `DTEND` 时优先按 `DURATION`（如 `PT1H30M`、`P1D`、`P2W`）推算结束时间，仍缺失则全天默认次日、定时默认等于开始时间。
- **时区映射与夏令时（RFC 5545 §3.3.5）**：
  - 原生支持标准 IANA `TZID`（基于 `chrono-tz`）及日历级 `X-WR-TIMEZONE`；
  - 自动剥离第三方客户端厂商前缀（如 `/freeassociation.sourceforge.net/Tzfile/America/New_York`）；
  - 内置常见 Outlook Windows 时区名映射表（如 `China Standard Time → Asia/Shanghai`、`Eastern Standard Time → America/New_York`、`Tokyo Standard Time → Asia/Tokyo`、`GMT Standard Time → Europe/London` 等）；
  - **夏令时边界**：秋季回拨重复时刻取最早发生时刻；春季前拨不存在的跳变空档自动向后顺延至首个有效本地时刻并写入 `warnings`。
- **确定性兜底 UID**：若第三方 ICS 遗漏 `UID` 字段，基于 `title|start_at|end_at|location` 计算双种子 64 位 FNV-1a 哈希生成 `ics-auto-{32位十六进制}`，确保重复导入同一文件时幂等更新而非产生重复日程。

### 3. 容错与安全防护护栏
- **结构硬校验**：若文本为空或完全缺少 `VCALENDAR` / `VEVENT` 结构，返回明确校验错误 `无效的 ICS 日历格式：未检测到 VCALENDAR / VEVENT 结构`。
- **单条隔离不崩溃**：单条 `VEVENT` 若缺少 `DTSTART`、时间不可解析或未正常闭合 `END:VEVENT`，仅跳过该条并向 `IcsImportResult.warnings` 追加人类可读中文告警，其余合法日程照常导入成功，绝不 `panic`。
- **网络与体积限制**：远程同步固定超时 12 秒（`CALENDAR_REQUEST_TIMEOUT_SECS = 12`），在响应头 `Content-Length` 与实际字节读取两处双重限制最大体积 **10 MiB**（`MAX_ICS_PAYLOAD_BYTES`），防范超大恶意文件导致内存耗尽。

---

## 三、日程天气风险评估引擎（`calendar_weather_links`）

同步或加载日程时，`evaluate_event_weather(event, bundle)` 自动将日程时间换算到目标预报城市的本地时区（`bundle.timezone` 或 `bundle.utc_offset_seconds`），并按精度递减策略匹配真实预报数据：

### 1. 三级预报匹配与诚实边界策略
1. **逐小时预报匹配（48 小时内定时事件）**：非全天日程且落在 `bundle.hourly` 窗口内时，按目标城市 `(local_date, local_hour)` 精确匹配逐小时预报，生成 `【风险等级 · 逐小时预报】` 评估。
2. **逐日预报匹配（全天事件或 48 小时 ~ 16 天内事件）**：按 `local_date` 匹配 `bundle.daily`（16 天预报），以当日高低温均值作为 `temp_expected`，生成 `【风险等级 · 每日预报】` 评估。
3. **超出预报窗口（早于今天或晚于 +15 天）**：绝不猜测或外推风险，诚实写入 `risk_level = "unknown"`：
   - 过去日期：引导前往「天气时光机」查看历史天气实况；
   - 超出 16 天未来日期：返回 `超出 16 天可靠预报窗口，暂无法评估具体天气风险`。

### 2. 四级气象风险判定阈值（`classify_risk_level`）

| 风险等级 (`risk_level`) | 触发判定条件（满足任意一项即命中） | 典型中文行动提示 |
| :---: | --- | --- |
| **`high`（高风险）** | 降水概率 `≥ 70%`；或风速 `≥ 40 km/h`；或高危 WMO 天气码（大雨 `65`、冻雨 `66/67`、大雪 `75`、暴雨阵雨 `82`、强阵雪 `86`、雷暴 `≥ 95`）；或低温 `< -10°C`；或高温 `> 37°C` | 警惕雷暴大风/强降水/极端寒暑，建议取消或改期户外活动并预留通勤余量 |
| **`medium`（中风险）** | 降水概率 `≥ 40%`；或风速 `≥ 28 km/h`；或降水 WMO 码（`≥ 51`）；或低温 `< 0°C`；或高温 `> 33°C` | 存在降水或偏强风力/高低温影响，建议携带雨具、防风外套或注意防晒保暖 |
| **`low`（低风险）** | 处于 16 天预报窗口内且未命中上述任一中高风险阈值 | 天气条件总体平稳，适宜按计划出行 |
| **`unknown`（未知风险）** | 超出 16 天可靠预报窗口、历史过去日期或时间格式无法识别 | 诚实提示暂无法评估具体天气风险 |

评估结果落地 `calendar_weather_links` 表（与 `calendar_events` 1:1 关联，事件删除时 `ON DELETE CASCADE`），并直接被 **AI Copilot** 读取用于生成当日高风险日程主动提醒。

---

## 四、最小权限只读外部日历连接器与安全决策说明

### 1. 支持的连接器类型

| `provider` | 连接方式 | 获取指引 |
| --- | --- | --- |
| `ics` | 标准只读 HTTPS `.ics` 订阅 URL，或本地直接粘贴/导入 `.ics` 文件文本（`import_ics_content`） | 任意支持 RFC 5545 的日历服务（Apple iCloud 公开只读链接、Nextcloud、飞书/钉钉只读订阅等） |
| `outlook` | Microsoft Outlook 网页版「设置 → 日历 → 共享日历 → 发布日历」生成的**只读 `.ics` 链接** | 零写入权限，不触碰邮箱与写入 API |
| `google` | Google 日历「设置 → 集成日历」中的**「iCal 格式的私密地址 (.ics)」** | 零写入权限，随时可在 Google 后台重置私密地址作废 |

### 2. URL 协议与合法性校验（`validate_source_url`）
- 仅允许 `http://` 与 `https://` 协议且必须包含有效主机名；
- 若用户误粘贴 `webcal://` 或 `webcals://`，系统返回友好引导提示将其替换为 `https://` 后重试；
- 若链接为空，按 `outlook` / `google` / `ics` 返回对应平台的只读链接配置指引。

### 3. 核心架构决策：为什么坚持零写入只读范围（Zero Write Scope Rationale）

1. **最小权限原则（Principle of Least Privilege）**：天气日历的业务本质是「读取事件时间与地点 → 叠加气象风险提示」，应用在任何场景下都不需要修改、创建或删除用户云端日历中的任何会议或邀请。申请写权限（如 Microsoft Graph `Calendars.ReadWrite` 或 Google `calendar.events`）违背最小权限原则。
2. **消除不可逆数据损坏风险**：外部日历承载用户的核心工作与个人排程；一旦出现解析边界异常或同步冲突，具备写权限的客户端存在误删会议、群发取消邮件等高危副作用。只读架构从根源上保证**零反向污染**。
3. **免除中心化 OAuth 密钥托管风险**：纯本地桌面端开源/分发架构若强绑定云端写权限 OAuth 应用，易涉及客户端密钥保护与云端令牌中转服务运维成本；只读 ICS 订阅让数据链路严格保持在「用户本机 ↔ 日历源服务器」点对点直连。
4. **代码层强制锁死**：
   - `database::v2::add_calendar_source` 创建记录时硬编码写入 `access_scope = 'read_only'`；
   - `calendar_service::validate_source_for_sync` 在发起任何 HTTP 请求前硬性校验 `source.access_scope == "read_only"`，若检测到非只读配置立即拒绝同步。

### 4. 授权撤销与清理工作流（`revoke_calendar_source` & `delete_calendar_source`）

```mermaid
sequenceDiagram
    participant User as 用户
    participant UI as 日历连接器管理面板
    participant IPC as revoke_calendar_source
    participant DB as SQLite (calendar_sources)

    User->>UI: 点击「撤销授权」
    UI->>IPC: invoke revoke_calendar_source(sourceId)
    IPC->>DB: update_calendar_source_status(auth_status="revoked", clear_url=true)
    Note over DB: 原子事务更新 auth_status='revoked'<br/>并将 source_url 清空为 NULL
    DB-->>UI: 返回更新后的 CalendarSource
    Note over User,UI: 后续若尝试同步该源，validate_source_for_sync<br/>在发出任何网络请求前即拦截返回 REVOKED_SOURCE_ERROR
```

- **一键撤销（`revoke_calendar_source`）**：原子地将日历源状态置为 `revoked` 并**彻底抹除本地存储的 `source_url`（置为 `NULL`）**；撤销后任何同步尝试均会在网络请求发起前被 `REVOKED_SOURCE_ERROR` 硬拦截，直至用户重新配置新链接。
- **彻底删除（`delete_calendar_source`）**：删除日历源的同时，通过 SQLite 外键 `ON DELETE CASCADE` 自动清理该源下全部已同步的 `calendar_events` 与 `calendar_weather_links`，不留数据残留。
- **未来 `v2.x` OAuth PKCE 演进承诺**：后续版本即使新增原生浏览器 OAuth 2.0 PKCE 便捷登录，也仍将严格锁死只读 Scope（`Calendars.Read` / `calendar.readonly`），令牌仅存 Windows 凭据管理器并支持调用远端撤销端点。
