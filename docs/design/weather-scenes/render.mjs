// Mockup renderer (not a test): draws every weather scene in both looks with Scene.qml, the closed Island's sign
// with Mini.qml, and makes the GIFs with ffmpeg. Raw frames go to a temp folder and are deleted.
// node docs/design/weather-scenes/render.mjs [scene ...] [--big|--mini] [--keep]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const here = import.meta.dirname;
const FACE = pathToFileURL(join(here, '../../../qml/face/Face.qml')).href;
const MINI = pathToFileURL(join(here, '../../../qml/mini/MiniFace.qml')).href;
const ORDER = ['sun', 'night', 'clouds', 'fog', 'rain', 'heavy', 'freezing', 'snow', 'storm', 'hail', 'wind', 'windrain'];
// colours per big GIF where the default makes it heavier than the size it is kept under
const COLORS = {
  'sun-smooth': 150, 'fog-comic': 96, 'rain-smooth': 82, 'heavy-smooth': 102, 'heavy-comic': 122, 'freezing-smooth': 100,
  'storm-smooth': 94, 'hail-smooth': 126, 'hail-comic': 122, 'windrain-smooth': 150,
};
const args = process.argv.slice(2);
const names = args.filter((a) => !a.startsWith('--'));
const only = args.find((a) => a === '--big' || a === '--mini');
const qml = ['/usr/lib64/qt6/bin/qml', '/usr/lib/qt6/bin/qml', '/usr/bin/qml6'].find(existsSync);
const tmpRoot = process.env.TMPDIR || tmpdir();
mkdirSync(join(here, 'gifs'), { recursive: true });

function run(file, url, spec) {
  const r = spawnSync(qml, [join(here, file), '--', url, JSON.stringify(spec)], {
    env: { ...process.env, QT_QPA_PLATFORM: 'offscreen', QT_FORCE_STDERR_LOGGING: '1' },
    encoding: 'utf8',
    timeout: 600000,
  });
  if (/Error|TypeError|ReferenceError/.test(r.stderr)) console.error(r.stderr);
  if (r.status !== 0) throw new Error(file + ' failed for ' + JSON.stringify(spec));
}
// colors, bayer: the big Spider-Verse GIFs take 128 colours and a coarser dither (flat colours, the file stays light)
// The Island's GIFs: the card colour 43,47,54 forced into palette slot 255 and no dither, so the background stays flat
function islandGif(dir, fps, out) {
  const ff = (a) => { const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); };
  const frames = join(dir, 'f-%03d.png'), pal = join(dir, 'pal.png'), pal2 = join(dir, 'pal2.png');
  ff(['-i', frames, '-vf', 'palettegen=max_colors=159:stats_mode=diff:reserve_transparent=0', pal]);
  ff(['-i', pal, '-f', 'lavfi', '-i', 'color=c=0x2b2f36:s=1x1,format=rgba', '-filter_complex', '[0][1]overlay=15:15:eof_action=pass:format=rgb,format=rgba', '-frames:v', '1', pal2]);
  ff(['-framerate', String(fps), '-i', frames, '-i', pal2, '-filter_complex', '[0][1]paletteuse=dither=none:diff_mode=rectangle', out]);
}
function gif(dir, fps, out, filter, colors = 160, bayer = 4) {
  const vf = (filter ? filter + ',' : '') + 'split[a][b];[a]palettegen=max_colors=' + colors + ':stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=' + bayer + ':diff_mode=rectangle';
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', join(dir, 'f-%03d.png'), '-vf', vf, out], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
}

for (const name of names.length ? names : ORDER)
  for (const comic of [false, true]) {
    const look = comic ? 'comic' : 'smooth';
    if (only !== '--mini') {
      const dir = mkdtempSync(join(tmpRoot, 'wx-'));
      run('Scene.qml', FACE, { out: dir, scene: name, comic });
      gif(dir, comic ? 12 : 30, join(here, 'gifs', name + '-' + look + '.gif'), '', COLORS[name + '-' + look] || (comic ? 128 : 160), comic ? 5 : 4);
      if (!args.includes('--keep')) rmSync(dir, { recursive: true });
      else console.log('frames kept in ' + dir);
    }
    if (only !== '--big') {
      const dir = mkdtempSync(join(tmpRoot, 'wxm-'));
      run('Mini.qml', MINI, { out: dir, scene: name, comic });
      islandGif(dir, comic ? 12 : 30, join(here, 'gifs', name + '-island-' + look + '.gif'));
      if (!args.includes('--keep')) rmSync(dir, { recursive: true });
      else console.log('frames kept in ' + dir);
    }
    console.log(name + ' ' + look + ' done');
  }
