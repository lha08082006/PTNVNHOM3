// js/seats.js - mã của seats.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Danh sách ghế đang được chọn
let selectedSeats = [];
// Giá ghế theo suất chiếu (database); mặc định giá trong catalog.js
let SHOWTIME = null;
let PRICES = BetaCatalog.SEAT_PRICES;
// Sơ đồ ghế của phòng chiếu (máy chủ gửi kèm suất chiếu); mặc định sơ đồ chuẩn
let LAYOUT = BetaCatalog.DEFAULT_LAYOUT;
const sType = (id) => BetaCatalog.seatType(id, LAYOUT);
const seatPrice = (id) => PRICES[sType(id)] || 0;

function renderGrid() {
  const esc = (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const rows = LAYOUT.rows;
  document.getElementById('seat-rows').innerHTML = rows.map(x => {
    const cls = x.type === 'vip' ? ' v' : x.type === 'sweetbox' ? ' d' : '';
    let h = '<div class="r' + cls + '" data-row="' + esc(x.r) + '"><u>' + esc(x.r) + '</u>';
    for (let k = 1; k <= x.n; k++) {
      const id = x.type === 'sweetbox' ? x.r + (2 * k - 1) + '-' + x.r + (2 * k) : x.r + k;
      h += (x.off || []).includes(k)
        ? '<i class="off" aria-hidden="true" style="visibility: hidden;"></i>'
        : '<i data-id="' + esc(id) + '" data-type="' + x.type + '" data-price="' + (PRICES[x.type] || 0) + '">' + esc(x.type === 'sweetbox' ? x.r + (2 * k - 1) + '-' + 2 * k : k) + '</i>';
      if ((x.gaps || []).includes(k)) h += '<b></b>';
    }
    return h + '<u>' + esc(x.r) + '</u></div>';
  }).join('');
  const g = document.querySelector('.seat-plan-scroll');
  if (g && rows.length) g.setAttribute('aria-label', 'Sơ đồ ghế, hàng ' + rows[0].r + ' đến ' + rows[rows.length - 1].r + '. Dùng phím Tab để di chuyển, Enter hoặc Space để chọn ghế');
  bindSeats();
}

const COMBOS = Pay.combosFromUrl(); // quay lại từ bước bắp nước: giữ món đã chọn

// Ghế trong địa chỉ trang (quay lại từ bước sau) được chọn sẵn
function restoreSeats() {
  (new URLSearchParams(location.search).get('seats') || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean).forEach(id => {
    const el = document.querySelector('.r i[data-id="' + id + '"]');
    if (el && sType(id) && !selectedSeats.some(x => x.id === id)) {
      el.classList.add('s');
      selectedSeats.push({ id, type: sType(id), price: seatPrice(id) });
    }
  });
  updateSummary();
  drawView(selectedSeats.length ? selectedSeats[0].id : '');
}

// Phóng to: ghế 44 px, kéo ngang để xem; đưa ghế đang chọn (hoặc giữa phòng) vào giữa khung
function toggleZoom() {
  const box = document.getElementById('seat-plan');
  const on = box.classList.toggle('zoom');
  document.querySelector('#btn-zoom span').textContent = on ? 'Thu nhỏ sơ đồ' : 'Phóng to sơ đồ';
  const s = box.querySelector('.r i.s');
  box.scrollLeft = s ? s.offsetLeft - (box.clientWidth - s.offsetWidth) / 2 : (box.scrollWidth - box.clientWidth) / 2;
}

function showTypes() {
  const panel = document.getElementById('ticket-type-panel');
  panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  panel.focus({ preventScroll: true });
}

// Accessibility: ghế là nút bấm được bằng bàn phím, đọc được trạng thái
const SEAT_TYPE_LABEL = { standard: 'thường', vip: 'VIP', sweetbox: 'Sweetbox' };
function syncSeatA11y(el) {
  const unavailable = el.classList.contains('x') || el.classList.contains('h') || el.classList.contains('k');
  const selected = el.classList.contains('s');
  const type = SEAT_TYPE_LABEL[el.dataset.type] || '';
  const state = unavailable ? (el.title || 'Không còn trống') : (selected ? 'Đang chọn' : 'Còn trống');
  el.setAttribute('aria-label', 'Ghế ' + el.dataset.id + (type ? ' ' + type : '') + ', ' + state);
  el.setAttribute('aria-pressed', selected ? 'true' : 'false');
  if (unavailable) el.setAttribute('aria-disabled', 'true'); else el.removeAttribute('aria-disabled');
}
const seatObserver = new MutationObserver(list => list.forEach(m => syncSeatA11y(m.target)));
const seatEl = (id) => document.querySelector('.r i[data-id="' + id + '"]');
const seatFree = (id) => { const el = seatEl(id); return !!el && !['x', 'h', 'k'].some(c => el.classList.contains(c)); };
const seatIdOf = (row, k) => row.type === 'sweetbox' ? row.r + (2 * k - 1) + '-' + row.r + (2 * k) : row.r + k;
function seatSpot(id) {
  for (let ri = 0; ri < LAYOUT.rows.length; ri++) for (let k = 1; k <= LAYOUT.rows[ri].n; k++) if (seatIdOf(LAYOUT.rows[ri], k) === id) return { row: LAYOUT.rows[ri], ri, k };
  return null;
}
// Còn phải chọn mấy ghế nữa theo ô "Bạn cần" (ghế đôi: hai người một cặp). Đã đủ thì mỗi lần bấm thêm một ghế như thường
function seatsLeft(type) {
  const pair = document.getElementById('ap-type').value === 'sweetbox', n = Number(document.getElementById('ap-count').value) || 1;
  const people = pair ? n * 2 : n;
  const have = selectedSeats.reduce((a, s) => a + (s.type === 'sweetbox' ? 2 : 1), 0);
  const left = Math.max(1, type === 'sweetbox' ? Math.ceil((people - have) / 2) : people - have);
  return Math.min(left, BetaCatalog.MAX_SEATS - selectedSeats.length);
}
// Dãy ghế trống liền nhau chứa ghế vừa bấm (không vượt lối đi): đi từ ghế đó sang phải, thiếu thì lấy thêm bên trái
function seatRun(id, need) {
  const at = seatSpot(id);
  if (!at || need < 2) return [id];
  const { row, k } = at, gap = (n) => (row.gaps || []).includes(n);
  const ok = (n) => n >= 1 && n <= row.n && !(row.off || []).includes(n) && seatFree(seatIdOf(row, n)) && !selectedSeats.some(s => s.id === seatIdOf(row, n));
  let from = k, to = k;
  while (to - from + 1 < need && !gap(to) && ok(to + 1)) to++;
  while (to - from + 1 < need && !gap(from - 1) && ok(from - 1)) from--;
  return Array.from({ length: to - from + 1 }, (_, i) => seatIdOf(row, from + i));
}
const clearHint = () => document.querySelectorAll('.r i.p').forEach(el => el.classList.remove('p'));

// Phòng chiếu dựng từ sơ đồ ghế, đơn vị gần bằng mét: x sang phải, y lên cao, z lùi xa màn hình.
// Khoảng cách lấy theo thứ tự hàng và cột, không phải số đo thật của phòng. Dùng chung cho hình nhỏ và bản 3D (js/seat-3d.js)
function roomSpace() {
  const W = 0.72, AISLE = 1.1, PITCH = 1.15, STEP = 0.34, seats = [];
  const wide = (x) => x.type === 'sweetbox' ? W * 2 + 0.1 : W;
  const rowW = (x) => x.n * wide(x) + (x.gaps || []).filter(g => g < x.n).length * AISLE;
  const most = Math.max(...LAYOUT.rows.map(rowW)), X = most / 2 + 1.3, w = X * 2 * 0.86, h = w / 2, first = w * 0.72;
  const rows = LAYOUT.rows.map((x, ri) => {
    const z = first + ri * PITCH, y = ri * STEP, aisles = [];
    let left = -rowW(x) / 2;
    for (let k = 1; k <= x.n; k++) {
      if (!(x.off || []).includes(k)) seats.push({ id: seatIdOf(x, k), type: x.type, ri, x: left + wide(x) / 2, y, z, w: wide(x) });
      left += wide(x);
      if ((x.gaps || []).includes(k) && k < x.n) { aisles.push(left + AISLE / 2); left += AISLE; }
    }
    return { y, z, aisles };
  });
  const end = rows[rows.length - 1], y = 1.1 + h / 2;
  return {
    seats, rows, X, back: end.z + 1.6, eye: 1.18, top: Math.max(1.1 + h + 0.7, end.y + 2.9), most,
    screen: { x: 0, y, z: 0.15, w, h }, floorAt: (z) => rows.reduce((a, r) => (r.z - 0.72 <= z ? r.y : a), 0)
  };
}

// Góc nhìn mô phỏng: đặt mắt ở vị trí ghế, quay về giữa màn hình rồi chiếu bốn góc màn hình lên khung hình
let VIEW_ID = '';
// "Chính giữa" chỉ khi ghế nằm sát trục giữa phòng (hai ghế hai bên lối đi giữa), để chữ khớp với hình
function viewText(room, at) {
  const deep = at.ri / Math.max(1, LAYOUT.rows.length - 1), side = at.x / (room.most / 2);
  return (deep < 0.25 ? 'Gần màn hình, phải ngước lên' : deep < 0.75 ? 'Khoảng cách vừa mắt' : 'Xa màn hình, thấy trọn khung hình')
    + (Math.abs(at.x) < 1 ? ', chính giữa' : (Math.abs(side) < 0.55 ? ', hơi lệch ' : ', lệch ') + (side < 0 ? 'trái' : 'phải'));
}
function drawView(id) {
  const fig = document.getElementById('seat-view'), room = roomSpace(), at = id && room.seats.find(x => x.id === id);
  fig.hidden = !at;
  VIEW_ID = at ? id : '';
  if (at) {
    document.getElementById('sv-seat').textContent = 'Góc nhìn từ ghế ' + id;
    document.getElementById('sv-text').textContent = viewText(room, at);
    paintView(document.getElementById('sv-open'), room, at);
    return;
  }
  // Chưa chọn ghế (chỉ máy tính có khung này): hình mẫu từ ghế giữa phòng, hơi lùi về sau
  const box = document.getElementById('sv-demo'), mid = (room.rows.length - 1) * 0.65;
  if (!box.offsetParent) return;
  paintView(box, room, room.seats.reduce((a, x) => { const d = Math.abs(x.x) + Math.abs(x.ri - mid) * 2; return d < a.d ? { d, x } : a; }, { d: 1e9 }).x);
}
// Hình vẽ hiện ngay, ảnh chụp từ phòng 3D thay vào khi dựng xong. Máy không có WebGL hoặc bật tiết kiệm dữ liệu thì giữ hình vẽ
let SHOT = 0;
function paintView(box, room, at) {
  const cv = box.querySelector('canvas'), no = ++SHOT, wait = window.requestIdleCallback || ((f) => setTimeout(f, 60));
  box.querySelector('svg').innerHTML = sketch(room, at);
  if (navigator.connection && navigator.connection.saveData) return;
  wait(async () => {
    try {
      if (no !== SHOT) return;
      await need3D();
      if (no !== SHOT) return;
      const ok = await window.seatShot3D({ ...scene3D(room), id: at.id, canvas: cv });
      if (no === SHOT) cv.classList.toggle('on', ok);
    } catch (e) { cv.classList.remove('on'); }
  }, { timeout: 800 });
}
// Hình vẽ phòng chiếu: màn hình có ảnh phim, tường, trần, sàn thu về màn hình, các hàng ghế phía trước
function sketch(room, at) {
  const last = Math.max(1, LAYOUT.rows.length - 1), deep = at.ri / last, S = room.screen;
  const side = at.x / (room.most / 2);           // -1 trái ngoài cùng, 0 giữa, 1 phải ngoài cùng
  const ex = at.x / S.w, ez = (at.z - S.z) / S.w, ey = (at.y + room.eye - S.y) / S.w, hh = S.h / S.w / 2;   // đơn vị: bề ngang màn hình
  const mid = Math.abs(at.x) < 1, yaw = mid ? 0 : Math.atan2(-ex, ez), f = 112;   // ghế sát trục giữa: nhìn thẳng
  const raw = [[-0.5, hh], [0.5, hh], [0.5, -hh], [-0.5, -hh]].map(([x, y]) => {
    const dx = x - ex, X = dx * Math.cos(yaw) - ez * Math.sin(yaw), Z = ez * Math.cos(yaw) + dx * Math.sin(yaw);
    return [(X / Z) * f, -((y - ey) / Z) * f];
  });
  // Đưa màn hình vào giữa khung, mép trên cách khung một khoảng
  const xs = raw.map(p => p[0]), ys = raw.map(p => p[1]);
  const mx = 120 - (Math.min(...xs) + Math.max(...xs)) / 2, my = 10 + deep * 12 - Math.min(...ys);
  const p = raw.map(([x, y]) => [x + mx, y + my]), str = (list) => list.map(q => q.map(n => n.toFixed(1)).join(',')).join(' ');
  const L = Math.min(p[0][0], p[3][0]), R = Math.max(p[1][0], p[2][0]), T = Math.min(p[0][1], p[1][1]), B = Math.max(p[2][1], p[3][1]);
  const poly = (list, fill) => '<polygon points="' + str(list) + '" fill="' + fill + '"/>';
  const art = ((SHOWTIME && SHOWTIME.movie) || {}).poster || '';
  let rows = '';
  for (let r = 0; r < Math.min(3, at.ri); r++) {              // hàng ghế phía trước: càng gần càng to
    const y = 110 + r * 11, w = 17 + r * 7;
    for (let x = 120 - side * 14 - w * 9; x < 250; x += w * 1.25) rows += '<rect x="' + x.toFixed(1) + '" y="' + y + '" width="' + w + '" height="40" rx="' + (w * 0.3).toFixed(1) + '" fill="url(#sk-s)" stroke="var(--beta-ink)"/>';
  }
  return '<defs><linearGradient id="sk-s" x2="0" y2="1"><stop stop-color="var(--beta-navy)"/><stop offset=".6" stop-color="var(--beta-ink)"/></linearGradient>'
    + '<radialGradient id="sk-g"><stop stop-color="var(--beta-blue-line)" stop-opacity=".5"/><stop offset="1" stop-color="var(--beta-blue-line)" stop-opacity="0"/></radialGradient>'
    + '<clipPath id="sk-c"><polygon points="' + str(p) + '"/></clipPath></defs>'
    + '<rect width="240" height="135" fill="var(--beta-ink)"/>'
    + poly([[0, -6], p[0], p[3], [0, 150]], 'var(--beta-navy-dark)') + poly([[240, -6], p[1], p[2], [240, 150]], 'var(--beta-navy-dark)')
    + '<ellipse cx="120" cy="' + ((T + B) / 2).toFixed(1) + '" rx="' + ((R - L) * 0.85).toFixed(1) + '" ry="' + (B - T + 10).toFixed(1) + '" fill="url(#sk-g)"/>'
    + poly(p, 'var(--beta-navy)')
    + (art ? '<image href="' + encodeURI(decodeURI(art)).replace(/"/g, '%22') + '" x="' + L.toFixed(1) + '" y="' + T.toFixed(1) + '" width="' + (R - L).toFixed(1) + '" height="' + (B - T).toFixed(1) + '" preserveAspectRatio="xMidYMid slice" clip-path="url(#sk-c)"/>' : '')
    + rows;
}

// Phòng chiếu 3D (js/seat-3d.js): chụp ảnh cho khung nhỏ và mở phòng để đi lại, chỉ tải khi cần
let load3D = null;
const need3D = () => load3D = load3D || new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'js/seat-3d.js'; s.onload = ok; s.onerror = () => { s.remove(); load3D = null; no(new Error('net')); }; document.head.appendChild(s); });
function scene3D(room) {
  const mv = (SHOWTIME && SHOWTIME.movie) || {};
  return {
    key: String(SHOWTIME && SHOWTIME.id), room, poster: mv.poster || '', title: mv.title || 'Beta Cinemas',
    stateOf: (x) => selectedSeats.some(s => s.id === x) ? 'mine' : seatFree(x) ? 'free' : 'taken'
  };
}
// Bấm vào hình góc nhìn: mở phòng chiếu 3D
async function openView3D() {
  const id = VIEW_ID, btn = document.getElementById('sv-open');
  if (!id) return;
  btn.setAttribute('aria-busy', 'true');
  try {
    await need3D();
    const room = roomSpace(), KIND = { standard: 'Ghế thường', vip: 'Ghế VIP', sweetbox: 'Ghế đôi' };
    const has = (x) => selectedSeats.some(s => s.id === x);
    const ok = await window.openSeat3D({
      ...scene3D(room), id,
      info: (x) => ({ type: KIND[sType(x)], note: has(x) || seatFree(x) ? Pay.vnd(seatPrice(x)) : 'Đã có người', text: viewText(room, room.seats.find(s => s.id === x)) }),
      // Chọn hoặc bỏ ngay trong phòng 3D: đi đúng đường bấm ghế trên sơ đồ, trả về câu báo cho khách
      pick: (x) => {
        if (!has(x) && selectedSeats.length >= BetaCatalog.MAX_SEATS) return 'Mỗi đơn đặt tối đa ' + BetaCatalog.MAX_SEATS + ' ghế.';
        if (!has(x) && !seatFree(x)) return '';
        seatEl(x).click();
        const more = document.getElementById('ap-msg').textContent;
        return (selectedSeats.length ? 'Đang chọn: ' + selectedSeats.map(s => s.id).join(', ') + '.' : 'Chưa chọn ghế nào.') + (has(x) && more ? ' ' + more : '');
      },
      closed: () => drawView(VIEW_ID)
    });
    if (!ok) alert('Thiết bị này không hiển thị được hình 3D.');
  } catch (e) { alert('Chưa tải được góc nhìn 3D. Kiểm tra kết nối mạng rồi thử lại.'); }
  btn.removeAttribute('aria-busy');
}
function bindSeats() {
document.querySelectorAll('.r i[data-id]').forEach(seat => {
  seat.setAttribute('role', 'button');
  seat.setAttribute('tabindex', '0');
  syncSeatA11y(seat);
  seatObserver.observe(seat, { attributes: true, attributeFilter: ['class', 'title'] });
  seat.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); seat.click(); }
  });
});

