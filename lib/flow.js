// lib/flow.js - Bộ máy quy trình đối soát thanh toán 3 tầng
//
// Tầng 1 (trong 10 phút giữ ghế): chờ Webhook 2 phút -> Short Polling 15 giây/lần (4 lần)
//         -> Final Check 2 phút/lần -> lần tra cứu chốt khi hết 10 phút.
//         (Đợt 12: các mốc thời gian là giá trị mặc định, Quản trị sửa được trong admin – lib/settings.js)
// Tầng 2 (sau khi hết giờ giữ ghế, cửa sổ 24 giờ): quét đơn EXPIRED 2 phút/lần trong 30 phút đầu rồi 30 phút/lần,
//         kiểm tra chéo BR-01; tiền về muộn thì hoàn ngay. Quá 24 giờ không có tiền -> FAILED và báo khách.
//         (Đợt 13: bỏ cấp vé bù. Trạng thái CONFIRMED_LATE chỉ còn ở đơn cũ, vé của các đơn đó vẫn dùng được.)
// Tầng 3: hoàn tiền tự động có idempotencyKey (BR-04), gửi lại mỗi chu kỳ Job trong hạn 24 giờ
//         (BR-05); quá hạn -> MANUAL_REVIEW + RefundForm + SupportTicket (BR-06).
//
// Mọi hàm đều idempotent: gọi lại nhiều lần (webhook trùng, nhiều tab cùng hỏi trạng thái,
// cron chạy chồng) không tạo vé trùng hay lệnh hoàn trùng. Đổi trạng thái đơn dùng
// "compare-and-set" (chỉ cập nhật khi trạng thái vẫn là trạng thái cũ).
const Store = require('./store');
const Gateway = require('./gateway');
const Catalog = require('../catalog');
const Mailer = require('./mailer');
const CatalogDB = require('./catalog-db');
const Ticket = require('./ticket');
const Points = require('./points');
const Settings = require('./settings');

const MIN = 60 * 1000;
const CONFIG = {
  HOLD_MS: 10 * MIN,
  WEBHOOK_WAIT_MS: 2 * MIN,
  SHORT_POLL_MS: 15 * 1000,
  SHORT_POLL_COUNT: 4,
  FINAL_CHECK_MS: 2 * MIN,
  JOB_MS: 30 * MIN,
  EARLY_JOB_MS: 2 * MIN,          // ĐX-07: chu kỳ quét trong EARLY_WINDOW_MS đầu sau khi hết hạn giữ ghế
  EARLY_WINDOW_MS: 30 * MIN,
  SCAN_WINDOW_MS: 24 * 60 * MIN,
  REFUND_DEADLINE_MS: 24 * 60 * MIN,
  ALERT_CONSECUTIVE_ERRORS: 3
};

// Lịch tra cứu Tầng 1 tính từ lúc tạo đơn: 2:00, 2:15, 2:30, 2:45 (Short Polling)
// rồi 4:45, 6:45, 8:45 (Final Check 2 phút/lần). Lần chốt lúc 10:00 do expireTier1 thực hiện.
const TIER1_SCHEDULE = [];
// Tính lại lịch tra cứu và các câu có số phút sau khi tham số hệ thống thay đổi (mảng được thay nội dung tại chỗ)
function rebuildSchedule() {
  const s = [];
  for (let n = 0; n < CONFIG.SHORT_POLL_COUNT; n++) {
    s.push({ at: CONFIG.WEBHOOK_WAIT_MS + n * CONFIG.SHORT_POLL_MS, phase: 'SHORT_POLL', n: n + 1 });
  }
  let t = s[s.length - 1].at + CONFIG.FINAL_CHECK_MS;
  let k = 1;
  while (t < CONFIG.HOLD_MS) { s.push({ at: t, phase: 'FINAL_CHECK', n: k++ }); t += CONFIG.FINAL_CHECK_MS; }
  TIER1_SCHEDULE.splice(0, TIER1_SCHEDULE.length, ...s);
}
const mins = (ms) => Math.round(ms / MIN);
const every = (ms) => (ms % MIN ? Math.round(ms / 1000) + ' giây' : mins(ms) + ' phút') + '/lần';

const STATUS_LABEL = {
  PENDING: 'Đang chờ thanh toán',
  CONFIRMED: 'Đã xuất vé',
  CONFIRMED_LATE: 'Đã cấp vé bù',
  EXPIRED: 'Đang chờ đối soát tiền',
  REFUND_REQUESTED: 'Đang hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
  MANUAL_REVIEW: 'Chờ xử lý thủ công',
  CANCELLED: 'Đã hủy',
  FAILED: 'Thanh toán thất bại'
};

const REFUND_REASON_LABEL = {
  LATE: 'Tiền về sau thời gian giữ ghế',
  // Hai lý do dưới chỉ còn ở hồ sơ hoàn trước Đợt 13
  SEAT_TAKEN: 'Ghế đã được bán cho khách khác',
  NEAR_SHOWTIME: 'Còn dưới 30 phút trước giờ chiếu',
  SHORT: 'Chuyển thiếu tiền và hết thời gian giữ ghế',
  EXCESS: 'Hoàn phần tiền chuyển thừa',
  DUPLICATE: 'Thanh toán trùng cho đơn đã xuất vé',
  MISMATCH: 'Dữ liệu giao dịch không khớp (cần CSKH kiểm tra)',
  HUY_SUAT: 'Suất chiếu đã bị rạp hủy',
  KHACH_HUY: 'Khách tự hủy vé'
};
rebuildSchedule();
const LATE_MONEY = 'Đã nhận được tiền sau thời gian giữ ghế – tiền đang được hoàn';

const iso = (d) => new Date(d).toISOString();
const vnd = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + 'đ';

// ---------------------------------------------------------------------------
// Tiện ích
// ---------------------------------------------------------------------------
function parseShowAt(showDate, showTime, now = new Date()) {
  const tm = String(showTime || '').match(/(\d{1,2}):(\d{2})/);
  if (!tm) return null;
  const vnNow = new Date(now.getTime() + 7 * 60 * MIN);
  let d, m, y;
  const dm = String(showDate || '').match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
  if (dm) { d = +dm[1]; m = +dm[2]; y = dm[3] ? +dm[3] : vnNow.getUTCFullYear(); }
  else if (/hôm nay|today/i.test(showDate || '') || !showDate) { d = vnNow.getUTCDate(); m = vnNow.getUTCMonth() + 1; y = vnNow.getUTCFullYear(); }
  else return null;
  let t = Date.UTC(y, m - 1, d, +tm[1] - 7, +tm[2]);
  if (!dm || !dm[3]) { if (t < now.getTime() - 60 * 24 * 60 * MIN) t = Date.UTC(y + 1, m - 1, d, +tm[1] - 7, +tm[2]); }
  return new Date(t).toISOString();
}

function genCode(prefix, digits) {
  let s = '';
  for (let i = 0; i < digits; i++) s += Math.floor(Math.random() * 10);
  return prefix + (s[0] === '0' ? '1' + s.slice(1) : s);
}

async function log(orderCode, api, phase, result, detail = {}) {
  try {
    await Store.insert('gateway_logs', { order_code: orderCode, api, phase, result, detail });
  } catch (e) { console.warn('[log]', e.message); }
}

// Gửi thông báo đa kênh (BR-09). EMAIL gửi thật qua Resend khi đã cấu hình (lib/mailer.js);
// SMS chưa tích hợp nhà mạng (chỉ ghi nhật ký). Mọi kênh đều ghi lại nội dung để đối chiếu.
async function notify(order, event, title, message, channels = ['WEB', 'EMAIL', 'SMS']) {
  for (const channel of channels) {
    let recipient = channel === 'EMAIL' ? (order.email || 'chưa có email') : channel === 'SMS' ? (order.phone || 'chưa có SĐT') : 'website';
    if (channel === 'EMAIL' && order.email) {
      const r = await Mailer.send({ to: order.email, title, message, orderCode: order.code });
      if (r.sent) recipient += ' (đã gửi)';
      else if (r.reason !== 'not-configured') { recipient += ' (lỗi gửi: ' + String(r.reason).slice(0, 80) + ')'; console.warn('[mail]', order.code, r.reason); }
    }
    // Chưa tích hợp nhà mạng SMS: chỉ ghi nhật ký, không gửi
    if (channel === 'SMS') recipient += ' (chưa gửi – chưa tích hợp SMS)';
    try {
      await Store.insert('notifications', { order_code: order.code, channel, event, title, message, recipient });
    } catch (e) { console.warn('[notify]', e.message); }
  }
}

