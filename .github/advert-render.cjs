// Free advert videos: renders the Dayli advert styles for one event as
// 12-second 1080x1920 MP4s with their soundtrack.
//   node advert-render.cjs <kit dir> <advert.json> <out dir> [what] [scene.json]
// <what> lists the videos, e.g. 1,2,3,market:1,market:2: a number is a drawn
// style (optN.html, from <advert.json>, which advert-kit/build.js build()
// makes); scene:N is style N's words (scene.html, from <scene.json>, which
// build.js scene() makes) over that clip (scenes/<scene>.mp4), made twice:
// 9:16 (advert-<scene>-N) and 4:5 (advert-<scene>-N-45). Style 2 opens on
// scenes/ticket.mp4 for 2 seconds and then the clip, blurred at first; style
// 3 opens on scenes/sofa.mp4 for 4.5 seconds. A clip shorter than its time is
// slowed to fit. Scenes have their own soundtrack (scene-trackN.m4a).
// Needs Playwright's Chromium and ffmpeg. Used by the site repo's "Advert
// videos" workflow (scripts/site/site-repo/advert-videos.yml); also runs locally.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const [kit, advertFile, out, stylesArg, sceneFile] = process.argv.slice(2);
if (!kit || !advertFile || !out) {
  console.error(
    'usage: advert-render.cjs <kit dir> <advert.json> <out dir> [1,2,3,market:1] [scene.json]',
  );
  process.exit(2);
}
const advert = JSON.parse(fs.readFileSync(advertFile, 'utf8'));
const sceneWords = sceneFile ? JSON.parse(fs.readFileSync(sceneFile, 'utf8')) : null;
const styles = (stylesArg || '1,2,3')
  .split(',')
  .filter(
    (s) =>
      /^[123]$/.test(s) ||
      (sceneWords &&
        /^[a-z][a-z-]{1,30}:[123]$/.test(s) &&
        fs.existsSync(path.join(kit, 'scenes', s.split(':')[0] + '.mp4'))),
  )
  .flatMap((s) => (s.includes(':') ? [s, s + ':45'] : [s]));
const FPS = 30;
const FRAMES = 12 * FPS;
const OPENER = { 1: null, 2: ['ticket', 2], 3: ['sofa', 4.5] };
const REAL = new Set(
  (require(path.resolve(kit, 'build.js')).SCENES || []).filter((x) => x.real).map((x) => x.id),
);

function seconds(file) {
  const r = require('child_process').spawnSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file,
  ]);
  return Number(String(r.stdout).trim()) || 0;
}

// The picture behind the words: the opener (if any), then the clip, cut or
// slowed to fill the rest of the 12 seconds, at the video's size.
function background(n, clip, h) {
  const size = `scale=1080:${h}:force_original_aspect_ratio=increase,crop=1080:${h},setsar=1,fps=${FPS},format=yuv420p`;
  const [opener, cut] = OPENER[n]
    ? [path.join(kit, 'scenes', OPENER[n][0] + '.mp4'), OPENER[n][1]]
    : [null, 0];
  const need = 12 - cut;
  const have = seconds(clip);
  const slow = have && have < need ? need / have : 1;
  const inputs = opener ? ['-i', clip, '-i', opener] : ['-i', clip];
  let f = `[1:v]setpts=${slow.toFixed(4)}*(PTS-STARTPTS),${size},trim=duration=${need},setpts=PTS-STARTPTS`;
  // Style 2: the clip comes in blurred and sharpens over its first 2 seconds.
  if (n === '2')
    f += `,split=2[cs][cb];[cb]gblur=sigma=28,format=yuva420p,fade=t=out:st=1.3:d=0.7:alpha=1[cbl];[cs][cbl]overlay=format=auto,format=yuv420p`;
  f += '[clip];';
  if (opener)
    f += `[2:v]${size},trim=duration=${cut},setpts=PTS-STARTPTS[open];[open][clip]concat=n=2:v=1:a=0[bg];`;
  else f += '[clip]null[bg];';
  return { inputs, filter: f, audio: opener ? 3 : 2 };
}

