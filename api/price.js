const KRAKEN_PAIRS = {
  BTC: 'XBTUSD', ETH: 'ETHUSD', SOL: 'SOLUSD', XRP: 'XRPUSD',
  DOGE: 'XDGUSD', ADA: 'ADAUSD', BNB: 'BNBUSD', LTC: 'LTCUSD',
  LINK: 'LINKUSD', DOT: 'DOTUSD', AVAX: 'AVAXUSD', NEAR: 'NEARUSD',
  SUI: 'SUIUSD', TON: 'TONUSD', TRX: 'TRXUSD', PEPE: 'PEPEUSD',
  HYPE: 'HYPEUSD', ARB: 'ARBUSD', OP: 'OPUSD', INJ: 'INJUSD',
  TIA: 'TIAUSD', SEI: 'SEIUSD', WIF: 'WIFUSD', BONK: 'BONKUSD',
};

async function fetchCoinUsd(coin) {
  const pair = KRAKEN_PAIRS[coin] || coin + 'USD';
  try {
    const r = await fetch('https://api.kraken.com/0/public/Ticker?pair=' + pair);
    const j = await r.json();
    const t = j.result && Object.values(j.result)[0];
    if (t) {
      const price = parseFloat(t.c[0]);
      const open = parseFloat(t.o);
      return { price, change24h: open ? ((price - open) / open) * 100 : null };
    }
    throw new Error('empty');
  } catch (e) { /* cadangan */ }
  const r = await fetch('https://api.coinbase.com/v2/prices/' + coin + '-USD/spot');
  const j = await r.json();
  const price = parseFloat(j.data && j.data.amount);
  if (!price) throw new Error('koin tidak ditemukan');
  return { price, change24h: null };
}

async function fetchKurs() {
  const r = await fetch('https://open.er-api.com/v6/latest/USD');
  const j = await r.json();
  return j.rates.IDR;
}

export default async function handler(req, res) {
  const coin = String(req.query.coin || 'BTC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'BTC';
  try {
    const [data, kurs] = await Promise.all([fetchCoinUsd(coin), fetchKurs()]);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      coin,
      price: data.price,
      change24h: data.change24h,
      kurs,
      idr: data.price * kurs,
      ts: Date.now(),
    });
  } catch (e) {
    res.status(404).json({ error: 'koin tidak ditemukan' });
  }
}
