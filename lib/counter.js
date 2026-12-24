// lib/counter.js - Đợt 12: bán vé tại quầy và ca bán vé (khóa luận MH-05, MH-06, MH-12, MH-15)
//   Ca    : OPEN (khai tiền đầu ca) -> CLOSED (nhập tiền kiểm đếm + tổng phiếu POS) -> RECONCILED (Kế toán xác nhận)
//           tiền mặt hệ thống = tiền đầu ca + tiền mặt bán vé; chênh lệch = kiểm đếm - hệ thống (thẻ tính riêng)
//   Bán vé: cùng sơ đồ ghế và cùng cách tính giá với web (Flow.createOrder khóa ghế nguyên tử), đơn gắn với ca đang mở;
//           chỉ xuất vé khi nhân viên ghi nhận đã thu đủ tiền mặt hoặc đã quẹt thẻ (có mã chuẩn chi POS)
//   Combo : đơn quầy giao ngay khi thanh toán; đơn trực tuyến giao theo mã vé, mỗi đơn một lần
const Store = require('./store');
const Flow = require('./flow');
const CatalogDB = require('./catalog-db');
const Catalog = require('../catalog');
const Points = require('./points');
const Auth = require('./auth');
const Ticket = require('./ticket');
const Settings = require('./settings');

const httpError = (msg, http, extra = {}) => Object.assign(new Error(msg), { http }, extra);
const str = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);
const iso = (d) => new Date(d).toISOString();
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + 'đ';
const amountOf = (v, label) => {
  const n = v === '' || v == null ? NaN : Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 1e12) throw httpError(label + ': nhập số tiền từ 0 trở lên', 400);
  return n;
};

// ===================================================================== CA BÁN VÉ
const currentShift = (staff) => Store.one('shifts', { staff_id: staff.id, status: 'OPEN' });
async function needShift(staff) {
  const s = await currentShift(staff);
  if (!s) throw httpError('Bạn chưa mở ca. Mở ca trước khi bán vé.', 409, { need_shift: true });
  return s;
}

// Doanh thu của ca tính từ đơn đã thu tiền tại quầy, kể cả đơn sau đó được hoàn do hủy suất
// (tiền hoàn chi từ quỹ riêng nên không làm lệch ca)
async function totals(shift) {
  const orders = await Store.find('orders', { shift_id: shift.id }, { order: 'created_at', asc: true, limit: 5000 });
  const paid = orders.filter(o => o.pay_method);
  // Đợt 14 (ĐX-20): khoản thu chênh lệch vé ưu đãi thuộc ca đã thu, dù đơn gốc mua trực tuyến
  const extra = Settings.schemaReady() ? await Store.find('orders', { surcharge_shift_id: shift.id }, { order: 'surcharge_at', asc: true, limit: 5000 }) : [];
  const sum = (m) => paid.filter(o => o.pay_method === m).reduce((s, o) => s + Number(o.total || 0), 0) + extra.filter(o => o.surcharge_method === m).reduce((s, o) => s + Number(o.surcharge_amount || 0), 0);
  const cash = sum('CASH'), card = sum('CARD');
  return { orders, paid, extra, cash_sales: cash, card_sales: card, system_cash: Number(shift.opening_cash || 0) + cash, order_count: paid.length };
}
const brief = (o) => ({ code: o.code, status: o.status, status_label: Flow.STATUS_LABEL[o.status] || o.status, pay_method: o.pay_method || null, pos_ref: o.pos_ref || null, total: o.total,
  movie_key: o.movie_key, show_date: o.show_date, show_time: o.show_time, seats: o.seats || [], customer_name: o.customer_name || null, at: o.paid_at || o.created_at });

