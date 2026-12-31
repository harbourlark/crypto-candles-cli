import { INTERVAL_MS } from './history.js';
import type { Candle, OutputFormat } from './types.js';
import { ValidationError, assertInterval } from './validation.js';

export interface GridAsset {
  symbol: string;
  candles: readonly Candle[];
}

export interface GridOptions {
  budget?: number;
  range?: number;
  intervals?: number;
  spacing?: 'arithmetic' | 'geometric';
  path?: 'down' | 'up';
  outside?: 'hold' | 'reset';
  now?: number;
}

export interface GridTrade {
  time: string;
  symbol: string;
  side: 'buy' | 'sell';
  reason: 'initial' | 'grid' | 'reset';
  price: number;
  quantity: number;
  value: number;
}

export function resolveGridOptions(options: GridOptions = {}) {
  const budget = options.budget ?? 10000;
  const range = options.range ?? 10;
  const intervals = options.intervals ?? 10;
  const spacing = options.spacing ?? 'arithmetic';
  const path = options.path ?? 'down';
  const outside = options.outside ?? 'hold';
  const now = options.now ?? Date.now();
  if (!Number.isFinite(budget) || budget <= 0 || budget > 1e12)
    throw new ValidationError('budget must be greater than 0 and no more than 1000000000000.');
  if (!Number.isFinite(range) || range < 0.1 || range > 90)
    throw new ValidationError('range must be between 0.1 and 90 percent.');
  if (!Number.isInteger(intervals) || intervals < 2 || intervals > 100)
    throw new ValidationError('grid intervals must be an integer between 2 and 100.');
  if (spacing !== 'arithmetic' && spacing !== 'geometric')
    throw new ValidationError('spacing must be arithmetic or geometric.');
  if (path !== 'down' && path !== 'up')
    throw new ValidationError('path must be down or up.');
  if (outside !== 'hold' && outside !== 'reset')
    throw new ValidationError('outside must be hold or reset.');
  if (!Number.isFinite(now)) throw new ValidationError('now must be a finite timestamp.');
  return { budget, range, intervals, spacing, path, outside, now };
}

interface Slot {
  buy: number;
  sell: number;
  held: boolean;
  cost: number;
}

