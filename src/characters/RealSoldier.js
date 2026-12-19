import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { B, BONE_COUNT, DIM } from './rig.js';

// Real scanned-style soldier ("Sand soldier" by buh, CC-BY 4.0 — public/models/licenses) driven by the procedural
// Animator. The procedural rig (rig.js) stays the source of truth for animation, hitboxes and ragdoll; every frame
// its root-space pose is retargeted onto the model's 59-bone skeleton:
//   W_theirs = Q_mine * A * R_theirsRest   (A = rest-direction alignment, so A-pose maps onto our arms-down rest)
// then arms/legs are re-solved with two-bone IK on the model's own bone lengths so hands land exactly on the weapon
// grips and feet stay planted. Fingers get a procedural grip curl.

const MODEL = 'models/soldier.glb';
const LIFT = 0.03;                  // model ankles sit 3 cm higher than ours
const HIP_LIFT = 0.06;              // model legs are a touch longer: raise the hips so knees aren't over-bent
const LOD_TARGET = 0.14;            // LOD1 keeps ~14% of the triangles

// model bone number (BoneNNN_*, '' = Bone_*) -> our rig bone
const MAP = {
  '': B.pelvis, 2: B.spine, 3: B.chest, 4: B.neck, 5: B.head,
  13: B.uarmL, 14: B.farmL, 15: B.handL, 36: B.uarmR, 37: B.farmR, 38: B.handR,
  7: B.thighL, 8: B.shinL, 9: B.footL, 10: B.thighR, 11: B.shinR, 12: B.footR,
};
const CHILD_FOR_DIR = { 2: 3, 3: 4, 4: 5, 13: 14, 14: 15, 15: 24, 36: 37, 37: 38, 38: 47, 7: 8, 8: 9, 10: 11, 11: 12 };
const MY_DIR = { [B.spine]: [0, 1, 0], [B.chest]: [0, 1, 0], [B.neck]: [0, 1, 0] }; // limbs default to −Y
const CHAINS = [ // [upper, lower, end] model bone numbers
  [13, 14, 15], [36, 37, 38], [7, 8, 9], [10, 11, 12],
];
const THUMBS = new Set([16, 17, 18, 39, 40, 41]);

const TINTS = [null, { c: [0.42, 0.5, 0.28], k: 0.85, g: 1.15 }, { c: [0.46, 0.48, 0.52], k: 0.9, g: 0.95 }]; // desert(original) / olive / urban

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4(), _s1 = new THREE.Vector3();

function boneNum(name) {
  const m = /^Bone(\d*)_/.exec(name);
  return m ? (m[1] === '' ? '' : Number(m[1])) : null;
}

/** Load + analyse once per game. Resolves to the template or null (procedural fallback). */
export function preloadSoldier(game) {
  if (game._soldierTplP) return game._soldierTplP;
  if (game.params?.has?.('procsoldier') || !game.assets?.gltf) { game._soldierTplP = Promise.resolve(null); return game._soldierTplP; }
  game._soldierTplP = (async () => {
    try {
      const [gltf] = await Promise.all([game.assets.gltf(MODEL), MeshoptSimplifier.ready]);
      const tpl = buildTemplate(game, gltf);
      game._soldierTpl = tpl;
      return tpl;
    } catch (e) {
      console.warn('[humanoid] real soldier unavailable, using procedural soldier:', e?.message ?? e);
      game._soldierTpl = null;
      return null;
    }
  })();
  return game._soldierTplP;
}
export function soldierTemplate(game) { return game._soldierTpl ?? null; }

