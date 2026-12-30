# Weather Confidence Center 科学规范与技术设计（WEATHER_CONFIDENCE.md）

> **模块归属**：Weather `v1.5.0`（智能化升级）→ `v2.0.0`（Intelligence 导航域集成）  
> **核心代码**：`src-tauri/src/services/confidence_engine.rs`、`src-tauri/src/database/v2.rs`  
> **持久化表**：`data_source_status`、`forecast_runs`、`forecast_verifications`（`002_v150_intelligence.sql`）  
> **IPC 接口**：`get_confidence_report(cityId, forceRefresh)`

---

## 一、核心科学诚信原则（Scientific Integrity Principles）

气象预报本质上是对混沌大气动力学系统的数值积分预测，本身必然存在不确定性。市面上许多消费级天气应用会包装出缺乏统计依据的「预报准确度 94%」或「五星可信度」，误导用户做出错误判断。**Weather Confidence Center 坚守两条不可逾越的科学红线**：

### 1. 为什么「多模型一致 ≠ 预报准确」（核心决策说明）

- **同源初值与物理参数化共性**：即便 ECMWF、NOAA GFS 与 DWD ICON 是三家独立的全球数值天气预报中心，它们同化的全球卫星、探空与地面观测资料高度重叠，且在边界层湍流、地形微气候与次网格对流参数化上存在相似的系统性偏差。
- **一致错报的客观存在**：在锋面过境时间偏移、局地强对流触发、沿海平流雾消散或盆地逆温层等场景中，三大模型完全可能**高度一致地同时偏高或偏低 3°C 以上**。
- **离散度的真正科学含义**：
  - 多模型分歧大或集合离散度宽 → 明确提示当前大气状态对初始误差高度敏感，预报**不确定性显著上升**，用户应为出行预留弹性预案；
  - 多模型一致且集合收窄 → 仅说明主流数值模式对当前大尺度环流演变看法接近，**绝不等于 100% 准确**；
  - 真实的预报准确度只能通过**将历史归档的预报值与事后真实观测/再分析数据进行长期逐日误差检验（如 MAE）**来客观评估。

### 2. 零伪造置信度政策与强制科学声明

本模块禁止计算或展示任何主观加权的「置信度百分数」，只输出可验证的原始气象统计量，并在每份 `ConfidenceReport` 的 `scientificDisclaimer` 字段中强制透出以下声明（常量 `SCIENTIFIC_DISCLAIMER`）：

> 科学说明：多模型一致性与集合离散度仅反映不同数值天气模型间的分歧程度，不等同于预报准确率；真实误差需通过历史预报归档与后续观测的持续验证（MAE）逐步评估，本软件绝不伪造置信度评分。

---

## 二、多模型真实对比引擎（`fetch_multi_model_comparison`）

### 1. 上游真实接口与三家全球数值模式

模块通过 Open-Meteo Forecast API 一次拉取目标城市未来 3 天（72 小时）逐小时气温与降水概率对比数据：

```text
GET https://api.open-meteo.com/v1/forecast
    ?latitude={lat:.4}&longitude={lon:.4}
    &hourly=temperature_2m,precipitation_probability
    &forecast_days=3
    &models=ecmwf_ifs025,gfs_seamless,icon_seamless
    &timezone=auto
```

| 模式标识 | 所属气象机构 | 空间分辨率与特点 |
| --- | --- | --- |
| `ecmwf_ifs025` | 欧洲中期天气预报中心（ECMWF） | IFS 0.25° 全球确定性模式，中短期环流与温度表现公认领先 |
| `gfs_seamless` | 美国国家海洋和大气管理局（NOAA / NCEP） | GFS 全球无缝拼接模式（北美区域融合 HRRR 高分辨率短临） |
| `icon_seamless` | 德国气象局（DWD） | ICON 全球/欧洲无缝拼接二十面体网格模式 |

### 2. 逐小时极差与平均模型温差算法

对每个预报小时 $t$，收集有效有限温度集合 $M_t = \{T_{\text{ECMWF},t}, T_{\text{GFS},t}, T_{\text{ICON},t}\} \setminus \{\text{null}, \text{NaN}\}$：

