import {
  buildEasyPayoutDeepLink,
  buildEasyPayoutDestination,
  sortEasyDestinations,
  type DestinationDraftInput,
} from './easyPayouts.ts';
import {lookupBankByIban, maskDestination, validateBic, validateCryptoWallet, validateIban} from './iban.ts';
import {computeDailyOutgoingEur, computeQuote, formatEur, formatFiat, formatTimeAgo, getRail, totalTreasuryEur} from './state.ts';
import type {StripeProduct} from './stripeService.ts';
import {validateStripeDestination} from './stripeService.ts';
import {formatMonthLabel} from './statementPack.ts';
import type {
  AssetSymbol,
  Balances,
  ChartTimeframe,
  CryptoNetworkId,
  FeeTierId,
  FiatCurrency,
  FraudGuardEvent,
  FxRates,
  LedgerFilter,
  LinkedWallet,
  Locale,
  PayoutDestination,
  RailId,
  ScheduledPayment,
  ScheduleFrequency,
  StandingOrderRail,
  SweepRule,
  ThemeMode,
  TradingSignal,
  TransferRecord,
  TreasuryBalances,
} from './types.ts';

export type MobileTab = 'home' | 'send' | 'markets' | 'ledger' | 'more';

export interface MobileSnapshot {
  theme: ThemeMode;
  locale: Locale;
  liveMode: boolean;
  balances: Balances;
  treasuryBalances: TreasuryBalances;
  rates: FxRates;
  signals: Record<Exclude<AssetSymbol, 'EUR'>, TradingSignal>;
  chartTimeframe: ChartTimeframe;
  activeRailId: RailId;
  activeFeeTierId: FeeTierId;
  activeNetworkId: CryptoNetworkId;
  activePayoutCurrency: FiatCurrency;
  amountEur: number;
  destinationValue: string;
  recipientValue: string;
  bicOverride: string;
  remittanceValue: string;
  dailyCapEur: number;
  history: TransferRecord[];
  auditLog: FraudGuardEvent[];
  scheduledPayments: ScheduledPayment[];
  destinations: PayoutDestination[];
  stripeProducts: StripeProduct[];
  stripeAccountId?: string;
  stripeBackendConfigured: boolean;
  gatewayMode: 'sandbox' | 'live' | 'offline';
  cloudUserEmail: string | null;
  cloudSyncing: boolean;
  cloudLastSyncedAt: number;
  statusBanner: string;
  statusBannerColor: string;
  selectedStatementMonth: string;
  pendingAuth: PendingAuthSummary | null;
  availableStatementMonths: string[];
  hasVaultPin: boolean;
  pinLocked: boolean;
  autoSweepMasterEnabled: boolean;
  sweepRules: SweepRule[];
  taxReserveEnabled: boolean;
  taxReservePct: number;
  taxReserveEur: number;
  autoRebalanceEnabled: boolean;
  autoRebalancePresetId: string;
  stripeEmail: string;
  linkedWallets: LinkedWallet[];
}

export interface StandingOrderDraft {
  id?: string;
  label: string;
  recipient: string;
  iban: string;
  bic: string;
  amountEur: number;
  frequency: ScheduleFrequency;
  rail: StandingOrderRail;
  remittanceRef: string;
}

export interface SweepRuleDraft {
  label: string;
  sourceAsset: Exclude<AssetSymbol, 'EUR'>;
  thresholdEur: number;
  sweepPercent: number;
  targetDestinationId: string;
  autoTrigger: boolean;
}

export interface PendingAuthSummary {
  code: string;
  hash: string;
  bic: string;
  bankName: string;
  remittanceRef: string;
  amountEur: number;
  destinationMasked: string;
}

export interface MobileActions {
  getSnapshot: () => MobileSnapshot;
  toggleTheme: () => void;
  toggleLocale: () => void;
  setLiveMode: (live: boolean) => void;
  convertTreasury: (dir: 'eur_to_usd' | 'eur_to_gbp' | 'usd_to_eur' | 'gbp_to_eur') => void;
  selectRail: (railId: RailId) => void;
  setPayoutCurrency: (curr: FiatCurrency) => void;
  setAmountEur: (amount: number) => void;
  setDestination: (val: string) => void;
  setRecipient: (val: string) => void;
  setBic: (val: string) => void;
  setRemittance: (val: string) => void;
  submitPayout: () => Promise<void> | void;
  executeQuickSwap: (from: AssetSymbol, to: AssetSymbol, amountEur: number) => void;
  refreshMarkets: () => Promise<void> | void;
  setTimeframe: (tf: ChartTimeframe) => void;
  exportCsv: () => void;
  exportXml: () => void;
  exportStatementCsv: () => void;
  exportStatementXml: () => void;
  exportStatementHtml: () => void;
  stripeCheckout: (prod: StripeProduct) => Promise<void> | void;
  stripeSubscribe: () => Promise<void> | void;
  cloudSignIn: () => Promise<void> | void;
  cloudSignOut: () => Promise<void> | void;
  cloudSync: () => Promise<void> | void;
  toggleOrderEnabled: (orderId: string) => void;
  retryOrder: (orderId: string) => Promise<void> | void;
  loadDestinationToSend: (dest: PayoutDestination) => void;
  addDestination: (draft: DestinationDraftInput, loadNow: boolean) => {ok: boolean; error?: string};
  setDefaultDestination: (id: string) => void;
  deleteDestination: (id: string) => void;
  confirmLiveAuth: (code: string) => void;
  cancelLiveAuth: () => void;
  setFeeTier: (tier: FeeTierId) => void;
  setCryptoNetwork: (network: CryptoNetworkId) => void;
  setStatementMonth: (monthKey: string) => void;
  downloadReceipt: (tx: TransferRecord) => void;
  downloadTxXml: (tx: TransferRecord) => void;
  setDailyCap: (capEur: number) => void;
  saveVaultPin: (pin: string) => Promise<{ok: boolean; error?: string}>;
  lockVault: () => void;
  unlockVault: (pin: string) => Promise<{ok: boolean; error?: string}>;
  clearVaultPin: () => void;
  saveStandingOrder: (draft: StandingOrderDraft) => Promise<{ok: boolean; error?: string}>;
  deleteStandingOrder: (id: string) => void;
  setTaxReserveEnabled: (enabled: boolean) => void;
  setTaxReservePct: (pct: number) => void;
  setAutoRebalanceEnabled: (enabled: boolean) => void;
  setAutoRebalancePreset: (presetId: string) => void;
  runRebalanceNow: () => void;
  setAutoSweepMaster: (enabled: boolean) => void;
  addSweepRule: (draft: SweepRuleDraft) => {ok: boolean; error?: string};
  toggleSweepRule: (id: string, field: 'enabled' | 'autoTrigger') => void;
  deleteSweepRule: (id: string) => void;
  runAutoSweepsNow: () => void;
  createStripeAccount: (name: string, email: string) => Promise<{ok: boolean; error?: string}>;
  onboardStripeAccount: () => Promise<void>;
  publishStripeProduct: (name: string, price: number, description?: string) => Promise<{ok: boolean; error?: string}>;
  connectBrowserWallet: () => Promise<{ok: boolean; message: string}>;
  linkManualWallet: (address: string, label: string, networkId: CryptoNetworkId) => {ok: boolean; error?: string};
  removeLinkedWallet: (id: string) => void;
  recordCryptoDeposit: (
    asset: Exclude<AssetSymbol, 'EUR'>,
    networkId: CryptoNetworkId,
    amountEur: number,
  ) => Promise<{ok: boolean; txHash?: string; error?: string}>;
  submitDirectCryptoPayout: (
    asset: Exclude<AssetSymbol, 'EUR'>,
    networkId: CryptoNetworkId,
    toAddress: string,
    amountEur: number,
    integrityHash?: string,
  ) => Promise<{ok: boolean; txHash?: string; feeEur?: number; integrityHash?: string; error?: string}>;
  receiveIbanFiat: (
    senderName: string,
    senderIban: string,
    amount: number,
    currency: FiatCurrency,
    reference?: string,
  ) => Promise<{ok: boolean; feeEur?: number; netEur?: number; refCode?: string; error?: string}>;
}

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
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  paths.forEach((d) => {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  });
  return svg;
}

