# Weather 产品需求文档（PRD.md）

> **文档版本**：v2.0.0  
> **覆盖演进阶段**：`v1.0.0`（桌面悬浮小组件基线）→ `v1.5.0`（智能化升级）→ `v2.0.0`（Intelligent Weather Desktop Environment）  
> **目标平台**：Windows 10（1809+，x64）/ Windows 11（x64）  
> **应用标识**：`com.weather.desktop`

---

## 一、产品愿景与演进定位

**Weather** 是一款基于 **Tauri 2 + Rust + React 19 + TypeScript + SQLite** 构建的 Windows 原生桌面气象环境。产品拒绝堆砌臃肿的广告与伪造数据，围绕 **「轻盈驻留、科学诚实、隐私本地化、可控智能化」** 四大核心价值，分三个版本完成从单一天气小组件到智能桌面气象环境的平滑演进：

| 版本阶段 | 产品定位 | 核心价值跃迁 | 数据库基线 |
| --- | --- | --- | --- |
| **v1.0.0** | 桌面悬浮天气小组件与气象中心 | 无边框玻璃拟态三态悬浮交互 + Open-Meteo / RainViewer / NWS 真实气象聚合 + BYOK AI 助手 | `001_init.sql`（10 张表） |
| **v1.5.0** | 智能气象决策工作台 | 引入解耦事件总线、6 维可追溯生活建议、全局 AI Copilot 侧边栏、三源天气时光机、天气日历、多模型气象可信度中心与昼夜氛围主题 | `002_v150_intelligence.sql`（累计 22 张表） |
| **v2.0.0** | 智能桌面气象环境（Intelligent Weather Desktop Environment） | 落地安全白名单天气自动化引擎、Windows 原生动态壁纸管理器、最小权限外部只读日历连接器与多目的地旅行天气规划器 | `003_v200_environment.sql`（累计 28 张表） |

---

## 二、目标用户画像与核心场景（Personas & JTBD）

| 用户画像 | 典型特征 | 核心痛点 | Weather v2.0.0 解决方案 |
| --- | --- | --- | --- |
| **1. 都市日常通勤者** | 每天固定时段上下班，关注穿衣、带伞、早晚温差与通勤路况 | 传统天气应用信息碎片化，只报数字不解释「为什么」；暴雨来临前常忘记查看 | **生活建议引擎**给出穿衣/出行 0–100 评分与可追溯气象依据；**自动化引擎**在降水概率 ≥ 60% 时自动推送 Windows 通知并展开小组件 |
| **2. 日程密集的职场与自由职业者** | 使用 Outlook / Google / ICS 管理会议、客户拜访与户外活动 | 日历与天气割裂，难以及时发现重要日程撞上雷暴、大风或极端温度 | **天气日历**按月/周/日叠加预报，自动为每条日程评估 `high/medium/low/unknown` 气象风险；**AI Copilot** 主动预警当日高风险日程 |
| **3. 户外运动、摄影与差旅人群** | 周末徒步/露营、追朝晚霞摄影或跨城多站出差旅行 | 多目的地行程查天气繁琐；超 16 天的远期出行常被某些应用用「编造预报」误导 | **摄影/运动/户外指数**直出黄金时段与能见度依据；**旅行规划器**提供 MapLibre 路线地图、0–100 天气评分、行李清单，并在超 16 天时诚实切换近 3 年历史气候均值 |
| **4. 注重隐私与科学严谨的 Windows 高级用户** | 反感静默定位与云端遥测，对「95% 准确度」等营销数字持怀疑态度，追求桌面美学 | 多数壁纸工具注入 `WorkerW` 易崩资源管理器；多数 AI 工具要求托管云账号或明文存 Key | **零遥测本地 SQLite** + **Windows 凭据管理器 BYOK**；**气象可信度中心**透明展示 ECMWF/GFS/ICON 真实分歧、40 成员集合离散度与历史 MAE 验证；**原生壁纸引擎**安全切换且退出自动还原 |

---

## 三、信息架构与交互形态

### 1. 三态桌面窗口无缝流转（完整保留 v1.0.0）

