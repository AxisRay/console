// The RM-08 from stock to Ferrite and back over its USB (BACKUP-16, UPD-31 – UPD-36), against the fake RM-08
// (tools/fakerm08.py behind the bridge, its console pipe to the RM-08's simulator): the whole-chip backup through the
// reader image (the MCU's flash read twice, the SPI flash by fdumpz and the radio's flashcrc), the install from an
// update file for both radios (ferrite-update-2: its RM-08 entry and its parts; a language pack through the API, not
// offered in the UI yet), the update, and back to stock (the restorer's STOCK_RESTORE, FINISH into the bootloader, stock's app with its
// icons from the backup); the clean install's erase. Every file is the tests' own (tests/e2e/rm08files.py): nothing
// of Radtel's or of a radio's. Screenshots also go to console-shots/ (rm08-*.png).
import { closeWelcome, expect, noSaveDialog, onRadio, shot, test } from "./helpers";
import { ferriteDir, startRm08Bridge, type Bridges } from "./procs";
import type { Page, TestInfo } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test.skip(onRadio(), "the fake RM-08 is the simulator's only");
test.setTimeout(420_000);

const root = fileURLToPath(new URL("../..", import.meta.url));
let dir = "";
let b: Bridges | null = null;
let statePath = "";

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ferrite-rm08-"));
  const r = spawnSync("python3", [join(root, "tests/e2e/rm08files.py"), dir], { encoding: "utf8", env: { ...process.env, FERRITE_DIR: ferriteDir } });
  if (r.status !== 0) throw new Error(`rm08files.py: ${r.stderr}`);
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() => (window as any).ferrite?.radio.disconnect()).catch(() => {});
  b?.stop();
  b = null;
});

const file = (name: string) => ({ name, mimeType: "application/octet-stream", buffer: readFileSync(join(dir, name)) });
const json = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
const status = (page: Page) => page.locator(".bar .status");

async function shots(page: Page, info: TestInfo, name: string) {
  await shot(page, info, name);
  const out = join(root, "console-shots");
  mkdirSync(out, { recursive: true });
  await page.locator("main").screenshot({ path: join(out, `${name}.png`) });
}

async function open(page: Page, state: string, mode: "stock" | "ferrite", section: string) {
  statePath = join(dir, state);
  b = await startRm08Bridge(mode, statePath);
  await noSaveDialog(page);
  await page.goto(`/?bridge=${encodeURIComponent(b.url)}#/${section}`);
  await closeWelcome(page);
  await page.locator(".bar").getByRole("button", { name: "Bridge", exact: true }).click(); // the bar's, not a page's
  await expect(status(page)).toContainText(mode === "stock" ? "RM-08 on its stock firmware" : "Connected: Bridge (RM-08 USB", { timeout: 20_000 });
}

/** The reader and restorer images under Advanced. */
async function images(page: Page) {
  await page.getByText("Advanced: the reader and restorer images").click();
  await page.getByLabel("RM-08 reader or restorer").setInputFiles([file("reader.binX"), file("restorer.binX")]);
  await expect(page.getByText("Reader: reader.binX. Restorer: restorer.binX.")).toBeVisible();
}

