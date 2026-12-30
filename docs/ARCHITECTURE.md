# Weather v2.0.0 系统架构设计文档

本文档深入阐述 **Weather v2.0.0（Intelligent Weather Desktop Environment）** 的分层架构、统一 **Weather Event Bus（事件总线）**、全部独立 Rust 领域服务、73 个强类型 Tauri 2 IPC 通信契约、**Dynamic Wallpaper 原生 Win32 架构决策**、**Automation 白名单安全防线**、**`MockWeatherProvider` 测试隔离机制**、**4 大区域官方气象预警提供方注册表**，以及性能、低功耗与多显示器高 DPI 窗口边界管理机制。

---

## 一、总体分层架构（v2.0.0）

Weather v2.0.0 延续并深化了 **「前端专注沉浸表现与交互，后端统筹事件流、领域服务、缓存、网络与 Windows 原生能力」** 的职责边界。所有模块通过进程内 **Weather Event Bus** 解耦协作，在不破坏 `v1.0.0` 36 个基础 IPC 命令的前提下，以增量模块扩展至完整智能桌面气象环境。

```mermaid
flowchart TD
    subgraph UI["表现层 (React 19 + TypeScript + Tailwind CSS + Framer Motion)"]
        Widgets["三态悬浮壳: Compact / Expanded / ContextMenu (src/widgets)"]
        Shell["8大主导航 DetailShell + 全局 Ctrl+K AI Copilot 侧边栏 (src/pages & src/components)"]
        Visuals["Recharts 图表 + MapLibre GL JS (雷达/路线图) + WeatherBackground + Wrapped Canvas"]
    end

    subgraph State["前端状态与强类型通信层"]
        Stores["Zustand 双 Store: useWeatherStore.ts + useV2Store.ts"]
        IpcClient["73个 IPC 封装: ipc.ts (36) + ipcV2.ts (37) + weather-event 监听"]
    end

    subgraph Boundary["Tauri 2 安全 IPC 边界"]
        Cap["最小权限白名单 (capabilities/default.json)"]
        Cmds["Command 入口: commands/mod.rs (36) + commands/v2.rs (37)"]
        Err["统一错误映射: AppError -> AppErrorPayload"]
    end

    subgraph Bus["中央事件总线 (services/event_bus.rs)"]
        EventBus["WeatherEventBus (Schema v2.0 / tokio::sync::broadcast / 30s 去重 / 120 环形缓冲)"]
    end

    subgraph Domain["Rust 独立领域服务层 (src-tauri/src/services)"]
        S1["weather_ambient.rs (昼夜/天气氛围主题)"]
        S2["wallpaper_manager.rs (Win32 原生动态壁纸)"]
        S3["lifestyle_engine.rs (6维可追溯生活建议)"]
        S4["ai_copilot.rs & rule_engine.rs (主动洞察/规则引擎)"]
        S5["time_machine.rs (三源时间轴/年度Wrapped)"]
        S6["calendar_service.rs (RFC 5545 ICS/只读连接器/风险)"]
        S7["confidence_engine.rs (多模型/40成员集合/MAE验证)"]
        S8["automation_engine.rs (Trigger-Condition-Action 白名单引擎)"]
        S9["travel_planner.rs (多站行程/16天边界策略)"]
    end

    subgraph Providers["外部数据提供层与测试隔离 (src-tauri/src/providers)"]
        P_OM["open_meteo.rs (Forecast/AQ/Geo/Archive)"]
        P_RV["rainviewer.rs (降水雷达清单)"]
        P_AL["alerts.rs (4区域 AlertProviderRegistry: CMA/NWS/MeteoAlarm/JMA)"]
        P_AI["ai.rs (BYOK OpenAI 兼容端点)"]
        P_LOC["location.rs (WinRT + BigDataCloud)"]
        P_MOCK["mock.rs (MockWeatherProvider 严格测试隔离)"]
    end

    subgraph Infra["本地存储与 Windows 原生集成"]
        DB["SQLite v3: 29张表 (001+002+003 / WAL / 在线热备份)"]
        Keyring["Windows 凭据管理器 (keyring DPAPI / secrets.rs)"]
        WinAPI["Win32/WinRT: SystemParametersInfoW / MessageBeep / Geolocator / 多屏窗口"]
    end

    Widgets --> Stores
    Shell --> Stores
    Visuals --> Stores
    Stores --> IpcClient
    IpcClient --> Cap
    Cap --> Cmds
    Cmds --> Err
    Cmds --> EventBus
    Cmds --> Domain
    EventBus -->|"fan-out 异步驱动"| S1
    EventBus -->|"fan-out 异步驱动"| S2
    EventBus -->|"fan-out 异步驱动"| S8
    EventBus -->|"Tauri emit weather-event"| IpcClient
    EventBus -->|"审计持久化 (近500条)"| DB
    Domain --> Providers
    Domain --> DB
    Domain --> Keyring
    Domain --> WinAPI
```

