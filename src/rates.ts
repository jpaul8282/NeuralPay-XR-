import type {AssetSymbol, ChartTimeframe, FxRates, TradingSignal} from './types.ts';

const FALLBACK_RATES: FxRates = {
  EUR: 1,
  USDC: 0.924,
  BTC: 88450,
  ETH: 3120,
  eurToUsd: 1.09,
  eurToGbp: 0.855,
  source: 'Reference Feed',
  updatedAt: Date.now(),
};

const COINGECKO_IDS: Record<Exclude<AssetSymbol, 'EUR'>, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  USDC: 'usd-coin',
};

const TIMEFRAME_DAYS: Record<ChartTimeframe, number> = {
  '24H': 1,
  '7D': 7,
  '30D': 30,
};

/**
 * Generates a realistic deterministic fallback price series around the current spot price
 * so the 3D ribbon chart and timeframe switcher remain rich even when offline.
 */
function buildFallbackSeries(
  asset: Exclude<AssetSymbol, 'EUR'>,
  spot: number,
  timeframe: ChartTimeframe = '7D',
  points = 28,
): number[] {
  const out: number[] = [];
  const tfMult = timeframe === '24H' ? 0.45 : timeframe === '30D' ? 1.85 : 1.0;
  const vol = (asset === 'USDC' ? 0.0022 : asset === 'BTC' ? 0.022 : 0.032) * tfMult;
  const seedPhase =
    (asset === 'BTC' ? 0.8 : asset === 'ETH' ? 2.1 : 4.2) +
    (timeframe === '24H' ? 0.5 : timeframe === '30D' ? 1.3 : 0);
  const driftTotal =
    asset === 'BTC'
      ? 0.042 * tfMult
      : asset === 'ETH'
        ? 0.028 * tfMult
        : 0.0014 * tfMult;
  const start = spot / (1 + driftTotal * 0.72);
  for (let i = 0; i < points; i++) {
    const t = i / (points - 1);
    const wave =
      Math.sin(t * Math.PI * (timeframe === '24H' ? 4.2 : timeframe === '30D' ? 5.1 : 3.1) + seedPhase) *
        vol *
        0.55 +
      Math.cos(t * Math.PI * 6.4 + seedPhase * 1.4) * vol * 0.25;
    const drift =
      asset === 'USDC'
        ? Math.sin(t * Math.PI * 2 + seedPhase) * 0.0015
        : t * driftTotal * 0.85;
    const val = i === points - 1 ? spot : start * (1 + wave + drift);
    out.push(Number(val.toFixed(asset === 'USDC' ? 4 : 2)));
  }
  return out;
}

