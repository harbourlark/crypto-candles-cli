import type { Candle, CandleInterval, ExchangeId } from './types.js';
import { ValidationError } from './validation.js';

/** Milliseconds per candle interval, used to annualise realised volatility. */
const INTERVAL_MS: Record<CandleInterval, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

const YEAR_MS = 365 * 24 * 3_600_000;

export const DEFAULT_ATR_PERIOD = 14;

/** Summary statistics for one candle series. Percentage values are in percent (1.5 means +1.5%). */
export interface CandleStats {
  exchange: ExchangeId;
  symbol: string;
  interval: CandleInterval;
  count: number;
  firstTime: string;
  lastTime: string;
  firstOpen: number;
  lastClose: number;
  /** Change from the first candle open to the last candle close, in percent. */
  periodReturnPct: number;
  highestHigh: number;
  lowestLow: number;
  /** highestHigh minus lowestLow, in price units. */
  range: number;
  /** Range as a percentage of lowestLow. */
  rangePct: number;
  /** Largest peak-to-trough decline in closing prices, as a positive percentage. */
  maxDrawdownPct: number;
  totalVolume: number;
  averageVolume: number;
  /** Volume-weighted average of typical price (high + low + close) / 3. Falls back to the mean typical price when total volume is 0. */
  vwap: number;
  /** Sample standard deviation of close-to-close log returns, per bar. */
  realisedVolatilityPerBar: number;
  /** realisedVolatilityPerBar scaled by sqrt(bars per 365-day year) for the series interval. */
  realisedVolatilityAnnualised: number;
  bullishBars: number;
  bearishBars: number;
  flatBars: number;
}

export interface AtrResult {
  /** Requested lookback period. */
  period: number;
  /** Number of true range values the result is based on (may be lower than period for short series). */
  samples: number;
  /** Latest Average True Range in price units (Wilder smoothing). */
  atr: number;
  /** atr as a percentage of the latest close. */
  atrPct: number;
  /** ATR value after each candle, oldest first. The first entry is the high-low range of the first candle. */
  series: number[];
}

export interface ExchangeCandleSummary {
  exchange: ExchangeId;
  symbol: string;
  count: number;
  latestClose: number;
  periodReturnPct: number;
  totalVolume: number;
  averageVolume: number;
  vwap: number;
  realisedVolatilityAnnualised: number;
  /** Latest close relative to the median latest close across exchanges, in basis points. */
  deviationFromMedianBps: number;
}

export interface CrossExchangeCandleSummary {
  exchanges: ExchangeCandleSummary[];
  comparedExchanges: number;
  highestClose: { exchange: ExchangeId; close: number };
  lowestClose: { exchange: ExchangeId; close: number };
  medianClose: number;
  /** Difference between highest and lowest latest close, in price units. */
  spread: number;
  /** Spread relative to the median latest close, in basis points. */
  spreadBps: number;
  /** Sum of total volumes. Volume units differ by exchange and market (base asset on spot, contracts or base asset on perpetuals), so treat this as indicative. */
  totalVolume: number;
}

export interface MomentumRanking {
  /** Key from the input record (symbol, exchange, or any label). */
  key: string;
  rank: number;
  count: number;
  periodReturnPct: number;
  realisedVolatilityPerBar: number;
  /** periodReturnPct divided by realisedVolatilityPerBar (in percent). Null when volatility is 0. */
  volatilityAdjustedReturn: number | null;
}

export interface MomentumRankingResult {
  /** Series ordered by periodReturnPct, highest first. */
  byReturn: MomentumRanking[];
  /** Series ordered by volatilityAdjustedReturn, highest first. Series with zero volatility are listed last. */
  byVolatilityAdjustedReturn: MomentumRanking[];
}

export type CandleSeriesMap = Readonly<Record<string, readonly Candle[]>>;

function assertCandleSeries(candles: readonly Candle[], label: string): void {
  if (!Array.isArray(candles)) {
    throw new ValidationError(`${label} must be an array of candles.`);
  }
  if (candles.length === 0) {
    throw new ValidationError(`${label} must contain at least one candle.`);
  }
  candles.forEach((c, i) => {
    if (!c || typeof c !== 'object') {
      throw new ValidationError(`${label}[${i}] is not a candle.`);
    }
    for (const field of ['open', 'high', 'low', 'close', 'volume'] as const) {
      if (!Number.isFinite(c[field])) {
        throw new ValidationError(`${label}[${i}].${field} must be a finite number.`);
      }
    }
    if (c.high < c.low) {
      throw new ValidationError(`${label}[${i}] has high < low.`);
    }
  });
}