/** The whole-chip backup, the power prompt seen, then saved (the download confirmed); its bytes. */
async function backUp(page: Page, info: TestInfo, name: string): Promise<Buffer> {
  const card = page.getByRole("region", { name: "Whole-chip backup" });
  await card.getByRole("button", { name: "Back up", exact: true }).click();
  // on stock: Console asks for EXIT + BAND at power-on (stock's 'U' only switches the RM-08 off); the fake's owner does it
  const prompt = page.locator('[data-k="rm08-power"]');
  await expect(prompt).toContainText(/hold EXIT and BAND|Press its power key: it starts the reader/, { timeout: 30_000 });
  if ((await prompt.textContent())?.includes("EXIT and BAND")) {
    await shots(page, info, `${name}-keys`);
    writeFileSync(`${statePath}.keys`, "");
  }
  await expect(prompt).toContainText("Press its power key: it starts the reader", { timeout: 120_000 });
  await shots(page, info, `${name}-power`);
  await expect(card.locator('[data-k="rm08-backup"]')).toBeVisible({ timeout: 240_000 });
  await expect(card.locator('[data-k="rm08-backup"]')).toContainText("R28JM FS305");
  const dl = page.waitForEvent("download");
  await card.getByRole("button", { name: "Save the backup…" }).click();
  const d = await dl;
  expect(d.suggestedFilename()).toMatch(/^rm08-backup-.*\.fbin$/);
  await card.getByRole("button", { name: "I have the downloaded file" }).click();
  await expect(card.locator('[data-k="rm08-saved"]')).toBeVisible();
  await shots(page, info, `${name}-saved`);
  return readFileSync((await d.path())!);
}

async function chooseFfw(page: Page, scope = page) {
  await scope.getByLabel("Allow unsigned files").check();
  await scope.getByLabel("Update file (.ffw)").setInputFiles(file("update.ffw"));
  await expect(scope.locator('[data-k="rm08-ffw-summary"]')).toContainText("RT-950 Pro and RM-08");
}

const flashed = () => (existsSync(join(dir, "state.rm08.json")) ? json("state.rm08.json") : []).map((r: { flashed?: string }) => r.flashed).filter(Boolean);

