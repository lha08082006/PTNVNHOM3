// lib/showtime-cancel.js - Đợt 12: Quản lý hủy suất chiếu, mọi đơn của suất được xử lý tiền theo khóa luận (mục 3.2.1 e)
//   Đơn đã xuất vé    : vé hết hiệu lực, ghế nhả, trả điểm đã dùng, thu hồi điểm đã tích, hoàn đúng số tiền đã nhận
//                       (ví / thẻ: tự hoàn về nguồn; VietQR: chuyển khoản thủ công; tiền thu tại quầy: Kế toán xác nhận hoàn ngoài cổng)
//   Đơn đang chờ tiền : trực tuyến -> EXPIRED (tiền đến muộn vẫn được hoàn); tại quầy -> CANCELLED
//   Hóa đơn điện tử   : chưa xuất -> hủy yêu cầu; đã xuất -> chờ Kế toán lập hóa đơn điều chỉnh
// Hủy là một chiều. Mỗi bước đều gọi lại được: máy chủ dừng giữa chừng thì bấm lại hoặc Job định kỳ làm tiếp (sweep).
const Store = require('./store');
const Flow = require('./flow');
const CatalogDB = require('./catalog-db');
const Settings = require('./settings');

const httpError = (msg, http) => Object.assign(new Error(msg), { http });
const PAID = ['CONFIRMED', 'CONFIRMED_LATE'];
const iso = (d) => new Date(d).toISOString();
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + '\u00a0đ';

async function endOf(show) {
  const m = await Store.one('movies', { id: show.movie_id });
  return new Date(show.starts_at).getTime() + (Settings.get('QUANG_CAO_PHUT') + (Number(m && m.duration_min) || 120)) * 60000;
}

async function adjustInvoice(order, note = 'Suất chiếu đã bị hủy, đơn được hoàn tiền') {
  const r = await Store.one('invoice_requests', { order_code: order.code });
  if (!r) return;
  const now = iso(Date.now());
  // Điều kiện theo trạng thái cũ: Kế toán vừa xuất hóa đơn đúng lúc này thì dòng thứ hai vẫn bắt được
  await Store.update('invoice_requests', { order_code: order.code, status: 'PENDING' }, { status: 'CANCELLED', note, updated_at: now });
  await Store.update('invoice_requests', { order_code: order.code, status: 'ISSUED' }, { status: 'NEEDS_ADJUST', updated_at: now });
}

// Đợt 14 (ĐX-20): phần chênh lệch vé ưu đãi thu tại quầy được hoàn tại quầy, tách khỏi khoản hoàn về nguồn thanh toán
const SURCHARGE_KEY = (o) => o.code + ':HUY_SUAT:CHENH_LECH';
const refundSurcharge = (o, now) => (Number(o.surcharge_amount) > 0
  ? Flow.createRefund(o, { amount: Number(o.surcharge_amount), reason: 'HUY_SUAT', txs: [], status: 'MANUAL_REVIEW', key: SURCHARGE_KEY(o), counter_method: o.surcharge_method }, now) : null);

// Lập lệnh hoàn cho đơn đã chuyển sang REFUND_REQUESTED (gọi lại nhiều lần không hoàn hai lần)
async function refundOrder(order, now) {
  await refundSurcharge(order, now); // lập trước để đơn chưa thể thành "Đã hoàn tiền" khi còn khoản này
  if (order.pay_method) {
    await Flow.createRefund(order, { amount: Number(order.total), reason: 'HUY_SUAT', txs: [], status: 'MANUAL_REVIEW', key: order.code + ':HUY_SUAT:QUAY', counter_method: order.pay_method }, now);
    return 1;
  }
  const txs = await Store.find('bank_transactions', { code: order.code, transfer_type: 'in' }, { order: 'transaction_date', asc: true });
  return (await Flow.refundReceived(order, txs, now)).length;
}

const message = async (o) => `Suất ${o.show_time} ${o.show_date} tại ${o.cinema} đã bị rạp hủy. ` + (o.pay_method
  ? `Vui lòng mang vé đơn ${o.code} đến quầy để nhận lại ${vnd(o.total)}${o.pay_method === 'CARD' ? ' (hoàn về thẻ đã quẹt)' : ' tiền mặt'}.`
  : `Beta Cinemas hoàn lại toàn bộ tiền của đơn ${o.code} cho bạn. ${await Flow.refundHow(o)}${o.surcharge_amount ? ` Khoản chênh lệch ${vnd(o.surcharge_amount)} đã trả tại quầy được hoàn tại quầy.` : ''} Rạp xin lỗi vì sự bất tiện này.`);

