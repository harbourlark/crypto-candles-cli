import type { CandleTime } from './history.js';

export const EXCHANGES = [
  'hyperliquid',
  'binance',
  'bybit',
  'okx',
  'bitget',
  'kucoin',
  'gateio',
  'coinbase',
  'kraken',
  'htx',
] as const;

export type ExchangeId = (typeof EXCHANGES)[number];

export const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;

export type CandleInterval = (typeof INTERVALS)[number];

export type OutputFormat = 'table' | 'csv' | 'json' | 'ndjson';

export interface Candle {
  exchange: ExchangeId;
  symbol: string;
  interval: CandleInterval;
  timestamp: number;
  isoTime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface FetchCandlesOptions {
  /** Exchange id. Defaults to "hyperliquid". */
  exchange?: ExchangeId;
  /** Base asset, e.g. BTC, ETH, kPEPE. Defaults to "BTC". */
  symbol?: string;
  /** Quote asset where applicable. Defaults to "USDT" (USD on Coinbase and Kraken). */
  quote?: string;
  /** Candle interval. Defaults to "1h". */
  interval?: CandleInterval;
  /** Number of most recent candles to return, 1..500. Defaults to 24. */
  limit?: number;
  /** Per-request timeout in milliseconds, 500..120000. Defaults to 15000. */
  timeoutMs?: number;
  /** Optional AbortSignal to cancel the request. */
  signal?: AbortSignal;
  /** Inclusive lower bound on candle opening time. Defaults to recent candles. */
  start?: CandleTime;
  /** Exclusive upper bound on candle opening time. */
  end?: CandleTime;
  /** Exclude the candle that is still open. Defaults to false. */
  closedOnly?: boolean;
}
