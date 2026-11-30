import Phaser from 'phaser';
import type { GameMap } from '../sim/maps.ts';
import { TILE } from '../sim/constants.ts';

const hex = (c: number, a = 1) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;
const shade = (c: number, f: number) => {
  const r = Math.min(255, Math.max(0, ((c >> 16) & 255) * f)) | 0;
  const g = Math.min(255, Math.max(0, ((c >> 8) & 255) * f)) | 0;
  const b = Math.min(255, Math.max(0, (c & 255) * f)) | 0;
  return (r << 16) | (g << 8) | b;
};

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const t = scene.textures.createCanvas(key, w, h)!;
  const ctx = t.getContext();
  draw(ctx);
  t.refresh();
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Static textures shared by all maps. */
export function makeTextures(scene: Phaser.Scene) {
  if (scene.textures.exists('body')) return;
  // body (white, tinted per player)
  canvasTex(scene, 'body', 22, 24, (g) => {
    g.fillStyle = '#fff'; rr(g, 1, 1, 20, 22, 7); g.fill();
    g.fillStyle = 'rgba(0,0,0,0.18)'; rr(g, 1, 14, 20, 9, 5); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 2; rr(g, 1, 1, 20, 22, 7); g.stroke();
  });
  // head: skin + visor
  canvasTex(scene, 'face', 20, 20, (g) => {
    g.fillStyle = '#f2c79a'; g.beginPath(); g.arc(10, 10, 8.5, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#20303a'; rr(g, 9, 6, 10, 6, 3); g.fill();
    g.fillStyle = '#8fe3ff'; rr(g, 12, 7, 6, 3, 1.5); g.fill();
  });
  // helmet (white, tinted)
  canvasTex(scene, 'helmet', 22, 12, (g) => {
    g.fillStyle = '#fff'; g.beginPath(); g.arc(11, 11, 10, Math.PI, 0); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 2; g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(4, 4, 5, 2);
  });
  canvasTex(scene, 'leg', 8, 16, (g) => {
    g.fillStyle = '#2b2f3a'; rr(g, 1, 0, 6, 14, 3); g.fill();
    g.fillStyle = '#111'; rr(g, 0, 11, 8, 5, 2); g.fill();
  });
  canvasTex(scene, 'jetpack', 12, 22, (g) => {
    g.fillStyle = '#5d6470'; rr(g, 1, 1, 10, 18, 3); g.fill();
    g.strokeStyle = '#222'; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = '#ff9f1a'; g.fillRect(3, 4, 6, 3);
    g.fillStyle = '#333'; g.fillRect(3, 18, 6, 4);
  });
  canvasTex(scene, 'flame', 14, 30, (g) => {
    const grd = g.createLinearGradient(0, 0, 0, 30);
    grd.addColorStop(0, '#fff7c0'); grd.addColorStop(0.4, '#ffb020'); grd.addColorStop(1, 'rgba(255,60,0,0)');
    g.fillStyle = grd; g.beginPath(); g.moveTo(2, 0); g.quadraticCurveTo(7, 40, 12, 0); g.fill();
  });
  // weapons: drawn pointing right, grip at (6, h/2)
  const gun = (key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => canvasTex(scene, key, w, h, (g) => {
    // arm/hand
    g.fillStyle = '#f2c79a'; g.beginPath(); g.arc(5, h / 2 + 2, 4, 0, Math.PI * 2); g.fill();
    draw(g);
  });
  gun('gun-pistol', 30, 14, (g) => { g.fillStyle = '#3a3f4a'; g.fillRect(6, 4, 18, 5); g.fillRect(6, 4, 5, 9); g.fillStyle = '#777'; g.fillRect(20, 4, 4, 2); });
  gun('gun-smg', 38, 16, (g) => { g.fillStyle = '#2f3540'; g.fillRect(6, 4, 26, 6); g.fillRect(8, 6, 5, 10); g.fillRect(16, 9, 4, 7); g.fillStyle = '#556'; g.fillRect(30, 6, 7, 2); });
  gun('gun-shotgun', 44, 14, (g) => { g.fillStyle = '#6b4a2b'; g.fillRect(2, 5, 12, 6); g.fillStyle = '#3a3a40'; g.fillRect(12, 4, 30, 4); g.fillRect(14, 8, 18, 3); });
  gun('gun-sniper', 56, 16, (g) => { g.fillStyle = '#3c4a3a'; g.fillRect(2, 6, 14, 6); g.fillStyle = '#2a2e34'; g.fillRect(14, 6, 40, 3); g.fillRect(16, 2, 14, 4); g.fillStyle = '#9fd8ff'; g.fillRect(28, 3, 2, 2); });
  gun('gun-rocket', 50, 18, (g) => { g.fillStyle = '#4b6b3b'; rr(g, 4, 3, 44, 10, 4); g.fill(); g.fillStyle = '#2b3b23'; g.fillRect(14, 12, 5, 6); g.fillStyle = '#c33'; g.fillRect(44, 4, 4, 8); });
  gun('gun-flamer', 46, 18, (g) => { g.fillStyle = '#c23b22'; rr(g, 6, 2, 12, 12, 5); g.fill(); g.fillStyle = '#3a3f4a'; g.fillRect(16, 6, 24, 5); g.fillRect(9, 12, 5, 6); g.fillStyle = '#ffb020'; g.fillRect(40, 5, 5, 7); });
  gun('gun-laser', 48, 14, (g) => { g.fillStyle = '#e8eef5'; rr(g, 6, 3, 34, 7, 3); g.fill(); g.fillStyle = '#2a2e34'; g.fillRect(8, 8, 5, 6); g.fillStyle = '#39e6ff'; g.fillRect(14, 5, 22, 2); g.fillRect(40, 4, 6, 5); });
  // power-ups
  const power = (key: string, color: string, draw: (g: CanvasRenderingContext2D) => void) => canvasTex(scene, key, 30, 30, (g) => {
    const grd = g.createRadialGradient(15, 15, 3, 15, 15, 15); grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.5, color); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(15, 15, 15, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(15, 15, 11, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#1a1a2e'; draw(g);
  });
  power('pw-shield', '#5ad1ff', (g) => { g.beginPath(); g.moveTo(15, 7); g.lineTo(22, 10); g.quadraticCurveTo(22, 19, 15, 23); g.quadraticCurveTo(8, 19, 8, 10); g.closePath(); g.fill(); });
  power('pw-speed', '#ffe14a', (g) => { g.beginPath(); g.moveTo(17, 6); g.lineTo(9, 16); g.lineTo(14, 16); g.lineTo(12, 24); g.lineTo(21, 13); g.lineTo(16, 13); g.closePath(); g.fill(); });
  power('pw-damage', '#ff4b6e', (g) => { g.font = 'bold 12px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('2×', 15, 16); });
  canvasTex(scene, 'bubble', 64, 64, (g) => {
    const grd = g.createRadialGradient(32, 32, 20, 32, 32, 31); grd.addColorStop(0, 'rgba(90,209,255,0)'); grd.addColorStop(0.8, 'rgba(90,209,255,0.25)'); grd.addColorStop(1, 'rgba(180,240,255,0.8)');
    g.fillStyle = grd; g.beginPath(); g.arc(32, 32, 31, 0, Math.PI * 2); g.fill();
  });
  canvasTex(scene, 'beam', 32, 6, (g) => { const grd = g.createLinearGradient(0, 0, 0, 6); grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(0.5, '#ffffff'); grd.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = grd; g.fillRect(0, 0, 32, 6); });
  // projectiles & fx
  canvasTex(scene, 'bullet', 14, 4, (g) => { const grd = g.createLinearGradient(0, 0, 14, 0); grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(1, '#fff'); g.fillStyle = grd; rr(g, 0, 0, 14, 4, 2); g.fill(); });
  canvasTex(scene, 'rocket', 20, 8, (g) => { g.fillStyle = '#d8d8d8'; rr(g, 2, 1, 15, 6, 3); g.fill(); g.fillStyle = '#d33'; g.beginPath(); g.moveTo(16, 1); g.lineTo(20, 4); g.lineTo(16, 7); g.fill(); g.fillStyle = '#555'; g.fillRect(0, 0, 4, 8); });
  canvasTex(scene, 'grenade', 12, 12, (g) => { g.fillStyle = '#3e5a2a'; g.beginPath(); g.arc(6, 7, 5, 0, Math.PI * 2); g.fill(); g.fillStyle = '#999'; g.fillRect(4, 0, 4, 3); g.strokeStyle = '#1b2a12'; g.lineWidth = 1; g.beginPath(); g.arc(6, 7, 5, 0, Math.PI * 2); g.stroke(); });
  canvasTex(scene, 'dot', 8, 8, (g) => { g.fillStyle = '#fff'; g.beginPath(); g.arc(4, 4, 4, 0, Math.PI * 2); g.fill(); });
  canvasTex(scene, 'puff', 32, 32, (g) => { const grd = g.createRadialGradient(16, 16, 2, 16, 16, 16); grd.addColorStop(0, 'rgba(255,255,255,0.9)'); grd.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = grd; g.fillRect(0, 0, 32, 32); });
  canvasTex(scene, 'ring', 64, 64, (g) => { g.strokeStyle = '#fff'; g.lineWidth = 6; g.beginPath(); g.arc(32, 32, 28, 0, Math.PI * 2); g.stroke(); });
  canvasTex(scene, 'flash', 24, 24, (g) => { const grd = g.createRadialGradient(12, 12, 1, 12, 12, 12); grd.addColorStop(0, '#fff'); grd.addColorStop(0.4, 'rgba(255,220,120,0.9)'); grd.addColorStop(1, 'rgba(255,140,0,0)'); g.fillStyle = grd; g.fillRect(0, 0, 24, 24); });
  canvasTex(scene, 'casing', 6, 3, (g) => { g.fillStyle = '#e8c060'; g.fillRect(0, 0, 6, 3); g.fillStyle = '#a07830'; g.fillRect(0, 0, 1.5, 3); });
  canvasTex(scene, 'chunk', 6, 6, (g) => { g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, 2); g.lineTo(3, 0); g.lineTo(6, 3); g.lineTo(4, 6); g.lineTo(1, 5); g.fill(); });
  canvasTex(scene, 'medkit', 22, 18, (g) => { g.fillStyle = '#fff'; rr(g, 1, 1, 20, 16, 4); g.fill(); g.strokeStyle = '#333'; g.lineWidth = 1.5; g.stroke(); g.fillStyle = '#e33'; g.fillRect(9, 4, 4, 10); g.fillRect(6, 7, 10, 4); });
  canvasTex(scene, 'glow', 48, 20, (g) => { const grd = g.createRadialGradient(24, 10, 1, 24, 10, 24); grd.addColorStop(0, 'rgba(255,255,200,0.55)'); grd.addColorStop(1, 'rgba(255,255,200,0)'); g.fillStyle = grd; g.fillRect(0, 0, 48, 20); });
}

/** Tileset + background for a specific map theme. */
export function makeMapTextures(scene: Phaser.Scene, m: GameMap) {
  const th = m.theme;
  // tiles are drawn on a scratch canvas, then copied into 1px-extruded cells to avoid seams
  const scratch = document.createElement('canvas');
  scratch.width = TILE * 4; scratch.height = TILE;
  ((g: CanvasRenderingContext2D) => {
    // 1 = rock interior, 2 = rock with grass top, 3 = platform
    const rock = (ox: number) => {
      g.fillStyle = hex(th.rock); g.fillRect(ox, 0, TILE, TILE);
      g.fillStyle = hex(th.rockDark, 0.6);
      g.fillRect(ox + 4, 6, 8, 5); g.fillRect(ox + 18, 16, 9, 6); g.fillRect(ox + 6, 22, 6, 4);
      g.fillStyle = hex(shade(th.rock, 1.18), 0.5); g.fillRect(ox + 20, 4, 6, 3); g.fillRect(ox + 3, 15, 5, 3);
    };
    rock(TILE);
    rock(TILE * 2);
    g.fillStyle = hex(th.top); g.fillRect(TILE * 2, 0, TILE, 7);
    g.fillStyle = hex(shade(th.top, 0.7)); g.fillRect(TILE * 2, 7, TILE, 3);
    for (let i = 0; i < 6; i++) { g.fillStyle = hex(th.top); g.fillRect(TILE * 2 + 2 + i * 5, 9, 3, 3 + (i % 3) * 2); }
    // platform
    const px = TILE * 3;
    g.fillStyle = hex(th.plat); rr(g, px, 0, TILE, 10, 3); g.fill();
    g.fillStyle = hex(shade(th.plat, 0.65)); g.fillRect(px, 7, TILE, 3);
    g.fillStyle = hex(shade(th.plat, 0.5)); g.fillRect(px + 4, 10, 3, 8); g.fillRect(px + TILE - 7, 10, 3, 8);
  })(scratch.getContext('2d')!);
  const cell = TILE + 2;
  canvasTex(scene, 'tiles-' + m.id, cell * 4, cell, (g) => {
    for (let i = 0; i < 4; i++) {
      const sx = i * TILE, dx = i * cell + 1;
      g.drawImage(scratch, sx, 0, TILE, TILE, dx, 1, TILE, TILE);
      g.drawImage(scratch, sx, 0, TILE, 1, dx, 0, TILE, 1);
      g.drawImage(scratch, sx, TILE - 1, TILE, 1, dx, TILE + 1, TILE, 1);
      g.drawImage(g.canvas, dx, 0, 1, cell, dx - 1, 0, 1, cell);
      g.drawImage(g.canvas, dx + TILE - 1, 0, 1, cell, dx + TILE, 0, 1, cell);
    }
  });
  canvasTex(scene, 'bg-' + m.id, 512, 256, (g) => {
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, hex(th.sky[0])); grd.addColorStop(1, hex(th.sky[1]));
    g.fillStyle = grd; g.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.5})`; g.fillRect(Math.random() * 512, Math.random() * 120, 1.5, 1.5); }
  });
  canvasTex(scene, 'hills-' + m.id, 1024, 200, (g) => {
    g.fillStyle = hex(th.hills, 0.9);
    g.beginPath(); g.moveTo(0, 200);
    for (let x = 0; x <= 1024; x += 16) g.lineTo(x, 110 + Math.sin(x / 90) * 30 + Math.sin(x / 37) * 12);
    g.lineTo(1024, 200); g.fill();
    g.fillStyle = hex(shade(th.hills, 0.7), 0.95);
    g.beginPath(); g.moveTo(0, 200);
    for (let x = 0; x <= 1024; x += 16) g.lineTo(x, 150 + Math.sin(x / 60 + 2) * 18 + Math.cos(x / 23) * 6);
    g.lineTo(1024, 200); g.fill();
    // keep the last rows transparent so vertical texture wrapping can't draw a seam at the top
    g.clearRect(0, 196, 1024, 4);
  });
}

export function tileIndexData(m: GameMap): number[][] {
  const rows: number[][] = [];
  for (let r = 0; r < m.rows; r++) {
    const row: number[] = [];
    for (let c = 0; c < m.cols; c++) {
      const t = m.tiles[r * m.cols + c];
      if (t === 1) {
        const above = r > 0 ? m.tiles[(r - 1) * m.cols + c] : 1;
        row.push(above === 1 ? 1 : 2);
      } else if (t === 2) row.push(3);
      else row.push(-1);
    }
    rows.push(row);
  }
  return rows;
}
