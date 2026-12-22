/* Dayli free adverts: the words for the three advert styles (opt1-3.html),
 * made from the event's own details. Used by Dayli HQ for the previews and by
 * the video job (scripts/site/advert-render.cjs) for the MP4s, so both match.
 * Every value that can come from the organiser is escaped: the advert pages
 * put these into innerHTML. Same rules as marketing's make.py.
 * window.DayliAdvert in the browser; module.exports in Node (tests, render). */
(function () {
  var COVERS = {
    music: 'music',
    comedy: 'comedy',
    family: 'family',
    food_drink: 'market',
    sport_fitness: 'run',
    arts_theatre: 'museum',
    classes: 'quiz',
    nightlife: 'music',
    community: 'market',
    other: 'walk',
  };
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  // The date and time in the event's own time zone.
  function local(iso, tz) {
    var f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz || 'Europe/London',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    });
    var p = {};
    f.formatToParts(new Date(iso)).forEach(function (x) {
      p[x.type] = x.value;
    });
    var y = +p.year;
    var m = +p.month;
    var d = +p.day;
    return { y: y, m: m, d: d, h: +p.hour % 24, mi: +p.minute, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
  }
  function t12(h, mi) {
    var s = h < 12 ? 'am' : 'pm';
    var hh = h % 12 || 12;
    return mi ? hh + ':' + (mi < 10 ? '0' : '') + mi + s : hh + s;
  }
  function pounds(p) {
    return '£' + (p % 100 ? (p / 100).toFixed(2) : String(p / 100));
  }
  function cover(category) {
    return 'covers/' + (COVERS[category] || 'walk') + '.jpg';
  }

  // ev: a public_events row (title, description, category, starts_at, ends_at,
  // timezone, venue_name, address, is_free, price_from_pence, tagline,
  // highlights). o: { photo (full URL), organiser, pricePence, base (where the
  // kit lives, for the stand-in picture) }.
  function build(ev, o) {
    o = o || {};
    var s = local(ev.starts_at, ev.timezone);
    var e = ev.ends_at ? local(ev.ends_at, ev.timezone) : null;
    var sameDay = e && e.y === s.y && e.m === s.m && e.d === s.d;
    var times = t12(s.h, s.mi) + (sameDay && (e.h !== s.h || e.mi !== s.mi) ? ' to ' + t12(e.h, e.mi) : '');
    var wd = DAYS[s.wd];
    var mon = MONTHS[s.m - 1];
    var d = s.d;
    var title = String(ev.title || '').trim();
    var venue = String(ev.venue_name || '').trim();
    var addr = String(ev.address || '');
    var parts = addr.split(',');
    var town = parts.length >= 3 ? parts[1].trim() : '';
    var about = String(ev.description || '');
    var pence = o.pricePence != null ? o.pricePence : ev.price_from_pence;
    var free = !!ev.is_free || pence === 0;
    var pnum = !free && pence ? pounds(pence) : '';
    var price = free ? 'Free' : pnum ? 'From ' + pnum : '';
    var offer =
      (about.match(/[^.]+(\.|$)/g) || [])
        .map(function (x) {
          return x.trim();
        })
        .filter(function (x) {
          return x.indexOf('£') >= 0 && x.length <= 90;
        })[0] || '';
    var facts = (Array.isArray(ev.highlights) ? ev.highlights : [])
      .map(function (h) {
        return String((h && (h.title || h)) || '').trim();
      })
      .filter(function (x) {
        return x && x.length <= 34;
      })
      .slice(0, 4);
    var sold = /sell-out|sold out|sold-out/i.test(about + ' ' + (ev.tagline || ''));
    var organiser = String(o.organiser || '').trim();
    var when = wd.slice(0, 3) + ' ' + d + ' ' + mon + ' · ' + times;
    var dow1 = (new Date(Date.UTC(s.y, s.m - 1, 1)).getUTCDay() + 6) % 7;
    var dim = new Date(Date.UTC(s.y, s.m, 0)).getUTCDate();

    var a = {
      title: esc(title),
      venue: esc(venue),
      when: esc(when),
      cta: (free ? 'Save your spot' : 'Get tickets') + ' on Dayli',
      hook1: sold ? "Sold out<br>last year.<br><span>It's back.</span>" : esc(wd + ' ' + d + ' ' + mon) + '.<br><span>Be there.</span>',
      offerK: free ? 'Entry' : 'Tickets from',
      offerP: free ? 'FREE' : esc(pnum),
      offerS: offer ? esc(offer) : free ? 'Save your spot on Dayli' : 'on Dayli',
      hook2: (free ? 'Your free pass to<br>a great day out in ' : 'Your ticket to the<br>best day out in ') + esc(mon),
      admit: esc('Admit one' + (organiser ? ' · ' + organiser : '')),
      details:
        '<b>' + esc(wd.slice(0, 3) + ' ' + d + ' ' + mon) + '</b> · ' + esc(times) + '<br>' + esc(venue) +
        (town && venue.indexOf(town) < 0 ? ', ' + esc(town) : '') +
        (facts[0] ? '<br>' + esc(facts[0]) : ''),
      stubSmall: free,
      stubF: free ? '' : 'FROM',
      stubP: free ? 'FREE' : esc(pnum),
      stubS: free ? 'entry' : 'per ticket',
      vou: '',
      c1: esc(facts[1] || ''),
      c2: esc(facts[2] || ''),
      c3: esc(facts[3] || ''),
      hook3: 'Got anything on<br><span>' + esc(wd + ' ' + d + ' ' + mon) + '?</span>',
      monthYear: esc(mon + ' ' + s.y),
      dow1: dow1,
      dim: dim,
      day: d,
      cardS: esc(times + ' · ' + venue),
      cardP: free ? 'Free entry' : esc(price),
      l2:
        facts
          .slice(0, 2)
          .map(esc)
          .join('<br>') + (offer ? '<br><span>' + esc(offer) + '</span>' : ''),
      photo: o.photo || (o.base || '') + cover(ev.category),
    };
    // Big number + words for style 1 ("30+" / "beers").
    var fl = facts.map(function (f) {
      var m = f.match(/^(£?\d+\+?)\s+(.*)$/);
      if (m) return [esc(m[1]), esc(m[2])];
      var w = f.split(/\s+/);
      return ['', w.length <= 2 ? esc(f) : esc(w.slice(0, 2).join(' ')) + '<br><span>' + esc(w.slice(2).join(' ')) + '</span>'];
    });
    if (fl.length < 2) {
      fl = [[String(d), esc(mon) + '<br><span>' + esc(wd) + '</span>']]
        .concat(times ? [['', esc(times).replace(' to ', '<br><span>to ') + (times.indexOf(' to ') >= 0 ? '</span>' : '')]] : [])
        .concat([['', esc(venue)]])
        .concat([['', free ? 'Free entry' : esc(price)]]);
    }
    for (var i = 0; i < 4; i++) {
      a['f' + (i + 1) + 'b'] = fl[i] ? fl[i][0] : '';
      a['f' + (i + 1) + 'i'] = fl[i] ? fl[i][1] : '';
    }
    if (!facts.length) a.l2 = esc(when) + '<br>' + esc(venue) + '<br><span>' + (free ? 'Free entry' : esc(price)) + '</span>';
    return a;
  }

  // Filmed scenes (scenes/<id>.mp4, 12 seconds, no sound) for the scene
  // adverts: scene.html's words over one of these. Same list as the ad-videos
  // function's (supabase/functions/_shared/promote/scenes.ts).
  var SCENES = [
    { id: 'market', name: 'Market' },
    { id: 'music', name: 'Live music' },
    { id: 'club', name: 'Club night' },
    { id: 'beer', name: 'Beer and drinks' },
    { id: 'comedy', name: 'Comedy' },
    { id: 'theatre', name: 'Theatre' },
    { id: 'family', name: 'Family day' },
    { id: 'sport', name: 'Sport' },
    { id: 'quiz', name: 'Quiz night' },
    { id: 'xmas', name: 'Christmas' },
    { id: 'ticket', name: 'Tickets' },
    { id: 'sofa', name: 'Night in' },
  ];
  var FOR = {
    music: ['music', 'club'],
    nightlife: ['club', 'music'],
    comedy: ['comedy', 'theatre'],
    family: ['family', 'market'],
    food_drink: ['market', 'beer'],
    sport_fitness: ['sport', 'family'],
    arts_theatre: ['theatre', 'comedy'],
    classes: ['quiz', 'sofa'],
    community: ['market', 'family'],
    other: ['ticket', 'sofa'],
  };
  // The two scenes that suit the event (Christmas for a December one).
  function scenesFor(ev) {
    var two = (FOR[ev.category] || FOR.other).slice();
    if (ev.starts_at && local(ev.starts_at, ev.timezone).m === 12 && two[0] !== 'xmas') two[1] = 'xmas';
    return two;
  }
  // The words for scene.html (#<style>|<json of this>), from the event's details.
  function scene(ev, o) {
    o = o || {};
    var a = build(ev, o);
    var s = local(ev.starts_at, ev.timezone);
    var e = ev.ends_at ? local(ev.ends_at, ev.timezone) : null;
    var sameDay = e && e.y === s.y && e.m === s.m && e.d === s.d;
    var times = t12(s.h, s.mi) + (sameDay && (e.h !== s.h || e.mi !== s.mi) ? ' to ' + t12(e.h, e.mi) : '');
    var wd = DAYS[s.wd];
    var mon = MONTHS[s.m - 1];
    var pence = o.pricePence != null ? o.pricePence : ev.price_from_pence;
    var free = !!ev.is_free || pence === 0;
    var pnum = !free && pence ? pounds(pence) : '';
    var facts = (Array.isArray(ev.highlights) ? ev.highlights : [])
      .map(function (h) {
        return String((h && (h.title || h)) || '').trim();
      })
      .filter(function (x) {
        return x && x.length <= 34;
      });
    var venue = String(ev.venue_name || '').trim();
    var fill = [times, venue, free ? 'Free entry' : pnum ? 'Tickets from ' + pnum : ''].filter(function (x) {
      return x && facts.indexOf(x) < 0;
    });
    facts = facts.concat(fill).slice(0, 3);
    return {
      name: a.title,
      day: esc(wd.slice(0, 3).toUpperCase()),
      date: esc(s.d + ' ' + mon.toUpperCase()),
      month: esc(mon),
      dayname: esc(wd + ' ' + s.d + ' ' + mon),
      short: esc(wd.slice(0, 3) + ' ' + s.d + ' ' + mon),
      time: esc(times),
      venue: a.venue,
      price: free ? 'FREE' : pnum ? esc(pnum) : 'Dayli',
      pricelabel: free ? 'ENTRY' : pnum ? 'TICKETS FROM' : 'TICKETS ON',
      pricenote: free ? (a.offerS === 'Save your spot on Dayli' ? 'Save your spot on Dayli.' : a.offerS) : a.offerS === 'on Dayli' ? 'On Dayli.' : a.offerS,
      stubK: free ? '' : pnum ? 'FROM' : 'ON',
      stubP: free ? 'FREE' : pnum ? esc(pnum) : 'Dayli',
      stubS: free ? 'entry' : pnum ? 'per ticket' : '',
      evprice: free ? 'Free entry' : pnum ? 'From ' + esc(pnum) : 'On Dayli',
      detprice: free ? 'Free entry' : pnum ? 'Tickets from ' + esc(pnum) : 'Tickets on Dayli',
      ticketline: free
        ? 'Your free pass to a <span>great day out</span> in ' + esc(mon)
        : 'Your ticket to the <span>best day out</span> in ' + esc(mon),
      cta: a.cta,
      facts: facts.map(esc),
      cal: esc(mon + ' ' + s.y),
      first: a.dow1 + 1,
      dnum: s.d,
      len: a.dim,
    };
  }

  var api = { build: build, esc: esc, cover: cover, scene: scene, scenesFor: scenesFor, SCENES: SCENES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.DayliAdvert = api;
})();
