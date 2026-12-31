#!/usr/bin/env node
import { formatGrid, resolveGridOptions, simulateGrid } from './grid.js';
import type { GridAsset, GridOptions, GridSimulation } from './grid.js';
import { assertRebalanceFrequency, formatRebalancing, resolveRebalanceOptions, simulateRebalancing } from './rebalance.js';
import type { RebalanceAsset, RebalanceOptions, RebalanceSimulation } from './rebalance.js';
import { assertDcaFrequency, formatDca, resolveDcaOptions, simulateDca } from './dca.js';
import type { DcaAsset, DcaOptions, DcaSimulation } from './dca.js';
import { askClaudeAboutCandles, collectCandleQuestionContext, formatCandleQuestionResult, installClaudeCodeSkill } from './claude.js';
import type { CandleQuestionContext, CandleQuestionOptions } from './claude.js';
import { existsSync } from 'node:fs';
import { analysePortfolioRisk, resolvePortfolioRiskOptions } from './risk.js';
import type { PortfolioRiskAnalysis, PortfolioRiskAsset, PortfolioRiskOptions } from './risk.js';
import { CANDLESTICK_PATTERNS, analyseCandlestickPatterns, collectCandlestickDetections, formatCandlestickDetections, isCandlestickPattern } from './patterns.js';
import type { PatternAnalysis, PatternOptions } from './patterns.js';
import { readCandleDataset, readCandleSeries } from './sync.js';
import { BACKTEST_STRATEGIES, backtestCandles, backtestWarmup, formatBacktests, resolveBacktestOptions } from './backtest.js';
import type { BacktestOptions, BacktestStrategy } from './backtest.js';
import { realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EXCHANGES, INTERVALS, fetchCandles, formatCandles } from './index.js';
import type { Candle, CandleInterval, ExchangeId, OutputFormat } from './index.js';
import { INTERVAL_MS, fetchCandleRange, parseCandleTime } from './history.js';
import { syncCandleDataset } from './sync.js';
import type { SyncCandlesOptions } from './sync.js';
import type { CandleRangeResult } from './history.js';
import {
  computeAtr,
  computeCandleStats,
  rankCandleMomentum,
  summariseCrossExchangeCandles,
} from './analytics.js';
import type { CandleStats, CrossExchangeCandleSummary, MomentumRankingResult } from './analytics.js';
import {
  DEFAULT_TIMEOUT_MS,
  ValidationError,
  assertAssetCode,
  assertExchange,
  assertInterval,
  assertLimit,
  assertOutputFormat,
  assertTimeoutMs,
} from './validation.js';

/** Error raised for bad CLI flags or arguments. Exits with code 2. */
export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

function getPackageVersion(): string {
  try {
    const pkgPath = new URL('../package.json', import.meta.url);
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
    return parsed.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function printHelp(): void {
  console.log(`crypto-candles - Fetch historical OHLCV candlesticks across 10 crypto exchanges

Usage:
  crypto-candles --exchange <name> --symbol <base> [options]
  crypto-candles stats [options]                 Same as --stats
  crypto-candles compare [symbol] [options]      Compare one symbol across exchanges
  crypto-candles sync <directory> [options]      Create or update a multi-market dataset
  crypto-candles ask <question> [options]    Ask Claude Code about live or saved candles (see ask --help)
  crypto-candles claude-skill [directory]    Install a crypto candles skill for Claude Code
  crypto-candles dca [symbols] [options]     Simulate recurring purchases (see dca --help)
  crypto-candles rebalance [symbols] [options] Simulate portfolio rebalancing (see rebalance --help)
  crypto-candles grid [symbols] [options] Simulate grid trading (see grid --help)
  crypto-candles risk [symbols] [options]        Calculate portfolio VaR, expected shortfall and stress tests (see risk --help)
  crypto-candles patterns [symbol] [options]     Detect candlestick patterns and price levels (see patterns --help)
  crypto-candles backtest [symbol] [options]     Backtest strategies (see backtest --help)

Options:
  -e, --exchange <name>    Exchange id (default: hyperliquid)
                           Supported: ${EXCHANGES.join(', ')}
  -s, --symbol <base>      Base asset symbol, e.g. BTC, ETH, SOL (default: BTC)
  -q, --quote <quote>      Quote currency where applicable (default: USDT; USD on Coinbase/Kraken)
  -i, --interval <tf>      Candle interval: ${INTERVALS.join(', ')} (default: 1h)
  -l, --limit <n>          Number of candles to fetch, 1..500 (default: 24)
      --start <time>       Inclusive start: YYYY-MM-DD, ISO 8601, or epoch milliseconds
      --end <time>         Exclusive end, in the same formats (default: now)
      --closed-only        Exclude the currently open candle
  -f, --format <fmt>       Output format: table, csv, json, ndjson (default: table)
  -o, --out <path>         Write output to file instead of stdout
  -t, --timeout <ms>       Per-request timeout in milliseconds, 500..120000 (default: ${DEFAULT_TIMEOUT_MS})
      --stats              Print a candle analytics summary (return, range, drawdown, VWAP, volatility, ATR)
      --json               Shorthand for --format json
      --list-exchanges     Print supported exchanges and exit
  -v, --version            Print the version and exit
  -h, --help               Show this help message

compare options:
  [symbol]                 Base asset symbol (positional, or -s/--symbol). Default: BTC
      --exchanges <list>   Comma-separated exchange ids (default: all 10)
      --start <time>       Inclusive start of the comparison period
      --end <time>         Exclusive end of the comparison period
      --closed-only        Exclude the currently open candle
  -q, --quote <quote>      Quote currency where applicable
  -i, --interval <tf>      Candle interval (default: 1h)
  -l, --limit <n>          Number of candles per exchange (default: 24)
  -t, --timeout <ms>       Per-request timeout per exchange
      --json               Print the comparison as JSON instead of a table
  -o, --out <path>         Write output to file instead of stdout

Date ranges return up to 10000 candles with automatic pagination. Times without
a time zone are UTC. Use --end alone to fetch --limit candles before that time.
Flags accept both "--flag value" and "--flag=value" forms.
Invalid flags or values exit with code 2; request failures exit with code 1.

Examples:
  crypto-candles --exchange hyperliquid --symbol BTC --interval 1h --limit 24
  crypto-candles --exchange=okx --symbol=ETH --format=csv --out=eth-15m.csv
  crypto-candles --exchange binance --symbol SOL --limit 48 --stats
  crypto-candles -e okx -s BTC -i 1h --start 2026-01-01 --end 2026-02-01 -f csv -o btc.csv
  crypto-candles compare BTC --exchanges hyperliquid,binance,okx,kraken --interval 1h --limit 24
  npx crypto-candles-cli -e binance -s SOL -f ndjson --timeout 8000
`);
}

interface ParsedCliArgs {
  exchange: ExchangeId;
  symbol: string;
  quote: string;
  interval: CandleInterval;
  limit: number;
  format: OutputFormat;
  outPath?: string;
  timeoutMs: number;
  start?: number;
  end?: number;
  closedOnly: boolean;
  help: boolean;
  version: boolean;
  listExchanges: boolean;
  stats: boolean;
  json: boolean;
}

interface ParsedCompareArgs {
  symbol: string;
  quote: string;
  exchanges: ExchangeId[];
  interval: CandleInterval;
  limit: number;
  timeoutMs: number;
  start?: number;
  end?: number;
  closedOnly: boolean;
  json: boolean;
  outPath?: string;
  help: boolean;
}

const VALUE_FLAGS: Record<string, string> = {
  '-e': '--exchange',
  '--exchange': '--exchange',
  '-s': '--symbol',
  '--symbol': '--symbol',
  '-q': '--quote',
  '--quote': '--quote',
  '-i': '--interval',
  '--interval': '--interval',
  '-l': '--limit',
  '--limit': '--limit',
  '-f': '--format',
  '--format': '--format',
  '-o': '--out',
  '--out': '--out',
  '-t': '--timeout',
  '--timeout': '--timeout',
  '--start': '--start',
  '--end': '--end',
};

const COMPARE_VALUE_FLAGS: Record<string, string> = {
  '--exchanges': '--exchanges',
  '-e': '--exchanges',
  '--exchange': '--exchanges',
  '-s': '--symbol',
  '--symbol': '--symbol',
  '-q': '--quote',
  '--quote': '--quote',
  '-i': '--interval',
  '--interval': '--interval',
  '-l': '--limit',
  '--limit': '--limit',
  '-t': '--timeout',
  '--timeout': '--timeout',
  '-o': '--out',
  '--out': '--out',
  '-f': '--format',
  '--format': '--format',
  '--start': '--start',
  '--end': '--end',
};

function asUsage<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof ValidationError) throw new CliUsageError(err.message);
    throw err;
  }
}

interface TokenScan {
  values: Record<string, string>;
  booleans: Set<string>;
  positionals: string[];
}

function scanTokens(
  argv: readonly string[],
  valueFlags: Record<string, string>,
  booleanFlags: Record<string, string>,
  allowPositionals: boolean,
): TokenScan {
  const values: Record<string, string> = {};
  const booleans = new Set<string>();
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    const boolFlag = booleanFlags[token];
    if (boolFlag) {
      booleans.add(boolFlag);
      continue;
    }

    if (!token.startsWith('-') || token === '-') {
      if (allowPositionals) {
        positionals.push(token);
        continue;
      }
      throw new CliUsageError(
        `Unexpected positional argument "${token}". Run with --help for usage.`,
      );
    }

    const eqIdx = token.indexOf('=');
    const rawFlag = eqIdx === -1 ? token : token.slice(0, eqIdx);
    const flag = valueFlags[rawFlag];
    if (!flag) {
      throw new CliUsageError(`Unknown flag "${rawFlag}". Run with --help for usage.`);
    }
    if (values[flag] !== undefined) {
      throw new CliUsageError(`Flag ${flag} was provided more than once.`);
    }

    let value: string;
    if (eqIdx !== -1) {
      value = token.slice(eqIdx + 1);
      if (value === '') throw new CliUsageError(`Missing value for ${flag}`);
    } else {
      const next = argv[i + 1];
      if (next === undefined || next === '' || (next.startsWith('-') && next !== '-')) {
        throw new CliUsageError(`Missing value for ${flag}`);
      }
      value = next;
      i += 1;
    }
    values[flag] = value;
  }

  return { values, booleans, positionals };
}

const BOOLEAN_FLAGS: Record<string, string> = {
  '-h': 'help',
  '--help': 'help',
  '-v': 'version',
  '--version': 'version',
  '--list-exchanges': 'listExchanges',
  '--stats': 'stats',
  '--json': 'json',
  '--closed-only': 'closedOnly',
};

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  let args = argv;
  let statsSubcommand = false;
  if (args[0] === 'stats') {
    statsSubcommand = true;
    args = args.slice(1);
  }

  const { values, booleans } = scanTokens(args, VALUE_FLAGS, BOOLEAN_FLAGS, false);
  const json = booleans.has('json');

  return asUsage(() => {
    let format: OutputFormat = values['--format'] !== undefined ? assertOutputFormat(values['--format']) : 'table';
    if (json) {
      if (values['--format'] !== undefined && format !== 'json') {
        throw new CliUsageError(`--json cannot be combined with --format ${format}.`);
      }
      format = 'json';
    }
    return {
      exchange: values['--exchange'] !== undefined ? assertExchange(values['--exchange']) : 'hyperliquid',
      symbol: values['--symbol'] !== undefined ? assertAssetCode(values['--symbol'], 'symbol') : 'BTC',
      quote: values['--quote'] !== undefined ? assertAssetCode(values['--quote'], 'quote') : 'USDT',
      interval: assertInterval(values['--interval']),
      limit: assertLimit(values['--limit']),
      ...parseRange(values),
      closedOnly: booleans.has('closedOnly'),
      format,
      outPath: values['--out'],
      timeoutMs: assertTimeoutMs(values['--timeout']),
      help: booleans.has('help'),
      version: booleans.has('version'),
      listExchanges: booleans.has('listExchanges'),
      stats: statsSubcommand || booleans.has('stats'),
      json,
    };
  });
}

