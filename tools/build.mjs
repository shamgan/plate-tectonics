// node tools/build.mjs [page ...]   without names: everything, also index.html, 404.html, guide.html, llms.txt and LICENSES.txt
// Simulation pages: writes dist/<page>.html: ONE self-contained file per page that needs no network and works from file://
// and inside a sandboxed frame. Everything is inlined: modules, three.js, styles, font, textures, relief maps. The code stays readable.
//
// Modules are joined without a bundler. Every module becomes one function that returns its exports, in the order in which they need each other.
// So the modules must use the plain forms only: import/export statements that start at the beginning of a line, named exports, no import cycles,
// no import() and no import.meta, one name per exported declaration. The build stops with a message when it meets anything else, and also when a
// module asks for a name that the other module does not export: joined code would silently get `undefined` instead of an error.
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), LIMIT = 12e6;
const TYPE = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.bin': 'application/octet-stream' };
const dataURI = async (file) => `data:${TYPE[extname(file)]};base64,${(await readFile(file)).toString('base64')}`;
const names = (list) => list.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [a, b] = s.split(/\s+as\s+/); return [a, b || a]; });

const IMPORT = /^import\s+(?:\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm;
const REEXPORT = /^export\s+(?:\*|\{([^}]*)\})\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm;
const EXPORT_LIST = /^export\s+\{([^}]*)\};?[ \t]*$/gm;
const EXPORT_DECL = /^export\s+(?=(?:async\s+)?(?:function\*?|class|const|let)\s+([A-Za-z_$][\w$]*))/gm;

/**
 * Names after the first one in `const a = 1, b = 2;`. at = place of the first name. Walks over strings, templates, comments, patterns and brackets.
 */
