// lib/bank-account.js - Đợt 16: tài khoản ngân hàng khách lưu sẵn để nhận tiền hoàn.
// Chỉ dùng khi KHÔNG hoàn được về nguồn thanh toán: hồ sơ chuyển thủ công lấy luôn tài khoản này (Flow.useSavedAccount),
// khách không phải điền biểu mẫu. Không đưa vào lệnh hoàn tự động: lệnh đó là mô phỏng, sẽ báo "đã hoàn" mà chưa ai chuyển tiền.
// Ai đọc được: chính khách; nhân viên có quyền refund.view chỉ thấy số tài khoản đã chép vào hồ sơ hoàn tiền.
const Store = require('./store');
const Auth = require('./auth');
const Throttle = require('./throttle');
const BANKS = require('../banks');

const T = 'customer_bank_accounts';
const httpError = (msg, http) => Object.assign(new Error(msg), { http });
const view = (r) => (r ? { bank_name: r.bank_name, acc_number: r.acc_number, acc_name: r.acc_name, updated_at: r.updated_at } : null);

function check(b) {
  const bank_name = String(b.bank_name || '').trim();
  const acc_number = String(b.acc_number || '').replace(/[\s.-]/g, '');
  const acc_name = require('./backoffice').ascii(b.acc_name).toUpperCase(); // như tên in trên app ngân hàng: in hoa, không dấu
  if (!BANKS.includes(bank_name)) throw httpError('Chọn ngân hàng trong danh sách', 400);
  if (!/^\d{6,20}$/.test(acc_number)) throw httpError('Số tài khoản chỉ gồm 6–20 chữ số', 400);
  if (!/^[A-Z][A-Z .-]{1,59}$/.test(acc_name)) throw httpError('Nhập tên chủ tài khoản như trên app ngân hàng, chỉ gồm chữ cái', 400);
  return { bank_name, acc_number, acc_name };
}

const get = async (customerId) => view(await Store.one(T, { customer_id: customerId }));

// Cần mật khẩu: ai mượn được máy đang đăng nhập cũng không đổi được nơi nhận tiền.
// Đếm chung với đăng nhập nên không dùng chỗ này để dò mật khẩu được.
async function save(c, b) {
  const patch = { ...check(b), updated_at: new Date().toISOString() };
  const key = 'c:' + c.id;
  await Throttle.check(key);
  if (!Auth.verifyPassword(b.password, c.password_hash)) { await Throttle.fail(key); throw httpError('Mật khẩu không đúng', 400); }
  await Throttle.reset(key);

  let [row] = await Store.update(T, { customer_id: c.id }, patch);
  const changed = !!row;
  if (!row) {
    try { row = await Store.insert(T, { customer_id: c.id, ...patch }); } catch (e) {
      if (e.code !== '23505') throw e; // bấm lưu ở hai thẻ trình duyệt cùng lúc
      [row] = await Store.update(T, { customer_id: c.id }, patch);
    }
  }
  const applied = await require('./flow').applySavedAccount(c.id, row);
  await require('./mailer').send({ to: c.email, title: changed ? 'Đã đổi tài khoản nhận hoàn tiền' : 'Đã lưu tài khoản nhận hoàn tiền',
    message: `Tài khoản nhận hoàn tiền của bạn là ${row.bank_name} ${require('./flow').maskAcc(row.acc_number)}. Nếu không phải bạn thực hiện, hãy đổi mật khẩu và báo Trung tâm hỗ trợ ngay.` }).catch(() => null);
  return { account: view(row), applied };
}

// Hồ sơ hoàn tiền đang xử lý giữ nguyên tài khoản đã chép
const remove = (c) => Store.remove(T, { customer_id: c.id });

module.exports = { get, save, remove };
