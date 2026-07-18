# MES 追溯 API 使用说明

## 1. 概述

本服务提供 MES 生产追溯数据的写入与查询能力，核心业务为 **托盘（TrayID）↔ 墨水（InkID）↔ PE 编码（PEcode）** 的绑定与反查。

- 协议：HTTP / JSON
- 默认端口：`3000`
- 字符集：UTF-8（请求体与响应体均使用 UTF-8）
- 鉴权：当前**无鉴权**，仅供内网调用

服务启动后，可通过健康检查接口确认是否正常：

```http
GET /health
```

---

## 2. 接口清单

| 方法   | 路径                          | 说明                          |
|--------|------------------------------|-------------------------------|
| GET    | `/health`                    | 健康检查                       |
| GET    | `/api/tray/auto-id`          | 自动生成当天 TrayID            |
| POST   | `/api/tray/ink`              | TrayID 绑定 InkID             |
| POST   | `/api/tray/pecode`           | TrayID 绑定 PEcode            |
| GET    | `/api/tray/:trayId/inks`     | 按 TrayID 反查所有 InkID       |
| GET    | `/api/ink/:inkId/tray`       | 按 InkID 反查所属 TrayID       |
| GET    | `/api/data`                  | 分页查询全部记录               |

---

## 3. 字段说明

| 字段        | 类型     | 必填 | 说明                                  |
|------------|----------|------|--------------------------------------|
| `Factory`  | string   | 是   | 工厂代码                              |
| `Model`    | string   | 是   | 产品型号                              |
| `TrayID`   | string   | 是   | 托盘 ID（建议用 `/api/tray/auto-id` 生成） |
| `InkID`    | string   | 是   | 墨水 ID，全局唯一                      |
| `PEcode`   | string   | 是   | PE 编码                                |
| `TrayTime` | datetime | 否   | 托盘绑定时间，格式 `YYYY-MM-DD HH:mm:ss` |
| `PETime`   | datetime | 否   | PEcode 绑定时间，格式同上               |

---

## 4. 接口详情

### 4.1 健康检查

```http
GET /health
```

**响应**

```json
{ "ok": true, "message": "healthy" }
```

如果数据库不可达，返回 `500`：

```json
{ "ok": false, "message": "服务异常：..." }
```

---

### 4.2 自动生成 TrayID

```http
GET /api/tray/auto-id
```

按当天日期生成一个以 `SA` 开头的新 TrayID，格式：`SA` + `YYYYMMDD` + 3 位序号（如 `SA20260717001`）。每次调用都会生成一个新的，已生成的不会重复返回。

**响应**

```json
{
  "ok": true,
  "message": "获取 TrayID 成功",
  "data": {
    "trayId": "SA20260717001",
    "date": "20260717",
    "seq": 1
  }
}
```

---

### 4.3 TrayID 绑定 InkID

```http
POST /api/tray/ink
Content-Type: application/json
```

**请求体**

```json
{
  "Factory": "F",
  "Model": "M1000",
  "TrayID": "SA20260717001",
  "InkID": "INK001",
  "TrayTime": "2026-07-17 10:00:00"
}
```

**成功响应**（`201`）

```json
{
  "ok": true,
  "message": "TrayID 绑定 InkID 成功",
  "id": 1
}
```

**业务规则**

- `Factory`、`Model`、`TrayID`、`InkID` 必填
- `InkID` 全局唯一，重复返回 `409 InkID 已存在`
- 同一个 `TrayID` 最多绑定 **6 个** `InkID`，超限返回 `409`
- `TrayTime` 可空，留空时数据库写 `NULL`

---

### 4.4 TrayID 绑定 PEcode

```http
POST /api/tray/pecode
Content-Type: application/json
```

**请求体**

```json
{
  "TrayID": "SA20260717001",
  "PEcode": "PE-2026-001",
  "PETime": "2026-07-17 10:05:00"
}
```

**成功响应**（`200`）

```json
{
  "ok": true,
  "message": "PEcode 绑定 TrayID 成功",
  "updated": 1
}
```

`updated` 表示本次更新的记录数（一个 TrayID 下可能有多条 InkID 记录，会一并补上 PEcode）。

**业务规则**

- `TrayID`、`PEcode` 必填
- 该 `TrayID` 必须先通过 4.3 绑定过至少一个 `InkID`，否则返回 `404`
- 同一个 `TrayID` 已绑定过其他 `PEcode` 时返回 `409`，不允许重复绑定
- 同一个 `PEcode` 累计最多绑定 **90 个** `InkID`，超限返回 `409`

---

### 4.5 按 TrayID 查询 InkID 列表

