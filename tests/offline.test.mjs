// After one online visit the page and engine must work offline (service worker cache).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { serve } from './helpers/server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

test('works offline after the first visit', async () => {
  const srv = await serve();
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(srv.url + '/');
    await page.waitForFunction(async () => {
      const reg = await navigator.serviceWorker.ready;
      const keys = await caches.keys();
      if (!reg.active || keys.length === 0) return false;
      const c = await caches.open(keys[0]);
      return (await c.keys()).some((r) => r.url.endsWith('.data'));
    }, null, { timeout: 60000 });
    await ctx.setOffline(true);
    const img = fs.readFileSync(path.join(FIX, 'real/3-720.jpg')).toString('base64');
    await page.goto(`${srv.url}/#img=${img}`);
    await page.reload();
    await page.waitForFunction(() => document.body.dataset.state === 'done', null, { timeout: 30000 });
    const last = await page.evaluate(() => window.__omok.last);
    assert.equal(last.status, 'ok');
  } finally {
    await browser.close();
    srv.close();
  }
});

test('the manifest and its icons are served', async () => {
  const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
  const m = JSON.parse(fs.readFileSync(path.join(web, 'manifest.webmanifest'), 'utf8'));
  assert.equal(m.lang, 'ko');
  for (const icon of m.icons) assert.ok(fs.existsSync(path.join(web, icon.src)), icon.src);
});
