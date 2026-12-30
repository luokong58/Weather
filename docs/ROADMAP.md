# Weather 版本演进路线图（ROADMAP.md）

> **当前版本**：`v2.0.0`（Intelligent Weather Desktop Environment）  
> **演进原则**：严格向后兼容（保留全部 `v1.0.0` 核心体验、36 个基础 IPC 命令与用户本地 SQLite 数据）、数据来源 100% 真实可追溯、安全遵循最小权限与白名单底线。

---

## 一、总体演进全景

```mermaid
flowchart LR
    V100["v1.0.0\n桌面悬浮天气小组件\n(Foundation Baseline)"]
    V150["v1.5.0\n智能化升级\n(Intelligence Upgrade)"]
    V200["v2.0.0\n智能桌面气象环境\n(Desktop Environment)"]
    V2X["v2.x 远期规划\n多区域预警与生态扩展\n(Future Extensions)"]

    V100 -->|"Migration 002 (+12 表)\n引入 Event Bus & 6 大智能模块"| V150
    V150 -->|"Migration 003 (+6 表)\n引入 Automation / Wallpaper / Connectors / Travel"| V200
    V200 -->|"Trait 扩展 & 零破坏插件化"| V2X
```

| 阶段 | 版本号 | 状态 | 核心主题 | 数据库迁移 | 累计数据表 |
| --- | --- | :---: | --- | --- | :---: |
| **Phase 1** | `v1.0.0` | 已交付基线 | Windows 悬浮小组件与真实气象中心 | `001_init.sql`（v1） | 10 张 |
| **Phase 2** | `v1.5.0` | 已完成演进 | 事件总线 + 生活建议 + AI Copilot + 时光机 + 日历 + 可信度 + 氛围主题 | `002_v150_intelligence.sql`（v2） | 22 张 |
| **Phase 3** | `v2.0.0` | 当前交付版本 | 安全自动化引擎 + 原生动态壁纸 + 外部只读日历连接器 + 旅行规划器 | `003_v200_environment.sql`（v3） | 28 张 |
| **Phase 4** | `v2.x` | 远期规划 | CMA/MeteoAlarm/JMA 多区域预警、只读 OAuth PKCE、多屏高级壁纸与生态扩展 | 增量迁移 `004+` | 按需扩展 |

---

## 二、Phase 1：`v1.0.0` — 桌面悬浮小组件基线（Foundation Desktop Widget）

**目标**：打造媲美 Apple Weather 质感的 Windows 10/11 原生轻量天气桌面应用，确立稳健的工程底座。

### 核心交付清单
- **桌面壳与交互**：Tauri 2 无边框透明窗口，支持 `Compact`（小/中/大）/ `Expanded` / `Detail` 三态流转、防误触拖拽、置顶、锁定、右键暗色玻璃菜单、系统托盘、`ESC` 收起、开机自启、单实例保护与多屏高 DPI 边界校准。
- **真实气象数据接入**：Open-Meteo 实时天气（15 项指标）、48h 逐小时、16 天逐日预报、空气质量（US/EU AQI、PM2.5/PM10 等）、中英文地理编码搜索与 WinRT 按需地理定位。
- **雷达、预警与历史基础**：MapLibre GL JS + RainViewer 降水雷达（诚实标注 2h 历史帧与 `maxZoom = 7`）、NWS 实时预警 + 可扩展 `WeatherAlertProvider` Trait、Open-Meteo Archive 与本地 `weather_records` 双源历史视图。
- **基础 AI 助手与持久化**：BYOK OpenAI 兼容协议 + Windows 凭据管理器加密存 Key + 9 场景本地规则引擎降级；SQLite WAL 持久化（10 张表）与热备份恢复；NSIS 安装包与便携版构建。

---

## 三、Phase 2：`v1.5.0` — 智能化升级（Intelligence Upgrade）

**目标**：在不破坏 `v1.0.0` 任何交互与数据的前提下，完成从「被动看天气」向「主动感知、可解释决策与科学评估」的跨越。

### 核心交付模块（`002_v150_intelligence.sql`）

