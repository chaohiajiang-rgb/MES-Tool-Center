const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const sql = require('mssql');
const initSqlJs = require('sql.js');

let mainWindow;
let currentSession = null;

const demoData = {
  Trace_Product: [
    { ProductNo: 'P1001', Name: '产品A', Status: 'OK', UpdatedAt: '2026-07-01 09:10:00' },
    { ProductNo: 'P1002', Name: '产品B', Status: 'NG', UpdatedAt: '2026-07-01 10:22:00' }
  ],
  Trace_Send_Log: [
    { Id: 1, Message: '发送成功', Level: 'Info', CreatedAt: '2026-07-02 08:30:00' },
    { Id: 2, Message: '连接重试', Level: 'Warn', CreatedAt: '2026-07-02 09:01:00' }
  ],
  Trace_Error: [
    { Id: 1, ErrorCode: 'E001', Description: '设备离线', CreatedAt: '2026-07-02 11:15:00' }
  ]
};

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#f3f6fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

function loadAppConfig() {
  const configPath = app.isPackaged
    ? path.join(process.resourcesPath, 'config', 'sqlserver.config.json')
    : path.join(__dirname, 'config', 'sqlserver.config.json');
  if (!fs.existsSync(configPath)) {
    return {
      authMode: 'demo',
      users: {
        admin: { password: 'admin123', role: 'admin', displayName: '管理员' },
        query: { password: 'query123', role: 'query', displayName: '查询员' }
      },
      rolePermissions: {
        admin: ['Trace_Product', 'Trace_Send_Log', 'Trace_Error'],
        query: ['Trace_Product', 'Trace_Send_Log']
      },
      queryTables: [
        { key: 'Trace_Product', label: 'Trace_Product', tableName: 'Trace_Product' },
        { key: 'Trace_Send_Log', label: 'Trace_Send_Log', tableName: 'Trace_Send_Log' },
        { key: 'Trace_Error', label: 'Trace_Error', tableName: 'Trace_Error' }
      ]
    };
  }

  return JSON.parse(fs.readFileSync(configPath, 'utf8'));
}

const appConfig = loadAppConfig();
let metadataCache = null;
let metadataLoadPromise = null;
let localDbReadyPromise = null;
let localSql = null;

function isLocalDbMode() {
  return String(process.env.DB_DRIVER || '').toLowerCase() === 'sqlite' || String(process.env.LOCAL_TEST_DB || '').toLowerCase() === 'true';
}

function getLocalDbPath() {
  return process.env.LOCAL_DB_PATH || path.join(__dirname, 'data', 'local-test.sqlite');
}

function getDbConfig() {
  const required = ['DB_SERVER', 'DB_USER', 'DB_PASSWORD', 'DB_DATABASE'];
  if (!required.every((key) => process.env[key])) {
    return null;
  }

  return {
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    server: process.env.DB_SERVER,
    database: process.env.DB_DATABASE,
    port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 1433,
    options: {
      encrypt: String(process.env.DB_ENCRYPT || 'false').toLowerCase() === 'true',
      trustServerCertificate: true
    }
  };
}

function getQueryTables() {
  return (appConfig.queryTables || []).map((item) => ({
    key: item.key || item.tableName,
    label: item.label || item.tableName,
    tableName: item.tableName || item.key,
    searchableColumns: item.searchableColumns || []
  }));
}

function getQueries() {
  return (appConfig.queries || []).map((item) => ({
    id: item.id,
    label: item.label || item.id,
    tableName: item.tableName,
    schema: item.schema || 'dbo',
    permissions: item.permissions || [],
    conditions: item.conditions || [],
    resultColumns: item.resultColumns || []
  }));
}

function getMetadataTables() {
  const metadata = appConfig.metadata || {};
  return {
    definitionsTable: metadata.definitionsTable || 'dbo.AppQueryDefinitions',
    permissionsTable: metadata.permissionsTable || 'dbo.AppQueryPermissions'
  };
}

