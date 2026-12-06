// What the three site generators share (event-pages.mjs, pages.mjs,
// whats-on.mjs): the site's address, escaping, where an event is on the
// What's On map, and the schema.org data Google reads (events, breadcrumbs).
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