function buildSparklineSvg(series: number[], color: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const w = 320;
  const h = 72;
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.style.width = '100%';
  svg.style.height = '72px';

  if (series.length < 2) return svg;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = Math.max(1e-6, max - min);
  const pts = series.map((val, idx) => {
    const x = (idx / (series.length - 1)) * (w - 8) + 4;
    const y = h - 8 - ((val - min) / span) * (h - 16);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const area = document.createElementNS(ns, 'polygon');
  area.setAttribute('points', `4,${h} ${pts.join(' ')} ${w - 4},${h}`);
  area.setAttribute('fill', color);
  area.setAttribute('opacity', '0.16');
  svg.appendChild(area);

  const line = document.createElementNS(ns, 'polyline');
  line.setAttribute('points', pts.join(' '));
  line.setAttribute('fill', 'none');
  line.setAttribute('stroke', color);
  line.setAttribute('stroke-width', '2.5');
  line.setAttribute('stroke-linejoin', 'round');
  line.setAttribute('stroke-linecap', 'round');
  svg.appendChild(line);

  return svg;
}

const MOBILE_RAILS: Array<{id: RailId; label: string}> = [
  {id: 'sepa_instant', label: 'SEPA'},
  {id: 'swift_lowfee', label: 'SWIFT'},
  {id: 'stripe_connect', label: 'Stripe'},
  {id: 'btc_to_iban', label: 'BTC'},
  {id: 'eth_to_iban', label: 'ETH'},
  {id: 'usdc_to_iban', label: 'USDC'},
];

const NAV_TABS: Array<{id: MobileTab; label: string; icon: string[]}> = [
  {id: 'home', label: 'Home', icon: ['M3 10.5L12 3l9 7.5', 'M5 9.5V20h14V9.5']},
  {id: 'send', label: 'Send', icon: ['M22 2L11 13', 'M22 2l-7 20-4-9-9-4 20-7z']},
  {id: 'markets', label: 'Markets', icon: ['M3 17l6-6 4 4 8-8', 'M17 7h4v4']},
  {id: 'ledger', label: 'Ledger', icon: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01']},
  {id: 'more', label: 'More', icon: ['M4 6h16', 'M4 12h16', 'M4 18h16']},
];

export class MobileViewController {
  private shell: HTMLDivElement;
  private switchBtn: HTMLButtonElement;
  private headerModeSpan: HTMLSpanElement;
  private themeBtn: HTMLButtonElement;
  private langBtn: HTMLButtonElement;
  private mainEl: HTMLElement;
  private navEl: HTMLElement;
  private navButtons = new Map<MobileTab, HTMLButtonElement>();
  private activeTab: MobileTab = 'home';
  private ledgerFilter: LedgerFilter = 'all';
  private active = false;
  private actions: MobileActions;
  private swapFrom: AssetSymbol = 'EUR';
  private swapTo: AssetSymbol = 'USDC';
  private swapAmt = 250;
  private showAddDestForm = false;
  private destDraftType: 'iban' | 'wallet' | 'stripe' = 'iban';
  private destDraftLabel = '';
  private destDraftRecipient = '';
  private destDraftAddress = '';
  private destDraftBic = '';
  private destDraftMakeDefault = true;
  private destFormFeedback = '';
  private destFormFeedbackColor = '';
  private authCodeDraft = '';

  constructor(actions: MobileActions) {
    this.actions = actions;

    // Discreet desktop pill button to preview the mobile app anytime.
    this.switchBtn = el('button', undefined, 'Mobile View');
    this.switchBtn.id = 'np-mobile-switch';
    this.switchBtn.type = 'button';
    this.switchBtn.addEventListener('click', () => this.setActive(true));
    document.body.appendChild(this.switchBtn);

    // Full-screen mobile app shell.
    this.shell = el('div');
    this.shell.id = 'np-mobile-shell';
    this.shell.hidden = true;

    const header = el('header', 'np-m-header');
    const brand = el('div', 'np-m-brand');
    brand.appendChild(el('strong', undefined, 'NeuralPay'));
    this.headerModeSpan = el('span', undefined, 'SANDBOX');
    brand.appendChild(this.headerModeSpan);

    const hActions = el('div', 'np-m-header-actions');
    this.langBtn = el('button', 'np-m-icon-btn', 'EN');
    this.langBtn.type = 'button';
    this.langBtn.addEventListener('click', () => {
      this.actions.toggleLocale();
      this.render();
    });
    this.themeBtn = el('button', 'np-m-icon-btn', 'Theme');
    this.themeBtn.type = 'button';
    this.themeBtn.addEventListener('click', () => {
      this.actions.toggleTheme();
      this.render();
    });
    const xrBtn = el('button', 'np-m-icon-btn accent', '3D XR');
    xrBtn.type = 'button';
    xrBtn.addEventListener('click', () => this.setActive(false));
    hActions.append(this.langBtn, this.themeBtn, xrBtn);
    header.append(brand, hActions);

    this.mainEl = el('main', 'np-m-main');

    this.navEl = el('nav', 'np-m-nav');
    NAV_TABS.forEach((tab) => {
      const btn = el('button', 'np-m-nav-btn');
      btn.type = 'button';
      btn.appendChild(svgIcon(tab.icon));
      btn.appendChild(el('span', undefined, tab.label));
      btn.addEventListener('click', () => {
        this.activeTab = tab.id;
        this.render();
        this.mainEl.scrollTop = 0;
      });
      this.navButtons.set(tab.id, btn);
      this.navEl.appendChild(btn);
    });

    this.shell.append(header, this.mainEl, this.navEl);
    document.body.appendChild(this.shell);

    const params = new URLSearchParams(window.location.search);
    const forcedView = params.get('view');
    const shouldAutoOpen =
      forcedView === 'mobile' ||
      (forcedView !== 'xr' &&
        forcedView !== 'desktop' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(max-width: 768px)').matches);
    this.setActive(shouldAutoOpen);
  }

  isActive(): boolean {
    return this.active;
  }

  setActive(next: boolean): void {
    this.active = next;
    this.shell.hidden = !next;
    document.body.dataset.mobileMode = next ? 'true' : 'false';
    if (next) {
      this.render();
    }
  }

  sync(): void {
    if (this.active) {
      // Avoid blowing away focus while user is typing or choosing an option.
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
  }

  dispose(): void {
    this.shell.remove();
    this.switchBtn.remove();
  }

  private render(): void {
    const s = this.actions.getSnapshot();
    this.headerModeSpan.textContent = s.liveMode ? 'LIVE IBAN' : 'SANDBOX';
    this.headerModeSpan.style.color = s.liveMode ? 'var(--m-emerald)' : 'var(--m-amber)';
    this.langBtn.textContent = s.locale.toUpperCase();
    this.themeBtn.textContent =
      s.theme === 'obsidian' ? 'Dark' : s.theme === 'daylight' ? 'Light' : 'Warm';

    this.navButtons.forEach((btn, id) => {
      btn.classList.toggle('active', id === this.activeTab);
    });

    this.mainEl.replaceChildren();
    if (this.activeTab === 'home') this.renderHome(s);
    else if (this.activeTab === 'send') this.renderSend(s);
    else if (this.activeTab === 'markets') this.renderMarkets(s);
    else if (this.activeTab === 'ledger') this.renderLedger(s);
    else this.renderMore(s);
  }

  private renderHome(s: MobileSnapshot): void {
    const totalEur = totalTreasuryEur(s.balances, s.treasuryBalances, s.rates);
    const spent = computeDailyOutgoingEur(s.history);
    const capPct = Math.min(100, (spent / Math.max(1, s.dailyCapEur)) * 100);

    // Total Balance Hero Card
    const hero = el('section', 'np-m-card hero');
    const heroTitle = el('div', 'np-m-card-title');
    heroTitle.append(el('span', undefined, 'Total Treasury'), el('span', undefined, s.rates.source));
    hero.append(heroTitle, el('div', 'np-m-balance-big', formatEur(totalEur)));

    const quickRow = el('div', 'np-m-grid-3');
    const qSend = el('button', 'np-m-btn primary sm', 'Send');
    qSend.type = 'button';
    qSend.addEventListener('click', () => {
      this.activeTab = 'send';
      this.render();
    });
    const qSwap = el('button', 'np-m-btn cyan sm', 'Swap');
    qSwap.type = 'button';
    qSwap.addEventListener('click', () => {
      this.activeTab = 'markets';
      this.render();
    });
    const qLedger = el('button', 'np-m-btn gold sm', 'History');
    qLedger.type = 'button';
    qLedger.addEventListener('click', () => {
      this.activeTab = 'ledger';
      this.render();
    });
    quickRow.append(qSend, qSwap, qLedger);
    hero.appendChild(quickRow);
    this.mainEl.appendChild(hero);

    // Balances List
    const balCard = el('section', 'np-m-card');
    balCard.appendChild(el('div', 'np-m-card-title', 'Vault Balances'));
    const assets: Array<{label: string; value: string; color: string}> = [
      {label: 'EUR · SEPA Vault', value: formatEur(s.balances.EUR), color: 'var(--m-emerald)'},
      {
        label: 'USDC · L2 Liquid',
        value: s.balances.USDC.toLocaleString('en-US', {maximumFractionDigits: 2}),
        color: 'var(--m-accent)',
      },
      {label: 'BTC · Cold Spot', value: s.balances.BTC.toFixed(4), color: 'var(--m-amber)'},
      {label: 'ETH · Staked L2', value: s.balances.ETH.toFixed(3), color: 'var(--m-indigo)'},
    ];
    assets.forEach((a) => {
      const tile = el('div', 'np-m-tile');
      const left = el('div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '9px';
      const dot = el('span', 'np-m-dot');
      dot.style.background = a.color;
      left.append(dot, el('span', undefined, a.label));
      const val = el('strong', undefined, a.value);
      tile.append(left, val);
      balCard.appendChild(tile);
    });
    this.mainEl.appendChild(balCard);

    // Multi-currency Treasury Card
    const fxCard = el('section', 'np-m-card');
    const fxHead = el('div', 'np-m-card-title');
    fxHead.append(
      el('span', undefined, 'USD / GBP Treasury'),
      el('span', undefined, `1€ = $${s.rates.eurToUsd.toFixed(2)} · £${s.rates.eurToGbp.toFixed(2)}`),
    );
    const fxBalances = el('div', 'np-m-grid-2');
    const usdBox = el('div', 'np-m-tile-stack');
    usdBox.append(el('span', 'np-m-label', 'USD Reserve'), el('strong', undefined, formatFiat(s.treasuryBalances.USD, 'USD')));
    const gbpBox = el('div', 'np-m-tile-stack');
    gbpBox.append(el('span', 'np-m-label', 'GBP Reserve'), el('strong', undefined, formatFiat(s.treasuryBalances.GBP, 'GBP')));
    fxBalances.append(usdBox, gbpBox);

    const fxBtns = el('div', 'np-m-grid-2');
    const toUsd = el('button', 'np-m-btn sm', '+€500 → USD');
    toUsd.type = 'button';
    toUsd.addEventListener('click', () => this.actions.convertTreasury('eur_to_usd'));
    const toGbp = el('button', 'np-m-btn sm', '+€500 → GBP');
    toGbp.type = 'button';
    toGbp.addEventListener('click', () => this.actions.convertTreasury('eur_to_gbp'));
    const backUsd = el('button', 'np-m-btn sm', 'USD → EUR');
    backUsd.type = 'button';
    backUsd.addEventListener('click', () => this.actions.convertTreasury('usd_to_eur'));
    const backGbp = el('button', 'np-m-btn sm', 'GBP → EUR');
    backGbp.type = 'button';
    backGbp.addEventListener('click', () => this.actions.convertTreasury('gbp_to_eur'));
    fxBtns.append(toUsd, toGbp, backUsd, backGbp);
    fxCard.append(fxHead, fxBalances, fxBtns);
    this.mainEl.appendChild(fxCard);

    // Daily Cap + Cloud Sync Card
    const secCard = el('section', 'np-m-card');
    const capHead = el('div', 'np-m-card-title');
    capHead.append(
      el('span', undefined, 'Daily Transfer Limit'),
      el('span', undefined, `${formatEur(spent)} / ${formatEur(s.dailyCapEur)}`),
    );
    const bar = el('div', 'np-m-progress');
    const fill = el('div');
    fill.style.width = `${capPct.toFixed(1)}%`;
    bar.appendChild(fill);
    secCard.append(capHead, bar);

    const cloudRow = el('div', 'np-m-row');
    const cloudInfo = el('span', 'np-m-label', s.cloudUserEmail ? `Synced · ${s.cloudUserEmail}` : 'Local storage only');
    cloudRow.appendChild(cloudInfo);
    const cloudBtn = el('button', 'np-m-btn sm cyan', s.cloudUserEmail ? (s.cloudSyncing ? 'Syncing…' : 'Sync') : 'Sign In');
    cloudBtn.type = 'button';
    cloudBtn.addEventListener('click', () => {
      if (s.cloudUserEmail) void this.actions.cloudSync();
      else void this.actions.cloudSignIn();
    });
    cloudRow.appendChild(cloudBtn);
    secCard.appendChild(cloudRow);
    this.mainEl.appendChild(secCard);
  }

  private renderSend(s: MobileSnapshot): void {
    const rail = getRail(s.activeRailId);
    const isIban = rail.destinationType === 'iban';
    const isStripe = rail.destinationType === 'stripe';

    const card = el('section', 'np-m-card');
    const head = el('div', 'np-m-card-title');
    head.append(el('span', undefined, 'Send Payout'), el('span', undefined, rail.eta));
    card.appendChild(head);

    // One-tap Easy Payout Destination Picker
    const sortedDests = sortEasyDestinations(s.destinations);
    if (sortedDests.length > 0) {
      const quickLabel = el('div', 'np-m-row');
      quickLabel.append(el('span', 'np-m-label', 'Easy Payout Destinations'));
      const addNewBtn = el('button', 'np-m-icon-btn', '+ Add');
      addNewBtn.type = 'button';
      addNewBtn.addEventListener('click', () => {
        this.showAddDestForm = true;
        this.activeTab = 'more';
        this.render();
        this.mainEl.scrollTop = 0;
      });
      quickLabel.append(addNewBtn);
      card.appendChild(quickLabel);

      const chipRow = el('div', 'np-m-dest-chip-row');
      sortedDests.slice(0, 8).forEach((d) => {
        const prefix = d.isDefault ? '★ ' : '';
        const chip = el('button', `np-m-dest-chip${d.isDefault ? ' default' : ''}`, `${prefix}${d.label}`);
        chip.type = 'button';
        chip.addEventListener('click', () => {
          this.actions.loadDestinationToSend(d);
          this.render();
        });
        chipRow.appendChild(chip);
      });
      card.appendChild(chipRow);
    }

    // Rail Selection Chips
    const chipWrap = el('div', 'np-m-chips');
    MOBILE_RAILS.forEach((mr) => {
      const chip = el('button', `np-m-chip${s.activeRailId === mr.id ? ' active' : ''}`, mr.label);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        this.actions.selectRail(mr.id);
        this.render();
      });
      chipWrap.appendChild(chip);
    });
    card.appendChild(chipWrap);

    // Live vs Sandbox toggle
    const modeRow = el('div', 'np-m-row');
    modeRow.appendChild(el('span', 'np-m-label', 'Settlement Mode'));
    const modeBtn = el(
      'button',
      `np-m-btn sm${s.liveMode ? ' primary' : ''}`,
      s.liveMode ? 'Live IBAN Auth ON' : 'Sandbox (Instant)',
    );
    modeBtn.type = 'button';
    modeBtn.addEventListener('click', () => {
      this.actions.setLiveMode(!s.liveMode);
      this.render();
    });
    modeRow.appendChild(modeBtn);
    card.appendChild(modeRow);

    // Currency selector
    const currRow = el('div', 'np-m-grid-3');
    (['EUR', 'USD', 'GBP'] as FiatCurrency[]).forEach((c) => {
      const cb = el('button', `np-m-btn sm${s.activePayoutCurrency === c ? ' cyan' : ''}`, c);
      cb.type = 'button';
      cb.addEventListener('click', () => {
        this.actions.setPayoutCurrency(c);
        this.render();
      });
      currRow.appendChild(cb);
    });
    card.appendChild(currRow);

    // Destination Input
    const destField = el('div', 'np-m-field');
    destField.appendChild(
      el(
        'label',
        'np-m-label',
        isIban ? 'Beneficiary IBAN' : isStripe ? 'Stripe Email or acct_...' : 'Crypto Wallet Address',
      ),
    );
    const destInput = el('input', 'np-m-input');
    destInput.type = 'text';
    destInput.value = s.destinationValue;
    destInput.placeholder = isIban ? 'DE89 3704 0044 0532 0130 00' : isStripe ? 'name@example.com' : '0x… or bc1…';
    const destHint = el('div', 'np-m-status');
    const updateDestHint = (val: string) => {
      if (isIban) {
        const check = validateIban(val);
        if (check.valid) {
          const bank = lookupBankByIban(check.normalized);
          destHint.textContent = `✓ ${bank.bankName} · ${bank.bic}`;
          destHint.style.color = 'var(--m-emerald)';
        } else {
          destHint.textContent = check.message;
          destHint.style.color = 'var(--m-amber)';
        }
      } else if (isStripe) {
        const check = validateStripeDestination(val);
        destHint.textContent = check.valid ? `✓ ${check.message}` : check.message;
        destHint.style.color = check.valid ? 'var(--m-emerald)' : 'var(--m-amber)';
      } else {
        const check = validateCryptoWallet(val);
        destHint.textContent = check.valid ? `✓ ${check.message}` : check.message;
        destHint.style.color = check.valid ? 'var(--m-emerald)' : 'var(--m-amber)';
      }
    };
    updateDestHint(s.destinationValue);
    destInput.addEventListener('input', () => {
      this.actions.setDestination(destInput.value);
      updateDestHint(destInput.value);
    });
    destField.append(destInput, destHint);
    card.appendChild(destField);

    // Recipient Input
    const recField = el('div', 'np-m-field');
    recField.appendChild(el('label', 'np-m-label', 'Recipient Name'));
    const recInput = el('input', 'np-m-input');
    recInput.type = 'text';
    recInput.value = s.recipientValue;
    recInput.placeholder = 'Full name or company';
    recInput.addEventListener('input', () => this.actions.setRecipient(recInput.value));
    recField.appendChild(recInput);
    card.appendChild(recField);

    if (isIban) {
      const bicField = el('div', 'np-m-field');
      bicField.appendChild(
        el('label', 'np-m-label', s.liveMode ? 'BIC / SWIFT Code (required in Live mode)' : 'BIC / SWIFT Code (optional)'),
      );
      const bicInput = el('input', 'np-m-input');
      bicInput.type = 'text';
      bicInput.value = s.bicOverride;
      bicInput.placeholder = 'COBADEFFXXX';
      const bicHint = el('div', 'np-m-hint');
      const updateBicHint = (val: string) => {
        const clean = val.trim().toUpperCase();
        bicInput.style.borderColor = !clean || validateBic(clean) ? '' : 'var(--m-red)';
        if (clean) {
          bicHint.textContent = validateBic(clean)
            ? `✓ Valid ISO 9362 BIC (${clean})`
            : 'BIC/SWIFT must be 8 or 11 valid characters';
          bicHint.style.color = validateBic(clean) ? 'var(--m-emerald)' : 'var(--m-red)';
        } else if (s.liveMode) {
          const check = validateIban(s.destinationValue);
          const bank = check.valid ? lookupBankByIban(check.normalized) : null;
          bicHint.textContent = bank
            ? `Required for Live IBAN · Detected: ${bank.bic}`
            : 'Required for Live IBAN (8 or 11 chars, ISO 9362)';
          bicHint.style.color = 'var(--m-amber)';
        } else {
          bicHint.textContent = '';
        }
      };
      updateBicHint(s.bicOverride);
      bicInput.addEventListener('input', () => {
        const clean = bicInput.value.toUpperCase();
        this.actions.setBic(clean);
        updateBicHint(clean);
      });
      bicField.append(bicInput, bicHint);
      if (s.liveMode && !s.bicOverride.trim()) {
        const check = validateIban(s.destinationValue);
        if (check.valid) {
          const bank = lookupBankByIban(check.normalized);
          const fillBtn = el('button', 'np-m-chip', `Use ${bank.bic}`);
          fillBtn.type = 'button';
          fillBtn.addEventListener('click', () => {
            this.actions.setBic(bank.bic);
            this.render();
          });
          bicField.appendChild(fillBtn);
        }
      }
      card.appendChild(bicField);
    }

    // Amount + Presets
    const amtField = el('div', 'np-m-field');
    amtField.appendChild(el('label', 'np-m-label', 'Amount (EUR equivalent)'));
    const amtInput = el('input', 'np-m-input');
    amtInput.type = 'number';
    amtInput.inputMode = 'decimal';
    amtInput.min = '1';
    amtInput.value = String(s.amountEur);
    const quoteBox = el('div', 'np-m-status');
    const updateQuoteText = (amt: number) => {
      const safe = Number.isFinite(amt) && amt > 0 ? amt : 0;
      const q = computeQuote(rail, safe, s.rates, s.activeFeeTierId, s.activeNetworkId);
      quoteBox.textContent = `Fee: ${formatEur(q.feeEur)}  ·  Net Payout: ${formatEur(q.netEur)}  ·  ETA: ${rail.eta}`;
    };
    updateQuoteText(s.amountEur);
    amtInput.addEventListener('input', () => {
      const v = Number(amtInput.value);
      if (Number.isFinite(v) && v >= 0) {
        this.actions.setAmountEur(v);
        updateQuoteText(v);
      }
    });
    const presets = el('div', 'np-m-chips');
    [100, 500, 1000, 2500].forEach((val) => {
      const b = el('button', `np-m-chip${s.amountEur === val ? ' active' : ''}`, `€${val.toLocaleString('en-US')}`);
      b.type = 'button';
      b.addEventListener('click', () => {
        amtInput.value = String(val);
        this.actions.setAmountEur(val);
        updateQuoteText(val);
        this.render();
      });
      presets.appendChild(b);
    });
    amtField.append(amtInput, presets, quoteBox);
    card.appendChild(amtField);

    // Reference
    const refField = el('div', 'np-m-field');
    refField.appendChild(el('label', 'np-m-label', 'Remittance Reference'));
    const refInput = el('input', 'np-m-input');
    refInput.type = 'text';
    refInput.maxLength = 35;
    refInput.value = s.remittanceValue;
    refInput.placeholder = 'Invoice or memo';
    refInput.addEventListener('input', () => this.actions.setRemittance(refInput.value));
    refField.appendChild(refInput);
    card.appendChild(refField);

    // Primary Send Action
    const sendBtn = el(
      'button',
      'np-m-btn primary',
      s.liveMode && isIban ? 'Authorize Live IBAN Payout' : `Send via ${rail.shortLabel}`,
    );
    sendBtn.type = 'button';
    sendBtn.style.padding = '14px';
    sendBtn.style.fontSize = '15px';
    sendBtn.addEventListener('click', async () => {
      await this.actions.submitPayout();
      this.render();
    });
    card.appendChild(sendBtn);

    if (s.pendingAuth && isIban) {
      const auth = s.pendingAuth;
      const authBox = el('div', 'np-m-card');
      authBox.style.borderColor = 'var(--m-amber)';
      authBox.appendChild(el('div', 'np-m-card-title', 'Live IBAN Authorization Required'));
      authBox.appendChild(
        el('div', 'np-m-status', `${formatEur(auth.amountEur)} → ${auth.destinationMasked} · BIC ${auth.bic}`),
      );
      const digest = el('div', 'np-m-status', `SHA-256: ${auth.hash}`);
      digest.style.fontFamily = 'IBM Plex Mono, ui-monospace, monospace';
      digest.style.wordBreak = 'break-all';
      authBox.appendChild(digest);

      const codeBox = el('div', 'np-m-status', `2FA Challenge Code: ${auth.code}`);
      codeBox.style.fontFamily = 'IBM Plex Mono, ui-monospace, monospace';
      codeBox.style.fontWeight = '700';
      codeBox.style.color = 'var(--m-emerald)';
      authBox.appendChild(codeBox);

      const codeField = el('div', 'np-m-field');
      codeField.appendChild(el('label', 'np-m-label', 'Enter 6-digit 2FA Code'));
      const codeInput = el('input', 'np-m-input');
      codeInput.type = 'text';
      codeInput.inputMode = 'numeric';
      codeInput.maxLength = 6;
      codeInput.placeholder = '123456';
      codeInput.value = this.authCodeDraft;
      codeInput.addEventListener('input', () => {
        this.authCodeDraft = codeInput.value.replace(/\D/g, '').slice(0, 6);
        codeInput.value = this.authCodeDraft;
      });
      codeField.appendChild(codeInput);
      authBox.appendChild(codeField);

      const btnRow = el('div', 'np-m-grid-2');
      const confirmBtn = el('button', 'np-m-btn primary', 'Confirm & Send');
      confirmBtn.type = 'button';
      confirmBtn.addEventListener('click', () => {
        this.actions.confirmLiveAuth(this.authCodeDraft);
        this.authCodeDraft = '';
        this.render();
      });
      const cancelBtn = el('button', 'np-m-btn', 'Cancel');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        this.authCodeDraft = '';
        this.actions.cancelLiveAuth();
        this.render();
      });
      btnRow.append(confirmBtn, cancelBtn);
      authBox.appendChild(btnRow);
      card.appendChild(authBox);
    }

    if (s.statusBanner) {
      const st = el('div', 'np-m-status', s.statusBanner);
      if (s.statusBannerColor) st.style.color = s.statusBannerColor;
      card.appendChild(st);
    }

    this.mainEl.appendChild(card);
  }

  private renderMarkets(s: MobileSnapshot): void {
    // Timeframe chips + refresh
    const ctrl = el('section', 'np-m-card');
    const row = el('div', 'np-m-row');
    const tfChips = el('div', 'np-m-chips');
    (['24H', '7D', '30D'] as ChartTimeframe[]).forEach((tf) => {
      const c = el('button', `np-m-chip${s.chartTimeframe === tf ? ' active' : ''}`, tf);
      c.type = 'button';
      c.addEventListener('click', () => {
        this.actions.setTimeframe(tf);
        this.render();
      });
      tfChips.appendChild(c);
    });
    const refreshBtn = el('button', 'np-m-btn sm cyan', 'Refresh');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', async () => {
      await this.actions.refreshMarkets();
      this.render();
    });
    row.append(tfChips, refreshBtn);
    ctrl.appendChild(row);
    this.mainEl.appendChild(ctrl);

    // Asset Sparkline Cards
    const assets: Array<{sym: Exclude<AssetSymbol, 'EUR'>; color: string}> = [
      {sym: 'BTC', color: '#f59e0b'},
      {sym: 'ETH', color: '#818cf8'},
      {sym: 'USDC', color: '#38bdf8'},
    ];
    assets.forEach(({sym, color}) => {
      const sig = s.signals[sym];
      const card = el('section', 'np-m-card');
      const head = el('div', 'np-m-row');
      const left = el('div');
      left.append(
        el('strong', undefined, `${sym} / EUR`),
        el('div', 'np-m-label', sig.trend),
      );
      const right = el('div');
      right.style.textAlign = 'right';
      const priceText = sym === 'USDC' ? `€${s.rates[sym].toFixed(4)}` : formatEur(s.rates[sym]);
      const deltaText = `${sig.changePct >= 0 ? '+' : ''}${sig.changePct.toFixed(2)}%`;
      const deltaEl = el('div', 'np-m-label', deltaText);
      deltaEl.style.color = sig.changePct >= 0 ? 'var(--m-emerald)' : 'var(--m-red)';
      right.append(el('strong', undefined, priceText), deltaEl);
      head.append(left, right);
      card.append(head, buildSparklineSvg(sig.series, color));
      this.mainEl.appendChild(card);
    });

    // Quick Swap Card
    const swapCard = el('section', 'np-m-card');
    swapCard.appendChild(el('div', 'np-m-card-title', 'Quick Swap'));
    const selRow = el('div', 'np-m-grid-2');
    const fromSel = el('select', 'np-m-select');
    const toSel = el('select', 'np-m-select');
    (['EUR', 'USDC', 'BTC', 'ETH'] as AssetSymbol[]).forEach((sym) => {
      const o1 = el('option', undefined, `From: ${sym}`);
      o1.value = sym;
      if (sym === this.swapFrom) o1.selected = true;
      fromSel.appendChild(o1);

      const o2 = el('option', undefined, `To: ${sym}`);
      o2.value = sym;
      if (sym === this.swapTo) o2.selected = true;
      toSel.appendChild(o2);
    });
    fromSel.addEventListener('change', () => {
      this.swapFrom = fromSel.value as AssetSymbol;
    });
    toSel.addEventListener('change', () => {
      this.swapTo = toSel.value as AssetSymbol;
    });
    selRow.append(fromSel, toSel);

    const amtInput = el('input', 'np-m-input');
    amtInput.type = 'number';
    amtInput.inputMode = 'decimal';
    amtInput.value = String(this.swapAmt);
    amtInput.addEventListener('input', () => {
      this.swapAmt = Number(amtInput.value) || 0;
    });

    const swapBtn = el('button', 'np-m-btn cyan', 'Execute Swap');
    swapBtn.type = 'button';
    swapBtn.addEventListener('click', () => {
      this.actions.executeQuickSwap(this.swapFrom, this.swapTo, this.swapAmt);
      this.render();
    });
    swapCard.append(selRow, amtInput, swapBtn);
    this.mainEl.appendChild(swapCard);
  }

  private renderLedger(s: MobileSnapshot): void {
    const tools = el('section', 'np-m-card');
    const chips = el('div', 'np-m-chips');
    const filters: Array<{id: LedgerFilter; label: string}> = [
      {id: 'all', label: 'All'},
      {id: 'iban', label: 'IBAN'},
      {id: 'crypto', label: 'Crypto'},
      {id: 'stripe', label: 'Stripe'},
      {id: 'audit', label: 'Audit'},
    ];
    filters.forEach((f) => {
      const b = el('button', `np-m-chip${this.ledgerFilter === f.id ? ' active' : ''}`, f.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.ledgerFilter = f.id;
        this.render();
      });
      chips.appendChild(b);
    });

    const expRow = el('div', 'np-m-grid-3');
    const cBtn = el('button', 'np-m-btn sm gold', 'CSV');
    cBtn.type = 'button';
    cBtn.addEventListener('click', () => this.actions.exportCsv());
    const xBtn = el('button', 'np-m-btn sm', 'XML');
    xBtn.type = 'button';
    xBtn.addEventListener('click', () => this.actions.exportXml());
    const sBtn = el('button', 'np-m-btn sm cyan', 'Statement');
    sBtn.type = 'button';
    sBtn.addEventListener('click', () => this.actions.exportStatementHtml());
    expRow.append(cBtn, xBtn, sBtn);

    tools.append(
      el('div', 'np-m-card-title', `Activity · ${formatMonthLabel(s.selectedStatementMonth)}`),
      chips,
      expRow,
    );
    this.mainEl.appendChild(tools);

    const listCard = el('section', 'np-m-card');
    if (this.ledgerFilter === 'audit') {
      if (s.auditLog.length === 0) {
        listCard.appendChild(el('div', 'np-m-label', 'No FraudGuard events recorded.'));
      } else {
        s.auditLog.slice(0, 40).forEach((ev) => {
          const item = el('div', 'np-m-ledger-item');
          const top = el('div', 'np-m-row');
          top.append(el('strong', undefined, ev.ruleId), el('span', 'np-m-label', ev.severity));
          item.append(top, el('div', 'np-m-label', ev.reason), el('div', 'np-m-label', formatTimeAgo(ev.timestamp)));
          listCard.appendChild(item);
        });
      }
      this.mainEl.appendChild(listCard);
      return;
    }

    const items = s.history.filter((rec) => {
      if (this.ledgerFilter === 'all') return true;
      if (this.ledgerFilter === 'iban') return rec.railId === 'sepa_instant' || rec.railId === 'swift_lowfee' || rec.railId === 'batch_iban';
      if (this.ledgerFilter === 'stripe') return rec.railId === 'stripe_connect';
      if (this.ledgerFilter === 'crypto') return rec.railId === 'crypto_wallet' || rec.railId === 'btc_to_iban' || rec.railId === 'eth_to_iban' || rec.railId === 'usdc_to_iban';
      return true;
    });

    if (items.length === 0) {
      listCard.appendChild(el('div', 'np-m-label', 'No matching payouts yet.'));
    } else {
      items.slice(0, 40).forEach((rec) => {
        const item = el('div', 'np-m-ledger-item');
        const top = el('div', 'np-m-row');
        top.append(el('strong', undefined, rec.recipient), el('strong', undefined, formatEur(rec.amountEur)));
        const mid = el('div', 'np-m-row');
        mid.append(el('span', 'np-m-label', `${rec.railLabel} · ${rec.destinationMasked}`), el('span', 'np-m-label', rec.status));
        const bot = el('div', 'np-m-row');
        bot.append(el('span', 'np-m-label', rec.refCode), el('span', 'np-m-label', formatTimeAgo(rec.timestamp)));
        item.append(top, mid, bot);
        listCard.appendChild(item);
      });
    }
    this.mainEl.appendChild(listCard);
  }

  private renderMore(s: MobileSnapshot): void {
    // Stripe Storefront Card
    const stripeCard = el('section', 'np-m-card');
    const sHead = el('div', 'np-m-card-title');
    sHead.append(
      el('span', undefined, 'Stripe Connect Storefront'),
      el('span', undefined, s.stripeBackendConfigured ? 'LIVE' : 'SANDBOX'),
    );
    stripeCard.appendChild(sHead);
    if (s.stripeProducts.length === 0) {
      stripeCard.appendChild(el('div', 'np-m-label', 'No products loaded yet.'));
    } else {
      s.stripeProducts.slice(0, 6).forEach((prod) => {
        const tile = el('div', 'np-m-tile');
        const info = el('div');
        info.append(
          el('strong', undefined, prod.name),
          el('div', 'np-m-label', `$${(prod.unitAmount / 100).toFixed(2)} ${prod.currency.toUpperCase()}`),
        );
        const buy = el('button', 'np-m-btn sm cyan', 'Checkout');
        buy.type = 'button';
        buy.addEventListener('click', () => {
          void this.actions.stripeCheckout(prod);
        });
        tile.append(info, buy);
        stripeCard.appendChild(tile);
      });
    }
    const subBtn = el('button', 'np-m-btn sm gold', 'Subscribe (Embedded Form)');
    subBtn.type = 'button';
    subBtn.addEventListener('click', () => {
      void this.actions.stripeSubscribe();
    });
    stripeCard.appendChild(subBtn);
    this.mainEl.appendChild(stripeCard);

    // Standing Orders Card
    const soCard = el('section', 'np-m-card');
    soCard.appendChild(el('div', 'np-m-card-title', 'Standing Orders'));
    if (s.scheduledPayments.length === 0) {
      soCard.appendChild(el('div', 'np-m-label', 'No monthly standing orders configured.'));
    } else {
      s.scheduledPayments.slice(0, 10).forEach((ord) => {
        const tile = el('div', 'np-m-ledger-item');
        const top = el('div', 'np-m-row');
        top.append(el('strong', undefined, ord.label), el('strong', undefined, formatEur(ord.amountEur)));
        const bot = el('div', 'np-m-row');
        bot.append(
          el('span', 'np-m-label', ord.retryQueued ? 'Blocked · Retry Queued' : ord.enabled ? `Active · Day ${ord.dayOfMonth ?? 1}` : 'Paused'),
        );
        const actions = el('div');
        actions.style.display = 'flex';
        actions.style.gap = '6px';
        if (ord.retryQueued) {
          const rBtn = el('button', 'np-m-btn sm primary', 'Retry');
          rBtn.type = 'button';
          rBtn.addEventListener('click', async () => {
            await this.actions.retryOrder(ord.id);
            this.render();
          });
          actions.appendChild(rBtn);
        }
        const tBtn = el('button', 'np-m-btn sm', ord.enabled ? 'Pause' : 'Resume');
        tBtn.type = 'button';
        tBtn.addEventListener('click', () => {
          this.actions.toggleOrderEnabled(ord.id);
          this.render();
        });
        actions.appendChild(tBtn);
        bot.appendChild(actions);
        tile.append(top, bot);
        soCard.appendChild(tile);
      });
    }
    this.mainEl.appendChild(soCard);

    // Easy Payout Destinations Hub (#123B34 / #F5F5EF)
    const destCard = el('section', 'np-m-card easy-dest');
    const banner = el('div', 'np-m-easy-banner');
    const bText = el('div');
    bText.append(
      el('strong', undefined, 'Easy Payout Destinations'),
      el('div', undefined, 'One-tap verified IBAN, Crypto & Stripe routes'),
    );
    const bBadge = el('span', 'np-m-easy-badge', `${s.destinations.length} SAVED`);
    banner.append(bText, bBadge);
    destCard.appendChild(banner);

    const toggleFormBtn = el(
      'button',
      `np-m-btn sm${this.showAddDestForm ? '' : ' primary'}`,
      this.showAddDestForm ? 'Close New Destination Form' : '+ Add Easy Payout Destination',
    );
    toggleFormBtn.type = 'button';
    toggleFormBtn.addEventListener('click', () => {
      this.showAddDestForm = !this.showAddDestForm;
      this.destFormFeedback = '';
      this.render();
    });
    destCard.appendChild(toggleFormBtn);

    if (this.showAddDestForm) {
      const formBox = el('div', 'np-m-ledger-item');
      formBox.style.gap = '8px';

      const typeRow = el('div', 'np-m-grid-3');
      ([
        {id: 'iban', label: 'IBAN / SEPA'},
        {id: 'wallet', label: 'Crypto'},
        {id: 'stripe', label: 'Stripe'},
      ] as Array<{id: 'iban' | 'wallet' | 'stripe'; label: string}>).forEach((opt) => {
        const b = el('button', `np-m-btn sm${this.destDraftType === opt.id ? ' cyan' : ''}`, opt.label);
        b.type = 'button';
        b.addEventListener('click', () => {
          this.destDraftType = opt.id;
          this.destFormFeedback = '';
          this.render();
        });
        typeRow.appendChild(b);
      });
      formBox.appendChild(typeRow);

      const labelInput = el('input', 'np-m-input');
      labelInput.type = 'text';
      labelInput.placeholder = 'Nickname (e.g. Supplier DE, Treasury)';
      labelInput.value = this.destDraftLabel;
      labelInput.addEventListener('input', () => {
        this.destDraftLabel = labelInput.value;
      });

      const recInput = el('input', 'np-m-input');
      recInput.type = 'text';
      recInput.placeholder = 'Recipient full name or company';
      recInput.value = this.destDraftRecipient;
      recInput.addEventListener('input', () => {
        this.destDraftRecipient = recInput.value;
      });

      const addrInput = el('input', 'np-m-input');
      addrInput.type = 'text';
      addrInput.placeholder =
        this.destDraftType === 'iban'
          ? 'DE89 3704 0044 0532 0130 00'
          : this.destDraftType === 'stripe'
            ? 'name@company.com or acct_...'
            : '0x... or bc1... wallet';
      addrInput.value = this.destDraftAddress;

      const hint = el('div', 'np-m-status');
      const refreshDraftHint = () => {
        const res = buildEasyPayoutDestination({
          type: this.destDraftType,
          label: this.destDraftLabel,
          recipient: this.destDraftRecipient,
          address: this.destDraftAddress,
          bic: this.destDraftBic,
        });
        if (res.ok && res.destination) {
          hint.textContent = `✓ Verified ${res.destination.countryOrNetwork}${res.bankName ? ` · ${res.bankName}` : ''}`;
          hint.style.color = 'var(--m-emerald)';
        } else {
          hint.textContent = this.destDraftAddress.trim()
            ? res.error || 'Invalid destination'
            : 'Enter destination details to validate instantly.';
          hint.style.color = this.destDraftAddress.trim() ? 'var(--m-amber)' : 'var(--m-muted)';
        }
      };
      refreshDraftHint();
      addrInput.addEventListener('input', () => {
        this.destDraftAddress = addrInput.value;
        refreshDraftHint();
      });

      formBox.append(labelInput, recInput, addrInput);

      if (this.destDraftType === 'iban') {
        const bicInput = el('input', 'np-m-input');
        bicInput.type = 'text';
        bicInput.placeholder = 'BIC / SWIFT (optional — auto-detected)';
        bicInput.value = this.destDraftBic;
        bicInput.addEventListener('input', () => {
          this.destDraftBic = bicInput.value.toUpperCase();
          refreshDraftHint();
        });
        formBox.appendChild(bicInput);
      }

      const pinRow = el('label', 'np-m-row');
      pinRow.style.cursor = 'pointer';
      pinRow.append(el('span', 'np-m-label', 'Pin as default payout destination'));
      const pinCheck = el('input');
      pinCheck.type = 'checkbox';
      pinCheck.checked = this.destDraftMakeDefault;
      pinCheck.addEventListener('change', () => {
        this.destDraftMakeDefault = pinCheck.checked;
      });
      pinRow.append(pinCheck);
      formBox.append(pinRow, hint);

      const saveRow = el('div', 'np-m-grid-2');
      const saveOnly = el('button', 'np-m-btn sm', 'Save Destination');
      saveOnly.type = 'button';
      const saveAndUse = el('button', 'np-m-btn sm primary', 'Save & Use Now');
      saveAndUse.type = 'button';
      const handleSave = (loadNow: boolean) => {
        const res = this.actions.addDestination(
          {
            type: this.destDraftType,
            label: this.destDraftLabel,
            recipient: this.destDraftRecipient,
            address: this.destDraftAddress,
            bic: this.destDraftBic,
            makeDefault: this.destDraftMakeDefault,
          },
          loadNow,
        );
        if (!res.ok) {
          this.destFormFeedback = res.error || 'Could not save destination.';
          this.destFormFeedbackColor = 'var(--m-red)';
          this.render();
          return;
        }
        this.destDraftLabel = '';
        this.destDraftRecipient = '';
        this.destDraftAddress = '';
        this.destDraftBic = '';
        this.destFormFeedback = 'Saved to Easy Payout Destinations.';
        this.destFormFeedbackColor = 'var(--m-emerald)';
        this.showAddDestForm = false;
        if (loadNow) {
          this.activeTab = 'send';
        }
        this.render();
      };
      saveOnly.addEventListener('click', () => handleSave(false));
      saveAndUse.addEventListener('click', () => handleSave(true));
      saveRow.append(saveOnly, saveAndUse);
      formBox.appendChild(saveRow);

      if (this.destFormFeedback) {
        const fb = el('div', 'np-m-status', this.destFormFeedback);
        if (this.destFormFeedbackColor) fb.style.color = this.destFormFeedbackColor;
        formBox.appendChild(fb);
      }

      destCard.appendChild(formBox);
    }

    sortEasyDestinations(s.destinations).forEach((d) => {
      const tile = el('div', 'np-m-ledger-item');
      const top = el('div', 'np-m-row');
      const info = el('div');
      info.append(
        el('strong', undefined, `${d.isDefault ? '★ ' : ''}${d.label}`),
        el(
          'div',
          'np-m-label',
          `${d.recipient} · ${maskDestination(d.address, d.type)}${d.bic ? ` · ${d.bic}` : ''}`,
        ),
      );
      top.append(info, el('span', 'np-m-label', d.type.toUpperCase()));

      const actRow = el('div', 'np-m-chips');
      const useBtn = el('button', 'np-m-btn sm primary', 'Use');
      useBtn.type = 'button';
      useBtn.addEventListener('click', () => {
        this.actions.loadDestinationToSend(d);
        this.activeTab = 'send';
        this.render();
      });
      const pinBtn = el('button', `np-m-btn sm${d.isDefault ? ' gold' : ''}`, d.isDefault ? 'Pinned' : 'Pin Default');
      pinBtn.type = 'button';
      pinBtn.addEventListener('click', () => {
        this.actions.setDefaultDestination(d.id);
        this.render();
      });
      const linkBtn = el('button', 'np-m-btn sm', 'Copy Link');
      linkBtn.type = 'button';
      linkBtn.addEventListener('click', async () => {
        const url = buildEasyPayoutDeepLink(d, s.amountEur);
        try {
          await navigator.clipboard?.writeText(url);
          linkBtn.textContent = 'Copied!';
        } catch {
          linkBtn.textContent = 'Ready';
        }
        window.setTimeout(() => {
          linkBtn.textContent = 'Copy Link';
        }, 1200);
      });
      const delBtn = el('button', 'np-m-btn sm danger', 'Remove');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        this.actions.deleteDestination(d.id);
        this.render();
      });
      actRow.append(useBtn, pinBtn, linkBtn, delBtn);
      tile.append(top, actRow);
      destCard.appendChild(tile);
    });
    this.mainEl.appendChild(destCard);

    // Statement Pack Exports
    const stmtCard = el('section', 'np-m-card');
    stmtCard.appendChild(el('div', 'np-m-card-title', `Statement Pack · ${formatMonthLabel(s.selectedStatementMonth)}`));
    const row = el('div', 'np-m-grid-3');
    const b1 = el('button', 'np-m-btn sm', 'CSV');
    b1.type = 'button';
    b1.addEventListener('click', () => this.actions.exportStatementCsv());
    const b2 = el('button', 'np-m-btn sm', 'pain.001');
    b2.type = 'button';
    b2.addEventListener('click', () => this.actions.exportStatementXml());
    const b3 = el('button', 'np-m-btn sm', 'HTML');
    b3.type = 'button';
    b3.addEventListener('click', () => this.actions.exportStatementHtml());
    row.append(b1, b2, b3);
    stmtCard.appendChild(row);
    this.mainEl.appendChild(stmtCard);

    // Account & Mode Card
    const acctCard = el('section', 'np-m-card');
    acctCard.appendChild(el('div', 'np-m-card-title', 'Workspace & View'));
    const btnRow = el('div', 'np-m-grid-2');
    const xrBtn = el('button', 'np-m-btn cyan', 'Open 3D XR View');
    xrBtn.type = 'button';
    xrBtn.addEventListener('click', () => this.setActive(false));
    const themeBtn = el('button', 'np-m-btn', 'Switch Theme');
    themeBtn.type = 'button';
    themeBtn.addEventListener('click', () => {
      this.actions.toggleTheme();
      this.render();
    });
    btnRow.append(xrBtn, themeBtn);
    acctCard.appendChild(btnRow);

    if (s.cloudUserEmail) {
      const signOut = el('button', 'np-m-btn sm', `Sign Out (${s.cloudUserEmail})`);
      signOut.type = 'button';
      signOut.addEventListener('click', async () => {
        await this.actions.cloudSignOut();
        this.render();
      });
      acctCard.appendChild(signOut);
    }
    this.mainEl.appendChild(acctCard);
  }
}
