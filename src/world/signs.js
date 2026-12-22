import * as THREE from 'three';

// Procedural shop-sign atlas (invented names only). One CanvasTexture, one material -> 1 draw call for all signs.
// Each sign occupies a 512x128 cell (4 cols x 8 rows on a 2048x1024 canvas).

const SIGNS = [
  { ar: 'مخبز سمير', en: 'SAMIR BAKERY', bg: '#1f4f7a', fg: '#f3ead2', accent: '#e2b443' },
  { ar: 'مقهى الزهراء', en: 'CAFE ZAHRA', bg: '#6d1e1c', fg: '#f6e7c8', accent: '#d9a441' },
  { ar: 'حداد للإطارات', en: 'HADDAD TYRES & OIL', bg: '#e1b72f', fg: '#1d1b18', accent: '#b12a1e' },
  { ar: 'صيدلية النور', en: 'AL-NOUR PHARMACY', bg: '#f1efe8', fg: '#13723a', accent: '#13723a' },
  { ar: 'الرشيد للالكترونيات', en: 'AL-RASHID ELECTRONICS', bg: '#173a2c', fg: '#e9f0e6', accent: '#e94b35' },
  { ar: 'سوق البركة', en: 'BARAKA MARKET', bg: '#2a6a3c', fg: '#fdf6df', accent: '#f0c64a' },
  { ar: 'خياط يوسف', en: 'YOUSEF TAILOR', bg: '#3b2d54', fg: '#f0e6cf', accent: '#c9a24b' },
  { ar: 'ورشة كمال', en: 'KAMAL AUTO WORKSHOP', bg: '#2b2e33', fg: '#f2c230', accent: '#f2c230' },
  { ar: 'حلويات الشام', en: 'SHAM SWEETS', bg: '#c0392b', fg: '#fff3dc', accent: '#ffd36b' },
  { ar: 'عطارة', en: 'SPICES · HERBS', bg: '#7a4a1d', fg: '#fbe9c4', accent: '#e8b04a' },
  { ar: 'هاتف - شحن', en: 'PHONE · TOP-UP', bg: '#0f5f8c', fg: '#ffffff', accent: '#ffcd2e' },
  { ar: 'فندق الواحة', en: 'OASIS HOTEL', bg: '#efe2c4', fg: '#7a2a1a', accent: '#7a2a1a' },
  { ar: 'لحوم طازجة', en: 'FRESH MEAT', bg: '#8f1d1d', fg: '#fff', accent: '#fff' },
  { ar: 'مكتبة الأمل', en: 'AL-AMAL BOOKS', bg: '#204060', fg: '#f6e9c9', accent: '#d8b54a' },
  { ar: 'صرافة', en: 'EXCHANGE', bg: '#13361f', fg: '#e8d48a', accent: '#e8d48a' },
  { ar: 'خضار وفواكه', en: 'FRUIT & VEG', bg: '#3f7d2b', fg: '#fff8e0', accent: '#f6c445' },
  // special cells
  { menu: true }, { warning: true }, { posters: true }, { graffiti: true },
];