---

## 二、中央基础设施：Weather Event Bus（事件总线架构）

为避免 `commands/mod.rs` 在接入氛围主题、动态壁纸、自动化引擎、日历与 AI 副驾驶后陷入网状同步耦合，v2.0.0 引入进程内事件总线 `src-tauri/src/services/event_bus.rs`（`WeatherEventBus`）。

### 1. 统一 `WeatherEvent` Schema v2.0

所有跨模块事件共享统一信封结构（`schemaVersion = "2.0"`），支持内存订阅、前端实时监听与 SQLite 诊断回放：

```json
{
  "eventId": "550e8400-e29b-41d4-a716-446655440000",
  "eventType": "WeatherUpdated",
  "cityId": 1,
  "occurredAt": "2026-12-29T08:00:00Z",
  "source": "open_meteo_forecast",
  "payload": {
    "cityId": 1,
    "cityName": "北京",
    "temperature": 4.2,
    "weatherCode": 0,
    "scene": "clear",
    "solarPhase": "sunrise"
  },
  "schemaVersion": "2.0"
}
```

### 2. 去重、缓冲与持久化机制

- **广播通道**：`tokio::sync::broadcast::channel(128)` 支持多消费者异步非阻塞订阅；当消费者滞后（`RecvError::Lagged`）时记录告警日志并平滑跳过，不阻塞核心天气主链路。
- **30 秒滑动窗口去重（`dedup_cache`）**：发布方传入可选 `dedup_key`（如 `alert:{cityId}:{alertUid}`、`theme:{cityId}:{slug}`、`wallpaper:{cityId}:{scene}_{phase}`、`rule:{id}:v{ver}:city:{cityId}:trigger:{kind}`），30 秒内重复事件直接静默抑制（返回 `None`），防止高频刷新引起主题闪烁或通知风暴。
- **双层事件留存**：内存维护最近 **120 条** 环形队列（`VecDeque`），同时异步写入 SQLite `weather_events_log`（保留最近 **500 条** 滚动窗口），通过 `list_recent_events` IPC 提供排障视图。

### 3. 事件类型与扇出（Fan-Out）协作矩阵

| `eventType` | 发布源 (`source`) | 下游扇出消费者与动作 |
| --- | --- | --- |
| `WeatherUpdated` | `open_meteo_forecast` | ① 转发前端 `weather-event` 刷新 Widget/状态；② 驱动 `weather_ambient` 为默认城市自动同步昼夜/天气主题；③ 若动态壁纸激活且开启自动切换，驱动 `wallpaper_manager` 渲染并切换壁纸；④ 触发 `automation_engine` 评估全部已启用规则。 |
| `AlertTriggered` | `cma` / `nws` / `meteoalarm` / `jma` | ① 转发前端更新预警角标与 AI Copilot 主动预警源；② 触发 `automation_engine` 评估 `weather_alert` 类规则；③ 由预警命令派发一次性去重 Windows 桌面通知。 |
| `ThemeChanged` | `weather_ambient` / `automation_engine` | 转发前端 `weather-event` 与 `ambient-state-changed`，同步刷新全局玻璃渐变与主题色令牌。 |
| `WallpaperChanged` | `wallpaper_manager` | 转发前端同步更新动态壁纸激活/暂停/恢复状态指示灯。 |
| `CalendarSynced` | `calendar_service` | 转发前端刷新日历事件与天气风险联动状态，供 AI Copilot 简报感知当日高风险日程。 |
| `AutomationTriggered` | `automation_engine` | 转发前端刷新自动化执行日志，并由安全执行器按需派发 `automation-expand-widget` / `automation-ai-summary` 事件。 |

