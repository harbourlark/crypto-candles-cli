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
  exchange: ExchangeId;
  symbol: string;
  quote?: string;
  interval?: CandleInterval;
  limit?: number;
}
