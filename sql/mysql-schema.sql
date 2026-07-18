CREATE DATABASE IF NOT EXISTS mes_api DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE mes_api;

CREATE TABLE IF NOT EXISTS app_data_records (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(128) NOT NULL,
  value LONGTEXT NOT NULL,
  remark VARCHAR(255) NULL,
  payload_json JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_app_data_records_name (name),
  INDEX idx_app_data_records_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- 卡站功能表（与 src/db.js ensureSchema() 保持一致）
-- ============================================================

-- 流程定义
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

-- 流程节点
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

-- Model → Flow 映射
CREATE TABLE IF NOT EXISTS mes_model_flow (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  model VARCHAR(100) NOT NULL,
  flow_code VARCHAR(64) NOT NULL,
  is_active TINYINT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_mes_model_flow_model (model)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- SN 过站日志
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
