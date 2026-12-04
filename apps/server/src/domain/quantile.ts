// Nearest-rank quantile (same method as the p90 of dora.ts). q in (0, 1]; null when there are no samples.
export function quantile(xs: number[], q: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * q) - 1))]!;
}
