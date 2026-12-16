import { getSignal } from './lib/market.js';
import handler from './api/signal.js';

const data = await getSignal('BTC', true);
console.log('BTC price', data.price, 'score', data.score, 'sources', data.sourcesOk + '/' + data.sourcesTotal);
console.log('horizons', data.horizons.map((h) => h.key + ':' + h.score).join(' '));
console.log('exchanges ok', data.exchanges.filter((e) => e.price).length + '/' + data.exchanges.length);
if (!data.price || data.score == null) { console.error('FAIL: no live price/score'); process.exit(1); }

let status = null, body = null;
const res = { setHeader() {}, status(c) { status = c; return this; }, json(b) { body = b; return this; } };
await handler({ query: { coin: 'ETH' } }, res);
console.log('handler ETH status', status, 'price', body?.price, 'score', body?.score);
if (status !== 200 || !body?.price) { console.error('FAIL: handler'); process.exit(1); }
console.log('OK');
