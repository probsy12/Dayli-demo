#!/usr/bin/env node
// The What's On guide on the website: daylicalendar.co.uk/whats-on/.
//
//   /whats-on/                    pick your region
//   /whats-on/<region>/           the weekend guide for a region ("London")
//   /whats-on/<region>/<area>/    the same for one part of it ("Hackney")
//   /whats-on/new-years-eve/      New Year's Eve across every region
//   /whats-on/<region>/new-years-eve/   the same for one region, once it has any
//
// Every page is plain HTML with the events already in it, so Google reads it
// as it is: a pick of the weekend, shelves (free, live music, with the kids…),
// venues, areas, then everything for the next 60 days, which
// web/whats-on/filter.js narrows down in the browser without a reload (the
// choice lives after a # in the address, so it never makes a second page).
// Regions and areas are circles on the map in web/whats-on/areas.json; an
// event belongs to an area when it is inside its circle. An area gets a page
// once it has MIN_AREA_EVENTS upcoming events. A page with too little on it
// to be worth finding (see thin()) is written but asks Google not to list it.
//
// Also writes sitemap.xml for the whole site (the one place that does): the
// home page, these pages, venue pages worth listing, and upcoming events.
//
// Runs at every site build after event-pages.mjs and pages.mjs, and every 30
// minutes in the site's own repository (copied there by publish.sh).
//
// Usage: node scripts/site/whats-on.mjs <site-dir> [--data events.json] [--pages pages.json]
// Reads the events from public_event_pages() (and, for venue pictures,
// pages_public() if it answers). If the events can't be fetched it changes
// nothing and exits 0.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { fetchEvents, readConfig } from './event-pages.mjs';
import { fetchPages, pagesForSitemap, renderer } from './pages.mjs';
import {
  MIN_AREA_EVENTS,
  SITE,
  appBanner,
  appBannerHead,
  areasFor,
  breadcrumbLd,
  clip,
  distanceKm,
  esc,
  eventLd,
  goodSlug,
  ldScript,
  onGuide,
  origin,
  readAreas,
  regionFor,
} from './shared.mjs';

// Where things are on the map lives in shared.mjs (the event and venue pages use it too).
export { MIN_AREA_EVENTS, areasFor, distanceKm, readAreas, regionFor };
export const LIST_DAYS = 60;
const DAY = 86_400_000;
const TZ = 'Europe/London';

/* --- London time ----------------------------------------------------------- */

// One formatter per time zone (a guide outside the UK, such as Ghent, has its own).
const formats = new Map();
function partsFormat(tz) {
  if (!formats.has(tz))
    formats.set(
      tz,
      new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        weekday: 'short',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        hourCycle: 'h23',
      }),
    );
  return formats.get(tz);
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The clock on the wall in London (or tz) at this moment. */
export function londonParts(ms, tz = TZ) {
  const o = {};
  for (const p of partsFormat(tz).formatToParts(new Date(ms))) o[p.type] = p.value;
  return {
    y: Number(o.year),
    m: Number(o.month),
    d: Number(o.day),
    h: Number(o.hour) % 24,
    mi: Number(o.minute),
    wd: WEEKDAYS.indexOf(o.weekday),
  };
}

/** The moment it is that time on the wall in London (days may overflow: 32 Jan is 1 Feb). */
export function londonTime(y, m, d, h = 0, mi = 0, tz = TZ) {
  const wall = Date.UTC(y, m - 1, d, h, mi);
  let ms = wall;
  // Twice, so the hour around a clock change comes out right.
  for (let i = 0; i < 2; i++) {
    const p = londonParts(ms, tz);
    ms -= Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - wall;
  }
  return ms;
}

const pad = (n) => String(n).padStart(2, '0');