function buildTemplate(game, gltf) {
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  let skinned = [];
  scene.traverse((o) => { if (o.isSkinnedMesh) skinned.push(o); });
  if (!skinned.length) throw new Error('no skinned mesh');
  const bones = skinned[0].skeleton.bones;
  const n = bones.length;
  const index = new Map(bones.map((b, i) => [b, i]));
  const num = bones.map((b) => boneNum(b.name));
  const byNum = new Map(num.map((k, i) => [k, i]));
  for (const k of Object.keys(MAP)) if (!byNum.has(k === '' ? '' : Number(k))) throw new Error('bone missing: ' + k);
  const parent = bones.map((b) => (index.has(b.parent) ? index.get(b.parent) : -1));
  // topological order (parents first)
  const order = []; const seen = new Uint8Array(n);
  const visit = (i) => { if (seen[i]) return; if (parent[i] >= 0) visit(parent[i]); seen[i] = 1; order.push(i); };
  for (let i = 0; i < n; i++) visit(i);
  // rest world transforms in model (= humanoid root) space
  const restP = [], restQ = [];
  for (const b of bones) { b.matrixWorld.decompose(_v1, _q1, _s1); restP.push(_v1.clone()); restQ.push(_q1.clone()); }
  // the fixed ancestor above the top bone(s)
  const top = order[0];
  const anc = bones[top].parent;
  anc.updateWorldMatrix(true, false);
  const ancP = new THREE.Vector3(), ancQ = new THREE.Quaternion(), ancS = new THREE.Vector3();
  anc.matrixWorld.decompose(ancP, ancQ, ancS);
  const scale = ancS.x;
  // per-bone mapping + rest alignment (A * R_rest)
  const mine = new Int16Array(n).fill(-1);
  const AR = bones.map(() => null);
  for (const [k, my] of Object.entries(MAP)) {
    const i = byNum.get(k === '' ? '' : Number(k)); mine[i] = my;
    let A = new THREE.Quaternion();
    const ck = CHILD_FOR_DIR[k];
    if (ck != null && byNum.has(ck)) {
      const d = _v2.subVectors(restP[byNum.get(ck)], restP[i]).normalize();
      const md = _v3.set(...(MY_DIR[my] ?? [0, -1, 0]));
      A.setFromUnitVectors(d, md);
    }
    AR[i] = A.multiply(restQ[i]);
  }
  const chains = CHAINS.map(([u, l, e]) => {
    const iu = byNum.get(u), il = byNum.get(l), ie = byNum.get(e);
    return { iu, il, ie, L1: restP[iu].distanceTo(restP[il]), L2: restP[il].distanceTo(restP[ie]) };
  });
  const handOf = new Int16Array(n).fill(-1); // finger bones -> which hand (our rig index) + thumb flag
  const thumb = new Uint8Array(n);
  for (const [hk, my] of [[15, B.handL], [38, B.handR]]) {
    const hi = byNum.get(hk);
    for (let i = 0; i < n; i++) { let p = parent[i]; while (p >= 0 && p !== hi) p = parent[p]; if (p === hi) { handOf[i] = my; thumb[i] = THUMBS.has(num[i]) ? 1 : 0; } }
  }
  const rootIdx = byNum.get('');
  // LOD1 geometries (shared vertex buffers, simplified index) + per-variant materials
  const lod1 = new Map();
  for (const m of skinned) {
    const g = m.geometry;
    if (!g.index || g.attributes.position.count < 2000) continue;
    const pa = g.attributes.position, pos = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) { pos[i * 3] = pa.getX(i); pos[i * 3 + 1] = pa.getY(i); pos[i * 3 + 2] = pa.getZ(i); }
    const idx = new Uint32Array(g.index.array);
    const target = Math.floor(idx.length * LOD_TARGET / 3) * 3;
    const [simp] = MeshoptSimplifier.simplify(idx, pos, 3, target, 0.05, ['LockBorder']);
    const lg = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(g.attributes)) lg.setAttribute(k, a);
    lg.setIndex(new THREE.BufferAttribute(pos.length / 3 > 65535 ? simp : new Uint16Array(simp), 1));
    lod1.set(g, lg);
  }
  const mats = new Map(); // original material -> [variant materials]
  const matFor = (orig, scheme) => {
    let arr = mats.get(orig);
    if (!arr) { arr = []; mats.set(orig, arr); }
    if (!arr[scheme]) arr[scheme] = makeTinted(orig, scheme);
    return arr[scheme];
  };
  // world-space bounds sphere (root space) for culling
  const sphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.35);
  const restLocalP = bones.map((b) => b.position.clone()), restLocalQ = bones.map((b) => b.quaternion.clone());
  let tris = 0; for (const m of skinned) tris += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
  return { scene, bones, n, num, parent, order, restP, restQ, restLocalP, restLocalQ, ancP, ancQ, scale, mine, AR, chains,
    handOf, thumb, rootIdx, lod1, matFor, sphere, tris };
}

