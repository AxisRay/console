// Pure wire codecs and constants for Bluetooth / Link OTA (`msg::OTA = 0x65`).

export const OTA_CHUNK_SIZE = 2048;
export const OTA_BITMAP_BYTES = 64;
export const OTA_FRAG_MAX = 224;

export const OTA_OP = {
  BEGIN: 0x00,
  STATUS: 0x01,
  CHUNK_BEGIN: 0x02,
  CHUNK_DATA: 0x03,
  CHUNK_END: 0x04,
  ABORT: 0x06,
  CHUNK_DATA_NOACK: 0x07,
  IMAGE_HASH: 0x08,
  CAPABILITIES: 0x09,
} as const;

export const OTA_CAPS = {
  NOACK_DATA: 1 << 0,
  DELTA: 1 << 1,
  AUTO_STATUS: 1 << 2,
} as const;

export const OTA_STATE = {
  IDLE: 0,
  WAIT_CONFIRM: 1,
  AUTHORIZED: 2,
  REJECTED: 3,
  FLASHING: 4,
  VERIFYING: 5,
  FAILED: 6,
} as const;

export const OTA_ALGO = {
  RAW: 0,
  HEATSHRINK: 1,
  DETOOLS: 2,
} as const;

export const OTA_ERR = {
  NONE: 0,
  LOW_BATTERY: 1,
  BAD_SHA256: 2,
  BAD_HEADER: 3,
  INCOMPLETE: 4,
  SPI_ERROR: 5,
  NOT_AUTHORIZED: 6,
  BAD_CHUNK: 7,
  FLASH_TOO_SMALL: 8,
  TIMEOUT: 9,
  USER_CANCELLED: 10,
  RETRY_SECTOR: 11,
} as const;

const OTA_ERR_TEXT: Record<number, string> = {
  [OTA_ERR.LOW_BATTERY]: "Radio battery is below 30%: charge the radio before committing the update (your transferred data is kept).",
  [OTA_ERR.BAD_SHA256]: "Staged firmware checksum (SHA-256) did not match.",
  [OTA_ERR.BAD_HEADER]: "Staged firmware header check failed.",
  [OTA_ERR.INCOMPLETE]: "Not all firmware chunks were written.",
  [OTA_ERR.SPI_ERROR]: "SPI flash write or read error on the radio.",
  [OTA_ERR.NOT_AUTHORIZED]: "Update was not authorized on the radio.",
  [OTA_ERR.BAD_CHUNK]: "A firmware chunk failed decompression or CRC check.",
  [OTA_ERR.FLASH_TOO_SMALL]: "This radio's SPI flash is smaller than 4 MB and does not support Bluetooth OTA.",
  [OTA_ERR.TIMEOUT]: "Timed out waiting for confirmation on the radio.",
  [OTA_ERR.USER_CANCELLED]: "Update was cancelled on the radio.",
  [OTA_ERR.RETRY_SECTOR]: "The SPI sector could not be written and must be resent.",
};

export function otaErrorText(code: number): string {
  return OTA_ERR_TEXT[code] ?? `OTA error (${code})`;
}

export function bitmapHas(bitmap: Uint8Array, idx: number): boolean {
  const byte = idx >> 3;
  return byte < bitmap.length && (bitmap[byte] & (1 << (idx & 7))) !== 0;
}

export type OtaStatus = {
  state: number;
  doneChunks: number;
  totalChunks: number;
  batteryPct: number;
  err: number;
  bitmap: Uint8Array;
};

export function parseOtaStatus(rest: Uint8Array): OtaStatus {
  const dv = new DataView(rest.buffer, rest.byteOffset, rest.byteLength);
  return {
    state: rest[0] ?? 0,
    doneChunks: rest.length >= 3 ? dv.getUint16(1, true) : 0,
    totalChunks: rest.length >= 5 ? dv.getUint16(3, true) : 0,
    batteryPct: rest[5] ?? 0,
    err: rest[6] ?? 0,
    bitmap: rest.length >= 7 + OTA_BITMAP_BYTES ? rest.slice(7, 7 + OTA_BITMAP_BYTES) : new Uint8Array(OTA_BITMAP_BYTES),
  };
}

/** Firmware hashes at most 64 KiB per request so it can service the link between ranges. */
export const OTA_HASH_RANGE = 65_536;

export function encodeImageHash(offset: number, length: number): Uint8Array {
  const req = new Uint8Array(9);
  const view = new DataView(req.buffer);
  req[0] = OTA_OP.IMAGE_HASH;
  view.setUint32(1, offset, true);
  view.setUint32(5, length, true);
  return req;
}
