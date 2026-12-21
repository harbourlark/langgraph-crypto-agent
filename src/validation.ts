import type { CandleInterval } from '@siebly/hyperliquid-api';
import {
  ALL_EXCHANGES,
  VALID_CANDLE_INTERVALS,
  type ExchangeId,
} from './types.js';

const EXCHANGE_SET = new Set<string>(ALL_EXCHANGES);
const INTERVAL_SET = new Set<string>(VALID_CANDLE_INTERVALS);
const BASE_SYMBOL_PATTERN = /^[A-Z0-9]{1,20}$/;

export function normalizeBase(symbol: string): string {
  return symbol
    .trim()
    .toUpperCase()
    .replace(/[-/_]?(USDT|USDC|USD|PERP)$/, '');
}

export function assertValidSymbol(rawSymbol: string): string {
  if (typeof rawSymbol !== 'string') {
    throw new Error('Symbol must be a non-empty string (for example "BTC", "ETH", or "SOL").');
  }
  const base = normalizeBase(rawSymbol);
  if (!BASE_SYMBOL_PATTERN.test(base)) {
    throw new Error(
      `Invalid asset symbol "${rawSymbol}". Expected an alphanumeric base ticker such as BTC, ETH, or SOL.`,
    );
  }
  return base;
}

export function isExchangeId(value: string): value is ExchangeId {
  return EXCHANGE_SET.has(value);
}

export function isCandleInterval(value: string): value is CandleInterval {
  return INTERVAL_SET.has(value);
}

export function assertValidCandleInterval(interval: string): CandleInterval {
  if (!isCandleInterval(interval)) {
    throw new Error(
      `Unsupported candle interval "${interval}". Expected one of: ${VALID_CANDLE_INTERVALS.join(', ')}.`,
    );
  }
  return interval;
}

/**
 * Validate and deduplicate an exchange list while preserving caller order.
 * Defaults to all 10 active Siebly SDK exchanges when omitted.
 */
export function resolveExchanges(
  exchanges?: ReadonlyArray<string>,
): ExchangeId[] {
  if (exchanges === undefined) {
    return [...ALL_EXCHANGES];
  }
  if (!Array.isArray(exchanges) || exchanges.length === 0) {
    throw new Error(
      `Exchanges must be a non-empty array chosen from: ${ALL_EXCHANGES.join(', ')}.`,
    );
  }
  const deduped: ExchangeId[] = [];
  const seen = new Set<ExchangeId>();
  for (const item of exchanges) {
    const cleaned = typeof item === 'string' ? item.trim().toLowerCase() : '';
    if (!isExchangeId(cleaned)) {
      throw new Error(
        `Unknown exchange "${String(item)}". Supported exchanges: ${ALL_EXCHANGES.join(', ')}.`,
      );
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      deduped.push(cleaned);
    }
  }
  return deduped;
}

export function assertValidPositiveInt(
  name: string,
  value: number,
  min: number,
  max: number,
): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max} (got ${String(value)}).`);
  }
  return value;
}

export function assertValidTimeoutMs(
  timeoutMs: number | undefined,
  defaultMs = 15_000,
): number {
  if (timeoutMs === undefined) {
    return defaultMs;
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 500 || timeoutMs > 120_000) {
    throw new Error(
      `timeoutMs must be a finite number between 500 and 120000 (got ${String(timeoutMs)}).`,
    );
  }
  return Math.round(timeoutMs);
}

export function isValidEthereumAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address.trim());
}
