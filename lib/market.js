// CryptoPulse Pro — server-side market aggregation (public APIs only).
// Every source is fetched live; failures yield null and render as "tidak tersedia".
const UA = { 'user-agent': 'Mozilla/5.0 (CryptoPulsePro)', accept: 'application/json' };

export async function fetchJson(url, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: UA, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
async function fetchText(url, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { ...UA, accept: 'text/html' }, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const clamp = (v, lo = -100, hi = 100) => Math.max(lo, Math.min(hi, v));
const pctScore = (pct, scale) => pct == null ? null : clamp((pct / scale) * 100);

export const COINS = {
  BTC: { symbol: 'BTCUSDT', okx: 'BTC-USDT-SWAP', uly: 'BTC-USDT', ccy: 'BTC', cg: 'bitcoin', deribit: 'BTC', cm: 'btc' },
  ETH: { symbol: 'ETHUSDT', okx: 'ETH-USDT-SWAP', uly: 'ETH-USDT', ccy: 'ETH', cg: 'ethereum', deribit: 'ETH', cm: 'eth' },
  SOL: { symbol: 'SOLUSDT', okx: 'SOL-USDT-SWAP', uly: 'SOL-USDT', ccy: 'SOL', cg: 'solana', deribit: null, cm: null },
};

function ema(values, period) {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let e = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
}
function rsi(closes, period = 14) {
  if (closes.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}
function atr(klines, period = 14) {
  if (klines.length < period + 1) return null;
  let sum = 0;
  for (let i = klines.length - period; i < klines.length; i++) {
    const [, , h, l, , , , , , , ,] = klines[i].map(Number);
    const pc = Number(klines[i - 1][4]);
    sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return sum / period;
}

async function exchangePrices(coin) {
  const s = coin; // BTC
  const jobs = [
    ['Binance', `https://data-api.binance.vision/api/v3/ticker/price?symbol=${s}USDT`, (d) => num(d.price)],
    ['OKX', `https://www.okx.com/api/v5/market/ticker?instId=${s}-USDT`, (d) => num(d.data?.[0]?.last)],
    ['Coinbase', `https://api.exchange.coinbase.com/products/${s}-USD/ticker`, (d) => num(d.price)],
    ['Kraken', `https://api.kraken.com/0/public/Ticker?pair=${s === 'BTC' ? 'XBT' : s}USD`, (d) => num(Object.values(d.result || {})[0]?.c?.[0])],
    ['Bitstamp', `https://www.bitstamp.net/api/v2/ticker/${s.toLowerCase()}usd/`, (d) => num(d.last)],
    ['Gemini', `https://api.gemini.com/v1/pubticker/${s.toLowerCase()}usd`, (d) => num(d.last)],
    ['Bitfinex', `https://api-pub.bitfinex.com/v2/ticker/t${s}USD`, (d) => num(Array.isArray(d) ? d[6] : null)],
    ['KuCoin', `https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=${s}-USDT`, (d) => num(d.data?.price)],
    ['Gate', `https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${s}_USDT`, (d) => num(d[0]?.last)],
    ['MEXC', `https://api.mexc.com/api/v3/ticker/price?symbol=${s}USDT`, (d) => num(d.price)],
    ['HTX', `https://api.huobi.pro/market/detail/merged?symbol=${s.toLowerCase()}usdt`, (d) => num(d.tick?.close)],
    ['Bitget', `https://api.bitget.com/api/v2/spot/market/tickers?symbol=${s}USDT`, (d) => num(d.data?.[0]?.lastPr)],
    ['BingX', `https://open-api.bingx.com/openApi/spot/v1/ticker/24hr?symbol=${s}-USDT`, (d) => num(d.data?.[0]?.lastPrice)],
    ['Deribit', `https://www.deribit.com/api/v2/public/get_index_price?index_name=${s.toLowerCase()}_usd`, (d) => num(d.result?.index_price)],
  ];
  const settled = await Promise.allSettled(jobs.map(async ([name, url, pick]) => {
    const price = pick(await fetchJson(url, 6000));
    if (!price) throw new Error('no price');
    return { name, price };
  }));
  const rows = settled.map((r, i) => r.status === 'fulfilled' ? r.value : { name: jobs[i][0], price: null });
  const valid = rows.filter((r) => r.price).map((r) => r.price).sort((a, b) => a - b);
  const median = valid.length ? valid[Math.floor(valid.length / 2)] : null;
  for (const r of rows) r.diffPct = r.price && median ? ((r.price - median) / median) * 100 : null;
  return { rows, median };
}

async function macro() {
  const syms = [['DXY', 'DX-Y.NYB'], ['Yield10Y', '^TNX'], ['VIX', '^VIX'], ['Nasdaq', '^IXIC'], ['Emas', 'GC=F']];
  const out = {};
  await Promise.allSettled(syms.map(async ([label, sym]) => {
    const d = await fetchJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`, 7000);
    const closes = (d.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter((v) => v != null);
    if (closes.length >= 2) {
      const last = closes[closes.length - 1], first = closes[0];
      out[label] = { value: last, change5dPct: ((last - first) / first) * 100 };
    }
  }));
  return out;
}

async function etfFlows() {
  const html = await fetchText('https://bitbo.io/treasuries/etf-flows/', 12000);
  const rows = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map((m) =>
    [...m[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gs)].map((c) => c[1].replace(/<[^>]+>/g, '').trim()));
  const data = rows.filter((r) => /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(r[0] || ''))
    .map((r) => ({ date: r[0], total: num(r[r.length - 1]) })).filter((r) => r.total != null);
  if (!data.length) return null;
  const meaningful = data.filter((r, i) => !(i === 0 && r.total === 0));
  return { latest: meaningful[0], last5d: meaningful.slice(0, 5).reduce((a, r) => a + r.total, 0), days: meaningful.slice(0, 10) };
}

async function deribitOptions(currency) {
  if (!currency) return null;
  const now = Date.now();
  const [dvol, book] = await Promise.allSettled([
    fetchJson(`https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=${currency}&start_timestamp=${now - 7 * 864e5}&end_timestamp=${now}&resolution=3600`),
    fetchJson(`https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${currency}&kind=option`, 10000),
  ]);
  const out = { dvol: null, putCallOi: null, maxPain: null, expiry: null };
  if (dvol.status === 'fulfilled') {
    const rows = dvol.value.result?.data || [];
    if (rows.length) out.dvol = num(rows[rows.length - 1][4]);
  }
  if (book.status === 'fulfilled') {
    const items = book.value.result || [];
    let callOi = 0, putOi = 0;
    const byExpiry = {};
    for (const it of items) {
      const m = /^([A-Z]+)-(\d+[A-Z]{3}\d+)-(\d+(?:\.\d+)?)-([CP])$/.exec(it.instrument_name || '');
      if (!m) continue;
      const oi = num(it.open_interest) || 0;
      if (m[4] === 'C') callOi += oi; else putOi += oi;
      (byExpiry[m[2]] ||= []).push({ strike: Number(m[3]), type: m[4], oi });
    }
    if (callOi > 0) out.putCallOi = putOi / callOi;
    const expiries = Object.entries(byExpiry).sort((a, b) =>
      b[1].reduce((x, y) => x + y.oi, 0) - a[1].reduce((x, y) => x + y.oi, 0));
    if (expiries.length) {
      const [expiry, opts] = expiries[0];
      out.expiry = expiry;
      const strikes = [...new Set(opts.map((o) => o.strike))];
      let best = null;
      for (const s of strikes) {
        let pain = 0;
        for (const o of opts) pain += o.oi * (o.type === 'C' ? Math.max(0, s - o.strike) : Math.max(0, o.strike - s));
        if (!best || pain < best.pain) best = { strike: s, pain };
      }
      out.maxPain = best?.strike ?? null;
    }
  }
  return out;
}

const cache = new Map();

export async function getSignal(coinKey = 'BTC', force = false) {
  const coin = COINS[coinKey] ? coinKey : 'BTC';
  const c = COINS[coin];
  const hit = cache.get(coin);
  if (!force && hit && Date.now() - hit.at < 15000) return hit.data;

  const B = 'https://data-api.binance.vision/api/v3';
  const jobs = {
    ticker: fetchJson(`${B}/ticker/24hr?symbol=${c.symbol}`),
    k1m: fetchJson(`${B}/klines?symbol=${c.symbol}&interval=1m&limit=240`),
    k15m: fetchJson(`${B}/klines?symbol=${c.symbol}&interval=15m&limit=200`),
    depth: fetchJson(`${B}/depth?symbol=${c.symbol}&limit=100`),
    agg: fetchJson(`${B}/aggTrades?symbol=${c.symbol}&limit=500`),
    funding: fetchJson(`https://www.okx.com/api/v5/public/funding-rate?instId=${c.okx}`),
    oi: fetchJson(`https://www.okx.com/api/v5/public/open-interest?instId=${c.okx}`),
    longShort: fetchJson(`https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${c.ccy}&period=5m`),
    taker: fetchJson(`https://www.okx.com/api/v5/rubik/stat/taker-volume?ccy=${c.ccy}&instType=CONTRACTS&period=5m`),
    liq: fetchJson(`https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=${c.uly}&state=filled&limit=100`),
    cgGlobal: fetchJson('https://api.coingecko.com/api/v3/global'),
    cgPrice: fetchJson(`https://api.coingecko.com/api/v3/simple/price?ids=${c.cg}&vs_currencies=usd,idr&include_24hr_change=true`),
    fng: fetchJson('https://api.alternative.me/fng/?limit=1'),
    stable: fetchJson('https://stablecoins.llama.fi/stablecoins?includePrices=false', 10000),
    exchanges: exchangePrices(coin),
    macro: macro(),
    options: deribitOptions(c.deribit),
    etf: coin === 'BTC' ? etfFlows() : Promise.reject(new Error('n/a')),
    mempool: coin === 'BTC' ? fetchJson('https://mempool.space/api/v1/fees/recommended') : Promise.reject(new Error('n/a')),
    hashrate: coin === 'BTC' ? fetchJson('https://mempool.space/api/v1/mining/hashrate/3d') : Promise.reject(new Error('n/a')),
    coinTickers: Promise.allSettled(['BTCUSDT','ETHUSDT','SOLUSDT'].map(sym=>fetchJson(`${B}/ticker/24hr?symbol=${sym}`))),
    mvrv: c.cm ? fetchJson(`https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=${c.cm}&metrics=CapMVRVCur&frequency=1d&page_size=2`) : Promise.reject(new Error('n/a')),
  };
  const keys = Object.keys(jobs);
  const settled = await Promise.allSettled(keys.map((k) => jobs[k]));
  const v = {};
  keys.forEach((k, i) => { v[k] = settled[i].status === 'fulfilled' ? settled[i].value : null; });

  const price = num(v.ticker?.lastPrice) ?? v.exchanges?.median ?? num(v.cgPrice?.[c.cg]?.usd);
  const change24h = num(v.ticker?.priceChangePercent) ?? num(v.cgPrice?.[c.cg]?.usd_24h_change);
  const idr = num(v.cgPrice?.[c.cg]?.idr);
  const usdIdr = price && idr ? idr / price : null;

  const k1 = Array.isArray(v.k1m) ? v.k1m : [];
  const closes1 = k1.map((k) => Number(k[4]));
  const mom = (mins) => closes1.length > mins && price
    ? ((price - closes1[closes1.length - 1 - mins]) / closes1[closes1.length - 1 - mins]) * 100 : null;
  const k15 = Array.isArray(v.k15m) ? v.k15m : [];
  const closes15 = k15.map((k) => Number(k[4]));
  const ema20 = ema(closes15, 20), ema50 = ema(closes15, 50);
  const rsiVal = rsi(closes15);
  const atrVal = atr(k15);
  const vols = k15.map((k) => Number(k[5]));
  const volRatio = vols.length > 21 ? vols[vols.length - 1] / (vols.slice(-21, -1).reduce((a, b) => a + b, 0) / 20) : null;
  // taker buy share from last 60 1m candles (CVD proxy)
  let takerBuy = null, cvd = null;
  if (k1.length >= 60) {
    const slice = k1.slice(-60);
    const tot = slice.reduce((a, k) => a + Number(k[5]), 0);
    const buy = slice.reduce((a, k) => a + Number(k[9]), 0);
    if (tot > 0) { takerBuy = buy / tot; cvd = buy - (tot - buy); }
  }
  let bookImb = null, spreadPct = null, bidWall = null, askWall = null;
  if (v.depth?.bids?.length && v.depth?.asks?.length && price) {
    const near = (rows) => rows.filter(([p]) => Math.abs(Number(p) - price) / price <= 0.01)
      .reduce((a, [p, q]) => a + Number(p) * Number(q), 0);
    const bidUsd = near(v.depth.bids), askUsd = near(v.depth.asks);
    if (bidUsd + askUsd > 0) bookImb = (bidUsd - askUsd) / (bidUsd + askUsd);
    spreadPct = ((Number(v.depth.asks[0][0]) - Number(v.depth.bids[0][0])) / price) * 100;
    const wall = (rows) => rows.map(([p, q]) => ({ price: Number(p), usd: Number(p) * Number(q) })).sort((a, b) => b.usd - a.usd)[0];
    bidWall = wall(v.depth.bids); askWall = wall(v.depth.asks);
  }
  let whale = null;
  if (Array.isArray(v.agg) && v.agg.length) {
    const big = v.agg.map((t) => ({ price: Number(t.p), usd: Number(t.p) * Number(t.q), sell: t.m }))
      .filter((t) => t.usd >= 50000).sort((a, b) => b.usd - a.usd);
    whale = { count: big.length, buyUsd: big.filter((t) => !t.sell).reduce((a, t) => a + t.usd, 0),
      sellUsd: big.filter((t) => t.sell).reduce((a, t) => a + t.usd, 0), largest: big[0] || null };
  }
  const funding = num(v.funding?.data?.[0]?.fundingRate);
  const oiUsd = num(v.oi?.data?.[0]?.oiUsd);
  const lsRatio = num(v.longShort?.data?.[0]?.[1]);
  let okxTaker = null;
  if (v.taker?.data?.length) {
    const rows = v.taker.data.slice(0, 12);
    const buy = rows.reduce((a, r) => a + (num(r[1]) || 0), 0);
    const sell = rows.reduce((a, r) => a + (num(r[2]) || 0), 0);
    if (buy + sell > 0) okxTaker = buy / (buy + sell);
  }
  let liq = null;
  if (v.liq?.data?.[0]?.details?.length) {
    const det = v.liq.data[0].details;
    let longUsd = 0, shortUsd = 0, largest = null;
    for (const d of det) {
      const usd = (num(d.sz) || 0) * (num(d.bkPx) || 0);
      if (d.posSide === 'long') longUsd += usd; else shortUsd += usd;
      if (!largest || usd > largest.usd) largest = { usd, side: d.posSide, price: num(d.bkPx) };
    }
    liq = { count: det.length, longUsd, shortUsd, largest };
  }
  const dominance = num(v.cgGlobal?.data?.market_cap_percentage?.btc);
  const totalMcap = num(v.cgGlobal?.data?.total_market_cap?.usd);
  const mcapChange = num(v.cgGlobal?.data?.market_cap_change_percentage_24h_usd);
  const fng = num(v.fng?.data?.[0]?.value);
  let stableChange = null, stableTotal = null;
  if (v.stable?.peggedAssets?.length) {
    let now = 0, prev = 0;
    for (const a of v.stable.peggedAssets) {
      now += num(a.circulating?.peggedUSD) || 0;
      prev += num(a.circulatingPrevWeek?.peggedUSD) || 0;
    }
    stableTotal = now || null;
    if (prev > 0) stableChange = ((now - prev) / prev) * 100;
  }
  const mvrv = num(v.mvrv?.data?.[v.mvrv.data.length - 1]?.CapMVRVCur);
  const fees = v.mempool ? { fastest: v.mempool.fastestFee, halfHour: v.mempool.halfHourFee, hour: v.mempool.hourFee } : null;
  const hashEH = v.hashrate?.currentHashrate ? v.hashrate.currentHashrate / 1e18 : null;
  const opt = v.options;
  const etf = v.etf;
  const mac = v.macro || {};

  const comp = [];
  const add = (key, label, score, weight, detail, cat) => comp.push({
    key, label, score: score == null ? null : Math.round(clamp(score)), weight, detail, cat,
    status: score == null ? 'unavailable' : 'ok',
  });
  add('mom5m', 'Momentum 5 menit', pctScore(mom(5), 0.35), 3, mom(5) != null ? mom(5).toFixed(3) + '%' : null, 'short');
  add('mom15m', 'Momentum 15 menit', pctScore(mom(15), 0.6), 3, mom(15) != null ? mom(15).toFixed(3) + '%' : null, 'short');
  add('mom1h', 'Momentum 1 jam', pctScore(mom(60), 1.2), 3, mom(60) != null ? mom(60).toFixed(2) + '%' : null, 'mid');
  add('mom4h', 'Momentum 4 jam', pctScore(mom(239), 2.5), 2, mom(239) != null ? mom(239).toFixed(2) + '%' : null, 'mid');
  add('mom24h', 'Momentum 24 jam', pctScore(change24h, 6), 2, change24h != null ? change24h.toFixed(2) + '%' : null, 'long');
  add('ema', 'Tren EMA 20/50 (15m)', ema20 && ema50 && price ? clamp(((price / ema50 - 1) * 100) / 1.5 * 100 * 0.6 + (ema20 > ema50 ? 25 : -25)) : null, 3,
    ema20 && ema50 ? `EMA20 ${ema20.toFixed(0)} vs EMA50 ${ema50.toFixed(0)}` : null, 'mid');
  add('rsi', 'RSI 14 (15m)', rsiVal != null ? clamp((rsiVal - 50) * 2.2) : null, 2, rsiVal != null ? rsiVal.toFixed(1) : null, 'mid');
  add('volume', 'Volume vs rata-rata', volRatio != null && mom(15) != null ? clamp(Math.sign(mom(15)) * Math.min(80, (volRatio - 0.6) * 60)) : null, 1,
    volRatio != null ? volRatio.toFixed(2) + 'x' : null, 'short');
  add('cvd', 'CVD taker buy 1 jam', takerBuy != null ? clamp((takerBuy - 0.5) * 400) : null, 3,
    takerBuy != null ? (takerBuy * 100).toFixed(1) + '% buy' : null, 'short');
  add('book', 'Order book imbalance ±1%', bookImb != null ? clamp(bookImb * 160) : null, 3,
    bookImb != null ? (bookImb * 100).toFixed(1) + '%' : null, 'short');
  add('whale', 'Whale trade ≥$50rb', whale && whale.buyUsd + whale.sellUsd > 0 ? clamp(((whale.buyUsd - whale.sellUsd) / (whale.buyUsd + whale.sellUsd)) * 120) : null, 2,
    whale ? `${whale.count} trade besar` : null, 'short');
  add('funding', 'Funding rate OKX', funding != null ? clamp(-funding * 100 * 4000) : null, 2,
    funding != null ? (funding * 100).toFixed(4) + '%/8j' : null, 'mid');
  add('longshort', 'Rasio long/short OKX', lsRatio != null ? clamp((lsRatio - 1) * 90) : null, 2,
    lsRatio != null ? lsRatio.toFixed(2) : null, 'mid');
  add('okxtaker', 'Taker buy/sell OKX', okxTaker != null ? clamp((okxTaker - 0.5) * 350) : null, 2,
    okxTaker != null ? (okxTaker * 100).toFixed(1) + '% buy' : null, 'short');
  add('liq', 'Likuidasi terakhir OKX', liq && liq.longUsd + liq.shortUsd > 0 ? clamp(((liq.shortUsd - liq.longUsd) / (liq.shortUsd + liq.longUsd)) * 100) : null, 2,
    liq ? `${liq.count} event` : null, 'short');
  add('fng', 'Fear & Greed (kontrarian)', fng != null ? clamp((50 - fng) * 1.6) : null, 1,
    fng != null ? String(fng) : null, 'long');
  add('dominance', 'Dominasi BTC', dominance != null ? clamp((coin === 'BTC' ? 1 : -1) * (dominance - 50) * 6) : null, 1,
    dominance != null ? dominance.toFixed(1) + '%' : null, 'long');
  add('mcap', 'Total market cap 24j', pctScore(mcapChange, 5), 1, mcapChange != null ? mcapChange.toFixed(2) + '%' : null, 'long');
  add('stable', 'Suplai stablecoin 7 hari', pctScore(stableChange, 1.5), 1, stableChange != null ? stableChange.toFixed(2) + '%' : null, 'long');
  add('dvol', 'DVOL Deribit', opt?.dvol != null ? clamp((55 - opt.dvol) * 1.8) : null, 1,
    opt?.dvol != null ? opt.dvol.toFixed(1) : null, 'mid');
  add('putcall', 'Put/Call OI Deribit', opt?.putCallOi != null ? clamp((0.8 - opt.putCallOi) * 120) : null, 1,
    opt?.putCallOi != null ? opt.putCallOi.toFixed(2) : null, 'mid');
  add('maxpain', 'Max pain opsi', opt?.maxPain && price ? pctScore(((opt.maxPain - price) / price) * 100, 8) : null, 1,
    opt?.maxPain ? '$' + opt.maxPain.toLocaleString('en-US') + ' (' + opt.expiry + ')' : null, 'long');
  add('mvrv', 'MVRV', mvrv != null ? clamp((1.6 - mvrv) * 55) : null, 1, mvrv != null ? mvrv.toFixed(2) : null, 'long');
  add('etf', 'Arus ETF BTC 5 hari', etf ? pctScore(etf.last5d, 600) : null, 2,
    etf ? (etf.last5d >= 0 ? '+' : '') + etf.last5d.toFixed(0) + ' jt USD' : null, 'long');
  add('dxy', 'DXY 5 hari', mac.DXY ? pctScore(-mac.DXY.change5dPct, 1.5) : null, 1,
    mac.DXY ? mac.DXY.value.toFixed(1) + ' (' + mac.DXY.change5dPct.toFixed(2) + '%)' : null, 'long');
  add('vix', 'VIX', mac.VIX ? clamp((20 - mac.VIX.value) * 4) : null, 1,
    mac.VIX ? mac.VIX.value.toFixed(1) : null, 'long');
  add('nasdaq', 'Nasdaq 5 hari', mac.Nasdaq ? pctScore(mac.Nasdaq.change5dPct, 3) : null, 1,
    mac.Nasdaq ? mac.Nasdaq.change5dPct.toFixed(2) + '%' : null, 'long');

  const horizons = [
    ['15d', '15 detik', { short: 1, mid: 0.15, long: 0 }],
    ['1m', '1 menit', { short: 1, mid: 0.3, long: 0 }],
    ['2m', '2 menit', { short: 1, mid: 0.4, long: 0.05 }],
    ['5m', '5 menit', { short: 1, mid: 0.6, long: 0.1 }],
    ['15m', '15 menit', { short: 0.9, mid: 0.8, long: 0.2 }],
    ['30m', '30 menit', { short: 0.7, mid: 1, long: 0.3 }],
    ['1j', '1 jam', { short: 0.5, mid: 1, long: 0.5 }],
    ['2j', '2 jam', { short: 0.35, mid: 1, long: 0.7 }],
    ['3j', '3 jam', { short: 0.25, mid: 0.9, long: 0.9 }],
    ['6j', '6 jam', { short: 0.15, mid: 0.8, long: 1 }],
    ['12j', '12 jam', { short: 0.1, mid: 0.6, long: 1 }],
    ['24j', '24 jam', { short: 0.05, mid: 0.5, long: 1 }],
  ].map(([key, label, w]) => {
    let sum = 0, tot = 0;
    for (const cm of comp) {
      if (cm.score == null) continue;
      const weight = cm.weight * (w[cm.cat] ?? 0);
      sum += cm.score * weight; tot += weight;
    }
    const score = tot ? Math.round(sum / tot) : null;
    return { key, label, score, direction: score == null ? 'tidak tersedia' : score >= 25 ? 'cenderung naik' : score <= -25 ? 'cenderung turun' : 'netral/lemah' };
  });

  const main = horizons.find((h) => h.key === '1j');
  const sorted = comp.filter((x) => x.score != null).map((x) => ({ ...x, contribution: Math.round(x.score * x.weight) }))
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  const drivers = sorted.filter((x) => Math.sign(x.score) === Math.sign(main.score || 1)).slice(0, 3);
  const holders = sorted.filter((x) => Math.sign(x.score) !== Math.sign(main.score || 1)).slice(0, 3);
  const summary = main.score == null ? 'Data belum cukup untuk skor.'
    : `Skor 1 jam ${main.score} (${main.direction}). Pendorong: ${drivers.map((d) => d.label).join(', ') || '-'}. Penahan: ${holders.map((d) => d.label).join(', ') || '-'}.`;

  // support / resistance from 15m candles
  let support = null, resistance = null;
  if (k15.length >= 50 && price) {
    const lows = k15.slice(-96).map((k) => Number(k[3])).filter((x) => x < price).sort((a, b) => b - a);
    const highs = k15.slice(-96).map((k) => Number(k[2])).filter((x) => x > price).sort((a, b) => a - b);
    support = lows[0] ?? null; resistance = highs[0] ?? null;
  }

  const ref = horizons.find((h) => h.key === '15m');
  const atrPct = atrVal && price ? (atrVal / price) * 100 : null;
  let efficiency = null;
  if (closes15.length >= 33) {
    const seg = closes15.slice(-33);
    const net = Math.abs(seg[seg.length-1]-seg[0]);
    let path = 0; for (let i=1;i<seg.length;i++) path += Math.abs(seg[i]-seg[i-1]);
    efficiency = path > 0 ? (net/path)*100 : null;
  }
  const regime = atrPct == null ? 'Rezim: tidak tersedia'
    : atrPct >= 0.6 && (efficiency ?? 100) < 35 ? 'Rezim: Volatil ekstrem'
    : atrPct >= 0.6 ? 'Rezim: Volatil · tren'
    : (efficiency ?? 0) >= 40 ? 'Rezim: Tren'
    : (efficiency ?? 100) < 20 ? 'Rezim: Sideways' : 'Rezim: Transisi';
  const scored = comp.filter((x)=>x.score!=null && x.score!==0);
  const refSign = Math.sign(ref.score || 0);
  const agreement = scored.length && refSign ? Math.round(scored.filter((x)=>Math.sign(x.score)===refSign).length/scored.length*100) : null;
  const wTot = scored.reduce((a,x)=>a+Math.abs(x.score)*x.weight,0);
  const wOpp = scored.filter((x)=>refSign && Math.sign(x.score)!==refSign).reduce((a,x)=>a+Math.abs(x.score)*x.weight,0);
  const conflict = wTot && refSign ? Math.round(wOpp/wTot*100) : null;
  const strength = ref.score==null ? 'tidak tersedia' : Math.abs(ref.score)>=50 ? 'Sinyal kuat' : Math.abs(ref.score)>=25 ? 'Sinyal sedang' : 'Sinyal lemah';
  const dirLabel = ref.score==null ? 'tidak tersedia' : ref.score>=25 ? 'Cenderung naik' : ref.score<=-25 ? 'Cenderung turun' : 'Netral / belum jelas';
  const summaryRef = ref.score==null ? 'Data belum cukup untuk skor.'
    : `Skor 15 menit ${ref.score>=0?'+':''}${ref.score} (${dirLabel.toLowerCase()}) karena ${drivers.length?('dorongan '+(refSign>=0?'naik':'turun')+' dari '+drivers.map(d=>d.label+' ('+(d.contribution>=0?'+':'')+d.contribution+')').join(', ')):'tidak ada pendorong dominan'}${holders.length?(', tertahan oleh '+holders.map(d=>d.label+' ('+(d.contribution>=0?'+':'')+d.contribution+')').join(', ')):''}.`;
  const coinNames={BTC:'Bitcoin',ETH:'Ethereum',SOL:'Solana'};
  const coins = ['BTC','ETH','SOL'].map((k,i)=>{
    const r = Array.isArray(v.coinTickers) ? v.coinTickers[i] : null;
    const t = r && r.status==='fulfilled' ? r.value : null;
    return { coin:k, name:coinNames[k], price:num(t?.lastPrice), change24h:num(t?.priceChangePercent) };
  });

  const data = {
    coin, price, priceIdr: idr, usdIdr, change24h, updatedAt: new Date().toISOString(),
    high24h: num(v.ticker?.highPrice), low24h: num(v.ticker?.lowPrice),
    scoreRef: ref.score, directionRef: dirLabel, strength, regime, atrPct, efficiency,
    agreement, conflict, summaryRef, drivers, holders, coins,
    score: main.score, direction: main.direction, summary, horizons,
    components: sorted.concat(comp.filter((x) => x.score == null).map((x) => ({ ...x, contribution: 0 }))),
    sourcesOk: comp.filter((x) => x.score != null).length, sourcesTotal: comp.length,
    spark: closes1.slice(-120),
    exchanges: v.exchanges?.rows || [], exchangeMedian: v.exchanges?.median ?? null,
    funding, oiUsd, lsRatio, liq, whale, book: { imbalance: bookImb, spreadPct, bidWall, askWall },
    takerBuy, cvd, rsi: rsiVal, ema20, ema50, atr: atrVal, support, resistance,
    fng, dominance, totalMcap, stableTotal, stableChange, mvrv, fees, hashEH,
    options: opt, etf, macro: mac,
  };
  cache.set(coin, { at: Date.now(), data });
  return data;
}
