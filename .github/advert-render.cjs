// Free advert videos: renders the Dayli advert styles for one event as
// 12-second 1080x1920 MP4s with their soundtrack.
//   node advert-render.cjs <kit dir> <advert.json> <out dir> [what] [scene.json]
// <what> lists the videos, e.g. 1,2,3,market:1,market:2: a number is a drawn
// style (optN.html, from <advert.json>, which advert-kit/build.js build()
// makes); scene:N is style N's words (scene.html, from <scene.json>, which
// build.js scene() makes) over that filmed scene (scenes/<scene>.mp4).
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
        /^[a-z]{2,12}:[123]$/.test(s) &&
        fs.existsSync(path.join(kit, 'scenes', s.split(':')[0] + '.mp4'))),
  );
const FPS = 30;
const FRAMES = 12 * FPS;

// Frames come in on stdin (JPEGs; for a scene, see-through PNGs of the words,
// laid over the clip played forwards, backwards and forwards to fill 12 seconds).
function encode(file, track, clip) {
  const input = [
    '-f',
    'image2pipe',
    '-framerate',
    String(FPS),
    '-c:v',
    clip ? 'png' : 'mjpeg',
    '-i',
    '-',
  ];
  const mix = clip
    ? [
        '-i',
        clip,
        '-i',
        track,
        '-filter_complex',
        '[1:v]scale=1080:1920,split=2[a][b];[b]reverse[r];[a][r]concat=n=2:v=1:a=0,loop=loop=1:size=600:start=0,' +
          'trim=duration=12,setpts=PTS-STARTPTS,fps=' +
          FPS +
          '[bg];[bg][0:v]overlay=format=auto[v]',
        '-map',
        '[v]',
        '-map',
        '2:a',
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
      const [scene, s] = what.includes(':') ? what.split(':') : [null, what];
      const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
      const url = scene
        ? 'file://' +
          path.resolve(kit, 'scene.html') +
          '#' +
          s +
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
      const name = scene ? 'advert-' + scene + '-' + s : 'advert-style' + s;
      const file = path.join(out, name + '.mp4');
      const ff = encode(
        file,
        path.join(kit, 'track' + s + '.m4a'),
        scene ? path.join(kit, 'scenes', scene + '.mp4') : null,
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
