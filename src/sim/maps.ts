import { TILE } from './constants.ts';

// Tile codes
export const T_EMPTY = 0;
export const T_SOLID = 1;
export const T_PLAT = 2; // one-way platform

export interface MapDef {
  id: string;
  name: string;
  theme: { sky: [number, number]; rock: number; rockDark: number; top: number; plat: number; hills: number };
  /** left half of the map; mirrored to build the right half */
  half: string[];
}

export interface Spot { x: number; y: number }

export interface GameMap {
  id: string;
  name: string;
  theme: MapDef['theme'];
  cols: number;
  rows: number;
  width: number;
  height: number;
  tiles: Uint8Array;
  spawns: Spot[];
  weaponSpots: Spot[];
  healthSpots: Spot[];
}

// Legend: '#' rock, '=' one-way platform, 'S' spawn, 'W' weapon spawn, 'H' health pack, anything else empty.
export const MAP_DEFS: MapDef[] = [
  {
    id: 'quarry',
    name: 'Sunset Quarry',
    theme: { sky: [0x2a3a6e, 0xf0a070], rock: 0x7a5a48, rockDark: 0x523a30, top: 0x8bc34a, plat: 0xc9a36b, hills: 0x4a4070 },
    half: [
      '........................................',
      '........................................',
      '......W.................................',
      '....=======.............................',
      '..........................H.............',
      '..S....................=========........',
      '#####...............................####',
      '....#.........======................#...',
      '....#...............................#...',
      '....######.....................W....#...',
      '...................######...=========...',
      '...........S.......#....................',
      '....=====..........#....................',
      '...................#.....######.........',
      '##.................#.........#..........',
      '####......######...####......#....S.....',
      '####......#....#.............#####......',
      '#####.....#.W..#......=====.............',
      '#####.....#....####.....................',
      '#####=====#.........................####',
      '#####..........S.........######.....#...',
      '######.................###....#.....#...',
      '#######.....#######....#......#......H..',
      '#######.....#.....#....#..W...#=====....',
      '#######.....#.....#....#......#.........',
      '#######..S..#.....######......########..',
      '########....#...........................',
      '########....#.....=====.................',
      '########....####.................#######',
      '#########..........S.....H.......#......',
      '##########.............#######...#......',
      '##############..........................',
      '########################################',
    ],
  },
  {
    id: 'towers',
    name: 'Sky Towers',
    theme: { sky: [0x103050, 0x60b0e0], rock: 0x5a6a80, rockDark: 0x3a4658, top: 0x9ad0ff, plat: 0xd0d8e0, hills: 0x284868 },
    half: [
      '..................................',
      '..................................',
      '....W...................H.........',
      '..=====..............=======......',
      '..................................',
      '.........####.....................',
      '..S......#..#.................####',
      '######...#..#=====...S........#...',
      '.........#..#.................#...',
      '.........#..#.........W.......#...',
      '...=====.####.....=========...#...',
      '..............................=...',
      '..........................=====...',
      '.....S............................',
      '######.......=======..............',
      '.....#..................####......',
      '.....#..W...............#..#......',
      '.....#=====......S......#..#=====.',
      '........................#..#......',
      '..=====.........#########..#......',
      '................#..........#......',
      '................#...H......#......',
      '.......S........#===========......',
      '#########.................. ......',
      '........#.........................',
      '........#.....=====........====...',
      '..W.....#.........................',
      '=====...#..S..............W.......',
      '........##########.......=====....',
      '..................................',
      '......=====..........#####........',
      '.....................#...#........',
      '..S..............S...#...#....H...',
      '##########.......#####...#####....',
      '##########.......#................',
      '##########=======#................',
      '##################################',
    ],
  },
  {
    id: 'caves',
    name: 'Deep Caverns',
    theme: { sky: [0x1a1020, 0x503050], rock: 0x6a4a6a, rockDark: 0x402a40, top: 0xc070e0, plat: 0xa08070, hills: 0x2a1830 },
    half: [
      '......................................',
      '..W.........................H.........',
      '=====..................=========......',
      '..............S.......................',
      '..S.......########.............#######',
      '#######...#......#.............#......',
      '#######...#......#######.......#......',
      '###########..W.........#.....S........',
      '###########.........=====..........###',
      '#######..........#...........#########',
      '###.......====...##########..#########',
      '###.S.......................####.....#',
      '#######..................W..........#.',
      '#########.......######....=====.....#.',
      '##########.....##########...........#.',
      '###...........#################..####.',
      '###..H........######......########....',
      '###=====.....######...S.........###...',
      '###..........#####.....=====...........',
      '#######...#######......................',
      '#######...########.....#######....W...',
      '###.S.....##########...#######..=====.',
      '###......############..###............',
      '######.....#########.......S...#######',
      '#######.......####.......####...######',
      '########..W............######.....####',
      '#########=======.......######.......##',
      '###############....H..#########.......',
      '################.....###########......',
      '#################..S.....####.........',
      '######################..........######',
      '######################################',
    ],
  },
];

export function buildMap(def: MapDef): GameMap {
  const halfW = Math.max(...def.half.map((r) => r.length));
  const inner = def.half.map((r) => {
    const left = r.padEnd(halfW, '.').slice(0, halfW);
    return left + left.split('').reverse().join('');
  });
  const cols = halfW * 2 + 2;
  const rows = inner.length + 2;
  const tiles = new Uint8Array(cols * rows);
  const spawns: Spot[] = [];
  const weaponSpots: Spot[] = [];
  const healthSpots: Spot[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let ch = '#';
      if (r > 0 && r < rows - 1 && c > 0 && c < cols - 1) ch = inner[r - 1][c - 1];
      let t = T_EMPTY;
      if (ch === '#') t = T_SOLID;
      else if (ch === '=') t = T_PLAT;
      tiles[r * cols + c] = t;
      const spot = { x: c * TILE + TILE / 2, y: (r + 1) * TILE };
      if (ch === 'S') spawns.push(spot);
      else if (ch === 'W') weaponSpots.push({ x: spot.x, y: spot.y - 10 });
      else if (ch === 'H') healthSpots.push({ x: spot.x, y: spot.y - 10 });
    }
  }
  // Drop spawn points to the floor beneath them
  for (const s of spawns) {
    let r = Math.floor((s.y - 1) / TILE);
    const c = Math.floor(s.x / TILE);
    while (r < rows - 1 && tiles[(r + 1) * cols + c] === T_EMPTY) r++;
    s.y = (r + 1) * TILE;
  }
  return { id: def.id, name: def.name, theme: def.theme, cols, rows, width: cols * TILE, height: rows * TILE, tiles, spawns, weaponSpots, healthSpots };
}

const cache = new Map<string, GameMap>();
export function getMap(id: string): GameMap {
  let m = cache.get(id);
  if (!m) {
    const def = MAP_DEFS.find((d) => d.id === id) ?? MAP_DEFS[0];
    m = buildMap(def);
    cache.set(id, m);
  }
  return m;
}

export function tileAt(m: GameMap, c: number, r: number): number {
  if (c < 0 || r < 0 || c >= m.cols || r >= m.rows) return T_SOLID;
  return m.tiles[r * m.cols + c];
}

export function solidAtPx(m: GameMap, x: number, y: number): boolean {
  return tileAt(m, Math.floor(x / TILE), Math.floor(y / TILE)) === T_SOLID;
}

/** True if the straight line between two points is free of solid tiles. */
export function lineOfSight(m: GameMap, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const steps = Math.ceil(dist / (TILE / 3));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (solidAtPx(m, x0 + dx * t, y0 + dy * t)) return false;
  }
  return true;
}
