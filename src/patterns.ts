import { INTERVAL_MS } from './history.js';
import type { Candle, CandleInterval, ExchangeId, OutputFormat } from './types.js';
import { ValidationError, isCandleInterval } from './validation.js';

export const CANDLESTICK_PATTERNS = [
  'doji', 'hammer', 'shooting-star', 'bullish-engulfing', 'bearish-engulfing',
  'morning-star', 'evening-star', 'three-white-soldiers', 'three-black-crows',
  'inside-bar',
] as const;
export type CandlestickPattern = (typeof CANDLESTICK_PATTERNS)[number];

export interface PatternOptions {
  /** Pattern names to return. Defaults to all supported patterns. */
  patterns?: readonly CandlestickPattern[];
  /** Number of recent intervals to report. Defaults to 12. */
  recent?: number;
  /** Candles on each side of a confirmed swing. Defaults to 3, maximum 20. */
  swing?: number;
  /** Percentage distance for grouping nearby price levels. Defaults to 0.5. */
  tolerance?: number;
  /** Current time used to exclude unfinished candles. Defaults to Date.now(). */
  now?: number;
}

export interface CandlestickDetection {
  timestamp: number;
  isoTime: string;
  exchange: ExchangeId;
  symbol: string;
  interval: CandleInterval;
  pattern: CandlestickPattern;
  close: number;
  volumeRatio: number | null;
  otherExchanges: ExchangeId[];
}

export interface PriceLevel {
  kind: 'support' | 'resistance';
  price: number;
  touches: number;
  distancePercent: number;
  lastTouch: string;
}

export interface PatternAnalysis {
  exchange: ExchangeId | null;
  symbol: string | null;
  interval: CandleInterval | null;
  closedCandles: number;
  missingCandles: number;
  lastClosedCandle: string | null;
  close: number | null;
  levels: PriceLevel[];
  detections: CandlestickDetection[];
}

export function isCandlestickPattern(value: string): value is CandlestickPattern {
  return CANDLESTICK_PATTERNS.some((p) => p === value);
}

const body = (b: Candle): number => Math.abs(b.close - b.open);
const range = (b: Candle): number => b.high - b.low;
const upper = (b: Candle): number => b.high - Math.max(b.open, b.close);
const lower = (b: Candle): number => Math.min(b.open, b.close) - b.low;
const bullish = (b: Candle): boolean => b.close > b.open;
const bearish = (b: Candle): boolean => b.close < b.open;
const average = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

function patterns(bars: readonly Candle[], i: number): CandlestickPattern[] {
  const c = bars[i];
  const found: CandlestickPattern[] = [];
  const r = range(c);
  if (r === 0) return found;
  const b = body(c);
  const p = bars[i - 1];
  const q = bars[i - 2];
  const start = bars[i - 5];
  const declining =
    p !== undefined && start !== undefined && p.close < start.close;
  const rising =
    p !== undefined && start !== undefined && p.close > start.close;

  if (b <= r * 0.1) found.push("doji");
  if (
    declining &&
    b > 0 &&
    b <= r * 0.35 &&
    lower(c) >= 2 * b &&
    upper(c) <= r * 0.1
  )
    found.push("hammer");
  if (
    rising &&
    b > 0 &&
    b <= r * 0.35 &&
    upper(c) >= 2 * b &&
    lower(c) <= r * 0.1
  )
    found.push("shooting-star");
  if (p) {
    if (
      bearish(p) &&
      bullish(c) &&
      c.open <= p.close &&
      c.close >= p.open &&
      b > body(p)
    )
      found.push("bullish-engulfing");
    if (
      bullish(p) &&
      bearish(c) &&
      c.open >= p.close &&
      c.close <= p.open &&
      b > body(p)
    )
      found.push("bearish-engulfing");
    if (c.high < p.high && c.low > p.low) found.push("inside-bar");
  }
  if (p && q) {
    const middle = (q.open + q.close) / 2;
    if (
      bearish(q) &&
      body(q) >= range(q) * 0.6 &&
      body(p) <= body(q) * 0.5 &&
      bullish(c) &&
      c.close > middle
    )
      found.push("morning-star");
    if (
      bullish(q) &&
      body(q) >= range(q) * 0.6 &&
      body(p) <= body(q) * 0.5 &&
      bearish(c) &&
      c.close < middle
    )
      found.push("evening-star");

    const trio = [q, p, c];
    if (
      trio.every(
        (x) => bullish(x) && body(x) >= range(x) * 0.6 && body(x) > 0,
      ) &&
      p.close > q.close &&
      c.close > p.close &&
      p.open >= q.open &&
      p.open <= q.close &&
      c.open >= p.open &&
      c.open <= p.close
    )
      found.push("three-white-soldiers");
    if (
      trio.every(
        (x) => bearish(x) && body(x) >= range(x) * 0.6 && body(x) > 0,
      ) &&
      p.close < q.close &&
      c.close < p.close &&
      p.open <= q.open &&
      p.open >= q.close &&
      c.open <= p.open &&
      c.open >= p.close
    )
      found.push("three-black-crows");
  }
  return found;
}


