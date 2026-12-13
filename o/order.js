/* A ticket order bought on the web without an account: the private link in
 * the tickets email (daylicalendar.co.uk/o/?k=<token>). Shows the tickets'
 * QR codes, adds the event to a calendar, cancels free tickets (paid ones
 * are refunded by the organiser), and points to the app. Just after paying,
 * it waits a moment for the payment to be confirmed. A buyer who typed the
 * wrong email can change it here: the tickets are emailed to the new address
 * and this page gets a new link (ticket-resend, guest_order_email_change).
 * Plain browser JavaScript. */
(function () {
  var cfg = window.DAYLI_CONFIG || {};
  var params = new URLSearchParams(location.search);
  var token = (params.get('k') || '').trim();
  var justPaid = params.get('paid') === '1';
  var tries = 0;

  function el(id) {
    return document.getElementById(id);
  }
  function h(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) {
      if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return n;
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
    }).then(function (r) {
      return r.ok ? r.json() : null;
    });
  }
  function money(pence, currency) {
    try {
      return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'GBP' }).format(pence / 100);
    } catch (e) {
      return '£' + (pence / 100).toFixed(2);
    }
  }
  function when(ev) {
    var tz = ev.timezone || 'Europe/London';
    try {
      return new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: tz,
      }).format(new Date(ev.starts_at));
    } catch (e) {
      return new Date(ev.starts_at).toLocaleString('en-GB');
    }
  }
  function qrSvg(code) {
    var q = window.qrcode(0, 'M');
    q.addData(code);
    q.make();
    var wrap = h('div', { class: 'qr' });
    wrap.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    return wrap;
  }
  function ics(o) {
    var stamp = function (iso) {
      return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    };
    var esc = function (s) {
      return String(s || '').replace(/([\;,])/g, '\\$1').replace(/\n/g, '\\n');
    };
    var ev = o.event;
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Dayli//Tickets//EN',
      'BEGIN:VEVENT',
      'UID:ticket-' + o.id + '@daylicalendar.co.uk',
      'DTSTAMP:' + stamp(new Date().toISOString()),
      'DTSTART:' + stamp(ev.starts_at),
      'DTEND:' + stamp(ev.ends_at),
      'SUMMARY:' + esc(ev.title),
      'LOCATION:' + esc([ev.venue_name, ev.address].filter(Boolean).join(', ')),
      'DESCRIPTION:' + esc('Your tickets: ' + location.href.split('&')[0]),
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar' });
  }

  function render(o) {
    el('loading').hidden = true;
    var box = el('order');
    box.textContent = '';
    var refunded = o.status === 'refunded';
    var valid = o.tickets.filter(function (t) {
      return t.status !== 'refunded';
    });
    box.appendChild(h('div', { class: 'ok', text: refunded ? '×' : '✓' }));
    box.appendChild(h('h1', { text: refunded ? 'Tickets cancelled' : 'You’re going' }));
    box.appendChild(
      h('p', { class: 'muted center' }, [
        o.event.title + ' · ' + when(o.event),
        h('br'),
        (o.event.venue_name || o.event.address || '') + (o.name ? ' · ' + o.name : ''),
      ]),
    );
    if (o.email && !refunded) box.appendChild(emailCard(o));
    if (o.event.status === 'cancelled') {
      box.appendChild(
        h('div', { class: 'card center', text: 'This event has been cancelled. Paid tickets are refunded to your card.' }),
      );
    }
    valid.forEach(function (t, i) {
      var used = t.status === 'used';
      box.appendChild(
        h('div', { class: 'card ticket' + (used ? ' used' : '') }, [
          qrSvg(t.code),
          h('div', {}, [
            h('b', { text: t.type }),
            h('br'),
            'Ticket ' + (i + 1) + ' of ' + valid.length,
            h('br'),
            h('span', { class: 'muted small', text: used ? 'Already scanned' : 'Code ' + t.code }),
          ]),
        ]),
      );
    });
    if (!refunded) {
      var cal = h('a', { class: 'btn', href: '#', text: 'Add to calendar' });
      cal.addEventListener('click', function (e) {
        e.preventDefault();
        var a = h('a', { href: URL.createObjectURL(ics(o)), download: 'event.ics' });
        document.body.appendChild(a);
        a.click();
        a.remove();
      });
      var page = h('a', { class: 'btn', href: '../e/' + encodeURIComponent(o.event.slug), text: 'Event details' });
      box.appendChild(h('div', { class: 'btns' }, [cal, page]));
    }
    box.appendChild(
      h('a', { class: 'nudge', href: cfg.appStoreUrl || '../download/' }, [
        h('div', { class: 'ic', text: 'D' }),
        h('div', {}, [
          h('b', { text: 'Get the Dayli app' }),
          h('small', {
            text:
              'Sign up with ' + (o.email || 'the same email') + ' and these tickets are waiting for you, with friends going and a lower booking fee next time.',
          }),
        ]),
      ]),
    );
    box.appendChild(
      h('p', {
        class: 'muted center small',
        text: o.free
          ? 'Free tickets.'
          : (refunded ? 'Refunded ' + money(o.refunded_pence, o.currency) + '. ' : '') +
            'Paid ' +
            money(o.total_pence, o.currency) +
            (o.fee_pence > 0 && !o.fee_absorbed ? ' (incl. ' + money(o.fee_pence, o.currency) + ' booking fee)' : '') +
            '. Sold by ' +
            o.organiser.name +
            ' through Dayli.',
      }),
    );
    if (!refunded && o.event.status !== 'cancelled') {
      var cancel = h('button', { class: 'cancel', type: 'button', text: 'Cancel tickets' });
      cancel.addEventListener('click', function () {
        if (!confirm(o.free ? 'Cancel these tickets?' : 'Ask about cancelling these tickets?')) return;
        rpc('guest_order_cancel', { p_token: token }).then(function (r) {
          if (r === 'cancelled') return load();
          var who = o.organiser.website
            ? o.organiser.website
            : o.organiser.instagram
              ? 'https://instagram.com/' + String(o.organiser.instagram).replace(/^@/, '')
              : null;
          alert(
            'Paid tickets are refunded by the organiser, under their refund policy. ' +
              (who ? 'Contact ' + o.organiser.name + ' through ' + who + '.' : 'Contact ' + o.organiser.name + '.'),
          );
        });
      });
      box.appendChild(cancel);
      box.appendChild(h('p', { class: 'muted center small', text: 'Refunds follow the organiser’s policy.' }));
    }
    box.hidden = false;
  }

  // Where the tickets were emailed, and a way to put a wrong address right.
  var notice = '';
  function emailCard(o) {
    var card = h('div', { class: 'card email' });
    var check = window.dayliEmailCheck;
    var better = check ? check.suggest(o.email) : null;
    function show() {
      card.textContent = '';
      if (notice) card.appendChild(h('p', { class: 'ok-note', text: notice }));
      card.appendChild(
        h('p', { class: 'small' }, [
          'Tickets emailed to ',
          h('b', { text: o.email }),
          better ? h('span', { class: 'warn', text: ' (did you mean ' + better + '?)' }) : null,
        ]),
      );
      var open = h('button', { type: 'button', class: 'linkish', text: 'Wrong email? Change it' });
      open.addEventListener('click', edit);
      card.appendChild(open);
    }
    function edit() {
      card.textContent = '';
      var label = h('label', { for: 'new-email', text: 'Your email' });
      var field = h('input', { id: 'new-email', type: 'email', autocomplete: 'email' });
      field.value = better || o.email;
      var msg = h('p', { class: 'small warn', role: 'alert' });
      var save = h('button', { type: 'button', class: 'btn primary', text: 'Send my tickets there' });
      var cancel = h('button', { type: 'button', class: 'btn', text: 'Cancel' });
      cancel.addEventListener('click', show);
      save.addEventListener('click', function () {
        var email = field.value.trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
          msg.textContent = 'Please check the email address.';
          return;
        }
        save.disabled = true;
        save.textContent = 'Sending…';
        msg.textContent = '';
        changeEmail(email).then(function (r) {
          if (r && r.token) {
            token = r.token;
            history.replaceState(null, '', location.pathname + '?k=' + encodeURIComponent(token));
            notice = r.sent
              ? 'Done. Your tickets are on their way to ' + r.email + '. This page has a new link, so the old email’s link no longer works.'
              : 'Changed to ' + r.email + '. The email didn’t send just now; this page has your tickets, so keep it open or save it.';
            return load();
          }
          var why = {
            same: 'That’s the email we already have.',
            bad_email: 'Please check the email address.',
            limit: 'The email on these tickets has been changed too many times. Contact the organiser.',
            ended: 'This event is over, so the email can’t be changed.',
            in_app: 'These tickets are already in a Dayli account. Sign in to the app to see them.',
          };
          msg.textContent = (r && why[r.error]) || 'That didn’t work. Please try again.';
          save.disabled = false;
          save.textContent = 'Send my tickets there';
        });
      });
      card.appendChild(h('div', { class: 'field' }, [label, field]));
      card.appendChild(msg);
      card.appendChild(h('div', { class: 'btns' }, [cancel, save]));
      field.focus();
    }
    show();
    return card;
  }
  function changeEmail(email) {
    return fetch(cfg.supabaseUrl + '/functions/v1/ticket-resend', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: cfg.supabaseAnonKey,
        authorization: 'Bearer ' + cfg.supabaseAnonKey,
      },
      body: JSON.stringify({ token: token, email: email }),
    })
      .then(function (r) {
        return r.json();
      })
      .catch(function () {
        return null;
      });
  }

  function load() {
    if (!token || !cfg.supabaseUrl) {
      el('loading').hidden = true;
      el('missing').hidden = false;
      return;
    }
    rpc('guest_order', { p_token: token })
      .then(function (o) {
        if (o && o.id) return render(o);
        // Just paid: the payment can take a few seconds to be confirmed.
        if (justPaid && tries < 10) {
          tries += 1;
          el('loading').textContent = 'Confirming your payment…';
          return setTimeout(load, 2000);
        }
        el('loading').hidden = true;
        el('missing').hidden = false;
      })
      .catch(function () {
        el('loading').hidden = true;
        el('missing').hidden = false;
      });
  }
  load();
})();
