// Run from the repo root. A single offline file with the original app assets.
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const images = {};
const faces = {
  name: 'practice-images',
  enforce: 'pre',
  transform(source, id) {
    if (!/\/assets\/hossii(Idle|Faces|Presets)\.ts$/.test(id)) return;
    const dir = id.endsWith('Faces.ts') ? 'emotion' : 'idle';
    return source.replace(/`\$\{(?:BASE_PATH|IDLE_BASE)\}\/([\w]+\.png)`/g, (_, file) => {
      const path = dir + '/' + file;
      images[path] ??= 'data:image/png;base64,' + readFileSync('public/hossii/' + path).toString('base64');
      return 'window.practiceImages[' + JSON.stringify(path) + ']';
    });
  },
};

async function bundle(input) {
  const result = await build({
    configFile:false, publicDir:false, envDir:false, envPrefix:'TRIAL_PUBLIC_',
    plugins:[faces,react()], logLevel:'error',
    build:{write:false, cssCodeSplit:false, target:'es2020',
      rollupOptions:{ input, output:{format:'iife', inlineDynamicImports:true} }},
  });
  const js = result.output.find(item=>item.type==='chunk').code;
  const css = result.output.find(item=>item.fileName.endsWith('.css'))?.source;
  return {js,css};
}

const guest = await bundle('trial/practiceGuest.tsx');
const practice = await bundle('trial/practice.ts');
if (!guest.css || Object.keys(images).length !== 11) throw new Error('確認が必要な画像または CSS があります');
const parts = { IMAGES:JSON.stringify(images), CSS:guest.css, GUEST:guest.js, PRACTICE:practice.js };
const html = readFileSync('trial/practice.html','utf8')
  .replace(/<!--([A-Z]+)-->/g, (_,key) => parts[key].replace(/<\/script/gi,'<\\/script'));
mkdirSync('dist-practice',{recursive:true});
writeFileSync('dist-practice/Hossii_ふたりで今日の発見.html',html);
console.log('Hossii practice', Buffer.byteLength(html), 'bytes');
