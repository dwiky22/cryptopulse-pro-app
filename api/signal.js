import { getSignal } from '../lib/market.js';

export default async function handler(req, res) {
  try {
    const coin = String(req.query?.coin || 'BTC').toUpperCase();
    // Bobot per sumber dari backtest browser pengunjung: w=kunci:0.85,kunci2:1.20 (dibatasi server 0,55-1,45)
    let weightFactors = null;
    if (req.query?.w) {
      weightFactors = {};
      for (const part of String(req.query.w).split(',').slice(0, 90)) {
        const [k, v] = part.split(':');
        const f = Number(v);
        if (/^[a-z0-9]+$/.test(k || '') && Number.isFinite(f)) weightFactors[k] = Math.max(0.55, Math.min(1.45, f));
      }
      if (!Object.keys(weightFactors).length) weightFactors = null;
    }
    const data = await getSignal(coin, req.query?.force === '1', weightFactors);
    res.setHeader('cache-control', 's-maxage=15, stale-while-revalidate=30');
    res.status(200).json(data);
  } catch (e) {
    res.status(502).json({ error: 'Sumber data gagal dihubungi', detail: String(e?.message || e) });
  }
}
