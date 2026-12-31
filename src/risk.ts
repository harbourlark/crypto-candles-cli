
import { INTERVAL_MS } from './history.js';
import type { Candle, CandleInterval } from './types.js';
import { ValidationError, assertInterval } from './validation.js';

export type RiskConfidence = 0.9 | 0.95 | 0.975 | 0.99;

export interface PortfolioRiskAsset {
  symbol: string;
  candles: readonly Candle[];
  weight?: number;
}

export interface PortfolioRiskOptions {
  capital?: number;
  confidence?: RiskConfidence;
  horizon?: number;
  now?: number;
}

const criticalValues: Record<RiskConfidence, number> = {
  0.9: 1.281551565545,
  0.95: 1.644853626951,
  0.975: 1.95996398454,
  0.99: 2.326347874041,
};

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function covariance(a: readonly number[], b: readonly number[]): number {
  const ma = mean(a), mb = mean(b);
  return a.reduce((sum, value, i) => sum + (value - ma) * (b[i] - mb), 0) / (a.length - 1);
}

export function resolvePortfolioRiskOptions(options: PortfolioRiskOptions = {}) {
  const capital = options.capital ?? 10_000;
  const confidence = options.confidence ?? 0.95;
  const horizon = options.horizon ?? 1;
  const now = options.now ?? Date.now();
  if (!Number.isFinite(capital) || capital <= 0)
    throw new ValidationError('capital must be a positive finite number.');
  if (!Object.prototype.hasOwnProperty.call(criticalValues, confidence))
    throw new ValidationError('confidence must be 0.9, 0.95, 0.975 or 0.99.');
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 30)
    throw new ValidationError('horizon must be an integer between 1 and 30.');
  if (!Number.isFinite(now)) throw new ValidationError('now must be a finite timestamp.');
  return { capital, confidence, horizon, now };
}

function tails(losses: readonly number[], confidence: number) {
  const sorted = [...losses].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(confidence * sorted.length - 1e-10)));
  const mass = (1 - confidence) * sorted.length;
  let remaining = mass;
  let total = 0;
  for (let i = sorted.length - 1; i >= 0 && remaining > 1e-10; i--) {
    const used = Math.min(1, remaining);
    total += sorted[i] * used;
    remaining -= used;
  }
  return { valueAtRisk: sorted[rank - 1], expectedShortfall: total / mass };
}

