import { defineConfig, devices } from '@playwright/test'

const port = 4173

export default defineConfig({
  testDir: 'newtonfractal/e2e',
  fullyParallel: true,
  timeout: 20000,
  use: { baseURL: `http://127.0.0.1:${port}`, actionTimeout: 5000 },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'iphone-webkit', use: { ...devices['iPhone 15'] } }
  ],
  webServer: {
    command: `npx esbuild --servedir=. --serve=127.0.0.1:${port}`,
    port,
    reuseExistingServer: false
  }
})
