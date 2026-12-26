// CryptoPulse Pro — server-side market aggregation (public APIs only).
// Every source is fetched live; failures yield null and render as "tidak tersedia".
const UA = { 'user-agent': 'Mozilla/5.0 (CryptoPulsePro)', accept: 'application/json' };

let inflight = 0; const waiters = [];
async function acquire() { if (inflight < 10) { inflight++; return; } await new Promise(r => waiters.push(r)); inflight++; }
function release() { inflight--; const w = waiters.shift(); if (w) w(); }
export async function fetchJson(url, timeoutMs = 12000) {
  await acquire();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: UA, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); release(); }
}
async function fetchText(url, timeoutMs = 14000) {
  await acquire();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { ...UA, accept: 'text/html' }, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); release(); }
}
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const clamp = (v, lo = -100, hi = 100) => Math.max(lo, Math.min(hi, v));
const fmtUsd=(v)=>v==null?'—':'$'+Math.round(v).toLocaleString('en-US');
const pctScore = (pct, scale) => pct == null ? null : clamp((pct / scale) * 100);
const sgnPct = (v, d = 2) => v == null ? '—' : (v >= 0 ? '+' : '') + Number(v).toFixed(d) + '%';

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
    ['Crypto.com', `https://api.crypto.com/exchange/v1/public/get-tickers?instrument_name=${s}_USDT`, (d) => num(d.result?.data?.[0]?.a)],
    ['LBank', `https://api.lbkex.com/v2/ticker/24hr.do?symbol=${s.toLowerCase()}_usdt`, (d) => num(d.data?.[0]?.ticker?.latest)],
    ['dYdX', `https://indexer.dydx.trade/v4/perpetualMarkets?ticker=${s}-USD`, (d) => num(d.markets?.[`${s}-USD`]?.oraclePrice)],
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
  const syms = [['DXY', 'DX-Y.NYB'], ['Yield10Y', '^TNX'], ['VIX', '^VIX'], ['Nasdaq', '^IXIC'], ['Emas', 'GC=F'], ['CME', 'BTC=F'], ['BTCdaily', 'BTC-USD'], ['SPX', '^GSPC'], ['Minyak', 'CL=F'], ['Tembaga', 'HG=F'], ['USDJPY', 'JPY=X'], ['Yield5Y', '^FVX'], ['Yield3M', '^IRX']];
  const out = {};
  await Promise.allSettled(syms.map(async ([label, sym]) => {
    const d = await fetchJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1mo&interval=1d`, 7000);
    const closes = (d.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter((v) => v != null);
    if (closes.length >= 2) {
      const last = closes[closes.length - 1], first = closes[0];
      const first5 = closes[Math.max(0, closes.length - 6)]; out[label] = { value: last, change5dPct: ((last - first5) / first5) * 100, closes };
    }
  }));
  return out;
}

async function etfFlows() {
  const html = await fetchText('https://bitbo.io/treasuries/etf-flows/', 12000);
  const rows = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map((m) =>
    [...m[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gs)].map((c) => c[1].replace(/<[^>]+>/g, '').trim()));
  const header = rows.find((r) => r[0] === 'Date') || [];
  const data = rows.filter((r) => /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(r[0] || ''))
    .map((r) => ({ date: r[0], total: num(r[r.length - 1]),
      funds: header.slice(1, -1).map((name, i) => ({ name, flow: num(r[i + 1]) })).filter((f) => f.flow != null) }))
    .filter((r) => r.total != null);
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
  const out = { dvol: null, dvolChange7d: null, putCallOi: null, putCallVol: null, skew: null, skewDetail: null, ivTermSlope: null, termStructure: null, callWall: null, putWall: null, maxPain: null, expiry: null, expiryDays: null };
  if (dvol.status === 'fulfilled') {
    const rows = dvol.value.result?.data || [];
    if (rows.length) { out.dvol = num(rows[rows.length - 1][4]);
      const first = num(rows[0][4]); if (first && out.dvol) out.dvolChange7d = ((out.dvol - first) / first) * 100; }
  }
  if (book.status === 'fulfilled') {
    const items = book.value.result || [];
    let callOi = 0, putOi = 0, callVol = 0, putVol = 0;
    const byExpiry = {};
    for (const it of items) {
      const m = /^([A-Z]+)-(\d+[A-Z]{3}\d+)-(\d+(?:\.\d+)?)-([CP])$/.exec(it.instrument_name || '');
      if (!m) continue;
      const oi = num(it.open_interest) || 0;
      if (m[4] === 'C') callOi += oi; else putOi += oi;
      callVol += m[4] === 'C' ? (num(it.volume) || 0) : 0;
      putVol += m[4] === 'P' ? (num(it.volume) || 0) : 0;
      (byExpiry[m[2]] ||= []).push({ strike: Number(m[3]), type: m[4], oi, iv: num(it.mark_iv) });
    }
    if (callOi > 0) out.putCallOi = putOi / callOi;
    if (callVol > 0) out.putCallVol = putVol / callVol;
    const ivAvg = (opts, type) => { const xs = opts.filter(o => o.type === type && o.iv && o.oi > 0); return xs.length ? xs.reduce((a,o)=>a+o.iv,0)/xs.length : null; };
    const allOpts = Object.values(byExpiry).flat();
    const putIv = ivAvg(allOpts,'P'), callIv = ivAvg(allOpts,'C');
    if (putIv != null && callIv != null) out.skew = putIv - callIv;
    const spot = num(items.find((it) => it.underlying_price)?.underlying_price);
    const expDate = (e) => { const m = /^(\d+)([A-Z]{3})(\d+)$/.exec(e); if (!m) return null;
      const mon = {JAN:0,FEB:1,MAR:2,APR:3,MAY:4,JUN:5,JUL:6,AUG:7,SEP:8,OCT:9,NOV:10,DEC:11}[m[2]];
      return Date.UTC(2000 + Number(m[3]), mon, Number(m[1]), 8); };
    const atmIv = (opts) => { if (!spot) return ivAvg(opts,'C') ?? ivAvg(opts,'P');
      const near = opts.filter((o) => o.iv && Math.abs(o.strike - spot) / spot <= 0.03);
      return near.length ? near.reduce((a,o)=>a+o.iv,0)/near.length : (ivAvg(opts,'C') ?? ivAvg(opts,'P')); };
    const expIv = Object.entries(byExpiry).map(([e,opts])=>({e, iv: atmIv(opts), oi: opts.reduce((a,o)=>a+o.oi,0),
      days: expDate(e) ? Math.max(0, Math.round((expDate(e) - Date.now()) / 864e5)) : null})).filter(x=>x.iv!=null && x.days!=null)
      .sort((a,b)=>a.days-b.days);
    if (expIv.length >= 2) out.ivTermSlope = expIv[expIv.length-1].iv - expIv[0].iv;
    const tenorPick=[]; for (const target of [8,22,71,180]) {
      const best=[...expIv].sort((a,b)=>Math.abs(a.days-target)-Math.abs(b.days-target))[0];
      if (best && !tenorPick.some((x)=>x.e===best.e)) tenorPick.push(best); }
    out.termStructure = tenorPick.sort((a,b)=>a.days-b.days)
      .map((x)=>({ expiry: x.e, days: x.days, iv: Math.round(x.iv*10)/10 }));
    if (spot) {
      const cand = Object.entries(byExpiry).map(([e,opts])=>({e,opts,days:expDate(e)?(expDate(e)-Date.now())/864e5:null}))
        .filter((x)=>x.days!=null&&x.days>=7).sort((a,b)=>Math.abs(a.days-21)-Math.abs(b.days-21))[0];
      if (cand) {
        const pickIv=(type,target)=>{const xs=cand.opts.filter(o=>o.type===type&&o.iv).sort((a,b)=>Math.abs(a.strike-target)-Math.abs(b.strike-target));return xs[0]?{iv:xs[0].iv,strike:xs[0].strike}:null;};
        const put=pickIv('P',spot*0.9),call=pickIv('C',spot*1.1);
        if (put&&call) out.skewDetail={ putIv:Math.round(put.iv*10)/10, callIv:Math.round(call.iv*10)/10,
          putStrike:put.strike, callStrike:call.strike, expiry:cand.e, days:Math.round(cand.days) };
      }
    }
    const expiries = Object.entries(byExpiry).sort((a, b) =>
      b[1].reduce((x, y) => x + y.oi, 0) - a[1].reduce((x, y) => x + y.oi, 0));
    if (expiries.length) {
      const [expiry, opts] = expiries[0];
      out.expiry = expiry; out.expiryDays = expDate(expiry) ? Math.max(0, Math.round((expDate(expiry)-Date.now())/864e5)) : null;
      const strikes = [...new Set(opts.map((o) => o.strike))];
      let best = null;
      for (const s of strikes) {
        let pain = 0;
        for (const o of opts) pain += o.oi * (o.type === 'C' ? Math.max(0, s - o.strike) : Math.max(0, o.strike - s));
        if (!best || pain < best.pain) best = { strike: s, pain };
      }
      out.maxPain = best?.strike ?? null;
      const wallOf = (type) => opts.filter(o=>o.type===type).sort((a,b)=>b.oi-a.oi)[0]?.strike ?? null;
      out.callWall = wallOf('C'); out.putWall = wallOf('P');
    }
  }
  return out;
}

const cache = new Map();

export async function getSignal(coinKey = 'BTC', force = false, weightFactors = null) {
  const coin = COINS[coinKey] ? coinKey : 'BTC';
  const c = COINS[coin];
  const cacheKey = coin + '|' + (weightFactors ? Object.entries(weightFactors).sort().map(([k, v]) => k + ':' + Number(v).toFixed(2)).join(',') : '');
  const hit = cache.get(cacheKey);
  if (!force && hit && Date.now() - hit.at < 15000) return hit.data;

  const B = 'https://data-api.binance.vision/api/v3';
  const jobs = {
    ticker: fetchJson(`${B}/ticker/24hr?symbol=${c.symbol}`),
    k1m: fetchJson(`${B}/klines?symbol=${c.symbol}&interval=1m&limit=240`),
    k15m: fetchJson(`${B}/klines?symbol=${c.symbol}&interval=15m&limit=200`),
    depth: fetchJson(`${B}/depth?symbol=${c.symbol}&limit=1000`),
    okxBook: fetchJson(`https://www.okx.com/api/v5/market/books?instId=${c.uly}&sz=400`),
    agg: fetchJson(`${B}/aggTrades?symbol=${c.symbol}&limit=500`),
    funding: fetchJson(`https://www.okx.com/api/v5/public/funding-rate?instId=${c.okx}`),
    oi: fetchJson(`https://www.okx.com/api/v5/public/open-interest?instId=${c.okx}`),
    longShort: fetchJson(`https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${c.ccy}&period=5m`),
    taker: fetchJson(`https://www.okx.com/api/v5/rubik/stat/taker-volume?ccy=${c.ccy}&instType=CONTRACTS&period=5m`),
    liq: fetchJson(`https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=${c.uly}&state=filled&limit=100`),
    cgGlobal: fetchJson('https://api.coingecko.com/api/v3/global'),
    cgPrice: fetchJson(`https://api.coingecko.com/api/v3/simple/price?ids=${c.cg}&vs_currencies=usd,idr&include_24hr_change=true`),
    fng: fetchJson('https://api.alternative.me/fng/?limit=8'),
    stable: fetchJson('https://stablecoins.llama.fi/stablecoins?includePrices=false', 10000),
    exchanges: exchangePrices(coin),
    macro: macro(),
    options: deribitOptions(c.deribit || 'BTC'),
    etf: etfFlows(),
    mempool: fetchJson('https://mempool.space/api/v1/fees/recommended'),
    hashrate: fetchJson('https://mempool.space/api/v1/mining/hashrate/1m'),
    mempoolBacklog: fetchJson('https://api.blockchair.com/bitcoin/stats', 10000),
    defiTvl: fetchJson('https://api.llama.fi/v2/historicalChainTvl', 12000),
    k1h: fetchJson(`${B}/klines?symbol=${c.symbol}&interval=1h&limit=200`),
    mark: fetchJson(`https://www.okx.com/api/v5/public/mark-price?instType=SWAP&instId=${c.okx}`),
    index: fetchJson(`https://www.okx.com/api/v5/market/index-tickers?instId=${c.uly}`),
    oiHist: fetchJson(`https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=${c.ccy}&period=1H`),
    fundingVenues: Promise.allSettled([
      ['Bitget', fetchJson(`https://api.bitget.com/api/v2/mix/market/current-fund-rate?symbol=${coin}USDT&productType=USDT-FUTURES`).then(d=>num(d.data?.[0]?.fundingRate))],
      ['Gate', fetchJson(`https://api.gateio.ws/api/v4/futures/usdt/contracts/${coin}_USDT`).then(d=>num(d.funding_rate_indicative))],
      ['MEXC', fetchJson(`https://contract.mexc.com/api/v1/contract/funding_rate/${coin}_USDT`).then(d=>num(d.data?.fundingRate))],
      ['HTX', fetchJson(`https://api.hbdm.com/linear-swap-api/v1/swap_funding_rate?contract_code=${coin}-USDT`).then(d=>num(d.data?.funding_rate))],
      ['KuCoin', fetchJson(`https://api-futures.kucoin.com/api/v1/funding-rate/${coin==='BTC'?'XBT':coin}USDTM/current`).then(d=>num(d.data?.value))],
    ].map(async ([name, pr]) => ({ name, rate: await pr }))),
    calendar: fetchJson('https://nfs.faireconomy.media/ff_calendar_thisweek.json', 20000),
    dex: fetchJson('https://api.llama.fi/overview/dexs?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true', 10000),
    lido: fetchJson('https://api.llama.fi/protocol/lido', 10000),
    gas: fetchJson('https://eth.blockscout.com/api/v2/stats', 9000),
    trending: fetchJson('https://api.coingecko.com/api/v3/search/trending', 9000),
    stableChains: fetchJson('https://stablecoins.llama.fi/stablecoinchains', 9000),
    news: fetchJson(`https://api.gdeltproject.org/api/v2/doc/doc?query=${coin==='BTC'?'bitcoin':coin==='ETH'?'ethereum':'solana'}&mode=tonechart&format=json&timespan=1d`, 12000),
    coinTickers: Promise.allSettled(['BTCUSDT','ETHUSDT','SOLUSDT'].map(sym=>fetchJson(`${B}/ticker/24hr?symbol=${sym}`))),
    mvrv: fetchJson(`https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=${c.cm || 'btc'}&metrics=CapMVRVCur&frequency=1d&page_size=32`),
    cmActivity: fetchJson(`https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=${c.cm || 'btc'}&metrics=AdrActCnt,TxCnt&frequency=1d&page_size=8`),
    difficulty: fetchJson('https://mempool.space/api/v1/difficulty-adjustment'),
    lightning: fetchJson('https://mempool.space/api/v1/lightning/statistics/latest'),
    wiki: (() => { const f=(d)=>d.toISOString().slice(0,10).replaceAll('-',''); const now=new Date();
      const art = coin==='BTC'?'Bitcoin':coin==='ETH'?'Ethereum':'Solana_(blockchain_platform)';
      return fetchJson(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/all-agents/${art}/daily/${f(new Date(now-17*864e5))}/${f(new Date(now-864e5))}`); })(),
    cgDeriv: fetchJson('https://api.coingecko.com/api/v3/derivatives', 10000),
    dydx: fetchJson(`https://indexer.dydx.trade/v4/perpetualMarkets?ticker=${coin}-USD`),
    relKlines: fetchJson(`${B}/klines?symbol=${coin==='BTC'?'ETH':coin}BTC&interval=15m&limit=100`),
    headlines: fetchJson(`https://api.gdeltproject.org/api/v2/doc/doc?query=${coin==='BTC'?'bitcoin':coin==='ETH'?'ethereum':'solana'}&mode=artlist&maxrecords=8&format=json&timespan=1d&sort=datedesc`, 12000),
    takerVenues: Promise.allSettled([
      ['HTX spot', fetchJson(`https://api.huobi.pro/market/history/trade?symbol=${coin.toLowerCase()}usdt&size=200`, 9000).then(d=>{
        let b=0,s2=0,n=0; for(const g of d.data||[]) for(const t of g.data||[]){const u=Number(t.price)*Number(t.amount); if(t.direction==='buy')b+=u; else s2+=u; n++;}
        return b+s2>0?{buy:b,sell:s2,count:n}:null;})],
      ['Kraken spot', fetchJson(`https://api.kraken.com/0/public/Trades?pair=${coin==='BTC'?'XBT':coin}USD`, 9000).then(d=>{
        const rows=Object.values(d.result||{}).find(Array.isArray)||[]; let b=0,s2=0;
        for(const t of rows.slice(-300)){const u=Number(t[0])*Number(t[1]); if(t[3]==='b')b+=u; else s2+=u;}
        return b+s2>0?{buy:b,sell:s2,count:Math.min(rows.length,300)}:null;})],
      ['Bitfinex spot', fetchJson(`https://api-pub.bitfinex.com/v2/trades/t${coin}USD/hist?limit=300`, 9000).then(d=>{
        let b=0,s2=0; for(const t of Array.isArray(d)?d:[]){const u=Math.abs(Number(t[2]))*Number(t[3]); if(Number(t[2])>0)b+=u; else s2+=u;}
        return b+s2>0?{buy:b,sell:s2,count:(d||[]).length}:null;})],
      ['Deribit perp', fetchJson(`https://www.deribit.com/api/v2/public/get_last_trades_by_instrument?instrument_name=${coin}-PERPETUAL&count=300`, 9000).then(d=>{
        let b=0,s2=0; const rows=d.result?.trades||[];
        for(const t of rows){const u=Number(t.amount)||0; if(t.direction==='buy')b+=u; else s2+=u;}
        return b+s2>0?{buy:b,sell:s2,count:rows.length}:null;})],
      ['Gate.io perp', fetchJson(`https://api.gateio.ws/api/v4/futures/usdt/trades?contract=${coin}_USDT&limit=300`, 9000).then(d=>{
        const mult=coin==='BTC'?0.0001:coin==='ETH'?0.01:1; let b=0,s2=0;
        for(const t of Array.isArray(d)?d:[]){const u=Math.abs(Number(t.size))*mult*Number(t.price); if(Number(t.size)>0)b+=u; else s2+=u;}
        return b+s2>0?{buy:b,sell:s2,count:(d||[]).length}:null;})],
    ].map(async ([name, pr]) => ({ name, ...(await pr) }))),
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
  let bookImb = null, spreadPct = null, bidWall = null, askWall = null, bidWalls = [], askWalls = [], bidUsd1 = null, askUsd1 = null;
  let nearBid = null, nearAsk = null, nearImb = null, depthBid1 = null, depthAsk1 = null, slip = null, spreadBps = null;
  const okxBk = v.okxBook?.data?.[0];
  const venueBooks = [
    ...(v.depth?.bids?.length ? [{ venue: 'Binance', bids: v.depth.bids, asks: v.depth.asks }] : []),
    ...(okxBk?.bids?.length ? [{ venue: 'OKX', bids: okxBk.bids, asks: okxBk.asks }] : []),
  ];
  if (venueBooks.length && price) {
    const sumNear = (side, band) => venueBooks.reduce((a, vb) => a + (vb[side] || [])
      .filter(([p]) => Math.abs(Number(p) - price) / price <= band)
      .reduce((x, [p, q]) => x + Number(p) * Number(q), 0), 0);
    const bNear = sumNear('bids', 0.01), aNear = sumNear('asks', 0.01);
    if (bNear + aNear > 0) bookImb = (bNear - aNear) / (bNear + aNear);
    nearBid = sumNear('bids', 0.005); nearAsk = sumNear('asks', 0.005);
    if (nearBid + nearAsk > 0) nearImb = (nearBid - nearAsk) / (nearBid + nearAsk);
    depthBid1 = bNear; depthAsk1 = aNear; bidUsd1 = bNear; askUsd1 = aNear;
    spreadBps = {};
    for (const vb of venueBooks) {
      const bb = Number(vb.bids[0]?.[0]), ba = Number(vb.asks[0]?.[0]);
      if (bb && ba) spreadBps[vb.venue] = ((ba - bb) / price) * 10000;
    }
    spreadPct = spreadBps.Binance != null ? spreadBps.Binance / 100 : (Object.values(spreadBps)[0] ?? null) / 100;
    const walls = (side) => venueBooks.flatMap((vb) => (vb[side] || [])
      .map(([p, q]) => ({ price: Number(p), usd: Number(p) * Number(q), venue: vb.venue })))
      .filter((w) => Math.abs(w.price - price) / price <= 0.01)
      .sort((a, b) => b.usd - a.usd);
    bidWalls = walls('bids').slice(0, 4); askWalls = walls('asks').slice(0, 4);
    bidWall = bidWalls[0]; askWall = askWalls[0];
    const walk = (side, targetUsd) => {
      const rows = venueBooks.flatMap((vb) => (vb[side] || []).map(([p, q]) => [Number(p), Number(q)]))
        .sort((a, b) => side === 'asks' ? a[0] - b[0] : b[0] - a[0]);
      let filled = 0, cost = 0;
      for (const [p, q] of rows) {
        const avail = p * q, take = Math.min(avail, targetUsd - filled);
        if (take <= 0) break;
        filled += take; cost += take / p * p; // USD spent
        if (filled >= targetUsd) break;
      }
      if (filled < targetUsd * 0.99) return null;
      // vwap via coin amount
      let coinAmt = 0; filled = 0;
      for (const [p, q] of rows) { const avail = p * q, take = Math.min(avail, targetUsd - filled);
        if (take <= 0) break; coinAmt += take / p; filled += take; if (filled >= targetUsd) break; }
      const vwap = coinAmt > 0 ? targetUsd / coinAmt : null;
      return vwap ? Math.abs((vwap - price) / price) * 100 : null;
    };
    slip = { buy100k: walk('asks', 100000), sell100k: walk('bids', 100000),
      buy1m: walk('asks', 1000000), sell1m: walk('bids', 1000000) };
  }
  let whale = null;
  if (Array.isArray(v.agg) && v.agg.length) {
    const all = v.agg.map((t) => ({ price: Number(t.p), usd: Number(t.p) * Number(t.q), sell: t.m, at: Number(t.T) || null }));
    const big = all.filter((t) => t.usd >= (coin === 'BTC' ? 50000 : coin === 'ETH' ? 25000 : 10000)).sort((a, b) => b.usd - a.usd);
    whale = { count: big.length, buyUsd: big.filter((t) => !t.sell).reduce((a, t) => a + t.usd, 0),
      sellUsd: big.filter((t) => t.sell).reduce((a, t) => a + t.usd, 0), largest: big[0] || null,
      trades: big.slice(0, 12),
      recentBig: [...all].filter((t) => t.usd >= 10000).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 6),
      aggBuyUsd: all.filter((t) => !t.sell).reduce((a, t) => a + t.usd, 0),
      aggSellUsd: all.filter((t) => t.sell).reduce((a, t) => a + t.usd, 0),
      aggCount: all.length,
      windowMins: all.length && all[0].at && all[all.length - 1].at ? Math.max(0.1, (all[all.length - 1].at - all[0].at) / 60000) : null };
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
    const ctVal = coin === 'BTC' ? 0.01 : coin === 'ETH' ? 0.1 : 1;
    for (const d of det) {
      const usd = (num(d.sz) || 0) * ctVal * (num(d.bkPx) || 0);
      if (d.posSide === 'long') longUsd += usd; else shortUsd += usd;
      if (!largest || usd > largest.usd) largest = { usd, side: d.posSide, price: num(d.bkPx) };
    }
    const levels = det.map((d) => ({ price: num(d.bkPx), usd: (num(d.sz) || 0) * ctVal * (num(d.bkPx) || 0), side: d.posSide, at: num(d.ts) }))
      .filter((x) => x.price && x.usd > 0).sort((a, b) => b.usd - a.usd).slice(0, 40);
    const times = det.map((d) => num(d.ts)).filter(Boolean);
    liq = { count: det.length, longUsd, shortUsd, largest, levels,
      windowMins: times.length ? Math.max(1, Math.round((Math.max(...times) - Math.min(...times)) / 60000)) : null };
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
  const mvrvRows = (v.mvrv?.data || []).filter((r) => num(r.CapMVRVCur) != null);
  const mvrv = mvrvRows.length ? num(mvrvRows[mvrvRows.length - 1].CapMVRVCur) : null;
  const mvrvDate = mvrvRows.length ? String(mvrvRows[mvrvRows.length - 1].time || '').slice(0, 10) : null;
  const mvrv30 = mvrvRows.length >= 20 ? num(mvrvRows[Math.max(0, mvrvRows.length - 31)].CapMVRVCur) : null;
  const mvrvChange30d = mvrv && mvrv30 ? ((mvrv - mvrv30) / mvrv30) * 100 : null;
  const fees = v.mempool ? { fastest: v.mempool.fastestFee, halfHour: v.mempool.halfHourFee, hour: v.mempool.hourFee } : null;
  const hashEH = v.hashrate?.currentHashrate ? v.hashrate.currentHashrate / 1e18 : null;
  const hashHist = v.hashrate?.hashrates || [];
  const hashChange30d = hashEH && hashHist.length > 5 && num(hashHist[0]?.avgHashrate)
    ? ((hashEH - hashHist[0].avgHashrate / 1e18) / (hashHist[0].avgHashrate / 1e18)) * 100 : null;
  const bc = v.mempoolBacklog?.data;
  const mempoolBacklog = bc ? { count: num(bc.mempool_transactions), vsize: num(bc.mempool_size),
    totalFeeUsd: num(bc.mempool_total_fee_usd), tps: num(bc.mempool_tps),
    suggestedFee: num(bc.suggested_transaction_fee_per_byte_sat) } : null;
  const opt = v.options;
  const etf = v.etf;
  const mac = v.macro || {};

  const proxy = coin === 'BTC' ? '' : ' (proksi BTC)';
  const k1h = Array.isArray(v.k1h) ? v.k1h : [];
  const closes1h = k1h.map(k=>Number(k[4]));
  const ema20h = ema(closes1h,20), ema50h = ema(closes1h,50), rsi1h = rsi(closes1h);
  const macdHist = (()=>{ if(closes15.length<35) return null; const e12=ema(closes15,12),e26=ema(closes15,26); return e12&&e26&&price?(e12-e26)/price*100:null; })();
  const boll = (()=>{ if(closes15.length<20||!price) return null; const seg=closes15.slice(-20); const m=seg.reduce((a,b)=>a+b,0)/20; const sd=Math.sqrt(seg.reduce((a,b)=>a+(b-m)**2,0)/20); return sd>0?(price-(m-2*sd))/(4*sd):null; })();
  const vwapDev = (()=>{ if(k1.length<60||!price) return null; let pv=0,vol=0; for(const k of k1.slice(-240)){const tp=(Number(k[2])+Number(k[3])+Number(k[4]))/3; pv+=tp*Number(k[5]); vol+=Number(k[5]);} return vol>0?((price-pv/vol)/(pv/vol))*100:null; })();
  let cvd4hBuy=null; if(k1.length>=240){const seg=k1.slice(-240);const tot=seg.reduce((a,k)=>a+Number(k[5]),0);const buy=seg.reduce((a,k)=>a+Number(k[9]),0); if(tot>0)cvd4hBuy=buy/tot;}
  const aggBuy = Array.isArray(v.agg)&&v.agg.length ? (()=>{let b=0,s2=0;for(const t of v.agg){const usd=Number(t.p)*Number(t.q); if(t.m)s2+=usd;else b+=usd;} return b+s2>0?b/(b+s2):null;})() : null;
  const exRows = v.exchanges?.rows||[]; const exPrice=(n)=>exRows.find(r=>r.name===n)?.price??null;
  const medianEx = v.exchanges?.median??null;
  const coinbasePrem = exPrice('Coinbase')&&medianEx?((exPrice('Coinbase')-medianEx)/medianEx)*100:null;
  const fundingVenueRows = Array.isArray(v.fundingVenues)?v.fundingVenues.filter(r=>r.status==='fulfilled'&&r.value?.rate!=null).map(r=>r.value):[];
  const fundVenues = fundingVenueRows.map(r=>r.rate);
  const fundingMedian = fundVenues.length?[...fundVenues].sort((a,b)=>a-b)[Math.floor(fundVenues.length/2)]:null;
  const oiChange = (()=>{const rows=v.oiHist?.data; if(!rows||rows.length<25)return null; const now=num(rows[0][1]),prev=num(rows[24][1]); return now&&prev?((now-prev)/prev)*100:null;})();
  const basisPerp = (()=>{const mark=num(v.mark?.data?.[0]?.markPx),idx=num(v.index?.data?.[0]?.idxPx); return mark&&idx?((mark-idx)/idx)*100:null;})();
  const magnet = (liq&&price&&oiUsd&&lsRatio)?(()=>{const longShare=lsRatio/(1+lsRatio);const up=price*1.035,down=price*0.965;return{up,down,upUsd:oiUsd*(1-longShare)*0.18,downUsd:oiUsd*longShare*0.18};})():null;
  const corr=(a,b)=>{if(!a||!b)return null;const n=Math.min(a.length,b.length,30);if(n<10)return null;const ra=[],rb=[];for(let i=a.length-n+1;i<a.length;i++){ra.push(a[i]/a[i-1]-1);}for(let i=b.length-n+1;i<b.length;i++){rb.push(b[i]/b[i-1]-1);}const ma=ra.reduce((x,y)=>x+y,0)/ra.length,mb=rb.reduce((x,y)=>x+y,0)/rb.length;let num2=0,da=0,db=0;for(let i=0;i<ra.length;i++){num2+=(ra[i]-ma)*(rb[i]-mb);da+=(ra[i]-ma)**2;db+=(rb[i]-mb)**2;}return da&&db?num2/Math.sqrt(da*db):null;};
  const corrNasdaq = corr(mac.BTCdaily?.closes, mac.Nasdaq?.closes);
  const corrGold = corr(mac.BTCdaily?.closes, mac.Emas?.closes);
  const cmeBasis = mac.CME&&price?((mac.CME.value-price)/price)*100:null;
  const liquidity = (spreadPct!=null&&bookImb!=null)?{spreadPct,score:clamp(60-spreadPct*4000)}:null;
  const nupl = mvrv?1-1/mvrv:null;
  const dexChange = num(v.dex?.change_1d);
  const dexDetail = v.dex ? { total24h: num(v.dex.total24h), change1d: dexChange,
    change7d: num(v.dex.change_7d), total7d: num(v.dex.total7d) } : null;
  const gasGwei = num(v.gas?.gas_prices?.average) ?? num(v.gas?.gas_prices?.fast);
  const gasDetail = v.gas ? { slow: num(v.gas.gas_prices?.slow), average: num(v.gas.gas_prices?.average),
    fast: num(v.gas.gas_prices?.fast), utilization: num(v.gas.network_utilization_percentage),
    blockTime: num(v.gas.average_block_time) } : null;
  const lidoTvl = (()=>{const t=v.lido?.currentChainTvls?.Ethereum; return num(t);})();
  const lidoDetail = (()=>{ const hist=v.lido?.chainTvls?.Ethereum?.tvl||v.lido?.tvl||[];
    const val=(r)=>num(r.totalLiquidityUSD ?? r.tvl);
    const now=lidoTvl ?? (hist.length?val(hist[hist.length-1]):null);
    const ago=(d)=>hist.length>d?val(hist[hist.length-1-d]):null;
    const ch=(d)=>{const p=ago(d);return now&&p?((now-p)/p)*100:null;};
    return now?{ tvl:now, change7d:ch(7), change30d:ch(30) }:null; })();
  const trendRank = (()=>{const coins=v.trending?.coins||[];const i=coins.findIndex(x=>x.item?.symbol?.toUpperCase()===coin);return i>=0?i+1:null;})();
  const trendingList = (v.trending?.coins||[]).slice(0,8).map((x)=>x.item?.symbol?.toUpperCase()).filter(Boolean);
  const defiTvlDetail = (()=>{ const rows=Array.isArray(v.defiTvl)?v.defiTvl:[];
    if(rows.length<31) return null; const now=num(rows[rows.length-1].tvl);
    const ch=(d)=>{const p=num(rows[rows.length-1-d]?.tvl);return now&&p?((now-p)/p)*100:null;};
    return now?{ tvl:now, change7d:ch(7), change30d:ch(30) }:null; })();
  const stableDominance = stableTotal && totalMcap ? (stableTotal/totalMcap)*100 : null;
  const yieldCurve = mac.Yield10Y && mac.Yield3M ? (mac.Yield10Y.value - mac.Yield3M.value) * 100 : null;
  const cmeDetail = (()=>{ if(!mac.CME||!price) return null;
    const now=new Date(); const lastFriday=(y,m)=>{const d=new Date(Date.UTC(y,m+1,0));while(d.getUTCDay()!==5)d.setUTCDate(d.getUTCDate()-1);return d;};
    let exp=lastFriday(now.getUTCFullYear(),now.getUTCMonth());
    if(exp.getTime()<=now.getTime()) exp=lastFriday(now.getUTCFullYear(),now.getUTCMonth()+1);
    const days=Math.max(1,Math.round((exp-now)/864e5));
    const basis=((mac.CME.value-price)/price)*100;
    const mon=['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'][exp.getUTCMonth()];
    return { futures:mac.CME.value, spot:price, basis, basisAnn:basis*365/days, days,
      expiryLabel:mon+'-'+exp.getUTCFullYear() }; })();
  const calGate = (()=>{if(!Array.isArray(v.calendar))return null;const now=Date.now();const highs=v.calendar.filter(e=>e.country==='USD'&&e.impact==='High').map(e=>({...e,at:new Date(e.date).getTime()})).filter(e=>e.at>now-3600e3).sort((a,b)=>a.at-b.at);const next=highs[0];return next?{title:next.title,hours:(next.at-now)/3600e3}: {title:null,hours:null};})();
  const calendarEvents = Array.isArray(v.calendar) ? v.calendar
    .filter((e) => e.country === 'USD' && (e.impact === 'High' || e.impact === 'Medium'))
    .map((e) => ({ title: e.title, impact: e.impact, at: new Date(e.date).getTime(), forecast: e.forecast || null, previous: e.previous || null }))
    .filter((e) => e.at > Date.now() - 3600e3).sort((a, b) => a.at - b.at).slice(0, 5) : null;
  const takerRows = [
    ...(whale ? [{ name: 'Binance spot', buy: whale.aggBuyUsd, sell: whale.aggSellUsd, count: whale.aggCount }] : []),
    ...(Array.isArray(v.takerVenues) ? v.takerVenues.filter((r) => r.status === 'fulfilled' && r.value?.buy != null).map((r) => r.value) : []),
  ];
  const newsTone = (()=>{const rows=v.news?.tonechart||v.news?.data; if(!Array.isArray(rows)||!rows.length)return null; const tones=rows.map(r=>num(r.tone??r[1])).filter(x=>x!=null); return tones.length?tones.reduce((a,b)=>a+b,0)/tones.length:null;})();
  const stableTop = (()=>{ const agg={};
    for (const a of v.stable?.peggedAssets||[]) for (const [chain,cc] of Object.entries(a.chainCirculating||{})) {
      const cur=num(cc.current?.peggedUSD)||0, prev=num(cc.circulatingPrevWeek?.peggedUSD)||0;
      (agg[chain] ||= {name:chain,usd:0,prev:0}); agg[chain].usd+=cur; agg[chain].prev+=prev; }
    const rows=Object.values(agg).filter(x=>x.usd>0).sort((a,b)=>b.usd-a.usd).slice(0,6)
      .map(x=>({name:x.name,usd:x.usd,change7d:x.prev>0?((x.usd-x.prev)/x.prev)*100:null}));
    if (rows.length) return rows;
    return Array.isArray(v.stableChains)?[...v.stableChains].sort((a,b)=>(b.totalCirculatingUSD?.peggedUSD||0)-(a.totalCirculatingUSD?.peggedUSD||0)).slice(0,6).map(x=>({name:x.name,usd:num(x.totalCirculatingUSD?.peggedUSD),change7d:null})):null; })();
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
  add('whale', 'Whale trade besar', whale && whale.buyUsd + whale.sellUsd > 0 ? clamp(((whale.buyUsd - whale.sellUsd) / (whale.buyUsd + whale.sellUsd)) * 120) : null, 2,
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

  add('mom1m','Momentum 1 menit',pctScore(mom(1),0.18),2,mom(1)!=null?mom(1).toFixed(3)+'%':null,'short');
  add('ema1h','Tren EMA 20/50 (1j)',ema20h&&ema50h&&price?clamp(((price/ema50h-1)*100)/2.5*60+(ema20h>ema50h?25:-25)):null,2,ema20h&&ema50h?`EMA20 ${ema20h.toFixed(0)} vs EMA50 ${ema50h.toFixed(0)}`:null,'mid');
  add('rsi1h','RSI 14 (1j)',rsi1h!=null?clamp((rsi1h-50)*2.2):null,1,rsi1h!=null?rsi1h.toFixed(1):null,'mid');
  add('macd','MACD histogram (15m)',macdHist!=null?clamp(macdHist*220):null,2,macdHist!=null?macdHist.toFixed(3)+'%':null,'mid');
  add('bollinger','Bollinger %B (15m)',boll!=null?clamp((boll-0.5)*160):null,1,boll!=null?boll.toFixed(2):null,'mid');
  add('vwap','Deviasi VWAP 4 jam',pctScore(vwapDev,1.2),2,vwapDev!=null?vwapDev.toFixed(2)+'%':null,'mid');
  add('sr','Support / Resistance dekat',(()=>{if(k15.length<50||!price)return null;const lows=k15.slice(-96).map(k=>Number(k[3])).filter(x=>x<price).sort((a,b)=>b-a);const highs=k15.slice(-96).map(k=>Number(k[2])).filter(x=>x>price).sort((a,b)=>a-b);if(!lows[0]||!highs[0])return null;const pos=(price-lows[0])/(highs[0]-lows[0]);return clamp((0.5-pos)*130);})(),1,(()=>{if(k15.length<50||!price)return null;const lows=k15.slice(-96).map(k=>Number(k[3])).filter(x=>x<price).sort((a,b)=>b-a);const highs=k15.slice(-96).map(k=>Number(k[2])).filter(x=>x>price).sort((a,b)=>a-b);return lows[0]&&highs[0]?fmtUsd(lows[0])+' / '+fmtUsd(highs[0]):null;})(),'mid');
  add('tradeflow','Arus trade agresif (aggTrades)',aggBuy!=null?clamp((aggBuy-0.5)*360):null,2,aggBuy!=null?(aggBuy*100).toFixed(1)+'% buy':null,'short');
  add('coinbaseprem','Premium Coinbase',pctScore(coinbasePrem,0.25),2,coinbasePrem!=null?coinbasePrem.toFixed(3)+'%':null,'short');
  add('fundingmedian','Funding median antar-exchange',fundingMedian!=null?clamp(-fundingMedian*100*4000):null,2,fundingMedian!=null?(fundingMedian*100).toFixed(4)+'%/8j · '+fundVenues.length+' venue':null,'mid');
  add('oichange','Open interest 24j (OKX)',oiChange!=null&&mom(60)!=null?clamp(Math.sign(mom(60))*Math.min(80,Math.abs(oiChange)*14)):null,1,oiChange!=null?oiChange.toFixed(2)+'%':null,'mid');
  add('takermedian','Taker buy/sell median venue',(takerBuy!=null&&okxTaker!=null)?clamp((((takerBuy+okxTaker)/2)-0.5)*380):null,2,(takerBuy!=null&&okxTaker!=null)?(((takerBuy+okxTaker)/2)*100).toFixed(1)+'% buy':null,'short');
  add('cvd4h','CVD taker buy 4 jam',cvd4hBuy!=null?clamp((cvd4hBuy-0.5)*380):null,2,cvd4hBuy!=null?(cvd4hBuy*100).toFixed(1)+'% buy':null,'mid');
  add('cvddiv','Divergensi CVD vs harga',(cvd4hBuy!=null&&mom(239)!=null)?clamp(((cvd4hBuy-0.5)*300)-pctScore(mom(239),2.5)*0.4):null,1,(cvd4hBuy!=null&&mom(239)!=null)?'CVD '+(cvd4hBuy*100).toFixed(0)+'% vs harga '+mom(239).toFixed(2)+'%':null,'mid');
  add('basis','Basis perpetual vs index',pctScore(basisPerp,0.3),2,basisPerp!=null?basisPerp.toFixed(3)+'%':null,'short');
  add('magnet','Magnet likuidasi (estimasi model)',magnet?clamp(((magnet.upUsd-magnet.downUsd)/(magnet.upUsd+magnet.downUsd))*110):null,1,magnet?'atas '+fmtUsd(magnet.up)+' / bawah '+fmtUsd(magnet.down):null,'mid');
  add('putcallvol','Put/Call volume Deribit'+proxy,opt?.putCallVol!=null?clamp((0.8-opt.putCallVol)*110):null,1,opt?.putCallVol!=null?opt.putCallVol.toFixed(2):null,'mid');
  add('skew','Skew opsi Deribit'+proxy,opt?.skew!=null?clamp(-opt.skew*7):null,1,opt?.skew!=null?opt.skew.toFixed(1)+' poin':null,'mid');
  add('ivterm','Term structure IV Deribit'+proxy,opt?.ivTermSlope!=null?clamp(-opt.ivTermSlope*6):null,1,opt?.ivTermSlope!=null?opt.ivTermSlope.toFixed(1)+' poin':null,'long');
  add('yield','Yield 10 tahun AS 5 hari',mac.Yield10Y?pctScore(-mac.Yield10Y.change5dPct,4):null,1,mac.Yield10Y?mac.Yield10Y.value.toFixed(2)+'%':null,'long');
  add('gold','Emas 5 hari + korelasi',mac.Emas?pctScore(mac.Emas.change5dPct*(corrGold??0.2)*3,3):null,1,mac.Emas?mac.Emas.change5dPct.toFixed(2)+'% · kor '+(corrGold==null?'—':corrGold.toFixed(2)):null,'long');
  add('corrnasdaq','Korelasi Nasdaq 30 hari',corrNasdaq!=null&&mac.Nasdaq?pctScore(mac.Nasdaq.change5dPct*corrNasdaq,2.5):null,1,corrNasdaq!=null?corrNasdaq.toFixed(2):null,'long');
  add('cme','Basis futures CME'+proxy,pctScore(cmeBasis,1.2),1,cmeBasis!=null?cmeBasis.toFixed(2)+'%':null,'long');
  add('hashrate','Hashrate BTC'+proxy,hashEH!=null?clamp((hashEH-800)/6):null,1,hashEH!=null?hashEH.toFixed(0)+' EH/s':null,'long');
  add('mempool','Fee mempool BTC'+proxy,fees?.fastest!=null?clamp((fees.fastest-8)*4):null,1,fees?.fastest!=null?fees.fastest+' sat/vB':null,'mid');
  add('liquidity','Risiko likuiditas (spread/kedalaman)',liquidity?clamp(liquidity.score-40):null,1,liquidity?'spread '+liquidity.spreadPct.toFixed(4)+'%':null,'short');
  add('nupl','NUPL'+proxy,nupl!=null?clamp((0.35-nupl)*130):null,1,nupl!=null?nupl.toFixed(2):null,'long');
  add('dex','Volume DEX 24j (DefiLlama)',pctScore(dexChange,18),1,dexChange!=null?dexChange.toFixed(1)+'%':null,'long');
  add('calendar','Kalender event makro (gerbang risiko)',calGate?(calGate.hours!=null&&calGate.hours<6?-35:0):null,1,calGate?(calGate.title?calGate.title+' · '+Math.max(0,calGate.hours).toFixed(1)+' jam lagi':'tidak ada event USD berdampak tinggi terdekat'):null,'long');

  const anomalyActive = (() => { const m5 = mom(5); return !!(m5 != null && Math.abs(m5) > 0.8 && (volRatio == null || volRatio < 0.8)); })();
  // ---- sumber & indikator tambahan (kalibrasi + pro Web3) ----
  const fngHist = (v.fng?.data || []).map((x) => num(x.value)).filter((x) => x != null);
  const fngTrend = fngHist.length >= 8 ? fngHist[0] - fngHist[7] : null;
  const cmRows = v.cmActivity?.data || [];
  const cmTrend = (field) => {
    const xs = cmRows.map((r) => num(r[field])).filter((x) => x != null);
    if (xs.length < 4) return null;
    const recent = xs.slice(-3).reduce((a, b) => a + b, 0) / 3;
    const prior = xs.slice(0, -3).reduce((a, b) => a + b, 0) / (xs.length - 3);
    return prior > 0 ? ((recent - prior) / prior) * 100 : null;
  };
  const adrTrend = cmTrend('AdrActCnt'), txTrend = cmTrend('TxCnt');
  const diffAdj = num(v.difficulty?.difficultyChange);
  const lnCapBtc = v.lightning?.latest?.total_capacity ? v.lightning.latest.total_capacity / 1e8 : null;
  const wikiViews = (v.wiki?.items || []).map((x) => num(x.views)).filter((x) => x != null);
  const wikiTrend = wikiViews.length >= 8
    ? ((wikiViews.slice(-3).reduce((a, b) => a + b, 0) / 3) /
       (wikiViews.slice(0, -3).reduce((a, b) => a + b, 0) / (wikiViews.length - 3)) - 1) * 100 : null;
  const derivRows = Array.isArray(v.cgDeriv)
    ? v.cgDeriv.filter((d) => d.coin_id === c.cg && d.contract_type === 'perpetual' && num(d.funding_rate) != null) : [];
  const derivFunding = derivRows.length
    ? [...derivRows].map((d) => num(d.funding_rate) / 100).sort((a, b) => a - b)[Math.floor(derivRows.length / 2)] : null;
  const derivOi = derivRows.reduce((a, d) => a + (num(d.open_interest) || 0), 0) || null;
  const derivTop = [...derivRows].sort((a, b) => (num(b.open_interest) || 0) - (num(a.open_interest) || 0))
    .slice(0, 6).map((d) => ({ market: d.market, funding: num(d.funding_rate), oi: num(d.open_interest), basis: num(d.basis) }));
  const dydxM = v.dydx?.markets?.[`${coin}-USD`] || null;
  const dydxFunding = num(dydxM?.nextFundingRate);
  const dydxOi = num(dydxM?.openInterest);
  const relCloses = Array.isArray(v.relKlines) ? v.relKlines.map((k) => Number(k[4])) : [];
  const relMomRaw = relCloses.length > 16
    ? ((relCloses[relCloses.length - 1] - relCloses[relCloses.length - 17]) / relCloses[relCloses.length - 17]) * 100 : null;
  const relMom = relMomRaw == null ? null : coin === 'BTC' ? -relMomRaw : relMomRaw;
  const adxVal = (() => {
    if (k15.length < 40) return null;
    let tr = 0, pdm = 0, mdm = 0;
    for (let i = k15.length - 14; i < k15.length; i++) {
      const h = Number(k15[i][2]), l = Number(k15[i][3]), ph = Number(k15[i - 1][2]), pl = Number(k15[i - 1][3]), pc = Number(k15[i - 1][4]);
      tr += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      const up = h - ph, dn = pl - l;
      pdm += up > dn && up > 0 ? up : 0; mdm += dn > up && dn > 0 ? dn : 0;
    }
    if (!tr) return null;
    const pdi = pdm / tr * 100, mdi = mdm / tr * 100;
    return (pdi + mdi) > 0 ? { adx: Math.abs(pdi - mdi) / (pdi + mdi) * 100, dir: pdi >= mdi ? 1 : -1 } : null;
  })();
  const stochRsi = (() => {
    if (closes15.length < 40) return null;
    const rsis = [];
    for (let end = closes15.length - 14; end <= closes15.length; end++) rsis.push(rsi(closes15.slice(0, end)));
    const xs = rsis.filter((x) => x != null);
    if (xs.length < 5) return null;
    const lo = Math.min(...xs), hi = Math.max(...xs);
    return hi > lo ? (xs[xs.length - 1] - lo) / (hi - lo) * 100 : 50;
  })();
  const obvTrend = (() => {
    if (k15.length < 40) return null;
    let obv = 0; const series = [];
    for (let i = 1; i < k15.length; i++) {
      obv += Math.sign(Number(k15[i][4]) - Number(k15[i - 1][4])) * Number(k15[i][5]);
      series.push(obv);
    }
    const recent = series.slice(-12).reduce((a, b) => a + b, 0) / 12;
    const prior = series.slice(-36, -12).reduce((a, b) => a + b, 0) / 24;
    const scale = k15.slice(-36).reduce((a, k) => a + Number(k[5]), 0);
    return scale > 0 ? ((recent - prior) / scale) * 100 : null;
  })();
  const donchian = (() => {
    if (k15.length < 96 || !price) return null;
    const seg = k15.slice(-96);
    const hi = Math.max(...seg.map((k) => Number(k[2]))), lo = Math.min(...seg.map((k) => Number(k[3])));
    return hi > lo ? (price - lo) / (hi - lo) : null;
  })();
  const structure = (() => {
    if (k1h.length < 30) return null;
    const seg = k1h.slice(-30);
    const half = Math.floor(seg.length / 2);
    const hi = (rows) => Math.max(...rows.map((k) => Number(k[2])));
    const lo = (rows) => Math.min(...rows.map((k) => Number(k[3])));
    const hh = hi(seg.slice(half)) > hi(seg.slice(0, half)) ? 1 : -1;
    const hl = lo(seg.slice(half)) > lo(seg.slice(0, half)) ? 1 : -1;
    return (hh + hl) * 35;
  })();
  const realizedVol = (() => {
    if (closes1.length < 61) return null;
    const rets = [];
    for (let i = closes1.length - 60; i < closes1.length; i++) rets.push(Math.log(closes1[i] / closes1[i - 1]));
    const m = rets.reduce((a, b) => a + b, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / rets.length);
    return sd * Math.sqrt(60 * 24 * 365) * 100;
  })();
  const ivRv = opt?.dvol != null && realizedVol != null ? opt.dvol - realizedVol : null;
  const pivotDist = (() => {
    if (k15.length < 96 || !price) return null;
    const seg = k15.slice(-96);
    const hi = Math.max(...seg.map((k) => Number(k[2]))), lo = Math.min(...seg.map((k) => Number(k[3])));
    const pivot = (hi + lo + price) / 3;
    return ((price - pivot) / price) * 100;
  })();
  const headlines = (v.headlines?.articles || []).slice(0, 8)
    .map((a) => ({ title: a.title, url: a.url, domain: a.domain, seen: a.seendate }))
    .filter((a) => a.title && a.url);

  add('fngtrend', 'Tren Fear & Greed 7 hari', fngTrend != null ? clamp(-fngTrend * 2.4) : null, 1,
    fngTrend != null ? (fngTrend >= 0 ? '+' : '') + fngTrend + ' poin' : null, 'long');
  add('adract', 'Alamat aktif on-chain (CoinMetrics)' + proxy, pctScore(adrTrend, 12), 1,
    adrTrend != null ? sgnPct(adrTrend) + ' vs pekan lalu' : null, 'long');
  add('txcnt', 'Jumlah transaksi on-chain' + proxy, pctScore(txTrend, 15), 1,
    txTrend != null ? sgnPct(txTrend) + ' vs pekan lalu' : null, 'long');
  add('difficulty', 'Penyesuaian difficulty BTC' + proxy, diffAdj != null ? clamp(diffAdj * 9) : null, 1,
    diffAdj != null ? sgnPct(diffAdj) + ' estimasi retarget' : null, 'long');
  add('wiki', 'Perhatian publik (Wikipedia)', pctScore(wikiTrend, 60), 1,
    wikiTrend != null ? sgnPct(wikiTrend) + ' pageviews' : null, 'long');
  add('derivfunding', 'Funding derivatif median (CoinGecko)', derivFunding != null ? clamp(-derivFunding * 100 * 4000) : null, 2,
    derivFunding != null ? (derivFunding * 100).toFixed(4) + '% · ' + derivRows.length + ' pasar' : null, 'mid');
  add('dydxfunding', 'Funding dYdX', dydxFunding != null ? clamp(-dydxFunding * 100 * 12000) : null, 1,
    dydxFunding != null ? (dydxFunding * 100).toFixed(4) + '%/jam' : null, 'mid');
  add('relstrength', coin === 'BTC' ? 'Kekuatan relatif BTC vs ETH 4 jam' : `Kekuatan relatif ${coin}/BTC 4 jam`,
    pctScore(relMom, 2.5), 1,
    relMom != null ? sgnPct(relMom) + ' 4 jam' : null, 'mid');
  add('adx', 'Kekuatan tren ADX (15m)', adxVal ? clamp(adxVal.dir * Math.min(90, adxVal.adx * 1.8)) : null, 2,
    adxVal ? 'ADX ' + adxVal.adx.toFixed(0) + (adxVal.dir > 0 ? ' · DI+ dominan' : ' · DI− dominan') : null, 'mid');
  add('stochrsi', 'Stochastic RSI (15m)', stochRsi != null ? clamp((stochRsi - 50) * 1.7) : null, 1,
    stochRsi != null ? stochRsi.toFixed(0) : null, 'mid');
  add('obv', 'Tren OBV volume (15m)', pctScore(obvTrend, 6), 2,
    obvTrend != null ? sgnPct(obvTrend) : null, 'mid');
  add('donchian', 'Posisi Donchian 24 jam', donchian != null ? clamp((donchian - 0.5) * 150) : null, 1,
    donchian != null ? Math.round(donchian * 100) + '% dari rentang' : null, 'mid');
  add('structure', 'Struktur HH/HL (1j)', structure, 2,
    structure != null ? (structure > 0 ? 'higher high + higher low' : structure < 0 ? 'lower high + lower low' : 'campuran') : null, 'mid');
  add('ivrv', 'IV − realized vol Deribit' + proxy, ivRv != null ? clamp(-ivRv * 2.2) : null, 1,
    ivRv != null ? sgnPct(ivRv, 1) + ' poin' : null, 'mid');
  add('pivot', 'Jarak dari pivot 24 jam', pctScore(pivotDist, 2.5), 1,
    pivotDist != null ? sgnPct(pivotDist) : null, 'mid');
  add('spx', 'S&P 500 5 hari', mac.SPX ? pctScore(mac.SPX.change5dPct, 3) : null, 1,
    mac.SPX ? sgnPct(mac.SPX.change5dPct) + ' 5 hari' : null, 'long');
  add('oil', 'Minyak WTI 5 hari', mac.Minyak ? pctScore(-mac.Minyak.change5dPct, 6) : null, 1,
    mac.Minyak ? '$' + mac.Minyak.value.toFixed(1) + ' (' + sgnPct(mac.Minyak.change5dPct) + ')' : null, 'long');
  add('copper', 'Tembaga 5 hari (risk-on)', mac.Tembaga ? pctScore(mac.Tembaga.change5dPct, 4) : null, 1,
    mac.Tembaga ? sgnPct(mac.Tembaga.change5dPct) + ' 5 hari' : null, 'long');
  add('usdjpy', 'USD/JPY 5 hari', mac.USDJPY ? pctScore(mac.USDJPY.change5dPct, 2) : null, 1,
    mac.USDJPY ? mac.USDJPY.value.toFixed(1) + ' (' + sgnPct(mac.USDJPY.change5dPct) + ')' : null, 'long');

  // ---- kalibrasi: tag komponen (lambat / kontrarian / faktor dasar) ----
  const SLOW = new Set(['fng','fngtrend','dominance','mcap','stable','mvrv','nupl','etf','dxy','vix','nasdaq','yield','gold','corrnasdaq','cme','hashrate','dex','calendar','maxpain','ivterm','adract','txcnt','difficulty','wiki','spx','oil','copper','usdjpy','news','funding','fundingmedian','derivfunding']);
  const CONTRA = new Set(['fng','fngtrend','mvrv','nupl','funding','fundingmedian','derivfunding','dydxfunding','longshort','sr','rsi','rsi1h','stochrsi','bollinger','putcall','putcallvol','skew','dvol','ivrv']);
  const BASE_FACTOR = { magnet: 0.7, coinbaseprem: 0.7, mempool: 0.7, mom1m: 0.7, mom5m: 0.7, mom15m: 0.7, mom1h: 0.7, mom4h: 0.7, mom24h: 0.7, ema: 1.25, ema1h: 1.25 };
  for (const cm of comp) {
    cm.slow = SLOW.has(cm.key);
    cm.contra = CONTRA.has(cm.key);
    cm.baseFactor = BASE_FACTOR[cm.key] ?? 1;
    cm.userFactor = clamp(num(weightFactors?.[cm.key]) ?? 1, 0.55, 1.45);
  }
  const effOf = (closes, n) => {
    if (closes.length < n + 1) return null;
    const seg = closes.slice(-(n + 1));
    const net = Math.abs(seg[seg.length - 1] - seg[0]);
    let path = 0; for (let i = 1; i < seg.length; i++) path += Math.abs(seg[i] - seg[i - 1]);
    return path > 0 ? (net / path) * 100 : null;
  };
  const eff8h = effOf(closes15, 32), eff2h = effOf(closes1, 120);
  const regimeKey = eff8h == null || eff2h == null ? 'transisi'
    : eff8h >= 35 && eff2h >= 35 ? 'tren'
    : eff8h < 20 && eff2h < 20 ? 'sideways' : 'transisi';
  const regimeFactor = (cm) => {
    if (regimeKey === 'tren') {
      if (['mom1m','mom5m','mom15m','mom1h','mom4h','mom24h','ema','ema1h','macd','adx','structure','obv'].includes(cm.key)) return 1.35;
      if (cm.contra) return 0.55;
      return 1;
    }
    if (regimeKey === 'sideways') {
      if (['sr','rsi','rsi1h','stochrsi','bollinger'].includes(cm.key)) return 1.5;
      if (cm.contra) return 1.3;
      if (cm.key.startsWith('mom')) return 0.65;
      return 1;
    }
    return 1;
  };
  const slowFactor = (mins) => mins <= 15 ? 0.25 : mins >= 180 ? 1
    : 0.25 + 0.75 * (Math.log(mins / 15) / Math.log(180 / 15));

  const horizons = [
    ['15d', '15 detik', { short: 1, mid: 0.15, long: 0 }, 0.25],
    ['1m', '1 menit', { short: 1, mid: 0.3, long: 0 }, 1],
    ['2m', '2 menit', { short: 1, mid: 0.4, long: 0.05 }, 2],
    ['5m', '5 menit', { short: 1, mid: 0.6, long: 0.1 }, 5],
    ['15m', '15 menit', { short: 0.9, mid: 0.8, long: 0.2 }, 15],
    ['30m', '30 menit', { short: 0.7, mid: 1, long: 0.3 }, 30],
    ['1j', '1 jam', { short: 0.5, mid: 1, long: 0.5 }, 60],
    ['2j', '2 jam', { short: 0.35, mid: 1, long: 0.7 }, 120],
    ['3j', '3 jam', { short: 0.25, mid: 0.9, long: 0.9 }, 180],
    ['6j', '6 jam', { short: 0.15, mid: 0.8, long: 1 }, 360],
    ['12j', '12 jam', { short: 0.1, mid: 0.6, long: 1 }, 720],
    ['24j', '24 jam', { short: 0.05, mid: 0.5, long: 1 }, 1440],
    ['3h', '3 hari', { short: 0, mid: 0.25, long: 1 }, 4320],
    ['7h', '7 hari', { short: 0, mid: 0.15, long: 1 }, 10080],
    ['14h', '14 hari', { short: 0, mid: 0.1, long: 1 }, 20160],
    ['30h', '30 hari', { short: 0, mid: 0.05, long: 1 }, 43200],
    ['90h', '90 hari', { short: 0, mid: 0, long: 1 }, 129600],
    ['180h', '180 hari', { short: 0, mid: 0, long: 1 }, 259200],
    ['365h', '1 tahun', { short: 0, mid: 0, long: 1 }, 525600],
  ].map(([key, label, w, mins]) => {
    let sum = 0, tot = 0;
    for (const cm of comp) {
      if (cm.score == null) continue;
      let weight = cm.weight * (w[cm.cat] ?? 0) * cm.baseFactor * cm.userFactor * regimeFactor(cm);
      if (cm.slow) weight *= slowFactor(mins);
      if (anomalyActive && mins <= 15 && cm.cat === 'short') weight *= 0.5;
      sum += cm.score * weight; tot += weight;
    }
    const score = tot ? Math.round(sum / tot) : null;
    const thr = mins <= 15 ? 20 : 25;
    let conf = score==null?null:Math.min(95,Math.round(35+Math.abs(score)*0.7));
    if (conf != null && calGate?.hours != null && calGate.hours < 6) conf = Math.min(conf, 40);
    if (conf != null && anomalyActive) conf = Math.min(conf, 45);
    const direction = score == null ? 'tidak tersedia'
      : score >= thr ? 'cenderung naik' : score <= -thr ? 'cenderung turun'
      : Math.abs(score) >= 10 ? (score > 0 ? 'netral, condong naik lemah' : 'netral, condong turun lemah')
      : 'netral/lemah';
    return { key, label, mins, score, confidence: conf, threshold: thr, direction };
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
  const regime = 'Rezim: ' + (regimeKey === 'tren' ? 'Tren' : regimeKey === 'sideways' ? 'Sideways' : 'Transisi')
    + (atrPct != null && atrPct >= 0.6 ? ' · volatil' : '');
  const scored = comp.filter((x)=>x.score!=null && x.score!==0);
  const refSign = Math.sign(ref.score || 0);
  const agreement = scored.length && refSign ? Math.round(scored.filter((x)=>Math.sign(x.score)===refSign).length/scored.length*100) : null;
  const wTot = scored.reduce((a,x)=>a+Math.abs(x.score)*x.weight,0);
  const wOpp = scored.filter((x)=>refSign && Math.sign(x.score)!==refSign).reduce((a,x)=>a+Math.abs(x.score)*x.weight,0);
  const conflict = wTot && refSign ? Math.round(wOpp/wTot*100) : null;
  const strength = ref.score==null ? 'tidak tersedia' : Math.abs(ref.score)>=50 ? 'Sinyal kuat' : Math.abs(ref.score)>=20 ? 'Sinyal sedang' : 'Sinyal lemah';
  const dirLabel = ref.score==null ? 'tidak tersedia' : ref.score>=20 ? 'Cenderung naik' : ref.score<=-20 ? 'Cenderung turun' : Math.abs(ref.score)>=10 ? (ref.score>0?'Netral, condong naik lemah':'Netral, condong turun lemah') : 'Netral / belum jelas';
  const summaryRef = ref.score==null ? 'Data belum cukup untuk skor.'
    : `Skor 15 menit ${ref.score>=0?'+':''}${ref.score} (${dirLabel.toLowerCase()}) karena ${drivers.length?('dorongan '+(refSign>=0?'naik':'turun')+' dari '+drivers.map(d=>d.label+' ('+(d.contribution>=0?'+':'')+d.contribution+')').join(', ')):'tidak ada pendorong dominan'}${holders.length?(', tertahan oleh '+holders.map(d=>d.label+' ('+(d.contribution>=0?'+':'')+d.contribution+')').join(', ')):''}.`;
  const coinNames={BTC:'Bitcoin',ETH:'Ethereum',SOL:'Solana'};
  const coins = ['BTC','ETH','SOL'].map((k,i)=>{
    const r = Array.isArray(v.coinTickers) ? v.coinTickers[i] : null;
    const t = r && r.status==='fulfilled' ? r.value : null;
    return { coin:k, name:coinNames[k], price:num(t?.lastPrice), change24h:num(t?.priceChangePercent) };
  });

  const regimeScores = (()=>{const calc=(mult)=>{let sum=0,tot=0;for(const cm of comp){if(cm.score==null)continue;const w=cm.weight*(mult[cm.cat]??1);sum+=cm.score*w;tot+=w;}return tot?Math.round(sum/tot):null;};
    return { tren: calc({short:0.7,mid:1.35,long:1}), sideways: calc({short:1.2,mid:0.6,long:0.8}), active: regimeKey==='sideways'?'sideways':'tren' };})();
  const anomaly = (()=>{const m5=mom(5);const active=m5!=null&&Math.abs(m5)>0.8&&(volRatio==null||volRatio<0.8);
    return { active: !!active, detail: active?'Harga loncat '+m5.toFixed(2)+'% dalam 5 menit tanpa volume pendukung — momentum horizon pendek diredam.':'Tidak ada anomali lonjakan tanpa volume saat ini.' };})();
  const data = {
    coin, price, priceIdr: idr, usdIdr, change24h, updatedAt: new Date().toISOString(),
    high24h: num(v.ticker?.highPrice), low24h: num(v.ticker?.lowPrice),
    scoreRef: ref.score, directionRef: dirLabel, strength, regime, atrPct, efficiency,
    agreement, conflict, summaryRef, drivers, holders, coins,
    score: main.score, direction: main.direction, summary, horizons,
    components: sorted.concat(comp.filter((x) => x.score == null).map((x) => ({ ...x, contribution: 0 }))),
    sourcesOk: comp.filter((x) => x.score != null).length + (v.exchanges?.rows || []).filter((r) => r.price).length, sourcesTotal: comp.length + (v.exchanges?.rows || []).length,
    spark: closes1.slice(-120),
    candles: k1.slice(-120).map((k) => [Number(k[0]), Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4])]),
    exchanges: v.exchanges?.rows || [], exchangeMedian: v.exchanges?.median ?? null,
    funding, oiUsd, lsRatio, liq, whale, book: { imbalance: bookImb, spreadPct, bidWall, askWall, bidWalls, askWalls, bidUsd1, askUsd1, nearBid, nearAsk, nearImb, depthBid1, depthAsk1, slip, spreadBps, venues: venueBooks.map(vb=>vb.venue) },
    takerBuy, cvd, rsi: rsiVal, ema20, ema50, atr: atrVal, support, resistance,
    fng, dominance, totalMcap, stableTotal, stableChange, mvrv, fees, hashEH,
    options: opt, etf, macro: mac,
    extra: { fundingMedian, fundingVenues: fundVenues.length, oiChange, basisPerp, magnet, corrNasdaq, corrGold, cmeBasis,
      dexChange, dexDetail, gasGwei, gasDetail, lidoTvl, lidoDetail, trendRank, trendingList, calGate, newsTone, stableTop, coinbasePrem, cvd4hBuy, aggBuy,
      mvrvDate, mvrvChange30d, hashChange30d, mempoolBacklog, defiTvlDetail, stableDominance, yieldCurve, cmeDetail,
      exchangeFlows: null, social: null,
      fundingVenueRows, derivTop, derivOi, calendarEvents, takerRows, dydx: { funding: dydxFunding, oi: dydxOi, oracle: num(dydxM?.oraclePrice) },
      fngHist, difficulty: { change: diffAdj, progress: num(v.difficulty?.progressPercent) },
      lightning: { capacityBtc: lnCapBtc, channels: num(v.lightning?.latest?.channel_count), nodes: num(v.lightning?.latest?.node_count) },
      wikiTrend, adrTrend, txTrend, realizedVol, headlines,
      regimeDetail: { key: regimeKey, eff8h, eff2h },
      calibration: { slowDamp15m: 0.25, thresholdShort: 20, weakFactor: 0.7, emaFactor: 1.25 } },
    regimeScores, anomaly,
  };
  cache.set(cacheKey, { at: Date.now(), data });
  return data;
}
