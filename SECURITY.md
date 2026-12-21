# Security Policy

## Scope

`langgraph-crypto-agent` queries public market-data endpoints across 10 crypto exchanges using the official Siebly TypeScript SDKs. It does not store credentials, sign private requests, or submit orders.

## If You Add Authenticated Exchange Calls

When extending this workflow with private endpoints from any Siebly SDK:

- Restrict every exchange API key with a strict IP whitelist.
- Grant only the minimum permissions required for your workflow (never enable withdrawals on trading or read-only keys).
- Load credentials from environment variables or a secret manager rather than committing them to source control.

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories on this repository, or open a minimal issue without sensitive details requesting a private contact channel.