// Đổi trạng thái có điều kiện (compare-and-set) + ghi lịch sử. Trả về đơn mới hoặc null nếu bị luồng khác đổi trước.
async function transition(order, toStatus, patch = {}, note = '') {
  const history = Array.isArray(order.history) ? order.history.slice() : [];
  history.push({ at: iso(Date.now()), from: order.status, to: toStatus, note });
  const rows = await Store.update('orders', { id: order.id, status: order.status }, { ...patch, status: toStatus, history });
  if (!rows.length) return null;
  // Beta Club: xuất vé -> cộng điểm; đơn không thành -> trả lại điểm đã dùng (idempotent)
  await Points.onStatus(rows[0]);
  // Hệ thống đã tự xử lý xong (xuất vé / hoàn tiền) -> đóng các phiếu "khách báo lỗi" còn mở
  if (['CONFIRMED', 'CONFIRMED_LATE', 'REFUNDED'].includes(toStatus)) {
    await Store.update('support_tickets', { order_code: order.code, type: 'PAYMENT_REPORT', status: { neq: 'RESOLVED' } },
      { status: 'RESOLVED', decision: 'AUTO', note: `Hệ thống tự xử lý: ${STATUS_LABEL[toStatus]}`, updated_at: iso(Date.now()) });
  }
  return rows[0];
}

async function addHistory(order, note) {
  const history = Array.isArray(order.history) ? order.history.slice() : [];
  history.push({ at: iso(Date.now()), from: order.status, to: order.status, note });
  const rows = await Store.update('orders', { id: order.id }, { history });
  return rows[0] || order;
}

// ---------------------------------------------------------------------------
// Ghế: giữ, bán, nhả, khóa nguyên tử
// ---------------------------------------------------------------------------
async function clearStaleHolds(showtimeKey, seats, now = new Date()) {
  await Store.remove('seat_holds', { showtime_key: showtimeKey, seat_id: { in: seats }, status: 'HELD', expires_at: { lt: iso(now) } });
}

async function claimSeats(order, status, expiresAt) {
  const seats = order.seats || [];
  await clearStaleHolds(order.showtime_key, seats);
  const done = [];
  for (const seat of seats) {
    try {
      await Store.insert('seat_holds', { showtime_key: order.showtime_key, seat_id: seat, order_id: order.id, status, expires_at: expiresAt });
      done.push(seat);
    } catch (e) {
      if (e.code !== '23505') throw e;
      const holder = await Store.one('seat_holds', { showtime_key: order.showtime_key, seat_id: seat });
      if (holder && holder.order_id === order.id) { done.push(seat); continue; }
      for (const s of done) await Store.remove('seat_holds', { showtime_key: order.showtime_key, seat_id: s, order_id: order.id });
      return { ok: false, taken: seat };
    }
  }
  return { ok: true };
}

// Đợt 12: suất chiếu của đơn đã bị rạp hủy chưa (đơn bắp nước có khóa "FNB:<rạp>" nên không có suất)
const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const showOf = async (order) => (order && UUID_RE.test(order.showtime_key || '') ? Store.one('showtimes', { id: order.showtime_key }) : null);
const showCancelled = async (order) => !!((await showOf(order)) || {}).cancelled_at;

const sellSeats = (order) => Store.update('seat_holds', { order_id: order.id }, { status: 'SOLD', expires_at: null });
const releaseSeats = (order) => Store.remove('seat_holds', { order_id: order.id, status: 'HELD' });

async function takenSeats(showtimeKey, now = new Date()) {
  const rows = await Store.find('seat_holds', { showtime_key: showtimeKey }, { order: null });
  return rows.filter(r => r.status === 'SOLD' || (r.expires_at && new Date(r.expires_at) > now))
    .map(r => ({ seat: r.seat_id, status: r.status }));
}

// ---------------------------------------------------------------------------
// Tạo đơn (PENDING + khóa ghế 10 phút)
// ---------------------------------------------------------------------------
async function createOrder(input, now = new Date()) {
  // Giá luôn do máy chủ tính (giá ghế theo suất chiếu + combo + voucher đã kiểm tra trong DB);
  // số tiền trình duyệt gửi lên chỉ dùng để đối chiếu
  const fnb = input.kind === 'FNB';
  if (!fnb && !input.trusted_movie && !Catalog.getMovie(input.movie_key)) throw Object.assign(new Error('Phim không tồn tại: ' + (input.movie_key || '')), { http: 400 });
  const q = Catalog.quote({
    seats: input.seats, combos: input.combos, voucher: input.voucher, prices: input.prices,
    ticket_types: input.ticket_types || {}, types: input.types || undefined, show_dow: input.show_dow != null ? input.show_dow : null,
    points: input.points || 0, fnb, layout: input.layout || null,
    vouchers: input.voucher_def ? { [input.voucher_def.code]: input.voucher_def } : undefined
  });
  const seats = q.seats.map(s => s.id);
  const total = q.total;
  // Cột của Đợt 12: chỉ ghi khi database đã chạy migration, để đơn trực tuyến không bị lỗi trong lúc chờ chạy file
  const extra = Settings.schemaReady() ? {
    combo_prices: Object.fromEntries(q.combos.map(c => [c.key, c.price])), points_amount: q.points_discount,
    ...(input.channel === 'QUAY' ? { channel: 'QUAY', shift_id: input.shift_id, sold_by_name: input.sold_by_name } : {})
  } : {};
  if (!(total > 0)) throw Object.assign(new Error('Số tiền đơn hàng không hợp lệ'), { http: 400 });
  if (input.total != null && Math.round(Number(input.total)) !== total) {
    throw Object.assign(new Error(`Giá đơn hàng đã được cập nhật thành ${vnd(total)}. Vui lòng kiểm tra lại trước khi thanh toán.`), { http: 409, quote: q });
  }

  const showtimeKey = input.showtime_key || [input.movie_key, input.cinema, input.show_date, input.show_time].join('|');
  const holdExpires = new Date(now.getTime() + CONFIG.HOLD_MS);
  let order;
  for (let i = 0; i < 3 && !order; i++) {
    try {
      order = await Store.insert('orders', {
        code: input.code || genCode('BC', 10),
        user_id: input.user_id || null,
        phone: input.phone || null,
        email: input.email || null,
        customer_name: input.customer_name || null,
        movie_key: input.movie_key || '',
        cinema: input.cinema || '',
        show_date: input.show_date || '',
        show_time: input.show_time || '',
        show_at: input.show_at || parseShowAt(input.show_date, input.show_time, now),
        showtime_key: showtimeKey,
        seats,
        combos: Object.fromEntries(q.combos.map(c => [c.key, c.qty])),
        // Loại vé theo từng ghế (Người lớn / HSSV / Trẻ em / Người cao tuổi / Ghế đôi) – quầy soát vé đối chiếu giấy tờ
        ticket_types: Object.fromEntries(q.seats.map(s => [s.id, s.ticket_type])),
        // Giá thực trả từng ghế (đã gồm giá theo khung giờ và giảm theo loại vé) – hóa đơn dùng đúng số này
        seat_prices: Object.fromEntries(q.seats.map(s => [s.id, s.price])),
        voucher: q.voucher,
        kind: fnb ? 'FNB' : 'TICKET',
        points_used: q.points_used,
        total,
        paid_amount: 0,
        status: 'PENDING',
        hold_expires_at: iso(holdExpires),
        check_seq: 0,
        sandbox: input.sandbox || null,
        ...extra,
        history: [{ at: iso(now), from: null, to: 'PENDING', note: input.channel === 'QUAY' ? `Nhân viên ${input.sold_by_name} lập đơn tại quầy, khóa ghế ${mins(CONFIG.HOLD_MS)} phút` : fnb ? `Tạo đơn bắp nước, hiển thị VietQR (thanh toán trong ${mins(CONFIG.HOLD_MS)} phút)` : `Tạo đơn, khóa ghế ${mins(CONFIG.HOLD_MS)} phút, hiển thị VietQR` }],
        created_at: iso(now)
      });
    } catch (e) {
      if (e.code !== '23505' || input.code) throw e;
    }
  }

  if (!order) throw Object.assign(new Error('Không tạo được đơn hàng, vui lòng thử lại'), { http: 503 });
  let seatRes;
  try {
    seatRes = await claimSeats(order, 'HELD', iso(holdExpires));
  } catch (e) {
    // Lỗi bất ngờ khi giữ ghế (mạng, database…): dọn đơn vừa tạo để không còn "đơn ma" chờ thanh toán
    await Store.remove('seat_holds', { order_id: order.id }).catch(() => {});
    await Store.remove('orders', { id: order.id }).catch(() => {});
    throw e;
  }
  if (!seatRes.ok) {
    await Store.remove('orders', { id: order.id });
    throw Object.assign(new Error(`Ghế ${seatRes.taken} vừa có người khác giữ hoặc đã bán. Vui lòng chọn ghế khác.`), { http: 409, taken: seatRes.taken });
  }
  // Quản lý hủy suất đúng lúc đơn đang được tạo: ghế vừa khóa xong thì suất đã hủy -> bỏ đơn
  if (await showCancelled(order)) {
    await Store.remove('seat_holds', { order_id: order.id });
    await Store.remove('orders', { id: order.id });
    throw Object.assign(new Error('Suất chiếu vừa bị rạp hủy. Vui lòng chọn suất khác.'), { http: 409 });
  }
  if (q.points_used > 0) {
    try {
      await Points.redeem(order.user_id, order.code, q.points_used, now);
    } catch (e) {
      await Store.remove('seat_holds', { order_id: order.id });
      await Store.remove('orders', { id: order.id });
      throw e;
    }
  }
  return order;
}

