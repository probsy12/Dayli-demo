#!/usr/bin/env node
// Gives every venue and organiser a page of its own: /v/<slug>.html in the
// built site, which GitHub Pages serves at daylicalendar.co.uk/v/<slug>.
//
// The whole page is in the HTML (name, what's coming up with dates and
// prices, about, where to find them), so Google reads it without running any
// JavaScript. The drawing is done by web/v/page.js, the same file the browser
// uses for /v/?s=<slug>, so there is one template. The <head> gets the title,
// description, canonical address, link-preview tags and schema.org data (the
// place or organisation, its events, and its breadcrumbs up through the
// What's On guide). A page with nothing on it yet (nothing coming up and no
// words of its owner's) is written all the same, but asks Google not to list it.
//
// Runs at every site build (scripts/site/build.sh) after the event pages, and
// every 30 minutes in the site's own repository beside event-pages.mjs
// (copied there by scripts/site/publish.sh).
//
// Usage: node scripts/site/pages.mjs <site-dir> [--data pages.json] [--events events.json]
// Reads the Supabase URL and public (anon) key from <site-dir>/config.js and
// the pages from pages_public(). If the pages can't be fetched it changes
// nothing and exits 0, so a hiccup never takes pages down. The events
// (public_event_pages()) only say which What's On pages exist to link to;
// without them the pages go without those links.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { fetchEvents, readConfig, sharedFetch } from './event-pages.mjs';
import {
  SITE,
  appBanner,
  appBannerHead,
  breadcrumbLd,
  clip,
  esc,
  eventLd,
  goodPlace,
  goodSlug,
  guidePlaces,
  ldScript,
  origin,
  placeCrumbs,
  postalAddress,
} from './shared.mjs';

/**
 * web/v/page.js, loaded as the browser would have it. Looks in the repository
 * (web/v/page.js) and, in the site's own repository where this file sits in
 * .github/, beside the site (v/page.js).
 */
export function loadRenderer(file) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const tries = file
    ? [file]
    : [path.join(here, '../../web/v/page.js'), path.join(here, '../v/page.js')];
  const found = tries.find((f) => fs.existsSync(f));
  if (!found) throw new Error(`page.js not found (looked in ${tries.join(', ')})`);
  const mod = { exports: {} };
  new Function('module', 'exports', fs.readFileSync(found, 'utf8'))(mod, mod.exports);
  if (typeof mod.exports.render !== 'function') throw new Error(`${found} has no render()`);
  return mod.exports;
}

let shared;
/** The renderer from the usual place, loaded once. */
export function renderer() {
  shared ??= loadRenderer();
  return shared;
}

/** A page we can write a file for: a safe address and a name. */
export const goodPage = (p) =>
  !!p && goodSlug(p.slug) && typeof p.name === 'string' && p.name.trim() !== '';

/**
 * v/find.json: every page's slug, name and area, and whether it's claimed, for
 * "Find your venue" on the Dayli HQ home page (daylihq.co.uk fetches it from
 * here, so it stays as fresh as the site). Small on purpose: no events, no bios.
 */
export function findList(pages) {
  return pages
    .filter(goodPage)
    .map((p) => ({
      s: p.slug,
      n: p.name.trim(),
      a: typeof p.area === 'string' ? p.area : '',
      c: p.claimed === true,
    }))
    .sort((x, y) => x.n.localeCompare(y.n, 'en-GB'));
}

/**
 * A page worth Google's while: something coming up, or its owner's own words.
 * A venue nobody has claimed, with nothing on, is a name and an address and
 * the same note as every other such page; it keeps its page (the link still
 * works, and it fills up again when the venue lists something) but is marked
 * noindex and left out of the sitemap until then.
 */
export function indexable(page, now = Date.now(), R = renderer()) {
  if (!goodPage(page)) return false;
  return R.upcoming(page, now).length > 0 || (!!page.claimed && !!String(page.bio ?? '').trim());
}

/** The picture for link previews: their cover once claimed, else their events' picture. */
export function imageUrl(page, supabaseUrl, R = renderer()) {
  return R.storageUrl(supabaseUrl, R.heroPath(page));
}

const has = (text, part) =>
  String(text ?? '')
    .toLowerCase()
    .includes(String(part ?? '').toLowerCase());
/** ", Dalston": where it is, unless the name says so already. */
const inArea = (page) => (page.area && !has(page.name, page.area) ? `, ${page.area}` : '');

