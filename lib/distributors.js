// lib/distributors.js - Đợt 12: nhà phát hành, hợp đồng phát hành phim và báo cáo chia doanh thu (khóa luận MH-08, MH-13)
//   Phim gắn hợp đồng thì chỉ được xếp suất trong thời gian được phép chiếu (nằm trong hiệu lực hợp đồng).
//   Phim chưa gắn hợp đồng (dữ liệu có trước Đợt 12) vẫn xếp lịch được, admin hiện cảnh báo.
//   Phần chia = tổng giá vé của các vé còn hiệu lực × tỷ lệ của phim (không tính bắp nước; voucher và điểm do rạp chịu).
const Store = require('./store');
const CatalogDB = require('./catalog-db');
const Catalog = require('../catalog');

const httpError = (msg, http) => Object.assign(new Error(msg), { http });
const str = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const day = (v) => (v ? String(v).slice(0, 10) : null);
const vn = (d) => day(d).split('-').reverse().join('/');
const CONTRACT_STATUS = { HIEU_LUC: 'Hiệu lực', HET_HAN: 'Hết hạn', HUY: 'Đã hủy' };
const PAID = ['CONFIRMED', 'CONFIRMED_LATE'];

const showDay = (s) => CatalogDB.vnParts(s.starts_at).date;
const openShows = async (movieIds, from = null) => (movieIds.length
  ? (await Store.find('showtimes', { movie_id: { in: movieIds }, ...(from ? { starts_at: { gte: from } } : {}) }, { order: null, limit: 50000 })).filter(s => s.active !== false && !s.cancelled_at) : []);
const listShows = (rows) => rows.slice().sort((a, b) => (a.starts_at < b.starts_at ? -1 : 1)).slice(0, 3).map(s => { const p = CatalogDB.vnParts(s.starts_at); return p.time + ' ' + vn(p.date); }).join(', ') + (rows.length > 3 ? `… (${rows.length} suất)` : '');

function rateOf(v, label) {
  const n = v === '' || v == null ? NaN : Number(v);
  if (!(n >= 0 && n <= 1)) throw httpError(label + ' phải từ 0% đến 100%', 400);
  return Math.round(n * 10000) / 10000;
}

async function list() {
  const [distributors, contracts] = await Promise.all([
    Store.find('distributors', {}, { order: 'created_at', asc: true, limit: 500 }), Store.find('distribution_contracts', {}, { order: 'created_at', asc: true, limit: 2000 })]);
  const today = CatalogDB.vnToday();
  return { distributors, contracts: contracts.map(c => ({ ...c, share_rate: Number(c.share_rate), expired: day(c.valid_to) < today })), contract_statuses: CONTRACT_STATUS };
}

async function saveDistributor(b) {
  const name = str(b.name, 160);
  if (name.length < 2) throw httpError('Nhập tên nhà phát hành', 400);
  const tax_code = str(b.tax_code, 14).replace(/\s/g, '') || null;
  if (tax_code && !/^\d{10}(-\d{3})?$/.test(tax_code)) throw httpError('Mã số thuế gồm 10 số (chi nhánh: 10 số-3 số)', 400);
  const email = str(b.email, 120).toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw httpError('Email không hợp lệ', 400);
  const id = str(b.id, 40);
  const same = await Store.one('distributors', { name });
  if (same && same.id !== id) throw httpError('Nhà phát hành này đã có', 409);
  const row = { name, tax_code, email, active: b.active !== false && b.active !== 'false' };
  if (!id) return Store.insert('distributors', row);
  const [u] = await Store.update('distributors', { id }, row);
  if (!u) throw httpError('Không tìm thấy nhà phát hành', 404);
  return u;
}

