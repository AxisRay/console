// The SPI parts of an update file, `.ffw` (ferrite decision 335, UPD-21): once the new firmware runs, its parts go
// over the cable's raw writes (LINK-59 – LINK-62) as the core plans them (core/src/ffw.rs `write_plan`): each part's
// sectors erased, its bytes programmed, read back by CRC; then the layout stamp, on which the radio restarts. Console
// then asks for HELLO until the radio answers on its layout again. The plan never touches calibration, the update
// area, the layout header or the migration mark: the core refused any part aimed there before anything was written.
import { otaCrc32, P, type FfwFile } from "./core";
import { abortBtOta, reconnectBle } from "./btOta";
import { debugLog } from "./debuglog";
import { Link, RadioError, TimeoutError } from "./link";
import { sleep, type Transport } from "./transport/types";

/** After the stamp: the radio restarts; HELLO until this runs out. */
const RESTART_WAIT_MS = 45_000;
const SECTOR = 4096;

const u32le = (b: Uint8Array, off: number) => new DataView(b.buffer, b.byteOffset).getUint32(off, true);

function crcPayload(op: number, addr: number, len: number): Uint8Array {
  const b = new Uint8Array(9);
  b[0] = op;
  const v = new DataView(b.buffer);
  v.setUint32(1, addr >>> 0, true);
  v.setUint32(5, len >>> 0, true);
  return b;
}

export type PartsProgress = (message: string, done: number, total: number, bytesSent?: number) => void;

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
  let bytesSent = 0;
  let skipSectors = new Set<number>();
  for (let i = 0; i < n; i++) {
    held();
    const kind = ffw.kind(i);
    const label = ffw.region(i).replace(/^spi\//, "");
    if (kind === "part") {
      skipSectors = new Set<number>();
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
          progress(`Checking ${label}…`, i, n, bytesSent);
          try {
            const crcPl = ffw.payload(crcIdx);
            const rest = await link.data(ffw.msg(crcIdx), crcPl);
            const got = u32le(rest, 0);
            if (got === want >>> 0) {
              debugLog(`parts: ${label} CRC already matches (${got.toString(16)}), skipping`);
              i = crcIdx;
              continue;
            }
            // Part differs (often only the 32 B build-ID header in sector 0): check each 4 KB sector by CRC
            // so unchanged tail sectors are skipped without touching UPD-21's whole-part verification at the end.
            if (crcPl.length >= 9) {
              const crcOp = crcPl[0];
              const partAddr = u32le(crcPl, 1);
              const partLen = u32le(crcPl, 5);
              const sectorBufs = new Map<number, Uint8Array>();
              for (let j = i + 1; j < crcIdx; j++) {
                const kj = ffw.kind(j);
                if (kj === "erase") {
                  const sec = u32le(ffw.payload(j), 1);
                  const len = Math.min(SECTOR, partAddr + partLen - sec);
                  if (len > 0) sectorBufs.set(sec, new Uint8Array(len).fill(0xff));
                } else if (kj === "program") {
                  const pl = ffw.payload(j);
                  const addr = u32le(pl, 1);
                  const sec = (addr & ~(SECTOR - 1)) >>> 0;
                  const buf = sectorBufs.get(sec);
                  if (buf) buf.set(pl.subarray(5), addr - sec);
                }
              }
              if (sectorBufs.size >= 2) {
                for (const [sec, buf] of sectorBufs) {
                  held();
                  const sRest = await link.data(ffw.msg(crcIdx), crcPayload(crcOp, sec, buf.length));
                  if (u32le(sRest, 0) === (otaCrc32(buf) >>> 0)) {
                    skipSectors.add(sec);
                  }
                }
                if (skipSectors.size > 0) {
                  debugLog(`parts: ${label} skipping ${skipSectors.size}/${sectorBufs.size} unchanged 4 KB sectors`);
                }
              }
            }
          } catch {
            /* fall through and write normally */
            skipSectors.clear();
          }
        }
      }
      progress(`Writing ${label}`, i, n, bytesSent);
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
      progress("Stamping: the radio restarts with its parts…", i, n, bytesSent);
      // Taken once the radio has written everything before it (`busy` until then, asked again); its answer may not
      // get out before the restart.
      try {
        await link.data(P.msg.DATA_WRITE, ffw.payload(i), 3000);
      } catch (e) {
        if (!(e instanceof TimeoutError)) throw e;
      }
      break;
    }
    const payload = ffw.payload(i);
    if (kind === "erase" && skipSectors.has(u32le(payload, 1))) continue;
    if (kind === "program" && skipSectors.has((u32le(payload, 1) & ~(SECTOR - 1)) >>> 0)) continue;
    progress(`Writing ${label}`, i, n, bytesSent);
    if (kind === "erase" || kind === "program") wroteAny = true;
    const rest = await link.data(ffw.msg(i), payload);
    if (kind === "program") {
      bytesSent += Math.max(0, payload.length - 5);
      progress(`Writing ${label}`, i + 1, n, bytesSent);
    }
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
  progress("The radio restarts with its parts; connecting again…", n, n, bytesSent);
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
