// Marketing links: ?ref=<channel>-<variant>-<code>, e.g. clubs-awards-k7q2.
// Keeps the ref for 30 days (the app saves it on a new account after sign-up)
// and counts one visit per ref per browser tab session. Needs config.js first
// to count the visit; keeping the ref works without it.
(function () {
  // At least two parts: a bare code (no dash) is an organiser's referral
  // code, which Dayli HQ handles itself.
  var RE = /^[a-z0-9]{1,20}(-[a-z0-9]{1,20}){1,2}$/;
  var KEY = 'dayli-ref';
  function clean(v) {
    v = String(v || '').trim().toLowerCase();
    return RE.test(v) ? v : null;
  }
  var r = null;
  try {
    r = clean(new URLSearchParams(location.search).get('ref'));
  } catch (e) {}
  if (r) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ r: r, t: Date.now() }));
    } catch (e) {}
    var cfg = window.DAYLI_CONFIG;
    var seen = null;
    try {
      seen = sessionStorage.getItem(KEY + '-v-' + r);
      sessionStorage.setItem(KEY + '-v-' + r, '1');
    } catch (e) {}
    if (!seen && cfg && cfg.supabaseUrl && window.fetch) {
      fetch(cfg.supabaseUrl + '/rest/v1/rpc/ref_visit', {
        method: 'POST',
        headers: {
          apikey: cfg.supabaseAnonKey,
          Authorization: 'Bearer ' + cfg.supabaseAnonKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_ref: r }),
        keepalive: true,
      }).catch(function () {});
    }
  }
  // The kept ref (or null), for links that hand it on to Dayli HQ.
  window.dayliRef = function () {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!v || typeof v.t !== 'number' || Date.now() - v.t > 30 * 864e5) return null;
      return clean(v.r);
    } catch (e) {
      return null;
    }
  };
})();