### 4. 核心事件驱动端到端时序

```mermaid
sequenceDiagram
    participant UI as 前端 React + Zustand
    participant Cmd as Tauri Command 层
    participant OM as Open-Meteo / Alerts
    participant Bus as WeatherEventBus (Schema v2.0)
    participant Sub as 后台 Event Subscriber (lib.rs)
    participant Svc as Ambient / Wallpaper / Automation
    participant DB as SQLite v3 (29张表)

    UI->>Cmd: invoke get_weather_for_city(cityId, forceRefresh)
    Cmd->>OM: 拉取实时天气、48h/16d 预报与 AQI
    OM-->>Cmd: 返回真实气象数据
    Cmd->>DB: 更新 weather_cache / weather_records / forecast_runs / data_source_status
    Cmd->>Bus: publish("WeatherUpdated", cityId, payload, dedupKey)
    Bus->>DB: 写入 weather_events_log (保留最近 500 条)
    Bus-->>Sub: broadcast WeatherEvent
    Cmd-->>UI: 返回 WeatherBundle

    Sub->>UI: emit "weather-event" (更新实时事件流与小组件)
    Sub->>Svc: 1. weather_ambient 评估默认城市太阳相位与主题自动切换
    Sub->>Svc: 2. wallpaper_manager 若开启自动切换则按需渲染 PNG 并调用 SystemParametersInfoW
    Sub->>Svc: 3. automation_engine 评估已启用规则 (含冷却去重与 5 动作白名单执行)
    Svc->>DB: 落盘 desktop_themes / automation_executions 状态
    Svc->>Bus: 发布 ThemeChanged / WallpaperChanged / AutomationTriggered
```

---

## 三、Rust 后端模块与独立领域服务体系（`src-tauri/src/`）

除 `v1.0.0` 既有的核心支撑服务（`rule_engine.rs`、`secrets.rs`、`window_manager.rs`）外，`v1.5.0` 与 `v2.0.0` 按单一职责拆分了 **8 大独立领域服务模块**（含桌面感知域的氛围主题 + 原生动态壁纸双引擎）以及中央事件总线：

