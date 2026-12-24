// lib/routes/admin.js (phục vụ tại /api/admin) - Trang nội bộ: CSKH (hàng đợi MANUAL_REVIEW), Kế toán (chi hoàn + báo cáo đối soát),
// Quản lý (nhân sự, nhật ký, công cụ IT). Đăng nhập bằng tài khoản nhân viên riêng (lib/staff.js),
// mỗi thao tác kiểm tra quyền theo vai trò và được ghi vào audit_logs.
const Store = require('../store');
const Flow = require('../flow');
const Staff = require('../staff');
const CatalogAdmin = require('../catalog-admin');
const CatalogDB = require('../catalog-db');
const Ticket = require('../ticket');
const Dashboard = require('../dashboard');
const Gateway = require('../gateway');
const Settings = require('../settings');
const RefundLimit = require('../refund-limit');
const Mailer = require('../mailer');
const { fail, clean, adminKey } = require('../api-util');

const nowIso = () => new Date().toISOString();
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + 'đ';
const httpError = (msg, http) => Object.assign(new Error(msg), { http });
// Tiền vào chưa khớp đơn chỉ được đóng cùng lúc với khoản tiền (Kế toán gắn vào đơn hoặc ghi kết quả), nếu không khoản đó biến khỏi danh sách
const checkCanClose = (t) => { if (t.type === 'UNMATCHED_TX' && t.status !== 'RESOLVED') throw httpError('Phiếu này do Kế toán đóng ở tab Kế toán, mục "Tiền vào không khớp đơn", sau khi gắn khoản tiền vào đơn hoặc ghi kết quả', 409); };

async function getRefund(code, { counter = false } = {}) {
  const rf = await Store.one('refunds', { code: clean(code) });
  if (!rf) throw Object.assign(new Error('Không tìm thấy hồ sơ hoàn tiền ' + code), { http: 404 });
  if (!!rf.counter_method !== counter) throw Object.assign(new Error(counter ? 'Hồ sơ này không phải khoản hoàn tại quầy' : 'Khoản này thu tại quầy – Kế toán xác nhận ở mục "Hoàn tiền tại quầy"'), { http: 409 });
  const order = await Store.one('orders', { id: rf.order_id });
  return { rf, order };
}

// Lý do Kế toán trả hồ sơ về nhân viên
const RETURN_REASONS = {
  WRONG_ACCOUNT: 'Sai số tài khoản / tên chủ tài khoản',
  AMOUNT_MISMATCH: 'Số tiền hoàn không khớp sổ cái ngân hàng',
  RECEIPT_UNCLEAR: 'Biên lai không rõ hoặc không khớp giao dịch',
  DUPLICATE: 'Nghi trùng với khoản đã hoàn trước đó',
  OTHER: 'Khác'
};

// Ghi thêm một dòng vào nhật ký vòng duyệt Nhân viên <-> Kế toán của hồ sơ (actor = nhân viên đăng nhập)
const logEntry = (rf, role, actor, act, note) =>
  [...(Array.isArray(rf.review_log) ? rf.review_log : []), { at: nowIso(), role, actor: actor.full_name, actor_id: actor.id, action: act, note: note || null }];

// Quyền cần cho từng thao tác (null = chỉ cần đăng nhập; vai trò nào có quyền gì: lib/staff.js)
const NEED = {
  overview: 'refund.view', order: 'order.view', report: 'report.view', run_job: 'system',
  send_to_accounting: 'refund.send', refund_adjust: 'refund.send', decide: 'refund.decide', remind: 'refund.remind', confirm_done: 'refund.confirm',
  accounting_paid: 'refund.pay', accounting_paid_batch: 'refund.pay', accounting_reject: 'refund.return',
  acc_summary: 'report.view', payout_csv: 'refund.pay', day_list: 'report.view', day_close: 'refund.pay', day_reopen: 'day.reopen', unmatched_list: 'report.view', unmatched_attach: 'refund.pay', unmatched_close: 'refund.pay', day_report_list: 'report.view', day_report_run: 'refund.pay',
  ticket_assign: 'ticket.resolve', ticket_note: 'ticket.resolve', ticket_get: 'ticket.view', customer_search: 'ticket.view', customer_detail: 'ticket.view', staff_resend_ticket: 'ticket.resolve',
  counter_board: 'ticket.checkin', resolve_ticket: 'ticket.resolve', ticket_reply: 'ticket.resolve', review_list: 'ticket.view', review_hide: 'ticket.resolve', event_list: 'ticket.view', event_update: 'ticket.resolve', invoice_list: 'report.view', system_status: 'system', backup: 'system', invoice_issue: 'refund.pay', invoice_cancel: 'refund.pay',
  staff_list: 'staff.manage', staff_create: 'staff.manage', staff_update: 'staff.manage', audit: 'audit.view',
  catalog: 'catalog.view', pricing: 'catalog.view', post_list: 'catalog.manage', post_save: 'catalog.manage', post_delete: 'catalog.manage', banner_list: 'catalog.manage', banner_save: 'catalog.manage', banner_delete: 'catalog.manage', media_upload: 'catalog.manage', ticket_type_save: 'catalog.manage', price_rule_save: 'catalog.manage',
  price_rule_delete: 'catalog.manage', holiday_save: 'catalog.manage', holiday_delete: 'catalog.manage', movie_save: 'catalog.manage', cinema_save: 'catalog.manage', showtime_list: 'catalog.view',
  showtime_create: 'catalog.manage', room_save: 'catalog.manage', showtime_copy: 'catalog.manage', schedule_insights: 'catalog.manage', campaign_list: 'catalog.manage', campaign_preview: 'catalog.manage', campaign_create: 'catalog.manage', campaign_step: 'catalog.manage', showtime_update: 'catalog.manage', voucher_save: 'catalog.manage',
  checkin: 'ticket.checkin', dashboard: 'report.view', scan_list: 'ticket.checkin',
  // Đợt 12 – theo khóa luận
  showtime_cancel: 'catalog.manage', showcancel_list: 'showcancel.view', counter_refund_list: 'report.view', counter_refund_paid: 'refund.pay', invoice_adjust: 'refund.pay',
  dist_list: 'catalog.view', distributor_save: 'catalog.manage', contract_save: 'catalog.manage', share_report: 'share.view',
  combo_list: 'catalog.view', combo_save: 'catalog.manage', param_list: 'params.manage', param_save: 'params.manage',
  shift_open: 'counter.sell', shift_close: 'counter.sell', shift_list: 'shift.view', shift_get: 'shift.view', shift_reconcile: 'shift.reconcile',
  sale_board: 'counter.sell', sale_show: 'counter.sell', sale_member: 'counter.sell', sale_quote: 'counter.sell', sale_create: 'counter.sell', sale_pay: 'counter.sell', sale_cancel: 'counter.sell', sale_reprint: 'counter.sell', combo_deliver: 'counter.sell',
  student_verify: 'counter.sell', birthday_gift: 'counter.sell', customer_birthday: 'ticket.resolve', surcharge: 'counter.sell', showcancel_call: 'ticket.resolve',
  me: null, change_password: null, totp_setup: null, totp_enable: null, totp_disable: null, staff_reset_2fa: 'staff.manage'
};

// Không gửi, không chi hồ sơ ghi nhiều hơn số tiền đơn còn phải hoàn (lib/refund-limit.js)
async function checkLimit(rf) {
  const { max } = await RefundLimit.limitOf(rf);
  if (Number(rf.amount) > max) throw httpError(max ? `Hồ sơ ghi hoàn ${vnd(rf.amount)} nhưng đơn ${rf.order_code} chỉ còn ${vnd(max)} phải hoàn. CSKH cần sửa số tiền trước.` : `Đơn ${rf.order_code} không còn khoản nào phải hoàn (đã hoàn đủ hoặc có hồ sơ khác). CSKH cần đóng hồ sơ này.`, 409);
}

