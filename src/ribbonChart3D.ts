import * as THREE from 'three';
import type {MonteCarloResult} from './monteCarlo.ts';
import type {AssetSymbol, Balances, FxRates} from './types.ts';

const ASSET_COLORS: Record<Exclude<AssetSymbol, 'EUR'>, number> = {
  BTC: 0xf59e0b,
  ETH: 0x818cf8,
  USDC: 0x38bdf8,
};

const BAR_COLORS = [0x10b981, 0x38bdf8, 0xf59e0b, 0x818cf8]; // EUR, USDC, BTC, ETH
const CHART_W = 0.88;
const CHART_H = 0.21;
const RIBBON_W = 0.62;
const RIBBON_H = 0.145;
const CURVE_DEPTH = 0.036;
const _whiteColor = new THREE.Color(0xffffff);

/**
 * Floating 3D price & liquidity ribbon chart suspended above the spatial banking deck.
 * Displays an animated glowing ribbon curve for the active crypto asset alongside
 * proportional EUR-value liquidity bars for the user's vault balances.
 */
export class RibbonChart3D {
  public readonly group = new THREE.Group();
  public readonly hitTarget: THREE.Mesh;

  private readonly ribbonMeshGroup = new THREE.Group();
  private readonly alertGroup = new THREE.Group();
  private readonly barsGroup = new THREE.Group();
  private readonly barMeshes: THREE.Mesh[] = [];
  private readonly targetBarHeights = [0.5, 0.5, 0.5, 0.5];
  private readonly currentBarHeights = [0.5, 0.5, 0.5, 0.5];
  private readonly accentBeam: THREE.Mesh;
  private readonly pulseDot: THREE.Mesh;
  private readonly plateMat: THREE.MeshPhysicalMaterial;
  private readonly railMat: THREE.MeshStandardMaterial;
  private readonly gridMat: THREE.LineBasicMaterial;
  private readonly alertLine: THREE.Line;
  private readonly alertLineMat: THREE.LineDashedMaterial;
  private readonly alertBeacon: THREE.Mesh;
  private readonly alertBeaconMat: THREE.MeshStandardMaterial;

  private readonly staticGeos: THREE.BufferGeometry[] = [];
  private readonly staticMats: THREE.Material[] = [];
  private dynamicGeos: THREE.BufferGeometry[] = [];
  private dynamicMats: THREE.Material[] = [];

  private activeCurve: THREE.CatmullRomCurve3 | null = null;
  private activeSeries: number[] = [];
  private activePoints: THREE.Vector3[] = [];
  private activeAsset: Exclude<AssetSymbol, 'EUR'> = 'BTC';
  private activeTimeframe: '24H' | '7D' | '30D' = '7D';
  private activeMonteCarlo: MonteCarloResult | null = null;
  private mcBacktestEnabled = false;
  private mcCompareLabel: string | null = null;
  private activeMeta: Array<{
    timeLabel: string;
    isBacktest: boolean;
    p10?: number;
    p90?: number;
    compareP50?: number;
  }> = [];
  private currentTheme: 'obsidian' | 'champagne' | 'daylight' = 'obsidian';
  private activeColor = new THREE.Color(ASSET_COLORS.BTC);
  private alertHit = false;
  private elapsed = 0;
  private hoverAmount = 0;
  private isHovered = false;
  private baseScale = 1;
  private readonly _tmpVec = new THREE.Vector3();
  private readonly _localHit = new THREE.Vector3();

  // Interactive hover scrub crosshair & floating 3D tooltip plaque
  private readonly scrubGroup = new THREE.Group();
  private readonly scrubLineGeo: THREE.BufferGeometry;
  private readonly scrubLineMat: THREE.LineBasicMaterial;
  private readonly scrubDot: THREE.Mesh;
  private readonly tooltipCanvas: HTMLCanvasElement;
  private readonly tooltipCtx: CanvasRenderingContext2D;
  private readonly tooltipTex: THREE.CanvasTexture;
  private readonly tooltipMesh: THREE.Mesh;
  private lastScrubIdx = -1;

  constructor() {
    this.group.name = '3D Price & Liquidity Ribbon Chart';

    // Translucent curved obsidian backing plate
    const plateGeo = new THREE.BoxGeometry(CHART_W, CHART_H, 0.012, 16, 1, 1);
    const pos = plateGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const norm = x / (CHART_W * 0.5);
      pos.setZ(i, pos.getZ(i) + norm * norm * CURVE_DEPTH);
    }
    plateGeo.computeVertexNormals();
    this.plateMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1220,
      roughness: 0.25,
      metalness: 0.22,
      clearcoat: 0.9,
      clearcoatRoughness: 0.14,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const plate = new THREE.Mesh(plateGeo, this.plateMat);
    plate.renderOrder = 1;
    this.group.add(plate);
    this.staticGeos.push(plateGeo);
    this.staticMats.push(this.plateMat);

