async function fetchBtcUsd() {
  try {
    const r = await fetch('https://api.kraken.com/0/public/Ticker?pair=XBTUSD');
    const j = await r.json();
    const t = j.result && (j.result.XXBTZUSD || Object.values(j.result)[0]);
    if (t) {
      const price = parseFloat(t.c[0]);
      const open = parseFloat(t.o);
      return { price, change24h: open ? ((price - open) / open) * 100 : null };
    }
    throw new Error('empty');
  } catch (e) { /* cadangan */ }
  try {
    const r = await fetch('https://api.coinbase.com/v2/prices/BTC-USD/spot');
    const j = await r.json();
    const price = parseFloat(j.data.amount);
    if (price) return { price, change24h: null };
    throw new Error('empty');
  } catch (e) { /* cadangan */ }
  const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true');
  const j = await r.json();
  return { price: j.bitcoin.usd, change24h: j.bitcoin.usd_24h_change ?? null };
}

async function fetchKurs() {
  const r = await fetch('https://open.er-api.com/v6/latest/USD');
  const j = await r.json();
  return j.rates.IDR;
}

export default async function handler(req, res) {
  try {
    const [btc, kurs] = await Promise.all([fetchBtcUsd(), fetchKurs()]);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      price: btc.price,
      change24h: btc.change24h,
      kurs,
      idr: btc.price * kurs,
      ts: Date.now(),
    });
  } catch (e) {
    res.status(502).json({ error: 'gagal mengambil harga' });
  }
}
