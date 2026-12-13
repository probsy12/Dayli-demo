#!/usr/bin/env node
// Gives every public event a page of its own: /e/<slug>.html in the built
// site, which GitHub Pages serves at daylicalendar.co.uk/e/<slug>.
//
// Each page is the usual event page (e/index.html, which e/event.js still
// finishes off and sells tickets from) with the event already written into
// it: its name, date, place, price and picture in the <head>, for WhatsApp,
// Facebook, iMessage and Google (link previews, and schema.org Event and
// breadcrumb data), and the same again in the body, with links up to its
// venue's page (/v/<slug>) and to the What's On guide for where it is, so
// Google reads the page without running any JavaScript. An event that has
// finished keeps its page for 30 days but asks Google not to list it.
//
// Runs at every site build (scripts/site/build.sh) and every 30 minutes in the
// site's own repository (.github/workflows/event-pages.yml there, copied in by
// scripts/site/publish.sh), so new and changed events show within half an
// hour. Events with no page yet still open through 404.html as before.
// sitemap.xml is written by whats-on.mjs, which runs after this and pages.mjs.
//
// Usage: node scripts/site/event-pages.mjs <site-dir> [--data events.json]
// Reads the Supabase URL and public (anon) key from <site-dir>/config.js and
// the events from public_event_pages(). If the events can't be fetched it
// changes nothing and exits 0, so a hiccup never takes pages down.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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
  isoLocal,
  ldScript,
  origin,
  placeCrumbs,
  readAreas,
  regionFor,
  areasFor,
  storageUrl,
  webUrl,
} from './shared.mjs';

export { SITE, esc, goodSlug };

function fmt(d, opts, tz) {
  try {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: tz || 'Europe/London' }).format(d);
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'Europe/London' }).format(d);
  }
}

const SHORT_DAY = { weekday: 'short', day: 'numeric', month: 'short' };
const LONG_DAY = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };

