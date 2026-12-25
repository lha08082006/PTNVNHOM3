// lib/ticket.js - Mã vé ký số và soát vé tại quầy (chống dùng vé hai lần)
//   Mã vạch (Đợt 11, đang dùng): "BC<10 số mã đơn><8 số chữ ký>" – Code 128 ngắn, dễ quét trên màn hình điện thoại.
//   Mã QR cũ (vé đã lưu trước đây vẫn nhận): "BETA1.<mã đơn>.<chữ ký 16 ký tự>".
//   Chữ ký HMAC bằng AUTH_SECRET – không giả được nếu không có khóa.
const crypto = require('crypto');
const Store = require('./store');
const Auth = require('./auth');
const Settings = require('./settings');
const Catalog = require('../catalog');

const httpError = (msg, http, extra = {}) => Object.assign(new Error(msg), { http }, extra);
const DEFAULT_SHOW_MIN = 170; // phim chưa nhập thời lượng: coi như suất kết thúc 3 giờ sau giờ chiếu (gồm quảng cáo)
const FNB_VALID_MS = 30 * 24 * 3600e3; // phiếu bắp nước dùng trong 30 ngày

function mac(code) {
  const key = Auth.secret();
  if (!key) throw httpError('Chưa cấu hình AUTH_SECRET trên máy chủ', 503);
  return crypto.createHmac('sha256', key).update('ticket:' + code).digest('base64url').slice(0, 16);
}

const sign = (code) => `BETA1.${code}.${mac(code)}`;

// Chữ ký 8 chữ số cho mã vạch (khóa riêng 'ticketbar:' để không suy ra được chữ ký QR)
function macDigits(code) {
  const key = Auth.secret();
  if (!key) throw httpError('Chưa cấu hình AUTH_SECRET trên máy chủ', 503);
  const h = crypto.createHmac('sha256', key).update('ticketbar:' + code).digest();
  return String(h.readUInt32BE(0) % 100000000).padStart(8, '0');
}
const barcode = (code) => code + macDigits(code);

// Đọc nội dung quét được: QR ký số, hoặc mã đơn gõ tay (không có chữ ký)
function parse(raw) {
  const s = String(raw || '').trim();
  const m = /^BETA1\.(BC\d{10})\.([A-Za-z0-9_-]{16})$/.exec(s);
  if (m) {
    const want = Buffer.from(mac(m[1]));
    const got = Buffer.from(m[2]);
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw httpError('Mã QR không hợp lệ (chữ ký sai) – vé có thể bị làm giả', 400);
    return { code: m[1], signed: true };
  }
  const code = s.toUpperCase().replace(/\s+/g, '');
  // Mã vạch: BC + 10 số mã đơn + 8 số chữ ký
  const b = /^(BC\d{10})(\d{8})$/.exec(code);
  if (b) {
    const want = Buffer.from(macDigits(b[1]));
    const got = Buffer.from(b[2]);
    if (!crypto.timingSafeEqual(got, want)) throw httpError('Mã vạch không hợp lệ (chữ ký sai) – vé có thể bị làm giả', 400);
    return { code: b[1], signed: true };
  }
  if (/^BC\d{10}$/.test(code)) return { code, signed: false };
  throw httpError('Không đọc được mã vé. Quét mã vạch trên vé hoặc nhập mã đơn BC...', 400);
}

async function lastCheckin(orderId) {
  return Store.one('ticket_checkins', { order_id: orderId });
}

// Soát vé: kiểm tra chữ ký, trạng thái đơn, đúng rạp của quầy, khung giờ, và chưa soát lần nào
//   opts.cinema_id: rạp quầy đang làm việc -> vé của rạp khác bị chặn TRƯỚC khi ghi nhận (không "đốt" vé)
//   opts.force    : nhân viên xác nhận vẫn cho vào dù khác rạp (ghi vào nhật ký thao tác)
//   opts.card_ok / combo_ok : đã xem thẻ ưu đãi / vẫn cho vào khi khách chưa nhận combo (Đợt 14)
//   opts.age_ok   : phim K / T13 / T16 / T18 phải có xác nhận của nhân viên: true = đủ điều kiện, false = từ chối (vé vẫn còn hiệu lực)
// Mọi lượt soát có kết quả đều ghi vào ticket_scans (Đợt 12); lượt đang chờ xác nhận tuổi / rạp chưa phải kết quả nên không ghi.
async function checkin(raw, staff, now = new Date(), opts = {}) {
  const log = async (result, code, note) => {
    try {
      await Store.insert('ticket_scans', { order_code: code || String(raw || '').slice(0, 60) || null, result, note: note ? String(note).slice(0, 300) : null, cinema_id: opts.cinema_id || null, staff_id: staff ? staff.id : null, staff_name: staff ? staff.full_name : null });
    } catch (e) { console.warn('[ticket_scans]', e.message); }
  };
  try {
    const s = await scan(raw, staff, now, opts);
    await log('HOP_LE', s.code, [s.forced_other && 'Vé của rạp khác, nhân viên cho vào', s.combo_skipped && 'Cho vào khi chưa nhận combo'].filter(Boolean).join('; ') || null);
    return s;
  } catch (e) {
    if (e.http && !e.needs && !e.wrong_cinema) await log(e.already ? 'DA_SOAT_TRUOC' : e.scan || 'KHONG_HOP_LE', e.summary && e.summary.code, e.message);
    throw e;
  }
}

