/**
 * ผู้ดูแลเปิดให้ผู้สมัครแก้ใบสมัครที่ส่งแล้ว (KBS-163) — ปุ่ม "เปิดให้แก้ไข" ในเมนู "จัดการคำขอ"
 * เดิมเจ้าของ Sheet ต้องแก้ช่อง "สถานะ" ในแท็บ "ใบสมัคร" เอง ไม่มีบันทึกว่าใครทำ
 *
 * สิ่งที่ทำ: สถานะ "ส่งแล้ว" → "ร่าง" (เขียนช่องเดียว) · "ส่งเมื่อ" คงไว้ — แอปผู้สมัครใช้รู้ว่าเป็นใบที่เปิดให้แก้ไข
 * (ขึ้นแถบเตือนให้กดส่งใหม่ และลบเองไม่ได้) · ผู้สมัครแก้แล้วกด "ส่งใบสมัคร" ใหม่ เลขคำขอเดิม
 * กรรมการและคะแนนที่ให้ไว้ไม่ถูกแตะ: ระหว่างเป็นร่าง คำขอหายจากงานของกรรมการ แล้วกลับมาเมื่อผู้สมัครส่งใหม่
 *
 * กันพลาด: ปิดรับสมัครแล้วเปิดไม่ได้ (ผู้สมัครจะส่งใหม่ไม่ได้ ใบสมัครจะค้างเป็นร่าง) ·
 * ส่งผลคะแนนแล้วต้องปลดล็อกผลคะแนนก่อน · กำลังรอเอกสารเพิ่มเติมเปิดไม่ได้
 */
var REOPEN_ITEM = 'เปิดให้ผู้สมัครแก้ไข'; // ช่อง "ข้อ" ในแท็บ "ประวัติการให้คะแนน"

function apiAppReopen(token, appId, reason) {
  var me = requireStaff_(token, ['admin']);
  var id = String(appId == null ? '' : appId).trim();
  if (!/^[\w-]{1,40}$/.test(id)) throw new Error('เลขคำขอไม่ถูกต้อง');
  var why = String(reason == null ? '' : reason).trim().slice(0, REVIEW_REASON_MAX);
  if (!why) throw new Error('กรุณาใส่เหตุผลที่เปิดให้แก้ไข');
  var w = applyWindow_();
  if (!w.open) {
    throw new Error('เปิดให้แก้ไขไม่ได้: ' + w.reason + ' ผู้สมัครจะกดส่งใบสมัครใหม่ไม่ได้ ถ้าต้องการเอกสารเพิ่ม ให้ใช้ "ขอเอกสารเพิ่มเติม" ที่หน้าให้คะแนน');
  }
  var job = withLock_(function () {
    var tabs = reviewTabsNow_();
    var found = findApp_(id);
    if (!found || found.obj.status === STATUS_DELETED) throw new Error('ไม่พบคำขอ ' + id);
    if (found.obj.status !== STATUS_SUBMITTED) {
      throw new Error(found.obj.submittedAt ? 'คำขอ ' + id + ' เปิดให้แก้ไขอยู่แล้ว รอผู้สมัครส่งใหม่' : 'คำขอ ' + id + ' ยังไม่ได้ส่ง');
    }
    var rec = reviewRows_(tabs.reviews).byId[id], o = rec ? rec.obj : null;
    if (o && o.reviewer && o.statusKey === 'done') throw new Error('คำขอ ' + id + ' ส่งผลคะแนนแล้ว ต้องปลดล็อกผลคะแนนก่อน จึงเปิดให้ผู้สมัครแก้ไขได้');
    if (o && o.reviewer && o.statusKey === 'waiting') throw new Error('คำขอ ' + id + ' กำลังรอเอกสารเพิ่มเติมจากผู้สมัคร เปิดให้แก้ไขไม่ได้');
    // เขียนช่องสถานะช่องเดียว: แอปผู้สมัครใช้ล็อกคนละตัว จึงไม่เขียนทับทั้งแถว · ตรวจเลขคำขอของแถวอีกครั้งกันแถวถูกเรียงระหว่างทาง
    var apps = sheet_(SHEET_APPS);
    if (idAt_(apps, found.row) !== id) throw new Error('แถวของคำขอ ' + id + ' ถูกย้ายระหว่างทำรายการ กรุณาลองใหม่');
    apps.getRange(found.row, colIndex_(APP_COLS, 'status') + 1).setValue(STATUS_DRAFT);
    reviewLog_(tabs.log, me, id, REOPEN_ITEM, STATUS_SUBMITTED, STATUS_DRAFT, why);
    var award = intakeAward_(found.obj);
    return {
      email: String(found.obj.email || '').trim(), title: award ? award.title : '',
      reviewer: o && o.reviewer && o.statusKey !== 'withdraw' ? o.reviewer : ''
    };
  });
  // ส่งอีเมลหลังปลดล็อก · ส่งไม่สำเร็จไม่ย้อนการเปิดให้แก้ไข ผู้ดูแลเห็นข้อความและแจ้งเอง
  var out = { id: id, mailed: false, mailError: reopenMailApplicant_(id, job, why), reviewerMailError: '' };
  out.mailed = !out.mailError;
  if (job.reviewer) {
    out.reviewerMailError = reviewMailReviewer_(job.reviewer, 'เปิดให้ผู้สมัครแก้ไข คำขอ ' + id, [
      'ผู้ดูแลเปิดให้ผู้สมัครแก้ไขคำขอ ' + id + (job.title ? ' (' + job.title + ')' : ''),
      'เหตุผล: ' + why,
      '',
      'คำขอนี้จะหายจาก "งานของฉัน" จนกว่าผู้สมัครจะส่งใหม่ คะแนนที่คุณให้ไว้ยังอยู่',
      'เมื่อคำขอกลับมา โปรดตรวจคำตอบและไฟล์ที่ผู้สมัครแก้อีกครั้งก่อนส่งผลคะแนน'
    ]);
  }
  return out;
}

