// lib/customer-cancel.js - Đợt 15 (ĐX-10, ĐX-21): khách tự hủy vé đã mua trực tuyến
//   Xem trước (không có confirm): kiểm tra điều kiện, báo tiền hoàn, điểm trả lại, lượt hủy còn lại.
//   Xác nhận: khóa đơn (customer_cancel_at) -> xét lại điều kiện -> nhả ghế, xử lý điểm, lập hồ sơ hoàn tiền.
// customer_cancel_at là khóa: đơn đang khóa thì quầy không soát vé, không giao combo, không thu chênh lệch được nữa.
// cancel_reason = KHACH_HUY chỉ ghi khi hủy thành công. Máy chủ dừng giữa chừng thì sweep() làm tiếp.
const Store = require('./store');
const Flow = require('./flow');
const Points = require('./points');
const Ticket = require('./ticket');
const Settings = require('./settings');
const CatalogDB = require('./catalog-db');
const Gateway = require('./gateway');
const BankAccount = require('./bank-account');
const { adjustInvoice } = require('./showtime-cancel');

const PAID = ['CONFIRMED', 'CONFIRMED_LATE'];
const REASON = 'KHACH_HUY';
const iso = (d) => new Date(d).toISOString();
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + '\u00a0đ';
const no = (msg) => Object.assign(new Error(msg), { http: 409 });
const txsOf = (o) => Store.find('bank_transactions', { code: o.code, transfer_type: 'in' }, { order: 'transaction_date', asc: true });

// Số đơn khách đã tự hủy trong tháng dương lịch này (giờ Việt Nam), không kể đơn đang xét và đơn do rạp hủy suất
async function usedThisMonth(o, now) {
  const from = CatalogDB.vnIso(CatalogDB.vnParts(iso(now)).date.slice(0, 8) + '01', '00:00');
  const rows = await Store.find('orders', { user_id: o.user_id, customer_cancel_at: { gte: from } }, { order: null, limit: 200 });
  return rows.filter(r => r.id !== o.id && (r.cancel_reason === REASON || PAID.includes(r.status))).length;
}

// Còn mấy lượt tự hủy trong tháng (BetaBot trả lời khách, trang Tài khoản)
async function left(userId, now = new Date()) {
  const { tier } = await Points.tierOfCustomer(userId, now);
  return Math.max(0, tier.cancels - await usedThisMonth({ id: null, user_id: userId }, now));
}

// Thiếu điều kiện nào thì nêu đúng điều kiện đó
async function assertAllowed(o, now) {
  if (o.channel === 'QUAY') throw no('Vé mua tại quầy không hủy trực tuyến được.');
  if (o.kind === 'FNB') throw no('Đơn bắp nước không áp dụng hủy vé.');
  if (!PAID.includes(o.status)) throw no('Chỉ hủy được đơn đã thanh toán và còn hiệu lực.');
  const show = await Flow.showOf(o);
  if (show && show.cancelled_at) throw no('Suất chiếu đã bị rạp hủy. Beta Cinemas hoàn tiền cho đơn này nên bạn không cần hủy vé.');
  const starts = (show && show.starts_at) || o.show_at, limit = Settings.get('HAN_HUY_VE_PHUT');
  if (!starts || new Date(starts).getTime() - now.getTime() < limit * 60000) throw no(`Chỉ hủy được vé trước giờ chiếu ít nhất ${limit} phút.`);
  if (await Ticket.lastCheckin(o.id)) throw no('Vé đã được soát nên không hủy được.');
  if (o.combo_delivered_at) throw no('Combo của đơn đã được giao nên không hủy được.');
  if (o.surcharge_at) throw no('Đơn đã thu chênh lệch vé ưu đãi tại quầy nên không hủy trực tuyến được.');
  const { tier } = await Points.tierOfCustomer(o.user_id, now);
  const used = await usedThisMonth(o, now);
  if (used >= tier.cancels) throw no(`Bạn đã dùng hết ${tier.cancels} lượt hủy vé của tháng này (hạng ${tier.label}).`);
  return { tier: tier.label, cancels_limit: tier.cancels, cancels_left: tier.cancels - used };
}

