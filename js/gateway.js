// js/gateway.js - mã của gateway.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Tầng 1 – trong 10 phút giữ ghế. Đồng hồ và trạng thái lấy từ MÁY CHỦ (trình duyệt không tự quyết):
// chờ Webhook 2 phút -> Short Polling 15 giây/lần -> Final Check 2 phút/lần -> tra cứu chốt lúc 10:00.
const params = new URLSearchParams(window.location.search);
const orderCode = (params.get('order') || '').toUpperCase();
let order = null;
let secondsLeft = 600;
let hasRedirected = false;
let isReportUnlocked = false;
let isReportSubmitted = false;

// Bảng sandbox (mô phỏng ngân hàng) chỉ hiện khi phát triển trên máy hoặc mở với ?sandbox=1
const isDevHost = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
if (!isDevHost && params.get('sandbox') !== '1') {
  const sb = document.getElementById('sandbox-details');
  if (sb) sb.remove();
} else if (!isDevHost) {
  // ?sandbox=1 trên web thật: chỉ giữ bảng khi máy chủ thật sự bật Sandbox (mặc định tắt – các nút sẽ báo 403)
  fetch((window.Pay && Pay.getApiBase ? Pay.getApiBase() : '/api/') + 'health', { cache: 'no-store' })
    .then(r => r.json()).then(h => { if (!h || h.sandbox !== true) { const sb = document.getElementById('sandbox-details'); if (sb) sb.remove(); } })
    .catch(() => { const sb = document.getElementById('sandbox-details'); if (sb) sb.remove(); });
}
if (params.get('sandbox') === '1' || params.get('test') === '1') {
  const sbEl = document.getElementById('sandbox-details');
  if (sbEl) sbEl.open = true;
}

function copyText(btn, str) { Pay.copy(btn, str); }
function copyTransferContent(btn) { Pay.copy(btn, orderCode); }
const fmt = (sec) => String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');

function setRadar(html, bg, color) {
  const radar = document.querySelector('.pulse-radar');
  if (!radar) return;
  if (bg) { radar.style.background = bg; radar.style.color = color; }
  radar.innerHTML = html;
}

function updateQrCode(amount) {
  const qrImg = document.querySelector('.qr-frame img');
  const src = `https://qr.sepay.vn/img?acc=96886693088500&bank=MSB&amount=${amount}&des=${encodeURIComponent(orderCode)}`;
  if (!qrImg || !(amount > 0)) return;
  if (qrImg.getAttribute('src') !== src) {
    qrImg.onload = () => { qrImg.style.visibility = 'visible'; const l = document.getElementById('qr-loading'); if (l) l.remove(); };
    qrImg.onerror = () => { const l = document.getElementById('qr-loading'); if (l) l.textContent = 'Không tải được mã QR. Bạn chuyển khoản thủ công theo thông tin trên trang này.'; };
    qrImg.src = src;
    // Lưu mã QR: SePay trả ảnh dạng tệp tải về khi có download=true; trình duyệt nào không tải thì mở ảnh ở thẻ mới để khách giữ tay và lưu
    const save = document.getElementById('btn-save-qr');
    save.href = src + '&download=true';
    save.download = 'VietQR-' + orderCode + '.png';
    save.removeAttribute('aria-disabled');
  }
}

function go(url, delay = 900) {
  if (hasRedirected) return;
  hasRedirected = true;
  setTimeout(() => { location.href = url; }, delay);
}

// BR-10: nút báo lỗi chỉ mở sau 2 phút (đúng mốc hết thời gian chờ Webhook)
function unlockReportButton() {
  if (isReportUnlocked || isReportSubmitted || hasRedirected) return;
  isReportUnlocked = true;
  document.getElementById('btn-report-error').disabled = false;
  document.getElementById('report-countdown-hint').textContent = 'Gửi báo lỗi để hệ thống kiểm tra lại với ngân hàng ngay.';
}
window.unlockReportButton = unlockReportButton;

