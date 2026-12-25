import { defineConfig, devices } from '@playwright/test';

// Browser tests run against the real web export in dist/, served by the same
// local server players use (`bun run play`). Build first: `bun run build:web`.
const port = Number(process.env.PORT ?? 4173);
const ci = !!process.env.CI;
// How many times slower the browser runs (see README.md, "Tests"). The limits here grow with it, so that a test
// fails for what it does not wait for and not for the time it takes. Limits that a test sets itself do not.
const slowdown = Number(process.env.CPU_SLOWDOWN ?? 1);
if (!(slowdown >= 1)) throw new Error('CPU_SLOWDOWN must be a number from 1 up');

export default defineConfig({
  testDir: './e2e',
  // Not *.test.ts or *.spec.ts, so `bun test` never picks these files up.
  testMatch: '**/*.e2e.ts',
  timeout: 30_000 * slowdown,
  expect: { timeout: 10_000 * slowdown },
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  workers: ci ? 2 : undefined,
  reporter: ci ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'allow',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'node tools/play.mjs',
    url: `http://localhost:${port}`,
    reuseExistingServer: !ci,
    timeout: 30_000,
    env: { PORT: String(port) },
  },
});
