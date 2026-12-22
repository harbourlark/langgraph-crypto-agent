# Changelog

## 0.2.0 - 2026-12-22

- Added pure zero-network `langgraph-crypto-agent/analytics` subpath (`src/analytics.ts`, also re-exported from root) with `computeOrderBookImbalance`, `summariseCrossExchangeSpread`, `summariseCandles`, and `rankHyperliquidFundingExtremes`.
- Added 3 typed LangChain `@langchain/core` `tool()` wrappers (`analyseOrderBookImbalanceTool`, `analyseCrossExchangeSpreadTool`, `analyseHyperliquidFundingExtremesTool`), bringing `createCryptoMarketTools()` to 9 tools.
- Enriched `MarketBrief` and the synthesized Markdown report in `synthesizeBrief` with structured `spreadSummary`, `candleSummary`, `fundingExtremes`, and `liquidityImbalances`.
- Added a deterministic zero-network `node:test` unit suite (`test/analytics.test.mjs`) wired into `npm test`, `prepublishOnly`, and GitHub Actions CI across Node 20 and 22.
- Extended live mainnet smoke verification to cover the new analytics tools across Hyperliquid and the 10 active Siebly SDK venues.

## 0.1.1 - 2026-12-21

- Added lazy per-exchange public Siebly REST client caching (`src/clients.ts`) with `getPublicClient()`, `getHyperliquidClient()`, `clearClientCache()`, and `publicClientCacheSize()`.
- Added strict input validation and exchange list deduplication (`src/validation.ts`) for symbols, exchange identifiers, candle intervals, positive integer bounds, and request timeouts.
- Added optional `exchanges` and `timeoutMs` options to `MarketAgentState`, `runMarketBrief()`, `fetchCrossExchangeSpread()`, and `getCrossExchangeSpreadTool`.
- Added granular subpath exports (`./graph`, `./exchanges`, `./clients`, `./validation`), `prepublishOnly`, and clean npm package `files` filtering.
- Expanded live mainnet smoke verification to 11 checks covering client caching, validation, subset exchange runs, 10/10 mainnet spreads, Hyperliquid perpetuals/candles/account/WebSocket snapshots, `MemorySaver` checkpointing, `graph.stream()`, and LangChain `tool()` wrappers.
- Expanded `README.md` across all 10 active Siebly SDKs and added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

## 0.1.0 - 2026-12-20

- Initial release of the LangGraph.js stateful market intelligence workflow and LangChain tool kit for Hyperliquid and 10 crypto exchanges.
