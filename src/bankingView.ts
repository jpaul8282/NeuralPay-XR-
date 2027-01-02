import {
  buildEasyPayoutDeepLink,
  buildEasyPayoutDestination,
  sortEasyDestinations,
  type DestinationDraftInput,
} from './easyPayouts.ts';
import {lookupBankByIban, maskDestination, validateBic, validateCryptoWallet, validateIban} from './iban.ts';
import {
  computeDailyOutgoingEur,
  computeQuote,
  FEE_TIERS,
  formatEur,
  formatFiat,
  formatTimeAgo,
  getRail,
  REBALANCE_PRESETS,
  totalTreasuryEur,
} from './state.ts';
import {formatMonthLabel} from './statementPack.ts';
import {validateStripeDestination, type StripeProduct} from './stripeService.ts';
import {
  buildQrMatrixSvg,
  getCompatibleNetworks,
  getVaultDepositAddress,
  VAULT_ACCOUNT_HOLDER,
  VAULT_RECEIVING_BIC,
  VAULT_RECEIVING_IBAN,
  type CryptoAssetSymbol,
} from './cryptoModule.ts';
import {generateAuthCode, sha256ShortHex} from './security.ts';
import {CRYPTO_NETWORKS, getCryptoNetwork} from './wallets.ts';
import type {MobileActions, MobileSnapshot, StandingOrderDraft, SweepRuleDraft} from './mobileView.ts';
import type {
  AssetSymbol,
  ChartTimeframe,
  CryptoNetworkId,
  FeeTierId,
  FiatCurrency,
  PayoutDestination,
  RailId,
  ScheduleFrequency,
  StandingOrderRail,
  TransferRecord,
} from './types.ts';

export type BankingSection =
  | 'overview'
  | 'transfers'
  | 'crypto'
  | 'destinations'
  | 'markets'
  | 'statements'
  | 'automation'
  | 'security';

type StatementsFilter = 'all' | 'iban' | 'crypto' | 'stripe' | 'audit';
type DestTypeFilter = 'all' | 'iban' | 'wallet' | 'stripe';

export interface BankingViewOptions {
  onSwitchToMobile?: () => void;
}

const SECTION_META: Array<{id: BankingSection; label: string; subtitle: string; icon: string[]}> = [
  {
    id: 'overview',
    label: 'Overview',
    subtitle: 'Treasury balances, market valuation, and recent settlement activity.',
    icon: ['M3 10.5L12 3l9 7.5', 'M5 9.5V20h14V9.5'],
  },
  {
    id: 'transfers',
    label: 'Transfers',
    subtitle: 'Send and receive validated SEPA, SWIFT, Stripe Connect, and fiat IBAN transfers.',
    icon: ['M22 2L11 13', 'M22 2l-7 20-4-9-9-4 20-7z'],
  },
  {
    id: 'crypto',
    label: 'Crypto & Deposits',
    subtitle: 'Connect wallets, deposit assets via QR, and send low-fee blockchain payouts.',
    icon: ['M12 2l8 4.5v11L12 22l-8-4.5v-11L12 2z', 'M12 22V12', 'M20 6.5L12 12 4 6.5'],
  },
  {
    id: 'destinations',
    label: 'Destinations',
    subtitle: 'Manage pinned Easy Payout beneficiaries, IBANs, wallets, and deep links.',
    icon: ['M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z'],
  },
  {
    id: 'markets',
    label: 'Markets & FX',
    subtitle: 'Multi-currency operating reserves, live spot curves, and instant swaps.',
    icon: ['M3 17l6-6 4 4 8-8', 'M17 7h4v4'],
  },
  {
    id: 'statements',
    label: 'Statements',
    subtitle: 'Audit-ready transaction ledger, ISO 20022 pain.001 exports, and monthly packs.',
    icon: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M8 13h8', 'M8 17h8'],
  },
  {
    id: 'automation',
    label: 'Automation',
    subtitle: 'Standing orders, tax reserve, auto-sweep rules, and Stripe storefront.',
    icon: ['M21 12a9 9 0 1 1-2.64-6.36', 'M21 3v6h-6'],
  },
  {
    id: 'security',
    label: 'Security',
    subtitle: 'Vault PIN lock, daily outgoing cap, and compliance controls.',
    icon: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'],
  },
];

const BANK_RAILS: Array<{id: RailId; label: string}> = [
  {id: 'sepa_instant', label: 'SEPA Instant'},
  {id: 'swift_lowfee', label: 'SWIFT'},
  {id: 'stripe_connect', label: 'Stripe'},
  {id: 'crypto_wallet', label: 'Crypto Wallet'},
  {id: 'btc_to_iban', label: 'BTC to IBAN'},
  {id: 'eth_to_iban', label: 'ETH to IBAN'},
  {id: 'usdc_to_iban', label: 'USDC to IBAN'},
];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (typeof text === 'string') node.textContent = text;
  return node;
}

function svgIcon(paths: string[]): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.85');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  paths.forEach((d) => {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  });
  return svg;
}

function buildAreaChartSvg(series: number[], height = 220, compact = false): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const w = compact ? 340 : 680;
  const h = height;
  const padL = compact ? 6 : 56;
  const padR = compact ? 6 : 12;
  const padT = compact ? 10 : 16;
  const padB = compact ? 10 : 20;

  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.style.width = '100%';
  svg.style.height = `${h}px`;
  svg.style.display = 'block';

  if (series.length < 2) return svg;

  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = Math.max(1e-6, max - min);
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  if (!compact) {
    const gridSteps = 4;
    for (let i = 0; i <= gridSteps; i++) {
      const ratio = i / gridSteps;
      const y = padT + ratio * plotH;
      const val = max - ratio * span;
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', String(padL));
      line.setAttribute('x2', String(w - padR));
      line.setAttribute('y1', y.toFixed(1));
      line.setAttribute('y2', y.toFixed(1));
      line.setAttribute('stroke', 'var(--b-border)');
      line.setAttribute('stroke-width', '1');
      svg.appendChild(line);

      const label = document.createElementNS(ns, 'text');
      label.setAttribute('x', String(padL - 8));
      label.setAttribute('y', (y + 3.5).toFixed(1));
      label.setAttribute('text-anchor', 'end');
      label.setAttribute('fill', 'var(--b-muted)');
      label.setAttribute('font-size', '11');
      label.setAttribute('font-family', 'IBM Plex Mono, ui-monospace, monospace');
      label.textContent = formatEur(val);
      svg.appendChild(label);
    }
  }

  const pts = series.map((val, idx) => {
    const x = padL + (idx / (series.length - 1)) * plotW;
    const y = padT + plotH - ((val - min) / span) * plotH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const area = document.createElementNS(ns, 'polygon');
  const baseY = (padT + plotH).toFixed(1);
  const startX = padL.toFixed(1);
  const endX = (padL + plotW).toFixed(1);
  area.setAttribute('points', `${startX},${baseY} ${pts.join(' ')} ${endX},${baseY}`);
  area.setAttribute('fill', 'var(--b-chart-fill)');
  svg.appendChild(area);

  const polyline = document.createElementNS(ns, 'polyline');
  polyline.setAttribute('points', pts.join(' '));
  polyline.setAttribute('fill', 'none');
  polyline.setAttribute('stroke', 'var(--b-chart-stroke)');
  polyline.setAttribute('stroke-width', compact ? '2' : '2.25');
  polyline.setAttribute('stroke-linejoin', 'round');
  polyline.setAttribute('stroke-linecap', 'round');
  svg.appendChild(polyline);

  return svg;
}

function formatDateShort(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return formatTimeAgo(ts);
  }
}

function statusClass(status: string): string {
  if (status === 'Settled' || status === 'Swapped' || status === 'Rebalanced' || status === 'Swept' || status === 'Active') {
    return 'np-b-status-ok';
  }
  if (status === 'Authorized' || status === 'Queued' || status === 'Scheduled' || status === 'Paused' || status === 'Retry queued') {
    return 'np-b-status-warn';
  }
  return 'np-b-status-err';
}

export class BankingViewController {
  private shell: HTMLDivElement;
  private switchBtn: HTMLButtonElement;
  private breadcrumbSectionEl: HTMLElement;
  private mainEl: HTMLElement;
  private containerEl: HTMLDivElement;
  private navButtons = new Map<BankingSection, HTMLButtonElement>();
  private accountEmailEl: HTMLElement;
  private accountMetaEl: HTMLElement;
  private cloudPrimaryBtn: HTMLButtonElement;
  private cloudSignOutBtn: HTMLButtonElement;
  private langBtn: HTMLButtonElement;
  private themeBtn: HTMLButtonElement;

  private active = false;
  private activeSection: BankingSection = 'overview';
  private chartAsset: Exclude<AssetSymbol, 'EUR'> = 'BTC';
  private statementsFilter: StatementsFilter = 'all';
  private statementsQuery = '';
  private destFilter: DestTypeFilter = 'all';
  private destQuery = '';
  private swapFrom: AssetSymbol = 'EUR';
  private swapTo: AssetSymbol = 'USDC';
  private swapAmt = 500;

  private destDraftType: 'iban' | 'wallet' | 'stripe' = 'iban';
  private destDraftLabel = '';
  private destDraftRecipient = '';
  private destDraftAddress = '';
  private destDraftBic = '';
  private destDraftMakeDefault = true;
  private destFeedback = '';
  private destFeedbackKind: '' | 'ok' | 'err' = '';
  private copiedDestId: string | null = null;
  private copiedTimer?: number;
  private authCodeDraft = '';

  // Automation draft states
  private editingOrderId: string | undefined = undefined;
  private orderDraftLabel = '';
  private orderDraftRecipient = '';
  private orderDraftIban = '';
  private orderDraftBic = '';
  private orderDraftAmount = '500';
  private orderDraftFreq: ScheduleFrequency = 'monthly';
  private orderDraftRail: StandingOrderRail = 'sepa_instant';
  private orderDraftRef = '';
  private orderFeedback = '';
  private orderFeedbackKind: '' | 'ok' | 'err' = '';

  private sweepDraftLabel = '';
  private sweepDraftAsset: Exclude<AssetSymbol, 'EUR'> = 'BTC';
  private sweepDraftThreshold = '2500';
  private sweepDraftPct = '25';
  private sweepDraftDestId = '';
  private sweepDraftAuto = true;
  private sweepFeedback = '';
  private sweepFeedbackKind: '' | 'ok' | 'err' = '';

  // Stripe draft states
  private stripeAcctName = 'NeuralPay Business';
  private stripeAcctEmail = '';
  private stripeAcctFeedback = '';
  private stripeAcctFeedbackKind: '' | 'ok' | 'err' = '';
  private stripeProdName = '';
  private stripeProdPrice = '49';
  private stripeProdDesc = '';
  private stripeProdFeedback = '';
  private stripeProdFeedbackKind: '' | 'ok' | 'err' = '';

  // Security draft states
  private pinDraft = '';
  private pinUnlockDraft = '';
  private securityFeedback = '';
  private securityFeedbackKind: '' | 'ok' | 'err' = '';

  // Transfers Send / Receive tab + IBAN receive drafts
  private transferMode: 'send' | 'receive' = 'send';
  private recvSenderName = '';
  private recvSenderIban = '';
  private recvAmount = '1000';
  private recvCurrency: FiatCurrency = 'EUR';
  private recvReference = '';
  private recvFeedback = '';
  private recvFeedbackKind: '' | 'ok' | 'err' = '';
  private copiedField: string | null = null;

  // Crypto Deposit / Payout module drafts
  private cryptoDepAsset: CryptoAssetSymbol = 'USDC';
  private cryptoDepNetwork: CryptoNetworkId = 'base';
  private cryptoDepAmountEur = '500';
  private cryptoDepFeedback = '';
  private cryptoDepFeedbackKind: '' | 'ok' | 'err' = '';

  private cryptoPayAsset: CryptoAssetSymbol = 'USDC';
  private cryptoPayNetwork: CryptoNetworkId = 'polygon';
  private cryptoPayAddress = '';
  private cryptoPayAmountEur = '250';
  private cryptoPayFeedback = '';
  private cryptoPayFeedbackKind: '' | 'ok' | 'err' = '';
  private pendingCryptoAuth: {
    asset: CryptoAssetSymbol;
    networkId: CryptoNetworkId;
    toAddress: string;
    amountEur: number;
    digest: string;
    code: string;
  } | null = null;
  private cryptoAuthCodeDraft = '';

  private walletLinkAddr = '';
  private walletLinkLabel = '';
  private walletLinkNet: CryptoNetworkId = 'base';
  private walletFeedback = '';
  private walletFeedbackKind: '' | 'ok' | 'err' = '';

  private actions: MobileActions;
  private options: BankingViewOptions;

  constructor(actions: MobileActions, options: BankingViewOptions = {}) {
    this.actions = actions;
    this.options = options;

    this.switchBtn = el('button', undefined, 'Business Banking');
    this.switchBtn.id = 'np-desktop-switch';
    this.switchBtn.type = 'button';
    this.switchBtn.addEventListener('click', () => this.setActive(true));
    document.body.appendChild(this.switchBtn);

    this.shell = el('div');
    this.shell.id = 'np-bank-shell';
    this.shell.hidden = true;

    // Sidebar
    const sidebar = el('aside', 'np-b-sidebar');
    const sideTop = el('div');
    const brand = el('div', 'np-b-brand', 'NeuralPay');
    const nav = el('nav', 'np-b-nav');
    nav.setAttribute('aria-label', 'Treasury navigation');

    SECTION_META.forEach((item) => {
      const btn = el('button', 'np-b-nav-btn');
      btn.type = 'button';
      btn.appendChild(svgIcon(item.icon));
      btn.appendChild(el('span', undefined, item.label));
      btn.addEventListener('click', () => {
        this.activeSection = item.id;
        this.render();
        this.mainEl.scrollTop = 0;
      });
      this.navButtons.set(item.id, btn);
      nav.appendChild(btn);
    });
    sideTop.append(brand, nav);

    const sideFoot = el('div', 'np-b-sidebar-foot');
    const acctBox = el('div', 'np-b-account-box');
    this.accountEmailEl = el('div', 'np-b-account-email', 'Local Workspace');
    this.accountMetaEl = el('div', 'np-b-account-meta', 'Sandbox mode');
    acctBox.append(this.accountEmailEl, this.accountMetaEl);

    const cloudRow = el('div', 'np-b-side-actions');
    this.cloudPrimaryBtn = el('button', 'np-b-side-link', 'Sign In');
    this.cloudPrimaryBtn.type = 'button';
    this.cloudPrimaryBtn.addEventListener('click', async () => {
      const snap = this.actions.getSnapshot();
      if (snap.cloudUserEmail) {
        await this.actions.cloudSync();
      } else {
        await this.actions.cloudSignIn();
      }
      this.render();
    });
    this.cloudSignOutBtn = el('button', 'np-b-side-link', 'Sign Out');
    this.cloudSignOutBtn.type = 'button';
    this.cloudSignOutBtn.addEventListener('click', async () => {
      await this.actions.cloudSignOut();
      this.render();
    });
    cloudRow.append(this.cloudPrimaryBtn, this.cloudSignOutBtn);

    const prefRow = el('div', 'np-b-side-actions');
    this.langBtn = el('button', 'np-b-side-link', 'EN');
    this.langBtn.type = 'button';
    this.langBtn.addEventListener('click', () => {
      this.actions.toggleLocale();
      this.render();
    });
    this.themeBtn = el('button', 'np-b-side-link', 'Theme');
    this.themeBtn.type = 'button';
    this.themeBtn.addEventListener('click', () => {
      this.actions.toggleTheme();
      this.render();
    });
    prefRow.append(this.langBtn, this.themeBtn);

    const viewRow = el('div', 'np-b-side-actions');
    const xrBtn = el('button', 'np-b-side-link', '3D XR View');
    xrBtn.type = 'button';
    xrBtn.addEventListener('click', () => this.setActive(false));
    if (this.options.onSwitchToMobile) {
      const mobBtn = el('button', 'np-b-side-link', 'Mobile');
      mobBtn.type = 'button';
      mobBtn.addEventListener('click', () => {
        this.setActive(false);
        this.options.onSwitchToMobile?.();
      });
      viewRow.append(xrBtn, mobBtn);
    } else {
      xrBtn.style.gridColumn = '1 / -1';
      viewRow.append(xrBtn);
    }

    sideFoot.append(acctBox, cloudRow, prefRow, viewRow);
    sidebar.append(sideTop, sideFoot);

    // Main workspace
    const workspace = el('div', 'np-b-workspace');
    const topbar = el('header', 'np-b-topbar');
    const breadcrumb = el('div', 'np-b-breadcrumb');
    breadcrumb.appendChild(el('span', undefined, 'Treasury'));
    breadcrumb.appendChild(el('span', undefined, '/'));
    this.breadcrumbSectionEl = el('strong', undefined, 'Overview');
    breadcrumb.appendChild(this.breadcrumbSectionEl);

    const newTransferBtn = el('button', 'np-b-btn primary', 'New Transfer');
    newTransferBtn.type = 'button';
    newTransferBtn.addEventListener('click', () => {
      this.activeSection = 'transfers';
      this.render();
      this.mainEl.scrollTop = 0;
    });
    topbar.append(breadcrumb, newTransferBtn);

    this.mainEl = el('main', 'np-b-main');
    this.containerEl = el('div', 'np-b-container');
    this.mainEl.appendChild(this.containerEl);

    workspace.append(topbar, this.mainEl);
    this.shell.append(sidebar, workspace);
    document.body.appendChild(this.shell);

    const params = new URLSearchParams(window.location.search);
    const forcedView = params.get('view');
    const shouldAutoOpen =
      forcedView === 'desktop' ||
      forcedView === 'bank' ||
      (forcedView !== 'xr' &&
        forcedView !== 'mobile' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(min-width: 769px)').matches);
    this.setActive(shouldAutoOpen);
  }

  isActive(): boolean {
    return this.active;
  }

  setActive(next: boolean): void {
    this.active = next;
    this.shell.hidden = !next;
    document.body.dataset.bankMode = next ? 'true' : 'false';
    if (next) {
      this.render();
    }
  }

  sync(): void {
    if (!this.active) return;
    const focused = document.activeElement;
    if (
      focused &&
      this.mainEl.contains(focused) &&
      (focused.tagName === 'INPUT' || focused.tagName === 'SELECT' || focused.tagName === 'TEXTAREA')
    ) {
      return;
    }
    this.render();
  }

  dispose(): void {
    if (this.copiedTimer) {
      window.clearTimeout(this.copiedTimer);
      this.copiedTimer = undefined;
    }
    this.shell.remove();
    this.switchBtn.remove();
  }

  private navigateTo(section: BankingSection): void {
    this.activeSection = section;
    this.render();
    this.mainEl.scrollTop = 0;
  }

  private copyDeepLink(dest: PayoutDestination): void {
    const link = buildEasyPayoutDeepLink(dest);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(link).catch(() => {});
    }
    this.copiedDestId = dest.id;
    if (this.copiedTimer) window.clearTimeout(this.copiedTimer);
    this.copiedTimer = window.setTimeout(() => {
      if (this.copiedDestId === dest.id) {
        this.copiedDestId = null;
        this.render();
      }
    }, 1800);
    this.render();
  }

