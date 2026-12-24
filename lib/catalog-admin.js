// lib/catalog-admin.js - Quản lý danh mục (chỉ Quản lý): phim, rạp, suất chiếu, voucher
const Store = require('./store');
const CatalogDB = require('./catalog-db');
const Catalog = require('../catalog');
const Settings = require('./settings');
const Dist = require('./distributors');

const httpError = (msg, http) => Object.assign(new Error(msg), { http });
const str = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);
const money = (v) => { if (v === '' || v == null) return null; const n = Math.round(Number(v)); if (!(n >= 0)) throw httpError('Giá tiền không hợp lệ', 400); return n; };
const intOrNull = (v) => { if (v === '' || v == null) return null; const n = Math.round(Number(v)); if (!(n > 0)) throw httpError('Số lượt phải là số dương', 400); return n; };

const isNew = (b, id) => b.is_new === true || b.is_new === 'true' || !str(id); // form thêm mới: không được ghi đè lên mục đã có cùng mã
const dup = (what, id) => httpError(`Đã có ${what} với mã "${id}". Bấm Sửa ở danh sách nếu muốn cập nhật, hoặc nhập mã khác.`, 409);

// Suất sắp chiếu còn hiệu lực của phim / rạp / phòng, dùng để chặn hoặc báo trước khi ẩn phim, đóng rạp, ngừng phòng
const upcoming = async (filter) => (await Store.find('showtimes', { ...filter, starts_at: { gte: new Date().toISOString() } }, { order: 'starts_at', asc: true, limit: 5000 })).filter(s => s.active !== false && !s.cancelled_at);
async function closeWarning(filter, what) {
  const shows = await upcoming(filter);
  if (!shows.length) return undefined;
  const sold = Object.values(await CatalogDB.takenCounts(shows.map(s => s.id))).reduce((a, n) => a + n, 0);
  return `${what} nên ${shows.length} suất sắp chiếu đã ngừng bán ở web và quầy.` + (sold ? ` ${sold} ghế đã bán hoặc đang giữ vẫn có hiệu lực. Nếu không chiếu nữa, hãy dùng "Hủy suất" ở mục Lịch chiếu để khách được hoàn tiền.` : '');
}

async function overview({ vouchers: withVouchers = true } = {}) {
  await CatalogDB.seedDemo();
  const vouchers = !withVouchers ? [] : await Store.find('vouchers', {}, { order: 'created_at', asc: true, limit: 500 });
  for (const v of vouchers) v.used = (await CatalogDB.voucherUsage(v.id)).total;
  return {
    movies: await Store.find('movies', {}, { order: 'created_at', asc: true, limit: 500 }),
    cinemas: await CatalogDB.cinemas({ all: true }),
    vouchers,
    rooms: (await Store.find('rooms', {}, { order: 'created_at', asc: true, limit: 1000 })).map(r => ({ ...r, seats: Catalog.seatsOf(Catalog.normLayout(r.layout)).length, layout_text: Catalog.layoutToText(Catalog.normLayout(r.layout)) })),
    default_layout_text: Catalog.layoutToText(Catalog.DEFAULT_LAYOUT),
    statuses: CatalogDB.MOVIE_STATUS,
    today: CatalogDB.vnToday()
  };
}

async function saveMovie(b) {
  const title = str(b.title, 160);
  if (title.length < 2) throw httpError('Nhập tên phim', 400);
  const id = str(b.id, 80) || CatalogDB.slug(title);
  if (!/^[a-z0-9-]{2,80}$/.test(id)) throw httpError('Mã phim chỉ gồm chữ thường, số và dấu gạch ngang', 400);
  const status = CatalogDB.MOVIE_STATUS[b.status] ? b.status : 'NOW';
  // Nhãn tuổi quyết định việc bán vé Trẻ em và nhắc kiểm tra giấy tờ khi soát vé, nên chỉ nhận đúng 5 nhãn của Luật Điện ảnh
  const age = str(b.age, 8).toUpperCase();
  if (age && !Object.hasOwn(CatalogDB.AGE_NOTE, age)) throw httpError('Nhãn tuổi phải là ' + Object.keys(CatalogDB.AGE_NOTE).join(', '), 400);
  if (!age && status === 'NOW') throw httpError('Chọn nhãn tuổi trước khi cho phim đang chiếu', 400);
  const duration_min = str(b.duration_min) ? Number(b.duration_min) : null;
  if (duration_min != null && !(Number.isInteger(duration_min) && duration_min >= 1 && duration_min <= 600)) throw httpError('Thời lượng phim từ 1 đến 600 phút', 400);
  if (str(b.release_date) && !CatalogDB.isDate(str(b.release_date, 10))) throw httpError('Ngày khởi chiếu không hợp lệ', 400);
  const row = {
    title, short_title: str(b.short_title, 120) || title, age, meta: str(b.meta, 300),
    poster: str(b.poster, 500) || 'images/400x633-145627-230926-40.jpg', format: str(b.format, 60) || '2D', badge: str(b.badge, 40) || '2D',
    duration_min, trailer: str(b.trailer, 300) || null, status,
    genre: str(b.genre, 120) || null, language: str(b.language, 120) || null, director: str(b.director, 200) || null,
    cast_list: str(b.cast, 500) || null, synopsis: str(b.synopsis, 3000) || null,
    release_date: str(b.release_date, 10) || null
  };
  const exists = await Store.one('movies', { id });
  if (exists && isNew(b, b.id)) throw dup('phim', id);
  Object.assign(row, await Dist.movieFields(b, exists)); // Đợt 12: nhà phát hành, hợp đồng, thời gian được phép chiếu
  if (exists) { const [u] = await Store.update('movies', { id }, row); return u; }
  return Store.insert('movies', { id, ...row });
}

