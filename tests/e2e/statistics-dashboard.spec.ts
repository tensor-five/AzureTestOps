import { expect, test } from '@playwright/test';
import { startMatrixServer } from './release-matrix-v3/server.js';

let server: Awaited<ReturnType<typeof startMatrixServer>>;
test.beforeAll(async () => { server = await startMatrixServer(); });
test.afterAll(async () => { await server?.close(); });

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

test.beforeEach(async ({ page }) => {
  await server.reset();
  // Recent executions in 2.2.0 / TST / Regression on top of the fixture's older history.
  const azure = server.azure();
  azure.runs.push({ id: 2, plan: { id: 1 }, name: 'Statistik-Lauf', state: 'Completed', isAutomated: false });
  const recent = (id: number, suite: number, workItem: number, outcome: string, at: string) => ({
    id, testRun: { id: 2 }, testSuite: { id: suite }, testCase: { id: workItem }, testPoint: { id: suite * 1000 + workItem }, outcome, state: 'Completed', completedDate: at
  });
  azure.results.push(recent(20, 32, 101, 'Passed', daysAgo(4)), recent(21, 32, 101, 'Failed', daysAgo(3)),
    recent(22, 32, 101, 'Passed', daysAgo(2)), recent(23, 32, 101, 'Failed', daysAgo(1)), recent(24, 32, 302, 'Passed', daysAgo(1)));
  await page.goto(server.origin);
  await expect(page.locator('.relations-workspace')).toBeVisible();
});

test('statistics tab shows the dashboard and keeps the selected suite after a reload', async ({ page }) => {
  await page.getByRole('button', { name: 'Statistik', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Statistik', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Outcome-Trend:/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh statistics' })).toBeEnabled();

  await page.getByLabel('Suite', { exact: true }).selectOption({ label: '\u00a0\u00a0\u00a0\u00a0\u00a0\u00a0Regression (#32)' });
  const kpi = (label: string) => page.locator('.statistics-kpi').filter({ has: page.locator('.statistics-kpi-label', { hasText: new RegExp(`^${label}$`) }) });
  await expect(kpi('Test Points').locator('.statistics-kpi-value')).toHaveText('4');
  await expect(kpi('Failed %').locator('.statistics-kpi-value')).toHaveText('25');
  const flaky = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Flaky Tests' }) });
  await expect(flaky).toContainText('#101 Anmelden');
  await expect(flaky).toContainText('3 Wechsel');
  await expect(page.locator('article').filter({ has: page.getByRole('heading', { name: 'Failed ohne Bug-Verknüpfung' }) })).toContainText('#101 Anmelden');

  await page.getByLabel('Zeitraum').selectOption('30');
  await expect.poll(async () => JSON.parse(await server.disk()).users.contract.setStatistics?.['matrix-set'])
    .toEqual({ suiteId: 32, days: 30, includeChildren: true, configurationId: null });

  await page.reload();
  await expect(page.getByRole('button', { name: 'Statistik', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Suite', { exact: true })).toHaveValue('32');
  await expect(page.getByLabel('Zeitraum')).toHaveValue('30');
});

test('child suite rows narrow the selection and the header refresh re-reads Azure', async ({ page }) => {
  await page.getByRole('button', { name: 'Statistik', exact: true }).click();
  await page.getByLabel('Suite', { exact: true }).selectOption('30');
  await page.getByRole('button', { name: /^TST/ }).click();
  await expect(page.getByLabel('Suite', { exact: true })).toHaveValue('31');

  const before = server.azure().reads.length;
  await page.getByRole('button', { name: 'Refresh statistics' }).click();
  await expect(page.getByRole('button', { name: 'Refresh statistics' })).toBeEnabled();
  expect(server.azure().reads.length).toBeGreaterThan(before);
});
