import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { backtestCandles, BACKTEST_STRATEGIES, EXCHANGES, ValidationError } from '../src/index.js';
import type { Candle, ExchangeId } from '../src/index.js';

function series(prices: number[], exchange: ExchangeId = 'hyperliquid'): Candle[] {
  return prices.map((price, i) => {
    const timestamp = Date.UTC(2026, 0, 1) + i * 3_600_000;
    return {
      exchange, symbol: 'BTC', interval: '1h', timestamp,
      isoTime: new Date(timestamp).toISOString(),
      open: price, high: price, low: price, close: price, volume: 1,
    };
  });
}

const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-8, a + ' != ' + b);

describe('backtesting', () => {
  it('matches buy and hold after entry and exit costs on every exchange', () => {
    for (const exchange of EXCHANGES) {
      const r = backtestCandles(series([90, 100, 110, 120], exchange), {
        strategy: 'buy-and-hold', initialCapital: 1000, costBps: 10,
      });
      const expected = (1000 / 1.001 / 100) * 120 * 0.999;
      near(r.finalEquity, expected);
      near(r.returnPercent, r.buyAndHoldReturnPercent);
      assert.equal(r.trades.length, 1);
      assert.equal(r.trades[0].exitReason, 'end');
      near(r.trades[0].pnl, expected - 1000);
    }
  });

  it('executes moving average signals at the next open', () => {
    const data = series([10, 10, 12, 13, 9, 8, 8]);
    data[3].open = 12.5; data[3].low = 12.5;
    data[5].open = 8.5; data[5].high = 8.5;
    const r = backtestCandles(data, { strategy: 'sma', fast: 1, slow: 3 });
    assert.equal(r.trades.length, 1);
    assert.equal(r.trades[0].entryTime, data[3].isoTime);
    assert.equal(r.trades[0].entryPrice, 12.5);
    assert.equal(r.trades[0].exitTime, data[5].isoTime);
    assert.equal(r.trades[0].exitPrice, 8.5);
    assert.equal(r.trades[0].exitReason, 'signal');
    near(r.finalEquity, 10000 * 8.5 / 12.5);
  });

  it('does not use future candles for earlier decisions', () => {
    const a = series([10, 11, 12, 11, 13, 14, 12, 10, 12, 15, 16]);
    const b = a.map((c) => ({ ...c }));
    for (let i = 8; i < b.length; i += 1) {
      b[i].open = b[i].high = b[i].low = b[i].close = 1;
    }
    for (const strategy of BACKTEST_STRATEGIES) {
      const options = { strategy, fast: 2, slow: 3, rsiPeriod: 2 };
      const x = backtestCandles(a, options);
      const y = backtestCandles(b, options);
      assert.deepEqual(
        x.equity.filter((p) => p.timestamp < a[8].timestamp),
        y.equity.filter((p) => p.timestamp < a[8].timestamp),
      );
    }
  });

  it('fills stops at the open when price gaps down and does not re-enter immediately', () => {
    const data = series([100, 100, 80, 85, 90]);
    const r = backtestCandles(data, { strategy: 'buy-and-hold', stopLoss: 5 });
    assert.equal(r.trades.length, 1);
    assert.equal(r.trades[0].exitPrice, 80);
    assert.equal(r.trades[0].exitReason, 'stop-loss');
    near(r.maxDrawdownPercent, 20);
    const intra = series([100, 100, 99, 101]);
    intra[2].low = 90;
    near(backtestCandles(intra, { strategy: 'buy-and-hold', stopLoss: 5 }).trades[0].exitPrice, 95);
  });

  it('buys oversold RSI readings and sells overbought ones', () => {
    const data = series([100, 95, 90, 85, 86, 95, 105, 115, 116]);
    const r = backtestCandles(data, { strategy: 'rsi', rsiPeriod: 2 });
    assert.equal(r.trades.length, 1);
    assert.equal(r.trades[0].entryPrice, 85);
    assert.equal(r.trades[0].exitReason, 'signal');
  });

  it('enters on a breakout and exits below the channel midpoint', () => {
    const data = series([10, 11, 10, 12, 13, 14, 8, 7, 7]);
    const r = backtestCandles(data, { strategy: 'breakout', slow: 3 });
    assert.equal(r.trades.length, 1);
    assert.equal(r.trades[0].entryPrice, 13);
    assert.equal(r.trades[0].exitPrice, 7);
    assert.equal(r.trades[0].exitReason, 'signal');
  });

  it('aligns strategies with a common warm-up and reports missing candles', () => {
    const data = series(Array.from({ length: 50 }, (_, i) => 100 + Math.sin(i / 3) * 10));
    data.splice(20, 1);
    const results = BACKTEST_STRATEGIES.map((strategy) =>
      backtestCandles(data, { strategy, minimumWarmup: 31 }),
    );
    assert.equal(new Set(results.map((r) => r.start)).size, 1);
    assert.equal(results[0].missingCandles, 1);
    assert.equal(results[0].candles, 18);
  });

  it('rejects invalid inputs', () => {
    const data = series([10, 11, 12, 13]);
    assert.throws(() => backtestCandles(data), ValidationError);
    assert.throws(() => backtestCandles(data, { fast: 30, slow: 10 }), ValidationError);
    assert.throws(() => backtestCandles([...data, data[0]], { strategy: 'buy-and-hold' }), ValidationError);
    assert.throws(() => backtestCandles([...data, { ...data[0], timestamp: data[3].timestamp + 3600000, symbol: 'ETH' }], { strategy: 'buy-and-hold' }), ValidationError);
    assert.throws(() => backtestCandles(data, { stopLoss: 100 }), ValidationError);
    assert.throws(() => backtestCandles(data, { costBps: -1 }), ValidationError);
  });

  it('validates CLI arguments before downloading data', () => {
    const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
    for (const args of [
      ['--strategy', 'unknown'], ['--fast', '40'], ['--cost-bps', 'abc'],
      ['--limit', '10'], ['--json', '--format', 'csv'], ['--unknown'],
    ]) {
      const r = spawnSync(process.execPath, [cli, 'backtest', ...args], { encoding: 'utf8' });
      assert.equal(r.status, 2, r.stderr);
    }
    const help = spawnSync(process.execPath, [cli, 'backtest', '--help'], { encoding: 'utf8' });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /--stop-loss/);
  });
});
