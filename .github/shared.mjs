// What the three site generators share (event-pages.mjs, pages.mjs,
// whats-on.mjs): the site's address, escaping, where an event is on the
// What's On map, the schema.org data Google reads (events, breadcrumbs), and
// the "Get Dayli" banner each kind of page carries.
// No imports, so any of the three can use it. Copied to the site's own
// repository beside them by scripts/site/publish.sh.

export const SITE = 'https://daylicalendar.co.uk';

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** An address we are happy to write a file for (and to put in a link). */
export const goodSlug = (s) =>
  typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,150}$/.test(s) && s !== 'index';

/** Cut to n characters at a word, with "…". */
export const clip = (s, n) => {
  const t = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t;
};

/** Only http(s) addresses; "example.com" gets https://. Null for anything else. */
export function webUrl(url) {
  const u = String(url ?? '').trim();
  if (!u || /\s/.test(u)) return null;
  if (/^https?:\/\//i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return null;
  return `https://${u}`;
}

/** A picture in the public "hero" storage bucket. */
export function storageUrl(supabaseUrl, filePath) {
  if (!filePath || !supabaseUrl) return null;
  return `${supabaseUrl}/storage/v1/object/public/hero/${String(filePath)
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
}

/** The site (scheme and host) a link is on, for <link rel="preconnect">. */
export function origin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/* --- time ---------------------------------------------------------------------- */

const wallFormats = new Map();
function wallFormat(tz) {
  if (!wallFormats.has(tz)) {
    wallFormats.set(
      tz,
      new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }),
    );
  }
  return wallFormats.get(tz);
}

/**
 * The moment as the clock on the wall there shows it, with its offset:
 * "2026-07-04T19:45:00+01:00". What schema.org startDate / endDate want, so
 * Google shows the time the organiser means whatever the season.
 */
export function isoLocal(value, tz) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  let f;
  try {
    f = wallFormat(tz || 'Europe/London');
  } catch {
    f = wallFormat('Europe/London');
  }
  const o = {};
  for (const p of f.formatToParts(d)) o[p.type] = p.value;
  const hour = String(Number(o.hour) % 24).padStart(2, '0');
  const wall = Date.UTC(
    Number(o.year),
    Number(o.month) - 1,
    Number(o.day),
    Number(hour),
    Number(o.minute),
    Number(o.second),
  );
  const off = Math.round((wall - Math.floor(d.getTime() / 1000) * 1000) / 60_000);
  const abs = Math.abs(off);
  const zone = `${off < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
  return `${o.year}-${o.month}-${o.day}T${hour}:${o.minute}:${o.second}${zone}`;
}

/* --- where things are on the What's On map --------------------------------------- */

/** An area of the guide gets a page of its own once it has this many events coming up. */
export const MIN_AREA_EVENTS = 4;

export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

const hasPlace = (ev) =>
  !!ev &&
  typeof ev.lat === 'number' &&
  typeof ev.lon === 'number' &&
  Number.isFinite(ev.lat) &&
  Number.isFinite(ev.lon);

/** The circles this point is inside, nearest first (nearest for the circle's size). */
function circlesAround(ev, circles) {
  if (!hasPlace(ev)) return [];
  return (circles || [])
    .map((c) => ({ c, ratio: distanceKm(ev.lat, ev.lon, c.lat, c.lon) / c.radius_km }))
    .filter((x) => x.ratio <= 1)
    .sort((a, b) => a.ratio - b.ratio)
    .map((x) => x.c);
}

/** The region an event is in; where two overlap, the one whose middle it is nearer. */
export function regionFor(ev, config) {
  return circlesAround(ev, config.regions)[0] ?? null;
}

/** Every area of the region the event is inside, the closest fit first. */
export function areasFor(ev, region) {
  return circlesAround(ev, region?.areas);
}

/** areas.json as we need it: safe addresses only, and the numbers present. */
export function readAreas(config) {
  const ok = (c) =>
    c &&
    goodSlug(c.slug) &&
    typeof c.name === 'string' &&
    Number.isFinite(c.lat) &&
    Number.isFinite(c.lon) &&
    c.radius_km > 0;
  return {
    regions: (config?.regions ?? []).filter(ok).map((r) => ({
      ...r,
      areas: (r.areas ?? []).filter(ok),
    })),
  };
}

/**
 * An event the What's On guide lists: one of Dayli's guide listings (events
 * not otherwise on Dayli), published, still to finish, with a safe address.
 * An organiser's own events, and a venue's once it takes its page over, are
 * on their own page instead.
 */
export function onGuide(ev, now = Date.now()) {
  if (!ev || ev.status !== 'published' || !goodSlug(ev.slug) || !ev.title) return false;
  if (ev.organiser_guide !== true) return false;
  const s = Date.parse(ev.starts_at);
  const e = Date.parse(ev.ends_at);
  return Number.isFinite(s) && Number.isFinite(e) && e > now;
}

/**
 * Which What's On pages there are, by the same rules whats-on.mjs writes them
 * with (a region with anything on; an area with MIN_AREA_EVENTS), so event
 * and venue pages can link to the guide for where they are and never to a
 * page that isn't there.
 * at({ lat, lon }) gives { region: { slug, name, in }, area: { slug, name, short } | null },
 * or null where the guide has no page.
 */
export function guidePlaces(events, config, now = Date.now()) {
  const cfg = readAreas(config);
  const counts = new Map();
  for (const ev of events ?? []) {
    if (!onGuide(ev, now)) continue;
    const region = regionFor(ev, cfg);
    if (!region) continue;
    counts.set(region, (counts.get(region) ?? 0) + 1);
    for (const area of areasFor(ev, region)) counts.set(area, (counts.get(area) ?? 0) + 1);
  }
  const plain = (c) => ({
    slug: c.slug,
    name: c.name,
    ...(c.in ? { in: c.in } : {}),
    ...(c.short ? { short: c.short } : {}),
  });
  return {
    at(point) {
      const region = regionFor(point, cfg);
      if (!region || !counts.get(region)) return null;
      const area = areasFor(point, region).find((a) => counts.get(a) >= MIN_AREA_EVENTS);
      return { region: plain(region), area: area ? plain(area) : null };
    },
  };
}

/** A place from guidePlaces().at(), checked again (it also comes back out of a page's HTML). */
export function goodPlace(place) {
  if (!place?.region || !goodSlug(place.region.slug) || !place.region.name) return null;
  const area = place.area && goodSlug(place.area.slug) && place.area.name ? place.area : null;
  return { region: place.region, area };
}

/** The guide pages above a place, outermost first: [{ name, url, path }]. */
export function placeCrumbs(place) {
  const out = [{ name: 'What’s on', path: '/whats-on/' }];
  const p = goodPlace(place);
  if (p) {
    out.push({ name: p.region.name, path: `/whats-on/${p.region.slug}/` });
    if (p.area) {
      out.push({
        name: p.area.short ?? p.area.name,
        path: `/whats-on/${p.region.slug}/${p.area.slug}/`,
      });
    }
  }
  return out.map((c) => ({ ...c, url: SITE + c.path }));
}

/* --- schema.org ------------------------------------------------------------------- */

/** A <script> of schema.org data that nothing in it can break out of. */
export const ldScript = (data) =>
  `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

/** schema.org BreadcrumbList from [{ name, url }], outermost first. */
export function breadcrumbLd(crumbs, id) {
  return {
    '@type': 'BreadcrumbList',
    ...(id ? { '@id': id } : {}),
    itemListElement: crumbs.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      item: c.url,
    })),
  };
}

const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})$/i;

/**
 * schema.org PostalAddress from an address written on one line. A full UK
 * postcode at the end is given as postalCode, and the town before it as
 * addressLocality; nothing is guessed beyond that.
 */
export function postalAddress(address, tz) {
  const text = String(address ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  const m = text.match(POSTCODE);
  const british = !!m || !tz || tz === 'Europe/London';
  let street = text;
  let town = null;
  if (m) {
    const parts = text
      .slice(0, m.index)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length >= 2 && !/\d/.test(parts[parts.length - 1])) town = parts.pop();
    if (parts.length) street = parts.join(', ');
  }
  return {
    '@type': 'PostalAddress',
    streetAddress: street,
    ...(town ? { addressLocality: town } : {}),
    ...(m ? { postalCode: `${m[1]} ${m[2]}`.toUpperCase() } : {}),
    ...(british ? { addressCountry: 'GB' } : {}),
  };
}

const eventIsFree = (ev) => !!ev.is_free || ev.price_from_pence == null;

/**
 * Who runs an event, for schema.org. A listing by one of Dayli's own guides
 * is run by the venue it is at (the guide only lists it), so that is who we
 * name; otherwise the organiser, with their website or their page here.
 */
export function organizerLd(ev) {
  const page = goodSlug(ev.page_slug) ? `${SITE}/v/${ev.page_slug}` : null;
  if (ev.organiser_guide) {
    const name = ev.page_name || ev.venue_name;
    return name ? { '@type': 'Organization', name, ...(page ? { url: page } : {}) } : null;
  }
  if (!ev.organiser_name) return null;
  const url = webUrl(ev.organiser_website) || page;
  return { '@type': 'Organization', name: ev.organiser_name, ...(url ? { url } : {}) };
}

/**
 * schema.org Event, as Google's event listings want it: name, start and end
 * with their offset, where (name, address, map point), what it costs, who
 * runs it, a picture and whether it is still on. Only what the data says.
 * opts: { supabaseUrl, organizer (in place of the event's own), place
 * ({ name, address, lat, lon } for what the event itself leaves out), about
 * (a sentence to describe it by when it has no description) }
 */
export function eventLd(ev, opts = {}) {
  const url = `${SITE}/e/${ev.slug}`;
  const free = eventIsFree(ev);
  const cancelled = ev.status === 'cancelled';
  const image = storageUrl(opts.supabaseUrl, ev.cover_image_path);
  const spot = opts.place ?? {};
  const address = postalAddress(ev.address || spot.address, ev.timezone);
  const lat = ev.lat ?? spot.lat;
  const lon = ev.lon ?? spot.lon;
  const organizer = opts.organizer === undefined ? organizerLd(ev) : opts.organizer;
  const description = ev.description ? clip(ev.description, 500) : opts.about || '';
  return {
    '@type': 'Event',
    name: ev.title,
    url,
    startDate: isoLocal(ev.starts_at, ev.timezone),
    endDate: isoLocal(ev.ends_at, ev.timezone),
    eventStatus: cancelled
      ? 'https://schema.org/EventCancelled'
      : 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    ...(description ? { description } : {}),
    ...(image ? { image: [image] } : {}),
    location: {
      '@type': 'Place',
      name: ev.venue_name || spot.name || ev.address || 'See the event page',
      ...(address ? { address } : {}),
      ...(typeof lat === 'number' && typeof lon === 'number'
        ? { geo: { '@type': 'GeoCoordinates', latitude: lat, longitude: lon } }
        : {}),
    },
    ...(organizer ? { organizer } : {}),
    isAccessibleForFree: free,
    offers: {
      '@type': 'Offer',
      price: free ? 0 : ev.price_from_pence / 100,
      priceCurrency: ev.currency || 'GBP',
      ...(cancelled ? {} : { availability: 'https://schema.org/InStock' }),
      url,
    },
  };
}

/* --- the "Get Dayli" banner ---------------------------------------------------------- */

/** Dayli on the App Store. */
export const APP_STORE_ID = '6767814466';

/**
 * The App Store link with a campaign, so App Store Connect counts the visits
 * each kind of page sends (Analytics → Sources). ct is short and lowercase:
 * it shows there as it is.
 */
export const appStoreUrl = (ct) =>
  `https://apps.apple.com/app/apple-store/id${APP_STORE_ID}?pt=128885217&ct=${encodeURIComponent(ct)}&mt=8`;

/** What the banner says, and which campaign it counts under, on each kind of page. */
export const APP_BANNER = {
  whatson: {
    ct: 'web-whatson',
    text: 'See what’s on near you every week. Get Dayli, free on iPhone.',
  },
  venue: {
    ct: 'web-venue',
    text: 'Follow the places you love on Dayli. Free on iPhone.',
  },
  event: { ct: 'web-event', text: 'Plan it with friends on Dayli. Free on iPhone.' },
};

const BANNER_CLOSED_KEY = 'dayli-app-banner-closed';
const BANNER_CLOSED_DAYS = 14;

/**
 * For the page's <head>: the banner's look, and a few lines that run before
 * it is drawn. They hide it on Android (the iPhone app is the one we point
 * to; anything we can't tell shows it) and for 14 days after somebody closes
 * it on a phone. No tracking: the only thing kept is when it was closed, in
 * this browser.
 */
export function appBannerHead() {
  const css = `.gd{display:flex;align-items:center;gap:12px;max-width:640px;margin:28px auto;padding:12px 14px;border-radius:14px;background:#2f6b4f;color:#fff;font:15px/1.35 -apple-system,'Segoe UI',Roboto,sans-serif;text-align:left}
.gd-ic{flex:none;width:36px;height:36px;border-radius:9px}
.gd-t{flex:1;min-width:0;margin:0}
.gd-go{flex:none;padding:9px 16px;border-radius:999px;background:#fff;color:#2f6b4f;font-weight:700;font-size:14px;text-decoration:none;white-space:nowrap}
.gd-go:hover,.gd-go:focus-visible{background:#e4efe8}
.gd-x{display:none;flex:none;align-items:center;justify-content:center;width:30px;height:30px;margin:0 -4px 0 -6px;padding:0;border:0;border-radius:50%;background:none;color:#fff;font:400 22px/1 -apple-system,'Segoe UI',Roboto,sans-serif;cursor:pointer;opacity:.8}
.gd-android .gd,.gd-closed .gd{display:none}
@media (max-width:640px){.gd-sticky{position:sticky;bottom:0;z-index:15;margin:28px calc(50% - 50vw) 0;padding:10px 12px calc(10px + env(safe-area-inset-bottom));border-radius:0;box-shadow:0 -4px 16px rgba(20,18,15,.18);font-size:14px}.gd-sticky .gd-ic{width:32px;height:32px;border-radius:8px}.gd-sticky .gd-x{display:flex}}
@media (max-width:420px){.gd-sticky .gd-ic{display:none}}`;
  const js =
    `(function(){var d=document.documentElement,k='${BANNER_CLOSED_KEY}';` +
    `if(/android/i.test(navigator.userAgent||''))d.classList.add('gd-android');` +
    `try{var t=Number(localStorage.getItem(k));if(t&&Date.now()-t<${BANNER_CLOSED_DAYS}*864e5)d.classList.add('gd-closed')}catch(e){}` +
    `document.addEventListener('click',function(e){if(!e.target.closest||!e.target.closest('.gd-x'))return;d.classList.add('gd-closed');` +
    `try{localStorage.setItem(k,String(Date.now()))}catch(e){}})})();`;
  return `<style>${css}</style>\n    <script>${js}</script>`;
}

/**
 * The banner itself, for the page's body (appBannerHead() goes in its head).
 * kind: 'whatson' | 'venue' | 'event'. On a phone it is a bar kept at the
 * bottom of the screen that can be closed, except where the page has a bar
 * of its own there (an event's "Get tickets"): with { inline: true } it stays
 * in its place on the page. On a wider screen it is always in its place.
 */
export function appBanner(kind, { inline = false } = {}) {
  const b = APP_BANNER[kind];
  if (!b) throw new Error(`no app banner for ${kind}`);
  return (
    `<aside class="gd${inline ? '' : ' gd-sticky'}" aria-label="Get the Dayli app">` +
    '<img class="gd-ic" src="/img/icon.svg" alt="" width="36" height="36" />' +
    `<p class="gd-t">${esc(b.text)}</p>` +
    `<a class="gd-go" href="${esc(appStoreUrl(b.ct))}" target="_blank" rel="noopener">Get the app</a>` +
    (inline ? '' : '<button class="gd-x" type="button" aria-label="Close">×</button>') +
    '</aside>'
  );
}
