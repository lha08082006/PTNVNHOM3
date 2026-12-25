// js/overpay.js - mã của overpay.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Chuyển thừa: vé vẫn được xuất, phần thừa được hoàn. Khách chỉ phải điền biểu mẫu khi chuyển khoản VietQR
// mà chưa lưu tài khoản nhận hoàn tiền.
const orderCode = (new URLSearchParams(window.location.search).get('order') || '').toUpperCase();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const acc = (a) => (a ? esc(a.bank_name + ' ' + a.acc_masked) : '');
// Câu nói về khoản hoàn: đã chi, chờ khách khai tài khoản, nhân viên đang chuyển, hoặc cổng đang tự hoàn
function refundText(r) {
  if (r.status === 'DONE') return `<h2>Đã hoàn phần chuyển thừa</h2><p class="m">Tiền thường về tài khoản sau 3 đến 7 ngày làm việc, tùy ngân hàng.</p>${r.source_account ? `<p class="m"><span>Tài khoản nhận:</span> <b data-no-i18n>${acc(r.source_account)}</b></p>` : ''}`;
  if (r.needs_form) return `<h2>Cho Beta Cinemas biết tài khoản nhận tiền</h2><p class="m">Ngân hàng không gửi kèm số tài khoản của bạn, nên bạn cần khai tài khoản để nhận lại phần thừa.</p><a class="btn btn-secondary" href="refund.html?order=${encodeURIComponent(orderCode)}">Khai tài khoản nhận tiền</a>`;
  if (r.is_manual) return `<h2>Nhân viên đang chuyển khoản cho bạn</h2><p class="m">Tiền về trong 3 đến 7 ngày làm việc. Bạn không cần làm gì thêm.</p>${r.payout_account ? `<p class="m"><span>Tài khoản nhận:</span> <b data-no-i18n>${acc(r.payout_account)}</b></p>` : ''}`;
  return '<h2>Đang hoàn phần chuyển thừa</h2><p class="m">Tiền được hoàn về nguồn bạn đã dùng để thanh toán. Bạn không cần làm gì thêm.</p>';
}

function render(o) {
  if (!o) return;
  const ex = (o.refunds || []).find((r) => r.reason === 'EXCESS');
  const code = encodeURIComponent(o.code);
  Pay.flowHead({ title: ex ? 'Đã xuất vé' : 'Đơn hàng', back: 'order.html?code=' + code, sub: 'Đơn ' + o.code });
  $('over-title').textContent = ex ? 'Vé của bạn đã sẵn sàng' : 'Đơn này không có khoản chuyển thừa';
  $('over-lead').textContent = ex ? 'Bạn chuyển nhiều hơn giá trị đơn. Beta Cinemas hoàn lại toàn bộ phần thừa.' : '';
  $('over-money').hidden = !ex;
  $('over-refund').hidden = !ex;
  const go = $('btn-view-ticket');
  go.href = o.has_ticket ? 'ticket.html?order=' + code : Pay.routeFor(o);
  go.textContent = o.has_ticket ? 'Xem vé' : 'Xem đơn hàng';
  Pay.orderCard($('order-card'), o);
  if (!ex) return;
  $('overpay-paid-amount').textContent = Pay.vnd(o.paid_amount);
  $('overpay-total-amount').textContent = Pay.vnd(o.total);
  $('overpay-excess-amount').textContent = Pay.vnd(ex.amount);
  const html = refundText(ex) + `<a class="link" href="order.html?code=${code}">Theo dõi khoản hoàn</a>`;
  if ($('over-refund').dataset.html !== html) { $('over-refund').innerHTML = html; $('over-refund').dataset.html = html; }
}
Pay.openOrder(orderCode, render, 10000);
