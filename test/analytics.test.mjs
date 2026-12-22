import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeOrderBookImbalance,
  rankHyperliquidFundingExtremes,
  summariseCandles,
  summariseCrossExchangeSpread,
} from '../dist/analytics.js';
import { createCryptoMarketTools } from '../dist/tools.js';
import {
  assertValidCandleInterval,
  assertValidSymbol,
  assertValidTimeoutMs,
  isValidEthereumAddress,
  resolveExchanges,
} from '../dist/validation.js';

test('computeOrderBookImbalance calculates bid-heavy skew and notional depth', () => {
  const book = {
    exchange: 'hyperliquid',
    market: 'BTC',
    symbol: 'BTC',
    bids: [
      { price: 100, size: 10 },
      { price: 99, size: 10 },
    ],
    asks: [
      { price: 101, size: 2 },
      { price: 102, size: 2 },
    ],
    spreadBps: 99.5,
    topBidDepthUsd: 1990,
    topAskDepthUsd: 406,
    latencyMs: 42,
    timestampMs: 1_700_000_000_000,
  };

  const result = computeOrderBookImbalance(book, 2);
  assert.equal(result.exchange, 'hyperliquid');
  assert.equal(result.levelsEvaluated, 2);
  assert.equal(result.bidNotionalUsd, 1990);
  assert.equal(result.askNotionalUsd, 406);
  assert.equal(result.totalNotionalUsd, 2396);
  assert.equal(result.skew, 'bid');
  assert.equal(result.midPrice, 100.5);
  assert.ok(result.imbalanceRatio > 0.6 && result.imbalanceRatio <= 1);
});

test('computeOrderBookImbalance handles empty books safely', () => {
  const emptyBook = {
    exchange: 'binance',
    market: 'BTCUSDT',
    symbol: 'BTC',
    bids: [],
    asks: [],
    spreadBps: null,
    topBidDepthUsd: 0,
    topAskDepthUsd: 0,
    latencyMs: 10,
    timestampMs: 1_700_000_000_000,
  };

  const result = computeOrderBookImbalance(emptyBook, 5);
  assert.equal(result.totalNotionalUsd, 0);
  assert.equal(result.imbalanceRatio, 0);
  assert.equal(result.skew, 'balanced');
  assert.equal(result.midPrice, null);
});

test('summariseCrossExchangeSpread computes median, dispersion, and tightest/widest venues', () => {
  const spread = {
    symbol: 'ETH',
    tickers: [
      { exchange: 'hyperliquid', market: 'ETH', symbol: 'ETH', bestBid: 3000, bestAsk: 3000.6, midPrice: 3000.3, spreadBps: 2, latencyMs: 30 },
      { exchange: 'binance', market: 'ETHUSDT', symbol: 'ETH', bestBid: 2999.5, bestAsk: 3000.1, midPrice: 2999.8, spreadBps: 2, latencyMs: 25 },
      { exchange: 'kraken', market: 'ETH/USDT', symbol: 'ETH', bestBid: 2998, bestAsk: 3001, midPrice: 2999.5, spreadBps: 10, latencyMs: 55 },
    ],
    errors: [{ exchange: 'htx', message: 'timeout' }],
    bestBidExchange: 'hyperliquid',
    bestBidPrice: 3000,
    bestAskExchange: 'binance',
    bestAskPrice: 3000.1,
    crossExchangeSpreadBps: 0.33,
    fetchedAt: '2026-12-22T00:00:00.000Z',
  };

  const summary = summariseCrossExchangeSpread(spread);
  assert.equal(summary.reportingCount, 3);
  assert.equal(summary.errorCount, 1);
  assert.equal(summary.medianMidPrice, 2999.8);
  assert.equal(summary.minMidPrice, 2999.5);
  assert.equal(summary.maxMidPrice, 3000.3);
  assert.equal(summary.tightestExchange, 'hyperliquid');
  assert.equal(summary.widestExchange, 'kraken');
  assert.ok(summary.dispersionBps !== null && summary.dispersionBps > 2 && summary.dispersionBps < 3);
});

