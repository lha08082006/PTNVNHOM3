// js/ticket.js - mã của ticket.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
const CINEMA_ADDRESSES = {
  'Beta Thanh Xuân': 'Tầng B1, Golden West, Lê Văn Thiêm, Q. Thanh Xuân',
  'Beta Giải Phóng': 'Tầng 3, Imperial Plaza, 360 Giải Phóng, Q. Hoàng Mai',
  'Beta Mỹ Đình': 'Tầng hầm B1, Tòa nhà Golden Palace, Mễ Trì',
  'Beta Trần Quang Khải': 'Tầng 2, 130 Trần Quang Khải, Q.1, TP.HCM',
  'Beta Quang Trung': '645 Quang Trung, P.11, Q. Gò Vấp, TP.HCM',
  'Beta Ung Văn Khiêm': 'Tòa nhà D2, 60 Ung Văn Khiêm, P.25, Q. Bình Thạnh',
  'Beta Thái Nguyên': 'Tầng 4, TTTM Phổ Yên Plaza, Thái Nguyên',
  'Beta Bắc Giang': 'Tầng 4, Tòa nhà Hapro, Quảng Trường 3/2, Bắc Giang',
  'Beta Nha Trang': 'Tầng 4, TTTM Nha Trang Center, 20 Trần Phú'
};
// Đơn cũ ghi tên rạp kèm thành phố: "Beta Thanh Xuân (Hà Nội)"
const addressOf = (cinema) => CINEMA_ADDRESSES[String(cinema || '').replace(/ \(.*\)$/, '')] || '';

const $ = (id) => document.getElementById(id);
const orderParam = new URLSearchParams(location.search).get('order');
if (!orderParam) location.replace('account.html');
const ticketMain = document.querySelector('main');
ticketMain.style.visibility = 'hidden';
const vnTime = (d) => new Date(d).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });

// Dòng bắp nước: nhắc khi chưa nhận, đổi sang màu xanh khi quầy đã giao
function renderTicketCombos(ord) {
  const items = Object.entries(ord.combos || {}).filter(([, n]) => Number(n) > 0).map(([key, n]) => n + ' ' + BetaCatalog.comboInfo(key).name);
  const got = ord.combo_delivered_at || (ord.kind === 'FNB' && ord.checked_in_at);
  $('ticket-combo-row').hidden = !items.length;
  $('ticket-combo-row').classList.toggle('done', !!got);
  $('ticket-combo-detail').textContent = items.join(', ');
  $('ticket-combo-state').textContent = got ? 'Đã nhận lúc ' + vnTime(got)
    : ord.kind === 'FNB' ? 'Chưa nhận. Hạn nhận: 30 ngày kể từ ngày mua.' : 'Chưa nhận. Nhận tại quầy trước khi vào phòng.';
}

