import { INTERVAL_MS } from './history.js';
import type { Candle, OutputFormat } from './types.js';
import { ValidationError, assertInterval } from './validation.js';

export const DCA_FREQUENCIES = ['every', 'daily', 'weekly', 'monthly'] as const;
export type DcaFrequency = (typeof DCA_FREQUENCIES)[number];

export interface DcaAsset {
  symbol: string;
  candles: readonly Candle[];
  weight?: number;
}

export interface DcaOptions {
  frequency?: DcaFrequency;
  amount?: number;
  budget?: number;
  now?: number;
}

export function assertDcaFrequency(value: unknown): DcaFrequency {
  const found = DCA_FREQUENCIES.find(f => f === value);
  if (!found) throw new ValidationError('frequency must be every, daily, weekly or monthly.');
  return found;
}

export function resolveDcaOptions(options: DcaOptions = {}) {
  const frequency = assertDcaFrequency(options.frequency ?? 'daily');
  const amount = options.amount ?? 100;
  const budget = options.budget ?? 10000;
  const now = options.now ?? Date.now();
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9)
    throw new ValidationError('amount must be greater than 0 and no more than 1000000000.');
  if (!Number.isFinite(budget) || budget <= 0 || budget > 1e12)
    throw new ValidationError('budget must be greater than 0 and no more than 1000000000000.');
  if (!Number.isFinite(now)) throw new ValidationError('now must be a finite timestamp.');
  return { frequency, amount, budget, now };
}

function scheduled(time: number, frequency: DcaFrequency): boolean {
  if (frequency === 'every') return true;
  const d = new Date(time);
  if (d.getUTCHours() !== 0 || d.getUTCMinutes() !== 0 || d.getUTCSeconds() !== 0 || d.getUTCMilliseconds() !== 0)
    return false;
  if (frequency === 'weekly') return d.getUTCDay() === 1;
  if (frequency === 'monthly') return d.getUTCDate() === 1;
  return true;
}