// Điều kiện vào phòng chiếu theo phân loại phim
const AGE_ASK = {
  K: 'Phim K: khách dưới 13 tuổi phải xem cùng cha, mẹ hoặc người giám hộ.',
  T13: 'Phim T13: mọi khách trong đơn phải từ đủ 13 tuổi.', T16: 'Phim T16: mọi khách trong đơn phải từ đủ 16 tuổi.', T18: 'Phim T18: mọi khách trong đơn phải từ đủ 18 tuổi.'
};

// Đợt 14 (ĐX-20): vé ưu đãi mua trực tuyến chưa qua kiểm tra giấy tờ. Trả về phần chênh lệch với giá người lớn của suất;
// null = không phải kiểm tra (mua tại quầy, đã trả chênh lệch, hoặc giá người lớn bằng giá ưu đãi)
async function cardDue(order) {
  if (order.kind === 'FNB' || order.channel === 'QUAY' || order.surcharge_at) return null;
  const special = Object.entries(order.ticket_types || {}).filter(([, k]) => k && k !== 'ADULT' && k !== 'COUPLE');
  if (!special.length) return null;
  const CatalogDB = require('./catalog-db');
  const [st, pr] = [await CatalogDB.getShowtime(order.showtime_key), await CatalogDB.pricing()];
  if (!st) return null;
  const seats = special.map(([seat, k]) => ({ seat, label: (pr.allTypes[k] || {}).label || k,
    amount: Math.max(0, (Number(st.prices[require('../catalog').seatType(seat, st.layout)]) || 0) - (Number((order.seat_prices || {})[seat]) || 0)) })).filter(s => s.amount > 0);
  return seats.length ? { seats, amount: seats.reduce((s, x) => s + x.amount, 0) } : null;
}

