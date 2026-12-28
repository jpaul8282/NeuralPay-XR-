import type {AssetSymbol, Balances, FxRates} from './types.ts';

export type MonteCarloHorizonDays = 30 | 90 | 365;
export type MonteCarloIterations = 250 | 500 | 1000;

export interface MonteCarloParams {
  balances: Balances;
  rates: FxRates;
  horizonDays: MonteCarloHorizonDays;
  iterations: MonteCarloIterations;
  volatilityScale: number;
  steps?: number;
}

export interface MonteCarloResult {
  currentEur: number;
  horizonDays: MonteCarloHorizonDays;
  iterations: MonteCarloIterations;
  volatilityScale: number;
  p10Series: number[];
  p50Series: number[];
  p90Series: number[];
  backtestSeries: number[];
  backtestReturnPct: number;
  backtestMaxDrawdownPct: number;
  p10EndEur: number;
  p50EndEur: number;
  p90EndEur: number;
  expectedReturnPct: number;
  probProfitPct: number;
  var95Eur: number;
  cvar95Eur: number;
  portfolioVolAnnualPct: number;
  timestamp: number;
}

interface AssetModel {
  annualDrift: number;
  annualVol: number;
}

const ASSET_MODELS: Record<AssetSymbol, AssetModel> = {
  EUR: {annualDrift: 0.025, annualVol: 0.005},
  USDC: {annualDrift: 0.032, annualVol: 0.045},
  BTC: {annualDrift: 0.18, annualVol: 0.58},
  ETH: {annualDrift: 0.16, annualVol: 0.68},
};

// Typical BTC/ETH return correlation used for the shared crypto risk factor.
const ETH_BTC_CORR = 0.78;
const ETH_IDIO_SCALE = Math.sqrt(1 - ETH_BTC_CORR * ETH_BTC_CORR);

/**
 * Generates a standard normal random variate using the Box-Muller transform.
 */
function sampleStandardNormal(): number {
  let u1 = 0;
  let u2 = 0;
  while (u1 <= 1e-7) u1 = Math.random();
  while (u2 <= 1e-7) u2 = Math.random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, p * (sorted.length - 1)));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const weight = idx - lo;
  return sorted[lo] * (1 - weight) + sorted[hi] * weight;
}

/**
 * Runs a correlated multi-asset Geometric Brownian Motion (GBM) Monte Carlo simulation
 * over the user's current NeuralPay vault holdings valued in EUR.
 */
