// Procedural PBR surface generators (GLSL), evaluated once at startup on the GPU into tileable textures.
// Every generator receives uv in [0,1) over one tile and writes an S struct (authoring colours are sRGB).
// All noise is periodic in the tile, so the results tile seamlessly. Owner: FX agent.

export const GLSL_LIB = /* glsl */`
precision highp float;
precision highp int;
uniform float uSeed;
uniform vec4 uP;        // per-material params
uniform float uVariant;
in vec2 vUv;

struct S { vec3 alb; float h; float r; float ao; float m; float k; };

float h12(vec2 p){ p += uSeed * 7.31; vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 h22(vec2 p){ p += uSeed * 7.31; vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }

// periodic value noise (lattice units, period P)
float vn(vec2 p, vec2 P){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  float a = h12(mod(i, P)), b = h12(mod(i + vec2(1, 0), P)), c = h12(mod(i + vec2(0, 1), P)), d = h12(mod(i + vec2(1, 1), P));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// periodic gradient noise, ~[-1,1]
float gn(vec2 p, vec2 P){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * f * (f * (f * 6. - 15.) + 10.);
  vec2 ga = h22(mod(i, P)) * 2. - 1., gb = h22(mod(i + vec2(1, 0), P)) * 2. - 1.;
  vec2 gc = h22(mod(i + vec2(0, 1), P)) * 2. - 1., gd = h22(mod(i + vec2(1, 1), P)) * 2. - 1.;
  float a = dot(ga, f), b = dot(gb, f - vec2(1, 0)), c = dot(gc, f - vec2(0, 1)), d = dot(gd, f - vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.6;
}
// fbm in [0,1]; F = integer base cells across the tile (per axis)
float fbm2(vec2 uv, vec2 F, int oct){
  float s = 0., a = .5, n = 0.; vec2 P = F;
  for (int i = 0; i < 8; i++){ if (i >= oct) break; s += a * gn(uv * P + float(i) * 17.17, P); n += a; a *= .5; P *= 2.; }
  return clamp(s / n * .5 + .5, 0., 1.);
}
float fbm(vec2 uv, float F, int oct){ return fbm2(uv, vec2(F), oct); }
float ridge(vec2 uv, float F, int oct){
  float s = 0., a = .5, n = 0.; vec2 P = vec2(F);
  for (int i = 0; i < 8; i++){ if (i >= oct) break; s += a * (1. - abs(gn(uv * P + float(i) * 9.1, P))); n += a; a *= .5; P *= 2.; }
  return s / n;
}
// periodic voronoi: (F1, F2, cell id)
vec3 vor(vec2 uv, vec2 F){
  vec2 p = uv * F; vec2 i = floor(p), f = fract(p); float d1 = 8., d2 = 8., id = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec2 g = vec2(x, y); vec2 c = mod(i + g, F); vec2 o = h22(c); vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1){ d2 = d1; d1 = d; id = h12(c + 3.7); } else if (d < d2) d2 = d;
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
// warped periodic crack network: returns 0..1 crack intensity
float cracks(vec2 uv, float F, float width, float coverage, float seed){
  vec2 w = vec2(fbm(uv + seed, F * 2., 3), fbm(uv + seed + .37, F * 2., 3)) - .5;
  vec3 v = vor(uv + w * (0.35 / F), vec2(F));
  float l = 1. - smoothstep(0., width, v.y - v.x);
  float m = smoothstep(1. - coverage, 1. - coverage + .15, fbm(uv + seed * 1.3, max(2., floor(F * .5)), 4));
  return l * m;
}
float sat(float x){ return clamp(x, 0., 1.); }
float lum(vec3 c){ return dot(c, vec3(.299, .587, .114)); }
// layout of a running-bond grid; returns local coords in [0,1]^2 in .xy, cell id hash in .z, cell index x in .w
vec4 bond(vec2 uv, vec2 cells, float offset){
  vec2 p = uv * cells; float row = floor(p.y); p.x += mod(row, 2.) * offset;
  vec2 cell = floor(p); vec2 c = vec2(mod(cell.x, cells.x), mod(cell.y, cells.y));
  return vec4(fract(p), h12(c * 1.17 + 5.3), c.x + c.y * 131.);
}
// rounded-rect edge distance (0 at edge, grows inward) for local coords in [0,1]^2 with cell size in metres
float edgeDist(vec2 f, vec2 sizeM){ vec2 d = min(f, 1. - f) * sizeM; return min(d.x, d.y); }
`;

/** Per-material generators. Each: { size: metres per tile, res, depth: height range in metres (normal strength),
 *  cavity: AO-from-height strength, code: GLSL body of `void gen(vec2 uv, inout S s)` } */
