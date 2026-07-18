const express = require('express');
const { getPool } = require('../db');

const router = express.Router();

const REASON_MESSAGES = {
  MODEL_NOT_BOUND: '该 Model 未绑定流程',
  FLOW_EMPTY: '流程未配置启用的工站',
  STATION_NOT_IN_FLOW: '该工站不属于当前流程',
  NOT_FIRST_STATION: '新 SN 必须从流程首站开始过',
  SKIP_STATION: 'SN 未按顺序过站：跳过工站',
  DUPLICATE_STATION: 'SN 在该工站已过站',
  INTERNAL_ERROR: '服务异常'
};

function ng(reason, data, message) {
  return {
    status: 'NG',
    message: message || REASON_MESSAGES[reason] || 'NG',
    reason,
    data: data || {}
  };
}

function ok(data, message) {
  return {
    status: 'OK',
    message: message || '操作成功',
    data: data || {}
  };
}

async function passStation(pool, { sn, model, station }) {
  // 1. 查 Model → FlowCode
  const [mf] = await pool.execute(
    'SELECT flow_code FROM mes_model_flow WHERE model = ? AND is_active = 1 LIMIT 1',
    [model]
  );
  if (!mf.length) {
    return ng('MODEL_NOT_BOUND', { model });
  }
  const flowCode = mf[0].flow_code;

  // 2. 查流程节点
  const [nodes] = await pool.execute(
    'SELECT station_code, seq FROM mes_flow_station WHERE flow_code = ? AND is_active = 1 ORDER BY seq ASC',
    [flowCode]
  );
  if (!nodes.length) {
    return ng('FLOW_EMPTY', { flowCode });
  }
  const node = nodes.find((n) => n.station_code === station);
  if (!node) {
    return ng('STATION_NOT_IN_FLOW', { flowCode, station });
  }

  // 3. 查 SN 已过站记录（仅 OK）
  const [done] = await pool.execute(
    `SELECT seq FROM mes_sn_station_log
     WHERE sn = ? AND flow_code = ? AND status = 'OK'
     ORDER BY seq ASC`,
    [sn, flowCode]
  );
  const doneSeqs = done.map((r) => r.seq);
  const lastSeq = doneSeqs.length ? Math.max(...doneSeqs) : 0;

  // 4. 判定
  let reason = null;
  if (doneSeqs.includes(node.seq)) {
    reason = 'DUPLICATE_STATION';
  } else if (lastSeq === 0 && node.seq !== 1) {
    reason = 'NOT_FIRST_STATION';
  } else if (lastSeq > 0 && node.seq !== lastSeq + 1) {
    reason = 'SKIP_STATION';
  }

  const expectedSeq = lastSeq + 1;
  const expectedStation = nodes.find((n) => n.seq === expectedSeq)?.station_code || null;
  const lastStation = nodes.find((n) => n.seq === lastSeq)?.station_code || null;
  const nextStation = reason ? null : (nodes.find((n) => n.seq === node.seq + 1)?.station_code || null);

  // 5. 落库（OK 或 NG 都写日志，便于审计），事务 + UNIQUE 兜底并发
  let dbErr = null;
  let duplicateCaught = false;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(
      `INSERT INTO mes_sn_station_log
       (sn, model, flow_code, station_code, seq, status, reason, result_msg)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sn,
        model,
        flowCode,
        station,
        node.seq,
        reason ? 'NG' : 'OK',
        reason,
        reason || '过站成功'
      ]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    if (/Duplicate entry/i.test(e.message || '')) {
      duplicateCaught = true;
    } else {
      dbErr = e;
    }
  } finally {
    conn.release();
  }

  if (dbErr) {
    return ng('INTERNAL_ERROR', { detail: dbErr.message });
  }
  if (duplicateCaught && !reason) {
    return ng('DUPLICATE_STATION', {
      sn, flowCode, actualStation: station, actualSeq: node.seq, lastSeq
    });
  }
  if (reason) {
    return ng(reason, {
      sn,
      model,
      flowCode,
      actualStation: station,
      actualSeq: node.seq,
      expectedStation,
      expectedSeq,
      lastStation,
      lastSeq
    });
  }
  return ok({
    sn,
    model,
    flowCode,
    station,
    seq: node.seq,
    nextStation
  }, '过站成功');
}

// POST /api/sn/pass
router.post('/sn/pass', async (req, res) => {
  const { SN, Model, Station } = req.body || {};
  if (!SN || !Model || !Station) {
    return res.status(200).json(ng('INTERNAL_ERROR', { SN, Model, Station }, 'SN、Model、Station 不能为空'));
  }
  try {
    const pool = getPool();
    const result = await passStation(pool, {
      sn: String(SN),
      model: String(Model),
      station: String(Station)
    });
    res.json(result);
  } catch (error) {
    res.json(ng('INTERNAL_ERROR', { detail: error.message }));
  }
});

// GET /api/sn/:sn/history
router.get('/sn/:sn/history', async (req, res) => {
  const { sn } = req.params;
  if (!sn) {
    return res.json({ status: 'NG', message: 'SN 不能为空', reason: 'INTERNAL_ERROR', data: {} });
  }
  const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
  const offset = Math.max(Number(req.query.offset || 0), 0);
  const statusFilter = req.query.status;

  try {
    const pool = getPool();
    let where = 'WHERE sn = ?';
    const params = [sn];
    if (statusFilter === 'OK' || statusFilter === 'NG') {
      where += ' AND status = ?';
      params.push(statusFilter);
    }
    const [rows] = await pool.query(
      `SELECT id, sn, model, flow_code, station_code, seq, status, reason, result_msg, created_at
       FROM mes_sn_station_log
       ${where}
       ORDER BY id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total FROM mes_sn_station_log ${where}`,
      params
    );
    res.json({
      status: 'OK',
      message: '查询成功',
      data: rows,
      total: Number(countRows[0]?.total || 0),
      limit,
      offset
    });
  } catch (error) {
    res.json({
      status: 'NG',
      message: `查询失败：${error.message}`,
      reason: 'INTERNAL_ERROR',
      data: {}
    });
  }
});

module.exports = router;
