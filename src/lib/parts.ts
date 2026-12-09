// The SPI parts of an update file, `.ffw` (ferrite decision 335, UPD-21): once the new firmware runs, its parts go
// over the cable's raw writes (LINK-59 – LINK-62) as the core plans them (core/src/ffw.rs `write_plan`): each part's
// sectors erased, its bytes programmed, read back by CRC; then the layout stamp, on which the radio restarts. Console
// then asks for HELLO until the radio answers on its layout again. The plan never touches calibration, the update
// area, the layout header or the migration mark: the core refused any part aimed there before anything was written.
import { P, type FfwFile } from "./core";
import { abortBtOta, reconnectBle } from "./btOta";
import { debugLog } from "./debuglog";
import { Link, RadioError, TimeoutError } from "./link";
import { sleep, type Transport } from "./transport/types";

/** After the stamp: the radio restarts; HELLO until this runs out. */
const RESTART_WAIT_MS = 45_000;

export type PartsProgress = (message: string, done: number, total: number) => void;

/**
 * Writes `ffw`'s parts over `link` (cable or authorized Bluetooth, past HELLO), then waits for the radio to come
 * back (reopening BLE when `t.kind === "bluetooth"`). Unchanged parts whose SPI CRC already matches are skipped.
 * Returns the active transport to hand back.
 */
export async function writeParts(
  t: Transport,
  link: Link,
  ffw: FfwFile,
  progress: PartsProgress,
  held: () => void,
  opts: { atStamp?: "reconnect" | "return"; forceStamp?: boolean } = {},
): Promise<Transport> {
  const n = ffw.len();
  let wroteAny = false;
  for (let i = 0; i < n; i++) {
    held();
    const kind = ffw.kind(i);
    const label = ffw.region(i).replace(/^spi\//, "");
    if (kind === "part") {
      // Pre-check this part's CRC on the radio; skip erase+program completely if already identical.
      let crcIdx = -1;
      for (let j = i + 1; j < n; j++) {
        const kj = ffw.kind(j);
        if (kj === "crc") {
          crcIdx = j;
          break;
        }
        if (kj === "part" || kj === "stamp") break;
      }
      if (crcIdx >= 0) {
        const want = ffw.expect(crcIdx);
        if (want >= 0) {
          progress(`Checking ${label}…`, i, n);
          try {
            const rest = await link.data(ffw.msg(crcIdx), ffw.payload(crcIdx));
            const got = new DataView(rest.buffer, rest.byteOffset).getUint32(0, true);
            if (got === want >>> 0) {
              debugLog(`parts: ${label} CRC already matches (${got.toString(16)}), skipping`);
              i = crcIdx;
              continue;
            }
          } catch {
            /* fall through and write normally */
          }
        }
      }
      progress(`Writing ${label}`, i, n);
      // UPD-16.2: tells the radio's Updating page which part this is; a firmware before it says bad argument
      try {
        await link.data(ffw.msg(i), ffw.payload(i));
      } catch (e) {
        if (!(e instanceof RadioError)) throw e;
      }
      continue;
    }
    if (kind === "stamp") {
      if (!wroteAny && !opts.forceStamp) {
        debugLog("parts: all SPI parts already up to date; skipping stamp and reboot");
        if (t.kind === "bluetooth") await abortBtOta(link);
        link.close();
        return t;
      }
      progress("Stamping: the radio restarts with its parts…", i, n);
      // Taken once the radio has written everything before it (`busy` until then, asked again); its answer may not
      // get out before the restart.
      try {
        await link.data(P.msg.DATA_WRITE, ffw.payload(i), 3000);
      } catch (e) {
        if (!(e instanceof TimeoutError)) throw e;
      }
      break;
    }
    progress(`Writing ${label}`, i, n);
    if (kind === "erase" || kind === "program") wroteAny = true;
    const rest = await link.data(ffw.msg(i), ffw.payload(i));
    const want = ffw.expect(i);
    if (want >= 0) {
      const got = new DataView(rest.buffer, rest.byteOffset).getUint32(0, true);
      if (got !== want >>> 0) throw new Error(`${ffw.region(i)} read back differently: write the parts again (the firmware works without them meanwhile).`);
    }
  }
  // The RM-08 switches off at the stamp's restart (a reset drops its power hold, UPD-31.3): its caller asks the owner
  // to switch it on and finds it again on USB.
  if (opts.atStamp === "return") {
    link.close();
    return t;
  }
  progress("The radio restarts with its parts; connecting again…", n, n);
  link.close();
  if (t.kind === "bluetooth") {
    const next = await reconnectBle(t, 2500, RESTART_WAIT_MS, held);
    next.link.close();
    if (next.hello.layouts && next.hello.layouts.chip !== next.hello.layouts.firmware) {
      await next.t.close().catch(() => {});
      throw new Error("The radio restarted with SPI resources still pending.");
    }
    return next.t;
  }
  await sleep(1000);
  if (t.setBaud) await t.setBaud(P.timing.cable_baud);
  const end = performance.now() + RESTART_WAIT_MS;
  for (;;) {
    held();
    const probe = new Link(t);
    try {
      await probe.open();
      const h = await probe.hello();
      probe.close();
      if (h.layouts && h.layouts.chip !== h.layouts.firmware) throw new Error(`The radio restarted with its data in layout ${h.layouts.chip}: open Finish the update.`);
      return t;
    } catch (e) {
      probe.close();
      if (!(e instanceof TimeoutError)) throw e;
      if (performance.now() > end) throw new Error(`The radio didn't answer in ${RESTART_WAIT_MS / 1000} s after its restart. Check its screen; connect again by hand.`);
    }
  }
}
