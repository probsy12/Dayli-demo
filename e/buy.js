/* Buying Dayli tickets on the event's web page, without the app or an
 * account: pick tickets, then a name and an email, then Stripe's checkout
 * (or straight to the order page for free tickets). The booking fee shows in
 * pounds once tickets are chosen, with the app's lower fee as a quiet line.
 * Tickets come by email (supabase/functions/ticket-checkout, guest mode). Plain browser JavaScript.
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
    typo: 'Is your email right? Tap the suggestion above, or press again to keep it as it is.',
    bad_name: 'Please add the name for the tickets.',
    stripe_not_configured: 'This organiser can’t take payments yet.',
  };

  // The bar pinned at the bottom: the price, the date (event.js), Get tickets.
  window.dayliShowBar = function (price) {
    var bar = document.getElementById('getbar');
    if (!bar) return;
    document.getElementById('getbar-price').textContent = price;
    bar.hidden = false;
    document.body.classList.add('has-bar');
  };

  // The sheet that slides up from the bottom with the tickets.
  var sheet = document.getElementById('sheet');
  var lastFocus = null;
  function openSheet() {
    if (!sheet || !sheet.hidden) return;
    lastFocus = document.activeElement;
    sheet.hidden = false;
    document.body.classList.add('sheet-open');
    // Let it draw once off-screen, then slide in.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        sheet.classList.add('open');
        sheet.querySelector('.sheet').focus();
      });
    });
  }
  function closeSheet() {
    if (!sheet || sheet.hidden) return;
    sheet.classList.remove('open');
    document.body.classList.remove('sheet-open');
    setTimeout(function () {
      sheet.hidden = true;
    }, 280);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  if (sheet) {
    Array.prototype.forEach.call(sheet.querySelectorAll('[data-close]'), function (b) {
      b.addEventListener('click', closeSheet);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeSheet();
    });
  }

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
        start(ev, info, types, box, toast, rpc);
      })
      .catch(function () {});
  };

  // "Free", "£12" or "From £12" (before the booking fee), as the bar shows it.
  function barPrice(types, currency) {
    var open = types.filter(function (t) {
      return t.on_sale && t.left !== 0;
    });
    var list = open.length ? open : types;
    var prices = list.map(function (t) {
      return t.price_pence;
    });
    if (!open.length) return 'Sold out';
    // The lowest paid price: a free driver's ticket doesn't make it "From £0".
    var paid = prices.filter(function (p) {
      return p > 0;
    });
    if (!paid.length) return 'Free';
    var low = Math.min.apply(null, paid);
    var amount = money(low, currency).replace(/\.00$/, '');
    var many = prices.some(function (p) {
      return p !== low;
    });
    return many ? 'From ' + amount : amount;
  }

  // "1 Jan": the last day of a sale that ends at midnight is the day before.
  function lastDay(iso) {
    var d = new Date(new Date(iso).getTime() - 60000);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' });
  }

  // The Tickets box on the page: each ticket, its price and until when; the
  // cheapest one on sale picked out. Any of them opens the sheet.
  function showTickets(types, currency, open) {
    var tix = document.getElementById('tix');
    var list = document.getElementById('tix-list');
    if (!tix || !list) return;
    list.textContent = '';
    var onSale = types.filter(function (t) {
      return t.on_sale && t.left !== 0;
    });
    var best = onSale.slice().sort(function (a, b) {
      return a.price_pence - b.price_pence;
    })[0];
    types.forEach(function (t) {
      var sold = t.left === 0;
      var soon = !t.on_sale && t.sales_start && new Date(t.sales_start) > new Date();
      var sub = sold
        ? 'Sold out'
        : soon
          ? 'On sale from ' + new Date(t.sales_start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
          : !t.on_sale
            ? 'Not on sale'
            : t.sales_end
              ? 'Until ' + lastDay(t.sales_end)
              : t.left != null && t.left <= 20
                ? t.left + ' left'
                : '';
      var row = h('button', { type: 'button', class: 'opt' + (t === best ? ' best' : '') + (t.on_sale && !sold ? '' : ' off') }, [
        h('div', {}, [h('b', { text: t.name }), t.description ? h('small', { text: t.description }) : null, sub ? h('small', { text: sub }) : null]),
        h('span', { class: 'pr', text: t.price_pence === 0 ? 'Free' : money(t.price_pence, currency).replace(/\.00$/, '') }),
      ]);
      if (t.on_sale && !sold) row.addEventListener('click', open);
      else row.disabled = true;
      list.appendChild(row);
    });
    var cta = document.getElementById('tix-cta');
    if (cta) {
      cta.removeAttribute('target');
      cta.removeAttribute('rel');
      cta.setAttribute('href', '#buy');
      cta.setAttribute('aria-haspopup', 'dialog');
      cta.textContent = onSale.length ? 'Get tickets' : 'Sold out';
      cta.hidden = !onSale.length;
      cta.addEventListener('click', function (e) {
        e.preventDefault();
        open();
      });
    }
    var note = document.getElementById('tix-note');
    if (note) note.textContent = onSale.length ? 'Secure checkout · Tickets come by email' : '';
    // The bar says when the best price ends: "Early bird · until 1 Jan".
    var barWhen = document.getElementById('getbar-when');
    if (barWhen && best && best.sales_end) barWhen.textContent = best.name + ' · until ' + lastDay(best.sales_end);
    tix.hidden = false;
  }

  function start(ev, info, types, box, toast, rpc) {
    // Counted to see where buyers stop (opening the sheet, Continue); never who.
    function record(stepName) {
      try {
        rpc('record_ticket_step', { p_event_id: ev.id, p_step: stepName, p_source: 'web' }).catch(function () {});
      } catch (e) {
        /* fire and forget */
      }
    }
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
      var kids = [];
      if (info.test) kids.push(h('div', { class: 'note', text: 'Test sale: no money is taken.' }));
      var list = h('div', { class: 'types' });
      kids.push(list);
      types.forEach(function (t) {
        list.appendChild(
          h('div', { class: 'tt' }, [
            h('div', {}, [h('b', { text: t.name }), h('small', { text: label(t) })]),
            stepper(t),
          ]),
        );
      });
      var n = count();
      // Before any tickets are chosen, just say a booking fee is added. Once
      // they are, it shows in pounds in the total: no percentages to work out.
      var paidTypes = types.some(function (t) {
        return t.price_pence > 0;
      });
      if (!n && paidTypes && !absorbed && (Number(info.web_fee_percent) > 0 || Number(info.web_fee_fixed_pence) > 0)) {
        kids.push(h('div', { class: 'small fee-hint', text: 'Plus a booking fee, shown before you pay.' }));
      }
      if (n) {
        var lines = h('div', { class: 'lines' });
        lines.appendChild(
          h('div', {}, [h('span', { text: n + (n === 1 ? ' ticket' : ' tickets') }), h('span', { text: money(sub, currency) })]),
        );
        if (web) {
          lines.appendChild(
            h('div', { class: 'muted' }, [h('span', { text: 'Booking fee' }), h('span', { text: money(web, currency) })]),
          );
        }
        kids.push(lines);
      }
      var foot = h('div', { class: 'pay-foot' });
      kids.push(foot);
      foot.appendChild(
        h('div', { class: 'sum' }, [
          h('span', { text: n ? 'Total' : 'Choose your tickets' }),
          h('b', { text: n ? money(sub + web, currency) : '' }),
        ]),
      );
      var go = h('button', { type: 'button', class: 'btn primary', text: 'Continue' });
      go.disabled = !n;
      go.addEventListener('click', function () {
        step = 'details';
        record('continue');
        render();
        sheet.querySelector('.sheet').scrollTop = 0;
      });
      foot.appendChild(go);
      // On a phone, people who already have Dayli can buy there for less: one
      // quiet line under Continue, once there's a fee to compare.
      var phone = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      if (n && phone && web > app) {
        var inApp = h('a', { href: 'dayli://public-events/' + encodeURIComponent(ev.id), text: 'Buy there' });
        inApp.addEventListener('click', function () {
          // Without the app nothing opens: say so, and offer it.
          setTimeout(function () {
            if (!document.hidden) {
              toast('Don’t have Dayli yet? Get the app, or carry on here.');
              inApp.textContent = 'Get the app';
              inApp.href = cfg.appStoreUrl || '../';
            }
          }, 1500);
        });
        foot.appendChild(
          h('div', { class: 'small' }, [
            document.createTextNode('Have the Dayli app? '),
            inApp,
            document.createTextNode(' for a ' + money(app, currency) + ' fee.'),
          ]),
        );
      }
      foot.appendChild(h('div', { class: 'small', text: 'No account needed · tickets by email' }));
      return kids;
    }

    function input(id, labelText, type, key, auto, onInput) {
      var i = h('input', { id: id, type: type, autocomplete: auto });
      i.value = details[key];
      i.addEventListener('input', function () {
        details[key] = i.value;
        if (onInput) onInput();
      });
      return h('div', { class: 'field' }, [h('label', { for: id, text: labelText }), i]);
    }

    // Under the email box: where the tickets go, or "Did you mean …?" for a likely typo.
    var hint = h('div', { class: 'email-hint', 'aria-live': 'polite' });
    var checkedEmail = '';
    function typo() {
      var check = window.dayliEmailCheck;
      return check ? check.suggest(details.email) : null;
    }
    function showHint() {
      hint.textContent = '';
      var email = details.email.trim();
      var better = typo();
      if (better) {
        var use = h('button', { type: 'button', class: 'linkish', text: better });
        use.addEventListener('click', function () {
          details.email = better;
          var box = document.getElementById('buy-email');
          if (box) box.value = better;
          if (error === ERRORS.typo) error = '';
          render();
        });
        hint.className = 'email-hint warn';
        hint.appendChild(document.createTextNode('Did you mean '));
        hint.appendChild(use);
        hint.appendChild(document.createTextNode('?'));
      } else if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        hint.className = 'email-hint';
        hint.appendChild(document.createTextNode('Tickets go to '));
        hint.appendChild(h('b', { text: email }));
      }
    }

    function form() {
      var sub = subtotal();
      var web = webFee(sub);
      var app = appFee(sub);
      var kids = [
        h('h2', { text: 'Your details' }),
        h('p', { class: 'muted', text: 'We’ll email your tickets. No account or password needed.' }),
        input('buy-name', 'Name for the tickets', 'text', 'name', 'name'),
        input('buy-email', 'Email', 'email', 'email', 'email', showHint),
        hint,
      ];
      showHint();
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
      // A likely typo: stop once so they can look. Pressing again keeps what they typed.
      if (typo() && checkedEmail !== details.email) {
        checkedEmail = details.email;
        error = ERRORS.typo;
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
      box.classList.toggle('picking', step === 'pick');
      (step === 'pick' ? pick() : form()).forEach(function (n) {
        box.appendChild(n);
      });
    }
    render();

    // The bar's Get tickets opens the sheet here (not an outside link, if
    // the event has one too).
    var old = document.getElementById('tickets');
    if (old) {
      var btn = old.cloneNode(true);
      btn.removeAttribute('target');
      btn.removeAttribute('rel');
      btn.removeAttribute('aria-label');
      btn.setAttribute('href', '#buy');
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.textContent = 'Get tickets';
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        if (sheet && sheet.hidden) record('sheet');
        openSheet();
      });
      old.parentNode.replaceChild(btn, old);
    }
    // Sold on Dayli: no "you'll leave Dayli" line.
    var note = document.getElementById('getbar-note');
    if (note) note.hidden = true;
    window.dayliShowBar(barPrice(types, currency));
    showTickets(types, currency, function () {
      if (sheet && sheet.hidden) record('sheet');
      openSheet();
    });
    void toast;
  }
})();
