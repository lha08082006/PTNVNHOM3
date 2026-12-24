// lib/day-report.js - Đợt 13: tổng kết cuối ngày (khóa luận Hình 3.3, quy tắc ĐX-14)
//   1. Lấy bảng kê tiền vào của ngày từ SePay. Khoản nào web chưa ghi nhận (webhook bị mất) thì ghi nhận ngay:
//      có mã đơn -> xử lý như webhook đến muộn; không có mã đơn -> ngoại lệ "Chờ xử lý".
//   2. Khoản đã ghi nhận mà lệch số tiền với bảng kê -> phiếu "Dữ liệu lệch" (đơn và vé giữ nguyên).
//   3. Lập báo cáo (khoản khớp, thu trùng, ngoại lệ) và gửi email cho Kế toán.
// Kế toán gắn khoản tiền chưa khớp vào đúng đơn, hoặc ghi kết quả xử lý rồi đóng ngoại lệ.
// Ngoại lệ chưa đóng có mặt trong mọi báo cáo sau đó, dù đã qua bao nhiêu ngày.
const Store = require('./store');
const Flow = require('./flow');
const Gateway = require('./gateway');
const CatalogDB = require('./catalog-db');
const Mailer = require('./mailer');
const Ops = require('./ops');

const STATE = 'day-reports';
const KEEP = 31;
const httpError = (msg, http) => Object.assign(new Error(msg), { http });
const iso = (d) => new Date(d).toISOString();
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + 'đ';
const dmy = (d) => d.split('-').reverse().join('/');

async function openTicketOf(ref) {
  return (await Store.find('support_tickets', { type: 'UNMATCHED_TX' }, { limit: 5000 }))
    .find(t => ((t.context || {}).transaction || {}).reference_code === ref) || null;
}

// Đối chiếu bảng kê của ngân hàng với sổ cái. Trả về null khi không lấy được bảng kê (chưa có khóa API, SePay lỗi).
async function compareStatement(date, now) {
  const rows = await Gateway.statement(CatalogDB.vnIso(date, '00:00'), CatalogDB.vnIso(CatalogDB.addDays(date, 1), '00:00'));
  if (!rows) return null;
  const out = { total: rows.length, recovered: [], mismatched: [] };
  for (const r of rows) {
    const known = await Store.one('bank_transactions', { reference_code: r.referenceCode });
    if (!known) {
      const done = await Flow.handleIncomingTransfer(r, now);
      out.recovered.push({ reference_code: r.referenceCode, amount: r.transferAmount, order_code: done.code || null, result: done.result });
    } else if (Number(known.amount) !== r.transferAmount) {
      out.mismatched.push({ reference_code: r.referenceCode, statement: r.transferAmount, recorded: Number(known.amount), order_code: known.code || null });
      const order = known.code ? await Store.one('orders', { code: known.code }) : null;
      if (order) await Flow.openTicket(order, { type: 'DATA_MISMATCH', summary: `Bảng kê ngân hàng ghi ${vnd(r.transferAmount)} nhưng web ghi ${vnd(known.amount)} (mã GD ${r.referenceCode})` });
    }
  }
  return out;
}

async function openExceptions() {
  const rows = await Store.find('bank_transactions', { result: 'UNMATCHED' }, { order: 'transaction_date', asc: true, limit: 5000 });
  if (!rows.length) return [];
  const closed = new Set((await Store.find('support_tickets', { type: 'UNMATCHED_TX', status: 'RESOLVED' }, { limit: 5000 })).map(t => ((t.context || {}).transaction || {}).reference_code));
  return rows.filter(x => !closed.has(x.reference_code)).map(x => ({ reference_code: x.reference_code, amount: Number(x.amount || 0), transaction_date: x.transaction_date, content: x.content || '' }));
}

const reports = async () => ((await Ops.getState(STATE)) || { value: {} }).value.list || [];

