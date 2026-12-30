# Weather v2.0.0 — Intelligent Weather Desktop Environment

> 受 Apple Weather 启发打造的 Windows 10/11 智能桌面气象环境（Intelligent Weather Desktop Environment）。

**Weather v2.0.0** 基于 **Tauri 2 + Rust + React 19 + TypeScript + SQLite** 构建，在完整保留 `v1.0.0` 轻盈玻璃拟态三态悬浮小组件、真实全球天气聚合、RainViewer 降水雷达与离线本地持久化能力的基础上，经由 `v1.5.0`（智能化升级）与 `v2.0.0`（智能桌面气象环境）演进，引入统一 **Weather Event Bus（事件总线）**、**8 大智能桌面环境模块** 与 **全球 4 大区域官方气象预警源（CMA/NMC、NWS、MeteoAlarm、JMA）**，全面升级为隐私本地优先、科学诚实可追溯、安全可控的 Windows 桌面气象工作台。

---

## 核心特性总览

### 一、v2.0.0 新增 8 大智能桌面环境模块 + 事件总线底座

| 模块 | 版本 | 核心能力 |
| --- | :---: | --- |
| **Weather Event Bus（事件总线）** | `v1.5.0` / `v2.0.0` | 统一 `WeatherEvent` Schema v2.0 与 `tokio::sync::broadcast` 进程内分发，内置 30 秒滑动窗口去重、120 条内存环形缓冲区与 `weather_events_log`（近 500 条）审计日志，通过 Tauri `weather-event` 驱动全模块联动。 |
| **1. Weather Ambient（桌面氛围主题）** | `v1.5.0` | 内置 6 套天气/昼夜主题（晴空蔚蓝、晨曦金辉、落日琥珀、静谧夜蓝、烟雨青灰、霜雪银白）；按城市当地时间与日出/日落 **±45 分钟** 自动切换，降水天气视觉优先，低功耗模式自动降级动效强度。 |
| **2. Dynamic Wallpaper Manager（原生动态壁纸）** | `v2.0.0` | 基于 Win32 原生 `SystemParametersInfoW` API 与零常驻渲染循环的程序化 PNG 引擎（正常 `1920×1080` / 低功耗 `1280×720`）；内置 3 套方案并支持自定义图片（绝不覆写原文件），支持暂停排队、多屏感知与**退出自动恢复用户原始壁纸**。 |
| **3. Weather Lifestyle Engine（生活建议引擎）** | `v1.5.0` | 覆盖 **穿衣、运动、出行、洗晒、摄影、户外** 6 大维度 0–100 确定性评分，每项均附带可追溯实测依据（`WeatherEvidence[]`），支持按需调用 BYOK AI 生成中文解读并兜底本地规则叙述。 |
| **4. AI Copilot 独立侧边栏（`Ctrl+K`）** | `v1.5.0` / `v2.0.0` | 任意导航页下按 `Ctrl+K` 随时呼出右侧停靠工作空间；零外部 Token 本地生成分级主动天气洞察（预警、降雨、温差、AQI、UV、高风险日程、低分指数），留存上下文快照（`ai_contexts`）与行动日志（`ai_action_logs`），支持 BYOK 兼容端点与 9 场景本地规则引擎降级。 |
| **5. Weather Time Machine & Wrapped（时间机器）** | `v1.5.0` | 严格分列「Open-Meteo 历史再分析 / SQLite 历史预报归档 / 本机运行期实况记录」三源时间轴；支持 1940 年至当年的年度天气报告、5 类气候人格与 **`900×1120` Weather Wrapped PNG 海报一键导出**。 |
| **6. Weather Calendar & 只读日历连接器** | `v1.5.0` / `v2.0.0` | 月/周/日三视图天气日历、RFC 5545 容错 ICS 解析器（折行、IANA/Windows 时区、DST 跳变、`DURATION`）、四级日程气象风险评估（`high/medium/low/unknown`）；支持标准 ICS URL、Microsoft Outlook 发布只读 `.ics` 与 Google 日历私密只读 `.ics` 连接器，严格锁死 `read_only` 权限并支持一键撤销授权。 |
| **7. Weather Confidence Center（气象可信度中心）** | `v1.5.0` | 并行对比 **ECMWF IFS 0.25° / NOAA GFS / DWD ICON** 三家全球数值模式 72 小时温差与降水概率、拉取 **Open-Meteo 40 成员 ICON 集合预报**计算 `P10 / P50 / P90` 与样本标准差、实时监控数据源健康与延迟、归档并验证历史预报 MAE 误差，**绝不伪造百分比置信度**。 |
| **8. Weather Automation Engine（天气自动化引擎）** | `v2.0.0` | 可视化节点编辑器编排 `Trigger（7 类）→ Condition（5 类，AND/OR）→ Action（仅 5 类安全白名单）`；支持规则版本化（Schema v2.0）、冷却去重防重入、0..5 次有界重试、手动试运行与执行审计；三重防线**严禁执行任意 PowerShell / CMD / Shell 命令**。 |
| **9. Weather Travel Planner（旅行天气规划器）** | `v2.0.0` | 多目的地行程 CRUD、MapLibre 交互式路线地图、0–100 天气适宜度评分、带真实气象依据的行李清单与活动推荐；严守 **16 天预报边界**，超 16 天自动切换近 3 年同期 Open-Meteo 历史再分析统计均值并显式标注免责声明。 |

