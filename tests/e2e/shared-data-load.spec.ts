import { expect, test } from '@playwright/test';
import { startMatrixServer } from './release-matrix-v3/server.js';
import { open } from './release-matrix-v3/ui.js';

let server: Awaited<ReturnType<typeof startMatrixServer>>;
test.beforeAll(async () => { server = await startMatrixServer(); });
test.afterAll(async () => { await server?.close(); });
test.beforeEach(async ({ page }) => {
  await server.reset();
  await page.goto(server.origin);
  await expect(page.locator('.relations-workspace')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh active set' })).toBeEnabled();
});

const executionReads = () => server.azure().reads.filter(url => /(testcases|points|runs|results|workitems)$/i.test(new URL(url).pathname));

test('one load serves statistics and matrix after Zuordnung', async ({ page }) => {
  const loaded = server.azure().reads.length;
  await page.getByRole('button', { name: 'Statistik', exact: true }).click();
  await expect(page.getByRole('img', { name: /^Outcome-Trend:/ })).toBeVisible();
  await expect(page.locator('.ui-shell-data-state')).toHaveText('Gespeicherter Stand');
  expect(server.azure().reads).toHaveLength(loaded);
  const before = executionReads().length;
  await open(page);
  await expect(page.getByRole('button', { name: 'Refresh release matrix' })).toBeEnabled();
  expect(executionReads()).toHaveLength(before);
});

test('a refresh in the statistics also updates Zuordnung without a second load', async ({ page }) => {
  await page.getByRole('button', { name: 'Statistik', exact: true }).click();
  await expect(page.getByRole('img', { name: /^Outcome-Trend:/ })).toBeVisible();
  server.azure().titles[201] = 'Aktualisierter CSV-Import';
  const beforeRefresh = server.azure().reads.length;
  await page.getByRole('button', { name: 'Refresh statistics' }).click();
  await expect(page.locator('.ui-shell-data-state')).not.toHaveText('Wird aktualisiert …');
  await expect(page.getByRole('button', { name: 'Refresh statistics' })).toBeEnabled();
  const refreshed = server.azure().reads.length;
  const kind = (url: string) => new URL(url).pathname.split('/').at(-1)!.toLowerCase();
  await page.getByRole('button', { name: 'Zuordnung', exact: true }).click();
  await expect(page.locator('.relations-workspace')).toContainText('Aktualisierter CSV-Import');
  await expect(page.getByRole('button', { name: 'Refresh active set' })).toBeEnabled();
  // Zuordnung only fetches what the statistics never read; suites, points, runs and results are not read again.
  const added = server.azure().reads.slice(refreshed).map(kind);
  expect(added.filter(name => name !== 'testcases' && name !== 'workitems')).toEqual([]);
  const sinceRefresh = server.azure().reads.slice(beforeRefresh);
  expect(new Set(sinceRefresh).size).toBe(sinceRefresh.length);
});

test('reloading the page on the statistics shows the loaded data first and then rereads Azure', async ({ page }) => {
  await page.getByRole('button', { name: 'Statistik', exact: true }).click();
  await expect(page.getByRole('img', { name: /^Outcome-Trend:/ })).toBeVisible();
  const before = server.azure().reads.length;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/statistics\?/, async route => {
    if (!route.request().url().includes('preview=1')) await gate;
    await route.continue();
  });
  await page.reload();
  await expect(page.getByRole('img', { name: /^Outcome-Trend:/ })).toBeVisible();
  await expect(page.locator('.ui-shell-data-state')).toHaveText('Wird aktualisiert …');
  expect(server.azure().reads).toHaveLength(before);
  release();
  await expect(page.getByRole('button', { name: 'Refresh statistics' })).toBeEnabled();
  expect(server.azure().reads.length).toBeGreaterThan(before);
});

test('leaving the statistics during a refresh does not lose the refresh', async ({ page }) => {
  await page.getByRole('button', { name: 'Statistik', exact: true }).click();
  await expect(page.getByRole('img', { name: /^Outcome-Trend:/ })).toBeVisible();
  const original = server.azure().client.get.bind(server.azure().client);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  server.azure().client.get = async url => { if (/workitems$/i.test(new URL(url).pathname)) await gate; return original(url); };
  try {
    server.azure().titles[201] = 'Aktualisierter CSV-Import';
    await page.getByRole('button', { name: 'Refresh statistics' }).click();
    await expect(page.locator('.ui-shell-data-state')).toHaveText('Wird aktualisiert …');
    await page.getByRole('button', { name: 'Zuordnung', exact: true }).click();
    release();
    await expect(page.locator('.relations-workspace')).toContainText('Aktualisierter CSV-Import');
  } finally { release(); server.azure().client.get = original; }
});

test('statistics opened during a running refresh end up with the refreshed data', async ({ page }) => {
  const original = server.azure().client.get.bind(server.azure().client);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  server.azure().client.get = async url => { if (/points$/i.test(new URL(url).pathname)) await gate; return original(url); };
  const statistics = (preview: boolean) => page.waitForResponse(response =>
    response.url().includes('/statistics?') && response.url().includes('preview=1') === preview).then(response => response.json());
  try {
    server.azure().titles[201] = 'Aktualisierter CSV-Import';
    const [first, second] = [statistics(true), statistics(false)];
    await page.getByRole('button', { name: 'Refresh active set' }).click();
    await page.getByRole('button', { name: 'Statistik', exact: true }).click();
    await expect(page.getByRole('img', { name: /^Outcome-Trend:/ })).toBeVisible();
    await expect(page.locator('.ui-shell-data-state')).toHaveText('Wird aktualisiert …');
    const shown = await first;
    expect(shown.freshness.outdated).toBe(true);
    expect(shown.testCases[201].title).not.toBe('Aktualisierter CSV-Import');
    release();
    const current = await second;
    // The source age alone proves nothing here: unchanged run results keep the time of the first load.
    expect(current.freshness.outdated).toBeUndefined();
    expect(current.testCases[201].title).toBe('Aktualisierter CSV-Import');
    await expect(page.getByRole('button', { name: 'Refresh statistics' })).toBeEnabled();
  } finally { release(); server.azure().client.get = original; }
});
