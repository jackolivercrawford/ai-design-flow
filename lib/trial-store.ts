import "server-only";
import { createHash } from "node:crypto";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import type { TrialClaim, TrialState } from "./trial-types";

const day = 86_400_000;
const monthlyLimit = 25_000_000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export function billingMonths(now: number) {
  const month = (ms: number) => new Date(ms).toISOString().slice(0, 7);
  return [...new Set([month(now), month(now + 300_000)])];
}

export interface TrialDocuments {
  read(path: string): Promise<{ text: string; etag: string } | null>;
  write(path: string, text: string, etag: string | null, ttlDays?: number): Promise<boolean>;
}
export const privateDocuments: TrialDocuments = {
  async read(path) {
    const file = await get(path, { access: "private", useCache: false, abortSignal: AbortSignal.timeout(6000) });
    if (!file) return null;
    if (!file.stream || !file.blob.etag) throw new Error("Incomplete private blob");
    return { text: await new Response(file.stream).text(), etag: file.blob.etag };
  },
  async write(path, text, etag, ttlDays) {
    try {
      await put(path, text, { access: "private", addRandomSuffix: false, contentType: "application/json",
        allowOverwrite: etag !== null, ifMatch: etag ?? undefined, ttlDays, abortSignal: AbortSignal.timeout(6000) });
      return true;
    } catch (err) {
      if (err instanceof BlobPreconditionFailedError) return false;
      // Vercel returns a generic BlobError for competing create-only writes.
      if (etag === null && await this.read(path)) return false;
      throw err;
    }
  },
};

interface Ledger {
  months: Record<string, number>;
  // Only short-lived outstanding reservations are kept here. Expiry retains their monthly charge.
  holds: Record<string, { amount: number; months: string[]; until: number }>;
}
interface Session {
  fingerprints: string[];
  state?: TrialState;
  active?: { owner: string; attempt: number; deadline: number; failed?: boolean };
  settled?: string;
  retryAfterDenial?: number;
}
type Snapshot = Awaited<ReturnType<TrialDocuments["read"]>>;
type Update<T, R> = { write?: T; result: R };
const emptySession = (): Session => ({ fingerprints: [] });

function inspect(session: Session, claim: TrialClaim): string[] {
  const { step, value, attempt, now } = claim;
  const next = session.state?.result ? 4 : session.state?.turns.length ?? 0;
  const previous = session.fingerprints[step];
  if ((previous && previous !== digest(value)) || step > next) return ["CONFLICT"];
  if (session.active) {
    const active = session.active;
    if (!active.failed && now < active.deadline) return ["PENDING"];
    if (step !== next || attempt !== active.attempt + 1 || attempt > 1)
      return ["GENERATION_FAILED", String(active.attempt)];
  } else if (step === -1 && session.retryAfterDenial !== undefined) {
    return ["BILLING_UNAVAILABLE"];
  } else if (step < next || step === -1) {
    return session.state ? ["READY", JSON.stringify(session.state)] : ["NOT_FOUND"];
  } else if (attempt !== (session.retryAfterDenial ?? 0)) return ["CONFLICT"];
  return claim.enabled ? ["ELIGIBLE"] : ["UNAVAILABLE"];
}