### 二、100% 完整保留的 v1.0.0 核心基础能力

| 模块 | 核心能力 |
| --- | --- |
| **三态桌面悬浮小组件** | 无边框半透明暗色玻璃拟态界面，支持 **Compact（小/中/大）→ Expanded（432×670）→ Detail（1040×730，8 大主导航）** 平滑流转；防误触拖拽、置顶、锁定位置、右键菜单、`ESC` 收起、系统托盘驻留、单实例保护、开机自启与多屏高 DPI 边界校准。 |
| **Open-Meteo 全球实时天气与 16 天预报** | 免 API Key 接入 15 项实时气象字段、48 小时逐小时预报、16 天逐日预报、US/EU AQI 及 PM2.5/PM10/CO/NO₂/O₃、中英文城市模糊搜索、本地 TTL 缓存与离线 `isStale` 过期标注，严格保留目标城市本地时区。 |
| **Windows 原生按需定位** | 基于 WinRT `Windows.Devices.Geolocation.Geolocator` 与 BigDataCloud 反地理编码；默认关闭（`autoLocationEnabled = false`），绝不静默采集或上报位置。 |
| **RainViewer 天气雷达** | MapLibre GL JS v5 三级容灾深色底图（OpenFreeMap → CARTO Dark Matter → 离线网格）叠加 RainViewer 实时降水回波；支持时间轴播放、逐帧步进与透明度调节，透明标注免费档过去 ~2 小时历史帧与 `maxZoom = 7` 限制，绝不伪造未来回波。 |
| **全球 4 大区域官方气象预警** | 基于可扩展 `WeatherAlertProvider` Trait 与 `AlertProviderRegistry` 统一接入 **中国气象局/中央气象台（CMA/NMC）**、**美国国家气象局（NWS）**、**欧洲 MeteoAlarm（EUMETNET）** 与 **日本气象厅（JMA）** 实时官方预警；支持 CAP 严重级别归一化、`alert_uid` 去重通知与已解除归档，覆盖区外诚实提示。 |
| **SQLite 本地持久化与便携版** | `rusqlite 0.32`（`bundled`, `backup`）WAL 模式 + 外键约束，3 阶段事务迁移（Schema v3，29 张表）、一键在线热备份与完整性校验恢复；支持标准安装版（`%APPDATA%\com.weather.desktop\weather.db`）与绿色便携版（`./WeatherData/weather.db`），从 v1.0.0 升级 100% 保留既有数据。 |

---

## 技术栈

| 层级 | 技术选型 | 版本 / 关键特性 |
| --- | --- | --- |
| **桌面运行时** | Tauri 2 | `tauri 2`（`tray-icon`, `image-png`）、`@tauri-apps/api ^2.2.0`、`@tauri-apps/cli ^2.2.7` |
| **后端语言与异步引擎** | Rust + Tokio | Rust Edition 2021、`tokio 1`、`async-trait 0.1`、`thiserror 2`、`uuid 1`、`chrono 0.4`、`chrono-tz 0.10` |
| **壁纸与图形渲染** | Rust `image` + Canvas 2D | `image 0.25`（PNG 编码，零常驻循环程序化大气壁纸渲染）、HTML5 Canvas（`900×1120` Wrapped 海报导出） |
| **前端框架与语言** | React + TypeScript | React `19.0.0`、TypeScript `5.7.3`、Vite `6.1.0` |
| **状态管理** | Zustand | `zustand 5.0.3`（`useWeatherStore.ts` + `useV2Store.ts` 双 Store 协同） |
| **界面样式与动效** | Tailwind CSS + Framer Motion | `tailwindcss 3.4.17`、`framer-motion 12.4.7`、`lucide-react 0.475.0` |
| **数据图表与地图** | Recharts + MapLibre GL JS | `recharts 2.15.1`、`maplibre-gl 5.1.0`（降水雷达 + 多目的地旅行路线图） |
| **本地数据库** | SQLite (`rusqlite`) | `rusqlite 0.32`（`bundled`, `backup`），自动执行 `001 → 002 → 003` SQL 迁移（29 张表） |
| **网络与安全凭据** | Reqwest + Keyring | `reqwest 0.12`（`json`, `rustls-tls`）、`keyring 3`（`windows-native` Windows 凭据管理器 DPAPI） |
| **Windows 原生集成** | WinRT / Win32 + Tauri Plugins | `windows 0.58`（`Devices_Geolocation`, `Win32_UI_WindowsAndMessaging`, `Win32_System_Diagnostics_Debug`）、`autostart`、`notification`、`opener`、`single-instance` |
| **测试与质量保障** | Vitest + Playwright + Cargo Test | `vitest 3.0.5`、`@testing-library/react 16.2.0`、`@playwright/test 1.50.1`、`MockWeatherProvider` 测试隔离 |

