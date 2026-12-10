// 断潮 · 单文件构建：把 css/ 与 js/ 打包回可独立打开的 game.html。
// 用法：npm install && npm run build
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => readFile(path.join(here, p), 'utf8');

const result = await build({
  entryPoints: [path.join(here, 'js/main.js')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: true,
  legalComments: 'none',
  write: false,
  charset: 'utf8',
  logLevel: 'info',
});
const js = result.outputFiles[0].text;

const html = await read('index.html');
const css = (await Promise.all(['css/base.css', 'css/hud.css', 'css/menu.css'].map(read))).join('\n');
const inlined = html
  .replace(/\s*<link rel="stylesheet" href="css\/[^"]+">/g, '')
  .replace('</head>', () => `<style>\n${css}\n</style>\n</head>`)
  .replace(/\s*<script type="module" src="js\/main.js"><\/script>/, () => `\n<script>\n${js}\n</script>`);
await writeFile(path.join(here, 'game.html'), inlined);
console.log(`game.html built (${(Buffer.byteLength(inlined) / 1024).toFixed(0)} KB)`);
