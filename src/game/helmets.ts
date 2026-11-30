/** Helmet styles, drawn white (tinted per player in game, coloured directly in menu previews). 30×22, bottom-centre at (15, 21). */
export const HELMETS = ['Classic', 'Cap', 'Mohawk', 'Horns', 'Antenna', 'Beanie'];

export function drawHelmet(g: CanvasRenderingContext2D, style: number, fill = '#fff') {
  const line = 'rgba(0,0,0,0.55)';
  g.lineWidth = 2;
  g.strokeStyle = line;
  const dome = () => { g.fillStyle = fill; g.beginPath(); g.arc(15, 21, 10, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); };
  switch (style) {
    case 1: // cap with a brim
      dome();
      g.fillStyle = fill; g.beginPath(); g.moveTo(14, 20); g.lineTo(29, 20); g.lineTo(29, 22); g.lineTo(14, 22); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(15, 11.5, 1.6, 0, Math.PI * 2); g.fill();
      break;
    case 2: // mohawk
      g.fillStyle = fill;
      for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(8 + i * 4, 14); g.lineTo(10 + i * 4, 3 + (i % 2) * 2); g.lineTo(12 + i * 4, 14); g.closePath(); g.fill(); g.stroke(); }
      dome();
      break;
    case 3: // horns
      g.fillStyle = '#eee';
      g.beginPath(); g.moveTo(6, 16); g.quadraticCurveTo(1, 9, 4, 2); g.quadraticCurveTo(7, 9, 10, 13); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(24, 16); g.quadraticCurveTo(29, 9, 26, 2); g.quadraticCurveTo(23, 9, 20, 13); g.closePath(); g.fill(); g.stroke();
      dome();
      break;
    case 4: // antenna
      g.beginPath(); g.moveTo(15, 12); g.lineTo(19, 3); g.stroke();
      g.fillStyle = '#ff4b4b'; g.beginPath(); g.arc(19.5, 3, 2.6, 0, Math.PI * 2); g.fill(); g.stroke();
      dome();
      break;
    case 5: // beanie with pompom
      g.fillStyle = fill; g.beginPath(); g.moveTo(5, 21); g.quadraticCurveTo(5, 8, 15, 7); g.quadraticCurveTo(25, 8, 25, 21); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(5, 17, 20, 4);
      g.fillStyle = fill; g.beginPath(); g.arc(15, 6, 3.4, 0, Math.PI * 2); g.fill(); g.stroke();
      break;
    default: // classic
      dome();
      g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(8, 14, 5, 2);
  }
}

/** Small preview canvas (head + helmet) for menus. */
export function helmetPreview(style: number, color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 60; c.height = 60;
  const g = c.getContext('2d')!;
  g.scale(2, 2);
  g.translate(0, 4);
  // face
  g.fillStyle = '#f2c79a'; g.beginPath(); g.arc(15, 24, 8.5, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 2; g.stroke();
  g.fillStyle = '#20303a'; g.beginPath(); g.roundRect?.(16, 20, 10, 6, 3); g.fill();
  g.fillStyle = '#8fe3ff'; g.fillRect(19, 21, 6, 3);
  drawHelmet(g, style, color);
  return c;
}