// Sửa hồ sơ ghi thừa: số tiền do máy chủ tính, nhân viên chỉ xác nhận và ghi lý do. Không còn gì phải hoàn thì bỏ hồ sơ.
async function adjustRefund(b, me) {
  const { rf, order } = await getRefund(b.refund_code);
  const note = clean(b.note).slice(0, 500), from = Number(rf.amount);
  if (note.length < 5) throw httpError('Ghi lý do sửa hồ sơ (ít nhất 5 ký tự)', 400);
  if (!['MANUAL_REVIEW', 'FORM_SUBMITTED', 'ACC_RETURNED'].includes(rf.status)) throw httpError('Chỉ sửa được hồ sơ đang ở bước của CSKH', 409);
  const { max } = await RefundLimit.limitOf(rf);
  if (from <= max) throw httpError('Số tiền của hồ sơ đang đúng, không cần sửa', 409);
  if (max > 0) {
    const [u] = await Store.update('refunds', { id: rf.id, status: rf.status }, { amount: max, review_log: logEntry(rf, 'NHÂN VIÊN', me, `Sửa số tiền ${vnd(from)} thành ${vnd(max)}`, note) });
    if (!u) throw httpError('Hồ sơ vừa được người khác xử lý', 409);
    const o = await Flow.addHistory(order, `Nhân viên (${me.full_name}) sửa số tiền hồ sơ ${rf.code} từ ${vnd(from)} thành ${vnd(max)}: ${note}`);
    await Flow.updateMoneyTickets(o, u, {});
    return { refund: u, max };
  }
  await Store.remove('refunds', { id: rf.id, status: rf.status });
  if (await Store.one('refunds', { id: rf.id })) throw httpError('Hồ sơ vừa được người khác xử lý', 409);
  const line = `Nhân viên (${me.full_name}) đóng hồ sơ ${rf.code} (${vnd(from)}) vì đơn không còn khoản phải hoàn: ${note}`;
  const left = await Store.find('refunds', { order_code: order.code }, { order: null, limit: 50 });
  let o = left.some(r => r.status === 'DONE') ? await finishRefund(order, line) : null;
  if (!o && !left.length && ['REFUND_REQUESTED', 'MANUAL_REVIEW'].includes(order.status)) o = await Flow.transition(order, 'CANCELLED', {}, line);
  o = o || await Flow.addHistory(order, line);
  if (!left.some(r => r.status !== 'DONE')) await Flow.updateMoneyTickets(o, null, { status: 'RESOLVED', decision: 'MANUAL', note: line.slice(0, 500) });
  return { refund: null, removed: rf.code, max: 0 };
}

// Kế toán xác nhận đã chuyển khoản hoàn tiền. Nguyên tắc 2 người: người gửi hồ sơ sang Kế toán không được tự duyệt chi.
async function markPaid(code, refInput, me) {
  const { rf, order } = await getRefund(code);
  const ref = clean(refInput).slice(0, 40);
  if (!ref) throw Object.assign(new Error('Nhập mã giao dịch chuyển hoàn'), { http: 400 });
  const lastSend = (rf.review_log || []).filter(l => l.role === 'NHÂN VIÊN').pop();
  if (lastSend && lastSend.actor_id === me.id) throw Object.assign(new Error('Bạn là người gửi hồ sơ này – cần một Kế toán khác duyệt chi'), { http: 403 });
  await checkLimit(rf);
  const [u] = await Store.update('refunds', { id: rf.id, status: 'CS_APPROVED' }, {
    status: 'PAID_OUT', refund_ref: ref, approved_at: nowIso(), accounting_paid_at: nowIso(),
    review_log: logEntry(rf, 'KẾ TOÁN', me, 'Đạt – đã chi', 'Mã GD ' + ref)
  });
  if (!u) throw Object.assign(new Error('Hồ sơ chưa được CSKH gửi sang Kế toán hoặc đã chi'), { http: 409 });
  await Flow.addHistory(order, `Kế toán (${me.full_name}) đã chi hoàn thủ công ${vnd(rf.amount)} (mã GD ${ref}) – chờ CSKH xác nhận hoàn tất`);
  await Flow.updateMoneyTickets(order, u, { status: 'OPEN' });
  return u;
}

// Đợt 12: hoàn cho đơn đã thu tiền tại quầy (hủy suất). Tiền mặt chi từ quỹ riêng có phiếu chi, thẻ hoàn theo giao dịch gốc trên POS,
// nên không làm lệch ca bán vé. Người hủy suất không được tự xác nhận khoản hoàn của suất đó.
async function counterRefundPaid(b, me) {
  const { rf, order } = await getRefund(b.refund_code, { counter: true });
  const ref = clean(b.refund_ref).slice(0, 40);
  if (ref.length < 2) throw Object.assign(new Error(rf.counter_method === 'CASH' ? 'Nhập số phiếu chi có chữ ký khách' : 'Nhập mã giao dịch hoàn trên POS'), { http: 400 });
  const show = await Flow.showOf(order);
  if (show && show.cancelled_by === me.id) throw Object.assign(new Error('Bạn là người hủy suất này – cần người khác xác nhận hoàn tiền'), { http: 403 });
  const [u] = await Store.update('refunds', { id: rf.id, status: 'MANUAL_REVIEW' }, {
    status: 'DONE', refund_ref: ref, verified_at: nowIso(), approved_at: nowIso(), accounting_paid_at: nowIso(), done_at: nowIso(),
    review_log: logEntry(rf, 'KẾ TOÁN', me, 'Đã hoàn tại quầy', (rf.counter_method === 'CASH' ? 'Phiếu chi ' : 'Mã hoàn POS ') + ref)
  });
  if (!u) throw Object.assign(new Error('Khoản này đã được xác nhận'), { http: 409 });
  await finishRefund(order, `Kế toán (${me.full_name}) xác nhận đã hoàn ${vnd(u.amount)} ${u.counter_method === 'CASH' ? 'tiền mặt tại quầy (phiếu chi ' : 'về thẻ (mã POS '}${ref})`);
  return u;
}

// Một khoản hoàn vừa xong: đơn chỉ chuyển "Đã hoàn tiền" khi không còn khoản nào đang mở
async function finishRefund(order, note) {
  if (['REFUND_REQUESTED', 'MANUAL_REVIEW'].includes(order.status) && !(await Flow.openRefunds(order))) return (await Flow.transition(order, 'REFUNDED', {}, note)) || order;
  return Flow.addHistory(order, note);
}

// Nhân viên gửi hồ sơ sang Kế toán (lần đầu hoặc gửi lại sau khi bị trả về)
async function sendToAccounting(rf, order, note, actor) {
  if (!['FORM_SUBMITTED', 'ACC_RETURNED'].includes(rf.status)) {
    throw Object.assign(new Error(rf.status === 'MANUAL_REVIEW' ? 'Khách chưa gửi thông tin nhận tiền – chưa thể chuyển Kế toán' : 'Hồ sơ không ở bước chờ nhân viên'), { http: 409 });
  }
  await checkLimit(rf);
  const resend = rf.status === 'ACC_RETURNED';
  const [u] = await Store.update('refunds', { id: rf.id, status: rf.status }, {
    status: 'CS_APPROVED', cs_decision: 'CAN_HOAN_TIEN', cs_note: note || rf.cs_note || null, reconciled_at: nowIso(),
    review_log: logEntry(rf, 'NHÂN VIÊN', actor, resend ? 'Gửi lại Kế toán' : 'Gửi Kế toán', note)
  });
  if (!u) throw Object.assign(new Error('Hồ sơ vừa được người khác xử lý'), { http: 409 });
  await Flow.addHistory(order, `Nhân viên (${actor.full_name}) ${resend ? 'gửi lại' : 'gửi'} hồ sơ ${rf.code} sang Kế toán chi hoàn ${vnd(rf.amount)}`);
  await Flow.updateMoneyTickets(order, u, { status: 'WAITING_ACCOUNTING', decision: 'CAN_HOAN_TIEN' });
  return u;
}

