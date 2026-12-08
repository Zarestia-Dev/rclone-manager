import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/** Calls a backend command the same way the UI does in server mode. */
export async function invoke(
  request: APIRequestContext,
  command: string,
  args: Record<string, unknown> = {}
): Promise<unknown> {
  const response = await request.post(`/api/invoke?command=${encodeURIComponent(command)}`, {
    data: { command, args },
  });
  expect(response.ok(), `${command} returned HTTP ${response.status()}`).toBe(true);
  const body = await response.json();
  expect(body.success, `${command} failed: ${body.error}`).toBe(true);
  return body.data;
}

export function setOnboardingDone(request: APIRequestContext, done: boolean): Promise<unknown> {
  return invoke(request, 'save_setting', {
    category: 'core',
    key: 'completed_onboarding',
    value: done,
  });
}

/** Opens the app and waits for the main view. */
export async function openMainView(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'RClone Manager', level: 1 })).toBeAttached();
  await expect(page.getByRole('button', { name: /^RClone Manager Local Connected/ })).toBeVisible();
}

/** The element that has focus, as role and accessible name, for readable assertions. */
export async function focused(page: Page): Promise<string> {
  const element = page.locator('*:focus');
  if ((await element.count()) === 0) return '(nothing: focus is on the page itself)';
  const snapshot = await element.ariaSnapshot();
  // First line only: the element itself, not its children.
  return snapshot.split('\n')[0].replace(/^- /, '').replace(/:$/, '');
}

export { expect, test };