```http
GET /api/tray/:trayId/inks
```

示例：

```http
GET /api/tray/SA20260717001/inks
```

**成功响应**

```json
{
  "ok": true,
  "message": "查询成功",
  "trayId": "SA20260717001",
  "data": [
    {
      "id": 1,
      "Factory": "F",
      "Model": "M1000",
      "PEcode": "PE-2026-001",
      "TrayID": "SA20260717001",
      "InkID": "INK001",
      "TrayTime": "2026-07-17T10:00:00.000Z",
      "PETime": "2026-07-17T10:05:00.000Z",
      "created_at": "2026-07-17T09:17:05.000Z",
      "updated_at": "2026-07-17T09:17:05.000Z"
    }
  ]
}
```

未找到时返回 `404`：

```json
{ "ok": false, "message": "没有找到该 TrayID 的记录" }
```

---

### 4.6 按 InkID 反查 TrayID

```http
GET /api/ink/:inkId/tray
```

示例：

```http
GET /api/ink/INK001/tray
```

**成功响应**

```json
{
  "ok": true,
  "message": "查询成功",
  "inkId": "INK001",
  "trayId": "SA20260717001",
  "data": {
    "id": 1,
    "Factory": "F",
    "Model": "M1000",
    "PEcode": "PE-2026-001",
    "TrayID": "SA20260717001",
    "InkID": "INK001",
    "TrayTime": "2026-07-17T10:00:00.000Z",
    "PETime": "2026-07-17T10:05:00.000Z",
    "created_at": "2026-07-17T09:17:05.000Z",
    "updated_at": "2026-07-17T09:17:05.000Z"
  }
}
```

---

### 4.7 分页查询全部记录

```http
GET /api/data?limit=20&offset=0
```

| 参数     | 类型 | 默认 | 范围      | 说明                |
|----------|------|------|----------|---------------------|
| `limit`  | int  | 20   | 1 ~ 100  | 每页条数             |
| `offset` | int  | 0    | ≥ 0      | 偏移量，用于翻页      |

**成功响应**

```json
{
  "ok": true,
  "data": [ /* 记录数组 */ ],
  "limit": 20,
  "offset": 0
}
```

---

## 5. 状态码与错误

所有错误响应统一返回：

```json
{ "ok": false, "message": "错误描述" }
```

| 状态码 | 含义         | 触发场景                                   |
|-------|--------------|-------------------------------------------|
| 200   | 成功         | 查询、`PEcode` 绑定成功                     |
| 201   | 创建成功     | `TrayID` 绑定 `InkID` 成功                  |
| 400   | 参数缺失     | 必填字段为空                                |
| 404   | 未找到       | 查询不到记录，或 `PEcode` 绑定前缺少 `InkID` |
| 409   | 业务冲突     | `InkID` 重复、超出数量限制、`PEcode` 冲突    |
| 500   | 服务异常     | 数据库异常等                                |

---

## 6. 调用顺序建议

完整的写入流程：

1. `GET /api/tray/auto-id` — 取一个新 `TrayID`
2. `POST /api/tray/ink` — 重复调用，把同批次多个 `InkID` 绑到同一 `TrayID`（最多 6 个）
3. `POST /api/tray/pecode` — 把 `PEcode` 补到该 `TrayID` 的所有记录上

追溯查询：

- 知道 `TrayID` → `GET /api/tray/:trayId/inks`
- 知道 `InkID` → `GET /api/ink/:inkId/tray`
- 浏览/导出 → `GET /api/data`

---

## 7. curl 调用示例

> 把 `127.0.0.1:3000` 换成实际部署机 IP。

### 7.1 健康检查

```bash
curl http://127.0.0.1:3000/health
```

### 7.2 自动生成 TrayID

```bash
curl http://127.0.0.1:3000/api/tray/auto-id
```

### 7.3 TrayID 绑定 InkID

```bash
curl -X POST http://127.0.0.1:3000/api/tray/ink \
  -H "Content-Type: application/json" \
  -d '{
    "Factory": "F",
    "Model": "M1000",
    "TrayID": "SA20260717001",
    "InkID": "INK001",
    "TrayTime": "2026-07-17 10:00:00"
  }'
```

### 7.4 TrayID 绑定 PEcode

```bash
curl -X POST http://127.0.0.1:3000/api/tray/pecode \
  -H "Content-Type: application/json" \
  -d '{
    "TrayID": "SA20260717001",
    "PEcode": "PE-2026-001",
    "PETime": "2026-07-17 10:05:00"
  }'
```

### 7.5 按 TrayID 查询

