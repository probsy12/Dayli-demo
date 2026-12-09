/* What's On pages: the chips over "Everything coming up".
 *
 * The list is already in the page (scripts/site/whats-on.mjs wrote it), one
 * row per event with data-s / data-e (start and end, seconds), data-cat and
 * data-free. This shows and hides rows, with no reload:
 *   Today · This weekend · Free · one chip per kind of event.
 * The choice lives in the address, so links can open the list narrowed down:
 *   #when=weekend&type=music   or   ?when=today&free=1
 * #when=week (no chip) is today and the six days after: the weekly What's On
 * email's "See all N things on this week" opens the page with it.
 * (type takes several: type=comedy,quiz). Events that have finished since the
 * page was written are hidden either way. Plain JavaScript, no build. */
(function () {
  var all = document.getElementById('all');
  if (!all) return;
  var chips = document.getElementById('chips');
  var count = document.getElementById('count');
  var none = document.getElementById('none');
  var more = document.getElementById('more');
  var rows = [].slice.call(all.querySelectorAll('.r'));
  var days = [].slice.call(all.querySelectorAll('.day'));
  var PAGE = 60;
  var limit = PAGE;
  var weekend = {
    start: Number(all.getAttribute('data-weekend-start')) || 0,
    end: Number(all.getAttribute('data-weekend-end')) || 0,
  };
  // Friendlier names people might type or link with.
  var ALIAS = {
    food: 'food_drink',
    'food-and-drink': 'food_drink',
    arts: 'arts_theatre',
    theatre: 'arts_theatre',
    sport: 'sport_fitness',
    fitness: 'sport_fitness',
    kids: 'family',
    markets: 'market',
    quizzes: 'quiz',
    gigs: 'music',
  };
  var state = { when: '', free: false, types: [] };

  function londonDay(date) {
    try {
      // en-CA writes dates as 2026-12-05.
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/London',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date);
    } catch (e) {
      return date.toISOString().slice(0, 10);
    }
  }

  function read() {
    var q = new URLSearchParams(location.search);
    var h = new URLSearchParams(location.hash.replace(/^#/, ''));
    function get(k) {
      return h.get(k) != null ? h.get(k) : q.get(k);
    }
    var when = (get('when') || '').toLowerCase();
    state.when = when === 'today' || when === 'weekend' || when === 'week' ? when : '';
    var free = (get('free') || '').toLowerCase();
    state.free = free === '1' || free === 'true' || free === 'yes';
    state.types = (get('type') || '')
      .toLowerCase()
      .split(',')
      .map(function (t) {
        t = t.trim();
        return ALIAS[t] || t;
      })
      .filter(function (t) {
        return /^[a-z_]+$/.test(t);
      });
    return state.when || state.free || state.types.length > 0;
  }

  function write() {
    var parts = [];
    if (state.when) parts.push('when=' + state.when);
    if (state.free) parts.push('free=1');
    if (state.types.length) parts.push('type=' + state.types.join(','));
    try {
      // Drops any ?when=… the page was opened with, so the two can't disagree.
      history.replaceState(null, '', location.pathname + (parts.length ? '#' + parts.join('&') : ''));
    } catch (e) {
      /* the address stays as it is */
    }
  }

  function apply() {
    var now = Date.now() / 1000;
    var today = londonDay(new Date());
    var tomorrow = londonDay(new Date(Date.now() + 86400000));
    var weekOn = londonDay(new Date(Date.now() + 7 * 86400000));
    var shown = 0;
    var matched = 0;
    rows.forEach(function (r) {
      var s = Number(r.getAttribute('data-s'));
      var e = Number(r.getAttribute('data-e'));
      var ok = e > now;
      if (ok && state.when === 'today') ok = s <= now || londonDay(new Date(s * 1000)) === today;
      if (ok && state.when === 'weekend') ok = s < weekend.end && e > Math.max(weekend.start, now);
      if (ok && state.when === 'week') ok = londonDay(new Date(s * 1000)) < weekOn;
      if (ok && state.free) ok = r.getAttribute('data-free') === '1';
      if (ok && state.types.length) ok = state.types.indexOf(r.getAttribute('data-cat')) > -1;
      if (ok) matched++;
      r.hidden = !(ok && matched <= limit);
      if (!r.hidden) shown++;
    });
    days.forEach(function (d) {
      d.hidden = !d.querySelector('.r:not([hidden])');
      var h = d.querySelector('h3');
      var day = d.getAttribute('data-day');
      if (h && !h.getAttribute('data-label')) h.setAttribute('data-label', h.textContent);
      if (h) {
        var label = h.getAttribute('data-label');
        // A day already gone (a page written yesterday) holds what is still under way.
        h.textContent =
          day < today
            ? 'On now'
            : day === today
              ? 'Today · ' + label
              : day === tomorrow
                ? 'Tomorrow · ' + label
                : label;
      }
    });
    var filtered = state.when || state.free || state.types.length > 0;
    if (none) none.hidden = matched > 0;
    if (more) more.hidden = matched <= shown;
    if (count) {
      count.hidden = !filtered;
      count.textContent = matched === 1 ? '1 event' : matched + ' events';
      if (filtered) {
        var clear = document.createElement('button');
        clear.type = 'button';
        clear.textContent = 'Clear';
        clear.addEventListener('click', function () {
          state = { when: '', free: false, types: [] };
          limit = PAGE;
          write();
          apply();
        });
        count.appendChild(clear);
      }
    }
    if (chips) {
      [].forEach.call(chips.querySelectorAll('.chip'), function (c) {
        var on = c.hasAttribute('data-free')
          ? state.free
          : c.hasAttribute('data-when')
            ? state.when === c.getAttribute('data-when')
            : state.types.indexOf(c.getAttribute('data-type')) > -1;
        c.classList.toggle('on', on);
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
  }

  if (chips) {
    chips.hidden = false;
    chips.addEventListener('click', function (e) {
      var c = e.target.closest ? e.target.closest('.chip') : null;
      if (!c) return;
      if (c.hasAttribute('data-free')) state.free = !state.free;
      else if (c.hasAttribute('data-when')) {
        var w = c.getAttribute('data-when');
        state.when = state.when === w ? '' : w;
      } else {
        var t = c.getAttribute('data-type');
        // One kind at a time from the chips; links can ask for several.
        state.types = state.types.length === 1 && state.types[0] === t ? [] : [t];
      }
      limit = PAGE;
      write();
      apply();
    });
  }
  if (more) {
    more.addEventListener('click', function () {
      limit += 120;
      apply();
    });
  }
  // "See all" on a shelf is a link to #when=…&type=… on this same page.
  window.addEventListener('hashchange', function () {
    var h = location.hash.replace(/^#/, '');
    if (h && h.indexOf('=') === -1) return; // an ordinary #anchor
    read();
    limit = PAGE;
    apply();
    all.scrollIntoView();
  });

  var opened = read();
  apply();
  if (opened) all.scrollIntoView();
})();