// ---------------------------------------------------------------------------
// Hoàn tiền (Tầng 3)
// ---------------------------------------------------------------------------
function sourceAccountOf(txs) {
  for (const t of txs || []) {
    const s = (t.raw && t.raw.sender) || null;
    if (s && s.acc_number) return s;
  }
  return null;
}

async function createRefund(order, { amount, reason, txs, status = 'REQUESTED', key, counter_method = null }, now = new Date()) {
  const txRef = (txs || []).map(t => t.reference_code).join('+') || 'NO_TX';
  const idempotencyKey = key || `${order.code}:${reason}:${txRef}`;
  const existing = await Store.one('refunds', { idempotency_key: idempotencyKey });
  if (existing) return existing;
  try {
    return await Store.insert('refunds', {
      code: genCode('REF-', 8),
      order_id: order.id,
      order_code: order.code,
      amount,
      reason,
      status,
      idempotency_key: idempotencyKey,
      tx_refs: txRef,
      source_account: sourceAccountOf(txs),
      attempts: 0,
      is_manual: status === 'MANUAL_REVIEW',
      ...(counter_method ? { counter_method } : {}),
      deadline_at: iso(now.getTime() + CONFIG.REFUND_DEADLINE_MS),
      created_at: iso(now)
    });
  } catch (e) {
    if (e.code === '23505') return Store.one('refunds', { idempotency_key: idempotencyKey });
    throw e;
  }
}

// Phiếu nào của đơn nói về khoản tiền này (hồ sơ hoàn, dữ liệu lệch, khách báo đã chuyển tiền, khách xin hoàn / chuyển nhầm).
// Góp ý dịch vụ của cùng đơn không đổi trạng thái theo hồ sơ hoàn tiền.
const MONEY_TICKETS = ['MANUAL_REVIEW', 'DATA_MISMATCH', 'PAYMENT_REPORT'], MONEY_CATEGORIES = ['REFUND', 'WRONG_TRANSFER', 'PAYMENT_NO_TICKET'];
const isMoneyTicket = (t) => MONEY_TICKETS.includes(t.type) || (t.type === 'GENERAL' && MONEY_CATEGORIES.includes((t.context || {}).category));
async function updateMoneyTickets(order, refund, patch) {
  const rows = (await Store.find('support_tickets', { order_code: order.code, status: { neq: 'RESOLVED' } })).filter(isMoneyTicket);
  if (!rows.length) return 0;
  const context = await buildContext(order, refund);
  // Phiếu khách tự viết giữ nguyên nội dung khách khai, chỉ thêm tình trạng đơn mới
  for (const t of rows) await Store.update('support_tickets', { id: t.id }, { ...patch, context: t.type === 'GENERAL' ? { ...t.context, ...context } : context, updated_at: iso(Date.now()) });
  return rows.length;
}

async function openTicket(order, { type, priority = 'HIGH', summary, refund = null }) {
  const open = await Store.find('support_tickets', { order_code: order.code, type, status: { neq: 'RESOLVED' } }, { limit: 1 });
  const context = await buildContext(order, refund);
  if (open[0]) {
    const rows = await Store.update('support_tickets', { id: open[0].id }, { context, updated_at: iso(Date.now()) });
    return rows[0];
  }
  return Store.insert('support_tickets', {
    code: genCode('CS-', 6),
    order_code: order.code,
    refund_code: refund ? refund.code : null,
    type, priority, status: 'OPEN', summary, context,
    updated_at: iso(Date.now())
  });
}

// BR-11: gom sẵn ngữ cảnh để CSKH không phải hỏi lại khách
async function buildContext(order, refund) {
  const txs = await Store.find('bank_transactions', { code: order.code }, { order: 'transaction_date', asc: true });
  const logs = await Store.find('gateway_logs', { order_code: order.code }, { limit: 20 });
  const rf = refund || (await Store.find('refunds', { order_code: order.code }, { limit: 1 }))[0] || null;
  return {
    order: {
      code: order.code, status: order.status, total: order.total, paid_amount: order.paid_amount,
      phone: order.phone, email: order.email, customer_name: order.customer_name,
      movie_key: order.movie_key, cinema: order.cinema, show_date: order.show_date, show_time: order.show_time,
      seats: order.seats, created_at: order.created_at, hold_expires_at: order.hold_expires_at
    },
    transactions: txs.map(t => ({ reference_code: t.reference_code, amount: t.amount, transaction_date: t.transaction_date, content: t.content, gateway: t.gateway })),
    refund: rf ? {
      code: rf.code, amount: rf.amount, reason: rf.reason, status: rf.status, attempts: rf.attempts, last_error: rf.last_error,
      form: rf.form_submitted_at ? { bank_name: rf.bank_name, acc_number: rf.acc_number, acc_name: rf.acc_name, has_receipt: !!rf.receipt_url } : null
    } : null,
    gateway_logs: logs.map(l => ({ at: l.created_at, api: l.api, phase: l.phase, result: l.result }))
  };
}

async function processRefund(refund, { force = false } = {}, now = new Date()) {
  if (!['REQUESTED', 'RETRYING'].includes(refund.status)) return refund;
  if (!force && refund.last_attempt_at && now - new Date(refund.last_attempt_at) < CONFIG.JOB_MS) return refund;

  const order = await Store.one('orders', { id: refund.order_id });
  if (!order) return refund;

  // Quá hạn tự hoàn 24 giờ -> chuyển xử lý thủ công (BR-06)
  if (now >= new Date(refund.deadline_at)) return escalateRefund(refund, order, `Quá hạn ${mins(CONFIG.REFUND_DEADLINE_MS) / 60} giờ tự hoàn tiền mà cổng thanh toán vẫn chưa hoàn được`);

  // BR-04: kiểm tra chéo lại trước khi gửi lệnh (trừ giá trị vé còn hiệu lực và các khoản đã hoàn)
  const txs = await Store.find('bank_transactions', { code: order.code, transfer_type: 'in' });
  const { received, max } = await require('./refund-limit').limitOf(refund);
  if (Number(refund.amount) > max) {
    await log(order.code, 'REFUND', 'CROSS_CHECK', 'REJECTED', { amount: refund.amount, received, max });
    return escalateRefund(refund, order, `Hồ sơ ghi hoàn ${vnd(refund.amount)} nhưng đơn chỉ còn ${vnd(max)} phải hoàn – cần kiểm tra thủ công`);
  }
  if (!refund.verified_at) {
    const rows = await Store.update('refunds', { id: refund.id }, { verified_at: iso(now) });
    refund = rows[0] || refund;
  }

  const source = refund.source_account || sourceAccountOf(txs) || {};
  const res = await Gateway.refund({ refund, order, source });
  const attempts = Number(refund.attempts || 0) + 1;
  await log(order.code, 'REFUND', attempts === 1 ? 'REFUND' : 'RETRY', res.ok ? 'SUCCESS' : 'ERROR', { attempt: attempts, error: res.error, ref: res.ref, key: refund.idempotency_key });

  // Cổng báo không tự hoàn được (VietQR không có tài khoản nguồn, khách trả bằng nhiều kênh…) -> chuyển thủ công ngay, không chờ hết 24 giờ
  if (!res.ok && res.manual) return escalateRefund({ ...refund, attempts, last_error: res.error }, order, res.error);
  if (!res.ok) {
    const rows = await Store.update('refunds', { id: refund.id, status: refund.status }, { status: 'RETRYING', attempts, last_attempt_at: iso(now), last_error: res.error });
    return rows[0] || refund;
  }

  const rows = await Store.update('refunds', { id: refund.id, status: refund.status }, {
    status: 'DONE', attempts, last_attempt_at: iso(now), approved_at: iso(now), done_at: iso(now),
    refund_ref: res.ref, source_account: source, is_manual: false, last_error: null
  });
  const done = rows[0];
  if (!done) return refund;

  // Đơn chỉ "đã hoàn tiền" khi mọi khoản hoàn của đơn đều xong (hủy suất: mỗi khoản tiền đã nhận là một lệnh hoàn)
  if (['REFUND_REQUESTED', 'MANUAL_REVIEW'].includes(order.status) && !(await openRefunds(order))) {
    await transition(order, 'REFUNDED', {}, `Đã gửi lệnh hoàn ${vnd(done.amount)} về tài khoản nguồn (mã ${res.ref})`);
  } else {
    await addHistory(order, `Đã hoàn ${vnd(done.amount)} (${REFUND_REASON_LABEL[done.reason] || done.reason})`);
  }
  await notify(order, 'REFUNDED', 'Đã gửi lệnh hoàn tiền',
    `Beta Cinemas đã gửi lệnh hoàn ${vnd(done.amount)} cho đơn ${order.code} ${source.acc_number ? `về tài khoản ${source.bank_name || ''} ${maskAcc(source.acc_number)}` : 'về ví / thẻ bạn đã dùng để thanh toán'}. Thời gian tiền về tùy ngân hàng (thường 3–7 ngày làm việc).`);
  return done;
}

