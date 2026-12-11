/* Public event page. Reads ?s=<slug> (or the last path segment), calls the
 * public_event_by_slug(slug) RPC with the anon key and fills the template in
 * index.html. Plain browser JavaScript, no build.
 *
 * An event with a page of its own (/e/<slug>, written by
 * scripts/site/event-pages.mjs) arrives with the event already in the page,
 * for Google and for a fast first look: <article data-static>. Then this adds
 * what only it knows (tickets, who is going), wires up the buttons, and leaves
 * the title and description in the <head> as the generator wrote them. */
(function () {
  var cfg = window.DAYLI_CONFIG || {};
  var params = new URLSearchParams(location.search);
  var slug = params.get('s') || location.pathname.split('/').filter(Boolean).pop() || '';
  if (slug === 'e' || slug === 'index.html') slug = '';
  slug = slug.replace(/\.html$/, '').toLowerCase().trim();

  function el(id) {
    return document.getElementById(id);
  }
  function show(id, on) {
    el(id).hidden = !on;
  }
  function text(id, value) {
    el(id).textContent = value;
  }
  function setMeta(property, content) {
    var m = document.querySelector('meta[property="' + property + '"]');
    if (m) m.setAttribute('content', content || '');
  }
  function metaName(name) {
    var m = document.querySelector('meta[name="' + name + '"]');
    return m ? m.getAttribute('content') || '' : '';
  }
  function toast(message) {
    var t = el('toast');
    t.textContent = message;
    t.classList.add('on');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () {
      t.classList.remove('on');
    }, 2200);
  }

  function fmt(date, opts, tz) {
    try {
      opts.timeZone = tz || undefined;
      return new Intl.DateTimeFormat('en-GB', opts).format(date);
    } catch (e) {
      delete opts.timeZone;
      return new Intl.DateTimeFormat('en-GB', opts).format(date);
    }
  }
  function fmtWhen(ev, long) {
    var start = new Date(ev.starts_at);
    var end = new Date(ev.ends_at);
    var tz = ev.timezone;
    var dateOpts = long
      ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
      : { weekday: 'short', day: 'numeric', month: 'short' };
    var timeOpts = { hour: '2-digit', minute: '2-digit', hour12: false };
    var day = fmt(start, dateOpts, tz);
    var endDay = fmt(end, dateOpts, tz);
    var from = fmt(start, timeOpts, tz);
    var to = fmt(end, timeOpts, tz);
    if (day === endDay) return day + ' · ' + from + '–' + to;
    return day + ', ' + from + ' – ' + endDay + ', ' + to;
  }
  function fmtPrice(ev) {
    if (ev.is_free || ev.price_from_pence == null) return 'Free';
    var amount = ev.price_from_pence / 100;
    try {
      return (
        'From ' +
        new Intl.NumberFormat('en-GB', {
          style: 'currency',
          currency: ev.currency || 'GBP',
        }).format(amount)
      );
    } catch (e) {
      return 'From ' + amount.toFixed(2) + ' ' + (ev.currency || 'GBP');
    }
  }
  function link(href, label) {
    var a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = label;
    return a;
  }
  // Who sells the tickets, from the ticket link's address ("DICE"), or ''.
  var SELLERS = [
    ['dice.fm', 'DICE'],
    ['skiddle.com', 'Skiddle'],
    ['eventbrite.', 'Eventbrite'],
    ['ticketmaster.', 'Ticketmaster'],
    ['seetickets.', 'See Tickets'],
    ['tickettailor.com', 'Ticket Tailor'],
    ['buytickets.at', 'Ticket Tailor'],
    ['fatsoma.com', 'Fatsoma'],
    ['wegottickets.com', 'WeGotTickets'],
    ['ticketweb.', 'TicketWeb'],
    ['gigantic.com', 'Gigantic'],
    ['ra.co', 'Resident Advisor'],
    ['billetto.', 'Billetto'],
    ['designmynight.com', 'DesignMyNight'],
    ['universe.com', 'Universe'],
    ['ents24.com', 'Ents24'],
    ['gigsandtours.com', 'Gigs and Tours'],
    ['axs.com', 'AXS'],
    ['ticketsource.', 'TicketSource'],
    ['trybooking.', 'TryBooking'],
  ];
  function sellerOf(url) {
    var host = '';
    try {
      host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    } catch (e) {
      return '';
    }
    for (var i = 0; i < SELLERS.length; i++) {
      var d = SELLERS[i][0];
      if (d.slice(-1) === '.' ? host.indexOf(d) === 0 || host.indexOf('.' + d) > -1 : host === d || host.slice(-d.length - 1) === '.' + d)
        return SELLERS[i][1];
    }
    return '';
  }

  function websiteHref(url) {
    return /^https?:\/\//i.test(url) ? url : 'https://' + url;
  }

  // Written into the page already by the generator (see the top of this file).
  var isStatic = !!el('event') && el('event').hasAttribute('data-static');

  function render(ev) {
    show('loading', false);
    if (!ev || !ev.id) {
      show('event', false);
      show('missing', true);
      document.title = 'Event not available · Dayli';
      return;
    }
    if (!isStatic) {
      document.title = ev.title + ' · Dayli';
      setMeta('og:title', ev.title);
      setMeta(
        'og:description',
        fmtWhen(ev, false) + (ev.venue_name ? ' · ' + ev.venue_name : '') + ' · ' + fmtPrice(ev),
      );
    }

    var hero = el('hero');
    if (hero.querySelector('img') && ev.cover_image_path) {
      // The generator put the picture in the page.
    } else if (ev.cover_image_path) {
      var base = cfg.supabaseUrl + '/storage/v1/object/public/hero/';
      var img = base + ev.cover_image_path;
      // The small copy shows at once; the full picture replaces it when it's in.
      var small = base + ev.cover_image_path.replace(/\.[^./]+$/, '') + '.thumb.jpg';
      hero.textContent = '';
      hero.style.backgroundImage = 'url("' + small + '")';
      var full = new Image();
      full.onload = function () {
        hero.style.backgroundImage = 'url("' + img + '")';
      };
      full.src = img;
      if (!isStatic) setMeta('og:image', img);
    } else {
      hero.textContent = (ev.title || '?').trim().charAt(0).toUpperCase();
    }
    show('cancelled', ev.status === 'cancelled');
    show('ended', ev.status !== 'cancelled' && new Date(ev.ends_at).getTime() <= Date.now());
    text('when', fmtWhen(ev, false));
    text('when-long', fmtWhen(ev, true));
    text('title', ev.title);

    var by = el('by');
    // One of Dayli's own guides lists an event; the venue runs it (the generator says which).
    var listed = by.getAttribute('data-listed') === '1' || !!ev.organiser_guide;
    // A guide listing's page says "At <the venue>" and has the venue's box;
    // the generator wrote both, so they stay as they are.
    var keepBy = listed && isStatic;
    if (!keepBy) by.textContent = '';
    if (keepBy) {
      // As the generator wrote it.
    } else if (listed && ev.venue_name) {
      by.appendChild(document.createTextNode('At ' + ev.venue_name));
    } else if (ev.organiser_name) {
      by.appendChild(document.createTextNode(listed ? 'Listed by ' : 'Organised by '));
      // A guide's name opens the venue's own page here (/v/…), the pub for
      // its quiz; with no page, the guide's What's On page.
      var venueSlug = metaName('dayli:page-slug') || ev.page_slug || '';
      var guide = !listed
        ? null
        : /^[a-z0-9][a-z0-9-]*$/.test(venueSlug)
          ? '/v/' + venueSlug
          : (/^https:\/\/daylicalendar\.co\.uk(\/(?:whats-on|v)\/(?:[a-z0-9-]+\/?)*)$/.exec(ev.organiser_website || '') || [])[1];
      if (guide) {
        var g = document.createElement('a');
        g.href = guide;
        g.textContent = ev.organiser_name;
        by.appendChild(g);
      } else {
        by.appendChild(document.createTextNode(ev.organiser_name));
      }
      if (ev.organiser_website && !listed) {
        by.appendChild(document.createTextNode(' · '));
        by.appendChild(link(websiteHref(ev.organiser_website), 'Website'));
      }
      if (ev.organiser_instagram && !listed) {
        var handle = String(ev.organiser_instagram).replace(/^@/, '');
        by.appendChild(document.createTextNode(' · '));
        by.appendChild(link('https://instagram.com/' + encodeURIComponent(handle), '@' + handle));
      }
    }

    // The venue's or organiser's own page (/v/<slug>): scripts/site/event-pages.mjs
    // says which in two meta tags on the event's page.
    var pageSlug = metaName('dayli:page-slug') || ev.page_slug || '';
    var pageName = metaName('dayli:page-name') || ev.page_name || '';
    var venueBtn = el('venue-btn');
    if (listed && venueBtn && /^[a-z0-9][a-z0-9-]*$/.test(pageSlug)) {
      venueBtn.href = '/v/' + pageSlug;
      venueBtn.hidden = false;
    }
    if (!listed && /^[a-z0-9][a-z0-9-]*$/.test(pageSlug) && pageName) {
      if (by.childNodes.length) by.appendChild(document.createTextNode(' · '));
      var more = document.createElement('a');
      more.href = '/v/' + pageSlug;
      more.id = 'more-from';
      more.textContent = 'More from ' + pageName;
      by.appendChild(more);
    }

    if (ev.venue_name || ev.address) {
      if (!(keepBy && el('venue').querySelector('a'))) text('venue', ev.venue_name || '');
      var addr = el('address');
      if (ev.address) {
        addr.textContent = ev.address;
        addr.href = 'https://maps.google.com/?q=' + encodeURIComponent(ev.address);
      } else {
        addr.hidden = true;
      }
      show('where-row', true);
    }
    // The generator knows whether the price is on the door ("£6 entry"); keep its wording.
    if (!el('price').hasAttribute('data-static')) text('price', fmtPrice(ev));
    if (ev.min_age != null && ev.min_age > 0) {
      text('age', ev.min_age + '+');
      show('age-row', true);
    }
    if (ev.accessibility) {
      text('access', ev.accessibility);
      show('access-row', true);
    }
    // A small count ("1 person going") puts off people who don't know the
    // event yet, so the row only shows once a few people are going.
    var n = Number(ev.going_count) || 0;
    show('going-row', n >= 5);
    text('going', n + ' people going');
    if (ev.description) {
      // A guide listing's small print ("Run by …, checked …") goes in grey underneath.
      var note = listed ? /(^|\n|\.)[ \t]*(Run by [^\n]+)$/.exec(ev.description) : null;
      if (note && el('desc-note')) {
        text('desc', (ev.description.slice(0, note.index) + (note[1] === '.' ? '.' : '')).trim());
        text('desc-note', note[2].trim());
        show('desc-note', true);
      } else {
        text('desc', ev.description);
      }
      show('desc-card', true);
    }
    var tags = el('tags');
    tags.textContent = '';
    (ev.tags || []).forEach(function (tag) {
      var li = document.createElement('li');
      li.textContent = tag;
      tags.appendChild(li);
    });

    // The bar at the bottom and the tickets sheet: what and when.
    var start = new Date(ev.starts_at);
    var barWhen =
      fmt(start, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }, ev.timezone) +
      ' · ' +
      fmt(start, { hour: '2-digit', minute: '2-digit', hour12: false }, ev.timezone);
    text('getbar-when', barWhen);
    text('sheet-title', ev.title);
    text('sheet-when', barWhen);
    var over = new Date(ev.ends_at).getTime() <= Date.now();

    // Tickets sold elsewhere: the bar's button opens the seller's page.
    if (ev.ticket_url && /^https?:\/\//i.test(ev.ticket_url) && ev.status !== 'cancelled' && !over) {
      el('tickets').href = ev.ticket_url;
      el('tickets').addEventListener('click', function () {
        // Counted for the organiser; never who.
        try {
          rpc('record_public_event_ticket_click', { p_event_id: ev.id, p_source: 'web' }).catch(
            function () {},
          );
        } catch (e) {
          /* fire and forget */
        }
      });
      el('tickets').textContent = (ev.is_free ? 'Book a place' : 'Get tickets') + ' \u2197';
      // Say before the tap that this leaves Dayli for someone else's site.
      var seller = sellerOf(ev.ticket_url);
      var who = ev.venue_name || 'the organiser';
      var note = el('getbar-note');
      if (note) {
        note.textContent =
          (ev.is_free ? 'Places are booked' : 'Tickets are sold') +
          (seller ? ' by ' + who + ' on ' + seller : ' on ' + who + '\u2019s own website') +
          '. You\u2019ll leave Dayli to ' +
          (ev.is_free ? 'book.' : 'buy them.');
        note.hidden = false;
      }
      el('tickets').setAttribute('aria-label', (ev.is_free ? 'Book a place' : 'Get tickets') + (seller ? ' on ' + seller : '') + ', opens another website');
      if (window.dayliShowBar) window.dayliShowBar(fmtPrice(ev).replace(/\.00$/, ''));
    }
    var add = el('add');
    add.href = 'dayli://public-events/' + encodeURIComponent(ev.id);
    add.addEventListener('click', function () {
      // If the app isn't installed nothing happens, so offer the website.
      setTimeout(function () {
        if (!document.hidden) {
          toast('Don’t have Dayli yet? Get the app first.');
          add.textContent = 'Get the app';
          add.href = cfg.appStoreUrl || '../';
        }
      }, 1500);
    });

    // Share with friends: WhatsApp, in Dayli (the app opens the event with
    // the friend picker), or the phone's own share sheet / a copied link.
    var url = location.origin + '/e/' + ev.slug + '?via=share';
    var shareText = ev.title + ' — ' + fmtWhen(ev, false) + (ev.venue_name ? ' at ' + ev.venue_name : '');
    var shareWith = el('share-with');
    el('share').addEventListener('click', function () {
      shareWith.hidden = !shareWith.hidden;
      el('share').setAttribute('aria-expanded', String(!shareWith.hidden));
    });
    el('share-wa').href = 'https://wa.me/?text=' + encodeURIComponent(shareText + '\n' + url);
    var inDayli = el('share-dayli');
    inDayli.href = 'dayli://public-events/' + encodeURIComponent(ev.id) + '?share=friends';
    inDayli.addEventListener('click', function () {
      // If the app isn't installed nothing happens, so offer it.
      setTimeout(function () {
        if (!document.hidden) {
          toast('Get the Dayli app to send it to your friends there.');
          inDayli.textContent = 'Get the app';
          inDayli.href = cfg.appStoreUrl || '../';
        }
      }, 1500);
    });
    el('share-more').addEventListener('click', function () {
      if (navigator.share) {
        navigator
          .share({ title: ev.title, text: fmtWhen(ev, false), url: url })
          .catch(function () {});
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(
          function () {
            toast('Link copied');
          },
          function () {
            toast(url);
          },
        );
      } else {
        prompt('Copy this link', url);
      }
    });

    show('event', true);
    recordView(ev.id);
    // Dayli tickets: buy here without the app (buy.js).
    if (window.dayliBuy && ev.status === 'published') window.dayliBuy(ev, rpc, toast);
    if (params.get('cancelled')) toast('Payment cancelled: no tickets were bought');
  }

  function rpc(name, body) {
    return fetch(cfg.supabaseUrl + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: cfg.supabaseAnonKey,
        authorization: 'Bearer ' + cfg.supabaseAnonKey,
      },
      body: JSON.stringify(body),
    });
  }
  function recordView(id) {
    var source = params.get('via') === 'share' ? 'share' : 'web';
    var ref = (params.get('ref') || '').replace(/[^a-z0-9]/gi, '').slice(0, 8) || null;
    try {
      rpc('record_public_event_view', {
        p_event_id: id,
        p_source: source,
        p_via: ref ? 'link' : null,
        p_share_code: ref,
      }).catch(function () {});
    } catch (e) {
      /* fire and forget */
    }
  }

  if (!slug || !cfg.supabaseUrl) {
    if (!isStatic) render(null);
    return;
  }
  rpc('public_event_by_slug', { p_slug: slug })
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then(render)
    .catch(function () {
      // No answer just now: a page with the event already in it stays as it is.
      if (!isStatic) render(null);
    });
})();
