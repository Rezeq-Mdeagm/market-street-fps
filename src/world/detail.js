import * as THREE from 'three';
import { mk, compose, UNIT_BOX, Kit, Face } from './kit.js';
import { K, CYL, ICO, cached, at, AWNING } from './props.js';
import { cable, atlasPlane } from './buildings.js';
import { BUILDINGS, ALLEYS, ROAD_HALF, KERB_H, GROUND_H, STOREY_H, BACK_X, buildingHeight } from './layout.js';

// ULTRA-tier set dressing (built only when perf.quality === 'ultra'): weathering decals on every facade, bullet pocks,
// exposed brick, cracked render, conduit runs, wet ground (puddles with real low roughness), oil stains, sand drifts,
// cracked kerbs, extra litter, rooftop silhouette clutter and lamp wiring. Visual only: no colliders, no gameplay impact.

function softTex(kind) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), img = g.createImageData(128, 128);
  let seed = kind.length * 977;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const blobs = Array.from({ length: 7 }, () => [rnd() * 0.5 - 0.25, rnd() * 0.5 - 0.25, 0.12 + rnd() * 0.2]);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const u = x / 127 - 0.5, v = y / 127 - 0.5;
    let a;
    if (kind === 'streak') {
      // vertical run: strong at top, ragged fingers fading downward
      const col = Math.abs(Math.sin(u * 37.0 + Math.sin(u * 11.0) * 2.0)) * 0.6 + 0.4;
      const edge = 1 - THREE.MathUtils.smoothstep(Math.abs(u), 0.25, 0.5);
      a = edge * Math.pow(1 - (v + 0.5), 1.6) * col;
    } else if (kind === 'grime') {
      a = Math.pow(v + 0.5, 2.2) * (0.75 + 0.25 * Math.sin(u * 23.0) * Math.sin(u * 7.0));
    } else {
      // irregular soft blob (puddle / stain): union of offset circles with noisy edge
      let d = 1e9;
      for (const [bx, by, br] of blobs) d = Math.min(d, Math.hypot(u - bx * 0.6, v - by * 0.6) - br);
      d += (Math.sin(u * 41 + v * 13) + Math.sin(v * 37 - u * 9)) * 0.012;
      a = 1 - THREE.MathUtils.smoothstep(d, -0.02, kind === 'puddle' ? 0.015 : 0.06);
      if (kind === 'stain') a *= 0.65 + 0.35 * Math.sin(u * 19) * Math.sin(v * 23);
    }
    const i = (y * 128 + x) * 4, val = Math.round(THREE.MathUtils.clamp(a, 0, 1) * 255);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = val; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; return t;
}
function decalMat(name, color, { tex, opacity = 1, roughness = 0.85, metalness = 0, env = 1, offset = -2 } = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, transparent: true, opacity, depthWrite: false, alphaMap: tex ?? null, envMapIntensity: env, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset });
  m.name = 'map:' + name; return m;
}

