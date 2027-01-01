import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// The serve template on its own. Its tests start rclone themselves, so the app and its server are
// neither built nor started.
export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: '**/serve-template.e2e.ts',
  webServer: undefined,
});
