import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { billingMonths, privateDocuments } from "../lib/trial-store";

test("confirmed OpenAI billing denial preserves the original step, retry and budget", async (t) => {
  // This test file runs in its own process. Both the provider and the private store are local fixtures.
  process.env.PROTOSYNTHETIC_DIRECT_OPENAI = "1";
  process.env.PROTOSYNTHETIC_TRIAL_OPENAI_API_KEY = "fixture";
  const { POST } = await import("../app/api/trial/route");
  const { trialHold } = await import("../lib/trial-model");
  const stored = new Map<string, { etag: string; text: string }>();
  t.mock.method(privateDocuments, "read", async (path: string) => stored.get(path) ?? null);
  t.mock.method(privateDocuments, "write", async (path: string, text: string, etag: string | null) => {
    if ((stored.get(path)?.etag ?? null) !== etag) return false;
    stored.set(path, { text, etag: randomUUID() });
    return true;
  });
  const warnings = t.mock.method(console, "warn", () => {});
  let outcome: "denied" | "success" | "ambiguous" = "denied";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init: RequestInit) => {
    assert.equal(String(url), "https://api.openai.com/v1/chat/completions");
    calls++;
    if (outcome !== "success")
      return Response.json({ error: { message: "fixture billing details are private",
        type: outcome === "denied" ? "insufficient_quota" : "rate_limit_error", code: "credit_balance_exhausted" } }, { status: 429 });
    const { model, messages } = JSON.parse(String(init.body));
    const transcript = JSON.parse(messages[1].content);
    return Response.json({ id: "fixture", model, usage: { prompt_tokens: 10, completion_tokens: 10 },
      choices: [{ finish_reason: "tool_calls", message: { tool_calls: [
        { type: "function", id: "fixture", function: { name: "ask_question",
          arguments: JSON.stringify({ question: "Question " + (transcript.turns.length + 1) + "?" }) } },
      ] } }] });
  });
  const trialId = randomUUID(), origin = "https://trial.test";
  function send(data: object) {
    return POST(new NextRequest(origin + "/api/trial", { method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ trialId, ...data }) }));
  }
  const balance = () => JSON.parse(stored.get("public-trial/v1/budget.json")!.text).months[billingMonths(Date.now())[0]];
  const start = { step: 0, brief: "Seed library" };
  const denied = await send(start);
  assert.equal(denied.status, 503);
  const payload = await denied.json();
  assert.equal(payload.code, "UNAVAILABLE");
  assert.equal(payload.retrySameStep, true);
  assert.match(payload.error, /prepared example/);
  assert.equal(payload.nextAttempt, undefined);
  assert.equal(balance(), 0);
  assert.deepEqual(warnings.mock.calls[0].arguments, ["Public trial generation failed",
    { stage: "provider", status: 429, reason: "credit_balance_exhausted" }]);
  assert.deepEqual(await (await send({ action: "status" })).json(), payload);
  assert.equal(calls, 1);
  outcome = "success";
  assert.equal((await send(start)).status, 200);
  assert.equal(balance(), 20);

  // A previously interrupted generation keeps its unknown charge; a later billing denial
  // during the one permitted retry releases only its own hold and preserves that same retry.
  const answer = { step: 1, answer: "Gardeners" };
  outcome = "ambiguous";
  const interrupted = await send(answer);
  assert.equal(interrupted.status, 502);
  assert.equal((await interrupted.json()).nextAttempt, 1);
  const unknown = balance();
  assert.equal(unknown, 20 + trialHold(1));
  const retry = { ...answer, attempt: 1 };
  outcome = "denied";
  assert.deepEqual(await (await send(retry)).json(), payload);
  assert.deepEqual(await (await send({ action: "status" })).json(), payload);
  assert.equal(balance(), unknown);
  outcome = "success";
  const recovered = await send(retry);
  assert.equal(recovered.status, 200);
  const state = await recovered.json();
  assert.equal(state.turns[0].answer, "Gardeners");
  assert.equal(state.turns.length, 2);
  assert.equal(balance(), unknown + 20);
  assert.deepEqual(await (await send(retry)).json(), state);
  assert.equal(calls, 5);
});
