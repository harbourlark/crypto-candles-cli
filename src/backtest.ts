import type { Candle, CandleInterval, ExchangeId } from './types.js';
import { INTERVAL_MS } from './history.js';
import { ValidationError } from './validation.js';

export const BACKTEST_STRATEGIES = ['sma', 'rsi', 'breakout', 'buy-and-hold'] as const;
export type BacktestStrategy = (typeof BACKTEST_STRATEGIES)[number];

export interface BacktestOptions {
  /** Strategy to simulate. Defaults to "sma". */
  strategy?: BacktestStrategy;
  /** Initial capital in quote currency. Defaults to 10000. */
  initialCapital?: number;
  /** Fast moving average period for "sma". Defaults to 10. */
  fast?: number;
  /** Slow moving average period for "sma", or previous-high lookback for "breakout". Defaults to 30. */
  slow?: number;
  /** RSI period. Defaults to 14. */
  rsiPeriod?: number;
  /** Buy when RSI is at or below this value. Defaults to 30. */
  rsiBuy?: number;
  /** Sell when RSI is at or above this value. Defaults to 70. */
  rsiSell?: number;
  /** Trading cost per side in basis points, including simulated slippage. Defaults to 0. */
  costBps?: number;
  /** Percentage stop loss below the entry price, between 0 and 100 exclusive. Defaults to disabled. */
  stopLoss?: number;
  /** Minimum number of candles to use as warm-up, to compare strategies over the same period. */
  minimumWarmup?: number;
}

export interface BacktestTrade {
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  costs: number;
  pnl: number;
  returnPercent: number;
  exitReason: 'signal' | 'stop-loss' | 'end';
}

export interface BacktestEquityPoint {
  timestamp: number;
  time: string;
  equity: number;
}

export interface BacktestResult {
  exchange: ExchangeId;
  symbol: string;
  interval: CandleInterval;
  strategy: BacktestStrategy;
  start: string;
  end: string;
  candles: number;
  missingCandles: number;
  initialCapital: number;
  finalEquity: number;
  returnPercent: number;
  buyAndHoldReturnPercent: number;
  maxDrawdownPercent: number;
  exposurePercent: number;
  totalCosts: number;
  wins: number;
  winRatePercent: number;
  settings: Required<Omit<BacktestOptions, 'stopLoss' | 'minimumWarmup'>> & { stopLoss: number | null };
  trades: BacktestTrade[];
  equity: BacktestEquityPoint[];
}

type Position = {
    entryIndex: number;
    entryPrice: number;
    quantity: number;
    entryCost: number;
    capital: number;
  };

function checkedNumber(name: string, value: number, min: number, max: number, integer = false): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  ) {
    throw new ValidationError(
      name + ' must be ' + (integer ? 'an integer' : 'a number') + ' from ' + min + ' to ' + max + '.',
    );
  }
  return value;
}

/** Validate and fill in backtest settings. */
export function resolveBacktestOptions(options: BacktestOptions = {}): BacktestResult['settings'] {
  const strategy = options.strategy ?? 'sma';
  if (!(BACKTEST_STRATEGIES as readonly string[]).includes(strategy)) {
    throw new ValidationError('Unsupported strategy "' + String(strategy) + '". Supported: ' + BACKTEST_STRATEGIES.join(', ') + '.');
  }
  const settings = {
    strategy,
    initialCapital: checkedNumber('initial capital', options.initialCapital ?? 10_000, 0.01, 1e12),
    fast: checkedNumber('fast period', options.fast ?? 10, 1, 499, true),
    slow: checkedNumber('slow period', options.slow ?? 30, 2, 499, true),
    rsiPeriod: checkedNumber('RSI period', options.rsiPeriod ?? 14, 2, 499, true),
    rsiBuy: checkedNumber('RSI buy threshold', options.rsiBuy ?? 30, 1, 99),
    rsiSell: checkedNumber('RSI sell threshold', options.rsiSell ?? 70, 1, 99),
    costBps: checkedNumber('cost in basis points', options.costBps ?? 0, 0, 1000),
    stopLoss:
      options.stopLoss === undefined
        ? null
        : checkedNumber('stop loss percentage', options.stopLoss, 0.01, 99.99),
  };
  if (strategy === 'sma' && settings.fast >= settings.slow) {
    throw new ValidationError('The fast period must be shorter than the slow period.');
  }
  if (settings.rsiBuy >= settings.rsiSell) {
    throw new ValidationError('The RSI buy threshold must be lower than the RSI sell threshold.');
  }
  return settings;
}

