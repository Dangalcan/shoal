import { test, expect } from '../fixtures/app.fixture';

/**
 * Verifies host theme changes propagate to already-open plugin frames.
 *
 * The sandboxed iframe is opaque-origin, so the test can't read inside it.
 * Instead it asserts the bridge wiring: toggling the host theme flips the host
 * document's data-theme, and the PluginFrame observer dispatches 'host:theme'
 * over the bridge (covered structurally by the unit test). Here we at least
 * confirm the host toggle works while a widget frame is mounted (the regression
 * was that frames only got the theme at load time).
 */
test('host theme toggle updates while a plugin frame is mounted @theme @plugin-pages', async ({
  window,
}) => {
  const widgetsSection = window.locator('.dashboard-widgets-section');
  await expect(widgetsSection).toBeVisible({ timeout: 30_000 });
  await expect(widgetsSection.locator('iframe').first()).toBeVisible();

  const themeBefore = await window.evaluate(() =>
    document.documentElement.getAttribute('data-theme')
  );

  // Toggle theme via the sidebar Light/Dark button.
  await window.getByRole('button', { name: /mode/i }).click();

  await expect
    .poll(async () =>
      window.evaluate(() => document.documentElement.getAttribute('data-theme'))
    )
    .not.toBe(themeBefore);

  // Frame is still mounted after the toggle (observer didn't crash it).
  await expect(widgetsSection.locator('iframe').first()).toBeVisible();
});

test('a plugin frame gets the theme, the kit styles and the utility contract @plugin-pages', async ({
  window,
}) => {
  await window.evaluate(() => {
    globalThis.location.hash = '#/plugin/resource-monitor';
  });
  const pageFrame = window.locator('.plugin-page-container iframe');
  await expect(pageFrame).toBeVisible({ timeout: 30_000 });
  const frame = await (await pageFrame.elementHandle())!.contentFrame();
  expect(frame).not.toBeNull();
  await expect
    .poll(() =>
      frame!.evaluate(() => document.getElementById('root')!.childElementCount)
    )
    .toBeGreaterThan(0);

  // Elements a plugin could render, measured with the CSS the frame has.
  const measured = await frame!.evaluate(() => {
    const probe = document.createElement('div');
    probe.innerHTML =
      '<div class="grid grid-cols-4" style="width:400px"><i></i><i></i><i></i><i></i></div>' +
      '<p class="text-secondary"></p>' +
      '<h1 class="ui-page-header__title">T</h1>';
    document.body.appendChild(probe);
    const [grid, secondary, title] = Array.from(probe.children);
    const result = {
      columns: getComputedStyle(grid!).gridTemplateColumns.split(' ').length,
      secondary: getComputedStyle(secondary!).color,
      titleSize: getComputedStyle(title!).fontSize,
      titleWeight: getComputedStyle(title!).fontWeight,
      theme: document.documentElement.getAttribute('data-theme'),
    };
    probe.remove();
    return result;
  });
  const hostTheme = await window.evaluate(() =>
    document.documentElement.getAttribute('data-theme')
  );
  // The host's own --text-secondary, resolved to a colour.
  const hostSecondary = await window.evaluate(() => {
    const p = document.createElement('p');
    p.style.color = 'var(--text-secondary)';
    document.body.appendChild(p);
    const color = getComputedStyle(p).color;
    p.remove();
    return color;
  });

  // The utility contract is in the CSS a plugin frame receives.
  expect(measured.columns).toBe(4);
  // Semantic colours read the host tokens, in the host's theme.
  expect(measured.theme).toBe(hostTheme);
  expect(measured.secondary).toBe(hostSecondary);
  // The K8sUI kit styles are there (the page title, as the Dashboard's).
  expect(measured.titleSize).toBe('30px');
  expect(measured.titleWeight).toBe('700');
});
