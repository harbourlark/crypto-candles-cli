import { INTERVAL_MS } from './history.js';
import type { Candle, OutputFormat } from './types.js';
import { ValidationError, assertInterval } from './validation.js';

export const REBALANCE_FREQUENCIES = ['every', 'daily', 'weekly', 'monthly', 'threshold'] as const;
export type RebalanceFrequency = (typeof REBALANCE_FREQUENCIES)[number];

export interface RebalanceAsset {
  symbol: string;
  candles: readonly Candle[];
  weight?: number;
}

export interface RebalanceOptions {
  frequency?: RebalanceFrequency;
  /** Initial capital in the exchange's quote currency. Defaults to 10000. */
  budget?: number;
  /** Maximum absolute drift in percentage points that triggers rebalancing. */
  threshold?: number;
  /** Percentage of the portfolio reserved as cash. Defaults to 0. */
  cashPercent?: number;
  now?: number;
}

export function assertRebalanceFrequency(value: unknown): RebalanceFrequency {
  const found = REBALANCE_FREQUENCIES.find(f => f === value);
  if (!found) throw new ValidationError('frequency must be every, daily, weekly, monthly or threshold.');
  return found;
}

export function resolveRebalanceOptions(options: RebalanceOptions = {}) {
  const frequency = assertRebalanceFrequency(options.frequency ?? 'weekly');
  const budget = options.budget ?? 10000;
  const threshold = options.threshold ?? (frequency === 'threshold' ? 5 : 0);
  const cashPercent = options.cashPercent ?? 0;
  const now = options.now ?? Date.now();
  if (!Number.isFinite(budget) || budget <= 0 || budget > 1e12)
    throw new ValidationError('budget must be greater than 0 and no more than 1000000000000.');
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100)
    throw new ValidationError('threshold must be between 0 and 100 percentage points.');
  if (frequency === 'threshold' && threshold === 0)
    throw new ValidationError('threshold mode requires a threshold greater than 0.');
  if (!Number.isFinite(cashPercent) || cashPercent < 0 || cashPercent >= 100)
    throw new ValidationError('cash percent must be at least 0 and less than 100.');
  if (!Number.isFinite(now)) throw new ValidationError('now must be a finite timestamp.');
  return { frequency, budget, threshold, cashPercent, now };
}

function onSchedule(time: number, frequency: RebalanceFrequency): boolean {
  if (frequency === 'every' || frequency === 'threshold') return true;
  const d = new Date(time);
  if (d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds() || d.getUTCMilliseconds()) return false;
  if (frequency === 'weekly') return d.getUTCDay() === 1;
  if (frequency === 'monthly') return d.getUTCDate() === 1;
  return true;
}

export interface RebalanceTrade {
  time: string;
  symbol: string;
  side: 'buy' | 'sell';
  price: number;
  quantity: number;
  value: number;
}

