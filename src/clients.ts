import { RestClient as HyperliquidClient } from '@siebly/hyperliquid-api';
import { MainClient as BinanceClient } from 'binance';
import { RestClientV5 as BybitClient } from 'bybit-api';
import { RestClient as OkxClient } from 'okx-api';
import { RestClientV2 as BitgetClient } from 'bitget-api';
import { SpotClient as KucoinSpotClient } from 'kucoin-api';
import { RestClient as GateClient } from 'gateio-api';
import { CBAdvancedTradeClient as CoinbaseClient } from 'coinbase-api';
import { SpotClient as KrakenSpotClient } from '@siebly/kraken-api';
import { FuturesClient as HtxFuturesClient } from '@siebly/htx-api';

/**
 * Lazy per-exchange cache of Siebly SDK clients. Each client is created on first
 * use with the SDK defaults (the SDKs own their base URLs and transport) and
 * reused by every later call for the same exchange.
 */
interface ExchangeClientCache {
  hyperliquid?: HyperliquidClient;
  binance?: BinanceClient;
  bybit?: BybitClient;
  okx?: OkxClient;
  bitget?: BitgetClient;
  kucoin?: KucoinSpotClient;
  gateio?: GateClient;
  coinbase?: CoinbaseClient;
  kraken?: KrakenSpotClient;
  htx?: HtxFuturesClient;
}

const cache: ExchangeClientCache = {};

export function getHyperliquidClient(): HyperliquidClient {
  return (cache.hyperliquid ??= new HyperliquidClient());
}

export function getBinanceClient(): BinanceClient {
  return (cache.binance ??= new BinanceClient());
}

export function getBybitClient(): BybitClient {
  return (cache.bybit ??= new BybitClient());
}

export function getOkxClient(): OkxClient {
  return (cache.okx ??= new OkxClient());
}

export function getBitgetClient(): BitgetClient {
  return (cache.bitget ??= new BitgetClient());
}

export function getKucoinClient(): KucoinSpotClient {
  return (cache.kucoin ??= new KucoinSpotClient());
}

export function getGateioClient(): GateClient {
  return (cache.gateio ??= new GateClient());
}

export function getCoinbaseClient(): CoinbaseClient {
  return (cache.coinbase ??= new CoinbaseClient());
}

export function getKrakenClient(): KrakenSpotClient {
  return (cache.kraken ??= new KrakenSpotClient());
}

export function getHtxClient(): HtxFuturesClient {
  return (cache.htx ??= new HtxFuturesClient());
}

/** Drop every cached client so the next call creates fresh SDK instances. */
export function resetExchangeClients(): void {
  for (const key of Object.keys(cache) as (keyof ExchangeClientCache)[]) {
    cache[key] = undefined;
  }
}