function parseRange(values: Record<string, string>): { start?: number; end?: number } {
  const start = values['--start'] !== undefined ? parseCandleTime(values['--start'], '--start') : undefined;
  const end = values['--end'] !== undefined ? parseCandleTime(values['--end'], '--end') : undefined;
  if (start !== undefined) {
    if (values['--limit'] !== undefined) {
      throw new CliUsageError('--limit cannot be combined with --start; the date range determines the number of candles.');
    }
    if (start >= (end ?? Date.now() + 1)) {
      throw new CliUsageError('--start must be before --end.');
    }
    if (start > Date.now()) {
      throw new CliUsageError('--start must not be in the future.');
    }
  }
  return { start, end };
}

function reportGaps(result: CandleRangeResult): void {
  if (result.missingCandles > 0) {
    const first = result.gaps[0];
    console.error(
      'Warning: ' + result.exchange + ' is missing ' + result.missingCandles +
      ' candle(s) in the requested range; first gap ' + first.startTime + ' to ' + first.endTime +
      '. No synthetic candles were added.',
    );
  }
}

function parseExchangeList(raw: string | undefined): ExchangeId[] {
  if (raw === undefined) return [...EXCHANGES];
  const ids = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => assertExchange(part));
  if (ids.length === 0) {
    throw new ValidationError('--exchanges must list at least one exchange.');
  }
  return [...new Set(ids)];
}

export function parseCompareArgs(argv: readonly string[]): ParsedCompareArgs {
  const { values, booleans, positionals } = scanTokens(argv, COMPARE_VALUE_FLAGS, BOOLEAN_FLAGS, true);
  if (positionals.length > 1) {
    throw new CliUsageError(`Unexpected positional argument "${positionals[1]}". Run with --help for usage.`);
  }
  if (positionals.length === 1 && values['--symbol'] !== undefined) {
    throw new CliUsageError('Provide the symbol either positionally or with --symbol, not both.');
  }

  return asUsage(() => {
    if (values['--format'] !== undefined && assertOutputFormat(values['--format']) !== 'json' && !booleans.has('json')) {
      if (values['--format'] !== 'table') {
        throw new CliUsageError('compare supports table output or JSON (--json).');
      }
    }
    const rawSymbol = positionals[0] ?? values['--symbol'];
    const json =
      booleans.has('json') ||
      (values['--format'] !== undefined && assertOutputFormat(values['--format']) === 'json');
    return {
      symbol: rawSymbol !== undefined ? assertAssetCode(rawSymbol, 'symbol') : 'BTC',
      quote: values['--quote'] !== undefined ? assertAssetCode(values['--quote'], 'quote') : 'USDT',
      exchanges: parseExchangeList(values['--exchanges']),
      interval: assertInterval(values['--interval']),
      limit: assertLimit(values['--limit']),
      ...parseRange(values),
      closedOnly: booleans.has('closedOnly'),
      timeoutMs: assertTimeoutMs(values['--timeout']),
      json,
      outPath: values['--out'],
      help: booleans.has('help'),
    };
  });
}

function fmt(n: number, digits = 4): string {
  if (!Number.isFinite(n)) return 'n/a';
  const abs = Math.abs(n);
  if (abs !== 0 && (abs >= 1e9 || abs < 1e-4)) return n.toExponential(4);
  return n.toFixed(digits);
}

function signed(n: number, digits = 4): string {
  return `${n > 0 ? '+' : ''}${fmt(n, digits)}`;
}

/** Render candle statistics and ATR as an aligned text block. */
export function formatStatsSummary(candles: readonly Candle[], atrPeriod = 14): string {
  const s: CandleStats = computeCandleStats(candles);
  const atr = computeAtr(candles, atrPeriod);
  const rows: Array<[string, string]> = [
    ['Candles', String(s.count)],
    ['Period', `${s.firstTime} to ${s.lastTime}`],
    ['First open', fmt(s.firstOpen)],
    ['Last close', fmt(s.lastClose)],
    ['Period return %', signed(s.periodReturnPct)],
    ['Highest high', fmt(s.highestHigh)],
    ['Lowest low', fmt(s.lowestLow)],
    ['Range', `${fmt(s.range)} (${fmt(s.rangePct, 2)}%)`],
    ['Max drawdown %', fmt(s.maxDrawdownPct)],
    ['Total volume', fmt(s.totalVolume)],
    ['Average volume', fmt(s.averageVolume)],
    ['VWAP (typical)', fmt(s.vwap)],
    ['Realised vol / bar', fmt(s.realisedVolatilityPerBar * 100) + '%'],
    ['Realised vol annual.', fmt(s.realisedVolatilityAnnualised * 100, 2) + '%'],
    [`ATR(${atr.period}) Wilder`, `${fmt(atr.atr)} (${fmt(atr.atrPct, 2)}%)`],
    ['Bull / bear / flat', `${s.bullishBars} / ${s.bearishBars} / ${s.flatBars}`],
  ];
  const width = Math.max(...rows.map(([k]) => k.length));
  const title = `STATS ${s.exchange} ${s.symbol} ${s.interval}`;
  return [title, '-'.repeat(Math.max(title.length, width + 24)), ...rows.map(([k, v]) => `${k.padEnd(width)}  ${v}`)].join('\n');
}

export interface CompareFailure {
  exchange: ExchangeId;
  error: string;
}

export interface CompareResult {
  symbol: string;
  interval: CandleInterval;
  limit: number;
  comparison: CrossExchangeCandleSummary;
  momentum: MomentumRankingResult;
  failures: CompareFailure[];
}

/** Render a cross-exchange comparison as a text table. */
export function formatCompareTable(result: CompareResult): string {
  const c = result.comparison;
  const header = [
    'EXCHANGE'.padEnd(12),
    'COUNT'.padStart(5),
    'LAST CLOSE'.padStart(14),
    'RETURN %'.padStart(10),
    'VS MEDIAN BPS'.padStart(14),
    'VWAP'.padStart(14),
    'ANN. VOL %'.padStart(11),
    'TOTAL VOLUME'.padStart(16),
  ].join(' | ');
  const rows = c.exchanges.map((e) =>
    [
      e.exchange.padEnd(12),
      String(e.count).padStart(5),
      fmt(e.latestClose).padStart(14),
      signed(e.periodReturnPct, 3).padStart(10),
      signed(e.deviationFromMedianBps, 2).padStart(14),
      fmt(e.vwap).padStart(14),
      fmt(e.realisedVolatilityAnnualised * 100, 2).padStart(11),
      fmt(e.totalVolume, 2).padStart(16),
    ].join(' | '),
  );
  const lines = [
    `COMPARE ${result.symbol} ${result.interval} x${result.limit} across ${c.comparedExchanges} exchange(s)`,
    header,
    '-'.repeat(header.length),
    ...rows,
    '',
    `Highest close: ${c.highestClose.exchange} ${fmt(c.highestClose.close)}   Lowest close: ${c.lowestClose.exchange} ${fmt(c.lowestClose.close)}   Median: ${fmt(c.medianClose)}`,
    `Spread: ${fmt(c.spread)} (${fmt(c.spreadBps, 2)} bps)`,
    `Momentum rank (return %): ${result.momentum.byReturn.map((m) => `${m.rank}. ${m.key} ${signed(m.periodReturnPct, 3)}%`).join('  ')}`,
  ];
  if (result.failures.length > 0) {
    lines.push('', 'Unavailable:');
    for (const f of result.failures) lines.push(`  ${f.exchange}: ${f.error}`);
  }
  return lines.join('\n');
}

function emit(output: string, outPath: string | undefined, label: string): void {
  if (outPath) {
    writeFileSync(outPath, output + '\n', 'utf8');
    console.error(`Wrote ${label} to ${outPath}`);
  } else {
    console.log(output);
  }
}

async function withAbortSignals<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const onSigint = () => controller.abort(new Error('Interrupted'));
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigint);
  try {
    return await fn(controller.signal);
  } finally {
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigint);
  }
}

async function runCompare(argv: readonly string[]): Promise<void> {
  const parsed = parseCompareArgs(argv);
  if (parsed.help) {
    printHelp();
    return;
  }

  const settled = await withAbortSignals((signal) =>
    Promise.allSettled(
      parsed.exchanges.map((exchange) =>
        parsed.start !== undefined || parsed.end !== undefined
          ? fetchCandleRange({
              exchange,
              symbol: parsed.symbol,
              quote: parsed.quote,
              interval: parsed.interval,
              start: parsed.start,
              end: parsed.end,
              ...(parsed.start === undefined ? { limit: parsed.limit } : {}),
              closedOnly: parsed.closedOnly,
              timeoutMs: parsed.timeoutMs,
              signal,
            }).then((result) => {
              reportGaps(result);
              return result.candles;
            })
          : fetchCandles({
              exchange,
              symbol: parsed.symbol,
              quote: parsed.quote,
              interval: parsed.interval,
              limit: parsed.limit,
              closedOnly: parsed.closedOnly,
              timeoutMs: parsed.timeoutMs,
              signal,
            }),
      ),
    ),
  );

  const seriesByExchange: Partial<Record<ExchangeId, Candle[]>> = {};
  const failures: CompareFailure[] = [];
  settled.forEach((outcome, i) => {
    const exchange = parsed.exchanges[i];
    if (outcome.status === 'fulfilled' && outcome.value.length > 0) {
      seriesByExchange[exchange] = outcome.value;
    } else {
      const error =
        outcome.status === 'rejected'
          ? outcome.reason instanceof Error
            ? outcome.reason.message
            : String(outcome.reason)
          : 'no candles returned';
      failures.push({ exchange, error });
    }
  });

  if (Object.keys(seriesByExchange).length === 0) {
    throw new Error(
      `No exchange returned candles for ${parsed.symbol}. ${failures.map((f) => `${f.exchange}: ${f.error}`).join('; ')}`,
    );
  }

  const compareStep = INTERVAL_MS[parsed.interval];
  const compareEnd = Math.min(parsed.end ?? Date.now() + 1, Date.now() + 1);
  const compareLimit =
    parsed.start === undefined
      ? parsed.limit
      : Math.max(
          0,
          Math.ceil(
            ((parsed.closedOnly
              ? Math.min(compareEnd, Math.floor(Date.now() / compareStep) * compareStep)
              : compareEnd) -
              Math.ceil(parsed.start / compareStep) * compareStep) /
              compareStep,
          ),
        );
  const result: CompareResult = {
    symbol: parsed.symbol.toUpperCase(),
    interval: parsed.interval,
    limit: compareLimit,
    comparison: summariseCrossExchangeCandles(seriesByExchange),
    momentum: rankCandleMomentum(seriesByExchange),
    failures,
  };

  const output = parsed.json ? JSON.stringify(result, null, 2) : formatCompareTable(result);
  emit(output, parsed.outPath, `${result.symbol} comparison across ${result.comparison.comparedExchanges} exchange(s)`);
  // The table lists failures itself; for JSON or file output, report them on stderr.
  if (failures.length > 0 && (parsed.json || parsed.outPath)) {
    for (const f of failures) console.error(`Unavailable ${f.exchange}: ${f.error}`);
  }
}

async function runFetch(argv: readonly string[]): Promise<void> {
  const parsed = parseCliArgs(argv);

  if (parsed.version) {
    console.log(getPackageVersion());
    return;
  }
  if (parsed.help) {
    printHelp();
    return;
  }
  if (parsed.listExchanges) {
    console.log(EXCHANGES.join('\n'));
    return;
  }

  const candles = await withAbortSignals(async (signal) => {
    if (parsed.start !== undefined || parsed.end !== undefined) {
      const result = await fetchCandleRange({
        exchange: parsed.exchange,
        symbol: parsed.symbol,
        quote: parsed.quote,
        interval: parsed.interval,
        start: parsed.start,
        end: parsed.end,
        ...(parsed.start === undefined ? { limit: parsed.limit } : {}),
        closedOnly: parsed.closedOnly,
        timeoutMs: parsed.timeoutMs,
        signal,
      });
      reportGaps(result);
      return result.candles;
    }
    return fetchCandles({
      exchange: parsed.exchange,
      symbol: parsed.symbol,
      quote: parsed.quote,
      interval: parsed.interval,
      limit: parsed.limit,
      closedOnly: parsed.closedOnly,
      timeoutMs: parsed.timeoutMs,
      signal,
    });
  });

  let output: string;
  if (parsed.stats && parsed.format === 'json') {
    output = JSON.stringify(
      { candles, stats: computeCandleStats(candles), atr: computeAtr(candles) },
      null,
      2,
    );
  } else {
    output = formatCandles(candles, parsed.format);
  }

  emit(
    output,
    parsed.outPath,
    `${candles.length} candles (${parsed.exchange} ${parsed.symbol} ${parsed.interval})`,
  );

  if (parsed.stats && parsed.format !== 'json') {
    const summary = formatStatsSummary(candles);
    if (parsed.outPath) {
      console.error(summary);
    } else {
      console.log('');
      console.log(summary);
    }
  }
}