/** "2026-12-05": the day in London. */
export function londonDay(ms, tz = TZ) {
  const p = londonParts(ms, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** "Sat 5 December" from a London day. */
export function dayHeading(day) {
  const [y, m, d] = day.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WEEKDAYS[wd]} ${d} ${MONTHS[m - 1]}`;
}

/**
 * The weekend: Friday 5pm to the end of Sunday, London time. From Monday to
 * Friday afternoon it is the one coming; from Friday 5pm it is the one we're in.
 * { start, end (Monday 00:00, not included), key (the Friday, "2026-12-04") }
 */
export function weekendWindow(now = Date.now(), tz = TZ) {
  const p = londonParts(now, tz);
  // Days from today to that Friday: Mon 4 … Thu 1, Fri 0, Sat -1, Sun -2.
  const toFriday = p.wd === 0 ? -2 : 5 - p.wd;
  const start = londonTime(p.y, p.m, p.d + toFriday, 17, 0, tz);
  const end = londonTime(p.y, p.m, p.d + toFriday + 3, 0, 0, tz);
  return { start, end, key: londonDay(start, tz), tz };
}

/** "Sat 5 – Sun 6 December": what is left of the weekend, as the masthead says it. */
export function weekendLabel(win, now = Date.now()) {
  const tz = win.tz ?? TZ;
  const from = londonParts(Math.max(win.start, Math.min(now, win.end - 1)), tz);
  const to = londonParts(win.end - 1, tz);
  const a = `${WEEKDAYS[from.wd]} ${from.d}`;
  const b = `${WEEKDAYS[to.wd]} ${to.d} ${MONTHS[to.m - 1]}`;
  if (from.d === to.d && from.m === to.m) return b;
  return from.m === to.m ? `${a} – ${b}` : `${a} ${MONTHS[from.m - 1]} – ${b}`;
}

/* --- kinds of event ---------------------------------------------------------- */

export const CATEGORIES = {
  music: { label: 'Music', colour: '#b4432f' },
  nightlife: { label: 'Nightlife', colour: '#5b3a8c' },
  comedy: { label: 'Comedy', colour: '#c2571a' },
  quiz: { label: 'Quizzes', colour: '#6a4bc4' },
  family: { label: 'Family', colour: '#3a61c9' },
  food_drink: { label: 'Food and drink', colour: '#8a6116' },
  market: { label: 'Markets', colour: '#2f6b4f' },
  arts_theatre: { label: 'Arts and theatre', colour: '#7d3b6a' },
  sport_fitness: { label: 'Sport and fitness', colour: '#2a7a86' },
  community: { label: 'Community', colour: '#4d6b2f' },
};
const OTHER = { label: 'Other', colour: '#5f5a52' };
const category = (ev) => CATEGORIES[ev.category] ?? OTHER;
const catKey = (ev) => (CATEGORIES[ev.category] ? ev.category : 'other');
const isFree = (ev) => !!ev.is_free || ev.price_from_pence == null;

/** The shelves under the pick, in order. Each shows only with two or more events. */
export const SHELVES = [
  { id: 'free', title: 'Free this weekend', sub: 'No ticket needed', free: true },
  { id: 'music', title: 'Live music', cats: ['music'] },
  { id: 'kids', title: 'With the kids', cats: ['family'] },
  { id: 'food', title: 'Food and drink', cats: ['food_drink'] },
  { id: 'laughs', title: 'Comedy and quizzes', cats: ['comedy', 'quiz'] },
  { id: 'markets', title: 'Markets', cats: ['market'] },
];
const SHELF_CARDS = 10;

/* --- choosing ---------------------------------------------------------------- */

/** A stable number from a string (FNV-1a), for choices that must not change per run. */
export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The pictures Dayli's guides give their listings, as against an organiser's own. */
export const isGuideCover = (p) => /(^|\/)guide-[a-z0-9-]+\.[a-z0-9]+$/i.test(String(p ?? ''));
const ownCover = (ev) => !!ev.cover_image_path && !isGuideCover(ev.cover_image_path);

/**
 * One list item per event we can place and show: published, still to finish,
 * with a safe address. { ev, s, e, day, region, areas }
 */
export function prepare(events, config, now = Date.now()) {
  const out = [];
  for (const ev of events ?? []) {
    if (!onGuide(ev, now)) continue;
    const s = Date.parse(ev.starts_at);
    const e = Date.parse(ev.ends_at);
    const region = regionFor(ev, config);
    if (!region) continue;
    // The day on the wall where the event is (a Ghent event's day is Brussels time).
    const day = londonDay(Math.max(s, now), ev.timezone || region.timezone || TZ);
    out.push({ ev, s, e, day, region, areas: areasFor(ev, region) });
  }
  return out.sort((a, b) => a.s - b.s || (a.ev.slug < b.ev.slug ? -1 : 1));
}

const inWindow = (it, win, now) => it.s < win.end && it.e > Math.max(win.start, now);

/**
 * The pick of the weekend from these events: a promoted one first, then one
 * selling tickets on Dayli, then one with its organiser's own picture, then a
 * one-off before a weekly regular. Ties go by a number made from the event
 * and the weekend, so the pick holds all weekend and moves on the next.
 */
export function pickOfWeekend(items, win, now = Date.now()) {
  const titles = new Map();
  for (const it of items) titles.set(it.ev.title, (titles.get(it.ev.title) ?? 0) + 1);
  const rank = (it) => [
    it.ev.promoted ? 0 : 1,
    it.ev.ticketing === 'dayli' ? 0 : 1,
    ownCover(it.ev) ? 0 : 1,
    titles.get(it.ev.title) === 1 ? 0 : 1,
    hash(`${it.ev.slug}|${win.key}`),
  ];
  const before = (a, b) => {
    const i = a.findIndex((v, j) => v !== b[j]);
    return i > -1 && a[i] < b[i];
  };
  let best = null;
  let bestRank = null;
  for (const it of items) {
    if (!inWindow(it, win, now)) continue;
    const r = rank(it);
    if (!best || before(r, bestRank)) [best, bestRank] = [it, r];
  }
  return best;
}

/** One of each: a market on every Saturday shows once on a shelf, the next date. */
function oneEach(items) {
  const seen = new Set();
  return items.filter((it) => {
    const k = `${it.ev.title}|${it.ev.venue_name ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
/**
 * The cards for a shelf: promoted events first, then ones no earlier shelf
 * has shown, so the same market doesn't lead every row. Notes what it shows.
 */
function shelfCards(items, shown) {
  const order = [
    ...items.filter((it) => it.ev.promoted),
    ...items.filter((it) => !it.ev.promoted && !shown.has(it.ev.slug)),
    ...items.filter((it) => !it.ev.promoted && shown.has(it.ev.slug)),
  ].slice(0, SHELF_CARDS);
  for (const it of order) shown.add(it.ev.slug);
  return order;
}

/**
 * The shelves for these events: { id, title, sub, items, total, href }; total
 * is how many rows the "See all" link (href) leaves in the list below.
 * "Today" comes first while anything is left of today. The others show this
 * weekend's events, or the next two weeks' when the weekend is thin.
 */
export function shelvesFor(items, win, now = Date.now()) {
  const out = [];
  const shown = new Set();
  const today = londonDay(now, win.tz);
  const allToday = items.filter((it) => it.day === today);
  const todays = oneEach(allToday);
  if (todays.length >= 2) {
    out.push({
      id: 'today',
      title: 'Today',
      sub: dayHeading(today),
      items: shelfCards(todays, shown),
      total: allToday.length,
      href: '#when=today',
    });
  }
  const weekend = items.filter((it) => inWindow(it, win, now));
  const fortnight = items.filter((it) => it.s < now + 14 * DAY);
  for (const shelf of SHELVES) {
    const fits = (it) => (shelf.free ? isFree(it.ev) : shelf.cats.includes(it.ev.category));
    const type = shelf.cats ? `type=${shelf.cats.join(',')}` : 'free=1';
    let all = weekend.filter(fits);
    let found = oneEach(all);
    let sub = shelf.sub ?? 'This weekend';
    let href = `#when=weekend&${type}`;
    if (found.length < 2 && !shelf.free) {
      all = fortnight.filter(fits);
      found = oneEach(all);
      sub = 'In the next two weeks';
      // The list has no "two weeks" filter: the link shows every date of that kind.
      href = `#${type}`;
      all = items.filter((it) => it.s < now + LIST_DAYS * DAY && fits(it));
    }
    if (found.length < 2) continue;
    out.push({
      id: shelf.id,
      title: shelf.title,
      sub,
      items: shelfCards(found, shown),
      total: all.length,
      href,
    });
  }
  return out;
}

/** Venue and organiser pages among these events, busiest first: { slug, name, count }. */
export function venuesFor(items) {
  const by = new Map();
  for (const it of items) {
    const { page_slug: slug, page_name: name } = it.ev;
    if (!goodSlug(slug) || !name) continue;
    const v = by.get(slug) ?? { slug, name, count: 0 };
    v.count++;
    by.set(slug, v);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || (a.slug < b.slug ? -1 : 1));
}

/* --- drawing ----------------------------------------------------------------- */

const initial = (s) => (String(s ?? '').match(/[A-Za-z0-9]/)?.[0] ?? 'D').toUpperCase();
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const inName = (place) => place.in ?? place.name;

/** "On now", "7:45pm" (today), "Sat 12pm" (this week) or "Sat 12 Dec · 12pm". */
export function cardWhen(it, now = Date.now(), R = renderer()) {
  const { ev } = it;
  if (it.s <= now) return 'On now';
  const time = R.timeShort(ev.starts_at, ev.timezone);
  const days = R.dayNumber(new Date(it.s), ev.timezone) - R.dayNumber(new Date(now), ev.timezone);
  if (days === 0) return `Today ${time}`;
  if (days < 7) return `${R.dayShort(ev.starts_at, ev.timezone).split(' ')[0]} ${time}`;
  return `${R.dayShort(ev.starts_at, ev.timezone)} · ${time}`;
}

/**
 * Whether cards show the stock pictures Dayli's guides give their listings
 * (one drawing per kind of event). Off: a shelf of the same drawing five
 * times over says less than the coloured letter blocks, and an organiser's
 * own photo stands out among them. The pick of the weekend shows it either way.
 */
export const STOCK_COVERS_ON_CARDS = false;

/** The coloured block behind a letter: the kind's colour, with a sheen that varies a little. */
function block(colour, key) {
  return `background:linear-gradient(${[125, 160, 200, 235][hash(key) % 4]}deg,rgba(255,255,255,.2),rgba(0,0,0,.16)) ${colour}`;
}

function picture(ev, supabaseUrl, R, full = false) {
  if (!ev.cover_image_path) return '';
  if (!full && !STOCK_COVERS_ON_CARDS && isGuideCover(ev.cover_image_path)) return '';
  const src = R.storageUrl(
    supabaseUrl,
    full ? ev.cover_image_path : R.thumbPath(ev.cover_image_path),
  );
  // The pick of the weekend is the first thing on the page: fetched first, not lazily.
  // alt is empty on purpose: every picture sits in a link beside the event's name.
  return full
    ? `<img src="${esc(src)}" alt="" fetchpriority="high" decoding="async" onerror="this.remove()" />`
    : `<img src="${esc(src)}" alt="" width="160" height="160" loading="lazy" decoding="async" onerror="this.remove()" />`;
}

/** Paid for (a Spotlight) or a founding organiser's free promotion: always said, it's an advert. */
export function promotedTag(ev) {
  return ev.promoted ? '<span class="tag promo">Promoted</span>' : '';
}

function card(it, ctx) {
  const { ev } = it;
  const meta = [cardWhen(it, ctx.now, ctx.R), ctx.R.priceShort(ev)].join(' · ');
  return (
    `<a class="cd" href="/e/${esc(ev.slug)}">` +
    `<span class="im" style="${block(category(ev).colour, ev.title)}"><span class="lt">${esc(initial(ev.title))}</span>${picture(ev, ctx.supabaseUrl, ctx.R)}</span>` +
    `<span class="t">${esc(ev.title)}</span>` +
    `<span class="m">${esc(meta)}</span>` +
    (ev.venue_name ? `<span class="m v">${esc(ev.venue_name)}</span>` : '') +
    promotedTag(ev) +
    (ev.ticketing === 'dayli' ? '<span class="tag green">Tickets on Dayli</span>' : '') +
    '</a>'
  );
}

function shelfHtml(shelf, ctx) {
  return (
    `<section class="shelf" id="shelf-${shelf.id}"><div class="hd"><h2>${esc(shelf.title)}</h2>` +
    (shelf.total > shelf.items.length || shelf.total > 2
      ? `<a href="${esc(shelf.href)}">See all ${shelf.total}</a>`
      : '') +
    `</div><p class="sub">${esc(shelf.sub)}</p><div class="row">` +
    shelf.items.map((it) => card(it, ctx)).join('') +
    '</div></section>'
  );
}

function leadHtml(it, ctx, label = 'Pick of the weekend') {
  const { ev } = it;
  const firstPara = String(ev.description ?? '').split(/\n\s*\n/)[0];
  const line = [cardWhen(it, ctx.now, ctx.R), ev.venue_name, ctx.R.priceShort(ev)]
    .filter(Boolean)
    .join(' · ');
  return (
    `<a class="lead" href="/e/${esc(ev.slug)}" style="background:${category(ev).colour}">` +
    `<span class="lt">${esc(initial(ev.title))}</span>${picture(ev, ctx.supabaseUrl, ctx.R, true)}` +
    `<span class="in"><span class="k">${esc(ev.promoted ? `Promoted · ${label}` : label)}</span><span class="t">${esc(ev.title)}</span>` +
    `<span class="why">${esc(line)}</span>` +
    (firstPara ? `<span class="why more">${esc(clip(firstPara, 130))}</span>` : '') +
    '</span></a>'
  );
}

/**
 * The venues with something on here, each a link to its own page: cards for
 * the busiest, then the rest by name behind "All N venues" (in the page
 * either way, so every venue page can be reached from its area).
 */
function venuesHtml(venues, ctx) {
  if (!venues.length) return '';
  const cards = venues.slice(0, VENUE_CARDS).map((v) => {
    const page = ctx.pages.get(v.slug);
    const cover =
      page?.claimed && page.cover_path ? ctx.R.storageUrl(ctx.supabaseUrl, page.cover_path) : null;
    const colours = Object.values(CATEGORIES);
    return (
      `<a class="cd venue" href="/v/${esc(v.slug)}">` +
      `<span class="im" style="${block(colours[hash(v.slug) % colours.length].colour, v.slug)}"><span class="lt">${esc(initial(v.name))}</span>` +
      (cover
        ? `<img src="${esc(cover)}" alt="" width="120" height="120" loading="lazy" decoding="async" onerror="this.remove()" />`
        : '') +
      `</span><span class="t">${esc(v.name)}</span>` +
      `<span class="m">${esc([page?.kind, plural(v.count, 'event')].filter(Boolean).join(' · '))}</span></a>`
    );
  });
  const rest = venues
    .slice(VENUE_CARDS, VENUE_CARDS + VENUE_LINKS)
    .sort((a, b) => a.name.localeCompare(b.name, 'en-GB'))
    .map((v) => `<a href="/v/${esc(v.slug)}">${esc(v.name)}</a>`);
  return (
    '<section class="shelf" id="shelf-venues"><div class="hd"><h2>Venues</h2></div>' +
    `<p class="sub">Their own pages, with everything they have on</p><div class="row">${cards.join('')}</div>` +
    (rest.length
      ? `<details class="more-venues"><summary>All ${venues.length} venues</summary><p>${rest.join('')}</p></details>`
      : '') +
    '</section>'
  );
}
/** How many venues get a card, and how many more a plain link. */
const VENUE_CARDS = 12;
const VENUE_LINKS = 200;

/** "By area": the parts of the region with a page of their own. */
function areasHtml(title, region, areaStats, skip) {
  const cells = areaStats
    .filter((a) => a.area.slug !== skip)
    .map(
      (a) =>
        `<a href="/whats-on/${esc(region.slug)}/${esc(a.area.slug)}/">${esc(a.area.name)}<span>${
          a.weekend ? `${a.weekend} this weekend` : `${a.total} coming up`
        }</span></a>`,
    );
  if (!cells.length) return '';
  return `<section class="shelf" id="areas"><div class="hd"><h2>${esc(title)}</h2></div><div class="areas">${cells.join('')}</div></section>`;
}

/** For something already under way: "until 5pm" today, else "until 14 Dec". HTML. */
function untilWhen(it, ctx) {
  const { ev } = it;
  const lastDay = ctx.R.dayShort(ev.ends_at, ev.timezone);
  return lastDay === ctx.R.dayShort(new Date(ctx.now).toISOString(), ev.timezone)
    ? `<small>until</small> ${esc(ctx.R.timeShort(ev.ends_at, ev.timezone))}`
    : `<small>until</small> ${esc(lastDay.replace(/^\S+ /, ''))}`;
}

/** One row of a list: time, name, where, price. On a region's page, which part of it too. */
function rowHtml(it, ctx, scope) {
  const { ev } = it;
  const time =
    it.s <= ctx.now ? untilWhen(it, ctx) : esc(ctx.R.timeShort(ev.starts_at, ev.timezone));
  // On a region's page, which part of it: "Vortex Jazz Club · Dalston".
  const home = scope.area ? null : it.areas[0];
  const part = home ? (home.short ?? home.name) : null;
  const said =
    part &&
    String(ev.venue_name ?? '')
      .toLowerCase()
      .includes(part.toLowerCase());
  const place = [ev.venue_name, said ? null : part].filter(Boolean).join(' · ');
  return (
    `<a class="r" href="/e/${esc(ev.slug)}" data-s="${Math.floor(it.s / 1000)}" data-e="${Math.floor(it.e / 1000)}" data-cat="${catKey(ev)}"${isFree(ev) ? ' data-free="1"' : ''}>` +
    `<span class="tm">${time}</span><span class="w"><span class="t">${esc(ev.title)}</span>` +
    (place ? `<span class="m">${esc(place)}</span>` : '') +
    promotedTag(ev) +
    (ev.ticketing === 'dayli' ? '<span class="tag green">Tickets on Dayli</span>' : '') +
    `</span><span class="p">${esc(ctx.R.priceShort(ev))}</span></a>`
  );
}

/** Everything for the next 60 days, by day, with the chips filter.js works. */
function listHtml(items, win, ctx, scope) {
  const until = ctx.now + LIST_DAYS * DAY;
  const rows = items.filter((it) => it.s < until);
  if (!rows.length) return '';
  const days = new Map();
  for (const it of rows) {
    if (!days.has(it.day)) days.set(it.day, []);
    days.get(it.day).push(it);
  }
  const cats = Object.keys(CATEGORIES).filter((k) => rows.some((it) => it.ev.category === k));
  const chips =
    '<button type="button" class="chip" data-when="today">Today</button>' +
    '<button type="button" class="chip" data-when="weekend">This weekend</button>' +
    '<button type="button" class="chip" data-free>Free</button>' +
    cats
      .map(
        (k) =>
          `<button type="button" class="chip" data-type="${k}">${esc(CATEGORIES[k].label)}</button>`,
      )
      .join('');
  const sections = [...days].map(([day, list]) => {
    const body = list.map((it) => rowHtml(it, ctx, scope));
    return `<section class="day" data-day="${day}"><h3>${esc(dayHeading(day))}</h3>${body.join('')}</section>`;
  });
  return (
    `<section class="all" id="all" data-weekend-start="${Math.floor(win.start / 1000)}" data-weekend-end="${Math.floor(win.end / 1000)}">` +
    `<h2>Everything coming up</h2><p class="sub">${plural(rows.length, 'event')} in the next ${LIST_DAYS} days</p>` +
    `<div class="chips" id="chips" hidden>${chips}</div>` +
    '<p class="count" id="count" hidden></p>' +
    sections.join('') +
    '<p class="none" id="none" hidden>Nothing matches. Try taking a filter off.</p>' +
    '<p class="more-row"><button type="button" class="btn" id="more" hidden>Show more</button></p>' +
    '</section>'
  );
}

/** schema.org Event for a row of the list (the same data its own page carries). */
function itemLd(it, ctx) {
  const { ev } = it;
  return eventLd(ev, {
    supabaseUrl: ctx.supabaseUrl,
    about: `${ev.title}${ev.venue_name ? ` at ${ev.venue_name}` : ''}. ${ctx.R.whenLine(ev)}. ${ctx.R.priceShort(ev)}.`,
  });
}

/** A whole page: the head every What's On page shares, then the body given. */
function shell({ title, about, url, image, jsonLd, body, ctx, noindex = false }) {
  const v = ctx.assetVersion ? `?v=${ctx.assetVersion}` : '';
  const icons = ctx.iconVersion
    ? `<link rel="icon" type="image/png" sizes="32x32" href="/favicon-v${ctx.iconVersion}-32.png" />\n    <link rel="icon" type="image/png" sizes="192x192" href="/favicon-v${ctx.iconVersion}-192.png" />\n    <link rel="apple-touch-icon" href="/apple-touch-icon-v${ctx.iconVersion}.png" />`
    : '<link rel="icon" href="/img/icon.svg" type="image/svg+xml" />';
  return `<!doctype html>
<html lang="en-GB">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)} · Dayli</title>
    <meta name="description" content="${esc(about)}" />
    ${noindex ? '<meta name="robots" content="noindex, follow" />\n    ' : ''}<link rel="canonical" href="${esc(url)}" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(about)}" />
    <meta property="og:url" content="${esc(url)}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Dayli" />
    <meta property="og:locale" content="en_GB" />
    <meta property="og:image" content="${esc(image ?? `${SITE}/img/events.webp`)}" />
    <meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />
    ${icons}
    ${image && origin(image) ? `<link rel="preconnect" href="${esc(origin(image))}" />\n    ` : ''}<link rel="stylesheet" href="/whats-on/whats-on.css${v}" />
    ${appBannerHead()}
    ${ldScript(jsonLd)}
  </head>
  <body>
    <main>
      <div class="top"><a class="brand" href="/"><img src="/img/logo.svg" alt="" width="28" height="28" />Dayli</a><span class="sp"></span><a class="open" href="/app/">Open the app</a></div>
      ${body}
      ${appBanner('whatson')}
      <footer>
        <p><a href="/whats-on/">All regions</a> · <a href="/">Get the Dayli app</a> · <a href="https://daylihq.co.uk">Run events? List them free</a></p>
        <p>${esc(url.replace(/^https:\/\//, '').replace(/\/$/, ''))}</p>
      </footer>
    </main>
    <script src="/whats-on/filter.js${v}" defer></script>
  </body>
</html>
`;
}

/**
 * Too little here to be worth finding in Google: fewer events than an area
 * needs for a page at all, or everything at one venue (whose own page says
 * the same and more). The page is still written, for people and for the links
 * on it, but is marked noindex and left out of the sitemap.
 */
export function thin(items) {
  if (items.length < MIN_AREA_EVENTS) return true;
  const venues = new Set(items.map((it) => it.ev.page_slug || it.ev.venue_name || it.ev.slug));
  return venues.size < 2;
}

/** The schema.org data every guide page carries: the page, its breadcrumbs, its list. */
function guideLd({ url, title, about, crumbs, list }) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': url,
        url,
        name: title,
        description: about,
        inLanguage: 'en-GB',
        isPartOf: { '@type': 'WebSite', name: 'Dayli', url: `${SITE}/` },
        breadcrumb: { '@id': `${url}#breadcrumb` },
        mainEntity: { '@id': `${url}#list` },
      },
      breadcrumbLd(crumbs, `${url}#breadcrumb`),
      { '@type': 'ItemList', '@id': `${url}#list`, name: title, ...list },
    ],
  };
}