function sortByTime(candles: readonly Candle[]): Candle[] {
  return [...candles].sort((a, b) => a.timestamp - b.timestamp);
}

function pctChange(from: number, to: number): number {
  return from === 0 ? 0 : ((to - from) / from) * 100;
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length;
}

function sampleStdDev(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  const variance = values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function logReturns(candles: readonly Candle[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const prev = candles[i - 1].close;
    const curr = candles[i].close;
    if (prev > 0 && curr > 0) out.push(Math.log(curr / prev));
  }
  return out;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function typicalPrice(c: Candle): number {
  return (c.high + c.low + c.close) / 3;
}

/**
 * Compute summary statistics for one candle series: period return, high/low range,
 * maximum drawdown, volume averages, VWAP, realised volatility, and bar direction counts.
 * Candles are sorted by timestamp internally. Throws ValidationError for empty or invalid input.
 */
export function computeCandleStats(candles: readonly Candle[]): CandleStats {
  assertCandleSeries(candles, 'candles');
  const sorted = sortByTime(candles);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  let highestHigh = -Infinity;
  let lowestLow = Infinity;
  let totalVolume = 0;
  let weightedTypical = 0;
  let bullishBars = 0;
  let bearishBars = 0;
  let flatBars = 0;
  let peak = first.close;
  let maxDrawdownPct = 0;

  for (const c of sorted) {
    highestHigh = Math.max(highestHigh, c.high);
    lowestLow = Math.min(lowestLow, c.low);
    totalVolume += c.volume;
    weightedTypical += typicalPrice(c) * c.volume;
    if (c.close > c.open) bullishBars += 1;
    else if (c.close < c.open) bearishBars += 1;
    else flatBars += 1;

    peak = Math.max(peak, c.close);
    if (peak > 0) {
      maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - c.close) / peak) * 100);
    }
  }

  const vwap =
    totalVolume > 0 ? weightedTypical / totalVolume : mean(sorted.map(typicalPrice));
  const realisedVolatilityPerBar = sampleStdDev(logReturns(sorted));
  const barsPerYear = YEAR_MS / INTERVAL_MS[first.interval];

  return {
    exchange: first.exchange,
    symbol: first.symbol,
    interval: first.interval,
    count: sorted.length,
    firstTime: first.isoTime,
    lastTime: last.isoTime,
    firstOpen: first.open,
    lastClose: last.close,
    periodReturnPct: pctChange(first.open, last.close),
    highestHigh,
    lowestLow,
    range: highestHigh - lowestLow,
    rangePct: lowestLow === 0 ? 0 : ((highestHigh - lowestLow) / lowestLow) * 100,
    maxDrawdownPct,
    totalVolume,
    averageVolume: totalVolume / sorted.length,
    vwap,
    realisedVolatilityPerBar,
    realisedVolatilityAnnualised: realisedVolatilityPerBar * Math.sqrt(barsPerYear),
    bullishBars,
    bearishBars,
    flatBars,
  };
}

/** True range of candle i: max(high - low, |high - prevClose|, |low - prevClose|). The first candle uses high - low. */
export function trueRange(candle: Candle, previous?: Candle): number {
  const hl = candle.high - candle.low;
  if (!previous) return hl;
  return Math.max(hl, Math.abs(candle.high - previous.close), Math.abs(candle.low - previous.close));
}

/**
 * Average True Range with Wilder smoothing. The first ATR value is the simple average
 * of the first `period` true ranges (or all available true ranges for shorter series);
 * later values use ATR = (prevATR * (period - 1) + TR) / period.
 */
export function computeAtr(candles: readonly Candle[], period: number = DEFAULT_ATR_PERIOD): AtrResult {
  assertCandleSeries(candles, 'candles');
  if (!Number.isInteger(period) || period < 1) {
    throw new ValidationError(`period must be a positive integer, received "${String(period)}".`);
  }
  const sorted = sortByTime(candles);
  const trs = sorted.map((c, i) => trueRange(c, i > 0 ? sorted[i - 1] : undefined));
  const seedLength = Math.min(period, trs.length);

  const series: number[] = [];
  let atr = mean(trs.slice(0, seedLength));
  for (let i = 0; i < trs.length; i += 1) {
    if (i < seedLength) {
      series.push(i === seedLength - 1 ? atr : mean(trs.slice(0, i + 1)));
      continue;
    }
    atr = (atr * (period - 1) + trs[i]) / period;
    series.push(atr);
  }

  const latest = series[series.length - 1];
  const lastClose = sorted[sorted.length - 1].close;
  return {
    period,
    samples: trs.length,
    atr: latest,
    atrPct: lastClose === 0 ? 0 : (latest / lastClose) * 100,
    series,
  };
}

