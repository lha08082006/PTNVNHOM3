// lib/settings.js - Đợt 12: tham số hệ thống (Bảng 3.39 của khóa luận) và combo do người dùng nội bộ sửa trên admin.
// Giá trị nằm trong bảng system_params / combos; không có dòng nào thì dùng giá trị mặc định dưới đây.
// ensure() chạy trước mỗi API (lib/routes/index.js), đọc lại database tối đa 30 giây một lần nên mọi máy chủ
// serverless đều nhận giá trị mới trong vòng 30 giây. Database chưa chạy migration Đợt 12: giữ mặc định, web vẫn bán vé.
const Store = require('./store');
const Catalog = require('../catalog');

const MIN = 60 * 1000;
const TTL = 30 * 1000;
const httpError = (msg, http) => Object.assign(new Error(msg), { http });

const PARAMS = {
  GIU_GHE_PHUT: { value: 10, min: 3, max: 30, unit: 'phút', label: 'Thời gian giữ ghế của một đơn' },
  CHO_WEBHOOK_GIAY: { value: 120, min: 15, max: 600, unit: 'giây', label: 'Chờ cổng báo kết quả trước khi tự tra cứu' },
  TRA_CUU_NHANH_GIAY: { value: 15, min: 5, max: 120, unit: 'giây', label: 'Khoảng cách giữa các lần tra cứu nhanh' },
  TRA_CUU_NHANH_LAN: { value: 4, min: 1, max: 20, unit: 'lần', label: 'Số lần tra cứu nhanh' },
  TRA_CUU_CHAM_GIAY: { value: 120, min: 30, max: 600, unit: 'giây', label: 'Khoảng cách giữa các lần tra cứu chậm' },
  CHU_KY_DOI_SOAT_PHUT: { value: 30, min: 5, max: 1440, unit: 'phút', label: 'Chu kỳ đối soát và gửi lại lệnh hoàn' },
  CUA_SO_DOI_SOAT_GIO: { value: 24, min: 1, max: 168, unit: 'giờ', label: 'Thời gian tiếp tục đối soát đơn đã hết hạn' },
  DOI_SOAT_DAU_PHUT: { value: 2, min: 1, max: 30, unit: 'phút', label: 'Chu kỳ đối soát trong 30 phút đầu sau khi hết hạn giữ ghế' },
  HOAN_TU_DONG_TOI_DA_GIO: { value: 24, min: 1, max: 168, unit: 'giờ', label: 'Hạn tự hoàn tiền trước khi chuyển xử lý thủ công' },
  QUANG_CAO_PHUT: { value: 10, min: 0, max: 60, unit: 'phút', label: 'Thời lượng quảng cáo đầu suất' },
  DON_PHONG_PHUT: { value: 15, min: 0, max: 120, unit: 'phút', label: 'Thời gian dọn phòng giữa hai suất' },
  SOAT_SOM_PHUT: { value: 30, min: 0, max: 240, unit: 'phút', label: 'Cho soát vé trước giờ chiếu' },
  HAN_HUY_VE_PHUT: { value: 45, min: 0, max: 1440, unit: 'phút', label: 'Khách tự hủy vé trước giờ chiếu ít nhất' },
  GIA_TRI_DIEM: { value: 1, min: 1, max: 100000, unit: 'đồng', label: 'Giá trị quy đổi của một điểm' }
};
const current = Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.value]));
const get = (k) => current[k];

// Đưa giá trị đang dùng vào các hằng số của quy trình thanh toán và chương trình thành viên
function apply() {
  const Flow = require('./flow');
  Object.assign(Flow.CONFIG, {
    HOLD_MS: current.GIU_GHE_PHUT * MIN, WEBHOOK_WAIT_MS: current.CHO_WEBHOOK_GIAY * 1000,
    SHORT_POLL_MS: current.TRA_CUU_NHANH_GIAY * 1000, SHORT_POLL_COUNT: current.TRA_CUU_NHANH_LAN,
    FINAL_CHECK_MS: current.TRA_CUU_CHAM_GIAY * 1000, JOB_MS: current.CHU_KY_DOI_SOAT_PHUT * MIN,
    SCAN_WINDOW_MS: current.CUA_SO_DOI_SOAT_GIO * 60 * MIN, REFUND_DEADLINE_MS: current.HOAN_TU_DONG_TOI_DA_GIO * 60 * MIN,
    EARLY_JOB_MS: current.DOI_SOAT_DAU_PHUT * MIN
  });
  Flow.rebuildSchedule();
  Catalog.LOYALTY.POINT_VALUE = current.GIA_TRI_DIEM;
}

