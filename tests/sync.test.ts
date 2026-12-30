import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import {
  INTERVAL_MS,
  ValidationError,
  readCandleDataset,
  readCandleSeries,
  syncCandleDataset,
} from '../src/index.js';
import type { Candle, CandleRangeResult, FetchCandleRangeOptions } from '../src/index.js';
import { CliUsageError, runCli } from '../src/cli.js';

const HOUR = INTERVAL_MS['1h'];
const START = Date.UTC(2026, 10, 1);
let directory: string;

beforeEach(async () => {
  directory = join(await mkdtemp(join(tmpdir(), 'candles-sync-')), 'data');
});
afterEach(async () => {
  await rm(join(directory, '..'), { recursive: true, force: true });
});

function downloader() {
  const calls: FetchCandleRangeOptions[] = [];
  const missing = new Set<number>();
  let failExchange: string | undefined;
  const fetchRange = async (o: FetchCandleRangeOptions): Promise<CandleRangeResult> => {
    calls.push(o);
    const exchange = o.exchange ?? 'hyperliquid';
    if (exchange === failExchange) throw new Error('exchange unavailable');
    const interval = o.interval ?? '1h';
    const start = Number(o.start);
    const end = Number(o.end);
    const candles: Candle[] = [];
    for (let t = start; t < end; t += INTERVAL_MS[interval]) {
      if (!missing.has(t)) {
        candles.push({
          exchange,
          symbol: o.symbol ?? 'BTC',
          interval,
          timestamp: t,
          isoTime: new Date(t).toISOString(),
          open: 100,
          high: 110,
          low: 90,
          close: 105,
          volume: 2,
        });
      }
    }
    return { exchange, interval, start, end, candles, gaps: [], missingCandles: 0, requests: 1 };
  };
  return {
    calls,
    missing,
    fetchRange,
    fail: (exchange?: string) => {
      failExchange = exchange;
    },
  };
}

for (const format of ['csv', 'json', 'ndjson'] as const) {
  it('creates, extends, backfills and repairs a ' + format + ' dataset', async () => {
    const d = downloader();
    d.missing.add(START + HOUR);
    const base = { directory, fetchRange: d.fetchRange };
    const first = await syncCandleDataset({
      ...base,
      exchanges: ['hyperliquid', 'okx'],
      symbols: ['btc', 'xyz:TSLA'],
      intervals: ['1h'],
      format,
      start: START,
      end: START + 3 * HOUR,
    });
    assert.equal(first.failed, 0);
    assert.equal(first.series.length, 4);
    assert.deepEqual(first.series.map((s) => s.candles), [2, 2, 2, 2]);
    assert.equal(first.series[0].missingCandles, 1);

    d.calls.length = 0;
    const second = await syncCandleDataset({ ...base, end: START + 5 * HOUR });
    assert.equal(d.calls.length, 4);
    assert.ok(d.calls.every((c) => c.start === START + 3 * HOUR && c.closedOnly === true));
    assert.deepEqual(second.series.map((s) => s.added), [2, 2, 2, 2]);

    d.calls.length = 0;
    await syncCandleDataset({ ...base, end: START + 5 * HOUR });
    assert.equal(d.calls.length, 0);

    d.missing.clear();
    const third = await syncCandleDataset({
      ...base,
      start: START - 2 * HOUR,
      end: START + 5 * HOUR,
      repairGaps: true,
    });
    assert.equal(third.series[0].candles, 7);
    assert.equal(third.series[0].missingCandles, 0);
    const rows = await readCandleSeries(directory, 1);
    assert.deepEqual(rows.map((r) => r.timestamp), Array.from({ length: 7 }, (_, i) => START + (i - 2) * HOUR));
    assert.equal(rows[0].symbol, 'XYZ:TSLA');
    assert.equal((await readdir(directory)).length, 5);
  });
}

it('preserves saved data after a failed exchange and resumes that series', async () => {
  const d = downloader();
  const base = { directory, fetchRange: d.fetchRange };
  await syncCandleDataset({
    ...base,
    exchanges: ['hyperliquid', 'binance'],
    start: START,
    end: START + 2 * HOUR,
  });
  d.fail('binance');
  const failed = await syncCandleDataset({ ...base, end: START + 4 * HOUR });
  assert.equal(failed.failed, 1);
  assert.equal(failed.series[0].candles, 4);
  assert.equal(failed.series[1].candles, 2);
  assert.equal(failed.series[1].lastError, 'exchange unavailable');

  d.fail();
  d.calls.length = 0;
  const resumed = await syncCandleDataset({ ...base, end: START + 4 * HOUR });
  assert.equal(resumed.failed, 0);
  assert.equal(d.calls.length, 1);
  assert.equal(d.calls[0].exchange, 'binance');
  assert.equal(resumed.series[1].candles, 4);
});

it('splits large ranges and protects existing files', async () => {
  const d = downloader();
  const base = { directory, fetchRange: d.fetchRange };
  const result = await syncCandleDataset({
    ...base,
    intervals: ['1m'],
    start: START,
    end: START + 12_000 * 60_000,
  });
  assert.equal(result.series[0].candles, 12_000);
  assert.equal(d.calls.length, 2);

  await assert.rejects(syncCandleDataset({ ...base, format: 'json' }), ValidationError);
  await assert.rejects(syncCandleDataset({ ...base, symbols: ['ETH'] }), ValidationError);

  const manifest = await readCandleDataset(directory);
  const file = join(directory, manifest.series[0].file ?? '');
  await writeFile(file, 'changed by user');
  const changed = await syncCandleDataset({ ...base, end: START + 12_001 * 60_000 });
  assert.equal(changed.failed, 1);
  assert.match(changed.series[0].lastError ?? '', /Checksum mismatch/);
  assert.equal(await readFile(file, 'utf8'), 'changed by user');

  await writeFile(join(directory, '.sync.lock'), '123');
  await assert.rejects(syncCandleDataset(base), /Another sync/);
});

it('rejects invalid sync command arguments', async () => {
  await assert.rejects(runCli(['sync']), CliUsageError);
  await assert.rejects(runCli(['sync', directory, '--symbols', 'BTC', '--unknown']), CliUsageError);
});
