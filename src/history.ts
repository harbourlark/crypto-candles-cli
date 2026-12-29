import type { Candle as HyperliquidCandle, GetCandlesRequest } from '@siebly/hyperliquid-api';
import type { FuturesGetKlinesReq, FuturesKline } from '@siebly/htx-api';
import type { SpotGetOHLCParams, SpotOHLCData } from '@siebly/kraken-api';
import type { Kline as BinanceKline, KlinesParams } from 'binance';
import type {
  SpotCandlesRequestV2,
  SpotCandlestickV2,
  SpotHistoricCandlesRequestV2,
} from 'bitget-api';
import type { GetKlineParamsV5, OHLCVKlineV5 } from 'bybit-api';
import type { GetAdvTradePublicProductCandlesRequest } from 'coinbase-api';
import type { GetSpotCandlesReq, SpotCandle } from 'gateio-api';
import type { GetSpotKlinesRequest, Kline as KucoinKline } from 'kucoin-api';
import type { Candle as OkxCandle, CandleRequest } from 'okx-api';
import * as clients from './clients.js';
import { withTimeoutAndSignal } from './timeout.js';
import type { Candle, CandleInterval, ExchangeId, FetchCandlesOptions } from './types.js';
import {
  ValidationError,
  assertAssetCode,
  assertExchange,
  assertInterval,
  assertLimit,
  assertTimeoutMs,
} from './validation.js';

export const INTERVAL_MS: Readonly<Record<CandleInterval, number>> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

/** Maximum number of candle intervals in one date-range download. */
export const MAX_RANGE_CANDLES = 10_000;

/**
 * Milliseconds since the Unix epoch, a Date, YYYY-MM-DD, or an ISO 8601 date and
 * time. Values without a time zone are interpreted as UTC.
 */
export type CandleTime = string | number | Date;

export interface FetchCandleRangeOptions extends Omit<FetchCandlesOptions, 'limit'> {
  /** Inclusive lower bound on candle opening time. */
  start?: CandleTime;
  /** Exclusive upper bound on candle opening time. Defaults to now. */
  end?: CandleTime;
  /** Number of intervals before end when start is omitted. Defaults to 24. */
  limit?: number;
  /** Exclude the candle that is still open. Defaults to false. */
  closedOnly?: boolean;
}

export interface CandleGap {
  /** Opening time of the first missing candle. */
  start: number;
  /** End of the last missing candle (exclusive). */
  end: number;
  startTime: string;
  endTime: string;
  missingCandles: number;
}

export interface CandleRangeResult {
  exchange: ExchangeId;
  interval: CandleInterval;
  /** Inclusive start of the requested range. */
  start: number;
  /** Exclusive end of the requested range. */
  end: number;
  candles: Candle[];
  gaps: CandleGap[];
  missingCandles: number;
  /** Number of exchange requests made. */
  requests: number;
}

export function parseCandleTime(raw: unknown, label = 'time'): number {
  let ms: number | undefined;
  if (raw instanceof Date) {
    ms = raw.getTime();
  } else if (typeof raw === 'number') {
    if (Number.isSafeInteger(raw)) ms = raw;
  } else if (typeof raw === 'string') {
    const value = raw.trim();
    if (/^\d+$/.test(value)) {
      ms = Number(value);
    } else {
      const match =
        /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(
          value,
        );
      if (match) {
        const [, y, mo, d, h = '00', mi = '00', sec = '00'] = match;
        const year = Number(y);
        const month = Number(mo);
        const day = Number(d);
        const calendar = new Date(Date.UTC(year, month - 1, day));
        if (
          calendar.getUTCFullYear() === year &&
          calendar.getUTCMonth() === month - 1 &&
          calendar.getUTCDate() === day &&
          Number(h) < 24 &&
          Number(mi) < 60 &&
          Number(sec) < 60
        ) {
          const iso = value.includes('T') ? value : value + 'T00:00:00';
          ms = Date.parse(match[8] ? iso : iso + 'Z');
        }
      }
    }
  }
  if (ms === undefined || !Number.isSafeInteger(ms) || ms < 0) {
    throw new ValidationError(
      `${label} must be a UTC date (YYYY-MM-DD), an ISO 8601 date and time, or milliseconds since the Unix epoch.`,
    );
  }
  return ms;
}

const PAGE_SIZE: Record<ExchangeId, number> = {
  hyperliquid: 1000,
  binance: 1000,
  bybit: 1000,
  okx: 300,
  bitget: 200,
  kucoin: 1000,
  gateio: 1000,
  coinbase: 300,
  kraken: MAX_RANGE_CANDLES,
  htx: 500,
};