const SYNC_HELP = `crypto-candles sync <directory> [options]

Create a local dataset of closed candles, or update an existing dataset.
Running the same command with only the directory resumes using its saved settings.

      --exchanges <list>   Comma-separated exchange ids, or all (default: hyperliquid)
  -e, --exchange <name>    Same as --exchanges
      --symbols <list>     Comma-separated base assets (default: BTC)
  -s, --symbol <base>      Same as --symbols
      --intervals <list>   Comma-separated intervals (default: 1h)
  -i, --interval <tf>      Same as --intervals
  -q, --quote <quote>      Quote currency where applicable
      --start <time>       Initial start; an earlier start backfills existing data
      --end <time>         Exclusive end (default: latest closed candle)
  -l, --limit <n>          Initial number of candles, 1 to 500 (default: 24)
  -f, --format <fmt>       csv, json or ndjson (default: csv)
      --repair-gaps        Retry previously recorded gaps
      --concurrency <n>    Concurrent series, 1 to 10 (default: 3)
  -t, --timeout <ms>       Per-request timeout
      --json               Print the result as JSON
  -h, --help               Show this help
`;

async function runSync(argv: readonly string[]): Promise<void> {
  const scanned = scanTokens(
    argv,
    {
      '--exchanges': '--exchanges',
      '-e': '--exchanges',
      '--exchange': '--exchanges',
      '--symbols': '--symbols',
      '-s': '--symbols',
      '--symbol': '--symbols',
      '--intervals': '--intervals',
      '-i': '--intervals',
      '--interval': '--intervals',
      '-q': '--quote',
      '--quote': '--quote',
      '--start': '--start',
      '--end': '--end',
      '-l': '--limit',
      '--limit': '--limit',
      '-f': '--format',
      '--format': '--format',
      '--concurrency': '--concurrency',
      '-t': '--timeout',
      '--timeout': '--timeout',
    },
    { '-h': 'help', '--help': 'help', '--json': 'json', '--repair-gaps': 'repairGaps' },
    true,
  );
  if (scanned.booleans.has('help')) {
    console.log(SYNC_HELP.trimEnd());
    return;
  }
  if (scanned.positionals.length !== 1) {
    throw new CliUsageError('Usage: crypto-candles sync <directory> [options]');
  }
  const v = scanned.values;
  const split = (raw: string): string[] => raw.split(',').map((s) => s.trim());
  const options = asUsage<SyncCandlesOptions>(() => {
    const result: SyncCandlesOptions = { directory: scanned.positionals[0] };
    if (v['--exchanges'] !== undefined) {
      result.exchanges = v['--exchanges'] === 'all'
        ? [...EXCHANGES]
        : split(v['--exchanges']).map(assertExchange);
    }
    if (v['--symbols'] !== undefined) result.symbols = split(v['--symbols']);
    if (v['--intervals'] !== undefined) result.intervals = split(v['--intervals']).map((s) => assertInterval(s));
    if (v['--quote'] !== undefined) result.quote = v['--quote'];
    if (v['--start'] !== undefined) result.start = parseCandleTime(v['--start'], 'start');
    if (v['--end'] !== undefined) result.end = parseCandleTime(v['--end'], 'end');
    if (v['--limit'] !== undefined) result.limit = assertLimit(v['--limit']);
    if (v['--timeout'] !== undefined) result.timeoutMs = assertTimeoutMs(v['--timeout']);
    if (v['--format'] !== undefined) {
      const f = v['--format'];
      if (f !== 'csv' && f !== 'json' && f !== 'ndjson') {
        throw new ValidationError('sync format must be csv, json or ndjson.');
      }
      result.format = f;
    }
    if (v['--concurrency'] !== undefined) {
      if (!/^[0-9]+$/.test(v['--concurrency'])) {
        throw new ValidationError('concurrency must be an integer from 1 to 10.');
      }
      result.concurrency = Number(v['--concurrency']);
    }
    result.repairGaps = scanned.booleans.has('repairGaps');
    return result;
  });
  const result = await withAbortSignals((signal) => syncCandleDataset({ ...options, signal }));
  if (scanned.booleans.has('json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log('EXCHANGE     | SYMBOL     | INTERVAL | ADDED |  TOTAL | MISSING | STATUS');
    for (const s of result.series) {
      console.log([
        s.exchange.padEnd(12),
        s.symbol.padEnd(10),
        s.interval.padEnd(8),
        String(s.added).padStart(5),
        String(s.candles).padStart(6),
        String(s.missingCandles).padStart(7),
        s.lastError === null ? 'ok' : 'failed: ' + s.lastError,
      ].join(' | '));
    }
    console.log('Dataset: ' + result.directory);
  }
  if (result.failed > 0) process.exitCode = 1;
}

const BACKTEST_HELP = `Usage: crypto-candles backtest [symbol] [options]

Simulate long-only strategies on closed candles. No API keys or orders are used.
  -e, --exchange <name>    Exchange id (default: hyperliquid)
  -s, --symbol <base>      Base asset (default: BTC)
  -q, --quote <quote>      Quote currency (default: USDT)
  -i, --interval <tf>      1m, 5m, 15m, 1h, 4h, 1d (default: 1h)
  -l, --limit <n>          Recent closed candles, 1 to 500 (default: 200)
      --start <time>       Inclusive start of a date range
      --end <time>         Exclusive end of a date range
      --strategy <name>    sma, rsi, breakout, buy-and-hold, or all (default: sma)
      --capital <n>        Initial capital in quote currency (default: 10000)
      --fast <n>           Fast moving average (default: 10)
      --slow <n>           Slow moving average or breakout lookback (default: 30)
      --rsi-period <n>     RSI period (default: 14)
      --rsi-buy <n>        RSI entry threshold (default: 30)
      --rsi-sell <n>       RSI exit threshold (default: 70)
      --cost-bps <n>       Trading cost per side in basis points (default: 0)
      --stop-loss <pct>    Stop loss percentage below entry price (default: disabled)
  -f, --format <fmt>       table, csv, json, ndjson (default: table)
      --json               Shorthand for --format json
  -o, --out <path>         Write output to file
  -t, --timeout <ms>       Per-request timeout
`;

async function runBacktest(argv: readonly string[]): Promise<void> {
  const mapping: Record<string, string> = {};
  for (const name of [
    '--exchange', '--symbol', '--quote', '--interval', '--limit', '--start', '--end',
    '--timeout', '--out', '--format', '--strategy', '--capital', '--fast', '--slow',
    '--rsi-period', '--rsi-buy', '--rsi-sell', '--cost-bps', '--stop-loss',
  ]) mapping[name] = name;
  Object.assign(mapping, {
    '-e': '--exchange', '-s': '--symbol', '-q': '--quote', '-i': '--interval',
    '-l': '--limit', '-t': '--timeout', '-o': '--out', '-f': '--format',
  });
  const scanned = scanTokens(
    argv,
    mapping,
    { '-h': 'help', '--help': 'help', '--json': 'json', '--closed-only': 'closedOnly' },
    true,
  );
  if (scanned.booleans.has('help')) {
    console.log(BACKTEST_HELP.trimEnd());
    return;
  }
  const v = scanned.values;
  if (scanned.positionals.length > 1) {
    throw new CliUsageError('Unexpected positional argument "' + scanned.positionals[1] + '".');
  }
  if (scanned.positionals.length && v['--symbol'] !== undefined) {
    throw new CliUsageError('Provide the symbol either positionally or with --symbol, not both.');
  }
  const parsed = asUsage(() => {
    const numeric = (flag: string): number | undefined => {
      const raw = v[flag];
      if (raw === undefined) return undefined;
      if (!/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(raw)) {
        throw new CliUsageError(flag + ' must be a non-negative number.');
      }
      return Number(raw);
    };
    const strategy = v['--strategy'] ?? 'sma';
    const strategies: BacktestStrategy[] =
      strategy === 'all'
        ? [...BACKTEST_STRATEGIES]
        : [strategy as BacktestStrategy];
    const common: BacktestOptions = {
      initialCapital: numeric('--capital'),
      fast: numeric('--fast'),
      slow: numeric('--slow'),
      rsiPeriod: numeric('--rsi-period'),
      rsiBuy: numeric('--rsi-buy'),
      rsiSell: numeric('--rsi-sell'),
      costBps: numeric('--cost-bps'),
      stopLoss: numeric('--stop-loss'),
    };
    for (const key of Object.keys(common) as (keyof BacktestOptions)[]) {
      if (common[key] === undefined) delete common[key];
    }
    for (const item of strategies) resolveBacktestOptions({ ...common, strategy: item });
    let format: OutputFormat = v['--format'] !== undefined ? assertOutputFormat(v['--format']) : 'table';
    if (scanned.booleans.has('json')) {
      if (v['--format'] !== undefined && format !== 'json') {
        throw new CliUsageError('--json cannot be combined with --format ' + format + '.');
      }
      format = 'json';
    }
    const range = parseRange(v);
    const limit = range.start === undefined ? assertLimit(v['--limit'] ?? 200) : undefined;
    const warmup = Math.max(...strategies.map((item) => backtestWarmup({ ...common, strategy: item })));
    if (strategy === 'all') common.minimumWarmup = warmup;
    if (limit !== undefined && limit <= warmup) {
      throw new CliUsageError('--limit must be greater than ' + warmup + ' for the selected strategy.');
    }
    return {
      exchange: assertExchange(v['--exchange'] ?? 'hyperliquid'),
      symbol: assertAssetCode(scanned.positionals[0] ?? v['--symbol'] ?? 'BTC', 'symbol'),
      quote: assertAssetCode(v['--quote'] ?? 'USDT', 'quote'),
      interval: assertInterval(v['--interval']),
      timeoutMs: assertTimeoutMs(v['--timeout']),
      range, limit, strategies, common, format, all: strategy === 'all',
    };
  });
  const data = await withAbortSignals((signal) =>
    fetchCandleRange({
      exchange: parsed.exchange,
      symbol: parsed.symbol,
      quote: parsed.quote,
      interval: parsed.interval,
      timeoutMs: parsed.timeoutMs,
      ...(parsed.range.start !== undefined ? { start: parsed.range.start } : { limit: parsed.limit }),
      end: parsed.range.end ?? Date.now(),
      closedOnly: true,
      signal,
    }),
  );
  reportGaps(data);
  const now = Date.now();
  const closed = data.candles.filter((c) => c.timestamp + INTERVAL_MS[c.interval] <= now);
  const results = parsed.strategies.map((strategy) =>
    backtestCandles(closed, { ...parsed.common, strategy }),
  );
  let output: string;
  if (parsed.format === 'json') {
    output = JSON.stringify(parsed.all ? { results } : results[0], null, 2);
  } else if (parsed.format === 'ndjson') {
    output = results.map((r) => JSON.stringify(r)).join('\n');
  } else if (parsed.format === 'csv') {
    const columns = [
      'exchange', 'symbol', 'interval', 'strategy', 'start', 'end', 'candles',
      'initialCapital', 'finalEquity', 'returnPercent', 'buyAndHoldReturnPercent',
      'maxDrawdownPercent', 'exposurePercent', 'totalCosts',
    ] as const;
    const quote = (value: string | number): string => {
      const text = String(value);
      return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
    };
    output = [
      [...columns, 'trades', 'winRatePercent'].join(','),
      ...results.map((r) =>
        [...columns.map((c) => r[c]), r.trades.length, r.winRatePercent].map(quote).join(','),
      ),
    ].join('\n');
  } else {
    output = formatBacktests(results);
  }
  emit(output, v['--out'], 'backtest');
}

const PATTERNS_HELP = `Usage: crypto-candles patterns [symbol] [options]

Detect candlestick patterns and support and resistance from closed candles.

  -s, --symbol <base>       Base asset (default: BTC, or all symbols in a saved dataset)
  -e, --exchange <name>     Exchange (default: hyperliquid)
      --exchanges <list>    Comma-separated exchanges, or all for all 10
  -q, --quote <quote>       Quote currency (default: USDT; USD on Coinbase/Kraken)
  -i, --interval <tf>       1m, 5m, 15m, 1h, 4h or 1d (default: 1h, or all saved intervals)
  -l, --limit <n>           Number of recent closed intervals, 1..500 (default: 150)
      --start <time>        Inclusive start date or time
      --end <time>          Exclusive end date or time
      --dataset <dir>       Analyse a dataset saved by crypto-candles sync, without network requests
      --pattern <list>      Comma-separated patterns (default: all)
                            ${CANDLESTICK_PATTERNS.join(', ')}
      --recent <n>          Report the latest n intervals (default: 12)
      --swing <n>           Candles on each side of a swing, 1..20 (default: 3)
      --tolerance <pct>     Percentage used to group price levels (default: 0.5)
      --levels              Show support and resistance instead of candlestick patterns
  -f, --format <fmt>        table, csv, json or ndjson (default: table)
      --json                Shorthand for --format json
  -o, --out <path>          Write output to a file
  -t, --timeout <ms>        Per-request timeout
  -h, --help                Show this help
`;

async function runPatterns(argv: readonly string[]): Promise<void> {
  const mapping: Record<string, string> = {};
  for (const name of [
    '--exchange', '--exchanges', '--symbol', '--quote', '--interval', '--limit', '--start',
    '--end', '--dataset', '--pattern', '--recent', '--swing', '--tolerance', '--timeout',
    '--out', '--format',
  ]) mapping[name] = name;
  Object.assign(mapping, {
    '-e': '--exchange', '-s': '--symbol', '-q': '--quote', '-i': '--interval',
    '-l': '--limit', '-t': '--timeout', '-o': '--out', '-f': '--format',
  });
  const scanned = scanTokens(
    argv, mapping,
    { '-h': 'help', '--help': 'help', '--json': 'json', '--levels': 'levels' },
    true,
  );
  if (scanned.booleans.has('help')) {
    console.log(PATTERNS_HELP.trimEnd());
    return;
  }
  const v = scanned.values;
  if (scanned.positionals.length > 1)
    throw new CliUsageError('Unexpected positional argument "' + scanned.positionals[1] + '".');
  if (scanned.positionals.length && v['--symbol'] !== undefined)
    throw new CliUsageError('Provide the symbol either positionally or with --symbol, not both.');
  if (v['--exchange'] !== undefined && v['--exchanges'] !== undefined)
    throw new CliUsageError('Use either --exchange or --exchanges, not both.');
  const directory = v['--dataset'];
  const showLevels = scanned.booleans.has('levels');
  if (showLevels && v['--pattern'] !== undefined)
    throw new CliUsageError('--pattern cannot be combined with --levels.');
  if (directory !== undefined) {
    for (const flag of ['--quote', '--limit', '--start', '--end', '--timeout'])
      if (v[flag] !== undefined) throw new CliUsageError(flag + ' cannot be combined with --dataset.');
  }
  const numeric = (flag: string): number | undefined => {
    const raw = v[flag];
    if (raw === undefined) return undefined;
    if (!/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(raw))
      throw new CliUsageError(flag + ' must be a non-negative number.');
    return Number(raw);
  };
  const parsed = asUsage(() => {
    const options: PatternOptions = {};
    const recent = numeric('--recent');
    const swing = numeric('--swing');
    const tolerance = numeric('--tolerance');
    if (recent !== undefined) options.recent = recent;
    if (swing !== undefined) options.swing = swing;
    if (tolerance !== undefined) options.tolerance = tolerance;
    if (v['--pattern'] !== undefined && v['--pattern'] !== 'all') {
      options.patterns = v['--pattern'].split(',').map((p) => {
        const name = p.trim();
        if (!isCandlestickPattern(name)) throw new CliUsageError('Unknown candlestick pattern "' + name + '".');
        return name;
      });
    }
    analyseCandlestickPatterns([], options);
    options.now = Date.now();
    let format: OutputFormat = assertOutputFormat(v['--format'] ?? 'table');
    if (scanned.booleans.has('json')) {
      if (v['--format'] !== undefined && format !== 'json')
        throw new CliUsageError('--json cannot be combined with --format ' + format + '.');
      format = 'json';
    }
    const exchangeRaw = v['--exchanges'] ?? v['--exchange'];
    let exchanges: ExchangeId[] | undefined;
    if (exchangeRaw !== undefined && exchangeRaw !== 'all') {
      if (exchangeRaw.split(',').some((e) => !e.trim()))
        throw new CliUsageError('Exchange list contains an empty value.');
      exchanges = parseExchangeList(exchangeRaw);
    } else if (exchangeRaw === 'all') exchanges = [...EXCHANGES];
    const rawSymbol = scanned.positionals[0] ?? v['--symbol'];
    const range = parseRange(v);
    return {
      options, format, range,
      exchanges: exchanges ?? (directory === undefined ? ['hyperliquid' as ExchangeId] : undefined),
      symbol: rawSymbol !== undefined ? assertAssetCode(rawSymbol, 'symbol') : directory === undefined ? 'BTC' : undefined,
      interval: v['--interval'] !== undefined ? assertInterval(v['--interval']) : directory === undefined ? '1h' as CandleInterval : undefined,
      quote: assertAssetCode(v['--quote'] ?? 'USDT', 'quote'),
      limit: assertLimit(v['--limit'] ?? 150),
      timeoutMs: assertTimeoutMs(v['--timeout']),
    };
  });

  interface Item {
    exchange: ExchangeId;
    asset: string;
    interval: CandleInterval;
    analysis: PatternAnalysis;
    warnings: string[];
  }
  const items: Item[] = [];
  const errors: Array<{ exchange: ExchangeId; asset: string; interval: CandleInterval; message: string }> = [];
  if (directory !== undefined) {
    const manifest = await readCandleDataset(directory);
    for (let index = 0; index < manifest.series.length; index++) {
      const series = manifest.series[index];
      if (parsed.exchanges && !parsed.exchanges.includes(series.exchange)) continue;
      if (parsed.symbol !== undefined && parsed.symbol !== series.symbol) continue;
      if (parsed.interval !== undefined && parsed.interval !== series.interval) continue;
      try {
        const candles = await readCandleSeries(directory, index);
        const analysis = analyseCandlestickPatterns(candles, parsed.options);
        const warnings: string[] = [];
        if (series.lastError) warnings.push(series.lastError);
        if (series.missingCandles) warnings.push(series.missingCandles + ' missing candle(s) in the saved dataset.');
        items.push({ exchange: series.exchange, asset: series.symbol, interval: series.interval, analysis, warnings });
      } catch (error) {
        errors.push({
          exchange: series.exchange, asset: series.symbol, interval: series.interval,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (!items.length && !errors.length) throw new ValidationError('No saved dataset series match the selected filters.');
  } else {
    await withAbortSignals(async (signal) => {
      const asset = parsed.symbol ?? 'BTC';
      const interval = parsed.interval ?? '1h';
      const results = await Promise.all((parsed.exchanges ?? []).map(async (exchange) => {
        try {
          const data = await fetchCandleRange({
            exchange, symbol: asset, quote: parsed.quote, interval,
            timeoutMs: parsed.timeoutMs,
            ...(parsed.range.start !== undefined ? { start: parsed.range.start } : { limit: parsed.limit }),
            end: parsed.range.end ?? Math.floor((parsed.options.now ?? Date.now()) / INTERVAL_MS[interval]) * INTERVAL_MS[interval],
            closedOnly: true, signal,
          });
          const analysis = analyseCandlestickPatterns(data.candles, parsed.options);
          const warnings = data.missingCandles ? [data.missingCandles + ' missing candle(s) in the requested range.'] : [];
          return { exchange, asset, interval, analysis, warnings };
        } catch (error) {
          errors.push({ exchange, asset, interval, message: error instanceof Error ? error.message : String(error) });
          return null;
        }
      }));
      if (signal.aborted) throw new Error('Interrupted');
      for (const result of results) if (result) items.push(result);
    });
  }
  for (const item of items)
    for (const warning of item.warnings)
      console.error('Warning: ' + item.exchange + ' ' + item.asset + ' ' + item.interval + ': ' + warning);
  for (const error of errors)
    console.error('Warning: ' + error.exchange + ' ' + error.asset + ' ' + error.interval + ': ' + error.message);
  if (!items.some((item) => item.analysis.closedCandles > 0)) process.exitCode = 1;
  else if (errors.length) process.exitCode = 1;

  const detections = collectCandlestickDetections(items);
  let output: string;
  if (parsed.format === 'json') {
    output = JSON.stringify(showLevels
      ? { markets: items.map(({ analysis, ...item }) => ({ ...item, lastClosedCandle: analysis.lastClosedCandle, close: analysis.close, levels: analysis.levels })), errors }
      : { markets: items, detections, errors }, null, 2);
  } else if (showLevels) {
    const rows = items.flatMap((item) => item.analysis.levels.map((level) => ({
      exchange: item.exchange, asset: item.asset, interval: item.interval, ...level,
    })));
    const columns = ['exchange', 'asset', 'interval', 'kind', 'price', 'touches', 'distancePercent', 'lastTouch'];
    const values = rows.map((r): Array<string | number> => [
      r.exchange, r.asset, r.interval, r.kind, r.price, r.touches, r.distancePercent, r.lastTouch,
    ]);
    if (parsed.format === 'ndjson') output = rows.map((r) => JSON.stringify(r)).join('\n');
    else if (parsed.format === 'csv') {
      const quote = (value: string | number): string => {
        let text = String(value);
        if (typeof value === 'string' && /^[=+@\-\t\r]/.test(text)) text = "'" + text;
        return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
      };
      output = [columns.join(','), ...values.map((r) => r.map(quote).join(','))].join('\n');
    } else {
      const table = [columns, ...values.map((r) => r.map((c, i) => typeof c === 'number' && (i === 4 || i === 6) ? String(Number(c.toPrecision(8))) : String(c)))];
      const widths = columns.map((_, i) => Math.max(...table.map((r) => r[i].length)));
      output = rows.length ? table.map((r) => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()).join('\n') : 'No support or resistance levels found.';
    }
  } else output = formatCandlestickDetections(detections, parsed.format);
  emit(output, v['--out'], showLevels ? 'price levels' : 'candlestick patterns');
}

const RISK_HELP = "Usage: crypto-candles risk [symbols] [options]\n\nCalculate portfolio value at risk, expected shortfall and stress scenarios.\n\n  -s, --symbol <list>       Comma-separated base assets (default: BTC,ETH,SOL, or all saved symbols)\n  -e, --exchange <name>     Exchange (default: hyperliquid)\n      --exchanges <list>    Comma-separated exchanges, or all for all 10\n  -q, --quote <quote>       Quote currency (default: USDT; USD on Coinbase/Kraken)\n  -i, --interval <tf>       1m, 5m, 15m, 1h, 4h or 1d (default: 1h, or all saved intervals)\n  -l, --limit <n>           Number of recent closed intervals, 21..500 (default: 168)\n      --start <time>        Inclusive start date or time\n      --end <time>          Exclusive end date or time\n      --dataset <dir>       Analyse a dataset saved by crypto-candles sync, without network requests\n      --weights <list>      Comma-separated relative weights; negative values are short positions\n      --capital <n>         Starting portfolio value (default: 10000)\n      --confidence <n>      0.9, 0.95, 0.975 or 0.99 (default: 0.95)\n      --horizon <n>         Holding period in candles, 1..30 (default: 1)\n  -f, --format <fmt>        table, csv, json or ndjson (default: table)\n      --json                Shorthand for --format json\n  -o, --out <path>          Write output to a file\n  -t, --timeout <ms>        Per-request timeout\n  -h, --help                Show this help";

async function runRisk(argv: readonly string[]): Promise<void> {
  const mapping: Record<string, string> = {};
  for (const name of [
    '--exchange', '--exchanges', '--symbol', '--quote', '--interval', '--limit', '--start',
    '--end', '--dataset', '--weights', '--capital', '--confidence', '--horizon', '--timeout',
    '--out', '--format',
  ]) mapping[name] = name;
  Object.assign(mapping, {
    '-e': '--exchange', '-s': '--symbol', '-q': '--quote', '-i': '--interval',
    '-l': '--limit', '-t': '--timeout', '-o': '--out', '-f': '--format',
  });
  // Allow short positions when the first weight is negative.
  const tokens = [...argv];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i] === '--weights' && /^-\d/.test(tokens[i + 1])) {
      tokens.splice(i, 2, '--weights=' + tokens[i + 1]);
    }
  }
  const scanned = scanTokens(tokens, mapping, {
    '-h': 'help', '--help': 'help', '--json': 'json',
  }, true);
  if (scanned.booleans.has('help')) {
    console.log(RISK_HELP);
    return;
  }
  const v = scanned.values;
  if (scanned.positionals.length > 1)
    throw new CliUsageError('Unexpected positional argument "' + scanned.positionals[1] + '".');
  if (scanned.positionals.length && v['--symbol'] !== undefined)
    throw new CliUsageError('Provide the symbols either positionally or with --symbol, not both.');
  if (v['--exchange'] !== undefined && v['--exchanges'] !== undefined)
    throw new CliUsageError('Use either --exchange or --exchanges, not both.');
  const directory = v['--dataset'];
  if (directory !== undefined) {
    for (const flag of ['--quote', '--limit', '--start', '--end', '--timeout'])
      if (v[flag] !== undefined)
        throw new CliUsageError(flag + ' cannot be combined with --dataset.');
  }
  const number = (flag: string): number | undefined => {
    const raw = v[flag];
    if (raw === undefined) return undefined;
    if (!raw.trim() || !Number.isFinite(Number(raw)))
      throw new CliUsageError(flag + ' must be a finite number.');
    return Number(raw);
  };

  const manifest = directory === undefined ? undefined : await readCandleDataset(directory);
  const parsed = asUsage(() => {
    const rawSymbol = scanned.positionals[0] ?? v['--symbol'] ??
      (manifest ? [...new Set(manifest.series
        .filter(series => {
          const ex = v['--exchanges'] ?? v['--exchange'];
          return (!ex || ex === 'all' || ex.split(',').map(x => x.trim()).includes(series.exchange)) &&
            (!v['--interval'] || series.interval === v['--interval']);
        })
        .map(series => series.symbol))].join(',') : 'BTC,ETH,SOL');
    const symbols = rawSymbol.split(',').map(x => assertAssetCode(x.trim(), 'symbol'));
    if (!symbols.length || symbols.length > 12)
      throw new CliUsageError('Choose between 1 and 12 portfolio assets.');
    if (new Set(symbols).size !== symbols.length)
      throw new CliUsageError('Portfolio assets must be unique.');

    let weights: number[] | undefined;
    if (v['--weights'] !== undefined) {
      weights = v['--weights'].split(',').map(x => {
        if (!x.trim() || !Number.isFinite(Number(x)))
          throw new CliUsageError('--weights must contain comma-separated finite numbers.');
        return Number(x);
      });
      if (weights.length !== symbols.length)
        throw new CliUsageError('--weights must contain one weight for each asset.');
      const gross = weights.reduce((sum, w) => sum + Math.abs(w), 0);
      if (!Number.isFinite(gross) || gross === 0)
        throw new CliUsageError('--weights must have a positive finite absolute sum.');
    }
    const options: PortfolioRiskOptions = { now: Date.now() };
    const capital = number('--capital');
    const confidence = number('--confidence');
    const horizon = number('--horizon');
    if (capital !== undefined) options.capital = capital;
    if (confidence !== undefined) {
      if (confidence !== 0.9 && confidence !== 0.95 && confidence !== 0.975 && confidence !== 0.99)
        throw new CliUsageError('--confidence must be 0.9, 0.95, 0.975 or 0.99.');
      options.confidence = confidence;
    }
    if (horizon !== undefined) options.horizon = horizon;
    resolvePortfolioRiskOptions(options);

    let format: OutputFormat = assertOutputFormat(v['--format'] ?? 'table');
    if (scanned.booleans.has('json')) {
      if (v['--format'] !== undefined && format !== 'json')
        throw new CliUsageError('--json cannot be combined with --format ' + format + '.');
      format = 'json';
    }
    const exchangeRaw = v['--exchanges'] ?? v['--exchange'];
    let exchanges: ExchangeId[] | undefined;
    if (exchangeRaw !== undefined && exchangeRaw !== 'all') {
      if (exchangeRaw.split(',').some(e => !e.trim()))
        throw new CliUsageError('Exchange list contains an empty value.');
      exchanges = parseExchangeList(exchangeRaw);
    } else if (exchangeRaw === 'all') exchanges = [...EXCHANGES];

    const limit = assertLimit(v['--limit'] ?? 168);
    const range = parseRange(v);
    const h = options.horizon ?? 1;
    if (directory === undefined && range.start === undefined &&
        limit - 1 < (h === 1 ? 20 : Math.max(20, h + 9)))
      throw new CliUsageError('--limit is too small for the selected holding period.');
    return {
      symbols, weights, options, format, range, limit,
      exchanges: exchanges ?? (directory === undefined ? ['hyperliquid' as ExchangeId] : undefined),
      interval: v['--interval'] !== undefined ? assertInterval(v['--interval']) :
        directory === undefined ? '1h' as CandleInterval : undefined,
      quote: assertAssetCode(v['--quote'] ?? 'USDT', 'quote'),
      timeoutMs: assertTimeoutMs(v['--timeout']),
    };
  });

  const portfolios: PortfolioRiskAnalysis[] = [];
  const errors: Array<{ exchange: ExchangeId; interval: CandleInterval; message: string }> = [];
  const warn = (message: string) => console.error('Warning: ' + message);
  const assetInput = (symbol: string, candles: readonly Candle[], i: number): PortfolioRiskAsset => ({
    symbol, candles,
    ...(parsed.weights ? { weight: parsed.weights[i] } : {}),
  });

  if (manifest && directory !== undefined) {
    const selected = manifest.series.filter(series =>
      (!parsed.exchanges || parsed.exchanges.includes(series.exchange)) &&
      (!parsed.interval || parsed.interval === series.interval) &&
      parsed.symbols.includes(series.symbol));
    const groups = new Map<string, { exchange: ExchangeId; interval: CandleInterval }>();
    for (const series of selected)
      groups.set(series.exchange + ':' + series.interval, {
        exchange: series.exchange, interval: series.interval,
      });
    if (!groups.size)
      throw new ValidationError('No saved dataset series match the selected filters.');
    for (const { exchange, interval } of groups.values()) {
      try {
        const input: PortfolioRiskAsset[] = [];
        for (let i = 0; i < parsed.symbols.length; i++) {
          const symbol = parsed.symbols[i];
          const indices = manifest.series.flatMap((series, index) =>
            series.exchange === exchange && series.interval === interval && series.symbol === symbol
              ? [index] : []);
          if (indices.length !== 1)
            throw new ValidationError('Expected one saved series for ' + symbol + ', found ' + indices.length + '.');
          const series = manifest.series[indices[0]];
          if (series.lastError) warn(exchange + ' ' + symbol + ': ' + series.lastError);
          if (series.missingCandles) warn(exchange + ' ' + symbol + ': ' + series.missingCandles + ' missing candle(s).');
          input.push(assetInput(symbol, await readCandleSeries(directory, indices[0]), i));
        }
        portfolios.push(analysePortfolioRisk(input, parsed.options));
      } catch (error) {
        errors.push({ exchange, interval, message: error instanceof Error ? error.message : String(error) });
      }
    }
  } else {
    await withAbortSignals(async signal => {
      const interval = parsed.interval ?? '1h';
      const end = parsed.range.end ??
        Math.floor((parsed.options.now ?? Date.now()) / INTERVAL_MS[interval]) * INTERVAL_MS[interval];
      const results = await Promise.all((parsed.exchanges ?? []).map(async exchange => {
        try {
          const input = await Promise.all(parsed.symbols.map(async (symbol, i) => {
            const data = await fetchCandleRange({
              exchange, symbol, quote: parsed.quote, interval,
              timeoutMs: parsed.timeoutMs,
              ...(parsed.range.start !== undefined
                ? { start: parsed.range.start }
                : { limit: parsed.limit }),
              end, closedOnly: true, signal,
            });
            if (data.missingCandles)
              warn(exchange + ' ' + symbol + ': ' + data.missingCandles + ' missing candle(s).');
            return assetInput(symbol, data.candles, i);
          }));
          return analysePortfolioRisk(input, parsed.options);
        } catch (error) {
          errors.push({ exchange, interval, message: error instanceof Error ? error.message : String(error) });
          return null;
        }
      }));
      if (signal.aborted) throw new Error('Interrupted');
      for (const result of results) if (result) portfolios.push(result);
    });
  }

  for (const error of errors)
    warn(error.exchange + ' ' + error.interval + ': ' + error.message);
  for (const p of portfolios)
    if (p.missingIntervals)
      warn(p.exchange + ' ' + p.interval + ': ' + p.missingIntervals + ' gaps in aligned candles; returns across gaps were skipped.');
  if (!portfolios.length || errors.length) process.exitCode = 1;

  type Row = Record<string, string | number | null>;
  const rows: Row[] = portfolios.map(p => ({
    exchange: p.exchange,
    interval: p.interval,
    to: p.to,
    capital: p.capital,
    confidence: p.confidence,
    horizon: p.horizon,
    observations: p.observations,
    historicalVaR: p.historicalVaR,
    historicalExpectedShortfall: p.historicalExpectedShortfall,
    parametricVaR: p.parametricVaR,
    parametricExpectedShortfall: p.parametricExpectedShortfall,
    annualisedVolatilityPercent: p.annualisedVolatilityPercent,
    maxDrawdownPercent: p.maxDrawdownPercent,
  }));
  let output: string;
  if (parsed.format === 'json') output = JSON.stringify({ portfolios, errors }, null, 2);
  else if (parsed.format === 'ndjson')
    output = portfolios.map(p => JSON.stringify(p)).join('\n');
  else {
    const columns = [
      'exchange', 'interval', 'to', 'capital', 'confidence', 'horizon', 'observations',
      'historicalVaR', 'historicalExpectedShortfall', 'parametricVaR',
      'parametricExpectedShortfall', 'annualisedVolatilityPercent', 'maxDrawdownPercent',
    ];
    if (parsed.format === 'csv') {
      const quote = (value: string | number | null): string => {
        if (value === null) return '';
        const text = String(value);
        return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
      };
      output = [columns.join(','), ...rows.map(r => columns.map(c => quote(r[c])).join(','))].join('\n');
    } else {
      const shown = [
        ['exchange', 'Exchange'], ['interval', 'Interval'],
        ['historicalVaR', 'VaR'], ['historicalExpectedShortfall', 'Expected shortfall'],
        ['parametricVaR', 'Normal VaR'], ['annualisedVolatilityPercent', 'Volatility %'],
        ['maxDrawdownPercent', 'Max drawdown %'],
      ];
      const table = [
        shown.map(c => c[1]),
        ...rows.map(r => shown.map(([key]) => {
          const value = r[key];
          return typeof value === 'number' ? value.toFixed(2) : String(value ?? '');
        })),
      ];
      const widths = shown.map((_, i) => Math.max(...table.map(r => r[i].length)));
      output = rows.length
        ? table.map(r => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()).join('\n')
        : 'No portfolio risk results.';
    }
  }
  emit(output, v['--out'], 'portfolio risk');
}


const ASK_HELP = [
  'Usage: crypto-candles ask <question> [options]',
  '       crypto-candles claude-skill [directory]',
  '',
  'Ask Claude Code a question about live or saved crypto candles. Requires Claude Code and sign-in.',
  '',
  '  -s, --symbol <list>      Comma-separated base assets (default: BTC, or all saved symbols)',
  '  -e, --exchange <name>    Exchange (default: hyperliquid)',
  '      --exchanges <list>   Comma-separated exchanges, or all for all 10',
  '  -q, --quote <quote>      Quote currency (default: USDT; USD on Coinbase/Kraken)',
  '  -i, --interval <tf>      1m, 5m, 15m, 1h, 4h or 1d (default: 1h, or all saved intervals)',
  '  -l, --limit <n>          Number of recent closed intervals, 1..500 (default: 168)',
  '      --dataset <dir>      Read a dataset saved by crypto-candles sync',
  '      --prompt-only        Print the prepared market context as JSON without calling Claude',
  '  -f, --format <fmt>       text or json (default: text)',
  '      --json               Shorthand for --format json',
  '  -o, --out <path>         Write output to a new file',
  '  -t, --timeout <ms>       Per-request exchange timeout',
  '  -h, --help               Show this help',
].join('\n');

async function runAsk(argv: readonly string[]): Promise<void> {
  const mapping: Record<string, string> = {};
  for (const name of [
    '--exchange', '--exchanges', '--symbol', '--quote', '--interval', '--limit',
    '--dataset', '--timeout', '--out', '--format',
  ]) mapping[name] = name;
  Object.assign(mapping, {
    '-e': '--exchange', '-s': '--symbol', '-q': '--quote', '-i': '--interval',
    '-l': '--limit', '-t': '--timeout', '-o': '--out', '-f': '--format',
  });
  const scanned = scanTokens(argv, mapping, {
    '-h': 'help', '--help': 'help', '--json': 'json', '--prompt-only': 'prompt-only',
  }, true);
  if (scanned.booleans.has('help')) {
    console.log(ASK_HELP);
    return;
  }
  const v = scanned.values;
  if (scanned.positionals.length !== 1)
    throw new CliUsageError('Provide one quoted question. Run crypto-candles ask --help.');
  if (v['--exchange'] !== undefined && v['--exchanges'] !== undefined)
    throw new CliUsageError('Use either --exchange or --exchanges, not both.');
  const options: CandleQuestionOptions = { question: scanned.positionals[0] };
  const ex = v['--exchanges'] ?? v['--exchange'];
  if (ex !== undefined) options.exchanges = ex === 'all'
    ? [...EXCHANGES]
    : ex.split(',').map(e => asUsage(() => assertExchange(e)));
  if (v['--symbol'] !== undefined)
    options.symbols = v['--symbol'].split(',').map(s => asUsage(() => assertAssetCode(s.trim(), 'symbol')));
  if (v['--interval'] !== undefined) options.interval = asUsage(() => assertInterval(v['--interval']));
  if (v['--limit'] !== undefined) options.limit = asUsage(() => assertLimit(v['--limit']));
  if (v['--timeout'] !== undefined) options.timeoutMs = asUsage(() => assertTimeoutMs(v['--timeout']));
  if (v['--quote'] !== undefined) options.quote = asUsage(() => assertAssetCode(v['--quote'], 'quote'));
  if (v['--dataset'] !== undefined) options.dataset = v['--dataset'];
  const promptOnly = scanned.booleans.has('prompt-only');
  const format = v['--format'] ?? (scanned.booleans.has('json') || promptOnly ? 'json' : 'text');
  if (!['text', 'json'].includes(format))
    throw new CliUsageError('--format must be text or json for ask.');
  if (scanned.booleans.has('json') && format !== 'json')
    throw new CliUsageError('--json cannot be combined with --format ' + format + '.');
  if (promptOnly && format !== 'json')
    throw new CliUsageError('--prompt-only outputs JSON.');
  const out = v['--out'];
  if (out !== undefined && existsSync(out))
    throw new CliUsageError('Output file already exists: ' + out);

  let context: CandleQuestionContext;
  try {
    context = await collectCandleQuestionContext(options);
  } catch (error) {
    if (error instanceof ValidationError) throw new CliUsageError(error.message);
    throw error;
  }
  let content: string;
  if (promptOnly) content = JSON.stringify(context, null, 2) + '\n';
  else {
    const result = await askClaudeAboutCandles(context);
    content = format === 'json'
      ? JSON.stringify(result, null, 2) + '\n'
      : formatCandleQuestionResult(result);
  }
  if (out !== undefined) writeFileSync(out, content, { flag: 'wx' });
  else process.stdout.write(content);
  for (const e of context.errors)
    console.error('Warning: ' + e.exchange + ' ' + e.symbol + ': ' + e.message);
  if (context.errors.length) process.exitCode = 1;
}

async function runClaudeSkill(argv: readonly string[]): Promise<void> {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    console.log('Usage: crypto-candles claude-skill [directory]\n\nCreate .claude/skills/crypto-candles/SKILL.md without overwriting an existing skill.');
    return;
  }
  if (argv.length > 1 || argv.some(a => a.startsWith('-')))
    throw new CliUsageError('Usage: crypto-candles claude-skill [directory]');
  console.log('Created ' + await installClaudeCodeSkill(argv[0] ?? '.'));
}

const DCA_HELP = [
  'Usage: crypto-candles dca [symbols] [options]',
  '',
  'Simulate recurring crypto purchases using live or saved closed candles. No orders are placed.',
  '',
  '  -s, --symbol <list>      Comma-separated base assets (default: BTC, or all saved symbols)',
  '  -e, --exchange <name>    Exchange (default: hyperliquid)',
  '      --exchanges <list>   Comma-separated exchanges, or all for all 10',
  '  -q, --quote <quote>      Quote currency (default: USDT; USD on Coinbase/Kraken)',
  '  -i, --interval <tf>      1m, 5m, 15m, 1h, 4h or 1d (default: 1d, or all saved intervals)',
  '  -l, --limit <n>          Number of recent closed intervals, 1..500 (default: 90)',
  '      --start <time>       Inclusive start of the live data range',
  '      --end <time>         Exclusive end of the live data range',
  '      --dataset <dir>      Read a dataset saved by crypto-candles sync',
  '      --frequency <f>      every, daily, weekly or monthly (UTC; default: daily)',
  '      --amount <n>         Total purchase amount per cycle on each exchange (default: 100)',
  '      --weights <list>     Positive asset weights (default: equal)',
  '      --budget <n>         Maximum spending on each exchange (default: 10000)',
  '  -f, --format <fmt>       table, csv, json or ndjson (default: table)',
  '      --json               Shorthand for --format json',
  '  -o, --out <path>         Write output to a new file',
  '  -t, --timeout <ms>       Per-request exchange timeout',
  '  -h, --help               Show this help',
].join('\n');

async function runDca(argv: readonly string[]): Promise<void> {
  const mapping: Record<string, string> = {};
  for (const name of [
    '--exchange', '--exchanges', '--symbol', '--quote', '--interval', '--limit', '--start',
    '--end', '--dataset', '--weights', '--amount', '--budget', '--frequency', '--timeout',
    '--out', '--format',
  ]) mapping[name] = name;
  Object.assign(mapping, {
    '-e': '--exchange', '-s': '--symbol', '-q': '--quote', '-i': '--interval',
    '-l': '--limit', '-t': '--timeout', '-o': '--out', '-f': '--format',
  });
  // Let validation report non-positive numeric amounts consistently.
  const tokens = [...argv];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (['--amount', '--budget', '--weights'].includes(tokens[i]) && /^-\d/.test(tokens[i + 1]))
      tokens.splice(i, 2, tokens[i] + '=' + tokens[i + 1]);
  }
  const scanned = scanTokens(tokens, mapping, {
    '-h': 'help', '--help': 'help', '--json': 'json',
  }, true);
  if (scanned.booleans.has('help')) {
    console.log(DCA_HELP);
    return;
  }
  const v = scanned.values;
  if (scanned.positionals.length > 1)
    throw new CliUsageError('Unexpected positional argument "' + scanned.positionals[1] + '".');
  if (scanned.positionals.length && v['--symbol'] !== undefined)
    throw new CliUsageError('Provide the symbols either positionally or with --symbol, not both.');
  if (v['--exchange'] !== undefined && v['--exchanges'] !== undefined)
    throw new CliUsageError('Use either --exchange or --exchanges, not both.');
  const directory = v['--dataset'];
  if (directory !== undefined) {
    for (const flag of ['--quote', '--limit', '--start', '--end', '--timeout'])
      if (v[flag] !== undefined)
        throw new CliUsageError(flag + ' cannot be combined with --dataset.');
  }
  if (v['--out'] !== undefined && existsSync(v['--out']))
    throw new CliUsageError('Output file already exists: ' + v['--out']);

  const manifest = directory === undefined ? undefined : await readCandleDataset(directory);
  const parsed = asUsage(() => {
    const ex = v['--exchanges'] ?? v['--exchange'];
    let exchanges: ExchangeId[] | undefined;
    if (ex === 'all') exchanges = [...EXCHANGES];
    else if (ex !== undefined) {
      if (ex.split(',').some(e => !e.trim()))
        throw new CliUsageError('Exchange list contains an empty value.');
      exchanges = parseExchangeList(ex);
    } else if (directory === undefined) exchanges = ['hyperliquid'];
    const now = Date.now();
    const options: DcaOptions = { now };
    options.frequency = assertDcaFrequency(v['--frequency'] ??
      (v['--interval'] && v['--interval'] !== '1d' ? 'every' : 'daily'));
    for (const [flag, key] of [['--amount', 'amount'], ['--budget', 'budget']] as const) {
      if (v[flag] !== undefined) {
        const raw = v[flag];
        if (!raw.trim() || !Number.isFinite(Number(raw)))
          throw new CliUsageError(flag + ' must be a finite number.');
        options[key] = Number(raw);
      }
    }
    resolveDcaOptions(options);
    const interval = v['--interval'] !== undefined ? assertInterval(v['--interval']) :
      directory === undefined ? '1d' as CandleInterval : undefined;
    const rawSymbol = scanned.positionals[0] ?? v['--symbol'] ??
      (manifest ? [...new Set(manifest.series
        .filter(s => (!exchanges || exchanges.includes(s.exchange)) && (!interval || s.interval === interval))
        .map(s => s.symbol))].join(',') : 'BTC');
    const symbols = rawSymbol.split(',').map(x => assertAssetCode(x.trim(), 'symbol'));
    if (!symbols.length || symbols.length > 12)
      throw new CliUsageError('Choose between 1 and 12 DCA assets.');
    if (new Set(symbols).size !== symbols.length)
      throw new CliUsageError('DCA assets must be unique.');
    let weights: number[] | undefined;
    if (v['--weights'] !== undefined) {
      weights = v['--weights'].split(',').map(x => {
        const n = Number(x);
        if (!x.trim() || !Number.isFinite(n) || n <= 0)
          throw new CliUsageError('--weights must contain positive finite numbers.');
        return n;
      });
      if (weights.length !== symbols.length)
        throw new CliUsageError('--weights must contain one weight for each asset.');
      if (!Number.isFinite(weights.reduce((a, b) => a + b, 0)))
        throw new CliUsageError('--weights are too large.');
    }
    let format: OutputFormat = assertOutputFormat(v['--format'] ?? 'table');
    if (scanned.booleans.has('json')) {
      if (v['--format'] !== undefined && format !== 'json')
        throw new CliUsageError('--json cannot be combined with --format ' + format + '.');
      format = 'json';
    }
    return {
      exchanges, interval, symbols, weights, options, format,
      limit: assertLimit(v['--limit'] ?? 90),
      range: parseRange(v),
      quote: assertAssetCode(v['--quote'] ?? 'USDT', 'quote'),
      timeoutMs: assertTimeoutMs(v['--timeout']),
    };
  });

  const simulations: DcaSimulation[] = [];
  const errors: Array<{ exchange: ExchangeId; interval: CandleInterval; message: string }> = [];
  const warn = (message: string) => console.error('Warning: ' + message);
  const asset = (symbol: string, candles: readonly Candle[], i: number): DcaAsset => ({
    symbol, candles, ...(parsed.weights ? { weight: parsed.weights[i] } : {}),
  });

  if (manifest && directory !== undefined) {
    const selected = manifest.series.filter(s =>
      (!parsed.exchanges || parsed.exchanges.includes(s.exchange)) &&
      (!parsed.interval || parsed.interval === s.interval) &&
      parsed.symbols.includes(s.symbol));
    const groups = new Map<string, { exchange: ExchangeId; interval: CandleInterval }>();
    for (const s of selected)
      groups.set(s.exchange + ':' + s.interval, { exchange: s.exchange, interval: s.interval });
    if (!groups.size)
      throw new CliUsageError('No saved dataset series match the selected filters.');
    for (const { exchange, interval } of groups.values()) {
      try {
        const input: DcaAsset[] = [];
        for (let i = 0; i < parsed.symbols.length; i++) {
          const symbol = parsed.symbols[i];
          const indices = manifest.series.flatMap((s, index) =>
            s.exchange === exchange && s.interval === interval && s.symbol === symbol ? [index] : []);
          if (indices.length !== 1)
            throw new ValidationError('Expected one saved series for ' + symbol + ', found ' + indices.length + '.');
          const s = manifest.series[indices[0]];
          if (s.lastError) warn(exchange + ' ' + symbol + ': ' + s.lastError);
          if (s.missingCandles) warn(exchange + ' ' + symbol + ': ' + s.missingCandles + ' missing candle(s).');
          input.push(asset(symbol, await readCandleSeries(directory, indices[0]), i));
        }
        simulations.push(simulateDca(input, { ...parsed.options, frequency: v['--frequency'] !== undefined
          ? parsed.options.frequency : interval === '1d' ? 'daily' : 'every' }));
      } catch (error) {
        errors.push({ exchange, interval, message: error instanceof Error ? error.message : String(error) });
      }
    }
  } else {
    await withAbortSignals(async signal => {
      const interval = parsed.interval ?? '1d';
      const end = parsed.range.end ??
        Math.floor((parsed.options.now ?? Date.now()) / INTERVAL_MS[interval]) * INTERVAL_MS[interval];
      const results = await Promise.all((parsed.exchanges ?? []).map(async exchange => {
        try {
          const input = await Promise.all(parsed.symbols.map(async (symbol, i) => {
            const data = await fetchCandleRange({
              exchange, symbol, quote: parsed.quote, interval,
              timeoutMs: parsed.timeoutMs,
              ...(parsed.range.start !== undefined ? { start: parsed.range.start } : { limit: parsed.limit }),
              end, closedOnly: true, signal,
            });
            if (data.missingCandles)
              warn(exchange + ' ' + symbol + ': ' + data.missingCandles + ' missing candle(s).');
            return asset(symbol, data.candles, i);
          }));
          return simulateDca(input, parsed.options);
        } catch (error) {
          errors.push({ exchange, interval, message: error instanceof Error ? error.message : String(error) });
          return null;
        }
      }));
      if (signal.aborted) throw new Error('Interrupted');
      for (const result of results) if (result) simulations.push(result);
    });
  }
  for (const error of errors) warn(error.exchange + ' ' + error.interval + ': ' + error.message);
  for (const s of simulations) {
    const missing = s.skipped.filter(x => x.reason === 'missing candles').length;
    if (missing) warn(s.exchange + ' ' + s.interval + ': skipped ' + missing + ' cycle(s) because candles were missing.');
  }
  if (!simulations.length || errors.length) process.exitCode = 1;
  const output = formatDca(simulations, parsed.format, errors);
  if (v['--out'] !== undefined) writeFileSync(v['--out'], output + '\n', { flag: 'wx' });
  else console.log(output);
}

