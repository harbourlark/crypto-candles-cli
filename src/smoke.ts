import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  EXCHANGES,
  ValidationError,
  fetchCandles,
  formatCandles,
  resetExchangeClients,
} from './index.js';
import { getHyperliquidClient as getHyperliquidClientForTest } from './clients.js';
import type { Candle, ExchangeId } from './index.js';

const LIMIT = 5;

function checkCandles(exchange: ExchangeId, candles: Candle[]): void {
  assert.ok(candles.length > 0, `${exchange}: expected at least one candle`);
  assert.ok(candles.length <= LIMIT, `${exchange}: expected at most ${LIMIT} candles, got ${candles.length}`);
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    assert.equal(c.exchange, exchange);
    for (const field of ['open', 'high', 'low', 'close', 'volume', 'timestamp'] as const) {
      assert.ok(Number.isFinite(c[field]), `${exchange}: ${field} is not finite`);
    }
    assert.ok(c.high >= c.low, `${exchange}: high < low`);
    assert.ok(c.open > 0 && c.close > 0, `${exchange}: non-positive price`);
    if (i > 0) {
      assert.ok(c.timestamp >= candles[i - 1].timestamp, `${exchange}: candles not sorted oldest first`);
    }
  }
}

function runCli(args: string[], bin = resolve('dist/cli.js')): { code: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [bin, ...args], { encoding: 'utf8', stdio: 'pipe' });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

