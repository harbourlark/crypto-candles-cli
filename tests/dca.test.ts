import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { formatDca, simulateDca } from '../src/dca.js';
import type { Candle } from '../src/types.js';

const DAY = 86_400_000;
const start = Date.UTC(2026, 0, 1);
function candles(symbol: string, count = 40): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const price = symbol === 'BTC' ? (i % 2 === 0 ? 100 : 200) : 10;
    return { exchange: 'hyperliquid', symbol, interval: '1d', timestamp: start + i * DAY, isoTime: new Date(start + i * DAY).toISOString(), open: price, high: price, low: price, close: price, volume: 1 };
  });
}
test('DCA allocates weighted purchases and respects the budget', () => {
  const result = simulateDca([{ symbol: 'BTC', candles: candles('BTC', 4), weight: 3 }, { symbol: 'ETH', candles: candles('ETH', 4), weight: 1 }], { frequency: 'daily', amount: 100, budget: 200 });
  assert.equal(result.cycles, 2);
  assert.equal(result.spent, 200);
  assert.equal(result.remainingBudget, 0);
  assert.equal(result.holdings[0].quantity, 0.75 + 0.375);
  assert.equal(result.holdings[1].quantity, 5);
  assert.deepEqual(result.skipped.map(s => s.reason), ['budget exceeded', 'budget exceeded']);
});
test('DCA uses UTC calendar schedules and excludes open candles', () => {
  const input = [{ symbol: 'BTC', candles: candles('BTC') }];
  const weekly = simulateDca(input, { frequency: 'weekly' });
  assert.equal(weekly.cycles, 6);
  assert.ok(weekly.purchases.every(p => new Date(p.time).getUTCDay() === 1));
  assert.equal(simulateDca(input, { frequency: 'monthly' }).cycles, 2);
  assert.equal(simulateDca([{ symbol: 'BTC', candles: candles('BTC', 3) }], { now: start + 2 * DAY }).cycles, 2);
});
test('DCA skips missing candles and rejects invalid data', () => {
  const input = candles('ETH', 4);
  input.splice(1, 1);
  const result = simulateDca([{ symbol: 'BTC', candles: candles('BTC', 4) }, { symbol: 'ETH', candles: input }]);
  assert.equal(result.cycles, 3);
  assert.deepEqual(result.skipped.map(s => s.reason), ['missing candles']);
  assert.throws(() => simulateDca([{ symbol: 'BTC', candles: candles('BTC') }], { amount: 0 }), /amount/);
  assert.throws(() => simulateDca([{ symbol: 'BTC', candles: [...candles('BTC', 1), ...candles('BTC', 1)] }]), /Duplicate/);
  assert.throws(() => simulateDca([{ symbol: 'BTC', candles: candles('BTC'), weight: 1 }, { symbol: 'ETH', candles: candles('ETH') }]), /weights/);
  assert.equal(formatDca([result], 'csv').split(String.fromCharCode(10)).length, 2);
  assert.equal(JSON.parse(formatDca([result], 'json')).simulations.length, 1);
});
test('DCA command shows help and rejects invalid options before downloading', () => {
  const cli = (...args: string[]) => spawnSync(process.execPath, [resolve('dist/cli.js'), 'dca', ...args], { encoding: 'utf8' });
  const help = cli('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--frequency/);
  assert.notEqual(cli('BTC', '--frequency', 'yearly').status, 0);
  assert.notEqual(cli('BTC', '--amount', '-1').status, 0);
  assert.notEqual(cli('BTC', '--dataset', '/nonexistent-dca-dataset').status, 0);
});