const REBALANCE_HELP = [
  "Usage: crypto-candles rebalance [symbols] [options]",
  "",
  "Simulate portfolio rebalancing and calculate final adjustments using live or saved closed candles.",
  "No orders are placed.",
  "",
  "  -s, --symbol <list>      Comma-separated base assets (default: BTC,ETH, or all saved symbols)",
  "  -e, --exchange <name>    Exchange (default: hyperliquid)",
  "      --exchanges <list>   Comma-separated exchanges, or all for all 10",
  "  -q, --quote <quote>      Quote currency (default: USDT; USD on Coinbase/Kraken)",
  "  -i, --interval <tf>      1m, 5m, 15m, 1h, 4h or 1d (default: 1d, or all saved intervals)",
  "  -l, --limit <n>          Number of recent closed intervals, 1..500 (default: 90)",
  "      --start <time>       Inclusive start of the live data range",
  "      --end <time>         Exclusive end of the live data range",
  "      --dataset <dir>      Read a dataset saved by crypto-candles sync",
  "      --frequency <f>      every, daily, weekly, monthly or threshold (UTC; default: weekly)",
  "      --weights <list>     Positive asset weights (default: equal)",
  "      --budget <n>         Initial capital on each exchange (default: 10000)",
  "      --threshold <n>      Minimum drift in percentage points, 0..100 (default: 0; threshold mode: 5)",
  "      --cash-percent <n>   Percentage reserved as cash, at least 0 and less than 100 (default: 0)",
  "  -f, --format <fmt>       table, csv, json or ndjson (default: table)",
  "      --json               Shorthand for --format json",
  "  -o, --out <path>         Write output to a new file",
  "  -t, --timeout <ms>       Per-request exchange timeout",
  "  -h, --help               Show this help",
].join('\n');