---

## 目录结构

```text
Weather/
├── docs/                          # 项目完整技术、产品、安全与用户文档（共 16 份）
│   ├── README.md                  # 项目总览与开发者快速上手
│   ├── PRD.md                     # 产品需求文档与核心架构决策日志（ADR）
│   ├── PROJECT_AUDIT.md           # v1.0.0 基线现状审计报告
│   ├── ROADMAP.md                 # v1.0.0 -> v1.5.0 -> v2.0.0 -> v2.x 演进路线图
│   ├── INSTALL.md                 # Windows 10/11 安装、v1->v2 无缝升级、便携版与卸载指南
│   ├── USER_GUIDE.md              # 终端用户完整使用手册（8 大主导航 + Ctrl+K Copilot）
│   ├── ARCHITECTURE.md            # v2.0.0 分层架构、Event Bus、8 大服务与安全设计
│   ├── DATABASE.md                # SQLite Schema v3（29 张表）、迁移与热备份规范
│   ├── API.md                     # 全部 73 个 Tauri IPC 命令、WeatherEvent 与外部 API 参考
│   ├── AUTOMATION.md              # 天气自动化引擎与 5 动作白名单安全规范
│   ├── AI_COPILOT.md              # AI Copilot 侧边栏、上下文快照与凭据安全规范
│   ├── CALENDAR.md                # 天气日历、RFC 5545 ICS 解析与只读连接器规范
│   ├── WEATHER_CONFIDENCE.md      # 多模型对比、40 成员集合离散度与历史 MAE 科学规范
│   ├── TRAVEL_PLANNER.md          # 旅行天气规划器与 16 天预报边界规范
│   ├── TEST_REPORT.md             # 自动化测试、实机验证与性能实测报告
│   └── CHANGELOG.md               # 版本变更日志（[2.0.0] / [1.5.0] / [1.0.0]）
├── scripts/                       # 辅助构建、图标生成与 Windows 实机验收脚本
├── src/                           # React 19 + TypeScript 前端工程
│   ├── animations/                # WMO 动态天气背景 (WeatherBackground) 与图标动画
│   ├── charts/                    # Recharts 逐小时、16 天、历史与多模型/集合图表
│   ├── components/                # GlassPrimitives、AiCopilotSidebar、WeatherWrappedPoster
│   ├── hooks/                     # 窗口焦点/可见性、定时刷新、快捷键与防误触拖拽 Hooks
│   ├── maps/                      # WeatherRadarMap（RainViewer）与 TravelRouteMap（路线图）
│   ├── pages/                     # DetailShell（8 大主导航）与各功能视图页面
│   ├── services/                  # 强类型 IPC 客户端：ipc.ts（36 命令）+ ipcV2.ts（37 命令）
│   ├── stores/                    # Zustand 状态树：useWeatherStore.ts + useV2Store.ts
│   ├── styles/                    # Apple Weather 暗色玻璃拟态 Design Tokens (tokens.css)
│   ├── types/                     # 前后端严格对称契约：weather.ts + v2.ts
│   ├── utils/                     # WMO 天气码映射、多单位换算与城市本地时区格式化
│   └── widgets/                   # CompactWidget、ExpandedWidget 与右键 ContextMenu
├── src-tauri/                     # Rust + Tauri 2 桌面后端工程
│   ├── capabilities/              # Tauri 2 最小权限声明 (default.json)
│   ├── icons/                     # 应用与系统托盘多尺寸图标
│   ├── migrations/                # SQLite 增量迁移：001_init.sql / 002_v150_intelligence.sql / 003_v200_environment.sql
│   ├── src/
│   │   ├── commands/              # IPC 命令层：mod.rs（36 基础命令）+ v2.rs（37 智能环境命令）
│   │   ├── database/              # SQLite 存储层：mod.rs（连接/迁移/热备份）+ v2.rs（19 张新表 CRUD 与种子）
│   │   ├── models/                # Rust Serde 领域模型：mod.rs + v2.rs（camelCase 对齐）
│   │   ├── providers/             # open_meteo / rainviewer / alerts（4 区域官方源）/ location / ai / mock（测试隔离）
│   │   ├── services/              # event_bus / weather_ambient / wallpaper_manager / lifestyle_engine / ai_copilot / time_machine / calendar_service / confidence_engine / automation_engine / travel_planner / rule_engine / secrets / window_manager
│   │   ├── error.rs               # 统一错误枚举 AppError -> AppErrorPayload
│   │   ├── lib.rs                 # 应用装配、73 命令注册、Event Bus 监听转发与退出壁纸恢复
│   │   └── main.rs                # Windows 桌面可执行入口
│   ├── Cargo.toml                 # Rust 依赖与 Release LTO/strip 体积优化配置
│   └── tauri.conf.json            # Tauri 窗口、安全与 NSIS 打包配置（v2.0.0）
├── tests/                         # 单元测试与 Playwright 端到端测试
├── package.json                   # 前端脚本与依赖清单（v2.0.0）
├── tailwind.config.js             # Tailwind 设计令牌映射
└── vite.config.ts                 # Vite 构建与 Vendor 分包配置
```