async function saveContract(b) {
  const id = str(b.id, 40);
  const old = id ? await Store.one('distribution_contracts', { id }) : null;
  if (id && !old) throw httpError('Không tìm thấy hợp đồng', 404);
  if (old && old.status === 'HUY') throw httpError('Hợp đồng đã hủy, không sửa được', 409);
  const d = await Store.one('distributors', { id: str(b.distributor_id, 40) || (old && old.distributor_id) || '00000000-0000-0000-0000-000000000000' });
  if (!d) throw httpError('Chọn nhà phát hành', 400);
  const number = str(b.number, 30);
  if (number.length < 2) throw httpError('Nhập số hợp đồng', 400);
  const same = await Store.one('distribution_contracts', { number });
  if (same && same.id !== id) throw httpError('Số hợp đồng này đã có', 409);
  const [signed_at, valid_from, valid_to] = [b.signed_at, b.valid_from, b.valid_to].map(x => str(x, 10));
  if (![signed_at, valid_from, valid_to].every(isDate)) throw httpError('Nhập đủ ngày ký, hiệu lực từ, hiệu lực đến', 400);
  if (!(signed_at <= valid_from && valid_from <= valid_to)) throw httpError('Thứ tự ngày phải là: ngày ký ≤ hiệu lực từ ≤ hiệu lực đến', 400);
  const status = CONTRACT_STATUS[b.status] ? b.status : 'HIEU_LUC';
  const row = { distributor_id: d.id, number, signed_at, valid_from, valid_to, share_rate: rateOf(b.share_rate, 'Tỷ lệ chia'), status };
  if (!old) return Store.insert('distribution_contracts', row);

  const movies = await Store.find('movies', { contract_id: id }, { order: null, limit: 500 });
  if (movies.length && d.id !== old.distributor_id) throw httpError('Hợp đồng đã gắn phim, không đổi được nhà phát hành', 409);
  const out = movies.filter(m => day(m.show_from) < valid_from || day(m.show_to) > valid_to);
  if (out.length) throw httpError('Không rút ngắn được hiệu lực: phim còn được phép chiếu ngoài khoảng mới – ' + out.map(m => `${m.title} (${vn(m.show_from)}–${vn(m.show_to)})`).join(', '), 409);
  if (status === 'HUY') {
    const open = await openShows(movies.map(m => m.id));
    if (open.length) throw httpError('Không hủy được hợp đồng: phim thuộc hợp đồng còn suất mở bán hoặc đã chiếu – ' + listShows(open), 409);
  }
  if (status === 'HET_HAN' && old.status !== 'HET_HAN') {
    const next = await openShows(movies.map(m => m.id), new Date().toISOString());
    if (next.length) throw httpError('Chưa kết thúc được hợp đồng: còn suất sắp chiếu – ' + listShows(next), 409);
  }
  const [u] = await Store.update('distribution_contracts', { id }, row);
  return u;
}

// Phần nhà phát hành / hợp đồng khi lưu phim. Trả về các cột cần ghi ({} nếu form không gửi phần này).
async function movieFields(b, old) {
  if (b.contract_id === undefined && b.distributor_id === undefined) return {};
  const contractId = str(b.contract_id, 40);
  const none = { distributor_id: str(b.distributor_id, 40) || null, contract_id: null, share_rate: null, show_from: null, show_to: null };
  if (none.distributor_id && !(await Store.one('distributors', { id: none.distributor_id }))) throw httpError('Nhà phát hành không tồn tại', 400);
  if (!contractId) {
    if (old && old.contract_id && (await openShows([old.id])).length) throw httpError('Phim đã có suất chiếu theo hợp đồng, không gỡ hợp đồng được', 409);
    return none;
  }
  const c = await Store.one('distribution_contracts', { id: contractId });
  if (!c) throw httpError('Hợp đồng không tồn tại', 400);
  if (none.distributor_id && none.distributor_id !== c.distributor_id) throw httpError('Hợp đồng không thuộc nhà phát hành đã chọn', 400);
  if (c.status !== 'HIEU_LUC' && !(old && old.contract_id === c.id)) throw httpError('Hợp đồng không còn hiệu lực', 400);
  const show_from = str(b.show_from, 10) || day(c.valid_from), show_to = str(b.show_to, 10) || day(c.valid_to);
  if (!isDate(show_from) || !isDate(show_to) || show_from > show_to) throw httpError('Thời gian được phép chiếu không hợp lệ', 400);
  if (show_from < day(c.valid_from) || show_to > day(c.valid_to)) throw httpError(`Thời gian được phép chiếu phải nằm trong hiệu lực hợp đồng (${vn(c.valid_from)}–${vn(c.valid_to)})`, 400);
  if (old) {
    const out = (await openShows([old.id])).filter(s => showDay(s) < show_from || showDay(s) > show_to);
    // Phim chưa từng có hợp đồng: suất đã chiếu trước đó nằm ngoài khoảng là bình thường, chỉ xét suất sắp chiếu
    const bad = old.contract_id ? out : out.filter(s => new Date(s.starts_at) > new Date());
    if (bad.length) throw httpError('Còn suất chiếu ngoài thời gian được phép chiếu mới: ' + listShows(bad), 409);
  }
  return { distributor_id: c.distributor_id, contract_id: c.id, share_rate: b.share_rate === '' || b.share_rate == null ? null : rateOf(b.share_rate, 'Tỷ lệ chia của phim'), show_from, show_to };
}

// Lý do phim không được chiếu vào ngày này (null = được chiếu)
async function contractsById() {
  try { return Object.fromEntries((await Store.find('distribution_contracts', {}, { order: null, limit: 2000 })).map(c => [c.id, c])); } catch (e) { return {}; }
}
function blocked(movie, date, contracts) {
  if (!movie || !movie.contract_id) return null;
  const c = contracts[movie.contract_id];
  if (c && c.status !== 'HIEU_LUC') return 'hợp đồng ' + c.number + ' không còn hiệu lực';
  if (movie.show_from && date < day(movie.show_from)) return 'được phép chiếu từ ' + vn(movie.show_from);
  if (movie.show_to && date > day(movie.show_to)) return 'chỉ được phép chiếu đến ' + vn(movie.show_to);
  return null;
}
// Suất 3D chỉ xếp vào phòng hỗ trợ 3D (suất cũ không gắn phòng thì không có gì để kiểm tra)
const needs3d = (format, room) => /3D/i.test(format || '') && !!room && !room.supports_3d;

