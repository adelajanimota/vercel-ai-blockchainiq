// Vercel AI SDK tools for the Blockchain IQ x402 API: crypto market data your
// agent buys per call in USDC on Base. No account, no API key.
import { tool } from "ai";
import { z } from "zod";
import { BLOCKCHAINIQ_BASE_URL, buildPayingFetch, fetchPaidJson } from "./x402.js";

export { BLOCKCHAINIQ_BASE_URL, buildPayingFetch, fetchPaidJson };
export { createBinanceAgenticFetch } from "./binance-signer.js";

const eventRiskInput = z.object({
  days: z
    .number()
    .int()
    .min(1)
    .max(90)
    .optional()
    .describe("Window length in days, default 7"),
  minImportance: z
    .number()
    .int()
    .min(1)
    .max(3)
    .optional()
    .describe("Lowest importance to include, default 1"),
});

/**
 * Returns AI SDK tools: blockchainiqBrief ($0.01) and blockchainiqEventRisk ($0.05).
 *
 * Options:
 * - privateKey: wallet key for the private-key signer (or AGENT_PRIVATE_KEY env).
 *   Ignored when payFetch is given.
 * - maxUsdPerCall: per-payment spend cap in USD (default 0.1). Any payment
 *   above the cap is refused before signing.
 * - onSettlement(settlement): called after a paid call with { path, ...settlement };
 *   settlement.transaction is the Base settlement tx hash.
 * - payFetch: a paying fetch, e.g. createBinanceAgenticFetch() to pay from a
 *   Binance Agentic Wallet instead of a private key.
 */
export function createBlockchainIQTools(options = {}) {
  const payFetch = options.payFetch ?? buildPayingFetch(options).payFetch;
  const { onSettlement } = options;

  const blockchainiqBrief = tool({
    description:
      "Crypto market brief (paid, $0.01 USDC via x402): BTC, ETH, SOL and XRP prices with 24h/7d/30d moves, scheduled events in the next 48 hours, and risk flags. Use as the opening call of a trading or research loop.",
    inputSchema: z.object({}),
    execute: async () =>
      JSON.stringify((await fetchPaidJson(payFetch, "/brief", onSettlement)).data),
  });

  const blockchainiqEventRisk = tool({
    description:
      "Scheduled market-moving events (paid, $0.05 USDC via x402): US data releases, FOMC/ECB/BoJ decisions, Treasury auctions and crypto/regulatory milestones, each with importance 1-3 and its official source. Check before acting on a trade.",
    inputSchema: eventRiskInput,
    execute: async ({ days, minImportance }) => {
      const q = new URLSearchParams();
      if (days !== undefined) q.set("days", String(days));
      if (minImportance !== undefined) q.set("minImportance", String(minImportance));
      const qs = q.toString() ? `?${q}` : "";
      return JSON.stringify(
        (await fetchPaidJson(payFetch, `/event-risk${qs}`, onSettlement)).data
      );
    },
  });

  return { blockchainiqBrief, blockchainiqEventRisk };
}
