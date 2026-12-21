import type { CandleInterval } from '@siebly/hyperliquid-api';
import { getHyperliquidClient, getPublicClient } from './clients.js';
import {
  assertValidCandleInterval,
  assertValidPositiveInt,
  assertValidSymbol,
  assertValidTimeoutMs,
  isCandleInterval,
  isExchangeId,
  isValidEthereumAddress,
  normalizeBase,
  resolveExchanges,
} from './validation.js';
import {
  ALL_EXCHANGES,
  type BookLevel,
  type Candle,
  type CrossExchangeSpread,
  type ExchangeFailure,
  type ExchangeId,
  type ExchangeInfo,
  type ExchangeTicker,
  type HyperliquidAccountSummary,
  type HyperliquidPerpSummary,
  type NormalizedOrderBook,
} from './types.js';

export const EXCHANGE_INFOS: ReadonlyArray<ExchangeInfo> = [
  { id: 'hyperliquid', name: 'Hyperliquid', sdk: '@siebly/hyperliquid-api', marketFormat: 'BTC-PERP' },
  { id: 'binance', name: 'Binance', sdk: 'binance', marketFormat: 'BTCUSDT' },
  { id: 'bybit', name: 'Bybit', sdk: 'bybit-api', marketFormat: 'BTCUSDT' },
  { id: 'okx', name: 'OKX', sdk: 'okx-api', marketFormat: 'BTC-USDT' },
  { id: 'bitget', name: 'Bitget', sdk: 'bitget-api', marketFormat: 'BTCUSDT' },
  { id: 'kucoin', name: 'KuCoin', sdk: 'kucoin-api', marketFormat: 'BTC-USDT' },
  { id: 'gateio', name: 'Gate.io', sdk: 'gateio-api', marketFormat: 'BTC_USDT' },
  { id: 'coinbase', name: 'Coinbase', sdk: 'coinbase-api', marketFormat: 'BTC-USD' },
  { id: 'kraken', name: 'Kraken', sdk: '@siebly/kraken-api', marketFormat: 'XBTUSD' },
  { id: 'htx', name: 'HTX', sdk: '@siebly/htx-api', marketFormat: 'btcusdt' },
];

export {
  isCandleInterval,
  isExchangeId,
  isValidEthereumAddress,
  normalizeBase,
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        if (timer) clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      },
    );
  });
}

const INTERVAL_MS: Record<CandleInterval, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '8h': 28_800_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '3d': 259_200_000,
  '1w': 604_800_000,
  '1M': 2_592_000_000,
};

export function round(value: number, dp = 2): number {
  const factor = 10 ** dp;
  return Math.round(value * factor) / factor;
}



function parseTupleLevels(rows: ReadonlyArray<ReadonlyArray<string | number>>): BookLevel[] {
  const levels: BookLevel[] = [];
  for (const row of rows) {
    const price = Number(row[0]);
    const size = Number(row[1]);
    if (Number.isFinite(price) && Number.isFinite(size) && price > 0 && size > 0) {
      levels.push({ price, size });
    }
  }
  return levels;
}