async function saveCinema(b) {
  const name = str(b.name, 120);
  if (name.length < 2) throw httpError('Nhập tên rạp', 400);
  const id = str(b.id, 80) || CatalogDB.slug(name);
  const coord = (v, lo, hi) => { if (v === '' || v == null) return null; const n = Number(v); if (!(n >= lo && n <= hi)) throw httpError('Tọa độ không hợp lệ', 400); return n; };
  const row = { name, city: str(b.city, 80), address: str(b.address, 300), active: b.active !== false && b.active !== 'false' };
  // Đợt 9: thông tin cho trang Rạp – chỉ cập nhật trường có gửi lên
  if (b.phone !== undefined) {
    const phone = str(b.phone, 40);
    if (phone && !/^[0-9 +().-]{6,40}$/.test(phone)) throw httpError('Số điện thoại rạp không hợp lệ', 400);
    row.phone = phone;
  }
  if (b.image !== undefined) {
    const img = str(b.image, 500);
    if (img && !/^(https:\/\/|images\/|\/images\/)/.test(img)) throw httpError('Ảnh rạp phải là link https:// hoặc đường dẫn images/…', 400);
    row.image = img;
  }
  if (b.intro !== undefined) row.intro = str(b.intro, 2000);
  if (b.amenities !== undefined) row.amenities = str(b.amenities, 500);
  // Chỉ đổi tọa độ khi có gửi lên (gửi chuỗi rỗng = xóa); không gửi thì giữ nguyên
  if (b.lat !== undefined) row.lat = coord(b.lat, -90, 90);
  if (b.lng !== undefined) row.lng = coord(b.lng, -180, 180);
  const exists = await Store.one('cinemas', { id });
  if (exists && isNew(b, b.id)) throw dup('rạp', id);
  if (exists) { const [u] = await Store.update('cinemas', { id }, row); return u; }
  return Store.insert('cinemas', { id, ...row });
}

// Phòng bận từ giờ chiếu tới khi dọn xong: quảng cáo + thời lượng phim + dọn phòng (tham số hệ thống)
const busyMin = (movie) => Settings.get('QUANG_CAO_PHUT') + (Number((movie || {}).duration_min) || 120) + Settings.get('DON_PHONG_PHUT');

// Hai suất cùng phòng: theo mã phòng khi cả hai đều có, còn lại so tên phòng trong cùng rạp (web thật đang ghi phòng bằng chữ)
const roomName = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const sameRoom = (a, b) => a.cinema_id === b.cinema_id && (a.room_id && b.room_id ? a.room_id === b.room_id : roomName(a.room) === roomName(b.room));
const splitTimes = (v) => String(v || '').split(/[\s,;]+/).filter(Boolean);

