/* Sidewall Shared Store: Auth, IndexedDB Library, ID3/Filename Parser & Media Helpers */
(function (global) {
  'use strict';

  const USERS_KEY = 'sidewall_users_v1';
  const SESSION_KEY = 'sidewall_session_v1';
  const DB_NAME = 'sidewall_library_v1';
  const DB_VERSION = 1;

  // ---- Utilities ----
  function uid(prefix = 'id') {
    if (global.crypto && crypto.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function slugify(str) {
    return String(str || 'untitled')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'record';
  }

  function lum(hex) {
    const h = String(hex || '#17181c').replace('#', '');
    if (h.length !== 6) return 0.5;
    const n = parseInt(h, 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  function shade(hex, k) {
    const h = String(hex || '#17181c').replace('#', '');
    const n = parseInt(h.length === 6 ? h : '17181c', 16);
    const f = v => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
    return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255]
      .map(v => f(v).toString(16).padStart(2, '0')).join('');
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function generateAvatarDataUrl(name, bgColor) {
    const initials = String(name || 'SW')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(p => p[0] ? p[0].toUpperCase() : '')
      .join('') || 'SW';
    const c = bgColor || '#17181c';
    const fg = lum(c) < 0.55 ? '#ffffff' : '#17181c';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="${c}"/><text x="40" y="47" text-anchor="middle" font-family="Manrope,Helvetica,Arial,sans-serif" font-weight="700" font-size="26" fill="${fg}">${initials}</text></svg>`;
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  function generateSleeveSVG(a, seedInput) {
    const i = typeof seedInput === 'number' ? seedInput : Math.abs(String(a.title || '').split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0));
    const color = a.c || '#2c8c84';
    const d = lum(color) < 0.55;
    const t = d ? '#f4f1ea' : '#17181c';
    const c2 = shade(color, d ? 0.22 : -0.22);
    const k = i % 5;
    let art = '';
    if (k === 0) for (let r = 5; r > 0; r--) art += `<circle cx="200" cy="215" r="${r * 27}" fill="${r % 2 ? c2 : color}"/>`;
    if (k === 1) for (let s = 0; s < 9; s++) art += `<rect x="${-80 + s * 70}" y="-60" width="30" height="620" fill="${c2}" transform="rotate(32 200 200)"/>`;
    if (k === 2) art = `<circle cx="200" cy="230" r="96" fill="${t}" opacity=".92"/><rect y="230" width="400" height="170" fill="${c2}"/>`;
    if (k === 3) for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) art += `<circle cx="${62 + x * 46}" cy="${98 + y * 40}" r="${4 + ((x * 3 + y * 5 + i) % 9)}" fill="${c2}"/>`;
    if (k === 4) for (let b = 0; b < 28; b++) { const h = 20 + Math.abs(Math.sin(b * 0.7 + i)) * 150; art += `<rect x="${46 + b * 11}" y="${220 - h / 2}" width="5" height="${h}" rx="2.5" fill="${t}"/>`; }
    const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const artist = esc((a.artist || 'Sidewall').toUpperCase());
    const title = esc(a.title || 'Untitled');
    const year = esc(a.year || new Date().getFullYear());
    const badge = a.kind === 'playlist' ? `<rect x="22" y="54" width="66" height="16" rx="2" fill="${t}" opacity=".16"/><text x="28" y="65" font-family="Menlo,monospace" font-size="9" letter-spacing="1" fill="${t}">PLAYLIST</text>` : '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="${color}"/>${art}${badge}<text x="22" y="40" font-family="Helvetica,Arial,sans-serif" font-weight="700" font-size="17" letter-spacing="1" fill="${t}">${artist}</text><text x="22" y="378" font-family="Helvetica,Arial,sans-serif" font-weight="700" font-size="26" letter-spacing="-.5" fill="${t}">${title}</text><text x="378" y="40" text-anchor="end" font-family="Menlo,monospace" font-size="11" fill="${t}">${year}</text></svg>`;
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  // ---- Auth (Client-side Web Crypto SHA-256 + LocalStorage) ----
  async function hashPassword(password, salt) {
    const input = `${salt}:${password}`;
    if (global.crypto && crypto.subtle) {
      const data = new TextEncoder().encode(input);
      const buf = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    // Fallback deterministic hash when crypto.subtle is unavailable
    let h = 2166136261;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'fb_' + (h >>> 0).toString(16);
  }

  function loadUsers() {
    try { return JSON.parse(localStorage.getItem(USERS_KEY) || '[]'); }
    catch { return []; }
  }

  function saveUsers(users) {
    localStorage.setItem(USERS_KEY, JSON.stringify(users));
  }

  function toPublicUser(u) {
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      avatar: u.avatar || generateAvatarDataUrl(u.name, u.accent || '#17181c'),
      createdAt: u.createdAt
    };
  }

  const SidewallAuth = {
    getSession() {
      try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); }
      catch { return null; }
    },

    setSession(user) {
      const pub = toPublicUser(user);
      localStorage.setItem(SESSION_KEY, JSON.stringify(pub));
      return pub;
    },

    signOut() {
      localStorage.removeItem(SESSION_KEY);
    },

    async signUp({ name, email, password, avatar }) {
      const cleanName = String(name || '').trim();
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanName) throw new Error('Please enter your display name.');
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Please enter a valid email address.');
      }
      if (!password || password.length < 6) {
        throw new Error('Password must be at least 6 characters.');
      }
      const users = loadUsers();
      if (users.some(u => u.email === cleanEmail)) {
        throw new Error('An account with this email already exists. Try signing in.');
      }
      const salt = uid('salt');
      const passHash = await hashPassword(password, salt);
      const user = {
        id: uid('usr'),
        name: cleanName,
        email: cleanEmail,
        salt,
        passHash,
        avatar: avatar || generateAvatarDataUrl(cleanName, '#17181c'),
        createdAt: Date.now()
      };
      users.push(user);
      saveUsers(users);
      return this.setSession(user);
    },

    async signIn({ email, password }) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail || !password) throw new Error('Email and password are required.');
      const users = loadUsers();
      const user = users.find(u => u.email === cleanEmail || u.name.toLowerCase() === cleanEmail);
      if (!user) throw new Error('No account found with that email or name.');
      const hash = await hashPassword(password, user.salt);
      if (hash !== user.passHash) throw new Error('Incorrect password.');
      return this.setSession(user);
    },

    async signInDemo() {
      const users = loadUsers();
      let demo = users.find(u => u.email === 'demo@sidewall.fm');
      if (!demo) {
        const salt = uid('salt');
        const passHash = await hashPassword('sidewall123', salt);
        demo = {
          id: 'usr_demo_sidewall',
          name: 'Michael',
          email: 'demo@sidewall.fm',
          salt,
          passHash,
          avatar: 'https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261130_091142_4df1dac5-3f19-4814-8d95-b9e4deee83cf.png&w=160&q=88',
          createdAt: Date.now()
        };
        users.push(demo);
        saveUsers(users);
      }
      return this.setSession(demo);
    },

    updateProfile({ name, avatar }) {
      const session = this.getSession();
      if (!session) throw new Error('Not signed in.');
      const users = loadUsers();
      const idx = users.findIndex(u => u.id === session.id);
      if (idx >= 0) {
        if (name) users[idx].name = String(name).trim();
        if (avatar) users[idx].avatar = avatar;
        saveUsers(users);
        return this.setSession(users[idx]);
      }
      const updated = { ...session, name: name || session.name, avatar: avatar || session.avatar };
      localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
      return updated;
    }
  };

  // ---- IndexedDB Library ----
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB is not supported in this browser.'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('tracks')) {
          const ts = db.createObjectStore('tracks', { keyPath: 'id' });
          ts.createIndex('ownerId', 'ownerId', { unique: false });
          ts.createIndex('albumId', 'albumId', { unique: false });
        }
        if (!db.objectStoreNames.contains('collections')) {
          const cs = db.createObjectStore('collections', { keyPath: 'id' });
          cs.createIndex('ownerId', 'ownerId', { unique: false });
          cs.createIndex('kind', 'kind', { unique: false });
          cs.createIndex('slug', 'slug', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open database'));
    });
    return dbPromise;
  }

  function txReq(storeName, mode, fn) {
    return openDB().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  }

  const SidewallDB = {
    open: openDB,

    addTrack(track) {
      const item = {
        id: track.id || uid('trk'),
        ownerId: track.ownerId || 'guest',
        albumId: track.albumId || null,
        title: track.title || 'Untitled Track',
        artist: track.artist || 'Unknown Artist',
        albumTitle: track.albumTitle || '',
        trackNumber: Number(track.trackNumber) || 1,
        duration: Number(track.duration) || 0,
        size: Number(track.size) || (track.audioBlob ? track.audioBlob.size : 0),
        mimeType: track.mimeType || (track.audioBlob ? track.audioBlob.type : 'audio/mpeg'),
        audioBlob: track.audioBlob || null,
        audioUrl: track.audioUrl || '',
        createdAt: track.createdAt || Date.now()
      };
      return txReq('tracks', 'readwrite', s => s.put(item)).then(() => item);
    },

    getTrack(id) {
      return txReq('tracks', 'readonly', s => s.get(id));
    },

    getAllTracks() {
      return txReq('tracks', 'readonly', s => s.getAll());
    },

    deleteTrack(id) {
      return txReq('tracks', 'readwrite', s => s.delete(id));
    },

    saveCollection(col) {
      const item = {
        id: col.id || uid('col'),
        ownerId: col.ownerId || 'guest',
        ownerName: col.ownerName || 'Collector',
        kind: col.kind === 'playlist' ? 'playlist' : 'album',
        slug: col.slug || `${slugify(col.title)}-${Date.now().toString(36).slice(-4)}`,
        title: col.title || 'Untitled',
        artist: col.artist || 'Unknown Artist',
        year: Number(col.year) || new Date().getFullYear(),
        genre: col.genre || 'Custom',
        c: col.c || '#2c8c84',
        grade: col.grade || (col.kind === 'playlist' ? 'MIX' : 'LP'),
        price: Number(col.price) || 0,
        description: col.description || '',
        coverBlob: col.coverBlob || null,
        coverUrl: col.coverUrl || '',
        trackIds: Array.isArray(col.trackIds) ? col.trackIds : [],
        publishedToWall: col.publishedToWall !== false,
        createdAt: col.createdAt || Date.now()
      };
      return txReq('collections', 'readwrite', s => s.put(item)).then(() => item);
    },

    getCollection(id) {
      return txReq('collections', 'readonly', s => s.get(id));
    },

    getAllCollections() {
      return txReq('collections', 'readonly', s => s.getAll())
        .then(list => (list || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
    },

    async deleteCollection(id, deleteOrphanTracks = false) {
      const col = await this.getCollection(id);
      await txReq('collections', 'readwrite', s => s.delete(id));
      if (deleteOrphanTracks && col && col.kind === 'album' && Array.isArray(col.trackIds)) {
        const allCols = await this.getAllCollections();
        const stillUsed = new Set();
        allCols.forEach(c => (c.trackIds || []).forEach(tid => stillUsed.add(tid)));
        for (const tid of col.trackIds) {
          if (!stillUsed.has(tid)) await this.deleteTrack(tid);
        }
      }
    },

    async saveAlbumWithTracks(albumMeta, trackItems, onProgress) {
      const albumId = albumMeta.id || uid('alb');
      const trackIds = [];
      for (let i = 0; i < trackItems.length; i++) {
        const t = trackItems[i];
        const saved = await this.addTrack({
          ...t,
          albumId,
          albumTitle: albumMeta.title,
          artist: t.artist || albumMeta.artist,
          trackNumber: t.trackNumber || (i + 1)
        });
        trackIds.push(saved.id);
        if (onProgress) onProgress(i + 1, trackItems.length, saved);
      }
      return this.saveCollection({ ...albumMeta, id: albumId, kind: 'album', trackIds });
    },

    async getStorageEstimate() {
      if (navigator.storage && navigator.storage.estimate) {
        try {
          const est = await navigator.storage.estimate();
          return { usage: est.usage || 0, quota: est.quota || 0 };
        } catch {}
      }
      return { usage: 0, quota: 0 };
    },

    async exportManifest() {
      const [cols, tracks] = await Promise.all([this.getAllCollections(), this.getAllTracks()]);
      return {
        app: 'Sidewall',
        version: 1,
        exportedAt: new Date().toISOString(),
        collections: cols.map(c => ({ ...c, coverBlob: undefined })),
        tracks: tracks.map(t => ({ ...t, audioBlob: undefined }))
      };
    }
  };

  // ---- Media & Multi-Format Tag Parsing (ID3v2, ID3v1, M4A/MP4, FLAC, OGG) ----
  const ID3V1_GENRES = [
    'Blues','Classic Rock','Country','Dance','Disco','Funk','Grunge','Hip-Hop','Jazz','Metal',
    'New Age','Oldies','Other','Pop','R&B','Rap','Reggae','Rock','Techno','Industrial',
    'Alternative','Ska','Death Metal','Pranks','Soundtrack','Euro-Techno','Ambient','Trip-Hop',
    'Vocal','Jazz+Funk','Fusion','Trance','Classical','Instrumental','Acid','House','Game',
    'Sound Clip','Gospel','Noise','AlternRock','Bass','Soul','Punk','Space','Meditative',
    'Instrumental Pop','Instrumental Rock','Ethnic','Gothic','Darkwave','Techno-Industrial',
    'Electronic','Pop-Folk','Eurodance','Dream','Southern Rock','Comedy','Cult','Gangsta',
    'Top 40','Christian Rap','Pop/Funk','Jungle','Native American','Cabaret','New Wave',
    'Psychedelic','Rave','Showtunes','Trailer','Lo-Fi','Tribal','Acid Punk','Acid Jazz',
    'Polka','Retro','Musical','Rock & Roll','Hard Rock'
  ];

  function u32be(b, o) {
    return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  }

  function u32le(b, o) {
    return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  }

  function strAscii(b, start, len) {
    let s = '';
    for (let i = 0; i < len && start + i < b.length; i++) s += String.fromCharCode(b[start + i]);
    return s;
  }
  function cleanName(str) {
    return String(str || '')
      .replace(/\.[^.]+$/, '')
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseAudioFilename(filename, relativePath) {
    const base = cleanName(filename);
    const parts = String(relativePath || '').split('/').filter(Boolean);
    let folderAlbum = '';
    let folderArtist = '';
    if (parts.length >= 2) {
      const parent = parts[parts.length - 2];
      if (parent.includes(' - ')) {
        const [a, b] = parent.split(' - ');
        folderArtist = a.trim();
        folderAlbum = b.trim();
      } else {
        folderAlbum = parent.trim();
      }
    }

    let trackNumber = 0;
    let rest = base;
    const numMatch = rest.match(/^(\d{1,3})\s*[-._)]\s*(.+)$/);
    if (numMatch) {
      trackNumber = parseInt(numMatch[1], 10);
      rest = numMatch[2].trim();
    } else {
      const spaceNum = rest.match(/^(\d{1,2})\s+(.+)$/);
      if (spaceNum) {
        trackNumber = parseInt(spaceNum[1], 10);
        rest = spaceNum[2].trim();
      }
    }

    let artist = folderArtist;
    let title = rest;
    if (rest.includes(' - ')) {
      const idx = rest.indexOf(' - ');
      artist = rest.slice(0, idx).trim();
      title = rest.slice(idx + 3).trim();
    }

    return {
      title: title || base || 'Untitled Track',
      artist: artist || '',
      albumTitle: folderAlbum || '',
      trackNumber: trackNumber || 0
    };
  }

  function decodeTextFrame(bytes) {
    if (!bytes || bytes.length < 2) return '';
    const enc = bytes[0];
    const data = bytes.slice(1);
    try {
      if (enc === 0) return new TextDecoder('iso-8859-1').decode(data).replace(/\0/g, '').trim();
      if (enc === 1) return new TextDecoder('utf-16').decode(data).replace(/\0/g, '').trim();
      if (enc === 2) return new TextDecoder('utf-16be').decode(data).replace(/\0/g, '').trim();
      return new TextDecoder('utf-8').decode(data).replace(/\0/g, '').trim();
    } catch {
      return '';
    }
  }

  function parseApicFrame(bytes) {
    if (!bytes || bytes.length < 6) return null;
    const enc = bytes[0];
    let i = 1;
    while (i < bytes.length && bytes[i] !== 0) i++;
    const mime = new TextDecoder('iso-8859-1').decode(bytes.slice(1, i)) || 'image/jpeg';
    i++; // null terminator
    i++; // picture type byte
    // skip description (1 or 2 null bytes)
    if (enc === 1 || enc === 2) {
      while (i + 1 < bytes.length && !(bytes[i] === 0 && bytes[i + 1] === 0)) i += 2;
      i += 2;
    } else {
      while (i < bytes.length && bytes[i] !== 0) i++;
      i += 1;
    }
    if (i >= bytes.length) return null;
    return new Blob([bytes.slice(i)], { type: mime.startsWith('image/') ? mime : 'image/jpeg' });
  }

  async function readID3v2(file) {
    const out = {};
    try {
      if (!file || file.size < 10) return out;
      const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
      if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return out; // 'ID3'
      const ver = head[3];
      if (ver < 3 || ver > 4) return out;
      const tagSize = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
      const readLen = Math.min(tagSize + 10, 512 * 1024, file.size);
      const buf = new Uint8Array(await file.slice(0, readLen).arrayBuffer());
      let pos = 10;
      if (head[5] & 0x40) { // extended header
        const extSize = (buf[pos] << 24) | (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3];
        pos += Math.max(4, extSize);
      }
      while (pos + 10 <= buf.length) {
        const frameId = String.fromCharCode(buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]);
        if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
        const frameSize = ver === 4
          ? ((buf[pos + 4] & 0x7f) << 21) | ((buf[pos + 5] & 0x7f) << 14) | ((buf[pos + 6] & 0x7f) << 7) | (buf[pos + 7] & 0x7f)
          : (buf[pos + 4] << 24) | (buf[pos + 5] << 16) | (buf[pos + 6] << 8) | buf[pos + 7];
        pos += 10;
        if (frameSize <= 0 || pos + frameSize > buf.length) break;
        const payload = buf.slice(pos, pos + frameSize);
        if (frameId === 'TIT2') out.title = decodeTextFrame(payload);
        else if (frameId === 'TPE1') out.artist = decodeTextFrame(payload);
        else if (frameId === 'TALB') out.albumTitle = decodeTextFrame(payload);
        else if (frameId === 'TCON') out.genre = decodeTextFrame(payload);
        else if (frameId === 'TYER' || frameId === 'TDRC') {
          const y = parseInt(decodeTextFrame(payload).slice(0, 4), 10);
          if (y > 1900 && y < 2100) out.year = y;
        } else if (frameId === 'TRCK') {
          const n = parseInt(decodeTextFrame(payload).split('/')[0], 10);
          if (n > 0) out.trackNumber = n;
        } else if (frameId === 'APIC' && !out.coverBlob) {
          const blob = parseApicFrame(payload);
          if (blob && blob.size > 100) out.coverBlob = blob;
        }
        pos += frameSize;
      }
    } catch {}
    return out;
  }

  function getAudioDuration(fileOrBlob) {
    return new Promise(resolve => {
      if (!fileOrBlob) return resolve(0);
      const url = URL.createObjectURL(fileOrBlob);
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      let done = false;
      const finish = val => {
        if (done) return;
        done = true;
        URL.revokeObjectURL(url);
        audio.src = '';
        resolve(Number.isFinite(val) ? Math.round(val) : 0);
      };
      const timer = setTimeout(() => finish(0), 3500);
      audio.onloadedmetadata = () => { clearTimeout(timer); finish(audio.duration); };
      audio.onerror = () => { clearTimeout(timer); finish(0); };
      audio.src = url;
    });
  }

  function extractDominantColor(blobOrUrl) {
    return new Promise(resolve => {
      const img = new Image();
      let tempUrl = '';
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 24; c.height = 24;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, 24, 24);
          const data = ctx.getImageData(0, 0, 24, 24).data;
          let best = null, bestScore = -1, rSum = 0, gSum = 0, bSum = 0, count = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] < 128) continue;
            const r = data[i], g = data[i + 1], b = data[i + 2];
            rSum += r; gSum += g; bSum += b; count++;
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            const sat = max === 0 ? 0 : (max - min) / max;
            const bright = max / 255;
            const score = sat * 2 + (bright > 0.15 && bright < 0.9 ? 0.6 : 0);
            if (score > bestScore) { bestScore = score; best = [r, g, b]; }
          }
          const rgb = bestScore > 0.4 && best ? best : (count ? [rSum / count, gSum / count, bSum / count] : [44, 140, 132]);
          const hex = '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
          if (tempUrl) URL.revokeObjectURL(tempUrl);
          resolve(hex);
        } catch {
          if (tempUrl) URL.revokeObjectURL(tempUrl);
          resolve('#2c8c84');
        }
      };
      img.onerror = () => {
        if (tempUrl) URL.revokeObjectURL(tempUrl);
        resolve('#2c8c84');
      };
      if (blobOrUrl instanceof Blob) {
        tempUrl = URL.createObjectURL(blobOrUrl);
        img.src = tempUrl;
      } else {
        img.src = blobOrUrl;
      }
    });
  }

  async function readID3v1(file) {
    const out = {};
    try {
      if (!file || file.size < 128) return out;
      const buf = new Uint8Array(await file.slice(file.size - 128, file.size).arrayBuffer());
      if (strAscii(buf, 0, 3) !== 'TAG') return out;
      const dec = new TextDecoder('iso-8859-1');
      const clean = (s, e) => dec.decode(buf.slice(s, e)).replace(/\0+$/g, '').trim();
      const title = clean(3, 33), artist = clean(33, 63), album = clean(63, 93), year = parseInt(clean(93, 97), 10);
      if (title) out.title = title;
      if (artist) out.artist = artist;
      if (album) out.albumTitle = album;
      if (year > 1900 && year < 2100) out.year = year;
      if (buf[125] === 0 && buf[126] > 0) out.trackNumber = buf[126];
      const g = buf[127];
      if (g < ID3V1_GENRES.length) out.genre = ID3V1_GENRES[g];
    } catch {}
    return out;
  }

  function parseVorbisComments(buf, start, out) {
    try {
      let pos = start;
      if (pos + 4 > buf.length) return;
      const vendorLen = u32le(buf, pos);
      pos += 4 + vendorLen;
      if (pos + 4 > buf.length) return;
      const count = u32le(buf, pos);
      pos += 4;
      const utf8 = new TextDecoder('utf-8');
      for (let i = 0; i < count && pos + 4 <= buf.length; i++) {
        const len = u32le(buf, pos);
        pos += 4;
        if (pos + len > buf.length) break;
        const entry = utf8.decode(buf.slice(pos, pos + len));
        pos += len;
        const eq = entry.indexOf('=');
        if (eq < 1) continue;
        const key = entry.slice(0, eq).toUpperCase();
        const val = entry.slice(eq + 1).trim();
        if (!val) continue;
        if (key === 'TITLE' && !out.title) out.title = val;
        else if ((key === 'ARTIST' || key === 'ALBUMARTIST') && !out.artist) out.artist = val;
        else if (key === 'ALBUM' && !out.albumTitle) out.albumTitle = val;
        else if (key === 'GENRE' && !out.genre) out.genre = val;
        else if (key === 'DATE' || key === 'YEAR') {
          const y = parseInt(val.slice(0, 4), 10);
          if (y > 1900 && y < 2100 && !out.year) out.year = y;
        } else if (key === 'TRACKNUMBER' && !out.trackNumber) {
          const n = parseInt(val.split('/')[0], 10);
          if (n > 0) out.trackNumber = n;
        }
      }
    } catch {}
  }

  async function readFLACTags(file) {
    const out = {};
    try {
      if (!file || file.size < 12) return out;
      const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      if (strAscii(head, 0, 4) !== 'fLaC') return out;
      const buf = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer());
      let pos = 4;
      while (pos + 4 <= buf.length) {
        const headerByte = buf[pos];
        const isLast = (headerByte & 0x80) !== 0;
        const blockType = headerByte & 0x7f;
        const len = (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3];
        pos += 4;
        if (pos + len > buf.length) break;
        if (blockType === 4) {
          parseVorbisComments(buf, pos, out);
        } else if (blockType === 6 && !out.coverBlob) {
          let p = pos + 4; // skip picture type
          const mimeLen = u32be(buf, p); p += 4;
          const mime = strAscii(buf, p, mimeLen) || 'image/jpeg'; p += mimeLen;
          const descLen = u32be(buf, p); p += 4 + descLen;
          p += 16; // width, height, depth, colors
          const dataLen = u32be(buf, p); p += 4;
          if (p + dataLen <= pos + len && dataLen > 100) {
            out.coverBlob = new Blob([buf.slice(p, p + dataLen)], { type: mime.startsWith('image/') ? mime : 'image/jpeg' });
          }
        }
        pos += len;
        if (isLast) break;
      }
    } catch {}
    return out;
  }

  async function readOGGTags(file) {
    const out = {};
    try {
      if (!file || file.size < 32) return out;
      const buf = new Uint8Array(await file.slice(0, Math.min(file.size, 64 * 1024)).arrayBuffer());
      if (strAscii(buf, 0, 4) !== 'OggS') return out;
      for (let i = 0; i < buf.length - 8; i++) {
        if (buf[i] === 0x03 && strAscii(buf, i + 1, 6) === 'vorbis') {
          parseVorbisComments(buf, i + 7, out);
          break;
        }
      }
    } catch {}
    return out;
  }

  async function readMP4Tags(file) {
    const out = {};
    try {
      if (!file || file.size < 16) return out;
      const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      if (strAscii(head, 4, 4) !== 'ftyp') return out;

      // Locate moov box (scan top-level boxes)
      let offset = 0, moovOffset = -1, moovSize = 0;
      while (offset + 8 <= file.size) {
        const hdr = new Uint8Array(await file.slice(offset, offset + 16).arrayBuffer());
        let sz = u32be(hdr, 0);
        const type = strAscii(hdr, 4, 4);
        if (sz === 1 && hdr.length >= 16) {
          sz = u32be(hdr, 8) * 4294967296 + u32be(hdr, 12);
        }
        if (sz < 8) break;
        if (type === 'moov') { moovOffset = offset; moovSize = sz; break; }
        offset += sz;
      }
      if (moovOffset < 0 || moovSize > 4 * 1024 * 1024) return out;
      const buf = new Uint8Array(await file.slice(moovOffset, moovOffset + moovSize).arrayBuffer());

      const findBox = (start, end, target) => {
        let p = start;
        while (p + 8 <= end) {
          const sz = u32be(buf, p);
          if (sz < 8 || p + sz > end) break;
          if (strAscii(buf, p + 4, 4) === target) return { start: p + 8, end: p + sz };
          p += sz;
        }
        return null;
      };

      const udta = findBox(8, buf.length, 'udta');
      if (!udta) return out;
      const meta = findBox(udta.start, udta.end, 'meta');
      if (!meta || meta.start + 4 >= meta.end) return out;
      const ilst = findBox(meta.start + 4, meta.end, 'ilst'); // skip 4-byte version/flags
      if (!ilst) return out;

      const utf8 = new TextDecoder('utf-8');
      let p = ilst.start;
      while (p + 8 <= ilst.end) {
        const sz = u32be(buf, p);
        if (sz < 8 || p + sz > ilst.end) break;
        const atom = strAscii(buf, p + 4, 4);
        const dataBox = findBox(p + 8, p + sz, 'data');
        if (dataBox && dataBox.start + 8 <= dataBox.end) {
          const flag = u32be(buf, dataBox.start);
          const payload = buf.slice(dataBox.start + 8, dataBox.end);
          if (atom === '\xA9nam') out.title = utf8.decode(payload).trim();
          else if (atom === '\xA9ART' || (atom === 'aART' && !out.artist)) out.artist = utf8.decode(payload).trim();
          else if (atom === '\xA9alb') out.albumTitle = utf8.decode(payload).trim();
          else if (atom === '\xA9gen') out.genre = utf8.decode(payload).trim();
          else if (atom === '\xA9day') {
            const y = parseInt(utf8.decode(payload).slice(0, 4), 10);
            if (y > 1900 && y < 2100) out.year = y;
          } else if (atom === 'trkn' && payload.length >= 4) {
            const n = (payload[2] << 8) | payload[3];
            if (n > 0) out.trackNumber = n;
          } else if (atom === 'covr' && !out.coverBlob && payload.length > 100) {
            const mime = flag === 14 ? 'image/png' : 'image/jpeg';
            out.coverBlob = new Blob([payload], { type: mime });
          }
        }
        p += sz;
      }
    } catch {}
    return out;
  }

  async function readEmbeddedTags(file) {
    const ext = (file && file.name || '').toLowerCase();
    if (ext.endsWith('.m4a') || ext.endsWith('.mp4') || ext.endsWith('.aac')) {
      const mp4 = await readMP4Tags(file);
      if (Object.keys(mp4).length) return mp4;
    }
    if (ext.endsWith('.flac')) {
      const flac = await readFLACTags(file);
      if (Object.keys(flac).length) return flac;
    }
    if (ext.endsWith('.ogg') || ext.endsWith('.oga')) {
      const ogg = await readOGGTags(file);
      if (Object.keys(ogg).length) return ogg;
    }
    const id3v2 = await readID3v2(file);
    if (Object.keys(id3v2).length) return id3v2;
    const id3v1 = await readID3v1(file);
    if (Object.keys(id3v1).length) return id3v1;
    // Fallback check by magic bytes regardless of extension
    const flac = await readFLACTags(file);
    if (Object.keys(flac).length) return flac;
    return readMP4Tags(file);
  }

  async function inspectAudioFile(file, fallbackIndex) {
    const rel = file.webkitRelativePath || '';
    const parsed = parseAudioFilename(file.name, rel);
    const [tags, duration] = await Promise.all([readEmbeddedTags(file), getAudioDuration(file)]);
    return {
      file,
      title: tags.title || parsed.title,
      artist: tags.artist || parsed.artist || 'Unknown Artist',
      albumTitle: tags.albumTitle || parsed.albumTitle || '',
      trackNumber: tags.trackNumber || parsed.trackNumber || (fallbackIndex + 1),
      year: tags.year || new Date().getFullYear(),
      genre: tags.genre || 'Custom',
      coverBlob: tags.coverBlob || null,
      duration,
      size: file.size,
      mimeType: file.type || 'audio/mpeg'
    };
  }

  // ---- Free CORS Metadata & Cover Art Lookup (iTunes + MusicBrainz/CoverArtArchive) ----
  function upgradeArtworkUrl(url, size = 600) {
    return String(url || '').replace(/\/\d+x\d+bb\./, `/${size}x${size}bb.`);
  }

  const SidewallLookup = {
    async searchAlbums(query) {
      const q = String(query || '').trim();
      if (!q) return [];
      // 1. Try Apple iTunes Search API (CORS-ready, no key)
      try {
        const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=album&limit=6`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.results) && data.results.length) {
            return data.results.map(r => ({
              source: 'iTunes',
              collectionId: r.collectionId,
              title: r.collectionName || '',
              artist: r.artistName || '',
              year: r.releaseDate ? parseInt(r.releaseDate.slice(0, 4), 10) : new Date().getFullYear(),
              genre: r.primaryGenreName || 'Music',
              trackCount: r.trackCount || 0,
              artworkUrl: upgradeArtworkUrl(r.artworkUrl100, 600)
            }));
          }
        }
      } catch {}

      // 2. Fallback: MusicBrainz + Cover Art Archive
      try {
        const res = await fetch(`https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(q)}&fmt=json&limit=5`);
        if (res.ok) {
          const data = await res.json();
          return (data.releases || []).map(r => {
            const artist = (r['artist-credit'] || []).map(a => a.name).join(', ') || 'Unknown Artist';
            const year = r.date ? parseInt(r.date.slice(0, 4), 10) : new Date().getFullYear();
            return {
              source: 'MusicBrainz',
              mbid: r.id,
              title: r.title || '',
              artist,
              year: Number.isFinite(year) ? year : new Date().getFullYear(),
              genre: 'Music',
              trackCount: r['track-count'] || 0,
              artworkUrl: `https://coverartarchive.org/release/${r.id}/front-500`
            };
          });
        }
      } catch {}
      return [];
    },

    async getAlbumTracks(album) {
      if (!album) return [];
      if (album.source === 'iTunes' && album.collectionId) {
        try {
          const res = await fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(album.collectionId)}&entity=song`);
          if (res.ok) {
            const data = await res.json();
            return (data.results || [])
              .filter(r => r.wrapperType === 'track')
              .map(r => ({
                trackNumber: r.trackNumber || 1,
                title: r.trackName || '',
                artist: r.artistName || album.artist,
                duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 0
              }));
          }
        } catch {}
      }
      if (album.source === 'MusicBrainz' && album.mbid) {
        try {
          const res = await fetch(`https://musicbrainz.org/ws/2/release/${encodeURIComponent(album.mbid)}?inc=recordings&fmt=json`);
          if (res.ok) {
            const data = await res.json();
            const tracks = [];
            (data.media || []).forEach(m => {
              (m.tracks || []).forEach(t => {
                tracks.push({
                  trackNumber: parseInt(t.number, 10) || (tracks.length + 1),
                  title: t.title || (t.recording && t.recording.title) || '',
                  artist: album.artist,
                  duration: t.length ? Math.round(t.length / 1000) : 0
                });
              });
            });
            return tracks;
          }
        } catch {}
      }
      return [];
    },

    async searchTrack(query) {
      const q = String(query || '').trim();
      if (!q) return null;
      try {
        const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=1`);
        if (res.ok) {
          const data = await res.json();
          const r = data.results && data.results[0];
          if (r) {
            return {
              title: r.trackName || '',
              artist: r.artistName || '',
              albumTitle: r.collectionName || '',
              year: r.releaseDate ? parseInt(r.releaseDate.slice(0, 4), 10) : new Date().getFullYear(),
              genre: r.primaryGenreName || 'Music',
              trackNumber: r.trackNumber || 1,
              artworkUrl: upgradeArtworkUrl(r.artworkUrl100, 600)
            };
          }
        }
      } catch {}
      try {
        const res = await fetch(`https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(q)}&fmt=json&limit=1`);
        if (res.ok) {
          const data = await res.json();
          const r = data.recordings && data.recordings[0];
          if (r) {
            const rel = r.releases && r.releases[0];
            return {
              title: r.title || '',
              artist: (r['artist-credit'] || []).map(a => a.name).join(', ') || '',
              albumTitle: rel ? rel.title : '',
              year: rel && rel.date ? parseInt(rel.date.slice(0, 4), 10) : new Date().getFullYear(),
              genre: 'Music',
              trackNumber: 1,
              artworkUrl: rel ? `https://coverartarchive.org/release/${rel.id}/front-500` : ''
            };
          }
        }
      } catch {}
      return null;
    },

    async fetchArtworkBlob(url) {
      if (!url) return null;
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const blob = await res.blob();
        return blob.size > 200 ? blob : null;
      } catch {
        return null;
      }
    },

    parseCSV(text) {
      const rows = [];
      let row = [], cell = '', inQuotes = false;
      const str = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (inQuotes) {
          if (ch === '"' && str[i + 1] === '"') { cell += '"'; i++; }
          else if (ch === '"') inQuotes = false;
          else cell += ch;
        } else {
          if (ch === '"') inQuotes = true;
          else if (ch === ',') { row.push(cell.trim()); cell = ''; }
          else if (ch === '\n') { row.push(cell.trim()); if (row.some(Boolean)) rows.push(row); row = []; cell = ''; }
          else cell += ch;
        }
      }
      if (cell.length || row.length) { row.push(cell.trim()); if (row.some(Boolean)) rows.push(row); }
      if (rows.length < 2) return [];
      const headers = rows[0].map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
      return rows.slice(1).map(cols => {
        const obj = {};
        headers.forEach((h, idx) => { obj[h] = cols[idx] || ''; });
        return obj;
      });
    }
  };

  global.SidewallAuth = SidewallAuth;
  global.SidewallDB = SidewallDB;
  global.SidewallLookup = SidewallLookup;
  global.SidewallMedia = {
    uid,
    slugify,
    lum,
    shade,
    formatDuration,
    formatBytes,
    generateAvatarDataUrl,
    generateSleeveSVG,
    parseAudioFilename,
    readID3v2,
    readID3v1,
    readMP4Tags,
    readFLACTags,
    readOGGTags,
    readEmbeddedTags,
    getAudioDuration,
    extractDominantColor,
    inspectAudioFile
  };
})(window);
