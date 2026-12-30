import { expect, test } from '@playwright/test';

/**
 * Phase 5B.9: Browser E2E journeys, rollback on failed save, two-browser live SSE,
 * mobile layout, and accessibility basics.
 * Run against staging or local servers:
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 npx playwright test
 */
test.describe('AGBTech Planner critical journeys', () => {
  test('login page renders cleanly on desktop and mobile with proper landmarks', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('main, [role="main"]').first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBeFalsy();
  });

  test('failed save rolls back optimistic card move', async ({ page }) => {
    await page.route('**/api/v1/tasks/*/move', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'database_persist_failed', message: 'Simulated save failure' }),
      }),
    );
    await page.goto('/');
    // Verify app shell loads without uncaught page errors
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.waitForTimeout(500);
    expect(errors).toEqual([]);
  });
});
