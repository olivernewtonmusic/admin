/* chatparse.js: reads WhatsApp messages (pasted, copied or exported from a chat) and finds the booking
   details in them: the event date, start and finish times, the kind of event, the venue, a phone
   number and an email. It all runs in the browser; nothing is sent anywhere.
   window.ChatParse = { parse(text, { me, now, fileName }) } */
(function (root) {
  'use strict';

  /* ---------- calendar helpers (whole days, no time zones) ---------- */
  const pad = n => String(n).padStart(2, '0');
  const dayNum = (y, m, d) => Math.round(Date.UTC(y, m, d) / 864e5);
  const fromNum = n => { const t = new Date(n * 864e5); return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() }; };
  const isoOf = n => { const o = fromNum(n); return o.y + '-' + pad(o.m + 1) + '-' + pad(o.d); };
  const wdOf = n => new Date(n * 864e5).getUTCDay();
  const valid = (y, m, d) => m >= 0 && m < 12 && d >= 1 && d <= 31 && fromNum(dayNum(y, m, d)).d === d;
  const numOfDate = dt => dayNum(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const WD_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MON_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const WD_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const monthIdx = s => MON_KEYS.indexOf(s.slice(0, 3).toLowerCase());
  const wdIdx = s => (s ? WD_KEYS.indexOf(s.slice(0, 3).toLowerCase()) : -1);

  const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const WD = '(mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
  const WD_FULL = '(monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
  const ORD = '(?:st|nd|rd|th)';

  // The next date on or after `ref` with this day and month. If they named a weekday too, prefer the year it lands on.
  function nextYearly(m, d, ref, wd) {
    const y0 = fromNum(ref).y;
    const opts = [];
    for (let y = y0; y <= y0 + 3 && opts.length < 2; y++) if (valid(y, m, d) && dayNum(y, m, d) >= ref) opts.push(dayNum(y, m, d));
    if (!opts.length) return null;
    if (wd < 0) return { n: opts[0], wdOk: null };
    const hit = opts.find(n => wdOf(n) === wd);
    return hit != null ? { n: hit, wdOk: true } : { n: opts[0], wdOk: false };
  }
  // The next "14th" on or after `ref`; with a weekday, the next 14th that falls on it (within a year).
  function nextMonthly(d, ref, wd) {
    let { y, m } = fromNum(ref);
    let first = null;
    for (let i = 0; i < 13; i++) {
      if (valid(y, m, d) && dayNum(y, m, d) >= ref) {
        const n = dayNum(y, m, d);
        if (first == null) first = n;
        if (wd < 0) return { n, wdOk: null };
        if (wdOf(n) === wd) return { n, wdOk: true };
      }
      if (++m > 11) { m = 0; y++; }
    }
    return first == null ? null : { n: first, wdOk: false };
  }
  // "Saturday" = the coming one. "This Saturday" = this week's if it's still ahead.
  // "Next Saturday" = the one in next week (weeks run Monday to Sunday), which is how it's usually meant in the UK.
  function nextWeekday(wd, ref, mode) {
    const cur = wdOf(ref);
    let delta = (wd - cur + 7) % 7 || 7;
    if (mode === 'next') {
      const toMonday = 7 - ((cur + 6) % 7);
      if (delta < toMonday) delta += 7;
    }
    return ref + delta;
  }

  /* ---------- reading the chat ---------- */
  const INVISIBLE = /[​-‏‪-‮⁦-⁩﻿]/g;
  // [14/03/2026, 18:22:05] Name: text   (iPhone export; Android "copy" of several messages)
  const H1 = /^\[(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?,?\s+(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*([ap]\.?\s?m\.?)?\]\s*([^:\n]{1,60}?):\s?(.*)$/i;
  // 14/03/2026, 18:22 - Name: text   (Android export)
  const H2 = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*([ap]\.?\s?m\.?)?\s+[-–]\s+([^:\n]{1,60}?):\s?(.*)$/i;
  // [18:22, 14/03/2026] Name: text   (WhatsApp Web and desktop)
  const H3 = /^\[(\d{1,2})[:.](\d{2})(?:\s*([ap]\.?\s?m\.?))?,\s+(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\]\s*([^:\n]{1,60}?):\s?(.*)$/i;
  // An Android export line with no sender: "14/03/2026, 18:22 - Messages and calls are end-to-end encrypted."
  const H2_SYS = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*([ap]\.?\s?m\.?)?\s+[-–]\s+/i;
  const SYSTEM = /^(?:messages and calls are end-to-end encrypted|messages to this (?:chat|group) and calls are|<media omitted>|<attached:|(?:image|video|audio|sticker|gif|document|contact card) omitted|this message was deleted|you deleted this message|missed (?:voice|video|group) call|(?:voice|video) call\b|null$|waiting for this message|you blocked this contact|you unblocked this contact|.*\b(?:created (?:this )?group|added you|changed the (?:subject|group)|changed this group|joined using|security code (?:with .* )?changed|is a contact|uses a default timer|turned (?:on|off) disappearing|changed their phone number)\b)/i;

  function readChat(raw, now) {
    const text = String(raw || '').replace(INVISIBLE, '').replace(/[  ]/g, ' ').replace(/\r\n?/g, '\n');
    const msgs = [];
    let cur = null;
    text.split('\n').forEach(line => {
      let m, h = null;
      if ((m = H1.exec(line))) h = { a: +m[1], b: +m[2], y: m[3], H: +m[4], M: +m[5], ap: m[6], from: m[7], text: m[8] };
      else if ((m = H2.exec(line))) h = { a: +m[1], b: +m[2], y: m[3], H: +m[4], M: +m[5], ap: m[6], from: m[7], text: m[8] };
      else if ((m = H3.exec(line))) h = { a: +m[4], b: +m[5], y: m[6], H: +m[1], M: +m[2], ap: m[3], from: m[7], text: m[8] };
      else if (H2_SYS.test(line)) { cur = null; return; }
      if (h) { h.from = h.from.trim(); msgs.push(cur = h); }
      else if (cur) cur.text += '\n' + line;
      else if (line.trim()) msgs.push(cur = { from: '', text: line });
    });
    // Day/month or month/day? UK unless the headers prove otherwise.
    const hs = msgs.filter(x => x.a != null);
    const mdy = hs.some(x => x.b > 12) && !hs.some(x => x.a > 12);
    msgs.forEach(x => {
      x.text = x.text.replace(/\s*<This message was edited>\s*$/i, '').trim();
      x.sys = SYSTEM.test(x.text);
      if (x.a == null) { x.at = null; return; }
      const d = mdy ? x.b : x.a, mo = mdy ? x.a : x.b;
      let y = x.y ? +x.y : now.getFullYear();
      if (y < 100) y += 2000;
      let H = x.H;
      if (x.ap) { const pm = /p/i.test(x.ap); if (H === 12) H = pm ? 12 : 0; else if (pm) H += 12; }
      let at = new Date(y, mo - 1, d, H, x.M);
      if (!x.y && at - now > 864e5) at = new Date(y - 1, mo - 1, d, H, x.M);
      x.at = isNaN(at) || at.getDate() !== d ? null : at;
      ['a', 'b', 'y', 'H', 'M', 'ap'].forEach(k => delete x[k]);
    });
    return { messages: msgs.filter(x => !x.sys && x.text), headed: hs.length > 0, mdy };
  }

  /* ---------- finding things in one message ---------- */
  function scan(re, text, taken, fn) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) { re.lastIndex++; continue; }
      const s = m.index, e = s + m[0].length;
      if (taken.some(r => s < r[1] && e > r[0])) continue;
      if (fn(m, s, e) !== false) taken.push([s, e]);
    }
  }
  function quote(text, s, e) {
    const a = Math.max(0, s - 45), b = Math.min(text.length, e + 45);
    const cut = (str, left) => {
      str = str.replace(/\s+/g, ' ');
      return left ? (a > 0 ? '…' + str.replace(/^\S*\s/, '') : str) : (b < text.length ? str.replace(/\s\S*$/, '') + '…' : str);
    };
    return { before: cut(text.slice(a, s), true), match: text.slice(s, e).replace(/\s+/g, ' '), after: cut(text.slice(e, b), false) };
  }

  const EVENTY = /\b(?:party|parties|do|wedding|reception|birthday|b'?day|event|booking|book|booked|disco|night|date|christening|communion|prom|celebrat\w*|function|gig|available|availability|free|dj|engagement|anniversary|leavers?|shower|wake|bash)\b/i;
  // "what about the 13th instead?": a new date replaces the old one
  const CHANGED = /\b(?:instead|what about|how about|change[ds]?|moved?|actually|rather|new date|switch(?:ed)?|swap(?:ped)?|postponed?)\b/i;
  const HOLIDAYS = [
    [/\bnew\s*year'?s?\s*eve\b|\bnye\b/gi, 11, 31],
    [/\bnew\s*year'?s?\s*day\b/gi, 0, 1],
    [/\b(?:christmas|xmas)\s*eve\b/gi, 11, 24],
    [/\b(?:christmas|xmas)\s*day\b/gi, 11, 25],
    [/\bboxing\s*day\b/gi, 11, 26],
    [/\bhallowe'?en\b/gi, 9, 31],
    [/\bbonfire\s*night\b|\bguy\s*fawkes\s*night\b/gi, 10, 5],
    [/\bvalentine'?s?\s*(?:day|night)\b/gi, 1, 14],
  ];
  const RE = {
    dayMonth: new RegExp(`\\b(?:${WD}\\.?,?\\s+(?:the\\s+)?)?(\\d{1,2})${ORD}?\\s*(?:of\\s+)?${MONTH}\\b\\.?(?:,?\\s*(\\d{4}|'\\d{2})\\b)?`, 'gi'),
    monthDay: new RegExp(`\\b(?:${WD}\\.?,?\\s+)?${MONTH}\\.?\\s+(?:the\\s+)?(\\d{1,2})${ORD}?\\b(?!\\s*[:.]\\d)(?:,?\\s*(\\d{4})\\b)?`, 'gi'),
    slash: new RegExp(`(?:\\b${WD}\\.?,?\\s+)?(?<![\\d£$€.:/])(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?![\\d/%])`, 'gi'),
    dotted: new RegExp(`(?:\\b${WD}\\.?,?\\s+)?(?<![\\d£$€.:/])(\\d{1,2})([.-])(\\d{1,2})\\3(\\d{4}|\\d{2})(?![\\d%])`, 'gi'),
    // "her 18th", "18th birthday": ages, not dates
    age: /\b(?:(?:my|his|her|their|our|your)\s+(?:(?:son|daughter|mum|mam|mom|dad|wife|husband|partner|nan|nana|grandad|grandma|brother|sister|friend|niece|nephew|boyfriend|girlfriend)'?s?\s+)?\d{1,3}(?:st|nd|rd|th)\b(?!\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))|\d{1,3}(?:st|nd|rd|th)\s+(?:birthday|b'?day|b-day|anniversary|party|wedding anniversary))/gi,
    wdOrd: new RegExp(`\\b${WD}\\.?,?\\s+(?:the\\s+)?(\\d{1,2})(st|nd|rd|th)?\\b(?!\\s*(?:[:.]\\d|am\\b|pm\\b|o'?clock|ish|-|–|till?\\b|until|to\\b|people|guests|hours|hrs))`, 'gi'),
    // "on the 22nd" (but not "for the 1st dance"), or "the 22nd" at the end of a sentence
    theOrdStrong: /\b(?:on|for|is|it's|its|be|date|until|till|from|by)\s+the\s+(\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:dance|song|track|time|one|thing|bit|half|set|hour|floor|place|year|month|week|day|anniversary|birthday|b'?day|party|wedding|of\s+(?:us|them|the)))/gi,
    theOrdWeak: /\bthe\s+(\d{1,2})(?:st|nd|rd|th)\b(?=\s*(?:$|[.,!?;:)\n]|(?:at|from|for|if|please|instead|then|and|or|but|would|works|is|we|i)\b))/gi,
    relWd: new RegExp(`\\b(next|this|coming)\\s+${WD}\\b|\\b${WD_FULL}\\s+(coming|next)\\b|\\b(?:on\\s+)?${WD_FULL}(?!s)\\b`, 'gi'),
  };

  function findDates(msg, idx, count, ctx) {
    const text = msg.text;
    const taken = [];
    const ref = msg.at ? numOfDate(msg.at) : ctx.today;
    const add = (n, base, s, e, wdOk, wdSaid) => {
      if (n == null) return;
      let score = base;
      const near = text.slice(Math.max(0, s - 60), e + 60);
      const eventy = EVENTY.test(near);
      if (eventy) score += 1.5;
      if (CHANGED.test(near)) score += 2;
      if (ctx.isCustomer(msg)) score += 0.5;
      score += 1.5 * (count > 1 ? idx / (count - 1) : 1);
      if (n < ctx.today) score -= 4;
      if (n > ctx.today + 3 * 366) score -= 3;
      if (wdOk === false) score -= 2;
      ctx.dates.push({
        iso: isoOf(n), score, base, eventy, quote: quote(text, s, e), from: msg.from, at: msg.at,
        warn: wdOk === false ? `They said ${WD_NAMES[wdSaid]}, but ${fromNum(n).d} ${MON_NAMES[fromNum(n).m]} ${fromNum(n).y} is a ${WD_NAMES[wdOf(n)]}.` : '',
      });
    };
    const withYear = (y, m, d) => (valid(y, m, d) ? dayNum(y, m, d) : null);
    const yearOf = s => { if (!s) return null; const y = +String(s).replace("'", ''); return y < 100 ? 2000 + y : y; };

    HOLIDAYS.forEach(([re, m, d]) => scan(re, text, taken, (x, s, e) => { const r = nextYearly(m, d, ref, -1); add(r && r.n, 4, s, e); }));
    scan(RE.dayMonth, text, taken, (x, s, e) => {
      const wd = wdIdx(x[1]), d = +x[2], m = monthIdx(x[3]), y = yearOf(x[4]);
      if (y) { const n = withYear(y, m, d); if (n == null) return false; add(n, 6, s, e, wd < 0 ? null : wdOf(n) === wd, wd); return; }
      const r = nextYearly(m, d, ref, wd);
      if (!r) return false;
      add(r.n, 5, s, e, r.wdOk, wd);
    });
    scan(RE.monthDay, text, taken, (x, s, e) => {
      const wd = wdIdx(x[1]), m = monthIdx(x[2]), d = +x[3], y = yearOf(x[4]);
      if (d < 1 || d > 31) return false;
      if (/^may$/i.test(x[2]) && !x[1] && !y && !/\b(?:on|for|the|of|in|date)\s*$/i.test(text.slice(0, s))) return false; // "may 2 of us come"
      if (y) { const n = withYear(y, m, d); if (n == null) return false; add(n, 6, s, e, wd < 0 ? null : wdOf(n) === wd, wd); return; }
      const r = nextYearly(m, d, ref, wd);
      if (!r) return false;
      add(r.n, 5, s, e, r.wdOk, wd);
    });
    const numeric = (x, s, e, a, b, ys, wdTok) => {
      let d = a, m = b;
      if (a > 12 && b > 12) return false;
      if (ctx.mdy ? a <= 12 : (a <= 12 && b > 12)) { d = b; m = a; }
      const wd = wdIdx(wdTok), y = yearOf(ys);
      if (y) { const n = withYear(y, m - 1, d); if (n == null) return false; add(n, 5, s, e, wd < 0 ? null : wdOf(n) === wd, wd); return; }
      const r = nextYearly(m - 1, d, ref, wd);
      if (!r) return false;
      add(r.n, 4, s, e, r.wdOk, wd);
    };
    scan(RE.slash, text, taken, (x, s, e) => numeric(x, s, e, +x[2], +x[3], x[4], x[1]));
    scan(RE.dotted, text, taken, (x, s, e) => numeric(x, s, e, +x[2], +x[4], x[5], x[1]));
    scan(RE.age, text, taken, () => true);
    scan(RE.wdOrd, text, taken, (x, s, e) => {
      const r = nextMonthly(+x[2], ref, wdIdx(x[1]));
      if (!r) return false;
      add(r.n, 4, s, e, r.wdOk, wdIdx(x[1]));
    });
    [[RE.theOrdStrong, 3], [RE.theOrdWeak, 2.5]].forEach(([re, base]) => scan(re, text, taken, (x, s, e) => {
      const r = nextMonthly(+x[1], ref, -1);
      if (!r) return false;
      add(r.n, base, s, e);
    }));
    scan(RE.relWd, text, taken, (x, s, e) => {
      if (x[1]) add(nextWeekday(wdIdx(x[2]), ref, x[1].toLowerCase() === 'next' ? 'next' : 'this'), 2, s, e);
      else if (x[3]) add(nextWeekday(wdIdx(x[3]), ref, x[4].toLowerCase() === 'next' ? 'next' : 'this'), 2, s, e);
      else add(nextWeekday(wdIdx(x[5]), ref, 'this'), 1, s, e);
    });
    return taken;
  }

  /* times: "7pm till midnight", "7.30-11.30", "from 8", "finish at 1am" */
  const T = '(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?';
  const NOT_TIME = '(?!\\s*(?:people|guests|kids|adults|children|hours?|hrs?|mins?|minutes|weeks?|days?|months?|years?|songs?|tracks?|%|quid|pounds|of\\b|x\\b))';
  const RE_RANGE = new RegExp(`(?<![\\d£$€/])${T}\\s*(-|–|—|to|till?|'til|until|tll)\\s*(?:${T}|(midnight|late|close|carriages|the end))${NOT_TIME}`, 'gi');
  const RE_START = new RegExp(`\\b(?:start(?:s|ing)?|from|kick(?:s|ing)?\\s*off|begin(?:s|ning)?|music\\s+(?:from|at)|doors|arrive|set\\s+up\\s+by)\\s*(?:at|around|about|from|is|by)?\\s*(?:${T}|(noon|midday))${NOT_TIME}`, 'gi');
  const RE_END = new RegExp(`\\b(?:finish(?:es|ing)?|end(?:s|ing)?|till?|'til|until|close|closing|carriages(?:\\s+at)?|done\\s+by|wrap\\s+up)\\s*(?:at|around|about|is|by)?\\s*(?:${T}|(midnight))${NOT_TIME}`, 'gi');
  const RE_TIME_CONTEXT = /\b(?:from|time|times|music|start|finish|dj|disco|party|evening|night|pm|am|play|set|hours)\b/i;
  const fmtHM = (h, m) => pad(h) + ':' + pad(m || 0);
  function evening(h, ap, role, startH) {
    if (ap) { const pm = /p/i.test(ap); return h === 12 ? (pm ? 12 : 0) : pm ? h + 12 : h; }
    if (h > 12) return h;
    if (role === 'start') return h >= 1 && h <= 11 ? h + 12 : h;
    if (h === 12) return 0;
    if (startH != null) return h + 12 > startH ? h + 12 : h;
    return h <= 4 ? h : h + 12;
  }
  function findTimes(msg, taken, ctx) {
    const text = msg.text;
    scan(RE_RANGE, text, taken, (x, s, e) => {
      if (/\b(?:age[sd]?|year\s*olds?|kids|children|between)\s*$/i.test(text.slice(Math.max(0, s - 14), s))) return false;
      const word = /[a-z]/i.test(x[4]);
      const sure = x[2] || x[3] || x[6] || x[7] || x[8] || word;
      if (!sure && !RE_TIME_CONTEXT.test(text.slice(Math.max(0, s - 30), e + 30))) return false;
      const h1 = +x[1], h2 = x[5] ? +x[5] : null;
      if (h1 > 23 || (h2 != null && h2 > 23) || +x[2] > 59 || +x[6] > 59) return false;
      if (!x[3] && !x[7] && !x[2] && !x[6] && !x[8] && h1 > 12) return false;
      let ap1 = x[3];
      if (!ap1 && x[7] && h2 != null && h1 <= 12 && h1 <= h2) ap1 = x[7];
      const s24 = evening(h1, ap1, 'start');
      ctx.set('start', fmtHM(s24, +x[2]), quote(text, s, e), 3);
      if (h2 != null) ctx.set('finish', fmtHM(evening(h2, x[7], 'finish', s24), +x[6]), quote(text, s, e), 3);
      else if (/midnight/i.test(x[8])) ctx.set('finish', '00:00', quote(text, s, e), 3);
    });
    scan(RE_START, text, taken, (x, s, e) => {
      if (x[4]) { ctx.set('start', '12:00', quote(text, s, e), 2); return; }
      if (!x[2] && !x[3] && +x[1] > 12) return false;
      if (+x[1] > 23) return false;
      ctx.set('start', fmtHM(evening(+x[1], x[3], 'start'), +x[2]), quote(text, s, e), x[2] || x[3] ? 2 : 1);
    });
    scan(RE_END, text, taken, (x, s, e) => {
      if (x[4]) { ctx.set('finish', '00:00', quote(text, s, e), 2); return; }
      if (+x[1] > 23) return false;
      const st = ctx.found.start ? +ctx.found.start.value.slice(0, 2) : null;
      ctx.set('finish', fmtHM(evening(+x[1], x[3], 'finish', st), +x[2]), quote(text, s, e), x[2] || x[3] ? 2 : 1);
    });
  }

  /* the kind of event, most specific first */
  const ord = n => { n = +n; const t = n % 100, u = n % 10; return n + (t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th'); };
  const EVENTS = [
    [/\b(\d{1,3})(?:st|nd|rd|th)\s+(?:birthday|b'?day|b-day)\b/i, m => ord(m[1]) + ' birthday'],
    [/\b(\d{1,3})(?:st|nd|rd|th)\s+(?:wedding\s+)?anniversary\b/i, m => ord(m[1]) + ' anniversary'],
    [/\b(?:my|his|her|their|our|your)\s+(?:(?:son|daughter|mum|mam|mom|dad|wife|husband|partner|nan|nana|grandad|grandma|brother|sister|friend|niece|nephew|boyfriend|girlfriend)'?s?\s+)?(\d{1,3})(?:st|nd|rd|th)\b(?!\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i, m => ord(m[1]) + ' birthday'],
    [/\bwedding\s+anniversary\b/i, 'Anniversary party'],
    [/\b(?:wedding|evening\s+reception|getting\s+married|wedding\s+reception)\b/i, 'Wedding'],
    [/\b(?:christening|baptism|naming\s+ceremony)\b/i, 'Christening'],
    [/\b(?:holy\s+)?communion\b/i, 'Communion'],
    [/\bengagement\b/i, 'Engagement party'],
    [/\banniversary\b/i, 'Anniversary party'],
    [/\bbaby\s+shower\b/i, 'Baby shower'],
    [/\bgender\s+reveal\b/i, 'Gender reveal'],
    [/\bprom\b/i, 'Prom'],
    [/\bschool\s+disco\b/i, 'School disco'],
    [/\bleavers'?\b/i, 'Leavers party'],
    [/\b(?:christmas|xmas)\s+(?:party|do|night|social|disco|bash)\b/i, 'Christmas party'],
    [/\b(?:work|office|staff|company|corporate)\s+(?:do|party|night|event|social)\b|\bcorporate\b/i, 'Work party'],
    [/\bretirement\b/i, 'Retirement party'],
    [/\bcharity\b|\bfundrais\w*/i, 'Charity event'],
    [/\bhallowe'?en\s+(?:party|disco|do|night)\b/i, 'Halloween party'],
    [/\bnew\s*year'?s?\s*eve\b|\bnye\b/i, 'New Year’s Eve party'],
    [/\bhen\s+(?:do|party|night)\b/i, 'Hen party'],
    [/\bstag\s+(?:do|party|night)\b/i, 'Stag party'],
    [/\b(?:kids'?|children'?s)\s+(?:disco|party)\b/i, 'Kids party'],
    [/\bdisco\b/i, 'Disco'],
    [/\b(?:funeral|wake)\b/i, 'Wake'],
    [/\b(?:birthday|b'?day|b-day)\b/i, 'Birthday'],
    [/\bparty\b/i, 'Party'],
  ];

  const VENUE_WORDS = /\b(?:club|hall|hotel|inn|arms|pub|bar|centre|center|house|rooms?|park|lodge|manor|barn|social|church|school|academy|college|farm|golf|cricket|rugby|football|legion|labour|conservative|restaurant|lounge|suite|venue|village|community|marquee|gardens?|court|castle|tavern|brewery|hut|pavilion|sports|wmc|institute|scouts?|cafe|café|kitchen|bistro|grill|tap|vaults|chapel|abbey|estate|resort|spa|stadium|hq|plaza|works|mill|warehouse|ballroom|theatre|centre)\b/i;
  // A capitalised word that isn't a day or month: "Saturday" after a venue name isn't part of it.
  const CAP = "(?!(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun|January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|I|It|It's|We|From|And|But|So|Christmas|Xmas)\\b)[A-Z0-9][\\w'’&.-]*";
  const RE_VENUE_SAID = /\b[Vv]enue\s*(?:is|will\s+be|=|:|-|'s|’s)\s*(?:at\s+|in\s+)?((?:[Tt]he\s+)?[A-Z0-9][^\n.!?,;()]{2,70})/;
  const RE_VENUE_AT = new RegExp(`\\b(?:[Aa]t|@|[Ii]n)\\s+((?:[Tt]he\\s+)?${CAP}(?:\\s+(?:${CAP}|of|the|and|&|on|upon|in|de|la|le|st\\.?)){0,6})`, 'g');
  const tidyVenue = v => v
    .replace(/\s+(?:from|on|at|for|starting|start|until|till|between|around|about|which|and\s+it|it's|its|it\s+is|we|i|in)\b.*$/i, '')
    .replace(/\s+(?:on|in|at|from|for|and|the|&|of|with)$/i, '').replace(/^the\s+/, '').trim();

  /* ---------- the whole chat ---------- */
  function parse(raw, opts) {
    opts = opts || {};
    const now = opts.now ? new Date(opts.now) : new Date();
    const chat = readChat(raw, now);
    const msgs = chat.messages;

    // Who's who: you (remembered names, or anyone called Oliver) and the customer (whoever else talks most).
    const counts = {};
    msgs.forEach(x => { if (x.from) counts[x.from] = (counts[x.from] || 0) + 1; });
    const senders = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    const meList = (opts.me || []).map(s => String(s).toLowerCase());
    let me = senders.includes(opts.meName) ? opts.meName
      : senders.find(s => meList.includes(s.toLowerCase())) || senders.find(s => /\boliver\b|^you$/i.test(s)) || '';
    if (opts.meName === '') me = '';
    const customer = senders.includes(opts.customer) && opts.customer !== me ? opts.customer : senders.find(s => s !== me) || '';

    const found = {};
    const ctx = {
      today: numOfDate(now), mdy: chat.mdy, dates: [], found,
      isCustomer: m => !m.from || (customer ? m.from === customer : m.from !== me),
      set(key, value, q, strength) {
        const prev = found[key];
        if (!prev || strength >= prev.strength) found[key] = { value, quote: q, strength };
      },
    };

    // Your messages first, then the customer's, each oldest to newest: a later find replaces an earlier
    // one of the same strength, so the customer's latest word wins.
    msgs.map((m, i) => ({ m, i }))
      .sort((a, b) => (ctx.isCustomer(a.m) ? 1 : 0) - (ctx.isCustomer(b.m) ? 1 : 0) || a.i - b.i)
      .forEach(({ m, i }) => {
      const taken = findDates(m, i, msgs.length, ctx);
      findTimes(m, taken, ctx);
    });

    // Event type: the most specific match, the customer's words first.
    const custText = msgs.filter(ctx.isCustomer);
    const myText = msgs.filter(m => !ctx.isCustomer(m));
    for (const [re, label] of EVENTS) {
      let hit = null;
      for (const m of custText.concat(myText)) {
        const x = re.exec(m.text);
        if (x) { hit = { value: typeof label === 'function' ? label(x) : label, quote: quote(m.text, x.index, x.index + x[0].length) }; break; }
      }
      if (hit) { found.event = hit; break; }
    }

    // Venue: "venue is …", or "at <Something> Club/Hall/Hotel…".
    for (const m of custText.concat(myText)) {
      const x = RE_VENUE_SAID.exec(m.text);
      if (x) {
        const v = tidyVenue(x[1]);
        if (v.length >= 3 && !/^(?:tbc|tbd|not sure|undecided|unknown)/i.test(v)) { found.venue = { value: v, quote: quote(m.text, x.index, x.index + x[0].length) }; break; }
      }
    }
    if (!found.venue) {
      outer: for (const m of custText.concat(myText)) {
        RE_VENUE_AT.lastIndex = 0;
        let x;
        while ((x = RE_VENUE_AT.exec(m.text))) {
          const v = tidyVenue(x[1]);
          if (VENUE_WORDS.test(v) && !/^(?:the\s+)?(?:venue|club|hall|house|bar|pub|school|church)$/i.test(v)) { found.venue = { value: v, quote: quote(m.text, x.index, x.index + x[0].length) }; break outer; }
        }
      }
    }

    // Contact details the customer typed out, or their number if WhatsApp shows them as a number.
    const RE_PHONE = /(?:\+44\s?\(?0?\)?\s?|(?<!\d)0)(?:\d[\s-]?){9,10}(?!\d)/;
    const RE_EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
    for (const m of custText) {
      const p = RE_PHONE.exec(m.text);
      if (p && !found.phone) found.phone = { value: p[0].trim(), quote: quote(m.text, p.index, p.index + p[0].length) };
      const em = RE_EMAIL.exec(m.text);
      if (em && !found.email) found.email = { value: em[0], quote: quote(m.text, em.index, em.index + em[0].length) };
    }
    const looksLikeNumber = s => /^\+?[\d\s()-]{8,}$/.test(s || '');
    if (looksLikeNumber(customer)) found.phone = { value: customer.trim(), quote: null };

    // Name: the WhatsApp name, or the exported file's name ("WhatsApp Chat - Sarah Jones.zip").
    let name = customer && !looksLikeNumber(customer) ? customer : '';
    const fileName = String(opts.fileName || '').replace(/\.(zip|txt)$/i, '').replace(/^WhatsApp Chat\s*(?:-|with)\s*/i, '').trim();
    if (!name && fileName && !/^_?chat$/i.test(fileName)) name = looksLikeNumber(fileName) ? '' : fileName;
    if (looksLikeNumber(fileName) && !found.phone) found.phone = { value: fileName, quote: null };
    name = name.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').replace(/\s+/g, ' ').trim();

    // Dates: the same day mentioned more than once adds up; the best one goes in the form.
    const byIso = {};
    ctx.dates.forEach(d => {
      const b = byIso[d.iso];
      if (!b) byIso[d.iso] = Object.assign({ mentions: 1 }, d);
      else { b.mentions++; if (d.score > b.score) Object.assign(b, d, { mentions: b.mentions }); }
    });
    const dates = Object.values(byIso).map(d => Object.assign(d, { score: d.score + 0.5 * (d.mentions - 1) })).sort((a, b) => b.score - a.score);
    const best = dates[0];
    if (best && ((best.base >= 2.5 && best.score >= 3) || (best.base >= 2 && best.eventy))) found.date = { value: best.iso, quote: best.quote, warn: best.warn };

    Object.keys(found).forEach(k => { delete found[k].strength; });
    return {
      messages: msgs.map(m => ({ from: m.from, at: m.at, text: m.text, mine: !ctx.isCustomer(m) })),
      senders, me, customer, name, headed: chat.headed,
      found, dates: dates.slice(0, 6).map(d => ({ iso: d.iso, score: Math.round(d.score * 10) / 10, quote: d.quote, warn: d.warn, mentions: d.mentions })),
    };
  }

  root.ChatParse = { parse, isoOf, dayNum };
})(typeof window !== 'undefined' ? window : this);