const ticketRevenue = (o) => {
  const prices = Object.values(o.seat_prices || {});
  return prices.length ? prices.reduce((s, v) => s + Number(v || 0), 0) : Math.max(0, Number(o.total || 0) - Catalog.comboAmount(o)); // đơn rất cũ chưa lưu giá từng ghế
};

// Báo cáo chia doanh thu theo NGÀY CHIẾU: từng phim -> từng suất -> từng vé
async function shareReport({ from, to, distributor } = {}) {
  const today = CatalogDB.vnToday();
  const end = isDate(str(to, 10)) ? str(to, 10) : today;
  const start = isDate(str(from, 10)) ? str(from, 10) : end.slice(0, 8) + '01';
  const orders = (await Store.find('orders', { status: { in: PAID }, show_at: { gte: CatalogDB.vnIso(start, '00:00'), lt: CatalogDB.vnIso(CatalogDB.addDays(end, 1), '00:00') } }, { order: 'show_at', asc: true, limit: 50000 }))
    .filter(o => o.kind !== 'FNB' && (o.seats || []).length);
  const [movies, dists, contracts] = await Promise.all([Store.find('movies', {}, { order: null, limit: 1000 }), Store.find('distributors', {}, { order: null, limit: 500 }), contractsById()]);
  const mv = Object.fromEntries(movies.map(m => [m.id, m])), ds = Object.fromEntries(dists.map(d => [d.id, d]));
  const out = {};
  for (const o of orders.map(require('./flow').withSurcharge)) {
    const m = mv[o.movie_key] || { id: o.movie_key, title: o.movie_key };
    if (distributor && m.distributor_id !== distributor) continue;
    const c = contracts[m.contract_id];
    const rate = m.share_rate != null ? Number(m.share_rate) : c ? Number(c.share_rate) : null;
    const x = out[m.id] = out[m.id] || { movie_id: m.id, title: m.title, distributor: (ds[m.distributor_id] || {}).name || null, contract: c ? c.number : null, rate, tickets: 0, revenue: 0, share: 0, shows: {} };
    const s = x.shows[o.showtime_key] = x.shows[o.showtime_key] || { id: o.showtime_key, show_at: o.show_at, date: CatalogDB.vnParts(o.show_at).date, time: CatalogDB.vnParts(o.show_at).time, cinema: o.cinema, tickets: 0, revenue: 0, share: 0, orders: [] };
    const rev = ticketRevenue(o);
    s.tickets += o.seats.length; s.revenue += rev;
    s.orders.push({ code: o.code, channel: o.channel || 'ONLINE', seats: o.seats.map(id => ({ id, price: Number((o.seat_prices || {})[id]) || null })), revenue: rev });
  }
  const rows = Object.values(out).map(x => {
    const shows = Object.values(x.shows).map(s => ({ ...s, share: x.rate == null ? 0 : Math.round(s.revenue * x.rate) }));
    const sum = (k) => shows.reduce((n, s) => n + s[k], 0);
    return { ...x, shows, show_count: shows.length, tickets: sum('tickets'), revenue: sum('revenue'), share: sum('share') };
  }).sort((a, b) => b.revenue - a.revenue);
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  return { from: start, to: end, rows, distributors: dists.map(d => ({ id: d.id, name: d.name })),
    summary: { tickets: sum('tickets'), revenue: sum('revenue'), share: sum('share'), keep: sum('revenue') - sum('share'), no_contract: rows.filter(r => r.rate == null).length } };
}

function shareCsv(r) {
  const esc = (v) => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lines = [['Nhà phát hành', 'Hợp đồng', 'Phim', 'Ngày chiếu', 'Giờ', 'Rạp', 'Số vé', 'Doanh thu vé', 'Tỷ lệ chia (%)', 'Phần nhà phát hành', 'Phần rạp']];
  for (const x of r.rows) for (const s of x.shows) lines.push([x.distributor || '(chưa gán)', x.contract || '', x.title, s.date, s.time, s.cinema, s.tickets, s.revenue, x.rate == null ? '' : Math.round(x.rate * 1e4) / 100, x.rate == null ? '' : s.share, x.rate == null ? '' : s.revenue - s.share]);
  lines.push(['TỔNG', '', '', '', '', '', r.summary.tickets, r.summary.revenue, '', r.summary.share, r.summary.keep]);
  return '\ufeff' + lines.map(l => l.map(esc).join(',')).join('\r\n');
}

module.exports = { CONTRACT_STATUS, list, saveDistributor, saveContract, movieFields, contractsById, blocked, needs3d, ticketRevenue, shareReport, shareCsv };