/**
 * What a guide page says of itself to Google and in link previews, from what
 * is really on it: how much, of which kinds, and one event by name.
 */
export function listingAbout(scope, ctx, win, weekend, pick) {
  const place = scope.area ?? scope.region;
  const range = weekendLabel(win, ctx.now);
  const kinds = ctx.R.kindsOf(scope.items).slice(0, 4);
  const lead = pick ?? scope.items[0];
  let first = weekend.length
    ? `${plural(weekend.length, 'event')} in ${inName(place)} this weekend (${range}) and ${scope.items.length} coming up`
    : `${plural(scope.items.length, 'event')} coming up in ${inName(place)} (this weekend is ${range})`;
  if (kinds.length) first += `: ${ctx.R.listWords(kinds)}`;
  const bits = [first];
  if (lead) {
    bits.push(
      `${pick ? 'This weekend' : 'Next'}: ${lead.ev.title}${lead.ev.venue_name ? ` at ${lead.ev.venue_name}` : ''}`,
    );
  }
  bits.push('Dates, prices and tickets, checked by Dayli.');
  return clip(bits.join('. '), 300);
}

/**
 * The guide for a region, or for one area of it.
 * scope: { region, area?, items, areaStats }
 */
export function listingPage(scope, ctx) {
  const { region, area, items } = scope;
  const place = area ?? region;
  const win = weekendWindow(ctx.now, region.timezone || TZ);
  const weekend = items.filter((it) => inWindow(it, win, ctx.now));
  const pick = pickOfWeekend(items, win, ctx.now);
  const shelves = shelvesFor(items, win, ctx.now);
  const regionUrl = `${SITE}/whats-on/${region.slug}/`;
  const url = area ? `${regionUrl}${area.slug}/` : regionUrl;
  const title = `What's on in ${inName(place)} this weekend`;
  const range = weekendLabel(win, ctx.now);
  const about = listingAbout(scope, ctx, win, weekend, pick);
  // The breadcrumb: the guide, the region, and for an area its own name.
  const kicker =
    '<a href="/whats-on/">The Dayli guide</a> · ' +
    (area
      ? `<a href="/whats-on/${esc(region.slug)}/">${esc(region.name)}</a> · <span aria-current="page">${esc(area.name)}</span>`
      : `<span aria-current="page">${esc(region.name)}</span>`);
  const body =
    `<header class="mast"><nav class="k" aria-label="Breadcrumb">${kicker}</nav>` +
    // The heading says what the page is, in the words people search with.
    `<h1>What’s on in ${esc(place.in ?? place.short ?? place.name)} this weekend</h1>` +
    `<p class="m">Your weekend, sorted · ${esc(range)} · ${plural(weekend.length, 'event')} checked by Dayli</p></header>` +
    occasionHtml(scope.nye, region) +
    (pick ? leadHtml(pick, ctx) : '') +
    (items.length ? '' : '<p class="empty">Nothing coming up here right now.</p>') +
    shelves.map((s) => shelfHtml(s, ctx)).join('') +
    venuesHtml(venuesFor(items), ctx) +
    areasHtml(area ? `More of ${inName(region)}` : 'By area', region, scope.areaStats, area?.slug) +
    listHtml(items, win, ctx, scope);
  const image =
    pick?.ev.cover_image_path && ctx.R.storageUrl(ctx.supabaseUrl, pick.ev.cover_image_path);
  const listed = items.slice(0, 60);
  return shell({
    title,
    about,
    url,
    image: image || null,
    ctx,
    body,
    noindex: thin(items),
    jsonLd: guideLd({
      url,
      title,
      about,
      crumbs: [
        { name: 'What’s on', url: `${SITE}/whats-on/` },
        { name: region.name, url: regionUrl },
        ...(area ? [{ name: area.name, url }] : []),
      ],
      list: {
        numberOfItems: listed.length,
        itemListElement: listed.map((it, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          item: itemLd(it, ctx),
        })),
      },
    }),
  });
}

