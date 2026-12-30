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
  Payments: [
    ['id', 'ID', 'text'],
    ['created', 'Created', 'when'],
    ['pin', 'PIN', 'text'],
    ['customer', 'Customer', 'text'],
    ['description', 'For', 'text'],
    ['amount', 'Amount', 'money'],
    ['due', 'Pay by', 'text'],
    ['status', 'Status', 'paystatus'],
    ['method', 'Paid with', 'text'],
    ['paid', 'Paid on', 'when'],
    ['paidAmount', 'Amount paid', 'money'],
    ['refunded', 'Refunded', 'money'],
    ['notes', 'My notes', 'text'],
    ['intent', 'Stripe payment', 'text'],
    ['session', 'Stripe page open', 'text'],
    ['attempt', 'Last Stripe page', 'text'],
  ],
};
// Facebook Graph API. Meta supports each version for about two years; bump this when they retire it.
const GRAPH = 'https://graph.facebook.com/v26.0/';
// Stripe. Payment links open this page, and the version pins how Stripe's answers look.
const PAY_PAGE = 'https://olivernewton.uk/pay/';
const STRIPE_VERSION = '2024-06-20';
const PAY_MAX = 10000; // pounds, to catch a slipped decimal point
const PAY_STATUSES = ['Unpaid', 'Processing', 'Part paid', 'Paid', 'Disputed', 'Refunded', 'Cancelled'];
const SETTLED = ['Part paid', 'Paid', 'Disputed', 'Refunded']; // money has come in, so the link can't be paid again
const RECHECK = ['Part paid', 'Paid', 'Disputed']; // asked about again, to catch refunds and disputes
const RECHECK_DAYS = 180;     // card disputes can arrive months after a payment
const RECHECK_PER_VISIT = 25; // payments asked about each time the Payments tab opens
// Each pay-page visit can ask Stripe something, and Google allows 20,000 such calls a day on a free account.
// These caps (per 6 hours) stop one link, or a script hammering the page, from using them all up.
const PUBLIC_STRIPE = { link: 40, all: 1000 };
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
  // payments (admin)
  payments: payments,
  savePayment: savePayment,
  setPayment: setPayment,
  // the pay page (needs the payment's link)
  paymentInfo: paymentInfo,
  startPayment: startPayment,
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
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}') || {}; }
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
  withLock_(() => customer_(req)); // one at a time, so a burst of guesses can't slip past the wrong-PIN count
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
    payments: paymentList_(),
    stripe: stripeStatus_(),
    sheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl(),
    device: deviceFor_(req),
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
      if (pin !== oldPin || newName !== oldName) {
        renameInRequests_(oldPin, pin, newName);
        // Payments follow a new PIN, but only unpaid ones take the new name: the rest keep the name they were paid under.
        movePayments_(oldPin, p => Object.assign({ pin: pin }, payStatus_(p.status) === 'Unpaid' ? { customer: newName } : {}));
      }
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
    movePayments_(pin, { pin: '' }); // keep the payment records, but don't let the next person with this PIN inherit them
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
  const pw = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD');
  if (!pw) throw new Problem('No admin password yet. In the Google Sheet use Song requests > Set admin password.', 'nopass');
  // A device that has logged in before keeps its own count of wrong tries, so someone guessing can't lock Oliver out.
  const dev = knownDevice_(req.device);
  // The count is checked and added to in one step, so guesses sent all at once can't slip in before they're counted.
  withLock_(() => {
    guard_('admin', dev);
    if (String(req.password || '') !== pw) {
      fail_('admin', dev);
      throw new Problem('Wrong password.', 'auth');
    }
  });
}

/* Devices that have logged in. Each one gets a long random token, kept in its browser; only a hash of it is kept here.
   The token alone doesn't log anyone in: it only means wrong tries from elsewhere can't lock that device out. */
function devices_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('ADMIN_DEVICES') || '[]'); } catch (e) { return []; }
}

function knownDevice_(token) {
  const t = String(token || '');
  if (!/^[a-f0-9]{32}$/.test(t)) return '';
  const h = digest_(t);
  return devices_().indexOf(h) >= 0 ? h : '';
}

