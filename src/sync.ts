import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { formatCandles } from './format.js';
import { INTERVAL_MS, MAX_RANGE_CANDLES, fetchCandleRange, parseCandleTime } from './history.js';
import type { CandleGap, CandleRangeResult, CandleTime, FetchCandleRangeOptions } from './history.js';
import type { Candle, CandleInterval, ExchangeId } from './types.js';
import {
  ValidationError,
  assertAssetCode,
  assertExchange,
  assertInterval,
  assertLimit,
  assertTimeoutMs,
} from './validation.js';

export type DatasetFormat = 'csv' | 'json' | 'ndjson';

export interface DatasetSeries {
  exchange: ExchangeId;
  symbol: string;
  interval: CandleInterval;
  /** Inclusive start of the stored range, aligned to UTC. */
  start: number;
  /** Exclusive end of the stored range. */
  syncedUntil: number;
  file: string | null;
  sha256: string | null;
  candles: number;
  gaps: CandleGap[];
  missingCandles: number;
  lastError: string | null;
}

export interface DatasetManifest {
  version: 1;
  exchanges: ExchangeId[];
  symbols: string[];
  intervals: CandleInterval[];
  quote?: string;
  format: DatasetFormat;
  updatedAt: string;
  series: DatasetSeries[];
}

export interface SyncCandlesOptions {
  directory: string;
  exchanges?: ExchangeId[];
  symbols?: string[];
  intervals?: CandleInterval[];
  quote?: string;
  format?: DatasetFormat;
  /** Initial start. An earlier start backfills an existing dataset. */
  start?: CandleTime;
  /** Initial number of closed candles, 1 to 500. Defaults to 24. */
  limit?: number;
  /** Exclusive end. Defaults to the latest closed candle. */
  end?: CandleTime;
  /** Retry recorded gaps as well as downloading new candles. */
  repairGaps?: boolean;
  timeoutMs?: number;
  concurrency?: number;
  signal?: AbortSignal;
  /** Override the downloader, for example to use an application cache. */
  fetchRange?: (options: FetchCandleRangeOptions) => Promise<CandleRangeResult>;
}

export interface SyncCandlesResult {
  directory: string;
  series: Array<DatasetSeries & { added: number; requests: number }>;
  failed: number;
}

const MANIFEST = 'manifest.json';
const LOCK = '.sync.lock';

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function errorCode(e: unknown): string | undefined {
  return isObject(e) && typeof e.code === 'string' ? e.code : undefined;
}

function formatOf(value: unknown): DatasetFormat {
  if (value === 'csv' || value === 'json' || value === 'ndjson') return value;
  throw new ValidationError('sync format must be csv, json or ndjson.');
}

function array<T extends string>(value: readonly string[], parse: (s: string) => T, name: string): T[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError(name + ' must contain at least one value.');
  }
  return [...new Set(value.map(parse))];
}

const hash = (content: string): string => createHash('sha256').update(content).digest('hex');

async function atomicWrite(path: string, content: string): Promise<void> {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, content, 'utf8');
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

/** Read and validate the manifest of a candle dataset. */
export async function readCandleDataset(directory: string): Promise<DatasetManifest> {
  const path = join(resolve(directory), MANIFEST);
  let data: unknown;
  try {
    data = JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    if (errorCode(e) === 'ENOENT') throw e;
    throw new Error('Cannot read ' + path + ': ' + (e instanceof Error ? e.message : String(e)));
  }
  if (
    !isObject(data) ||
    data.version !== 1 ||
    !Array.isArray(data.exchanges) ||
    !Array.isArray(data.symbols) ||
    !Array.isArray(data.intervals) ||
    !Array.isArray(data.series)
  ) {
    throw new Error('Unsupported or invalid candle dataset: ' + path);
  }
  const exchanges = array(data.exchanges, assertExchange, 'exchanges');
  const symbols = array(data.symbols, (s) => assertAssetCode(s, 'symbol'), 'symbols');
  const intervals = array(data.intervals, (s) => assertInterval(s), 'intervals');
  const format = formatOf(data.format);
  const series: DatasetSeries[] = data.series.map((s: unknown) => {
    if (
      !isObject(s) ||
      typeof s.start !== 'number' ||
      typeof s.syncedUntil !== 'number' ||
      !(s.file === null || (typeof s.file === 'string' && /^[A-Za-z0-9_%.-]+\.(csv|json|ndjson)$/.test(s.file) && !s.file.startsWith('.'))) ||
      !(s.sha256 === null || typeof s.sha256 === 'string') ||
      typeof s.candles !== 'number' ||
      !Array.isArray(s.gaps) ||
      typeof s.missingCandles !== 'number' ||
      !(s.lastError === null || typeof s.lastError === 'string')
    ) {
      throw new Error('Invalid series in ' + path);
    }
    const gaps: CandleGap[] = s.gaps.map((g: unknown) => {
      if (
        !isObject(g) ||
        typeof g.start !== 'number' ||
        typeof g.end !== 'number' ||
        typeof g.missingCandles !== 'number'
      ) {
        throw new Error('Invalid gap in ' + path);
      }
      return {
        start: g.start,
        end: g.end,
        startTime: new Date(g.start).toISOString(),
        endTime: new Date(g.end).toISOString(),
        missingCandles: g.missingCandles,
      };
    });
    return {
      exchange: assertExchange(s.exchange),
      symbol: assertAssetCode(s.symbol, 'symbol'),
      interval: assertInterval(s.interval),
      start: s.start,
      syncedUntil: s.syncedUntil,
      file: s.file,
      sha256: s.sha256,
      candles: s.candles,
      gaps,
      missingCandles: s.missingCandles,
      lastError: s.lastError,
    };
  });
  return {
    version: 1,
    exchanges,
    symbols,
    intervals,
    ...(data.quote === undefined ? {} : { quote: assertAssetCode(data.quote, 'quote') }),
    format,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
    series,
  };
}

