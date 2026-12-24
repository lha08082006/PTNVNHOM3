// lib/dashboard.js - Số liệu tổng quan cho Quản lý / Kế toán: doanh thu, vé bán, hoàn tiền, lấp đầy ghế
const Store = require('./store');
const CatalogDB = require('./catalog-db');
const Catalog = require('../catalog');

// Khung giờ suất chiếu (giờ VN) để so sánh doanh thu
const SLOTS = [['MORNING', 'Sáng (trước 12:00)', 0, 12], ['AFTERNOON', 'Chiều (12:00–17:00)', 12, 17], ['EVENING', 'Tối (17:00–22:00)', 17, 22], ['LATE', 'Khuya (từ 22:00)', 22, 24]];
const slotOf = (hhmm) => { const h = Number(String(hhmm || '').slice(0, 2)); return (SLOTS.find(s => h >= s[2] && h < s[3]) || SLOTS[2])[0]; };
const refundedAfterSale = (o) => ['REFUND_REQUESTED', 'REFUNDED', 'MANUAL_REVIEW'].includes(o.status) && !!o.confirmed_at;
const CHANNEL = { ONLINE: 'Trực tuyến', QUAY: 'Tại quầy' };
const comboValue = (o) => Catalog.comboAmount(o);
const seatValue = (o) => Object.values(o.seat_prices || {}).reduce((s, v) => s + Number(v || 0), 0);

const PAID = ['CONFIRMED', 'CONFIRMED_LATE'];
// Lý do hoàn mà khoản tiền CHƯA TỪNG được tính vào doanh thu (doanh thu chỉ cộng tổng tiền của đơn đã xuất vé):
// chuyển thừa (phần thừa), chuyển trễ / mất ghế / sát giờ chiếu (đơn không xuất vé), chuyển thiếu rồi hết giờ,
// chuyển trùng, sai số tiền, hủy suất, khách tự hủy (đơn đã rời trạng thái xuất vé nên không còn trong doanh thu). Các khoản này KHÔNG trừ vào doanh thu thuần.
const NON_REVENUE_REASONS = new Set(['EXCESS', 'LATE', 'SEAT_TAKEN', 'NEAR_SHOWTIME', 'SHORT', 'DUPLICATE', 'MISMATCH', 'HUY_SUAT', 'KHACH_HUY']);
const pct1 = (a, b) => (b ? Math.round(a / b * 1000) / 10 : 0); // phần trăm 1 chữ số thập phân (0,4% không bị làm tròn thành 0%)

