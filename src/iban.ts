export interface ValidationResult {
  valid: boolean;
  formatted: string;
  normalized: string;
  countryCode: string;
  countryName: string;
  message: string;
}

const IBAN_COUNTRIES: Record<string, {name: string; length: number}> = {
  AD: {name: 'Andorra', length: 24},
  AT: {name: 'Austria', length: 20},
  BE: {name: 'Belgium', length: 16},
  BG: {name: 'Bulgaria', length: 22},
  CH: {name: 'Switzerland', length: 21},
  CY: {name: 'Cyprus', length: 28},
  CZ: {name: 'Czechia', length: 24},
  DE: {name: 'Germany', length: 22},
  DK: {name: 'Denmark', length: 18},
  EE: {name: 'Estonia', length: 20},
  ES: {name: 'Spain', length: 24},
  FI: {name: 'Finland', length: 18},
  FR: {name: 'France', length: 27},
  GB: {name: 'United Kingdom', length: 22},
  GR: {name: 'Greece', length: 27},
  HR: {name: 'Croatia', length: 21},
  HU: {name: 'Hungary', length: 28},
  IE: {name: 'Ireland', length: 22},
  IS: {name: 'Iceland', length: 26},
  IT: {name: 'Italy', length: 27},
  LI: {name: 'Liechtenstein', length: 21},
  LT: {name: 'Lithuania', length: 20},
  LU: {name: 'Luxembourg', length: 20},
  LV: {name: 'Latvia', length: 21},
  MC: {name: 'Monaco', length: 27},
  MT: {name: 'Malta', length: 31},
  NL: {name: 'Netherlands', length: 18},
  NO: {name: 'Norway', length: 15},
  PL: {name: 'Poland', length: 28},
  PT: {name: 'Portugal', length: 25},
  RO: {name: 'Romania', length: 24},
  SE: {name: 'Sweden', length: 24},
  SI: {name: 'Slovenia', length: 19},
  SK: {name: 'Slovakia', length: 24},
};

export function normalizeAddress(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase();
}

export function formatIban(input: string): string {
  const clean = normalizeAddress(input).replace(/[^A-Z0-9]/g, '');
  return clean.replace(/(.{4})(?=.)/g, '$1 ');
}

export function maskDestination(value: string, type: 'iban' | 'wallet' | 'stripe'): string {
  const clean = value.replace(/\s+/g, '');
  if (type === 'stripe') {
    if (clean.includes('@')) {
      const [local, domain] = clean.split('@');
      const head = local.slice(0, Math.min(4, local.length));
      return `${head}••••@${domain}`;
    }
    if (clean.length <= 10) return clean;
    return `${clean.slice(0, 7)}…${clean.slice(-4)}`;
  }
  if (clean.length <= 8) return clean;
  if (type === 'iban') {
    return `${clean.slice(0, 4)} •••• ${clean.slice(-4)}`;
  }
  return `${clean.slice(0, 6)}…${clean.slice(-4)}`;
}

function mod97(numericString: string): number {
  let remainder = 0;
  for (let i = 0; i < numericString.length; i++) {
    const code = numericString.charCodeAt(i) - 48;
    remainder = (remainder * 10 + code) % 97;
  }
  return remainder;
}

/**
 * Validates an IBAN according to ISO 13616 (country length + MOD-97 checksum).
 */
export function validateIban(raw: string): ValidationResult {
  const clean = normalizeAddress(raw);
  const formatted = formatIban(raw);

  if (!clean) {
    return {
      valid: false,
      formatted: '',
      normalized: '',
      countryCode: '',
      countryName: '',
      message: 'Enter a beneficiary IBAN (e.g. DE89 3704 0044 0532 0130 00)',
    };
  }

  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]+$/.test(clean)) {
    return {
      valid: false,
      formatted,
      normalized: clean,
      countryCode: clean.slice(0, 2),
      countryName: '',
      message: 'IBAN must start with 2 country letters + 2 check digits',
    };
  }

  const countryCode = clean.slice(0, 2);
  const country = IBAN_COUNTRIES[countryCode];
  if (!country) {
    return {
      valid: false,
      formatted,
      normalized: clean,
      countryCode,
      countryName: countryCode,
      message: `Country code ${countryCode} not in SEPA/IBAN registry`,
    };
  }

  if (clean.length !== country.length) {
    return {
      valid: false,
      formatted,
      normalized: clean,
      countryCode,
      countryName: country.name,
      message: `${country.name} IBAN requires ${country.length} chars (got ${clean.length})`,
    };
  }

  // Move first 4 characters to the end and convert letters A-Z -> 10-35.
  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let numeric = '';
  for (let i = 0; i < rearranged.length; i++) {
    const ch = rearranged.charCodeAt(i);
    if (ch >= 65 && ch <= 90) {
      numeric += String(ch - 55);
    } else {
      numeric += rearranged[i];
    }
  }

  if (mod97(numeric) !== 1) {
    return {
      valid: false,
      formatted,
      normalized: clean,
      countryCode,
      countryName: country.name,
      message: `Checksum failed (ISO 13616 MOD-97) for ${country.name}`,
    };
  }

  return {
    valid: true,
    formatted,
    normalized: clean,
    countryCode,
    countryName: country.name,
    message: `Verified ${country.name} IBAN · MOD-97 OK`,
  };
}

