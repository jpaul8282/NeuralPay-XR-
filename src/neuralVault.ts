import * as THREE from 'three';

const PARTICLE_COUNT = 72;
const BEACON_COLORS = [0x10b981, 0x38bdf8, 0xf59e0b, 0x818cf8];

// Pre-allocated scratch helpers (zero GC in per-frame update).
const _dummy = new THREE.Object3D();
const _vec3 = new THREE.Vector3();
const _color = new THREE.Color();

interface PulsePacket {
  mesh: THREE.Mesh;
  curve: THREE.QuadraticBezierCurve3;
  progress: number;
  speed: number;
  active: boolean;
}

/**
 * Procedural radial contact shadow texture so the vault console looks grounded.
 */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.08,
    size / 2,
    size / 2,
    size * 0.5,
  );
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural brushed slate/titanium concentric roughness & albedo finish for the plinth top.
 */
function createBrushedDialTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  ctx.fillStyle = '#18202c';
  ctx.fillRect(0, 0, size, size);

  // Subtle concentric machined grooves
  for (let r = 20; r < size * 0.48; r += 4) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = r % 20 === 0 ? 'rgba(212,175,55,0.22)' : 'rgba(148,163,184,0.06)';
    ctx.lineWidth = r % 20 === 0 ? 1.5 : 1;
    ctx.stroke();
  }

  // Compass / ledger degree ticks around outer collar
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const inner = i % 5 === 0 ? size * 0.38 : size * 0.415;
    const outer = size * 0.445;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
    ctx.strokeStyle =
      i % 5 === 0 ? 'rgba(56, 189, 248, 0.55)' : 'rgba(226, 232, 240, 0.18)';
    ctx.lineWidth = i % 5 === 0 ? 2 : 1;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Multi-part procedural 3D Neural Liquidity Vault centerpiece.
 * Pivoted at bottom-center (local y = 0 sits at plinth underside).
 */
export class NeuralVault {
  public readonly group = new THREE.Group();
  public readonly hitTarget: THREE.Mesh;