export const GENERATORS = {
  // ---------------------------------------------------------------- ASPHALT: aged, dusty, aggregate, cracks, oil
  asphalt: { size: 3, res: 1024, depth: 0.006, cavity: 2.0, code: `
    float big = fbm(uv, 3., 4), mid = fbm(uv + .2, 14., 4);
    vec3 ag = vor(uv, vec2(150.)); vec3 ag2 = vor(uv + .31, vec2(330.));
    float stone = smoothstep(.42, .12, ag.x) * step(.25, ag.z);
    float grit = smoothstep(.40, .10, ag2.x);
    float fine = fbm(uv, 384., 2);
    vec3 base = vec3(.38, .37, .35) * (.8 + .38 * big) * (.92 + .16 * mid);
    vec3 stoneCol = mix(vec3(.38, .37, .35), vec3(.56, .52, .46), h12(vec2(ag.z * 91., 3.)));
    vec3 c = mix(base, stoneCol, stone * .5 * (.5 + .5 * mid));
    c = mix(c, c * 1.25, grit * .35);
    c *= .9 + .2 * fine;
    float dust = smoothstep(.4, .85, fbm(uv + .3, 6., 5));
    c = mix(c, vec3(.56, .5, .42), dust * .28 * (1. - stone * .5) + .07);
    float cr = cracks(uv + .5, 4., .008, .28, 4.1);
    float patchM = smoothstep(.74, .76, fbm(uv + .9, 3., 3));
    c = mix(c, c * .7, patchM);
    float oil = smoothstep(.62, .84, fbm(uv + .11, 3., 5)) * (.6 + .4 * fbm(uv, 24., 3));
    c *= 1. - oil * .45;
    c = mix(c, c * .35, cr);
    s.alb = c;
    s.h = .5 + stone * .3 + grit * .1 + (fine - .5) * .12 - cr * .4 + patchM * .05;
    s.r = .9 - stone * .08 - oil * .3 + dust * .05;
    s.ao = 1. - cr * .4;
`},
  // ---------------------------------------------------------------- CONCRETE: cast, mottled, pores, stains
  concrete: { size: 3, res: 1024, depth: 0.004, cavity: 1.6, code: `
    float big = fbm(uv, 3., 5), mid = fbm(uv + .4, 16., 4), fine = fbm(uv, 256., 2);
    vec3 c = mix(vec3(.50, .49, .46), vec3(.63, .61, .57), big);
    c *= .9 + .18 * mid; c *= .95 + .1 * fine;
    vec3 po = vor(uv, vec2(220.));
    float pore = smoothstep(.16, .05, po.x) * step(.6, po.z);
    // formwork seams (horizontal lift lines) and tie holes
    float seam = 1. - smoothstep(0., .004, abs(fract(uv.y * 2.) - .5) - .497);
    vec3 tie = vor(uv, vec2(3., 2.));
    float hole = smoothstep(.06, .04, length((fract(uv * vec2(3., 2.)) - .5) * vec2(.33, .5) * 3.)) ;
    float stain = smoothstep(.55, .8, fbm2(uv * vec2(1., .25) + .2, vec2(6., 2.), 5));
    c = mix(c, c * vec3(.7, .68, .64), stain * .6);
    float cr = cracks(uv, 5., .008, .4, 2.2);
    c = mix(c, c * .45, max(cr, pore * .7));
    c = mix(c, c * .7, hole);
    s.alb = c;
    s.h = .5 + (mid - .5) * .25 + (fine - .5) * .15 - pore * .4 - cr * .5 - seam * .2 - hole * .5;
    s.r = .88 + (fine - .5) * .08 - stain * .05;
    s.ao = 1. - hole * .5;
  `},
  // ---------------------------------------------------------------- SIDEWALK: square flagstone pavers with grout
  sidewalk: { size: 2, res: 1024, depth: 0.008, cavity: 1.1, code: `
    // irregular-width rows of sandstone pavers
    float rows = 5.;
    float row = floor(uv.y * rows);
    float cols = 4. + floor(h12(vec2(row, 3.)) * 3.);
    vec2 p = vec2(uv.x * cols + h12(vec2(row, 1.)), uv.y * rows);
    vec2 cell = vec2(mod(floor(p.x), cols), row);
    vec2 f = fract(p);
    float id = h12(cell * 1.31 + 2.);
    vec2 sizeM = vec2(2. / cols, 2. / rows);
    float ero = fbm(uv + id, 30., 4);
    float e = edgeDist(f, sizeM) - .002 - ero * .006;
    float slab = smoothstep(0., .007, e);
    float tilt = (h12(cell + 9.) - .5) * .1;
    vec3 c = mix(vec3(.62, .57, .50), vec3(.76, .70, .61), id);
    c = mix(c, vec3(.55, .54, .52), step(.8, h12(vec2(id * 13., 1.))) * .6);
    float mott = fbm(uv + id, 14., 5);
    c *= .84 + .28 * mott;
    vec3 v = vor(uv, vec2(240.));
    c = mix(c, c * mix(.8, 1.15, v.z), smoothstep(.2, .05, v.x) * .5);
    float wear = smoothstep(.45, .9, fbm(uv + 2., 5., 4));
    c = mix(c, c * .8 * vec3(1., .96, .9), wear * .4);
    vec3 gv = vor(uv + .7, vec2(9.));
    float gum = smoothstep(.03, .018, gv.x) * step(.88, gv.z);
    float stain = smoothstep(.6, .85, fbm(uv + 5.5, 4., 5));
    c = mix(c, c * vec3(.7, .66, .6), stain * .5);
    vec3 grout = vec3(.53, .48, .41) * (.8 + .35 * fbm(uv, 64., 3));
    c = mix(grout, c, slab);
    c *= mix(.9, 1., smoothstep(0., .03, e));
    c = mix(c, vec3(.16, .15, .13), gum * .7 * slab);
    float cr = cracks(uv, 4., .005, .3, 3.3) * slab;
    c = mix(c, c * .5, cr);
    s.alb = c;
    s.h = .25 + slab * (.55 + (mott - .5) * .12 + tilt * (f.x - .5)) - cr * .25;
    s.r = mix(.97, .85 - wear * .1, slab);
    s.ao = mix(.7, 1., slab);
`},
  // ---------------------------------------------------------------- PLASTER: sandy lime render, trowel, cracks, patches
  plaster: { size: 3, res: 1024, depth: 0.006, cavity: 1.8, code: `
    float big = fbm(uv, 3., 5), mid = fbm(uv + .3, 12., 5);
    vec3 pv = vor(uv, vec2(12.));
    float ang = pv.z * 6.283;
    vec2 ruv = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * uv;
    float trowel = gn(ruv * vec2(4., 60.) * 6., vec2(1e4)) * .5 + .5;
    trowel = mix(.5, trowel, smoothstep(.0, .25, pv.y - pv.x) * .8);
    float fine = fbm(uv, 300., 2), sand = vor(uv, vec2(420.)).x;
    vec3 c = mix(vec3(.70, .60, .47), vec3(.86, .77, .63), big);
    c *= .86 + .2 * mid;
    c *= .96 + .08 * (trowel - .5) * 2.;
    c *= .96 + .07 * fine;
    // repaired / re-rendered patches with a slightly different tone
    float pat = smoothstep(.6, .62, fbm(uv + 4.4, 4., 4));
    c = mix(c, c * vec3(1.06, 1.04, 1.0), pat * .8);
    float streak = fbm2(uv + .6, vec2(14., 2.), 4);
    float damp = smoothstep(.5, .8, streak) * smoothstep(.35, .7, fbm(uv + .1, 3., 4));
    c = mix(c, c * vec3(.62, .58, .52), damp * .7);
    float hole = smoothstep(.70, .72, fbm(uv + 1.7, 3., 5));
    float holeEdge = smoothstep(.67, .70, fbm(uv + 1.7, 3., 5)) - hole;
    vec4 b = bond(uv, vec2(6., 12.), .5);
    float mortar = 1. - smoothstep(0., .015, edgeDist(b.xy, vec2(.5, .25)) - .006);
    vec3 stoneC = mix(vec3(.62, .50, .37), vec3(.74, .62, .47), b.z) * (.8 + .3 * fbm(uv, 60., 3));
    stoneC = mix(stoneC, vec3(.55, .5, .42), mortar);
    c = mix(c, stoneC, hole);
    c = mix(c, c * .85, holeEdge);
    float cr = cracks(uv, 3., .005, .4, 5.5);
    c = mix(c, c * .55, cr * (1. - hole));
    s.alb = c;
    s.h = .62 + (trowel - .5) * .2 + (fine - .5) * .12 + smoothstep(.2, .0, sand) * .05 - cr * .3 + pat * .04
          - hole * (.42 + mortar * .12) + holeEdge * .05;
    s.r = .9 - damp * .05 + hole * .05;
    s.ao = 1. - holeEdge * .2;
`},
  // ---------------------------------------------------------------- PAINTED PLASTER: tintable paint over plaster, chipped
  plaster_painted: { size: 3, res: 1024, depth: 0.006, cavity: 1.6, code: `
    float big = fbm(uv, 3., 5), mid = fbm(uv + .3, 10., 5);
    vec3 pv = vor(uv, vec2(10.));
    float ang = pv.z * 6.283;
    vec2 ruv = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * uv;
    float trowel = gn(ruv * vec2(4., 60.) * 6., vec2(1e4)) * .5 + .5;
    trowel = mix(.5, trowel, smoothstep(.0, .25, pv.y - pv.x) * .8);
    float fine = fbm(uv, 300., 2);
    vec3 pl = mix(vec3(.62, .55, .45), vec3(.74, .67, .55), big) * (.92 + .12 * fine);
    float roll = fbm2(uv + .2, vec2(3., 20.), 4);
    vec3 paint = vec3(.90, .89, .86) * (.84 + .16 * roll) * (.88 + .2 * mid);
    // sun-faded / chalky areas push toward white (less tint)
    float fade = smoothstep(.35, .85, fbm(uv + .5, 3., 4));
    float chipN = fbm(uv + 3.1, 5., 6) + (fbm(uv + 9., 40., 3) - .5) * .12;
    float chip = smoothstep(.70, .71, chipN);
    float chipEdge = smoothstep(.675, .70, chipN) - chip;
    float streak = smoothstep(.5, .85, fbm2(uv + .6, vec2(16., 2.), 4)) * smoothstep(.3, .7, fbm(uv + .1, 3., 4));
    vec3 c = mix(paint, pl, chip);
    c = mix(c, c * vec3(.66, .62, .56), streak * .6);
    c *= 1. - chipEdge * .25;
    float cr = cracks(uv, 3., .005, .4, 6.6);
    c = mix(c, c * .55, cr);
    s.alb = c;
    s.k = (1. - chip) * (1. - cr * .8) * (1. - fade * .45);
    s.h = .55 + (trowel - .5) * .2 + (fine - .5) * .08 + (1. - chip) * .1 + chipEdge * .04 - cr * .3;
    s.r = mix(.92, .74 + fade * .12, 1. - chip) + streak * .04;
`},
  // ---------------------------------------------------------------- BRICK: sandstone block masonry (4 courses / m)
  brick: { size: 2, res: 1024, depth: 0.03, cavity: 2.5, code: `
    vec2 cells = vec2(4., 8.);
    vec4 b = bond(uv, cells, .5);
    float n1 = fbm(uv + b.z * 7., 10., 5), n2 = fbm(uv, 110., 3), ero = fbm(uv + b.z * 3., 28., 4);
    float e = edgeDist(b.xy, vec2(.5, .25)) - .004 - ero * .02;
    float face = smoothstep(0., .007, e);
    float t = b.z;
    vec3 c = mix(vec3(.72, .60, .45), vec3(.84, .74, .58), t);
    c = mix(c, vec3(.64, .52, .40), step(.82, h12(vec2(t * 7.3, 2.))) * .7);
    c = mix(c, vec3(.80, .76, .66), step(.88, h12(vec2(t * 3.1, 9.))) * .6);
    c *= .80 + .32 * n1;
    c *= .93 + .1 * n2;
    float bed = fbm2(uv + t, vec2(3., 48.), 3);
    c *= .95 + .08 * bed;
    vec3 pit = vor(uv, vec2(150.));
    float pits = smoothstep(.2, .05, pit.x) * step(.6, pit.z);
    c *= 1. - pits * .25;
    c *= mix(.9, 1., smoothstep(0., .04, e));
    float soot = smoothstep(.5, .85, fbm(uv + .8, 3., 4));
    c = mix(c, c * vec3(.72, .69, .64), soot * .6);
    vec3 mortar = vec3(.66, .61, .52) * (.85 + .25 * n2);
    c = mix(mortar, c, face);
    s.alb = c;
    float dome = smoothstep(0., .05, e);
    s.h = .3 + face * (.42 + dome * .1 + (n1 - .5) * .22 + (ero - .5) * .12) - pits * .06 * face;
    s.r = mix(.95, .86 - bed * .05, face);
    s.ao = mix(.75, 1., face);
`},
  // ---------------------------------------------------------------- WOOD: weathered planks (uP.x = palette 0 weathered / 1 dark varnished)
  wood: { size: 2, res: 512, depth: 0.006, cavity: 2.0, params: [0, 0, 0, 0], code: `
    float plankW = 10.;
    float row = floor(uv.y * plankW);
    float rh = h12(vec2(row, 1.));
    float len = 2. + floor(rh * 3.);
    float pu = uv.x * len + h12(vec2(row, 2.));
    float plank = floor(pu); float id = h12(vec2(row, plank + 7.));
    vec2 f = vec2(fract(pu), fract(uv.y * plankW));
    float warp = fbm2(uv + id, vec2(2., 20.), 4);
    float rings = sin((f.y * 3. + warp * 6. + id * 10.) * 6.283 * 1.5) * .5 + .5;
    float grain = fbm2(uv + id * 3., vec2(4., 160.), 5);
    vec3 cW = mix(vec3(.58, .48, .37), vec3(.70, .60, .48), id);
    cW = mix(cW, vec3(.60, .58, .54), .3 + .3 * fbm(uv + id, 6., 3));
    vec3 cD = mix(vec3(.30, .19, .11), vec3(.44, .29, .17), id);
    vec3 c = mix(cW, cD, uP.x);
    c *= .8 + .22 * grain + .1 * rings;
    float ex = min(f.y, 1. - f.y) * .2, ez = min(f.x, 1. - f.x) * 2. / len;
    float gap = max(1. - smoothstep(.0, .004, ex), 1. - smoothstep(.0, .006, ez));
    float bevel = max(1. - smoothstep(.0, .012, ex), 1. - smoothstep(.0, .012, ez));
    vec2 nl = vec2(ez, abs(f.y - .5) * .2);
    float nail = smoothstep(.005, .003, length(nl - vec2(.035, .045)));
    float dirt = smoothstep(.45, .85, fbm(uv + .4, 4., 4));
    c = mix(c, c * .72, dirt * .45);
    c *= 1. - bevel * .15;
    c = mix(c, c * .3, gap);
    c = mix(c, vec3(.22, .2, .18), nail);
    s.alb = c;
    s.h = .7 - gap * .45 - bevel * .12 + (grain - .5) * .16 + (rings - .5) * .04 * (1. - uP.x) - nail * .08 + (id - .5) * .05;
    s.r = mix(.82, .5, uP.x) + (grain - .5) * .1 + dirt * .05;
    s.m = nail * .8;
`},
  // ---------------------------------------------------------------- METAL: bare worn steel
  metal: { size: 1, res: 512, depth: 0.0008, cavity: 1.0, code: `
    float brush = fbm2(uv, vec2(2., 300.), 4);
    float big = fbm(uv, 3., 5);
    vec3 c = vec3(.62, .62, .63) * (.85 + .15 * big) * (.92 + .1 * brush);
    // scratches: thin random lines
    float sc = 0.;
    for (int i = 0; i < 3; i++){
      float a = h12(vec2(float(i), 2.)) * 3.14;
      vec2 r = mat2(cos(a), -sin(a), sin(a), cos(a)) * uv;
      float l = 1. - smoothstep(.0, .25, abs(gn(r * vec2(2., 70.) + float(i) * 3.3, vec2(1e4))));
      sc = max(sc, l * smoothstep(.55, .75, fbm(uv + float(i), 6., 3)));
    }
    float oxid = smoothstep(.6, .85, fbm(uv + .3, 5., 5));
    c = mix(c, vec3(.35, .3, .26), oxid * .7);
    c = mix(c, vec3(.8), sc * .5);
    s.alb = c;
    s.m = 1. - oxid * .7;
    s.r = .42 + brush * .12 + oxid * .4 - sc * .15 + (big - .5) * .1;
    s.h = .5 + (brush - .5) * .05 - sc * .1 - oxid * .05;
  `},
  // ---------------------------------------------------------------- PAINTED METAL (variant 1 = corrugated shutter ribs)
  metal_painted: { size: 2, res: 1024, depth: 0.014, cavity: 1.4, code: `
    float big = fbm(uv, 3., 5);
    float rib = 0.;
    if (uVariant > .5) { float v = fract(uv.y * 24.); rib = smoothstep(.0, .12, v) * smoothstep(1., .88, v) * (.75 + .25 * sin(v * 3.14159)); }
    vec3 paint = vec3(.9, .9, .88) * (.86 + .14 * big) * (.95 + .06 * fbm2(uv, vec2(8., 40.), 3));
    float fade = smoothstep(.4, .9, fbm(uv + .5, 4., 4));
    paint *= 1. + fade * .06;
    float chipN = fbm(uv + 1.3, 6., 6) + (1. - uv.y) * .06 * uVariant;
    float rustA = smoothstep(.69, .73, chipN);
    float chipEdge = smoothstep(.62, .66, chipN) - rustA;
    // scratches through paint to bright metal
    float sc = 0.;
    for (int i = 0; i < 3; i++){
      float a = h12(vec2(float(i), 4.)) * 3.14;
      vec2 r = mat2(cos(a), -sin(a), sin(a), cos(a)) * uv;
      float l = 1. - smoothstep(.0, .2, abs(gn(r * vec2(2., 50.) + float(i), vec2(1e4))));
      sc = max(sc, l * smoothstep(.6, .78, fbm(uv + float(i) * 2.1, 5., 3)));
    }
    vec3 rustC = mix(vec3(.42, .2, .09), vec3(.6, .33, .15), fbm(uv, 80., 3));
    float streak = smoothstep(.45, .85, fbm2(uv + .2, vec2(20., 2.), 4)) * (.4 + .6 * smoothstep(.5, .75, chipN));
    vec3 c = paint;
    c = mix(c, c * vec3(.62, .45, .32), streak * .6);
    c *= 1. - (1. - rib) * .12 * uVariant;
    c = mix(c, rustC, rustA);
    c = mix(c, vec3(.75, .74, .72), sc * (1. - rustA));
    c *= 1. - chipEdge * .2;
    s.alb = c;
    s.k = (1. - rustA) * (1. - sc);
    s.m = sc * (1. - rustA);
    s.r = mix(.55 + fade * .15, .9, rustA) - sc * .2 + streak * .1;
    s.h = .5 + rib * .45 * uVariant + (1. - rustA) * .04 - sc * .03;
    s.ao = 1. - (1. - rib) * .3 * uVariant;
  `},
  // ---------------------------------------------------------------- RUST: heavily corroded steel (variant 1 corrugated)
  rust: { size: 2, res: 1024, depth: 0.008, cavity: 1.4, code: `
    float big = fbm(uv, 3., 5), mid = fbm(uv + .3, 20., 5), fine = fbm(uv, 200., 2);
    float rib = uVariant > .5 ? pow(sin(fract(uv.y * 14.) * 3.14159), .7) : 0.;
    vec3 c1 = vec3(.30, .18, .11), c2 = vec3(.50, .31, .18), c3 = vec3(.16, .12, .10);
    vec3 c = mix(c1, c2, mid);
    c = mix(c, c3, smoothstep(.55, .8, big) * .7);
    float flake = smoothstep(.6, .63, fbm(uv + 2., 14., 5));
    float paintLeft = smoothstep(.72, .74, fbm(uv + 5., 4., 5));
    c = mix(c, vec3(.32, .36, .33), paintLeft);
    c *= .8 + .35 * fine;
    vec3 pv = vor(uv, vec2(260.));
    float pit = smoothstep(.25, .05, pv.x) * step(.45, pv.z);
    float scale = fbm(uv + 1.7, 90., 3);
    c *= (1. - pit * .35) * (.85 + .3 * scale);
    float streak = smoothstep(.5, .85, fbm2(uv, vec2(24., 2.), 4));
    c = mix(c, c * vec3(1.15, .9, .75), streak * .4);
    s.alb = c;
    s.m = paintLeft * 0. + flake * .25;
    s.r = .88 - paintLeft * .25 + (fine - .5) * .1;
    s.h = .5 + (mid - .5) * .2 + (fine - .5) * .2 + (scale - .5) * .15 - pit * .15 + flake * .1 + rib * .5 * uVariant;
    s.ao = 1. - (1. - rib) * .3 * uVariant;
  `},
  // ---------------------------------------------------------------- GLASS: dirt / smudge layer (alpha = dirt)
  glass: { size: 2, res: 256, depth: 0.0005, cavity: 0., code: `
    float streak = fbm2(uv, vec2(24., 2.), 5);
    float smudge = fbm(uv + .5, 6., 5);
    float d = sat(smoothstep(.45, .85, streak) * .6 + smoothstep(.5, .9, smudge) * .5);
    s.alb = mix(vec3(.6, .58, .52), vec3(.45, .40, .34), smudge);
    s.k = d;
    s.r = .04 + d * .5;
  `},
  // ---------------------------------------------------------------- FABRIC: canvas weave (variant 1 = striped awning)
  fabric: { size: 1, res: 512, depth: 0.0015, cavity: 1.2, code: `
    vec2 w = uv * 220.;
    vec2 fw = fract(w);
    float warp = sin(fw.x * 3.14159) * (step(.5, fract((floor(w.y) + floor(w.x)) * .5)));
    float weft = sin(fw.y * 3.14159) * (1. - step(.5, fract((floor(w.y) + floor(w.x)) * .5)));
    float weave = max(warp, weft);
    float thread = fbm2(uv, vec2(2., 400.), 3);
    float big = fbm(uv, 3., 5);
    float wrinkle = ridge(uv + .3, 3., 4);
    vec3 c = vec3(.86, .84, .8) * (.86 + .14 * big) * (.9 + .1 * weave) * (.92 + .1 * thread);
    float stripe = 1.;
    if (uVariant > .5) stripe = step(.5, fract(uv.x * 4.));
    float fade = smoothstep(.3, .9, fbm(uv + .2, 3., 4));
    float stain = smoothstep(.6, .85, fbm(uv + 1.1, 4., 5));
    vec3 white = vec3(.9, .87, .8) * (.86 + .14 * big);
    c = mix(white, c, stripe);
    c = mix(c, c * vec3(.62, .55, .45), stain * .55);
    s.alb = c * (1. + fade * .08);
    s.k = stripe * (1. - stain * .3);
    s.h = .5 + weave * .25 + (wrinkle - .5) * .6 + (thread - .5) * .1;
    s.r = .92 - weave * .04;
  `},
  // ---------------------------------------------------------------- TILE: floor tiles (variant 0 terracotta, 1 patterned)
  tile: { size: 1.2, res: 512, depth: 0.004, cavity: 1.6, code: `
    vec4 b = bond(uv, vec2(4.), 0.);
    float e = edgeDist(b.xy, vec2(.3)) - .003;
    float face = smoothstep(0., .003, e);
    float big = fbm(uv, 3., 4);
    vec3 c;
    float gl = .3;
    if (uVariant > .5) {
      vec2 p = (b.xy - .5) * 2.;
      vec2 a = abs(p);
      float star = max(max(a.x, a.y), (a.x + a.y) * .7071);
      float ring = smoothstep(.02, .0, abs(star - .62) - .06);
      float corner = smoothstep(.02, .0, abs(length(a - 1.) - .38) - .05);
      float center = smoothstep(.02, .0, star - .25);
      vec3 cream = vec3(.86, .82, .72), blue = vec3(.14, .30, .48), ochre = vec3(.75, .55, .25);
      c = cream; c = mix(c, blue, max(ring, corner)); c = mix(c, ochre, center);
      c *= .92 + .1 * fbm(uv + b.z, 30., 3);
      gl = .22;
    } else {
      c = mix(vec3(.62, .36, .24), vec3(.72, .45, .30), b.z) * (.85 + .2 * fbm(uv + b.z, 20., 4));
      gl = .45;
    }
    float wear = smoothstep(.45, .85, fbm(uv + .7, 5., 4));
    c = mix(c, c * vec3(.85, .82, .78), wear * .5);
    float chip = smoothstep(.8, .85, fbm(uv + b.z * 2., 24., 4)) * (1. - smoothstep(.0, .02, e));
    vec3 grout = vec3(.42, .38, .33) * (.8 + .3 * fbm(uv, 80., 3));
    float cr = cracks(uv, 4., .004, .25, 7.) * face;
    c = mix(grout, c, face * (1. - chip));
    c = mix(c, c * .4, cr);
    s.alb = c;
    s.h = .3 + face * (.6 - chip * .3) - cr * .3;
    s.r = mix(.95, gl + wear * .3, face * (1. - chip));
    s.ao = mix(.6, 1., face);
  `},
  // ---------------------------------------------------------------- CARDBOARD: kraft with flutes, tape, ink stamps
  cardboard: { size: 1, res: 512, depth: 0.002, cavity: 1.0, code: `
    float big = fbm(uv, 3., 4), fib = fbm2(uv, vec2(20., 200.), 3);
    vec3 c = vec3(.66, .50, .34) * (.88 + .16 * big) * (.94 + .08 * fib);
    float flute = sin(uv.x * 6.283 * 220.) * .5 + .5;
    float tape = step(abs(uv.y - .5), .025);
    c = mix(c, vec3(.78, .66, .45), tape * .7);
    // stamped invented markings: blocks of dashes
    vec2 g = uv * vec2(6., 10.); vec2 gi = floor(g), gf = fract(g);
    float txt = step(.75, h12(gi)) * step(.2, gf.y) * step(gf.y, .55) * step(.5, fract(gf.x * 5.)) * step(gf.x, .85);
    float arrow = step(.92, h12(gi + 40.));
    c = mix(c, vec3(.15, .12, .1), txt * .75);
    float stain = smoothstep(.6, .85, fbm(uv + .4, 4., 5));
    c = mix(c, c * .65, stain * .6);
    float crease = 1. - smoothstep(0., .01, abs(fract(uv.x * 2.) - .5) - .49);
    s.alb = c;
    s.h = .5 + flute * .06 + (fib - .5) * .1 - crease * .4 + tape * .04;
    s.r = .93 - tape * .35;
  `},
  // ---------------------------------------------------------------- PLASTIC: tintable, mottled, scuffed
  plastic: { size: 1, res: 256, depth: 0.001, cavity: .8, code: `
    float big = fbm(uv, 3., 4), fine = fbm(uv, 128., 2);
    float scuff = smoothstep(.6, .85, fbm2(uv + .2, vec2(6., 18.), 5));
    vec3 c = vec3(.88) * (.92 + .1 * big);
    c = mix(c, c * .78 + .05, scuff * .5);
    s.alb = c; s.k = 1.;
    s.r = .45 + scuff * .3 + (fine - .5) * .06;
    s.h = .5 + (fine - .5) * .1 - scuff * .05;
  `},
  // ---------------------------------------------------------------- DIRT: dry packed earth, pebbles, sand
  dirt: { size: 3, res: 512, depth: 0.02, cavity: 2.2, code: `
    float big = fbm(uv, 3., 5), mid = fbm(uv + .5, 18., 5), fine = fbm(uv, 180., 2);
    vec3 c = mix(vec3(.50, .41, .30), vec3(.66, .57, .43), big);
    c *= .85 + .25 * mid;
    vec3 v = vor(uv, vec2(60.));
    float peb = smoothstep(.35, .15, v.x) * step(.55, v.z);
    vec3 v2 = vor(uv + .2, vec2(160.));
    float grav = smoothstep(.3, .1, v2.x) * step(.4, v2.z);
    c = mix(c, mix(vec3(.55, .5, .44), vec3(.72, .66, .58), v.z), peb * .8);
    c = mix(c, c * 1.15, grav * .4);
    float dry = cracks(uv, 6., .012, .5, 8.);
    c = mix(c, c * .55, dry);
    s.alb = c * (.92 + .12 * fine);
    s.h = .4 + (mid - .5) * .3 + peb * .35 + grav * .12 + (fine - .5) * .1 - dry * .2;
    s.r = .97 - peb * .1;
  `},
  // ---------------------------------------------------------------- RUBBER
  rubber: { size: 1, res: 256, depth: 0.002, cavity: 1.0, code: `
    float big = fbm(uv, 3., 4), fine = fbm(uv, 160., 2);
    float dust = smoothstep(.5, .85, fbm(uv + .4, 6., 4));
    vec3 c = vec3(.10, .10, .10) * (.85 + .3 * fine);
    c = mix(c, vec3(.35, .31, .26), dust * .5);
    s.alb = c; s.r = .85 + dust * .1; s.h = .5 + (fine - .5) * .2;
  `},
  // ---------------------------------------------------------------- SKIN (tintable)
  skin: { size: .5, res: 256, depth: 0.0006, cavity: .6, code: `
    float big = fbm(uv, 3., 4), mid = fbm(uv + .2, 16., 4), pores = vor(uv, vec2(180.)).x;
    vec3 c = vec3(.86, .80, .76) * (.92 + .1 * big);
    c = mix(c, c * vec3(1., .86, .82), smoothstep(.5, .8, mid) * .4);
    s.alb = c; s.k = 1.;
    s.r = .55 + (mid - .5) * .15;
    s.h = .5 + smoothstep(.0, .3, pores) * .2 + (mid - .5) * .1;
  `},
  // ---------------------------------------------------------------- UNIFORM CLOTH: arid multi-tone camo on twill
  cloth_uniform: { size: .6, res: 512, depth: 0.0012, cavity: 1.0, code: `
    float n1 = fbm(uv, 5., 5), n2 = fbm(uv + 3.3, 7., 5), n3 = fbm(uv + 7.7, 10., 4);
    vec3 base = vec3(.70, .64, .52), c1 = vec3(.56, .50, .38), c2 = vec3(.43, .39, .29), c3 = vec3(.32, .27, .21), c4 = vec3(.78, .74, .64);
    if (uVariant > .5 && uVariant < 1.5) { base = vec3(.42, .44, .36); c1 = vec3(.33, .36, .28); c2 = vec3(.26, .28, .22); c3 = vec3(.18, .19, .16); c4 = vec3(.5, .5, .42); }
    if (uVariant > 1.5) { base = vec3(.42, .42, .42); c1 = vec3(.34, .34, .35); c2 = vec3(.26, .26, .27); c3 = vec3(.17, .17, .18); c4 = vec3(.55, .55, .55); }
    vec3 c = base;
    c = mix(c, c1, smoothstep(.5, .53, n1));
    c = mix(c, c2, smoothstep(.56, .59, n2));
    c = mix(c, c3, smoothstep(.6, .62, n3) * .9);
    c = mix(c, c4, smoothstep(.62, .64, fbm(uv + 1.9, 8., 4)) * .7);
    // twill weave
    float tw = sin((uv.x + uv.y) * 6.283 * 180.) * .5 + .5;
    float thread = fbm2(uv, vec2(300., 4.), 2);
    float wear = smoothstep(.55, .85, fbm(uv + .5, 4., 4));
    float dirt = smoothstep(.5, .85, fbm(uv + 2.5, 3., 5));
    c *= .9 + .1 * tw; c *= .95 + .08 * thread;
    c = mix(c, c * 1.12 + .03, wear * .4);
    c = mix(c, c * vec3(.75, .7, .62), dirt * .5);
    s.alb = c; s.k = 1.;
    s.r = .9 - tw * .04;
    s.h = .5 + tw * .2 + (thread - .5) * .15;
  `},
  // ---------------------------------------------------------------- GEAR: cordura nylon / webbing with stitching
  gear: { size: .5, res: 256, depth: 0.0012, cavity: 1.2, code: `
    float big = fbm(uv, 3., 4);
    vec2 w = uv * 160.; vec2 fw = fract(w);
    float weave = sin(fw.x * 3.14159) * sin(fw.y * 3.14159);
    float web = step(.5, fract(uv.y * 8.));
    float stitch = step(.55, fract(uv.x * 80.)) * (1. - smoothstep(0., .02, abs(fract(uv.y * 8.) - .06)));
    vec3 c = vec3(.46, .41, .31) * (.88 + .16 * big) * (.9 + .12 * weave);
    c = mix(c, c * .85, web * .4);
    c = mix(c, c * 1.3, stitch * .5);
    float dirt = smoothstep(.5, .85, fbm(uv + 1.5, 4., 5));
    c = mix(c, c * vec3(.75, .7, .62), dirt * .5);
    s.alb = c; s.k = 1.;
    s.r = .78 + dirt * .1;
    s.h = .5 + weave * .2 + web * .1 + stitch * .1;
  `},
  // ---------------------------------------------------------------- COBBLE: worn stone setts in sandy grout (dusk road)
  cobble: { size: 1.8, res: 1024, depth: 0.02, cavity: 2.2, code: `
    vec4 b = bond(uv, vec2(7., 8.), .5);
    float e = edgeDist(b.xy, vec2(.26, .225)) - .012;
    float face = smoothstep(0., .03, e);
    float dome = sin(b.xy.x * 3.14159) * sin(b.xy.y * 3.14159);
    float big = fbm(uv, 3., 4), fine = fbm(uv, 220., 2), mid = fbm(uv + b.z, 40., 3);
    vec3 stone = mix(vec3(.40, .42, .46), vec3(.56, .52, .46), b.z) * (.82 + .3 * mid) * (.92 + .14 * fine);
    stone = mix(stone, stone * vec3(.9, .95, 1.08), smoothstep(.5, .85, big) * .5);
    vec3 grout = vec3(.30, .27, .21) * (.8 + .35 * fbm(uv + .4, 90., 3));
    float sand = smoothstep(.55, .85, fbm(uv + .7, 5., 4));
    grout = mix(grout, vec3(.58, .50, .38), sand * .6);
    vec3 c = mix(grout, stone, face);
    c = mix(c, vec3(.58, .50, .38), sand * (1. - face) * .5);
    s.alb = c;
    s.h = .22 + face * (.45 + .33 * dome) + (fine - .5) * .06;
    s.r = mix(.96, .52 + (1. - dome) * .25 + (mid - .5) * .12, face);
    s.ao = mix(.45, 1., face);
  `},
  // ---------------------------------------------------------------- SAND: packed sandy earth, wind ripples, grit
  sand: { size: 2.5, res: 512, depth: 0.012, cavity: 1.6, code: `
    float big = fbm(uv, 3., 5), mid = fbm(uv + .5, 16., 4), fine = fbm(uv, 300., 2);
    float warp = fbm(uv + .2, 4., 3);
    float ripple = sin((uv.y + warp * .12) * 6.283 * 22. + sin(uv.x * 6.283 * 3.) * 1.5) * .5 + .5;
    vec3 c = mix(vec3(.66, .56, .41), vec3(.80, .70, .52), big);
    c *= .88 + .2 * mid + .1 * fine + ripple * .05;
    vec3 v = vor(uv + .3, vec2(90.));
    float peb = smoothstep(.3, .12, v.x) * step(.62, v.z);
    c = mix(c, mix(vec3(.5, .46, .4), vec3(.7, .64, .54), v.z), peb * .8);
    float clump = smoothstep(.6, .85, fbm(uv + .8, 24., 4));
    c = mix(c, c * .78, clump * .5);
    s.alb = c;
    s.h = .45 + (mid - .5) * .3 + ripple * .1 + peb * .3 + clump * .15 + (fine - .5) * .08;
    s.r = .97 - peb * .08;
  `},
  // ---------------------------------------------------------------- ROOFTILE: weathered flat clay shingles
  rooftile: { size: 2.2, res: 512, depth: 0.016, cavity: 2.0, code: `
    vec4 b = bond(uv, vec2(12., 14.), 0.);
    float e = edgeDist(b.xy, vec2(.18, .16)) - .004;
    float face = smoothstep(0., .008, e);
    float lip = smoothstep(.22, .0, b.xy.y);
    float big = fbm(uv, 3., 4), fine = fbm(uv + b.z, 60., 3);
    vec3 c = mix(vec3(.48, .30, .22), vec3(.62, .42, .30), b.z) * (.85 + .25 * fine);
    float moss = smoothstep(.5, .85, fbm(uv + .6, 6., 4));
    c = mix(c, vec3(.36, .40, .28), moss * .45);
    c = mix(c, c * .55, lip * .7);
    vec3 gap = vec3(.16, .13, .10);
    s.alb = mix(gap, c, face);
    s.h = .3 + face * (.35 + .3 * b.xy.y) - lip * .15 + (fine - .5) * .05;
    s.r = .82 - lip * .1 + (big - .5) * .1;
    s.ao = mix(.4, 1., face) * (1. - lip * .35);
  `},
  // ---------------------------------------------------------------- AWNING: checked canvas (tintable; variant 1 = woven stripe mask)
  awning: { size: 0.9, res: 512, depth: 0.0015, cavity: 1.2, code: `
    vec2 w = uv * 260.;
    float weave = sin(fract(w.x) * 3.14159) * sin(fract(w.y) * 3.14159);
    float big = fbm(uv, 3., 4);
    float check = max(step(.92, fract(uv.x * 3.)), step(.92, fract(uv.y * 3.)));
    vec3 c = vec3(.88, .86, .79) * (.88 + .16 * big) * (.92 + .08 * weave);
    c = mix(c, vec3(.30, .42, .50) * (.9 + .15 * weave), check * .85);
    float stain = smoothstep(.6, .88, fbm(uv + 1.3, 4., 4));
    c = mix(c, c * vec3(.66, .60, .50), stain * .5);
    s.alb = c;
    s.k = uVariant > .5 ? step(.5, fract(uv.x * 4.)) : 1.;
    s.h = .5 + weave * .18 + (big - .5) * .12;
    s.r = .92 - weave * .04;
  `},
  // ---------------------------------------------------------------- MACRO: low-frequency variation for tiling breakup (internal)
  __macro: { size: 64, res: 256, depth: 0.0, cavity: 0., linear: true, code: `
    s.alb = vec3(fbm(uv, 4., 6), fbm(uv + 3.7, 8., 5), fbm(uv + 7.1, 16., 4));
    s.k = fbm(uv + 1.1, 32., 3);
  `},
};
// wood_dark shares the wood generator with the dark-varnished palette.
GENERATORS.wood_dark = { ...GENERATORS.wood, params: [1, 0, 0, 0] };
