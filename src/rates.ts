import type {FxRates} from './types.ts';

const FALLBACK_RATES: FxRates = {
  EUR: 1,
  USDC: 0.924,
  BTC: 88450,
  ETH: 3120,
  source: 'Reference Feed',
  updatedAt: Date.now(),
};

/**
 * Fetches live spot EUR prices from CoinGecko's public unauthenticated endpoint.
 * Falls back cleanly to reference rates if offline, blocked, or rate-limited.
 */
export async function fetchLiveFxRates(): Promise<FxRates> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,usd-coin&vs_currencies=eur',
      {signal: controller.signal},
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      bitcoin?: {eur?: number};
      ethereum?: {eur?: number};
      'usd-coin'?: {eur?: number};
    };
    const btc = Number(data.bitcoin?.eur);
    const eth = Number(data.ethereum?.eur);
    const usdc = Number(data['usd-coin']?.eur);
    if (!Number.isFinite(btc) || !Number.isFinite(eth) || !Number.isFinite(usdc)) {
      throw new Error('Incomplete FX payload');
    }
    return {
      EUR: 1,
      BTC: btc,
      ETH: eth,
      USDC: usdc,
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

export function getFallbackRates(): FxRates {
  return {...FALLBACK_RATES, updatedAt: Date.now()};
}
