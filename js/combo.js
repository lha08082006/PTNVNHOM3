// js/combo.js - mã của combo.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Bước chọn bắp nước: gắn với suất chiếu thật (combo.html?showtime=<id>&seats=...). Trang thanh toán chỉ hiện lại món đã chọn.
const params = new URLSearchParams(window.location.search);
const showtimeId = params.get('showtime') || '';
const selectedSeatsStr = params.get('seats') || '';
const typeCounts = Pay.typesFromUrl(); // loại vé chọn ở bước Ghế
let SHOWTIME = null;
let ticketTotal = 0;

const items = {};

// Dựng thẻ combo đang bán (Quản lý sửa trong admin), gọi sau khi Pay.combos() đã nạp xong; số lượng lấy lại từ địa chỉ trang
function renderComboGrid() {
  const chosen = Pay.combosFromUrl();
  for (const k in BetaCatalog.COMBOS) items[k] = { ...BetaCatalog.COMBOS[k], qty: Math.min(BetaCatalog.MAX_COMBO_QTY, chosen[k] || 0) };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  document.getElementById('combo-grid').innerHTML = Object.entries(items).map(([k, c]) => `
        <section class="card combo-card${c.qty ? ' on' : ''}" id="combo-${k}">
          <img class="combo-img" src="${esc(c.img || 'images/combo.webp')}" alt="" loading="lazy">
          <div class="combo-body">
            <h2>${esc(c.name)}${c.badge ? ` <span class="badge badge-format">${esc(c.badge)}</span>` : ''}</h2>
            <p class="m">${esc(c.desc || '')}</p>
            <div class="combo-buy">
              <span class="combo-price">${Pay.vnd(c.price)}</span>
              <div class="combo-qty">
                <button type="button" class="qty-btn" aria-label="Bớt ${esc(c.name)}" data-on-click="updateQty('${k}', -1)">−</button>
                <b id="qty-${k}" aria-live="polite">${c.qty}</b>
                <button type="button" class="qty-btn" aria-label="Thêm ${esc(c.name)}" data-on-click="updateQty('${k}', 1)">+</button>
              </div>
            </div>
          </div>
        </section>`).join('');
}

function updateQty(key, delta) {
  if (!items[key]) return;
  const qty = items[key].qty + delta;
  if (qty < 0 || qty > BetaCatalog.MAX_COMBO_QTY) return;
  items[key].qty = qty;
  document.getElementById('qty-' + key).textContent = qty;
  document.getElementById('combo-' + key).classList.toggle('on', qty > 0);
  recalcTotal();
}

function recalcTotal() {
  const chosen = Object.entries(items).filter(([, c]) => c.qty > 0);
  const combos = Object.fromEntries(chosen.map(([k, c]) => [k, c.qty]));
  const comboTotal = chosen.reduce((sum, [, c]) => sum + c.price * c.qty, 0);
  document.getElementById('order-summary-detail').textContent = chosen.length ? chosen.map(([, c]) => c.qty + ' × ' + c.name).join(', ') : 'Chưa chọn bắp nước';
  document.getElementById('total-amount-display').textContent = Pay.vnd(ticketTotal + comboTotal);
  const url = Pay.flowUrls(SHOWTIME, { seats: selectedSeatsStr, types: typeCounts, combos });
  const next = document.getElementById('btn-next-checkout');
  next.href = url.checkout;
  next.removeAttribute('aria-disabled');
  next.textContent = chosen.length ? 'Tiếp tục' : 'Bỏ qua bắp nước';
  Pay.flowHead({ back: url.seats, steps: [url.booking, url.seats] });
}

(async function init() {
  const [st] = await Promise.all([Pay.getShowtime(showtimeId), Pay.combos()]);
  if (!st || !st.active) { alert('Suất chiếu không tồn tại hoặc đã ngừng bán.'); location.replace('schedule.html'); return; }
  if (!selectedSeatsStr) { location.replace('seats.html?showtime=' + encodeURIComponent(showtimeId)); return; }
  SHOWTIME = st;
  // Tiền vé tính theo giá ghế của suất chiếu, không tin số tiền trên URL
  try {
    const pr = await Pay.pricing();
    ticketTotal = BetaCatalog.quote({ seats: selectedSeatsStr, prices: st.prices, ticket_types: typeCounts, types: (pr && pr.ticket_types) || undefined, layout: st.layout || null }).seat_total;
  } catch (e) {
    alert(e.message);
    location.replace('seats.html?showtime=' + encodeURIComponent(showtimeId));
    return;
  }
  const m = Pay.getMovie(st.movie_key);
  Pay.flowHead({ sub: [m.shortTitle || m.title, st.date_label, st.time].join(' · ') });
  document.getElementById('combo-seat-summary').textContent = 'Ghế ' + selectedSeatsStr.split(/\s*,\s*/).join(', ');
  renderComboGrid();
  recalcTotal();
})();