| 领域模块 | Rust 服务文件 | 核心职责与持久化表 |
| --- | --- | --- |
| **事件总线底座** | `services/event_bus.rs` | `WeatherEvent` Schema v2.0 广播、30s 去重、内存环形队列与 `weather_events_log` 落库。 |
| **1. 桌面感知与动态壁纸** | `services/weather_ambient.rs`<br>`services/wallpaper_manager.rs` | 6 套内置主题、±45 分钟日出/日落相位判定、降水视觉优先；Win32 `SystemParametersInfoW` 原生壁纸读写、程序化 PNG 渲染器、暂停排队与退出还原（表：`desktop_themes`, `wallpaper_profiles`）。 |
| **2. 生活建议引擎** | `services/lifestyle_engine.rs` | 穿衣/运动/出行/洗晒/摄影/户外 6 维 0–100 确定性打分与 `WeatherEvidence[]` 实测溯源，可选 BYOK AI 解读与本地规则兜底（表：`lifestyle_recommendations`）。 |
| **3. AI 副驾驶工作空间** | `services/ai_copilot.rs`<br>`services/rule_engine.rs` | 零外部 Token 主动天气洞察生成（9 级确定性规则）、上下文快照裁剪与审计、9 场景本地规则引擎降级（表：`ai_conversations`, `ai_messages`, `ai_contexts`, `ai_action_logs`）。 |
| **4. 天气时间机器** | `services/time_machine.rs` | 强制分列三源时间轴（再分析 / 预报归档 / 本机实况）、1940 年至 `today - 5d` 年度报告统计、5 类气候人格与 Wrapped 海报数据组装（表：`timeline_snapshots`, `annual_weather_reports`）。 |
| **5. 天气日历与只读连接器** | `services/calendar_service.rs` | RFC 5545 容错 ICS 解析（折行、IANA/Windows 时区、DST 跳变、`DURATION`）、10 MiB/12s 防护、只读连接器（ICS/Outlook/Google）与四级日程气象风险评估（表：`calendar_sources`, `calendar_events`, `calendar_weather_links`）。 |
| **6. 气象可信度中心** | `services/confidence_engine.rs` | 并行查询 Open-Meteo ECMWF/GFS/ICON 多模型温差与 40 成员 ICON 集合 `P10/P50/P90` 及样本标准差、追踪 `data_source_status` 健康延迟、对齐历史预报计算真实 MAE（表：`forecast_runs`, `forecast_verifications`, `data_source_status`）。 |
| **7. 天气自动化引擎** | `services/automation_engine.rs` | `Trigger(7类) → Condition(5类, AND/OR) → Action(5类白名单)` 评估、规则版本化、冷却去重、0..5 次有界重试与 Win32 `MessageBeep` 安全提示音（表：`automation_rules`, `automation_executions`）。 |
| **8. 旅行天气规划器** | `services/travel_planner.rs` | 多目的地行程编排（单站封顶 31 天）、0–100 气象出行评分、带数值依据的行李与活动建议、16 天硬边界自动切换近 3 年同期历史再分析统计均值（表：`travel_plans`, `travel_destinations`, `travel_weather_snapshots`）。 |

---

## 四、关键架构决策深度解析

### 1. Dynamic Wallpaper 原生 Win32 `SystemParametersInfoW` 架构决策（ADR-02）

在 Windows 上实现动态天气壁纸主要有两条技术路线：**① 向桌面窗口句柄 `Progman` / `WorkerW` 注入常驻 WebView/DirectX 渲染层**，与 **② 调用 Win32 官方公开 API `SystemParametersInfoW` + 事件驱动按需渲染**。Weather v2.0.0 明确选择方案 ②：

- **零 `WorkerW` 注入风险**：`WorkerW` 属于未公开的 Windows Shell 内部句柄结构，在 Windows 11 23H2/24H2 累积更新、多屏混合 DPI 拼接、锁屏唤醒或 Explorer 重启时极易出现黑屏、桌面图标遮挡、窗口层错乱与闪烁。
- **零常驻 GPU/CPU 渲染循环**：动态壁纸完全由 `WeatherUpdated` 事件或用户手动触发时在 `tokio::task::spawn_blocking` 中单次渲染大气 PNG（标准 `1920×1080`，低功耗模式降为 `1280×720`），平时驻留内存与 GPU 占用为 **0%**。
- **原子写入与用户文件保护**：
  - 程序化壁纸先写入 `<db_dir>/wallpapers/` 下的临时文件再原子重命名为 `weather_live_{scene}_{phase}.png`，避免系统读取到半截图像；
  - `custom_image` 自定义方案直接校验并将用户原文件路径传给 `SPI_SETDESKWALLPAPER`，**绝不修改、覆盖、移动或裁剪用户原图**。
