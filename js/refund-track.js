// js/refund-track.js - mã của refund-track.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Tiến trình hoàn tiền nay hiển thị ở trang Theo dõi đơn hàng (order.html), thanh 4 mốc theo dữ liệu thật.
// Trang này chỉ chuyển hướng để các liên kết cũ vẫn dùng được.
(async () => {
  const p = new URLSearchParams(location.search);
  const order = (p.get('order') || '').toUpperCase();
  const code = p.get('code') || '';
  try {
    const o = code ? await Pay.getRefunds({ code }) : order ? await Pay.getRefunds({ order_code: order }) : null;
    if (o && o.code) return location.replace('order.html?code=' + encodeURIComponent(o.code));
  } catch (e) {}
  location.replace(order ? 'order.html?code=' + encodeURIComponent(order) : 'account.html');
})();