async function preview(o, now) {
  const rights = await assertAllowed(o, now);
  const points = await Points.previewCancel(o, now);
  const txs = await txsOf(o);
  const received = (await Flow.refundParts(o, txs, REASON)).reduce((s, p) => s + p.amount, 0);
  const amount = received - points.deduct;
  if (!(amount > 0)) throw no('Đơn này không có khoản tiền nào để hoàn. Vui lòng gửi yêu cầu ở Trung tâm hỗ trợ.');
  return { code: o.code, ...rights, received, amount, deduct: points.deduct, points_returned: points.returned, points_clawed: points.clawed,
    eta: await eta(o, txs) };
}
// Nói trước cho khách tiền về đâu: ví / thẻ thì về nguồn; chuyển khoản VietQR thì vào tài khoản khách lưu hoặc nhập sau khi hủy
async function eta(o, txs) {
  if (Gateway.canAutoRefund(txs)) return `Lệnh hoàn về nguồn thanh toán được gửi trong tối đa ${Settings.get('HOAN_TU_DONG_TOI_DA_GIO')} giờ, tiền thường về sau 3–7 ngày làm việc.`;
  const acc = await BankAccount.get(o.user_id).catch(() => null);
  return acc ? `Tiền được chuyển vào tài khoản bạn đã lưu (${acc.bank_name} ${Flow.maskAcc(acc.acc_number)}) trong 3–7 ngày làm việc.`
    : 'Sau khi hủy, bạn nhập tài khoản nhận tiền và ảnh biên lai ở trang đơn hàng. Tiền về sau 3–7 ngày làm việc.';
}

const unlock = (o) => Store.update('orders', { id: o.id, status: { in: PAID }, cancel_reason: { is: null } }, { customer_cancel_at: null });

// Đơn đã khóa -> hủy thật. Trả về đơn mới; điều kiện vừa mất thì mở khóa và báo lý do.
async function finish(o, now) {
  if (PAID.includes(o.status)) {
    try { await assertAllowed(o, now); } catch (e) { if (e.http) await unlock(o); throw e; }
    const t = await Flow.transition(o, 'REFUND_REQUESTED', { cancel_reason: REASON }, 'Khách tự hủy vé – vé hết hiệu lực, chuyển hoàn tiền');
    if (!t) { await unlock(o); throw no('Đơn vừa được xử lý ở nơi khác. Tải lại trang để xem.'); }
    o = t;
  }
  await Store.remove('seat_holds', { order_id: o.id });
  const { deduct, returned } = await Points.settleCancel(o, now);
  if (deduct) await Store.update('orders', { id: o.id }, { cancel_deduct: deduct });
  await adjustInvoice(o, 'Khách tự hủy vé, đơn được hoàn tiền');
  const made = await Flow.refundReceived({ ...o, cancel_deduct: deduct }, await txsOf(o), now, REASON);
  await Flow.notify(o, 'CUSTOMER_CANCELLED', 'Đã hủy vé – tiền đang được hoàn',
    `Đơn ${o.code} đã được hủy theo yêu cầu của bạn. Beta Cinemas hoàn ${vnd(made.reduce((s, r) => s + Number(r.amount), 0))}. ${await Flow.refundHow(o)}` +
    (returned ? ` Đã trả lại ${returned.toLocaleString('vi-VN')} điểm.` : '') + (deduct ? ` Đã trừ ${vnd(deduct)} do điểm tích từ đơn này đã được dùng.` : ''));
  return Store.one('orders', { id: o.id });
}

async function cancel(o, b, now = new Date()) {
  if (!Settings.schemaReady()) throw no('Chức năng hủy vé chưa sẵn sàng. Vui lòng thử lại sau.');
  const info = await preview(o, now);
  if (b.confirm !== true) return { preview: info };
  if (Number(b.amount) !== info.amount) throw Object.assign(no(`Số tiền hoàn hiện là ${vnd(info.amount)}. Vui lòng xem lại trước khi xác nhận.`), { preview: info });
  const [locked] = await Store.update('orders', { id: o.id, status: o.status, customer_cancel_at: { is: null }, combo_delivered_at: { is: null }, surcharge_at: { is: null } }, { customer_cancel_at: iso(now) });
  if (!locked) throw no('Đơn vừa được xử lý ở nơi khác. Tải lại trang để xem.');
  return { order: await finish(locked, now) };
}

// Job định kỳ: đơn đã khóa quá 2 phút mà chưa xong, hoặc đã hủy mà chưa lập lệnh hoàn
async function sweep(now = new Date()) {
  if (!Settings.schemaReady()) return 0;
  const rows = await Store.find('orders', { customer_cancel_at: { gte: iso(now.getTime() - 7 * 864e5), lt: iso(now.getTime() - 120000) }, status: { in: [...PAID, 'REFUND_REQUESTED'] } }, { order: null, limit: 500 });
  let n = 0;
  for (const o of rows) {
    if (o.status === 'REFUND_REQUESTED' && (o.cancel_reason !== REASON || await Store.one('refunds', { order_code: o.code, reason: REASON }))) continue;
    try { await finish(o, now); n++; } catch (e) { console.warn('[customer-cancel]', o.code, e.message); }
  }
  return n;
}

module.exports = { cancel, sweep, left };