function makeTinted(orig, scheme) {
  const t = TINTS[scheme % TINTS.length];
  if (!t || !orig.map) return orig;
  const m = orig.clone();
  m.name = `${orig.name}-v${scheme}`;
  const u = { uTint: { value: new THREE.Color(...t.c) }, uTintK: { value: t.k }, uTintG: { value: t.g } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uTint; uniform float uTintK; uniform float uTintG;')
      .replace('#include <map_fragment>', `#include <map_fragment>
{ float l = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  // keep very dark (skin/face/black kit) and very saturated details mostly untouched; recolour the sand camo
  float keep = smoothstep(0.03, 0.0, l);
  diffuseColor.rgb = mix(diffuseColor.rgb, pow(l, uTintG) * 1.35 * uTint, uTintK * (1.0 - keep)); }`);
  };
  m.customProgramCacheKey = () => `soldier-tint-${scheme}`;
  return m;
}

/** Per-humanoid instance of the real soldier, bound to a Humanoid root. */
export class RealSoldierRig {
  constructor(tpl, root, scheme) {
    this.tpl = tpl;
    const inst = SkeletonUtils.clone(tpl.scene);
    inst.name = 'real-soldier';
    root.add(inst);
    this.object = inst;
    const meshes = [];
    inst.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
    this.bones = meshes[0].skeleton.bones;
    this.lod0 = []; this.lod1 = [];
    inst.updateMatrixWorld(true);
    for (const m of meshes) {
      m.material = tpl.matFor(m.material, scheme);
      m.castShadow = true; m.receiveShadow = true;
      // culling sphere in mesh-local space
      _m1.copy(m.matrixWorld).invert();
      m.boundingSphere = tpl.sphere.clone().applyMatrix4(_m1);
      this.lod0.push(m);
      const lg = tpl.lod1.get(m.geometry);
      if (lg) {
        const l = new THREE.SkinnedMesh(lg, m.material);
        l.name = m.name + '-lod1';
        l.position.copy(m.position); l.quaternion.copy(m.quaternion); l.scale.copy(m.scale);
        l.bind(m.skeleton, m.bindMatrix);
        l.boundingSphere = m.boundingSphere;
        l.castShadow = true; l.receiveShadow = false;
        l.visible = false;
        m.parent.add(l);
        this.lod1.push(l);
      } else this.lod1.push(m); // small meshes are shared by both LODs
    }
    const n = tpl.n;
    this.wp = Array.from({ length: n }, () => new THREE.Vector3());
    this.wq = Array.from({ length: n }, () => new THREE.Quaternion());
    this.override = Array.from({ length: n }, () => null);
    this._ovQ = Array.from({ length: n }, () => new THREE.Quaternion());
    this.near = true;
    this.grip = 1;
  }

  setLod(near) {
    if (near === this.near) return;
    this.near = near;
    for (const m of this.lod1) m.visible = !near;
    for (const m of this.lod0) m.visible = near || this.lod1.includes(m);
  }

