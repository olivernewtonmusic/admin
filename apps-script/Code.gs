/**
 * Song requests: the Google Sheets backend for Oliver Newton's request portals.
 *
 * Set up once (full steps in README.md):
 *  1. Make a new Google Sheet. Extensions > Apps Script. Delete what is there, paste this whole file, Save.
 *  2. Reload the sheet. Use the new "Song requests" menu: "Set up the sheet", then "Set admin password".
 *  3. In Apps Script: Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone. Deploy.
 *  4. Copy the Web app URL into config.js in both portals.
 *
 * After you change this code: Deploy > Manage deployments > pencil > Version: New version > Deploy.
 * The URL stays the same.
 */

const APP_VERSION = 1;
const MAX_REQUESTS = 250;   // per customer
const FAIL_LIMIT = { pin: 30, admin: 10 }; // wrong tries allowed per 10 minutes before everyone waits

// [key, header in the sheet, kind]. You can move columns around or add your own; the code finds them by header.
const SCHEMA = {
  Customers: [
    ['pin', 'PIN', 'text'],
    ['name', 'Name'],
    ['phone', 'Phone', 'text'],
    ['email', 'Email'],
    ['event', 'Event'],
    ['date', 'Date', 'text'],
    ['venue', 'Venue'],
    ['start', 'Start', 'text'],
    ['finish', 'Finish', 'text'],
    ['message', 'Message from customer'],
    ['notes', 'My notes'],
    ['active', 'PIN on', 'check'],
    ['created', 'Created', 'when'],
    ['seen', 'Last visit', 'when'],
  ],
  Requests: [
    ['id', 'ID', 'text'],
    ['time', 'Time', 'when'],
    ['pin', 'PIN', 'text'],
    ['customer', 'Customer'],
    ['type', 'Type', 'type'],
    ['artist', 'Artist', 'text'],
    ['title', 'Title', 'text'],
    ['version', 'Version', 'text'],
    ['note', 'Note'],
    ['status', 'Status', 'status'],
    ['songId', 'Song ID', 'text'],
  ],
  Library: [
    ['id', 'Song ID', 'text'],
    ['artist', 'Artist', 'text'],
    ['title', 'Title', 'text'],
    ['version', 'Version', 'text'],
    ['genre', 'Genre', 'text'],
    ['bpm', 'BPM'],
    ['key', 'Key', 'text'],
    ['year', 'Year'],
    ['length', 'Length (s)'],
    ['added', 'Added', 'text'],
    ['files', 'Files', 'text'],
  ],
  Campaigns: [
    ['id', 'ID', 'text'],
    ['time', 'Created', 'when'],
    ['name', 'Name', 'text'],
    ['headline', 'Headline', 'text'],
    ['caption', 'Caption', 'text'],
    ['facebook', 'Facebook post', 'text'],
    ['instagram', 'Instagram post', 'text'],
    ['groups', 'Groups done', 'text'],
    ['status', 'Status'],
    ['design', 'Design', 'text'],
  ],
  Groups: [
    ['id', 'ID', 'text'],
    ['name', 'Name', 'text'],
    ['url', 'URL', 'text'],
    ['added', 'Added', 'when'],
  ],
};
// Facebook Graph API. Meta supports each version for about two years; bump this when they retire it.
const GRAPH = 'https://graph.facebook.com/v26.0/';
const LIB_KEYS = SCHEMA.Library.map(c => c[0]);
const TYPES = { must: 'Must play', want: 'Would like', avoid: 'Do not play' };
const STATUSES = ['New', 'Added', 'Played', "Can't get"];

const ACTIONS = {
  ping: () => ({ app: 'song-requests', version: APP_VERSION }),
  // customer portal (needs a PIN)
  login: login,
  library: library,
  addRequest: addRequest,
  updateRequest: updateRequest,
  removeRequest: removeRequest,
  saveDetails: saveDetails,
  // admin portal (needs the admin password)
  adminData: adminData,
  saveCustomer: saveCustomer,
  deleteCustomer: deleteCustomer,
  setRequest: setRequest,
  deleteRequest: deleteRequest,
  adminLibrary: adminLibrary,
  uploadLibrary: uploadLibrary,
  // campaigns (admin)
  campaigns: campaigns,
  saveCampaign: saveCampaign,
  deleteCampaign: deleteCampaign,
  saveGroup: saveGroup,
  deleteGroup: deleteGroup,
  markGroup: markGroup,
  metaConnect: metaConnect,
  metaDisconnect: metaDisconnect,
  postMeta: postMeta,
};

class Problem extends Error {
  constructor(message, code) { super(message); this.code = code || 'bad'; }
}

/* ---------- web app entry points ---------- */

