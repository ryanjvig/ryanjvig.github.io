import { defineConfig, devices } from '@playwright/test'

const port = 4173

export default defineConfig({
  testDir: 'newtonfractal/e2e',
  fullyParallel: true,
  // CI machines have two slow cores, and these tests render a lot
  timeout: process.env.CI ? 90000 : 20000,
  expect: { timeout: process.env.CI ? 15000 : 5000 },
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
