import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { Candle as HyperliquidCandle } from '@siebly/hyperliquid-api';
import type { Kline as BinanceKline } from 'binance';
import type { SpotCandlestickV2 } from 'bitget-api';
import type { OHLCVKlineV5 } from 'bybit-api';
import type { Candle as OkxCandle } from 'okx-api';
import * as clients from '../src/clients.js';
import { runCli, parseCliArgs, CliUsageError } from '../src/cli.js';
import {
  EXCHANGES,
  INTERVAL_MS,
  ValidationError,
  fetchCandleRange,
  fetchCandles,
  parseCandleTime,
} from '../src/index.js';
import type { CandleInterval, ExchangeId } from '../src/index.js';

const HOUR = INTERVAL_MS['1h'];
const DAY = INTERVAL_MS['1d'];
const NOW = Date.UTC(2026, 11, 29, 18, 30);

beforeEach(() => {
  mock.method(Date, 'now', () => NOW);
});
afterEach(() => {
  mock.restoreAll();
});

interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function bar(time: number): Bar {
  const index = Math.floor(time / HOUR) % 24;
  return {
    time,
    open: 100 + index,
    high: 110 + index,
    low: 90 + index,
    close: 101 + index,
    volume: 2,
  };
}

function bars(start: number, end: number, interval: CandleInterval): Bar[] {
  const result: Bar[] = [];
  const step = INTERVAL_MS[interval];
  for (let t = Math.ceil(start / step) * step; t < end && t <= NOW; t += step) {
    result.push(bar(t));
  }
  return result;
}

function lookup<T extends Record<string, CandleInterval>>(map: T, key: string | number | undefined): CandleInterval {
  const value = map[String(key) as keyof T];
  assert.ok(value, `Unexpected interval ${key}`);
  return value;
}