function doGet(e) {
  const p = (e && e.parameter) || {};
  return respond_(p.action === 'ping' || !p.action ? { action: 'ping' } : { action: 'none' });
}

function doPost(e) {
  let req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'Bad request.', code: 'bad' }); }
  return respond_(req);
}

function respond_(req) {
  try {
    const fn = Object.prototype.hasOwnProperty.call(ACTIONS, req.action) ? ACTIONS[req.action] : null;
    if (!fn) throw new Problem('Unknown action.');
    return json_(Object.assign({ ok: true }, fn(req) || {}));
  } catch (err) {
    if (err instanceof Problem) return json_({ ok: false, error: err.message, code: err.code });
    console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, error: 'The sheet hit an error: ' + (err && err.message ? err.message : err), code: 'server' });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- customer actions ---------- */

function login(req) {
  return withLock_(() => {
    const { t, c } = customer_(req);
    updateRow_(t, c, { seen: new Date() });
    return {
      customer: publicCustomer_(c),
      requests: requestsFor_(c.pin),
      library: libMeta_(),
    };
  });
}

function library(req) {
  customer_(req);
  const songs = rows_(tab_('Library'))
    .filter(s => s.id && s.title)
    .map(s => [s.id, s.artist, s.title, s.version, s.genre, num_(s.bpm), s.added]);
  return { version: libMeta_().version, songs: songs };
}

function addRequest(req) {
  return withLock_(() => {
    const { c } = customer_(req);
    const r = req.request || {};
    const type = typeKey_(r.type);
    let songId = '';
    let artist = clip_(r.artist, 200);
    let title = clip_(r.title, 200);
    let version = clip_(r.version, 200);
    if (r.songId) {
      const song = findSong_(String(r.songId));
      if (song) { songId = song.id; artist = song.artist; title = song.title; version = song.version; }
    }
    if (!title) throw new Problem('Add the name of the song.');

    const t = tab_('Requests');
    const mine = rows_(t).filter(x => x.pin === c.pin);
    const same = songId
      ? mine.find(x => x.songId === songId)
      : mine.find(x => !x.songId && norm_(x.title) === norm_(title) && norm_(x.artist) === norm_(artist));
    const note = r.note === undefined ? undefined : clip_(r.note, 300);

    if (same) {
      const patch = { type: TYPES[type] };
      if (note !== undefined) patch.note = note;
      updateRow_(t, same, patch);
    } else {
      if (mine.length >= MAX_REQUESTS) throw new Problem('Your list is full (' + MAX_REQUESTS + ' songs). Remove some first.');
      const id = /^r[a-z0-9]{6,20}$/.test(String(r.id || '')) && !rows_(t).some(x => x.id === r.id) ? r.id : newId_();
      addRow_(t, {
        id: id, time: new Date(), pin: c.pin, customer: c.name, type: TYPES[type],
        artist: artist, title: title, version: version, note: note || '', status: 'New', songId: songId,
      });
    }
    return { requests: requestsFor_(c.pin) };
  });
}

function updateRequest(req) {
  return withLock_(() => {
    const { c } = customer_(req);
    const t = tab_('Requests');
    const row = rows_(t).find(x => x.id === String(req.id || '') && x.pin === c.pin);
    if (!row) throw new Problem('That song is no longer on your list. Refresh the page.', 'gone');
    const patch = {};
    if (req.type !== undefined) patch.type = TYPES[typeKey_(req.type)];
    if (req.note !== undefined) patch.note = clip_(req.note, 300);
    updateRow_(t, row, patch);
    return { requests: requestsFor_(c.pin) };
  });
}

function removeRequest(req) {
  return withLock_(() => {
    const { c } = customer_(req);
    const t = tab_('Requests');
    const row = rows_(t).find(x => x.id === String(req.id || '') && x.pin === c.pin);
    if (row) t.sh.deleteRow(row._row);
    return { requests: requestsFor_(c.pin) };
  });
}

function saveDetails(req) {
  return withLock_(() => {
    const { t, c } = customer_(req);
    const d = req.details || {};
    const patch = {};
    [['name', 120], ['phone', 40], ['email', 160], ['venue', 200], ['start', 20], ['finish', 20], ['message', 2000]]
      .forEach(([k, max]) => { if (d[k] !== undefined) patch[k] = clip_(d[k], max); });
    if (patch.name === '') delete patch.name;
    const oldName = c.name;
    updateRow_(t, c, patch);
    if (patch.name && patch.name !== oldName) renameInRequests_(c.pin, c.pin, patch.name);
    const fresh = rows_(t).find(x => x.pin === c.pin);
    return { customer: publicCustomer_(fresh) };
  });
}

