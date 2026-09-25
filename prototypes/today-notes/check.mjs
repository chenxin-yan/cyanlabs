import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

if (!process.env.PLAYWRIGHT_MODULE) throw new Error('Set PLAYWRIGHT_MODULE to an existing playwright/index.mjs');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
console.log(`Chromium ${browser.version()}`);
// Served, not file://, so the bundled @font-face files load as they would for a viewer.
const base = process.env.PROTOTYPE_URL ?? 'http://127.0.0.1:4337/';
const at = query => new URL(`prototype.html?${query}`, base).href;
const errors = [];
let cases = 0;
try {
  for (const width of [1440, 1000, 768, 390, 320]) {
    for (const variant of ['A', 'B', 'C', 'D', 'E', 'F', 'G']) {
      const page = await browser.newPage({ viewport: { width, height: 950 } });
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(base).origin) errors.push(`Unexpected external request: ${request.url()}`);
      });
      const goto = async (query = '') => page.goto(at(`variant=${variant}${query}`));
      const noOverflow = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${variant}/${width}: horizontal overflow`);
      const chooseScenario = async scenario => {
        await page.getByRole('button', { name: 'States', exact: true }).click();
        await page.locator('#scenario').selectOption(scenario);
        await page.getByRole('button', { name: 'View selected state', exact: true }).click();
      };
      await goto();
      assert.deepEqual(await page.locator('.sidebar .nav button').allTextContents(), ['Tasks', 'Calendar', 'Mail', 'Notes', 'Sync1']);
      assert.equal(await page.locator('.sidebar [data-page="Today"]').count(), 1, 'Only OS, not a Today nav entry');
      await noOverflow();
      await page.screenshot({ path: `/tmp/os-today-notes-${variant}-${width}-today.png`, fullPage: true });
      const agendaBefore = await page.locator('.agenda').textContent();
      await page.locator('#outline').check();
      assert.equal(await page.locator('#outline').getAttribute('data-state'), 'checked');
      assert.equal(await page.locator('.agenda').textContent(), agendaBefore, 'Tasks do not complete Blocks');
      await page.getByRole('button', { name: 'States', exact: true }).click();
      await page.locator('#provider-state').selectOption('partial');
      await page.getByRole('button', { name: 'View selected state', exact: true }).click();
      if (variant === 'C') await page.locator('[data-action="schedule"]').click();
      assert(await page.locator('.calendar-warning').isVisible());
      assert.match(await page.locator('.calendar-warning').textContent(), /isn’t your complete day/);
      await page.locator('[data-action="capture"]:visible').first().click();
      assert.equal(await page.locator('#capture-destination').inputValue(), 'Tasks Inbox');
      await page.locator('#capture-text').fill('Synthetic capture');
      await page.locator('[data-capture-type="Note"]').click();
      assert.equal(await page.locator('[data-capture-type="Note"]').getAttribute('data-state'), 'on');
      assert.equal(await page.locator('#capture-text').inputValue(), 'Synthetic capture', 'Switching capture type keeps text');
      assert.equal(await page.locator('#capture-destination').inputValue(), 'Atlas / + inbox');
      await page.locator('#capture-destination').selectOption('Atlas / Projects / Field study');
      await page.locator('#capture-text').press('ArrowRight');
      assert.equal(new URL(page.url()).searchParams.get('variant'), variant);
      await page.getByRole('button', { name: 'Simulate Create', exact: true }).click();
      assert.match(await page.locator('#feedback').textContent(), /Nothing was created/);
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByRole('button', { name: 'Open Notes', exact: true }).click();
      await noOverflow();
      await page.locator('#notes-search').fill('Reading');
      assert.equal(await page.locator('#note-results .file').count(), 1, 'Notes search spans demo folders');
      assert.match(await page.locator('#note-results').textContent(), /Resources/);
      await page.locator('#notes-search').fill('');
      await page.locator('#note-results [data-note="Field notes"]').click();
      await noOverflow();
      assert.match(await page.locator('.save-label').textContent(), /Saved to Atlas.*index pending/);
      assert(await page.locator('[data-action="capture"]:visible').count() > 0, `${variant}/${width}: capture remains available in the editor`);
      await page.screenshot({ path: `/tmp/os-today-notes-${variant}-${width}-notes.png`, fullPage: true });
      await page.getByRole('button', { name: 'Source', exact: true }).click();
      await page.locator('#draft').fill('# My synthetic draft');
      await page.locator('#draft').press('ArrowRight');
      assert.equal(new URL(page.url()).searchParams.get('variant'), variant);
      assert.match(await page.locator('.save-label').textContent(), /Unsaved demo text/);
      for (const scenario of ['conflict', 'uncertain', 'offline', 'storage', 'fallback', 'accepted']) {
        await chooseScenario(scenario);
        assert.equal(await page.locator('#draft').inputValue(), '# My synthetic draft');
        assert.doesNotMatch(await page.locator('.save-label').textContent(), /Saved to Atlas/);
        if (scenario === 'uncertain') assert.match(await page.locator('.recovery').textContent(), /Do not retry automatically/);
        await noOverflow();
      }
      await page.getByRole('button', { name: 'Next variant', exact: true }).click();
      assert.notEqual(new URL(page.url()).searchParams.get('variant'), variant);
      assert.equal(await page.locator('#draft').inputValue(), '# My synthetic draft');
      await page.getByRole('button', { name: 'Previous variant', exact: true }).click();
      await page.locator('a[aria-label="OS home"]:visible').click();
      assert.equal(await page.locator('h1').textContent(), 'Today');
      await page.getByRole('button', { name: 'Open Notes', exact: true }).click();
      assert.equal(await page.locator('#draft').inputValue(), '# My synthetic draft');
      if (width < 761) {
        await page.getByRole('button', { name: 'Open menu', exact: true }).click();
        assert.deepEqual(await page.locator('#dialog .nav button').allTextContents(), ['Tasks', 'Calendar', 'Mail', 'Notes', 'Sync1']);
        await page.locator('#dialog .nav [data-page="Sync"]').click();
      } else await page.locator('.sidebar .nav [data-page="Sync"]').click();
      assert.match(await page.locator('main').textContent(), /Pending work: unknown/);
      assert(await page.locator('[data-action="capture"]:visible').count() > 0, `${variant}/${width}: capture remains available on other routes`);
      await noOverflow();
      console.log(`PASS ${variant}/${width}: navigation, explicit capture, Notes search, draft placement, simulated safety states, no overflow`);
      cases++;
      await page.close();
    }
  }
  for (const [colorScheme, query, mode, bg] of [['light', '', 'light', 'rgb(230, 233, 239)'], ['dark', '', 'dark', 'rgb(24, 24, 37)'], ['dark', '&theme=light', 'light', 'rgb(230, 233, 239)'], ['light', '&theme=dark', 'dark', 'rgb(24, 24, 37)']]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, colorScheme });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(at(`variant=A${query}`));
    assert.equal(await page.evaluate(() => document.body.dataset.mode), mode, `system ${colorScheme}${query}`);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), bg, 'Catppuccin secondary pane: Mantle');
    if (query) assert.equal(new URL(page.url()).searchParams.get('theme'), mode, 'override survives in the URL');
    if (!query) {
      await page.screenshot({ path: `/tmp/os-today-notes-A-${mode}-today.png` });
      await page.goto(at('variant=A&page=Notes&note=Field+notes'));
      await page.screenshot({ path: `/tmp/os-today-notes-A-${mode}-notes.png` });
    }
    await page.close();
  }
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    await page.goto(at('variant=D'));
    const fonts = await page.evaluate(() => ['body', 'h1', '.nav button', '.task-title'].map(s => getComputedStyle(document.querySelector(s)).fontFamily));
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).fontSize), '14px', 'D body is 14px');
    for (const font of fonts) assert.match(font, /^"JetBrains Mono"/, `D uses monospace everywhere: ${font}`);
    await page.goto(at('variant=D&page=Notes&note=Field+notes'));
    assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('.preview')).fontFamily), /^"JetBrains Mono"/);
    await page.close();
  }
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    page.on('pageerror', error => errors.push(error.message));
    const family = selector => page.evaluate(s => getComputedStyle(document.querySelector(s)).fontFamily, selector);
    await page.goto(at('variant=E'));
    await page.evaluate(() => document.fonts.ready);
    assert(await page.evaluate(() => document.fonts.check('14px "JetBrains Mono"') && document.fonts.check('14px Jost')), 'bundled fonts loaded');
    assert.deepEqual(await page.evaluate(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replaceAll('"', '')).sort()), ['JetBrains Mono', 'Jost']);
    for (const s of ['.nav button', '.task-meta', '.agenda-item time', '.crumb']) assert.match(await family(s), /^"JetBrains Mono"/, `E chrome is mono: ${s}`);
    for (const s of ['h1', '.task-title', '.event p']) assert.match(await family(s), /^Jost/, `E titles are Jost: ${s}`);
    await page.goto(at('variant=E&page=Notes&note=Field+notes'));
    assert.match(await family('.preview'), /^Jost/, 'E prose is Jost');
    assert.match(await family('.file strong'), /^Jost/);
    await page.close();
  }
  for (const [variant, sans, mono] of [
    ['F', ['.nav button', 'h1', '.task-title', '.event p', '.crumb', '.task-meta', '.agenda-item time', '.sub', '.count'], []],
    ['G', ['h1', '.task-title', '.event p'], ['.nav button', '.task-meta', '.agenda-item time', '.crumb']],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    page.on('pageerror', error => errors.push(error.message));
    const family = selector => page.evaluate(s => getComputedStyle(document.querySelector(s)).fontFamily, selector);
    await page.goto(at(`variant=${variant}`));
    await page.evaluate(() => document.fonts.ready);
    // Browsers fetch a face only when text uses it, so F loads JetBrains Mono only on Notes.
    assert(await page.evaluate(v => document.fonts.check('14px Figtree') && (v === 'F' || document.fonts.check('14px "JetBrains Mono"')), variant), `${variant}: bundled fonts loaded`);
    for (const s of sans) assert.match(await family(s), /^Figtree/, `${variant} sans: ${s}`);
    for (const s of mono) assert.match(await family(s), /^"JetBrains Mono"/, `${variant} mono: ${s}`);
    if (variant === 'F') {
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.task-meta')).fontVariantNumeric), 'tabular-nums');
      assert(Number(await page.evaluate(() => getComputedStyle(document.body).fontWeight)) >= 450, 'F body weight raised');
      await page.locator('[data-action="capture"]:visible').first().click();
      assert.match(await family('#capture-text'), /^Figtree/, 'F: Task capture is sans');
      await page.locator('[data-capture-type="Note"]').click();
      assert.match(await family('#capture-text'), /^"JetBrains Mono"/, 'F: Note capture is mono');
      await page.keyboard.press('Escape');
    }
    await page.goto(at(`variant=${variant}&page=Notes&note=Field+notes`));
    if (variant === 'F') for (const s of ['.path', '.save-label', '.file strong']) assert.match(await family(s), /^Figtree/, `F sans: ${s}`);
    await page.evaluate(() => document.fonts.ready);
    assert(await page.evaluate(() => document.fonts.check('14px "JetBrains Mono"')), `${variant}: JetBrains Mono loaded for the note body`);
    assert.match(await family('.doc h1'), /^Figtree/, `${variant}: note title is a sans heading`);
    for (const s of ['.preview', '.preview h3']) assert.match(await family(s), /^"JetBrains Mono"/, `${variant}: note body mono: ${s}`);
    await page.close();
  }
  console.log('PASS F/G typography: Figtree/JetBrains Mono role split; note bodies mono, titles sans');
  console.log('PASS D/E typography: D all mono at 14px; E mono chrome with Jost titles/prose; bundled OFL fonts load same-origin');
  console.log('PASS A appearance: follows system light/dark; explicit Light/Dark override wins');
  assert.deepEqual(errors, []);
  console.log(`${cases} variant/viewport cases passed; no page errors or external HTTP requests`);
} finally {
  await browser.close();
}
