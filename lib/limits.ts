/** Per-IP sliding-window limiter. Best effort on serverless (per instance), which is enough to blunt casual abuse. */
export function createLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string, now = Date.now()): boolean => {
    const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    arr.push(now);
    hits.set(key, arr);
    if (hits.size > 5000) for (const k of hits.keys()) if (!(hits.get(k) ?? []).some((t) => now - t < windowMs)) hits.delete(k);
    return arr.length > max;
  };
}

/** Configurable daily cap on paid / quota-limited AI calls. */
export function createQuota(capEnv: string | undefined, fallbackCap = 150) {
  let day = "";
  let used = 0;
  const cap = Math.max(0, parseInt(capEnv ?? "", 10) || fallbackCap);
  return {
    take(now = new Date()): boolean {
      const d = now.toISOString().slice(0, 10);
      if (d !== day) { day = d; used = 0; }
      if (used >= cap) return false;
      used++;
      return true;
    },
    get remaining() { return Math.max(0, cap - used); },
    cap,
  };
}
