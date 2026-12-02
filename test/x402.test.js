import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createBinanceAgenticFetch,
  pickSignableOption,
  validAfterWaitMs,
} from "../src/binance-signer.js";
import { fetchPaidJson, decodeSettlement, buildPayingFetch } from "../src/x402.js";
import { createBlockchainIQTools } from "../src/index.js";

// ---------------------------------------------------------------------------
// helpers: fake HTTP responses and a recording fetch
// ---------------------------------------------------------------------------

const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64");

function jsonResponse(obj, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function settlementHeader(tx) {
  return b64({
    success: true,
    transaction: tx,
    network: "eip155:8453",
    payer: "0xe11d2C2E39DD18Cf91C414c98E4837055532cd83",
  });
}

function recordingFetch(handler) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push({ url, init });
    return handler(url, init, calls.length);
  };
  return { fetchFn, calls };
}

// A preview with one good Base option, one over-cap option and one wrong-network option.
function previewFixture() {
  return {
    paymentId: "pay_123",
    options: [
      {
        index: 0,
        status: "READY_TO_SIGN",
        originalAccept: { network: "eip155:8453" },
        amountUsd: "0.01",
        amount: "10000",
        tokenSymbol: "USDC",
        userWalletAddress: "0xe11d2C2E39DD18Cf91C414c98E4837055532cd83",
      },
      {
        index: 1,
        status: "READY_TO_SIGN",
        originalAccept: { network: "eip155:8453" },
        amountUsd: "5.00",
        reasons: ["over cap"],
      },
      {
        index: 2,
        status: "READY_TO_SIGN",
        originalAccept: { network: "eip155:1" },
        amountUsd: "0.01",
      },
    ],
  };
}

function signFixture(validAfterSecondsAgo = 3600) {
  return {
    paymentHeaderName: "PAYMENT-SIGNATURE",
    paymentHeaderValue: b64({
      payload: {
        authorization: { validAfter: Math.floor(Date.now() / 1000) - validAfterSecondsAgo },
      },
    }),
  };
}

function bawStub({ preview = previewFixture(), sign = signFixture() } = {}) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    if (args[0] === "x402-payment" && args[1] === "preview") {
      return { success: true, data: preview };
    }
    if (args[0] === "x402-payment" && args[1] === "sign") {
      return { success: true, data: sign };
    }
    throw new Error(`unexpected baw call: ${args.join(" ")}`);
  };
  return { run, calls };
}

// ---------------------------------------------------------------------------
// Binance Agentic Wallet fetch wrapper
// ---------------------------------------------------------------------------