export class SignAtlas {
  constructor(rng) {
    this.rng = rng;
    const c = document.createElement('canvas'); c.width = 2048; c.height = 1280;
    this.canvas = c; this.cols = 4; this.rows = 10;
    const g = c.getContext('2d');
    g.fillStyle = '#333'; g.fillRect(0, 0, c.width, c.height);
    SIGNS.forEach((s, i) => this._draw(g, i, s));
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.generateMipmaps = true;
    this.texture = tex;
    // Backlit shop signs at dusk: emissive map makes the atlas glow (and bloom) after dark.
    this.material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.05,
      emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.75 });
    this.material.name = 'signs';
    this.count = 16;
  }
  rect(i) { const cx = i % this.cols, cy = Math.floor(i / this.cols); return { u0: cx / this.cols, u1: (cx + 1) / this.cols, v0: 1 - (cy + 1) / this.rows, v1: 1 - cy / this.rows }; }
  _cell(i) { return { x: (i % this.cols) * 512, y: Math.floor(i / this.cols) * 128, w: 512, h: 128 }; }
  _grime(g, x, y, w, h, amt = 1) {
    const r = this.rng;
    // vertical grime streaks + speckle + sun fade
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, `rgba(255,240,210,${0.08 * amt})`); grad.addColorStop(1, `rgba(40,30,20,${0.28 * amt})`);
    g.fillStyle = grad; g.fillRect(x, y, w, h);
    for (let k = 0; k < 18 * amt; k++) {
      g.fillStyle = `rgba(50,35,20,${0.05 + r() * 0.12})`;
      const sx = x + r() * w; g.fillRect(sx, y + r() * h * 0.3, 1 + r() * 4, h * (0.3 + r() * 0.7));
    }
    for (let k = 0; k < 260 * amt; k++) {
      g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${r() * 0.25})` : `rgba(255,250,235,${r() * 0.18})`;
      g.fillRect(x + r() * w, y + r() * h, 1 + r() * 2.5, 1 + r() * 2.5);
    }
    // chipped corners / rust spots
    for (let k = 0; k < 5 * amt; k++) {
      g.fillStyle = `rgba(${110 + r() * 40},${55 + r() * 20},${25},${0.35 + r() * 0.4})`;
      g.beginPath(); g.ellipse(x + r() * w, y + (r() < 0.5 ? r() * 12 : h - r() * 12), 3 + r() * 9, 2 + r() * 5, r() * 3, 0, 7); g.fill();
    }
  }
  _draw(g, i, s) {
    const { x, y, w, h } = this._cell(i); const r = this.rng;
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    if (s.menu) {
      g.fillStyle = '#1c1f1b'; g.fillRect(x, y, w, h);
      g.fillStyle = '#e9e4d0'; g.font = 'bold 30px DejaVu Sans, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText('قهوة  ·  شاي  ·  عصير', x + 20, y + 36); g.font = '22px DejaVu Sans, sans-serif';
      g.fillText('COFFEE 1500   TEA 750   JUICE 2000', x + 20, y + 88);
      this._grime(g, x, y, w, h, 0.6);
    } else if (s.warning) {
      for (let k = -4; k < 20; k++) { g.fillStyle = k % 2 ? '#e8c21c' : '#151515'; g.beginPath(); g.moveTo(x + k * 40, y); g.lineTo(x + k * 40 + 40, y); g.lineTo(x + k * 40 - 60, y + h); g.lineTo(x + k * 40 - 100, y + h); g.fill(); }
      this._grime(g, x, y, w, h, 1.4);
    } else if (s.posters) {
      g.fillStyle = '#8c7a62'; g.fillRect(x, y, w, h);
      for (let k = 0; k < 9; k++) {
        const pw = 70 + r() * 70, ph = 90 + r() * 40, px = x + k * 56 - 10 + r() * 10, py = y + r() * 20 - 8;
        g.fillStyle = ['#d8cdb2', '#b8382c', '#2f5d8a', '#e4c05a', '#efe9da', '#3d6b3a'][Math.floor(r() * 6)];
        g.save(); g.translate(px + pw / 2, py + ph / 2); g.rotate((r() - 0.5) * 0.12);
        g.fillRect(-pw / 2, -ph / 2, pw, ph);
        g.fillStyle = 'rgba(20,20,20,0.75)'; g.font = 'bold 16px DejaVu Sans'; g.textAlign = 'center';
        g.fillText(['انتخابات', 'مزاد', 'حفلة', 'للبيع', 'مفقود'][Math.floor(r() * 5)], 0, -ph / 4);
        for (let l = 0; l < 4; l++) g.fillRect(-pw / 2 + 8, -4 + l * 10, pw - 16 - r() * 20, 3);
        if (r() < 0.5) { g.fillStyle = 'rgba(140,120,95,0.9)'; g.fillRect(-pw / 2, ph / 2 - r() * 40, pw * r(), 40); }
        g.restore();
      }
      this._grime(g, x, y, w, h, 1.2);
    } else if (s.graffiti) {
      g.clearRect(x, y, w, h); g.fillStyle = 'rgba(0,0,0,0)'; g.fillRect(x, y, w, h);
      g.fillStyle = '#c9bfa8'; g.fillRect(x, y, w, h);
      g.font = 'bold 64px DejaVu Sans'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.strokeStyle = 'rgba(20,20,20,0.85)'; g.lineWidth = 3; g.fillStyle = 'rgba(30,30,30,0.85)';
      g.save(); g.translate(x + w / 2, y + h / 2); g.rotate(-0.04); g.fillText('لا للحرب', 0, 0); g.restore();
      this._grime(g, x, y, w, h, 1);
    } else {
      // standard shop sign: base, border, arabic main text, latin sub text, accent icon
      g.fillStyle = s.bg; g.fillRect(x, y, w, h);
      g.strokeStyle = s.accent; g.lineWidth = 6; g.strokeRect(x + 7, y + 7, w - 14, h - 14);
      g.fillStyle = s.accent; g.beginPath(); g.arc(x + 62, y + h / 2, 34, 0, 7); g.fill();
      g.fillStyle = s.bg; g.font = 'bold 34px DejaVu Sans'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(s.en[0], x + 62, y + h / 2 + 2);
      g.fillStyle = s.fg; g.textAlign = 'center';
      g.font = 'bold 50px DejaVu Sans, sans-serif'; g.fillText(s.ar, x + 300, y + 50, 380);
      g.font = 'bold 22px DejaVu Sans, sans-serif'; g.fillText(s.en, x + 300, y + 100, 380);
      this._grime(g, x, y, w, h, 1);
    }
    g.restore();
  }
}
