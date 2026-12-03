import express from 'express';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const DATA_DIR = path.join(__dirname, 'data');
const BATCHES_DIR = path.join(DATA_DIR, 'batches');
const MANIFEST_PATH = path.join(DATA_DIR, 'batches-manifest.json');

const SAFE_KEY_RE = /^[a-zA-Z0-9_-]{1,96}$/;

app.use(express.json({ limit: '50mb' }));

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

function batchFilePath(key) {
  if (!SAFE_KEY_RE.test(key)) return null;
  const resolved = path.resolve(BATCHES_DIR, `${key}.json`);
  if (!resolved.startsWith(BATCHES_DIR + path.sep)) return null;
  return resolved;
}

function isAllowedRemoteUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const h = u.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h === '::1' ||
      h.endsWith('.local') ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function inferItemType(rawUrl, explicitType) {
  const t = String(explicitType || '').trim().toLowerCase();
  if (t) return t;
  const u = String(rawUrl || '').toLowerCase();
  if (/\.m3u8(\?|#|$)/.test(u)) return 'hls';
  if (/(?:youtu\.be\/|youtube\.com\/)/.test(u)) return 'youtube';
  if (/\.pdf(\?|#|$)/.test(u)) return 'pdf';
  return 'link';
}

function collectSectionLeaves(nodes, out = []) {
  if (!Array.isArray(nodes)) return out;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node.items)) {
      collectSectionLeaves(node.items, out);
    } else if (node.url || node.link || node.video_url || node.pdf_url || node.src) {
      out.push(node);
    }
  }
  return out;
}

function computeStats(data) {
  const stats = { hls: 0, youtube: 0, pdf: 0, link: 0, total: 0 };
  let list = Array.isArray(data.lectures) && data.lectures.length ? data.lectures : null;
  if (!list && Array.isArray(data.sections)) {
    list = collectSectionLeaves(data.sections);
  }
  if (!list) list = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const url = item.url || item.link || item.video_url || item.pdf_url || item.src || '';
    const t = inferItemType(url, item.type);
    if (t === 'hls') stats.hls += 1;
    else if (t === 'youtube') stats.youtube += 1;
    else if (t === 'pdf') stats.pdf += 1;
    else stats.link += 1;
    stats.total += 1;
  }
  return stats;
}

/* ---------- Batches Manifest & Local Batch JSON API ---------- */
app.get('/api/batches', async (_req, res) => {
  try {
    const manifest = fsSync.existsSync(MANIFEST_PATH)
      ? await readJson(MANIFEST_PATH)
      : { batches: [] };
    const baseBatches = Array.isArray(manifest.batches) ? manifest.batches : [];
    const seenKeys = new Set();

    const batches = baseBatches.map((b) => {
      const key = String(b.key || '').trim();
      seenKeys.add(key);
      const fp = batchFilePath(key);
      const available = Boolean(fp && fsSync.existsSync(fp));
      return {
        ...b,
        url: b.url || `/data/batches/${encodeURIComponent(key)}.json`,
        available,
      };
    });

    if (fsSync.existsSync(BATCHES_DIR)) {
      const files = await fs.readdir(BATCHES_DIR);
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        const key = file.slice(0, -5);
        if (!SAFE_KEY_RE.test(key) || seenKeys.has(key)) continue;
        try {
          const data = await readJson(path.join(BATCHES_DIR, file));
          seenKeys.add(key);
          const computed = computeStats(data);
          const stats = data.stats || {
            hls: computed.hls,
            youtube: computed.youtube,
            pdf: computed.pdf,
            link: computed.link,
          };
          batches.push({
            key,
            title: data.title || key,
            subtitle: data.subtitle || '',
            tagline: data.tagline || 'Recorded',
            icon: data.icon || 'graduation-cap',
            color: data.color || '#F59E0B',
            layout: data.layout || 'tabs',
            totalLectures: Number(data.totalLectures ?? computed.total ?? 0),
            hlsCount: Number(data.hlsCount ?? stats.hls ?? 0),
            youtubeCount: Number(data.youtubeCount ?? stats.youtube ?? 0),
            pdfCount: Number(data.pdfCount ?? stats.pdf ?? 0),
            stats,
            sections: Array.isArray(data.sections)
              ? data.sections.map((s) => ({
                  title: s.title || 'Section',
                  count: Number(s.count ?? (Array.isArray(s.items) ? s.items.length : 0)),
                }))
              : [],
            url: `/data/batches/${encodeURIComponent(key)}.json`,
            batchId: data.batchId || '',
            tags: Array.isArray(data.tags) ? data.tags : [],
            thumbnail: data.thumbnail || '',
            available: true,
          });
        } catch {
          // Ignore malformed JSON files
        }
      }
    }

    res.setHeader('cache-control', 'no-store');
    res.json({ batches });
  } catch (err) {
    console.error('Failed to load manifest:', err);
    res.status(500).json({ error: 'Manifest load nahi ho paya.' });
  }
});

