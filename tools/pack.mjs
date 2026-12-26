// node tools/pack.mjs            builds everything, adds the films that exist, and writes release/geosim-site.zip (the contents of dist/)
// node tools/pack.mjs --source   also writes release/geosim-source.zip: the last committed state of the project, for editing texts and rebuilding
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), run = (cmd, args, cwd = ROOT) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] }), mb = async (f) => ((await stat(f)).size / 1e6).toFixed(1) + ' MB';
const list = (dir) => readdir(join(ROOT, dir)).catch(() => []);
await rm(join(ROOT, 'dist'), { recursive: true, force: true }); await mkdir(join(ROOT, 'dist'), { recursive: true }); await mkdir(join(ROOT, 'release'), { recursive: true });
// films made with tools/film.mjs; small test films stay out
for (const f of (await list('film')).filter((n) => n.endsWith('.mp4'))) {
  const height = +execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=height', '-of', 'csv=p=0', join(ROOT, 'film', f)], { encoding: 'utf8' });
  if (height < 1080) { console.log(`film/${f} is only ${height} lines high (a test), left out`); continue; }
  await mkdir(join(ROOT, 'dist/films'), { recursive: true }); await copyFile(join(ROOT, 'film', f), join(ROOT, 'dist/films', f));
}
run(process.execPath, ['tools/build.mjs']);
const zip = join(ROOT, 'release/geosim-site.zip'); await rm(zip, { force: true }); run('zip', ['-q', '-r', '-X', zip, '.'], join(ROOT, 'dist')); console.log('release/geosim-site.zip', await mb(zip));
if (process.argv.includes('--source')) { const src = join(ROOT, 'release/geosim-source.zip'); run('git', ['archive', '--format=zip', '-o', src, 'HEAD', '--', '.', ':!.superpowers']); console.log('release/geosim-source.zip', await mb(src)); }
