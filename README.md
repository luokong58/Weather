# Weather v2.0.0 — Intelligent Weather Desktop Environment

> 受 Apple Weather 启发打造的 Windows 10/11 智能天气桌面环境（Tauri 2 + Rust + React 19 + TypeScript + SQLite）。

Weather v2.0.0 在轻量桌面悬浮天气小组件的基础上，通过 **Weather Event Bus** 与 8 大独立业务引擎，将桌面天气全面演进为集实时气象、预报雷达、全球四大官方预警、智能生活建议、AI Copilot 侧边栏、时间机器与 Weather Wrapped、天气日历、科学可信度中心、桌面感知动态壁纸、白名单天气自动化与旅行气候规划于一体的完整 Windows 桌面应用。

---

## 核心特性

- **桌面悬浮小组件（Compact / Expanded / Full Detail）**：无边框半透明暗色玻璃拟态、始终置顶、防误触拖拽与缩放、自定义右键菜单、`ESC` 逐级收起、系统托盘驻留、单实例保护、开机自启与多显示器高 DPI 边界恢复。
- **实时天气、空气质量与 16 天预报**：接入 Open-Meteo Forecast / Geocoding / Air Quality / Historical Archive，覆盖 15 项实时气象字段、48 小时逐小时与 16 天逐日预报、AQI/PM2.5/PM10 与多单位转换。
- **全球四大官方实时气象预警**：原生接入 **中国气象局 / 中央气象台（CMA/NMC）**、**美国国家气象局（NWS）**、**日本气象厅（JMA，47 都道府县 58 气象台）**与 **欧洲气象预警网（MeteoAlarm，39 国 CAP/Atom）**，支持分级通知过滤与去重；未覆盖地区诚实标注暂不支持。
- **交互式天气雷达**：MapLibre GL JS + 三级容灾暗色底图（OpenFreeMap → CARTO → 离线网格）+ RainViewer 历史雷达帧播放（明确标注来源与 Z7 免费限制）。
- **Desktop Ambient & Dynamic Wallpaper**：日出/日落/夜间/天气自动主题切换；原生 Win32 `SystemParametersInfoW` 动态壁纸引擎（程序化 1080P 大气壁纸 + 自定义壁纸档案、不覆盖原文件、退出自动恢复原壁纸）。
- **Weather Lifestyle & Confidence Center**：穿衣/运动/出行/洗晒/摄影/户外 6 维评分与可追溯天气依据；ECMWF IFS / NOAA GFS / DWD ICON 多模型温差对比 + 40 成员集合预报（P10/P50/P90）+ 历史预报 MAE 验证（严禁伪造置信度）。
- **Weather AI Copilot（BYOK + 本地规则引擎）**：`Ctrl+K` 全局右侧工作空间、主动天气洞察、OpenAI 兼容接口（API Key 仅存 Windows 凭据管理器），无 Key 自动降级本地规则引擎。
- **Weather Time Machine & Weather Wrapped**：严格区分历史再分析、历史预报归档与本机采集记录；支持年度天气报告与高分辨率 `900×1120` PNG 海报导出。
- **Weather Calendar & 只读外部连接器**：月/周/日三视图、活动天气风险评估、RFC 5545 ICS 导入及只读 ICS / Outlook / Google 日历订阅与一键撤销授权。
- **Weather Automation**：可视化 `Trigger → Condition → Action` 节点流编辑器、冷却去重、失败重试与规则版本管理；三层白名单安全限制严禁任意 Shell/PowerShell 执行。
- **Weather Travel Planner**：MapLibre 多目的地路线地图、0–100 评分、行李与活动建议，超出 16 天预报期限自动切换近 3 年历史气候统计均值并明确标注。

---

## 快速安装与使用

前往本仓库 **[Releases](../../releases)** 下载：
- **`Weather_2.0.0_x64-setup.exe`**：Windows 10/11 NSIS 标准安装程序（数据存于 `%APPDATA%\com.weather.desktop\weather.db`）
- **`Weather_2.0.0_portable.exe`**：免安装绿色便携版（数据独立存于同级 `WeatherData\weather.db`）

### 源码构建（Windows PowerShell）

```powershell
npm.cmd install
npm.cmd run tauri dev     # 启动开发模式
npm.cmd run tauri build   # 构建 Windows Release 与 NSIS 安装包
```

### 运行测试

```powershell
npm.cmd run lint          # TypeScript 严格检查
npm.cmd run test          # Vitest 前端单元测试 (46 tests)
npm.cmd run test:e2e      # Playwright Headless Edge E2E (9 tests)
cargo test --manifest-path src-tauri\Cargo.toml  # Rust 单元与集成测试 (136 tests)
```

---

## 完整文档索引

- [详细项目说明](docs/README.md) · [产品需求文档 (PRD)](docs/PRD.md) · [版本路线图](docs/ROADMAP.md) · [演进审计报告](docs/PROJECT_AUDIT.md)
- [安装与升级指南](docs/INSTALL.md) · [用户使用手册](docs/USER_GUIDE.md) · [测试验收报告](docs/TEST_REPORT.md) · [更新日志](docs/CHANGELOG.md)
- [系统架构设计](docs/ARCHITECTURE.md) · [数据库设计 (SQLite 29 表)](docs/DATABASE.md) · [IPC 与外部 API 参考 (73 命令)](docs/API.md)
- [天气自动化安全设计](docs/AUTOMATION.md) · [AI Copilot 架构](docs/AI_COPILOT.md) · [天气日历与只读连接器](docs/CALENDAR.md) · [天气可信度中心](docs/WEATHER_CONFIDENCE.md) · [旅行天气规划](docs/TRAVEL_PLANNER.md)
