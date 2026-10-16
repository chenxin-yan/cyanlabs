import assert from 'node:assert/strict';

// Use a caller-supplied installed Playwright and Nix Chromium; no browser download or system mutation.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(process.env.PREVIEW_URL || new URL('./recovery.html', import.meta.url).href);
  await page.locator('[data-action="reset"]').click();
  await page.locator('#text').fill('first');
  await page.locator('[data-action="save"]').click();
  await page.locator('#text').fill('newer');
  await page.locator('[data-action="ack"]').click();
  assert.equal(await page.locator('#text').inputValue(), 'newer');
  assert.equal(await page.locator('#saved').textContent(), 'first');
  await page.reload();
  assert.equal(await page.locator('#text').inputValue(), 'newer');
  await page.locator('[data-action="save"]').click();
  await page.reload();
  assert.match(await page.locator('#local').textContent(), /uncertain/);
  const scenarios = await page.locator('#tabs button').count();
  for (let i = 0; i < scenarios; i++) {
    await page.locator('#tabs button').nth(i).click();
    const count = await page.locator('#steps button').count();
    for (let j = 0; j < count; j++) await page.locator('#steps button').nth(j).click();
  }
  assert.equal(await page.locator('[data-action="review"], [data-action="resolveSaved"], [data-action="resolveSent"], [data-action="prepareRetry"]').count(), 0);
  await page.locator('[data-action="copy"]').click();
  await page.waitForFunction(() => /Text copied|Clipboard unavailable/.test(document.getElementById('notice').textContent));
  await page.locator('[data-action="storageFailure"]').click();
  assert.match(await page.locator('#notice').textContent(), /WARNING/);
  assert.deepEqual(errors, []);
  console.log(`PASS Chromium ${browser.version()}: all ${scenarios} walkthroughs, newer typing, local recovery, pending reload -> uncertain, storage-failure disclosure; no page errors.`);
} finally { await browser.close(); }