async function shiftView(shift, { full = false } = {}) {
  if (!shift) return null;
  const t = await totals(shift);
  const live = shift.status === 'OPEN' ? { cash_sales: t.cash_sales, card_sales: t.card_sales, system_cash: t.system_cash, order_count: t.order_count } : {};
  return { ...shift, ...live, ...(full ? { orders: t.orders.filter(o => o.pay_method || o.status === 'PENDING').map(brief),
    surcharges: t.extra.map(o => ({ code: o.code, seats: o.surcharge_seats || [], amount: o.surcharge_amount, method: o.surcharge_method, pos_ref: o.surcharge_pos_ref || null, at: o.surcharge_at })) } : {}) };
}

async function openShift(b, staff) {
  const cinema = await Store.one('cinemas', { id: str(b.cinema_id) });
  if (!cinema || cinema.active === false) throw httpError('Chọn rạp làm việc', 400);
  const opening_cash = amountOf(b.opening_cash, 'Tiền mặt đầu ca');
  if (await currentShift(staff)) throw httpError('Bạn đang có một ca mở. Đóng ca đó trước.', 409);
  const code = 'CA' + CatalogDB.vnToday().slice(2).replace(/-/g, '') + '-' + Flow.genCode('', 5);
  try {
    return await shiftView(await Store.insert('shifts', { code, staff_id: staff.id, staff_name: staff.full_name, cinema_id: cinema.id, cinema_name: cinema.name, status: 'OPEN', opened_at: iso(Date.now()), opening_cash }), { full: true });
  } catch (e) {
    if (e.code === '23505') throw httpError('Bạn đang có một ca mở. Đóng ca đó trước.', 409);
    throw e;
  }
}

// Ghi số hệ thống và chênh lệch cho ca đã đóng (gọi lại khi có đơn thu tiền đúng lúc đóng ca)
async function settleShift(id) {
  const s = await Store.one('shifts', { id });
  const t = await totals(s);
  const [u] = await Store.update('shifts', { id }, { cash_sales: t.cash_sales, card_sales: t.card_sales, system_cash: t.system_cash, order_count: t.order_count,
    cash_diff: Number(s.counted_cash) - t.system_cash, card_diff: Number(s.pos_total) - t.card_sales });
  return u;
}

async function closeShift(b, staff) {
  const s = await needShift(staff);
  const counted_cash = amountOf(b.counted_cash, 'Tiền mặt kiểm đếm');
  const pos_total = amountOf(b.pos_total, 'Tổng tiền thẻ trên phiếu POS');
  for (const o of await Store.find('orders', { shift_id: s.id, status: 'PENDING' }, { order: null, limit: 500 })) {
    const after = await Flow.tick(o);
    if (after && after.status === 'PENDING') throw httpError(`Đơn ${o.code} đang chờ thu tiền. Thu tiền hoặc hủy đơn này trước khi đóng ca.`, 409);
  }
  const [u] = await Store.update('shifts', { id: s.id, status: 'OPEN' }, { status: 'CLOSED', closed_at: iso(Date.now()), counted_cash, pos_total, close_note: str(b.note, 500) || null });
  if (!u) throw httpError('Ca vừa được đóng', 409);
  return shiftView(await settleShift(s.id), { full: true });
}

async function listShifts({ status, days = 31 } = {}) {
  const filter = { opened_at: { gte: iso(Date.now() - Math.min(366, Math.max(1, Number(days) || 31)) * 864e5) } };
  if (['OPEN', 'CLOSED', 'RECONCILED'].includes(status)) filter.status = status;
  const rows = await Store.find('shifts', filter, { order: 'opened_at', limit: 500 });
  return Promise.all(rows.map(s => (s.status === 'OPEN' ? shiftView(s) : s)));
}
async function getShift(id) {
  const s = await Store.one('shifts', { code: str(id, 40) });
  if (!s) throw httpError('Không tìm thấy ca', 404);
  return shiftView(s, { full: true });
}

