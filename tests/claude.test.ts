
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildCandleQuestionPrompt,
  formatCandleQuestionResult,
  installClaudeCodeSkill,
  parseCandleQuestionAnswer,
  type CandleQuestionContext,
} from '../src/claude.js';

const context: CandleQuestionContext = {
  question: 'How did Bitcoin change?',
  source: 'dataset',
  markets: [{
    id: 'hyperliquid:BTC:1h',
    exchange: 'hyperliquid',
    symbol: 'BTC',
    interval: '1h',
    count: 2,
    missingCandles: 0,
    warnings: [],
    firstTime: '2026-01-01T00:00:00.000Z',
    lastTime: '2026-01-01T02:00:00.000Z',
    firstOpen: 100,
    lastClose: 110,
    high: 110,
    low: 100,
    returnPercent: 10,
    maxDrawdownPercent: 0,
    volume: 3,
    recentCandles: [],
  }],
  errors: [],
};

function response(findings: unknown = [{ text: 'Bitcoin rose 10%.', markets: ['hyperliquid:BTC:1h'] }]) {
  return JSON.stringify({
    is_error: false,
    structured_output: { answer: 'Bitcoin rose.', findings, limitations: ['Short sample.'] },
  });
}

test('Claude prompt includes the question and market data', () => {
  const prompt = buildCandleQuestionPrompt(context);
  assert.deepEqual(JSON.parse(prompt.split('\n').pop()!), context);
});

test('Claude answers retain valid market citations and remove terminal controls', () => {
  const result = parseCandleQuestionAnswer(response([
    { text: 'Bitcoin\u001b rose.', markets: ['hyperliquid:BTC:1h', 'hyperliquid:BTC:1h'] },
  ]), context);
  assert.deepEqual(result.findings[0], { text: 'Bitcoin rose.', markets: ['hyperliquid:BTC:1h'] });
  const text = formatCandleQuestionResult({
    ...result,
    errors: [{ exchange: 'okx', symbol: 'BTC', message: 'Unavailable' }],
  });
  assert.match(text, /hyperliquid:BTC:1h/);
  assert.match(text, /okx BTC: Unavailable/);
});

test('Claude answers reject unknown citations and malformed responses', () => {
  assert.throws(() => parseCandleQuestionAnswer(response([{ text: 'x', markets: ['binance:BTC:1h'] }]), context), /not supplied/);
  assert.throws(() => parseCandleQuestionAnswer(response([{ text: 'x', markets: [] }]), context), /without a market/);
  assert.throws(() => parseCandleQuestionAnswer('bad', context), /did not return JSON/);
  assert.throws(() => parseCandleQuestionAnswer('{"is_error":true,"result":"Sign in"}', context), /Sign in/);
  assert.throws(() => parseCandleQuestionAnswer('{}', context), /structured_output/);
});

test('Claude Code skill installation does not overwrite files or follow symbolic links', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'candles-skill-'));
  try {
    const path = await installClaudeCodeSkill(dir);
    const original = readFileSync(path, 'utf8');
    assert.match(original, /name: crypto-candles/);
    await assert.rejects(installClaudeCodeSkill(dir), /EEXIST/);
    assert.equal(readFileSync(path, 'utf8'), original);
    const other = join(dir, 'other');
    mkdirSync(other);
    symlinkSync(join(dir, '.claude'), join(other, '.claude'));
    await assert.rejects(installClaudeCodeSkill(other), /Cannot install/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ask CLI rejects invalid options before downloading data', () => {
  const cli = resolve('dist/cli.js');
  for (const args of [
    ['ask'],
    ['ask', 'Question', '--exchange', 'unknown'],
    ['ask', 'Question', '--exchange', 'hyperliquid', '--exchanges', 'all'],
    ['ask', 'Question', '--limit', '0'],
    ['ask', 'Question', '--format', 'csv'],
    ['ask', 'Question', '--prompt-only', '--format', 'text'],
    ['claude-skill', 'one', 'two'],
  ]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 2, args.join(' ') + ': ' + result.stderr);
  }
  const dir = mkdtempSync(join(tmpdir(), 'candles-out-'));
  try {
    const out = join(dir, 'answer.txt');
    writeFileSync(out, 'keep');
    const result = spawnSync(process.execPath, [cli, 'ask', 'Question', '--out', out], { encoding: 'utf8' });
    assert.equal(result.status, 2);
    assert.equal(readFileSync(out, 'utf8'), 'keep');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