/** /whats-on/: pick your region. regions: [{ region, total, weekend, areaStats }] */
export function indexPage(regions, ctx) {
  // ctx.nye: { year, count } for New Year's Eve across every region, if any.
  const win = weekendWindow(ctx.now);
  const url = `${SITE}/whats-on/`;
  const title = "What's on near you this weekend";
  const total = regions.reduce((n, r) => n + r.total, 0);
  const about = clip(
    `What's on this weekend (${weekendLabel(win, ctx.now)}) in ${regions.map((r) => inName(r.region)).join(', ') || 'your area'}: ` +
      `${total} events with dates, prices and tickets, checked by Dayli.`,
    300,
  );
  const cards = regions.map(
    (r) =>
      `<section class="region"><a class="go" href="/whats-on/${esc(r.region.slug)}/"><h2>${esc(r.region.name)}</h2>` +
      `<span>${r.weekend ? `${plural(r.weekend, 'event')} this weekend · ` : ''}${r.total} coming up</span></a>` +
      (r.areaStats.length
        ? `<p class="links">${r.areaStats
            .map(
              (a) =>
                `<a href="/whats-on/${esc(r.region.slug)}/${esc(a.area.slug)}/">${esc(a.area.short ?? a.area.name)}</a>`,
            )
            .join('')}</p>`
        : '') +
      '</section>',
  );
  const body =
    `<header class="mast"><p class="k">The Dayli guide</p><h1>What’s on near you</h1>` +
    `<p class="m">${esc(weekendLabel(win, ctx.now))} · pick your region</p></header>` +
    occasionHtml(ctx.nye, null) +
    (cards.length
      ? `<div class="regions">${cards.join('')}</div>`
      : '<p class="empty">Nothing listed just now. Check back soon.</p>');
  return shell({
    title,
    about,
    url,
    image: null,
    ctx,
    body,
    jsonLd: guideLd({
      url,
      title,
      about,
      crumbs: [
        { name: 'Dayli', url: `${SITE}/` },
        { name: 'What’s on', url },
      ],
      list: {
        numberOfItems: regions.length,
        itemListElement: regions.map((r, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: `What's on in ${inName(r.region)}`,
          url: `${SITE}/whats-on/${r.region.slug}/`,
        })),
      },
    }),
  });
}

