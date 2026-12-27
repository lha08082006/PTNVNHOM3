// lib/auth.js - Tài khoản thành viên Beta Club: băm mật khẩu (scrypt) + phiên đăng nhập (token ký HMAC)
// Không phụ thuộc Supabase Auth để chạy được cả ở chế độ bộ nhớ trong (DB_MODE=mock) lẫn Supabase.
const crypto = require('crypto');
const Store = require('./store');
const Throttle = require('./throttle');

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 ngày
// Phiên bản điều khoản / chính sách bảo mật hiện hành – đổi khi sửa policy.html để biết khách đã đồng ý bản nào
const TERMS_VERSION = '2026-12';
const MIN_PASSWORD = 8;

function secret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  // Chỉ cho phép khóa mặc định khi chạy thử ở máy; dùng Supabase thật hoặc chạy trên Vercel production
  // (kể cả khi chưa nối được database) thì bắt buộc đặt AUTH_SECRET – khóa mặc định ai cũng biết, giả được phiên đăng nhập.
  return Store.isLive() || Store.dbMissing() ? null : 'beta-dev-auth-secret';
}

const httpError = (msg, http) => Object.assign(new Error(msg), { http });
const b64u = (buf) => Buffer.from(buf).toString('base64url');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64);
  return `scrypt$${b64u(salt)}$${b64u(hash)}`;
}

function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64url'), expected.length);
  return crypto.timingSafeEqual(expected, got);
}

function sign(payload) {
  const key = secret();
  if (!key) throw httpError('Chưa cấu hình AUTH_SECRET trên máy chủ', 503);
  const body = b64u(JSON.stringify(payload));
  const mac = b64u(crypto.createHmac('sha256', key).update(body).digest());
  return `${body}.${mac}`;
}

function verifyToken(token) {
  const key = secret();
  if (!key || !token) return null;
  const [body, mac] = String(token).split('.');
  if (!body || !mac) return null;
  const expected = crypto.createHmac('sha256', key).update(body).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!p.sub || !(p.exp > Date.now())) return null;
    return p;
  } catch (e) {
    return null;
  }
}

// "v" gắn token với mật khẩu hiện tại: đổi mật khẩu thì mọi phiên cũ tự hết hiệu lực
const pwVersion = (c) => String(c.password_hash || '').split('$')[1].slice(0, 10);
const issueToken = (customer) => sign({ sub: customer.id, v: pwVersion(customer), exp: Date.now() + TOKEN_TTL_MS });

// Thông tin công khai của thành viên (không bao giờ trả password_hash ra ngoài)
const publicCustomer = (c) => c && ({
  id: c.id, email: c.email, phone: c.phone, full_name: c.full_name, birthday: c.birthday || null, created_at: c.created_at,
  student_until: Number(c.student_card_year) ? `${c.student_card_year}-12-31` : null, // ưu đãi HSSV đã xác minh tại quầy (Đợt 14)
  marketing_opt_in: !!c.marketing_opt_in, terms_version: c.terms_version || null, terms_accepted_at: c.terms_accepted_at || null
});

const normEmail = (s) => String(s || '').trim().toLowerCase();
const normPhone = (s) => String(s || '').replace(/[\s.-]/g, '');
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isPhone = (s) => /^(0|\+84)\d{9,10}$/.test(s);

// Kiểm tra dữ liệu khách nhập (đăng ký, sửa hồ sơ, đổi mật khẩu) – trang auth.html / account.html dùng đúng các luật này
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}\s'.-]{1,59}$/u;          // chữ cái có dấu, khoảng trắng, ' . -
const MOBILE_RE = /^0(3|5|7|8|9)\d{8}$/;                              // đầu số di động Việt Nam, 10 số
const WEAK_PASSWORDS = new Set(['12345678', '123456789', '1234567890', '11111111', '00000000', '87654321', 'password', 'password1', 'password123',
  'matkhau', 'matkhau1', 'matkhau123', 'abc12345', 'qwerty123', '12341234', 'iloveyou']);
const vnToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
function checkName(raw) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!NAME_RE.test(name)) throw httpError('Họ tên chỉ gồm chữ cái (có dấu) và khoảng trắng, từ 2 đến 60 ký tự', 400);
  return name;
}
function checkMobile(raw) {
  const ph = normPhone(raw);
  if (!MOBILE_RE.test(ph)) throw httpError('Số điện thoại di động không hợp lệ (VD: 0987654321)', 400);
  return ph;
}
function checkBirthday(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const s = String(raw);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
  if (!real || s < '1920-01-01' || s > vnToday()) throw httpError('Ngày sinh không hợp lệ', 400);
  return s;
}
function checkPassword(raw) {
  const p = String(raw || '');
  if (p.length < MIN_PASSWORD || !/\p{L}/u.test(p) || !/\d/.test(p) || WEAK_PASSWORDS.has(p.toLowerCase())) {
    throw httpError('Mật khẩu cần ít nhất 8 ký tự, có cả chữ và số, không dùng mật khẩu quá phổ biến', 400);
  }
  return p;
}
// IP thật của khách (do Vercel gắn); không biết IP (kiểm thử gọi thẳng hàm) thì bỏ qua giới hạn theo IP
const ipKey = (prefix, ip) => (ip && ip !== 'unknown' ? prefix + ip : null);

async function register({ full_name, email, phone, password, birthday, accept_terms, marketing_opt_in }, ip) {
  // NĐ 13/2023: phải có sự đồng ý rõ ràng trước khi xử lý dữ liệu cá nhân -> lưu thời điểm + phiên bản điều khoản
  if (accept_terms !== true) throw httpError('Vui lòng đồng ý điều khoản sử dụng và chính sách bảo mật', 400);
  // Mỗi IP tối đa 10 lần đăng ký / 15 phút (chặn tạo tài khoản hàng loạt, dò email đã đăng ký)
  const rk = ipKey('reg:', ip);
  if (rk) { await Throttle.check(rk); await Throttle.fail(rk, 10); }
  const name = checkName(full_name);
  const em = normEmail(email);
  if (!isEmail(em)) throw httpError('Email không hợp lệ', 400);
  const ph = checkMobile(phone);
  checkPassword(password);
  const bday = checkBirthday(birthday);

  if (await Store.one('customers', { email: em })) throw httpError('Email này đã được đăng ký', 409);
  if (await Store.one('customers', { phone: ph })) throw httpError('Số điện thoại này đã được đăng ký', 409);
  let c;
  try {
    const now = new Date().toISOString();
    c = await Store.insert('customers', {
      email: em, phone: ph, full_name: name, birthday: bday, password_hash: hashPassword(password),
      terms_version: TERMS_VERSION, terms_accepted_at: now,
      marketing_opt_in: marketing_opt_in === true, marketing_opt_in_at: marketing_opt_in === true ? now : null
    });
  } catch (e) {
    if (e.code === '23505') throw httpError('Email hoặc số điện thoại đã được đăng ký', 409);
    throw e;
  }
  return { token: issueToken(c), user: publicCustomer(c) };
}

