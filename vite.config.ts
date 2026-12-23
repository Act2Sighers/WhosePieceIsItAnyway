import { defineConfig } from 'vite';

// WPIIA_PAGE=editor でストーリーエディター（editor.html）を dist-editor/ にビルドする。
// それぞれ1つのページだけをビルドして、Artifact 用に1ファイルへまとめる（scripts/inline.mjs）。
const editor = process.env.WPIIA_PAGE === 'editor';

export default defineConfig({
  base: './',
  build: {
    // 素材画像はすべて data: URI として埋め込む（Artifact を1ファイルで公開するため）
    assetsInlineLimit: 1024 * 1024,
    outDir: editor ? 'dist-editor' : 'dist',
    rollupOptions: { input: editor ? 'editor.html' : 'index.html' },
  },
});
