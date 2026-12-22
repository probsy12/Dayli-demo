// One free advert video job, run by the site repo's "Advert videos" workflow
// (scripts/site/site-repo/advert-videos.yml; copied to probsy12/Dayli-demo by
// scripts/site/publish.sh). Asks Dayli's ad-videos function for the event's
// details and what to make (the job's sets: 'drawn' for the three drawn
// styles, a scene id for its three styles over that clip, each 9:16 and 4:5;
// real sport clips come as private links, kept only for this run), makes them
// (advert-kit/build.js, advert-render.cjs), and hands the videos back. It proves who it is with a GitHub OIDC token
// (audience dayli-ad-videos), so the site repo needs no secrets.
//   JOB=<job id> node .github/advert-job.cjs <site dir>
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const site = process.argv[2] || '.';
const job = process.env.JOB || '';
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(job)) {
  console.error('JOB must be a job id');
  process.exit(2);
}
const config = fs.readFileSync(path.join(site, 'config.js'), 'utf8');
const supabaseUrl = (config.match(/supabaseUrl:\s*'([^']+)'/) || [])[1];
if (!supabaseUrl || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(supabaseUrl)) {
  console.error('config.js has no Supabase project');
  process.exit(1);
}
const kit = path.join(site, '.github', 'advert-kit');
const fn = supabaseUrl + '/functions/v1/ad-videos?job=' + job;

async function oidc() {
  const u = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const t = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!u || !t) throw new Error('no OIDC token (the workflow needs id-token: write)');
  const res = await fetch(u + '&audience=dayli-ad-videos', {
    headers: { authorization: 'Bearer ' + t },
  });
  if (!res.ok) throw new Error('OIDC token: ' + res.status);
  return (await res.json()).value;
}

async function call(method, query, body, type) {
  const res = await fetch(fn + query, {
    method,
    headers: Object.assign(
      { authorization: 'Bearer ' + (await oidc()) },
      type ? { 'content-type': type } : {},
    ),
    body,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(method + ' ' + query + ': ' + res.status + ' ' + text.slice(0, 200));
  return text ? JSON.parse(text) : {};
}

(async () => {
  try {
    const got = await call('GET', '');
    const { build, scene } = require(path.resolve(kit, 'build.js'));
    const opts = { photo: got.photo || undefined, organiser: got.organiser };
    const sets = Array.isArray(got.sets) && got.sets.length ? got.sets : ['drawn'];
    const what = sets.flatMap((s) =>
      s === 'drawn' ? ['1', '2', '3'] : [s + ':1', s + ':2', s + ':3'],
    );
    const names = what.flatMap((w) =>
      w.includes(':')
        ? ['advert-' + w.replace(':', '-'), 'advert-' + w.replace(':', '-') + '-45']
        : ['advert-style' + w],
    );
    // The real sport clips this job needs, from Dayli's private copies.
    for (const [id, url] of Object.entries(got.stock || {})) {
      if (!/^[a-z][a-z-]{1,30}$/.test(id) || !sets.includes(id)) continue;
      const res = await fetch(url);
      if (!res.ok) throw new Error('clip ' + id + ': ' + res.status);
      fs.writeFileSync(
        path.join(kit, 'scenes', id + '.mp4'),
        new Uint8Array(await res.arrayBuffer()),
      );
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'advert-'));
    fs.writeFileSync(path.join(tmp, 'advert.json'), JSON.stringify(build(got.event, opts)));
    fs.writeFileSync(path.join(tmp, 'scene.json'), JSON.stringify(scene(got.event, opts)));
    const out = path.join(tmp, 'out');
    execFileSync(
      'node',
      [
        path.join(site, '.github', 'advert-render.cjs'),
        kit,
        path.join(tmp, 'advert.json'),
        out,
        what.join(','),
        path.join(tmp, 'scene.json'),
      ],
      {
        stdio: 'inherit',
      },
    );
    for (const n of names) {
      for (const [ext, type] of [
        ['mp4', 'video/mp4'],
        ['jpg', 'image/jpeg'],
      ]) {
        const name = n + '.' + ext;
        await call('PUT', '&file=' + name, fs.readFileSync(path.join(out, name)), type);
      }
    }
    await call('POST', '&state=done');
    console.log('Advert videos made for job ' + job);
  } catch (err) {
    console.error(err);
    await call('POST', '&state=failed').catch(() => {});
    process.exit(1);
  }
})();
