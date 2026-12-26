// lib/catalog-db.js - Danh mục trong database: phim, rạp, suất chiếu, voucher (Quản lý sửa trên admin.html)
// catalog.js vẫn giữ giá mặc định, combo và dữ liệu khởi tạo; giá vé thực tế lấy theo từng suất chiếu.
const Store = require('./store');
const Catalog = require('../catalog');
const Settings = require('./settings');

const MIN = 60 * 1000;
const VN = 7 * 60 * MIN; // giờ Việt Nam (UTC+7)
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const httpError = (msg, http) => Object.assign(new Error(msg), { http });
const pad = (n) => String(n).padStart(2, '0');

const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Ngày có thật trên lịch dạng YYYY-MM-DD ("2027-13-45", "2027-02-30" không hợp lệ); giờ chiếu 00:00–23:59
const isDate = (s) => { const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return !!d && new Date(Date.UTC(+d[1], +d[2] - 1, +d[3])).toISOString().slice(0, 10) === d[0]; };
const isTime = (s) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(s || ''));
// "2026-11-19" + "20:00" (giờ VN) -> ISO
function vnIso(date, time) {
  const d = isDate(date) && /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  const t = /^(\d{1,2}):([0-5]\d)$/.exec(String(time || ''));
  if (!d || !t || +t[1] > 24) throw httpError('Ngày/giờ không hợp lệ (YYYY-MM-DD, HH:MM)', 400);
  return new Date(Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]) - VN).toISOString();
}
// ISO -> các nhãn hiển thị theo giờ VN
function vnParts(iso) {
  const v = new Date(new Date(iso).getTime() + VN);
  return {
    date: `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`,
    time: `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`,
    label: `${DOW[v.getUTCDay()]} ${pad(v.getUTCDate())}/${pad(v.getUTCMonth() + 1)}`,
    late: v.getUTCHours() >= 22
  };
}
const vnToday = () => vnParts(new Date().toISOString()).date;
const addDays = (date, n) => { const [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };

const MOVIE_STATUS = { NOW: 'Đang chiếu', SOON: 'Sắp chiếu', HIDDEN: 'Ẩn' };

// Giải thích phân loại phim theo độ tuổi (Luật Điện ảnh 2022)
const AGE_NOTE = {
  P: 'Phim được phép phổ biến đến người xem ở mọi độ tuổi.',
  K: 'Phim dành cho khán giả dưới 13 tuổi, cần xem cùng cha mẹ hoặc người giám hộ.',
  T13: 'Phim dành cho khán giả từ đủ 13 tuổi trở lên.',
  T16: 'Phim dành cho khán giả từ đủ 16 tuổi trở lên.',
  T18: 'Phim dành cho khán giả từ đủ 18 tuổi trở lên.'
};
// Vé Trẻ em (dưới 13 tuổi) chỉ bán cho phim P / K; phim từ T13 trở lên không áp dụng (Luật Điện ảnh 2022)
const CHILD_BLOCKED_AGES = ['T13', 'T16', 'T18'];
const childBlocked = (movie) => CHILD_BLOCKED_AGES.includes(String((movie && movie.age) || '').toUpperCase());
// Bảng loại vé áp dụng cho một phim: bỏ Trẻ em nếu phim từ T13 trở lên
function typesForMovie(types, movie) {
  if (!types || !types.CHILD || !childBlocked(movie)) return types;
  const out = { ...types };
  delete out.CHILD;
  return out;
}
// Đợt 14 (ĐX-02): suất chiếu sớm / đặc biệt không bán vé ưu đãi theo đối tượng
const typesForShow = (types, st) => (st.no_concession ? { ADULT: types.ADULT } : typesForMovie(types, st.movie));
// Các loại vé ưu đãi khách chọn; báo rõ lý do khi suất không áp dụng
const concessions = (want) => Object.entries(want || {}).filter(([k, n]) => k !== 'ADULT' && Number(n) > 0).map(([k]) => k);
function assertTypes(want, all, st) {
  const picked = concessions(want), types = typesForShow(all, st);
  if (picked.length && st.no_concession) throw httpError('Suất chiếu sớm / đặc biệt không áp dụng vé ưu đãi.', 400);
  if (picked.includes('CHILD') && all.CHILD && !types.CHILD) throw httpError(childBlockedMsg(st.movie), 400);
  return types;
}
// Bán trực tuyến: chỉ vé HSSV, cho tài khoản đã xác minh thẻ còn hiệu lực đến ngày chiếu, mỗi tài khoản một vé mỗi suất.
// Trẻ em, người cao tuổi và các loại ưu đãi khác mua tại quầy để nhân viên kiểm tra giấy tờ.
const studentUntil = (c) => (c && Number(c.student_card_year) ? `${c.student_card_year}-12-31` : null);
async function assertOnlineTypes(want, all, st, customer) {
  const types = assertTypes(want, all, st), picked = concessions(want);
  if (!picked.length) return types;
  const other = picked.find(k => k !== 'STUDENT');
  if (other) throw httpError(`Vé ${(all[other] || {}).label || 'ưu đãi'} chỉ bán tại quầy, vui lòng mang giấy tờ đến rạp.`, 400);
  const until = studentUntil(customer);
  if (!until || until < st.date) throw httpError(until ? 'Ưu đãi HSSV của bạn đã hết hiệu lực trước ngày chiếu. Mang thẻ mới đến quầy để xác minh lại.' : 'Mang thẻ học sinh, sinh viên đến quầy xác minh một lần để mua vé HSSV trực tuyến.', 400);
  if (Number(want.STUDENT) > 1 || (await studentOrders(customer.id, st.id)).length) throw httpError('Mỗi tài khoản mua trực tuyến một vé HSSV cho mỗi suất chiếu.', 400);
  return types;
}
async function studentOrders(customerId, showId) {
  return (await Store.find('orders', { user_id: customerId, showtime_key: showId, status: { in: USED_STATUSES } }, { order: null, limit: 200 }))
    .filter(o => o.channel !== 'QUAY' && Object.values(o.ticket_types || {}).includes('STUDENT'));
}
const childBlockedMsg = (movie) => { const a = String(movie.age).toUpperCase(); return `Phim ${a} không bán vé Trẻ em (dưới 13 tuổi). ${AGE_NOTE[a]}`; };
const metaPart = (m, i) => String(m.meta || '').split('·').map(x => x.trim())[i] || '';

// Database cũ lưu poster .jpg; web có sẵn bản .webp cùng tên (nhẹ hơn nhiều) -> trả .webp khi biết chắc file tồn tại
const WEBP_POSTERS = new Set(Object.values(Catalog.MOVIES || {}).map(x => x && x.poster).filter(p => /\.webp$/i.test(p || '')));
const posterOf = (p) => { if (!p) return p; const w = String(p).replace(/\.(jpe?g|png)$/i, '.webp'); return w !== p && WEBP_POSTERS.has(w) ? w : p; };
// Phim "Sắp chiếu" đến ngày khởi chiếu thì tự thành "Đang chiếu" (phải có nhãn tuổi: nhãn quyết định việc bán vé Trẻ em và kiểm tra giấy tờ)
const statusOf = (m) => (m.status === 'SOON' && m.age && m.release_date && String(m.release_date).slice(0, 10) <= vnToday() ? 'NOW' : m.status || 'NOW');
const publicMovie = (m) => m && ({
  key: m.id, title: Catalog.titleOf(m.title), shortTitle: Catalog.shortTitleOf(m.title, m.short_title), age: m.age || '', meta: m.meta || '',
  poster: posterOf(m.poster) || 'images/400x633-145627-230926-40.jpg', format: m.format || '2D', badge: m.badge || '2D',
  duration_min: m.duration_min || null, status: statusOf(m), trailer: m.trailer || (Catalog.MOVIES[m.id] || {}).trailer || null,
  // Thông tin chi tiết (Quản lý nhập ở admin > Danh mục > Phim); thể loại / ngôn ngữ lấy từ meta nếu chưa nhập
  genre: m.genre || metaPart(m, 0), language: m.language || metaPart(m, 2), director: m.director || (Catalog.MOVIES[m.id] || {}).director || '', cast: m.cast_list || (Catalog.MOVIES[m.id] || {}).cast || '',
  release_date: m.release_date || null, synopsis: m.synopsis || (Catalog.MOVIES[m.id] || {}).synopsis || '', age_note: AGE_NOTE[String(m.age || '').toUpperCase()] || ''
});

// ---------------------------------------------------------------------------
// Bảng giá: giá ghế theo ngày (thường / cuối tuần / lễ) và khung giờ, loại vé theo đối tượng
//   Giá một suất = giá mặc định (catalog.js)
//                -> lần lượt áp các quy tắc khớp ngày & giờ (priority thấp trước, cao sau; ô để trống = giữ giá cũ)
//                -> giá riêng của suất chiếu (Quản lý đặt khi tạo suất) nếu có
// ---------------------------------------------------------------------------
const DEFAULT_RULES = [
  { name: 'Ngày thường (T2–T5)', days: [1, 2, 3, 4], holiday: false, start_time: '00:00', end_time: '24:00', price_standard: 45000, price_vip: 50000, price_sweetbox: 100000, priority: 10 },
  { name: 'Cuối tuần (T6–CN)', days: [5, 6, 0], holiday: false, start_time: '00:00', end_time: '24:00', price_standard: 55000, price_vip: 60000, price_sweetbox: 120000, priority: 10 },
  { name: 'Ngày lễ, Tết', days: [], holiday: true, start_time: '00:00', end_time: '24:00', price_standard: 65000, price_vip: 70000, price_sweetbox: 140000, priority: 15 },
  { name: 'Suất sớm (trước 10:00)', days: [0, 1, 2, 3, 4, 5, 6], holiday: false, start_time: '00:00', end_time: '10:00', price_standard: 40000, price_vip: 45000, price_sweetbox: 90000, priority: 20 },
  { name: 'Suất khuya (từ 22:00)', days: [0, 1, 2, 3, 4, 5, 6], holiday: false, start_time: '22:00', end_time: '24:00', price_standard: 45000, price_vip: 50000, price_sweetbox: 100000, priority: 20 },
  { name: 'Thứ Ba vui vẻ', days: [2], holiday: false, start_time: '00:00', end_time: '24:00', price_standard: 40000, price_vip: 45000, price_sweetbox: 90000, priority: 30 }
];
const DOW_LABEL = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

// Đọc bảng giá một lần cho cả lượt tính (quy tắc, ngày lễ, loại vé đang áp dụng)
async function pricing() {
  await seedDemo();
  const [ruleRows, holidays, typeAll] = await Promise.all([
    Store.find('price_rules', {}, { order: null, limit: 500 }), Store.find('holidays', {}, { order: null, limit: 1000 }),
    Store.find('ticket_types', {}, { order: null, limit: 50 })]);
  const rules = ruleRows.filter(r => r.active !== false);
  const typeRows = typeAll.filter(t => t.active !== false)
    .sort((a, b) => (a.sort || 0) - (b.sort || 0));
  const types = typeRows.length
    ? Object.fromEntries(typeRows.map(t => [t.id, { label: t.label, off: Number(t.off) || 0, note: t.note || '' }]))
    : { ...Catalog.TICKET_TYPES };
  if (!types.ADULT) types.ADULT = Catalog.TICKET_TYPES.ADULT;
  // allTypes: gồm cả loại vé đã tắt, để đọc đúng tên và giấy tờ cần kiểm tra của vé bán trước khi tắt
  const allTypes = { ...types, ...Object.fromEntries(typeAll.map(t => [t.id, { label: t.label, off: Number(t.off) || 0, note: t.note || '' }])) };
  return { rules, holidays: new Map(holidays.map(h => [h.id, h.name])), types, allTypes };
}

// Quy tắc có khớp ngày (thứ / ngày lễ) và giờ bắt đầu của suất không
function ruleMatches(r, dow, holiday, time) {
  const dayOk = holiday ? (!!r.holiday || (r.days || []).includes(dow)) : (!r.holiday && (r.days || []).includes(dow));
  const end = !r.end_time || r.end_time === '00:00' ? '24:00' : r.end_time;
  return dayOk && time >= (r.start_time || '00:00') && time < end;
}

function priceOf(st, pr) {
  const p = vnParts(st.starts_at);
  const dow = new Date(new Date(st.starts_at).getTime() + VN).getUTCDay();
  const holiday = !!(pr && pr.holidays.has(p.date));
  const out = { ...Catalog.SEAT_PRICES };
  const applied = [];
  const rules = ((pr && pr.rules) || []).filter(r => ruleMatches(r, dow, holiday, p.time)).sort((a, b) => (a.priority || 0) - (b.priority || 0));
  for (const r of rules) {
    if (Number(r.price_standard)) out.standard = Number(r.price_standard);
    if (Number(r.price_vip)) out.vip = Number(r.price_vip);
    if (Number(r.price_sweetbox)) out.sweetbox = Number(r.price_sweetbox);
    applied.push(r.name);
  }
  const own = Number(st.price_standard) || Number(st.price_vip) || Number(st.price_sweetbox);
  if (Number(st.price_standard)) out.standard = Number(st.price_standard);
  if (Number(st.price_vip)) out.vip = Number(st.price_vip);
  if (Number(st.price_sweetbox)) out.sweetbox = Number(st.price_sweetbox);
  if (own) applied.push('Giá riêng của suất');
  return { ...out, rules: applied, holiday: holiday ? pr.holidays.get(p.date) : null };
}

// Đợt 14 (ĐX-04): loại ghế của phòng chưa có quy tắc giá nào khớp suất này (và suất không đặt giá riêng)
const SEAT_LABEL = { standard: 'ghế thường', vip: 'ghế VIP', sweetbox: 'ghế đôi' };
function missingPrices(st, pr, room) {
  const p = vnParts(st.starts_at), dow = new Date(new Date(st.starts_at).getTime() + VN).getUTCDay(), holiday = pr.holidays.has(p.date);
  const rules = pr.rules.filter(r => ruleMatches(r, dow, holiday, p.time));
  return [...new Set(Catalog.seatsOf(layoutOf(room)).map(s => s.type))]
    .filter(k => !Number(st['price_' + k]) && !rules.some(r => Number(r['price_' + k]) > 0)).map(k => SEAT_LABEL[k] || k);
}
const noPriceMsg = (list) => 'chưa có giá cho ' + list.join(', ');

// ---------------------------------------------------------------------------
// Dữ liệu khởi tạo (chạy thử bằng bộ nhớ trong) – trên Supabase dùng migration
// ---------------------------------------------------------------------------
// Voucher mẫu cho bản chạy thử (bộ nhớ trong). Web thật đọc bảng vouchers trong database.
const SEED_VOUCHERS = {
    BETAVIP:   { discount: 20000, label: 'Giảm 20.000 đ cho thành viên' },
    ALPHA:     { discount: 20000, label: 'Giảm 20.000 đ' },
    CINEMA:    { discount: 20000, label: 'Giảm 20.000 đ' },
    COMBO30:   { discount: 30000, label: 'Giảm 30.000 đ khi mua kèm bắp nước', need_combo: true },
    T3VUIVE:   { kind: 'PERCENT', percent: 15, max_discount: 40000, weekdays: [2], label: 'Suất chiếu thứ Ba giảm 15% (tối đa 40.000 đ)' },
    NEWMEMBER: { discount: 50000, min_total: 150000, per_customer: 1, label: 'Thành viên mới giảm 50.000 đ cho đơn từ 150.000 đ' }
};

function seedRows() {
  const movies = Object.entries(Catalog.MOVIES)
    .filter(([k]) => !Catalog.MOVIE_ALIASES[k])
    .map(([k, m]) => {
      const dur = /(\d+)\s*phút/.exec(m.meta || '');
      return { id: k, title: m.title, short_title: m.shortTitle, age: m.age, meta: m.meta, poster: m.poster, format: m.format, badge: m.badge, duration_min: dur ? +dur[1] : null, status: 'NOW' };
    });
  // Tọa độ gần đúng (trung tâm quận / thành phố) để gợi ý "rạp gần tôi"; Quản lý chỉnh lại trong admin
  const COORDS = {
    'beta-thanh-xuan': [21.0005, 105.8148], 'beta-tran-quang-khai': [10.7920, 106.6890], 'beta-giai-phong': [20.9850, 105.8410],
    'beta-my-dinh': [21.0280, 105.7720], 'beta-quang-trung': [10.8350, 106.6650], 'beta-ung-van-khiem': [10.8060, 106.7160],
    'beta-thai-nguyen': [21.5940, 105.8480], 'beta-bac-giang': [21.2730, 106.1940], 'beta-nha-trang': [12.2380, 109.1960]
  };
  const cinemas = Catalog.CINEMAS.map(name => ({ id: slug(name), name, lat: (COORDS[slug(name)] || [])[0] || null, lng: (COORDS[slug(name)] || [])[1] || null, city: /Quang Trung|Ung Văn Khiêm|Trần Quang Khải/.test(name) ? 'TP.HCM' : /Thái Nguyên|Bắc Giang|Nha Trang/.test(name) ? name.replace('Beta ', '') : 'Hà Nội', address: '', active: true }));
  const ticketTypes = Object.entries(Catalog.TICKET_TYPES).map(([id, t], i) => ({ id, label: t.label, off: t.off, note: t.note, active: true, sort: i }));
  const priceRules = DEFAULT_RULES.map(r => ({ ...r, active: true }));
  const vouchers = Object.entries(SEED_VOUCHERS).map(([code, v]) => ({
    id: code, kind: v.kind || 'AMOUNT', discount: v.discount || 0, percent: v.percent || null, max_discount: v.max_discount || null,
    min_total: v.min_total || null, need_combo: !!v.need_combo, weekdays: v.weekdays || [], label: v.label,
    max_uses: null, per_customer: v.per_customer || null, starts_at: null, ends_at: null, active: true
  }));
  return { movies, cinemas, vouchers, ticketTypes, priceRules };
}

let seeded = false;
async function seedDemo() {
  if (seeded || Store.isLive()) return;
  seeded = true;
  if ((await Store.find('movies', {}, { limit: 1, order: null })).length) return;
  const { movies, cinemas, vouchers, ticketTypes, priceRules } = seedRows();
  for (const t of ticketTypes) await Store.insert('ticket_types', t);
  for (const r of priceRules) await Store.insert('price_rules', r);
  for (const m of movies) await Store.insert('movies', m);
  for (const c of cinemas) await Store.insert('cinemas', c);
  for (const v of vouchers) await Store.insert('vouchers', v);
  // 14 ngày tới: mỗi rạp chiếu 6 phim, mỗi phim 3 suất (giờ lệch nhau theo phim)
  const SLOTS = ['09:30', '12:15', '14:45', '17:00', '19:30', '21:15', '22:45'];
  const today = vnToday();
  for (let d = 0; d < 14; d++) {
    const date = addDays(today, d);
    for (const [ci, c] of cinemas.entries()) {
      for (let k = 0; k < 6; k++) {
        const m = movies[(ci + k) % movies.length];
        for (let s = 0; s < 3; s++) {
          const time = SLOTS[(k + s * 2 + d) % SLOTS.length];
          await Store.insert('showtimes', { movie_id: m.id, cinema_id: c.id, starts_at: vnIso(date, time), format: m.badge || '2D', room: 'Phòng ' + pad(1 + (k % 4)), price_standard: null, price_vip: null, price_sweetbox: null, active: true });
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Đọc danh mục
// ---------------------------------------------------------------------------
async function movies({ all = false } = {}) {
  await seedDemo();
  const rows = await Store.find('movies', {}, { order: 'created_at', asc: true, limit: 500 });
  // Phim đang chiếu trước, mới khởi chiếu lên đầu (chưa nhập ngày thì sau, theo thứ tự nhập); rồi tới phim sắp chiếu, ngày gần nhất trước
  const day = (m) => m.release_date || '';
  return rows.filter(m => all || m.status !== 'HIDDEN').map(publicMovie)
    .sort((a, b) => (a.status === 'SOON') - (b.status === 'SOON') || (a.status === 'SOON' ? (day(a) || '9').localeCompare(day(b) || '9') : day(b).localeCompare(day(a))));
}
async function cinemas({ all = false } = {}) {
  await seedDemo();
  const rows = await Store.find('cinemas', {}, { order: 'created_at', asc: true, limit: 200 });
  return rows.filter(c => all || c.active !== false).map(publicCinema);
}
// Đợt 9: thêm hotline, ảnh, giới thiệu, tiện ích (danh sách cách nhau dấu phẩy / xuống dòng) cho trang Rạp
const publicCinema = (c) => ({
  id: c.id, name: c.name, city: c.city, address: c.address, active: c.active !== false,
  lat: c.lat != null ? Number(c.lat) : null, lng: c.lng != null ? Number(c.lng) : null,
  phone: c.phone || '', image: c.image || '', intro: c.intro || '',
  amenities: String(c.amenities || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean)
});
// Phòng chiếu đang hoạt động của một rạp: tên, loại, số ghế (không trả sơ đồ chi tiết)
async function roomsOf(cinemaId) {
  const rows = await Store.find('rooms', { cinema_id: cinemaId }, { order: 'name', asc: true, limit: 100 });
  return rows.filter(r => r.active !== false).map(r => ({ name: r.name, kind: r.kind || '2D', seats: Catalog.seatsOf(layoutOf(r)).length }));
}

// Đếm ghế đã giữ/bán của nhiều suất trong một truy vấn
async function takenCounts(ids, now = new Date()) {
  if (!ids.length) return {};
  const holds = await Store.find('seat_holds', { showtime_key: { in: ids } }, { order: null, limit: 20000 });
  const out = {};
  for (const h of holds) {
    if (h.status === 'HELD' && h.expires_at && new Date(h.expires_at) <= now) continue;
    out[h.showtime_key] = (out[h.showtime_key] || 0) + 1;
  }
  return out;
}

// Sơ đồ ghế của suất: theo phòng (rooms.layout) hoặc sơ đồ mặc định
function layoutOf(room) {
  if (room && room.layout) { try { return Catalog.normLayout(room.layout); } catch (e) { /* sơ đồ hỏng: dùng mặc định */ } }
  return Catalog.DEFAULT_LAYOUT;
}
async function roomsById() {
  return Object.fromEntries((await Store.find('rooms', {}, { order: null, limit: 1000 })).map(r => [r.id, r]));
}

// Ẩn phim hoặc tạm đóng rạp thì mọi suất liên quan ngừng bán ở mọi kênh; vé đã bán vẫn soát được
const offReason = (movie, cinema) => !movie || movie.status === 'HIDDEN' ? 'Phim đã ẩn' : cinema && cinema.active === false ? 'Rạp tạm đóng' : null;
const onSale = (st, movie, cinema) => st.active !== false && !st.cancelled_at && !offReason(movie, cinema);

function shape(st, movie, cinema, taken = 0, pr = null, room = null, withLayout = false) {
  const layout = layoutOf(room);
  const total = Catalog.seatsOf(layout).length;
  const p = vnParts(st.starts_at);
  const dur = movie && Number(movie.duration_min);
  // Giờ kết thúc gồm quảng cáo đầu suất (tham số QUANG_CAO_PHUT)
  const end = dur ? vnParts(new Date(new Date(st.starts_at).getTime() + (Settings.get('QUANG_CAO_PHUT') + dur) * MIN).toISOString()).time : null;
  return {
    id: st.id, movie_key: st.movie_id, cinema_id: st.cinema_id, cinema: cinema ? cinema.name : st.cinema_id,
    starts_at: st.starts_at, date: p.date, date_label: p.label, time: p.time, late: p.late, end_time: end,
    // active = còn bán vé (trực tuyến và tại quầy); off_reason = lý do không bán dù suất chưa bị ngừng riêng
    format: st.format || '2D', room: (room && room.name) || st.room || 'Phòng 01', room_id: st.room_id || null, active: onSale(st, movie, cinema), paused: st.active === false, off_reason: offReason(movie, cinema), cancelled: !!st.cancelled_at, no_concession: !!st.no_concession,
    prices: priceOf(st, pr), seats_total: total, seats_free: Math.max(0, total - taken),
    ...(withLayout ? { layout } : {}),
    movie: movie ? publicMovie(movie) : null
  };
}

// Suất chiếu theo rạp / ngày / phim (ngày theo giờ VN). Mặc định chỉ trả suất đang bán và chưa qua giờ chiếu.
// report: dùng cho báo cáo và bảng soát vé, gồm cả suất đã ngừng bán nhưng có vé (phim ẩn sau khi chiếu xong vẫn phải còn trong báo cáo).
async function showtimes({ cinema, date, movie, from, days = 1, includePast = false, includeInactive = false, report = false } = {}) {
  await seedDemo();
  const start = date || from || vnToday();
  const filter = { starts_at: { gte: vnIso(start, '00:00'), lt: vnIso(addDays(start, days), '00:00') } };
  if (cinema) filter.cinema_id = cinema;
  if (movie) filter.movie_id = movie;
  let rows = await Store.find('showtimes', filter, { order: 'starts_at', asc: true, limit: 10000 });
  const now = new Date();
  rows = rows.filter(r => (includeInactive || (report ? !r.cancelled_at : r.active !== false)) && (includePast || new Date(r.starts_at) > now));
  // Các truy vấn phụ chạy song song (mỗi lượt hỏi database là một vòng mạng)
  const [mvRows, cnRows, taken, pr, rooms] = await Promise.all([
    Store.find('movies', {}, { order: null, limit: 500 }), Store.find('cinemas', {}, { order: null, limit: 200 }),
    takenCounts(rows.map(r => r.id), now), pricing(), roomsById()]);
  const mv = Object.fromEntries(mvRows.map(m => [m.id, m]));
  const cn = Object.fromEntries(cnRows.map(c => [c.id, c]));
  return rows.filter(r => mv[r.movie_id] && (includeInactive || (report ? r.active !== false || taken[r.id] : onSale(r, mv[r.movie_id], cn[r.cinema_id])))).map(r => shape(r, mv[r.movie_id], cn[r.cinema_id], taken[r.id] || 0, pr, rooms[r.room_id]));
}

// showtimes.id là uuid trong Supabase: chuỗi sai định dạng (vd. ?showtime=abc sửa tay) làm truy vấn lỗi 500
// và ghi error_logs -> coi như suất không tồn tại (404 / 400), không hỏi database
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Các suất theo mã (báo cáo theo suất chiếu)
async function showtimesByIds(ids) {
  const want = [...new Set(ids)].filter(x => UUID_RE.test(String(x)));
  if (!want.length) return [];
  const [rows, mvRows, cnRows, taken, pr, rooms] = await Promise.all([
    Store.find('showtimes', { id: { in: want } }, { order: null, limit: want.length }), Store.find('movies', {}, { order: null, limit: 1000 }), Store.find('cinemas', {}, { order: null, limit: 200 }),
    takenCounts(want), pricing(), roomsById()]);
  const mv = Object.fromEntries(mvRows.map(m => [m.id, m])), cn = Object.fromEntries(cnRows.map(c => [c.id, c]));
  return rows.map(r => shape(r, mv[r.movie_id], cn[r.cinema_id], taken[r.id] || 0, pr, rooms[r.room_id]));
}

async function getShowtime(id) {
  await seedDemo();
  const st = id && UUID_RE.test(String(id)) ? await Store.one('showtimes', { id: String(id) }) : null;
  if (!st) return null;
  const [movie, cinema, room] = await Promise.all([Store.one('movies', { id: st.movie_id }), Store.one('cinemas', { id: st.cinema_id }), st.room_id ? Store.one('rooms', { id: st.room_id }) : null]);
  const taken = await takenCounts([st.id]);
  return shape(st, movie, cinema, taken[st.id] || 0, await pricing(), room, true);
}

// ---------------------------------------------------------------------------
// Voucher: kiểm tra hạn dùng, số lượt toàn hệ thống và số lượt mỗi khách
// ---------------------------------------------------------------------------
const USED_STATUSES = ['PENDING', 'CONFIRMED', 'CONFIRMED_LATE'];
async function voucherUsage(code, userId) {
  const rows = await Store.find('orders', { voucher: code, status: { in: USED_STATUSES } }, { order: null, limit: 100000 });
  return { total: rows.length, mine: userId ? rows.filter(o => o.user_id === userId).length : 0 };
}
async function checkVoucher(code, userId, now = new Date()) {
  await seedDemo();
  const c = String(code || '').trim().toUpperCase();
  if (!c) return null;
  const bad = () => httpError('Mã giảm giá không hợp lệ hoặc đã hết lượt dùng', 400);
  // Mã voucher chỉ gồm chữ in hoa, số, - _ (như lúc Quản lý tạo mã): chuỗi lạ trả 400 ngay, không hỏi database
  if (!/^[A-Z0-9_-]{3,30}$/.test(c)) throw bad();
  const v = await Store.one('vouchers', { id: c });
  if (!v || v.active === false) throw bad();
  if (v.starts_at && new Date(v.starts_at) > now) throw httpError('Mã giảm giá chưa đến thời gian áp dụng', 400);
  if (v.ends_at && new Date(v.ends_at) < now) throw httpError('Mã giảm giá đã hết hạn', 400);
  const used = await voucherUsage(c, userId);
  if (v.max_uses && used.total >= v.max_uses) throw httpError('Mã giảm giá đã hết lượt dùng', 400);
  if (v.per_customer && userId && used.mine >= v.per_customer) throw httpError(`Bạn đã dùng mã này ${used.mine} lần (tối đa ${v.per_customer})`, 400);
  return {
    code: c, label: v.label || '', kind: v.kind || 'AMOUNT', discount: Number(v.discount) || 0, percent: Number(v.percent) || 0,
    max_discount: Number(v.max_discount) || 0, min_total: Number(v.min_total) || 0, need_combo: !!v.need_combo,
    weekdays: Array.isArray(v.weekdays) ? v.weekdays : []
  };
}

module.exports = { SEED_VOUCHERS, CHILD_BLOCKED_AGES, childBlocked, typesForMovie, typesForShow, concessions, assertTypes, assertOnlineTypes, studentUntil, studentOrders, missingPrices, noPriceMsg, childBlockedMsg,
  AGE_NOTE, slug, isDate, isTime, onSale, vnIso, vnParts, vnToday, addDays, MOVIE_STATUS, publicMovie, priceOf, pricing, ruleMatches, DEFAULT_RULES, DOW_LABEL, seedRows, seedDemo,
  movies, cinemas, showtimes, showtimesByIds, getShowtime, checkVoucher, voucherUsage, takenCounts, roomsOf, publicCinema
};
