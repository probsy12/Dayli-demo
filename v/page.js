/* A venue's or organiser's public page: daylicalendar.co.uk/v/<slug>.
 *
 * One template, two uses:
 *   - scripts/site/pages.mjs loads this file in Node and calls render() to
 *     write /v/<slug>.html with everything already in the HTML;
 *   - in the browser it wires up the buttons on such a page, or, on
 *     /v/?s=<slug> (a page with no file yet), fetches page_public(slug) and
 *     draws the same thing.
 * Plain JavaScript, no build. Keep it working in both places. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.DayliPage = api;
    api.boot();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var HQ_CLAIM = 'https://daylihq.co.uk/app/#/claim/';
  var SUPPORT_EMAIL = 'admin@daylihq.co.uk';
  var FIRST = 8; // dates shown before "All N events"

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* --- dates, times and prices ------------------------------------------- */

  function parts(date, tz) {
    var opts = {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hourCycle: 'h23',
    };
    var f;
    try {
      f = new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: tz || 'Europe/London' }, opts));
    } catch (e) {
      f = new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: 'Europe/London' }, opts));
    }
    var out = {};
    f.formatToParts(date).forEach(function (p) {
      out[p.type] = p.value;
    });
    return {
      weekday: out.weekday,
      day: Number(out.day),
      month: out.month.replace(/^Sept$/, 'Sep'),
      year: Number(out.year),
      hour: Number(out.hour) % 24,
      minute: Number(out.minute),
    };
  }
  /** "7:45pm", "7pm", "12pm" (noon), "12am" (midnight). */
  function timeShort(iso, tz) {
    var p = parts(new Date(iso), tz);
    var h = p.hour % 12 || 12;
    return h + (p.minute ? ':' + String(p.minute).padStart(2, '0') : '') + (p.hour < 12 ? 'am' : 'pm');
  }
  /** "Sun 6 Dec" */
  function dayShort(iso, tz) {
    var p = parts(new Date(iso), tz);
    return p.weekday + ' ' + p.day + ' ' + p.month;
  }
  /** A number that goes up by one each calendar day in the event's own timezone. */
  function dayNumber(date, tz) {
    var p = parts(date, tz);
    var m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return Math.round(Date.UTC(p.year, m.indexOf(p.month), p.day) / 86400000);
  }
  /** "Sun 6 Dec · 7:45pm to 10:30pm", or across days "Sat 5 Dec, 9pm to Sun 6 Dec, 2am". */
  function whenLine(ev) {
    var d1 = dayShort(ev.starts_at, ev.timezone);
    var d2 = dayShort(ev.ends_at, ev.timezone);
    var t1 = timeShort(ev.starts_at, ev.timezone);
    var t2 = timeShort(ev.ends_at, ev.timezone);
    if (d1 === d2) return d1 + ' · ' + (t1 === t2 ? t1 : t1 + ' to ' + t2);
    return d1 + ', ' + t1 + ' to ' + d2 + ', ' + t2;
  }
  /** "on now", "today", "tomorrow", "in 3 days", or '' when it is further off. */
  function relDay(ev, now) {
    var start = new Date(ev.starts_at).getTime();
    if (start <= now && new Date(ev.ends_at).getTime() > now) return 'on now';
    var n = dayNumber(new Date(start), ev.timezone) - dayNumber(new Date(now), ev.timezone);
    if (n === 0) return 'today';
    if (n === 1) return 'tomorrow';
    if (n > 1 && n < 7) return 'in ' + n + ' days';
    return '';
  }
  function money(ev) {
    var symbol = ev.currency === 'EUR' ? '€' : ev.currency === 'USD' ? '$' : '£';
    var pounds = ev.price_from_pence / 100;
    return symbol + (Number.isInteger(pounds) ? String(pounds) : pounds.toFixed(2));
  }
  /** "Free", "£6" (paid at the door) or "from £17.50" (tickets from). */
  function priceShort(ev) {
    if (ev.is_free || ev.price_from_pence == null) return 'Free';
    return ev.ticketing === 'none' ? money(ev) : 'from ' + money(ev);
  }

  /* --- links and pictures ------------------------------------------------- */

  function goodSlug(s) {
    return typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,150}$/.test(s) && s !== 'index';
  }
  function storageUrl(base, path) {
    if (!path || !base) return null;
    return (
      base +
      '/storage/v1/object/public/hero/' +
      String(path).split('/').map(encodeURIComponent).join('/')
    );
  }
  /** The small copy every event cover has beside it. */
  function thumbPath(path) {
    return path ? String(path).replace(/\.[^./]+$/, '') + '.thumb.jpg' : null;
  }
  /** Only http(s) addresses become links; "example.com" gets https://. */
  function webHref(url) {
    var u = String(url || '').trim();
    if (!u) return null;
    if (/^https?:\/\//i.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return null;
    return 'https://' + u;
  }
  function webLabel(url) {
    return String(url || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .replace(/\/$/, '');
  }
  function instagramHandle(v) {
    var h = String(v || '')
      .trim()
      .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
      .replace(/^@/, '')
      .replace(/[/?#].*$/, '');
    return /^[A-Za-z0-9._]{1,30}$/.test(h) ? h : null;
  }
  function directionsHref(page) {
    var q =
      page.lat != null && page.lon != null
        ? page.lat + ',' + page.lon
        : page.address
          ? page.address
          : null;
    return q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : null;
  }
  /** What's still to come, soonest first; events with unsafe addresses are left out. */
  function upcoming(page, now) {
    return (page.events || [])
      .filter(function (ev) {
        return (
          ev &&
          goodSlug(ev.slug) &&
          ev.title &&
          ev.starts_at &&
          ev.ends_at &&
          new Date(ev.ends_at).getTime() > now
        );
      })
      .sort(function (a, b) {
        return new Date(a.starts_at) - new Date(b.starts_at);
      });
  }
  /** The picture at the top: their own cover once claimed, else the one their events carry. */
  function heroPath(page) {
    if (page.claimed && page.cover_path) return page.cover_path;
    return page.event_cover || null;
  }
  function initial(name) {
    var m = String(name || '').match(/[A-Za-z0-9]/);
    return m ? m[0].toUpperCase() : 'D';
  }

  /* --- a few words about the page, from what it has on -------------------- */

  /** How each kind of event reads in a sentence. */
  var KIND_WORDS = {
    music: 'live music',
    nightlife: 'club nights',
    comedy: 'comedy',
    quiz: 'quizzes',
    family: 'family events',
    food_drink: 'food and drink',
    market: 'markets',
    arts_theatre: 'arts and theatre',
    sport_fitness: 'sport and fitness',
    community: 'community events',
  };
  /** "a", "a and b", "a, b and c" */
  function listWords(words) {
    if (words.length < 2) return words.join('');
    return words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
  }
  /** The kinds of event among these, commonest first: ['live music', 'comedy']. */
  function kindsOf(events) {
    var n = {};
    events.forEach(function (ev) {
      var k = ev.ev ? ev.ev.category : ev.category;
      if (KIND_WORDS[k]) n[k] = (n[k] || 0) + 1;
    });
    return Object.keys(n)
      .sort(function (a, b) {
        return n[b] - n[a] || (a < b ? -1 : 1);
      })
      .map(function (k) {
        return KIND_WORDS[k];
      });
  }
  /**
   * Two or three plain sentences made only from the page's own data: what
   * kind of place it is and where, how much it has coming up and of what
   * kind, and what it costs. Shown as the "About" of a page nobody has written
   * yet, so that no two of those pages say the same thing, and none says
   * anything we don't know.
   * "Hackney Central Library is a library in Hackney. It has 3 events coming
   *  up between Mon 7 Dec and Thu 10 Dec, a mix of community events and
   *  family events. All of them are free."
   */
  function summary(page, now) {
    var events = upcoming(page, now == null ? Date.now() : now);
    var name = String(page.name || '').trim();
    var kind = String(page.kind || '').trim();
    var area = String(page.area || '').trim();
    var out = [];
    // The kinds Dayli's guides give a venue are plain nouns ("Library", "Jazz
    // club"); what an organiser types for theirs can be anything, so it isn't
    // put into a sentence.
    if (kind && !page.claimed) {
      out.push(
        name +
          ' is ' +
          (/^[aeiou]/i.test(kind) ? 'an ' : 'a ') +
          kind.charAt(0).toLowerCase() +
          kind.slice(1) +
          (area ? ' in ' + area : '') +
          '.',
      );
    } else if (area && name.toLowerCase().indexOf(area.toLowerCase()) === -1) {
      out.push(name + ' is in ' + area + '.');
    }
    var who = out.length ? 'It' : name;
    if (events.length === 1) {
      var only = events[0];
      out.push(
        who +
          ' has one event coming up: ' +
          only.title +
          ' on ' +
          dayShort(only.starts_at, only.timezone) +
          ' at ' +
          timeShort(only.starts_at, only.timezone) +
          ' (' +
          priceShort(only).toLowerCase() +
          ').',
      );
    } else if (events.length > 1) {
      var first = dayShort(events[0].starts_at, events[0].timezone);
      var lastEv = events[events.length - 1];
      var last = dayShort(lastEv.starts_at, lastEv.timezone);
      var kinds = kindsOf(events).slice(0, 3);
      out.push(
        who +
          ' has ' +
          events.length +
          ' events coming up ' +
          (first === last ? 'on ' + first : 'between ' + first + ' and ' + last) +
          (kinds.length === 1
            ? ', all ' + kinds[0]
            : kinds.length
              ? ', a mix of ' + listWords(kinds)
              : '') +
          '.',
      );
      var paid = events.filter(function (ev) {
        return !(ev.is_free || ev.price_from_pence == null);
      });
      var cheapest = paid.slice().sort(function (a, b) {
        return a.price_from_pence - b.price_from_pence;
      })[0];
      var free = events.length - paid.length;
      if (!paid.length) out.push('All of them are free.');
      else if (!free) out.push('Prices start at ' + money(cheapest) + '.');
      else {
        out.push(
          free +
            (free === 1 ? ' of them is free' : ' of them are free') +
            '; the rest start at ' +
            money(cheapest) +
            '.',
        );
      }
    }
    return out.join(' ');
  }

  /* --- the What's On guide for where the page is ---------------------------- */

  /** { region: { slug, name, in }, area: { slug, name, short } | null }, or null if it isn't one. */
  function goodPlace(place) {
    if (!place || !place.region || !goodSlug(place.region.slug) || !place.region.name) return null;
    var area = place.area && goodSlug(place.area.slug) && place.area.name ? place.area : null;
    return { region: place.region, area: area };
  }
  /** "What's on › London › Hackney › <this page>", with links, for the foot of the page. */
  function trail(page, place) {
    var sep = '<span aria-hidden="true">›</span>';
    var h = '<nav class="trail" aria-label="Breadcrumb"><a href="/whats-on/">What’s on</a>';
    if (place) {
      var region = '/whats-on/' + esc(place.region.slug) + '/';
      h += sep + '<a href="' + region + '">' + esc(place.region.name) + '</a>';
      if (place.area) {
        h +=
          sep +
          '<a href="' +
          region +
          esc(place.area.slug) +
          '/">' +
          esc(place.area.short || place.area.name) +
          '</a>';
      }
    }
    return h + sep + '<span aria-current="page">' + esc(page.name) + '</span></nav>';
  }

  /* --- the page ----------------------------------------------------------- */

  function eventRow(ev, page, extra) {
    var p = parts(new Date(ev.starts_at), ev.timezone);
    var meta = [timeShort(ev.starts_at, ev.timezone)];
    if (dayShort(ev.starts_at, ev.timezone) !== dayShort(ev.ends_at, ev.timezone)) {
      meta.push('until ' + dayShort(ev.ends_at, ev.timezone));
    }
    if (ev.venue_name && ev.venue_name !== page.name) meta.push(ev.venue_name);
    return (
      '<a class="li' +
      (extra ? ' more' : '') +
      '" href="/e/' +
      esc(ev.slug) +
      '" data-ends="' +
      esc(new Date(ev.ends_at).toISOString()) +
      '"><span class="d"><span>' +
      esc(p.weekday) +
      '</span><b>' +
      p.day +
      '</b><span>' +
      esc(p.month) +
      '</span></span><span class="w"><span class="t">' +
      esc(ev.title) +
      '</span><span class="m">' +
      esc(meta.join(' · ')) +
      '</span></span><span class="p">' +
      esc(priceShort(ev)) +
      '</span></a>'
    );
  }

  /**
   * The whole page as HTML (what goes inside <main id="page">).
   * opts: { supabaseUrl, now, place }. place is where the page is in the
   * What's On guide ({ region, area }, from the generator), for the links to it.
   */
  function render(page, opts) {
    opts = opts || {};
    var now = opts.now == null ? Date.now() : opts.now;
    var base = opts.supabaseUrl || '';
    var events = upcoming(page, now);
    var next = events[0];
    var rest = events.slice(1);
    var hero = storageUrl(base, heroPath(page));
    var kicker = [page.kind, page.area].filter(Boolean).join(' · ');
    var directions = directionsHref(page);
    var place = goodPlace(opts.place);
    // Under the name: how much is on, and for a claimed page how many follow it.
    var followers = Number(page.followers) || 0;
    var count = [
      events.length === 0
        ? ''
        : events.length === 1
          ? '1 event coming up'
          : events.length + ' events coming up',
      page.claimed && followers > 1 ? followers + ' followers' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    var h = '';

    h += '<header class="hero' + (hero ? ' has-img' : '') + '">';
    h += '<span class="letter" aria-hidden="true">' + esc(initial(page.name)) + '</span>';
    if (hero) {
      // Their own photo is a picture of the place; the one borrowed from their events is decoration.
      h +=
        '<img class="hero-img" src="' +
        esc(hero) +
        '" alt="' +
        esc(page.claimed && page.cover_path ? page.name : '') +
        '" fetchpriority="high" decoding="async" onerror="this.remove()" />';
    }
    h +=
      '<div class="bar"><a class="brand" href="/"><img src="/img/logo.svg" alt="" width="26" height="26" />Dayli</a>' +
      '<span class="sp"></span><a class="o" href="/app/">Open the app</a></div>';
    h += '<div class="name">';
    if (kicker) h += '<div class="k">' + esc(kicker) + '</div>';
    h += '<h1>' + esc(page.name) + '</h1>';
    if (count) h += '<div class="m">' + esc(count) + '</div>';
    h += '</div></header>';

    h += '<div class="wrap">';
    h += '<div class="cta">';
    if (page.claimed) h += '<a class="btn primary" href="/app/">Follow in the app</a>';
    h += '<button class="btn" type="button" data-share>Share</button>';
    if (directions) {
      h +=
        '<a class="btn" href="' +
        esc(directions) +
        '" target="_blank" rel="noopener">Directions</a>';
    }
    h += '</div>';

    if (!page.claimed) {
      h +=
        // data-nosnippet: every unclaimed page carries this note, so Google is asked
        // to describe the page by what is on it, not by these words.
        '<div class="note" data-nosnippet><b>Listed by Dayli.</b> We put this page together from the venue’s own public listings. ' +
        'Is this your venue? <a class="claim" href="https://daylihq.co.uk/" data-claim="' +
        esc(page.slug) +
        '">Claim it, free</a>, to add photos, your own description and sell tickets.' +
        '<span class="claim-err" role="alert" hidden>Couldn’t start the claim just now. Email <a href="mailto:' +
        SUPPORT_EMAIL +
        '">' +
        SUPPORT_EMAIL +
        '</a></span></div>';
    }

    if (next) {
      var rel = relDay(next, now);
      var nextImg =
        next.cover_image_path && next.cover_image_path !== heroPath(page)
          ? storageUrl(base, thumbPath(next.cover_image_path))
          : null;
      var tickets = next.ticketing === 'dayli' || next.ticketing === 'external';
      h +=
        '<section class="next" data-ends="' + esc(new Date(next.ends_at).toISOString()) + '">';
      if (nextImg) {
        h +=
          '<a class="next-img" href="/e/' +
          esc(next.slug) +
          '" tabindex="-1" aria-hidden="true"><img src="' +
          esc(nextImg) +
          '" alt="" loading="lazy" decoding="async" onerror="this.parentNode.remove()" /></a>';
      }
      h +=
        '<div class="in"><div class="lab">Next up<span data-rel data-starts="' +
        esc(new Date(next.starts_at).toISOString()) +
        '" data-until="' +
        esc(new Date(next.ends_at).toISOString()) +
        '" data-tz="' +
        esc(next.timezone || '') +
        '">' +
        (rel ? ' · ' + esc(rel) : '') +
        '</span></div><h2><a href="/e/' +
        esc(next.slug) +
        '">' +
        esc(next.title) +
        '</a></h2><div class="m">' +
        esc(
          [
            whenLine(next),
            next.venue_name && next.venue_name !== page.name ? next.venue_name : '',
            priceShort(next),
          ]
            .filter(Boolean)
            .join(' · '),
        ) +
        '</div><a class="btn primary" href="/e/' +
        esc(next.slug) +
        '">' +
        (tickets ? 'Get tickets' : 'Details') +
        '</a></div></section>';
    } else {
      h += '<p class="empty">Nothing coming up right now.</p>';
    }

    if (rest.length) {
      h += '<h2 class="sec">Coming up</h2><div class="list">';
      rest.slice(0, FIRST).forEach(function (ev) {
        h += eventRow(ev, page, false);
      });
      if (rest.length > FIRST) {
        h += '<details class="all"><summary>All ' + events.length + ' events</summary>';
        rest.slice(FIRST).forEach(function (ev) {
          h += eventRow(ev, page, true);
        });
        h += '</details>';
      }
      h += '</div>';
    }

    var bio = String(page.bio || '').trim();
    var gallery = page.claimed && Array.isArray(page.gallery) ? page.gallery.filter(Boolean) : [];
    // A page in its owner's own words says only those. Until then: a few
    // sentences from what it has on, then the line the guide wrote when it
    // listed the venue (where the details came from, and when they were checked).
    var facts = page.claimed && bio ? '' : summary(page, now);
    if (bio || facts || gallery.length) {
      h += '<h2 class="sec">About</h2>';
      if (bio || facts) {
        h += '<div class="bio">';
        if (facts) h += '<p>' + esc(facts) + '</p>';
        bio.split(/\n\s*\n/).forEach(function (para) {
          if (para.trim()) h += '<p>' + esc(para.trim()).replace(/\n/g, '<br />') + '</p>';
        });
        h += '</div>';
      }
      if (gallery.length) {
        h += '<div class="strip">';
        gallery.forEach(function (path, i) {
          h +=
            '<img src="' +
            esc(storageUrl(base, path)) +
            '" alt="' +
            esc(page.name + ': photo ' + (i + 1) + ' of ' + gallery.length) +
            '" width="200" height="150" loading="lazy" decoding="async" onerror="this.remove()" />';
        });
        h += '</div>';
      }
    }

    var site = webHref(page.website);
    var insta = page.claimed ? instagramHandle(page.instagram) : null;
    if (page.address || page.notes || site || insta || place) {
      h += '<h2 class="sec">Find us</h2><div class="find">';
      if (page.address) h += '<p>' + esc(page.address) + '</p>';
      if (page.notes) h += '<p>' + esc(page.notes).replace(/\n/g, '<br />') + '</p>';
      h += '<p class="links">';
      if (directions) {
        h += '<a href="' + esc(directions) + '" target="_blank" rel="noopener">Directions</a>';
      }
      if (site) {
        h +=
          '<a href="' +
          esc(site) +
          '" target="_blank" rel="noopener">' +
          esc(webLabel(page.website)) +
          '</a>';
      }
      if (insta) {
        h +=
          '<a href="https://instagram.com/' +
          esc(insta) +
          '" target="_blank" rel="noopener">@' +
          esc(insta) +
          ' on Instagram</a>';
      }
      if (place) {
        var near = place.area || place.region;
        h +=
          '<a href="/whats-on/' +
          esc(place.region.slug) +
          '/' +
          (place.area ? esc(place.area.slug) + '/' : '') +
          '">More on in ' +
          esc(near.in || near.name) +
          '</a>';
      }
      h += '</p></div>';
    }

    h +=
      '<footer>' +
      trail(page, place) +
      '<p><a href="/whats-on/">What’s on near you</a> · <a href="/">Get the Dayli app</a></p>' +
      '<p>daylicalendar.co.uk/v/' +
      esc(page.slug) +
      '</p><p>Something wrong on this page? <a href="/support.html#contact">Tell us</a></p></footer>';
    h += '</div>';
    return h;
  }

  /* --- in the browser ----------------------------------------------------- */

  function boot() {
    var doc = document;
    var cfg = window.DAYLI_CONFIG || {};
    var main = doc.getElementById('page');
    if (!main) return;

    function rpc(name, body) {
      return fetch(cfg.supabaseUrl + '/rest/v1/rpc/' + name, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          apikey: cfg.supabaseAnonKey,
          authorization: 'Bearer ' + cfg.supabaseAnonKey,
        },
        body: JSON.stringify(body),
      }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
    }
    function toast(message) {
      var t = doc.getElementById('toast');
      if (!t) return;
      t.textContent = message;
      t.classList.add('on');
      clearTimeout(toast.timer);
      toast.timer = setTimeout(function () {
        t.classList.remove('on');
      }, 2200);
    }
    function missing() {
      doc.title = 'Page not available · Dayli';
      main.innerHTML =
        '<div class="wrap gone"><a class="brand" href="/"><img src="/img/logo.svg" alt="" width="26" height="26" />Dayli</a>' +
        '<h1>This page isn’t available</h1><p>It may have been taken down, or the link is wrong.</p>' +
        '<p><a class="btn" href="/whats-on/">See what’s on</a></p></div>';
    }
    // Where the page is in the What's On guide: the generator leaves it on <main>.
    var place = null;
    try {
      place = JSON.parse(main.getAttribute('data-place') || 'null');
    } catch (e) {
      place = null;
    }
    function draw(page) {
      main.innerHTML = render(page, { supabaseUrl: cfg.supabaseUrl, place: place });
      main.setAttribute('data-slug', page.slug);
    }
    function fetchPage(slug) {
      return rpc('page_public', { p_slug: slug });
    }

    main.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var slug = main.getAttribute('data-slug') || '';
      var url = location.origin + '/v/' + slug;
      if (t.closest('[data-share]')) {
        var h1 = main.querySelector('h1');
        var title = h1 ? h1.textContent : 'Dayli';
        if (navigator.share) {
          navigator.share({ title: title, url: url }).catch(function () {});
        } else if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(
            function () {
              toast('Link copied');
            },
            function () {
              prompt('Copy this link', url);
            },
          );
        } else {
          prompt('Copy this link', url);
        }
        return;
      }
      var claim = t.closest('[data-claim]');
      if (claim) {
        e.preventDefault();
        if (claim.getAttribute('aria-busy')) return;
        claim.setAttribute('aria-busy', 'true');
        var err = main.querySelector('.claim-err');
        rpc('page_claim_token', { p_slug: claim.getAttribute('data-claim') })
          .then(function (token) {
            if (typeof token !== 'string' || !token) throw new Error('no token');
            location.href = HQ_CLAIM + encodeURIComponent(token);
          })
          .catch(function () {
            claim.removeAttribute('aria-busy');
            if (err) err.hidden = false;
          });
      }
    });

    // "Next up · tomorrow" was worked out when the page was written; say it as of now.
    function freshen() {
      var now = Date.now();
      var rel = main.querySelector('[data-rel]');
      if (rel) {
        var word = relDay(
          {
            starts_at: rel.getAttribute('data-starts'),
            ends_at: rel.getAttribute('data-until'),
            timezone: rel.getAttribute('data-tz') || undefined,
          },
          now,
        );
        rel.textContent = word ? ' · ' + word : '';
      }
      var stale = false;
      main.querySelectorAll('[data-ends]').forEach(function (n) {
        if (new Date(n.getAttribute('data-ends')).getTime() <= now) stale = true;
      });
      return stale;
    }

    var staticSlug = main.getAttribute('data-slug');
    if (staticSlug) {
      // Written by the generator. If something on it has finished since, draw it again.
      if (freshen() && cfg.supabaseUrl) {
        fetchPage(staticSlug)
          .then(function (page) {
            if (page && page.slug) draw(page);
          })
          .catch(function () {});
      }
      return;
    }
    var slug = (new URLSearchParams(location.search).get('s') || '').toLowerCase().trim();
    if (!goodSlug(slug) || !cfg.supabaseUrl) {
      missing();
      return;
    }
    fetchPage(slug)
      .then(function (page) {
        if (!page || !page.slug) return missing();
        doc.title = page.name + ' · Dayli';
        draw(page);
        try {
          history.replaceState(null, '', '/v/' + page.slug);
        } catch (e) {
          /* the address stays as it is */
        }
      })
      .catch(missing);
  }

  return {
    render: render,
    boot: boot,
    esc: esc,
    goodSlug: goodSlug,
    timeShort: timeShort,
    dayShort: dayShort,
    dayNumber: dayNumber,
    whenLine: whenLine,
    relDay: relDay,
    priceShort: priceShort,
    storageUrl: storageUrl,
    thumbPath: thumbPath,
    webHref: webHref,
    instagramHandle: instagramHandle,
    directionsHref: directionsHref,
    upcoming: upcoming,
    heroPath: heroPath,
    initial: initial,
    summary: summary,
    kindsOf: kindsOf,
    listWords: listWords,
    KIND_WORDS: KIND_WORDS,
  };
});