/** "Sat 6 Dec · 19:30–22:00", as on the page itself; long: "Saturday 6 December 2026 · …". */
export function when(ev, long = false) {
  const start = new Date(ev.starts_at);
  const end = new Date(ev.ends_at);
  const dateOpts = long ? LONG_DAY : SHORT_DAY;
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

export function coverUrl(ev, supabaseUrl) {
  return storageUrl(supabaseUrl, ev.cover_image_path);
}

const cancelled = (ev) => ev.status === 'cancelled';
/** Over: its page stays for people with the link, but is no longer one for Google. */
export const ended = (ev, now = Date.now()) => Date.parse(ev.ends_at) <= now;
const venuePage = (ev) => (goodSlug(ev.page_slug) && ev.page_name ? `/v/${ev.page_slug}` : null);
const saysVenue = (ev) =>
  !!ev.venue_name && String(ev.title).toLowerCase().includes(String(ev.venue_name).toLowerCase());
/** "Hackney" or "London": the part of the guide the event is in, for a line of text. */
const locality = (place) => place?.area?.short ?? place?.area?.name ?? place?.region?.name ?? null;

/**
 * "Vortex Jam Session at Vortex Jazz Club, Sun 6 Dec": what it is, where and
 * when, as people search for it. A weekly night has the same name every week;
 * the date is what tells its pages apart.
 */
export function pageTitle(ev) {
  const at = ev.venue_name && !saysVenue(ev) ? ` at ${ev.venue_name}` : '';
  const day = fmt(new Date(ev.starts_at), SHORT_DAY, ev.timezone);
  return `${cancelled(ev) ? 'Cancelled: ' : ''}${ev.title}${at}, ${day}`;
}

/** "Sat 5 Dec · 19:30–22:00 · The Crown · £2 entry": the line under a link preview. */
export function summaryLine(ev, place) {
  const town = locality(place);
  const said = town && `${ev.venue_name ?? ''}`.toLowerCase().includes(town.toLowerCase());
  const where = ev.venue_name ? ev.venue_name + (town && !said ? `, ${town}` : '') : town;
  return [when(ev), where, price(ev)].filter(Boolean).join(' · ');
}

/** The guide pages above the event, then its venue's page: [{ name, url, path }]. */
export function crumbsFor(ev, place) {
  const out = placeCrumbs(place);
  const page = venuePage(ev);
  if (page) out.push({ name: ev.page_name, path: page, url: SITE + page });
  return out;
}

/** schema.org Event, for Google's event listings. */
export function jsonLd(ev, supabaseUrl) {
  return JSON.stringify({
    '@context': 'https://schema.org',
    ...eventLd(ev, {
      supabaseUrl,
      // With no description of its own, the plain facts of it.
      about: `${ev.title}${ev.venue_name && !saysVenue(ev) ? ` at ${ev.venue_name}` : ''}. ${when(ev, true)}. ${price(ev)}.`,
    }),
  }).replace(/</g, '\\u003c');
}

/** The <head> tags for one event. opts: { place (from guidePlaces), now } */
export function headTags(ev, supabaseUrl, opts = {}) {
  const url = `${SITE}/e/${ev.slug}`;
  const place = goodPlace(opts.place);
  const title = pageTitle(ev);
  const shareTitle = (cancelled(ev) ? 'Cancelled: ' : '') + ev.title;
  const line = [when(ev), ev.venue_name, price(ev)].filter(Boolean).join(' · ');
  const said = summaryLine(ev, place);
  const about = ev.description ? `${said}. ${clip(ev.description, 160)}` : said;
  const image = coverUrl(ev, supabaseUrl);
  const crumbs = [...crumbsFor(ev, place), { name: ev.title, url }];
  const tags = [
    `<title>${esc(title)} · Dayli</title>`,
    `<meta name="description" content="${esc(about)}" />`,
    // Finished: kept for people who have the link, but not a page for Google any more.
    ended(ev, opts.now) ? '<meta name="robots" content="noindex, follow" />' : '',
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:title" content="${esc(shareTitle)}" />`,
    `<meta property="og:description" content="${esc(line)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Dayli" />`,
    `<meta property="og:locale" content="en_GB" />`,
    image ? `<meta property="og:image" content="${esc(image)}" />` : '',
    image ? `<meta property="og:image:alt" content="${esc(ev.title)}" />` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    // The venue's or organiser's own page, for "More from …" (e/event.js).
    ...(venuePage(ev)
      ? [
          `<meta name="dayli:page-slug" content="${esc(ev.page_slug)}" />`,
          `<meta name="dayli:page-name" content="${esc(ev.page_name)}" />`,
        ]
      : []),
    // The pictures and the page's own data come from here: start the connection early.
    origin(supabaseUrl) ? `<link rel="preconnect" href="${esc(origin(supabaseUrl))}" />` : '',
    `<script type="application/ld+json">${jsonLd(ev, supabaseUrl)}</script>`,
    ldScript({ '@context': 'https://schema.org', ...breadcrumbLd(crumbs) }),
  ];
  return tags.filter(Boolean).join('\n    ');
}

/* --- the event itself, already in the page ---------------------------------------
 * e/index.html is a template that e/event.js fills in. Google reads what is in
 * the HTML far more surely than what a script adds later, so the generator
 * fills the same elements in ahead of time; event.js then only adds what it
 * alone knows (tickets) and wires up the buttons. */

const openTag = (id) => new RegExp(`<([a-z0-9]+)\\b[^>]*\\sid="${id}"[^>]*>`);

/** Puts HTML inside the element with this id (one with no element of its own kind inside). */
function setInner(html, id, inner) {
  const re = new RegExp(`(${openTag(id).source})[\\s\\S]*?(</\\2\\s*>)`);
  return html.replace(re, (_all, open, _tag, close) => open + inner + close);
}

/** Changes the opening tag of the element with this id. */
function setTag(html, id, change) {
  return html.replace(openTag(id), (tag) => change(tag));
}
const shown = (tag) => tag.replace(/\s+hidden(?=[\s>])/, '');
const hidden = (tag) => shown(tag).replace(/\s*>$/, ' hidden>');
const withAttr = (name, value) => (tag) =>
  tag.replace(new RegExp(`\\s+${name}="[^"]*"`), '').replace(/\s*>$/, ` ${name}="${esc(value)}">`);

const SEP = '<span aria-hidden="true">›</span>';
const initial = (s) => (String(s ?? '').match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase();
const inName = (c) => c.in ?? c.name;

/** A guide's What's On page on this site ("/whats-on/london/"), or null. */
export function guidePath(url) {
  const m = String(url ?? '').match(
    /^https:\/\/daylicalendar\.co\.uk(\/whats-on\/(?:[a-z0-9-]+\/)*)$/,
  );
  return m ? m[1] : null;
}

/**
 * A guide listing's description ends with the small print: "Run by The Plough.
 * Details from …, checked 3 Dec 2026. Please check with them before you go."
 * It shows in grey under the description. Only for Dayli's own guides.
 */
export function splitNote(text) {
  const s = String(text ?? '');
  const m = /(^|\n|\.)[ \t]*(Run by [^\n]+)$/.exec(s);
  if (!m) return { body: s, note: null };
  return { body: (s.slice(0, m.index) + (m[1] === '.' ? '.' : '')).trim(), note: m[2].trim() };
}

const DAYLI_LINK = /^https?:\/\/(www\.)?daylicalendar\.co\.uk(\/|$)/i;

/** The venue's own website, from its page; never a link back to Dayli. */
function venueSite(venue) {
  const site = webUrl(venue?.website);
  return site && /^https:\/\//i.test(site) && !DAYLI_LINK.test(site) ? site : null;
}

/** Words Dayli wrote about a venue for its page, not the stand-in line every page started with. */
function venueAbout(venue) {
  const bio = String(venue?.bio ?? '').trim();
  return bio && !/^What's on at /.test(bio) ? bio : null;
}

/**
 * "About the venue" on a guide listing: the venue's name, what it is, a few
 * words about it, its Dayli page and its own website. venue is its entry in
 * pages_public(); without one there is no box.
 */
export function venueCardHtml(ev, venue) {
  const page = venuePage(ev);
  if (!page || !venue) return null;
  const name = venue.name || ev.page_name;
  const count = Array.isArray(venue.events) ? venue.events.length : 0;
  const sub = [
    venue.kind,
    venue.area,
    count ? `${count} ${count === 1 ? 'event' : 'events'} coming up` : null,
  ].filter(Boolean);
  const about = venueAbout(venue);
  const site = venueSite(venue);
  return [
    '<div class="venue-top">',
    `<a class="venue-logo" href="${esc(page)}" aria-hidden="true" tabindex="-1">${esc(initial(name))}</a>`,
    '<div>',
    '<p class="venue-kicker">About the venue</p>',
    `<h2 class="venue-h" id="venue-h"><a href="${esc(page)}">${esc(name)}</a></h2>`,
    sub.length ? `<p class="venue-sub">${esc(sub.join(' · '))}</p>` : '',
    '</div></div>',
    about ? `<p class="venue-about">${esc(about)}</p>` : '',
    site
      ? `<div class="venue-actions"><a class="btn" href="${esc(site)}" target="_blank" rel="noopener">Visit their website <span aria-hidden="true">↗</span></a></div>`
      : '',
  ].join('');
}

/** "At The Plough, Hackney" for a guide listing; "Organised by X · Website · More from Y" otherwise. */
function byHtml(ev, venue) {
  const bits = [];
  if (ev.organiser_guide) {
    // One of Dayli's own guides lists an event; the venue runs it. Its name
    // opens the venue's own page here (the pub, for its quiz). The guide
    // itself is a small link at the bottom of the page.
    const page = venuePage(ev);
    const name = ev.page_name || ev.venue_name;
    if (!name) return '';
    const area = venue?.area && !String(name).includes(venue.area) ? `, ${esc(venue.area)}` : '';
    return `At ${page ? `<a href="${esc(page)}">${esc(name)}</a>` : esc(name)}${area}`;
  }
  if (ev.organiser_name) {
    bits.push(esc(`Organised by ${ev.organiser_name}`));
    const site = webUrl(ev.organiser_website);
    if (site) bits.push(`<a href="${esc(site)}" target="_blank" rel="noopener">Website</a>`);
  }
  if (venuePage(ev)) {
    bits.push(`<a id="more-from" href="${esc(venuePage(ev))}">More from ${esc(ev.page_name)}</a>`);
  }
  return bits.join(' · ');
}

/**
 * The line icons (e/icons.js in the site, also what the browser uses), or
 * null when the site has none: the page then goes without icons.
 */
export function loadIcons(eDir) {
  try {
    const src = fs.readFileSync(path.join(eDir, 'icons.js'), 'utf8');
    const m = { exports: {} };
    new Function('module', 'exports', src)(m, m.exports);
    return typeof m.exports.svg === 'function' && typeof m.exports.iconFor === 'function'
      ? m.exports
      : null;
  } catch {
    return null;
  }
}
const NO_ICONS = { svg: () => '', iconFor: () => 'star' };

/** [{a, b}] from an event's highlights or questions, with the empty ones left out. */
function pairs(list, a, b) {
  return (Array.isArray(list) ? list : [])
    .filter((x) => x && typeof x[a] === 'string' && x[a].trim())
    .map((x) => ({ [a]: x[a].trim(), [b]: typeof x[b] === 'string' ? x[b].trim() : '' }));
}

/** The map of where it is (OpenStreetMap, loaded when scrolled to), or null with no place. */
export function mapHtml(ev) {
  if (typeof ev.lat !== 'number' || typeof ev.lon !== 'number') return null;
  const dx = 0.006;
  const dy = 0.0035;
  const bbox = [ev.lon - dx, ev.lat - dy, ev.lon + dx, ev.lat + dy]
    .map((n) => n.toFixed(5))
    .join('%2C');
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${ev.lat.toFixed(5)}%2C${ev.lon.toFixed(5)}`;
  return `<iframe title="${esc(`Map of ${ev.venue_name || 'where it is'}`)}" loading="lazy" referrerpolicy="no-referrer" src="${esc(src)}"></iframe>`;
}

/** The template with the event written into its body. opts: { place, now, venue, icons } */
export function fillBody(template, ev, supabaseUrl, opts = {}) {
  // An older template, or one somebody has rearranged: leave the body to event.js.
  if (
    !['event', 'loading', 'title', 'when', 'when-long', 'price'].every((id) =>
      openTag(id).test(template),
    )
  ) {
    return template;
  }
  const place = goodPlace(opts.place);
  const image = coverUrl(ev, supabaseUrl);
  const page = venuePage(ev);
  let h = template;
  h = setTag(h, 'loading', hidden);
  h = setTag(h, 'event', (tag) => withAttr('data-static', ev.slug)(shown(tag)));

  const crumbs = crumbsFor(ev, place);
  if (crumbs.length > 1) {
    h = setTag(h, 'crumbs', shown);
    h = setInner(
      h,
      'crumbs',
      crumbs.map((c) => `<a href="${esc(c.path)}">${esc(c.name)}</a>`).join(SEP),
    );
  }
  const ic = opts.icons || NO_ICONS;
  const wrapped = openTag('hero-wrap').test(h);
  h = setInner(
    h,
    'hero',
    image
      ? `<img src="${esc(image)}" alt="${esc(ev.title)}" fetchpriority="high" decoding="async" onerror="this.remove()" />`
      : wrapped
        ? ''
        : esc(initial(ev.title)),
  );
  // No picture: the name on a coloured panel.
  if (!image && wrapped) h = setTag(h, 'hero-wrap', withAttr('class', 'hero-wrap no-pic'));
  if (ev.tagline && openTag('tagline').test(h)) {
    h = setTag(h, 'tagline', shown);
    h = setInner(h, 'tagline', esc(ev.tagline));
  }
  const high = pairs(ev.highlights, 'title', 'detail');
  if (high.length && openTag('hl').test(h)) {
    h = setTag(h, 'hl-sec', shown);
    h = setInner(
      h,
      'hl',
      high
        .map(
          (x) =>
            `<div class="hl-i">${ic.svg(ic.iconFor(x.title, x.detail))}<b>${esc(x.title)}</b>${x.detail ? `<span>${esc(x.detail)}</span>` : ''}</div>`,
        )
        .join(''),
    );
  }
  const faqs = pairs(ev.faqs, 'q', 'a').filter((x) => x.a);
  if (faqs.length && openTag('faq').test(h)) {
    h = setTag(h, 'faq-sec', shown);
    h = setInner(
      h,
      'faq',
      faqs
        .map(
          (x) =>
            `<details><summary><span>${esc(x.q)}</span>${ic.svg('chev', 18)}</summary><p>${esc(x.a)}</p></details>`,
        )
        .join(''),
    );
  }
  const map = mapHtml(ev);
  if (map && openTag('map').test(h)) {
    h = setTag(h, 'map-sec', shown);
    h = setInner(h, 'map', map);
    const q = ev.address ? encodeURIComponent(ev.address) : `${ev.lat},${ev.lon}`;
    h = setInner(
      h,
      'map-addr',
      [
        ev.venue_name ? `<b>${esc(ev.venue_name)}</b><br />` : '',
        ev.address ? `${esc(ev.address)}<br />` : '',
        `<a href="https://maps.google.com/?q=${esc(q)}" target="_blank" rel="noopener">Open in Maps</a>`,
      ].join(''),
    );
  }
  if (ev.accessibility && openTag('access-row').test(h)) {
    h = setTag(h, 'access-row', shown);
    h = setInner(h, 'access', esc(ev.accessibility));
  }
  if (cancelled(ev)) h = setTag(h, 'cancelled', shown);
  else if (ended(ev, opts.now)) {
    h = setTag(h, 'ended', shown);
    if (page) {
      h = setInner(
        h,
        'ended',
        `This event has finished. <a href="${esc(page)}">See what’s next from ${esc(ev.page_name)}</a>`,
      );
    }
  }
  h = setInner(h, 'when', esc(when(ev)));
  h = setInner(h, 'title', esc(ev.title));
  const listed = !!ev.organiser_guide;
  const venue = listed ? (opts.venue ?? null) : null;
  h = setInner(h, 'by', byHtml(ev, venue));
  if (ev.organiser_guide) h = setTag(h, 'by', withAttr('data-listed', '1'));
  h = setInner(
    h,
    'when-long',
    `<time datetime="${esc(isoLocal(ev.starts_at, ev.timezone))}">${esc(when(ev, true))}</time>`,
  );
  if (ev.venue_name || ev.address) {
    h = setTag(h, 'where-row', shown);
    h = setInner(
      h,
      'venue',
      listed && page && ev.venue_name
        ? `<a class="venue-link" href="${esc(page)}">${esc(ev.venue_name)}</a>`
        : esc(ev.venue_name ?? ''),
    );
    if (ev.address) {
      h = setInner(h, 'address', esc(ev.address));
      h = setTag(
        h,
        'address',
        withAttr('href', `https://maps.google.com/?q=${encodeURIComponent(ev.address)}`),
      );
    } else {
      h = setTag(h, 'address', hidden);
    }
  }
  h = setInner(h, 'price', esc(price(ev)));
  h = setTag(h, 'price', withAttr('data-static', '1'));
  if (ev.description) {
    // The list of events carries the first 600 characters; event.js puts the rest in.
    const whole = String(ev.description);
    const cut = whole.length >= 600 ? `${whole.replace(/\s+\S*$/, '')}…` : whole;
    const { body, note } =
      listed && whole.length < 600 ? splitNote(whole) : { body: cut, note: null };
    h = setTag(h, 'desc-card', shown);
    h = setInner(h, 'desc', esc(body));
    if (note && openTag('desc-note').test(h)) {
      h = setTag(h, 'desc-note', shown);
      h = setInner(h, 'desc-note', esc(note));
    }
  }
  // A guide listing: the venue's page on Dayli sits with the buttons at the top.
  if (listed && venuePage(ev) && openTag('venue-btn').test(h)) {
    h = setTag(h, 'venue-btn', (t) => withAttr('href', venuePage(ev))(shown(t)));
  }
  const card = listed ? venueCardHtml(ev, venue) : null;
  if (card && openTag('venue-card').test(h)) {
    h = setTag(h, 'venue-card', shown);
    h = setInner(h, 'venue-card', card);
  }
  const tags = (Array.isArray(ev.tags) ? ev.tags : []).filter((t) => typeof t === 'string' && t);
  if (tags.length) h = setInner(h, 'tags', tags.map((t) => `<li>${esc(t)}</li>`).join(''));
  if (place) {
    const links = [
      place.area
        ? `<a href="/whats-on/${esc(place.region.slug)}/${esc(place.area.slug)}/">What’s on in ${esc(inName(place.area))}</a>`
        : '',
      `<a href="/whats-on/${esc(place.region.slug)}/">What’s on in ${esc(inName(place.region))}</a>`,
    ].filter(Boolean);
    h = setTag(h, 'near', shown);
    h = setInner(h, 'near', `More to do nearby: ${links.join(' · ')}`);
  }
  if (listed) {
    // The guide matters less than the venue: a small line at the bottom.
    const guide = guidePath(ev.organiser_website);
    const bits = [
      ev.organiser_name
        ? `Found through ${guide ? `<a href="${esc(guide)}">${esc(ev.organiser_name)}</a>` : esc(ev.organiser_name)}`
        : '',
      place?.area
        ? `<a href="/whats-on/${esc(place.region.slug)}/${esc(place.area.slug)}/">More in ${esc(inName(place.area))}</a>`
        : place
          ? `<a href="/whats-on/${esc(place.region.slug)}/">More in ${esc(inName(place.region))}</a>`
          : '',
    ].filter(Boolean);
    if (bits.length) {
      h = setTag(h, 'near', (tag) => shown(tag).replace('class="near"', 'class="near small"'));
      h = setInner(h, 'near', bits.join(' · '));
    }
  }
  // The "Get Dayli" banner, in its place at the foot of the event: on a phone
  // "Get tickets" has the bottom of the screen, so this one never sits there.
  const foot = /<p class="foot"|<\/article>/;
  if (foot.test(h))
    h = h.replace(foot, (at) => `${appBanner('event', { inline: true })}\n        ${at}`);
  return h;
}

