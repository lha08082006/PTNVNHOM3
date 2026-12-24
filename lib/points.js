// lib/points.js - Beta Club: điểm thưởng & hạng thành viên (Đợt 2; chính sách theo khóa luận v23 từ Đợt 15: ĐX-16, 17, 18, 21)
//
// Sổ điểm (point_ledger) chỉ ghi thêm, không sửa số dư trực tiếp. Mỗi dòng có "ref" duy nhất
// nên gọi lại nhiều lần (webhook trùng, cron chạy chồng) không cộng/trừ trùng:
//   EARN:<mã đơn>       cộng điểm khi đơn xuất vé (CONFIRMED / CONFIRMED_LATE)
//   REDEEM:<mã đơn>     trừ điểm khi khách dùng điểm trả tiền (lúc tạo đơn)
//   RETURN:<mã đơn>[:n] trả lại điểm đã dùng khi đơn không thành (hủy / hoàn tiền / thất bại), mỗi hạn dùng một dòng
//   CLAWBACK:<mã đơn>   thu hồi điểm đã tích của đơn được hoàn (0 = số dư không còn gì để thu)
//   EXPIRE:<khách>:<ngày> điểm hết hạn (do Job hằng ngày ghi)
//   BDAY:<khách>:<năm>  quà sinh nhật bằng điểm của chính sách cũ (từ Đợt 15 tặng combo tại quầy)
// Điểm sắp hết hạn được dùng trước.
const Store = require('./store');
const Settings = require('./settings');
const Catalog = require('../catalog');

const L = Catalog.LOYALTY;
const DAY = 24 * 3600e3;
const iso = (d) => new Date(d).toISOString();
const addMonths = (d, n) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };
const vnYear = (d) => new Date(new Date(d).getTime() + 7 * 3600e3).getUTCFullYear();
const vndText = (n) => Number(n || 0).toLocaleString('vi-VN');
const httpError = (msg, http) => Object.assign(new Error(msg), { http });
const PAID = ['CONFIRMED', 'CONFIRMED_LATE'];
const KIND_LABEL = { EARN: 'Tích điểm', REDEEM: 'Dùng điểm', RETURN: 'Hoàn điểm', BIRTHDAY: 'Quà sinh nhật', EXPIRE: 'Điểm hết hạn', ADJUST: 'Điều chỉnh' };

async function add(row, now = new Date()) {
  try {
    return await Store.insert('point_ledger', { ...row, created_at: iso(now) });
  } catch (e) {
    if (e.code === '23505') return null; // đã ghi rồi (idempotent)
    throw e;
  }
}

// ===================================================================== HẠNG THẺ (ĐX-16)
// Hạng được dựng lại từ các đơn đang ở trạng thái đã xuất vé, nên đơn bị hoàn tự biến mất khỏi chi tiêu và thẻ
// trở về đúng hạng, đúng hạn giữ hạng như trước đơn đó, không cần lưu hay sửa cột nào.
//   Chi tiêu = tiền thực trả trong năm dương lịch (không gồm phần trả bằng điểm). Đủ ngưỡng: lên hạng ngay, giữ đến hết năm sau.
//   Hết hạn giữ hạng: chi tiêu của năm đó đủ ngưỡng thì giữ thêm một năm, không đủ thì xuống một hạng và giữ hạng mới một năm.
function tierFrom(orders, now = new Date()) {
  const T = L.TIERS, spend = {};
  let rank = 0, until = null;
  const review = (year) => {
    while (rank > 0 && until < year) {
      if ((spend[until] || 0) < T[rank].min) rank--;
      until = rank ? until + 1 : null;
    }
  };
  const paid = orders.filter(o => PAID.includes(o.status)).map(o => ({ at: o.confirmed_at || o.created_at, total: Number(o.total) || 0 }))
    .filter(o => new Date(o.at) <= now).sort((a, b) => new Date(a.at) - new Date(b.at));
  for (const o of paid) {
    const y = vnYear(o.at);
    review(y);
    spend[y] = (spend[y] || 0) + o.total;
    const reached = T.indexOf(Catalog.tierOf(spend[y]));
    if (reached > rank) { rank = reached; until = y + 1; }
  }
  const year = vnYear(now);
  review(year);
  return { tier: T[rank], tier_until: until ? until + '-12-31' : null, year, spend_year: spend[year] || 0 };
}
const paidOrders = (customerId) => Store.find('orders', { user_id: customerId, status: { in: PAID } }, { order: null, limit: 5000 });
const tierOfCustomer = async (customerId, now = new Date()) => tierFrom(await paidOrders(customerId), now);

