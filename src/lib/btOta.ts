// Bluetooth OTA stages 2 KiB Heatshrink/Raw chunks in SPI, then the radio verifies and flashes the image.
import {
  bitmapHas,
  encodeImageHash,
  OTA_ALGO,
  OTA_CAPS,
  OTA_CHUNK_SIZE,
  OTA_ERR,
  OTA_FRAG_MAX,
  OTA_HASH_RANGE,
  OTA_OP,
  OTA_STATE,
  otaErrorText,
  parseOtaStatus,
  type OtaStatus,
} from "./btOtaWire.ts";
import {
  otaBaseFp,
  otaCompressChunk,
  otaCrc32,
  otaEncodeBegin as encodeOtaBegin,
  otaEncodeChunkBegin as encodeChunkBegin,
  otaEncodeChunkData as encodeChunkData,
  otaEncodeChunkEnd as encodeChunkEnd,
  otaMakeDetoolsPatch,
  otaSha256,
  P,
  statusText,
  type Hello,
} from "./core.ts";
import { debugLog } from "./debuglog.ts";
import { fpToHex, loadOtaBaseImage, saveOtaBaseImage } from "./otaBaseCache.ts";
import { Link, TimeoutError } from "./link.ts";
import { bgSleep, sleep, type Transport } from "./transport/types.ts";

async function askOta(link: Link, payload: Uint8Array, retryBusyMs = 8000): Promise<{ status: number; rest: Uint8Array }> {
  const end = performance.now() + retryBusyMs;
  for (;;) {
    const r = await link.ask(P.msg.OTA, payload);
    if (r.status === 7 && performance.now() < end) {
      await bgSleep(80);
      continue;
    }
    return r;
  }
}

export type BtOtaCallbacks = {
  onConfirming: (msg: string) => void;
  onProgress: (done: number, total: number, msg: string, bytesSent?: number) => void;
  held: () => void;
};

/** Polls `OTA_STATUS` until the user presses physical MENU on the radio (or rejects / times out). */
async function waitConfirm(
  link: Link,
  cb: BtOtaCallbacks,
  { prompt = "Confirm the update on the radio (press MENU on the keypad)…", mayReboot = false } = {},
): Promise<OtaStatus | null> {
  const end = performance.now() + 65_000;
  cb.onConfirming(prompt);
  let timeouts = 0;
  while (performance.now() < end) {
    cb.held();
    let st: OtaStatus;
    try {
      st = await otaStatus(link);
      timeouts = 0;
    } catch (e) {
      if (e instanceof TimeoutError && ++timeouts <= 3) {
        await sleep(500);
        continue;
      }
      if (mayReboot && !(e instanceof OtaRequestError) && transientLinkError(e)) return null;
      throw e;
    }
    if (st.state === OTA_STATE.AUTHORIZED || st.state === OTA_STATE.VERIFYING || st.state === OTA_STATE.FLASHING) return st;
    if (mayReboot && st.state === OTA_STATE.IDLE && !st.err) return null;
    if (st.state === OTA_STATE.REJECTED || st.state === OTA_STATE.IDLE) {
      throw new Error(otaErrorText(st.err || OTA_ERR.USER_CANCELLED));
    }
    await sleep(450);
  }
  throw new Error(otaErrorText(OTA_ERR.TIMEOUT));
}

type LinkSession = { t: Transport; link: Link; hello: Hello };
type BtOtaResult = { t: Transport; link: Link; phase: "running-target" | "awaiting-reconnect" };
type OtaReply = Awaited<ReturnType<typeof askOta>>;

function resumedChunks(reply: OtaReply): number {
  return reply.rest.length >= 3 ? reply.rest[1] | (reply.rest[2] << 8) : 0;
}

function otaFailure(reply: OtaReply, action: string) {
  const code = reply.rest[0];
  return new OtaRequestError(code ? otaErrorText(code) : `${action}: ${statusText(reply.status)}.`, code);
}

class OtaRequestError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
  }
}

class OtaStatusError extends OtaRequestError {}

