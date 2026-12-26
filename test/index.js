// Lets `node --test test/` work on Node 22 as well, where a folder argument is resolved like a module.
import { readdirSync } from 'node:fs';
for (const f of readdirSync(new URL('.', import.meta.url)).sort()) if (f.endsWith('.test.mjs')) await import('./' + f);