// ===================================================================== SỔ ĐIỂM (ĐX-17)
// Chạy lại sổ theo thời gian: mỗi dòng cộng là một lô có hạn dùng; mỗi dòng trừ lấy từ lô còn hạn sắp hết trước.
// used[ref] = các lô mà dòng trừ đó đã lấy, để khi trả lại điểm giữ đúng hạn dùng cũ.
function replay(rows, now = new Date()) {
  const time = (r) => (r.created_at ? new Date(r.created_at).getTime() : 0);
  const sorted = rows.slice().sort((a, b) => time(a) - time(b) || (Number(b.points) || 0) - (Number(a.points) || 0));
  const lots = [], used = {};
  let debt = 0;
  for (const r of sorted) {
    let p = Number(r.points) || 0;
    if (p > 0) {
      const back = Math.min(debt, p);
      debt -= back;
      lots.push({ left: p - back, exp: r.expires_at ? new Date(r.expires_at).getTime() : Infinity });
      lots.sort((a, b) => a.exp - b.exp);
      continue;
    }
    p = -p;
    const took = used[r.ref] = [];
    // Dòng "hết hạn" chỉ dọn lô đã quá hạn; dòng dùng điểm chỉ lấy lô còn hạn vào lúc đó
    for (const l of lots) {
      if (!p) break;
      if (!l.left || (r.kind === 'EXPIRE') !== (l.exp <= time(r))) continue;
      const n = Math.min(l.left, p);
      l.left -= n; p -= n; took.push({ points: n, exp: l.exp });
    }
    if (r.kind !== 'EXPIRE') debt += p;
  }
  const t = now.getTime();
  const sum = (f) => lots.filter(f).reduce((s, l) => s + l.left, 0);
  return { used, balance: sum(l => l.exp > t) - debt, pendingExpire: sum(l => l.exp <= t), expiringSoon: sum(l => l.exp > t && l.exp <= t + L.REMIND_DAYS * DAY) };
}
function summarize(rows, now = new Date()) {
  const { balance: b, pendingExpire, expiringSoon } = replay(rows, now);
  return { balance: b, pendingExpire, expiringSoon };
}

async function ledger(customerId) {
  return Store.find('point_ledger', { customer_id: customerId }, { order: 'created_at', asc: false, limit: 20000 });
}

async function balance(customerId, now = new Date()) {
  return summarize(await ledger(customerId), now).balance;
}

// Cộng điểm cho đơn vừa xuất vé (theo hạng TRƯỚC đơn này). Giảm giá và phần trả bằng điểm được chia theo giá trị vé và combo.
async function earn(order, now = new Date()) {
  if (!order || !order.user_id || !PAID.includes(order.status)) return null;
  const seat = Object.values(order.seat_prices || {}).reduce((s, v) => s + Number(v || 0), 0);
  const fnb = Catalog.comboAmount(order);
  const gross = seat + fnb;
  const cash = Number(order.total) || 0; // tiền thực trả (đã trừ voucher và điểm)
  if (!gross || !cash) return null;
  const { tier } = tierFrom((await paidOrders(order.user_id)).filter(o => o.id !== order.id), now);
  const value = await Settings.pointValue();
  const pts = Math.floor(cash * (seat * tier.ticket + fnb * tier.fnb) / (gross * 100 * value) + 1e-6);
  if (pts <= 0) return null;
  return add({
    ref: 'EARN:' + order.code, customer_id: order.user_id, order_code: order.code, kind: 'EARN', points: pts,
    expires_at: iso(addMonths(now, L.EXPIRE_MONTHS)), note: `Hạng ${tier.label}: ${tier.ticket}% vé, ${tier.fnb}% bắp nước`
  }, now);
}

