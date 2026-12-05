import { expect, test } from "@playwright/test";

test("plain trial output runs with only the pinned React scripts", async ({ page }) => {
  const runtimeScripts = [
    "https://unpkg.com/react@18.3.1/umd/react.production.min.js",
    "https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js",
  ];
  const errors: string[] = [];
  const resources: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && request.frame().parentFrame()) resources.push(request.url());
  });

  const code = `export default function Prototype() {
    const [saved, setSaved] = React.useState(false);
    return React.createElement("button", {onClick: () => setSaved(true)}, saved ? "Saved" : "Save");
  }`;
  await page.addInitScript((code) => {
    if (window !== window.top) return;
    localStorage.setItem("protosynthetic.publicTrial.v1", JSON.stringify({
      trialId: crypto.randomUUID(), draft: "",
      state: { brief: "Save an idea.", turns: [], result: { title: "Idea board", requirements: [], code } },
    }));
  }, code);
  await page.goto("/trial");
  const frame = page.frameLocator("iframe");
  await frame.getByRole("button", { name: "Save", exact: true }).click();
  await expect(frame.getByRole("button", { name: "Saved" })).toBeVisible();
  const policy = await frame.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(policy?.split("; ")).toEqual(expect.arrayContaining([
    "default-src 'none'", "script-src data: " + runtimeScripts.join(" "), "img-src data:", "connect-src 'none'",
  ]));
  expect(resources.sort()).toEqual(runtimeScripts.sort());
  expect(errors).toEqual([]);
});
