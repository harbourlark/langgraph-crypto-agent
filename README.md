# langgraph-crypto-agent

A stateful [LangGraph.js](https://github.com/langchain-ai/langgraphjs) multi-node market intelligence workflow and tool kit in strict TypeScript covering Hyperliquid perpetuals and 10 major crypto exchanges. No API keys or LLM credentials are needed to run the graph or live mainnet smoke test.

Built on the [Siebly](https://siebly.io/) TypeScript exchange SDKs ([docs.siebly.com](https://docs.siebly.com/), [siebly.com](https://siebly.com/)).

## Workflow Architecture

The compiled `StateGraph` (`createMarketAgentGraph()`) runs deterministic, typed market-data nodes with conditional branching and optional `MemorySaver` checkpointing:

```text
START
  -> scanSpread (concurrent 10-exchange spread fan-out via Promise.allSettled)
  -> inspectHyperliquid (perpetual funding APR, open interest, 24h volume, OHLCV candles)
  -> [conditional]
       |-- spread >= spreadAlertBps OR includeDeepLiquidity OR includeLiveWs
       |     -> inspectLiquidity (deep L2 books + optional live Hyperliquid WS allMids snapshot)
       |-- accountAddress provided
       |     -> inspectAccount (read-only Hyperliquid clearinghouse summary + address validation)
  -> synthesizeBrief (structured MarketBrief + Markdown report)
  -> END
```

## Supported Exchanges (All 10 Active Siebly SDKs)

| Exchange | SDK Package | GitHub Repo |
| --- | --- | --- |
| Hyperliquid | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | `binance` | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | `bybit-api` | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | `okx-api` | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | `bitget-api` | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | `kucoin-api` | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | `gateio-api` | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | `coinbase-api` | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

Hyperliquid SDK docs: [https://docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/)

## Quick Start

```bash
npm install
npm run smoke
```

`npm run smoke` compiles the TypeScript source and runs 8 live mainnet checks with zero API keys:
1. Confirms all 10 active exchanges are registered.
2. Runs the fast-path `BTC` `StateGraph` and verifies 10/10 exchanges report with 0 errors.
3. Triggers the conditional `inspectLiquidity` branch for `ETH` with deep multi-venue L2 order books and a live `@siebly/hyperliquid-api` `WebsocketClient` `allMids` snapshot (with clean socket teardown).
4. Runs the read-only `inspectAccount` branch against the Hyperliquid HLP vault.
5. Verifies invalid Ethereum addresses return a clean `accountError` without failing the graph.
6. Verifies `MemorySaver` checkpointing and `graph.getState()` persistence by `thread_id`.
7. Verifies node-by-node `graph.stream()` execution.
8. Invokes the exported `@langchain/core` `tool()` wrappers directly.

## Usage

### Run the LangGraph Workflow

```ts
import { createMemoryCheckpointer, runMarketBrief } from 'langgraph-crypto-agent';

const checkpointer = createMemoryCheckpointer();

const result = await runMarketBrief(
  {
    symbol: 'BTC',
    spreadAlertBps: 5,
    includeDeepLiquidity: true,
    includeLiveWs: true,
    candleInterval: '1h',
    candleLimit: 12,
  },
  { checkpointer, threadId: 'btc-desk-1' },
);

console.log(result.brief?.markdown);
```

### Stream Node Updates

```ts
import { createMarketAgentGraph } from 'langgraph-crypto-agent';

const graph = createMarketAgentGraph();
const stream = await graph.stream({ symbol: 'ETH', includeDeepLiquidity: true });

for await (const update of stream) {
  console.log(Object.keys(update));
}
```

### Attach Tools to an LLM-Driven LangGraph Agent

The `langgraph-crypto-agent/tools` entry point exports Zod-validated `@langchain/core/tools` definitions ready for `bindTools()` or a LangGraph `ToolNode`:

```ts
import { createCryptoMarketTools } from 'langgraph-crypto-agent/tools';

const tools = createCryptoMarketTools();
// Includes: list_supported_exchanges, get_cross_exchange_spread, get_order_book,
// get_hyperliquid_perps, get_hyperliquid_candles, get_hyperliquid_account
```

## API Key and Wallet Security

Everything in this repository uses public, read-only market data and requires no credentials. If you extend the workflow with authenticated exchange calls or order execution:

- Keep exchange API keys and private keys strictly server-side; never expose them in browser bundles, client-side state, or checkpoint logs.
- Enforce strict IP whitelists on every exchange API key.
- Grant only the minimum permissions needed for the required capabilities (for example, read-only or trade-only without withdrawal rights).
- On Hyperliquid, use dedicated API/agent wallets rather than your main wallet private key.

## Documentation and Links

- Hyperliquid SDK Docs: [https://docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/)
- All Siebly SDK Docs: [https://docs.siebly.com/](https://docs.siebly.com/)
- Siebly: [https://siebly.io/](https://siebly.io/) and [https://siebly.com/](https://siebly.com/)

## Licence

MIT
