import { getSignal } from '../lib/market.js';

export default async function handler(req, res) {
  try {
    const coin = String(req.query?.coin || 'BTC').toUpperCase();
    const data = await getSignal(coin, req.query?.force === '1');
    res.setHeader('cache-control', 's-maxage=15, stale-while-revalidate=30');
    res.status(200).json(data);
  } catch (e) {
    res.status(502).json({ error: 'Sumber data gagal dihubungi', detail: String(e?.message || e) });
  }
}
