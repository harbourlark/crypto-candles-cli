export { EXCHANGES, INTERVALS } from './types.js';
export type { Candle, CandleInterval, ExchangeId, FetchCandlesOptions, OutputFormat } from './types.js';
export { fetchCandles, withTimeoutAndSignal } from './exchanges.js';
export { formatCandles } from './format.js';
export { resetExchangeClients } from './clients.js';
export {
  DEFAULT_LIMIT,
  DEFAULT_TIMEOUT_MS,
  MAX_LIMIT,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  OUTPUT_FORMATS,
  ValidationError,
  assertAssetCode,
  assertExchange,
  assertInterval,
  assertLimit,
  assertOutputFormat,
  assertTimeoutMs,
  isCandleInterval,
  isExchangeId,
  isOutputFormat,
} from './validation.js';
export {
  DEFAULT_ATR_PERIOD,
  computeAtr,
  computeCandleStats,
  rankCandleMomentum,
  summariseCrossExchangeCandles,
  trueRange,
} from './analytics.js';
export type {
  AtrResult,
  CandleSeriesMap,
  CandleStats,
  CrossExchangeCandleSummary,
  ExchangeCandleSummary,
  MomentumRanking,
  MomentumRankingResult,
} from './analytics.js';

export {
  INTERVAL_MS,
  MAX_RANGE_CANDLES,
  aggregateCandles,
  fetchCandleRange,
  parseCandleTime,
} from './history.js';
export type {
  CandleGap,
  CandleRangeResult,
  CandleTime,
  FetchCandleRangeOptions,
} from './history.js';

export {
  DATASET_FORMATS,
  readCandleDataset,
  readCandleSeries,
  syncCandleDataset,
} from './sync.js';
export type {
  DatasetFormat,
  DatasetManifest,
  DatasetSeries,
  SyncCandlesOptions,
  SyncCandlesResult,
} from './sync.js';

export {
  BACKTEST_STRATEGIES,
  backtestCandles,
  backtestWarmup,
  formatBacktests,
  resolveBacktestOptions,
} from './backtest.js';
export type {
  BacktestEquityPoint,
  BacktestOptions,
  BacktestResult,
  BacktestStrategy,
  BacktestTrade,
} from './backtest.js';

export {
  CANDLESTICK_PATTERNS,
  analyseCandlestickPatterns,
  collectCandlestickDetections,
  formatCandlestickDetections,
  isCandlestickPattern,
} from './patterns.js';
export type {
  CandlestickDetection,
  CandlestickPattern,
  PatternAnalysis,
  PatternOptions,
  PriceLevel,
} from './patterns.js';

export { analysePortfolioRisk, resolvePortfolioRiskOptions } from './risk.js';
export type { PortfolioRiskAnalysis, PortfolioRiskAsset, PortfolioRiskOptions, RiskConfidence } from './risk.js';

export { askClaudeAboutCandles, buildCandleQuestionPrompt, collectCandleQuestionContext, formatCandleQuestionResult, installClaudeCodeSkill, parseCandleQuestionAnswer } from './claude.js';
export type { CandleQuestionContext, CandleQuestionFinding, CandleQuestionOptions, CandleQuestionResult, QuestionMarket } from './claude.js';

export { DCA_FREQUENCIES, assertDcaFrequency, formatDca, resolveDcaOptions, simulateDca } from './dca.js';
export type { DcaAsset, DcaFrequency, DcaOptions, DcaSimulation } from './dca.js';

export { REBALANCE_FREQUENCIES, assertRebalanceFrequency, formatRebalancing, resolveRebalanceOptions, simulateRebalancing } from './rebalance.js';
export type { RebalanceAsset, RebalanceFrequency, RebalanceOptions, RebalanceSimulation, RebalanceTrade } from './rebalance.js';

export { formatGrid, resolveGridOptions, simulateGrid } from './grid.js';
export type { GridAsset, GridOptions, GridSimulation, GridTrade } from './grid.js';
