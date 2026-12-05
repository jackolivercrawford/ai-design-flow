import { test, expect } from "@playwright/test";
import type { TrialState } from "../../lib/trial-types";

const brief = "Help the neighborhood book club decide what to read.";
const questions = [
  "Who should suggest the books?",
  "How should members vote on their neighbors’ suggestions?",
  "What happens if the vote ends in a tie?",
];
const answers = ["Any member can nominate a book.", "One vote per member.", "The host breaks the tie."];
const code = `export default function Prototype() {
  const [votes, setVotes] = React.useState(0);
  return React.createElement("main", null,
    React.createElement("h1", null, "Book club ballot"),
    React.createElement("button", { onClick: () => setVotes(votes + 1) }, "Vote (" + votes + ")")
  );
}`;

test("own idea, three answers, linked requirements and a usable prototype survive refresh", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let state: TrialState = { brief, turns: [] };
  const steps: number[] = [];
  const ids = new Set<string>();
  await page.route("**/api/trial", async (route) => {
    const body = route.request().postDataJSON();
    ids.add(body.trialId);
    if (body.action !== "status") {
      steps.push(body.step);
      if (body.step === 0) expect(body.brief).toBe(brief);
      else {
        expect(body.answer).toBe(answers[body.step - 1]);
        state.turns[body.step - 1].answer = body.answer;
      }
      if (body.step < 3) state.turns.push({ question: questions[body.step] });
      else
        state = {
          ...state,
          result: {
            title: "Book club ballot",
            requirements: [
              { text: "Let any member nominate a book.", questionNumber: 1 },
              { text: "Give each member a single vote.", questionNumber: 2 },
              { text: "Allow the host to settle tied votes.", questionNumber: 3 },
            ],
            code,
          },
        };
    }
    return route.fulfill({ json: state });
  });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Explore an example", exact: true })).toHaveAttribute(
    "href",
    "/demo",
  );
  await page.getByRole("link", { name: "Try your own brief" }).click();
  await page.getByLabel("Your design brief").fill(brief);
  await page.reload();
  await expect(page.getByLabel("Your design brief")).toHaveValue(brief);
  await page.getByRole("button", { name: "Start the interview" }).click();
  for (const [i, question] of questions.entries()) {
    await expect(page.getByRole("heading", { name: question })).toBeFocused();
    await page.getByLabel("Your answer").fill(answers[i]);
    if (i === 1) {
      await page.reload();
      await expect(page.getByLabel("Your answer")).toHaveValue(answers[i]);
    }
    await page.getByRole("button", { name: i === 2 ? "Build my prototype" : "Send answer" }).click();
  }
  await expect(page.getByRole("heading", { name: "Book club ballot" })).toBeVisible();
  await page.getByRole("link", { name: "Read answer 2" }).click();
  await expect(page.locator("#answer-2")).toBeFocused();
  await expect(page.locator("#answer-2")).toContainText(answers[1]);
  const frame = page.frameLocator("iframe");
  await frame.getByRole("button", { name: "Vote (0)" }).click();
  await expect(frame.getByRole("button", { name: "Vote (1)" })).toBeVisible();
  await expect(page.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload();
  await expect(page.getByRole("link", { name: "Read answer 3" })).toBeVisible();
  expect(steps).toEqual([0, 1, 2, 3]);
  expect(ids.size).toBe(1);
  await page.getByRole("button", { name: "Start a new trial" }).click();
  await expect(page.getByLabel("Your design brief")).toHaveValue(brief);
  expect(steps).toEqual([0, 1, 2, 3]);
});

test("a pending step survives reload and is checked without submitting it twice", async ({ page }) => {
  let submissions = 0;
  let statusReads = 0;
  await page.route("**/api/trial", async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === "status") {
      statusReads++;
      return route.fulfill({ json: { brief, turns: [{ question: questions[0] }] } });
    }
    submissions++;
    return route.fulfill({ status: 202, json: { code: "PENDING", error: "Processing" } });
  });
  await page.goto("/trial");
  await page.getByLabel("Your design brief").fill(brief);
  await page.getByRole("button", { name: "Start the interview" }).dblclick();
  await expect(page.getByRole("button", { name: "Working…" })).toBeDisabled();
  await page.reload();
  await expect(page.getByRole("heading", { name: questions[0] })).toBeVisible();
  expect(submissions).toBe(1);
  expect(statusReads).toBeGreaterThan(0);
});