export function analysePortfolioRisk(
  assets: readonly PortfolioRiskAsset[],
  options: PortfolioRiskOptions = {},
) {
  const { capital, confidence, horizon, now } = resolvePortfolioRiskOptions(options);
  if (!assets.length || assets.length > 12)
    throw new ValidationError('Choose between 1 and 12 portfolio assets.');
  if (new Set(assets.map(a => a.symbol)).size !== assets.length)
    throw new ValidationError('Portfolio assets must be unique.');
  const weighted = assets.filter(a => a.weight !== undefined).length;
  if (weighted !== 0 && weighted !== assets.length)
    throw new ValidationError('Provide weights for every asset or for none.');
  const rawWeights = assets.map(a => a.weight ?? 1);
  if (rawWeights.some(w => !Number.isFinite(w)))
    throw new ValidationError('Portfolio weights must be finite numbers.');
  const gross = rawWeights.reduce((sum, w) => sum + Math.abs(w), 0);
  if (!Number.isFinite(gross) || gross === 0)
    throw new ValidationError('Portfolio weights must have a positive finite absolute sum.');
  const weights = rawWeights.map(w => w / gross);

  let exchange = assets[0].candles[0]?.exchange;
  let interval: CandleInterval | undefined;
  for (const asset of assets) {
    for (const c of asset.candles) {
      exchange ??= c.exchange;
      interval ??= c.interval;
    }
  }
  if (!interval || !exchange)
    throw new ValidationError('No portfolio candles available.');
  assertInterval(interval);
  const step = INTERVAL_MS[interval];

  const maps = assets.map(asset => {
    const map = new Map<number, number>();
    for (const c of asset.candles) {
      if (c.exchange !== exchange || c.interval !== interval)
        throw new ValidationError('Portfolio candles must use one exchange and one interval.');
      if (!Number.isFinite(c.timestamp) || !Number.isFinite(c.close) || c.close <= 0)
        throw new ValidationError('Invalid closing price or timestamp for ' + asset.symbol + '.');
      if (map.has(c.timestamp))
        throw new ValidationError('Duplicate candle timestamp for ' + asset.symbol + '.');
      if (c.timestamp + step <= now) map.set(c.timestamp, c.close);
    }
    return map;
  });
  const times = [...maps[0].keys()].filter(t => maps.every(m => m.has(t))).sort((a, b) => a - b);
  const common = new Set(times);

  function periods(length: number) {
    const result: Array<{ start: number; end: number; returns: number[]; portfolio: number }> = [];
    for (const end of times) {
      const start = end - length * step;
      let contiguous = true;
      for (let t = start; t <= end; t += step) {
        if (!common.has(t)) { contiguous = false; break; }
      }
      if (!contiguous) continue;
      const returns = maps.map(m => m.get(end)! / m.get(start)! - 1);
      result.push({
        start, end, returns,
        portfolio: returns.reduce((sum, r, i) => sum + r * weights[i], 0),
      });
    }
    return result;
  }

  const single = periods(1);
  const holding = horizon === 1 ? single : periods(horizon);
  if (single.length < 20 || holding.length < (horizon === 1 ? 20 : 10))
    throw new ValidationError(
      'Insufficient aligned closed candles: ' + single.length +
      ' single-interval returns and ' + holding.length + ' holding-period returns.',
    );

  const losses = holding.map(p => -p.portfolio);
  const historical = tails(losses, confidence);
  const portfolio = holding.map(p => p.portfolio);
  const mu = mean(portfolio);
  const sigma = Math.sqrt(Math.max(0, covariance(portfolio, portfolio)));
  const z = criticalValues[confidence];
  const density = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);

  const columns = assets.map((_, i) => single.map(p => p.returns[i]));
  const marginal = columns.map(a =>
    columns.reduce((sum, b, j) => sum + covariance(a, b) * weights[j], 0),
  );
  const variance = Math.max(0, marginal.reduce((sum, m, i) => sum + m * weights[i], 0));
  const annual = Math.sqrt(365 * 86_400_000 / step);

  let peak = capital;
  let maxDrawdown = 0;
  for (const t of times) {
    const change = maps.reduce((sum, m, i) =>
      sum + weights[i] * (m.get(t)! / m.get(times[0])! - 1), 0);
    const value = capital * (1 + change);
    peak = Math.max(peak, value);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - value) / peak);
  }

  const worst = holding.reduce((a, b) => b.portfolio < a.portfolio ? b : a);
  const scenario = (name: string, shocks: readonly number[]) => {
    const change = shocks.reduce((sum, shock, i) => sum + shock * weights[i], 0);
    return { name, pnl: capital * change, portfolioValue: capital * (1 + change), changePercent: change * 100 };
  };
  const stress = [
    ...[-0.5, -0.2, -0.1, 0.1, 0.2, 0.5].map(shock =>
      scenario('All assets ' + (shock > 0 ? '+' : '') + shock * 100 + '%', assets.map(() => shock))),
    ...assets.map((a, i) =>
      scenario(a.symbol + ' falls 30%, other assets unchanged', assets.map((_, j) => i === j ? -0.3 : 0))),
    scenario('Worst observed period', worst.returns),
  ];

  let missing = 0;
  for (let t = times[0]; t <= times[times.length - 1]; t += step)
    if (!common.has(t)) missing++;

  return {
    exchange,
    interval,
    from: new Date(times[0] + step).toISOString(),
    to: new Date(times[times.length - 1] + step).toISOString(),
    capital,
    confidence,
    horizon,
    observations: holding.length,
    missingIntervals: missing,
    historicalVaR: historical.valueAtRisk * capital,
    historicalExpectedShortfall: historical.expectedShortfall * capital,
    parametricVaR: (-mu + z * sigma) * capital,
    parametricExpectedShortfall: (-mu + sigma * density / (1 - confidence)) * capital,
    annualisedVolatilityPercent: Math.sqrt(variance) * annual * 100,
    maxDrawdownPercent: maxDrawdown * 100,
    assets: assets.map((a, i) => ({
      symbol: a.symbol,
      weight: weights[i],
      positionValue: weights[i] * capital,
      annualisedVolatilityPercent: Math.sqrt(Math.max(0, covariance(columns[i], columns[i]))) * annual * 100,
      riskSharePercent: variance > 1e-24 ? weights[i] * marginal[i] / variance * 100 : null,
    })),
    stress,
  };
}

export type PortfolioRiskAnalysis = ReturnType<typeof analysePortfolioRisk>;