- **不可破坏的原壁纸基线与退出自动还原**：
  - 首次启用时通过 `SPI_GETDESKWALLPAPER` 严格仅捕获一次 `original_wallpaper_path`（由 `original_captured` 标记锁死），后续自动切换绝不覆写该基线；
  - 无论用户通过托盘「退出 Weather」、`quit_app` 命令、`RunEvent::Exit` 还是进程回收触发 `Drop`，只要 `active && restore_on_exit`，`WallpaperManager::restore_original_on_exit()` 均自动将桌面还原为用户原壁纸。
- **可测试隔离**：抽象 `WallpaperSystemAdapter` Trait，生产环境使用 `WindowsWallpaperAdapter`，单元测试使用 `MockWallpaperAdapter`，测试全程绝不改动宿主机桌面壁纸。

### 2. Automation 5 动作白名单安全架构（ADR-01）

自动化规则涉及跨事件触发与用户可编辑配置，若开放任意 Shell/PowerShell/CMD 执行将直接构成高危本机代码执行（RCE）攻击面。Weather 建立 **四重纵深防御**：

```mermaid
flowchart LR
    L1["1. 前端节点编辑器\n仅枚举 5 类安全动作 UI"] --> L2["2. 校验层 automation_engine::validate_rule_input\n强制 action.kind ∈ ALLOWED_ACTIONS"]
    L2 --> L3["3. 存储层 database/v2.rs::save_automation_rule\n落库前二次核验动作白名单"]
    L3 --> L4["4. 运行时执行层 execute_rule_with_retry & TauriAutomationExecutor\n执行前再次核验并硬拒绝未知动作"]
```

- **唯一放行的 5 类内置安全动作（`ALLOWED_ACTIONS`）**：
  1. `windows_notification`：通过 `tauri-plugin-notification` 发送原生系统通知；
  2. `switch_ambient_theme`：切换数据库 `desktop_themes` 中的安全主题并广播 `ThemeChanged`；
  3. `expand_widget`：唤醒主窗口并向前端发送 `automation-expand-widget` 事件；
  4. `play_alert_sound`：直接调用 Win32 原生 `MessageBeep` 播放系统安全提示音（零子进程调用）；
  5. `generate_ai_summary`：调用本地规则引擎生成简明气象摘要，写入 `ai_action_logs` 并发送 `automation-ai-summary` 事件。
- **绝对禁止项**：任何 `exec_shell`、`powershell`、`cmd`、`script`、`spawn` 等非白名单动作均在四层防线中被立即拦截并返回 `SECURITY_REJECT_ACTION_MSG`。

### 3. `MockWeatherProvider` 严格测试隔离机制

为满足离线测试、极端天气分支覆盖与故障模拟需求，同时严防模拟数据污染真实生产体验，`src-tauri/src/providers/mock.rs` 实行强制隔离：

1. **永不挂载至生产 `AppState`**：`AppState` 仅持有真实 `OpenMeteoProvider`、`RainViewerProvider`、`AlertProviderRegistry`、`LocationProvider`、`AiProvider`、`CalendarService` 与 `ConfidenceEngine`，生产代码路径不会实例化或回退到 `MockWeatherProvider`。
2. **强制溯源打标**：`MockWeatherProvider` 生成的任意 `WeatherBundle`、`AirQualityData` 与 `HistoricalWeatherDay` 均硬编码写入：
   - `data_source = "mock_weather_provider_test_only"`（常量 `MOCK_DATA_SOURCE`）
   - `warning_message = "[MOCK 测试数据] 当前数据由隔离的 MockWeatherProvider 生成，仅供自动化测试与离线验证使用，严禁混入真实实况展示。"`（常量 `MOCK_WARNING_BANNER`）
3. **数据源状态隔离**：`data_source_status.status` 单独保留 `"mock"` 枚举值，与真实生产状态 `healthy / degraded / offline` 严格区分。

### 4. 全球 4 大区域官方气象预警提供方注册表（`providers/alerts.rs`）

`AlertProviderRegistry` 基于异步 Trait `WeatherAlertProvider` 按城市 ISO 国家码与地理坐标边界自动路由至对应官方气象机构，全链路保持「真实官方数据 + CAP 严重度归一化 + `alert_uid` 去重 + 覆盖区外诚实告知」：

