const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'release', 'mes-api-exe');
const exePath = path.join(outDir, 'mes-api.exe');

// nssm.exe 缓存路径（构建时下载，打包进部署包）
const nssmCacheDir = path.join(root, 'release', '.cache');
const nssmCachePath = path.join(nssmCacheDir, 'nssm.exe');

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
    return;
  }
  copyFile(src, dest);
}

// 确保 nssm.exe 存在（缓存到 release/.cache/）
function ensureNssm() {
  if (fs.existsSync(nssmCachePath)) {
    return;
  }
  console.log('>>> 下载 nssm.exe ...\n');
  fs.mkdirSync(nssmCacheDir, { recursive: true });
  const { execSync } = require('child_process');
  const zipPath = path.join(nssmCacheDir, 'nssm-2.24.zip');
  execSync(`curl -L -o "${zipPath}" "https://nssm.cc/release/nssm-2.24.zip"`, { stdio: 'inherit' });
  execSync(`unzip -o "${zipPath}" -d "${nssmCacheDir}"`, { stdio: 'inherit' });
  fs.copyFileSync(
    path.join(nssmCacheDir, 'nssm-2.24', 'win64', 'nssm.exe'),
    nssmCachePath
  );
}

ensureNssm();

// 清空输出目录
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

console.log('>>> 开始打包 mes-api.exe (node18-win-x64) ...\n');

// 使用 pkg 编译为 Windows exe
execFileSync(
  path.join(root, 'node_modules', '.bin', 'pkg'),
  ['server.js', '--targets', 'node18-win-x64', '--output', exePath],
  {
    cwd: root,
    stdio: 'inherit'
  }
);

console.log('\n>>> pkg 编译完成，开始组装部署包 ...\n');

// 拷贝 SQL 脚本
copyRecursive(path.join(root, 'sql'), path.join(outDir, 'sql'));

// 拷贝 .env.example
copyFile(path.join(root, '.env.example'), path.join(outDir, '.env.example'));

// 生成 .env 模板
const envContent = `PORT=3000
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=your_password
MYSQL_DATABASE=mes_api
`;
fs.writeFileSync(path.join(outDir, '.env'), envContent, 'utf8');

// 拷贝 nssm.exe 到 tools 目录
const toolsDir = path.join(outDir, 'tools');
fs.mkdirSync(toolsDir, { recursive: true });
fs.copyFileSync(nssmCachePath, path.join(toolsDir, 'nssm.exe'));

// 生成启动脚本（前台运行）
const batContent = `@echo off
title MES API Server
cd /d "%~dp0"
echo ========================================
echo   MES API Server
echo ========================================
echo.
echo   Starting service...
echo   Press Ctrl+C to stop.
echo.
mes-api.exe
pause
`;
fs.writeFileSync(path.join(outDir, '启动服务.bat'), batContent, 'utf8');

// 生成停止脚本
const stopBatContent = `@echo off
echo Stopping MES API...
taskkill /f /im mes-api.exe 2>nul
if %errorlevel%==0 (
  echo Service stopped.
) else (
  echo No running service found.
)
pause
`;
fs.writeFileSync(path.join(outDir, '停止服务.bat'), stopBatContent, 'utf8');

// 生成「安装为服务」脚本（开机自启）
const installServiceContent = `@echo off
title Install MES API Service
cd /d "%~dp0"

echo ========================================
echo   MES API Windows Service Installer
echo ========================================
echo.

:: Create logs dir first
if not exist logs mkdir logs

:: Check admin
net session >nul 2>&1
if %errorLevel% neq 0 (
  echo [ERROR] Need Administrator!
  echo.
  echo Please RIGHT-CLICK this file,
  echo select "Run as administrator"
  echo.
  pause
  exit /b 1
)

echo [1/5] Stopping old service if exists...
tools\\nssm.exe stop MES-API 2>nul
tools\\nssm.exe remove MES-API confirm 2>nul
echo Done.
echo.

echo [2/5] Installing service...
tools\\nssm.exe install MES-API "%~dp0mes-api.exe"
if %errorLevel% neq 0 (
  echo [ERROR] Install failed!
  pause
  exit /b 1
)
echo Done.
echo.

echo [3/5] Configuring service...
tools\\nssm.exe set MES-API AppDirectory "%~dp0"
tools\\nssm.exe set MES-API AppEnvironmentExtra "PORT=3000"
tools\\nssm.exe set MES-API DisplayName "MES API Server"
tools\\nssm.exe set MES-API Description "MES Traceability API Service"
tools\\nssm.exe set MES-API Start SERVICE_AUTO_START
tools\\nssm.exe set MES-API AppStdout "%~dp0logs\\service-out.log"
tools\\nssm.exe set MES-API AppStderr "%~dp0logs\\service-err.log"
tools\\nssm.exe set MES-API AppRotateFiles 1
tools\\nssm.exe set MES-API AppRotateBytes 10485760
echo Done.
echo.

echo [4/5] Starting service...
tools\\nssm.exe start MES-API
if %errorLevel% neq 0 (
  echo [WARNING] Service install OK but start failed.
  echo Check logs\\service-err.log
  echo.
  pause
  exit /b 1
)
echo Done.
echo.

echo [5/5] All done!
echo.
echo ========================================
echo   Install SUCCESS!
echo ========================================
echo.
echo   Service Name : MES-API
echo   Startup Type : Auto (boot)
echo   Log Dir      : %~dp0logs\\
echo.
echo   Manage:
echo     services.msc       - Service Manager
echo     net stop MES-API   - Stop
echo     net start MES-API  - Start
echo.
pause
`;
fs.writeFileSync(path.join(outDir, '安装为服务.bat'), installServiceContent, 'utf8');

