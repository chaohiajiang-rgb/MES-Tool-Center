const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

function loadEnvFile() {
  const exeDir = path.dirname(process.execPath);
  const candidatePaths = [
    path.join(exeDir, '.env'),
    path.join(process.cwd(), '.env'),
    path.join(__dirname, '.env')
  ];

  for (const envPath of candidatePaths) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath });
      return envPath;
    }
  }

  dotenv.config();
  return null;
}

loadEnvFile();

const { createApp } = require('./src/app');
const { ensureSchema } = require('./src/db');

const port = Number(process.env.PORT || 3000);
const app = createApp();

(async () => {
  await ensureSchema();
  app.listen(port, '0.0.0.0', () => {
    console.log(`API server is running on http://0.0.0.0:${port}`);
  });
})().catch((error) => {
  console.error('Failed to start API server:', error);
  process.exit(1);
});
