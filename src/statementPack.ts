import {escapeCsvCell, escapeXml, sanitizeReferenceText} from './security.ts';
import type {
  FraudGuardEvent,
  StandingOrderExecution,
  TransferRecord,
} from './types.ts';

export interface MonthlyStatementSummary {
  monthKey: string; // YYYY-MM
  label: string;
  payoutCount: number;
  ibanCount: number;
  cryptoCount: number;
  stripeCount: number;
  grossEur: number;
  feesEur: number;
  netEur: number;
  taxReserveEstimatedEur: number;
  executionsSucceeded: number;
  executionsBlocked: number;
  executionsSkipped: number;
  auditBlocks: number;
  pain001EligibleCount: number;
  pain001TotalEur: number;
}

export function toMonthKey(timestamp: number): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
}

export function getAvailableStatementMonths(
  history: ReadonlyArray<TransferRecord>,
  executions: ReadonlyArray<StandingOrderExecution>,
): string[] {
  const set = new Set<string>();
  set.add(toMonthKey(Date.now()));
  for (const tx of history) set.add(toMonthKey(tx.timestamp));
  for (const ex of executions) set.add(toMonthKey(ex.executedAt));
  return Array.from(set).sort((a, b) => (a > b ? -1 : 1));
}

function isPain001Eligible(tx: TransferRecord): boolean {
  if (tx.status === 'Swapped' || tx.status === 'Rebalanced' || tx.status === 'TaxReserve') {
    return false;
  }
  const currency = tx.targetCurrency ?? 'EUR';
  if (currency !== 'EUR') return false;
  return (
    tx.railId === 'sepa_instant' ||
    tx.railId === 'swift_lowfee' ||
    tx.railId === 'usdc_to_iban' ||
    tx.railId === 'btc_to_iban' ||
    tx.railId === 'eth_to_iban' ||
    tx.railId === 'batch_iban'
  );
}

export function filterRecordsByMonth<T>(
  items: ReadonlyArray<T>,
  monthKey: string,
  getTs: (item: T) => number,
): T[] {
  return items.filter((item) => toMonthKey(getTs(item)) === monthKey);
}

export function computeMonthlyStatementSummary(
  monthKey: string,
  history: ReadonlyArray<TransferRecord>,
  executions: ReadonlyArray<StandingOrderExecution>,
  auditLog: ReadonlyArray<FraudGuardEvent>,
  taxReservePct: number,
  taxReserveEnabled: boolean,
): MonthlyStatementSummary {
  const monthTxs = filterRecordsByMonth(history, monthKey, (t) => t.timestamp);
  const monthExecs = filterRecordsByMonth(executions, monthKey, (e) => e.executedAt);
  const monthAudit = filterRecordsByMonth(auditLog, monthKey, (a) => a.timestamp);

  let grossEur = 0;
  let feesEur = 0;
  let netEur = 0;
  let ibanCount = 0;
  let cryptoCount = 0;
  let stripeCount = 0;
  let pain001EligibleCount = 0;
  let pain001TotalEur = 0;

  for (const tx of monthTxs) {
    if (tx.status === 'Swapped' || tx.status === 'Rebalanced') continue;
    grossEur += tx.amountEur;
    feesEur += tx.feeEur;
    netEur += tx.netEur;
    if (tx.railId === 'crypto_wallet') cryptoCount++;
    else if (tx.railId === 'stripe_connect') stripeCount++;
    else if (tx.status !== 'TaxReserve') ibanCount++;

    if (isPain001Eligible(tx) && tx.amountEur > 0) {
      pain001EligibleCount++;
      pain001TotalEur += tx.netEur > 0 ? tx.netEur : tx.amountEur;
    }
  }

  let executionsSucceeded = 0;
  let executionsBlocked = 0;
  let executionsSkipped = 0;
  for (const ex of monthExecs) {
    if (ex.status === 'succeeded') executionsSucceeded++;
    else if (ex.status === 'validation_failed' || ex.status === 'gateway_rejected') {
      executionsBlocked++;
    } else executionsSkipped++;
  }

  const taxReserveEstimatedEur = taxReserveEnabled
    ? Number(((grossEur * Math.min(40, Math.max(0, taxReservePct))) / 100).toFixed(2))
    : 0;

  return {
    monthKey,
    label: formatMonthLabel(monthKey),
    payoutCount: monthTxs.length,
    ibanCount,
    cryptoCount,
    stripeCount,
    grossEur: Number(grossEur.toFixed(2)),
    feesEur: Number(feesEur.toFixed(2)),
    netEur: Number(netEur.toFixed(2)),
    taxReserveEstimatedEur,
    executionsSucceeded,
    executionsBlocked,
    executionsSkipped,
    auditBlocks: monthAudit.length,
    pain001EligibleCount,
    pain001TotalEur: Number(pain001TotalEur.toFixed(2)),
  };
}

