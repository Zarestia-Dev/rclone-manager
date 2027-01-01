import { defineConfig, devices } from '@playwright/test';

const port = process.env['E2E_PORT'] ?? '18080';
const baseURL = process.env['E2E_BASE_URL'] ?? `http://127.0.0.1:${port}`;

// Accessibility tests against the real rclone-manager-server with the UI embedded.
// `npm run test:e2e` starts the server (see start-server.cjs) unless E2E_BASE_URL is set,
// e.g. to run against `npm run dev:server` on http://127.0.0.1:1420.
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  // It doesn't need the app: see serve-template.config.ts.
  testIgnore: '**/serve-template.e2e.ts',
  // The tests share one server and its settings, so they run one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  outputDir: '../test-results/e2e',
  expect: {
    toMatchAriaSnapshot: {
      pathTemplate: '{testDir}/__snapshots__/{testFileName}/{arg}{ext}',
    },
  },
  use: {
    baseURL,
    locale: 'en-US',
    colorScheme: 'light',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: process.env['E2E_BASE_URL']
    ? undefined
    : {
        command: 'node start-server.cjs',
        url: baseURL,
        env: { E2E_PORT: port },
        reuseExistingServer: !process.env['CI'],
        timeout: 60_000,
        stdout: 'ignore',
        stderr: 'pipe',
      },
});
