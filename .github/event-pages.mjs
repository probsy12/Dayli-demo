#!/usr/bin/env node
// Gives every public event a page of its own: /e/<slug>.html in the built
// site, which GitHub Pages serves at daylicalendar.co.uk/e/<slug>.
//
// Each page is the usual event page (e/index.html, which still fills itself
// in and sells tickets) with the event's name, date, place, price and picture
// already in its <head>. That's what WhatsApp, Facebook, iMessage and Google
// read: link previews show the event, and Google gets schema.org Event data.
// Also writes sitemap.xml with the upcoming ones.
//
// Runs at every site build (scripts/site/build.sh) and every 30 minutes in the
// site's own repository (.github/workflows/event-pages.yml there, copied in by
// scripts/site/publish.sh), so new and changed events show within half an
// hour. Events with no page yet still open through 404.html as before.
//
// Usage: node scripts/site/event-pages.mjs <site-dir> [--data events.json]
// Reads the Supabase URL and public (anon) key from <site-dir>/config.js and
// the events from public_event_pages(). If the events can't be fetched it
// changes nothing and exits 0, so a hiccup never takes pages down.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SITE = 'https://daylicalendar.co.uk';

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmt(d, opts, tz) {
  try {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: tz || 'Europe/London' }).format(d);
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'Europe/London' }).format(d);
  }
}

/** "Sat 6 Dec · 19:30–22:00", as on the page itself. */
export function when(ev) {
  const start = new Date(ev.starts_at);
  const end = new Date(ev.ends_at);
  const dateOpts = { weekday: 'short', day: 'numeric', month: 'short' };
  const timeOpts = { hour: '2-digit', minute: '2-digit', hour12: false };
  const day = fmt(start, dateOpts, ev.timezone);
  const endDay = fmt(end, dateOpts, ev.timezone);
  const from = fmt(start, timeOpts, ev.timezone);
  const to = fmt(end, timeOpts, ev.timezone);
  if (day === endDay) return `${day} · ${from}–${to}`;
  return `${day}, ${from} – ${endDay}, ${to}`;
}

/** "Free" / "£2 entry" (paid at the door) / "From £12". */
export function price(ev) {
  if (ev.is_free || ev.price_from_pence == null) return 'Free';
  const symbol = ev.currency === 'EUR' ? '€' : ev.currency === 'USD' ? '$' : '£';
  const pounds = ev.price_from_pence / 100;
  const amount = symbol + (Number.isInteger(pounds) ? String(pounds) : pounds.toFixed(2));
  return ev.ticketing === 'none' ? `${amount} entry` : `From ${amount}`;
}

const clip = (s, n) => {
  const t = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t;
};

export function coverUrl(ev, supabaseUrl) {
  return ev.cover_image_path
    ? `${supabaseUrl}/storage/v1/object/public/hero/${ev.cover_image_path}`
    : null;
}