// Đơn đã xuất vé của suất bị hủy -> hoàn tiền. Trả về đơn mới (null nếu luồng khác vừa đổi trạng thái).
async function releaseOrder(order, now = new Date()) {
  const o = await Flow.transition(order, 'REFUND_REQUESTED', {}, 'Rạp hủy suất chiếu – vé hết hiệu lực, chuyển hoàn tiền');
  if (!o) return null;
  await Store.remove('seat_holds', { order_id: o.id });
  await refundOrder(o, now);
  await adjustInvoice(o);
  await Flow.notify(o, 'SHOW_CANCELLED', 'Suất chiếu đã bị rạp hủy – tiền sẽ được hoàn', await message(o));
  return Store.one('orders', { id: o.id });
}

// Xử lý một đơn của suất đã hủy; đọc lại đơn khi có luồng khác vừa đổi trạng thái (vd webhook về đúng lúc hủy)
async function handleOrder(id, now) {
  for (let i = 0; i < 4; i++) {
    const o = await Store.one('orders', { id });
    if (!o || o.cancel_reason === 'KHACH_HUY') return false; // khách đã tự hủy trước đó: tiền đi theo lib/customer-cancel.js
    if (PAID.includes(o.status)) { if (await releaseOrder(o, now)) return true; continue; }
    if (o.status === 'PENDING') {
      if (o.channel === 'QUAY') {
        const c = await Flow.transition(o, 'CANCELLED', {}, 'Rạp hủy suất chiếu khi quầy chưa thu tiền – hủy đơn, nhả ghế');
        if (!c) continue;
        await Flow.releaseSeats(c);
        return true;
      }
      // Tra cổng một lần: tiền đã vào thì settleWithinHold thấy suất đã hủy và hoàn ngay
      const t = await Flow.tick(o, { force: true }, now);
      if (t && t.status !== 'PENDING') return true;
      const e = await Flow.transition(o, 'EXPIRED', { expired_at: iso(now), scan_until: iso(now.getTime() + Flow.CONFIG.SCAN_WINDOW_MS), job_checked_at: iso(now) },
        'Rạp hủy suất chiếu khi đơn chưa thanh toán – nhả ghế; nếu tiền đến muộn thì hoàn lại cho khách');
      if (!e) continue;
      await Flow.releaseSeats(e);
      await Flow.notify(e, 'SHOW_CANCELLED', 'Suất chiếu đã bị rạp hủy', `Suất ${e.show_time} ${e.show_date} tại ${e.cinema} đã bị rạp hủy nên đơn ${e.code} dừng lại. Vui lòng không chuyển tiền; nếu bạn đã chuyển, Beta Cinemas sẽ hoàn lại.`);
      return true;
    }
    // Dừng giữa chừng lần trước: đơn đã chuyển hoàn tiền nhưng chưa kịp lập lệnh hoàn / nhả ghế
    if (o.status === 'REFUND_REQUESTED' && !(await Store.find('refunds', { order_code: o.code, reason: 'HUY_SUAT' }, { order: null, limit: 20 })).some(r => r.idempotency_key !== SURCHARGE_KEY(o))) {
      await Store.remove('seat_holds', { order_id: o.id });
      const made = await refundOrder(o, now);
      await adjustInvoice(o);
      return made > 0;
    }
    return false;
  }
  return false;
}

async function settleOrders(show, now) {
  const orders = await Store.find('orders', { showtime_key: show.id, status: { in: [...PAID, 'PENDING', 'REFUND_REQUESTED'] } }, { order: null, limit: 5000 });
  let done = 0;
  for (const o of orders) if (await handleOrder(o.id, now)) done++;
  return done;
}

async function cancel(b, staff, now = new Date()) {
  const reason = String(b.reason || '').trim().slice(0, 300);
  if (reason.length < 5) throw httpError('Nhập lý do hủy suất (ít nhất 5 ký tự)', 400);
  const id = String(b.id || '');
  const show = await CatalogDB.getShowtime(id);
  if (!show) throw httpError('Không tìm thấy suất chiếu', 404);
  let row = await Store.one('showtimes', { id });
  if (!row.cancelled_at) {
    if (now.getTime() >= await endOf(row)) throw httpError('Suất chiếu đã kết thúc, không thể hủy', 409);
    const [u] = await Store.update('showtimes', { id, cancelled_at: { is: null } }, { active: false, cancelled_at: iso(now), cancelled_by: staff.id, cancelled_by_name: staff.full_name, cancel_reason: reason });
    row = u || await Store.one('showtimes', { id });
  }
  await settleOrders(row, now);
  return { ...(await affected(id)), showtime: { id, movie: show.movie ? show.movie.title : show.movie_key, cinema: show.cinema, date: show.date, time: show.time, reason: row.cancel_reason } };
}

