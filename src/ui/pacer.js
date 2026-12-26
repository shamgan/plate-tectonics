// Decides how much detail to draw. Pure logic, no page: feed it the time between frames, it answers with the step of the quality ladder.
//
// A slow frame rate has two possible reasons: the picture is too heavy, or the screen itself is limited (battery saving, 30 Hz). Less detail helps only
// in the first case. So after every step down the pacer checks whether it helped; if not, it goes back and learns that this is the screen's own pace.
// Steps that were given up are tried again after a while, each time with a longer pause.
export class Pacer {
  /** steps = number of steps, goal = longest acceptable mean frame time in ms (25 for a computer, 40 for a phone) */
  constructor({ steps, goal }) { this.last = steps - 1; this.goal = goal; this.step = 0; this.avg = 0; this.time = 0; this.pace = 0; this.trial = null; this.retry = new Array(steps).fill(8000); this.waitUntil = new Array(steps).fill(0); this.calm = 0; this.settle = 0; }
  /** ms = time since the previous frame. Returns the step to use from now on. */
  frame(ms) {
    if (ms > 2000) return this.step;                                         // the page was hidden or the machine slept
    this.time += ms; this.avg = this.avg ? this.avg + (ms - this.avg) * Math.min(0.08 + ms / 1500, 0.4) : ms;
    if (this.settle > 0) { this.settle -= ms; if (this.settle > 0) return this.step; this.judge(); return this.step; }
    const limit = Math.max(this.goal, this.pace * 1.2);
    if (this.avg > limit) {
      this.slow = (this.slow || 0) + ms; this.calm = 0;
      if (this.slow > 900 && this.step < this.last) this.change(this.step + 1, 'down');
    } else {
      this.slow = 0; this.calm += ms;
      if (this.calm > 5000 && this.step > 0 && this.time > this.waitUntil[this.step - 1]) this.change(this.step - 1, 'up');
    }
    return this.step;
  }
  change(to, why, first = { from: this.step, before: this.avg }) { this.trial = { ...first, why }; this.step = to; this.settle = 1400; this.slow = this.calm = 0; }
  judge() {
    const { from, why, before } = this.trial, limit = Math.max(this.goal, this.pace * 1.2); this.trial = null;
    if (why === 'down' && this.avg > before * 0.9 && before < 60) {
      // no gain yet. Screens show frames only at fixed moments, so one step may be too small to notice: go on up to three steps before judging.
      if (this.step - from < 3 && this.step < this.last) this.change(this.step + 1, 'down', { from, before });
      else { this.pace = Math.min(this.avg, before); this.step = from; }      // it is the pace of the screen
    }
    if (why === 'up' && this.avg > limit) { this.waitUntil[this.step] = this.time + this.retry[this.step]; this.retry[this.step] *= 2; this.step = from; }
  }
}
