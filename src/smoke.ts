import assert from 'node:assert/strict';
import {
  EXCHANGE_INFOS,
  assertValidCandleInterval,
  assertValidSymbol,
  assertValidTimeoutMs,
  clearClientCache,
  createMarketAgentGraph,
  createMemoryCheckpointer,
  getPublicClient,
  publicClientCacheSize,
  resolveExchanges,
  runMarketBrief,
} from './index.js';
import {
  analyseCrossExchangeSpreadTool,
  analyseHyperliquidFundingExtremesTool,
  analyseOrderBookImbalanceTool,
  getOrderBookTool,
  listSupportedExchangesTool,
} from './tools.js';

const HLP_VAULT = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';

async function main(): Promise<void> {
  // 0a. Verify lazy per-exchange Siebly REST client cache reuse
  clearClientCache();
  assert.equal(publicClientCacheSize(), 0, 'Expected empty cache after clearClientCache()');
  const hlA = getPublicClient('hyperliquid');
  const hlB = getPublicClient('hyperliquid');
  assert.strictEqual(hlA, hlB, 'Expected identical cached Hyperliquid client instance');
  assert.equal(publicClientCacheSize(), 1);
  console.log('[0a/11] Lazy Siebly client cache reuse PASS');

  // 0b. Verify strict input validation & exchange deduplication
  assert.equal(assertValidSymbol('btc-usdt'), 'BTC');
  assert.throws(() => assertValidSymbol('   '), /Invalid asset symbol/);
  assert.throws(() => assertValidSymbol('BTC!@#'), /Invalid asset symbol/);
  assert.deepEqual(resolveExchanges(['hyperliquid', 'binance', 'hyperliquid']), [
    'hyperliquid',
    'binance',
  ]);
  assert.throws(() => resolveExchanges([]), /non-empty array/);
  assert.throws(() => resolveExchanges(['unknown-venue']), /Unknown exchange/);
  assert.throws(() => assertValidCandleInterval('7m'), /Unsupported candle interval/);
  assert.throws(() => assertValidTimeoutMs(100), /timeoutMs must be/);
  console.log('[0b/11] Input validation & exchange deduplication PASS');

  // 0c. Verify subset-exchange graph execution
  const subsetResult = await runMarketBrief({
    symbol: 'SOL',
    exchanges: ['hyperliquid', 'binance', 'bybit', 'hyperliquid'],
    timeoutMs: 15_000,
    spreadAlertBps: 10_000,
    candleLimit: 4,
  });
  assert.ok(subsetResult.spread);
  assert.equal(subsetResult.spread.errors.length, 0);
  assert.equal(subsetResult.spread.tickers.length, 3);
  assert.equal(subsetResult.brief?.exchangesTotal, 3);
  console.log(
    `[0c/11] Subset-exchange SOL graph PASS: 3/3 deduplicated venues ok, spread=${subsetResult.spread.crossExchangeSpreadBps} bps`,
  );

  // 1. Verify all 10 active Siebly SDK exchanges are registered
  assert.equal(EXCHANGE_INFOS.length, 10, 'Expected 10 active exchanges');
  console.log('[1/11] Exchanges registered:', EXCHANGE_INFOS.map((e) => e.id).join(', '));

  // 2. Fast-path StateGraph run (BTC, high alert threshold skips inspectLiquidity)
  const fastResult = await runMarketBrief({
    symbol: 'BTC',
    spreadAlertBps: 10_000,
    includeDeepLiquidity: false,
    includeLiveWs: false,
    candleInterval: '1h',
    candleLimit: 12,
  });
  assert.ok(fastResult.spread, 'Expected cross-exchange spread');
  assert.equal(
    fastResult.spread.errors.length,
    0,
    `Expected 0 exchange errors, got: ${JSON.stringify(fastResult.spread.errors)}`,
  );
  assert.equal(fastResult.spread.tickers.length, 10, 'Expected 10/10 exchanges reporting');
  assert.equal(fastResult.candles.length, 12, 'Expected 12 hourly BTC candles');
  assert.ok(fastResult.brief, 'Expected synthesized brief');
  assert.deepEqual(fastResult.visitedNodes, [
    'scanSpread',
    'inspectHyperliquid',
    'synthesizeBrief',
  ]);
  console.log(
    `[2/11] Fast-path BTC graph PASS: 10/10 exchanges ok, spread=${fastResult.spread.crossExchangeSpreadBps} bps, bestBid=${fastResult.spread.bestBidExchange}@${fastResult.spread.bestBidPrice}, bestAsk=${fastResult.spread.bestAskExchange}@${fastResult.spread.bestAskPrice}, last1hClose=${fastResult.brief.latestCandleClose}`,
  );

  // 3. Conditional deep-liquidity + live Hyperliquid WebSocket branch (ETH)
  const deepResult = await runMarketBrief({
    symbol: 'ETH',
    includeDeepLiquidity: true,
    includeLiveWs: true,
    candleInterval: '1h',
    candleLimit: 6,
  });
  assert.ok(
    deepResult.visitedNodes.includes('inspectLiquidity'),
    'Expected inspectLiquidity node to run',
  );
  assert.ok(
    deepResult.liquidityBooks.length >= 2,
    `Expected >= 2 deep order books, got ${deepResult.liquidityBooks.length}`,
  );
  assert.ok(deepResult.liveMidsSnapshot, 'Expected live Hyperliquid WS allMids snapshot');
  assert.ok(
    deepResult.liveMidsSnapshot.totalCoins > 50,
    'Expected > 50 coins in live allMids snapshot',
  );
  assert.ok(
    deepResult.liveMidsSnapshot.symbolMid !== null,
    'Expected ETH mid price in live WS snapshot',
  );
  console.log(
    `[3/11] Deep-liquidity + live WS ETH graph PASS: books=${deepResult.liquidityBooks.map((b) => b.exchange).join(',')}, liveEthMid=${deepResult.liveMidsSnapshot.symbolMid}, totalCoins=${deepResult.liveMidsSnapshot.totalCoins}`,
  );

  // 4. Read-only Hyperliquid account branch (HLP vault)
  const accountResult = await runMarketBrief({
    symbol: 'SOL',
    spreadAlertBps: 10_000,
    accountAddress: HLP_VAULT,
    candleLimit: 4,
  });
  assert.ok(
    accountResult.visitedNodes.includes('inspectAccount'),
    'Expected inspectAccount node to run',
  );
  assert.ok(accountResult.accountSummary, 'Expected HLP vault account summary');
  assert.ok(
    accountResult.accountSummary.accountValue > 0,
    'Expected positive HLP vault account value',
  );
  console.log(
    `[4/11] Read-only HLP vault branch PASS: accountValue=$${accountResult.accountSummary.accountValue.toLocaleString('en-US')}, positions=${accountResult.accountSummary.positions.length}`,
  );

  // 5. Invalid Ethereum address guard
  const invalidAccountResult = await runMarketBrief({
    symbol: 'BTC',
    spreadAlertBps: 10_000,
    accountAddress: 'not-an-eth-address',
    candleLimit: 4,
  });
  assert.equal(invalidAccountResult.accountSummary, null);
  assert.ok(
    invalidAccountResult.accountError?.includes('Invalid Ethereum address'),
    'Expected clean invalid address error',
  );
  console.log('[5/11] Invalid Ethereum address guard PASS:', invalidAccountResult.accountError);

  // 6. MemorySaver checkpointing and thread state retrieval
  const checkpointer = createMemoryCheckpointer();
  const threadId = 'smoke-thread-btc';
  const checkpointedGraph = createMarketAgentGraph({ checkpointer });
  await checkpointedGraph.invoke(
    { symbol: 'BTC', spreadAlertBps: 10_000, candleLimit: 4 },
    { configurable: { thread_id: threadId } },
  );
  const savedState = await checkpointedGraph.getState({
    configurable: { thread_id: threadId },
  });
  assert.equal(savedState.values.symbol, 'BTC');
  assert.ok(savedState.values.brief, 'Expected brief persisted in MemorySaver checkpoint');
  console.log(
    `[6/11] MemorySaver checkpointing PASS: thread=${threadId}, savedNodes=${savedState.values.visitedNodes.join(' -> ')}`,
  );

  // 7. Node-by-node graph.stream() execution
  const streamedNodes: string[] = [];
  const streamGraph = createMarketAgentGraph();
  const stream = await streamGraph.stream({
    symbol: 'ETH',
    spreadAlertBps: 10_000,
    candleLimit: 4,
  });
  for await (const chunk of stream) {
    for (const nodeName of Object.keys(chunk)) {
      streamedNodes.push(nodeName);
    }
  }
  assert.deepEqual(streamedNodes, [
    'scanSpread',
    'inspectHyperliquid',
    'synthesizeBrief',
  ]);
  console.log('[7/11] graph.stream() PASS: streamed nodes =', streamedNodes.join(' -> '));

  // 8. LangChain @langchain/core tool() wrappers
  const exchangesJson = String(await listSupportedExchangesTool.invoke({}));
  const parsedExchanges = JSON.parse(exchangesJson) as ReadonlyArray<{ id: string }>;
  assert.equal(parsedExchanges.length, 10);

  const solBookJson = String(
    await getOrderBookTool.invoke({ exchange: 'hyperliquid', symbol: 'SOL', depth: 5 }),
  );
  const solBook = JSON.parse(solBookJson) as {
    exchange: string;
    bids: Array<{ price: number }>;
    asks: Array<{ price: number }>;
    spreadBps: number | null;
  };
  assert.equal(solBook.exchange, 'hyperliquid');
  assert.ok(solBook.bids.length > 0 && solBook.asks.length > 0);
  console.log(
    `[8/11] LangChain tool() wrappers PASS: 10 exchanges listed, Hyperliquid SOL bid=${solBook.bids[0]?.price} ask=${solBook.asks[0]?.price} spread=${solBook.spreadBps} bps`,
  );

  // 9. Analytics LangChain tool() wrappers + MarketBrief analytics enrichment
  const spreadAnalyticsJson = String(
    await analyseCrossExchangeSpreadTool.invoke({
      symbol: 'BTC',
      exchanges: ['hyperliquid', 'binance', 'bybit', 'okx'],
    }),
  );
  const spreadAnalytics = JSON.parse(spreadAnalyticsJson) as {
    reportingCount: number;
    medianMidPrice: number | null;
    tightestExchange: string | null;
  };
  assert.ok(spreadAnalytics.reportingCount >= 3);
  assert.ok(spreadAnalytics.medianMidPrice !== null && spreadAnalytics.medianMidPrice > 0);

  const fundingExtremesJson = String(
    await analyseHyperliquidFundingExtremesTool.invoke({ limit: 20, topN: 3 }),
  );
  const fundingExtremes = JSON.parse(fundingExtremesJson) as {
    evaluatedCount: number;
    totalOpenInterestUsd: number;
  };
  assert.ok(fundingExtremes.evaluatedCount >= 10);
  assert.ok(fundingExtremes.totalOpenInterestUsd > 0);

  const imbalanceJson = String(
    await analyseOrderBookImbalanceTool.invoke({ exchange: 'hyperliquid', symbol: 'BTC', depth: 5 }),
  );
  const imbalance = JSON.parse(imbalanceJson) as {
    totalNotionalUsd: number;
    skew: string;
  };
  assert.ok(imbalance.totalNotionalUsd > 0);
  assert.ok(['bid', 'ask', 'balanced'].includes(imbalance.skew));
  console.log(
    `[9/11] Analytics tool() wrappers PASS: BTC median=${spreadAnalytics.medianMidPrice}, tightest=${spreadAnalytics.tightestExchange}, HL OI=${Math.round(fundingExtremes.totalOpenInterestUsd).toLocaleString('en-US')}, HL BTC skew=${imbalance.skew}`,
  );

  assert.equal(
    publicClientCacheSize(),
    10,
    'Expected all 10 active Siebly REST clients populated and reused in cache',
  );
  console.log('\nALL 11/11 LIVE MAINNET SMOKE CHECKS PASSED (10/10 cached Siebly SDK clients reused).');
  process.exit(0);
}

main().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
