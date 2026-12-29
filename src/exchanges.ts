import type { SpotCandlesRequestV2 } from 'bitget-api';
import {
  getBinanceClient,
  getBitgetClient,
  getBybitClient,
  getCoinbaseClient,
  getGateioClient,
  getHtxClient,
  getHyperliquidClient,
  getKrakenClient,
  getKucoinClient,
  getOkxClient,
} from './clients.js';
import { fetchCandleRange, fetchRecentPaginated } from './history.js';
import type { FetchCandleRangeOptions } from './history.js';
import { withTimeoutAndSignal } from './timeout.js';
export { withTimeoutAndSignal } from './timeout.js';
import type { Candle, CandleInterval, ExchangeId, FetchCandlesOptions } from './types.js';
import {
  ValidationError,
  assertAssetCode,
  assertExchange,
  assertInterval,
  assertLimit,
  assertTimeoutMs,
} from './validation.js';

const INTERVAL_MS: Record<CandleInterval, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

function makeCandle(
  exchange: ExchangeId,
  symbol: string,
  interval: CandleInterval,
  timestampMs: number,
  open: number | string,
  high: number | string,
  low: number | string,
  close: number | string,
  volume: number | string,
): Candle {
  return {
    exchange,
    symbol,
    interval,
    timestamp: timestampMs,
    isoTime: new Date(timestampMs).toISOString(),
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number(volume),
  };
}

function normaliseAndSort(candles: Candle[], limit: number): Candle[] {
  const sorted = [...candles].sort((a, b) => a.timestamp - b.timestamp);
  return sorted.slice(-limit);
}

async function fetchHyperliquid(base: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getHyperliquidClient();
  const endTime = Date.now();
  const startTime = endTime - INTERVAL_MS[interval] * (limit + 2);
  const rows = await client.getCandles({
    coin: base,
    interval,
    startTime,
    endTime,
  });
  return normaliseAndSort(
    rows.map((c) => makeCandle('hyperliquid', base, interval, c.t, c.o, c.h, c.l, c.c, c.v)),
    limit,
  );
}

async function fetchBinance(base: string, quote: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getBinanceClient();
  const pair = `${base}${quote}`;
  const rows = await client.getKlines({ symbol: pair, interval, limit });
  return normaliseAndSort(
    rows.map((k) => makeCandle('binance', pair, interval, k[0], k[1], k[2], k[3], k[4], k[5])),
    limit,
  );
}

async function fetchBybit(base: string, quote: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getBybitClient();
  const pair = `${base}${quote}`;
  const intervalMap: Record<CandleInterval, '1' | '5' | '15' | '60' | '240' | 'D'> = {
    '1m': '1',
    '5m': '5',
    '15m': '15',
    '1h': '60',
    '4h': '240',
    '1d': 'D',
  };
  const res = await client.getKline({
    category: 'spot',
    symbol: pair,
    interval: intervalMap[interval],
    limit,
  });
  return normaliseAndSort(
    res.result.list.map((k) => makeCandle('bybit', pair, interval, Number(k[0]), k[1], k[2], k[3], k[4], k[5])),
    limit,
  );
}

async function fetchOkx(base: string, quote: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getOkxClient();
  const instId = `${base}-${quote}`;
  const barMap: Record<CandleInterval, string> = {
    '1m': '1m',
    '5m': '5m',
    '15m': '15m',
    '1h': '1H',
    '4h': '4H',
    '1d': '1Dutc',
  };
  const rows = await client.getCandles({
    instId,
    bar: barMap[interval],
    limit: String(limit),
  });
  return normaliseAndSort(
    rows.map((k) => makeCandle('okx', instId, interval, Number(k[0]), k[1], k[2], k[3], k[4], k[5])),
    limit,
  );
}

async function fetchBitget(base: string, quote: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getBitgetClient();
  const pair = `${base}${quote}`;
  const granMap: Record<CandleInterval, SpotCandlesRequestV2['granularity']> = {
    '1m': '1min',
    '5m': '5min',
    '15m': '15min',
    '1h': '1h',
    '4h': '4h',
    '1d': '1Dutc',
  };
  const res = await client.getSpotCandles({
    symbol: pair,
    granularity: granMap[interval],
    limit: String(limit),
  });
  return normaliseAndSort(
    res.data.map((k) => makeCandle('bitget', pair, interval, Number(k[0]), k[1], k[2], k[3], k[4], k[5])),
    limit,
  );
}