  private render(): void {
    const s = this.actions.getSnapshot();
    const meta = SECTION_META.find((m) => m.id === this.activeSection) ?? SECTION_META[0];
    this.breadcrumbSectionEl.textContent = meta.label;
    this.navButtons.forEach((btn, id) => {
      btn.classList.toggle('active', id === this.activeSection);
    });

    this.langBtn.textContent = s.locale.toUpperCase();
    const themeLabel = s.theme === 'obsidian' ? 'Dark' : s.theme === 'champagne' ? 'Warm' : 'Light';
    this.themeBtn.textContent = themeLabel;

    if (s.cloudUserEmail) {
      this.accountEmailEl.textContent = s.cloudUserEmail;
      this.accountMetaEl.textContent = s.cloudSyncing
        ? 'Syncing...'
        : s.cloudLastSyncedAt > 0
          ? `Synced ${formatTimeAgo(s.cloudLastSyncedAt)}`
          : s.liveMode
            ? 'Live IBAN'
            : 'Sandbox';
      this.cloudPrimaryBtn.textContent = s.cloudSyncing ? 'Syncing' : 'Sync';
      this.cloudSignOutBtn.hidden = false;
      this.cloudPrimaryBtn.style.gridColumn = '';
    } else {
      this.accountEmailEl.textContent = 'Local Workspace';
      this.accountMetaEl.textContent = s.liveMode ? 'Live IBAN enabled' : 'Sandbox mode';
      this.cloudPrimaryBtn.textContent = 'Sign In';
      this.cloudSignOutBtn.hidden = true;
      this.cloudPrimaryBtn.style.gridColumn = '1 / -1';
    }

    const head = el('div', 'np-b-page-head');
    const titleWrap = el('div');
    titleWrap.appendChild(el('h1', undefined, meta.label));
    titleWrap.appendChild(el('p', undefined, meta.subtitle));
    head.appendChild(titleWrap);

    const nodes: HTMLElement[] = [head];
    if (s.pinLocked && this.activeSection !== 'security') {
      const lockBar = el('div', 'np-b-banner np-b-row');
      lockBar.appendChild(el('span', undefined, 'Vault is locked with your 4-digit PIN. Outgoing transfers are paused.'));
      const unlockNav = el('button', 'np-b-btn sm primary', 'Unlock Vault');
      unlockNav.type = 'button';
      unlockNav.addEventListener('click', () => this.navigateTo('security'));
      lockBar.appendChild(unlockNav);
      nodes.push(lockBar);
    } else if (s.pendingAuth && this.activeSection !== 'transfers') {
      const pendingBar = el('div', 'np-b-banner np-b-row');
      pendingBar.appendChild(
        el(
          'span',
          undefined,
          `Live IBAN authorization pending: ${formatEur(s.pendingAuth.amountEur)} to ${s.pendingAuth.destinationMasked} (${s.pendingAuth.bic}).`,
        ),
      );
      const reviewBtn = el('button', 'np-b-btn sm primary', 'Enter 2FA Code');
      reviewBtn.type = 'button';
      reviewBtn.addEventListener('click', () => this.navigateTo('transfers'));
      pendingBar.appendChild(reviewBtn);
      nodes.push(pendingBar);
    } else if (s.statusBanner && this.activeSection !== 'overview') {
      nodes.push(el('div', 'np-b-banner', s.statusBanner));
    }

    switch (this.activeSection) {
      case 'overview':
        nodes.push(...this.buildOverview(s));
        break;
      case 'transfers':
        nodes.push(...this.buildTransfers(s));
        break;
      case 'crypto':
        nodes.push(...this.buildCryptoModule(s));
        break;
      case 'destinations':
        nodes.push(...this.buildDestinations(s));
        break;
      case 'markets':
        nodes.push(...this.buildMarkets(s));
        break;
      case 'statements':
        nodes.push(...this.buildStatements(s));
        break;
      case 'automation':
        nodes.push(...this.buildAutomation(s));
        break;
      case 'security':
        nodes.push(...this.buildSecurity(s));
        break;
    }

    this.containerEl.replaceChildren(...nodes);
  }

