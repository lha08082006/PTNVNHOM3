// js/invoice.js - mã của invoice.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Tải PDF: dùng hộp thoại in của trình duyệt ("Lưu dưới dạng PDF"); tên file mặc định = mã đơn
function downloadInvoicePdf() {
  const code = (new URLSearchParams(location.search).get('order') || new URLSearchParams(location.search).get('code') || '').replace(/[^\w-]/g, '');
  const oldTitle = document.title;
  document.title = 'hoa-don-beta-' + (code || 've');
  if (!sessionStorage.getItem('pdf_hint_shown')) {
    try { sessionStorage.setItem('pdf_hint_shown', '1'); } catch (e) {}
    alert('Trong hộp thoại in, chọn máy in "Lưu dưới dạng PDF" (Save as PDF) để tải hóa đơn về máy.');
  }
  const restore = () => { document.title = oldTitle; window.removeEventListener('afterprint', restore); };
  window.addEventListener('afterprint', restore);
  window.print();
}
window.downloadInvoicePdf = downloadInvoicePdf;

// Hóa đơn dựng từ đơn hàng thật trên máy chủ (không còn dữ liệu mẫu)
const VAT_RATE = 0.08;
const vnd = (n) => Number(n || 0).toLocaleString('vi-VN') + ' đ';
const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v == null ? '' : v; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const badge = (tone, text) => `<span class="badge" style="background: var(${tone[0]}); color: var(${tone[1]});">${text}</span>`;
const BADGES = {
  paid: badge(['--color-success-soft', '--color-success'], 'Đã thanh toán'),
  refunding: badge(['--beta-blue-soft', '--beta-navy'], 'Đang xử lý hoàn tiền'),
  refunded: badge(['--beta-blue-soft', '--beta-navy'], 'Đã hoàn tiền'),
  pending: badge(['--color-warning-soft', '--color-warning'], 'Chờ thanh toán'),
  cancelled: badge(['--slate-200', '--slate-700'], 'Đã hủy')
};

function showError(msg) {
  const main = document.querySelector('main');
  main.innerHTML = `<div class="card" style="width: min(560px, 100% - 40px); margin: 32px auto; text-align: center;">
        <h1 style="font-size: var(--fs-lg);">Không mở được hóa đơn</h1>
        <p class="m" style="margin: 6px 0 16px;">${esc(msg)}</p>
        <a href="account.html" class="btn btn-primary">Về đơn hàng của tôi</a>
      </div>`;
}

