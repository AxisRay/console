// A release build's RM-08 (comingsoon.ts): visible, locked, "coming soon", and nothing else. Runs only on that build
// (`npm run e2e:public`: VITE_DEV_TOOLS=1 VITE_RM08=0 into target/e2e-public/, FERRITE_E2E_PUBLIC=1); the RM-08
// tester build's own specs cover the RM-08's ways. Screenshots: test-results/shots/sim-public-*.png.
import type { Page } from "@playwright/test";
import { closeWelcome, disconnect, expect, noSaveDialog, onRadio, shot, test } from "./helpers";
import { startRm08Bridge, type Bridges } from "./procs";

test.skip(!process.env.FERRITE_E2E_PUBLIC, "a release build's RM-08: npm run e2e:public");

const SOON = "RM-08 support is coming soon in Console.";
const SOON_LINE = "Coming soon: support for the RM-08 is on its way.";

let b: Bridges | null = null;
test.afterEach(async ({ page }) => {
  await disconnect(page);
  b?.stop();
  b = null;
});

const welcome = (page: Page) => page.getByRole("dialog", { name: "Connect your radio" });
const card = (page: Page, slug: string) => page.locator(`[data-k="radio-card"][data-slug="${slug}"]`);

/** None of the RM-08's ways anywhere on the page. */
async function noRm08Ways(page: Page) {
  for (const name of [/^USB/, /Ferrite Touch/, /Connect with USB/]) await expect(page.getByRole("button", { name })).toHaveCount(0);
}

test("public: the welcome shows the RM-08 locked, coming soon; the RT-950 Pro leads on", async ({ page }, info) => {
  await noSaveDialog(page);
  await page.goto("/#/live");
  const rm08 = welcome(page).locator('[data-k="radio-card"][data-slug="rm08"]');
  await expect(rm08).toContainText("Coming soon");
  await expect(rm08.locator('[data-k="radio-soon"]')).toHaveText(SOON_LINE);
  await expect(rm08.getByRole("radio")).toBeDisabled();
  await expect(rm08.locator("img")).toBeVisible(); // its picture, text and nothing else
  await shot(page, info, "public-welcome");
  await rm08.click({ force: true });
  await expect(welcome(page).locator('[data-k="radio-chosen"]')).toHaveCount(0); // still step one
  await noRm08Ways(page);
  await welcome(page).locator('[data-k="radio-card"][data-slug="rt950"]').click();
  await expect(welcome(page).locator('[data-k="radio-chosen"]')).toContainText("RT-950 Pro");
  await expect(welcome(page).getByRole("button", { name: /^Cable/ })).toBeVisible();
  await noRm08Ways(page);
});

test("public: Install and Update show the RM-08 locked; the RT-950 Pro's own steps under it", async ({ page }, info) => {
  await noSaveDialog(page);
  for (const tab of ["install", "firmware", "restore"]) {
    await page.goto(`/#/${tab}`);
    await closeWelcome(page);
    await expect(card(page, "rm08")).toContainText(SOON_LINE);
    await expect(card(page, "rm08").getByRole("radio")).toBeDisabled();
    await expect(card(page, "rt950").getByRole("radio")).toBeChecked();
    await noRm08Ways(page);
    if (tab === "install") {
      await expect(page.getByRole("button", { name: /Start install/ })).toBeVisible();
      await shot(page, info, "public-install");
    }
  }
});

test("public: a radio that answers as an RM-08 gets only the coming-soon line", async ({ page }, info) => {
  test.skip(onRadio(), "the fake RM-08 is the simulator's only");
  b = await startRm08Bridge("ferrite");
  await noSaveDialog(page);
  await page.goto(`/?bridge=${encodeURIComponent(b.url)}#/live`);
  await page.evaluate(() => (window as any).ferrite.radio.connectBridge());
  await expect(welcome(page).getByRole("alert")).toHaveText(SOON, { timeout: 15_000 });
  expect(await page.evaluate(() => (window as any).ferrite.radio.phase)).toBe("idle"); // nothing read, nothing written
  await shot(page, info, "public-hello-rm08");
  // its stock firmware (the fake's stock app): the same line, no install offered
  b.stop();
  b = await startRm08Bridge("stock");
  await page.goto(`/?bridge=${encodeURIComponent(b.url)}#/live`);
  await page.evaluate(() => (window as any).ferrite.radio.connectBridge());
  await expect(welcome(page).getByRole("alert")).toHaveText(SOON, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Install Ferrite…" })).toHaveCount(0);
});
