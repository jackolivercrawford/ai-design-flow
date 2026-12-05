import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { claimTrial, settleTrial, billingMonths, privateDocuments } from "../lib/trial-store";

// Use the loopback Messages fixture even when the invoking shell enables direct OpenAI.
delete process.env.PROTOSYNTHETIC_DIRECT_OPENAI;
const route = import("../app/api/trial/route");
const model = import("../lib/trial-model");
const POST = async (req: NextRequest) => (await route).POST(req);

const origin = "https://example.test";
function request(input: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(origin + "/api/trial", { method: "POST",
    headers: { "Content-Type": "application/json", origin, ...headers }, body: JSON.stringify(input) });
}

test("rejects foreign origins, malformed or excessive inputs before contacting a service", async () => {
  const trialId = randomUUID();
  assert.equal((await POST(request({ trialId, step: 0, brief: "hello" }, { origin: "https://other.test" }))).status, 403);
  for (const data of [{}, { trialId, step: 4, answer: "ok" }, { trialId, step: 0, brief: "x".repeat(801) },
    { trialId, step: 1, answer: "x".repeat(9000) }, { trialId: "guessable", action: "status" }]) {
    assert.equal((await POST(request(data))).status, 400);
  }
});

test("unconfigured trial store fails closed and points to the prepared example", async (t) => {
  t.mock.method(privateDocuments, "read", async () => { throw new Error("Disconnected test store"); });
  const response = await POST(request({ trialId: randomUUID(), step: 0, brief: "Seed library" }));
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /prepared example/);
});

test("Blob-backed reservations, concurrent replay, full interview, and failure recovery", async (t) => {
  const { trialHold } = await model;
  const files = new Map<string, { text: string; etag: string }>();
  let writes = 0;
  t.mock.method(privateDocuments, "read", async (path: string) => files.get(path) ?? null);
  t.mock.method(privateDocuments, "write", async (path: string, text: string, etag: string | null) => {
    await Promise.resolve();
    if ((files.get(path)?.etag ?? null) !== etag) return false;
    writes++;
    files.set(path, { text, etag: randomUUID() });
    return true;
  });
  const ledgerPath = "public-trial/v1/budget.json";
  const month = billingMonths(Date.now())[0];
  const ledger = () => JSON.parse(files.get(ledgerPath)!.text);
  const balance = () => ledger().months[month];
  function setBalance(amount: number) {
    const data = ledger();
    data.months[month] = amount;
    files.set(ledgerPath, { text: JSON.stringify(data), etag: randomUUID() });
  }
  const now = Date.now();
  let providerCalls = 0;
  let unknownFailure = false;
  const seen: { brief: string; turns: { question: string; answer: string }[] }[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    res.setHeader("Content-Type", "application/json");
    assert.equal(req.url, "/v1/messages");
    providerCalls++;
    const transcript = JSON.parse(body.messages[0].content);
    seen.push(transcript);
    await pause(80);
    if (unknownFailure) { res.statusCode = 500; res.end(JSON.stringify({ error: { message: "fixture" } })); return; }
    const name = body.tool_choice.name;
    const schema = body.tools[0].input_schema;
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, Object.keys(schema.properties));
    const input = name === "ask_question" ? { question: "Question " + (transcript.turns.length + 1) + "?" }
      : { title: "Seed library", requirements: ["Browse", "Borrow", "Track"],
        body: "const [n,setN]=React.useState(0); return React.createElement('button',{onClick:()=>setN(n+1)},n);" };
    res.end(JSON.stringify({ model: "claude-sonnet-4-6", stop_reason: "tool_use", content: [{ type: "tool_use", name, input }],
      usage: { input_tokens: 30, output_tokens: 20 } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const local = `http://127.0.0.1:${address.port}`;
  for (const [key, value] of Object.entries({ ANTHROPIC_API_KEY: "fixture", ANTHROPIC_BASE_URL: local })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const trialId = randomUUID(), brief = "Seed library";
  const start = { trialId, step: 0, brief };
  const replies = await Promise.all(Array.from({ length: 4 }, () => POST(request(start))));
  assert.equal(providerCalls, 1);
  assert.ok(replies.some((reply) => reply.status === 202));
  assert.ok(replies.some((reply) => reply.status === 200));
  assert.equal((await POST(request({ ...start, brief: "Changed" }))).status, 409);
  for (let step = 1; step <= 3; step++) {
    const response = await POST(request({ trialId, step, answer: "Answer " + step }));
    assert.equal(response.status, 200);
    assert.equal(seen.at(-1)?.turns.at(-1)?.answer, "Answer " + step);
  }
  const writesBeforeReplay = writes;
  const state = await (await POST(request({ trialId, action: "status" }))).json();
  assert.deepEqual(state.result.requirements.map((item: { questionNumber: number }) => item.questionNumber), [1, 2, 3]);
  assert.deepEqual(await (await POST(request(start))).json(), state);
  assert.equal(providerCalls, 4);
  assert.equal(writesBeforeReplay, writes);
  assert.equal(balance(), 4 * (30 * 3 + 20 * 15));

  const failed = { trialId: randomUUID(), step: 0, brief: "test failed request" };
  unknownFailure = true;
  const diagnostics = t.mock.method(console, "warn", () => {});
  const before = balance();
  assert.equal((await (await POST(request(failed))).json()).nextAttempt, 1);
  assert.deepEqual(diagnostics.mock.calls[0].arguments, ["Public trial generation failed", { stage: "provider", status: 500, reason: "api_error" }]);
  assert.equal((await POST(request(failed))).status, 502);
  assert.equal((await POST(request({ trialId: failed.trialId, action: "status" }))).status, 502);
  assert.equal(providerCalls, 5);
  assert.equal(balance(), before + trialHold(0));
  unknownFailure = false;
  assert.equal((await POST(request({ ...failed, attempt: 1 }))).status, 200);
  assert.equal(balance(), before + trialHold(0) + 390);
  assert.equal((await POST(request({ ...start, trialId: randomUUID() }))).status, 200);
  assert.equal((await (await POST(request({ ...start, trialId: randomUUID() }))).json()).code, "RATE_LIMIT");

  const base = { trialId: randomUUID(), client: "other", step: 0, value: "hello", attempt: 0, now,
    hold: trialHold(0), enabled: true, owner: "initial" };
  setBalance(25_000_000 - base.hold);
  const [one, two] = await Promise.all([claimTrial(base), claimTrial({ ...base, trialId: randomUUID(), owner: randomUUID() })]);
  assert.deepEqual([one[0], two[0]].sort(), ["BUDGET_LIMIT", "CLAIMED"]);
  assert.equal(balance(), 25_000_000);
  setBalance(0);
  const expired = { ...base, trialId: randomUUID(), client: "new", owner: "crashed" };
  assert.equal((await claimTrial(expired))[0], "CLAIMED");
  assert.equal((await claimTrial({ ...expired, now: now + 151_000 }))[0], "GENERATION_FAILED");
  const retry = { ...expired, now: now + 151_000, attempt: 1, owner: "retry" };
  assert.equal((await claimTrial(retry))[0], "CLAIMED");
  assert.equal((await settleTrial(expired, undefined, expired.hold))[0], "STALE");
  assert.equal(balance(), 2 * expired.hold);
  assert.equal((await settleTrial(retry, undefined, retry.hold - 100))[0], "SAVED");
  assert.equal((await settleTrial(retry, undefined, retry.hold - 100))[0], "SAVED");
  assert.equal(balance(), expired.hold + 100);
});