/** The event page template with this event in its head and its body. opts: { place, now } */
export function pageFor(template, ev, supabaseUrl, opts = {}) {
  const stripped = template
    .replace(/<title>[\s\S]*?<\/title>\s*/, '')
    .replace(/<!--stand-in[\s\S]*?-->\s*/, '')
    .replace(/<meta\s+property="og:[^"]*"[\s\S]*?\/>\s*/g, '')
    .replace(/<meta\s+name="(description|robots|twitter:[^"]*)"[\s\S]*?\/>\s*/g, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/g, '');
  const at = stripped.match(/<meta\s+name="viewport"[^>]*>/);
  if (!at) throw new Error('e/index.html has no viewport meta to put the tags after');
  const i = at.index + at[0].length;
  const withHead = (
    stripped.slice(0, i) +
    '\n    ' +
    headTags(ev, supabaseUrl, opts) +
    stripped.slice(i)
  ).replace(/<\/head>/, () => `  ${appBannerHead()}\n  </head>`);
  return fillBody(withHead, ev, supabaseUrl, opts);
}

export function readConfig(dir) {
  const js = fs.readFileSync(path.join(dir, 'config.js'), 'utf8');
  const url = js.match(/supabaseUrl:\s*'([^']+)'/)?.[1];
  const key = js.match(/supabaseAnonKey:\s*'([^']+)'/)?.[1];
  return { url, key };
}

