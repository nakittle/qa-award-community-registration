"""สร้างไฟล์แบบฟอร์มประวัติความเป็นมาใน assets/forms/ (KBS-114) — ใช้เมื่อแก้แบบฟอร์มหรือตัวอย่างเท่านั้น

    python tools/forms.py <แบบฟอร์มรางวัลสถานประกอบการ.docx> <แบบฟอร์มรางวัลผลิตภัณฑ์.docx>

ต้องมี Windows + Microsoft Word + ฟอนต์ TH SarabunPSK และ `pip install python-docx pymupdf`
- form-*.docx   แบบฟอร์มเปล่าตามต้นฉบับ ลบชื่อผู้จัดทำออกจากข้อมูลไฟล์
- sample-*.pdf  ตัวอย่างที่กรอกแล้ว ข้อความจาก samples.json (ข้อมูลสมมติ ห้ามใส่ข้อมูลผู้สมัครจริง)
เสร็จแล้วรัน `npm run assets`
"""
import copy, json, os, subprocess, sys, tempfile
import docx, fitz
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import parse_xml
from docx.shared import Cm

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'forms')
SAMPLES = json.load(open(os.path.join(OUT, 'samples.json'), encoding='utf8'))
MARK = '''<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><w:r><w:pict>
<v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:formulas><v:f eqn="sum #0 0 10800"/><v:f eqn="prod #0 2 1"/><v:f eqn="sum 21600 0 @1"/><v:f eqn="sum 0 0 @2"/><v:f eqn="sum 21600 0 @3"/><v:f eqn="if @0 @3 0"/><v:f eqn="if @0 21600 @1"/><v:f eqn="if @0 0 @2"/><v:f eqn="if @0 @4 21600"/></v:formulas><v:path textpathok="t" o:connecttype="rect"/><v:textpath on="t" fitshape="t"/></v:shapetype>
<v:shape id="mark%d" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:%dpt;height:%dpt;rotation:315;z-index:-1;mso-position-horizontal:center;mso-position-horizontal-relative:page;mso-position-vertical:center;mso-position-vertical-relative:page" fillcolor="#c0504d" stroked="f"><v:fill opacity=".16"/><v:textpath style="font-family:&quot;TH SarabunPSK&quot;;font-size:1pt;font-weight:bold" string="%s"/></v:shape></w:pict></w:r></w:p>'''


def clean(doc):
    p = doc.core_properties
    p.author = 'สำนักงานคณะกรรมการอาหารและยา'
    p.last_modified_by = ''
    p.revision = 1


def make_sample(src, kind, path):
    s, doc = SAMPLES[kind], docx.Document(src)
    paras = list(doc.paragraphs)
    plain = next(r for p in paras for r in p.runs if r.text.startswith('ชื่อ....'))
    heads = {p.text.strip(): p for p in paras if p.runs and any(r.bold for r in p.runs)}
    title = next(p for t, p in heads.items() if t.startswith('ชื่อจังหวัด'))
    assert [t for t in heads if heads[t] is not title] == [x['h'] for x in s['parts']], 'หัวข้อใน samples.json ต้องตรงกับแบบฟอร์ม'
    keep = {id(p) for p in heads.values()}
    for p in paras:
        if id(p) not in keep and not p._p.findall('.//' + docx.oxml.ns.qn('w:sectPr')):
            p._p.getparent().remove(p._p)
    for r in title.runs[1:]:
        r.text = ''
    title.runs[0].text = s['province']
    for part in s['parts']:
        at = heads[part['h']]
        for r in at.runs:
            r.text = r.text.replace('\n', '')
        at.paragraph_format.space_before = docx.shared.Pt(4)
        for text in part.get('p', []) + ['•  ' + t for t in part.get('li', [])]:
            new = copy.deepcopy(at._p)
            at._p.addnext(new)
            q = docx.text.paragraph.Paragraph(new, at._parent)
            for r in list(q.runs):
                r._r.getparent().remove(r._r)
            run = copy.deepcopy(plain._r)
            new.append(run)
            docx.text.run.Run(run, q).text = text
            q.paragraph_format.space_before = docx.shared.Pt(0)
            q.paragraph_format.first_line_indent = Cm(1.25)
            q.alignment = WD_ALIGN_PARAGRAPH.THAI_JUSTIFY if len(text) > 120 else WD_ALIGN_PARAGRAPH.LEFT
            at = q
    header = doc.sections[0].header
    header._element.append(parse_xml(MARK % (1, 520, 92, 'ตัวอย่างการกรอกข้อมูล')))
    clean(doc)
    doc.save(path)


def to_pdf(src, out):
    """ให้ Microsoft Word แปลงเป็น PDF (จัดวรรณยุกต์และตัดบรรทัดภาษาไทยถูกต้อง)"""
    ps = ("$ErrorActionPreference='Stop'; $w = New-Object -ComObject Word.Application; try { $d = $w.Documents.Open('%s', $false, $true); "
          "$d.SaveAs([ref]'%s', [ref]17); $d.Close($false) } finally { $w.Quit() }") % (src, out)
    subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', ps], check=True, timeout=90)


def main(place, product):
    for kind, src in (('place', place), ('product', product)):
        form = docx.Document(src)
        clean(form)
        form.save(os.path.join(OUT, 'form-%s.docx' % kind))
        tmp = os.path.join(tempfile.gettempdir(), 'qa-sample-%s' % kind)
        make_sample(src, kind, tmp + '.docx')
        to_pdf(tmp + '.docx', tmp + '.pdf')
        pdf = fitz.open(tmp + '.pdf')
        assert len(pdf) == 1, 'ตัวอย่างต้องอยู่ในหน้าเดียว'
        pdf.del_xml_metadata()
        pdf.set_metadata({'title': 'ตัวอย่างแบบฟอร์มประวัติความเป็นมา ' + SAMPLES[kind]['title']})
        pdf.subset_fonts()
        pdf.save(os.path.join(OUT, 'sample-%s.pdf' % kind), garbage=4, deflate=True, clean=True, use_objstms=1)
        for f in ('form-%s.docx', 'sample-%s.pdf'):
            print(f % kind, os.path.getsize(os.path.join(OUT, f % kind)) // 1024, 'KB')


if __name__ == '__main__':
    main(*map(os.path.abspath, sys.argv[1:3]))