/** Number of closed candles needed before the first signal can execute. */
export function backtestWarmup(options: BacktestOptions = {}): number {
  const s = resolveBacktestOptions(options);
  if (s.strategy === 'buy-and-hold') return 1;
  if (s.strategy === 'breakout') return s.slow + 1;
  if (s.strategy === 'rsi') return s.rsiPeriod + 1;
  return s.slow;
}

/**
 * Simulate a long-only strategy without leverage. Signals use completed candles
 * and execute at the following candle's open. Any open position closes at the
 * final candle's close. Stops fill at the stop price, or at the open if the market gaps below it.
 */
export function backtestCandles(input: readonly Candle[], options: BacktestOptions = {}): BacktestResult {
  const s = resolveBacktestOptions(options);
  const minimumWarmup = checkedNumber('minimum warm-up', options.minimumWarmup ?? 1, 1, 9999, true);
  const warmup = Math.max(backtestWarmup(options), minimumWarmup);
  if (input.length <= warmup) {
    throw new ValidationError(
      'Not enough closed candles for ' + s.strategy + ': received ' + input.length +
      ', need at least ' + (warmup + 1) + '. Increase the limit or date range.',
    );
  }
  const candles = [...input].sort((a, b) => a.timestamp - b.timestamp);
  const first = candles[0];
  const step = INTERVAL_MS[first.interval];
  if (!step) throw new ValidationError('Unsupported candle interval.');
  let missingCandles = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (c.exchange !== first.exchange || c.symbol !== first.symbol || c.interval !== first.interval) {
      throw new ValidationError('A backtest requires candles from a single exchange, symbol and interval.');
    }
    if (
      !Number.isFinite(c.timestamp) ||
      [c.open, c.high, c.low, c.close].some((p) => !Number.isFinite(p) || p <= 0) ||
      c.high < Math.max(c.open, c.close, c.low) ||
      c.low > Math.min(c.open, c.close, c.high)
    ) {
      throw new ValidationError('Invalid candle at index ' + i + '.');
    }
    if (i > 0) {
      const diff = c.timestamp - candles[i - 1].timestamp;
      if (diff <= 0) throw new ValidationError('Duplicate candle timestamp ' + c.timestamp + '.');
      missingCandles += Math.max(0, Math.round(diff / step) - 1);
    }
  }

  const average = (end: number, period: number): number => {
    let sum = 0;
    for (let j = end - period + 1; j <= end; j += 1) sum += candles[j].close;
    return sum / period;
  };

  // Wilder's RSI, calculated only from candles available at each index.
  const rsi: number[] = new Array<number>(candles.length).fill(50);
  if (s.strategy === 'rsi') {
    let gain = 0;
    let loss = 0;
    for (let i = 1; i < candles.length; i += 1) {
      const change = candles[i].close - candles[i - 1].close;
      if (i <= s.rsiPeriod) {
        gain += Math.max(change, 0) / s.rsiPeriod;
        loss += Math.max(-change, 0) / s.rsiPeriod;
      } else {
        gain = (gain * (s.rsiPeriod - 1) + Math.max(change, 0)) / s.rsiPeriod;
        loss = (loss * (s.rsiPeriod - 1) + Math.max(-change, 0)) / s.rsiPeriod;
      }
      if (i >= s.rsiPeriod) {
        rsi[i] =
          loss === 0
            ? gain === 0 ? 50 : 100
            : 100 - 100 / (1 + gain / loss);
      }
    }
  }

  const cost = s.costBps / 10_000;
  let cash = s.initialCapital;
  let peak = s.initialCapital;
  let maxDrawdown = 0;
  let exposed = 0;
  let totalCosts = 0;
  let holding = false;
  let stopped = false;
  let position: Position | null = null;
  const trades: BacktestTrade[] = [];
  const equity: BacktestEquityPoint[] = [];

  const signal = (index: number): boolean => {
    const c = candles[index];
    switch (s.strategy) {
      case 'buy-and-hold':
        return true;
      case 'sma':
        return average(index, s.fast) > average(index, s.slow);
      case 'rsi':
        if (rsi[index] <= s.rsiBuy) return true;
        if (rsi[index] >= s.rsiSell) return false;
        return holding;
      case 'breakout': {
        let high = -Infinity;
        let low = Infinity;
        for (let j = index - s.slow; j < index; j += 1) {
          high = Math.max(high, candles[j].high);
          low = Math.min(low, candles[j].low);
        }
        if (c.close > high) return true;
        if (c.close < (high + low) / 2) return false;
        return holding;
      }
    }
  };

  const open = (index: number): void => {
    const price = candles[index].open;
    const capital = cash;
    const notional = cash / (1 + cost);
    const entryCost = cash - notional;
    position = { entryIndex: index, entryPrice: price, quantity: notional / price, entryCost, capital };
    cash = 0;
    totalCosts += entryCost;
  };

  const close = (index: number, price: number, reason: BacktestTrade['exitReason']): void => {
    if (!position) return;
    const notional = position.quantity * price;
    const exitCost = notional * cost;
    cash = notional - exitCost;
    totalCosts += exitCost;
    const pnl = cash - position.capital;
    trades.push({
      entryTime: new Date(candles[position.entryIndex].timestamp).toISOString(),
      exitTime: new Date(
        candles[index].timestamp + (reason === 'end' ? step : 0),
      ).toISOString(),
      entryPrice: position.entryPrice,
      exitPrice: price,
      quantity: position.quantity,
      costs: position.entryCost + exitCost,
      pnl,
      returnPercent: (pnl / position.capital) * 100,
      exitReason: reason,
    });
    position = null;
    holding = false;
  };

  for (let i = warmup; i < candles.length; i += 1) {
    const c = candles[i];
    const desired = signal(i - 1);
    if (!desired) {
      stopped = false;
      if (position) close(i, c.open, 'signal');
      holding = false;
    } else if (!position && !stopped) {
      open(i);
      holding = true;
    }

    const current = position as Position | null;
    if (current) exposed += 1;
    if (current && s.stopLoss !== null) {
      const stop = current.entryPrice * (1 - s.stopLoss / 100);
      if (c.low <= stop) {
        close(i, Math.min(c.open, stop), 'stop-loss');
        stopped = true;
      }
    }
    if (i === candles.length - 1 && position) close(i, c.close, 'end');
    const rest = position as Position | null;
    const value = cash + (rest ? rest.quantity * c.close : 0);
    peak = Math.max(peak, value);
    maxDrawdown = Math.max(maxDrawdown, ((peak - value) / peak) * 100);
    equity.push({ timestamp: c.timestamp, time: new Date(c.timestamp).toISOString(), equity: value });
  }

  const startCandle = candles[warmup];
  const last = candles[candles.length - 1];
  const holdValue =
    (s.initialCapital / (1 + cost) / startCandle.open) * last.close * (1 - cost);
  const wins = trades.filter((t) => t.pnl > 0).length;
  return {
    exchange: first.exchange,
    symbol: first.symbol,
    interval: first.interval,
    strategy: s.strategy,
    start: new Date(startCandle.timestamp).toISOString(),
    end: new Date(last.timestamp + step).toISOString(),
    candles: candles.length - warmup,
    missingCandles,
    initialCapital: s.initialCapital,
    finalEquity: cash,
    returnPercent: ((cash - s.initialCapital) / s.initialCapital) * 100,
    buyAndHoldReturnPercent: ((holdValue - s.initialCapital) / s.initialCapital) * 100,
    maxDrawdownPercent: maxDrawdown,
    exposurePercent: (exposed / (candles.length - warmup)) * 100,
    totalCosts,
    wins,
    winRatePercent: trades.length ? (wins / trades.length) * 100 : 0,
    settings: s,
    trades,
    equity,
  };
}

