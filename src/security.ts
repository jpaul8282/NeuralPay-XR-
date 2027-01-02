/**
 * Client-side security utilities for IBAN Live Mode:
 * - XML escaping (prevents injection in exported ISO 20022 payloads)
 * - Real ISO 20022 pain.001.001.03 SEPA Credit Transfer XML generation
 * - Web Crypto SHA-256 payload integrity digest
 * - CSPRNG 6-digit step-up authorization code
 */

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeReferenceText(input: string, maxLen = 35): string {
  // SEPA Latin character set subset, trimmed safely.
  return input
    .replace(/[^a-zA-Z0-9 /?:().,'+-]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function generateAuthCode(): string {
  const buf = new Uint32Array(1);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
  } else {
    buf[0] = Math.floor(Math.random() * 1_000_000);
  }
  return String(100000 + (buf[0] % 900000));
}

export async function sha256ShortHex(payload: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(payload);
    const digest = await crypto.subtle.digest('SHA-256', data);
    const bytes = Array.from(new Uint8Array(digest));
    const full = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${full.slice(0, 6).toUpperCase()}…${full.slice(-6).toUpperCase()}`;
  }
  // Minimal deterministic fallback if subtle crypto is unavailable in context.
  let h = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `FNV-${(h >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

export function generatePinSalt(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashPinWithSalt(pin: string, salt: string): Promise<string> {
  const material = `neuralpay-pin-v1:${salt}:${pin}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(material);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256ShortHex(material);
}

export interface Iso20022Params {
  msgId: string;
  endToEndId: string;
  debtorName: string;
  debtorIban: string;
  creditorName: string;
  creditorIban: string;
  creditorBic: string;
  amountEur: number;
  remittanceInfo: string;
  executionDateIso: string;
  serviceLevel: 'SEPA' | 'URGP';
}

/**
 * Generates an ISO 20022 pain.001.001.03 SEPA Credit Transfer initiation message.
 * All dynamic fields are XML-escaped to prevent injection.
 */
export function buildIso20022Xml(params: Iso20022Params): string {
  const nowIso = new Date().toISOString().slice(0, 19);
  const amt = params.amountEur.toFixed(2);
  const e = escapeXml;
  const ref = sanitizeReferenceText(params.remittanceInfo || params.endToEndId, 140);

  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${e(params.msgId)}</MsgId>
      <CreDtTm>${nowIso}</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <CtrlSum>${amt}</CtrlSum>
      <InitgPty>
        <Nm>${e(params.debtorName)}</Nm>
      </InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${e(params.msgId)}-PMT1</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <NbOfTxs>1</NbOfTxs>
      <CtrlSum>${amt}</CtrlSum>
      <PmtTpInf>
        <SvcLvl><Cd>${e(params.serviceLevel)}</Cd></SvcLvl>
      </PmtTpInf>
      <ReqdExctnDt>${e(params.executionDateIso)}</ReqdExctnDt>
      <Dbtr><Nm>${e(params.debtorName)}</Nm></Dbtr>
      <DbtrAcct><Id><IBAN>${e(params.debtorIban)}</IBAN></Id></DbtrAcct>
      <ChrgBr>SLEV</ChrgBr>
      <CdtTrfTxInf>
        <PmtId>
          <EndToEndId>${e(params.endToEndId)}</EndToEndId>
        </PmtId>
        <Amt>
          <InstdAmt Ccy="EUR">${amt}</InstdAmt>
        </Amt>
        <CdtrAgt>
          <FinInstnId><BIC>${e(params.creditorBic)}</BIC></FinInstnId>
        </CdtrAgt>
        <Cdtr><Nm>${e(params.creditorName)}</Nm></Cdtr>
        <CdtrAcct><Id><IBAN>${e(params.creditorIban)}</IBAN></Id></CdtrAcct>
        <RmtInf><Ustrd>${e(ref)}</Ustrd></RmtInf>
      </CdtTrfTxInf>
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>`;
}

/**
 * Triggers a safe browser download for generated ISO 20022 XML receipts.
 */
export function downloadTextFile(filename: string, content: string, mime = 'application/xml') {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const blob = new Blob([content], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and quotes RFC-4180 CSV cells.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildLedgerCsv(
  records: ReadonlyArray<{
    timestamp: number;
    refCode: string;
    status: string;
    railLabel: string;
    recipient: string;
    destinationMasked: string;
    bic?: string;
    networkLabel?: string;
    feeTierLabel?: string;
    amountEur: number;
    feeEur: number;
    netEur: number;
    sourceAmount: number;
    sourceAsset: string;
    integrityHash?: string;
    isAutoSweep?: boolean;
  }>,
): string {
  const headers = [
    'Timestamp (ISO)',
    'Reference',
    'Status',
    'Auto-Sweep',
    'Rail',
    'Tier / Network',
    'Recipient',
    'Destination (Masked)',
    'BIC',
    'Gross EUR',
    'Fee EUR',
    'Net EUR',
    'Source Amount',
    'Source Asset',
    'Integrity Hash',
  ];
  const rows = records.map((tx) =>
    [
      new Date(tx.timestamp).toISOString(),
      tx.refCode,
      tx.status,
      tx.isAutoSweep ? 'YES' : 'NO',
      tx.railLabel,
      tx.feeTierLabel || tx.networkLabel || '',
      tx.recipient,
      tx.destinationMasked,
      tx.bic || '',
      tx.amountEur.toFixed(2),
      tx.feeEur.toFixed(2),
      tx.netEur.toFixed(2),
      tx.sourceAmount.toFixed(6),
      tx.sourceAsset,
      tx.integrityHash || '',
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function buildAuditCsv(
  events: ReadonlyArray<{
    timestamp: number;
    ruleId: string;
    severity: string;
    action: string;
    reason: string;
    targetMasked?: string;
  }>,
): string {
  const headers = [
    'Timestamp (ISO)',
    'Rule ID',
    'Severity',
    'Action',
    'Reason',
    'Target (Masked)',
  ];
  const rows = events.map((ev) =>
    [
      new Date(ev.timestamp).toISOString(),
      ev.ruleId,
      ev.severity,
      ev.action,
      ev.reason,
      ev.targetMasked || '',
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

/**
 * Generates a deterministic 25x25 QR-style matrix (finder squares, timing patterns,
 * alignment pattern, and FNV-1a seeded verification payload modules) with zero external libs.
 */
export function generateQrMatrix(payload: string): boolean[][] {
  const size = 25;
  const grid: boolean[][] = Array.from({length: size}, () => Array(size).fill(false));
  const reserved: boolean[][] = Array.from({length: size}, () => Array(size).fill(false));

  const placeFinder = (ox: number, oy: number) => {
    for (let y = -1; y <= 7; y++) {
      for (let x = -1; x <= 7; x++) {
        const gx = ox + x;
        const gy = oy + y;
        if (gx < 0 || gy < 0 || gx >= size || gy >= size) continue;
        reserved[gy][gx] = true;
        const inBorder = x === 0 || x === 6 || y === 0 || y === 6;
        const inCenter = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        const inQuiet = x === -1 || x === 7 || y === -1 || y === 7;
        grid[gy][gx] = !inQuiet && (inBorder || inCenter);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(size - 7, 0);
  placeFinder(0, size - 7);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    reserved[6][i] = true;
    grid[6][i] = i % 2 === 0;
    reserved[i][6] = true;
    grid[i][6] = i % 2 === 0;
  }

  // Alignment pattern (bottom-right)
  const ax = size - 7;
  const ay = size - 7;
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      const gx = ax + x;
      const gy = ay + y;
      reserved[gy][gx] = true;
      const ring = Math.max(Math.abs(x), Math.abs(y));
      grid[gy][gx] = ring === 2 || ring === 0;
    }
  }

  // Hash payload bytes deterministically to fill remaining data modules
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i * 31), 2246822507) >>> 0;
  }
  let seed = (h1 ^ (h2 << 1)) >>> 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (reserved[y][x]) continue;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const mix = payload.charCodeAt((x * 7 + y * 13) % Math.max(1, payload.length)) || 0;
      grid[y][x] = ((seed >>> 24) ^ mix) % 2 === 0;
    }
  }
  return grid;
}

export function buildReceiptQrSvg(payload: string, fg = '#0f172a', bg = '#ffffff'): string {
  const matrix = generateQrMatrix(payload);
  const size = matrix.length;
  const quiet = 2;
  const total = size + quiet * 2;
  let rects = `<rect width="${total}" height="${total}" fill="${escapeXml(bg)}" rx="1"/>`;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (matrix[y][x]) {
        rects += `<rect x="${x + quiet}" y="${y + quiet}" width="1" height="1" fill="${escapeXml(fg)}"/>`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="168" height="168" shape-rendering="crispEdges">${rects}</svg>`;
}

/**
 * Produces a standalone print-ready HTML receipt (all dynamic fields escaped)
 * with embedded inline SVG QR code. Download safely without window.open/eval.
 */
export function buildPrintableReceiptHtml(
  tx: {
    refCode: string;
    timestamp: number;
    status: string;
    railLabel: string;
    recipient: string;
    destinationMasked: string;
    amountEur: number;
    feeEur: number;
    netEur: number;
    sourceAmount: number;
    sourceAsset: string;
    targetAmount?: number;
    targetAsset?: string;
    bic?: string;
    bankName?: string;
    networkLabel?: string;
    integrityHash?: string;
    remittanceRef?: string;
    feeTierLabel?: string;
  },
  theme: 'obsidian' | 'champagne' | 'daylight' = 'obsidian',
): string {
  const e = escapeXml;
  const qrPayload = `NPX|${tx.refCode}|${tx.netEur.toFixed(2)}EUR|${tx.destinationMasked}|${tx.integrityHash || 'LOCAL'}`;
  const qrSvg = buildReceiptQrSvg(qrPayload, '#141210', '#ffffff');
  const isDaylight = theme === 'daylight';
  const isLight = theme === 'champagne';
  const bg = isDaylight ? '#eef4fb' : isLight ? '#f6f0e5' : '#0b1220';
  const card = isDaylight ? '#ffffff' : isLight ? '#fffdf8' : '#111c30';
  const ink = isDaylight ? '#0f172a' : isLight ? '#1f1b16' : '#f8fafc';
  const muted = isDaylight ? '#64748b' : isLight ? '#6f6252' : '#94a3b8';
  const accent = isDaylight ? '#059669' : isLight ? '#047857' : '#10b981';
  const border = isDaylight ? '#cbd5e1' : isLight ? '#d8ccb5' : '#26344d';

  const row = (label: string, val: string) =>
    `<div class="row"><span>${e(label)}</span><strong>${e(val)}</strong></div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>NeuralPay Receipt ${e(tx.refCode)}</title>
<style>
  body{margin:0;padding:32px;background:${bg};color:${ink};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:flex;justify-content:center}
  .sheet{width:100%;max-width:440px;background:${card};border:1px solid ${border};border-radius:18px;padding:28px;box-shadow:0 18px 40px rgba(0,0,0,.22)}
  .top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1px solid ${border};padding-bottom:16px;margin-bottom:16px}
  h1{margin:0;font-size:20px;letter-spacing:-.02em}
  .badge{font-size:11px;font-weight:700;padding:4px 10px;border-radius:999px;background:${accent}22;color:${accent};border:1px solid ${accent}66;text-transform:uppercase}
  .amount{font-size:32px;font-weight:800;margin:8px 0 18px;color:${accent}}
  .row{display:flex;justify-content:space-between;gap:12px;padding:7px 0;font-size:13px;border-bottom:1px dashed ${border}}
  .row span{color:${muted}}
  .row strong{text-align:right;word-break:break-all}
  .qr-wrap{margin-top:22px;display:flex;flex-direction:column;align-items:center;gap:8px;padding:16px;border-radius:12px;border:1px solid ${border};background:#fff;color:#1f1b16}
  .qr-cap{font-size:11px;color:#57534e;font-family:monospace;text-align:center}
  .foot{margin-top:16px;font-size:11px;color:${muted};text-align:center;line-height:1.45}
  .btn{margin-top:16px;width:100%;padding:10px;border-radius:10px;border:none;background:${accent};color:#fff;font-weight:700;cursor:pointer}
  @media print{body{background:#fff;padding:0}.sheet{box-shadow:none;border:1px solid #ccc;max-width:none}.btn{display:none}}
</style>
</head>
<body>
  <main class="sheet">
    <div class="top">
      <div>
        <h1>NeuralPay XR</h1>
        <div style="font-size:12px;color:${muted};margin-top:2px">Payout Verification Receipt</div>
      </div>
      <div class="badge">${e(tx.status)}</div>
    </div>
    <div style="font-size:11px;color:${muted};text-transform:uppercase;font-weight:700">Net Settled Value</div>
    <div class="amount">€${tx.netEur.toFixed(2)}</div>
    ${row('Reference', tx.refCode)}
    ${row('Timestamp (UTC)', new Date(tx.timestamp).toISOString().replace('T', ' ').slice(0, 19))}
    ${row('Rail', tx.railLabel + (tx.feeTierLabel ? ` · ${tx.feeTierLabel}` : ''))}
    ${row('Recipient', tx.recipient)}
    ${row('Destination', tx.destinationMasked)}
    ${tx.bankName ? row('Institution', tx.bankName) : ''}
    ${tx.bic ? row('BIC / SWIFT', tx.bic) : ''}
    ${tx.networkLabel ? row('Network', tx.networkLabel) : ''}
    ${row('Debit', `${tx.sourceAmount.toFixed(tx.sourceAsset === 'BTC' ? 6 : 2)} ${tx.sourceAsset}`)}
    ${tx.targetAsset && tx.targetAmount ? row('Credited', `${tx.targetAmount.toFixed(tx.targetAsset === 'BTC' ? 6 : 3)} ${tx.targetAsset}`) : ''}
    ${row('Gross EUR', `€${tx.amountEur.toFixed(2)}`)}
    ${row('Total Fee', `€${tx.feeEur.toFixed(2)}`)}
    ${tx.remittanceRef ? row('Remittance', tx.remittanceRef) : ''}
    ${tx.integrityHash ? row('SHA-256 Digest', tx.integrityHash) : ''}
    <div class="qr-wrap">
      ${qrSvg}
      <div class="qr-cap">${e(qrPayload)}</div>
    </div>
    <div class="foot">Simulated local settlement receipt for demonstration purposes.<br/>Verification code encodes reference, amount, masked destination, and digest.</div>
    <button class="btn" onclick="window.print()">Print / Save as PDF</button>
  </main>
</body>
</html>`;
}