/**
 * Every What's On page, as a Map from its file ("whats-on/london/index.html")
 * to its HTML. Regions show only with events; areas only with MIN_AREA_EVENTS.
 * opts: { now, supabaseUrl, pages (from pages_public), assetVersion, iconVersion }
 */
export function build(events, config, opts = {}) {
  const now = opts.now ?? Date.now();
  const ctx = {
    now,
    supabaseUrl: opts.supabaseUrl ?? '',
    R: opts.R ?? renderer(),
    pages: new Map((opts.pages ?? []).filter((p) => p && goodSlug(p.slug)).map((p) => [p.slug, p])),
    assetVersion: opts.assetVersion ?? '',
    iconVersion: opts.iconVersion ?? '',
  };
  const cfg = readAreas(config);
  const items = prepare(events, cfg, now);
  const win = weekendWindow(now);
  const nyeWin = nyeWindow(now);
  const nyeAll = onNewYearsEve(items, nyeWin);
  const out = new Map();
  const regions = [];
  const nyeRegions = [];
  for (const region of cfg.regions) {
    const mine = items.filter((it) => it.region === region);
    if (!mine.length) continue;
    // A region outside the UK has its own weekend (areas.json "timezone").
    const rwin = region.timezone ? weekendWindow(now, region.timezone) : win;
    const areaStats = region.areas
      .map((area) => {
        const list = mine.filter((it) => it.areas.includes(area));
        return {
          area,
          items: list,
          total: list.length,
          weekend: list.filter((it) => inWindow(it, rwin, now)).length,
        };
      })
      .filter((a) => a.total >= MIN_AREA_EVENTS);
    regions.push({
      region,
      total: mine.length,
      weekend: mine.filter((it) => inWindow(it, rwin, now)).length,
      areaStats,
    });
    // New Year's Eve here: a page of its own, and a link to it from the guide.
    const nyeHere = nyeAll.filter((it) => it.region === region);
    const nye = nyeHere.length ? { year: nyeWin.year, count: nyeHere.length } : null;
    if (nye) {
      nyeRegions.push({ region, items: nyeHere });
      out.set(
        `whats-on/${region.slug}/${NYE_SLUG}/index.html`,
        newYearsEvePage({ region, items: nyeHere, win: nyeWin }, ctx),
      );
    }
    out.set(
      `whats-on/${region.slug}/index.html`,
      listingPage({ region, items: mine, areaStats, nye }, ctx),
    );
    for (const a of areaStats) {
      out.set(
        `whats-on/${region.slug}/${a.area.slug}/index.html`,
        listingPage({ region, area: a.area, items: a.items, areaStats, nye }, ctx),
      );
    }
  }
  // The page for the whole country is always there (so its address keeps what
  // Google knows of it from one year to the next); with too little on, noindex.
  out.set(
    `whats-on/${NYE_SLUG}/index.html`,
    newYearsEvePage({ items: nyeAll, regions: nyeRegions, win: nyeWin }, ctx),
  );
  ctx.nye = nyeAll.length ? { year: nyeWin.year, count: nyeAll.length } : null;
  out.set('whats-on/index.html', indexPage(regions, ctx));
  return out;
}