function transientLinkError(e: unknown): boolean {
  return e instanceof TimeoutError ||
    (e instanceof Error && /gatt|bluetooth|disconnect|networkerror|not connected/i.test(e.message));
}

/** Match every byte range of the target application, including builds with the same version or prefix. */
export async function runningImageMatches(link: Link, raw: Uint8Array, held: () => void): Promise<boolean | null> {
  if (!raw.length) return false;
  for (let offset = 0; offset < raw.length; offset += OTA_HASH_RANGE) {
    held();
    const bytes = raw.subarray(offset, offset + OTA_HASH_RANGE);
    const reply = await askOta(link, encodeImageHash(offset, bytes.length));
    if (offset === 0 && (reply.status === 2 || reply.status === 3)) return null;
    if (reply.status !== 0 || reply.rest.length !== 32) return false;
    const expected = otaSha256(bytes);
    if (!expected.every((byte, i) => reply.rest[i] === byte)) return false;
  }
  return true;
}

function otaStatus(link: Link) {
  return askOta(link, new Uint8Array([OTA_OP.STATUS])).then((reply) => {
    if (reply.status !== 0 || reply.rest.length < 7) throw otaFailure(reply, "Could not read OTA status");
    const st = parseOtaStatus(reply.rest);
    if (st.err && st.state !== OTA_STATE.WAIT_CONFIRM) throw new OtaStatusError(otaErrorText(st.err), st.err);
    return st;
  });
}

type Chunk = { idx: number; rawLength: number; payload: Uint8Array; flags: number; crc: number };

function prepareChunk(bytes: Uint8Array, idx: number, delta: boolean): Chunk {
  const raw = bytes.subarray(idx * OTA_CHUNK_SIZE, (idx + 1) * OTA_CHUNK_SIZE);
  const compressed = delta ? null : otaCompressChunk(raw);
  return {
    idx,
    rawLength: raw.length,
    payload: compressed?.length ? compressed : raw,
    flags: compressed?.length ? OTA_ALGO.HEATSHRINK : OTA_ALGO.RAW,
    crc: otaCrc32(raw),
  };
}

async function sendChunk(link: Link, chunk: Chunk, noAck: boolean, held: () => void) {
  const { idx, rawLength, payload, flags, crc } = chunk;
  const begin = await askOta(link, encodeChunkBegin(idx, payload.length, rawLength, flags, crc));
  if (begin.status !== 0) throw otaFailure(begin, "CHUNK_BEGIN failed");

  const fragmentCount = Math.ceil(payload.length / OTA_FRAG_MAX);
  const sendFragment = async (i: number, ack: boolean) => {
    held();
    const offset = i * OTA_FRAG_MAX;
    const frame = encodeChunkData(idx, offset, payload.subarray(offset, offset + OTA_FRAG_MAX), !ack);
    if (!ack) {
      await link.sendNoAck(P.msg.OTA, frame);
      return;
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const reply = await askOta(link, frame, 3500);
        if (reply.status !== 0) throw otaFailure(reply, "CHUNK_DATA failed");
        return;
      } catch (e) {
        if (!(e instanceof TimeoutError) || attempt >= 2) throw e;
        await sleep(100);
      }
    }
  };

  for (let i = 0; i < fragmentCount; i++) await sendFragment(i, !noAck);
  const end = encodeChunkEnd(idx);
  let repaired = false;
  for (let repair = 0; ; repair++) {
    held();
    const reply = await askOta(link, end, 12_000);
    if (reply.status === 0) {
      const done = reply.rest.length >= 2
        ? new DataView(reply.rest.buffer, reply.rest.byteOffset).getUint16(0, true)
        : undefined;
      return { repaired, done };
    }
    if (repair >= 3 || reply.rest[0] !== OTA_ERR.BAD_CHUNK || reply.rest.length < 3) {
      throw otaFailure(reply, "CHUNK_END failed");
    }
    const mask = reply.rest[1] | (reply.rest[2] << 8);
    const all = (1 << fragmentCount) - 1;
    if (!(mask & all) || (mask & all) === all) throw otaFailure(reply, "CHUNK_END failed");
    for (let i = 0; i < fragmentCount; i++) {
      if (!(mask & (1 << i))) await sendFragment(i, true);
    }
    repaired = true;
  }
}