| 模块 | 核心实现与数据表 | 关键设计要点 |
| --- | --- | --- |
| **1. Weather Event Bus** | `services/event_bus.rs`（`WeatherEvent` Schema v2.0） | `tokio::sync::broadcast` 异步分发、30 秒滑动窗口去重、120 条内存环形缓冲区，统一承载 `WeatherUpdated` / `AlertDetected` / `ThemeChanged` 等领域事件 |
| **2. Weather Lifestyle Engine** | `services/lifestyle_engine.rs`<br>表：`lifestyle_recommendations` | 穿衣、运动、出行、洗晒、摄影、户外 6 大维度 0–100 评分、每项附带可追溯 `WeatherEvidence[]` 真实气象依据，支持按需调用 BYOK AI 生成自然解读并兜底本地规则叙述 |
| **3. AI Copilot 独立侧边栏** | `services/ai_copilot.rs`<br>表：`ai_contexts`, `ai_action_logs` | 全局可呼出侧边栏工作空间；本地零 Token 生成分级主动天气洞察（预警、降雨、温差/极端温度、AQI、UV、高风险日程、低分生活指数）；留存每次上下文快照与行动审计日志 |
| **4. Weather Time Machine** | `services/time_machine.rs`<br>表：`timeline_snapshots`, `annual_weather_reports` | 严格分列「历史再分析（ERA5）/ 历史预报归档 / 本机运行期实况」三源时间轴；支持 1940 年至 `today - 5 天` 年度天气报告与 5 类画像可导出 Weather Wrapped 海报 |
| **5. Weather Calendar 核心** | `services/calendar_service.rs`<br>表：`calendar_sources`, `calendar_events`, `calendar_weather_links` | 月/周/日三视图日历、RFC 5545 容错 ICS 解析器（支持折行、IANA/Windows 时区、DST 跳变、`DURATION`）、基于 48h 逐小时 / 16d 逐日预报的日程四级气象风险评估 |
| **6. Weather Confidence Center** | `services/confidence_engine.rs`<br>表：`forecast_runs`, `forecast_verifications`, `data_source_status` | ECMWF IFS 0.25° / NOAA GFS / DWD ICON 三模型 3 天逐小时对比、Open-Meteo 40 成员 ICON 集合 `P10/P50/P90` 与 `std_dev`、数据源延迟与状态监控、历史预报 MAE 误差验证 |
| **7. Weather Ambient 基础升级** | `services/weather_ambient.rs`<br>表：`desktop_themes` | 6 套内置主题（晴空/晨曦/落日/夜蓝/烟雨/霜雪）、按城市挂钟时间与日出日落 ±45 分钟自动切换、降水优先级覆盖、低功耗自动降级动效强度 |

---

## 四、Phase 3：`v2.0.0` — 智能桌面气象环境（Intelligent Weather Desktop Environment）

**目标**：将气象智能延伸至整个 Windows 桌面环境、外部日程生态与中长期多站出行规划，形成完整闭环。

### 核心交付模块（`003_v200_environment.sql`）

| 模块 | 核心实现与数据表 | 关键设计要点 |
| --- | --- | --- |
| **1. Weather Automation Engine** | `services/automation_engine.rs`<br>表：`automation_rules`, `automation_executions` | `Trigger(7类) → Condition(5类, AND/OR) → Action(5类安全白名单)`、JSON Schema v2.0 与自动递增 `rule_version`、可视化节点编辑器、基于 `dedup_key` 的冷却去重、0..=5 次失败重试与完整执行日志；三重防线严格禁止任意 PowerShell/CMD/Shell 执行 |
| **2. Dynamic Wallpaper Manager** | `services/wallpaper_manager.rs`<br>表：`wallpaper_profiles` | Win32 原生 `SystemParametersInfoW` 壁纸管理器 + 零常驻循环程序化 PNG 渲染器（1920×1080 / 低功耗 1280×720）；内置 3 套方案 + 自定义图片绝不覆写原文件；暂停排队恢复、多屏感知与退出自动还原原壁纸 |
| **3. External Calendar Connectors** | `services/calendar_service.rs` 扩展 | 支持标准 ICS 订阅、Outlook 发布只读 `.ics` 与 Google 日历私密只读 `.ics`；严格强制 `access_scope = "read_only"`、10 MiB 体积保护、12s 超时与一键撤销清空链接机制 |
| **4. Weather Travel Planner** | `services/travel_planner.rs`<br>表：`travel_plans`, `travel_destinations`, `travel_weather_snapshots` | 多目的地行程 CRUD、MapLibre 路线可视化、0–100 天气评分、带数值依据的行李/活动建议；严格执行 16 天预报边界，超出 16 天并发查询近 3 年同期历史再分析数据聚合统计均值并强制展示免责声明 |
| **5. 事件审计与测试隔离** | `weather_events_log` 表、`providers/mock.rs` | 持久化最近 500 条事件总线记录便于排障；`MockWeatherProvider` 彻底隔离于测试场景并强制打标 `mock_weather_provider_test_only` |
| **6. 新导航与完整文档体系** | 8 大主导航结构 + 13 份产品与工程文档 | 统一整合 `home / ambient / intelligence / time_machine / automation / calendar / travel / settings` 与全局 AI Copilot 侧边栏 |

