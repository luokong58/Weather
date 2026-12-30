# Weather Automation Engine 设计与安全规范（AUTOMATION.md）

> **模块归属**：Weather `v2.0.0`（Intelligent Weather Desktop Environment）  
> **核心代码**：`src-tauri/src/services/automation_engine.rs`、`src-tauri/src/database/v2.rs`  
> **持久化表**：`automation_rules`、`automation_executions`（`003_v200_environment.sql`）  
> **IPC 接口域**：`src/services/ipcV2.ts`（6 个强类型命令）

---

## 一、模块定位与核心模型（Trigger → Condition → Action）

**Weather Automation Engine** 是独立于基础天气拉取与界面渲染的事件驱动自动化引擎。用户可通过可视化节点编辑器构建「当某种气象事件发生 → 且满足附加条件 → 执行安全内置桌面动作」的自动化规则，实现诸如**强降雨前自动通知并切换雨景主题**、**高温预警时自动展开悬浮小组件并生成 AI 防暑简报**、**空气质量恶化时播放系统提示音**等桌面联动。

### 端到端执行流水线

```mermaid
flowchart TD
    Event["WeatherEvent Bus\n(WeatherUpdated / AlertDetected / SolarPhaseChanged)"] --> Load["加载已启用规则\nautomation_rules (enabled=1)"]
    Load --> EvalT["1. 触发器评估 evaluate_trigger\n(基于实时实况/预报/预警/太阳阶段)"]
    EvalT -->|不匹配| Stop1["跳过 (不触发)"]
    EvalT -->|匹配| EvalC["2. 条件链评估 evaluate_conditions\n(AND / OR 组合过滤)"]
    EvalC -->|不通过| Stop2["跳过 (记录未通过条件原因)"]
    EvalC -->|通过| Dedup["3. 冷却防抖检查\ncompute_dedup_key + is_rule_in_cooldown\n+ DB has_recent_automation_dedup"]
    Dedup -->|"命中冷却且 is_test=false"| SkipLog["写入审计日志\nstatus = skipped_cooldown"]
    Dedup -->|"未命中或手动试运行 is_test=true"| SecCheck["4. 运行时安全二次校验\n所有 action.kind 必须 ∈ ALLOWED_ACTIONS"]
    SecCheck -->|拦截非法动作| FailSec["阻断执行并写入 failed\nSECURITY_REJECT_ACTION_MSG"]
    SecCheck -->|全部合法| Retry["5. 有界重试执行器\nmax_attempts = clamp(max_retries,0..5) + 1"]
    Retry --> Log["6. 持久化执行日志 automation_executions\n(success / retried_success / failed)"]
    Log -->|"成功且非试运行"| Mark["更新规则 last_triggered_at"]
```

---

## 二、JSON Schema v2.0 与规则版本化设计

### 1. 规则实体数据结构与 Schema v2.0

每条自动化规则以强类型结构存储于 `automation_rules` 表，其中 `trigger_json`、`conditions_json`、`actions_json` 采用 JSON Schema v2.0 序列化：

```json
{
  "schemaVersion": "2.0",
  "ruleVersion": 1,
  "name": "早高峰降雨预警与氛围联动",
  "description": "当未来6小时最高降水概率 >= 60% 且处于工作日早间时段时提醒带伞并切雨景主题",
  "enabled": true,
  "cooldownMinutes": 60,
  "maxRetries": 1,
  "trigger": {
    "kind": "precipitation_probability",
    "operator": "gte",
    "threshold": 60.0,
    "valueText": null
  },
  "conditions": [
    {
      "kind": "time_window",
      "logic": "and",
      "cityId": null,
      "startHour": 7,
      "endHour": 9,
      "minValue": null,
      "maxValue": null,
      "weatherScene": null
    },
    {
      "kind": "temperature_range",
      "logic": "and",
      "cityId": null,
      "startHour": null,
      "endHour": null,
      "minValue": 0.0,
      "maxValue": 40.0,
      "weatherScene": null
    }
  ],
  "actions": [
    {
      "kind": "windows_notification",
      "title": "降水概率提醒",
      "message": "未来6小时降水概率较高，出门请随身携带雨具。",
      "themeSlug": null,
      "soundKind": null
    },
    {
      "kind": "switch_ambient_theme",
      "title": null,
      "message": null,
      "themeSlug": "weather-rain-slate",
      "soundKind": null
    }
  ]
}
```

