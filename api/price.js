const cache = new Map();       // hasil akhir per koin (15 detik)
const detailCache = new Map(); // detail CoinGecko per koin (10 menit)
const idCache = new Map();     // ticker -> id CoinGecko hasil resolve
const cgCooldown = new Map();  // ticker -> waktu boleh coba CoinGecko lagi

const KNOWN_IDS = {
  BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', XRP: 'ripple',
  DOGE: 'dogecoin', ADA: 'cardano', BNB: 'binancecoin', LTC: 'litecoin',
  LINK: 'chainlink', DOT: 'polkadot', AVAX: 'avalanche-2', NEAR: 'near',
  SUI: 'sui', TON: 'the-open-network', TRX: 'tron', PEPE: 'pepe',
  HYPE: 'hyperliquid', ARB: 'arbitrum', OP: 'optimism', INJ: 'injective-protocol',
  TIA: 'celestia', SEI: 'sei-network', WIF: 'dogwifcoin', BONK: 'bonk',
};

async function cgFetch(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error('coingecko ' + r.status);
  return r.json();
}

async function resolveCoin(coin) {
  if (KNOWN_IDS[coin]) return { id: KNOWN_IDS[coin], logo: null };
  if (idCache.has(coin)) return idCache.get(coin);
  const j = await cgFetch('https://api.coingecko.com/api/v3/search?query=' + encodeURIComponent(coin));
  const exact = (j.coins || []).filter((c) => c.symbol && c.symbol.toUpperCase() === coin);
  const pick = exact[0] || (j.coins || [])[0];
  if (!pick) throw new Error('koin tidak ditemukan');
  const resolved = { id: pick.id, logo: pick.large || pick.thumb || null, symbol: pick.symbol.toUpperCase() };
  idCache.set(coin, resolved);
  return resolved;
}

async function fetchMarkets(id) {
  const rows = await cgFetch(
    'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=' +
    encodeURIComponent(id) + '&sparkline=true&price_change_percentage=24h'
  );
  return Array.isArray(rows) ? rows[0] : null;
}

// Detail CoinGecko (ATH/ATL/grafik/logo) jarang berubah, jadi disimpan
// 10 menit. Gagal/limit tidak boleh mematikan harga Kraken: kembalikan
// detail lama kalau ada, atau null (frontend menampilkan ATL/ATH "—").
async function fetchDetail(coin, force = false) {
  const hit = detailCache.get(coin);
  // force dipakai saat harga memang harus segar (refresh manual, atau
  // koin non-Kraken yang harganya dari CoinGecko). Tetap ada jeda 2 detik
  // supaya satu permintaan tidak menembak CoinGecko dua kali.
  if (hit && Date.now() - hit.ts < (force ? 2000 : 600000)) return hit.data;
  if (Date.now() < (cgCooldown.get(coin) || 0)) return hit ? hit.data : null;
  try {
    let resolved, row;
    if (KNOWN_IDS[coin] || idCache.has(coin)) {
      resolved = await resolveCoin(coin);
      row = await fetchMarkets(resolved.id);
    } else {
      row = await fetchMarkets(coin.toLowerCase()).catch(() => null);
      if (row && row.symbol && row.symbol.toUpperCase() === coin) {
        resolved = { id: row.id, logo: row.image || null, symbol: coin };
        idCache.set(coin, resolved);
      } else {
        resolved = await resolveCoin(coin);
        row = await fetchMarkets(resolved.id);
      }
    }
    if (!row) return hit ? hit.data : null;
    const data = {
      ts: Date.now(),
      price: row.current_price ?? null,
      change24h: row.price_change_percentage_24h ?? null,
      logo: resolved.logo || row.image || null,
      symbol: resolved.symbol || coin,
      ath: row.ath ?? null, athDate: row.ath_date ?? null,
      atl: row.atl ?? null, atlDate: row.atl_date ?? null,
      spark: row.sparkline_in_7d?.price?.slice(-24) ?? null,
      marketCap: row.market_cap ?? null,
    };
    detailCache.set(coin, { ts: Date.now(), data });
    return data;
  } catch (e) {
    // Kena limit: jangan hajar CoinGecko tiap refresh, istirahat 60 detik.
    if (/coingecko 429/.test(String(e && e.message))) cgCooldown.set(coin, Date.now() + 60000);
    if (hit) return hit.data;
    if (/tidak ditemukan/.test(String(e && e.message))) throw e;
    return null;
  }
}

const KRAKEN_PAIRS = {
  BTC: 'XBTUSD', ETH: 'ETHUSD', SOL: 'SOLUSD', XRP: 'XRPUSD', DOGE: 'XDGUSD',
  ADA: 'ADAUSD', BNB: 'BNBUSD', LTC: 'LTCUSD', LINK: 'LINKUSD', DOT: 'DOTUSD',
  AVAX: 'AVAXUSD', NEAR: 'NEARUSD', SUI: 'SUIUSD', TON: 'TONUSD', TRX: 'TRXUSD',
  PEPE: 'PEPEUSD', HYPE: 'HYPEUSD', ARB: 'ARBUSD', OP: 'OPUSD', INJ: 'INJUSD',
  TIA: 'TIAUSD', SEI: 'SEIUSD', WIF: 'WIFUSD', BONK: 'BONKUSD',
};