const maskAcc = (a) => (a ? String(a).replace(/.(?=.{4})/g, '•') : '');

// Khách nhận tiền hoàn bằng cách nào – câu thêm vào thông báo, viết theo tình trạng thật của các hồ sơ hoàn vừa lập
async function refundHow(order) {
  const rows = (await Store.find('refunds', { order_code: order.code, status: { neq: 'DONE' } }, { order: null, limit: 20 })).filter(r => !r.counter_method);
  if (rows.some(r => r.status === 'MANUAL_REVIEW')) return 'Vui lòng mở đơn để nhập tài khoản nhận tiền; tiền về sau 3–7 ngày làm việc kể từ khi bạn gửi thông tin.';
  if (rows.some(r => r.acc_number)) return 'Tiền được chuyển vào tài khoản bạn đã lưu trong 3–7 ngày làm việc, bạn không cần làm thêm thủ tục.';
  return 'Tiền về nguồn bạn đã dùng để thanh toán, thường sau 3–7 ngày làm việc. Bạn không cần làm thêm thủ tục.';
}

const openRefunds = async (order) => (await Store.find('refunds', { order_code: order.code, status: { neq: 'DONE' } }, { order: null, limit: 20 })).length;

// Đợt 16: hoàn thủ công thì chép luôn tài khoản khách đã lưu (account.html) vào hồ sơ, khách không phải điền biểu mẫu.
// Vẫn đủ hai người xử lý: CSKH đối chiếu với sổ cái, Kế toán chi. Cần ảnh biên lai thì CSKH bấm "Yêu cầu khách bổ sung".
// Trả về hồ sơ mới, hoặc null nếu khách chưa lưu tài khoản.
async function useSavedAccount(rf, order, acc) {
  if (rf.counter_method || !order.user_id) return null;
  if (!acc) {
    try { acc = await require('./bank-account').get(order.user_id); } catch (e) { console.warn('[refund] không đọc được tài khoản khách lưu:', e.message); }
    if (!acc) return null;
  }
  const rows = await Store.update('refunds', { id: rf.id, status: rf.status, receipt_url: { is: null } }, {
    status: 'FORM_SUBMITTED', bank_name: acc.bank_name, acc_number: acc.acc_number, acc_name: acc.acc_name, form_submitted_at: iso(Date.now())
  });
  return rows[0] || null;
}

// Khách lưu / đổi tài khoản khi đang có khoản hoàn thủ công: áp dụng cho hồ sơ chưa qua CSKH. Trả về mã các đơn được áp dụng.
async function applySavedAccount(customerId, acc) {
  const orders = new Map((await Store.find('orders', { user_id: customerId }, { order: null, limit: 1000 })).map(o => [o.code, o]));
  const open = orders.size ? await Store.find('refunds', { order_code: { in: [...orders.keys()] }, status: { in: ['MANUAL_REVIEW', 'FORM_SUBMITTED'] } }, { order: null, limit: 100 }) : [];
  const done = [];
  for (const r of open) {
    // Khách đã gửi biểu mẫu có biên lai, hoặc CSKH đang chờ khách bổ sung: đi tiếp theo biểu mẫu
    if (r.receipt_url || r.cs_decision) continue;
    const rf = await useSavedAccount(r, orders.get(r.order_code), acc);
    if (!rf) continue;
    const order = await addHistory(orders.get(r.order_code), `Khách cập nhật tài khoản nhận hoàn tiền cho hồ sơ ${rf.code}`);
    orders.set(order.code, order);
    await updateMoneyTickets(order, rf, { status: 'OPEN' });
    done.push(order.code);
  }
  return [...new Set(done)];
}

const savedAccountNote = (rf) => `Beta Cinemas sẽ chuyển ${vnd(rf.amount)} vào tài khoản bạn đã lưu: ${rf.bank_name} ${maskAcc(rf.acc_number)}. Nhân viên đối chiếu rồi chuyển khoản trong 3–7 ngày làm việc, bạn không cần điền biểu mẫu. Muốn nhận ở tài khoản khác, bạn đổi trong Tài khoản, mục Tài khoản nhận hoàn tiền.`;

async function escalateRefund(refund, order, why) {
  const rows = await Store.update('refunds', { id: refund.id }, { status: 'MANUAL_REVIEW', is_manual: true, last_error: why });
  let rf = rows[0] || refund;
  let ord = order;
  if (['REFUND_REQUESTED', 'EXPIRED', 'CANCELLED', 'FAILED'].includes(order.status)) {
    ord = (await transition(order, 'MANUAL_REVIEW', { manual_reason: why }, why)) || order;
  } else {
    ord = await addHistory(order, why);
  }
  const saved = await useSavedAccount(rf, ord);
  if (saved) rf = saved;
  await openTicket(ord, { type: 'MANUAL_REVIEW', summary: why, refund: rf });
  if (saved) {
    await notify(ord, 'REFUND_ACCOUNT', 'Hoàn tiền vào tài khoản bạn đã lưu', `Đơn ${ord.code}: ${savedAccountNote(rf)}`);
    return rf;
  }
  await notify(ord, 'REFUND_FORM', 'Cần bổ sung thông tin nhận hoàn tiền',
    `Beta Cinemas hoàn ${vnd(rf.amount)} cho đơn ${ord.code} bằng chuyển khoản. Vui lòng điền biểu mẫu thông tin ngân hàng và ảnh biên lai; tiền về sau 3–7 ngày làm việc. Lưu sẵn tài khoản nhận hoàn trong mục Tài khoản thì lần sau bạn không phải điền.`);
  return rf;
}

// ---------------------------------------------------------------------------
// Đánh giá thanh toán
// ---------------------------------------------------------------------------
async function queryGateway(order, phase, now) {
  try {
    const g = await Gateway.queryStatus(order, now);
    await log(order.code, 'QUERY_STATUS', phase, g.status, { amount: g.amount, txs: g.txs.map(t => t.reference_code) });
    return g;
  } catch (e) {
    await log(order.code, 'QUERY_STATUS', phase, 'ERROR', { error: e.message });
    return null;
  }
}