// Trừ điểm khi tạo đơn. Ghi trước rồi kiểm tra lại số dư: hai đơn cùng lúc dùng chung số điểm -> đơn sau bị từ chối.
async function redeem(customerId, orderCode, points, now = new Date()) {
  if (!(points > 0)) return null;
  const have = await balance(customerId, now);
  if (points > have) throw httpError(`Bạn chỉ còn ${vndText(have)} điểm`, 400);
  const row = await add({ ref: 'REDEEM:' + orderCode, customer_id: customerId, order_code: orderCode, kind: 'REDEEM', points: -points, note: 'Trả tiền đơn ' + orderCode }, now);
  if ((await balance(customerId, now)) < 0) {
    await Store.remove('point_ledger', { ref: 'REDEEM:' + orderCode });
    throw httpError('Số điểm vừa được dùng cho đơn khác, vui lòng thử lại', 409);
  }
  return row;
}

// Đơn không thành -> trả lại điểm đã dùng, giữ hạn dùng cũ; lô còn dưới 30 ngày hoặc đã hết hạn được gia hạn đủ 30 ngày
async function restore(order, now = new Date()) {
  if (!order || !order.user_id || !(Number(order.points_used) > 0)) return null;
  const rows = await ledger(order.user_id);
  const ref = 'RETURN:' + order.code;
  if (!rows.some(r => r.ref === 'REDEEM:' + order.code)) return null;
  const done = rows.filter(r => r.ref === ref || r.ref.startsWith(ref + ':'));
  if (done.reduce((s, r) => s + Number(r.points), 0) >= Number(order.points_used)) return null;
  const least = now.getTime() + L.RETURN_MIN_DAYS * DAY;
  let out = null;
  for (const [i, l] of (replay(rows, now).used['REDEEM:' + order.code] || []).entries()) {
    const made = await add({
      ref: i ? `${ref}:${i + 1}` : ref, customer_id: order.user_id, order_code: order.code, kind: 'RETURN', points: l.points,
      expires_at: l.exp === Infinity ? null : iso(Math.max(l.exp, least)), note: 'Trả lại điểm do đơn ' + order.code + ' không thành công'
    }, now);
    out = out || made;
  }
  return out;
}

const earnedOf = async (order) => Number((await Store.one('point_ledger', { ref: 'EARN:' + order.code }) || {}).points) || 0;

// Đơn đã xuất vé chuyển sang hoàn tiền -> thu hồi điểm đã tích, không để số dư âm.
// Luôn ghi một dòng (kể cả 0 điểm) để gọi lại không thu thêm vào điểm khách tích được sau này.
async function clawback(order, now = new Date()) {
  if (!order || !order.user_id) return null;
  const earned = await earnedOf(order);
  if (!(earned > 0) || await Store.one('point_ledger', { ref: 'CLAWBACK:' + order.code })) return null;
  const pts = Math.min(earned, Math.max(0, await balance(order.user_id, now)));
  return add({ ref: 'CLAWBACK:' + order.code, customer_id: order.user_id, order_code: order.code, kind: 'ADJUST', points: pts ? -pts : 0, note: 'Thu hồi điểm đã tích do đơn ' + order.code + ' được hoàn tiền' }, now);
}

