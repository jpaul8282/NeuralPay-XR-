/**
 * Browser client for NeuralPay XR's backend SEPA & SWIFT IBAN payout gateway (/api/payouts/*).
 * Zero secrets live in client code; all upstream provider keys remain server-side in process.env.
 */

import type {FiatCurrency, GatewayPayoutStatus} from './types.ts';

export type GatewayRail = 'sepa_instant' | 'sepa_credit' | 'swift';

export interface IbanGatewayStatus {
  reachable: boolean;
  gatewayMode: 'sandbox' | 'live' | 'offline';
  supportedRails: GatewayRail[];
  trackedCount: number;
}

export interface GatewayValidationResponse {
  ok: boolean;
  valid: boolean;
  error?: string;
  ibanFormatted?: string;
  destinationMasked?: string;
  countryCode?: string;
  countryName?: string;
  sepaEligible?: boolean;
  sepaInstantReady?: boolean;
  bankName?: string;
  resolvedBic?: string;
  recipientVerified?: boolean;
  eligibleRail?: GatewayRail;
  etaLabel?: string;
}

export interface GatewayStatusStep {
  status: GatewayPayoutStatus;
  timestamp: number;
  note: string;
}

export interface GatewayPayoutRecord {
  id: string;
  mode: 'sandbox' | 'upstream';
  rail: GatewayRail;
  recipient: string;
  destinationMasked: string;
  countryCode: string;
  countryName: string;
  bic: string;
  bankName: string;
  amount: number;
  currency: FiatCurrency;
  feeAmount: number;
  netAmount: number;
  reference: string;
  integrityHash: string;
  status: GatewayPayoutStatus;
  failureReason?: string;
  createdAt: number;
  updatedAt: number;
  etaSeconds: number;
  statusHistory: GatewayStatusStep[];
}

export async function fetchIbanGatewayStatus(): Promise<IbanGatewayStatus> {
  try {
    const res = await fetch('/api/payouts/status', {
      headers: {Accept: 'application/json'},
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      throw new Error('Gateway unreachable');
    }
    const data = (await res.json()) as {
      ok?: boolean;
      gatewayMode?: 'sandbox' | 'live';
      supportedRails?: GatewayRail[];
      trackedCount?: number;
    };
    return {
      reachable: true,
      gatewayMode: data.gatewayMode === 'live' ? 'live' : 'sandbox',
      supportedRails: Array.isArray(data.supportedRails)
        ? data.supportedRails
        : ['sepa_instant', 'sepa_credit', 'swift'],
      trackedCount: typeof data.trackedCount === 'number' ? data.trackedCount : 0,
    };
  } catch {
    return {
      reachable: false,
      gatewayMode: 'offline',
      supportedRails: ['sepa_instant', 'sepa_credit', 'swift'],
      trackedCount: 0,
    };
  }
}

export async function validateIbanWithGateway(params: {
  iban: string;
  bic?: string;
  recipient?: string;
  currency: FiatCurrency;
}): Promise<{reachable: boolean; result?: GatewayValidationResponse}> {
  try {
    const res = await fetch('/api/payouts/validate', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(params),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {reachable: false};
    }
    const data = (await res.json()) as GatewayValidationResponse;
    return {reachable: true, result: data};
  } catch {
    return {reachable: false};
  }
}

export async function submitIbanPayoutToGateway(params: {
  iban: string;
  bic?: string;
  recipient: string;
  amount: number;
  currency: FiatCurrency;
  rail: GatewayRail;
  reference?: string;
  idempotencyKey?: string;
}): Promise<{
  ok: boolean;
  reachable: boolean;
  payout?: GatewayPayoutRecord;
  error?: string;
}> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (params.idempotencyKey) {
      headers['Idempotency-Key'] = params.idempotencyKey;
    }
    const res = await fetch('/api/payouts/iban', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, reachable: false, error: 'Gateway server not running.'};
    }
    const data = (await res.json()) as {
      ok?: boolean;
      payout?: GatewayPayoutRecord;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.payout) {
      return {
        ok: false,
        reachable: true,
        error: data.error || 'Gateway rejected IBAN payout.',
      };
    }
    return {ok: true, reachable: true, payout: data.payout};
  } catch {
    return {ok: false, reachable: false, error: 'Gateway server unreachable.'};
  }
}

export async function fetchGatewayPayoutStatus(
  payoutId: string,
): Promise<{ok: boolean; payout?: GatewayPayoutRecord; error?: string}> {
  if (!/^po_iban_[A-Za-z0-9_-]{6,40}$/.test(payoutId)) {
    return {ok: false, error: 'Invalid payout ID format.'};
  }
  try {
    const res = await fetch(`/api/payouts/${encodeURIComponent(payoutId)}`, {
      headers: {Accept: 'application/json'},
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, error: 'Gateway unreachable.'};
    }
    const data = (await res.json()) as {
      ok?: boolean;
      payout?: GatewayPayoutRecord;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.payout) {
      return {ok: false, error: data.error || 'Could not retrieve payout status.'};
    }
    return {ok: true, payout: data.payout};
  } catch {
    return {ok: false, error: 'Gateway unreachable.'};
  }
}