// 生成「卸载服务」脚本
const uninstallServiceContent = `@echo off
title Uninstall MES API Service
cd /d "%~dp0"

echo ========================================
echo   MES API Windows Service Uninstaller
echo ========================================
echo.

:: Check admin
net session >nul 2>&1
if %errorLevel% neq 0 (
  echo [ERROR] Need Administrator!
  echo.
  echo Please RIGHT-CLICK this file,
  echo select "Run as administrator"
  echo.
  pause
  exit /b 1
)

echo [1/2] Stopping service...
tools\\nssm.exe stop MES-API 2>nul
if %errorLevel%==0 (
  echo Service stopped.
) else (
  echo Service not running or not found.
)
echo.

echo [2/2] Removing service...
tools\\nssm.exe remove MES-API confirm
echo.
echo ========================================
echo   Uninstall SUCCESS!
echo ========================================
echo.
pause
`;
fs.writeFileSync(path.join(outDir, '卸载服务.bat'), uninstallServiceContent, 'utf8');

// 生成 README
const readmeContent = `# MES API Server 部署说明

## 文件说明

| 文件 | 说明 |
|------|------|
| mes-api.exe | API 服务主程序 |
| .env | 环境变量配置（需修改 MySQL 连接信息） |
| .env.example | 环境变量示例 |
| 启动服务.bat | 前台启动（调试用） |
| 停止服务.bat | 停止前台运行的服务 |
| 安装为服务.bat | 一键安装为 Windows 服务（开机自启） |
| 卸载服务.bat | 卸载 Windows 服务 |
| tools/nssm.exe | 服务管理工具（已内置，无需下载） |
| sql/ | MySQL 建表脚本 |

## 快速部署

1. 将本目录整个拷贝到 Windows 服务器
2. 编辑 .env 文件，填入 MySQL 连接信息
3. 右键「安装为服务.bat」→ 以管理员身份运行
4. 安装后服务自动启动，开机自动运行

## 两种运行方式

### 方式一：安装为系统服务（推荐，开机自启）

1. 右键「安装为服务.bat」→ 以管理员身份运行
2. 看到"安装完成"即成功
3. 服务名: MES-API，自动启动类型
4. 日志文件: logs/service-out.log 和 logs/service-err.log

管理命令：
- 打开服务管理器: services.msc
- 停止: net stop MES-API
- 启动: net start MES-API
- 重启: net stop MES-API && net start MES-API

卸载: 右键「卸载服务.bat」→ 以管理员身份运行

### 方式二：前台运行（调试用）

双击「启动服务.bat」，看到 "API server is running" 即启动成功。

## .env 配置说明

| 变量 | 说明 | 默认值 |
|------|------|--------|
| PORT | 服务端口 | 3000 |
| MYSQL_HOST | MySQL 地址 | 127.0.0.1 |
| MYSQL_PORT | MySQL 端口 | 3306 |
| MYSQL_USER | MySQL 用户名 | root |
| MYSQL_PASSWORD | MySQL 密码 | (需填写) |
| MYSQL_DATABASE | 数据库名 | mes_api |

## 接口列表

- GET  /health                  健康检查
- GET  /api/tray/auto-id        自动获取当天 TrayID（SA 开头）
- POST /api/tray/ink            TrayID 绑定 InkID
- POST /api/tray/pecode         TrayID 绑定 PEcode
- GET  /api/tray/:trayId/inks   按 TrayID 查询 InkID
- GET  /api/ink/:inkId/tray     按 InkID 查询 TrayID
- GET  /api/data                分页查询全部数据

## 防火墙放行

如需其他电脑访问，需在 Windows 防火墙放行对应端口（默认 3000）：

    netsh advfirewall firewall add rule name="MES API" dir=in action=allow protocol=TCP localport=3000

## 注意事项

- 首次启动会自动创建数据库表（mes_trace_records、mes_tray_ids）
- MySQL 需提前安装并创建数据库 mes_api
- 如端口被占用，修改 .env 中的 PORT
- 修改 .env 后需重启服务: net stop MES-API && net start MES-API
`;
fs.writeFileSync(path.join(outDir, 'README.md'), readmeContent, 'utf8');

console.log(`\n>>> 部署包已生成: ${outDir}\n`);

// 列出输出文件
const files = [];
function listFiles(dir) {
  for (const entry of fs.readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      listFiles(fullPath);
    } else {
      const rel = path.relative(outDir, fullPath);
      files.push({ name: rel, size: stat.size });
    }
  }
}
listFiles(outDir);

console.log('文件列表:');
files.forEach((f) => {
  const sizeStr = f.size > 1024 * 1024
    ? `${(f.size / 1024 / 1024).toFixed(1)} MB`
    : f.size > 1024
      ? `${(f.size / 1024).toFixed(1)} KB`
      : `${f.size} B`;
  console.log(`  ${f.name.padEnd(35)} ${sizeStr}`);
});
console.log('');