async function reconcile(b, staff) {
  const s = await Store.one('shifts', { code: str(b.code, 40) });
  if (!s) throw httpError('Không tìm thấy ca', 404);
  if (s.status !== 'CLOSED') throw httpError(s.status === 'OPEN' ? 'Ca chưa đóng' : 'Ca đã được đối soát', 409);
  if (s.staff_id === staff.id) throw httpError('Không thể tự đối soát ca của chính mình', 403);
  const explanation = str(b.explanation, 500);
  if ((Number(s.cash_diff) || Number(s.card_diff)) && explanation.length < 5) throw httpError('Ca có chênh lệch: ghi giải trình (ít nhất 5 ký tự)', 400);
  const [u] = await Store.update('shifts', { id: s.id, status: 'CLOSED' }, { status: 'RECONCILED', explanation: explanation || null, reconciled_at: iso(Date.now()), reconciled_by: staff.id, reconciled_by_name: staff.full_name });
  if (!u) throw httpError('Ca vừa được người khác đối soát', 409);
  return u;
}

// ===================================================================== BÁN VÉ
// Dữ liệu cho màn hình bán vé: suất hôm nay (hoặc ngày chọn) của rạp trong ca
async function board(staff, date) {
  const shift = await currentShift(staff);
  if (!shift) return { shift: null, showtimes: [], date: CatalogDB.vnToday() };
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : CatalogDB.vnToday();
  const shows = await CatalogDB.showtimes({ cinema: shift.cinema_id, date: d });
  return { shift: await shiftView(shift, { full: true }), date: d, today: CatalogDB.vnToday(),
    showtimes: shows.map(s => ({ id: s.id, time: s.time, end_time: s.end_time, movie: s.movie ? s.movie.title : s.movie_key, age: s.movie ? s.movie.age : '', room: s.room, format: s.format, seats_free: s.seats_free, seats_total: s.seats_total })) };
}

async function showForSale(staff, id) {
  const shift = await needShift(staff);
  const st = await CatalogDB.getShowtime(str(id, 40));
  if (!st || !st.active) throw httpError('Suất chiếu không tồn tại hoặc đã ngừng bán', 400);
  if (st.cinema_id !== shift.cinema_id) throw httpError('Suất chiếu không thuộc rạp của ca đang mở', 400);
  if (new Date(st.starts_at) <= new Date()) throw httpError('Suất chiếu đã bắt đầu, vui lòng chọn suất khác', 400);
  return { shift, st };
}
async function saleShow(staff, id) {
  const { st } = await showForSale(staff, id);
  const pr = await CatalogDB.pricing();
  return { showtime: st, taken: await Flow.takenSeats(st.id), ticket_types: CatalogDB.typesForShow(pr.types, st), combos: Catalog.COMBOS, point_value: Catalog.LOYALTY.POINT_VALUE, max_share: Catalog.LOYALTY.MAX_SHARE };
}

// Đợt 15 (ĐX-19): trong tháng sinh nhật mỗi thành viên nhận một combo tại quầy, mỗi năm một lần
function birthdayGift(c) {
  const today = CatalogDB.vnToday();
  if (Points.birthMonth(c) !== today.slice(5, 7)) return null;
  return { birthday: c.birthday, taken: Number(c.birthday_gift_year) === Number(today.slice(0, 4)) };
}

// Thành viên theo số điện thoại / email đầy đủ (không tìm gần đúng, để quầy không dò được danh sách khách)
async function findMember(q) {
  const s = str(q, 120);
  const digits = s.replace(/[\s.-]/g, '').replace(/^\+84/, '0');
  const c = /@/.test(s) ? await Store.one('customers', { email: s.toLowerCase() }) : /^0\d{8,10}$/.test(digits) ? await Store.one('customers', { phone: digits }) : null;
  if (!c || c.deleted_at) throw httpError('Không tìm thấy thành viên. Nhập đủ số điện thoại hoặc email đã đăng ký.', 404);
  const p = await Points.overview(c);
  return { id: c.id, full_name: c.full_name, phone: c.phone ? c.phone.slice(0, 3) + ' ••• ' + c.phone.slice(-3) : '', points: p.balance, tier: p.tier.label, student_until: CatalogDB.studentUntil(c), birthday_gift: birthdayGift(c) };
}

