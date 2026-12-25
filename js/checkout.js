// js/checkout.js - mã của checkout.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Giá combo / ghế / voucher lấy từ catalog.js – cùng nguồn với máy chủ khi tạo đơn.
// Bắp nước chọn ở bước trước (combo.html) hoặc thêm ở mục gợi ý của trang này; số lượng nằm trong địa chỉ trang.
const COMBOS = {};
let voucherCode = null;
let SHOWTIME = null; // suất chiếu thật (database)
let TYPES = null;    // bảng loại vé đang áp dụng
const typeCounts = Pay.typesFromUrl();
let seatLabel = '';

let baseSeatPrice = 0;
let discountAmount = 0;
let VOUCHER_DEF = null; // voucher đã kiểm tra trên máy chủ (gồm điều kiện)
let POINTS_HAVE = 0, pointsUsed = 0; // Beta Club
let selectedSeatsStr = '';

// Đọc query parameters
function parseParams() {
  const p = new URLSearchParams(window.location.search);
  if (p.get('seats')) selectedSeatsStr = p.get('seats');
  try {
    const q = BetaCatalog.quote({ seats: selectedSeatsStr, prices: SHOWTIME.prices, ticket_types: typeCounts, types: TYPES || undefined, layout: SHOWTIME.layout || null });
    baseSeatPrice = q.seat_total;
    const T = TYPES || BetaCatalog.TICKET_TYPES;
    const groups = {};
    q.seats.forEach(s => { const k = s.ticket_type === 'COUPLE' ? 'Ghế đôi' : (T[s.ticket_type] || {}).label || s.ticket_type; (groups[k] = groups[k] || []).push(s.id); });
    seatLabel = Object.entries(groups).map(([k, ids]) => k + ': ' + ids.join(', ')).join(' · ');
  } catch (e) {
    alert('Vui lòng chọn ghế trước khi thanh toán.');
    location.replace('seats.html?' + p.toString());
    return;
  }

  // Bắp nước chọn ở bước trước: chỉ nhận món đang bán
  const chosen = Pay.combosFromUrl();
  for (const k in BetaCatalog.COMBOS) COMBOS[k] = { ...BetaCatalog.COMBOS[k], qty: Math.min(BetaCatalog.MAX_COMBO_QTY, chosen[k] || 0) };

  const movie = Pay.getMovie(SHOWTIME.movie_key);
  document.getElementById('summary-movie-title').textContent = movie.shortTitle || movie.title;
  Pay.setAge(document.getElementById('summary-movie-age'), movie.age);
  if (movie.age && movie.age !== 'P') document.getElementById('terms-age-label').textContent = ' (' + movie.age + ')';
  document.getElementById('summary-movie-poster').src = movie.poster;
  Pay.backdrop(movie.poster);
  document.getElementById('summary-cinema-hall').textContent = [SHOWTIME.cinema, SHOWTIME.room].filter(Boolean).join(' · ');
  document.getElementById('summary-time').textContent = SHOWTIME.time;
  document.getElementById('summary-date').textContent = SHOWTIME.date_label;
  document.getElementById('summary-seats').textContent = selectedSeatsStr.split(',').map(s => s.trim()).filter(Boolean).join(', ');
  document.getElementById('summary-format').textContent = SHOWTIME.format || '2D';
  document.getElementById('summary-cells').hidden = false;

  // Ghế
  document.getElementById('summary-seat-label').textContent = seatLabel;
  document.getElementById('summary-seat-amount').textContent = Pay.vnd(baseSeatPrice);

  pickMore();
  syncLinks();
  calcTotal();
}

// Các bước đã qua, nút sửa bắp nước và địa chỉ trang giữ đúng ghế, loại vé, món đang chọn
function syncLinks() {
  const qty = Object.fromEntries(Object.entries(COMBOS).filter(([, c]) => c.qty).map(([k, c]) => [k, c.qty]));
  const url = Pay.flowUrls(SHOWTIME, { seats: selectedSeatsStr, types: typeCounts, combos: qty });
  Pay.flowHead({ back: url.combo, steps: [url.booking, url.seats, url.combo] });
  document.getElementById('btn-edit-combos').href = url.combo;
  history.replaceState(null, '', url.checkout);
}

