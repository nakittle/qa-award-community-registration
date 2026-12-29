// สร้าง PDF จาก guide.html ด้วย Chrome แล้วตรวจการจัดหน้า: node build.mjs [ไฟล์ปลายทาง.pdf]
import { launch } from './cdp.mjs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
const out = process.argv.find(a => /\.pdf$/i.test(a)) || fileURLToPath(new URL('./guide.pdf', import.meta.url));
const b = await launch(tmpdir() + '/qa-guide-' + process.pid, Number(process.env.PORT||9341));
const T0=Date.now(),step=(s)=>console.error(((Date.now()-T0)/1000).toFixed(1)+'s '+s);
const guard=setTimeout(()=>{console.error('หมดเวลา 20 วินาที');b.p.kill();process.exit(1)},20000);
try {
  await b.send('Emulation.setEmulatedMedia', { media: 'print' });
  await b.send('Emulation.setDeviceMetricsOverride', { width: 794, height: 1123, deviceScaleFactor: 1, mobile: false });
  await b.send('Page.navigate', { url: new URL('./guide.html', import.meta.url).href });
  await new Promise(r => setTimeout(r, 1500));
  step('เปิดหน้าแล้ว');
  console.error(await b.ev("return document.readyState+' fonts '+document.fonts.status+' img '+[...document.images].filter(i=>!i.complete).map(i=>i.src)"));
  const rep = await b.ev(`await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode().catch(()=>{throw new Error('image '+i.src)})));
    const mm=96/25.4,bad=[],lines=[],free=[];
    for(const f of ['Anuphan','Sarabun','Manrope'])if(![...document.fonts].some(x=>x.family.replace(/["']/g,'')===f&&x.status==='loaded'))bad.push('ฟอนต์ไม่โหลด '+f);
    document.querySelectorAll('.page').forEach((p,pi)=>{const P=p.getBoundingClientRect(),limit=P.bottom-19*mm;let low=0;
      if(pi)p.querySelectorAll(':scope>*:not(.run):not(.foot)').forEach(e=>{const r=e.getBoundingClientRect();low=Math.max(low,r.bottom);});
      if(pi){free.push('หน้า '+(pi+1)+': เหลือที่ '+((limit-low)/mm).toFixed(1)+' มม.');if(low>limit+1)bad.push('หน้า '+(pi+1)+' เนื้อหาล้นด้านล่าง '+((low-limit)/mm).toFixed(1)+' มม.');}
      p.querySelectorAll('.nw').forEach(e=>{const t=new Set([...e.getClientRects()].map(r=>Math.round(r.top)));if(t.size>1)bad.push('ตัดกลางคำ หน้า '+(pi+1)+': '+e.textContent);});
      p.querySelectorAll('p,li,td,th,h1,h2,h3,figcaption,.addr,.dates div,.path a,.fn b,.fn span,.fl').forEach(e=>{
        if(e.closest('.run,.foot'))return;const w=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);let n,L=[];
        while(n=w.nextNode()){if(n.parentElement.closest('p,li,td,th,h1,h2,h3,figcaption,.addr,.dates div,.path a,.fn b,.fn span,.fl')!==e)continue;
          for(let i=0;i<n.length;i++){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+1);const c=r.getBoundingClientRect();if(!c.width&&!c.height)continue;
            const m=(c.top+c.bottom)/2;let l=L.at(-1);if(!l||m-l.m>8){l={m,s:'',x:c.left,r:c.right};L.push(l);}l.s+=n.data[i];l.r=Math.max(l.r,c.right);}}
        const box=e.getBoundingClientRect(),W=box.width;L=L.filter(l=>l.s.trim());
        L.forEach(l=>{if(l.r>P.right-17*mm&&pi)bad.push('ล้นขวา หน้า '+(pi+1)+': '+l.s);});
        if(L.length>1){lines.push('['+(pi+1)+'] '+L.map(l=>l.s.trim()).join(' ⏎ '));const z=L.at(-1);if((z.r-z.x)<Math.min(W*.16,70)&&!/th/i.test(e.tagName))bad.push('คำท้ายค้าง หน้า '+(pi+1)+': '+L.map(l=>l.s.trim()).slice(-2).join(' ⏎ '));}
      });});
    return {bad,lines,free}`);
  step('ตรวจแล้ว');
  console.log(rep.free.join('\n')); console.log('--- จุดที่ต้องแก้ ' + rep.bad.length); console.log(rep.bad.join('\n'));
  if (process.argv.includes('--lines')) console.log('--- ข้อความหลายบรรทัด\n' + rep.lines.join('\n'));
  const V=process.env.V||'d'; // อ่านเป็น stream: ไฟล์ใหญ่ส่งก้อนเดียวแล้วค้าง
  if(V!=='c'){await b.send('Emulation.clearDeviceMetricsOverride');await b.send('Emulation.setEmulatedMedia',{media:''});}
  const pdf = await b.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, ...(V==='b'?{}:{generateDocumentOutline: true, generateTaggedPDF: true}), ...(V==='d'?{transferMode:'ReturnAsStream'}:{}) });
  if(pdf.stream){const parts=[];for(;;){const r=await b.send('IO.read',{handle:pdf.stream,size:1<<20});parts.push(Buffer.from(r.data,r.base64Encoded?'base64':'utf8'));if(r.eof)break;}writeFileSync(out,Buffer.concat(parts));}
  else writeFileSync(out, Buffer.from(pdf.data, 'base64'));
  step('พิมพ์ PDF แล้ว '+V);
} finally { clearTimeout(guard); await b.close(); }
