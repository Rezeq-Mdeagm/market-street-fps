// Static layout data for the market street. See CONTRACTS.md for the coordinate frame.
// s = +1 east side (x > 0), -1 west side. z0 < z1. Facades start at |x| = fx, backs at |x| = BACK_X.

export const ROAD_HALF = 4.5;
export const KERB_H = 0.15;
export const SIDEWALK_X = 8;
export const BACK_X = 20;          // building backs
export const OUTER_X = 24;         // outer compound wall (inner face)
export const END_Z = 62.5;         // end gates (inner faces at ±END_Z)

// Dusk palette: cooler, desaturated plaster with teal / terracotta accents (jewel awnings + warm practicals pop).
export const FACADE = {
  cream: 0xdccdb4, ochre: 0xc2a06e, rose: 0xb08a7c, sage: 0xa8b096, sand: 0xcdbb9c, white: 0xd6d8d2, blue: 0x93a7ba,
  umber: 0x9d8068, teal: 0x6f9a94, terracotta: 0xb57a5c,
};

// Buildings. upper: number of upper storeys above the ground floor. enter: interior type.
export const BUILDINGS = [
  // east
  { id: 'E1', s: 1, z0: 46, z1: 66, upper: 2, color: 'sand', bal: 0.5 },
  { id: 'E2', s: 1, z0: 30, z1: 42, upper: 1, color: 'rose', enter: 'cafe' },
  { id: 'E3', s: 1, z0: 17, z1: 30, upper: 3, color: 'cream', bal: 0.6 },
  { id: 'E4', s: 1, z0: 4, z1: 17, upper: 2, color: 'teal', raw: true },
  { id: 'E5', s: 1, z0: -14, z1: 0, upper: 1, color: 'terracotta' },
  { id: 'E6', s: 1, z0: -30, z1: -14, upper: 2, color: 'white', bal: 0.5 },
  { id: 'E7', s: 1, z0: -48, z1: -34, upper: 3, color: 'umber', raw: true },
  { id: 'E8', s: 1, z0: -66, z1: -48, upper: 1, color: 'sage' },
  // west
  { id: 'W1', s: -1, z0: 48, z1: 66, upper: 1, color: 'white' },
  { id: 'W2', s: -1, z0: 34, z1: 48, upper: 2, color: 'ochre', enter: 'shop' },
  { id: 'W3', s: -1, z0: 16, z1: 30, upper: 3, color: 'sand', bal: 0.6 },
  { id: 'W4', s: -1, z0: 2, z1: 16, upper: 1, color: 'teal', enter: 'workshop' },
  { id: 'W5', s: -1, z0: -16, z1: -2, upper: 2, color: 'rose', bal: 0.4 },
  { id: 'W6', s: -1, z0: -34, z1: -16, upper: 1, color: 'cream', raw: true },
  { id: 'W7', s: -1, z0: -50, z1: -34, upper: 3, color: 'blue', bal: 0.5 },
  { id: 'W8', s: -1, z0: -66, z1: -54, upper: 2, color: 'sand' },
];

// Cross alleys (gaps between buildings) connecting the street to the back alleys.
export const ALLEYS = [
  { s: 1, z0: 42, z1: 46 }, { s: 1, z0: 0, z1: 4 }, { s: 1, z0: -34, z1: -30 },
  { s: -1, z0: 30, z1: 34 }, { s: -1, z0: -2, z1: 2 }, { s: -1, z0: -54, z1: -50 },
];

export const GROUND_H = 4.0;   // ground floor storey height (floor-to-floor from y=0)
export const STOREY_H = 3.25;
export const buildingHeight = (b) => GROUND_H + b.upper * STOREY_H;