// Tầng 1: tiền về trong lúc ghế còn giữ cho chính đơn này (BR-01a + BR-02)
async function settleWithinHold(order, g, phaseNote) {
  const amount = g.amount;
  if (amount > 0 && await showCancelled(order)) return refundCancelledShow(order, g, new Date());
  if (amount === order.total || amount > order.total) {
    // Khóa ghế trước khi xuất vé: đơn được xử lý trễ có thể đã mất ghế vào tay khách khác -> hoàn tiền, không bán trùng
    const held = await sellSeats(order);
    if (held.length < (order.seats || []).length) return refundLate(order, g);
    const confirmed = await transition(order, 'CONFIRMED', {
      paid_amount: amount, paid_at: g.firstTxAt, confirmed_at: iso(Date.now()),
      source_account: sourceAccountOf(g.txs)
    }, `${phaseNote}: cổng báo SUCCESS ${vnd(amount)}, khớp mã đơn – xuất vé`);
    if (!confirmed) {
      // Luồng khác vừa đổi trạng thái: chỉ giữ ghế lại nếu đơn đã có vé
      const cur = await Store.one('orders', { id: order.id });
      if (!cur || !['CONFIRMED', 'CONFIRMED_LATE'].includes(cur.status)) await Store.remove('seat_holds', { order_id: order.id });
      return null;
    }
    // Suất bị hủy đúng lúc đơn vừa xuất vé: chuyển hoàn tiền ngay, không để vé của suất đã hủy còn hiệu lực
    if (await showCancelled(confirmed)) return require('./showtime-cancel').releaseOrder(confirmed);
    await notify(confirmed, 'CONFIRMED', 'Đặt vé thành công',
      confirmed.kind === 'FNB'
        ? `Đơn bắp nước ${confirmed.code} đã thanh toán. Xuất trình mã vạch tại quầy ${confirmed.cinema} để nhận món (dùng trong 30 ngày).`
        : `Vé điện tử cho đơn ${confirmed.code} (ghế ${confirmed.seats.join(', ')}) đã được xuất. Xuất trình mã vé tại quầy để vào rạp.`);
    if (amount > order.total) {
      const rf = await createRefund(confirmed, { amount: amount - order.total, reason: 'EXCESS', txs: g.txs });
      await processRefund(rf, { force: true });
    }
    return confirmed;
  }
  if (amount > 0 && amount !== order.paid_amount) {
    const rows = await Store.update('orders', { id: order.id, status: 'PENDING' }, { paid_amount: amount });
    const o = rows[0] || order;
    await addHistory(o, `${phaseNote}: mới nhận ${vnd(amount)}/${vnd(order.total)} – chờ khách chuyển bù ${vnd(order.total - amount)}`);
    await notify(o, 'PARTIAL', 'Đã nhận một phần thanh toán',
      `Đơn ${o.code} mới nhận ${vnd(amount)}. Vui lòng chuyển thêm ${vnd(order.total - amount)} trước khi hết giờ giữ ghế.`, ['WEB']);
    return o;
  }
  return order;
}

// Đợt 12: tiền về cho đơn thuộc suất đã bị rạp hủy -> không xuất vé, hoàn đúng số đã nhận
async function refundCancelledShow(order, g, now) {
  await releaseSeats(order);
  const o = await transition(order, 'REFUND_REQUESTED', { paid_amount: g.amount, paid_at: g.firstTxAt, source_account: sourceAccountOf(g.txs) },
    `Suất chiếu đã bị rạp hủy – hoàn lại ${vnd(g.amount)} đã nhận`);
  if (!o) return null;
  await refundReceived(o, g.txs, now);
  await notify(o, 'SHOW_CANCELLED', 'Suất chiếu đã bị rạp hủy – tiền sẽ được hoàn',
    `Suất ${o.show_time} ${o.show_date} tại ${o.cinema} đã bị rạp hủy. Beta Cinemas hoàn lại ${vnd(g.amount)} của đơn ${o.code}. ${await refundHow(o)}`);
  return Store.one('orders', { id: o.id });
}

// Mỗi khoản tiền đã nhận qua cổng mà chưa hoàn -> một lệnh hoàn riêng. Đơn từng được hoàn một phần (chuyển thừa…)
// thì chỉ hoàn phần còn lại. Khóa idempotency theo mã giao dịch nên gọi lại không hoàn hai lần.
// Khách tự hủy vé: phần điểm thiếu (cancel_deduct) được giữ lại.
async function refundParts(order, txs, reason = 'HUY_SUAT') {
  const before = (await Store.find('refunds', { order_code: order.code }, { order: null, limit: 100 })).filter(r => r.reason !== reason).reduce((s, r) => s + Number(r.amount || 0), 0);
  let skip = before + (Number(order.cancel_deduct) || 0); // trừ phần đã hoàn / đang hoàn vào các giao dịch đến sau trước
  const parts = [];
  for (const t of txs.slice().reverse()) {
    const back = Math.min(skip, Number(t.amount || 0));
    skip -= back;
    if (Number(t.amount || 0) - back > 0) parts.push({ t, amount: Number(t.amount) - back });
  }
  return parts.reverse();
}
async function refundReceived(order, txs, now = new Date(), reason = 'HUY_SUAT') {
  const made = [];
  for (const p of await refundParts(order, txs, reason)) made.push(await createRefund(order, { amount: p.amount, reason, txs: [p.t], key: `${order.code}:${reason}:${p.t.reference_code}` }, now));
  for (const rf of made) await processRefund(rf, { force: true }, now);
  return made;
}

// Tầng 1 kết thúc: hết thời gian giữ ghế
async function expireTier1(order, now, why = `Hết ${mins(CONFIG.HOLD_MS)} phút`) {
  const g = await queryGateway(order, 'EXPIRY_CHECK', now);
  if (g && g.status === 'SUCCESS' && g.amount >= order.total && new Date(g.firstTxAt) <= new Date(order.hold_expires_at)) {
    return settleWithinHold(order, g, 'Tra cứu chốt lúc hết giờ');
  }
  await releaseSeats(order);
  await Gateway.cancelOrder(order);
  await log(order.code, 'CANCEL_ORDER', 'EXPIRY_CHECK', 'OK', {});

  // Đã nhận một phần nhưng không đủ -> hoàn phần đã nhận
  if (g && g.status === 'SUCCESS' && g.amount > 0 && g.amount < order.total) {
    const o = await transition(order, 'REFUND_REQUESTED', { paid_amount: g.amount }, `Hết giờ giữ ghế, mới nhận ${vnd(g.amount)}/${vnd(order.total)} – hoàn lại phần đã nhận`);
    if (!o) return null;
    const rf = await createRefund(o, { amount: g.amount, reason: 'SHORT', txs: g.txs });
    await notify(o, 'REFUND_REQUESTED', 'Đơn hết hạn – đang hoàn tiền', `Đơn ${o.code} hết thời gian giữ ghế khi chưa đủ tiền. Beta Cinemas hoàn lại ${vnd(g.amount)} bạn đã chuyển.`);
    await processRefund(rf, { force: true });
    return Store.one('orders', { id: o.id });
  }

  const lateMoney = g && g.status === 'SUCCESS' && g.amount >= order.total;
  const unclear = !g || g.status === 'PENDING' || order.reported_at || lateMoney;
  if (unclear) {
    const o = await transition(order, 'EXPIRED', {
      expired_at: iso(now), scan_until: iso(now.getTime() + CONFIG.SCAN_WINDOW_MS), job_checked_at: iso(now)
    }, `${why}, chưa rõ kết quả thanh toán – nhả ghế, hủy mã QR, đưa vào danh sách quét (ScanList) ${mins(CONFIG.SCAN_WINDOW_MS) / 60} giờ`);
    // Tiền về đúng lúc vừa hết giờ -> xử lý ngay theo Tầng 2 thay vì chờ chu kỳ Job
    if (o && lateMoney) return settleAfterHold(o, g, 'EXPIRY_CHECK', now);
    if (o) await notify(o, 'EXPIRED', 'Đang đối soát giao dịch',
      `Đơn ${o.code} đã hết giờ giữ ghế nhưng hệ thống vẫn đang đối soát với ngân hàng. Nếu bạn đã chuyển tiền, khoản tiền sẽ được hoàn lại và bạn sẽ nhận được thông báo trong vòng ${mins(CONFIG.SCAN_WINDOW_MS) / 60} giờ – không cần liên hệ CSKH.`, ['WEB', 'EMAIL']);
    return o;
  }
  return transition(order, 'CANCELLED', {}, `${why}, không có giao dịch – hủy đơn, nhả ghế`);
}