async function saleInput(b, staff) {
  const { shift, st } = await showForSale(staff, b.showtime_id);
  const pr = await CatalogDB.pricing();
  const types = CatalogDB.assertTypes(b.ticket_types, pr.types, st);
  const member = b.customer_id ? await Store.one('customers', { id: str(b.customer_id, 40) }) : null;
  if (b.customer_id && (!member || member.deleted_at)) throw httpError('Không tìm thấy thành viên', 404);
  const points = Math.max(0, Math.floor(Number(b.points) || 0));
  if (points && !member) throw httpError('Chọn thành viên trước khi dùng điểm', 400);
  if (points) await require('./settings').pointValue();
  const v = b.voucher ? await CatalogDB.checkVoucher(b.voucher, member ? member.id : null) : null;
  if (v && !member && (await Store.one('vouchers', { id: v.code })).per_customer) throw httpError('Mã này giới hạn lượt theo thành viên. Chọn thành viên trước.', 400);
  return { shift, st, types, member, v, points };
}
const quoteArgs = (b, x) => ({ seats: b.seats, combos: b.combos, voucher: x.v ? x.v.code : null, vouchers: x.v ? { [x.v.code]: x.v } : undefined, prices: x.st.prices, ticket_types: b.ticket_types || {}, types: x.types,
  show_dow: new Date(new Date(x.st.starts_at).getTime() + 7 * 3600e3).getUTCDay(), points: x.points, layout: x.st.layout });
const asBad = (fn) => { try { return fn(); } catch (e) { throw e.http ? e : httpError(e.message, 400); } };

async function quote(b, staff) {
  const x = await saleInput(b, staff);
  if (x.points && x.points > await Points.balance(x.member.id)) throw httpError('Thành viên không đủ điểm', 400);
  return asBad(() => Catalog.quote(quoteArgs(b, x)));
}

async function sell(b, staff) {
  const x = await saleInput(b, staff);
  // ĐX-03: vé ưu đãi chỉ bán khi nhân viên xác nhận đã xem giấy tờ; không có thì tính giá người lớn
  const special = CatalogDB.concessions(b.ticket_types);
  if (special.length && b.papers_ok !== true) throw httpError('Kiểm tra giấy tờ của khách mua vé ưu đãi rồi đánh dấu xác nhận. Khách không có giấy tờ thì tính giá người lớn.', 400, { need_papers: true });
  // ĐX-09: số điện thoại khách để lại (không bắt buộc tại quầy) để gọi báo khi hủy suất
  const phone = str(b.phone, 20) ? Auth.checkMobile(b.phone) : x.member ? x.member.phone : null;
  const a = quoteArgs(b, x);
  const order = await Flow.createOrder({
    movie_key: x.st.movie_key, cinema: x.st.cinema, show_date: x.st.date_label, show_time: x.st.time, show_at: x.st.starts_at, showtime_key: x.st.id,
    prices: a.prices, trusted_movie: true, layout: a.layout, seats: a.seats, combos: a.combos, voucher: a.voucher, voucher_def: x.v, ticket_types: a.ticket_types, types: a.types, show_dow: a.show_dow, points: x.points, total: b.total,
    user_id: x.member ? x.member.id : null, phone, email: x.member ? x.member.email : null, customer_name: x.member ? x.member.full_name : 'Khách tại quầy',
    channel: 'QUAY', shift_id: x.shift.id, sold_by_name: staff.full_name
  });
  return receipt(special.length ? await Flow.addHistory(order, `${staff.full_name} đã kiểm tra giấy tờ vé ưu đãi`) || order : order);
}

async function myOrder(code, staff) {
  const shift = await needShift(staff);
  const o = await Store.one('orders', { code: str(code, 20).toUpperCase() });
  if (!o || o.shift_id !== shift.id) throw httpError('Đơn không thuộc ca đang mở của bạn', 404);
  return { shift, o };
}

