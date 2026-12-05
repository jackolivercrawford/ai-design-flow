import { randomUUID } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse } from "next/server";
import { sameOrigin } from "@/lib/access";
import { TRIAL_MODEL, isProviderConfigured } from "@/lib/provider";
import { advanceInput, applyTrialOutput, generateTrial, trialDiagnostic, type TrialStage, trialHold, trialModelPriced, trialRefund } from "@/lib/trial-model";
import { claimTrial, settleTrial } from "@/lib/trial-store";
import { TRIAL_ANSWER_LIMIT, TRIAL_BRIEF_LIMIT, type TrialClaim, type TrialState } from "@/lib/trial-types";

export const runtime = "nodejs";
export const maxDuration = 120;

const errors = {
  INVALID_INPUT: [400, "Check your brief or answer and try again."],
  FORBIDDEN: [403, "Open the trial on this site to continue."],
  NOT_FOUND: [404, "This trial could not be found. You can start a new trial with your saved brief."],
  CONFLICT: [409, "This interview has changed. Refresh to see the saved step."],
  RATE_LIMIT: [429, "You've reached today's trial limit. Try again tomorrow or explore the prepared example."],
  BUDGET_LIMIT: [429, "The public trial allowance is currently allocated. The prepared example is available."],
  GENERATION_FAILED: [502, "This step could not be completed. The prepared example is available."],
  UNAVAILABLE: [503, "Live trials are temporarily unavailable. You can still explore the prepared example."],
  PENDING: [202, "Your design is being generated."],
} as const;
type ErrorCode = keyof typeof errors;
function reply(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store", ...(status === 202 ? { "Retry-After": "2" } : {}) } });
}
function billingUnavailable() {
  return reply({ code: "UNAVAILABLE", error: errors.UNAVAILABLE[1], retrySameStep: true }, 503);
}
function error(code: ErrorCode, attempt?: number) {
  const [status, message] = errors[code];
  return reply({ code, error: message, ...(code === "GENERATION_FAILED" && attempt === 0 ? { nextAttempt: 1 } : {}) }, status);
}

async function boundedInput(request: Request) {
  const limit = 8192;
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")
      || Number(request.headers.get("content-length")) > limit || !request.body) throw new Error("Invalid input");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error("Body too large"); }
    chunks.push(value);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      typeof data.trialId !== "string" || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(data.trialId))
    throw new Error("Invalid trial ID");
  const trialId = data.trialId.toLowerCase();
  if (data.action === "status") return { trialId, step: -1, value: "", attempt: 0 };
  const { step } = data;
  const attempt = data.attempt === undefined ? 0 : data.attempt;
  if (![0, 1, 2, 3].includes(step) || ![0, 1].includes(attempt)) throw new Error("Invalid step");
  const value = step === 0 ? data.brief : data.answer;
  const max = step === 0 ? TRIAL_BRIEF_LIMIT : TRIAL_ANSWER_LIMIT;
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new Error("Invalid text");
  return { trialId, step, value: value.trim(), attempt };
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return error("FORBIDDEN");
  let input: Awaited<ReturnType<typeof boundedInput>>;
  try { input = await boundedInput(request); } catch { return error("INVALID_INPUT"); }
  // Vercel supplies this header at its trusted edge. Elsewhere all starts use a shared bucket.
  const client = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for") || "unknown" : "local";
  const claim: TrialClaim = { ...input, client, now: Date.now(), owner: randomUUID(), hold: trialHold(input.step),
    enabled: trialModelPriced(TRIAL_MODEL) && isProviderConfigured() };
  try {
    const [status, detail] = await claimTrial(claim);
    if (status === "BILLING_UNAVAILABLE") return billingUnavailable();
    if (status === "READY") return reply(JSON.parse(detail));
    if (status !== "CLAIMED")
      return error(Object.hasOwn(errors, status) ? status as ErrorCode : "UNAVAILABLE", Number(detail));

    let state: TrialState | undefined;
    let billingDenied = false;
    let message: Anthropic.Message | undefined;
    let stage: TrialStage = "saved_input";
    try {
      const interview = advanceInput(detail ? JSON.parse(detail) : undefined, input.step, input.value);
      stage = "provider";
      message = await generateTrial(interview);
      stage = "response";
      state = applyTrialOutput(interview, message);
    } catch (cause) {
      const diagnostic = trialDiagnostic(stage, cause, message?.stop_reason);
      console.warn("Public trial generation failed", diagnostic);
      billingDenied = diagnostic.stage === "provider" && diagnostic.reason === "credit_balance_exhausted";
    }
    const refund = billingDenied ? claim.hold : trialRefund(message, claim.hold);
    // The same owner can safely settle twice if the first acknowledgement was lost.
    const save = () => settleTrial(claim, billingDenied ? "unavailable" : state, refund);
    const [saved] = await save().catch(save);
    if (saved !== "SAVED") return error("CONFLICT");
    if (billingDenied) return billingUnavailable();
    return state ? reply(state) : error("GENERATION_FAILED", input.attempt);
  } catch {
    return error("UNAVAILABLE");
  }
}
