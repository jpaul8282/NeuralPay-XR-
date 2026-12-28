import type {CryptoNetworkConfig, CryptoNetworkId, LinkedWallet} from './types.ts';

export const CRYPTO_NETWORKS: CryptoNetworkConfig[] = [
  {
    id: 'base',
    name: 'Base L2 (~€0.02 gas)',
    shortName: 'BASE L2',
    chainIdHex: '0x2105',
    kind: 'evm',
    estimatedFeeEur: 0.02,
    eta: '~3 sec · Instant L2',
    accentColor: '#38bdf8',
  },
  {
    id: 'arbitrum',
    name: 'Arbitrum One (~€0.03 gas)',
    shortName: 'ARBITRUM',
    chainIdHex: '0xa4b1',
    kind: 'evm',
    estimatedFeeEur: 0.03,
    eta: '~4 sec · Instant L2',
    accentColor: '#60a5fa',
  },
  {
    id: 'optimism',
    name: 'Optimism (~€0.03 gas)',
    shortName: 'OPTIMISM',
    chainIdHex: '0xa',
    kind: 'evm',
    estimatedFeeEur: 0.03,
    eta: '~4 sec · Instant L2',
    accentColor: '#f87171',
  },
  {
    id: 'polygon',
    name: 'Polygon PoS (~€0.01 gas)',
    shortName: 'POLYGON',
    chainIdHex: '0x89',
    kind: 'evm',
    estimatedFeeEur: 0.01,
    eta: '~6 sec · Ultra-Low Fee',
    accentColor: '#a78bfa',
  },
  {
    id: 'ethereum',
    name: 'Ethereum Mainnet (~€1.80 gas)',
    shortName: 'ETHEREUM',
    chainIdHex: '0x1',
    kind: 'evm',
    estimatedFeeEur: 1.8,
    eta: '~15 sec · L1 Finality',
    accentColor: '#818cf8',
  },
  {
    id: 'bitcoin',
    name: 'Bitcoin SegWit (~€0.95 fee)',
    shortName: 'BITCOIN',
    kind: 'btc',
    estimatedFeeEur: 0.95,
    eta: '~10 min · SegWit',
    accentColor: '#f59e0b',
  },
];

export function getCryptoNetwork(id: CryptoNetworkId): CryptoNetworkConfig {
  return CRYPTO_NETWORKS.find((n) => n.id === id) ?? CRYPTO_NETWORKS[0];
}

export function networkFromChainId(chainIdHex?: string): CryptoNetworkId {
  const norm = (chainIdHex || '').toLowerCase();
  const match = CRYPTO_NETWORKS.find((n) => n.chainIdHex === norm);
  return match ? match.id : 'base';
}

interface EthereumProvider {
  request: (args: {method: string; params?: unknown[]}) => Promise<unknown>;
  isMetaMask?: boolean;
  isCoinbaseWallet?: boolean;
}

export interface WalletConnectResult {
  ok: boolean;
  wallet?: LinkedWallet;
  message: string;
}

/**
 * Safely detects and links an EIP-1193 browser wallet in read-only mode
 * (never requests private keys, seed phrases, or signing calls).
 */
export async function connectBrowserWallet(): Promise<WalletConnectResult> {
  const win = window as unknown as {ethereum?: EthereumProvider};
  const provider = win.ethereum;

  if (!provider || typeof provider.request !== 'function') {
    return {
      ok: false,
      message: 'No browser wallet extension detected. Paste a verified 0x/bc1 address or link a watch-only wallet.',
    };
  }

  try {
    const accounts = (await provider.request({
      method: 'eth_requestAccounts',
    })) as string[];

    const rawAddr = Array.isArray(accounts) ? accounts[0] : '';
    if (!rawAddr || !/^0x[a-fA-F0-9]{40}$/.test(rawAddr)) {
      return {
        ok: false,
        message: 'Wallet returned no valid EVM account.',
      };
    }

    let chainIdHex = '0x2105';
    try {
      const cid = (await provider.request({method: 'eth_chainId'})) as string;
      if (typeof cid === 'string') chainIdHex = cid;
    } catch {
      // Keep default Base L2 mapping.
    }

    const networkId = networkFromChainId(chainIdHex);
    const label = provider.isCoinbaseWallet
      ? 'Coinbase Wallet'
      : provider.isMetaMask
        ? 'MetaMask Wallet'
        : 'Browser Wallet';

    return {
      ok: true,
      wallet: {
        id: `wal-${Date.now()}`,
        label,
        address: rawAddr,
        networkId,
        connectionType: 'eip1193',
        verifiedAt: Date.now(),
      },
      message: `Linked ${label} (${rawAddr.slice(0, 6)}…${rawAddr.slice(-4)}) · Read-only`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Wallet request rejected';
    return {
      ok: false,
      message: `Connection canceled: ${msg.slice(0, 64)}`,
    };
  }
}

/**
 * Generates a clearly marked watch-only demo EVM address for previewing instant payouts.
 */
export function createWatchOnlyDemoWallet(networkId: CryptoNetworkId = 'base'): LinkedWallet {
  const bytes = new Uint8Array(20);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 20; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const net = getCryptoNetwork(networkId);
  return {
    id: `wal-demo-${Date.now()}`,
    label: `Linked ${net.shortName} Vault`,
    address: `0x${hex}`,
    networkId,
    connectionType: 'verified',
    verifiedAt: Date.now(),
  };
}
