import type {
  AssetSymbol,
  Balances,
  ChartTimeframe,
  CryptoNetworkId,
  FeeTierConfig,
  FeeTierId,
  FiatCurrency,
  FraudGuardEvent,
  FxRates,
  LayoutMode,
  LinkedWallet,
  Locale,
  PayoutDestination,
  PriceAlertConfig,
  RailConfig,
  RailId,
  ScheduledPayment,
  ScheduleFrequency,
  StandingOrderExecution,
  SweepRule,
  ThemeMode,
  TransferRecord,
  TreasuryBalances,
} from './types.ts';
import {maskDestination} from './iban.ts';
import {getCryptoNetwork} from './wallets.ts';

const STORAGE_KEY = 'neuralpay_xr_state_v3';

export const FEE_TIERS: FeeTierConfig[] = [
  {
    id: 'economy',
    label: 'Economy Batch (0.05% · max €0.15)',
    shortLabel: 'ECONOMY',
    feePercent: 0.0005,
    feeMinEur: 0,
    feeMaxEur: 0.15,
    eta: 'Next business day · SEPA Batch',
  },
  {
    id: 'instant',
    label: 'SEPA Instant (0.10% · max €0.25)',
    shortLabel: 'INSTANT',
    feePercent: 0.001,
    feeMinEur: 0,
    feeMaxEur: 0.25,
    eta: '~10 sec · 24/7 Rail',
  },
  {
    id: 'priority',
    label: 'Priority Express (0.18% · max €3.50)',
    shortLabel: 'PRIORITY',
    feePercent: 0.0018,
    feeMinEur: 0.5,
    feeMaxEur: 3.5,
    eta: 'Immediate · ISO 20022 Priority',
  },
];

export function getFeeTier(id: FeeTierId): FeeTierConfig {
  return FEE_TIERS.find((t) => t.id === id) ?? FEE_TIERS[1];
}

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
    label: 'Instant Crypto Payout',
    shortLabel: 'CRYPTO WALLET',
    destinationType: 'wallet',
    sourceAsset: 'USDC',
    targetCurrency: 'USDC',
    feePercent: 0.0005,
    feeMinEur: 0.02,
    feeMaxEur: 0.95,
    eta: '~3 sec · Low-Gas L2',
    accentColor: '#22d3ee',
    beaconIndex: 1,
  },
  {
    id: 'stripe_connect',
    label: 'Stripe Connect (v2)',
    shortLabel: 'STRIPE CONNECT',
    destinationType: 'stripe',
    sourceAsset: 'EUR',
    targetCurrency: 'EUR',
    feePercent: 0.015,
    feeMinEur: 0.25,
    feeMaxEur: 12.3,
    eta: 'Instant · Direct Charge / Connect',
    accentColor: '#635bff',
    beaconIndex: 0,
  },
];

export function getRail(id: RailId): RailConfig {
  return RAILS.find((r) => r.id === id) ?? RAILS[0];
}

export interface TransferQuote {
  amountEur: number;
  feeEur: number;
  networkFeeEur: number;
  netEur: number;
  sourceAsset: AssetSymbol;
  sourceAmount: number;
  rateEurPerUnit: number;
  legacyBankFeeEur: number;
  savingsEur: number;
  effectiveFeePercent: number;
  etaLabel: string;
}

