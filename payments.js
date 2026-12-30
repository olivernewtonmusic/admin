/* payments.js: the Payments tab. Make a payment link for a customer, send it, and see who's paid.
   The links open olivernewton.uk/pay/, and Stripe takes the card details. */
(function () {
  'use strict';
  const { api, toast, fail, esc, fmtDate, today, waTo } = window.Admin;
  const $ = id => document.getElementById(id);
  const gbp = n => '£' + Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const P = { made: null, checking: false };
  const OTHER = 'other';
  const data = () => window.Admin.data;
  const list = () => data().payments || [];
  const isTest = p => /test/i.test(p.method || '');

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
    if (p.status === 'Paid') return `<span class="pay-s paid">Paid${esc(when)}</span><span class="sub">${esc(isTest(p) ? 'Test, not real money' : p.method === 'Stripe' ? 'By card' : p.method)}</span>`;
    if (p.status === 'Processing') return '<span class="pay-s wait">On its way</span><span class="sub">Their bank is processing it</span>';
    if (p.status !== 'Unpaid') return `<span class="pay-s">${esc(p.status)}</span>`;
    const late = p.due && p.due < today();
    return `<span class="pay-s ${late ? 'late' : 'wait'}">${late ? 'Overdue' : 'Waiting'}</span>` +
      (p.due ? `<span class="sub">Pay by ${esc(fmtDate(p.due, { weekday: undefined, year: undefined }))}</span>` : '');
  }
  function row(p, onCustomer) {
    const who = p.pin && !onCustomer ? `<a href="#customer/${esc(p.pin)}">${esc(p.customer)}</a>` : esc(p.customer);
    const acts = p.status === 'Unpaid'
      ? `<a class="btn btn-ghost btn-sm" href="${esc(waTo(phoneFor(p), message(p)))}" target="_blank" rel="noopener">WhatsApp</a>` +
        '<button class="btn btn-ghost btn-sm" type="button" data-pay="copy">Copy link</button>' +
        '<button class="text-link" type="button" data-pay="paid">Paid another way</button>' +
        '<button class="text-link" type="button" data-pay="cancelled">Cancel</button>'
      : p.status === 'Paid' ? '<button class="text-link" type="button" data-pay="refunded">Mark as refunded</button>' : '';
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
        ? '<h2>Connect Stripe</h2><p class="muted">Do this once, then you can send payment links. The money goes to your Stripe account.</p><button class="btn btn-grad" type="button" data-stripe="open">Connect Stripe</button>'
        : s.test
          ? '<h2>Test mode</h2><p class="muted">No real money moves. Pay with card number 4242 4242 4242 4242, any future expiry date and any CVC. When it all works, switch to your live key.</p><button class="btn btn-grad" type="button" data-stripe="open">Switch to live</button>'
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
    const open = all.filter(p => p.status === 'Unpaid' || p.status === 'Processing')
      .sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
    const paid = all.filter(p => p.status === 'Paid').sort((a, b) => String(b.paid).localeCompare(String(a.paid)));
    const rest = all.filter(p => !open.includes(p) && !paid.includes(p));
    const owed = open.reduce((n, p) => n + p.amount, 0);
    $('paySum').textContent = open.length ? `${gbp(owed)} still to come in` : list().length ? 'Nothing outstanding' : '';
    const group = (title, ps) => ps.length ? `<h2 class="section-label">${title}</h2><div class="card pay-list">${ps.map(p => row(p)).join('')}</div>` : '';
    $('payList').innerHTML = group('Waiting', open) + group('Paid', paid) + group('Cancelled and refunded', rest) ||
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
  function open(c) {
    if (!data().stripe.connected) { location.hash = '#payments'; openStripe(); return; }
    P.made = null;
    $('payForm').reset();
    $('payMsg').textContent = '';
    const cs = data().customers.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
    $('pWho').innerHTML = '<option value="">Choose a customer</option>' + cs.map(x => `<option value="${esc(x.pin)}">${esc(x.name || 'No name')}${x.date ? ' · ' + esc(fmtDate(x.date, { weekday: undefined })) : ''}</option>`).join('') +
      `<option value="${OTHER}">Someone else</option>`;
    $('pWho').value = c ? c.pin : '';
    who();
    $('payFields').hidden = false; $('payDone').hidden = true;
    $('payDlgTitle').textContent = 'New payment link';
    $('payDlg').showModal();
    $(c ? 'pAmount' : 'pWho').focus();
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
      pin: other ? '' : $('pWho').value, customer: $('pName').value.trim(), email: $('pEmail').value.trim(),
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
    const ask = {
      paid: `Mark ${gbp(p.amount)} from ${p.customer} as paid in cash or by bank transfer? Their link will stop taking payments.`,
      cancelled: `Cancel the ${gbp(p.amount)} payment from ${p.customer}? Their link will stop working.`,
      refunded: `Mark ${gbp(p.amount)} from ${p.customer} as refunded? This only updates your list. Send the money back in Stripe.`,
    }[to];
    if (!ask || !confirm(ask)) return;
    b.disabled = true;
    try {
      put((await api('setPayment', { id: p.id, to })).payment);
      toast({ paid: 'Marked as paid', cancelled: 'Payment cancelled', refunded: 'Marked as refunded' }[to]);
      redraw();
    } catch (err) { b.disabled = false; fail(err); }
  }

  /* ---------- connecting Stripe ---------- */
  function openStripe() {
    $('stripeForm').reset();
    $('stripeMsg').textContent = '';
    $('stripeDlg').showModal();
    $('sKey').focus();
  }
  async function connect(e) {
    e.preventDefault();
    const key = $('sKey').value.trim();
    if (!key) { $('stripeMsg').textContent = 'Paste your key first.'; return; }
    $('stripeGo').disabled = true; $('stripeGo').textContent = 'Checking with Stripe…'; $('stripeMsg').textContent = '';
    try {
      data().stripe = (await api('stripeConnect', { key })).stripe;
      $('stripeForm').reset();
      $('stripeDlg').close();
      draw();
      toast(data().stripe.test ? 'Connected in test mode' : 'Stripe connected');
    } catch (err) { $('stripeMsg').textContent = err.message; }
    finally { $('stripeGo').disabled = false; $('stripeGo').textContent = 'Connect'; }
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
  $('payStripe').addEventListener('click', e => { if (e.target.closest('[data-stripe]')) openStripe(); });
  $('stripeChange').addEventListener('click', openStripe);
  $('stripeOff').addEventListener('click', async () => {
    if (!confirm('Disconnect Stripe? Links you’ve sent will stop taking payments until you connect again.')) return;
    try { data().stripe = (await api('stripeDisconnect', {})).stripe; draw(); toast('Disconnected'); } catch (err) { fail(err); }
  });
  $('stripeForm').addEventListener('submit', connect);
  $('pWho').addEventListener('change', who);
  $('pKinds').addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if (b) fillFor(b.dataset.kind); });
  $('payForm').addEventListener('submit', create);
  $('payCopy').addEventListener('click', () => copyLink(P.made).catch(fail));

  window.Payments = { show, customerCard };
})();
