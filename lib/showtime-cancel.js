// lib/showtime-cancel.js - Đợt 12: Quản lý hủy suất chiếu, mọi đơn của suất được xử lý tiền theo khóa luận (mục 3.2.1 e)
//   Đơn đã xuất vé    : vé hết hiệu lực, ghế nhả, trả điểm đã dùng, thu hồi điểm đã tích, hoàn đúng số tiền đã nhận
//                       (tiền qua cổng: tự hoàn về nguồn; tiền thu tại quầy: Kế toán xác nhận hoàn ngoài cổng)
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
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + 'đ';

async function endOf(show) {
  const m = await Store.one('movies', { id: show.movie_id });
  return new Date(show.starts_at).getTime() + (Settings.get('QUANG_CAO_PHUT') + (Number(m && m.duration_min) || 120)) * 60000;
}

async function adjustInvoice(order) {
  const r = await Store.one('invoice_requests', { order_code: order.code });
  if (!r) return;
  const now = iso(Date.now());
  // Điều kiện theo trạng thái cũ: Kế toán vừa xuất hóa đơn đúng lúc này thì dòng thứ hai vẫn bắt được
  await Store.update('invoice_requests', { order_code: order.code, status: 'PENDING' }, { status: 'CANCELLED', note: 'Suất chiếu đã bị hủy, đơn được hoàn tiền', updated_at: now });
  await Store.update('invoice_requests', { order_code: order.code, status: 'ISSUED' }, { status: 'NEEDS_ADJUST', updated_at: now });
}

// Lập lệnh hoàn cho đơn đã chuyển sang REFUND_REQUESTED (gọi lại nhiều lần không hoàn hai lần)
async function refundOrder(order, now) {
  if (order.pay_method) {
    await Flow.createRefund(order, { amount: Number(order.total), reason: 'HUY_SUAT', txs: [], status: 'MANUAL_REVIEW', key: order.code + ':HUY_SUAT:QUAY', counter_method: order.pay_method }, now);
    return 1;
  }
  const txs = await Store.find('bank_transactions', { code: order.code, transfer_type: 'in' }, { order: 'transaction_date', asc: true });
  return (await Flow.refundReceived(order, txs, now)).length;
}

const message = (o) => `Suất ${o.show_time} ${o.show_date} tại ${o.cinema} đã bị rạp hủy. ` + (o.pay_method
  ? `Vui lòng mang vé đơn ${o.code} đến quầy để nhận lại ${vnd(o.total)}${o.pay_method === 'CARD' ? ' (hoàn về thẻ đã quẹt)' : ' tiền mặt'}.`
  : `Beta Cinemas hoàn lại toàn bộ tiền của đơn ${o.code} về nguồn tiền bạn đã dùng, bạn không cần làm thêm thủ tục. Rạp xin lỗi vì sự bất tiện này.`);

// Đơn đã xuất vé của suất bị hủy -> hoàn tiền. Trả về đơn mới (null nếu luồng khác vừa đổi trạng thái).
async function releaseOrder(order, now = new Date()) {
  const o = await Flow.transition(order, 'REFUND_REQUESTED', {}, 'Rạp hủy suất chiếu – vé hết hiệu lực, chuyển hoàn tiền');
  if (!o) return null;
  await Store.remove('seat_holds', { order_id: o.id });
  await refundOrder(o, now);
  await adjustInvoice(o);
  await Flow.notify(o, 'SHOW_CANCELLED', 'Suất chiếu đã bị rạp hủy – tiền sẽ được hoàn', message(o));
  return Store.one('orders', { id: o.id });
}

// Xử lý một đơn của suất đã hủy; đọc lại đơn khi có luồng khác vừa đổi trạng thái (vd webhook về đúng lúc hủy)
async function handleOrder(id, now) {
  for (let i = 0; i < 4; i++) {
    const o = await Store.one('orders', { id });
    if (!o) return false;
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
        'Rạp hủy suất chiếu khi đơn chưa thanh toán – nhả ghế; nếu tiền đến muộn hệ thống sẽ tự hoàn');
      if (!e) continue;
      await Flow.releaseSeats(e);
      await Flow.notify(e, 'SHOW_CANCELLED', 'Suất chiếu đã bị rạp hủy', `Suất ${e.show_time} ${e.show_date} tại ${e.cinema} đã bị rạp hủy nên đơn ${e.code} dừng lại. Vui lòng không chuyển tiền; nếu bạn đã chuyển, hệ thống sẽ tự hoàn.`);
      return true;
    }
    // Dừng giữa chừng lần trước: đơn đã chuyển hoàn tiền nhưng chưa kịp lập lệnh hoàn / nhả ghế
    if (o.status === 'REFUND_REQUESTED' && !(await Store.find('refunds', { order_code: o.code, reason: 'HUY_SUAT' }, { order: null, limit: 1 })).length) {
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

// Kết quả hủy: số đơn chuyển hoàn tiền và danh sách khách để CSKH liên hệ
async function affected(showId) {
  const orders = await Store.find('orders', { showtime_key: showId }, { order: 'created_at', asc: true, limit: 5000 });
  const refunds = orders.length ? await Store.find('refunds', { order_code: { in: orders.map(o => o.code) }, reason: 'HUY_SUAT' }, { order: null, limit: 5000 }) : [];
  const by = {};
  for (const r of refunds) (by[r.order_code] = by[r.order_code] || []).push(r);
  const rows = orders.filter(o => by[o.code]).map(o => ({
    code: o.code, status: o.status, status_label: Flow.STATUS_LABEL[o.status] || o.status, customer_name: o.customer_name, phone: o.phone, email: o.email, seats: o.seats || [],
    channel: o.channel || 'ONLINE', pay_method: o.pay_method || null, amount: by[o.code].reduce((s, r) => s + Number(r.amount || 0), 0), refunded: by[o.code].every(r => r.status === 'DONE')
  }));
  return { refund_orders: rows.length, refund_amount: rows.reduce((s, r) => s + r.amount, 0), orders: rows };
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

module.exports = { cancel, releaseOrder, affected, list, sweep, endOf };