/** อีเมลถึงผู้สมัคร: เปิดให้แก้ไขแล้ว ต้องกดส่งใหม่ · คืนข้อความผิดพลาด ('' = ส่งแล้ว) */
function reopenMailApplicant_(id, job, why) {
  try {
    if (!job.email) throw new Error('ใบสมัครไม่มีอีเมลผู้สมัคร');
    if (MailApp.getRemainingDailyQuota() < 1) throw new Error('โควตาอีเมลวันนี้หมด');
    var site = getSetting_('siteTitle', 'อย. ควอลิตี้ อวอร์ด 2570');
    var url = String(getSetting_('applicantUrl', '') || '').trim();
    var close = thaiDateText_(getSetting_('closeDate', ''));
    var lines = [
      'เรียน ผู้สมัคร',
      '',
      'เจ้าหน้าที่เปิดให้แก้ไขใบสมัครเลขที่ ' + id + (job.title ? ' (' + job.title + ')' : '') + ' แล้ว',
      'เหตุผล: ' + why,
      '',
      'สิ่งที่ต้องทำ: เข้าระบบรับสมัครด้วยอีเมลนี้ เปิดใบสมัคร ' + id + ' แก้ไขข้อมูลหรือไฟล์ แล้วกด "ส่งใบสมัคร" อีกครั้งที่ขั้นสุดท้าย' +
        (close ? ' ภายในวันที่ ' + close : ''),
      'ถ้าไม่กดส่งอีกครั้ง ระบบจะถือว่ายังไม่ได้ส่งใบสมัคร'
    ];
    if (/^https:\/\//.test(url)) lines.push(url);
    lines = lines.concat(mailContactLines_()); // ผู้ติดต่อสอบถาม (KBS-159)
    lines.push('', 'อีเมลนี้ส่งจากระบบอัตโนมัติ', site);
    sendMail_(job.email, '[' + site + '] เปิดให้แก้ไขใบสมัคร ' + id + ' — โปรดกดส่งอีกครั้ง', lines.join('\n'));
    return '';
  } catch (e) {
    console.warn('reopen mail failed: ' + e);
    return 'ส่งอีเมลแจ้งผู้สมัครไม่สำเร็จ (' + String(e && e.message || e).slice(0, 120) + ') — กรุณาแจ้งผู้สมัครเอง';
  }
}