    // Top & bottom brushed titanium frame rails
    const railGeo = new THREE.BoxGeometry(CHART_W + 0.016, 0.008, 0.018, 16, 1, 1);
    const rPos = railGeo.attributes.position;
    for (let i = 0; i < rPos.count; i++) {
      const x = rPos.getX(i);
      const norm = x / (CHART_W * 0.5);
      rPos.setZ(i, rPos.getZ(i) + norm * norm * CURVE_DEPTH);
    }
    railGeo.computeVertexNormals();
    this.railMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.3,
      metalness: 0.85,
    });
    const topRail = new THREE.Mesh(railGeo, this.railMat);
    topRail.position.y = CHART_H * 0.5 + 0.002;
    const botRail = new THREE.Mesh(railGeo, this.railMat);
    botRail.position.y = -CHART_H * 0.5 - 0.002;
    this.group.add(topRail, botRail);
    this.staticGeos.push(railGeo);
    this.staticMats.push(this.railMat);

    // Glowing bottom accent edge matched to active asset
    const accentGeo = new THREE.BoxGeometry(CHART_W * 0.68, 0.004, 0.006, 12, 1, 1);
    const aPos = accentGeo.attributes.position;
    for (let i = 0; i < aPos.count; i++) {
      const x = aPos.getX(i);
      const norm = x / (CHART_W * 0.5);
      aPos.setZ(i, aPos.getZ(i) + norm * norm * CURVE_DEPTH + 0.011);
    }
    accentGeo.computeVertexNormals();
    const accentMat = new THREE.MeshStandardMaterial({
      color: ASSET_COLORS.BTC,
      emissive: ASSET_COLORS.BTC,
      emissiveIntensity: 1.0,
      roughness: 0.2,
      metalness: 0.5,
    });
    this.accentBeam = new THREE.Mesh(accentGeo, accentMat);
    this.accentBeam.position.set(-0.09, -CHART_H * 0.5 + 0.004, 0);
    this.group.add(this.accentBeam);
    this.staticGeos.push(accentGeo);
    this.staticMats.push(accentMat);

    // Subtle horizontal price strata lines
    this.gridMat = new THREE.LineBasicMaterial({
      color: 0x64748b,
      transparent: true,
      opacity: 0.28,
    });
    this.staticMats.push(this.gridMat);
    for (let row = 0; row < 4; row++) {
      const y = -RIBBON_H * 0.5 + (row / 3) * RIBBON_H;
      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= 12; s++) {
        const x = -CHART_W * 0.45 + (s / 12) * RIBBON_W;
        const norm = x / (CHART_W * 0.5);
        pts.push(new THREE.Vector3(x, y, norm * norm * CURVE_DEPTH + 0.009));
      }
      const gGeo = new THREE.BufferGeometry().setFromPoints(pts);
      this.group.add(new THREE.Line(gGeo, this.gridMat));
      this.staticGeos.push(gGeo);
    }

    // Glowing dashed 3D price-alert threshold line + end diamond marker
    const alertPts: THREE.Vector3[] = [];
    for (let s = 0; s <= 24; s++) {
      const x = -CHART_W * 0.45 + (s / 24) * RIBBON_W;
      const norm = x / (CHART_W * 0.5);
      alertPts.push(new THREE.Vector3(x, 0, norm * norm * CURVE_DEPTH + 0.025));
    }
    const alertGeo = new THREE.BufferGeometry().setFromPoints(alertPts);
    this.alertLineMat = new THREE.LineDashedMaterial({
      color: 0xd4af37,
      dashSize: 0.016,
      gapSize: 0.01,
      transparent: true,
      opacity: 0.92,
    });
    this.alertLine = new THREE.Line(alertGeo, this.alertLineMat);
    this.alertLine.computeLineDistances();
    this.alertLine.renderOrder = 4;

    const beaconGeo = new THREE.OctahedronGeometry(0.009, 0);
    this.alertBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      emissive: 0xd4af37,
      emissiveIntensity: 1.0,
      roughness: 0.18,
      metalness: 0.4,
    });
    this.alertBeacon = new THREE.Mesh(beaconGeo, this.alertBeaconMat);
    const endX = -CHART_W * 0.45 + RIBBON_W;
    const endNorm = endX / (CHART_W * 0.5);
    this.alertBeacon.position.set(endX + 0.008, 0, endNorm * endNorm * CURVE_DEPTH + 0.025);
    this.alertBeacon.renderOrder = 5;

    this.alertGroup.add(this.alertLine, this.alertBeacon);
    this.group.add(this.alertGroup);
    this.staticGeos.push(alertGeo, beaconGeo);
    this.staticMats.push(this.alertLineMat, this.alertBeaconMat);

    // Live ribbon container
    this.group.add(this.ribbonMeshGroup);

    // Glowing head marker that glides along the active ribbon curve
    const dotGeo = new THREE.SphereGeometry(0.0075, 12, 12);
    const dotMat = new THREE.MeshBasicMaterial({color: 0xffffff});
    this.pulseDot = new THREE.Mesh(dotGeo, dotMat);
    this.pulseDot.renderOrder = 4;
    this.group.add(this.pulseDot);
    this.staticGeos.push(dotGeo);
    this.staticMats.push(dotMat);

    // Right-hand 4 vertical liquidity allocation bars (EUR, USDC, BTC, ETH)
    const barBaseGeo = new THREE.BoxGeometry(0.022, 1, 0.012);
    barBaseGeo.translate(0, 0.5, 0); // pivot at bottom
    this.staticGeos.push(barBaseGeo);
    for (let i = 0; i < 4; i++) {
      const x = CHART_W * 0.275 + i * 0.042;
      const norm = x / (CHART_W * 0.5);
      const bMat = new THREE.MeshStandardMaterial({
        color: BAR_COLORS[i],
        emissive: BAR_COLORS[i],
        emissiveIntensity: 0.48,
        roughness: 0.26,
        metalness: 0.45,
        transparent: true,
        opacity: 0.9,
      });
      const bar = new THREE.Mesh(barBaseGeo, bMat);
      bar.position.set(x, -RIBBON_H * 0.5, norm * norm * CURVE_DEPTH + 0.016);
      bar.scale.y = 0.08;
      this.barsGroup.add(bar);
      this.barMeshes.push(bar);
      this.staticMats.push(bMat);
    }
    this.group.add(this.barsGroup);

    // Invisible click proxy for cycling chart asset (BTC -> ETH -> USDC)
    const hitGeo = new THREE.PlaneGeometry(CHART_W + 0.02, CHART_H + 0.02);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.hitTarget = new THREE.Mesh(hitGeo, hitMat);
    this.hitTarget.position.z = 0.032;
    this.hitTarget.name = '3D Ribbon Chart Trigger';
    this.group.add(this.hitTarget);
    this.staticGeos.push(hitGeo);
    this.staticMats.push(hitMat);

    // Interactive hover scrub crosshair + marker + floating tooltip plaque
    this.scrubLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -RIBBON_H * 0.5, 0.03),
      new THREE.Vector3(0, RIBBON_H * 0.5, 0.03),
    ]);
    this.scrubLineMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
    });
    const scrubLine = new THREE.Line(this.scrubLineGeo, this.scrubLineMat);
    scrubLine.renderOrder = 5;

    const scrubDotGeo = new THREE.SphereGeometry(0.01, 14, 14);
    const scrubDotMat = new THREE.MeshBasicMaterial({color: 0xffffff});
    this.scrubDot = new THREE.Mesh(scrubDotGeo, scrubDotMat);
    this.scrubDot.renderOrder = 6;

    this.tooltipCanvas = document.createElement('canvas');
    this.tooltipCanvas.width = 320;
    this.tooltipCanvas.height = 96;
    this.tooltipCtx = this.tooltipCanvas.getContext('2d')!;
    this.tooltipTex = new THREE.CanvasTexture(this.tooltipCanvas);
    this.tooltipTex.colorSpace = THREE.SRGBColorSpace;
    const tipGeo = new THREE.PlaneGeometry(0.21, 0.064);
    const tipMat = new THREE.MeshBasicMaterial({
      map: this.tooltipTex,
      transparent: true,
      depthTest: false,
    });
    this.tooltipMesh = new THREE.Mesh(tipGeo, tipMat);
    this.tooltipMesh.renderOrder = 10;

    this.scrubGroup.add(scrubLine, this.scrubDot, this.tooltipMesh);
    this.scrubGroup.visible = false;
    this.group.add(this.scrubGroup);
    this.staticGeos.push(this.scrubLineGeo, scrubDotGeo, tipGeo);
    this.staticMats.push(this.scrubLineMat, scrubDotMat, tipMat);
  }

  public setTheme(mode: 'obsidian' | 'champagne' | 'daylight') {
    this.currentTheme = mode;
    if (mode === 'daylight') {
      this.plateMat.color.setHex(0xf8fafc);
      this.plateMat.opacity = 0.92;
      this.railMat.color.setHex(0x0284c7);
      this.gridMat.color.setHex(0x94a3b8);
      this.gridMat.opacity = 0.3;
      this.scrubLineMat.color.setHex(0x0f172a);
      this.lastScrubIdx = -1;
      return;
    }
    const isLight = mode === 'champagne';
    this.plateMat.color.setHex(isLight ? 0xf5efe3 : 0x0b1220);
    this.plateMat.opacity = isLight ? 0.88 : 0.78;
    this.railMat.color.setHex(isLight ? 0xb4945c : 0x334155);
    this.gridMat.color.setHex(isLight ? 0x8a7556 : 0x64748b);
    this.gridMat.opacity = isLight ? 0.25 : 0.28;
    this.scrubLineMat.color.setHex(isLight ? 0x1f1b16 : 0xffffff);
    this.lastScrubIdx = -1;
  }

  private clearDynamicRibbon() {
    this.ribbonMeshGroup.children.slice().forEach((c) => {
      this.ribbonMeshGroup.remove(c);
    });
    this.dynamicGeos.forEach((g) => g.dispose());
    this.dynamicMats.forEach((m) => m.dispose());
    this.dynamicGeos = [];
    this.dynamicMats = [];
  }

  public setSeries(
    asset: Exclude<AssetSymbol, 'EUR'>,
    series: number[],
    alertTargetEur?: number,
    alertEnabled = false,
    timeframe: '24H' | '7D' | '30D' = '7D',
  ) {
    this.activeMonteCarlo = null;
    this.clearDynamicRibbon();

    if (series.length < 2) return;
    this.activeSeries = [...series];
    this.activeAsset = asset;
    this.activeTimeframe = timeframe;
    this.lastScrubIdx = -1;

    const hex = ASSET_COLORS[asset];
    this.activeColor.setHex(hex);
    const accentMat = this.accentBeam.material as THREE.MeshStandardMaterial;
    accentMat.color.setHex(hex);
    accentMat.emissive.setHex(hex);

    const minRaw = Math.min(...series);
    const maxRaw = Math.max(...series);
    const includeAlert =
      alertEnabled && typeof alertTargetEur === 'number' && Number.isFinite(alertTargetEur);
    const minVal = includeAlert ? Math.min(minRaw, alertTargetEur) : minRaw;
    const maxVal = includeAlert ? Math.max(maxRaw, alertTargetEur) : maxRaw;
    const span = Math.max(maxVal - minVal, minVal * 0.002, 1e-4);

    const curvePts: THREE.Vector3[] = [];
    const baseY = -RIBBON_H * 0.5;
    for (let i = 0; i < series.length; i++) {
      const t = i / (series.length - 1);
      const x = -CHART_W * 0.45 + t * RIBBON_W;
      const normX = x / (CHART_W * 0.5);
      const z = normX * normX * CURVE_DEPTH + 0.022;
      const yNorm = (series[i] - minVal) / span;
      const y = baseY + 0.012 + yNorm * (RIBBON_H - 0.024);
      curvePts.push(new THREE.Vector3(x, y, z));
    }

    const curve = new THREE.CatmullRomCurve3(curvePts);
    this.activeCurve = curve;
    this.activePoints = curvePts;

    // Position 3D dashed price-alert line
    if (includeAlert) {
      const yNormAlert = THREE.MathUtils.clamp((alertTargetEur - minVal) / span, 0, 1);
      const alertY = baseY + 0.012 + yNormAlert * (RIBBON_H - 0.024);
      this.alertGroup.position.y = alertY;
      this.alertGroup.visible = true;
      const latest = series[series.length - 1];
      this.alertHit = latest >= alertTargetEur;
      const alertHex = this.alertHit ? 0x10b981 : 0xd4af37;
      this.alertLineMat.color.setHex(alertHex);
      this.alertBeaconMat.color.setHex(alertHex);
      this.alertBeaconMat.emissive.setHex(alertHex);
    } else {
      this.alertGroup.visible = false;
      this.alertHit = false;
    }

    // 1. Crisp glowing ribbon tube along curve
    const tubeGeo = new THREE.TubeGeometry(curve, 64, 0.0046, 8, false);
    const tubeMat = new THREE.MeshStandardMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: 1.05,
      roughness: 0.2,
      metalness: 0.3,
    });
    const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    tubeMesh.renderOrder = 3;
    this.ribbonMeshGroup.add(tubeMesh);
    this.dynamicGeos.push(tubeGeo);
    this.dynamicMats.push(tubeMat);

    // 2. Translucent ribbon curtain beneath curve for sculptural depth
    const segs = 48;
    const verts = new Float32Array((segs + 1) * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const pt = curve.getPoint(i / segs);
      const vBase = i * 2 * 3;
      verts[vBase] = pt.x;
      verts[vBase + 1] = pt.y;
      verts[vBase + 2] = pt.z;
      verts[vBase + 3] = pt.x;
      verts[vBase + 4] = baseY;
      verts[vBase + 5] = pt.z - 0.006;

      if (i < segs) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }
    const curtainGeo = new THREE.BufferGeometry();
    curtainGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    curtainGeo.setIndex(indices);
    curtainGeo.computeVertexNormals();
    const curtainMat = new THREE.MeshBasicMaterial({
      color: hex,
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const curtain = new THREE.Mesh(curtainGeo, curtainMat);
    curtain.renderOrder = 2;
    this.ribbonMeshGroup.add(curtain);
    this.dynamicGeos.push(curtainGeo);
    this.dynamicMats.push(curtainMat);
  }

  public setMonteCarloFan(
    mc: MonteCarloResult,
    showBacktest = true,
    compareSeries?: number[],
    compareLabel?: string,
  ) {
    this.clearDynamicRibbon();
    if (mc.p50Series.length < 2) return;
    this.activeMonteCarlo = mc;
    this.mcBacktestEnabled = showBacktest && mc.backtestSeries.length >= 2;
    const hasCompare =
      Array.isArray(compareSeries) && compareSeries.length === mc.p50Series.length;
    this.mcCompareLabel = hasCompare ? compareLabel || 'Scenario B' : null;
    this.lastScrubIdx = -1;

    const goldHex = 0xd4af37;
    const bullHex = 0x10b981;
    const bearHex = 0xf43f5e;
    const backtestHex = 0x38bdf8;
    const compareHex = 0x818cf8;
    this.activeColor.setHex(goldHex);
    const accentMat = this.accentBeam.material as THREE.MeshStandardMaterial;
    accentMat.color.setHex(goldHex);
    accentMat.emissive.setHex(goldHex);

    const mins = [...mc.p10Series, mc.currentEur];
    const maxs = [...mc.p90Series, mc.currentEur];
    if (this.mcBacktestEnabled) {
      mins.push(...mc.backtestSeries);
      maxs.push(...mc.backtestSeries);
    }
    if (hasCompare && compareSeries) {
      mins.push(...compareSeries);
      maxs.push(...compareSeries);
    }
    const minVal = Math.min(...mins);
    const maxVal = Math.max(...maxs);
    const span = Math.max(maxVal - minVal, mc.currentEur * 0.05, 1);
    const baseY = -RIBBON_H * 0.5;
    const splitFrac = this.mcBacktestEnabled ? 0.35 : 0;

    const mapAtFrac = (frac: number, value: number, zOff: number): THREE.Vector3 => {
      const x = -CHART_W * 0.45 + frac * RIBBON_W;
      const normX = x / (CHART_W * 0.5);
      const z = normX * normX * CURVE_DEPTH + 0.02 + zOff;
      const yNorm = THREE.MathUtils.clamp((value - minVal) / span, 0, 1);
      const y = baseY + 0.012 + yNorm * (RIBBON_H - 0.024);
      return new THREE.Vector3(x, y, z);
    };

    const addCurveTube = (curve: THREE.CatmullRomCurve3, hex: number, radius: number) => {
      const geo = new THREE.TubeGeometry(curve, 64, radius, 8, false);
      const mat = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 0.95,
        roughness: 0.22,
        metalness: 0.3,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 3;
      this.ribbonMeshGroup.add(mesh);
      this.dynamicGeos.push(geo);
      this.dynamicMats.push(mat);
    };

    const unifiedSeries: number[] = [];
    const unifiedPoints: THREE.Vector3[] = [];
    const unifiedMeta: Array<{
      timeLabel: string;
      isBacktest: boolean;
      p10?: number;
      p90?: number;
      compareP50?: number;
    }> = [];

    if (this.mcBacktestEnabled) {
      const bt = mc.backtestSeries;
      const btPts: THREE.Vector3[] = [];
      const btSpanDays = Math.min(mc.horizonDays, 180);
      for (let i = 0; i < bt.length; i++) {
        const frac = (i / (bt.length - 1)) * splitFrac;
        const pt = mapAtFrac(frac, bt[i], 0.002);
        btPts.push(pt);
        if (i < bt.length - 1) {
          const daysAgo = Math.round((1 - i / (bt.length - 1)) * btSpanDays);
          unifiedSeries.push(bt[i]);
          unifiedPoints.push(pt);
          unifiedMeta.push({
            timeLabel: `-${daysAgo}d`,
            isBacktest: true,
          });
        }
      }
      const btCurve = new THREE.CatmullRomCurve3(btPts);
      addCurveTube(btCurve, backtestHex, 0.0036);

      // Vertical "Today" divider line between historical backtest and forecast fan
      const splitX = -CHART_W * 0.45 + splitFrac * RIBBON_W;
      const normSplit = splitX / (CHART_W * 0.5);
      const splitZ = normSplit * normSplit * CURVE_DEPTH + 0.025;
      const divGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(splitX, -RIBBON_H * 0.5, splitZ),
        new THREE.Vector3(splitX, RIBBON_H * 0.5, splitZ),
      ]);
      const divMat = new THREE.LineBasicMaterial({
        color: this.currentTheme === 'obsidian' ? 0xe2e8f0 : this.currentTheme === 'daylight' ? 0x475569 : 0x6f6252,
        transparent: true,
        opacity: 0.65,
      });
      const divLine = new THREE.Line(divGeo, divMat);
      divLine.renderOrder = 4;
      this.ribbonMeshGroup.add(divLine);
      this.dynamicGeos.push(divGeo);
      this.dynamicMats.push(divMat);
    }

    const count = mc.p50Series.length;
    const pts10: THREE.Vector3[] = [];
    const pts50: THREE.Vector3[] = [];
    const pts90: THREE.Vector3[] = [];
    const ptsCompare: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) {
      const localT = i / (count - 1);
      const frac = splitFrac + localT * (1 - splitFrac);
      const pt10 = mapAtFrac(frac, mc.p10Series[i], 0);
      const pt50 = mapAtFrac(frac, mc.p50Series[i], 0.004);
      const pt90 = mapAtFrac(frac, mc.p90Series[i], 0);
      pts10.push(pt10);
      pts50.push(pt50);
      pts90.push(pt90);
      let cmpVal: number | undefined;
      if (hasCompare && compareSeries) {
        cmpVal = compareSeries[i];
        ptsCompare.push(mapAtFrac(frac, cmpVal, 0.006));
      }

      const day = Math.round(localT * mc.horizonDays);
      unifiedSeries.push(mc.p50Series[i]);
      unifiedPoints.push(pt50);
      unifiedMeta.push({
        timeLabel: day === 0 ? 'Today' : `Day +${day}`,
        isBacktest: false,
        p10: mc.p10Series[i],
        p90: mc.p90Series[i],
        compareP50: cmpVal,
      });
    }

    this.activeSeries = unifiedSeries;
    this.activePoints = unifiedPoints;
    this.activeMeta = unifiedMeta;

    const curve10 = new THREE.CatmullRomCurve3(pts10);
    const curve50 = new THREE.CatmullRomCurve3(pts50);
    const curve90 = new THREE.CatmullRomCurve3(pts90);
    this.activeCurve = curve50;

    // Position the horizontal dashed reference line at the starting portfolio value
    const yNormStart = THREE.MathUtils.clamp((mc.currentEur - minVal) / span, 0, 1);
    this.alertGroup.position.y = baseY + 0.012 + yNormStart * (RIBBON_H - 0.024);
    this.alertGroup.visible = true;
    this.alertHit = mc.probProfitPct >= 50;
    this.alertLineMat.color.setHex(0x94a3b8);
    this.alertBeaconMat.color.setHex(goldHex);
    this.alertBeaconMat.emissive.setHex(goldHex);

    // 1. Translucent P10–P90 probability fan mesh
    const segs = 48;
    const verts = new Float32Array((segs + 1) * 2 * 3);
    const colors = new Float32Array((segs + 1) * 2 * 3);
    const indices: number[] = [];
    const cBull = new THREE.Color(bullHex);
    const cBear = new THREE.Color(bearHex);
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const top = curve90.getPoint(t);
      const bot = curve10.getPoint(t);
      const vBase = i * 2 * 3;
      verts[vBase] = top.x;
      verts[vBase + 1] = top.y;
      verts[vBase + 2] = top.z - 0.003;
      verts[vBase + 3] = bot.x;
      verts[vBase + 4] = bot.y;
      verts[vBase + 5] = bot.z - 0.003;

      colors[vBase] = cBull.r;
      colors[vBase + 1] = cBull.g;
      colors[vBase + 2] = cBull.b;
      colors[vBase + 3] = cBear.r;
      colors[vBase + 4] = cBear.g;
      colors[vBase + 5] = cBear.b;

      if (i < segs) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }
    const fanGeo = new THREE.BufferGeometry();
    fanGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    fanGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    fanGeo.setIndex(indices);
    fanGeo.computeVertexNormals();
    const fanMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: this.currentTheme === 'obsidian' ? 0.24 : 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fanMesh = new THREE.Mesh(fanGeo, fanMat);
    fanMesh.renderOrder = 2;
    this.ribbonMeshGroup.add(fanMesh);
    this.dynamicGeos.push(fanGeo);
    this.dynamicMats.push(fanMat);

    // 2. Three percentile curves (P90 Bull, P50 Median, P10 Bear)
    addCurveTube(curve90, bullHex, 0.0028);
    addCurveTube(curve50, goldHex, 0.0044);
    addCurveTube(curve10, bearHex, 0.0028);

    // 3. Optional Scenario B comparison curve overlay (Indigo)
    if (hasCompare && ptsCompare.length >= 2) {
      const curveCompare = new THREE.CatmullRomCurve3(ptsCompare);
      addCurveTube(curveCompare, compareHex, 0.0036);
    }
  }

  public setBalances(balances: Balances, rates: FxRates) {
    const eurVals = [
      balances.EUR * rates.EUR,
      balances.USDC * rates.USDC,
      balances.BTC * rates.BTC,
      balances.ETH * rates.ETH,
    ];
    const maxVal = Math.max(...eurVals, 1);
    for (let i = 0; i < 4; i++) {
      const ratio = Math.max(0.08, eurVals[i] / maxVal);
      this.targetBarHeights[i] = ratio * RIBBON_H;
    }
  }

  public setHovered(hovered: boolean) {
    this.isHovered = hovered;
    if (!hovered) {
      this.clearHoverScrub();
    }
  }

  public clearHoverScrub() {
    this.scrubGroup.visible = false;
    this.lastScrubIdx = -1;
  }

  public scrubWorldPoint(worldPoint: THREE.Vector3): {
    price: number;
    pctFromStart: number;
    timeLabel: string;
    isBacktest?: boolean;
    p10?: number;
    p90?: number;
    compareP50?: number;
    compareLabel?: string;
  } | null {
    if (this.activeSeries.length < 2 || this.activePoints.length < 2) return null;
    this._localHit.copy(worldPoint);
    this.group.worldToLocal(this._localHit);

    const startX = -CHART_W * 0.45;
    const t = THREE.MathUtils.clamp((this._localHit.x - startX) / RIBBON_W, 0, 1);
    const idx = Math.round(t * (this.activeSeries.length - 1));
    const pt = this.activePoints[idx];
    const price = this.activeSeries[idx];

    let timeLabel = 'Now';
    let isBacktest = false;
    let p10: number | undefined;
    let p90: number | undefined;
    let compareP50: number | undefined;
    let base = this.activeSeries[0] || price;

    if (this.activeMonteCarlo && this.activeMeta[idx]) {
      const m = this.activeMeta[idx];
      timeLabel = m.timeLabel;
      isBacktest = m.isBacktest;
      p10 = m.p10;
      p90 = m.p90;
      compareP50 = m.compareP50;
      base = isBacktest ? this.activeMonteCarlo.backtestSeries[0] || price : this.activeMonteCarlo.currentEur || price;
    } else {
      const totalHours =
        this.activeTimeframe === '24H' ? 24 : this.activeTimeframe === '30D' ? 720 : 168;
      const hoursAgo = Math.round((1 - idx / (this.activeSeries.length - 1)) * totalHours);
      if (hoursAgo > 0) {
        if (hoursAgo >= 48) {
          const d = Math.floor(hoursAgo / 24);
          const h = hoursAgo % 24;
          timeLabel = h > 0 ? `-${d}d ${h}h` : `-${d}d`;
        } else {
          timeLabel = `-${hoursAgo}h`;
        }
      }
    }
    const pct = base > 0 ? ((price - base) / base) * 100 : 0;

    this.scrubGroup.visible = true;
    const posAttr = this.scrubLineGeo.attributes.position as THREE.BufferAttribute;
    posAttr.setXYZ(0, pt.x, -RIBBON_H * 0.5, pt.z + 0.008);
    posAttr.setXYZ(1, pt.x, RIBBON_H * 0.5, pt.z + 0.008);
    posAttr.needsUpdate = true;

    this.scrubDot.position.set(pt.x, pt.y, pt.z + 0.01);
    const tipX = THREE.MathUtils.clamp(pt.x, -CHART_W * 0.34, CHART_W * 0.14);
    this.tooltipMesh.position.set(tipX, Math.min(RIBBON_H * 0.5 + 0.042, pt.y + 0.056), pt.z + 0.025);

    if (idx !== this.lastScrubIdx) {
      this.lastScrubIdx = idx;
      this.drawTooltipCanvas(price, pct, timeLabel, isBacktest, p10, p90, compareP50);
    }

    return {
      price,
      pctFromStart: pct,
      timeLabel,
      isBacktest,
      p10,
      p90,
      compareP50,
      compareLabel: this.mcCompareLabel || undefined,
    };
  }

  private drawTooltipCanvas(
    price: number,
    pct: number,
    timeLabel: string,
    isBacktest = false,
    p10?: number,
    p90?: number,
    compareP50?: number,
  ) {
    const ctx = this.tooltipCtx;
    const w = this.tooltipCanvas.width;
    const h = this.tooltipCanvas.height;
    const isLight = this.currentTheme !== 'obsidian';
    const isDaylight = this.currentTheme === 'daylight';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = isDaylight
      ? 'rgba(255, 255, 255, 0.97)'
      : isLight
        ? 'rgba(255, 250, 240, 0.96)'
        : 'rgba(9, 15, 28, 0.95)';
    ctx.strokeStyle = isBacktest
      ? '#0284c7'
      : isDaylight
        ? '#0284c7'
        : isLight
          ? '#9a6b16'
          : '#' + this.activeColor.getHexString();
    ctx.lineWidth = 4;

    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, 16);
    ctx.fill();
    ctx.stroke();

    const sign = pct >= 0 ? '+' : '';
    const deltaColor = pct >= 0 ? (isLight ? '#047857' : '#10b981') : isLight ? '#b91c1c' : '#f87171';

    if (this.activeMonteCarlo && isBacktest) {
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
      ctx.fillText(`BACKTEST  ·  ${timeLabel}`, 18, 32);

      ctx.fillStyle = isLight ? '#1f1b16' : '#f8fafc';
      ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
      ctx.fillText(`€${Math.round(price).toLocaleString('en-US')}`, 18, 70);

      ctx.fillStyle = deltaColor;
      ctx.font = 'bold 21px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${sign}${pct.toFixed(1)}%`, w - 18, 68);
      ctx.textAlign = 'left';
    } else if (this.activeMonteCarlo && typeof p10 === 'number' && typeof p90 === 'number') {
      ctx.fillStyle = isLight ? '#6f6252' : '#94a3b8';
      ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
      ctx.fillText(`MONTE CARLO  ·  ${timeLabel}`, 18, 30);

      ctx.fillStyle = isLight ? '#1f1b16' : '#f8fafc';
      ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
      ctx.fillText(`€${Math.round(price).toLocaleString('en-US')}`, 18, 62);

      ctx.fillStyle = deltaColor;
      ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${sign}${pct.toFixed(1)}%`, w - 18, 60);
      ctx.textAlign = 'left';

      ctx.fillStyle = isLight ? '#6f6252' : '#cbd5e1';
      ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
      if (typeof compareP50 === 'number') {
        const diff = compareP50 - price;
        const diffSign = diff >= 0 ? '+' : '';
        ctx.fillStyle = '#818cf8';
        ctx.fillText(
          `vs B €${Math.round(compareP50).toLocaleString('en-US')} (${diffSign}€${Math.round(diff).toLocaleString('en-US')})`,
          18,
          84,
        );
      } else {
        ctx.fillText(
          `P10 €${Math.round(p10).toLocaleString('en-US')}   ·   P90 €${Math.round(p90).toLocaleString('en-US')}`,
          18,
          84,
        );
      }
    } else {
      const priceStr =
        this.activeAsset === 'USDC'
          ? `€${price.toFixed(4)}`
          : `€${Math.round(price).toLocaleString('en-US')}`;

      ctx.fillStyle = isLight ? '#6f6252' : '#94a3b8';
      ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
      ctx.fillText(`${this.activeAsset}/EUR  ·  ${timeLabel}`, 20, 34);

      ctx.fillStyle = isLight ? '#1f1b16' : '#f8fafc';
      ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
      ctx.fillText(priceStr, 20, 74);

      ctx.fillStyle = deltaColor;
      ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${sign}${pct.toFixed(2)}%`, w - 20, 72);
      ctx.textAlign = 'left';
    }

    this.tooltipTex.needsUpdate = true;
  }

  public setBaseScale(scale: number) {
    this.baseScale = THREE.MathUtils.clamp(scale, 0.5, 1.5);
  }

  public update(dt: number) {
    const clampedDt = Math.min(dt, 0.05);
    this.elapsed += clampedDt;
    this.hoverAmount = THREE.MathUtils.damp(
      this.hoverAmount,
      this.isHovered ? 1 : 0,
      9,
      clampedDt,
    );

    this.group.scale.setScalar(this.baseScale * (1 + this.hoverAmount * 0.035));

    for (let i = 0; i < 4; i++) {
      this.currentBarHeights[i] = THREE.MathUtils.damp(
        this.currentBarHeights[i],
        this.targetBarHeights[i],
        7,
        clampedDt,
      );
      this.barMeshes[i].scale.y = Math.max(0.008, this.currentBarHeights[i]);
    }

    if (this.alertGroup.visible) {
      this.alertBeacon.rotation.y += clampedDt * (this.alertHit ? 3.2 : 1.4);
      const pulse = this.alertHit ? 1.25 + Math.sin(this.elapsed * 6) * 0.25 : 1.0;
      this.alertBeacon.scale.setScalar(pulse);
      this.alertBeaconMat.emissiveIntensity = this.alertHit
        ? 1.4 + Math.sin(this.elapsed * 6) * 0.6
        : 0.9;
    }

    if (this.activeCurve) {
      const t = (this.elapsed * 0.24) % 1;
      this.activeCurve.getPoint(t, this._tmpVec);
      this.pulseDot.position.copy(this._tmpVec);
      this.pulseDot.visible = true;
      (this.pulseDot.material as THREE.MeshBasicMaterial).color.lerpColors(
        this.activeColor,
        _whiteColor,
        0.55 + Math.sin(this.elapsed * 5) * 0.25,
      );
    } else {
      this.pulseDot.visible = false;
    }
  }

  public dispose() {
    this.tooltipTex.dispose();
    this.dynamicGeos.forEach((g) => g.dispose());
    this.dynamicMats.forEach((m) => m.dispose());
    this.staticGeos.forEach((g) => g.dispose());
    this.staticMats.forEach((m) => m.dispose());
  }
}