export function simulateGrid(assets: readonly GridAsset[], options: GridOptions = {}) {
  const o = resolveGridOptions(options);
  if (!assets.length || assets.length > 12)
    throw new ValidationError('Choose between 1 and 12 grid assets.');
  if (new Set(assets.map(a => a.symbol)).size !== assets.length)
    throw new ValidationError('Grid assets must be unique.');
  const first = assets[0]!.candles[0];
  if (!first) throw new ValidationError('No grid candles available for ' + assets[0]!.symbol + '.');
  const { exchange, interval } = first;
  assertInterval(interval);
  const step = INTERVAL_MS[interval];

  const results = assets.map(asset => {
    const candles: Candle[] = [];
    const seen = new Set<number>();
    for (const c of asset.candles) {
      if (c.exchange !== exchange || c.interval !== interval)
        throw new ValidationError('Grid candles must use one exchange and one interval.');
      if (![c.timestamp, c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) ||
          c.open <= 0 || c.high <= 0 || c.low <= 0 || c.close <= 0 || c.volume < 0 ||
          c.high < Math.max(c.open, c.close, c.low) || c.low > Math.min(c.open, c.close))
        throw new ValidationError('Invalid grid candle for ' + asset.symbol + '.');
      if (seen.has(c.timestamp))
        throw new ValidationError('Duplicate candle timestamp for ' + asset.symbol + '.');
      seen.add(c.timestamp);
      if (c.timestamp + step <= o.now) candles.push(c);
    }
    candles.sort((a, b) => a.timestamp - b.timestamp);
    const initial = candles[0];
    const final = candles[candles.length - 1];
    if (!initial || !final)
      throw new ValidationError('No closed grid candles available for ' + asset.symbol + '.');

    const capital = o.budget / assets.length;
    let cash = capital, price = initial.open;
    let lower = 0, upper = 0, quantity = 0;
    let slots: Slot[] = [];
    let resets = 0, missingIntervals = 0, outsideCandles = 0;
    let peak = capital, maxDrawdownPercent = 0;
    const trades: GridTrade[] = [];

    function trade(slot: Slot, side: 'buy' | 'sell', at: number, time: number, reason: GridTrade['reason']) {
      const value = at * quantity;
      if (side === 'buy') {
        if (value > cash + Math.max(1e-8, capital * 1e-10))
          throw new ValidationError('Insufficient simulated balance for ' + asset.symbol + '.');
        cash = Math.max(0, cash - value);
        slot.held = true;
        slot.cost = value;
      } else {
        cash += value;
        slot.held = false;
        slot.cost = 0;
      }
      trades.push({ time: new Date(time).toISOString(), symbol: asset.symbol, side, reason,
        price: at, quantity, value });
    }

    function initialise(reference: number, time: number) {
      lower = reference * (1 - o.range / 100);
      upper = reference * (1 + o.range / 100);
      const levels = Array.from({ length: o.intervals + 1 }, (_, i) => {
        const fraction = i / o.intervals;
        return o.spacing === 'geometric'
          ? lower * Math.pow(upper / lower, fraction)
          : lower + (upper - lower) * fraction;
      });
      slots = levels.slice(0, -1).map((buy, i) => ({
        buy, sell: levels[i + 1]!, held: false, cost: 0,
      }));
      const unitCost = slots.reduce((sum, slot) => sum + (reference > slot.buy ? slot.buy : reference), 0);
      quantity = cash / unitCost;
      if (!Number.isFinite(quantity) || quantity < 0)
        throw new ValidationError('Cannot calculate grid quantity for ' + asset.symbol + '.');
      if (quantity === 0) return;
      for (const slot of slots)
        if (reference <= slot.buy) trade(slot, 'buy', reference, time, 'initial');
    }

    function move(target: number, time: number) {
      if (quantity > 0 && target < price) {
        for (let i = slots.length - 1; i >= 0; i--) {
          const slot = slots[i]!;
          if (!slot.held && target <= slot.buy) trade(slot, 'buy', slot.buy, time, 'grid');
        }
      } else if (quantity > 0 && target > price) {
        for (const slot of slots)
          if (slot.held && target >= slot.sell) trade(slot, 'sell', slot.sell, time, 'grid');
      }
      price = target;
    }

    initialise(initial.open, initial.timestamp);
    let previous: number | undefined;
    for (const c of candles) {
      if (previous !== undefined)
        missingIntervals += Math.max(0, Math.round((c.timestamp - previous) / step) - 1);
      previous = c.timestamp;
      const path = o.path === 'down'
        ? (c.high === c.open ? [c.open, c.low, c.close] : [c.open, c.low, c.high, c.close])
        : (c.low === c.open ? [c.open, c.high, c.close] : [c.open, c.high, c.low, c.close]);
      for (const p of path) move(p, c.timestamp);
      if (c.close < lower || c.close > upper) {
        outsideCandles++;
        if (o.outside === 'reset') {
          for (const slot of slots)
            if (slot.held) trade(slot, 'sell', c.close, c.timestamp, 'reset');
          initialise(c.close, c.timestamp);
          resets++;
        }
      }
      const value = cash + slots.filter(s => s.held).length * quantity * price;
      peak = Math.max(peak, value);
      maxDrawdownPercent = Math.max(maxDrawdownPercent, (peak - value) / peak * 100);
    }
    const holdings = slots.filter(s => s.held).length * quantity;
    const value = cash + holdings * price;
    return {
      symbol: asset.symbol,
      from: new Date(initial.timestamp).toISOString(),
      to: new Date(final.timestamp).toISOString(),
      initialCapital: capital,
      value,
      changePercent: (value / capital - 1) * 100,
      buyAndHoldValue: capital / initial.open * final.close,
      maxDrawdownPercent,
      cash,
      holdings,
      lastPrice: price,
      lower,
      upper,
      resets,
      outsideCandles,
      missingIntervals,
      pendingOrders: quantity === 0 ? [] : slots.map(s => ({
        side: s.held ? 'sell' as const : 'buy' as const,
        price: s.held ? s.sell : s.buy,
        quantity,
      })),
      trades,
    };
  });
  const value = results.reduce((sum, r) => sum + r.value, 0);
  return {
    exchange, interval,
    spacing: o.spacing,
    intervals: o.intervals,
    path: o.path,
    outside: o.outside,
    initialCapital: o.budget,
    value,
    changePercent: (value / o.budget - 1) * 100,
    buyAndHoldValue: results.reduce((sum, r) => sum + r.buyAndHoldValue, 0),
    resets: results.reduce((sum, r) => sum + r.resets, 0),
    missingIntervals: results.reduce((sum, r) => sum + r.missingIntervals, 0),
    assets: results,
  };
}

export type GridSimulation = ReturnType<typeof simulateGrid>;

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function formatGrid(
  simulations: readonly GridSimulation[],
  format: OutputFormat,
  errors: readonly { exchange: string; interval: string; message: string }[] = [],
): string {
  if (format === 'json') return JSON.stringify({ simulations, errors }, null, 2);
  if (format === 'ndjson') return simulations.map(s => JSON.stringify(s)).join('\n');
  const columns = ['exchange', 'interval', 'symbol', 'initialCapital', 'value', 'changePercent',
    'buyAndHoldValue', 'maxDrawdownPercent', 'trades', 'resets', 'lower', 'upper'];
  const rows = [[...columns], ...simulations.flatMap(s => s.assets.map(a => [
    s.exchange, s.interval, a.symbol, a.initialCapital, a.value, a.changePercent,
    a.buyAndHoldValue, a.maxDrawdownPercent, a.trades.length, a.resets, a.lower, a.upper,
  ].map(String)))];
  if (format === 'csv') return rows.map(r => r.map(csvCell).join(',')).join('\n');
  if (!simulations.length) return 'No grid results.';
  const display = rows.map((r, i) => r.map((c, j) =>
    i > 0 && j >= 3 ? Number(Number(c).toPrecision(7)).toString() : c));
  const widths = columns.map((_, j) => Math.max(...display.map(r => r[j]!.length)));
  return display.map(r => r.map((c, j) => c.padEnd(widths[j]!)).join('  ').trimEnd()).join('\n');
}
