import * as THREE from 'three';

const STATE_COLORS = {
  hunt: '#9fb3c8', moveCover: '#ffd166', cover: '#06d6a0', engage: '#ef476f', flank: '#c77dff', search: '#4cc9f0', dead: '#555',
};
const MAX_DYN = 6000;

/** ?aidebug=1 — nav grid (cost-coloured points), cover points, paths, LOS lines and state labels. */
export class AIDebug {
  constructor(director) {
    this.d = director;
    this.game = director.game;
    this.group = new THREE.Group(); this.group.name = 'ai-debug';
    this.game.scene.add(this.group);
    const pos = new Float32Array(MAX_DYN * 3), col = new Float32Array(MAX_DYN * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
    this.dyn = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, toneMapped: false }));
    this.dyn.frustumCulled = false; this.dyn.renderOrder = 999;
    this.group.add(this.dyn);
    this.labels = new Map();
    this.tex = {};
    this._c = new THREE.Color();
  }

  onNavBuilt() {
    const nav = this.d.nav;
    if (this.grid) { this.group.remove(this.grid); this.grid.geometry.dispose(); }
    if (this.coverObj) { this.group.remove(this.coverObj); this.coverObj.geometry.dispose(); }
    const pts = [], cols = [], c = new THREE.Color();
    for (let iz = 0; iz < nav.nz; iz++) for (let ix = 0; ix < nav.nx; ix++) {
      const i = iz * nav.nx + ix;
      if (!nav.walk[i]) continue;
      pts.push(nav.cx(ix), nav.floor[i] + 0.04, nav.cz(iz));
      const k = THREE.MathUtils.clamp((nav.cost[i] - 0.85) / 0.85, 0, 1); // cheap=green, open=red
      c.setRGB(0.15 + k * 0.85, 0.85 - k * 0.6, 0.25);
      cols.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.grid = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.12, vertexColors: true, sizeAttenuation: true, toneMapped: false, transparent: true, opacity: 0.85, depthWrite: false }));
    this.group.add(this.grid);
    // cover markers: post + normal arrow (static geometry, owner colour via dynamic overlay)
    const lp = [], lc = [];
    for (const cp of this.d.cover.points) {
      const h = cp.height === 'low' ? 1.0 : 1.8;
      const col = cp.generated ? [0.3, 0.6, 1] : [0.2, 1, 1];
      lp.push(cp.pos.x, cp.pos.y, cp.pos.z, cp.pos.x, cp.pos.y + h, cp.pos.z);
      lp.push(cp.pos.x, cp.pos.y + 0.3, cp.pos.z, cp.pos.x + cp.normal.x * 0.6, cp.pos.y + 0.3, cp.pos.z + cp.normal.z * 0.6);
      for (let k = 0; k < 4; k++) lc.push(...col);
    }
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    cg.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
    this.coverObj = new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false }));
    this.group.add(this.coverObj);
  }

  _labelTex(state, role) {
    const key = state + ':' + role;
    if (this.tex[key]) return this.tex[key];
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
    const x = cv.getContext('2d');
    x.fillStyle = 'rgba(0,0,0,0.55)'; x.fillRect(0, 8, 256, 48);
    x.font = 'bold 34px monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = STATE_COLORS[state] ?? '#fff';
    x.fillText(`${state.toUpperCase()}·${(role ?? '?')[0].toUpperCase()}`, 128, 33);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    return (this.tex[key] = t);
  }

  update() {
    const g = this.dyn.geometry, P = g.attributes.position.array, C = g.attributes.color.array;
    let n = 0;
    const c = this._c;
    const seg = (ax, ay, az, bx, by, bz) => {
      if (n + 2 > MAX_DYN) return;
      P[n * 3] = ax; P[n * 3 + 1] = ay; P[n * 3 + 2] = az; C[n * 3] = c.r; C[n * 3 + 1] = c.g; C[n * 3 + 2] = c.b; n++;
      P[n * 3] = bx; P[n * 3 + 1] = by; P[n * 3 + 2] = bz; C[n * 3] = c.r; C[n * 3 + 1] = c.g; C[n * 3 + 2] = c.b; n++;
    };
    const player = this.game.player;
    const eye = new THREE.Vector3();
    const seen = new Set();
    for (const e of this.d.enemies) {
      seen.add(e);
      const col = STATE_COLORS[e.state] ?? '#fff';
      c.set(col);
      // path
      const y = e.pos.y + 0.12;
      let px = e.pos.x, pz = e.pos.z;
      for (let i = e.pathIdx; i < e.pathCount; i++) {
        const x = e.path[i * 2], z = e.path[i * 2 + 1];
        seg(px, y, pz, x, y, z); px = x; pz = z;
      }
      // ring
      for (let k = 0; k < 12; k++) {
        const a0 = k / 12 * Math.PI * 2, a1 = (k + 1) / 12 * Math.PI * 2;
        seg(e.pos.x + Math.cos(a0) * 0.5, y, e.pos.z + Math.sin(a0) * 0.5, e.pos.x + Math.cos(a1) * 0.5, y, e.pos.z + Math.sin(a1) * 0.5);
      }
      // reserved cover link
      if (e.cover) { c.set('#06d6a0'); seg(e.pos.x, y, e.pos.z, e.cover.pos.x, e.cover.pos.y + 1.2, e.cover.pos.z); }
      // facing / aim
      e.getEye(eye);
      c.set('#ffffff');
      seg(eye.x, eye.y, eye.z, eye.x - Math.sin(e.aimYaw) * 1.2, eye.y + Math.sin(e.aimPitch) * 1.2, eye.z - Math.cos(e.aimYaw) * 1.2);
      // LOS to player
      if (e.perception.canSee && player?.eye) { c.set('#ff2040'); seg(eye.x, eye.y, eye.z, player.eye.x, player.eye.y, player.eye.z); }
      else if (e.perception.hasLastKnown && e.perception.aware) {
        const lk = e.perception.lastKnown; c.set('#ff9f1c');
        seg(lk.x - 0.3, lk.y + 0.05, lk.z, lk.x + 0.3, lk.y + 0.05, lk.z); seg(lk.x, lk.y + 0.05, lk.z - 0.3, lk.x, lk.y + 0.05, lk.z + 0.3);
      }
      // label
      let sp = this.labels.get(e);
      if (!sp) { sp = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, toneMapped: false })); sp.scale.set(1.6, 0.4, 1); sp.renderOrder = 1000; this.group.add(sp); this.labels.set(e, sp); }
      const key = e.state + ':' + e.role;
      if (sp.userData.key !== key) { sp.material.map = this._labelTex(e.state, e.role); sp.material.needsUpdate = true; sp.userData.key = key; }
      sp.position.set(e.renderPos.x, e.renderPos.y + 2.25, e.renderPos.z);
    }
    for (const [e, sp] of this.labels) if (!seen.has(e)) { this.group.remove(sp); sp.material.dispose(); this.labels.delete(e); }
    g.setDrawRange(0, n);
    g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
  }
}