test("budget, provider availability and model retry present a prepared fallback", async ({ page }) => {
  const attempts: (number | undefined)[] = [];
  const failures = [
    { status: 429, json: { code: "BUDGET_LIMIT", error: "Limit" } },
    { status: 503, json: { code: "UNAVAILABLE", error: "Offline" } },
    { status: 502, json: { code: "GENERATION_FAILED", error: "Failed", nextAttempt: 1 } },
    { status: 502, json: { code: "GENERATION_FAILED", error: "Failed" } },
  ];
  await page.route("**/api/trial", async (route) => {
    attempts.push(route.request().postDataJSON().attempt);
    return route.fulfill(failures.shift()!);
  });
  await page.goto("/trial");
  await page.getByLabel("Your design brief").fill(brief);
  await page.getByRole("button", { name: "Start the interview" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("generation budget");
  await page.getByRole("button", { name: "Retry this step" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("unavailable");
  await page.getByRole("button", { name: "Retry this step" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("retry it once");
  await page.getByRole("button", { name: "Retry this step" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("couldn’t finish this trial");
  await expect(page.getByRole("button", { name: "Retry this step" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Explore the prepared example" })).toHaveAttribute(
    "href",
    "/demo",
  );
  await page.reload();
  await page.getByRole("button", { name: "Start a new trial" }).click();
  await expect(page.getByLabel("Your design brief")).toBeEditable();
  await expect(page.getByLabel("Your design brief")).toHaveValue(brief);
  expect(attempts).toEqual([undefined, undefined, undefined, 1]);
});

test("an expired interview reopens its original brief and starts only on explicit submission", async ({
  page,
}) => {
  const steps: (string | number)[] = [];
  const ids: string[] = [];
  await page.route("**/api/trial", (route) => {
    const body = route.request().postDataJSON();
    steps.push(body.action ?? body.step);
    ids.push(body.trialId);
    if (body.action === "status") return route.fulfill({ status: 404, json: { code: "NOT_FOUND" } });
    if (body.step === 1) return route.fulfill({ status: 409, json: { code: "CONFLICT" } });
    return route.fulfill({ json: { brief: body.brief, turns: [{ question: questions[0] }] } });
  });
  await page.goto("/trial");
  await page.getByLabel("Your design brief").fill(brief);
  await page.getByRole("button", { name: "Start the interview" }).click();
  await page.getByLabel("Your answer").fill(answers[0]);
  await page.getByRole("button", { name: "Send answer" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("expired");
  await page.reload();
  await expect(page.getByRole("link", { name: "Explore the prepared example" })).toHaveAttribute(
    "href",
    "/demo",
  );
  await page.getByRole("button", { name: "Start a new trial" }).click();
  const input = page.getByLabel("Your design brief");
  await expect(input).toHaveValue(brief);
  await expect(input).toBeEditable();
  await input.fill("Let book club members trade their books.");
  await page.reload();
  await expect(input).toHaveValue("Let book club members trade their books.");
  expect(steps).toEqual([0, 1, "status"]);
  await page.getByRole("button", { name: "Start the interview" }).click();
  await expect(page.getByRole("heading", { name: questions[0] })).toBeVisible();
  expect(steps).toEqual([0, 1, "status", 0]);
  expect(ids[3]).not.toBe(ids[0]);
});

test("a funded trial can resume its original submission after a billing denial and refresh", async ({ page }) => {
  let funded = false;
  const requests: { trialId: string; step?: number; attempt?: number; action?: string; brief?: string }[] = [];
  await page.route("**/api/trial", (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    if (!funded || body.action === "status") {
      return route.fulfill({ status: 503, json: { code: "UNAVAILABLE", retrySameStep: true } });
    }
    return route.fulfill({ json: { brief: body.brief, turns: [{ question: questions[0] }] } });
  });
  await page.goto("/trial");
  await page.getByLabel("Your design brief").fill(brief);
  await page.getByRole("button", { name: "Start the interview" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("unavailable");
  await page.reload();
  await expect(page.getByRole("link", { name: "Explore the prepared example" })).toHaveAttribute("href", "/demo");
  await expect(page.getByRole("button", { name: "Retry this step" })).toBeVisible();
  funded = true;
  await page.getByRole("button", { name: "Retry this step" }).click();
  await expect(page.getByRole("heading", { name: questions[0] })).toBeVisible();
  expect(requests.map((request) => request.action ?? request.step)).toEqual([0, "status", 0]);
  expect(requests[2]).toEqual(requests[0]);
});