async function build({ from, to } = {}) {
  const today = CatalogDB.vnToday();
  const end = /^\d{4}-\d{2}-\d{2}$/.test(to || '') ? to : today;
  const start = /^\d{4}-\d{2}-\d{2}$/.test(from || '') ? from : CatalogDB.addDays(end, -13);
  const fromIso = CatalogDB.vnIso(start, '00:00');
  const toIso = CatalogDB.vnIso(CatalogDB.addDays(end, 1), '00:00');

  // Đơn đã xuất vé trong kỳ (theo thời điểm xác nhận) + kỳ liền trước để so sánh. Kỳ có hôm nay thì chỉ so
  // cùng khoảng thời gian đã trôi qua (vd 10:00 sáng nay so với tới 10:00 sáng của kỳ trước), không so nửa ngày với cả ngày.
  const allPaid = (await Store.find('orders', { status: { in: PAID } }, { order: null, limit: 50000 })).map(require('./flow').withSurcharge);
  const inWin = (o, a, b) => { const t = new Date(o.confirmed_at || o.created_at).getTime(); return t >= a && t < b; };
  const fromMs = new Date(fromIso).getTime(), toMs = new Date(toIso).getTime(), spanMs = toMs - fromMs;
  const elapsed = Math.max(0, Math.min(toMs, Date.now()) - fromMs);
  const orders = allPaid.filter(o => inWin(o, fromMs, toMs));
  const prevOrders = allPaid.filter(o => inWin(o, fromMs - spanMs, fromMs - spanMs + elapsed));
  const allRefunds = await Store.find('refunds', {}, { order: null, limit: 50000 });
  const refunds = allRefunds.filter(r => r.status === 'DONE').filter(r => { const t = r.done_at || r.created_at; return t >= fromIso && t < toIso; });
  // Tiền phải hoàn phát sinh trong kỳ: hồ sơ hoàn tạo trong kỳ (≈ lúc tiền vào), mọi trạng thái kể cả chưa hoàn xong
  const owed = allRefunds.filter(r => r.created_at >= fromIso && r.created_at < toIso).reduce((s, r) => s + Number(r.amount || 0), 0);
  const movies = Object.fromEntries((await Store.find('movies', {}, { order: null, limit: 500 })).map(m => [m.id, m.title]));

  const days = [];
  for (let d = start; d <= end; d = CatalogDB.addDays(d, 1)) days.push({ date: d, revenue: 0, orders: 0, tickets: 0 });
  const dayOf = Object.fromEntries(days.map(d => [d.date, d]));
  const byMovie = {}, byCinema = {};
  const bySlot = Object.fromEntries(SLOTS.map(s => [s[0], { key: s[0], label: s[1], revenue: 0, tickets: 0, orders: 0 }]));
  const vouchers = {};
  // Đợt 12 (khóa luận, chức năng 6.1): doanh thu vé và combo theo kênh bán, theo suất chiếu; đổi điểm là một dòng riêng của báo cáo khuyến mãi
  const byChannel = Object.fromEntries(Object.keys(CHANNEL).map(k => [k, { key: k, label: CHANNEL[k], orders: 0, tickets: 0, ticket_revenue: 0, combo_revenue: 0, revenue: 0 }]));
  const byShow = {};
  const pointsPromo = { orders: 0, points: 0, discount: 0, revenue: 0, cancelled: 0 };
  const newVoucher = (code) => (vouchers[code] = vouchers[code] || { code, uses: 0, discount: 0, revenue: 0, cancelled: 0 });
  const mix = { ticket: 0, fnb_with_ticket: 0, fnb_only: 0, discount: 0, points: 0 };
  let revenue = 0, tickets = 0;
  for (const o of orders) {
    // Cơ cấu doanh thu: giá niêm yết vé / bắp nước, phần giảm do voucher và do điểm Beta Club
    const sv = seatValue(o), cv = comboValue(o), pts = o.points_amount != null ? Number(o.points_amount) : (Number(o.points_used) || 0) * Catalog.LOYALTY.POINT_VALUE;
    const disc = Math.max(0, sv + cv - pts - Number(o.total || 0));
    mix.points += pts; mix.discount += disc;
    if (o.kind === 'FNB') mix.fnb_only += cv; else { mix.ticket += sv; mix.fnb_with_ticket += cv; }
    if (o.voucher) {
      newVoucher(o.voucher);
      vouchers[o.voucher].uses++; vouchers[o.voucher].discount += disc; vouchers[o.voucher].revenue += Number(o.total || 0);
    }
    if (Number(o.points_used) > 0) { pointsPromo.orders++; pointsPromo.points += Number(o.points_used); pointsPromo.discount += pts; pointsPromo.revenue += Number(o.total || 0); }
    const add = (x) => { x.orders++; x.tickets += (o.seats || []).length; x.ticket_revenue += o.kind === 'FNB' ? 0 : sv; x.combo_revenue += cv; x.revenue += Number(o.total || 0); };
    add(byChannel[o.channel === 'QUAY' ? 'QUAY' : 'ONLINE']);
    if (o.kind !== 'FNB' && o.showtime_key) add(byShow[o.showtime_key] = byShow[o.showtime_key] || { id: o.showtime_key, movie: movies[o.movie_key] || o.movie_key, cinema: o.cinema, date: o.show_date, time: o.show_time, show_at: o.show_at, orders: 0, tickets: 0, ticket_revenue: 0, combo_revenue: 0, revenue: 0 });
    if (o.kind !== 'FNB') { const sl = bySlot[slotOf(o.show_time)]; sl.revenue += o.total; sl.tickets += (o.seats || []).length; sl.orders++; }
    const day = dayOf[CatalogDB.vnParts(o.confirmed_at || o.created_at).date];
    const n = (o.seats || []).length;
    revenue += o.total; tickets += n;
    if (day) { day.revenue += o.total; day.orders++; day.tickets += n; }
    const mk = o.kind === 'FNB' ? '(bap-nuoc)' : (o.movie_key || '?');
    byMovie[mk] = byMovie[mk] || { key: mk, title: movies[mk] || (mk === '(bap-nuoc)' ? 'Bắp nước mua riêng' : mk), revenue: 0, tickets: 0, ticket_revenue: 0, combo_revenue: 0 };
    byMovie[mk].ticket_revenue += o.kind === 'FNB' ? 0 : sv; byMovie[mk].combo_revenue += cv;
    byMovie[mk].revenue += o.total; byMovie[mk].tickets += n;
    const ck = o.cinema || '?';
    byCinema[ck] = byCinema[ck] || { name: ck, revenue: 0, tickets: 0 };
    byCinema[ck].revenue += o.total; byCinema[ck].tickets += n;
  }
  // Đơn dùng khuyến mãi / điểm đã bán rồi bị hủy để hoàn tiền
  const undone = (await Store.find('orders', { status: { in: ['REFUND_REQUESTED', 'REFUNDED', 'MANUAL_REVIEW'] } }, { order: null, limit: 50000 })).filter(o => refundedAfterSale(o) && inWin(o, fromMs, toMs));
  for (const o of undone) { if (o.voucher) newVoucher(o.voucher).cancelled++; if (Number(o.points_used) > 0) pointsPromo.cancelled++; }
  // Lấp đầy của từng suất có doanh thu trong kỳ (200 suất gần nhất)
  const showRows = Object.values(byShow).sort((a, b) => String(b.show_at).localeCompare(String(a.show_at)));
  const info = Object.fromEntries((await CatalogDB.showtimesByIds(showRows.slice(0, 200).map(s => s.id))).map(s => [s.id, s]));
  for (const s of showRows.slice(0, 200)) { const x = info[s.id]; if (x) { s.date = x.date; s.time = x.time; s.room = x.room; s.sold = x.seats_total - x.seats_free; s.seats_total = x.seats_total; s.fill = pct1(s.sold, x.seats_total); } }
  const refunded = refunds.reduce((s, r) => s + Number(r.amount || 0), 0);
  // Chỉ khoản hoàn làm giảm doanh thu (hiện chưa có lý do nào như vậy: đơn bị hủy đã rời trạng thái xuất vé)
  const reversal = refunds.filter(r => !NON_REVENUE_REASONS.has(r.reason)).reduce((s, r) => s + Number(r.amount || 0), 0);
  // Khách tự hủy vé trong kỳ: phần tiền rạp giữ lại (điểm tích từ đơn đã dùng mất) vẫn là tiền của rạp dù đơn không còn doanh thu
  const kept = (await Store.find('orders', { status: { in: ['REFUND_REQUESTED', 'REFUNDED', 'MANUAL_REVIEW', 'CANCELLED'] } }, { order: null, limit: 50000 }))
    .filter(o => Number(o.cancel_deduct) > 0 && o.customer_cancel_at >= fromIso && o.customer_cancel_at < toIso).reduce((s, o) => s + Number(o.cancel_deduct), 0);
  // Hoàn tiền theo lý do
  const REASON = require('./flow').REFUND_REASON_LABEL;
  const refundByReason = {};
  for (const r of refunds) { const k = r.reason || '?'; refundByReason[k] = refundByReason[k] || { reason: k, label: REASON[k] || k, count: 0, amount: 0 }; refundByReason[k].count++; refundByReason[k].amount += Number(r.amount || 0); }
  // Beta Club trong kỳ
  const ledger = (await Store.find('point_ledger', {}, { order: null, limit: 100000 })).filter(r => r.created_at >= fromIso && r.created_at < toIso);
  const pts = (k) => ledger.filter(r => r.kind === k).reduce((s, r) => s + Number(r.points || 0), 0);
  const loyalty = { earned: pts('EARN'), birthday: pts('BIRTHDAY'), redeemed: -pts('REDEEM') - pts('RETURN'), expired: -pts('EXPIRE') };
  // Lấp đầy các suất ĐÃ chiếu trong kỳ (ghế đã bán / tổng ghế): tới hôm nay, tối đa 92 ngày gần nhất của kỳ,
  // đọc từng đoạn 14 ngày (mỗi lần đọc tối đa 3.000 suất) -> kỳ dài không bị cắt mất phần cuối như trước
  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
  const occTo = end < today ? end : today;
  const occFrom = start > CatalogDB.addDays(occTo, -91) ? start : CatalogDB.addDays(occTo, -91);
  const parts = [];
  for (let d = occFrom; d <= occTo; d = CatalogDB.addDays(d, 14)) parts.push(CatalogDB.showtimes({ from: d, days: Math.min(14, dayDiff(d, occTo) + 1), includePast: true, report: true }));
  const nowD = new Date();
  const past = (await Promise.all(parts)).flat().filter(s => new Date(s.starts_at) < nowD);
  const pastSeats = past.reduce((s, x) => s + x.seats_total, 0), pastSold = past.reduce((s, x) => s + (x.seats_total - x.seats_free), 0);
  const occByMovie = {};
  for (const s of past) { const k = s.movie ? s.movie.title : s.movie_key; occByMovie[k] = occByMovie[k] || { title: k, sold: 0, total: 0, shows: 0 }; occByMovie[k].sold += s.seats_total - s.seats_free; occByMovie[k].total += s.seats_total; occByMovie[k].shows++; }

  // Lấp đầy ghế các suất trong 3 ngày tới
  const upcoming = (await CatalogDB.showtimes({ from: today, days: 3, report: true }))
    .map(s => ({ id: s.id, movie: s.movie ? s.movie.title : s.movie_key, cinema: s.cinema, date_label: s.date_label, time: s.time,
      sold: s.seats_total - s.seats_free, total: s.seats_total, rate: pct1(s.seats_total - s.seats_free, s.seats_total) }));
  const totalSeats = upcoming.reduce((s, x) => s + x.total, 0);
  const soldSeats = upcoming.reduce((s, x) => s + x.sold, 0);

  const pendingManual = (await Store.find('refunds', { status: { in: ['FORM_SUBMITTED', 'ACC_RETURNED', 'CS_APPROVED', 'PAID_OUT'] } }, { order: null, limit: 5000 })).length;
  const openTickets = (await Store.find('support_tickets', { status: { neq: 'RESOLVED' } }, { order: null, limit: 5000 })).length;

  return {
    from: start, to: end,
    kpi: { revenue, orders: orders.length, tickets, refunded, reversal, kept, net: revenue + kept - reversal, avg_order: orders.length ? Math.round(revenue / orders.length) : 0,
      occupancy_3d: pct1(soldSeats, totalSeats), pending_manual_refunds: pendingManual, open_tickets: openTickets,
      occupancy_period: pct1(pastSold, pastSeats),
      // Tỷ lệ tiền phải hoàn trên tổng tiền nhận trong kỳ (doanh thu + tiền phải hoàn phát sinh trong kỳ), KHÔNG phải trên doanh thu
      owed, received: revenue + owed, refund_rate: pct1(owed, revenue + owed) },
    occupancy_from: occFrom <= occTo ? occFrom : null, occupancy_to: occFrom <= occTo ? occTo : null,
    // Kỳ liền trước (cùng khoảng thời gian đã trôi qua) – để hiện ▲▼ so sánh
    kpi_prev: { revenue: prevOrders.reduce((s, o) => s + Number(o.total || 0), 0), orders: prevOrders.length,
      tickets: prevOrders.reduce((s, o) => s + (o.seats || []).length, 0) },
    mix, loyalty,
    point_value: Catalog.LOYALTY.POINT_VALUE, by_channel: Object.values(byChannel), by_showtime: showRows.slice(0, 200), by_showtime_total: showRows.length, points_promo: pointsPromo,
    by_slot: Object.values(bySlot),
    vouchers: Object.values(vouchers).sort((a, b) => b.uses - a.uses),
    refunds_by_reason: Object.values(refundByReason).sort((a, b) => b.amount - a.amount),
    occupancy_by_movie: Object.values(occByMovie).map(x => ({ ...x, rate: pct1(x.sold, x.total) })).sort((a, b) => b.rate - a.rate),
    days,
    by_movie: Object.values(byMovie).sort((a, b) => b.revenue - a.revenue),
    by_cinema: Object.values(byCinema).sort((a, b) => b.revenue - a.revenue),
    upcoming_total: upcoming.length,
    upcoming: upcoming.sort((a, b) => b.rate - a.rate).slice(0, 20)
  };
}