/**
 * One download per run. The website job runs three builders (event pages,
 * venue pages, What's On) that need the same data; with SITE_DATA_DIR set,
 * the first one to fetch saves it there and the others read that copy, so
 * Supabase is asked once instead of three times.
 */
export async function sharedFetch(name, load) {
  const dir = process.env.SITE_DATA_DIR;
  const file = dir ? path.join(dir, `${name}.json`) : null;
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const data = await load();
  if (file) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  }
  return data;
}

/** Every venue's and organiser's page (pages_public()). */
async function fetchPagesFor(url, key) {
  return sharedFetch('pages', () => loadPages(url, key));
}
async function loadPages(url, key) {
  const res = await fetch(`${url}/rest/v1/rpc/pages_public`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const pages = await res.json();
  if (!Array.isArray(pages)) throw new Error('not a list');
  return pages;
}

export async function fetchEvents(url, key) {
  return sharedFetch('events', () => loadEvents(url, key));
}
async function loadEvents(url, key) {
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

/** The pages a one-page build is asked for: "a,b c" → ['a', 'b', 'c'], good addresses only, at most 20. */
export function parseSlugs(text) {
  const slugs = String(text ?? '')
    .split(/[\s,]+/)
    .filter((s) => goodSlug(s));
  return [...new Set(slugs)].slice(0, 20);
}

/** Just these events (public_event_pages_for()), for a one-page build. */
export async function fetchEventsFor(url, key, slugs) {
  const res = await fetch(`${url}/rest/v1/rpc/public_event_pages_for`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ p_slugs: slugs }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`public_event_pages_for: HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('public_event_pages_for: not a list');
  return data;
}

/**
 * guidePlaces() without the events: where a point is in the What's On guide,
 * judged by which guide pages the site already has (whats-on/<region>/ and
 * whats-on/<region>/<area>/, built by whats-on.mjs on the daily run). The
 * one-page build uses it, so a new event's page links to the same guide
 * pages the daily build would give it.
 */
export function placesOnDisk(dir, config) {
  const cfg = readAreas(config);
  const has = (...parts) => fs.existsSync(path.join(dir, 'whats-on', ...parts, 'index.html'));
  const plain = (c) => ({
    slug: c.slug,
    name: c.name,
    ...(c.in ? { in: c.in } : {}),
    ...(c.short ? { short: c.short } : {}),
  });
  return {
    at(point) {
      const region = regionFor(point, cfg);
      if (!region || !has(region.slug)) return null;
      const area = areasFor(point, region).find((a) => has(region.slug, a.slug));
      return { region: plain(region), area: area ? plain(area) : null };
    },
  };
}

/**
 * The one-page build: when an organiser publishes, edits, cancels or removes
 * an event, Dayli asks for just its page (event-pages.yml, slugs input).
 * events is what public_event_pages_for() gave for slugs; a slug it left out
 * is no longer public, so its page goes. Dayli's guide listings are left to
 * the full build, which draws them with their venue box. Nothing else in e/
 * is touched. opts: { now, places, icons } (places: placesOnDisk(); icons: loadIcons()).
 */
export function buildOnly(eDir, template, events, slugs, supabaseUrl, opts = {}) {
  const { now = Date.now(), places = { at: () => null } } = opts;
  const bySlug = new Map(events.filter((ev) => ev && goodSlug(ev.slug)).map((ev) => [ev.slug, ev]));
  const out = { written: 0, removed: 0, same: 0, left: 0 };
  for (const slug of slugs) {
    if (!goodSlug(slug)) continue;
    const full = path.join(eDir, `${slug}.html`);
    const ev = bySlug.get(slug);
    if (!ev || !ev.title || !ev.starts_at || !ev.ends_at) {
      if (fs.existsSync(full)) {
        fs.rmSync(full);
        out.removed++;
      }
      continue;
    }
    if (ev.organiser_guide) {
      out.left++;
      continue;
    }
    const html = pageFor(template, ev, supabaseUrl, {
      place: places.at(ev),
      now,
      venue: null,
      icons: opts.icons,
    });
    if (fs.existsSync(full) && fs.readFileSync(full, 'utf8') === html) {
      out.same++;
      continue;
    }
    fs.writeFileSync(full, html);
    out.written++;
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args[0];
  if (!dir) {
    console.error(
      'Usage: node scripts/site/event-pages.mjs <site-dir> [--data events.json] [--only slug,slug]',
    );
    process.exit(2);
  }
  const dataAt = args.indexOf('--data');
  const onlyAt = args.indexOf('--only');
  const { url, key } = readConfig(dir);
  if (!url || !key) {
    console.log('event pages: config.js has no Supabase project; skipped.');
    return;
  }
  if (onlyAt > -1) {
    const slugs = parseSlugs(args[onlyAt + 1]);
    if (!slugs.length) {
      console.log('event pages: no event addresses given; nothing changed.');
      return;
    }
    let found;
    try {
      found =
        dataAt > -1
          ? JSON.parse(fs.readFileSync(args[dataAt + 1], 'utf8'))
          : await fetchEventsFor(url, key, slugs);
    } catch (e) {
      console.log(`event pages: couldn't get ${slugs.join(', ')} (${e.message}); nothing changed.`);
      return;
    }
    const eDir = path.join(dir, 'e');
    const template = fs.readFileSync(path.join(eDir, 'index.html'), 'utf8');
    let places = { at: () => null };
    try {
      const areas = JSON.parse(fs.readFileSync(path.join(dir, 'whats-on', 'areas.json'), 'utf8'));
      places = placesOnDisk(dir, areas);
    } catch (e) {
      console.log(`event pages: no What's On map (${e.message}); pages go without guide links.`);
    }
    const r = buildOnly(eDir, template, found, slugs, url, { places, icons: loadIcons(eDir) });
    console.log(
      `event pages: ${slugs.join(', ')} (${r.written} written, ${r.removed} removed, ${r.same} unchanged${r.left ? `, ${r.left} left to the daily build as Dayli guide listings` : ''}).`,
    );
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
  const icons = loadIcons(eDir);
  const now = Date.now();
  // Where each event is in the What's On guide, for its breadcrumbs and
  // "More to do nearby". Without the map the pages simply go without.
  let places = { at: () => null };
  try {
    const areas = JSON.parse(fs.readFileSync(path.join(dir, 'whats-on', 'areas.json'), 'utf8'));
    places = guidePlaces(events, areas, now);
  } catch (e) {
    console.log(`event pages: no What's On map (${e.message}); pages go without guide links.`);
  }
  // Each venue's page, for "About the venue" on guide listings. Without them the box is left out.
  let venues = new Map();
  try {
    const pages = await fetchPagesFor(url, key);
    venues = new Map(pages.filter((p) => p && goodSlug(p.slug)).map((p) => [p.slug, p]));
  } catch (e) {
    console.log(`event pages: no venue pages (${e.message}); listings go without the venue box.`);
  }
  const keep = new Set();
  let written = 0;
  for (const ev of events) {
    if (!ev || !goodSlug(ev.slug) || !ev.title || !ev.starts_at || !ev.ends_at) continue;
    const file = `${ev.slug}.html`;
    keep.add(file);
    const html = pageFor(template, ev, url, {
      place: places.at(ev),
      now,
      venue: ev.page_slug ? (venues.get(ev.page_slug) ?? null) : null,
      icons,
    });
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
  console.log(`event pages: ${keep.size} pages (${written} written, ${removed} removed).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
