import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

if (!process.env.PLAYWRIGHT_MODULE) throw new Error('Set PLAYWRIGHT_MODULE to an existing playwright/index.mjs');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
console.log(`Chromium ${browser.version()}`);
const errors = [];
let cases = 0;
try {
  for (const width of [1440, 390, 320]) {
    for (const variant of ['A', 'B', 'C']) {
      const page = await browser.newPage({ viewport: { width, height: 950 } });
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        if (/^https?:/.test(request.url())) errors.push(`Unexpected external request: ${request.url()}`);
      });
      await page.goto(new URL(`./prototype.html?variant=${variant}`, import.meta.url).href);
      assert.equal(await page.locator('h1').textContent(), 'Today');
      if (variant === 'A') {
        assert.equal(await page.locator('.global .nav [data-page="Today"]').count(), 0, 'Today is not a sidebar destination');
        await page.getByRole('button', { name: 'Open Notes', exact: true }).click();
        await page.locator('a[aria-label="OS home"]:visible').click();
        assert.equal(await page.locator('h1').textContent(), 'Today');
        if (width < 760) {
          await page.getByRole('button', { name: 'Menu', exact: true }).click();
          assert.deepEqual(await page.locator('#dialog .nav button').allTextContents(), ['Tasks', 'Calendar', 'Mail', 'Notes', 'Sync']);
          await page.locator('#dialog a[aria-label="OS home"]').click();
          assert.equal(await page.locator('#dialog').evaluate(dialog => dialog.open), false);
        }
      }
      await page.locator('#outline').check();
      assert.equal(await page.locator('.agenda-item').count(), 3);
      const noOverflow = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${variant}/${width}: horizontal overflow`);
      await noOverflow();
      await page.locator('button[data-action="capture"]:visible').first().click();
      assert.match(await page.locator('#capture-destination').textContent(), /Tasks Inbox/);
      await page.locator('#capture-text').fill('Synthetic draft');
      await page.locator('#capture-type').selectOption('Note');
      assert.match(await page.locator('#capture-destination').textContent(), /Atlas/);
      await page.locator('#capture-text').press('ArrowRight');
      assert.equal(new URL(page.url()).searchParams.get('variant'), variant);
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByRole('button', { name: 'Open Notes', exact: true }).click();
      await noOverflow();
      await page.locator('#notes-search').fill('Field');
      assert.equal(await page.locator('.note-row').count(), 1);
      await page.getByRole('button', { name: 'Field notes.md', exact: true }).click();
      await page.getByRole('button', { name: 'Source', exact: true }).click();
      await page.locator('#draft').fill('# My synthetic draft');
      await page.locator('#draft').press('ArrowRight');
      assert.equal(new URL(page.url()).searchParams.get('variant'), variant);
      for (const scenario of ['conflict', 'uncertain', 'offline', 'storage', 'fallback', 'accepted']) {
        await page.locator('#scenario').selectOption(scenario);
        assert.equal(await page.locator('#draft').inputValue(), '# My synthetic draft');
        await noOverflow();
      }
      await page.getByRole('button', { name: 'Next variant', exact: true }).click();
      assert.notEqual(new URL(page.url()).searchParams.get('variant'), variant);
      assert.equal(await page.locator('#draft').inputValue(), '# My synthetic draft');
      await page.getByRole('button', { name: 'Previous variant', exact: true }).click();
      await page.getByRole('button', { name: 'Back to folder', exact: true }).click();
      await page.getByRole('button', { name: 'Field notes.md', exact: true }).click();
      assert.equal(await page.locator('#draft').inputValue(), '# My synthetic draft');
      await page.locator('button[data-page="Sync"]:visible').first().click();
      assert.match(await page.locator('main').textContent(), /Pending work: unknown/);
      await noOverflow();
      if (width < 760) {
        await page.locator('button[data-action="modules"]:visible').first().click();
        await page.locator('#dialog button[data-page="Mail"]').click();
        assert.equal(await page.locator('h1').textContent(), 'Mail');
        assert.equal(await page.locator('#module-search').getAttribute('placeholder'), 'Only Mail; no global search');
      }
      await page.goto(new URL(`./prototype.html?variant=${variant}&page=Notes&note=Field+notes`, import.meta.url).href);
      await noOverflow();
      await page.screenshot({ path: `/tmp/os-navigation-${variant}-${width}-notes.png`, fullPage: true });
      await page.goto(new URL(`./prototype.html?variant=${variant}`, import.meta.url).href);
      await page.screenshot({ path: `/tmp/os-navigation-${variant}-${width}-today.png`, fullPage: true });
      console.log(`PASS ${variant} at ${width}px: navigation, capture, scoped search, draft placement, state scenarios, no overflow`);
      cases++;
      await page.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log(`${cases} variant/viewport cases passed; no page errors or external HTTP requests`);
} finally {
  await browser.close();
}