async function runRebalance(argv: readonly string[]): Promise<void> {
  const mapping: Record<string, string> = {};
  for (const name of [
    '--exchange', '--exchanges', '--symbol', '--quote', '--interval', '--limit', '--start',
    '--end', '--dataset', '--weights', '--threshold', '--cash-percent', '--budget', '--frequency', '--timeout',
    '--out', '--format',
  ]) mapping[name] = name;
  Object.assign(mapping, {
    '-e': '--exchange', '-s': '--symbol', '-q': '--quote', '-i': '--interval',
    '-l': '--limit', '-t': '--timeout', '-o': '--out', '-f': '--format',
  });
  // Let validation report non-positive numeric amounts consistently.
  const tokens = [...argv];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (['--threshold', '--cash-percent', '--budget', '--weights'].includes(tokens[i]) && /^-\d/.test(tokens[i + 1]))
      tokens.splice(i, 2, tokens[i] + '=' + tokens[i + 1]);
  }
  const scanned = scanTokens(tokens, mapping, {
    '-h': 'help', '--help': 'help', '--json': 'json',
  }, true);
  if (scanned.booleans.has('help')) {
    console.log(REBALANCE_HELP);
    return;
  }
  const v = scanned.values;
  if (scanned.positionals.length > 1)
    throw new CliUsageError('Unexpected positional argument "' + scanned.positionals[1] + '".');
  if (scanned.positionals.length && v['--symbol'] !== undefined)
    throw new CliUsageError('Provide the symbols either positionally or with --symbol, not both.');
  if (v['--exchange'] !== undefined && v['--exchanges'] !== undefined)
    throw new CliUsageError('Use either --exchange or --exchanges, not both.');
  const directory = v['--dataset'];
  if (directory !== undefined) {
    for (const flag of ['--quote', '--limit', '--start', '--end', '--timeout'])
      if (v[flag] !== undefined)
        throw new CliUsageError(flag + ' cannot be combined with --dataset.');
  }
  if (v['--out'] !== undefined && existsSync(v['--out']))
    throw new CliUsageError('Output file already exists: ' + v['--out']);

  const manifest = directory === undefined ? undefined : await readCandleDataset(directory);
  const parsed = asUsage(() => {
    const ex = v['--exchanges'] ?? v['--exchange'];
    let exchanges: ExchangeId[] | undefined;
    if (ex === 'all') exchanges = [...EXCHANGES];
    else if (ex !== undefined) {
      if (ex.split(',').some(e => !e.trim()))
        throw new CliUsageError('Exchange list contains an empty value.');
      exchanges = parseExchangeList(ex);
    } else if (directory === undefined) exchanges = ['hyperliquid'];
    const now = Date.now();
    const options: RebalanceOptions = { now };
    options.frequency = assertRebalanceFrequency(v['--frequency'] ?? 'weekly');
    for (const [flag, key] of [['--threshold', 'threshold'], ['--cash-percent', 'cashPercent'], ['--budget', 'budget']] as const) {
      if (v[flag] !== undefined) {
        const raw = v[flag];
        if (!raw.trim() || !Number.isFinite(Number(raw)))
          throw new CliUsageError(flag + ' must be a finite number.');
        options[key] = Number(raw);
      }
    }
    resolveRebalanceOptions(options);
    const interval = v['--interval'] !== undefined ? assertInterval(v['--interval']) :
      directory === undefined ? '1d' as CandleInterval : undefined;
    const rawSymbol = scanned.positionals[0] ?? v['--symbol'] ??
      (manifest ? [...new Set(manifest.series
        .filter(s => (!exchanges || exchanges.includes(s.exchange)) && (!interval || s.interval === interval))
        .map(s => s.symbol))].join(',') : 'BTC,ETH');
    const symbols = rawSymbol.split(',').map(x => assertAssetCode(x.trim(), 'symbol'));
    if (!symbols.length || symbols.length > 12)
      throw new CliUsageError('Choose between 1 and 12 rebalancing assets.');
    if (new Set(symbols).size !== symbols.length)
      throw new CliUsageError('rebalancing assets must be unique.');
    let weights: number[] | undefined;
    if (v['--weights'] !== undefined) {
      weights = v['--weights'].split(',').map(x => {
        const n = Number(x);
        if (!x.trim() || !Number.isFinite(n) || n <= 0)
          throw new CliUsageError('--weights must contain positive finite numbers.');
        return n;
      });
      if (weights.length !== symbols.length)
        throw new CliUsageError('--weights must contain one weight for each asset.');
      if (!Number.isFinite(weights.reduce((a, b) => a + b, 0)))
        throw new CliUsageError('--weights are too large.');
    }
    let format: OutputFormat = assertOutputFormat(v['--format'] ?? 'table');
    if (scanned.booleans.has('json')) {
      if (v['--format'] !== undefined && format !== 'json')
        throw new CliUsageError('--json cannot be combined with --format ' + format + '.');
      format = 'json';
    }
    return {
      exchanges, interval, symbols, weights, options, format,
      limit: assertLimit(v['--limit'] ?? 90),
      range: parseRange(v),
      quote: assertAssetCode(v['--quote'] ?? 'USDT', 'quote'),
      timeoutMs: assertTimeoutMs(v['--timeout']),
    };
  });

  const simulations: RebalanceSimulation[] = [];
  const errors: Array<{ exchange: ExchangeId; interval: CandleInterval; message: string }> = [];
  const warn = (message: string) => console.error('Warning: ' + message);
  const asset = (symbol: string, candles: readonly Candle[], i: number): RebalanceAsset => ({
    symbol, candles, ...(parsed.weights ? { weight: parsed.weights[i] } : {}),
  });

  if (manifest && directory !== undefined) {
    const selected = manifest.series.filter(s =>
      (!parsed.exchanges || parsed.exchanges.includes(s.exchange)) &&
      (!parsed.interval || parsed.interval === s.interval) &&
      parsed.symbols.includes(s.symbol));
    const groups = new Map<string, { exchange: ExchangeId; interval: CandleInterval }>();
    for (const s of selected)
      groups.set(s.exchange + ':' + s.interval, { exchange: s.exchange, interval: s.interval });
    if (!groups.size)
      throw new CliUsageError('No saved dataset series match the selected filters.');
    for (const { exchange, interval } of groups.values()) {
      try {
        const input: RebalanceAsset[] = [];
        for (let i = 0; i < parsed.symbols.length; i++) {
          const symbol = parsed.symbols[i];
          const indices = manifest.series.flatMap((s, index) =>
            s.exchange === exchange && s.interval === interval && s.symbol === symbol ? [index] : []);
          if (indices.length !== 1)
            throw new ValidationError('Expected one saved series for ' + symbol + ', found ' + indices.length + '.');
          const s = manifest.series[indices[0]];
          if (s.lastError) warn(exchange + ' ' + symbol + ': ' + s.lastError);
          if (s.missingCandles) warn(exchange + ' ' + symbol + ': ' + s.missingCandles + ' missing candle(s).');
          input.push(asset(symbol, await readCandleSeries(directory, indices[0]), i));
        }
        simulations.push(simulateRebalancing(input, parsed.options));
      } catch (error) {
        errors.push({ exchange, interval, message: error instanceof Error ? error.message : String(error) });
      }
    }
  } else {
    await withAbortSignals(async signal => {
      const interval = parsed.interval ?? '1d';
      const end = parsed.range.end ??
        Math.floor((parsed.options.now ?? Date.now()) / INTERVAL_MS[interval]) * INTERVAL_MS[interval];
      const results = await Promise.all((parsed.exchanges ?? []).map(async exchange => {
        try {
          const input = await Promise.all(parsed.symbols.map(async (symbol, i) => {
            const data = await fetchCandleRange({
              exchange, symbol, quote: parsed.quote, interval,
              timeoutMs: parsed.timeoutMs,
              ...(parsed.range.start !== undefined ? { start: parsed.range.start } : { limit: parsed.limit }),
              end, closedOnly: true, signal,
            });
            if (data.missingCandles)
              warn(exchange + ' ' + symbol + ': ' + data.missingCandles + ' missing candle(s).');
            return asset(symbol, data.candles, i);
          }));
          return simulateRebalancing(input, parsed.options);
        } catch (error) {
          errors.push({ exchange, interval, message: error instanceof Error ? error.message : String(error) });
          return null;
        }
      }));
      if (signal.aborted) throw new Error('Interrupted');
      for (const result of results) if (result) simulations.push(result);
    });
  }
  for (const error of errors) warn(error.exchange + ' ' + error.interval + ': ' + error.message);
  for (const s of simulations) {
    if (s.missingIntervals) warn(s.exchange + ' ' + s.interval + ': skipped ' + s.missingIntervals + ' interval(s) because candles were missing.');
  }
  if (!simulations.length || errors.length) process.exitCode = 1;
  const output = formatRebalancing(simulations, parsed.format, errors);
  if (v['--out'] !== undefined) writeFileSync(v['--out'], output + '\n', { flag: 'wx' });
  else console.log(output);
}