### 2. 支持的触发器（`ALLOWED_TRIGGERS`，7 类）

| `trigger.kind` | 评估数据来源 | 支持操作符（`ALLOWED_OPERATORS`） | 说明 |
| --- | --- | --- | --- |
| `temperature` | `bundle.current.temperature_2m`（°C） | `gt`, `gte`, `lt`, `lte`, `eq`, `any` | 实测气温阈值触发，自动校验 `is_finite()` |
| `precipitation_probability` | 未来 6 小时逐小时预报最大降水概率（%） | `gt`, `gte`, `lt`, `lte`, `eq`, `any` | 从当前小时起取连续 6 个预报点取最大值 |
| `wind_speed` | `bundle.current.wind_speed_10m`（km/h） | `gt`, `gte`, `lt`, `lte`, `eq`, `any` | 实时持续风速阈值触发 |
| `weather_alert` | `active_alerts`（排除 `resolved` / `expired`） | `any`, `contains`, `eq`, `gt`, `gte`, `lt`, `lte` | 支持按预警条数、关键字匹配或严重度等级（`minor/blue=1`, `moderate/yellow=2`, `severe/orange=3`, `extreme/red=4`）比较 |
| `air_quality` | `bundle.air_quality`（优先 `us_aqi`，缺失回退 `european_aqi`） | `gt`, `gte`, `lt`, `lte`, `eq`, `any` | 缺失空气质量数据时诚实返回不匹配 |
| `sunrise_sunset` | `ctx.solar_phase`（`sunrise` / `sunset` / `day` / `night`） | `any`, `eq`, `contains` | 支持中英文阶段匹配（如 `sunrise`/`日出`、`sunset`/`日落`） |
| `schedule` | `ctx.local_hour`（目标城市本地小时 `0..=23`） | `any`, `eq`, `contains`, `gt`, `gte`, `lt`, `lte` | 支持单小时阈值或逗号/空格分隔的时段列表（如 `"07:00, 18:00"`） |

### 3. 支持的附加条件（`ALLOWED_CONDITION_KINDS`，5 类）

条件列表为空时默认视为通过（`true`）；存在多条条件时从第 1 条起依次按后续条件的 `logic`（`and` / `or`）归约：

| `condition.kind` | 核心字段 | 评估语义 |
| --- | --- | --- |
| `time_window` | `startHour` (`0..=23`), `endHour` (`0..=23`) | 支持常规区间（如 `8..=20`）及**跨午夜环绕区间**（如 `22..=6` 匹配 22, 23, 0..6 点） |
| `city` | `cityId` | 仅对指定城市生效 |
| `weather_state` | `weatherScene` | 匹配 `any`、`sunrise`、`sunset`、`night` 或 7 类 WMO 场景（`clear`, `partly-cloudy`, `cloudy`, `fog`, `rain`, `snow`, `thunderstorm`/`storm`） |
| `temperature_range` | `minValue`, `maxValue` | 检查实测气温是否落在 `[minValue, maxValue]` 闭区间内（单侧缺省表示该侧不限） |
| `compound` | 组合上述字段 + `logic` | 单节点内多条件按 `and` 或 `or` 聚合评估 |

### 4. 规则版本化（`rule_version`）

- 新建规则初始 `schema_version = "2.0"`、`rule_version = 1`。
- 每次通过 `save_automation_rule` 更新既有规则时，数据库在同一事务内原子递增 `rule_version = rule_version + 1`。
- 每次执行日志（`automation_executions`）均固化当时的 `rule_version`，确保事后审计时可以清晰区分「旧版本规则触发」与「修改阈值后的新版本规则触发」。
- 初始化迁移时幂等预置 2 条入门规则模板（**默认关闭 `enabled = 0`**，避免未获用户确认即弹窗打扰）：
  1. **降雨概率提醒与主题切换**：降水概率 ≥ 60%，冷却 60 分钟 → `windows_notification` + `switch_ambient_theme (weather-rain-slate)`；
  2. **高温防暑桌面提醒**：实时气温 ≥ 35°C，冷却 120 分钟 → `windows_notification` + `expand_widget`。

---

## 三、可视化节点编辑器设计

前端自动化页面采用三栏式节点编排流（`Trigger 节点 → Condition 节点组 → Action 节点组`），降低规则配置门槛同时保持与后端 Schema v2.0 100% 映射：

