import type {
  AssetSymbol,
  Balances,
  FxRates,
  PayoutDestination,
  RailConfig,
  RailId,
  TransferRecord,
} from './types.ts';
import {maskDestination} from './iban.ts';

const STORAGE_KEY = 'neuralpay_xr_state_v1';

export const RAILS: RailConfig[] = [
  {
    id: 'sepa_instant',
    label: 'SEPA Instant (EUR IBAN)',
    shortLabel: 'SEPA INSTANT',
    destinationType: 'iban',
    sourceAsset: 'EUR',
    targetCurrency: 'EUR',
    feePercent: 0.001,
    feeMinEur: 0,
    feeMaxEur: 0.25,
    eta: '~10 sec · 24/7 Rail',
    accentColor: '#10b981',
    beaconIndex: 0,
  },
  {
    id: 'swift_lowfee',
    label: 'SWIFT Low-Fee (IBAN)',
    shortLabel: 'SWIFT LOW-FEE',
    destinationType: 'iban',
    sourceAsset: 'EUR',
    targetCurrency: 'EUR',
    feePercent: 0.0018,
    feeMinEur: 0.5,
    feeMaxEur: 4.5,
    eta: 'Same-day Clearing',
    accentColor: '#d4af37',
    beaconIndex: 0,
  },
  {
    id: 'usdc_to_iban',
    label: 'USDC → EUR IBAN',
    shortLabel: 'USDC → IBAN',
    destinationType: 'iban',
    sourceAsset: 'USDC',
    targetCurrency: 'EUR',
    feePercent: 0.0012,
    feeMinEur: 0.1,
    feeMaxEur: 1.9,
    eta: '~30 sec · Auto FX',
    accentColor: '#38bdf8',
    beaconIndex: 1,
  },
  {
    id: 'btc_to_iban',
    label: 'BTC → EUR IBAN',
    shortLabel: 'BTC → IBAN',
    destinationType: 'iban',
    sourceAsset: 'BTC',
    targetCurrency: 'EUR',
    feePercent: 0.0022,
    feeMinEur: 0.35,
    feeMaxEur: 5.5,
    eta: '~2 min · Liquid Spot',
    accentColor: '#f59e0b',
    beaconIndex: 2,
  },
  {
    id: 'eth_to_iban',
    label: 'ETH → EUR IBAN',
    shortLabel: 'ETH → IBAN',
    destinationType: 'iban',
    sourceAsset: 'ETH',
    targetCurrency: 'EUR',
    feePercent: 0.0019,
    feeMinEur: 0.25,
    feeMaxEur: 4.0,
    eta: '~1 min · L2 Bridge',
    accentColor: '#818cf8',
    beaconIndex: 3,
  },
  {
    id: 'crypto_wallet',
    label: 'Direct Crypto Wallet',
    shortLabel: 'CRYPTO WALLET',
    destinationType: 'wallet',
    sourceAsset: 'USDC',
    targetCurrency: 'USDC',
    feePercent: 0.0005,
    feeMinEur: 0.05,
    feeMaxEur: 0.95,
    eta: '~15 sec · Low-Gas L2',
    accentColor: '#22d3ee',
    beaconIndex: 1,
  },
];

export function getRail(id: RailId): RailConfig {
  return RAILS.find((r) => r.id === id) ?? RAILS[0];
}

export interface TransferQuote {
  amountEur: number;
  feeEur: number;
  netEur: number;
  sourceAsset: AssetSymbol;
  sourceAmount: number;
  rateEurPerUnit: number;
  legacyBankFeeEur: number;
  savingsEur: number;
}

export function computeQuote(
  rail: RailConfig,
  amountEur: number,
  rates: FxRates,
): TransferQuote {
  const safeAmount = Math.max(0, amountEur);
  const rawFee = safeAmount * rail.feePercent;
  const feeEur = Number(
    Math.min(rail.feeMaxEur, Math.max(rail.feeMinEur, rawFee)).toFixed(2),
  );
  const netEur = Number(Math.max(0, safeAmount - feeEur).toFixed(2));
  const rateEurPerUnit = rates[rail.sourceAsset] || 1;
  const sourceAmount = safeAmount / rateEurPerUnit;
  // Typical traditional wire/exchange spread comparison (1.6% + €4).
  const legacyBankFeeEur = Number((safeAmount * 0.016 + 4).toFixed(2));
  const savingsEur = Number(Math.max(0, legacyBankFeeEur - feeEur).toFixed(2));

  return {
    amountEur: safeAmount,
    feeEur,
    netEur,
    sourceAsset: rail.sourceAsset,
    sourceAmount,
    rateEurPerUnit,
    legacyBankFeeEur,
    savingsEur,
  };
}