/* --- New Year's Eve ------------------------------------------------------------ */

export const NYE_SLUG = 'new-years-eve';

/**
 * The New Year's Eve the guide is for: the one still to come, or the one
 * under way until 6am on 1 January. { year, start (31 Dec 00:00), end (1 Jan
 * 06:00, not included), key ("2026-12-31") }, London time.
 */
export function nyeWindow(now = Date.now()) {
  const year = londonParts(now - 6 * 3_600_000).y;
  return {
    year,
    start: londonTime(year, 12, 31),
    end: londonTime(year + 1, 1, 1, 6),
    key: `${year}-12-31`,
  };
}

/**
 * The events for New Year's Eve: ones that start from 5pm on 31 December to
 * the small hours after it, and ones earlier that day that say they are for
 * it (an afternoon party, a "Noon Year's Eve" for children). A matinee that
 * happens to fall on the 31st is not, and nor is something that started
 * earlier and runs on (an exhibition, a month of markets).
 */
export function onNewYearsEve(items, win) {
  const evening = londonTime(win.year, 12, 31, 17);
  return items.filter(
    (it) =>
      it.s < win.end &&
      (it.s >= evening ||
        (it.s >= win.start && NYE_WORDS.test(`${it.ev.title} ${it.ev.description ?? ''}`))),
  );
}
const NYE_WORDS = /new year|\bnye\b|hogmanay|noon year|countdown to (?:2|midnight)/i;

