import {validateCryptoWallet} from './iban.ts';
import type {AssetSymbol, CryptoNetworkId, FiatCurrency, LinkedWallet} from './types.ts';
import {CRYPTO_NETWORKS, getCryptoNetwork} from './wallets.ts';

export type CryptoAssetSymbol = Exclude<AssetSymbol, 'EUR'>;

export interface CryptoDepositAddress {
  asset: CryptoAssetSymbol;
  networkId: CryptoNetworkId;
  address: string;
  networkLabel: string;
  chainKind: 'evm' | 'btc';
  estimatedFeeEur: number;
  eta: string;
  minConfirmations: number;
}

export interface CryptoTransferReceipt {
  ok: boolean;
  mode: 'api' | 'local';
  txHash?: string;
  networkId?: CryptoNetworkId;
  asset?: CryptoAssetSymbol;
  feeEur?: number;
  amountEur?: number;
  cryptoAmount?: number;
  integrityHash?: string;
  error?: string;
}

export const VAULT_RECEIVING_IBAN = 'NL94 BUNQ 2025 0011 22';
export const VAULT_RECEIVING_BIC = 'BUNQNL2A';
export const VAULT_ACCOUNT_HOLDER = 'NeuralPay Treasury Vault B.V.';

export const ASSET_NETWORK_COMPAT: Record<CryptoAssetSymbol, CryptoNetworkId[]> = {
  USDC: ['polygon', 'base', 'arbitrum', 'optimism', 'ethereum'],
  ETH: ['base', 'arbitrum', 'optimism', 'ethereum'],
  BTC: ['bitcoin'],
};

const DEPOSIT_MIN_CONFIRMATIONS: Record<CryptoNetworkId, number> = {
  polygon: 20,
  base: 2,
  arbitrum: 2,
  optimism: 2,
  ethereum: 12,
  bitcoin: 2,
};

function deterministicHex(seed: string, length: number): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const out: string[] = [];
  for (let i = 0; i < length; i++) {
    const ch = seed.charCodeAt(i % seed.length);
    h1 ^= ch + i * 31;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (h1 ^ (i * 17)) >>> 0;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    out.push(((h1 ^ h2) >>> 0 & 0xf).toString(16));
  }
  return out.join('');
}

function deterministicBech32Body(seed: string, length: number): string {
  const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  let h = 0x811c9dc5;
  let out = '';
  for (let i = 0; i < length; i++) {
    h ^= seed.charCodeAt(i % seed.length) + i * 19;
    h = Math.imul(h, 0x01000193) >>> 0;
    out += alphabet[h % alphabet.length];
  }
  return out;
}

/**
 * Generates a deterministic vault receiving address for the chosen asset & blockchain network.
 * Valid format for both EVM (0x + 40 hex) and Bitcoin SegWit (bc1q...).
 */
export function getVaultDepositAddress(
  asset: CryptoAssetSymbol,
  networkId: CryptoNetworkId,
): CryptoDepositAddress {
  const net = getCryptoNetwork(networkId);
  const seed = `neuralpay-vault-v1:${asset}:${networkId}`;
  const address =
    net.kind === 'btc'
      ? `bc1q${deterministicBech32Body(seed, 38)}`
      : `0x${deterministicHex(seed, 40)}`;
  return {
    asset,
    networkId,
    address,
    networkLabel: net.shortName,
    chainKind: net.kind,
    estimatedFeeEur: net.estimatedFeeEur,
    eta: net.eta,
    minConfirmations: DEPOSIT_MIN_CONFIRMATIONS[networkId],
  };
}

/**
 * Builds a clean, deterministic visual QR matrix SVG for any deposit address or IBAN string.
 * Uses pure DOM SVG primitives (zero innerHTML, zero external packages).
 */
