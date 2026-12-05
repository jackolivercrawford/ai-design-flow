import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { advanceInput, applyTrialOutput, trialDiagnostic, trialHold, trialRefund } from "../lib/trial-model";
import { billingMonths } from "../lib/trial-store";

const direct = "claude-sonnet-4-6";
function message(name: string, input: unknown): Anthropic.Message {
  return { model: direct, stop_reason: "tool_use", usage: { input_tokens: 30, output_tokens: 20 },
    content: [{ type: "tool_use", name, input }] } as Anthropic.Message;
}

test("adaptive transcript, one linked requirement for each answer, and parseable prototype", () => {
  let state = advanceInput(undefined, 0, "Build a neighborhood seed library");
  for (let i = 1; i <= 3; i++) {
    const question = "What should the seed library do at stage " + i + "?";
    state = applyTrialOutput(state, message("ask_question", { question }));
    assert.throws(() => applyTrialOutput(state, message("ask_question", { question })));
    state = advanceInput(state, i, "Stage " + i);
  }
  assert.deepEqual(state.turns.map((item) => item.answer), ["Stage 1", "Stage 2", "Stage 3"]);
  const spec = { title: "Seed library", requirements: ["Browse seeds", "Mark a loan", "View loans"],
    body: "const [n,setN]=React.useState(0); return React.createElement('button',{onClick:()=>setN(n+1)},n);" };
  const result = applyTrialOutput(state, message("present_prototype", spec)).result!;
  assert.deepEqual(result.requirements.map((r) => r.questionNumber), [1, 2, 3]);
  assert.match(result.code, /^export default function Prototype/);
  assert.throws(() => applyTrialOutput(state, message("present_prototype", { ...spec, body: "React.useState(; return" })));
  assert.throws(() => applyTrialOutput(state, message("present_prototype", { ...spec, requirements: ["One"] })));
});

test("settlement uses model pricing, rounds up, and keeps unverified usage reserved", () => {
  const response = message("ask_question", {});
  const hold = trialHold(3, direct);
  assert.equal(trialRefund(response, hold, direct), hold - 30 * 3 - 20 * 15);
  assert.equal(trialRefund(undefined, hold, direct), 0);
  assert.equal(trialRefund({ ...response, model: "unknown" }, hold, direct), 0);
  const mini = "openai/gpt-4.1-mini";
  assert.equal(trialHold(0, "unknown"), 0);
  assert.equal(trialRefund({ ...response, model: mini, usage: { input_tokens: 1, output_tokens: 2 } }, trialHold(0, mini), mini), trialHold(0, mini) - 4);
  assert.equal(trialRefund({ ...response, usage: { input_tokens: -1, output_tokens: 0 } }, hold, direct), 0);
  assert.equal(trialRefund({ ...response, usage: { ...response.usage, cache_creation_input_tokens: 100 } } as Anthropic.Message, hold, direct), 0);
});

test("in-flight requests across a UTC boundary reserve both months", () => {
  assert.deepEqual(billingMonths(Date.parse("2026-12-31T23:58Z")), ["2026-12", "2027-01"]);
  assert.deepEqual(billingMonths(Date.parse("2027-01-01T00:01Z")), ["2027-01"]);
});

test("response diagnostics disclose only controlled reason labels", () => {
  const userText = "sensitive interview value must never appear in logs";
  assert.deepEqual(trialDiagnostic("response", new SyntaxError(userText), userText),
    { stage: "response", reason: "invalid_javascript", stop: "unknown" });
  assert.deepEqual(trialDiagnostic("provider", new Error(userText), "tool_use"),
    { stage: "provider", status: undefined, reason: "unknown" });
  const response = { ...message("ask_question", { question: userText }), stop_reason: "max_tokens" } as Anthropic.Message;
  let failure: unknown;
  try { applyTrialOutput({ brief: userText, turns: [] }, response); } catch (cause) { failure = cause; }
  assert.deepEqual(trialDiagnostic("response", failure, response.stop_reason),
    { stage: "response", reason: "unexpected_stop", stop: "max_tokens" });
});