- **Compact 紧凑小组件**（小 `300×196` / 中 `344×236` / 大 `390×266`，逻辑像素）：常驻桌面角落，无边框半透明玻璃拟态，防误触拖拽与点击分离。
- **Expanded 展开卡片**（`432×670`）：单击小组件快速展开实时指标、逐小时趋势、核心生活建议与快捷入口。
- **Detail 完整详情中心**（`1040×730`）：承载 v2.0.0 的 **8 大主导航域** 与 **全局可折叠 AI Copilot 侧边栏**，按 `ESC` 键一键收起回小组件。

### 2. v2.0.0 八大主导航结构与 v1.0.0 零回归映射

```mermaid
flowchart LR
    Shell["Weather v2.0.0 Detail Shell (1040x730)"]
    Shell --> Home["1. Weather Home (home)"]
    Shell --> Ambient["2. Ambient & Wallpaper (ambient)"]
    Shell --> Intel["3. Intelligence (intelligence)"]
    Shell --> TimeM["4. Time Machine (time_machine)"]
    Shell --> Auto["5. Automation (automation)"]
    Shell --> Cal["6. Calendar (calendar)"]
    Shell --> Travel["7. Travel Planner (travel)"]
    Shell --> Settings["8. Settings (settings)"]
    Shell -.-> Copilot["全局可折叠侧边栏: AI Copilot Workspace"]

    Home --> H1["overview 概览"]
    Home --> H2["forecast 16天预报"]
    Home --> H3["radar RainViewer雷达"]
    Home --> H4["alerts 气象预警"]
    Home --> H5["cities 城市管理"]

    Intel --> I1["lifestyle 生活建议引擎"]
    Intel --> I2["confidence 气象可信度中心"]
```

- **100% 向下兼容**：v1.0.0 原有 8 个详情页全部保留，其中 5 个高频气象核心页收拢于 `Weather Home` 子导航，原 `history` 升级融入 `Time Machine`，原 `ai` 升级为全局可呼出的 `AI Copilot` 侧边栏工作空间，`settings` 延续并扩展系统配置。
- **36 个 v1.0.0 IPC 命令零破坏**：所有新能力通过增量命令域 `weatherV2Ipc`（`src/services/ipcV2.ts`）提供。

---

## 四、核心功能需求清单

### （一）完整保留的 v1.0.0 基础能力

1. **Windows 悬浮小组件外壳**：置顶、锁定位置、右键暗色玻璃菜单、系统托盘驻留、单实例保护、开机自启、多显示器/高 DPI 边界回弹恢复。
2. **Open-Meteo 全球真实气象数据**：15 项实时气象字段、48 小时逐小时预报、16 天逐日预报、US/EU AQI 及 PM2.5/PM10/CO/NO₂/O₃、中英文城市模糊搜索、本地 TTL 离线缓存与 `isStale` 过期标注。
3. **Windows 原生定位（WinRT `Geolocator`）**：默认关闭（`autoLocationEnabled = false`），仅在用户显式点击或开启后按需定位，绝不静默上报位置。
4. **MapLibre GL JS + RainViewer 雷达**：动态 `host + path` 帧清单、时间轴播放、显式标注免费档 2 小时过去帧与 `maxZoom = 7` 限制、三级底图容灾、绝不伪造未来外推回波。
5. **气象预警（NWS + `WeatherAlertProvider` Trait）**：严重度分级、基于 `alert_uid` 去重通知、已解除归档，对非美区诚实展示覆盖边界提示。
6. **动态天气 Canvas 背景与图标动画**：7 类天气场景（`clear` / `partly-cloudy` / `cloudy` / `fog` / `rain` / `snow` / `thunderstorm`）与昼夜适配，隐藏停帧、失焦/低功耗降频。
7. **SQLite 持久化与热备份恢复**：标准版 `%APPDATA%\com.weather.desktop\weather.db` 与绿色便携版 `./WeatherData/weather.db` 自动识别、WAL 模式、外键约束、在线热备份与结构校验恢复。
8. **Windows 安装包与便携版交付**：NSIS 安装包（静默安装/卸载）与独立便携可执行文件。

---

### （二）v1.5.0 & v2.0.0 新增 8 大业务模块 + 事件总线底座