$$\text{spread}_t = \begin{cases} \max(M_t) - \min(M_t) & \text{if } |M_t| \ge 2 \\ 0 & \text{otherwise} \end{cases}$$

随后仅对至少包含 2 个有效模型的小时集合 $H_{\ge 2}$ 计算 72 小时平均模型温差 `avgInterModelSpreadC`（保留 2 位小数）：

$$\overline{\text{spread}} = \frac{1}{|H_{\ge 2}|} \sum_{t \in H_{\ge 2}} \text{spread}_t$$

### 3. 一致性定性分级标签（明确仅描述「温差/一致度」，绝不称「准确率」）

| 平均模型温差 $\overline{\text{spread}}$ | `modelAgreementLabel` 展示文案 |
| --- | --- |
| `< 1.2°C` | `多模型高度一致（温差 < 1.2°C）` |
| `1.2°C ~ 2.5°C` | `多模型中等一致（温差 1.2~2.5°C）` |
| `> 2.5°C` | `多模型存在分歧（温差 > 2.5°C）` |
| 无有效多模型数据 | `暂无多模型对比数据` |

同时同步保留三模型逐小时降水概率（`ecmwfPrecipProb` / `gfsPrecipProb` / `iconPrecipProb`），便于用户在图表上直观辨识「是否只有一个模型报降雨」。

---

## 三、Open-Meteo 40 成员集合预报离散度分析（`fetch_ensemble_spread`）

### 1. 上游真实接口与动态成员发现

模块直接查询 Open-Meteo Ensemble API 的 DWD ICON 集合预报（40 个初始场扰动成员）：

```text
GET https://ensemble-api.open-meteo.com/v1/ensemble
    ?latitude={lat:.4}&longitude={lon:.4}
    &hourly=temperature_2m
    &forecast_days=3
    &models=icon_seamless
    &timezone=auto
```

`parse_ensemble_json` 动态扫描响应 `hourly` 对象中所有以 `temperature_2m_member` 开头的数组键（按字典序稳定排序），自动适配实际可用成员数 `ensembleMemberCount`（不硬编码假定成员数，过滤任何 `null` 或非有限浮点）。

### 2. 分位数区间与样本标准差计算

对每个小时 $t$ 将 $n$ 个有效成员值升序排列为 $x_{(0)} \le x_{(1)} \le \dots \le x_{(n-1)}$：
- **线性插值分位数**（`percentile_sorted`）：令 $r = p \cdot (n - 1)$，在 $\lfloor r \rfloor$ 与 $\lceil r \rceil$ 间线性插值，分别计算：
  - `p10Temp`（$p = 0.10$）：10% 低端情景边界；
  - `medianTemp`（$p = 0.50$）：集合中位数趋势线；
  - `p90Temp`（$p = 0.90$）：90% 高端情景边界；
  - `P10 ~ P90` 在前端 Recharts 构成 **80% 集合扇形不确定性带宽**。
- **无偏样本标准差**（`stdDevTemp`，当 $n \ge 2$）：

$$s_t = \sqrt{\frac{1}{n - 1} \sum_{i=0}^{n-1} (x_i - \bar{x})^2}$$

（所有统计量均四舍五入至小数点后 2 位；若成员数为 0，诚实返回空数组而不插值伪造曲线。）

---

## 四、数据源健康状态与延迟追踪（`data_source_status`）