async function handleReportError() {
  if (!isReportUnlocked || isReportSubmitted) return;
  isReportSubmitted = true;
  const btn = document.getElementById('btn-report-error'), label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Đang gửi báo lỗi…';
  try {
    const r = await Pay.reportIssue(orderCode);
    const out = document.getElementById('report-error-status');
    out.hidden = false;
    out.innerHTML = `<i class=ph-check aria-hidden=true></i> Đã tạo phiếu hỗ trợ <strong>#${r.ticket_code}</strong> kèm đầy đủ thông tin đơn, bạn không cần cung cấp lại. Đang chuyển sang trang xác minh…`;
    go('verify.html?order=' + encodeURIComponent(orderCode), 1200);
  } catch (e) {
    isReportSubmitted = false;
    btn.disabled = false;
    btn.textContent = label;
    alert('Chưa gửi được báo cáo: ' + e.message + '. Vui lòng thử lại hoặc gửi yêu cầu ở Trung tâm hỗ trợ.');
  }
}
window.handleReportError = handleReportError;

// Cổng ví / thẻ: máy chủ tạo phiên thanh toán và trả địa chỉ trang của cổng
async function loadAltPay() {
  try {
    if (new URLSearchParams(location.search).get('pay') === 'failed') document.getElementById('alt-pay-msg').textContent = 'Giao dịch qua ví / thẻ chưa thành công. Bạn có thể thử lại hoặc chuyển khoản VietQR.';
    const methods = ((await Pay.call('pay?action=methods')).methods || []).filter(m => m.id !== 'VIETQR');
    if (!methods.length) return;
    const box = document.getElementById('alt-pay');
    box.hidden = false;
    document.getElementById('alt-pay-list').innerHTML = methods.map(m => '<button type="button" class="btn btn-outline" data-p="' + m.id + '" style="width: 100%;">' + m.label.replace(/[<>&]/g, '') + '</button>').join('');
    box.querySelectorAll('button[data-p]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      document.getElementById('alt-pay-msg').textContent = '';
      try {
        const r = await Pay.post('pay?action=start', { order_code: orderCode, provider: b.dataset.p });
        location.href = r.pay_url;
      } catch (e) { document.getElementById('alt-pay-msg').textContent = e.message; b.disabled = false; }
    });
  } catch (e) { /* không lấy được danh sách cổng: vẫn thanh toán VietQR bình thường */ }
}

// Đồng hồ ở đầu trang (điện thoại) và cạnh mã QR; thanh thời gian ngắn dần, còn dưới 2 phút thì đổi màu đỏ
function showClock() {
  const box = document.getElementById('gw-time'), all = Math.max(1, order.seconds_since_created + order.seconds_left);
  document.getElementById('gateway-countdown').textContent = fmt(secondsLeft);
  document.getElementById('gw-left').textContent = fmt(secondsLeft);
  box.hidden = order.status !== 'PENDING';
  box.classList.toggle('soon', secondsLeft < 120);
  box.style.setProperty('--left', (secondsLeft / all * 100).toFixed(2) + '%');
}

// Tấm vé: khách biết đang trả tiền cho phim, suất và ghế nào
function showBill(o) {
  const box = document.getElementById('gw-bill');
  if (!box.hidden) return;
  const e = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const m = Pay.movieOf(o), fnb = o.kind === 'FNB';
  const cell = (k, v, cls) => v ? `<div class="${cls}"><dt>${k}</dt><dd>${e(v)}</dd></div>` : '';
  box.innerHTML = `<div class="bill-top"><img src="${e(m.poster)}" alt="" width="132" height="198"><div><h2>${e(m.shortTitle || m.title)} ${Pay.ageBadge(m.age)}</h2>
    <dl class="bill-cells">${fnb ? '' : cell('Giờ chiếu', o.show_time, 'big') + cell('Ngày', o.show_date, 'big') + cell('Ghế', (o.seats || []).join(', '), 'big')}${cell('Rạp', o.cinema, 'wide')}</dl></div></div>
    <div class="bill-end ord-lines">${Pay.orderLines(o)}</div>`;
  box.hidden = false;
  if (!fnb) Pay.backdrop(m.poster);
  else document.querySelector('#gw-time span').textContent = 'Thời gian còn lại';   // đơn bắp nước không giữ ghế
}