// Tạo hàng loạt: nhiều giờ chiếu x nhiều ngày liên tiếp. Bỏ qua suất trùng (cùng phim, rạp, giờ) và suất chồng giờ cùng phòng.
async function createShowtimes(b) {
  const movie = await Store.one('movies', { id: str(b.movie_id) });
  const cinema = await Store.one('cinemas', { id: str(b.cinema_id) });
  if (!movie) throw httpError('Chọn phim', 400);
  if (!cinema) throw httpError('Chọn rạp', 400);
  if (movie.status === 'HIDDEN') throw httpError('Phim đang ẩn. Đổi trạng thái phim trước khi lập lịch.', 409);
  if (cinema.active === false) throw httpError('Rạp đang tạm đóng. Mở lại rạp trước khi lập lịch.', 409);
  const times = splitTimes(b.times);
  if (!times.length || !times.every(CatalogDB.isTime)) throw httpError('Nhập giờ chiếu từ 00:00 đến 23:59, dạng HH:MM, cách nhau bởi dấu phẩy', 400);
  const first = str(b.date) || CatalogDB.vnToday();
  if (!CatalogDB.isDate(first)) throw httpError('Ngày chiếu không hợp lệ', 400);
  const days = Math.min(31, Math.max(1, Math.round(Number(b.days) || 1)));
  const prices = { price_standard: money(b.price_standard), price_vip: money(b.price_vip), price_sweetbox: money(b.price_sweetbox) };
  // Phòng chiếu có sơ đồ ghế riêng (Đợt 3): phải thuộc rạp đã chọn; chặn hai suất chồng giờ trong cùng phòng
  const room = str(b.room_id) ? await Store.one('rooms', { id: str(b.room_id) }) : null;
  if (str(b.room_id) && (!room || room.cinema_id !== cinema.id || room.active === false)) throw httpError('Phòng chiếu không thuộc rạp đã chọn hoặc đã ngừng dùng', 400);
  const format = str(b.format, 60) || movie.badge || '2D';
  if (Dist.needs3d(format, room)) throw httpError(`${room.name} không hỗ trợ 3D. Chọn phòng khác hoặc bật "Phòng chiếu được 3D" trong mục Phòng chiếu.`, 400);
  const [contracts, pr] = await Promise.all([Dist.contractsById(), CatalogDB.pricing()]);
  const no_concession = b.no_concession === true || b.no_concession === 'true';
  const busyMs = busyMin(movie) * 60000;
  const here = { cinema_id: cinema.id, room: room ? room.name : (str(b.room, 40) || 'Phòng 01'), room_id: room ? room.id : null };
  const skipped = [];
  const now = Date.now();
  // Đợt 10g: gom mọi suất định tạo, rồi đọc suất đang có của rạp trong khoảng đó bằng MỘT truy vấn (trước đây mỗi suất
  // 2–3 lượt hỏi database lần lượt – 7 ngày × 5 giờ chiếu mất gần 10 giây, dễ bị Vercel cắt giữa chừng)
  const slots = [];
  for (let d = 0; d < days; d++) {
    const date = CatalogDB.addDays(first, d);
    const no = Dist.blocked(movie, date, contracts);
    if (no) { skipped.push(`${date} (${no})`); continue; }
    for (const t of times) {
      const starts_at = CatalogDB.vnIso(date, t.padStart(5, '0'));
      if (new Date(starts_at).getTime() <= now) { skipped.push(`${date} ${t} (đã qua)`); continue; }
      const lack = CatalogDB.missingPrices({ starts_at, ...prices }, pr, room);
      if (lack.length) { skipped.push(`${date} ${t} (${CatalogDB.noPriceMsg(lack)})`); continue; }
      slots.push({ date, t, starts_at, ms: new Date(starts_at).getTime() });
    }
  }
  const rows = [];
  if (slots.length) {
    const lo = Math.min(...slots.map(s => s.ms)), hi = Math.max(...slots.map(s => s.ms));
    const existing = (await Store.find('showtimes', { cinema_id: cinema.id, starts_at: { gte: new Date(lo - 6 * 3600e3).toISOString(), lte: new Date(hi + busyMs).toISOString() } }, { order: null, limit: 5000 }));
    const taken = new Set(existing.filter(s => s.movie_id === movie.id && !s.cancelled_at).map(s => new Date(s.starts_at).getTime()));
    // Khung bận của phòng: suất đang có (theo thời lượng phim của từng suất) + suất vừa xếp trong lượt này
    const busy = [];
    {
      const inRoom = existing.filter(s => sameRoom(s, here) && s.active !== false && !s.cancelled_at);
      const ids = [...new Set(inRoom.map(s => s.movie_id))];
      const mvs = ids.length ? Object.fromEntries((await Store.find('movies', { id: { in: ids } }, { order: null, limit: 500 })).map(m => [m.id, m])) : {};
      for (const s of inRoom) { const st = new Date(s.starts_at).getTime(); busy.push({ st, end: st + busyMin(mvs[s.movie_id]) * 60000, at: s.starts_at }); }
    }
    for (const s of slots.sort((a, b) => a.ms - b.ms)) {
      if (taken.has(s.ms)) { skipped.push(`${s.date} ${s.t} (đã có)`); continue; }
      const clash = busy.find(x => x.st < s.ms + busyMs && x.end > s.ms);
      if (clash) { skipped.push(`${s.date} ${s.t} (${here.room} đang có suất ${CatalogDB.vnParts(clash.at).time})`); continue; }
      busy.push({ st: s.ms, end: s.ms + busyMs, at: s.starts_at });
      taken.add(s.ms);
      rows.push({
        movie_id: movie.id, cinema_id: cinema.id, starts_at: s.starts_at, format,
        room: here.room, room_id: here.room_id, ...prices, active: true, ...(no_concession ? { no_concession } : {})
      });
    }
  }
  let created = 0;
  for (let i = 0; i < rows.length; i += 10) {
    const res = await Promise.allSettled(rows.slice(i, i + 10).map(r => Store.insert('showtimes', r)));
    res.forEach((x, k) => {
      if (x.status === 'fulfilled') created++;
      else { const r = rows[i + k]; const p = CatalogDB.vnParts(r.starts_at); skipped.push(`${p.date} ${p.time} (lỗi lưu: ${String(x.reason && x.reason.message || x.reason).slice(0, 80)})`); }
    });
  }
  return { created, skipped, warning: created && !movie.contract_id ? 'Phim chưa gắn hợp đồng phát hành nên chưa kiểm tra được thời gian được phép chiếu và chưa tính được phần chia doanh thu.' : undefined };
}