export function moreNames(text, at) {
  const found = []; let depth = 0, before = '';
  for (let i = at; i < text.length; i++) {
    const c = text[i], two = text.slice(i, i + 2);
    if (two === '//') { i = text.indexOf('\n', i); if (i < 0) break; i--; continue; }
    if (two === '/*') { i = text.indexOf('*/', i) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') { for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++; else if (c === '`' && text.slice(i, i + 2) === '${') { let d = 1; for (i += 2; d; i++) d += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0; i--; } before = c; continue; }
    if (c === '/' && /[(,=:[!&|?{};+\-*%<>~^]|^$/.test(before)) { let set = false; for (i++; set || text[i] !== '/'; i++) { if (text[i] === '\\') i++; else if (text[i] === '[') set = true; else if (text[i] === ']') set = false; } before = '/'; continue; }
    if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) { if (--depth < 0) break; }
    else if (!depth && c === ';') break;
    else if (!depth && c === ',') { const m = text.slice(i + 1).match(/^(?:\s|\/\/.*\n|\/\*[\s\S]*?\*\/)*([A-Za-z_$][\w$]*)/); if (m) found.push(m[1]); }
    else if (!depth && c === '\n' && !/^\s*(?:[.,?:+*/%&|=)\]}-]|=>)/.test(text.slice(i)) && !/[=,(+*/%&|?:-]/.test(before)) break;                 // the statement ends without a semicolon
    if (!/\s/.test(c)) before = c;
  }
  return found;
}

/** Every name a module offers, also those it passes on with `export *`. */
const offered = (mod, seen) => new Set([...mod.exports.map(([k]) => k), ...mod.spread.flatMap((id) => [...offered([...seen.values()].find((m) => m.id === id), seen)])]);

/** Reads a module and everything it imports. Fills order with the modules, the needed ones first. */
export async function load(file, source, order, seen, stack = []) {
  if (stack.includes(file)) throw new Error('Import cycle: ' + [...stack, file].map((f) => relative(ROOT, f)).join(' -> '));
  if (seen.has(file)) return seen.get(file);
  const mod = { file, id: 'm' + seen.size, exports: [], spread: [] }; seen.set(file, mod);
  const text = source ?? await readFile(file, 'utf8'), need = (spec) => { if (!spec.startsWith('.')) throw new Error(`${file}: cannot inline "${spec}"`); return resolve(dirname(file), spec); };
  const links = [...text.matchAll(IMPORT)].map((m) => m[3]).concat([...text.matchAll(REEXPORT)].map((m) => m[2]));
  for (const l of links) await load(need(l), undefined, order, seen, [...stack, file]);
  const at = (spec) => seen.get(need(spec)).id, here = relative(ROOT, file);
  for (const m of text.matchAll(/^export\s+(?:const|let)\s+(?=[A-Za-z_$])/gm)) { const more = moreNames(text, m.index + m[0].length); if (more.length) throw new Error(`${here}: "${text.slice(m.index).split('\n')[0].slice(0, 90)}" declares several names (also ${more.join(', ')}). Write one export per line.`); }
  const check = (spec, wanted) => { const has = offered(seen.get(need(spec)), seen); for (const n of wanted) if (!has.has(n)) throw new Error(`${here}: ${relative(ROOT, need(spec))} does not export "${n}"`); };
  for (const [, all, list, spec] of text.matchAll(IMPORT)) check(spec, all ? [...text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').matchAll(new RegExp(`(?<![\\w$.'"\`/])${all}\\.([A-Za-z_$][\\w$]*)`, 'g'))].map((m) => m[1]) : names(list).map(([a]) => a));
  for (const [, list, spec] of text.matchAll(REEXPORT)) if (list !== undefined) check(spec, names(list).map(([a]) => a));
  let code = text
    .replace(IMPORT, (_, all, list, spec) => (all ? `const ${all} = ${at(spec)};` : `const { ${names(list).map(([a, b]) => (a === b ? a : `${a}: ${b}`)).join(', ')} } = ${at(spec)};`))
    .replace(REEXPORT, (_, list, spec) => { if (list === undefined) mod.spread.push(at(spec)); else for (const [a, b] of names(list)) mod.exports.push([b, `${at(spec)}.${a}`]); return ''; })
    .replace(EXPORT_LIST, (_, list) => { for (const [a, b] of names(list)) mod.exports.push([b, a]); return ''; })
    .replace(EXPORT_DECL, (_, name) => { mod.exports.push([name, name]); return ''; });
  const bad = code.match(/^(?:import|export)\b.*$|\bimport\.meta\b|\bimport\(/m); if (bad) throw new Error(`${relative(ROOT, file)}: the build does not know this form: ${bad[0].slice(0, 120)}`);
  mod.code = code; mod.source = text; order.push(mod); return mod;
}

/** Pictures and data the page needs: paths written in its modules, the photo tiles, and the relief maps named by its scenes. */
async function assetsOf(modules) {
  const own = modules.filter((m) => !m.file.includes('/lib/')).map((m) => m.source).join('\n'), found = new Set();
  const { MATERIALS, reliefFiles } = await import('../src/engine/materials.js');
  if (/MATERIALS/.test(own)) for (const m of MATERIALS) { found.add(m.color); found.add(m.normal); }
  for (const m of own.matchAll(/\bmap:\s*'(\w+)'/g)) for (const f of Object.values(reliefFiles(m[1]))) found.add(f);
  for (const m of own.matchAll(/['"](assets\/[\w./-]+\.(?:webp|jpg|png|json|bin))['"]/g)) found.add(m[1]);
  const out = {}; for (const f of [...found].sort()) out[f] = await dataURI(join(ROOT, f)); return out;
}

async function css(file) {
  let text = await readFile(file, 'utf8');
  for (const m of text.matchAll(/url\('([^')]+)'\)/g)) if (!m[1].startsWith('data:')) text = text.replace(m[0], `url('${await dataURI(resolve(dirname(file), m[1]))}')`);
  return text;
}

/** Modules in the order they need each other -> one plain script. The entry module comes last and is not wrapped. */
const joined = (order, entry, title) => order.map((m) => {
  const out = [...m.spread.map((s) => '...' + s), ...m.exports.map(([k, v]) => (k === v ? k : `${k}: ${v}`))];
  return m.file === entry ? `// ---- ${title}\n${m.code}` : `// ---- ${relative(ROOT, m.file)}\nconst ${m.id} = (() => {\n${m.code}\nreturn { ${out.join(', ')} };\n})();`;
}).join('\n\n');

/** Modules that run in a worker (src/engine/background.js): their paths are written in the page's modules as 'src/...-worker.js'. Each becomes a text the page can start. */
async function workersOf(modules) {
  const found = new Set(modules.flatMap((m) => [...m.source.matchAll(/['"](src\/[\w./-]+-worker\.js)['"]/g)].map((q) => q[1]))), out = {};
  for (const f of found) { const order = [], file = join(ROOT, f); await load(file, undefined, order, new Map()); out[f] = `(() => {\n'use strict';\n${joined(order, file, f)}\n})();`; }
  return out;
}

export async function buildPage(name) {
  let html = await readFile(join(ROOT, name), 'utf8'); const script = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  if (!script) return null;
  const order = [], entry = join(ROOT, name + '.js'); await load(entry, script[1], order, new Map());
  const body = joined(order, entry, name), workers = await workersOf(order);
  const safe = (js) => js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--'), assets = JSON.stringify(await assetsOf(order), null, 0).replace(/","/g, '",\n"');
  for (const m of html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)) { const text = await css(join(ROOT, m[1])); html = html.replace(m[0], () => `<style>\n${text}</style>`); }
  html = html.replace(/^<!doctype html>/i, '<!DOCTYPE html>').replace('<head>', '<head>\n<!-- Contains three.js (MIT), the font Assistant (SIL OFL 1.1) and rock and ground textures made from photos by ambientCG (CC0),\n     Babylon.js Assets (CC BY 4.0, creativecommons.org/licenses/by/4.0, modified) and Godot demo projects (MIT). Full texts: LICENSES.txt -->');
  html = html.replace(script[0], () => `<script>window.__ASSETS = ${assets};${Object.keys(workers).length ? `\nwindow.__WORKERS = ${safe(JSON.stringify(workers))};` : ''}</script>\n<script>\n(() => {\n'use strict';\n${safe(body)}\n})();\n</script>`);
  for (const [what, ok] of [['<!DOCTYPE html> first', html.startsWith('<!DOCTYPE html>')], ['lang="he" dir="rtl"', /<html lang="he" dir="rtl">/.test(html)], ['a Hebrew title', /<title>[^<]*[\u05d0-\u05ea][^<]*<\/title>/.test(html)], ['no outside files', !/<(?:script|link|img)[^>]+(?:src|href)=["'](?!data:|#)/.test(html.replace(/<script>[\s\S]*?<\/script>/g, ''))], ['under 12 MB', Buffer.byteLength(html) < LIMIT]])
    if (!ok) throw new Error(`${name}: check failed: ${what}`);
  await mkdir(join(ROOT, 'dist'), { recursive: true }); await writeFile(join(ROOT, 'dist', name), html);
  return { name, bytes: Buffer.byteLength(html), modules: order.length };
}

/** Simulation pages that exist in the project folder. */
export async function simulationPages() {
  const out = []; for (const f of (await readdir(ROOT)).filter((n) => n.endsWith('.html')).sort()) if (/\bstartPage\(/.test(await readFile(join(ROOT, f), 'utf8'))) out.push(f);
  return out;
}

/** Removes every element with the given data attribute for which keep(value) is false. Elements of the same kind may be nested. */
function prune(html, attr, keep) {
  const open = new RegExp(`[ \\t]*<(\\w+)[^>]*\\sdata-${attr}(?=[\\s=>])(?:="([^"]*)")?[^>]*>`, 'g'); let m;
  while ((m = open.exec(html))) {
    if (keep(m[2])) continue;
    const tag = new RegExp(`<(/?)${m[1]}\\b[^>]*>`, 'g'); tag.lastIndex = m.index; let depth = 0, e;
    while ((e = tag.exec(html))) { depth += e[1] ? -1 : 1; if (!depth) break; }
    if (!e) throw new Error(`data-${attr}: no closing tag`);
    html = html.slice(0, m.index) + html.slice(tag.lastIndex).replace(/^\n/, ''); open.lastIndex = m.index;
  }
  return html;
}

/** Pages without a simulation: texts filled in, links to missing pages, cases and films left out, everything inlined. */
export async function buildStatic(name, films = [], write = true) {
  const { textAt } = await import('../src/ui/site.js'), pages = await simulationPages(), cases = new Set();
  for (const p of pages) for (const m of (await readFile(join(ROOT, p), 'utf8')).matchAll(/id:\s*'(\w+)'[^}]*?create:\s*(\w+)/g)) if (m[2] !== 'null') cases.add(m[1]);
  let html = await readFile(join(ROOT, name), 'utf8');
  html = prune(html, 'page', (v) => pages.includes(v)); html = prune(html, 'case', (v) => cases.has(v)); html = prune(html, 'film', (v) => films.includes(v)); html = prune(html, 'films', () => films.length > 0);
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  html = html.replace(/<(\w+)([^>]*?)\sdata-text="([^"]+)"([^>]*)>[^<]*<\/\1>/g, (_, tag, a, path, b) => { const t = textAt(path); if (!t) throw new Error(`${name}: no text ${path} in src/texts.js`); return `<${tag}${a}${b}>${esc(t)}</${tag}>`; });
  html = html.replace(/<script type="module" src="src\/ui\/site\.js"><\/script>\n?/, '');
  for (const m of [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)]) { const text = await css(join(ROOT, m[1])); html = html.replace(m[0], () => `<style>\n${text}</style>`); }
  for (const m of [...html.matchAll(/ src="(assets\/[^"]+)"/g)]) { const f = join(ROOT, m[1]); if (!existsSync(f)) throw new Error(`${name}: ${m[1]} is missing`); const uri = await dataURI(f); html = html.replace(m[0], () => ` src="${uri}"`); }
  if (/\sdata-text=|\ssrc="(?!data:)/.test(html)) throw new Error(`${name}: something was not filled in`);
  if (write) { await mkdir(join(ROOT, 'dist'), { recursive: true }); await writeFile(join(ROOT, 'dist', name), html); }
  return { name, bytes: Buffer.byteLength(html), html };
}

/** llms.txt without the pages that do not exist yet, and one file with all licences. */
export async function buildTexts(write = true) {
  const pages = await simulationPages(), read = (f) => readFile(join(ROOT, f), 'utf8');
  const llms = (await read('llms.txt')).split('\n').filter((l) => { const m = l.match(/^- \[.*\]\(([\w-]+\.html)\)/); return !m || pages.includes(m[1]); }).join('\n');
  const parts = ['assets/CREDITS.md', 'assets/LICENSE-godot-demo-projects.md', 'lib/THREE-LICENSE', 'src/ui/fonts/OFL.txt'], line = '='.repeat(100);
  const licences = (await Promise.all(parts.map(async (f) => `${line}\n${f.split('/').pop()}\n${line}\n\n${(await read(f)).trim()}\n`))).join('\n\n');
  if (write) { await writeFile(join(ROOT, 'dist/llms.txt'), llms); await writeFile(join(ROOT, 'dist/LICENSES.txt'), licences); }
  return { llms, licences };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const asked = process.argv.slice(2).map((p) => (p.endsWith('.html') ? p : p + '.html')), all = await simulationPages(), show = (r) => console.log(`dist/${r.name}  ${(r.bytes / 1e6).toFixed(2)} MB${r.modules ? `, ${r.modules} modules` : ''}`);
  for (const p of asked.length ? asked : all) { await stat(join(ROOT, p)); show(await (all.includes(p) ? buildPage(p) : buildStatic(p))); }
  if (!asked.length) {
    const dir = join(ROOT, 'dist/films'), films = existsSync(dir) ? (await readdir(dir)).filter((f) => f.endsWith('.mp4')).map((f) => f.slice(0, -4)) : [];
    for (const p of ['index.html', '404.html', 'guide.html']) if (existsSync(join(ROOT, p))) show(await buildStatic(p, films));
    await buildTexts(); console.log('dist/llms.txt, dist/LICENSES.txt');
  }
}