```bash
curl http://127.0.0.1:3000/api/tray/SA20260717001/inks
```

### 7.6 按 InkID 查询

```bash
curl http://127.0.0.1:3000/api/ink/INK001/tray
```

### 7.7 分页查询

```bash
# 第一页，每页 20 条
curl "http://127.0.0.1:3000/api/data?limit=20&offset=0"

# 第二页
curl "http://127.0.0.1:3000/api/data?limit=20&offset=20"
```

---

## 8. 常见问题

**Q1：InkID 已经绑过，能换到另一个 TrayID 吗？**
不能。`InkID` 全局唯一，已绑定的不能再次写入，需要先在数据库删除原记录。

**Q2：PEcode 绑错了怎么改？**
当前接口不允许重复绑定不同 `PEcode`，需要先在数据库清除该 `TrayID` 记录里的 `PEcode` 字段后重新调用。

**Q3：一个 TrayID 最多能绑几个 InkID？**
6 个，超出会返回 `409`。

**Q4：一个 PEcode 最多能覆盖多少 InkID？**
90 个（跨多个 TrayID 累计）。

**Q5：TrayID 必须用 auto-id 接口生成吗？**
不是强制要求，业务方也可自带 `TrayID` 调用 `/api/tray/ink`，但建议使用 `auto-id` 接口以保证唯一与规范。

---

## 9. 卡站功能（SN 站点顺序校验）

### 9.1 业务规则

- SN 必须按所属流程预设的工站顺序逐站过站
- 跳站、回退、重复过站、未从首站开始 → 返回 `status: "NG"` 并附 `reason` 枚举
- 流程按 **Model** 自动路由：每个 Model 通过 `mes_model_flow` 映射到一个 `flow_code`
- 每次 NG 也写日志，便于产线追溯异常源
- **HTTP 状态码恒为 200**，结果看 body 里的 `status` 字段（OK/NG）

### 9.2 涉及的数据表

| 表名                    | 作用                              |
|------------------------|-----------------------------------|
| `mes_flow`             | 流程定义（一个 flow_code = 一条线）|
| `mes_flow_station`     | 流程节点（按 seq 排序为过站顺序）   |
| `mes_model_flow`       | Model → FlowCode 映射             |
| `mes_sn_station_log`   | SN 过站日志（含 OK 和 NG）         |

### 9.3 接口清单

| 方法 | 路径                      | 说明              |
|------|--------------------------|-------------------|
| POST | `/api/sn/pass`           | SN 过站（校验+落库）|
| GET  | `/api/sn/:sn/history`    | 查 SN 过站历史     |

### 9.4 SN 过站

```http
POST /api/sn/pass
Content-Type: application/json
```

**请求体**

```json
{
  "SN": "A001",
  "Model": "M1000",
  "Station": "S10"
}
```

**成功响应**（HTTP 200）

```json
{
  "status": "OK",
  "message": "过站成功",
  "data": {
    "sn": "A001",
    "model": "M1000",
    "flowCode": "F_M1000",
    "station": "S10",
    "seq": 1,
    "nextStation": "S20"
  }
}
```

**NG 响应**（HTTP 仍 200）

```json
{
  "status": "NG",
  "message": "SN 未按顺序过站：跳过工站",
  "reason": "SKIP_STATION",
  "data": {
    "sn": "A001",
    "model": "M1000",
    "flowCode": "F_M1000",
    "actualStation": "S30",
    "actualSeq": 3,
    "expectedStation": "S20",
    "expectedSeq": 2,
    "lastStation": "S10",
    "lastSeq": 1
  }
}
```

### 9.5 `reason` 枚举

| reason                  | 触发条件                                | 提示语                       |
|------------------------|-----------------------------------------|------------------------------|
| `MODEL_NOT_BOUND`       | 请求的 Model 在 `mes_model_flow` 里没配 | 该 Model 未绑定流程           |
| `FLOW_EMPTY`            | flow_code 下没有启用的工站               | 流程未配置启用的工站          |
| `STATION_NOT_IN_FLOW`   | 该 Station 不属于当前流程               | 该工站不属于当前流程          |
| `NOT_FIRST_STATION`     | 新 SN 直接跳到非首站                    | 新 SN 必须从流程首站开始过    |
| `SKIP_STATION`          | 已过到 seq=N，本次想过 seq>N+1          | SN 未按顺序过站：跳过工站     |
| `DUPLICATE_STATION`     | 同 SN 同工站已经 OK 过                  | SN 在该工站已过站             |
| `INTERNAL_ERROR`        | 数据库异常或参数缺失                    | 服务异常                      |