// Suất đang có trong phòng mà thời gian chiếu + dọn phòng chồng lên khung [starts_at, starts_at + busyMs)
async function roomClash(at, starts_at, busyMs) {
  const t0 = new Date(starts_at).getTime();
  const near = await Store.find('showtimes', { cinema_id: at.cinema_id, starts_at: { gte: new Date(t0 - 6 * 3600e3).toISOString(), lt: new Date(t0 + busyMs).toISOString() } }, { order: null, limit: 1000 });
  const mvs = {};
  for (const s of near) {
    if (s.active === false || s.cancelled_at || s.id === at.id || !sameRoom(s, at)) continue;
    mvs[s.movie_id] = mvs[s.movie_id] || await Store.one('movies', { id: s.movie_id });
    const end = new Date(s.starts_at).getTime() + busyMin(mvs[s.movie_id]) * 60000;
    if (end > t0) return s;
  }
  return null;
}

// Sao chép lịch (Đợt 6): mọi suất đang bán của rạp trong [from, from + days) -> cùng giờ, cùng phòng, cùng phim, cùng giá riêng
// sang [to, to + days). Bỏ qua suất đã qua giờ, đã có, phòng bận, phim đã ẩn.
async function copyShowtimes(b) {
  const cinema = await Store.one('cinemas', { id: str(b.cinema_id) });
  if (!cinema) throw httpError('Chọn rạp', 400);
  if (cinema.active === false) throw httpError('Rạp đang tạm đóng. Mở lại rạp trước khi sao chép lịch.', 409);
  const from = str(b.from, 10), to = str(b.to, 10);
  if (!CatalogDB.isDate(from) || !CatalogDB.isDate(to)) throw httpError('Chọn ngày nguồn và ngày đích', 400);
  if (from === to) throw httpError('Ngày đích phải khác ngày nguồn', 400);
  const days = Math.min(14, Math.max(1, Math.round(Number(b.days) || 7)));
  const src = await Store.find('showtimes', { cinema_id: cinema.id, starts_at: { gte: CatalogDB.vnIso(from, '00:00'), lt: CatalogDB.vnIso(CatalogDB.addDays(from, days), '00:00') } }, { order: 'starts_at', asc: true, limit: 3000 });
  const shift = new Date(to + 'T00:00:00Z') - new Date(from + 'T00:00:00Z');
  const created = [], skipped = [];
  const mvs = {};
  const [contracts, pr] = await Promise.all([Dist.contractsById(), CatalogDB.pricing()]);
  const rooms = Object.fromEntries((await Store.find('rooms', { cinema_id: cinema.id }, { order: null, limit: 500 })).map(r => [r.id, r]));
  for (const s of src) {
    if (s.active === false) continue;
    const movie = mvs[s.movie_id] = mvs[s.movie_id] || await Store.one('movies', { id: s.movie_id });
    const starts_at = new Date(new Date(s.starts_at).getTime() + shift).toISOString();
    const label = CatalogDB.vnParts(starts_at).date + ' ' + CatalogDB.vnParts(starts_at).time + ' ' + (movie ? movie.short_title || movie.title : s.movie_id);
    if (!movie || movie.status === 'HIDDEN') { skipped.push(label + ' (phim đã ẩn)'); continue; }
    if (new Date(starts_at).getTime() <= Date.now()) { skipped.push(label + ' (đã qua)'); continue; }
    const no = Dist.blocked(movie, CatalogDB.vnParts(starts_at).date, contracts);
    if (no) { skipped.push(label + ' (' + no + ')'); continue; }
    if (rooms[s.room_id] && rooms[s.room_id].active === false) { skipped.push(label + ' (' + (s.room || 'phòng') + ' đã ngừng dùng)'); continue; }
    if (Dist.needs3d(s.format, rooms[s.room_id])) { skipped.push(label + ' (' + (s.room || 'phòng') + ' không hỗ trợ 3D)'); continue; }
    const lack = CatalogDB.missingPrices({ ...s, starts_at }, pr, rooms[s.room_id]);
    if (lack.length) { skipped.push(label + ' (' + CatalogDB.noPriceMsg(lack) + ')'); continue; }
    if ((await Store.find('showtimes', { movie_id: s.movie_id, cinema_id: cinema.id, starts_at }, { order: null, limit: 20 })).some(x => !x.cancelled_at)) { skipped.push(label + ' (đã có)'); continue; }
    if (await roomClash({ cinema_id: cinema.id, room: s.room, room_id: s.room_id }, starts_at, busyMin(movie) * 60000)) { skipped.push(label + ' (' + (s.room || 'phòng') + ' bận)'); continue; }
    created.push(await Store.insert('showtimes', {
      movie_id: s.movie_id, cinema_id: cinema.id, starts_at, format: s.format, room: s.room, room_id: s.room_id || null,
      price_standard: s.price_standard == null ? null : s.price_standard, price_vip: s.price_vip == null ? null : s.price_vip, price_sweetbox: s.price_sweetbox == null ? null : s.price_sweetbox,
      active: true, ...(s.no_concession ? { no_concession: true } : {})
    }));
  }
  return { created: created.length, skipped, source: src.length };
}