async function fetchKucoin(base: string, quote: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getKucoinClient();
  const pair = `${base}-${quote}`;
  const typeMap: Record<CandleInterval, '1min' | '5min' | '15min' | '1hour' | '4hour' | '1day'> = {
    '1m': '1min',
    '5m': '5min',
    '15m': '15min',
    '1h': '1hour',
    '4h': '4hour',
    '1d': '1day',
  };
  const endAt = Math.floor(Date.now() / 1000);
  const startAt = endAt - Math.floor((INTERVAL_MS[interval] / 1000) * (limit + 2));
  const res = await client.getKlines({
    symbol: pair,
    type: typeMap[interval],
    startAt,
    endAt,
  });
  return normaliseAndSort(
    res.data.map((k) => makeCandle('kucoin', pair, interval, Number(k[0]) * 1000, k[1], k[3], k[4], k[2], k[5])),
    limit,
  );
}

async function fetchGateio(base: string, quote: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getGateioClient();
  const pair = `${base}_${quote}`;
  const rows = await client.getSpotCandles({
    currency_pair: pair,
    interval,
    limit,
  });
  // Gate spot candle tuple: [timestampSec, quoteVol, close, high, low, open, baseVol, isClosed]
  return normaliseAndSort(
    rows.map((k) => makeCandle('gateio', pair, interval, Number(k[0]) * 1000, k[5], k[3], k[4], k[2], k[6])),
    limit,
  );
}

async function fetchCoinbase(base: string, quote: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getCoinbaseClient();
  const effectiveQuote = quote === 'USDT' ? 'USD' : quote;
  const productId = `${base}-${effectiveQuote}`;
  const granMap: Record<CandleInterval, 'ONE_MINUTE' | 'FIVE_MINUTE' | 'FIFTEEN_MINUTE' | 'ONE_HOUR' | 'SIX_HOUR' | 'ONE_DAY'> = {
    '1m': 'ONE_MINUTE',
    '5m': 'FIVE_MINUTE',
    '15m': 'FIFTEEN_MINUTE',
    '1h': 'ONE_HOUR',
    '4h': 'SIX_HOUR',
    '1d': 'ONE_DAY',
  };
  const stepSec = interval === '4h' ? 21_600 : INTERVAL_MS[interval] / 1000;
  const endSec = Math.floor(Date.now() / 1000);
  const startSec = endSec - Math.floor(stepSec * (limit + 2));
  const res = await client.getPublicProductCandles({
    product_id: productId,
    start: String(startSec),
    end: String(endSec),
    granularity: granMap[interval],
    limit,
  });
  return normaliseAndSort(
    res.candles.map((c) => makeCandle('coinbase', productId, interval, Number(c.start) * 1000, c.open, c.high, c.low, c.close, c.volume)),
    limit,
  );
}

async function fetchKraken(base: string, quote: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getKrakenClient();
  const effectiveQuote = quote === 'USDT' ? 'USD' : quote;
  const pair = `${base}${effectiveQuote}`;
  const intervalMap: Record<CandleInterval, 1 | 5 | 15 | 60 | 240 | 1440> = {
    '1m': 1,
    '5m': 5,
    '15m': 15,
    '1h': 60,
    '4h': 240,
    '1d': 1440,
  };
  const since = Math.floor(Date.now() / 1000) - Math.floor((INTERVAL_MS[interval] / 1000) * (limit + 2));
  const res = await client.getCandles({
    pair,
    interval: intervalMap[interval],
    since,
  });
  const pairKey = Object.keys(res.result).find((k) => k !== 'last');
  if (!pairKey) return [];
  const raw = res.result[pairKey];
  if (!Array.isArray(raw)) return [];
  return normaliseAndSort(
    raw.map((k) => makeCandle('kraken', pair, interval, Number(k[0]) * 1000, k[1], k[2], k[3], k[4], k[6])),
    limit,
  );
}

