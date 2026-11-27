// Bundles src/ into dist/app.js and copies web/ into dist/.
import { build } from 'esbuild';
import fs from 'node:fs';

fs.mkdirSync('dist', { recursive: true });
for (const f of fs.readdirSync('web')) fs.copyFileSync(`web/${f}`, `dist/${f}`);
await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', target: 'es2020', outfile: 'dist/app.js', legalComments: 'none' });
console.log('built dist/');