export async function runBtOta(
  link: Link,
  t: Transport,
  raw: Uint8Array,
  version: string,
  cb: BtOtaCallbacks,
  skipIfRunning = false,
): Promise<BtOtaResult> {
  let curLink = link;
  let curT = t;
  const sha = otaSha256(raw);
  const targetFp = fpToHex(otaBaseFp(raw));
  const begin = (delta: Uint8Array | null) =>
    askOta(curLink, encodeOtaBegin(raw.length, sha, delta ? OTA_ALGO.DETOOLS : OTA_ALGO.HEATSHRINK, version, delta?.length ?? 0));

  if (skipIfRunning && await runningImageMatches(curLink, raw, cb.held)) {
    return { t: curT, link: curLink, phase: "running-target" };
  }

  const probe = await askOta(curLink, new Uint8Array([OTA_OP.CAPABILITIES]));
  const caps = probe.rest[0] ?? 0;
  if (probe.status !== 0 || !(caps & OTA_CAPS.AUTO_STATUS)) {
    throw new Error("This radio's firmware does not support automatic Bluetooth OTA. Update once over the cable first.");
  }
  let patch: Uint8Array | null = null;
  if ((caps & OTA_CAPS.DELTA) && probe.rest.length >= 9) {
    const fp = fpToHex(probe.rest.subarray(1, 9));
    const base = await loadOtaBaseImage(fp);
    if (base && fpToHex(otaBaseFp(base)) === fp && await runningImageMatches(curLink, base, cb.held)) {
      const candidate = otaMakeDetoolsPatch(base, raw);
      if (candidate.length) patch = candidate;
    }
  }
  let started = await begin(patch);
  if (patch && started.status !== 0) {
    patch = null;
    started = await begin(null);
  }
  if (started.status !== 0) throw otaFailure(started, "Radio refused Bluetooth OTA");

  const bytes = patch ?? raw;
  const totalChunks = Math.ceil(bytes.length / OTA_CHUNK_SIZE);
  const paceSteps = [5, 7, 10, 14, 20];
  const noAck = (caps & OTA_CAPS.NOACK_DATA) !== 0;
  let paceIdx = 0;
  let cleanStreak = 0;
  let reconnects = 0;
  let sectorRetries = 0;
  let st: OtaStatus;
  let done = resumedChunks(started);
  let bytesSent = 0;
  const fullyStaged = () => totalChunks > 0 && done === totalChunks;
  const saveTarget = () => saveOtaBaseImage(targetFp, raw, version);

  function progress(message: string) {
    cb.onProgress(done, totalChunks, message, bytesSent);
  }

  async function healLink(finalChunk: boolean): Promise<BtOtaResult["phase"] | null> {
    if (!curT.reopen || reconnects++ >= 6) throw new Error("Bluetooth reconnect attempts exhausted.");
    curLink.close();
    let session: LinkSession;
    try {
      session = await reconnectBle(curT, 800, finalChunk ? 25_000 : 35_000, cb.held, true, noAck);
    } catch (e) {
      // Only the final chunk could have triggered autonomous flashing. Verify the running image after reconnect.
      cb.held();
      if (finalChunk) return "awaiting-reconnect";
      throw e;
    }
    ({ link: curLink, t: curT } = session);
    if (!session.hello.may_go_on) throw new Error("Unlock the radio with its PIN, then resume the update.");
    curT.setBlePace?.(paceSteps[paceIdx]);
    st = await otaStatus(curLink);
    if (st.state === OTA_STATE.IDLE && finalChunk && await runningImageMatches(curLink, raw, cb.held)) {
      return "running-target";
    }
    if (st.state === OTA_STATE.IDLE) {
      const reply = await begin(patch);
      if (reply.status !== 0) throw otaFailure(reply, "Radio refused OTA resume");
      done = resumedChunks(reply);
    } else {
      done = st.doneChunks;
    }
    if (st.state === OTA_STATE.IDLE || st.state === OTA_STATE.WAIT_CONFIRM) {
      const confirmed = await waitConfirm(curLink, cb, { mayReboot: fullyStaged() });
      if (!confirmed) return "awaiting-reconnect";
      st = confirmed;
    }
    done = st.doneChunks;
    return null;
  }

  let phase: BtOtaResult["phase"] = "awaiting-reconnect";
  let waitForFlash = true;
  try {
    // A fully staged image can verify and reboot as soon as the keypad confirms it.
    const confirmed = await waitConfirm(curLink, cb, { mayReboot: fullyStaged() });
    if (!confirmed) {
      curLink.close();
      await saveTarget();
      return { t: curT, link: curLink, phase };
    }
    st = confirmed;
    done = st.doneChunks;
    if (st.state === OTA_STATE.AUTHORIZED) {
      progress(done ? "Resuming firmware transfer…" : "Sending firmware…");
      // A dropped unacknowledged fragment must not desynchronize LINK-51's LZ window.
      if (noAck) await curLink.helloPlain();
      curT.setBlePace?.(paceSteps[paceIdx]);
    }
    transfer: for (let idx = 0; st.state === OTA_STATE.AUTHORIZED && idx < totalChunks;) {
      cb.held();
      if (bitmapHas(st.bitmap, idx)) {
        idx++;
        continue;
      }
      const chunk = prepareChunk(bytes, idx, !!patch);
      for (let attempt = 0; ; attempt++) {
        cb.held();
        try {
          const sent = await sendChunk(curLink, chunk, noAck && attempt === 0, cb.held);
          done = sent.done ?? done + 1;
          bytesSent += chunk.payload.length;
          if (attempt || sent.repaired) cleanStreak = 0;
          else if (++cleanStreak >= 5 && paceIdx > 0) {
            curT.setBlePace?.(paceSteps[--paceIdx]);
            cleanStreak = 0;
          }
          progress(`Sent ${done} of ${totalChunks} chunks…`);
          if (idx % 2 === 1) sectorRetries = 0;
          idx++;
          continue transfer;
        } catch (e) {
          if (e instanceof OtaRequestError && e.code === OTA_ERR.RETRY_SECTOR) {
            if (++sectorRetries > 4) throw e;
            idx &= ~1;
            st = await otaStatus(curLink);
            done = st.doneChunks;
            progress("Retrying the SPI sector…");
            continue transfer;
          }
          if (idx === totalChunks - 1 && e instanceof OtaRequestError) await otaStatus(curLink);
          const transient = !(e instanceof OtaRequestError) && transientLinkError(e);
          if (!transient && (!(e instanceof OtaRequestError) || e.code === OTA_ERR.NOT_AUTHORIZED)) throw e;
          if (attempt >= 4) throw e;
          cleanStreak = 0;
          paceIdx = Math.min(paceIdx + 1, paceSteps.length - 1);
          curT.setBlePace?.(paceSteps[paceIdx]);
          if (transient) {
            const alive = await curLink.hello().then(() => true, () => false);
            if (!alive || attempt >= 2) {
              progress("Bluetooth stalled; reconnecting…");
              const outcome = await healLink(idx === totalChunks - 1);
              if (outcome) {
                phase = outcome;
                waitForFlash = false;
                break transfer;
              }
              // A resumed session may have lost earlier chunks, so re-walk its current bitmap.
              idx = 0;
              continue transfer;
            }
          }
        }
      }
    }

    if (waitForFlash) {
      progress("Verifying firmware on the radio…");
      const deadline = performance.now() + 90_000;
      while (st.state !== OTA_STATE.FLASHING) {
        cb.held();
        if (performance.now() >= deadline) throw new Error("The radio did not finish verifying the firmware.");
        try {
          st = await otaStatus(curLink);
        } catch (e) {
          // The radio can finish with no observer. Only the image check after reconnect confirms success.
          if (!(e instanceof OtaRequestError) && transientLinkError(e)) break;
          throw e;
        }
        if (st.state === OTA_STATE.IDLE) break;
        if (st.state === OTA_STATE.REJECTED) throw new Error(otaErrorText(OTA_ERR.USER_CANCELLED));
        if (st.state === OTA_STATE.AUTHORIZED && st.doneChunks < totalChunks) {
          throw new Error(otaErrorText(OTA_ERR.INCOMPLETE));
        }
        if (st.state !== OTA_STATE.FLASHING) await sleep(450);
      }
      curLink.close();
      await curT.close().catch(() => {});
    }
    await saveTarget();
    return { t: curT, link: curLink, phase };
  } catch (e) {
    // Release an interrupted transfer. Keep the radio's error screen and autonomous verification available.
    if (curLink.isOpen && done < totalChunks && !(e instanceof OtaStatusError)) await abortBtOta(curLink);
    curLink.close();
    throw new BtOtaTransferError(curT, e);
  } finally {
    curT.setBlePace?.(paceSteps[0]);
  }
}