为让用户清晰掌握每一份气象数据的新鲜度与上游可用性，`data_source_status` 表以 `source_id` 为主键持续追踪各数据源的实时健康度：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `source_id` | `TEXT PRIMARY KEY` | 数据源唯一标识（如 `open_meteo_forecast`、`open_meteo_multi_model`、`open_meteo_ensemble`、`open_meteo_archive`、`rainviewer_radar`、`nws_alerts`） |
| `display_name` | `TEXT` | 中文可读数据源名称 |
| `model_version` | `TEXT` | 显式标注的模型与接口版本（如 `ecmwf_ifs025 / gfs_seamless / icon_seamless`、`DWD ICON Ensemble 40-member`） |
| `status` | `TEXT` | `healthy`（健康）/ `degraded`（部分降级）/ `offline`（离线不可达）/ `mock`（测试隔离源）/ `unknown`（未探测） |
| `latency_ms` | `INTEGER` | 通过 `std::time::Instant` 实测的上游 HTTP 往返延迟（毫秒） |
| `data_delay_seconds` | `INTEGER` | 数据发布时间或归档滞后秒数（例如 ERA5 再分析滞后约 5 天） |
| `last_success_at` / `last_attempt_at` | `TEXT` | 最近一次成功时间与最近一次尝试时间（RFC 3339） |
| `last_error` | `TEXT` | 最近一次异常原因，故障恢复后自动清空 |

**容灾降级原则**：当多模型接口与集合接口中仅有一个超时失败时，引擎不导致整个报告崩溃，而是如实将失败数据源在 `data_source_status` 标记为 `degraded`/`offline` 并记录 `last_error`，其余成功获取的维度照常渲染。

---

## 五、历史预报归档与持续误差验证闭环（`forecast_runs` → `forecast_verifications`）

这是 Weather 衡量「真实预报准确度」的唯一科学渠道——通过应用长期运行自动沉淀的预报归档，在目标日期过去并与真实再分析/观测数据对齐后，客观计算平均绝对误差（MAE）。

```mermaid
flowchart LR
    Refresh["日常天气刷新\nget_weather_for_city"] -->|"1. 归档未来多日预报"| Runs["SQLite: forecast_runs\n(city_id, model_name, run_time, target_date,\npredicted_temp_max/min, predicted_precip_sum)"]
    Runs -->|"2. 查询已过期的未验证记录\nlist_unverified_forecast_runs"| Verify["confidence_engine::\nverify_forecasts_against_observations"]
    Obs["Open-Meteo Historical Reanalysis\n(Archive/ERA5 观测/再分析滞后 ~5 天)"] -->|"3. 按 target_date 精确对齐"| Verify
    Verify -->|"4. 计算 lead_days 与 |pred - obs|\n按 (target_date, model, lead_days) 取最新 run_time"| VerTable["SQLite: forecast_verifications\n(temp_max_abs_error, temp_min_abs_error,\nprecip_abs_error, observation_source)"]
    VerTable -->|"5. 聚合均值"| Report["ConfidenceReport\nverificationMaeMaxC\nverificationMaeMinC\nverificationSampleCount"]
```

### 验证算法与边界细节
1. **提前期计算**：`lead_days = max(0, (target_date - run_date).num_days())`，保留 0 天（当日）、1 天、3 天等不同提前期的误差维度。
2. **单项绝对误差**：分别计算最高温绝对误差 $|T_{\max,\text{pred}} - T_{\max,\text{obs}}|$、最低温绝对误差 $|T_{\min,\text{pred}} - T_{\min,\text{obs}}|$ 与日降水量绝对误差 $|P_{\text{pred}} - P_{\text{obs}}|$（保留 2 位小数）；三项均无法比对的记录直接跳过。
3. **去重策略**：与 SQLite 唯一索引 `idx_forecast_verifications_unique (city_id, model_name, target_date, lead_days)` 严格对齐，同一键存在多次运行记录时保留 `run_time` 最新的那次预报。
4. **总体 MAE 汇总**：
   - `verificationMaeMaxC` = 所有含最高温误差记录的平均值；
   - `verificationMaeMinC` = 所有含最低温误差记录的平均值；
   - `verificationSampleCount` = 已验证样本总条数。
5. **冷启动诚实展示**：新安装应用在尚未积累足够历史归档与可比对观测日期时，`verificationSampleCount = 0`、`verificationMaeMaxC = null`、`verificationMaeMinC = null`。前端明确提示「正在持续归档每日预报，待目标日期过去约 5 天后将自动生成真实历史 MAE 检验曲线」，绝不填塞任何模拟初始误差值。
