/* payments.js: the Payments tab. Make a payment link for a customer, send it, and see who's paid.
   The links open olivernewton.uk/pay/, and Stripe takes the card details. */
(function () {
  'use strict';
  const { api, toast, fail, esc, fmtDate, today, waTo } = window.Admin;
  const $ = id => document.getElementById(id);
  const gbp = n => '£' + Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const P = { made: null, checking: false };
  const OTHER = 'other';
  const KEY_STEPS = '<ol class="how">' +
    '<li>In Stripe, open <a href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noopener">API keys</a>. Start in a <b>sandbox</b> (Stripe\u2019s test mode), so you can try it without real money.</li>' +
    '<li>Press <b>Create secret key</b>, say you\u2019re building your own integration, and choose <b>custom permissions</b> (not full access). Set <b>Checkout Sessions</b> to <b>Write</b>, and <b>PaymentIntents</b>, <b>Charges</b> and <b>Disputes</b> to <b>Read</b>. Leave everything else on None.</li>' +
    '<li>Copy the key (it starts rk_test_). In your Google Sheet, choose <b>Song requests &gt; Connect Stripe</b> and paste it there.</li>' +
    '<li>Come back here and refresh.</li></ol>';
  const data = () => window.Admin.data;
  const list = () => data().payments || [];
  const isTest = p => /test/i.test(p.method || '');
  const isStripe = p => /^Stripe/.test(p.method || '') && /^pi_\w+$/.test(p.intent || '');
  const pence = n => Math.round(Number(n || 0) * 100); // sums in whole pence, since 0.1 + 0.2 isn't 0.3
  const stillOwed = p => p.status === 'Part paid' ? Math.max(pence(p.amount) - pence(p.paidAmount), 0) : pence(p.amount);
  const stripeUrl = p => 'https://dashboard.stripe.com/' + (isTest(p) ? 'test/' : '') + 'payments/' + encodeURIComponent(p.intent);

  function phoneFor(p) {
    const c = p.pin && data().customers.find(x => x.pin === p.pin);
    return c ? c.phone : '';
  }
  function message(p) {
    const first = String(p.customer || '').trim().split(/\s+/)[0] || 'there';
    return `Hi ${first}! Here's your link to pay ${gbp(p.amount)}:\n${p.link}\n\nIt's for: ${p.description}\n` +
      (p.due ? `Please pay by ${fmtDate(p.due, { weekday: 'long', month: 'long', year: undefined })}. ` : '') +
      `It's a secure page and you can pay by card.\n\nOliver`;
  }
  async function copyLink(p) {
    await navigator.clipboard.writeText(p.link);
    toast('Link copied');
  }
  function put(p) {
    const i = list().findIndex(x => x.id === p.id);
    if (i >= 0) data().payments[i] = p; else data().payments.unshift(p);
  }

  /* ---------- drawing ---------- */
  function statusText(p) {
    const when = p.paid ? ' ' + new Date(p.paid).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
    const how = isTest(p) ? 'Test, not real money' : p.method === 'Stripe' ? 'By card' : p.method;
    const refunded = p.refunded > 0 ? `<span class="sub">${esc(gbp(p.refunded))} refunded</span>` : '';
    if (p.status === 'Paid') {
      const over = p.paidAmount && pence(p.paidAmount) > pence(p.amount) ? `<span class="sub">They paid ${esc(gbp(p.paidAmount))}</span>` : '';
      return `<span class="pay-s paid">Paid${esc(when)}</span><span class="sub">${esc(how)}</span>${over}${refunded}`;
    }
    if (p.status === 'Part paid') {
      return `<span class="pay-s late">Part paid${esc(when)}</span><span class="sub">${esc(gbp(p.paidAmount))} of ${esc(gbp(p.amount))}, ${esc(gbp(stillOwed(p) / 100))} to go</span>${refunded}`;
    }
    if (p.status === 'Disputed') return '<span class="pay-s late">Disputed</span><span class="sub">Their bank is questioning it. Answer in Stripe</span>';
    if (p.status === 'Refunded' && p.refunded > 0) return `<span class="pay-s">Refunded</span>${refunded}`;
    if (p.status === 'Processing') return '<span class="pay-s wait">On its way</span><span class="sub">Their bank is processing it</span>';
    if (p.status !== 'Unpaid') return `<span class="pay-s">${esc(p.status)}</span>`;
    const late = p.due && p.due < today();
    return `<span class="pay-s ${late ? 'late' : 'wait'}">${late ? 'Overdue' : 'Waiting'}</span>` +
      (p.due ? `<span class="sub">Pay by ${esc(fmtDate(p.due, { weekday: undefined, year: undefined }))}</span>` : '');
  }
  function row(p, onCustomer) {
    const who = p.pin && !onCustomer ? `<a href="#customer/${esc(p.pin)}">${esc(p.customer)}</a>` : esc(p.customer);
    // Stripe payments show refunds by themselves, so those get a link to Stripe instead of "Mark as refunded".
    const inStripe = label => `<a class="text-link" href="${esc(stripeUrl(p))}" target="_blank" rel="noopener">${label}</a>`;
    const refund = isStripe(p) ? inStripe('Refund in Stripe') : '<button class="text-link" type="button" data-pay="refunded">Mark as refunded</button>';
    const acts = p.status === 'Unpaid'
      ? `<a class="btn btn-ghost btn-sm" href="${esc(waTo(phoneFor(p), message(p)))}" target="_blank" rel="noopener">WhatsApp</a>` +
        '<button class="btn btn-ghost btn-sm" type="button" data-pay="copy">Copy link</button>' +
        '<button class="text-link" type="button" data-pay="paid">Paid another way</button>' +
        '<button class="text-link" type="button" data-pay="cancelled">Cancel</button>'
      : p.status === 'Part paid'
        ? '<button class="btn btn-ghost btn-sm" type="button" data-pay="rest">Ask for the rest</button>' +
          '<button class="text-link" type="button" data-pay="accept">Accept as paid</button>' + refund
        : p.status === 'Paid' ? refund
          : p.status === 'Disputed' && isStripe(p) ? inStripe('Open in Stripe') : '';
    return `<div class="pay-row" data-id="${esc(p.id)}"><span class="pay-amt">${esc(gbp(p.amount))}</span>` +
      `<div class="pay-main"><b>${onCustomer ? esc(p.description) : who}</b>${onCustomer ? '' : `<span class="sub">${esc(p.description)}</span>`}` +
      (p.notes ? `<span class="sub">Note: ${esc(p.notes)}</span>` : '') + '</div>' +
      `<div class="pay-status">${statusText(p)}</div>` + (acts ? `<div class="pay-acts no-print">${acts}</div>` : '') + '</div>';
  }
  function drawStripe() {
    const s = data().stripe;
    $('payStripe').innerHTML = !s
      ? '<h2>Update the Apps Script</h2><p class="muted">Payments need the newest <b>Code.gs</b>. Paste it into Apps Script, then Deploy &gt; Manage deployments &gt; pencil &gt; New version &gt; Deploy.</p>'
      : !s.connected
        ? '<h2>Connect Stripe</h2><p class="muted">Do this once, then you can send payment links. The money goes to your Stripe account.</p>' + KEY_STEPS
        : s.test
          ? '<h2>Test mode</h2><p class="muted">No real money moves. Pay with card number 4242 4242 4242 4242, any future expiry date and any CVC. When it all works, make the same kind of key in live mode and connect that.</p>'
          : '';
    $('payStripe').hidden = !$('payStripe').innerHTML;
    $('payFoot').hidden = !(s && s.connected);
    $('newPayBtn').disabled = !(s && s.connected);
  }
  function draw() {
    if (!data()) return;
    drawStripe();
    const q = $('paySearch').value.trim().toLowerCase();
    const all = list().filter(p => !q || [p.customer, p.description, p.amount, p.notes].join(' ').toLowerCase().includes(q));
    const disputed = all.filter(p => p.status === 'Disputed');
    const open = all.filter(p => p.status === 'Unpaid' || p.status === 'Processing' || p.status === 'Part paid')
      .sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
    const paid = all.filter(p => p.status === 'Paid').sort((a, b) => String(b.paid).localeCompare(String(a.paid)));
    const rest = all.filter(p => !open.includes(p) && !paid.includes(p) && !disputed.includes(p));
    const owed = open.reduce((n, p) => n + stillOwed(p), 0) / 100;
    $('paySum').textContent = open.length ? `${gbp(owed)} still to come in` : list().length ? 'Nothing outstanding' : '';
    const group = (title, ps) => ps.length ? `<h2 class="section-label">${title}</h2><div class="card pay-list">${ps.map(p => row(p)).join('')}</div>` : '';
    $('payList').innerHTML = group('Disputed', disputed) + group('Waiting', open) + group('Paid', paid) + group('Cancelled and refunded', rest) ||
      (list().length ? '<p class="empty">No payments match that.</p>' : data().stripe && data().stripe.connected ? '<p class="empty">No payments yet. Make a link and send it to a customer.</p>' : '');
  }
  // The card on a customer's own page
  function customerCard(c) {
    if (!data().stripe) return '';
    const ps = list().filter(p => p.pin === c.pin);
    return `<div class="card no-print" style="margin-top:1.25rem"><div class="req-head"><h2>Payments</h2>` +
      '<button class="btn btn-ghost btn-sm" type="button" data-pay="new">Request a payment</button></div>' +
      (ps.length ? `<div class="pay-list">${ps.map(p => row(p, true)).join('')}</div>` : '<p class="muted">Nothing requested yet.</p>') + '</div>';
  }

  async function show() {
    draw();
    if (!data().stripe || P.checking) return;
    P.checking = true;
    try {
      const res = await api('payments', {});
      if (!data()) return;
      data().payments = res.payments; data().stripe = res.stripe;
      draw();
      if (res.warning) toast(res.warning, true);
    } catch (err) { if (err.code !== 'auth') fail(err); }
    finally { P.checking = false; }
  }

  /* ---------- new payment link ---------- */
  // "rest" is a part-paid payment: the new link is for what's still owed on it.
  function open(c, rest) {
    if (!data().stripe.connected) { location.hash = '#payments'; return; }
    P.made = null;
    $('payForm').reset();
    $('payMsg').textContent = '';
    const cs = data().customers.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
    $('pWho').innerHTML = '<option value="">Choose a customer</option>' + cs.map(x => `<option value="${esc(x.pin)}">${esc(x.name || 'No name')}${x.date ? ' · ' + esc(fmtDate(x.date, { weekday: undefined })) : ''}</option>`).join('') +
      `<option value="${OTHER}">Someone else</option>`;
    $('pWho').value = c ? c.pin : '';
    if (rest) {
      const theirs = rest.pin && cs.some(x => x.pin === rest.pin);
      $('pWho').value = theirs ? rest.pin : OTHER;
      if (!theirs) $('pName').value = rest.customer || '';
      $('pAmount').value = (stillOwed(rest) / 100).toFixed(2).replace(/\.00$/, '');
      $('pFor').value = ('Rest of ' + rest.description).slice(0, 200);
      $('pDue').value = rest.due || '';
    }
    who();
    $('payFields').hidden = false; $('payDone').hidden = true;
    $('payDlgTitle').textContent = rest ? 'Ask for the rest' : 'New payment link';
    $('payDlg').showModal();
    $(rest ? 'payGo' : c ? 'pAmount' : 'pWho').focus();
  }
  function who() {
    $('pOther').hidden = $('pWho').value !== OTHER;
  }
  function fillFor(kind) {
    const c = data().customers.find(x => x.pin === $('pWho').value);
    const event = c && c.event ? String(c.event).trim() : 'your booking';
    const on = c && /^\d{4}-\d{2}-\d{2}$/.test(c.date || '') ? ' on ' + fmtDate(c.date, { weekday: undefined }) : '';
    $('pFor').value = `${kind} for ${event}${on}`.slice(0, 200);
  }
  async function create(e) {
    e.preventDefault();
    const other = $('pWho').value === OTHER;
    const amount = Number($('pAmount').value.replace(/[£,\s]/g, ''));
    const payment = {
      pin: other ? '' : $('pWho').value, customer: $('pName').value.trim(),
      description: $('pFor').value.trim(), amount, due: $('pDue').value, notes: $('pNotes').value.trim(),
    };
    const wrong = !$('pWho').value ? 'Choose who the payment is from.'
      : other && !payment.customer ? 'Add their name.'
      : !(amount >= 1) ? 'Type an amount of £1 or more.'
      : !payment.description ? 'Say what it’s for. The customer sees this.' : '';
    $('payMsg').textContent = wrong;
    if (wrong) return;
    $('payGo').disabled = true; $('payGo').textContent = 'Making the link…';
    try {
      const p = P.made = (await api('savePayment', { payment })).payment;
      put(p);
      redraw();
      $('payFields').hidden = true; $('payDone').hidden = false;
      $('payDlgTitle').textContent = 'Link ready';
      $('payDoneText').textContent = `${gbp(p.amount)} from ${p.customer}: ${p.description}`;
      $('payLink').value = p.link;
      $('paySend').href = waTo(phoneFor(p), message(p));
      $('paySend').focus();
    } catch (err) { $('payMsg').textContent = err.message; }
    finally { $('payGo').disabled = false; $('payGo').textContent = 'Make the link'; }
  }

  /* ---------- actions on a payment ---------- */
  function redraw() { if (/^#customer\//.test(location.hash)) window.Admin.route(); else draw(); }
  async function act(b) {
    const p = list().find(x => x.id === b.closest('.pay-row').dataset.id);
    if (!p) return;
    const to = b.dataset.pay;
    if (to === 'copy') { try { await copyLink(p); } catch (err) { fail(err); } return; }
    if (to === 'rest') { open(null, p); return; }
    const ask = {
      paid: `Mark ${gbp(p.amount)} from ${p.customer} as paid in cash or by bank transfer? Their link will stop taking payments.`,
      cancelled: `Cancel the ${gbp(p.amount)} payment from ${p.customer}? Their link will stop working.`,
      refunded: `Mark ${gbp(p.paidAmount || p.amount)} from ${p.customer} as refunded? This only updates your list, so give the money back first.`,
      accept: `${p.customer} paid ${gbp(p.paidAmount)} of ${gbp(p.amount)}. Accept ${gbp(p.paidAmount)} as the full amount? The other ${gbp(stillOwed(p) / 100)} won't be asked for.`,
    }[to];
    if (!ask || !confirm(ask)) return;
    b.disabled = true;
    try {
      put((await api('setPayment', { id: p.id, to })).payment);
      toast({ paid: 'Marked as paid', cancelled: 'Payment cancelled', refunded: 'Marked as refunded', accept: 'Accepted as paid' }[to]);
      redraw();
    } catch (err) { b.disabled = false; fail(err); }
  }

  $('newPayBtn').addEventListener('click', () => open());
  $('paySearch').addEventListener('input', draw);
  $('payList').addEventListener('click', e => { const b = e.target.closest('[data-pay]'); if (b) act(b); });
  $('custDetail').addEventListener('click', e => {
    const b = e.target.closest('[data-pay]');
    if (!b) return;
    if (b.dataset.pay === 'new') open(data().customers.find(c => c.pin === $('custDetail').dataset.pin));
    else act(b);
  });
  $('pWho').addEventListener('change', who);
  $('pKinds').addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if (b) fillFor(b.dataset.kind); });
  $('payForm').addEventListener('submit', create);
  $('payCopy').addEventListener('click', () => copyLink(P.made).catch(fail));

  window.Payments = { show, customerCard };
})();