1. **Trigger 触发节点**：下拉选择 7 类触发器，动态切换数值阈值输入框或阶段/关键字选择器，内置非法范围即时校验。
2. **Condition 过滤节点组**：支持动态增删条件卡片，每张卡片显式标注与前序节点的 `AND` / `OR` 连接徽章，时间窗口自动可视化标注跨夜提示。
3. **Action 动作节点组**：仅枚举 5 类白名单安全动作，根据动作类型展示对应配置项（如通知标题/正文、目标氛围主题下拉、系统提示音类型）；不支持用户输入任何命令行或脚本路径。
4. **试运行（Dry-Run Test）**：编辑器提供「立即测试此规则」按钮，调用 `test_automation_rule(ruleId, cityId)`，以 `is_test = true` 绕过冷却窗口立即验证动作效果并生成带试运行标识的审计记录。

---

## 四、冷却去重（`dedup_key`）、有界重试与审计日志

### 1. 冷却去重与防重入机制

高频天气刷新或短时临界温度波动（如 34.9°C ↔ 35.1°C）容易引发通知风暴。引擎通过确定性去重键与双层冷却检查防止重复触发：

```rust
// src-tauri/src/services/automation_engine.rs
pub fn compute_dedup_key(rule: &AutomationRule, city_id: i64) -> String {
    format!(
        "rule:{}:v{}:city:{}:trigger:{}",
        rule.id, rule.rule_version, city_id, rule.trigger.kind
    )
}
```

- **版本隔离设计**：`dedup_key` 包含 `v{rule_version}`，当用户主动调整规则阈值保存新版本后，新版本不再受旧版本历史冷却记录阻塞，可立即验证新策略生效。
- **双层冷却校验**：
  1. 内存/规则维度：`is_rule_in_cooldown(rule, now)` 检查 `now - last_triggered_at < cooldown_minutes`；
  2. 持久化维度：SQLite `has_recent_automation_dedup(rule_id, dedup_key, cooldown_minutes)` 检索最近一条满足 `is_test = 0 AND status IN ('success', 'retried_success')` 的执行时间戳。
- **命中冷却处理**：非试运行模式下，冷却命中不会静默吞掉，而是写入 `status = "skipped_cooldown"`、`attempt = 0` 的日志记录，确保用户排查「为什么规则没响」时有据可查。

### 2. 有界失败重试机制

- `max_retries` 受硬上限约束：`MAX_RETRIES_UPPER_BOUND = 5`（校验层拒绝负数或 `> 5` 的值）。
- 执行器对规则内的每个动作最多尝试 `max_attempts = max_retries.clamp(0, 5) + 1` 次：
  - 全部动作首次即成功 → `status = "success"`；
  - 存在动作首次失败但经重试恢复成功，且最终全部动作成功 → `status = "retried_success"`；
  - 任一动作耗尽全部尝试仍失败 → `status = "failed"`，合并记录所有失败动作详情至 `error_message`；
  - `attempt` 字段记录本次执行中各动作达到的最高尝试次数。

### 3. 执行审计日志（`automation_executions`）

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `rule_id` / `rule_version` | `INTEGER` | 规则 ID 与触发时的精确版本号（外键级联删除） |
| `city_id` / `event_id` | `INTEGER / TEXT` | 关联城市与来源 `WeatherEvent.eventId` |
| `dedup_key` | `TEXT` | 确定性去重键（建有联合索引 `idx_automation_exec_dedup`） |
| `is_test` | `INTEGER` | `1` 表示手动试运行，`0` 表示真实事件触发 |
| `attempt` | `INTEGER` | 最高尝试次数（冷却跳过时为 `0`） |
| `status` | `TEXT` | `success` / `retried_success` / `skipped_cooldown` / `failed` |
| `trigger_summary` | `TEXT` | 引用实测值的可读中文触发摘要（如 `北京 未来6小时最高降水概率 75%（满足 >= 60%）`） |
| `actions_executed_json` | `TEXT` | 已执行动作摘要数组 JSON |
| `error_message` | `TEXT` | 失败或安全拦截原因（成功时为 `NULL`） |

### 4. 相关 IPC 命令清单（`src/services/ipcV2.ts`）