/** Analyse one series using closed candles only. Patterns never cross a missing interval. */
export function analyseCandlestickPatterns(
  candles: readonly Candle[],
  options: PatternOptions = {},
): PatternAnalysis {
  const recent = options.recent ?? 12;
  const swing = options.swing ?? 3;
  const tolerance = options.tolerance ?? 0.5;
  const now = options.now ?? Date.now();
  if (!Number.isInteger(recent) || recent < 1) throw new ValidationError('recent must be a positive integer.');
  if (!Number.isInteger(swing) || swing < 1 || swing > 20)
    throw new ValidationError('swing must be an integer between 1 and 20.');
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 10)
    throw new ValidationError('tolerance must be greater than 0 and no more than 10.');
  if (!Number.isFinite(now)) throw new ValidationError('now must be a finite timestamp.');
  const selected = options.patterns ?? CANDLESTICK_PATTERNS;
  if (!selected.length || selected.some((p) => !isCandlestickPattern(p)))
    throw new ValidationError('Choose at least one supported pattern: ' + CANDLESTICK_PATTERNS.join(', ') + '.');

  const first = candles[0];
  if (!first)
    return {
      exchange: null, symbol: null, interval: null, closedCandles: 0, missingCandles: 0,
      lastClosedCandle: null, close: null, levels: [], detections: [],
    };
  if (!isCandleInterval(first.interval)) throw new ValidationError('Unsupported candle interval.');
  const step = INTERVAL_MS[first.interval];
  const bars = [...candles].sort((a, b) => a.timestamp - b.timestamp).filter((c, i, all) => {
    if (c.exchange !== first.exchange || c.symbol !== first.symbol || c.interval !== first.interval)
      throw new ValidationError('Pattern analysis requires candles from a single market and interval.');
    const values = [c.timestamp, c.open, c.high, c.low, c.close, c.volume];
    if (values.some((v) => !Number.isFinite(v)) || c.open <= 0 || c.high <= 0 || c.low <= 0 ||
        c.close <= 0 || c.volume < 0 || c.high < Math.max(c.open, c.close) ||
        c.low > Math.min(c.open, c.close) || c.high < c.low)
      throw new ValidationError('Invalid OHLCV candle.');
    if (i > 0 && all[i - 1].timestamp === c.timestamp)
      throw new ValidationError('Duplicate candle timestamp.');
    return c.timestamp + step <= now;
  });

  const detections: CandlestickDetection[] = [];
  let missingCandles = 0;
  let segment: Candle[] = [];
  const last = bars[bars.length - 1];
  for (let i = 0; i < bars.length; i++) {
    const c = bars[i];
    if (i > 0 && c.timestamp - bars[i - 1].timestamp !== step) {
      missingCandles += Math.max(0, Math.round((c.timestamp - bars[i - 1].timestamp) / step) - 1);
      segment = [];
    }
    segment.push(c);
    if (c.timestamp < last.timestamp - (recent - 1) * step) continue;
    const index = segment.length - 1;
    for (const pattern of patterns(segment, index)) {
      if (!selected.includes(pattern)) continue;
      const history = segment.slice(Math.max(0, index - 20), index);
      const mean = history.length === 20 ? average(history.map((b) => b.volume)) : 0;
      detections.push({
        timestamp: c.timestamp,
        isoTime: new Date(c.timestamp).toISOString(),
        exchange: c.exchange,
        symbol: c.symbol,
        interval: c.interval,
        pattern,
        close: c.close,
        volumeRatio: mean > 0 ? c.volume / mean : null,
        otherExchanges: [],
      });
    }
  }

  const points: Array<{ price: number; timestamp: number }> = [];
  for (let i = swing; i + swing < bars.length; i++) {
    const c = bars[i];
    let high = true;
    let low = true;
    for (let j = i - swing; j <= i + swing; j++) {
      if (bars[j].timestamp !== c.timestamp + (j - i) * step) {
        high = false;
        low = false;
        break;
      }
      if (j === i) continue;
      if (j < i) {
        if (bars[j].high >= c.high) high = false;
        if (bars[j].low <= c.low) low = false;
      } else {
        if (bars[j].high > c.high) high = false;
        if (bars[j].low < c.low) low = false;
      }
    }
    if (high) points.push({ price: c.high, timestamp: c.timestamp });
    if (low) points.push({ price: c.low, timestamp: c.timestamp });
  }
  points.sort((a, b) => a.price - b.price);
  const groups: typeof points[] = [];
  for (const point of points) {
    const group = groups[groups.length - 1];
    if (group && ((point.price - group[0].price) / group[0].price) * 100 <= tolerance) group.push(point);
    else groups.push([point]);
  }
  const allLevels: PriceLevel[] = last
    ? groups.map((group) => {
        const price = average(group.map((p) => p.price));
        return {
          kind: price <= last.close ? 'support' : 'resistance',
          price,
          touches: group.length,
          distancePercent: ((price - last.close) / last.close) * 100,
          lastTouch: new Date(Math.max(...group.map((p) => p.timestamp))).toISOString(),
        };
      })
    : [];
  const support = allLevels.filter((l) => l.kind === 'support')
    .sort((a, b) => b.price - a.price).slice(0, 3);
  const resistance = allLevels.filter((l) => l.kind === 'resistance')
    .sort((a, b) => a.price - b.price).slice(0, 3);
  return {
    exchange: first.exchange,
    symbol: first.symbol,
    interval: first.interval,
    closedCandles: bars.length,
    missingCandles,
    lastClosedCandle: last ? new Date(last.timestamp).toISOString() : null,
    close: last ? last.close : null,
    levels: [...resistance.reverse(), ...support],
    detections,
  };
}

