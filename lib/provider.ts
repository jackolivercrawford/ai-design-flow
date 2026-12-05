import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { openAIProvider } from "./openai-provider";

const directModel = "claude-sonnet-4-6";
const openAIModel = "gpt-4.1-mini-2025-04-14";
const useOpenAI = process.env.PROTOSYNTHETIC_DIRECT_OPENAI === "1";
export const TRIAL_MODEL = useOpenAI ? openAIModel : directModel;
export const MODEL = process.env.ANTHROPIC_API_KEY ? directModel : TRIAL_MODEL;

export function isProviderConfigured() {
  return Boolean(useOpenAI ? process.env.PROTOSYNTHETIC_TRIAL_OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY);
}

function providerFor(model: typeof directModel | typeof openAIModel) {
  if (model === openAIModel) {
    const key = process.env.PROTOSYNTHETIC_TRIAL_OPENAI_API_KEY;
    if (!key) throw new Error("GENERATION_UNAVAILABLE");
    return openAIProvider(key);
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("GENERATION_UNAVAILABLE");
  return new Anthropic({ apiKey, timeout: 240_000, maxRetries: 0 });
}

export const createProvider = () => providerFor(MODEL);
export const createTrialProvider = () => providerFor(TRIAL_MODEL);

export function generationError(error: unknown) {
  if (error instanceof SyntaxError || error instanceof TypeError)
    return NextResponse.json(
      {
        error:
          "Invalid input or model response. Review your input and try again.",
      },
      { status: 400 },
    );
  if (error instanceof Error && error.message === "GENERATION_UNAVAILABLE")
    return NextResponse.json(
      {
        error:
          "Live generation is temporarily unavailable. Your work is saved; the prepared example is still available.",
      },
      { status: 503 },
    );
  const timeout = error instanceof Anthropic.APIConnectionTimeoutError;
  return NextResponse.json(
    {
      error: timeout
        ? "Generation timed out. Your work is safe. Retry manually when ready."
        : "Generation could not be completed. Your work is safe. Please try again.",
    },
    { status: timeout ? 504 : 502 },
  );
}