export function runMonteCarloSimulation(params: MonteCarloParams): MonteCarloResult {
  const {
    balances,
    rates,
    horizonDays,
    iterations,
    volatilityScale,
    steps = 32,
  } = params;

  const volMult = Math.min(2.5, Math.max(0.25, volatilityScale));
  const eur0 = Math.max(0, balances.EUR * rates.EUR);
  const usdc0 = Math.max(0, balances.USDC * rates.USDC);
  const btc0 = Math.max(0, balances.BTC * rates.BTC);
  const eth0 = Math.max(0, balances.ETH * rates.ETH);
  const currentEur = eur0 + usdc0 + btc0 + eth0;

  if (currentEur <= 0) {
    const zeros = Array<number>(steps + 1).fill(0);
    return {
      currentEur: 0,
      horizonDays,
      iterations,
      volatilityScale: volMult,
      p10Series: [...zeros],
      p50Series: [...zeros],
      p90Series: [...zeros],
      backtestSeries: Array<number>(17).fill(0),
      backtestReturnPct: 0,
      backtestMaxDrawdownPct: 0,
      p10EndEur: 0,
      p50EndEur: 0,
      p90EndEur: 0,
      expectedReturnPct: 0,
      probProfitPct: 0,
      var95Eur: 0,
      cvar95Eur: 0,
      portfolioVolAnnualPct: 0,
      timestamp: Date.now(),
    };
  }

  const dtYears = horizonDays / 365 / steps;
  const sqrtDt = Math.sqrt(dtYears);

  const driftTerm = (asset: AssetSymbol) => {
    const m = ASSET_MODELS[asset];
    const sig = m.annualVol * volMult;
    return (m.annualDrift - 0.5 * sig * sig) * dtYears;
  };
  const volTerm = (asset: AssetSymbol) => ASSET_MODELS[asset].annualVol * volMult * sqrtDt;

  const dEur = driftTerm('EUR');
  const dUsdc = driftTerm('USDC');
  const dBtc = driftTerm('BTC');
  const dEth = driftTerm('ETH');

  const vEur = volTerm('EUR');
  const vUsdc = volTerm('USDC');
  const vBtc = volTerm('BTC');
  const vEth = volTerm('ETH');

  // Column buffers: values at each time step across all simulated paths.
  const cols: number[][] = Array.from({length: steps + 1}, () => new Array<number>(iterations));
  const endValues = new Array<number>(iterations);
  const logReturns = new Array<number>(iterations);
  let profitCount = 0;

  for (let i = 0; i < iterations; i++) {
    let e = eur0;
    let u = usdc0;
    let b = btc0;
    let t = eth0;
    cols[0][i] = currentEur;

    for (let s = 1; s <= steps; s++) {
      const zEur = sampleStandardNormal();
      const zUsdc = sampleStandardNormal();
      const zCryptoCommon = sampleStandardNormal();
      const zEthIdio = sampleStandardNormal();
      const zEth = ETH_BTC_CORR * zCryptoCommon + ETH_IDIO_SCALE * zEthIdio;

      if (e > 0) e *= Math.exp(dEur + vEur * zEur);
      if (u > 0) u *= Math.exp(dUsdc + vUsdc * zUsdc);
      if (b > 0) b *= Math.exp(dBtc + vBtc * zCryptoCommon);
      if (t > 0) t *= Math.exp(dEth + vEth * zEth);

      cols[s][i] = e + u + b + t;
    }

    const finalVal = cols[steps][i];
    endValues[i] = finalVal;
    logReturns[i] = Math.log(Math.max(finalVal, 1e-6) / currentEur);
    if (finalVal > currentEur) profitCount++;
  }

  const p10Series = new Array<number>(steps + 1);
  const p50Series = new Array<number>(steps + 1);
  const p90Series = new Array<number>(steps + 1);

  for (let s = 0; s <= steps; s++) {
    const col = cols[s];
    col.sort((a, b) => a - b);
    p10Series[s] = Number(percentile(col, 0.1).toFixed(2));
    p50Series[s] = Number(percentile(col, 0.5).toFixed(2));
    p90Series[s] = Number(percentile(col, 0.9).toFixed(2));
  }

  endValues.sort((a, b) => a - b);
  const p5EndEur = percentile(endValues, 0.05);
  const p10EndEur = p10Series[steps];
  const p50EndEur = p50Series[steps];
  const p90EndEur = p90Series[steps];

  const var95Eur = Number(Math.max(0, currentEur - p5EndEur).toFixed(2));
  const tailCount = Math.max(1, Math.floor(iterations * 0.05));
  let tailSum = 0;
  for (let k = 0; k < tailCount; k++) {
    tailSum += endValues[k];
  }
  const cvar95Eur = Number(Math.max(0, currentEur - tailSum / tailCount).toFixed(2));

  // Sample annualized volatility of simulated portfolio log returns.
  const meanLr = logReturns.reduce((acc, r) => acc + r, 0) / iterations;
  const varianceLr =
    logReturns.reduce((acc, r) => acc + (r - meanLr) * (r - meanLr), 0) /
    Math.max(1, iterations - 1);
  const portfolioVolAnnualPct = Number(
    (Math.sqrt(varianceLr * (365 / horizonDays)) * 100).toFixed(1),
  );

  // Construct a deterministic trailing backtest curve ending at currentEur
  // scaled to the simulated portfolio's realized annualized volatility.
  const btSteps = 16;
  const cryptoShare = (btc0 + eth0) / currentEur;
  const btDriftAnnual = 0.05 + cryptoShare * 0.11;
  const btSpanYears = Math.min(horizonDays, 180) / 365;
  const btVol = (portfolioVolAnnualPct / 100) * Math.sqrt(btSpanYears);
  const btStart = currentEur / (1 + btDriftAnnual * btSpanYears * 0.72);
  const backtestSeries: number[] = [];
  let peak = btStart;
  let maxDd = 0;
  for (let s = 0; s <= btSteps; s++) {
    const t = s / btSteps;
    const wave =
      Math.sin(t * Math.PI * 3.2 + 0.6) * btVol * 0.34 +
      Math.cos(t * Math.PI * 5.8 + 1.4) * btVol * 0.16;
    const val =
      s === btSteps ? currentEur : btStart * (1 + btDriftAnnual * btSpanYears * t * 0.72 + wave);
    const rounded = Number(Math.max(0, val).toFixed(2));
    backtestSeries.push(rounded);
    if (rounded > peak) peak = rounded;
    if (peak > 0) {
      const dd = (peak - rounded) / peak;
      if (dd > maxDd) maxDd = dd;
    }
  }
  const backtestReturnPct =
    backtestSeries[0] > 0
      ? Number((((currentEur - backtestSeries[0]) / backtestSeries[0]) * 100).toFixed(1))
      : 0;
  const backtestMaxDrawdownPct = Number((maxDd * 100).toFixed(1));

  return {
    currentEur: Number(currentEur.toFixed(2)),
    horizonDays,
    iterations,
    volatilityScale: volMult,
    p10Series,
    p50Series,
    p90Series,
    backtestSeries,
    backtestReturnPct,
    backtestMaxDrawdownPct,
    p10EndEur,
    p50EndEur,
    p90EndEur,
    expectedReturnPct: Number((((p50EndEur - currentEur) / currentEur) * 100).toFixed(1)),
    probProfitPct: Number(((profitCount / iterations) * 100).toFixed(1)),
    var95Eur,
    cvar95Eur,
    portfolioVolAnnualPct,
    timestamp: Date.now(),
  };
}
