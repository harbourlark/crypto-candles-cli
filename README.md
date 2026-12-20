# crypto-candles-cli

Zero-config TypeScript CLI and library for downloading historical OHLCV candlesticks across Hyperliquid and 9 major centralised crypto exchanges into CSV, JSON, NDJSON, or terminal tables.

Public market data endpoints are used throughout, so no API keys are required.

## Supported exchanges

| Exchange | CLI flag | SDK package |
| --- | --- | --- |
| Hyperliquid | `--exchange hyperliquid` | [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) |
| Binance | `--exchange binance` | [`binance`](https://github.com/sieblyio/binance) |
| Bybit | `--exchange bybit` | [`bybit-api`](https://github.com/sieblyio/bybit-api) |
| OKX | `--exchange okx` | [`okx-api`](https://github.com/sieblyio/okx-api) |
| Bitget | `--exchange bitget` | [`bitget-api`](https://github.com/sieblyio/bitget-api) |
| KuCoin | `--exchange kucoin` | [`kucoin-api`](https://github.com/sieblyio/kucoin-api) |
| Gate.io | `--exchange gateio` | [`gateio-api`](https://github.com/sieblyio/gateio-api) |
| Coinbase | `--exchange coinbase` | [`coinbase-api`](https://github.com/sieblyio/coinbase-api) |
| Kraken | `--exchange kraken` | [`@siebly/kraken-api`](https://github.com/sieblyio/kraken-api) |
| HTX | `--exchange htx` | [`@siebly/htx-api`](https://github.com/sieblyio/htx-api) |

Note: Coinbase Advanced Trade public candles do not expose a native 4h granularity, so `--interval 4h` on `coinbase` maps to Coinbase's 6h bucket.

## Install from npm

Run it straight away with `npx`:

```bash
npx crypto-candles-cli --help
```

Or install it globally to get the `crypto-candles` command:

```bash
npm install -g crypto-candles-cli
crypto-candles --help
```

Use it as a library in your own project:

```bash
npm install crypto-candles-cli
```

## Quick start

```bash
npm install
npm run build
```

Fetch the latest 24 hourly BTC candles from Hyperliquid as a terminal table:

```bash
node dist/cli.js --exchange hyperliquid --symbol BTC --interval 1h --limit 24
```

Export 100 15-minute ETH candles from OKX to CSV:

```bash
node dist/cli.js --exchange okx --symbol ETH --quote USDT --interval 15m --limit 100 --format csv --out eth-15m.csv
```

Stream NDJSON to stdout for downstream tools like `jq`:

```bash
node dist/cli.js --exchange binance --symbol SOL --interval 1h --limit 10 --format ndjson
```

## Programmatic usage

```ts
import { fetchCandles } from 'crypto-candles-cli';

const candles = await fetchCandles({
  exchange: 'hyperliquid',
  symbol: 'ETH',
  interval: '1h',
  limit: 48,
});

console.log(candles.at(-1));
```

Each returned candle uses a normalised schema:

```ts
interface Candle {
  exchange: ExchangeId;
  symbol: string;
  interval: CandleInterval;
  timestamp: number;
  isoTime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}
```

## Notes on API keys

Public candlestick endpoints do not need credentials. If you extend this tool with authenticated endpoints, use strict IP whitelists and grant API keys only the minimum permissions needed for the required capabilities.

## Underlying SDKs

Powered by the MIT-licensed TypeScript exchange SDKs from [Siebly](https://siebly.io) ([docs](https://docs.siebly.com/)).

## Licence

MIT
