// Bound concurrent renders, not requests per IP: distributed floods can stay below every per-IP budget
// while exhausting SSR capacity. Bulk crawlers share a smaller sub-cap inside `max` so crawler bursts
// never starve human readers of SSR slots.
export type AdmissionLane = 'priority' | 'bot';

export interface AdmissionGate {
  readonly max: number;
  readonly botMax: number;

  inFlight(): number;
  botInFlight(): number;
  // Release is idempotent: middleware listens to both finish and close, including aborted responses.
  tryAcquire(lane?: AdmissionLane): (() => void) | null;
}

export function resolveBotAdmissionCap(max: number, configuredBotMax?: number): number {
  const defaultBotMax = Math.max(1, Math.min(3, Math.floor(max / 2)));
  if (configuredBotMax === undefined) return Math.min(defaultBotMax, max);
  return Math.max(1, Math.min(configuredBotMax, max));
}

export function createAdmissionGate(max: number, botMax: number = max): AdmissionGate {
  if (!Number.isInteger(max) || max < 1) {
    throw new RangeError(`An admission gate needs a positive whole number of slots, got ${max}`);
  }
  if (!Number.isInteger(botMax) || botMax < 1 || botMax > max) {
    throw new RangeError(`An admission gate bot cap must be a whole number in [1, ${max}], got ${botMax}`);
  }

  let inFlight = 0;
  let botsInFlight = 0;

  return {
    max,
    botMax,
    inFlight: () => inFlight,
    botInFlight: () => botsInFlight,
    tryAcquire(lane: AdmissionLane = 'priority') {
      if (inFlight >= max) return null;
      if (lane === 'bot' && botsInFlight >= botMax) return null;
      inFlight += 1;
      if (lane === 'bot') botsInFlight += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        inFlight -= 1;
        if (lane === 'bot') botsInFlight -= 1;
      };
    },
  };
}
