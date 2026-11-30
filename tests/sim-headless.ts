// Headless simulation smoke test: bots fight on every map; checks for NaNs, out-of-bounds and that combat happens.
import { World } from '../src/sim/world.ts';
import { BotBrain, BOT_NAMES } from '../src/sim/bot.ts';
import { MAP_DEFS } from '../src/sim/maps.ts';
import { DEFAULT_SETTINGS } from '../src/sim/types.ts';
import { TICK_RATE } from '../src/sim/constants.ts';

let failed = false;
for (const def of MAP_DEFS) {
  for (const mode of ['ffa', 'tdm', 'koth'] as const) {
    const w = new World({ ...DEFAULT_SETTINGS, map: def.id, mode, killLimit: 0, timeLimit: 0 });
    const diffs = ['easy', 'medium', 'hard'] as const;
    for (let i = 0; i < 6; i++) w.addPlayer(BOT_NAMES[i], 0xffffff, new BotBrain(diffs[i % 3]));
    const visited = new Map<number, Set<string>>();
    let shots = 0;
    const seconds = 180;
    for (let t = 0; t < seconds * TICK_RATE; t++) {
      w.step();
      for (const e of w.events) if (e.e === 'shot') shots++;
      w.events.length = 0;
      for (const p of w.players.values()) {
        const m = p.move;
        if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) { console.error('NaN position', def.id, p.name); failed = true; }
        if (p.alive && (m.x < 0 || m.y < 0 || m.x > w.map.width || m.y > w.map.height)) { console.error('OOB', def.id, p.name, m.x, m.y); failed = true; }
        if (p.alive) {
          let s = visited.get(p.id); if (!s) visited.set(p.id, (s = new Set()));
          s.add(Math.floor(m.x / 160) + ',' + Math.floor(m.y / 160));
        }
      }
    }
    const kills = [...w.players.values()].reduce((a, p) => a + p.deaths, 0);
    const cover = [...visited.values()].map((s) => s.size);
    console.log(`${def.id.padEnd(8)} ${mode}  deaths=${kills} shots=${shots} cells-visited per bot=${cover.join(',')} ` +
      [...w.players.values()].map((p) => `${p.name}:${p.kills}/${p.deaths}`).join(' '));
    if (kills < 10) { console.error('Too little combat on', def.id); failed = true; }
    if (mode === 'koth') {
      console.log(`         hill points red/blue = ${w.hill.join('/')}`);
      if (w.hill[0] + w.hill[1] < 20) { console.error('Bots do not take the hill on', def.id); failed = true; }
    }
  }
}
process.exit(failed ? 1 : 0);
