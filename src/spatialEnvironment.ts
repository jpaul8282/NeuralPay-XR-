import * as THREE from 'three';
import type {ThemeMode} from './types.ts';

// Pre-allocated scratch helpers (zero GC inside per-frame update).
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

const PILLAR_COUNT = 28;
const MOTE_COUNT = 64;

interface StageThemeColors {
  deckTop: string;
  ringPrimary: string;
  ringSecondary: string;
  pillarColor: number;
  pillarEmissive: number;
  deckMetal: number;
  deckBase: number;
  conduitBase: number;
  conduitActive: number;
  moteColor: number;
  haloAlpha: number;
}

const STAGE_THEMES: Record<ThemeMode, StageThemeColors> = {
  obsidian: {
    deckTop: '#0b1322',
    ringPrimary: 'rgba(56, 189, 248, 0.42)',
    ringSecondary: 'rgba(212, 175, 55, 0.22)',
    pillarColor: 0x162238,
    pillarEmissive: 0x0ea5e9,
    deckMetal: 0x18253a,
    deckBase: 0x0a101d,
    conduitBase: 0x1e3a5f,
    conduitActive: 0x38bdf8,
    moteColor: 0x7dd3fc,
    haloAlpha: 0.42,
  },
  daylight: {
    deckTop: '#edf2f7',
    ringPrimary: 'rgba(2, 132, 199, 0.34)',
    ringSecondary: 'rgba(5, 150, 105, 0.2)',
    pillarColor: 0xdbe4ee,
    pillarEmissive: 0x0284c7,
    deckMetal: 0xcbd5e1,
    deckBase: 0xe2e8f0,
    conduitBase: 0x94a3b8,
    conduitActive: 0x0284c7,
    moteColor: 0x0ea5e9,
    haloAlpha: 0.28,
  },
  champagne: {
    deckTop: '#ede4d3',
    ringPrimary: 'rgba(154, 107, 22, 0.34)',
    ringSecondary: 'rgba(4, 120, 87, 0.22)',
    pillarColor: 0xd7cbb5,
    pillarEmissive: 0xb45309,
    deckMetal: 0xc7b89c,
    deckBase: 0xe4dac6,
    conduitBase: 0xa69478,
    conduitActive: 0x9a6b16,
    moteColor: 0xd4af37,
    haloAlpha: 0.3,
  },
};