---

## 五、Phase 4：`v2.x` — 远期演进规划（Future Extensions）

> **状态声明**：以下特性属于 `v2.x` 规划路线，**未包含在当前 `v2.0.0` 已交付范围内**，将严格沿着既有 Trait 抽象与安全原则逐步迭代。

### 1. 多区域官方气象预警提供方（基于现有 `WeatherAlertProvider` Trait）
- **`v2.1` 中国气象局（CMA / 国家突发事件预警信息发布网）适配器**：在遵守公开数据接口规范与频控前提下，支持蓝/黄/橙/红四色预警等级归一化映射。
- **`v2.1` 欧洲 MeteoAlarm（EUMETNET CAP Feed）适配器**：解析标准 Common Alerting Protocol（CAP）XML，覆盖欧洲 30+ 国家/地区官方预警。
- **`v2.2` 日本气象厅（JMA Bosai JSON）与澳大利亚 BOM / 加拿大 ECCC 适配器**：扩展亚太与北美覆盖范围，同时继续对无官方开放接口地区保持诚实提示。

### 2. 外部日历只读 OAuth 2.0 PKCE 浏览器授权流（`v2.2`）
- 在保留现有「零配置只读 ICS 订阅」作为最轻量默认选项的基础上，为需要访问非公开企业/个人日历的用户提供原生系统浏览器 OAuth 2.0 + PKCE（本地 `127.0.0.1` 临时回环回调）授权体验：
  - **Microsoft Graph**：严格仅申请只读 Scope `Calendars.Read`（拒绝 `Calendars.ReadWrite`）；
  - **Google Calendar API**：严格仅申请只读 Scope `https://www.googleapis.com/auth/calendar.readonly`；
  - **凭据安全**：Access/Refresh Token 全部存入 Windows 凭据管理器，支持一键调用远端 Revoke Endpoint 撤销授权并删除本地 Token。

### 3. 高级多显示器壁纸与视觉体验增强（`v2.3`）
- 引入 Windows COM `IDesktopWallpaper` 接口作为 `SystemParametersInfoW` 的可选增强适配器，支持为不同分辨率/方向（横屏 + 竖屏）的多台显示器分别渲染最佳纵横比壁纸。
- 增加季节色板（春樱/夏澄/秋枫/冬雪）与自定义色温偏好，仍严格保持「零常驻 GPU 进程」与「退出还原原壁纸」原则。

### 4. 预报可信度与自动化生态深化（`v2.4`）
- **集合降水与风速离散度**：将集合预报分析从气温扩展至降水量与阵风概率分位区间，并按提前期（1 天 / 3 天 / 7 天）分组绘制历史 MAE 衰减曲线。
- **自动化规则安全分享（JSON 导入/导出）**：允许导出/导入 Schema v2.0 规则模板 JSON 文件；导入阶段强制经过完整的结构与 5 动作白名单安全校验，且默认以 `enabled: false` 状态落地，必须由用户人工确认后方能启用。

---

## 六、数据库平滑升级与兼容矩阵

| 用户起点版本 | 升级至 `v2.0.0` 执行路径 | 现有数据保留情况 | 自动初始化种子数据 |
| --- | --- | --- | --- |
| 全新安装 `v2.0.0` | 顺序执行 `001 → 002 → 003` | N/A | 6 套内置主题、3 套内置壁纸方案、1 个本地日历源、2 条默认禁用的自动化模板规则 |
| 从 `v1.0.0` 升级 | 检测到 `schema_migrations = 1`，事务增量执行 `002 → 003` | 100% 保留原有城市、设置、缓存、历史、预警与 AI 对话 | 幂等写入上述种子数据，不覆盖任何既有记录 |
| 从 `v1.5.0` 升级 | 检测到 `schema_migrations = 2`，事务增量执行 `003` | 100% 保留原有主题、生活建议、日历、可信度验证与年度报告 | 幂等补齐壁纸方案与自动化模板规则 |

---

## 七、里程碑验收基准

- **架构与代码质量**：前端 `tsc --noEmit` 0 错误、Vitest 单元测试全绿、Rust `cargo test` 全绿、Playwright E2E 核心路径全绿。
- **数据诚实红线**：无任何伪造天气或置信度评分；超 16 天旅行行程强制返回 `isClimateEstimate = true` 与免责声明；Mock 数据源严格隔离不可流入生产 UI。
- **安全红线**：自动化引擎拒绝一切非白名单动作（经自动化单测回归验证）；日历连接器拒绝非 `read_only` 权限与已撤销源同步；AI API Key 不落库、不入日志、不暴露给前端；退出应用自动恢复用户原始桌面壁纸。
