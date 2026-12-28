import * as THREE from 'three';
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
  private currentTheme: 'obsidian' | 'champagne' = 'obsidian';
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

  public setTheme(mode: 'obsidian' | 'champagne') {
    this.currentTheme = mode;
    const isLight = mode === 'champagne';
    this.plateMat.color.setHex(isLight ? 0xf5efe3 : 0x0b1220);
    this.plateMat.opacity = isLight ? 0.88 : 0.78;
    this.railMat.color.setHex(isLight ? 0xb4945c : 0x334155);
    this.gridMat.color.setHex(isLight ? 0x8a7556 : 0x64748b);
    this.gridMat.opacity = isLight ? 0.25 : 0.28;
    this.scrubLineMat.color.setHex(isLight ? 0x1f1b16 : 0xffffff);
    this.lastScrubIdx = -1;
  }

  public setSeries(
    asset: Exclude<AssetSymbol, 'EUR'>,
    series: number[],
    alertTargetEur?: number,
    alertEnabled = false,
    timeframe: '24H' | '7D' | '30D' = '7D',
  ) {
    // Clean up previous ribbon geometry/materials
    this.ribbonMeshGroup.children.slice().forEach((c) => {
      this.ribbonMeshGroup.remove(c);
    });
    this.dynamicGeos.forEach((g) => g.dispose());
    this.dynamicMats.forEach((m) => m.dispose());
    this.dynamicGeos = [];
    this.dynamicMats = [];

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
  } | null {
    if (this.activeSeries.length < 2 || this.activePoints.length < 2) return null;
    this._localHit.copy(worldPoint);
    this.group.worldToLocal(this._localHit);

    const startX = -CHART_W * 0.45;
    const t = THREE.MathUtils.clamp((this._localHit.x - startX) / RIBBON_W, 0, 1);
    const idx = Math.round(t * (this.activeSeries.length - 1));
    const pt = this.activePoints[idx];
    const price = this.activeSeries[idx];
    const base = this.activeSeries[0] || price;
    const pct = base > 0 ? ((price - base) / base) * 100 : 0;

    const totalHours =
      this.activeTimeframe === '24H' ? 24 : this.activeTimeframe === '30D' ? 720 : 168;
    const hoursAgo = Math.round((1 - idx / (this.activeSeries.length - 1)) * totalHours);
    let timeLabel = 'Now';
    if (hoursAgo > 0) {
      if (hoursAgo >= 48) {
        const d = Math.floor(hoursAgo / 24);
        const h = hoursAgo % 24;
        timeLabel = h > 0 ? `-${d}d ${h}h` : `-${d}d`;
      } else {
        timeLabel = `-${hoursAgo}h`;
      }
    }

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
      this.drawTooltipCanvas(price, pct, timeLabel);
    }

    return {price, pctFromStart: pct, timeLabel};
  }

  private drawTooltipCanvas(price: number, pct: number, timeLabel: string) {
    const ctx = this.tooltipCtx;
    const w = this.tooltipCanvas.width;
    const h = this.tooltipCanvas.height;
    const isLight = this.currentTheme === 'champagne';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = isLight ? 'rgba(255, 250, 240, 0.96)' : 'rgba(9, 15, 28, 0.95)';
    ctx.strokeStyle = isLight ? '#9a6b16' : '#' + this.activeColor.getHexString();
    ctx.lineWidth = 4;

    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, 16);
    ctx.fill();
    ctx.stroke();

    const priceStr =
      this.activeAsset === 'USDC'
        ? `€${price.toFixed(4)}`
        : `€${Math.round(price).toLocaleString('en-US')}`;
    const sign = pct >= 0 ? '+' : '';
    const deltaColor = pct >= 0 ? (isLight ? '#047857' : '#10b981') : isLight ? '#b91c1c' : '#f87171';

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
