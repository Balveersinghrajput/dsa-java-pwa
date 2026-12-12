/**
 * "Now", on the server's clock. Phones and laptops can be seconds or minutes apart, and the
 * study timer is shared between them, so its start time must mean the same on every device.
 */
const KEY = "dsa-clock-offset";
let offset: number | null = null; // server time − this device's time (ms)

const read = () => {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    return 0; // server render or private mode
  }
};

export const serverNow = () => Date.now() + (offset ??= read());

/** Learns the difference from a server answer: `server` is its time, sent/received are ours. */
export function learnClock(server: unknown, sent: number, received: number) {
  if (typeof server !== "number" || !Number.isFinite(server)) return;
  const measured = server - (sent + received) / 2;
  // The answer spent up to half the round trip on the way: ignore differences smaller than that,
  // so a correct clock stays untouched and the timer never jitters.
  if (Math.abs(measured - (offset ??= read())) <= (received - sent) / 2 + 500) return;
  offset = Math.round(measured);
  try {
    localStorage.setItem(KEY, String(offset));
  } catch {
    /* private mode */
  }
}