function createStageDeckTexture(theme: ThemeMode): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const pal = STAGE_THEMES[theme];

  ctx.clearRect(0, 0, size, size);

  // Radial vignette plate fading smoothly to transparent at the edge.
  const baseGrad = ctx.createRadialGradient(cx, cy, size * 0.04, cx, cy, size * 0.49);
  if (theme === 'obsidian') {
    baseGrad.addColorStop(0, 'rgba(15, 23, 42, 0.86)');
    baseGrad.addColorStop(0.45, 'rgba(11, 19, 34, 0.62)');
    baseGrad.addColorStop(0.78, 'rgba(9, 15, 28, 0.22)');
    baseGrad.addColorStop(1, 'rgba(9, 15, 28, 0)');
  } else if (theme === 'champagne') {
    baseGrad.addColorStop(0, 'rgba(244, 236, 222, 0.82)');
    baseGrad.addColorStop(0.48, 'rgba(235, 224, 204, 0.52)');
    baseGrad.addColorStop(0.8, 'rgba(225, 212, 190, 0.16)');
    baseGrad.addColorStop(1, 'rgba(225, 212, 190, 0)');
  } else {
    baseGrad.addColorStop(0, 'rgba(248, 250, 252, 0.82)');
    baseGrad.addColorStop(0.48, 'rgba(226, 232, 240, 0.48)');
    baseGrad.addColorStop(0.8, 'rgba(203, 213, 225, 0.16)');
    baseGrad.addColorStop(1, 'rgba(203, 213, 225, 0)');
  }
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // Concentric precision telemetry rings.
  const radii = [0.14, 0.22, 0.3, 0.38, 0.45];
  radii.forEach((frac, idx) => {
    ctx.beginPath();
    ctx.arc(cx, cy, size * frac, 0, Math.PI * 2);
    ctx.strokeStyle = idx % 2 === 0 ? pal.ringPrimary : pal.ringSecondary;
    ctx.lineWidth = idx === 2 ? 2.5 : 1.4;
    if (idx === 1 || idx === 3) {
      ctx.setLineDash([10, 12]);
    } else {
      ctx.setLineDash([]);
    }
    ctx.stroke();
  });
  ctx.setLineDash([]);

  // Subtle polar spokes.
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const isMajor = i % 3 === 0;
    const r0 = size * (isMajor ? 0.14 : 0.22);
    const r1 = size * (isMajor ? 0.45 : 0.38);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.strokeStyle = isMajor ? pal.ringPrimary : pal.ringSecondary;
    ctx.globalAlpha = isMajor ? 0.45 : 0.2;
    ctx.lineWidth = isMajor ? 1.5 : 1;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Degree compass ticks on outer perimeter ring.
  for (let i = 0; i < 72; i++) {
    const angle = (i / 72) * Math.PI * 2;
    const r0 = size * (i % 6 === 0 ? 0.422 : 0.436);
    const r1 = size * 0.448;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.strokeStyle = i % 6 === 0 ? pal.ringPrimary : pal.ringSecondary;
    ctx.lineWidth = i % 6 === 0 ? 2 : 1;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createGlowRingTexture(theme: ThemeMode): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const grad = ctx.createRadialGradient(cx, cy, size * 0.08, cx, cy, size * 0.5);
  if (theme === 'obsidian') {
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.36)');
    grad.addColorStop(0.45, 'rgba(16, 185, 129, 0.14)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  } else if (theme === 'champagne') {
    grad.addColorStop(0, 'rgba(212, 175, 55, 0.28)');
    grad.addColorStop(0.5, 'rgba(154, 107, 22, 0.08)');
    grad.addColorStop(1, 'rgba(246, 240, 229, 0)');
  } else {
    grad.addColorStop(0, 'rgba(14, 165, 233, 0.22)');
    grad.addColorStop(0.5, 'rgba(5, 150, 105, 0.08)');
    grad.addColorStop(1, 'rgba(248, 250, 252, 0)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function markPassThrough(object: THREE.Object3D) {
  object.traverse((child) => {
    const xbTarget = child as THREE.Object3D & {xb?: {pointerEvents?: string}};
    xbTarget.xb = {...(xbTarget.xb ?? {}), pointerEvents: 'none'};
  });
}

interface MoteState {
  radius: number;
  angle: number;
  speed: number;
  baseY: number;
  ampY: number;
  phase: number;
  scale: number;
}

/**
 * Grounded procedural architectural spatial stage, curved floor guide arcs,
 * amphitheater telemetry pillars (InstancedMesh), and ambient liquidity motes.
 * Entirely decorative (`pointerEvents: 'none'`) so XR reticles pass straight through.
 */
export class SpatialEnvironment {
  readonly group = new THREE.Group();

  private deckTexture: THREE.CanvasTexture;
  private haloTexture: THREE.CanvasTexture;
  private deckMat: THREE.MeshBasicMaterial;
  private haloMat: THREE.MeshBasicMaterial;
  private daisMat: THREE.MeshStandardMaterial;
  private rimMat: THREE.MeshStandardMaterial;
  private pillarMat: THREE.MeshStandardMaterial;
  private moteMat: THREE.MeshBasicMaterial;
  private conduitMats: THREE.MeshStandardMaterial[] = [];

  private pillarMesh: THREE.InstancedMesh;
  private moteMesh: THREE.InstancedMesh;
  private scanRing: THREE.Mesh;
  private scanRingMat: THREE.MeshBasicMaterial;

  private pillarBaseHeights: number[] = [];
  private pillarAngles: number[] = [];
  private pillarRadii: number[] = [];
  private motes: MoteState[] = [];

  private ownedGeometries: THREE.BufferGeometry[] = [];
  private elapsed = 0;
  private accentColor = new THREE.Color(0x10b981);
  private theme: ThemeMode = 'obsidian';

  constructor() {
    this.group.name = 'NeuralPay Spatial Stage';

    // 1. Translucent radial holographic stage floor plane.
    this.deckTexture = createStageDeckTexture('obsidian');
    const deckGeo = new THREE.PlaneGeometry(3.4, 3.4);
    deckGeo.rotateX(-Math.PI / 2);
    this.ownedGeometries.push(deckGeo);

    this.deckMat = new THREE.MeshBasicMaterial({
      map: this.deckTexture,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const deckMesh = new THREE.Mesh(deckGeo, this.deckMat);
    deckMesh.position.y = 0.002;
    this.group.add(deckMesh);

    // 2. Soft vault-centered ambient glow disc on the deck floor.
    this.haloTexture = createGlowRingTexture('obsidian');
    const haloGeo = new THREE.PlaneGeometry(1.9, 1.9);
    haloGeo.rotateX(-Math.PI / 2);
    this.ownedGeometries.push(haloGeo);

    this.haloMat = new THREE.MeshBasicMaterial({
      map: this.haloTexture,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    haloMesh.position.set(0, 0.006, 0.14);
    this.group.add(haloMesh);

    // 3. Sculpted beveled architectural dais ring framing the cockpit desk.
    const daisProfile = [
      new THREE.Vector2(0.0, -0.055),
      new THREE.Vector2(0.98, -0.055),
      new THREE.Vector2(1.06, -0.025),
      new THREE.Vector2(1.04, 0.0),
      new THREE.Vector2(0.76, 0.0),
      new THREE.Vector2(0.72, -0.012),
      new THREE.Vector2(0.0, -0.012),
    ];
    const daisGeo = new THREE.LatheGeometry(daisProfile, 64);
    this.ownedGeometries.push(daisGeo);

    this.daisMat = new THREE.MeshStandardMaterial({
      color: STAGE_THEMES.obsidian.deckMetal,
      metalness: 0.72,
      roughness: 0.34,
    });
    const daisMesh = new THREE.Mesh(daisGeo, this.daisMat);
    daisMesh.position.set(0, -0.004, 0.1);
    daisMesh.receiveShadow = true;
    this.group.add(daisMesh);

    // Outer chamfered luminous trim ring seated flush on the dais shoulder.
    const rimGeo = new THREE.TorusGeometry(1.045, 0.006, 12, 96);
    rimGeo.rotateX(Math.PI / 2);
    this.ownedGeometries.push(rimGeo);

    this.rimMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.65,
      metalness: 0.6,
      roughness: 0.2,
    });
    const rimMesh = new THREE.Mesh(rimGeo, this.rimMat);
    rimMesh.position.set(0, -0.002, 0.1);
    this.group.add(rimMesh);

    // Expanding subtle telemetry scan ring.
    const scanGeo = new THREE.RingGeometry(0.98, 1.015, 72);
    scanGeo.rotateX(-Math.PI / 2);
    this.ownedGeometries.push(scanGeo);

    this.scanRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.scanRing = new THREE.Mesh(scanGeo, this.scanRingMat);
    this.scanRing.position.set(0, 0.008, 0.1);
    this.group.add(this.scanRing);

    // 4. Curved floor guide conduits radiating from the vault toward the 3 main cards.
    const cardAnchors = [
      new THREE.Vector3(-0.62, 0.014, -0.14), // Vault card anchor
      new THREE.Vector3(0.0, 0.014, -0.26),   // Payout card anchor
      new THREE.Vector3(0.62, 0.014, -0.14),  // Ledger card anchor
      new THREE.Vector3(-0.92, 0.014, 0.22),  // Left crypto wing arc
      new THREE.Vector3(0.92, 0.014, 0.22),   // Right IBAN wing arc
    ];
    const origin = new THREE.Vector3(0, 0.014, 0.08);

    cardAnchors.forEach((dest, i) => {
      const mid = origin.clone().lerp(dest, 0.5);
      mid.z += i === 1 ? 0.0 : 0.12;
      const curve = new THREE.QuadraticBezierCurve3(origin, mid, dest);
      const geo = new THREE.TubeGeometry(curve, 24, 0.005, 8, false);
      this.ownedGeometries.push(geo);

      const mat = new THREE.MeshStandardMaterial({
        color: STAGE_THEMES.obsidian.conduitActive,
        emissive: STAGE_THEMES.obsidian.conduitActive,
        emissiveIntensity: i < 3 ? 0.55 : 0.35,
        metalness: 0.5,
        roughness: 0.25,
        transparent: true,
        opacity: 0.72,
      });
      this.conduitMats.push(mat);
      const tube = new THREE.Mesh(geo, mat);
      this.group.add(tube);
    });

    // 5. Amphitheater perimeter telemetry pillars (InstancedMesh, open front).
    const pillarGeo = new THREE.CylinderGeometry(0.018, 0.028, 1, 6);
    this.ownedGeometries.push(pillarGeo);

    this.pillarMat = new THREE.MeshStandardMaterial({
      color: STAGE_THEMES.obsidian.pillarColor,
      emissive: STAGE_THEMES.obsidian.pillarEmissive,
      emissiveIntensity: 0.22,
      metalness: 0.72,
      roughness: 0.28,
      transparent: true,
      opacity: 0.58,
    });
    this.pillarMesh = new THREE.InstancedMesh(pillarGeo, this.pillarMat, PILLAR_COUNT);
    this.pillarMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < PILLAR_COUNT; i++) {
      // Spread in a wide arc behind the dashboard (-145° to -35° around +Z, i.e., rear semicircle).
      const t = PILLAR_COUNT > 1 ? i / (PILLAR_COUNT - 1) : 0.5;
      const angle = Math.PI + (t - 0.5) * Math.PI * 1.18;
      const radius = 1.65 + (i % 3) * 0.26;
      const height = 0.14 + Math.sin(t * Math.PI) * 0.42 + (i % 4) * 0.06;
      this.pillarAngles.push(angle);
      this.pillarRadii.push(radius);
      this.pillarBaseHeights.push(height);

      _dummy.position.set(
        Math.sin(angle) * radius,
        height * 0.5 - 0.04,
        Math.cos(angle) * radius,
      );
      _dummy.rotation.set(0, angle, 0);
      _dummy.scale.set(1, height, 1);
      _dummy.updateMatrix();
      this.pillarMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.pillarMesh.instanceMatrix.needsUpdate = true;
    this.pillarMesh.computeBoundingSphere();
    this.group.add(this.pillarMesh);

    // 6. Floating ambient liquidity dust motes (InstancedMesh).
    const moteGeo = new THREE.OctahedronGeometry(0.0085, 0);
    this.ownedGeometries.push(moteGeo);

    this.moteMat = new THREE.MeshBasicMaterial({
      color: STAGE_THEMES.obsidian.moteColor,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.moteMesh = new THREE.InstancedMesh(moteGeo, this.moteMat, MOTE_COUNT);
    this.moteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < MOTE_COUNT; i++) {
      const seed = (i * 0.61803398875) % 1;
      const radius = 0.65 + ((i * 0.37) % 1) * 1.4;
      const angle = seed * Math.PI * 2;
      const baseY = 0.08 + ((i * 0.23) % 1) * 1.15;
      const speed = 0.05 + ((i * 0.13) % 1) * 0.1;
      const ampY = 0.03 + ((i * 0.19) % 1) * 0.05;
      const scale = 0.55 + ((i * 0.29) % 1) * 0.9;
      this.motes.push({
        radius,
        angle,
        speed: i % 2 === 0 ? speed : -speed,
        baseY,
        ampY,
        phase: i * 1.17,
        scale,
      });

      _dummy.position.set(Math.sin(angle) * radius, baseY, Math.cos(angle) * radius);
      _dummy.scale.setScalar(scale);
      _dummy.updateMatrix();
      this.moteMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.moteMesh.instanceMatrix.needsUpdate = true;
    this.moteMesh.computeBoundingSphere();
    this.group.add(this.moteMesh);

    markPassThrough(this.group);
  }

  setAccent(hexColor: string) {
    this.accentColor.set(hexColor);
    this.rimMat.emissive.copy(this.accentColor);
    this.rimMat.color.copy(this.accentColor);
    this.scanRingMat.color.copy(this.accentColor);
    if (this.conduitMats[1]) {
      this.conduitMats[1].emissive.copy(this.accentColor);
      this.conduitMats[1].color.copy(this.accentColor);
    }
  }

  setTheme(mode: ThemeMode) {
    this.theme = mode;
    const pal = STAGE_THEMES[mode];

    const oldDeck = this.deckTexture;
    this.deckTexture = createStageDeckTexture(mode);
    this.deckMat.map = this.deckTexture;
    this.deckMat.opacity = mode === 'obsidian' ? 0.94 : 0.78;
    this.deckMat.needsUpdate = true;
    oldDeck.dispose();

    const oldHalo = this.haloTexture;
    this.haloTexture = createGlowRingTexture(mode);
    this.haloMat.map = this.haloTexture;
    this.haloMat.blending = mode === 'obsidian' ? THREE.AdditiveBlending : THREE.NormalBlending;
    this.haloMat.opacity = pal.haloAlpha;
    this.haloMat.needsUpdate = true;
    oldHalo.dispose();

    this.daisMat.color.setHex(pal.deckMetal);
    this.daisMat.roughness = mode === 'obsidian' ? 0.34 : 0.42;
    this.daisMat.metalness = mode === 'obsidian' ? 0.72 : 0.45;

    this.pillarMat.color.setHex(pal.pillarColor);
    this.pillarMat.emissive.setHex(pal.pillarEmissive);
    this.pillarMat.emissiveIntensity = mode === 'obsidian' ? 0.24 : 0.12;
    this.pillarMat.opacity = mode === 'obsidian' ? 0.58 : 0.46;

    this.moteMat.color.setHex(pal.moteColor);
    this.moteMat.blending = mode === 'obsidian' ? THREE.AdditiveBlending : THREE.NormalBlending;
    this.moteMat.opacity = mode === 'obsidian' ? 0.52 : 0.34;

    this.scanRingMat.blending = mode === 'obsidian' ? THREE.AdditiveBlending : THREE.NormalBlending;

    this.conduitMats.forEach((mat, i) => {
      if (i !== 1) {
        _color.setHex(pal.conduitActive);
        mat.color.copy(_color);
        mat.emissive.copy(_color);
      }
      mat.emissiveIntensity = mode === 'obsidian' ? 0.5 : 0.26;
    });
  }

  update(dt: number) {
    this.elapsed += Math.min(dt, 0.05);

    // Subtle expanding radar pulse ring across the architectural deck.
    const cycle = (this.elapsed * 0.22) % 1;
    const scale = 0.25 + cycle * 1.18;
    this.scanRing.scale.setScalar(scale);
    const fade = (1 - cycle) * (1 - cycle);
    this.scanRingMat.opacity = (this.theme === 'obsidian' ? 0.26 : 0.16) * fade;

    // Gentle breathing modulation on amphitheater telemetry pillars.
    for (let i = 0; i < PILLAR_COUNT; i++) {
      const wave = 1 + Math.sin(this.elapsed * 1.45 + i * 0.42) * 0.12;
      const h = this.pillarBaseHeights[i] * wave;
      const angle = this.pillarAngles[i];
      const radius = this.pillarRadii[i];
      _dummy.position.set(Math.sin(angle) * radius, h * 0.5 - 0.04, Math.cos(angle) * radius);
      _dummy.rotation.set(0, angle, 0);
      _dummy.scale.set(1, h, 1);
      _dummy.updateMatrix();
      this.pillarMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.pillarMesh.instanceMatrix.needsUpdate = true;

    // Slow drifting ambient spatial motes.
    for (let i = 0; i < MOTE_COUNT; i++) {
      const m = this.motes[i];
      const angle = m.angle + this.elapsed * m.speed;
      const y = m.baseY + Math.sin(this.elapsed * 1.1 + m.phase) * m.ampY;
      _dummy.position.set(Math.sin(angle) * m.radius, y, Math.cos(angle) * m.radius);
      _dummy.rotation.set(this.elapsed * 0.5 + m.phase, this.elapsed * 0.7, 0);
      _dummy.scale.setScalar(m.scale);
      _dummy.updateMatrix();
      this.moteMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.moteMesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.ownedGeometries.forEach((g) => g.dispose());
    this.ownedGeometries = [];
    this.deckTexture.dispose();
    this.haloTexture.dispose();
    this.deckMat.dispose();
    this.haloMat.dispose();
    this.daisMat.dispose();
    this.rimMat.dispose();
    this.pillarMat.dispose();
    this.moteMat.dispose();
    this.scanRingMat.dispose();
    this.conduitMats.forEach((m) => m.dispose());
    this.conduitMats = [];
  }
}
