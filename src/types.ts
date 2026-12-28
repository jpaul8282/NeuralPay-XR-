export type AssetSymbol = 'EUR' | 'USDC' | 'BTC' | 'ETH';

export type RailId =
  | 'sepa_instant'
  | 'swift_lowfee'
  | 'usdc_to_iban'
  | 'btc_to_iban'
  | 'eth_to_iban'
  | 'crypto_wallet';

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
  feeEur: number;
  netEur: number;
  liveMode: boolean;
  status: 'Settled' | 'Queued';
  refCode: string;
}

export interface FxRates {
  EUR: number;
  USDC: number;
  BTC: number;
  ETH: number;
  source: 'CoinGecko Live' | 'Reference Feed';
  updatedAt: number;
}

export interface Balances {
  EUR: number;
  USDC: number;
  BTC: number;
  ETH: number;
}