- `list_automation_rules()`：拉取全部规则列表
- `save_automation_rule(input)`：校验并新建/更新规则（更新时自动递增 `rule_version`）
- `toggle_automation_rule(ruleId, enabled)`：启用/禁用规则
- `delete_automation_rule(ruleId)`：删除规则并级联清理执行日志
- `test_automation_rule(ruleId, cityId)`：针对指定城市试运行规则
- `list_automation_executions(limit)`：查询最近执行审计日志（默认 50 条）

---

## 五、核心安全决策说明：为什么严禁执行任意 PowerShell / CMD / Shell 命令

> **决策状态**：不可妥协的安全红线（Hard Security Invariant）  
> **拒绝提示文案常量**：`SECURITY_REJECT_ACTION_MSG = "安全限制：仅允许白名单内置动作，严禁执行任意 PowerShell/CMD/Shell 命令"`

### 1. 威胁模型与风险分析

在桌面自动化场景中，部分工具会允许用户配置「触发时运行自定义脚本 / PowerShell / CMD 命令」。Weather 经安全评估后**明确永久禁止此类能力**，原因如下：

1. **规则导入与社会工程 RCE 风险**：一旦用户复制或导入第三方分享的天气自动化配置，若引擎支持 Shell 执行，隐藏的 `powershell -EncodedCommand ...` 可瞬间窃取凭据、植入持久化后门或加密用户文件。
2. **数据层提权放大面**：本应用的 SQLite 数据库位于用户态可写目录 `%APPDATA%\com.weather.desktop\weather.db`（或便携版 `./WeatherData/`）。若自动化引擎能直接调用系统 Shell，则任何低权限进程向 `automation_rules` 写入一行记录即可借助常驻的 Weather 进程实现隐蔽代码执行。
3. **WebView 纵深防御原则**：即使 Tauri 2 已通过 `withGlobalTauri: false` 和最小权限 `capabilities/default.json` 严格加固前端，一旦上游第三方依赖出现 XSS 漏洞，禁止 Shell 执行可确保攻击面被严格封锁在应用内非破坏性动作，无法逃逸至操作系统命令执行。
4. **Windows 安全生态与终端合规**：桌面端天气应用拉起 `powershell.exe` / `cmd.exe` 子进程极易触发 Windows Defender ASR（攻击面减少规则）、企业 EDR 与 SmartScreen 的高危误报拦截，破坏软件可信度。

### 2. 三重纵深防御实现

Weather 在三个独立层级同时强制校验动作白名单，任何单层被绕过仍会被下游拦截：

1. **前端编辑器层**：UI 仅渲染 5 类安全动作表单，不提供脚本/命令输入入口。
2. **入参与持久化校验层**：`automation_engine::validate_rule_input` 与 `database::v2::save_automation_rule` 双向检查每个 `action.kind ∈ ALLOWED_ACTIONS`，非白名单动作（包括 `shell` / `powershell` / `cmd` / `exec` / `script` 等）直接返回 `AppError::Validation(SECURITY_REJECT_ACTION_MSG)`。
3. **执行期运行时复检层**：`execute_rule_with_retry` 在调用任何 `AutomationActionExecutor` 前**再次全量校验规则中的每一条动作**——即便有人绕过应用直接用 SQLite 客户端篡改磁盘上的 `automation_rules.actions_json`，运行时依然会立即阻断执行并记录安全失败日志。

### 3. 五类唯一允许的白名单内置动作（`ALLOWED_ACTIONS`）

| 动作标识 (`action.kind`) | 执行机制 | 安全特性 |
| --- | --- | --- |
| `windows_notification` | 调用 `tauri-plugin-notification` 发送 Windows 原生 Toast 通知 | 仅展示纯文本标题与消息，零脚本解析 |
| `switch_ambient_theme` | 更新应用内部 `desktop_themes` 激活主题状态并广播事件 | 仅作用于应用视觉主题表 |
| `expand_widget` | 通过 Tauri 窗口管理器将主窗口切换为 `expanded` 模式 | 仅调整自身应用窗口尺寸与显隐 |
| `play_alert_sound` | 直接调用 Win32 原生 API `MessageBeep`（映射 `MB_OK` / `MB_ICONASTERISK` / `MB_ICONEXCLAMATION` / `MB_ICONHAND` / `MB_ICONQUESTION`） | **零子进程、零 Shell 执行**，不加载外部音频解码器 |
| `generate_ai_summary` | 调用应用内受控的 AI Copilot / 本地规则引擎生成当前城市实况摘要 | 复用只读天气上下文与本地降级引擎，无外部副作用 |