async function login({ login: id, password }, ip) {
  const raw = String(id || '').trim();
  // Mỗi IP tối đa 30 lần sai / 15 phút trên mọi tài khoản (chặn thử vài mật khẩu phổ biến trên rất nhiều tài khoản)
  const ik = ipKey('ip:', ip);
  if (ik) await Throttle.check(ik);
  const c0 = isEmail(normEmail(raw))
    ? await Store.one('customers', { email: normEmail(raw) })
    : await Store.one('customers', { phone: normPhone(raw) });
  const c = c0 && !c0.deleted_at ? c0 : null;
  // Khóa theo TÀI KHOẢN (không theo chuỗi khách gõ): sai 5 lần bằng email thì đăng nhập bằng SĐT cũng bị khóa.
  // Cùng một thông báo cho "không có tài khoản" và "sai mật khẩu" để không lộ tài khoản nào tồn tại.
  const tkey = 'c:' + (c ? c.id : (isEmail(normEmail(raw)) ? normEmail(raw) : normPhone(raw)));
  await Throttle.check(tkey);
  if (!c || !verifyPassword(password, c.password_hash)) {
    if (ik) await Throttle.fail(ik, 30);
    const n = await Throttle.fail(tkey);
    if (n >= 5) throw httpError('Bạn đã nhập sai 5 lần. Tài khoản tạm khóa 15 phút – thử lại sau hoặc dùng "Quên mật khẩu".', 429);
    throw httpError('Sai email/số điện thoại hoặc mật khẩu' + (n >= 3 ? ` (còn ${5 - n} lần thử trước khi bị khóa 15 phút)` : ''), 401);
  }
  await Throttle.reset(tkey);
  return { token: issueToken(c), user: publicCustomer(c) };
}

// ---------------------------------------------------------------------------
// Quên mật khẩu: gửi mã 6 số qua email (hết hạn 15 phút, tối đa 5 lần nhập sai)
// ---------------------------------------------------------------------------
const RESET_TTL_MS = 15 * 60 * 1000;
const codeHash = (code) => crypto.createHmac('sha256', secret() || 'x').update('reset:' + code).digest('hex');

async function forgotPassword(email) {
  const em = normEmail(email);
  if (!isEmail(em)) throw httpError('Email không hợp lệ', 400);
  // Web thật chưa nối dịch vụ gửi thư: nói thẳng, không hứa "mã sẽ được gửi" (báo như nhau với mọi email)
  if (Store.isLive() && !require('./mailer').isConfigured()) throw httpError('Web tạm thời chưa gửi được email nên chưa cấp được mã. Vui lòng liên hệ Chăm sóc khách hàng để được hỗ trợ.', 503);
  await Throttle.check('f:' + em);
  await Throttle.fail('f:' + em, 3); // tối đa 3 lần yêu cầu mã / 15 phút
  const c = await Store.one('customers', { email: em });
  const out = { ok: true, message: 'Nếu email đã đăng ký, mã đặt lại mật khẩu sẽ được gửi trong ít phút.' };
  if (!c) return out; // không tiết lộ email nào có tài khoản
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  await Store.update('password_resets', { customer_id: c.id, used: false }, { used: true }); // mã cũ hết hiệu lực
  await Store.insert('password_resets', { customer_id: c.id, code_hash: codeHash(code), expires_at: new Date(Date.now() + RESET_TTL_MS).toISOString(), attempts: 0, used: false });
  const Mailer = require('./mailer');
  const sent = await Mailer.send({ to: c.email, title: 'Mã đặt lại mật khẩu', message: `Mã đặt lại mật khẩu Beta Cinemas của bạn là ${code}. Mã có hiệu lực 15 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.` });
  if (!sent.sent) {
    console.warn('[forgot] Không gửi được email đặt lại mật khẩu:', sent.reason);
    if (!Store.isLive()) out.dev_code = code; // chỉ khi chạy thử bằng bộ nhớ trong
  }
  return out;
}

async function resetPassword({ email, code, new_password }) {
  const em = normEmail(email);
  await Throttle.check('r:' + em);
  checkPassword(new_password);
  const c = await Store.one('customers', { email: em });
  const bad = async () => { await Throttle.fail('r:' + em); return httpError('Mã không đúng hoặc đã hết hạn', 400); };
  if (!c) throw await bad();
  const r = await Store.one('password_resets', { customer_id: c.id, used: false });
  if (!r || new Date(r.expires_at) < new Date() || r.attempts >= 5) throw await bad();
  const want = Buffer.from(r.code_hash), got = Buffer.from(codeHash(String(code || '').trim()));
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) {
    await Store.update('password_resets', { id: r.id }, { attempts: (r.attempts || 0) + 1 });
    throw await bad();
  }
  const password_hash = hashPassword(new_password); // đổi mật khẩu = mọi phiên cũ hết hiệu lực
  await Store.update('customers', { id: c.id }, { password_hash });
  await Store.update('password_resets', { id: r.id }, { used: true });
  await Throttle.reset('r:' + em);
  await Throttle.reset('c:' + em);
  await Throttle.reset('c:' + c.id);
  const fresh = { ...c, password_hash };
  return { token: issueToken(fresh), user: publicCustomer(fresh) };
}