function getLocalSchema() {
  const q = (appConfig.queries || []).find((item) => item.id === 'cleaning_rack_binding');
  return q || {
    id: 'cleaning_rack_binding',
    label: '清洗架绑定信息查询',
    tableName: 'Trace_CleaningRackBind',
    schema: 'main',
    permissions: ['admin', 'query'],
    conditions: [
      { name: 'rackProcess', label: '插架工序', type: 'select', column: 'RackProcess', required: true, options: [] },
      { name: 'cleaningRackId', label: '清洗架ID', type: 'text', column: 'CleaningRackId', placeholder: '请输入清洗架码' },
      { name: 'startTime', label: '开始时间', type: 'datetime', column: 'BindTime', operator: '>=' },
      { name: 'endTime', label: '结束时间', type: 'datetime', column: 'BindTime', operator: '<=' }
    ],
    resultColumns: [
      { key: 'Seq', label: '序号' },
      { key: 'RackCode', label: '架子码' },
      { key: 'Status', label: '状态' },
      { key: 'BindPosition', label: '绑定位置' },
      { key: 'GlassCode', label: '玻璃码' },
      { key: 'PhysicalAddress', label: '物理地址' },
      { key: 'BindTime', label: '绑定时间' }
    ],
    orderByColumn: 'BindTime'
  };
}