// Đợt 14 (ĐX-09): CSKH bắt buộc gọi từng khách và ghi kết quả. Không nghe máy: gửi email + thông báo rồi gọi lại.
const CALL_RESULT = { DA_BAO: 'Đã báo khách', KHONG_NGHE: 'Không nghe máy', SAI_SO: 'Sai số' };
function callState(o, calls) {
  const last = calls[calls.length - 1];
  const call_state = calls.some(c => c.result === 'DA_BAO') ? 'DA_BAO' : !o.phone ? 'KHONG_CO_SO' : !last ? 'CAN_GOI' : last.result === 'SAI_SO' ? 'SAI_SO' : 'GOI_LAI';
  return { call_state, calls: calls.map(c => ({ result: c.result, label: CALL_RESULT[c.result], note: c.note, by: c.staff_name, at: c.created_at })) };
}
async function logCall(b, staff) {
  const o = await Store.one('orders', { code: String(b.order_code || '') });
  const show = o && await Flow.showOf(o);
  if (!show || !show.cancelled_at) throw httpError('Đơn không thuộc suất chiếu đã hủy', 404);
  if (!CALL_RESULT[b.result]) throw httpError('Chọn kết quả cuộc gọi', 400);
  await Store.insert('show_cancel_calls', { showtime_id: show.id, order_code: o.code, result: b.result, note: String(b.note || '').trim().slice(0, 300) || null, staff_id: staff.id, staff_name: staff.full_name });
  if (b.result !== 'DA_BAO') await Flow.notify(o, 'SHOW_CANCEL_CALL', 'Rạp đã gọi để báo hủy suất chiếu nhưng chưa liên lạc được', await message(o));
  return { order_code: o.code, ...callState(o, await Store.find('show_cancel_calls', { order_code: o.code }, { order: 'created_at', asc: true, limit: 100 })) };
}

// Kết quả hủy: số đơn chuyển hoàn tiền và danh sách khách để CSKH liên hệ
async function affected(showId) {
  const orders = await Store.find('orders', { showtime_key: showId }, { order: 'created_at', asc: true, limit: 5000 });
  const refunds = orders.length ? await Store.find('refunds', { order_code: { in: orders.map(o => o.code) }, reason: 'HUY_SUAT' }, { order: null, limit: 5000 }) : [];
  const calls = orders.length && Settings.schemaReady() ? await Store.find('show_cancel_calls', { showtime_id: showId }, { order: 'created_at', asc: true, limit: 5000 }) : [];
  const by = {};
  for (const r of refunds) (by[r.order_code] = by[r.order_code] || []).push(r);
  const rows = orders.filter(o => by[o.code]).map(o => ({
    code: o.code, status: o.status, status_label: Flow.STATUS_LABEL[o.status] || o.status, customer_name: o.customer_name, phone: o.phone, email: o.email, seats: o.seats || [],
    channel: o.channel || 'ONLINE', pay_method: o.pay_method || null, amount: by[o.code].reduce((s, r) => s + Number(r.amount || 0), 0), refunded: by[o.code].every(r => r.status === 'DONE'),
    ...callState(o, calls.filter(c => c.order_code === o.code))
  }));
  return { to_call: rows.filter(r => ['CAN_GOI', 'GOI_LAI'].includes(r.call_state)).length, refund_orders: rows.length, refund_amount: rows.reduce((s, r) => s + r.amount, 0), orders: rows };
}

// Danh sách suất đã hủy (CSKH liên hệ khách, Kế toán theo dõi hoàn tiền)
async function list(days = 30) {
  const rows = await Store.find('showtimes', { cancelled_at: { gte: iso(Date.now() - days * 864e5) } }, { order: 'cancelled_at', limit: 200 });
  const out = [];
  for (const s of rows) {
    const [m, c] = await Promise.all([Store.one('movies', { id: s.movie_id }), Store.one('cinemas', { id: s.cinema_id })]);
    const p = CatalogDB.vnParts(s.starts_at);
    out.push({ id: s.id, movie: m ? m.title : s.movie_id, cinema: c ? c.name : s.cinema_id, date: p.date, time: p.time, room: s.room, reason: s.cancel_reason, by: s.cancelled_by_name, at: s.cancelled_at, ...(await affected(s.id)) });
  }
  return out;
}

// Job định kỳ: suất hủy trong 7 ngày qua mà còn đơn chưa xử lý
async function sweep(now = new Date()) {
  if (!Settings.schemaReady()) return 0;
  const rows = await Store.find('showtimes', { cancelled_at: { gte: iso(now.getTime() - 7 * 864e5) } }, { order: null, limit: 500 });
  let n = 0;
  for (const s of rows) n += await settleOrders(s, now);
  return n;
}

module.exports = { cancel, adjustInvoice, logCall, refundSurcharge, releaseOrder, affected, list, sweep, endOf };
