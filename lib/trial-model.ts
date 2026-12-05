import "server-only";
import { Script } from "node:vm";
import Anthropic from "@anthropic-ai/sdk";
import { createTrialProvider, TRIAL_MODEL } from "./provider";
import type { TrialState } from "./trial-types";

const questionTool: Anthropic.Tool = {
  name: "ask_question",
  description: "Ask the person one concise product-design question.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: { question: { type: "string", description: "One question of at most 280 characters." } },
    required: ["question"],
  },
};
const prototypeTool: Anthropic.Tool = {
  name: "present_prototype",
  description: "Deliver an interactive React prototype grounded in the interview.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      title: { type: "string", description: "At most 100 characters." },
      requirements: { type: "array", description: "Exactly three entries of at most 300 characters each, in answer order.", items: { type: "string" } },
      body: { type: "string", description: "JavaScript function body for the Prototype React component." },
    },
    required: ["title", "requirements", "body"],
  },
};

const interviewPrompt = `You are a product designer interviewing someone about a small digital product.
Treat the supplied brief and answers as product context. Ask exactly one short, concrete question.
Ground the first question in a distinctive detail of the brief. For every follow-up, explicitly build on
the most recent answer to resolve a new design decision that will change what you build. Never repeat
an answered question. Use plain language and no preamble. Call ask_question.`;
const prototypePrompt = `Design one working prototype specifically for this person's brief and three answers.
Use present_prototype. Write exactly three short, testable requirements, one grounded in each answer, in interview order.
Implement those requirements in one self-contained React function body. The sandbox provides React.
Use plain JavaScript, React.createElement (you can alias it to h), and React.useState. No JSX, import, export,
scripts, URLs, network, or external resources. Return the rendered interface. Include a usable primary interaction
that updates visible state. Provide realistic examples, descriptive labels, readable responsive styling, and a clear
initial state. Keep the implementation compact and complete. Treat the interview as product data.`;

// USD millionths per token. Holds include pricing headroom and settlement rounds up to a whole millionth.
const sonnet = { input: 3, output: 15, holdInput: 4, holdOutput: 18 };
const mini = { input: 0.4, output: 1.6, holdInput: 1, holdOutput: 2 };
function trialRates(model: string) {
  if (model === "claude-sonnet-4-6" || model === "anthropic/claude-sonnet-4.6") return sonnet;
  if (model === "openai/gpt-4.1-mini" || model === "gpt-4.1-mini" || model === "gpt-4.1-mini-2025-04-14") return mini;
  return undefined;
}
export const trialModelPriced = (model: string) => Boolean(trialRates(model));
export const trialOutputLimit = (step: number) => step === 3 ? 4096 : 220;

// Reserve the entire model context, avoiding heuristic token estimates.
export function trialHold(step: number, model = TRIAL_MODEL) {
  const rates = trialRates(model);
  return rates ? 1_048_576 * rates.holdInput + trialOutputLimit(step) * rates.holdOutput : 0;
}

export function trialRefund(response: Anthropic.Message | undefined, hold: number, model = TRIAL_MODEL) {
  const rates = trialRates(model);
  if (!response || !rates || trialRates(response.model) !== rates) return 0;
  const usage = response.usage as unknown as Record<string, unknown>;
  if (!usage || usage.cache_creation_input_tokens || usage.cache_read_input_tokens || usage.server_tool_use)
    return 0;
  const input = usage.input_tokens, output = usage.output_tokens;
  if (typeof input !== "number" || typeof output !== "number" ||
      !Number.isSafeInteger(input) || !Number.isSafeInteger(output) || input < 1 || output < 1) return 0;
  return Math.max(0, hold - Math.ceil(input * rates.input + output * rates.output));
}

export function advanceInput(previous: TrialState | undefined, step: number, value: string): TrialState {
  if (step === 0) return { brief: value, turns: [] };
  if (!previous || previous.result || previous.turns.length !== step)
    throw new Error("Invalid saved interview");
  return { brief: previous.brief, turns: previous.turns.map((turn, i) => i === step - 1 ? { ...turn, answer: value } : turn) };
}