  // --------------------------------------------------------------------------
  // 1. Overview
  // --------------------------------------------------------------------------
  private buildOverview(s: MobileSnapshot): HTMLElement[] {
    const out: HTMLElement[] = [];
    const totalEur = totalTreasuryEur(s.balances, s.treasuryBalances, s.rates);
    const cryptoEur =
      s.balances.USDC * s.rates.USDC +
      s.balances.BTC * s.rates.BTC +
      s.balances.ETH * s.rates.ETH;
    const fxEur =
      s.treasuryBalances.USD / Math.max(0.1, s.rates.eurToUsd) +
      s.treasuryBalances.GBP / Math.max(0.1, s.rates.eurToGbp);
    const usedToday = computeDailyOutgoingEur(s.history);
    const pctUsed = Math.min(100, (usedToday / Math.max(1, s.dailyCapEur)) * 100);

    // 4 KPI Cards
    const kpiGrid = el('section', 'np-b-kpi-grid');

    const k1 = el('div', 'np-b-kpi');
    k1.append(
      el('div', 'np-b-kpi-label', 'Total Treasury'),
      el('div', 'np-b-kpi-value', formatEur(totalEur)),
      el('div', 'np-b-kpi-sub', `${s.rates.source} · ${s.liveMode ? 'Live IBAN' : 'Sandbox'}`),
    );

    const k2 = el('div', 'np-b-kpi');
    k2.append(
      el('div', 'np-b-kpi-label', 'EUR Operating'),
      el('div', 'np-b-kpi-value', formatEur(s.balances.EUR)),
      el('div', 'np-b-kpi-sub', `FX reserves ${formatEur(fxEur)}`),
    );

    const k3 = el('div', 'np-b-kpi');
    k3.append(
      el('div', 'np-b-kpi-label', 'Crypto Reserve'),
      el('div', 'np-b-kpi-value', formatEur(cryptoEur)),
      el('div', 'np-b-kpi-sub', `${s.balances.BTC.toFixed(4)} BTC · ${s.balances.ETH.toFixed(2)} ETH`),
    );

    const k4 = el('div', 'np-b-kpi');
    const meter = el('div', 'np-b-meter');
    const fill = el('div');
    fill.style.width = `${pctUsed.toFixed(1)}%`;
    meter.appendChild(fill);
    k4.append(
      el('div', 'np-b-kpi-label', 'Daily Payout Limit'),
      el('div', 'np-b-kpi-value', `${Math.round(pctUsed)}%`),
      el('div', 'np-b-kpi-sub', `${formatEur(usedToday)} of ${formatEur(s.dailyCapEur)}`),
      meter,
    );

    kpiGrid.append(k1, k2, k3, k4);
    out.push(kpiGrid);

    // Split: Area Chart + Pinned Destinations & Quick FX
    const split = el('section', 'np-b-split-main');

    const chartCard = el('div', 'np-b-card');
    const chartHead = el('div', 'np-b-card-head');
    const sig = s.signals[this.chartAsset];
    const chartTitleWrap = el('div');
    chartTitleWrap.appendChild(el('h2', 'np-b-card-title', `${this.chartAsset} / EUR Valuation`));
    const deltaStr = `${sig.changePct >= 0 ? '+' : ''}${sig.changePct.toFixed(2)}%`;
    const priceRow = el('div', 'np-b-card-meta np-b-mono', `${formatEur(sig.priceEur)}  ${deltaStr} (${s.chartTimeframe})`);
    chartTitleWrap.appendChild(priceRow);

    const chartControls = el('div', 'np-b-actions-inline');
    const assetSeg = el('div', 'np-b-seg');
    (['BTC', 'ETH', 'USDC'] as Array<Exclude<AssetSymbol, 'EUR'>>).forEach((asset) => {
      const b = el('button', this.chartAsset === asset ? 'active' : undefined, asset);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.chartAsset = asset;
        this.render();
      });
      assetSeg.appendChild(b);
    });
    const tfSeg = el('div', 'np-b-seg');
    (['24H', '7D', '30D'] as ChartTimeframe[]).forEach((tf) => {
      const b = el('button', s.chartTimeframe === tf ? 'active' : undefined, tf);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.actions.setTimeframe(tf);
        this.render();
      });
      tfSeg.appendChild(b);
    });
    chartControls.append(assetSeg, tfSeg);
    chartHead.append(chartTitleWrap, chartControls);
    chartCard.append(chartHead, buildAreaChartSvg(sig.series, 224, false));

    const sideCard = el('div', 'np-b-card');
    const sideHead = el('div', 'np-b-card-head');
    sideHead.appendChild(el('h2', 'np-b-card-title', 'Pinned Destinations'));
    const manageBtn = el('button', 'np-b-btn sm', 'Manage');
    manageBtn.type = 'button';
    manageBtn.addEventListener('click', () => this.navigateTo('destinations'));
    sideHead.appendChild(manageBtn);
    sideCard.appendChild(sideHead);

    const sortedDest = sortEasyDestinations(s.destinations).slice(0, 4);
    if (sortedDest.length === 0) {
      sideCard.appendChild(el('div', 'np-b-empty', 'No saved destinations yet.'));
    } else {
      const list = el('div', 'np-b-list');
      sortedDest.forEach((d) => {
        const row = el('div', 'np-b-list-row');
        const info = el('div');
        info.style.minWidth = '0';
        const titleTxt = d.isDefault ? `${d.label} (Default)` : d.label;
        info.appendChild(el('div', 'np-b-list-title', titleTxt));
        info.appendChild(el('div', 'np-b-list-sub np-b-mono', `${d.recipient} · ${maskDestination(d.address, d.type)}`));
        const useBtn = el('button', 'np-b-btn sm', 'Use');
        useBtn.type = 'button';
        useBtn.addEventListener('click', () => {
          this.actions.loadDestinationToSend(d);
          this.navigateTo('transfers');
        });
        row.append(info, useBtn);
        list.appendChild(row);
      });
      sideCard.appendChild(list);
    }

    const fxDividerHead = el('div', 'np-b-card-head');
    fxDividerHead.appendChild(el('h3', 'np-b-card-title', 'Quick FX Reserve'));
    fxDividerHead.appendChild(
      el('span', 'np-b-card-meta np-b-mono', `USD ${formatFiat(s.treasuryBalances.USD, 'USD')} · GBP ${formatFiat(s.treasuryBalances.GBP, 'GBP')}`),
    );
    const fxBtns = el('div', 'np-b-actions-inline');
    const toUsd = el('button', 'np-b-btn sm', '€500 → USD');
    toUsd.type = 'button';
    toUsd.addEventListener('click', () => {
      this.actions.convertTreasury('eur_to_usd');
      this.render();
    });
    const toGbp = el('button', 'np-b-btn sm', '€500 → GBP');
    toGbp.type = 'button';
    toGbp.addEventListener('click', () => {
      this.actions.convertTreasury('eur_to_gbp');
      this.render();
    });
    fxBtns.append(toUsd, toGbp);
    sideCard.append(fxDividerHead, fxBtns);

    split.append(chartCard, sideCard);
    out.push(split);

    // Recent Activity Table
    const tableCard = el('section', 'np-b-card');
    const tHead = el('div', 'np-b-card-head');
    tHead.appendChild(el('h2', 'np-b-card-title', 'Recent Activity'));
    const viewAllBtn = el('button', 'np-b-btn sm', 'View all statements');
    viewAllBtn.type = 'button';
    viewAllBtn.addEventListener('click', () => this.navigateTo('statements'));
    tHead.appendChild(viewAllBtn);
    tableCard.appendChild(tHead);

    tableCard.appendChild(this.buildHistoryTable(s.history.slice(0, 8)));
    out.push(tableCard);

    return out;
  }

  private buildHistoryTable(rows: TransferRecord[], includeFee = false): HTMLElement {
    if (rows.length === 0) {
      return el('div', 'np-b-empty', 'No transactions match this view.');
    }
    const wrap = el('div', 'np-b-table-wrap');
    const table = el('table', 'np-b-table');
    const thead = el('thead');
    const hr = el('tr');
    const headers = includeFee
      ? ['Date', 'Recipient', 'Account', 'Rail', 'Reference', 'Status', 'Fee', 'Amount', 'Docs']
      : ['Date', 'Recipient', 'Rail', 'Reference', 'Status', 'Amount'];
    headers.forEach((h) => {
      const th = el('th', h === 'Fee' || h === 'Amount' ? 'num' : undefined, h);
      if (h === 'Docs') th.style.textAlign = 'right';
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    const tbody = el('tbody');

    rows.forEach((tx) => {
      const tr = el('tr');
      tr.appendChild(el('td', 'np-b-mono', formatDateShort(tx.timestamp)));
      tr.appendChild(el('td', undefined, tx.recipient));
      if (includeFee) {
        tr.appendChild(el('td', 'np-b-mono', tx.destinationMasked));
      }
      tr.appendChild(el('td', undefined, tx.railLabel));
      tr.appendChild(el('td', 'np-b-mono', tx.refCode));
      tr.appendChild(el('td', statusClass(tx.status), tx.status));
      if (includeFee) {
        tr.appendChild(el('td', 'num', formatEur(tx.feeEur)));
      }
      const amtText = tx.targetCurrency && tx.targetCurrency !== 'EUR'
        ? `${formatEur(tx.amountEur)} (${tx.targetCurrency})`
        : formatEur(tx.amountEur);
      tr.appendChild(el('td', 'num', amtText));
      if (includeFee) {
        const docTd = el('td');
        docTd.style.textAlign = 'right';
        docTd.style.whiteSpace = 'nowrap';
        const docWrap = el('div', 'np-b-actions-inline');
        docWrap.style.justifyContent = 'flex-end';
        const rBtn = el('button', 'np-b-btn sm', 'Receipt');
        rBtn.type = 'button';
        rBtn.addEventListener('click', () => this.actions.downloadReceipt(tx));
        docWrap.appendChild(rBtn);
        if (tx.isoXmlPayload || ['sepa_instant', 'swift_lowfee', 'usdc_to_iban', 'btc_to_iban', 'eth_to_iban', 'batch_iban'].includes(tx.railId)) {
          const xBtn = el('button', 'np-b-btn sm', 'XML');
          xBtn.type = 'button';
          xBtn.addEventListener('click', () => this.actions.downloadTxXml(tx));
          docWrap.appendChild(xBtn);
        }
        docTd.appendChild(docWrap);
        tr.appendChild(docTd);
      }
      tbody.appendChild(tr);
    });

    table.append(thead, tbody);
    wrap.appendChild(table);
    return wrap;
  }

  // --------------------------------------------------------------------------
  // 2. Transfers (Send Fiat/Crypto + Receive IBAN Fiat)
  // --------------------------------------------------------------------------
  private buildTransfers(s: MobileSnapshot): HTMLElement[] {
    const modeBar = el('div', 'np-b-toolbar');
    const modeTabs = el('div', 'np-b-seg');
    const sendTab = el('button', this.transferMode === 'send' ? 'active' : undefined, 'Send Transfer');
    sendTab.type = 'button';
    sendTab.addEventListener('click', () => {
      this.transferMode = 'send';
      this.render();
    });
    const recvTab = el('button', this.transferMode === 'receive' ? 'active' : undefined, 'Receive IBAN (Fiat)');
    recvTab.type = 'button';
    recvTab.addEventListener('click', () => {
      this.transferMode = 'receive';
      this.render();
    });
    modeTabs.append(sendTab, recvTab);

    const gwStatus = el(
      'span',
      s.liveMode ? 'np-b-status-ok np-b-mono' : 'np-b-card-meta np-b-mono',
      `Mode: ${s.liveMode ? 'LIVE IBAN' : 'SANDBOX'} · Gateway: ${s.gatewayMode.toUpperCase()}`,
    );
    modeBar.append(modeTabs, gwStatus);

    if (this.transferMode === 'receive') {
      return [modeBar, ...this.buildIbanReceive(s)];
    }

    const rail = getRail(s.activeRailId);
    const quote = computeQuote(
      rail,
      s.amountEur,
      s.rates,
      s.activeFeeTierId,
      s.activeNetworkId,
    );
    const fxMult = (curr: FiatCurrency) =>
      curr === 'USD' ? s.rates.eurToUsd : curr === 'GBP' ? s.rates.eurToGbp : 1;

    const split = el('section', 'np-b-split-main');

    // Left: Structured Transfer Form
    const formCard = el('div', 'np-b-card');
    const head = el('div', 'np-b-card-head');
    head.appendChild(el('h2', 'np-b-card-title', 'Transfer Details'));
    const modeSeg = el('div', 'np-b-seg');
    const sandBtn = el('button', !s.liveMode ? 'active' : undefined, 'Sandbox');
    sandBtn.type = 'button';
    sandBtn.addEventListener('click', () => {
      this.actions.setLiveMode(false);
      this.render();
    });
    const liveBtn = el('button', s.liveMode ? 'active' : undefined, 'Live IBAN');
    liveBtn.type = 'button';
    liveBtn.addEventListener('click', () => {
      this.actions.setLiveMode(true);
      this.render();
    });
    modeSeg.append(sandBtn, liveBtn);
    head.appendChild(modeSeg);
    formCard.appendChild(head);

    // Rail selector
    const railField = el('div', 'np-b-field');
    railField.appendChild(el('label', 'np-b-label', 'Payment Rail'));
    const railSeg = el('div', 'np-b-seg');
    railSeg.style.flexWrap = 'wrap';
    BANK_RAILS.forEach((r) => {
      const b = el('button', s.activeRailId === r.id ? 'active' : undefined, r.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.actions.selectRail(r.id);
        this.render();
      });
      railSeg.appendChild(b);
    });
    railField.appendChild(railSeg);
    formCard.appendChild(railField);

    // Fee Tier selector for IBAN rails, Network selector for Crypto Wallet rail
    if (rail.destinationType === 'iban') {
      const tierField = el('div', 'np-b-field');
      tierField.appendChild(el('label', 'np-b-label', 'Settlement Speed & Fee Tier'));
      const tierSeg = el('div', 'np-b-seg');
      tierSeg.style.flexWrap = 'wrap';
      FEE_TIERS.forEach((tier) => {
        const b = el('button', s.activeFeeTierId === tier.id ? 'active' : undefined, `${tier.shortLabel} (${tier.eta})`);
        b.type = 'button';
        b.addEventListener('click', () => {
          this.actions.setFeeTier(tier.id as FeeTierId);
          this.render();
        });
        tierSeg.appendChild(b);
      });
      tierField.appendChild(tierSeg);
      formCard.appendChild(tierField);
    } else if (rail.destinationType === 'wallet') {
      const netField = el('div', 'np-b-field');
      netField.appendChild(el('label', 'np-b-label', 'Blockchain Network'));
      const netSel = el('select', 'np-b-select') as HTMLSelectElement;
      CRYPTO_NETWORKS.forEach((net) => {
        const o = el('option', undefined, `${net.name} · est. ${formatEur(net.estimatedFeeEur)} · ${net.eta}`);
        o.value = net.id;
        o.selected = s.activeNetworkId === net.id;
        netSel.appendChild(o);
      });
      netSel.addEventListener('change', () => {
        this.actions.setCryptoNetwork(netSel.value as CryptoNetworkId);
        this.render();
      });
      netField.appendChild(netSel);
      formCard.appendChild(netField);
    }

    const grid = el('div', 'np-b-form-grid');

    // Destination
    const destField = el('div', 'np-b-field full');
    destField.appendChild(
      el(
        'label',
        'np-b-label',
        rail.destinationType === 'iban'
          ? 'Beneficiary IBAN'
          : rail.destinationType === 'stripe'
            ? 'Stripe Account ID or Email'
            : 'Crypto Wallet Address',
      ),
    );
    const destInput = el('input', 'np-b-input mono') as HTMLInputElement;
    destInput.type = 'text';
    destInput.value = s.destinationValue;
    destInput.placeholder =
      rail.destinationType === 'iban'
        ? 'NL91 ABNA 0417 1643 00'
        : rail.destinationType === 'stripe'
          ? 'acct_... or name@company.com'
          : '0x... or bc1...';
    const destHint = el('div', 'np-b-hint');
    const updateDestHint = (val: string) => {
      if (!val.trim()) {
        destHint.className = 'np-b-hint';
        destHint.textContent = 'Enter a beneficiary account or pick a saved Easy Payout destination.';
        return;
      }
      if (rail.destinationType === 'iban') {
        const res = validateIban(val);
        if (res.valid) {
          const bank = lookupBankByIban(res.normalized);
          destHint.className = 'np-b-hint ok';
          destHint.textContent = `Valid IBAN · ${bank.bankName}`;
        } else {
          destHint.className = 'np-b-hint err';
          destHint.textContent = res.message || 'Invalid IBAN checksum.';
        }
      } else if (rail.destinationType === 'stripe') {
        const res = validateStripeDestination(val);
        destHint.className = res.valid ? 'np-b-hint ok' : 'np-b-hint err';
        destHint.textContent = res.valid ? `Valid Stripe destination (${res.kind})` : (res.message || 'Invalid Stripe destination.');
      } else {
        const res = validateCryptoWallet(val);
        destHint.className = res.valid ? 'np-b-hint ok' : 'np-b-hint err';
        destHint.textContent = res.valid ? `Valid ${res.countryName} address` : (res.message || 'Invalid wallet address.');
      }
    };
    updateDestHint(s.destinationValue);
    destInput.addEventListener('input', () => {
      this.actions.setDestination(destInput.value);
      updateDestHint(destInput.value);
    });
    destField.append(destInput, destHint);
    grid.appendChild(destField);

    // Recipient
    const recField = el('div', 'np-b-field');
    recField.appendChild(el('label', 'np-b-label', 'Recipient Name'));
    const recInput = el('input', 'np-b-input') as HTMLInputElement;
    recInput.type = 'text';
    recInput.value = s.recipientValue;
    recInput.placeholder = 'Acme Treasury B.V.';
    recInput.addEventListener('input', () => this.actions.setRecipient(recInput.value));
    recField.appendChild(recInput);
    grid.appendChild(recField);

    // Amount
    const amtField = el('div', 'np-b-field');
    amtField.appendChild(el('label', 'np-b-label', 'Amount (EUR)'));
    const amtInput = el('input', 'np-b-input mono') as HTMLInputElement;
    amtInput.type = 'number';
    amtInput.min = '10';
    amtInput.step = '10';
    amtInput.value = String(s.amountEur);
    const quoteAmountEl = el('span', 'np-b-mono', formatEur(s.amountEur));
    const quoteFeeEl = el('span', 'np-b-mono', formatEur(quote.feeEur));
    const quoteNetEl = el('span', 'np-b-mono', formatFiat(quote.netEur * fxMult(s.activePayoutCurrency), s.activePayoutCurrency));
    const refreshQuoteLines = (amt: number) => {
      const q = computeQuote(
        rail,
        amt,
        s.rates,
        s.activeFeeTierId,
        s.activeNetworkId,
      );
      quoteAmountEl.textContent = formatEur(amt);
      quoteFeeEl.textContent = formatEur(q.feeEur);
      quoteNetEl.textContent = formatFiat(q.netEur * fxMult(s.activePayoutCurrency), s.activePayoutCurrency);
    };
    amtInput.addEventListener('input', () => {
      const val = Math.max(10, Number(amtInput.value) || 0);
      this.actions.setAmountEur(val);
      refreshQuoteLines(val);
    });
    amtField.appendChild(amtInput);
    grid.appendChild(amtField);

    // Currency
    const currField = el('div', 'np-b-field');
    currField.appendChild(el('label', 'np-b-label', 'Settlement Currency'));
    const currSelect = el('select', 'np-b-select') as HTMLSelectElement;
    (['EUR', 'USD', 'GBP'] as FiatCurrency[]).forEach((c) => {
      const opt = el('option', undefined, c);
      opt.value = c;
      opt.selected = s.activePayoutCurrency === c;
      currSelect.appendChild(opt);
    });
    currSelect.addEventListener('change', () => {
      this.actions.setPayoutCurrency(currSelect.value as FiatCurrency);
      this.render();
    });
    currField.appendChild(currSelect);
    grid.appendChild(currField);

    // BIC (required in Live IBAN mode)
    if (rail.destinationType === 'iban') {
      const bicField = el('div', 'np-b-field');
      bicField.appendChild(
        el('label', 'np-b-label', s.liveMode ? 'BIC / SWIFT (required for Live IBAN)' : 'BIC / SWIFT (optional)'),
      );
      const bicInput = el('input', 'np-b-input mono') as HTMLInputElement;
      bicInput.type = 'text';
      bicInput.value = s.bicOverride;
      bicInput.placeholder = 'ABNANL2A';
      const bicHint = el('div', 'np-b-hint');
      const refreshBicHint = (raw: string) => {
        const clean = raw.trim().toUpperCase();
        if (clean) {
          const valid = validateBic(clean);
          bicHint.className = valid ? 'np-b-hint ok' : 'np-b-hint err';
          bicHint.textContent = valid
            ? `Valid ISO 9362 BIC (${clean})`
            : 'BIC/SWIFT must be 8 or 11 valid ISO 9362 characters.';
        } else if (s.liveMode) {
          const ibanCheck = validateIban(s.destinationValue);
          const bank = ibanCheck.valid ? lookupBankByIban(ibanCheck.normalized) : null;
          bicHint.className = 'np-b-hint warn';
          bicHint.textContent = bank
            ? `Required in Live mode · Detected bank BIC: ${bank.bic}`
            : 'Required in Live mode (8 or 11 chars, ISO 9362).';
        } else {
          bicHint.className = 'np-b-hint';
          bicHint.textContent = 'Auto-detected from IBAN when left blank in Sandbox mode.';
        }
      };
      refreshBicHint(s.bicOverride);
      bicInput.addEventListener('input', () => {
        const clean = bicInput.value.toUpperCase();
        this.actions.setBic(clean);
        refreshBicHint(clean);
      });
      bicField.append(bicInput, bicHint);
      if (s.liveMode && !s.bicOverride.trim()) {
        const ibanCheck = validateIban(s.destinationValue);
        if (ibanCheck.valid) {
          const bank = lookupBankByIban(ibanCheck.normalized);
          const useBicBtn = el('button', 'np-b-btn sm', `Use ${bank.bic}`);
          useBicBtn.type = 'button';
          useBicBtn.style.alignSelf = 'flex-start';
          useBicBtn.addEventListener('click', () => {
            this.actions.setBic(bank.bic);
            this.render();
          });
          bicField.appendChild(useBicBtn);
        }
      }
      grid.appendChild(bicField);
    }

    // Remittance Reference
    const remField = el('div', 'np-b-field full');
    remField.appendChild(el('label', 'np-b-label', 'Remittance Reference'));
    const remInput = el('input', 'np-b-input') as HTMLInputElement;
    remInput.type = 'text';
    remInput.value = s.remittanceValue;
    remInput.placeholder = 'Invoice #2027-0142';
    remInput.addEventListener('input', () => this.actions.setRemittance(remInput.value));
    remField.appendChild(remInput);
    grid.appendChild(remField);

    formCard.appendChild(grid);

    if (rail.destinationType === 'iban' && s.liveMode && !s.pendingAuth) {
      formCard.appendChild(
        el(
          'div',
          'np-b-hint warn',
          'Live IBAN check: clicking below validates the BIC, computes the ISO 20022 SHA-256 digest, and generates a 6-digit 2FA confirmation code.',
        ),
      );
    }

    // Presets + Submit
    const presetRow = el('div', 'np-b-toolbar');
    const presets = el('div', 'np-b-actions-inline');
    [250, 1000, 2500, 5000].forEach((amt) => {
      const pb = el('button', 'np-b-btn sm', `€${amt.toLocaleString()}`);
      pb.type = 'button';
      pb.addEventListener('click', () => {
        this.actions.setAmountEur(amt);
        amtInput.value = String(amt);
        refreshQuoteLines(amt);
      });
      presets.appendChild(pb);
    });
    const submitBtn = el(
      'button',
      'np-b-btn primary',
      rail.destinationType === 'iban' && s.liveMode
        ? 'Generate SHA-256 & 2FA Code'
        : 'Execute Transfer',
    );
    submitBtn.type = 'button';
    submitBtn.addEventListener('click', async () => {
      await this.actions.submitPayout();
      this.render();
    });
    presetRow.append(presets, submitBtn);
    formCard.appendChild(presetRow);

    // Live IBAN Authorization Panel (SHA-256 digest + 6-digit 2FA confirmation)
    if (rail.destinationType === 'iban' && s.pendingAuth) {
      const auth = s.pendingAuth;
      const authPanel = el('div', 'np-b-auth-panel');
      const authHead = el('div', 'np-b-row');
      authHead.appendChild(el('strong', 'np-b-card-title', 'Live IBAN Authorization Required'));
      authHead.appendChild(el('span', 'np-b-status-warn', 'Pending 2FA'));
      authPanel.appendChild(authHead);

      authPanel.appendChild(
        el(
          'div',
          'np-b-hint',
          `Verify ${formatEur(auth.amountEur)} to ${auth.destinationMasked} · ${auth.bankName} (BIC ${auth.bic}) · Ref ${auth.remittanceRef}`,
        ),
      );

      const digestWrap = el('div', 'np-b-field');
      digestWrap.appendChild(el('span', 'np-b-label', 'ISO 20022 SHA-256 Integrity Digest'));
      digestWrap.appendChild(el('div', 'np-b-auth-digest', auth.hash));
      authPanel.appendChild(digestWrap);

      const challengeWrap = el('div', 'np-b-field');
      challengeWrap.appendChild(el('span', 'np-b-label', 'Local 2FA Challenge Code'));
      challengeWrap.appendChild(el('div', 'np-b-auth-code', auth.code));
      authPanel.appendChild(challengeWrap);

      const verifyBar = el('div', 'np-b-toolbar');
      const codeInput = el('input', 'np-b-input mono') as HTMLInputElement;
      codeInput.type = 'text';
      codeInput.inputMode = 'numeric';
      codeInput.maxLength = 6;
      codeInput.placeholder = 'Enter 6-digit code';
      codeInput.style.maxWidth = '200px';
      codeInput.value = this.authCodeDraft;
      codeInput.addEventListener('input', () => {
        this.authCodeDraft = codeInput.value.replace(/\D/g, '').slice(0, 6);
        codeInput.value = this.authCodeDraft;
      });
      codeInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          this.actions.confirmLiveAuth(this.authCodeDraft);
          this.authCodeDraft = '';
          this.render();
        }
      });

      const verifyBtns = el('div', 'np-b-actions-inline');
      const confirmBtn = el('button', 'np-b-btn primary', 'Confirm & Send');
      confirmBtn.type = 'button';
      confirmBtn.addEventListener('click', () => {
        this.actions.confirmLiveAuth(this.authCodeDraft);
        this.authCodeDraft = '';
        this.render();
      });
      const cancelBtn = el('button', 'np-b-btn', 'Cancel');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        this.authCodeDraft = '';
        this.actions.cancelLiveAuth();
        this.render();
      });
      verifyBtns.append(confirmBtn, cancelBtn);
      verifyBar.append(codeInput, verifyBtns);
      authPanel.appendChild(verifyBar);

      formCard.appendChild(authPanel);
    }

    // Right column: Quote + Saved Easy Payouts
    const rightCol = el('div');
    rightCol.style.display = 'flex';
    rightCol.style.flexDirection = 'column';
    rightCol.style.gap = '20px';

    const quoteCard = el('div', 'np-b-card');
    const qHead = el('div', 'np-b-card-head');
    qHead.appendChild(el('h2', 'np-b-card-title', 'Quote Summary'));
    qHead.appendChild(el('span', 'np-b-card-meta', rail.shortLabel));
    const qList = el('div');
    const makeQRow = (label: string, valueNode: HTMLElement | string) => {
      const r = el('div', 'np-b-quote-row');
      r.appendChild(el('span', undefined, label));
      if (typeof valueNode === 'string') {
        r.appendChild(el('span', 'np-b-mono', valueNode));
      } else {
        r.appendChild(valueNode);
      }
      return r;
    };
    qList.append(
      makeQRow('Transfer amount', quoteAmountEl),
      makeQRow('Rail & network fee', quoteFeeEl),
      makeQRow('Estimated arrival', quote.etaLabel),
      makeQRow('Savings vs bank', el('span', 'np-b-status-ok np-b-mono', formatEur(quote.savingsEur))),
      makeQRow('Execution mode', s.liveMode ? `Live (${s.gatewayMode})` : 'Sandbox simulation'),
      makeQRow('Recipient receives', quoteNetEl),
    );
    quoteCard.append(qHead, qList);

    const savedCard = el('div', 'np-b-card');
    const sHead = el('div', 'np-b-card-head');
    sHead.appendChild(el('h2', 'np-b-card-title', 'Easy Payout Destinations'));
    const addLink = el('button', 'np-b-btn sm', 'Add new');
    addLink.type = 'button';
    addLink.addEventListener('click', () => this.navigateTo('destinations'));
    sHead.appendChild(addLink);
    savedCard.appendChild(sHead);

    const dests = sortEasyDestinations(s.destinations).slice(0, 6);
    if (dests.length === 0) {
      savedCard.appendChild(el('div', 'np-b-empty', 'Save frequently used beneficiaries for one-tap transfers.'));
    } else {
      const list = el('div', 'np-b-list');
      dests.forEach((d) => {
        const row = el('div', 'np-b-list-row');
        const info = el('div');
        info.style.minWidth = '0';
        info.appendChild(el('div', 'np-b-list-title', d.isDefault ? `${d.label} (Default)` : d.label));
        info.appendChild(el('div', 'np-b-list-sub np-b-mono', maskDestination(d.address, d.type)));
        const loadBtn = el('button', 'np-b-btn sm', 'Load');
        loadBtn.type = 'button';
        loadBtn.addEventListener('click', () => {
          this.actions.loadDestinationToSend(d);
          this.render();
        });
        row.append(info, loadBtn);
        list.appendChild(row);
      });
      savedCard.appendChild(list);
    }

    rightCol.append(quoteCard, savedCard);
    split.append(formCard, rightCol);
    return [modeBar, split];
  }

  private copyValue(key: string, value: string): void {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(value).catch(() => {});
    }
    this.copiedField = key;
    if (this.copiedTimer) window.clearTimeout(this.copiedTimer);
    this.copiedTimer = window.setTimeout(() => {
      if (this.copiedField === key) {
        this.copiedField = null;
        this.render();
      }
    }, 1800);
    this.render();
  }

  private buildIbanReceive(s: MobileSnapshot): HTMLElement[] {
    const split = el('section', 'np-b-split-main');

    // Left: Vault Receiving IBAN + QR + Low-Fee Schedule
    const detailsCard = el('div', 'np-b-card');
    const dHead = el('div', 'np-b-card-head');
    dHead.appendChild(el('h2', 'np-b-card-title', 'Receiving IBAN Account Details'));
    dHead.appendChild(el('span', 'np-b-status-ok', s.liveMode ? 'Live Ready' : 'Sandbox'));
    detailsCard.appendChild(dHead);

    const qrRow = el('div', 'np-b-qr-row');
    const qrPayload = `BCD\n002\n1\nSCT\n${VAULT_RECEIVING_BIC}\n${VAULT_ACCOUNT_HOLDER}\n${VAULT_RECEIVING_IBAN.replace(/\s+/g, '')}`;
    qrRow.appendChild(buildQrMatrixSvg(qrPayload, 136));

    const metaList = el('div', 'np-b-list np-b-qr-meta');
    const mkRow = (label: string, val: string, copyKey?: string) => {
      const r = el('div', 'np-b-list-row');
      const left = el('div');
      left.appendChild(el('div', 'np-b-list-sub', label));
      left.appendChild(el('div', 'np-b-list-title np-b-mono', val));
      r.appendChild(left);
      if (copyKey) {
        const b = el('button', 'np-b-btn sm', this.copiedField === copyKey ? 'Copied' : 'Copy');
        b.type = 'button';
        b.addEventListener('click', () => this.copyValue(copyKey, val));
        r.appendChild(b);
      }
      return r;
    };
    metaList.append(
      mkRow('Account Holder', VAULT_ACCOUNT_HOLDER),
      mkRow('IBAN (SEPA & SWIFT)', VAULT_RECEIVING_IBAN, 'vault-iban'),
      mkRow('BIC / SWIFT', VAULT_RECEIVING_BIC, 'vault-bic'),
    );
    qrRow.appendChild(metaList);
    detailsCard.appendChild(qrRow);

    const feeHead = el('div', 'np-b-card-head');
    feeHead.appendChild(el('h3', 'np-b-card-title', 'Low Incoming Fiat Fee Schedule'));
    const feeList = el('div');
    const feeRow = (label: string, val: string) => {
      const r = el('div', 'np-b-quote-row');
      r.append(el('span', undefined, label), el('span', 'np-b-mono', val));
      return r;
    };
    feeList.append(
      feeRow('SEPA Instant / Credit (EUR)', '€0.00 (Free)'),
      feeRow('SWIFT / USD / GBP incoming', '0.25% (min €0.50, max €6.50)'),
      feeRow('Typical bank wire fee comparison', '€15.00 – €35.00'),
    );
    detailsCard.append(feeHead, feeList);

    // Right: Record / Receive Incoming IBAN Transfer Form
    const formCard = el('div', 'np-b-card');
    const fHead = el('div', 'np-b-card-head');
    fHead.appendChild(el('h2', 'np-b-card-title', 'Receive Incoming IBAN Payment'));
    formCard.appendChild(fHead);

    const grid = el('div', 'np-b-form-grid');
    const sNameF = el('div', 'np-b-field');
    sNameF.appendChild(el('label', 'np-b-label', 'Sender Name'));
    const sNameIn = el('input', 'np-b-input') as HTMLInputElement;
    sNameIn.placeholder = 'Client GmbH';
    sNameIn.value = this.recvSenderName;
    sNameIn.addEventListener('input', () => {
      this.recvSenderName = sNameIn.value;
    });
    sNameF.appendChild(sNameIn);

    const sIbanF = el('div', 'np-b-field');
    sIbanF.appendChild(el('label', 'np-b-label', 'Sender IBAN'));
    const sIbanIn = el('input', 'np-b-input mono') as HTMLInputElement;
    sIbanIn.placeholder = 'DE89 3704 0044 0532 0130 00';
    sIbanIn.value = this.recvSenderIban;
    const ibanHint = el('div', 'np-b-hint');
    const refreshRecvHint = (v: string) => {
      if (!v.trim()) {
        ibanHint.className = 'np-b-hint';
        ibanHint.textContent = 'Validated with ISO 13616 checksum.';
        return;
      }
      const c = validateIban(v);
      ibanHint.className = c.valid ? 'np-b-hint ok' : 'np-b-hint err';
      ibanHint.textContent = c.valid ? `Valid IBAN · ${lookupBankByIban(c.normalized).bankName}` : c.message;
    };
    refreshRecvHint(this.recvSenderIban);
    sIbanIn.addEventListener('input', () => {
      this.recvSenderIban = sIbanIn.value;
      refreshRecvHint(sIbanIn.value);
      updateFeeCalc();
    });
    sIbanF.append(sIbanIn, ibanHint);

    const amtF = el('div', 'np-b-field');
    amtF.appendChild(el('label', 'np-b-label', 'Amount'));
    const amtIn = el('input', 'np-b-input mono') as HTMLInputElement;
    amtIn.type = 'number';
    amtIn.min = '1';
    amtIn.value = this.recvAmount;
    amtF.appendChild(amtIn);

    const curF = el('div', 'np-b-field');
    curF.appendChild(el('label', 'np-b-label', 'Currency'));
    const curSel = el('select', 'np-b-select') as HTMLSelectElement;
    (['EUR', 'USD', 'GBP'] as FiatCurrency[]).forEach((c) => {
      const o = el('option', undefined, c);
      o.value = c;
      o.selected = this.recvCurrency === c;
      curSel.appendChild(o);
    });
    curF.appendChild(curSel);

    const refF = el('div', 'np-b-field full');
    refF.appendChild(el('label', 'np-b-label', 'Payment Reference (optional)'));
    const refIn = el('input', 'np-b-input') as HTMLInputElement;
    refIn.placeholder = 'Invoice #2027-0201';
    refIn.value = this.recvReference;
    refIn.addEventListener('input', () => {
      this.recvReference = refIn.value;
    });
    refF.appendChild(refIn);

    grid.append(sNameF, sIbanF, amtF, curF, refF);
    formCard.appendChild(grid);

    const feeCalcEl = el('div', 'np-b-hint ok');
    const updateFeeCalc = () => {
      const amt = Math.max(0, Number(amtIn.value) || 0);
      const cur = curSel.value as FiatCurrency;
      const fxPerEur = cur === 'USD' ? s.rates.eurToUsd : cur === 'GBP' ? s.rates.eurToGbp : 1;
      const ibanCheck = this.recvSenderIban.trim() ? validateIban(this.recvSenderIban) : null;
      const isNonSepaIban = Boolean(ibanCheck && ibanCheck.valid && ibanCheck.countryCode === 'GB');
      const isSepa = cur === 'EUR' && !isNonSepaIban;
      const amtEur = amt / Math.max(0.1, fxPerEur);
      const feeEur = isSepa ? 0 : Number(Math.min(6.5, Math.max(0.5, amtEur * 0.0025)).toFixed(2));
      const netCur = Math.max(0, amt - feeEur * fxPerEur);
      feeCalcEl.textContent = isSepa
        ? `Estimated incoming SEPA fee: €0.00 · You receive ${formatFiat(netCur, 'EUR')}`
        : `Estimated incoming fee: ${formatEur(feeEur)} · You receive ~${formatFiat(netCur, cur)}`;
    };
    updateFeeCalc();
    amtIn.addEventListener('input', () => {
      this.recvAmount = amtIn.value;
      updateFeeCalc();
    });
    curSel.addEventListener('change', () => {
      this.recvCurrency = curSel.value as FiatCurrency;
      updateFeeCalc();
    });
    formCard.appendChild(feeCalcEl);

    const submitRecv = el('button', 'np-b-btn primary', 'Receive Fiat to Balance');
    submitRecv.type = 'button';
    submitRecv.addEventListener('click', async () => {
      submitRecv.disabled = true;
      const origText = submitRecv.textContent;
      submitRecv.textContent = 'Processing…';
      try {
        const rawAmt = Number(this.recvAmount) || 0;
        const cur = this.recvCurrency;
        const fxPerEur = cur === 'USD' ? s.rates.eurToUsd : cur === 'GBP' ? s.rates.eurToGbp : 1;
        const res = await this.actions.receiveIbanFiat(
          this.recvSenderName,
          this.recvSenderIban,
          rawAmt,
          cur,
          this.recvReference,
        );
        if (res.ok) {
          const feeEur = res.feeEur ?? 0;
          const netCur = Math.max(0, rawAmt - feeEur * fxPerEur);
          const creditLabel =
            cur === 'EUR'
              ? formatEur(res.netEur ?? netCur)
              : `${formatFiat(netCur, cur)} (${formatEur(res.netEur ?? 0)})`;
          this.recvFeedback = `Credited ${creditLabel} net (fee ${formatEur(feeEur)}) · Ref ${res.refCode ?? ''}`;
          this.recvFeedbackKind = 'ok';
          this.recvSenderName = '';
          this.recvSenderIban = '';
          this.recvReference = '';
        } else {
          this.recvFeedback = res.error || 'Could not process incoming IBAN transfer.';
          this.recvFeedbackKind = 'err';
        }
      } finally {
        submitRecv.disabled = false;
        submitRecv.textContent = origText;
      }
      this.render();
    });
    formCard.appendChild(submitRecv);

    if (this.recvFeedback) {
      formCard.appendChild(el('div', `np-b-hint ${this.recvFeedbackKind}`, this.recvFeedback));
    }

    split.append(detailsCard, formCard);
    return [split];
  }

  // --------------------------------------------------------------------------
  // 3. Destinations (Easy Payout Destinations)
  // --------------------------------------------------------------------------
  private buildDestinations(s: MobileSnapshot): HTMLElement[] {
    const out: HTMLElement[] = [];

    // Add Destination Card
    const addCard = el('section', 'np-b-card');
    const addHead = el('div', 'np-b-card-head');
    addHead.appendChild(el('h2', 'np-b-card-title', 'Add Payout Destination'));
    const typeSeg = el('div', 'np-b-seg');
    const typeOpts: Array<{id: 'iban' | 'wallet' | 'stripe'; label: string}> = [
      {id: 'iban', label: 'IBAN / SEPA'},
      {id: 'wallet', label: 'Crypto'},
      {id: 'stripe', label: 'Stripe'},
    ];
    typeOpts.forEach((t) => {
      const b = el('button', this.destDraftType === t.id ? 'active' : undefined, t.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.destDraftType = t.id;
        this.destFeedback = '';
        this.render();
      });
      typeSeg.appendChild(b);
    });
    addHead.appendChild(typeSeg);
    addCard.appendChild(addHead);

    const formGrid = el('div', 'np-b-form-grid');

    const labelField = el('div', 'np-b-field');
    labelField.appendChild(el('label', 'np-b-label', 'Short Label'));
    const labelInput = el('input', 'np-b-input') as HTMLInputElement;
    labelInput.type = 'text';
    labelInput.value = this.destDraftLabel;
    labelInput.placeholder = 'Payroll Vault NL';
    labelInput.addEventListener('input', () => {
      this.destDraftLabel = labelInput.value;
    });
    labelField.appendChild(labelInput);

    const recField = el('div', 'np-b-field');
    recField.appendChild(el('label', 'np-b-label', 'Recipient Name'));
    const recInput = el('input', 'np-b-input') as HTMLInputElement;
    recInput.type = 'text';
    recInput.value = this.destDraftRecipient;
    recInput.placeholder = 'Example Holdings B.V.';
    recInput.addEventListener('input', () => {
      this.destDraftRecipient = recInput.value;
    });
    recField.appendChild(recInput);

    const addrField = el('div', 'np-b-field full');
    addrField.appendChild(
      el(
        'label',
        'np-b-label',
        this.destDraftType === 'iban'
          ? 'IBAN'
          : this.destDraftType === 'stripe'
            ? 'Stripe Account ID or Email'
            : 'Wallet Address',
      ),
    );
    const addrInput = el('input', 'np-b-input mono') as HTMLInputElement;
    addrInput.type = 'text';
    addrInput.value = this.destDraftAddress;
    addrInput.placeholder =
      this.destDraftType === 'iban'
        ? 'NL91 ABNA 0417 1643 00'
        : this.destDraftType === 'stripe'
          ? 'acct_... or finance@company.com'
          : '0x... or bc1...';
    const addrHint = el('div', 'np-b-hint');
    const checkAddr = (val: string) => {
      if (!val.trim()) {
        addrHint.className = 'np-b-hint';
        addrHint.textContent = 'Validated automatically before saving.';
        return;
      }
      if (this.destDraftType === 'iban') {
        const res = validateIban(val);
        addrHint.className = res.valid ? 'np-b-hint ok' : 'np-b-hint err';
        addrHint.textContent = res.valid ? `Valid IBAN (${res.countryCode})` : (res.message || 'Invalid IBAN.');
      } else if (this.destDraftType === 'stripe') {
        const res = validateStripeDestination(val);
        addrHint.className = res.valid ? 'np-b-hint ok' : 'np-b-hint err';
        addrHint.textContent = res.valid ? `Valid Stripe destination (${res.kind})` : (res.message || 'Invalid Stripe destination.');
      } else {
        const res = validateCryptoWallet(val);
        addrHint.className = res.valid ? 'np-b-hint ok' : 'np-b-hint err';
        addrHint.textContent = res.valid ? `Valid ${res.countryName} address` : (res.message || 'Invalid wallet address.');
      }
    };
    checkAddr(this.destDraftAddress);
    addrInput.addEventListener('input', () => {
      this.destDraftAddress = addrInput.value;
      checkAddr(addrInput.value);
    });
    addrField.append(addrInput, addrHint);

    formGrid.append(labelField, recField, addrField);

    if (this.destDraftType === 'iban') {
      const bicField = el('div', 'np-b-field');
      bicField.appendChild(el('label', 'np-b-label', 'BIC / SWIFT (optional)'));
      const bicInput = el('input', 'np-b-input mono') as HTMLInputElement;
      bicInput.type = 'text';
      bicInput.value = this.destDraftBic;
      bicInput.placeholder = 'ABNANL2A';
      bicInput.addEventListener('input', () => {
        this.destDraftBic = bicInput.value;
      });
      bicField.appendChild(bicInput);
      formGrid.appendChild(bicField);
    }

    addCard.appendChild(formGrid);

    const footerBar = el('div', 'np-b-toolbar');
    const pinLabel = el('label');
    pinLabel.style.display = 'inline-flex';
    pinLabel.style.alignItems = 'center';
    pinLabel.style.gap = '8px';
    pinLabel.style.fontSize = '13px';
    pinLabel.style.color = 'var(--b-sub)';
    const pinCheck = el('input') as HTMLInputElement;
    pinCheck.type = 'checkbox';
    pinCheck.checked = this.destDraftMakeDefault;
    pinCheck.addEventListener('change', () => {
      this.destDraftMakeDefault = pinCheck.checked;
    });
    pinLabel.append(pinCheck, document.createTextNode('Pin as default destination'));

    const submitRow = el('div', 'np-b-actions-inline');
    const saveDraft = (loadNow: boolean) => {
      if (this.destDraftType === 'iban' && this.destDraftBic.trim()) {
        if (!validateBic(this.destDraftBic)) {
          this.destFeedback = 'BIC / SWIFT must be 8 or 11 valid ISO 9362 characters.';
          this.destFeedbackKind = 'err';
          this.render();
          return;
        }
      }
      const draft: DestinationDraftInput = {
        label: this.destDraftLabel,
        recipient: this.destDraftRecipient,
        type: this.destDraftType,
        address: this.destDraftAddress,
        bic: this.destDraftType === 'iban' ? this.destDraftBic : undefined,
        makeDefault: this.destDraftMakeDefault,
      };
      const check = buildEasyPayoutDestination(draft);
      if (!check.ok) {
        this.destFeedback = check.error ?? 'Please check destination details.';
        this.destFeedbackKind = 'err';
        this.render();
        return;
      }
      const res = this.actions.addDestination(draft, loadNow);
      if (!res.ok) {
        this.destFeedback = res.error ?? 'Could not save destination.';
        this.destFeedbackKind = 'err';
        this.render();
        return;
      }
      this.destDraftLabel = '';
      this.destDraftRecipient = '';
      this.destDraftAddress = '';
      this.destDraftBic = '';
      this.destFeedback = loadNow ? 'Destination saved and loaded in Transfers.' : 'Destination saved.';
      this.destFeedbackKind = 'ok';
      if (loadNow) {
        this.navigateTo('transfers');
      } else {
        this.render();
      }
    };

    const saveBtn = el('button', 'np-b-btn', 'Save Destination');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', () => saveDraft(false));
    const saveUseBtn = el('button', 'np-b-btn primary', 'Save & Use Now');
    saveUseBtn.type = 'button';
    saveUseBtn.addEventListener('click', () => saveDraft(true));
    submitRow.append(saveBtn, saveUseBtn);
    footerBar.append(pinLabel, submitRow);
    addCard.appendChild(footerBar);

    if (this.destFeedback) {
      addCard.appendChild(
        el('div', `np-b-hint ${this.destFeedbackKind}`, this.destFeedback),
      );
    }
    out.push(addCard);

    // Directory Table Card
    const listCard = el('section', 'np-b-card');
    const toolbar = el('div', 'np-b-toolbar');
    const search = el('input', 'np-b-search') as HTMLInputElement;
    search.type = 'search';
    search.placeholder = 'Search label, recipient, or account...';
    search.value = this.destQuery;

    const filterSeg = el('div', 'np-b-seg');
    (['all', 'iban', 'wallet', 'stripe'] as DestTypeFilter[]).forEach((f) => {
      const label = f === 'all' ? 'All' : f === 'iban' ? 'IBAN' : f === 'wallet' ? 'Crypto' : 'Stripe';
      const b = el('button', this.destFilter === f ? 'active' : undefined, label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.destFilter = f;
        this.render();
      });
      filterSeg.appendChild(b);
    });
    toolbar.append(filterSeg, search);
    listCard.appendChild(toolbar);

    const tableHolder = el('div');
    const renderTable = () => {
      const q = this.destQuery.trim().toLowerCase();
      const filtered = sortEasyDestinations(s.destinations).filter((d) => {
        if (this.destFilter !== 'all' && d.type !== this.destFilter) return false;
        if (!q) return true;
        return (
          d.label.toLowerCase().includes(q) ||
          d.recipient.toLowerCase().includes(q) ||
          d.address.toLowerCase().includes(q) ||
          d.countryOrNetwork.toLowerCase().includes(q)
        );
      });

      if (filtered.length === 0) {
        tableHolder.replaceChildren(el('div', 'np-b-empty', 'No saved destinations match your filter.'));
        return;
      }

      const wrap = el('div', 'np-b-table-wrap');
      const table = el('table', 'np-b-table');
      const thead = el('thead');
      const hr = el('tr');
      ['Label', 'Recipient', 'Account / Address', 'Rail', 'Type', 'Actions'].forEach((h) => {
        const th = el('th', undefined, h);
        if (h === 'Actions') th.style.textAlign = 'right';
        hr.appendChild(th);
      });
      thead.appendChild(hr);

      const tbody = el('tbody');
      filtered.forEach((d) => {
        const tr = el('tr');
        const labelTd = el('td', undefined, d.isDefault ? `${d.label} (Default)` : d.label);
        labelTd.style.fontWeight = '600';
        tr.appendChild(labelTd);
        tr.appendChild(el('td', undefined, d.recipient));
        tr.appendChild(el('td', 'np-b-mono', maskDestination(d.address, d.type)));
        tr.appendChild(el('td', undefined, getRail(d.defaultRail).shortLabel));
        tr.appendChild(el('td', undefined, d.type === 'iban' ? 'IBAN' : d.type === 'wallet' ? 'Crypto' : 'Stripe'));

        const actTd = el('td');
        actTd.style.textAlign = 'right';
        actTd.style.whiteSpace = 'nowrap';
        const actWrap = el('div', 'np-b-actions-inline');
        actWrap.style.justifyContent = 'flex-end';

        const useBtn = el('button', 'np-b-btn sm primary', 'Use');
        useBtn.type = 'button';
        useBtn.addEventListener('click', () => {
          this.actions.loadDestinationToSend(d);
          this.navigateTo('transfers');
        });
        const pinBtn = el('button', 'np-b-btn sm', d.isDefault ? 'Pinned' : 'Pin');
        pinBtn.type = 'button';
        pinBtn.addEventListener('click', () => {
          this.actions.setDefaultDestination(d.id);
          this.render();
        });
        const linkBtn = el('button', 'np-b-btn sm', this.copiedDestId === d.id ? 'Copied' : 'Link');
        linkBtn.type = 'button';
        linkBtn.addEventListener('click', () => this.copyDeepLink(d));
        const delBtn = el('button', 'np-b-btn sm danger', 'Remove');
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => {
          this.actions.deleteDestination(d.id);
          this.render();
        });

        actWrap.append(useBtn, pinBtn, linkBtn, delBtn);
        actTd.appendChild(actWrap);
        tr.appendChild(actTd);
        tbody.appendChild(tr);
      });

      table.append(thead, tbody);
      wrap.appendChild(table);
      tableHolder.replaceChildren(wrap);
    };

    search.addEventListener('input', () => {
      this.destQuery = search.value;
      renderTable();
    });
    renderTable();
    listCard.appendChild(tableHolder);
    out.push(listCard);

    return out;
  }

  // --------------------------------------------------------------------------
  // 4. Markets & FX
  // --------------------------------------------------------------------------
  private buildMarkets(s: MobileSnapshot): HTMLElement[] {
    const out: HTMLElement[] = [];

    // FX Treasury Conversion Desk
    const fxCard = el('section', 'np-b-card');
    const fxHead = el('div', 'np-b-card-head');
    fxHead.appendChild(el('h2', 'np-b-card-title', 'Multi-Currency Operating Reserves'));
    fxHead.appendChild(
      el(
        'span',
        'np-b-card-meta np-b-mono',
        `1 EUR = ${s.rates.eurToUsd.toFixed(4)} USD · ${s.rates.eurToGbp.toFixed(4)} GBP`,
      ),
    );
    fxCard.appendChild(fxHead);

    const kpis = el('div', 'np-b-grid-3');
    const mkRes = (label: string, val: string, sub: string) => {
      const box = el('div', 'np-b-kpi');
      box.append(
        el('div', 'np-b-kpi-label', label),
        el('div', 'np-b-kpi-value', val),
        el('div', 'np-b-kpi-sub', sub),
      );
      return box;
    };
    kpis.append(
      mkRes('EUR Operating', formatEur(s.balances.EUR), 'Primary settlement account'),
      mkRes('USD Reserve', formatFiat(s.treasuryBalances.USD, 'USD'), 'Dollar liquidity'),
      mkRes('GBP Reserve', formatFiat(s.treasuryBalances.GBP, 'GBP'), 'Sterling liquidity'),
    );
    fxCard.appendChild(kpis);

    const fxBtns = el('div', 'np-b-actions-inline');
    const dirs: Array<{id: 'eur_to_usd' | 'eur_to_gbp' | 'usd_to_eur' | 'gbp_to_eur'; label: string}> = [
      {id: 'eur_to_usd', label: 'Convert €500 → USD'},
      {id: 'eur_to_gbp', label: 'Convert €500 → GBP'},
      {id: 'usd_to_eur', label: 'Convert $500 → EUR'},
      {id: 'gbp_to_eur', label: 'Convert £500 → EUR'},
    ];
    dirs.forEach((d) => {
      const b = el('button', 'np-b-btn sm', d.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.actions.convertTreasury(d.id);
        this.render();
      });
      fxBtns.appendChild(b);
    });
    fxCard.appendChild(fxBtns);
    out.push(fxCard);

    // Market Controls + 3 Sparkline Cards
    const ctrlBar = el('div', 'np-b-toolbar');
    const tfSeg = el('div', 'np-b-seg');
    (['24H', '7D', '30D'] as ChartTimeframe[]).forEach((tf) => {
      const b = el('button', s.chartTimeframe === tf ? 'active' : undefined, tf);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.actions.setTimeframe(tf);
        this.render();
      });
      tfSeg.appendChild(b);
    });
    const refreshBtn = el('button', 'np-b-btn sm', 'Refresh Market Data');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', async () => {
      await this.actions.refreshMarkets();
      this.render();
    });
    ctrlBar.append(tfSeg, refreshBtn);
    out.push(ctrlBar);

    const marketGrid = el('section', 'np-b-grid-3');
    (['BTC', 'ETH', 'USDC'] as Array<Exclude<AssetSymbol, 'EUR'>>).forEach((asset) => {
      const sig = s.signals[asset];
      const card = el('div', 'np-b-card');
      const head = el('div', 'np-b-row');
      head.appendChild(el('strong', 'np-b-card-title', `${asset} / EUR`));
      const chg = `${sig.changePct >= 0 ? '+' : ''}${sig.changePct.toFixed(2)}%`;
      head.appendChild(el('span', sig.changePct >= 0 ? 'np-b-status-ok np-b-mono' : 'np-b-status-err np-b-mono', chg));
      const price = el('div', 'np-b-kpi-value', formatEur(sig.priceEur));
      const meta = el('div', 'np-b-card-meta', `RSI ${sig.rsi14.toFixed(0)} · ${sig.trend}`);
      card.append(head, price, meta, buildAreaChartSvg(sig.series, 112, true));
      marketGrid.appendChild(card);
    });
    out.push(marketGrid);

    // Quick Asset Swap Card
    const swapCard = el('section', 'np-b-card');
    const sHead = el('div', 'np-b-card-head');
    sHead.appendChild(el('h2', 'np-b-card-title', 'Instant Asset Swap'));
    sHead.appendChild(el('span', 'np-b-card-meta', 'Internal treasury rebalancing'));
    swapCard.appendChild(sHead);

    const swapRow = el('div', 'np-b-form-grid');
    swapRow.style.gridTemplateColumns = 'repeat(4, minmax(0, 1fr))';

    const fromField = el('div', 'np-b-field');
    fromField.appendChild(el('label', 'np-b-label', 'From'));
    const fromSel = el('select', 'np-b-select') as HTMLSelectElement;
    (['EUR', 'USDC', 'BTC', 'ETH'] as AssetSymbol[]).forEach((a) => {
      const o = el('option', undefined, a);
      o.value = a;
      o.selected = this.swapFrom === a;
      fromSel.appendChild(o);
    });
    fromSel.addEventListener('change', () => {
      this.swapFrom = fromSel.value as AssetSymbol;
    });
    fromField.appendChild(fromSel);

    const toField = el('div', 'np-b-field');
    toField.appendChild(el('label', 'np-b-label', 'To'));
    const toSel = el('select', 'np-b-select') as HTMLSelectElement;
    (['EUR', 'USDC', 'BTC', 'ETH'] as AssetSymbol[]).forEach((a) => {
      const o = el('option', undefined, a);
      o.value = a;
      o.selected = this.swapTo === a;
      toSel.appendChild(o);
    });
    toSel.addEventListener('change', () => {
      this.swapTo = toSel.value as AssetSymbol;
    });
    toField.appendChild(toSel);

    const amtField = el('div', 'np-b-field');
    amtField.appendChild(el('label', 'np-b-label', 'Amount (EUR)'));
    const amtIn = el('input', 'np-b-input mono') as HTMLInputElement;
    amtIn.type = 'number';
    amtIn.min = '10';
    amtIn.value = String(this.swapAmt);
    amtIn.addEventListener('input', () => {
      this.swapAmt = Math.max(10, Number(amtIn.value) || 0);
    });
    amtField.appendChild(amtIn);

    const btnField = el('div', 'np-b-field');
    btnField.style.justifyContent = 'flex-end';
    const execBtn = el('button', 'np-b-btn primary', 'Execute Swap');
    execBtn.type = 'button';
    execBtn.addEventListener('click', () => {
      this.actions.executeQuickSwap(this.swapFrom, this.swapTo, this.swapAmt);
      this.render();
    });
    btnField.appendChild(execBtn);

    swapRow.append(fromField, toField, amtField, btnField);
    swapCard.appendChild(swapRow);
    out.push(swapCard);

    return out;
  }

  // --------------------------------------------------------------------------
  // 5. Statements
  // --------------------------------------------------------------------------
  private buildStatements(s: MobileSnapshot): HTMLElement[] {
    const out: HTMLElement[] = [];

    const packCard = el('section', 'np-b-card');
    const packBar = el('div', 'np-b-toolbar');
    const info = el('div');
    info.appendChild(el('h2', 'np-b-card-title', `Monthly Statement Pack · ${formatMonthLabel(s.selectedStatementMonth)}`));
    info.appendChild(el('div', 'np-b-card-meta', `${s.history.length} ledger entries · ${s.auditLog.length} audit events`));
    const expBtns = el('div', 'np-b-actions-inline');
    const monthSel = el('select', 'np-b-select') as HTMLSelectElement;
    monthSel.style.width = 'auto';
    monthSel.style.padding = '6px 10px';
    monthSel.style.fontSize = '12px';
    s.availableStatementMonths.forEach((mk) => {
      const o = el('option', undefined, formatMonthLabel(mk));
      o.value = mk;
      o.selected = mk === s.selectedStatementMonth;
      monthSel.appendChild(o);
    });
    monthSel.addEventListener('change', () => {
      this.actions.setStatementMonth(monthSel.value);
      this.render();
    });
    const csvBtn = el('button', 'np-b-btn sm', 'Statement CSV');
    csvBtn.type = 'button';
    csvBtn.addEventListener('click', () => this.actions.exportStatementCsv());
    const xmlBtn = el('button', 'np-b-btn sm', 'ISO 20022 pain.001');
    xmlBtn.type = 'button';
    xmlBtn.addEventListener('click', () => this.actions.exportStatementXml());
    const htmlBtn = el('button', 'np-b-btn sm primary', 'Printable Pack');
    htmlBtn.type = 'button';
    htmlBtn.addEventListener('click', () => this.actions.exportStatementHtml());
    const allCsv = el('button', 'np-b-btn sm', 'Full Ledger CSV');
    allCsv.type = 'button';
    allCsv.addEventListener('click', () => this.actions.exportCsv());
    const lastXml = el('button', 'np-b-btn sm', 'Latest XML');
    lastXml.type = 'button';
    lastXml.addEventListener('click', () => this.actions.exportXml());
    expBtns.append(monthSel, csvBtn, xmlBtn, htmlBtn, allCsv, lastXml);
    packBar.append(info, expBtns);
    packCard.appendChild(packBar);
    out.push(packCard);

    const ledgerCard = el('section', 'np-b-card');
    const toolbar = el('div', 'np-b-toolbar');
    const filterSeg = el('div', 'np-b-seg');
    (['all', 'iban', 'crypto', 'stripe', 'audit'] as StatementsFilter[]).forEach((f) => {
      const label =
        f === 'all' ? 'All' : f === 'iban' ? 'IBAN' : f === 'crypto' ? 'Crypto' : f === 'stripe' ? 'Stripe' : 'Audit Log';
      const b = el('button', this.statementsFilter === f ? 'active' : undefined, label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.statementsFilter = f;
        this.render();
      });
      filterSeg.appendChild(b);
    });
    const search = el('input', 'np-b-search') as HTMLInputElement;
    search.type = 'search';
    search.placeholder = 'Search recipient, reference, or rule...';
    search.value = this.statementsQuery;

    toolbar.append(filterSeg, search);
    ledgerCard.appendChild(toolbar);

    const holder = el('div');
    const renderFiltered = () => {
      const q = this.statementsQuery.trim().toLowerCase();
      if (this.statementsFilter === 'audit') {
        const events = s.auditLog.filter((ev) => {
          if (!q) return true;
          return (
            ev.ruleId.toLowerCase().includes(q) ||
            ev.action.toLowerCase().includes(q) ||
            ev.reason.toLowerCase().includes(q)
          );
        });
        if (events.length === 0) {
          holder.replaceChildren(el('div', 'np-b-empty', 'No audit events recorded.'));
          return;
        }
        const wrap = el('div', 'np-b-table-wrap');
        const table = el('table', 'np-b-table');
        const thead = el('thead');
        const hr = el('tr');
        ['Date', 'Rule', 'Severity', 'Action', 'Reason', 'Target'].forEach((h) => hr.appendChild(el('th', undefined, h)));
        thead.appendChild(hr);
        const tbody = el('tbody');
        events.forEach((ev) => {
          const tr = el('tr');
          tr.appendChild(el('td', 'np-b-mono', formatDateShort(ev.timestamp)));
          tr.appendChild(el('td', 'np-b-mono', ev.ruleId));
          tr.appendChild(
            el('td', ev.severity === 'BLOCK' ? 'np-b-status-err' : 'np-b-status-warn', ev.severity),
          );
          tr.appendChild(el('td', undefined, ev.action));
          tr.appendChild(el('td', undefined, ev.reason));
          tr.appendChild(el('td', 'np-b-mono', ev.targetMasked ?? '—'));
          tbody.appendChild(tr);
        });
        table.append(thead, tbody);
        wrap.appendChild(table);
        holder.replaceChildren(wrap);
        return;
      }

      const rows = s.history.filter((tx) => {
        if (this.statementsFilter === 'iban' && !['sepa_instant', 'swift_lowfee', 'usdc_to_iban', 'btc_to_iban', 'eth_to_iban', 'batch_iban'].includes(tx.railId)) {
          return false;
        }
        if (this.statementsFilter === 'crypto' && !['crypto_wallet', 'crypto_swap', 'rebalance', 'btc_to_iban', 'eth_to_iban', 'usdc_to_iban'].includes(tx.railId)) {
          return false;
        }
        if (this.statementsFilter === 'stripe' && tx.railId !== 'stripe_connect') {
          return false;
        }
        if (!q) return true;
        return (
          tx.recipient.toLowerCase().includes(q) ||
          tx.refCode.toLowerCase().includes(q) ||
          tx.railLabel.toLowerCase().includes(q) ||
          tx.destinationMasked.toLowerCase().includes(q)
        );
      });
      holder.replaceChildren(this.buildHistoryTable(rows, true));
    };

    search.addEventListener('input', () => {
      this.statementsQuery = search.value;
      renderFiltered();
    });
    renderFiltered();
    ledgerCard.appendChild(holder);
    out.push(ledgerCard);

    return out;
  }

  // --------------------------------------------------------------------------
  // 6. Automation (Standing Orders, Tax/Rebalance, Sweeps, Stripe Storefront)
  // --------------------------------------------------------------------------
  private buildAutomation(s: MobileSnapshot): HTMLElement[] {
    const out: HTMLElement[] = [];

    // Tax Reserve & Auto-Rebalance (2-column flat grid)
    const trGrid = el('section', 'np-b-grid-2');

    const taxCard = el('div', 'np-b-card');
    const taxHead = el('div', 'np-b-card-head');
    taxHead.appendChild(el('h2', 'np-b-card-title', 'Tax Reserve'));
    const taxToggle = el('button', s.taxReserveEnabled ? 'np-b-btn sm primary' : 'np-b-btn sm', s.taxReserveEnabled ? 'Enabled' : 'Paused');
    taxToggle.type = 'button';
    taxToggle.addEventListener('click', () => {
      this.actions.setTaxReserveEnabled(!s.taxReserveEnabled);
      this.render();
    });
    taxHead.appendChild(taxToggle);
    const taxVal = el('div', 'np-b-kpi-value', formatEur(s.taxReserveEur));
    const taxRow = el('div', 'np-b-toolbar');
    const taxPctField = el('div', 'np-b-actions-inline');
    taxPctField.appendChild(el('span', 'np-b-label', 'Split %'));
    const taxInput = el('input', 'np-b-input mono') as HTMLInputElement;
    taxInput.type = 'number';
    taxInput.min = '5';
    taxInput.max = '45';
    taxInput.value = String(s.taxReservePct);
    taxInput.style.width = '88px';
    const taxSave = el('button', 'np-b-btn sm', 'Apply');
    taxSave.type = 'button';
    taxSave.addEventListener('click', () => {
      this.actions.setTaxReservePct(Number(taxInput.value) || 21);
      this.render();
    });
    taxPctField.append(taxInput, taxSave);
    taxRow.append(el('span', 'np-b-card-meta', 'Reserved automatically on incoming payouts'), taxPctField);
    taxCard.append(taxHead, taxVal, taxRow);

    const rebCard = el('div', 'np-b-card');
    const rebHead = el('div', 'np-b-card-head');
    rebHead.appendChild(el('h2', 'np-b-card-title', 'Auto-Rebalance'));
    const rebToggle = el('button', s.autoRebalanceEnabled ? 'np-b-btn sm primary' : 'np-b-btn sm', s.autoRebalanceEnabled ? 'Enabled' : 'Paused');
    rebToggle.type = 'button';
    rebToggle.addEventListener('click', () => {
      this.actions.setAutoRebalanceEnabled(!s.autoRebalanceEnabled);
      this.render();
    });
    rebHead.appendChild(rebToggle);
    const rebSel = el('select', 'np-b-select') as HTMLSelectElement;
    REBALANCE_PRESETS.forEach((p) => {
      const o = el('option', undefined, p.label);
      o.value = p.id;
      o.selected = s.autoRebalancePresetId === p.id;
      rebSel.appendChild(o);
    });
    rebSel.addEventListener('change', () => {
      this.actions.setAutoRebalancePreset(rebSel.value);
      this.render();
    });
    const rebActions = el('div', 'np-b-toolbar');
    rebActions.appendChild(el('span', 'np-b-card-meta', 'Target portfolio allocation'));
    const rebNow = el('button', 'np-b-btn sm primary', 'Rebalance Now');
    rebNow.type = 'button';
    rebNow.addEventListener('click', () => {
      this.actions.runRebalanceNow();
      this.render();
    });
    rebActions.appendChild(rebNow);
    rebCard.append(rebHead, rebSel, rebActions);

    trGrid.append(taxCard, rebCard);
    out.push(trGrid);

    // Standing Orders Create / Edit + Table
    const ordersCard = el('section', 'np-b-card');
    const oHead = el('div', 'np-b-card-head');
    oHead.appendChild(el('h2', 'np-b-card-title', 'Standing Orders & Retry Queue'));
    oHead.appendChild(el('span', 'np-b-card-meta', `${s.scheduledPayments.length} configured`));
    ordersCard.appendChild(oHead);

    const oGrid = el('div', 'np-b-form-grid');
    oGrid.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))';

    const mkField = (label: string, input: HTMLElement) => {
      const f = el('div', 'np-b-field');
      f.append(el('label', 'np-b-label', label), input);
      return f;
    };

    const oLabelIn = el('input', 'np-b-input') as HTMLInputElement;
    oLabelIn.placeholder = 'Monthly Office Rent';
    oLabelIn.value = this.orderDraftLabel;
    oLabelIn.addEventListener('input', () => {
      this.orderDraftLabel = oLabelIn.value;
    });

    const oRecIn = el('input', 'np-b-input') as HTMLInputElement;
    oRecIn.placeholder = 'Landlord B.V.';
    oRecIn.value = this.orderDraftRecipient;
    oRecIn.addEventListener('input', () => {
      this.orderDraftRecipient = oRecIn.value;
    });

    const oIbanIn = el('input', 'np-b-input mono') as HTMLInputElement;
    oIbanIn.placeholder = 'NL91 ABNA 0417 1643 00';
    oIbanIn.value = this.orderDraftIban;
    oIbanIn.addEventListener('input', () => {
      this.orderDraftIban = oIbanIn.value;
    });

    const oBicIn = el('input', 'np-b-input mono') as HTMLInputElement;
    oBicIn.placeholder = 'Auto-detected';
    oBicIn.value = this.orderDraftBic;
    oBicIn.addEventListener('input', () => {
      this.orderDraftBic = oBicIn.value;
    });

    const oAmtIn = el('input', 'np-b-input mono') as HTMLInputElement;
    oAmtIn.type = 'number';
    oAmtIn.min = '10';
    oAmtIn.value = this.orderDraftAmount;
    oAmtIn.addEventListener('input', () => {
      this.orderDraftAmount = oAmtIn.value;
    });

    const oFreqSel = el('select', 'np-b-select') as HTMLSelectElement;
    (['weekly', 'biweekly', 'monthly'] as ScheduleFrequency[]).forEach((fr) => {
      const o = el('option', undefined, fr);
      o.value = fr;
      o.selected = this.orderDraftFreq === fr;
      oFreqSel.appendChild(o);
    });
    oFreqSel.addEventListener('change', () => {
      this.orderDraftFreq = oFreqSel.value as ScheduleFrequency;
    });

    const oRailSel = el('select', 'np-b-select') as HTMLSelectElement;
    (['sepa_instant', 'sepa_credit', 'swift'] as StandingOrderRail[]).forEach((rl) => {
      const o = el('option', undefined, rl);
      o.value = rl;
      o.selected = this.orderDraftRail === rl;
      oRailSel.appendChild(o);
    });
    oRailSel.addEventListener('change', () => {
      this.orderDraftRail = oRailSel.value as StandingOrderRail;
    });

    const oRefIn = el('input', 'np-b-input') as HTMLInputElement;
    oRefIn.placeholder = 'INV-2027-01';
    oRefIn.value = this.orderDraftRef;
    oRefIn.addEventListener('input', () => {
      this.orderDraftRef = oRefIn.value;
    });

    oGrid.append(
      mkField('Order Label', oLabelIn),
      mkField('Recipient', oRecIn),
      mkField('IBAN', oIbanIn),
      mkField('BIC (optional)', oBicIn),
      mkField('Amount (EUR)', oAmtIn),
      mkField('Frequency', oFreqSel),
      mkField('Rail', oRailSel),
      mkField('Reference', oRefIn),
    );
    ordersCard.appendChild(oGrid);

    const oBar = el('div', 'np-b-toolbar');
    oBar.appendChild(
      el(
        'span',
        this.orderFeedback ? `np-b-hint ${this.orderFeedbackKind}` : 'np-b-card-meta',
        this.orderFeedback || (this.editingOrderId ? 'Editing standing order' : 'Create a recurring IBAN payout'),
      ),
    );
    const oBtns = el('div', 'np-b-actions-inline');
    if (this.editingOrderId) {
      const cancelEdit = el('button', 'np-b-btn sm', 'Cancel Edit');
      cancelEdit.type = 'button';
      cancelEdit.addEventListener('click', () => {
        this.editingOrderId = undefined;
        this.orderDraftLabel = '';
        this.orderDraftRecipient = '';
        this.orderDraftIban = '';
        this.orderDraftBic = '';
        this.orderDraftAmount = '500';
        this.orderDraftRef = '';
        this.orderFeedback = '';
        this.render();
      });
      oBtns.appendChild(cancelEdit);
    }
    const saveOrdBtn = el('button', 'np-b-btn sm primary', this.editingOrderId ? 'Save Changes' : 'Add Standing Order');
    saveOrdBtn.type = 'button';
    saveOrdBtn.addEventListener('click', async () => {
      const draft: StandingOrderDraft = {
        id: this.editingOrderId,
        label: this.orderDraftLabel,
        recipient: this.orderDraftRecipient,
        iban: this.orderDraftIban,
        bic: this.orderDraftBic,
        amountEur: Number(this.orderDraftAmount) || 0,
        frequency: this.orderDraftFreq,
        rail: this.orderDraftRail,
        remittanceRef: this.orderDraftRef,
      };
      const res = await this.actions.saveStandingOrder(draft);
      if (!res.ok) {
        this.orderFeedback = res.error || 'Could not save standing order.';
        this.orderFeedbackKind = 'err';
      } else {
        this.orderFeedback = this.editingOrderId ? 'Standing order updated.' : 'Standing order created.';
        this.orderFeedbackKind = 'ok';
        this.editingOrderId = undefined;
        this.orderDraftLabel = '';
        this.orderDraftRecipient = '';
        this.orderDraftIban = '';
        this.orderDraftBic = '';
        this.orderDraftAmount = '500';
        this.orderDraftRef = '';
      }
      this.render();
    });
    oBtns.appendChild(saveOrdBtn);
    oBar.appendChild(oBtns);
    ordersCard.appendChild(oBar);

    if (s.scheduledPayments.length === 0) {
      ordersCard.appendChild(el('div', 'np-b-empty', 'No standing orders configured.'));
    } else {
      const wrap = el('div', 'np-b-table-wrap');
      const table = el('table', 'np-b-table');
      const thead = el('thead');
      const hr = el('tr');
      ['Order', 'Recipient', 'Account', 'Schedule', 'Status', 'Amount', 'Actions'].forEach((h) => {
        const th = el('th', h === 'Amount' ? 'num' : undefined, h);
        if (h === 'Actions') th.style.textAlign = 'right';
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      const tbody = el('tbody');

      s.scheduledPayments.forEach((ord) => {
        const tr = el('tr');
        const labelTd = el('td', undefined, ord.label);
        labelTd.style.fontWeight = '600';
        tr.appendChild(labelTd);
        tr.appendChild(el('td', undefined, ord.recipient));
        tr.appendChild(el('td', 'np-b-mono', maskDestination(ord.iban, 'iban')));
        tr.appendChild(el('td', undefined, ord.frequency));
        const stText = ord.retryQueued ? 'Retry queued' : ord.enabled ? 'Active' : 'Paused';
        tr.appendChild(el('td', statusClass(stText), stText));
        tr.appendChild(el('td', 'num', formatEur(ord.amountEur)));

        const actTd = el('td');
        actTd.style.textAlign = 'right';
        actTd.style.whiteSpace = 'nowrap';
        const actWrap = el('div', 'np-b-actions-inline');
        actWrap.style.justifyContent = 'flex-end';
        if (ord.retryQueued) {
          const retryBtn = el('button', 'np-b-btn sm primary', 'Retry');
          retryBtn.type = 'button';
          retryBtn.addEventListener('click', async () => {
            await this.actions.retryOrder(ord.id);
            this.render();
          });
          actWrap.appendChild(retryBtn);
        }
        const editBtn = el('button', 'np-b-btn sm', 'Edit');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => {
          this.editingOrderId = ord.id;
          this.orderDraftLabel = ord.label;
          this.orderDraftRecipient = ord.recipient;
          this.orderDraftIban = ord.iban;
          this.orderDraftBic = ord.bic;
          this.orderDraftAmount = String(ord.amountEur);
          this.orderDraftFreq = ord.frequency;
          this.orderDraftRail = ord.rail || 'sepa_instant';
          this.orderDraftRef = ord.remittanceRef;
          this.orderFeedback = '';
          this.render();
        });
        const toggleBtn = el('button', 'np-b-btn sm', ord.enabled ? 'Pause' : 'Resume');
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', () => {
          this.actions.toggleOrderEnabled(ord.id);
          this.render();
        });
        const delBtn = el('button', 'np-b-btn sm danger', 'Delete');
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => {
          this.actions.deleteStandingOrder(ord.id);
          this.render();
        });
        actWrap.append(editBtn, toggleBtn, delBtn);
        actTd.appendChild(actWrap);
        tr.appendChild(actTd);
        tbody.appendChild(tr);
      });

      table.append(thead, tbody);
      wrap.appendChild(table);
      ordersCard.appendChild(wrap);
    }
    out.push(ordersCard);

    // Auto-Sweep Rules for Crypto Profits
    const sweepCard = el('section', 'np-b-card');
    const swHead = el('div', 'np-b-card-head');
    swHead.appendChild(el('h2', 'np-b-card-title', 'Auto-Sweep Rules'));
    const swHeadBtns = el('div', 'np-b-actions-inline');
    const swMaster = el('button', s.autoSweepMasterEnabled ? 'np-b-btn sm primary' : 'np-b-btn sm', s.autoSweepMasterEnabled ? 'Master Armed' : 'Master Paused');
    swMaster.type = 'button';
    swMaster.addEventListener('click', () => {
      this.actions.setAutoSweepMaster(!s.autoSweepMasterEnabled);
      this.render();
    });
    const swRun = el('button', 'np-b-btn sm', 'Run Sweeps Now');
    swRun.type = 'button';
    swRun.addEventListener('click', () => {
      this.actions.runAutoSweepsNow();
      this.render();
    });
    swHeadBtns.append(swMaster, swRun);
    swHead.appendChild(swHeadBtns);
    sweepCard.appendChild(swHead);

    const ibanDests = s.destinations.filter((d) => d.type === 'iban');
    if (!this.sweepDraftDestId && ibanDests[0]) this.sweepDraftDestId = ibanDests[0].id;
    const swGrid = el('div', 'np-b-form-grid');
    swGrid.style.gridTemplateColumns = 'repeat(5, minmax(0, 1fr))';
    const swLabelIn = el('input', 'np-b-input') as HTMLInputElement;
    swLabelIn.placeholder = 'BTC Profit Sweep';
    swLabelIn.value = this.sweepDraftLabel;
    swLabelIn.addEventListener('input', () => {
      this.sweepDraftLabel = swLabelIn.value;
    });
    const swAssetSel = el('select', 'np-b-select') as HTMLSelectElement;
    (['BTC', 'ETH', 'USDC'] as Array<Exclude<AssetSymbol, 'EUR'>>).forEach((a) => {
      const o = el('option', undefined, a);
      o.value = a;
      o.selected = this.sweepDraftAsset === a;
      swAssetSel.appendChild(o);
    });
    swAssetSel.addEventListener('change', () => {
      this.sweepDraftAsset = swAssetSel.value as Exclude<AssetSymbol, 'EUR'>;
    });
    const swThreshIn = el('input', 'np-b-input mono') as HTMLInputElement;
    swThreshIn.type = 'number';
    swThreshIn.min = '50';
    swThreshIn.value = this.sweepDraftThreshold;
    swThreshIn.addEventListener('input', () => {
      this.sweepDraftThreshold = swThreshIn.value;
    });
    const swPctIn = el('input', 'np-b-input mono') as HTMLInputElement;
    swPctIn.type = 'number';
    swPctIn.min = '5';
    swPctIn.max = '100';
    swPctIn.value = this.sweepDraftPct;
    swPctIn.addEventListener('input', () => {
      this.sweepDraftPct = swPctIn.value;
    });
    const swDestSel = el('select', 'np-b-select') as HTMLSelectElement;
    ibanDests.forEach((d) => {
      const o = el('option', undefined, d.label);
      o.value = d.id;
      o.selected = this.sweepDraftDestId === d.id;
      swDestSel.appendChild(o);
    });
    swDestSel.addEventListener('change', () => {
      this.sweepDraftDestId = swDestSel.value;
    });
    swGrid.append(
      mkField('Rule Label', swLabelIn),
      mkField('Asset', swAssetSel),
      mkField('Threshold (EUR)', swThreshIn),
      mkField('Sweep %', swPctIn),
      mkField('Target IBAN', swDestSel),
    );
    sweepCard.appendChild(swGrid);

    const swBar = el('div', 'np-b-toolbar');
    swBar.appendChild(
      el(
        'span',
        this.sweepFeedback ? `np-b-hint ${this.sweepFeedbackKind}` : 'np-b-card-meta',
        this.sweepFeedback || 'Automatically convert excess crypto balances to your IBAN',
      ),
    );
    const addSwBtn = el('button', 'np-b-btn sm primary', 'Add Sweep Rule');
    addSwBtn.type = 'button';
    addSwBtn.addEventListener('click', () => {
      const draft: SweepRuleDraft = {
        label: this.sweepDraftLabel,
        sourceAsset: this.sweepDraftAsset,
        thresholdEur: Number(this.sweepDraftThreshold) || 0,
        sweepPercent: Number(this.sweepDraftPct) || 25,
        targetDestinationId: this.sweepDraftDestId,
        autoTrigger: this.sweepDraftAuto,
      };
      const res = this.actions.addSweepRule(draft);
      if (!res.ok) {
        this.sweepFeedback = res.error || 'Could not add rule.';
        this.sweepFeedbackKind = 'err';
      } else {
        this.sweepFeedback = 'Auto-sweep rule added.';
        this.sweepFeedbackKind = 'ok';
        this.sweepDraftLabel = '';
      }
      this.render();
    });
    swBar.appendChild(addSwBtn);
    sweepCard.appendChild(swBar);

    if (s.sweepRules.length > 0) {
      const list = el('div', 'np-b-list');
      s.sweepRules.forEach((rule) => {
        const row = el('div', 'np-b-list-row');
        const left = el('div');
        left.appendChild(el('div', 'np-b-list-title', rule.label));
        left.appendChild(
          el(
            'div',
            'np-b-list-sub np-b-mono',
            `${rule.sourceAsset} > ${formatEur(rule.thresholdEur)} → sweep ${rule.sweepPercent}% to ${rule.targetRecipient}`,
          ),
        );
        const right = el('div', 'np-b-actions-inline');
        const enBtn = el('button', 'np-b-btn sm', rule.enabled ? 'Disable' : 'Enable');
        enBtn.type = 'button';
        enBtn.addEventListener('click', () => {
          this.actions.toggleSweepRule(rule.id, 'enabled');
          this.render();
        });
        const atBtn = el('button', 'np-b-btn sm', rule.autoTrigger ? 'Auto ON' : 'Manual');
        atBtn.type = 'button';
        atBtn.addEventListener('click', () => {
          this.actions.toggleSweepRule(rule.id, 'autoTrigger');
          this.render();
        });
        const dBtn = el('button', 'np-b-btn sm danger', 'Remove');
        dBtn.type = 'button';
        dBtn.addEventListener('click', () => {
          this.actions.deleteSweepRule(rule.id);
          this.render();
        });
        right.append(enBtn, atBtn, dBtn);
        row.append(left, right);
        list.appendChild(row);
      });
      sweepCard.appendChild(list);
    }
    out.push(sweepCard);

    // Stripe Connect v2 Storefront (Account Creator + Product Publisher + Table)
    const stripeCard = el('section', 'np-b-card');
    const stHead = el('div', 'np-b-card-head');
    stHead.appendChild(el('h2', 'np-b-card-title', 'Stripe Connect Storefront'));
    const stHeadBtns = el('div', 'np-b-actions-inline');
    if (s.stripeAccountId) {
      const onbBtn = el('button', 'np-b-btn sm', 'Onboarding');
      onbBtn.type = 'button';
      onbBtn.addEventListener('click', async () => {
        await this.actions.onboardStripeAccount();
        this.render();
      });
      stHeadBtns.appendChild(onbBtn);
    }
    const subBtn = el('button', 'np-b-btn sm', 'Manage Subscription');
    subBtn.type = 'button';
    subBtn.addEventListener('click', async () => {
      await this.actions.stripeSubscribe();
      this.render();
    });
    stHeadBtns.appendChild(subBtn);
    stHead.appendChild(stHeadBtns);
    stripeCard.appendChild(stHead);

    // Account creator / status row
    if (!s.stripeAccountId) {
      if (!this.stripeAcctEmail) this.stripeAcctEmail = s.stripeEmail;
      const acctGrid = el('div', 'np-b-form-grid');
      acctGrid.style.gridTemplateColumns = '1fr 1fr auto';
      const nIn = el('input', 'np-b-input') as HTMLInputElement;
      nIn.placeholder = 'Business name';
      nIn.value = this.stripeAcctName;
      nIn.addEventListener('input', () => {
        this.stripeAcctName = nIn.value;
      });
      const eIn = el('input', 'np-b-input') as HTMLInputElement;
      eIn.type = 'email';
      eIn.placeholder = 'finance@company.com';
      eIn.value = this.stripeAcctEmail;
      eIn.addEventListener('input', () => {
        this.stripeAcctEmail = eIn.value;
      });
      const cBtn = el('button', 'np-b-btn sm primary', 'Create Connected Account');
      cBtn.type = 'button';
      cBtn.addEventListener('click', async () => {
        const res = await this.actions.createStripeAccount(this.stripeAcctName, this.stripeAcctEmail);
        this.stripeAcctFeedback = res.ok ? 'Connected account created.' : (res.error || 'Could not create account.');
        this.stripeAcctFeedbackKind = res.ok ? 'ok' : 'err';
        this.render();
      });
      acctGrid.append(nIn, eIn, cBtn);
      stripeCard.appendChild(acctGrid);
      if (this.stripeAcctFeedback) {
        stripeCard.appendChild(el('div', `np-b-hint ${this.stripeAcctFeedbackKind}`, this.stripeAcctFeedback));
      }
    } else {
      stripeCard.appendChild(
        el('div', 'np-b-card-meta np-b-mono', `Connected Account: ${s.stripeAccountId} · ${s.stripeEmail}`),
      );
    }

    // Product publisher row
    const prodGrid = el('div', 'np-b-form-grid');
    prodGrid.style.gridTemplateColumns = '1.2fr 0.7fr 1.4fr auto';
    const pnIn = el('input', 'np-b-input') as HTMLInputElement;
    pnIn.placeholder = 'Product name';
    pnIn.value = this.stripeProdName;
    pnIn.addEventListener('input', () => {
      this.stripeProdName = pnIn.value;
    });
    const ppIn = el('input', 'np-b-input mono') as HTMLInputElement;
    ppIn.type = 'number';
    ppIn.min = '2';
    ppIn.placeholder = 'Price (EUR)';
    ppIn.value = this.stripeProdPrice;
    ppIn.addEventListener('input', () => {
      this.stripeProdPrice = ppIn.value;
    });
    const pdIn = el('input', 'np-b-input') as HTMLInputElement;
    pdIn.placeholder = 'Description (optional)';
    pdIn.value = this.stripeProdDesc;
    pdIn.addEventListener('input', () => {
      this.stripeProdDesc = pdIn.value;
    });
    const pubBtn = el('button', 'np-b-btn sm primary', 'Publish Product');
    pubBtn.type = 'button';
    pubBtn.addEventListener('click', async () => {
      const res = await this.actions.publishStripeProduct(
        this.stripeProdName,
        Number(this.stripeProdPrice) || 0,
        this.stripeProdDesc,
      );
      if (res.ok) {
        this.stripeProdName = '';
        this.stripeProdDesc = '';
        this.stripeProdFeedback = 'Product published to storefront.';
        this.stripeProdFeedbackKind = 'ok';
      } else {
        this.stripeProdFeedback = res.error || 'Could not publish product.';
        this.stripeProdFeedbackKind = 'err';
      }
      this.render();
    });
    prodGrid.append(pnIn, ppIn, pdIn, pubBtn);
    stripeCard.appendChild(prodGrid);
    if (this.stripeProdFeedback) {
      stripeCard.appendChild(el('div', `np-b-hint ${this.stripeProdFeedbackKind}`, this.stripeProdFeedback));
    }

    if (s.stripeProducts.length === 0) {
      stripeCard.appendChild(
        el(
          'div',
          'np-b-empty',
          s.stripeBackendConfigured
            ? 'No storefront products published yet.'
            : 'Use the form above to stage preview products (configure STRIPE_SECRET_KEY for live Checkout).',
        ),
      );
    } else {
      const wrap = el('div', 'np-b-table-wrap');
      const table = el('table', 'np-b-table');
      const thead = el('thead');
      const hr = el('tr');
      ['Product', 'Description', 'Price', 'Action'].forEach((h) => {
        const th = el('th', h === 'Price' ? 'num' : undefined, h);
        if (h === 'Action') th.style.textAlign = 'right';
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      const tbody = el('tbody');

      s.stripeProducts.forEach((prod: StripeProduct) => {
        const tr = el('tr');
        const nameTd = el('td', undefined, prod.name);
        nameTd.style.fontWeight = '600';
        tr.appendChild(nameTd);
        tr.appendChild(el('td', undefined, prod.description || 'Connected account checkout'));
        const cur = (prod.currency || 'eur').toUpperCase();
        tr.appendChild(el('td', 'num', `${(prod.unitAmount / 100).toFixed(2)} ${cur}`));
        const actTd = el('td');
        actTd.style.textAlign = 'right';
        const btn = el('button', 'np-b-btn sm primary', 'Checkout');
        btn.type = 'button';
        btn.addEventListener('click', async () => {
          await this.actions.stripeCheckout(prod);
          this.render();
        });
        actTd.appendChild(btn);
        tr.appendChild(actTd);
        tbody.appendChild(tr);
      });

      table.append(thead, tbody);
      wrap.appendChild(table);
      stripeCard.appendChild(wrap);
    }
    out.push(stripeCard);

    return out;
  }

  // --------------------------------------------------------------------------
  // 7. Security (Vault PIN Lock & Daily Outgoing Cap)
  // --------------------------------------------------------------------------
  private buildSecurity(s: MobileSnapshot): HTMLElement[] {
    const out: HTMLElement[] = [];
    const usedToday = computeDailyOutgoingEur(s.history);
    const pctUsed = Math.min(100, (usedToday / Math.max(1, s.dailyCapEur)) * 100);

    const grid = el('section', 'np-b-grid-2');

    // Daily Payout Cap card
    const capCard = el('div', 'np-b-card');
    const cHead = el('div', 'np-b-card-head');
    cHead.appendChild(el('h2', 'np-b-card-title', 'Daily Outgoing Cap'));
    cHead.appendChild(el('span', 'np-b-card-meta np-b-mono', `${Math.round(pctUsed)}% used`));
    const meter = el('div', 'np-b-meter');
    const fill = el('div');
    fill.style.width = `${pctUsed.toFixed(1)}%`;
    meter.appendChild(fill);
    const capSub = el('div', 'np-b-kpi-value', formatEur(s.dailyCapEur));
    const capMeta = el('div', 'np-b-card-meta np-b-mono', `${formatEur(usedToday)} sent today`);
    const capRow = el('div', 'np-b-actions-inline');
    const capIn = el('input', 'np-b-input mono') as HTMLInputElement;
    capIn.type = 'number';
    capIn.min = '1000';
    capIn.max = '50000';
    capIn.step = '500';
    capIn.value = String(s.dailyCapEur);
    capIn.style.maxWidth = '180px';
    const saveCap = el('button', 'np-b-btn primary', 'Save Cap');
    saveCap.type = 'button';
    saveCap.addEventListener('click', () => {
      this.actions.setDailyCap(Number(capIn.value) || 15000);
      this.render();
    });
    capRow.append(capIn, saveCap);
    capCard.append(cHead, capSub, capMeta, meter, capRow);

    // 4-Digit Vault PIN card
    const pinCard = el('div', 'np-b-card');
    const pHead = el('div', 'np-b-card-head');
    pHead.appendChild(el('h2', 'np-b-card-title', '4-Digit Vault PIN'));
    const statusLabel = s.pinLocked ? 'Locked' : s.hasVaultPin ? 'Armed' : 'Not set';
    const statusCls = s.pinLocked ? 'np-b-status-err' : s.hasVaultPin ? 'np-b-status-ok' : 'np-b-card-meta';
    pHead.appendChild(el('span', statusCls, statusLabel));
    pinCard.appendChild(pHead);

    if (s.pinLocked) {
      pinCard.appendChild(el('div', 'np-b-hint warn', 'Enter your 4-digit PIN to unlock transfers and standing order runs.'));
      const uRow = el('div', 'np-b-actions-inline');
      const uIn = el('input', 'np-b-input mono') as HTMLInputElement;
      uIn.type = 'password';
      uIn.inputMode = 'numeric';
      uIn.maxLength = 4;
      uIn.placeholder = '••••';
      uIn.style.maxWidth = '140px';
      uIn.value = this.pinUnlockDraft;
      uIn.addEventListener('input', () => {
        this.pinUnlockDraft = uIn.value.replace(/\D/g, '').slice(0, 4);
        uIn.value = this.pinUnlockDraft;
      });
      const uBtn = el('button', 'np-b-btn primary', 'Unlock Vault');
      uBtn.type = 'button';
      uBtn.addEventListener('click', async () => {
        const res = await this.actions.unlockVault(this.pinUnlockDraft);
        this.pinUnlockDraft = '';
        this.securityFeedback = res.ok ? 'Vault unlocked.' : (res.error || 'Incorrect PIN.');
        this.securityFeedbackKind = res.ok ? 'ok' : 'err';
        this.render();
      });
      uRow.append(uIn, uBtn);
      pinCard.appendChild(uRow);
    } else {
      pinCard.appendChild(
        el(
          'div',
          'np-b-hint',
          s.hasVaultPin
            ? 'Your PIN is stored as a salted SHA-256 hash in local storage. Update it below or lock the vault now.'
            : 'Protect outgoing payouts with a 4-digit PIN stored as a salted SHA-256 hash.',
        ),
      );
      const sRow = el('div', 'np-b-actions-inline');
      const pIn = el('input', 'np-b-input mono') as HTMLInputElement;
      pIn.type = 'password';
      pIn.inputMode = 'numeric';
      pIn.maxLength = 4;
      pIn.placeholder = 'New 4-digit PIN';
      pIn.style.maxWidth = '160px';
      pIn.value = this.pinDraft;
      pIn.addEventListener('input', () => {
        this.pinDraft = pIn.value.replace(/\D/g, '').slice(0, 4);
        pIn.value = this.pinDraft;
      });
      const sBtn = el('button', 'np-b-btn primary', s.hasVaultPin ? 'Update PIN' : 'Set PIN');
      sBtn.type = 'button';
      sBtn.addEventListener('click', async () => {
        const res = await this.actions.saveVaultPin(this.pinDraft);
        this.pinDraft = '';
        this.securityFeedback = res.ok ? '4-digit Vault PIN saved.' : (res.error || 'Invalid PIN.');
        this.securityFeedbackKind = res.ok ? 'ok' : 'err';
        this.render();
      });
      sRow.append(pIn, sBtn);
      pinCard.appendChild(sRow);

      if (s.hasVaultPin) {
        const actionRow = el('div', 'np-b-actions-inline');
        const lockBtn = el('button', 'np-b-btn', 'Lock Vault Now');
        lockBtn.type = 'button';
        lockBtn.addEventListener('click', () => {
          this.actions.lockVault();
          this.render();
        });
        const clrBtn = el('button', 'np-b-btn danger', 'Remove PIN');
        clrBtn.type = 'button';
        clrBtn.addEventListener('click', () => {
          this.actions.clearVaultPin();
          this.securityFeedback = 'Vault PIN removed.';
          this.securityFeedbackKind = 'ok';
          this.render();
        });
        actionRow.append(lockBtn, clrBtn);
        pinCard.appendChild(actionRow);
      }
    }

    if (this.securityFeedback) {
      pinCard.appendChild(el('div', `np-b-hint ${this.securityFeedbackKind}`, this.securityFeedback));
    }

    grid.append(capCard, pinCard);
    out.push(grid);
    return out;
  }

  // --------------------------------------------------------------------------
  // 8. Crypto & Deposits (Wallets, QR Deposits, Low-Fee Payouts, Chain Table)
  // --------------------------------------------------------------------------
  private buildCryptoModule(s: MobileSnapshot): HTMLElement[] {
    const out: HTMLElement[] = [];

    // Connected Wallets Card
    const walCard = el('section', 'np-b-card');
    const wHead = el('div', 'np-b-card-head');
    wHead.appendChild(el('h2', 'np-b-card-title', 'Connected Blockchain Wallets'));
    const connectBtn = el('button', 'np-b-btn sm primary', 'Connect Browser Wallet');
    connectBtn.type = 'button';
    connectBtn.addEventListener('click', async () => {
      const res = await this.actions.connectBrowserWallet();
      this.walletFeedback = res.message;
      this.walletFeedbackKind = res.ok ? 'ok' : 'err';
      this.render();
    });
    wHead.appendChild(connectBtn);
    walCard.appendChild(wHead);

    const wForm = el('div', 'np-b-wallet-form');
    const waIn = el('input', 'np-b-input mono') as HTMLInputElement;
    waIn.placeholder = '0x... EVM or bc1... BTC address';
    waIn.value = this.walletLinkAddr;
    waIn.addEventListener('input', () => {
      this.walletLinkAddr = waIn.value;
    });
    const wlIn = el('input', 'np-b-input') as HTMLInputElement;
    wlIn.placeholder = 'Label (e.g. Hardware Vault)';
    wlIn.value = this.walletLinkLabel;
    wlIn.addEventListener('input', () => {
      this.walletLinkLabel = wlIn.value;
    });
    const wnSel = el('select', 'np-b-select') as HTMLSelectElement;
    CRYPTO_NETWORKS.forEach((n) => {
      const o = el('option', undefined, n.shortName);
      o.value = n.id;
      o.selected = this.walletLinkNet === n.id;
      wnSel.appendChild(o);
    });
    wnSel.addEventListener('change', () => {
      this.walletLinkNet = wnSel.value as CryptoNetworkId;
    });
    const linkBtn = el('button', 'np-b-btn sm', 'Link Wallet');
    linkBtn.type = 'button';
    linkBtn.addEventListener('click', () => {
      const res = this.actions.linkManualWallet(this.walletLinkAddr, this.walletLinkLabel, this.walletLinkNet);
      if (res.ok) {
        this.walletLinkAddr = '';
        this.walletLinkLabel = '';
        this.walletFeedback = 'Wallet linked successfully.';
        this.walletFeedbackKind = 'ok';
      } else {
        this.walletFeedback = res.error || 'Could not link wallet.';
        this.walletFeedbackKind = 'err';
      }
      this.render();
    });
    wForm.append(waIn, wlIn, wnSel, linkBtn);
    walCard.appendChild(wForm);

    if (this.walletFeedback) {
      walCard.appendChild(el('div', `np-b-hint ${this.walletFeedbackKind}`, this.walletFeedback));
    }

    if (s.linkedWallets.length > 0) {
      const list = el('div', 'np-b-list');
      s.linkedWallets.forEach((w) => {
        const row = el('div', 'np-b-list-row');
        const info = el('div');
        info.appendChild(el('div', 'np-b-list-title', w.label));
        info.appendChild(
          el(
            'div',
            'np-b-list-sub np-b-mono',
            `${getCryptoNetwork(w.networkId).shortName} · ${maskDestination(w.address, 'wallet')} · ${w.connectionType === 'eip1193' ? 'Browser' : 'Verified'}`,
          ),
        );
        const acts = el('div', 'np-b-actions-inline');
        const useBtn = el('button', 'np-b-btn sm', 'Use for Payout');
        useBtn.type = 'button';
        useBtn.addEventListener('click', () => {
          this.cryptoPayAddress = w.address;
          this.cryptoPayNetwork = w.networkId;
          if (w.networkId === 'bitcoin') this.cryptoPayAsset = 'BTC';
          else if (this.cryptoPayAsset === 'BTC') this.cryptoPayAsset = 'USDC';
          this.render();
        });
        const rmBtn = el('button', 'np-b-btn sm danger', 'Remove');
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', () => {
          this.actions.removeLinkedWallet(w.id);
          this.render();
        });
        acts.append(useBtn, rmBtn);
        row.append(info, acts);
        list.appendChild(row);
      });
      walCard.appendChild(list);
    }
    out.push(walCard);

    // 2-Column Deposit & Payout Deck
    const deck = el('section', 'np-b-grid-2');

    // Left: Deposit Crypto
    const depCard = el('div', 'np-b-card');
    const depHead = el('div', 'np-b-card-head');
    depHead.appendChild(el('h2', 'np-b-card-title', 'Deposit Crypto'));
    const depAssetSeg = el('div', 'np-b-seg');
    (['USDC', 'ETH', 'BTC'] as CryptoAssetSymbol[]).forEach((a) => {
      const b = el('button', this.cryptoDepAsset === a ? 'active' : undefined, a);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.cryptoDepAsset = a;
        const compat = getCompatibleNetworks(a);
        if (!compat.some((n) => n.id === this.cryptoDepNetwork)) {
          this.cryptoDepNetwork = compat[0].id;
        }
        this.render();
      });
      depAssetSeg.appendChild(b);
    });
    depHead.appendChild(depAssetSeg);
    depCard.appendChild(depHead);

    const depNets = getCompatibleNetworks(this.cryptoDepAsset);
    const depNetField = el('div', 'np-b-field');
    depNetField.appendChild(el('label', 'np-b-label', 'Deposit Network'));
    const depNetSel = el('select', 'np-b-select') as HTMLSelectElement;
    depNets.forEach((n) => {
      const o = el('option', undefined, `${n.name} · ${n.eta}`);
      o.value = n.id;
      o.selected = this.cryptoDepNetwork === n.id;
      depNetSel.appendChild(o);
    });
    depNetSel.addEventListener('change', () => {
      this.cryptoDepNetwork = depNetSel.value as CryptoNetworkId;
      this.render();
    });
    depNetField.appendChild(depNetSel);
    depCard.appendChild(depNetField);

    const depInfo = getVaultDepositAddress(this.cryptoDepAsset, this.cryptoDepNetwork);
    const depQrRow = el('div', 'np-b-qr-row');
    depQrRow.appendChild(buildQrMatrixSvg(depInfo.address, 128));
    const depDetails = el('div', 'np-b-field np-b-qr-meta');
    depDetails.appendChild(el('span', 'np-b-label', `${depInfo.asset} (${depInfo.networkLabel}) Deposit Address`));
    const addrTxt = el('div', 'np-b-auth-digest', depInfo.address);
    const copyAddr = el('button', 'np-b-btn sm', this.copiedField === 'dep-addr' ? 'Copied' : 'Copy Address');
    copyAddr.type = 'button';
    copyAddr.style.alignSelf = 'flex-start';
    copyAddr.addEventListener('click', () => this.copyValue('dep-addr', depInfo.address));
    const confHint = el('div', 'np-b-hint', `Min confirmations: ${depInfo.minConfirmations} · Fee: €0.00 · ${depInfo.eta}`);
    depDetails.append(addrTxt, copyAddr, confHint);
    depQrRow.appendChild(depDetails);
    depCard.appendChild(depQrRow);

    const depAmtBar = el('div', 'np-b-dep-bar');
    const depAmtIn = el('input', 'np-b-input mono') as HTMLInputElement;
    depAmtIn.type = 'number';
    depAmtIn.min = '10';
    depAmtIn.placeholder = 'EUR equivalent';
    depAmtIn.value = this.cryptoDepAmountEur;
    depAmtIn.addEventListener('input', () => {
      this.cryptoDepAmountEur = depAmtIn.value;
    });
    const depSubmit = el('button', 'np-b-btn primary', `Credit ${this.cryptoDepAsset} Deposit`);
    depSubmit.type = 'button';
    depSubmit.addEventListener('click', async () => {
      depSubmit.disabled = true;
      const origText = depSubmit.textContent;
      depSubmit.textContent = 'Confirming…';
      try {
        const res = await this.actions.recordCryptoDeposit(
          this.cryptoDepAsset,
          this.cryptoDepNetwork,
          Number(this.cryptoDepAmountEur) || 0,
        );
        if (res.ok) {
          this.cryptoDepFeedback = `Deposit confirmed · tx ${res.txHash ? res.txHash.slice(0, 18) + '…' : 'local'}`;
          this.cryptoDepFeedbackKind = 'ok';
        } else {
          this.cryptoDepFeedback = res.error || 'Deposit failed.';
          this.cryptoDepFeedbackKind = 'err';
        }
      } finally {
        depSubmit.disabled = false;
        depSubmit.textContent = origText;
      }
      this.render();
    });
    depAmtBar.append(depAmtIn, depSubmit);
    depCard.appendChild(depAmtBar);
    if (this.cryptoDepFeedback) {
      depCard.appendChild(el('div', `np-b-hint ${this.cryptoDepFeedbackKind}`, this.cryptoDepFeedback));
    }

    // Right: Send Low-Fee Crypto Payout
    const payCard = el('div', 'np-b-card');
    const payHead = el('div', 'np-b-card-head');
    payHead.appendChild(el('h2', 'np-b-card-title', 'Send Crypto Payout'));
    const payAssetSeg = el('div', 'np-b-seg');
    (['USDC', 'ETH', 'BTC'] as CryptoAssetSymbol[]).forEach((a) => {
      const b = el('button', this.cryptoPayAsset === a ? 'active' : undefined, a);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.cryptoPayAsset = a;
        const compat = getCompatibleNetworks(a);
        if (!compat.some((n) => n.id === this.cryptoPayNetwork)) {
          this.cryptoPayNetwork = compat[0].id;
        }
        this.render();
      });
      payAssetSeg.appendChild(b);
    });
    payHead.appendChild(payAssetSeg);
    payCard.appendChild(payHead);

    const payNets = getCompatibleNetworks(this.cryptoPayAsset);
    const payNetField = el('div', 'np-b-field');
    payNetField.appendChild(el('label', 'np-b-label', 'Payout Network (Sorted Low Fee)'));
    const payNetSel = el('select', 'np-b-select') as HTMLSelectElement;
    payNets.forEach((n) => {
      const o = el('option', undefined, `${n.name} · ${n.eta}`);
      o.value = n.id;
      o.selected = this.cryptoPayNetwork === n.id;
      payNetSel.appendChild(o);
    });
    payNetSel.addEventListener('change', () => {
      this.cryptoPayNetwork = payNetSel.value as CryptoNetworkId;
      this.render();
    });
    payNetField.appendChild(payNetSel);

    const payAddrField = el('div', 'np-b-field');
    payAddrField.appendChild(el('label', 'np-b-label', 'Recipient Wallet Address'));
    const payAddrIn = el('input', 'np-b-input mono') as HTMLInputElement;
    payAddrIn.placeholder = this.cryptoPayAsset === 'BTC' ? 'bc1q...' : '0x...';
    payAddrIn.value = this.cryptoPayAddress;
    const payAddrHint = el('div', 'np-b-hint');
    const refreshPayHint = (v: string) => {
      if (!v.trim()) {
        payAddrHint.className = 'np-b-hint';
        payAddrHint.textContent = `Available: ${s.balances[this.cryptoPayAsset].toFixed(this.cryptoPayAsset === 'BTC' ? 5 : 3)} ${this.cryptoPayAsset}`;
        return;
      }
      const c = validateCryptoWallet(v);
      if (!c.valid) {
        payAddrHint.className = 'np-b-hint err';
        payAddrHint.textContent = c.message;
        return;
      }
      const isBtcAddr = /^(bc1|[13])/.test(v.trim());
      const netKind = getCryptoNetwork(this.cryptoPayNetwork).kind;
      if (netKind === 'btc' && !isBtcAddr) {
        payAddrHint.className = 'np-b-hint err';
        payAddrHint.textContent = 'Bitcoin SegWit requires a bc1/1/3 BTC address.';
      } else if (netKind === 'evm' && isBtcAddr) {
        payAddrHint.className = 'np-b-hint err';
        payAddrHint.textContent = `${getCryptoNetwork(this.cryptoPayNetwork).shortName} requires a 0x... EVM wallet address.`;
      } else {
        payAddrHint.className = 'np-b-hint ok';
        payAddrHint.textContent = `Valid ${c.countryName} address`;
      }
    };
    refreshPayHint(this.cryptoPayAddress);
    payAddrIn.addEventListener('input', () => {
      this.cryptoPayAddress = payAddrIn.value;
      refreshPayHint(payAddrIn.value);
    });
    payAddrField.append(payAddrIn, payAddrHint);

    const payAmtField = el('div', 'np-b-field');
    payAmtField.appendChild(el('label', 'np-b-label', 'Amount (EUR equivalent)'));
    const payAmtIn = el('input', 'np-b-input mono') as HTMLInputElement;
    payAmtIn.type = 'number';
    payAmtIn.min = '10';
    payAmtIn.value = this.cryptoPayAmountEur;
    const activePayNet = getCryptoNetwork(this.cryptoPayNetwork);
    const paySummary = el('div', 'np-b-hint ok');
    const refreshPaySummary = () => {
      const eur = Math.max(0, Number(payAmtIn.value) || 0);
      const units = eur / Math.max(1e-6, s.rates[this.cryptoPayAsset]);
      paySummary.textContent = `~${units.toFixed(this.cryptoPayAsset === 'BTC' ? 6 : 4)} ${this.cryptoPayAsset} · Network fee ${formatEur(activePayNet.estimatedFeeEur)} · ${activePayNet.eta}`;
    };
    refreshPaySummary();
    payAmtIn.addEventListener('input', () => {
      this.cryptoPayAmountEur = payAmtIn.value;
      refreshPaySummary();
    });
    payAmtField.append(payAmtIn, paySummary);

    const clearPendingAuth = () => {
      if (this.pendingCryptoAuth) {
        this.pendingCryptoAuth = null;
        this.cryptoAuthCodeDraft = '';
      }
    };
    payNetSel.addEventListener('change', clearPendingAuth);
    payAddrIn.addEventListener('input', clearPendingAuth);
    payAmtIn.addEventListener('input', clearPendingAuth);

    const paySubmit = el(
      'button',
      'np-b-btn primary',
      this.pendingCryptoAuth ? 'Regenerate 2FA Challenge' : `Authorize ${this.cryptoPayAsset} Payout`,
    );
    paySubmit.type = 'button';
    paySubmit.addEventListener('click', async () => {
      const addr = this.cryptoPayAddress.trim();
      const amountEur = Number(this.cryptoPayAmountEur) || 0;
      const addrCheck = validateCryptoWallet(addr);
      if (!addrCheck.valid) {
        this.cryptoPayFeedback = addrCheck.message;
        this.cryptoPayFeedbackKind = 'err';
        this.render();
        return;
      }
      const isBtcAddr = /^(bc1|[13])/.test(addr);
      if (activePayNet.kind === 'btc' && !isBtcAddr) {
        this.cryptoPayFeedback = 'Bitcoin SegWit requires a bc1/1/3 BTC address.';
        this.cryptoPayFeedbackKind = 'err';
        this.render();
        return;
      }
      if (activePayNet.kind === 'evm' && isBtcAddr) {
        this.cryptoPayFeedback = `${activePayNet.shortName} requires a 0x... EVM wallet address.`;
        this.cryptoPayFeedbackKind = 'err';
        this.render();
        return;
      }
      if (!Number.isFinite(amountEur) || amountEur < 10) {
        this.cryptoPayFeedback = 'Payout amount must be at least €10.';
        this.cryptoPayFeedbackKind = 'err';
        this.render();
        return;
      }
      const totalNeeded = (amountEur + activePayNet.estimatedFeeEur) / Math.max(1e-6, s.rates[this.cryptoPayAsset]);
      if (totalNeeded > s.balances[this.cryptoPayAsset]) {
        this.cryptoPayFeedback = `Insufficient ${this.cryptoPayAsset} balance.`;
        this.cryptoPayFeedbackKind = 'err';
        this.render();
        return;
      }
      const payload = `CRYPTO-PAYOUT|${this.cryptoPayAsset}|${this.cryptoPayNetwork}|${addr}|${amountEur.toFixed(2)}|${Date.now()}`;
      const digest = (await sha256ShortHex(payload)).toUpperCase();
      const code = generateAuthCode();
      this.pendingCryptoAuth = {
        asset: this.cryptoPayAsset,
        networkId: this.cryptoPayNetwork,
        toAddress: addr,
        amountEur,
        digest,
        code,
      };
      this.cryptoAuthCodeDraft = '';
      this.cryptoPayFeedback = 'Verify SHA-256 digest and enter the 6-digit 2FA code to broadcast.';
      this.cryptoPayFeedbackKind = 'ok';
      this.render();
    });

    payCard.append(payNetField, payAddrField, payAmtField, paySubmit);

    if (this.pendingCryptoAuth) {
      const auth = this.pendingCryptoAuth;
      const authNet = getCryptoNetwork(auth.networkId);
      const authPanel = el('div', 'np-b-auth-panel');
      const authHead = el('div', 'np-b-row');
      authHead.appendChild(el('strong', 'np-b-card-title', 'Crypto Payout Authorization Required'));
      authHead.appendChild(el('span', 'np-b-status-warn', 'Pending 2FA'));
      authPanel.appendChild(authHead);

      authPanel.appendChild(
        el(
          'div',
          'np-b-hint',
          `Verify ${formatEur(auth.amountEur)} in ${auth.asset} on ${authNet.shortName} to ${maskDestination(auth.toAddress, 'wallet')}`,
        ),
      );

      const digestWrap = el('div', 'np-b-field');
      digestWrap.appendChild(el('span', 'np-b-label', 'SHA-256 Payload Integrity Digest'));
      digestWrap.appendChild(el('div', 'np-b-auth-digest', auth.digest));
      authPanel.appendChild(digestWrap);

      const challengeWrap = el('div', 'np-b-field');
      challengeWrap.appendChild(el('span', 'np-b-label', 'Local 2FA Challenge Code'));
      challengeWrap.appendChild(el('div', 'np-b-auth-code', auth.code));
      authPanel.appendChild(challengeWrap);

      const verifyBar = el('div', 'np-b-dep-bar');
      const codeInput = el('input', 'np-b-input mono') as HTMLInputElement;
      codeInput.type = 'text';
      codeInput.inputMode = 'numeric';
      codeInput.maxLength = 6;
      codeInput.placeholder = 'Enter 6-digit code';
      codeInput.value = this.cryptoAuthCodeDraft;
      codeInput.addEventListener('input', () => {
        this.cryptoAuthCodeDraft = codeInput.value.replace(/\D/g, '').slice(0, 6);
        codeInput.value = this.cryptoAuthCodeDraft;
      });

      const confirmBtn = el('button', 'np-b-btn primary', 'Confirm & Broadcast');
      confirmBtn.type = 'button';
      const cancelBtn = el('button', 'np-b-btn sm', 'Cancel');
      cancelBtn.type = 'button';

      const executeConfirmed = async () => {
        if (!this.pendingCryptoAuth) return;
        if (this.cryptoAuthCodeDraft !== this.pendingCryptoAuth.code) {
          this.cryptoPayFeedback = '2FA code does not match. Please enter the 6-digit code shown.';
          this.cryptoPayFeedbackKind = 'err';
          this.render();
          return;
        }
        confirmBtn.disabled = true;
        cancelBtn.disabled = true;
        confirmBtn.textContent = 'Broadcasting…';
        try {
          const pending = this.pendingCryptoAuth;
          const res = await this.actions.submitDirectCryptoPayout(
            pending.asset,
            pending.networkId,
            pending.toAddress,
            pending.amountEur,
            pending.digest,
          );
          if (res.ok) {
            this.cryptoPayFeedback = `Verified & broadcast on ${authNet.shortName} · fee ${formatEur(res.feeEur ?? authNet.estimatedFeeEur)} · SHA-256 ${pending.digest} · tx ${res.txHash ? res.txHash.slice(0, 14) + '…' : ''}`;
            this.cryptoPayFeedbackKind = 'ok';
            this.cryptoPayAddress = '';
            this.pendingCryptoAuth = null;
            this.cryptoAuthCodeDraft = '';
          } else {
            this.cryptoPayFeedback = res.error || 'Payout failed.';
            this.cryptoPayFeedbackKind = 'err';
          }
        } finally {
          confirmBtn.disabled = false;
          cancelBtn.disabled = false;
          confirmBtn.textContent = 'Confirm & Broadcast';
        }
        this.render();
      };

      confirmBtn.addEventListener('click', executeConfirmed);
      codeInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') void executeConfirmed();
      });
      cancelBtn.addEventListener('click', () => {
        this.pendingCryptoAuth = null;
        this.cryptoAuthCodeDraft = '';
        this.cryptoPayFeedback = 'Crypto payout authorization cancelled.';
        this.cryptoPayFeedbackKind = '';
        this.render();
      });

      verifyBar.append(codeInput, confirmBtn, cancelBtn);
      authPanel.appendChild(verifyBar);
      payCard.appendChild(authPanel);
    }

    if (this.cryptoPayFeedback) {
      payCard.appendChild(el('div', `np-b-hint ${this.cryptoPayFeedbackKind}`, this.cryptoPayFeedback));
    }

    deck.append(depCard, payCard);
    out.push(deck);

    // Blockchain Network Fee Comparison Table
    const feeCard = el('section', 'np-b-card');
    const fHead = el('div', 'np-b-card-head');
    fHead.appendChild(el('h2', 'np-b-card-title', 'Supported Blockchain Networks & Low-Fee Schedule'));
    fHead.appendChild(el('span', 'np-b-card-meta', `${CRYPTO_NETWORKS.length} networks active`));
    feeCard.appendChild(fHead);

    const wrap = el('div', 'np-b-table-wrap');
    const table = el('table', 'np-b-table');
    const thead = el('thead');
    const hr = el('tr');
    ['Network', 'Protocol', 'Settlement ETA', 'Chain ID', 'Est. Fee'].forEach((h) => {
      hr.appendChild(el('th', h === 'Est. Fee' ? 'num' : undefined, h));
    });
    thead.appendChild(hr);
    const tbody = el('tbody');
    [...CRYPTO_NETWORKS]
      .sort((a, b) => a.estimatedFeeEur - b.estimatedFeeEur)
      .forEach((n) => {
        const tr = el('tr');
        const nameTd = el('td', undefined, n.shortName);
        nameTd.style.fontWeight = '600';
        tr.append(
          nameTd,
          el('td', undefined, n.kind === 'btc' ? 'Bitcoin SegWit' : 'EVM'),
          el('td', undefined, n.eta),
          el('td', 'np-b-mono', n.chainIdHex || 'mainnet'),
          el('td', 'num', formatEur(n.estimatedFeeEur)),
        );
        tbody.appendChild(tr);
      });
    table.append(thead, tbody);
    wrap.appendChild(table);
    feeCard.appendChild(wrap);
    out.push(feeCard);

    return out;
  }
}
