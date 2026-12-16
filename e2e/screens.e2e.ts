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

test('Add New Remote', async ({ page }) => {
  await page.getByRole('button', { name: 'Add remote menu' }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveCount(2);
  await menu.getByRole('menuitem', { name: 'Add New Remote' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add New Remote' });
  const search = dialog.getByRole('searchbox', { name: 'Search by service or protocol' });
  await expect(search).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Create' })).toHaveCount(0);
  await expect(dialog).toMatchAriaSnapshot({ name: 'add-new-remote.aria.yml' });

  await dialog.getByRole('button', { name: /^Other connections/ }).click();
  await expect(dialog.getByRole('button', { name: /^Amazon S3/ })).toBeAttached();
  await expect(dialog.getByRole('button', { name: /^Google Drive/ })).toHaveCount(0);
  await search.fill('not-a-real-remote');
  await expect(dialog.getByRole('status')).toContainText('No matching remote types');
  await search.fill('drive');
  await search.press('Enter');
  await expect(dialog.getByRole('heading', { name: 'Google Drive' })).toBeVisible();
  const name = dialog.getByRole('textbox', { name: 'Remote Name' });
  await name.fill('Photos');
  await dialog.getByRole('button', { name: 'Add client ID' }).click();
  await expect(dialog.locator('[data-option="client_id"] input')).toBeFocused();

  const content = dialog.locator('mat-sidenav-content');
  await content.hover();
  await page.mouse.wheel(0, 1200);
  await expect.poll(() => content.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(dialog.getByRole('button', { name: 'Create', exact: true })).toBeInViewport();
  await page.mouse.wheel(0, -1200);
  await expect.poll(() => content.evaluate(el => el.scrollTop)).toBe(0);
  await dialog.getByRole('button', { name: 'Change', exact: true }).click();
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(name).toHaveValue('Photos');

  await dialog.getByRole('button', { name: 'Change', exact: true }).click();
  await search.fill('s3');
  await search.press('Enter');
  await expect(name).toHaveValue('Photos');
  const create = dialog.getByRole('button', { name: 'Create', exact: true });
  await expect(create).toBeDisabled();
  await dialog.getByRole('combobox').fill('AWS');
  await page
    .getByRole('option', { name: /Amazon Web Services/ })
    .first()
    .click();
  await expect(create).toBeEnabled();
  await dialog.getByRole('button', { name: 'Configure profiles' }).click();
  await expect(dialog.getByRole('navigation', { name: 'Configuration Steps' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(name).toHaveValue('Photos');

  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Control+n');
  await expect(dialog).toBeVisible();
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