function check(values) {
  for (const [k, p] of Object.entries(PARAMS)) {
    const v = values[k];
    if (!Number.isInteger(v) || v < p.min || v > p.max) throw httpError(`${p.label}: nhập số nguyên từ ${p.min} đến ${p.max} ${p.unit}`, 400);
  }
  if (values.CHO_WEBHOOK_GIAY + (values.TRA_CUU_NHANH_LAN - 1) * values.TRA_CUU_NHANH_GIAY >= values.GIU_GHE_PHUT * 60) {
    throw httpError('Thời gian chờ cổng cộng các lần tra cứu nhanh phải ngắn hơn thời gian giữ ghế', 400);
  }
}

let loadedAt = 0, loading = null, ready = false;
async function load() {
  try {
    const [params, first] = await Promise.all([
      Store.find('system_params', {}, { order: null, limit: 100 }), Store.find('combos', {}, { order: 'sort', asc: true, limit: 200 }),
      // Bảng của Đợt 14, cột của Đợt 15: thiếu thì coi như chưa chạy đủ migration
      Store.find('show_cancel_calls', {}, { order: null, limit: 1 }), Store.find('orders', { cancel_reason: 'KHACH_HUY' }, { order: null, limit: 1 })]);
    let combos = first;
    // Chạy thử bằng bộ nhớ trong: nạp combo mặc định vào bảng (web thật đã có từ migration)
    if (!combos.length && !Store.isLive()) {
      for (const [i, [id, c]] of Object.entries(Catalog.COMBOS).entries()) await Store.insert('combos', { id, name: c.name, price: c.price, description: c.desc || null, image: c.img || null, badge: c.badge || null, active: true, sort: i });
      combos = await Store.find('combos', {}, { order: 'sort', asc: true, limit: 200 });
    }
    const next = Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.value]));
    for (const r of params) if (PARAMS[r.id]) next[r.id] = Number(r.value);
    try { check(next); Object.assign(current, next); } catch (e) { console.warn('[settings] bỏ qua tham số sai trong database:', e.message); }
    Catalog.setCombos(combos);
    apply();
    ready = true;
  } catch (e) { console.warn('[settings] dùng giá trị mặc định:', e.message); }
  loadedAt = Date.now();
}
async function ensure({ fresh = false } = {}) {
  if (!fresh && loadedAt && Date.now() - loadedAt < TTL) return;
  if (!loading) loading = load().finally(() => { loading = null; });
  await loading;
}
// Database đã có bảng / cột của Đợt 12 chưa (chưa thì đơn trực tuyến không ghi các cột mới)
const schemaReady = () => !Store.isLive() || ready;

// Giá trị một điểm, đọc thẳng database: lúc đổi 1.000 đ -> 1 đ (migration Đợt 15b) máy chủ có thể còn nhớ giá trị cũ tới 30 giây.
// Không đọc được thì báo lỗi, không đoán: sai giá trị là sai 1.000 lần.
async function pointValue() {
  const row = await Store.one('system_params', { id: 'GIA_TRI_DIEM' });
  current.GIA_TRI_DIEM = Catalog.LOYALTY.POINT_VALUE = row ? Number(row.value) : PARAMS.GIA_TRI_DIEM.value;
  return current.GIA_TRI_DIEM;
}

async function list() {
  await ensure({ fresh: true });
  const rows = Object.fromEntries((await Store.find('system_params', {}, { order: null, limit: 100 })).map(r => [r.id, r]));
  return Object.entries(PARAMS).map(([id, p]) => ({ id, label: p.label, unit: p.unit, min: p.min, max: p.max, default: p.value, value: current[id],
    updated_by: (rows[id] || {}).updated_by || null, updated_at: (rows[id] || {}).updated_at || null }));
}

async function save(values, staff) {
  await ensure({ fresh: true });
  const next = { ...current };
  for (const [k, v] of Object.entries(values || {})) {
    if (!PARAMS[k]) throw httpError('Tham số không tồn tại: ' + k, 400);
    next[k] = v === '' || v == null ? NaN : Number(v);
  }
  check(next);
  const changed = Object.keys(PARAMS).filter(k => next[k] !== current[k]);
  const stamp = { updated_by: staff ? staff.full_name : null, updated_at: new Date().toISOString() };
  for (const id of changed) {
    const row = { value: next[id], ...stamp };
    if (!(await Store.update('system_params', { id }, row)).length) await Store.insert('system_params', { id, ...row });
  }
  await ensure({ fresh: true });
  return { changed: changed.map(id => ({ id, value: next[id] })), params: await list() };
}

module.exports = { PARAMS, get, ensure, list, save, schemaReady, pointValue };