// Lưu vé thành ảnh PNG (thông tin vé + mã vạch soát vé) để mở nhanh tại quầy khi không có mạng
async function saveTicketImage() {
  const btn = document.getElementById('btn-save-ticket');
  const txt = (id) => $(id).textContent.replace(/\s+/g, ' ').trim();
  const barText = window.__ticketBarcode;
  if (!barText || !window.BetaBarcode) { alert('Vé chưa có mã vạch. Vui lòng đợi trang tải xong rồi thử lại.'); return; }
  if (btn) btn.disabled = true;
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const W = 720, P = 44, S = 2;
    const c = document.createElement('canvas');
    c.width = W * S; c.height = 1120 * S;
    const g = c.getContext('2d');
    g.scale(S, S);
    const font = (w, px) => `${w} ${px}px "Be Vietnam Pro", "Segoe UI", Arial, sans-serif`;
    const wrap = (text, x, y, maxW, lh) => {
      const words = String(text).split(' ');
      let line = '';
      for (const w of words) {
        const t = line ? line + ' ' + w : w;
        if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t;
      }
      if (line) { g.fillText(line, x, y); y += lh; }
      return y;
    };
    // nền + đầu vé
    g.fillStyle = '#f1f5f9'; g.fillRect(0, 0, W, 1120);
    g.fillStyle = '#ffffff'; g.beginPath(); g.roundRect(20, 20, W - 40, 1080, 24); g.fill();
    g.fillStyle = '#005198'; g.beginPath(); g.roundRect(20, 20, W - 40, 110, [24, 24, 0, 0]); g.fill();
    g.fillStyle = '#ffffff'; g.font = font(900, 30); g.fillText('BETA CINEMAS', P, 82);
    g.font = font(600, 15); g.textAlign = 'right'; g.fillText('VÉ XEM PHIM ĐIỆN TỬ', W - P, 82); g.textAlign = 'left';
    // phim
    let y = 182;
    g.fillStyle = '#0f172a'; g.font = font(900, 28);
    y = wrap(txt('ticket-movie-title'), P, y, W - 2 * P, 36);
    g.fillStyle = '#0369a1'; g.font = font(700, 16); g.fillText(txt('ticket-badge-format'), P, y + 4); y += 40;
    // các ô thông tin
    const field = (label, value, x, yy, w, color) => {
      g.fillStyle = '#64748b'; g.font = font(700, 13); g.fillText(label.toUpperCase(), x, yy);
      g.fillStyle = color || '#0f172a'; g.font = font(800, 19);
      return wrap(value || '—', x, yy + 28, w, 26);
    };
    const half = (W - 2 * P - 24) / 2;
    const fnb = ORDER && ORDER.kind === 'FNB';
    const y1 = field(fnb ? 'Nhận tại quầy của rạp' : 'Rạp chiếu', txt('ticket-cinema-name'), P, y, half, '#005198');
    const y2 = fnb ? field('Hạn nhận', '30 ngày kể từ ngày mua', P + half + 24, y, half) : field('Phòng chiếu', txt('ticket-hall-name'), P + half + 24, y, half);
    y = Math.max(y1, y2) + 18;
    if (!fnb) {
      const y3 = field('Suất chiếu', txt('ticket-showtime') + ', ' + txt('ticket-date'), P, y, half, '#c94200');
      const y4 = field('Ghế', txt('ticket-seats-list'), P + half + 24, y, half, '#005198');
      y = Math.max(y3, y4) + 18;
    }
    if (!$('ticket-combo-row').hidden) y = field('Bắp nước', txt('ticket-combo-detail'), P, y, W - 2 * P) + 18;
    y = field('Tổng tiền', txt('ticket-total-price'), P, y, W - 2 * P, '#c94200') + 10;
    // đường xé vé
    g.strokeStyle = '#cbd5e1'; g.setLineDash([8, 8]); g.lineWidth = 2;
    g.beginPath(); g.moveTo(P, y + 10); g.lineTo(W - P, y + 10); g.stroke(); g.setLineDash([]);
    y += 44;
    // mã vạch (vẽ thẳng lên canvas, mỗi module là số nguyên điểm ảnh để vạch sắc nét)
    BetaBarcode.draw(g, barText, P, y, W - 2 * P, 150);
    y += 150 + 44;
    g.textAlign = 'center';
    g.fillStyle = '#0f172a'; g.font = '800 24px "Courier New", monospace';
    g.fillText(txt('ticket-barcode-num'), W / 2, y); y += 32;
    g.fillStyle = '#64748b'; g.font = font(500, 14);
    g.fillText(txt('ticket-scan-hint') + '. Mỗi vé chỉ dùng được một lần.', W / 2, y); y += 22;
    g.fillText('Khách hàng: ' + txt('ticket-card-customer'), W / 2, y);
    g.textAlign = 'left';

    // cắt bỏ phần trống phía dưới theo chiều cao nội dung thật
    const H = Math.min(1120, Math.ceil(y + 40));
    const out = document.createElement('canvas');
    out.width = W * S; out.height = (H + 20) * S;
    const o2 = out.getContext('2d');
    o2.fillStyle = '#f1f5f9'; o2.fillRect(0, 0, out.width, out.height);
    o2.drawImage(c, 0, 0, W * S, H * S, 0, 0, W * S, H * S);
    const code = (txt('ticket-order-code-foot') || 've').replace(/[^\w-]/g, '');
    const blob = await new Promise((r) => out.toBlob(r, 'image/png'));
    const file = new File([blob], 've-' + code + '.png', { type: 'image/png' });
    // Điện thoại: dùng bảng chia sẻ để lưu vào Ảnh; máy tính: tải file về
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      await navigator.share({ files: [file], title: 'Vé Beta Cinemas ' + code });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
  } catch (e) {
    if (e && e.name !== 'AbortError') alert('Không lưu được ảnh vé: ' + e.message + '. Bạn có thể chụp màn hình mã vạch thay thế.');
  } finally {
    if (btn) btn.disabled = false;
  }
}
window.saveTicketImage = saveTicketImage;