/**
 * Generates an RFC-4180 monthly statement CSV pack containing:
 *  - Summary metrics block
 *  - Payout ledger rows
 *  - Standing order execution rows
 *  - FraudGuard security audit events
 * All dynamic cells are neutralized against spreadsheet formula injection.
 */
export function buildMonthlyStatementCsv(
  summary: MonthlyStatementSummary,
  history: ReadonlyArray<TransferRecord>,
  executions: ReadonlyArray<StandingOrderExecution>,
  auditLog: ReadonlyArray<FraudGuardEvent>,
): string {
  const monthTxs = filterRecordsByMonth(history, summary.monthKey, (t) => t.timestamp);
  const monthExecs = filterRecordsByMonth(executions, summary.monthKey, (e) => e.executedAt);
  const monthAudit = filterRecordsByMonth(auditLog, summary.monthKey, (a) => a.timestamp);

  const row = (cells: unknown[]) => cells.map(escapeCsvCell).join(',');
  const lines: string[] = [];

  lines.push(row(['NEURALPAY XR MONTHLY STATEMENT', summary.monthKey, summary.label]));
  lines.push(row(['Generated (ISO)', new Date().toISOString()]));
  lines.push(row(['Total Records', summary.payoutCount, 'Outbound Gross EUR', summary.grossEur.toFixed(2), 'Fees EUR', summary.feesEur.toFixed(2), 'Net EUR', summary.netEur.toFixed(2)]));
  lines.push(row(['IBAN Payouts', summary.ibanCount, 'Crypto Payouts', summary.cryptoCount, 'Stripe Payouts', summary.stripeCount, 'Est. Tax Reserve EUR', summary.taxReserveEstimatedEur.toFixed(2)]));
  lines.push(row(['Standing Orders OK', summary.executionsSucceeded, 'Blocked', summary.executionsBlocked, 'Skipped', summary.executionsSkipped, 'FraudGuard Events', summary.auditBlocks]));
  lines.push('');

  lines.push(row(['SECTION: PAYOUT LEDGER']));
  lines.push(row(['Timestamp (ISO)', 'Ref', 'Status', 'Rail', 'Recipient', 'Destination (Masked)', 'BIC', 'Currency', 'Gross EUR', 'Fee EUR', 'Net EUR', 'Gateway ID', 'Gateway Status']));
  for (const tx of monthTxs) {
    lines.push(
      row([
        new Date(tx.timestamp).toISOString(),
        tx.refCode,
        tx.status,
        tx.railLabel,
        tx.recipient,
        tx.destinationMasked,
        tx.bic || '',
        tx.targetCurrency || 'EUR',
        tx.amountEur.toFixed(2),
        tx.feeEur.toFixed(2),
        tx.netEur.toFixed(2),
        tx.gatewayPayoutId || '',
        tx.gatewayStatus || '',
      ]),
    );
  }
  lines.push('');

  lines.push(row(['SECTION: STANDING ORDER EXECUTIONS']));
  lines.push(row(['Timestamp (ISO)', 'Order', 'Rail', 'Recipient', 'Destination (Masked)', 'BIC', 'Amount EUR', 'Currency', 'Status', 'Validation Note', 'Ref']));
  for (const ex of monthExecs) {
    lines.push(
      row([
        new Date(ex.executedAt).toISOString(),
        ex.orderLabel,
        ex.rail,
        ex.recipient,
        ex.destinationMasked,
        ex.bic,
        ex.amountEur.toFixed(2),
        ex.currency,
        ex.status,
        ex.validationNote,
        ex.refCode || '',
      ]),
    );
  }
  lines.push('');

  lines.push(row(['SECTION: FRAUDGUARD AUDIT LOG']));
  lines.push(row(['Timestamp (ISO)', 'Rule ID', 'Severity', 'Action', 'Reason', 'Target (Masked)']));
  for (const ev of monthAudit) {
    lines.push(
      row([
        new Date(ev.timestamp).toISOString(),
        ev.ruleId,
        ev.severity,
        ev.action,
        ev.reason,
        ev.targetMasked || '',
      ]),
    );
  }

  return lines.join('\r\n');
}

