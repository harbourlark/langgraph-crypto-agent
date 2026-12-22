import {
  computeOrderBookImbalance,
  rankHyperliquidFundingExtremes,
  summariseCandles,
  summariseCrossExchangeSpread,
} from './analytics.js';
import {
  Annotation,
  END,
  MemorySaver,
  START,
  StateGraph,
} from '@langchain/langgraph';
import type { CandleInterval } from '@siebly/hyperliquid-api';
import {
  captureHyperliquidMidsSnapshot,
  fetchCrossExchangeSpread,
  fetchHyperliquidAccount,
  fetchHyperliquidCandles,
  fetchHyperliquidPerps,
  fetchOrderBook,
} from './exchanges.js';
import {
  assertValidCandleInterval,
  assertValidPositiveInt,
  assertValidSymbol,
  assertValidTimeoutMs,
  isValidEthereumAddress,
  resolveExchanges,
} from './validation.js';
import {
  ALL_EXCHANGES,
  type Candle,
  type CrossExchangeSpread,
  type ExchangeId,
  HyperliquidAccountSummary,
  HyperliquidPerpSummary,
  MarketBrief,
  NormalizedOrderBook,
  WsMidSnapshot,
} from './types.js';

export const MarketAgentState = Annotation.Root({
  symbol: Annotation<string>({
    reducer: (_left, right) => assertValidSymbol(right),
    default: () => 'BTC',
  }),
  exchanges: Annotation<ExchangeId[]>({
    reducer: (_left, right) => resolveExchanges(right),
    default: () => [...ALL_EXCHANGES],
  }),
  timeoutMs: Annotation<number>({
    reducer: (_left, right) => assertValidTimeoutMs(right, 15_000),
    default: () => 15_000,
  }),
  spreadAlertBps: Annotation<number>({
    reducer: (_left, right) => right,
    default: () => 5,
  }),
  includeDeepLiquidity: Annotation<boolean>({
    reducer: (_left, right) => right,
    default: () => false,
  }),
  includeLiveWs: Annotation<boolean>({
    reducer: (_left, right) => right,
    default: () => false,
  }),
  accountAddress: Annotation<string | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
  candleInterval: Annotation<CandleInterval>({
    reducer: (_left, right) => assertValidCandleInterval(right),
    default: () => '1h',
  }),
  candleLimit: Annotation<number>({
    reducer: (_left, right) => assertValidPositiveInt('candleLimit', Math.round(right), 1, 500),
    default: () => 12,
  }),
  spread: Annotation<CrossExchangeSpread | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
  hyperliquidPerps: Annotation<HyperliquidPerpSummary[]>({
    reducer: (_left, right) => right,
    default: () => [],
  }),
  candles: Annotation<Candle[]>({
    reducer: (_left, right) => right,
    default: () => [],
  }),
  liquidityBooks: Annotation<NormalizedOrderBook[]>({
    reducer: (_left, right) => right,
    default: () => [],
  }),
  liveMidsSnapshot: Annotation<WsMidSnapshot | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
  accountSummary: Annotation<HyperliquidAccountSummary | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
  accountError: Annotation<string | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
  brief: Annotation<MarketBrief | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
  visitedNodes: Annotation<string[]>({
    reducer: (left, right) => [...left, ...right],
    default: () => [],
  }),
});

export type MarketAgentStateType = typeof MarketAgentState.State;
export type MarketAgentInput = Partial<
  Pick<
    MarketAgentStateType,
    | 'symbol'
    | 'exchanges'
    | 'timeoutMs'
    | 'spreadAlertBps'
    | 'includeDeepLiquidity'
    | 'includeLiveWs'
    | 'accountAddress'
    | 'candleInterval'
    | 'candleLimit'
  >
>;

async function scanSpreadNode(
  state: MarketAgentStateType,
): Promise<Partial<MarketAgentStateType>> {
  const spread = await fetchCrossExchangeSpread(state.symbol, state.exchanges, {
    timeoutMs: state.timeoutMs,
  });
  return {
    spread,
    visitedNodes: ['scanSpread'],
  };
}

async function inspectHyperliquidNode(
  state: MarketAgentStateType,
): Promise<Partial<MarketAgentStateType>> {
  const [topPerps, targetPerp, candles] = await Promise.all([
    fetchHyperliquidPerps({ sort: 'openInterest', limit: 10 }),
    fetchHyperliquidPerps({ coins: [state.symbol], limit: 1 }),
    fetchHyperliquidCandles(state.symbol, state.candleInterval, state.candleLimit),
  ]);

  const seen = new Set(topPerps.map((p) => p.coin));
  const mergedPerps = [...topPerps];
  for (const row of targetPerp) {
    if (!seen.has(row.coin)) mergedPerps.push(row);
  }

  return {
    hyperliquidPerps: mergedPerps,
    candles,
    visitedNodes: ['inspectHyperliquid'],
  };
}

function shouldInspectLiquidity(state: MarketAgentStateType): boolean {
  if (state.includeDeepLiquidity || state.includeLiveWs) return true;
  const spreadBps = state.spread?.crossExchangeSpreadBps;
  return spreadBps !== null && spreadBps !== undefined && spreadBps >= state.spreadAlertBps;
}