async function pay(b, staff, now = new Date()) {
  const { shift, o } = await myOrder(b.code, staff);
  const method = str(b.method).toUpperCase();
  if (!['CASH', 'CARD'].includes(method)) throw httpError('Chọn tiền mặt hoặc thẻ', 400);
  if (o.status !== 'PENDING') throw httpError(`Đơn không còn chờ thu tiền (${Flow.STATUS_LABEL[o.status] || o.status})`, 409);
  if (now >= new Date(o.hold_expires_at)) { await Flow.tick(o, {}, now); throw httpError('Đã hết thời gian giữ ghế, đơn bị hủy. Lập đơn mới.', 409); }
  if (await Flow.showCancelled(o)) throw httpError('Suất chiếu đã bị hủy', 409);
  if (Number(o.paid_amount) > 0) throw httpError('Khách đã chuyển khoản một phần cho đơn này. Hủy đơn để hệ thống hoàn lại rồi lập đơn mới.', 409);
  const pos_ref = str(b.pos_ref, 40);
  if (method === 'CARD' && pos_ref.length < 4) throw httpError('Nhập mã chuẩn chi trên phiếu POS', 400);
  const cash = method === 'CASH' ? amountOf(b.cash_received, 'Tiền khách đưa') : null;
  if (method === 'CASH' && cash < o.total) throw httpError(`Khách đưa thiếu ${vnd(o.total - cash)}`, 400);
  // Gia hạn khóa ghế thêm 2 phút trước khi đổi trạng thái, để không ai lấy được ghế giữa hai bước
  const held = await Store.update('seat_holds', { order_id: o.id, status: 'HELD' }, { expires_at: iso(now.getTime() + 120000 + Math.max(0, new Date(o.hold_expires_at) - now)) });
  if (held.length !== (o.seats || []).length) throw httpError('Ghế không còn được giữ cho đơn này. Lập đơn mới.', 409);
  const at = iso(now);
  const hasCombo = Object.values(o.combos || {}).some(q => q > 0);
  const paid = await Flow.transition(o, 'CONFIRMED', {
    paid_amount: o.total, paid_at: at, confirmed_at: at, pay_method: method, pos_ref: method === 'CARD' ? pos_ref : null, cash_received: cash,
    ...(hasCombo ? { combo_delivered_at: at, combo_delivered_by: staff.full_name } : {})
  }, `${staff.full_name} thu ${vnd(o.total)} ${method === 'CASH' ? 'tiền mặt' : 'thẻ (mã POS ' + pos_ref + ')'} tại quầy, ca ${shift.code} – xuất vé`);
  if (!paid) throw httpError('Đơn vừa được xử lý ở nơi khác, tải lại để xem', 409);
  await Flow.sellSeats(paid);
  if ((await Store.one('shifts', { id: shift.id })).status !== 'OPEN') await settleShift(shift.id);
  if (await Flow.showCancelled(paid)) await require('./showtime-cancel').releaseOrder(paid, now);
  else if (paid.email) await Flow.notify(paid, 'CONFIRMED', 'Đặt vé thành công', `Vé mua tại quầy ${paid.cinema}: đơn ${paid.code}, ghế ${paid.seats.join(', ')}.`, ['WEB', 'EMAIL']);
  return receipt(await Store.one('orders', { id: paid.id }));
}

async function abandon(b, staff) {
  const { o } = await myOrder(b.code, staff);
  if (o.status !== 'PENDING') throw httpError('Chỉ hủy được đơn chưa thu tiền', 409);
  const c = await Flow.transition(o, 'CANCELLED', {}, `${staff.full_name} hủy đơn tại quầy trước khi thu tiền`);
  if (!c) throw httpError('Đơn vừa được xử lý ở nơi khác', 409);
  await Flow.releaseSeats(c);
  // Khách lỡ chuyển khoản một phần cho đơn này -> đi đường đối soát để được hoàn
  if (Number(c.paid_amount) > 0) await Flow.tick(c, { force: true });
  return { code: c.code, status: 'CANCELLED' };
}