### 9.6 查 SN 过站历史

```http
GET /api/sn/:sn/history?limit=50&offset=0&status=OK
```

| 参数     | 类型 | 默认 | 范围       | 说明                |
|----------|------|------|-----------|---------------------|
| `limit`  | int  | 50   | 1 ~ 200   | 每页条数            |
| `offset` | int  | 0    | ≥ 0       | 翻页偏移量          |
| `status` | str  | -    | OK / NG   | 过滤，不传则返回全部 |

**响应**

```json
{
  "status": "OK",
  "message": "查询成功",
  "data": [
    {
      "id": 5,
      "sn": "A001",
      "model": "M1000",
      "flow_code": "F_M1000",
      "station_code": "S20",
      "seq": 2,
      "status": "OK",
      "reason": null,
      "result_msg": "过站成功",
      "created_at": "2026-07-18T12:51:29.000Z"
    },
    {
      "id": 4,
      "sn": "A001",
      "model": "M1000",
      "flow_code": "F_M1000",
      "station_code": "S30",
      "seq": 3,
      "status": "NG",
      "reason": "SKIP_STATION",
      "result_msg": "SKIP_STATION",
      "created_at": "2026-07-18T12:51:29.000Z"
    }
  ],
  "total": 5,
  "limit": 50,
  "offset": 0
}
```

### 9.7 流程初始化 SQL（首次部署）

```sql
USE mes_api;

-- 1. 创建流程
INSERT INTO mes_flow (flow_code, flow_name) VALUES ('F_M1000', 'M1000 主流程');

-- 2. 配置流程节点（seq 必须从 1 开始连续递增）
INSERT INTO mes_flow_station (flow_code, station_code, station_name, seq) VALUES
  ('F_M1000', 'S10', 'SMT 印刷', 1),
  ('F_M1000', 'S20', '贴片',     2),
  ('F_M1000', 'S30', '回流焊',   3),
  ('F_M1000', 'S40', 'AOI 检测', 4);

-- 3. 绑定 Model → FlowCode
INSERT INTO mes_model_flow (model, flow_code) VALUES ('M1000', 'F_M1000');
```

新增流程只需复用以上三步；停用某工站用 `UPDATE mes_flow_station SET is_active=0 WHERE ...`。

### 9.8 curl 测试示例

```bash
# (a) 新 SN 直接跳到 S20 → NG NOT_FIRST_STATION
curl -X POST http://127.0.0.1:3000/api/sn/pass \
  -H "Content-Type: application/json" \
  -d '{"SN":"A001","Model":"M1000","Station":"S20"}'

# (b) 新 SN 过 S10 → OK，nextStation=S20
curl -X POST http://127.0.0.1:3000/api/sn/pass \
  -H "Content-Type: application/json" \
  -d '{"SN":"A001","Model":"M1000","Station":"S10"}'

# (c) 同 SN 再过 S10 → NG DUPLICATE_STATION
curl -X POST http://127.0.0.1:3000/api/sn/pass \
  -H "Content-Type: application/json" \
  -d '{"SN":"A001","Model":"M1000","Station":"S10"}'

# (d) 跳过 S20 直接过 S30 → NG SKIP_STATION
curl -X POST http://127.0.0.1:3000/api/sn/pass \
  -H "Content-Type: application/json" \
  -d '{"SN":"A001","Model":"M1000","Station":"S30"}'

# (e) 正常过 S20 → OK，nextStation=S30
curl -X POST http://127.0.0.1:3000/api/sn/pass \
  -H "Content-Type: application/json" \
  -d '{"SN":"A001","Model":"M1000","Station":"S20"}'

# (f) 查历史（含 NG）
curl http://127.0.0.1:3000/api/sn/A001/history

# (f') 只看 NG 记录
curl "http://127.0.0.1:3000/api/sn/A001/history?status=NG"
```

### 9.9 卡站设计说明（不影响现有接口）

- 新增代码全部位于 `src/modules/station-flow.js`，导出独立 `express.Router()`
- `src/app.js` 仅在 404 兜底前加一行 `app.use('/api', require('./modules/station-flow'))`
- 新表 4 张，与现有 `mes_trace_records` / `mes_tray_ids` 完全隔离
- 现有 `/api/tray/*` 等 7 个接口行为不变

### 9.10 当前限制

- **不支持返工**：SN NG 之后回流重做需要先在 `mes_sn_station_log` 清除该 SN 的 OK 记录
- **不支持并行工站**：同一 SN 不能同时进入两个工站
- **流程变更不影响在制 SN**：流程定义修改后，已经过站的 SN 不会重新计算路径
