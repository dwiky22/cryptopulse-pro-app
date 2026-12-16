# CryptoPulse Pro

Panel live skor kecenderungan arah **BTC / ETH / SOL** dari data pasar publik, versi penuh untuk Vercel.
Skor −100..+100 per horizon 15 detik s/d 24 jam, rencana trade, likuidasi/CVD/funding/OI, opsi Deribit,
arus ETF BTC, makro (DXY, yield, VIX, Nasdaq), tabel harga 14 exchange, dan riwayat sinyal.

Skor adalah rangkuman kecenderungan data, **bukan jaminan naik/turun dan bukan nasihat keuangan**.
Sumber yang gagal dihubungi tampil "tidak tersedia" — tidak ada data karangan.

by [dwiky22](https://github.com/dwiky22)

## Stack

- Frontend statis: `index.html` (tanpa build step)
- Serverless functions: `api/signal.js` (agregasi semua sumber server-side, cache 15 detik),
  `api/history.js` (riwayat sinyal)
- Logika pasar: `lib/market.js`
- Tanpa dependency, tanpa API key, tanpa secret. Node ≥ 18.

Sumber publik: Binance (`data-api.binance.vision`), OKX, CoinGecko, Deribit, Alternative.me,
DefiLlama, Bitbo (ETF), Yahoo Finance (makro), mempool.space, CoinMetrics (MVRV),
dan ticker Coinbase/Kraken/Bitstamp/Gemini/Bitfinex/KuCoin/Gate/MEXC/HTX/Bitget/BingX.

## Deploy ke Vercel

1. Buka https://vercel.com/new
2. Import repo `dwiky22/cryptopulse-pro-app`
3. Framework preset: **Other**. Root directory: `./`. Tanpa env var wajib.
4. Deploy. Selesai — URL publik `https://cryptopulse-pro-app.vercel.app` (atau nama project pilihanmu).

Atau via CLI:

```bash
npx vercel deploy --prod
```

## Riwayat sinyal & database (opsional)

Tanpa database, riwayat sinyal tersimpan di browser masing-masing pengunjung (localStorage)
dan dinilai setelah 1 jam. Untuk riwayat bersama yang persisten, tambahkan Vercel KV / Upstash
lalu set env var berikut di project Vercel (Settings → Environment Variables):

- `KV_REST_API_URL`
- `KV_REST_API_TOKEN`

`api/history.js` otomatis memakai KV bila kedua env var itu ada; bila tidak, mode browser.
Tidak ada riwayat yang dikarang di kedua mode.

## Lokal

```bash
node test.mjs          # uji agregasi live BTC + handler ETH
npx vercel dev         # jalankan seperti di Vercel
```