// Khách tự hủy đơn đang chờ thanh toán (chưa chuyển đồng nào) để nhả ghế ngay.
// Đi đúng đường "hết giờ giữ ghế": nếu cổng chưa chắc chắn thì đơn vào ScanList 24 giờ,
// nên tiền chuyển muộn vẫn được hoàn tự động.
async function cancelByCustomer(order, now = new Date()) {
  const conflict = (msg) => Object.assign(new Error(msg), { http: 409 });
  if (order && order.channel === 'QUAY') throw conflict('Đơn này do nhân viên lập tại quầy. Vui lòng nhờ nhân viên hủy đơn.');
  if (!order || order.status !== 'PENDING') throw conflict('Đơn không còn ở trạng thái chờ thanh toán nên không thể hủy.');
  if (Number(order.paid_amount || 0) > 0) throw conflict('Đơn đã nhận một phần tiền. Vui lòng chuyển bù hoặc chờ hết giờ giữ ghế để được hoàn lại.');
  const g = await queryGateway(order, 'CUSTOMER_CANCEL', now);
  if (g && g.status === 'SUCCESS' && g.amount > 0) {
    // Tiền vừa về đúng lúc khách bấm hủy: không hủy, xử lý giao dịch như bình thường
    if (g.amount >= order.total) return settleWithinHold(order, g, 'Tra cứu khi khách bấm hủy');
    throw conflict('Hệ thống vừa nhận một phần tiền cho đơn này. Vui lòng chuyển bù hoặc chờ hết giờ giữ ghế để được hoàn lại.');
  }
  order = (await addHistory(order, 'Khách chủ động hủy đơn trước khi thanh toán')) || order;
  return expireTier1(order, now, 'Khách hủy đơn');
}

// Tầng 2: tiền được xác nhận sau khi đơn đã EXPIRED/CANCELLED/FAILED (BR-01b)
async function settleAfterHold(order, g, phase, now) {
  const refunds = await Store.find('refunds', { order_code: order.code });
  // BR-01 (3): chưa xuất vé, chưa hoàn tiền; khớp số tiền và mã đơn
  if (refunds.length) return order;
  if (g.amount > 0 && await showCancelled(order)) return refundCancelledShow(order, g, now);
  if (g.amount !== order.total) {
    await log(order.code, 'QUERY_STATUS', phase, 'MISMATCH', { amount: g.amount, total: order.total });
    const why = `Kiểm tra chéo thất bại: nhận ${vnd(g.amount)} nhưng đơn ${vnd(order.total)} – chuyển CSKH kiểm tra`;
    const o = await transition(order, 'MANUAL_REVIEW', { paid_amount: g.amount, manual_reason: why }, why);
    if (!o) return null;
    let rf = await createRefund(o, { amount: g.amount, reason: 'MISMATCH', txs: g.txs, status: 'MANUAL_REVIEW' });
    const saved = await useSavedAccount(rf, o);
    if (saved) rf = saved;
    await openTicket(o, { type: 'DATA_MISMATCH', summary: why, refund: rf });
    if (saved) {
      await notify(o, 'REFUND_ACCOUNT', 'Giao dịch cần CSKH kiểm tra', `Số tiền nhận được cho đơn ${o.code} không khớp giá trị đơn. ${savedAccountNote(rf)}`);
      return o;
    }
    await notify(o, 'REFUND_FORM', 'Giao dịch cần CSKH kiểm tra',
      `Số tiền nhận được cho đơn ${o.code} không khớp giá trị đơn. Vui lòng điền biểu mẫu thông tin ngân hàng và ảnh biên lai để CSKH đối chiếu và hoàn tiền.`);
    return o;
  }

  return refundLate(order, g, now);
}

// Đợt 13 (ĐX-13): tiền về khi đơn không còn giữ ghế -> hoàn ngay toàn bộ, không cấp vé bù
async function refundLate(order, g, now = new Date()) {
  const o = await transition(order, 'REFUND_REQUESTED', { paid_amount: g.amount, paid_at: g.firstTxAt, source_account: sourceAccountOf(g.txs) },
    `Nhận ${vnd(g.amount)} khi đơn không còn giữ ghế – chuyển hoàn tiền`);
  if (!o) return null;
  await Store.remove('seat_holds', { order_id: o.id });
  const rf = await createRefund(o, { amount: g.amount, reason: 'LATE', txs: g.txs }, now);
  await notify(o, 'REFUND_REQUESTED', LATE_MONEY,
    `Đơn ${o.code}: hệ thống nhận được ${vnd(g.amount)} khi ghế đã được nhả nên không xuất vé. Beta Cinemas hoàn lại toàn bộ số tiền này, tiền thường về tài khoản sau 3–7 ngày làm việc.`);
  await processRefund(rf, { force: true }, now);
  return Store.one('orders', { id: o.id });
}

// ---------------------------------------------------------------------------
// tick(): đưa một đơn tiến tới trạng thái đúng theo thời gian hiện tại
// ---------------------------------------------------------------------------
async function tick(order, { phase = null, force = false } = {}, now = new Date()) {
  if (!order) return null;
  const st = order.status;

  // Đơn lập tại quầy: chỉ xuất vé khi nhân viên ghi nhận đã thu tiền, nên hết giờ giữ ghế là hủy (không hỏi cổng)
  if (st === 'PENDING' && order.channel === 'QUAY' && phase !== 'WEBHOOK') {
    if (now < new Date(order.hold_expires_at)) return order;
    const o = await transition(order, 'CANCELLED', {}, 'Hết thời gian giữ ghế, quầy chưa thu tiền – hủy đơn, nhả ghế');
    if (o) await releaseSeats(o);
    return o;
  }

  if (st === 'PENDING') {
    if (now >= new Date(order.hold_expires_at)) return expireTier1(order, now);
    const elapsed = now - new Date(order.created_at);
    const due = TIER1_SCHEDULE.filter(s => s.at <= elapsed).length;
    const seq = Number(order.check_seq || 0);
    if (phase === 'WEBHOOK' || force || due > seq) {
      const step = TIER1_SCHEDULE[Math.max(0, due - 1)];
      const label = phase || (due > seq ? `${step.phase}` : 'MANUAL');
      const rows = await Store.update('orders', { id: order.id, status: 'PENDING' }, { check_seq: Math.max(seq, due), last_check_at: iso(now) });
      const o = rows[0] || order;
      const g = await queryGateway(o, label, now);
      if (g && g.status === 'SUCCESS') {
        const note = phase === 'WEBHOOK' ? 'Webhook SePay' : label === 'SHORT_POLL' ? `Short Polling lần ${step.n}` : label === 'FINAL_CHECK' ? `Final Check lần ${step.n}` : 'Tra cứu theo yêu cầu';
        return settleWithinHold(o, g, note);
      }
      return o;
    }
    return order;
  }

  if (st === 'EXPIRED' || (['CANCELLED', 'FAILED'].includes(st) && (phase === 'WEBHOOK' || force))) {
    const lastJob = order.job_checked_at || order.expired_at || order.hold_expires_at;
    const early = now - new Date(order.expired_at || order.hold_expires_at) < CONFIG.EARLY_WINDOW_MS;
    const jobDue = now - new Date(lastJob) >= (early ? Math.min(CONFIG.EARLY_JOB_MS, CONFIG.JOB_MS) : CONFIG.JOB_MS);
    const windowOver = order.scan_until && now >= new Date(order.scan_until);
    if (!(force || phase === 'WEBHOOK' || jobDue || windowOver)) return order;
    const label = phase === 'WEBHOOK' ? 'WEBHOOK' : 'JOB_30M';
    if (st === 'EXPIRED') await Store.update('orders', { id: order.id }, { job_checked_at: iso(now) });
    const g = await queryGateway(order, label, now);
    if (g && g.status === 'SUCCESS') return settleAfterHold(order, g, label, now);
    if (st === 'EXPIRED' && windowOver) {
      const o = await transition(order, 'FAILED', {}, `Hết cửa sổ đối soát ${mins(CONFIG.SCAN_WINDOW_MS) / 60} giờ, không nhận được tiền – đơn thất bại`);
      if (o) await notify(o, 'FAILED', 'Đơn không thành công', `Hệ thống đã đối soát với ngân hàng trong ${mins(CONFIG.SCAN_WINDOW_MS) / 60} giờ và không nhận được tiền cho đơn ${o.code}. Đơn đã đóng, bạn có thể đặt vé lại. Nếu tài khoản của bạn đã bị trừ tiền, vui lòng bấm "Báo lỗi" ở trang đơn hàng.`, ['WEB', 'EMAIL']);
      return o;
    }
    return Store.one('orders', { id: order.id });
  }

  // Đơn đã xuất vé/đã hoàn mà lại có thêm tiền vào -> hoàn phần thanh toán trùng/thừa
  if (['CONFIRMED', 'CONFIRMED_LATE', 'REFUNDED'].includes(st) && phase === 'WEBHOOK') {
    const g = await queryGateway(order, 'WEBHOOK', now);
    if (g && g.status === 'SUCCESS') {
      const keep = st === 'REFUNDED' ? Number(order.cancel_deduct) || 0 : order.pay_method ? 0 : order.total; // đơn đã thu tiền tại quầy: tiền chuyển khoản đến sau là trùng
      const refundedOrPlanned = (await Store.find('refunds', { order_code: order.code })).reduce((s, r) => s + Number(r.amount || 0), 0);
      const extra = g.amount - keep - refundedOrPlanned;
      if (extra > 0) {
        const lastTx = g.txs[g.txs.length - 1];
        const rf = await createRefund(order, { amount: extra, reason: st === 'REFUNDED' ? 'LATE' : 'DUPLICATE', txs: [lastTx] }, now);
        await addHistory(order, `Nhận thêm ${vnd(extra)} sau khi đơn đã ${STATUS_LABEL[st].toLowerCase()} – lập hồ sơ hoàn`);
        await processRefund(rf, { force: true }, now);
      }
    }
  }

  // Các lệnh hoàn đang chờ gửi lại theo chu kỳ Job
  const pending = await Store.find('refunds', { order_code: order.code, status: { in: ['REQUESTED', 'RETRYING'] } });
  for (const rf of pending) await processRefund(rf, { force }, now);
  return Store.one('orders', { id: order.id });
}