type Mapping<T> = Record<CandleInterval, T>;

const BYBIT_INTERVALS: Mapping<GetKlineParamsV5['interval']> = {
  '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D',
};
const OKX_INTERVALS: Mapping<NonNullable<CandleRequest['bar']>> = {
  '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1Dutc',
};
const BITGET_INTERVALS: Mapping<SpotCandlesRequestV2['granularity']> = {
  '1m': '1min', '5m': '5min', '15m': '15min', '1h': '1h', '4h': '4h', '1d': '1Dutc',
};
const KUCOIN_INTERVALS: Mapping<GetSpotKlinesRequest['type']> = {
  '1m': '1min', '5m': '5min', '15m': '15min', '1h': '1hour', '4h': '4hour', '1d': '1day',
};
const COINBASE_INTERVALS: Mapping<GetAdvTradePublicProductCandlesRequest['granularity']> = {
  '1m': 'ONE_MINUTE', '5m': 'FIVE_MINUTE', '15m': 'FIFTEEN_MINUTE',
  '1h': 'ONE_HOUR', '4h': 'ONE_HOUR', '1d': 'ONE_DAY',
};
const KRAKEN_INTERVALS: Mapping<NonNullable<SpotGetOHLCParams['interval']>> = {
  '1m': 1, '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440,
};
const HTX_INTERVALS: Mapping<FuturesGetKlinesReq['period']> = {
  '1m': '1min', '5m': '5min', '15m': '15min', '1h': '60min', '4h': '4hour', '1d': '1day',
};

interface Series {
  exchange: ExchangeId;
  base: string;
  quote: string;
  interval: CandleInterval;
}

interface Window {
  /** Inclusive, aligned opening time. */
  start: number;
  /** Exclusive, aligned end. */
  end: number;
}

function candle(
  s: Series,
  symbol: string,
  timestamp: number | string,
  open: number | string,
  high: number | string,
  low: number | string,
  close: number | string,
  volume: number | string,
): Candle {
  const time = Number(timestamp);
  const input = [open, high, low, close, volume, time];
  const values = input.map((v) =>
    v === null || v === undefined || v === '' ? Number.NaN : Number(v),
  );
  if (!values.every(Number.isFinite) || !Number.isFinite(new Date(time).getTime())) {
    throw new Error(`${s.exchange} returned a candle with non-numeric values for ${symbol}`);
  }
  return {
    exchange: s.exchange,
    symbol,
    interval: s.interval,
    timestamp: time,
    isoTime: new Date(time).toISOString(),
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number(volume),
  };
}

function rowsOrThrow<T>(rows: T[] | undefined | null, exchange: ExchangeId): T[] {
  if (!Array.isArray(rows)) throw new Error(`${exchange} returned an invalid candle response`);
  return rows;
}

const sec = (ms: number): number => Math.floor(ms / 1000);
const BITGET_RECENT_MS = 28 * 86_400_000;

