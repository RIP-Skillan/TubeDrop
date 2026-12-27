import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createApp } from '../server.js';

const server = createApp();
const browser = await chromium.launch();
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  await mkdir('test-results', { recursive: true });
  await page.goto(origin);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: 'test-results/home-' + width + '.png', fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await page.click('#submit');
  assert.match(await page.textContent('#notice'), /Paste/);
  await page.fill('#url', 'example.org');
  await page.click('#submit');
  await page.waitForSelector('#notice:not(:empty)');
  assert.match(await page.textContent('#notice'), /YouTube/);
  await page.click('#clear');
  await page.click('#sample');
  await page.waitForSelector('#picker[open]');
  assert.equal(await page.inputValue('#format'), 'mp4');
  await page.click('[data-kind="silent"]');
  await page.selectOption('#format', 'webm');
  await page.selectOption('#quality', { label: '360p' });
  await page.click('[data-kind="audio"]');
  await page.click('#network summary');
  assert.match(await page.textContent('#stats'), /Local sample/);
  await page.screenshot({ path: 'test-results/picker.png' });
  const waiting = page.waitForEvent('download');
  await page.click('#download');
  const file = await waiting;
  assert.match(file.suggestedFilename(), /\.mp3$/i);
  assert.equal(await file.failure(), null);
  // Exercise a writable destination without opening an OS save dialog in CI.
  await page.addInitScript(() => {
    window.testParts = [];
    window.showSaveFilePicker = async ({ suggestedName }) => ({
      name: suggestedName,
      createWritable: async () => ({
        write: async data => window.testParts.push(data.byteLength),
        close: async () => { window.committed = true; },
        abort: async () => { window.committed = false; },
      }),
    });
  });
  await page.reload();
  await page.click('#sample');
  await page.check('#parts');
  await page.click('#download');
  await page.waitForFunction(() => window.committed === true);
  const sizes = await page.evaluate(() => window.testParts);
  assert.ok(sizes.length > 1 && sizes.every(n => n > 0 && n <= 65536));
  await page.waitForSelector('#download:enabled');
  await page.keyboard.press('Escape');
  await page.click('header [data-source]');
  const zip = page.waitForEvent('download');
  await page.click('#source a[download]');
  assert.equal(await (await zip).failure(), null);

  // Serve the real UI at a simulated hosted origin. Keep all traffic on loopback.
  const id = 'a_23-567890';
  let lookups = 0;
  await page.route('https://tubedrop.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/inspect') {
      lookups++;
      return route.fulfill({ status: 403, json: {
        error: 'Verification required', code: 'youtube_verification', videoId: id, stage: 'lookup',
      } });
    }
    return route.fulfill({ response: await page.request.get(origin + path) });
  });
  await page.goto('https://tubedrop.test/');
  await page.fill('#url', 'https://youtu.be/' + id + '?list=private');
  await page.click('#submit');
  const local = page.locator('#notice [data-local]');
  await local.waitFor();
  assert.equal(await local.getAttribute('href'), 'http://127.0.0.1:3000/#video=' + id);
  assert.equal(lookups, 1);
  await page.click('#clear');
  assert.equal(await local.count(), 0);
  await page.route(origin + '/api/inspect', route => { lookups++; return route.abort(); });
  await page.goto(origin + '/#video=' + id);
  assert.equal(await page.inputValue('#url'), 'https://www.youtube.com/watch?v=' + id);
  assert.equal(page.url(), origin + '/');
  assert.equal(lookups, 1);
  assert.deepEqual(errors, []);
  console.log('Browser checks passed');
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections();
}
