// A sentence that appears beside the picture from a certain moment on (the safety text of tsunami.html). It shares its place with the hint about the
// mouse: both lie in one box that is as high as the higher of the two, so nothing jumps when they change.
export function noticeSlot(text, from) {
  let slot, live, on = null;
  return {
    extra({ panel, el }) {
      const sign = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS(sign.namespaceURI, 'path'); sign.setAttribute('viewBox', '0 0 24 24'); sign.setAttribute('aria-hidden', 'true');
      path.setAttribute('d', 'M12 2 1 21h22zM11 9h2v6h-2zM11 17h2v2h-2z'); path.setAttribute('fill-rule', 'evenodd'); sign.append(path);
      // what is seen, and the same words in a live region, which screen readers speak at the moment they are put in
      const hint = panel.querySelector('.hint'), seen = el('p', { class: 'safety', 'aria-hidden': true }, sign, el('span', {}, text)); live = el('p', { class: 'spoken', role: 'status', 'aria-live': 'polite' });
      slot = el('div', { class: 'notice' }); hint.replaceWith(slot); slot.append(hint, seen, live);
      const caption = panel.querySelector('.caption'), say = el('div', { class: 'say' }); caption.replaceWith(say); say.append(caption, slot);                     // together they stay in sight on a phone held sideways
    },
    onTime(t) {
      const now = t >= from - 1e-6; if (now === on || !slot) return; on = now; slot.toggleAttribute('data-on', now); live.textContent = now ? text : '';
    },
  };
}
