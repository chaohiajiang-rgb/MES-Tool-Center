const express = require('express');
const { getPool } = require('./db');

async function validateTrayInk(pool, record) {
  const [inkRows] = await pool.execute(
    `
      SELECT id
      FROM mes_trace_records
      WHERE InkID = ?
      LIMIT 1
    `,
    [record.InkID]
  );

  if (inkRows.length) {
    return {
      ok: false,
      statusCode: 409,
      message: 'InkID 已存在'
    };
  }

  const [trayRows] = await pool.execute(
    `
      SELECT COUNT(*) AS total
      FROM mes_trace_records
      WHERE TrayID = ?
    `,
    [record.TrayID]
  );

  if (Number(trayRows[0]?.total || 0) >= 6) {
    return {
      ok: false,
      statusCode: 409,
      message: 'TrayID 已绑定 6 个 InkID，不能继续新增'
    };
  }

  return { ok: true };
}

async function validateTrayPecode(pool, record) {
  const [trayRows] = await pool.execute(
    `
      SELECT id, PEcode
      FROM mes_trace_records
      WHERE TrayID = ?
      ORDER BY id ASC
    `,
    [record.TrayID]
  );

  if (!trayRows.length) {
    return {
      ok: false,
      statusCode: 404,
      message: 'TrayID 不存在，请先上传 TrayID 绑定 InkID'
    };
  }

  if (trayRows.some((row) => row.PEcode && row.PEcode !== record.PEcode)) {
    return {
      ok: false,
      statusCode: 409,
      message: '该 TrayID 已绑定过其他 PEcode，不能重复绑定'
    };
  }

  const [peRows] = await pool.execute(
    `
      SELECT COUNT(*) AS total
      FROM mes_trace_records
      WHERE PEcode = ?
    `,
    [record.PEcode]
  );

  if (Number(peRows[0]?.total || 0) + trayRows.length > 90) {
    return {
      ok: false,
      statusCode: 409,
      message: 'PEcode 已绑定 90 个 InkID，不能继续新增'
    };
  }

  return { ok: true, trayRows };
}

