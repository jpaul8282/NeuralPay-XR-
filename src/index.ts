import * as THREE from 'three';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import * as xb from 'xrblocks';

import {
  MAX_CSV_BYTES,
  buildSampleBatchCsv,
  parseBatchPayoutCsv,
  type BatchParseSummary,
} from './batchCsv.ts';
import {
  formatIban,
  lookupBankByIban,
  maskDestination,
  validateBic,
  validateCryptoWallet,
  validateIban,
  type ValidationResult,
} from './iban.ts';
import {getStrings, type UiStrings} from './i18n.ts';
import {
  runMonteCarloSimulation,
  type MonteCarloHorizonDays,
  type MonteCarloIterations,
  type MonteCarloResult,
} from './monteCarlo.ts';
import {NeuralVault} from './neuralVault.ts';
import {
  fetchAssetSignal,
  fetchLiveFxRates,
  getFallbackRates,
  getFallbackSignals,
  simulateMicroFxTick,
} from './rates.ts';
import {ReceiptCard3D} from './receiptCard3D.ts';
import {RibbonChart3D} from './ribbonChart3D.ts';
import {
  buildIso20022Xml,
  buildLedgerCsv,
  buildPrintableReceiptHtml,
  downloadTextFile,
  generateAuthCode,
  generatePinSalt,
  hashPinWithSalt,
  sanitizeReferenceText,
  sha256ShortHex,
} from './security.ts';
import {soundFx} from './sound.ts';
import {
  FEE_TIERS,
  FREQUENCY_LABELS,
  RAILS,
  REBALANCE_PRESETS,
  advanceScheduleTimestamp,
  computeDailyOutgoingEur,
  computeQuote,
  computeRebalancePlan,
  computeSwapQuote,
  formatAssetAmount,
  formatEur,
  formatFiat,
  formatTimeAgo,
  getFeeTier,
  getRail,
  loadState,
  makeRefCode,
  saveState,
  totalBalanceEur,
  totalTreasuryEur,
  type PersistedState,
} from './state.ts';
import {applyXbTheme, getPalette, type ThemePalette} from './theme.ts';
import type {
  AssetSymbol,
  ChartTimeframe,
  CryptoNetworkId,
  FeeTierId,
  FiatCurrency,
  FxRates,
  LedgerFilter,
  LinkedWallet,
  RailId,
  ScheduledPayment,
  ScheduleFrequency,
  SweepRule,
  TradingSignal,
  TransferRecord,
} from './types.ts';
import {
  CRYPTO_NETWORKS,
  connectBrowserWallet,
  createWatchOnlyDemoWallet,
  getCryptoNetwork,
} from './wallets.ts';

const QUICK_AMOUNTS = [250, 1000, 2500, 5000];
const CHART_ASSETS: Array<Exclude<AssetSymbol, 'EUR'>> = ['BTC', 'ETH', 'USDC'];
const TIMEFRAMES: ChartTimeframe[] = ['24H', '7D', '30D'];
const SWAP_ASSETS: AssetSymbol[] = ['EUR', 'USDC', 'BTC', 'ETH'];
const SCHEDULE_FREQS: ScheduleFrequency[] = ['weekly', 'biweekly', 'monthly'];
const MC_HORIZONS: MonteCarloHorizonDays[] = [30, 90, 365];
const MC_ITERATIONS: MonteCarloIterations[] = [250, 500, 1000];
const VAULT_DEBTOR_IBAN = 'NL44BUNQ2025001122';
const AUTO_SWEEP_COOLDOWN_MS = 30_000;
const AUTO_REBALANCE_INTERVAL_MS = 60_000;
const PAYOUT_CURRENCIES: FiatCurrency[] = ['EUR', 'USD', 'GBP'];

type LeftTab = 'vault' | 'signals' | 'swap' | 'sweeps' | 'dest';
type CompactTab = 'vault' | 'payout' | 'ledger';
type SweepsSubTab = 'sweeps' | 'payroll';
type SignalsSubTab = 'live' | 'montecarlo';

interface PendingAuth {
  code: string;
  hash: string;
  bic: string;
  bankName: string;
  remittanceRef: string;
  xml: string;
}

class NeuralPayScene extends xb.Script {
  private vault!: NeuralVault;
  private ribbonChart!: RibbonChart3D;
  private receiptCard!: ReceiptCard3D;
  private hemiLight!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;
  private pmremEnv?: THREE.WebGLRenderTarget;

  private state: PersistedState = loadState();
  private rates: FxRates = getFallbackRates();
  private signals: Record<Exclude<AssetSymbol, 'EUR'>, TradingSignal> =
    getFallbackSignals(this.rates, this.state.chartTimeframe);

  private activeRailId: RailId = 'sepa_instant';
  private activeFeeTierId: FeeTierId = 'instant';
  private activeNetworkId: CryptoNetworkId = 'base';
  private activeChartAsset: Exclude<AssetSymbol, 'EUR'> = 'BTC';
  private activeLedgerFilter: LedgerFilter = 'all';
  private activePayoutCurrency: FiatCurrency = 'EUR';
  private leftTab: LeftTab = 'vault';
  private compactTab: CompactTab = 'payout';
  private sweepsSubTab: SweepsSubTab = 'sweeps';

  // Batch CSV payout state
  private batchMode = false;
  private batchSummary: BatchParseSummary | null = null;
  private csvFileInput: HTMLInputElement | null = null;

  // Vault PIN lock & schedule draft state
  private pinLocked = Boolean(this.state.pinHash && this.state.pinSalt);
  private pinSetupOpen = false;
  private pinSetupValue = '';
  private pinUnlockValue = '';
  private addScheduleOpen = false;
  private scheduleDraftFreq: ScheduleFrequency = 'monthly';

  private amountEur = 1000;
  private destinationValue = 'DE89 3704 0044 0532 0130 00';
  private recipientValue = 'Elena Novak';
  private bicOverride = 'COBADEFFXXX';
  private remittanceValue = 'INV-2026-041';
  private detectedBankName = 'Commerzbank AG';
  private validation!: ValidationResult;

  // Swap & Rebalance state
  private swapFromAsset: AssetSymbol = 'USDC';
  private swapToAsset: AssetSymbol = 'ETH';
  private swapAmountEur = 1500;
  private activeRebalanceId = REBALANCE_PRESETS[0].id;

  // Sweep rule draft & inline editor state
  private sweepDraftAsset: Exclude<AssetSymbol, 'EUR'> = 'ETH';
  private editingSweepId: string | null = null;
  private editSweepThreshold = 12000;
  private editSweepPercent = 15;
  private editSweepTargetId = 'dest-de-sepa';
  private editSweepAuto = true;

  // 2-step Live IBAN authorization gate state
  private pendingAuth: PendingAuth | null = null;
  private authCodeInputValue = '';

  // Settlement animation state
  private settling = false;
  private settleElapsed = 0;
  private readonly settleDuration = 1.0;
  private pendingSettledAuth: PendingAuth | null = null;

  // Spatial card roots
  private leftCard!: xb.UICard;
  private centerCard!: xb.UICard;
  private rightCard!: xb.UICard;
  private chartHeaderCard!: xb.UICard;
  private compactNavCard!: xb.UICard;
  private receiptActionsCard!: xb.UICard;

  // Left card refs
  private leftModeBadge!: xb.UIText;
  private tabButtons: Record<LeftTab, xb.UIButton> = {} as Record<LeftTab, xb.UIButton>;
  private layoutToggleBtn!: xb.UIButton;
  private compactNavBtns: Record<CompactTab, xb.UIButton> = {} as Record<CompactTab, xb.UIButton>;
  private vaultPanel!: xb.UIPanel;
  private signalsPanel!: xb.UIPanel;
  private swapPanel!: xb.UIPanel;
  private sweepsPanel!: xb.UIPanel;
  private destPanel!: xb.UIPanel;
  private totalBalanceText!: xb.UIText;
  private assetBalanceTexts: Record<AssetSymbol, xb.UIText> = {} as Record<AssetSymbol, xb.UIText>;
  private dailyCapText!: xb.UIText;
  private dailyCapProgress!: xb.UIProgress;
  private dailyCapSlider!: xb.UISlider;
  private pinStatusText!: xb.UIText;
  private pinActionBtn!: xb.UIButton;
  private pinClearBtn!: xb.UIButton;
  private pinSetupPanel!: xb.UIPanel;
  private pinSetupInput!: xb.UITextInput;
  private langToggleBtn!: xb.UIButton;
  private treasuryUsdText!: xb.UIText;
  private treasuryGbpText!: xb.UIText;
  private treasuryFxText!: xb.UIText;
  private payoutCurrencyBtns: Record<FiatCurrency, xb.UIButton> =
    {} as Record<FiatCurrency, xb.UIButton>;

  // Monte Carlo simulation state
  private signalsSubTab: SignalsSubTab = 'live';
  private mcHorizonDays: MonteCarloHorizonDays = 90;
  private mcIterations: MonteCarloIterations = 500;
  private mcVolScale = 1.0;
  private mcShowBacktest = true;
  private mcResult: MonteCarloResult | null = null;

  // Signals & Monte Carlo tab refs
  private signalsSubTabBtns: Record<SignalsSubTab, xb.UIButton> =
    {} as Record<SignalsSubTab, xb.UIButton>;
  private liveSignalsSubPanel!: xb.UIPanel;
  private mcSubPanel!: xb.UIPanel;
  private mcHorizonBtns: Record<MonteCarloHorizonDays, xb.UIButton> =
    {} as Record<MonteCarloHorizonDays, xb.UIButton>;
  private mcIterBtns: Record<MonteCarloIterations, xb.UIButton> =
    {} as Record<MonteCarloIterations, xb.UIButton>;
  private mcVolLabel!: xb.UIText;
  private mcMedianText!: xb.UIText;
  private mcReturnText!: xb.UIText;
  private mcRangeText!: xb.UIText;
  private mcVarText!: xb.UIText;
  private mcProfitText!: xb.UIText;
  private mcProfitBar!: xb.UIProgress;
  private mcBacktestToggle!: xb.UIToggle;
  private mcBacktestText!: xb.UIText;
  private mcMetaText!: xb.UIText;
  private signalChipBtns: Record<Exclude<AssetSymbol, 'EUR'>, xb.UIButton> =
    {} as Record<Exclude<AssetSymbol, 'EUR'>, xb.UIButton>;
  private timeframeBtns: Record<ChartTimeframe, xb.UIButton> =
    {} as Record<ChartTimeframe, xb.UIButton>;
  private signalPriceText!: xb.UIText;
  private signalDeltaText!: xb.UIText;
  private signalRsiText!: xb.UIText;
  private signalTrendText!: xb.UIText;
  private signalRecText!: xb.UIText;
  private alertToggle!: xb.UIToggle;
  private alertValueText!: xb.UIText;
  private alertSlider!: xb.UISlider;
  private allocBars: Record<AssetSymbol, xb.UIProgress> = {} as Record<AssetSymbol, xb.UIProgress>;
  private allocLabels: Record<AssetSymbol, xb.UIText> = {} as Record<AssetSymbol, xb.UIText>;

  // Swap tab refs
  private swapFromDropdown!: xb.UIDropdown;
  private swapToDropdown!: xb.UIDropdown;
  private swapAmountText!: xb.UIText;
  private swapAmountSlider!: xb.UISlider;
  private swapQuoteText!: xb.UIText;
  private swapFeeText!: xb.UIText;
  private swapPctBtns: Array<{pct: number; btn: xb.UIButton}> = [];
  private rebalancePreviewText!: xb.UIText;
  private rebalancePresetBtns: Record<string, xb.UIButton> = {};

  // Sweeps & Payroll tab refs
  private sweepsSubTabBtns: Record<SweepsSubTab, xb.UIButton> = {} as Record<SweepsSubTab, xb.UIButton>;
  private autoSweepsSubPanel!: xb.UIPanel;
  private payrollSubPanel!: xb.UIPanel;
  private sweepsListPanel!: xb.UIPanel;
  private sweepEditorPanel!: xb.UIPanel;
  private sweepStatusText!: xb.UIText;
  private sweepAssetDropdown!: xb.UIDropdown;
  private sweepMasterToggle!: xb.UIToggle;
  private payrollListPanel!: xb.UIPanel;
  private payrollEditorPanel!: xb.UIPanel;
  private payrollStatusText!: xb.UIText;
  private taxReserveToggle!: xb.UIToggle;
  private taxReservePctLabel!: xb.UIText;
  private taxReserveText!: xb.UIText;
  private autoRebalanceToggle!: xb.UIToggle;
  private autoRebalancePresetBtn!: xb.UIButton;
  private autoRebalanceStatusText!: xb.UIText;

  // Dest tab refs
  private walletsListPanel!: xb.UIPanel;
  private walletStatusText!: xb.UIText;
  private connectWalletBtn!: xb.UIButton;
  private ibansListPanel!: xb.UIPanel;

  // Chart floating caption card refs
  private chartCaptionTitle!: xb.UIText;
  private chartCaptionMeta!: xb.UIText;
  private defaultChartCaptionMeta = 'Click ribbon to cycle  |  Hover for price tooltip';

  // Center card refs
  private centerModeBadge!: xb.UIText;
  private liveToggle!: xb.UIToggle;
  private batchToggleBtn!: xb.UIButton;
  private singlePayoutPanel!: xb.UIPanel;
  private batchPanel!: xb.UIPanel;
  private batchSummaryText!: xb.UIText;
  private batchPreviewPanel!: xb.UIPanel;
  private batchExecuteBtn!: xb.UIButton;
  private pinLockPanel!: xb.UIPanel;
  private pinUnlockInput!: xb.UITextInput;
  private pinUnlockErrorText!: xb.UIText;
  private railDropdown!: xb.UIDropdown;
  private feeTierDropdown!: xb.UIDropdown;
  private networkDropdown!: xb.UIDropdown;
  private destLabelText!: xb.UIText;
  private destInput!: xb.UITextInput;
  private destStatusText!: xb.UIText;
  private ibanDetailsPanel!: xb.UIPanel;
  private bankNameText!: xb.UIText;
  private bicInput!: xb.UITextInput;
  private remittanceInput!: xb.UITextInput;
  private recipientInput!: xb.UITextInput;
  private amountDisplayText!: xb.UIText;
  private amountSlider!: xb.UISlider;
  private quoteRateText!: xb.UIText;
  private quoteFeeText!: xb.UIText;
  private quoteEtaText!: xb.UIText;
  private quoteReceiveText!: xb.UIText;
  private quoteSavingsText!: xb.UIText;
  private authPanel!: xb.UIPanel;
  private authSummaryText!: xb.UIText;
  private authChallengeText!: xb.UIText;
  private authHashText!: xb.UIText;
  private authCodeInput!: xb.UITextInput;
  private settleProgress!: xb.UIProgress;
  private sendButton!: xb.UIButton;
  private actionStatusText!: xb.UIText;

  // Right card refs
  private fxSourceText!: xb.UIText;
  private fxBtcText!: xb.UIText;
  private fxEthText!: xb.UIText;
  private fxUsdcText!: xb.UIText;
  private ledgerCountText!: xb.UIText;
  private ledgerFilterDropdown!: xb.UIDropdown;
  private ledgerScroll!: xb.UIScrollView;
  private exportXmlBtn!: xb.UIButton;
  private exportCsvBtn!: xb.UIButton;
  private fxRefreshBtn?: xb.UIButton;

  private layoutBaseY = 1.5;
  private layoutBaseZ = -1.14;
  private timestampTimer = 0;
  private fxPollTimer = 0;
  private scheduleTimer = 0;
  private autoRebalanceTimer = 0;
  private statusBanner = 'Ready · ISO 13616 check active. Simulated local settlement.';
  private statusBannerColor = '';

  private get p(): ThemePalette {
    return getPalette(this.state.theme);
  }

  private get t(): UiStrings {
    return getStrings(this.state.locale);
  }

  init() {
    applyXbTheme(this.state.theme);
    this.layoutBaseY = xb.user.height - 0.1;
    this.layoutBaseZ = -1.18;
    this.statusBannerColor = this.p.textMuted;

    this.setupLightingAndEnvironment();
    this.setupVaultChartAndReceipt();
    this.setupSpatialCards();
    this.syncLightingForTheme();
    this.syncAllUi();

    void this.refreshLiveMarketData(false);
  }

