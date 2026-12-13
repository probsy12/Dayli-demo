/* Spots a likely typo in an email address before someone pays, e.g.
 * "jo@gmial.com" -> "jo@gmail.com". Only suggests, never changes it.
 * Used by buy.js (window.dayliEmailCheck) and the order page; tested in
 * scripts/site/email-check.test.mjs. */
(function (root) {
  'use strict';
  var DOMAINS = [
    'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.co.uk', 'outlook.com', 'outlook.co.uk', 'live.com',
    'live.co.uk', 'msn.com', 'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'me.com', 'mac.com', 'aol.com',
    'btinternet.com', 'sky.com', 'virginmedia.com', 'talktalk.net', 'ntlworld.com', 'protonmail.com', 'proton.me',
  ];
  var ENDINGS = { con: 'com', cpm: 'com', cmo: 'com', ocm: 'com', vom: 'com', xom: 'com', cm: 'com', om: 'com',
    'co.uj': 'co.uk', 'co.ik': 'co.uk', 'co.um': 'co.uk', 'co.ul': 'co.uk', 'couk': 'co.uk', 'co.k': 'co.uk', 'cok': 'co.uk' };

  // Edit distance with swapped neighbours counting as one change.
  function distance(a, b) {
    var d = [];
    for (var i = 0; i <= a.length; i++) {
      d[i] = [i];
      for (var j = 1; j <= b.length; j++) {
        if (i === 0) d[i][j] = j;
        else {
          var cost = a[i - 1] === b[j - 1] ? 0 : 1;
          d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
          if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[a.length][b.length];
  }

  // Real addresses that sit close to the ones above: never "corrected".
  var KNOWN = ['email.com', 'mail.com', 'gmx.com', 'gmx.co.uk', 'ymail.com', 'hotmail.fr', 'hotmail.de', 'hotmail.es',
    'hotmail.it', 'yahoo.fr', 'yahoo.de', 'yahoo.es', 'yahoo.ie', 'live.ie', 'outlook.ie', 'aol.co.uk', 'mail.ru', 'pm.me', 'nhs.net'];

  function split(domain) {
    var i = domain.indexOf('.');
    return i < 0 ? [domain, ''] : [domain.slice(0, i), domain.slice(i + 1)];
  }

  /** A suggested address, or null when it looks fine. */
  function suggest(email) {
    var m = /^([^@\s]+)@([^@\s]+)$/.exec(String(email || '').trim().toLowerCase());
    if (!m) return null;
    var user = m[1];
    var domain = m[2].replace(/\.+$/, '');
    if (DOMAINS.indexOf(domain) >= 0 || KNOWN.indexOf(domain) >= 0) return null;
    var parts = split(domain);
    var ending = ENDINGS[parts[1]] || parts[1];
    var best = null;
    var bestD = 3;
    DOMAINS.forEach(function (d) {
      var c = split(d);
      var n = distance(parts[0], c[0]);
      // A known name with a slip in the ending ("gmail.co"), or a slip in the name.
      if (c[1] !== ending && n > 0) return;
      // Short names need a closer match: "me" and "sky" are easy to hit by chance.
      if (c[1] !== ending && best) return;
      if (n <= (c[0].length <= 4 ? 1 : 2) && n < bestD) {
        best = d;
        bestD = n;
      }
    });
    if (!best && ending !== parts[1] && parts[0]) best = parts[0] + '.' + ending;
    return best && best !== domain ? user + '@' + best : null;
  }

  var api = { suggest: suggest };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.dayliEmailCheck = api;
})(this);
