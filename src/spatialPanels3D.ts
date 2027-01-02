import * as THREE from 'three';
import type {AssetSymbol, Balances, FxRates, RailId, ThemeMode, TreasuryBalances} from './types.ts';

// Pre-allocated scratch helpers (zero GC inside per-frame update).
const _vec3 = new THREE.Vector3();
const _targetColor = new THREE.Color();

export interface SpatialPanelSpec {
  id: string;
  cluster: 'crypto' | 'iban';
  railId: RailId;
  chartAsset?: Exclude<AssetSymbol, 'EUR'>;
  shortTitle: string;
  badge: string;
  accentColor: string;
  offset: THREE.Vector3;
  rotX: number;
  rotY: number;
}

export interface SpatialPanelTelemetry {
  balances: Balances;
  treasuryBalances: TreasuryBalances;
  rates: FxRates;
  activeRailId: RailId;
  liveMode: boolean;
  gatewayMode: 'sandbox' | 'live' | 'offline';
  stripeConnected: boolean;
  btcChangePct: number;
  ethChangePct: number;
  usdcChangePct: number;
}

interface ConduitPacket {
  mesh: THREE.Mesh;
  curve: THREE.QuadraticBezierCurve3;
  progress: number;
  speed: number;
  active: boolean;
}

interface PanelNode {
  spec: SpatialPanelSpec;
  pivot: THREE.Group;
  hitTarget: THREE.Mesh;
  frameMat: THREE.MeshStandardMaterial;
  trimMat: THREE.MeshStandardMaterial;
  screenMat: THREE.MeshBasicMaterial;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  conduitMat: THREE.MeshStandardMaterial;
  conduitCurve: THREE.QuadraticBezierCurve3;
  hoverAmount: number;
  activeAmount: number;
  hovered: boolean;
  selected: boolean;
  baseY: number;
  baseRotX: number;
  baseRotY: number;
  packets: ConduitPacket[];
}

const PANEL_W = 0.215;
const PANEL_H = 0.128;
const PANEL_D = 0.014;

/**
 * Six ergonomic interactive 3D console blades arranged symmetrically along the
 * cockpit arc flanking the NeuralVault:
 *  - Left wing: Crypto settlement rails (BTC, ETH, USDC)
 *  - Right wing: IBAN / Fiat & Commerce rails (SEPA Instant, SWIFT FX, Stripe Connect)
 */
const PANEL_SPECS: SpatialPanelSpec[] = [
  {
    id: 'pod_btc',
    cluster: 'crypto',
    railId: 'btc_to_iban',
    chartAsset: 'BTC',
    shortTitle: 'BTC',
    badge: 'CRYPTO RAIL',
    accentColor: '#f59e0b',
    offset: new THREE.Vector3(-0.92, -0.52, 0.44),
    rotX: -0.3,
    rotY: 0.32,
  },
  {
    id: 'pod_eth',
    cluster: 'crypto',
    railId: 'eth_to_iban',
    chartAsset: 'ETH',
    shortTitle: 'ETH',
    badge: 'CRYPTO RAIL',
    accentColor: '#818cf8',
    offset: new THREE.Vector3(-0.65, -0.54, 0.39),
    rotX: -0.3,
    rotY: 0.21,
  },
  {
    id: 'pod_usdc',
    cluster: 'crypto',
    railId: 'usdc_to_iban',
    chartAsset: 'USDC',
    shortTitle: 'USDC',
    badge: 'STABLE L2',
    accentColor: '#38bdf8',
    offset: new THREE.Vector3(-0.39, -0.555, 0.36),
    rotX: -0.3,
    rotY: 0.1,
  },
  {
    id: 'pod_sepa',
    cluster: 'iban',
    railId: 'sepa_instant',
    shortTitle: 'SEPA',
    badge: 'IBAN INSTANT',
    accentColor: '#10b981',
    offset: new THREE.Vector3(0.39, -0.555, 0.36),
    rotX: -0.3,
    rotY: -0.1,
  },
  {
    id: 'pod_swift',
    cluster: 'iban',
    railId: 'swift_lowfee',
    shortTitle: 'SWIFT',
    badge: 'FX IBAN',
    accentColor: '#d4af37',
    offset: new THREE.Vector3(0.65, -0.54, 0.39),
    rotX: -0.3,
    rotY: -0.21,
  },
  {
    id: 'pod_stripe',
    cluster: 'iban',
    railId: 'stripe_connect',
    shortTitle: 'STRIPE',
    badge: 'CONNECT V2',
    accentColor: '#0ea5e9',
    offset: new THREE.Vector3(0.92, -0.52, 0.44),
    rotX: -0.3,
    rotY: -0.32,
  },
];

