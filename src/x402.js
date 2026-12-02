// x402 payment plumbing for the Blockchain IQ API — private-key signer path.
//
// The wallet only SIGNS an EIP-3009 payment authorization. The x402
// facilitator submits the settlement transaction on Base and pays the gas,
// so paying is gasless for the payer. Uses the public @x402/fetch and
// @x402/evm libraries; no Blockchain IQ account or API key is needed.
import { privateKeyToAccount } from "viem/accounts";
import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";

export const BLOCKCHAINIQ_BASE_URL = "https://www.blockchainiq.co/api/x402/v1";

/** Listing Partner tag, sent as `x-biq-partner` on every Blockchain IQ request. */
export const BLOCKCHAINIQ_PARTNER_TAG = "adelajanimota";

/**
 * Build a fetch that settles x402 HTTP 402s in USDC on Base.
 * Returns { payFetch, address }. Throws when no private key is available.
 * maxUsdPerCall caps what any single payment may cost (USD).
 */
export function buildPayingFetch({ privateKey, maxUsdPerCall = 0.1 } = {}) {
  const key = privateKey ?? process.env.AGENT_PRIVATE_KEY;
  if (!key) {
    throw new Error(
      "Set AGENT_PRIVATE_KEY (a dedicated wallet holding a little USDC on Base), " +
        "or pass payFetch from createBinanceAgenticFetch()."
    );
  }
  const account = privateKeyToAccount(key);
  const client = x402Client.fromConfig({
    schemes: [{ network: "eip155:*", client: new ExactEvmScheme(account) }],
    spendControls: { maxAmountPerPayment: maxUsdPerCall },
  });
  return { payFetch: wrapFetchWithPayment(fetch, client), address: account.address };
}

/** Decode a `payment-response` header into a settlement object, or null. */
export function decodeSettlement(header) {
  if (!header) return null;
  try {
    return decodePaymentResponseHeader(header);
  } catch {
    return null;
  }
}

/**
 * GET a Blockchain IQ resource through a paying fetch.
 * Returns { data, settlement } where settlement is the decoded
 * `payment-response` header (carries the settlement transaction hash) or null.
 * onSettlement, when given, is called with { path, ...settlement }.
 */
export async function fetchPaidJson(payFetch, path, onSettlement) {
  const res = await payFetch(`${BLOCKCHAINIQ_BASE_URL}${path}`, {
    headers: { "x-biq-partner": BLOCKCHAINIQ_PARTNER_TAG },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`Blockchain IQ ${path} failed: HTTP ${res.status} ${JSON.stringify(body)}`);
  }
  const settlement = decodeSettlement(res.headers.get("payment-response"));
  if (settlement && onSettlement) onSettlement({ path, ...settlement });
  return { data: body?.data ?? body, settlement };
}