// Cảnh báo khi cổng thanh toán lỗi liên tiếp từ 3 lần. Khoản VietQR không hoàn tự động được là chuyện bình thường, không tính là lỗi.
async function alerts() {
  const out = [];
  const logs = await Store.find('gateway_logs', { api: { in: ['QUERY_STATUS', 'REFUND'] } }, { limit: 200 });
  for (const api of ['QUERY_STATUS', 'REFUND']) {
    let streak = 0;
    for (const l of logs.filter(x => x.api === api && !Gateway.isManualOnly((x.detail || {}).error))) { if (l.result === 'ERROR') streak++; else break; }
    if (streak >= Flow.CONFIG.ALERT_CONSECUTIVE_ERRORS) {
      out.push({ level: 'danger', text: `${api === 'REFUND' ? 'Lệnh hoàn tiền' : 'Tra cứu giao dịch'} lỗi ${streak} lần liên tiếp – kiểm tra kết nối và khóa của cổng thanh toán` });
    }
  }
  const retrying = await Store.find('refunds', { status: 'RETRYING' });
  if (retrying.length) out.push({ level: 'warn', text: `${retrying.length} lệnh hoàn đang chờ gửi lại, ${Math.round(Flow.CONFIG.JOB_MS / 60000)} phút/lần` });
  const expired = await Store.find('orders', { status: 'EXPIRED' });
  if (expired.length) out.push({ level: 'info', text: `${expired.length} đơn hết giờ giữ ghế đang chờ đối soát tiền về muộn` });
  return out;
}

const GROUP = {
  CONFIRMED: 'Khớp thành công', CONFIRMED_LATE: 'Cấp vé bù', AUTO: 'Đã hoàn tự động', MANUAL: 'Đã hoàn thủ công',
  PENDING_FIX: 'Còn lệch – chờ xử lý', UNMATCHED: 'Tiền không khớp đơn', SETTLED: 'Tiền không khớp đơn – đã xử lý'
};

// REQ-05 / BR-12 / BR-13
async function report(from, to) {
  const orders = await Store.find('orders', { created_at: { gte: from, lte: to } }, { limit: 5000, asc: true });
  // Lấy giao dịch và hồ sơ hoàn của mọi đơn theo từng nhóm 200 mã, không hỏi database hai lần cho mỗi đơn
  const byCode = { bank_transactions: {}, refunds: {} };
  for (let i = 0; i < orders.length; i += 200) {
    const codes = orders.slice(i, i + 200).map(o => o.code);
    const [t, r] = await Promise.all([
      Store.find('bank_transactions', { code: { in: codes }, transfer_type: 'in' }, { asc: true, limit: 5000 }),
      Store.find('refunds', { order_code: { in: codes } }, { asc: true, limit: 5000 })
    ]);
    for (const x of t) (byCode.bank_transactions[x.code] = byCode.bank_transactions[x.code] || []).push(x);
    for (const x of r) (byCode.refunds[x.order_code] = byCode.refunds[x.order_code] || []).push(x);
  }
  const rows = [];
  for (const o of orders) {
    const txs = byCode.bank_transactions[o.code] || [];
    const received = txs.reduce((s, t) => s + Number(t.amount || 0), 0) + (o.pay_method ? Number(o.total || 0) : 0) + Number(o.surcharge_amount || 0); // tiền thu tại quầy (gồm chênh lệch vé ưu đãi) không qua cổng
    if (!received && ['CANCELLED', 'PENDING', 'EXPIRED'].includes(o.status)) continue;
    const refunds = byCode.refunds[o.code] || [];
    const refunded = refunds.filter(r => r.status === 'DONE').reduce((s, r) => s + Number(r.amount || 0), 0);
    const refundOpen = refunds.filter(r => r.status !== 'DONE').reduce((s, r) => s + Number(r.amount || 0), 0);
    const revenue = ['CONFIRMED', 'CONFIRMED_LATE'].includes(o.status) ? Number(o.total) + Number(o.surcharge_amount || 0) : Number(o.cancel_deduct || 0); // khách tự hủy: phần giữ lại do điểm thiếu
    const diff = received - refunded - revenue;
    let group;
    if (o.status === 'REFUNDED') group = refunds.some(r => r.status === 'DONE' && r.is_manual) ? GROUP.MANUAL : GROUP.AUTO;
    else if (o.status === 'CONFIRMED') group = GROUP.CONFIRMED;
    else if (o.status === 'CONFIRMED_LATE') group = GROUP.CONFIRMED_LATE;
    else group = GROUP.PENDING_FIX;
    // Hồ sơ đang mở phải đúng bằng phần tiền còn thừa: dư hay thiếu đều là lệch
    const flag = !diff && !refundOpen ? '' : diff > 0 && refundOpen === diff ? 'CHỜ HOÀN' : 'LỆCH';
    if (flag === 'LỆCH') group = GROUP.PENDING_FIX;
    rows.push({
      code: o.code, status: o.status, group, total: o.total, revenue, received, refunded, refund_open: refundOpen, diff,
      flag,
      channel: o.channel || 'ONLINE', pay_method: o.pay_method || null, tx_refs: o.pay_method === 'CASH' ? 'Tiền mặt tại quầy' : o.pay_method === 'CARD' ? 'POS ' + (o.pos_ref || '') : txs.map(t => t.reference_code).join(' '), tx_time: txs[0] ? txs[0].transaction_date : o.pay_method ? o.paid_at : '', created_at: o.created_at
    });
  }
  const unmatched = await Store.find('bank_transactions', { result: 'UNMATCHED', transaction_date: { gte: from, lte: to } });
  const settled = new Set(unmatched.length ? (await Store.find('support_tickets', { type: 'UNMATCHED_TX', status: 'RESOLVED' }, { limit: 5000 })).map(t => ((t.context || {}).transaction || {}).reference_code) : []);
  for (const t of unmatched) {
    rows.push({ code: '(không có mã đơn)', status: 'UNMATCHED', group: settled.has(t.reference_code) ? GROUP.SETTLED : GROUP.UNMATCHED, total: 0, revenue: 0, received: t.amount,
      refunded: 0, refund_open: 0, diff: t.amount, flag: settled.has(t.reference_code) ? '' : 'LỆCH', tx_refs: t.reference_code, tx_time: t.transaction_date, created_at: t.created_at });
  }
  const sum = (k) => rows.reduce((s, r) => s + Number(r[k] || 0), 0);
  const byGroup = {};
  for (const r of rows) { byGroup[r.group] = byGroup[r.group] || { count: 0, received: 0 }; byGroup[r.group].count++; byGroup[r.group].received += r.received; }
  return { from, to, rows, summary: { orders: rows.length, revenue: sum('revenue'), received: sum('received'), refunded: sum('refunded'), refund_open: sum('refund_open'), flagged: rows.filter(r => r.flag).length, byGroup } };
}

function toCsv(rep) {
  const head = ['Mã đơn', 'Trạng thái', 'Nhóm đối soát', 'Giá trị đơn', 'Doanh thu', 'Tiền thực nhận', 'Đã hoàn', 'Đang chờ hoàn', 'Chênh lệch', 'Cảnh báo', 'Mã GD ngân hàng', 'Thời điểm GD', 'Thời điểm tạo đơn'];
  const esc = (v) => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lines = [head.join(',')];
  for (const r of rep.rows) lines.push([r.code, r.status, r.group, r.total, r.revenue, r.received, r.refunded, r.refund_open, r.diff, r.flag, r.tx_refs, r.tx_time, r.created_at].map(esc).join(','));
  lines.push('');
  lines.push(['TỔNG', '', '', '', rep.summary.revenue, rep.summary.received, rep.summary.refunded, rep.summary.refund_open, '', rep.summary.flagged + ' dòng cảnh báo'].map(esc).join(','));
  return '﻿' + lines.join('\r\n');
}