function nonEmptyEntries(seriesByKey: CandleSeriesMap, label: string): Array<[string, readonly Candle[]]> {
  if (!seriesByKey || typeof seriesByKey !== 'object' || Array.isArray(seriesByKey)) {
    throw new ValidationError(`${label} must be an object mapping keys to candle arrays.`);
  }
  const entries = Object.entries(seriesByKey).filter(([, candles]) => Array.isArray(candles) && candles.length > 0);
  if (entries.length === 0) {
    throw new ValidationError(`${label} must contain at least one non-empty candle series.`);
  }
  for (const [key, candles] of entries) assertCandleSeries(candles, `${label}.${key}`);
  return entries;
}

/**
 * Compare candle series for the same symbol across exchanges: latest close, period return,
 * VWAP, volatility, volume, and the spread in basis points between the highest and lowest latest close.
 * Empty series (for example exchanges that failed to respond) are skipped.
 */
export function summariseCrossExchangeCandles(
  seriesByExchange: Partial<Record<ExchangeId, readonly Candle[]>> | CandleSeriesMap,
): CrossExchangeCandleSummary {
  const entries = nonEmptyEntries(seriesByExchange as CandleSeriesMap, 'seriesByExchange');
  const stats = entries.map(([, candles]) => computeCandleStats(candles));
  const closes = stats.map((s) => s.lastClose);
  const medianClose = median(closes);

  let highest = stats[0];
  let lowest = stats[0];
  for (const s of stats) {
    if (s.lastClose > highest.lastClose) highest = s;
    if (s.lastClose < lowest.lastClose) lowest = s;
  }

  const exchanges: ExchangeCandleSummary[] = stats.map((s) => ({
    exchange: s.exchange,
    symbol: s.symbol,
    count: s.count,
    latestClose: s.lastClose,
    periodReturnPct: s.periodReturnPct,
    totalVolume: s.totalVolume,
    averageVolume: s.averageVolume,
    vwap: s.vwap,
    realisedVolatilityAnnualised: s.realisedVolatilityAnnualised,
    deviationFromMedianBps: medianClose === 0 ? 0 : ((s.lastClose - medianClose) / medianClose) * 10_000,
  }));

  const spread = highest.lastClose - lowest.lastClose;
  return {
    exchanges,
    comparedExchanges: exchanges.length,
    highestClose: { exchange: highest.exchange, close: highest.lastClose },
    lowestClose: { exchange: lowest.exchange, close: lowest.lastClose },
    medianClose,
    spread,
    spreadBps: medianClose === 0 ? 0 : (spread / medianClose) * 10_000,
    totalVolume: stats.reduce((sum, s) => sum + s.totalVolume, 0),
  };
}

/**
 * Rank candle series (keyed by symbol, exchange, or any label) by period return and by
 * volatility-adjusted return (period return divided by per-bar realised volatility in percent).
 */
export function rankCandleMomentum(seriesBySymbolOrExchange: CandleSeriesMap): MomentumRankingResult {
  const entries = nonEmptyEntries(seriesBySymbolOrExchange, 'seriesBySymbolOrExchange');
  const rows = entries.map(([key, candles]) => {
    const s = computeCandleStats(candles);
    const volPct = s.realisedVolatilityPerBar * 100;
    return {
      key,
      count: s.count,
      periodReturnPct: s.periodReturnPct,
      realisedVolatilityPerBar: s.realisedVolatilityPerBar,
      volatilityAdjustedReturn: volPct > 0 ? s.periodReturnPct / volPct : null,
    };
  });

  const byReturn = [...rows]
    .sort((a, b) => b.periodReturnPct - a.periodReturnPct || a.key.localeCompare(b.key))
    .map((row, i) => ({ ...row, rank: i + 1 }));

  const byVolatilityAdjustedReturn = [...rows]
    .sort((a, b) => {
      if (a.volatilityAdjustedReturn === null && b.volatilityAdjustedReturn === null) return a.key.localeCompare(b.key);
      if (a.volatilityAdjustedReturn === null) return 1;
      if (b.volatilityAdjustedReturn === null) return -1;
      return b.volatilityAdjustedReturn - a.volatilityAdjustedReturn || a.key.localeCompare(b.key);
    })
    .map((row, i) => ({ ...row, rank: i + 1 }));

  return { byReturn, byVolatilityAdjustedReturn };
}