---

## 开发者快速开始

### 环境要求

- **操作系统**：Windows 10（1809+，x64）或 Windows 11（x64）
- **Node.js**：v18.18+ 或 v20 LTS（Windows PowerShell 下请使用 `npm.cmd`）
- **Rust 工具链**：通过 `rustup` 安装 Stable MSVC 工具链，并安装 **Visual Studio Build Tools（C++ 桌面开发工作负载）**
- **WebView2 Runtime**：Windows 11 原生内置；Windows 10 若缺失请安装 Microsoft Edge WebView2 Evergreen Runtime

### 常用开发命令（Windows PowerShell）

```powershell
# 1. 安装前端依赖
npm.cmd install

# 2. 启动 Tauri 桌面开发模式（自动拉起 Vite 1420 端口并编译 Rust 后端）
npm.cmd run tauri dev

# 3. 前端类型检查与单元测试
npm.cmd run lint
npm.cmd run test

# 4. 运行 Rust 后端单元测试与集成测试
Set-Location src-tauri; cargo test; Set-Location ..

# 5. 运行 Playwright 端到端测试
npm.cmd run test:e2e

# 6. 构建 Windows 生产版本与 NSIS 安装包
npm.cmd run tauri build
```

构建完成后，生产安装包与可执行产物位于 `src-tauri/target/release/` 及 `src-tauri/target/release/bundle/nsis/` 目录（如 `Weather_2.0.0_x64-setup.exe`）。

---

## 完整文档索引（全套 16 份）

### 产品规划与版本治理
- **[项目总览 (README.md)](./README.md)** — 项目介绍、特性全景、技术栈与开发快速开始
- **[产品需求文档 (PRD.md)](./PRD.md)** — 产品愿景、用户画像、信息架构与核心架构决策日志（ADR-01~07）
- **[项目现状审计 (PROJECT_AUDIT.md)](./PROJECT_AUDIT.md)** — `v1.0.0` 基线盘点与向 `v2.0.0` 演进的兼容性评估
- **[版本演进路线图 (ROADMAP.md)](./ROADMAP.md)** — `v1.0.0 → v1.5.0 → v2.0.0 → v2.x` 分阶段里程碑与升级矩阵
- **[版本变更日志 (CHANGELOG.md)](./CHANGELOG.md)** — `[2.0.0]`、`[1.5.0]` 与 `[1.0.0]` 完整变更记录

### 安装、使用与验收
- **[安装与部署指南 (INSTALL.md)](./INSTALL.md)** — Windows 10/11 全新安装、`v1.0.0 → v2.0.0` 无缝原地升级、便携版与卸载说明
- **[用户使用手册 (USER_GUIDE.md)](./USER_GUIDE.md)** — 三态小组件、8 大主导航、`Ctrl+K` Copilot、动态壁纸安全、日历连接器与 Wrapped 海报导出
- **[测试验收报告 (TEST_REPORT.md)](./TEST_REPORT.md)** — Rust/Vitest/Playwright 自动化测试、实机验收清单与性能实测记录

