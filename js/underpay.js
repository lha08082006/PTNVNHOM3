// js/underpay.js - mã của underpay.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Khách chuyển thiếu: hiện đúng số còn thiếu do MÁY CHỦ trả về, chuyển nốt trong giờ giữ ghế thì tự mở vé.
const params = new URLSearchParams(window.location.search);
const orderCode = (params.get('order') || '').toUpperCase();
const $ = (id) => document.getElementById(id);
let remaining = 0, secondsLeft = 0, leaving = false;

function copyOrderCode(btn) { Pay.copy(btn, orderCode); }
function copyRemainAmount(btn) { Pay.copy(btn, String(remaining)); }

const showClock = () => {
  $('underpay-countdown').textContent = String(Math.floor(secondsLeft / 60)).padStart(2, '0') + ':' + String(secondsLeft % 60).padStart(2, '0');
};

function showQr(amount) {
  const img = $('underpay-qr-img');
  const src = `https://qr.sepay.vn/img?acc=96886693088500&bank=MSB&amount=${amount}&des=${encodeURIComponent(orderCode)}`;
  if (!(amount > 0) || img.getAttribute('src') === src) return;
  img.onload = () => { img.style.visibility = 'visible'; const l = $('qr-loading'); if (l) l.remove(); };
  img.onerror = () => { const l = $('qr-loading'); if (l) l.textContent = 'Không tải được mã QR. Bạn chuyển khoản thủ công theo thông tin trên trang này.'; };
  img.src = src;
  const save = $('btn-save-qr');
  save.href = src + '&download=true';
  save.download = 'VietQR-' + orderCode + '.png';
  save.removeAttribute('aria-disabled');
}

function onUpdate(o) {
  if (!o || leaving) return;
  // Đã đủ tiền -> vé; hết giờ khi chưa đủ -> trang đơn hàng; chưa nhận đồng nào -> trang mã VietQR
  if (o.status !== 'PENDING' || !(o.paid_amount > 0)) { leaving = true; location.replace(Pay.routeFor(o)); return; }
  remaining = o.remaining_amount;
  secondsLeft = o.seconds_left;
  Pay.flowHead({ back: 'order.html?code=' + encodeURIComponent(o.code), sub: 'Đơn ' + o.code });
  $('copy-transfer-content').textContent = o.code;
  $('underpay-paid-amount').textContent = Pay.vnd(o.paid_amount);
  $('underpay-total-amount').textContent = Pay.vnd(o.total);
  $('underpay-remaining-amount').textContent = Pay.vnd(remaining);
  $('copy-remain-amount').textContent = Pay.vnd(remaining);
  $('underpay-bar').style.setProperty('--paid', Math.min(100, Math.round(o.paid_amount / o.total * 100)) + '%');
  const status = '<span class="radar-dot"></span> <span>Ghế vẫn được giữ cho bạn. Đang chờ ngân hàng báo phần còn thiếu.</span>';
  if ($('underpay-status').dataset.on !== '1') { $('underpay-status').innerHTML = status; $('underpay-status').dataset.on = '1'; }
  Pay.orderCard($('order-card'), o);
  showClock();
  showQr(remaining);
}
Pay.openOrder(orderCode, onUpdate, 3000);

setInterval(() => { if (secondsLeft > 0 && !leaving && $('underpay-countdown')) { secondsLeft--; showClock(); } }, 1000);

async function checkUnderpayStatus() {
  const btn = $('btn-check'), out = $('underpay-check');
  btn.disabled = true;
  const o = await Pay.getOrder(orderCode);
  btn.disabled = false;
  onUpdate(o);
  if (leaving) return;
  out.hidden = false;
  out.textContent = o ? 'Ngân hàng chưa báo thêm khoản nào. Bạn chờ một, hai phút rồi thử lại.' : 'Chưa kết nối được máy chủ. Bạn kiểm tra mạng rồi thử lại.';
}

// Bảng giả lập chỉ hiện khi phát triển trên máy hoặc mở với ?sandbox=1 (giống gateway.html)
if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && params.get('sandbox') !== '1') {
  document.querySelectorAll('.sandbox-box').forEach((el) => el.remove());
}
async function demoPayRemaining() {
  try { onUpdate((await Pay.simulate('TOPUP', orderCode)).order); } catch (e) { alert(e.message); }
}
async function demoExpireOrder() {
  try { onUpdate((await Pay.simulate('SHIFT', orderCode, null, { minutes: Math.ceil(secondsLeft / 60) + 1 })).order); } catch (e) { alert(e.message); }
}

// Nút Sao chép trong bảng chuyển khoản thủ công (data-on-click)
function copyText(btn, str) { Pay.copy(btn, str); }
