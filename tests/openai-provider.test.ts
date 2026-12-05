import assert from "node:assert/strict";
import { test } from "node:test";
import { openAIProvider } from "../lib/openai-provider";

test("the direct provider sends a bounded tool call and returns its usage to the trial", async (t) => {
  const model = "gpt-4.1-mini-2025-04-14";
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init: RequestInit) => {
    assert.equal(String(url), "https://api.openai.com/v1/chat/completions");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer test-only");
    const request = JSON.parse(String(init.body));
    assert.equal(request.model, model);
    assert.equal(request.max_completion_tokens, 220);
    assert.equal(request.service_tier, "default");
    assert.equal(request.store, false);
    assert.equal(request.parallel_tool_calls, false);
    assert.equal(request.tool_choice.function.name, "ask_question");
    assert.deepEqual(request.tools[0].function.parameters, { type: "object" });
    return Response.json({
      id: "fixture", model, usage: { prompt_tokens: 10, completion_tokens: 3 },
      choices: [{ finish_reason: "tool_calls", message: { tool_calls: [{ id: "q1", type: "function",
        function: { name: "ask_question", arguments: JSON.stringify({ question: "Who uses it?" }) } }] } }],
    });
  });
  const result = await openAIProvider("test-only").messages.create({
    model, system: "Interview", messages: [{ role: "user", content: "Seed library" }], max_tokens: 220,
    tools: [{ name: "ask_question", input_schema: { type: "object" } }],
    tool_choice: { type: "tool", name: "ask_question" },
  });
  assert.equal(result.stop_reason, "tool_use");
  assert.deepEqual(result.content, [{ type: "tool_use", id: "q1", name: "ask_question", input: { question: "Who uses it?" } }]);
  assert.deepEqual(result.usage, { input_tokens: 10, output_tokens: 3 });
});

test("private editor calls receive text from the direct provider", async (t) => {
  t.mock.method(globalThis, "fetch", async (_url: string | URL | Request, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    assert.equal(request.tools, undefined);
    assert.equal(request.temperature, 0.3);
    return Response.json({ id: "fixture", model: request.model,
      choices: [{ finish_reason: "stop", message: { content: "An editable brief" } }] });
  });
  const result = await openAIProvider("test-only").messages.create({
    model: "gpt-4.1-mini-2025-04-14", system: "Edit",
    messages: [{ role: "user", content: "Example" }], max_tokens: 4000, temperature: 0.3,
  });
  assert.deepEqual(result.content, [{ type: "text", text: "An editable brief" }]);
  assert.equal(result.stop_reason, "end_turn");
});
