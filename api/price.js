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

async function fetchCoinUsd(coin) {
  const hit = cache.get(coin);
  if (hit && Date.now() - hit.ts < 15000) return hit.data;
  const resolved = await resolveCoin(coin);
  const j = await cgFetch(
    'https://api.coingecko.com/api/v3/simple/price?ids=' + resolved.id +
    '&vs_currencies=usd&include_24hr_change=true'
  );
  const row = j[resolved.id];
  if (!row || !row.usd) throw new Error('koin tidak ditemukan');
  let ath = null, athDate = null, atl = null, atlDate = null, spark = null;
  try {
    const detail = await cgFetch(
      'https://api.coingecko.com/api/v3/coins/' + resolved.id +
      '?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=true'
    );
    const md = detail.market_data || {};
    ath = md.ath?.usd ?? null; athDate = md.ath_date?.usd ?? null;
    atl = md.atl?.usd ?? null; atlDate = md.atl_date?.usd ?? null;
    spark = md.sparkline_7d?.price?.slice(-24) ?? null;
  } catch (e) { /* detail gagal, harga tetap jalan */ }
  const data = {
    price: row.usd,
    change24h: row.usd_24h_change ?? null,
    logo: resolved.logo,
    symbol: resolved.symbol || coin,
    ath, athDate, atl, atlDate, spark,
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
    res.status(404).json({ error: 'koin tidak ditemukan' });
  }
}