function routeAfterHyperliquid(
  state: MarketAgentStateType,
): 'inspectLiquidity' | 'inspectAccount' | 'synthesizeBrief' {
  if (shouldInspectLiquidity(state)) return 'inspectLiquidity';
  if (state.accountAddress !== null && state.accountAddress.trim().length > 0) {
    return 'inspectAccount';
  }
  return 'synthesizeBrief';
}

async function inspectLiquidityNode(
  state: MarketAgentStateType,
): Promise<Partial<MarketAgentStateType>> {
  const venueSet = new Set<ExchangeId>(['hyperliquid']);
  if (state.spread?.bestBidExchange) venueSet.add(state.spread.bestBidExchange);
  if (state.spread?.bestAskExchange) venueSet.add(state.spread.bestAskExchange);

  const bookPromises = Array.from(venueSet).map((exchange) =>
    fetchOrderBook(exchange, state.symbol, 10),
  );
  const wsPromise = state.includeLiveWs
    ? captureHyperliquidMidsSnapshot(state.symbol)
    : Promise.resolve(null);

  const [bookResults, liveMidsSnapshot] = await Promise.all([
    Promise.allSettled(bookPromises),
    wsPromise,
  ]);

  const liquidityBooks: NormalizedOrderBook[] = [];
  for (const result of bookResults) {
    if (result.status === 'fulfilled') liquidityBooks.push(result.value);
  }

  return {
    liquidityBooks,
    liveMidsSnapshot,
    visitedNodes: ['inspectLiquidity'],
  };
}

function routeAfterLiquidity(
  state: MarketAgentStateType,
): 'inspectAccount' | 'synthesizeBrief' {
  if (state.accountAddress !== null && state.accountAddress.trim().length > 0) {
    return 'inspectAccount';
  }
  return 'synthesizeBrief';
}

async function inspectAccountNode(
  state: MarketAgentStateType,
): Promise<Partial<MarketAgentStateType>> {
  const address = state.accountAddress?.trim() ?? '';
  if (!isValidEthereumAddress(address)) {
    return {
      accountSummary: null,
      accountError: `Invalid Ethereum address: "${address}". Expected 0x followed by 40 hex characters.`,
      visitedNodes: ['inspectAccount'],
    };
  }

  try {
    const accountSummary = await fetchHyperliquidAccount(address);
    return {
      accountSummary,
      accountError: null,
      visitedNodes: ['inspectAccount'],
    };
  } catch (err) {
    return {
      accountSummary: null,
      accountError: err instanceof Error ? err.message : String(err),
      visitedNodes: ['inspectAccount'],
    };
  }
}