export function finalizeBook(
  exchange: ExchangeId,
  market: string,
  symbol: string,
  bids: ReadonlyArray<BookLevel>,
  asks: ReadonlyArray<BookLevel>,
  started: number,
): NormalizedOrderBook {
  const bestBid = bids[0]?.price;
  const bestAsk = asks[0]?.price;
  const spreadBps =
    bestBid !== undefined && bestAsk !== undefined && bestBid > 0
      ? round(((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 10_000, 3)
      : null;
  const topBidDepthUsd = round(bids.reduce((sum, l) => sum + l.price * l.size, 0), 2);
  const topAskDepthUsd = round(asks.reduce((sum, l) => sum + l.price * l.size, 0), 2);
  return {
    exchange,
    market,
    symbol,
    bids,
    asks,
    spreadBps,
    topBidDepthUsd,
    topAskDepthUsd,
    latencyMs: Math.round(performance.now() - started),
    timestampMs: Date.now(),
  };
}

export async function fetchOrderBook(
  exchange: ExchangeId,
  rawSymbol: string,
  rawDepth = 10,
): Promise<NormalizedOrderBook> {
  if (!isExchangeId(exchange)) {
    throw new Error(`Unknown exchange "${String(exchange)}". Supported: ${ALL_EXCHANGES.join(', ')}.`);
  }
  const base = assertValidSymbol(rawSymbol);
  const depth = assertValidPositiveInt('depth', Math.round(rawDepth), 1, 50);
  const started = performance.now();

  switch (exchange) {
    case 'hyperliquid': {
      const book = await getHyperliquidClient().getOrderBook({ coin: base });
      if (!book?.levels) {
        throw new Error(`No order book returned for ${base} on Hyperliquid`);
      }
      const [rawBids, rawAsks] = book.levels;
      return finalizeBook(
        exchange,
        `${base}-PERP`,
        base,
        rawBids.slice(0, depth).map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
        rawAsks.slice(0, depth).map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
        started,
      );
    }

    case 'binance': {
      const client = getPublicClient('binance');
      const market = `${base}USDT`;
      const book = await client.getOrderBook({ symbol: market, limit: Math.min(depth, 100) });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(book.bids).slice(0, depth),
        parseTupleLevels(book.asks).slice(0, depth),
        started,
      );
    }

    case 'bybit': {
      const client = getPublicClient('bybit');
      const market = `${base}USDT`;
      const res = await client.getOrderbook({
        category: 'spot',
        symbol: market,
        limit: Math.min(depth, 100),
      });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(res.result.b).slice(0, depth),
        parseTupleLevels(res.result.a).slice(0, depth),
        started,
      );
    }

    case 'okx': {
      const client = getPublicClient('okx');
      const market = `${base}-USDT`;
      const books = await client.getOrderBook({ instId: market, sz: String(Math.min(depth, 100)) });
      const first = books[0];
      if (!first) {
        throw new Error(`No order book returned for ${market} on OKX`);
      }
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(first.bids).slice(0, depth),
        parseTupleLevels(first.asks).slice(0, depth),
        started,
      );
    }

    case 'bitget': {
      const client = getPublicClient('bitget');
      const market = `${base}USDT`;
      const res = await client.getSpotOrderBookDepth({
        symbol: market,
        type: 'step0',
        limit: String(Math.min(depth, 100)),
      });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(res.data.bids).slice(0, depth),
        parseTupleLevels(res.data.asks).slice(0, depth),
        started,
      );
    }

    case 'kucoin': {
      const client = getPublicClient('kucoin');
      const market = `${base}-USDT`;
      const res = await client.getOrderBookLevel100({ symbol: market });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(res.data.bids).slice(0, depth),
        parseTupleLevels(res.data.asks).slice(0, depth),
        started,
      );
    }

    case 'gateio': {
      const client = getPublicClient('gateio');
      const market = `${base}_USDT`;
      const book = await client.getSpotOrderBook({
        currency_pair: market,
        limit: Math.min(depth, 100),
      });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(book.bids).slice(0, depth),
        parseTupleLevels(book.asks).slice(0, depth),
        started,
      );
    }

    case 'coinbase': {
      const client = getPublicClient('coinbase');
      const market = `${base}-USD`;
      const res = await client.getPublicProductBook({
        product_id: market,
        limit: Math.min(depth, 100),
      });
      return finalizeBook(
        exchange,
        market,
        base,
        res.pricebook.bids
          .slice(0, depth)
          .map((l) => ({ price: Number(l.price), size: Number(l.size) })),
        res.pricebook.asks
          .slice(0, depth)
          .map((l) => ({ price: Number(l.price), size: Number(l.size) })),
        started,
      );
    }

    case 'kraken': {
      const client = getPublicClient('kraken');
      const krakenBase = base === 'BTC' ? 'XBT' : base;
      const market = `${krakenBase}USD`;
      const res = await client.getOrderBook({ pair: market, count: Math.min(depth, 100) });
      const pairKey = Object.keys(res.result)[0];
      if (!pairKey) {
        throw new Error(`No order book returned for ${market} on Kraken`);
      }
      const book = res.result[pairKey];
      if (!book) {
        throw new Error(`No order book data for ${pairKey} on Kraken`);
      }
      return finalizeBook(
        exchange,
        pairKey,
        base,
        parseTupleLevels(book.bids).slice(0, depth),
        parseTupleLevels(book.asks).slice(0, depth),
        started,
      );
    }

    case 'htx': {
      const client = getPublicClient('htx');
      const market = `${base.toLowerCase()}usdt`;
      const res = await client.getMarketDepth({ symbol: market, type: 'step0', depth: 20 });
      return finalizeBook(
        exchange,
        market.toUpperCase(),
        base,
        parseTupleLevels(res.tick.bids).slice(0, depth),
        parseTupleLevels(res.tick.asks).slice(0, depth),
        started,
      );
    }
  }
}

