# langgraph-crypto-agent

[![npm version](https://img.shields.io/npm/v/langgraph-crypto-agent.svg)](https://www.npmjs.com/package/langgraph-crypto-agent)

A stateful [LangGraph.js](https://github.com/langchain-ai/langgraphjs) multi-node market intelligence workflow and tool kit in strict TypeScript covering Hyperliquid perpetuals and all 10 active [Siebly](https://siebly.io/) crypto exchange SDKs. No API keys or LLM credentials are needed to run the graph or the live mainnet smoke test.

Built on the [Siebly](https://siebly.com/) TypeScript exchange SDKs ([docs.siebly.com](https://docs.siebly.com/), [Hyperliquid docs](https://docs.siebly.com/hyperliquid/)).

## Workflow Architecture

The compiled `StateGraph` (`createMarketAgentGraph()`) runs deterministic, typed market-data nodes with conditional branching, per-exchange client reuse, request timeouts, and optional `MemorySaver` checkpointing:

```text
START
  -> scanSpread (concurrent spread fan-out across all 10 exchanges or a chosen subset)
  -> inspectHyperliquid (perpetual funding APR, open interest, 24h volume, OHLCV candles)
  -> [conditional]
       |-- spread >= spreadAlertBps OR includeDeepLiquidity OR includeLiveWs
       |     -> inspectLiquidity (deep L2 books + optional live Hyperliquid WS allMids snapshot)
       |-- accountAddress provided
       |     -> inspectAccount (read-only Hyperliquid clearinghouse summary + address validation)
  -> synthesizeBrief (structured MarketBrief + Markdown report)
  -> END
```

## Key Features

- **All 10 active Siebly SDKs**: concurrent L2 order books and cross-exchange spreads across Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken, and HTX.
- **Lazy client caching**: `src/clients.ts` lazily creates and reuses one public Siebly REST client per exchange across graph nodes and tool calls, with zero hardcoded exchange URLs.
- **Strict validation and timeouts**: `src/validation.ts` validates symbols, candle intervals, timeouts, Ethereum addresses, and deduplicates caller-supplied exchange lists.
- **LangGraph.js native primitives**: `Annotation.Root`, conditional edges, `MemorySaver` thread checkpointing, and `graph.stream()` node-by-node streaming.
- **Pure zero-network analytics subpath (`langgraph-crypto-agent/analytics`)**: deterministic helpers for L2 order book imbalance (`computeOrderBookImbalance`), cross-exchange mid-price dispersion (`summariseCrossExchangeSpread`), OHLCV candle summaries with VWAP (`summariseCandles`), and Hyperliquid funding APR extremes (`rankHyperliquidFundingExtremes`), also attached to every synthesized `MarketBrief`.
- **9 LangChain `tool()` wrappers**: ready-to-bind `@langchain/core` tools (`listSupportedExchangesTool`, `getCrossExchangeSpreadTool`, `getOrderBookTool`, `getHyperliquidPerpsTool`, `getHyperliquidCandlesTool`, `getHyperliquidAccountTool`, `analyseOrderBookImbalanceTool`, `analyseCrossExchangeSpreadTool`, `analyseHyperliquidFundingExtremesTool`) with Zod schemas.

## Supported Exchanges (All 10 Active Siebly SDKs)

| Exchange | SDK Package | GitHub Repo | Docs |
| --- | --- | --- | --- |
| Hyperliquid | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) | [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/) |
| Binance | `binance` | [sieblyio/binance](https://github.com/sieblyio/binance) | [docs.siebly.com/binance/](https://docs.siebly.com/binance/) |
| Bybit | `bybit-api` | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) | [docs.siebly.com/bybit/](https://docs.siebly.com/bybit/) |
| OKX | `okx-api` | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) | [docs.siebly.com/okx/](https://docs.siebly.com/okx/) |
| Bitget | `bitget-api` | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) | [docs.siebly.com/bitget/](https://docs.siebly.com/bitget/) |
| KuCoin | `kucoin-api` | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) | [docs.siebly.com/kucoin/](https://docs.siebly.com/kucoin/) |
| Gate.io | `gateio-api` | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) | [docs.siebly.com/gate/](https://docs.siebly.com/gate/) |
| Coinbase | `coinbase-api` | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) | [docs.siebly.com/coinbase/](https://docs.siebly.com/coinbase/) |
| Kraken | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) | [docs.siebly.com/kraken/](https://docs.siebly.com/kraken/) |
| HTX | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) | [docs.siebly.com/htx/](https://docs.siebly.com/htx/) |

## Quick Start

Requires Node.js >= 20.

```bash
npm install
npm run typecheck
npm run build
npm test
npm run smoke
```

## Usage

### Run the LangGraph.js workflow

```ts
import {
  createMemoryCheckpointer,
  runMarketBrief,
} from 'langgraph-crypto-agent';

const checkpointer = createMemoryCheckpointer();

const result = await runMarketBrief(
  {
    symbol: 'BTC',
    exchanges: ['hyperliquid', 'binance', 'bybit', 'okx', 'coinbase'],
    timeoutMs: 10_000,
    spreadAlertBps: 5,
    includeDeepLiquidity: true,
    includeLiveWs: true,
    candleInterval: '1h',
    candleLimit: 12,
  },
  { checkpointer, threadId: 'btc-brief-1' },
);

console.log(result.brief?.markdown);
```

### Bind the tools to a LangGraph or LangChain agent

```ts
import {
  getCrossExchangeSpreadTool,
  getHyperliquidPerpsTool,
  getOrderBookTool,
  listSupportedExchangesTool,
} from 'langgraph-crypto-agent/tools';

const tools = [
  listSupportedExchangesTool,
  getCrossExchangeSpreadTool,
  getOrderBookTool,
  getHyperliquidPerpsTool,
];
```

### Subpath Exports

- `langgraph-crypto-agent` (full barrel)
- `langgraph-crypto-agent/graph` (`createMarketAgentGraph`, `runMarketBrief`, `createMemoryCheckpointer`, `MarketAgentState`)
- `langgraph-crypto-agent/tools` (LangChain `tool()` wrappers)
- `langgraph-crypto-agent/exchanges` (market-data and Hyperliquid WebSocket helpers)
- `langgraph-crypto-agent/clients` (`getPublicClient`, `getHyperliquidClient`, `clearClientCache`, `publicClientCacheSize`)
- `langgraph-crypto-agent/analytics` (`computeOrderBookImbalance`, `summariseCrossExchangeSpread`, `summariseCandles`, `rankHyperliquidFundingExtremes`)
- `langgraph-crypto-agent/validation` (`assertValidSymbol`, `resolveExchanges`, `assertValidCandleInterval`, `assertValidTimeoutMs`, `isValidEthereumAddress`)

## Security and API Keys

This package uses public, read-only endpoints only and requires zero API keys. If you extend the workflow with authenticated exchange calls using the underlying Siebly SDKs, always apply strict IP whitelists on your exchange API keys and grant only the minimum permissions needed for the capabilities your workflow uses. See [SECURITY.md](./SECURITY.md) for reporting details.

## Links

- Siebly website: [siebly.io](https://siebly.io/) and [siebly.com](https://siebly.com/)
- Siebly documentation: [docs.siebly.com](https://docs.siebly.com/)
- Hyperliquid TypeScript SDK docs: [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/)

## Licence

MIT