export function computeQuote(
  rail: RailConfig,
  amountEur: number,
  rates: FxRates,
  feeTierId: FeeTierId = 'instant',
  cryptoNetworkId: CryptoNetworkId = 'base',
): TransferQuote {
  const safeAmount = Math.max(0, amountEur);
  let feeEur = 0;
  let networkFeeEur = 0;
  let effectiveFeePercent = rail.feePercent;
  let etaLabel = rail.eta;

  if (rail.destinationType === 'iban') {
    const tier = getFeeTier(feeTierId);
    // For crypto-to-IBAN bridges, add a transparent 0.04% FX spread on top of tier fee.
    const fxSpread = rail.sourceAsset === 'EUR' ? 0 : 0.0004;
    effectiveFeePercent = tier.feePercent + fxSpread;
    const rawFee = safeAmount * effectiveFeePercent;
    const maxCap = rail.sourceAsset === 'EUR' ? tier.feeMaxEur : tier.feeMaxEur + 1.5;
    feeEur = Number(Math.min(maxCap, Math.max(tier.feeMinEur, rawFee)).toFixed(2));
    etaLabel = tier.eta;
  } else if (rail.destinationType === 'stripe') {
    // Mirrors the Stripe Connect sample capped application fee (123 minor units) + processing tier
    effectiveFeePercent = rail.feePercent;
    feeEur = Number(
      Math.min(rail.feeMaxEur, Math.max(rail.feeMinEur, safeAmount * rail.feePercent)).toFixed(2),
    );
    etaLabel = rail.eta;
  } else {
    const net = getCryptoNetwork(cryptoNetworkId);
    networkFeeEur = net.estimatedFeeEur;
    const protocolFee = Math.min(0.45, safeAmount * 0.0004);
    feeEur = Number((protocolFee + networkFeeEur).toFixed(2));
    effectiveFeePercent = safeAmount > 0 ? feeEur / safeAmount : 0;
    etaLabel = net.eta;
  }

  const netEur = Number(Math.max(0, safeAmount - feeEur).toFixed(2));
  const rateEurPerUnit = rates[rail.sourceAsset] || 1;
  const sourceAmount = safeAmount / rateEurPerUnit;
  const legacyBankFeeEur = Number((safeAmount * 0.016 + 4).toFixed(2));
  const savingsEur = Number(Math.max(0, legacyBankFeeEur - feeEur).toFixed(2));

  return {
    amountEur: safeAmount,
    feeEur,
    networkFeeEur,
    netEur,
    sourceAsset: rail.sourceAsset,
    sourceAmount,
    rateEurPerUnit,
    legacyBankFeeEur,
    savingsEur,
    effectiveFeePercent,
    etaLabel,
  };
}

export interface PersistedState {
  liveMode: boolean;
  theme: ThemeMode;
  locale: Locale;
  layoutMode: LayoutMode;
  chartTimeframe: ChartTimeframe;
  autoSweepMasterEnabled: boolean;
  dailyCapEur: number;
  taxReserveEnabled: boolean;
  taxReservePct: number;
  taxReserveEur: number;
  autoRebalanceEnabled: boolean;
  autoRebalancePresetId: string;
  lastAutoRebalanceAt?: number;
  stripeEmail: string;
  stripeAccountId?: string;
  pinHash?: string;
  pinSalt?: string;
  priceAlerts: Record<Exclude<AssetSymbol, 'EUR'>, PriceAlertConfig>;
  balances: Balances;
  treasuryBalances: TreasuryBalances;
  destinations: PayoutDestination[];
  linkedWallets: LinkedWallet[];
  sweepRules: SweepRule[];
  scheduledPayments: ScheduledPayment[];
  standingOrderExecutions: StandingOrderExecution[];
  history: TransferRecord[];
  auditLog: FraudGuardEvent[];
}

export interface SwapQuote {
  fromAsset: AssetSymbol;
  toAsset: AssetSymbol;
  amountEur: number;
  fromAmount: number;
  toAmount: number;
  feeEur: number;
  netEur: number;
  rateFromTo: number;
}

export interface RebalancePreset {
  id: string;
  label: string;
  weights: Record<AssetSymbol, number>; // sum = 1
}

export const REBALANCE_PRESETS: RebalancePreset[] = [
  {
    id: 'balanced',
    label: 'Balanced (40/30/20/10)',
    weights: {EUR: 0.4, USDC: 0.3, BTC: 0.2, ETH: 0.1},
  },
  {
    id: 'yield_stable',
    label: 'Stable Yield (30/50/15/5)',
    weights: {EUR: 0.3, USDC: 0.5, BTC: 0.15, ETH: 0.05},
  },
  {
    id: 'growth',
    label: 'Growth Crypto (15/20/40/25)',
    weights: {EUR: 0.15, USDC: 0.2, BTC: 0.4, ETH: 0.25},
  },
];

export function computeSwapQuote(
  fromAsset: AssetSymbol,
  toAsset: AssetSymbol,
  amountEur: number,
  rates: FxRates,
): SwapQuote {
  const safeEur = Math.max(0, amountEur);
  const feePct = fromAsset === toAsset ? 0 : 0.0008;
  const feeEur = Number((safeEur * feePct).toFixed(2));
  const netEur = Number(Math.max(0, safeEur - feeEur).toFixed(2));
  const fromRate = rates[fromAsset] || 1;
  const toRate = rates[toAsset] || 1;
  return {
    fromAsset,
    toAsset,
    amountEur: safeEur,
    fromAmount: safeEur / fromRate,
    toAmount: netEur / toRate,
    feeEur,
    netEur,
    rateFromTo: fromRate / toRate,
  };
}