export function simulateRebalancing(assets: readonly RebalanceAsset[], options: RebalanceOptions = {}) {
  const { frequency, budget, threshold, cashPercent, now } = resolveRebalanceOptions(options);
  if (!assets.length || assets.length > 12)
    throw new ValidationError('Choose between 1 and 12 rebalancing assets.');
  if (new Set(assets.map(a => a.symbol)).size !== assets.length)
    throw new ValidationError('Rebalancing assets must be unique.');
  const weighted = assets.filter(a => a.weight !== undefined).length;
  if (weighted !== 0 && weighted !== assets.length)
    throw new ValidationError('Provide weights for every asset or for none.');
  const raw = assets.map(a => a.weight ?? 1);
  if (raw.some(w => !Number.isFinite(w) || w <= 0))
    throw new ValidationError('Rebalancing weights must be positive finite numbers.');
  const maxWeight = Math.max(...raw);
  const scaled = raw.map(w => w / maxWeight);
  const weightSum = scaled.reduce((a, b) => a + b, 0);
  const first = assets[0]!.candles[0];
  if (!first) throw new ValidationError('No rebalancing candles available for ' + assets[0]!.symbol + '.');
  const { exchange, interval } = first;
  assertInterval(interval);
  const step = INTERVAL_MS[interval];

  let earliest = Infinity, latest = -Infinity;
  const maps = assets.map(asset => {
    const map = new Map<number, Candle>();
    for (const c of asset.candles) {
      if (c.exchange !== exchange || c.interval !== interval)
        throw new ValidationError('Rebalancing candles must use one exchange and one interval.');
      if (!Number.isFinite(c.timestamp) || !Number.isFinite(c.open) || c.open <= 0 ||
          !Number.isFinite(c.close) || c.close <= 0)
        throw new ValidationError('Invalid rebalancing candle for ' + asset.symbol + '.');
      if (map.has(c.timestamp))
        throw new ValidationError('Duplicate candle timestamp for ' + asset.symbol + '.');
      if (c.timestamp + step > now) continue;
      map.set(c.timestamp, c);
      earliest = Math.min(earliest, c.timestamp);
      latest = Math.max(latest, c.timestamp);
    }
    if (!map.size) throw new ValidationError('No closed rebalancing candles available for ' + asset.symbol + '.');
    return map;
  });
  if ((latest - earliest) / step > 100000)
    throw new ValidationError('Rebalancing dataset contains too many intervals.');

  const common: Candle[][] = [];
  for (let t = earliest; t <= latest; t += step) {
    const row = maps.map(m => m.get(t));
    if (row.every((c): c is Candle => c !== undefined)) common.push(row);
  }
  const initial = common[0];
  const final = common[common.length - 1];
  if (!initial || !final) throw new ValidationError('No closed candle is shared by every rebalancing asset.');
  const start = initial[0]!.timestamp;
  const end = final[0]!.timestamp;
  const missingIntervals = Math.round((end - start) / step) + 1 - common.length;
  const targets = [
    ...scaled.map(w => w / weightSum * (1 - cashPercent / 100)),
    cashPercent / 100,
  ];

  let cash = budget * cashPercent / 100;
  const quantities = initial.map((c, i) => budget * targets[i]! / c.open);
  const buyAndHold = [...quantities];
  const trades: RebalanceTrade[] = [];
  const timeline: Array<{ time: string; value: number; buyAndHoldValue: number; maxDriftPercent: number }> = [];
  let rebalances = 0, turnover = 0;
  let peak = budget, maxDrawdownPercent = 0;
  const epsilon = Math.max(1e-10, budget * 1e-12);

  function allocation(prices: readonly number[]) {
    const values = quantities.map((q, i) => q * prices[i]!);
    const total = values.reduce((a, b) => a + b, 0) + cash;
    const weights = [...values, cash].map(v => v / total);
    const drifts = weights.map((w, i) => (w - targets[i]!) * 100);
    return { values, total, weights, drifts, maxDrift: Math.max(...drifts.map(Math.abs)) };
  }

  for (const row of common) {
    const time = row[0]!.timestamp;
    const iso = new Date(time).toISOString();
    if (time !== start && onSchedule(time, frequency)) {
      const prices = row.map(c => c.open);
      const current = allocation(prices);
      const shouldRebalance = threshold === 0 || current.maxDrift + 1e-10 >= threshold;
      if (shouldRebalance) {
        let changed = false;
        for (let i = 0; i < assets.length; i++) {
          const difference = current.total * targets[i]! - current.values[i]!;
          if (Math.abs(difference) <= epsilon) continue;
          const price = prices[i]!;
          const value = Math.abs(difference);
          trades.push({
            time: iso, symbol: assets[i]!.symbol, side: difference > 0 ? 'buy' : 'sell',
            price, quantity: value / price, value,
          });
          quantities[i] = current.total * targets[i]! / price;
          turnover += value / 2;
          changed = true;
        }
        cash = current.total * cashPercent / 100;
        if (changed) rebalances++;
      }
    }
    const closing = allocation(row.map(c => c.close));
    peak = Math.max(peak, closing.total);
    maxDrawdownPercent = Math.max(maxDrawdownPercent, (peak - closing.total) / peak * 100);
    timeline.push({
      time: new Date(time + step).toISOString(),
      value: closing.total,
      buyAndHoldValue: buyAndHold.reduce((sum, q, i) => sum + q * row[i]!.close, 0) + budget * cashPercent / 100,
      maxDriftPercent: closing.maxDrift,
    });
  }

  const prices = final.map(c => c.close);
  const closing = allocation(prices);
  const finalTime = new Date(end + step).toISOString();
  const holdings = assets.map((asset, i) => {
    const difference = closing.total * targets[i]! - closing.values[i]!;
    const side: 'buy' | 'sell' | 'hold' =
      Math.abs(difference) <= epsilon ? 'hold' : difference > 0 ? 'buy' : 'sell';
    return {
      symbol: asset.symbol,
      price: prices[i]!,
      quantity: quantities[i]!,
      value: closing.values[i]!,
      weightPercent: closing.weights[i]! * 100,
      targetPercent: targets[i]! * 100,
      driftPercent: closing.drifts[i]!,
      adjustment: {
        side,
        value: side === 'hold' ? 0 : Math.abs(difference),
        quantity: side === 'hold' ? 0 : Math.abs(difference) / prices[i]!,
      },
    };
  });
  const last = timeline[timeline.length - 1]!;
  return {
    exchange, interval, frequency, threshold, cashPercent,
    from: new Date(start).toISOString(), to: finalTime,
    initialCapital: budget,
    value: closing.total,
    changePercent: (closing.total / budget - 1) * 100,
    buyAndHoldValue: last.buyAndHoldValue,
    buyAndHoldChangePercent: (last.buyAndHoldValue / budget - 1) * 100,
    maxDrawdownPercent,
    rebalances,
    turnover,
    missingIntervals,
    cash,
    cashWeightPercent: closing.weights[assets.length]! * 100,
    cashAdjustment: closing.total * cashPercent / 100 - cash,
    holdings,
    trades,
    timeline,
  };
}