test("BAW fetch: non-402 passes through untouched, no baw calls", async () => {
  const realFetch = globalThis.fetch;
  const ok = jsonResponse({ data: { hello: "world" } });
  globalThis.fetch = async () => ok;
  try {
    const { run, calls } = bawStub();
    const payFetch = createBinanceAgenticFetch({ run });
    const res = await payFetch("https://example.test/brief");
    assert.equal(res, ok);
    assert.equal(calls.length, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("BAW fetch: 402 without a payment-required header returns the 402", async () => {
  const realFetch = globalThis.fetch;
  const { fetchFn } = recordingFetch(() => new Response("nope", { status: 402 }));
  globalThis.fetch = fetchFn;
  try {
    const payFetch = createBinanceAgenticFetch({ run: bawStub().run });
    const res = await payFetch("https://example.test/brief");
    assert.equal(res.status, 402);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("BAW fetch: 402 pays via preview+sign and replays with the payment header", async () => {
  const realFetch = globalThis.fetch;
  const required = b64({ accepts: [] });
  const paidBody = { data: { asOf: "2026-11-27" } };
  const { fetchFn, calls } = recordingFetch((url, init, n) => {
    if (n === 1) {
      return new Response("Payment Required", {
        status: 402,
        headers: { "payment-required": required },
      });
    }
    return jsonResponse(paidBody, {
      headers: { "payment-response": settlementHeader("0xabc123") },
    });
  });
  globalThis.fetch = fetchFn;
  try {
    const { run, calls: bawCalls } = bawStub();
    const seen = [];
    const payFetch = createBinanceAgenticFetch({ run, log: (m) => seen.push(m) });
    const res = await payFetch("https://example.test/brief");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), paidBody);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].init.headers.get("PAYMENT-SIGNATURE"), signFixture().paymentHeaderValue);
    assert.deepEqual(bawCalls[0].slice(0, 2), ["x402-payment", "preview"]);
    assert.ok(bawCalls[0].includes(required));
    assert.deepEqual(bawCalls[1].slice(0, 2), ["x402-payment", "sign"]);
    assert.ok(bawCalls[1].includes("pay_123"));
    assert.ok(seen.some((m) => m.includes("Paying 10000 USDC")));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("BAW fetch: replay still 402 returns the 402 response", async () => {
  const realFetch = globalThis.fetch;
  const { fetchFn } = recordingFetch(() =>
    new Response("Payment Required", {
      status: 402,
      headers: { "payment-required": b64({ accepts: [] }) },
    })
  );
  globalThis.fetch = fetchFn;
  try {
    const payFetch = createBinanceAgenticFetch({ run: bawStub().run, log: () => {} });
    const res = await payFetch("https://example.test/brief");
    assert.equal(res.status, 402);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("pickSignableOption: picks the ready Base option under the cap", () => {
  const opt = pickSignableOption(previewFixture(), { maxUsdPerCall: 0.1 });
  assert.equal(opt.index, 0);
  assert.equal(opt.tokenSymbol, "USDC");
});

test("pickSignableOption: throws when nothing is signable under the cap", () => {
  assert.throws(
    () => pickSignableOption(previewFixture(), { maxUsdPerCall: 0.001 }),
    /No signable eip155:8453 option under \$0\.001/
  );
  assert.throws(
    () => pickSignableOption({ options: [] }, { maxUsdPerCall: 0.1 }),
    /No signable/
  );
});

test("validAfterWaitMs: past validAfter means no wait; garbage means no wait", () => {
  assert.ok(validAfterWaitMs(signFixture().paymentHeaderValue) <= 0);
  assert.equal(validAfterWaitMs("not-base64!!!"), 0);
  assert.equal(validAfterWaitMs(""), 0);
});

// ---------------------------------------------------------------------------
// paid JSON GET + settlement decoding
// ---------------------------------------------------------------------------

test("decodeSettlement: null/garbage in, null out; valid header decodes", () => {
  assert.equal(decodeSettlement(null), null);
  assert.equal(decodeSettlement("not base64"), null);
  const s = decodeSettlement(settlementHeader("0xdeadbeef"));
  assert.equal(s.transaction, "0xdeadbeef");
  assert.equal(s.success, true);
});

test("fetchPaidJson: sends the Listing Partner tag on every request", async () => {
  const seen = [];
  const payFetch = async (url, init) => {
    seen.push({ url, init });
    return jsonResponse({ data: { ok: true } });
  };
  await fetchPaidJson(payFetch, "/brief");
  assert.equal(seen.length, 1);
  assert.ok(seen[0].url.endsWith("/brief"));
  assert.equal(seen[0].init.headers["x-biq-partner"], "adelajanimota");
});

test("fetchPaidJson: returns data + settlement and calls onSettlement", async () => {
  const seen = [];
  const payFetch = async () =>
    jsonResponse(
      { data: { asOf: "2026-11-27", coins: [] } },
      { headers: { "payment-response": settlementHeader("0xfeedface") } }
    );
  const { data, settlement } = await fetchPaidJson(payFetch, "/brief", (s) => seen.push(s));
  assert.deepEqual(data, { asOf: "2026-11-27", coins: [] });
  assert.equal(settlement.transaction, "0xfeedface");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].path, "/brief");
  assert.equal(seen[0].transaction, "0xfeedface");
});

test("fetchPaidJson: no payment-response header means settlement null", async () => {
  const payFetch = async () => jsonResponse({ data: { ok: true } });
  const { data, settlement } = await fetchPaidJson(payFetch, "/brief");
  assert.deepEqual(data, { ok: true });
  assert.equal(settlement, null);
});

test("fetchPaidJson: non-OK status throws with the status", async () => {
  const payFetch = async () => jsonResponse({ error: "nope" }, { status: 500 });
  await assert.rejects(() => fetchPaidJson(payFetch, "/brief"), /HTTP 500/);
});

test("buildPayingFetch: throws without a private key", () => {
  const saved = process.env.AGENT_PRIVATE_KEY;
  delete process.env.AGENT_PRIVATE_KEY;
  try {
    assert.throws(() => buildPayingFetch({}), /AGENT_PRIVATE_KEY/);
  } finally {
    if (saved !== undefined) process.env.AGENT_PRIVATE_KEY = saved;
  }
});

// ---------------------------------------------------------------------------
// AI SDK tools
// ---------------------------------------------------------------------------

test("tools: brief calls /brief; event-risk builds the query string", async () => {
  const seenUrls = [];
  const payFetch = async (url) => {
    seenUrls.push(url);
    return jsonResponse(
      { data: { ok: true } },
      { headers: { "payment-response": settlementHeader("0xtx1") } }
    );
  };
  const tools = createBlockchainIQTools({ payFetch });
  assert.deepEqual(Object.keys(tools).sort(), ["blockchainiqBrief", "blockchainiqEventRisk"]);
  for (const t of Object.values(tools)) {
    assert.equal(typeof t.execute, "function");
    assert.equal(typeof t.description, "string");
    assert.ok(t.inputSchema);
  }

  const briefOut = await tools.blockchainiqBrief.execute(
    {},
    { toolCallId: "t1", messages: [] }
  );
  assert.equal(briefOut, JSON.stringify({ ok: true }));
  assert.ok(seenUrls[0].endsWith("/brief"));

  const riskOut = await tools.blockchainiqEventRisk.execute(
    { days: 30, minImportance: 2 },
    { toolCallId: "t2", messages: [] }
  );
  assert.equal(riskOut, JSON.stringify({ ok: true }));
  assert.ok(seenUrls[1].includes("/event-risk?days=30&minImportance=2"));

  await tools.blockchainiqEventRisk.execute({}, { toolCallId: "t3", messages: [] });
  assert.ok(seenUrls[2].endsWith("/event-risk"));
});

test("tools: zod schemas reject out-of-range inputs", () => {
  const tools = createBlockchainIQTools({
    payFetch: async () => jsonResponse({ data: {} }),
  });
  const schema = tools.blockchainiqEventRisk.inputSchema;
  assert.throws(() => schema.parse({ days: 0 }), /days/);
  assert.throws(() => schema.parse({ days: 91 }), /days/);
  assert.throws(() => schema.parse({ minImportance: 4 }), /minImportance/);
  assert.deepEqual(schema.parse({ days: 30, minImportance: 2 }), {
    days: 30,
    minImportance: 2,
  });
  assert.deepEqual(tools.blockchainiqBrief.inputSchema.parse({}), {});
});
