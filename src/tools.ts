import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import {
  EXCHANGE_INFOS,
  fetchCrossExchangeSpread,
  fetchHyperliquidAccount,
  fetchHyperliquidCandles,
  fetchHyperliquidPerps,
  fetchOrderBook,
  isValidEthereumAddress,
} from './exchanges.js';
import {
  computeOrderBookImbalance,
  rankHyperliquidFundingExtremes,
  summariseCrossExchangeSpread,
} from './analytics.js';
import { ALL_EXCHANGES, VALID_CANDLE_INTERVALS } from './types.js';

const exchangeSchema = z.enum(ALL_EXCHANGES);
const candleIntervalSchema = z.enum([
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1M',
]);

export const listSupportedExchangesTool = tool(
  async () => JSON.stringify(EXCHANGE_INFOS),
  {
    name: 'list_supported_exchanges',
    description:
      'List all 10 supported crypto exchanges, their Siebly TypeScript SDK packages, and symbol formats.',
    schema: z.object({}),
  },
);

export const getCrossExchangeSpreadTool = tool(
  async ({ symbol, exchanges, timeoutMs }) =>
    JSON.stringify(await fetchCrossExchangeSpread(symbol, exchanges, { timeoutMs })),
  {
    name: 'get_cross_exchange_spread',
    description:
      'Fetch live best bid, best ask, mid price, and cross-exchange spread in basis points across all 10 exchanges (or a chosen subset) concurrently.',
    schema: z.object({
      symbol: z.string().min(1).describe('Base asset symbol such as BTC, ETH, or SOL'),
      exchanges: z
        .array(exchangeSchema)
        .min(1)
        .optional()
        .describe('Optional subset of exchanges to query (defaults to all 10 active Siebly SDK venues)'),
      timeoutMs: z
        .number()
        .int()
        .min(500)
        .max(120_000)
        .optional()
        .describe('Optional per-exchange request timeout in milliseconds (default 15000)'),
    }),
  },
);

export const getOrderBookTool = tool(
  async ({ exchange, symbol, depth }) =>
    JSON.stringify(await fetchOrderBook(exchange, symbol, depth)),
  {
    name: 'get_order_book',
    description:
      'Fetch a normalised L2 order book with top-of-book depth and spread in basis points for a specific exchange and symbol.',
    schema: z.object({
      exchange: exchangeSchema.describe('Exchange identifier'),
      symbol: z.string().min(1).describe('Base asset symbol such as BTC, ETH, or SOL'),
      depth: z.number().int().min(1).max(20).optional().default(5),
    }),
  },
);

export const getHyperliquidPerpsTool = tool(
  async ({ coins, sort, limit }) =>
    JSON.stringify(await fetchHyperliquidPerps({ coins, sort, limit })),
  {
    name: 'get_hyperliquid_perps',
    description:
      'Fetch Hyperliquid perpetual futures mark price, oracle price, annualised funding APR, open interest, and 24h volume.',
    schema: z.object({
      coins: z.array(z.string()).optional().describe('Optional list of coins to filter by'),
      sort: z.enum(['openInterest', 'funding', 'volume']).optional().default('openInterest'),
      limit: z.number().int().min(1).max(100).optional().default(10),
    }),
  },
);

export const getHyperliquidCandlesTool = tool(
  async ({ coin, interval, limit }) => {
    if (!VALID_CANDLE_INTERVALS.includes(interval)) {
      throw new Error(`Unsupported candle interval: ${interval}`);
    }
    return JSON.stringify(await fetchHyperliquidCandles(coin, interval, limit));
  },
  {
    name: 'get_hyperliquid_candles',
    description: 'Fetch historical OHLCV candles from Hyperliquid.',
    schema: z.object({
      coin: z.string().min(1).describe('Coin symbol such as BTC, ETH, or HYPE'),
      interval: candleIntervalSchema.optional().default('1h'),
      limit: z.number().int().min(1).max(200).optional().default(24),
    }),
  },
);

export const getHyperliquidAccountTool = tool(
  async ({ address }) => {
    if (!isValidEthereumAddress(address)) {
      return JSON.stringify({ error: `Invalid Ethereum address: ${address}` });
    }
    return JSON.stringify(await fetchHyperliquidAccount(address));
  },
  {
    name: 'get_hyperliquid_account',
    description:
      'Fetch read-only Hyperliquid clearinghouse account value, withdrawable balance, and open perpetual positions for an Ethereum address.',
    schema: z.object({
      address: z.string().describe('0x-prefixed Ethereum wallet or vault address'),
    }),
  },
);

export const analyseOrderBookImbalanceTool = tool(
  async ({ exchange, symbol, depth }) => {
    const book = await fetchOrderBook(exchange, symbol, depth);
    return JSON.stringify(computeOrderBookImbalance(book, depth));
  },
  {
    name: 'analyse_orderbook_imbalance',
    description:
      'Fetch an L2 order book via the exchange Siebly SDK and compute top-of-book bid/ask USD notional depth and imbalance ratio in [-1, 1].',
    schema: z.object({
      exchange: exchangeSchema.describe('Exchange identifier'),
      symbol: z.string().min(1).describe('Base asset symbol such as BTC, ETH, or SOL'),
      depth: z.number().int().min(1).max(20).optional().default(5),
    }),
  },
);

export const analyseCrossExchangeSpreadTool = tool(
  async ({ symbol, exchanges, timeoutMs }) => {
    const spread = await fetchCrossExchangeSpread(symbol, exchanges, { timeoutMs });
    return JSON.stringify(summariseCrossExchangeSpread(spread));
  },
  {
    name: 'analyse_cross_exchange_spread',
    description:
      'Fetch live cross-exchange spreads across all 10 active Siebly SDK venues (or a subset) and compute median/mean mid price, dispersion in bps, and tightest/widest venues.',
    schema: z.object({
      symbol: z.string().min(1).describe('Base asset symbol such as BTC, ETH, or SOL'),
      exchanges: z
        .array(exchangeSchema)
        .min(1)
        .optional()
        .describe('Optional subset of exchanges to query'),
      timeoutMs: z.number().int().min(500).max(120_000).optional(),
    }),
  },
);

export const analyseHyperliquidFundingExtremesTool = tool(
  async ({ limit, topN }) => {
    const perps = await fetchHyperliquidPerps({ sort: 'openInterest', limit });
    return JSON.stringify(rankHyperliquidFundingExtremes(perps, topN));
  },
  {
    name: 'analyse_hyperliquid_funding_extremes',
    description:
      'Fetch live Hyperliquid perpetuals via @siebly/hyperliquid-api and rank the highest positive and most negative funding APR markets along with aggregate OI and volume.',
    schema: z.object({
      limit: z.number().int().min(1).max(100).optional().default(30),
      topN: z.number().int().min(1).max(20).optional().default(5),
    }),
  },
);

export function createCryptoMarketTools() {
  return [
    listSupportedExchangesTool,
    getCrossExchangeSpreadTool,
    getOrderBookTool,
    getHyperliquidPerpsTool,
    getHyperliquidCandlesTool,
    getHyperliquidAccountTool,
    analyseOrderBookImbalanceTool,
    analyseCrossExchangeSpreadTool,
    analyseHyperliquidFundingExtremesTool,
  ] as const;
}
