# vercel-ai-blockchainiq

Vercel AI SDK tools for the [Blockchain IQ](https://www.blockchainiq.co/agents?partner=adelajanimota)
x402 API: crypto market data your agent buys per call in USDC on Base.
No account, no API key.

Listed as a Blockchain IQ Listing Partner — requests carry the
`x-biq-partner: adelajanimota` tag.

| Tool | Resource | Price |
|---|---|---|
| `blockchainiqBrief` | `/brief` (BTC, ETH, SOL, XRP moves, 48h events, risk flags) | $0.01 |
| `blockchainiqEventRisk` | `/event-risk` (`days`, `minImportance`) | $0.05 |

Prices from the free catalog: https://www.blockchainiq.co/api/x402/v1?partner=adelajanimota

## BIQ Signed Oracle

| Endpoint | What it returns | Price |
|---|---|---|
| `GET /api/x402/v1/oracle/price/{symbol}` | Signed price for cbBTC or WETH — a BIQ Price on Base, EIP-712 signed so a smart contract can check it against the BIQVerifier on Base | $0.03 |
| `GET /api/x402/v1/oracle/keys` | Public keys to verify a report (ECDSA signer, verifier address, post-quantum keys) | Free |
| `GET /api/x402/v1/oracle/log/{YYYY-MM-DD}` | Every report signed that day, with a post-quantum signed root | Free |

Every call carries the `x-biq-partner: adelajanimota` tag. Full catalogue: https://www.blockchainiq.co/api/x402/v1?partner=adelajanimota — also available via the `get_signed_value` tool on Blockchain IQ's MCP server and the npm packages `blockchainiq-x402-agentkit` 1.2.0 (Coinbase AgentKit) and `plugin-blockchainiq` 0.3.0 (ElizaOS).

## Install

```sh
npm install
```

## Use

```js
import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { createBlockchainIQTools } from "vercel-ai-blockchainiq";

// Pay from a Binance Agentic Wallet (no private key — see below), or set
// AGENT_PRIVATE_KEY to a dedicated wallet holding a little USDC on Base.
const tools = createBlockchainIQTools({ maxUsdPerCall: 0.1 });

const { text } = await generateText({
  model: openai("gpt-5-mini"),
  tools,
  prompt: "Brief me on the crypto market, then flag the big events this week.",
});
console.log(text);
```

Or call a tool directly, no model needed:

```js
const out = await tools.blockchainiqBrief.execute(
  {},
  { toolCallId: "brief-1", messages: [] }
);
console.log(out); // JSON string
```

## Paying

Two ways to pay, both settle in USDC on Base. The wallet only **signs** an
EIP-3009 payment authorization — the x402 facilitator submits the settlement
transaction and pays the gas, so paying is **gasless for the payer**.

**1. Binance Agentic Wallet (no private key, recommended)**

```sh
npm i -g @binance/agentic-wallet
baw auth signin
```

```js
import { createBlockchainIQTools, createBinanceAgenticFetch } from "vercel-ai-blockchainiq";

const tools = createBlockchainIQTools({
  maxUsdPerCall: 0.1,
  payFetch: createBinanceAgenticFetch({ maxUsdPerCall: 0.1 }),
});
```

**2. Private key**

```sh
AGENT_PRIVATE_KEY=0x... node examples/paid-call.js
```

Use a dedicated wallet with a small USDC balance on Base. `maxUsdPerCall`
(default `0.1`) caps what any single payment may cost — anything above it is
refused before signing.

## Paid-call demo

```sh
# Check what would happen without spending anything:
npm run demo:dry

# One real paid call to /brief ($0.01), prints the settlement tx hash:
AGENT_PRIVATE_KEY=0x... npm run demo
# or, from a Binance Agentic Wallet:
BLOCKCHAINIQ_SIGNER=binance npm run demo
```

The demo prints the brief, the settlement object, and a Basescan link for the
settlement transaction. Pass `onSettlement` to `createBlockchainIQTools` to
capture the settlement (including `settlement.transaction`) in your own code.

## Tests

```sh
npm test
```

Node's built-in test runner, mocked `fetch` and a stubbed `baw` CLI — no
network, no spending, no keys.

## Contest

Built for the Blockchain IQ Happy Holidays Build Contest — Vercel AI SDK slot
(rules: https://www.blockchainiq.co/happy-holidays). Entry needs a public repo
with a license and README plus at least one paid call to the x402 API; this
repo is the entry, and `examples/paid-call.js` makes that call.

Data is market data, not investment advice. MIT license.
