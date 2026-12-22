import type {
  Candle,
  CrossExchangeSpread,
  ExchangeId,
  HyperliquidPerpSummary,
  NormalizedOrderBook,
} from './types.js';

export type OrderBookSkew = 'bid' | 'ask' | 'balanced';

export interface OrderBookImbalance {
  readonly exchange: ExchangeId;
  readonly market: string;
  readonly symbol: string;
  readonly levelsEvaluated: number;
  readonly bidNotionalUsd: number;
  readonly askNotionalUsd: number;
  readonly totalNotionalUsd: number;
  readonly imbalanceRatio: number;
  readonly skew: OrderBookSkew;
  readonly midPrice: number | null;
  readonly spreadBps: number | null;
}

export interface CrossExchangeSpreadSummary {
  readonly symbol: string;
  readonly reportingCount: number;
  readonly errorCount: number;
  readonly medianMidPrice: number | null;
  readonly meanMidPrice: number | null;
  readonly minMidPrice: number | null;
  readonly maxMidPrice: number | null;
  readonly dispersionBps: number | null;
  readonly tightestExchange: ExchangeId | null;
  readonly tightestSpreadBps: number | null;
  readonly widestExchange: ExchangeId | null;
  readonly widestSpreadBps: number | null;
  readonly bestBidExchange: ExchangeId | null;
  readonly bestAskExchange: ExchangeId | null;
  readonly crossExchangeSpreadBps: number | null;
}

export interface CandleSummary {
  readonly count: number;
  readonly openTime: number;
  readonly closeTime: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly changePercent: number;
  readonly rangePercent: number;
  readonly totalVolume: number;
  readonly totalTrades: number;
  readonly vwap: number | null;
}

export interface HyperliquidFundingExtremes {
  readonly evaluatedCount: number;
  readonly highestPositive: ReadonlyArray<HyperliquidPerpSummary>;
  readonly mostNegative: ReadonlyArray<HyperliquidPerpSummary>;
  readonly averageFundingAprPercent: number | null;
  readonly totalOpenInterestUsd: number;
  readonly totalDayVolumeUsd: number;
}