// Báo cáo Quản lý dạng CSV (mở bằng Excel): mỗi phần một bảng, cách nhau dòng trống
function toCsv(d) {
  const esc = (v) => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const L = [];
  const table = (title, head, rows) => { L.push(esc(title)); L.push(head.map(esc).join(',')); rows.forEach(r => L.push(r.map(esc).join(','))); L.push(''); };
  const k = d.kpi;
  table('BÁO CÁO QUẢN LÝ BETA CINEMAS ' + d.from + ' → ' + d.to, ['Chỉ số', 'Giá trị'], [
    ['Doanh thu (đơn đã xuất vé)', k.revenue], ['Đã hoàn cho khách (không tính vào doanh thu)', k.refunded], ['Tiền giữ lại khi khách hủy vé', k.kept], ['Doanh thu thuần (gồm tiền giữ lại)', k.net], ['Tiền phải hoàn phát sinh trong kỳ (mọi trạng thái)', k.owed], ['Tỷ lệ tiền phải hoàn trên tổng tiền nhận (%)', k.refund_rate],
    ['Số đơn', k.orders], ['Số vé', k.tickets], ['Giá trị đơn trung bình', k.avg_order], ['Lấp đầy suất đã chiếu trong kỳ (%)', k.occupancy_period]]);
  table('CƠ CẤU DOANH THU (giá niêm yết)', ['Hạng mục', 'Số tiền'], [['Vé', d.mix.ticket], ['Bắp nước kèm vé', d.mix.fnb_with_ticket], ['Bắp nước mua riêng', d.mix.fnb_only], ['Giảm do voucher', -d.mix.discount], ['Trả bằng điểm Beta Club', -d.mix.points]]);
  table('THEO NGÀY', ['Ngày', 'Doanh thu', 'Đơn', 'Vé'], d.days.map(x => [x.date, x.revenue, x.orders, x.tickets]));
  table('THEO PHIM', ['Phim', 'Vé', 'Doanh thu vé (giá niêm yết)', 'Doanh thu combo', 'Thực thu sau giảm'], d.by_movie.map(x => [x.title, x.tickets, x.ticket_revenue, x.combo_revenue, x.revenue]));
  table('THEO KÊNH BÁN', ['Kênh', 'Đơn', 'Vé', 'Doanh thu vé (giá niêm yết)', 'Doanh thu combo', 'Thực thu sau giảm'], d.by_channel.map(x => [x.label, x.orders, x.tickets, x.ticket_revenue, x.combo_revenue, x.revenue]));
  table('THEO SUẤT CHIẾU', ['Phim', 'Rạp', 'Ngày', 'Giờ', 'Đơn', 'Vé', 'Doanh thu vé (giá niêm yết)', 'Doanh thu combo', 'Thực thu sau giảm', 'Lấp đầy (%)'], d.by_showtime.map(x => [x.movie, x.cinema, x.date, x.time, x.orders, x.tickets, x.ticket_revenue, x.combo_revenue, x.revenue, x.fill]));
  table('THEO RẠP', ['Rạp', 'Doanh thu', 'Vé'], d.by_cinema.map(x => [x.name, x.revenue, x.tickets]));
  table('THEO KHUNG GIỜ SUẤT CHIẾU', ['Khung giờ', 'Doanh thu', 'Đơn', 'Vé'], d.by_slot.map(x => [x.label, x.revenue, x.orders, x.tickets]));
  table('LẤP ĐẦY THEO PHIM (suất đã chiếu)', ['Phim', 'Số suất', 'Ghế bán', 'Tổng ghế', 'Lấp đầy (%)'], d.occupancy_by_movie.map(x => [x.title, x.shows, x.sold, x.total, x.rate]));
  table('HIỆU QUẢ KHUYẾN MÃI', ['Chương trình', 'Số đơn', 'Tiền giảm', 'Doanh thu sau giảm', 'Đơn bị hủy để hoàn tiền'], d.vouchers.map(x => [x.code, x.uses, x.discount, x.revenue, x.cancelled]).concat([['Đổi điểm Beta Club', d.points_promo.orders, d.points_promo.discount, d.points_promo.revenue, d.points_promo.cancelled]]));
  table('HOÀN TIỀN THEO LÝ DO', ['Lý do', 'Số hồ sơ', 'Số tiền'], d.refunds_by_reason.map(x => [x.label, x.count, x.amount]));
  table('BETA CLUB (điểm)', ['Hạng mục', 'Điểm'], [['Tích từ đơn hàng', d.loyalty.earned], ['Quà sinh nhật (chính sách cũ)', d.loyalty.birthday], ['Đã dùng (trừ phần hoàn lại)', d.loyalty.redeemed], ['Hết hạn', d.loyalty.expired]]);
  return '\ufeff' + L.join('\r\n');
}

module.exports = { build, toCsv, SLOTS };