export function createTrialStore(documents: TrialDocuments, prefix: string) {
  const ledgerPath = prefix + "/budget.json";
  const sessionPath = (id: string) => prefix + "/sessions/" + digest(id) + ".json";

  // Never mutate on a stale snapshot. A collision retries from a fresh origin read.
  async function update<T, R>(path: string, ttl: number | undefined, decide: (value: T | null) => Update<T, R>, initial?: Snapshot): Promise<R> {
    let snapshot = initial;
    for (let i = 0; i < 8; i++) {
      if (snapshot === undefined) snapshot = await documents.read(path);
      const { write, result } = decide(snapshot ? JSON.parse(snapshot.text) as T : null);
      if (write === undefined || await documents.write(path, JSON.stringify(write), snapshot?.etag ?? null, ttl)) return result;
      snapshot = undefined;
    }
    throw new Error("Concurrent trial updates");
  }

  function allowStart(claim: TrialClaim) {
    const path = prefix + "/starts/" + digest(claim.client) + ".json";
    const id = digest(claim.trialId);
    return update<{ id: string; at: number }[], boolean>(path, 1, (stored) => {
      const starts = (stored ?? []).filter((item) => item.at > claim.now - day);
      if (starts.some((item) => item.id === id)) return { result: true };
      if (starts.length >= 3) return { result: false };
      return { result: true, write: [...starts, { id, at: claim.now }] };
    });
  }

  function reserve(claim: TrialClaim) {
    const months = billingMonths(claim.now);
    return update<Ledger, boolean>(ledgerPath, undefined, (stored) => {
      const ledger = stored ?? { months: {}, holds: {} };
      if (ledger.holds[claim.owner]) return { result: true };
      if (!Number.isSafeInteger(claim.hold) || claim.hold <= 0 ||
          months.some((m) => (ledger.months[m] ?? 0) + claim.hold > monthlyLimit)) return { result: false };
      for (const [id, hold] of Object.entries(ledger.holds))
        if (hold.until < claim.now) delete ledger.holds[id];
      // Keep the latest 62 days to cover late settlement and UTC month rollover.
      const oldest = billingMonths(claim.now - 62 * day)[0];
      for (const m of Object.keys(ledger.months)) if (m < oldest) delete ledger.months[m];
      for (const m of months) ledger.months[m] = (ledger.months[m] ?? 0) + claim.hold;
      ledger.holds[claim.owner] = { amount: claim.hold, months, until: claim.now + 300_000 };
      return { write: ledger, result: true };
    });
  }

  async function claimTrial(claim: TrialClaim): Promise<string[]> {
    const path = sessionPath(claim.trialId);
    const initial = await documents.read(path);
    const eligibility = inspect(initial ? JSON.parse(initial.text) : emptySession(), claim);
    if (eligibility[0] !== "ELIGIBLE") return eligibility; // Includes all status polling and replay.
    if (claim.step === 0 && !await allowStart(claim)) return ["RATE_LIMIT"];

    const lock = await update<Session, { reply: string[]; previous?: Session }>(path, 7, (stored) => {
      const session = stored ?? emptySession();
      const reply = inspect(session, claim);
      if (reply[0] !== "ELIGIBLE") return { result: { reply } };
      const fingerprints = session.fingerprints.slice();
      fingerprints[claim.step] = digest(claim.value);
      return {
        write: { ...session, fingerprints, active: { owner: claim.owner, attempt: claim.attempt, deadline: claim.now + 150_000 } },
        result: { reply: ["CLAIMED", session.state ? JSON.stringify(session.state) : ""], previous: session },
      };
    }, initial);
    if (!lock.previous) return lock.reply;
    // A lost acknowledgement at this point leaves a pending step; the provider has not been called.
    if (await reserve(claim)) return lock.reply;
    const previous = lock.previous;
    await update<Session, void>(path, 7, (current) => ({ write: current?.active?.owner === claim.owner ? previous : undefined, result: undefined }));
    return ["BUDGET_LIMIT"];
  }

  async function settleTrial(claim: TrialClaim, outcome: TrialState | "unavailable" | undefined, refund: number): Promise<string[]> {
    const settleBudget = () => update<Ledger, void>(ledgerPath, undefined, (ledger) => {
      if (!ledger) throw new Error("Missing trial budget");
      const hold = ledger.holds[claim.owner];
      if (!hold) return { result: undefined };
      if (!Number.isSafeInteger(refund) || refund < 0 || refund > hold.amount ||
          hold.months.some((m) => !(ledger.months[m] >= hold.amount))) throw new Error("Invalid trial settlement");
      for (const m of hold.months) ledger.months[m] -= refund;
      delete ledger.holds[claim.owner];
      return { write: ledger, result: undefined };
    });
    // An explicit billing rejection is known to cost zero: release it before unlocking the step.
    if (outcome === "unavailable") await settleBudget();
    const saved = await update<Session, boolean>(sessionPath(claim.trialId), 7, (stored) => {
      if (stored?.settled === claim.owner) return { result: true };
      if (!stored || stored.active?.owner !== claim.owner) return { result: false };
      const active = outcome ? undefined : { ...stored.active, failed: true };
      const state = typeof outcome === "object" ? outcome : stored.state;
      const retryAfterDenial = outcome === "unavailable" ? claim.attempt : undefined;
      return { write: { ...stored, settled: claim.owner, state, active, retryAfterDenial }, result: true };
    });
    if (!saved) return ["STALE"];
    // Otherwise a crash before the result is saved conservatively keeps the reservation.
    if (outcome !== "unavailable") await settleBudget();
    return ["SAVED"];
  }
  return { claimTrial, settleTrial };
}

export const { claimTrial, settleTrial } = createTrialStore(privateDocuments, "public-trial/v1");