/** schema.org Event, for Google's event listings. */
export function jsonLd(ev, supabaseUrl) {
  const url = `${SITE}/e/${ev.slug}`;
  const image = coverUrl(ev, supabaseUrl);
  const free = ev.is_free || ev.price_from_pence == null;
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: ev.title,
    startDate: new Date(ev.starts_at).toISOString(),
    endDate: new Date(ev.ends_at).toISOString(),
    eventStatus:
      ev.status === 'cancelled'
        ? 'https://schema.org/EventCancelled'
        : 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    url,
    ...(ev.description ? { description: clip(ev.description, 500) } : {}),
    ...(image ? { image: [image] } : {}),
    location: {
      '@type': 'Place',
      name: ev.venue_name || ev.address || 'See the event page',
      ...(ev.address
        ? { address: { '@type': 'PostalAddress', streetAddress: ev.address, addressCountry: 'GB' } }
        : {}),
      ...(ev.lat != null && ev.lon != null
        ? { geo: { '@type': 'GeoCoordinates', latitude: ev.lat, longitude: ev.lon } }
        : {}),
    },
    ...(ev.organiser_name
      ? {
          organizer: {
            '@type': 'Organization',
            name: ev.organiser_name,
            ...(ev.organiser_website ? { url: ev.organiser_website } : {}),
          },
        }
      : {}),
    isAccessibleForFree: free,
    offers: {
      '@type': 'Offer',
      price: free ? 0 : ev.price_from_pence / 100,
      priceCurrency: ev.currency || 'GBP',
      availability: 'https://schema.org/InStock',
      url,
    },
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** The <head> tags for one event. */
export function headTags(ev, supabaseUrl) {
  const url = `${SITE}/e/${ev.slug}`;
  const title = (ev.status === 'cancelled' ? 'Cancelled: ' : '') + ev.title;
  const line = [when(ev), ev.venue_name, price(ev)].filter(Boolean).join(' · ');
  const about = ev.description ? `${line}. ${clip(ev.description, 160)}` : line;
  const image = coverUrl(ev, supabaseUrl);
  const tags = [
    `<title>${esc(title)} · Dayli</title>`,
    `<meta name="description" content="${esc(about)}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(line)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Dayli" />`,
    image ? `<meta property="og:image" content="${esc(image)}" />` : '',
    image ? `<meta property="og:image:alt" content="${esc(ev.title)}" />` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    `<script type="application/ld+json">${jsonLd(ev, supabaseUrl)}</script>`,
  ];
  return tags.filter(Boolean).join('\n    ');
}

/** The event page template with this event's head in place of the generic one. */
export function pageFor(template, ev, supabaseUrl) {
  const stripped = template
    .replace(/<title>[\s\S]*?<\/title>\s*/, '')
    .replace(/<meta\s+property="og:[^"]*"[\s\S]*?\/>\s*/g, '')
    .replace(/<meta\s+name="(description|twitter:[^"]*)"[\s\S]*?\/>\s*/g, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/g, '');
  const at = stripped.match(/<meta\s+name="viewport"[^>]*>/);
  if (!at) throw new Error('e/index.html has no viewport meta to put the tags after');
  const i = at.index + at[0].length;
  return stripped.slice(0, i) + '\n    ' + headTags(ev, supabaseUrl) + stripped.slice(i);
}

export const goodSlug = (s) =>
  typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,150}$/.test(s) && s !== 'index';

export function sitemap(events, now = Date.now()) {
  const urls = [`${SITE}/`];
  for (const ev of events) {
    if (ev.status === 'published' && Date.parse(ev.ends_at) > now && goodSlug(ev.slug)) {
      urls.push(`${SITE}/e/${ev.slug}`);
    }
  }
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n') +
    '\n</urlset>\n'
  );
}

function readConfig(dir) {
  const js = fs.readFileSync(path.join(dir, 'config.js'), 'utf8');
  const url = js.match(/supabaseUrl:\s*'([^']+)'/)?.[1];
  const key = js.match(/supabaseAnonKey:\s*'([^']+)'/)?.[1];
  return { url, key };
}

async function fetchEvents(url, key) {
  const res = await fetch(`${url}/rest/v1/rpc/public_event_pages`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`public_event_pages: HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('public_event_pages: not a list');
  return data;
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args[0];
  if (!dir) {
    console.error('Usage: node scripts/site/event-pages.mjs <site-dir> [--data events.json]');
    process.exit(2);
  }
  const dataAt = args.indexOf('--data');
  const { url, key } = readConfig(dir);
  if (!url || !key) {
    console.log('event pages: config.js has no Supabase project; skipped.');
    return;
  }
  let events;
  try {
    events =
      dataAt > -1
        ? JSON.parse(fs.readFileSync(args[dataAt + 1], 'utf8'))
        : await fetchEvents(url, key);
  } catch (e) {
    console.log(`event pages: couldn't get the events (${e.message}); nothing changed.`);
    return;
  }
  const eDir = path.join(dir, 'e');
  const template = fs.readFileSync(path.join(eDir, 'index.html'), 'utf8');
  const keep = new Set();
  let written = 0;
  for (const ev of events) {
    if (!goodSlug(ev.slug) || !ev.title || !ev.starts_at || !ev.ends_at) continue;
    const file = `${ev.slug}.html`;
    keep.add(file);
    const html = pageFor(template, ev, url);
    const full = path.join(eDir, file);
    if (!fs.existsSync(full) || fs.readFileSync(full, 'utf8') !== html) {
      fs.writeFileSync(full, html);
      written++;
    }
  }
  // Pages for events that have gone (removed, or ended over 30 days ago).
  let removed = 0;
  for (const f of fs.readdirSync(eDir)) {
    if (f.endsWith('.html') && f !== 'index.html' && !keep.has(f)) {
      fs.rmSync(path.join(eDir, f));
      removed++;
    }
  }
  fs.writeFileSync(path.join(dir, 'sitemap.xml'), sitemap(events));
  console.log(`event pages: ${keep.size} pages (${written} written, ${removed} removed).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