function parseCandles(content: string, format: DatasetFormat, series: DatasetSeries): Candle[] {
  let raw: unknown[];
  if (format === 'json') {
    const parsed: unknown = JSON.parse(content);
    if (!Array.isArray(parsed)) throw new Error('Invalid JSON candle data.');
    raw = parsed;
  } else if (format === 'ndjson') {
    raw = content.split('\n').filter(Boolean).map((line): unknown => JSON.parse(line));
  } else {
    const lines = content.split('\n').filter(Boolean);
    const header = lines.shift() ?? '';
    const keys = header.split(',');
    raw = lines.map((line) => {
      const cells = line.split(',');
      const row: Record<string, string | number> = {};
      keys.forEach((key, i) => {
        const cell = cells[i] ?? '';
        row[key] = ['exchange', 'symbol', 'interval', 'isoTime'].includes(key) ? cell : Number(cell);
      });
      return row;
    });
  }
  return raw.map((r) => {
    if (
      !isObject(r) ||
      r.exchange !== series.exchange ||
      typeof r.symbol !== 'string' ||
      r.interval !== series.interval ||
      typeof r.timestamp !== 'number' ||
      typeof r.isoTime !== 'string' ||
      ![r.timestamp, r.open, r.high, r.low, r.close, r.volume].every(
        (v) => typeof v === 'number' && Number.isFinite(v),
      )
    ) {
      throw new Error('Invalid stored candle.');
    }
    return {
      exchange: series.exchange,
      symbol: r.symbol,
      interval: series.interval,
      timestamp: r.timestamp,
      isoTime: r.isoTime,
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume),
    };
  });
}

/** Read one stored series and verify its checksum. */
export async function readCandleSeries(directory: string, index: number): Promise<Candle[]> {
  const manifest = await readCandleDataset(directory);
  const series = manifest.series[index];
  if (!series) throw new ValidationError('No dataset series at index ' + index + '.');
  return loadSeries(resolve(directory), series, manifest.format);
}

async function loadSeries(directory: string, series: DatasetSeries, format: DatasetFormat): Promise<Candle[]> {
  if (series.file === null) return [];
  const content = await readFile(join(directory, series.file), 'utf8');
  if (hash(content) !== series.sha256) {
    throw new Error('Checksum mismatch in ' + series.file + '; the stored file was left unchanged.');
  }
  return parseCandles(content, format, series);
}

function findGaps(candles: Candle[], start: number, end: number, step: number): CandleGap[] {
  const gaps: CandleGap[] = [];
  let expected = start;
  const add = (from: number, to: number): void => {
    if (to > from) {
      gaps.push({
        start: from,
        end: to,
        startTime: new Date(from).toISOString(),
        endTime: new Date(to).toISOString(),
        missingCandles: Math.round((to - from) / step),
      });
    }
  };
  for (const c of candles) {
    add(expected, c.timestamp);
    expected = c.timestamp + step;
  }
  add(expected, end);
  return gaps;
}

/**
 * Create or incrementally update a local dataset of closed candles for several
 * exchanges, symbols and intervals. Failed series keep their previously saved data.
 */