#### 底座基础设施：Weather Event Bus（事件总线）
- **职责**：通过统一 Schema v2.0 的 `WeatherEvent`（`eventId`, `eventType`, `cityId`, `occurredAt`, `source`, `payload`, `schemaVersion`）与 `tokio::sync::broadcast` 解耦各领域模块。
- **能力**：30 秒滑动窗口去重（`dedup_cache`）、120 条内存环形队列、SQLite `weather_events_log`（保留最近 500 条）持久化审计，驱动 Ambient、Automation、AI Copilot、Calendar 与 Dynamic Wallpaper 联动。

#### 模块 1：Weather Ambient（氛围主题系统，`v1.5.0`）
- **内置主题**：初始化 6 套精选主题（`weather-auto-clear` 晴空蔚蓝、`weather-sunrise-gold` 晨曦金辉、`weather-sunset-amber` 落日琥珀、`weather-night-indigo` 静谧夜蓝、`weather-rain-slate` 烟雨青灰、`weather-snow-frost` 霜雪银白），持久化于 `desktop_themes`。
- **自动切换逻辑**：基于目标城市本地挂钟时间与当日日出/日落时间，按 **±45 分钟** 窗口计算太阳阶段（`sunrise` / `day` / `sunset` / `night`）。降水场景（雨/雷暴/雪）视觉优先级高于昼夜阶段，非降水天气自动跟随日出/日落/夜间切换；同时输出中文 `resolvedReason` 解释切换依据。
- **低功耗适配**：开启 `lowPowerMode` 时自动将 `animationIntensity` 从 `normal` 降级为 `low`。

#### 模块 2：Dynamic Wallpaper Manager（Windows 原生动态壁纸管理器，`v2.0.0`）
- **渲染与设置策略**：通过 Win32 原生 API `SystemParametersInfoW`（`SPI_GETDESKWALLPAPER` / `SPI_SETDESKWALLPAPER`）安全读写壁纸，采用 **零常驻后台渲染循环** 的按需程序化 PNG 渲染器（正常模式 `1920×1080`，低功耗模式 `1280×720`），包含三段式天空渐变防色带抖动、日月/雷电径向辉光、体积云层、星空、斜雨丝、景深雪花与层状雾带，通过「临时文件写入 + 原子重命名」输出至应用数据目录 `<db_dir>/wallpapers/`。
- **壁纸方案与自定义保护**：内置 3 套程序化天气壁纸方案（晴空、雨雪、极光夜空），支持用户新增 `custom_image` 自定义图片方案（持久化于 `wallpaper_profiles`）。使用自定义图片时**直接引用用户原路径，绝不覆写、裁剪或修改原文件**。
- **生命周期安全保障**：首次启用时严格仅捕获一次用户原始桌面壁纸路径（`original_wallpaper_path`），后续天气自动切换绝不覆盖该基线；支持手动暂停/恢复（暂停期间新天气入队 `pending_scene`，恢复后自动应用最新场景）、多显示器数量感知（`monitorCount`），以及一键还原与**退出应用（`quit_app` / `Drop`）自动恢复原始壁纸**（`restore_on_exit` 默认开启）。

#### 模块 3：Weather Lifestyle Engine（生活建议引擎，`v1.5.0`）
- **六大生活维度**：`clothing`（穿衣）、`exercise`（运动）、`commute`（出行）、`laundry`（洗晒）、`photography`（摄影）、`outdoor`（户外活动），持久化于 `lifestyle_recommendations`。
- **可追溯评分体系**：每项维度均基于实时天气、未来 6/12 小时预报、空气质量、UV、能见度、日出日落等真实字段确定性计算 `0–100` 评分、等级、摘要、可执行 `tips[]` 与结构化依据 `evidence[]`（指标名、真实读数、影响解读）。
- **AI 解释增强与降级**：支持按需调用 BYOK 模型生成 45~85 字自然中文解读（严格禁止编造未给出数值）；未配置 Key 或调用失败时无缝填充确定性本地规则解读（`local_rule_engine`）。