function customer_(req) {
  const pin = normPin_(req.pin);
  if (!/^\d{4}$/.test(pin)) throw new Problem('Enter your 4-digit PIN.', 'pin');
  guard_('pin');
  const t = tab_('Customers');
  const c = rows_(t).find(r => r.pin === pin);
  if (!c) {
    fail_('pin');
    throw new Problem("That PIN didn't work. Check the message from Oliver and try again.", 'pin');
  }
  if (!isOn_(c.active)) throw new Problem('This PIN has been switched off. Message Oliver if you still need it.', 'off');
  return { t: t, c: c };
}

function publicCustomer_(c) {
  const out = {};
  ['name', 'phone', 'email', 'event', 'date', 'venue', 'start', 'finish', 'message'].forEach(k => { out[k] = c[k]; });
  return out;
}

function requestsFor_(pin) {
  return rows_(tab_('Requests')).filter(r => r.pin === pin && r.title).map(publicRequest_);
}

function publicRequest_(r) {
  return {
    id: r.id, time: r.time, type: typeKey_(r.type), songId: r.songId,
    artist: r.artist, title: r.title, version: r.version, note: r.note, status: r.status || 'New',
  };
}

/* ---------- admin actions ---------- */

function adminData(req) {
  admin_(req);
  withLock_(() => fillMissingPins_());
  const customers = rows_(tab_('Customers')).filter(c => c.pin || c.name).map(c => {
    const o = Object.assign({}, c);
    delete o._row;
    o.active = isOn_(c.active);
    return o;
  });
  const requests = rows_(tab_('Requests')).filter(r => r.title).map(r => Object.assign(publicRequest_(r), { pin: r.pin, customer: r.customer }));
  return {
    customers: customers,
    requests: requests,
    library: libMeta_(),
    sheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl(),
  };
}

function saveCustomer(req) {
  admin_(req);
  return withLock_(() => {
    const t = tab_('Customers');
    const all = rows_(t);
    const c = req.customer || {};
    const orig = normPin_(req.pin);
    const existing = orig ? all.find(r => r.pin === orig) : null;
    if (orig && !existing) throw new Problem('That customer is no longer in the sheet. Refresh and try again.', 'gone');

    let pin = normPin_(c.pin);
    if (pin) {
      if (!/^\d{4}$/.test(pin)) throw new Problem('The PIN must be 4 digits.');
      const clash = all.find(r => r.pin === pin && r !== existing);
      if (clash) throw new Problem('PIN ' + pin + ' already belongs to ' + (clash.name || 'someone else') + '.');
    } else {
      pin = existing && existing.pin ? existing.pin : newPin_(all);
    }

    const data = { pin: pin, active: c.active === undefined ? (existing ? isOn_(existing.active) : true) : c.active !== false };
    [['name', 120], ['phone', 40], ['email', 160], ['event', 160], ['date', 20], ['venue', 200],
      ['start', 20], ['finish', 20], ['message', 2000], ['notes', 2000]]
      .forEach(([k, max]) => { if (c[k] !== undefined) data[k] = clip_(c[k], max); });
    if (!(data.name || (existing && existing.name))) throw new Problem('Add the customer’s name.');

    if (existing) {
      const oldPin = existing.pin;
      const oldName = existing.name;
      updateRow_(t, existing, data);
      const newName = data.name || oldName;
      if (pin !== oldPin || newName !== oldName) renameInRequests_(oldPin, pin, newName);
    } else {
      data.created = new Date();
      addRow_(t, data);
    }
    const saved = rows_(t).find(r => r.pin === pin);
    const out = Object.assign({}, saved);
    delete out._row;
    out.active = isOn_(saved.active);
    return { customer: out };
  });
}

function deleteCustomer(req) {
  admin_(req);
  return withLock_(() => {
    const pin = normPin_(req.pin);
    const t = tab_('Customers');
    const c = rows_(t).find(r => r.pin === pin);
    if (!c) throw new Problem('That customer is already gone.', 'gone');
    const rt = tab_('Requests');
    const theirs = rows_(rt).filter(r => r.pin === pin).map(r => r._row).sort((a, b) => b - a);
    theirs.forEach(row => rt.sh.deleteRow(row));
    t.sh.deleteRow(c._row);
    return { deleted: pin, requestsDeleted: theirs.length };
  });
}

function setRequest(req) {
  admin_(req);
  return withLock_(() => {
    const t = tab_('Requests');
    const row = rows_(t).find(x => x.id === String(req.id || ''));
    if (!row) throw new Problem('That request is gone. Refresh.', 'gone');
    const patch = {};
    if (req.status !== undefined) {
      if (STATUSES.indexOf(req.status) < 0) throw new Problem('Unknown status.');
      patch.status = req.status;
    }
    if (req.type !== undefined) patch.type = TYPES[typeKey_(req.type)];
    if (req.note !== undefined) patch.note = clip_(req.note, 300);
    updateRow_(t, row, patch);
    const fresh = rows_(t).find(x => x.id === row.id);
    return { request: Object.assign(publicRequest_(fresh), { pin: fresh.pin, customer: fresh.customer }) };
  });
}