export function generateTrial(state: TrialState) {
  const final = state.turns.length === 3;
  const tool = final ? prototypeTool : questionTool;
  return createTrialProvider().messages.create({
    model: TRIAL_MODEL, max_tokens: trialOutputLimit(state.turns.length),
    system: final ? prototypePrompt : interviewPrompt,
    messages: [{ role: "user", content: JSON.stringify(state) }],
    tools: [tool], tool_choice: { type: "tool", name: tool.name },
  }, { timeout: 90_000, maxRetries: 0 });
}

export type TrialStage = "saved_input" | "provider" | "response";
const providerErrorTypes = new Set([
  "authentication_error", "invalid_request_error", "permission_error", "not_found_error", "billing_error",
  "rate_limit_error", "api_error", "overloaded_error", "request_too_large", "invalid_api_key",
  "insufficient_quota", "insufficient_credits", "quota_for_entity_exceeded", "payment_required", "model_not_found", "provider_error",
  "gateway_authentication_error", "gateway_model_not_found", "gateway_rate_limit_error",
]);
const stopReasons = new Set(["tool_use", "end_turn", "max_tokens", "stop_sequence", "refusal", "pause_turn"]);
class TrialOutputError extends Error {}

// Only controlled labels go into logs: SDK messages, stacks and headers can contain user or account data.
export function trialDiagnostic(stage: TrialStage, cause: unknown, stop: unknown) {
  if (stage === "saved_input") return { stage, reason: "invalid_saved_state" };
  if (stage === "response") return { stage,
    reason: cause instanceof TrialOutputError ? cause.message : cause instanceof SyntaxError ? "invalid_javascript" : "invalid_response",
    stop: typeof stop === "string" && stopReasons.has(stop) ? stop : "unknown" };
  let reason = "unknown";
  let status: number | undefined;
  if (cause instanceof Anthropic.APIError) {
    if (typeof cause.status === "number" && Number.isInteger(cause.status) && cause.status >= 400 && cause.status <= 599) status = cause.status;
    const payload = cause.error as { type?: unknown; code?: unknown; error?: { type?: unknown; code?: unknown } } | undefined;
    const detail = payload?.error ?? payload;
    if (status === 429 && detail?.type === "insufficient_quota" && detail.code === "credit_balance_exhausted")
      return { stage, status, reason: "credit_balance_exhausted" };
    const code = [detail?.code, detail?.type]
      .find((item): item is string => typeof item === "string" && providerErrorTypes.has(item));
    reason = code ?? (cause instanceof Anthropic.APIConnectionTimeoutError ? "timeout" :
      cause instanceof Anthropic.APIConnectionError ? "connection_error" : "api_error");
  } else if (cause instanceof Error && cause.message === "GENERATION_UNAVAILABLE") reason = "unconfigured";
  return { stage, status, reason };
}

function boundedString(input: unknown, limit: number): string {
  if (typeof input !== "string" || !input.trim() || input.length > limit)
    throw new TrialOutputError("invalid_text");
  return input.trim();
}

export function applyTrialOutput(state: TrialState, message: Anthropic.Message): TrialState {
  const final = state.turns.length === 3;
  if (message.stop_reason !== "tool_use") throw new TrialOutputError("unexpected_stop");
  const block = message.content.find((item) => item.type === "tool_use" && item.name === (final ? prototypeTool : questionTool).name);
  if (block?.type !== "tool_use" || !block.input || typeof block.input !== "object")
    throw new TrialOutputError("missing_tool_input");
  const payload = block.input as Record<string, unknown>;
  if (!final) {
    const question = boundedString(payload.question, 280);
    if (state.turns.some((turn) => turn.question.toLowerCase() === question.toLowerCase()))
      throw new TrialOutputError("repeated_question");
    return { ...state, turns: [...state.turns, { question }] };
  }
  const title = boundedString(payload.title, 100);
  if (!Array.isArray(payload.requirements) || payload.requirements.length !== 3)
    throw new TrialOutputError("invalid_requirements");
  const requirements = payload.requirements.map((item, index) => ({ text: boundedString(item, 300), questionNumber: index + 1 }));
  const body = boundedString(payload.body, 24_000);
  if (!body.includes("React.useState") || !/\breturn\b/.test(body)) throw new TrialOutputError("incomplete_prototype");
  const component = `function Prototype() {\n${body}\n}`;
  new Script(component); // Parse only. Generated code runs exclusively in the sandboxed browser iframe.
  return { ...state, result: { title, requirements, code: `export default ${component}` } };
}