/** Render a readable summary of one or more backtests. */
export function formatBacktests(results: readonly BacktestResult[]): string {
  if (results.length === 0) return 'No backtest results.';
  const first = results[0];
  const pct = (n: number): string => n.toFixed(2) + '%';
  const columns = ['STRATEGY', 'RETURN', 'BUY AND HOLD', 'MAX DRAWDOWN', 'TRADES', 'WIN RATE', 'FINAL EQUITY'];
  const rows = results.map((r) => [
    r.strategy,
    pct(r.returnPercent),
    pct(r.buyAndHoldReturnPercent),
    pct(r.maxDrawdownPercent),
    String(r.trades.length),
    pct(r.winRatePercent),
    r.finalEquity.toFixed(2),
  ]);
  const widths = columns.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]): string => r.map((v, i) => v.padEnd(widths[i])).join('  ').trimEnd();
  const blocks = [
    'BACKTEST ' + first.exchange + ' ' + first.symbol + ' ' + first.interval,
    line(columns),
    ...rows.map(line),
  ];
  for (const r of results) {
    blocks.push(r.strategy + ': ' + r.start + ' to ' + r.end + ' (' + r.candles + ' closed candles evaluated)');
  }
  blocks.push('Historical simulation only. Past results do not predict future returns.');
  return blocks.join('\n');
}