function deleteRequest(req) {
  admin_(req);
  return withLock_(() => {
    const t = tab_('Requests');
    const row = rows_(t).find(x => x.id === String(req.id || ''));
    if (row) t.sh.deleteRow(row._row);
    return { deleted: String(req.id || '') };
  });
}

function adminLibrary(req) {
  admin_(req);
  const songs = rows_(tab_('Library')).filter(s => s.id).map(s => LIB_KEYS.map(k => s[k]));
  return { keys: LIB_KEYS, songs: songs, library: libMeta_() };
}

function uploadLibrary(req) {
  admin_(req);
  const songs = req.songs;
  if (!Array.isArray(songs) || !songs.length) throw new Problem('No songs to upload.');
  if (songs.length > 30000) throw new Problem('That is more than 30,000 songs. Pick a smaller playlist.');
  return withLock_(() => {
    const t = tab_('Library');
    const numeric = { bpm: 1, year: 1, length: 1 };
    const seen = {};
    const values = [];
    songs.forEach(s => {
      if (!Array.isArray(s)) return;
      const row = new Array(t.width).fill('');
      LIB_KEYS.forEach((k, i) => {
        let v = s[i];
        if (numeric[k]) v = num_(v);
        else v = clip_(v, k === 'files' ? 45000 : 300);
        row[t.cols[k]] = toCell_(v);
      });
      const id = row[t.cols.id];
      if (!id || seen[id]) return;
      seen[id] = true;
      values.push(row);
    });
    const sh = t.sh;
    const last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, t.width).clearContent();
    ensureRows_(t, values.length + 1);
    sh.getRange(2, 1, values.length, t.width).setValues(values);
    const props = PropertiesService.getScriptProperties();
    props.setProperty('LIB_VERSION', String(Date.now()));
    props.setProperty('LIB_UPDATED', new Date().toISOString());
    return { library: libMeta_() };
  });
}

function admin_(req) {
  guard_('admin');
  const pw = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD');
  if (!pw) throw new Problem('No admin password yet. In the Google Sheet use Song requests > Set admin password.', 'nopass');
  if (String(req.password || '') !== pw) {
    fail_('admin');
    throw new Problem('Wrong password.', 'auth');
  }
}

/* ---------- campaigns ---------- */

function campaigns(req) {
  admin_(req);
  return {
    campaigns: rows_(tab_('Campaigns')).filter(c => c.id).map(publicCampaign_).reverse(),
    groups: rows_(tab_('Groups')).filter(g => g.id && g.url).map(g => ({ id: g.id, name: g.name, url: g.url })),
    meta: metaStatus_(),
  };
}

function publicCampaign_(c) {
  let groups = [];
  try { groups = JSON.parse(c.groups || '[]'); } catch (e) { groups = []; }
  return {
    id: c.id, time: c.time, name: c.name, headline: c.headline, caption: c.caption,
    facebook: c.facebook, instagram: c.instagram, groups: groups, status: c.status || 'Draft', design: c.design,
  };
}

function saveCampaign(req) {
  admin_(req);
  return withLock_(() => {
    const c = req.campaign || {};
    const t = tab_('Campaigns');
    const data = {
      name: clip_(c.name, 120), headline: clip_(c.headline, 200), caption: clip_(c.caption, 2400), design: clip_(c.design, 20000),
    };
    if (!data.name) data.name = data.headline || 'Untitled campaign';
    const existing = c.id ? rows_(t).find(x => x.id === String(c.id)) : null;
    let id;
    if (existing) {
      updateRow_(t, existing, data);
      id = existing.id;
    } else {
      id = 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
      addRow_(t, Object.assign({ id: id, time: new Date(), status: 'Draft', groups: '[]' }, data));
    }
    return { campaign: publicCampaign_(rows_(t).find(x => x.id === id)) };
  });
}

function deleteCampaign(req) {
  admin_(req);
  return withLock_(() => {
    const t = tab_('Campaigns');
    const row = rows_(t).find(x => x.id === String(req.id || ''));
    if (row) t.sh.deleteRow(row._row);
    return { deleted: String(req.id || '') };
  });
}