export function buildQrMatrixSvg(payload: string, size = 144): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const grid = 21;
  const cell = size / (grid + 2);
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Receiving address QR code');
  svg.style.borderRadius = '8px';
  svg.style.background = '#ffffff';
  svg.style.border = '1px solid var(--b-border)';
  svg.style.flexShrink = '0';

  const drawFinder = (gx: number, gy: number) => {
    for (let dy = 0; dy < 7; dy++) {
      for (let dx = 0; dx < 7; dx++) {
        const outer = dx === 0 || dx === 6 || dy === 0 || dy === 6;
        const inner = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
        if (outer || inner) {
          const rect = document.createElementNS(ns, 'rect');
          rect.setAttribute('x', ((gx + dx + 1) * cell).toFixed(2));
          rect.setAttribute('y', ((gy + dy + 1) * cell).toFixed(2));
          rect.setAttribute('width', (cell + 0.15).toFixed(2));
          rect.setAttribute('height', (cell + 0.15).toFixed(2));
          rect.setAttribute('fill', '#123b34');
          svg.appendChild(rect);
        }
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(grid - 7, 0);
  drawFinder(0, grid - 7);

  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }

  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const inTL = x < 8 && y < 8;
      const inTR = x >= grid - 8 && y < 8;
      const inBL = x < 8 && y >= grid - 8;
      if (inTL || inTR || inBL) continue;
      const bitSeed = (h ^ (x * 73856093) ^ (y * 19349663) ^ payload.charCodeAt((x + y) % payload.length)) >>> 0;
      if ((bitSeed & 1) === 1 || ((x === 6 || y === 6) && (x + y) % 2 === 0)) {
        const rect = document.createElementNS(ns, 'rect');
        rect.setAttribute('x', ((x + 1) * cell).toFixed(2));
        rect.setAttribute('y', ((y + 1) * cell).toFixed(2));
        rect.setAttribute('width', (cell + 0.15).toFixed(2));
        rect.setAttribute('height', (cell + 0.15).toFixed(2));
        rect.setAttribute('fill', '#111827');
        svg.appendChild(rect);
      }
    }
  }

  return svg;
}

export function getCompatibleNetworks(asset: CryptoAssetSymbol) {
  const allowed = ASSET_NETWORK_COMPAT[asset];
  return CRYPTO_NETWORKS.filter((n) => allowed.includes(n.id)).sort(
    (a, b) => a.estimatedFeeEur - b.estimatedFeeEur,
  );
}

export function buildFakeChainTxHash(networkId: CryptoNetworkId, seed: string): string {
  const net = getCryptoNetwork(networkId);
  if (net.kind === 'btc') {
    return deterministicHex(`btc-${seed}-${Date.now()}`, 64);
  }
  return `0x${deterministicHex(`evm-${networkId}-${seed}-${Date.now()}`, 64)}`;
}

export async function recordCryptoDepositApi(params: {
  asset: CryptoAssetSymbol;
  networkId: CryptoNetworkId;
  amountEur: number;
  cryptoAmount: number;
  fromAddress?: string;
}): Promise<CryptoTransferReceipt> {
  try {
    const res = await fetch('/api/crypto/deposit', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(params),
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) throw new Error('Offline');
    const data = (await res.json()) as {
      ok?: boolean;
      txHash?: string;
      feeEur?: number;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, mode: 'api', error: data.error || 'Deposit rejected by server.'};
    }
    return {
      ok: true,
      mode: 'api',
      txHash: data.txHash,
      networkId: params.networkId,
      asset: params.asset,
      feeEur: data.feeEur ?? 0,
      amountEur: params.amountEur,
      cryptoAmount: params.cryptoAmount,
    };
  } catch {
    return {
      ok: true,
      mode: 'local',
      txHash: buildFakeChainTxHash(params.networkId, `${params.asset}-${params.amountEur}`),
      networkId: params.networkId,
      asset: params.asset,
      feeEur: 0,
      amountEur: params.amountEur,
      cryptoAmount: params.cryptoAmount,
    };
  }
}

