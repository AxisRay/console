import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  bitmapHas,
  encodeImageHash,
  OTA_OP,
  OTA_ALGO,
  OTA_CAPS,
  OTA_ERR,
  OTA_STATE,
  otaErrorText,
  parseOtaStatus,
} from "../../src/lib/btOtaWire.ts";
import {
  clearPendingSpiUpdate,
  fpToHex,
  loadOtaBaseImage,
  loadPendingSpiUpdate,
  saveOtaBaseImage,
  savePendingSpiUpdate,
} from "../../src/lib/otaBaseCache.ts";
import { WakeLockGuard } from "../../src/lib/wakelock.ts";

describe("btOta wire helpers", () => {
  it("parses STATUS and 64-byte resume bitmap", () => {
    const rest = new Uint8Array(7 + 64);
    const dv = new DataView(rest.buffer);
    rest[0] = OTA_STATE.AUTHORIZED;
    dv.setUint16(1, 2, true);
    dv.setUint16(3, 128, true);
    rest[5] = 82;
    rest[6] = OTA_ERR.NONE;
    rest[7] = 0b0000_0101;
    const st = parseOtaStatus(rest);
    assert.equal(st.state, OTA_STATE.AUTHORIZED);
    assert.equal(st.doneChunks, 2);
    assert.equal(st.totalChunks, 128);
    assert.equal(st.batteryPct, 82);
    assert.equal(bitmapHas(st.bitmap, 0), true);
    assert.equal(bitmapHas(st.bitmap, 1), false);
    assert.equal(bitmapHas(st.bitmap, 2), true);
    assert.match(otaErrorText(OTA_ERR.LOW_BATTERY), /30%/);
  });

  it("encodes the running image hash range in little-endian byte order", () => {
    assert.deepEqual(
      encodeImageHash(0x10000, 0x8000),
      new Uint8Array([OTA_OP.IMAGE_HASH, 0, 0, 1, 0, 0, 0x80, 0, 0]),
    );
  });

  it("WakeLockGuard degrades gracefully when navigator.wakeLock is absent", async () => {
    const wl = new WakeLockGuard();
    assert.equal(await wl.acquire(), false);
    await wl.release();
  });

  it("exposes heatshrink/detools constants and otaBaseCache fallback", async () => {
    assert.equal(OTA_CAPS.DELTA, 2);
    assert.equal(OTA_ALGO.HEATSHRINK, 1);
    assert.equal(OTA_ALGO.DETOOLS, 2);
    const hex = fpToHex(new Uint8Array([0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef]));
    assert.equal(hex, "0123456789abcdef");
    await saveOtaBaseImage(hex, new Uint8Array([1, 2, 3]), "v0.9.10");
    assert.equal(await loadOtaBaseImage(hex), null);
    await savePendingSpiUpdate("v0.9.11", "ferrite-tx.ffw", new Uint8Array([4, 5, 6]), "12AB34CD");
    assert.equal(await loadPendingSpiUpdate(), null);
    await clearPendingSpiUpdate();
  });
});