/** The parts of the night, for the list on a region's page. */
const NYE_PARTS = [
  { title: 'In the day', until: 17 },
  { title: 'Early evening', until: 20 },
  { title: 'The night', until: 24 },
];
function nightPart(it, win) {
  if (it.s >= londonTime(win.year + 1, 1, 1)) return 'After midnight';
  const h = londonParts(it.s).h;
  return NYE_PARTS.find((p) => h < p.until).title;
}

/** A link from a guide page to its New Year's Eve page. nye: { year, count } */
function occasionHtml(nye, region) {
  if (!nye) return '';
  const href = region ? `/whats-on/${region.slug}/${NYE_SLUG}/` : `/whats-on/${NYE_SLUG}/`;
  return (
    `<p class="occasion"><a href="${esc(href)}"><strong>New Year’s Eve ${nye.year}</strong>` +
    `<span>${plural(nye.count, 'event')}${region ? ` in ${esc(inName(region))}` : ''}, checked by Dayli</span></a></p>`
  );
}

/**
 * New Year's Eve: for one region (scope.region, its events by part of the
 * night), or for every region (scope.regions, each with its first few and a
 * link to its own page). scope: { region?, regions?, items, win }
 */
export function newYearsEvePage(scope, ctx) {
  const { region, items, win } = scope;
  const year = win.year;
  const url = region
    ? `${SITE}/whats-on/${region.slug}/${NYE_SLUG}/`
    : `${SITE}/whats-on/${NYE_SLUG}/`;
  const where = region ? inName(region) : null;
  // The titles the Marketing team wrote for search (under 60 characters with " · Dayli").
  const title = region
    ? `New Year's Eve ${year} in ${where}`
    : `New Year's Eve ${year}: what's on near you`;
  const day = dayHeading(win.key).replace(/^(\w+) /, (_, wd) => `${FULL_DAYS[wd] ?? wd} `);
  const nyeWindowOnly = { start: win.start, end: win.end, key: win.key };
  const pick = pickOfWeekend(items, nyeWindowOnly, ctx.now);
  const kinds = ctx.R.kindsOf(items).slice(0, 4);
  const lead = pick ?? items[0];
  const about = clip(
    [
      items.length
        ? `${plural(items.length, 'event')} for New Year's Eve${where ? ` in ${where}` : ''} on ${day} ${year}` +
          (kinds.length ? `: ${ctx.R.listWords(kinds)}` : '')
        : `New Year's Eve ${year}${where ? ` in ${where}` : ''}: events will be listed here as they are announced`,
      lead
        ? `Including ${lead.ev.title}${lead.ev.venue_name ? ` at ${lead.ev.venue_name}` : ''}`
        : null,
      'Times, prices and tickets, checked by Dayli.',
    ]
      .filter(Boolean)
      .join('. '),
    // What Google shows of a description before it cuts it off.
    155,
  );
  const kicker =
    '<a href="/whats-on/">The Dayli guide</a> · ' +
    (region
      ? `<a href="/whats-on/${esc(region.slug)}/">${esc(region.name)}</a> · <span aria-current="page">New Year’s Eve</span>`
      : '<span aria-current="page">New Year’s Eve</span>');
  const heading = region
    ? `New Year’s Eve in ${esc(region.in ?? region.short ?? region.name)}`
    : 'New Year’s Eve';
  let list = '';
  if (region) {
    const parts = new Map();
    for (const it of items) {
      const p = nightPart(it, win);
      if (!parts.has(p)) parts.set(p, []);
      parts.get(p).push(it);
    }
    list = [...parts]
      .map(
        ([p, rows]) =>
          `<section class="day"><h3>${esc(p)}</h3>${rows.map((it) => rowHtml(it, ctx, { region })).join('')}</section>`,
      )
      .join('');
  } else {
    list = (scope.regions ?? [])
      .map(
        ({ region: r, items: rows }) =>
          `<section class="day"><h3>${esc(r.name)}</h3>` +
          rows
            .slice(0, NYE_PER_REGION)
            .map((it) => rowHtml(it, ctx, { region: r }))
            .join('') +
          `<p class="more-row"><a class="btn" href="/whats-on/${esc(r.slug)}/${NYE_SLUG}/">${
            rows.length > NYE_PER_REGION
              ? `All ${rows.length} in ${esc(inName(r))}`
              : `New Year’s Eve in ${esc(inName(r))}`
          }</a></p></section>`,
      )
      .join('');
  }
  const back = region
    ? `<p class="more-row"><a href="/whats-on/${esc(region.slug)}/">Everything else on in ${esc(inName(region))}</a> · <a href="/whats-on/${NYE_SLUG}/">New Year’s Eve elsewhere</a></p>`
    : '<p class="more-row"><a href="/whats-on/">Everything else on near you</a></p>';
  const body =
    `<header class="mast"><nav class="k" aria-label="Breadcrumb">${kicker}</nav>` +
    `<h1>${heading} ${year}</h1>` +
    `<p class="m">${esc(day)} ${year} · ${plural(items.length, 'event')} checked by Dayli</p></header>` +
    (pick ? leadHtml(pick, ctx, 'Pick for New Year’s Eve') : '') +
    (items.length
      ? `<section class="all nye"><h2>${region ? 'Through the night' : 'By region'}</h2>${list}</section>`
      : '<p class="empty">Nothing listed for New Year’s Eve yet. Check back soon.</p>') +
    back;
  const image =
    pick?.ev.cover_image_path && ctx.R.storageUrl(ctx.supabaseUrl, pick.ev.cover_image_path);
  const listed = items.slice(0, 60);
  return shell({
    title,
    about,
    url,
    image: image || null,
    ctx,
    body,
    noindex: thin(items),
    jsonLd: guideLd({
      url,
      title,
      about,
      crumbs: [
        { name: 'What’s on', url: `${SITE}/whats-on/` },
        ...(region ? [{ name: region.name, url: `${SITE}/whats-on/${region.slug}/` }] : []),
        { name: 'New Year’s Eve', url },
      ],
      list: {
        numberOfItems: listed.length,
        itemListElement: listed.map((it, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          item: itemLd(it, ctx),
        })),
      },
    }),
  });
}
/** How many events each region shows on the page for the whole country. */
const NYE_PER_REGION = 6;
const FULL_DAYS = {
  Sun: 'Sunday',
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
};

/* --- the sitemap --------------------------------------------------------------- */

/** "2026-12-05T09:41:59+00:00" (or a plain day) for <lastmod>; '' when we don't know. */
function lastmod(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const at = Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString().replace(/\.\d+Z$/, '+00:00') : '';
}

