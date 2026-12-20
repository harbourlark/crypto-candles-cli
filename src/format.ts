import type { Candle, OutputFormat } from './types.js';

export function formatCandles(candles: Candle[], format: OutputFormat): string {
  switch (format) {
    case 'json':
      return JSON.stringify(candles, null, 2);
    case 'ndjson':
      return candles.map((c) => JSON.stringify(c)).join('\n');
    case 'csv': {
      const header = 'exchange,symbol,interval,timestamp,isoTime,open,high,low,close,volume';
      const rows = candles.map((c) =>
        [c.exchange, c.symbol, c.interval, c.timestamp, c.isoTime, c.open, c.high, c.low, c.close, c.volume].join(','),
      );
      return [header, ...rows].join('\n');
    }
    case 'table': {
      if (candles.length === 0) return 'No candles returned.';
      const header = 'TIME (UTC)               | OPEN         | HIGH         | LOW          | CLOSE        | VOLUME';
      const sep = '-'.repeat(header.length);
      const rows = candles.map((c) =>
        [
          c.isoTime.padEnd(24),
          c.open.toFixed(4).padStart(12),
          c.high.toFixed(4).padStart(12),
          c.low.toFixed(4).padStart(12),
          c.close.toFixed(4).padStart(12),
          c.volume.toFixed(4).padStart(12),
        ].join(' | '),
      );
      return [header, sep, ...rows].join('\n');
    }
  }
}