const GRID_HELP = [
  "Usage: crypto-candles grid [symbols] [options]",
  "",
  "Simulate grid trading using live or saved closed candles.",
  "No orders are placed.",
  "",
  "  -s, --symbol <list>      Comma-separated base assets (default: BTC,ETH, or all saved symbols)",
  "  -e, --exchange <name>    Exchange (default: hyperliquid)",
  "      --exchanges <list>   Comma-separated exchanges, or all for all 10",
  "  -q, --quote <quote>      Quote currency (default: USDT; USD on Coinbase/Kraken)",
  "  -i, --interval <tf>      1m, 5m, 15m, 1h, 4h or 1d (default: 1d, or all saved intervals)",
  "  -l, --limit <n>          Number of recent closed intervals, 1..500 (default: 90)",
  "      --start <time>       Inclusive start of the live data range",
  "      --end <time>         Exclusive end of the live data range",
  "      --dataset <dir>      Read a dataset saved by crypto-candles sync",
  "      --budget <n>         Total capital on each exchange, split equally between assets (default: 10000)",
  "      --range <n>          Percentage below and above the starting price, 0.1..90 (default: 10)",
  "      --intervals <n>      Number of grid intervals, 2..100 (default: 10)",
  "      --spacing <s>        arithmetic or geometric (default: arithmetic)",
  "      --path <p>           down or up: which candle extreme to process first (default: down)",
  "      --outside <mode>     hold or reset when a candle closes outside the grid (default: hold)",
  "  -f, --format <fmt>       table, csv, json or ndjson (default: table)",
  "      --json               Shorthand for --format json",
  "  -o, --out <path>         Write output to a new file",
  "  -t, --timeout <ms>       Per-request exchange timeout",
  "  -h, --help               Show this help",
].join('\n');

