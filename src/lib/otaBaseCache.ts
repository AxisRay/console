// IndexedDB cache of unpacked plaintext MCU images keyed by their 8-byte base fingerprint (16 hex chars).
// Used by Bluetooth Delta OTA so repeat upgrades automatically compute sparse deltas against the radio's
// currently running firmware without asking the user to pick the old image again.

const DB_NAME = "ferrite-ota-base-cache";
const DB_VERSION = 3;
const STORE_NAME = "images";
const SAVED_AT_INDEX = "savedAt";
const PENDING_SPI_STORE = "pending_spi";
const PENDING_SPI_KEY = "current";
const MAX_ENTRIES = 4;

type CacheEntry = {
  fp: string;
  version: string;
  savedAt: number;
  raw: Uint8Array;
};

export type PendingSpiUpdate = {
  key: "current";
  version: string;
  fileName: string;
  savedAt: number;
  ffwBytes: Uint8Array;
  /** Older pending records have no UID and must be restarted from their update file. */
  uid?: string;
};

export function fpToHex(fp: Uint8Array): string {
  return Array.from(fp.subarray(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const images = db.objectStoreNames.contains(STORE_NAME)
          ? req.transaction!.objectStore(STORE_NAME)
          : db.createObjectStore(STORE_NAME, { keyPath: "fp" });
        images.createIndex(SAVED_AT_INDEX, "savedAt");
        if (!db.objectStoreNames.contains(PENDING_SPI_STORE)) {
          db.createObjectStore(PENDING_SPI_STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, done: (val: T) => void) => void,
  fallback: T,
): Promise<T> {
  return openDb().then((db) => {
    if (!db) return fallback;
    return new Promise<T>((resolve) => {
      let result = fallback;
      let settled = false;
      const finish = (v: T) => {
        if (!settled) {
          settled = true;
          db.close();
          resolve(v);
        }
      };
      try {
        const tx = db.transaction(storeName, mode);
        run(tx.objectStore(storeName), (v) => (result = v));
        tx.oncomplete = () => finish(result);
        tx.onerror = () => finish(fallback);
        tx.onabort = () => finish(fallback);
      } catch {
        finish(fallback);
      }
    });
  });
}

/** Saves an unpacked plaintext MCU image under its 8-byte base fingerprint, pruning oldest beyond MAX_ENTRIES. */
export async function saveOtaBaseImage(fpHex: string, raw: Uint8Array, version: string): Promise<void> {
  await withStore<void>(
    STORE_NAME,
    "readwrite",
    (store) => {
      store.put({ fp: fpHex, version, savedAt: Date.now(), raw: new Uint8Array(raw) } satisfies CacheEntry);
      const byAge = store.index(SAVED_AT_INDEX);
      const count = byAge.count();
      count.onsuccess = () => {
        let excess = count.result - MAX_ENTRIES;
        if (excess <= 0) return;
        const oldest = byAge.openKeyCursor();
        oldest.onsuccess = () => {
          const cursor = oldest.result;
          if (!cursor) return;
          store.delete(cursor.primaryKey);
          if (--excess > 0) cursor.continue();
        };
      };
    },
    undefined,
  );
}

/** Loads a cached unpacked MCU base image matching `fpHex`, or null if not cached. */
export function loadOtaBaseImage(fpHex: string): Promise<Uint8Array | null> {
  return withStore<Uint8Array | null>(
    STORE_NAME,
    "readonly",
    (store, done) => {
      const req = store.get(fpHex);
      req.onsuccess = () => {
        const row = req.result as CacheEntry | undefined;
        done(row?.raw ? new Uint8Array(row.raw) : null);
      };
    },
    null,
  );
}

/** Persists a pending `.ffw` so stage-2 SPI parts can be resumed even after a browser reload. */
export async function savePendingSpiUpdate(version: string, fileName: string, ffwBytes: Uint8Array, uid: string): Promise<boolean> {
  return withStore<boolean>(
    PENDING_SPI_STORE,
    "readwrite",
    (store, done) => {
      store.put({
        key: PENDING_SPI_KEY,
        version,
        fileName,
        uid,
        savedAt: Date.now(),
        ffwBytes: new Uint8Array(ffwBytes),
      } satisfies PendingSpiUpdate);
      done(true);
    },
    false,
  );
}

/** Loads any pending `.ffw` whose stage-2 SPI parts have not yet been confirmed written. */
export function loadPendingSpiUpdate(): Promise<PendingSpiUpdate | null> {
  return withStore<PendingSpiUpdate | null>(
    PENDING_SPI_STORE,
    "readonly",
    (store, done) => {
      const req = store.get(PENDING_SPI_KEY);
      req.onsuccess = () => {
        const row = req.result as PendingSpiUpdate | undefined;
        done(row?.ffwBytes ? { ...row, ffwBytes: new Uint8Array(row.ffwBytes) } : null);
      };
    },
    null,
  );
}

/** Clears any saved pending SPI update after stage-2 succeeds or is dismissed by the user. */
export async function clearPendingSpiUpdate(): Promise<void> {
  await withStore<void>(PENDING_SPI_STORE, "readwrite", (store) => store.delete(PENDING_SPI_KEY), undefined);
}