test("rm08: backup, install (English built in), update, back to stock", async ({ page }, info) => {
  await open(page, "state.json", "stock", "install");
  await expect(page.getByRole("region", { name: "RM-08 install" })).toBeVisible();
  await images(page);
  await shots(page, info, "rm08-install-start");

  // 1. The whole-chip backup through the reader
  const fbin = await backUp(page, info, "rm08-backup");
  const backup = await page.evaluate(() => {
    const r = (window as any).ferrite.rm08install;
    return { spi: r.backup.spi.length, mcu: r.backup.mcu.length, problems: r.check.problems };
  });
  expect(backup).toEqual({ spi: 4 << 20, mcu: 960 * 1024, problems: [] });

  // 2. Install from the update file: its RM-08 entry, French
  const card = page.getByRole("region", { name: "Install" });
  await chooseFfw(page, card);
  await expect(card.locator('[data-k="rm08-ffw-shared"]')).toContainText("logo.bin");
  // Language packs aren't offered yet: English built in, no pack written (the next test writes one through the API)
  await expect(card.locator('[data-k="rm08-language"]')).toContainText("aren't offered yet");
  await expect(card.getByLabel("Language pack")).toHaveCount(0);
  await expect(card.locator('[data-k="rm08-ffw-summary"]')).not.toContainText("lang-");
  await card.getByLabel("The supply gives 13.8 V").check();
  await shots(page, info, "rm08-install-ready");
  await card.getByRole("button", { name: "Install Ferrite" }).click();
  await expect(page.locator('[data-k="rm08-power"]')).toContainText("it starts Ferrite", { timeout: 60_000 });
  await shots(page, info, "rm08-install-power");
  await expect(card.getByRole("region", { name: "Installed" })).toBeVisible({ timeout: 120_000 });
  await shots(page, info, "rm08-install-done");
  expect(flashed()).toEqual(["reader", "ferrite"]);
  await expect(status(page)).toContainText("Connected: Bridge (RM-08 USB", { timeout: 30_000 });
  // UPD-34: the RM-08's own text pack went in (not the RT-950 Pro's), read back over the link
  const text = await page.evaluate(async () => Array.from(await (window as any).ferrite.radio.connectedLink.dataRead(0x090000, 49)));
  expect(Buffer.from(text.slice(32)).toString("latin1")).toBe("rm08 text, longer");

  // 3. The update from Firmware
  await page.evaluate(() => (location.hash = "#/firmware"));
  const up = page.getByRole("region", { name: "Ferrite update file" });
  await chooseFfw(page, up);
  // The supply: Ferrite's volts when it has reported them, else the owner's tick (the box goes once the volts come:
  // under load that was between the count and the click, and the click waited out the test)
  const supply = up.getByLabel("The supply gives 13.8 V");
  if (await supply.count()) await supply.check({ timeout: 5_000 }).catch(() => {});
  await expect(up.getByRole("button", { name: /^Update to Ferrite/ })).toBeEnabled();
  await shots(page, info, "rm08-update-ready");
  await up.getByRole("button", { name: /^Update to Ferrite/ }).click();
  await expect(up.locator('[data-k="rm08-updated"]')).toBeVisible({ timeout: 120_000 });
  expect(flashed()).toEqual(["reader", "ferrite", "ferrite"]);
  await expect(status(page)).toContainText("Connected: Bridge (RM-08 USB", { timeout: 30_000 });

  // 4. Back to stock: the restorer, the backup written back, stock's app with its icons
  await page.evaluate(() => (location.hash = "#/restore"));
  const rs = page.getByRole("region", { name: "RM-08 back to stock" });
  await rs.getByLabel("RM-08 backup file").setInputFiles({ name: "rm08-backup.fbin", mimeType: "application/zip", buffer: fbin });
  await rs.getByLabel("Radtel's stock firmware for the RM-08").setInputFiles(file("stock.binX"));
  await expect(rs.locator('[data-k="rm08-stock-notes"]')).toContainText("the icons");
  await expect(rs.locator('[data-k="rm08-stock-notes"]')).toContainText("bootloader 0x08000000-0x08003fff: not in the file");
  await rs.getByLabel("The supply gives 13.8 V").check();
  await shots(page, info, "rm08-restore-ready");
  await rs.getByRole("button", { name: "Back to stock" }).click();
  await expect(page.locator('[data-k="rm08-power"]')).toContainText("it starts the restorer", { timeout: 60_000 });
  await shots(page, info, "rm08-restore-power");
  await expect(rs.getByRole("region", { name: "Back on stock" })).toBeVisible({ timeout: 240_000 });
  await shots(page, info, "rm08-restore-done");
  const r = json("state.restore.json");
  expect(r).toMatchObject({ errors: [], equal: true, cal_untouched: true, fonts_untouched: true, update_untouched: true });
  const log = json("state.rm08.json");
  expect(flashed()).toEqual(["reader", "ferrite", "ferrite", "restorer", "stock"]);
  // stock's icons at 0x08080000 went back with its app (the backup's MCU dump), the bootloader never in the file
  expect(log[log.length - 1].icons).toBe(readFileSync(join(dir, "icons.bin")).subarray(0, 16).toString("hex"));
  await expect(status(page)).toContainText("RM-08 on its stock firmware", { timeout: 30_000 });
});

test("rm08: a language pack the core planned is written into the language region and read back (UPD-35)", async ({ page }, info) => {
  // Not offered in the UI yet: chosen through the install's API, as the UI will. The simulator's chip holds the
  // language region (Ferrite rm08-ffw's sim.rs).
  await open(page, "state.json", "stock", "install");
  await images(page);
  await backUp(page, info, "rm08-language");
  const card = page.getByRole("region", { name: "Install" });
  await chooseFfw(page, card);
  await page.evaluate(() => (window as any).ferrite.rm08install.chooseLanguage("fr"));
  await expect(card.locator('[data-k="rm08-ffw-summary"]')).toContainText("lang-fr");
  await card.getByLabel("The supply gives 13.8 V").check();
  await card.getByRole("button", { name: "Install Ferrite" }).click();
  await expect(card.getByRole("region", { name: "Installed" })).toBeVisible({ timeout: 180_000 });
  await expect(status(page)).toContainText("Connected: Bridge (RM-08 USB", { timeout: 30_000 });
  const lang = await page.evaluate(async () => Array.from(await (window as any).ferrite.radio.connectedLink.dataRead(0x210000, 40)));
  expect(Buffer.from(lang.slice(0, 4)).toString("latin1")).toBe("FLNG");
  expect(Buffer.from(lang.slice(32, 40)).toString("latin1")).toBe("Francais");
  // the core tells the pack from the radio's header (what an update will keep as the default)
  const kept = await page.evaluate(async () => {
    const r = (window as any).ferrite.rm08install;
    r.chooseLanguage("");
    await r.languageFromRadio();
    return r.language;
  });
  expect(kept).toBe("fr");
});