// Lịch & lời mời (Đợt 5)
let ORDER = null;
function calInfo() {
  const o = ORDER;
  const title = (o.movie && o.movie.title) || $('ticket-movie-title').textContent.trim();
  const start = new Date(o.show_at);
  const end = new Date(start.getTime() + ((o.movie && o.movie.duration_min) || 120) * 60000 + 15 * 60000);
  return { o, title, start, end, where: [o.cinema, addressOf(o.cinema)].filter(Boolean).join(', ') };
}
function addToCalendar() {
  const c = calInfo();
  const ics = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s) => String(s).replace(/[\\;,]/g, (m) => '\\' + m).replace(/\n/g, '\\n');
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Beta Cinemas//Ve xem phim//VI', 'BEGIN:VEVENT',
    'UID:' + c.o.code + '@betacinemas', 'DTSTAMP:' + ics(new Date()), 'DTSTART:' + ics(c.start), 'DTEND:' + ics(c.end),
    'SUMMARY:' + esc('🎬 ' + c.title), 'LOCATION:' + esc(c.where),
    'DESCRIPTION:' + esc('Ghế ' + (c.o.seats || []).join(', ') + ' · Mã đơn ' + c.o.code + '. Mở vé (mã vạch) trong mục Tài khoản trước khi vào rạp.'),
    'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc('1 giờ nữa: ' + c.title), 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/calendar;charset=utf-8' }));
  a.download = 've-' + c.o.code + '.ics';
  document.body.appendChild(a); a.click(); a.remove();
}
async function inviteFriends(btn) {
  const c = calInfo();
  const when = c.start.toLocaleString('vi-VN', { weekday: 'long', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
  const text = 'Đi xem "' + c.title + '" cùng mình nhé! ' + when + ' tại ' + c.o.cinema + ', ghế ' + (c.o.seats || []).join(', ') + '.';
  const url = location.origin + '/phim/' + encodeURIComponent(c.o.movie_key);
  try {
    if (navigator.share) await navigator.share({ title: c.title, text, url });
    else await Pay.copy(btn, text + ' ' + url);
  } catch (e) { if (e && e.name !== 'AbortError') alert('Không chia sẻ được: ' + e.message); }
}
window.addToCalendar = addToCalendar;
window.inviteFriends = inviteFriends;

function applyOrderToTicket(ord) {
  ORDER = ord;
  const fnb = ord.kind === 'FNB';
  const m = Pay.movieOf(ord);
  Pay.flowHead({ title: fnb ? 'Bắp nước' : 'Vé của tôi', sub: 'Đơn ' + ord.code });
  $('ticket-pay-status-note').textContent = ord.status === 'CONFIRMED_LATE' ? '✓ Đã cấp vé bù' : '✓ Đã thanh toán';

  $('ticket-movie-title').textContent = m.title;
  if (m.poster) $('ticket-poster').src = m.poster;
  Pay.setAge($('ticket-movie-age'), m.age);
  $('ticket-badge-format').textContent = m.badge || '—';
  $('ticket-cells').hidden = $('ticket-class-row').hidden = fnb;
  if (fnb) $('ticket-scan-hint').textContent = 'Đưa mã này cho nhân viên quầy bắp nước để nhận món';

  $('ticket-date').hidden = fnb;
  if (!fnb) {
    $('ticket-showtime').textContent = ord.show_time || '—';
    $('ticket-date').textContent = ord.show_at ? new Date(ord.show_at).toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }) : ord.show_date || '—';
    const left = ord.status === 'CONFIRMED' || ord.status === 'CONFIRMED_LATE' ? Pay.untilText(ord.show_at) : '';
    $('ticket-until').textContent = left; $('ticket-until').hidden = !left;
    const seats = ord.seats || [];
    $('ticket-seats-list').textContent = seats.join(', ') || '—';
    $('ticket-cells').classList.toggle('many', seats.length > 3);
    const types = new Set(seats.map((x) => BetaCatalog.seatType(x)));
    $('ticket-seat-class').textContent = types.has('sweetbox') ? 'Sweetbox' : types.has('vip') ? 'VIP' : 'Thường';
    $('btn-add-cal').hidden = $('btn-invite').hidden = !ord.show_at;
    renderRoom(ord.room, ord.format);
    // Phòng và định dạng lấy từ suất chiếu; ghi vào bản lưu trên máy để mở vé khi mất mạng vẫn thấy phòng
    if (ord.showtime_id) Pay.getShowtime(ord.showtime_id).then((st) => {
      if (!st) return;
      renderRoom(st.room, st.format);
      Pay.saveLocalOrder({ ...ord, room: st.room, format: st.format });
    });
    renderSpecialSeats(ord);
  }

  $('ticket-cinema-name').textContent = ord.cinema || '—';
  const addr = addressOf(ord.cinema);
  $('ticket-cinema-address').textContent = addr ? ', ' + addr : '';
  if (ord.cinema) {
    $('ticket-map').hidden = false;
    $('ticket-map').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([ord.cinema, addr].filter(Boolean).join(', '));
  }

  renderTicketCombos(ord);
  Pay.combos().then(() => renderTicketCombos(ord)); // tên combo do Quản lý sửa trong admin

  const ex = (ord.refunds || []).find((r) => r.reason === 'EXCESS');
  if (ex) {
    $('excess-refund-banner').hidden = false;
    $('excess-refund-banner').innerHTML = '<span>Bạn đã chuyển thừa ' + Pay.vnd(ex.amount) + '.</span> <a class="link" href="overpay.html?order=' + encodeURIComponent(ord.code) + '">Xem hoàn tiền thừa</a>';
  }

  $('ticket-total-price').textContent = Pay.vnd(ord.total);
  $('ticket-order-code-foot').textContent = ord.code;
  $('ticket-created-at').textContent = ord.created_at ? vnTime(ord.created_at) : '—';
  $('ticket-card-customer').textContent = ord.customer_name || '—';
  $('ticket-customer-phone').textContent = ord.phone || '—';
  $('ticket-customer-email').textContent = ord.email || '—';
  $('btn-order-detail').href = 'order.html?code=' + encodeURIComponent(ord.code);
  if (ord.kind === 'FNB') $('btn-order-detail').textContent = 'Hóa đơn';

  // Mã vạch Code 128 ký số do máy chủ cấp. Vé lưu trên máy từ trước chỉ có nội dung QR cũ, quầy vẫn nhận
  const barText = ord.ticket_barcode || ord.ticket_qr;
  if (barText) {
    window.__ticketBarcode = barText;
    $('ticket-barcode').innerHTML = BetaBarcode.svg(barText, { height: 96 });
    $('ticket-barcode-num').textContent = ord.code.match(/.{1,4}/g).join(' ');
  }
  // Chỉ chủ vé (đăng nhập đúng tài khoản đặt vé) mới thấy mã vạch, thông tin người đặt và các nút của chủ vé
  if (ord.limited) {
    $('ticket-barcode').removeAttribute('role');
    $('ticket-barcode').removeAttribute('aria-label');
    $('ticket-barcode').innerHTML = '<div class="tk-lock"><p>Mã vạch vào rạp chỉ hiện với tài khoản đã đặt vé.</p><a class="btn btn-primary" href="auth.html?next=' + encodeURIComponent('ticket.html?order=' + ord.code) + '#login">Đăng nhập để xem mã vạch</a></div>';
    $('ticket-scan-hint').hidden = $('ticket-barcode-num').hidden = true;
    document.querySelectorAll('[data-owner]').forEach((el) => { el.hidden = true; });
  }
  if (ord.checked_in_at) {
    $('ticket-checkin-state').hidden = false;
    $('ticket-checkin-state').textContent = (fnb ? 'Phiếu đã được dùng lúc ' : 'Vé đã được soát lúc ') + vnTime(ord.checked_in_at);
  }
}