// Only called after the password was right.
function deviceFor_(req) {
  if (knownDevice_(req.device)) return String(req.device);
  const token = Utilities.getUuid().replace(/-/g, '').toLowerCase();
  withLock_(() => {
    const list = devices_().concat(digest_(token)).slice(-20); // the 20 most recent devices
    PropertiesService.getScriptProperties().setProperty('ADMIN_DEVICES', JSON.stringify(list));
  });
  return token;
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

/* ---------- payments (Stripe) ---------- */

/* How a payment works: the admin page adds a row to the Payments tab and gets a link to PAY_PAGE. That page asks
   for the row by its long random ID, and "Pay" opens a Stripe Checkout page made here from the amount in the
   sheet, so nobody can change the price in their browser. A row only turns to Paid once Stripe itself says so.
   The Stripe key lives in Script Properties, never in the sheet or a web page. */

function payments(req) {
  admin_(req);
  const warnings = [];
  if (stripeKey_()) {
    const all = rows_(tab_('Payments')).filter(p => p.id);
    // Catch anyone who paid and closed the tab before coming back to the site.
    const waiting = all.filter(p => p.session && ['Unpaid', 'Processing'].indexOf(payStatus_(p.status)) >= 0);
    for (let i = 0; i < waiting.length; i++) {
      try { checkPayment_(waiting[i]); } catch (e) {
        if (!(e instanceof Problem)) throw e;
        warnings.push(e.message);
        break;
      }
    }
    // Ask again about recent card payments, so a refund or a dispute made in Stripe shows up here.
    const cache = CacheService.getScriptCache();
    const mode = stripeStatus_().test ? 'Stripe (test)' : 'Stripe';
    const since = Date.now() - RECHECK_DAYS * 864e5;
    const paid = all.filter(p => /^pi_/.test(p.intent || '') && p.method === mode && RECHECK.indexOf(payStatus_(p.status)) >= 0 &&
      new Date(p.paid).getTime() > since && !cache.get('rc_' + p.id)).slice(0, RECHECK_PER_VISIT);
    for (let i = 0; i < paid.length; i++) {
      try { recheckPaid_(paid[i]); } catch (e) {
        if (!(e instanceof Problem)) throw e;
        if (e.stripe === 'resource_missing') { cache.put('rc_' + paid[i].id, '1', 21600); continue; } // made with another account
        warnings.push(e.status === 403
          ? 'Your Stripe key can\u2019t check for refunds and disputes yet. Make a new restricted key that also has Charges and Disputes set to Read, then connect it in the sheet (Song requests > Connect Stripe).'
          : e.message);
        break;
      }
    }
  }
  return { payments: paymentList_(), stripe: stripeStatus_(), warning: warnings.join(' ') };
}

/* A card payment can be refunded or disputed (a chargeback) in Stripe later on. This asks Stripe and updates the row.
   A dispute that's still open, or that was lost, shows as Disputed; a won one goes back to Paid. */
function recheckPaid_(p) {
  const pi = stripe_('GET', 'payment_intents/' + encodeURIComponent(p.intent), { 'expand[]': 'latest_charge' });
  const ch = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  let disputed = false;
  if (ch && ch.disputed) {
    const d = (stripe_('GET', 'disputes', { payment_intent: pi.id, limit: 1 }).data || [])[0];
    disputed = !d || ['won', 'warning_closed'].indexOf(d.status) < 0;
  }
  const refunded = ch ? ch.amount_refunded || 0 : 0;
  const full = !!ch && refunded > 0 && refunded >= ch.amount;
  patchPayment_(p.id, row => {
    const now = payStatus_(row.status);
    if (row.intent !== p.intent || RECHECK.indexOf(now) < 0) return null;
    const status = disputed ? 'Disputed' : full ? 'Refunded' : paidPence_(row) < pence0_(row.amount) ? 'Part paid' : 'Paid';
    const patch = {};
    if (status !== now) patch.status = status;
    if (pence0_(row.refunded) !== refunded) patch.refunded = refunded ? refunded / 100 : '';
    return Object.keys(patch).length ? patch : null;
  });
  CacheService.getScriptCache().put('rc_' + p.id, '1', 3600); // at most once an hour each
}

function savePayment(req) {
  admin_(req);
  if (!stripeKey_()) throw new Problem('Connect Stripe first.', 'nostripe');
  return withLock_(() => {
    const d = req.payment || {};
    const pin = normPin_(d.pin);
    const c = pin ? rows_(tab_('Customers')).find(x => x.pin === pin) : null;
    if (pin && !c) throw new Problem('That customer is no longer in the sheet. Refresh and try again.', 'gone');
    const name = c ? c.name : clip_(d.customer, 120);
    const description = clip_(d.description, 200);
    const due = clip_(d.due, 10);
    if (!name) throw new Problem('Add the customer\u2019s name.');
    if (!description) throw new Problem('Say what the payment is for.');
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Problem('That pay-by date isn\u2019t right.');
    const id = Utilities.getUuid().replace(/-/g, '').toLowerCase(); // the link's only key, so it has to be unguessable
    addRow_(tab_('Payments'), {
      id: id, created: new Date(), pin: pin, customer: name, description: description,
      amount: pence_(d.amount) / 100, due: due, status: 'Unpaid', notes: clip_(d.notes, 1000),
    });
    return { payment: adminPayment_(findPayment_(id)) };
  });
}

function setPayment(req) {
  admin_(req);
  const to = String(req.to || '');
  let p = findPayment_(req.id);
  if (!p) throw new Problem('That payment is gone. Refresh.', 'gone');
  if (to === 'refunded') {
    if (['Paid', 'Part paid'].indexOf(payStatus_(p.status)) < 0) throw new Problem('Only a paid payment can be marked as refunded.');
    return { payment: adminPayment_(patchPayment_(p.id, row => (['Paid', 'Part paid'].indexOf(payStatus_(row.status)) < 0 ? null : { status: 'Refunded' }))) };
  }
  if (to === 'accept') { // they paid less than asked, and Oliver is happy with that
    if (payStatus_(p.status) !== 'Part paid') throw new Problem('Only a part-paid payment can be accepted.');
    return {
      payment: adminPayment_(patchPayment_(p.id, row => (payStatus_(row.status) !== 'Part paid' ? null : {
        status: 'Paid', amount: paidPence_(row) / 100,
        notes: clip_('Asked for ' + gbp_(pence0_(row.amount)) + ', accepted ' + gbp_(paidPence_(row)) + '. ' + row.notes, 1000),
      }))),
    };
  }
  if (to !== 'cancelled' && to !== 'paid') throw new Problem('Unknown change.');
  // Close their Stripe page first, so they can't pay a link that's been cancelled or settled in cash.
  closeCheckout_(p);
  p = patchPayment_(p.id, row => {
    if (row.session) throw new Problem('They\u2019ve just opened the payment page again. Try once more.', 'busy');
    if (payStatus_(row.status) !== 'Unpaid') return null;
    return to === 'paid' ? { status: 'Paid', method: 'Cash or bank transfer', paid: new Date() } : { status: 'Cancelled' };
  });
  return { payment: adminPayment_(p) };
}

function closeCheckout_(p) {
  const got = checkPayment_(p);
  const status = payStatus_(got.p.status);
  if (SETTLED.indexOf(status) >= 0) throw new Problem('They\u2019ve already paid this one. Refresh to see it.', 'paid');
  if (status === 'Processing') throw new Problem('A payment is going through on this one. Wait for it to finish.', 'processing');
  if (status !== 'Unpaid') throw new Problem('That payment is already ' + status.toLowerCase() + '.', 'settled');
  if (!got.open) return;
  try { stripe_('POST', 'checkout/sessions/' + got.open.id + '/expire', {}); } catch (e) {
    if (!(e instanceof Problem)) throw e;
    // Usually means they paid a second ago, so look again before giving up.
    const again = checkPayment_(findPayment_(p.id));
    if (payStatus_(again.p.status) !== 'Unpaid') throw new Problem('They\u2019ve just paid this one. Refresh to see it.', 'paid');
    if (again.open) throw e;
  }
  patchPayment_(p.id, row => (row.session === got.open.id ? { session: '' } : null));
}

/* The pay page (anyone with the link) */

function paymentInfo(req) {
  let p = linkPayment_(req);
  if (p.session && stripeBudget_(p.id)) { // over the cap, it shows what the sheet already knows
    try { p = checkPayment_(p).p; } catch (e) { console.error(e && e.message ? e.message : e); }
  }
  return { payment: publicPayment_(p) };
}

function startPayment(req) {
  let p = linkPayment_(req);
  if (!stripeBudget_(p.id)) throw new Problem('Too many tries for now. Wait a few minutes and try again, or message Oliver.', 'slow');
  try {
    const got = checkPayment_(p);
    p = got.p;
    if (payStatus_(p.status) !== 'Unpaid') return { payment: publicPayment_(p) };
    const pence = pence_(p.amount);
    if (got.open) {
      if (got.open.amount_total === pence) return { url: got.open.url };
      closeCheckout_(p); // the amount was changed in the sheet since they last opened it
      p = findPayment_(p.id);
    }
    const params = checkoutParams_(p, pence);
    // Pressing Pay twice sends the same idempotency key, so Stripe hands back the same page. "attempt" is the last
    // page made, so once that one has run out the key changes and a new page gets made.
    const s = stripe_('POST', 'checkout/sessions', params, { idempotency: digest_([form_(params), stripeKey_(), p.attempt].join('|')) });
    p = patchPayment_(p.id, row => (payStatus_(row.status) === 'Unpaid' ? { session: s.id, attempt: s.id } : { attempt: s.id }));
    if (p.session !== s.id) { // cancelled or settled in the meantime
      stripe_('POST', 'checkout/sessions/' + s.id + '/expire', {});
      return { payment: publicPayment_(p) };
    }
    return { url: s.url };
  } catch (e) {
    if (!(e instanceof Problem) || e.code === 'busy') throw e;
    // They paid in another tab a moment ago: show that, not an error.
    if (e.code === 'paid' || e.code === 'processing') return { payment: publicPayment_(findPayment_(p.id) || p) };
    console.error('Payment ' + p.id.slice(0, 6) + '\u2026: ' + e.message); // the real reason is for Oliver, not the customer
    throw new Problem('Card payments aren\u2019t working right now. Message Oliver and he\u2019ll sort it.', 'stripe');
  }
}

function checkoutParams_(p, pence) {
  // No customer_email here: Stripe would show it to anyone the link is forwarded to, and wouldn't let them change it.
  return {
    mode: 'payment',
    submit_type: 'pay',
    locale: 'en-GB',
    client_reference_id: p.id,
    success_url: PAY_PAGE + '?p=' + p.id + '&done=1',
    cancel_url: PAY_PAGE + '?p=' + p.id,
    'line_items[0][quantity]': 1,
    'line_items[0][price_data][currency]': 'gbp',
    'line_items[0][price_data][unit_amount]': pence,
    'line_items[0][price_data][product_data][name]': clip_(p.description, 200) || 'DJ booking',
    'payment_intent_data[description]': clip_([p.customer, p.description].filter(Boolean).join(': '), 350),
    'metadata[payment]': p.id,
    'payment_intent_data[metadata][payment]': p.id,
  };
}

/* Asks Stripe about a payment and writes any news to the sheet.
   Gives back the up-to-date row, plus the Stripe page if it's still open. */
function checkPayment_(p) {
  if (!p.session || SETTLED.indexOf(payStatus_(p.status)) >= 0) return { p: p, open: null };
  let s;
  try { s = stripe_('GET', 'checkout/sessions/' + encodeURIComponent(p.session), { 'expand[]': 'payment_intent' }); } catch (e) {
    // Made with a different key, so the key connected now can't see it.
    if (e instanceof Problem && e.stripe === 'resource_missing' && payStatus_(p.status) === 'Unpaid') {
      // A test page can't take real money, so it can be forgotten.
      if (/^cs_test_/.test(p.session)) return { p: patchPayment_(p.id, row => (row.session === p.session ? { session: '' } : null)), open: null };
      // A live one might still be paid. Forgetting it here would mean the money arrives unseen and they get asked twice.
      throw new Problem((p.customer || 'A customer') + '\u2019s payment link is paused, because it has a live Stripe page that the key you\u2019ve connected can\u2019t see. ' +
        'Connect the key it was made with again. If that key is gone, check Stripe for the payment, wait a day for the page to run out, then clear the payment\u2019s \u201cStripe page open\u201d cell in the sheet.', 'stripe');
    }
    throw e;
  }
  if (s.client_reference_id !== p.id || s.currency !== 'gbp') throw new Problem('The Stripe page in the sheet belongs to a different payment (' + p.customer + '). Clear its "Stripe page open" cell.', 'stripe');
  const pi = s.payment_intent && typeof s.payment_intent === 'object' ? s.payment_intent : {};
  if (s.payment_status === 'paid') {
    // The amount asked for stays as it was. If a Stripe page opened before the amount went up gets paid, it's Part paid.
    return {
      p: patchPayment_(p.id, row => (SETTLED.indexOf(payStatus_(row.status)) >= 0 ? null : {
        status: s.amount_total < pence0_(row.amount) ? 'Part paid' : 'Paid',
        method: s.livemode ? 'Stripe' : 'Stripe (test)', paidAmount: s.amount_total / 100,
        paid: pi.created ? new Date(pi.created * 1000) : new Date(), intent: pi.id || '',
      })),
      open: null,
    };
  }
  if (s.status === 'open') return { p: p, open: s };
  // Finished but not paid: a slow method like a bank debit is on its way, or it bounced.
  const bounced = ['requires_payment_method', 'canceled'].indexOf(pi.status) >= 0;
  const patch = s.status === 'complete' && !bounced ? { status: 'Processing', intent: pi.id || '' } : { status: 'Unpaid', session: '' };
  return {
    p: patchPayment_(p.id, row => (row.session === p.session && ['Unpaid', 'Processing'].indexOf(payStatus_(row.status)) >= 0 ? patch : null)),
    open: null,
  };
}

// Finds the row again inside the lock, since rows can move while Stripe is answering.
function patchPayment_(id, makePatch) {
  return withLock_(() => {
    const t = tab_('Payments');
    const row = rows_(t).find(x => x.id === id);
    if (!row) throw new Problem('That payment is no longer in the sheet.', 'gone');
    const patch = makePatch(row);
    if (patch) updateRow_(t, row, patch);
    return row;
  });
}

function findPayment_(id) {
  return rows_(tab_('Payments')).find(x => x.id && x.id === String(id || '')) || null;
}

function linkPayment_(req) {
  const id = String(req.id || '');
  const p = /^[a-f0-9]{32}$/.test(id) ? findPayment_(id) : null;
  if (!p) throw new Problem('That payment link isn\u2019t right. Check the message from Oliver, or ask him for a new one.', 'nolink');
  return p;
}

function publicPayment_(p) {
  const status = payStatus_(p.status);
  return {
    first: String(p.customer || '').trim().split(/\s+/)[0] || '',
    description: p.description, amount: money_(p.amount), due: p.due, status: status, paid: p.paid,
    paidAmount: SETTLED.indexOf(status) >= 0 ? paidPence_(p) / 100 : 0,
    // Once paid, what counts is how it was paid, not which key is connected now.
    test: SETTLED.indexOf(status) >= 0 ? /test/i.test(String(p.method || '')) : stripeStatus_().test,
  };
}

function adminPayment_(p) {
  const status = payStatus_(p.status);
  const o = Object.assign({}, p, {
    amount: money_(p.amount), status: status, link: PAY_PAGE + '?p=' + p.id,
    paidAmount: SETTLED.indexOf(status) >= 0 ? paidPence_(p) / 100 : 0, refunded: pence0_(p.refunded) / 100,
  });
  delete o._row; delete o.session; delete o.attempt;
  return o;
}

function paymentList_() {
  return rows_(tab_('Payments')).filter(p => p.id).map(adminPayment_).reverse();
}

function payStatus_(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return 'Unpaid';
  // Anything unexpected typed into the sheet counts as cancelled, so it can't be paid by accident.
  return PAY_STATUSES.find(x => x.toLowerCase() === s) || 'Cancelled';
}

function money_(v) {
  const n = Number(String(v === undefined || v === null ? '' : v).replace(/[\u00a3,\s]/g, ''));
  return isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

// Pounds in a cell, as whole pence (0 if blank). Sums and comparisons use these, since 1.10 * 100 isn't quite 110.
function pence0_(v) { return Math.round(money_(v) * 100); }

// What came in, in pence. Rows from before the "Amount paid" column was added count as paid in full.
function paidPence_(p) {
  return p.paidAmount === '' || p.paidAmount === undefined || p.paidAmount === null ? pence0_(p.amount) : pence0_(p.paidAmount);
}

function gbp_(pence) { return '\u00a3' + (pence / 100).toFixed(2).replace(/\.00$/, ''); }

// Counts a pay-page call that may ask Stripe something. False once this link, or everyone together, is over the cap.
function stripeBudget_(id) {
  const cache = CacheService.getScriptCache();
  const one = 'sb_' + id;
  const got = cache.getAll([one, 'sb_all']);
  const n = Number(got[one] || 0);
  const all = Number(got.sb_all || 0);
  if (n >= PUBLIC_STRIPE.link || all >= PUBLIC_STRIPE.all) return false;
  const next = {};
  next[one] = String(n + 1);
  next.sb_all = String(all + 1);
  cache.putAll(next, 21600);
  return true;
}

function pence_(v) {
  const n = Math.round(money_(v) * 100);
  if (n < 100) throw new Problem('The amount has to be at least \u00a31.');
  if (n > PAY_MAX * 100) throw new Problem('That\u2019s more than \u00a3' + PAY_MAX + '. Check the amount.');
  return n;
}

// patch is the change to make, or a function that gives it for each payment
function movePayments_(oldPin, patch) {
  const t = tab_('Payments');
  rows_(t).filter(p => p.pin && p.pin === oldPin).forEach(p => updateRow_(t, p, typeof patch === 'function' ? patch(p) : patch));
}

/* Stripe itself */

function stripeKey_() { return PropertiesService.getScriptProperties().getProperty('STRIPE_KEY') || ''; }

function stripeStatus_() {
  const key = stripeKey_();
  return { connected: !!key, test: /^.k_test_/.test(key) };
}

// The key can only be set from inside the Google Sheet, which needs Oliver's Google login. If the admin page could do
// it, anyone who got hold of the admin password could point every payment link at their own Stripe account.
function connectStripe() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('Connect Stripe', 'Paste your restricted key (it starts rk_test_ or rk_live_).', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  try {
    const stuck = setStripeKey_(clip_(res.getResponseText(), 300));
    ui.alert((stripeStatus_().test ? 'Connected in test mode. No real money will move.' : 'Connected. Payment links now take real money.') + stuckText_(stuck));
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    ui.alert('Not connected. ' + e.message);
  }
}

function disconnectStripe() {
  const ui = SpreadsheetApp.getUi();
  if (ui.alert('Disconnect Stripe?', 'Links you\u2019ve sent will stop taking payments until you connect again.', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  const stuck = stripeKey_() ? closeOpenPages_() : 0;
  PropertiesService.getScriptProperties().deleteProperty('STRIPE_KEY');
  ui.alert('Disconnected. Any Stripe payment pages customers had open have been closed.' + stuckText_(stuck));
}

function stuckText_(n) {
  return n ? '\n\n' + n + ' payment link' + (n === 1 ? '' : 's') + ' had a Stripe page that couldn\u2019t be closed. ' +
    'If a customer pays one, the money still reaches Stripe, but it may not show here: check Stripe\u2019s Payments list for the next day.' : '';
}

function setStripeKey_(key) {
  if (/^sk_live_/.test(key)) throw new Problem('That\u2019s your full secret key, which can also send refunds and payouts. Make a restricted key instead (it starts rk_live_).');
  if (/^pk_/.test(key)) throw new Problem('That\u2019s the publishable key. You need a restricted key (it starts rk_live_ or rk_test_).');
  if (!/^(rk_live|rk_test|sk_test)_\w+$/.test(key)) throw new Problem('That doesn\u2019t look like a Stripe key. It starts rk_live_ or rk_test_.');
  // Try everything the payments need, so a missing permission shows up now and not on a customer.
  const s = stripe_('POST', 'checkout/sessions', checkoutParams_({ id: 'connection-check', description: 'Connection check' }, 100), { key: key });
  stripe_('GET', 'checkout/sessions/' + s.id, { 'expand[]': 'payment_intent' }, { key: key });
  stripe_('GET', 'payment_intents', { limit: 1 }, { key: key });
  stripe_('GET', 'charges', { limit: 1 }, { key: key });  // refunds
  stripe_('GET', 'disputes', { limit: 1 }, { key: key }); // chargebacks
  stripe_('POST', 'checkout/sessions/' + s.id + '/expire', {}, { key: key });
  // Close the pages the old key made before swapping, since the new key may not be able to see them.
  const old = stripeKey_();
  const stuck = old && old !== key ? closeOpenPages_() : 0;
  PropertiesService.getScriptProperties().setProperty('STRIPE_KEY', key);
  return stuck;
}

// Closes every Stripe page a customer has open, using the key connected now. Gives back how many couldn't be closed.
function closeOpenPages_() {
  let stuck = 0;
  rows_(tab_('Payments')).filter(p => p.id && p.session && payStatus_(p.status) === 'Unpaid').forEach(p => {
    try { closeCheckout_(p); } catch (e) {
      if (!(e instanceof Problem)) throw e;
      if (['paid', 'processing', 'settled'].indexOf(e.code) < 0) stuck++; // ones that turned out to be paid are fine
    }
  });
  return stuck;
}

function stripe_(method, path, params, opt) {
  const key = (opt && opt.key) || stripeKey_();
  if (!key) throw new Problem('Connect Stripe first.', 'nostripe');
  const opts = {
    method: method === 'GET' ? 'get' : 'post', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + key, 'Stripe-Version': STRIPE_VERSION },
  };
  if (opt && opt.idempotency) opts.headers['Idempotency-Key'] = opt.idempotency;
  let url = 'https://api.stripe.com/v1/' + path;
  if (method === 'GET') url += '?' + form_(params);
  else { opts.contentType = 'application/x-www-form-urlencoded'; opts.payload = form_(params); }
  let res;
  try { res = UrlFetchApp.fetch(url, opts); } catch (e) { throw new Problem('Couldn\u2019t reach Stripe. Try again in a minute.', 'stripe'); }
  let body;
  try { body = JSON.parse(res.getContentText()); } catch (e) { body = null; }
  if (!body) throw new Problem('Stripe sent back something unexpected (' + res.getResponseCode() + ').', 'stripe');
  if (body.error) {
    const p = new Problem('Stripe said: ' + (body.error.message || 'unknown error'), 'stripe');
    p.stripe = body.error.code || '';
    p.status = res.getResponseCode(); // 403 means the key is missing a permission
    throw p;
  }
  return body;
}

function form_(params) {
  return Object.keys(params).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(params[k])).join('&');
}

function digest_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .slice(0, 12).map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
}

/* ---------- sheet menu (run from inside the Google Sheet) ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Song requests')
    .addItem('Set up the sheet', 'setupSheet')
    .addItem('Set admin password', 'setAdminPassword')
    .addItem('Give PINs to new customers', 'givePins')
    .addSeparator()
    .addItem('Connect Stripe', 'connectStripe')
    .addItem('Disconnect Stripe', 'disconnectStripe')
    .addToUi();
}

function setupSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SCHEMA).forEach(name => setupTab_(ss, name));
  const blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);
  ss.toast('Customers, Requests, Library, Campaigns, Groups and Payments tabs are ready.', 'Song requests');
}

function setAdminPassword() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('Admin password', 'Type the password you will use on the admin page (12 characters or more). Three random words work well.', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const pw = res.getResponseText().trim();
  if (pw.length < 12) { ui.alert('Use at least 12 characters.'); return; }
  const props = PropertiesService.getScriptProperties();
  props.setProperty('ADMIN_PASSWORD', pw);
  props.deleteProperty('ADMIN_DEVICES'); // a new password starts the list of known devices again
  ui.alert('Saved. Use this password to log in to the admin page. You\u2019ll need to log in again on each device.');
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
    else if (kind === 'money') r.setNumberFormat('\u00a3#,##0.00');
    else if (kind === 'paystatus') r.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(PAY_STATUSES, true).setAllowInvalid(true).build());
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
  // Payments are left alone here: customers rename themselves through this too, and mustn't be able to change your records.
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

// "device" gives a device that has logged in before a count of its own (see admin_).
function guard_(kind, device) {
  const n = Number(CacheService.getScriptCache().get('fails_' + kind + (device ? '_' + device : '')) || 0);
  if (n >= FAIL_LIMIT[kind]) throw new Problem('Too many wrong tries. Wait 10 minutes, then try again.', 'locked');
}

function fail_(kind, device) {
  const cache = CacheService.getScriptCache();
  const key = 'fails_' + kind + (device ? '_' + device : '');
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
