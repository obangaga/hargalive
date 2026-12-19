const cache = new Map();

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
  // Tebak id dari ticker dulu (fartcoin, moodeng, dll) sebelum search.
  try {
    const guess = coin.toLowerCase();
    const j = await cgFetch('https://api.coingecko.com/api/v3/simple/price?ids=' + guess + '&vs_currencies=usd');
    if (j[guess] && j[guess].usd) return { id: guess, logo: null };
  } catch (e) { /* lanjut search */ }
  const j = await cgFetch('https://api.coingecko.com/api/v3/search?query=' + encodeURIComponent(coin));
  const exact = (j.coins || []).filter((c) => c.symbol && c.symbol.toUpperCase() === coin);
  const pick = exact[0] || (j.coins || [])[0];
  if (!pick) throw new Error('koin tidak ditemukan');
  return { id: pick.id, logo: pick.large || pick.thumb || null, symbol: pick.symbol.toUpperCase() };
}

async function fetchMarkets(id) {
  // Satu panggilan CoinGecko untuk harga + 24j + ATH/ATL + sparkline.
  // Sebelumnya dua panggilan (simple/price + coins/detail) sehingga
  // jatah gratis dua kali lebih cepat habis dan ATH/ATL hilang saat limit.
  const rows = await cgFetch(
    'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=' +
    encodeURIComponent(id) + '&sparkline=true&price_change_percentage=24h'
  );
  return Array.isArray(rows) ? rows[0] : null;
}

const KRAKEN_PAIRS = {
  BTC: 'XBTUSD', ETH: 'ETHUSD', SOL: 'SOLUSD', XRP: 'XRPUSD', DOGE: 'XDGUSD',
  ADA: 'ADAUSD', LTC: 'LTCUSD', LINK: 'LINKUSD', DOT: 'DOTUSD', AVAX: 'AVAXUSD',
  NEAR: 'NEARUSD', SUI: 'SUIUSD', TON: 'TONUSD', TRX: 'TRXUSD', PEPE: 'PEPEUSD',
  ARB: 'ARBUSD', OP: 'OPUSD', INJ: 'INJUSD', TIA: 'TIAUSD', SEI: 'SEIUSD',
  WIF: 'WIFUSD', BONK: 'BONKUSD',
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

async function fetchCoinUsd(coin) {
  const hit = cache.get(coin);
  if (hit && Date.now() - hit.ts < 15000) return hit.data;
  let resolved, row;
  if (KNOWN_IDS[coin]) {
    resolved = { id: KNOWN_IDS[coin], logo: null };
    row = await fetchMarkets(resolved.id);
  } else {
    // Tebak id dari ticker lewat markets sekalian; kalau simbolnya cocok,
    // tidak perlu panggilan search tambahan.
    row = await fetchMarkets(coin.toLowerCase()).catch(() => null);
    if (row && row.symbol && row.symbol.toUpperCase() === coin) {
      resolved = { id: row.id, logo: row.image || null, symbol: coin };
    } else {
      resolved = await resolveCoin(coin);
      row = await fetchMarkets(resolved.id);
    }
  }
  if (!row || !row.current_price) throw new Error('koin tidak ditemukan');
  // Harga live dari Kraken; ATL/ATH/grafik tetap CoinGecko.
  // Koin yang tidak ada di Kraken otomatis pakai harga CoinGecko.
  const kraken = await fetchKraken(coin).catch(() => null);
  const data = {
    price: kraken ? kraken.price : row.current_price,
    change24h: kraken && kraken.change24h != null ? kraken.change24h : (row.price_change_percentage_24h ?? null),
    logo: resolved.logo || null,
    symbol: resolved.symbol || coin,
    ath: row.ath ?? null, athDate: row.ath_date ?? null,
    atl: row.atl ?? null, atlDate: row.atl_date ?? null,
    spark: row.sparkline_in_7d?.price?.slice(-24) ?? null,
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
    const [data, kurs] = await Promise.all([fetchCoinUsd(coin), fetchKurs()]);
    res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=120');
    res.status(200).json({
      coin: data.symbol || coin,
      price: data.price,
      change24h: data.change24h,
      logo: data.logo,
      ath: data.ath, athDate: data.athDate, atl: data.atl, atlDate: data.atlDate, spark: data.spark,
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
        logo: hit.data.logo, ath: hit.data.ath, athDate: hit.data.athDate, atl: hit.data.atl, atlDate: hit.data.atlDate, spark: hit.data.spark, kurs, idr: hit.data.price * kurs, ts: hit.ts, stale: true,
      });
      return;
    }
    const limited = /coingecko 429/.test(String(e && e.message));
    res.status(limited ? 503 : 404).json({
      error: limited ? 'CoinGecko lagi limit, coba lagi sebentar' : 'koin tidak ditemukan',
    });
  }
}
