// ビルド結果の JS・CSS を埋め込んだ1枚の HTML にまとめる。Artifact として公開するときに使う。  npm run artifact
//   node scripts/inline.mjs          dist/index.html        → artifact/index.html（ゲーム）
//   node scripts/inline.mjs editor   dist-editor/editor.html → artifact/editor.html（ストーリーエディター）
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const editor = process.argv[2] === 'editor';
const dist = editor ? 'dist-editor' : 'dist';
const page = editor ? 'editor.html' : 'index.html';
let html = readFileSync(join(dist, page), 'utf8');

html = html.replace(/<link rel="stylesheet"[^>]*href="\.?\/?([^"]+\.css)"[^>]*>/g, (_, href) =>
  `<style>\n${readFileSync(join(dist, href), 'utf8')}\n</style>`);

html = html.replace(/<script type="module"[^>]*src="\.?\/?([^"]+\.js)"[^>]*><\/script>/g, (_, src) => {
  const js = readFileSync(join(dist, src), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<script type="module">\n${js}\n</script>`;
});

if (/src="\.?\/?assets\/|href="\.?\/?assets\//.test(html)) throw new Error('埋め込めなかったアセット参照が残っています');
mkdirSync('artifact', { recursive: true });
writeFileSync(join('artifact', page), html);
console.log(`artifact/${page} (${(html.length / 1024).toFixed(1)} KB)`);
