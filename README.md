# crypto-candles-cli

Zero-config TypeScript CLI and library for downloading historical OHLCV candlesticks across **Hyperliquid** and 9 major crypto exchanges, exported as CSV, JSON, NDJSON, or terminal tables.

It is built on the typed [Siebly](https://siebly.io) Node.js and TypeScript exchange SDKs ([siebly.com](https://siebly.com), [docs.siebly.com](https://docs.siebly.com/), [Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/)). Every candle request goes through a Siebly SDK, so there are no API keys to manage, no hardcoded exchange URLs, and no hand-written REST or signing code to maintain.

## Features

- One command or function call returns normalised OHLCV candles from any of 10 exchanges, sorted oldest first.
- Public mainnet market data only, so no API keys are required.
- Lazy per-exchange SDK client cache: repeated calls in the same process reuse the same SDK instance.
- Strict input validation for exchange names, symbols, quote assets, intervals, limits, timeouts, and output formats, with clear error messages.
- Per-request timeouts (`timeoutMs`, `--timeout`) and `AbortSignal` cancellation support.
- Output formats: terminal table, CSV, JSON, and NDJSON for piping into `jq`, pandas, or a database loader.
- Hardened CLI: `--flag value` and `--flag=value` syntax, `-v`/`--version`, `-h`/`--help`, reliable `npx` and symlink invocation, and exit code `2` for usage errors.

## Supported exchanges and SDKs

All 10 active Siebly TypeScript SDKs are wired in directly:

| Exchange | CLI flag | Market | npm package | GitHub repository |
| --- | --- | --- | --- | --- |
| Hyperliquid | `--exchange hyperliquid` | Perpetuals | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | https://github.com/sieblyio/hyperliquid-api |
| Binance | `--exchange binance` | Spot | [`binance`](https://www.npmjs.com/package/binance) | https://github.com/tiagosiebler/binance |
| Bybit | `--exchange bybit` | Spot | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | https://github.com/tiagosiebler/bybit-api |
| OKX | `--exchange okx` | Spot | [`okx-api`](https://www.npmjs.com/package/okx-api) | https://github.com/tiagosiebler/okx-api |
| Bitget | `--exchange bitget` | Spot | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | https://github.com/tiagosiebler/bitget-api |
| KuCoin | `--exchange kucoin` | Spot | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | https://github.com/tiagosiebler/kucoin-api |
| Gate.io | `--exchange gateio` | Spot | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | https://github.com/tiagosiebler/gateio-api |
| Coinbase | `--exchange coinbase` | Spot | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | https://github.com/tiagosiebler/coinbase-api |
| Kraken | `--exchange kraken` | Spot | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | https://github.com/sieblyio/kraken-api |
| HTX | `--exchange htx` | USDT linear perpetuals | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | https://github.com/sieblyio/htx-api |

Supported intervals: `1m`, `5m`, `15m`, `1h`, `4h`, `1d`.

Notes:

- Coinbase Advanced Trade public candles do not expose a native 4h granularity, so `--interval 4h` on `coinbase` maps to Coinbase's 6h bucket.
- Coinbase and Kraken quote in USD. If you leave `--quote` at its default `USDT`, those two exchanges use USD automatically.
- Hyperliquid perpetuals are quoted in USDC, and `--quote` is ignored there.
- Some exchanges restrict access from certain regions. If one exchange fails, the others still work independently.

## Install from npm

Run it straight away with `npx`:

```bash
npx crypto-candles-cli --help
npx crypto-candles-cli --exchange hyperliquid --symbol BTC --interval 1h --limit 24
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

Requires Node.js 20 or newer.

## CLI usage

```bash
crypto-candles [options]
```

| Option | Description | Default |
| --- | --- | --- |
| `-e, --exchange <name>` | Exchange id (see table above) | `hyperliquid` |
| `-s, --symbol <base>` | Base asset, e.g. `BTC`, `ETH`, `SOL` | `BTC` |
| `-q, --quote <quote>` | Quote asset where applicable | `USDT` (USD on Coinbase and Kraken) |
| `-i, --interval <tf>` | `1m`, `5m`, `15m`, `1h`, `4h`, `1d` | `1h` |
| `-l, --limit <n>` | Number of candles, 1 to 500 | `24` |
| `-f, --format <fmt>` | `table`, `csv`, `json`, `ndjson` | `table` |
| `-o, --out <path>` | Write output to a file instead of stdout | stdout |
| `-t, --timeout <ms>` | Per-request timeout, 500 to 120000 ms | `15000` |
| `--list-exchanges` | Print supported exchanges and exit | |
| `-v, --version` | Print the version and exit | |
| `-h, --help` | Show help and exit | |

Exit codes: `0` on success, `1` when a request fails or times out, `2` for invalid flags or values.

### Examples

Fetch the latest 24 hourly BTC candles from Hyperliquid as a terminal table:

```bash
crypto-candles --exchange hyperliquid --symbol BTC --interval 1h --limit 24
```

Export 100 15-minute ETH candles from OKX to CSV using `--flag=value` syntax:

```bash
crypto-candles --exchange=okx --symbol=ETH --quote=USDT --interval=15m --limit=100 --format=csv --out=eth-15m.csv
```

Stream NDJSON to stdout for downstream tools such as `jq`:

```bash
crypto-candles --exchange binance --symbol SOL --interval 1h --limit 10 --format ndjson | jq -c '.close'
```

Use a shorter timeout on a slow connection:

```bash
crypto-candles -e kraken -s BTC -i 1d -l 30 --timeout 8000
```

From a source checkout, build first and run `node dist/cli.js` with the same options:

```bash
git clone https://github.com/harbourlark/crypto-candles-cli.git
cd crypto-candles-cli
npm install
npm run build
node dist/cli.js --exchange hyperliquid --symbol BTC
```

## Programmatic usage

```ts
import { fetchCandles } from 'crypto-candles-cli';

const candles = await fetchCandles({
  exchange: 'hyperliquid',
  symbol: 'ETH',
  interval: '1h',
  limit: 48,
  timeoutMs: 10_000,
});

console.log(candles.at(-1));
```

Cancel a request with an `AbortSignal`:

```ts
import { fetchCandles, ValidationError } from 'crypto-candles-cli';

const controller = new AbortController();
setTimeout(() => controller.abort(), 5_000);

try {
  const rows = await fetchCandles({
    exchange: 'coinbase',
    symbol: 'BTC',
    interval: '4h',
    signal: controller.signal,
  });
  console.log(rows.length);
} catch (err) {
  if (err instanceof ValidationError) {
    console.error('Bad input:', err.message);
  } else {
    throw err;
  }
}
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

Library exports include `fetchCandles`, `formatCandles`, `resetExchangeClients`, the `EXCHANGES` and `INTERVALS` lists, `ValidationError`, and the validation helpers.

## Live verification

Run the zero-key mainnet smoke test. It fetches live BTC candles from all 10 exchanges, checks validation, timeouts, abort handling, client cache reuse, formatters, and CLI behaviour (including symlink invocation):

```bash
npm run typecheck
npm run build
npm run smoke
```

## Notes on API keys

Public candlestick endpoints do not need credentials. If you extend this tool with authenticated endpoints, use strict IP whitelists and grant API keys only the minimum permissions needed for the required capabilities. See [SECURITY.md](./SECURITY.md).

## Resources

- Siebly SDKs: https://siebly.io and https://siebly.com
- Documentation: https://docs.siebly.com/
- Hyperliquid TypeScript SDK guide: https://docs.siebly.com/hyperliquid/
- Source: https://github.com/harbourlark/crypto-candles-cli
- Changelog: [CHANGELOG.md](./CHANGELOG.md)
- Contributing: [CONTRIBUTING.md](./CONTRIBUTING.md)

## Licence

MIT