// Gắn sự kiện click chọn ghế
document.querySelectorAll('.r i[data-id]').forEach(seat => {
  // Rê chuột hoặc đi bằng phím Tab: tô trước các ghế sẽ được chọn cùng lúc
  const hint = () => { clearHint(); if (!seat.classList.contains('s') && seatFree(seat.dataset.id) && selectedSeats.length < BetaCatalog.MAX_SEATS) seatRun(seat.dataset.id, seatsLeft(sType(seat.dataset.id))).forEach(x => seatEl(x).classList.add('p')); };
  if (matchMedia('(hover: hover)').matches) { seat.addEventListener('mouseenter', hint); seat.addEventListener('mouseleave', clearHint); }
  seat.addEventListener('click', function() {
    if (this.classList.contains('x') || this.classList.contains('h') || this.classList.contains('k')) {
      return;
    }

    const id = this.dataset.id, msg = document.getElementById('ap-msg');
    const existsIndex = selectedSeats.findIndex(s => s.id === id);
    if (existsIndex > -1) {
      selectedSeats.splice(existsIndex, 1);
      this.classList.remove('s');
      drawView(selectedSeats.length ? selectedSeats[selectedSeats.length - 1].id : '');
    } else {
      if (selectedSeats.length >= BetaCatalog.MAX_SEATS) {
        alert('Mỗi đơn đặt tối đa ' + BetaCatalog.MAX_SEATS + ' ghế.');
        return;
      }
      const need = seatsLeft(sType(id)), ids = seatRun(id, need);
      ids.forEach(x => {
        const el = seatEl(x);
        if (!el || selectedSeats.some(s => s.id === x)) return;
        selectedSeats.push({ id: x, type: sType(x), price: seatPrice(x) });
        el.classList.add('s');
      });
      // Hàng không đủ ghế liền nhau: nói rõ còn thiếu mấy ghế để khách bấm tiếp ở chỗ khác
      msg.className = ids.length < need ? 'warn' : '';
      msg.textContent = ids.length < need ? 'Chỗ này còn ' + ids.length + ' ghế liền nhau. Bấm thêm để chọn ' + (need - ids.length) + ' ghế nữa.' : '';
      drawView(id);
    }
    clearHint();

    updateSummary();
  });
});
}