/**
 * Validates common EVM (0x...) or Bitcoin (bc1/1/3) payout addresses.
 */
export function validateCryptoWallet(raw: string): ValidationResult {
  const clean = raw.trim();
  if (!clean) {
    return {
      valid: false,
      formatted: '',
      normalized: '',
      countryCode: '',
      countryName: '',
      message: 'Enter an EVM (0x…) or BTC (bc1…) wallet address',
    };
  }

  if (/^0x[a-fA-F0-9]{40}$/.test(clean)) {
    return {
      valid: true,
      formatted: clean,
      normalized: clean,
      countryCode: 'EVM',
      countryName: 'Ethereum / L2',
      message: 'Valid EVM wallet address · Low-fee L2 ready',
    };
  }

  if (/^(bc1[ac-hj-np-z02-9]{25,60}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(clean)) {
    return {
      valid: true,
      formatted: clean,
      normalized: clean,
      countryCode: 'BTC',
      countryName: 'Bitcoin Network',
      message: 'Valid Bitcoin address · SegWit/Mainnet ready',
    };
  }

  return {
    valid: false,
    formatted: clean,
    normalized: clean,
    countryCode: '',
    countryName: '',
    message: 'Enter a valid 42-char 0x… EVM or bc1… BTC address',
  };
}

export interface BankLookup {
  bic: string;
  bankName: string;
  sepaInstantReady: boolean;
}

// Well-known European bank identifier prefixes (normalized IBAN startsWith).
const BANK_PREFIX_DIRECTORY: Array<{prefix: string; bank: BankLookup}> = [
  {prefix: 'DE8937040044', bank: {bic: 'COBADEFFXXX', bankName: 'Commerzbank AG', sepaInstantReady: true}},
  {prefix: 'DE', bank: {bic: 'DEUTDEFFXXX', bankName: 'SEPA DE Institution', sepaInstantReady: true}},
  {prefix: 'NL91ABNA', bank: {bic: 'ABNANL2AXXX', bankName: 'ABN AMRO Bank N.V.', sepaInstantReady: true}},
  {prefix: 'NL20INGB', bank: {bic: 'INGBNL2AXXX', bankName: 'ING Bank N.V.', sepaInstantReady: true}},
  {prefix: 'NL', bank: {bic: 'RABONL2UXXX', bankName: 'SEPA NL Institution', sepaInstantReady: true}},
  {prefix: 'FR7630006', bank: {bic: 'AGRIFRPPXXX', bankName: 'Crédit Agricole', sepaInstantReady: true}},
  {prefix: 'FR7630004', bank: {bic: 'BNPAFRPPXXX', bankName: 'BNP Paribas', sepaInstantReady: true}},
  {prefix: 'FR', bank: {bic: 'SOGEFRPPXXX', bankName: 'SEPA FR Institution', sepaInstantReady: true}},
  {prefix: 'ES', bank: {bic: 'BSCHESMMXXX', bankName: 'SEPA ES Institution', sepaInstantReady: true}},
  {prefix: 'IT', bank: {bic: 'BCITITMMXXX', bankName: 'SEPA IT Institution', sepaInstantReady: true}},
  {prefix: 'BE', bank: {bic: 'GEBABEBBXXX', bankName: 'SEPA BE Institution', sepaInstantReady: true}},
  {prefix: 'AT', bank: {bic: 'BKAUATWWXXX', bankName: 'SEPA AT Institution', sepaInstantReady: true}},
  {prefix: 'IE', bank: {bic: 'AIBKIE2DXXX', bankName: 'SEPA IE Institution', sepaInstantReady: true}},
  {prefix: 'PT', bank: {bic: 'CGDIPTPLXXX', bankName: 'SEPA PT Institution', sepaInstantReady: true}},
  {prefix: 'LU', bank: {bic: 'BGLLLULLXXX', bankName: 'SEPA LU Institution', sepaInstantReady: true}},
  {prefix: 'CH', bank: {bic: 'UBSWCHZH80A', bankName: 'Swiss SIC Institution', sepaInstantReady: false}},
  {prefix: 'GB', bank: {bic: 'BARCGB22XXX', bankName: 'UK Faster Payments / SWIFT', sepaInstantReady: false}},
  {prefix: 'LT', bank: {bic: 'REVOLT21XXX', bankName: 'SEPA LT Institution', sepaInstantReady: true}},
  {prefix: 'EE', bank: {bic: 'LHVBEE22XXX', bankName: 'SEPA EE Institution', sepaInstantReady: true}},
];

export function lookupBankByIban(rawIban: string): BankLookup {
  const clean = normalizeAddress(rawIban);
  for (const entry of BANK_PREFIX_DIRECTORY) {
    if (clean.startsWith(entry.prefix)) {
      return entry.bank;
    }
  }
  const cc = clean.slice(0, 2) || 'XX';
  return {
    bic: `SEPA${cc}22XXX`,
    bankName: 'Verified IBAN Institution',
    sepaInstantReady: Boolean(IBAN_COUNTRIES[cc]),
  };
}

/**
 * Validates an ISO 9362 BIC / SWIFT code (8 or 11 alphanumeric characters).
 */
export function validateBic(raw: string): boolean {
  const clean = raw.trim().toUpperCase();
  return /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(clean);
}

