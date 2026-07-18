const mysql = require('mysql2/promise');

let pool;

function getMysqlConfig() {
  const {
    MYSQL_HOST,
    MYSQL_PORT,
    MYSQL_USER,
    MYSQL_PASSWORD,
    MYSQL_DATABASE
  } = process.env;

  const missing = ['MYSQL_HOST', 'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_DATABASE']
    .filter((key) => !process.env[key]);

  if (missing.length) {
    throw new Error(`Missing MySQL env vars: ${missing.join(', ')}`);
  }

  return {
    host: MYSQL_HOST,
    port: Number(MYSQL_PORT || 3306),
    user: MYSQL_USER,
    password: MYSQL_PASSWORD,
    database: MYSQL_DATABASE,
    waitForConnections: true,
    connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT || 10),
    queueLimit: 0,
    timezone: 'Z'
  };
}

function getPool() {
  if (!pool) {
    pool = mysql.createPool(getMysqlConfig());
  }
  return pool;
}

async function ensureSchema() {
  const db = getPool();
  await db.execute(`
    CREATE TABLE IF NOT EXISTS mes_trace_records (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      Factory VARCHAR(100) NOT NULL,
      Model VARCHAR(100) NOT NULL,
      PEcode VARCHAR(100) NULL,
      TrayID VARCHAR(100) NOT NULL,
      InkID VARCHAR(100) NOT NULL,
      TrayTime DATETIME NULL,
      PETime DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      INDEX idx_mes_trace_records_factory (Factory),
      INDEX idx_mes_trace_records_model (Model),
      INDEX idx_mes_trace_records_pecode (PEcode),
      INDEX idx_mes_trace_records_trayid (TrayID),
      INDEX idx_mes_trace_records_inkid (InkID),
      INDEX idx_mes_trace_records_traytime (TrayTime),
      INDEX idx_mes_trace_records_petime (PETime)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS mes_tray_ids (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      TrayID VARCHAR(100) NOT NULL,
      date_str VARCHAR(8) NOT NULL,
      seq INT UNSIGNED NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_mes_tray_ids_trayid (TrayID),
      INDEX idx_mes_tray_ids_datestr (date_str)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  // ===== 卡站功能新增表（不影响现有表） =====
  await db.execute(`
    CREATE TABLE IF NOT EXISTS mes_flow (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      flow_code VARCHAR(64) NOT NULL,
      flow_name VARCHAR(128) NULL,
      is_active TINYINT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_mes_flow_flowcode (flow_code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS mes_flow_station (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      flow_code VARCHAR(64) NOT NULL,
      station_code VARCHAR(64) NOT NULL,
      station_name VARCHAR(128) NULL,
      seq INT UNSIGNED NOT NULL,
      is_active TINYINT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_mes_flow_station_codesq (flow_code, seq),
      UNIQUE KEY uk_mes_flow_station_codest (flow_code, station_code),
      INDEX idx_mes_flow_station_active (flow_code, is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS mes_model_flow (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      model VARCHAR(100) NOT NULL,
      flow_code VARCHAR(64) NOT NULL,
      is_active TINYINT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_mes_model_flow_model (model)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS mes_sn_station_log (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      sn VARCHAR(128) NOT NULL,
      model VARCHAR(100) NULL,
      flow_code VARCHAR(64) NOT NULL,
      station_code VARCHAR(64) NOT NULL,
      seq INT UNSIGNED NOT NULL,
      status VARCHAR(8) NOT NULL,
      reason VARCHAR(32) NULL,
      result_msg VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_mes_sn_station_log_snseq (sn, flow_code, seq, status),
      INDEX idx_mes_sn_station_log_sntime (sn, created_at),
      INDEX idx_mes_sn_station_log_flowst (flow_code, station_code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await db.execute(`
    ALTER TABLE mes_trace_records
    MODIFY COLUMN PEcode VARCHAR(100) NULL
  `);

  const [duplicateRows] = await db.execute(`
    SELECT InkID, COUNT(*) AS total
    FROM mes_trace_records
    GROUP BY InkID
    HAVING COUNT(*) > 1
    LIMIT 1
  `);

  if (duplicateRows.length) {
    console.warn(
      `Skip adding unique index for InkID because duplicate data exists: ${duplicateRows[0].InkID}`
    );
    return;
  }

  const [indexRows] = await db.execute(`
    SHOW INDEX FROM mes_trace_records
    WHERE Key_name = 'uk_mes_trace_records_inkid'
  `);

  if (!indexRows.length) {
    await db.execute(`
      ALTER TABLE mes_trace_records
      ADD UNIQUE KEY uk_mes_trace_records_inkid (InkID)
    `);
  }
}

module.exports = {
  getPool,
  ensureSchema
};