async function runGrid(argv: readonly string[]): Promise<void> {
  const mapping: Record<string, string> = {};
  for (const name of [
    '--exchange', '--exchanges', '--symbol', '--quote', '--interval', '--limit', '--start',
    '--end', '--dataset', '--budget', '--range', '--intervals', '--spacing', '--path', '--outside', '--timeout',
    '--out', '--format',
  ]) mapping[name] = name;
  Object.assign(mapping, {
    '-e': '--exchange', '-s': '--symbol', '-q': '--quote', '-i': '--interval',
    '-l': '--limit', '-t': '--timeout', '-o': '--out', '-f': '--format',
  });
  // Let validation report non-positive numeric amounts consistently.
  const tokens = [...argv];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (['--budget', '--range', '--intervals'].includes(tokens[i]) && /^-\d/.test(tokens[i + 1]))
      tokens.splice(i, 2, tokens[i] + '=' + tokens[i + 1]);
  }
  const scanned = scanTokens(tokens, mapping, {
    '-h': 'help', '--help': 'help', '--json': 'json',
  }, true);
  if (scanned.booleans.has('help')) {
    console.log(GRID_HELP);
    return;
  }
  const v = scanned.values;
  if (scanned.positionals.length > 1)
    throw new CliUsageError('Unexpected positional argument "' + scanned.positionals[1] + '".');
  if (scanned.positionals.length && v['--symbol'] !== undefined)
    throw new CliUsageError('Provide the symbols either positionally or with --symbol, not both.');
  if (v['--exchange'] !== undefined && v['--exchanges'] !== undefined)
    throw new CliUsageError('Use either --exchange or --exchanges, not both.');
  const directory = v['--dataset'];
  if (directory !== undefined) {
    for (const flag of ['--quote', '--limit', '--start', '--end', '--timeout'])
      if (v[flag] !== undefined)
        throw new CliUsageError(flag + ' cannot be combined with --dataset.');
  }
  if (v['--out'] !== undefined && existsSync(v['--out']))
    throw new CliUsageError('Output file already exists: ' + v['--out']);

  const manifest = directory === undefined ? undefined : await readCandleDataset(directory);
  const parsed = asUsage(() => {
    const ex = v['--exchanges'] ?? v['--exchange'];
    let exchanges: ExchangeId[] | undefined;
    if (ex === 'all') exchanges = [...EXCHANGES];
    else if (ex !== undefined) {
      if (ex.split(',').some(e => !e.trim()))
        throw new CliUsageError('Exchange list contains an empty value.');
      exchanges = parseExchangeList(ex);
    } else if (directory === undefined) exchanges = ['hyperliquid'];
    const now = Date.now();
    const options: GridOptions = { now };
    for (const key of ['budget', 'range', 'intervals'] as const) {
      const flag = '--' + key;
      if (v[flag] !== undefined) {
        const raw = v[flag];
        if (!raw.trim() || !Number.isFinite(Number(raw)))
          throw new CliUsageError(flag + ' must be a finite number.');
        options[key] = Number(raw);
      }
    }
    if (v['--spacing'] !== undefined) {
      const value = v['--spacing'];
      if (value !== 'arithmetic' && value !== 'geometric')
        throw new CliUsageError('--spacing must be arithmetic or geometric.');
      options.spacing = value;
    }
    if (v['--path'] !== undefined) {
      const value = v['--path'];
      if (value !== 'down' && value !== 'up')
        throw new CliUsageError('--path must be down or up.');
      options.path = value;
    }
    if (v['--outside'] !== undefined) {
      const value = v['--outside'];
      if (value !== 'hold' && value !== 'reset')
        throw new CliUsageError('--outside must be hold or reset.');
      options.outside = value;
    }
    resolveGridOptions(options);
    const interval = v['--interval'] !== undefined ? assertInterval(v['--interval']) :
      directory === undefined ? '1d' as CandleInterval : undefined;
    const rawSymbol = scanned.positionals[0] ?? v['--symbol'] ??
      (manifest ? [...new Set(manifest.series
        .filter(s => (!exchanges || exchanges.includes(s.exchange)) && (!interval || s.interval === interval))
        .map(s => s.symbol))].join(',') : 'BTC,ETH');
    const symbols = rawSymbol.split(',').map(x => assertAssetCode(x.trim(), 'symbol'));
    if (!symbols.length || symbols.length > 12)
      throw new CliUsageError('Choose between 1 and 12 grid assets.');
    if (new Set(symbols).size !== symbols.length)
      throw new CliUsageError('grid assets must be unique.');
    let format: OutputFormat = assertOutputFormat(v['--format'] ?? 'table');
    if (scanned.booleans.has('json')) {
      if (v['--format'] !== undefined && format !== 'json')
        throw new CliUsageError('--json cannot be combined with --format ' + format + '.');
      format = 'json';
    }
    return {
      exchanges, interval, symbols, options, format,
      limit: assertLimit(v['--limit'] ?? 90),
      range: parseRange(v),
      quote: assertAssetCode(v['--quote'] ?? 'USDT', 'quote'),
      timeoutMs: assertTimeoutMs(v['--timeout']),
    };
  });

  const simulations: GridSimulation[] = [];
  const errors: Array<{ exchange: ExchangeId; interval: CandleInterval; message: string }> = [];
  const warn = (message: string) => console.error('Warning: ' + message);
  const asset = (symbol: string, candles: readonly Candle[], _i: number): GridAsset => ({ symbol, candles });

  if (manifest && directory !== undefined) {
    const selected = manifest.series.filter(s =>
      (!parsed.exchanges || parsed.exchanges.includes(s.exchange)) &&
      (!parsed.interval || parsed.interval === s.interval) &&
      parsed.symbols.includes(s.symbol));
    const groups = new Map<string, { exchange: ExchangeId; interval: CandleInterval }>();
    for (const s of selected)
      groups.set(s.exchange + ':' + s.interval, { exchange: s.exchange, interval: s.interval });
    if (!groups.size)
      throw new CliUsageError('No saved dataset series match the selected filters.');
    for (const { exchange, interval } of groups.values()) {
      try {
        const input: GridAsset[] = [];
        for (let i = 0; i < parsed.symbols.length; i++) {
          const symbol = parsed.symbols[i];
          const indices = manifest.series.flatMap((s, index) =>
            s.exchange === exchange && s.interval === interval && s.symbol === symbol ? [index] : []);
          if (indices.length !== 1)
            throw new ValidationError('Expected one saved series for ' + symbol + ', found ' + indices.length + '.');
          const s = manifest.series[indices[0]];
          if (s.lastError) warn(exchange + ' ' + symbol + ': ' + s.lastError);
          if (s.missingCandles) warn(exchange + ' ' + symbol + ': ' + s.missingCandles + ' missing candle(s).');
          input.push(asset(symbol, await readCandleSeries(directory, indices[0]), i));
        }
        simulations.push(simulateGrid(input, parsed.options));
      } catch (error) {
        errors.push({ exchange, interval, message: error instanceof Error ? error.message : String(error) });
      }
    }
  } else {
    await withAbortSignals(async signal => {
      const interval = parsed.interval ?? '1d';
      const end = parsed.range.end ??
        Math.floor((parsed.options.now ?? Date.now()) / INTERVAL_MS[interval]) * INTERVAL_MS[interval];
      const results = await Promise.all((parsed.exchanges ?? []).map(async exchange => {
        try {
          const input = await Promise.all(parsed.symbols.map(async (symbol, i) => {
            const data = await fetchCandleRange({
              exchange, symbol, quote: parsed.quote, interval,
              timeoutMs: parsed.timeoutMs,
              ...(parsed.range.start !== undefined ? { start: parsed.range.start } : { limit: parsed.limit }),
              end, closedOnly: true, signal,
            });
            if (data.missingCandles)
              warn(exchange + ' ' + symbol + ': ' + data.missingCandles + ' missing candle(s).');
            return asset(symbol, data.candles, i);
          }));
          return simulateGrid(input, parsed.options);
        } catch (error) {
          errors.push({ exchange, interval, message: error instanceof Error ? error.message : String(error) });
          return null;
        }
      }));
      if (signal.aborted) throw new Error('Interrupted');
      for (const result of results) if (result) simulations.push(result);
    });
  }
  for (const error of errors) warn(error.exchange + ' ' + error.interval + ': ' + error.message);
  for (const s of simulations) {
    if (s.missingIntervals) warn(s.exchange + ' ' + s.interval + ': skipped ' + s.missingIntervals + ' interval(s) because candles were missing.');
  }
  if (!simulations.length || errors.length) process.exitCode = 1;
  const output = formatGrid(simulations, parsed.format, errors);
  if (v['--out'] !== undefined) writeFileSync(v['--out'], output + '\n', { flag: 'wx' });
  else console.log(output);
}