export async function cancelGatewayPayout(
  payoutId: string,
): Promise<{ok: boolean; payout?: GatewayPayoutRecord; error?: string}> {
  if (!/^po_iban_[A-Za-z0-9_-]{6,40}$/.test(payoutId)) {
    return {ok: false, error: 'Invalid payout ID format.'};
  }
  try {
    const res = await fetch(`/api/payouts/${encodeURIComponent(payoutId)}/cancel`, {
      method: 'POST',
      headers: {Accept: 'application/json'},
    });
    const data = (await res.json()) as {
      ok?: boolean;
      payout?: GatewayPayoutRecord;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.payout) {
      return {ok: false, error: data.error || 'Could not cancel payout.'};
    }
    return {ok: true, payout: data.payout};
  } catch {
    return {ok: false, error: 'Gateway unreachable.'};
  }
}

export interface StandingOrderApiRecord {
  id: string;
  label: string;
  recipient: string;
  destinationMasked: string;
  countryCode: string;
  bic: string;
  bankName: string;
  amount: number;
  currency: FiatCurrency;
  rail: GatewayRail;
  dayOfMonth: number;
  reference: string;
  enabled: boolean;
  nextDueAt: number;
  lastRunAt?: number;
  lastValidationStatus: 'verified' | 'failed';
  lastValidationNote: string;
  executionCount: number;
}

export async function createStandingOrderOnGateway(params: {
  label: string;
  recipient: string;
  iban: string;
  bic?: string;
  amount: number;
  currency: FiatCurrency;
  rail: GatewayRail;
  dayOfMonth: number;
  reference?: string;
}): Promise<{ok: boolean; reachable: boolean; order?: StandingOrderApiRecord; error?: string}> {
  try {
    const res = await fetch('/api/standing-orders', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(params),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, reachable: false};
    }
    const data = (await res.json()) as {
      ok?: boolean;
      order?: StandingOrderApiRecord;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.order) {
      return {ok: false, reachable: true, error: data.error || 'Could not register standing order.'};
    }
    return {ok: true, reachable: true, order: data.order};
  } catch {
    return {ok: false, reachable: false};
  }
}

export async function runStandingOrderOnGateway(
  orderId: string,
): Promise<{
  ok: boolean;
  reachable: boolean;
  payout?: GatewayPayoutRecord;
  error?: string;
}> {
  if (!/^so_[A-Za-z0-9_-]{6,48}$/.test(orderId)) {
    return {ok: false, reachable: false, error: 'Invalid standing order ID.'};
  }
  try {
    const res = await fetch(`/api/standing-orders/${encodeURIComponent(orderId)}/run`, {
      method: 'POST',
      headers: {Accept: 'application/json'},
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, reachable: false};
    }
    const data = (await res.json()) as {
      ok?: boolean;
      payout?: GatewayPayoutRecord;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, reachable: true, error: data.error || 'Standing order execution failed.'};
    }
    return {ok: true, reachable: true, payout: data.payout};
  } catch {
    return {ok: false, reachable: false};
  }
}

export async function updateStandingOrderOnGateway(
  orderId: string,
  patch: {
    label?: string;
    recipient?: string;
    iban?: string;
    bic?: string;
    amount?: number;
    currency?: FiatCurrency;
    rail?: GatewayRail;
    dayOfMonth?: number;
    reference?: string;
    enabled?: boolean;
  },
): Promise<{ok: boolean; reachable: boolean; order?: StandingOrderApiRecord; error?: string}> {
  if (!/^so_[A-Za-z0-9_-]{6,48}$/.test(orderId)) {
    return {ok: false, reachable: false};
  }
  try {
    const res = await fetch(`/api/standing-orders/${encodeURIComponent(orderId)}`, {
      method: 'PATCH',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(patch),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return {ok: false, reachable: false};
    const data = (await res.json()) as {
      ok?: boolean;
      order?: StandingOrderApiRecord;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, reachable: true, error: data.error || 'Could not update standing order.'};
    }
    return {ok: true, reachable: true, order: data.order};
  } catch {
    return {ok: false, reachable: false};
  }
}

export async function deleteStandingOrderOnGateway(orderId: string): Promise<boolean> {
  if (!/^so_[A-Za-z0-9_-]{6,48}$/.test(orderId)) return false;
  try {
    const res = await fetch(`/api/standing-orders/${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
      headers: {Accept: 'application/json'},
    });
    return res.ok;
  } catch {
    return false;
  }
}