  private readonly outerRing: THREE.Mesh;
  private readonly innerRing: THREE.Mesh;
  private readonly goldRing: THREE.Mesh;
  private readonly crystalCore: THREE.Mesh;
  private readonly neuralLattice: THREE.LineSegments;
  private readonly plinthMat: THREE.MeshStandardMaterial;
  private readonly finMat: THREE.MeshStandardMaterial;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly pylonMat: THREE.MeshStandardMaterial;
  private readonly beaconHeads: THREE.Mesh[] = [];
  private readonly beaconHalos: THREE.Mesh[] = [];
  private readonly conduitMeshes: THREE.Mesh[] = [];
  private readonly particles: THREE.InstancedMesh;
  private readonly particleAngles = new Float32Array(PARTICLE_COUNT);
  private readonly particleRadii = new Float32Array(PARTICLE_COUNT);
  private readonly particleHeights = new Float32Array(PARTICLE_COUNT);
  private readonly particleSpeeds = new Float32Array(PARTICLE_COUNT);
  private readonly pulses: PulsePacket[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private activeBeacon = 0;
  private accentColor = new THREE.Color(0x10b981);
  private targetAccent = new THREE.Color(0x10b981);
  private liveMode = false;
  private hoverAmount = 0;
  private isHovered = false;
  private burstEnergy = 0;
  private elapsed = 0;

  constructor() {
    this.group.name = 'Neural Liquidity Vault';

    // Shared procedural textures
    const shadowTex = createContactShadowTexture();
    const dialTex = createBrushedDialTexture();
    this.textures.push(shadowTex, dialTex);

    // 1. Soft grounding shadow disc
    const shadowGeo = new THREE.PlaneGeometry(0.66, 0.66);
    shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, this.shadowMat);
    shadowMesh.position.y = -0.002;
    shadowMesh.renderOrder = 0;
    this.group.add(shadowMesh);
    this.geometries.push(shadowGeo);
    this.materials.push(this.shadowMat);

    // 2. Sculpted Lathe plinth base (matte anodized titanium)
    const lathePoints = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.245, 0.0),
      new THREE.Vector2(0.252, 0.012),
      new THREE.Vector2(0.225, 0.032),
      new THREE.Vector2(0.195, 0.036),
      new THREE.Vector2(0.182, 0.056),
      new THREE.Vector2(0.0, 0.056),
    ];
    const plinthGeo = new THREE.LatheGeometry(lathePoints, 48);
    this.plinthMat = new THREE.MeshStandardMaterial({
      color: 0x1e2633,
      roughness: 0.62,
      metalness: 0.48,
    });
    const plinth = new THREE.Mesh(plinthGeo, this.plinthMat);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    this.group.add(plinth);
    this.geometries.push(plinthGeo);
    this.materials.push(this.plinthMat);

    // 3. Machined dial inlay plate (offset +0.002 to avoid Z-fighting)
    const dialGeo = new THREE.CylinderGeometry(0.178, 0.178, 0.004, 48);
    const dialMat = new THREE.MeshStandardMaterial({
      map: dialTex,
      roughness: 0.32,
      metalness: 0.72,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const dial = new THREE.Mesh(dialGeo, dialMat);
    dial.position.y = 0.057;
    this.group.add(dial);
    this.geometries.push(dialGeo);
    this.materials.push(dialMat);

    // 4. Brushed champagne-gold trim collar
    const collarGeo = new THREE.TorusGeometry(0.195, 0.007, 16, 64);
    collarGeo.rotateX(Math.PI / 2);
    const goldMat = new THREE.MeshPhysicalMaterial({
      color: 0xd4af37,
      roughness: 0.2,
      metalness: 0.94,
      clearcoat: 0.6,
      clearcoatRoughness: 0.15,
    });
    const collar = new THREE.Mesh(collarGeo, goldMat);
    collar.position.y = 0.036;
    this.group.add(collar);
    this.geometries.push(collarGeo);
    this.materials.push(goldMat);

    // 5. Six radial beveled architectural cooling fins (ExtrudeGeometry)
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(0.055, 0);
    finShape.lineTo(0.032, 0.038);
    finShape.lineTo(0, 0.044);
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, {
      depth: 0.012,
      bevelEnabled: true,
      bevelThickness: 0.002,
      bevelSize: 0.002,
      bevelSegments: 2,
    });
    finGeo.translate(0, 0, -0.006);
    this.finMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.34,
      metalness: 0.82,
    });
    for (let i = 0; i < 6; i++) {
      const fin = new THREE.Mesh(finGeo, this.finMat);
      const angle = (i / 6) * Math.PI * 2 + Math.PI / 6;
      fin.position.set(Math.cos(angle) * 0.188, 0.01, Math.sin(angle) * 0.188);
      fin.rotation.y = -angle;
      this.group.add(fin);
    }
    this.geometries.push(finGeo);
    this.materials.push(this.finMat);

    // 6. Floating core pedestal center Y
    const coreY = 0.175;

    // Outer orbital ring (active rail accent color)
    const outerRingGeo = new THREE.TorusGeometry(0.118, 0.0045, 16, 72);
    const outerRingMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.9,
      roughness: 0.22,
      metalness: 0.85,
    });
    this.outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    this.outerRing.position.y = coreY;
    this.group.add(this.outerRing);
    this.geometries.push(outerRingGeo);
    this.materials.push(outerRingMat);

    // Inner counter-rotating ring (crypto cyan rail)
    const innerRingGeo = new THREE.TorusGeometry(0.094, 0.0038, 12, 64);
    const innerRingMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.75,
      roughness: 0.2,
      metalness: 0.9,
    });
    this.innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
    this.innerRing.position.y = coreY;
    this.innerRing.rotation.x = Math.PI / 3;
    this.group.add(this.innerRing);
    this.geometries.push(innerRingGeo);
    this.materials.push(innerRingMat);

    // Tilted fine gold meridian ring
    const goldRingGeo = new THREE.TorusGeometry(0.142, 0.0022, 10, 80);
    this.goldRing = new THREE.Mesh(goldRingGeo, goldMat);
    this.goldRing.position.y = coreY;
    this.goldRing.rotation.z = Math.PI / 5;
    this.group.add(this.goldRing);
    this.geometries.push(goldRingGeo);

    // 7. Neural lattice wireframe sphere inside crystal core
    const innerIco = new THREE.IcosahedronGeometry(0.048, 1);
    const latticeGeo = new THREE.EdgesGeometry(innerIco);
    const latticeMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.92,
    });
    this.neuralLattice = new THREE.LineSegments(latticeGeo, latticeMat);
    this.neuralLattice.position.y = coreY;
    this.group.add(this.neuralLattice);
    this.geometries.push(innerIco, latticeGeo);
    this.materials.push(latticeMat);

    // Inner glowing energy nucleus
    const nucleusGeo = new THREE.OctahedronGeometry(0.024, 0);
    const nucleusMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.5,
      roughness: 0.12,
      metalness: 0.2,
    });
    const nucleus = new THREE.Mesh(nucleusGeo, nucleusMat);
    nucleus.position.set(0, 0, 0);
    this.neuralLattice.add(nucleus);
    this.geometries.push(nucleusGeo);
    this.materials.push(nucleusMat);

    // Outer translucent sapphire crystal shell (layered glass, depthWrite false)
    const coreGeo = new THREE.IcosahedronGeometry(0.068, 1);
    const coreMat = new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.35,
      roughness: 0.08,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      envMapIntensity: 1.4,
    });
    this.crystalCore = new THREE.Mesh(coreGeo, coreMat);
    this.crystalCore.position.y = coreY;
    this.crystalCore.renderOrder = 3;
    this.group.add(this.crystalCore);
    this.geometries.push(coreGeo);
    this.materials.push(coreMat);

    // Dedicated invisible hit proxy for comfortable XR ray selection
    const hitGeo = new THREE.SphereGeometry(0.155, 16, 12);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.hitTarget = new THREE.Mesh(hitGeo, hitMat);
    this.hitTarget.position.y = coreY;
    this.hitTarget.name = 'Neural Vault Core Trigger';
    this.group.add(this.hitTarget);
    this.geometries.push(hitGeo);
    this.materials.push(hitMat);

    // 8. Four satellite destination beacons (SEPA/IBAN, USDC, BTC, ETH)
    const pylonGeo = new THREE.CylinderGeometry(0.008, 0.014, 0.052, 12);
    this.pylonMat = new THREE.MeshStandardMaterial({
      color: 0x263244,
      roughness: 0.52,
      metalness: 0.7,
    });
    const headGeo = new THREE.OctahedronGeometry(0.018, 0);
    const haloGeo = new THREE.RingGeometry(0.022, 0.028, 24);
    haloGeo.rotateX(-Math.PI / 2);
    this.geometries.push(pylonGeo, headGeo, haloGeo);
    this.materials.push(this.pylonMat);

    const beaconAngles = [-0.95, -0.32, 0.32, 0.95]; // front arc facing user
    beaconAngles.forEach((ang, idx) => {
      const bx = Math.sin(ang) * 0.21;
      const bz = Math.cos(ang) * 0.21;

      const pylon = new THREE.Mesh(pylonGeo, this.pylonMat);
      pylon.position.set(bx, 0.058, bz);
      this.group.add(pylon);

      const headMat = new THREE.MeshStandardMaterial({
        color: BEACON_COLORS[idx],
        emissive: BEACON_COLORS[idx],
        emissiveIntensity: idx === 0 ? 1.4 : 0.45,
        roughness: 0.16,
        metalness: 0.35,
      });
      const head = new THREE.Mesh(headGeo, headMat);
      head.position.set(bx, 0.102, bz);
      this.group.add(head);
      this.beaconHeads.push(head);
      this.materials.push(headMat);

      const haloMat = new THREE.MeshBasicMaterial({
        color: BEACON_COLORS[idx],
        transparent: true,
        opacity: idx === 0 ? 0.78 : 0.18,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.set(bx, 0.06, bz);
      this.group.add(halo);
      this.beaconHalos.push(halo);
      this.materials.push(haloMat);
    });

    // 9. Energy conduit arcs reaching upward toward Left, Center, Right UI cards
    const cardTargets = [
      new THREE.Vector3(-0.46, 0.33, -0.10), // left portfolio card
      new THREE.Vector3(0.0, 0.34, -0.11), // center payout card
      new THREE.Vector3(0.46, 0.33, -0.10), // right ledger card
    ];
    cardTargets.forEach((target, idx) => {
      const mid = new THREE.Vector3(
        target.x * 0.55,
        coreY + 0.12,
        target.z * 0.4 + 0.02,
      );
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, coreY, 0),
        mid,
        target,
      );
      const tubeGeo = new THREE.TubeGeometry(curve, 28, 0.0024, 6, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        color: idx === 1 ? 0x10b981 : 0x38bdf8,
        transparent: true,
        opacity: idx === 1 ? 0.42 : 0.22,
        depthWrite: false,
      });
      const tube = new THREE.Mesh(tubeGeo, tubeMat);
      tube.renderOrder = 1;
      this.group.add(tube);
      this.conduitMeshes.push(tube);
      this.geometries.push(tubeGeo);
      this.materials.push(tubeMat);

      // Pooled transfer pulse packets for animated payouts
      const pktGeo = new THREE.SphereGeometry(0.009, 10, 10);
      const pktMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
      });
      for (let p = 0; p < 3; p++) {
        const pkt = new THREE.Mesh(pktGeo, pktMat);
        pkt.visible = false;
        this.group.add(pkt);
        this.pulses.push({
          mesh: pkt,
          curve,
          progress: 0,
          speed: 1.15 + p * 0.22,
          active: false,
        });
      }
      this.geometries.push(pktGeo);
      this.materials.push(pktMat);
    });

    // 10. InstancedMesh orbiting liquidity particles (72 instances)
    const particleGeo = new THREE.OctahedronGeometry(0.0048, 0);
    const particleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
    });
    this.particles = new THREE.InstancedMesh(
      particleGeo,
      particleMat,
      PARTICLE_COUNT,
    );
    this.particles.frustumCulled = false;

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.particleAngles[i] = (i / PARTICLE_COUNT) * Math.PI * 2 + Math.random() * 0.3;
      this.particleRadii[i] = 0.14 + Math.random() * 0.12;
      this.particleHeights[i] = 0.08 + Math.random() * 0.19;
      this.particleSpeeds[i] = (0.28 + Math.random() * 0.42) * (i % 2 === 0 ? 1 : -1);
      _color.setHex(BEACON_COLORS[i % BEACON_COLORS.length]);
      this.particles.setColorAt(i, _color);
    }
    if (this.particles.instanceColor) {
      this.particles.instanceColor.needsUpdate = true;
    }
    this.group.add(this.particles);
    this.geometries.push(particleGeo);
    this.materials.push(particleMat);
  }

  public setRailVisual(beaconIndex: number, hexColor: string, liveMode: boolean) {
    this.activeBeacon = beaconIndex;
    this.targetAccent.set(hexColor);
    this.liveMode = liveMode;
  }

  public setTheme(mode: 'obsidian' | 'champagne' | 'daylight') {
    if (mode === 'daylight') {
      this.plinthMat.color.setHex(0xe2e8f0);
      this.plinthMat.metalness = 0.25;
      this.finMat.color.setHex(0x0284c7);
      this.pylonMat.color.setHex(0x64748b);
      this.shadowMat.opacity = 0.26;
      return;
    }
    const isLight = mode === 'champagne';
    this.plinthMat.color.setHex(isLight ? 0xd9cbb3 : 0x1e2633);
    this.plinthMat.metalness = isLight ? 0.35 : 0.48;
    this.finMat.color.setHex(isLight ? 0xb4945c : 0x334155);
    this.pylonMat.color.setHex(isLight ? 0x9e8253 : 0x263244);
    this.shadowMat.opacity = isLight ? 0.36 : 0.72;
  }

  public setHovered(hovered: boolean) {
    this.isHovered = hovered;
  }

  public triggerSettlementBurst(hexColor: string) {
    this.burstEnergy = 1.0;
    const burstColor = new THREE.Color(hexColor);
    this.pulses.forEach((p, idx) => {
      p.active = true;
      p.progress = -(idx % 3) * 0.18;
      p.mesh.visible = false;
      (p.mesh.material as THREE.MeshBasicMaterial).color.copy(
        idx % 2 === 0 ? burstColor : _color.setHex(0xffffff),
      );
    });
  }

  public update(dt: number) {
    const clampedDt = Math.min(dt, 0.05);
    this.elapsed += clampedDt;

    // Smooth accent color transition & hover damping
    const damp = 1 - Math.exp(-6 * clampedDt);
    this.accentColor.lerp(this.targetAccent, damp);
    this.hoverAmount = THREE.MathUtils.damp(
      this.hoverAmount,
      this.isHovered ? 1 : 0,
      9,
      clampedDt,
    );
    this.burstEnergy = Math.max(0, this.burstEnergy - clampedDt * 0.9);

    const speedBoost = 1 + this.burstEnergy * 2.8 + (this.liveMode ? 0.35 : 0);
    const bob = Math.sin(this.elapsed * 1.8) * 0.006;
    const baseY = 0.175 + bob;

    // Rotate rings & core smoothly
    this.outerRing.position.y = baseY;
    this.outerRing.rotation.x = Math.sin(this.elapsed * 0.65) * 0.42;
    this.outerRing.rotation.y += clampedDt * 0.85 * speedBoost;
    const outerMat = this.outerRing.material as THREE.MeshStandardMaterial;
    outerMat.color.copy(this.accentColor);
    outerMat.emissive.copy(this.accentColor);
    outerMat.emissiveIntensity = 0.8 + this.hoverAmount * 0.45 + this.burstEnergy * 1.3;

    this.innerRing.position.y = baseY;
    this.innerRing.rotation.y -= clampedDt * 1.25 * speedBoost;
    this.innerRing.rotation.z += clampedDt * 0.45 * speedBoost;

    this.goldRing.position.y = baseY;
    this.goldRing.rotation.y += clampedDt * 0.32 * speedBoost;
    this.goldRing.rotation.x = Math.cos(this.elapsed * 0.5) * 0.28 + Math.PI / 5;

    const coreScale = 1 + this.hoverAmount * 0.1 + this.burstEnergy * 0.18;
    this.crystalCore.position.y = baseY;
    this.crystalCore.scale.setScalar(coreScale);
    this.crystalCore.rotation.y += clampedDt * 0.55 * speedBoost;
    this.crystalCore.rotation.x += clampedDt * 0.24 * speedBoost;

    this.neuralLattice.position.y = baseY;
    this.neuralLattice.scale.setScalar(coreScale);
    this.neuralLattice.rotation.y -= clampedDt * 0.72 * speedBoost;

    const coreMat = this.crystalCore.material as THREE.MeshPhysicalMaterial;
    coreMat.emissive.copy(this.accentColor);
    coreMat.emissiveIntensity = 0.28 + this.hoverAmount * 0.3 + this.burstEnergy * 0.9;

    // Update destination beacons
    this.beaconHeads.forEach((head, idx) => {
      const isActive = idx === this.activeBeacon;
      head.position.y = 0.102 + Math.sin(this.elapsed * 2.4 + idx * 1.1) * 0.005;
      head.rotation.y += clampedDt * (isActive ? 1.8 : 0.6);
      const s = isActive ? 1.25 + this.burstEnergy * 0.35 : 0.85;
      head.scale.setScalar(s);
      const mat = head.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = isActive
        ? 1.25 + this.burstEnergy * 1.0
        : 0.32;

      const halo = this.beaconHalos[idx];
      const haloMat = halo.material as THREE.MeshBasicMaterial;
      haloMat.opacity = isActive ? 0.72 + Math.sin(this.elapsed * 4) * 0.15 : 0.16;
      const hs = isActive ? 1.18 + Math.sin(this.elapsed * 3) * 0.08 : 0.88;
      halo.scale.setScalar(hs);
    });

    // Update energy conduit opacities
    this.conduitMeshes.forEach((tube, idx) => {
      const mat = tube.material as THREE.MeshBasicMaterial;
      mat.color.copy(idx === 1 ? this.accentColor : _color.setHex(0x38bdf8));
      mat.opacity =
        (idx === 1 ? 0.36 : 0.2) +
        this.burstEnergy * 0.55 +
        (this.liveMode ? 0.1 : 0);
    });

    // Animate payout transfer pulse packets along Bezier conduits
    for (let i = 0; i < this.pulses.length; i++) {
      const p = this.pulses[i];
      if (!p.active) continue;
      p.progress += clampedDt * p.speed;
      if (p.progress < 0) {
        p.mesh.visible = false;
        continue;
      }
      if (p.progress >= 1) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      p.mesh.visible = true;
      p.curve.getPoint(p.progress, _vec3);
      p.mesh.position.copy(_vec3);
      const s = 0.65 + Math.sin(p.progress * Math.PI) * 0.95;
      p.mesh.scale.setScalar(s);
    }

    // Orbiting liquidity particles
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.particleAngles[i] += clampedDt * this.particleSpeeds[i] * speedBoost;
      const a = this.particleAngles[i];
      const r = this.particleRadii[i] * (1 + this.burstEnergy * 0.2);
      const y =
        this.particleHeights[i] + Math.sin(this.elapsed * 1.9 + i * 0.7) * 0.012;
      _dummy.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      const ps = 0.7 + ((i % 4) * 0.18) + this.burstEnergy * 0.4;
      _dummy.scale.setScalar(ps);
      _dummy.rotation.set(a, a * 0.7, 0);
      _dummy.updateMatrix();
      this.particles.setMatrixAt(i, _dummy.matrix);
    }
    this.particles.instanceMatrix.needsUpdate = true;
  }

  public dispose() {
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.textures.forEach((t) => t.dispose());
  }
}