// Gợi ý điều chỉnh suất (Đợt 6): lấp đầy 14 ngày qua theo phim tại rạp + số suất 7 ngày tới
async function scheduleInsights(cinemaId) {
  const today = CatalogDB.vnToday();
  const past = (await CatalogDB.showtimes({ cinema: cinemaId, from: CatalogDB.addDays(today, -14), days: 15, includePast: true, report: true })).filter(s => new Date(s.starts_at) < new Date());
  const next = await CatalogDB.showtimes({ cinema: cinemaId, from: today, days: 7 });
  const movies = await CatalogDB.movies();
  const by = {};
  for (const s of past) { const k = s.movie_key; by[k] = by[k] || { key: k, title: s.movie ? s.movie.title : k, shows: 0, sold: 0, total: 0 }; by[k].shows++; by[k].sold += s.seats_total - s.seats_free; by[k].total += s.seats_total; }
  const upcoming = {};
  for (const s of next) upcoming[s.movie_key] = (upcoming[s.movie_key] || 0) + 1;
  const rows = movies.filter(m => m.status !== 'HIDDEN').map(m => {
    const p = by[m.key] || { shows: 0, sold: 0, total: 0 };
    const rate = p.total ? Math.round(p.sold / p.total * 100) : null;
    let advice = '';
    if (m.status === 'NOW' && !upcoming[m.key]) advice = 'Chưa có suất 7 ngày tới';
    else if (rate != null && rate >= 70) advice = 'Bán chạy – nên tăng suất / phòng lớn hơn';
    else if (rate != null && rate < 20 && p.shows >= 3) advice = 'Ít khách – cân nhắc giảm suất';
    return { key: m.key, title: m.title, status: m.status, past_shows: p.shows, sold: p.sold, total: p.total, rate, next_7d: upcoming[m.key] || 0, advice };
  });
  return rows.sort((a, b) => (b.advice ? 1 : 0) - (a.advice ? 1 : 0) || (b.rate || 0) - (a.rate || 0));
}