function saveGroup(req) {
  admin_(req);
  return withLock_(() => {
    const g = req.group || {};
    const url = clip_(g.url, 300);
    if (!/^https:\/\/(www\.|m\.|web\.)?facebook\.com\/groups\/[^\s]+$/i.test(url)) {
      throw new Problem('Paste the group\u2019s address, like https://www.facebook.com/groups/wiganevents');
    }
    const t = tab_('Groups');
    if (rows_(t).some(x => x.url === url)) throw new Problem('That group is already on the list.');
    const id = 'g' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    addRow_(t, { id: id, name: clip_(g.name, 120) || url.replace(/^.*\/groups\//i, '').replace(/\/.*$/, ''), url: url, added: new Date() });
    return { groups: rows_(t).filter(x => x.id && x.url).map(x => ({ id: x.id, name: x.name, url: x.url })) };
  });
}

function deleteGroup(req) {
  admin_(req);
  return withLock_(() => {
    const t = tab_('Groups');
    const row = rows_(t).find(x => x.id === String(req.id || ''));
    if (row) t.sh.deleteRow(row._row);
    return { groups: rows_(t).filter(x => x.id && x.url).map(x => ({ id: x.id, name: x.name, url: x.url })) };
  });
}

function markGroup(req) {
  admin_(req);
  return withLock_(() => {
    const t = tab_('Campaigns');
    const row = rows_(t).find(x => x.id === String(req.id || ''));
    if (!row) throw new Problem('Save the campaign first.', 'gone');
    let done = [];
    try { done = JSON.parse(row.groups || '[]'); } catch (e) { done = []; }
    const gid = String(req.groupId || '');
    done = done.filter(x => x !== gid);
    if (req.done) done.push(gid);
    updateRow_(t, row, { groups: JSON.stringify(done) });
    return { campaign: publicCampaign_(rows_(t).find(x => x.id === row.id)) };
  });
}

/* Facebook Page + Instagram. The tokens live in Script Properties, never in the web page. */

function metaStatus_() {
  const p = PropertiesService.getScriptProperties();
  return {
    connected: !!p.getProperty('META_PAGE_TOKEN'),
    page: p.getProperty('META_PAGE_NAME') || '',
    instagram: p.getProperty('META_IG_USERNAME') || '',
    hasInstagram: !!p.getProperty('META_IG_ID'),
  };
}

function metaConnect(req) {
  admin_(req);
  const appId = clip_(req.appId, 40);
  const secret = clip_(req.appSecret, 100);
  const token = clip_(req.userToken, 2000);
  if (!appId || !secret || !token) throw new Problem('Fill in the App ID, the App secret and the access token.');
  const ex = graph_('GET', 'oauth/access_token', { grant_type: 'fb_exchange_token', client_id: appId, client_secret: secret, fb_exchange_token: token });
  const pages = (graph_('GET', 'me/accounts', {
    fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '100', access_token: ex.access_token,
  }).data) || [];
  if (!pages.length) throw new Problem('That token can\u2019t see any Facebook Pages. When you make it, tick pages_show_list and choose your Page.');
  const page = req.pageId ? pages.find(x => x.id === String(req.pageId)) : pages.length === 1 ? pages[0] : null;
  if (!page) {
    return { choose: pages.map(x => ({ id: x.id, name: x.name, instagram: x.instagram_business_account ? x.instagram_business_account.username || 'linked' : '' })) };
  }
  const ig = page.instagram_business_account || {};
  const props = PropertiesService.getScriptProperties();
  props.setProperty('META_PAGE_ID', page.id);
  props.setProperty('META_PAGE_NAME', page.name || '');
  props.setProperty('META_PAGE_TOKEN', page.access_token);
  props.setProperty('META_IG_ID', ig.id || '');
  props.setProperty('META_IG_USERNAME', ig.username || '');
  props.setProperty('META_USER_TOKEN', ex.access_token);
  return { meta: metaStatus_() };
}

function metaDisconnect(req) {
  admin_(req);
  const props = PropertiesService.getScriptProperties();
  ['META_PAGE_ID', 'META_PAGE_NAME', 'META_PAGE_TOKEN', 'META_IG_ID', 'META_IG_USERNAME', 'META_USER_TOKEN']
    .forEach(k => props.deleteProperty(k));
  return { meta: metaStatus_() };
}

function postMeta(req) {
  admin_(req);
  const props = PropertiesService.getScriptProperties();
  const pageId = props.getProperty('META_PAGE_ID');
  const pageToken = props.getProperty('META_PAGE_TOKEN');
  const igId = props.getProperty('META_IG_ID');
  if (!pageToken) throw new Problem('Connect Facebook and Instagram first.', 'nometa');
  const wantFb = !!req.facebook;
  const wantIg = !!req.instagram;
  if (!wantFb && !wantIg) throw new Problem('Tick Facebook, Instagram or both.');
  if (wantIg && !igId) throw new Problem('No Instagram professional account is linked to your Facebook Page.');
  const caption = clip_(req.caption, 2200);
  let bytes;
  try { bytes = Utilities.base64Decode(String(req.image || '')); } catch (e) { bytes = null; }
  if (!bytes || bytes.length < 1000) throw new Problem('The poster didn\u2019t arrive. Try again.');
  if (bytes.length > 8000000) throw new Problem('The poster is too big for Instagram (8 MB).');
  const blob = Utilities.newBlob(bytes, 'image/jpeg', 'poster.jpg');
  const out = { facebook: '', instagram: '', errors: [] };

  // Facebook: posts the photo, or uploads it hidden so Instagram has a public address to fetch it from.
  let photo = null;
  try {
    photo = graph_('POST', pageId + '/photos', {
      source: blob, message: wantFb ? caption : '', published: wantFb ? 'true' : 'false', access_token: pageToken,
    });
    if (wantFb) out.facebook = 'https://www.facebook.com/' + (photo.post_id || photo.id);
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    out.errors.push('Facebook: ' + e.message);
  }

  if (wantIg && !photo) {
    out.errors.push('Instagram: not posted, because Instagram fetches the picture from the Facebook upload.');
  } else if (wantIg) {
    try {
      const info = graph_('GET', photo.id, { fields: 'images', access_token: pageToken });
      const biggest = (info.images || []).slice().sort((a, b) => b.width - a.width)[0];
      if (!biggest || !biggest.source) throw new Problem('Facebook didn\u2019t give back a picture address for Instagram.');
      const box = graphIg_('POST', igId + '/media', { image_url: biggest.source, caption: caption });
      let status = '';
      for (let i = 0; i < 15; i++) {
        status = graphIg_('GET', box.id, { fields: 'status_code' }).status_code;
        if (status === 'FINISHED' || status === 'ERROR' || status === 'EXPIRED') break;
        Utilities.sleep(2000);
      }
      if (status !== 'FINISHED') throw new Problem('Instagram couldn\u2019t process the picture (' + (status || 'no answer') + ').');
      const published = graphIg_('POST', igId + '/media_publish', { creation_id: box.id });
      let link = '';
      try { link = graphIg_('GET', published.id, { fields: 'permalink' }).permalink; } catch (e) { link = ''; }
      out.instagram = link || 'https://www.instagram.com/' + (props.getProperty('META_IG_USERNAME') || '');
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      out.errors.push('Instagram: ' + e.message);
    }
  }

  if (req.id) {
    withLock_(() => {
      const t = tab_('Campaigns');
      const row = rows_(t).find(x => x.id === String(req.id));
      if (!row) return;
      const patch = {};
      if (out.facebook) patch.facebook = out.facebook;
      if (out.instagram) patch.instagram = out.instagram;
      if (out.facebook || out.instagram) patch.status = 'Posted';
      updateRow_(t, row, patch);
      out.campaign = publicCampaign_(rows_(t).find(x => x.id === row.id));
    });
  }
  return out;
}

function graph_(method, path, params) {
  const opts = { method: method === 'GET' ? 'get' : 'post', muteHttpExceptions: true };
  let url = GRAPH + path;
  if (method === 'GET') {
    url += '?' + Object.keys(params).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(params[k])).join('&');
  } else {
    opts.payload = params;
  }
  const res = UrlFetchApp.fetch(url, opts);
  let body;
  try { body = JSON.parse(res.getContentText()); } catch (e) { body = null; }
  if (!body) throw new Problem('Facebook sent back something unexpected (' + res.getResponseCode() + ').', 'meta');
  if (body.error) {
    const p = new Problem('Facebook said: ' + (body.error.error_user_msg || body.error.message || 'unknown error'), 'meta');
    p.meta = body.error;
    throw p;
  }
  return body;
}

// Instagram calls try the Page token first, then the user token if Meta says the Page token can't do it.
// Whichever works is used for the rest of the post.
let igTokenFirst_ = 0;
function graphIg_(method, path, params) {
  const props = PropertiesService.getScriptProperties();
  const tokens = [props.getProperty('META_PAGE_TOKEN'), props.getProperty('META_USER_TOKEN')].filter(Boolean);
  if (igTokenFirst_ && tokens.length > 1) tokens.reverse();
  let last = null;
  for (let i = 0; i < tokens.length; i++) {
    try {
      const out = graph_(method, path, Object.assign({}, params, { access_token: tokens[i] }));
      if (tokens[i] === props.getProperty('META_USER_TOKEN') && tokens.length > 1) igTokenFirst_ = 1;
      return out;
    } catch (e) {
      last = e;
      if (!(e instanceof Problem) || !e.meta || [10, 100, 190, 200].indexOf(Number(e.meta.code)) < 0) throw e;
    }
  }
  throw last || new Problem('Facebook and Instagram aren\u2019t connected.', 'nometa');
}

/* ---------- sheet menu (run from inside the Google Sheet) ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Song requests')
    .addItem('Set up the sheet', 'setupSheet')
    .addItem('Set admin password', 'setAdminPassword')
    .addItem('Give PINs to new customers', 'givePins')
    .addToUi();
}

function setupSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SCHEMA).forEach(name => setupTab_(ss, name));
  const blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);
  ss.toast('Customers, Requests, Library, Campaigns and Groups tabs are ready.', 'Song requests');
}

function setAdminPassword() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('Admin password', 'Type the password you will use on the admin page (6 characters or more).', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const pw = res.getResponseText().trim();
  if (pw.length < 6) { ui.alert('Use at least 6 characters.'); return; }
  PropertiesService.getScriptProperties().setProperty('ADMIN_PASSWORD', pw);
  ui.alert('Saved. Use this password to log in to the admin page.');
}

function givePins() {
  const n = withLock_(() => fillMissingPins_());
  SpreadsheetApp.getActiveSpreadsheet().toast(n ? 'Gave PINs to ' + n + ' customer' + (n === 1 ? '' : 's') + '.' : 'Everyone already has a PIN.', 'Song requests');
}

/* ---------- sheet helpers ---------- */

function setupTab_(ss, name) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  const schema = SCHEMA[name];
  const lastCol = sh.getLastColumn();
  const head = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(v => String(v).trim()) : [];
  schema.forEach(([, label]) => { if (head.indexOf(label) < 0) head.push(label); });
  if (sh.getMaxColumns() < head.length) sh.insertColumnsAfter(sh.getMaxColumns(), head.length - sh.getMaxColumns());
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#141417').setFontColor('#10daa4');
  sh.setFrozenRows(1);
  const t = { sh: sh, head: head, width: head.length, cols: {}, name: name };
  schema.forEach(([key, label]) => { t.cols[key] = head.indexOf(label); });
  formatRows_(t, 2, sh.getMaxRows() - 1);
  return t;
}

function formatRows_(t, start, count) {
  if (count < 1) return;
  SCHEMA[t.name].forEach(([key, , kind]) => {
    if (!kind) return;
    const r = t.sh.getRange(start, t.cols[key] + 1, count, 1);
    if (kind === 'text') r.setNumberFormat('@');
    else if (kind === 'when') r.setNumberFormat('d mmm yyyy, hh:mm');
    else if (kind === 'check') r.setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    else if (kind === 'type') r.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(Object.keys(TYPES).map(k => TYPES[k]), true).setAllowInvalid(true).build());
    else if (kind === 'status') r.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).setAllowInvalid(true).build());
  });
}