export type RebalanceSimulation = ReturnType<typeof simulateRebalancing>;

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function formatRebalancing(
  simulations: readonly RebalanceSimulation[],
  format: OutputFormat,
  errors: readonly { exchange: string; interval: string; message: string }[] = [],
): string {
  if (format === 'json') return JSON.stringify({ simulations, errors }, null, 2);
  if (format === 'ndjson') return simulations.map(s => JSON.stringify(s)).join('\n');
  const columns = ['exchange', 'interval', 'frequency', 'rebalances', 'initialCapital', 'value', 'changePercent', 'buyAndHoldValue', 'maxDrawdownPercent', 'turnover', 'missingIntervals'] as const;
  if (format === 'csv')
    return [columns.join(','), ...simulations.map(s => columns.map(c => csvCell(s[c])).join(','))].join('\n');
  if (!simulations.length) return 'No rebalancing results.';
  return simulations.map(s => {
    const rows = [
      ['Asset', 'Price', 'Quantity', 'Value', 'Weight %', 'Target %', 'Adjustment', 'Adjust value'],
      ...s.holdings.map(h => [
        h.symbol, h.price.toFixed(4), h.quantity.toPrecision(6), h.value.toFixed(2),
        h.weightPercent.toFixed(2), h.targetPercent.toFixed(2), h.adjustment.side,
        h.adjustment.value.toFixed(2),
      ]),
    ];
    const widths = rows[0]!.map((_, i) => Math.max(...rows.map(r => r[i]!.length)));
    return [
      s.exchange + ' ' + s.interval + ' (' + s.frequency + '): ' +
        s.rebalances + ' rebalance(s), value ' + s.value.toFixed(2) +
        ', buy and hold ' + s.buyAndHoldValue.toFixed(2) +
        ', maximum drawdown ' + s.maxDrawdownPercent.toFixed(2) + '%',
      ...rows.map(r => r.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd()),
      'Cash: ' + s.cash.toFixed(2) + '. Adjustments restore target weights at the final closing prices.',
    ].join('\n');
  }).join('\n\n');
}
