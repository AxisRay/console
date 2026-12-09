// Screen Wake Lock guard for long Bluetooth OTA transfers: keeps the display awake so mobile/desktop browsers
// don't suspend Web Bluetooth mid-transfer. Re-acquires automatically on visibilitychange.

type WakeLockSentinelLike = {
  released: boolean;
  release(): Promise<void>;
};

type WakeLockLike = {
  request(type: "screen"): Promise<WakeLockSentinelLike>;
};

const wakeLockApi = (): WakeLockLike | undefined =>
  typeof navigator !== "undefined" ? (navigator as unknown as { wakeLock?: WakeLockLike }).wakeLock : undefined;

export const wakeLockSupported = (): boolean => !!wakeLockApi();

export class WakeLockGuard {
  private sentinel: WakeLockSentinelLike | null = null;
  private active = false;
  private onVisibility = () => {
    if (this.active && typeof document !== "undefined" && document.visibilityState === "visible") {
      void this.request();
    }
  };

  async acquire(): Promise<boolean> {
    this.active = true;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibility);
    }
    return this.request();
  }

  private async request(): Promise<boolean> {
    const api = wakeLockApi();
    if (!api) return false;
    try {
      this.sentinel = await api.request("screen");
      return true;
    } catch {
      return false;
    }
  }

  async release(): Promise<void> {
    this.active = false;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    if (this.sentinel && !this.sentinel.released) {
      try {
        await this.sentinel.release();
      } catch {
        /* already released */
      }
    }
    this.sentinel = null;
  }
}