/** "Vortex Jazz Club, Dalston: events and what's on" */
export function pageTitle(page) {
  return `${page.name}${inArea(page)}: events and what's on`;
}

export function description(page, now = Date.now(), R = renderer()) {
  const events = R.upcoming(page, now);
  const what = [page.kind, page.area].filter(Boolean).join(', ');
  const bits = [];
  if (events.length) {
    const next = events[0];
    const kinds = R.kindsOf(events).slice(0, 3);
    bits.push(
      `${page.name}${what ? ` (${what})` : ''}: ${events.length === 1 ? '1 event' : `${events.length} events`} coming up${kinds.length ? `, ${R.listWords(kinds)}` : ''}`,
      `Next: ${next.title}, ${R.whenLine(next)}, ${R.priceShort(next)}`,
    );
  } else {
    bits.push(`${page.name}${what ? ` (${what})` : ''}`, 'Dates, prices and tickets on Dayli');
  }
  // Their own words; the line a guide wrote for an unclaimed page is the same on every one.
  if (page.claimed && page.bio) bits.push(clip(page.bio, 140));
  return clip(bits.join('. '), 300);
}

/**
 * The schema.org type for a page, from the kind of place it says it is.
 * A venue (every page a guide made is one; a claimed page is when it has an
 * address) gets the nearest type of place; anything else is an Organization.
 */
const PLACE_TYPES = [
  [/\bmuseum\b/i, 'Museum'],
  [/\b(theatre|theater|playhouse)\b/i, 'PerformingArtsTheater'],
  [/\bgaller(y|ies)\b/i, 'ArtGallery'],
  [/\blibrary\b/i, 'Library'],
  [/\bcinema\b/i, 'MovieTheater'],
  [/\b(cathedral|church|chapel)\b/i, 'Church'],
  [/\bbrewery\b/i, 'Brewery'],
  [/\bcomedy club\b/i, 'ComedyClub'],
  [/\b(jazz|folk|blues|music) (club|venue|hall)\b|\bconcert hall\b/i, 'MusicVenue'],
  [/\bbook ?shop\b/i, 'BookStore'],
  [/\bnight ?club\b/i, 'NightClub'],
  [/\b(pub|bar|tap ?room)\b/i, 'BarOrPub'],
  [/\b(caf[eé]|coffee shop)\b/i, 'CafeOrCoffeeShop'],
  [/\brestaurant\b/i, 'Restaurant'],
  [/\b(stadium|arena)\b/i, 'StadiumOrArena'],
  [/\b(arts centre|community centre|village hall|town hall)\b/i, 'EventVenue'],
];
export function schemaType(page) {
  const venue = !page.claimed || !!page.address;
  if (!venue) return 'Organization';
  const found = PLACE_TYPES.find(([re]) => re.test(String(page.kind ?? '')))?.[1];
  return found ?? (page.claimed ? 'Organization' : 'Place');
}

/**
 * schema.org: the place or organisation, what it has coming up, and where the
 * page sits in the What's On guide. Only what the data says: no ratings,
 * opening hours or phone numbers, which we don't have.
 */
export function jsonLd(page, supabaseUrl, now = Date.now(), R = renderer(), place = null) {
  const url = `${SITE}/v/${page.slug}`;
  const image = imageUrl(page, supabaseUrl, R);
  const address = postalAddress(page.address);
  const geo =
    page.lat != null && page.lon != null
      ? { '@type': 'GeoCoordinates', latitude: page.lat, longitude: page.lon }
      : null;
  const site = R.webHref(page.website);
  const insta = page.claimed ? R.instagramHandle(page.instagram) : null;
  const sameAs = [site, insta ? `https://instagram.com/${insta}` : null].filter(Boolean);
  const type = schemaType(page);
  const events = R.upcoming(page, now).slice(0, 50);
  // Their own words, or the sentences made from what they have on.
  const about = page.claimed && page.bio ? page.bio : R.summary(page, now) || page.bio;
  const entity = {
    '@type': type,
    '@id': `${url}#${type === 'Organization' ? 'organisation' : 'place'}`,
    name: page.name,
    url,
    ...(about ? { description: clip(about, 500) } : {}),
    ...(image ? { image } : {}),
    ...(sameAs.length ? { sameAs } : {}),
    ...(address ? { address } : {}),
    ...(type === 'Organization'
      ? address || geo
        ? {
            location: {
              '@type': 'Place',
              name: page.name,
              ...(address ? { address } : {}),
              ...(geo ? { geo } : {}),
            },
          }
        : {}
      : geo
        ? { geo }
        : {}),
  };
  const organizer = { '@type': 'Organization', name: page.name, url };
  const list = {
    '@type': 'ItemList',
    '@id': `${url}#events`,
    name: `What's on at ${page.name}`,
    numberOfItems: events.length,
    itemListElement: events.map((ev, i) => {
      // An organiser's events can be anywhere; the page's map point is only theirs when held there.
      const here = !ev.venue_name || ev.venue_name === page.name;
      return {
        '@type': 'ListItem',
        position: i + 1,
        item: eventLd(
          { status: 'published', ...ev },
          {
            supabaseUrl,
            organizer,
            place: here
              ? { name: page.name, address: page.address, lat: page.lat, lon: page.lon }
              : { address: page.address },
            about: `${ev.title} at ${ev.venue_name || page.name}. ${R.whenLine(ev)}. ${R.priceShort(ev)}.`,
          },
        ),
      };
    }),
  };
  const crumbs = breadcrumbLd(
    [...placeCrumbs(place), { name: page.name, url }],
    `${url}#breadcrumb`,
  );
  return {
    '@context': 'https://schema.org',
    '@graph': events.length ? [entity, list, crumbs] : [entity, crumbs],
  };
}