export function buildDetail(kit, ctx) {
  const r = kit.rng;
  const blob = softTex('stain'), pud = softTex('puddle'), streak = softTex('streak'), grime = softTex('grime');
  const M = {
    puddle: decalMat('puddle', 0x22262a, { tex: pud, opacity: 0.92, roughness: 0.02, metalness: 0.15, env: 2.4, offset: -4 }),
    damp: decalMat('damp', 0x231f1a, { tex: blob, opacity: 0.55, roughness: 0.35, offset: -3 }),
    oil: decalMat('oil', 0x0d0c0b, { tex: blob, opacity: 0.7, roughness: 0.25, env: 1.2, offset: -3 }),
    streak: decalMat('streak', 0x2e261d, { tex: streak, opacity: 0.85 }),
    rust: decalMat('rust', 0x5e2f14, { tex: streak, opacity: 0.9 }),
    grime: decalMat('grime', 0x241d15, { tex: grime, opacity: 0.8 }),
    fade: decalMat('fade', 0xf3ead8, { tex: blob, opacity: 0.18, roughness: 1 }),
    crack: decalMat('crack', 0x4a3f33, { opacity: 0.75 }),
  };
  const PLANE = new THREE.PlaneGeometry(1, 1);
  const FLAT = cached('flatPlane', () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const wallDecal = (F, mat, u, v, w, h, off = 0.006, rot = 0) => kit.ownGeo(PLANE, mat, F.mat([u, v, off], [0, 0, rot], [w, h, 1]));
  const groundDecal = (mat, x, y, z, sx, sz, yaw = r() * 6) => kit.ownGeo(FLAT, mat, compose([x, y, z], [0, yaw, 0], [sx, 1, sz]));

  // ------------------------------------------------------------- facades: grime, streaks, fade, cracks, pocks, brick, conduit, posters
  const POCK = cached('pock', () => new THREE.CylinderGeometry(0.045, 0.025, 0.02, 7).rotateX(Math.PI / 2));
  const CHIP = cached('chip', () => new THREE.CylinderGeometry(0.11, 0.08, 0.012, 7).rotateX(Math.PI / 2));
  const pockK = mk('plaster_painted', { color: 0x2b2721 }), chipK = mk('plaster', {});
  const faces = [...ctx.facades.map((f) => ({ F: f.F, L: f.L, H: f.H, B: f.B, street: true })), ...ctx.backFaces.map((f) => ({ F: f.BF, L: f.L, H: buildingHeight(f.B), B: f.B }))];
  const byFace = new Map();
  for (const m of kit.marks) { if (!byFace.has(m.F)) byFace.set(m.F, []); byFace.get(m.F).push(m); }
  for (const fc of faces) {
    const { F, L, H } = fc;
    const holes = byFace.get(F) ?? [];
    // solid wall test: outside every window/AC rect, and street ground floors only on the fascia band (openings below)
    const solid = (u, v, pad = 0.12) => {
      if (u < 0.08 || u > L - 0.08 || v > H - 0.1) return false;
      if (fc.street && v < GROUND_H && (v < 3.25 || v > 3.85) && !(fc.B.enter && v < 0.8)) return false;
      if (fc.street && v > 3.15 && v < 3.95) return false; // shop signs
      for (const h of holes) if (u > h.u0 - pad && u < h.u1 + pad && v > h.v0 - pad - 0.1 && v < h.v1 + pad + 0.25) return false;
      return true;
    };
    wallDecal(F, M.grime, L / 2, 0.55, L, 1.1, 0.05);                          // rising damp / kick grime at the base
    for (let i = 0; i < 3; i++) wallDecal(F, M.fade, 1 + r() * (L - 2), GROUND_H + 1 + r() * (H - GROUND_H - 1.5), 2 + r() * 3, 1.5 + r() * 2.5, 0.004);
    // parapet run-off streaks from the cornice
    for (let u = 0.6 + r(); u < L - 0.5; u += 1.2 + r() * 2.5) wallDecal(F, M.streak, u, H - 0.9 - r() * 0.6, 0.25 + r() * 0.35, 1.2 + r() * 1.8, 0.005);
    // cracked render: zig-zag from random points
    for (let k = 0; k < 2 + Math.floor(r() * 3); k++) {
      let u = 0.5 + r() * (L - 1), v = GROUND_H + r() * (H - GROUND_H - 0.5), a = -Math.PI / 2 + (r() - 0.5) * 1.6;
      for (let s = 0; s < 5; s++) { const l = 0.15 + r() * 0.35; a += (r() - 0.5) * 1.2; const nu = u + Math.cos(a) * l, nv = v + Math.sin(a) * l; wallDecal(F, M.crack, (u + nu) / 2, (v + nv) / 2, l, 0.008 + r() * 0.006, 0.006, a); u = nu; v = nv; }
    }
    // bullet pocks: clustered bursts (firefight history), mostly street side, low on the walls
    const bursts = fc.street ? 4 + Math.floor(r() * 4) : 1 + Math.floor(r() * 2);
    for (let b = 0; b < bursts; b++) {
      const cu = 0.5 + r() * (L - 1), cv = (fc.street ? GROUND_H : 0.8) + r() * 4.5, n = 6 + Math.floor(r() * 14), spread = 0.3 + r() * 0.9;
      for (let i = 0; i < n; i++) {
        const u = cu + (r() - 0.5) * spread * 2, v = cv + (r() - 0.5) * spread;
        if (v < 0.2 || !solid(u, v)) continue;
        if (r() < 0.35) kit.geo(CHIP, chipK, F.mat([u, v, 0.004], [0, 0, r() * 6], [0.6 + r() * 0.8, 0.6 + r() * 0.8, 1]), { shadow: false });
        kit.geo(POCK, pockK, F.mat([u, v, 0.006], [0, 0, r() * 6], [0.6 + r() * 0.7, 0.6 + r() * 0.7, 1]), { shadow: false });
      }
    }
    // chipped plaster exposing brick: corners and the base
    for (let k = 0; k < 3 + Math.floor(r() * 3); k++) {
      const corner = r() < 0.5, u = corner ? (r() < 0.5 ? 0.05 + r() * 0.4 : L - 0.05 - r() * 0.4 - 0.6) : 0.5 + r() * (L - 1.5);
      const v = (!fc.street && r() < 0.5) ? 0.5 + r() * 1.5 : GROUND_H + 0.3 + r() * (H - GROUND_H - 1.3);
      const w = 0.4 + r() * 0.9, h = 0.3 + r() * 0.6;
      if (solid(u, v) && solid(u + w, v) && solid(u, v + h) && solid(u + w, v + h) && solid(u + w / 2, v + h / 2)) brickPatch(kit, r, F, u, v, w, h);
    }
    // conduit run: vertical grey PVC + horizontal leg with clips and a junction box
    if (r() < 0.8) {
      const cu = r() < 0.5 ? 0.45 + r() * 0.3 : L - 0.45 - r() * 0.3, top = Math.min(H - 0.4, GROUND_H + STOREY_H + 0.5);
      const pk = mk('plastic', { color: 0x8c8a82 });
      kit.fgeo(F, CYL(0.022, 0.022, top - 0.3, 6), pk, [cu, 0.3 + (top - 0.3) / 2, 0.035], [0, 0, 0], [1, 1, 1], { shadow: false });
      const hv = GROUND_H + 0.35, u2 = cu < L / 2 ? Math.min(L - 0.5, cu + 2 + r() * 4) : Math.max(0.5, cu - 2 - r() * 4);
      kit.fgeo(F, CYL(0.02, 0.02, Math.abs(u2 - cu), 6), pk, [(cu + u2) / 2, hv, 0.035], [0, 0, Math.PI / 2], [1, 1, 1], { shadow: false });
      for (let v = 0.8; v < top; v += 0.9) kit.fbox(F, cu - 0.03, cu + 0.03, v, v + 0.02, 0, 0.06, K.metal, { shadow: false });
      kit.fbox(F, cu - 0.12, cu + 0.12, 1.45, 1.75, 0, 0.1, mk('plastic', { color: 0x9a978c }));
    }
    // posters & graffiti at street level
    if (fc.street) for (let k = 0; k < 2; k++) if (r() < 0.6) kit.ownGeo(atlasPlane(ctx.atlas, r() < 0.5 ? 18 : 19), ctx.atlas.material, F.mat([0.8 + r() * (L - 1.6), 1.4 + r() * 0.8, 0.012], [0, 0, (r() - 0.5) * 0.04], [1.2 + r() * 0.8, 0.35 + r() * 0.2, 1]));
  }
  // streaks under every window sill and rust runs under AC units
  for (const m of kit.marks) {
    if (m.ac) { wallDecal(m.F, M.rust, (m.u0 + m.u1) / 2 + (r() - 0.5) * 0.3, m.v0 - 0.6, 0.18, 1.2, 0.005); continue; }
    if (r() < 0.85) wallDecal(m.F, M.streak, (m.u0 + m.u1) / 2, m.v0 - 0.55 - r() * 0.2, (m.u1 - m.u0) * (0.7 + r() * 0.4), 0.9 + r() * 0.8, 0.005);
    // broken pane: dark jagged hole decal on a few windows
    if (!m.flat && r() < 0.12) wallDecal(m.F, M.oil, (m.u0 + m.u1) / 2 + (r() - 0.5) * 0.2, (m.v0 + m.v1) / 2, 0.35, 0.45, -0.16);
  }

  // ------------------------------------------------------------- ground: puddles + damp rings, oil, sand drifts, cracked kerbs, litter
  for (let i = 0; i < 30; i++) {
    const x = (r() - 0.5) * 7.6, z = -58 + r() * 116, s = 1.0 + r() * 2.4;
    groundDecal(M.damp, x, 0.018, z, s * 1.6, s * 1.25);
    groundDecal(M.puddle, x, 0.02, z, s, s * (0.5 + r() * 0.5));
  }
  for (const A of ALLEYS) for (let i = 0; i < 2; i++) { const x = A.s * (10 + r() * 8), z = (A.z0 + A.z1) / 2 + (r() - 0.5) * 1.5, s = 0.8 + r(); groundDecal(M.damp, x, KERB_H + 0.012, z, s * 1.7, s * 1.3); groundDecal(M.puddle, x, KERB_H + 0.014, z, s, s * 0.6); }
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const z = -58 + r() * 116, sz = 1 + r() * 2; groundDecal(M.damp, s * (BACK_X + 2), KERB_H + 0.012, z, 3, sz * 1.5); groundDecal(M.puddle, s * (BACK_X + 2 + (r() - 0.5)), KERB_H + 0.014, z, 1.2 + r(), sz); }
  for (let i = 0; i < 26; i++) groundDecal(M.oil, (r() - 0.5) * 8, 0.016, -58 + r() * 116, 0.4 + r() * 1.4, 0.3 + r() * 1.0);
  for (const s of [-1, 1]) for (let i = 0; i < 18; i++) groundDecal(M.damp, s * (ROAD_HALF - 0.2), 0.017, -58 + r() * 116, 0.5, 1 + r() * 3, 0); // wet gutter edges
  // sand / gravel drifts banked against the kerb faces
  const WEDGE = cached('wedge', () => { const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(0.55, 0); sh.quadraticCurveTo(0.12, 0.03, 0, 0.11); sh.closePath(); const g = new THREE.ExtrudeGeometry(sh, { depth: 1, bevelEnabled: false, curveSegments: 4 }); g.translate(0, 0, -0.5); return g; });
  for (const s of [-1, 1]) for (let z = -60; z < 60; z += 2 + r() * 5) {
    const len = 1.2 + r() * 3.5;
    kit.geo(WEDGE, mk('dirt'), compose([s * ROAD_HALF, 0, z], [0, s > 0 ? Math.PI : 0, 0], [0.6 + r() * 0.8, 0.5 + r() * 0.9, len]), { shadow: false, chunk: Kit.chunkOf(z) });
    for (let k = 0; k < 5; k++) kit.geo(ICO(0.025 + r() * 0.03, 0), K.rubble, compose([s * (ROAD_HALF - 0.1 - r() * 0.5), 0.015, z + (r() - 0.5) * len], [r() * 3, r() * 3, 0], [1, 0.6, 1]), { shadow: false, chunk: Kit.chunkOf(z) });
  }
  // cracked / broken kerb stones: crack line + spalled chunk lying in the gutter
  for (let i = 0; i < 22; i++) {
    const s = r() < 0.5 ? -1 : 1, z = -60 + r() * 120;
    kit.ownGeo(FLAT, M.crack, compose([s * (ROAD_HALF + 0.12), KERB_H + 0.026, z], [0, (r() - 0.5) * 0.8, 0], [0.26, 1, 0.012]));
    if (r() < 0.6) kit.geo(UNIT_BOX, K.trim, compose([s * (ROAD_HALF - 0.15), 0.04, z + 0.2], [r() * 0.4, r() * 3, r() * 0.4], [0.16, 0.08, 0.12]), { shadow: false, chunk: Kit.chunkOf(z) });
  }
  // extra litter: crumpled plastic bags, cups, paper drifts
  const BAG = cached('plasticBag', () => { const g = new THREE.IcosahedronGeometry(0.09, 1); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.6 + Math.abs(Math.sin(i * 12.9898) * 0.6); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.5, p.getZ(i) * k); } g.computeVertexNormals(); return g; });
  for (let i = 0; i < 160; i++) {
    const side = r(), x = side < 0.6 ? (r() - 0.5) * 8.6 : (r() < 0.5 ? -1 : 1) * (ROAD_HALF + 0.3 + r() * 3.2), y = Math.abs(x) < ROAD_HALF ? 0 : KERB_H, z = -59 + r() * 118, c = Kit.chunkOf(z);
    const k = r();
    if (k < 0.4) kit.geo(BAG, mk('plastic', { color: r.pick([0xe8e6e0, 0x3a5a8a, 0x2a2a2a, 0xb03a2a]) }), compose([x, y + 0.03, z], [0, r() * 6, 0], [1, 1, 1]), { shadow: false, chunk: c });
    else if (k < 0.6) kit.geo(CYL(0.035, 0.028, 0.09, 8), mk('plastic', { color: 0xe8e6e0 }), compose([x, y + 0.035, z], [0, r() * 6, Math.PI / 2], [1, 1, 1]), { shadow: false, chunk: c });
    else kit.geo(cached('paperCrumple', () => new THREE.IcosahedronGeometry(0.05, 0)), K.paper, compose([x, y + 0.03, z], [r() * 3, r() * 3, 0], [1, 0.7, 1.2]), { shadow: false, chunk: c });
  }

  // ------------------------------------------------------------- roofline silhouette + lamp wiring
  for (const B of BUILDINGS) {
    const H = buildingHeight(B), s = B.s, L = B.z1 - B.z0;
    for (let k = 0; k < 2 + Math.floor(r() * 3); k++) {           // rebar stubs at parapet corners/columns
      const x = s * (B.fx + 0.15 + (r() < 0.5 ? 0 : 11.6)), z = B.z0 + 0.2 + r() * (L - 0.4), top = H + 1.0;
      for (let j = 0; j < 3; j++) kit.geo(CYL(0.01, 0.01, 0.5 + r() * 0.9, 4), K.rust, compose([x + (r() - 0.5) * 0.15, top + 0.3, z + (r() - 0.5) * 0.15], [(r() - 0.5) * 0.4, 0, (r() - 0.5) * 0.4]), { shadow: false });
    }
    if (r() < 0.7) { // tall antenna with guy wires
      const x = s * (B.fx + 2 + r() * 7), z = B.z0 + 1 + r() * (L - 2), h = 3 + r() * 3;
      kit.geo(CYL(0.025, 0.03, h, 5), K.metal, compose([x, H + h / 2, z]));
      for (let k = 0; k < 4; k++) kit.box(x, H + h - 0.3 - k * 0.35, z, 0.02, 0.02, 1.2 - k * 0.2, K.metal, { rotY: r() * 3, shadow: false });
      for (const [dx, dz] of [[1.5, 0], [-1.5, 0.6], [0, -1.5]]) cable(kit, new THREE.Vector3(x, H + h * 0.7, z), new THREE.Vector3(x + dx, H + 0.1, z + dz), 0.02, 0.004, { shadow: false });
    }
    if (r() < 0.6) { // rooftop laundry across the roof
      const a = new THREE.Vector3(s * (B.fx + 1.5), H + 1.7, B.z0 + 1 + r() * (L - 2)), b = new THREE.Vector3(s * (BACK_X - 1.5), H + 1.6, B.z0 + 1 + r() * (L - 2));
      cable(kit, a, b, 0.15, 0.005, { shadow: false });
      for (let t = 0.1; t < 0.9; t += 0.1 + r() * 0.07) { const p = new THREE.Vector3().lerpVectors(a, b, t); p.y -= 0.15 * 4 * t * (1 - t); kit.box(p.x, p.y - 0.28, p.z, 0.35 + r() * 0.2, 0.55, 0.01, mk('fabric', { color: r.pick([0xe8e4da, 0x3a5a8a, 0xb03a2a, 0xd8b04a, 0x6a6a6a, 0x2a2a2a]) }), { rotY: Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2 }); }
    }
    if (r() < 0.5) { // tarp-covered rooftop shack
      const x0 = s * (BACK_X - 4.5), z0 = B.z0 + 1.5 + r() * Math.max(0, L - 5);
      kit.boxMinMax(x0, H, z0, x0 + s * 2.8, H + 2.1, z0 + 2.4, mk('metal_painted', { color: 0x8a8a84, variant: 1 }));
      kit.box(x0 + s * 1.4, H + 2.2, z0 + 1.2, 3.2, 0.06, 2.8, mk('fabric', { color: r.pick([0x3c6a9a, 0x8a8a6a]) }), { rot: [0.08, 0, 0.05] });
    }
  }
  let side = 1;
  for (let z = 50; z > -56; z -= 13) { // lamp feed cables: lamp head -> nearest facade
    const x = side * (ROAD_HALF + 0.55);
    cable(kit, new THREE.Vector3(x, KERB_H + 6.0, z), new THREE.Vector3(side * 8.05, 6.6, z + 2 + r() * 3), 0.35, 0.008, { shadow: false });
    kit.box(x, KERB_H + 2.6, z, 0.16, 0.3, 0.12, K.metalDark, { rotY: side > 0 ? 0 : Math.PI });
    side = -side;
  }
}

function brickPatch(kit, r, F, u, v, w, h) {
  // ragged plaster loss: exposed sandstone/brick inset, broken render rim around it
  const sh = new THREE.Shape(); const n = 9;
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, k = 0.7 + r() * 0.45; const p = [Math.cos(a) * w / 2 * k, Math.sin(a) * h / 2 * k]; i ? sh.lineTo(...p) : sh.moveTo(...p); }
  sh.closePath();
  const g = new THREE.ShapeGeometry(sh);
  kit.fgeo(F, g, mk('brick'), [u + w / 2, v + h / 2, 0.003], [0, 0, 0], [1, 1, 1], { shadow: false });
  kit.fgeo(F, g, mk('plaster'), [u + w / 2, v + h / 2, 0.0015], [0, 0, 0], [1.12, 1.15, 1], { shadow: false });
}