#### 模块 4：Weather AI Copilot Workspace（独立 AI 副驾驶侧边栏，`v1.5.0`）
- **独立侧边栏体验**：可在任意主导航视图中随时呼出/收起，展示当前模式标签（`AI 模型协同模式` vs `本地规则引擎模式`）、城市实况简报标题、按严重度排序的主动天气洞察卡片、多轮对话与近期 AI 行动日志。
- **主动天气洞察**：无需消耗外部 LLM Token，本地实时基于生效预警、未来 12 小时降雨概率 ≥ 50%、日温差 ≥ 10°C / 冰冻 / 高温、AQI > 100、UV ≥ 6、当日中高风险日程与低分生活指数（< 50）自动生成 `warning` / `advisory` / `info` 洞察卡片，每张附带一键追问提示词（`suggestedPrompt`）。
- **BYOK 安全与本地降级**：复用 Windows 凭据管理器加密存储 Key，每次对话留存上下文快照（`ai_contexts`）与延迟/模式审计日志（`ai_action_logs`）；离线或无 Key 时由 9 场景本地规则引擎完整兜底。详参 [AI_COPILOT.md](./AI_COPILOT.md)。

#### 模块 5：Weather Time Machine & Annual Wrapped（天气时光机与年度报告，`v1.5.0`）
- **三源严格分列时间轴**：在 `timeline_snapshots` 与前端视图中强制隔离三类数据源，绝不混用：
  1. `historical_reanalysis`：Open-Meteo 历史再分析模型（Archive/ERA5，覆盖 1940 年至 `today - 5 天`）；
  2. `historical_forecast`：本机 SQLite `forecast_runs` 留存的历史预报归档快照；
  3. `local_record`：本机 SQLite `weather_records` 按日聚合的软件运行期实况采集记录。
- **年度天气报告与 Weather Wrapped 海报**：支持查询 `1940` 至当年（自动截断至 `today - 5 天` 归档截止日）的年度统计（极值高温/低温/降水/大风日、晴/云/雨/雪天数、12 个月气候柱状/折线数据），缓存于 `annual_weather_reports`；基于真实指标确定性生成 5 类年度气候画像（`冰雪守望者`、`细雨漫步者`、`阳光收藏家`、`四季鲜明之城`、`四季均衡之城`）及可导出 Wrapped 海报数据，强制展示非地面站年报免责声明。

#### 模块 6：Weather Calendar & External Read-Only Connectors（天气日历与只读连接器，`v1.5.0` / `v2.0.0`）
- **三视图天气日历**：支持月（Month）、周（Week）、日（Day）视图，本地默认内置 `本地天气日程` 源并支持手工增删日程。
- **RFC 5545 ICS 解析与容错**：支持折行展开、UTC / IANA / Windows 时区映射、夏令时跳变合规处理、`VALUE=DATE` 全天事件、`DURATION` 与单条异常日程隔离跳过告警。
- **日程天气风险评估**：自动匹配 48h 逐小时或 16 天逐日预报写入 `calendar_weather_links`，输出 `high` / `medium` / `low` / `unknown` 四级风险与行动建议；超 16 天诚实标记 `unknown`。
- **外部只读连接器（v2.0.0）**：支持标准 ICS、Microsoft Outlook 发布只读 `.ics`、Google 日历私密只读 `.ics` 三类连接器，强制 `access_scope = "read_only"` 并提供一键撤销授权与清空链接工作流。详参 [CALENDAR.md](./CALENDAR.md)。

#### 模块 7：Weather Confidence Center（气象可信度中心，`v1.5.0`）
- **多模型真实对比**：并行拉取 Open-Meteo 上 **ECMWF IFS 0.25°**、**NOAA GFS Seamless** 与 **DWD ICON Seamless** 未来 3 天逐小时温度与降水概率，计算逐小时极差 `spreadTemp` 与平均模型温差。
- **40 成员集合离散度**：拉取 Open-Meteo Ensemble API（DWD ICON 40 成员），逐小时计算精确 `P10 / P50 / P90` 分位区间与样本标准差 `stdDevTemp`。
- **数据源健康与延迟追踪**：通过 `data_source_status` 持久化记录各上游服务的 `healthy / degraded / offline / mock` 状态、实时延迟（ms）与数据滞后秒数。
- **历史预报误差验证**：将 `forecast_runs` 归档预报与后续观测/再分析数据自动对齐，计算各提前期（`lead_days`）的最高温/最低温/降水绝对误差与总体 MAE（`forecast_verifications`），并强制展示科学声明。详参 [WEATHER_CONFIDENCE.md](./WEATHER_CONFIDENCE.md)。

