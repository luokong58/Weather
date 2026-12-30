# Weather 项目现状审计报告（PROJECT_AUDIT.md）

> **审计时间**：2026-12-29  
> **审计基线版本**：Weather `v1.0.0`  
> **升级目标路线**：`v1.0.0` → `v1.5.0`（智能化升级）→ `v2.0.0`（Intelligent Weather Desktop Environment）

---

## 一、当前版本与交付基线

- **版本号**：`1.0.0`（`package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 三处一致）
- **应用标识**：`com.weather.desktop`（Windows NSIS 安装包 `Weather_1.0.0_x64-setup.exe` 与独立便携版 `Weather_1.0.0_portable.exe` 均已验证通过）
- **核心技术栈（严格保留）**：
  - 桌面壳与后端：Tauri `2` + Rust Edition 2021 + Tokio + `rusqlite 0.32` (`bundled`, `backup`) + `reqwest 0.12` (`rustls-tls`) + `keyring 3` (`windows-native`) + `windows 0.58`
  - 前端：React `19.0.0` + TypeScript `5.7.3` + Vite `6.1.0` + Tailwind CSS `3.4.17` + Zustand `5.0.3` + Framer Motion `12.4.7` + Recharts `2.15.1` + MapLibre GL JS `5.1.0`

---

## 二、现有架构评估

- **前后端边界清晰**：36 个强类型 Tauri IPC 命令位于 `src-tauri/src/commands/mod.rs`，对应 `src/services/ipc.ts` 与 `src/types/weather.ts` / `src-tauri/src/models/mod.rs` 100% 对称。
- **模块化现状**：
  - `src-tauri/src/database/mod.rs`：单连接 `Mutex<Connection>`、WAL 模式、外键开启、在线热备份与恢复。
  - `src-tauri/src/providers/`：`open_meteo.rs`、`location.rs`、`rainviewer.rs`、`alerts.rs`、`ai.rs`。
  - `src-tauri/src/services/`：`window_manager.rs`、`secrets.rs`、`rule_engine.rs`。
  - `src/`：`widgets/`、`pages/`、`charts/`、`maps/`、`animations/`、`components/`、`hooks/`、`stores/`、`utils/`、`styles/`。
- **兼容性分析与演进策略**：
  - 现有 `commands/mod.rs` 直接协调天气抓取、告警与 AI 请求，尚无跨模块事件总线；升级至 v2.0.0 时引入 `services/event_bus.rs`（`WeatherEvent` 统一 Schema + `tokio::sync::broadcast` + 去重与事件日志），在**不破坏既有 36 个 IPC 命令**的前提下，通过事件发布无缝驱动 Ambient、Automation、AI Copilot、Calendar 与 Wallpaper。
  - 现有 8 个详情页均稳定可用，在 v2.0.0 新 8 大主导航中通过 `Weather Home` 聚合原有核心天气子视图，实现 100% 功能保留与平滑迁移。

---

## 三、已实现功能清单（v1.0.0 全部达标）

| 模块 | 状态 | 说明 |
| --- | :---: | --- |
| Windows 悬浮小组件（Compact / Expanded / Detail） | 已完成 | 无边框半透明玻璃质感、置顶、防误触拖拽、右键菜单、ESC 收起、托盘驻留、单实例、自启、多屏边界恢复 |
| Open-Meteo 实时天气、16 天预报、空气质量与地理编码 | 已完成 | 15 项实时气象字段、48h 逐小时、16d 逐日、AQI/PM2.5/PM10、中英文模糊搜索、离线缓存 |
| Windows 原生定位（WinRT `Geolocator`） | 已完成 | 显式授权、绝不静默上传、失败友好降级 |
| MapLibre GL JS + RainViewer 雷达 | 已完成 | 动态 `host + path`、Z7 免费限制标注、三级容灾底图、无伪造雷达 |
| 气象预警（NWS + `WeatherAlertProvider` Trait） | 已完成 | 去重通知、已解除归档、非美区诚实提示 |
| 动态天气 Canvas 背景与图标动画 | 已完成 | 7 场景单 Canvas 渲染、隐藏停帧、失焦/低功耗降频 |
| 基础历史天气与本地运行快照对比 | 已完成 | Open-Meteo Archive 与 SQLite `weather_records` 严格分源展示 |
| 基础 AI 天气助手（BYOK + 本地规则引擎） | 已完成 | Windows 凭据管理器加密存 Key、9 场景本地规则引擎降级 |
| SQLite 持久化与备份恢复 | 已完成 | `%APPDATA%/com.weather.desktop/weather.db`、在线备份恢复 |
| Windows NSIS 安装包与便携版 | 已完成 | 3.38 MiB 安装包通过静默安装、重启持久化、静默卸载实测 |

---

## 四、未实现功能清单（v1.5.0 & v2.0.0 演进缺口）

### v1.5.0 目标缺口
1. **Weather Event Bus**：统一 `WeatherEvent` Schema、事件总线分发、去重与事件审计日志。
2. **Weather Lifestyle Engine**：独立生活建议引擎（穿衣、运动、出行、洗晒、摄影、户外活动 6 维评分 + 可追溯天气依据 + AI 解释）。
3. **Weather AI Copilot 独立侧边栏工作空间**：全局侧边栏、主动天气洞察、上下文快照留存（`ai_contexts`）与行动日志（`ai_action_logs`）。
4. **Weather Time Machine**：三源时间轴（再分析 / 历史预报归档 / 本地采集）、年度天气报告（`annual_weather_reports`）与 Weather Wrapped 可导出海报。
5. **Weather Calendar**：月/周/日三视图、天气日历卡片、活动天气风险分析与 RFC 5545 ICS 导入。
6. **Weather Confidence Center**：多模型对比（ECMWF/GFS/ICON）与集合预报分析、数据源健康与延迟追踪（`data_source_status`）、预报归档（`forecast_runs`）与历史误差验证（`forecast_verifications`）。
7. **Weather Ambient 基础升级**：天气主题、日出/日落/夜间动态主题、自动主题切换与主题持久化（`desktop_themes`）。

### v2.0.0 目标缺口
8. **Weather Automation Engine**：`Trigger → Condition → Action` 独立引擎、可视化节点编辑器、规则版本化、去重防重入、失败重试、执行日志及白名单安全动作（严禁任意 Shell/PowerShell 执行）。
9. **Dynamic Wallpaper Manager**：独立 Windows 原生壁纸管理器（天气动态壁纸生成、自定义壁纸配置、自动切换、多显示器感知、低功耗、暂停/恢复、退出自动恢复原壁纸且绝不覆盖用户原文件）。
10. **External Calendar Connectors**：ICS、Microsoft Outlook、Google Calendar 只读连接器与最小权限授权/撤销机制。
11. **Weather Travel Planner**：多目的地旅行计划、MapLibre 路线地图、目的地天气对比/评分、行李与活动建议、超 16 天自动切换历史气候统计并显式标注。
12. **v2.0.0 导航与文档体系**：8 大主导航结构、Mock Provider 隔离机制及完整 13 份演进文档（含 `PRD.md`、`ROADMAP.md` 与各专项设计文档）。

---

## 五、基线测试状态（2026-12-29 实跑记录）

- `npm.cmd run lint` (`tsc --noEmit`)：**PASS**（0 错误）
- `npm.cmd run test` (Vitest)：**42/42 PASS**（3 个测试文件，耗时 2.27s）
- `cargo test --lib`：**53/53 PASS**（耗时 0.06s）
- 既有集成测试与 Playwright E2E：基线均为 **10/10 PASS** 与 **7/7 PASS**

---

## 六、数据库现状

- 当前迁移版本：**Version 1**（`src-tauri/migrations/001_init.sql`）
- 现有数据表（10 张）：`schema_migrations`、`cities`、`user_settings`、`weather_cache`、`weather_history`、`weather_records`、`weather_alerts`、`radar_cache`、`ai_conversations`、`ai_messages`。
- 升级计划：通过 `002_v150_intelligence.sql`（Version 2）与 `003_v200_environment.sql`（Version 3）以纯增量事务迁移新增全部 18 张业务表及索引，确保已有用户数据与设置 100% 保留。

---

## 七、已知技术债务与改进点

1. `src-tauri/src/commands/mod.rs` 当前已达 1,294 行；v1.5.0/v2.0.0 新增命令应按域拆分为子模块（`commands/v2.rs` 等）避免单文件膨胀。
2. `src-tauri/src/database/mod.rs` 新增 18 张表 CRUD 同样采用模块化拆分（`database/v2.rs`），保持可读性与可维护性。
3. 缺少正式 `PRD.md`、`ROADMAP.md` 及 Mock Provider 显式隔离契约；将在本次演进中一并补齐。
4. `Cargo.toml` 中 `windows` crate 当前仅启用 `Devices_Geolocation` 与 `Foundation`，需增量补充 `Win32_UI_WindowsAndMessaging`、`Win32_Foundation`、`Win32_System_Diagnostics_Debug` 以原生安全支持 Windows 壁纸设置/读取与系统提示音。
