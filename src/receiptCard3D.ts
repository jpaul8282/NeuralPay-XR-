import * as THREE from 'three';
import {generateQrMatrix} from './security.ts';
import type {ThemeMode, TransferRecord} from './types.ts';

const CARD_W = 0.28;
const CARD_H = 0.36;
const TEX_W = 640;
const TEX_H = 824;

/**
 * Floating 3D printable payout receipt plaque rendered with a crisp high-DPI
 * procedural CanvasTexture containing settlement metadata and a deterministic QR code.
 */
export class ReceiptCard3D {
  public readonly group = new THREE.Group();
  public readonly hitTarget: THREE.Mesh;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly frameMat: THREE.MeshStandardMaterial;
  private readonly backMat: THREE.MeshPhysicalMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private currentRecord: TransferRecord | null = null;
  private currentTheme: ThemeMode = 'obsidian';
  private openTarget = 0;
  private openAmount = 0;
  private elapsed = 0;
  private isHovered = false;
  private hoverAmount = 0;

  constructor() {
    this.group.name = '3D Printable Payout Receipt';
    this.group.visible = false;

    this.canvas = document.createElement('canvas');
    this.canvas.width = TEX_W;
    this.canvas.height = TEX_H;
    this.ctx = this.canvas.getContext('2d')!;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;

    // Brushed metallic outer bezel
    const frameGeo = new THREE.BoxGeometry(CARD_W + 0.014, CARD_H + 0.014, 0.012);
    this.frameMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      roughness: 0.26,
      metalness: 0.88,
    });
    const frame = new THREE.Mesh(frameGeo, this.frameMat);
    frame.castShadow = true;
    this.group.add(frame);
    this.geometries.push(frameGeo);
    this.materials.push(this.frameMat);

    // Sleek backing plate
    const backGeo = new THREE.BoxGeometry(CARD_W + 0.002, CARD_H + 0.002, 0.014);
    this.backMat = new THREE.MeshPhysicalMaterial({
      color: 0x0f172a,
      roughness: 0.28,
      metalness: 0.3,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
    });
    const back = new THREE.Mesh(backGeo, this.backMat);
    this.group.add(back);
    this.geometries.push(backGeo);
    this.materials.push(this.backMat);

    // Front receipt print surface
    const faceGeo = new THREE.PlaneGeometry(CARD_W, CARD_H);
    const faceMat = new THREE.MeshBasicMaterial({
      map: this.texture,
      toneMapped: false,
    });
    const face = new THREE.Mesh(faceGeo, faceMat);
    face.position.z = 0.008;
    face.renderOrder = 3;
    this.group.add(face);
    this.geometries.push(faceGeo);
    this.materials.push(faceMat);

    // Invisible click target to gently focus / trigger print action from 3D
    const hitGeo = new THREE.PlaneGeometry(CARD_W + 0.02, CARD_H + 0.02);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.hitTarget = new THREE.Mesh(hitGeo, hitMat);
    this.hitTarget.position.z = 0.014;
    this.hitTarget.name = '3D Receipt Plaque Trigger';
    this.group.add(this.hitTarget);
    this.geometries.push(hitGeo);
    this.materials.push(hitMat);
  }

  public showReceipt(record: TransferRecord, theme: ThemeMode) {
    this.currentRecord = record;
    this.currentTheme = theme;
    this.redrawCanvas();
    this.openTarget = 1;
    this.group.visible = true;
  }

  public hide() {
    this.openTarget = 0;
  }

  public get visibleRecord(): TransferRecord | null {
    return this.openTarget > 0 ? this.currentRecord : null;
  }

  public setTheme(theme: ThemeMode) {
    this.currentTheme = theme;
    this.frameMat.color.setHex(
      theme === 'daylight' ? 0x0284c7 : theme === 'champagne' ? 0xb08635 : 0xd4af37,
    );
    this.backMat.color.setHex(
      theme === 'daylight' ? 0xe2e8f0 : theme === 'champagne' ? 0xf3ead8 : 0x0f172a,
    );
    if (this.currentRecord) {
      this.redrawCanvas();
    }
  }

  public setHovered(hovered: boolean) {
    this.isHovered = hovered;
  }

  private drawRoundRect(x: number, y: number, w: number, h: number, r: number) {
    const ctx = this.ctx;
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

  private redrawCanvas() {
    const tx = this.currentRecord;
    if (!tx) return;
    const ctx = this.ctx;
    const isDaylight = this.currentTheme === 'daylight';
    const isLight = this.currentTheme === 'champagne';

    const bg = isDaylight ? '#ffffff' : isLight ? '#fffbf3' : '#0d1526';
    const ink = isDaylight ? '#0f172a' : isLight ? '#1f1b16' : '#f8fafc';
    const muted = isDaylight ? '#64748b' : isLight ? '#6e604f' : '#94a3b8';
    const border = isDaylight
      ? 'rgba(15, 23, 42, 0.16)'
      : isLight
        ? 'rgba(138, 108, 62, 0.28)'
        : 'rgba(148, 163, 184, 0.22)';
    const accent = isDaylight ? '#059669' : isLight ? '#047857' : '#10b981';
    const gold = isDaylight ? '#0284c7' : isLight ? '#9a6b16' : '#d4af37';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, TEX_W, TEX_H);

    // Top accent bar
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, TEX_W, 12);

    // Subtle paper header
    ctx.fillStyle = ink;
    ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
    ctx.fillText('NeuralPay XR', 40, 72);

    ctx.fillStyle = muted;
    ctx.font = '18px system-ui, -apple-system, sans-serif';
    ctx.fillText('VERIFIED SETTLEMENT RECEIPT', 40, 102);

    // Status pill
    const badgeText = tx.status.toUpperCase();
    ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
    const bw = ctx.measureText(badgeText).width + 32;
    this.drawRoundRect(TEX_W - 40 - bw, 46, bw, 36, 18);
    ctx.fillStyle = isLight ? 'rgba(4,120,87,0.14)' : 'rgba(16,185,129,0.2)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.fillText(badgeText, TEX_W - 40 - bw + 16, 70);

    // Divider
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(40, 128);
    ctx.lineTo(TEX_W - 40, 128);
    ctx.stroke();

    // Main net amount
    ctx.fillStyle = muted;
    ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
    ctx.fillText('NET SETTLED VALUE', 40, 166);

    ctx.fillStyle = accent;
    ctx.font = 'bold 58px system-ui, -apple-system, sans-serif';
    ctx.fillText(`€${tx.netEur.toFixed(2)}`, 40, 224);

    // Metadata rows
    const rows: Array<[string, string]> = [
      ['REFERENCE', tx.refCode],
      ['RAIL', tx.railLabel + (tx.feeTierLabel ? ` · ${tx.feeTierLabel}` : '')],
      ['RECIPIENT', tx.recipient.slice(0, 26)],
      ['DESTINATION', tx.destinationMasked],
      [
        'DEBIT / FEE',
        `${tx.sourceAmount.toFixed(tx.sourceAsset === 'BTC' ? 5 : 2)} ${tx.sourceAsset}  (€${tx.feeEur.toFixed(2)})`,
      ],
    ];
    if (tx.targetAsset && tx.targetAmount) {
      rows.push([
        'CREDITED',
        `${tx.targetAmount.toFixed(tx.targetAsset === 'BTC' ? 5 : 3)} ${tx.targetAsset}`,
      ]);
    }
    if (tx.bic) rows.push(['BIC / SWIFT', tx.bic]);
    if (tx.integrityHash) rows.push(['SHA-256', tx.integrityHash]);

    let ry = 272;
    rows.forEach(([label, value]) => {
      ctx.fillStyle = muted;
      ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(label, 40, ry);

      ctx.fillStyle = ink;
      ctx.font = 'bold 19px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(value, TEX_W - 40, ry);
      ctx.textAlign = 'left';

      ctx.strokeStyle = border;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(40, ry + 14);
      ctx.lineTo(TEX_W - 40, ry + 14);
      ctx.stroke();
      ctx.setLineDash([]);
      ry += 40;
    });

    // White QR panel centered neatly
    const qrPayload = `NPX|${tx.refCode}|${tx.netEur.toFixed(2)}EUR|${tx.destinationMasked}|${tx.integrityHash || 'LOCAL'}`;
    const matrix = generateQrMatrix(qrPayload);
    const mSize = matrix.length;
    const cell = 7;
    const qrDrawSize = mSize * cell;
    const qrBoxSize = qrDrawSize + 36;
    const qrX = (TEX_W - qrBoxSize) / 2;
    const qrY = Math.max(ry + 10, 520);

    this.drawRoundRect(qrX, qrY, qrBoxSize, qrBoxSize, 16);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = gold;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#111827';
    const mx0 = qrX + 18;
    const my0 = qrY + 18;
    for (let y = 0; y < mSize; y++) {
      for (let x = 0; x < mSize; x++) {
        if (matrix[y][x]) {
          ctx.fillRect(mx0 + x * cell, my0 + y * cell, cell, cell);
        }
      }
    }

    // Footer caption
    ctx.fillStyle = muted;
    ctx.font = '15px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(
      `SCAN TO VERIFY · ${tx.refCode} · ${new Date(tx.timestamp).toISOString().slice(0, 16).replace('T', ' ')}`,
      TEX_W / 2,
      qrY + qrBoxSize + 30,
    );
    ctx.fillStyle = gold;
    ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
    ctx.fillText('SIMULATED LOCAL SETTLEMENT · PRINTABLE RECEIPT', TEX_W / 2, TEX_H - 22);
    ctx.textAlign = 'left';

    this.texture.needsUpdate = true;
  }

  public update(dt: number) {
    const clampedDt = Math.min(dt, 0.05);
    this.elapsed += clampedDt;
    this.openAmount = THREE.MathUtils.damp(this.openAmount, this.openTarget, 10, clampedDt);
    this.hoverAmount = THREE.MathUtils.damp(
      this.hoverAmount,
      this.isHovered ? 1 : 0,
      9,
      clampedDt,
    );

    if (this.openAmount < 0.01 && this.openTarget === 0) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    const s = Math.max(0.01, this.openAmount) * (1 + this.hoverAmount * 0.045);
    this.group.scale.setScalar(s);
    this.group.rotation.y = -0.18 + Math.sin(this.elapsed * 0.9) * 0.028;
  }

  public dispose() {
    this.texture.dispose();
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}