function createApp() {
  const app = express();

  app.use(express.json({ limit: '1mb' }));

  app.get('/health', async (_, res) => {
    try {
      const pool = getPool();
      await pool.query('SELECT 1');
      res.json({ ok: true, message: 'healthy' });
    } catch (error) {
      res.status(500).json({ ok: false, message: `服务异常：${error.message}` });
    }
  });

  app.post('/api/tray/ink', async (req, res) => {
    const { Factory, Model, TrayID, InkID, TrayTime = null } = req.body || {};

    if (!Factory || !Model || !TrayID || !InkID) {
      return res.status(400).json({
        ok: false,
        message: 'Factory、Model、TrayID、InkID 不能为空'
      });
    }

    try {
      const pool = getPool();
      const validation = await validateTrayInk(pool, { TrayID, InkID });

      if (!validation.ok) {
        return res.status(validation.statusCode).json({
          ok: false,
          message: validation.message
        });
      }

      const [result] = await pool.execute(
        `
          INSERT INTO mes_trace_records
          (Factory, Model, PEcode, TrayID, InkID, TrayTime, PETime, created_at, updated_at)
          VALUES (?, ?, NULL, ?, ?, ?, NULL, NOW(), NOW())
        `,
        [String(Factory), String(Model), String(TrayID), String(InkID), TrayTime || null]
      );

      res.status(201).json({
        ok: true,
        message: 'TrayID 绑定 InkID 成功',
        id: result.insertId
      });
    } catch (error) {
      if (String(error.message || '').includes('Duplicate entry')) {
        return res.status(409).json({
          ok: false,
          message: 'InkID 已存在'
        });
      }
      res.status(500).json({
        ok: false,
        message: `写入失败：${error.message}`
      });
    }
  });

  app.post('/api/tray/pecode', async (req, res) => {
    const { TrayID, PEcode, PETime = null } = req.body || {};

    if (!TrayID || !PEcode) {
      return res.status(400).json({
        ok: false,
        message: 'TrayID、PEcode 不能为空'
      });
    }

    try {
      const pool = getPool();
      const validation = await validateTrayPecode(pool, { TrayID, PEcode });

      if (!validation.ok) {
        return res.status(validation.statusCode).json({
          ok: false,
          message: validation.message
        });
      }

      const [result] = await pool.execute(
        `
          UPDATE mes_trace_records
          SET PEcode = ?, PETime = ?, updated_at = NOW()
          WHERE TrayID = ? AND (PEcode IS NULL OR PEcode = '')
        `,
        [String(PEcode), PETime || null, String(TrayID)]
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({
          ok: false,
          message: '没有找到可绑定的 TrayID 记录'
        });
      }

      res.json({
        ok: true,
        message: 'PEcode 绑定 TrayID 成功',
        updated: result.affectedRows
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        message: `写入失败：${error.message}`
      });
    }
  });

  app.get('/api/tray/auto-id', async (req, res) => {
    try {
      const pool = getPool();

      // 当天日期 YYYYMMDD
      const now = new Date();
      const dateStr =
        `${now.getFullYear()}` +
        `${String(now.getMonth() + 1).padStart(2, '0')}` +
        `${String(now.getDate()).padStart(2, '0')}`;
      const prefix = `SA${dateStr}`;

      // 查询当天已生成的最大序号（从 mes_tray_ids 表）
      const [rows] = await pool.execute(
        `
          SELECT MAX(seq) AS maxSeq
          FROM mes_tray_ids
          WHERE date_str = ?
        `,
        [dateStr]
      );

      let seq = Number(rows[0]?.maxSeq || 0) + 1;

      // 生成 TrayID 并写入数据库，唯一约束防重复
      const trayId = `${prefix}${String(seq).padStart(3, '0')}`;

      try {
        await pool.execute(
          `
            INSERT INTO mes_tray_ids (TrayID, date_str, seq, created_at)
            VALUES (?, ?, ?, NOW())
          `,
          [trayId, dateStr, seq]
        );
      } catch (insertErr) {
        // 并发冲突时重试一次，取最新最大序号 +1
        if (String(insertErr.message || '').includes('Duplicate')) {
          const [retryRows] = await pool.execute(
            `SELECT MAX(seq) AS maxSeq FROM mes_tray_ids WHERE date_str = ?`,
            [dateStr]
          );
          seq = Number(retryRows[0]?.maxSeq || 0) + 1;
          const retryTrayId = `${prefix}${String(seq).padStart(3, '0')}`;
          await pool.execute(
            `INSERT INTO mes_tray_ids (TrayID, date_str, seq, created_at) VALUES (?, ?, ?, NOW())`,
            [retryTrayId, dateStr, seq]
          );
          return res.json({
            ok: true,
            message: '获取 TrayID 成功',
            data: { trayId: retryTrayId, date: dateStr, seq }
          });
        }
        throw insertErr;
      }

      res.json({
        ok: true,
        message: '获取 TrayID 成功',
        data: {
          trayId,
          date: dateStr,
          seq
        }
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        message: `获取失败：${error.message}`
      });
    }
  });

  app.get('/api/tray/:trayId/inks', async (req, res) => {
    const { trayId } = req.params;

    if (!trayId) {
      return res.status(400).json({
        ok: false,
        message: 'TrayID 不能为空'
      });
    }

    try {
      const pool = getPool();
      const [rows] = await pool.execute(
        `
          SELECT id, Factory, Model, PEcode, TrayID, InkID, TrayTime, PETime, created_at, updated_at
          FROM mes_trace_records
          WHERE TrayID = ?
          ORDER BY id ASC
        `,
        [trayId]
      );

      if (!rows.length) {
        return res.status(404).json({
          ok: false,
          message: '没有找到该 TrayID 的记录'
        });
      }

      return res.json({
        ok: true,
        message: '查询成功',
        data: rows,
        trayId
      });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        message: `查询失败：${error.message}`
      });
    }
  });

  app.get('/api/ink/:inkId/tray', async (req, res) => {
    const { inkId } = req.params;

    if (!inkId) {
      return res.status(400).json({
        ok: false,
        message: 'InkID 不能为空'
      });
    }

    try {
      const pool = getPool();
      const [rows] = await pool.execute(
        `
          SELECT id, Factory, Model, PEcode, TrayID, InkID, TrayTime, PETime, created_at, updated_at
          FROM mes_trace_records
          WHERE InkID = ?
          LIMIT 1
        `,
        [inkId]
      );

      if (!rows.length) {
        return res.status(404).json({
          ok: false,
          message: '没有找到该 InkID 的记录'
        });
      }

      return res.json({
        ok: true,
        message: '查询成功',
        data: rows[0],
        inkId,
        trayId: rows[0].TrayID
      });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        message: `查询失败：${error.message}`
      });
    }
  });

  app.get('/api/data', async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100);
    const offset = Math.max(Number(req.query.offset || 0), 0);

    try {
      const pool = getPool();
      const [rows] = await pool.execute(
        `
          SELECT id, Factory, Model, PEcode, TrayID, InkID, TrayTime, PETime, created_at, updated_at
          FROM mes_trace_records
          ORDER BY id DESC
          LIMIT ? OFFSET ?
        `,
        [limit, offset]
      );

      res.json({
        ok: true,
        data: rows,
        limit,
        offset
      });
    } catch (error) {
      res.status(500).json({
        ok: false,
        message: `查询失败：${error.message}`
      });
    }
  });

  // 卡站功能（新模块，独立 router，不影响现有接口）
  app.use('/api', require('./modules/station-flow'));

  app.use((_, res) => {
    res.status(404).json({ ok: false, message: '接口不存在' });
  });

  return app;
}

module.exports = {
  createApp
};
