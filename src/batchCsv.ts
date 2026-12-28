import {lookupBankByIban, validateBic, validateIban} from './iban.ts';
import {sanitizeReferenceText} from './security.ts';
import type {BatchPayoutRow} from './types.ts';

const MAX_BATCH_ROWS = 50;
export const MAX_CSV_BYTES = 256 * 1024;

/**
 * Minimal RFC-4180 CSV line parser supporting quoted commas and escaped quotes.
 */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export interface BatchParseSummary {
  rows: BatchPayoutRow[];
  validCount: number;
  invalidCount: number;
  totalValidEur: number;
  truncated: boolean;
}

/**
 * Parses and strictly validates a multi-IBAN payout CSV:
 * Expected columns: Recipient, IBAN, AmountEUR, BIC (optional), Reference (optional)
 */
export function parseBatchPayoutCsv(rawText: string): BatchParseSummary {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return {rows: [], validCount: 0, invalidCount: 0, totalValidEur: 0, truncated: false};
  }

  // Skip header row if the first line clearly contains column labels.
  const firstLower = lines[0].toLowerCase();
  const hasHeader =
    firstLower.includes('iban') ||
    firstLower.includes('recipient') ||
    firstLower.includes('amount');
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const truncated = dataLines.length > MAX_BATCH_ROWS;
  const cappedLines = dataLines.slice(0, MAX_BATCH_ROWS);

  const rows: BatchPayoutRow[] = [];
  let validCount = 0;
  let invalidCount = 0;
  let totalValidEur = 0;

  cappedLines.forEach((line, idx) => {
    const cols = parseCsvLine(line);
    const recipient = (cols[0] ?? '').slice(0, 40);
    const ibanRaw = cols[1] ?? '';
    const amountRaw = (cols[2] ?? '').replace(/[€,\s]/g, '');
    const bicRaw = (cols[3] ?? '').toUpperCase();
    const reference = sanitizeReferenceText(cols[4] ?? `BATCH-${idx + 1}`, 35);

    const amountEur = Number(amountRaw);
    const ibanCheck = validateIban(ibanRaw);

    let error: string | undefined;
    let resolvedBic = bicRaw;
    let bankName: string | undefined;

    if (!recipient) {
      error = 'Missing recipient name';
    } else if (!ibanCheck.valid) {
      error = ibanCheck.message;
    } else if (!Number.isFinite(amountEur) || amountEur < 1 || amountEur > 100000) {
      error = 'Amount must be €1–€100,000';
    } else {
      const bank = lookupBankByIban(ibanCheck.normalized);
      bankName = bank.bankName;
      if (!resolvedBic) {
        resolvedBic = bank.bic;
      } else if (!validateBic(resolvedBic)) {
        error = 'Invalid BIC/SWIFT code';
      }
    }

    const valid = !error;
    if (valid) {
      validCount++;
      totalValidEur += amountEur;
    } else {
      invalidCount++;
    }

    rows.push({
      rowNumber: idx + 1,
      recipient,
      iban: ibanCheck.valid ? ibanCheck.formatted : ibanRaw,
      bic: resolvedBic,
      amountEur: Number.isFinite(amountEur) ? Number(amountEur.toFixed(2)) : 0,
      reference,
      valid,
      error,
      bankName,
    });
  });

  return {
    rows,
    validCount,
    invalidCount,
    totalValidEur: Number(totalValidEur.toFixed(2)),
    truncated,
  };
}

export function buildSampleBatchCsv(): string {
  return [
    'Recipient,IBAN,AmountEUR,BIC,Reference',
    'Elena Novak,DE89 3704 0044 0532 0130 00,450.00,COBADEFFXXX,PAYROLL-MAR-01',
    'Nordic Vault B.V.,NL91 ABNA 0417 1643 00,620.50,ABNANL2AXXX,INV-2026-088',
    'Atelier Lumiere SAS,FR76 3000 6000 0112 3456 7890 189,380.00,AGRIFRPPXXX,RETAINER-Q1',
  ].join('\r\n');
}