export interface BatchPain001Params {
  monthKey: string;
  debtorName: string;
  debtorIban: string;
  records: ReadonlyArray<TransferRecord>;
  fallbackBicByRecipient?: ReadonlyMap<string, {iban: string; bic: string}>;
}

/**
 * Generates a bank-ready multi-transaction ISO 20022 pain.001.001.03 SEPA Credit Transfer XML file
 * bundling all eligible EUR IBAN transfers for the selected statement month.
 */
export function buildBatchPain001Xml(params: BatchPain001Params): {
  xml: string;
  txCount: number;
  ctrlSum: number;
} {
  const e = escapeXml;
  const nowIso = new Date().toISOString().slice(0, 19);
  const execDate = new Date().toISOString().slice(0, 10);
  const msgId = `NPX-STMT-${params.monthKey.replace(/[^0-9]/g, '')}-${Date.now().toString(36).toUpperCase().slice(-5)}`;
  const eligible = filterRecordsByMonth(params.records, params.monthKey, (r) => r.timestamp).filter(
    (tx) => isPain001Eligible(tx) && tx.amountEur > 0,
  );

  const txItems = eligible.map((tx, idx) => {
    const amt = (tx.netEur > 0 ? tx.netEur : tx.amountEur).toFixed(2);
    const known = params.fallbackBicByRecipient?.get(tx.recipient.toLowerCase());
    const creditorIban = (known?.iban || params.debtorIban).replace(/\s+/g, '').toUpperCase();
    const creditorBic = (tx.bic || known?.bic || 'DEUTDEFFXXX').replace(/\s+/g, '').toUpperCase();
    const endToEndId = sanitizeReferenceText(tx.refCode || `E2E-${idx + 1}`, 35);
    const remittance = sanitizeReferenceText(
      tx.remittanceRef || `${params.monthKey} ${tx.railLabel} ${tx.refCode}`,
      140,
    );
    return `      <CdtTrfTxInf>
        <PmtId>
          <EndToEndId>${e(endToEndId)}</EndToEndId>
        </PmtId>
        <Amt>
          <InstdAmt Ccy="EUR">${amt}</InstdAmt>
        </Amt>
        <CdtrAgt>
          <FinInstnId><BIC>${e(creditorBic)}</BIC></FinInstnId>
        </CdtrAgt>
        <Cdtr><Nm>${e(tx.recipient.slice(0, 70))}</Nm></Cdtr>
        <CdtrAcct><Id><IBAN>${e(creditorIban)}</IBAN></Id></CdtrAcct>
        <RmtInf><Ustrd>${e(remittance)}</Ustrd></RmtInf>
      </CdtTrfTxInf>`;
  });

  const ctrlSum = Number(
    eligible.reduce((acc, tx) => acc + (tx.netEur > 0 ? tx.netEur : tx.amountEur), 0).toFixed(2),
  );
  const debtorIbanClean = params.debtorIban.replace(/\s+/g, '').toUpperCase();

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${e(msgId)}</MsgId>
      <CreDtTm>${nowIso}</CreDtTm>
      <NbOfTxs>${eligible.length}</NbOfTxs>
      <CtrlSum>${ctrlSum.toFixed(2)}</CtrlSum>
      <InitgPty>
        <Nm>${e(params.debtorName.slice(0, 70))}</Nm>
      </InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${e(msgId)}-BATCH</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <BtchBookg>true</BtchBookg>
      <NbOfTxs>${eligible.length}</NbOfTxs>
      <CtrlSum>${ctrlSum.toFixed(2)}</CtrlSum>
      <PmtTpInf>
        <SvcLvl><Cd>SEPA</Cd></SvcLvl>
      </PmtTpInf>
      <ReqdExctnDt>${execDate}</ReqdExctnDt>
      <Dbtr><Nm>${e(params.debtorName.slice(0, 70))}</Nm></Dbtr>
      <DbtrAcct><Id><IBAN>${e(debtorIbanClean)}</IBAN></Id></DbtrAcct>
      <ChrgBr>SLEV</ChrgBr>
${txItems.join('\n')}
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>`;

  return {xml, txCount: eligible.length, ctrlSum};
}

/**
 * Generates a print-ready HTML monthly reconciliation report (escaped, safe download).
 */
export function buildMonthlyStatementHtml(
  summary: MonthlyStatementSummary,
  history: ReadonlyArray<TransferRecord>,
  executions: ReadonlyArray<StandingOrderExecution>,
  auditLog: ReadonlyArray<FraudGuardEvent>,
): string {
  const e = escapeXml;
  const monthTxs = filterRecordsByMonth(history, summary.monthKey, (t) => t.timestamp);
  const monthExecs = filterRecordsByMonth(executions, summary.monthKey, (x) => x.executedAt);
  const monthAudit = filterRecordsByMonth(auditLog, summary.monthKey, (a) => a.timestamp);

  const txRows = monthTxs.length
    ? monthTxs
        .map(
          (tx) =>
            `<tr><td>${e(new Date(tx.timestamp).toISOString().slice(0, 10))}</td><td>${e(tx.refCode)}</td><td>${e(tx.recipient)}</td><td>${e(tx.railLabel)}</td><td>${e(tx.destinationMasked)}</td><td>${e(tx.status)}</td><td style="text-align:right">€${tx.amountEur.toFixed(2)}</td><td style="text-align:right">€${tx.feeEur.toFixed(2)}</td></tr>`,
        )
        .join('')
    : `<tr><td colspan="8" style="color:#64748b">No payout records for ${e(summary.label)}.</td></tr>`;

  const execRows = monthExecs.length
    ? monthExecs
        .map(
          (ex) =>
            `<tr><td>${e(new Date(ex.executedAt).toISOString().slice(0, 10))}</td><td>${e(ex.orderLabel)}</td><td>${e(ex.rail)}</td><td>${e(ex.status)}</td><td>${e(ex.validationNote)}</td><td style="text-align:right">€${ex.amountEur.toFixed(2)}</td></tr>`,
        )
        .join('')
    : `<tr><td colspan="6" style="color:#64748b">No standing order executions for ${e(summary.label)}.</td></tr>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>NeuralPay XR Statement ${e(summary.monthKey)}</title>
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;margin:0;padding:32px;background:#f8fafc;color:#0f172a}
  .wrap{max-width:920px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:28px}
  h1{margin:0 0 4px;font-size:22px}
  h2{margin:24px 0 8px;font-size:14px;text-transform:uppercase;letter-spacing:.04em;color:#475569}
  .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}
  .kpi{background:#f1f5f9;border-radius:10px;padding:12px}
  .kpi span{display:block;font-size:11px;color:#64748b;text-transform:uppercase}
  .kpi strong{font-size:18px;margin-top:4px;display:block}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th,td{padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:left}
  th{font-size:11px;text-transform:uppercase;color:#64748b;background:#f8fafc}
  .foot{margin-top:20px;font-size:11px;color:#64748b}
  @media print{body{background:#fff;padding:0}.wrap{border:none}}
</style>
</head>
<body>
  <div class="wrap">
    <h1>NeuralPay XR — Monthly Statement Pack</h1>
    <div style="font-size:13px;color:#64748b">${e(summary.label)} (${e(summary.monthKey)}) · Generated ${e(new Date().toISOString().replace('T', ' ').slice(0, 19))} UTC</div>
    <div class="kpis">
      <div class="kpi"><span>Outbound Gross</span><strong>€${summary.grossEur.toFixed(2)}</strong></div>
      <div class="kpi"><span>Total Fees</span><strong>€${summary.feesEur.toFixed(2)}</strong></div>
      <div class="kpi"><span>Est. Tax Reserve</span><strong>€${summary.taxReserveEstimatedEur.toFixed(2)}</strong></div>
      <div class="kpi"><span>SEPA pain.001 Eligible</span><strong>${summary.pain001EligibleCount} (€${summary.pain001TotalEur.toFixed(2)})</strong></div>
    </div>
    <h2>Payout Ledger (${monthTxs.length})</h2>
    <table>
      <thead><tr><th>Date</th><th>Ref</th><th>Recipient</th><th>Rail</th><th>Destination</th><th>Status</th><th style="text-align:right">Gross</th><th style="text-align:right">Fee</th></tr></thead>
      <tbody>${txRows}</tbody>
    </table>
    <h2>Standing Order Executions (${monthExecs.length})</h2>
    <table>
      <thead><tr><th>Date</th><th>Order</th><th>Rail</th><th>Status</th><th>Note</th><th style="text-align:right">Amount</th></tr></thead>
      <tbody>${execRows}</tbody>
    </table>
    <h2>FraudGuard Security Events (${monthAudit.length})</h2>
    <div class="foot">Blocked / Logged events in period: ${monthAudit.length} · All IBAN destinations masked for reconciliation safety.</div>
  </div>
</body>
</html>`;
}
