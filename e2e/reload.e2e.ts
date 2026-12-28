import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, invoke, openMainView, test } from './fixtures';

test('a start goes on and stays visible when the page is reloaded', async ({
  page,
  context,
  request,
}) => {
  // rclone asks whether `slow:share` is a file before it serves it, and waits for the answer.
  let answer!: () => void;
  const answered = new Promise<void>(resolve => (answer = resolve));
  const slow = createServer((_request, response) => {
    void answered.then(() => response.writeHead(404).end());
  });
  await new Promise<void>(resolve => slow.listen(0, '127.0.0.1', resolve));
  const { port } = slow.address() as AddressInfo;

  await invoke(request, 'create_remote', {
    name: 'slow',
    rcloneType: 'http',
    parameters: { url: `http://127.0.0.1:${port}/` },
  });
  try {
    await invoke(request, 'save_remote_settings', {
      remoteName: 'slow',
      settings: {
        primaryActions: ['serve'],
        serveConfigs: {
          Default: { app: {}, rclone: { fs: 'slow:share', type: 'http', addr: '127.0.0.1:0' } },
        },
      },
    });
    await openMainView(page);
    const start = page.getByRole('button', { name: 'Start Serve' });
    await expect(start).toBeEnabled();
    await start.click();
    await expect(start).toBeDisabled();

    await page.reload();
    await expect(start).toBeDisabled();
    // Another client sees it too.
    const other = await context.newPage();
    await openMainView(other);
    await expect(other.getByRole('button', { name: 'Start Serve' })).toBeDisabled();

    answer();
    for (const client of [page, other]) {
      await expect(client.getByRole('button', { name: /^Stop Serve/ })).toBeEnabled();
    }
  } finally {
    answer();
    await invoke(request, 'stop_all_serves', { context: 'normal' });
    await invoke(request, 'delete_remote', { name: 'slow' });
    slow.close();
  }
});