// Vé để in tại quầy (và in lại): đủ thông tin trên một vé giấy khổ nhỏ
async function receipt(o) {
  const st = await CatalogDB.getShowtime(o.showtime_key);
  const paid = ['CONFIRMED', 'CONFIRMED_LATE'].includes(o.status);
  const { allTypes } = await CatalogDB.pricing(); // tên loại vé do Quản lý đặt trong admin
  return {
    code: o.code, status: o.status, status_label: Flow.STATUS_LABEL[o.status], total: o.total, hold_expires_at: o.hold_expires_at, seconds_left: Math.max(0, Math.round((new Date(o.hold_expires_at) - Date.now()) / 1000)),
    movie: st && st.movie ? st.movie.title : o.movie_key, age: st && st.movie ? st.movie.age : '', cinema: o.cinema, room: st ? st.room : '', format: st ? st.format : '', show_date: o.show_date, show_time: o.show_time,
    seats: (o.seats || []).map(s => ({ id: s, type: (o.ticket_types || {})[s], type_label: (allTypes[(o.ticket_types || {})[s]] || {}).label || '', price: (o.seat_prices || {})[s] })),
    combos: Object.entries(o.combos || {}).filter(([, q]) => q > 0).map(([k, q]) => ({ name: Catalog.comboInfo(k).name, qty: q, amount: Catalog.comboPriceIn(o, k) * q })),
    points_used: Number(o.points_used) || 0, voucher: o.voucher || null, customer_name: o.customer_name, pay_method: o.pay_method || null, pos_ref: o.pos_ref || null, cash_received: o.cash_received == null ? null : o.cash_received,
    change: o.pay_method === 'CASH' ? Number(o.cash_received) - Number(o.total) : null, sold_by: o.sold_by_name || null, paid_at: o.paid_at || null,
    barcode: paid ? Ticket.barcode(o.code) : null
  };
}
// In lại vé; đơn còn chờ thu tiền cũng trả về để nhân viên tải lại trang rồi thu tiếp
async function reprint(code, staff) {
  const { o } = await myOrder(code, staff);
  if (o.status === 'PENDING') return receipt(await Flow.tick(o) || o);
  if (!['CONFIRMED', 'CONFIRMED_LATE'].includes(o.status)) throw httpError('Đơn đã hủy hoặc đã hoàn tiền, không in lại được', 409);
  return receipt(o);
}

// ===================================================================== THẺ HSSV VÀ CHÊNH LỆCH VÉ ƯU ĐÃI (Đợt 14)
// ĐX-02: xác minh thẻ một lần. Chỉ lưu năm hết hạn, người và lúc xác minh; không lưu ảnh thẻ.
async function verifyStudent(b, staff) {
  const c = await Store.one('customers', { id: str(b.customer_id, 40) });
  if (!c || c.deleted_at) throw httpError('Không tìm thấy thành viên', 404);
  if (b.name_ok !== true || b.photo_ok !== true) throw httpError('Đối chiếu họ tên và ảnh trên thẻ với khách trước khi xác minh', 400);
  const year = Number(b.card_year), now = Number(CatalogDB.vnToday().slice(0, 4));
  if (!Number.isInteger(year)) throw httpError('Nhập năm hết hạn in trên thẻ. Thẻ không in năm hết hạn thì không mở được ưu đãi trực tuyến.', 400);
  if (year < now) throw httpError('Thẻ đã hết hạn', 400);
  if (year > now + 10) throw httpError('Năm hết hạn không hợp lý, kiểm tra lại trên thẻ', 400);
  const [u] = await Store.update('customers', { id: c.id }, { student_card_year: year, student_verified_at: iso(Date.now()), student_verified_by: staff.full_name });
  return { id: c.id, full_name: c.full_name, student_until: CatalogDB.studentUntil(u) };
}

