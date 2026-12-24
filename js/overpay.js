// js/overpay.js - mã của overpay.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Chuyển thừa: vé vẫn được xuất, phần thừa được TỰ ĐỘNG hoàn về tài khoản đã chuyển (Refund API).
// Khách chỉ phải điền biểu mẫu khi hệ thống không tự hoàn được (chuyển khoản VietQR và chưa lưu tài khoản nhận hoàn).
const params = new URLSearchParams(window.location.search);
const orderCode = (params.get('order') || '').toUpperCase();
// Đợt 10: mở trang mà không có mã đơn -> không hiện số liệu mẫu, hướng khách đi tra cứu
function showMissingOrder() {
  const main = document.querySelector('main') || document.body;
  main.innerHTML = '<section style="max-width: 520px; margin: 40px auto; padding: 28px 22px; background: var(--white); border: 1px solid var(--slate-200); border-radius: var(--radius-md); text-align: center;">' +
    '<h1 style="font-size: var(--fs-xl); color: var(--beta-navy); margin: 0 0 8px;">Thiếu mã đơn hàng</h1>' +
    '<p style="color: var(--slate-600); margin: 0 0 18px; line-height: 1.6;">Trang này mở từ một đơn hàng cụ thể. Nhập mã đơn (BC…) để tra cứu, hoặc xem lịch sử đặt vé trong tài khoản.</p>' +
    '<div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;"><a class="btn btn-primary" href="order.html">Tra cứu đơn hàng</a><a class="btn btn-outline" href="account.html">Tài khoản của tôi</a></div></section>';
}
// Chạy sau khi các đoạn mã còn lại của trang đã gắn sự kiện xong (chúng tìm phần tử trong <main>)
if (!orderCode) document.addEventListener('DOMContentLoaded', showMissingOrder);
const trackUrl = 'order.html?code=' + encodeURIComponent(orderCode);
const ticketBtn = document.getElementById('btn-view-ticket');
if (ticketBtn) ticketBtn.href = 'ticket.html?order=' + encodeURIComponent(orderCode);

const form = document.getElementById('overpay-refund-form');
const box = document.createElement('div');
box.id = 'overpay-auto-refund';
box.style.cssText = 'padding: 14px 16px; border-radius: var(--radius-md); background: var(--beta-blue-soft); border: 1px solid var(--beta-blue-line); color: var(--beta-navy); font-size: var(--fs-sm); line-height: 1.6;';
box.textContent = 'Đang tải trạng thái hoàn tiền thừa...';
if (form) { form.style.display = 'none'; form.parentNode.insertBefore(box, form); }

function renderOverpayData(ord) {
  if (!ord) return;
  const ex = (ord.refunds || []).find(r => r.reason === 'EXCESS');
  const excess = ex ? ex.amount : ord.excess_amount;
  Pay.showOrderCinema(ord.cinema);
  document.getElementById('overpay-order-code').textContent = ord.code;
  document.getElementById('overpay-paid-amount').textContent = Pay.vnd(ord.paid_amount);
  document.getElementById('overpay-total-amount').textContent = Pay.vnd(ord.total);
  document.getElementById('overpay-excess-amount').textContent = Pay.vnd(excess);
  if (Pay.renderInvoice) Pay.renderInvoice(ord);

  if (!ex) { box.textContent = 'Chưa ghi nhận khoản chuyển thừa cho đơn này.'; return; }
  const done = ex.status === 'DONE';
  box.innerHTML = done
    ? `<i class=ph-check-circle aria-hidden=true></i> <strong>Đã gửi lệnh hoàn ${Pay.vnd(ex.amount)} tiền thừa</strong> về ${ex.source_account ? (ex.source_account.bank_name + ' ' + ex.source_account.acc_masked) : 'tài khoản đã chuyển'} (mã ${ex.refund_ref || ex.code}). Tiền về tùy ngân hàng, thường 3–7 ngày làm việc.`
    : ex.needs_form
      ? `<i class=ph-warning aria-hidden=true></i> Beta Cinemas hoàn ${Pay.vnd(ex.amount)} tiền thừa bằng chuyển khoản. <a href="refund.html?order=${encodeURIComponent(ord.code)}" style="font-weight: 800;">Điền biểu mẫu nhận hoàn tiền →</a>`
      : ex.is_manual
      ? `<i class=ph-check-circle aria-hidden=true></i> Nhân viên đang chuyển khoản hoàn ${Pay.vnd(ex.amount)} tiền thừa${ex.payout_account ? ' vào ' + ex.payout_account.bank_name + ' ' + ex.payout_account.acc_masked : ''} (3–7 ngày làm việc). Bạn không cần làm gì thêm.`
      : `<i class=ph-arrows-clockwise aria-hidden=true></i> Hệ thống đang <strong>tự động hoàn ${Pay.vnd(ex.amount)}</strong> về nguồn bạn đã dùng để thanh toán. Bạn không cần điền thông tin.`;
  box.innerHTML += ` <a href="${trackUrl}" style="font-weight: 700;">Theo dõi chi tiết →</a>`;
}

if (orderCode) Pay.watch(orderCode, renderOverpayData, 10000);