/** Install deterministic SDK responses and count calls for all ten exchanges. */
function installExchanges() {
  const calls: ExchangeId[] = [];
  const track = (exchange: ExchangeId) => calls.push(exchange);

  mock.method(clients.getHyperliquidClient(), 'getCandles', async (...[p]: Parameters<ReturnType<typeof clients.getHyperliquidClient>['getCandles']>) => {
    track('hyperliquid');
    const interval = lookup({ '1h': '1h', '4h': '4h', '1d': '1d' }, p.interval);
    return bars(p.startTime, (p.endTime ?? NOW) + 1, interval).map((b): HyperliquidCandle => ({
      t: b.time, T: b.time + INTERVAL_MS[interval] - 1, s: p.coin, i: p.interval,
      o: String(b.open), h: String(b.high), l: String(b.low), c: String(b.close),
      v: String(b.volume), n: 1,
    }));
  });

  mock.method(clients.getBinanceClient(), 'getKlines', async (...[p]: Parameters<ReturnType<typeof clients.getBinanceClient>['getKlines']>) => {
    track('binance');
    const interval = lookup({ '1h': '1h', '4h': '4h', '1d': '1d' }, p.interval);
    return bars(Number(p.startTime), Number(p.endTime) + 1, interval).map((b): BinanceKline => [
      b.time, String(b.open), String(b.high), String(b.low), String(b.close), String(b.volume),
      b.time + INTERVAL_MS[interval] - 1, '0', 1, '0', '0', '0',
    ]);
  });

  mock.method(clients.getBybitClient(), 'getKline', async (...[p]: Parameters<ReturnType<typeof clients.getBybitClient>['getKline']>) => {
    track('bybit');
    const interval = lookup({ '60': '1h', '240': '4h', D: '1d' }, p.interval);
    const list = bars(Number(p.start), Number(p.end) + 1, interval).reverse().map((b): OHLCVKlineV5 => [
      String(b.time), String(b.open), String(b.high), String(b.low), String(b.close), String(b.volume), '0',
    ]);
    return { retCode: 0, retMsg: 'OK', result: { category: 'spot' as const, symbol: p.symbol ?? '', list }, retExtInfo: {}, time: NOW };
  });

  const okx = (async (...[p]: Parameters<ReturnType<typeof clients.getOkxClient>['getHistoricCandles']>) => {
    track('okx');
    const interval = lookup({ '1H': '1h', '4H': '4h', '1Dutc': '1d' }, p.bar);
    const end = p.after === undefined ? NOW + 1 : Number(p.after);
    const limit = Number(p.limit);
    const start = p.before === undefined
      ? Math.ceil(end / INTERVAL_MS[interval]) * INTERVAL_MS[interval] - limit * INTERVAL_MS[interval]
      : Number(p.before) + 1;
    return bars(start, end, interval).reverse().map((b): OkxCandle => [
      String(b.time), String(b.open), String(b.high), String(b.low), String(b.close), String(b.volume), '0', '0', '1',
    ]);
  });
  mock.method(clients.getOkxClient(), 'getHistoricCandles', okx);
  mock.method(clients.getOkxClient(), 'getCandles', okx);

  const bitgetBar = (b: Bar): SpotCandlestickV2 => [
    String(b.time), String(b.open), String(b.high), String(b.low), String(b.close), String(b.volume), '0', '0',
  ];
  mock.method(clients.getBitgetClient(), 'getSpotCandles', async (...[p]: Parameters<ReturnType<typeof clients.getBitgetClient>['getSpotCandles']>) => {
    track('bitget');
    const interval = lookup({ '1h': '1h', '4h': '4h', '1Dutc': '1d' }, p.granularity);
    const end = p.endTime === undefined ? NOW + 1 : Number(p.endTime) + 1;
    const limit = Number(p.limit);
    const start = p.startTime === undefined
      ? Math.ceil(end / INTERVAL_MS[interval]) * INTERVAL_MS[interval] - limit * INTERVAL_MS[interval]
      : Number(p.startTime) + 1;
    return { code: '00000', msg: 'success', requestTime: NOW, data: bars(start, end, interval).map(bitgetBar) };
  });
  mock.method(clients.getBitgetClient(), 'getSpotHistoricCandles', async (...[p]: Parameters<ReturnType<typeof clients.getBitgetClient>['getSpotHistoricCandles']>) => {
    track('bitget');
    const interval = lookup({ '1h': '1h', '4h': '4h', '1Dutc': '1d' }, p.granularity);
    const end = Number(p.endTime);
    const start = Math.ceil(end / INTERVAL_MS[interval]) * INTERVAL_MS[interval] - Number(p.limit) * INTERVAL_MS[interval];
    const data = bars(start, end, interval).filter((b) => b.time + INTERVAL_MS[interval] <= NOW).map(bitgetBar);
    return { code: '00000', msg: 'success', requestTime: NOW, data };
  });

  mock.method(clients.getKucoinClient(), 'getKlines', async (...[p]: Parameters<ReturnType<typeof clients.getKucoinClient>['getKlines']>) => {
    track('kucoin');
    const interval = lookup({ '1hour': '1h', '4hour': '4h', '1day': '1d' }, p.type);
    const data = bars(Number(p.startAt) * 1000, (Number(p.endAt) + 1) * 1000, interval)
      .reverse().map((b): [string, string, string, string, string, string, string] => [
        String(b.time / 1000), String(b.open), String(b.close), String(b.high), String(b.low), String(b.volume), '0',
      ]);
    return { code: '200000', data };
  });

  mock.method(clients.getGateioClient(), 'getSpotCandles', async (...[p]: Parameters<ReturnType<typeof clients.getGateioClient>['getSpotCandles']>) => {
    track('gateio');
    const interval = lookup({ '1h': '1h', '4h': '4h', '1d': '1d' }, p.interval);
    return bars(Number(p.from) * 1000, (Number(p.to) + 1) * 1000, interval)
      .map((b): [string, string, string, string, string, string, string, "true"] => [
        String(b.time / 1000), '0', String(b.close), String(b.high), String(b.low), String(b.open), String(b.volume), "true",
      ]);
  });

  mock.method(clients.getCoinbaseClient(), 'getPublicProductCandles', async (...[p]: Parameters<ReturnType<typeof clients.getCoinbaseClient>['getPublicProductCandles']>) => {
    track('coinbase');
    const interval = lookup({ ONE_HOUR: '1h', ONE_DAY: '1d' }, p.granularity);
    const candles = bars(Number(p.start) * 1000, (Number(p.end) + 1) * 1000, interval)
      .reverse().map((b) => ({
        start: String(b.time / 1000), open: String(b.open), high: String(b.high),
        low: String(b.low), close: String(b.close), volume: String(b.volume),
      }));
    return { candles };
  });

  mock.method(clients.getKrakenClient(), 'getCandles', async (...[p]: Parameters<ReturnType<typeof clients.getKrakenClient>['getCandles']>) => {
    track('kraken');
    const interval = lookup({ '60': '1h', '240': '4h', '1440': '1d' }, p.interval);
    const data = bars((Number(p.since) + 1) * 1000, NOW + 1, interval)
      .map((b): [number, string, string, string, string, string, string, number] => [
        b.time / 1000, String(b.open), String(b.high), String(b.low), String(b.close), '0', String(b.volume), 1,
      ]);
    return { error: [], result: { XXBTZUSD: data, last: NOW / 1000 } };
  });

  mock.method(clients.getHtxClient(), 'getLinearSwapKlines', async (...[p]: Parameters<ReturnType<typeof clients.getHtxClient>['getLinearSwapKlines']>) => {
    track('htx');
    const interval = lookup({ '60min': '1h', '4hour': '4h', '1day': '1d' }, p.period);
    const data = bars(Number(p.from) * 1000, (Number(p.to) + 1) * 1000, interval).map((b) => ({
      id: b.time / 1000, open: b.open, high: b.high, low: b.low, close: b.close,
      amount: b.volume, vol: b.volume * 100, count: 1,
    }));
    return { ch: 'market.BTC-USDT.kline', ts: NOW, status: 'ok' as const, data };
  });

  return calls;
}