```mermaid
flowchart TD
    Req["get_alerts_for_city(city)"] --> Reg["AlertProviderRegistry::find_provider(lat, lon, country_code)"]
    Reg -->|"country_code = CN / 中国地理范围"| CMA["CmaAlertProvider\n中国气象局 / 中央气象台 (CMA / NMC)\n蓝/黄/橙/红 -> Minor/Moderate/Severe/Extreme"]
    Reg -->|"country_code = US/PR/GU/VI/AS/MP"| NWS["NwsAlertProvider\n美国国家气象局 (NWS / NOAA)\napi.weather.gov CAP GeoJSON"]
    Reg -->|"欧洲 30+ 国家 ISO 代码"| MA["MeteoAlarmProvider\n欧洲气象网络 (EUMETNET MeteoAlarm)\n官方 CAP / Atom 灾害预警源"]
    Reg -->|"country_code = JP / 日本范围"| JMA["JmaAlertProvider\n日本气象厅 (JMA Bosai JSON)\n特別警報/警報/注意報 归一化"]
    Reg -->|"其余暂未接入官方源的区域"| Unsup["诚实返回 supported = false\n明确展示覆盖边界说明，绝不伪造预警"]

    CMA --> Sync["SQLite weather_alerts 增量同步\n(alert_uid 去重 / active->resolved 归档 / 首次通知)"]
    NWS --> Sync
    MA --> Sync
    JMA --> Sync
    Sync --> Bus["向 WeatherEventBus 发布 AlertTriggered"]
```

---

## 五、Tauri 2 IPC 边界与强类型双向契约

- **前端契约**：`src/types/weather.ts`（v1.0.0）+ `src/types/v2.ts`（v1.5.0/v2.0.0）
- **后端契约**：`src-tauri/src/models/mod.rs` + `src-tauri/src/models/v2.rs`（统一 `#[serde(rename_all = "camelCase")]`）
- **73 个强类型 IPC 命令**：
  - `src/services/ipc.ts`（`weatherIpc`）：**36 个** `v1.0.0` 基础命令，100% 向下兼容零破坏；
  - `src/services/ipcV2.ts`（`weatherV2Ipc`）：**37 个** `v1.5.0`/`v2.0.0` 智能桌面环境命令（事件诊断 1、氛围与壁纸 10、生活建议 1、AI Copilot 1、时间机器 2、日历 9、可信度 1、自动化 6、旅行规划 6）。
  - 完整参数与返回契约请查阅 [API.md](./API.md)。
- **统一错误处理**：`src-tauri/src/error.rs` 将 10 类 `AppError` 统一序列化为 `{ code, message }`（`AppErrorPayload`），禁止泄露底层凭据字节或敏感路径。
- **最小权限能力配置**：`tauri.conf.json` 禁用 `"withGlobalTauri": false`，`capabilities/default.json` 白名单限定窗口、自启、通知与外链权限。

---

## 六、React 19 + Zustand 前端架构（`src/`）

- **双 Store 状态协作**：
  - `src/stores/useWeatherStore.ts`：完整保留 v1.0.0 的窗口模式、焦点/可见性、设置、城市列表、天气/预警/历史缓存、雷达清单与 AI 对话状态；
  - `src/stores/useV2Store.ts`：管理 8 大主导航（`primarySection`）、`Weather Home` 子页（`homeSubTab`）、`Intelligence` 子页（`intelligenceSubTab`）、右侧停靠 `AI Copilot` 开关（`copilotSidebarOpen`）、实时事件流及全部 v2.0.0 模块状态，并自动兼容旧组件对 `activeTab` 的导航调用。
