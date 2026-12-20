#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { EXCHANGES, INTERVALS, fetchCandles, formatCandles } from './index.js';
import type { CandleInterval, ExchangeId, OutputFormat } from './index.js';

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
  --list-exchanges         Print supported exchanges and exit
  -h, --help               Show this help message
`);
}

function isExchange(value: string): value is ExchangeId {
  return (EXCHANGES as readonly string[]).includes(value);
}

function isInterval(value: string): value is CandleInterval {
  return (INTERVALS as readonly string[]).includes(value);
}

function isFormat(value: string): value is OutputFormat {
  return value === 'table' || value === 'csv' || value === 'json' || value === 'ndjson';
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let exchange: ExchangeId = 'hyperliquid';
  let symbol = 'BTC';
  let quote = 'USDT';
  let interval: CandleInterval = '1h';
  let limit = 24;
  let format: OutputFormat = 'table';
  let outPath: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '-h' || arg === '--help') {
      printHelp();
      return;
    }
    if (arg === '--list-exchanges') {
      console.log(EXCHANGES.join('\n'));
      return;
    }
    const next = args[i + 1];
    if ((arg === '-e' || arg === '--exchange') && next) {
      const val = next.toLowerCase();
      if (!isExchange(val)) {
        throw new Error(`Unsupported exchange "${next}". Supported: ${EXCHANGES.join(', ')}`);
      }
      exchange = val;
      i++;
    } else if ((arg === '-s' || arg === '--symbol') && next) {
      symbol = next.toUpperCase();
      i++;
    } else if ((arg === '-q' || arg === '--quote') && next) {
      quote = next.toUpperCase();
      i++;
    } else if ((arg === '-i' || arg === '--interval') && next) {
      if (!isInterval(next)) {
        throw new Error(`Unsupported interval "${next}". Supported: ${INTERVALS.join(', ')}`);
      }
      interval = next;
      i++;
    } else if ((arg === '-l' || arg === '--limit') && next) {
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
        throw new Error('limit must be an integer between 1 and 500');
      }
      limit = parsed;
      i++;
    } else if ((arg === '-f' || arg === '--format') && next) {
      if (!isFormat(next)) {
        throw new Error('format must be one of: table, csv, json, ndjson');
      }
      format = next;
      i++;
    } else if ((arg === '-o' || arg === '--out') && next) {
      outPath = next;
      i++;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  const candles = await fetchCandles({ exchange, symbol, quote, interval, limit });
  const output = formatCandles(candles, format);

  if (outPath) {
    writeFileSync(outPath, output + '\n', 'utf8');
    console.error(`Wrote ${candles.length} candles (${exchange} ${symbol} ${interval}) to ${outPath}`);
  } else {
    console.log(output);
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exit(1);
});