async function getLocalDb() {
  if (!localDbReadyPromise) {
    localDbReadyPromise = (async () => {
      const dbPath = getLocalDbPath();
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      localSql = await initSqlJs();
      let db;
      if (fs.existsSync(dbPath)) {
        const file = fs.readFileSync(dbPath);
        db = new localSql.Database(file);
      } else {
        db = new localSql.Database();
        const schema = getLocalSchema();
        db.run(`
          CREATE TABLE IF NOT EXISTS AppQueryDefinitions (
            QueryId TEXT PRIMARY KEY,
            Label TEXT NOT NULL,
            TableName TEXT NOT NULL,
            SchemaName TEXT NOT NULL DEFAULT 'main',
            ConditionsJson TEXT,
            ResultColumnsJson TEXT,
            OrderByColumn TEXT,
            Enabled INTEGER NOT NULL DEFAULT 1,
            SortOrder INTEGER NOT NULL DEFAULT 0
          );
          CREATE TABLE IF NOT EXISTS AppQueryPermissions (
            Id INTEGER PRIMARY KEY AUTOINCREMENT,
            QueryId TEXT NOT NULL,
            RoleName TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS AppUsers (
            UserName TEXT PRIMARY KEY,
            PasswordHash TEXT NOT NULL,
            DisplayName TEXT NOT NULL,
            RoleName TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS AppRolePermissions (
            Id INTEGER PRIMARY KEY AUTOINCREMENT,
            RoleName TEXT NOT NULL,
            TableName TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS Trace_CleaningRackBind (
            Id INTEGER PRIMARY KEY AUTOINCREMENT,
            RackProcess TEXT NOT NULL,
            CleaningRackId TEXT NOT NULL,
            RackCode TEXT NOT NULL,
            Status TEXT NOT NULL,
            BindPosition TEXT NOT NULL,
            GlassCode TEXT NOT NULL,
            PhysicalAddress TEXT NOT NULL,
            BindTime TEXT NOT NULL
          );
        `);

        const insertQuery = db.prepare(`
          INSERT OR REPLACE INTO AppQueryDefinitions
          (QueryId, Label, TableName, SchemaName, ConditionsJson, ResultColumnsJson, OrderByColumn, Enabled, SortOrder)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0)
        `);
        insertQuery.run([
          schema.id,
          schema.label,
          schema.tableName,
          schema.schema || 'main',
          JSON.stringify(schema.conditions || []),
          JSON.stringify(schema.resultColumns || []),
          schema.orderByColumn || 'BindTime'
        ]);
        insertQuery.free();

        const permStmt = db.prepare(`INSERT INTO AppQueryPermissions (QueryId, RoleName) VALUES (?, ?)`);
        for (const role of schema.permissions || ['admin', 'query']) {
          permStmt.run([schema.id, role]);
        }
        permStmt.free();

        const userStmt = db.prepare(`INSERT OR REPLACE INTO AppUsers (UserName, PasswordHash, DisplayName, RoleName) VALUES (?, ?, ?, ?)`);
        userStmt.run(['admin', 'admin123', '管理员', 'admin']);
        userStmt.run(['query', 'query123', '查询员', 'query']);
        userStmt.free();

        const roleStmt = db.prepare(`INSERT INTO AppRolePermissions (RoleName, TableName) VALUES (?, ?)`);
        roleStmt.run(['admin', 'Trace_CleaningRackBind']);
        roleStmt.run(['query', 'Trace_CleaningRackBind']);
        roleStmt.free();

        const rowStmt = db.prepare(`
          INSERT INTO Trace_CleaningRackBind
          (RackProcess, CleaningRackId, RackCode, Status, BindPosition, GlassCode, PhysicalAddress, BindTime)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        rowStmt.run(['A', 'CR-001', 'RACK-1001', '已绑定', 'P1', 'G-1001', '10.1.1.21', '2026-07-03T10:33:03']);
        rowStmt.run(['A', 'CR-002', 'RACK-1002', '未绑定', 'P2', 'G-1002', '10.1.1.22', '2026-07-03T11:03:03']);
        rowStmt.run(['B', 'CR-003', 'RACK-1003', '已绑定', 'P3', 'G-1003', '10.1.1.23', '2026-07-03T12:15:03']);
        rowStmt.free();
        saveLocalDb(db, dbPath);
      }

      return { db, dbPath };
    })();
  }

  return localDbReadyPromise;
}

function saveLocalDb(db, dbPath) {
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
}

async function openPool() {
  const dbConfig = getDbConfig();
  if (!dbConfig) return null;
  return sql.connect(dbConfig);
}

async function tableExists(pool, tableName) {
  const [schemaName, simpleTableName] = tableName.includes('.')
    ? tableName.split('.', 2)
    : ['dbo', tableName];
  const request = pool.request();
  request.input('schemaName', sql.NVarChar, schemaName);
  request.input('tableName', sql.NVarChar, simpleTableName);
  const result = await request.query(`
    SELECT TOP 1 1 AS found
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = @schemaName
      AND TABLE_NAME = @tableName
  `);
  return result.recordset.length > 0;
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

async function loadMetadataFromDatabase() {
  const dbConfig = getDbConfig();
  if (!dbConfig) return null;

  const pool = await sql.connect(dbConfig);
  const { definitionsTable, permissionsTable } = getMetadataTables();
  const definitionsExists = await tableExists(pool, definitionsTable);
  const permissionsExists = await tableExists(pool, permissionsTable);

  if (!definitionsExists) {
    await pool.close();
    return null;
  }

  const defsRequest = pool.request();
  const defsResult = await defsRequest.query(`
    SELECT QueryId, Label, TableName, SchemaName, ConditionsJson, ResultColumnsJson, OrderByColumn, Enabled, SortOrder
    FROM ${definitionsTable}
    WHERE ISNULL(Enabled, 1) = 1
    ORDER BY SortOrder, Label
  `);

  const permMap = new Map();
  if (permissionsExists) {
    const permRequest = pool.request();
    const permResult = await permRequest.query(`
      SELECT QueryId, RoleName
      FROM ${permissionsTable}
    `);
    for (const row of permResult.recordset) {
      if (!permMap.has(row.QueryId)) permMap.set(row.QueryId, []);
      permMap.get(row.QueryId).push(row.RoleName);
    }
  }

  await pool.close();

  const queries = defsResult.recordset.map((row) => ({
    id: row.QueryId,
    label: row.Label,
    tableName: row.TableName,
    schema: row.SchemaName || 'dbo',
    permissions: permMap.get(row.QueryId) || [],
    conditions: parseJson(row.ConditionsJson, []),
    resultColumns: parseJson(row.ResultColumnsJson, []),
    orderByColumn: row.OrderByColumn || null
  }));

  return {
    authMode: 'sqlserver',
    queries,
    queryTables: queries.map((item) => ({
      key: item.tableName,
      label: item.label,
      tableName: item.tableName,
      searchableColumns: (item.conditions || []).map((condition) => condition.column).filter(Boolean)
    }))
  };
}

async function loadMetadataFromLocalDatabase() {
  const { db } = await getLocalDb();
  const queryDefs = [];
  const defResult = db.exec(`
    SELECT QueryId, Label, TableName, SchemaName, ConditionsJson, ResultColumnsJson, OrderByColumn, Enabled, SortOrder
    FROM AppQueryDefinitions
    WHERE IFNULL(Enabled, 1) = 1
    ORDER BY SortOrder, Label
  `);
  const defRows = defResult[0]?.values || [];
  const columns = defResult[0]?.columns || [];
  const colIndex = Object.fromEntries(columns.map((name, idx) => [name, idx]));

  const permResult = db.exec(`SELECT QueryId, RoleName FROM AppQueryPermissions`);
  const permRows = permResult[0]?.values || [];
  const permMap = new Map();
  for (const row of permRows) {
    const qid = row[0];
    const role = row[1];
    if (!permMap.has(qid)) permMap.set(qid, []);
    permMap.get(qid).push(role);
  }

  for (const row of defRows) {
    queryDefs.push({
      id: row[colIndex.QueryId],
      label: row[colIndex.Label],
      tableName: row[colIndex.TableName],
      schema: row[colIndex.SchemaName] || 'main',
      permissions: permMap.get(row[colIndex.QueryId]) || [],
      conditions: parseJson(row[colIndex.ConditionsJson], []),
      resultColumns: parseJson(row[colIndex.ResultColumnsJson], []),
      orderByColumn: row[colIndex.OrderByColumn] || null
    });
  }

  return {
    authMode: 'sqlite',
    queries: queryDefs,
    queryTables: queryDefs.map((item) => ({
      key: item.tableName,
      label: item.label,
      tableName: item.tableName,
      searchableColumns: (item.conditions || []).map((condition) => condition.column).filter(Boolean)
    }))
  };
}

async function getMetadata() {
  if (metadataCache) return metadataCache;
  if (!metadataLoadPromise) {
    metadataLoadPromise = (async () => {
      const fromDb = isLocalDbMode() ? await loadMetadataFromLocalDatabase() : await loadMetadataFromDatabase();
      metadataCache = fromDb || {
        authMode: appConfig.authMode || (appConfig.auth?.userTable ? 'sqlserver' : 'demo'),
        queryTables: getQueryTables(),
        queries: getQueries()
      };
      return metadataCache;
    })();
  }
  return metadataLoadPromise;
}

async function fetchUserFromDb(username) {
  const auth = appConfig.auth || {};
  if (!auth.userTable) return null;

  const pool = await openPool();
  if (!pool) return null;

  const request = pool.request();
  request.input('username', sql.NVarChar, username);

  const result = await request.query(`
    SELECT TOP (1)
      ${auth.usernameColumn || 'username'} AS username,
      ${auth.passwordColumn || 'password_hash'} AS password_hash,
      ${auth.displayNameColumn || 'display_name'} AS display_name,
      ${auth.roleColumn || 'role_name'} AS role_name
    FROM ${auth.userTable}
    WHERE ${auth.usernameColumn || 'username'} = @username
  `);

  await pool.close();
  return result.recordset[0] || null;
}

async function fetchUserFromLocalDb(username) {
  const { db } = await getLocalDb();
  const stmt = db.prepare(`SELECT UserName, PasswordHash, DisplayName, RoleName FROM AppUsers WHERE UserName = ? LIMIT 1`);
  stmt.bind([username]);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}

async function fetchPermissionsFromDb(roleName) {
  const permissions = appConfig.permissions || {};
  if (!permissions.roleTable || !roleName) return null;

  const pool = await openPool();
  if (!pool) return null;

  const request = pool.request();
  request.input('roleName', sql.NVarChar, roleName);

  const result = await request.query(`
    SELECT DISTINCT ${permissions.tableColumn || 'table_name'} AS table_name
    FROM ${permissions.roleTable}
    WHERE ${permissions.roleColumn || 'role_name'} = @roleName
  `);

  await pool.close();
  return result.recordset.map((row) => row.table_name).filter(Boolean);
}

async function fetchPermissionsFromLocalDb(roleName) {
  const { db } = await getLocalDb();
  const stmt = db.prepare(`SELECT DISTINCT TableName FROM AppRolePermissions WHERE RoleName = ?`);
  stmt.bind([roleName]);
  const permissions = [];
  while (stmt.step()) {
    const row = stmt.getAsObject();
    if (row.TableName) permissions.push(row.TableName);
  }
  stmt.free();
  return permissions;
}

async function runQuery(tableName, searchText) {
  if (isLocalDbMode()) {
    const { db } = await getLocalDb();
    const queryDef = (await getMetadata()).queries.find((item) => item.tableName === tableName || item.id === tableName) || null;
    const conditions = [];
    const values = [];
    if (searchText) {
      const searchColumns = queryDef?.conditions?.map((item) => item.column).filter(Boolean) || [];
      if (searchColumns.length) {
        const likeParts = searchColumns.map((column) => `${column} LIKE ?`);
        conditions.push(`(${likeParts.join(' OR ')})`);
        for (let i = 0; i < searchColumns.length; i += 1) values.push(`%${searchText}%`);
      }
    }
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
    const orderBy = queryDef?.orderByColumn ? ` ORDER BY ${queryDef.orderByColumn} DESC` : '';
    const result = db.exec(`SELECT * FROM ${tableName}${where}${orderBy}`);
    const first = result[0];
    if (!first) return [];
    return first.values.map((row) => Object.fromEntries(first.columns.map((col, idx) => [col, row[idx]])));
  }

  const dbConfig = getDbConfig();
  if (!dbConfig) {
    const rows = demoData[tableName] || [];
    return rows.filter((row) => {
      if (!searchText) return true;
      const haystack = JSON.stringify(row).toLowerCase();
      return haystack.includes(searchText.toLowerCase());
    });
  }

  const tables = (await getMetadata()).queryTables || getQueryTables();
  const matched = tables.find((item) => item.key === tableName || item.tableName === tableName);
  const realTableName = matched ? matched.tableName : tableName;

  const pool = await sql.connect(dbConfig);
  const request = pool.request();

  let sqlText = `SELECT TOP (200) * FROM dbo.[${realTableName}]`;
  if (searchText) {
    const searchColumns = matched?.searchableColumns || [];
    if (searchColumns.length) {
      const conditions = searchColumns.map((column, index) => {
        request.input(`search_${index}`, sql.NVarChar, `%${searchText}%`);
        return `CAST([${column}] AS NVARCHAR(MAX)) LIKE @search_${index}`;
      });
      sqlText += ` WHERE (${conditions.join(' OR ')})`;
    } else {
      sqlText += ` WHERE CAST((SELECT TOP 1 * FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) AS NVARCHAR(MAX)) LIKE @search`;
      request.input('search', sql.NVarChar, `%${searchText}%`);
    }
  }

  sqlText += ' ORDER BY 1 DESC';
  const result = await request.query(sqlText);
  await pool.close();
  return result.recordset;
}

function buildWhereClause(definition, values, request) {
  const conditions = [];
  for (const field of definition.conditions || []) {
    const value = values?.[field.name];
    if (value === undefined || value === null || value === '') continue;

    const paramName = field.name;
    if (field.type === 'datetime') {
      request.input(paramName, sql.DateTime2, new Date(value));
      const op = field.operator || '=';
      conditions.push(`[${field.column}] ${op} @${paramName}`);
      continue;
    }

    request.input(paramName, sql.NVarChar, String(value));
    const op = field.operator || '=';
    if (op === 'like') {
      conditions.push(`CAST([${field.column}] AS NVARCHAR(MAX)) LIKE @${paramName}`);
    } else {
      conditions.push(`[${field.column}] ${op} @${paramName}`);
    }
  }
  return conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
}

function buildOrderByClause(queryDef) {
  if (!queryDef?.orderByColumn) return ' ORDER BY 1 DESC';
  return ` ORDER BY [${queryDef.orderByColumn}] DESC`;
}

ipcMain.handle('app:login', async (_, credentials) => {
  const { username, password } = credentials || {};
  const demoUser = appConfig.users?.[username];

  if (demoUser && demoUser.password === password) {
    currentSession = {
      username,
      displayName: demoUser.displayName,
      role: demoUser.role,
      permissions: appConfig.rolePermissions?.[demoUser.role] || []
    };
    return { ok: true, session: currentSession };
  }

  if (isLocalDbMode()) {
    try {
      const dbUser = await fetchUserFromLocalDb(username);
      if (dbUser && String(dbUser.PasswordHash) === String(password)) {
        const dbPermissions = (await fetchPermissionsFromLocalDb(dbUser.RoleName)) || [];
        currentSession = {
          username,
          displayName: dbUser.DisplayName || username,
          role: dbUser.RoleName || 'user',
          permissions: dbPermissions
        };
        return { ok: true, session: currentSession };
      }
    } catch (error) {
      return { ok: false, message: `本地数据库登录失败：${error.message}` };
    }
  }

  if (getDbConfig() && appConfig.auth?.userTable) {
    try {
      const dbUser = await fetchUserFromDb(username);
      if (dbUser && String(dbUser.password_hash) === String(password)) {
        const dbPermissions = (await fetchPermissionsFromDb(dbUser.role_name)) || [];
        currentSession = {
          username,
          displayName: dbUser.display_name || username,
          role: dbUser.role_name || 'user',
          permissions: dbPermissions
        };
        return { ok: true, session: currentSession };
      }
    } catch (error) {
      return { ok: false, message: `数据库登录失败：${error.message}` };
    }
  }

  return { ok: false, message: '用户名或密码错误' };
});

ipcMain.handle('app:logout', async () => {
  currentSession = null;
  return { ok: true };
});

ipcMain.handle('app:get-session', async () => {
  return { session: currentSession };
});

ipcMain.handle('app:get-permissions', async () => {
  if (!currentSession) return { ok: false, message: '未登录' };
  return { ok: true, permissions: currentSession.permissions };
});

ipcMain.handle('app:get-metadata', async () => {
  return await getMetadata();
});

ipcMain.handle('app:query', async (_, payload) => {
  if (!currentSession) {
    return { ok: false, message: '请先登录' };
  }

  const { tableName, searchText, queryId, filters } = payload || {};
  try {
    const metadata = await getMetadata();
    const allQueries = metadata.queries || [];
    const queryDef = allQueries.find((item) => item.id === queryId) || null;
    const effectiveTable = queryDef?.tableName || tableName;

    if (!effectiveTable) {
      return { ok: false, message: '请选择表' };
    }

    const allowed = currentSession.permissions.includes(effectiveTable)
      || currentSession.permissions.includes('*')
      || (queryDef?.permissions || []).some((perm) => currentSession.permissions.includes(perm) || perm === currentSession.role);
    if (!allowed) {
      return { ok: false, message: '当前账号没有该查询权限' };
    }

    if (queryDef && getDbConfig()) {
      const dbConfig = getDbConfig();
      const pool = await sql.connect(dbConfig);
      const request = pool.request();
      const whereClause = buildWhereClause(queryDef, filters || {}, request);
      const fullTableName = `[${queryDef.schema || 'dbo'}].[${queryDef.tableName}]`;
      const sqlText = `SELECT TOP (200) * FROM ${fullTableName}${whereClause}${buildOrderByClause(queryDef)}`;
      const result = await request.query(sqlText);
      await pool.close();
      return { ok: true, rows: result.recordset, source: 'sqlserver' };
    }

    if (isLocalDbMode()) {
      const { db } = await getLocalDb();
      const result = db.exec(`SELECT * FROM ${effectiveTable}`);
      const first = result[0];
      const rows = first
        ? first.values.map((row) => Object.fromEntries(first.columns.map((col, idx) => [col, row[idx]])))
        : [];

      const filtered = rows.filter((row) => {
        if (!queryDef) return true;
        return (queryDef.conditions || []).every((field) => {
          const value = filters?.[field.name];
          if (value === undefined || value === null || value === '') return true;

          const cell = row[field.column];
          if (field.type === 'datetime') {
            const lhs = new Date(cell).getTime();
            const rhs = new Date(value).getTime();
            if (field.operator === '>=') return lhs >= rhs;
            if (field.operator === '<=') return lhs <= rhs;
            return lhs === rhs;
          }

          if ((field.operator || '=').toLowerCase() === 'like') {
            return String(cell || '').toLowerCase().includes(String(value).toLowerCase());
          }

          return String(cell ?? '') === String(value);
        });
      });

      return { ok: true, rows: filtered, source: 'sqlite' };
    }

    const rows = await runQuery(effectiveTable, searchText || '');
    return { ok: true, rows, source: getDbConfig() ? 'sqlserver' : 'demo' };
  } catch (error) {
    return { ok: false, message: `查询失败：${error.message}` };
  }
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
