export type AssetSymbol = 'EUR' | 'USDC' | 'BTC' | 'ETH';

export type RailId =
  | 'sepa_instant'
  | 'swift_lowfee'
  | 'usdc_to_iban'
  | 'btc_to_iban'
  | 'eth_to_iban'
  | 'crypto_wallet'
  | 'crypto_swap'
  | 'rebalance'
  | 'batch_iban';

export type ChartTimeframe = '24H' | '7D' | '30D';
export type ThemeMode = 'obsidian' | 'champagne';
export type LayoutMode = 'deck' | 'compact';
export type ScheduleFrequency = 'weekly' | 'biweekly' | 'monthly';
export type FiatCurrency = 'EUR' | 'USD' | 'GBP';
export type Locale = 'en' | 'nl';

export interface FeeTierIdMap {
  economy: string;
  instant: string;
  priority: string;
}

export type FeeTierId = keyof FeeTierIdMap;

export interface FeeTierConfig {
  id: FeeTierId;
  label: string;
  shortLabel: string;
  feePercent: number;
  feeMinEur: number;
  feeMaxEur: number;
  eta: string;
}

export type CryptoNetworkId =
  | 'base'
  | 'arbitrum'
  | 'optimism'
  | 'polygon'
  | 'ethereum'
  | 'bitcoin';

export interface CryptoNetworkConfig {
  id: CryptoNetworkId;
  name: string;
  shortName: string;
  chainIdHex?: string;
  kind: 'evm' | 'btc';
  estimatedFeeEur: number;
  eta: string;
  accentColor: string;
}

export interface LinkedWallet {
  id: string;
  label: string;
  address: string;
  networkId: CryptoNetworkId;
  connectionType: 'eip1193' | 'verified';
  verifiedAt: number;
}

export interface RailConfig {
  id: RailId;
  label: string;
  shortLabel: string;
  destinationType: 'iban' | 'wallet';
  sourceAsset: AssetSymbol;
  targetCurrency: 'EUR' | 'USDC' | 'BTC' | 'ETH';
  feePercent: number;
  feeMinEur: number;
  feeMaxEur: number;
  eta: string;
  accentColor: string;
  beaconIndex: number;
}

export interface PayoutDestination {
  id: string;
  label: string;
  type: 'iban' | 'wallet';
  address: string;
  recipient: string;
  defaultRail: RailId;
  countryOrNetwork: string;
  bic?: string;
}

export interface TransferRecord {
  id: string;
  timestamp: number;
  railId: RailId;
  railLabel: string;
  recipient: string;
  destinationMasked: string;
  amountEur: number;
  sourceAmount: number;
  sourceAsset: AssetSymbol;
  targetAsset?: AssetSymbol;
  targetAmount?: number;
  feeEur: number;
  netEur: number;
  liveMode: boolean;
  status:
    | 'Settled'
    | 'Authorized'
    | 'Queued'
    | 'Swept'
    | 'Swapped'
    | 'Rebalanced'
    | 'Scheduled'
    | 'Batch'
    | 'TaxReserve';
  targetCurrency?: FiatCurrency;
  refCode: string;
  feeTierLabel?: string;
  bic?: string;
  bankName?: string;
  remittanceRef?: string;
  networkLabel?: string;
  integrityHash?: string;
  isoXmlPayload?: string;
  isAutoSweep?: boolean;
}

export type LedgerFilter =
  | 'all'
  | 'iban'
  | 'crypto'
  | 'authorized'
  | 'sweep'
  | 'swap'
  | 'payroll';

export interface ScheduledPayment {
  id: string;
  label: string;
  recipient: string;
  iban: string;
  bic: string;
  amountEur: number;
  frequency: ScheduleFrequency;
  remittanceRef: string;
  nextDueAt: number;
  enabled: boolean;
  lastRunAt?: number;
}

export interface BatchPayoutRow {
  rowNumber: number;
  recipient: string;
  iban: string;
  bic: string;
  amountEur: number;
  reference: string;
  valid: boolean;
  error?: string;
  bankName?: string;
}

export interface SweepRule {
  id: string;
  label: string;
  sourceAsset: Exclude<AssetSymbol, 'EUR'>;
  thresholdEur: number;
  sweepPercent: number;
  targetDestinationId: string;
  targetIban: string;
  targetRecipient: string;
  enabled: boolean;
  autoTrigger: boolean;
  lastTriggeredAt?: number;
}

export interface PriceAlertConfig {
  enabled: boolean;
  targetEur: number;
  triggeredAt?: number;
}

export interface TradingSignal {
  asset: Exclude<AssetSymbol, 'EUR'>;
  timeframe: ChartTimeframe;
  priceEur: number;
  changePct: number;
  change24hPct: number;
  rsi14: number;
  trend: 'Bullish' | 'Neutral' | 'Sweep Ready';
  recommendation: string;
  series: number[];
  source: 'CoinGecko Live' | 'Reference Feed';
}

export interface FxRates {
  EUR: number;
  USDC: number;
  BTC: number;
  ETH: number;
  eurToUsd: number;
  eurToGbp: number;
  source: 'CoinGecko Live' | 'Reference Feed';
  updatedAt: number;
}

export interface Balances {
  EUR: number;
  USDC: number;
  BTC: number;
  ETH: number;
}

export interface TreasuryBalances {
  USD: number;
  GBP: number;
}
