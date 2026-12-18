// Keyboard / mouse input with pointer lock. Also supports synthetic input for headless tests:
//   game.input.simKey('KeyW', true); game.input.simMouseMove(dx, dy); game.input.simButton(0, true)
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.down = new Set();        // KeyboardEvent.code currently held
    this.pressed = new Set();     // codes pressed this frame
    this.released = new Set();
    this.buttons = new Set();     // mouse buttons held (0 left, 2 right)
    this.buttonsPressed = new Set();
    this.buttonsReleased = new Set();
    this.dx = 0; this.dy = 0; this.wheel = 0;
    this.locked = false;
    this.sensitivity = 0.0022;    // radians per pixel (hip)
    this.enabled = true;

    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (this.locked && ['Tab', 'Space', 'ControlLeft', 'KeyF'].includes(e.code)) e.preventDefault();
      this._key(e.code, true);
    });
    addEventListener('keyup', (e) => this._key(e.code, false));
    addEventListener('mousedown', (e) => { if (this.locked) this._btn(e.button, true); });
    addEventListener('mouseup', (e) => this._btn(e.button, false));
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.dx += e.movementX; this.dy += e.movementY;
    });
    addEventListener('wheel', (e) => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) { this.down.clear(); this.buttons.clear(); }
    });
    addEventListener('blur', () => { this.down.clear(); this.buttons.clear(); });
  }
  lock() { this.canvas.requestPointerLock?.({ unadjustedMovement: true })?.catch?.(() => this.canvas.requestPointerLock()); }
  unlock() { document.exitPointerLock?.(); }
  _key(code, isDown) {
    if (isDown) { if (!this.down.has(code)) this.pressed.add(code); this.down.add(code); }
    else { if (this.down.has(code)) this.released.add(code); this.down.delete(code); }
  }
  _btn(b, isDown) {
    if (isDown) { if (!this.buttons.has(b)) this.buttonsPressed.add(b); this.buttons.add(b); }
    else { if (this.buttons.has(b)) this.buttonsReleased.add(b); this.buttons.delete(b); }
  }
  isDown(code) { return this.enabled && this.down.has(code); }
  wasPressed(code) { return this.enabled && this.pressed.has(code); }
  wasReleased(code) { return this.released.has(code); }
  mouse(b) { return this.enabled && this.buttons.has(b); }
  mousePressed(b) { return this.enabled && this.buttonsPressed.has(b); }
  mouseReleased(b) { return this.buttonsReleased.has(b); }
  /** consume accumulated mouse delta (pixels) */
  takeMouse() { const r = { x: this.dx, y: this.dy }; this.dx = 0; this.dy = 0; return r; }
  takeWheel() { const w = this.wheel; this.wheel = 0; return w; }
  endFrame() { this.pressed.clear(); this.released.clear(); this.buttonsPressed.clear(); this.buttonsReleased.clear(); }
  // --- synthetic input (tests / headless) ---
  simKey(code, d) { this._key(code, d); }
  simButton(b, d) { this._btn(b, d); }
  simMouseMove(dx, dy) { this.dx += dx; this.dy += dy; }
}
