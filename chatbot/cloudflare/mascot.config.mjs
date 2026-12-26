import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
// รวม viewer กับ three.js เป็นไฟล์เดียวให้หน้าเว็บโหลด
export default {
  configFile: false, publicDir: false, resolve: { alias: [{ find: /^three\/addons\/(.*)$/, replacement: here('node_modules/three/examples/jsm/') + '$1' }, { find: /^three$/, replacement: here('node_modules/three/build/three.module.js') }] },
  build: { outDir: here('../mascot'), emptyOutDir: false, lib: { entry: here('../mascot/3d/viewer.mjs'), formats: ['iife'], name: 'QaMascotBundle', fileName: () => 'samphao-3d.js' } },
};