function ensureRows_(t, lastRowNeeded) {
  const max = t.sh.getMaxRows();
  if (lastRowNeeded <= max) return;
  const add = Math.max(lastRowNeeded - max, 200);
  t.sh.insertRowsAfter(max, add);
  formatRows_(t, max + 1, add);
}

function tab_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(name);
  if (!sh) return setupTab_(ss, name);
  const lastCol = sh.getLastColumn();
  const head = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(v => String(v).trim()) : [];
  const t = { sh: sh, head: head, width: head.length, cols: {}, name: name };
  let missing = false;
  SCHEMA[name].forEach(([key, label]) => {
    t.cols[key] = head.indexOf(label);
    if (t.cols[key] < 0) missing = true;
  });
  return missing ? setupTab_(ss, name) : t;
}

function rows_(t) {
  const n = t.sh.getLastRow() - 1;
  if (n < 1) return [];
  const values = t.sh.getRange(2, 1, n, t.width).getValues();
  const out = [];
  values.forEach((v, i) => {
    const o = { _row: i + 2 };
    Object.keys(t.cols).forEach(k => { o[k] = fromCell_(v[t.cols[k]], k); });
    out.push(o);
  });
  return out;
}

function addRow_(t, obj) {
  const row = t.sh.getLastRow() + 1;
  ensureRows_(t, row);
  const values = new Array(t.width).fill('');
  Object.keys(obj).forEach(k => { if (t.cols[k] >= 0) values[t.cols[k]] = toCell_(obj[k]); });
  t.sh.getRange(row, 1, 1, t.width).setValues([values]);
}

