/* Invitation link: daylicalendar.co.uk/i/?s=<slug>. Shows the event page a
 * host shared from the app (page_link_view) and lets anyone answer Going,
 * Maybe or Can't go: with Dayli (sign up, or open the app), or with just a
 * name (page_link_answer). A random key kept on this phone lets them change
 * their answer later; the server keeps only its hash. Plain browser
 * JavaScript, no build. */
(function () {
  var cfg = window.DAYLI_CONFIG || {};
  var params = new URLSearchParams(location.search);
  var slug = (params.get('s') || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
  var KEY = 'dayli-invite:' + slug;
  var MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  var VERB = { going: "Say I'm going", maybe: 'Say I might go', not_going: "Say I can't go" };
  var HEAD = { going: "You're going to ", maybe: 'You might go to ', not_going: "You can't make " };
  var page = null;
  var pending = null;

  function $(id) {
    return document.getElementById(id);
  }
  function show(id, on) {
    $(id).hidden = !on;
  }
  function stored() {
    try {
      return JSON.parse(localStorage.getItem(KEY) || 'null');
    } catch (e) {
      return null;
    }
  }
  function remember(v) {
    try {
      localStorage.setItem(KEY, JSON.stringify(v));
    } catch (e) {
      /* private browsing: they can still answer, just not change it later */
    }
  }
  function key() {
    var s = stored();
    if (s && s.key) return s.key;
    var bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    var k = Array.prototype.map
      .call(bytes, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      })
      .join('');
    remember({ key: k });
    return k;
  }

  function rpc(name, body) {
    return fetch(cfg.supabaseUrl + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: {
        apikey: cfg.supabaseAnonKey,
        Authorization: 'Bearer ' + cfg.supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error((data && data.message) || 'failed');
        return data;
      });
    });
  }

  function parts(iso, tz) {
    var d = new Date(iso);
    var o = { timeZone: tz || undefined };
    var get = function (opt) {
      return new Intl.DateTimeFormat('en-GB', Object.assign({}, o, opt)).format(d);
    };
    return {
      month: MONTHS[Number(get({ month: 'numeric' })) - 1],
      day: get({ day: 'numeric' }),
      long: get({ weekday: 'long', day: 'numeric', month: 'long' }),
      short: get({ weekday: 'short', day: 'numeric', month: 'short' }),
      time: get({ hour: 'numeric', minute: '2-digit', hour12: true }).replace(':00', '').replace(' ', ''),
    };
  }
  function times(p) {
    var a = parts(p.starts_at, p.timezone);
    var b = parts(p.ends_at, p.timezone);
    if (p.all_day) return 'All day';
    return a.time + ' until ' + b.time;
  }

  function render() {
    var p = page;
    var a = parts(p.starts_at, p.timezone);
    document.title = p.title + ' · Dayli';
    show('loading', false);
    show('page', true);
    var hero = $('hero');
    if (p.hero_image_path) {
      hero.style.backgroundImage =
        'url(' + cfg.supabaseUrl + '/storage/v1/object/public/hero/' + encodeURI(p.hero_image_path) + ')';
      hero.textContent = '';
    } else {
      hero.textContent = (p.title || '?').trim().charAt(0).toUpperCase();
    }
    $('calMonth').textContent = a.month;
    $('calDay').textContent = a.day;
    $('when').textContent = a.long + (p.all_day ? '' : ' · ' + a.time);
    $('title').textContent = p.title;
    $('host').textContent = p.host ? p.host + ' invited you' : "You're invited";
    $('time').textContent = times(p);
    if (p.location) {
      $('place').textContent = p.location;
      $('place').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.location);
    }
    show('placeRow', !!p.location);
    $('desc').textContent = p.description || '';
    show('descRow', !!p.description);
    var bits = [];
    if (p.going) bits.push(p.going + ' going');
    if (p.maybe) bits.push(p.maybe + ' maybe');
    $('count').textContent = bits.join(' · ');
    show('countCard', bits.length > 0);
    var me = p.me;
    Array.prototype.forEach.call(document.querySelectorAll('.rsvp button'), function (b) {
      b.classList.toggle('on', !!me && me.status === b.dataset.status);
    });
    $('ask').textContent = me ? 'Your answer, ' + me.name : 'Are you going?';
    show('mine', false);
    $('openApp').href = 'dayli://i/' + slug;
    $('signup').href = '/download/?from=invite';
  }

  function ics() {
    var p = page;
    var stamp = function (iso) {
      return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    };
    var esc = function (s) {
      return String(s || '').replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
    };
    var day = function (iso) {
      return new Intl.DateTimeFormat('en-CA', { timeZone: p.timezone || undefined }).format(new Date(iso)).replace(/-/g, '');
    };
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dayli//Invitation//EN', 'BEGIN:VEVENT',
      'UID:' + slug + '@daylicalendar.co.uk', 'DTSTAMP:' + stamp(new Date().toISOString())];
    if (p.all_day) {
      lines.push('DTSTART;VALUE=DATE:' + day(p.starts_at), 'DTEND;VALUE=DATE:' + day(p.ends_at));
    } else {
      lines.push('DTSTART:' + stamp(p.starts_at), 'DTEND:' + stamp(p.ends_at));
    }
    lines.push('SUMMARY:' + esc(p.title));
    if (p.location) lines.push('LOCATION:' + esc(p.location));
    lines.push('DESCRIPTION:' + esc((p.description ? p.description + '\n\n' : '') + location.href));
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return lines.join('\r\n');
  }
  function google() {
    var p = page;
    var stamp = function (iso) {
      return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    };
    var dates = stamp(p.starts_at) + '/' + stamp(p.ends_at);
    return (
      'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(p.title) +
      '&dates=' + dates + '&location=' + encodeURIComponent(p.location || '') +
      '&details=' + encodeURIComponent(location.href)
    );
  }

  function showDone() {
    var me = page.me;
    var a = parts(page.starts_at, page.timezone);
    show('page', false);
    show('done', true);
    $('doneTitle').textContent =
      me.status === 'going' ? "You're going, " + me.name.split(' ')[0] + '!'
        : me.status === 'maybe' ? 'Maybe, ' + me.name.split(' ')[0]
          : 'Thanks for letting them know';
    $('doneLine').textContent =
      (me.status === 'not_going' ? 'The host can see you can’t make it.' : 'The host can see your answer.') +
      ' ' + a.short + (page.all_day ? '' : ', ' + a.time) + (page.location ? ' · ' + page.location : '');
    var file = new Blob([ics()], { type: 'text/calendar' });
    $('addCal').href = URL.createObjectURL(file);
    $('addCal').download = (page.title || 'event').replace(/[^\w ]+/g, '').trim() + '.ics';
    $('addGoogle').href = google();
    show('addCal', me.status !== 'not_going');
    show('addGoogle', me.status !== 'not_going');
    window.scrollTo(0, 0);
  }

  function openSheet(status) {
    pending = status;
    $('sheetTitle').textContent = HEAD[status] + page.title;
    $('send').textContent = VERB[status];
    show('err', false);
    show('sheet', true);
    var s = stored();
    if (s && s.name) $('name').value = s.name;
  }
  function closeSheet() {
    show('sheet', false);
  }

  function answer(status, name) {
    $('send').disabled = true;
    return rpc('page_link_answer', { p_slug: slug, p_token: key(), p_name: name, p_status: status })
      .then(function (me) {
        var s = stored() || {};
        s.name = me.name;
        remember(s);
        var before = page.me && page.me.status;
        if (before !== me.status) {
          if (before === 'going') page.going--;
          if (before === 'maybe') page.maybe--;
          if (me.status === 'going') page.going++;
          if (me.status === 'maybe') page.maybe++;
        }
        page.me = me;
        closeSheet();
        render();
        showDone();
      })
      .catch(function () {
        $('err').textContent = "That didn't go through. Check your connection and try again.";
        show('err', true);
        if (!$('sheet').hidden) return;
        alert("That didn't go through. Check your connection and try again.");
      })
      .then(function () {
        $('send').disabled = false;
      });
  }

  Array.prototype.forEach.call(document.querySelectorAll('.rsvp button'), function (b) {
    b.addEventListener('click', function () {
      var status = b.dataset.status;
      if (page.me) answer(status, page.me.name);
      else openSheet(status);
    });
  });
  $('form').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('name').value.replace(/\s+/g, ' ').trim();
    if (!name) {
      $('name').focus();
      return;
    }
    answer(pending, name);
  });
  $('dim').addEventListener('click', closeSheet);
  $('change').addEventListener('click', function () {
    show('done', false);
    show('page', true);
    window.scrollTo(0, 0);
  });

  if (!slug || !cfg.supabaseUrl) {
    show('loading', false);
    show('missing', true);
    return;
  }
  var s = stored();
  rpc('page_link_view', { p_slug: slug, p_token: s && s.key ? s.key : null })
    .then(function (p) {
      if (!p) throw new Error('missing');
      page = p;
      page.going = Number(page.going) || 0;
      page.maybe = Number(page.maybe) || 0;
      render();
    })
    .catch(function () {
      show('loading', false);
      show('missing', true);
    });
})();
