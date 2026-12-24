import {
  expect,
  focused,
  invoke,
  openMainView,
  setOnboardingDone,
  test,
  type Page,
} from './fixtures';

// Keyboard flows: what has focus after every key. These need a real browser: jsdom can't
// send keys into CDK overlays or move focus between them.

async function press(page: Page, key: string, expected: string | RegExp): Promise<void> {
  await page.keyboard.press(key);
  const focus = expect.poll(() => focused(page), { message: `focus after ${key}` });
  await (typeof expected === 'string' ? focus.toBe(expected) : focus.toMatch(expected));
}

test.describe('main view', () => {
  test.beforeEach(async ({ page }) => {
    await openMainView(page);
  });

  test('Preferences opens from the app menu and gives focus back on close', async ({ page }) => {
    await page.getByRole('button', { name: 'Application menu' }).focus();
    await press(page, 'Enter', 'menuitemradio "System theme" [checked]');
    for (const item of ['Light theme', 'Dark theme']) {
      await press(page, 'ArrowDown', `menuitemradio "${item}"`);
    }
    await press(page, 'ArrowDown', 'menuitem "Import"');
    await press(page, 'ArrowDown', 'menuitem "Export"');
    await press(page, 'ArrowDown', 'menuitem "Preferences"');
    await press(page, 'Enter', 'button "Show search"');
    await expect(page.getByRole('dialog', { name: 'Preferences' })).toBeVisible();

    // The tabs are one tab stop; arrow keys move between them and wrap.
    await press(page, 'Tab', 'tab "General" [selected]');
    await press(page, 'ArrowRight', 'tab "Core" [selected]');
    await press(page, 'ArrowRight', 'tab "Developer" [selected]');
    await press(page, 'ArrowRight', 'tab "General" [selected]');

    await press(page, 'Escape', 'button "Application menu"');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Preferences opened with Ctrl+, gives focus back to where it was', async ({ page }) => {
    await page.getByRole('button', { name: 'Edit Layout' }).focus();
    await press(page, 'Control+Comma', 'button "Show search"');
    await press(page, 'Escape', 'button "Edit Layout"');
  });

  test('Tia finds a setting and opens it, and Escape gives focus back', async ({ page }) => {
    await page.getByRole('button', { name: 'Edit Layout' }).focus();
    await press(page, 'Control+k', 'textbox "Search with Tia"');
    await page.keyboard.type('enable tray icon');
    // The setting, and the offers to search the two remotes: the typing has been answered.
    await expect(page.locator('app-tia-modal .result')).toHaveCount(3);
    await press(page, 'ArrowDown', /^button "Enable Tray Icon/);
    await press(page, 'ArrowUp', 'textbox "Search with Tia"');
    await press(page, 'Escape', 'button "Edit Layout"');

    await press(page, 'Control+k', 'textbox "Search with Tia"');
    await page.keyboard.type('enable tray icon');
    await page.keyboard.press('Enter');
    const preferences = page.getByRole('dialog', { name: 'Preferences' });
    await expect(preferences.getByRole('switch', { name: 'Enable Tray Icon' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
  });

  test('Tia finds a file in a remote, and the viewer gives focus back to it', async ({ page }) => {
    await page.getByRole('button', { name: 'Edit Layout' }).focus();
    await press(page, 'Control+k', 'textbox "Search with Tia"');
    await page.keyboard.type('report');
    await page.getByRole('button', { name: 'Search files in demo-alias' }).click();
    const file = page.getByRole('button', { name: /^report\.txt demo-alias:/ });
    await expect(file).toBeVisible();
    await press(page, 'ArrowDown', /^button "report\.txt/);
    await page.keyboard.press('Enter');
    await expect(page.locator('app-file-viewer-modal')).toBeVisible();
    // Escape closes the viewer only, not the panel below it.
    await press(page, 'Escape', /^button "report\.txt/);
    await expect(page.locator('app-file-viewer-modal')).toHaveCount(0);

    // Backspace in the empty box goes back to searching the app.
    await page.getByRole('textbox', { name: 'Search with Tia' }).fill('');
    await page.keyboard.press('Backspace');
    await expect(page.getByRole('button', { name: /^Go Back/ })).toHaveCount(0);
  });

  test('Tia tells a tip that the keyboard can go through and close', async ({ page, request }) => {
    const setTalk = (value: 'all' | 'problems'): Promise<unknown> =>
      invoke(request, 'save_setting', { category: 'general', key: 'mascot_talk', value });
    await setTalk('all');
    try {
      await page.reload();
      const tip = page.getByRole('region', { name: 'Tip from Tia' });
      await expect(tip).toContainText('Click me to find anything');
      await tip.getByRole('button', { name: 'Next tip' }).focus();
      await press(page, 'Enter', 'button "Next tip"');
      await expect(tip).toContainText('demo-');
      await press(page, 'Escape', 'button "Search with Tia"');
      await expect(tip).toHaveCount(0);
    } finally {
      await setTalk('problems');
    }
  });

  test('Tia tells about a start that was refused and leads to the fix', async ({
    page,
    request,
  }) => {
    const saveCopies = (copyConfigs: object): Promise<unknown> =>
      invoke(request, 'save_remote_settings', {
        remoteName: 'demo-alias',
        settings: { copyConfigs },
        backendName: null,
      });
    await saveCopies({
      holiday: { app: {}, rclone: { srcFs: 'demo-alias:not-there', dstFs: 'demo-alias:copy' } },
    });
    try {
      await page.reload();
      await page.getByRole('button', { name: 'Edit Layout' }).focus();
      await press(page, 'Control+k', 'textbox "Search with Tia"');
      await page.keyboard.type('holiday');
      const result = page.locator('app-tia-modal .result', { hasText: 'holiday' }).first();
      await result.getByRole('button', { name: 'Start Copy' }).click();

      // Without a query the panel starts with what failed.
      await page.getByRole('textbox', { name: 'Search with Tia' }).fill('');
      await expect(page.locator('app-tia-modal')).toContainText('Needs attention');
      await press(page, 'Escape', 'button "Edit Layout"');

      const problem = page.getByRole('region', { name: 'Problem found by Tia' });
      await expect(problem).toContainText('demo-alias · holiday');
      await expect(problem).toContainText('not-there');
      await problem.getByRole('button', { name: 'Edit Settings' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('app-remote-config-modal')).toBeVisible();
      // Tia comes along and points at the source that is not there. Escape closes only that.
      const hint = page.getByRole('region', { name: 'Hint from Tia' });
      await expect(hint).toContainText('not-there');
      await expect(page.locator('[data-tia-mark]')).toHaveAttribute('data-tia', 'source');
      await page.keyboard.press('Escape');
      await expect(hint).toHaveCount(0);
      await expect(page.locator('app-remote-config-modal')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('app-remote-config-modal')).toHaveCount(0);

      // Back from the settings it offers to run it again.
      await problem.getByRole('button', { name: 'Retry' }).focus();
      await press(page, 'Escape', 'button "Search with Tia"');
      await expect(problem).toHaveCount(0);
    } finally {
      await saveCopies({});
    }
  });

  test('app menu pages move with the arrow keys', async ({ page }) => {
    await page.getByRole('button', { name: 'Application menu' }).focus();
    await press(page, 'Enter', 'menuitemradio "System theme" [checked]');
    await press(page, 'End', 'menuitem "About RClone Manager"');
    await press(page, 'ArrowUp', 'menuitem "Keyboard Shortcuts"');
    await press(page, 'Home', 'menuitemradio "System theme" [checked]');

    await page.getByRole('menuitem', { name: 'Advanced Settings' }).focus();
    // Right opens the page and focuses its first item, Back.
    await press(page, 'ArrowRight', 'menuitem "Back"');
    await press(page, 'ArrowDown', 'menuitem "Vault"');
    // Left goes back and focuses the item that opened the page.
    await press(page, 'ArrowLeft', 'menuitem "Advanced Settings"');
    // Enter opens it too, and Up from Back wraps to the last item.
    await press(page, 'Enter', 'menuitem "Back"');
    await press(page, 'ArrowUp', 'menuitem "Template Manager"');

    await press(page, 'Escape', 'button "Application menu"');
    await expect(page.getByRole('menu')).toHaveCount(0);
  });
});

test.describe('onboarding', () => {
  test.beforeEach(async ({ page, request }) => {
    await setOnboardingDone(request, false);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Welcome to RClone Manager' })).toBeVisible();
  });

  test.afterEach(async ({ request }) => {
    await setOnboardingDone(request, true);
  });

  test('Next and Back announce the step and keep focus on the buttons', async ({ page }) => {
    // Inactive slides are inert. Playwright's snapshot doesn't skip inert content, so
    // look at the active slide only.
    const slide = page.locator('.slide-page:not([inert])');
    const status = page.locator('app-onboarding [aria-live="polite"]');
    const expectStep = async (step: number, title: string): Promise<void> => {
      await expect(slide.getByRole('heading', { level: 1 })).toHaveText(title);
      await expect(status).toHaveText(`Step ${step} of 5: ${title}`);
    };

    await expect(slide).toMatchAriaSnapshot({ name: 'onboarding-welcome.aria.yml' });
    await page.getByRole('button', { name: 'Next' }).focus();

    await press(page, 'Enter', 'button "Next"');
    await expectStep(2, 'Powerful Features');
    await press(page, 'Enter', 'button "Next"');
    await expectStep(3, 'Select Rclone Config');
    await expect(slide).toMatchAriaSnapshot({ name: 'onboarding-config.aria.yml' });

    await press(page, 'Shift+Tab', 'button "Back"');
    await press(page, 'Enter', 'button "Back"');
    await expectStep(2, 'Powerful Features');
    // On the first step Back goes away, so focus moves to Next instead of being lost.
    await press(page, 'Enter', 'button "Next"');
    await expectStep(1, 'Welcome to RClone Manager');

    for (const [step, title] of [
      [2, 'Powerful Features'],
      [3, 'Select Rclone Config'],
      [4, 'Choose Primary UI'],
    ] as const) {
      await press(page, 'Enter', 'button "Next"');
      await expectStep(step, title);
    }
    await expect(slide).toMatchAriaSnapshot({ name: 'onboarding-primary-ui.aria.yml' });
    // On the last step the button becomes Get Started; this test doesn't press it.
    await press(page, 'Enter', 'button "Get Started"');
    await expectStep(5, 'Ready to Go!');
  });
});