async function updateShowtime(b) {
  const st = await Store.one('showtimes', { id: str(b.id) });
  if (!st) throw httpError('Không tìm thấy suất chiếu', 404);
  if (st.cancelled_at) throw httpError('Suất đã hủy, không sửa hoặc mở lại được. Tạo suất mới nếu cần chiếu lại.', 409);
  const patch = {};
  if (b.active !== undefined) {
    patch.active = !!b.active;
    // Mở bán lại: kiểm tra như khi lập suất mới, vì trong lúc ngừng bán lịch phòng và hợp đồng có thể đã đổi
    if (patch.active && st.active === false) {
      const [movie, room, cinema] = await Promise.all([Store.one('movies', { id: st.movie_id }), st.room_id ? Store.one('rooms', { id: st.room_id }) : null, Store.one('cinemas', { id: st.cinema_id })]);
      if (!movie || movie.status === 'HIDDEN') throw httpError('Không mở bán lại được: phim đang ẩn', 409);
      if (cinema && cinema.active === false) throw httpError('Không mở bán lại được: rạp đang tạm đóng', 409);
      if (room && room.active === false) throw httpError('Không mở bán lại được: phòng đã ngừng dùng', 409);
      const no = Dist.blocked(movie, CatalogDB.vnParts(st.starts_at).date, await Dist.contractsById());
      if (no) throw httpError('Không mở bán lại được: ' + no, 409);
      if (Dist.needs3d(st.format, room)) throw httpError('Không mở bán lại được: phòng không hỗ trợ 3D', 409);
      const lack = CatalogDB.missingPrices(st, await CatalogDB.pricing(), room);
      if (lack.length) throw httpError('Không mở bán lại được: ' + CatalogDB.noPriceMsg(lack), 409);
      const clash = await roomClash(st, st.starts_at, busyMin(movie) * 60000);
      if (clash) throw httpError(`Không mở bán lại được: ${st.room || 'phòng'} đang có suất ${CatalogDB.vnParts(clash.starts_at).time}`, 409);
    }
  }
  for (const k of ['price_standard', 'price_vip', 'price_sweetbox']) if (b[k] !== undefined) patch[k] = money(b[k]);
  // Đổi phòng: sơ đồ ghế đổi theo nên chỉ làm khi chưa ai giữ hoặc mua ghế (QT-22); mã phòng luôn đi cùng tên phòng
  if (b.room !== undefined && roomName(b.room) !== roomName(st.room)) {
    const name = str(b.room, 40);
    if (!name) throw httpError('Nhập tên phòng', 400);
    if ((await CatalogDB.takenCounts([st.id]))[st.id]) throw httpError('Suất đã có khách giữ hoặc mua ghế nên không đổi phòng được', 409);
    const room = (await Store.find('rooms', { cinema_id: st.cinema_id }, { order: null, limit: 500 })).find(r => r.active !== false && roomName(r.name) === roomName(name)) || null;
    if (Dist.needs3d(st.format, room)) throw httpError(`${room.name} không hỗ trợ 3D`, 400);
    const to = { id: st.id, cinema_id: st.cinema_id, room: room ? room.name : name, room_id: room ? room.id : null };
    const clash = st.active === false && !patch.active ? null : await roomClash(to, st.starts_at, busyMin(await Store.one('movies', { id: st.movie_id })) * 60000);
    if (clash) throw httpError(`${to.room} đang có suất ${CatalogDB.vnParts(clash.starts_at).time}`, 409);
    patch.room = to.room; patch.room_id = to.room_id;
  }
  const [u] = await Store.update('showtimes', { id: st.id }, patch);
  return u;
}

async function saveVoucher(b) {
  const id = str(b.code || b.id, 30).toUpperCase();
  if (!/^[A-Z0-9_-]{3,30}$/.test(id)) throw httpError('Mã voucher 3–30 ký tự (chữ in hoa, số, - _)', 400);
  const kind = ['AMOUNT', 'PERCENT', 'PER_SEAT'].includes(String(b.kind || 'AMOUNT').toUpperCase()) ? String(b.kind || 'AMOUNT').toUpperCase() : 'AMOUNT';
  const discount = money(b.discount) || 0;
  const percent = kind === 'PERCENT' ? Math.round(Number(b.percent) || 0) : null;
  if (kind === 'PERCENT' ? !(percent >= 1 && percent <= 100) : !(discount > 0)) throw httpError(kind === 'PERCENT' ? 'Nhập % giảm từ 1 đến 100' : 'Nhập số tiền giảm', 400);
  const weekdays = (Array.isArray(b.weekdays) ? b.weekdays : String(b.weekdays || '').split(',')).filter(d => d !== '' && d != null).map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
  const date = (v) => { if (!v) return null; const d = new Date(v); if (Number.isNaN(d.getTime())) throw httpError('Thời gian áp dụng không hợp lệ', 400); return d.toISOString(); };
  const auto = kind === 'PERCENT' ? `Giảm ${percent}%` : kind === 'PER_SEAT' ? `Giảm ${discount.toLocaleString('vi-VN')} đ mỗi ghế` : `Giảm ${discount.toLocaleString('vi-VN')} đ`;
  const row = {
    kind, discount, percent, max_discount: money(b.max_discount), min_total: money(b.min_total), need_combo: b.need_combo === true || b.need_combo === 'true',
    weekdays: [...new Set(weekdays)].sort(), label: str(b.label, 120) || auto,
    max_uses: intOrNull(b.max_uses), per_customer: intOrNull(b.per_customer),
    starts_at: date(b.starts_at), ends_at: date(b.ends_at), active: b.active !== false && b.active !== 'false'
  };
  if (row.starts_at && row.ends_at && row.ends_at <= row.starts_at) throw httpError('Thời gian kết thúc phải sau thời gian bắt đầu', 400);
  if (!row.max_uses && !row.per_customer) throw httpError('Nhập tổng số lượt hoặc số lượt mỗi khách, voucher không giới hạn dễ bị dùng quá mức', 400);
  const exists = await Store.one('vouchers', { id });
  if (exists && (b.is_new === true || b.is_new === 'true')) throw dup('voucher', id);
  if (exists) { const [u] = await Store.update('vouchers', { id }, row); return u; }
  return Store.insert('vouchers', { id, ...row });
}