function computeRsi14(series: number[]): number {
  if (series.length < 4) return 50;
  let gains = 0;
  let losses = 0;
  const windowSize = Math.min(14, series.length - 1);
  const start = series.length - 1 - windowSize;
  for (let i = start + 1; i < series.length; i++) {
    const diff = series[i] - series[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return gains > 0 ? 78 : 50;
  const rs = gains / losses;
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

export function buildTradingSignal(
  asset: Exclude<AssetSymbol, 'EUR'>,
  series: number[],
  source: 'CoinGecko Live' | 'Reference Feed',
  timeframe: ChartTimeframe = '7D',
): TradingSignal {
  const safeSeries = series.length >= 2 ? series : [FALLBACK_RATES[asset], FALLBACK_RATES[asset]];
  const last = safeSeries[safeSeries.length - 1];
  const first = safeSeries[0] || last;
  const dayAgoIdx = Math.max(0, safeSeries.length - (timeframe === '24H' ? safeSeries.length : 5));
  const prev = safeSeries[dayAgoIdx] || last;
  const changePct = first > 0 ? Number((((last - first) / first) * 100).toFixed(2)) : 0;
  const change24hPct = prev > 0 ? Number((((last - prev) / prev) * 100).toFixed(2)) : 0;
  const rsi14 = computeRsi14(safeSeries);

  let trend: TradingSignal['trend'] = 'Neutral';
  let recommendation = 'Hold liquidity buffer or rebalance gently.';

  if (asset === 'USDC') {
    trend = 'Sweep Ready';
    recommendation = 'Low FX drift · Optimal for low-fee IBAN payout or swap.';
  } else if (rsi14 >= 64 || change24hPct >= 3.2) {
    trend = 'Sweep Ready';
    recommendation = 'Strong upside momentum · Ideal to sweep or swap gains to EUR.';
  } else if (change24hPct > 0.6) {
    trend = 'Bullish';
    recommendation = 'Upward ribbon slope · Hold spot or trim partial profits.';
  } else if (change24hPct < -1.5) {
    trend = 'Neutral';
    recommendation = 'Pullback detected · Rotate from USDC or wait for alert.';
  }

  return {
    asset,
    timeframe,
    priceEur: last,
    changePct,
    change24hPct,
    rsi14,
    trend,
    recommendation,
    series: safeSeries,
    source,
  };
}

/**
 * Fetches live spot EUR prices from CoinGecko's public unauthenticated endpoint.
 * Falls back cleanly to reference rates if offline, blocked, or rate-limited.
 */
let coingeckoCooldownUntil = 0;

export async function fetchLiveFxRates(): Promise<FxRates> {
  if (Date.now() < coingeckoCooldownUntil) {
    return {
      ...FALLBACK_RATES,
      updatedAt: Date.now(),
    };
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,usd-coin&vs_currencies=eur,usd,gbp',
      {signal: controller.signal},
    );
    if (res.status === 429) {
      coingeckoCooldownUntil = Date.now() + 3 * 60 * 1000;
      throw new Error('HTTP 429');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      bitcoin?: {eur?: number};
      ethereum?: {eur?: number};
      'usd-coin'?: {eur?: number; usd?: number; gbp?: number};
    };
    const btc = Number(data.bitcoin?.eur);
    const eth = Number(data.ethereum?.eur);
    const usdc = Number(data['usd-coin']?.eur);
    const usdcUsd = Number(data['usd-coin']?.usd) || 1;
    const usdcGbp = Number(data['usd-coin']?.gbp);
    if (!Number.isFinite(btc) || !Number.isFinite(eth) || !Number.isFinite(usdc)) {
      throw new Error('Incomplete FX payload');
    }
    const eurToUsd = usdc > 0 ? Number((usdcUsd / usdc).toFixed(4)) : FALLBACK_RATES.eurToUsd;
    const eurToGbp =
      usdc > 0 && Number.isFinite(usdcGbp) && usdcGbp > 0
        ? Number((usdcGbp / usdc).toFixed(4))
        : FALLBACK_RATES.eurToGbp;
    return {
      EUR: 1,
      BTC: btc,
      ETH: eth,
      USDC: usdc,
      eurToUsd,
      eurToGbp,
      source: 'CoinGecko Live',
      updatedAt: Date.now(),
    };
  } catch {
    return {
      ...FALLBACK_RATES,
      updatedAt: Date.now(),
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Fetches a 24H / 7D / 30D EUR market price series for trading signals and the 3D ribbon chart.
 */
export async function fetchAssetSignal(
  asset: Exclude<AssetSymbol, 'EUR'>,
  spotHint: number,
  timeframe: ChartTimeframe = '7D',
): Promise<TradingSignal> {
  if (Date.now() < coingeckoCooldownUntil) {
    return buildTradingSignal(
      asset,
      buildFallbackSeries(asset, spotHint || FALLBACK_RATES[asset], timeframe),
      'Reference Feed',
      timeframe,
    );
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  try {
    const id = COINGECKO_IDS[asset];
    const days = TIMEFRAME_DAYS[timeframe];
    const res = await fetch(
      `https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=eur&days=${days}`,
      {signal: controller.signal},
    );
    if (res.status === 429) {
      coingeckoCooldownUntil = Date.now() + 3 * 60 * 1000;
      throw new Error('HTTP 429');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {prices?: Array<[number, number]>};
    const raw = data.prices ?? [];
    if (raw.length < 8) throw new Error('Insufficient price history');

    const targetCount = 28;
    const sampled: number[] = [];
    for (let i = 0; i < targetCount; i++) {
      const idx = Math.round((i / (targetCount - 1)) * (raw.length - 1));
      sampled.push(Number(raw[idx][1]));
    }
    return buildTradingSignal(asset, sampled, 'CoinGecko Live', timeframe);
  } catch {
    return buildTradingSignal(
      asset,
      buildFallbackSeries(asset, spotHint || FALLBACK_RATES[asset], timeframe),
      'Reference Feed',
      timeframe,
    );
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Applies a realistic gentle market micro-tick for testing live price alerts and
 * auto-triggering sweep rules during desktop preview.
 */
export function simulateMicroFxTick(current: FxRates, biasPct = 0.018): FxRates {
  const nudge = (vol: number) => 1 + biasPct * vol + (Math.random() - 0.35) * vol * 0.6;
  return {
    EUR: 1,
    BTC: Number((current.BTC * nudge(1.2)).toFixed(2)),
    ETH: Number((current.ETH * nudge(1.5)).toFixed(2)),
    USDC: Number((current.USDC * (1 + (Math.random() - 0.45) * 0.002)).toFixed(4)),
    eurToUsd: Number((current.eurToUsd * (1 + (Math.random() - 0.5) * 0.003)).toFixed(4)),
    eurToGbp: Number((current.eurToGbp * (1 + (Math.random() - 0.5) * 0.003)).toFixed(4)),
    source: current.source,
    updatedAt: Date.now(),
  };
}

export function getFallbackRates(): FxRates {
  return {...FALLBACK_RATES, updatedAt: Date.now()};
}

export function getFallbackSignals(
  rates: FxRates,
  timeframe: ChartTimeframe = '7D',
): Record<Exclude<AssetSymbol, 'EUR'>, TradingSignal> {
  return {
    BTC: buildTradingSignal('BTC', buildFallbackSeries('BTC', rates.BTC, timeframe), 'Reference Feed', timeframe),
    ETH: buildTradingSignal('ETH', buildFallbackSeries('ETH', rates.ETH, timeframe), 'Reference Feed', timeframe),
    USDC: buildTradingSignal('USDC', buildFallbackSeries('USDC', rates.USDC, timeframe), 'Reference Feed', timeframe),
  };
}
