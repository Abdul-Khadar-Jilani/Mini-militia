import { MAP_DEFS, buildMap, T_SOLID } from '../src/sim/maps.ts';
import { TILE } from '../src/sim/constants.ts';
let bad = false;
for (const d of MAP_DEFS) {
  const m = buildMap(d);
  const free = (c: number, r: number) => c > 0 && r > 1 && c < m.cols - 1 && r < m.rows - 1 && m.tiles[r * m.cols + c] !== T_SOLID && m.tiles[(r - 1) * m.cols + c] !== T_SOLID;
  const seen = new Uint8Array(m.cols * m.rows);
  const s0 = m.spawns[0];
  const q: number[] = [Math.floor(s0.x / TILE) + (Math.floor(s0.y / TILE) - 1) * m.cols];
  seen[q[0]] = 1;
  while (q.length) {
    const i = q.pop()!; const c = i % m.cols, r = (i / m.cols) | 0;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nc = c + dc, nr = r + dr, ni = nr * m.cols + nc;
      if (!seen[ni] && free(nc, nr)) { seen[ni] = 1; q.push(ni); }
    }
  }
  const check = (name: string, x: number, y: number) => {
    const c = Math.floor(x / TILE), r = Math.floor((y - 1) / TILE);
    if (!seen[r * m.cols + c] && !seen[(r + 1) * m.cols + c]) { console.log(`  ${d.id}: unreachable ${name} at col ${c} row ${r}`); bad = true; }
  };
  m.spawns.forEach((s) => check('spawn', s.x, s.y));
  m.weaponSpots.forEach((s) => check('weapon', s.x, s.y + 10));
  m.healthSpots.forEach((s) => check('health', s.x, s.y + 10));
  console.log(`${d.id}: ${m.cols}x${m.rows}, spawns=${m.spawns.length}, weapons=${m.weaponSpots.length}, health=${m.healthSpots.length}`);
  if (process.argv.includes('--print')) {
    for (let r = 0; r < m.rows; r++) {
      let line = '';
      for (let c = 0; c < m.cols; c++) { const t = m.tiles[r * m.cols + c]; line += t === 1 ? '#' : t === 2 ? '=' : seen[r * m.cols + c] ? ' ' : 'x'; }
      console.log(line);
    }
  }
}
process.exit(bad ? 1 : 0);