function roundTo(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Pure zero-network L2 order book depth and bid/ask imbalance calculation.
 * Returns an imbalance ratio in [-1, 1] where positive values indicate bid-heavy depth.
 */
export function computeOrderBookImbalance(
  book: NormalizedOrderBook,
  levels = 5,
): OrderBookImbalance {
  const limit = Number.isInteger(levels) && levels > 0 ? levels : 5;
  const bids = book.bids.slice(0, limit);
  const asks = book.asks.slice(0, limit);

  let bidNotionalUsd = 0;
  for (const level of bids) {
    bidNotionalUsd += level.price * level.size;
  }

  let askNotionalUsd = 0;
  for (const level of asks) {
    askNotionalUsd += level.price * level.size;
  }

  const totalNotionalUsd = bidNotionalUsd + askNotionalUsd;
  const imbalanceRatio =
    totalNotionalUsd > 0 ? (bidNotionalUsd - askNotionalUsd) / totalNotionalUsd : 0;

  let skew: OrderBookSkew = 'balanced';
  if (imbalanceRatio > 0.1) skew = 'bid';
  else if (imbalanceRatio < -0.1) skew = 'ask';

  const bestBid = book.bids[0]?.price;
  const bestAsk = book.asks[0]?.price;
  const midPrice =
    bestBid !== undefined && bestAsk !== undefined ? roundTo((bestBid + bestAsk) / 2, 6) : null;

  return {
    exchange: book.exchange,
    market: book.market,
    symbol: book.symbol,
    levelsEvaluated: Math.max(bids.length, asks.length),
    bidNotionalUsd: roundTo(bidNotionalUsd, 2),
    askNotionalUsd: roundTo(askNotionalUsd, 2),
    totalNotionalUsd: roundTo(totalNotionalUsd, 2),
    imbalanceRatio: roundTo(imbalanceRatio, 4),
    skew,
    midPrice,
    spreadBps: book.spreadBps,
  };
}

/**
 * Pure zero-network summary of cross-exchange mid-price dispersion and venue spread rankings.
 */
export function summariseCrossExchangeSpread(
  spread: CrossExchangeSpread,
): CrossExchangeSpreadSummary {
  const tickers = spread.tickers;
  if (tickers.length === 0) {
    return {
      symbol: spread.symbol,
      reportingCount: 0,
      errorCount: spread.errors.length,
      medianMidPrice: null,
      meanMidPrice: null,
      minMidPrice: null,
      maxMidPrice: null,
      dispersionBps: null,
      tightestExchange: null,
      tightestSpreadBps: null,
      widestExchange: null,
      widestSpreadBps: null,
      bestBidExchange: spread.bestBidExchange,
      bestAskExchange: spread.bestAskExchange,
      crossExchangeSpreadBps: spread.crossExchangeSpreadBps,
    };
  }

  const mids = tickers.map((t) => t.midPrice).sort((a, b) => a - b);
  const midIndex = Math.floor(mids.length / 2);
  const medianMidPrice =
    mids.length % 2 === 1
      ? mids[midIndex]!
      : (mids[midIndex - 1]! + mids[midIndex]!) / 2;

  const sumMids = mids.reduce((acc, v) => acc + v, 0);
  const meanMidPrice = sumMids / mids.length;
  const minMidPrice = mids[0]!;
  const maxMidPrice = mids[mids.length - 1]!;
  const dispersionBps =
    medianMidPrice > 0 ? ((maxMidPrice - minMidPrice) / medianMidPrice) * 10_000 : null;

  let tightest = tickers[0]!;
  let widest = tickers[0]!;
  for (const t of tickers) {
    if (t.spreadBps < tightest.spreadBps) tightest = t;
    if (t.spreadBps > widest.spreadBps) widest = t;
  }

  return {
    symbol: spread.symbol,
    reportingCount: tickers.length,
    errorCount: spread.errors.length,
    medianMidPrice: roundTo(medianMidPrice, 6),
    meanMidPrice: roundTo(meanMidPrice, 6),
    minMidPrice: roundTo(minMidPrice, 6),
    maxMidPrice: roundTo(maxMidPrice, 6),
    dispersionBps: dispersionBps !== null ? roundTo(dispersionBps, 2) : null,
    tightestExchange: tightest.exchange,
    tightestSpreadBps: roundTo(tightest.spreadBps, 2),
    widestExchange: widest.exchange,
    widestSpreadBps: roundTo(widest.spreadBps, 2),
    bestBidExchange: spread.bestBidExchange,
    bestAskExchange: spread.bestAskExchange,
    crossExchangeSpreadBps: spread.crossExchangeSpreadBps,
  };
}

/**
 * Pure zero-network OHLCV candle summary including period return, range, and typical-price VWAP.
 */
export function summariseCandles(candles: ReadonlyArray<Candle>): CandleSummary | null {
  if (candles.length === 0) return null;

  const ordered = [...candles].sort((a, b) => a.openTime - b.openTime);
  const first = ordered[0]!;
  const last = ordered[ordered.length - 1]!;

  let high = first.high;
  let low = first.low;
  let totalVolume = 0;
  let totalTrades = 0;
  let weightedPriceSum = 0;

  for (const candle of ordered) {
    if (candle.high > high) high = candle.high;
    if (candle.low < low) low = candle.low;
    totalVolume += candle.volume;
    totalTrades += candle.trades;
    const typicalPrice = (candle.high + candle.low + candle.close) / 3;
    weightedPriceSum += typicalPrice * candle.volume;
  }

  const changePercent = first.open > 0 ? ((last.close - first.open) / first.open) * 100 : 0;
  const rangePercent = low > 0 ? ((high - low) / low) * 100 : 0;
  const vwap = totalVolume > 0 ? weightedPriceSum / totalVolume : null;

  return {
    count: ordered.length,
    openTime: first.openTime,
    closeTime: last.closeTime,
    open: roundTo(first.open, 6),
    high: roundTo(high, 6),
    low: roundTo(low, 6),
    close: roundTo(last.close, 6),
    changePercent: roundTo(changePercent, 4),
    rangePercent: roundTo(rangePercent, 4),
    totalVolume: roundTo(totalVolume, 4),
    totalTrades,
    vwap: vwap !== null ? roundTo(vwap, 6) : null,
  };
}

/**
 * Pure zero-network ranking of Hyperliquid perpetual funding APR extremes and aggregate OI/volume.
 */
export function rankHyperliquidFundingExtremes(
  perps: ReadonlyArray<HyperliquidPerpSummary>,
  limit = 5,
): HyperliquidFundingExtremes {
  const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 5;
  if (perps.length === 0) {
    return {
      evaluatedCount: 0,
      highestPositive: [],
      mostNegative: [],
      averageFundingAprPercent: null,
      totalOpenInterestUsd: 0,
      totalDayVolumeUsd: 0,
    };
  }

  const highestPositive = perps
    .filter((p) => p.fundingAprPercent > 0)
    .sort((a, b) => b.fundingAprPercent - a.fundingAprPercent)
    .slice(0, safeLimit);

  const mostNegative = perps
    .filter((p) => p.fundingAprPercent < 0)
    .sort((a, b) => a.fundingAprPercent - b.fundingAprPercent)
    .slice(0, safeLimit);

  let fundingSum = 0;
  let totalOpenInterestUsd = 0;
  let totalDayVolumeUsd = 0;
  for (const p of perps) {
    fundingSum += p.fundingAprPercent;
    totalOpenInterestUsd += p.openInterestUsd;
    totalDayVolumeUsd += p.dayVolumeUsd;
  }

  return {
    evaluatedCount: perps.length,
    highestPositive,
    mostNegative,
    averageFundingAprPercent: roundTo(fundingSum / perps.length, 4),
    totalOpenInterestUsd: roundTo(totalOpenInterestUsd, 2),
    totalDayVolumeUsd: roundTo(totalDayVolumeUsd, 2),
  };
}