module.exports = async function handler(req, res) {
  const action = clean((req.query && req.query.action) || (req.body && req.body.action));
  const b0 = req.body || {};
  try {
    await Staff.seedDemo();

    // --- Công khai: trạng thái hệ thống, đăng nhập, tạo Quản lý đầu tiên ---
    if (action === 'status') {
      if (Store.dbMissing()) return res.status(200).json({ ok: true, live_db: false, db_missing: true, diag: Store.configDiag(), needs_bootstrap: false, roles: Staff.ROLES });
      // Đợt 10d: báo migration còn thiếu (chỉ tên bảng / cột) để Quản lý biết phải chạy file nào trong Supabase
      let schema = null;
      try { schema = await require('../schema-check').check(); } catch (e) { schema = null; }
      let needs = false;
      try { needs = (await Staff.count()) === 0; } catch (e) { needs = false; }
      return res.status(200).json({ ok: true, live_db: Store.isLive(), db_missing: false, needs_bootstrap: needs, roles: Staff.ROLES,
        schema_missing: schema && schema.missing && schema.missing.length ? schema.missing : undefined, schema_hint: schema && schema.hint ? schema.hint : undefined });
    }
    if (req.method === 'POST' && action === 'login') {
      let r;
      try { r = await Staff.login(b0.email, b0.password, b0.otp); }
      catch (e) { if (e.need_otp) return res.status(401).json({ ok: false, need_otp: true, error: e.message }); throw e; }
      await Staff.audit(r.staff, 'login', null);
      return res.status(200).json({ ok: true, ...r });
    }
    // Chỉ khi CHƯA có nhân viên nào: dùng ADMIN_KEY để tạo tài khoản Quản lý đầu tiên
    if (req.method === 'POST' && action === 'bootstrap') {
      if (await Staff.count()) return res.status(409).json({ ok: false, error: 'Đã có tài khoản nhân viên – hãy đăng nhập' });
      const key = adminKey();
      if (!key || String(b0.admin_key || '') !== key) return res.status(401).json({ ok: false, error: 'Sai khóa ADMIN_KEY' });
      const created = await Staff.create({ email: b0.email, full_name: b0.full_name, role: 'MANAGER', password: b0.password });
      await Staff.audit(null, 'bootstrap_manager', created.email);
      return res.status(200).json({ ok: true, staff: created });
    }

    if (!(action in NEED)) return res.status(400).json({ ok: false, error: 'Hành động không hỗ trợ: ' + action });
    const me = await Staff.guard(req, res, NEED[action]);
    if (!me) return;
    // STAFF_REQUIRE_2FA=1: nhân viên chưa bật đăng nhập 2 lớp chỉ được thiết lập 2 lớp / đổi mật khẩu
    if (Staff.require2fa() && !me.totp_enabled && !['me', 'totp_setup', 'totp_enable', 'change_password'].includes(action)) {
      return res.status(403).json({ ok: false, need_2fa_setup: true, error: 'Cần bật đăng nhập 2 lớp trước khi làm việc (Tài khoản của tôi → Bảo mật)' });
    }

    // Mọi thao tác ghi (POST) thành công đều vào nhật ký. Ghi xong (await) mới trả phản hồi, để
    // serverless không dừng tiến trình giữa chừng; ghi lỗi thì báo kèm `audit_warning`, không nuốt im lặng.
    // (Mọi nhánh dưới đây đều `return res...json(...)` nên handler chờ được promise này.)
    if (req.method === 'POST' && !['change_password', 'campaign_step', 'campaign_preview', 'sale_quote'].includes(action) && !(['combo_deliver', 'surcharge'].includes(action) && b0.confirm !== true)) {
      const json = res.json.bind(res);
      let statusCode = 200;
      const status = res.status.bind(res);
      res.status = (c) => { statusCode = c; return status(c); };
      res.json = async (data) => {
        if (statusCode < 400) {
          const target = data && data.shift && /^shift_/.test(action) ? data.shift.code : data && data.sale ? data.sale.code : action === 'param_save' && data ? (data.changed || []).map(x => x.id + '=' + x.value).join(', ') || null : action === 'checkin' && data && data.summary ? data.summary.code : /^totp_/.test(action) ? me.email : b0.qr ? String(b0.qr).split('.')[1] : b0.code || b0.order_code || b0.date || b0.title || b0.name || b0.movie_id || b0.refund_code || (Array.isArray(b0.refund_codes) ? b0.refund_codes.join(',') : null) || b0.ticket_code || b0.email || b0.customer_id || b0.id || (action === 'media_upload' ? b0.kind : null) || null;
          const forcedNote = action === 'checkin' && data && data.forced ? 'Vẫn cho vào dù vé của rạp khác (quầy đang chọn ' + (clean(b0.cinema_id) || '?') + ')' : undefined;
          const ok = await Staff.audit(me, action, target, { note: forcedNote || b0.note || undefined, reason: b0.reason || undefined, refund_ref: b0.refund_ref || undefined, role: b0.role || undefined, active: b0.active });
          if (!ok && data && typeof data === 'object') data = { ...data, audit_warning: 'Thao tác đã thực hiện nhưng chưa ghi được nhật ký – báo IT kiểm tra' };
        }
        return json(data);
      };
    }

    if (req.method === 'GET' && action === 'me') return res.status(200).json({ ok: true, staff: { ...Staff.publicStaff(me), require_2fa: Staff.require2fa() } });
    // Đăng nhập 2 lớp (Đợt 6)
    if (req.method === 'POST' && action === 'totp_setup') return res.status(200).json({ ok: true, ...(await Staff.totpSetup(me)) });
    if (req.method === 'POST' && action === 'totp_enable') return res.status(200).json({ ok: true, staff: await Staff.totpEnable(me, b0.code) });
    if (req.method === 'POST' && action === 'totp_disable') return res.status(200).json({ ok: true, staff: await Staff.totpDisable(me, b0.code) });
    if (req.method === 'POST' && action === 'staff_reset_2fa') return res.status(200).json({ ok: true, staff: await Staff.totpReset(clean(b0.id)) });
    if (req.method === 'POST' && action === 'change_password') {
      await Staff.changeOwnPassword(me, b0.current_password, b0.new_password);
      await Staff.audit(me, 'change_password', me.email);
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'GET' && action === 'dashboard') {
      if (req.query.format === 'csv') {
        const d = await Dashboard.build({ from: clean(req.query.from), to: clean(req.query.to) });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="bao-cao-quan-ly_${d.from}_${d.to}.csv"`);
        res.statusCode = 200;
        return res.end(Dashboard.toCsv(d));
      }
      return res.status(200).json({ ok: true, ...(await Dashboard.build({ from: clean(req.query.from), to: clean(req.query.to) })) });
    }

    // --- Quầy: soát vé (QR ký số hoặc mã đơn) ---
    if (req.method === 'POST' && action === 'checkin') {
      try {
        const summary = await Ticket.checkin(b0.qr || b0.code, me, undefined, { cinema_id: clean(b0.cinema_id), force: b0.force === true, age_ok: typeof b0.age_ok === 'boolean' ? b0.age_ok : undefined, card_ok: b0.card_ok === true, combo_ok: b0.combo_ok === true });
        return res.status(200).json({ ok: true, summary, forced: !!summary.forced_other });
      } catch (e) {
        if (e.summary) return res.status(e.http || 409).json({ ok: false, error: e.message, summary: e.summary, already: !!e.already, wrong_cinema: !!e.wrong_cinema, needs_age: !!e.needs_age, needs: e.needs || [], age_refused: !!e.age_refused });
        throw e;
      }
    }

    if (req.method === 'GET' && action === 'scan_list') {
      const f = { created_at: { gte: CatalogDB.vnIso(CatalogDB.vnToday(), '00:00') } };
      if (clean(req.query.cinema)) f.cinema_id = clean(req.query.cinema);
      return res.status(200).json({ ok: true, scans: await Store.find('ticket_scans', f, { limit: 100 }) });
    }

    // --- Đợt 12: bán vé tại quầy, ca bán vé, đối soát ca (lib/counter.js) ---
    if (/^(sale_|shift_|combo_deliver$|student_verify$|birthday_gift$|surcharge$)/.test(action)) {
      const Counter = require('../counter');
      const q = req.query || {};
      const GETS = {
        sale_board: async () => Counter.board(me, clean(q.date)), sale_show: async () => Counter.saleShow(me, q.id), sale_member: async () => ({ member: await Counter.findMember(q.q) }),
        sale_reprint: async () => ({ sale: await Counter.reprint(q.code, me) }),
        shift_list: async () => ({ shifts: await Counter.listShifts({ status: clean(q.status), days: q.days }), me_id: me.id }), shift_get: async () => ({ shift: await Counter.getShift(q.code) })
      };
      const POSTS = {
        sale_quote: async () => ({ quote: await Counter.quote(b0, me) }), sale_create: async () => ({ sale: await Counter.sell(b0, me) }), sale_pay: async () => ({ sale: await Counter.pay(b0, me) }), sale_cancel: async () => ({ sale: await Counter.abandon(b0, me) }),
        shift_open: async () => ({ shift: await Counter.openShift(b0, me) }), shift_close: async () => ({ shift: await Counter.closeShift(b0, me) }), shift_reconcile: async () => ({ shift: await Counter.reconcile(b0, me) }),
        student_verify: async () => ({ member: await Counter.verifyStudent(b0, me) }), birthday_gift: async () => ({ member: await Counter.giveBirthdayCombo(b0, me) }), surcharge: async () => ({ order: await Counter.surcharge(b0, me) }),
        combo_deliver: async () => {
          try { return { order: await Counter.deliverCombo(b0, me) }; }
          catch (e) { if (e.order) return { http: e.http, ok: false, error: e.message, order: e.order }; throw e; }
        }
      };
      const run = (req.method === 'POST' ? POSTS : GETS)[action];
      if (!run) return res.status(405).json({ error: 'Method Not Allowed' });
      const { http, ...data } = await run();
      return res.status(http || 200).json({ ok: true, ...data });
    }

    // --- Đợt 12: hủy suất, nhà phát hành, combo, tham số ---
    if (req.method === 'POST' && action === 'showtime_cancel') return res.status(200).json({ ok: true, ...(await require('../showtime-cancel').cancel(b0, me)) });
    if (req.method === 'GET' && action === 'showcancel_list') return res.status(200).json({ ok: true, shows: await require('../showtime-cancel').list(Math.min(180, Number(req.query.days) || 30)) });
    if (req.method === 'POST' && action === 'showcancel_call') return res.status(200).json({ ok: true, ...(await require('../showtime-cancel').logCall(b0, me)) });
    if (req.method === 'GET' && action === 'counter_refund_list') {
      const rows = await Store.find('refunds', { counter_method: { in: ['CASH', 'CARD'] } }, { limit: 300 });
      const orders = rows.length ? Object.fromEntries((await Store.find('orders', { code: { in: rows.map(r => r.order_code) } }, { order: null, limit: 300 })).map(o => [o.code, o])) : {};
      return res.status(200).json({ ok: true, refunds: rows.map(r => { const o = orders[r.order_code] || {}; return { code: r.code, order_code: r.order_code, amount: r.amount, status: r.status, counter_method: r.counter_method, refund_ref: r.refund_ref, created_at: r.created_at, done_at: r.done_at, pos_ref: o.pos_ref || null, customer_name: o.customer_name, cinema: o.cinema, show_date: o.show_date, show_time: o.show_time, seats: o.seats || [] }; }) });
    }
    if (req.method === 'POST' && action === 'counter_refund_paid') return res.status(200).json({ ok: true, refund: await counterRefundPaid(b0, me) });
    if (req.method === 'POST' && action === 'invoice_adjust') return res.status(200).json({ ok: true, request: await require('../einvoice').adjust(b0, me) });
    if (req.method === 'GET' && action === 'dist_list') return res.status(200).json({ ok: true, ...(await require('../distributors').list()) });
    if (req.method === 'POST' && action === 'distributor_save') return res.status(200).json({ ok: true, distributor: await require('../distributors').saveDistributor(b0) });
    if (req.method === 'POST' && action === 'contract_save') return res.status(200).json({ ok: true, contract: await require('../distributors').saveContract(b0) });
    if (req.method === 'GET' && action === 'share_report') {
      const D = require('../distributors');
      const r = await D.shareReport({ from: req.query.from, to: req.query.to, distributor: clean(req.query.distributor) || undefined });
      if (req.query.format !== 'csv') return res.status(200).json({ ok: true, ...r });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="chia-doanh-thu_${r.from}_${r.to}.csv"`);
      res.statusCode = 200;
      return res.end(D.shareCsv(r));
    }
    if (req.method === 'GET' && action === 'combo_list') return res.status(200).json({ ok: true, combos: await CatalogAdmin.listCombos() });
    if (req.method === 'POST' && action === 'combo_save') return res.status(200).json({ ok: true, combo: await CatalogAdmin.saveCombo(b0) });
    if (req.method === 'GET' && action === 'param_list') return res.status(200).json({ ok: true, params: await require('../settings').list() });
    if (req.method === 'POST' && action === 'param_save') return res.status(200).json({ ok: true, ...(await require('../settings').save(b0.values, me)) });

    // --- Danh mục phim / rạp / suất chiếu / voucher: Quản lý sửa, Kế toán và CSKH xem (Bảng 3.40) ---
    if (req.method === 'GET' && action === 'catalog') return res.status(200).json({ ok: true, ...(await CatalogAdmin.overview({ vouchers: Staff.can(me, 'promo.view') })) });
    if (req.method === 'GET' && action === 'showtime_list') {
      const q = req.query || {};
      return res.status(200).json({ ok: true, showtimes: await CatalogDB.showtimes({ cinema: clean(q.cinema) || undefined, date: clean(q.date) || undefined, includePast: true, includeInactive: true }), gap_min: Settings.get('QUANG_CAO_PHUT') + Settings.get('DON_PHONG_PHUT'), now: nowIso() });
    }
    // ---- Đợt 7: công cụ Kế toán / CSKH / Quầy (lib/backoffice.js) ----
    const BO = require('../backoffice');
    const sendCsv = (name, csv) => { res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${name}"`); res.statusCode = 200; return res.end(csv); };
    if (req.method === 'GET' && action === 'acc_summary') return res.status(200).json({ ok: true, ...(await BO.accountingSummary()) });
    if (req.method === 'GET' && action === 'payout_csv') {
      const r = await BO.payoutCsv(clean(req.query.codes).split(',').filter(Boolean), me);
      await Staff.audit(me, 'payout_csv', null, { count: r.count, amount: r.amount });
      return sendCsv(`bang-ke-chuyen-khoan-hoan-tien_${new Date().toISOString().slice(0, 10)}.csv`, r.csv);
    }
    if (req.method === 'GET' && action === 'day_list') {
      if (req.query.format === 'csv') return sendCsv(`so-quy-theo-ngay_${new Date().toISOString().slice(0, 10)}.csv`, await BO.dayCsv(31));
      return res.status(200).json({ ok: true, days: await BO.dayList(14), can_reopen: Staff.can(me, 'day.reopen') });
    }
    if (req.method === 'GET' && action === 'unmatched_list') return res.status(200).json({ ok: true, rows: await BO.unmatchedList({ days: Number(req.query.days) || 30 }) });
    if (req.method === 'GET' && action === 'day_report_list') return res.status(200).json({ ok: true, reports: await require('../day-report').reports() });
    if (req.method === 'GET' && action === 'ticket_get') {
      const t = await Store.one('support_tickets', { code: clean(req.query.code) });
      if (!t) return res.status(404).json({ ok: false, error: 'Không tìm thấy phiếu' });
      return res.status(200).json({ ok: true, ticket: t });
    }
    if (req.method === 'GET' && action === 'customer_search') return res.status(200).json({ ok: true, customers: await BO.customerSearch(req.query.q) });
    if (req.method === 'POST' && action === 'customer_birthday') return res.status(200).json({ ok: true, ...(await BO.setBirthday(b0)) });
    if (req.method === 'GET' && action === 'customer_detail') return res.status(200).json({ ok: true, ...(await BO.customerDetail(clean(req.query.id))) });
    if (req.method === 'GET' && action === 'counter_board') return res.status(200).json({ ok: true, ...(await BO.counterBoard(clean(req.query.cinema), me)) });
    // Vận hành (Đợt 5): tình trạng hệ thống, sao lưu toàn bộ dữ liệu (chỉ Quản lý)
    if (req.method === 'GET' && action === 'system_status') return res.status(200).json({ ok: true, ...(await require('../ops').status()) });
    if (req.method === 'GET' && action === 'backup') {
      const data = await require('../ops').backup();
      await Staff.audit(me, 'backup', null, { tables: Object.keys(data.tables).length });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="beta-backup_${data.created_at.slice(0, 10)}.json"`);
      res.setHeader('Cache-Control', 'no-store');
      res.statusCode = 200;
      return res.end(JSON.stringify(data));
    }
    // Hóa đơn điện tử (Đợt 4): Kế toán xem yêu cầu, xuất CSV, nhập số hóa đơn đã xuất
    if (req.method === 'GET' && action === 'invoice_list') {
      const EI = require('../einvoice');
      const rows = await EI.list({ status: clean(req.query.status) || undefined });
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="yeu-cau-hoa-don_${new Date().toISOString().slice(0, 10)}.csv"`);
        res.statusCode = 200;
        return res.end(EI.toCsv(rows));
      }
      return res.status(200).json({ ok: true, requests: rows, statuses: EI.STATUS, provider: EI.provider(), hours: EI.hours() });
    }
    if (req.method === 'POST' && action === 'invoice_issue') return res.status(200).json({ ok: true, request: await require('../einvoice').issue(b0, me) });
    if (req.method === 'POST' && action === 'invoice_cancel') return res.status(200).json({ ok: true, request: await require('../einvoice').cancel(b0, me) });
    // Thuê rạp / vé nhóm / Private Show (Đợt 3)
    if (req.method === 'GET' && action === 'event_list') {
      const E = require('../events');
      return res.status(200).json({ ok: true, requests: await E.adminList({ status: clean(req.query.status) || undefined }), kinds: E.KINDS, statuses: E.STATUS });
    }
    if (req.method === 'POST' && action === 'event_update') return res.status(200).json({ ok: true, request: await require('../events').update(b0, me) });
    // Đánh giá phim (Đợt 2): CSKH / Quản lý ẩn đánh giá vi phạm
    if (req.method === 'GET' && action === 'review_list') return res.status(200).json({ ok: true, reviews: await require('../reviews').adminList(req.query || {}) });
    if (req.method === 'POST' && action === 'review_hide') return res.status(200).json({ ok: true, review: await require('../reviews').setHidden(clean(b0.id), b0.hidden !== false, me) });
    if (req.method === 'GET' && action === 'post_list') return res.status(200).json({ ok: true, posts: await require('../posts').adminList(), types: require('../posts').TYPES });
    if (req.method === 'POST' && action === 'post_save') return res.status(200).json({ ok: true, post: await require('../posts').save(b0) });
    if (req.method === 'POST' && action === 'post_delete') return res.status(200).json(await require('../posts').remove(b0.id));
    // Đợt 10: banner trang chủ + tải ảnh lên
    if (req.method === 'GET' && action === 'banner_list') return res.status(200).json({ ok: true, banners: await require('../banners').adminList() });
    if (req.method === 'POST' && action === 'banner_save') return res.status(200).json({ ok: true, banner: await require('../banners').save(b0) });
    if (req.method === 'POST' && action === 'banner_delete') return res.status(200).json(await require('../banners').remove(b0.id));
    if (req.method === 'POST' && action === 'media_upload') return res.status(200).json({ ok: true, ...(await require('../media').upload(b0)) });
    if (req.method === 'GET' && action === 'pricing') return res.status(200).json({ ok: true, ...(await CatalogAdmin.pricingOverview()) });
    if (req.method === 'POST' && action === 'ticket_type_save') return res.status(200).json({ ok: true, ticket_type: await CatalogAdmin.saveTicketType(b0) });
    if (req.method === 'POST' && action === 'price_rule_save') return res.status(200).json({ ok: true, rule: await CatalogAdmin.savePriceRule(b0) });
    if (req.method === 'POST' && action === 'price_rule_delete') return res.status(200).json(await CatalogAdmin.deletePriceRule(b0.id));
    if (req.method === 'POST' && action === 'holiday_save') return res.status(200).json({ ok: true, holiday: await CatalogAdmin.saveHoliday(b0) });
    if (req.method === 'POST' && action === 'holiday_delete') return res.status(200).json(await CatalogAdmin.deleteHoliday(b0.date));
    if (req.method === 'POST' && action === 'movie_save') {
      const movie = await CatalogAdmin.saveMovie(b0);
      return res.status(200).json({ ok: true, movie, warning: movie.status === 'HIDDEN' ? await CatalogAdmin.closeWarning({ movie_id: movie.id }, 'Phim đã ẩn') : undefined });
    }
    if (req.method === 'POST' && action === 'cinema_save') {
      const cinema = await CatalogAdmin.saveCinema(b0);
      return res.status(200).json({ ok: true, cinema, warning: cinema.active === false ? await CatalogAdmin.closeWarning({ cinema_id: cinema.id }, 'Rạp tạm đóng') : undefined });
    }
    // Email ưu đãi theo nhóm khách (Đợt 6) – chỉ khách đồng ý nhận
    if (req.method === 'GET' && action === 'campaign_list') { const C = require('../campaigns'); return res.status(200).json({ ok: true, campaigns: await C.list(), segments: C.SEGMENTS, mail_ready: require('../mailer').isConfigured() }); }
    if (req.method === 'POST' && action === 'campaign_preview') return res.status(200).json({ ok: true, ...(await require('../campaigns').preview(b0)) });
    if (req.method === 'POST' && action === 'campaign_create') { const c = await require('../campaigns').create(b0, me); return res.status(200).json({ ok: true, id: c.id, total: c.recipients.length }); }
    if (req.method === 'POST' && action === 'campaign_step') return res.status(200).json({ ok: true, campaign: await require('../campaigns').step(b0.id) });
    if (req.method === 'POST' && action === 'showtime_copy') return res.status(200).json({ ok: true, ...(await CatalogAdmin.copyShowtimes(b0)) });
    if (req.method === 'GET' && action === 'schedule_insights') return res.status(200).json({ ok: true, rows: await CatalogAdmin.scheduleInsights(clean(req.query.cinema)) });
    if (req.method === 'POST' && action === 'room_save') return res.status(200).json({ ok: true, room: await CatalogAdmin.saveRoom(b0) });
    if (req.method === 'POST' && action === 'showtime_create') return res.status(200).json({ ok: true, ...(await CatalogAdmin.createShowtimes(b0)) });
    if (req.method === 'POST' && action === 'showtime_update') return res.status(200).json({ ok: true, showtime: await CatalogAdmin.updateShowtime(b0) });
    if (req.method === 'POST' && action === 'voucher_save') return res.status(200).json({ ok: true, voucher: await CatalogAdmin.saveVoucher(b0) });

    // --- Quản lý: nhân sự & nhật ký ---
    if (req.method === 'GET' && action === 'staff_list') {
      const rows = await Store.find('staff', {}, { order: 'created_at', asc: true, limit: 500 });
      return res.status(200).json({ ok: true, staff: rows.map(Staff.publicStaff), roles: Staff.ROLES });
    }
    if (req.method === 'POST' && action === 'staff_create') {
      return res.status(200).json({ ok: true, staff: await Staff.create(b0) });
    }
    if (req.method === 'POST' && action === 'staff_update') {
      return res.status(200).json({ ok: true, staff: await Staff.update(clean(b0.id), { full_name: b0.full_name, role: b0.role, active: b0.active, password: b0.password || undefined }, me) });
    }
    if (req.method === 'GET' && action === 'audit') {
      return res.status(200).json({ ok: true, roles: Staff.ROLES, logs: await Store.find('audit_logs', {}, { limit: 300 }) });
    }
    if (req.method === 'GET' && action === 'overview') {
      const tickets = await Store.find('support_tickets', { status: { neq: 'RESOLVED' } }, { limit: 200 });
      const pipeline = await Store.find('refunds', { status: { in: ['MANUAL_REVIEW', 'FORM_SUBMITTED', 'CS_APPROVED', 'ACC_RETURNED', 'PAID_OUT', 'RETRYING', 'REQUESTED'] } }, { limit: 300 });
      // Hồ sơ thủ công đã hoàn tất gần đây (bộ lọc "Hoàn tất")
      pipeline.push(...await Store.find('refunds', { status: 'DONE', is_manual: true }, { limit: 50 }));
      // Khoản hoàn tại quầy có danh sách riêng (Kế toán xác nhận phiếu chi), không qua biểu mẫu của khách
      for (let i = pipeline.length - 1; i >= 0; i--) if (pipeline[i].counter_method) pipeline.splice(i, 1);
      // CSKH và Kế toán cần thấy tiền thực nhận, số tối đa còn phải hoàn của đơn để đối chiếu với số tiền hồ sơ
      const active = pipeline.filter(x => x.status !== 'DONE'), limits = await RefundLimit.limits(active);
      for (const r of active) if (limits[r.code]) { r.received = limits[r.code].received; r.max_amount = limits[r.code].max; }
      const orders = await Store.find('orders', {}, { limit: 40 });
      const logs = await Store.find('gateway_logs', {}, { limit: 60 });
      return res.status(200).json({
        ok: true, live_db: Store.isLive(), sandbox: !Store.isLive() || process.env.ALLOW_SANDBOX === '1', me: Staff.publicStaff(me), config: Flow.CONFIG, schedule: Flow.TIER1_SCHEDULE,
        alerts: await alerts(),
        tickets: tickets.map(t => ({ ...t, context: undefined, has_context: !!t.context })),
        refunds: pipeline.map(r => ({ ...r, receipt_url: undefined, has_receipt: !!r.receipt_url })),
        return_reasons: RETURN_REASONS,
        orders: orders.map(o => ({ code: o.code, status: o.status, label: Flow.STATUS_LABEL[o.status], total: o.total, paid_amount: o.paid_amount, created_at: o.created_at, seats: o.seats, movie_key: o.movie_key })),
        logs
      });
    }

    if (req.method === 'GET' && action === 'order') {
      const code = clean(req.query.code).toUpperCase();
      const order = await Store.one('orders', { code });
      if (!order) return res.status(404).json({ error: 'Không tìm thấy đơn ' + code });
      // Quầy (không có quyền xem hoàn tiền): chỉ phần cần để soát / chỉ chỗ – SĐT che ngay trên máy chủ, không email,
      // không tài khoản nhận hoàn, phiếu hỗ trợ, giao dịch, thư đã gửi, nhật ký cổng thanh toán
      if (!Staff.can(me, 'refund.view')) {
        const v = await Flow.view(order), p = String(order.phone || '');
        return res.status(200).json({ ok: true,
          view: { status: v.status, status_label: v.status_label, checked_in_at: v.checked_in_at || null },
          context: { order: { code: order.code, kind: order.kind || 'TICKET', movie_key: order.movie_key, cinema: order.cinema, show_date: order.show_date, show_time: order.show_time,
            seats: order.seats || [], customer_name: order.customer_name, phone: p ? p.slice(0, 3) + ' ••• ' + p.slice(-3) : '' } },
          refunds: [], tickets: [], logs: [], transactions: [], notifications: [] });
      }
      const refunds = await Store.find('refunds', { order_code: code }, { asc: true });
      return res.status(200).json({
        ok: true, view: await Flow.view(order), context: await Flow.buildContext(order),
        refunds, tickets: await Store.find('support_tickets', { order_code: code }),
        logs: await Store.find('gateway_logs', { order_code: code }, { limit: 100 }),
        transactions: await Store.find('bank_transactions', { code }, { asc: true }),
        notifications: await Store.find('notifications', { order_code: code }, { limit: 100 })
      });
    }

    if (req.method === 'GET' && action === 'report') {
      const from = req.query.from ? new Date(req.query.from + 'T00:00:00+07:00').toISOString() : new Date(Date.now() - 24 * 3600e3).toISOString();
      const to = req.query.to ? new Date(req.query.to + 'T23:59:59+07:00').toISOString() : nowIso();
      const rep = await report(from, to);
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="doi-soat_${String(req.query.from || 'hom-nay')}_${String(req.query.to || '')}.csv"`);
        res.statusCode = 200;
        return res.end(toCsv(rep));
      }
      return res.status(200).json({ ok: true, ...rep });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
    const b = req.body || {};

    if (action === 'run_job') {
      return res.status(200).json({ ok: true, ...(await Flow.runJob({ force: !!b.force })) });
    }

    // Nhân viên gửi NHIỀU hồ sơ sang Kế toán một lần (lọc ở màn hình "Hoàn tiền thủ công")
    if (action === 'send_to_accounting') {
      const actor = me;
      const codes = (Array.isArray(b.refund_codes) ? b.refund_codes : []).map(clean).filter(Boolean).slice(0, 100);
      if (!codes.length) return res.status(400).json({ error: 'Chưa chọn hồ sơ nào' });
      const results = [];
      for (const code of codes) {
        try {
          const { rf, order } = await getRefund(code);
          await sendToAccounting(rf, order, clean(b.note).slice(0, 500), actor);
          results.push({ code, ok: true });
        } catch (e) {
          results.push({ code, ok: false, error: e.message });
        }
      }
      return res.status(200).json({ ok: true, sent: results.filter(r => r.ok).length, results });
    }

    // Kế toán kiểm tra lại: KHÔNG ĐẠT -> trả hồ sơ về nhân viên kèm lý do
    if (action === 'accounting_reject') {
      const actor = me;
      const { rf, order } = await getRefund(b.refund_code);
      const reason = RETURN_REASONS[clean(b.reason)];
      if (!reason) return res.status(400).json({ error: 'Chọn lý do trả về' });
      const note = clean(b.note).slice(0, 500);
      if (clean(b.reason) === 'OTHER' && !note) return res.status(400).json({ error: 'Ghi rõ lý do khi chọn "Khác"' });
      const accNote = reason + (note ? ': ' + note : '');
      const [u] = await Store.update('refunds', { id: rf.id, status: 'CS_APPROVED' }, {
        status: 'ACC_RETURNED', acc_note: accNote, acc_returned_at: nowIso(), returned_count: (rf.returned_count || 0) + 1,
        reconciled_at: null, review_log: logEntry(rf, 'KẾ TOÁN', actor, 'Trả về nhân viên', accNote)
      });
      if (!u) return res.status(409).json({ error: 'Hồ sơ không ở bước chờ Kế toán (có thể đã được xử lý)' });
      await Flow.addHistory(order, `Kế toán (${actor.full_name}) trả hồ sơ ${rf.code} về nhân viên: ${accNote}`);
      await Flow.updateMoneyTickets(order, u, { status: 'OPEN', decision: 'ACC_RETURNED' });
      return res.status(200).json({ ok: true, refund: u });
    }

    // CSKH sửa hồ sơ ghi hoàn nhiều hơn số tiền đơn còn phải hoàn
    if (action === 'refund_adjust') return res.status(200).json({ ok: true, ...(await adjustRefund(b, me)) });

    // CSKH đối chiếu biểu mẫu hoàn tiền với log cổng thanh toán (SOP 6.5.1, bước 2)
    if (action === 'decide') {
      const { rf, order } = await getRefund(b.refund_code);
      if (!['FORM_SUBMITTED', 'MANUAL_REVIEW', 'ACC_RETURNED'].includes(rf.status)) return res.status(409).json({ error: 'Hồ sơ không ở bước chờ CSKH đối chiếu' });
      const note = clean(b.note).slice(0, 500);
      if (b.decision === 'CAN_HOAN_TIEN') {
        if (!Staff.can(me, 'refund.send')) return res.status(403).json({ error: 'Vai trò này không được gửi hồ sơ sang Kế toán' });
        const u = await sendToAccounting(rf, order, note, me);
        return res.status(200).json({ ok: true, refund: u });
      }
      if (b.decision === 'NGOAI_LE') {
        const [u] = await Store.update('refunds', { id: rf.id, status: rf.status }, {
          status: 'MANUAL_REVIEW', cs_decision: 'NGOAI_LE', cs_note: note || 'Thông tin chưa đầy đủ hoặc ảnh biên lai không rõ',
          review_log: logEntry(rf, 'NHÂN VIÊN', me, 'Yêu cầu khách bổ sung', note)
        });
        if (!u) return res.status(409).json({ error: 'Hồ sơ vừa được người khác xử lý' });
        await Flow.addHistory(order, 'CSKH: thông tin nhận hoàn tiền chưa hợp lệ – nhắc khách cập nhật');
        await Flow.notify(order, 'REFUND_FORM', 'Vui lòng cập nhật biểu mẫu hoàn tiền',
          `CSKH cần bạn cập nhật lại thông tin nhận hoàn tiền cho đơn ${order.code}: ${u.cs_note}`);
        await Flow.updateMoneyTickets(order, u, { status: 'WAITING_CUSTOMER', decision: 'NGOAI_LE' });
        return res.status(200).json({ ok: true, refund: u });
      }
      return res.status(400).json({ error: 'decision phải là CAN_HOAN_TIEN hoặc NGOAI_LE' });
    }

    if (action === 'remind') {
      const { rf, order } = await getRefund(b.refund_code);
      await Flow.notify(order, 'REFUND_FORM', 'Nhắc: bổ sung thông tin nhận hoàn tiền',
        `Đơn ${order.code} đang chờ bạn điền biểu mẫu nhận hoàn ${vnd(rf.amount)}. Vào mục Theo dõi đơn hàng để hoàn tất.`, ['EMAIL', 'SMS', 'WEB']);
      return res.status(200).json({ ok: true });
    }

    // Kế toán chi hoàn thủ công (SOP 6.5.2) – từng hồ sơ hoặc hàng loạt sau khi chuyển khoản theo lô
    if (action === 'accounting_paid') return res.status(200).json({ ok: true, refund: await markPaid(b.refund_code, b.refund_ref, me) });
    if (action === 'accounting_paid_batch') {
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 100);
      if (!items.length) return res.status(400).json({ error: 'Chưa chọn hồ sơ nào' });
      const results = [];
      for (const it of items) {
        try { await markPaid(it.refund_code, it.refund_ref || b.batch_ref, me); results.push({ code: it.refund_code, ok: true }); }
        catch (e) { results.push({ code: it.refund_code, ok: false, error: e.message }); }
      }
      return res.status(200).json({ ok: true, paid: results.filter(r => r.ok).length, results });
    }
    // Chốt sổ ngày (Đợt 7)
    if (action === 'day_close') return res.status(200).json({ ok: true, closing: await require('../backoffice').closeDay(clean(b.date), clean(b.note), me) });
    if (action === 'unmatched_attach') return res.status(200).json({ ok: true, ...(await require('../day-report').attach(b, me)) });
    if (action === 'unmatched_close') return res.status(200).json({ ok: true, ...(await require('../day-report').close(b, me)) });
    if (action === 'day_report_run') return res.status(200).json({ ok: true, report: await require('../day-report').run({ date: clean(b.date) || undefined, force: true }) });
    if (action === 'day_reopen') return res.status(200).json(await require('../backoffice').reopenDay(clean(b.date), clean(b.note)));
    // CSKH: nhận xử lý phiếu, ghi chú nội bộ, gửi lại vé
    if (action === 'ticket_assign') return res.status(200).json({ ok: true, ticket: await require('../backoffice').assignTicket(clean(b.ticket_code), me, !!b.release) });
    if (action === 'ticket_note') return res.status(200).json({ ok: true, ticket: await require('../backoffice').noteTicket(clean(b.ticket_code), b.note, me) });
    if (action === 'staff_resend_ticket') return res.status(200).json({ ok: true, ...(await require('../backoffice').resendTicket(clean(b.code), me)) });

    // CSKH xác nhận hoàn tất -> REFUNDED + thông báo kết quả cuối
    if (action === 'confirm_done') {
      const { rf, order } = await getRefund(b.refund_code);
      const [u] = await Store.update('refunds', { id: rf.id, status: 'PAID_OUT' }, { status: 'DONE', is_manual: true, done_at: nowIso() });
      if (!u) return res.status(409).json({ error: 'Kế toán chưa xác nhận đã chi hoàn' });
      let o = order;
      o = await finishRefund(order, `Hoàn tiền thủ công hoàn tất ${vnd(u.amount)} (mã GD ${u.refund_ref})`);
      await Flow.notify(o, 'REFUNDED', 'Hoàn tiền thành công',
        `Beta Cinemas đã hoàn ${vnd(u.amount)} cho đơn ${o.code} về tài khoản ${u.bank_name} ${Flow.maskAcc(u.acc_number)} (mã GD ${u.refund_ref}).`);
      // Đơn còn khoản hoàn khác chưa xong thì phiếu vẫn mở để CSKH làm tiếp
      if (!(await Flow.openRefunds(o))) await Flow.updateMoneyTickets(o, u, { status: 'RESOLVED', decision: 'DONE' });
      return res.status(200).json({ ok: true, refund: u });
    }

    // CSKH trả lời khách trên phiếu (khách thấy ở support.html > Phiếu hỗ trợ của tôi)
    if (action === 'ticket_reply') {
      const t = await Store.one('support_tickets', { code: clean(b.ticket_code) });
      if (!t) return res.status(404).json({ error: 'Không tìm thấy phiếu' });
      const message = clean(b.message).slice(0, 1000);
      if (message.length < 2) return res.status(400).json({ error: 'Nhập nội dung trả lời' });
      if (b.close) checkCanClose(t);
      const replies = [...(Array.isArray(t.replies) ? t.replies : []), { at: nowIso(), from: 'STAFF', name: me.full_name, staff_id: me.id, message }].slice(-100);
      const [u] = await Store.update('support_tickets', { code: t.code }, { replies, status: b.close ? 'RESOLVED' : 'WAITING_CUSTOMER', updated_at: nowIso() });
      // Phiếu của khách có tài khoản: báo cả qua email như giao diện đã ghi
      const c = t.customer_id ? await Store.one('customers', { id: t.customer_id }).catch(() => null) : null;
      const mail = c && c.email && !c.deleted_at ? await Mailer.send({ to: c.email, title: 'Trả lời yêu cầu hỗ trợ ' + t.code, message: `${message}\n\nXem và trả lời tại mục Hỗ trợ > Phiếu hỗ trợ của tôi trên website Beta Cinemas.` }) : { sent: false };
      return res.status(200).json({ ok: true, ticket: u, emailed: !!mail.sent });
    }

    if (action === 'resolve_ticket') {
      const cur = await Store.one('support_tickets', { code: clean(b.ticket_code) });
      if (!cur) return res.status(404).json({ error: 'Không tìm thấy phiếu' });
      checkCanClose(cur);
      const note = clean(b.note).slice(0, 500);
      if (note.length < 3) return res.status(400).json({ error: 'Ghi kết quả xử lý (ít nhất 3 ký tự) trước khi đóng phiếu' });
      const [t] = await Store.update('support_tickets', { id: cur.id }, { status: 'RESOLVED', note, updated_at: nowIso() });
      return res.status(200).json({ ok: true, ticket: t });
    }

    return res.status(400).json({ error: 'Hành động không hỗ trợ: ' + action });
  } catch (e) {
    return fail(res, e);
  }
};
