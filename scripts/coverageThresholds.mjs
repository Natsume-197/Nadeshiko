// Vitest calls this with the measured percentage and the threshold already in
// the config. The returned number is one point under the measured integer, and
// it is never lower than the threshold already committed. Vitest only calls it
// when the measurement is above the current threshold, and only writes the file
// when that happens. CI sets `autoUpdate` to false, so a pull request run cannot
// rewrite the config or lower a gate.
export function ratchetCoverageThreshold(measured, previous = 0) {
  const cushioned = Math.max(0, Math.floor(measured) - 1);
  if (!Number.isFinite(previous)) return cushioned;
  return Math.max(previous, cushioned);
}