function synthesizeBriefNode(
  state: MarketAgentStateType,
): Partial<MarketAgentStateType> {
  const symbol = state.symbol;
  const spread = state.spread;
  const spreadBps = spread?.crossExchangeSpreadBps ?? null;
  const spreadAlertTriggered =
    spreadBps !== null && spreadBps >= state.spreadAlertBps;
  const hlPerp =
    state.hyperliquidPerps.find((p) => p.coin === symbol) ?? null;
  const latestCandle =
    state.candles.length > 0 ? state.candles[state.candles.length - 1] ?? null : null;
  const visitedNodes = [...state.visitedNodes, 'synthesizeBrief'];
  const spreadSummary = spread ? summariseCrossExchangeSpread(spread) : null;
  const candleSummary = summariseCandles(state.candles);
  const fundingExtremes =
    state.hyperliquidPerps.length > 0
      ? rankHyperliquidFundingExtremes(state.hyperliquidPerps, 3)
      : null;
  const liquidityImbalances = state.liquidityBooks.map((book) =>
    computeOrderBookImbalance(book, 5),
  );

  const lines: string[] = [
    `# ${symbol} Market Intelligence Brief`,
    `Generated: ${new Date().toISOString()}`,
    `Workflow path: ${visitedNodes.join(' -> ')}`,
    '',
    '## Cross-Exchange Spread (10 Venues)',
    `- Exchanges reporting: ${spread?.tickers.length ?? 0}/${state.exchanges.length}`,
    `- Best bid: ${spread?.bestBidExchange ?? 'n/a'} @ ${spread?.bestBidPrice ?? 'n/a'}`,
    `- Best ask: ${spread?.bestAskExchange ?? 'n/a'} @ ${spread?.bestAskPrice ?? 'n/a'}`,
    `- Cross-exchange spread: ${spreadBps !== null ? `${spreadBps} bps` : 'n/a'} (alert threshold: ${state.spreadAlertBps} bps, triggered: ${spreadAlertTriggered})`,
    ...(spreadSummary && spreadSummary.dispersionBps !== null
      ? [
          `- Mid-price dispersion: ${spreadSummary.dispersionBps} bps (median ${spreadSummary.medianMidPrice}, tightest: ${spreadSummary.tightestExchange ?? 'n/a'} @ ${spreadSummary.tightestSpreadBps ?? 'n/a'} bps)`,
        ]
      : []),
  ];

  if (hlPerp) {
    lines.push(
      '',
      '## Hyperliquid Perpetual',
      `- Mark price: ${hlPerp.markPrice} (oracle: ${hlPerp.oraclePrice})`,
      `- Funding APR: ${hlPerp.fundingAprPercent}%`,
      `- Open interest: $${hlPerp.openInterestUsd.toLocaleString('en-US')}`,
      `- 24h volume: $${hlPerp.dayVolumeUsd.toLocaleString('en-US')}`,
    );
  }

  if (latestCandle) {
    lines.push(
      `- Latest ${state.candleInterval} close (${state.candles.length} bars): ${latestCandle.close}`,
    );
  }
  if (candleSummary) {
    lines.push(
      `- Candle period change: ${candleSummary.changePercent}% (range ${candleSummary.rangePercent}%, VWAP ${candleSummary.vwap ?? 'n/a'})`,
    );
  }

  if (state.liquidityBooks.length > 0) {
    lines.push('', '## Deep Liquidity Check');
    for (const book of state.liquidityBooks) {
      lines.push(
        `- ${book.exchange} (${book.market}): spread ${book.spreadBps ?? 'n/a'} bps, top bid depth $${book.topBidDepthUsd.toLocaleString('en-US')}, top ask depth $${book.topAskDepthUsd.toLocaleString('en-US')}`,
      );
    }
  }

  if (state.liveMidsSnapshot) {
    lines.push(
      '',
      '## Live Hyperliquid WebSocket Snapshot',
      `- ${symbol} live mid: ${state.liveMidsSnapshot.symbolMid ?? 'n/a'} (${state.liveMidsSnapshot.totalCoins} coins active)`,
    );
  }

  if (state.accountSummary) {
    lines.push(
      '',
      '## Hyperliquid Read-Only Account',
      `- Address: ${state.accountSummary.address}`,
      `- Account value: $${state.accountSummary.accountValue.toLocaleString('en-US')}`,
      `- Open positions: ${state.accountSummary.positions.length}`,
    );
  } else if (state.accountError) {
    lines.push('', '## Hyperliquid Read-Only Account', `- Error: ${state.accountError}`);
  }

  const brief: MarketBrief = {
    symbol,
    generatedAt: new Date().toISOString(),
    spreadAlertTriggered,
    exchangesReporting: spread?.tickers.length ?? 0,
    exchangesTotal: state.exchanges.length,
    crossExchangeSpreadBps: spreadBps,
    bestBidExchange: spread?.bestBidExchange ?? null,
    bestBidPrice: spread?.bestBidPrice ?? null,
    bestAskExchange: spread?.bestAskExchange ?? null,
    bestAskPrice: spread?.bestAskPrice ?? null,
    hyperliquidPerp: hlPerp,
    latestCandleClose: latestCandle?.close ?? null,
    liquidityVenuesChecked: state.liquidityBooks.map((b) => b.exchange),
    liveHyperliquidMid: state.liveMidsSnapshot?.symbolMid ?? null,
    accountValueUsd: state.accountSummary?.accountValue ?? null,
    spreadSummary,
    candleSummary,
    fundingExtremes,
    liquidityImbalances,
    visitedNodes,
    markdown: lines.join('\n'),
  };

  return {
    brief,
    visitedNodes: ['synthesizeBrief'],
  };
}

export function createMemoryCheckpointer(): MemorySaver {
  return new MemorySaver();
}

export function createMarketAgentGraph(options?: { checkpointer?: MemorySaver }) {
  const builder = new StateGraph(MarketAgentState)
    .addNode('scanSpread', scanSpreadNode)
    .addNode('inspectHyperliquid', inspectHyperliquidNode)
    .addNode('inspectLiquidity', inspectLiquidityNode)
    .addNode('inspectAccount', inspectAccountNode)
    .addNode('synthesizeBrief', synthesizeBriefNode)
    .addEdge(START, 'scanSpread')
    .addEdge('scanSpread', 'inspectHyperliquid')
    .addConditionalEdges('inspectHyperliquid', routeAfterHyperliquid, {
      inspectLiquidity: 'inspectLiquidity',
      inspectAccount: 'inspectAccount',
      synthesizeBrief: 'synthesizeBrief',
    })
    .addConditionalEdges('inspectLiquidity', routeAfterLiquidity, {
      inspectAccount: 'inspectAccount',
      synthesizeBrief: 'synthesizeBrief',
    })
    .addEdge('inspectAccount', 'synthesizeBrief')
    .addEdge('synthesizeBrief', END);

  return options?.checkpointer
    ? builder.compile({ checkpointer: options.checkpointer })
    : builder.compile();
}

export async function runMarketBrief(
  input: MarketAgentInput,
  options?: { checkpointer?: MemorySaver; threadId?: string },
): Promise<MarketAgentStateType> {
  const graph = createMarketAgentGraph({ checkpointer: options?.checkpointer });
  if (options?.checkpointer && options.threadId) {
    return graph.invoke(input, { configurable: { thread_id: options.threadId } });
  }
  return graph.invoke(input);
}
