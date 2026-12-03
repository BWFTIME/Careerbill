/* L2R STUDY — Local Manifest & Batch JSON Reader */
(function () {
  'use strict';

  const app = document.getElementById('app');
  const MANIFEST_API = '/api/batches';
  const MANIFEST_STATIC = '/data/batches-manifest.json';

  const P = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    chevR: '<path d="m9 18 6-6-6-6"/>',
    chevL: '<path d="m15 18-6-6 6-6"/>',
    arrL: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
    play: '<path d="m7 4 13 8-13 8z"/>',
    dl: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    ext: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
    video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  };

  function ic(name, size = 18) {
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${P[name] || ''}</svg>`;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function enc(s) {
    return encodeURIComponent(String(s ?? ''));
  }

  function hexAlpha(hex, alpha) {
    const clean = String(hex || '').replace('#', '');
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(245,184,46,${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function toHlsPlayUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (raw.startsWith('/')) return raw;
    return `/api/hls?url=${encodeURIComponent(raw)}`;
  }

  function toPdfProxyUrl(url, download = false) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (raw.startsWith('/')) return raw;
    return `/api/pdf?url=${encodeURIComponent(raw)}${download ? '&download=1' : ''}`;
  }

  function extractYouTubeId(url) {
    try {
      const u = new URL(url);
      if (u.hostname.includes('youtu.be')) {
        return u.pathname.replace(/^\/+/, '').split('/')[0];
      }
      if (u.searchParams.get('v')) {
        return u.searchParams.get('v');
      }
      const m = u.pathname.match(/\/(?:embed|shorts|live)\/([^/?#]+)/);
      if (m) return m[1];
    } catch {
      const m = String(url || '').match(/(?:youtu\.be\/|v=|\/embed\/|\/shorts\/|\/live\/)([a-zA-Z0-9_-]{6,})/);
      if (m) return m[1];
    }
    return '';
  }

  function parseTitleSubject(rawTitle) {
    const t = String(rawTitle || '').trim();
    const m = t.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (!m) {
      return { subject: 'General', cleanTitle: t.replace(/:+\s*$/, '').trim() || t };
    }
    const subject = m[1].trim() || 'General';
    const clean = (m[2] || t).replace(/:+\s*$/, '').trim();
    return { subject, cleanTitle: clean || t };
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-store', headers: { Accept: 'application/json' } });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`HTTP ${res.status}: Valid JSON nahi mila`);
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || `HTTP ${res.status}`);
      err.status = res.status;
      err.payload = data;
      throw err;
    }
    return data;
  }

  /* ---------- State & Cache ---------- */
  let manifestCache = null;
  const batchCache = Object.create(null);
  let navToken = 0;
  let listQuery = '';
  let listTag = 'All';

  const batchUiState = Object.create(null);
  function getBatchUi(key) {
    if (!batchUiState[key]) {
      batchUiState[key] = {
        secIdx: 0,
        subIdx: -1,
        mode: 'items',
        subject: 'All',
        typeFilter: 'all',
        query: '',
        shown: 60,
      };
    }
    return batchUiState[key];
  }

  /* ---------- HLS Video Player ---------- */
  let hlsInstance = null;
  let playToken = 0;

  function stopVideo() {
    playToken += 1;
    if (hlsInstance) {
      try {
        hlsInstance.destroy();
      } catch {
        // ignore
      }
      hlsInstance = null;
    }
    const v = document.getElementById('vid');
    if (v) {
      v.onerror = null;
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {
        // ignore
      }
    }
  }

  function loadHlsLib() {
    if (window.Hls) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5.13/hls.min.js';
      s.onload = resolve;
      s.onerror = () => reject(new Error('hls.js load nahi hua (internet check karo)'));
      document.head.appendChild(s);
    });
  }

  function renderHlsQualityBar(levels, currentLevel) {
    const box = document.getElementById('hlsLevels');
    if (!box) return;
    if (!levels || levels.length <= 1) {
      box.innerHTML = '';
      return;
    }
    const btns = [
      `<button class="chip ${currentLevel === -1 ? 'on' : ''}" data-act="setHlsLevel" data-v="-1">Auto</button>`,
      ...levels.map((lv, idx) => {
        const label = lv.height ? `${lv.height}p` : `${Math.round((lv.bitrate || 0) / 1000)}k`;
        return `<button class="chip ${currentLevel === idx ? 'on' : ''}" data-act="setHlsLevel" data-v="${idx}">${esc(label)}</button>`;
      }),
    ];
    box.innerHTML = `<div class="chips" style="padding:10px 0 2px">${btns.join('')}</div>`;
  }

  async function startHlsPlayback(rawUrl) {
    const v = document.getElementById('vid');
    const msg = document.getElementById('vmsg');
    if (!v || !rawUrl) return;
    const tok = ++playToken;
    const playUrl = toHlsPlayUrl(rawUrl);

    if (hlsInstance) {
      try {
        hlsInstance.destroy();
      } catch {
        // ignore
      }
      hlsInstance = null;
    }

    if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = playUrl;
      v.onerror = () => {
        if (msg && tok === playToken) msg.textContent = 'Stream load nahi hua. Neeche se link copy karke check karo.';
      };
      v.play().catch(() => {});
      return;
    }

    try {
      if (msg) msg.textContent = 'Video player load ho raha hai...';
      await loadHlsLib();
      if (tok !== playToken) return;
      if (!window.Hls || !window.Hls.isSupported()) {
        if (msg) msg.textContent = 'Is browser me HLS playback supported nahi hai.';
        return;
      }
      hlsInstance = new window.Hls();
      hlsInstance.loadSource(playUrl);
      hlsInstance.attachMedia(v);
      hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, (_ev, data) => {
        if (tok !== playToken) return;
        if (msg) msg.textContent = '';
        renderHlsQualityBar((data && data.levels) || hlsInstance.levels || [], hlsInstance.currentLevel);
        v.play().catch(() => {});
      });
      hlsInstance.on(window.Hls.Events.LEVEL_SWITCHED, () => {
        if (tok !== playToken || !hlsInstance) return;
        renderHlsQualityBar(hlsInstance.levels || [], hlsInstance.manualLevel);
      });
      hlsInstance.on(window.Hls.Events.ERROR, (_ev, data) => {
        if (tok !== playToken) return;
        if (data && data.fatal && msg) {
          msg.textContent = 'Stream load karne me error aaya. Neeche se URL copy karke check karo.';
        }
      });
    } catch (e) {
      if (msg && tok === playToken) msg.textContent = e.message;
    }
  }

  /* ---------- Normalization matching the manifest & batch JSON schema ---------- */
  function inferItemType(rawUrl, explicitType) {
    const t = String(explicitType || '').trim().toLowerCase();
    if (t) return t;
    const u = String(rawUrl || '').toLowerCase();
    if (/\.m3u8(\?|#|$)/.test(u)) return 'hls';
    if (/(?:youtu\.be\/|youtube\.com\/)/.test(u)) return 'youtube';
    if (/\.pdf(\?|#|$)/.test(u)) return 'pdf';
    return 'link';
  }

  function extractLeafUrl(leaf) {
    if (!leaf || typeof leaf !== 'object') return '';
    return String(leaf.url || leaf.link || leaf.video_url || leaf.pdf_url || leaf.src || '').trim();
  }

  function createNormalizedItem(leaf, secIdx, secTitle, subIdx, subTitle, idx, fallbackPath = '') {
    const parsed = parseTitleSubject(leaf.title);
    const rawUrl = extractLeafUrl(leaf);
    const type = inferItemType(rawUrl, leaf.type);
    const defaultPath = fallbackPath || (subTitle ? `${secTitle} / ${subTitle}` : secTitle);
    return {
      idx,
      secIdx,
      secTitle,
      subIdx,
      subTitle,
      title: String(leaf.title || ''),
      cleanTitle: parsed.cleanTitle,
      subject: parsed.subject,
      url: rawUrl,
      type,
      meta: String(leaf.meta || ''),
      path: String(leaf.path || defaultPath),
    };
  }

  function collectFolderLeaves(nodes, secIdx, secTitle, subIdx, subTitle, trail, outAll, subItems) {
    if (!Array.isArray(nodes)) return;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node.items)) {
        const nextTrail = node.title ? `${trail} / ${node.title}` : trail;
        collectFolderLeaves(node.items, secIdx, secTitle, subIdx, subTitle, nextTrail, outAll, subItems);
      } else {
        const u = extractLeafUrl(node);
        if (!u) continue;
        const item = createNormalizedItem(node, secIdx, secTitle, subIdx, subTitle, outAll.length, trail);
        outAll.push(item);
        subItems.push(item);
      }
    }
  }

  function flattenItemsFromSection(sec, secIdx, secTitle, outAll) {
    const rawItems = Array.isArray(sec.items) ? sec.items : [];
    const directItems = [];
    const subfolders = [];

    for (let i = 0; i < rawItems.length; i++) {
      const entry = rawItems[i];
      if (!entry || typeof entry !== 'object') continue;

      if (Array.isArray(entry.items)) {
        const subTitle = entry.title || `Folder ${i + 1}`;
        const subItems = [];
        const subIdx = subfolders.length;
        collectFolderLeaves(
          entry.items,
          secIdx,
          secTitle,
          subIdx,
          subTitle,
          `${secTitle} / ${subTitle}`,
          outAll,
          subItems
        );
        subfolders.push({
          subIdx,
          title: subTitle,
          count: Number(entry.count ?? subItems.length),
          items: subItems,
        });
      } else if (extractLeafUrl(entry)) {
        const item = createNormalizedItem(entry, secIdx, secTitle, -1, '', outAll.length, secTitle);
        outAll.push(item);
        directItems.push(item);
      }
    }

    return {
      secIdx,
      title: secTitle,
      count: Number(sec.count ?? (directItems.length || subfolders.length)),
      directItems,
      subfolders,
      allSectionItems: directItems.concat(subfolders.flatMap((sf) => sf.items)),
    };
  }

  function normalizeBatch(raw, manifestEntry) {
    const allItems = [];
    const rawSections = Array.isArray(raw.sections) ? raw.sections : [];
    const sections = rawSections.map((s, idx) =>
      flattenItemsFromSection(s, idx, String(s.title || `Section ${idx + 1}`), allItems)
    );

    if (!allItems.length && Array.isArray(raw.lectures)) {
      const fallbackItems = [];
      for (const l of raw.lectures) {
        if (!l || typeof l !== 'object' || !extractLeafUrl(l)) continue;
        const item = createNormalizedItem(l, 0, String(l.path || 'All Lectures'), -1, '', allItems.length);
        allItems.push(item);
        fallbackItems.push(item);
      }
      if (!sections.length && fallbackItems.length) {
        sections.push({
          secIdx: 0,
          title: 'All Lectures',
          count: fallbackItems.length,
          directItems: fallbackItems,
          subfolders: [],
          allSectionItems: fallbackItems,
        });
      }
    }

    const stats = raw.stats || (manifestEntry && manifestEntry.stats) || {
      hls: allItems.filter((x) => x.type === 'hls').length,
      youtube: allItems.filter((x) => x.type === 'youtube').length,
      pdf: allItems.filter((x) => x.type === 'pdf').length,
      link: allItems.filter((x) => !['hls', 'youtube', 'pdf'].includes(x.type)).length,
    };

    return {
      key: raw.key || (manifestEntry && manifestEntry.key) || '',
      title: raw.title || (manifestEntry && manifestEntry.title) || 'Batch',
      subtitle: raw.subtitle || (manifestEntry && manifestEntry.subtitle) || '',
      tagline: raw.tagline || (manifestEntry && manifestEntry.tagline) || 'Recorded',
      color: raw.color || (manifestEntry && manifestEntry.color) || '#F59E0B',
      layout: raw.layout || (manifestEntry && manifestEntry.layout) || 'tabs',
      batchId: raw.batchId || (manifestEntry && manifestEntry.batchId) || '',
      tags: Array.isArray(raw.tags) ? raw.tags : (manifestEntry && manifestEntry.tags) || [],
      thumbnail: raw.thumbnail || (manifestEntry && manifestEntry.thumbnail) || '',
      totalLectures: Number(raw.totalLectures ?? allItems.length),
      stats,
      sections,
      allItems,
    };
  }

  async function loadManifest(force = false) {
    if (manifestCache && !force) return manifestCache;
    try {
      const data = await fetchJson(MANIFEST_API);
      manifestCache = Array.isArray(data.batches) ? data.batches : [];
      return manifestCache;
    } catch {
      const data = await fetchJson(MANIFEST_STATIC);
      manifestCache = Array.isArray(data.batches) ? data.batches : [];
      return manifestCache;
    }
  }

  async function loadBatch(key, force = false) {
    if (batchCache[key] && !force) return batchCache[key];
    const manifest = await loadManifest().catch(() => []);
    const mEntry = manifest.find((b) => b.key === key) || null;
    const raw = await fetchJson(`/api/batches/${enc(key)}`);
    const norm = normalizeBatch(raw, mEntry);
    batchCache[key] = norm;
    return norm;
  }

  /* ---------- UI Helpers ---------- */
  function skeleton() {
    app.innerHTML = `<div class="page sk"><div class="sh"></div><div class="sh"></div><div class="sh"></div></div>`;
  }

  function hdr(backHref, title, refreshKey = '') {
    return `<div class="bhead">
      <a class="hb" href="${backHref}" aria-label="Back">${ic('arrL', 20)}</a>
      <h1>${esc(title)}</h1>
      ${
        refreshKey
          ? `<button class="hb" data-act="refreshBatch" data-v="${esc(refreshKey)}" aria-label="Refresh">${ic('refresh', 18)}</button>`
          : '<span class="hb"></span>'
      }
    </div>`;
  }

  function formatStatsLine(stats, total) {
    const parts = [];
    if (total) parts.push(`<span class="stat"><strong>${total}</strong> Total</span>`);
    if (stats && stats.hls) parts.push(`<span class="stat"><strong>${stats.hls}</strong> HLS</span>`);
    if (stats && stats.youtube) parts.push(`<span class="stat"><strong>${stats.youtube}</strong> YouTube</span>`);
    if (stats && stats.pdf) parts.push(`<span class="stat"><strong>${stats.pdf}</strong> PDF</span>`);
    if (stats && stats.link) parts.push(`<span class="stat"><strong>${stats.link}</strong> Other</span>`);
    return parts.join('');
  }

  /* ---------- View: Manifest Batches List ---------- */
  function renderBatchCard(b) {
    const color = b.color || '#F59E0B';
    const border = hexAlpha(color, 0.42);
    const glow = hexAlpha(color, 0.3);
    const avail = b.available !== false;
    const href = `#/b/${enc(b.key)}`;
    const tags = Array.isArray(b.tags) ? b.tags : [];

    return `<div class="bc" style="--bc-accent:${esc(color)};--bc-border:${border};--bc-glow:${glow}">
      <div class="bl">
        <span class="bl-left"><i></i>L2R STUDY ${b.tagline ? '• ' + esc(b.tagline.toUpperCase()) : ''}</span>
        ${b.batchId ? `<span class="bl-id">${esc(b.batchId)}</span>` : ''}
      </div>
      ${
        b.thumbnail
          ? `<div class="bimg-wrap">
              <img class="bimg" loading="lazy" src="${esc(b.thumbnail)}" alt="${esc(b.title)}" onerror="this.parentElement.style.display='none'">
              <span class="bstatus ${avail ? 'ok' : 'pend'}">${avail ? 'Ready' : 'JSON Pending'}</span>
            </div>`
          : ''
      }
      <h3>${esc(b.title)}</h3>
      ${b.subtitle ? `<p class="bsub">${esc(b.subtitle)}</p>` : ''}
      <div class="bstats">${formatStatsLine(b.stats || {}, b.totalLectures)}</div>
      ${
        tags.length
          ? `<div class="btags">${tags.map((t) => `<span class="btag">${esc(t)}</span>`).join('')}</div>`
          : ''
      }
      <a class="enter ${avail ? '' : 'pend'}" href="${href}">
        ${
          avail
            ? `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="m7 4 13 8-13 8z"/></svg>Enter Batch`
            : `${ic('upload', 15)}Upload ${esc(b.key)}.json`
        }
      </a>
    </div>`;
  }

  function renderListContent(batches) {
    const q = listQuery.trim().toLowerCase();
    const filtered = batches.filter((b) => {
      if (listTag !== 'All') {
        if (listTag === 'Ready') {
          if (b.available === false) return false;
        } else if (!Array.isArray(b.tags) || !b.tags.includes(listTag)) {
          return false;
        }
      }
      if (!q) return true;
      const hay = `${b.title} ${b.subtitle} ${b.batchId} ${(b.tags || []).join(' ')} ${b.key}`.toLowerCase();
      return hay.includes(q);
    });

    const el = document.getElementById('llist');
    if (!el) return;
    el.innerHTML = filtered.length
      ? filtered.map(renderBatchCard).join('')
      : '<p class="msg">Koi batch match nahi hua.</p>';
  }

  async function viewList() {
    const tok = ++navToken;
    if (!manifestCache) skeleton();

    let batches;
    try {
      batches = await loadManifest();
    } catch (e) {
      if (tok !== navToken) return;
      app.innerHTML = `<div class="brandbar"><div class="brandleft"><span class="dia"></span><b>L2R STUDY</b><span class="dot"></span></div></div>
        <div class="page"><div class="panel"><h2 class="stitle">Server data load nahi hua</h2><p class="msg" style="color:var(--red)">${esc(e.message)}</p><button class="btn" data-act="reload">Retry</button></div></div>`;
      return;
    }
    if (tok !== navToken) return;

    const allTags = ['All', 'Ready'];
    for (const b of batches) {
      for (const t of b.tags || []) {
        if (!allTags.includes(t)) allTags.push(t);
      }
    }

    const pendingBatches = batches.filter((b) => b.available === false);
    const pendingKeys = pendingBatches.map((b) => `${b.key}.json`).join(', ');

    app.innerHTML = `<div class="brandbar">
        <div class="brandleft"><span class="dia"></span><b>L2R STUDY</b><span class="dot"></span></div>
        <button class="brandact" data-act="openUpload" data-v="">${ic('upload', 14)}Upload Batch JSON</button>
      </div>
      <div class="plist">
        ${
          pendingBatches.length
            ? `<div class="warn" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
                <div style="flex:1 1 240px;font-size:13px;line-height:1.45">
                  <strong>${batches.length - pendingBatches.length} / ${batches.length} Batches Ready:</strong>
                  Baaki ${pendingBatches.length} batches ke videos dekhne ke liye unki files (<code>${esc(pendingKeys)}</code>) upload karein.
                </div>
                <button class="btn sm" data-act="openUpload" data-v="">${ic('upload', 14)}Upload JSON Files</button>
              </div>`
            : ''
        }
        <div class="sin2">
          ${ic('search', 18)}
          <input id="lsearch" placeholder="Batch search karo (English, CTET, Reasoning, Maths...)" value="${esc(listQuery)}" autocomplete="off">
          <button class="clearbtn" id="lclear" ${listQuery ? '' : 'hidden'} data-act="clearListSearch">Clear</button>
        </div>
        <div class="chips" id="lchips">
          ${allTags.map((t) => `<button class="chip ${listTag === t ? 'on' : ''}" data-act="setListTag" data-v="${esc(t)}">${esc(t)}</button>`).join('')}
        </div>
        <div id="llist"></div>
      </div>`;

    renderListContent(batches);

    const searchInput = document.getElementById('lsearch');
    const clearBtn = document.getElementById('lclear');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        listQuery = e.target.value;
        if (clearBtn) clearBtn.hidden = !listQuery;
        renderListContent(batches);
      });
    }
  }

  /* ---------- View: Batch Detail ---------- */
  function badgeLabel(type) {
    if (type === 'hls') return 'HLS';
    if (type === 'youtube') return 'YT';
    if (type === 'pdf') return 'PDF';
    return 'LINK';
  }

  function renderLectureRow(batchKey, item) {
    const t = ['hls', 'youtube', 'pdf'].includes(item.type) ? item.type : 'link';
    return `<a class="lc" href="#/b/${enc(batchKey)}/item/${item.idx}">
      <span class="lbadge ${t}">${badgeLabel(t)}</span>
      <span class="lmeta">
        ${item.subject && item.subject !== 'General' ? `<span class="lsub">${esc(item.subject)}</span>` : ''}
        <span class="lt2">${esc(item.cleanTitle || item.title)}</span>
        <span class="ltype">${esc(t)}${item.path ? ' • ' + esc(item.path) : ''}</span>
      </span>
      ${ic('chevR', 17)}
    </a>`;
  }

  function renderBatchBody(batch) {
    const ui = getBatchUi(batch.key);
    const sections = batch.sections || [];
    if (!sections.length) {
      return '<p class="msg">Is batch me abhi koi section ya item nahi hai.</p>';
    }
    if (ui.secIdx >= sections.length) ui.secIdx = 0;
    const sec = sections[ui.secIdx];

    if (sec.subfolders.length && ui.subIdx === -1 && !ui.query.trim()) {
      return `<div class="sec amber">${ic('folder', 16)}${esc(sec.title)} (${sec.subfolders.length} Folders)</div>
        ${sec.subfolders
          .map(
            (sf) => `<button class="frow" style="width:100%;text-align:left" data-act="openSubfolder" data-v="${sf.subIdx}">
              <span class="ftile">${ic('folder', 20)}</span>
              <span class="ftx"><b>${esc(sf.title)}</b><small>${sf.items.length} items</small></span>
              ${ic('chevR', 18)}
            </button>`
          )
          .join('')}`;
    }

    const baseItems =
      ui.subIdx >= 0 && sec.subfolders[ui.subIdx]
        ? sec.subfolders[ui.subIdx].items
        : sec.allSectionItems;

    const subjectMap = new Map();
    for (const item of baseItems) {
      const sub = item.subject || 'General';
      if (!subjectMap.has(sub)) subjectMap.set(sub, []);
      subjectMap.get(sub).push(item);
    }
    const subjects = Array.from(subjectMap.entries()).map(([name, items]) => ({ name, items }));

    if (ui.mode === 'folders' && subjects.length > 1) {
      return `${
        ui.subIdx >= 0
          ? `<button class="btn ghost sm" style="margin-bottom:12px" data-act="backSubfolder">${ic('chevL', 15)}All Folders</button>`
          : ''
      }
      <div class="sec amber">${ic('folder', 16)}Subjects / Topics (${subjects.length})</div>
      ${subjects
        .map(
          (s) => `<button class="frow" style="width:100%;text-align:left" data-act="pickSubject" data-v="${esc(s.name)}">
            <span class="ftile">${ic('folder', 20)}</span>
            <span class="ftx"><b>${esc(s.name)}</b><small>${s.items.length} items</small></span>
            ${ic('chevR', 18)}
          </button>`
        )
        .join('')}`;
    }

    const q = ui.query.trim().toLowerCase();
    const filtered = baseItems.filter((item) => {
      if (ui.subject !== 'All' && item.subject !== ui.subject) return false;
      if (ui.typeFilter !== 'all' && item.type !== ui.typeFilter) return false;
      if (!q) return true;
      return `${item.title} ${item.subject} ${item.type} ${item.path}`.toLowerCase().includes(q);
    });

    const visible = filtered.slice(0, ui.shown);
    const subjectChips =
      subjects.length > 1
        ? `<div class="chips" style="padding-bottom:8px">
            <button class="chip ${ui.subject === 'All' ? 'on' : ''}" data-act="setSubject" data-v="All">All (${baseItems.length})</button>
            ${subjects
              .map(
                (s) => `<button class="chip ${ui.subject === s.name ? 'on' : ''}" data-act="setSubject" data-v="${esc(s.name)}">${esc(s.name)} (${s.items.length})</button>`
              )
              .join('')}
          </div>`
        : '';

    const presentTypes = Array.from(new Set(baseItems.map((x) => x.type)));
    const typeChips =
      presentTypes.length > 1
        ? `<div class="chips" style="padding-bottom:10px">
            <button class="chip ${ui.typeFilter === 'all' ? 'on' : ''}" data-act="setType" data-v="all">All Types</button>
            ${presentTypes
              .map(
                (t) => `<button class="chip ${ui.typeFilter === t ? 'on' : ''}" data-act="setType" data-v="${esc(t)}">${esc(t.toUpperCase())}</button>`
              )
              .join('')}
          </div>`
        : '';

    return `${
      ui.subIdx >= 0
        ? `<button class="btn ghost sm" style="margin-bottom:12px" data-act="backSubfolder">${ic('chevL', 15)}All Folders</button>`
        : ''
    }
    ${subjectChips}
    ${typeChips}
    <div id="bitems">
      ${visible.map((item) => renderLectureRow(batch.key, item)).join('') || '<p class="msg">Koi lecture ya PDF match nahi hua.</p>'}
      ${
        filtered.length > ui.shown
          ? `<button class="btn ghost loadmore" style="width:100%;padding:14px;margin-top:6px" data-act="showMoreItems">Aur dikhao (${filtered.length - ui.shown} baaki)</button>`
          : ''
      }
    </div>`;
  }

  function renderMissingBatchView(key, errMsg, manifestEntry) {
    const title = (manifestEntry && manifestEntry.title) || key;
    const subtitle = (manifestEntry && manifestEntry.subtitle) || '';
    const stats = (manifestEntry && manifestEntry.stats) || {};
    const total = (manifestEntry && manifestEntry.totalLectures) || 0;

    app.innerHTML = `${hdr('#/', title)}
      <div class="page">
        <div class="panel">
          <h2 class="stitle">${esc(title)}</h2>
          ${subtitle ? `<p style="color:var(--muted);margin-bottom:12px">${esc(subtitle)}</p>` : ''}
          ${total ? `<div class="bstats" style="margin-bottom:16px">${formatStatsLine(stats, total)}</div>` : ''}
          <div class="warn">
            <strong>Batch JSON abhi server par nahi hai:</strong><br>
            ${esc(errMsg || `/data/batches/${key}.json nahi mila.`)}
          </div>
          <p style="font-size:13.5px;color:var(--muted);margin-bottom:14px">
            Apni <code>${esc(key)}.json</code> file yahan upload karein — upload hote hi saare videos aur PDFs server se chalne lagenge.
          </p>
          <div class="acts">
            <button class="btn" data-act="openUpload" data-v="${esc(key)}">${ic('upload', 16)}Upload ${esc(key)}.json</button>
            <a class="btn dark" href="#/">Back to Batches</a>
          </div>
        </div>
      </div>`;
  }

  function refreshBatchViewOnly(batch) {
    const bodyEl = document.getElementById('bcontent');
    const rcEl = document.getElementById('rcount');
    if (!bodyEl) return;
    bodyEl.innerHTML = renderBatchBody(batch);

    const ui = getBatchUi(batch.key);
    const sec = batch.sections[ui.secIdx];
    const hasSubfolders = sec && sec.subfolders.length > 0 && ui.subIdx === -1;
    if (rcEl && sec) {
      rcEl.textContent = hasSubfolders
        ? `${sec.subfolders.length} Folders`
        : `${sec.allSectionItems.length} Items`;
    }
  }

  async function viewBatch(key) {
    const tok = ++navToken;
    if (!batchCache[key]) skeleton();

    let manifestEntry = null;
    try {
      const m = await loadManifest();
      manifestEntry = m.find((b) => b.key === key) || null;
    } catch {
      // ignore
    }

    let batch;
    try {
      batch = await loadBatch(key);
    } catch (e) {
      if (tok !== navToken) return;
      if (e.status === 404 || (e.payload && e.payload.missing)) {
        renderMissingBatchView(key, e.message, manifestEntry);
        return;
      }
      app.innerHTML = `${hdr('#/', (manifestEntry && manifestEntry.title) || 'Batch')}
        <div class="page"><div class="panel"><h2 class="stitle">Batch load nahi hua</h2><p class="msg" style="color:var(--red)">${esc(e.message)}</p><button class="btn" data-act="reload">Retry</button></div></div>`;
      return;
    }
    if (tok !== navToken) return;

    const ui = getBatchUi(batch.key);
    if (ui.secIdx >= batch.sections.length) ui.secIdx = 0;

    const showSectionBar = batch.sections.length > 1 || batch.layout !== 'cards';
    const currentSec = batch.sections[ui.secIdx] || { allSectionItems: [] };
    const subjectCount = new Set(currentSec.allSectionItems.map((x) => x.subject)).size;

    app.innerHTML = `${hdr('#/', batch.title, batch.key)}
      <div class="hero-meta">
        ${batch.subtitle ? `<p>${esc(batch.subtitle)}</p>` : ''}
        <div class="bstats">${formatStatsLine(batch.stats, batch.totalLectures)}</div>
      </div>
      ${
        showSectionBar && batch.sections.length
          ? `<div class="seg" id="secbar">
              ${batch.sections
                .map(
                  (s, idx) => `<button class="${ui.secIdx === idx ? 'on' : ''}" data-act="setSection" data-v="${idx}">
                    <span>${esc(s.title)}</span>
                    <span class="cnt">${s.count}</span>
                  </button>`
                )
                .join('')}
            </div>`
          : ''
      }
      <div class="pbody">
        <div class="sin2" style="margin-top:12px">
          ${ic('search', 18)}
          <input id="bsearch" placeholder="Lecture, topic ya PDF search karo..." value="${esc(ui.query)}" autocomplete="off">
          <button class="clearbtn" id="bclear" ${ui.query ? '' : 'hidden'} data-act="clearBatchSearch">Clear</button>
        </div>
        <div class="toolbar">
          <div class="vmodes">
            <button class="${ui.mode === 'items' ? 'on' : ''}" data-act="setMode" data-v="items">List</button>
            ${subjectCount > 1 ? `<button class="${ui.mode === 'folders' ? 'on' : ''}" data-act="setMode" data-v="folders">Folders (${subjectCount})</button>` : ''}
          </div>
          <span class="rcount" id="rcount">${currentSec.allSectionItems.length} Items</span>
        </div>
        <div id="bcontent"></div>
      </div>`;

    refreshBatchViewOnly(batch);

    const bsearch = document.getElementById('bsearch');
    const bclear = document.getElementById('bclear');
    if (bsearch) {
      bsearch.addEventListener('input', (e) => {
        ui.query = e.target.value;
        ui.shown = 60;
        if (bclear) bclear.hidden = !ui.query;
        if (ui.mode === 'folders' && ui.query.trim()) {
          ui.mode = 'items';
        }
        refreshBatchViewOnly(batch);
      });
    }
  }

  /* ---------- View: Item / Lecture Player ---------- */
  async function viewItem(key, itemIndexStr) {
    const tok = ++navToken;
    if (!batchCache[key]) skeleton();

    let batch;
    try {
      batch = await loadBatch(key);
    } catch (e) {
      if (tok !== navToken) return;
      app.innerHTML = `${hdr(`#/b/${enc(key)}`, 'Lecture')}
        <div class="page"><div class="panel"><p class="msg" style="color:var(--red)">${esc(e.message)}</p><a class="btn dark" href="#/b/${enc(key)}">Back</a></div></div>`;
      return;
    }
    if (tok !== navToken) return;

    const idx = Number(itemIndexStr);
    const item = batch.allItems[idx];
    if (!item) {
      app.innerHTML = `${hdr(`#/b/${enc(key)}`, batch.title)}
        <div class="page"><div class="panel"><p class="msg">Ye lecture ya note nahi mila.</p><a class="btn dark" href="#/b/${enc(key)}">Back to Batch</a></div></div>`;
      return;
    }

    const ui = getBatchUi(batch.key);
    const sec = batch.sections[item.secIdx];
    const siblings = sec
      ? sec.allSectionItems.filter((x) => ui.subject === 'All' || x.subject === ui.subject)
      : batch.allItems;
    const pos = siblings.findIndex((x) => x.idx === item.idx);
    const prevItem = pos > 0 ? siblings[pos - 1] : null;
    const nextItem = pos >= 0 && pos < siblings.length - 1 ? siblings[pos + 1] : null;

    let mediaHtml = '';
    if (item.type === 'hls') {
      mediaHtml = `<div class="vid-wrap"><video id="vid" class="vid" controls playsinline preload="metadata"></video></div>
        <div id="hlsLevels"></div>
        <div class="vmsg" id="vmsg"></div>
        <div class="lrow">
          <div class="lt">${ic('video', 20)}<div><span>HLS Video Stream (.m3u8)</span><small>${esc(item.url)}</small></div></div>
          <div class="acts">
            <button class="btn sm ghost" data-act="copy" data-v="${esc(item.url)}">Copy Link</button>
            <a class="btn sm dark" href="${esc(item.url)}" target="_blank" rel="noopener">Open</a>
          </div>
        </div>`;
    } else if (item.type === 'youtube') {
      const ytId = extractYouTubeId(item.url);
      mediaHtml = ytId
        ? `<div class="vid-wrap">
            <iframe class="ytframe" src="https://www.youtube.com/embed/${enc(ytId)}?rel=0&modestbranding=1" title="${esc(item.cleanTitle)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>
          </div>`
        : `<div class="panel"><p class="msg">YouTube embed ID nahi mila, neeche link se open karo.</p></div>`;
      mediaHtml += `<div class="lrow">
          <div class="lt">${ic('video', 20)}<div><span>YouTube Lecture</span><small>${esc(item.url)}</small></div></div>
          <div class="acts">
            <a class="btn sm" href="${esc(item.url)}" target="_blank" rel="noopener">${ic('ext', 14)}Watch on YouTube</a>
            <button class="btn sm ghost" data-act="copy" data-v="${esc(item.url)}">Copy Link</button>
          </div>
        </div>`;
    } else if (item.type === 'pdf') {
      const pdfOpenUrl = toPdfProxyUrl(item.url, false);
      const pdfDlUrl = toPdfProxyUrl(item.url, true);
      mediaHtml = `<div class="panel">
          <div class="lrow" style="margin-top:0;border:0;padding:0;background:transparent">
            <div class="lt">${ic('file', 24)}<div><span>PDF Notes / DPP</span><small>${esc(item.cleanTitle)}</small></div></div>
            <div class="acts">
              <a class="btn sm" href="${esc(pdfOpenUrl)}" target="_blank" rel="noopener">${ic('ext', 14)}Open PDF</a>
              <a class="btn sm dark" href="${esc(pdfDlUrl)}" download>${ic('dl', 14)}Download</a>
              <button class="btn sm ghost" data-act="togglePdf" data-v="${esc(pdfOpenUrl)}">Preview</button>
              <button class="btn sm ghost" data-act="copy" data-v="${esc(item.url)}">Copy Link</button>
            </div>
          </div>
          <div id="pdfPreview"></div>
        </div>`;
    } else {
      const isDash = /\.mpd(\?|#|$)/i.test(item.url);
      mediaHtml = `<div class="panel">
          <div class="lrow" style="margin-top:0;border:0;padding:0;background:transparent">
            <div class="lt">${ic('link', 22)}<div><span>${isDash ? 'DRM DASH Stream (.mpd)' : 'External Resource Link'}</span><small>${esc(item.url)}</small></div></div>
            <div class="acts">
              <button class="btn sm" data-act="copy" data-v="${esc(item.url)}">Copy URL</button>
              <a class="btn sm dark" href="${esc(item.url)}" target="_blank" rel="noopener">${ic('ext', 14)}Open Link</a>
            </div>
          </div>
          ${isDash ? '<p style="margin-top:10px;font-size:12.5px;color:var(--muted)">Ye lecture DRM DASH format (.mpd + keys) me hai. Browser me direct play nahi hota — URL copy karke external DASH/MPD player me chala sakte ho.</p>' : ''}
        </div>`;
    }

    const tags = [item.secTitle, item.subject !== 'General' ? item.subject : '', item.type.toUpperCase(), item.meta].filter(Boolean);

    app.innerHTML = `${hdr(`#/b/${enc(batch.key)}`, item.subject !== 'General' ? item.subject : batch.title)}
      <div class="page">
        ${mediaHtml}
        <h2 class="ctitle">${esc(item.cleanTitle || item.title)}</h2>
        <div class="tags">${tags.map((t) => `<span class="tg">${esc(t)}</span>`).join('')}</div>
        <div class="nav">
          <a class="btn dark" ${prevItem ? `href="#/b/${enc(batch.key)}/item/${prevItem.idx}"` : 'disabled'}>${ic('chevL', 16)} Pichli</a>
          <a class="btn dark" ${nextItem ? `href="#/b/${enc(batch.key)}/item/${nextItem.idx}"` : 'disabled'}>Agli ${ic('chevR', 16)}</a>
        </div>
      </div>`;

    if (item.type === 'hls') {
      startHlsPlayback(item.url);
    }
  }

  /* ---------- Upload / Import Batch JSON Modal ---------- */
  function openUploadModal(presetKey = '') {
    const existing = document.getElementById('uploadModal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'uploadModal';
    modal.className = 'modal-bg';
    modal.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="umtitle">
      <div class="modal-hd">
        <h2 id="umtitle">Batch JSON Server Par Upload Karo</h2>
        <button class="hb" data-act="closeUpload" aria-label="Close">${ic('close', 18)}</button>
      </div>
      <div class="field">
        <label for="ukey">Batch Key (single file ke liye — e.g. english, reasoning)</label>
        <input id="ukey" type="text" value="${esc(presetKey)}" placeholder="e.g. english (multiple files me auto-detect hoga)">
      </div>
      <div class="field">
        <label for="ufile">JSON File Chuno (ek ya multiple .json files ek saath)</label>
        <input id="ufile" type="file" accept=".json,application/json" multiple>
      </div>
      <div class="status-msg" id="ustatus"></div>
      <div class="acts" style="justify-content:flex-end">
        <button class="btn dark sm" data-act="closeUpload">Cancel</button>
        <button class="btn sm" id="usave">${ic('upload', 14)}Save to Server</button>
      </div>
    </div>`;
    document.body.appendChild(modal);

    const fileIn = document.getElementById('ufile');
    const keyIn = document.getElementById('ukey');
    const statusEl = document.getElementById('ustatus');
    const saveBtn = document.getElementById('usave');

    fileIn.addEventListener('change', () => {
      const files = Array.from(fileIn.files || []);
      if (files.length === 1 && !keyIn.value.trim()) {
        keyIn.value = files[0].name.replace(/\.json$/i, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
      } else if (files.length > 1) {
        statusEl.className = 'status-msg';
        statusEl.textContent = `${files.length} JSON files selected — save dabane par sab upload hongi.`;
      }
    });

    saveBtn.addEventListener('click', async () => {
      const files = Array.from(fileIn.files || []);
      if (!files.length) {
        statusEl.className = 'status-msg err';
        statusEl.textContent = 'Pehle ek ya zyada .json file select karo.';
        return;
      }
      saveBtn.disabled = true;
      statusEl.className = 'status-msg';

      try {
        let lastKey = '';
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          statusEl.textContent = `Uploading ${i + 1}/${files.length}: ${f.name}...`;
          const text = await f.text();
          const parsed = JSON.parse(text);
          const fallbackFromName = f.name.replace(/\.json$/i, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
          const key = (
            files.length === 1
              ? keyIn.value || parsed.key || fallbackFromName
              : parsed.key || fallbackFromName
          ).trim();
          if (!key) throw new Error(`${f.name} me batch key nahi mili.`);

          const res = await fetch(`/api/batches/${enc(key)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...parsed, key }),
          });
          const result = await res.json();
          if (!res.ok) throw new Error(`${f.name}: ${result.error || 'Upload fail hua'}`);
          delete batchCache[key];
          lastKey = key;
        }

        manifestCache = null;
        statusEl.className = 'status-msg ok';
        statusEl.textContent =
          files.length === 1
            ? 'Server par save ho gaya!'
            : `${files.length} batch JSON files server par save ho gayi!`;
        setTimeout(() => {
          modal.remove();
          if (files.length === 1 && lastKey) {
            location.hash = `#/b/${enc(lastKey)}`;
          }
          route();
        }, 450);
      } catch (err) {
        saveBtn.disabled = false;
        statusEl.className = 'status-msg err';
        statusEl.textContent = err.message;
      }
    });
  }

  /* ---------- Actions & Router ---------- */
  let currentHash = null;
  const scrollMap = Object.create(null);

  function currentBatchKeyFromHash() {
    const seg = (location.hash || '').replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
    if (seg[0] === 'b' && seg[1]) {
      try {
        return decodeURIComponent(seg[1]);
      } catch {
        return seg[1];
      }
    }
    return '';
  }

  const actions = {
    reload: () => route(),
    clearListSearch: () => {
      listQuery = '';
      viewList();
    },
    setListTag: (v) => {
      listTag = v || 'All';
      viewList();
    },
    refreshBatch: async (key) => {
      delete batchCache[key];
      manifestCache = null;
      route();
    },
    setSection: (v) => {
      const key = currentBatchKeyFromHash();
      const batch = batchCache[key];
      if (!batch) return;
      const ui = getBatchUi(key);
      ui.secIdx = Number(v) || 0;
      ui.subIdx = -1;
      ui.subject = 'All';
      ui.typeFilter = 'all';
      ui.shown = 60;
      viewBatch(key);
    },
    setMode: (v) => {
      const key = currentBatchKeyFromHash();
      const batch = batchCache[key];
      if (!batch) return;
      const ui = getBatchUi(key);
      ui.mode = v === 'folders' ? 'folders' : 'items';
      viewBatch(key);
    },
    openSubfolder: (v) => {
      const key = currentBatchKeyFromHash();
      const batch = batchCache[key];
      if (!batch) return;
      const ui = getBatchUi(key);
      ui.subIdx = Number(v);
      ui.subject = 'All';
      ui.typeFilter = 'all';
      ui.shown = 60;
      refreshBatchViewOnly(batch);
    },
    backSubfolder: () => {
      const key = currentBatchKeyFromHash();
      const batch = batchCache[key];
      if (!batch) return;
      const ui = getBatchUi(key);
      ui.subIdx = -1;
      ui.subject = 'All';
      refreshBatchViewOnly(batch);
    },
    pickSubject: (v) => {
      const key = currentBatchKeyFromHash();
      const batch = batchCache[key];
      if (!batch) return;
      const ui = getBatchUi(key);
      ui.mode = 'items';
      ui.subject = v || 'All';
      ui.shown = 60;
      viewBatch(key);
    },
    setSubject: (v) => {
      const key = currentBatchKeyFromHash();
      const batch = batchCache[key];
      if (!batch) return;
      const ui = getBatchUi(key);
      ui.subject = v || 'All';
      ui.shown = 60;
      refreshBatchViewOnly(batch);
    },
    setType: (v) => {
      const key = currentBatchKeyFromHash();
      const batch = batchCache[key];
      if (!batch) return;
      const ui = getBatchUi(key);
      ui.typeFilter = v || 'all';
      ui.shown = 60;
      refreshBatchViewOnly(batch);
    },
    clearBatchSearch: () => {
      const key = currentBatchKeyFromHash();
      if (!key) return;
      const ui = getBatchUi(key);
      ui.query = '';
      ui.shown = 60;
      viewBatch(key);
    },
    showMoreItems: () => {
      const key = currentBatchKeyFromHash();
      const batch = batchCache[key];
      if (!batch) return;
      const ui = getBatchUi(key);
      ui.shown += 60;
      refreshBatchViewOnly(batch);
    },
    togglePdf: (url) => {
      const wrap = document.getElementById('pdfPreview');
      if (!wrap) return;
      if (wrap.innerHTML) {
        wrap.innerHTML = '';
        return;
      }
      wrap.innerHTML = `<div class="pdfframe-wrap"><iframe class="pdfframe" src="${esc(url)}" title="PDF Preview"></iframe></div>`;
    },
    setHlsLevel: (v) => {
      if (!hlsInstance) return;
      const lvl = Number(v);
      if (Number.isNaN(lvl)) return;
      hlsInstance.currentLevel = lvl;
      renderHlsQualityBar(hlsInstance.levels || [], lvl);
    },
    copy: (v, el) => {
      const copyDone = () => {
        if (!el) return;
        const prev = el.textContent;
        el.textContent = 'Copied';
        setTimeout(() => {
          el.textContent = prev;
        }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(v).then(copyDone).catch(() => {});
      } else {
        const t = document.createElement('textarea');
        t.value = v;
        document.body.appendChild(t);
        t.select();
        document.execCommand('copy');
        t.remove();
        copyDone();
      }
    },
    openUpload: (v) => openUploadModal(v || ''),
    closeUpload: () => {
      const m = document.getElementById('uploadModal');
      if (m) m.remove();
    },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (actions[act]) {
      actions[act](el.dataset.v, el);
    }
  });

  function route() {
    if (currentHash !== null) scrollMap[currentHash] = window.scrollY || 0;
    currentHash = location.hash || '#/';
    stopVideo();

    const pathPart = currentHash.replace(/^#\/?/, '').split('?')[0];
    const seg = pathPart
      .split('/')
      .filter(Boolean)
      .map((s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      });

    let p;
    if (seg[0] === 'b' && seg[1]) {
      if (seg[2] === 'item' && seg[3] != null) {
        p = viewItem(seg[1], seg[3]);
      } else {
        p = viewBatch(seg[1]);
      }
    } else {
      p = viewList();
    }

    const key = currentHash;
    Promise.resolve(p).then(() => {
      if (key === currentHash) window.scrollTo(0, scrollMap[key] || 0);
    });
  }

  window.addEventListener('hashchange', route);
  route();
})();