async function fetchKraken(coin) {
  const pair = KRAKEN_PAIRS[coin] || (coin + 'USD');
  const r = await fetch('https://api.kraken.com/0/public/Ticker?pair=' + pair);
  const j = await r.json();
  if (j.error && j.error.length) return null;
  const row = Object.values(j.result || {})[0];
  if (!row || !row.c) return null;
  const price = parseFloat(row.c[0]);
  const open = parseFloat(row.o);
  return { price, change24h: open ? ((price - open) / open) * 100 : null };
}

async function fetchCoinUsd(coin, fresh) {
  const hit = cache.get(coin);
  if (!fresh && hit && Date.now() - hit.ts < 15000) return hit.data;
  // Harga live Kraken dan detail CoinGecko jalan bareng, tidak saling
  // menunggu. CoinGecko limit hanya menghilangkan ATL/ATH sementara,
  // harga Kraken tetap tampil.
  const [krakenR, detailR] = await Promise.allSettled([fetchKraken(coin), fetchDetail(coin)]);
  const kraken = krakenR.status === 'fulfilled' ? krakenR.value : null;
  let detail = detailR.status === 'fulfilled' ? detailR.value : null;
  // Koin yang tidak ada di Kraken harganya dari detail CoinGecko, yang
  // disimpan 10 menit untuk ATL/ATH. Tanpa ini refresh manual koin
  // seperti itu menampilkan harga simpanan lama, dan auto-refresh-nya
  // pun baru berubah tiap 10 menit. Jadi: refresh manual selalu ambil
  // harga CoinGecko terbaru, auto-refresh ambil ulang kalau simpanan
  // sudah lebih dari 60 detik. Koin Kraken tidak kena panggilan ekstra.
  if (!kraken && detail && (fresh || Date.now() - (detail.ts || 0) > 60000)) {
    detail = await fetchDetail(coin, true).catch(() => detail);
  }
  const price = kraken ? kraken.price : (detail && detail.price);
  if (!price) {
    if (detailR.status === 'rejected') throw detailR.reason;
    throw new Error('coingecko 429');
  }
  const data = {
    price,
    change24h: kraken && kraken.change24h != null ? kraken.change24h : (detail ? detail.change24h : null),
    logo: detail ? detail.logo : null,
    symbol: detail ? detail.symbol : coin,
    ath: detail ? detail.ath : null, athDate: detail ? detail.athDate : null,
    atl: detail ? detail.atl : null, atlDate: detail ? detail.atlDate : null,
    spark: detail ? detail.spark : null,
    marketCap: detail ? detail.marketCap : null,
  };
  cache.set(coin, { ts: Date.now(), data });
  return data;
}

async function fetchKurs() {
  const hit = cache.get('__kurs');
  if (hit && Date.now() - hit.ts < 3600000) return hit.data;
  const r = await fetch('https://open.er-api.com/v6/latest/USD');
  const j = await r.json();
  cache.set('__kurs', { ts: Date.now(), data: j.rates.IDR });
  return j.rates.IDR;
}

export default async function handler(req, res) {
  const coin = String(req.query.coin || 'BTC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15) || 'BTC';
  try {
    const [data, kurs] = await Promise.all([fetchCoinUsd(coin, !!req.query.fresh), fetchKurs()]);
    res.setHeader('Cache-Control', req.query.fresh ? 'no-store' : 'public, s-maxage=15, stale-while-revalidate=120');
    res.status(200).json({
      coin: data.symbol || coin,
      price: data.price,
      change24h: data.change24h,
      logo: data.logo,
      ath: data.ath, athDate: data.athDate, atl: data.atl, atlDate: data.atlDate, spark: data.spark, marketCap: data.marketCap,
      kurs,
      idr: data.price * kurs,
      ts: Date.now(),
    });
  } catch (e) {
    const hit = cache.get(coin);
    if (hit) {
      const kurs = await fetchKurs().catch(() => 0);
      res.status(200).json({
        coin, price: hit.data.price, change24h: hit.data.change24h,
        logo: hit.data.logo, ath: hit.data.ath, athDate: hit.data.athDate, atl: hit.data.atl, atlDate: hit.data.atlDate, spark: hit.data.spark, marketCap: hit.data.marketCap, kurs, idr: hit.data.price * kurs, ts: hit.ts, stale: true,
      });
      return;
    }
    const limited = /coingecko 429/.test(String(e && e.message));
    res.status(limited ? 503 : 404).json({
      error: limited ? 'CoinGecko lagi limit, coba lagi sebentar' : 'koin tidak ditemukan',
    });
  }
}
