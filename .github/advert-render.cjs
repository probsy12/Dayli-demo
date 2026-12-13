// Free advert videos: renders the three Dayli advert styles for one event as
// 12-second 1080x1920 MP4s with their soundtrack.
//   node advert-render.cjs <kit dir> <advert.json> <out dir> [styles, e.g. 1,2,3]
// <advert.json> is what advert-kit/build.js makes from the event. Needs
// Playwright's Chromium and ffmpeg. Used by the site repo's "Advert videos"
// workflow (scripts/site/site-repo/advert-videos.yml); also runs locally.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const [kit, advertFile, out, stylesArg] = process.argv.slice(2);
if (!kit || !advertFile || !out) {
  console.error('usage: advert-render.cjs <kit dir> <advert.json> <out dir> [1,2,3]');
  process.exit(2);
}
const advert = JSON.parse(fs.readFileSync(advertFile, 'utf8'));
const styles = (stylesArg || '1,2,3').split(',').filter((s) => /^[123]$/.test(s));
const FPS = 30;
const FRAMES = 12 * FPS;

function encode(file, track) {
  const ff = spawn(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'image2pipe',
      '-framerate',
      String(FPS),
      '-c:v',
      'mjpeg',
      '-i',
      '-',
      '-i',
      track,
      '-map',
      '0:v',
      '-map',
      '1:a',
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
    for (const s of styles) {
      const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
      const url =
        'file://' +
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
      const file = path.join(out, 'advert-style' + s + '.mp4');
      const ff = encode(file, path.join(kit, 'track' + s + '.m4a'));
      for (let i = 0; i < FRAMES; i++) {
        await page.evaluate((t) => window.setT(t), i / FPS);
        const shot = await page.screenshot({ type: 'jpeg', quality: 90 });
        if (!ff.stdin.write(shot)) await new Promise((r) => ff.stdin.once('drain', r));
      }
      ff.stdin.end();
      await ff.done;
      // A still from near the end, for the download card.
      await page.evaluate((t) => window.setT(t), 11);
      await page.screenshot({
        path: path.join(out, 'advert-style' + s + '.jpg'),
        type: 'jpeg',
        quality: 85,
      });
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