export async function runCli(argv: readonly string[]): Promise<void> {
  if (argv[0] === 'ask') {
    await runAsk(argv.slice(1));
    return;
  }
  if (argv[0] === 'claude-skill') {
    await runClaudeSkill(argv.slice(1));
    return;
  }
  if (argv[0] === 'rebalance') {
    await runRebalance(argv.slice(1));
    return;
  }
  if (argv[0] === 'grid') {
    await runGrid(argv.slice(1));
    return;
  }
  if (argv[0] === 'dca') {
    await runDca(argv.slice(1));
    return;
  }
  if (argv[0] === 'risk') {
    await runRisk(argv.slice(1));
    return;
  }
  if (argv[0] === 'patterns') {
    await runPatterns(argv.slice(1));
    return;
  }
  if (argv[0] === 'backtest') {
    await runBacktest(argv.slice(1));
    return;
  }
  if (argv[0] === 'sync') {
    await runSync(argv.slice(1));
    return;
  }
  if (argv[0] === 'compare') {
    await runCompare(argv.slice(1));
    return;
  }
  await runFetch(argv);
}

function isDirectEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectEntry()) {
  runCli(process.argv.slice(2)).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exit(err instanceof CliUsageError || err instanceof ValidationError ? 2 : 1);
  });
}
