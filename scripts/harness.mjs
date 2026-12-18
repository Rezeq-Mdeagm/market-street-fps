// Headless harness: Vite dev server + headless Chrome (SwiftShader WebGL). The game loop is stopped (?headless);
// scripts drive simulation with window.__step(n, dt, render) and grab frames.
// NOTE: SwiftShader is a CPU rasterizer — absolute FPS here is NOT representative of a GPU. Use renderer.info
// (draw calls / triangles) and JS update ms (game.perf) as the budget metrics.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function launch({ width = 1280, height = 720 } = {}) {
  const server = await createServer({ root, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  const port = server.httpServer.address().port;
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome', headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
  });
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  const ignore = /GPU stall due to ReadPixels|GL Driver Message|Automatic fallback to software WebGL/;
  async function open(query = '') {
    const page = await ctx.newPage();
    page.on('console', (m) => { if ((m.type() === "error" || m.type() === "warning") && !ignore.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack ?? ''}`));
    const q = new URLSearchParams(query); q.set('headless', '1');
    await page.goto(`http://127.0.0.1:${port}/?${q}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true || window.__fatal, null, { timeout: 180000 });
    return page;
  }
  async function close() { await browser.close(); await server.close(); }
  return { open, close, errors, port };
}

/** Step `n` frames (no render), then render one frame and save a PNG. */
export async function shot(page, file, { steps = 30, dt = 1 / 60, before } = {}) {
  if (before) await page.evaluate(before);
  await page.evaluate(([n, d]) => window.__step(n, d, true), [steps, dt]);
  const dataUrl = await page.evaluate(() => { window.__render(); return window.__game.renderer.domElement.toDataURL('image/png'); });
  const fs = await import('node:fs');
  // Composite canvas + DOM HUD via a page screenshot so HUD is visible too.
  await page.screenshot({ path: file });
  return { file, canvasBytes: dataUrl.length };
}