// Job định kỳ (cron / setInterval / nút "Chạy Job ngay" ở trang nội bộ)
async function runJob({ force = false } = {}, now = new Date()) {
  const summary = { pending: 0, expired: 0, refunds: 0, changed: [] };
  const orders = await Store.find('orders', { status: { in: ['PENDING', 'EXPIRED'] } }, { limit: 500 });
  for (const o of orders) {
    const after = await tick(o, { force: force && o.status === 'EXPIRED' }, now);
    summary[o.status === 'PENDING' ? 'pending' : 'expired']++;
    if (after && after.status !== o.status) summary.changed.push(`${o.code}: ${o.status} → ${after.status}`);
  }
  const refunds = await Store.find('refunds', { status: { in: ['REQUESTED', 'RETRYING'] } }, { limit: 500 });
  for (const r of refunds) {
    const after = await processRefund(r, { force }, now);
    summary.refunds++;
    if (after && after.status !== r.status) summary.changed.push(`${r.code}: ${r.status} → ${after.status}`);
  }
  // Đợt 12: suất đã hủy mà còn đơn chưa xử lý xong (máy chủ dừng giữa chừng) -> làm tiếp
  try {
    const rest = await require('./showtime-cancel').sweep(now);
    if (rest) summary.changed.push(`Hủy suất: xử lý tiếp ${rest} đơn`);
  } catch (e) { console.warn('[showtime-cancel]', e.message); }
  // Đợt 15: đơn khách tự hủy mà chưa lập xong lệnh hoàn
  try {
    const rest = await require('./customer-cancel').sweep(now);
    if (rest) summary.changed.push(`Khách hủy vé: xử lý tiếp ${rest} đơn`);
  } catch (e) { console.warn('[customer-cancel]', e.message); }
  return summary;
}

// ---------------------------------------------------------------------------
// Webhook SePay
// ---------------------------------------------------------------------------
async function handleIncomingTransfer(body, now = new Date()) {
  const amount = Number(body.transferAmount || body.amount || 0);
  const type = body.transferType || body.transfer_type || 'in';
  const ref = String(body.referenceCode || body.reference_code || ('SEPAY-' + (body.id || Date.now())));
  const code = Gateway.extractOrderCode(`${body.code || ''} ${body.content || ''} ${body.description || ''}`);

  const existed = await Store.one('bank_transactions', { reference_code: ref });
  if (existed) return { duplicate: true, code: existed.code, result: 'DUPLICATE' };
  if (type !== 'in' || amount <= 0) return { ignored: true, result: 'IGNORED' };

  const order = code ? await Store.one('orders', { code }) : null;
  let tx;
  try {
    tx = await Store.insert('bank_transactions', {
      id: Number(body.id) || undefined,
      gateway: body.gateway || null,
      account_number: body.accountNumber || body.account_number || null,
      transaction_date: body.transactionDate ? new Date(String(body.transactionDate).replace(' ', 'T') + (String(body.transactionDate).includes('Z') || /[+-]\d\d:?\d\d$/.test(body.transactionDate) ? '' : '+07:00')).toISOString() : iso(now),
      content: body.content || '',
      code: order ? code : (code || null),
      transfer_type: 'in',
      amount,
      reference_code: ref,
      raw: body,
      order_id: order ? order.id : null,
      result: order ? 'MATCHED' : 'UNMATCHED',
      note: order ? 'Webhook SePay' : 'Không tìm thấy mã đơn BCxxxxxxxxxx hợp lệ trong nội dung chuyển khoản'
    });
  } catch (e) {
    if (e.code === '23505') return { duplicate: true, code, result: 'DUPLICATE' };
    throw e;
  }

  if (!order) {
    // Không tự ghép vào đơn khác (vi phạm BR-01) – đẩy CSKH xử lý
    await Store.insert('support_tickets', {
      code: genCode('CS-', 6), order_code: code, type: 'UNMATCHED_TX', priority: 'HIGH', status: 'OPEN',
      summary: `Tiền vào ${vnd(amount)} (mã GD ${ref}) không khớp đơn nào`,
      context: { transaction: { reference_code: ref, amount, content: body.content, transaction_date: tx.transaction_date } },
      updated_at: iso(now)
    });
    return { result: 'UNMATCHED', code };
  }
  const after = await tick(order, { phase: 'WEBHOOK' }, now);
  return { result: 'MATCHED', code, status: after ? after.status : order.status };
}

// ---------------------------------------------------------------------------
// Khách báo lỗi "Đã chuyển tiền nhưng chưa có vé" (BR-10, BR-11)
// ---------------------------------------------------------------------------
async function reportIssue(order, { note, bank_ref } = {}, now = new Date()) {
  if (!order.reported_at) {
    const rows = await Store.update('orders', { id: order.id }, { reported_at: iso(now) });
    order = rows[0] || order;
    order = await addHistory(order, 'Khách báo lỗi: đã chuyển tiền nhưng chưa có vé' + (bank_ref ? ` (mã GD ${bank_ref})` : ''));
  }
  const after = await tick(order, { force: true }, now);
  const ticket = await openTicket(after || order, {
    type: 'PAYMENT_REPORT', priority: 'HIGH',
    summary: `Khách báo đã chuyển tiền nhưng chưa có vé${bank_ref ? ' – mã GD ' + bank_ref : ''}${note ? ' – ' + note : ''}`
  });
  return { order: after || order, ticket };
}

