import {lookupBankByIban, validateBic, validateCryptoWallet, validateIban} from './iban.ts';
import {validateStripeDestination} from './stripeService.ts';
import type {PayoutDestination, RailId} from './types.ts';

/**
 * Public visual & routing metadata for Easy Payout Destinations.
 * Strictly client-safe — no API keys or private secrets ever live here.
 */
export const EASY_PAYOUTS_BRAND = {
  appName: 'Easy Payouts',
  emerald: '#123B34',
  emeraldLight: '#1c5a4f',
  alabaster: '#F5F5EF',
  accent: '#10b981',
  deepLinkScheme: 'manus246749128210776',
  bundleId: 'space.manus.easypayouts.t246749128210776',
} as const;

export const MAX_SAVED_DESTINATIONS = 25;

export interface DestinationDraftInput {
  type: 'iban' | 'wallet' | 'stripe';
  label: string;
  recipient: string;
  address: string;
  bic?: string;
  defaultRail?: RailId;
  makeDefault?: boolean;
}

export interface DestinationBuildResult {
  ok: boolean;
  destination?: PayoutDestination;
  error?: string;
  bankName?: string;
}

function normalizeKey(type: 'iban' | 'wallet' | 'stripe', address: string): string {
  const cleaned = address.replace(/\s+/g, '');
  return type === 'wallet' && cleaned.startsWith('bc1') ? cleaned : cleaned.toUpperCase();
}

/**
 * Validates and builds a normalized PayoutDestination for SEPA/SWIFT IBAN,
 * EVM/BTC crypto wallets, or Stripe Connect accounts.
 */
export function buildEasyPayoutDestination(input: DestinationDraftInput): DestinationBuildResult {
  const rawAddress = input.address.trim();
  const rawRecipient = input.recipient.trim();
  const rawLabel = input.label.trim();

  if (input.type === 'iban') {
    const check = validateIban(rawAddress);
    if (!check.valid) {
      return {ok: false, error: check.message};
    }
    const bank = lookupBankByIban(check.normalized);
    const cleanBic = (input.bic || '').replace(/\s+/g, '').toUpperCase();
    if (cleanBic && !validateBic(cleanBic)) {
      return {ok: false, error: 'BIC / SWIFT must be 8 or 11 valid ISO 9362 characters.'};
    }
    const bic = cleanBic || bank.bic;
    const recipient = rawRecipient || rawLabel || `${check.countryCode} Beneficiary`;
    const label = (rawLabel || recipient).slice(0, 32);
    const defaultRail: RailId =
      input.defaultRail === 'swift_lowfee' ||
      input.defaultRail === 'usdc_to_iban' ||
      input.defaultRail === 'btc_to_iban' ||
      input.defaultRail === 'eth_to_iban'
        ? input.defaultRail
        : bank.sepaInstantReady
          ? 'sepa_instant'
          : 'swift_lowfee';
    return {
      ok: true,
      bankName: bank.bankName,
      destination: {
        id: `dest-iban-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        label,
        type: 'iban',
        address: check.formatted,
        recipient: recipient.slice(0, 80),
        defaultRail,
        countryOrNetwork: `${check.countryName} · ${bank.sepaInstantReady ? 'SEPA' : 'SWIFT'}`,
        bic,
        isDefault: Boolean(input.makeDefault),
      },
    };
  }

  if (input.type === 'stripe') {
    const check = validateStripeDestination(rawAddress);
    if (!check.valid) {
      return {ok: false, error: check.message};
    }
    const recipient = rawRecipient || check.normalized;
    const label = (rawLabel || `Stripe · ${check.normalized.split('@')[0]}`).slice(0, 32);
    return {
      ok: true,
      destination: {
        id: `dest-stripe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        label,
        type: 'stripe',
        address: check.normalized,
        recipient: recipient.slice(0, 80),
        defaultRail: 'stripe_connect',
        countryOrNetwork: 'Stripe Connect v2 · Global',
        email: check.kind === 'email' ? check.normalized : undefined,
        stripeAccountId: check.kind === 'account_id' ? check.normalized : undefined,
        isDefault: Boolean(input.makeDefault),
      },
    };
  }

  const check = validateCryptoWallet(rawAddress);
  if (!check.valid) {
    return {ok: false, error: check.message};
  }
  const recipient = rawRecipient || rawLabel || `${check.countryCode} Wallet`;
  const label = (rawLabel || recipient).slice(0, 32);
  return {
    ok: true,
    destination: {
      id: `dest-wal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      type: 'wallet',
      address: check.normalized,
      recipient: recipient.slice(0, 80),
      defaultRail: 'crypto_wallet',
      countryOrNetwork: check.countryName,
      isDefault: Boolean(input.makeDefault),
    },
  };
}

export function sortEasyDestinations(list: ReadonlyArray<PayoutDestination>): PayoutDestination[] {
  return [...list].sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
}

export function upsertEasyDestination(
  list: ReadonlyArray<PayoutDestination>,
  next: PayoutDestination,
): PayoutDestination[] {
  const key = normalizeKey(next.type, next.address);
  const filtered = list.filter((d) => !(d.type === next.type && normalizeKey(d.type, d.address) === key));
  const cleared = next.isDefault ? filtered.map((d) => ({...d, isDefault: false})) : filtered;
  return sortEasyDestinations([next, ...cleared]).slice(0, MAX_SAVED_DESTINATIONS);
}

export function setDefaultEasyDestination(
  list: ReadonlyArray<PayoutDestination>,
  id: string,
): PayoutDestination[] {
  return sortEasyDestinations(
    list.map((d) => ({
      ...d,
      isDefault: d.id === id,
    })),
  );
}

export function removeEasyDestination(
  list: ReadonlyArray<PayoutDestination>,
  id: string,
): PayoutDestination[] {
  return list.filter((d) => d.id !== id);
}

export function buildEasyPayoutDeepLink(dest: PayoutDestination, amountEur?: number): string {
  const params = new URLSearchParams({
    type: dest.type,
    rail: dest.defaultRail,
    label: dest.label,
    recipient: dest.recipient,
  });
  if (typeof amountEur === 'number' && Number.isFinite(amountEur) && amountEur > 0) {
    params.set('amount', amountEur.toFixed(2));
  }
  return `${EASY_PAYOUTS_BRAND.deepLinkScheme}://payout?${params.toString()}`;
}
