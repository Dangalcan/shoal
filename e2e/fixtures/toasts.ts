import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Waits until no toast is left. Toasts open at the top right, over the buttons
 * of some pages, and Sonner keeps a toast while the pointer is on it, so the
 * pointer moves off first.
 */
export async function clearToasts(window: Page): Promise<void> {
  await window.mouse.move(5, 5);
  await expect(window.locator('[data-sonner-toast]')).toHaveCount(0, {
    timeout: 20_000,
  });
}