app.get('/api/batches/:key', async (req, res) => {
  const key = String(req.params.key || '').trim();
  const fp = batchFilePath(key);
  if (!fp) {
    return res.status(400).json({ error: 'Invalid batch key.' });
  }
  if (!fsSync.existsSync(fp)) {
    return res.status(404).json({
      error: `Batch JSON file (/data/batches/${key}.json) server par abhi upload nahi hai.`,
      key,
      missing: true,
    });
  }
  try {
    const data = await readJson(fp);
    res.setHeader('cache-control', 'no-store');
    res.json(data);
  } catch (err) {
    console.error(`Failed to read batch ${key}:`, err);
    res.status(500).json({ error: 'Batch JSON parse karne me error aaya.' });
  }
});

app.post('/api/batches/:key', async (req, res) => {
  const key = String(req.params.key || '').trim();
  const fp = batchFilePath(key);
  if (!fp) {
    return res.status(400).json({ error: 'Invalid batch key. Sirf letters, numbers, - aur _ allowed hain.' });
  }

  const payload = req.body;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return res.status(400).json({ error: 'Valid JSON object bhejo.' });
  }
  if (!Array.isArray(payload.sections) && !Array.isArray(payload.lectures)) {
    return res.status(400).json({ error: 'JSON me "sections" ya "lectures" array hona zaroori hai.' });
  }

  try {
    await fs.mkdir(BATCHES_DIR, { recursive: true });
    const normalized = { ...payload, key: payload.key || key };
    await fs.writeFile(fp, JSON.stringify(normalized, null, 2), 'utf8');

    try {
      const manifest = fsSync.existsSync(MANIFEST_PATH)
        ? await readJson(MANIFEST_PATH)
        : { batches: [] };
      const list = Array.isArray(manifest.batches) ? manifest.batches : [];
      const computed = computeStats(normalized);
      const stats = normalized.stats || {
        hls: computed.hls,
        youtube: computed.youtube,
        pdf: computed.pdf,
        link: computed.link,
      };
      const sectionSummaries = Array.isArray(normalized.sections)
        ? normalized.sections.map((s) => ({
            title: s.title || 'Section',
            count: Number(s.count ?? (Array.isArray(s.items) ? s.items.length : 0)),
          }))
        : [];
      const idx = list.findIndex((b) => b.key === key);
      const entry = {
        ...(idx >= 0 ? list[idx] : {}),
        key,
        title: normalized.title || (idx >= 0 ? list[idx].title : key),
        subtitle: normalized.subtitle ?? (idx >= 0 ? list[idx].subtitle : ''),
        tagline: normalized.tagline || (idx >= 0 ? list[idx].tagline : 'Recorded'),
        icon: normalized.icon || (idx >= 0 ? list[idx].icon : 'graduation-cap'),
        color: normalized.color || (idx >= 0 ? list[idx].color : '#F59E0B'),
        layout: normalized.layout || (idx >= 0 ? list[idx].layout : 'tabs'),
        totalLectures: Number(
          normalized.totalLectures ?? (idx >= 0 ? list[idx].totalLectures : computed.total) ?? computed.total
        ),
        hlsCount: Number(normalized.hlsCount ?? stats.hls ?? 0),
        youtubeCount: Number(normalized.youtubeCount ?? stats.youtube ?? 0),
        pdfCount: Number(normalized.pdfCount ?? stats.pdf ?? 0),
        stats,
        sections: sectionSummaries.length
          ? sectionSummaries
          : idx >= 0
          ? list[idx].sections || []
          : [],
        url: `/data/batches/${encodeURIComponent(key)}.json`,
        batchId:
          normalized.batchId ||
          (idx >= 0 ? list[idx].batchId : `#${String(list.length + 1).padStart(4, '0')}`),
        tags: Array.isArray(normalized.tags)
          ? normalized.tags
          : idx >= 0
          ? list[idx].tags || []
          : [],
        thumbnail: normalized.thumbnail || (idx >= 0 ? list[idx].thumbnail : ''),
      };
      if (idx >= 0) list[idx] = entry;
      else list.push(entry);
      await fs.writeFile(MANIFEST_PATH, JSON.stringify({ batches: list }, null, 2), 'utf8');
    } catch (manifestErr) {
      console.error('Manifest sync warning:', manifestErr);
    }

    res.json({ ok: true, key, url: `/data/batches/${encodeURIComponent(key)}.json` });
  } catch (err) {
    console.error(`Failed to save batch ${key}:`, err);
    res.status(500).json({ error: 'Batch file server par save nahi ho payi.' });
  }
});