// Đọc thành viên từ header "Authorization: Bearer <token>". Trả null nếu chưa đăng nhập.
async function currentCustomer(req) {
  const h = String((req.headers && req.headers.authorization) || '');
  const m = /^Bearer\s+(.+)$/i.exec(h);
  const p = m && verifyToken(m[1]);
  if (!p) return null;
  if (p.typ && p.typ !== 'customer') return null; // token nhân viên không dùng làm phiên khách
  const c = await Store.one('customers', { id: p.sub });
  return c && !c.deleted_at && p.v === pwVersion(c) ? c : null;
}

async function updateProfile(c, { full_name, phone, birthday, marketing_opt_in }) {
  const patch = {};
  if (marketing_opt_in !== undefined) { patch.marketing_opt_in = marketing_opt_in === true; patch.marketing_opt_in_at = new Date().toISOString(); }
  if (full_name !== undefined) {
    const name = String(full_name).trim().replace(/\s+/g, ' ');
    if (name !== c.full_name) patch.full_name = checkName(name);
  }
  if (phone !== undefined && normPhone(phone) !== c.phone) {
    const ph = checkMobile(phone);
    const other = await Store.one('customers', { phone: ph });
    if (other && other.id !== c.id) throw httpError('Số điện thoại này đã được đăng ký', 409);
    patch.phone = ph;
  }
  // Đợt 15 (ĐX-19): khai ngày sinh được một lần; đã khai rồi thì chỉ CSKH sửa, để quà sinh nhật mỗi năm một lần
  if (birthday !== undefined && (birthday || null) !== (c.birthday || null)) {
    if (c.birthday) throw httpError('Ngày sinh đã khai chỉ sửa được qua Chăm sóc khách hàng', 409);
    patch.birthday = checkBirthday(birthday);
  }
  const [row] = await Store.update('customers', { id: c.id }, patch);
  return publicCustomer(row || { ...c, ...patch });
}

async function changePassword(c, { current_password, new_password }) {
  if (!verifyPassword(current_password, c.password_hash)) throw httpError('Mật khẩu hiện tại không đúng', 400);
  if (String(new_password || '') === String(current_password || '')) throw httpError('Mật khẩu mới phải khác mật khẩu hiện tại', 400);
  checkPassword(new_password);
  const password_hash = hashPassword(new_password);
  await Store.update('customers', { id: c.id }, { password_hash });
  return { token: issueToken({ ...c, password_hash }) };
}

// ---------------------------------------------------------------------------
// Quyền của chủ thể dữ liệu (NĐ 13/2023): tải dữ liệu của mình, xóa tài khoản, hủy nhận email quảng cáo
// ---------------------------------------------------------------------------
async function exportData(c) {
  const mine = (t, f) => Store.find(t, f, { limit: 5000 }).catch(() => []);
  const strip = (rows, keys) => rows.map(r => { const o = { ...r }; keys.forEach(k => delete o[k]); return o; });
  const orders = await mine('orders', { user_id: c.id });
  return {
    exported_at: new Date().toISOString(),
    note: 'Dữ liệu cá nhân Beta Cinemas lưu về bạn. Gửi yêu cầu ở Trung tâm hỗ trợ trên website nếu cần sửa hoặc có thắc mắc.',
    profile: publicCustomer(c),
    refund_account: strip(await mine('customer_bank_accounts', { customer_id: c.id }), ['id', 'customer_id'])[0] || null,
    orders: strip(orders, ['sandbox', 'check_seq', 'last_check_at', 'job_checked_at']),
    points: await mine('point_ledger', { customer_id: c.id }),
    reviews: await mine('movie_reviews', { customer_id: c.id }),
    favorites: await mine('favorites', { customer_id: c.id }),
    movie_watches: await mine('movie_watches', { customer_id: c.id }),
    support_tickets: strip(await mine('support_tickets', { customer_id: c.id }), ['note', 'decision']),
    event_requests: strip(await mine('event_requests', { customer_id: c.id }), ['staff_note']),
    invoice_requests: await mine('invoice_requests', { customer_id: c.id })
  };
}

