import { expect, openMainView, test } from './fixtures';

// One accessibility snapshot per screen: roles, names and states, stored as YAML next to
// this file. A renamed or removed control fails the test with a diff. If the change was
// intended, `npm run test:e2e -- --update-snapshots` accepts it.

test.beforeEach(async ({ page }) => {
  await openMainView(page);
});

test('main view', async ({ page }) => {
  await expect(page.getByRole('banner')).toMatchAriaSnapshot({ name: 'main-view-banner.aria.yml' });
  await expect(page.getByRole('main')).toMatchAriaSnapshot({ name: 'main-view.aria.yml' });
  await expect(page.getByRole('navigation')).toMatchAriaSnapshot({
    name: 'main-view-tabs.aria.yml',
  });
});

test('Preferences', async ({ page }) => {
  await page.keyboard.press('Control+Comma');
  const dialog = page.getByRole('dialog', { name: 'Preferences' });
  await expect(dialog).toMatchAriaSnapshot({ name: 'preferences.aria.yml' });
});

test('Keyboard Shortcuts', async ({ page }) => {
  await page.keyboard.press('Control+?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
  await expect(dialog).toMatchAriaSnapshot({ name: 'keyboard-shortcuts.aria.yml' });
});

test('Quick Add Remote', async ({ page }) => {
  await page.getByRole('button', { name: 'Add remote menu' }).click();
  await page.getByRole('menuitem', { name: 'Quick Remote' }).click();
  const dialog = page.getByRole('dialog', { name: 'Quick Add Remote' });
  await expect(dialog).toMatchAriaSnapshot({ name: 'quick-add-remote.aria.yml' });
});

test('file browser', async ({ page }) => {
  await page.getByRole('button', { name: 'Application menu' }).click();
  await page.getByRole('menuitem', { name: 'File Browser' }).click();
  const files = page.getByRole('main').filter({
    has: page.getByRole('heading', { name: 'File Browser', level: 1 }),
  });
  await expect(files.getByRole('option', { name: 'notes.txt' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Files' })).toMatchAriaSnapshot({
    name: 'file-browser-sidebar.aria.yml',
  });
  await expect(files).toMatchAriaSnapshot({ name: 'file-browser.aria.yml' });
});