/* ---------- HLS CORS Proxy (plays CloudFront .m3u8 streams in browser) ---------- */
function rewriteM3u8(content, baseUrl) {
  const lines = content.split(/\r?\n/);
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
          try {
            const abs = new URL(uri, baseUrl).href;
            return `URI="/api/hls?url=${encodeURIComponent(abs)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        const abs = new URL(trimmed, baseUrl).href;
        return `/api/hls?url=${encodeURIComponent(abs)}`;
      } catch {
        return line;
      }
    })
    .join('\n');
}

app.get('/api/hls', async (req, res) => {
  const targetUrl = String(req.query.url || '').trim();
  if (!targetUrl || !isAllowedRemoteUrl(targetUrl)) {
    return res.status(400).json({ error: 'Invalid HLS URL' });
  }

  try {
    const headers = { accept: '*/*' };
    if (req.headers.range) headers.range = req.headers.range;

    const up = await fetch(targetUrl, { headers });
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('cache-control', 'no-store');

    if (!up.ok && up.status !== 206) {
      return res.status(up.status).end();
    }

    const ct = up.headers.get('content-type') || '';
    const isPlaylist = /mpegurl|m3u8/i.test(ct) || /\.m3u8(\?|$)/i.test(targetUrl);

    if (isPlaylist) {
      const text = await up.text();
      const rewritten = rewriteM3u8(text, targetUrl);
      res.status(200);
      res.setHeader('content-type', 'application/vnd.apple.mpegurl; charset=utf-8');
      return res.send(rewritten);
    }

    res.status(up.status);
    if (ct) res.setHeader('content-type', ct);
    const cl = up.headers.get('content-length');
    if (cl) res.setHeader('content-length', cl);
    const ar = up.headers.get('accept-ranges');
    if (ar) res.setHeader('accept-ranges', ar);
    const cr = up.headers.get('content-range');
    if (cr) res.setHeader('content-range', cr);

    if (!up.body) return res.end();
    Readable.fromWeb(up.body).pipe(res);
  } catch (err) {
    console.error('HLS proxy error:', err.message);
    res.status(502).json({ error: 'HLS stream fetch failed' });
  }
});

/* ---------- PDF Proxy (handles Cloudflare/X-Frame-Options on educp & S3 PDFs) ---------- */
app.get('/api/pdf', async (req, res) => {
  const targetUrl = String(req.query.url || '').trim();
  if (!targetUrl || !isAllowedRemoteUrl(targetUrl)) {
    return res.status(400).json({ error: 'Invalid PDF URL' });
  }

  const isDownload = req.query.download === '1';
  let filename = 'document.pdf';
  try {
    const base = path.basename(new URL(targetUrl).pathname) || 'document.pdf';
    const clean = base.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (clean) filename = clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
  } catch {
    // keep default filename
  }

  try {
    const headerAttempts = [
      { 'user-agent': 'okhttp/4.12.0', accept: 'application/pdf,*/*' },
      { 'user-agent': 'okhttp/4.9.3', accept: '*/*' },
    ];
    let up = null;
    for (const headers of headerAttempts) {
      up = await fetch(targetUrl, { headers, redirect: 'follow' });
      if (up.ok) break;
    }

    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('cache-control', 'no-store');

    if (!up || !up.ok) {
      if (up && up.status === 403 && !isDownload) {
        return res.redirect(302, targetUrl);
      }
      return res.status(up ? up.status : 502).json({ error: `PDF fetch failed (HTTP ${up ? up.status : 502})` });
    }

    const ct = up.headers.get('content-type') || 'application/pdf';
    res.status(200);
    res.setHeader('content-type', ct.includes('pdf') ? ct : 'application/pdf');
    const cl = up.headers.get('content-length');
    if (cl) res.setHeader('content-length', cl);
    res.setHeader(
      'content-disposition',
      `${isDownload ? 'attachment' : 'inline'}; filename="${filename}"`
    );

    if (!up.body) return res.end();
    Readable.fromWeb(up.body).pipe(res);
  } catch (err) {
    console.error('PDF proxy error:', err.message);
    res.status(502).json({ error: 'PDF fetch failed' });
  }
});

/* ---------- Static Data & App Routes ---------- */
app.get('/data/batches-manifest.json', (_req, res) => {
  res.setHeader('cache-control', 'no-store');
  res.sendFile(MANIFEST_PATH);
});

app.get('/data/batches/:file', (req, res) => {
  const file = String(req.params.file || '');
  const key = file.endsWith('.json') ? file.slice(0, -5) : '';
  const fp = key ? batchFilePath(key) : null;
  if (!fp) return res.status(400).json({ error: 'Invalid batch path' });
  if (!fsSync.existsSync(fp)) {
    return res.status(404).json({ error: `Batch file /data/batches/${key}.json not found`, key, missing: true });
  }
  res.setHeader('cache-control', 'no-store');
  res.sendFile(fp);
});

app.use('/assets', express.static(path.join(__dirname, 'public', 'assets')));

app.get('/app.js', (_req, res) => {
  res.setHeader('cache-control', 'no-store');
  res.sendFile(path.join(__dirname, 'app.js'));
});

app.get('/', (_req, res) => {
  res.setHeader('cache-control', 'no-store');
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/data/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`L2R STUDY server listening on http://0.0.0.0:${PORT}`);
});
