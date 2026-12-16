/* whatsapp.js: the WhatsApp tab. Paste or upload a chat, see the booking details picked out of it,
   save them to the customer, then reply with a ready-made message that opens in WhatsApp. */
(function () {
  'use strict';
  const Admin = window.Admin;
  const { toast, fail, esc } = Admin;
  const $ = id => document.getElementById(id);
  const FIELDS = ['name', 'phone', 'event', 'date', 'venue', 'start', 'finish', 'email'];
  const ID = { name: 'waName', phone: 'waPhone', event: 'waEvent', date: 'waDate', venue: 'waVenue', start: 'waStart', finish: 'waFinish', email: 'waEmail' };
  // What's already in the sheet for these stays put (a chat saying "wedding" shouldn't replace "Wedding reception");
  // the date, venue and times from the chat replace the saved ones, because those are what customers change.
  const KEEP_SAVED = ['name', 'phone', 'email', 'event'];
  const STARTERS = [
    { name: 'I’m free', hint: 'free', text: 'Hi {first}, thanks for getting in touch! Good news: I’m free on {date}, so I can do your {event}.\n\nI’ll send you the details and a price shortly.\n\nOliver' },
    { name: 'Already booked', hint: 'clash', text: 'Hi {first}, thanks so much for thinking of me. Sorry, I’m already booked on {date}, so I can’t do this one. I hope it’s a brilliant night!\n\nOliver' },
    { name: 'Need the details', hint: 'nodate', text: 'Hi {first}, thanks for your message! So I can check I’m free and give you a price, could you send me:\n\n• the date\n• the venue\n• what time you’d like the music to start and finish\n\nOliver' },
    { name: 'Booking confirmed', hint: 'booked', text: 'Hi {first}, you’re booked in! Here’s what I’ve got:\n\n{details}\n\nIf anything changes, just message me.\n\nOliver' },
    { name: 'Song requests', text: 'Hi {first}! Pick the songs you want for your {event} here:\n{link}\n\nYour PIN is {pin}. Add the songs you’d love to hear and any you don’t want played, and I’ll see your list straight away.\n\nOliver' },
  ];
  const W = {
    built: false, parsed: null, fileName: '', pin: '', autoPin: true, knownPin: null, knownDate: '', edits: {}, tpl: null, msgTouched: false,
    meName: undefined, custName: undefined,
  };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  const templates = () => { const t = store.get('sra.replies', null); return Array.isArray(t) && t.length ? t : STARTERS; };
  const customers = () => (Admin.data ? Admin.data.customers : []);
  const current = () => customers().find(c => c.pin === W.pin) || null;

  /* ---------- helpers ---------- */
  const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
  function waNumber(p) {
    let d = String(p || '').replace(/[^\d+]/g, '');
    if (d.startsWith('+')) d = d.slice(1);
    else if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = '44' + d.slice(1);
    return d.length >= 10 ? d : '';
  }
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // "Saturday 13 March", with the year if it isn't this year
  function longDate(iso) {
    if (!Admin.isoDate(iso)) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return `${DAYS[wd]} ${d} ${MONTHS[m - 1]}${y !== new Date().getFullYear() ? ' ' + y : ''}`;
  }
  const shortDate = iso => Admin.fmtDate(iso, { weekday: 'short', month: 'short' });
  const t12 = t => (t === '00:00' ? 'midnight' : t === '12:00' ? 'midday' : Admin.fmtTime(t));
  const timeRange = (s, f) => (s && f ? t12(s) + '–' + t12(f) : s ? 'from ' + t12(s) : f ? 'until ' + t12(f) : '');
  // "Wedding" reads as "your wedding" in a sentence; "Christmas party" keeps its capital.
  const COMMON = /^(?:wedding|christening|communion|engagement|anniversary|baby|gender|prom|school|leavers|work|retirement|charity|hen|stag|kids|disco|wake|birthday|party)\b/i;
  const inSentence = ev => (COMMON.test(ev) ? ev.charAt(0).toLowerCase() + ev.slice(1) : ev);

  /* ---------- reading the chat ---------- */
  function parse() {
    const text = $('waText').value;
    if (!text.trim()) { W.parsed = null; return; }
    W.parsed = window.ChatParse.parse(text, { me: store.get('sra.me', []), meName: W.meName, customer: W.custName, fileName: W.fileName });
  }

  // Which customer is this? Same phone number, then same name, then a first name only one customer has.
  function match(p) {
    const all = customers();
    const phone = p.found.phone ? waNumber(p.found.phone.value) : '';
    if (phone) { const c = all.find(x => waNumber(x.phone) === phone); if (c) return { c, how: 'by phone number' }; }
    const n = norm(p.name);
    if (!n) return null;
    let c = all.find(x => norm(x.name) === n);
    if (c) return { c, how: 'by name' };
    const words = n.split(' ');
    const hits = all.filter(x => { const xn = norm(x.name).split(' '); return words.length === 1 ? xn[0] === words[0] : words.every(w => xn.includes(w)); });
    if (hits.length === 1) return { c: hits[0], how: words.length === 1 ? 'by first name, so check it’s right' : 'by name' };
    return null;
  }

  /* ---------- drawing ---------- */
  function fillCustomers() {
    const list = customers().slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    $('waCust').innerHTML = '<option value="">New customer</option>' + list.map(c =>
      `<option value="${esc(c.pin)}">${esc(c.name || 'No name')}${Admin.isoDate(c.date) ? ' · ' + esc(shortDate(c.date)) : ''}</option>`).join('');
    $('waCust').value = current() ? W.pin : '';
  }

  function renderWho() {
    const p = W.parsed;
    const box = $('waWho');
    if (!p || p.senders.length < 2) { box.hidden = true; box.innerHTML = ''; return; }
    const opt = (sel, list) => list.map(s => `<option${s === sel ? ' selected' : ''}>${esc(s)}</option>`).join('');
    box.innerHTML = `<label>You are <select id="waMe"><option value="">Neither</option>${opt(p.me, p.senders)}</select></label>` +
      (p.senders.length > 2 ? `<label>Customer <select id="waThem">${opt(p.customer, p.senders.filter(s => s !== p.me))}</select></label>` : '');
    box.hidden = false;
  }

  function renderChat() {
    const p = W.parsed;
    const box = $('waChat');
    if (!p || !p.messages.length) { box.innerHTML = ''; return; }
    const marks = new Set();
    Object.values(p.found).forEach(f => { if (f.quote && f.quote.match) marks.add(f.quote.match); });
    p.dates.forEach(d => marks.add(d.quote.match));
    const list = Array.from(marks).filter(m => m.length > 1).sort((a, b) => b.length - a.length);
    const hl = text => {
      let html = esc(text);
      list.forEach(m => { const e = esc(m); if (html.includes(e)) html = html.split(e).join('\u0001' + e + '\u0002'); });
      return html.replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');
    };
    // Long chats: the messages with something found in them, and the last 25.
    const msgs = p.messages;
    const keep = msgs.map((m, i) => i >= msgs.length - 25 || list.some(x => m.text.includes(x)));
    let html = '', skipped = 0;
    msgs.forEach((m, i) => {
      if (!keep[i]) { skipped++; return; }
      if (skipped) { html += `<p class="wa-gap">${skipped} message${skipped === 1 ? '' : 's'} with nothing to pick out</p>`; skipped = 0; }
      const when = m.at ? new Date(m.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
      const who = [m.from, when].filter(Boolean).join(' · ');
      html += `<div class="bub${m.mine ? ' mine' : ''}">${who ? `<small>${esc(who)}</small>` : ''}${hl(m.text)}</div>`;
    });
    box.innerHTML = html;
    box.scrollTop = box.scrollHeight;
  }

  // Fill the form: the chat's finds, the saved customer's details, and anything you've typed yourself.
  function fillForm() {
    const p = W.parsed;
    const c = current();
    FIELDS.forEach(k => {
      const f = p && p.found[k];
      let v = '', src = '';
      const saved = c && c[k] != null ? String(c[k]) : '';
      const fromChat = k === 'name' ? (p && p.name) || '' : f ? f.value : '';
      if (KEEP_SAVED.includes(k) && saved) v = saved;
      else if (fromChat) v = fromChat;
      else v = saved;
      if (W.edits[k] !== undefined) v = W.edits[k];
      if (k === 'date' && !Admin.isoDate(v)) v = '';
      if ((k === 'start' || k === 'finish') && !/^\d{2}:\d{2}$/.test(v)) v = '';
      $(ID[k]).value = v;
      if (W.edits[k] === undefined && f && f.quote && v === f.value) {
        src = `<span title="${esc(f.quote.before + f.quote.match + f.quote.after)}">From the chat: “<b>${esc(f.quote.match)}</b>”</span>`;
      } else if (k === 'name' && W.edits.name === undefined && p && p.name && v === p.name && !saved) src = 'Their name in WhatsApp';
      if (c && saved && v !== saved && W.edits[k] === undefined) {
        const shown = k === 'date' ? shortDate(saved) : k === 'start' || k === 'finish' ? t12(saved) : saved;
        src += (src ? '<br>' : '') + `<span class="was">Was ${esc(shown)}</span>`;
      }
      $(ID[k] + 'Src').innerHTML = src;
    });
  }

  function renderMatch() {
    const c = current();
    const m = W.parsed ? match(W.parsed) : null;
    let msg = '';
    if (c && m && m.c.pin === c.pin && W.autoPin) msg = `Matched to <b>${esc(c.name || 'this customer')}</b> ${esc(m.how)}.`;
    else if (c) msg = `Saving to <b>${esc(c.name || 'this customer')}</b>${Admin.isoDate(c.date) ? ' (' + esc(shortDate(c.date)) + ')' : ''}.`;
    else if (W.parsed) msg = 'No customer matches this chat, so saving adds a new one.';
    $('waMatch').innerHTML = msg;
    $('waSave').textContent = c ? 'Save to ' + (String(c.name || '').split(' ')[0] || 'customer') : 'Add customer';
  }

  function renderDates() {
    const p = W.parsed;
    const box = $('waDates');
    const dates = p ? p.dates : [];
    const cur = $('waDate').value;
    if (!dates.length || (dates.length === 1 && dates[0].iso === cur)) { box.hidden = true; box.innerHTML = ''; return; }
    box.innerHTML = `<p>${p.found.date ? 'Other dates in the chat' : 'Dates in the chat: tap the right one'}</p><div class="chips">` +
      dates.map(d => `<button type="button" class="chip" data-iso="${esc(d.iso)}" aria-pressed="${d.iso === cur}" title="${esc(d.quote.before + d.quote.match + d.quote.after)}">${esc(shortDate(d.iso))}</button>`).join('') + '</div>';
    box.hidden = false;
  }

  // Are you free? Checks the other customers in the sheet with the same date.
  function availability() {
    const iso = $('waDate').value;
    if (!Admin.isoDate(iso)) return null;
    const others = customers().filter(c => c.date === iso && c.pin !== W.pin);
    const p = W.parsed;
    const warn = p && p.found.date && p.found.date.value === iso && W.edits.date === undefined ? p.found.date.warn : '';
    // Already booked in for this date before you opened the chat (not just saved now from an enquiry).
    const booked = !!(W.pin && W.knownDate === iso && current() && current().date === iso);
    return { iso, others, warn, booked, past: iso < Admin.today() };
  }
  function renderAvail() {
    const a = availability();
    const el = $('waAvail');
    if (!a) { el.hidden = true; return; }
    let cls = 'ok', html;
    if (a.others.length) {
      cls = 'clash';
      html = `Already booked on ${esc(longDate(a.iso))}: ` + a.others.map(c => `<a href="#customer/${esc(c.pin)}">${esc(c.name || 'No name')}</a>${c.event ? ' (' + esc(c.event) + ')' : ''}`).join(', ');
    } else if (a.booked) html = `${esc(String(current().name || 'They').split(' ')[0])} is booked in for ${esc(longDate(a.iso))}.`;
    else html = `You’re free on ${esc(longDate(a.iso))}: nothing else in your sheet that day.`;
    if (a.past) { cls = 'warn'; html = `${esc(longDate(a.iso))} has already been.`; }
    if (a.warn) { cls = cls === 'clash' ? cls : 'warn'; html += `<br>${esc(a.warn)}`; }
    el.className = 'avail ' + cls;
    el.innerHTML = html;
    el.hidden = false;
  }

  /* ---------- replies ---------- */
  function formNow() {
    const o = {};
    FIELDS.forEach(k => { o[k] = $(ID[k]).value.trim(); });
    const c = current();
    o.pin = c ? c.pin : '';
    return o;
  }
  function fill(text, d) {
    const first = d.name.split(/\s+/)[0] || 'there';
    const time = timeRange(d.start, d.finish);
    const details = [
      d.event && 'Event: ' + d.event,
      Admin.isoDate(d.date) && 'Date: ' + longDate(d.date),
      time && 'Time: ' + time,
      d.venue && 'Venue: ' + d.venue,
    ].filter(Boolean).join('\n');
    const map = {
      first, name: d.name || first, date: longDate(d.date) || 'that date', time: time || 'the times you’d like',
      event: d.event ? inSentence(d.event) : 'event', venue: d.venue || 'the venue', details: details || '(no details yet)',
      pin: d.pin || '{pin}', link: d.pin ? Admin.link(d) : '{link}',
    };
    return text.replace(/\{(\w+)\}/g, (m, k) => (k in map ? map[k] : m));
  }
  function suggested() {
    const a = availability();
    if (!a) return 'nodate';
    if (a.others.length) return 'clash';
    return a.booked ? 'booked' : 'free';
  }
  function tplIndex() {
    const list = templates();
    if (W.tpl != null && list[W.tpl]) return W.tpl;
    const i = list.findIndex(t => t.hint === suggested());
    return i >= 0 ? i : 0;
  }
  function renderTpls() {
    const list = templates();
    const hint = suggested();
    const cur = tplIndex();
    $('waTpls').innerHTML = list.map((t, i) =>
      `<button type="button" class="chip" data-i="${i}" aria-pressed="${cur === i}">${esc(t.name)}${t.hint === hint ? '<span class="dot" title="Suggested"></span>' : ''}</button>`).join('');
  }
  function writeReply() {
    $('waReply').value = fill(templates()[tplIndex()].text, formNow());
    W.msgTouched = false;
  }
  function renderSend() {
    const d = formNow();
    const text = $('waReply').value;
    const num = waNumber(d.phone);
    const needsSave = /\{(?:pin|link)\}/.test(text);
    $('waSend').href = 'https://wa.me/' + num + '?text=' + encodeURIComponent(text);
    $('waSend').setAttribute('aria-disabled', String(needsSave || !text.trim()));
    $('waNote').textContent = needsSave ? 'Save the customer first so their PIN and link can go in.'
      : !num ? 'No phone number, so WhatsApp will ask who to send it to.' : '';
  }

  /* ---------- everything ---------- */
  function refresh(opts) {
    opts = opts || {};
    if (opts.reparse) parse();
    if (W.autoPin && W.parsed) { const m = match(W.parsed); W.pin = m ? m.c.pin : ''; }
    if (W.pin !== W.knownPin) { W.knownPin = W.pin; W.knownDate = current() ? current().date : ''; }
    fillCustomers();
    renderWho();
    renderChat();
    fillForm();
    renderMatch();
    renderDates();
    renderAvail();
    renderTpls();
    if (!W.msgTouched || opts.rewrite) writeReply();
    renderSend();
  }

  function setText(text, fileName) {
    $('waText').value = text;
    W.fileName = fileName || '';
    W.edits = {}; W.tpl = null; W.meName = undefined; W.custName = undefined;
    refresh({ reparse: true, rewrite: true });
    const p = W.parsed;
    if (p) {
      const n = Object.keys(p.found).filter(k => k !== 'name').length;
      toast(n ? `Found ${n} detail${n === 1 ? '' : 's'}${p.found.date ? ', including the date' : ''}` : 'Nothing to pick out yet. You can type the details in.');
    }
  }

  /* zip files from "Export chat": find _chat.txt and unpack it */
  async function unzipChat(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let end = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error('That zip file couldn’t be opened.');
    const count = dv.getUint16(end + 10, true);
    let p = dv.getUint32(end + 16, true);
    const files = [];
    for (let i = 0; i < count && dv.getUint32(p, true) === 0x02014b50; i++) {
      const nameLen = dv.getUint16(p + 28, true), extra = dv.getUint16(p + 30, true), note = dv.getUint16(p + 32, true);
      files.push({ name: new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen)), method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), at: dv.getUint32(p + 42, true) });
      p += 46 + nameLen + extra + note;
    }
    const f = files.find(x => /(^|\/)_chat\.txt$/i.test(x.name)) || files.find(x => /\.txt$/i.test(x.name) && !/__MACOSX/.test(x.name));
    if (!f) throw new Error('There’s no chat in that zip file.');
    const start = f.at + 30 + dv.getUint16(f.at + 26, true) + dv.getUint16(f.at + 28, true);
    const data = u8.subarray(start, start + f.size);
    if (f.method === 0) return new TextDecoder().decode(data);
    if (f.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('This browser can’t open that zip. Unzip it and upload the .txt file inside.');
    const out = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new TextDecoder().decode(await new Response(out).arrayBuffer());
  }
  async function readFile(file) {
    if (!file) return;
    try {
      if (file.size > 60 * 1024 * 1024) throw new Error('That file is too big. Export the chat without media.');
      const buf = await file.arrayBuffer();
      const isZip = /\.zip$/i.test(file.name) || new Uint8Array(buf.slice(0, 4)).join() === '80,75,3,4';
      const text = isZip ? await unzipChat(buf) : new TextDecoder().decode(buf);
      setText(text, file.name);
    } catch (err) { fail(err); }
  }

  /* ---------- saving ---------- */
  async function save(e) {
    e.preventDefault();
    const d = formNow();
    const c = current();
    $('waMsgErr').textContent = '';
    if (!d.name && !(c && c.name)) { $('waMsgErr').textContent = 'Add their name.'; $('waName').focus(); return; }
    if (d.email && !/^\S+@\S+\.\S+$/.test(d.email)) { $('waMsgErr').textContent = 'That email doesn’t look right.'; $('waEmail').focus(); return; }
    const customer = {};
    FIELDS.forEach(k => { customer[k] = d[k]; });
    if (!c) customer.active = true;
    const btn = $('waSave');
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const saved = await Admin.saveCust(c ? c.pin : '', customer, c ? `Saved to ${c.name || 'customer'}` : `${d.name || 'Customer'} added with a new PIN`);
      if (!c) { W.knownPin = saved.pin; W.knownDate = ''; }
      W.pin = saved.pin; W.autoPin = false; W.edits = {};
      keepHash();
      refresh({ rewrite: !W.msgTouched });
    } catch (err) {
      $('waMsgErr').textContent = err.message;
      fail(err);
    } finally {
      btn.disabled = false;
      renderMatch();
    }
  }

  /* ---------- reply templates dialog ---------- */
  function openTpls() {
    drawTpls(templates());
    $('tplDlg').showModal();
  }
  function drawTpls(list) {
    $('tplList').innerHTML = list.map((t, i) =>
      `<div class="tpl" data-hint="${esc(t.hint || '')}"><div class="tpl-head"><label class="sr" for="tplN${i}">Name</label>` +
      `<input class="input" id="tplN${i}" maxlength="40" value="${esc(t.name)}" placeholder="Name">` +
      `<button class="x" type="button" data-del aria-label="Delete ${esc(t.name)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>` +
      `<label class="sr" for="tplT${i}">Message</label><textarea id="tplT${i}" maxlength="2000">${esc(t.text)}</textarea></div>`).join('') ||
      '<p class="muted">No replies. Add one, or go back to the starter replies.</p>';
  }
  function readTpls() {
    return Array.from(document.querySelectorAll('#tplList .tpl')).map(el => ({
      name: el.querySelector('input').value.trim() || 'Reply', text: el.querySelector('textarea').value, hint: el.dataset.hint || undefined,
    })).filter(t => t.text.trim());
  }

  /* ---------- set up once ---------- */
  function build() {
    W.built = true;
    let t;
    $('waText').addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => refresh({ reparse: true }), 250);
    });
    $('waText').addEventListener('paste', () => { W.edits = {}; W.tpl = null; W.msgTouched = false; });
    $('waPaste').addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (!text.trim()) { toast('There’s nothing copied yet.', true); return; }
        const cur = $('waText').value.trim();
        setText(cur ? cur + '\n' + text : text, W.fileName);
      } catch (err) { toast('Your browser blocked that. Tap in the box and paste instead.', true); $('waText').focus(); }
    });
    $('waUpload').addEventListener('click', () => $('waFile').click());
    $('waFile').addEventListener('change', e => { readFile(e.target.files[0]); e.target.value = ''; });
    const drop = $('waText');
    drop.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
    drop.addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); readFile(e.dataTransfer.files[0]); } });
    $('waClear').addEventListener('click', () => {
      reset('');
      refresh({ reparse: true, rewrite: true });
      $('waText').focus();
    });
    $('waWho').addEventListener('change', e => {
      if (e.target.id === 'waMe') {
        W.meName = e.target.value;
        if (e.target.value) {
          const me = store.get('sra.me', []).filter(s => s !== e.target.value.toLowerCase());
          me.unshift(e.target.value.toLowerCase());
          store.set('sra.me', me.slice(0, 6));
        }
        W.custName = undefined;
      } else if (e.target.id === 'waThem') W.custName = e.target.value;
      refresh({ reparse: true });
    });
    $('waCust').addEventListener('change', e => {
      W.pin = e.target.value; W.autoPin = false;
      keepHash();
      refresh();
    });
    FIELDS.forEach(k => $(ID[k]).addEventListener('input', () => {
      W.edits[k] = $(ID[k]).value;
      $(ID[k] + 'Src').innerHTML = '';
      if (k === 'date') { renderDates(); renderAvail(); }
      if (!W.msgTouched) writeReply();
      renderTpls();
      renderSend();
    }));
    $('waDates').addEventListener('click', e => {
      const b = e.target.closest('[data-iso]');
      if (!b) return;
      W.edits.date = b.dataset.iso;
      $('waDate').value = b.dataset.iso;
      $('waDateSrc').innerHTML = `<span title="${esc(b.title)}">Picked from the chat</span>`;
      renderDates(); renderAvail();
      if (!W.msgTouched) writeReply();
      renderTpls(); renderSend();
    });
    $('waForm').addEventListener('submit', save);
    $('waTpls').addEventListener('click', e => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      if (W.msgTouched && !confirm('Replace the message you’ve written?')) return;
      W.tpl = +b.dataset.i;
      writeReply(); renderTpls(); renderSend();
    });
    $('waReply').addEventListener('input', () => { W.msgTouched = true; renderSend(); });
    $('waCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('waReply').value); toast('Copied. Paste it into WhatsApp.'); } catch (err) { fail(err); }
    });
    $('waSend').addEventListener('click', e => {
      if ($('waSend').getAttribute('aria-disabled') === 'true') { e.preventDefault(); return; }
    });
    $('waEditTpls').addEventListener('click', openTpls);
    $('tplAdd').addEventListener('click', () => {
      const list = readTpls();
      list.push({ name: 'New reply', text: 'Hi {first}, ' });
      drawTpls(list);
      const last = document.querySelector('#tplList .tpl:last-child textarea');
      if (last) { last.focus(); last.setSelectionRange(last.value.length, last.value.length); }
    });
    $('tplReset').addEventListener('click', () => { if (confirm('Go back to the starter replies? Your changes to them will go.')) drawTpls(STARTERS); });
    $('tplList').addEventListener('click', e => {
      const b = e.target.closest('[data-del]');
      if (!b) return;
      b.closest('.tpl').remove();
      if (!document.querySelector('#tplList .tpl')) drawTpls([]);
    });
    $('tplForm').addEventListener('submit', e => {
      e.preventDefault();
      const list = readTpls();
      store.set('sra.replies', list.length ? list : STARTERS);
      $('tplDlg').close();
      W.tpl = null;
      renderTpls();
      if (!W.msgTouched) writeReply();
      renderSend();
      toast('Replies saved on this device');
    });
  }

  // Start again: no chat, and either no customer (matched from the next chat) or the one you came from.
  function reset(pin) {
    $('waText').value = '';
    Object.assign(W, { fileName: '', edits: {}, tpl: null, msgTouched: false, meName: undefined, custName: undefined, pin: pin || '', autoPin: !pin });
    keepHash();
  }
  const keepHash = () => {
    const want = W.pin && !W.autoPin ? '#whatsapp/' + W.pin : '#whatsapp';
    if (location.hash !== want) history.replaceState(null, '', want);
  };

  // Opened from a customer's page (#whatsapp/1234): start fresh with them.
  function show(pin) {
    if (!W.built) build();
    if (pin && pin !== W.pin && customers().some(c => c.pin === pin)) reset(pin);
    refresh({ reparse: true });
  }

  window.WhatsApp = { show };
})();
