import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

// The page rclone shows for HTTP and WebDAV serves and for its rc listing. Each test starts a real
// rclone with the template; the app itself is not involved, so these also run on their own:
//   npm run test:template
const template = join(__dirname, '../backend/core/resources/serve-template.html');

interface Upload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}
const text = (name: string, content: string): Upload => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(content),
});
// 2 x 2 pixels
const picture = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP438AARAwQCgAt7gX9iz9uhAAAAABJRU5ErkJggg==',
  'base64'
);

let home: string;
let files: string;
let running: ChildProcess[];

test.beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'serve-template-'));
  files = join(home, 'files');
  running = [];
  mkdirSync(join(files, 'Documents'), { recursive: true });
  writeFileSync(join(files, 'notes.txt'), 'hello\n');
  writeFileSync(join(home, 'rclone.conf'), '[mem]\ntype = memory\n');
});
test.afterEach(async () => {
  for (const child of running) {
    if (child.exitCode !== null) continue;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
  }
  rmSync(home, { recursive: true, force: true });
});

/** Starts rclone on a free port and returns the address it prints. */
function rclone(...args: string[]): Promise<string> {
  const child = spawn('rclone', [...args, '--config', join(home, 'rclone.conf')], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  running.push(child);
  return new Promise((resolve, reject) => {
    let log = '';
    child.stderr.on('data', (chunk: Buffer) => {
      log += chunk.toString();
      const address = /(?:started on \[|control on )(http:\/\/[\d.:]+\/)/i.exec(log);
      if (address) resolve(address[1]);
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`rclone stopped (${code}): ${log}`)));
  });
}
const serve = (type: 'http' | 'webdav', path = files, ...flags: string[]): Promise<string> =>
  rclone('serve', type, path, '--addr', '127.0.0.1:0', '--template', template, ...flags);
/** The rc listing of one remote, as the engine of the app shows it. */
async function rcPage(remote: string): Promise<string> {
  const flags = ['--rc-serve', '--rc-no-auth', '--rc-addr', '127.0.0.1:0'];
  const address = await rclone('rcd', ...flags, '--rc-template', template);
  return `${address}${encodeURIComponent(`[${remote}]`)}/`;
}

const access = (page: Page): Locator => page.locator('#access strong');
const addButton = (page: Page): Locator => page.locator('.toolbar [data-act="add"]');
const item = (page: Page, name: string): Locator =>
  page.getByRole('option').filter({ has: page.getByText(name, { exact: true }) });
const choose = (page: Page, name: string): Promise<void> =>
  page.getByRole('menuitem', { name, exact: true }).click();
const answer = (page: Page, name: string): Promise<void> =>
  page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
const upload = (page: Page, ...list: Upload[]): Promise<void> =>
  page.locator('#pick-files').setInputFiles(list);
const read = (...path: string[]): string | null => {
  const file = join(files, ...path);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};
async function menuOf(page: Page, name: string): Promise<string[]> {
  await item(page, name).click({ button: 'right' });
  const labels = await page.getByRole('menuitem').allInnerTexts();
  await page.keyboard.press('Escape');
  return labels.map(label => label.split('\n')[0].trim());
}

/** The same changes must work over WebDAV and over rc, which use different calls. */
async function changeFiles(page: Page): Promise<void> {
  await addButton(page).click();
  await choose(page, 'New folder');
  await page.getByRole('dialog').getByRole('textbox').fill('Work');
  await answer(page, 'Create');
  await expect(item(page, 'Work')).toBeVisible();

  await upload(page, text('a "b" #1 50%.txt', 'one'), text('ğüş.txt', 'two'));
  await expect(item(page, 'a "b" #1 50%.txt')).toBeVisible();
  await expect(item(page, 'ğüş.txt')).toBeVisible();
  expect(read('a "b" #1 50%.txt')).toBe('one');

  await upload(page, text('ğüş.txt', 'three'));
  await answer(page, 'Keep both');
  await expect.poll(() => read('ğüş (1).txt')).toBe('three');
  expect(read('ğüş.txt')).toBe('two');
  await upload(page, text('ğüş.txt', 'four'));
  await answer(page, 'Replace');
  await expect.poll(() => read('ğüş.txt')).toBe('four');

  await expect(item(page, 'ğüş (1).txt')).toBeVisible();
  await item(page, 'ğüş (1).txt').click();
  await page.keyboard.press('F2');
  await page.getByRole('dialog').getByRole('textbox').fill('notes.txt');
  await answer(page, 'Rename');
  await expect(page.getByRole('dialog')).toContainText('already exists');
  await page.getByRole('dialog').getByRole('textbox').fill('plan.txt');
  await answer(page, 'Rename');
  await expect(item(page, 'plan.txt')).toBeVisible();

  await item(page, 'plan.txt').click();
  await page.keyboard.press('ControlOrMeta+x');
  await item(page, 'Work').dblclick();
  await expect(page.locator('.crumb[aria-current]')).toHaveText('Work');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(item(page, 'plan.txt')).toBeVisible();
  expect(read('Work', 'plan.txt')).toBe('three');
  expect(read('plan.txt')).toBeNull();

  await page.goBack();
  await item(page, 'Work').click();
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(item(page, 'Work (1)')).toBeVisible();
  expect(read('Work (1)', 'plan.txt')).toBe('three');

  await item(page, 'Work').click();
  await item(page, 'notes.txt').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('Delete');
  await answer(page, 'Delete');
  await expect(item(page, 'notes.txt')).toBeHidden();
  await expect(item(page, 'Work')).toBeHidden();
  expect(existsSync(join(files, 'Work'))).toBe(false);
  expect(read('Work (1)', 'plan.txt')).toBe('three');
}

test('WebDAV: every change reaches the storage', async ({ page }) => {
  await page.goto(await serve('webdav'));
  await expect(access(page)).toHaveText('Full access');
  await changeFiles(page);
});

test('rc: every change reaches the storage', async ({ page }) => {
  await page.goto(await rcPage(files));
  await expect(access(page)).toHaveText('Full access');
  await changeFiles(page);
});

test('only the actions a serve allows are offered', async ({ page }) => {
  const writes = ['Cut', 'Copy', 'Rename', 'Delete'];

  await page.goto(await serve('webdav'));
  await expect(addButton(page)).toBeVisible();
  expect(await menuOf(page, 'Documents')).toEqual(expect.arrayContaining(writes));

  for (const [type, label, ...flags] of [
    ['http', 'View only'],
    ['webdav', 'Read only', '--read-only'],
  ] as const) {
    await page.goto(await serve(type, files, ...flags));
    await expect(access(page)).toHaveText(label);
    await expect(addButton(page)).toBeHidden();
    const menu = await menuOf(page, 'Documents');
    expect(menu).toContain('Download as ZIP');
    for (const action of writes) expect(menu).not.toContain(action);
  }

  await page.goto(await serve('http', files, '--disable-zip'));
  await expect(access(page)).toHaveText('View only');
  expect(await menuOf(page, 'Documents')).not.toContain('Download as ZIP');
});

test('a storage that turns out to be read only stops offering changes', async ({ page }) => {
  const source = await rclone('serve', 'http', files, '--addr', '127.0.0.1:0');
  await page.goto(await serve('webdav', `:http,url='${source}':`));
  await expect(addButton(page)).toBeVisible();
  await upload(page, text('new.txt', 'x'));
  await expect(access(page)).toHaveText('Read only');
  await expect(addButton(page)).toBeHidden();
});

test('rc: the page follows the features of the backend', async ({ page }) => {
  await page.goto(await rcPage(files));
  await expect(page.locator('#access')).toContainText(' free of ');
  await item(page, 'notes.txt').click({ button: 'right' });
  await choose(page, 'Properties');
  await page.getByRole('dialog').getByRole('button', { name: 'Checksum' }).click();
  await expect(page.getByRole('dialog')).toContainText('b1946ac92492d2347c6235b4d2611184');

  // Bucket storages hold only buckets at the top, and no empty folders inside them.
  await page.goto(await rcPage('mem:'));
  await expect(addButton(page)).toBeVisible();
  await addButton(page).click();
  await expect(page.getByRole('menuitem')).toHaveText(['New bucket']);
  await choose(page, 'New bucket');
  await page.getByRole('dialog').getByRole('textbox').fill('photos');
  await answer(page, 'Create');
  await item(page, 'photos').dblclick();
  await expect(page.locator('.crumb[aria-current]')).toHaveText('photos');
  await addButton(page).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Upload files', 'Upload folder']);
});

test('Space previews the focused item and the arrows step through the folder', async ({ page }) => {
  writeFileSync(join(files, 'Documents', 'a.txt'), 'a');
  writeFileSync(join(files, 'run.sh'), 'echo 1\necho 2\n');
  await page.goto(await serve('http'));
  const viewer = page.locator('#viewer');
  await item(page, 'Documents').click();
  await page.keyboard.press('Space');
  await expect(viewer).toContainText('1 / 3');
  await expect(viewer.locator('.card')).toContainText('1 item');
  await page.keyboard.press('ArrowRight');
  await expect(viewer.locator('pre')).toHaveText('hello');
  await viewer.getByRole('button', { name: 'Next' }).click();
  await expect(viewer.locator('.numbers')).toHaveText('1\n2');
  await page.keyboard.press('ArrowRight');
  await expect(viewer).toContainText('1 / 3');
  await page.keyboard.press('ArrowLeft');
  await expect(viewer).toContainText('3 / 3');
  await page.keyboard.press('Space');
  await expect(viewer).toBeHidden();
  await expect(item(page, 'run.sh')).toBeFocused();

  // With several items selected only those are shown.
  await item(page, 'notes.txt').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('Space');
  await expect(viewer).toContainText('1 / 2');
  await page.keyboard.press('Escape');
  await expect(page.locator('#selection')).toContainText('2 selected');
});

test('images have thumbnails and can be zoomed', async ({ page }) => {
  writeFileSync(join(files, 'photo #1.png'), picture);
  writeFileSync(join(files, 'broken.png'), 'not an image');
  await page.goto(await serve('http'));
  const thumbnails = page.locator('.thumbnail img');
  await expect(item(page, 'photo #1.png').locator('.thumbnail img')).toBeVisible();
  await expect(thumbnails).toHaveCount(1);

  await item(page, 'photo #1.png').dblclick();
  const viewer = page.locator('#viewer');
  const image = viewer.getByRole('img', { name: 'photo #1.png' });
  await expect(image).toBeVisible();
  await viewer.getByRole('button', { name: 'Zoom in' }).click();
  await expect(viewer.locator('.percent')).toHaveText('150%');
  await expect(image).toHaveCSS('transform', /^matrix\(1\.5, /);
  await page.keyboard.press('0');
  await expect(viewer.locator('.percent')).toHaveText('100%');
  await page.keyboard.press('Escape');
  await item(page, 'broken.png').dblclick();
  await expect(viewer).toContainText('This browser cannot show the file.');
  await page.keyboard.press('Escape');

  await page.locator('[data-act="more"]').click();
  await page.getByRole('menuitemradio', { name: 'Image thumbnails' }).click();
  await expect(thumbnails).toHaveCount(0);
  await page.reload();
  await expect(item(page, 'photo #1.png')).toBeVisible();
  await expect(thumbnails).toHaveCount(0);
});

test('Markdown is shown formatted, without anything that runs', async ({ page }) => {
  const source = [
    '# Title',
    'Some **bold** text, a [link](https://rclone.org) and a [trap](javascript:document.title=1).',
    '<img src=x onerror="document.title=1"><script>document.title = 1</script>',
    '',
    '- one',
    '  - two',
    '',
    '| a | b |',
    '| - | - |',
    '| 1 | 2 |',
  ].join('\n');
  writeFileSync(join(files, 'README.md'), source);
  await page.goto(await serve('http'));
  await item(page, 'README.md').dblclick();
  const paper = page.locator('#viewer .markdown');
  await expect(paper.getByRole('heading', { name: 'Title' })).toBeVisible();
  await expect(paper.locator('strong')).toHaveText('bold');
  await expect(paper.locator('li li')).toHaveText('two');
  await expect(paper.locator('td')).toHaveText(['1', '2']);
  await expect(paper.locator('a')).toHaveCount(1);
  await expect(paper.locator('a')).toHaveAttribute('href', 'https://rclone.org/');
  await expect(paper.locator('script, [onerror]')).toHaveCount(0);
  await expect(page).toHaveTitle('Home - RClone Manager');
  await page.getByRole('button', { name: 'Show source' }).click();
  await expect(page.locator('#viewer pre')).toHaveText(source);
});

test('shows text files as text and never runs them', async ({ page }) => {
  const html = '<script>document.title = "owned"</script>';
  writeFileSync(join(files, '<img src=x onerror=alert(1)>.html'), html);
  let alerts = 0;
  page.on('dialog', dialog => {
    alerts++;
    void dialog.dismiss();
  });
  await page.goto(await serve('http'));
  await item(page, '<img src=x onerror=alert(1)>.html').dblclick();
  await expect(page.locator('#viewer pre')).toHaveText(html);
  await expect(page).not.toHaveTitle('owned');
  expect(alerts).toBe(0);
});

test('downloads files and folders', async ({ page }) => {
  await page.goto(await serve('http'));
  await item(page, 'notes.txt').click();
  const file = page.waitForEvent('download');
  await page.locator('#selection').getByRole('button', { name: 'Download' }).click();
  expect((await file).suggestedFilename()).toBe('notes.txt');
  await item(page, 'Documents').click({ button: 'right' });
  const folder = page.waitForEvent('download');
  await choose(page, 'Download as ZIP');
  expect((await folder).suggestedFilename()).toBe('Documents.zip');
});

test.describe('on phones and tablets', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const [name, width, height] of [
    ['phone', 390, 844],
    ['tablet', 820, 1100],
  ] as const) {
    test(`${name}: a tap opens, a long press selects`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(await serve('webdav'));
      await expect(page.locator('#bottom-bar')).toBeVisible({ visible: name === 'phone' });
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(wide).toBeLessThanOrEqual(0);

      await item(page, 'Documents').tap();
      await expect(page.locator('.crumb[aria-current]')).toHaveText('Documents');
      await page.locator('[data-act="up"]:visible').tap();
      await expect(item(page, 'notes.txt')).toBeVisible();

      const box = await item(page, 'notes.txt').boundingBox();
      if (!box) throw new Error('notes.txt is not on the screen');
      const touch = await page.context().newCDPSession(page);
      const touchPoints = [{ x: box.x + 30, y: box.y + 20 }];
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
      await expect(item(page, 'notes.txt')).toHaveAttribute('aria-selected', 'true');
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(page.locator('#selection')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('#viewer')).toBeHidden();
    });
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the listing is still a list of links', async ({ page }) => {
    await page.goto(await serve('http'));
    await page.getByRole('link', { name: 'Documents/' }).click();
    await expect(page).toHaveURL(/\/Documents\/$/);
  });
});
