// Signal history. Persistence is optional:
// - If KV_REST_API_URL + KV_REST_API_TOKEN (Vercel KV / Upstash) env vars exist,
//   history is stored there and shared across visitors.
// - Otherwise history lives in the visitor's browser (localStorage) and this
//   endpoint reports mode "browser". No history is ever fabricated.
const KEY = 'cryptopulse:history';

async function kv(command) {
  const url = process.env.KV_REST_API_URL, token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  const r = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!r.ok) throw new Error('KV HTTP ' + r.status);
  return (await r.json()).result;
}

export default async function handler(req, res) {
  const hasKv = Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
  try {
    if (req.method === 'POST') {
      if (!hasKv) return res.status(200).json({ mode: 'browser', stored: false });
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const entry = {
        at: new Date().toISOString(), coin: String(body.coin || 'BTC'),
        score: Number(body.score), price: Number(body.price),
      };
      if (!Number.isFinite(entry.score) || !Number.isFinite(entry.price)) {
        return res.status(400).json({ error: 'score dan price wajib angka' });
      }
      await kv(['LPUSH', KEY, JSON.stringify(entry)]);
      await kv(['LTRIM', KEY, 0, 499]);
      return res.status(200).json({ mode: 'kv', stored: true });
    }
    if (!hasKv) return res.status(200).json({ mode: 'browser', entries: [] });
    const raw = await kv(['LRANGE', KEY, 0, 99]);
    const entries = (raw || []).map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean);
    return res.status(200).json({ mode: 'kv', entries });
  } catch (e) {
    return res.status(502).json({ error: String(e?.message || e) });
  }
}
