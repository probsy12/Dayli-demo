/* Buying Dayli tickets on the event's web page, without the app or an
 * account: pick tickets, then a name and an email, then Stripe's checkout
 * (or straight to the order page for free tickets). The booking fee is shown
 * from the start, with what it would be in the app. Tickets come by email
 * (supabase/functions/ticket-checkout, guest mode). Plain browser JavaScript.
 * event.js calls window.dayliBuy(event, rpc, toast) once the event is shown. */
(function () {
  var cfg = window.DAYLI_CONFIG || {};

  function money(pence, currency) {
    try {
      return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'GBP' }).format(
        pence / 100,
      );
    } catch (e) {
      return '£' + (pence / 100).toFixed(2);
    }
  }
  function fee(sub, percent, fixed) {
    return sub > 0 ? Math.round((sub * Number(percent)) / 100) + Number(fixed) : 0;
  }
  function h(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'on') n.addEventListener('click', attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) {
      if (c) n.appendChild(c);
    });
    return n;
  }
  var ERRORS = {
    sold_out: 'Sorry, there aren’t enough of those tickets left.',
    not_on_sale: 'These tickets aren’t on sale right now.',
    too_many: 'That’s more than one order can have.',
    rate_limited: 'Too many tries. Please wait a while and try again.',
    bad_email: 'Please check your email address.',
    bad_name: 'Please add the name for the tickets.',
    stripe_not_configured: 'This organiser can’t take payments yet.',
  };

  window.dayliBuy = function (ev, rpc, toast) {
    var box = document.getElementById('buy');
    if (!box) return;
    rpc('event_ticket_types_web', { p_event: ev.id })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (info) {
        if (!info || !info.on_sale) return;
        // Tickets with a code or a price of your choosing are bought in the app.
        var types = (info.types || []).filter(function (t) {
          return !t.with_code && !t.pay_what_you_like;
        });
        if (!types.length) return;
        start(ev, info, types, box, toast);
      })
      .catch(function () {});
  };

  function start(ev, info, types, box, toast) {
    var qty = {};
    var currency = ev.currency || 'GBP';
    var absorbed = Boolean(info.fee_absorbed);
    var step = 'pick';
    var details = { name: '', email: '', marketing: false };
    var busy = false;
    var error = '';

    function subtotal() {
      return types.reduce(function (n, t) {
        return n + (qty[t.id] || 0) * t.price_pence;
      }, 0);
    }
    function count() {
      return types.reduce(function (n, t) {
        return n + (qty[t.id] || 0);
      }, 0);
    }
    function webFee(sub) {
      return absorbed ? 0 : fee(sub, info.web_fee_percent, info.web_fee_fixed_pence);
    }
    function appFee(sub) {
      return absorbed ? 0 : fee(sub, info.fee_percent, info.fee_fixed_pence);
    }

    function stepper(t) {
      var n = qty[t.id] || 0;
      var max = Math.min(t.max_per_order || 10, t.left == null ? 50 : t.left);
      var open = t.on_sale && max > 0;
      var q = h('div', { class: 'qty' });
      var minus = h('button', { type: 'button', 'aria-label': 'One fewer ' + t.name, text: '−' });
      var plus = h('button', { type: 'button', class: 'plus', 'aria-label': 'One more ' + t.name, text: '+' });
      minus.disabled = n <= 0;
      plus.disabled = !open || n >= max;
      minus.addEventListener('click', function () {
        qty[t.id] = Math.max(0, n - 1);
        error = '';
        render();
      });
      plus.addEventListener('click', function () {
        qty[t.id] = Math.min(max, n + 1);
        error = '';
        render();
      });
      q.appendChild(minus);
      q.appendChild(h('span', { text: String(n) }));
      q.appendChild(plus);
      return q;
    }

    function label(t) {
      if (t.left === 0) return 'Sold out';
      if (!t.on_sale) {
        if (t.sales_start && new Date(t.sales_start) > new Date()) {
          return 'On sale ' + new Date(t.sales_start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        }
        return 'Not on sale';
      }
      return t.price_pence === 0 ? 'Free' : money(t.price_pence, currency) + ' each';
    }

    function pick() {
      var sub = subtotal();
      var web = webFee(sub);
      var app = appFee(sub);
      var kids = [h('h2', { text: 'Tickets' })];
      if (info.test) kids.push(h('div', { class: 'note', text: 'Test sale: no money is taken.' }));
      types.forEach(function (t) {
        kids.push(
          h('div', { class: 'tt' }, [
            h('div', {}, [h('b', { text: t.name }), h('small', { text: label(t) })]),
            stepper(t),
          ]),
        );
      });
      if (!absorbed && (Number(info.web_fee_percent) > 0 || Number(info.web_fee_fixed_pence) > 0)) {
        kids.push(
          h('div', {
            class: 'note good',
            text:
              sub > 0
                ? 'Booking fee ' +
                  money(web, currency) +
                  ' on the web, ' +
                  money(app, currency) +
                  ' in the Dayli app' +
                  (web > app ? ': save ' + money(web - app, currency) + ' with the app.' : '.')
                : 'Booking fee on the web: ' +
                  Number(info.web_fee_percent) +
                  '% + ' +
                  Number(info.web_fee_fixed_pence) +
                  'p per order (' +
                  Number(info.fee_percent) +
                  '% + ' +
                  Number(info.fee_fixed_pence) +
                  'p in the Dayli app).',
          }),
        );
      }
      // On a phone, people with Dayli can buy there instead (a lower booking fee).
      var phone = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      if (phone && !absorbed && (Number(info.fee_percent) < Number(info.web_fee_percent) || Number(info.fee_fixed_pence) < Number(info.web_fee_fixed_pence))) {
        var inApp = h('a', {
          class: 'btn app-buy',
          href: 'dayli://public-events/' + encodeURIComponent(ev.id),
          text: sub > 0 && web > app ? 'Got Dayli? Buy in the app and save ' + money(web - app, currency) : 'Got Dayli? Buy in the app for a lower booking fee',
        });
        inApp.addEventListener('click', function () {
          // Without the app nothing opens: say so, and offer it.
          setTimeout(function () {
            if (!document.hidden) {
              toast('Don’t have Dayli yet? Get the app, or carry on here.');
              inApp.textContent = 'Get the Dayli app';
              inApp.href = cfg.appStoreUrl || '../';
            }
          }, 1500);
        });
        kids.push(inApp);
      }
      var n = count();
      kids.push(
        h('div', { class: 'sum' }, [
          h('span', {
            text: n ? n + (n === 1 ? ' ticket' : ' tickets') + (web ? ', booking fee included' : '') : 'Choose your tickets',
          }),
          h('b', { text: n ? money(sub + web, currency) : '' }),
        ]),
      );
      var go = h('button', { type: 'button', class: 'btn primary', text: 'Continue' });
      go.disabled = !n;
      go.addEventListener('click', function () {
        step = 'details';
        render();
      });
      kids.push(go);
      kids.push(h('div', { class: 'small', text: 'No account needed · tickets by email' }));
      return kids;
    }

    function input(id, labelText, type, key, auto) {
      var i = h('input', { id: id, type: type, autocomplete: auto });
      i.value = details[key];
      i.addEventListener('input', function () {
        details[key] = i.value;
      });
      return h('div', { class: 'field' }, [h('label', { for: id, text: labelText }), i]);
    }

    function form() {
      var sub = subtotal();
      var web = webFee(sub);
      var app = appFee(sub);
      var kids = [
        h('h2', { text: 'Your details' }),
        h('p', { class: 'muted', text: 'We’ll email your tickets. No account or password needed.' }),
        input('buy-name', 'Name for the tickets', 'text', 'name', 'name'),
        input('buy-email', 'Email', 'email', 'email', 'email'),
      ];
      var box2 = h('input', { type: 'checkbox', id: 'buy-news' });
      box2.checked = details.marketing;
      box2.addEventListener('change', function () {
        details.marketing = box2.checked;
      });
      kids.push(
        h('label', { class: 'check', for: 'buy-news' }, [
          box2,
          h('span', { text: 'Send me Dayli news and events near me (optional)' }),
        ]),
      );
      var lines = h('div', { class: 'lines' });
      types.forEach(function (t) {
        if (qty[t.id]) {
          lines.appendChild(
            h('div', {}, [
              h('span', { text: qty[t.id] + ' × ' + t.name }),
              h('span', { text: money(qty[t.id] * t.price_pence, currency) }),
            ]),
          );
        }
      });
      if (web) {
        lines.appendChild(
          h('div', { class: 'muted' }, [h('span', { text: 'Booking fee (web)' }), h('span', { text: money(web, currency) })]),
        );
      }
      lines.appendChild(h('div', {}, [h('b', { text: 'Total' }), h('b', { text: money(sub + web, currency) })]));
      if (web > app) {
        var getApp = h('a', { href: cfg.appStoreUrl || '../download/', text: 'Get the app' });
        lines.appendChild(
          h('div', { class: 'muted' }, [h('span', { text: 'In the Dayli app: ' + money(sub + app, currency) }), getApp]),
        );
      }
      kids.push(lines);
      if (error) kids.push(h('div', { class: 'err', role: 'alert', text: error }));
      var pay = h('button', {
        type: 'button',
        class: 'btn primary',
        text: busy ? 'One moment…' : sub > 0 && !info.test ? 'Pay ' + money(sub + web, currency) : 'Get tickets',
      });
      pay.disabled = busy;
      pay.addEventListener('click', submit);
      kids.push(pay);
      kids.push(
        h('div', {
          class: 'small',
          text:
            sub > 0 && !info.test
              ? 'Card, Apple Pay or Google Pay on the next page (Stripe). Refunds follow the organiser’s policy.'
              : 'Your tickets come by email straight away.',
        }),
      );
      var back = h('button', { type: 'button', class: 'linkish', text: '← Change tickets' });
      back.addEventListener('click', function () {
        step = 'pick';
        error = '';
        render();
      });
      kids.push(h('p', { style: 'text-align:center;margin:10px 0 0' }, [back]));
      kids.push(
        h('p', {
          class: 'small',
          text: 'Tickets are sold by the organiser through Dayli. By continuing you agree to Dayli’s terms and privacy policy.',
        }),
      );
      return kids;
    }

    function submit() {
      details.name = details.name.trim();
      details.email = details.email.trim();
      if (!details.name) {
        error = ERRORS.bad_name;
        return render();
      }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(details.email)) {
        error = ERRORS.bad_email;
        return render();
      }
      busy = true;
      error = '';
      render();
      var items = {};
      types.forEach(function (t) {
        if (qty[t.id]) items[t.id] = qty[t.id];
      });
      fetch(cfg.supabaseUrl + '/functions/v1/ticket-checkout', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          apikey: cfg.supabaseAnonKey,
          authorization: 'Bearer ' + cfg.supabaseAnonKey,
        },
        body: JSON.stringify({
          event_id: ev.id,
          items: items,
          guest: { name: details.name, email: details.email, marketing: details.marketing },
        }),
      })
        .then(function (r) {
          return r.json().then(function (j) {
            return { ok: r.ok, body: j };
          });
        })
        .then(function (res) {
          if (res.ok && res.body && res.body.url) {
            location.href = res.body.url;
            return;
          }
          busy = false;
          error = (res.body && ERRORS[res.body.error]) || 'Something went wrong. Please try again.';
          render();
        })
        .catch(function () {
          busy = false;
          error = 'Couldn’t reach Dayli. Check your connection and try again.';
          render();
        });
    }

    function render() {
      box.textContent = '';
      (step === 'pick' ? pick() : form()).forEach(function (n) {
        box.appendChild(n);
      });
      box.hidden = false;
    }
    render();
    // The page's own "Get tickets" button (an outside link) isn't needed.
    var outside = document.getElementById('tickets');
    if (outside) outside.hidden = true;
    void toast;
  }
})();
