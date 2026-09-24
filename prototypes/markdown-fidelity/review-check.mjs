import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
const failures = [];
const A = 'Projects/Field notebook.md', B = 'Topic.md';
const cases = {
  async 'held response after switching preserves newer retained text'(page) {
    await page.check('#hold');
    await append(page, '\nsubmitted'); await page.click('#save');
    await page.selectOption('#files', B); await page.selectOption('#files', A);
    await append(page, '\nDISTINCTIVE NEWER TEXT');
    const expected = await page.evaluate(() => window.spike.state.draft);
    await page.selectOption('#files', B); await page.click('#release');
    await page.selectOption('#files', A);
    assert.equal(await page.evaluate(() => window.spike.state.draft), expected);
    await page.reload(); await page.waitForFunction(() => !!window.spike);
    assert.equal(await page.evaluate(() => window.spike.state.draft), expected);
  },
  async 'late acknowledgement keeps editor and new accepted base aligned'(page) {
    await page.check('#hold'); await append(page, '\nsubmitted'); await page.click('#save');
    await page.click('#external'); await page.click('#release');
    const accepted = await page.evaluate(() => window.spike.hub.files[window.spike.state.path].text);
    assert.equal(await page.evaluate(() => window.spike.view.state.sliceDoc()), accepted);
    await page.uncheck('#hold'); await append(page, '\nmore typing'); await page.click('#save');
    await page.waitForFunction(() => !window.spike.state.pending);
    assert.equal(await page.evaluate(() => window.spike.hub.files[window.spike.state.path].text), accepted + '\nmore typing');
  },
  async 'Resume after a known rejection aligns a clean editor with current state'(page) {
    await page.selectOption('#response', 'reject'); await append(page, '\nrejected'); await page.click('#save');
    await page.waitForFunction(() => window.spike.state.pause === 'rejected');
    await page.evaluate(() => {
      const view = window.spike.view;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: window.spike.state.base.text } });
    });
    await page.click('#external'); await page.click('#resume');
    assert.equal(await page.evaluate(() => window.spike.view.state.sliceDoc()), await page.evaluate(() => window.spike.state.draft));
  },
};
async function append(page, text) {
  await page.evaluate(text => { const view = window.spike.view; view.dispatch({ changes: { from: view.state.doc.length, insert: text } }); }, text);
}
try {
  for (const [name, run] of Object.entries(cases)) {
    const context = await browser.newContext(), page = await context.newPage();
    try {
      await page.goto('http://127.0.0.1:4317/'); await page.waitForFunction(() => !!window.spike);
      await run(page); console.log('PASS ' + name);
    } catch (error) { failures.push(name); console.error('FAIL ' + name + '\n' + error.message); }
    finally { await context.close(); }
  }
} finally { await browser.close(); }
assert.deepEqual(failures, []);