  private setupLightingAndEnvironment() {
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.35);
    this.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff1d6, 2.2);
    this.keyLight.position.set(1.8, 2.9, 1.6);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.add(this.keyLight);

    const rim = new THREE.DirectionalLight(0x7dd3fc, 1.15);
    rim.position.set(-2.0, 1.6, -1.8);
    this.add(rim);

    const vaultGlow = new THREE.PointLight(0x38bdf8, 0.9, 1.8);
    vaultGlow.position.set(0, this.layoutBaseY - 0.25, this.layoutBaseZ + 0.28);
    this.add(vaultGlow);

    try {
      const renderer = xb.core.renderer;
      const scene = xb.core.scene;
      if (renderer instanceof THREE.WebGLRenderer && scene && !scene.environment) {
        const pmrem = new THREE.PMREMGenerator(renderer);
        this.pmremEnv = pmrem.fromScene(new RoomEnvironment(), 0.04);
        scene.environment = this.pmremEnv.texture;
        pmrem.dispose();
      }
    } catch {
      // Safe fallback when renderer is unavailable.
    }
  }

  private syncLightingForTheme() {
    const isLight = this.state.theme === 'champagne';
    this.hemiLight.color.setHex(isLight ? 0xfff8eb : 0xdbeafe);
    this.hemiLight.groundColor.setHex(isLight ? 0xb59c76 : 0x1e293b);
    this.hemiLight.intensity = isLight ? 1.85 : 1.35;
    this.keyLight.color.setHex(isLight ? 0xfff7e6 : 0xfff1d6);
    this.keyLight.intensity = isLight ? 2.4 : 2.2;
  }

  private setupVaultChartAndReceipt() {
    this.vault = new NeuralVault();
    this.vault.setTheme(this.state.theme);
    this.vault.group.position.set(0, this.layoutBaseY - 0.48, this.layoutBaseZ + 0.28);
    this.add(this.vault.group);

    this.ribbonChart = new RibbonChart3D();
    this.ribbonChart.setTheme(this.state.theme);
    this.ribbonChart.group.position.set(0, this.layoutBaseY + 0.56, this.layoutBaseZ - 0.02);
    this.ribbonChart.group.rotation.x = 0.14;
    this.add(this.ribbonChart.group);

    this.receiptCard = new ReceiptCard3D();
    this.receiptCard.setTheme(this.state.theme);
    this.receiptCard.group.position.set(0.32, this.layoutBaseY - 0.24, this.layoutBaseZ + 0.34);
    this.add(this.receiptCard.group);

    const rail = getRail(this.activeRailId);
    this.vault.setRailVisual(rail.beaconIndex, rail.accentColor, this.state.liveMode);
  }

  private setupSpatialCards() {
    this.chartHeaderCard = this.buildChartCaptionCard();
    this.compactNavCard = this.buildCompactNavCard();
    this.leftCard = this.buildLeftCard();
    this.centerCard = this.buildCenterCard();
    this.rightCard = this.buildRightCard();
    this.receiptActionsCard = this.buildReceiptActionsCard();
    this.receiptActionsCard.visible = Boolean(this.receiptCard.visibleRecord);
    this.positionCardsDefault();
    this.add(
      this.chartHeaderCard,
      this.compactNavCard,
      this.leftCard,
      this.centerCard,
      this.rightCard,
      this.receiptActionsCard,
    );
  }

  private rebuildSpatialCardsPreservingState() {
    this.swapPctBtns = [];
    const prevReceipt = this.receiptCard.visibleRecord;
    const oldCards = [
      this.chartHeaderCard,
      this.compactNavCard,
      this.leftCard,
      this.centerCard,
      this.rightCard,
      this.receiptActionsCard,
    ];
    oldCards.forEach((c) => {
      this.remove(c);
    });
    this.setupSpatialCards();
    if (prevReceipt) {
      this.receiptCard.showReceipt(prevReceipt, this.state.theme);
      this.receiptActionsCard.visible = true;
    }
    this.syncAllUi();
    if (this.pendingAuth && !this.pinLocked && !this.batchMode) {
      const rail = getRail(this.activeRailId);
      const quote = computeQuote(
        rail,
        this.amountEur,
        this.rates,
        this.activeFeeTierId,
        this.activeNetworkId,
      );
      this.authSummaryText.text = `Verify ${formatEur(quote.netEur)} → ${maskDestination(this.validation.normalized, 'iban')} (${this.pendingAuth.bic})`;
      this.authHashText.text = `Integrity SHA-256: ${this.pendingAuth.hash}`;
      this.authChallengeText.text = `Local 2FA Challenge Code: ${this.pendingAuth.code}`;
      this.authPanel.visible = true;
    }
  }

  private syncAllUi() {
    this.syncRailUI(false);
    this.setLeftTab(this.leftTab);
    this.setSweepsSubTab(this.sweepsSubTab);
    this.setSignalsSubTab(this.signalsSubTab, false);
    this.refreshValidation();
    this.refreshBalances();
    this.refreshSecurityUI();
    this.refreshTreasuryAndAutomationUI();
    this.refreshPayoutCurrencyUI();
    this.refreshQuote();
    this.refreshSwapUI();
    this.syncSignalsAndChart();
    this.syncCenterModeVisibility();
    this.rebuildSweepsList();
    this.rebuildPayrollList();
    this.rebuildBatchPreview();
    this.rebuildWalletsList();
    this.rebuildSavedIbans();
    this.rebuildLedger();
    this.applyLayoutMode();
    this.setActionStatus(this.statusBanner, this.statusBannerColor || this.p.textMuted);
  }

  private positionCardsDefault() {
    this.applyLayoutMode();
  }

  private applyLayoutMode() {
    const isCompact = this.state.layoutMode === 'compact';
    this.layoutToggleBtn.label = isCompact ? this.t.deckView : this.t.compact;
    this.compactNavCard.visible = isCompact;

    if (isCompact) {
      this.ribbonChart.setBaseScale(0.78);
      this.ribbonChart.group.position.set(0, this.layoutBaseY + 0.56, this.layoutBaseZ + 0.04);
      this.ribbonChart.group.rotation.set(0.12, 0, 0);

      this.chartHeaderCard.scale.setScalar(0.78);
      this.chartHeaderCard.position.set(0, this.layoutBaseY + 0.675, this.layoutBaseZ + 0.06);
      this.chartHeaderCard.rotation.set(0.12, 0, 0);

      this.compactNavCard.position.set(0, this.layoutBaseY + 0.43, this.layoutBaseZ + 0.08);
      this.compactNavCard.rotation.set(0.06, 0, 0);

      this.leftCard.visible = this.compactTab === 'vault';
      this.centerCard.visible = this.compactTab === 'payout';
      this.rightCard.visible = this.compactTab === 'ledger';

      this.leftCard.position.set(0, this.layoutBaseY + 0.04, this.layoutBaseZ + 0.06);
      this.leftCard.rotation.set(0, 0, 0);
      this.centerCard.position.set(0, this.layoutBaseY + 0.04, this.layoutBaseZ + 0.06);
      this.centerCard.rotation.set(0, 0, 0);
      this.rightCard.position.set(0, this.layoutBaseY + 0.04, this.layoutBaseZ + 0.06);
      this.rightCard.rotation.set(0, 0, 0);

      this.receiptCard.group.position.set(0.29, this.layoutBaseY - 0.14, this.layoutBaseZ + 0.36);
      this.receiptActionsCard.position.set(0.29, this.layoutBaseY - 0.36, this.layoutBaseZ + 0.38);
      this.receiptActionsCard.rotation.set(-0.08, -0.18, 0);

      const p = this.p;
      (['vault', 'payout', 'ledger'] as CompactTab[]).forEach((tab) => {
        const btn = this.compactNavBtns[tab];
        const active = tab === this.compactTab;
        btn.style.backgroundColor = active ? p.cyan : p.panelInset;
        btn.style.color = active ? p.inverseText : p.textSecondary;
      });
    } else {
      this.ribbonChart.setBaseScale(1);
      this.ribbonChart.group.position.set(0, this.layoutBaseY + 0.56, this.layoutBaseZ - 0.02);
      this.ribbonChart.group.rotation.set(0.14, 0, 0);

      this.chartHeaderCard.scale.setScalar(1);
      this.chartHeaderCard.position.set(0, this.layoutBaseY + 0.71, this.layoutBaseZ + 0.01);
      this.chartHeaderCard.rotation.set(0.14, 0, 0);

      this.leftCard.visible = true;
      this.centerCard.visible = true;
      this.rightCard.visible = true;

      this.leftCard.position.set(-0.61, this.layoutBaseY + 0.06, this.layoutBaseZ + 0.11);
      this.leftCard.rotation.set(0, 0.27, 0);

      this.centerCard.position.set(0, this.layoutBaseY + 0.12, this.layoutBaseZ);
      this.centerCard.rotation.set(0, 0, 0);

      this.rightCard.position.set(0.61, this.layoutBaseY + 0.06, this.layoutBaseZ + 0.11);
      this.rightCard.rotation.set(0, -0.27, 0);

      this.receiptCard.group.position.set(0.32, this.layoutBaseY - 0.22, this.layoutBaseZ + 0.36);
      this.receiptActionsCard.position.set(0.32, this.layoutBaseY - 0.44, this.layoutBaseZ + 0.38);
      this.receiptActionsCard.rotation.set(-0.08, -0.18, 0);
    }
  }

  private toggleLayoutMode() {
    this.state.layoutMode = this.state.layoutMode === 'deck' ? 'compact' : 'deck';
    if (this.state.layoutMode === 'compact') {
      this.compactTab = 'payout';
    }
    saveState(this.state);
    soundFx.playModeSwitch(this.state.layoutMode === 'compact');
    this.applyLayoutMode();
    this.setActionStatus(
      this.state.layoutMode === 'compact'
        ? 'Compact single-card mode active (optimized for narrow XR glasses).'
        : 'Full 3-card spatial deck restored.',
      this.p.cyan,
    );
  }

  private buildCompactNavCard(): xb.UICard {
    const p = this.p;
    const makeBtn = (label: string, tab: CompactTab) => {
      const btn = new xb.UIButton({
        label,
        style: {
          flexGrow: 1,
          fontSize: 11,
          fontWeight: 'bold',
          paddingTop: 5,
          paddingBottom: 5,
          borderRadius: 8,
          backgroundColor: p.panelInset,
          color: p.textSecondary,
        },
        onClick: () => {
          this.compactTab = tab;
          soundFx.playTick(680);
          this.applyLayoutMode();
        },
      });
      this.compactNavBtns[tab] = btn;
      return btn;
    };

    return new xb.UICard({
      size: {width: 0.52, height: 'auto'},
      style: {
        flexDirection: 'row',
        gap: 6,
        padding: 6,
        borderRadius: 14,
        backgroundColor: p.cardBg,
        borderWidth: 1,
        borderColor: p.cyan,
      },
      children: [
        makeBtn('Vault', 'vault'),
        makeBtn('Payout', 'payout'),
        makeBtn('Ledger', 'ledger'),
        new xb.UIButton({
          label: 'Deck View',
          icon: 'view_column',
          style: {
            fontSize: 10,
            fontWeight: 'bold',
            paddingLeft: 9,
            paddingRight: 9,
            paddingTop: 5,
            paddingBottom: 5,
            borderRadius: 8,
            backgroundColor: p.goldSoft,
            color: p.gold,
          },
          onClick: () => this.toggleLayoutMode(),
        }),
      ],
    });
  }

  private toggleTheme() {
    const nextTheme = this.state.theme === 'obsidian' ? 'champagne' : 'obsidian';
    this.state.theme = nextTheme;
    saveState(this.state);
    applyXbTheme(nextTheme);
    this.syncLightingForTheme();
    this.vault.setTheme(nextTheme);
    this.ribbonChart.setTheme(nextTheme);
    this.receiptCard.setTheme(nextTheme);
    this.statusBannerColor = this.p.gold;
    this.statusBanner = `Switched theme → ${this.p.label}.`;
    soundFx.playModeSwitch(nextTheme === 'champagne');
    this.rebuildSpatialCardsPreservingState();
  }

  private showFloatingReceipt(record: TransferRecord) {
    this.receiptCard.showReceipt(record, this.state.theme);
    this.receiptActionsCard.visible = true;
  }

  private buildReceiptActionsCard(): xb.UICard {
    const p = this.p;
    return new xb.UICard({
      size: {width: 0.29, height: 'auto'},
      style: {
        flexDirection: 'row',
        gap: 6,
        padding: 7,
        borderRadius: 12,
        backgroundColor: p.cardBg,
        borderWidth: 1,
        borderColor: p.gold,
      },
      children: [
        new xb.UIButton({
          label: 'Print / Save',
          icon: 'print',
          style: {
            flexGrow: 1,
            fontSize: 11,
            fontWeight: 'bold',
            paddingTop: 6,
            paddingBottom: 6,
            borderRadius: 8,
            backgroundColor: p.emerald,
            color: '#ffffff',
          },
          onClick: () => {
            const rec = this.receiptCard.visibleRecord;
            if (!rec) return;
            const html = buildPrintableReceiptHtml(rec, this.state.theme);
            downloadTextFile(
              `neuralpay-receipt-${rec.refCode}.html`,
              html,
              'text/html;charset=utf-8',
            );
            soundFx.playTick(780);
            this.setActionStatus(`Saved printable QR receipt (${rec.refCode}).`, this.p.emerald);
          },
        }),
        new xb.UIButton({
          label: 'Hide',
          style: {
            fontSize: 11,
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 6,
            paddingBottom: 6,
            borderRadius: 8,
            backgroundColor: p.panelBg,
            color: p.textSecondary,
          },
          onClick: () => {
            this.receiptCard.hide();
            this.receiptActionsCard.visible = false;
            soundFx.playTick(500);
          },
        }),
      ],
    });
  }

  private buildChartCaptionCard(): xb.UICard {
    const p = this.p;
    this.chartCaptionTitle = new xb.UIText({
      text: `BTC / EUR · ${this.state.chartTimeframe} RIBBON`,
      style: {fontSize: 13, fontWeight: 'bold', color: p.amber},
    });
    this.chartCaptionMeta = new xb.UIText({
      text: 'Click ribbon to switch asset  |  Bars: EUR · USDC · BTC · ETH',
      style: {fontSize: 11, color: p.textSecondary},
    });
    return new xb.UICard({
      size: {width: 0.8, height: 'auto'},
      style: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingLeft: 14,
        paddingRight: 14,
        paddingTop: 6,
        paddingBottom: 6,
        borderRadius: 99,
        backgroundColor: p.captionBg,
        borderWidth: 1,
        borderColor: p.panelBorder,
      },
      children: [this.chartCaptionTitle, this.chartCaptionMeta],
    });
  }

  private makeTabButton(label: string, tab: LeftTab): xb.UIButton {
    const p = this.p;
    const btn = new xb.UIButton({
      label,
      style: {
        flexGrow: 1,
        fontSize: 10,
        fontWeight: 'bold',
        paddingTop: 6,
        paddingBottom: 6,
        borderRadius: 8,
        backgroundColor: p.panelBg,
        color: p.textSecondary,
        borderWidth: 1,
        borderColor: p.panelBorder,
      },
      onClick: () => {
        soundFx.playTick(650);
        this.setLeftTab(tab);
      },
    });
    this.tabButtons[tab] = btn;
    return btn;
  }

  private setLeftTab(tab: LeftTab) {
    const p = this.p;
    this.leftTab = tab;
    this.vaultPanel.visible = tab === 'vault';
    this.signalsPanel.visible = tab === 'signals';
    this.swapPanel.visible = tab === 'swap';
    this.sweepsPanel.visible = tab === 'sweeps';
    this.destPanel.visible = tab === 'dest';

    const accents: Record<LeftTab, string> = {
      vault: p.gold,
      signals: p.amber,
      swap: p.indigo,
      sweeps: p.emerald,
      dest: p.cyan,
    };
    (['vault', 'signals', 'swap', 'sweeps', 'dest'] as LeftTab[]).forEach((t) => {
      const btn = this.tabButtons[t];
      const active = t === tab;
      btn.style.backgroundColor = active ? accents[t] : p.panelBg;
      btn.style.color = active ? p.inverseText : p.textSecondary;
    });
  }

  private buildLeftCard(): xb.UICard {
    const p = this.p;
    this.leftModeBadge = new xb.UIText({
      text: this.state.liveMode ? 'IBAN LIVE' : 'SANDBOX',
      style: {
        fontSize: 11,
        fontWeight: 'bold',
        color: this.state.liveMode ? p.emerald : p.amber,
      },
    });

    const badgeWrap = new xb.UIPanel({
      style: {
        paddingLeft: 9,
        paddingRight: 9,
        paddingTop: 3,
        paddingBottom: 3,
        borderRadius: 999,
        backgroundColor: p.panelInset,
        borderWidth: 1,
        borderColor: p.panelBorder,
      },
      children: [this.leftModeBadge],
    });

    // === Tab 1: Vault ===
    this.totalBalanceText = new xb.UIText({
      text: '€0.00',
      style: {fontSize: 27, fontWeight: 'bold', color: p.textPrimary},
    });

    const assetDefs: Array<{key: AssetSymbol; label: string; color: string}> = [
      {key: 'EUR', label: 'EUR · SEPA Vault', color: p.emerald},
      {key: 'USDC', label: 'USDC · L2 Liquid', color: p.cyan},
      {key: 'BTC', label: 'BTC · Cold Spot', color: p.amber},
      {key: 'ETH', label: 'ETH · Staked L2', color: p.indigo},
    ];

    const assetRows = assetDefs.map(({key, label, color}) => {
      const valueText = new xb.UIText({
        text: '0',
        style: {fontSize: 14, fontWeight: 'bold', color: p.textPrimary},
      });
      this.assetBalanceTexts[key] = valueText;

      return new xb.UIPanel({
        style: {
          width: '100%',
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingTop: 6,
          paddingBottom: 6,
          paddingLeft: 10,
          paddingRight: 10,
          borderRadius: 10,
          backgroundColor: p.panelInset,
          borderWidth: 1,
          borderColor: p.divider,
        },
        children: [
          new xb.UIPanel({
            style: {flexDirection: 'row', alignItems: 'center', gap: 8},
            children: [
              new xb.UIPanel({
                style: {width: 8, height: 8, borderRadius: 99, backgroundColor: color},
              }),
              new xb.UIText({text: label, style: {fontSize: 13, color: p.textSecondary}}),
            ],
          }),
          valueText,
        ],
      });
    });

    this.dailyCapText = new xb.UIText({
      text: 'Spent €0 / €15,000',
      style: {fontSize: 10, fontWeight: 'bold', color: p.gold},
    });
    this.dailyCapProgress = new xb.UIProgress({
      ariaLabel: 'Daily outgoing transfer cap usage',
      min: 0,
      max: 1,
      value: 0,
      style: {width: '100%', height: 5},
    });
    this.dailyCapSlider = new xb.UISlider({
      ariaLabel: 'Daily EUR transfer cap',
      min: 1000,
      max: 50000,
      step: 500,
      value: Math.min(50000, Math.max(1000, this.state.dailyCapEur)),
      style: {width: '100%', height: 22},
      onInput: (val) => {
        this.state.dailyCapEur = val;
        this.refreshSecurityUI();
      },
      onChange: (val) => {
        this.state.dailyCapEur = val;
        saveState(this.state);
        soundFx.playTick(620);
        this.refreshSecurityUI();
      },
    });

    this.pinStatusText = new xb.UIText({
      text: 'Vault PIN: OFF',
      style: {fontSize: 10, fontWeight: 'bold', color: p.textSecondary},
    });
    this.pinActionBtn = new xb.UIButton({
      label: 'Set PIN',
      style: {
        fontSize: 10,
        fontWeight: 'bold',
        paddingLeft: 8,
        paddingRight: 8,
        paddingTop: 4,
        paddingBottom: 4,
        borderRadius: 7,
        backgroundColor: p.goldSoft,
        color: p.gold,
      },
      onClick: () => {
        if (this.state.pinHash && this.state.pinSalt) {
          this.pinLocked = true;
          this.pinUnlockValue = '';
          this.pinUnlockInput.value = '';
          this.pinUnlockErrorText.text = 'Enter your 4-digit PIN to authorize payouts.';
          this.pinUnlockErrorText.style.color = this.p.textMuted;
          this.cancelPendingAuth();
          soundFx.playTick(480);
          this.syncCenterModeVisibility();
          this.refreshSecurityUI();
          this.setActionStatus('Vault locked. Enter PIN on payout card to unlock.', this.p.gold);
        } else {
          this.pinSetupOpen = !this.pinSetupOpen;
          this.pinSetupValue = '';
          this.pinSetupInput.value = '';
          this.refreshSecurityUI();
          soundFx.playTick(660);
        }
      },
    });
    this.pinClearBtn = new xb.UIButton({
      label: 'Clear',
      style: {
        fontSize: 10,
        paddingLeft: 7,
        paddingRight: 7,
        paddingTop: 4,
        paddingBottom: 4,
        borderRadius: 7,
        backgroundColor: p.panelBg,
        color: p.textMuted,
      },
      onClick: () => {
        if (this.pinLocked) {
          soundFx.playError();
          this.setActionStatus('Unlock the vault with your current PIN before clearing.', this.p.red);
          return;
        }
        this.state.pinHash = undefined;
        this.state.pinSalt = undefined;
        this.pinLocked = false;
        this.pinSetupOpen = false;
        saveState(this.state);
        soundFx.playTick(500);
        this.syncCenterModeVisibility();
        this.refreshSecurityUI();
        this.setActionStatus('Vault PIN lock removed.', this.p.amber);
      },
    });
    this.pinSetupInput = new xb.UITextInput({
      ariaLabel: 'New 4-digit vault PIN',
      placeholder: '4-digit PIN',
      value: this.pinSetupValue,
      maxLength: 4,
      style: {
        flexGrow: 1,
        height: 28,
        fontSize: 12,
        backgroundColor: p.panelInset,
        color: p.textPrimary,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: p.gold,
      },
      onInput: (val) => {
        this.pinSetupValue = val.replace(/\D/g, '').slice(0, 4);
      },
    });
    this.pinSetupPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 5, alignItems: 'center'},
      children: [
        this.pinSetupInput,
        new xb.UIButton({
          label: 'Save',
          style: {
            fontSize: 10,
            fontWeight: 'bold',
            paddingLeft: 9,
            paddingRight: 9,
            paddingTop: 5,
            paddingBottom: 5,
            borderRadius: 7,
            backgroundColor: p.emerald,
            color: '#ffffff',
          },
          onClick: () => {
            void this.saveNewVaultPin();
          },
        }),
        new xb.UIButton({
          label: '×',
          ariaLabel: 'Cancel PIN setup',
          style: {
            fontSize: 10,
            paddingLeft: 7,
            paddingRight: 7,
            paddingTop: 5,
            paddingBottom: 5,
            borderRadius: 7,
            backgroundColor: p.panelBg,
            color: p.textMuted,
          },
          onClick: () => {
            this.pinSetupOpen = false;
            this.refreshSecurityUI();
          },
        }),
      ],
    });
    this.pinSetupPanel.visible = this.pinSetupOpen;

    this.treasuryUsdText = new xb.UIText({
      text: formatFiat(this.state.treasuryBalances.USD, 'USD'),
      style: {fontSize: 12, fontWeight: 'bold', color: p.cyan},
    });
    this.treasuryGbpText = new xb.UIText({
      text: formatFiat(this.state.treasuryBalances.GBP, 'GBP'),
      style: {fontSize: 12, fontWeight: 'bold', color: p.indigo},
    });
    this.treasuryFxText = new xb.UIText({
      text: `1€ = $${this.rates.eurToUsd.toFixed(2)} · £${this.rates.eurToGbp.toFixed(2)}`,
      style: {fontSize: 9, color: p.textMuted},
    });

    const treasuryBox = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'column',
        gap: 4,
        padding: 8,
        borderRadius: 10,
        backgroundColor: p.panelBg,
        borderWidth: 1,
        borderColor: p.cyan,
      },
      children: [
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
          children: [
            new xb.UIText({
              text: this.t.multiCurrencyTreasury,
              style: {fontSize: 9, fontWeight: 'bold', color: p.cyan},
            }),
            this.treasuryFxText,
          ],
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6},
          children: [
            new xb.UIPanel({
              style: {flexGrow: 1, flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 7, paddingRight: 7, paddingTop: 4, paddingBottom: 4, borderRadius: 7, backgroundColor: p.panelInset},
              children: [
                new xb.UIText({text: 'USD', style: {fontSize: 10, color: p.textSecondary}}),
                this.treasuryUsdText,
              ],
            }),
            new xb.UIPanel({
              style: {flexGrow: 1, flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 7, paddingRight: 7, paddingTop: 4, paddingBottom: 4, borderRadius: 7, backgroundColor: p.panelInset},
              children: [
                new xb.UIText({text: 'GBP', style: {fontSize: 10, color: p.textSecondary}}),
                this.treasuryGbpText,
              ],
            }),
          ],
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 4},
          children: [
            new xb.UIButton({
              label: '+€500→USD',
              style: {flexGrow: 1, fontSize: 9, fontWeight: 'bold', paddingTop: 4, paddingBottom: 4, borderRadius: 7, backgroundColor: p.cyanSoft, color: p.cyan},
              onClick: () => this.convertTreasury('eur_to_usd'),
            }),
            new xb.UIButton({
              label: '+€500→GBP',
              style: {flexGrow: 1, fontSize: 9, fontWeight: 'bold', paddingTop: 4, paddingBottom: 4, borderRadius: 7, backgroundColor: p.indigoSoft, color: p.indigo},
              onClick: () => this.convertTreasury('eur_to_gbp'),
            }),
            new xb.UIButton({
              label: 'USD→€',
              style: {fontSize: 9, paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4, borderRadius: 7, backgroundColor: p.panelInset, color: p.textSecondary},
              onClick: () => this.convertTreasury('usd_to_eur'),
            }),
            new xb.UIButton({
              label: 'GBP→€',
              style: {fontSize: 9, paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4, borderRadius: 7, backgroundColor: p.panelInset, color: p.textSecondary},
              onClick: () => this.convertTreasury('gbp_to_eur'),
            }),
          ],
        }),
      ],
    });

    this.vaultPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 7},
      children: [
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 2,
            padding: 11,
            borderRadius: 14,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.gold,
          },
          children: [
            new xb.UIText({
              text: this.t.totalLiquidity,
              style: {fontSize: 10, color: p.gold, fontWeight: 'bold'},
            }),
            this.totalBalanceText,
          ],
        }),
        ...assetRows,
        treasuryBox,
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 4,
            padding: 8,
            borderRadius: 10,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          children: [
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
              children: [
                new xb.UIText({
                  text: this.t.dailyCap,
                  style: {fontSize: 9, fontWeight: 'bold', color: p.textMuted},
                }),
                this.dailyCapText,
              ],
            }),
            this.dailyCapProgress,
            this.dailyCapSlider,
            new xb.UIPanel({style: {width: '100%', height: 1, backgroundColor: p.divider}}),
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 4},
              children: [
                this.pinStatusText,
                new xb.UIPanel({
                  style: {flexDirection: 'row', gap: 4},
                  children: [this.pinActionBtn, this.pinClearBtn],
                }),
              ],
            }),
            this.pinSetupPanel,
          ],
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 6, marginTop: 1},
          children: [
            new xb.UIButton({
              label: this.t.tabSignals,
              icon: 'show_chart',
              style: {
                flexGrow: 1,
                fontSize: 11,
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 9,
                backgroundColor: p.amberSoft,
                color: p.amber,
              },
              onClick: () => {
                soundFx.playTick(680);
                this.setLeftTab('signals');
              },
            }),
            new xb.UIButton({
              label: this.t.tabSwap,
              icon: 'swap_horiz',
              style: {
                flexGrow: 1,
                fontSize: 11,
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 9,
                backgroundColor: p.indigoSoft,
                color: p.indigo,
              },
              onClick: () => {
                soundFx.playTick(680);
                this.setLeftTab('swap');
              },
            }),
            new xb.UIButton({
              label: this.t.tabSweeps,
              icon: 'autorenew',
              style: {
                flexGrow: 1,
                fontSize: 11,
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 9,
                backgroundColor: p.emeraldSoft,
                color: p.emerald,
              },
              onClick: () => {
                soundFx.playTick(680);
                this.setLeftTab('sweeps');
              },
            }),
          ],
        }),
      ],
    });

    // === Tab 2: Live Trading Signals, Timeframe Switcher & Price Alert Line ===
    const signalChipRow = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 5},
      children: CHART_ASSETS.map((asset) => {
        const btn = new xb.UIButton({
          label: asset,
          style: {
            flexGrow: 1,
            fontSize: 11,
            fontWeight: 'bold',
            paddingTop: 5,
            paddingBottom: 5,
            borderRadius: 8,
            backgroundColor: p.panelBg,
            color: p.textSecondary,
          },
          onClick: () => {
            this.activeChartAsset = asset;
            soundFx.playTick(700);
            this.syncSignalsAndChart();
          },
        });
        this.signalChipBtns[asset] = btn;
        return btn;
      }),
    });

    const timeframeRow = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 5},
      children: TIMEFRAMES.map((tf) => {
        const btn = new xb.UIButton({
          label: tf,
          style: {
            flexGrow: 1,
            fontSize: 10,
            fontWeight: 'bold',
            paddingTop: 4,
            paddingBottom: 4,
            borderRadius: 7,
            backgroundColor: p.panelInset,
            color: p.textMuted,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          onClick: () => {
            this.state.chartTimeframe = tf;
            saveState(this.state);
            soundFx.playTick(740);
            void this.refreshSignalsForTimeframe(tf);
          },
        });
        this.timeframeBtns[tf] = btn;
        return btn;
      }),
    });

    this.signalPriceText = new xb.UIText({
      text: '€--',
      style: {fontSize: 21, fontWeight: 'bold', color: p.textPrimary},
    });
    this.signalDeltaText = new xb.UIText({
      text: '+0.00%',
      style: {fontSize: 12, fontWeight: 'bold', color: p.emerald},
    });
    this.signalRsiText = new xb.UIText({
      text: 'RSI-14: --',
      style: {fontSize: 11, color: p.textSecondary},
    });
    this.signalTrendText = new xb.UIText({
      text: 'NEUTRAL',
      style: {fontSize: 11, fontWeight: 'bold', color: p.amber},
    });
    this.signalRecText = new xb.UIText({
      text: 'Loading signal…',
      style: {fontSize: 10, color: p.textMuted},
    });

    const alertCfg = this.state.priceAlerts[this.activeChartAsset];
    this.alertToggle = new xb.UIToggle({
      ariaLabel: 'Toggle 3D price alert line',
      checked: alertCfg.enabled,
      style: {':checked': {backgroundColor: p.gold, color: '#ffffff'}},
      onChange: (checked) => {
        this.state.priceAlerts[this.activeChartAsset].enabled = checked;
        saveState(this.state);
        soundFx.playTick(checked ? 720 : 480);
        this.syncSignalsAndChart();
      },
    });
    this.alertValueText = new xb.UIText({
      text: 'Alert €--',
      style: {fontSize: 11, fontWeight: 'bold', color: p.gold},
    });
    this.alertSlider = new xb.UISlider({
      ariaLabel: 'Price alert target',
      min: 0,
      max: 1,
      step: 0.01,
      value: 0.58,
      style: {width: '100%', height: 24},
      onInput: (norm) => {
        const spot = this.rates[this.activeChartAsset];
        const minP = spot * 0.88;
        const maxP = spot * 1.12;
        const raw = minP + norm * (maxP - minP);
        this.state.priceAlerts[this.activeChartAsset].targetEur =
          this.activeChartAsset === 'USDC' ? Number(raw.toFixed(4)) : Math.round(raw);
        this.syncSignalsAndChart(false);
      },
      onChange: () => {
        saveState(this.state);
        this.checkPriceAlerts(true);
      },
    });

    const allocRows = assetDefs.map(({key, color}) => {
      const label = new xb.UIText({
        text: `${key} 0%`,
        style: {fontSize: 10, color: p.textSecondary},
      });
      const bar = new xb.UIProgress({
        ariaLabel: `${key} allocation`,
        min: 0,
        max: 1,
        value: 0.25,
        style: {flexGrow: 1, height: 6},
      });
      this.allocLabels[key] = label;
      this.allocBars[key] = bar;
      return new xb.UIPanel({
        style: {width: '100%', flexDirection: 'row', alignItems: 'center', gap: 8},
        children: [
          new xb.UIPanel({
            style: {width: 8, height: 8, borderRadius: 99, backgroundColor: color},
          }),
          new xb.UIPanel({style: {width: 66}, children: [label]}),
          bar,
        ],
      });
    });

    const makeSignalsSubBtn = (label: string, tab: SignalsSubTab) => {
      const btn = new xb.UIButton({
        label,
        style: {
          flexGrow: 1,
          fontSize: 10,
          fontWeight: 'bold',
          paddingTop: 5,
          paddingBottom: 5,
          borderRadius: 8,
          backgroundColor: p.panelBg,
          color: p.textSecondary,
          borderWidth: 1,
          borderColor: p.panelBorder,
        },
        onClick: () => {
          soundFx.playTick(680);
          this.setSignalsSubTab(tab, true);
        },
      });
      this.signalsSubTabBtns[tab] = btn;
      return btn;
    };

    this.liveSignalsSubPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 7},
      children: [
        signalChipRow,
        timeframeRow,
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 3,
            padding: 9,
            borderRadius: 11,
            backgroundColor: p.panelInset,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          children: [
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
              children: [this.signalPriceText, this.signalTrendText],
            }),
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between'},
              children: [this.signalDeltaText, this.signalRsiText],
            }),
            this.signalRecText,
          ],
        }),
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 4,
            padding: 8,
            borderRadius: 10,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.gold,
          },
          children: [
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
              children: [this.alertValueText, this.alertToggle],
            }),
            this.alertSlider,
          ],
        }),
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 4,
            padding: 8,
            borderRadius: 10,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          children: [
            new xb.UIText({
              text: 'PORTFOLIO ALLOCATION',
              style: {fontSize: 9, color: p.textMuted, fontWeight: 'bold'},
            }),
            ...allocRows,
          ],
        }),
      ],
    });

    const mcHorizonRow = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 5},
      children: MC_HORIZONS.map((days) => {
        const label = days === 365 ? '1Y' : `${days}D`;
        const btn = new xb.UIButton({
          label,
          style: {
            flexGrow: 1,
            fontSize: 10,
            fontWeight: 'bold',
            paddingTop: 5,
            paddingBottom: 5,
            borderRadius: 7,
            backgroundColor: p.panelBg,
            color: p.textSecondary,
          },
          onClick: () => {
            this.mcHorizonDays = days;
            soundFx.playTick(700);
            this.runMonteCarlo(true);
          },
        });
        this.mcHorizonBtns[days] = btn;
        return btn;
      }),
    });

    const mcIterRow = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 5},
      children: MC_ITERATIONS.map((iters) => {
        const label = iters === 1000 ? '1K paths' : `${iters} paths`;
        const btn = new xb.UIButton({
          label,
          style: {
            flexGrow: 1,
            fontSize: 9,
            fontWeight: 'bold',
            paddingTop: 4,
            paddingBottom: 4,
            borderRadius: 7,
            backgroundColor: p.panelInset,
            color: p.textMuted,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          onClick: () => {
            this.mcIterations = iters;
            soundFx.playTick(660);
            this.runMonteCarlo(true);
          },
        });
        this.mcIterBtns[iters] = btn;
        return btn;
      }),
    });

    this.mcVolLabel = new xb.UIText({
      text: `Volatility Stress: ${this.mcVolScale.toFixed(1)}×`,
      style: {fontSize: 10, fontWeight: 'bold', color: p.gold},
    });
    const mcVolSlider = new xb.UISlider({
      ariaLabel: 'Monte Carlo volatility multiplier',
      min: 0.5,
      max: 2.0,
      step: 0.1,
      value: this.mcVolScale,
      style: {width: '100%', height: 22},
      onInput: (val) => {
        this.mcVolScale = Number(val.toFixed(1));
        this.mcVolLabel.text = `Volatility Stress: ${this.mcVolScale.toFixed(1)}×`;
      },
      onChange: (val) => {
        this.mcVolScale = Number(val.toFixed(1));
        soundFx.playTick(600);
        this.runMonteCarlo(false);
      },
    });

    this.mcMedianText = new xb.UIText({
      text: '€--',
      style: {fontSize: 20, fontWeight: 'bold', color: p.textPrimary},
    });
    this.mcReturnText = new xb.UIText({
      text: '+0.0%',
      style: {fontSize: 11, fontWeight: 'bold', color: p.emerald},
    });
    this.mcRangeText = new xb.UIText({
      text: 'P10 €--  ·  P90 €--',
      style: {fontSize: 10, color: p.textSecondary},
    });
    this.mcVarText = new xb.UIText({
      text: '95% VaR €--  ·  CVaR €--',
      style: {fontSize: 10, color: p.red},
    });
    this.mcProfitText = new xb.UIText({
      text: 'Prob. of Profit: --%',
      style: {fontSize: 10, fontWeight: 'bold', color: p.emerald},
    });
    this.mcProfitBar = new xb.UIProgress({
      ariaLabel: 'Probability of positive return',
      min: 0,
      max: 1,
      value: 0.5,
      style: {width: '100%', height: 6},
    });
    this.mcBacktestToggle = new xb.UIToggle({
      ariaLabel: 'Overlay historical backtest',
      checked: this.mcShowBacktest,
      style: {':checked': {backgroundColor: p.cyan, color: '#ffffff'}},
      onChange: (checked) => {
        this.mcShowBacktest = checked;
        soundFx.playTick(checked ? 720 : 540);
        this.applyMonteCarloToChart();
      },
    });
    this.mcBacktestText = new xb.UIText({
      text: 'Backtest: --% · Max DD --%',
      style: {fontSize: 9, fontWeight: 'bold', color: p.cyan},
    });
    this.mcMetaText = new xb.UIText({
      text: 'Correlated GBM model (EUR · USDC · BTC · ETH)',
      style: {fontSize: 9, color: p.textMuted},
    });

    this.mcSubPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 6},
      children: [
        mcHorizonRow,
        mcIterRow,
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 3,
            padding: 8,
            borderRadius: 10,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          children: [
            this.mcVolLabel,
            mcVolSlider,
            new xb.UIPanel({style: {width: '100%', height: 1, backgroundColor: p.divider}}),
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
              children: [
                new xb.UIText({
                  text: this.t.backtestOverlay,
                  style: {fontSize: 10, fontWeight: 'bold', color: p.cyan},
                }),
                this.mcBacktestToggle,
              ],
            }),
          ],
        }),
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 4,
            padding: 9,
            borderRadius: 11,
            backgroundColor: p.panelInset,
            borderWidth: 1,
            borderColor: p.gold,
          },
          children: [
            new xb.UIText({
              text: 'MEDIAN PROJECTED VALUE (P50)',
              style: {fontSize: 9, fontWeight: 'bold', color: p.gold},
            }),
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
              children: [this.mcMedianText, this.mcReturnText],
            }),
            this.mcRangeText,
            this.mcVarText,
            new xb.UIPanel({style: {width: '100%', height: 1, backgroundColor: p.divider}}),
            this.mcProfitText,
            this.mcProfitBar,
            this.mcBacktestText,
            this.mcMetaText,
          ],
        }),
        new xb.UIButton({
          label: this.t.runMonteCarlo,
          icon: 'casino',
          style: {
            width: '100%',
            fontSize: 12,
            fontWeight: 'bold',
            paddingTop: 7,
            paddingBottom: 7,
            borderRadius: 9,
            backgroundColor: p.gold,
            color: p.inverseText,
          },
          onClick: () => {
            this.runMonteCarlo(true);
            this.vault.triggerSettlementBurst(this.p.gold);
          },
        }),
      ],
    });

    this.signalsPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 7},
      children: [
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 5},
          children: [
            makeSignalsSubBtn(this.t.liveSignals, 'live'),
            makeSignalsSubBtn(this.t.monteCarlo, 'montecarlo'),
          ],
        }),
        this.liveSignalsSubPanel,
        this.mcSubPanel,
      ],
    });

    // === Tab 3: In-App Crypto Swap & Rebalance Orders ===
    const assetOptions = SWAP_ASSETS.map((a) => ({value: a, label: a}));
    this.swapFromDropdown = new xb.UIDropdown({
      ariaLabel: 'Swap source asset',
      options: assetOptions,
      value: this.swapFromAsset,
      style: {flexGrow: 1, fontSize: 12},
      onChange: (val) => {
        this.swapFromAsset = val as AssetSymbol;
        if (this.swapToAsset === this.swapFromAsset) {
          this.swapToAsset = this.swapFromAsset === 'USDC' ? 'EUR' : 'USDC';
          this.swapToDropdown.value = this.swapToAsset;
        }
        soundFx.playTick(640);
        this.refreshSwapUI();
      },
    });
    this.swapToDropdown = new xb.UIDropdown({
      ariaLabel: 'Swap target asset',
      options: assetOptions,
      value: this.swapToAsset,
      style: {flexGrow: 1, fontSize: 12},
      onChange: (val) => {
        this.swapToAsset = val as AssetSymbol;
        if (this.swapToAsset === this.swapFromAsset) {
          this.swapFromAsset = this.swapToAsset === 'USDC' ? 'EUR' : 'USDC';
          this.swapFromDropdown.value = this.swapFromAsset;
        }
        soundFx.playTick(680);
        this.refreshSwapUI();
      },
    });

    this.swapAmountText = new xb.UIText({
      text: formatEur(this.swapAmountEur),
      style: {fontSize: 15, fontWeight: 'bold', color: p.textPrimary},
    });
    this.swapAmountSlider = new xb.UISlider({
      ariaLabel: 'Swap amount in EUR',
      min: 100,
      max: 15000,
      step: 100,
      value: this.swapAmountEur,
      style: {width: '100%', height: 26},
      onInput: (v) => {
        this.swapAmountEur = v;
        this.refreshSwapUI();
      },
      onChange: (v) => {
        this.swapAmountEur = v;
        soundFx.playTick(580);
        this.refreshSwapUI();
      },
    });

    this.swapQuoteText = new xb.UIText({
      text: 'Quote…',
      style: {fontSize: 12, fontWeight: 'bold', color: p.emerald},
    });
    this.swapFeeText = new xb.UIText({
      text: '0.08% instant swap fee',
      style: {fontSize: 10, color: p.textMuted},
    });

    this.rebalancePreviewText = new xb.UIText({
      text: 'Select a target allocation preset below.',
      style: {fontSize: 10, color: p.textSecondary},
    });

    const presetRow = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 5},
      children: REBALANCE_PRESETS.map((preset) => {
        const shortName = preset.label.split(' ')[0];
        const btn = new xb.UIButton({
          label: shortName,
          style: {
            flexGrow: 1,
            fontSize: 10,
            fontWeight: 'bold',
            paddingTop: 5,
            paddingBottom: 5,
            borderRadius: 7,
            backgroundColor: p.panelBg,
            color: p.textSecondary,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          onClick: () => {
            this.activeRebalanceId = preset.id;
            soundFx.playTick(680);
            this.refreshSwapUI();
          },
        });
        this.rebalancePresetBtns[preset.id] = btn;
        return btn;
      }),
    });

    this.swapPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 7},
      children: [
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 6, alignItems: 'center'},
          children: [
            this.swapFromDropdown,
            new xb.UIButton({
              label: '⇄',
              ariaLabel: 'Flip swap direction',
              style: {
                fontSize: 13,
                fontWeight: 'bold',
                paddingLeft: 9,
                paddingRight: 9,
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 8,
                backgroundColor: p.indigoSoft,
                color: p.indigo,
              },
              onClick: () => {
                const tmp = this.swapFromAsset;
                this.swapFromAsset = this.swapToAsset;
                this.swapToAsset = tmp;
                this.swapFromDropdown.value = this.swapFromAsset;
                this.swapToDropdown.value = this.swapToAsset;
                soundFx.playTick(720);
                this.refreshSwapUI();
              },
            }),
            this.swapToDropdown,
          ],
        }),
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 4,
            padding: 9,
            borderRadius: 10,
            backgroundColor: p.panelInset,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          children: [
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
              children: [
                new xb.UIText({text: 'SWAP SIZE (EUR)', style: {fontSize: 10, color: p.textMuted, fontWeight: 'bold'}}),
                this.swapAmountText,
              ],
            }),
            this.swapAmountSlider,
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', gap: 6},
              children: [0.25, 0.5].map((pct) => {
                const btn = new xb.UIButton({
                  label: `${Math.round(pct * 100)}% of ${this.swapFromAsset}`,
                  style: {
                    flexGrow: 1,
                    fontSize: 10,
                    paddingTop: 4,
                    paddingBottom: 4,
                    borderRadius: 7,
                    backgroundColor: p.panelBg,
                    color: p.textSecondary,
                  },
                  onClick: () => {
                    const availEur =
                      this.state.balances[this.swapFromAsset] * this.rates[this.swapFromAsset];
                    const next = Math.max(100, Math.min(15000, Math.round((availEur * pct) / 100) * 100));
                    this.swapAmountEur = next;
                    this.swapAmountSlider.value = next;
                    soundFx.playTick(620);
                    this.refreshSwapUI();
                  },
                });
                this.swapPctBtns.push({pct, btn});
                return btn;
              }),
            }),
            this.swapQuoteText,
            this.swapFeeText,
          ],
        }),
        new xb.UIButton({
          label: 'Execute Instant Swap',
          icon: 'swap_horiz',
          style: {
            width: '100%',
            fontSize: 12,
            fontWeight: 'bold',
            paddingTop: 7,
            paddingBottom: 7,
            borderRadius: 9,
            backgroundColor: p.indigo,
            color: '#ffffff',
          },
          onClick: () => this.executeSwap(),
        }),
        new xb.UIPanel({
          style: {width: '100%', height: 1, backgroundColor: p.divider},
        }),
        new xb.UIText({
          text: 'PORTFOLIO REBALANCE ORDER',
          style: {fontSize: 10, color: p.gold, fontWeight: 'bold'},
        }),
        presetRow,
        this.rebalancePreviewText,
        new xb.UIButton({
          label: 'Rebalance Now',
          icon: 'balance',
          style: {
            width: '100%',
            fontSize: 12,
            fontWeight: 'bold',
            paddingTop: 7,
            paddingBottom: 7,
            borderRadius: 9,
            backgroundColor: p.gold,
            color: p.inverseText,
          },
          onClick: () => this.executeRebalance(),
        }),
      ],
    });

    // === Tab 4: Editable Auto-Sweep Rules (auto-trigger on FX ticks) ===
    this.sweepMasterToggle = new xb.UIToggle({
      ariaLabel: 'Auto-trigger sweep rules on FX ticks',
      checked: this.state.autoSweepMasterEnabled,
      style: {':checked': {backgroundColor: p.emerald, color: '#ffffff'}},
      onChange: (checked) => {
        this.state.autoSweepMasterEnabled = checked;
        saveState(this.state);
        soundFx.playTick(checked ? 760 : 480);
        this.sweepStatusText.text = checked
          ? 'Auto-trigger ARMED: sweeps execute automatically on FX ticks.'
          : 'Auto-trigger PAUSED: manual sweep runs only.';
        this.sweepStatusText.style.color = checked ? p.emerald : p.amber;
      },
    });

    this.sweepAssetDropdown = new xb.UIDropdown({
      ariaLabel: 'Auto-sweep source crypto asset',
      options: [
        {value: 'USDC', label: 'USDC (> €12,000 → 15%)'},
        {value: 'ETH', label: 'ETH (> €10,000 → 15%)'},
        {value: 'BTC', label: 'BTC (> €25,000 → 10%)'},
      ],
      value: this.sweepDraftAsset,
      style: {width: '100%', fontSize: 12},
      onChange: (val) => {
        this.sweepDraftAsset = val as Exclude<AssetSymbol, 'EUR'>;
        soundFx.playTick(620);
      },
    });
    this.sweepsListPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 5},
    });
    this.sweepEditorPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 5},
    });
    this.sweepStatusText = new xb.UIText({
      text: 'Rules auto-trigger on FX ticks when balance exceeds threshold.',
      style: {fontSize: 10, color: p.textMuted},
    });

    const makeSubTabBtn = (label: string, tab: SweepsSubTab) => {
      const btn = new xb.UIButton({
        label,
        style: {
          flexGrow: 1,
          fontSize: 10,
          fontWeight: 'bold',
          paddingTop: 5,
          paddingBottom: 5,
          borderRadius: 8,
          backgroundColor: p.panelBg,
          color: p.textSecondary,
          borderWidth: 1,
          borderColor: p.panelBorder,
        },
        onClick: () => {
          soundFx.playTick(660);
          this.setSweepsSubTab(tab);
        },
      });
      this.sweepsSubTabBtns[tab] = btn;
      return btn;
    };

    this.autoSweepsSubPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 6},
      children: [
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingLeft: 8,
            paddingRight: 8,
            paddingTop: 5,
            paddingBottom: 5,
            borderRadius: 9,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          children: [
            new xb.UIText({
              text: 'AUTO-TRIGGER ON FX TICK',
              style: {fontSize: 10, fontWeight: 'bold', color: p.emerald},
            }),
            this.sweepMasterToggle,
          ],
        }),
        this.sweepAssetDropdown,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 5},
          children: [
            new xb.UIButton({
              label: '+ Add',
              style: {
                flexGrow: 1,
                fontSize: 10,
                fontWeight: 'bold',
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 8,
                backgroundColor: p.panelBg,
                color: p.cyan,
                borderWidth: 1,
                borderColor: p.panelBorder,
              },
              onClick: () => this.addSweepRule(),
            }),
            new xb.UIButton({
              label: 'FX Tick',
              icon: 'trending_up',
              style: {
                flexGrow: 1,
                fontSize: 10,
                fontWeight: 'bold',
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 8,
                backgroundColor: p.goldSoft,
                color: p.gold,
              },
              onClick: () => this.triggerSimulatedFxTick(),
            }),
            new xb.UIButton({
              label: 'Run Now',
              icon: 'bolt',
              style: {
                flexGrow: 1,
                fontSize: 10,
                fontWeight: 'bold',
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 8,
                backgroundColor: p.emerald,
                color: '#ffffff',
              },
              onClick: () => this.runAutoSweeps(true, false),
            }),
          ],
        }),
        this.sweepEditorPanel,
        this.sweepsListPanel,
        this.sweepStatusText,
      ],
    });

    this.payrollEditorPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 5},
    });
    this.payrollListPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 5},
    });
    this.payrollStatusText = new xb.UIText({
      text: 'Recurring SEPA payroll & invoice payouts auto-checked every 30s.',
      style: {fontSize: 10, color: p.textMuted},
    });

    this.autoRebalanceToggle = new xb.UIToggle({
      ariaLabel: 'Enable scheduled auto-rebalance',
      checked: this.state.autoRebalanceEnabled,
      style: {':checked': {backgroundColor: p.gold, color: p.inverseText}},
      onChange: (checked) => {
        this.state.autoRebalanceEnabled = checked;
        saveState(this.state);
        soundFx.playTick(checked ? 720 : 500);
        this.refreshTreasuryAndAutomationUI();
      },
    });
    this.autoRebalancePresetBtn = new xb.UIButton({
      label:
        (REBALANCE_PRESETS.find((r) => r.id === this.state.autoRebalancePresetId) ??
          REBALANCE_PRESETS[0]
        ).label,
      style: {
        flexGrow: 1,
        fontSize: 9,
        fontWeight: 'bold',
        paddingTop: 4,
        paddingBottom: 4,
        borderRadius: 7,
        backgroundColor: p.panelInset,
        color: p.gold,
        borderWidth: 1,
        borderColor: p.gold,
      },
      onClick: () => {
        const idx = REBALANCE_PRESETS.findIndex((r) => r.id === this.state.autoRebalancePresetId);
        const next = REBALANCE_PRESETS[(idx + 1) % REBALANCE_PRESETS.length];
        this.state.autoRebalancePresetId = next.id;
        saveState(this.state);
        soundFx.playTick(660);
        this.refreshTreasuryAndAutomationUI();
      },
    });
    this.autoRebalanceStatusText = new xb.UIText({
      text: 'Auto-rebalance off',
      style: {fontSize: 9, color: p.textMuted},
    });

    this.taxReserveToggle = new xb.UIToggle({
      ariaLabel: 'Auto-split tax reserve',
      checked: this.state.taxReserveEnabled,
      style: {':checked': {backgroundColor: p.emerald, color: '#ffffff'}},
      onChange: (checked) => {
        this.state.taxReserveEnabled = checked;
        saveState(this.state);
        soundFx.playTick(checked ? 700 : 520);
        this.refreshTreasuryAndAutomationUI();
      },
    });
    this.taxReservePctLabel = new xb.UIText({
      text: `Tax Split: ${this.state.taxReservePct}%`,
      style: {fontSize: 9, fontWeight: 'bold', color: p.gold},
    });
    this.taxReserveText = new xb.UIText({
      text: `Reserved: ${formatEur(this.state.taxReserveEur)}`,
      style: {fontSize: 11, fontWeight: 'bold', color: p.emerald},
    });

    const taxPctSlider = new xb.UISlider({
      ariaLabel: 'Tax reserve percentage',
      min: 5,
      max: 40,
      step: 1,
      value: this.state.taxReservePct,
      style: {width: '100%', height: 20},
      onInput: (v) => {
        this.state.taxReservePct = Math.round(v);
        this.taxReservePctLabel.text = `Tax Split: ${this.state.taxReservePct}%`;
      },
      onChange: (v) => {
        this.state.taxReservePct = Math.round(v);
        saveState(this.state);
        soundFx.playTick(600);
        this.refreshTreasuryAndAutomationUI();
      },
    });

    const automationBox = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'column',
        gap: 5,
        padding: 8,
        borderRadius: 10,
        backgroundColor: p.panelBg,
        borderWidth: 1,
        borderColor: p.gold,
      },
      children: [
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
          children: [
            new xb.UIText({text: this.t.autoRebalance, style: {fontSize: 9, fontWeight: 'bold', color: p.gold}}),
            this.autoRebalanceToggle,
          ],
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 4},
          children: [
            this.autoRebalancePresetBtn,
            new xb.UIButton({
              label: this.t.runRebalanceNow,
              style: {fontSize: 9, fontWeight: 'bold', paddingLeft: 7, paddingRight: 7, paddingTop: 4, paddingBottom: 4, borderRadius: 7, backgroundColor: p.goldSoft, color: p.gold},
              onClick: () => this.runScheduledAutoRebalance(true),
            }),
          ],
        }),
        this.autoRebalanceStatusText,
        new xb.UIPanel({style: {width: '100%', height: 1, backgroundColor: p.divider}}),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
          children: [
            new xb.UIText({text: this.t.taxReserve, style: {fontSize: 9, fontWeight: 'bold', color: p.emerald}}),
            this.taxReserveToggle,
          ],
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
          children: [this.taxReserveText, this.taxReservePctLabel],
        }),
        taxPctSlider,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 4},
          children: [
            new xb.UIButton({
              label: this.t.splitFromEur,
              style: {flexGrow: 1, fontSize: 9, fontWeight: 'bold', paddingTop: 4, paddingBottom: 4, borderRadius: 7, backgroundColor: p.emeraldSoft, color: p.emerald},
              onClick: () => this.splitTaxReserve(1000),
            }),
            new xb.UIButton({
              label: this.t.release,
              style: {fontSize: 9, paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4, borderRadius: 7, backgroundColor: p.panelInset, color: p.textSecondary},
              onClick: () => this.releaseTaxReserve(),
            }),
          ],
        }),
      ],
    });

    this.payrollSubPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 6},
      children: [
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 5},
          children: [
            new xb.UIButton({
              label: this.t.addSchedule,
              icon: 'add',
              style: {
                flexGrow: 1,
                fontSize: 10,
                fontWeight: 'bold',
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 8,
                backgroundColor: p.goldSoft,
                color: p.gold,
              },
              onClick: () => {
                this.addScheduleOpen = !this.addScheduleOpen;
                this.rebuildPayrollList();
                soundFx.playTick(680);
              },
            }),
            new xb.UIButton({
              label: this.t.runDueNow,
              icon: 'schedule_send',
              style: {
                flexGrow: 1,
                fontSize: 10,
                fontWeight: 'bold',
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 8,
                backgroundColor: p.emerald,
                color: '#ffffff',
              },
              onClick: () => this.runDueSchedules(true),
            }),
          ],
        }),
        this.payrollEditorPanel,
        this.payrollListPanel,
        this.payrollStatusText,
        automationBox,
      ],
    });

    this.sweepsPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 6},
      children: [
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 5},
          children: [
            makeSubTabBtn(this.t.autoSweeps, 'sweeps'),
            makeSubTabBtn(this.t.payroll, 'payroll'),
          ],
        }),
        this.autoSweepsSubPanel,
        this.payrollSubPanel,
      ],
    });

    // === Tab 5: Unified Destinations (Wallets + IBANs) ===
    this.walletsListPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 5},
    });
    this.walletStatusText = new xb.UIText({
      text: 'Read-only linking · private keys never requested.',
      style: {fontSize: 10, color: p.textMuted},
    });
    this.connectWalletBtn = new xb.UIButton({
      label: 'Connect Browser Wallet',
      icon: 'link',
      style: {
        width: '100%',
        fontSize: 12,
        fontWeight: 'bold',
        paddingTop: 7,
        paddingBottom: 7,
        borderRadius: 9,
        backgroundColor: p.cyan,
        color: '#ffffff',
      },
      onClick: () => {
        void this.handleConnectWallet();
      },
    });
    this.ibansListPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 5},
    });

    this.destPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 6},
      children: [
        this.connectWalletBtn,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 6},
          children: [
            new xb.UIButton({
              label: '+ Demo L2',
              style: {
                flexGrow: 1,
                fontSize: 11,
                paddingTop: 5,
                paddingBottom: 5,
                borderRadius: 8,
                backgroundColor: p.panelBg,
                color: p.cyan,
              },
              onClick: () => this.handleAddDemoWallet(),
            }),
            new xb.UIButton({
              label: '+ Save Input',
              style: {
                flexGrow: 1,
                fontSize: 11,
                paddingTop: 5,
                paddingBottom: 5,
                borderRadius: 8,
                backgroundColor: p.emeraldSoft,
                color: p.emerald,
              },
              onClick: () => this.saveCurrentDestination(),
            }),
          ],
        }),
        this.walletsListPanel,
        this.walletStatusText,
        new xb.UIPanel({style: {width: '100%', height: 1, backgroundColor: p.divider}}),
        new xb.UIText({
          text: 'SAVED IBANS',
          style: {fontSize: 10, color: p.emerald, fontWeight: 'bold'},
        }),
        this.ibansListPanel,
      ],
    });

    const soundToggle = new xb.UIToggle({
      ariaLabel: 'Sound effects',
      checked: soundFx.enabled,
      style: {':checked': {backgroundColor: p.cyan, color: '#ffffff'}},
      onChange: (checked) => {
        soundFx.enabled = checked;
        if (checked) soundFx.playTick(700);
      },
    });

    this.layoutToggleBtn = new xb.UIButton({
      label: this.state.layoutMode === 'compact' ? this.t.deckView : this.t.compact,
      icon: 'fit_screen',
      style: {
        fontSize: 10,
        fontWeight: 'bold',
        paddingLeft: 7,
        paddingRight: 7,
        paddingTop: 5,
        paddingBottom: 5,
        borderRadius: 9,
        backgroundColor: p.cyanSoft,
        color: p.cyan,
      },
      onClick: () => this.toggleLayoutMode(),
    });

    this.langToggleBtn = new xb.UIButton({
      label: this.t.langToggleLabel,
      style: {
        fontSize: 10,
        fontWeight: 'bold',
        paddingLeft: 7,
        paddingRight: 7,
        paddingTop: 5,
        paddingBottom: 5,
        borderRadius: 9,
        backgroundColor: p.indigoSoft,
        color: p.indigo,
        borderWidth: 1,
        borderColor: p.indigo,
      },
      onClick: () => this.toggleLocale(),
    });

    return new xb.UICard({
      size: {width: 0.49, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 9,
        padding: 15,
        backgroundColor: p.cardBg,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: p.panelBorder,
      },
      children: [
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          },
          children: [
            new xb.UIText({
              text: this.t.vaultTitle,
              style: {fontSize: 18, fontWeight: 'bold', color: p.textPrimary},
            }),
            badgeWrap,
          ],
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 4},
          children: [
            this.makeTabButton(this.t.tabVault, 'vault'),
            this.makeTabButton(this.t.tabSignals, 'signals'),
            this.makeTabButton(this.t.tabSwap, 'swap'),
            this.makeTabButton(this.t.tabSweeps, 'sweeps'),
            this.makeTabButton(this.t.tabDest, 'dest'),
          ],
        }),
        this.vaultPanel,
        this.signalsPanel,
        this.swapPanel,
        this.sweepsPanel,
        this.destPanel,
        new xb.UIPanel({style: {width: '100%', height: 1, backgroundColor: p.divider}}),
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 4,
          },
          children: [
            new xb.UIPanel({
              style: {flexDirection: 'row', alignItems: 'center', gap: 4},
              children: [
                new xb.UIText({text: this.t.audio, style: {fontSize: 10, color: p.textMuted}}),
                soundToggle,
              ],
            }),
            this.layoutToggleBtn,
            this.langToggleBtn,
            new xb.UIButton({
              label: this.state.theme === 'obsidian' ? 'Champagne' : 'Obsidian',
              icon: this.state.theme === 'obsidian' ? 'light_mode' : 'dark_mode',
              style: {
                fontSize: 10,
                fontWeight: 'bold',
                paddingLeft: 7,
                paddingRight: 7,
                paddingTop: 5,
                paddingBottom: 5,
                borderRadius: 9,
                backgroundColor: p.goldSoft,
                color: p.gold,
              },
              onClick: () => this.toggleTheme(),
            }),
            new xb.UIButton({
              label: this.t.reset,
              icon: 'restart_alt',
              style: {
                fontSize: 10,
                paddingLeft: 6,
                paddingRight: 6,
                paddingTop: 5,
                paddingBottom: 5,
                borderRadius: 9,
                backgroundColor: p.panelBg,
                color: p.textSecondary,
              },
              onClick: () => {
                soundFx.playTick(560);
                this.positionCardsDefault();
                this.setActionStatus('Spatial workspace layout reset.', this.p.cyan);
              },
            }),
          ],
        }),
      ],
    });
  }

  private buildCenterCard(): xb.UICard {
    const p = this.p;
    this.centerModeBadge = new xb.UIText({
      text: this.state.liveMode ? 'LIVE IBAN · ISO 20022 READY' : 'SANDBOX MODE',
      style: {
        fontSize: 11,
        fontWeight: 'bold',
        color: this.state.liveMode ? p.emerald : p.amber,
      },
    });

    this.liveToggle = new xb.UIToggle({
      ariaLabel: 'IBAN Live Mode',
      checked: this.state.liveMode,
      style: {':checked': {backgroundColor: p.emerald, color: '#ffffff'}},
      onChange: (checked) => this.handleLiveModeToggle(checked),
    });

    const payoutRails = RAILS.filter((r) => r.id !== 'crypto_swap' && r.id !== 'rebalance');
    this.railDropdown = new xb.UIDropdown({
      ariaLabel: 'Transfer rail',
      options: payoutRails.map((r) => ({value: r.id, label: r.label})),
      value: this.activeRailId,
      style: {width: '100%', fontSize: 14},
      onChange: (value) => {
        this.activeRailId = value as RailId;
        this.cancelPendingAuth();
        soundFx.playTick(680);
        this.syncRailUI(true);
        this.refreshValidation();
        this.refreshQuote();
      },
    });

    this.feeTierDropdown = new xb.UIDropdown({
      ariaLabel: 'IBAN fee tier',
      options: FEE_TIERS.map((t) => ({value: t.id, label: t.label})),
      value: this.activeFeeTierId,
      style: {width: '100%', fontSize: 13},
      onChange: (value) => {
        this.activeFeeTierId = value as FeeTierId;
        this.cancelPendingAuth();
        soundFx.playTick(620);
        this.refreshQuote();
      },
    });

    this.networkDropdown = new xb.UIDropdown({
      ariaLabel: 'Crypto payout network',
      options: CRYPTO_NETWORKS.map((n) => ({value: n.id, label: n.name})),
      value: this.activeNetworkId,
      style: {width: '100%', fontSize: 13},
      onChange: (value) => {
        this.activeNetworkId = value as CryptoNetworkId;
        const net = getCryptoNetwork(this.activeNetworkId);
        this.vault.setRailVisual(1, net.accentColor, this.state.liveMode);
        this.sendButton.style.backgroundColor = net.accentColor;
        soundFx.playTick(640);
        this.refreshValidation();
        this.refreshQuote();
      },
    });

    this.destLabelText = new xb.UIText({
      text: 'Beneficiary IBAN (ISO 13616)',
      style: {fontSize: 12, color: p.textSecondary, fontWeight: 'bold'},
    });

    this.destInput = new xb.UITextInput({
      ariaLabel: 'Payout destination address or IBAN',
      placeholder: 'DE89 3704 0044 0532 0130 00',
      value: this.destinationValue,
      style: {
        width: '100%',
        height: 36,
        fontSize: 14,
        backgroundColor: p.panelInset,
        color: p.textPrimary,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: p.panelBorder,
      },
      onInput: (val) => {
        this.destinationValue = val;
        this.cancelPendingAuth();
        this.refreshValidation();
      },
      onBlur: () => {
        const rail = getRail(this.activeRailId);
        if (rail.destinationType === 'iban' && this.destinationValue.trim()) {
          const formatted = formatIban(this.destinationValue);
          this.destinationValue = formatted;
          this.destInput.value = formatted;
          this.refreshValidation();
        }
      },
    });

    this.destStatusText = new xb.UIText({
      text: 'Validating…',
      style: {fontSize: 11, color: p.emerald},
    });

    this.bankNameText = new xb.UIText({
      text: 'Commerzbank AG · SEPA Instant',
      style: {fontSize: 11, color: p.emerald, fontWeight: 'bold'},
    });

    this.bicInput = new xb.UITextInput({
      ariaLabel: 'BIC or SWIFT code',
      placeholder: 'COBADEFFXXX',
      value: this.bicOverride,
      maxLength: 11,
      style: {
        flexGrow: 1,
        height: 34,
        fontSize: 13,
        backgroundColor: p.panelInset,
        color: p.textPrimary,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.panelBorder,
      },
      onInput: (val) => {
        this.bicOverride = val.toUpperCase();
        this.cancelPendingAuth();
      },
    });

    this.remittanceInput = new xb.UITextInput({
      ariaLabel: 'Payment remittance reference',
      placeholder: 'Remittance Ref (e.g. INV-041)',
      value: this.remittanceValue,
      maxLength: 35,
      style: {
        flexGrow: 1,
        height: 34,
        fontSize: 13,
        backgroundColor: p.panelInset,
        color: p.textPrimary,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.panelBorder,
      },
      onInput: (val) => {
        this.remittanceValue = val;
        this.cancelPendingAuth();
      },
    });

    this.ibanDetailsPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 4},
      children: [
        this.bankNameText,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 8},
          children: [this.bicInput, this.remittanceInput],
        }),
      ],
    });

    this.recipientInput = new xb.UITextInput({
      ariaLabel: 'Beneficiary recipient name',
      placeholder: 'Recipient full name or entity',
      value: this.recipientValue,
      style: {
        width: '100%',
        height: 34,
        fontSize: 13,
        backgroundColor: p.panelInset,
        color: p.textPrimary,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: p.panelBorder,
      },
      onInput: (val) => {
        this.recipientValue = val;
        this.cancelPendingAuth();
      },
    });

    this.amountDisplayText = new xb.UIText({
      text: formatEur(this.amountEur),
      style: {fontSize: 22, fontWeight: 'bold', color: p.textPrimary},
    });

    this.amountSlider = new xb.UISlider({
      ariaLabel: 'Transfer amount in EUR',
      min: 50,
      max: 10000,
      step: 50,
      value: this.amountEur,
      style: {width: '100%', height: 30},
      onInput: (val) => {
        this.amountEur = val;
        this.cancelPendingAuth();
        this.refreshQuote();
      },
      onChange: (val) => {
        this.amountEur = val;
        soundFx.playTick(540);
        this.refreshQuote();
      },
    });

    const quickChipRow = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 6},
      children: QUICK_AMOUNTS.map(
        (amt) =>
          new xb.UIButton({
            label: `€${amt.toLocaleString('en-US')}`,
            style: {
              flexGrow: 1,
              fontSize: 12,
              paddingTop: 4,
              paddingBottom: 4,
              borderRadius: 8,
              backgroundColor: p.panelBg,
              color: p.textSecondary,
              borderWidth: 1,
              borderColor: p.panelBorder,
            },
            onClick: () => {
              this.amountEur = amt;
              this.amountSlider.value = amt;
              this.cancelPendingAuth();
              soundFx.playTick(640);
              this.refreshQuote();
            },
          }),
      ),
    });

    this.quoteRateText = new xb.UIText({
      text: '1 EUR = 1.00 EUR',
      style: {fontSize: 12, color: p.textSecondary},
    });
    this.quoteFeeText = new xb.UIText({
      text: '€0.25',
      style: {fontSize: 12, fontWeight: 'bold', color: p.emerald},
    });
    this.quoteEtaText = new xb.UIText({
      text: '~10 sec · 24/7 Rail',
      style: {fontSize: 12, color: p.cyan},
    });
    this.quoteReceiveText = new xb.UIText({
      text: '€999.75',
      style: {fontSize: 18, fontWeight: 'bold', color: p.emerald},
    });
    this.quoteSavingsText = new xb.UIText({
      text: 'Save €19.75 vs legacy bank wire',
      style: {fontSize: 11, color: p.gold},
    });

    this.authSummaryText = new xb.UIText({
      text: 'Verify transfer payload',
      style: {fontSize: 11, color: p.textPrimary, fontWeight: 'bold'},
    });
    this.authHashText = new xb.UIText({
      text: 'SHA-256: --',
      style: {fontSize: 10, color: p.cyan},
    });
    this.authChallengeText = new xb.UIText({
      text: '2FA Challenge Code: ------',
      style: {fontSize: 12, color: p.gold, fontWeight: 'bold'},
    });
    this.authCodeInput = new xb.UITextInput({
      ariaLabel: 'Enter 6-digit authorization code',
      placeholder: 'Enter 6-digit code',
      value: this.authCodeInputValue,
      maxLength: 6,
      style: {
        flexGrow: 1,
        height: 34,
        fontSize: 14,
        backgroundColor: p.panelInset,
        color: p.textPrimary,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.gold,
      },
      onInput: (val) => {
        this.authCodeInputValue = val.replace(/\D/g, '').slice(0, 6);
      },
    });

    this.authPanel = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'column',
        gap: 6,
        padding: 10,
        borderRadius: 12,
        backgroundColor: p.authBg,
        borderWidth: 1,
        borderColor: p.gold,
      },
      children: [
        this.authSummaryText,
        this.authHashText,
        this.authChallengeText,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 6, alignItems: 'center'},
          children: [
            this.authCodeInput,
            new xb.UIButton({
              label: 'Confirm',
              style: {
                fontSize: 12,
                fontWeight: 'bold',
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 7,
                paddingBottom: 7,
                borderRadius: 8,
                backgroundColor: p.emerald,
                color: '#ffffff',
              },
              onClick: () => this.confirmLiveAuthorization(),
            }),
            new xb.UIButton({
              label: 'Cancel',
              style: {
                fontSize: 12,
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 7,
                paddingBottom: 7,
                borderRadius: 8,
                backgroundColor: p.panelBg,
                color: p.textSecondary,
              },
              onClick: () => {
                this.cancelPendingAuth();
                soundFx.playTick(460);
                this.setActionStatus('Authorization canceled.', this.p.textMuted);
              },
            }),
          ],
        }),
      ],
    });
    this.authPanel.visible = false;

    this.settleProgress = new xb.UIProgress({
      ariaLabel: 'Settlement progress',
      min: 0,
      max: 1,
      value: 0,
      style: {width: '100%', height: 6},
    });

    this.sendButton = new xb.UIButton({
      label: 'Send to IBAN',
      icon: 'send',
      style: {
        width: '100%',
        fontSize: 15,
        fontWeight: 'bold',
        paddingTop: 10,
        paddingBottom: 10,
        borderRadius: 11,
        backgroundColor: p.emerald,
        color: '#04120c',
      },
      onClick: () => {
        void this.handlePrimarySendClick();
      },
    });

    this.actionStatusText = new xb.UIText({
      text: this.statusBanner,
      style: {fontSize: 11, color: this.statusBannerColor || p.textMuted, textAlign: 'center'},
    });

    this.batchToggleBtn = new xb.UIButton({
      label: this.batchMode ? this.t.single : this.t.batchCsv,
      icon: this.batchMode ? 'person' : 'upload_file',
      style: {
        fontSize: 10,
        fontWeight: 'bold',
        paddingLeft: 8,
        paddingRight: 8,
        paddingTop: 4,
        paddingBottom: 4,
        borderRadius: 8,
        backgroundColor: this.batchMode ? p.cyan : p.panelBg,
        color: this.batchMode ? p.inverseText : p.cyan,
        borderWidth: 1,
        borderColor: p.cyan,
      },
      onClick: () => {
        if (this.pinLocked) return;
        this.batchMode = !this.batchMode;
        this.cancelPendingAuth();
        soundFx.playTick(680);
        this.syncCenterModeVisibility();
      },
    });

    const payoutCurrRow = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 5},
      children: PAYOUT_CURRENCIES.map((curr) => {
        const btn = new xb.UIButton({
          label: curr,
          style: {
            flexGrow: 1,
            fontSize: 10,
            fontWeight: 'bold',
            paddingTop: 3,
            paddingBottom: 3,
            borderRadius: 7,
            backgroundColor: curr === this.activePayoutCurrency ? p.emerald : p.panelBg,
            color: curr === this.activePayoutCurrency ? p.inverseText : p.textSecondary,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          onClick: () => {
            this.activePayoutCurrency = curr;
            soundFx.playTick(660);
            this.refreshPayoutCurrencyUI();
            this.refreshQuote();
          },
        });
        this.payoutCurrencyBtns[curr] = btn;
        return btn;
      }),
    });

    this.singlePayoutPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 8},
      children: [
        this.railDropdown,
        this.feeTierDropdown,
        this.networkDropdown,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'column', gap: 3},
          children: [this.destLabelText, this.destInput, this.destStatusText],
        }),
        this.ibanDetailsPanel,
        this.recipientInput,
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 5,
            padding: 9,
            borderRadius: 11,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          children: [
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
              children: [
                new xb.UIText({
                  text: this.t.transferAmount,
                  style: {fontSize: 10, color: p.textMuted, fontWeight: 'bold'},
                }),
                this.amountDisplayText,
              ],
            }),
            this.amountSlider,
            quickChipRow,
          ],
        }),
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 4,
            padding: 9,
            borderRadius: 11,
            backgroundColor: p.panelInset,
            borderWidth: 1,
            borderColor: p.emerald,
          },
          children: [
            payoutCurrRow,
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between'},
              children: [
                new xb.UIText({text: this.t.debitRate, style: {fontSize: 12, color: p.textMuted}}),
                this.quoteRateText,
              ],
            }),
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between'},
              children: [
                new xb.UIText({text: this.t.lowTotalFee, style: {fontSize: 12, color: p.textMuted}}),
                this.quoteFeeText,
              ],
            }),
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between'},
              children: [
                new xb.UIText({text: this.t.estArrival, style: {fontSize: 12, color: p.textMuted}}),
                this.quoteEtaText,
              ],
            }),
            new xb.UIPanel({style: {width: '100%', height: 1, backgroundColor: p.divider}}),
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
              children: [
                new xb.UIText({
                  text: this.t.recipientReceives,
                  style: {fontSize: 13, fontWeight: 'bold', color: p.textPrimary},
                }),
                this.quoteReceiveText,
              ],
            }),
            this.quoteSavingsText,
          ],
        }),
        this.authPanel,
        this.settleProgress,
        this.sendButton,
      ],
    });

    this.batchSummaryText = new xb.UIText({
      text: 'Upload a CSV (Recipient, IBAN, AmountEUR, BIC, Reference) or load the demo batch.',
      style: {fontSize: 11, color: p.textSecondary},
    });
    this.batchPreviewPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 5},
    });
    this.batchExecuteBtn = new xb.UIButton({
      label: 'Execute Batch Payout',
      icon: 'playlist_add_check',
      style: {
        width: '100%',
        fontSize: 14,
        fontWeight: 'bold',
        paddingTop: 10,
        paddingBottom: 10,
        borderRadius: 11,
        backgroundColor: p.emerald,
        color: '#04120c',
      },
      onClick: () => this.executeBatchPayout(),
    });

    this.batchPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 8},
      children: [
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 6,
            padding: 10,
            borderRadius: 12,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.cyan,
          },
          children: [
            new xb.UIText({
              text: 'MULTI-IBAN BATCH CSV IMPORTER',
              style: {fontSize: 10, fontWeight: 'bold', color: p.cyan},
            }),
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', gap: 6},
              children: [
                new xb.UIButton({
                  label: 'Upload CSV',
                  icon: 'upload_file',
                  style: {
                    flexGrow: 1,
                    fontSize: 11,
                    fontWeight: 'bold',
                    paddingTop: 7,
                    paddingBottom: 7,
                    borderRadius: 9,
                    backgroundColor: p.cyan,
                    color: '#ffffff',
                  },
                  onClick: () => this.triggerCsvFilePicker(),
                }),
                new xb.UIButton({
                  label: 'Demo Batch',
                  style: {
                    flexGrow: 1,
                    fontSize: 11,
                    fontWeight: 'bold',
                    paddingTop: 7,
                    paddingBottom: 7,
                    borderRadius: 9,
                    backgroundColor: p.goldSoft,
                    color: p.gold,
                  },
                  onClick: () => {
                    this.batchSummary = parseBatchPayoutCsv(buildSampleBatchCsv());
                    this.rebuildBatchPreview();
                    soundFx.playTick(760);
                    this.setActionStatus('Loaded 3-row demo batch CSV (MOD-97 verified).', this.p.cyan);
                  },
                }),
                new xb.UIButton({
                  label: 'Template',
                  icon: 'download',
                  style: {
                    fontSize: 11,
                    paddingLeft: 10,
                    paddingRight: 10,
                    paddingTop: 7,
                    paddingBottom: 7,
                    borderRadius: 9,
                    backgroundColor: p.panelInset,
                    color: p.textSecondary,
                  },
                  onClick: () => {
                    downloadTextFile(
                      'neuralpay-batch-template.csv',
                      buildSampleBatchCsv(),
                      'text/csv;charset=utf-8',
                    );
                    soundFx.playTick(740);
                    this.setActionStatus('Downloaded multi-IBAN batch CSV template.', this.p.gold);
                  },
                }),
              ],
            }),
            this.batchSummaryText,
          ],
        }),
        this.batchPreviewPanel,
        this.batchExecuteBtn,
      ],
    });

    this.pinUnlockInput = new xb.UITextInput({
      ariaLabel: 'Enter 4-digit PIN to unlock vault',
      placeholder: 'Enter 4-digit PIN',
      value: this.pinUnlockValue,
      maxLength: 4,
      style: {
        width: '100%',
        height: 40,
        fontSize: 16,
        backgroundColor: p.panelInset,
        color: p.textPrimary,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: p.gold,
      },
      onInput: (val) => {
        this.pinUnlockValue = val.replace(/\D/g, '').slice(0, 4);
      },
    });
    this.pinUnlockErrorText = new xb.UIText({
      text: 'Enter your 4-digit PIN to authorize payouts.',
      style: {fontSize: 11, color: p.textMuted, textAlign: 'center'},
    });
    this.pinLockPanel = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'column',
        gap: 10,
        padding: 18,
        borderRadius: 16,
        backgroundColor: p.authBg,
        borderWidth: 1,
        borderColor: p.gold,
        alignItems: 'center',
      },
      children: [
        new xb.UIText({
          text: 'VAULT LOCKED · PIN REQUIRED',
          style: {fontSize: 13, fontWeight: 'bold', color: p.gold},
        }),
        new xb.UIText({
          text: 'Live IBAN transfers, auto-sweeps, payroll runs, and CSV batches are paused until unlocked.',
          style: {fontSize: 11, color: p.textSecondary, textAlign: 'center'},
        }),
        this.pinUnlockInput,
        new xb.UIButton({
          label: 'Unlock Vault',
          icon: 'lock_open',
          style: {
            width: '100%',
            fontSize: 14,
            fontWeight: 'bold',
            paddingTop: 10,
            paddingBottom: 10,
            borderRadius: 10,
            backgroundColor: p.gold,
            color: p.inverseText,
          },
          onClick: () => {
            void this.unlockVaultWithPin();
          },
        }),
        this.pinUnlockErrorText,
      ],
    });

    return new xb.UICard({
      size: {width: 0.56, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 8,
        padding: 17,
        backgroundColor: p.cardBg,
        borderRadius: 24,
        borderWidth: 1,
        borderColor: p.cyan,
      },
      children: [
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 6,
          },
          children: [
            new xb.UIPanel({
              style: {flexDirection: 'column', gap: 1},
              children: [
                new xb.UIText({
                  text: this.t.payoutTitle,
                  style: {fontSize: 20, fontWeight: 'bold', color: p.textPrimary},
                }),
                this.centerModeBadge,
              ],
            }),
            new xb.UIPanel({
              style: {flexDirection: 'row', alignItems: 'center', gap: 7},
              children: [
                this.batchToggleBtn,
                new xb.UIText({
                  text: this.t.live,
                  style: {fontSize: 11, color: p.textSecondary},
                }),
                this.liveToggle,
              ],
            }),
          ],
        }),
        this.pinLockPanel,
        this.singlePayoutPanel,
        this.batchPanel,
        this.actionStatusText,
      ],
    });
  }

  private buildRightCard(): xb.UICard {
    const p = this.p;
    this.fxSourceText = new xb.UIText({
      text: 'Reference Feed',
      style: {fontSize: 11, color: p.cyan, fontWeight: 'bold'},
    });
    this.fxBtcText = new xb.UIText({
      text: 'BTC €--',
      style: {fontSize: 12, fontWeight: 'bold', color: p.textPrimary},
    });
    this.fxEthText = new xb.UIText({
      text: 'ETH €--',
      style: {fontSize: 12, fontWeight: 'bold', color: p.textPrimary},
    });
    this.fxUsdcText = new xb.UIText({
      text: 'USDC €--',
      style: {fontSize: 12, fontWeight: 'bold', color: p.textPrimary},
    });

    this.ledgerCountText = new xb.UIText({
      text: `${this.state.history.length} payouts`,
      style: {fontSize: 12, color: p.textMuted},
    });

    this.ledgerFilterDropdown = new xb.UIDropdown({
      ariaLabel: 'Filter settlement ledger',
      options: [
        {value: 'all', label: 'Filter: All Receipts'},
        {value: 'iban', label: 'Filter: IBAN Transfers'},
        {value: 'crypto', label: 'Filter: Crypto Wallets'},
        {value: 'authorized', label: 'Filter: Live Authorized'},
        {value: 'sweep', label: 'Filter: Auto-Sweeps'},
        {value: 'payroll', label: 'Filter: Payroll & Batch'},
        {value: 'swap', label: 'Filter: Swaps & Rebalances'},
      ],
      value: this.activeLedgerFilter,
      style: {width: '100%', fontSize: 12},
      onChange: (val) => {
        this.activeLedgerFilter = val as LedgerFilter;
        soundFx.playTick(620);
        this.rebuildLedger();
      },
    });

    this.ledgerScroll = new xb.UIScrollView({
      ariaLabel: 'Settlement history ledger',
      style: {
        width: '100%',
        flexGrow: 1,
        flexBasis: 0,
        minHeight: 200,
        gap: 8,
      },
    });

    this.exportCsvBtn = new xb.UIButton({
      label: this.t.exportCsv,
      icon: 'table_view',
      style: {
        flexGrow: 1,
        fontSize: 12,
        paddingTop: 7,
        paddingBottom: 7,
        borderRadius: 10,
        backgroundColor: p.goldSoft,
        color: p.gold,
      },
      onClick: () => this.exportLedgerCsv(),
    });

    this.exportXmlBtn = new xb.UIButton({
      label: this.t.exportXml,
      icon: 'download',
      style: {
        flexGrow: 1,
        fontSize: 12,
        paddingTop: 7,
        paddingBottom: 7,
        borderRadius: 10,
        backgroundColor: p.emeraldSoft,
        color: p.emerald,
      },
      onClick: () => this.exportLatestIsoXml(),
    });

    this.fxRefreshBtn = new xb.UIButton({
      label: this.t.refreshFx,
      icon: 'sync',
      style: {
        flexGrow: 1,
        fontSize: 11,
        paddingTop: 6,
        paddingBottom: 6,
        borderRadius: 9,
        backgroundColor: p.cyanSoft,
        color: p.cyan,
      },
      onClick: () => {
        soundFx.playTick(680);
        void this.refreshLiveMarketData(true);
      },
    });

    return new xb.UICard({
      size: {width: 0.47, height: 0.7},
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 8,
        padding: 16,
        backgroundColor: p.cardBg,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: p.panelBorder,
      },
      children: [
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          },
          children: [
            new xb.UIText({
              text: this.t.ledgerTitle,
              style: {fontSize: 18, fontWeight: 'bold', color: p.textPrimary},
            }),
            this.ledgerCountText,
          ],
        }),
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 4,
            padding: 9,
            borderRadius: 11,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.panelBorder,
          },
          children: [
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between'},
              children: [
                new xb.UIText({
                  text: this.t.spotFxFeed,
                  style: {fontSize: 10, color: p.textMuted, fontWeight: 'bold'},
                }),
                this.fxSourceText,
              ],
            }),
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', gap: 6},
              children: [this.fxBtcText, this.fxEthText, this.fxUsdcText],
            }),
          ],
        }),
        this.ledgerFilterDropdown,
        this.ledgerScroll,
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 7},
          children: [this.exportCsvBtn, this.exportXmlBtn],
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 7},
          children: [
            this.fxRefreshBtn,
            new xb.UIButton({
              label: this.t.clear,
              style: {
                fontSize: 11,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 6,
                paddingBottom: 6,
                borderRadius: 9,
                backgroundColor: p.panelBg,
                color: p.textMuted,
              },
              onClick: () => {
                this.state.history = [];
                saveState(this.state);
                this.rebuildLedger();
                soundFx.playTick(480);
                this.setActionStatus('Settlement history cleared.', this.p.textMuted);
              },
            }),
          ],
        }),
      ],
    });
  }

  private async refreshSignalsForTimeframe(tf: ChartTimeframe) {
    const [btcSig, ethSig, usdcSig] = await Promise.all([
      fetchAssetSignal('BTC', this.rates.BTC, tf),
      fetchAssetSignal('ETH', this.rates.ETH, tf),
      fetchAssetSignal('USDC', this.rates.USDC, tf),
    ]);
    this.signals = {BTC: btcSig, ETH: ethSig, USDC: usdcSig};
    this.syncSignalsAndChart();
    this.setActionStatus(`Loaded ${tf} ribbon curve (${btcSig.source}).`, this.p.cyan);
  }

  private setSignalsSubTab(tab: SignalsSubTab, runIfMissing: boolean) {
    const p = this.p;
    this.signalsSubTab = tab;
    this.liveSignalsSubPanel.visible = tab === 'live';
    this.mcSubPanel.visible = tab === 'montecarlo';
    (['live', 'montecarlo'] as SignalsSubTab[]).forEach((t) => {
      const btn = this.signalsSubTabBtns[t];
      const active = t === tab;
      btn.style.backgroundColor = active ? (t === 'montecarlo' ? p.gold : p.amber) : p.panelBg;
      btn.style.color = active ? p.inverseText : p.textSecondary;
    });
    if (tab === 'montecarlo') {
      if (!this.mcResult && runIfMissing) {
        this.runMonteCarlo(false);
      } else if (this.mcResult) {
        this.refreshMonteCarloUI();
        this.applyMonteCarloToChart();
      }
    } else {
      this.syncSignalsAndChart(false);
    }
  }

  private runMonteCarlo(announce: boolean) {
    this.mcResult = runMonteCarloSimulation({
      balances: this.state.balances,
      rates: this.rates,
      horizonDays: this.mcHorizonDays,
      iterations: this.mcIterations,
      volatilityScale: this.mcVolScale,
      steps: 32,
    });
    this.refreshMonteCarloUI();
    if (this.signalsSubTab === 'montecarlo') {
      this.applyMonteCarloToChart();
    }
    if (announce) {
      soundFx.playSettlement();
      const label = this.mcHorizonDays === 365 ? '1Y' : `${this.mcHorizonDays}D`;
      this.setActionStatus(
        `Monte Carlo (${this.mcIterations} paths · ${label}): P50 ${formatEur(this.mcResult.p50EndEur)} · ${this.mcResult.probProfitPct.toFixed(1)}% profit odds.`,
        this.p.gold,
      );
    }
  }

  private refreshMonteCarloUI() {
    const p = this.p;
    MC_HORIZONS.forEach((days) => {
      const btn = this.mcHorizonBtns[days];
      const active = days === this.mcHorizonDays;
      btn.style.backgroundColor = active ? p.gold : p.panelBg;
      btn.style.color = active ? p.inverseText : p.textSecondary;
    });
    MC_ITERATIONS.forEach((iters) => {
      const btn = this.mcIterBtns[iters];
      const active = iters === this.mcIterations;
      btn.style.backgroundColor = active ? p.cyan : p.panelInset;
      btn.style.color = active ? p.inverseText : p.textMuted;
    });
    this.mcVolLabel.text = `Volatility Stress: ${this.mcVolScale.toFixed(1)}×`;

    const mc = this.mcResult;
    if (!mc) return;
    const sign = mc.expectedReturnPct >= 0 ? '+' : '';
    this.mcMedianText.text = formatEur(mc.p50EndEur);
    this.mcReturnText.text = `${sign}${mc.expectedReturnPct.toFixed(1)}%`;
    this.mcReturnText.style.color = mc.expectedReturnPct >= 0 ? p.emerald : p.red;
    this.mcRangeText.text = `P10 ${formatEur(mc.p10EndEur)}  ·  P90 ${formatEur(mc.p90EndEur)}`;
    this.mcVarText.text = `95% VaR ${formatEur(mc.var95Eur)}  ·  CVaR ${formatEur(mc.cvar95Eur)}`;
    this.mcProfitText.text = `Prob. of Profit: ${mc.probProfitPct.toFixed(1)}%  (Vol ~${mc.portfolioVolAnnualPct.toFixed(1)}%/yr)`;
    this.mcProfitText.style.color = mc.probProfitPct >= 50 ? p.emerald : p.amber;
    this.mcProfitBar.value = Math.min(1, Math.max(0, mc.probProfitPct / 100));
    const btSign = mc.backtestReturnPct >= 0 ? '+' : '';
    this.mcBacktestText.text = `Backtest: ${btSign}${mc.backtestReturnPct.toFixed(1)}%  ·  Max DD -${mc.backtestMaxDrawdownPct.toFixed(1)}%`;
    this.mcBacktestText.style.color = mc.backtestReturnPct >= 0 ? p.cyan : p.amber;
    this.mcMetaText.text = `${mc.iterations} correlated GBM paths · ${mc.horizonDays === 365 ? '1Y' : `${mc.horizonDays}D`} horizon`;
  }

  private applyMonteCarloToChart() {
    const mc = this.mcResult;
    if (!mc) return;
    this.ribbonChart.setMonteCarloFan(mc, this.mcShowBacktest);
    this.ribbonChart.setBalances(this.state.balances, this.rates);
    const label = mc.horizonDays === 365 ? '1Y' : `${mc.horizonDays}D`;
    const sign = mc.expectedReturnPct >= 0 ? '+' : '';
    const btTag = this.mcShowBacktest ? 'BACKTEST + ' : '';
    this.chartCaptionTitle.text = `${btTag}MONTE CARLO · ${label} · P50 ${sign}${mc.expectedReturnPct.toFixed(1)}%`;
    this.chartCaptionTitle.style.color = this.p.gold;
    this.defaultChartCaptionMeta = `Hover for ${this.mcShowBacktest ? 'Backtest / ' : ''}P10-P90  |  Click to cycle horizon  (${mc.iterations} paths)`;
    this.chartCaptionMeta.text = this.defaultChartCaptionMeta;
  }

  private syncSignalsAndChart(syncSlider = true) {
    const p = this.p;
    const sig = this.signals[this.activeChartAsset];
    const colorMap: Record<Exclude<AssetSymbol, 'EUR'>, string> = {
      BTC: p.amber,
      ETH: p.indigo,
      USDC: p.cyan,
    };
    const activeColor = colorMap[this.activeChartAsset];

    CHART_ASSETS.forEach((asset) => {
      const btn = this.signalChipBtns[asset];
      const active = asset === this.activeChartAsset;
      btn.style.backgroundColor = active ? colorMap[asset] : p.panelBg;
      btn.style.color = active ? p.inverseText : p.textSecondary;
    });

    TIMEFRAMES.forEach((tf) => {
      const btn = this.timeframeBtns[tf];
      const active = tf === this.state.chartTimeframe;
      btn.style.backgroundColor = active ? p.gold : p.panelInset;
      btn.style.color = active ? p.inverseText : p.textMuted;
    });

    const spot = this.rates[this.activeChartAsset];
    this.signalPriceText.text =
      this.activeChartAsset === 'USDC' ? `€${spot.toFixed(4)}` : formatEur(spot);
    const sign = sig.changePct >= 0 ? '+' : '';
    this.signalDeltaText.text = `${sign}${sig.changePct.toFixed(2)}% (${sig.timeframe})`;
    this.signalDeltaText.style.color = sig.changePct >= 0 ? p.emerald : p.red;
    this.signalRsiText.text = `RSI-14: ${sig.rsi14}`;
    this.signalTrendText.text = sig.trend.toUpperCase();
    this.signalTrendText.style.color =
      sig.trend === 'Sweep Ready'
        ? p.emerald
        : sig.trend === 'Bullish'
          ? p.amber
          : p.textSecondary;
    this.signalRecText.text = sig.recommendation;

    const alertCfg = this.state.priceAlerts[this.activeChartAsset];
    const hit = alertCfg.enabled && spot >= alertCfg.targetEur;
    const targetFmt =
      this.activeChartAsset === 'USDC'
        ? `€${alertCfg.targetEur.toFixed(4)}`
        : formatEur(alertCfg.targetEur);
    this.alertValueText.text = alertCfg.enabled
      ? hit
        ? `ALERT HIT · ${targetFmt}`
        : `Alert Line · ${targetFmt}`
      : 'Alert Line · OFF';
    this.alertValueText.style.color = hit ? p.emerald : alertCfg.enabled ? p.gold : p.textMuted;
    this.alertToggle.checked = alertCfg.enabled;
    if (syncSlider) {
      const minP = spot * 0.88;
      const maxP = spot * 1.12;
      const norm = Math.max(0, Math.min(1, (alertCfg.targetEur - minP) / Math.max(1e-6, maxP - minP)));
      this.alertSlider.value = norm;
    }

    if (this.signalsSubTab === 'montecarlo' && this.mcResult) {
      this.applyMonteCarloToChart();
    } else {
      this.ribbonChart.setSeries(
        this.activeChartAsset,
        sig.series,
        alertCfg.targetEur,
        alertCfg.enabled,
        this.state.chartTimeframe,
      );
      this.ribbonChart.setBalances(this.state.balances, this.rates);

      const hitBadge = hit ? ' · ALERT HIT' : '';
      this.chartCaptionTitle.text = `${this.activeChartAsset}/EUR · ${sig.timeframe} · ${sign}${sig.changePct.toFixed(2)}%${hitBadge}`;
      this.chartCaptionTitle.style.color = hit ? p.emerald : activeColor;
      this.defaultChartCaptionMeta = `Hover for price tooltip  |  Click to cycle  (${sig.source})`;
      this.chartCaptionMeta.text = this.defaultChartCaptionMeta;
    }

    this.refreshAllocationBars();
  }

  private checkPriceAlerts(announce: boolean) {
    let triggered: string[] = [];
    CHART_ASSETS.forEach((asset) => {
      const cfg = this.state.priceAlerts[asset];
      if (!cfg.enabled) return;
      const spot = this.rates[asset];
      const cooldownOk = !cfg.triggeredAt || Date.now() - cfg.triggeredAt > 20_000;
      if (spot >= cfg.targetEur && (announce || cooldownOk)) {
        cfg.triggeredAt = Date.now();
        triggered.push(`${asset} ≥ ${asset === 'USDC' ? `€${cfg.targetEur.toFixed(4)}` : formatEur(cfg.targetEur)}`);
      }
    });
    if (triggered.length > 0) {
      saveState(this.state);
      soundFx.playSettlement();
      this.setActionStatus(`Price alert hit: ${triggered.join(', ')}`, this.p.emerald);
    }
  }

  private refreshAllocationBars() {
    const total = Math.max(totalBalanceEur(this.state.balances, this.rates), 1);
    const keys: AssetSymbol[] = ['EUR', 'USDC', 'BTC', 'ETH'];
    keys.forEach((k) => {
      const val = this.state.balances[k] * this.rates[k];
      const frac = Math.min(1, Math.max(0, val / total));
      this.allocBars[k].value = frac;
      this.allocLabels[k].text = `${k} ${Math.round(frac * 100)}%`;
    });
  }

  private refreshSwapUI() {
    const p = this.p;
    const quote = computeSwapQuote(
      this.swapFromAsset,
      this.swapToAsset,
      this.swapAmountEur,
      this.rates,
    );
    this.swapAmountText.text = formatEur(quote.amountEur);
    this.swapQuoteText.text = `${formatAssetAmount(quote.fromAmount, quote.fromAsset)} → ${formatAssetAmount(quote.toAmount, quote.toAsset)}`;
    this.swapFeeText.text = `Instant swap fee: ${formatEur(quote.feeEur)} (0.08%) · Avail: ${formatAssetAmount(this.state.balances[this.swapFromAsset], this.swapFromAsset)}`;
    this.swapPctBtns.forEach(({pct, btn}) => {
      btn.label = `${Math.round(pct * 100)}% of ${this.swapFromAsset}`;
    });

    REBALANCE_PRESETS.forEach((preset) => {
      const btn = this.rebalancePresetBtns[preset.id];
      const active = preset.id === this.activeRebalanceId;
      btn.style.backgroundColor = active ? p.gold : p.panelBg;
      btn.style.color = active ? p.inverseText : p.textSecondary;
    });

    const activePreset =
      REBALANCE_PRESETS.find((r) => r.id === this.activeRebalanceId) ?? REBALANCE_PRESETS[0];
    const plan = computeRebalancePlan(this.state.balances, this.rates, activePreset.weights);
    const parts = (['EUR', 'USDC', 'BTC', 'ETH'] as AssetSymbol[])
      .map((k) => {
        const d = plan.deltasEur[k];
        if (Math.abs(d) < 50) return null;
        return `${k} ${d > 0 ? '+' : '-'}${Math.round(Math.abs(d))}`;
      })
      .filter(Boolean);
    this.rebalancePreviewText.text =
      parts.length > 0
        ? `Plan (€): ${parts.join(' · ')} (Turnover ${formatEur(plan.turnoverEur)})`
        : 'Portfolio already balanced within ±€50.';
  }

  private executeSwap() {
    if (this.swapFromAsset === this.swapToAsset) {
      soundFx.playError();
      this.setActionStatus('Choose two different assets to swap.', this.p.red);
      return;
    }
    const quote = computeSwapQuote(
      this.swapFromAsset,
      this.swapToAsset,
      this.swapAmountEur,
      this.rates,
    );
    const available = this.state.balances[this.swapFromAsset];
    if (quote.fromAmount > available) {
      soundFx.playError();
      this.setActionStatus(
        `Insufficient ${this.swapFromAsset} (${formatAssetAmount(available, this.swapFromAsset)} available).`,
        this.p.red,
      );
      return;
    }

    this.state.balances[this.swapFromAsset] = Math.max(
      0,
      Number((available - quote.fromAmount).toFixed(6)),
    );
    this.state.balances[this.swapToAsset] = Number(
      (this.state.balances[this.swapToAsset] + quote.toAmount).toFixed(6),
    );

    const record: TransferRecord = {
      id: `tx-swap-${Date.now()}`,
      timestamp: Date.now(),
      railId: 'crypto_swap',
      railLabel: `${quote.fromAsset} → ${quote.toAsset}`,
      recipient: 'NeuralPay Vault Swap',
      destinationMasked: `${quote.fromAsset} ⇄ ${quote.toAsset}`,
      amountEur: quote.amountEur,
      sourceAmount: quote.fromAmount,
      sourceAsset: quote.fromAsset,
      targetAsset: quote.toAsset,
      targetAmount: quote.toAmount,
      feeEur: quote.feeEur,
      netEur: quote.netEur,
      liveMode: this.state.liveMode,
      status: 'Swapped',
      refCode: makeRefCode(),
    };
    this.state.history.unshift(record);
    this.state.history = this.state.history.slice(0, 40);
    saveState(this.state);

    this.vault.triggerSettlementBurst(this.p.indigo);
    soundFx.playSettlement();
    this.refreshBalances();
    this.refreshSwapUI();
    this.rebuildSweepsList();
    this.rebuildLedger();
    this.showFloatingReceipt(record);
    this.setActionStatus(
      `✓ Swapped ${formatAssetAmount(quote.fromAmount, quote.fromAsset)} → ${formatAssetAmount(quote.toAmount, quote.toAsset)}`,
      this.p.emerald,
    );
  }

  private executeRebalance() {
    const preset =
      REBALANCE_PRESETS.find((r) => r.id === this.activeRebalanceId) ?? REBALANCE_PRESETS[0];
    const plan = computeRebalancePlan(this.state.balances, this.rates, preset.weights);
    if (plan.turnoverEur < 50) {
      soundFx.playTick(520);
      this.setActionStatus('Portfolio is already aligned with that preset.', this.p.amber);
      return;
    }

    const feeEur = Number((plan.turnoverEur * 0.0006).toFixed(2));
    const netTotal = Math.max(0, plan.totalEur - feeEur);
    (['EUR', 'USDC', 'BTC', 'ETH'] as AssetSymbol[]).forEach((k) => {
      const targetEur = netTotal * preset.weights[k];
      this.state.balances[k] = Number((targetEur / this.rates[k]).toFixed(6));
    });

    const record: TransferRecord = {
      id: `tx-reb-${Date.now()}`,
      timestamp: Date.now(),
      railId: 'rebalance',
      railLabel: 'REBALANCE',
      recipient: preset.label,
      destinationMasked: 'Multi-Asset Vault',
      amountEur: plan.turnoverEur,
      sourceAmount: plan.turnoverEur,
      sourceAsset: 'EUR',
      feeEur,
      netEur: Number((plan.turnoverEur - feeEur).toFixed(2)),
      liveMode: this.state.liveMode,
      status: 'Rebalanced',
      refCode: makeRefCode(),
    };
    this.state.history.unshift(record);
    this.state.history = this.state.history.slice(0, 40);
    saveState(this.state);

    this.vault.triggerSettlementBurst(this.p.gold);
    soundFx.playSettlement();
    this.refreshBalances();
    this.refreshSwapUI();
    this.rebuildSweepsList();
    this.rebuildLedger();
    this.showFloatingReceipt(record);
    this.setActionStatus(`✓ Rebalanced vault → ${preset.label}.`, this.p.gold);
  }

  private addSweepRule() {
    const asset = this.sweepDraftAsset;
    const savedIban =
      this.state.destinations.find((d) => d.type === 'iban') ?? {
        id: 'dest-de-sepa',
        address: 'DE89 3704 0044 0532 0130 00',
        recipient: 'Elena Novak',
      };
    const thresholdEur =
      asset === 'BTC' ? 25000 : asset === 'ETH' ? 10000 : 12000;
    const sweepPercent = asset === 'BTC' ? 10 : 15;
    const rule: SweepRule = {
      id: `sweep-${Date.now()}`,
      label: `${asset} Excess → ${savedIban.recipient.split(' ')[0]} IBAN`,
      sourceAsset: asset,
      thresholdEur,
      sweepPercent,
      targetDestinationId: savedIban.id,
      targetIban: savedIban.address,
      targetRecipient: savedIban.recipient,
      enabled: true,
      autoTrigger: true,
    };
    this.state.sweepRules = [rule, ...this.state.sweepRules].slice(0, 4);
    saveState(this.state);
    this.rebuildSweepsList();
    soundFx.playTick(760);
    this.sweepStatusText.text = `Added rule: ${rule.label} (>${formatEur(thresholdEur)}).`;
    this.sweepStatusText.style.color = this.p.emerald;
  }

  private openSweepEditor(rule: SweepRule) {
    this.editingSweepId = rule.id;
    this.editSweepThreshold = rule.thresholdEur;
    this.editSweepPercent = rule.sweepPercent;
    this.editSweepTargetId = rule.targetDestinationId;
    this.editSweepAuto = rule.autoTrigger;
    this.rebuildSweepsList();
    soundFx.playTick(680);
  }

  private rebuildSweepsList() {
    const p = this.p;
    this.sweepEditorPanel.children.slice().forEach((c) => {
      this.sweepEditorPanel.remove(c);
    });
    this.sweepsListPanel.children.slice().forEach((c) => {
      this.sweepsListPanel.remove(c);
    });

    // Inline editor panel for the selected sweep rule
    const editingRule = this.editingSweepId
      ? this.state.sweepRules.find((r) => r.id === this.editingSweepId)
      : undefined;
    if (editingRule) {
      const threshLabel = new xb.UIText({
        text: `Threshold: ${formatEur(this.editSweepThreshold)}`,
        style: {fontSize: 10, fontWeight: 'bold', color: p.gold},
      });
      const pctLabel = new xb.UIText({
        text: `Sweep: ${this.editSweepPercent}% of excess`,
        style: {fontSize: 10, fontWeight: 'bold', color: p.emerald},
      });
      const ibans = this.state.destinations.filter((d) => d.type === 'iban');
      const ibanDropdown = new xb.UIDropdown({
        ariaLabel: 'Edit sweep target IBAN',
        options: ibans.map((d) => ({value: d.id, label: `${d.label} (${maskDestination(d.address, 'iban')})`})),
        value: this.editSweepTargetId,
        style: {width: '100%', fontSize: 11},
        onChange: (val) => {
          this.editSweepTargetId = val;
        },
      });
      const autoToggle = new xb.UIToggle({
        ariaLabel: 'Auto-trigger rule on FX ticks',
        checked: this.editSweepAuto,
        style: {':checked': {backgroundColor: p.emerald, color: '#ffffff'}},
        onChange: (checked) => {
          this.editSweepAuto = checked;
        },
      });
      this.sweepEditorPanel.add(
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 4,
            padding: 8,
            borderRadius: 10,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.gold,
          },
          children: [
            new xb.UIText({
              text: `EDITING: ${editingRule.sourceAsset} RULE`,
              style: {fontSize: 10, fontWeight: 'bold', color: p.textPrimary},
            }),
            threshLabel,
            new xb.UISlider({
              ariaLabel: 'Rule EUR threshold',
              min: 2000,
              max: 50000,
              step: 500,
              value: Math.min(50000, Math.max(2000, this.editSweepThreshold)),
              style: {width: '100%', height: 22},
              onInput: (val) => {
                this.editSweepThreshold = val;
                threshLabel.text = `Threshold: ${formatEur(val)}`;
              },
            }),
            pctLabel,
            new xb.UISlider({
              ariaLabel: 'Rule sweep percent',
              min: 5,
              max: 50,
              step: 5,
              value: Math.min(50, Math.max(5, this.editSweepPercent)),
              style: {width: '100%', height: 22},
              onInput: (val) => {
                this.editSweepPercent = val;
                pctLabel.text = `Sweep: ${val}% of excess`;
              },
            }),
            ibanDropdown,
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
              children: [
                new xb.UIText({text: 'Auto-trigger on FX tick', style: {fontSize: 10, color: p.textSecondary}}),
                autoToggle,
              ],
            }),
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', gap: 6},
              children: [
                new xb.UIButton({
                  label: 'Save Rule',
                  style: {
                    flexGrow: 1,
                    fontSize: 10,
                    fontWeight: 'bold',
                    paddingTop: 5,
                    paddingBottom: 5,
                    borderRadius: 7,
                    backgroundColor: p.emerald,
                    color: '#ffffff',
                  },
                  onClick: () => {
                    const dest = ibans.find((d) => d.id === this.editSweepTargetId) ?? ibans[0];
                    editingRule.thresholdEur = this.editSweepThreshold;
                    editingRule.sweepPercent = this.editSweepPercent;
                    editingRule.autoTrigger = this.editSweepAuto;
                    if (dest) {
                      editingRule.targetDestinationId = dest.id;
                      editingRule.targetIban = dest.address;
                      editingRule.targetRecipient = dest.recipient;
                      editingRule.label = `${editingRule.sourceAsset} Excess → ${dest.recipient.split(' ')[0]} IBAN`;
                    }
                    this.editingSweepId = null;
                    saveState(this.state);
                    this.rebuildSweepsList();
                    soundFx.playTick(780);
                    this.sweepStatusText.text = `Saved ${editingRule.label} (>${formatEur(editingRule.thresholdEur)}).`;
                    this.sweepStatusText.style.color = p.emerald;
                  },
                }),
                new xb.UIButton({
                  label: 'Cancel',
                  style: {
                    fontSize: 10,
                    paddingLeft: 10,
                    paddingRight: 10,
                    paddingTop: 5,
                    paddingBottom: 5,
                    borderRadius: 7,
                    backgroundColor: p.panelInset,
                    color: p.textSecondary,
                  },
                  onClick: () => {
                    this.editingSweepId = null;
                    this.rebuildSweepsList();
                  },
                }),
              ],
            }),
          ],
        }),
      );
    }

    if (this.state.sweepRules.length === 0) {
      this.sweepsListPanel.add(
        new xb.UIText({
          text: 'No auto-sweep rules yet. Add one above to automate payouts.',
          style: {fontSize: 11, color: p.textMuted, textAlign: 'center'},
        }),
      );
      return;
    }

    this.state.sweepRules.forEach((rule) => {
      const toggle = new xb.UIToggle({
        ariaLabel: `Toggle ${rule.label}`,
        checked: rule.enabled,
        style: {':checked': {backgroundColor: p.emerald, color: '#ffffff'}},
        onChange: (checked) => {
          rule.enabled = checked;
          saveState(this.state);
          soundFx.playTick(checked ? 720 : 480);
          this.sweepStatusText.text = `${rule.label}: ${checked ? 'ARMED' : 'PAUSED'}.`;
        },
      });

      const currentEur = this.state.balances[rule.sourceAsset] * this.rates[rule.sourceAsset];
      const armedHit = rule.enabled && currentEur > rule.thresholdEur;
      const autoTag = rule.autoTrigger ? 'AUTO' : 'MANUAL';

      const row = new xb.UIPanel({
        style: {
          width: '100%',
          flexDirection: 'column',
          gap: 3,
          padding: 7,
          borderRadius: 10,
          backgroundColor: p.panelInset,
          borderWidth: 1,
          borderColor: armedHit ? p.emerald : p.panelBorder,
        },
        children: [
          new xb.UIPanel({
            style: {
              width: '100%',
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 5,
            },
            children: [
              new xb.UIText({
                text: `${rule.label} · ${autoTag}`,
                style: {fontSize: 10, fontWeight: 'bold', color: p.textPrimary},
              }),
              toggle,
            ],
          }),
          new xb.UIPanel({
            style: {
              width: '100%',
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 4,
            },
            children: [
              new xb.UIText({
                text: `>${formatEur(rule.thresholdEur)} · ${rule.sweepPercent}% → ${maskDestination(rule.targetIban, 'iban')}`,
                style: {fontSize: 9, color: armedHit ? p.emerald : p.textMuted},
              }),
              new xb.UIPanel({
                style: {flexDirection: 'row', gap: 3},
                children: [
                  new xb.UIButton({
                    label: 'Edit',
                    style: {
                      fontSize: 9,
                      paddingLeft: 6,
                      paddingRight: 6,
                      paddingTop: 2,
                      paddingBottom: 2,
                      borderRadius: 5,
                      backgroundColor: p.goldSoft,
                      color: p.gold,
                    },
                    onClick: () => this.openSweepEditor(rule),
                  }),
                  new xb.UIButton({
                    label: '×',
                    ariaLabel: `Delete ${rule.label}`,
                    style: {
                      fontSize: 10,
                      paddingLeft: 5,
                      paddingRight: 5,
                      paddingTop: 1,
                      paddingBottom: 1,
                      borderRadius: 5,
                      backgroundColor: p.panelBg,
                      color: p.textMuted,
                    },
                    onClick: () => {
                      if (this.editingSweepId === rule.id) this.editingSweepId = null;
                      this.state.sweepRules = this.state.sweepRules.filter(
                        (r) => r.id !== rule.id,
                      );
                      saveState(this.state);
                      this.rebuildSweepsList();
                      soundFx.playTick(480);
                    },
                  }),
                ],
              }),
            ],
          }),
        ],
      });
      this.sweepsListPanel.add(row);
    });
  }

  private triggerSimulatedFxTick() {
    this.rates = simulateMicroFxTick(this.rates, 0.022);
    // Append new live spot point into active signals series
    CHART_ASSETS.forEach((asset) => {
      const sig = this.signals[asset];
      const nextSeries = [...sig.series.slice(1), this.rates[asset]];
      const last = nextSeries[nextSeries.length - 1];
      const first = nextSeries[0] || last;
      sig.series = nextSeries;
      sig.priceEur = last;
      sig.changePct = first > 0 ? Number((((last - first) / first) * 100).toFixed(2)) : 0;
    });
    this.refreshBalances();
    this.refreshQuote();
    this.refreshSwapUI();
    this.syncSignalsAndChart(false);
    this.checkPriceAlerts(false);

    if (this.state.autoSweepMasterEnabled) {
      this.runAutoSweeps(false, true);
    }
    this.rebuildSweepsList();
    soundFx.playTick(700);
    this.sweepStatusText.text = `FX tick: BTC €${Math.round(this.rates.BTC).toLocaleString('en-US')} · ETH €${Math.round(this.rates.ETH).toLocaleString('en-US')}`;
  }

  private setSweepsSubTab(tab: SweepsSubTab) {
    const p = this.p;
    this.sweepsSubTab = tab;
    this.autoSweepsSubPanel.visible = tab === 'sweeps';
    this.payrollSubPanel.visible = tab === 'payroll';
    (['sweeps', 'payroll'] as SweepsSubTab[]).forEach((t) => {
      const btn = this.sweepsSubTabBtns[t];
      const active = t === tab;
      btn.style.backgroundColor = active ? (t === 'payroll' ? p.gold : p.emerald) : p.panelBg;
      btn.style.color = active ? p.inverseText : p.textSecondary;
    });
  }

  private refreshSecurityUI() {
    const p = this.p;
    const spent = computeDailyOutgoingEur(this.state.history);
    const cap = Math.max(1000, this.state.dailyCapEur);
    const ratio = Math.min(1, spent / cap);
    this.dailyCapText.text = `${formatEur(spent)} / ${formatEur(cap)}`;
    this.dailyCapText.style.color = ratio >= 0.9 ? p.red : ratio >= 0.65 ? p.amber : p.gold;
    this.dailyCapProgress.value = ratio;
    this.dailyCapSlider.value = Math.min(50000, Math.max(1000, cap));

    const hasPin = Boolean(this.state.pinHash && this.state.pinSalt);
    if (!hasPin) {
      this.pinStatusText.text = 'Vault PIN: OFF';
      this.pinStatusText.style.color = p.textMuted;
      this.pinActionBtn.label = this.pinSetupOpen ? 'Close' : 'Set PIN';
      this.pinClearBtn.visible = false;
      this.pinSetupPanel.visible = this.pinSetupOpen;
    } else if (this.pinLocked) {
      this.pinStatusText.text = 'Vault PIN: LOCKED';
      this.pinStatusText.style.color = p.red;
      this.pinActionBtn.label = 'Locked';
      this.pinActionBtn.disabled = true;
      this.pinClearBtn.visible = false;
      this.pinSetupPanel.visible = false;
    } else {
      this.pinStatusText.text = 'Vault PIN: ARMED';
      this.pinStatusText.style.color = p.emerald;
      this.pinActionBtn.label = 'Lock Now';
      this.pinActionBtn.disabled = false;
      this.pinClearBtn.visible = true;
      this.pinSetupPanel.visible = false;
    }
    if (!hasPin) this.pinActionBtn.disabled = false;
  }

  private syncCenterModeVisibility() {
    const hasPin = Boolean(this.state.pinHash && this.state.pinSalt);
    const locked = this.pinLocked && hasPin;
    this.pinLockPanel.visible = locked;
    this.singlePayoutPanel.visible = !locked && !this.batchMode;
    this.batchPanel.visible = !locked && this.batchMode;
    this.batchToggleBtn.visible = !locked;
    this.batchToggleBtn.label = this.batchMode ? 'Single' : 'Batch CSV';
    this.batchToggleBtn.style.backgroundColor = this.batchMode ? this.p.cyan : this.p.panelBg;
    this.batchToggleBtn.style.color = this.batchMode ? this.p.inverseText : this.p.cyan;
  }

  private async saveNewVaultPin() {
    const pin = this.pinSetupValue.trim();
    if (!/^\d{4}$/.test(pin)) {
      soundFx.playError();
      this.setActionStatus('Vault PIN must be exactly 4 digits.', this.p.red);
      return;
    }
    const salt = generatePinSalt();
    const hash = await hashPinWithSalt(pin, salt);
    this.state.pinSalt = salt;
    this.state.pinHash = hash;
    this.pinSetupOpen = false;
    this.pinSetupValue = '';
    this.pinSetupInput.value = '';
    this.pinLocked = false;
    saveState(this.state);
    soundFx.playSettlement();
    this.refreshSecurityUI();
    this.syncCenterModeVisibility();
    this.setActionStatus('4-digit PIN saved (salted SHA-256). Use "Lock Now" to arm.', this.p.emerald);
  }

  private async unlockVaultWithPin() {
    if (!this.state.pinHash || !this.state.pinSalt) {
      this.pinLocked = false;
      this.syncCenterModeVisibility();
      this.refreshSecurityUI();
      return;
    }
    const attempt = this.pinUnlockValue.trim();
    if (!/^\d{4}$/.test(attempt)) {
      soundFx.playError();
      this.pinUnlockErrorText.text = 'Enter exactly 4 digits.';
      this.pinUnlockErrorText.style.color = this.p.red;
      return;
    }
    const hashed = await hashPinWithSalt(attempt, this.state.pinSalt);
    if (hashed !== this.state.pinHash) {
      soundFx.playError();
      this.pinUnlockValue = '';
      this.pinUnlockInput.value = '';
      this.pinUnlockErrorText.text = 'Incorrect PIN. Please try again.';
      this.pinUnlockErrorText.style.color = this.p.red;
      return;
    }
    this.pinLocked = false;
    this.pinUnlockValue = '';
    this.pinUnlockInput.value = '';
    soundFx.playSettlement();
    this.syncCenterModeVisibility();
    this.refreshSecurityUI();
    this.setActionStatus('Vault unlocked. Payouts and scheduled runs enabled.', this.p.emerald);
  }

  private ensureUnlocked(): boolean {
    if (this.pinLocked && this.state.pinHash && this.state.pinSalt) {
      soundFx.playError();
      this.setActionStatus('Vault is locked. Enter your 4-digit PIN first.', this.p.red);
      return false;
    }
    return true;
  }

  private checkDailyCap(amountEur: number, announce = true): boolean {
    const spent = computeDailyOutgoingEur(this.state.history);
    const cap = this.state.dailyCapEur;
    if (spent + amountEur > cap + 0.001) {
      if (announce) {
        const remaining = Math.max(0, cap - spent);
        soundFx.playError();
        this.setActionStatus(
          `Blocked by daily cap (${formatEur(remaining)} remaining of ${formatEur(cap)}).`,
          this.p.red,
        );
      }
      return false;
    }
    return true;
  }

  private triggerCsvFilePicker() {
    if (!this.csvFileInput) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.csv,text/csv';
      input.style.display = 'none';
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        if (file.size > MAX_CSV_BYTES) {
          soundFx.playError();
          this.setActionStatus('CSV rejected: file exceeds 256 KB safety limit.', this.p.red);
          return;
        }
        void file.text().then((text) => {
          this.batchSummary = parseBatchPayoutCsv(text);
          this.rebuildBatchPreview();
          soundFx.playTick(760);
          this.setActionStatus(
            `Parsed ${this.batchSummary.validCount} valid / ${this.batchSummary.invalidCount} invalid CSV rows.`,
            this.batchSummary.invalidCount > 0 ? this.p.amber : this.p.emerald,
          );
        });
      });
      document.body.appendChild(input);
      this.csvFileInput = input;
    }
    this.csvFileInput.click();
  }

  private rebuildBatchPreview() {
    const p = this.p;
    this.batchPreviewPanel.children.slice().forEach((c) => {
      this.batchPreviewPanel.remove(c);
    });
    const summary = this.batchSummary;
    if (!summary || summary.rows.length === 0) {
      this.batchSummaryText.text =
        'Upload a CSV (Recipient, IBAN, AmountEUR, BIC, Reference) or load the demo batch.';
      this.batchSummaryText.style.color = p.textSecondary;
      this.batchExecuteBtn.disabled = true;
      return;
    }

    const estFee = Number((summary.validCount * 0.15).toFixed(2));
    const truncNote = summary.truncated ? ' (capped at 50)' : '';
    this.batchSummaryText.text = `${summary.validCount} valid · ${summary.invalidCount} invalid · Total ${formatEur(summary.totalValidEur)} · Est. fee ${formatEur(estFee)}${truncNote}`;
    this.batchSummaryText.style.color = summary.validCount > 0 ? p.emerald : p.red;
    this.batchExecuteBtn.disabled = summary.validCount === 0;

    summary.rows.slice(0, 6).forEach((row) => {
      this.batchPreviewPanel.add(
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 6,
            padding: 6,
            borderRadius: 8,
            backgroundColor: p.panelInset,
            borderWidth: 1,
            borderColor: row.valid ? p.emerald : p.red,
          },
          children: [
            new xb.UIPanel({
              style: {flexDirection: 'column', gap: 1, flexGrow: 1},
              children: [
                new xb.UIText({
                  text: `#${row.rowNumber} ${row.recipient || '(Empty)'}`,
                  style: {fontSize: 10, fontWeight: 'bold', color: p.textPrimary},
                }),
                new xb.UIText({
                  text: row.valid
                    ? `${maskDestination(row.iban, 'iban')} · ${row.bic}`
                    : row.error || 'Invalid row',
                  style: {fontSize: 9, color: row.valid ? p.textSecondary : p.red},
                }),
              ],
            }),
            new xb.UIText({
              text: row.valid ? formatEur(row.amountEur) : 'SKIP',
              style: {
                fontSize: 10,
                fontWeight: 'bold',
                color: row.valid ? p.emerald : p.red,
              },
            }),
          ],
        }),
      );
    });
    if (summary.rows.length > 6) {
      this.batchPreviewPanel.add(
        new xb.UIText({
          text: `+ ${summary.rows.length - 6} more rows in queue`,
          style: {fontSize: 9, color: p.textMuted, textAlign: 'center'},
        }),
      );
    }
  }

  private executeBatchPayout() {
    if (!this.ensureUnlocked()) return;
    const summary = this.batchSummary;
    if (!summary || summary.validCount === 0) return;

    const validRows = summary.rows.filter((r) => r.valid);
    const totalGross = validRows.reduce((acc, r) => acc + r.amountEur, 0);
    if (!this.checkDailyCap(totalGross, true)) return;
    if (totalGross > this.state.balances.EUR) {
      soundFx.playError();
      this.setActionStatus(
        `Insufficient EUR balance for batch (${formatEur(totalGross)} needed).`,
        this.p.red,
      );
      return;
    }

    const now = Date.now();
    let lastRecord: TransferRecord | null = null;
    validRows.forEach((row, idx) => {
      const feeEur = Math.min(0.15, Number((row.amountEur * 0.0005).toFixed(2)));
      const netEur = Number(Math.max(0, row.amountEur - feeEur).toFixed(2));
      const cleanIban = row.iban.replace(/\s+/g, '');
      const rec: TransferRecord = {
        id: `tx-batch-${now}-${idx}`,
        timestamp: now,
        railId: 'batch_iban',
        railLabel: 'BATCH IBAN',
        recipient: row.recipient,
        destinationMasked: maskDestination(cleanIban, 'iban'),
        amountEur: row.amountEur,
        sourceAmount: row.amountEur,
        sourceAsset: 'EUR',
        feeEur,
        netEur,
        liveMode: this.state.liveMode,
        status: 'Batch',
        refCode: makeRefCode(),
        feeTierLabel: 'ECONOMY',
        bic: row.bic,
        bankName: row.bankName,
        remittanceRef: row.reference,
      };
      this.state.history.unshift(rec);
      lastRecord = rec;
    });

    this.state.balances.EUR = Math.max(
      0,
      Number((this.state.balances.EUR - totalGross).toFixed(2)),
    );
    this.state.history = this.state.history.slice(0, 40);
    this.batchSummary = null;
    saveState(this.state);

    this.vault.triggerSettlementBurst(this.p.cyan);
    soundFx.playSettlement();
    this.refreshBalances();
    this.refreshSecurityUI();
    this.rebuildBatchPreview();
    this.rebuildLedger();
    if (lastRecord) {
      this.showFloatingReceipt(lastRecord);
    }
    this.setActionStatus(
      `✓ Batch executed: ${validRows.length} IBAN payouts (${formatEur(totalGross)} total).`,
      this.p.emerald,
    );
  }

  private rebuildPayrollList() {
    const p = this.p;
    this.payrollEditorPanel.children.slice().forEach((c) => {
      this.payrollEditorPanel.remove(c);
    });
    this.payrollListPanel.children.slice().forEach((c) => {
      this.payrollListPanel.remove(c);
    });

    if (this.addScheduleOpen) {
      const freqRow = new xb.UIPanel({
        style: {width: '100%', flexDirection: 'row', gap: 4},
        children: SCHEDULE_FREQS.map((freq) => {
          const active = this.scheduleDraftFreq === freq;
          return new xb.UIButton({
            label: FREQUENCY_LABELS[freq],
            style: {
              flexGrow: 1,
              fontSize: 9,
              fontWeight: 'bold',
              paddingTop: 4,
              paddingBottom: 4,
              borderRadius: 6,
              backgroundColor: active ? p.gold : p.panelInset,
              color: active ? p.inverseText : p.textSecondary,
            },
            onClick: () => {
              this.scheduleDraftFreq = freq;
              this.rebuildPayrollList();
              soundFx.playTick(660);
            },
          });
        }),
      });

      this.payrollEditorPanel.add(
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 4,
            padding: 8,
            borderRadius: 9,
            backgroundColor: p.panelBg,
            borderWidth: 1,
            borderColor: p.gold,
          },
          children: [
            new xb.UIText({
              text: `NEW SCHEDULE FROM CURRENT PAYOUT (${formatEur(this.amountEur)})`,
              style: {fontSize: 9, fontWeight: 'bold', color: p.gold},
            }),
            new xb.UIText({
              text: `${this.recipientValue || 'Recipient'} → ${maskDestination(this.destinationValue, 'iban')}`,
              style: {fontSize: 9, color: p.textSecondary},
            }),
            freqRow,
            new xb.UIPanel({
              style: {width: '100%', flexDirection: 'row', gap: 5},
              children: [
                new xb.UIButton({
                  label: 'Save Schedule',
                  style: {
                    flexGrow: 1,
                    fontSize: 10,
                    fontWeight: 'bold',
                    paddingTop: 5,
                    paddingBottom: 5,
                    borderRadius: 7,
                    backgroundColor: p.emerald,
                    color: '#ffffff',
                  },
                  onClick: () => this.addScheduledPaymentFromCurrent(),
                }),
                new xb.UIButton({
                  label: 'Cancel',
                  style: {
                    fontSize: 10,
                    paddingLeft: 9,
                    paddingRight: 9,
                    paddingTop: 5,
                    paddingBottom: 5,
                    borderRadius: 7,
                    backgroundColor: p.panelInset,
                    color: p.textMuted,
                  },
                  onClick: () => {
                    this.addScheduleOpen = false;
                    this.rebuildPayrollList();
                  },
                }),
              ],
            }),
          ],
        }),
      );
    }

    if (this.state.scheduledPayments.length === 0) {
      this.payrollListPanel.add(
        new xb.UIText({
          text: 'No recurring IBAN schedules yet.',
          style: {fontSize: 10, color: p.textMuted, textAlign: 'center'},
        }),
      );
      return;
    }

    const now = Date.now();
    this.state.scheduledPayments.forEach((item) => {
      const due = item.enabled && item.nextDueAt <= now;
      const hrsLeft = Math.max(0, Math.round((item.nextDueAt - now) / (1000 * 60 * 60)));
      const dueLabel = due
        ? 'DUE NOW'
        : hrsLeft >= 48
          ? `in ${Math.round(hrsLeft / 24)}d`
          : `in ${hrsLeft}h`;

      const toggle = new xb.UIToggle({
        ariaLabel: `Toggle schedule ${item.label}`,
        checked: item.enabled,
        style: {':checked': {backgroundColor: p.emerald, color: '#ffffff'}},
        onChange: (checked) => {
          item.enabled = checked;
          saveState(this.state);
          this.rebuildPayrollList();
          soundFx.playTick(checked ? 720 : 480);
        },
      });

      this.payrollListPanel.add(
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 3,
            padding: 7,
            borderRadius: 9,
            backgroundColor: p.panelInset,
            borderWidth: 1,
            borderColor: due ? p.gold : p.panelBorder,
          },
          children: [
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
              children: [
                new xb.UIText({
                  text: `${item.label} · ${FREQUENCY_LABELS[item.frequency]}`,
                  style: {fontSize: 10, fontWeight: 'bold', color: p.textPrimary},
                }),
                toggle,
              ],
            }),
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
              children: [
                new xb.UIText({
                  text: `${formatEur(item.amountEur)} → ${maskDestination(item.iban, 'iban')} · ${dueLabel}`,
                  style: {fontSize: 9, color: due ? p.gold : p.textMuted},
                }),
                new xb.UIButton({
                  label: '×',
                  ariaLabel: `Delete schedule ${item.label}`,
                  style: {
                    fontSize: 10,
                    paddingLeft: 5,
                    paddingRight: 5,
                    paddingTop: 1,
                    paddingBottom: 1,
                    borderRadius: 5,
                    backgroundColor: p.panelBg,
                    color: p.textMuted,
                  },
                  onClick: () => {
                    this.state.scheduledPayments = this.state.scheduledPayments.filter(
                      (s) => s.id !== item.id,
                    );
                    saveState(this.state);
                    this.rebuildPayrollList();
                    soundFx.playTick(480);
                  },
                }),
              ],
            }),
          ],
        }),
      );
    });
  }

  private addScheduledPaymentFromCurrent() {
    const ibanCheck = validateIban(this.destinationValue);
    if (!ibanCheck.valid) {
      soundFx.playError();
      this.payrollStatusText.text = 'Enter a valid IBAN in the center card first.';
      this.payrollStatusText.style.color = this.p.red;
      return;
    }
    const bank = lookupBankByIban(ibanCheck.normalized);
    const bic = validateBic(this.bicOverride) ? this.bicOverride.toUpperCase() : bank.bic;
    const recipient = this.recipientValue.trim() || 'Scheduled Payee';
    const sched: ScheduledPayment = {
      id: `sched-${Date.now()}`,
      label: recipient.slice(0, 18),
      recipient,
      iban: ibanCheck.formatted,
      bic,
      amountEur: Number(this.amountEur.toFixed(2)),
      frequency: this.scheduleDraftFreq,
      remittanceRef: sanitizeReferenceText(this.remittanceValue || 'PAYROLL', 35),
      nextDueAt: Date.now() - 1000, // Ready for testing immediately
      enabled: true,
    };
    this.state.scheduledPayments = [sched, ...this.state.scheduledPayments].slice(0, 6);
    this.addScheduleOpen = false;
    saveState(this.state);
    this.rebuildPayrollList();
    soundFx.playTick(760);
    this.payrollStatusText.text = `Added ${FREQUENCY_LABELS[sched.frequency]} schedule: ${sched.label}.`;
    this.payrollStatusText.style.color = this.p.emerald;
  }

  private runDueSchedules(announce: boolean) {
    if (this.pinLocked && this.state.pinHash && this.state.pinSalt) {
      if (announce) this.ensureUnlocked();
      return;
    }
    const now = Date.now();
    let count = 0;
    let totalEur = 0;
    let lastRecord: TransferRecord | null = null;

    for (const sched of this.state.scheduledPayments) {
      if (!sched.enabled || sched.nextDueAt > now) continue;
      if (sched.amountEur > this.state.balances.EUR) continue;
      if (!this.checkDailyCap(sched.amountEur, announce)) continue;

      const feeEur = Math.min(0.15, Number((sched.amountEur * 0.0005).toFixed(2)));
      const netEur = Number(Math.max(0, sched.amountEur - feeEur).toFixed(2));
      const cleanIban = sched.iban.replace(/\s+/g, '');
      const bank = lookupBankByIban(cleanIban);

      this.state.balances.EUR = Math.max(
        0,
        Number((this.state.balances.EUR - sched.amountEur).toFixed(2)),
      );
      const rec: TransferRecord = {
        id: `tx-sched-${now}-${count}`,
        timestamp: now,
        railId: 'sepa_instant',
        railLabel: 'SCHEDULED IBAN',
        recipient: sched.recipient,
        destinationMasked: maskDestination(cleanIban, 'iban'),
        amountEur: sched.amountEur,
        sourceAmount: sched.amountEur,
        sourceAsset: 'EUR',
        feeEur,
        netEur,
        liveMode: this.state.liveMode,
        status: 'Scheduled',
        refCode: makeRefCode(),
        feeTierLabel: 'ECONOMY',
        bic: sched.bic || bank.bic,
        bankName: bank.bankName,
        remittanceRef: sched.remittanceRef,
      };
      sched.lastRunAt = now;
      sched.nextDueAt = advanceScheduleTimestamp(now, sched.frequency);
      this.state.history.unshift(rec);
      lastRecord = rec;
      count++;
      totalEur += netEur;
    }

    if (count > 0) {
      this.state.history = this.state.history.slice(0, 40);
      saveState(this.state);
      this.refreshBalances();
      this.refreshSecurityUI();
      this.rebuildPayrollList();
      this.rebuildLedger();
      this.vault.triggerSettlementBurst(this.p.gold);
      soundFx.playSettlement();
      if (lastRecord) this.showFloatingReceipt(lastRecord);
      const msg = `✓ Payroll run: ${count} due payout${count > 1 ? 's' : ''} (${formatEur(totalEur)} net).`;
      this.payrollStatusText.text = msg;
      this.payrollStatusText.style.color = this.p.emerald;
      this.setActionStatus(msg, this.p.emerald);
    } else if (announce) {
      soundFx.playTick(500);
      this.payrollStatusText.text = 'No enabled schedules are currently due.';
      this.payrollStatusText.style.color = this.p.amber;
    }
  }

  private runAutoSweeps(announce: boolean, fromFxTick: boolean) {
    if (this.pinLocked && this.state.pinHash && this.state.pinSalt) {
      if (announce) this.ensureUnlocked();
      return;
    }
    let executedCount = 0;
    let totalSweptEur = 0;
    let lastRecord: TransferRecord | null = null;
    const now = Date.now();

    this.state.sweepRules.forEach((rule) => {
      if (!rule.enabled) return;
      if (fromFxTick && !rule.autoTrigger) return;
      if (fromFxTick && rule.lastTriggeredAt && now - rule.lastTriggeredAt < AUTO_SWEEP_COOLDOWN_MS) {
        return;
      }

      const rate = this.rates[rule.sourceAsset];
      const balanceEur = this.state.balances[rule.sourceAsset] * rate;
      if (balanceEur <= rule.thresholdEur) return;

      const sweepEur = Number(((balanceEur - rule.thresholdEur) * (rule.sweepPercent / 100)).toFixed(2));
      if (sweepEur < 25) return;
      if (!this.checkDailyCap(sweepEur, announce)) return;

      const railId: RailId =
        rule.sourceAsset === 'BTC'
          ? 'btc_to_iban'
          : rule.sourceAsset === 'ETH'
            ? 'eth_to_iban'
            : 'usdc_to_iban';
      const rail = getRail(railId);
      const quote = computeQuote(rail, sweepEur, this.rates, 'economy', this.activeNetworkId);
      const available = this.state.balances[rule.sourceAsset];
      if (quote.sourceAmount > available) return;

      this.state.balances[rule.sourceAsset] = Math.max(
        0,
        Number((available - quote.sourceAmount).toFixed(6)),
      );
      const cleanIban = rule.targetIban.replace(/\s+/g, '');
      const bank = lookupBankByIban(cleanIban);

      const record: TransferRecord = {
        id: `tx-sweep-${now}-${executedCount}`,
        timestamp: now,
        railId,
        railLabel: rail.shortLabel,
        recipient: rule.targetRecipient,
        destinationMasked: maskDestination(cleanIban, 'iban'),
        amountEur: quote.amountEur,
        sourceAmount: quote.sourceAmount,
        sourceAsset: rule.sourceAsset,
        feeEur: quote.feeEur,
        netEur: quote.netEur,
        liveMode: this.state.liveMode,
        status: 'Swept',
        refCode: makeRefCode(),
        feeTierLabel: 'ECONOMY',
        bic: bank.bic,
        bankName: bank.bankName,
        isAutoSweep: true,
      };

      rule.lastTriggeredAt = now;
      this.state.history.unshift(record);
      lastRecord = record;
      executedCount++;
      totalSweptEur += quote.netEur;
    });

    if (executedCount > 0) {
      let taxReservedNote = '';
      if (this.state.taxReserveEnabled && totalSweptEur > 0) {
        const desiredTax = Number((totalSweptEur * (this.state.taxReservePct / 100)).toFixed(2));
        const actualTax = Math.min(this.state.balances.EUR, desiredTax);
        if (actualTax >= 1) {
          this.state.balances.EUR = Math.max(
            0,
            Number((this.state.balances.EUR - actualTax).toFixed(2)),
          );
          this.state.taxReserveEur = Number((this.state.taxReserveEur + actualTax).toFixed(2));
          taxReservedNote = ` · Tax +${formatEur(actualTax)}`;
        }
      }
      this.state.history = this.state.history.slice(0, 40);
      saveState(this.state);
      this.refreshBalances();
      this.refreshSecurityUI();
      this.refreshTreasuryAndAutomationUI();
      this.refreshSwapUI();
      this.ribbonChart.setBalances(this.state.balances, this.rates);
      this.rebuildSweepsList();
      this.rebuildLedger();
      this.vault.triggerSettlementBurst(this.p.emerald);
      soundFx.playSettlement();
      if (lastRecord) {
        this.showFloatingReceipt(lastRecord);
      }
      const prefix = fromFxTick ? 'Auto-FX Sweep' : 'Sweep';
      const msg = `✓ ${prefix}: ${executedCount} rule${executedCount > 1 ? 's' : ''} (${formatEur(totalSweptEur)} net → IBAN${taxReservedNote}).`;
      this.sweepStatusText.text = msg;
      this.sweepStatusText.style.color = this.p.emerald;
      this.setActionStatus(msg, this.p.emerald);
    } else if (announce) {
      soundFx.playTick(500);
      this.sweepStatusText.text =
        'No rules triggered yet (balances below excess threshold).';
      this.sweepStatusText.style.color = this.p.amber;
    }
  }

  private handleLiveModeToggle(live: boolean) {
    this.state.liveMode = live;
    saveState(this.state);
    this.cancelPendingAuth();
    soundFx.playModeSwitch(live);

    const rail = getRail(this.activeRailId);
    this.vault.setRailVisual(rail.beaconIndex, rail.accentColor, live);

    const color = live ? this.p.emerald : this.p.amber;
    this.centerModeBadge.text = live
      ? 'LIVE IBAN · ISO 20022 READY'
      : 'SANDBOX MODE';
    this.centerModeBadge.style.color = color;
    this.leftModeBadge.text = live ? 'IBAN LIVE' : 'SANDBOX';
    this.leftModeBadge.style.color = color;

    this.syncRailUI(false);
    this.setActionStatus(
      live
        ? 'Live IBAN mode ON: BIC, SHA-256 digest & 2FA code check required.'
        : 'Sandbox mode ON: instant simulated payouts.',
      color,
    );
  }

  private syncRailUI(autoSwapDestination: boolean) {
    const rail = getRail(this.activeRailId);
    this.railDropdown.value = rail.id;
    const isIban = rail.destinationType === 'iban';

    this.feeTierDropdown.visible = isIban;
    this.ibanDetailsPanel.visible = isIban;
    this.networkDropdown.visible = !isIban;

    const accent = isIban
      ? rail.accentColor
      : getCryptoNetwork(this.activeNetworkId).accentColor;
    this.vault.setRailVisual(rail.beaconIndex, accent, this.state.liveMode);

    if (isIban) {
      this.destLabelText.text = 'Beneficiary IBAN (ISO 13616)';
      this.destInput.placeholder = 'DE89 3704 0044 0532 0130 00';
      if (
        autoSwapDestination &&
        (this.destinationValue.startsWith('0x') ||
          this.destinationValue.startsWith('bc1'))
      ) {
        const savedIban = this.state.destinations.find((d) => d.type === 'iban');
        if (savedIban) {
          this.destinationValue = savedIban.address;
          this.recipientValue = savedIban.recipient;
          this.destInput.value = savedIban.address;
          this.recipientInput.value = savedIban.recipient;
        }
      }
      this.sendButton.label = this.state.liveMode
        ? this.t.authorizeLiveIban
        : this.t.sendToIban;
    } else {
      this.destLabelText.text = 'Linked Crypto Wallet (EVM / BTC)';
      this.destInput.placeholder = '0x71C7… or bc1q…';
      if (
        autoSwapDestination &&
        !this.destinationValue.startsWith('0x') &&
        !this.destinationValue.startsWith('bc1')
      ) {
        const matchWallet = this.state.linkedWallets[0];
        if (matchWallet) {
          this.destinationValue = matchWallet.address;
          this.recipientValue = matchWallet.label;
          this.activeNetworkId = matchWallet.networkId;
          this.networkDropdown.value = matchWallet.networkId;
          this.destInput.value = matchWallet.address;
          this.recipientInput.value = matchWallet.label;
        }
      }
      this.sendButton.label = this.t.instantCryptoPayout;
    }

    this.sendButton.style.backgroundColor = accent;
  }

  private refreshValidation() {
    const p = this.p;
    const rail = getRail(this.activeRailId);
    if (rail.destinationType === 'iban') {
      this.validation = validateIban(this.destinationValue);
      if (this.validation.valid) {
        const bank = lookupBankByIban(this.validation.normalized);
        this.detectedBankName = bank.bankName;
        if (!this.bicOverride || !validateBic(this.bicOverride)) {
          this.bicOverride = bank.bic;
          this.bicInput.value = bank.bic;
        }
        this.bankNameText.text = `${bank.bankName} · ${
          bank.sepaInstantReady ? 'SEPA Instant Ready' : 'SWIFT Low-Fee'
        }`;
        this.bankNameText.style.color = bank.sepaInstantReady ? p.emerald : p.gold;
      } else {
        this.bankNameText.text = 'Awaiting valid IBAN for BIC lookup…';
        this.bankNameText.style.color = p.textMuted;
      }
    } else {
      this.validation = validateCryptoWallet(this.destinationValue);
      if (
        this.validation.valid &&
        this.validation.countryCode === 'BTC' &&
        this.activeNetworkId !== 'bitcoin'
      ) {
        this.activeNetworkId = 'bitcoin';
        this.networkDropdown.value = 'bitcoin';
      } else if (
        this.validation.valid &&
        this.validation.countryCode === 'EVM' &&
        this.activeNetworkId === 'bitcoin'
      ) {
        this.activeNetworkId = 'base';
        this.networkDropdown.value = 'base';
      }
    }

    this.destStatusText.text = this.validation.valid
      ? `✓ ${this.validation.message}`
      : `! ${this.validation.message}`;
    this.destStatusText.style.color = this.validation.valid
      ? p.emerald
      : this.destinationValue.trim()
        ? p.amber
        : p.textMuted;
  }

  private toggleLocale() {
    this.state.locale = this.state.locale === 'en' ? 'nl' : 'en';
    saveState(this.state);
    soundFx.playTick(720);
    this.rebuildSpatialCardsPreservingState();
    this.setActionStatus(
      this.state.locale === 'nl'
        ? 'Taal gewijzigd naar Nederlands (NL).'
        : 'Language switched to English (EN).',
      this.p.indigo,
    );
  }

  private convertTreasury(
    direction: 'eur_to_usd' | 'eur_to_gbp' | 'usd_to_eur' | 'gbp_to_eur',
  ) {
    if (this.pinLocked) {
      this.ensureUnlocked();
      return;
    }
    const eurChunk = 500;
    if (direction === 'eur_to_usd') {
      if (this.state.balances.EUR < eurChunk) {
        soundFx.playError();
        this.setActionStatus('Insufficient EUR balance for €500 → USD conversion.', this.p.red);
        return;
      }
      const gained = Number((eurChunk * this.rates.eurToUsd).toFixed(2));
      this.state.balances.EUR = Number((this.state.balances.EUR - eurChunk).toFixed(2));
      this.state.treasuryBalances.USD = Number((this.state.treasuryBalances.USD + gained).toFixed(2));
      this.setActionStatus(`✓ Converted €500 → ${formatFiat(gained, 'USD')}.`, this.p.cyan);
    } else if (direction === 'eur_to_gbp') {
      if (this.state.balances.EUR < eurChunk) {
        soundFx.playError();
        this.setActionStatus('Insufficient EUR balance for €500 → GBP conversion.', this.p.red);
        return;
      }
      const gained = Number((eurChunk * this.rates.eurToGbp).toFixed(2));
      this.state.balances.EUR = Number((this.state.balances.EUR - eurChunk).toFixed(2));
      this.state.treasuryBalances.GBP = Number((this.state.treasuryBalances.GBP + gained).toFixed(2));
      this.setActionStatus(`✓ Converted €500 → ${formatFiat(gained, 'GBP')}.`, this.p.indigo);
    } else if (direction === 'usd_to_eur') {
      const amtUsd = Math.min(this.state.treasuryBalances.USD, 500);
      if (amtUsd < 10) {
        soundFx.playError();
        this.setActionStatus('Insufficient USD treasury balance.', this.p.amber);
        return;
      }
      const gainedEur = Number((amtUsd / this.rates.eurToUsd).toFixed(2));
      this.state.treasuryBalances.USD = Number((this.state.treasuryBalances.USD - amtUsd).toFixed(2));
      this.state.balances.EUR = Number((this.state.balances.EUR + gainedEur).toFixed(2));
      this.setActionStatus(`✓ Converted ${formatFiat(amtUsd, 'USD')} → ${formatEur(gainedEur)}.`, this.p.emerald);
    } else {
      const amtGbp = Math.min(this.state.treasuryBalances.GBP, 500);
      if (amtGbp < 10) {
        soundFx.playError();
        this.setActionStatus('Insufficient GBP treasury balance.', this.p.amber);
        return;
      }
      const gainedEur = Number((amtGbp / this.rates.eurToGbp).toFixed(2));
      this.state.treasuryBalances.GBP = Number((this.state.treasuryBalances.GBP - amtGbp).toFixed(2));
      this.state.balances.EUR = Number((this.state.balances.EUR + gainedEur).toFixed(2));
      this.setActionStatus(`✓ Converted ${formatFiat(amtGbp, 'GBP')} → ${formatEur(gainedEur)}.`, this.p.emerald);
    }
    saveState(this.state);
    soundFx.playSettlement();
    this.refreshBalances();
    this.refreshTreasuryAndAutomationUI();
  }

  private refreshPayoutCurrencyUI() {
    const p = this.p;
    PAYOUT_CURRENCIES.forEach((curr) => {
      const btn = this.payoutCurrencyBtns[curr];
      if (!btn) return;
      const active = curr === this.activePayoutCurrency;
      btn.style.backgroundColor = active ? p.emerald : p.panelBg;
      btn.style.color = active ? p.inverseText : p.textSecondary;
    });
  }

  private refreshTreasuryAndAutomationUI() {
    if (this.treasuryUsdText) {
      this.treasuryUsdText.text = formatFiat(this.state.treasuryBalances.USD, 'USD');
    }
    if (this.treasuryGbpText) {
      this.treasuryGbpText.text = formatFiat(this.state.treasuryBalances.GBP, 'GBP');
    }
    if (this.treasuryFxText) {
      this.treasuryFxText.text = `1€ = $${this.rates.eurToUsd.toFixed(2)} · £${this.rates.eurToGbp.toFixed(2)}`;
    }
    if (this.taxReserveText) {
      this.taxReserveText.text = `Reserved: ${formatEur(this.state.taxReserveEur)}`;
    }
    if (this.taxReservePctLabel) {
      this.taxReservePctLabel.text = `Tax Split: ${this.state.taxReservePct}%`;
    }
    if (this.autoRebalancePresetBtn) {
      const preset =
        REBALANCE_PRESETS.find((r) => r.id === this.state.autoRebalancePresetId) ??
        REBALANCE_PRESETS[0];
      this.autoRebalancePresetBtn.label = preset.label;
    }
    if (this.autoRebalanceStatusText) {
      if (!this.state.autoRebalanceEnabled) {
        this.autoRebalanceStatusText.text = 'Auto-rebalance off';
      } else if (this.state.lastAutoRebalanceAt) {
        this.autoRebalanceStatusText.text = `Active · Last run ${formatTimeAgo(this.state.lastAutoRebalanceAt)}`;
      } else {
        this.autoRebalanceStatusText.text = 'Active · Scheduled check ready';
      }
    }
  }

  private splitTaxReserve(baseEur: number) {
    if (this.pinLocked) {
      this.ensureUnlocked();
      return;
    }
    const desired = Number((baseEur * (this.state.taxReservePct / 100)).toFixed(2));
    const amt = Math.min(this.state.balances.EUR, desired);
    if (amt < 1) {
      soundFx.playError();
      this.setActionStatus('Insufficient EUR balance to fund tax reserve.', this.p.amber);
      return;
    }
    this.state.balances.EUR = Number((this.state.balances.EUR - amt).toFixed(2));
    this.state.taxReserveEur = Number((this.state.taxReserveEur + amt).toFixed(2));
    const record: TransferRecord = {
      id: `tx-tax-${Date.now()}`,
      timestamp: Date.now(),
      railId: 'rebalance',
      railLabel: 'TAX RESERVE',
      recipient: `Tax Vault (${this.state.taxReservePct}%)`,
      destinationMasked: 'EUR Reserve Pocket',
      amountEur: amt,
      sourceAmount: amt,
      sourceAsset: 'EUR',
      feeEur: 0,
      netEur: amt,
      liveMode: this.state.liveMode,
      status: 'TaxReserve',
      refCode: makeRefCode(),
    };
    this.state.history.unshift(record);
    this.state.history = this.state.history.slice(0, 40);
    saveState(this.state);
    soundFx.playSettlement();
    this.refreshBalances();
    this.rebuildLedger();
    this.setActionStatus(`✓ Reserved ${formatEur(amt)} (${this.state.taxReservePct}%) to Tax Reserve.`, this.p.gold);
  }

  private releaseTaxReserve() {
    if (this.pinLocked) {
      this.ensureUnlocked();
      return;
    }
    if (this.state.taxReserveEur < 1) {
      soundFx.playTick(500);
      this.setActionStatus('Tax reserve is currently empty.', this.p.textMuted);
      return;
    }
    const amt = this.state.taxReserveEur;
    this.state.balances.EUR = Number((this.state.balances.EUR + amt).toFixed(2));
    this.state.taxReserveEur = 0;
    saveState(this.state);
    soundFx.playTick(740);
    this.refreshBalances();
    this.setActionStatus(`✓ Released ${formatEur(amt)} back to EUR vault.`, this.p.emerald);
  }

  private runScheduledAutoRebalance(announce: boolean) {
    if (this.pinLocked && this.state.pinHash && this.state.pinSalt) {
      if (announce) this.ensureUnlocked();
      return;
    }
    const preset =
      REBALANCE_PRESETS.find((r) => r.id === this.state.autoRebalancePresetId) ??
      REBALANCE_PRESETS[0];
    const plan = computeRebalancePlan(this.state.balances, this.rates, preset.weights);
    if (plan.turnoverEur < 50) {
      if (announce) {
        soundFx.playTick(520);
        this.setActionStatus(`Auto-rebalance (${preset.label}): already aligned.`, this.p.amber);
      }
      return;
    }
    this.activeRebalanceId = preset.id;
    this.state.lastAutoRebalanceAt = Date.now();
    this.executeRebalance();
    this.refreshTreasuryAndAutomationUI();
  }

  private refreshBalances() {
    const p = this.p;
    this.totalBalanceText.text = formatEur(
      totalTreasuryEur(this.state.balances, this.state.treasuryBalances, this.rates),
    );
    this.assetBalanceTexts.EUR.text = formatEur(this.state.balances.EUR);
    this.assetBalanceTexts.USDC.text = this.state.balances.USDC.toLocaleString(
      'en-US',
      {minimumFractionDigits: 2, maximumFractionDigits: 2},
    );
    this.assetBalanceTexts.BTC.text = this.state.balances.BTC.toFixed(4);
    this.assetBalanceTexts.ETH.text = this.state.balances.ETH.toFixed(3);

    this.fxSourceText.text = this.rates.source;
    this.fxSourceText.style.color =
      this.rates.source === 'CoinGecko Live' ? p.emerald : p.amber;
    this.fxBtcText.text = `BTC €${Math.round(this.rates.BTC).toLocaleString('en-US')}`;
    this.fxEthText.text = `ETH €${Math.round(this.rates.ETH).toLocaleString('en-US')}`;
    this.fxUsdcText.text = `USDC €${this.rates.USDC.toFixed(3)}`;

    this.ribbonChart.setBalances(this.state.balances, this.rates);
    this.refreshAllocationBars();
    this.refreshTreasuryAndAutomationUI();
    if (this.signalsSubTab === 'montecarlo') {
      this.runMonteCarlo(false);
    }
  }

  private refreshQuote() {
    const rail = getRail(this.activeRailId);
    const quote = computeQuote(
      rail,
      this.amountEur,
      this.rates,
      this.activeFeeTierId,
      this.activeNetworkId,
    );

    this.amountDisplayText.text = formatEur(quote.amountEur);
    const debitStr = formatAssetAmount(quote.sourceAmount, quote.sourceAsset);
    this.quoteRateText.text =
      quote.sourceAsset === 'EUR'
        ? `${debitStr} · 1:1 Par`
        : `${debitStr} (€${quote.rateEurPerUnit.toLocaleString('en-US', {
            maximumFractionDigits: 3,
          })})`;

    const feePct = (quote.effectiveFeePercent * 100).toFixed(2);
    if (rail.destinationType === 'iban') {
      const tier = getFeeTier(this.activeFeeTierId);
      this.quoteFeeText.text = `${formatEur(quote.feeEur)} (${tier.shortLabel} · ${feePct}%)`;
    } else {
      const net = getCryptoNetwork(this.activeNetworkId);
      this.quoteFeeText.text = `${formatEur(quote.feeEur)} (incl. €${net.estimatedFeeEur.toFixed(2)} gas)`;
    }

    this.quoteEtaText.text = quote.etaLabel;
    if (rail.targetCurrency === 'EUR') {
      const mult =
        this.activePayoutCurrency === 'USD'
          ? this.rates.eurToUsd
          : this.activePayoutCurrency === 'GBP'
            ? this.rates.eurToGbp
            : 1;
      this.quoteReceiveText.text = formatFiat(quote.netEur * mult, this.activePayoutCurrency);
    } else {
      this.quoteReceiveText.text = formatAssetAmount(quote.netEur / this.rates.USDC, 'USDC');
    }
    this.quoteSavingsText.text = `Est. savings vs legacy bank wire: ${formatEur(quote.savingsEur)}`;
  }

  private async handleConnectWallet() {
    this.connectWalletBtn.disabled = true;
    this.walletStatusText.text = 'Checking browser wallet provider…';
    const result = await connectBrowserWallet();
    this.connectWalletBtn.disabled = false;

    if (result.ok && result.wallet) {
      this.upsertLinkedWallet(result.wallet);
      this.loadWalletForInstantPayout(result.wallet);
      soundFx.playSettlement();
      this.walletStatusText.text = result.message;
      this.walletStatusText.style.color = this.p.emerald;
    } else {
      soundFx.playTick(440);
      this.walletStatusText.text = result.message;
      this.walletStatusText.style.color = this.p.amber;
    }
  }

  private handleAddDemoWallet() {
    const netId: CryptoNetworkId =
      this.activeNetworkId === 'bitcoin' ? 'base' : this.activeNetworkId;
    const wallet = createWatchOnlyDemoWallet(netId);
    this.upsertLinkedWallet(wallet);
    this.loadWalletForInstantPayout(wallet);
    soundFx.playTick(760);
    this.walletStatusText.text = `Linked watch-only demo wallet (${getCryptoNetwork(netId).shortName}).`;
    this.walletStatusText.style.color = this.p.cyan;
  }

  private upsertLinkedWallet(wallet: LinkedWallet) {
    this.state.linkedWallets = [
      wallet,
      ...this.state.linkedWallets.filter(
        (w) => w.address.toLowerCase() !== wallet.address.toLowerCase(),
      ),
    ].slice(0, 3);
    saveState(this.state);
    this.rebuildWalletsList();
  }

  private loadWalletForInstantPayout(wallet: LinkedWallet) {
    this.activeRailId = 'crypto_wallet';
    this.activeNetworkId = wallet.networkId;
    this.networkDropdown.value = wallet.networkId;
    this.destinationValue = wallet.address;
    this.recipientValue = wallet.label;
    this.destInput.value = wallet.address;
    this.recipientInput.value = wallet.label;
    this.cancelPendingAuth();
    this.syncRailUI(false);
    this.refreshValidation();
    this.refreshQuote();
    const net = getCryptoNetwork(wallet.networkId);
    this.setActionStatus(
      `Ready for instant payout → ${wallet.label} (${net.shortName})`,
      this.p.cyan,
    );
  }

  private rebuildWalletsList() {
    const p = this.p;
    this.walletsListPanel.children.slice().forEach((c) => {
      this.walletsListPanel.remove(c);
    });

    this.state.linkedWallets.forEach((wallet) => {
      const net = getCryptoNetwork(wallet.networkId);
      const row = new xb.UIPanel({
        style: {
          width: '100%',
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: 7,
          gap: 5,
          borderRadius: 9,
          backgroundColor: p.panelInset,
          borderWidth: 1,
          borderColor: p.panelBorder,
        },
        children: [
          new xb.UIPanel({
            style: {flexDirection: 'column', gap: 1, flexGrow: 1},
            children: [
              new xb.UIText({
                text: wallet.label,
                style: {fontSize: 11, fontWeight: 'bold', color: p.textPrimary},
              }),
              new xb.UIText({
                text: `${net.shortName} · ${maskDestination(wallet.address, 'wallet')}`,
                style: {fontSize: 9, color: net.accentColor},
              }),
            ],
          }),
          new xb.UIButton({
            label: 'Send',
            style: {
              fontSize: 10,
              fontWeight: 'bold',
              paddingLeft: 8,
              paddingRight: 8,
              paddingTop: 4,
              paddingBottom: 4,
              borderRadius: 7,
              backgroundColor: p.cyanSoft,
              color: p.cyan,
            },
            onClick: () => {
              soundFx.playTick(720);
              this.loadWalletForInstantPayout(wallet);
            },
          }),
          new xb.UIButton({
            label: '×',
            ariaLabel: `Unlink ${wallet.label}`,
            style: {
              fontSize: 11,
              paddingLeft: 6,
              paddingRight: 6,
              paddingTop: 3,
              paddingBottom: 3,
              borderRadius: 7,
              backgroundColor: p.panelBg,
              color: p.textMuted,
            },
            onClick: () => {
              this.state.linkedWallets = this.state.linkedWallets.filter(
                (w) => w.id !== wallet.id,
              );
              saveState(this.state);
              this.rebuildWalletsList();
              soundFx.playTick(480);
            },
          }),
        ],
      });
      this.walletsListPanel.add(row);
    });
  }

  private rebuildSavedIbans() {
    const p = this.p;
    this.ibansListPanel.children.slice().forEach((c) => {
      this.ibansListPanel.remove(c);
    });

    const ibans = this.state.destinations.filter((d) => d.type === 'iban');
    ibans.slice(0, 3).forEach((dest) => {
      const bank = lookupBankByIban(dest.address);
      const row = new xb.UIPanel({
        style: {
          width: '100%',
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 5,
          padding: 7,
          borderRadius: 9,
          backgroundColor: p.panelInset,
          borderWidth: 1,
          borderColor: p.panelBorder,
        },
        children: [
          new xb.UIPanel({
            style: {flexDirection: 'column', gap: 1, flexGrow: 1},
            children: [
              new xb.UIText({
                text: dest.label,
                style: {fontSize: 11, fontWeight: 'bold', color: p.textPrimary},
              }),
              new xb.UIText({
                text: `${maskDestination(dest.address, 'iban')} · ${dest.bic || bank.bic}`,
                style: {fontSize: 9, color: p.emerald},
              }),
            ],
          }),
          new xb.UIButton({
            label: 'Use',
            style: {
              fontSize: 10,
              fontWeight: 'bold',
              paddingLeft: 8,
              paddingRight: 8,
              paddingTop: 4,
              paddingBottom: 4,
              borderRadius: 7,
              backgroundColor: p.emeraldSoft,
              color: p.emerald,
            },
            onClick: () => {
              this.activeRailId =
                dest.defaultRail === 'crypto_wallet' ||
                dest.defaultRail === 'crypto_swap' ||
                dest.defaultRail === 'rebalance'
                  ? 'sepa_instant'
                  : dest.defaultRail;
              this.destinationValue = dest.address;
              this.recipientValue = dest.recipient;
              this.bicOverride = dest.bic || bank.bic;
              this.destInput.value = dest.address;
              this.recipientInput.value = dest.recipient;
              this.bicInput.value = this.bicOverride;
              this.cancelPendingAuth();
              soundFx.playTick(720);
              this.syncRailUI(false);
              this.refreshValidation();
              this.refreshQuote();
              this.setActionStatus(`Loaded IBAN: ${dest.label}`, p.emerald);
            },
          }),
        ],
      });
      this.ibansListPanel.add(row);
    });
  }

  private saveCurrentDestination() {
    this.refreshValidation();
    const rail = getRail(this.activeRailId);

    if (rail.destinationType === 'wallet') {
      const check = validateCryptoWallet(this.destinationValue);
      if (!check.valid) {
        soundFx.playError();
        this.setActionStatus('Enter a valid 0x… or bc1… wallet address first.', this.p.red);
        return;
      }
      const wallet: LinkedWallet = {
        id: `wal-${Date.now()}`,
        label: (this.recipientValue.trim() || 'Linked Wallet').slice(0, 22),
        address: check.normalized,
        networkId:
          check.countryCode === 'BTC'
            ? 'bitcoin'
            : this.activeNetworkId === 'bitcoin'
              ? 'base'
              : this.activeNetworkId,
        connectionType: 'verified',
        verifiedAt: Date.now(),
      };
      this.upsertLinkedWallet(wallet);
      this.setLeftTab('dest');
      soundFx.playTick(760);
      this.setActionStatus(`Linked wallet "${wallet.label}".`, this.p.cyan);
      return;
    }

    const ibanCheck = validateIban(this.destinationValue);
    if (!ibanCheck.valid) {
      soundFx.playError();
      this.setActionStatus('Enter a valid ISO 13616 IBAN before saving.', this.p.red);
      return;
    }
    const bank = lookupBankByIban(ibanCheck.normalized);
    const label = (
      this.recipientValue.trim() || `${ibanCheck.countryCode} Beneficiary`
    ).slice(0, 22);
    const newDest = {
      id: `dest-${Date.now()}`,
      label,
      type: 'iban' as const,
      address: ibanCheck.formatted,
      recipient: this.recipientValue.trim() || label,
      defaultRail: rail.id,
      countryOrNetwork: `${ibanCheck.countryName} · SEPA`,
      bic: validateBic(this.bicOverride) ? this.bicOverride.toUpperCase() : bank.bic,
    };
    this.state.destinations = [
      newDest,
      ...this.state.destinations.filter(
        (d) =>
          d.address.replace(/\s+/g, '').toUpperCase() !== ibanCheck.normalized,
      ),
    ].slice(0, 5);
    saveState(this.state);
    this.rebuildSavedIbans();
    this.setLeftTab('dest');
    soundFx.playTick(760);
    this.setActionStatus(`Saved IBAN "${newDest.label}".`, this.p.emerald);
  }

  private cancelPendingAuth() {
    this.pendingAuth = null;
    this.authCodeInputValue = '';
    this.authCodeInput.value = '';
    this.authPanel.visible = false;
  }

  private async handlePrimarySendClick() {
    if (this.settling) return;
    if (!this.ensureUnlocked()) return;
    this.refreshValidation();
    const rail = getRail(this.activeRailId);
    const quote = computeQuote(
      rail,
      this.amountEur,
      this.rates,
      this.activeFeeTierId,
      this.activeNetworkId,
    );

    if (!this.validation.valid) {
      soundFx.playError();
      this.setActionStatus(this.validation.message, this.p.red);
      return;
    }

    if (!this.recipientValue.trim()) {
      soundFx.playError();
      this.setActionStatus('Enter a recipient name for compliance records.', this.p.red);
      return;
    }

    if (!this.checkDailyCap(quote.amountEur, true)) return;

    const available = this.state.balances[rail.sourceAsset];
    if (quote.sourceAmount > available) {
      soundFx.playError();
      this.setActionStatus(
        `Insufficient ${rail.sourceAsset} balance (${formatAssetAmount(available, rail.sourceAsset)} available).`,
        this.p.red,
      );
      return;
    }

    if (rail.destinationType === 'iban' && this.state.liveMode) {
      const bic = (this.bicOverride || '').trim().toUpperCase();
      if (!validateBic(bic)) {
        soundFx.playError();
        this.setActionStatus(
          'Invalid BIC/SWIFT code (requires 8 or 11 chars, ISO 9362).',
          this.p.red,
        );
        return;
      }
      const bank = lookupBankByIban(this.validation.normalized);
      const refClean = sanitizeReferenceText(this.remittanceValue || makeRefCode(), 35);
      const refId = makeRefCode();
      const xml = buildIso20022Xml({
        msgId: `NPXMSG-${Date.now()}`,
        endToEndId: refId,
        debtorName: 'NeuralPay XR Vault',
        debtorIban: VAULT_DEBTOR_IBAN,
        creditorName: this.recipientValue.trim(),
        creditorIban: this.validation.normalized,
        creditorBic: bic,
        amountEur: quote.netEur,
        remittanceInfo: refClean,
        executionDateIso: new Date().toISOString().slice(0, 10),
        serviceLevel: this.activeFeeTierId === 'priority' ? 'URGP' : 'SEPA',
      });
      const hash = await sha256ShortHex(xml);
      const code = generateAuthCode();

      this.pendingAuth = {
        code,
        hash,
        bic,
        bankName: bank.bankName,
        remittanceRef: refClean,
        xml,
      };
      this.authSummaryText.text = `Verify ${formatEur(quote.netEur)} → ${maskDestination(this.validation.normalized, 'iban')} (${bic})`;
      this.authHashText.text = `Integrity SHA-256: ${hash}`;
      this.authChallengeText.text = `Local 2FA Challenge Code: ${code}`;
      this.authCodeInputValue = '';
      this.authCodeInput.value = '';
      this.authPanel.visible = true;
      soundFx.playTick(780);
      this.setActionStatus('Enter the 6-digit code above to authorize this Live IBAN transfer.', this.p.gold);
      return;
    }

    this.startSettlement(null);
  }

  private confirmLiveAuthorization() {
    if (!this.pendingAuth) return;
    if (this.authCodeInputValue.trim() !== this.pendingAuth.code) {
      soundFx.playError();
      this.setActionStatus('Authorization code mismatch. Check the 6-digit code shown.', this.p.red);
      return;
    }
    const approved = this.pendingAuth;
    this.cancelPendingAuth();
    this.startSettlement(approved);
  }

  private startSettlement(auth: PendingAuth | null) {
    const rail = getRail(this.activeRailId);
    const quote = computeQuote(
      rail,
      this.amountEur,
      this.rates,
      this.activeFeeTierId,
      this.activeNetworkId,
    );
    const burstColor =
      rail.destinationType === 'wallet'
        ? getCryptoNetwork(this.activeNetworkId).accentColor
        : rail.accentColor;

    this.pendingSettledAuth = auth;
    this.settling = true;
    this.settleElapsed = 0;
    this.settleProgress.value = 0.1;
    this.sendButton.disabled = true;
    this.vault.triggerSettlementBurst(burstColor);
    soundFx.playTick(840);
    this.setActionStatus(
      `Routing ${formatEur(quote.netEur)} via ${
        rail.destinationType === 'wallet'
          ? getCryptoNetwork(this.activeNetworkId).shortName
          : rail.shortLabel
      }…`,
      this.p.cyan,
    );
  }

  private finishSettlement() {
    const rail = getRail(this.activeRailId);
    const quote = computeQuote(
      rail,
      this.amountEur,
      this.rates,
      this.activeFeeTierId,
      this.activeNetworkId,
    );
    const auth = this.pendingSettledAuth;
    this.pendingSettledAuth = null;

    this.state.balances[rail.sourceAsset] = Math.max(
      0,
      Number((this.state.balances[rail.sourceAsset] - quote.sourceAmount).toFixed(6)),
    );

    const refCode = makeRefCode();
    const record: TransferRecord = {
      id: `tx-${Date.now()}`,
      timestamp: Date.now(),
      railId: rail.id,
      railLabel: rail.shortLabel,
      recipient: this.recipientValue.trim(),
      destinationMasked: maskDestination(
        this.validation.normalized || this.destinationValue,
        rail.destinationType,
      ),
      amountEur: quote.amountEur,
      sourceAmount: quote.sourceAmount,
      sourceAsset: quote.sourceAsset,
      feeEur: quote.feeEur,
      netEur: quote.netEur,
      liveMode: this.state.liveMode,
      status: auth ? 'Authorized' : 'Settled',
      refCode,
      feeTierLabel:
        rail.destinationType === 'iban'
          ? getFeeTier(this.activeFeeTierId).shortLabel
          : undefined,
      bic: auth?.bic ?? (rail.destinationType === 'iban' ? this.bicOverride : undefined),
      bankName:
        auth?.bankName ??
        (rail.destinationType === 'iban' ? this.detectedBankName : undefined),
      remittanceRef: auth?.remittanceRef,
      networkLabel:
        rail.destinationType === 'wallet'
          ? getCryptoNetwork(this.activeNetworkId).shortName
          : undefined,
      targetCurrency: rail.targetCurrency === 'EUR' ? this.activePayoutCurrency : undefined,
      integrityHash: auth?.hash,
      isoXmlPayload: auth?.xml,
    };

    this.state.history.unshift(record);
    this.state.history = this.state.history.slice(0, 40);
    saveState(this.state);

    this.settling = false;
    this.settleProgress.value = 1;
    this.sendButton.disabled = false;
    soundFx.playSettlement();
    this.refreshBalances();
    this.refreshSecurityUI();
    this.refreshSwapUI();
    this.rebuildSweepsList();
    this.rebuildLedger();
    this.showFloatingReceipt(record);
    this.setActionStatus(
      `✓ ${record.status}: ${record.refCode} · ${formatEur(record.netEur)} → ${record.destinationMasked}`,
      this.p.emerald,
    );
  }

  private getFilteredHistory(): TransferRecord[] {
    switch (this.activeLedgerFilter) {
      case 'iban':
        return this.state.history.filter(
          (tx) =>
            tx.railId !== 'crypto_wallet' &&
            tx.railId !== 'crypto_swap' &&
            tx.railId !== 'rebalance',
        );
      case 'crypto':
        return this.state.history.filter((tx) => tx.railId === 'crypto_wallet');
      case 'authorized':
        return this.state.history.filter((tx) => tx.status === 'Authorized');
      case 'sweep':
        return this.state.history.filter(
          (tx) => Boolean(tx.isAutoSweep) || tx.status === 'Swept',
        );
      case 'payroll':
        return this.state.history.filter(
          (tx) =>
            tx.status === 'Scheduled' ||
            tx.status === 'Batch' ||
            tx.railId === 'batch_iban',
        );
      case 'swap':
        return this.state.history.filter(
          (tx) =>
            tx.railId === 'crypto_swap' ||
            tx.railId === 'rebalance' ||
            tx.status === 'Swapped' ||
            tx.status === 'Rebalanced',
        );
      default:
        return this.state.history;
    }
  }

  private exportLedgerCsv() {
    const rows = this.getFilteredHistory();
    if (rows.length === 0) {
      soundFx.playError();
      this.setActionStatus('No ledger rows match the current filter.', this.p.amber);
      return;
    }
    const csv = buildLedgerCsv(rows);
    downloadTextFile(
      `neuralpay-ledger-${this.activeLedgerFilter}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
    soundFx.playTick(780);
    this.setActionStatus(`Exported ${rows.length} receipts to CSV.`, this.p.gold);
  }

  private exportLatestIsoXml() {
    const latestIban = this.getFilteredHistory().find(
      (tx) =>
        tx.railId !== 'crypto_wallet' &&
        tx.railId !== 'crypto_swap' &&
        tx.railId !== 'rebalance',
    );
    if (!latestIban) {
      soundFx.playError();
      this.setActionStatus('No IBAN transfer in filtered ledger to export.', this.p.amber);
      return;
    }

    const xml =
      latestIban.isoXmlPayload ||
      buildIso20022Xml({
        msgId: `NPXMSG-${latestIban.refCode}`,
        endToEndId: latestIban.refCode,
        debtorName: 'NeuralPay XR Vault',
        debtorIban: VAULT_DEBTOR_IBAN,
        creditorName: latestIban.recipient,
        creditorIban: this.validation.valid
          ? this.validation.normalized
          : 'DE89370400440532013000',
        creditorBic: latestIban.bic || 'COBADEFFXXX',
        amountEur: latestIban.netEur,
        remittanceInfo: latestIban.remittanceRef || latestIban.refCode,
        executionDateIso: new Date(latestIban.timestamp).toISOString().slice(0, 10),
        serviceLevel: 'SEPA',
      });

    downloadTextFile(`pain.001-${latestIban.refCode}.xml`, xml, 'application/xml');
    soundFx.playTick(780);
    this.setActionStatus(`Exported ISO 20022 XML (${latestIban.refCode}).`, this.p.emerald);
  }

  private rebuildLedger() {
    const p = this.p;
    const filtered = this.getFilteredHistory();
    this.ledgerCountText.text = `${filtered.length}/${this.state.history.length} shown`;
    this.ledgerScroll.children.slice().forEach((child) => {
      this.ledgerScroll.remove(child);
    });

    if (filtered.length === 0) {
      this.ledgerScroll.add(
        new xb.UIText({
          text: 'No payouts match this filter yet.',
          style: {
            fontSize: 12,
            color: p.textMuted,
            textAlign: 'center',
            paddingTop: 24,
          },
        }),
      );
      return;
    }

    filtered.slice(0, 24).forEach((tx) => {
      const metaParts = [tx.railLabel];
      if (tx.targetCurrency && tx.targetCurrency !== 'EUR') metaParts.push(tx.targetCurrency);
      if (tx.feeTierLabel) metaParts.push(tx.feeTierLabel);
      if (tx.networkLabel) metaParts.push(tx.networkLabel);
      if (tx.bic) metaParts.push(tx.bic);
      if (tx.isAutoSweep) metaParts.push('AUTO-SWEEP');

      const statusColor =
        tx.status === 'Authorized'
          ? p.emerald
          : tx.status === 'Swept' || tx.status === 'Batch'
            ? p.cyan
            : tx.status === 'Scheduled' || tx.status === 'TaxReserve'
              ? p.gold
              : tx.status === 'Swapped' || tx.status === 'Rebalanced'
                ? p.indigo
                : p.amber;

      const children: xb.UIElement[] = [
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          },
          children: [
            new xb.UIText({
              text: tx.recipient,
              style: {fontSize: 12, fontWeight: 'bold', color: p.textPrimary},
            }),
            new xb.UIText({
              text: formatEur(tx.netEur),
              style: {fontSize: 12, fontWeight: 'bold', color: p.emerald},
            }),
          ],
        }),
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', justifyContent: 'space-between'},
          children: [
            new xb.UIText({
              text: tx.destinationMasked,
              style: {fontSize: 10, color: p.textSecondary},
            }),
            new xb.UIText({
              text: `Fee ${formatEur(tx.feeEur)}`,
              style: {fontSize: 10, color: p.textMuted},
            }),
          ],
        }),
        new xb.UIText({
          text: metaParts.join(' · '),
          style: {fontSize: 10, color: tx.networkLabel ? p.cyan : p.gold},
        }),
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          },
          children: [
            new xb.UIText({
              text: `${tx.refCode} · ${tx.status.toUpperCase()}`,
              style: {fontSize: 9, fontWeight: 'bold', color: statusColor},
            }),
            new xb.UIPanel({
              style: {flexDirection: 'row', alignItems: 'center', gap: 6},
              children: [
                new xb.UIText({
                  text: formatTimeAgo(tx.timestamp),
                  style: {fontSize: 9, color: p.textMuted},
                }),
                new xb.UIButton({
                  label: 'QR',
                  ariaLabel: `Show 3D QR receipt for ${tx.refCode}`,
                  style: {
                    fontSize: 9,
                    fontWeight: 'bold',
                    paddingLeft: 6,
                    paddingRight: 6,
                    paddingTop: 2,
                    paddingBottom: 2,
                    borderRadius: 5,
                    backgroundColor: p.goldSoft,
                    color: p.gold,
                  },
                  onClick: () => {
                    this.showFloatingReceipt(tx);
                    soundFx.playTick(760);
                    this.setActionStatus(`Opened 3D QR receipt (${tx.refCode}).`, this.p.gold);
                  },
                }),
              ],
            }),
          ],
        }),
      ];

      if (tx.integrityHash) {
        children.push(
          new xb.UIText({
            text: `SHA-256 ${tx.integrityHash}`,
            style: {fontSize: 9, color: p.cyan},
          }),
        );
      }

      const row = new xb.UIPanel({
        style: {
          width: '100%',
          flexDirection: 'column',
          gap: 2,
          flexShrink: 0,
          padding: 9,
          borderRadius: 11,
          backgroundColor: p.panelInset,
          borderWidth: 1,
          borderColor:
            tx.status === 'Authorized'
              ? p.emerald
              : tx.status === 'Swept' || tx.status === 'Batch'
                ? p.cyan
                : tx.status === 'Scheduled'
                  ? p.gold
                  : p.panelBorder,
        },
        children,
      });
      this.ledgerScroll.add(row);
    });
  }

  private async refreshLiveMarketData(announce: boolean) {
    if (this.fxRefreshBtn) this.fxRefreshBtn.disabled = true;
    const nextRates = await fetchLiveFxRates();
    this.rates = nextRates;

    const tf = this.state.chartTimeframe;
    const [btcSig, ethSig, usdcSig] = await Promise.all([
      fetchAssetSignal('BTC', nextRates.BTC, tf),
      fetchAssetSignal('ETH', nextRates.ETH, tf),
      fetchAssetSignal('USDC', nextRates.USDC, tf),
    ]);
    this.signals = {BTC: btcSig, ETH: ethSig, USDC: usdcSig};

    this.refreshBalances();
    this.refreshQuote();
    this.refreshSwapUI();
    this.syncSignalsAndChart(false);
    this.checkPriceAlerts(false);

    if (this.state.autoSweepMasterEnabled) {
      this.runAutoSweeps(false, true);
    }
    this.rebuildSweepsList();

    if (this.fxRefreshBtn) this.fxRefreshBtn.disabled = false;
    if (announce) {
      this.setActionStatus(
        `FX & ${tf} signals refreshed (${nextRates.source}).`,
        nextRates.source === 'CoinGecko Live' ? this.p.emerald : this.p.amber,
      );
    }
  }

  private setActionStatus(text: string, color: string) {
    this.statusBanner = text;
    this.statusBannerColor = color;
    this.actionStatusText.text = text;
    this.actionStatusText.style.color = color;
  }

  onHoverEnter(event: xb.SelectEvent) {
    if (event.target === this.vault.hitTarget) {
      this.vault.setHovered(true);
    } else if (event.target === this.ribbonChart.hitTarget) {
      this.ribbonChart.setHovered(true);
    } else if (event.target === this.receiptCard.hitTarget) {
      this.receiptCard.setHovered(true);
    }
  }

  onHovering(event: xb.HoverEvent) {
    if (event.target === this.ribbonChart.hitTarget && event.intersection?.point) {
      const info = this.ribbonChart.scrubWorldPoint(event.intersection.point);
      if (info) {
        const sign = info.pctFromStart >= 0 ? '+' : '';
        if (info.isBacktest) {
          this.chartCaptionMeta.text = `BACKTEST · ${info.timeLabel} · €${Math.round(info.price).toLocaleString('en-US')} (${sign}${info.pctFromStart.toFixed(1)}%)`;
        } else if (typeof info.p10 === 'number' && typeof info.p90 === 'number') {
          this.chartCaptionMeta.text = `${info.timeLabel} · P50 €${Math.round(info.price).toLocaleString('en-US')} (${sign}${info.pctFromStart.toFixed(1)}%) · P10 €${Math.round(info.p10).toLocaleString('en-US')} – P90 €${Math.round(info.p90).toLocaleString('en-US')}`;
        } else {
          const priceStr =
            this.activeChartAsset === 'USDC'
              ? `€${info.price.toFixed(4)}`
              : `€${Math.round(info.price).toLocaleString('en-US')}`;
          this.chartCaptionMeta.text = `${this.activeChartAsset} ${priceStr}  (${sign}${info.pctFromStart.toFixed(2)}% · ${info.timeLabel})`;
        }
      }
    }
  }

  onHoverExit(event: xb.SelectEvent) {
    if (event.target === this.vault.hitTarget) {
      this.vault.setHovered(false);
    } else if (event.target === this.ribbonChart.hitTarget) {
      this.ribbonChart.setHovered(false);
      this.ribbonChart.clearHoverScrub();
      this.chartCaptionMeta.text = this.defaultChartCaptionMeta;
    } else if (event.target === this.receiptCard.hitTarget) {
      this.receiptCard.setHovered(false);
    }
  }

  onObjectSelectEnd(event: xb.SelectEvent) {
    if (event.target === this.vault.hitTarget) {
      const payoutRails = RAILS.filter((r) => r.id !== 'crypto_swap' && r.id !== 'rebalance');
      const idx = payoutRails.findIndex((r) => r.id === this.activeRailId);
      const next = payoutRails[(idx + 1) % payoutRails.length];
      this.activeRailId = next.id;
      this.cancelPendingAuth();
      this.syncRailUI(true);
      this.refreshValidation();
      this.refreshQuote();
      this.vault.triggerSettlementBurst(next.accentColor);
      soundFx.playTick(740);
      this.setActionStatus(`Vault switched rail → ${next.label}`, next.accentColor);
      event.stopPropagation();
    } else if (event.target === this.ribbonChart.hitTarget) {
      if (this.signalsSubTab === 'montecarlo') {
        const idx = MC_HORIZONS.indexOf(this.mcHorizonDays);
        this.mcHorizonDays = MC_HORIZONS[(idx + 1) % MC_HORIZONS.length];
        soundFx.playTick(780);
        this.runMonteCarlo(true);
      } else {
        const idx = CHART_ASSETS.indexOf(this.activeChartAsset);
        this.activeChartAsset = CHART_ASSETS[(idx + 1) % CHART_ASSETS.length];
        soundFx.playTick(780);
        this.syncSignalsAndChart();
        this.setActionStatus(
          `3D Ribbon chart → ${this.activeChartAsset}/EUR (${this.signals[this.activeChartAsset].trend})`,
          this.p.cyan,
        );
      }
      event.stopPropagation();
    } else if (event.target === this.receiptCard.hitTarget) {
      const rec = this.receiptCard.visibleRecord;
      if (rec) {
        const html = buildPrintableReceiptHtml(rec, this.state.theme);
        downloadTextFile(
          `neuralpay-receipt-${rec.refCode}.html`,
          html,
          'text/html;charset=utf-8',
        );
        soundFx.playTick(780);
        this.setActionStatus(`Saved printable QR receipt (${rec.refCode}).`, this.p.emerald);
      }
      event.stopPropagation();
    }
  }

  update() {
    const dt = xb.getDeltaTime();
    this.vault.update(dt);
    this.ribbonChart.update(dt);
    this.receiptCard.update(dt);

    if (this.settling) {
      this.settleElapsed += dt;
      const t = Math.min(1, this.settleElapsed / this.settleDuration);
      this.settleProgress.value = 1 - Math.pow(1 - t, 3);
      if (t >= 1) {
        this.finishSettlement();
      }
    }

    this.timestampTimer += dt;
    if (this.timestampTimer > 25) {
      this.timestampTimer = 0;
      this.rebuildLedger();
    }

    this.fxPollTimer += dt;
    if (this.fxPollTimer > 45 && !this.settling) {
      this.fxPollTimer = 0;
      void this.refreshLiveMarketData(false);
    }

    this.scheduleTimer += dt;
    if (this.scheduleTimer > 30 && !this.settling && !this.pinLocked) {
      this.scheduleTimer = 0;
      this.runDueSchedules(false);
    }

    this.autoRebalanceTimer += dt;
    if (
      this.autoRebalanceTimer > 60 &&
      this.state.autoRebalanceEnabled &&
      !this.settling &&
      !this.pinLocked
    ) {
      this.autoRebalanceTimer = 0;
      const last = this.state.lastAutoRebalanceAt ?? 0;
      if (Date.now() - last >= AUTO_REBALANCE_INTERVAL_MS) {
        this.runScheduledAutoRebalance(false);
      }
    }
  }

  private onSessionError = () => {
    void this.launchSimulatorFallback();
  };

  private async launchSimulatorFallback() {
    if (!xb.core.options?.enableSimulator) return;
    try {
      await xb.core.startSimulator();
      xb.core.xrButton?.domElement?.remove();
    } catch (err) {
      console.error('Simulator fallback failed:', err);
    }
  }

  private async startResilientXRSession(
    sm: NonNullable<typeof xb.core.webXRSessionManager>,
  ) {
    const xr = typeof navigator !== 'undefined' ? navigator.xr : undefined;
    if (!xr) {
      await this.launchSimulatorFallback();
      return;
    }

    const baseOpts = sm.getSessionOptions() ?? {
      requiredFeatures: [],
      optionalFeatures: ['local-floor'],
    };

    const attempts: Array<{mode: XRSessionMode; opts: XRSessionInit}> = [
      {mode: 'immersive-ar', opts: baseOpts},
      {
        mode: 'immersive-ar',
        opts: {requiredFeatures: [], optionalFeatures: ['local']},
      },
      {
        mode: 'immersive-ar',
        opts: {requiredFeatures: [], optionalFeatures: []},
      },
      {mode: 'immersive-vr', opts: baseOpts},
      {
        mode: 'immersive-vr',
        opts: {requiredFeatures: [], optionalFeatures: ['local']},
      },
    ];

    let session: XRSession | null = null;
    for (const attempt of attempts) {
      try {
        const supported = await xr.isSessionSupported(attempt.mode);
        if (!supported) continue;
        session = await xr.requestSession(attempt.mode, attempt.opts);
        break;
      } catch {
        // Silently try the next supported XR configuration.
      }
    }

    if (!session) {
      console.info(
        'No compatible WebXR session configuration is available here; starting desktop simulator.',
      );
      await this.launchSimulatorFallback();
      return;
    }

    const renderer = xb.core.renderer;
    const onEnded = () => {
      session?.removeEventListener('end', onEnded);
      if (sm.currentSession === session) {
        sm.currentSession = undefined;
      }
      sm.dispatchEvent({type: xb.WebXRSessionEventType.SESSION_END});
    };
    session.addEventListener('end', onEnded);

    try {
      sm.dispatchEvent({
        type: xb.WebXRSessionEventType.BEFORE_SESSION_START,
        session,
      });
      if (renderer instanceof THREE.WebGLRenderer) {
        await renderer.xr.setSession(session);
      }
      sm.currentSession = session;
      sm.dispatchEvent({
        type: xb.WebXRSessionEventType.SESSION_START,
        session,
      });
    } catch {
      session.removeEventListener('end', onEnded);
      try {
        await session.end();
      } catch {
        // Ignore cleanup errors when falling back to simulator.
      }
      await this.launchSimulatorFallback();
    }
  }

  private originalStartSession?: () => void;

  attachSessionFallback() {
    const sm = xb.core.webXRSessionManager;
    if (!sm) return;
    sm.addEventListener(
      xb.WebXRSessionEventType.SESSION_ERROR,
      this.onSessionError,
    );
    // Avoid WebXRSessionManager.startSession() logging console.error when a
    // browser reports isSessionSupported('immersive-ar') === true but rejects
    // requestSession() on desktop or inside a sandboxed preview iframe.
    if (!this.originalStartSession) {
      this.originalStartSession = sm.startSession.bind(sm);
      sm.startSession = () => {
        if (sm.currentSession) return;
        void this.startResilientXRSession(sm);
      };
    }
  }

  dispose() {
    const sm = xb.core.webXRSessionManager;
    if (sm) {
      sm.removeEventListener(
        xb.WebXRSessionEventType.SESSION_ERROR,
        this.onSessionError,
      );
      if (this.originalStartSession) {
        sm.startSession = this.originalStartSession;
        this.originalStartSession = undefined;
      }
    }
    if (this.csvFileInput) {
      this.csvFileInput.remove();
      this.csvFileInput = null;
    }
    this.vault.dispose();
    this.ribbonChart.dispose();
    this.receiptCard.dispose();
    this.pmremEnv?.dispose();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const scene = new NeuralPayScene();
  const options = new xb.Options();
  options.webxrRequiredFeatures = [];
  options.webxrOptionalFeatures = ['local-floor'];
  options.referenceSpaceType = 'local-floor';
  options.fallbackToVR = true;
  options.xrButton.appTitle = 'NeuralPay XR';
  options.xrButton.appDescription =
    'Spatial crypto & IBAN payout hub with swaps, price alerts, auto-sweeps, and printable QR receipts.';
  options.xrButton.showEnterSimulatorButton = true;

  xb.add(scene);
  void xb.init(options).then(() => {
    scene.attachSessionFallback();
  });
});