// Cập nhật thanh tóm tắt & tính tổng tiền
// ---------- Loại vé ----------
let TYPES = BetaCatalog.TICKET_TYPES;
// Đợt 14 (ĐX-02): trực tuyến chỉ bán vé HSSV cho tài khoản đã xác minh thẻ, một vé mỗi suất; loại ưu đãi khác mua tại quầy
let TYPE_NOTE = '';
async function pickOnlineTypes() {
  const all = TYPES, me = window.BetaAuth ? await BetaAuth.me() : null;
  const special = Object.keys(all).filter(k => k !== 'ADULT' && k !== 'COUPLE');
  const until = me && me.student_until;
  TYPES = { ADULT: all.ADULT || BetaCatalog.TICKET_TYPES.ADULT };
  if (!special.length) TYPE_NOTE = '';
  else if (SHOWTIME.no_concession) TYPE_NOTE = 'Suất chiếu sớm / đặc biệt không áp dụng vé ưu đãi.';
  else if (all.STUDENT && until && until >= SHOWTIME.date) {
    TYPES.STUDENT = all.STUDENT;
    TYPE_NOTE = 'Mỗi tài khoản mua một vé HSSV cho mỗi suất. Mang thẻ khi vào rạp; không có thẻ thì trả phần chênh lệch với giá người lớn tại quầy.';
  } else TYPE_NOTE = (all.STUDENT ? (until ? 'Ưu đãi HSSV của bạn đã hết hiệu lực trước ngày chiếu. Mang thẻ mới đến quầy để xác minh lại. ' : 'Mua vé HSSV trực tuyến: mang thẻ học sinh, sinh viên đến quầy xác minh một lần. ') : '') + 'Trẻ em, người cao tuổi mua vé ưu đãi tại quầy.';
  for (const k of Object.keys(typeCounts)) if (!TYPES[k]) delete typeCounts[k];
  if (typeCounts.STUDENT > 1) typeCounts.STUDENT = 1;
}
// ĐX-08: cảnh báo độ tuổi ngay khi chọn ghế
function renderAgeWarn() {
  const mv = SHOWTIME.movie || {}, el = document.getElementById('age-warn');
  el.hidden = !/^(K|T\d+)$/i.test(mv.age || '');
  if (!el.hidden) el.textContent = 'Phim ' + mv.age + ': ' + String(mv.age_note || '').replace(/^Phim dành/, 'dành') + ' Mang giấy tờ có ngày sinh; khách không đủ điều kiện không được vào phòng chiếu và không được hoàn tiền.';
}
const typeCounts = Pay.typesFromUrl();
const eligibleCount = () => selectedSeats.filter(s => s.type !== 'sweetbox').length;
const specialCount = () => Object.values(typeCounts).reduce((a, b) => a + b, 0);
function renderTypes() {
  const panel = document.getElementById('ticket-type-panel');
  // Chỉ hiện khi máy chủ đang áp dụng ít nhất một loại vé ưu đãi (TYPE_NOTE rỗng = không có loại nào)
  panel.hidden = selectedSeats.length === 0 || !TYPE_NOTE;
  // Bớt ghế thì bớt vé ưu đãi tương ứng (ưu đãi lớn bị bớt sau cùng)
  let over = specialCount() - eligibleCount();
  const order = Object.keys(typeCounts).sort((a, b) => ((TYPES[a] || {}).off || 0) - ((TYPES[b] || {}).off || 0));
  for (const k of order) { while (over > 0 && typeCounts[k] > 0) { typeCounts[k]--; over--; } if (!typeCounts[k]) delete typeCounts[k]; }
  const adults = eligibleCount() - specialCount();
  const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  document.getElementById('tt-list').innerHTML = Object.entries(TYPES).map(([code, t]) => {
    const n = code === 'ADULT' ? adults : (typeCounts[code] || 0);
    const canAdd = code !== 'ADULT' && adults > 0 && !(code === 'STUDENT' && n >= 1);
    return `<div style="border: 1.5px solid ${n ? 'var(--beta-orange)' : 'var(--slate-200)'}; border-radius: var(--radius-sm); padding: 10px 12px; display: flex; justify-content: space-between; gap: 10px; align-items: center;">
          <div style="min-width: 0;">
            <b style="font-size: var(--fs-sm);">${esc(t.label)}</b>${t.off ? ` <span style="color: var(--color-success); font-weight: 700; font-size: var(--fs-xs);">−${Pay.vnd(t.off)}</span>` : ''}
            ${t.note ? `<div class="m" style="font-size: var(--fs-xs); line-height: 1.4;">${esc(t.note)}</div>` : ''}
          </div>
          ${code === 'ADULT' ? `<b style="font-size: var(--fs-md); min-width: 24px; text-align: center;" aria-label="Số vé người lớn">${n}</b>` : `
          <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
            <button type="button" class="qty-btn" aria-label="Bớt vé ${esc(t.label)}" data-on-click="changeType('${code}', -1)" ${n ? '' : 'disabled'}>−</button>
            <b style="min-width: 20px; text-align: center;" aria-live="polite">${n}</b>
            <button type="button" class="qty-btn" aria-label="Thêm vé ${esc(t.label)}" data-on-click="changeType('${code}', 1)" ${canAdd ? '' : 'disabled'}>+</button>
          </div>`}
        </div>`;
  }).join('');
  document.getElementById('tt-note').textContent = TYPE_NOTE;
  const rules = (SHOWTIME && SHOWTIME.prices && SHOWTIME.prices.rules) || [];
  document.getElementById('tt-price-note').textContent = rules.length ? 'Giá suất này: ' + rules.join(' · ') + (SHOWTIME.prices.holiday ? ' (' + SHOWTIME.prices.holiday + ')' : '') : '';
}
function changeType(code, d) {
  const next = (typeCounts[code] || 0) + d;
  if (next < 0 || (code === 'STUDENT' && next > 1) || (d > 0 && specialCount() >= eligibleCount())) return;
  if (next) typeCounts[code] = next; else delete typeCounts[code];
  updateSummary();
}