export function computeRebalancePlan(
  balances: Balances,
  rates: FxRates,
  weights: Record<AssetSymbol, number>,
): {deltasEur: Record<AssetSymbol, number>; totalEur: number; turnoverEur: number} {
  const totalEur = totalBalanceEur(balances, rates);
  const keys: AssetSymbol[] = ['EUR', 'USDC', 'BTC', 'ETH'];
  const deltasEur: Record<AssetSymbol, number> = {EUR: 0, USDC: 0, BTC: 0, ETH: 0};
  let posSum = 0;
  keys.forEach((k) => {
    const current = balances[k] * rates[k];
    const target = totalEur * weights[k];
    const diff = Number((target - current).toFixed(2));
    deltasEur[k] = diff;
    if (diff > 0) posSum += diff;
  });
  return {deltasEur, totalEur, turnoverEur: Number(posSum.toFixed(2))};
}

const DEFAULT_PRICE_ALERTS: Record<Exclude<AssetSymbol, 'EUR'>, PriceAlertConfig> = {
  BTC: {enabled: true, targetEur: 90500},
  ETH: {enabled: true, targetEur: 3250},
  USDC: {enabled: false, targetEur: 0.935},
};

export const FREQUENCY_LABELS: Record<ScheduleFrequency, string> = {
  weekly: 'Weekly',
  biweekly: 'Bi-Weekly',
  monthly: 'Monthly',
};

export function advanceScheduleTimestamp(
  fromMs: number,
  freq: ScheduleFrequency,
  dayOfMonth?: number,
): number {
  const dayMs = 24 * 60 * 60 * 1000;
  if (freq === 'weekly') return fromMs + 7 * dayMs;
  if (freq === 'biweekly') return fromMs + 14 * dayMs;
  if (typeof dayOfMonth === 'number' && Number.isFinite(dayOfMonth)) {
    const safeDay = Math.min(28, Math.max(1, Math.round(dayOfMonth)));
    const next = new Date(fromMs);
    next.setMonth(next.getMonth() + 1, safeDay);
    next.setHours(9, 0, 0, 0);
    return next.getTime();
  }
  return fromMs + 30 * dayMs;
}

export function computeDailyOutgoingEur(history: ReadonlyArray<TransferRecord>): number {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const cutoff = startOfDay.getTime();
  let sum = 0;
  for (const tx of history) {
    if (tx.timestamp < cutoff) continue;
    // Internal swaps, rebalances & incoming credits don't leave the vault; only outbound payouts count.
    if (tx.status === 'Swapped' || tx.status === 'Rebalanced') continue;
    if (
      tx.id.startsWith('tx-dep-') ||
      tx.id.startsWith('tx-in-') ||
      tx.railLabel.includes('DEPOSIT') ||
      tx.railLabel.startsWith('IBAN IN')
    ) {
      continue;
    }
    sum += tx.amountEur;
  }
  return Number(sum.toFixed(2));
}

const DEFAULT_SCHEDULED_PAYMENTS: ScheduledPayment[] = [
  {
    id: 'sched-payroll-fr',
    label: 'Paris Payroll',
    recipient: 'Atelier Lumiere SAS',
    iban: 'FR76 3000 6000 0112 3456 7890 189',
    bic: 'AGRIFRPPXXX',
    amountEur: 1250,
    frequency: 'monthly',
    rail: 'sepa_instant',
    currency: 'EUR',
    dayOfMonth: 1,
    remittanceRef: 'PAYROLL-MONTHLY',
    nextDueAt: Date.now() - 1000 * 60 * 5, // Ready to test immediately
    enabled: true,
    lastValidationStatus: 'verified',
    lastValidationNote: 'ISO 13616 / 9362 OK',
    executionCount: 0,
  },
  {
    id: 'sched-swift-gb',
    label: 'London Clearing',
    recipient: 'Thames Clearing Ltd',
    iban: 'GB29 NWBK 6016 1331 9268 19',
    bic: 'NWBKGB2LXXX',
    amountEur: 640,
    frequency: 'monthly',
    rail: 'swift',
    currency: 'GBP',
    dayOfMonth: 15,
    remittanceRef: 'SWIFT-MONTHLY-GBP',
    nextDueAt: Date.now() + 1000 * 60 * 60 * 24 * 12,
    enabled: true,
    lastValidationStatus: 'verified',
    lastValidationNote: 'SWIFT BIC verified',
    executionCount: 0,
  },
  {
    id: 'sched-invoice-nl',
    label: 'Infra Retainer',
    recipient: 'Nordic Vault B.V.',
    iban: 'NL91 ABNA 0417 1643 00',
    bic: 'ABNANL2AXXX',
    amountEur: 480,
    frequency: 'biweekly',
    rail: 'sepa_credit',
    currency: 'EUR',
    remittanceRef: 'INV-RETAINER',
    nextDueAt: Date.now() + 1000 * 60 * 60 * 48,
    enabled: true,
    lastValidationStatus: 'verified',
    lastValidationNote: 'SEPA Credit ready',
    executionCount: 0,
  },
];