function render(o) {
  const alt = document.getElementById('alt-pay');
  if (alt && o && o.status !== 'PENDING') alt.hidden = true;
  order = o;
  if (hasRedirected) return;
  Pay.flowHead({ back: 'order.html?code=' + encodeURIComponent(o.code), sub: 'Đơn ' + o.code });
  document.getElementById('transfer-content').textContent = o.code;
  document.getElementById('note-order-code').textContent = o.code;
  const need = o.status === 'PENDING' ? o.remaining_amount : o.total;
  Pay.setPrice(document.getElementById('payment-total-amount'), need);
  showBill(o);
  updateQrCode(need);
  secondsLeft = o.seconds_left;
  showClock();

  if (o.status === 'PENDING') {
    if (o.paid_amount > 0) {
      setRadar(`<i class=ph-warning aria-hidden=true></i> <span>Đã nhận <strong>${Pay.vnd(o.paid_amount)}</strong>, còn thiếu <strong>${Pay.vnd(o.remaining_amount)}</strong>. Đang chuyển sang trang chuyển bù…</span>`, 'var(--color-warning-soft)', 'var(--color-warning)');
      return go('underpay.html?order=' + o.code, 1200);
    }
    // BR-07: hiển thị trạng thái rà soát ngầm của Tầng 1
    setRadar(`<span class="radar-dot"></span><span><strong>${o.status_label}</strong> · ${o.status_sublabel}</span>`);
    if (o.seconds_since_created >= 120) unlockReportButton();
    return;
  }
  if (o.has_ticket) {
    setRadar(`<i class=ph-check aria-hidden=true></i> <span>${o.status === 'CONFIRMED_LATE' ? 'Đối soát thành công – đã cấp vé bù' : 'Thanh toán thành công – đang xuất vé điện tử'}...</span>`, 'var(--color-success-soft)', 'var(--color-success)');
    return go(Pay.routeFor(o));
  }
  // EXPIRED / CANCELLED / REFUND_REQUESTED / REFUNDED / MANUAL_REVIEW
  setRadar(`<i class=ph-info aria-hidden=true></i> <span>${o.status_label}. Đang chuyển sang trang theo dõi đơn…</span>`, 'var(--beta-blue-soft)', 'var(--beta-navy)');
  go('order.html?code=' + o.code, 1500);
}

// Đồng hồ chạy từng giây ở trình duyệt, được hiệu chỉnh lại theo máy chủ mỗi lần cập nhật
setInterval(() => {
  if (hasRedirected || !order || order.status !== 'PENDING') return;
  secondsLeft = Math.max(0, secondsLeft - 1);
  showClock();
  const sinceStart = order.seconds_since_created + (order.seconds_left - secondsLeft);
  const unlockIn = Math.max(0, 120 - sinceStart);
  if (!isReportUnlocked) {
    document.getElementById('report-unlock-time').textContent = fmt(unlockIn);
    if (unlockIn === 0) unlockReportButton();
  }
}, 1000);

async function triggerSimulation(scenario, extra = {}) {
  const out = document.getElementById('sandbox-result');
  try {
    const r = await Pay.simulate(scenario, orderCode, null, extra);
    out.textContent = '✓ ' + r.description;
    if (r.order) render(r.order);
  } catch (e) {
    out.textContent = '✗ ' + e.message;
  }
}
window.triggerSimulation = triggerSimulation;

if (!orderCode) {
  setRadar('<i class=ph-warning aria-hidden=true></i> <span>Thiếu mã đơn hàng. Vui lòng đặt vé lại từ bước chọn ghế.</span>', 'var(--color-danger-soft)', 'var(--color-danger)');
} else {
  Pay.watch(orderCode, render, 3000);
  loadAltPay();
}
// Nút hủy đơn (data-on-click="cancelThisOrder(this)"): mã đơn lấy từ ?order=
function cancelThisOrder(btn) { Pay.confirmCancel(new URLSearchParams(location.search).get('order'), btn); }