export class BtOtaTransferError extends Error {
  constructor(readonly t: Transport, readonly reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason));
  }
}

export async function abortBtOta(link: Link): Promise<void> {
  await askOta(link, new Uint8Array([OTA_OP.ABORT])).catch(() => {});
}

/** Authorizes Bluetooth `DATA_WRITE` for post-reboot `.ffw` SPI parts (physical MENU confirmation). */
export async function authorizeBtParts(link: Link, version: string, cb: BtOtaCallbacks): Promise<void> {
  const zeroSha = new Uint8Array(32);
  const res = await askOta(link, encodeOtaBegin(0, zeroSha, OTA_ALGO.RAW, `${version} SPI`));
  if (res.status !== 0) {
    const code = res.rest[0] ?? 0;
    throw new Error(code ? otaErrorText(code) : `Radio refused SPI resource update (status ${res.status}).`);
  }
  await waitConfirm(link, cb, { prompt: "Firmware updated! Press MENU on the radio to confirm writing SPI resources…" });
}

/** Reconnects a Bluetooth transport after the radio restarts (SRAM flash or SPI parts stamp). */
export async function reconnectBle(
  t: Transport,
  waitBeforeMs: number,
  timeoutMs: number,
  held: () => void,
  upgradeFast = false,
  plain = false,
): Promise<LinkSession> {
  if (!t.reopen) throw new Error("Bluetooth transport cannot reopen automatically. Reconnect by hand.");
  try {
    await t.close();
  } catch {
    /* already disconnected */
  }
  await sleep(waitBeforeMs);
  const end = performance.now() + timeoutMs;
  let tries = 0;
  while (performance.now() < end) {
    held();
    tries++;
    let next: Transport | null = null;
    try {
      debugLog(`bt-ota: reconnectBle attempt ${tries}`);
      next = await t.reopen();
      const probe = new Link(next);
      try {
        await probe.open();
        const hello = plain ? await probe.helloPlain() : await probe.hello();
        if (upgradeFast && hello.may_go_on && await probe.bleFast() !== 115200) {
          throw new Error("Bluetooth reconnect did not restore 115200 baud.");
        }
        debugLog(`bt-ota: reconnectBle succeeded on attempt ${tries}`);
        return { t: next, link: probe, hello };
      } catch (e) {
        debugLog(`bt-ota: reconnectBle probe failed on attempt ${tries}: ${(e as Error).message}`);
        probe.close();
        await next.close().catch(() => {});
        if (!(e instanceof TimeoutError)) await sleep(1000);
      }
    } catch (e) {
      debugLog(`bt-ota: reconnectBle reopen failed on attempt ${tries}: ${(e as Error).message}`);
      await next?.close().catch(() => {});
      await sleep(1200);
    }
  }
  throw new Error(`The radio did not reconnect over Bluetooth in ${Math.round(timeoutMs / 1000)} s. Check its screen and connect again.`);
}
