/** น้องสำเภา มาสคอตของผู้ช่วยตอบคำถาม (เจ้าของโครงการเลือก 26 ธ.ค. 2569) · ใช้ในหน้าลอง */
import { readFileSync } from 'node:fs';

export const MASCOT = { hello: '/mascot/samphao-hello.webp', face: '/mascot/samphao-face.webp' };

export function serveMascot(req, res) {
  if (!Object.values(MASCOT).includes(req.url) || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'image/webp' }).end(readFileSync(new URL('.' + req.url, import.meta.url)));
}
