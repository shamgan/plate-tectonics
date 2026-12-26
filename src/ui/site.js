// Fills data-text="part.key" elements of the start page and the error page from src/texts.js. Only used during development:
// tools/build.mjs writes the same texts into the pages, so the finished pages need no script.
import * as texts from '../texts.js';
export const textAt = (path) => path.split('.').reduce((o, k) => o && o[k], texts);
if (typeof document !== 'undefined') for (const e of document.querySelectorAll('[data-text]')) e.textContent = textAt(e.dataset.text) ?? `? ${e.dataset.text}`;