async function run({ date, force = false } = {}, now = new Date()) {
  const today = new Date(now.getTime() + 7 * 3600e3).toISOString().slice(0, 10);
  const d = date || CatalogDB.addDays(today, -1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d >= today) throw httpError('Chỉ lập được báo cáo cho ngày đã kết thúc', 400);
  const before = await reports();
  const old = before.find(r => r.date === d);
  if (old && !force) return { ...old, skipped: true };

  let statement = null, statement_error = null;
  try { statement = await compareStatement(d, now); } catch (e) { statement_error = e.message; }
  const from = CatalogDB.vnIso(d, '00:00'), to = CatalogDB.vnIso(CatalogDB.addDays(d, 1), '00:00');
  const txs = await Store.find('bank_transactions', { transfer_type: 'in', transaction_date: { gte: from, lt: to } }, { order: null, limit: 50000 });
  const matched = txs.filter(t => t.result !== 'UNMATCHED');
  const refs = new Set(txs.map(t => t.reference_code));
  const dup = (await Store.find('refunds', { reason: 'DUPLICATE', created_at: { gte: from } }, { order: null, limit: 5000 })).filter(r => String(r.tx_refs || '').split('+').some(x => refs.has(x)));
  const exceptions = await openExceptions();
  const sum = (rows) => rows.reduce((s, r) => s + Number(r.amount || 0), 0);
  const report = {
    date: d, created_at: iso(now), statement: statement && { total: statement.total, recovered: statement.recovered.length }, statement_error,
    matched: matched.length, matched_amount: sum(matched), duplicates: dup.length, duplicates_amount: sum(dup),
    mismatched: statement ? statement.mismatched : [], exceptions: exceptions.length, exceptions_amount: sum(exceptions)
  };
  const lines = [
    `Khoản khớp với đơn: ${report.matched} khoản, ${vnd(report.matched_amount)}.`,
    `Khoản thu trùng đã lập lệnh hoàn: ${report.duplicates} khoản, ${vnd(report.duplicates_amount)}.`,
    `Khoản lệch số tiền với bảng kê: ${report.mismatched.length} khoản${report.mismatched.length ? ' (' + report.mismatched.map(m => m.reference_code).join(', ') + ')' : ''}.`,
    `Ngoại lệ chờ xử lý (gồm cả các ngày trước): ${report.exceptions} khoản, ${vnd(report.exceptions_amount)}.`,
    ...exceptions.slice(0, 30).map(x => `- ${x.reference_code}: ${vnd(x.amount)}, nội dung "${x.content.slice(0, 80)}"`),
    statement ? `Bảng kê ngân hàng có ${report.statement.total} khoản tiền vào, ${report.statement.recovered} khoản web chưa nhận được thông báo và vừa được bổ sung.`
      : 'Chưa đối chiếu được với bảng kê ngân hàng' + (statement_error ? ` (${statement_error})` : ' (chưa cấu hình khóa API SePay)') + '.',
    'Xử lý ngoại lệ ở trang quản trị, tab Kế toán, mục "Tiền vào không khớp đơn".'
  ];
  report.message = lines.join('\n');
  const to_ = (await Store.find('staff', { role: 'ACCOUNTANT' }, { order: null, limit: 50 })).filter(s => s.active !== false).map(s => s.email);
  report.sent = 0;
  for (const email of to_) {
    const r = await Mailer.send({ to: email, title: 'Tổng kết ngày ' + dmy(d), message: report.message }).catch(() => ({ sent: false }));
    if (r.sent) report.sent++;
  }
  await Ops.setState(STATE, { list: [report, ...before.filter(r => r.date !== d)].sort((a, b) => b.date.localeCompare(a.date)).slice(0, KEEP) });
  return report;
}

async function unmatchedTx(ref) {
  const tx = await Store.one('bank_transactions', { reference_code: String(ref || '').trim() });
  if (!tx) throw httpError('Không tìm thấy khoản tiền', 404);
  if (tx.result !== 'UNMATCHED') throw httpError('Khoản tiền này đã được gắn với đơn ' + (tx.code || ''), 409);
  const ticket = await openTicketOf(tx.reference_code);
  if (ticket && ticket.status === 'RESOLVED') throw httpError('Ngoại lệ này đã đóng', 409);
  return { tx, ticket };
}
async function closeTicket(tx, ticket, note, staff) {
  const patch = { status: 'RESOLVED', decision: 'MANUAL', note: `${staff.full_name}: ${note}`.slice(0, 500), updated_at: iso(Date.now()) };
  if (ticket) return (await Store.update('support_tickets', { id: ticket.id }, patch))[0];
  return Store.insert('support_tickets', { code: Flow.genCode('CS-', 6), type: 'UNMATCHED_TX', priority: 'HIGH', summary: `Tiền vào ${vnd(tx.amount)} (mã GD ${tx.reference_code}) không khớp đơn nào`,
    context: { transaction: { reference_code: tx.reference_code, amount: tx.amount, content: tx.content, transaction_date: tx.transaction_date } }, ...patch });
}

// Gắn khoản tiền vào đơn: sau đó đi đúng đường của một webhook đến muộn (xuất vé nếu còn giữ ghế, không thì hoàn tiền)
async function attach(b, staff, now = new Date()) {
  const { tx, ticket } = await unmatchedTx(b.reference_code);
  const code = String(b.order_code || '').trim().toUpperCase();
  const order = await Store.one('orders', { code });
  if (!order) throw httpError('Không tìm thấy đơn ' + (code || '(chưa nhập mã)'), 404);
  if (['REFUND_REQUESTED', 'MANUAL_REVIEW'].includes(order.status)) throw httpError('Đơn đang hoàn tiền. Chờ hoàn xong rồi gắn khoản này để hệ thống hoàn tiếp.', 409);
  const [u] = await Store.update('bank_transactions', { reference_code: tx.reference_code, result: 'UNMATCHED' },
    { code: order.code, order_id: order.id, result: 'MATCHED', note: `${staff.full_name} gắn vào đơn (nội dung chuyển khoản không có mã đơn)` });
  if (!u) throw httpError('Khoản tiền vừa được người khác xử lý', 409);
  await Flow.addHistory(order, `${staff.full_name} gắn khoản tiền ${vnd(tx.amount)} (mã GD ${tx.reference_code}) vào đơn`);
  await closeTicket(tx, ticket, 'gắn vào đơn ' + order.code, staff);
  const after = await Flow.tick(await Store.one('orders', { id: order.id }), { phase: 'WEBHOOK' }, now);
  const status = (after || await Store.one('orders', { id: order.id })).status;
  return { order_code: order.code, status, status_label: Flow.STATUS_LABEL[status] || status };
}

// Không gắn được với đơn nào: ghi kết quả (đã trả lại người chuyển, số chứng từ…) rồi đóng ngoại lệ
async function close(b, staff) {
  const note = String(b.note || '').trim();
  if (note.length < 5) throw httpError('Ghi kết quả xử lý (ít nhất 5 ký tự)', 400);
  const { tx, ticket } = await unmatchedTx(b.reference_code);
  return { reference_code: tx.reference_code, ticket: await closeTicket(tx, ticket, note, staff) };
}

module.exports = { run, reports, attach, close };