// ĐX-19: giao combo sinh nhật. Không lập đơn, không thu tiền, không tính doanh thu; chỉ ghi năm, người, lúc giao và món.
async function giveBirthdayCombo(b, staff, now = new Date()) {
  const shift = await needShift(staff);
  const c = await Store.one('customers', { id: str(b.customer_id, 40) });
  if (!c || c.deleted_at) throw httpError('Không tìm thấy thành viên', 404);
  const gift = birthdayGift(c);
  if (!gift) throw httpError(c.birthday ? 'Tháng này không phải tháng sinh nhật của thành viên' : 'Thành viên chưa khai ngày sinh nên không có quà sinh nhật', 409);
  if (b.id_ok !== true) throw httpError('Đối chiếu ngày sinh trên giấy tờ của khách trước khi giao quà', 400);
  const combo = Catalog.COMBOS[str(b.combo, 40)];
  if (!combo) throw httpError('Chọn combo tặng khách', 400);
  const year = Number(CatalogDB.vnToday().slice(0, 4));
  const patch = { birthday_gift_year: year, birthday_gift_at: iso(now), birthday_gift_by: staff.full_name, birthday_gift_note: `${combo.name}, ca ${shift.code}` };
  // Điều kiện nằm trong lệnh ghi: hai quầy bấm cùng lúc chỉ một quầy ghi được
  const u = (await Store.update('customers', { id: c.id, birthday_gift_year: { is: null } }, patch))[0] || (await Store.update('customers', { id: c.id, birthday_gift_year: { lt: year } }, patch))[0];
  if (!u) throw httpError('Thành viên đã nhận quà sinh nhật năm nay', 409);
  return { id: c.id, combo: combo.name, birthday_gift: birthdayGift(u) };
}

// ĐX-20: khách có vé ưu đãi mua trực tuyến nhưng không có thẻ trả phần chênh lệch với giá người lớn, một lần cho cả đơn
async function surcharge(b, staff, now = new Date()) {
  const shift = await needShift(staff);
  const { code } = Ticket.parse(b.code);
  const o = await Store.one('orders', { code });
  if (!o) throw httpError('Không tìm thấy đơn ' + code, 404);
  if (await Flow.showCancelled(o)) throw httpError('Suất chiếu đã bị hủy, đơn đang được hoàn tiền', 409);
  if (!['CONFIRMED', 'CONFIRMED_LATE'].includes(o.status)) throw httpError('Đơn chưa thanh toán hoặc đã hoàn tiền', 409);
  if (o.cinema && o.cinema !== shift.cinema_name) throw httpError('Đơn của rạp khác: ' + o.cinema, 409);
  if (o.surcharge_at) throw httpError(`Đơn đã trả chênh lệch ${vnd(o.surcharge_amount)}`, 409);
  const show = await Flow.showOf(o);
  if (show && now.getTime() > await require('./showtime-cancel').endOf(show)) throw httpError('Suất chiếu đã kết thúc', 409);
  if (await Ticket.lastCheckin(o.id)) throw httpError('Vé đã được soát', 409);
  const due = await Ticket.cardDue(o);
  if (!due) throw httpError('Đơn này không có khoản chênh lệch phải thu', 409);
  const info = { code, customer_name: o.customer_name, show_date: o.show_date, show_time: o.show_time, ...due };
  if (b.confirm !== true) return { ...info, paid: false };
  if (Number(b.amount) !== due.amount) throw httpError(`Khoản chênh lệch hiện là ${vnd(due.amount)}. Kiểm tra lại với khách.`, 409);
  const method = str(b.method).toUpperCase(), pos_ref = str(b.pos_ref, 40);
  if (!['CASH', 'CARD'].includes(method)) throw httpError('Chọn tiền mặt hoặc thẻ', 400);
  if (method === 'CARD' && pos_ref.length < 4) throw httpError('Nhập mã chuẩn chi trên phiếu POS', 400);
  const [u] = await Store.update('orders', { id: o.id, status: o.status, surcharge_at: { is: null }, customer_cancel_at: { is: null } }, { surcharge_at: iso(now), surcharge_amount: due.amount, surcharge_seats: due.seats.map(s => s.seat),
    surcharge_method: method, surcharge_pos_ref: method === 'CARD' ? pos_ref : null, surcharge_shift_id: shift.id, surcharge_by: staff.full_name });
  if (!u) throw httpError('Đơn vừa được xử lý ở nơi khác, tải lại để xem', 409);
  await Flow.addHistory(u, `${staff.full_name} thu chênh lệch vé ưu đãi ${vnd(due.amount)} ${method === 'CASH' ? 'tiền mặt' : 'thẻ (mã POS ' + pos_ref + ')'}, ca ${shift.code}`);
  if ((await Store.one('shifts', { id: shift.id })).status !== 'OPEN') await settleShift(shift.id);
  // Suất bị hủy đúng lúc đang thu: lập luôn khoản hoàn tại quầy cho phần vừa thu
  if (await Flow.showCancelled(u)) await require('./showtime-cancel').refundSurcharge(u, now);
  return { ...info, paid: true };
}

