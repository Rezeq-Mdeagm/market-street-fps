// Usage: node scripts/test.mjs tests/some.test.mjs [more...]
// Each test module: export default async function ({ open, shot, assert, log }) { ... }
import { launch, shot } from './harness.mjs';
import path from 'node:path';
const h = await launch();
let fails = 0;
for (const f of process.argv.slice(2)) {
  const mod = await import(path.resolve(f));
  const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT: ' + msg); };
  try { await mod.default({ open: h.open, shot, assert, log: (...a) => console.log(`  [${path.basename(f)}]`, ...a) }); console.log(`PASS ${f}`); }
  catch (e) { fails++; console.log(`FAIL ${f}: ${e.message}`); }
}
if (h.errors.length) { console.log('--- console errors/warnings ---'); for (const e of [...new Set(h.errors)].slice(0, 40)) console.log(e); }
await h.close();
process.exit(fails ? 1 : 0);