export function simulateDca(assets: readonly DcaAsset[], options: DcaOptions = {}) {
  const { frequency, amount, budget, now } = resolveDcaOptions(options);
  if (!assets.length || assets.length > 12)
    throw new ValidationError('Choose between 1 and 12 DCA assets.');
  if (new Set(assets.map(a => a.symbol)).size !== assets.length)
    throw new ValidationError('DCA assets must be unique.');
  const weighted = assets.filter(a => a.weight !== undefined).length;
  if (weighted !== 0 && weighted !== assets.length)
    throw new ValidationError('Provide weights for every asset or for none.');
  const raw = assets.map(a => a.weight ?? 1);
  if (raw.some(w => !Number.isFinite(w) || w <= 0))
    throw new ValidationError('DCA weights must be positive finite numbers.');
  const totalWeight = raw.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(totalWeight)) throw new ValidationError('DCA weights are too large.');
  const weights = raw.map(w => w / totalWeight);

  const first = assets[0].candles[0];
  if (!first) throw new ValidationError('No DCA candles available for ' + assets[0].symbol + '.');
  const { exchange, interval } = first;
  assertInterval(interval);
  const step = INTERVAL_MS[interval];

  let start = Infinity, end = -Infinity;
  const maps = assets.map(asset => {
    const map = new Map<number, Candle>();
    for (const c of asset.candles) {
      if (c.exchange !== exchange || c.interval !== interval)
        throw new ValidationError('DCA candles must use one exchange and one interval.');
      if (!Number.isFinite(c.timestamp) || !Number.isFinite(c.open) || c.open <= 0 ||
          !Number.isFinite(c.close) || c.close <= 0)
        throw new ValidationError('Invalid DCA candle for ' + asset.symbol + '.');
      if (map.has(c.timestamp))
        throw new ValidationError('Duplicate candle timestamp for ' + asset.symbol + '.');
      if (c.timestamp + step > now) continue;
      map.set(c.timestamp, c);
      start = Math.min(start, c.timestamp);
      end = Math.max(end, c.timestamp);
    }
    if (!map.size) throw new ValidationError('No closed DCA candles available for ' + asset.symbol + '.');
    return map;
  });
  if ((end - start) / step > 100000)
    throw new ValidationError('DCA dataset contains too many intervals.');

  const purchases: Array<{
    time: string; exchange: typeof exchange; symbol: string;
    price: number; amount: number; quantity: number;
  }> = [];
  const skipped: Array<{ time: string; reason: 'missing candles' | 'budget exceeded' }> = [];
  let spent = 0, cycles = 0;
  for (let t = start; t <= end; t += step) {
    if (!scheduled(t, frequency)) continue;
    const time = new Date(t).toISOString();
    const candles = maps.map(m => m.get(t));
    if (candles.some(c => c === undefined)) {
      skipped.push({ time, reason: 'missing candles' });
      continue;
    }
    if (spent + amount > budget && spent + amount - budget > 1e-8) {
      skipped.push({ time, reason: 'budget exceeded' });
      continue;
    }
    assets.forEach((asset, i) => {
      const price = candles[i]!.open;
      const allocated = amount * weights[i];
      purchases.push({
        time, exchange, symbol: asset.symbol, price,
        amount: allocated, quantity: allocated / price,
      });
    });
    spent += amount;
    cycles++;
  }

  const holdings = assets.map((asset, i) => {
    const own = purchases.filter(p => p.symbol === asset.symbol);
    const cost = own.reduce((s, p) => s + p.amount, 0);
    const quantity = own.reduce((s, p) => s + p.quantity, 0);
    let latest: Candle | undefined;
    for (const c of maps[i].values()) if (!latest || c.timestamp > latest.timestamp) latest = c;
    const lastPrice = latest!.close;
    const value = quantity * lastPrice;
    return {
      symbol: asset.symbol, weight: weights[i], purchases: own.length,
      spent: cost, quantity, averagePrice: quantity > 0 ? cost / quantity : null,
      lastPrice, valuedAt: new Date(latest!.timestamp + step).toISOString(),
      value, change: value - cost,
      lumpSumValue: own.length ? spent * weights[i] / own[0].price * lastPrice : 0,
    };
  });
  const value = holdings.reduce((s, h) => s + h.value, 0);
  return {
    exchange, interval, frequency,
    from: new Date(start).toISOString(), to: new Date(end + step).toISOString(),
    amount, budget, cycles, skippedCycles: skipped.length,
    spent, remainingBudget: Math.max(0, budget - spent),
    value, change: value - spent,
    changePercent: spent > 0 ? (value - spent) / spent * 100 : null,
    lumpSumValue: holdings.reduce((s, h) => s + h.lumpSumValue, 0),
    holdings, purchases, skipped,
  };
}

export type DcaSimulation = ReturnType<typeof simulateDca>;

export function formatDca(
  simulations: readonly DcaSimulation[],
  format: OutputFormat,
  errors: readonly { exchange: string; interval: string; message: string }[] = [],
): string {
  if (format === 'json') return JSON.stringify({ simulations, errors }, null, 2);
  if (format === 'ndjson') return simulations.map(s => JSON.stringify(s)).join('\n');
  const columns = ['exchange', 'interval', 'frequency', 'cycles', 'skippedCycles', 'spent', 'remainingBudget', 'value', 'change', 'changePercent', 'lumpSumValue'] as const;
  if (format === 'csv')
    return [columns.join(','), ...simulations.map(s => columns.map(c => s[c] === null ? '' : String(s[c])).join(','))].join('\n');
  if (!simulations.length) return 'No DCA results.';
  const shown = [
    ['exchange', 'Exchange'], ['interval', 'Interval'], ['frequency', 'Frequency'],
    ['cycles', 'Cycles'], ['spent', 'Spent'], ['value', 'Value'],
    ['change', 'Change'], ['lumpSumValue', 'Lump sum value'],
  ] as const;
  const rows = [
    shown.map(c => c[1] as string),
    ...simulations.map(s => shown.map(([key]) => {
      const value = s[key];
      return typeof value !== 'number' ? String(value) : key === 'cycles' ? String(value) : value.toFixed(2);
    })),
  ];
  const widths = shown.map((_, i) => Math.max(...rows.map(r => r[i].length)));
  return rows.map(r => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}