async function scan(raw, staff, now, opts) {
  const { code, signed } = parse(raw);
  const order = await Store.one('orders', { code });
  if (!order) throw httpError('Không tìm thấy đơn ' + code, 404);
  const mv = await Store.one('movies', { id: order.movie_key || '' });
  const summary = {
    code: order.code, movie_key: order.movie_key, movie_title: mv ? Catalog.titleOf(mv.title) : order.movie_key, cinema: order.cinema, show_date: order.show_date, show_time: order.show_time,
    show_at: order.show_at, seats: order.seats || [], customer_name: order.customer_name, signed,
    ticket_types: order.ticket_types || {},
    kind: order.kind || 'TICKET', age: mv ? mv.age || null : null, combo_delivered_at: order.combo_delivered_at || null,
    // Đơn bắp nước: danh sách món để quầy giao
    items: Object.entries(order.combos || {}).filter(([, q]) => q > 0).map(([k, q]) => ({ key: k, name: require('../catalog').comboInfo(k).name, qty: q }))
  };
  // Phòng chiếu + rạp của suất (để quầy chỉ đường và so với rạp đang làm việc).
  // Chỉ tra bảng suất chiếu khi khóa là uuid: phiếu bắp nước có khóa "FNB:<mã rạp>" (database thật báo lỗi khi so cột uuid với chuỗi khác).
  const sk = String(order.showtime_key || '');
  const st = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(sk) ? await Store.one('showtimes', { id: sk }) : null;
  summary.room = st ? (st.room || null) : null;
  summary.cinema_id = st ? st.cinema_id : (sk.startsWith('FNB:') ? sk.slice(4) : null);
  // Vé ưu đãi (HSSV, trẻ em, người cao tuổi…): nhắc quầy kiểm tra giấy tờ theo từng ghế
  const types = (await require('./catalog-db').pricing()).allTypes;
  summary.special = Object.entries(summary.ticket_types)
    .filter(([, code]) => code && code !== 'ADULT' && code !== 'COUPLE')
    .map(([seat, code]) => ({ seat, code, label: (types[code] || {}).label || code, note: (types[code] || {}).note || '' }));
  if (order.surcharge_at) { summary.special = []; summary.surcharge_paid = Number(order.surcharge_amount) || 0; }
  if (st && st.cancelled_at) throw httpError('VÉ KHÔNG HỢP LỆ: suất chiếu đã bị rạp hủy, khách được hoàn tiền', 409, { summary, show_cancelled: true });
  if (!['CONFIRMED', 'CONFIRMED_LATE'].includes(order.status)) throw httpError('Đơn chưa xuất vé (trạng thái: ' + order.status + ')', 409, { summary });
  if (order.customer_cancel_at) throw httpError('VÉ KHÔNG HỢP LỆ: khách đang hủy vé này', 409, { summary });
  // Vé / phiếu của rạp khác với rạp quầy đang chọn
  if (opts.cinema_id) {
    const here = await Store.one('cinemas', { id: String(opts.cinema_id) });
    const other = summary.cinema_id ? summary.cinema_id !== String(opts.cinema_id) : !!(here && order.cinema && order.cinema !== here.name);
    if (here && other) {
      if (!opts.force) throw httpError(`VÉ CỦA RẠP KHÁC: ${order.cinema || '?'} – quầy đang chọn ${here.name}`, 409, { summary, wrong_cinema: true });
      summary.forced_other = true; // thật sự là vé rạp khác và nhân viên đã xác nhận cho vào -> ghi nhật ký ngoại lệ
    }
  }
  // Phiếu bắp nước: dùng một lần, trong 30 ngày kể từ khi thanh toán
  if (order.kind === 'FNB') {
    const paidAt = new Date(order.confirmed_at || order.paid_at || order.created_at).getTime();
    if (now.getTime() > paidAt + FNB_VALID_MS) throw httpError('Phiếu bắp nước đã quá hạn 30 ngày', 409, { summary });
  }
  if (order.show_at) {
    const t = new Date(order.show_at).getTime();
    const early = Settings.get('SOAT_SOM_PHUT');
    const length = Settings.get('QUANG_CAO_PHUT') + (Number(mv && mv.duration_min) || DEFAULT_SHOW_MIN);
    if (now.getTime() < t - early * 60000) throw httpError(`Chưa đến giờ soát vé (mở trước giờ chiếu ${early} phút)`, 409, { summary, scan: 'NGOAI_GIO' });
    if (now.getTime() > t + length * 60000) throw httpError('Suất chiếu đã kết thúc – vé hết hiệu lực', 409, { summary, scan: 'NGOAI_GIO' });
  }
  const prev = await lastCheckin(order.id);
  if (prev) throw httpError(`VÉ ĐÃ ĐƯỢC SOÁT lúc ${new Date(prev.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} bởi ${prev.staff_name}`, 409, { summary, already: true });
  const ask = order.kind === 'FNB' ? null : AGE_ASK[String(summary.age || '').toUpperCase()];
  if (ask && opts.age_ok === false) throw httpError('ĐÃ TỪ CHỐI: khách chưa đủ điều kiện độ tuổi. Vé vẫn còn hiệu lực, khách được soát lại trong khung giờ soát; rạp không hoàn tiền vì lý do độ tuổi.', 409, { summary, scan: 'TU_CHOI_DO_TUOI', age_refused: true });
  // Những việc nhân viên phải xác nhận trước khi ghi nhận vé (vé còn hiệu lực trong lúc chờ): độ tuổi, thẻ ưu đãi, combo chưa nhận
  const needs = [], say = [];
  if (ask && opts.age_ok !== true) { needs.push('age'); say.push(ask + ' Kiểm tra giấy tờ rồi xác nhận.'); }
  const due = opts.card_ok === true ? null : await cardDue(order);
  if (due) {
    summary.card_due = due;
    needs.push('card');
    say.push(`Vé ưu đãi, kiểm tra thẻ (${due.seats.map(s => s.seat + ' ' + s.label).join(', ')}). Khách không có thẻ thì quay lại quầy trả chênh lệch ${new Intl.NumberFormat('vi-VN').format(due.amount)}đ rồi quét lại.`);
  }
  if (order.kind !== 'FNB' && summary.items.length && !order.combo_delivered_at && opts.combo_ok !== true) {
    needs.push('combo');
    say.push('Combo chưa nhận: mời khách nhận tại quầy rồi quay lại quét vé.');
  }
  if (needs.length) throw httpError(say.join(' '), 409, { summary, needs, needs_age: needs.includes('age') });
  summary.combo_skipped = order.kind !== 'FNB' && summary.items.length > 0 && !order.combo_delivered_at;
  try {
    await Store.insert('ticket_checkins', { order_id: order.id, order_code: order.code, staff_id: staff ? staff.id : null, staff_name: staff ? staff.full_name : null, method: signed ? 'QR' : 'CODE' });
  } catch (e) {
    if (e.code === '23505') throw httpError('VÉ ĐÃ ĐƯỢC SOÁT (vừa có quầy khác quét)', 409, { summary, already: true });
    throw e;
  }
  // Khách bấm hủy vé đúng lúc quét: đơn đã khóa hoặc đổi trạng thái thì bỏ lượt soát vừa ghi
  const cur = await Store.one('orders', { id: order.id });
  if (!cur || cur.customer_cancel_at || cur.status !== order.status) {
    await Store.remove('ticket_checkins', { order_id: order.id });
    throw httpError('VÉ KHÔNG HỢP LỆ: đơn vừa được hủy', 409, { summary });
  }
  return summary;
}

module.exports = { sign, barcode, parse, checkin, lastCheckin, cardDue };