test("rm08: a chip with an earlier install's data: the restorer erases it first (BACKUP-2.2)", async ({ page }, info) => {
  await open(page, "state-ferrite.json", "ferrite", "install");
  await images(page);
  await backUp(page, info, "rm08-clean");
  await expect(page.locator('[data-k="rm08-leftover"]')).toBeVisible();
  const card = page.getByRole("region", { name: "Install" });
  await chooseFfw(page, card);
  await card.getByLabel("The supply gives 13.8 V").check();
  await expect(card.locator('[data-k="rm08-install-block"]')).toContainText("Tick the box to erase");
  await card.getByLabel("Erase the earlier install's data").check();
  await shots(page, info, "rm08-clean-ready");
  await card.getByRole("button", { name: "Install Ferrite" }).click();
  await expect(card.getByRole("region", { name: "Installed" })).toBeVisible({ timeout: 180_000 });
  const r = json("state-ferrite.restore.json");
  expect(r).toMatchObject({ errors: [], erased_ferrite: true, cal_untouched: true, fonts_untouched: true });
  const fl = json("state-ferrite.rm08.json").map((x: { flashed?: string }) => x.flashed).filter(Boolean);
  expect(fl).toEqual(["reader", "restorer", "ferrite"]);
});

test("rm08: a backup written by Ferrite's tools/rm08.py (.fbin) is read for Back to stock", async ({ page }) => {
  await open(page, "state.json", "stock", "restore");
  const rs = page.getByRole("region", { name: "RM-08 back to stock" });
  await rs.getByLabel("RM-08 backup file").setInputFiles({ ...file("rm08py.fbin"), mimeType: "application/zip" });
  await expect(rs.locator('[data-k="rm08-restore-backup"]')).toContainText("radio ID R28JM FS305 27VVY DNE4G");
  await rs.getByLabel("Radtel's stock firmware for the RM-08").setInputFiles(file("stock.binX"));
  await expect(rs.locator('[data-k="rm08-stock-notes"]')).toContainText("the icons");
  // only the restorer image missing, unless this build bundles one (bundle-firmware with Ferrite's built restorer)
  if (existsSync("dist/firmware/ferrite-rm08-restorer.binX")) await expect(rs.locator('[data-k="rm08-restore-block"]')).toHaveCount(0);
  else await expect(rs.locator('[data-k="rm08-restore-block"]')).toContainText("restorer");
});

test("rm08: an update file with nothing for the RM-08 is refused", async ({ page }) => {
  await open(page, "state.json", "stock", "install");
  const card = page.getByRole("region", { name: "Install" });
  await card.getByLabel("Allow unsigned files").check();
  const ffw = spawnSync("python3", ["-c", `import sys; sys.path.insert(0, "${ferriteDir}/tools"); import test_ffw; sys.stdout.buffer.write(test_ffw.make2(test_ffw.radios()[:1], sign=False)[0])`], { maxBuffer: 1 << 24 });
  expect(ffw.status).toBe(0);
  await card.getByLabel("Update file (.ffw)").setInputFiles({ name: "rt950-only.ffw", mimeType: "application/octet-stream", buffer: ffw.stdout });
  await expect(card.locator('[data-k="rm08-ffw-error"]')).toContainText("nothing in this file for the RM-08 (it has: RT-950 Pro)");
  await expect(card.getByRole("button", { name: "Install Ferrite" })).toBeDisabled();
});
