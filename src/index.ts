import * as THREE from 'three';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import * as xb from 'xrblocks';

import {
  formatIban,
  maskDestination,
  validateCryptoWallet,
  validateIban,
  type ValidationResult,
} from './iban.ts';
import {NeuralVault} from './neuralVault.ts';
import {fetchLiveFxRates, getFallbackRates} from './rates.ts';
import {soundFx} from './sound.ts';
import {
  RAILS,
  computeQuote,
  formatAssetAmount,
  formatEur,
  formatTimeAgo,
  getRail,
  loadState,
  makeRefCode,
  saveState,
  totalBalanceEur,
  type PersistedState,
} from './state.ts';
import type {FxRates, RailId} from './types.ts';

const COLORS = {
  cardBg: 'rgba(11, 18, 32, 0.92)',
  panelBg: 'rgba(20, 30, 48, 0.86)',
  panelBorder: 'rgba(148, 163, 184, 0.2)',
  panelInset: 'rgba(8, 14, 24, 0.72)',
  textPrimary: '#f8fafc',
  textSecondary: '#cbd5e1',
  textMuted: '#94a3b8',
  emerald: '#10b981',
  emeraldSoft: 'rgba(16, 185, 129, 0.16)',
  cyan: '#38bdf8',
  cyanSoft: 'rgba(56, 189, 248, 0.16)',
  gold: '#d4af37',
  goldSoft: 'rgba(212, 175, 55, 0.16)',
  amber: '#f59e0b',
  red: '#f87171',
};

const QUICK_AMOUNTS = [250, 1000, 2500, 5000];

class NeuralPayScene extends xb.Script {
  private vault!: NeuralVault;
  private pmremEnv?: THREE.WebGLRenderTarget;

  private state: PersistedState = loadState();
  private rates: FxRates = getFallbackRates();
  private activeRailId: RailId = 'sepa_instant';
  private amountEur = 1000;
  private destinationValue = 'DE89 3704 0044 0532 0130 00';
  private recipientValue = 'Elena Novak';
  private validation!: ValidationResult;

  // Settlement animation state
  private settling = false;
  private settleElapsed = 0;
  private readonly settleDuration = 1.15;

  // Spatial card roots
  private leftCard!: xb.UICard;
  private centerCard!: xb.UICard;
  private rightCard!: xb.UICard;

  // Retained UI refs (Left Card)
  private leftModeBadge!: xb.UIText;
  private totalBalanceText!: xb.UIText;
  private assetBalanceTexts: Record<'EUR' | 'USDC' | 'BTC' | 'ETH', xb.UIText> =
    {} as Record<'EUR' | 'USDC' | 'BTC' | 'ETH', xb.UIText>;
  private savedListPanel!: xb.UIPanel;

  // Retained UI refs (Center Card)
  private centerModeBadge!: xb.UIText;
  private liveToggle!: xb.UIToggle;
  private railDropdown!: xb.UIDropdown;
  private destLabelText!: xb.UIText;
  private destInput!: xb.UITextInput;
  private destStatusText!: xb.UIText;
  private recipientInput!: xb.UITextInput;
  private amountDisplayText!: xb.UIText;
  private amountSlider!: xb.UISlider;
  private quoteRateText!: xb.UIText;
  private quoteFeeText!: xb.UIText;
  private quoteEtaText!: xb.UIText;
  private quoteReceiveText!: xb.UIText;
  private quoteSavingsText!: xb.UIText;
  private settleProgress!: xb.UIProgress;
  private sendButton!: xb.UIButton;
  private actionStatusText!: xb.UIText;

  // Retained UI refs (Right Card)
  private fxSourceText!: xb.UIText;
  private fxBtcText!: xb.UIText;
  private fxEthText!: xb.UIText;
  private fxUsdcText!: xb.UIText;
  private ledgerCountText!: xb.UIText;
  private ledgerScroll!: xb.UIScrollView;

  private layoutBaseY = 1.5;
  private layoutBaseZ = -1.12;
  private fxRefreshBtn?: xb.UIButton;
  private timestampTimer = 0;

  init() {
    xb.ui.theme = 'grayGlass';
    this.layoutBaseY = xb.user.height - 0.08;
    this.layoutBaseZ = -1.12;

    this.setupLightingAndEnvironment();
    this.setupVault();
    this.setupSpatialCards();

    // Initial validation & render sync
    this.syncRailUI(false);
    this.refreshValidation();
    this.refreshBalances();
    this.refreshQuote();
    this.rebuildSavedDestinations();
    this.rebuildLedger();

    // Fetch live spot EUR rates in background (graceful fallback on error).
    void this.refreshLiveRates(false);
  }

  private setupLightingAndEnvironment() {
    // Cool sky / slate ground hemisphere fill
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.35);
    this.add(hemi);