describe('historical candle ranges', () => {
  it('downloads and normalises the same UTC range from all ten exchanges', async () => {
    const calls = installExchanges();
    for (const exchange of EXCHANGES) {
      const start = Date.UTC(2026, 11, 1);
      const result = await fetchCandleRange({
        exchange, interval: '1h', start, end: start + 650 * HOUR,
      });
      assert.equal(result.candles.length, 650, exchange);
      assert.equal(result.candles[0].timestamp, start, exchange);
      assert.equal(result.candles.at(-1)?.timestamp, start + 649 * HOUR, exchange);
      const expected = bar(start);
      assert.deepEqual(
        [result.candles[0].open, result.candles[0].high, result.candles[0].low, result.candles[0].close, result.candles[0].volume],
        [expected.open, expected.high, expected.low, expected.close, expected.volume],
        exchange,
      );
      assert.deepEqual(result.gaps, [], exchange);
      assert.ok(calls.includes(exchange));
    }
    assert.equal(calls.filter((e) => e === 'okx').length, 3);
    assert.equal(calls.filter((e) => e === 'bitget').length, 4);
    assert.equal(calls.filter((e) => e === 'coinbase').length, 3);
  });

  it('returns aligned recent and historical daily candles on every exchange', async () => {
    installExchanges();
    for (const exchange of EXCHANGES) {
      const result = await fetchCandleRange({ exchange, interval: '1d', start: '2026-12-27' });
      assert.deepEqual(
        result.candles.map((c) => c.timestamp),
        [Date.UTC(2026, 11, 27), Date.UTC(2026, 11, 28), Date.UTC(2026, 11, 29)],
        exchange,
      );
    }
    for (const exchange of ['okx', 'bitget', 'htx'] as const) {
      const candles = await fetchCandles({ exchange, interval: '1d', limit: 3 });
      assert.equal(candles.length, 3, exchange);
      assert.ok(candles.every((c) => c.timestamp % DAY === 0), exchange);
    }
  });

  it('includes the open Bitget candle when a range spans old and recent data', async () => {
    installExchanges();
    // A single daily page can span both the historical and recent endpoints.
    // Adjust this daily range so its final page begins before the 28-day boundary.
    const pages: string[] = [];
    const bitget = clients.getBitgetClient();
    const recent = bitget.getSpotCandles.bind(bitget);
    const historical = bitget.getSpotHistoricCandles.bind(bitget);
    mock.method(bitget, 'getSpotCandles', async (...args: Parameters<typeof recent>) => {
      pages.push('recent');
      return recent(...args);
    });
    mock.method(bitget, 'getSpotHistoricCandles', async (...args: Parameters<typeof historical>) => {
      pages.push('historical');
      return historical(...args);
    });
    const result = await fetchCandleRange({
      exchange: 'bitget',
      interval: '4h',
      start: Date.UTC(2026, 11, 29, 16) - 199 * 4 * HOUR,
    });
    assert.equal(result.candles.length, 200);
    assert.equal(result.candles.at(-1)?.timestamp, Date.UTC(2026, 11, 29, 16));
    assert.equal(result.missingCandles, 0);
    assert.deepEqual(pages, ['historical', 'recent']);
  });

  it('aggregates Coinbase hourly candles into UTC four-hour candles', async () => {
    const calls = installExchanges();
    const candles = await fetchCandles({ exchange: 'coinbase', interval: '4h', limit: 80 });
    assert.equal(candles.length, 80);
    assert.equal(calls.length, 2);
    assert.ok(candles.every((c) => c.interval === '4h' && c.timestamp % (4 * HOUR) === 0));
    const first = candles[0];
    const parts = bars(first.timestamp, first.timestamp + 4 * HOUR, '1h');
    assert.equal(first.open, parts[0].open);
    assert.equal(first.close, parts[3].close);
    assert.equal(first.high, Math.max(...parts.map((p) => p.high)));
    assert.equal(first.low, Math.min(...parts.map((p) => p.low)));
    assert.equal(first.volume, 8);

    const daily = await fetchCandles({ exchange: 'htx', interval: '1d', limit: 2 });
    assert.equal(daily[0].volume, 12);
    assert.equal(daily[1].timestamp, Date.UTC(2026, 11, 29));
    assert.equal(daily[1].volume, 10);
  });

  it('paginates large recent requests and excludes open candles when requested', async () => {
    const calls = installExchanges();
    for (const exchange of ['okx', 'coinbase'] as const) {
      const candles = await fetchCandles({ exchange, interval: '1h', limit: 500 });
      assert.equal(candles.length, 500);
      assert.equal(candles.at(-1)?.timestamp, Date.UTC(2026, 11, 29, 18));
    }
    const closed = await fetchCandles({ exchange: 'binance', interval: '1h', limit: 3, closedOnly: true });
    assert.deepEqual(closed.map((c) => c.timestamp), [
      Date.UTC(2026, 11, 29, 15), Date.UTC(2026, 11, 29, 16), Date.UTC(2026, 11, 29, 17),
    ]);
    assert.equal(calls.length, 5);

    const before = await fetchCandles({ exchange: 'binance', interval: '1h', end: '2026-12-02', limit: 2 });
    assert.deepEqual(before.map((c) => c.timestamp), [Date.UTC(2026, 11, 1, 22), Date.UTC(2026, 11, 1, 23)]);
  });

  it('deduplicates overlapping responses and reports leading, internal and trailing gaps', async () => {
    const start = Date.UTC(2026, 11, 1);
    const response = [1, 2, 2, 5, -1, 8].map((i): BinanceKline => {
      const b = bar(start + i * HOUR);
      return [b.time, '100', '110', '90', '101', '2', b.time + HOUR - 1, '0', 1, '0', '0', '0'];
    });
    mock.method(clients.getBinanceClient(), 'getKlines', async () => response);
    const result = await fetchCandleRange({ exchange: 'binance', interval: '1h', start, end: start + 7 * HOUR });
    assert.deepEqual(result.candles.map((c) => (c.timestamp - start) / HOUR), [1, 2, 5]);
    assert.deepEqual(
      result.gaps.map((g) => [(g.start - start) / HOUR, (g.end - start) / HOUR, g.missingCandles]),
      [[0, 1, 1], [3, 5, 2], [6, 7, 1]],
    );
    assert.equal(result.missingCandles, 4);
  });

  it('uses inclusive starts and exclusive ends for unaligned boundaries', async () => {
    installExchanges();
    const result = await fetchCandleRange({
      exchange: 'binance', interval: '1h',
      start: '2026-12-01T00:30:00Z', end: '2026-12-01T03:00:00Z',
    });
    assert.deepEqual(result.candles.map((c) => c.isoTime), [
      '2026-12-01T01:00:00.000Z', '2026-12-01T02:00:00.000Z',
    ]);
  });

  it('rejects invalid or excessive ranges before making requests', async () => {
    const calls = installExchanges();
    assert.equal(parseCandleTime('2026-12-01'), Date.UTC(2026, 11, 1));
    assert.equal(parseCandleTime('2026-12-01T02:00:00+02:00'), Date.UTC(2026, 11, 1));
    assert.equal(parseCandleTime(new Date(NOW)), NOW);
    for (const value of ['2026-02-30', '2026-13-01', 'yesterday', '2026-12-01T24:00:00Z', -1, Number.NaN]) {
      assert.throws(() => parseCandleTime(value), ValidationError);
    }
    await assert.rejects(fetchCandleRange({ start: '2026-12-02', end: '2026-12-01' }), ValidationError);
    await assert.rejects(fetchCandleRange({ start: '2027-01-01' }), ValidationError);
    await assert.rejects(fetchCandleRange({ start: '2026-01-01', end: '2026-02-01', interval: '1m' }), /maximum/);
    await assert.rejects(fetchCandles({ start: '2026-12-01', limit: 10 }), ValidationError);
    assert.equal(calls.length, 0);
  });

  it('stops on cancellation and rejects failed pages without returning partial data', async () => {
    const controller = new AbortController();
    let calls = 0;
    mock.method(clients.getOkxClient(), 'getHistoricCandles', async () => {
      calls += 1;
      controller.abort(new Error('Stopped'));
      return [];
    });
    await assert.rejects(
      fetchCandleRange({ exchange: 'okx', start: '2026-12-01', end: '2026-12-28', signal: controller.signal }),
      /Stopped/,
    );
    assert.equal(calls, 1);

    let page = 0;
    mock.method(clients.getCoinbaseClient(), 'getPublicProductCandles', async () => {
      page += 1;
      if (page === 2) throw new Error('Second page failed');
      return { candles: [] };
    });
    await assert.rejects(
      fetchCandleRange({ exchange: 'coinbase', start: '2026-12-01', end: '2026-12-28' }),
      /Second page failed/,
    );

    mock.method(clients.getBinanceClient(), 'getKlines', () => new Promise<BinanceKline[]>(() => {}));
    await assert.rejects(
      fetchCandleRange({ exchange: 'binance', start: '2026-12-01', end: '2026-12-02', timeoutMs: 500 }),
      /timed out/,
    );
  });
});