// ===================================================================== GIAO COMBO ĐƠN TRỰC TUYẾN
async function deliverCombo(b, staff, now = new Date()) {
  const { code } = Ticket.parse(b.code);
  const o = await Store.one('orders', { code });
  if (!o) throw httpError('Không tìm thấy đơn ' + code, 404);
  const items = Object.entries(o.combos || {}).filter(([, q]) => q > 0).map(([k, q]) => ({ name: Catalog.comboInfo(k).name, qty: q }));
  const info = { code, customer_name: o.customer_name, movie_key: o.movie_key, cinema: o.cinema, show_date: o.show_date, show_time: o.show_time, seats: o.seats || [], items };
  const no = (msg) => { throw httpError(msg, 409, { order: info }); };
  if (await Flow.showCancelled(o)) no('Suất chiếu đã bị hủy, đơn đang được hoàn tiền');
  if (!['CONFIRMED', 'CONFIRMED_LATE'].includes(o.status)) no('Đơn chưa thanh toán hoặc đã hoàn tiền');
  if (!items.length) no('Đơn này không có combo');
  if (o.combo_delivered_at) no(`Combo ĐÃ GIAO lúc ${new Date(o.combo_delivered_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} bởi ${o.combo_delivered_by}`);
  const shift = await needShift(staff);
  if (o.cinema && o.cinema !== shift.cinema_name) no(`Đơn của rạp khác: ${o.cinema}`);
  if (o.kind === 'FNB') {
    if (b.confirm !== true) return { ...info, delivered: false };
    await Ticket.checkin(b.code, staff, now, { cinema_id: shift.cinema_id }); // phiếu bắp nước dùng một lần, cùng sổ với quầy soát
  } else {
    const show = await Flow.showOf(o);
    if (show && now.getTime() > await require('./showtime-cancel').endOf(show)) no('Suất chiếu đã kết thúc');
    if (b.confirm !== true) return { ...info, delivered: false };
  }
  const [u] = await Store.update('orders', { id: o.id, combo_delivered_at: { is: null }, customer_cancel_at: { is: null }, status: o.status }, { combo_delivered_at: iso(now), combo_delivered_by: staff.full_name });
  if (!u) no('Combo vừa được quầy khác giao hoặc khách vừa hủy vé');
  await Flow.addHistory(u, `${staff.full_name} đã giao combo tại quầy`);
  return { ...info, delivered: true };
}

module.exports = { openShift, closeShift, currentShift, shiftView, listShifts, getShift, reconcile, board, saleShow, findMember, quote, sell, pay, abandon, reprint, deliverCombo, verifyStudent, giveBirthdayCombo, surcharge };