function updateSummary() {
  renderTypes();
  const seatsDisplay = document.getElementById('checkout-selected-seats');
  const totalDisplay = document.getElementById('checkout-total-price');
  const metaDisplay = document.getElementById('checkout-meta-detail');
  const btnNext = document.getElementById('btn-next-checkout');
  const count = selectedSeats.length;
  const panel = document.getElementById('ticket-type-panel');
  document.getElementById('seat-word').hidden = !count;
  document.getElementById('btn-types').hidden = panel.hidden;
  if (!count) {
    seatsDisplay.textContent = 'Chưa chọn ghế';
    Pay.setPrice(totalDisplay, 0);
    metaDisplay.textContent = 'Vui lòng chọn ghế trên sơ đồ khán phòng';
    btnNext.setAttribute('aria-disabled', 'true');
    btnNext.removeAttribute('href');
    return;
  }
  const seatIds = selectedSeats.map(s => s.id).join(', ');
  // Tạm tính theo đúng công thức máy chủ (giá ghế của suất + giảm theo loại vé)
  let total = selectedSeats.reduce((sum, s) => sum + s.price, 0);
  try { total = BetaCatalog.quote({ seats: seatIds, prices: PRICES, ticket_types: typeCounts, types: TYPES, layout: LAYOUT }).seat_total; } catch (e) {}
  seatsDisplay.textContent = seatIds;
  Pay.setPrice(totalDisplay, total);
  metaDisplay.textContent = [count + ' ghế'].concat(Object.entries(typeCounts).map(([k, n]) => ((TYPES[k] || {}).label || k) + ': ' + n)).join(' · ');
  btnNext.removeAttribute('aria-disabled');
  btnNext.href = Pay.flowUrls(SHOWTIME, { seats: seatIds, types: typeCounts, combos: COMBOS }).combo;
}