/** Return detections newest first and identify the same pattern on other exchanges. */
export function collectCandlestickDetections(
  analyses: ReadonlyArray<{ asset: string; analysis: PatternAnalysis }>,
): CandlestickDetection[] {
  const groups = new Map<string, Array<{ exchange: ExchangeId; detection: CandlestickDetection }>>();
  for (const { asset, analysis } of analyses) {
    for (const detection of analysis.detections) {
      const key = JSON.stringify([asset, detection.interval, detection.timestamp, detection.pattern]);
      const group = groups.get(key) ?? [];
      group.push({ exchange: detection.exchange, detection });
      groups.set(key, group);
    }
  }
  const result: CandlestickDetection[] = [];
  for (const group of groups.values()) {
    for (const { detection } of group) {
      result.push({
        ...detection,
        otherExchanges: [...new Set(group.map((g) => g.exchange).filter((e) => e !== detection.exchange))],
      });
    }
  }
  return result.sort((a, b) => b.timestamp - a.timestamp || a.exchange.localeCompare(b.exchange));
}

export function formatCandlestickDetections(
  detections: readonly CandlestickDetection[],
  format: Exclude<OutputFormat, 'json'>,
): string {
  const columns = ['isoTime', 'exchange', 'symbol', 'interval', 'pattern', 'close', 'volumeRatio', 'otherExchanges'];
  const cells = detections.map((d) => [
    d.isoTime, d.exchange, d.symbol, d.interval, d.pattern, String(d.close),
    d.volumeRatio === null ? '' : String(d.volumeRatio), d.otherExchanges.join(';'),
  ]);
  if (format === 'ndjson') return detections.map((d) => JSON.stringify(d)).join('\n');
  if (format === 'csv') {
    const quote = (value: string, index: number): string => {
      let text = value;
      if (index !== 5 && index !== 6 && /^[=+@\-\t\r]/.test(text)) text = "'" + text;
      return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
    };
    return [columns.join(','), ...cells.map((row) => row.map(quote).join(','))].join('\n');
  }
  if (!cells.length) return 'No candlestick patterns found.';
  const widths = columns.map((c, i) => Math.max(c.length, ...cells.map((row) => row[i].length)));
  return [columns, ...cells].map((row) => row.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}