// ---------------------------------------------------------------------------
// Dữ liệu hiển thị cho khách (US-03)
// ---------------------------------------------------------------------------
async function view(order, now = new Date()) {
  const refunds = await Store.find('refunds', { order_code: order.code }, { order: 'created_at', asc: true });
  // Gộp các bản ghi cùng một thông báo (gửi qua nhiều kênh) thành một dòng kèm danh sách kênh
  const notifRows = await Store.find('notifications', { order_code: order.code }, { limit: 90 });
  const notifications = [];
  for (const n of notifRows) {
    const same = notifications.find(x => x.title === n.title && x.message === n.message && Math.abs(new Date(x.created_at) - new Date(n.created_at)) < 60000);
    if (same) { if (!same.channels.includes(n.channel)) same.channels.push(n.channel); }
    else notifications.push({ ...n, channels: [n.channel] });
  }
  const tickets = await Store.find('support_tickets', { order_code: order.code }, { limit: 5 });
  const elapsed = now - new Date(order.created_at);

  let label = STATUS_LABEL[order.status] || order.status;
  let sublabel = '';
  if (order.status === 'PENDING') {
    if (order.paid_amount > 0) { label = 'Đã nhận một phần – chờ chuyển bù'; }
    else if (elapsed >= CONFIG.WEBHOOK_WAIT_MS || order.reported_at) label = 'Đang xác minh giao dịch';
    const next = TIER1_SCHEDULE.find(s => s.at > elapsed);
    sublabel = elapsed < CONFIG.WEBHOOK_WAIT_MS ? 'Đang chờ ngân hàng báo kết quả (Webhook)'
      : next && next.phase === 'SHORT_POLL' ? `Đang tra cứu nhanh với cổng thanh toán (lần ${next.n}/${CONFIG.SHORT_POLL_COUNT}, ${every(CONFIG.SHORT_POLL_MS)})`
      : `Đang kiểm tra định kỳ với cổng thanh toán (${every(CONFIG.FINAL_CHECK_MS)})`;
    if (order.channel === 'QUAY') { label = 'Đang chờ thu tiền tại quầy'; sublabel = 'Vui lòng thanh toán với nhân viên quầy trước khi hết giờ giữ ghế.'; }
  }
  if (order.status === 'EXPIRED') sublabel = `Ghế đã được nhả. Hệ thống tự kiểm tra lại với ngân hàng trong ${mins(CONFIG.SCAN_WINDOW_MS) / 60} giờ.`;
  if (['REFUND_REQUESTED', 'MANUAL_REVIEW'].includes(order.status) && refunds.some(r => r.reason === 'LATE' && r.status !== 'DONE')) {
    label = LATE_MONEY;
    sublabel = `Số tiền hoàn ${vnd(order.paid_amount)}. ${refunds.some(r => r.status === 'MANUAL_REVIEW') ? 'Vui lòng nhập tài khoản nhận tiền; tiền' : 'Tiền'} thường về tài khoản sau 3–7 ngày làm việc.`;
  }
  const cancelledShow = await showCancelled(order);
  if (cancelledShow && order.status !== 'REFUNDED') sublabel = order.status === 'CANCELLED' ? 'Suất chiếu đã bị rạp hủy.' : 'Suất chiếu đã bị rạp hủy – tiền sẽ được hoàn.';

  const refundSteps = refunds.map(r => ({
    code: r.code, amount: r.amount, reason: r.reason, reason_label: REFUND_REASON_LABEL[r.reason] || r.reason,
    status: r.status, is_manual: !!r.is_manual, attempts: r.attempts || 0, refund_ref: r.refund_ref,
    tx_refs: r.tx_refs && r.tx_refs !== 'NO_TX' ? r.tx_refs : null,
    created_at: r.created_at, deadline_at: r.deadline_at, done_at: r.done_at,
    needs_form: r.status === 'MANUAL_REVIEW' && !r.counter_method,
    counter_method: r.counter_method || null, // đơn mua tại quầy: nhận lại tiền ở quầy, không cần biểu mẫu
    cs_note: r.cs_note || null,
    form_submitted: !!r.form_submitted_at,
    // Tài khoản nhân viên sẽ chuyển tiền tới (hoàn thủ công) – chỉ chủ đơn và nhân viên thấy, xem lib/access.js
    payout_account: r.acc_number && r.status !== 'MANUAL_REVIEW' ? { bank_name: r.bank_name, acc_masked: maskAcc(r.acc_number) } : null,
    source_account: r.source_account ? { bank_name: r.source_account.bank_name, acc_masked: maskAcc(r.source_account.acc_number) } : null,
    // Thanh tiến trình 4 mốc (BR-08): Đã tiếp nhận -> Đối soát -> Đã duyệt -> Đã chuyển hoàn
    steps: [
      { key: 'RECEIVED', label: 'Đã tiếp nhận', at: r.created_at, done: true },
      { key: 'RECONCILED', label: 'Đối soát', at: r.verified_at || r.reconciled_at || null, done: !!(r.verified_at || r.reconciled_at) },
      { key: 'APPROVED', label: 'Đã duyệt', at: r.approved_at || null, done: !!r.approved_at },
      { key: 'DONE', label: 'Đã chuyển hoàn', at: r.done_at || null, done: r.status === 'DONE' }
    ]
  }));

  return {
    ok: true,
    id: order.id,
    code: order.code,
    status: order.status,
    status_label: label,
    status_sublabel: sublabel,
    show_cancelled: cancelledShow,
    customer_cancelled: order.cancel_reason === 'KHACH_HUY',
    cancel_deduct: Number(order.cancel_deduct) || 0,
    cancel_until: cancelUntil(order),
    channel: order.channel || 'ONLINE',
    pay_method: order.pay_method || null,
    combo_prices: order.combo_prices || {},
    combo_delivered_at: order.combo_delivered_at || null,
    total: order.total,
    paid_amount: order.paid_amount || 0,
    remaining_amount: Math.max(0, order.total - (order.paid_amount || 0)),
    excess_amount: Math.max(0, (order.paid_amount || 0) - order.total),
    hold_expires_at: order.hold_expires_at,
    seconds_left: order.status === 'PENDING' ? Math.max(0, Math.round((new Date(order.hold_expires_at) - now) / 1000)) : 0,
    seconds_since_created: Math.round(elapsed / 1000),
    check_seq: order.check_seq || 0,
    reported: !!order.reported_at,
    paid_at: order.paid_at,
    confirmed_at: order.confirmed_at,
    expired_at: order.expired_at,
    scan_until: order.scan_until,
    movie_key: order.movie_key,
    movie: CatalogDB.publicMovie(await Store.one('movies', { id: order.movie_key || '' })) || null,
    showtime_id: /^[0-9a-f-]{36}$/i.test(order.showtime_key || '') ? order.showtime_key : null,
    cinema: order.cinema,
    show_date: order.show_date,
    show_time: order.show_time,
    show_at: order.show_at,
    seats: order.seats || [],
    combos: order.combos || {},
    ticket_types: order.ticket_types || {}, surcharge_amount: order.surcharge_amount || null,
    seat_prices: order.seat_prices || {},
    phone: order.phone,
    email: order.email,
    customer_name: order.customer_name || null,
    voucher: order.voucher || null,
    kind: order.kind || 'TICKET',
    points_used: Number(order.points_used) || 0,
    points_earned: order.user_id ? Number(((await Store.one('point_ledger', { ref: 'EARN:' + order.code })) || {}).points) || 0 : 0,
    created_at: order.created_at,
    history: order.history || [],
    has_ticket: ['CONFIRMED', 'CONFIRMED_LATE'].includes(order.status),
    ticket_qr: ['CONFIRMED', 'CONFIRMED_LATE'].includes(order.status) ? Ticket.sign(order.code) : null,
    ticket_barcode: ['CONFIRMED', 'CONFIRMED_LATE'].includes(order.status) ? Ticket.barcode(order.code) : null, // Đợt 11: mã vạch vào rạp
    checked_in_at: ((await Ticket.lastCheckin(order.id)) || {}).created_at || null,
    refunds: refundSteps,
    refund: refundSteps[refundSteps.length - 1] || null,
    tickets: tickets.map(t => ({ code: t.code, type: t.type, status: t.status, created_at: t.created_at })),
    notifications: notifications.slice(0, 30).map(n => ({ title: n.title, message: n.message, event: n.event, at: n.created_at, channels: n.channels }))
  };
}

// Hạn cuối để khách tự hủy vé trên trang đơn hàng (null = đơn không thuộc diện này). Các điều kiện còn lại xét khi khách bấm hủy.
function cancelUntil(o) {
  if (!Settings.schemaReady() || o.channel === 'QUAY' || o.kind === 'FNB' || !['CONFIRMED', 'CONFIRMED_LATE'].includes(o.status) || !o.show_at) return null;
  return iso(new Date(o.show_at).getTime() - Settings.get('HAN_HUY_VE_PHUT') * MIN);
}

// Đợt 14: cộng khoản chênh lệch vé ưu đãi thu tại quầy vào giá vé và tổng tiền, dùng cho báo cáo doanh thu
function withSurcharge(o) {
  const extra = Number(o.surcharge_amount) || 0;
  if (!extra) return o;
  const seat = (o.surcharge_seats || [])[0], prices = { ...(o.seat_prices || {}) };
  if (seat && prices[seat] != null) prices[seat] = Number(prices[seat]) + extra;
  return { ...o, total: Number(o.total) + extra, seat_prices: prices };
}

module.exports = {
  CONFIG, withSurcharge, TIER1_SCHEDULE, rebuildSchedule, refundParts, refundReceived, showOf, showCancelled, openRefunds, STATUS_LABEL, REFUND_REASON_LABEL,
  parseShowAt, createOrder, tick, runJob, handleIncomingTransfer, reportIssue, view, cancelByCustomer,
  processRefund, createRefund, applySavedAccount, openTicket, updateMoneyTickets, buildContext, refundHow, notify, transition, addHistory, log,
  takenSeats, releaseSeats, sellSeats, genCode, maskAcc
};
