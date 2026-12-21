// The progress bars' time left: the rate since this run's first progress, in whole seconds. A new run (the total
// changed, or the count went back) starts over; nothing is shown for the first 2 s or before any progress.
export class Eta {
  private t0 = 0;
  private d0 = 0;
  private total = -1;
  private last = -1;
  private samples: [number, number][] = [];

  reset() {
    this.t0 = 0;
    this.d0 = 0;
    this.total = -1;
    this.last = -1;
    this.samples = [];
  }

  /** Seconds left, or null while there's too little to judge (or it's done). */
  left(done: number, total: number, now = performance.now()): number | null {
    if (total !== this.total || done < this.last) {
      this.total = total;
      this.t0 = now;
      this.d0 = done;
    }
    this.last = done;
    const did = done - this.d0;
    const secs = (now - this.t0) / 1000;
    if (total <= 0 || did <= 0 || secs < 2 || done >= total) return null;
    return Math.ceil(((total - done) * secs) / did);
  }

  /** Rolling transfer speed in bytes/sec over the last ~5 s, or null before enough data. */
  speed(bytes: number, now = performance.now()): number | null {
    if (bytes <= 0) return null;
    const prev = this.samples[this.samples.length - 1];
    if (!prev || bytes < prev[1]) {
      this.samples = [[now, bytes]];
      return null;
    }
    if (bytes > prev[1]) {
      this.samples.push([now, bytes]);
    }
    while (this.samples.length > 2 && now - this.samples[0][0] > 5000) {
      this.samples.shift();
    }
    const [tStart, bStart] = this.samples[0];
    const [tEnd, bEnd] = this.samples[this.samples.length - 1];
    if (now - tEnd > 8000) return null;
    const dt = (tEnd - tStart) / 1000;
    if (dt < 0.5 || bEnd <= bStart) return null;
    return (bEnd - bStart) / dt;
  }

  /** Whole seconds elapsed since this run started, or null before any progress. */
  elapsed(now = performance.now()): number | null {
    if (this.t0 <= 0) return null;
    return Math.max(0, Math.floor((now - this.t0) / 1000));
  }
}

/** "· 4.2 KB/s" / "· 850 B/s", or nothing. */
export const speedText = (bps: number | null) => {
  if (bps === null || !Number.isFinite(bps) || bps <= 0) return "";
  return bps >= 1024 ? ` · ${(bps / 1024).toFixed(1)} KB/s` : ` · ${Math.round(bps)} B/s`;
};

/** "· 42 s left", or nothing. */
export const etaText = (s: number | null) => (s === null ? "" : ` · ${s} s left`);

/** "· 1m 23s elapsed" / "· 42 s elapsed", or nothing. */
export const elapsedText = (s: number | null) => {
  if (s === null) return "";
  if (s < 60) return ` · ${s} s elapsed`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return ` · ${m}m ${rem}s elapsed`;
};
