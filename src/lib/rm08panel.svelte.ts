// The RM-08's stock-side jobs on a page (rm08usb.ts): the stock settings backup and the update through Radtel's
// bootloader, over WebHID, the desktop shell's hidapi or the development bridge. Kept apart from the RT-950's
// Firmware Update and Install (their flows assume the cable and the RT-950's bootloader): shown only for an RM-08
// (`?rm08` in the address until Console knows the radio's model).
import { binxPack, loadCore } from "./core.ts";
import { saveDownload } from "./download.ts";
import { backupStock, updateProblems, updateRm08 } from "./rm08usb.ts";
import { radio } from "./radio.svelte";
import { BridgeHidPort } from "./transport/bridge";
import { isTauri, NativeHidPort } from "./transport/native";
import type { ReportPort } from "./transport/hidpipe.ts";
import { WebHidPort, webHid } from "./transport/webhid";

export type How = "usb" | "bridge";

/** Whether this page shows the RM-08's panel: `?rm08` (until RadioModel says so). */
export const rm08Shown = () => typeof location !== "undefined" && new URLSearchParams(location.search).has("rm08");

class Rm08Panel {
  busy = $state("");
  done = $state(0);
  total = $state(0);
  lines = $state<string[]>([]);
  error = $state("");
  /** The last backup's bytes (also for the tests). */
  lastBackup: Uint8Array | null = null;

  available(): true | string {
    return webHid() || isTauri() ? true : "This browser has no WebHID: use Chrome or Edge on a desktop.";
  }

  private async port(how: How): Promise<ReportPort> {
    await loadCore();
    if (how === "bridge") return BridgeHidPort.open();
    if (webHid()) return WebHidPort.request();
    if (isTauri()) return NativeHidPort.open();
    throw new Error(String(this.available()));
  }

  private async run(what: string, f: () => Promise<void>) {
    if (this.busy) return;
    if (radio.phase !== "idle") {
      this.error = "Disconnect first: the RM-08's USB link is in use.";
      return;
    }
    this.busy = what;
    this.error = "";
    this.lines = [];
    this.done = this.total = 0;
    try {
      await f();
    } catch (e) {
      this.error = (e as Error)?.message ?? String(e);
    } finally {
      this.busy = "";
    }
  }

  private progress = (d: number, t: number) => {
    this.done = d;
    this.total = t;
  };

  /** Stock's settings area (64 KB) and its .json, saved as downloads. Read only. */
  backup(how: How = "usb") {
    return this.run("backup", async () => {
      const port = await this.port(how);
      try {
        const { data, info } = await backupStock(port, this.progress);
        this.lastBackup = data;
        const stamp = new Date().toISOString().slice(0, 10);
        await saveDownload(`rm08-stock-settings-${stamp}.bin`, new Blob([data]));
        await saveDownload(`rm08-stock-settings-${stamp}.json`, new Blob([info], { type: "application/json" }));
        this.lines.push(`Saved 64 KB of stock settings (SHA-256 ${JSON.parse(info).sha256.slice(0, 16)}…).`);
      } finally {
        await port.close().catch(() => {});
      }
    });
  }

  /** A flat Ferrite RM-08 image (load 0x08004000) as a .binX (checked: the model tags, the vectors). */
  async pack(raw: Uint8Array): Promise<Uint8Array> {
    await loadCore();
    return binxPack(raw);
  }

  /** A .binX through the bootloader ('U' first when the radio answers). */
  update(file: Uint8Array, how: How = "usb") {
    return this.run("update", async () => {
      const bad = updateProblems(file);
      if (bad.length) throw new Error(`Not an RM-08 update: ${bad.join("; ")}`);
      const port = await this.port(how);
      await updateRm08(port, file, { log: (s) => this.lines.push(s), progress: this.progress });
      this.lines.push("Done: the radio restarts with the new firmware.");
    });
  }
}

export const rm08panel = new Rm08Panel();
