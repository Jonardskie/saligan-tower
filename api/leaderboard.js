/**
 * Optional live event leaderboard backed by Vercel KV / Upstash Redis REST API.
 * Falls back cleanly ({ configured: false }) when env vars are not set.
 */
const KEY = 'saligan:lb:v1';

function getKvConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function kv(cfg, args) {
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error('KV request failed');
  const data = await res.json();
  return data.result;
}

function parseEntries(raw) {
  const out = [];
  for (let i = 0; i < raw.length; i += 2) {
    const score = Number(raw[i + 1]) || 0;
    try {
      const item = JSON.parse(raw[i]);
      out.push({ name: item.n, group: item.g || '', score });
    } catch {
      out.push({ name: String(raw[i]).slice(0, 24), group: '', score });
    }
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const cfg = getKvConfig();
  if (!cfg) {
    return res.status(200).json({ configured: false, entries: [] });
  }

  try {
    if (req.method === 'GET') {
      const raw = await kv(cfg, ['ZREVRANGE', KEY, 0, 19, 'WITHSCORES']);
      return res.status(200).json({ configured: true, entries: parseEntries(raw || []) });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const name = String(body.name || '').trim().slice(0, 20);
      const group = String(body.group || '').trim().slice(0, 24);
      const score = Math.floor(Number(body.score));
      if (!name || !Number.isFinite(score) || score < 1 || score > 9999) {
        return res.status(400).json({ error: 'Invalid name or score' });
      }
      const member = JSON.stringify({ n: name, g: group, t: Date.now() });
      await kv(cfg, ['ZADD', KEY, score, member]);
      const raw = await kv(cfg, ['ZREVRANGE', KEY, 0, 19, 'WITHSCORES']);
      return res.status(200).json({ configured: true, entries: parseEntries(raw || []) });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: 'Leaderboard unavailable' });
  }
}