// Đánh dấu ghế đang có người giữ / đã bán theo dữ liệu thật của suất chiếu (NFR-05)
// Chọn giúp ghế đẹp: tìm dãy ghế trống liền nhau (không vượt lối đi / ghế bỏ trống) cùng loại,
// ưu tiên hàng ở khoảng 2/3 phía sau màn hình và gần giữa hàng nhất.
function setupAutoPick() {
  const types = [...new Set(LAYOUT.rows.map(r => r.type))];
  const label = { standard: 'Ghế thường', vip: 'Ghế VIP', sweetbox: 'Ghế đôi' };
  const typeSel = document.getElementById('ap-type'), countSel = document.getElementById('ap-count');
  typeSel.innerHTML = types.map(t => '<option value="' + t + '"' + (t === 'vip' ? ' selected' : '') + '>' + label[t] + '</option>').join('');
  const fillCount = () => {
    const max = typeSel.value === 'sweetbox' ? Math.floor(BetaCatalog.MAX_SEATS / 2) : BetaCatalog.MAX_SEATS;
    const cur = Number(countSel.value) || 1;
    countSel.innerHTML = Array.from({ length: max }, (_, i) => '<option value="' + (i + 1) + '"' + (i + 1 === Math.min(cur, max) ? ' selected' : '') + '>' + (i + 1) + (typeSel.value === 'sweetbox' ? ' cặp' : ' ghế') + '</option>').join('');
  };
  typeSel.onchange = fillCount;
  fillCount();
  // Quay lại từ bước sau: ô số ghế theo số ghế đã chọn
  const back = (new URLSearchParams(location.search).get('seats') || '').split(',').filter(Boolean).length;
  if (back > 1) countSel.value = String(Math.min(back, BetaCatalog.MAX_SEATS));
  document.getElementById('ap-go').onclick = () => {
    const want = Number(countSel.value), type = typeSel.value, msg = document.getElementById('ap-msg');
    msg.textContent = '';
    msg.className = '';
    const free = seatFree;
    const target = (LAYOUT.rows.length - 1) * 0.6;
    let best = null;
    LAYOUT.rows.forEach((x, ri) => {
      if (x.type !== type) return;
      const idOf = (k) => seatIdOf(x, k);
      let run = [];
      const flush = () => {
        for (let s = 0; s + want <= run.length; s++) {
          const win = run.slice(s, s + want);
          const mid = (win[0] + win[win.length - 1]) / 2;
          const score = Math.abs(ri - target) * 2 + Math.abs(mid - (x.n + 1) / 2) / Math.max(1, x.n / 6);
          if (!best || score < best.score) best = { score, ids: win.map(idOf) };
        }
        run = [];
      };
      for (let k = 1; k <= x.n; k++) {
        if ((x.off || []).includes(k) || !free(idOf(k))) flush(); else run.push(k);
        if ((x.gaps || []).includes(k)) flush();
      }
      flush();
    });
    if (!best) { msg.className = 'warn'; msg.textContent = 'Không còn ' + want + ' ' + (type === 'sweetbox' ? 'cặp ghế đôi' : 'ghế') + ' liền nhau loại này. Thử ít ghế hơn hoặc loại khác.'; return; }
    selectedSeats.forEach(s => { const el = seatEl(s.id); if (el) el.classList.remove('s'); });
    selectedSeats = best.ids.map(id => ({ id, type: sType(id), price: seatPrice(id) }));
    best.ids.forEach(id => seatEl(id).classList.add('s'));
    updateSummary();
    drawView(best.ids[Math.floor((want - 1) / 2)]);
    const first = document.querySelector('.r i[data-id="' + best.ids[0] + '"]');
    if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    msg.className = 'ok';
    msg.textContent = 'Đã chọn ' + best.ids.join(', ');
  };
}

