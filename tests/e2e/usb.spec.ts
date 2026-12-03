// The RM-08 over USB without hardware: a fake RM-08 (tools/fakerm08.py) behind the bridge (--fake-rm08), its
// console pipe to a simulator's cable. The bridge carries whole HID reports, so Console's own framing, handshake and
// console pipe (transport/hidpipe.ts, the core's usbhid.rs) run as over WebHID; the stock-side jobs (rm08usb.ts)
// run against the fake's stock app and bootloader. The simulator is the RM-08's (FERRITE_E2E_RM08_SIM) when built.
import { closeWelcome, disconnect, expect, screenId, test } from "./helpers";
import { startRm08Bridge, type Bridges } from "./procs";
import { onRadio } from "./helpers";

test.skip(onRadio(), "the fake RM-08 is the simulator's only");

let b: Bridges | null = null;
test.afterEach(async ({ page }) => {
  await disconnect(page);
  b?.stop();
  b = null;
});

const open = async (page: import("@playwright/test").Page, url: string, section = "live") => {
  await page.goto(`/?rm08&bridge=${encodeURIComponent(url)}#/${section}`);
  await closeWelcome(page);
};

/** A flat image with the RM-08's tags and sane vectors (as Ferrite's tools/tests make them). */
const flat = (n: number) => {
  const b = Array.from({ length: n }, (_, i) => (i * 13 + 5) & 0xff);
  const put32 = (at: number, v: number) => [0, 1, 2, 3].forEach((k) => (b[at + k] = (v >>> (8 * k)) & 0xff));
  put32(0, 0x20018000);
  put32(4, 0x08004000 + 0x191);
  for (const off of [0x3e0, 0x7e0]) [..."C8000       "].forEach((c, k) => (b[off + k] = c.charCodeAt(0)));
  return b;
};

test("usb: Console connects to an RM-08 over USB (HID reports through the bridge) and reads the screen", async ({ page }) => {
  b = await startRm08Bridge("ferrite");
  await open(page, b.url);
  await page.getByRole("button", { name: "Bridge", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Connected: Bridge (RM-08 USB", { timeout: 20_000 });
  await expect.poll(() => screenId(page), { timeout: 15_000 }).not.toBeNull();
  expect(await page.evaluate(() => (window as any).ferrite.radio.kind)).toBe("usb");
});

test("usb: a radio on its stock firmware is told apart, and its settings backed up (read only)", async ({ page }) => {
  b = await startRm08Bridge("stock");
  await open(page, b.url, "firmware");
  // the link refuses stock, and says so
  await page.getByRole("button", { name: "Bridge", exact: true }).click();
  await expect(page.getByText(/stock firmware/).first()).toBeVisible({ timeout: 10_000 });
  await disconnect(page);
  const n = await page.evaluate(async () => {
    const p = (window as any).ferrite.rm08panel;
    await p.backup("bridge");
    if (p.error) throw new Error(p.error);
    return p.lastBackup.length;
  });
  expect(n).toBe(0x10000);
});

test("usb: the update: 'U', the fake bootloader takes every packet, then Ferrite answers again", async ({ page }) => {
  b = await startRm08Bridge("ferrite");
  await open(page, b.url, "firmware");
  await expect(page.getByRole("region", { name: "RM-08 over USB" })).toBeVisible();
  const lines = await page.evaluate(async (raw) => {
    const p = (window as any).ferrite.rm08panel;
    const file = await p.pack(Uint8Array.from(raw));
    await p.update(file, "bridge");
    if (p.error) throw new Error(p.error);
    return p.lines as string[];
  }, flat(30000));
  expect(lines.join("\n")).toMatch(/'U'[\s\S]*every packet[\s\S]*Done/);
  // the fake restarted as Ferrite: the link is there again
  await page.getByRole("button", { name: "Bridge", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Connected: Bridge (RM-08 USB", { timeout: 20_000 });
});

test("usb: the update refuses a file that isn't an RM-08 image", async ({ page }) => {
  b = await startRm08Bridge("ferrite");
  await open(page, b.url, "firmware");
  const err = await page.evaluate(async (raw) => {
    const p = (window as any).ferrite.rm08panel;
    const bad = Uint8Array.from(raw);
    bad.set(new TextEncoder().encode("RT-950      "), 0x3e0);
    await p.update(bad, "bridge");
    return p.error as string;
  }, flat(30000));
  expect(err).toMatch(/Not an RM-08 update.*0x3e0/);
});