    // Warm studio key light
    const key = new THREE.DirectionalLight(0xfff1d6, 2.2);
    key.position.set(1.8, 2.9, 1.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    this.add(key);

    // Cool cyan rim light for metallic bevel separation
    const rim = new THREE.DirectionalLight(0x7dd3fc, 1.15);
    rim.position.set(-2.0, 1.6, -1.8);
    this.add(rim);

    // Subtle local glow near the Neural Vault core
    const vaultGlow = new THREE.PointLight(0x38bdf8, 0.9, 1.8);
    vaultGlow.position.set(0, this.layoutBaseY - 0.25, this.layoutBaseZ + 0.28);
    this.add(vaultGlow);

    // Procedural RoomEnvironment reflection map for titanium, gold, & sapphire crystal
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
      // Safe fallback if renderer context is not ready yet.
    }
  }

  private setupVault() {
    this.vault = new NeuralVault();
    this.vault.group.position.set(0, this.layoutBaseY - 0.45, this.layoutBaseZ + 0.24);
    this.add(this.vault.group);

    // Set initial rail visual
    const rail = getRail(this.activeRailId);
    this.vault.setRailVisual(rail.beaconIndex, rail.accentColor, this.state.liveMode);
  }

  private setupSpatialCards() {
    this.leftCard = this.buildLeftCard();
    this.centerCard = this.buildCenterCard();
    this.rightCard = this.buildRightCard();
    this.positionCardsDefault();
    this.add(this.leftCard, this.centerCard, this.rightCard);
  }

  private positionCardsDefault() {
    this.leftCard.position.set(-0.56, this.layoutBaseY + 0.08, this.layoutBaseZ + 0.09);
    this.leftCard.rotation.set(0, 0.27, 0);

    this.centerCard.position.set(0, this.layoutBaseY + 0.14, this.layoutBaseZ);
    this.centerCard.rotation.set(0, 0, 0);

    this.rightCard.position.set(0.57, this.layoutBaseY + 0.08, this.layoutBaseZ + 0.09);
    this.rightCard.rotation.set(0, -0.27, 0);
  }

  private buildLeftCard(): xb.UICard {
    this.leftModeBadge = new xb.UIText({
      text: this.state.liveMode ? 'IBAN LIVE' : 'SANDBOX',
      style: {
        fontSize: 12,
        fontWeight: 'bold',
        color: this.state.liveMode ? COLORS.emerald : COLORS.amber,
      },
    });

    const badgeWrap = new xb.UIPanel({
      style: {
        paddingLeft: 10,
        paddingRight: 10,
        paddingTop: 4,
        paddingBottom: 4,
        borderRadius: 999,
        backgroundColor: COLORS.panelInset,
        borderWidth: 1,
        borderColor: COLORS.panelBorder,
      },
      children: [this.leftModeBadge],
    });

    this.totalBalanceText = new xb.UIText({
      text: '€0.00',
      style: {fontSize: 30, fontWeight: 'bold', color: COLORS.textPrimary},
    });

    const assetKeys: Array<{key: 'EUR' | 'USDC' | 'BTC' | 'ETH'; label: string; color: string}> = [
      {key: 'EUR', label: 'EUR · SEPA', color: COLORS.emerald},
      {key: 'USDC', label: 'USDC · Base L2', color: COLORS.cyan},
      {key: 'BTC', label: 'BTC · Spot Vault', color: COLORS.amber},
      {key: 'ETH', label: 'ETH · Staked L2', color: '#818cf8'},
    ];

    const assetRows = assetKeys.map(({key, label, color}) => {
      const valueText = new xb.UIText({
        text: '0',
        style: {fontSize: 15, fontWeight: 'bold', color: COLORS.textPrimary},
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
          backgroundColor: COLORS.panelInset,
          borderWidth: 1,
          borderColor: 'rgba(148,163,184,0.1)',
        },
        children: [
          new xb.UIPanel({
            style: {flexDirection: 'row', alignItems: 'center', gap: 8},
            children: [
              new xb.UIPanel({
                style: {
                  width: 8,
                  height: 8,
                  borderRadius: 99,
                  backgroundColor: color,
                },
              }),
              new xb.UIText({
                text: label,
                style: {fontSize: 14, color: COLORS.textSecondary},
              }),
            ],
          }),
          valueText,
        ],
      });
    });

    this.savedListPanel = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'column', gap: 8},
    });

    const soundToggle = new xb.UIToggle({
      ariaLabel: 'Sound effects',
      checked: soundFx.enabled,
      style: {':checked': {backgroundColor: COLORS.cyan, color: '#0f172a'}},
      onChange: (checked) => {
        soundFx.enabled = checked;
        if (checked) soundFx.playTick(700);
      },
    });

    return new xb.UICard({
      size: {width: 0.43, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 12,
        padding: 18,
        backgroundColor: COLORS.cardBg,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: COLORS.panelBorder,
      },
      children: [
        // Header
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          },
          children: [
            new xb.UIText({
              text: 'NeuralPay Vault',
              style: {fontSize: 19, fontWeight: 'bold', color: COLORS.textPrimary},
            }),
            badgeWrap,
          ],
        }),
        // Total treasury balance
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 2,
            padding: 12,
            borderRadius: 14,
            backgroundColor: COLORS.panelBg,
            borderWidth: 1,
            borderColor: 'rgba(212, 175, 55, 0.25)',
          },
          children: [
            new xb.UIText({
              text: 'TOTAL LIQUIDITY (EUR EQ.)',
              style: {fontSize: 11, color: COLORS.gold, fontWeight: 'bold'},
            }),
            this.totalBalanceText,
          ],
        }),
        // Asset balances
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'column', gap: 6},
          children: assetRows,
        }),
        // Quick payout destinations header
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginTop: 4,
          },
          children: [
            new xb.UIText({
              text: 'Quick Destinations',
              style: {fontSize: 15, fontWeight: 'bold', color: COLORS.textPrimary},
            }),
            new xb.UIButton({
              label: '+ Save',
              style: {
                fontSize: 12,
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 4,
                paddingBottom: 4,
                borderRadius: 99,
                backgroundColor: COLORS.emeraldSoft,
                color: COLORS.emerald,
              },
              onClick: () => this.saveCurrentDestination(),
            }),
          ],
        }),
        this.savedListPanel,
        // Utility footer
        new xb.UIPanel({
          style: {width: '100%', height: 1, backgroundColor: 'rgba(148,163,184,0.16)'},
        }),
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: 4,
          },
          children: [
            new xb.UIPanel({
              style: {flexDirection: 'row', alignItems: 'center', gap: 8},
              children: [
                new xb.UIText({
                  text: 'Audio',
                  style: {fontSize: 13, color: COLORS.textMuted},
                }),
                soundToggle,
              ],
            }),
            new xb.UIButton({
              label: 'Reset Layout',
              icon: 'restart_alt',
              style: {
                fontSize: 12,
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 5,
                paddingBottom: 5,
                borderRadius: 10,
                backgroundColor: COLORS.panelBg,
                color: COLORS.textSecondary,
              },
              onClick: () => {
                soundFx.playTick(560);
                this.positionCardsDefault();
                this.setActionStatus('Spatial workspace layout reset.', COLORS.cyan);
              },
            }),
          ],
        }),
      ],
    });
  }

  private buildCenterCard(): xb.UICard {
    this.centerModeBadge = new xb.UIText({
      text: this.state.liveMode ? 'LIVE IBAN MODE' : 'SANDBOX MODE',
      style: {
        fontSize: 12,
        fontWeight: 'bold',
        color: this.state.liveMode ? COLORS.emerald : COLORS.amber,
      },
    });

    this.liveToggle = new xb.UIToggle({
      ariaLabel: 'IBAN Live Mode',
      checked: this.state.liveMode,
      style: {
        ':checked': {backgroundColor: COLORS.emerald, color: '#ffffff'},
      },
      onChange: (checked) => this.handleLiveModeToggle(checked),
    });

    this.railDropdown = new xb.UIDropdown({
      ariaLabel: 'Transfer rail',
      options: RAILS.map((r) => ({value: r.id, label: r.label})),
      value: this.activeRailId,
      style: {width: '100%', fontSize: 15},
      onChange: (value) => {
        this.activeRailId = value as RailId;
        soundFx.playTick(680);
        this.syncRailUI(true);
        this.refreshValidation();
        this.refreshQuote();
      },
    });

    this.destLabelText = new xb.UIText({
      text: 'Beneficiary IBAN (ISO 13616)',
      style: {fontSize: 13, color: COLORS.textSecondary, fontWeight: 'bold'},
    });

    this.destInput = new xb.UITextInput({
      ariaLabel: 'Payout destination address or IBAN',
      placeholder: 'DE89 3704 0044 0532 0130 00',
      value: this.destinationValue,
      style: {
        width: '100%',
        height: 40,
        fontSize: 15,
        backgroundColor: COLORS.panelInset,
        color: COLORS.textPrimary,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: COLORS.panelBorder,
      },
      onInput: (val) => {
        this.destinationValue = val;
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
      style: {fontSize: 12, color: COLORS.emerald},
    });

    this.recipientInput = new xb.UITextInput({
      ariaLabel: 'Beneficiary recipient name',
      placeholder: 'Recipient full name or entity',
      value: this.recipientValue,
      style: {
        width: '100%',
        height: 38,
        fontSize: 15,
        backgroundColor: COLORS.panelInset,
        color: COLORS.textPrimary,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: COLORS.panelBorder,
      },
      onInput: (val) => {
        this.recipientValue = val;
      },
    });

    this.amountDisplayText = new xb.UIText({
      text: formatEur(this.amountEur),
      style: {fontSize: 24, fontWeight: 'bold', color: COLORS.textPrimary},
    });

    this.amountSlider = new xb.UISlider({
      ariaLabel: 'Transfer amount in EUR',
      min: 50,
      max: 10000,
      step: 50,
      value: this.amountEur,
      style: {width: '100%', height: 34},
      onInput: (val) => {
        this.amountEur = val;
        this.refreshQuote();
      },
      onChange: (val) => {
        this.amountEur = val;
        soundFx.playTick(540);
        this.refreshQuote();
      },
    });

    const quickChipRow = new xb.UIPanel({
      style: {width: '100%', flexDirection: 'row', gap: 8},
      children: QUICK_AMOUNTS.map(
        (amt) =>
          new xb.UIButton({
            label: `€${amt.toLocaleString('en-US')}`,
            style: {
              flexGrow: 1,
              fontSize: 13,
              paddingTop: 5,
              paddingBottom: 5,
              borderRadius: 9,
              backgroundColor: COLORS.panelBg,
              color: COLORS.textSecondary,
              borderWidth: 1,
              borderColor: COLORS.panelBorder,
            },
            onClick: () => {
              this.amountEur = amt;
              this.amountSlider.value = amt;
              soundFx.playTick(640);
              this.refreshQuote();
            },
          }),
      ),
    });

    this.quoteRateText = new xb.UIText({
      text: '1 EUR = 1.00 EUR',
      style: {fontSize: 13, color: COLORS.textSecondary},
    });
    this.quoteFeeText = new xb.UIText({
      text: '€0.25',
      style: {fontSize: 13, fontWeight: 'bold', color: COLORS.emerald},
    });
    this.quoteEtaText = new xb.UIText({
      text: '~10 sec · 24/7 Rail',
      style: {fontSize: 13, color: COLORS.cyan},
    });
    this.quoteReceiveText = new xb.UIText({
      text: '€999.75',
      style: {fontSize: 20, fontWeight: 'bold', color: COLORS.emerald},
    });
    this.quoteSavingsText = new xb.UIText({
      text: 'Save €19.75 vs legacy bank wire',
      style: {fontSize: 12, color: COLORS.gold},
    });

    this.settleProgress = new xb.UIProgress({
      ariaLabel: 'Settlement progress',
      min: 0,
      max: 1,
      value: 0,
      style: {width: '100%', height: 8},
    });

    this.sendButton = new xb.UIButton({
      label: 'Send Instant Payout',
      icon: 'send',
      style: {
        width: '100%',
        fontSize: 16,
        fontWeight: 'bold',
        paddingTop: 11,
        paddingBottom: 11,
        borderRadius: 12,
        backgroundColor: COLORS.emerald,
        color: '#04120c',
      },
      onClick: () => this.executePayout(),
    });

    this.actionStatusText = new xb.UIText({
      text: 'Ready · ISO 13616 check active. Browser demo settles locally.',
      style: {fontSize: 12, color: COLORS.textMuted, textAlign: 'center'},
    });

    return new xb.UICard({
      size: {width: 0.56, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 10,
        padding: 20,
        backgroundColor: COLORS.cardBg,
        borderRadius: 24,
        borderWidth: 1,
        borderColor: 'rgba(56, 189, 248, 0.28)',
      },
      children: [
        // Top header + Live Mode Toggle
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          },
          children: [
            new xb.UIPanel({
              style: {flexDirection: 'column', gap: 1},
              children: [
                new xb.UIText({
                  text: 'Payout Destination',
                  style: {fontSize: 22, fontWeight: 'bold', color: COLORS.textPrimary},
                }),
                this.centerModeBadge,
              ],
            }),
            new xb.UIPanel({
              style: {flexDirection: 'row', alignItems: 'center', gap: 8},
              children: [
                new xb.UIText({
                  text: 'Live IBAN',
                  style: {fontSize: 13, color: COLORS.textSecondary},
                }),
                this.liveToggle,
              ],
            }),
          ],
        }),
        // Rail selector
        this.railDropdown,
        // Destination input + live validation status
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'column', gap: 4},
          children: [this.destLabelText, this.destInput, this.destStatusText],
        }),
        // Recipient name
        this.recipientInput,
        // Amount slider & quick chips
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 6,
            padding: 10,
            borderRadius: 12,
            backgroundColor: COLORS.panelBg,
            borderWidth: 1,
            borderColor: COLORS.panelBorder,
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
                  text: 'TRANSFER AMOUNT',
                  style: {fontSize: 11, color: COLORS.textMuted, fontWeight: 'bold'},
                }),
                this.amountDisplayText,
              ],
            }),
            this.amountSlider,
            quickChipRow,
          ],
        }),
        // Transparent low-fee quote card
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 5,
            padding: 10,
            borderRadius: 12,
            backgroundColor: COLORS.panelInset,
            borderWidth: 1,
            borderColor: 'rgba(16, 185, 129, 0.22)',
          },
          children: [
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
              },
              children: [
                new xb.UIText({text: 'Debit / Rate', style: {fontSize: 13, color: COLORS.textMuted}}),
                this.quoteRateText,
              ],
            }),
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
              },
              children: [
                new xb.UIText({text: 'Low Rail Fee', style: {fontSize: 13, color: COLORS.textMuted}}),
                this.quoteFeeText,
              ],
            }),
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
              },
              children: [
                new xb.UIText({text: 'Est. Arrival', style: {fontSize: 13, color: COLORS.textMuted}}),
                this.quoteEtaText,
              ],
            }),
            new xb.UIPanel({
              style: {width: '100%', height: 1, backgroundColor: 'rgba(148,163,184,0.16)'},
            }),
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingTop: 2,
              },
              children: [
                new xb.UIText({
                  text: 'Recipient Receives',
                  style: {fontSize: 14, fontWeight: 'bold', color: COLORS.textPrimary},
                }),
                this.quoteReceiveText,
              ],
            }),
            this.quoteSavingsText,
          ],
        }),
        this.settleProgress,
        this.sendButton,
        this.actionStatusText,
      ],
    });
  }

  private buildRightCard(): xb.UICard {
    this.fxSourceText = new xb.UIText({
      text: 'Reference Feed',
      style: {fontSize: 11, color: COLORS.cyan, fontWeight: 'bold'},
    });
    this.fxBtcText = new xb.UIText({
      text: 'BTC €--',
      style: {fontSize: 13, fontWeight: 'bold', color: COLORS.textPrimary},
    });
    this.fxEthText = new xb.UIText({
      text: 'ETH €--',
      style: {fontSize: 13, fontWeight: 'bold', color: COLORS.textPrimary},
    });
    this.fxUsdcText = new xb.UIText({
      text: 'USDC €--',
      style: {fontSize: 13, fontWeight: 'bold', color: COLORS.textPrimary},
    });

    this.ledgerCountText = new xb.UIText({
      text: `${this.state.history.length} payouts`,
      style: {fontSize: 12, color: COLORS.textMuted},
    });

    this.ledgerScroll = new xb.UIScrollView({
      ariaLabel: 'Settlement history ledger',
      style: {
        width: '100%',
        flexGrow: 1,
        flexBasis: 0,
        minHeight: 220,
        gap: 8,
      },
    });

    this.fxRefreshBtn = new xb.UIButton({
      label: 'Refresh FX',
      icon: 'sync',
      style: {
        flexGrow: 1,
        fontSize: 13,
        paddingTop: 7,
        paddingBottom: 7,
        borderRadius: 10,
        backgroundColor: COLORS.cyanSoft,
        color: COLORS.cyan,
      },
      onClick: () => {
        soundFx.playTick(680);
        void this.refreshLiveRates(true);
      },
    });

    return new xb.UICard({
      size: {width: 0.45, height: 0.62},
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 12,
        padding: 18,
        backgroundColor: COLORS.cardBg,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: COLORS.panelBorder,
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
              text: 'Live Ledger',
              style: {fontSize: 19, fontWeight: 'bold', color: COLORS.textPrimary},
            }),
            this.ledgerCountText,
          ],
        }),
        // Live FX Rate Ticker
        new xb.UIPanel({
          style: {
            width: '100%',
            flexDirection: 'column',
            gap: 6,
            padding: 10,
            borderRadius: 12,
            backgroundColor: COLORS.panelBg,
            borderWidth: 1,
            borderColor: 'rgba(56, 189, 248, 0.2)',
          },
          children: [
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
              },
              children: [
                new xb.UIText({
                  text: 'SPOT FX FEED',
                  style: {fontSize: 11, color: COLORS.textMuted, fontWeight: 'bold'},
                }),
                this.fxSourceText,
              ],
            }),
            new xb.UIPanel({
              style: {
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
                gap: 6,
              },
              children: [this.fxBtcText, this.fxEthText, this.fxUsdcText],
            }),
          ],
        }),
        // Scrollable receipts
        this.ledgerScroll,
        // Footer buttons
        new xb.UIPanel({
          style: {width: '100%', flexDirection: 'row', gap: 10},
          children: [
            this.fxRefreshBtn,
            new xb.UIButton({
              label: 'Clear Log',
              style: {
                fontSize: 13,
                paddingLeft: 14,
                paddingRight: 14,
                paddingTop: 7,
                paddingBottom: 7,
                borderRadius: 10,
                backgroundColor: COLORS.panelBg,
                color: COLORS.textSecondary,
              },
              onClick: () => {
                this.state.history = [];
                saveState(this.state);
                this.rebuildLedger();
                soundFx.playTick(480);
                this.setActionStatus('Settlement history cleared.', COLORS.textMuted);
              },
            }),
          ],
        }),
      ],
    });
  }

  private handleLiveModeToggle(live: boolean) {
    this.state.liveMode = live;
    saveState(this.state);
    soundFx.playModeSwitch(live);

    const rail = getRail(this.activeRailId);
    this.vault.setRailVisual(rail.beaconIndex, rail.accentColor, live);

    const label = live ? 'LIVE IBAN MODE' : 'SANDBOX MODE';
    const color = live ? COLORS.emerald : COLORS.amber;
    this.centerModeBadge.text = label;
    this.centerModeBadge.style.color = color;
    this.leftModeBadge.text = live ? 'IBAN LIVE' : 'SANDBOX';
    this.leftModeBadge.style.color = color;

    this.syncRailUI(false);
    this.setActionStatus(
      live
        ? 'Live IBAN mode active: strict ISO 13616 check enforced (local queue demo).'
        : 'Sandbox mode active: instant simulated payouts.',
      live ? COLORS.emerald : COLORS.amber,
    );
  }

  private syncRailUI(autoSwapDestination: boolean) {
    const rail = getRail(this.activeRailId);
    this.railDropdown.value = rail.id;
    this.vault.setRailVisual(rail.beaconIndex, rail.accentColor, this.state.liveMode);

    if (rail.destinationType === 'iban') {
      this.destLabelText.text = 'Beneficiary IBAN (ISO 13616)';
      this.destInput.placeholder = 'DE89 3704 0044 0532 0130 00';
      if (autoSwapDestination && !this.destinationValue.toUpperCase().startsWith('DE') && !this.destinationValue.toUpperCase().startsWith('NL')) {
        const savedIban = this.state.destinations.find((d) => d.type === 'iban');
        if (savedIban) {
          this.destinationValue = savedIban.address;
          this.recipientValue = savedIban.recipient;
          this.destInput.value = savedIban.address;
          this.recipientInput.value = savedIban.recipient;
        }
      }
      this.sendButton.label = this.state.liveMode
        ? 'Queue Live IBAN Transfer'
        : 'Send to IBAN';
    } else {
      this.destLabelText.text = 'Crypto Wallet Address (EVM / BTC)';
      this.destInput.placeholder = '0x71C7… or bc1q…';
      if (autoSwapDestination && !this.destinationValue.startsWith('0x') && !this.destinationValue.startsWith('bc1')) {
        const savedWallet = this.state.destinations.find((d) => d.type === 'wallet');
        if (savedWallet) {
          this.destinationValue = savedWallet.address;
          this.recipientValue = savedWallet.recipient;
          this.destInput.value = savedWallet.address;
          this.recipientInput.value = savedWallet.recipient;
        }
      }
      this.sendButton.label = 'Execute Crypto Payout';
    }

    this.sendButton.style.backgroundColor = rail.accentColor;
  }

  private refreshValidation() {
    const rail = getRail(this.activeRailId);
    this.validation =
      rail.destinationType === 'iban'
        ? validateIban(this.destinationValue)
        : validateCryptoWallet(this.destinationValue);

    this.destStatusText.text = this.validation.valid
      ? `✓ ${this.validation.message}`
      : `! ${this.validation.message}`;
    this.destStatusText.style.color = this.validation.valid
      ? COLORS.emerald
      : this.destinationValue.trim()
        ? COLORS.amber
        : COLORS.textMuted;
  }

  private refreshBalances() {
    this.totalBalanceText.text = formatEur(
      totalBalanceEur(this.state.balances, this.rates),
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
      this.rates.source === 'CoinGecko Live' ? COLORS.emerald : COLORS.amber;
    this.fxBtcText.text = `BTC €${Math.round(this.rates.BTC).toLocaleString('en-US')}`;
    this.fxEthText.text = `ETH €${Math.round(this.rates.ETH).toLocaleString('en-US')}`;
    this.fxUsdcText.text = `USDC €${this.rates.USDC.toFixed(3)}`;
  }

  private refreshQuote() {
    const rail = getRail(this.activeRailId);
    const quote = computeQuote(rail, this.amountEur, this.rates);

    this.amountDisplayText.text = formatEur(quote.amountEur);
    const debitStr = formatAssetAmount(quote.sourceAmount, quote.sourceAsset);
    this.quoteRateText.text =
      quote.sourceAsset === 'EUR'
        ? `${debitStr} · 1:1 Par`
        : `${debitStr} (€${quote.rateEurPerUnit.toLocaleString('en-US', {maximumFractionDigits: 3})})`;

    const feePct = (rail.feePercent * 100).toFixed(2);
    this.quoteFeeText.text = `${formatEur(quote.feeEur)} (${feePct}%)`;
    this.quoteEtaText.text = rail.eta;
    this.quoteReceiveText.text =
      rail.targetCurrency === 'EUR'
        ? formatEur(quote.netEur)
        : formatAssetAmount(quote.netEur / this.rates.USDC, 'USDC');
    this.quoteSavingsText.text = `Est. savings vs legacy bank wire: ${formatEur(quote.savingsEur)}`;
  }

  private rebuildSavedDestinations() {
    this.savedListPanel.children.slice().forEach((child) => {
      this.savedListPanel.remove(child);
    });

    this.state.destinations.slice(0, 4).forEach((dest) => {
      const btn = new xb.UIButton({
        ariaLabel: `Select destination ${dest.label}`,
        style: {
          width: '100%',
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingLeft: 10,
          paddingRight: 10,
          paddingTop: 8,
          paddingBottom: 8,
          borderRadius: 10,
          backgroundColor: COLORS.panelBg,
          borderWidth: 1,
          borderColor: COLORS.panelBorder,
        },
        children: [
          new xb.UIPanel({
            style: {flexDirection: 'column', alignItems: 'flex-start', gap: 1},
            children: [
              new xb.UIText({
                text: dest.label,
                style: {fontSize: 13, fontWeight: 'bold', color: COLORS.textPrimary},
              }),
              new xb.UIText({
                text: maskDestination(dest.address, dest.type),
                style: {fontSize: 11, color: COLORS.textMuted},
              }),
            ],
          }),
          new xb.UIText({
            text: dest.type === 'iban' ? 'IBAN' : 'WALLET',
            style: {
              fontSize: 10,
              fontWeight: 'bold',
              color: dest.type === 'iban' ? COLORS.emerald : COLORS.cyan,
            },
          }),
        ],
        onClick: () => {
          this.activeRailId = dest.defaultRail;
          this.destinationValue = dest.address;
          this.recipientValue = dest.recipient;
          this.destInput.value = dest.address;
          this.recipientInput.value = dest.recipient;
          soundFx.playTick(720);
          this.syncRailUI(false);
          this.refreshValidation();
          this.refreshQuote();
          this.setActionStatus(`Loaded destination: ${dest.label}`, COLORS.cyan);
        },
      });
      this.savedListPanel.add(btn);
    });
  }

  private rebuildLedger() {
    this.ledgerCountText.text = `${this.state.history.length} payouts`;
    this.ledgerScroll.children.slice().forEach((child) => {
      this.ledgerScroll.remove(child);
    });

    if (this.state.history.length === 0) {
      this.ledgerScroll.add(
        new xb.UIText({
          text: 'No payouts recorded yet. Execute a transfer from the center card.',
          style: {
            fontSize: 13,
            color: COLORS.textMuted,
            textAlign: 'center',
            paddingTop: 24,
          },
        }),
      );
      return;
    }

    this.state.history.slice(0, 20).forEach((tx) => {
      const row = new xb.UIPanel({
        style: {
          width: '100%',
          flexDirection: 'column',
          gap: 3,
          flexShrink: 0,
          padding: 10,
          borderRadius: 11,
          backgroundColor: COLORS.panelInset,
          borderWidth: 1,
          borderColor: tx.liveMode
            ? 'rgba(16, 185, 129, 0.28)'
            : 'rgba(148, 163, 184, 0.14)',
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
                text: tx.recipient,
                style: {fontSize: 13, fontWeight: 'bold', color: COLORS.textPrimary},
              }),
              new xb.UIText({
                text: formatEur(tx.netEur),
                style: {fontSize: 13, fontWeight: 'bold', color: COLORS.emerald},
              }),
            ],
          }),
          new xb.UIPanel({
            style: {
              width: '100%',
              flexDirection: 'row',
              justifyContent: 'space-between',
            },
            children: [
              new xb.UIText({
                text: `${tx.railLabel} · ${tx.destinationMasked}`,
                style: {fontSize: 11, color: COLORS.textSecondary},
              }),
              new xb.UIText({
                text: `Fee ${formatEur(tx.feeEur)}`,
                style: {fontSize: 11, color: COLORS.textMuted},
              }),
            ],
          }),
          new xb.UIPanel({
            style: {
              width: '100%',
              flexDirection: 'row',
              justifyContent: 'space-between',
            },
            children: [
              new xb.UIText({
                text: `${tx.refCode} · ${tx.liveMode ? 'LIVE QUEUE' : 'SANDBOX'}`,
                style: {
                  fontSize: 10,
                  fontWeight: 'bold',
                  color: tx.liveMode ? COLORS.emerald : COLORS.amber,
                },
              }),
              new xb.UIText({
                text: `${tx.status} · ${formatTimeAgo(tx.timestamp)}`,
                style: {fontSize: 10, color: COLORS.textMuted},
              }),
            ],
          }),
        ],
      });
      this.ledgerScroll.add(row);
    });
  }

  private saveCurrentDestination() {
    this.refreshValidation();
    if (!this.validation.valid) {
      soundFx.playError();
      this.setActionStatus('Enter a valid IBAN or wallet before saving.', COLORS.red);
      return;
    }
    const rail = getRail(this.activeRailId);
    const label =
      this.recipientValue.trim() ||
      `${this.validation.countryCode || 'Saved'} Payout`;
    const newDest = {
      id: `dest-${Date.now()}`,
      label: label.slice(0, 22),
      type: rail.destinationType,
      address: this.validation.formatted || this.destinationValue.trim(),
      recipient: this.recipientValue.trim() || label,
      defaultRail: rail.id,
      countryOrNetwork: this.validation.countryName || rail.shortLabel,
    };
    this.state.destinations = [
      newDest,
      ...this.state.destinations.filter(
        (d) =>
          d.address.replace(/\s+/g, '').toUpperCase() !==
          this.validation.normalized.toUpperCase(),
      ),
    ].slice(0, 4);
    saveState(this.state);
    this.rebuildSavedDestinations();
    soundFx.playTick(760);
    this.setActionStatus(`Saved "${newDest.label}" to quick destinations.`, COLORS.emerald);
  }

  private executePayout() {
    if (this.settling) return;
    this.refreshValidation();
    const rail = getRail(this.activeRailId);
    const quote = computeQuote(rail, this.amountEur, this.rates);

    if (!this.validation.valid) {
      soundFx.playError();
      this.setActionStatus(this.validation.message, COLORS.red);
      return;
    }

    if (!this.recipientValue.trim()) {
      soundFx.playError();
      this.setActionStatus('Enter a recipient name for compliance records.', COLORS.red);
      return;
    }

    const available = this.state.balances[rail.sourceAsset];
    if (quote.sourceAmount > available) {
      soundFx.playError();
      this.setActionStatus(
        `Insufficient ${rail.sourceAsset} balance (${formatAssetAmount(available, rail.sourceAsset)} available).`,
        COLORS.red,
      );
      return;
    }

    this.settling = true;
    this.settleElapsed = 0;
    this.settleProgress.value = 0.08;
    this.sendButton.disabled = true;
    this.vault.triggerSettlementBurst(rail.accentColor);
    soundFx.playTick(820);
    this.setActionStatus(
      `Routing ${formatEur(quote.netEur)} via ${rail.shortLabel}…`,
      COLORS.cyan,
    );
  }

  private finishSettlement() {
    const rail = getRail(this.activeRailId);
    const quote = computeQuote(rail, this.amountEur, this.rates);

    // Deduct source asset balance
    this.state.balances[rail.sourceAsset] = Math.max(
      0,
      Number((this.state.balances[rail.sourceAsset] - quote.sourceAmount).toFixed(6)),
    );

    const record = {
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
      status: (this.state.liveMode ? 'Queued' : 'Settled') as 'Queued' | 'Settled',
      refCode: makeRefCode(),
    };

    this.state.history.unshift(record);
    this.state.history = this.state.history.slice(0, 30);
    saveState(this.state);

    this.settling = false;
    this.settleProgress.value = 1;
    this.sendButton.disabled = false;
    soundFx.playSettlement();
    this.refreshBalances();
    this.rebuildLedger();
    this.setActionStatus(
      `✓ ${record.status}: ${record.refCode} · ${formatEur(record.netEur)} → ${record.destinationMasked}`,
      COLORS.emerald,
    );
  }

  private async refreshLiveRates(announce: boolean) {
    if (this.fxRefreshBtn) this.fxRefreshBtn.disabled = true;
    const next = await fetchLiveFxRates();
    this.rates = next;
    this.refreshBalances();
    this.refreshQuote();
    if (this.fxRefreshBtn) this.fxRefreshBtn.disabled = false;
    if (announce) {
      this.setActionStatus(
        `Rates updated from ${next.source}.`,
        next.source === 'CoinGecko Live' ? COLORS.emerald : COLORS.amber,
      );
    }
  }

  private setActionStatus(text: string, color: string) {
    this.actionStatusText.text = text;
    this.actionStatusText.style.color = color;
  }

  // Hover & select interactions on the 3D Neural Vault Core
  onHoverEnter(event: xb.SelectEvent) {
    if (event.target === this.vault.hitTarget) {
      this.vault.setHovered(true);
    }
  }

  onHoverExit(event: xb.SelectEvent) {
    if (event.target === this.vault.hitTarget) {
      this.vault.setHovered(false);
    }
  }

  onObjectSelectEnd(event: xb.SelectEvent) {
    if (event.target === this.vault.hitTarget) {
      const idx = RAILS.findIndex((r) => r.id === this.activeRailId);
      const next = RAILS[(idx + 1) % RAILS.length];
      this.activeRailId = next.id;
      this.syncRailUI(true);
      this.refreshValidation();
      this.refreshQuote();
      this.vault.triggerSettlementBurst(next.accentColor);
      soundFx.playTick(740);
      this.setActionStatus(`Vault switched rail → ${next.label}`, next.accentColor);
      event.stopPropagation();
    }
  }

  update() {
    const dt = xb.getDeltaTime();
    this.vault.update(dt);

    if (this.settling) {
      this.settleElapsed += dt;
      const t = Math.min(1, this.settleElapsed / this.settleDuration);
      // Ease out cubic
      this.settleProgress.value = 1 - Math.pow(1 - t, 3);
      if (t >= 1) {
        this.finishSettlement();
      }
    }

    // Periodically refresh relative timestamps in ledger
    this.timestampTimer += dt;
    if (this.timestampTimer > 25) {
      this.timestampTimer = 0;
      this.rebuildLedger();
    }
  }

  dispose() {
    this.vault.dispose();
    this.pmremEnv?.dispose();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  xb.add(new NeuralPayScene());
  xb.init(new xb.Options());
});