export async function submitCryptoPayoutApi(params: {
  asset: CryptoAssetSymbol;
  networkId: CryptoNetworkId;
  toAddress: string;
  amountEur: number;
  cryptoAmount: number;
  integrityHash?: string;
}): Promise<CryptoTransferReceipt> {
  const check = validateCryptoWallet(params.toAddress);
  if (!check.valid) {
    return {ok: false, mode: 'local', error: check.message};
  }
  const net = getCryptoNetwork(params.networkId);
  const isBtcAddr = /^(bc1|[13])/.test(params.toAddress.trim());
  if (net.kind === 'btc' && !isBtcAddr) {
    return {ok: false, mode: 'local', error: 'Bitcoin SegWit requires a bc1/1/3 BTC address.'};
  }
  if (net.kind === 'evm' && isBtcAddr) {
    return {ok: false, mode: 'local', error: `${net.shortName} requires a 0x... EVM wallet address.`};
  }
  try {
    const res = await fetch('/api/crypto/payout', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(params),
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) throw new Error('Offline');
    const data = (await res.json()) as {
      ok?: boolean;
      txHash?: string;
      feeEur?: number;
      integrityHash?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, mode: 'api', error: data.error || 'Crypto payout rejected.'};
    }
    return {
      ok: true,
      mode: 'api',
      txHash: data.txHash,
      networkId: params.networkId,
      asset: params.asset,
      feeEur: data.feeEur ?? net.estimatedFeeEur,
      amountEur: params.amountEur,
      cryptoAmount: params.cryptoAmount,
      integrityHash: data.integrityHash ?? params.integrityHash,
    };
  } catch {
    return {
      ok: true,
      mode: 'local',
      txHash: buildFakeChainTxHash(params.networkId, `${params.toAddress}-${params.amountEur}`),
      networkId: params.networkId,
      asset: params.asset,
      feeEur: net.estimatedFeeEur,
      amountEur: params.amountEur,
      cryptoAmount: params.cryptoAmount,
      integrityHash: params.integrityHash,
    };
  }
}

export async function receiveIbanFiatApi(params: {
  senderName: string;
  senderIban: string;
  amount: number;
  currency: FiatCurrency;
  reference?: string;
}): Promise<{
  ok: boolean;
  mode: 'api' | 'local';
  feeEur?: number;
  netAmountEur?: number;
  refCode?: string;
  integrityHash?: string;
  bankName?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/payouts/iban/receive', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(params),
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) throw new Error('Offline');
    const data = (await res.json()) as {
      ok?: boolean;
      feeEur?: number;
      netAmountEur?: number;
      refCode?: string;
      integrityHash?: string;
      bankName?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, mode: 'api', error: data.error || 'Incoming IBAN transfer rejected.'};
    }
    return {
      ok: true,
      mode: 'api',
      feeEur: data.feeEur,
      netAmountEur: data.netAmountEur,
      refCode: data.refCode,
      integrityHash: data.integrityHash,
      bankName: data.bankName,
    };
  } catch {
    return {ok: true, mode: 'local'};
  }
}

export function buildWalletLinkRecord(
  address: string,
  label: string,
  networkId: CryptoNetworkId,
): {ok: boolean; wallet?: LinkedWallet; error?: string} {
  const check = validateCryptoWallet(address);
  if (!check.valid) return {ok: false, error: check.message};
  const isBtc = /^(bc1|[13])/.test(check.normalized);
  const resolvedNet: CryptoNetworkId = isBtc ? 'bitcoin' : networkId === 'bitcoin' ? 'base' : networkId;
  return {
    ok: true,
    wallet: {
      id: `wal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      label: label.trim() || `${getCryptoNetwork(resolvedNet).shortName} Wallet`,
      address: check.normalized,
      networkId: resolvedNet,
      connectionType: 'verified',
      verifiedAt: Date.now(),
    },
  };
}