- **8 大主导航与全局 Copilot 布局**：`DetailShell.tsx` 左侧提供 8 个主导航入口与城市快切列表，中部承载主视图，右侧按需停靠 `AiCopilotSidebar`（支持全局 `Ctrl+K` / `Cmd+K` 快捷键与一键切换全屏 AI 对话）。
- **构建分包优化（`vite.config.ts`）**：`vendor-react`、`vendor-motion`、`vendor-charts`、`vendor-map` 四大独立分包，避免重型地图与图表库影响桌面悬浮小组件冷启动。

---

## 七、安全、隐私与低功耗保障

1. **凭据与数据安全**：
   - AI API Key 仅存 **Windows 凭据管理器**（`keyring` `windows-native`，服务 `com.weather.desktop`，账户 `ai_api_key`），永不落 SQLite 或暴露明文给 WebView；
   - 全量 SQLite 查询 100% 参数化绑定；恢复备份前强制执行 `PRAGMA integrity_check` 与关键表校验，恢复后自动重跑增量迁移；
   - 外部日历连接器强制 `access_scope = "read_only"`、10 MiB 体积上限、12 秒超时，撤销授权时原子抹除 `source_url`；
   - 地理定位默认关闭，外链仅放行 `http://` / `https://`，零遥测、零广告脚本。
2. **四重渲染与能耗门控**：
   - 窗口隐藏至托盘（`windowVisible === false`）时彻底停绘 `WeatherBackground` Canvas；
   - 窗口后台失焦时降低/暂停前景动效；
   - 开启 `lowPowerMode` 时同步降级氛围动效强度为 `low`、动态壁纸分辨率降至 `1280×720`；
   - 尊重应用内 `reduceMotion` 与系统 `prefers-reduced-motion`；MapLibre（雷达与旅行路线图）仅按需挂载并在切换离开时立即销毁 WebGL 上下文。
3. **Release 体积优化**：`Cargo.toml` Release Profile 启用 `lto = true`、`codegen-units = 1`、`opt-level = "s"`、`strip = true`、`panic = "abort"`。

---

## 八、多显示器、高 DPI 与窗口边界管理

主窗口配置为无边框透明窗口（`decorations: false`, `transparent: true`, `shadow: false`, `visible: false` 校准后显示），三态逻辑尺寸分别为 `compact`（`300×196` / `344×236` / `390×266`，最小 `280×190`）、`expanded`（`432×670`）与 `detail`（`1040×730`）。所有位置恢复、拖动落盘与形态切换均经由 `window_manager.rs` 执行多屏边界夹紧（Bounds Clamping）：

```mermaid
flowchart TD
    Start["触发窗口恢复、拖动防抖(400ms)或模式尺寸切换"] --> Load["读取已保存坐标 (windowX, windowY) 与目标逻辑尺寸 (W, H)"]
    Load --> EnumMon["调用 Tauri available_monitors() 枚举全部在线显示器"]
    EnumMon --> FindMon{"目标坐标是否落在某个在线显示器范围内?"}
    FindMon -- "是" --> PickTarget["选中当前显示器并读取 scale_factor()"]
    FindMon -- "否 (外接屏已断开或首次启动)" --> PickPrimary["回退选中主显示器工作区 (避开任务栏)"]
    PickTarget --> Convert["按 scale_factor 将目标逻辑尺寸 (W, H) 换算为物理像素矩形"]
    PickPrimary --> Convert
    Convert --> ClampSize["若目标尺寸超出工作区上限则等比/按边界收缩"]
    ClampSize --> ClampPos["将窗口左上角 (X, Y) 夹紧在安全可视边界内 (保留边距)"]
    ClampPos --> Apply["原子应用位置与尺寸并显示/聚焦窗口"]
    Apply --> Persist["将校准后的坐标异步写回 SQLite user_settings"]
```

无论用户在外接 4K 150% DPI 屏与笔记本 1080P 100% DPI 屏间频繁热插拔，还是将小组件停靠在屏幕角落后展开至 `1040×730` 的完整详情工作台，窗口都会自动回弹并完整留在当前可见工作区内。
