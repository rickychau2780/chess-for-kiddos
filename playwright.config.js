const fs = require('fs');
const os = require('os');
const path = require('path');
const { defineConfig } = require('@playwright/test');

const cachedShell = path.join(
  os.homedir(),
  '.cache',
  'ms-playwright',
  'chromium_headless_shell-1217',
  'chrome-headless-shell-linux64',
  'chrome-headless-shell'
);

function loadDotEnv() {
  const envPath = path.join(__dirname, '.env');
  const fileEnv = {};
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (match) fileEnv[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  }
  return fileEnv;
}

const fileEnv = loadDotEnv();
const testUsername = process.env.TEST_USERNAME || fileEnv.TEST_USERNAME;
const testPassword = process.env.TEST_PASSWORD || fileEnv.TEST_PASSWORD;

module.exports = defineConfig({
  testDir: './tests',
  timeout: 30000,
  use: {
    baseURL: 'http://localhost:8100',
    headless: true,
    viewport: { width: 1024, height: 768 },
    launchOptions: fs.existsSync(cachedShell) ? { executablePath: cachedShell } : {},
  },
  webServer: {
    command: 'node backend/local-server.js',
    url: 'http://localhost:8100',
    reuseExistingServer: false,
    env: {
      ...process.env,
      PORT: '8100',
      ...(testUsername && testPassword
        ? { APP_USERNAME: testUsername, APP_PASSWORD: testPassword }
        : {}),
    },
  },
});
