#!/usr/bin/env node
import { realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EXCHANGES, INTERVALS, fetchCandles, formatCandles } from './index.js';
import type { CandleInterval, ExchangeId, OutputFormat } from './index.js';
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

Options:
  -e, --exchange <name>    Exchange id (default: hyperliquid)
                           Supported: ${EXCHANGES.join(', ')}
  -s, --symbol <base>      Base asset symbol, e.g. BTC, ETH, SOL (default: BTC)
  -q, --quote <quote>      Quote currency where applicable (default: USDT; USD on Coinbase/Kraken)
  -i, --interval <tf>      Candle interval: ${INTERVALS.join(', ')} (default: 1h)
  -l, --limit <n>          Number of candles to fetch, 1..500 (default: 24)
  -f, --format <fmt>       Output format: table, csv, json, ndjson (default: table)
  -o, --out <path>         Write output to file instead of stdout
  -t, --timeout <ms>       Per-request timeout in milliseconds, 500..120000 (default: ${DEFAULT_TIMEOUT_MS})
      --list-exchanges     Print supported exchanges and exit
  -v, --version            Print the version and exit
  -h, --help               Show this help message

Flags accept both "--flag value" and "--flag=value" forms.
Invalid flags or values exit with code 2; request failures exit with code 1.

Examples:
  crypto-candles --exchange hyperliquid --symbol BTC --interval 1h --limit 24
  crypto-candles --exchange=okx --symbol=ETH --format=csv --out=eth-15m.csv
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
  help: boolean;
  version: boolean;
  listExchanges: boolean;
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
};

function asUsage<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof ValidationError) throw new CliUsageError(err.message);
    throw err;
  }
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const values: Record<string, string> = {};
  let help = false;
  let version = false;
  let listExchanges = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (token === '-h' || token === '--help') {
      help = true;
      continue;
    }
    if (token === '-v' || token === '--version') {
      version = true;
      continue;
    }
    if (token === '--list-exchanges') {
      listExchanges = true;
      continue;
    }

    if (!token.startsWith('-') || token === '-') {
      throw new CliUsageError(
        `Unexpected positional argument "${token}". Run with --help for usage.`,
      );
    }

    const eqIdx = token.indexOf('=');
    const rawFlag = eqIdx === -1 ? token : token.slice(0, eqIdx);
    const flag = VALUE_FLAGS[rawFlag];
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

  return asUsage(() => ({
    exchange: values['--exchange'] !== undefined ? assertExchange(values['--exchange']) : 'hyperliquid',
    symbol: values['--symbol'] !== undefined ? assertAssetCode(values['--symbol'], 'symbol') : 'BTC',
    quote: values['--quote'] !== undefined ? assertAssetCode(values['--quote'], 'quote') : 'USDT',
    interval: assertInterval(values['--interval']),
    limit: assertLimit(values['--limit']),
    format: values['--format'] !== undefined ? assertOutputFormat(values['--format']) : 'table',
    outPath: values['--out'],
    timeoutMs: assertTimeoutMs(values['--timeout']),
    help,
    version,
    listExchanges,
  }));
}

export async function runCli(argv: readonly string[]): Promise<void> {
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

  const controller = new AbortController();
  const onSigint = () => controller.abort(new Error('Interrupted'));
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigint);

  let candles;
  try {
    candles = await fetchCandles({
      exchange: parsed.exchange,
      symbol: parsed.symbol,
      quote: parsed.quote,
      interval: parsed.interval,
      limit: parsed.limit,
      timeoutMs: parsed.timeoutMs,
      signal: controller.signal,
    });
  } finally {
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigint);
  }

  const output = formatCandles(candles, parsed.format);

  if (parsed.outPath) {
    writeFileSync(parsed.outPath, output + '\n', 'utf8');
    console.error(
      `Wrote ${candles.length} candles (${parsed.exchange} ${parsed.symbol} ${parsed.interval}) to ${parsed.outPath}`,
    );
  } else {
    console.log(output);
  }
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