export async function syncCandleDataset(options: SyncCandlesOptions): Promise<SyncCandlesResult> {
  if (!options || typeof options.directory !== 'string' || options.directory.trim() === '') {
    throw new ValidationError('Provide a dataset directory.');
  }
  const directory = resolve(options.directory);
  const timeoutMs = assertTimeoutMs(options.timeoutMs);
  const concurrency = options.concurrency ?? 3;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) {
    throw new ValidationError('concurrency must be an integer from 1 to 10.');
  }
  if (options.start !== undefined && options.limit !== undefined) {
    throw new ValidationError('limit cannot be combined with start.');
  }
  const requestedStart = options.start === undefined ? undefined : parseCandleTime(options.start, 'start');
  const requestedEnd = options.end === undefined ? undefined : parseCandleTime(options.end, 'end');
  const initialLimit = assertLimit(options.limit);
  const fetchRange = options.fetchRange ?? fetchCandleRange;
  const now = Date.now();
  if (requestedStart !== undefined && requestedStart > now) {
    throw new ValidationError('start must not be in the future.');
  }

  await mkdir(directory, { recursive: true });
  const lockPath = join(directory, LOCK);
  let lock;
  try {
    lock = await open(lockPath, 'wx');
  } catch (e) {
    if (errorCode(e) === 'EEXIST') {
      throw new Error('Another sync is using ' + directory + '. If no sync is running, remove ' + lockPath + '.');
    }
    throw e;
  }

  try {
    await lock.writeFile(String(process.pid) + '\n');
    let existing: DatasetManifest | undefined;
    try {
      existing = await readCandleDataset(directory);
    } catch (e) {
      if (errorCode(e) !== 'ENOENT') throw e;
    }
    if (!existing && (await readdir(directory)).some((name) => name !== LOCK)) {
      throw new ValidationError('The directory is not empty and has no candle manifest: ' + directory);
    }

    const select = <T extends string>(
      requested: readonly string[] | undefined,
      saved: T[] | undefined,
      fallback: T[],
      parse: (s: string) => T,
      name: string,
    ): T[] => {
      if (requested === undefined) return saved ?? fallback;
      const values = array(requested, parse, name);
      if (saved && (values.length !== saved.length || values.some((v) => !saved.includes(v)))) {
        throw new ValidationError(name + ' differ from the existing dataset. Use another directory or omit this option.');
      }
      return saved ?? values;
    };

    const parseSymbol = (value: string): string => assertAssetCode(value, 'symbol').toUpperCase();
    const exchanges = select(options.exchanges, existing?.exchanges, ['hyperliquid'], assertExchange, 'exchanges');
    const symbols = select(options.symbols, existing?.symbols, ['BTC'], parseSymbol, 'symbols');
    const intervals = select(options.intervals, existing?.intervals, ['1h'], (s) => assertInterval(s), 'intervals');
    const format = options.format === undefined ? existing?.format ?? 'csv' : formatOf(options.format);
    const quote = options.quote === undefined
      ? existing?.quote
      : assertAssetCode(options.quote, 'quote').toUpperCase();
    if (existing && format !== existing.format) {
      throw new ValidationError('format differs from the existing dataset. Use another directory.');
    }
    if (existing && options.quote !== undefined && quote !== existing.quote) {
      throw new ValidationError('quote differs from the existing dataset. Use another directory.');
    }
    if (existing && options.limit !== undefined) {
      throw new ValidationError('limit applies only to a new dataset. Use start to backfill earlier candles.');
    }
    if (exchanges.length * symbols.length * intervals.length > 200) {
      throw new ValidationError('A dataset can contain at most 200 series.');
    }

    const manifest: DatasetManifest = existing ?? {
      version: 1,
      exchanges,
      symbols,
      intervals,
      ...(quote === undefined ? {} : { quote }),
      format,
      updatedAt: new Date(now).toISOString(),
      series: exchanges.flatMap((exchange) =>
        symbols.flatMap((symbol) =>
          intervals.map((interval): DatasetSeries => {
            const step = INTERVAL_MS[interval];
            const stop = Math.floor(Math.min(requestedEnd ?? now, now) / step) * step;
            const start = requestedStart === undefined
              ? Math.max(0, stop - initialLimit * step)
              : Math.ceil(Math.max(0, requestedStart) / step) * step;
            return {
              exchange,
              symbol,
              interval,
              start,
              syncedUntil: start,
              file: null,
              sha256: null,
              candles: 0,
              gaps: [],
              missingCandles: 0,
              lastError: null,
            };
          }),
        ),
      ),
    };

    const targets = manifest.series.map((s, index) => {
      const step = INTERVAL_MS[s.interval];
      const stop = Math.floor(Math.min(requestedEnd ?? now, now) / step) * step;
      if (existing && requestedEnd !== undefined && stop < s.syncedUntil) {
        throw new ValidationError('end is before the end of the existing dataset.');
      }
      const alignedStart = requestedStart === undefined
        ? s.start
        : Math.ceil(Math.max(0, requestedStart) / step) * step;
      if (existing && requestedStart !== undefined && alignedStart > s.start) {
        throw new ValidationError('start is after the start of the existing dataset; only earlier starts can be backfilled.');
      }
      const start = existing && requestedStart === undefined ? s.start : alignedStart;
      if (stop < start && requestedEnd !== undefined && !existing) {
        throw new ValidationError('start must be before end.');
      }
      if (requestedEnd !== undefined && !existing && requestedStart !== undefined && requestedStart >= requestedEnd) {
        throw new ValidationError('start must be before end.');
      }
      return { index, start, stop: Math.max(stop, s.syncedUntil) };
    });

    let saving = Promise.resolve();
    const saveManifest = (): Promise<void> => {
      saving = saving.then(async () => {
        manifest.updatedAt = new Date().toISOString();
        await atomicWrite(join(directory, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
      });
      return saving;
    };
    await saveManifest();

    const results: SyncCandlesResult['series'] = new Array(manifest.series.length);
    let next = 0;
    let failed = 0;

    const worker = async (): Promise<void> => {
      while (next < targets.length) {
        const target = targets[next++];
        const previous = manifest.series[target.index];
        let added = 0;
        let requests = 0;
        try {
          if (options.signal?.aborted) throw new Error('Sync aborted.');
          const stored = await loadSeries(directory, previous, manifest.format);
          const merged = new Map(stored.map((c) => [c.timestamp, c]));
          const ranges: Array<[number, number]> = [];
          if (target.start < previous.start) ranges.push([target.start, previous.start]);
          if (previous.syncedUntil < target.stop) ranges.push([previous.syncedUntil, target.stop]);
          if (options.repairGaps) {
            for (const gap of previous.gaps) ranges.push([gap.start, gap.end]);
          }
          const step = INTERVAL_MS[previous.interval];
          for (const [from, to] of ranges) {
            for (let cursor = from; cursor < to; cursor += MAX_RANGE_CANDLES * step) {
              if (options.signal?.aborted) throw new Error('Sync aborted.');
              const end = Math.min(to, cursor + MAX_RANGE_CANDLES * step);
              const result = await fetchRange({
                exchange: previous.exchange,
                symbol: previous.symbol,
                interval: previous.interval,
                ...(manifest.quote === undefined ? {} : { quote: manifest.quote }),
                start: cursor,
                end,
                closedOnly: true,
                timeoutMs,
                ...(options.signal ? { signal: options.signal } : {}),
              });
              requests += result.requests;
              for (const c of result.candles) {
                if (c.timestamp >= cursor && c.timestamp < end) merged.set(c.timestamp, c);
              }
            }
          }
          const candles = [...merged.values()].sort((a, b) => a.timestamp - b.timestamp);
          added = candles.length - stored.length;
          let updated: DatasetSeries = {
            ...previous,
            start: target.start,
            syncedUntil: target.stop,
            lastError: null,
          };
          if (ranges.length > 0) {
            const content = formatCandles(candles, manifest.format) + (candles.length && manifest.format !== 'json' ? '\n' : '');
            const digest = hash(content);
            const base = [
              String(target.index + 1).padStart(3, '0'),
              previous.exchange,
              encodeURIComponent(previous.symbol).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16)),
              previous.interval,
              digest.slice(0, 12),
            ].join('_');
            const file = base + '.' + manifest.format;
            const gaps = findGaps(candles, target.start, target.stop, step);
            await atomicWrite(join(directory, file), content);
            updated = {
              ...updated,
              file,
              sha256: digest,
              candles: candles.length,
              gaps,
              missingCandles: gaps.reduce((sum, g) => sum + g.missingCandles, 0),
            };
          }
          manifest.series[target.index] = updated;
          if (ranges.length > 0 || previous.lastError !== null) await saveManifest();
          if (previous.file && previous.file !== updated.file) {
            await rm(join(directory, previous.file), { force: true });
          }
          results[target.index] = { ...updated, added, requests };
        } catch (e) {
          failed++;
          const committed = manifest.series[target.index];
          const failedSeries = {
            ...committed,
            lastError: e instanceof Error ? e.message : String(e),
          };
          manifest.series[target.index] = failedSeries;
          await saveManifest();
          results[target.index] = { ...failedSeries, added: 0, requests };
        }
      }
    };
    const outcomes = await Promise.allSettled(
      Array.from({ length: Math.min(concurrency, Math.max(1, targets.length)) }, worker),
    );
    await saving;
    for (const o of outcomes) if (o.status === 'rejected') throw o.reason;
    return { directory, series: results, failed };
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}

// Keep the list of supported dataset formats available to callers.
export const DATASET_FORMATS: readonly DatasetFormat[] = ['csv', 'json', 'ndjson'];