#### 模块 8：Weather Automation Engine（天气自动化引擎，`v2.0.0`）
- **规则模型**：`Trigger（7 类）→ Condition（5 类，AND/OR 组合）→ Action（仅 5 类安全白名单）`，遵循 JSON Schema v2.0 与自动递增 `rule_version`。
- **可视化节点编辑器与防抖可靠执行**：支持可视化节点编排与手动测试试运行（`isTest = true`）；执行层内置基于 `dedup_key` 的冷却去重防重入、`0..=5` 次有界失败重试与完整审计日志（`automation_executions`）；预置 2 条默认关闭的入门规则模板。
- **绝对安全红线**：前后端与存储层三重拦截，**严禁执行任意 PowerShell / CMD / Shell 命令**。详参 [AUTOMATION.md](./AUTOMATION.md)。

#### 模块 9（v2.0.0 核心业务域）：Weather Travel Planner（旅行天气规划器，`v2.0.0`）
- **多目的地行程与路线地图**：支持创建多个旅行计划（`travel_plans`）、按顺序编排多座目的地城市与起止日期（单站自动上限 31 天），并在 MapLibre 交互地图上可视化路线连线与站点气象评分。
- **0–100 气象出行评分与行李/活动建议**：基于温度舒适度、降水与雨日比例、风速三维度确定性打分，并生成带具体气象数值依据的中文打包清单与室内外活动推荐。
- **16 天边界诚实策略**：16 天内拉取 Open-Meteo 实时预报；超出 16 天自动并发拉取近 3 年同期历史再分析数据聚合统计均值，并强制标注 `isClimateEstimate = true` 与参考免责声明。详参 [TRAVEL_PLANNER.md](./TRAVEL_PLANNER.md)。

---

## 五、非功能性需求（NFR）

| 类别 | 强制要求与验收标准 |
| --- | --- |
| **隐私与本地优先** | 全部业务数据存储于本机 SQLite，零第三方埋点、零遥测上报；AI API Key 仅存 Windows 凭据管理器（DPAPI），绝不明文入库或暴露给前端；地理定位默认关闭且按需授权；外部日历严守只读权限。 |
| **科学诚实与数据溯源** | 禁止任何伪造天气、伪造雷达回波、伪造远期预报或伪造置信度评分；所有模块输出均携带 `dataSource` 标识；测试用 `MockWeatherProvider` 严格隔离，强制写入 `mock_weather_provider_test_only` 与 `[MOCK 测试数据]` 警告横幅，严禁混入生产视图。 |
| **安全白名单与最小权限** | Automation 严格限定 5 类内置安全动作，禁用一切 Shell/PowerShell/CMD 执行；Tauri `capabilities/default.json` 遵循最小权限声明；外链打开仅放行 `http://` 与 `https://`；全量 SQL 采用参数化绑定。 |
| **低功耗与高性能** | 动态壁纸零后台轮询渲染（事件触发时单次生成 PNG）；低功耗模式下壁纸降分辨率至 `1280×720`、氛围动效降级为 `low`；隐藏到托盘完全停绘 Canvas；MapLibre 与 Recharts 仅按需挂载并及时释放 WebGL 上下文；Release 构建开启 `lto`、`opt-level="s"` 与 `strip`。 |
| **离线韧性与平滑升级** | 离线时自动回退 SQLite 历史缓存并显式标示 `isStale`；AI 无 Key 或上游超时自动回退本地规则引擎；数据库迁移 `001 → 002 → 003` 采用纯增量事务，保证 v1.0.0 老用户城市、设置、缓存与对话 100% 保留。 |

---

## 六、产品与架构关键决策记录（Decision Log / ADR）

