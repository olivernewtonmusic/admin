/* rekordbox.js: reads a rekordbox "Export Collection in xml format" file and tidies it into
   the song list customers see. Clean/Dirty copies and DJ formats (Extended Mix, Intro, Radio Edit...)
   are merged into one song; remixes and mashups stay separate. */
(function (root) {
  'use strict';

  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function decode(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        try { return String.fromCodePoint(n); } catch (_) { return m; }
      }
      return Object.prototype.hasOwnProperty.call(ENT, e) ? ENT[e] : m;
    });
  }

  function attrs(s) {
    const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    const o = {};
    let m;
    while ((m = re.exec(s))) o[m[1]] = decode(m[2] !== undefined ? m[2] : m[3]);
    return o;
  }

  /* ---------- XML ---------- */

  function parse(xml) {
    if (xml.indexOf('<DJ_PLAYLISTS') < 0 || xml.indexOf('<COLLECTION') < 0) {
      throw new Error("That isn't a rekordbox collection file. In rekordbox use File > Export Collection in xml format.");
    }
    const TAG = /<(\/?)(NODE|TRACK|COLLECTION|PLAYLISTS)\b((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
    const tracks = [];
    const byId = {};
    const byLoc = {};
    const lists = [];
    const stack = [];
    let section = '';
    let m;
    while ((m = TAG.exec(xml))) {
      const closing = m[1] === '/';
      const name = m[2];
      if (name === 'COLLECTION' || name === 'PLAYLISTS') {
        section = closing || m[4] === '/' ? '' : name;
        continue;
      }
      if (section === 'COLLECTION') {
        if (name === 'TRACK' && !closing) {
          const a = attrs(m[3]);
          tracks.push(a);
          if (a.TrackID) byId[a.TrackID] = a;
          if (a.Location) byLoc[a.Location] = a;
        }
      } else if (section === 'PLAYLISTS') {
        if (name === 'NODE') {
          if (closing) {
            const done = stack.pop();
            if (done && done.list && done.list.keys.length) lists.push(done.list);
            continue;
          }
          const a = attrs(m[3]);
          const frame = { name: a.Name || '', folder: a.Type === '0' };
          if (!frame.folder) {
            frame.list = { name: frame.name, path: stack.slice(1).map(f => f.name).join(' / '), keyType: a.KeyType || '0', keys: [] };
          }
          if (m[4] !== '/') stack.push(frame);
        } else if (name === 'TRACK' && !closing) {
          const top = stack[stack.length - 1];
          if (top && top.list) {
            const a = attrs(m[3]);
            if (a.Key) top.list.keys.push(a.Key);
          }
        }
      }
    }
    const playlists = lists.map(l => {
      const map = l.keyType === '1' ? byLoc : byId;
      const seen = new Set();
      const list = [];
      l.keys.forEach(k => { const t = map[k]; if (t && !seen.has(t)) { seen.add(t); list.push(t); } });
      return { name: l.name, path: l.path, tracks: list };
    }).filter(p => p.tracks.length);
    return { tracks: tracks, playlists: playlists };
  }

  /* ---------- tidying titles ---------- */

  const FORMAT_WORDS = new Set((
    'extended original radio club short long album single main dj tmu clean dirty explicit quick hit qh ' +
    'intro outro edit mix version full length in out hype transition acapella acappella acap instrumental inst ' +
    'starter redrum remaster remastered mono stereo cut vocal dub bar bars bpm hq hd official video audio ' +
    'lyric lyrics clip ver vers super the a and w with throwback urban uk orignal origional'
  ).split(' '));
  const VERSION_WORD = /\b(remix|rmx|mix|edit|intro|retouch|mashup|mash up|bootleg|rework|re-?edit|re-?work|flip|vip|refix|version|cover|blend|remake|remode|redux|live|acoustic|sped up|slowed|dub|vs\.?|x)\b/i;

  function classify(group) {
    const g = group.trim();
    if (!g) return 'drop';
    if (/^(?:super\s+)?clean(?:\s+(?:version|edit))?$/i.test(g)) return 'clean';
    if (/^(?:dirty|explicit|uncensored)(?:\s+(?:version|edit))?$/i.test(g)) return 'dirty';
    if (/^(?:feat\.?|ft\.?|featuring)\s+/i.test(g)) return 'feat';
    if (/^tmu\b/i.test(g)) return /\b(?:dirty|explicit)\b/i.test(g) ? 'dirty' : /\bclean\b/i.test(g) ? 'clean' : 'format';
    const words = g.toLowerCase().replace(/[-–—_/,&+.:]/g, ' ').split(/\s+/).filter(Boolean);
    if (words.length && words.every(w => FORMAT_WORDS.has(w) || /^\d+$/.test(w))) {
      if (words.indexOf('dirty') >= 0 || words.indexOf('explicit') >= 0) return 'dirty';
      if (words.indexOf('clean') >= 0) return 'clean';
      return 'format';
    }
    if (VERSION_WORD.test(g)) return 'version';
    return 'title';
  }

  function tidy(rawTitle, rawArtist) {
    let title = String(rawTitle || '').replace(/\s+/g, ' ').trim();
    let artist = String(rawArtist || '').replace(/\s+/g, ' ').trim();
    let clean = false;
    let dirty = false;
    const versions = [];
    const feats = [];
    const take = (kind, text) => {
      if (kind === 'clean') clean = true;
      else if (kind === 'dirty') dirty = true;
      else if (kind === 'feat') feats.push(text.replace(/^(?:feat\.?|ft\.?|featuring)\s+/i, '').trim());
      else if (kind === 'version') versions.push(text.trim());
    };
    // groups like (Extended Mix), [Explicit] or (NEIRO & Flave (FR) Remix)
    title = title.replace(/\s*[([]((?:[^()[\]]|[([][^()[\]]*[)\]])*)[)\]]/g, (whole, inner) => {
      const kind = classify(inner);
      if (kind === 'title') return whole;
      take(kind, inner);
      return '';
    });
    // "Title - Extended Mix", "Title - Clean"
    for (let i = 0; i < 3; i++) {
      const mm = title.match(/^(.+?)\s+[-–]\s+([^-–]+)$/);
      if (!mm) break;
      const kind = classify(mm[2]);
      if (kind === 'title') break;
      take(kind, mm[2]);
      title = mm[1];
    }
    title = title.replace(/\s+/g, ' ').trim() || String(rawTitle || '').trim();
    if (feats.length && artist) {
      const low = artist.toLowerCase();
      feats.forEach(f => { if (f && low.indexOf(f.toLowerCase()) < 0) artist += ' ft ' + f; });
    }
    return { title: title, artist: artist, version: versions.join(' · '), clean: clean, dirty: dirty };
  }

  function fromFilename(path) {
    let base = String(path || '').split('/').pop().replace(/\.[a-z0-9]{2,5}$/i, '');
    base = base.replace(/^(?:clean|dirty)\s+-\s+/i, '').replace(/^\d{1,3}\s*[.)_-]\s*/, '').replace(/_/g, ' ');
    const parts = base.split(/\s+-\s+/);
    if (parts.length >= 2) return { artist: parts[0], title: parts.slice(1).join(' - ') };
    return { artist: '', title: base };
  }

  function locationToPath(loc) {
    let p = String(loc || '').replace(/^file:\/\/localhost/i, '').replace(/^file:\/\//i, '');
    try { p = decodeURIComponent(p); } catch (_) { /* keep as is */ }
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
    return p;
  }

  function key(s) {
    return String(s || '').toLowerCase()
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');
  }
  function artistKey(a) {
    return key(String(a || '').replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i, ''));
  }

  function hash(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
  }

  function songs(tracks, opts) {
    const minLength = opts && opts.minLength !== undefined ? opts.minLength : 60;
    const map = new Map();
    const ids = new Set();
    let skipped = 0;
    tracks.forEach(t => {
      const length = parseInt(t.TotalTime, 10) || 0;
      if (minLength && length && length < minLength) { skipped++; return; }
      let name = t.Name;
      let artist = t.Artist;
      const path = locationToPath(t.Location);
      if (!name) { const f = fromFilename(path); name = f.title; artist = artist || f.artist; }
      if (!name) { skipped++; return; }
      const td = tidy(name, artist);
      const k = artistKey(td.artist) + '|' + key(td.title) + '|' + key(td.version);
      let s = map.get(k);
      if (!s) {
        let id = 's' + hash(k);
        while (ids.has(id)) id += 'x';
        ids.add(id);
        s = { id: id, artist: td.artist, title: td.title, version: td.version, genre: '', bpm: '', key: '', year: '', length: 0, added: '', files: [], clean: false, dirty: false };
        map.set(k, s);
      }
      if (!s.genre && t.Genre) s.genre = t.Genre.trim();
      const bpm = parseFloat(t.AverageBpm);
      if (!s.bpm && bpm > 0) s.bpm = Math.round(bpm * 10) / 10;
      if (!s.key && t.Tonality) s.key = t.Tonality;
      const year = parseInt(t.Year, 10);
      if (!s.year && year > 1900) s.year = year;
      if (length > s.length) s.length = length;
      if (t.DateAdded && t.DateAdded > s.added) s.added = t.DateAdded;
      if (path && s.files.indexOf(path) < 0) s.files.push(path);
      if (td.clean) s.clean = true;
      if (td.dirty) s.dirty = true;
    });
    return { songs: Array.from(map.values()), skipped: skipped };
  }

  // Same order as LIB_KEYS in Code.gs
  function toRows(list) {
    return list.map(s => [s.id, s.artist, s.title, s.version, s.genre, s.bpm, s.key, s.year, s.length || '', s.added, s.files.join('\n')]);
  }

  root.Rekordbox = { parse: parse, songs: songs, toRows: toRows, tidy: tidy, locationToPath: locationToPath };
})(typeof window !== 'undefined' ? window : this);