async function requestWindow(s: Series, w: Window): Promise<Candle[]> {
  const { exchange, base, quote, interval } = s;
  const limit = Math.ceil((w.end - w.start) / INTERVAL_MS[interval]);
  const last = w.end - 1;
  const pair = `${base}${quote}`;
  const dashed = `${base}-${quote}`;

  switch (exchange) {
    case 'hyperliquid': {
      const params: GetCandlesRequest = { coin: base, interval, startTime: w.start, endTime: last };
      const rows = await clients.getHyperliquidClient().getCandles(params);
      return rowsOrThrow(rows, exchange).map((k: HyperliquidCandle) =>
        candle(s, base, k.t, k.o, k.h, k.l, k.c, k.v));
    }
    case 'binance': {
      const params: KlinesParams = { symbol: pair, interval, startTime: w.start, endTime: last, limit };
      const rows = await clients.getBinanceClient().getKlines(params);
      return rowsOrThrow(rows, exchange).map((k: BinanceKline) =>
        candle(s, pair, k[0], k[1], k[2], k[3], k[4], k[5]));
    }
    case 'bybit': {
      const params: GetKlineParamsV5 = {
        category: 'spot', symbol: pair, interval: BYBIT_INTERVALS[interval],
        start: w.start, end: last, limit,
      };
      const res = await clients.getBybitClient().getKline(params);
      return rowsOrThrow(res.result?.list, exchange).map((k: OHLCVKlineV5) =>
        candle(s, pair, Number(k[0]), k[1], k[2], k[3], k[4], k[5]));
    }
    case 'okx': {
      const params: CandleRequest = {
        instId: dashed, bar: OKX_INTERVALS[interval],
        before: String(w.start - 1), after: String(w.end), limit: String(limit),
      };
      if (w.start === 0) delete params.before;
      const rows = await clients.getOkxClient().getHistoricCandles(params);
      return rowsOrThrow(rows, exchange).map((k: OkxCandle) =>
        candle(s, dashed, Number(k[0]), k[1], k[2], k[3], k[4], k[5]));
    }
    case 'bitget': {
      const client = clients.getBitgetClient();
      const granularity = BITGET_INTERVALS[interval];
      // The regular endpoint includes the currently open candle; older data is
      // only available through the historical endpoint.
      let rows: SpotCandlestickV2[];
      if (w.start >= Date.now() - BITGET_RECENT_MS) {
        const params: SpotCandlesRequestV2 = {
          symbol: pair, granularity, startTime: String(w.start - 1),
          endTime: String(last), limit: String(limit),
        };
        rows = (await client.getSpotCandles(params)).data;
      } else {
        const params: SpotHistoricCandlesRequestV2 = {
          symbol: pair, granularity, endTime: String(w.end), limit: String(limit),
        };
        rows = (await client.getSpotHistoricCandles(params)).data;
      }
      return rowsOrThrow(rows, exchange).map((k: SpotCandlestickV2) =>
        candle(s, pair, Number(k[0]), k[1], k[2], k[3], k[4], k[5]));
    }
    case 'kucoin': {
      const params: GetSpotKlinesRequest = {
        symbol: dashed, type: KUCOIN_INTERVALS[interval], startAt: sec(w.start), endAt: sec(last),
      };
      const res = await clients.getKucoinClient().getKlines(params);
      return rowsOrThrow(res.data, exchange).map((k: KucoinKline) =>
        candle(s, dashed, Number(k[0]) * 1000, k[1], k[3], k[4], k[2], k[5]));
    }
    case 'gateio': {
      const symbol = `${base}_${quote}`;
      const params: GetSpotCandlesReq = {
        currency_pair: symbol, interval, from: sec(w.start), to: sec(last),
      };
      const rows = await clients.getGateioClient().getSpotCandles(params);
      return rowsOrThrow(rows, exchange).map((k: SpotCandle) =>
        candle(s, symbol, Number(k[0]) * 1000, k[5], k[3], k[4], k[2], k[6]));
    }
    case 'coinbase': {
      const symbol = `${base}-${quote === 'USDT' ? 'USD' : quote}`;
      const params: GetAdvTradePublicProductCandlesRequest = {
        product_id: symbol, start: String(sec(w.start)), end: String(sec(last)),
        granularity: COINBASE_INTERVALS[interval], limit,
      };
      const res = await clients.getCoinbaseClient().getPublicProductCandles(params);
      return rowsOrThrow(res.candles, exchange).map((k) =>
        candle(s, symbol, Number(k.start) * 1000, k.open, k.high, k.low, k.close, k.volume));
    }
    case 'kraken': {
      const symbol = `${base}${quote === 'USDT' ? 'USD' : quote}`;
      const params: SpotGetOHLCParams = {
        pair: symbol, interval: KRAKEN_INTERVALS[interval],
        since: Math.max(0, sec(w.start) - 1),
      };
      const res = await clients.getKrakenClient().getCandles(params);
      const key = Object.keys(res.result ?? {}).find((k) => k !== 'last');
      if (!key) return [];
      const rows = res.result[key];
      if (!Array.isArray(rows)) throw new Error('kraken returned an invalid candle response');
      return rows.map((k: SpotOHLCData) =>
        candle(s, symbol, Number(k[0]) * 1000, k[1], k[2], k[3], k[4], k[6]));
    }
    case 'htx': {
      const params: FuturesGetKlinesReq = {
        contract_code: dashed, period: HTX_INTERVALS[interval], from: sec(w.start), to: sec(last),
      };
      const res = await clients.getHtxClient().getLinearSwapKlines(params);
      return rowsOrThrow(res.data, exchange).map((k: FuturesKline) =>
        candle(s, dashed, k.id * 1000, k.open, k.high, k.low, k.close, k.amount));
    }
    default: {
      const exhaustive: never = exchange;
      throw new ValidationError(`Unsupported exchange "${String(exhaustive)}"`);
    }
  }
}

