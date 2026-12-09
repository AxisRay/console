// A byte pipe to the radio. The protocol lives in the Rust core and Link; a transport only moves bytes, so the web
// build (Web Serial, Web Bluetooth), the Tauri desktop app and, later, iOS and Android (native serial and BLE behind
// Tauri commands) all plug in here.

/** "usb": the RM-08's USB link (HID reports carrying the same link bytes as the cable: hidpipe.ts). */
export type TransportKind = "cable" | "bluetooth" | "usb" | "demo";

export interface Transport {
  readonly kind: TransportKind;
  /** What the connection bar shows: "Cable", "Bluetooth: walkie-talkie", "Demo radio". */
  readonly label: string;
  /** Bluetooth: the radio paces its answers (LINK-36), so time-outs are longer and polling runs back to back. */
  readonly slow: boolean;
  /** Bytes received. Set by Link before anything is written. */
  onData: (bytes: Uint8Array) => void;
  /** The connection went away (cable pulled, Bluetooth dropped). */
  onClose: (why: string) => void;
  write(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
  /** The cable only: the port's rate now. */
  baud?: number;
  /** The cable only: reopen the port at another rate (LINK-11). */
  setBaud?(rate: number): Promise<void>;
  /** Bluetooth only: the module's speed unlock (LINK-15.1, FF31's one allowed write). True if it was written. */
  unlock?(): Promise<boolean>;
  /** USB only (the RM-08): the HID report port under the link, handed over to a stock-side job (the update): the
   *  link stops reading it. */
  reports?(): import("./hidpipe").ReportPort;
  /** Bluetooth only: adjust per-chunk write pacing in ms (e.g. 4-5 ms at 115200 vs 25 ms at 9600). */
  setBlePace?(ms: number): void;
  /** Opens the same port or radio again with no chooser (reconnecting after the link dropped); throws while it
   *  isn't there. Absent where that can't be done (the demo radio). */
  reopen?(): Promise<Transport>;
}

/** Where transports come from on this platform. */
export interface TransportProvider {
  /** Which kinds this platform can open, and why not where it can't. */
  available(): Record<TransportKind, true | string>;
  /** Asks the user to pick a device (a browser chooser, or the native picker) and opens it. */
  open(kind: TransportKind): Promise<Transport>;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let timerWorker: Worker | null | undefined;
let timerSeq = 0;
const timerPending = new Map<number, () => void>();

function getTimerWorker(): Worker | null {
  if (timerWorker !== undefined) return timerWorker;
  if (typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
    timerWorker = null;
    return null;
  }
  try {
    const src = "self.onmessage=function(e){setTimeout(function(){self.postMessage(e.data[0])},e.data[1])};";
    const url = URL.createObjectURL(new Blob([src], { type: "application/javascript" }));
    const w = new Worker(url);
    URL.revokeObjectURL(url);
    w.onmessage = (e: MessageEvent<number>) => {
      const fn = timerPending.get(e.data);
      if (fn) {
        timerPending.delete(e.data);
        fn();
      }
    };
    timerWorker = w;
  } catch {
    timerWorker = null;
  }
  return timerWorker;
}

/** Timer that avoids Chrome's 1 s background-tab throttling by running `setTimeout` inside a dedicated Web Worker. */
export function bgSleep(ms: number): Promise<void> {
  const w = getTimerWorker();
  if (!w) return sleep(ms);
  const id = ++timerSeq;
  return new Promise<void>((resolve) => {
    timerPending.set(id, resolve);
    w.postMessage([id, ms]);
  });
}