async function loadInvoiceDetails() {
  const code = (new URLSearchParams(location.search).get('order') || '').trim().toUpperCase();
  if (!code) return showError('Thiếu mã đơn hàng.');
  let o;
  try {
    [o] = await Promise.all([Pay.call('order-status?code=' + encodeURIComponent(code)), Pay.combos()]);
  } catch (e) {
    return showError(e.status === 404 ? 'Không tìm thấy đơn hàng #' + code + '.' : 'Lỗi kết nối máy chủ: ' + e.message);
  }

  const m = Pay.movieOf(o), fnb = o.kind === 'FNB';
  const created = new Date(o.created_at);
  const state = o.has_ticket ? 'paid'
    : o.status === 'REFUNDED' ? 'refunded'
    : ['EXPIRED', 'REFUND_REQUESTED', 'MANUAL_REVIEW'].includes(o.status) ? 'refunding'
    : o.status === 'PENDING' ? 'pending' : 'cancelled';

  setText('page-inv-code', o.code);
  setText('page-inv-number', 'HD-' + created.getFullYear() + '-' + o.code.slice(-6));
  setText('page-inv-symbol', '1C' + String(created.getFullYear()).slice(-2) + 'TBB');
  setText('page-inv-created-at', created.toLocaleString('vi-VN'));
  document.getElementById('page-inv-status-badge').innerHTML = BADGES[state];

  setText('page-inv-customer-name', o.customer_name || '—');
  setText('page-inv-customer-phone', o.phone || '—');
  setText('page-inv-customer-email', o.email || '—');
  setText('page-inv-movie-title', m.title);
  document.getElementById('page-inv-movie-row').hidden = fnb;
  setText('page-inv-cinema', o.cinema);
  document.getElementById('page-inv-slot-row').hidden = fnb;
  setText('page-inv-showtime', [o.show_time, o.show_date].filter(Boolean).join(' '));

  // Bảng kê: giá ghế lấy đúng số đã lưu khi tạo đơn (giá theo khung giờ + loại vé); combo theo catalog.js
  let q = null;
  const pr = await Pay.pricing();
  const T = (pr && pr.ticket_types) || BetaCatalog.TICKET_TYPES;
  const sp = o.seat_prices || {};
  let items;
  if (Object.keys(sp).length) {
    const groups = {};
    (o.seats || []).forEach(id => {
      const seatT = BetaCatalog.seatType(id);
      const tt = (o.ticket_types || {})[id];
      const label = BetaCatalog.SEAT_LABEL[seatT] + (tt && tt !== 'ADULT' && tt !== 'COUPLE' ? ' – vé ' + ((T[tt] || {}).label || tt) : '');
      const key = label + '|' + sp[id];
      (groups[key] = groups[key] || { label, price: Number(sp[id]) || 0, ids: [] }).ids.push(id);
    });
    const combos = Object.entries(o.combos || {}).filter(([k, n]) => n > 0)
      .map(([k, n]) => ({ name: BetaCatalog.comboInfo(k).name, qty: n, price: BetaCatalog.comboPriceIn(o, k), amount: n * BetaCatalog.comboPriceIn(o, k) }));
    items = [
      ...Object.values(groups).map(g => ({ name: g.label + ' (' + g.ids.join(', ') + ')', qty: g.ids.length, price: g.price, amount: g.price * g.ids.length })),
      ...combos
    ];
    const gross = items.reduce((s, it) => s + it.amount, 0);
    q = { discount: Math.max(0, gross - o.total) };
  } else {
    try { q = BetaCatalog.quote({ seats: o.seats, combos: o.combos, voucher: o.voucher }); } catch (e) {}
  }
  items = items || (q
    ? [
        ...Object.entries(q.seats.reduce((acc, s) => { (acc[s.type] = acc[s.type] || []).push(s); return acc; }, {}))
          .map(([type, list]) => ({ name: BetaCatalog.SEAT_LABEL[type] + ' (' + list.map(s => s.id).join(', ') + ')', qty: list.length, price: list[0].price, amount: list.length * list[0].price })),
        ...q.combos.map(c => ({ name: c.name, qty: c.qty, price: c.price, amount: c.amount }))
      ]
    : [{ name: 'Vé xem phim (' + (o.seats || []).join(', ') + ')', qty: (o.seats || []).length || 1, price: o.total, amount: o.total }]);
  const discount = q ? q.discount : 0;

  const tbody = document.getElementById('page-inv-items-body');
  tbody.innerHTML = items.map((it) => `<tr>
          <td>${esc(it.name)}</td>
          <td class="r">${it.qty}</td>
          <td class="r">${vnd(it.price)}</td>
          <td class="r"><b>${vnd(it.amount)}</b></td>
        </tr>`).join('');

  const subtotal = Math.round(o.total / (1 + VAT_RATE));
  setText('page-inv-subtotal', vnd(subtotal));
  setText('page-inv-vat', vnd(o.total - subtotal));
  setText('page-inv-discount', discount ? '-' + vnd(discount) + (o.voucher ? ' (' + o.voucher + ')' : '') : '');
  document.getElementById('page-inv-discount-row').hidden = !discount;
  setText('page-inv-total', vnd(o.total));

  setText('page-inv-payment-method', 'Chuyển khoản VietQR (SePay)');
  setText('page-inv-bank-code', o.paid_at ? 'Đã nhận ' + vnd(o.paid_amount) + ' lúc ' + new Date(o.paid_at).toLocaleString('vi-VN') : 'Chưa ghi nhận giao dịch');
  setText('page-inv-status-note', o.status_label + (o.status_sublabel ? ' – ' + o.status_sublabel : ''));
  setText('page-inv-barcode-text', o.code);

  const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? (el.tagName === 'A' ? 'inline-flex' : 'block') : 'none'; };
  show('page-inv-barcode-section', state === 'paid');
  show('page-inv-view-ticket-btn', state === 'paid');
  show('page-inv-refund-steps-section', !!o.refund);
  show('page-inv-report-issue-btn', state === 'pending');
  const tk = document.getElementById('page-inv-view-ticket-btn');
  if (tk) tk.href = 'ticket.html?order=' + encodeURIComponent(o.code);
  const rb = document.getElementById('page-inv-report-issue-btn');
  if (rb) rb.onclick = (e) => { e.preventDefault(); location.href = 'betabot.html?order=' + encodeURIComponent(o.code); };
  const orderUrl = 'order.html?code=' + encodeURIComponent(o.code);
  document.getElementById('page-inv-order-link').href = orderUrl;
  document.getElementById('page-inv-refund-link').href = orderUrl;
  if (o.refund) {
    setText('page-inv-refund-ref-code', o.refund.code);
    document.getElementById('page-inv-refund-steps').innerHTML = (o.refund.steps || []).map((s) => `<div style="color: var(${s.done ? '--color-success' : '--slate-600'});">${s.done ? '✓ ' : '• '}<span>${esc(s.label)}</span></div>`).join('');
  }
}

loadInvoiceDetails();
