/* "Is this your venue?" for organisers who come from Dayli's outreach email.
 * The email links to a venue's or event's page with ?claim on the end. That
 * visit (and the rest of it, in the same tab) shows a box near the top with a
 * button to claim the page in Dayli HQ. Everyone else sees the page as it is,
 * with only the small "Claim it" in the venue page's footer.
 * Loaded by web/v/index.html and web/e/index.html. Plain JavaScript. */
(function () {
  'use strict';
  var KEY = 'dayli-claim-visit';
  var CLAIM = 'https://daylihq.co.uk/app/#/claim-page/';
  var on = false;
  try {
    if (/[?&]claim(=|&|$)/.test(location.search)) sessionStorage.setItem(KEY, '1');
    on = sessionStorage.getItem(KEY) === '1';
  } catch (e) {
    on = /[?&]claim(=|&|$)/.test(location.search);
  }
  if (!on) return;

  function meta(name) {
    var m = document.querySelector('meta[name="' + name + '"]');
    return m ? m.getAttribute('content') || '' : '';
  }
  var SLUG = /^[a-z0-9][a-z0-9-]*$/;

  function box(slug, name, isEvent) {
    var wrap = document.createElement('aside');
    wrap.className = 'claim-box';
    wrap.setAttribute('aria-label', 'Claim this page');
    var h = document.createElement('b');
    h.textContent = isEvent ? 'Is this your event?' : 'Is this your venue?';
    var p = document.createElement('p');
    p.textContent =
      'Run ' + (name || 'this page') + '’s page on Dayli for free: check and change the details, add your other events and sell tickets.';
    var a = document.createElement('a');
    // Hand a marketing ref on to Dayli HQ (another site, so its own storage).
    var ref = window.dayliRef ? window.dayliRef() : null;
    a.href = ref
      ? CLAIM.replace('/app/#', '/app/?ref=' + encodeURIComponent(ref) + '#') + encodeURIComponent(slug)
      : CLAIM + encodeURIComponent(slug);
    a.textContent = 'Claim it, free';
    var no = document.createElement('button');
    no.type = 'button';
    no.textContent = 'Not now';
    no.addEventListener('click', function () {
      wrap.remove();
      try {
        sessionStorage.removeItem(KEY);
      } catch (e) {
        /* nothing kept */
      }
    });
    var row = document.createElement('div');
    row.appendChild(a);
    row.appendChild(no);
    wrap.appendChild(h);
    wrap.appendChild(p);
    wrap.appendChild(row);
    return wrap;
  }

  function style() {
    var s = document.createElement('style');
    s.textContent =
      '.claim-box{background:#fff;color:#1c1a17;border:2px solid #2f6b4f;border-radius:18px;padding:16px;margin:16px 0;' +
      'font:15px/1.45 -apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.12)}' +
      '.claim-box b{display:block;font-size:18px;margin-bottom:4px}.claim-box p{margin:0 0 12px;color:#3d3a34}' +
      '.claim-box div{display:flex;gap:12px;align-items:center;flex-wrap:wrap}' +
      '.claim-box a{background:#2f6b4f;color:#fff;border-radius:999px;padding:12px 20px;font-weight:700;text-decoration:none}' +
      '.claim-box button{background:none;border:0;color:#6f6a60;font-weight:600;font-size:15px;font-family:inherit;cursor:pointer;padding:8px}';
    document.head.appendChild(s);
  }

  function place() {
    // A venue page nobody has claimed yet: its footer has the claim link.
    var page = document.getElementById('page');
    var footLink = document.querySelector('a[href*="#/claim-page/"]');
    if (page && page.getAttribute('data-slug')) {
      if (!footLink) return; // already claimed
      var slug = page.getAttribute('data-slug');
      var nameEl = page.querySelector('h1');
      var b = box(slug, nameEl ? nameEl.textContent : '', false);
      var cta = page.querySelector('.cta');
      if (cta) cta.parentNode.insertBefore(b, cta.nextSibling);
      else page.insertBefore(b, page.firstChild);
      style();
      return;
    }
    // An event one of Dayli's guides lists for a venue.
    var by = document.getElementById('by');
    var slugE = meta('dayli:page-slug');
    if (!by || by.getAttribute('data-listed') !== '1' || !SLUG.test(slugE)) return;
    var b2 = box(slugE, meta('dayli:page-name'), true);
    var hero = document.getElementById('hero-wrap');
    var anchor = hero && hero.parentNode ? hero : by;
    anchor.parentNode.insertBefore(b2, anchor.nextSibling);
    style();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', place);
  else place();
})();
