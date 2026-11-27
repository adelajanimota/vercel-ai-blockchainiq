// Pays x402 HTTP 402s through a Binance Agentic Wallet — keys stay in
// Binance's MPC wallet, no private key ever touches this process.
// Needs the `baw` CLI signed in (`baw auth signin`).
import { execFileSync } from "node:child_process";

export const BASE_NETWORK = "eip155:8453";

/** Default runner: call the baw CLI and parse its --json output. */
function defaultRunner(bin, args) {
  const out = execFileSync(bin, [...args, "--json"], {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(out);
}

/** Unwrap a baw --json result or throw with the failing step named. */
function requireSuccess(result, step) {
  if (!result?.success) {
    throw new Error(`baw ${step} failed: ${JSON.stringify(result)?.slice(0, 500)}`);
  }
  return result.data;
}

/**
 * Pick the signable payment option: READY_TO_SIGN, on the wanted network,
 * priced at or under the per-call cap. Throws listing the options otherwise.
 */
export function pickSignableOption(preview, { network = BASE_NETWORK, maxUsdPerCall = 0.1 } = {}) {
  const option = preview?.options?.find(
    (o) =>
      o.status === "READY_TO_SIGN" &&
      o.originalAccept?.network === network &&
      Number(o.amountUsd) <= maxUsdPerCall
  );
  if (!option) {
    const summary = (preview?.options ?? []).map((o) => [o.index, o.status, o.reasons]);
    throw new Error(
      `No signable ${network} option under $${maxUsdPerCall}: ${JSON.stringify(summary)}`
    );
  }
  return option;
}

/**
 * Milliseconds to wait before replaying, so the facilitator's simulation does
 * not revert with "authorization is not yet valid". The signed authorization
 * carries a validAfter (unix seconds); we wait until 3s past it. Returns 0
 * when the header cannot be read or the time has already passed.
 */
export function validAfterWaitMs(paymentHeaderValue) {
  try {
    const payload = JSON.parse(Buffer.from(paymentHeaderValue, "base64").toString("utf8"));
    const validAfter = Number(payload?.payload?.authorization?.validAfter ?? 0);
    return (validAfter + 3) * 1000 - Date.now();
  } catch {
    return 0;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * fetch wrapper: on HTTP 402, preview the payment with the Agentic Wallet,
 * sign the option under the cap, wait out validAfter, then replay once with
 * the payment header. Non-402 responses pass through untouched.
 *
 * Options: network (default eip155:8453 = Base), maxUsdPerCall (default 0.1),
 * log (default silent), bawBin (default $BAW_BIN or "baw"), run (injectable
 * baw runner — used by tests to avoid spawning the CLI).
 */
export function createBinanceAgenticFetch({
  network = BASE_NETWORK,
  maxUsdPerCall = 0.1,
  log = () => {},
  bawBin,
  run,
} = {}) {
  const bin = bawBin || process.env.BAW_BIN || "baw";
  const runBaw = run ?? ((args) => defaultRunner(bin, args));

  return async function payFetch(url, init = {}) {
    const first = await fetch(url, init);
    if (first.status !== 402) return first;

    const required = first.headers.get("payment-required");
    if (!required) return first;

    const preview = requireSuccess(
      runBaw(["x402-payment", "preview", "--paymentRequirements", required]),
      "x402-payment preview"
    );
    const option = pickSignableOption(preview, { network, maxUsdPerCall });
    log(`Paying ${option.amount} ${option.tokenSymbol} from ${option.userWalletAddress}`);

    const signed = requireSuccess(
      runBaw([
        "x402-payment",
        "sign",
        "--paymentId",
        preview.paymentId,
        "--selectedIndex",
        String(option.index),
      ]),
      "x402-payment sign"
    );

    const waitMs = validAfterWaitMs(signed.paymentHeaderValue);
    if (waitMs > 0 && waitMs < 120000) await sleep(waitMs);

    const headers = new Headers(init.headers || {});
    headers.set(signed.paymentHeaderName, signed.paymentHeaderValue);
    const paid = await fetch(url, { ...init, headers });
    if (paid.status === 402) {
      const why = paid.headers.get("payment-required");
      log(`Payment rejected: ${why ? Buffer.from(why, "base64").toString("utf8") : "no reason given"}`);
    }
    return paid;
  };
}