// Xóa tài khoản: xóa dữ liệu không bắt buộc lưu; đơn hàng / hóa đơn phải lưu theo luật kế toán nên chỉ ẨN DANH
// (bỏ tên, email, SĐT), giữ số tiền. Không cho xóa khi còn đơn đang chờ thanh toán / đang hoàn tiền.
async function deleteAccount(c, { password, confirm }) {
  if (!verifyPassword(password, c.password_hash)) throw httpError('Mật khẩu không đúng', 400);
  if (String(confirm || '').trim().toUpperCase() !== 'XOA') throw httpError('Gõ XOA để xác nhận xóa tài khoản', 400);
  const busy = await Store.find('orders', { user_id: c.id, status: { in: ['PENDING', 'EXPIRED', 'REFUND_REQUESTED', 'MANUAL_REVIEW'] } }, { limit: 5 });
  if (busy.length) throw httpError('Còn đơn đang chờ thanh toán hoặc đang hoàn tiền (' + busy.map(o => o.code).join(', ') + '). Vui lòng đợi xử lý xong rồi xóa tài khoản.', 409);
  const now = new Date().toISOString();
  for (const t of ['favorites', 'movie_watches', 'movie_reviews', 'point_ledger', 'customer_bank_accounts']) await Store.remove(t, { customer_id: c.id }).catch(() => null);
  await Store.update('orders', { user_id: c.id }, { customer_name: null, email: null, phone: null });
  await Store.update('support_tickets', { customer_id: c.id }, { customer_id: null });
  await Store.update('event_requests', { customer_id: c.id }, { customer_id: null });
  await Store.update('customers', { id: c.id }, {
    email: 'deleted+' + c.id + '@deleted.local', phone: null, full_name: 'Tài khoản đã xóa', birthday: null,
    password_hash: hashPassword(crypto.randomBytes(24).toString('hex')), // mọi phiên đăng nhập hết hiệu lực
    marketing_opt_in: false, deleted_at: now, ...(c.student_card_year ? { student_card_year: null, student_verified_at: null, student_verified_by: null } : {}),
    ...(c.birthday_gift_year ? { birthday_gift_year: null, birthday_gift_at: null, birthday_gift_by: null, birthday_gift_note: null } : {})
  });
  return { ok: true, deleted_at: now };
}

// Link hủy nhận email quảng cáo trong thư (không cần đăng nhập): u = id khách, t = chữ ký HMAC
const unsubToken = (id) => crypto.createHmac('sha256', secret() || 'x').update('unsub:' + id).digest('base64url').slice(0, 24);
async function unsubscribe(id, t) {
  const want = Buffer.from(unsubToken(String(id || ''))), got = Buffer.from(String(t || ''));
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw httpError('Link hủy đăng ký không hợp lệ', 400);
  await Store.update('customers', { id: String(id) }, { marketing_opt_in: false, marketing_opt_in_at: new Date().toISOString() });
  return { ok: true };
}

module.exports = { TERMS_VERSION, checkBirthday, checkMobile, exportData, deleteAccount, unsubscribe, unsubToken, register, login, forgotPassword, resetPassword, currentCustomer, updateProfile, changePassword, publicCustomer, verifyToken, hashPassword, verifyPassword, sign, pwVersion, secret };
