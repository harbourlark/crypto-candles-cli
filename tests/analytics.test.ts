import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeAtr,
  computeCandleStats,
  rankCandleMomentum,
  summariseCrossExchangeCandles,
  trueRange,
} from 'crypto-candles-cli/analytics';
import { ValidationError } from 'crypto-candles-cli';
import type { Candle, CandleInterval, ExchangeId } from 'crypto-candles-cli';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 0, 1);

function candle(
  i: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
  exchange: ExchangeId = 'hyperliquid',
  symbol = 'BTC',
  interval: CandleInterval = '1h',
): Candle {
  const timestamp = T0 + i * HOUR;
  return { exchange, symbol, interval, timestamp, isoTime: new Date(timestamp).toISOString(), open, high, low, close, volume };
}

// closes: 100, 110, 99, 104.25
const series: Candle[] = [
  candle(0, 100, 105, 95, 100, 10),
  candle(1, 100, 112, 99, 110, 20),
  candle(2, 110, 111, 98, 99, 30),
  candle(3, 99, 106, 97, 104.25, 40),
];

function close(actual: number, expected: number, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} to be close to ${expected}`);
}

describe('computeCandleStats', () => {
  it('computes return, range, drawdown, volume and bar counts', () => {
    const s = computeCandleStats(series);
    assert.equal(s.exchange, 'hyperliquid');
    assert.equal(s.symbol, 'BTC');
    assert.equal(s.interval, '1h');
    assert.equal(s.count, 4);
    assert.equal(s.firstOpen, 100);
    assert.equal(s.lastClose, 104.25);
    close(s.periodReturnPct, 4.25);
    assert.equal(s.highestHigh, 112);
    assert.equal(s.lowestLow, 95);
    assert.equal(s.range, 17);
    close(s.rangePct, (17 / 95) * 100);
    // peak close 110 -> 99 is a 10% decline
    close(s.maxDrawdownPct, 10);
    assert.equal(s.totalVolume, 100);
    assert.equal(s.averageVolume, 25);
    assert.equal(s.bullishBars, 2);
    assert.equal(s.bearishBars, 1);
    assert.equal(s.flatBars, 1);
    assert.equal(s.firstTime, series[0].isoTime);
    assert.equal(s.lastTime, series[3].isoTime);
  });

  it('computes typical-price VWAP', () => {
    const tp = series.map((c) => (c.high + c.low + c.close) / 3);
    const expected = tp.reduce((sum, t, i) => sum + t * series[i].volume, 0) / 100;
    close(computeCandleStats(series).vwap, expected);
  });

  it('falls back to the mean typical price when volume is zero', () => {
    const zeroVol = series.map((c) => ({ ...c, volume: 0 }));
    const tp = zeroVol.map((c) => (c.high + c.low + c.close) / 3);
    close(computeCandleStats(zeroVol).vwap, tp.reduce((a, b) => a + b, 0) / 4);
  });

  it('computes per-bar and annualised realised volatility from log returns', () => {
    const closes = series.map((c) => c.close);
    const lr = closes.slice(1).map((c, i) => Math.log(c / closes[i]));
    const avg = lr.reduce((a, b) => a + b, 0) / lr.length;
    const sd = Math.sqrt(lr.reduce((s, v) => s + (v - avg) ** 2, 0) / (lr.length - 1));
    const s = computeCandleStats(series);
    close(s.realisedVolatilityPerBar, sd);
    close(s.realisedVolatilityAnnualised, sd * Math.sqrt(24 * 365));
  });

  it('sorts unsorted input by timestamp', () => {
    const shuffled = [series[2], series[0], series[3], series[1]];
    assert.deepEqual(computeCandleStats(shuffled), computeCandleStats(series));
  });

  it('handles a single candle', () => {
    const s = computeCandleStats([series[0]]);
    assert.equal(s.count, 1);
    assert.equal(s.realisedVolatilityPerBar, 0);
    assert.equal(s.maxDrawdownPct, 0);
    close(s.periodReturnPct, 0);
  });

  it('rejects empty or invalid input', () => {
    assert.throws(() => computeCandleStats([]), ValidationError);
    assert.throws(() => computeCandleStats([{ ...series[0], close: Number.NaN }]), ValidationError);
    assert.throws(() => computeCandleStats([{ ...series[0], high: 1, low: 2 }]), ValidationError);
  });
});

describe('computeAtr', () => {
  it('computes true ranges against the previous close', () => {
    assert.equal(trueRange(series[0]), 10);
    // candle 2: hl = 13, |111-110| = 1, |98-110| = 12
    assert.equal(trueRange(series[2], series[1]), 13);
    // candle 1: hl = 13, |112-100| = 12, |99-100| = 1
    assert.equal(trueRange(series[1], series[0]), 13);
  });

  it('applies Wilder smoothing', () => {
    const trs = [10, 13, 13, 9];
    const seed = (trs[0] + trs[1] + trs[2]) / 3;
    const expected = (seed * 2 + trs[3]) / 3;
    const r = computeAtr(series, 3);
    assert.equal(r.period, 3);
    assert.equal(r.samples, 4);
    close(r.atr, expected);
    close(r.atrPct, (expected / 104.25) * 100);
    assert.equal(r.series.length, 4);
    close(r.series[2], seed);
  });

  it('defaults to period 14 and uses all samples for short series', () => {
    const r = computeAtr(series);
    assert.equal(r.period, 14);
    close(r.atr, (10 + 13 + 13 + 9) / 4);
  });

  it('rejects invalid periods and empty input', () => {
    assert.throws(() => computeAtr(series, 0), ValidationError);
    assert.throws(() => computeAtr(series, 2.5), ValidationError);
    assert.throws(() => computeAtr([]), ValidationError);
  });
});

describe('summariseCrossExchangeCandles', () => {
  const hl = series;
  const okx = series.map((c, i) => ({ ...c, exchange: 'okx' as const, close: i === 3 ? 104.5 : c.close, volume: c.volume / 2 }));
  const kraken = series.map((c, i) => ({ ...c, exchange: 'kraken' as const, close: i === 3 ? 104 : c.close }));

  it('compares latest closes, spread in bps and volumes', () => {
    const s = summariseCrossExchangeCandles({ hyperliquid: hl, okx, kraken, bybit: [] });
    assert.equal(s.comparedExchanges, 3);
    assert.deepEqual(s.highestClose, { exchange: 'okx', close: 104.5 });
    assert.deepEqual(s.lowestClose, { exchange: 'kraken', close: 104 });
    assert.equal(s.medianClose, 104.25);
    close(s.spread, 0.5);
    close(s.spreadBps, (0.5 / 104.25) * 10_000);
    assert.equal(s.totalVolume, 250);
    const okxRow = s.exchanges.find((e) => e.exchange === 'okx');
    assert.ok(okxRow);
    assert.equal(okxRow.averageVolume, 12.5);
    close(okxRow.deviationFromMedianBps, (0.25 / 104.25) * 10_000);
  });

  it('works with a single exchange (zero spread)', () => {
    const s = summariseCrossExchangeCandles({ hyperliquid: hl });
    assert.equal(s.spread, 0);
    assert.equal(s.spreadBps, 0);
  });

  it('rejects input without any candles', () => {
    assert.throws(() => summariseCrossExchangeCandles({}), ValidationError);
    assert.throws(() => summariseCrossExchangeCandles({ okx: [] }), ValidationError);
  });
});

describe('rankCandleMomentum', () => {
  it('ranks by return and by volatility-adjusted return', () => {
    const up = [candle(0, 100, 101, 99, 100, 1, 'binance', 'AAA'), candle(1, 100, 109, 100, 108, 1, 'binance', 'AAA'), candle(2, 108, 122, 108, 121, 1, 'binance', 'AAA')];
    const choppyUp = [candle(0, 100, 101, 99, 100, 1, 'binance', 'BBB'), candle(1, 100, 125, 90, 120, 1, 'binance', 'BBB'), candle(2, 120, 121, 100, 105, 1, 'binance', 'BBB')];
    const down = [candle(0, 100, 101, 99, 100, 1, 'binance', 'CCC'), candle(1, 100, 100, 94, 95, 1, 'binance', 'CCC'), candle(2, 95, 95, 89, 90, 1, 'binance', 'CCC')];
    const flat = [candle(0, 50, 50, 50, 50, 1, 'binance', 'DDD'), candle(1, 50, 50, 50, 50, 1, 'binance', 'DDD')];

    const r = rankCandleMomentum({ BBB: choppyUp, AAA: up, CCC: down, DDD: flat });
    assert.deepEqual(r.byReturn.map((x) => x.key), ['AAA', 'BBB', 'DDD', 'CCC']);
    assert.deepEqual(r.byReturn.map((x) => x.rank), [1, 2, 3, 4]);
    assert.equal(r.byVolatilityAdjustedReturn[0].key, 'AAA');
    assert.equal(r.byVolatilityAdjustedReturn.at(-1)?.key, 'DDD');
    assert.equal(r.byVolatilityAdjustedReturn.at(-1)?.volatilityAdjustedReturn, null);
    const aaa = r.byReturn[0];
    assert.ok(aaa.volatilityAdjustedReturn !== null);
    close(aaa.volatilityAdjustedReturn, aaa.periodReturnPct / (aaa.realisedVolatilityPerBar * 100));
  });

  it('rejects empty input', () => {
    assert.throws(() => rankCandleMomentum({}), ValidationError);
  });
});
