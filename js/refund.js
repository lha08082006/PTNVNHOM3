// js/refund.js - mã của refund.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// RefundForm (BR-06): chỉ dùng khi đơn ở trạng thái "Chờ xử lý thủ công".
const urlParams = new URLSearchParams(window.location.search);
const orderCode = (urlParams.get('order') || urlParams.get('code') || '').toUpperCase();
if (!orderCode) Pay.missingOrder();
const MAX_BYTES = 5 * 1024 * 1024;
const trackUrl = 'order.html?code=' + encodeURIComponent(orderCode);
let currentRefund = null;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

if (orderCode) {
  document.getElementById('btn-back-order').href = trackUrl;
  document.getElementById('btn-refund-bot').href = 'betabot.html?order=' + encodeURIComponent(orderCode);
  document.getElementById('refund-order-code').textContent = orderCode;
}

// Thay biểu mẫu bằng một thẻ thông báo: đơn không cần khai, đã khai rồi, hoặc vừa gửi xong
function showNote(title, text, extra = '') {
  document.getElementById('refund-form-grid').hidden = true;
  document.getElementById('refund-lead').hidden = true;
  const box = document.getElementById('refund-note');
  box.innerHTML = `<h2>${title}</h2><p class="m">${text}</p>${extra}<p class="rf-acts"><a class="btn btn-secondary" href="${trackUrl}">Xem đơn hàng</a><a class="btn btn-outline" href="home.html">Về trang chủ</a></p>`;
  box.hidden = false;
}

// Đợt 16: danh sách ngân hàng dùng chung (banks.js) và điền sẵn tài khoản khách đã lưu trong trang Tài khoản
const bankSelect = document.getElementById('bank-select');
const inForm = new Set(bankSelect ? [...bankSelect.options].map(o => o.value) : []);
if (bankSelect) bankSelect.append(...BETA_BANKS.filter(b => !inForm.has(b)).map(b => new Option(b, b)));
async function fillSavedAccount() {
  const saved = await BetaAuth.call('bank').then(r => r.account, () => null);
  const note = document.getElementById('saved-bank-note');
  note.hidden = false;
  if (!saved) return;
  bankSelect.value = saved.bank_name;
  document.getElementById('acc-number').value = saved.acc_number;
  document.getElementById('acc-name').value = saved.acc_name;
  note.textContent = 'Đã điền sẵn tài khoản bạn lưu. Bạn kiểm tra lại trước khi gửi.';
}

async function load() {
  if (!orderCode) return;
  // Chỉ chủ đơn mới khai được tài khoản nhận hoàn tiền
  if (window.BetaAuth) await BetaAuth.requireLogin();
  try {
    const o = await Pay.call('refund?order_code=' + encodeURIComponent(orderCode));
    const m = Pay.getMovie(o.movie_key);
    document.getElementById('refund-movie-title').textContent = m.shortTitle || m.title;
    const rf = (o.refunds || []).find(r => r.needs_form) || o.refund;
    currentRefund = rf;
    document.getElementById('refund-amount-display').textContent = Pay.vnd(rf ? rf.amount : o.paid_amount);
    if (rf) document.getElementById('refund-lead-amount').innerHTML = `Số tiền: <b>${Pay.vnd(rf.amount)}</b>.`;
    document.getElementById('refund-tx-time').textContent = o.paid_at ? Pay.fmtTime(o.paid_at) : '—';
    document.getElementById('refund-reason-text').textContent = rf ? rf.reason_label : o.status_label;
    if (rf && rf.cs_note) document.getElementById('refund-why-manual').textContent = 'CSKH yêu cầu cập nhật: ' + rf.cs_note;
    document.getElementById('refund-tx-ref').textContent = rf && rf.tx_refs ? rf.tx_refs.replace(/\+/g, ', ') : '—';
    if (!rf || !rf.needs_form) {
      if (rf && rf.form_submitted) return showNote('Beta Cinemas đã nhận thông tin của bạn', 'CSKH đang đối chiếu và sẽ chuyển Kế toán hoàn tiền.' + (rf.payout_account ? ' Tài khoản nhận: ' + rf.payout_account.acc_masked + '.' : ''));
      if (rf && rf.counter_method) return showNote('Nhận lại tiền tại quầy vé', 'Vé mua tại quầy được hoàn tại quầy. Bạn mang vé hoặc mã đơn đến quầy vé của rạp.');
      if (rf) return showNote('Bạn không cần khai gì thêm', 'Khoản hoàn của đơn này đang được xử lý hoặc đã xong. Xem trạng thái ở trang đơn hàng.');
      return showNote('Đơn này không có khoản tiền nào cần hoàn', 'Nếu bạn đã chuyển tiền mà chưa có vé, hãy báo lỗi ở trang đơn hàng.');
    }
    await fillSavedAccount();
  } catch (e) {
    showNote('Chưa tải được thông tin đơn', esc(e.message));
  }
}

// Kiểm tra JPG/PNG <= 5MB (NFR-12), rồi nén về JPEG <= 1600px để tải lên nhanh trên điện thoại
function readReceipt(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('Vui lòng chọn ảnh biên lai chuyển khoản'));
    if (!['image/jpeg', 'image/png'].includes(file.type)) return reject(new Error('Ảnh biên lai phải là JPG hoặc PNG'));
    if (file.size > MAX_BYTES) return reject(new Error('Ảnh biên lai vượt quá 5 MB'));
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Không đọc được ảnh – tệp có thể bị hỏng')); };
    img.src = url;
  });
}

async function handleRefundSubmit(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]'), msg = document.getElementById('refund-msg'), label = btn.textContent;
  const bank = bankSelect.value;
  const acc = document.getElementById('acc-number').value.replace(/\s+/g, '');
  const owner = document.getElementById('acc-name').value.trim();
  msg.textContent = '';
  if (!/^\d{6,20}$/.test(acc)) { msg.textContent = 'Số tài khoản chỉ gồm 6 đến 20 chữ số.'; document.getElementById('acc-number').focus(); return; }
  btn.disabled = true;
  btn.textContent = 'Đang gửi…';
  try {
    const receipt = await readReceipt(document.getElementById('bill-img').files[0]);
    const res = await Pay.submitRefund({ order_code: orderCode, bank_name: bank, acc_number: acc, acc_name: owner, receipt });
    const row = (k, v) => `<div class="pay-row"><dt>${k}</dt><dd data-no-i18n>${esc(v)}</dd></div>`;
    showNote('Đã gửi thông tin nhận tiền', 'CSKH đối chiếu biên lai, sau đó Kế toán chuyển khoản cho bạn. Tiền thường về trong 3 đến 7 ngày làm việc.',
      `<dl style="width: 100%; max-width: 460px;">${row('Mã hồ sơ', res.refund_code)}${currentRefund ? row('Số tiền', Pay.vnd(currentRefund.amount)) : ''}${row('Ngân hàng', bank)}${row('Số tài khoản', acc)}${row('Chủ tài khoản', owner.toUpperCase())}</dl>`);
    window.scrollTo(0, 0);
  } catch (err) {
    msg.textContent = err.message;
    btn.disabled = false;
    btn.textContent = label;
  }
}
window.handleRefundSubmit = handleRefundSubmit;

load();
