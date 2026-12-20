import { readFile } from 'node:fs/promises';
import { expect, openMainView, test } from './fixtures';

test('downloads folders from the context menu and files from Path options', async ({ page }) => {
  await openMainView(page);
  await page.getByRole('button', { name: 'Application menu' }).click();
  await page.getByRole('menuitem', { name: 'File Browser' }).click();

  await page.getByRole('option', { name: 'Documents' }).click({ button: 'right' });
  const folderDownload = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download as ZIP' }).click();
  const zip = await folderDownload;
  expect(zip.suggestedFilename()).toBe('Documents.zip');
  expect((await readFile(await zip.path())).includes('report.txt')).toBe(true);

  await page.getByRole('option', { name: 'notes.txt' }).click();
  await page.getByRole('button', { name: 'Path options' }).click();
  const fileDownload = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download', exact: true }).click();
  const file = await fileDownload;
  expect(file.suggestedFilename()).toBe('notes.txt');
  expect(await readFile(await file.path(), 'utf8')).toBe('rclone-manager e2e\n');
});
