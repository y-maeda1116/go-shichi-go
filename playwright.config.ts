import { defineConfig, devices } from '@playwright/test'
import { LOCAL_DATABASE_URL, LOCAL_NEON_FETCH_ENDPOINT, ME_EMAIL } from './e2e/db.ts'

const PORT = 8790

// アプリに渡す値。すべてローカル専用で、本番の DB や Cloudflare Access の値は使わない。
// TEAM_DOMAIN / POLICY_AUD は空のまま（ローカル開発用の認証の迂回が効く条件）
const bindings = {
  ENVIRONMENT: 'development',
  DEV_AUTH_EMAIL: ME_EMAIL,
  DATABASE_URL: LOCAL_DATABASE_URL,
  LOCAL_NEON_FETCH_ENDPOINT,
}

export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // テストどうしで同じ DB を使うので、1 つずつ順に走らせる
  workers: 1,
  fullyParallel: false,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          // 外のサイト（Google Fonts）にはつながない。page.route で止めると
          // ブラウザの HTTP キャッシュが無効になり、キャッシュの不具合を見逃すので、名前解決で止める
          args: ['--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND'],
        },
      },
    },
  ],
  webServer: {
    command: [
      'npx wrangler pages dev dist',
      `--port ${PORT}`,
      ...Object.entries(bindings).map(([k, v]) => `--binding ${k}=${v}`),
    ].join(' '),
    // 起動の確認は DB を使わない静的ファイルで（テーブルはテストの中で作るため）
    url: `http://localhost:${PORT}/styles/vertical.css`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { WRANGLER_SEND_METRICS: 'false' },
  },
})
