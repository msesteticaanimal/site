import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const assets = [
  ['css/palette.css', 'css/palette.min.css', 'css'],
  ['css/styles.css', 'css/styles.min.css', 'css'],
  ['css/agenda.css', 'css/agenda.min.css', 'css'],
  ['css/admin.css', 'css/admin.min.css', 'css'],
  ['js/main.js', 'js/main.min.js', 'js'],
  ['js/agenda.js', 'js/agenda.min.js', 'js'],
  ['js/admin.js', 'js/admin.min.js', 'js'],
  ['js/pow.js', 'js/pow.min.js', 'js'],
  ['js/privacidade.js', 'js/privacidade.min.js', 'js'],
];

for (const [source, output, loader] of assets) {
  const code = await readFile(join(root, source), 'utf8');
  const result = await transform(code, {
    loader,
    minify: true,
    legalComments: 'none',
    target: loader === 'js' ? 'es2019' : undefined,
  });
  await writeFile(join(root, output), result.code, 'utf8');
  console.log(`${source} -> ${output} (${result.code.length} bytes)`);
}