| 编号 | 决策主题 | 最终选型 | 放弃方案 | 决策依据与权衡 |
| --- | --- | --- | --- | --- |
| **ADR-01** | Automation 动作边界 | 仅允许 5 类安全内置动作（通知、切换主题、展开小组件、Win32 `MessageBeep`、AI 摘要） | 允许用户配置任意 PowerShell / CMD / Shell 脚本动作 | 若开放任意命令执行，一旦出现规则导入社工攻击、SQLite 本地篡改或前端 XSS，将直接放大为本机远程代码执行（RCE），且极易触发企业终端安全软件与 SmartScreen 拦截；白名单动作可在零 RCE 风险下覆盖 95% 桌面气象自动化需求。 |
| **ADR-02** | Windows 动态壁纸实现机制 | 原生 Win32 `SystemParametersInfoW` + 事件驱动的按需程序化 PNG 渲染引擎 | 向桌面 `Progman` / `WorkerW` 句柄注入常驻 WebView/DX 渲染窗口 | `WorkerW` 注入属于未公开的 Windows Shell 内部实现，在 Win11 23H2/24H2 更新、多屏不同 DPI 拼接、锁屏唤醒与 Explorer 重启时频繁出现黑屏、图标遮挡、窗口错位与持续 GPU 耗电；原生 `SystemParametersInfoW` 零常驻 GPU 消耗、天然兼容多屏、绝不修改用户原图且退出可 100% 还原。 |
| **ADR-03** | 外部日历连接器权限模型 | 最小权限只读模式（`access_scope = "read_only"`），默认采用零写入只读 ICS 订阅（含 Outlook/Google 只读 `.ics` 链接）与一键撤销清空 | 强制申请可写 OAuth 权限（如 `Calendars.ReadWrite`） | 天气应用仅需读取日程时间与地点即可完成风险评估，没有任何写入用户云端日历的正当理由；零写入模型彻底消除误删/篡改用户日程风险，也免去云端代理服务器与 OAuth 客户端密钥托管隐患（v2.x 计划扩展的 OAuth PKCE 亦将严格限定只读 Scope）。 |
| **ADR-04** | 气象可信度表达方式 | 分离展示多模型温差（ECMWF/GFS/ICON）、40 成员集合分位离散度（P10/P50/P90 & `std_dev`）、数据源延迟与历史 MAE 验证 | 输出单一包装的「预报准确度 94%」或「五星可信度」伪指标 | 数值天气模型间的一致性仅代表模型分歧小，不等于真实准确（系统性初值或微气候误差会导致多模型同时错报）。坚持呈现原始统计指标与持续的历史 MAE 验证，守住科学诚实底线。 |
| **ADR-05** | 旅行规划超 16 天处理策略 | 16 天内用 Open-Meteo 实时预报；超出 16 天自动切换近 3 年同期 Open-Meteo 历史再分析统计均值并强制展示免责声明 | 线性外推/编造 30~90 天逐日天气预报，或直接报错不可用 | 大气混沌特性决定了确定性数值天气预报的可靠上限约为 10~16 天。超过 16 天后使用真实近 3 年同期历史气候统计既能提供实用的季节穿衣与降水倾向参考，又诚实区分「预报」与「气候参考」。 |
| **ADR-06** | 跨模块通信机制 | 进程内 `tokio::sync::broadcast` + 30 秒去重缓存 + SQLite `weather_events_log` 审计表 | 引入外部消息队列或在命令层硬编码同步调用链 | 桌面端单进程架构无需外部中间件运维开销；统一 `WeatherEvent` Schema v2.0 既解耦了 8 大业务模块，又让诊断视图与测试能够回放验证事件流。 |
| **ADR-07** | AI 能力接入模式 | BYOK（用户自备 OpenAI 兼容端点）+ Windows 凭据管理器 + 确定性本地规则引擎双轨 | 内置绑定云账号的封闭订阅服务 | 兼顾零强制付费、数据不经过第三方中转、兼容国内外商业模型及本地 Ollama，同时保障无 Key 或断网时所有核心生活/气象建议仍 100% 可用。 |

---

## 七、关联专项文档索引

- **版本演进路线图**：[ROADMAP.md](./ROADMAP.md)
- **天气自动化引擎设计**：[AUTOMATION.md](./AUTOMATION.md)
- **AI Copilot 副驾驶工作空间**：[AI_COPILOT.md](./AI_COPILOT.md)
- **天气日历与只读连接器**：[CALENDAR.md](./CALENDAR.md)
- **气象可信度中心科学规范**：[WEATHER_CONFIDENCE.md](./WEATHER_CONFIDENCE.md)
- **旅行天气规划器设计**：[TRAVEL_PLANNER.md](./TRAVEL_PLANNER.md)
- **系统现状审计报告**：[PROJECT_AUDIT.md](./PROJECT_AUDIT.md)
