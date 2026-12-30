# Weather Travel Planner 设计与 16 天预报边界规范（TRAVEL_PLANNER.md）

> **模块归属**：Weather `v2.0.0`（Intelligent Weather Desktop Environment）  
> **核心代码**：`src-tauri/src/services/travel_planner.rs`、`src-tauri/src/database/v2.rs`  
> **持久化表**：`travel_plans`、`travel_destinations`、`travel_weather_snapshots`（`003_v200_environment.sql`）  
> **IPC 接口域**：`src/services/ipcV2.ts`（6 个强类型命令）

---

## 一、多目的地行程管理架构

**Weather Travel Planner** 面向跨城市多站差旅、自由行与假期出游场景，允许用户在桌面端统一管理多套行程方案，在同一视图中横向对比不同目的地的气象适宜度、温差降水规律、行李打包清单与室内外活动推荐。

### 1. 三层数据模型关系

```mermaid
erDiagram
    travel_plans ||--o{ travel_destinations : "包含多站 (ON DELETE CASCADE)"
    travel_destinations ||--o| travel_weather_snapshots : "1:1 气象评估快照 (ON DELETE CASCADE)"

    travel_plans {
        int id PK
        text title
        text notes
        text start_date
        text end_date
        text status "planning | active | completed"
    }
    travel_destinations {
        int id PK
        int plan_id FK
        text city_name
        real latitude
        real longitude
        text timezone
        text arrival_date
        text departure_date
        int sort_order
    }
    travel_weather_snapshots {
        int id PK
        int destination_id FK
        text data_source "open_meteo_forecast_16d | historical_climate_statistical_reference"
        int is_climate_estimate "0=实时预报 | 1=近3年历史气候均值"
        int weather_score "0..100"
        real avg_temp_max
        real avg_temp_min
        real total_precip_mm
        int rainy_days
        real max_wind_kmh
        text disclaimer
    }
```

### 2. 日期校验与单站时长护栏（`parse_and_cap_date_window`）
- 严格校验 `arrival_date` 与 `departure_date` 为合法 `YYYY-MM-DD` 格式，且必须满足 `arrival <= departure`；
- 单个目的地行程窗口自动封顶为 **`31` 天（含首尾）**（`MAX_DESTINATION_WINDOW_DAYS = 31`），既满足绝大多数中长途单城停留需求，又避免超长跨度触发过量外部归档 API 请求。

### 3. IPC 命令清单（`src/services/ipcV2.ts`）
- `list_travel_plans()`：加载全部旅行计划及其排序后的目的地与气象快照
- `create_travel_plan(input)`：创建新旅行计划
- `delete_travel_plan(planId)`：删除旅行计划并级联清理下属目的地与快照
- `add_travel_destination(input)`：通过地理编码选点添加新目的地并自动触发首次气象评估
- `delete_travel_destination(destinationId)`：移除单个目的地站点
- `refresh_travel_plan_weather(planId)`：按当前日期重新评估整条行程各站天气（当原本超出 16 天的远期行程临近出发进入 16 天窗口时，一键刷新即可自动从历史气候均值升级为 Open-Meteo 实时数值预报）

---

## 二、MapLibre GL JS 多目的地路线可视化

Travel Planner 直接复用应用已内置的 **MapLibre GL JS 5.1**（`vendor-map` 分包），不引入任何额外地图 SDK 体积：

1. **有序站点标记**：按 `sort_order` 与 `arrival_date` 顺序渲染带序号的玻璃拟态站点徽章（`1 → 2 → 3 ...`），徽章边框色实时映射该站 `weatherScore` 评级色（绿/蓝/琥珀/红）。
2. **路线连线图层**：将各站点 `(longitude, latitude)` 组装为 GeoJSON `LineString` 叠加渐变航线/路线折线，清晰呈现跨城行程走向。
3. **自动视口适配与交互弹窗**：切换行程或新增站点时自动计算经纬度边界框执行 `fitBounds`；点击站点标记弹出紧凑天气卡，展示停留日期、日均高低温、雨日天数、评分以及显著的「实时预报」或「近 3 年历史气候参考」徽章。
4. **低功耗资源回收**：与雷达页一致，切换离开 `travel` 主导航或收起为桌面小组件时立即销毁 MapLibre WebGL 上下文释放显存。

---