function updateRow_(t, rowObj, patch) {
  const keys = Object.keys(patch).filter(k => t.cols[k] >= 0);
  if (!keys.length) return;
  const range = t.sh.getRange(rowObj._row, 1, 1, t.width);
  const values = range.getValues()[0];
  keys.forEach(k => { values[t.cols[k]] = toCell_(patch[k]); });
  range.setValues([values]);
  keys.forEach(k => { rowObj[k] = patch[k] instanceof Date ? patch[k].toISOString() : patch[k]; });
}

function renameInRequests_(oldPin, newPin, name) {
  const t = tab_('Requests');
  rows_(t).filter(r => r.pin === oldPin).forEach(r => updateRow_(t, r, { pin: newPin, customer: name }));
}

function fillMissingPins_() {
  const t = tab_('Customers');
  const all = rows_(t);
  let n = 0;
  all.forEach(c => {
    if (!c.name && !c.pin) return;
    const patch = {};
    if (!c.pin) { patch.pin = newPin_(all); c.pin = patch.pin; n++; }
    if (c.active === '') patch.active = true;
    if (!c.created) patch.created = new Date();
    updateRow_(t, c, patch);
  });
  return n;
}

function findSong_(id) {
  const t = tab_('Library');
  const n = t.sh.getLastRow() - 1;
  if (n < 1) return null;
  const ids = t.sh.getRange(2, t.cols.id + 1, n, 1).getValues();
  for (let i = 0; i < n; i++) {
    if (String(ids[i][0]) !== id) continue;
    const v = t.sh.getRange(i + 2, 1, 1, t.width).getValues()[0];
    const o = { _row: i + 2 };
    Object.keys(t.cols).forEach(k => { o[k] = fromCell_(v[t.cols[k]], k); });
    return o;
  }
  return null;
}