// ĐX-21: khách tự hủy vé. Trả điểm đã dùng trước rồi thu hồi điểm đã tích; phần thiếu quy ra tiền và trừ vào tiền hoàn.
// preview chỉ tính; settleCancel ghi sổ (gọi lại được, cho cùng kết quả) và báo lỗi thay vì bỏ qua.
async function previewCancel(order, now = new Date()) {
  const returned = Number(order.points_used) || 0, earned = await earnedOf(order);
  const clawed = Math.min(earned, Math.max(0, await balance(order.user_id, now) + returned));
  return { returned, earned, clawed, deduct: (earned - clawed) * await Settings.pointValue() };
}
async function settleCancel(order, now = new Date()) {
  await restore(order, now);
  await clawback(order, now);
  const earned = await earnedOf(order);
  const clawed = -Number((await Store.one('point_ledger', { ref: 'CLAWBACK:' + order.code }) || {}).points) || 0;
  return { returned: Number(order.points_used) || 0, earned, clawed, deduct: (earned - clawed) * await Settings.pointValue() };
}

// Gọi từ Flow.transition sau mỗi lần đổi trạng thái đơn
async function onStatus(order, now = new Date()) {
  try {
    if (PAID.includes(order.status)) return await earn(order, now);
    if (['EXPIRED', 'CANCELLED', 'FAILED', 'REFUND_REQUESTED', 'REFUNDED'].includes(order.status)) {
      const r = await restore(order, now);
      if (['REFUND_REQUESTED', 'REFUNDED'].includes(order.status)) await clawback(order, now);
      return r;
    }
  } catch (e) { console.warn('[points]', order.code, e.message); }
  return null;
}

// Job hằng ngày: ghi điểm hết hạn. Trả về khách cần nhắc điểm sắp hết hạn và khách có sinh nhật trong tháng chưa nhận combo.
const birthMonth = (c) => (c.birthday ? String(c.birthday).slice(5, 7) : null);
async function daily(now = new Date()) {
  const out = { expired: 0, expiring: [], birthdays: [] };
  const vn = new Date(now.getTime() + 7 * 3600e3);
  const customers = await Store.find('customers', {}, { limit: 20000 });
  for (const c of customers) {
    if (c.deleted_at) continue;
    if (birthMonth(c) === vn.toISOString().slice(5, 7) && Number(c.birthday_gift_year || 0) < vn.getUTCFullYear()) out.birthdays.push(c);
    const s = summarize(await ledger(c.id), now);
    if (s.pendingExpire > 0) {
      await add({ ref: `EXPIRE:${c.id}:${vn.toISOString().slice(0, 10)}`, customer_id: c.id, kind: 'EXPIRE', points: -s.pendingExpire, note: `Điểm quá hạn ${L.EXPIRE_MONTHS} tháng` }, now);
      out.expired += s.pendingExpire;
    }
    if (s.expiringSoon > 0) out.expiring.push({ customer: c, points: s.expiringSoon });
  }
  return out;
}

// Dữ liệu cho trang Tài khoản
async function overview(customer, now = new Date()) {
  const rows = await ledger(customer.id);
  const s = summarize(rows, now);
  const t = await tierOfCustomer(customer.id, now);
  const next = L.TIERS[L.TIERS.indexOf(t.tier) + 1] || null;
  // Thẻ sắp đến hạn xét: còn phải chi thêm bao nhiêu trong năm nay để giữ hạng
  const keep_need = t.tier_until === t.year + '-12-31' ? Math.max(0, t.tier.min - t.spend_year) : 0;
  return {
    balance: s.balance, balance_value: s.balance * L.POINT_VALUE, expiring_soon: s.expiringSoon,
    ...t, keep_need, next_tier: next ? { ...next, need: next.min - t.spend_year } : null,
    rules: L,
    history: rows.filter(r => Number(r.points)).slice(0, 50).map(r => ({ at: r.created_at, kind: r.kind, kind_label: KIND_LABEL[r.kind] || r.kind, points: r.points, order_code: r.order_code || null, note: r.note || '', expires_at: r.expires_at || null }))
  };
}

module.exports = { earn, redeem, restore, clawback, previewCancel, settleCancel, onStatus, daily, overview, balance, summarize, replay, tierFrom, tierOfCustomer, birthMonth, KIND_LABEL };