## 三、0–100 天气出行适宜度评分算法（`score_and_advise_destination`）

每座目的地的 `weather_score` 从满分 **100 分** 出发，完全基于真实逐日序列（`daily: TravelDailyPreview[]`）扣除**温度舒适度、降水与雨日、风力强度**三项惩罚分后四舍五入并钳制在 `[0, 100]`：

$$\text{weather\_score} = \text{clamp}\Big(\text{round}(100 - P_{\text{temp}} - P_{\text{precip}} - P_{\text{wind}}),\ 0,\ 100\Big)$$

### 1. 温度舒适度惩罚 $P_{\text{temp}}$（上限 42 分）
取行程日均高低温中值 $T_c = (\bar{T}_{\max} + \bar{T}_{\min}) / 2$，将 **`16°C ~ 26°C`** 设为黄金舒适零扣分区间：
- **偏冷偏差**（$T_c < 16°\text{C}$）：$\min((16 - T_c) \times 1.4,\ 35.0)$
- **偏热偏差**（$T_c > 26°\text{C}$）：$\min((T_c - 26) \times 2.2,\ 35.0)$
- **极端高温附加扣分**（$\bar{T}_{\max} > 33°\text{C}$）：$+\min((\bar{T}_{\max} - 33) \times 1.5,\ 10.0)$
- **冰点以下附加扣分**（$\bar{T}_{\min} < 0°\text{C}$）：$+\min((-\bar{T}_{\min}) \times 0.8,\ 10.0)$
- 温度总扣分封顶：`min(temp_penalty, 42.0)`。

### 2. 降水与雨日惩罚 $P_{\text{precip}}$（上限 40 分）
定义「降水日」为单日降水量 `precip_mm >= 1.0` 或命中雨/雪/雷暴 WMO 天气码（`51..67, 71..77, 80..82, 85..86, 95, 96, 99`），设总天数为 $D$：

$$P_{\text{precip}} = \min\!\left(\frac{\text{rainy\_days}}{D} \times 22.0 + \min\!\left(\frac{\text{total\_precip\_mm}}{D} \times 1.2,\ 16.0\right) + P_{\text{severe}},\ 40.0\right)$$

其中若行程中出现强降水/大雪/雷暴 WMO 码（`65, 75, 82, 86, 95, 96, 99`），附加 $P_{\text{severe}} = 5.0$ 分。

### 3. 风力惩罚 $P_{\text{wind}}$（上限 20 分）
取行程最大日风速 $W_{\max}$：当 $W_{\max} > 20\text{ km/h}$ 时扣除 $\min((W_{\max} - 20) \times 0.5,\ 20.0)$，否则为 `0`。

### 4. 评分等级映射

| 评分区间 | 等级标签 | 行程含义 |
| :---: | --- | --- |
| **85 ~ 100** | 极佳出行天气 | 温湿风晴均衡舒适，高度适合户外漫游与摄影 |
| **70 ~ 84** | 适宜出行 | 总体友好，局部时段留意常规温差或轻度天气变化 |
| **50 ~ 69** | 一般，建议做好防护 | 存在明显降雨、大风或偏寒偏热因素，需带齐装备并准备室内备选 |
| **0 ~ 49** | 气象条件较差，建议灵活调整行程 | 强降水、严寒/酷暑或强风占比较高，建议优先安排室内展馆或调整出行窗口 |

---

## 四、基于真实指标的行李与活动建议规则

引擎拒绝空泛模板话术，所有 `packing[]` 与 `activities[]` 条目均直接由行程真实统计值触发，并在文案中引用对应指标数值：

| 维度 | 触发条件 | 输出建议示例（引用实测/统计值） |
| --- | --- | --- |
| **保暖/夏装** | $\bar{T}_{\min} < 5°\text{C}$（及 `< 0°C` 或降雪） / `5~15°C` / $\bar{T}_{\max} > 28°\text{C}$ | 羽绒服与防滑保暖鞋（标注预计日均最低温）；轻薄速干夏装与高倍防晒装备（标注日均最高温） |
| **昼夜温差** | $\bar{T}_{\max} - \bar{T}_{\min} \ge 10.0°\text{C}$ | 易穿脱「洋葱式」叠穿外套（标注预计温差 °C） |
| **防雨防风** | `rainy_days > 0` 或累计降水 `≥ 5.0 mm`；最大风速 `≥ 30.0 km/h` | 折叠晴雨伞/雨衣与防水防滑鞋履（标注雨日与毫米数）；致密防风冲锋衣（标注最大风速） |
| **户外与室内动线** | 晴好天数（`precip < 1mm` 且 WMO `0..=2`）、雨日占比、雷暴/降雪信号 | 晴好温和推荐 City Walk 与日出/日落黄金时段摄影；全雨日推荐博物馆/美术馆/咖啡馆；海滨山顶大风提示与雷暴避险提醒 |

