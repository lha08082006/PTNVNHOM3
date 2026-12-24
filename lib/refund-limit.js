// lib/refund-limit.js - Số tiền tối đa được hoàn của một hồ sơ (QT-08, BR-04)
//   Tối đa = tiền thực nhận của đơn - phần rạp được giữ - các khoản hoàn khác đã gửi Kế toán, đã chi hoặc đã hoàn.
//   Phần rạp được giữ: giá trị đơn nếu vé còn hiệu lực; phần điểm thiếu nếu khách tự hủy vé.
// Khoản thu và hoàn tại quầy (counter_method) đi đường riêng nên không tính ở đây.
const Store = require('./store');

const PAID = ['CONFIRMED', 'CONFIRMED_LATE'];
const COMMITTED = ['CS_APPROVED', 'PAID_OUT', 'DONE'];
const sum = (rows) => rows.reduce((s, r) => s + Number(r.amount || 0), 0);
const kept = (o) => (!o ? 0 : PAID.includes(o.status) ? (o.pay_method ? 0 : Number(o.total || 0)) : Number(o.cancel_deduct || 0));

// Nhiều hồ sơ một lượt: { [mã hồ sơ]: { received, max } }
async function limits(refunds) {
  const codes = [...new Set((refunds || []).map(r => r.order_code).filter(Boolean))];
  if (!codes.length) return {};
  const [orders, txs, all] = await Promise.all([
    Store.find('orders', { code: { in: codes } }, { order: null, limit: 5000 }),
    Store.find('bank_transactions', { code: { in: codes }, transfer_type: 'in' }, { order: null, limit: 20000 }),
    Store.find('refunds', { order_code: { in: codes } }, { order: null, limit: 20000 })
  ]);
  const out = {};
  for (const rf of refunds) {
    const received = sum(txs.filter(t => t.code === rf.order_code));
    const others = sum(all.filter(r => r.order_code === rf.order_code && r.id !== rf.id && !r.counter_method && COMMITTED.includes(r.status)));
    out[rf.code] = { received, max: Math.max(0, received - kept(orders.find(o => o.code === rf.order_code)) - others) };
  }
  return out;
}
const limitOf = async (rf) => (await limits([rf]))[rf.code] || { received: 0, max: 0 };

module.exports = { limits, limitOf };
