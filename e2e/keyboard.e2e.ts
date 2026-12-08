import { expect, focused, openMainView, setOnboardingDone, test, type Page } from './fixtures';

// Keyboard flows: what has focus after every key. These need a real browser: jsdom can't
// send keys into CDK overlays or move focus between them.

async function press(page: Page, key: string, expected: string): Promise<void> {
  await page.keyboard.press(key);
  await expect.poll(() => focused(page), { message: `focus after ${key}` }).toBe(expected);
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