// ---------------------------------------------------------------------------
// Bảng giá (Quản lý): loại vé, quy tắc giá theo ngày / khung giờ, ngày lễ
// ---------------------------------------------------------------------------
const hhmm = (v, def) => {
  const s = str(v, 5) || def;
  if (!/^([01]\d|2[0-4]):[0-5]\d$/.test(s) || (s.startsWith('24') && s !== '24:00')) throw httpError('Giờ phải dạng HH:MM (00:00–24:00)', 400);
  return s;
};

async function pricingOverview() {
  await CatalogDB.seedDemo();
  return {
    ticket_types: (await Store.find('ticket_types', {}, { order: null, limit: 50 })).sort((a, b) => (a.sort || 0) - (b.sort || 0)),
    rules: (await Store.find('price_rules', {}, { order: null, limit: 500 })).sort((a, b) => (a.priority || 0) - (b.priority || 0)),
    holidays: (await Store.find('holidays', {}, { order: null, limit: 1000 })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    default_prices: require('../catalog').SEAT_PRICES
  };
}

async function lowestSeatPrice() {
  const keys = ['price_standard', 'price_vip', 'price_sweetbox'];
  const list = (await Store.find('price_rules', {}, { order: null, limit: 500 })).filter(r => r.active !== false).flatMap(r => keys.map(k => Number(r[k]))).filter(n => n > 0);
  return Math.min(...list, ...Object.values(Catalog.SEAT_PRICES).map(Number));
}
async function saveTicketType(b) {
  const id = str(b.id, 20).toUpperCase();
  if (!/^[A-Z_]{3,20}$/.test(id)) throw httpError('Mã loại vé 3–20 chữ in hoa (vd STUDENT)', 400);
  const label = str(b.label, 60);
  if (label.length < 2) throw httpError('Nhập tên loại vé', 400);
  const off = id === 'ADULT' ? 0 : money(b.off) || 0;
  if (off) { const low = await lowestSeatPrice(); if (off >= low) throw httpError(`Mức giảm phải nhỏ hơn giá ghế thấp nhất trong bảng giá (${low.toLocaleString('vi-VN')} đ)`, 400); }
  const row = { label, off, note: str(b.note, 200), active: id === 'ADULT' ? true : b.active !== false && b.active !== 'false', sort: Math.round(Number(b.sort) || 0) };
  const exists = await Store.one('ticket_types', { id });
  if (exists && (b.is_new === true || b.is_new === 'true')) throw dup('loại vé', id);
  if (exists) { const [u] = await Store.update('ticket_types', { id }, row); return u; }
  return Store.insert('ticket_types', { id, ...row });
}

async function savePriceRule(b) {
  const name = str(b.name, 80);
  if (name.length < 2) throw httpError('Nhập tên quy tắc giá', 400);
  const days = (Array.isArray(b.days) ? b.days : String(b.days || '').split(',')).map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
  const holiday = b.holiday === true || b.holiday === 'true';
  if (!days.length && !holiday) throw httpError('Chọn ít nhất một thứ trong tuần hoặc áp dụng cho ngày lễ', 400);
  const start_time = hhmm(b.start_time, '00:00');
  const end_time = hhmm(b.end_time, '24:00');
  if (start_time >= end_time) throw httpError('Giờ bắt đầu phải trước giờ kết thúc', 400);
  const row = {
    name, days: [...new Set(days)].sort(), holiday, start_time, end_time,
    price_standard: money(b.price_standard), price_vip: money(b.price_vip), price_sweetbox: money(b.price_sweetbox),
    priority: Math.round(Number(b.priority) || 0), active: b.active !== false && b.active !== 'false'
  };
  if (!row.price_standard && !row.price_vip && !row.price_sweetbox) throw httpError('Nhập ít nhất một mức giá', 400);
  if (b.id) {
    const [u] = await Store.update('price_rules', { id: str(b.id) }, row);
    if (!u) throw httpError('Không tìm thấy quy tắc giá', 404);
    return u;
  }
  return Store.insert('price_rules', row);
}

async function deletePriceRule(id) {
  await Store.remove('price_rules', { id: str(id) });
  return { ok: true };
}

async function saveHoliday(b) {
  const id = str(b.date, 10);
  if (!CatalogDB.isDate(id)) throw httpError('Chọn ngày lễ có thật trên lịch', 400);
  const name = str(b.name, 80) || 'Ngày lễ';
  const exists = await Store.one('holidays', { id });
  if (exists) { const [u] = await Store.update('holidays', { id }, { name }); return u; }
  return Store.insert('holidays', { id, name });
}

async function deleteHoliday(date) {
  await Store.remove('holidays', { id: str(date, 10) });
  return { ok: true };
}

// ---- Phòng chiếu & sơ đồ ghế (Đợt 3) ----
async function saveRoom(b) {
  const cinema = await Store.one('cinemas', { id: str(b.cinema_id) });
  if (!cinema) throw httpError('Chọn rạp', 400);
  const name = str(b.name, 60);
  if (name.length < 2) throw httpError('Nhập tên phòng (vd "Phòng 03 – IMAX")', 400);
  let layout;
  try { layout = b.layout_text != null ? Catalog.layoutFromText(b.layout_text) : Catalog.normLayout(b.layout); }
  catch (e) { throw httpError(e.message, 400); }
  const row = { cinema_id: cinema.id, name, layout, kind: str(b.kind, 30) || null, active: b.active !== false && b.active !== 'false' };
  if (b.supports_3d !== undefined) row.supports_3d = b.supports_3d === true || b.supports_3d === 'true';
  const id = str(b.id);
  if ((await Store.find('rooms', { cinema_id: cinema.id }, { order: null, limit: 500 })).some(r => r.id !== id && roomName(r.name) === roomName(name))) throw httpError(`Rạp ${cinema.name} đã có phòng tên "${name}"`, 409);
  if (id) {
    const old = await Store.one('rooms', { id });
    if (!old) throw httpError('Không tìm thấy phòng', 404);
    if (old.cinema_id !== cinema.id || (row.active === false && old.active !== false)) {
      const n = (await upcoming({ room_id: id })).length;
      if (n) throw httpError(`Phòng còn ${n} suất sắp chiếu nên chưa ${old.cinema_id !== cinema.id ? 'chuyển sang rạp khác' : 'ngừng dùng'} được. Hủy hoặc ngừng bán các suất đó trước.`, 409);
    }
    // Không được xóa ghế đã có khách giữ / mua ở các suất sắp chiếu của phòng này
    if (row.supports_3d === false && old.supports_3d) {
      const s3 = (await Store.find('showtimes', { room_id: id, starts_at: { gte: new Date().toISOString() } }, { order: null, limit: 2000 })).filter(s => s.active !== false && /3D/i.test(s.format || ''));
      if (s3.length) throw httpError(`Phòng còn ${s3.length} suất 3D sắp chiếu, chưa tắt hỗ trợ 3D được`, 409);
    }
    const keep = new Set(Catalog.seatsOf(layout).map(s => s.id));
    const future = await Store.find('showtimes', { room_id: id, starts_at: { gte: new Date().toISOString() } }, { order: null, limit: 2000 });
    if (future.length) {
      const holds = await Store.find('seat_holds', { showtime_key: { in: future.map(s => s.id) } }, { order: null, limit: 20000 });
      const lost = [...new Set(holds.filter(h => !keep.has(h.seat_id)).map(h => h.seat_id))];
      if (lost.length) throw httpError('Sơ đồ mới bỏ mất ghế đã bán/giữ ở suất sắp chiếu: ' + lost.slice(0, 10).join(', '), 409);
    }
    const [u] = await Store.update('rooms', { id }, row);
    await Store.update('showtimes', { room_id: id }, { room: name });
    return u;
  }
  return Store.insert('rooms', row);
}

// ---- Combo bắp nước (Đợt 12) ----
async function listCombos() {
  await Settings.ensure();
  return Store.find('combos', {}, { order: 'sort', asc: true, limit: 200 });
}
async function saveCombo(b) {
  await Settings.ensure();
  const name = str(b.name, 80);
  if (name.length < 2) throw httpError('Nhập tên combo', 400);
  const price = money(b.price);
  if (!(price > 0)) throw httpError('Giá combo phải lớn hơn 0', 400);
  const image = str(b.image, 500);
  if (image && !/^(https:\/\/|images\/|\/images\/)/.test(image)) throw httpError('Ảnh phải là link https:// hoặc đường dẫn images/…', 400);
  const id = str(b.id, 40) || CatalogDB.slug(name).slice(0, 40);
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(id) || id in Object.prototype) throw httpError('Mã combo chỉ gồm chữ, số và dấu gạch', 400);
  const same = await Store.one('combos', { name });
  if (same && same.id !== id) throw httpError('Tên combo này đã có', 409);
  if (isNew(b, b.id) && await Store.one('combos', { id })) throw dup('combo', id);
  const row = { name, price, description: str(b.description, 300) || null, image: image || null, badge: str(b.badge, 40) || null, active: b.active !== false && b.active !== 'false', sort: Math.round(Number(b.sort) || 0) };
  const [u] = await Store.update('combos', { id }, row);
  const out = u || await Store.insert('combos', { id, ...row });
  await Settings.ensure({ fresh: true });
  return out;
}

module.exports = { closeWarning, listCombos, saveCombo, busyMin, copyShowtimes, scheduleInsights, saveRoom, pricingOverview, saveTicketType, savePriceRule, deletePriceRule, saveHoliday, deleteHoliday, overview, saveMovie, saveCinema, createShowtimes, updateShowtime, saveVoucher };