async function markTakenSeats() {
  if (!window.Pay || !Pay.getTakenSeats) return;
  if (!SHOWTIME) return;
  const key = SHOWTIME.id;
  const taken = await Pay.getTakenSeats(key), lost = [];
  taken.forEach(t => {
    const el = document.querySelector('.r i[data-id="' + t.seat + '"]');
    if (!el || el.classList.contains('x') || el.classList.contains('h')) return;
    el.classList.remove('s');
    el.classList.add(t.status === 'SOLD' ? 'x' : 'h');
    el.title = t.status === 'SOLD' ? 'Đã bán' : 'Đang có người giữ';
    const k = selectedSeats.findIndex(s => s.id === t.seat);
    if (k > -1) { selectedSeats.splice(k, 1); lost.push(t.seat); }
  });
  if (lost.length) {
    const msg = document.getElementById('ap-msg');
    msg.className = 'warn';
    msg.textContent = 'Ghế ' + lost.join(', ') + ' vừa có người khác giữ hoặc đã bán. Vui lòng chọn ghế khác.';
  }
  if (taken.length) updateSummary();
}

// Trang ghế luôn gắn với một suất chiếu thật: seats.html?showtime=<id>
(async function init() {
  const id = new URLSearchParams(location.search).get('showtime');
  SHOWTIME = await Pay.requireShowtime(id);
  if (!SHOWTIME) return;
  const mv = Pay.getMovie(SHOWTIME.movie_key), back = Pay.flowUrls(SHOWTIME).booking;
  Pay.flowHead({
    title: mv.shortTitle || mv.title, age: mv.age, back, steps: [back],
    sub: [SHOWTIME.time + ' ' + SHOWTIME.date_label, SHOWTIME.cinema, SHOWTIME.room].filter(Boolean).join(' · ')
  });
  document.getElementById('si-poster').src = mv.poster;
  document.getElementById('si-title').textContent = mv.shortTitle || mv.title;
  document.getElementById('si-facts').innerHTML = [['Giờ chiếu', SHOWTIME.time], ['Kết thúc', SHOWTIME.end_time], ['Ngày', SHOWTIME.date_label], ['Rạp', SHOWTIME.cinema], ['Phòng', String(SHOWTIME.room || '').replace(/^Phòng /, '')], ['Định dạng', SHOWTIME.format]]
    .filter(([, v]) => v).map(([k, v]) => '<dt>' + k + '</dt><dd>' + String(v).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]) + '</dd>').join('');
  document.getElementById('si-back').href = back;
  document.getElementById('seat-info').hidden = false;
  PRICES = SHOWTIME.prices;
  if (SHOWTIME.layout) LAYOUT = SHOWTIME.layout;
  const pr = await Pay.pricing();
  if (pr && pr.ticket_types) TYPES = pr.ticket_types;
  await pickOnlineTypes();
  renderAgeWarn();
  ['standard', 'vip', 'sweetbox'].forEach(t => { const el = document.getElementById('lg-' + t); if (el) el.textContent = Pay.vnd(PRICES[t]); });
  renderGrid();
  setupAutoPick();
  restoreSeats();
  markTakenSeats();
})();
setInterval(markTakenSeats, 15000);
