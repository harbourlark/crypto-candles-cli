# Changelog

## Unreleased

- Added `crypto-candles grid` and library exports for arithmetic and geometric grid simulations, with optional grid resets, across all 10 exchanges.

- Added `crypto-candles rebalance` and library exports for scheduled and drift-based portfolio rebalancing simulations across all 10 exchanges.

- Added `crypto-candles dca` and library exports for simulating recurring purchases from live candles or saved datasets across all 10 exchanges.

- Added `crypto-candles ask`, library exports and `crypto-candles claude-skill` for analysing live or saved candles with Claude Code.

- Added `crypto-candles risk` and `analysePortfolioRisk()` for multi-asset value at risk, expected shortfall, risk contributions and stress scenarios across all 10 exchanges.

- Added `crypto-candles patterns` and `analyseCandlestickPatterns()` to detect ten candlestick patterns and find support and resistance in live candles or saved datasets from all 10 exchanges.

- Added `crypto-candles backtest` and `backtestCandles()` to simulate moving average, RSI, breakout and buy-and-hold strategies on closed candles from all 10 exchanges, with trading costs, stop losses and trade and equity exports.

- Added `crypto-candles sync` and `syncCandleDataset()` for incremental multi-exchange, multi-symbol and multi-interval datasets, with backfilling, gap repair and checksums.
- Added historical date-range downloads across all 10 exchanges with `--start`, `--end`, `fetchCandles()` and `fetchCandleRange()`, including automatic pagination and gap reporting.
- Added `--closed-only` to exclude the candle that is still open.
- Fixed recent requests for more than 300 candles on OKX (previously truncated) and Coinbase (previously failed).
- Aligned all candles to UTC: OKX and Bitget now request UTC daily candles, HTX daily candles are aggregated from four-hour candles, and Coinbase 4h candles are aggregated from hourly candles instead of returning six-hour candles.

## 0.2.0 - 2026-12-22

- Added a pure, zero-network analytics module (`src/analytics.ts`), published as the `crypto-candles-cli/analytics` subpath export and re-exported from the main entry point: `computeCandleStats`, `computeAtr`, `trueRange`, `summariseCrossExchangeCandles`, and `rankCandleMomentum`, with exported result types.
- Added the `--stats` flag and `stats` subcommand, which print an analytics summary (period return, range, max drawdown, VWAP, realised volatility, ATR, bar direction counts) after the candles, or as `{ candles, stats, atr }` with `--json` or `--format json`. Added `--json` as a shorthand for `--format json`.
- Added the `compare [symbol]` command, which fetches candles concurrently from the selected exchanges (`--exchanges`, default all 10) through the Siebly SDKs and prints a cross-exchange table or JSON with latest close, period return, deviation from the median in bps, VWAP, annualised volatility, volume, close spread in bps, and a momentum ranking. Unavailable exchanges are reported without failing the comparison.
- Added deterministic unit tests in `tests/analytics.test.ts` using `node:test` (`npm test`), and made `prepublishOnly` and the Node 20/22 CI workflow run the tests.
- Extended the live keyless mainnet smoke test to run analytics on live data from all reachable exchanges and to exercise `--stats` and `compare`.
- Added the `./package.json` export and analytics-related keywords.

## 0.1.1 - 2026-12-21

- Added a lazy per-exchange Siebly SDK client cache (`src/clients.ts`) with `resetExchangeClients()`, so repeated calls reuse SDK instances.
- Added strict input validation (`src/validation.ts`) for exchange names, symbols, quote assets, intervals, limits, timeouts, and output formats, raising `ValidationError` with clear messages. Out-of-range limits are now rejected instead of silently clamped.
- Added per-request timeout support (`timeoutMs`, default 15000 ms) and `AbortSignal` cancellation to `fetchCandles`, plus a `--timeout` CLI option.
- Hardened the CLI: `--flag=value` and `--flag value` syntax, `-v`/`--version`, `-h`/`--help`, a `realpathSync` entry guard so `npx` and symlink invocation works reliably, duplicate flag detection, and exit code `2` for usage errors.
- Added a zero-key live mainnet smoke test across all 10 exchanges (`npm run smoke`).
- Added `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, and expanded the README to cover all 10 active Siebly SDKs.
- Declared `engines.node >= 20`.

## 0.1.0 - 2026-12-20

- Initial release: multi-exchange OHLCV candlesticks CLI and TypeScript library covering Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken, and HTX, with table, CSV, JSON, and NDJSON output.
