import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    // 素材画像はすべて data: URI として埋め込む（Artifact を1ファイルで公開するため）
    assetsInlineLimit: 1024 * 1024,
  },
});