// "Phòng 01" -> "01": chữ Phòng đã có ở tên ô
function renderRoom(room, format) {
  $('ticket-hall-name').textContent = String(room || '—').replace(/^Phòng\s+/i, '');
  if (format) $('ticket-badge-format').textContent = format;
}

// Vé ưu đãi theo đối tượng: nhắc khách mang giấy tờ khi vào rạp
function renderSpecialSeats(ord) {
  const special = Object.entries(ord.ticket_types || {}).filter(([, c]) => c && c !== 'ADULT' && c !== 'COUPLE');
  if (!special.length) return;
  Pay.pricing().then((pr) => {
    const T = (pr && pr.ticket_types) || BetaCatalog.TICKET_TYPES;
    $('ticket-special-note').hidden = false;
    $('ticket-special-note').textContent = 'Vé ưu đãi: ' + special.map(([seat, c]) => seat + ' – ' + ((T[c] || {}).label || c)).join(', ') + (ord.surcharge_amount ? '. Đã trả chênh lệch tại quầy.' : '. Mang thẻ để nhân viên kiểm tra; không có thẻ thì trả phần chênh lệch với giá người lớn tại quầy.');
  });
}

if (orderParam) Pay.getOrder(orderParam).then((ord) => {
  // Chỉ hiển thị vé khi đơn đã CONFIRMED / CONFIRMED_LATE; trạng thái khác chuyển sang trang theo dõi đơn
  if (ord && ord.has_ticket === false) { location.replace('order.html?code=' + encodeURIComponent(ord.code)); return; }
  if (ord) applyOrderToTicket(ord);
  else ticketMain.innerHTML = '<div class="tk-card" style="max-width: 480px; margin: 40px auto; padding: 28px 20px; text-align: center;"><h2>Không tìm thấy vé</h2><p class="m" style="margin: 8px 0 20px;">Mã đơn không tồn tại hoặc máy chủ đang bận. Vui lòng thử lại sau.</p><a class="btn btn-primary" href="account.html">Về lịch sử đơn hàng</a></div>';
  ticketMain.style.visibility = 'visible';
}).catch((e) => console.warn('Lỗi lấy đơn hàng ticket:', e.message));

// Bản in luôn có phần chi tiết vé
window.addEventListener('beforeprint', () => { $('ticket-more').open = true; });

// Nút gửi lại vé (data-on-click="resendThisTicket(this)"): mã đơn lấy từ ?order=
function resendThisTicket(btn) { Pay.resendTicketUI(orderParam, btn); }
