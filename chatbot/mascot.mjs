/**
 * น้องสำเภา มาสคอตของผู้ช่วยตอบคำถาม (เจ้าของโครงการเลือก 26 ธ.ค. 2569) · วิธีสร้างไฟล์ 3D อยู่ใน mascot/3d/
 *   node chatbot/mascot.mjs   เตรียมไฟล์ให้ Cloudflare ส่ง (chatbot/cloudflare/public/) ทำให้เองก่อน deploy
 */
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** hello, face = ภาพนิ่ง (ใช้ระหว่างโหลด หรือเมื่อเล่น 3D ไม่ได้) · viewer, model = ตัวเล่นและไฟล์ 3D */
export const MASCOT = { hello: '/mascot/samphao-hello.webp', face: '/mascot/samphao-face.webp', viewer: '/mascot/samphao-3d.js', model: '/mascot/samphao.glb' };
const TYPES = { webp: 'image/webp', js: 'text/javascript; charset=utf-8', glb: 'model/gltf-binary' };
// หน้าเว็บอยู่คนละโดเมนกับไฟล์ ไฟล์ 3D และการตรวจลายนิ้วมือของตัวเล่นจึงต้องมี Access-Control-Allow-Origin
export const HEADERS = '/mascot/*\n  Access-Control-Allow-Origin: *\n  Cache-Control: public, max-age=86400\n  X-Content-Type-Options: nosniff\n';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export function serveMascot(req, res) {
  const path = req.url.split('?')[0];
  if (!Object.values(MASCOT).includes(path) || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.split('.').pop()] }).end(readFileSync(here('.' + path)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  rmSync(here('cloudflare/public'), { recursive: true, force: true });
  mkdirSync(here('cloudflare/public/mascot'), { recursive: true });
  for (const p of Object.values(MASCOT)) copyFileSync(here('.' + p), here('cloudflare/public' + p));
  writeFileSync(here('cloudflare/public/_headers'), HEADERS);
}