async function main(): Promise<void> {
  // 1. Client cache reuse
  resetExchangeClients();
  assert.equal(getHyperliquidClientForTest(), getHyperliquidClientForTest(), 'client cache must reuse instances');

  // 2. Validation checks (no network)
  const badInputs: Array<[string, Parameters<typeof fetchCandles>[0]]> = [
    ['unknown exchange', { exchange: 'not-an-exchange' as never }],
    ['empty symbol', { symbol: '' }],
    ['symbol with spaces', { symbol: 'BTC USDT' }],
    ['bad interval', { interval: '7m' as never }],
    ['limit 0', { limit: 0 }],
    ['limit 501', { limit: 501 }],
    ['limit fractional', { limit: 2.5 }],
    ['timeout too small', { timeoutMs: 10 }],
    ['timeout too large', { timeoutMs: 999_999 }],
  ];
  for (const [label, opts] of badInputs) {
    await assert.rejects(() => fetchCandles(opts), ValidationError, `${label} must reject with ValidationError`);
  }

  // 3. AbortSignal: already-aborted signal rejects immediately
  const preAborted = new AbortController();
  preAborted.abort(new Error('pre-aborted'));
  await assert.rejects(
    () => fetchCandles({ exchange: 'hyperliquid', signal: preAborted.signal }),
    /pre-aborted/,
    'pre-aborted signal must reject',
  );

  // 4. Live mainnet candle fetches across all 10 active Siebly SDKs (public, no API keys)
  const results: Array<{ exchange: ExchangeId; ok: boolean; count: number; last?: string; close?: number; ms: number; error?: string }> = [];
  for (const exchange of EXCHANGES) {
    const started = Date.now();
    try {
      const candles = await fetchCandles({ exchange, symbol: 'BTC', interval: '1h', limit: LIMIT, timeoutMs: 20_000 });
      checkCandles(exchange, candles);
      const last = candles[candles.length - 1];
      results.push({ exchange, ok: true, count: candles.length, last: last.isoTime, close: last.close, ms: Date.now() - started });
    } catch (err) {
      results.push({ exchange, ok: false, count: 0, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const hl = results.find((r) => r.exchange === 'hyperliquid');
  assert.ok(hl?.ok, `Hyperliquid live mainnet candle fetch must succeed: ${hl?.error ?? 'missing'}`);
  const okCount = results.filter((r) => r.ok).length;
  assert.ok(okCount >= 6, `Expected at least 6/10 exchanges to return live candles, got ${okCount}`);

  // 5. Cache reuse across repeated live calls returns the same client
  const before = getHyperliquidClientForTest();
  const repeat = await fetchCandles({ exchange: 'hyperliquid', symbol: 'ETH', interval: '15m', limit: 3 });
  assert.ok(repeat.length > 0 && repeat.length <= 3, 'repeated Hyperliquid ETH fetch must return candles');
  assert.equal(getHyperliquidClientForTest(), before, 'repeated calls must reuse the cached client');

  // 6. Formatters
  const sample = await fetchCandles({ exchange: 'hyperliquid', symbol: 'BTC', interval: '1h', limit: 2 });
  assert.ok(formatCandles(sample, 'csv').startsWith('exchange,symbol,interval,'), 'csv header');
  assert.equal(JSON.parse(formatCandles(sample, 'json')).length, sample.length, 'json output');
  assert.equal(formatCandles(sample, 'ndjson').split('\n').length, sample.length, 'ndjson output');
  assert.ok(formatCandles(sample, 'table').includes('TIME (UTC)'), 'table output');

  // 7. CLI checks
  const pkgVersion = (JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string }).version;
  assert.ok(existsSync(resolve('dist/cli.js')), 'dist/cli.js must exist (run npm run build first)');
  for (const flag of ['--version', '-v']) {
    const r = runCli([flag]);
    assert.equal(r.code, 0, `${flag} exit code`);
    assert.equal(r.stdout.trim(), pkgVersion, `${flag} must print package version`);
  }
  for (const flag of ['--help', '-h']) {
    const r = runCli([flag]);
    assert.equal(r.code, 0, `${flag} exit code`);
    assert.ok(r.stdout.includes('crypto-candles'), `${flag} must print usage`);
  }
  for (const args of [['--bogus'], ['--exchange'], ['--exchange='], ['--exchange', 'nope'], ['--limit', '0'], ['--limit=abc'], ['--interval', '7m'], ['--timeout', '1'], ['BTC'], ['--format', 'xml'], ['--symbol', '--limit']]) {
    const r = runCli(args);
    assert.equal(r.code, 2, `${args.join(' ')} must exit with code 2, got ${r.code}`);
  }

  // --flag=value form, live
  const eq = runCli(['--exchange=hyperliquid', '--symbol=BTC', '--limit=3', '--format=json', '--timeout=20000']);
  assert.equal(eq.code, 0, `--flag=value live run failed: ${eq.stderr}`);
  const eqRows = JSON.parse(eq.stdout) as Candle[];
  assert.ok(eqRows.length > 0 && eqRows.length <= 3, '--flag=value live run must return candles');

  // npx / symlink invocation through the realpathSync entry guard
  const linkDir = mkdtempSync(join(tmpdir(), 'crypto-candles-smoke-'));
  const link = join(linkDir, 'crypto-candles');
  symlinkSync(resolve('dist/cli.js'), link);
  const viaLink = execFileSync(link, ['--version'], { encoding: 'utf8' }).trim();
  assert.equal(viaLink, pkgVersion, 'symlinked bin must run the CLI');
  const viaLinkLive = execFileSync(link, ['-e', 'hyperliquid', '-s', 'ETH', '-l', '2', '-f', 'ndjson'], { encoding: 'utf8' }).trim();
  assert.ok(viaLinkLive.split('\n').length >= 1 && viaLinkLive.includes('"exchange":"hyperliquid"'), 'symlinked bin live fetch');

  resetExchangeClients();

  for (const r of results) {
    console.log(
      r.ok
        ? `  ok    ${r.exchange.padEnd(12)} candles=${r.count} last=${r.last} close=${r.close} (${r.ms}ms)`
        : `  FAIL  ${r.exchange.padEnd(12)} ${r.error} (${r.ms}ms)`,
    );
  }
  console.log(
    `SMOKE PASS: live=${okCount}/10 exchanges (Hyperliquid ok), validation=${badInputs.length}/${badInputs.length}, abort=1/1, cache=ok, formatters=4/4, cli=ok (v${pkgVersion}, symlink ok)`,
  );
}

main().catch((err) => {
  console.error('SMOKE FAIL:', err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