function sourceInterval(exchange: ExchangeId, interval: CandleInterval): CandleInterval {
  if (exchange === 'coinbase' && interval === '4h') return '1h';
  if (exchange === 'htx' && interval === '1d') return '4h';
  return interval;
}

/** Aggregate chronological or unordered candles into UTC-aligned intervals. */
export function aggregateCandles(
  candles: readonly Candle[],
  interval: CandleInterval,
): Candle[] {
  const target = assertInterval(interval);
  const step = INTERVAL_MS[target];
  const sorted = [...candles].sort((a, b) => a.timestamp - b.timestamp);
  const buckets = new Map<number, Candle>();
  for (const c of sorted) {
    const time = Math.floor(c.timestamp / step) * step;
    const existing = buckets.get(time);
    if (!existing) {
      buckets.set(time, {
        ...c,
        interval: target,
        timestamp: time,
        isoTime: new Date(time).toISOString(),
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
    }
  }
  return [...buckets.values()];
}

function abortError(signal: AbortSignal, label: string): Error {
  return signal.reason instanceof Error ? signal.reason : new Error(label + ' request aborted');
}

function readableError(err: unknown): unknown {
  if (err instanceof Error) return err;
  if (err !== null && typeof err === 'object') {
    const e = err as { message?: unknown; body?: { msg?: unknown; message?: unknown } };
    const detail = e.body?.msg ?? e.body?.message ?? e.message;
    if (typeof detail === 'string') return new Error(detail, { cause: err });
  }
  return err;
}

function validateSignal(signal: unknown): asserts signal is AbortSignal | undefined {
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new ValidationError('signal must be an AbortSignal.');
  }
}

interface DownloadResult {
  candles: Candle[];
  requests: number;
}

/** Download aggregated output candles for aligned [start, end). */
async function download(
  series: Series,
  start: number,
  end: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<DownloadResult> {
  const source: Series = {
    ...series,
    interval: sourceInterval(series.exchange, series.interval),
  };
  const sourceStep = INTERVAL_MS[source.interval];
  const pageSize = PAGE_SIZE[series.exchange];
  const collected = new Map<number, Candle>();
  const label = `${series.exchange} ${series.base} ${series.interval}`;
  let requests = 0;
  const now = Date.now();
  // Do not request candles that have not opened yet.
  const sourceEnd = Math.min(end, (Math.floor(now / sourceStep) + 1) * sourceStep);

  let cursor = start;
  while (cursor < sourceEnd) {
    if (signal?.aborted) throw abortError(signal, label);
    let windowEnd = Math.min(sourceEnd, cursor + pageSize * sourceStep);

    // Bitget's historical endpoint omits the open candle. Fetch that candle
    // separately through the recent endpoint when the window spans both.
    if (series.exchange === 'bitget' && cursor < now - BITGET_RECENT_MS) {
      const current = Math.floor(now / sourceStep) * sourceStep;
      if (cursor < current && windowEnd > current) windowEnd = current;
    }

    const window: Window = { start: cursor, end: windowEnd };
    let rows: Candle[];
    try {
      rows = await withTimeoutAndSignal(requestWindow(source, window), timeoutMs, label, signal);
    } catch (err) {
      throw readableError(err);
    }
    requests += 1;
    for (const c of rows) {
      if (c.timestamp >= window.start && c.timestamp < window.end) {
        collected.set(c.timestamp, c);
      }
    }
    cursor = windowEnd;
  }
  if (signal?.aborted) throw abortError(signal, label);

  const sorted = [...collected.values()].sort((a, b) => a.timestamp - b.timestamp);
  return {
    candles: source.interval === series.interval ? sorted : aggregateCandles(sorted, series.interval),
    requests,
  };
}

function findGaps(candles: readonly Candle[], start: number, end: number, step: number): CandleGap[] {
  const gaps: CandleGap[] = [];
  let expected = start;
  const add = (from: number, to: number): void => {
    if (to <= from) return;
    gaps.push({
      start: from,
      end: to,
      startTime: new Date(from).toISOString(),
      endTime: new Date(to).toISOString(),
      missingCandles: Math.round((to - from) / step),
    });
  };
  for (const c of candles) {
    add(expected, c.timestamp);
    expected = c.timestamp + step;
  }
  add(expected, end);
  return gaps;
}

/**
 * Download candles whose opening times fall in [start, end), following exchange
 * pagination automatically. All intervals are aligned to UTC. Missing intervals
 * are reported as gaps and are never filled with synthetic candles.
 *
 * If start is omitted, the range contains the limit intervals before end.
 */
export async function fetchCandleRange(options: FetchCandleRangeOptions): Promise<CandleRangeResult> {
  if (options === null || typeof options !== 'object') {
    throw new ValidationError('fetchCandleRange options must be an object.');
  }
  const exchange = assertExchange(options.exchange ?? 'hyperliquid');
  const base = assertAssetCode(options.symbol ?? 'BTC', 'symbol').toUpperCase();
  const quote = assertAssetCode(options.quote ?? 'USDT', 'quote').toUpperCase();
  const interval = assertInterval(options.interval);
  const timeoutMs = assertTimeoutMs(options.timeoutMs);
  const signal = options.signal;
  validateSignal(signal);
  if (options.closedOnly !== undefined && typeof options.closedOnly !== 'boolean') {
    throw new ValidationError('closedOnly must be a boolean.');
  }
  if (options.start === undefined && options.end === undefined) {
    throw new ValidationError('Provide start, end, or both.');
  }

  const now = Date.now();
  const step = INTERVAL_MS[interval];
  const requestedEnd = options.end === undefined ? now + 1 : parseCandleTime(options.end, 'end');
  let stop = Math.ceil(Math.min(requestedEnd, now + 1) / step) * step;
  if (options.closedOnly) stop = Math.min(stop, Math.floor(now / step) * step);

  let start: number;
  if (options.start !== undefined) {
    if (options.limit !== undefined) {
      throw new ValidationError('limit cannot be combined with start; the date range determines the number of candles.');
    }
    start = parseCandleTime(options.start, 'start');
    if (start >= requestedEnd) {
      throw new ValidationError('start must be before end.');
    }
    if (start > now) {
      throw new ValidationError('start must not be in the future.');
    }
  } else {
    const limit = assertLimit(options.limit);
    start = Math.max(0, stop - limit * step);
  }

  const first = Math.ceil(start / step) * step;
  const count = Math.max(0, (stop - first) / step);
  if (count > MAX_RANGE_CANDLES) {
    throw new ValidationError(
      `Date range contains ${count} candles; the maximum is ${MAX_RANGE_CANDLES}. Use a larger interval or split the range.`,
    );
  }

  const resultStart = start;
  const resultEnd = options.end === undefined ? now : requestedEnd;
  if (count === 0) {
    if (signal?.aborted) throw abortError(signal, `${exchange} ${base} ${interval}`);
    return {
      exchange, interval, start: resultStart, end: resultEnd,
      candles: [], gaps: [], missingCandles: 0, requests: 0,
    };
  }

  const downloaded = await download({ exchange, base, quote, interval }, first, stop, timeoutMs, signal);
  const gaps = findGaps(downloaded.candles, first, stop, step);
  return {
    exchange,
    interval,
    start: resultStart,
    end: resultEnd,
    candles: downloaded.candles,
    gaps,
    missingCandles: gaps.reduce((sum, gap) => sum + gap.missingCandles, 0),
    requests: downloaded.requests,
  };
}

/**
 * Internal adapter for the most recent candles when the normal single request
 * cannot provide the requested count or UTC alignment.
 */
export async function fetchRecentPaginated(
  options: FetchCandlesOptions,
  resolved: Series,
  limit: number,
  timeoutMs: number,
): Promise<Candle[]> {
  const now = Date.now();
  const step = INTERVAL_MS[resolved.interval];
  const current = Math.floor(now / step) * step;
  let end = options.closedOnly ? current : current + step;
  const collected = new Map<number, Candle>();
  // Coinbase and other exchanges can omit periods without trades. Look back
  // through a bounded number of pages to find the requested number of candles.
  const source = sourceInterval(resolved.exchange, resolved.interval);
  const ratio = step / INTERVAL_MS[source];
  const pageCandles = Math.max(1, Math.floor(PAGE_SIZE[resolved.exchange] / ratio));
  const maxPages = Math.ceil(limit / pageCandles) + 2;

  for (let page = 0; page < maxPages && end > 0 && collected.size < limit; page += 1) {
    const wanted = Math.min(pageCandles, limit - collected.size);
    const start = Math.max(0, end - wanted * step);
    const result = await download(resolved, start, end, timeoutMs, options.signal);
    for (const c of result.candles) collected.set(c.timestamp, c);
    end = start;
    if (resolved.exchange === 'kraken') break;
  }
  return [...collected.values()].sort((a, b) => a.timestamp - b.timestamp).slice(-limit);
}
