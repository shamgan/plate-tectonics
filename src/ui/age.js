// Age colours of the sea floor: the switch and the legend (outside the picture). Used by opening.html.
import { AGE_RAMP } from '../engine/ridge.js';

/** texts = { ageToggle, ageYoung, ageOld }. Returns the two hooks of startPage. */
export function ageControls(texts) {
  let button, legend, sim;
  const show = (on) => {
    sim.engine.u.uRidge.value.z = on ? 1 : 0; sim.engine.t = -1;            // draw this moment again
    button.setAttribute('aria-pressed', on); legend.toggleAttribute('data-off', !on);
  };
  return {
    extra({ sim: s, tools, panel, el, toggle }) {
      sim = s; button = toggle(texts.ageToggle, true, show); tools.prepend(button);
      const strip = el('i', { class: 'agebar' }); strip.style.background = `linear-gradient(to left, ${AGE_RAMP.join(', ')})`;                 // right to left, like the text
      legend = el('div', { class: 'agekey' }, el('b', {}, texts.ageToggle), el('span', {}, texts.ageYoung), strip, el('span', {}, texts.ageOld));
      panel.querySelector('.caption').after(legend); panel.querySelector('.foot p').after(panel.querySelector('.hint')); show(true);
    },
    onUI(o) { if ('age' in o) show(!!o.age); },
  };
}