test('summariseCrossExchangeSpread handles zero tickers gracefully', () => {
  const summary = summariseCrossExchangeSpread({
    symbol: 'SOL',
    tickers: [],
    errors: [],
    bestBidExchange: null,
    bestBidPrice: null,
    bestAskExchange: null,
    bestAskPrice: null,
    crossExchangeSpreadBps: null,
    fetchedAt: '2026-12-22T00:00:00.000Z',
  });
  assert.equal(summary.reportingCount, 0);
  assert.equal(summary.medianMidPrice, null);
  assert.equal(summary.dispersionBps, null);
});

test('summariseCandles orders candles and computes return, range, and VWAP', () => {
  const summary = summariseCandles([
    { openTime: 2000, closeTime: 2999, open: 105, high: 120, low: 100, close: 110, volume: 20, trades: 15 },
    { openTime: 1000, closeTime: 1999, open: 100, high: 110, low: 95, close: 105, volume: 10, trades: 8 },
  ]);

  assert.ok(summary !== null);
  assert.equal(summary.count, 2);
  assert.equal(summary.open, 100);
  assert.equal(summary.close, 110);
  assert.equal(summary.high, 120);
  assert.equal(summary.low, 95);
  assert.equal(summary.changePercent, 10);
  assert.equal(summary.totalVolume, 30);
  assert.equal(summary.totalTrades, 23);
  assert.ok(summary.vwap !== null && summary.vwap > 105 && summary.vwap < 112);
  assert.equal(summariseCandles([]), null);
});

test('rankHyperliquidFundingExtremes ranks positive and negative funding APRs', () => {
  const perps = [
    { coin: 'BTC', markPrice: 90000, oraclePrice: 90000, fundingRateHourly: 0.00002, fundingAprPercent: 17.52, openInterestUsd: 1_000_000, dayVolumeUsd: 5_000_000 },
    { coin: 'HYPE', markPrice: 25, oraclePrice: 25, fundingRateHourly: 0.00005, fundingAprPercent: 43.8, openInterestUsd: 500_000, dayVolumeUsd: 2_000_000 },
    { coin: 'SOL', markPrice: 180, oraclePrice: 180, fundingRateHourly: -0.00003, fundingAprPercent: -26.28, openInterestUsd: 750_000, dayVolumeUsd: 3_000_000 },
  ];

  const ranked = rankHyperliquidFundingExtremes(perps, 2);
  assert.equal(ranked.evaluatedCount, 3);
  assert.equal(ranked.highestPositive[0]?.coin, 'HYPE');
  assert.equal(ranked.highestPositive[1]?.coin, 'BTC');
  assert.equal(ranked.mostNegative[0]?.coin, 'SOL');
  assert.equal(ranked.totalOpenInterestUsd, 2_250_000);
  assert.equal(ranked.totalDayVolumeUsd, 10_000_000);
});

test('createCryptoMarketTools exports all 9 LangChain tools and validation helpers behave strictly', () => {
  const tools = createCryptoMarketTools();
  assert.equal(tools.length, 9);
  const names = tools.map((t) => t.name);
  assert.ok(names.includes('analyse_orderbook_imbalance'));
  assert.ok(names.includes('analyse_cross_exchange_spread'));
  assert.ok(names.includes('analyse_hyperliquid_funding_extremes'));

  assert.equal(assertValidSymbol(' btc '), 'BTC');
  assert.deepEqual(resolveExchanges(['hyperliquid', 'binance', 'hyperliquid']), ['hyperliquid', 'binance']);
  assert.equal(assertValidCandleInterval('1h'), '1h');
  assert.equal(assertValidTimeoutMs(5000), 5000);
  assert.equal(isValidEthereumAddress('0x0000000000000000000000000000000000000001'), true);
  assert.equal(isValidEthereumAddress('not-an-address'), false);
});
