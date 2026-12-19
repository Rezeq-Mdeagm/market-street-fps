import { createServer } from 'vite';
import { chromium } from 'playwright-core';
const server = await createServer({ root: '/home/claude/cod-fps', logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen(); const port = server.httpServer.address().port;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
const page = await (await b.newContext({ viewport: { width: 1500, height: 500 } })).newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
for (const m of process.argv.slice(2)) {
  await page.goto(`http://127.0.0.1:${port}/tools/viewer.html?m=${m}`);
  await page.waitForFunction(() => window.__done, null, { timeout: 120000 });
  await page.screenshot({ path: `/home/claude/cod-fps/shots/view_${m}.png` }); console.log('ok', m);
}
await b.close(); await server.close();