// Gợi ý hai món đang bán mà khách chưa chọn, hợp với số người xem; Quản lý đổi thực đơn thì lấy món đang bán khác
let MORE = [];
function pickMore() {
  const people = selectedSeatsStr.split(',').filter(Boolean).reduce((n, id) => n + (id.includes('-') ? 2 : 1), 0);
  const fit = { 1: ['solo', 'sausage'], 2: ['couple', 'sausage'], 3: ['party', 'couple'] }[people] || ['family', 'party'];
  MORE = [...new Set([...fit, ...Object.keys(COMBOS)])].filter(k => COMBOS[k] && !COMBOS[k].qty).slice(0, 4);
  renderMore();
}
function renderMore(focus) {
  const e = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  document.getElementById('more-combos').hidden = !MORE.length;
  document.getElementById('more-list').innerHTML = MORE.map(k => {
    const c = COMBOS[k], name = e(c.name), act = (d) => `data-on-click="addCombo('${e(k)}', ${d})"`;
    return `<li data-k="${e(k)}"><img src="${e(c.img)}" alt="" width="92" height="92" data-fallback="images/combos/combo-solo.webp"><div><b>${name}</b><span class="m">${e(c.desc || '')}</span>
      <div class="co-buy"><strong>${Pay.vnd(c.price)}</strong>${c.qty
    ? `<span class="qty" role="group" aria-label="Số lượng ${name}"><button type="button" class="qty-btn" aria-label="Bớt ${name}" ${act(-1)}>−</button><b aria-live="polite">${c.qty}</b><button type="button" class="qty-btn" aria-label="Thêm ${name}" ${act(1)}>+</button></span>`
    : `<button type="button" class="btn" aria-label="Thêm ${name}" ${act(1)}>Thêm</button>`}</div></div></li>`;
  }).join('');
  if (focus) { const b = document.querySelector(`#more-list li[data-k="${focus}"] button:last-of-type`); if (b) b.focus({ preventScroll: true }); }
}
function addCombo(k, d) {
  if (!COMBOS[k]) return;
  COMBOS[k].qty = Math.max(0, Math.min(BetaCatalog.MAX_COMBO_QTY, COMBOS[k].qty + d));
  renderMore(k);
  syncLinks();
  calcTotal();
}

// Áp dụng voucher
async function applyVoucher() {
  const code = document.getElementById('voucher-input').value.trim().toUpperCase();
  const msgEl = document.getElementById('voucher-msg');
  if (!code) {
    msgEl.textContent = 'Vui lòng nhập mã giảm giá!';
    msgEl.style.color = 'var(--color-danger)';
    return;
  }
  try {
    const v = (await Pay.catalog('voucher', { code })).voucher;
    voucherCode = v.code;
    VOUCHER_DEF = v;
    msgEl.textContent = '✓ Áp dụng thành công mã ' + v.code + (v.label ? ': ' + v.label : '') + '!';
    msgEl.style.color = 'var(--color-success)';
  } catch (e) {
    voucherCode = null;
    VOUCHER_DEF = null;
    discountAmount = 0;
    msgEl.textContent = e.message || 'Mã giảm giá không hợp lệ hoặc đã hết lượt dùng.';
    msgEl.style.color = 'var(--color-danger)';
  }
  calcTotal();
}

// Tính toán tổng đơn hàng
function calcTotal() {
  let comboTotal = 0;
  const combosBox = document.getElementById('summary-combos-box');
  combosBox.innerHTML = '';

  for (const k in COMBOS) {
    if (!COMBOS[k].qty) continue;
    const itemTotal = COMBOS[k].qty * COMBOS[k].price;
    comboTotal += itemTotal;
    const row = document.createElement('p');
    row.className = 'ln';
    row.innerHTML = '<span class="m"></span><span></span>';
    row.firstChild.textContent = COMBOS[k].qty + ' × ' + COMBOS[k].name;
    row.lastChild.textContent = Pay.vnd(itemTotal);
    combosBox.appendChild(row);
  }

  // Voucher có điều kiện (đơn tối thiểu, kèm combo, thứ trong tuần, giảm %) – cùng công thức máy chủ
  discountAmount = 0;
  if (VOUCHER_DEF) {
    const msgEl = document.getElementById('voucher-msg');
    try {
      const dow = SHOWTIME ? new Date(new Date(SHOWTIME.starts_at).getTime() + 7 * 3600e3).getUTCDay() : null;
      discountAmount = BetaCatalog.voucherDiscount(VOUCHER_DEF.code, VOUCHER_DEF, { base: baseSeatPrice + comboTotal, combo_total: comboTotal, seat_count: selectedSeatsStr.split(',').filter(Boolean).length, show_dow: dow });
      msgEl.textContent = '✓ Áp dụng mã ' + VOUCHER_DEF.code + ': giảm ' + Pay.vnd(discountAmount) + (VOUCHER_DEF.label ? ' (' + VOUCHER_DEF.label + ')' : '') + '.';
      msgEl.style.color = 'var(--color-success)';
    } catch (e) {
      msgEl.textContent = e.message;
      msgEl.style.color = 'var(--color-danger)';
    }
  }
  document.getElementById('summary-discount-row').hidden = !discountAmount;
  document.getElementById('summary-discount-amount').textContent = '-' + Pay.vnd(discountAmount);
  voucherCode = discountAmount ? (VOUCHER_DEF && VOUCHER_DEF.code) : null;
  // Điểm Beta Club: tối đa 50% giá trị đơn sau voucher và không quá số điểm đang có (máy chủ kiểm tra lại)
  const afterVoucher = Math.max(0, baseSeatPrice + comboTotal - discountAmount);
  pointsUsed = 0;
  if (POINTS_HAVE > 0) {
    const cap = Math.min(POINTS_HAVE, BetaCatalog.maxPointsFor(afterVoucher));
    const inp = document.getElementById('points-input');
    inp.max = cap;
    document.getElementById('points-hint').textContent = 'Tối đa ' + cap.toLocaleString('vi-VN') + ' điểm cho đơn này';
    if (document.getElementById('points-use').checked) {
      let n = Math.floor(Number(inp.value) || 0);
      if (!n) n = cap;
      n = Math.max(0, Math.min(cap, n));
      inp.value = n;
      pointsUsed = n;
    }
  }
  document.getElementById('summary-points-row').hidden = !pointsUsed;
  document.getElementById('summary-points-amount').textContent = '-' + Pay.vnd(pointsUsed * BetaCatalog.LOYALTY.POINT_VALUE) + ' (' + pointsUsed.toLocaleString('vi-VN') + ' điểm)';
  const finalTotal = Math.max(0, afterVoucher - pointsUsed * BetaCatalog.LOYALTY.POINT_VALUE);
  Pay.setPrice(document.getElementById('summary-total-amount'), finalTotal);
  return finalTotal;
}

