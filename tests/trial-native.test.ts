import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { del, list } from "@vercel/blob";
import { billingMonths, createTrialStore, privateDocuments } from "../lib/trial-store";
import { trialHold } from "../lib/trial-model";

// Explicitly opt in under the private Preview store credentials. Uses an isolated,
// random probe prefix and never sends a model request or touches the public budget.
test("native private Blob CAS protects concurrent first use, budget, replay and refund", {
  skip: process.env.PROTOSYNTHETIC_TEST_PRIVATE_BLOB !== "1" && "Live Preview storage probe is opt-in",
}, async (t) => {
  const prefix = "probes/trial-" + randomUUID();
  t.after(async () => {
    const { blobs } = await list({ prefix: prefix + "/" });
    if (blobs.length) await del(blobs.map((blob) => blob.url));
  });
  const { claimTrial, settleTrial } = createTrialStore(privateDocuments, prefix);
  const now = Date.parse("2026-12-31T23:58:00Z");
  const base = { trialId: randomUUID(), client: "probe", step: 0, value: "Seed library", attempt: 0,
    now, hold: trialHold(0), enabled: true, owner: randomUUID() };
  const competing = { ...base, owner: randomUUID() };
  const [one, two] = await Promise.all([claimTrial(base), claimTrial(competing)]);
  assert.deepEqual([one[0], two[0]].sort(), ["CLAIMED", "PENDING"]);
  const owner = one[0] === "CLAIMED" ? base : competing;
  const before = await privateDocuments.read(prefix + "/budget.json");
  assert.ok(before);
  const initial = JSON.parse(before.text);
  for (const month of billingMonths(now)) assert.equal(initial.months[month], base.hold);
  const state = { brief: base.value, turns: [{ question: "Who will borrow the seeds?" }] };
  const replies = await Promise.all([settleTrial(owner, state, base.hold - 200), settleTrial(owner, state, base.hold - 200)]);
  assert.deepEqual(replies, [["SAVED"], ["SAVED"]]);
  assert.deepEqual(await claimTrial({ ...base, step: -1, value: "" }), ["READY", JSON.stringify(state)]);
  const after = JSON.parse((await privateDocuments.read(prefix + "/budget.json"))!.text);
  for (const month of billingMonths(now)) assert.equal(after.months[month], 200);
  assert.equal(Object.keys(after.holds).length, 0);
});
