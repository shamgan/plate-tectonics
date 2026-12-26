// The time plan of a film. Pure function, tested in test/film-time.test.mjs.
//
// A film rests on the first and on the last picture and runs through the simulation in between. The run follows the clock of the simulation,
// except that every caption stays long enough to be read: stages that would pass too fast get more time, the long ones give some of theirs.
const HOLD_START = 1.6, HOLD_END = 2.4, LEAST = 2.4;

/**
 * starts = moments 0..1 at which the stages begin (the first one is 0). Returns f(second) = {time, t, stage, since, share}:
 * t = moment of the simulation, stage = number of the stage, since = seconds since its caption appeared, share = 0..1 through the film.
 */
export function filmTime(starts, seconds) {
  const n = starts.length, run = seconds - HOLD_START - HOLD_END, share = starts.map((t, i) => (i + 1 < n ? starts[i + 1] : 1) - t), hold = (i) => (i === 0 ? HOLD_START : 0) + (i === n - 1 ? HOLD_END : 0);
  const least = Math.min(LEAST, seconds / n), length = share.map((s) => s * run), fixed = new Array(n).fill(false);
  for (let again = true; again;) {                                           // give every stage its least time, share the rest in proportion
    again = false; const need = length.map((_, i) => Math.max(least - hold(i), 0.3));
    for (let i = 0; i < n; i++) if (!fixed[i] && length[i] < need[i] - 1e-9) { fixed[i] = true; length[i] = need[i]; again = true; }
    const left = run - length.reduce((a, l, i) => a + (fixed[i] ? l : 0), 0), sum = share.reduce((a, s, i) => a + (fixed[i] ? 0 : s), 0);
    if (sum > 0) for (let i = 0; i < n; i++) if (!fixed[i]) length[i] = (share[i] / sum) * left;
  }
  const S = [HOLD_START], T = [0]; for (let i = 0; i < n; i++) { S.push(S[i] + length[i]); T.push(i + 1 < n ? starts[i + 1] : 1); }
  // smooth monotone curve through these points (Fritsch-Carlson): the clock never jumps, never runs back, and starts and stops gently
  const d = length.map((l, i) => (T[i + 1] - T[i]) / l), m = [0]; for (let i = 1; i < n; i++) { const a = d[i - 1], b = d[i], w1 = 2 * length[i] + length[i - 1], w2 = length[i] + 2 * length[i - 1]; m.push(a > 0 && b > 0 ? (w1 + w2) / (w1 / a + w2 / b) : 0); } m.push(0);
  const at = (s) => {
    if (s <= S[0]) return 0; if (s >= S[n]) return 1; let i = 0; while (s > S[i + 1]) i++;
    const h = S[i + 1] - S[i], k = (s - S[i]) / h, k2 = k * k, k3 = k2 * k; return (2 * k3 - 3 * k2 + 1) * T[i] + (k3 - 2 * k2 + k) * h * m[i] + (-2 * k3 + 3 * k2) * T[i + 1] + (k3 - k2) * h * m[i + 1];
  };
  return (time) => { const s = Math.min(Math.max(time, 0), seconds); let stage = 0; while (stage + 1 < n && s >= S[stage + 1]) stage++; return { time: s, t: Math.min(Math.max(at(s), 0), 1), stage, since: s - (stage ? S[stage] : 0), share: s / seconds }; };
}
