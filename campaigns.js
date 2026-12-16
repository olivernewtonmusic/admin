/* campaigns.js: the Campaigns tab. Make a poster and caption, post to the Facebook Page and Instagram,
   share to every other app, and work through Facebook groups one by one. */
(function () {
  'use strict';
  const { api, toast, fail, esc } = window.Admin;
  const $ = id => document.getElementById(id);
  const PHOTOS = [
    { key: 'hero', src: 'images/photos/hero.jpg', label: 'At the decks', fx: 50, fy: 30 },
    { key: 'gig-1', src: 'images/photos/gig-1.jpg', label: 'At a gig', fx: 55, fy: 40 },
    { key: 'studio-decks', src: 'images/photos/studio-decks.jpg', label: 'Studio decks', fx: 50, fy: 50 },
    { key: 'studio-room', src: 'images/photos/studio-room.jpg', label: 'Studio', fx: 50, fy: 50 },
    { key: 'studio-side', src: 'images/photos/studio-side.jpg', label: 'Studio, side on', fx: 50, fy: 45 },
  ];
  const STARTER = {
    eyebrow: 'Now booking', headline: 'Your party, your music', subline: 'Young DJ in Wigan',
    details: 'Birthdays · Weddings · School discos', link: 'olivernewton.uk', photo: 'hero', focusX: 50, focusY: 30,
  };
  const APPS = [
    ['Instagram', 'https://www.instagram.com/'],
    ['Facebook', 'https://www.facebook.com/'],
    ['TikTok', 'https://www.tiktok.com/upload'],
    ['YouTube posts', 'https://www.youtube.com/@olivernewtonmusic/posts'],
    ['WhatsApp', 'https://web.whatsapp.com/'],
  ];
  const FIELDS = [['cEyebrow', 'eyebrow'], ['cHeadline', 'headline'], ['cSubline', 'subline'], ['cDetails', 'details'], ['cLink', 'link']];
  const K = {
    built: false, id: '', current: null, d: Object.assign({}, STARTER), caption: '', capTouched: false,
    tags: localStorage.getItem('sra.tags') || '#WiganDJ #PartyDJ #DJ #Wigan',
    fmt: 'portrait', photos: {}, custom: null, logo: null, list: [], groups: [], meta: {}, dirty: false, files: {},
  };
  const canShareFiles = (() => {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.png', { type: 'image/png' })] })); } catch (e) { return false; }
  })();

  function loadImage(src) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove();
      return ok;
    }
  }
  const slug = () => (($('cName').value || K.d.headline || 'poster').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'poster');
  const design = () => Object.assign({}, K.d, { seed: K.d.headline });
  function assets() {
    let photo = null;
    if (K.d.photo === 'custom') photo = K.custom;
    else if (K.d.photo !== 'none') photo = K.photos[K.d.photo] || null;
    return { photo, logo: K.logo };
  }
  function fullCaption() {
    const tags = K.tags.trim();
    return (K.caption.trim() + (tags ? '\n\n' + tags : '')).trim();
  }
  function buildCaption() {
    const d = K.d;
    const head = [d.eyebrow, String(d.headline || '').replace(/\s*\n\s*/g, ' ')].filter(Boolean).join(': ');
    const lines = [];
    if (head) lines.push('🎧 ' + head);
    if (d.subline) lines.push(d.subline);
    if (d.details) lines.push(d.details);
    lines.push('');
    lines.push(d.link ? `Book now at ${d.link}` : 'Message me to book');
    return lines.join('\n').trim();
  }

  /* ---------- drawing ---------- */
  let drawQueued = false;
  function redraw() {
    if (drawQueued) return;
    drawQueued = true;
    const run = () => {
      if (!drawQueued) return;
      drawQueued = false;
      Poster.draw($('posterCv'), K.fmt, design(), assets());
      $('fmtUse').textContent = Poster.FORMATS[K.fmt].use + ` · ${Poster.FORMATS[K.fmt].w}×${Poster.FORMATS[K.fmt].h}`;
      prepareShare();
    };
    // Whichever comes first: the next frame, or a timer for when the tab isn't painting.
    requestAnimationFrame(run);
    setTimeout(run, 80);
  }
  // Phones only let a page open the share menu straight after a tap, so the files are made in advance.
  let shareTimer;
  function prepareShare() {
    if (!canShareFiles) return;
    clearTimeout(shareTimer);
    K.files = {};
    shareTimer = setTimeout(async () => {
      for (const fmt of Object.keys(Poster.FORMATS)) {
        const cv = document.createElement('canvas');
        Poster.draw(cv, fmt, design(), assets());
        K.files[fmt] = new File([await Poster.toBlob(cv, 'image/png')], `${slug()}-${fmt}.png`, { type: 'image/png' });
      }
    }, 500);
  }
  async function download(fmt) {
    const cv = document.createElement('canvas');
    Poster.draw(cv, fmt, design(), assets());
    const blob = await Poster.toBlob(cv, 'image/png');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${slug()}-${fmt}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* ---------- editor ---------- */
  function fillInputs() {
    FIELDS.forEach(([id, k]) => { $(id).value = K.d[k] || ''; });
    $('cFx').value = K.d.focusX; $('cFy').value = K.d.focusY;
    $('cCaption').value = K.caption;
    $('cTags').value = K.tags;
    paintPhotos();
    paintCount();
  }
  function paintPhotos() {
    document.querySelectorAll('#photoPick [data-photo]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.photo === K.d.photo)));
    const cb = $('photoPick').querySelector('[data-photo="custom"]');
    cb.hidden = !K.custom;
    $('focusRow').hidden = K.d.photo === 'none';
  }
  function paintCount() {
    const n = fullCaption().length;
    const tags = (fullCaption().match(/#[\p{L}\p{N}_]+/gu) || []).length;
    const warn = n > 2200 ? ' · too long for Instagram (2,200)' : tags > 30 ? ' · Instagram allows 30 hashtags' : '';
    $('capCount').textContent = `${n.toLocaleString('en-GB')} characters with hashtags${warn}`;
    $('capCount').classList.toggle('warn', !!warn);
  }
  function changed() {
    K.dirty = true;
    $('campSave').textContent = 'Save';
    if (!K.capTouched) { K.caption = buildCaption(); $('cCaption').value = K.caption; }
    paintCount();
    redraw();
    clearTimeout(K.autoTimer);
    if (K.id) K.autoTimer = setTimeout(() => save(true).catch(() => {}), 2500);
  }
  function startNew() {
    K.id = ''; K.current = null;
    K.d = Object.assign({}, STARTER);
    K.capTouched = false;
    K.caption = buildCaption();
    $('cName').value = '';
    fillInputs();
    K.dirty = false;
    $('campOpen').value = '';
    $('campDelete').hidden = true;
    redraw(); renderPost(); renderGroups();
  }
  function openCampaign(c) {
    let saved = {};
    try { saved = JSON.parse(c.design || '{}'); } catch (e) { saved = {}; }
    K.id = c.id; K.current = c;
    K.d = Object.assign({}, STARTER, { eyebrow: '', subline: '', details: '' }, saved.d || {});
    if (K.d.photo === 'custom' && !K.custom) { K.d.photo = 'none'; toast('Add your own photo again: uploads aren’t saved.'); }
    K.tags = saved.tags != null ? saved.tags : K.tags;
    K.caption = c.caption || '';
    K.capTouched = true;
    $('cName').value = c.name || '';
    fillInputs();
    K.dirty = false;
    $('campSave').textContent = 'Saved';
    $('campDelete').hidden = false;
    redraw(); renderPost(); renderGroups();
  }
  async function save(quiet) {
    const name = $('cName').value.trim() || String(K.d.headline || '').replace(/\s+/g, ' ').trim() || 'Untitled campaign';
    const res = await api('saveCampaign', { campaign: {
      id: K.id, name, headline: K.d.headline, caption: K.caption,
      design: JSON.stringify({ v: 1, d: K.d, tags: K.tags }),
    } });
    K.id = res.campaign.id;
    K.current = res.campaign;
    K.dirty = false;
    if (!$('cName').value.trim()) $('cName').value = res.campaign.name;
    const i = K.list.findIndex(c => c.id === K.id);
    if (i >= 0) K.list[i] = res.campaign; else K.list.unshift(res.campaign);
    renderList();
    $('campOpen').value = K.id;
    $('campSave').textContent = 'Saved';
    $('campDelete').hidden = false;
    if (!quiet) toast('Campaign saved');
  }
  async function ensureSaved() { if (!K.id || K.dirty) await save(true); }
  function renderList() {
    const sel = $('campOpen');
    sel.innerHTML = `<option value="">${K.list.length ? `Saved campaigns (${K.list.length})` : 'No saved campaigns yet'}</option>` +
      K.list.map(c => `<option value="${esc(c.id)}">${esc(c.name || c.headline || 'Untitled')} · ${c.status === 'Posted' ? 'posted' : 'draft'}</option>`).join('');
    sel.value = K.id || '';
  }

  /* ---------- posting ---------- */
  function renderPost() {
    const m = K.meta;
    const c = K.current || {};
    const done = [c.facebook && `<a href="${esc(c.facebook)}" target="_blank" rel="noopener">View on Facebook</a>`, c.instagram && `<a href="${esc(c.instagram)}" target="_blank" rel="noopener">View on Instagram</a>`].filter(Boolean);
    let html;
    if (!m.connected) {
      html = `<p class="muted">Connect your Facebook Page and Instagram once, then post this poster to both with one button.</p>` +
        `<button class="btn btn-grad" type="button" id="metaOpen" style="margin-top:.9rem">Connect Facebook &amp; Instagram</button>`;
    } else {
      html = `<p class="muted">Posting as <b style="color:var(--ink)">${esc(m.page)}</b>${m.instagram ? ` and <b style="color:var(--ink)">@${esc(m.instagram)}</b>` : ''}.</p>` +
        `<label class="check"><input type="checkbox" id="mFb" checked> Facebook Page</label>` +
        `<label class="check"><input type="checkbox" id="mIg"${m.hasInstagram ? ' checked' : ' disabled'}> Instagram${m.hasInstagram ? '' : ' (not linked to the Page)'}</label>` +
        `<label class="field" style="margin-top:.4rem">Picture<select id="mFmt"><option value="portrait">Post 4:5 (best for Instagram)</option><option value="square">Square</option></select></label>` +
        `<button class="btn btn-grad" type="button" id="postBtn" style="width:100%">Post now</button>` +
        `<p class="msg" id="postMsg" role="alert" style="margin-top:.6rem"></p>` +
        `<button class="text-link" type="button" id="metaOff">Disconnect</button>`;
    }
    if (done.length) html += `<p class="result">Posted: ${done.join(' · ')}</p>`;
    $('metaBox').innerHTML = html;
  }
  async function postNow() {
    const fb = $('mFb').checked;
    const ig = $('mIg').checked && K.meta.hasInstagram;
    const cap = fullCaption();
    if (!fb && !ig) { $('postMsg').textContent = 'Tick Facebook, Instagram or both.'; return; }
    if (ig && cap.length > 2200) { $('postMsg').textContent = 'The caption is over Instagram’s 2,200 characters.'; return; }
    const where = [fb && 'Facebook', ig && 'Instagram'].filter(Boolean).join(' and ');
    if (!confirm(`Post this to ${where} now? It goes public straight away.`)) return;
    const btn = $('postBtn');
    btn.disabled = true; btn.textContent = 'Posting…';
    $('postMsg').textContent = '';
    try {
      await ensureSaved();
      const cv = document.createElement('canvas');
      Poster.draw(cv, $('mFmt').value, design(), assets());
      const blob = await Poster.toBlob(cv, 'image/jpeg', 0.9);
      const b64 = await new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result).split(',')[1]); fr.onerror = reject; fr.readAsDataURL(blob); });
      const res = await api('postMeta', { id: K.id, caption: cap, image: b64, facebook: fb, instagram: ig });
      if (res.campaign) {
        K.current = res.campaign;
        const i = K.list.findIndex(c => c.id === K.id);
        if (i >= 0) K.list[i] = res.campaign;
        renderList();
      }
      renderPost();
      if (res.errors && res.errors.length) { $('postMsg').textContent = res.errors.join(' '); toast('Some of it didn’t post', true); }
      else toast(`Posted to ${where}`);
    } catch (err) {
      $('postMsg') && ($('postMsg').textContent = err.message);
      fail(err);
    } finally {
      const b = $('postBtn');
      if (b) { b.disabled = false; b.textContent = 'Post now'; }
    }
  }

  function renderShare() {
    const fmts = Object.keys(Poster.FORMATS);
    $('shareBox').innerHTML = (canShareFiles
      ? `<p class="muted">Opens the share menu with the poster in, for Instagram Stories, TikTok, WhatsApp status and anything else on this device. The caption gets copied, so paste it in.</p>` +
        `<div class="applinks">${fmts.map(f => `<button class="btn btn-ghost btn-sm" type="button" data-share="${f}">Share ${esc(Poster.FORMATS[f].label)}</button>`).join('')}</div>`
      : `<p class="muted">Download the poster, copy the caption, then open the app. On your phone, this page shares straight into the apps.</p>`) +
      `<div class="applinks"><button class="btn btn-ghost btn-sm" type="button" data-act="copyCap">Copy caption</button>` +
      APPS.map(([name, url]) => `<a class="btn btn-ghost btn-sm" href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>`).join('') + '</div>';
  }
  function share(fmt) {
    const file = K.files[fmt];
    copyText(fullCaption());
    if (!file) { toast('Still making the poster. Try again in a second.'); return; }
    // Just the picture: some apps (Instagram among them) drop the image when text comes with it.
    navigator.share({ files: [file] })
      .then(() => toast('Shared. The caption is copied if you need it.'))
      .catch(err => { if (err && err.name !== 'AbortError') fail(err); });
  }

  /* ---------- Facebook groups ---------- */
  function renderGroups() {
    const done = new Set((K.current && K.current.groups) || []);
    const n = K.groups.filter(g => done.has(g.id)).length;
    $('groupSum').textContent = K.groups.length ? `${n} of ${K.groups.length} done for this campaign` : '';
    $('groupList').innerHTML = K.groups.length ? K.groups.map(g =>
      `<div class="group-row" data-id="${esc(g.id)}">` +
      `<input type="checkbox" data-k="done" aria-label="${esc('Done: ' + g.name)}"${done.has(g.id) ? ' checked' : ''}>` +
      `<a href="${esc(g.url)}" target="_blank" rel="noopener" class="g-name">${esc(g.name)}</a>` +
      `<button class="btn btn-ghost btn-sm" type="button" data-k="open">Copy &amp; open</button>` +
      `<button class="x" type="button" data-k="del" aria-label="${esc('Remove ' + g.name)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`).join('')
      : '<p class="muted" style="margin:.5rem 0">Add the groups you post in. Each one opens with your caption copied, ready to paste.</p>';
  }
  async function markGroup(id, doneFlag) {
    await ensureSaved();
    const res = await api('markGroup', { id: K.id, groupId: id, done: doneFlag });
    K.current = res.campaign;
    renderGroups();
  }

  /* ---------- Meta connection ---------- */
  function openMeta() {
    $('metaForm').reset();
    $('mPageField').hidden = true;
    $('metaMsg').textContent = '';
    $('metaDlg').showModal();
    $('mAppId').focus();
  }

  /* ---------- wiring ---------- */
  function build() {
    K.built = true;
    $('photoPick').innerHTML = PHOTOS.map(p => `<button type="button" data-photo="${p.key}" aria-label="${esc(p.label)}" title="${esc(p.label)}"><img src="${esc(p.src)}" alt="" loading="lazy"></button>`).join('') +
      '<button type="button" data-photo="custom" aria-label="Your photo" hidden><img id="customThumb" alt=""></button>' +
      '<button type="button" class="txt" data-act="upload">Upload</button>' +
      '<button type="button" class="txt" data-photo="none">No photo</button>';
    $('fmtTabs').innerHTML = Object.keys(Poster.FORMATS).map(f => `<button type="button" role="tab" data-fmt="${f}" aria-selected="${f === K.fmt}">${esc(Poster.FORMATS[f].label)}</button>`).join('');
    K.caption = buildCaption();
    fillInputs();
    renderShare();
    renderPost();
    renderGroups();

    FIELDS.forEach(([id, k]) => $(id).addEventListener('input', () => { K.d[k] = $(id).value; changed(); }));
    $('cName').addEventListener('input', () => { K.dirty = true; $('campSave').textContent = 'Save'; });
    $('cFx').addEventListener('input', () => { K.d.focusX = +$('cFx').value; changed(); });
    $('cFy').addEventListener('input', () => { K.d.focusY = +$('cFy').value; changed(); });
    $('cCaption').addEventListener('input', () => { K.caption = $('cCaption').value; K.capTouched = true; changed(); });
    $('cTags').addEventListener('input', () => { K.tags = $('cTags').value; localStorage.setItem('sra.tags', K.tags); changed(); });
    $('capRebuild').addEventListener('click', () => { K.capTouched = false; changed(); });
    $('capCopy').addEventListener('click', async () => toast(await copyText(fullCaption()) ? 'Caption copied' : 'Couldn’t copy. Select the text and copy it.', false));
    $('photoPick').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.act === 'upload') { $('photoFile').click(); return; }
      K.d.photo = b.dataset.photo;
      const p = PHOTOS.find(x => x.key === K.d.photo);
      if (p) { K.d.focusX = p.fx; K.d.focusY = p.fy; $('cFx').value = p.fx; $('cFy').value = p.fy; }
      paintPhotos(); changed();
    });
    $('photoFile').addEventListener('change', () => {
      const file = $('photoFile').files[0];
      if (!file) return;
      const fr = new FileReader();
      fr.onload = async () => {
        K.custom = await loadImage(String(fr.result));
        if (!K.custom) { toast('That photo wouldn’t open. Try a JPEG or PNG.', true); return; }
        $('customThumb').src = String(fr.result);
        K.d.photo = 'custom'; K.d.focusX = 50; K.d.focusY = 40; $('cFx').value = 50; $('cFy').value = 40;
        paintPhotos(); changed();
      };
      fr.readAsDataURL(file);
      $('photoFile').value = '';
    });
    $('fmtTabs').addEventListener('click', e => {
      const b = e.target.closest('[data-fmt]');
      if (!b) return;
      K.fmt = b.dataset.fmt;
      document.querySelectorAll('#fmtTabs [data-fmt]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
      redraw();
    });
    $('dlOne').addEventListener('click', () => download(K.fmt).catch(fail));
    $('dlAll').addEventListener('click', async () => {
      for (const f of Object.keys(Poster.FORMATS)) { await download(f).catch(fail); await new Promise(r => setTimeout(r, 400)); }
    });
    $('campSave').addEventListener('click', () => save(false).catch(fail));
    $('campNew').addEventListener('click', () => { if (!K.dirty || confirm('Start a new campaign? Unsaved changes to this one will be lost.')) startNew(); });
    $('campDelete').addEventListener('click', async () => {
      if (!K.id || !confirm(`Delete “${$('cName').value || 'this campaign'}”? Posts already on Facebook and Instagram stay there.`)) return;
      try { await api('deleteCampaign', { id: K.id }); K.list = K.list.filter(c => c.id !== K.id); renderList(); startNew(); toast('Campaign deleted'); } catch (err) { fail(err); }
    });
    $('campOpen').addEventListener('change', () => {
      const c = K.list.find(x => x.id === $('campOpen').value);
      if (!c) return;
      if (K.dirty && K.id !== c.id && !confirm('Open another campaign? Unsaved changes will be lost.')) { $('campOpen').value = K.id; return; }
      openCampaign(c);
    });
    $('metaBox').addEventListener('click', async e => {
      if (e.target.closest('#metaOpen')) openMeta();
      else if (e.target.closest('#postBtn')) postNow();
      else if (e.target.closest('#metaOff')) {
        if (!confirm('Disconnect Facebook and Instagram? You can connect again any time.')) return;
        try { K.meta = (await api('metaDisconnect', {})).meta; renderPost(); toast('Disconnected'); } catch (err) { fail(err); }
      }
    });
    $('shareBox').addEventListener('click', async e => {
      const s = e.target.closest('[data-share]');
      if (s) { share(s.dataset.share); return; }
      if (e.target.closest('[data-act="copyCap"]')) toast(await copyText(fullCaption()) ? 'Caption copied' : 'Couldn’t copy the caption', false);
    });
    $('groupList').addEventListener('click', async e => {
      const row = e.target.closest('.group-row');
      if (!row) return;
      const g = K.groups.find(x => x.id === row.dataset.id);
      if (!g) return;
      if (e.target.closest('[data-k="open"]')) {
        copyText(fullCaption());
        window.open(g.url, '_blank', 'noopener');
        toast('Caption copied. Attach the poster, paste and post.');
        try { await markGroup(g.id, true); } catch (err) { fail(err); }
      } else if (e.target.closest('[data-k="del"]')) {
        if (!confirm(`Remove ${g.name} from your groups?`)) return;
        try { K.groups = (await api('deleteGroup', { id: g.id })).groups; renderGroups(); } catch (err) { fail(err); }
      }
    });
    $('groupList').addEventListener('change', async e => {
      const row = e.target.closest('.group-row');
      if (!row || e.target.dataset.k !== 'done') return;
      try { await markGroup(row.dataset.id, e.target.checked); } catch (err) { e.target.checked = !e.target.checked; fail(err); }
    });
    $('groupForm').addEventListener('submit', async e => {
      e.preventDefault();
      const url = $('gUrl').value.trim();
      if (!url) { $('gUrl').focus(); return; }
      try {
        K.groups = (await api('saveGroup', { group: { name: $('gName').value.trim(), url } })).groups;
        $('gName').value = ''; $('gUrl').value = '';
        renderGroups();
        toast('Group added');
      } catch (err) { fail(err); }
    });
    $('metaForm').addEventListener('submit', async e => {
      e.preventDefault();
      const body = { appId: $('mAppId').value.trim(), appSecret: $('mSecret').value.trim(), userToken: $('mToken').value.trim() };
      if (!$('mPageField').hidden && $('mPage').value) body.pageId = $('mPage').value;
      if (!body.appId || !body.appSecret || !body.userToken) { $('metaMsg').textContent = 'Fill in all three boxes.'; return; }
      $('metaGo').disabled = true; $('metaGo').textContent = 'Connecting…';
      try {
        const res = await api('metaConnect', body);
        if (res.choose) {
          $('mPage').innerHTML = res.choose.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.instagram ? ' (Instagram: ' + esc(p.instagram) + ')' : ''}</option>`).join('');
          $('mPageField').hidden = false;
          $('metaMsg').textContent = 'You manage more than one Page. Pick one, then press Connect again.';
          return;
        }
        K.meta = res.meta;
        $('metaDlg').close();
        renderPost();
        toast(`Connected to ${K.meta.page}${K.meta.instagram ? ' and @' + K.meta.instagram : ''}`);
      } catch (err) {
        $('metaMsg').textContent = err.message;
      } finally {
        $('metaGo').disabled = false; $('metaGo').textContent = 'Connect';
      }
    });

    Promise.all([Poster.ready(), loadImage('images/logo.png').then(i => { K.logo = i; }),
      ...PHOTOS.map(p => loadImage(p.src).then(i => { K.photos[p.key] = i; }))]).then(redraw);
    redraw();
  }

  async function refresh() {
    try {
      const res = await api('campaigns', {});
      K.list = res.campaigns || [];
      K.groups = res.groups || [];
      K.meta = res.meta || {};
      if (K.id) { const c = K.list.find(x => x.id === K.id); if (c) K.current = c; }
      renderList(); renderPost(); renderGroups();
    } catch (err) { if (err.code !== 'auth') fail(err); }
  }

  window.Campaigns = {
    show() { if (!K.built) build(); refresh(); },
  };
})();
