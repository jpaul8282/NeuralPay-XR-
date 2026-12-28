import type {Locale} from './types.ts';

export interface UiStrings {
  vaultTitle: string;
  payoutTitle: string;
  ledgerTitle: string;
  tabVault: string;
  tabSignals: string;
  tabSwap: string;
  tabSweeps: string;
  tabDest: string;
  compact: string;
  deckView: string;
  reset: string;
  audio: string;
  totalLiquidity: string;
  dailyCap: string;
  liveSignals: string;
  monteCarlo: string;
  runMonteCarlo: string;
  backtestOverlay: string;
  autoSweeps: string;
  payroll: string;
  addSchedule: string;
  runDueNow: string;
  batchCsv: string;
  single: string;
  live: string;
  transferAmount: string;
  debitRate: string;
  lowTotalFee: string;
  estArrival: string;
  recipientReceives: string;
  sendToIban: string;
  authorizeLiveIban: string;
  instantCryptoPayout: string;
  exportCsv: string;
  exportXml: string;
  refreshFx: string;
  clear: string;
  spotFxFeed: string;
  taxReserve: string;
  autoRebalance: string;
  runRebalanceNow: string;
  splitFromEur: string;
  release: string;
  multiCurrencyTreasury: string;
  langToggleLabel: string;
}

const EN: UiStrings = {
  vaultTitle: 'NeuralPay Vault',
  payoutTitle: 'Payout Destination',
  ledgerTitle: 'Live Ledger',
  tabVault: 'Vault',
  tabSignals: 'Signals',
  tabSwap: 'Swap',
  tabSweeps: 'Sweeps',
  tabDest: 'Dest.',
  compact: 'Compact',
  deckView: 'Deck View',
  reset: 'Reset',
  audio: 'Audio',
  totalLiquidity: 'TOTAL LIQUIDITY (EUR EQ.)',
  dailyCap: 'DAILY TRANSFER CAP',
  liveSignals: 'Live Signals',
  monteCarlo: 'Monte Carlo',
  runMonteCarlo: 'Run Monte Carlo',
  backtestOverlay: 'Backtest Overlay',
  autoSweeps: 'Auto-Sweeps',
  payroll: 'Payroll',
  addSchedule: '+ Add Schedule',
  runDueNow: 'Run Due Now',
  batchCsv: 'Batch CSV',
  single: 'Single',
  live: 'Live',
  transferAmount: 'TRANSFER AMOUNT',
  debitRate: 'Debit / Rate',
  lowTotalFee: 'Low Total Fee',
  estArrival: 'Est. Arrival',
  recipientReceives: 'Recipient Receives',
  sendToIban: 'Send to IBAN',
  authorizeLiveIban: 'Authorize Live IBAN Transfer',
  instantCryptoPayout: 'Instant Crypto Payout',
  exportCsv: 'Export CSV',
  exportXml: 'Export XML',
  refreshFx: 'Refresh FX & Signals',
  clear: 'Clear',
  spotFxFeed: 'SPOT FX FEED',
  taxReserve: 'TAX RESERVE SPLIT',
  autoRebalance: 'AUTO-REBALANCE',
  runRebalanceNow: 'Rebalance Now',
  splitFromEur: 'Split €1,000',
  release: 'Release',
  multiCurrencyTreasury: 'MULTI-CURRENCY TREASURY',
  langToggleLabel: 'NL',
};

const NL: UiStrings = {
  vaultTitle: 'NeuralPay Kluis',
  payoutTitle: 'Uitbetalingsdoel',
  ledgerTitle: 'Live Grootboek',
  tabVault: 'Kluis',
  tabSignals: 'Signalen',
  tabSwap: 'Wissel',
  tabSweeps: 'Sweeps',
  tabDest: 'Doel.',
  compact: 'Compact',
  deckView: 'Volledig',
  reset: 'Herstel',
  audio: 'Audio',
  totalLiquidity: 'TOTALE LIQUIDITEIT (EUR)',
  dailyCap: 'DAGELIJKSE LIMIET',
  liveSignals: 'Live Signalen',
  monteCarlo: 'Monte Carlo',
  runMonteCarlo: 'Start Monte Carlo',
  backtestOverlay: 'Backtest Overlay',
  autoSweeps: 'Auto-Sweeps',
  payroll: 'Loonlijst',
  addSchedule: '+ Schema',
  runDueNow: 'Nu Uitvoeren',
  batchCsv: 'Batch CSV',
  single: 'Enkel',
  live: 'Live',
  transferAmount: 'BEDRAG',
  debitRate: 'Afschrijving / Koers',
  lowTotalFee: 'Lage Kosten',
  estArrival: 'Verwachte Tijd',
  recipientReceives: 'Ontvanger Ontvangt',
  sendToIban: 'Verstuur naar IBAN',
  authorizeLiveIban: 'Autoriseer Live IBAN',
  instantCryptoPayout: 'Directe Crypto Uitbetaling',
  exportCsv: 'Exporteer CSV',
  exportXml: 'Exporteer XML',
  refreshFx: 'Ververs FX & Signalen',
  clear: 'Wis',
  spotFxFeed: 'SPOT FX KOERSEN',
  taxReserve: 'BELASTINGRESERVE',
  autoRebalance: 'AUTO-HERBALANCEREN',
  runRebalanceNow: 'Nu Herbalanceren',
  splitFromEur: 'Reserveer €1.000',
  release: 'Vrijgeven',
  multiCurrencyTreasury: 'MULTI-VALUTA TREASURY',
  langToggleLabel: 'EN',
};

export function getStrings(locale: Locale): UiStrings {
  return locale === 'nl' ? NL : EN;
}
