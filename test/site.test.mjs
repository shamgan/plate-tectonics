import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { buildStatic, buildTexts, simulationPages } from '../tools/build.mjs';
import * as texts from '../src/texts.js';

const links = (html) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);

test('start page: a link to every simulation that exists and to no other, texts in the page itself, nothing loaded from outside', async () => {
  const pages = await simulationPages(), { html } = await buildStatic('index.html', [], false), to = links(html);
  assert.deepEqual([...new Set(to.map((l) => l.split('?')[0]))].sort(), pages); assert.ok(to.every((l) => /\?home$/.test(l)), 'every link knows the way back'); assert.ok(html.includes(texts.site.title) && html.includes(texts.convergence.question));
  assert.ok(!/<script[^>]|data-text=|src="(?!data:)|url\('(?!data:)/.test(html)); assert.equal((html.match(/<ul/g) || []).length, (html.match(/<\/ul>/g) || []).length); assert.match(html, /<html lang="he" dir="rtl">/);
});
test('start page: films appear only when they were made', async () => {
  const none = links((await buildStatic('index.html', [], false)).html), one = links((await buildStatic('index.html', ['mariana'], false)).html);
  assert.ok(!none.some((l) => l.startsWith('films/'))); assert.deepEqual(one.filter((l) => l.startsWith('films/')), ['films/mariana.mp4']);
});
test('error page leads home, guide is complete', async () => {
  assert.deepEqual(links((await buildStatic('404.html', [], false)).html), ['index.html']); const { html } = await buildStatic('guide.html', [], false); assert.ok(html.includes(texts.shared.creditsText)); assert.ok(!html.includes('data-text='));
});
test('llms.txt names exactly the pages that exist, licences are complete', async () => {
  const { llms: t, licences: l } = await buildTexts(false);
  assert.deepEqual([...t.matchAll(/^- \[.*\]\(([\w-]+\.html)\)/gm)].map((m) => m[1]).sort(), await simulationPages()); for (const s of ['SIL OPEN FONT LICENSE', 'CC BY 4.0', 'Godot Engine contributors', 'three.js authors']) assert.ok(l.toLowerCase().includes(s.toLowerCase()), s);
});
test('no square brackets in any visible text, and every page has its still picture', async () => {
  const walk = (o, path = '') => { for (const [k, v] of Object.entries(o)) if (typeof v === 'string') assert.ok(!/[[\]]/.test(v), path + k); else walk(v, path + k + '.'); }; walk(texts);
  for (const p of await simulationPages()) assert.ok(existsSync(new URL(`../assets/still/${p.replace('.html', '.jpg')}`, import.meta.url)), p);
});
