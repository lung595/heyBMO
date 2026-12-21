// Measures where BMO stands in each big-face GIF: the bounding box of his teal body per frame, median over the
// frames. node docs/design/weather-scenes/measure.mjs [gif ...] (default: every big-face GIF). Prints a table
// and the spread (max - min) of each column across the GIFs. Only his box counts: a row needs 40 teal pixels and a
// column 80, so his thin legs and arms (lighter under fog or mist) and a few dithered ground pixels are left out.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, 'gifs');
const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(dir).filter((f) => f.endsWith('.gif') && !f.includes('-island-')).sort().map((f) => join(dir, f));
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const teal = (r, g, b) => g > 150 && g - r > 55 && b > 120 && b < 215 && g - b > 5;

const rows = [];
for (const f of files) {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f], { encoding: 'utf8' });
  const [w, h] = probe.stdout.trim().split(',').map(Number);
  const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 }).stdout;
  const n = Math.floor(raw.length / (w * h * 3));
  const cols = { left: [], right: [], top: [], bottom: [] };
  for (let k = 0; k < n; k++) {
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    const o = k * w * h * 3, row = new Array(h).fill(0), col = new Array(w).fill(0);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = o + (y * w + x) * 3;
        if (teal(raw[i], raw[i + 1], raw[i + 2])) { row[y]++; col[x]++; }
      }
    for (let y = 0; y < h; y++) if (row[y] >= 40) { if (y < y0) y0 = y; y1 = y; }
    for (let x = 0; x < w; x++) if (col[x] >= 80) { if (x < x0) x0 = x; x1 = x; }
    if (x1 < 0) continue;
    cols.left.push(x0); cols.right.push(x1); cols.top.push(y0); cols.bottom.push(y1);
  }
  const L = median(cols.left), R = median(cols.right), T = median(cols.top), B = median(cols.bottom);
  rows.push({ gif: f.split('/').pop(), size: w + 'x' + h, left: L, right: R, top: T, bottom: B, centreX: (L + R) / 2, width: R - L, height: B - T });
}
console.table(rows);
const spread = {};
for (const k of ['left', 'right', 'top', 'bottom', 'centreX', 'width', 'height']) {
  const v = rows.map((r) => r[k]).filter(Number.isFinite);
  spread[k] = Math.max(...v) - Math.min(...v);
}
console.log('spread (px, max - min across GIFs):', JSON.stringify(spread));
console.log('sizes:', [...new Set(rows.map((r) => r.size))].join(' '));