/**
 * sitemap.xml for the whole site: the home page, the What's On pages, venue
 * pages worth listing, and upcoming published events (not cancelled or over).
 * <lastmod> only where we know it: the guide changes every day (today's day);
 * a venue page when its record last changed; an event when the data says.
 * { events, whatsOn: ['whats-on/', 'whats-on/london/'],
 *   pages: [{ slug, lastmod }] (or pageSlugs: ['vortex-jazz-club']) }
 */
export function sitemap(
  { events = [], pageSlugs = [], pages = [], whatsOn = [] },
  now = Date.now(),
) {
  const urls = new Map([[`${SITE}/`, '']]);
  const add = (url, mod) => {
    if (!urls.has(url)) urls.set(url, lastmod(mod));
  };
  for (const p of whatsOn) add(`${SITE}/${p}`, londonDay(now));
  for (const p of pages) if (goodSlug(p?.slug)) add(`${SITE}/v/${p.slug}`, p.lastmod);
  for (const slug of pageSlugs) if (goodSlug(slug)) add(`${SITE}/v/${slug}`, null);
  for (const ev of events) {
    if (ev.status === 'published' && Date.parse(ev.ends_at) > now && goodSlug(ev.slug)) {
      add(`${SITE}/e/${ev.slug}`, ev.updated_at);
    }
  }
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    [...urls]
      .map(
        ([u, mod]) =>
          `  <url><loc>${esc(u)}</loc>${mod ? `<lastmod>${esc(mod)}</lastmod>` : ''}</url>`,
      )
      .join('\n') +
    '\n</urlset>\n'
  );
}

/** Venue pages that upcoming published events point at. */
export function pageSlugsWithEvents(events, now = Date.now()) {
  const slugs = new Set();
  for (const ev of events) {
    if (ev.status === 'published' && Date.parse(ev.ends_at) > now && goodSlug(ev.page_slug)) {
      slugs.add(ev.page_slug);
    }
  }
  return [...slugs].sort();
}

/* --- writing ------------------------------------------------------------------- */

const shortHash = (...files) => {
  const h = crypto.createHash('sha1');
  for (const f of files) if (fs.existsSync(f)) h.update(fs.readFileSync(f));
  return h.digest('hex').slice(0, 8);
};

async function main() {
  const args = process.argv.slice(2);
  const dir = args[0];
  if (!dir) {
    console.error(
      'Usage: node scripts/site/whats-on.mjs <site-dir> [--data events.json] [--pages pages.json]',
    );
    process.exit(2);
  }
  const dataAt = args.indexOf('--data');
  const pagesAt = args.indexOf('--pages');
  const { url, key } = readConfig(dir);
  if (!url || !key) {
    console.log("what's on: config.js has no Supabase project; skipped.");
    return;
  }
  const woDir = path.join(dir, 'whats-on');
  let events;
  let config;
  try {
    config = JSON.parse(fs.readFileSync(path.join(woDir, 'areas.json'), 'utf8'));
    events =
      dataAt > -1
        ? JSON.parse(fs.readFileSync(args[dataAt + 1], 'utf8'))
        : await fetchEvents(url, key);
    if (!Array.isArray(events)) throw new Error('not a list');
  } catch (e) {
    console.log(`what's on: couldn't get the events (${e.message}); nothing changed.`);
    return;
  }
  // Venue pictures and kinds are a nicety: carry on without them.
  let pages = [];
  try {
    pages =
      pagesAt > -1
        ? JSON.parse(fs.readFileSync(args[pagesAt + 1], 'utf8'))
        : dataAt > -1
          ? []
          : await fetchPages(url, key);
  } catch {
    pages = [];
  }
  const now = Date.now();
  const iconVersion = fs
    .readdirSync(dir)
    .map((f) => Number(f.match(/^favicon-v(\d+)-32\.png$/)?.[1]))
    .filter(Boolean)
    .sort((a, b) => b - a)[0];
  let out;
  try {
    out = build(events, config, {
      now,
      supabaseUrl: url,
      pages: Array.isArray(pages) ? pages : [],
      assetVersion: shortHash(path.join(woDir, 'whats-on.css'), path.join(woDir, 'filter.js')),
      iconVersion: iconVersion ? String(iconVersion) : '',
    });
  } catch (e) {
    console.log(`what's on: couldn't draw the pages (${e.message}); nothing changed.`);
    return;
  }
  let written = 0;
  for (const [file, html] of out) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full) || fs.readFileSync(full, 'utf8') !== html) {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, html);
      written++;
    }
  }
  // Region and area pages that no longer have enough on: /whats-on/<a>/ and /whats-on/<a>/<b>/.
  let removed = 0;
  const gone = (rel) => {
    const index = path.join(dir, rel, 'index.html');
    if (!fs.existsSync(index) || out.has(`${rel}/index.html`)) return;
    fs.rmSync(index);
    removed++;
    if (fs.readdirSync(path.join(dir, rel)).length === 0) fs.rmdirSync(path.join(dir, rel));
  };
  const subdirs = (rel) =>
    fs.existsSync(path.join(dir, rel))
      ? fs
          .readdirSync(path.join(dir, rel), { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => `${rel}/${d.name}`)
      : [];
  for (const region of subdirs('whats-on')) {
    for (const area of subdirs(region)) gone(area);
    gone(region);
  }
  // The sitemap: only venue pages that are really there, and only pages that
  // ask to be listed (a thin guide page or an empty venue page says noindex).
  const vDir = path.join(dir, 'v');
  const there = (slug) => fs.existsSync(path.join(vDir, `${slug}.html`));
  const known = pagesForSitemap(pages, now).filter((p) => there(p.slug));
  // Without the pages themselves (they couldn't be fetched): the ones events point at.
  const pageSlugs = known.length ? [] : pageSlugsWithEvents(events, now).filter(there);
  const whatsOn = [...out]
    .filter(([, html]) => !/<meta name="robots" content="noindex/.test(html))
    .map(([f]) => f.replace(/index\.html$/, ''))
    .sort();
  fs.writeFileSync(
    path.join(dir, 'sitemap.xml'),
    sitemap({ events, pages: known, pageSlugs, whatsOn }, now),
  );
  console.log(
    `what's on: ${out.size} pages (${written} written, ${removed} removed, ${out.size - whatsOn.length} too thin for Google); sitemap with ${known.length + pageSlugs.length} venue pages.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