function libMeta_() {
  const props = PropertiesService.getScriptProperties();
  const t = tab_('Library');
  return {
    count: Math.max(t.sh.getLastRow() - 1, 0),
    version: props.getProperty('LIB_VERSION') || '0',
    updated: props.getProperty('LIB_UPDATED') || '',
  };
}

/* ---------- small helpers ---------- */

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw new Problem('The sheet is busy. Try again in a moment.', 'busy');
  try { return fn(); } finally { lock.releaseLock(); }
}

function guard_(kind) {
  const n = Number(CacheService.getScriptCache().get('fails_' + kind) || 0);
  if (n >= FAIL_LIMIT[kind]) throw new Problem('Too many wrong tries. Wait 10 minutes, then try again.', 'locked');
}

function fail_(kind) {
  const cache = CacheService.getScriptCache();
  const key = 'fails_' + kind;
  cache.put(key, String(Number(cache.get(key) || 0) + 1), 600);
}

function newPin_(rows) {
  const used = {};
  rows.forEach(r => { if (r.pin) used[r.pin] = true; });
  for (let i = 0; i < 2000; i++) {
    const p = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
    if (!used[p] && !boringPin_(p)) return p;
  }
  throw new Problem('There are no free PINs left. Delete some old customers.');
}

function boringPin_(p) {
  return /^(\d)\1{3}$/.test(p) || /^(\d\d)\1$/.test(p) || '01234567890'.indexOf(p) >= 0 || '09876543210'.indexOf(p) >= 0;
}

function newId_() {
  return 'r' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
}

function normPin_(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  return /^\d{1,4}$/.test(s) ? s.padStart(4, '0') : s;
}

function typeKey_(v) {
  const s = String(v || '').toLowerCase();
  if (s === 'must' || s.indexOf('must') === 0) return 'must';
  if (s === 'avoid' || s.indexOf('do not') === 0 || s.indexOf("don't") === 0) return 'avoid';
  return 'want';
}

function isOn_(v) {
  return v === true || v === '' || v === undefined || /^(true|yes|y|1|on)$/i.test(String(v));
}

function clip_(v, max) {
  return String(v === undefined || v === null ? '' : v).trim().slice(0, max);
}

function num_(v) {
  const n = Number(v);
  return v === '' || v === null || v === undefined || !isFinite(n) ? '' : Math.round(n * 100) / 100;
}

function norm_(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

// Text that starts with = + - @ would turn into a formula, so it gets Sheets' text marker (a leading apostrophe).
// A leading apostrophe of our own gets one too, so "'Til I Collapse" survives.
function toCell_(v) {
  if (typeof v === 'string' && /^['=+\-@]/.test(v)) return "'" + v;
  return v;
}

function fromCell_(v, key) {
  if (v instanceof Date) {
    const tz = Session.getScriptTimeZone();
    if (key === 'date') return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    if (key === 'start' || key === 'finish') return Utilities.formatDate(v, tz, 'HH:mm');
    return v.toISOString();
  }
  if (key === 'pin') return normPin_(v);
  if (typeof v === 'string') return /^'['=+\-@]/.test(v) ? v.slice(1) : v;
  return v;
}