function createRoundedFrameGeometry(w: number, h: number, r: number, depth: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.0035,
    bevelSize: 0.0035,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.center();
  return geo;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Interactive 3D Crypto & IBAN Payout Panel Dock.
 * Uses XR Blocks object hover/select events via each node's invisible `hitTarget`
 * (no extra raycaster). Selecting a panel switches the active payout rail, updates
 * the 3D ribbon chart asset (for crypto panels), and launches pulse packets along
 * a 3D Bezier conduit straight into the central NeuralVault.
 */
export class SpatialPanels3D {
  readonly group = new THREE.Group();

  private nodes: PanelNode[] = [];
  private hitMap = new Map<THREE.Object3D, PanelNode>();
  private ownedGeometries: THREE.BufferGeometry[] = [];
  private packetMats: THREE.MeshBasicMaterial[] = [];
  private theme: ThemeMode = 'obsidian';
  private elapsed = 0;
  private lastTelemetry: SpatialPanelTelemetry | null = null;
  private vaultHubPos = new THREE.Vector3(0, -0.45, 0.28);
  private baseScaleTarget = 1;

  constructor() {
    this.group.name = 'Interactive 3D Payout Rail Panels';

    const frameGeo = createRoundedFrameGeometry(PANEL_W, PANEL_H, 0.014, PANEL_D);
    const screenGeo = new THREE.PlaneGeometry(PANEL_W - 0.016, PANEL_H - 0.016);
    const trimGeo = new THREE.BoxGeometry(PANEL_W * 0.72, 0.0055, 0.005);
    const hitGeo = new THREE.BoxGeometry(PANEL_W + 0.025, PANEL_H + 0.025, 0.045);
    const packetGeo = new THREE.SphereGeometry(0.0085, 10, 10);
    const footGeo = new THREE.CylinderGeometry(0.012, 0.02, 0.075, 12);

    this.ownedGeometries.push(frameGeo, screenGeo, trimGeo, hitGeo, packetGeo, footGeo);

    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const footMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.78,
      roughness: 0.28,
    });
    // Store footMat via hitMap-independent array? Attach cleanly via packetMats? Better keep separate dispose.
    this.sharedMaterials.push(hitMat, footMat);

    PANEL_SPECS.forEach((spec) => {
      const pivot = new THREE.Group();
      pivot.name = `3D Panel · ${spec.shortTitle}`;
      pivot.position.copy(spec.offset);
      pivot.rotation.set(spec.rotX, spec.rotY, 0);

      // Anodized beveled chassis frame.
      const frameMat = new THREE.MeshStandardMaterial({
        color: 0x152033,
        metalness: 0.82,
        roughness: 0.24,
      });
      const frameMesh = new THREE.Mesh(frameGeo, frameMat);
      frameMesh.castShadow = true;
      frameMesh.receiveShadow = true;
      pivot.add(frameMesh);

      // Sleek metallic kickstand strut anchoring the blade toward the deck.
      const footMesh = new THREE.Mesh(footGeo, footMat);
      footMesh.position.set(0, -PANEL_H * 0.45, -0.028);
      footMesh.rotation.x = 0.42;
      pivot.add(footMesh);

      // Crisp procedural telemetry canvas screen.
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 304;
      const ctx = canvas.getContext('2d')!;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;

      const screenMat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
      });
      const screenMesh = new THREE.Mesh(screenGeo, screenMat);
      screenMesh.position.z = PANEL_D * 0.5 + 0.0046;
      pivot.add(screenMesh);

      // Luminous top edge accent bar.
      const trimMat = new THREE.MeshStandardMaterial({
        color: spec.accentColor,
        emissive: spec.accentColor,
        emissiveIntensity: 0.55,
        metalness: 0.5,
        roughness: 0.2,
      });
      const topTrim = new THREE.Mesh(trimGeo, trimMat);
      topTrim.position.set(0, PANEL_H * 0.5 - 0.001, PANEL_D * 0.5 + 0.003);
      pivot.add(topTrim);

      // Invisible enlarged hit target for crisp XR ray / mouse selection.
      const hitTarget = new THREE.Mesh(hitGeo, hitMat);
      hitTarget.name = `HitTarget · ${spec.shortTitle}`;
      hitTarget.userData = {panelId: spec.id, railId: spec.railId, chartAsset: spec.chartAsset};
      pivot.add(hitTarget);

      // Curved Bezier conduit linking this blade's rear dock straight into the NeuralVault hub.
      const start = spec.offset.clone();
      start.y -= 0.04;
      start.z -= 0.015;
      const mid = start.clone().lerp(this.vaultHubPos, 0.52);
      mid.y -= 0.05;
      mid.z += 0.06;
      const conduitCurve = new THREE.QuadraticBezierCurve3(start, mid, this.vaultHubPos.clone());
      const conduitGeo = new THREE.TubeGeometry(conduitCurve, 22, 0.0042, 8, false);
      this.ownedGeometries.push(conduitGeo);

      const conduitMat = new THREE.MeshStandardMaterial({
        color: spec.accentColor,
        emissive: spec.accentColor,
        emissiveIntensity: 0.25,
        metalness: 0.45,
        roughness: 0.3,
        transparent: true,
        opacity: 0.48,
      });
      const conduitMesh = new THREE.Mesh(conduitGeo, conduitMat);
      (conduitMesh as THREE.Object3D & {xb?: {pointerEvents?: string}}).xb = {
        pointerEvents: 'none',
      };
      this.group.add(conduitMesh);

      // Pooled packet spheres traveling along each conduit.
      const packetMat = new THREE.MeshBasicMaterial({
        color: spec.accentColor,
        transparent: true,
        opacity: 0.92,
      });
      this.packetMats.push(packetMat);

      const packets: ConduitPacket[] = [];
      for (let p = 0; p < 2; p++) {
        const mesh = new THREE.Mesh(packetGeo, packetMat);
        mesh.visible = false;
        (mesh as THREE.Object3D & {xb?: {pointerEvents?: string}}).xb = {
          pointerEvents: 'none',
        };
        this.group.add(mesh);
        packets.push({
          mesh,
          curve: conduitCurve,
          progress: p * 0.5,
          speed: 0.85,
          active: false,
        });
      }

      // Prevent decorative sub-meshes from hijacking ray hits from the hitTarget.
      [frameMesh, footMesh, screenMesh, topTrim].forEach((m) => {
        (m as THREE.Object3D & {xb?: {pointerEvents?: string}}).xb = {pointerEvents: 'none'};
      });

      this.group.add(pivot);

      const node: PanelNode = {
        spec,
        pivot,
        hitTarget,
        frameMat,
        trimMat,
        screenMat,
        canvas,
        ctx,
        texture,
        conduitMat,
        conduitCurve,
        hoverAmount: 0,
        activeAmount: 0,
        hovered: false,
        selected: false,
        baseY: spec.offset.y,
        baseRotX: spec.rotX,
        baseRotY: spec.rotY,
        packets,
      };
      this.nodes.push(node);
      this.hitMap.set(hitTarget, node);
      this.renderNodeCanvas(node, null);
    });
  }

  private sharedMaterials: THREE.Material[] = [];

  setLayoutOffsets(baseY: number, baseZ: number, compact: boolean) {
    this.group.position.set(0, baseY + (compact ? 0.03 : 0), baseZ + (compact ? 0.02 : 0));
    this.group.scale.setScalar(compact ? 0.84 : 1);
    this.baseScaleTarget = 1;
    this.nodes.forEach((node) => {
      node.pivot.position.copy(node.spec.offset);
      node.baseY = node.spec.offset.y;
    });
  }

  matchHitTarget(object: THREE.Object3D | null | undefined): SpatialPanelSpec | null {
    if (!object) return null;
    const node = this.hitMap.get(object);
    return node ? node.spec : null;
  }

  setHovered(object: THREE.Object3D | null | undefined, hovered: boolean) {
    if (!object) return;
    const node = this.hitMap.get(object);
    if (!node || node.hovered === hovered) return;
    node.hovered = hovered;
    this.renderNodeCanvas(node, this.lastTelemetry);
  }

  triggerBurst(railId: RailId) {
    const node = this.nodes.find((n) => n.spec.railId === railId);
    if (!node) return;
    node.packets.forEach((pkt, idx) => {
      pkt.active = true;
      pkt.progress = idx * -0.22;
      pkt.speed = 1.15;
      pkt.mesh.visible = true;
    });
  }

  setTheme(mode: ThemeMode) {
    this.theme = mode;
    const frameHex =
      mode === 'daylight' ? 0xe2e8f0 : mode === 'champagne' ? 0xd9cdb6 : 0x152033;
    const frameRough = mode === 'obsidian' ? 0.24 : 0.36;
    const frameMetal = mode === 'obsidian' ? 0.82 : 0.42;

    this.nodes.forEach((node) => {
      node.frameMat.color.setHex(frameHex);
      node.frameMat.roughness = frameRough;
      node.frameMat.metalness = frameMetal;
      this.renderNodeCanvas(node, this.lastTelemetry);
    });
  }

  updateTelemetry(telemetry: SpatialPanelTelemetry) {
    this.lastTelemetry = telemetry;
    this.nodes.forEach((node) => {
      node.selected = node.spec.railId === telemetry.activeRailId;
      this.renderNodeCanvas(node, telemetry);
    });
  }

  private renderNodeCanvas(node: PanelNode, telemetry: SpatialPanelTelemetry | null) {
    const {ctx, canvas, spec, selected, hovered} = node;
    const w = canvas.width;
    const h = canvas.height;
    const mode = this.theme;

    const bgTop =
      mode === 'daylight' ? '#f8fafc' : mode === 'champagne' ? '#faf5eb' : '#0b1424';
    const bgBot =
      mode === 'daylight' ? '#e8eef5' : mode === 'champagne' ? '#ede4d3' : '#060c18';
    const textMain =
      mode === 'daylight' ? '#0f172a' : mode === 'champagne' ? '#1f1b16' : '#f8fafc';
    const textSub =
      mode === 'daylight' ? '#475569' : mode === 'champagne' ? '#5e5140' : '#94a3b8';

    ctx.clearRect(0, 0, w, h);

    // Glass screen backdrop with subtle vertical gradient.
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, bgTop);
    grad.addColorStop(1, bgBot);
    drawRoundedRect(ctx, 4, 4, w - 8, h - 8, 26);
    ctx.fillStyle = grad;
    ctx.fill();

    // Accent border ring illuminated on active/hover state.
    ctx.lineWidth = selected ? 7 : hovered ? 5 : 2.5;
    ctx.strokeStyle = selected || hovered ? spec.accentColor : `${spec.accentColor}55`;
    ctx.stroke();

    // Subtle top accent radial glow.
    const glow = ctx.createRadialGradient(w * 0.16, h * 0.14, 10, w * 0.16, h * 0.14, 210);
    glow.addColorStop(0, `${spec.accentColor}${selected ? '3d' : hovered ? '2b' : '1a'}`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(6, 6, w - 12, h - 12);

    // Category badge.
    ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = spec.accentColor;
    ctx.fillText(spec.badge, 30, 48);

    // Status pill dot at top right.
    const pillLabel = selected ? 'ACTIVE' : hovered ? 'SELECT' : spec.cluster === 'crypto' ? 'SPOT' : 'READY';
    ctx.font = 'bold 19px system-ui, -apple-system, sans-serif';
    const pillW = ctx.measureText(pillLabel).width + 34;
    drawRoundedRect(ctx, w - pillW - 26, 22, pillW, 38, 12);
    ctx.fillStyle = selected ? spec.accentColor : `${spec.accentColor}26`;
    ctx.fill();
    ctx.fillStyle = selected ? (mode === 'obsidian' ? '#04101d' : '#ffffff') : spec.accentColor;
    ctx.fillText(pillLabel, w - pillW - 9, 48);

    // Bold primary rail/asset title.
    ctx.font = '800 58px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = textMain;
    ctx.fillText(spec.shortTitle, 30, 126);

    // Primary dynamic telemetry readout.
    let headline = '—';
    let subline = 'Tap to switch rail';
    let trendColor = textSub;

    if (telemetry) {
      if (spec.id === 'pod_btc') {
        const pct = telemetry.btcChangePct;
        headline = `€${Math.round(telemetry.rates.BTC).toLocaleString('en-US')}`;
        subline = `${telemetry.balances.BTC.toFixed(4)} BTC  ·  ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
        trendColor = pct >= 0 ? '#10b981' : '#f87171';
      } else if (spec.id === 'pod_eth') {
        const pct = telemetry.ethChangePct;
        headline = `€${Math.round(telemetry.rates.ETH).toLocaleString('en-US')}`;
        subline = `${telemetry.balances.ETH.toFixed(3)} ETH  ·  ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
        trendColor = pct >= 0 ? '#10b981' : '#f87171';
      } else if (spec.id === 'pod_usdc') {
        const pct = telemetry.usdcChangePct;
        headline = `€${telemetry.rates.USDC.toFixed(3)}`;
        subline = `${telemetry.balances.USDC.toLocaleString('en-US', {maximumFractionDigits: 0})} USDC  ·  L2 Instant`;
        trendColor = pct >= 0 ? '#10b981' : textSub;
      } else if (spec.id === 'pod_sepa') {
        headline = `€${Math.round(telemetry.balances.EUR).toLocaleString('en-US')}`;
        subline = telemetry.gatewayMode === 'offline' ? 'ISO 20022 · Instant' : `Gateway ${telemetry.gatewayMode.toUpperCase()} · Instant`;
        trendColor = '#10b981';
      } else if (spec.id === 'pod_swift') {
        const usd = Math.round(telemetry.treasuryBalances.USD).toLocaleString('en-US');
        const gbp = Math.round(telemetry.treasuryBalances.GBP).toLocaleString('en-US');
        headline = `$${usd}`;
        subline = `£${gbp} GBP · FX ${telemetry.rates.eurToUsd.toFixed(3)}`;
        trendColor = spec.accentColor;
      } else if (spec.id === 'pod_stripe') {
        headline = telemetry.stripeConnected ? 'LINKED' : 'SANDBOX';
        subline = telemetry.liveMode ? 'Live IBAN Auth ON' : 'Storefront & Payouts';
        trendColor = telemetry.stripeConnected ? '#10b981' : spec.accentColor;
      }
    }

    ctx.font = '700 42px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = textMain;
    ctx.fillText(headline, 30, 198);

    // Divider line.
    ctx.fillStyle = mode === 'obsidian' ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.12)';
    ctx.fillRect(30, 222, w - 60, 2);

    // Footer subline.
    ctx.font = '600 24px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = trendColor;
    ctx.fillText(subline, 30, 262);

    node.texture.needsUpdate = true;
  }

  update(dt: number) {
    const safeDt = Math.min(dt, 0.05);
    this.elapsed += safeDt;

    this.nodes.forEach((node, idx) => {
      const targetHover = node.hovered ? 1 : 0;
      const targetActive = node.selected ? 1 : 0;
      node.hoverAmount = THREE.MathUtils.damp(node.hoverAmount, targetHover, 9, safeDt);
      node.activeAmount = THREE.MathUtils.damp(node.activeAmount, targetActive, 8, safeDt);

      // Gentle alive hover float + lift on selection/hover.
      const bob = Math.sin(this.elapsed * 1.4 + idx * 0.72) * 0.004;
      node.pivot.position.y =
        node.baseY + bob + node.hoverAmount * 0.02 + node.activeAmount * 0.016;

      // Tilt slightly toward viewer when hovered or active.
      node.pivot.rotation.x = THREE.MathUtils.lerp(
        node.baseRotX,
        -0.14,
        Math.max(node.hoverAmount, node.activeAmount * 0.65),
      );
      node.pivot.rotation.y = node.baseRotY;

      const scaleBoost = 1 + node.hoverAmount * 0.075 + node.activeAmount * 0.04;
      node.pivot.scale.setScalar(
        THREE.MathUtils.damp(node.pivot.scale.x, this.baseScaleTarget * scaleBoost, 10, safeDt),
      );

      // Emissive trim & conduit brightness.
      _targetColor.set(node.spec.accentColor);
      node.trimMat.emissiveIntensity = 0.35 + node.hoverAmount * 0.9 + node.activeAmount * 1.1;
      node.conduitMat.emissiveIntensity =
        0.14 + node.hoverAmount * 0.45 + node.activeAmount * 0.95;
      node.conduitMat.opacity = 0.28 + node.hoverAmount * 0.32 + node.activeAmount * 0.42;

      // Continuous subtle ambient packet flow on the active rail's conduit.
      node.packets.forEach((pkt, pIdx) => {
        if (node.selected && !pkt.active && pIdx === 0) {
          pkt.active = true;
          pkt.progress = 0;
          pkt.speed = 0.62;
          pkt.mesh.visible = true;
        }
        if (!pkt.active) return;

        pkt.progress += pkt.speed * safeDt;
        if (pkt.progress > 1) {
          if (node.selected) {
            pkt.progress = pIdx * -0.3;
            pkt.speed = 0.62;
          } else {
            pkt.active = false;
            pkt.mesh.visible = false;
            return;
          }
        }
        if (pkt.progress >= 0) {
          pkt.curve.getPoint(pkt.progress, _vec3);
          pkt.mesh.position.copy(_vec3);
          pkt.mesh.visible = true;
          const pulse = Math.sin(pkt.progress * Math.PI);
          pkt.mesh.scale.setScalar(0.65 + pulse * 0.85);
        } else {
          pkt.mesh.visible = false;
        }
      });
    });
  }

  dispose() {
    this.ownedGeometries.forEach((g) => g.dispose());
    this.ownedGeometries = [];
    this.sharedMaterials.forEach((m) => m.dispose());
    this.sharedMaterials = [];
    this.packetMats.forEach((m) => m.dispose());
    this.packetMats = [];
    this.nodes.forEach((node) => {
      node.frameMat.dispose();
      node.trimMat.dispose();
      node.screenMat.dispose();
      node.texture.dispose();
      node.conduitMat.dispose();
    });
    this.nodes = [];
    this.hitMap.clear();
  }
}
