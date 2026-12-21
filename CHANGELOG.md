# Changelog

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