export async function fetchCrossExchangeSpread(
  rawSymbol: string,
  exchanges?: ReadonlyArray<ExchangeId>,
  options?: { timeoutMs?: number },
): Promise<CrossExchangeSpread> {
  const symbol = assertValidSymbol(rawSymbol);
  const targets = resolveExchanges(exchanges);
  const timeoutMs = assertValidTimeoutMs(options?.timeoutMs, 15_000);
  const settled = await Promise.allSettled(
    targets.map((exchange) =>
      withTimeout(fetchOrderBook(exchange, symbol, 5), timeoutMs, `${exchange} order book`),
    ),
  );

  const tickers: ExchangeTicker[] = [];
  const errors: ExchangeFailure[] = [];

  settled.forEach((result, index) => {
    const exchange = targets[index];
    if (!exchange) return;

    if (result.status === 'rejected') {
      const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
      errors.push({ exchange, message: reason });
      return;
    }

    const book = result.value;
    const bestBid = book.bids[0]?.price;
    const bestAsk = book.asks[0]?.price;
    if (bestBid === undefined || bestAsk === undefined || bestBid <= 0 || bestAsk <= 0) {
      errors.push({ exchange, message: 'Empty top-of-book levels' });
      return;
    }

    const midPrice = round((bestBid + bestAsk) / 2, 4);
    const spreadBps = round(((bestAsk - bestBid) / midPrice) * 10_000, 3);
    tickers.push({
      exchange,
      market: book.market,
      symbol,
      bestBid,
      bestAsk,
      midPrice,
      spreadBps,
      latencyMs: book.latencyMs,
    });
  });

  tickers.sort((a, b) => a.midPrice - b.midPrice);

  let bestBidExchange: ExchangeId | null = null;
  let bestBidPrice: number | null = null;
  let bestAskExchange: ExchangeId | null = null;
  let bestAskPrice: number | null = null;

  for (const ticker of tickers) {
    if (bestBidPrice === null || ticker.bestBid > bestBidPrice) {
      bestBidPrice = ticker.bestBid;
      bestBidExchange = ticker.exchange;
    }
    if (bestAskPrice === null || ticker.bestAsk < bestAskPrice) {
      bestAskPrice = ticker.bestAsk;
      bestAskExchange = ticker.exchange;
    }
  }

  const lowest = tickers[0];
  const highest = tickers[tickers.length - 1];
  const crossExchangeSpreadBps =
    lowest && highest && lowest.midPrice > 0
      ? round(((highest.midPrice - lowest.midPrice) / lowest.midPrice) * 10_000, 3)
      : null;

  return {
    symbol,
    tickers,
    errors,
    bestBidExchange,
    bestBidPrice,
    bestAskExchange,
    bestAskPrice,
    crossExchangeSpreadBps,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchHyperliquidPerps(options?: {
  coins?: ReadonlyArray<string>;
  sort?: 'openInterest' | 'funding' | 'volume';
  limit?: number;
}): Promise<HyperliquidPerpSummary[]> {
  const normalized = (options?.coins ?? []).map((c) => normalizeBase(c)).filter((c) => c.length > 0);
  const wanted = new Set(normalized);
  const [meta, contexts] = await getHyperliquidClient().getPerpAssetContexts();
  const rows: HyperliquidPerpSummary[] = [];

  meta.universe.forEach((asset, index) => {
    const ctx = contexts[index];
    if (!ctx || (wanted.size > 0 && !wanted.has(asset.name))) return;
    const markPrice = Number(ctx.markPx);
    const fundingRateHourly = Number(ctx.funding);
    rows.push({
      coin: asset.name,
      markPrice,
      oraclePrice: Number(ctx.oraclePx),
      fundingRateHourly,
      fundingAprPercent: round(fundingRateHourly * 24 * 365 * 100, 4),
      openInterestUsd: round(Number(ctx.openInterest) * markPrice, 2),
      dayVolumeUsd: round(Number(ctx.dayNtlVlm), 2),
    });
  });

  const sortBy = options?.sort ?? 'openInterest';
  if (sortBy === 'funding') {
    rows.sort((a, b) => Math.abs(b.fundingAprPercent) - Math.abs(a.fundingAprPercent));
  } else if (sortBy === 'volume') {
    rows.sort((a, b) => b.dayVolumeUsd - a.dayVolumeUsd);
  } else {
    rows.sort((a, b) => b.openInterestUsd - a.openInterestUsd);
  }

  const limit = options?.limit;
  return limit !== undefined ? rows.slice(0, Math.max(1, Math.min(limit, 500))) : rows;
}

export async function fetchHyperliquidCandles(
  rawCoin: string,
  interval: CandleInterval = '1h',
  rawLimit = 24,
): Promise<Candle[]> {
  const coin = normalizeBase(rawCoin);
  const limit = Math.max(1, Math.min(rawLimit, 500));
  const endTime = Date.now();
  const startTime = endTime - INTERVAL_MS[interval] * (limit + 2);
  const rows = await getHyperliquidClient().getCandles({ coin, interval, startTime, endTime });

  return rows.slice(-limit).map((bar) => ({
    openTime: bar.t,
    closeTime: bar.T,
    open: Number(bar.o),
    high: Number(bar.h),
    low: Number(bar.l),
    close: Number(bar.c),
    volume: Number(bar.v),
    trades: bar.n,
  }));
}

export async function fetchHyperliquidAccount(address: string): Promise<HyperliquidAccountSummary> {
  const summary = await getHyperliquidClient().getPerpAccountSummary({ user: address });
  return {
    address,
    accountValue: Number(summary.marginSummary.accountValue),
    totalNotional: Number(summary.marginSummary.totalNtlPos),
    withdrawable: Number(summary.withdrawable),
    positions: summary.assetPositions.map(({ position }) => ({
      coin: position.coin,
      size: Number(position.szi),
      entryPrice: position.entryPx ? Number(position.entryPx) : null,
      positionValue: Number(position.positionValue),
      unrealizedPnl: Number(position.unrealizedPnl),
    })),
  };
}


import {
  WebsocketClient as HyperliquidWsClient,
  type DefaultLogger,
  type WebsocketMessageEvent,
} from '@siebly/hyperliquid-api';
import type { WsMidSnapshot } from './types.js';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;


const silentLogger: DefaultLogger = {
  trace: () => {},
  info: () => {},
  error: () => {},
};

/**
 * Opens a short-lived @siebly/hyperliquid-api WebsocketClient, waits for the
 * first allMids snapshot, and cleanly closes all sockets before resolving.
 */
export async function captureHyperliquidMidsSnapshot(
  rawSymbol: string,
  timeoutMs = 12_000,
): Promise<WsMidSnapshot> {
  const symbol = normalizeBase(rawSymbol);
  const ws = new HyperliquidWsClient({}, silentLogger);

  return new Promise<WsMidSnapshot>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      ws.closeAll();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for Hyperliquid allMids snapshot`));
    }, timeoutMs);

    ws.on('message', (event: WebsocketMessageEvent) => {
      if (settled || event.channel !== 'allMids') return;
      const parsed: Record<string, number> = {};
      for (const [coin, px] of Object.entries(event.data.mids)) {
        const val = Number(px);
        if (Number.isFinite(val)) parsed[coin] = val;
      }
      const totalCoins = Object.keys(parsed).length;
      if (totalCoins === 0) return;

      const sampleCoins = Array.from(new Set([symbol, 'BTC', 'ETH', 'SOL', 'HYPE']));
      const sampleMids: Record<string, number> = {};
      for (const coin of sampleCoins) {
        const mid = parsed[coin];
        if (mid !== undefined) sampleMids[coin] = mid;
      }

      settled = true;
      cleanup();
      resolve({
        symbol,
        symbolMid: parsed[symbol] ?? null,
        totalCoins,
        sampleMids,
        receivedAt: new Date().toISOString(),
      });
    });

    ws.on('exception', (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    });

    ws.subscribe({ type: 'allMids' }).catch((err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}
