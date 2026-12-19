// dev probe (not a test): ASCII side silhouette (z right = forward? no: z increases to the right; muzzle at left) of each real gun
export default async function ({ open, log }) {
  const page = await open('noai');
  const FLIP = { ar: 1, smg: 1, sniper: 1, pistol: 1, revolver: 1, shotgun: 0, lmg: 0 };
  const ids = (process.env.IDS ?? 'ar,smg,shotgun,sniper,lmg,pistol,revolver').split(',');
  for (const id of ids) {
    const cell = id === 'pistol' || id === 'revolver' ? 0.003 : 0.006;
    const r = await page.evaluate(async ([id, flip, cell, top]) => {
      const g = window.__game, T = g.weapons._THREE;
      const gl = await g.assets.gltf(`models/${id}.glb`);
      const root = gl.scene.clone(); if (flip) root.rotation.y = Math.PI; root.updateMatrixWorld(true);
      const v = new T.Vector3(); const occ = new Map(); let zmin = 1e9, zmax = -1e9, ymin = 1e9, ymax = -1e9;
      const tri = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
      root.traverse((o) => {
        if (!o.isMesh) return;
        const p = o.geometry.attributes.position, idx = o.geometry.index;
        const n = idx ? idx.count : p.count;
        for (let i = 0; i < n; i += 3) {
          for (let k = 0; k < 3; k++) tri[k].fromBufferAttribute(p, idx ? idx.getX(i + k) : i + k).applyMatrix4(o.matrixWorld);
          const N = Math.min(60, Math.max(2, Math.ceil(Math.max(tri[0].distanceTo(tri[1]), tri[1].distanceTo(tri[2]), tri[0].distanceTo(tri[2])) / cell * 1.5)));
          for (let s = 0; s <= N; s++) for (let t = 0; s + t <= N; t++) { // sample triangle
            v.copy(tri[0]).multiplyScalar(1 - (s + t) / N).addScaledVector(tri[1], s / N).addScaledVector(tri[2], t / N);
            const a = top ? v.x : v.y;
            const key = Math.round(v.z / cell) + ',' + Math.round(a / cell); occ.set(key, (occ.get(key) ?? 0) + 1);
            zmin = Math.min(zmin, v.z); zmax = Math.max(zmax, v.z); ymin = Math.min(ymin, a); ymax = Math.max(ymax, a);
          }
        }
      });
      const z0 = Math.round(zmin / cell), z1 = Math.round(zmax / cell), y0 = Math.round(ymin / cell), y1 = Math.round(ymax / cell);
      const lines = [];
      for (let y = y1; y >= y0; y--) { let s = ''; for (let z = z0; z <= z1; z++) s += occ.get(z + ',' + y) ? '#' : (y === 0 ? '-' : (z === 0 ? '|' : ' ')); lines.push((y * cell).toFixed(3).padStart(7) + ' ' + s); }
      let ruler = '        '; for (let z = z0; z <= z1; z++) ruler += (z % 10 === 0) ? '+' : ' ';
      return `zmin ${zmin.toFixed(3)} zmax ${zmax.toFixed(3)} cell ${cell} (+ every ${(cell * 10).toFixed(2)} m, z=0 at |)\n` + lines.join('\n') + '\n' + ruler;
    }, [id, FLIP[id], cell, !!process.env.TOP]);
    log(`== ${id}\n${r}`);
  }
}