---

## 五、核心科学决策：16 天预报边界政策（16-Day Horizon Boundary Policy）

> **核心常量**：`FORECAST_HORIZON_DAYS = 16`、`HISTORICAL_REFERENCE_YEARS = 3`

### 1. 决策依据：为什么必须以 16 天为严格分界？

全球确定性数值天气预报受大气混沌系统（蝴蝶效应 / 李雅普诺夫可预报上限）制约，超过 10~14 天后逐日天气演变的确定性预报技巧会迅速衰减至气候平均态水平；Open-Meteo 官方 Forecast API 提供的最长可靠预报窗口为 **16 天（`today ..= today + 15d`）**。

面对用户规划 1 个月甚至半年后的旅行，市场上存在两种不良实践：
- 凭空生成「伪 45 天/90 天逐日预报」欺骗用户；
- 或者直接报错拒绝规划。

Weather 选择第三条**兼顾实用性与科学诚实的路径**：以 16 天为严格硬边界，自动在「真实数值预报」与「真实近 3 年同期历史气候统计均值」之间无缝切换，并对后者打上不可隐藏的气候参考徽章与免责声明。

### 2. 双轨数据路由与聚合流程

```mermaid
flowchart TD
    Input["目的地日期区间\n(arrival_date ..= departure_date)\n已上限裁剪 <= 31 天"] --> Check{"is_within_forecast_horizon?\narrival >= today 且\ndeparture <= today + 15d"}

    Check -->|是: 完全落在 16 天内| Fcst["Open-Meteo Forecast API\n(16 天实时数值预报)"]
    Fcst --> OutF["data_source = open_meteo_forecast_16d\nis_climate_estimate = false\ndisclaimer = null"]

    Check -->|"否: 超出 16 天 / 跨边界部分超出 / 历史日期"| Win["build_historical_reference_windows\n构建最近 3 个完整过往年份同期窗口\n(所有日期 <= today - 2d 且 >= 1940-01-01)"]
    Win --> Join["tokio::join! 并发拉取 3 年\nOpen-Meteo Archive 历史再分析数据\n(至少 1 年返回有效数据即容错成功)"]
    Join --> Agg["aggregate_historical_climate\n按 (月, 日) 对齐求逐日均值\n& 众数主导 WMO 天气码\n闰年 2/29 自动兼容回退 2/28"]
    Agg --> OutC["data_source = historical_climate_statistical_reference\nis_climate_estimate = true\n强制附带 CLIMATE_ESTIMATE_DISCLAIMER"]
```

### 3. 边界细节与强制免责声明
- **跨边界严格从严处理**：如果一段行程的抵达日在第 10 天、离开日在第 17 天（部分超出 16 天窗口），系统**绝不将前 6 天实时预报与后 1 天编造值拼接混算**，而是统一将整段窗口切换为近 3 年同期历史气候统计，确保整站指标口径一致、无误导。
- **闰年 2 月 29 日安全处理**：`shift_date_years_back` 与 `aggregate_historical_climate` 在非闰年参考年份中自动将 `02-29` 映射回退至 `02-28`，确保任意年份行程不出现日期越界或空缺。
- **并发性能与韧性**：通过 `tokio::join!` 并发请求最多 3 个参考年份的历史数据，单年接口偶发波动时只要至少 1 个参考年份成功返回即可优雅降级完成聚合。
- **强制透明免责声明（`CLIMATE_ESTIMATE_DISCLAIMER`）**：每份超 16 天生成的 `TravelWeatherSnapshot` 均强制设置 `isClimateEstimate = true` 并附带以下中文提示在前端显著展示：
  > 行程日期超出 16 天可靠数值预报期限，当前展示基于近 3 年同期 Open-Meteo 历史气象再分析统计均值，仅供参考，临近出发前请刷新实时预报。