export interface PersistedState {
  liveMode: boolean;
  balances: Balances;
  destinations: PayoutDestination[];
  history: TransferRecord[];
}

const DEFAULT_DESTINATIONS: PayoutDestination[] = [
  {
    id: 'dest-de-sepa',
    label: 'Euro Treasury (DE)',
    type: 'iban',
    address: 'DE89 3704 0044 0532 0130 00',
    recipient: 'Elena Novak',
    defaultRail: 'sepa_instant',
    countryOrNetwork: 'Germany · SEPA',
  },
  {
    id: 'dest-nl-iban',
    label: 'Amsterdam Ops (NL)',
    type: 'iban',
    address: 'NL91 ABNA 0417 1643 00',
    recipient: 'Nordic Vault B.V.',
    defaultRail: 'usdc_to_iban',
    countryOrNetwork: 'Netherlands · SEPA',
  },
  {
    id: 'dest-evm-cold',
    label: 'Cold Vault (Base L2)',
    type: 'wallet',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    recipient: 'Treasury Multisig',
    defaultRail: 'crypto_wallet',
    countryOrNetwork: 'EVM · L2 Low Gas',
  },
];

const DEFAULT_BALANCES: Balances = {
  EUR: 24500.0,
  USDC: 18420.0,
  BTC: 0.425,
  ETH: 4.85,
};

const DEFAULT_HISTORY: TransferRecord[] = [
  {
    id: 'tx-seed-1',
    timestamp: Date.now() - 1000 * 60 * 14,
    railId: 'usdc_to_iban',
    railLabel: 'USDC → IBAN',
    recipient: 'Elena Novak',
    destinationMasked: maskDestination('DE89370400440532013000', 'iban'),
    amountEur: 1200,
    sourceAmount: 1298.7,
    sourceAsset: 'USDC',
    feeEur: 1.44,
    netEur: 1198.56,
    liveMode: false,
    status: 'Settled',
    refCode: 'NPX-8841A',
  },
  {
    id: 'tx-seed-2',
    timestamp: Date.now() - 1000 * 60 * 52,
    railId: 'sepa_instant',
    railLabel: 'SEPA INSTANT',
    recipient: 'Nordic Vault B.V.',
    destinationMasked: maskDestination('NL91ABNA0417164300', 'iban'),
    amountEur: 850,
    sourceAmount: 850,
    sourceAsset: 'EUR',
    feeEur: 0.25,
    netEur: 849.75,
    liveMode: false,
    status: 'Settled',
    refCode: 'NPX-8819F',
  },
];

export function loadState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        liveMode: false,
        balances: {...DEFAULT_BALANCES},
        destinations: DEFAULT_DESTINATIONS.map((d) => ({...d})),
        history: DEFAULT_HISTORY.map((h) => ({...h})),
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      liveMode: Boolean(parsed.liveMode),
      balances: {
        EUR: Number(parsed.balances?.EUR ?? DEFAULT_BALANCES.EUR),
        USDC: Number(parsed.balances?.USDC ?? DEFAULT_BALANCES.USDC),
        BTC: Number(parsed.balances?.BTC ?? DEFAULT_BALANCES.BTC),
        ETH: Number(parsed.balances?.ETH ?? DEFAULT_BALANCES.ETH),
      },
      destinations:
        Array.isArray(parsed.destinations) && parsed.destinations.length > 0
          ? parsed.destinations
          : DEFAULT_DESTINATIONS.map((d) => ({...d})),
      history: Array.isArray(parsed.history)
        ? parsed.history
        : DEFAULT_HISTORY.map((h) => ({...h})),
    };
  } catch {
    return {
      liveMode: false,
      balances: {...DEFAULT_BALANCES},
      destinations: DEFAULT_DESTINATIONS.map((d) => ({...d})),
      history: DEFAULT_HISTORY.map((h) => ({...h})),
    };
  }
}

export function saveState(state: PersistedState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in sandboxed iframes.
  }
}

export function totalBalanceEur(balances: Balances, rates: FxRates): number {
  return (
    balances.EUR * rates.EUR +
    balances.USDC * rates.USDC +
    balances.BTC * rates.BTC +
    balances.ETH * rates.ETH
  );
}

export function formatEur(value: number): string {
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatAssetAmount(amount: number, asset: AssetSymbol): string {
  if (asset === 'EUR') return formatEur(amount);
  if (asset === 'USDC') {
    return `${amount.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} USDC`;
  }
  return `${amount.toFixed(asset === 'BTC' ? 5 : 4)} ${asset}`;
}

export function formatTimeAgo(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export function makeRefCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'NPX-';
  for (let i = 0; i < 5; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}