const DEFAULT_SWEEP_RULES: SweepRule[] = [
  {
    id: 'sweep-usdc-de',
    label: 'USDC Excess → DE IBAN',
    sourceAsset: 'USDC',
    thresholdEur: 12000,
    sweepPercent: 15,
    targetDestinationId: 'dest-de-sepa',
    targetIban: 'DE89 3704 0044 0532 0130 00',
    targetRecipient: 'Elena Novak',
    enabled: true,
    autoTrigger: true,
  },
  {
    id: 'sweep-btc-nl',
    label: 'BTC Gains → NL IBAN',
    sourceAsset: 'BTC',
    thresholdEur: 30000,
    sweepPercent: 10,
    targetDestinationId: 'dest-nl-iban',
    targetIban: 'NL91 ABNA 0417 1643 00',
    targetRecipient: 'Nordic Vault B.V.',
    enabled: true,
    autoTrigger: true,
  },
];

const DEFAULT_DESTINATIONS: PayoutDestination[] = [
  {
    id: 'dest-de-sepa',
    label: 'Euro Treasury (DE)',
    type: 'iban',
    address: 'DE89 3704 0044 0532 0130 00',
    recipient: 'Elena Novak',
    defaultRail: 'sepa_instant',
    countryOrNetwork: 'Germany · SEPA',
    bic: 'COBADEFFXXX',
  },
  {
    id: 'dest-nl-iban',
    label: 'Amsterdam Ops (NL)',
    type: 'iban',
    address: 'NL91 ABNA 0417 1643 00',
    recipient: 'Nordic Vault B.V.',
    defaultRail: 'usdc_to_iban',
    countryOrNetwork: 'Netherlands · SEPA',
    bic: 'ABNANL2AXXX',
  },
  {
    id: 'dest-fr-iban',
    label: 'Paris Payroll (FR)',
    type: 'iban',
    address: 'FR76 3000 6000 0112 3456 7890 189',
    recipient: 'Atelier Lumiere SAS',
    defaultRail: 'sepa_instant',
    countryOrNetwork: 'France · SEPA',
    bic: 'AGRIFRPPXXX',
  },
  {
    id: 'dest-gb-iban',
    label: 'London Treasury (GBP)',
    type: 'iban',
    address: 'GB29 NWBK 6016 1331 9268 19',
    recipient: 'Thames Clearing Ltd',
    defaultRail: 'swift_lowfee',
    countryOrNetwork: 'UK · GBP IBAN',
    bic: 'NWBKGB2LXXX',
  },
  {
    id: 'dest-usd-iban',
    label: 'Global USD Desk',
    type: 'iban',
    address: 'DE44 5001 0517 5407 3249 31',
    recipient: 'Meridian USD Treasury',
    defaultRail: 'swift_lowfee',
    countryOrNetwork: 'INTL · USD IBAN',
    bic: 'DEUTDEFFXXX',
  },
  {
    id: 'dest-stripe-joey',
    label: 'Stripe Connect (Joey)',
    type: 'stripe',
    address: 'joeyaleskantelt1@gmail.com',
    recipient: 'joeyaleskantelt1@gmail.com',
    defaultRail: 'stripe_connect',
    countryOrNetwork: 'Stripe Connect v2 · Global',
    email: 'joeyaleskantelt1@gmail.com',
  },
];

const DEFAULT_WALLETS: LinkedWallet[] = [
  {
    id: 'wal-base-1',
    label: 'Treasury Multisig',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    networkId: 'base',
    connectionType: 'verified',
    verifiedAt: Date.now() - 1000 * 60 * 60 * 24,
  },
  {
    id: 'wal-btc-1',
    label: 'BTC Cold Payout',
    address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
    networkId: 'bitcoin',
    connectionType: 'verified',
    verifiedAt: Date.now() - 1000 * 60 * 60 * 12,
  },
];

const DEFAULT_BALANCES: Balances = {
  EUR: 24500.0,
  USDC: 18420.0,
  BTC: 0.425,
  ETH: 4.85,
};

