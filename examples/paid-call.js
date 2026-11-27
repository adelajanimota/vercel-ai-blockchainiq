// Makes one paid x402 call to /brief ($0.01) through the AI SDK tool and
// prints the settlement transaction hash.
//
//   node examples/paid-call.js --dry-run        (no network, no spend)
//   AGENT_PRIVATE_KEY=0x... node examples/paid-call.js
//   BLOCKCHAINIQ_SIGNER=binance node examples/paid-call.js   (Binance Agentic Wallet)
//
// Use a dedicated wallet with a small USDC balance on Base. Settlement is
// gasless for the payer, and the spend cap refuses any call above maxUsdPerCall.
import { createBlockchainIQTools, createBinanceAgenticFetch } from "../src/index.js";

const dryRun = process.argv.includes("--dry-run");
const useBinance = process.env.BLOCKCHAINIQ_SIGNER === "binance";
const maxUsdPerCall = 0.02;

if (dryRun) {
  console.log("dry run — would call /brief ($0.01 USDC on Base)");
  console.log(
    `signer: ${useBinance ? "Binance Agentic Wallet (baw CLI)" : "AGENT_PRIVATE_KEY env var"}`
  );
  console.log(`spend cap: $${maxUsdPerCall} per call`);
  console.log("no network calls made, nothing spent");
  process.exit(0);
}

let settlement;
const tools = createBlockchainIQTools({
  maxUsdPerCall,
  onSettlement: (s) => {
    settlement = s;
  },
  ...(useBinance
    ? { payFetch: createBinanceAgenticFetch({ maxUsdPerCall, log: console.log }) }
    : {}),
});

const out = await tools.blockchainiqBrief.execute(
  {},
  { toolCallId: "demo-brief", messages: [] }
);
console.log("brief:", out.slice(0, 400), "...");
console.log("settlement:", JSON.stringify(settlement, null, 2));
if (settlement?.transaction) {
  console.log(`https://basescan.org/tx/${settlement.transaction}`);
}
