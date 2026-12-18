// Renders (real level, wave director live):
//   shots/ai_debug_overview.png  — ?aidebug=1 nav grid / paths / cover / states over the market street
//   shots/ai_combat_fp.png       — first-person combat moment
//   shots/ai_arena_debug.png     — scripted test arena (off-map) with squads in cover / flanking
export default async function ({ open, log }) {
  const go = async (query, file, { cam = null, player = [0, 0, 4, 0], seconds = 14, arena = false } = {}) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const page = await open(query);
      try {
        const info = await page.evaluate(async ([cam, player, seconds, arena]) => {
          const kit = await import('/src/ai/testkit.js');
          const { THREE } = kit;
          const g = window.__game;
          window.__step(1);
          if (arena) {
            kit.combatArena(g); window.__step(1);
            g.ai.setWaves(false);
            g.ai.rebuildNav(new THREE.Box3(kit.P(-25, -0.5, -65), kit.P(25, 6, 65)));
            g.player.teleport(kit.P(0.6, 0, -1.2), 0, 0);
            for (let s = 0; s < 3; s++) {
              const sq = g.ai.createSquad();
              for (let k = 0; k < 3; k++) {
                const e = g.ai.spawnEnemy(kit.P(-9 + s * 9 + k * 1.6, 0, -42 - k), 0, sq);
                e.perception.inform(g.player.position, { instant: true });
              }
            }
          } else {
            g.player.teleport(new THREE.Vector3(player[0], player[1], player[2]), THREE.MathUtils.degToRad(player[3]), 0);
          }
          const n = Math.round(seconds * 60);
          for (let i = 0; i < n; i += 30) window.__step(30);
          if (cam) {
            const ox = arena ? kit.OX : 0;
            const c = g.camera; c.position.set(cam[0] + ox, cam[1], cam[2]);
            c.rotation.set(THREE.MathUtils.degToRad(cam[4]), THREE.MathUtils.degToRad(cam[3]), 0);
            for (const ch of c.children) ch.visible = false;
            c.updateMatrixWorld();
          }
          window.__render();
          const states = {}; for (const e of g.ai.enemies) states[e.state] = (states[e.state] ?? 0) + 1;
          return { wave: g.ai.wave, alive: g.ai.enemies.length, states, calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles };
        }, [cam, player, seconds, arena]);
        await page.screenshot({ path: file });
        log(file, JSON.stringify(info));
        await page.close();
        return;
      } catch (e) {
        log('retry', file, e.message.slice(0, 80));
        await page.close().catch(() => {});
      }
    }
  };
  await go('god&aidebug=1&seed=4', 'shots/ai_debug_overview.png', { cam: [0, 24, -12, 0, -60], player: [1, 0, -12, 0], seconds: 18 });
  await go('god&seed=4', 'shots/ai_combat_fp.png', { player: [1.5, 0, -12, 0], seconds: 17 });
  await go('noai&god&aidebug=1&seed=4', 'shots/ai_arena_debug.png', { cam: [0, 24, -6, 0, -68], seconds: 6, arena: true });
}
