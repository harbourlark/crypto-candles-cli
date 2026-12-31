# crypto-candles-cli

[![npm](https://img.shields.io/npm/v/crypto-candles-cli.svg)](https://www.npmjs.com/package/crypto-candles-cli)

Zero-config TypeScript CLI and library for downloading historical OHLCV candlesticks across **Hyperliquid** and 9 major crypto exchanges, exported as CSV, JSON, NDJSON, or terminal tables. Version 0.2.0 adds built-in candle analytics (period return, range, max drawdown, VWAP, realised volatility, ATR) and a `compare` command that lines up the same symbol across exchanges.

It is built on the typed [Siebly](https://siebly.io) Node.js and TypeScript exchange SDKs ([siebly.com](https://siebly.com), [docs.siebly.com](https://docs.siebly.com/), [Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/)). Every candle request goes through a Siebly SDK, so there are no API keys to manage, no hardcoded exchange URLs, and no hand-written REST or signing code to maintain.

## Features

- One command or function call returns normalised OHLCV candles from any of 10 exchanges, sorted oldest first.
- Public mainnet market data only, so no API keys are required.
- Lazy per-exchange SDK client cache: repeated calls in the same process reuse the same SDK instance.
- Strict input validation for exchange names, symbols, quote assets, intervals, limits, timeouts, and output formats, with clear error messages.
- Per-request timeouts (`timeoutMs`, `--timeout`) and `AbortSignal` cancellation support.
- `sync <directory>` creates a dataset for several exchanges, symbols and intervals and incrementally updates it, with backfilling, gap repair and a checksum manifest.
- Output formats: terminal table, CSV, JSON, and NDJSON for piping into `jq`, pandas, or a database loader.
- Pure, zero-network analytics module, available as `crypto-candles-cli/analytics` and re-exported from the main entry point.
- `--stats` flag (or `stats` subcommand) prints an analytics summary next to the candles, or inside the JSON output with `--json`.
- `compare <symbol>` fetches candles concurrently from several exchanges through the Siebly SDKs and prints latest close, period return, deviation from the median in basis points, VWAP, annualised volatility, and volume per exchange, plus the close spread in bps.
- Deterministic unit tests on Node's built-in test runner (`npm test`).
- Hardened CLI: `--flag value` and `--flag=value` syntax, `-v`/`--version`, `-h`/`--help`, reliable `npx` and symlink invocation, and exit code `2` for usage errors.

- `backtest [symbol]` simulates moving average, RSI, breakout and buy-and-hold strategies on closed candles from any of the 10 exchanges.

## Supported exchanges and SDKs

All 10 active Siebly TypeScript SDKs are wired in directly:

| Exchange | CLI flag | Market | npm package | GitHub repository |
| --- | --- | --- | --- | --- |
| Hyperliquid | `--exchange hyperliquid` | Perpetuals | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | https://github.com/sieblyio/hyperliquid-api |
| Binance | `--exchange binance` | Spot | [`binance`](https://www.npmjs.com/package/binance) | https://github.com/sieblyio/binance |
| Bybit | `--exchange bybit` | Spot | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | https://github.com/sieblyio/bybit-api |
| OKX | `--exchange okx` | Spot | [`okx-api`](https://www.npmjs.com/package/okx-api) | https://github.com/sieblyio/okx-api |
| Bitget | `--exchange bitget` | Spot | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | https://github.com/sieblyio/bitget-api |
| KuCoin | `--exchange kucoin` | Spot | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | https://github.com/sieblyio/kucoin-api |
| Gate.io | `--exchange gateio` | Spot | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | https://github.com/sieblyio/gateio-api |
| Coinbase | `--exchange coinbase` | Spot | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | https://github.com/sieblyio/coinbase-api |
| Kraken | `--exchange kraken` | Spot | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | https://github.com/sieblyio/kraken-api |
| HTX | `--exchange htx` | USDT linear perpetuals | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | https://github.com/sieblyio/htx-api |

Supported intervals: `1m`, `5m`, `15m`, `1h`, `4h`, `1d`.

Notes:

- All candles are aligned to UTC. Coinbase 4h candles are aggregated from hourly candles, and HTX daily candles are aggregated from four-hour candles. OKX and Bitget use their native UTC daily candles.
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
| `--start <time>` | Inclusive start of a date range | |
| `--end <time>` | Exclusive end of a date range | now |
| `--closed-only` | Exclude the currently open candle | off |
| `-f, --format <fmt>` | `table`, `csv`, `json`, `ndjson` | `table` |
| `-o, --out <path>` | Write output to a file instead of stdout | stdout |
| `-t, --timeout <ms>` | Per-request timeout, 500 to 120000 ms | `15000` |
| `--stats` | Print a candle analytics summary after the candles (inside the JSON with `--format json` or `--json`) | off |
| `--json` | Shorthand for `--format json` | off |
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

Print hourly BTC candles from Binance with an analytics summary:

```bash
crypto-candles --exchange binance --symbol BTC --interval 1h --limit 48 --stats
```

Get the same summary as JSON, using the `stats` subcommand:

```bash
crypto-candles stats --exchange hyperliquid --symbol ETH --limit 24 --json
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

## Download a historical date range

Use `--start` and `--end` to download past candles from any of the 10 exchanges. The CLI follows each exchange's pagination automatically through the Siebly SDKs and returns up to 10,000 candles per download.

```bash
crypto-candles --exchange okx --symbol BTC --interval 1h --start 2026-12-01 --end 2026-12-08 --format csv --out btc-december.csv
crypto-candles --exchange coinbase --symbol ETH --interval 4h --start 2026-12-20 --closed-only --json
crypto-candles --exchange kraken --symbol BTC --interval 1d --end 2026-12-20 --limit 10
crypto-candles compare BTC --interval 1h --start 2026-12-20 --end 2026-12-22
```

- The output contains candles whose opening time is at or after `--start` and before `--end`. If `--end` is omitted, the download continues to the present.
- Times can be a date (`2026-12-01`), an ISO 8601 date and time (`2026-12-01T08:00:00Z` or with an offset), or milliseconds since the Unix epoch. Values without a time zone are UTC.
- With `--end` alone, the CLI returns the number of candles specified by `--limit` immediately before that time. Do not combine `--start` with `--limit`.
- `--closed-only` excludes the candle that is still open, which is useful when exporting datasets.
- If an exchange does not provide some candles, the CLI writes the available data and reports the gap on standard error. Missing candles are not filled in. Coinbase, for example, omits intervals without trades.
- Exchanges retain different amounts of history. Kraken spot provides only its most recent 720 candles, and Hyperliquid provides only its most recent 5,000 candles for each interval.
- The timeout applies to each paginated request. If any request fails, the download fails rather than returning a partial dataset.

In TypeScript, `fetchCandles()` accepts the same `start`, `end` and `closedOnly` options. Use `fetchCandleRange()` to inspect gaps as well:

```ts
import { fetchCandleRange } from 'crypto-candles-cli';

const result = await fetchCandleRange({
  exchange: 'bybit',
  symbol: 'BTC',
  interval: '1h',
  start: '2026-12-01',
  end: '2026-12-08',
  closedOnly: true,
});

console.log(result.candles.length, result.missingCandles, result.gaps);
```

## Keep a multi-exchange candle dataset up to date

The `sync` command downloads closed candles for several exchanges, symbols and intervals into one directory. Run it again with only the directory to download the candles that have closed since the last update.

```bash
crypto-candles sync ./btc-data --exchanges hyperliquid,binance,okx,kraken --symbols BTC,ETH --intervals 1h,1d --start 2026-12-01
crypto-candles sync ./btc-data
crypto-candles sync ./btc-data --start 2026-11-01 --repair-gaps
crypto-candles sync ./all-exchanges --exchanges all --symbols BTC --intervals 15m --format ndjson
```

- `--exchanges all` includes Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken and HTX. The first run otherwise uses the specified exchanges, or Hyperliquid if none are given.
- Output can be `csv`, `json` or `ndjson`. The default is CSV. Use a new directory for each dataset.
- `manifest.json` lists the current files, their SHA-256 checksums and any missing candles. File names change when a series is updated, so read the current names from the manifest.
- Long ranges are split into requests of at most 10,000 candles per chunk. An earlier `--start` backfills older candles. `--repair-gaps` retries candles that were previously missing.
- If one series fails, its previous data remains available and the other series continue. The command exits with code 1, and the next run retries the failed series.
- Only one sync can write to a directory at a time. Modified files are detected by their checksum and are not overwritten.

In TypeScript:

```ts
import { readCandleDataset, readCandleSeries, syncCandleDataset } from 'crypto-candles-cli';

const result = await syncCandleDataset({
  directory: './btc-data',
  exchanges: ['hyperliquid', 'binance'],
  symbols: ['BTC'],
  intervals: ['1h'],
  format: 'json',
});
console.log(result.series.map((s) => [s.exchange, s.added, s.lastError]));

const dataset = await readCandleDataset('./btc-data');
const candles = await readCandleSeries('./btc-data', 0);
console.log(dataset.format, candles.length);
```

## Simulate crypto grid trading

The `grid` command simulates grid trading on live candles or a dataset saved by `crypto-candles sync`. It supports Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken and HTX. No API key is required and no orders are placed.

```sh
crypto-candles grid BTC,ETH --exchanges all --interval 1h --limit 168 --range 5 --intervals 10
crypto-candles grid BTC --exchange hyperliquid --spacing geometric --outside reset --json
crypto-candles grid --dataset ./candles-data --range 20 --format csv --out grid.csv
```

Each exchange has a separate budget, divided equally between the selected assets. Each asset gets a grid centred on its first closed candle's opening price. A purchase is followed by a pending sale at the next level above, and a sale by a pending purchase at the next level below. Use `--outside reset` to sell simulated holdings and create a new grid when a candle closes outside the current range. The default, `--outside hold`, keeps the original grid.

The simulation assumes that touched grid orders fill completely at their grid prices. It excludes trading costs and liquidity limits. By default, each candle is processed from open to low, then high and close; `--path up` processes the high before the low. If candles are missing, the command warns and follows the price change between the available candles.

```ts
import { fetchCandles } from 'crypto-candles-cli';
import { simulateGrid } from 'crypto-candles-cli/grid';

const btc = await fetchCandles({ exchange: 'hyperliquid', symbol: 'BTC', interval: '1h', limit: 168, closedOnly: true });
const result = simulateGrid([{ symbol: 'BTC', candles: btc }], { budget: 10000, range: 5, spacing: 'geometric' });
console.log(result.value, result.assets[0].pendingOrders);
```

## Simulate crypto portfolio rebalancing

The `rebalance` command simulates periodic and drift-based portfolio rebalancing on live candles or a dataset saved by `crypto-candles sync`. It supports Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken and HTX. No API key is required and no orders are placed.

```sh
crypto-candles rebalance BTC,ETH,SOL --exchanges all --weights 60,30,10 --frequency weekly --limit 90
crypto-candles rebalance BTC,ETH --exchange hyperliquid --frequency threshold --threshold 5 --cash-percent 10 --json
crypto-candles rebalance --dataset ./candles-data --frequency monthly --format csv --out rebalancing.csv
```

The simulation starts at the first common closed candle, dividing the initial capital according to the target weights. Scheduled rebalancing uses the opening prices of later candles. Weekly rebalancing occurs on Mondays and monthly rebalancing on the first day of the month, both at 00:00 UTC. Add `--threshold` to a schedule to rebalance only when an asset or cash allocation has drifted by at least that many percentage points. With `--frequency threshold`, every candle is checked and the default threshold is 5 percentage points.

The final table shows the adjustments needed to restore target weights at the last common closing price. JSON output also includes simulated trades and a comparison with holding the initial portfolio. Each exchange is simulated separately in its own quote currency. Calculations exclude trading costs and slippage. Hyperliquid and HTX use perpetual market prices; funding and margin are not modelled. Turnover is half the total value of all simulated asset purchases and sales.

```ts
import { fetchCandles } from 'crypto-candles-cli';
import { simulateRebalancing } from 'crypto-candles-cli/rebalance';

const btc = await fetchCandles({ exchange: 'hyperliquid', symbol: 'BTC', interval: '1d', limit: 90, closedOnly: true });
const eth = await fetchCandles({ exchange: 'hyperliquid', symbol: 'ETH', interval: '1d', limit: 90, closedOnly: true });
const result = simulateRebalancing([
  { symbol: 'BTC', candles: btc, weight: 70 },
  { symbol: 'ETH', candles: eth, weight: 30 },
], { frequency: 'weekly', budget: 10000 });
console.log(result.value, result.holdings);
```

## Simulate crypto DCA recurring purchases

The `dca` command simulates dollar-cost averaging on live candles or a dataset saved by `crypto-candles sync`. It supports Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken and HTX. No API key is required and no orders are placed.

```sh
crypto-candles dca BTC --exchanges all --frequency daily --limit 30 --amount 20 --budget 600
crypto-candles dca BTC,ETH --exchange hyperliquid --frequency weekly --weights 70,30 --amount 100 --json
crypto-candles dca --dataset ./candles-data --frequency daily --format csv --out dca.csv
```

Purchases use the opening price of closed candles. Daily purchases occur at 00:00 UTC, weekly purchases on Mondays and monthly purchases on the first day of the month. Use `--frequency every` to buy on every candle. The default is daily, unless an intraday interval is selected, in which case the default is every candle.

Each exchange is simulated separately in its own quote currency and has its own budget. A cycle is skipped if any selected asset is missing a candle or the remaining budget cannot cover the whole cycle. The lump sum comparison places the same total spending at the first completed cycle. Calculations exclude trading costs and slippage. Hyperliquid and HTX use perpetual market prices; funding and margin are not modelled.

```ts
import { fetchCandles } from 'crypto-candles-cli';
import { simulateDca } from 'crypto-candles-cli/dca';

const candles = await fetchCandles({ exchange: 'hyperliquid', symbol: 'BTC', interval: '1d', limit: 90, closedOnly: true });
const result = simulateDca([{ symbol: 'BTC', candles }], { frequency: 'weekly', amount: 100, budget: 1000 });
console.log(result.spent, result.value, result.holdings);
```

See the [crypto DCA bot guide](https://docs.siebly.com/hyperliquid/guides/crypto-dca-bot.html) for a persistent paper account. Find the underlying SDKs on [Siebly](https://siebly.io/) and [Siebly.com](https://siebly.com/).

## Ask Claude Code about crypto candles

The `ask` command sends a question and a summary of live or saved candles from any of the 10 exchanges to [Claude Code](https://code.claude.com/docs/en/overview). The answer includes findings that cite the supplied market data. Claude runs without built-in tools or MCP tools; exchange credentials in the environment are not passed to the process.

```sh
crypto-candles ask "Which exchange had the largest Bitcoin drawdown?" --exchanges all --symbol BTC
crypto-candles ask "Compare Bitcoin and Ethereum" --symbol BTC,ETH --exchange hyperliquid --json
crypto-candles ask "What changed in this dataset?" --dataset ./candles-data --symbol BTC --json --out answer.json
crypto-candles ask "Describe these markets" --exchanges all --prompt-only
crypto-candles claude-skill .
```

Install and sign in to Claude Code before asking questions. Calls use your Claude account or API allowance. `--prompt-only` prepares the market data locally without calling Claude or requiring Claude Code. Saved datasets from `crypto-candles sync` need no exchange requests. On Windows, use Windows Subsystem for Linux or a native Claude Code executable.

If an exchange fails, the command uses the remaining markets, reports the failure and exits with code 1. Answers that cite a market not included in the supplied data are rejected. Check generated answers against the underlying data.

The `claude-skill` command creates `.claude/skills/crypto-candles/SKILL.md` in the chosen directory, enabling Claude Code to use this CLI during interactive sessions. It does not overwrite an existing skill.

```ts
import { collectCandleQuestionContext, askClaudeAboutCandles } from 'crypto-candles-cli/claude';

const context = await collectCandleQuestionContext({
  question: 'How did Bitcoin change over the last two days?',
  exchanges: ['hyperliquid', 'binance'],
  symbols: ['BTC'],
  limit: 48,
});
const result = await askClaudeAboutCandles(context);
console.log(result.answer, result.findings);
```

See the [Claude Code trading bot guide](https://docs.siebly.com/hyperliquid/guides/claude-code-crypto-trading-bot.html) for a paper trading project built with Claude Code. Find more about the underlying SDKs on [Siebly](https://siebly.io/) and [Siebly.com](https://siebly.com/).

## Calculate crypto portfolio risk

The `risk` command calculates historical and parametric value at risk, expected shortfall, annualised volatility, maximum drawdown and the contribution of each asset to portfolio risk. It supports live public candles and saved datasets from all 10 exchanges.

```sh
crypto-candles risk BTC,ETH,SOL --exchanges all --weights 50,30,20 --capital 25000
crypto-candles risk BTC,ETH --exchange hyperliquid --weights 1,-1 --confidence 0.99 --horizon 4 --json
crypto-candles risk BTC,ETH,SOL --dataset ./candles-data --format csv --out risk.csv
```

Each exchange is analysed separately using the same portfolio. Negative weights represent short positions. Weights are divided by the sum of their absolute values. The analysis uses closed candles and skips returns across gaps. Stress scenarios and asset contributions are included in JSON and NDJSON output. If an exchange fails, the command prints the remaining results and exits with code 1.

```ts
import { fetchCandleRange } from 'crypto-candles-cli';
import { analysePortfolioRisk } from 'crypto-candles-cli/risk';

const end = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const [btc, eth] = await Promise.all(['BTC', 'ETH'].map(symbol =>
  fetchCandleRange({ exchange: 'hyperliquid', symbol, interval: '1h', limit: 168, end, closedOnly: true }),
));
const risk = analysePortfolioRisk([
  { symbol: 'BTC', candles: btc.candles, weight: 70 },
  { symbol: 'ETH', candles: eth.candles, weight: 30 },
], { capital: 10000, confidence: 0.95, now: end });
console.log(risk.historicalVaR, risk.historicalExpectedShortfall, risk.stress);
```

Risk estimates describe historical data and are not maximum possible losses. See the [crypto risk API guide](https://docs.siebly.com/hyperliquid/guides/crypto-risk-api.html) for the calculation method and a standalone multi-exchange program.

## Detect crypto candlestick patterns and support and resistance

The `patterns` command analyses closed candles from any of the 10 exchanges. It detects doji, hammer, shooting star, bullish and bearish engulfing, morning star, evening star, three white soldiers, three black crows and inside bars.

```sh
crypto-candles patterns BTC --exchanges all --interval 1h
crypto-candles patterns ETH --exchange hyperliquid --pattern doji,hammer,bullish-engulfing --recent 48 --format csv --out patterns.csv
crypto-candles patterns BTC --exchange hyperliquid --levels
crypto-candles patterns --dataset ./candles-data --format json
```

Use `--dataset` to analyse a directory created by `crypto-candles sync` without downloading data. Saved datasets retain their original symbols and intervals unless you filter them. Unfinished candles are excluded, and multi-candle patterns are not detected across gaps. The `otherExchanges` field lists exchanges where the same pattern occurred for the same asset and interval.

In JSON output, each market includes its nearest support and resistance levels. Use `--levels` to print only those levels. `--swing` sets the number of candles on each side of a confirmed swing (default 3), and `--tolerance` sets the percentage used to group nearby levels (default 0.5). If an exchange fails, the command prints the remaining results and exits with code 1.

```ts
import { fetchCandleRange } from 'crypto-candles-cli';
import { analyseCandlestickPatterns } from 'crypto-candles-cli/patterns';

const data = await fetchCandleRange({ exchange: 'hyperliquid', symbol: 'BTC', interval: '1h', limit: 150, closedOnly: true });
const { detections, levels } = analyseCandlestickPatterns(data.candles, { recent: 24 });
console.log(detections, levels);
```

Patterns describe historical price movements and do not predict future prices.

## Backtest crypto trading strategies

Simulate trading strategies on closed candles from Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken or HTX. Backtests use public data, need no API keys and never place orders.

```bash
npx crypto-candles-cli backtest BTC --strategy all
crypto-candles backtest ETH --exchange binance --strategy sma --fast 10 --slow 30 --cost-bps 10 --stop-loss 5
crypto-candles backtest BTC --exchange hyperliquid --interval 4h --strategy rsi --start 2026-01-01 --end 2026-03-01 --format json --out backtest.json
npx crypto-candles-cli backtest --help
```

- `sma`: hold while the fast moving average is above the slow moving average.
- `rsi`: buy when Wilder's RSI reaches the lower threshold and sell when it reaches the upper threshold.
- `breakout`: buy when the close exceeds the highest high of the previous `--slow` candles; sell when it closes below the midpoint of that previous range.
- `buy-and-hold`: buy at the start of the evaluated period and hold until the end.
- `all`: run all four strategies over the same evaluation period.

The default is the latest 200 closed candles, including the warm-up period. Signals are calculated when a candle closes and executed at the next candle's open. The simulation uses the full capital for long-only positions without leverage. Any remaining position is closed at the final close. The buy-and-hold benchmark starts at the same candle and uses the same trading costs.

`--cost-bps` applies a combined trading cost, such as commissions and slippage, to each entry and exit. `--stop-loss` sells at the stop price, or at the open if the market gaps below it. After a stop loss, the strategy waits for its signal to reset before entering again. A stop loss exit is timestamped with the opening time of the candle in which it occurred. Missing candles are reported and are not filled in.

JSON and NDJSON output include every simulated trade and the equity curve. CSV exports one summary row per strategy. Drawdown is measured on candle closes. Funding payments, exchange size limits and order book liquidity are not simulated. Past results do not predict future returns.

```ts
import { backtestCandles } from 'crypto-candles-cli/backtest';
import { fetchCandleRange } from 'crypto-candles-cli';

const { candles } = await fetchCandleRange({
  exchange: 'hyperliquid',
  symbol: 'BTC',
  interval: '1h',
  end: Date.now(),
  limit: 200,
  closedOnly: true,
});

const result = backtestCandles(candles, { strategy: 'breakout', slow: 20, costBps: 10 });
console.log(result.returnPercent, result.buyAndHoldReturnPercent, result.trades);
```

## Cross-exchange comparison

```bash
crypto-candles compare [symbol] [options]
```

`compare` requests candles from each selected exchange concurrently through the Siebly SDKs. Exchanges that fail or time out are listed under "Unavailable" and the rest are still compared. If no exchange returns candles, the command exits with code `1`.

| Option | Description | Default |
| --- | --- | --- |
| `[symbol]` | Base asset, positional or via `-s, --symbol` | `BTC` |
| `--exchanges <list>` | Comma-separated exchange ids | all 10 |
| `-q, --quote <quote>` | Quote asset where applicable | `USDT` (USD on Coinbase and Kraken) |
| `-i, --interval <tf>` | Candle interval | `1h` |
| `-l, --limit <n>` | Candles per exchange, 1 to 500 | `24` |
| `--start <time>`, `--end <time>` | Compare the same historical date range on every selected exchange | |
| `--closed-only` | Exclude the currently open candle | off |
| `-t, --timeout <ms>` | Per-request timeout per exchange | `15000` |
| `--json` | Print the comparison as JSON (includes momentum ranking and failures) | table |
| `-o, --out <path>` | Write output to a file | stdout |

```bash
crypto-candles compare BTC --exchanges hyperliquid,binance,okx,kraken --interval 1h --limit 24
crypto-candles compare ETH --limit 48 --json
```

Example table output:

```text
COMPARE BTC 1h x12 across 3 exchange(s)
EXCHANGE     | COUNT |     LAST CLOSE |   RETURN % |  VS MEDIAN BPS |           VWAP |  ANN. VOL % |     TOTAL VOLUME
---------------------------------------------------------------------------------------------------------------------
hyperliquid  |    12 |     45786.0000 |     +1.220 |           0.00 |     45067.5812 |       37.74 |         25480.19
okx          |    12 |     45793.4000 |     +1.210 |          +1.62 |     45197.4693 |       37.72 |          3353.26
kraken       |    12 |     45738.3000 |     +1.218 |         -10.42 |     45044.1265 |       37.34 |          2156.20

Highest close: okx 45793.4000   Lowest close: kraken 45738.3000   Median: 45786.0000
Spread: 55.1000 (12.03 bps)
Momentum rank (return %): 1. hyperliquid +1.220%  2. kraken +1.218%  3. okx +1.210%
```

Volume units differ between exchanges and market types (base asset on spot markets, contracts or base asset on perpetuals), so compare volumes within an exchange rather than across exchanges.

## Candle analytics

The analytics module is pure TypeScript with no network calls. It works on any array of normalised `Candle` objects, oldest or newest first (it sorts by timestamp internally).

```ts
import { fetchCandles } from 'crypto-candles-cli';
import {
  computeAtr,
  computeCandleStats,
  rankCandleMomentum,
  summariseCrossExchangeCandles,
} from 'crypto-candles-cli/analytics';

const btc = await fetchCandles({ exchange: 'hyperliquid', symbol: 'BTC', interval: '1h', limit: 100 });
const stats = computeCandleStats(btc);
console.log(stats.periodReturnPct, stats.maxDrawdownPct, stats.vwap, stats.realisedVolatilityAnnualised);

const atr = computeAtr(btc, 14);
console.log(atr.atr, atr.atrPct);
```

| Function | Returns |
| --- | --- |
| `computeCandleStats(candles)` | Period return %, highest high, lowest low, range, max drawdown %, total and average volume, VWAP (volume-weighted typical price), per-bar and annualised realised volatility (log-return standard deviation), and bullish, bearish, and flat bar counts. |
| `computeAtr(candles, period?)` | Average True Range with Wilder smoothing (default period 14), ATR as a percentage of the latest close, and the ATR series. |
| `trueRange(candle, previous?)` | True range of one candle against the previous close. |
| `summariseCrossExchangeCandles(seriesByExchange)` | Per-exchange latest close, period return, VWAP, volatility, volume, and deviation from the median close in bps, plus highest and lowest close and the spread in bps. Empty series are skipped. |
| `rankCandleMomentum(seriesBySymbolOrExchange)` | Series ranked by period return % and by volatility-adjusted return (return divided by per-bar volatility). |

Compare and rank several exchanges in code:

```ts
import { fetchCandles, type Candle, type ExchangeId } from 'crypto-candles-cli';
import { rankCandleMomentum, summariseCrossExchangeCandles } from 'crypto-candles-cli/analytics';

const exchanges: ExchangeId[] = ['hyperliquid', 'binance', 'okx', 'kraken'];
const series: Partial<Record<ExchangeId, Candle[]>> = {};

await Promise.all(
  exchanges.map(async (exchange) => {
    series[exchange] = await fetchCandles({ exchange, symbol: 'BTC', interval: '1h', limit: 24 });
  }),
);

console.log(summariseCrossExchangeCandles(series).spreadBps);
console.log(rankCandleMomentum(series).byReturn);
```

The analytics functions are also exported from the main `crypto-candles-cli` entry point. The Siebly SDK reference for each exchange is on [docs.siebly.com](https://docs.siebly.com/), including the [Hyperliquid TypeScript SDK guide](https://docs.siebly.com/hyperliquid/).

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

Library exports include `fetchCandles`, `formatCandles`, `resetExchangeClients`, the analytics functions (`computeCandleStats`, `computeAtr`, `summariseCrossExchangeCandles`, `rankCandleMomentum`), the `EXCHANGES` and `INTERVALS` lists, `ValidationError`, and the validation helpers.

## Live verification

Run the unit tests (deterministic, no network):

```bash
npm test
```

Run the zero-key mainnet smoke test. It fetches live BTC candles from all 10 exchanges, runs the analytics functions on the live data, checks validation, timeouts, abort handling, client cache reuse, formatters, and CLI behaviour (including `--stats`, `compare`, and symlink invocation):

```bash
npm run typecheck
npm run build
npm test
npm run smoke
node dist/cli.js compare BTC --exchanges hyperliquid,okx,kraken --limit 12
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