// Frames come in on stdin (JPEGs; for a scene, see-through PNGs of the words,
// laid over the background).
function encode(file, track, bg) {
  const input = [
    '-f',
    'image2pipe',
    '-framerate',
    String(FPS),
    '-c:v',
    bg ? 'png' : 'mjpeg',
    '-i',
    '-',
  ];
  const mix = bg
    ? [
        ...bg.inputs,
        '-i',
        track,
        '-filter_complex',
        bg.filter + '[bg][0:v]overlay=format=auto,format=yuv420p[v]',
        '-map',
        '[v]',
        '-map',
        bg.audio + ':a',
      ]
    : ['-i', track, '-map', '0:v', '-map', '1:a'];
  const ff = spawn(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      ...input,
      ...mix,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '21',
      '-preset',
      'veryfast',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-shortest',
      '-movflags',
      '+faststart',
      file,
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  const done = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error('ffmpeg exited ' + code))));
  });
  return { stdin: ff.stdin, done };
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const what of styles) {
      const [scene, s, shape] = what.includes(':') ? what.split(':') : [null, what];
      const h = shape === '45' ? 1350 : 1920;
      const page = await browser.newPage({ viewport: { width: 1080, height: h } });
      const url = scene
        ? 'file://' +
          path.resolve(kit, 'scene.html') +
          '#' +
          [s, shape, REAL.has(scene) ? 'real' : ''].filter(Boolean).join(',') +
          '|' +
          encodeURIComponent(JSON.stringify(sceneWords))
        : 'file://' +
          path.resolve(kit, 'opt' + s + '.html') +
          '#' +
          encodeURIComponent(JSON.stringify(advert));
      await page.goto(url, { waitUntil: 'load' });
      // Fonts and the event's photo loaded before the first frame.
      await page.evaluate(async () => {
        await document.fonts.ready;
        const urls = [...document.querySelectorAll('*')]
          .map((el) => getComputedStyle(el).backgroundImage)
          .filter((b) => b && b.startsWith('url('))
          .map((b) => b.slice(4, -1).replace(/^"|"$/g, ''));
        await Promise.all(
          [...new Set(urls)].map(
            (u) =>
              new Promise((r) => {
                const i = new Image();
                i.onload = i.onerror = r;
                i.src = u;
              }),
          ),
        );
      });
      const name = scene
        ? 'advert-' + scene + '-' + s + (shape ? '-' + shape : '')
        : 'advert-style' + s;
      const file = path.join(out, name + '.mp4');
      const ff = encode(
        file,
        path.join(kit, (scene ? 'scene-track' : 'track') + s + '.m4a'),
        scene ? background(s, path.join(kit, 'scenes', scene + '.mp4'), h) : null,
      );
      for (let i = 0; i < FRAMES; i++) {
        await page.evaluate((t) => window.setT(t), i / FPS);
        const shot = scene
          ? await page.screenshot({ type: 'png', omitBackground: true })
          : await page.screenshot({ type: 'jpeg', quality: 90 });
        if (!ff.stdin.write(shot)) await new Promise((r) => ff.stdin.once('drain', r));
      }
      ff.stdin.end();
      await ff.done;
      // A still for the download card: from near the end, or for a scene,
      // from the finished video, with the clip behind the words.
      if (scene) {
        await new Promise((resolve, reject) => {
          const p = spawn(
            'ffmpeg',
            [
              '-y',
              '-loglevel',
              'error',
              '-ss',
              '8',
              '-i',
              file,
              '-frames:v',
              '1',
              '-q:v',
              '4',
              path.join(out, name + '.jpg'),
            ],
            {
              stdio: 'inherit',
            },
          );
          p.on('error', reject);
          p.on('close', (code) =>
            code === 0 ? resolve() : reject(new Error('ffmpeg still exited ' + code)),
          );
        });
      } else {
        await page.evaluate((t) => window.setT(t), 11);
        await page.screenshot({
          path: path.join(out, name + '.jpg'),
          type: 'jpeg',
          quality: 85,
        });
      }
      await page.close();
      console.log('made ' + file);
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
