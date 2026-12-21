# Contributing

Contributions that keep the LangGraph.js workflow and Siebly SDK integrations clean, idiomatic, and reliable are welcome.

## Guidelines

1. Keep TypeScript strict (`npm run typecheck` must pass with zero errors and no `as unknown as` casts).
2. Always use the Siebly SDK clients from `src/clients.ts` rather than hardcoding exchange REST or WebSocket URLs.
3. Keep all 10 active Siebly SDKs (`@siebly/hyperliquid-api`, `binance`, `bybit-api`, `okx-api`, `bitget-api`, `kucoin-api`, `gateio-api`, `coinbase-api`, `@siebly/kraken-api`, `@siebly/htx-api`) working cleanly.
4. Run `npm run typecheck && npm run build && npm run smoke` before opening a pull request.