/** The <head> tags for one page. place: where it is in the What's On guide, if anywhere. */
export function headTags(page, supabaseUrl, now = Date.now(), R = renderer(), place = null) {
  const url = `${SITE}/v/${page.slug}`;
  const title = pageTitle(page);
  const about = description(page, now, R);
  const image = imageUrl(page, supabaseUrl, R);
  const tags = [
    `<title>${esc(title)} · Dayli</title>`,
    `<meta name="description" content="${esc(about)}" />`,
    indexable(page, now, R) ? '' : '<meta name="robots" content="noindex, follow" />',
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(about)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Dayli" />`,
    `<meta property="og:locale" content="en_GB" />`,
    image ? `<meta property="og:image" content="${esc(image)}" />` : '',
    image ? `<meta property="og:image:alt" content="${esc(page.name)}" />` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    // The pictures come from here: start the connection early.
    image && origin(image) ? `<link rel="preconnect" href="${esc(origin(image))}" />` : '',
    ldScript(jsonLd(page, supabaseUrl, now, R, goodPlace(place))),
  ];
  return tags.filter(Boolean).join('\n    ');
}

/**
 * The page template (v/index.html) with this page's head tags in place of
 * the generic ones and the page itself drawn between the two markers.
 */
export function pageHtml(
  template,
  page,
  supabaseUrl,
  now = Date.now(),
  R = renderer(),
  place = null,
) {
  const where = goodPlace(place);
  const stripped = template
    .replace(/<title>[\s\S]*?<\/title>\s*/, '')
    .replace(/<meta\s+property="og:[^"]*"[\s\S]*?\/>\s*/g, '')
    .replace(/<meta\s+name="(description|robots|twitter:[^"]*)"[\s\S]*?\/>\s*/g, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/g, '');
  const at = stripped.match(/<meta\s+name="viewport"[^>]*>/);
  if (!at) throw new Error('v/index.html has no viewport meta to put the tags after');
  const i = at.index + at[0].length;
  const withHead =
    stripped.slice(0, i) +
    '\n    ' +
    headTags(page, supabaseUrl, now, R, where) +
    stripped.slice(i);
  const body = /(<main\b[^>]*\bid="page")([^>]*>)[\s\S]*?<!--page-->[\s\S]*?<!--\/page-->/;
  if (!body.test(withHead)) throw new Error('v/index.html has no <!--page--> markers');
  // The "Get Dayli" banner: after <main>, which page.js draws again, so it stays.
  const withBanner = withHead
    .replace(/<\/head>/, () => `  ${appBannerHead()}\n  </head>`)
    .replace(/<\/main>/, () => `</main>\n    ${appBanner('venue')}`);
  // A function, so "$&" and the like in someone's name are not taken as patterns.
  return withBanner.replace(
    body,
    (_all, open, rest) =>
      // data-place: page.js draws the page again when an event on it has finished,
      // and needs to know where the guide links go.
      `${open} data-slug="${esc(page.slug)}"${where ? ` data-place="${esc(JSON.stringify(where))}"` : ''}${rest}\n      ${R.render(page, { supabaseUrl, now, place: where })}`,
  );
}

/** Pages with something coming up. */
export function pagesWithEvents(pages, now = Date.now(), R = renderer()) {
  return pages.filter((p) => goodPage(p) && R.upcoming(p, now).length > 0).map((p) => p.slug);
}