  /** Retarget our root-space pose (P positions, Q quaternions, indexed by rig bone) onto the model skeleton. */
  apply(P, Q) {
    const t = this.tpl, bones = this.bones, wp = this.wp, wq = this.wq, s = t.scale;
    for (let c = 0; c < this.override.length; c++) this.override[c] = null;
    for (let oi = 0; oi < t.order.length; oi++) {
      const k = t.order[oi];
      const pi = t.parent[k];
      const pp = pi >= 0 ? wp[pi] : t.ancP, pq = pi >= 0 ? wq[pi] : t.ancQ;
      const bone = bones[k];
      // position
      if (k === t.rootIdx) {
        // model hips follow our pelvis: same offset as in rest, carried by the pelvis rotation
        _v1.subVectors(t.restP[k], _v2.set(0, DIM.pelvisY + HIP_LIFT, 0)).applyQuaternion(Q[B.pelvis]);
        wp[k].copy(P[B.pelvis]).add(_v1); wp[k].y += HIP_LIFT;
        _q1.copy(pq).invert();
        bone.position.subVectors(wp[k], pp).applyQuaternion(_q1).divideScalar(s);
      } else {
        wp[k].copy(t.restLocalP[k]).multiplyScalar(s).applyQuaternion(pq).add(pp);
      }
      // rotation
      const my = t.mine[k];
      let W = wq[k];
      if (this.override[k]) W.copy(this.override[k]);
      else if (my >= 0) {
        W.multiplyQuaternions(Q[my], t.AR[k]);
        const ch = this._chainOf(k);
        if (ch) this._solveChain(ch, P, Q);
        if (this.override[k]) W.copy(this.override[k]);
      } else {
        W.multiplyQuaternions(pq, t.restLocalQ[k]);
        const hand = t.handOf[k];
        if (hand >= 0 && this.grip > 0) {
          // grip curl about the hand's palm axis (our hand frame Z), thumbs curl less
          const side = hand === B.handR ? -1 : 1;
          _v3.set(0, 0, 1).applyQuaternion(Q[hand]);
          _q2.setFromAxisAngle(_v3, side * (t.thumb[k] ? 0.25 : 0.55) * this.grip);
          W.premultiply(_q2);
        }
      }
      _q1.copy(pq).invert();
      bone.quaternion.multiplyQuaternions(_q1, W);
    }
  }

  _chainOf(k) {
    const cs = this.tpl.chains;
    for (let i = 0; i < cs.length; i++) if (cs[i].iu === k) return cs[i];
    return null;
  }

  _solveChain(ch, P, Q) {
    const t = this.tpl, wp = this.wp;
    const myU = t.mine[ch.iu], myL = t.mine[ch.il], myE = t.mine[ch.ie];
    const S = wp[ch.iu];
    const T = _v1.copy(P[myE]); T.y += LIFT;
    // pole: where our mid joint is relative to the limb line
    const pole = _v2.copy(P[myL]); pole.y += LIFT; pole.sub(S);
    const d = _v3.subVectors(T, S); let dist = d.length();
    const maxR = ch.L1 + ch.L2 - 0.002;
    if (dist < 1e-5) return;
    d.divideScalar(dist);
    if (dist > maxR) dist = maxR;
    const a = (ch.L1 * ch.L1 - ch.L2 * ch.L2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, ch.L1 * ch.L1 - a * a));
    pole.addScaledVector(d, -pole.dot(d));
    if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1).addScaledVector(d, -d.z);
    pole.normalize();
    const mid = _v4.copy(S).addScaledVector(d, a).addScaledVector(pole, h);
    const end = T.copy(S).addScaledVector(d, dist);
    // upper: base rotation from our bone, swung so its direction hits `mid`
    const ou = this._ovQ[ch.iu].multiplyQuaternions(Q[myU], t.AR[ch.iu]);
    _v3.set(0, -1, 0).applyQuaternion(Q[myU]);
    _q3.setFromUnitVectors(_v3, _v2.subVectors(mid, S).normalize());
    ou.premultiply(_q3);
    this.override[ch.iu] = ou;
    const ol = this._ovQ[ch.il].multiplyQuaternions(Q[myL], t.AR[ch.il]);
    _v3.set(0, -1, 0).applyQuaternion(Q[myL]);
    _q3.setFromUnitVectors(_v3, _v2.subVectors(end, mid).normalize());
    ol.premultiply(_q3);
    this.override[ch.il] = ol;
  }

  dispose() { this.object.parent?.remove(this.object); }
}