### 核心系统与接口规范
- **[系统架构设计 (ARCHITECTURE.md)](./ARCHITECTURE.md)** — `v2.0.0` 分层架构、Weather Event Bus、独立 Rust 服务、安全架构与多屏 DPI 管理
- **[数据库设计规范 (DATABASE.md)](./DATABASE.md)** — SQLite Schema v3（全部 29 张表）、增量迁移、三源数据溯源与在线热备份恢复
- **[IPC 与外部接口参考 (API.md)](./API.md)** — 全部 73 个 Tauri IPC 命令、`WeatherEvent` 事件契约、多模型/集合 API 与 4 区域官方预警接口

### v1.5.0 / v2.0.0 专项模块设计文档
- **[天气自动化引擎 (AUTOMATION.md)](./AUTOMATION.md)** — `Trigger → Condition → Action` Schema v2.0、冷却重试与 5 动作安全白名单规范
- **[AI Copilot 工作空间 (AI_COPILOT.md)](./AI_COPILOT.md)** — 全局侧边栏、零 Token 主动天气洞察、上下文快照、Windows 凭据管理与规则降级
- **[天气日历与只读连接器 (CALENDAR.md)](./CALENDAR.md)** — 月/周/日视图、RFC 5545 ICS 解析器、日程气象风险与零写入只读连接器安全设计
- **[气象可信度中心 (WEATHER_CONFIDENCE.md)](./WEATHER_CONFIDENCE.md)** — ECMWF/GFS/ICON 对比、40 成员集合离散度、数据源健康与历史 MAE 验证规范
- **[旅行天气规划器 (TRAVEL_PLANNER.md)](./TRAVEL_PLANNER.md)** — 多目的地行程、MapLibre 路线图、0–100 评分与 16 天预报边界政策

---

## 数据来源与致谢

Weather v2.0.0 严守 **「零伪造天气、零虚假置信度、数据来源 100% 可追溯」** 原则（测试用 `MockWeatherProvider` 严格隔离且强制标注 `[MOCK 测试数据]`）。所有真实气象、地图与地理数据均来自以下公开权威服务并严格遵循其使用条款：

- **全球预报、地理编码、空气质量、历史再分析、多模型对比与集合预报**：由 [Open-Meteo](https://open-meteo.com/) 提供（Forecast API、Geocoding API、Air Quality API、Historical Weather Archive / ERA5 API、**Multi-Model API** `ecmwf_ifs025 / gfs_seamless / icon_seamless`、**Ensemble API** DWD ICON 40-member），相关数值模式与再分析数据遵循 CC BY 4.0 许可协议。
- **降水天气雷达图层**：由 [RainViewer](https://www.rainviewer.com/api.html) Weather Maps API 提供（严格遵守免费档约 2 小时历史帧、无未来外推与 `maxZoom = 7` 限制，页面常驻署名 `Radar data © RainViewer`）。
- **全球 4 大区域官方气象灾害预警**：
  - **中国大陆（CMA / NMC）**：中国气象局 / 中央气象台 [National Meteorological Center (nmc.cn)](https://www.nmc.cn/) 公开气象预警接口；
  - **美国及属地（NWS）**：美国国家气象局 [National Weather Service (NWS / NOAA)](https://www.weather.gov/documentation/services-web-api) CAP GeoJSON 官方接口；
  - **欧洲多国（MeteoAlarm）**：欧洲气象网络 [EUMETNET MeteoAlarm](https://meteoalarm.org/) 官方 CAP / Atom 灾害预警订阅源；
  - **日本（JMA）**：日本气象厅 [Japan Meteorological Agency (JMA Bosai)](https://www.jma.go.jp/bosai/) 公开气象警报/注意报 JSON 接口。
- **交互地图底图与渲染引擎**：基于开源 [MapLibre GL JS](https://maplibre.org/) 构建，主底图由 [OpenFreeMap](https://openfreemap.org/)（暗色矢量底图，© OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors）提供，容灾底图由 [CARTO Dark Matter](https://carto.com/) 提供，离线时回退本地深色网格样式。
- **按需反向地理编码**：用户主动触发 Windows WinRT 定位时，经由 [BigDataCloud](https://www.bigdatacloud.com/) 公开反向地理编码接口解析城市行政区划。
- **AI 能力（可选 BYOK）**：由用户自主配置并直连的 OpenAI 兼容模型服务提供，密钥仅加密保存在 Windows 凭据管理器中；无 Key 时由内置本地规则引擎完整提供服务。