/**
 * The pages to tell Google about (see indexable), with when each was last
 * changed where the data says: [{ slug, lastmod: '2026-12-01' }].
 */
export function pagesForSitemap(pages, now = Date.now(), R = renderer()) {
  return (pages ?? [])
    .filter((p) => indexable(p, now, R))
    .map((p) => {
      const at = Date.parse(p.updated_at);
      return { slug: p.slug, lastmod: Number.isFinite(at) ? new Date(at).toISOString() : null };
    });
}

/**
 * Stand-ins for the events, made from the pages' own lists, for a preview
 * run with --data and no --events: near enough to tell which What's On pages
 * there will be. (Each is put where its page is.)
 */
export function eventsFromPages(pages) {
  const seen = new Map();
  for (const p of pages ?? []) {
    for (const ev of p?.events ?? []) {
      if (ev?.slug && !seen.has(ev.slug)) {
        seen.set(ev.slug, { status: 'published', ...ev, lat: p.lat, lon: p.lon });
      }
    }
  }
  return [...seen.values()];
}

export async function fetchPages(url, key) {
  // Shared with the event pages' copy within one run (SITE_DATA_DIR).
  return sharedFetch('pages', async () => {
    const res = await fetch(`${url}/rest/v1/rpc/pages_public`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`pages_public: HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('pages_public: not a list');
    return data;
  });
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args[0];
  if (!dir) {
    console.error(
      'Usage: node scripts/site/pages.mjs <site-dir> [--data pages.json] [--events events.json]',
    );
    process.exit(2);
  }
  const dataAt = args.indexOf('--data');
  const eventsAt = args.indexOf('--events');
  const { url, key } = readConfig(dir);
  if (!url || !key) {
    console.log('venue pages: config.js has no Supabase project; skipped.');
    return;
  }
  const vDir = path.join(dir, 'v');
  let pages;
  let template;
  let R;
  try {
    template = fs.readFileSync(path.join(vDir, 'index.html'), 'utf8');
    R = loadRenderer(path.join(vDir, 'page.js'));
    pages =
      dataAt > -1
        ? JSON.parse(fs.readFileSync(args[dataAt + 1], 'utf8'))
        : await fetchPages(url, key);
    if (!Array.isArray(pages)) throw new Error('not a list');
  } catch (e) {
    console.log(`venue pages: couldn't get the pages (${e.message}); nothing changed.`);
    return;
  }
  const now = Date.now();
  // Where each page is in the What's On guide, for its breadcrumbs and "More
  // on in …". A nicety: without the events or the map the pages go without.
  let places = { at: () => null };
  try {
    const areas = JSON.parse(fs.readFileSync(path.join(dir, 'whats-on', 'areas.json'), 'utf8'));
    const events =
      eventsAt > -1
        ? JSON.parse(fs.readFileSync(args[eventsAt + 1], 'utf8'))
        : dataAt > -1
          ? eventsFromPages(pages)
          : await fetchEvents(url, key);
    places = guidePlaces(events, areas, now);
  } catch (e) {
    console.log(`venue pages: no What's On links this time (${e.message}).`);
  }
  // Everything is drawn before anything is written, so a bad page can't leave half a set.
  const out = new Map();
  let skipped = 0;
  for (const page of pages) {
    if (!goodPage(page)) {
      skipped++;
      continue;
    }
    try {
      out.set(`${page.slug}.html`, pageHtml(template, page, url, now, R, places.at(page)));
    } catch (e) {
      skipped++;
      console.log(`venue pages: left out ${page.slug} (${e.message}).`);
    }
  }
  let written = 0;
  for (const [file, html] of out) {
    const full = path.join(vDir, file);
    if (!fs.existsSync(full) || fs.readFileSync(full, 'utf8') !== html) {
      fs.writeFileSync(full, html);
      written++;
    }
  }
  fs.writeFileSync(path.join(vDir, 'find.json'), JSON.stringify(findList(pages)));
  // Pages that have gone (hidden, removed, or handed to another address).
  let removed = 0;
  for (const f of fs.readdirSync(vDir)) {
    if (f.endsWith('.html') && f !== 'index.html' && !out.has(f)) {
      fs.rmSync(path.join(vDir, f));
      removed++;
    }
  }
  console.log(
    `venue pages: ${out.size} pages (${written} written, ${removed} removed${skipped ? `, ${skipped} left out` : ''}).`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
