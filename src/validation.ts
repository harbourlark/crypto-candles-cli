import {
  EXCHANGES,
  INTERVALS,
  type CandleInterval,
  type ExchangeId,
  type OutputFormat,
} from './types.js';

export const OUTPUT_FORMATS = ['table', 'csv', 'json', 'ndjson'] as const;

export const DEFAULT_LIMIT = 24;
export const MAX_LIMIT = 500;
export const DEFAULT_TIMEOUT_MS = 15_000;
export const MIN_TIMEOUT_MS = 500;
export const MAX_TIMEOUT_MS = 120_000;

// Hyperliquid coins can carry a "k" prefix (kPEPE) and HIP-3 markets use "dex:COIN".
const ASSET_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,29}$/;

/** Error raised for invalid user input (exchange, symbol, interval, limit, timeout, format). */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function isExchangeId(value: string): value is ExchangeId {
  return (EXCHANGES as readonly string[]).includes(value);
}

export function isCandleInterval(value: string): value is CandleInterval {
  return (INTERVALS as readonly string[]).includes(value);
}

export function isOutputFormat(value: string): value is OutputFormat {
  return (OUTPUT_FORMATS as readonly string[]).includes(value);
}

export function assertExchange(raw: unknown): ExchangeId {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new ValidationError(
      `exchange must be a non-empty string. Supported: ${EXCHANGES.join(', ')}`,
    );
  }
  const id = raw.trim().toLowerCase();
  if (!isExchangeId(id)) {
    throw new ValidationError(
      `Unsupported exchange "${raw}". Supported: ${EXCHANGES.join(', ')}`,
    );
  }
  return id;
}

export function assertInterval(raw: unknown): CandleInterval {
  if (raw === undefined) return '1h';
  if (typeof raw !== 'string' || !isCandleInterval(raw.trim())) {
    throw new ValidationError(
      `Unsupported interval "${String(raw)}". Supported: ${INTERVALS.join(', ')}`,
    );
  }
  return raw.trim() as CandleInterval;
}

export function assertAssetCode(raw: unknown, label: string): string {
  if (typeof raw !== 'string') {
    throw new ValidationError(`${label} must be a string, e.g. BTC.`);
  }
  const cleaned = raw.trim();
  if (!ASSET_RE.test(cleaned)) {
    throw new ValidationError(
      `Invalid ${label} "${raw}". Expected 1-30 letters, digits, or ".", "_", "-", ":".`,
    );
  }
  return cleaned;
}

function toInteger(raw: unknown): number | undefined {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) {
    return Number.parseInt(raw, 10);
  }
  return undefined;
}

export function assertLimit(raw?: unknown): number {
  if (raw === undefined) return DEFAULT_LIMIT;
  const n = toInteger(raw);
  if (n === undefined || !Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    throw new ValidationError(
      `limit must be an integer between 1 and ${MAX_LIMIT}, received "${String(raw)}".`,
    );
  }
  return n;
}

export function assertTimeoutMs(raw?: unknown): number {
  if (raw === undefined) return DEFAULT_TIMEOUT_MS;
  const n = toInteger(raw);
  if (
    n === undefined ||
    !Number.isInteger(n) ||
    n < MIN_TIMEOUT_MS ||
    n > MAX_TIMEOUT_MS
  ) {
    throw new ValidationError(
      `timeout must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS} milliseconds, received "${String(raw)}".`,
    );
  }
  return n;
}

export function assertOutputFormat(raw: unknown): OutputFormat {
  if (typeof raw !== 'string' || !isOutputFormat(raw.trim().toLowerCase())) {
    throw new ValidationError(
      `format must be one of: ${OUTPUT_FORMATS.join(', ')}, received "${String(raw)}".`,
    );
  }
  return raw.trim().toLowerCase() as OutputFormat;
}