const DEFAULT_TREASURY_BALANCES: TreasuryBalances = {
  USD: 8450.0,
  GBP: 4200.0,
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
    feeEur: 1.68,
    netEur: 1198.32,
    liveMode: false,
    status: 'Settled',
    refCode: 'NPX-8841A',
    feeTierLabel: 'INSTANT',
    bic: 'COBADEFFXXX',
    bankName: 'Commerzbank AG',
  },
  {
    id: 'tx-seed-2',
    timestamp: Date.now() - 1000 * 60 * 52,
    railId: 'crypto_wallet',
    railLabel: 'CRYPTO WALLET',
    recipient: 'Treasury Multisig',
    destinationMasked: maskDestination(
      '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
      'wallet',
    ),
    amountEur: 500,
    sourceAmount: 541.13,
    sourceAsset: 'USDC',
    feeEur: 0.22,
    netEur: 499.78,
    liveMode: false,
    status: 'Settled',
    refCode: 'NPX-8819F',
    networkLabel: 'BASE L2',
  },
];

export function loadState(): PersistedState {
  const defaultState = (): PersistedState => ({
    liveMode: false,
    theme: 'daylight',
    locale: 'en',
    layoutMode: 'deck',
    chartTimeframe: '7D',
    autoSweepMasterEnabled: true,
    dailyCapEur: 15000,
    taxReserveEnabled: true,
    taxReservePct: 21,
    taxReserveEur: 2450,
    autoRebalanceEnabled: false,
    autoRebalancePresetId: REBALANCE_PRESETS[0].id,
    stripeEmail: 'joeyaleskantelt1@gmail.com',
    priceAlerts: {
      BTC: {...DEFAULT_PRICE_ALERTS.BTC},
      ETH: {...DEFAULT_PRICE_ALERTS.ETH},
      USDC: {...DEFAULT_PRICE_ALERTS.USDC},
    },
    balances: {...DEFAULT_BALANCES},
    treasuryBalances: {...DEFAULT_TREASURY_BALANCES},
    destinations: DEFAULT_DESTINATIONS.map((d) => ({...d})),
    linkedWallets: DEFAULT_WALLETS.map((w) => ({...w})),
    sweepRules: DEFAULT_SWEEP_RULES.map((s) => ({...s})),
    scheduledPayments: DEFAULT_SCHEDULED_PAYMENTS.map((s) => ({...s})),
    standingOrderExecutions: [],
    history: DEFAULT_HISTORY.map((h) => ({...h})),
    auditLog: [],
  });
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const rawRules =
      Array.isArray(parsed.sweepRules)
        ? parsed.sweepRules
        : DEFAULT_SWEEP_RULES.map((s) => ({...s}));
    const sweepRules = rawRules.map((r) => ({
      ...r,
      autoTrigger: typeof r.autoTrigger === 'boolean' ? r.autoTrigger : true,
    }));
    const theme: ThemeMode =
      parsed.theme === 'champagne' || parsed.theme === 'daylight' ? parsed.theme : 'obsidian';
    const locale: Locale = parsed.locale === 'nl' ? 'nl' : 'en';
    const layoutMode: LayoutMode = parsed.layoutMode === 'compact' ? 'compact' : 'deck';
    const chartTimeframe: ChartTimeframe =
      parsed.chartTimeframe === '24H' || parsed.chartTimeframe === '30D'
        ? parsed.chartTimeframe
        : '7D';
    const dailyCapEur =
      typeof parsed.dailyCapEur === 'number' && Number.isFinite(parsed.dailyCapEur)
        ? Math.min(100000, Math.max(1000, parsed.dailyCapEur))
        : 15000;
    const taxReservePct =
      typeof parsed.taxReservePct === 'number' && Number.isFinite(parsed.taxReservePct)
        ? Math.min(40, Math.max(5, parsed.taxReservePct))
        : 21;
    const taxReserveEur =
      typeof parsed.taxReserveEur === 'number' && Number.isFinite(parsed.taxReserveEur)
        ? Math.max(0, parsed.taxReserveEur)
        : 2450;
    return {
      liveMode: Boolean(parsed.liveMode),
      theme,
      locale,
      layoutMode,
      chartTimeframe,
      autoSweepMasterEnabled:
        typeof parsed.autoSweepMasterEnabled === 'boolean'
          ? parsed.autoSweepMasterEnabled
          : true,
      dailyCapEur,
      taxReserveEnabled:
        typeof parsed.taxReserveEnabled === 'boolean' ? parsed.taxReserveEnabled : true,
      taxReservePct,
      taxReserveEur,
      autoRebalanceEnabled: Boolean(parsed.autoRebalanceEnabled),
      autoRebalancePresetId:
        typeof parsed.autoRebalancePresetId === 'string'
          ? parsed.autoRebalancePresetId
          : REBALANCE_PRESETS[0].id,
      lastAutoRebalanceAt:
        typeof parsed.lastAutoRebalanceAt === 'number'
          ? parsed.lastAutoRebalanceAt
          : undefined,
      stripeEmail:
        typeof parsed.stripeEmail === 'string' && parsed.stripeEmail.trim()
          ? parsed.stripeEmail.trim()
          : 'joeyaleskantelt1@gmail.com',
      stripeAccountId:
        typeof parsed.stripeAccountId === 'string' && /^acct_\w+$/.test(parsed.stripeAccountId)
          ? parsed.stripeAccountId
          : undefined,
      pinHash: typeof parsed.pinHash === 'string' ? parsed.pinHash : undefined,
      pinSalt: typeof parsed.pinSalt === 'string' ? parsed.pinSalt : undefined,
      priceAlerts: {
        BTC: parsed.priceAlerts?.BTC ?? {...DEFAULT_PRICE_ALERTS.BTC},
        ETH: parsed.priceAlerts?.ETH ?? {...DEFAULT_PRICE_ALERTS.ETH},
        USDC: parsed.priceAlerts?.USDC ?? {...DEFAULT_PRICE_ALERTS.USDC},
      },
      balances: {
        EUR: Number(parsed.balances?.EUR ?? DEFAULT_BALANCES.EUR),
        USDC: Number(parsed.balances?.USDC ?? DEFAULT_BALANCES.USDC),
        BTC: Number(parsed.balances?.BTC ?? DEFAULT_BALANCES.BTC),
        ETH: Number(parsed.balances?.ETH ?? DEFAULT_BALANCES.ETH),
      },
      treasuryBalances: {
        USD: Number(parsed.treasuryBalances?.USD ?? DEFAULT_TREASURY_BALANCES.USD),
        GBP: Number(parsed.treasuryBalances?.GBP ?? DEFAULT_TREASURY_BALANCES.GBP),
      },
      destinations: (() => {
        const list =
          Array.isArray(parsed.destinations) && parsed.destinations.length > 0
            ? [...parsed.destinations]
            : DEFAULT_DESTINATIONS.map((d) => ({...d}));
        if (!list.some((d) => d.type === 'stripe' || d.id === 'dest-stripe-joey')) {
          const defaultStripe = DEFAULT_DESTINATIONS.find((d) => d.id === 'dest-stripe-joey');
          if (defaultStripe) list.push({...defaultStripe});
        }
        return list;
      })(),
      linkedWallets: Array.isArray(parsed.linkedWallets)
        ? parsed.linkedWallets
        : DEFAULT_WALLETS.map((w) => ({...w})),
      sweepRules,
      scheduledPayments: Array.isArray(parsed.scheduledPayments)
        ? parsed.scheduledPayments
        : DEFAULT_SCHEDULED_PAYMENTS.map((s) => ({...s})),
      standingOrderExecutions: Array.isArray(parsed.standingOrderExecutions)
        ? parsed.standingOrderExecutions.slice(0, 100)
        : [],
      history: Array.isArray(parsed.history)
        ? parsed.history
        : DEFAULT_HISTORY.map((h) => ({...h})),
      auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(0, 100) : [],
    };
  } catch {
    return defaultState();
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

export function totalTreasuryEur(
  balances: Balances,
  treasury: TreasuryBalances,
  rates: FxRates,
): number {
  const usdEur = rates.eurToUsd > 0 ? treasury.USD / rates.eurToUsd : 0;
  const gbpEur = rates.eurToGbp > 0 ? treasury.GBP / rates.eurToGbp : 0;
  return totalBalanceEur(balances, rates) + usdEur + gbpEur;
}

export function formatEur(value: number): string {
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatFiat(value: number, currency: FiatCurrency): string {
  const locale = currency === 'EUR' ? 'en-IE' : currency === 'GBP' ? 'en-GB' : 'en-US';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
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
  const buf = new Uint8Array(5);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < 5; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  let out = 'NPX-';
  for (let i = 0; i < 5; i++) {
    out += chars[buf[i] % chars.length];
  }
  return out;
}
