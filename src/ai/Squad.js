import * as THREE from 'three';

const CALLOUT_CD = { contact: 7, reloading: 3.5, flank: 9, mandown: 2.5, grenade: 6 };

/**
 * Squad coordinator (3–4 soldiers): roles (anchor/suppressor, flanker, riflemen), shared knowledge with
 * comms delay, cover reservation via CoverSystem + spacing, flank / push / search orders, callouts.
 */
export class Squad {
  constructor(director, id) {
    this.director = director;
    this.game = director.game;
    this.id = id;
    this.members = [];
    this.huntGoal = new THREE.Vector3();
    this.hasHuntGoal = false;
    this.alerted = false;
    this.lastKnown = new THREE.Vector3();
    this.lastKnownTime = -1e9;
    this.lastSeenTime = -1e9;
    this.contactTime = -1;
    this.pending = []; // { pos, at, from }
    this.calloutAt = {};
    this.orderT = 0.5;
    this.flankCd = 0;
    this.advanceCd = 0;
    this.flanker = null;
    this.flankState = 'none'; // none | moving | done | failed
  }
  get now() { return this.game.time; }
  get alive() { return this.members.length; }

  add(e) { this.members.push(e); e.squad = this; this.assignRoles(); }
  remove(e) {
    const i = this.members.indexOf(e);
    if (i < 0) return;
    this.members.splice(i, 1);
    if (!e.alive && this.members.length) {
      // nearest surviving mate calls it out
      let best = null, bd = Infinity;
      for (const m of this.members) { const d = m.pos.distanceToSquared(e.pos); if (d < bd) { bd = d; best = m; } }
      if (best) this.callout('mandown', best);
    }
    if (this.flanker === e) { this.flanker = null; this.flankState = 'none'; }
    this.assignRoles();
  }

  assignRoles() {
    const m = this.members;
    for (let i = 0; i < m.length; i++) {
      if (m[i] === this.flanker && this.flankState === 'moving') { m[i].role = 'flanker'; continue; }
      m[i].role = i === 0 ? 'anchor' : (i === 1 && m.length >= 3 ? 'flanker' : 'rifleman');
    }
  }

  anchorPos(exclude) {
    for (const m of this.members) if (m !== exclude && m.role === 'anchor') return m.pos;
    for (const m of this.members) if (m !== exclude) return m.pos;
    return null;
  }

  /** Member saw/heard the player: share with the squad after a short comms delay. */
  report(pos, from) {
    this.lastKnown.copy(pos);
    this.lastKnownTime = this.now;
    if (from?.perception?.canSee) this.lastSeenTime = this.now;
    if (!this.alerted) { this.alerted = true; this.contactTime = this.now; }
    if (this.pending.length < 4) this.pending.push({ x: pos.x, y: pos.y, z: pos.z, at: this.now + 0.35 + this.director.rng() * 0.3, from });
  }

  callout(kind, from) {
    const t = this.calloutAt[kind] ?? -1e9;
    if (this.now - t < (CALLOUT_CD[kind] ?? 3)) return false;
    this.calloutAt[kind] = this.now;
    this.game.events.emit('enemy:callout', { pos: from.pos.clone(), kind, entity: from, squad: this.id });
    return true;
  }

  flankFailed(e) { if (this.flanker === e) { this.flankState = 'failed'; this.flanker = null; this.flankCd = this.now + 8; } }
  flankDone(e) { if (this.flanker === e) { this.flankState = 'done'; this.flanker = null; this.flankCd = this.now + 16; } }

  update(dt) {
    const now = this.now;
    // deliver delayed reports
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const r = this.pending[i];
      if (r.at > now) continue;
      this.pending.splice(i, 1);
      _p.set(r.x, r.y, r.z);
      for (const m of this.members) {
        if (m === r.from) continue;
        const pm = m.perception;
        if (pm.canSee) continue;
        if (now - pm.lastKnownTime > 0.3) pm.inform(_p, { noise: 0.8 });
      }
    }
    for (const m of this.members) if (m.perception.lastSeenTime > this.lastSeenTime) this.lastSeenTime = m.perception.lastSeenTime;
    this.orderT -= dt;
    if (this.orderT > 0) return;
    this.orderT = 0.5;
    if (!this.alerted || !this.members.length) return;
    const player = this.game.player;
    if (player && player.alive === false) return;
    const sinceSeen = now - this.lastSeenTime;
    const engaged = (s) => s === 'cover' || s === 'engage';
    // --- flank: once the fight has settled, send the flanker around the player's view
    if (!this.flanker && now > this.flankCd && now - this.contactTime > 4 && this.members.length >= 2 && sinceSeen < 8) {
      let f = this.members.find((m) => m.role === 'flanker' && engaged(m.state));
      if (!f && this.members.length >= 2) f = this.members.find((m) => m.role !== 'anchor' && engaged(m.state));
      if (f) {
        this.flanker = f; this.flankState = 'moving'; f.role = 'flanker';
        f.order = 'flank';
        this.flankCd = now + 6;
      }
    }
    // --- push: player hidden for a while -> move riflemen to closer cover (one at a time)
    const suppressed = now - this.director.lastWhiz < 1.5 || (player?.health ?? 100) < 55;
    if (((sinceSeen > 5 && sinceSeen < 13) || (suppressed && sinceSeen > 1.5 && sinceSeen < 13)) && now > this.advanceCd) {
      const r = this.members.find((m) => m.role === 'rifleman' && engaged(m.state) && !m.order)
        ?? this.members.find((m) => m.role !== 'anchor' && m !== this.flanker && engaged(m.state) && !m.order);
      if (r) { r.order = 'advance'; this.advanceCd = now + 4.5 + this.director.rng() * 2; }
    }
    // --- search: lost contact entirely
    if (sinceSeen > 13 && now - this.lastKnownTime > 8) {
      for (const m of this.members) if (engaged(m.state) && !m.order && this.director.rng() < 0.4) m.order = 'search';
    }
  }
}
const _p = new THREE.Vector3();