describe('historical candle CLI', () => {
  it('prints range data and sends gap warnings to stderr', async () => {
    installExchanges();
    const stdout: string[] = [];
    const stderr: string[] = [];
    mock.method(console, 'log', (value: unknown) => { stdout.push(String(value)); });
    mock.method(console, 'error', (value: unknown) => { stderr.push(String(value)); });

    await runCli(['-e', 'binance', '-i', '1h', '--start', '2026-12-01', '--end', '2026-12-01T02:00:00Z', '-f', 'csv']);
    assert.equal(stdout[0].trim().split('\n').length, 3);
    assert.equal(stderr.length, 0);

    mock.method(clients.getBinanceClient(), 'getKlines', async () => []);
    await runCli(['-e', 'binance', '--start=2026-12-01', '--end=2026-12-01T02:00:00Z', '--json']);
    assert.deepEqual(JSON.parse(stdout[1]), []);
    assert.match(stderr[0], /binance is missing 2 candle/);

    await runCli(['compare', 'BTC', '--exchanges', 'okx,htx', '--start', '2026-12-01', '--end', '2026-12-02', '--json']);
    const comparison: unknown = JSON.parse(stdout[2]);
    assert.ok(comparison !== null && typeof comparison === 'object' && 'limit' in comparison);
    assert.equal(comparison.limit, 24);
  });

  it('rejects conflicting date and limit options', () => {
    assert.throws(() => parseCliArgs(['--start', '2026-12-01', '--limit', '5']), CliUsageError);
    assert.throws(() => parseCliArgs(['--start', '2026-02-30']), CliUsageError);
    assert.equal(parseCliArgs(['--closed-only']).closedOnly, true);
  });
});