// Xử lý nút Thanh toán ngay
async function doCheckout() {
  const terms = document.getElementById('terms-checkbox'), termsMsg = document.getElementById('terms-msg');
  termsMsg.textContent = terms.checked ? '' : 'Vui lòng tích ô đồng ý trước khi thanh toán.';
  if (!terms.checked) { terms.focus(); return; }

  const finalTotal = calcTotal();
  const seatArray = selectedSeatsStr.split(',').map(s => s.trim()).filter(Boolean);
  const combosPayload = {};
  for (let k in COMBOS) {
    if (COMBOS[k].qty > 0) combosPayload[k] = COMBOS[k].qty;
  }

  // Lấy nút theo id (an toàn hơn querySelector với onclick attribute)
  const btn = document.getElementById('btn-submit-pay');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Đang tạo đơn…';
  }

  // Hàm reset nút nếu có lỗi và không redirect được
  const resetBtn = () => {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Thanh toán';
    }
  };

  try {
    // Máy chủ tạo đơn PENDING và khóa ghế nguyên tử 10 phút (Tầng 1 bắt đầu từ đây)
    await Pay.createOrderAndGo({
      showtime_id: SHOWTIME.id,
      seats: seatArray,
      combos: combosPayload,
      ticket_types: typeCounts,
      voucher: voucherCode,
      points: pointsUsed,
      total: finalTotal
    });
  } catch (err) {
    console.error('[Checkout] Không tạo được đơn:', err);
    if (err.status === 401) {
      location.href = BetaAuth.loginUrl();
      return;
    }
    if (err.data && err.data.need_phone) {
      alert(err.message);
      location.href = 'account.html';
      return;
    }
    if (err.status === 409 && /Giá đơn hàng/.test(err.message)) {
      alert(err.message);
      resetBtn();
      return;
    }
    if (err.status === 409) {
      alert(err.message + ' Bạn sẽ được đưa về sơ đồ ghế để chọn lại.');
      location.href = Pay.flowUrls(SHOWTIME, { types: typeCounts, combos: combosPayload }).seats;
      return;
    }
    alert('Không tạo được đơn hàng (' + err.message + '). Bạn chưa bị trừ tiền – vui lòng thử lại.');
    resetBtn();
  }
}


document.getElementById('terms-checkbox').addEventListener('change', (e) => { if (e.target.checked) document.getElementById('terms-msg').textContent = ''; });

(async function init() {
  // Đặt vé cần tài khoản thành viên: đơn và e-ticket gắn với hồ sơ thật
  if (window.BetaAuth) await BetaAuth.requireLogin();
  SHOWTIME = await Pay.requireShowtime(new URLSearchParams(location.search).get('showtime'));
  if (!SHOWTIME) return;
  const [pr] = await Promise.all([Pay.pricing(), Pay.combos()]);
  document.getElementById('points-rate').textContent = Pay.vnd(BetaCatalog.LOYALTY.POINT_VALUE);
  if (pr && pr.ticket_types) TYPES = pr.ticket_types;
  parseParams();
  // Số điểm Beta Club hiện có
  try {
    const p = await Pay.call('member?action=points');
    POINTS_HAVE = p.balance || 0;
    if (POINTS_HAVE > 0) {
      document.getElementById('points-have').textContent = POINTS_HAVE.toLocaleString('vi-VN');
      document.getElementById('points-box').hidden = false;
      calcTotal();
    }
  } catch (e) { /* chưa có điểm hoặc lỗi mạng: bỏ qua, vẫn thanh toán bình thường */ }
})();