async function fetchHtx(base: string, quote: string, interval: CandleInterval, limit: number): Promise<Candle[]> {
  const client = getHtxClient();
  const contractCode = `${base}-${quote}`;
  const periodMap: Record<CandleInterval, '1min' | '5min' | '15min' | '60min' | '4hour' | '1day'> = {
    '1m': '1min',
    '5m': '5min',
    '15m': '15min',
    '1h': '60min',
    '4h': '4hour',
    '1d': '1day',
  };
  const res = await client.getLinearSwapKlines({
    contract_code: contractCode,
    period: periodMap[interval],
    size: limit,
  });
  return normaliseAndSort(
    res.data.map((k) => makeCandle('htx', contractCode, interval, k.id * 1000, k.open, k.high, k.low, k.close, k.amount)),
    limit,
  );
}

function dispatch(
  exchange: ExchangeId,
  base: string,
  quote: string,
  interval: CandleInterval,
  limit: number,
): Promise<Candle[]> {
  switch (exchange) {
    case 'hyperliquid':
      return fetchHyperliquid(base, interval, limit);
    case 'binance':
      return fetchBinance(base, quote, interval, limit);
    case 'bybit':
      return fetchBybit(base, quote, interval, limit);
    case 'okx':
      return fetchOkx(base, quote, interval, limit);
    case 'bitget':
      return fetchBitget(base, quote, interval, limit);
    case 'kucoin':
      return fetchKucoin(base, quote, interval, limit);
    case 'gateio':
      return fetchGateio(base, quote, interval, limit);
    case 'coinbase':
      return fetchCoinbase(base, quote, interval, limit);
    case 'kraken':
      return fetchKraken(base, quote, interval, limit);
    case 'htx':
      return fetchHtx(base, quote, interval, limit);
    default: {
      const exhaustive: never = exchange;
      throw new ValidationError(`Unsupported exchange "${String(exhaustive)}"`);
    }
  }
}

/**
 * Fetch the most recent OHLCV candles for one exchange, normalised and sorted
 * oldest first. Inputs are validated strictly and a ValidationError is thrown
 * for bad exchange names, symbols, intervals, limits, or timeouts.
 */
export async function fetchCandles(options: FetchCandlesOptions = {}): Promise<Candle[]> {
  if (options === null || typeof options !== 'object') {
    throw new ValidationError('fetchCandles options must be an object.');
  }
  const exchange = assertExchange(options.exchange ?? 'hyperliquid');
  const base = assertAssetCode(options.symbol ?? 'BTC', 'symbol').toUpperCase();
  const quote = assertAssetCode(options.quote ?? 'USDT', 'quote').toUpperCase();
  const interval = assertInterval(options.interval);
  const limit = assertLimit(options.limit);
  const timeoutMs = assertTimeoutMs(options.timeoutMs);
  const signal = options.signal;
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new ValidationError('signal must be an AbortSignal.');
  }

  if (options.closedOnly !== undefined && typeof options.closedOnly !== 'boolean') {
    throw new ValidationError('closedOnly must be a boolean.');
  }
  if (options.start !== undefined || options.end !== undefined) {
    const range: FetchCandleRangeOptions = {
      exchange,
      symbol: base,
      quote,
      interval,
      start: options.start,
      end: options.end,
      timeoutMs,
      signal,
      closedOnly: options.closedOnly,
    };
    if (options.start === undefined || options.limit !== undefined) range.limit = assertLimit(options.limit);
    return (await fetchCandleRange(range)).candles;
  }

  const needsPagination =
    options.closedOnly === true ||
    ((exchange === 'coinbase' || exchange === 'okx') && limit > 300) ||
    (exchange === 'coinbase' && interval === '4h') ||
    (exchange === 'htx' && interval === '1d');
  const candles = needsPagination
    ? await fetchRecentPaginated(options, { exchange, base, quote, interval }, limit, timeoutMs)
    : await withTimeoutAndSignal(
        dispatch(exchange, base, quote, interval, limit),
        timeoutMs,
        `${exchange} ${base} ${interval}`,
        signal,
      );

  for (const c of candles) {
    if (![c.open, c.high, c.low, c.close, c.volume, c.timestamp].every(Number.isFinite)) {
      throw new Error(`${exchange} returned a candle with non-numeric values for ${c.symbol}`);
    }
  }
  return candles;
}
