// js/admin-ban-ve.js - Đợt 12: bán vé tại quầy, ca bán vé và giao combo (khóa luận MH-05, MH-06, MH-12)
// Nạp TRƯỚC js/admin.js: file này chỉ khai báo hàm, dùng api / post / act / esc / uiDialog… của admin.js lúc chạy.
// Giá tiền trên màn hình luôn do máy chủ báo (sale_quote); trình duyệt không tự cộng.
const BV = { board: null, date: '', show: null, seats: new Set(), types: {}, papers: false, phone: '', combos: {}, voucher: '', member: null, points: 0, quote: null, quoteErr: '', sale: null, saleEndsAt: 0, method: 'CASH', seq: 0, qseq: 0, last: null };
const bvId = (id) => document.getElementById(id);
const bvSeatClass = { standard: 'thường', vip: 'VIP', sweetbox: 'ghế đôi' };
const bvClock = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');

function bvResetSale() {
  Object.assign(BV, { show: null, types: {}, papers: false, phone: '', combos: {}, voucher: '', member: null, points: 0, quote: null, quoteErr: '', sale: null, method: 'CASH' });
  BV.seats = new Set();
}

async function initBanVe() {
  const seq = ++BV.seq;
  try {
    const d = await api('admin?action=sale_board' + (BV.date ? '&date=' + BV.date : ''));
    if (seq !== BV.seq) return;
    BV.board = d; BV.date = d.date;
    if (!d.shift) { bvResetSale(); return renderOpenShift(); }
    bvId('bv-noshift').hidden = true; bvId('bv-main').hidden = false;
    renderShiftBar(); renderShows(); renderShiftOrders();
    if (!BV.sale && !BV.show) renderSale();
  } catch (e) {
    if (seq !== BV.seq) return;
    bvId('bv-main').hidden = true; bvId('bv-noshift').hidden = false;
    bvId('bv-noshift').innerHTML = `<div class="alert danger">Không tải được màn hình bán vé: ${esc(e.message)} <button type="button" class="btn" data-on-click="initBanVe()">Thử lại</button></div>`;
  }
}

// ---------------- Ca bán vé ----------------
async function renderOpenShift() {
  bvId('bv-main').hidden = true;
  const box = bvId('bv-noshift');
  box.hidden = false;
  if (bvId('os-cinema')) return; // đang điền dở
  let cinemas = [];
  try { cinemas = (await api('catalog?action=cinemas')).cinemas; } catch (e) { box.innerHTML = `<div class="alert danger">Không tải được danh sách rạp: ${esc(e.message)}</div>`; return; }
  let saved = null; try { saved = localStorage.getItem('beta_qc_cinema'); } catch (e) {}
  box.innerHTML = `<div class="card" style="max-width: 560px;">
      <h2>Mở ca bán vé <small>mỗi nhân viên một ca mở; doanh thu trong ca gắn với tài khoản của bạn</small></h2>
      <form class="form-grid" data-on-submit="event.preventDefault(); openShift()">
        <label>Rạp làm việc<select id="os-cinema" required>${cinemas.map(c => `<option value="${esc(c.id)}" ${c.id === saved ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label>Tiền mặt đầu ca (đ)<input id="os-cash" type="number" min="0" step="1000" inputmode="numeric" required placeholder="vd: 1000000"></label>
        <button class="btn primary lg">Mở ca</button>
      </form></div>`;
}
function openShift() {
  return act(async () => {
    const cinema = val('os-cinema');
    await post('shift_open', { cinema_id: cinema, opening_cash: val('os-cash') });
    try { localStorage.setItem('beta_qc_cinema', cinema); } catch (e) {}
    bvId('bv-noshift').innerHTML = '';
    await initBanVe();
  }, 'Đã mở ca. Chọn suất chiếu để bán vé.');
}
function renderShiftBar() {
  const s = BV.board.shift;
  bvId('bv-shift').innerHTML = `<span><b>Ca ${esc(s.code)}</b> · ${esc(s.cinema_name)}</span><span class="hint">mở lúc ${esc(t(s.opened_at))}</span>
    <span class="pill p-info">${s.order_count} đơn</span><span class="pill p-muted">Tiền mặt bán vé ${vnd(s.cash_sales)}</span><span class="pill p-muted">Thẻ ${vnd(s.card_sales)}</span>
    <span class="spacer" style="flex: 1;"></span><button type="button" class="btn" data-on-click="deliverComboDialog()"><i class="ph-popcorn" aria-hidden="true"></i> Giao combo đơn online</button>
    <button type="button" class="btn" data-on-click="surchargeDialog()"><i class="ph-ticket" aria-hidden="true"></i> Thu chênh lệch vé ưu đãi</button>
    <button type="button" class="btn danger" data-on-click="closeShift()"><i class="ph-lock" aria-hidden="true"></i> Đóng ca</button>`;
}
const shiftSummary = (s) => kvHtml([
  ['Tiền mặt đầu ca', vnd(s.opening_cash)], ['Tiền mặt bán vé', vnd(s.cash_sales)], ['Tiền mặt theo hệ thống', vnd(s.system_cash)],
  s.counted_cash != null && ['Tiền mặt kiểm đếm', vnd(s.counted_cash)], s.cash_diff != null && ['Chênh lệch tiền mặt', diffHtml(s.cash_diff)],
  ['Tiền thẻ theo hệ thống', vnd(s.card_sales)], s.pos_total != null && ['Tổng trên phiếu POS', vnd(s.pos_total)], s.card_diff != null && ['Chênh lệch thẻ', diffHtml(s.card_diff)]]);
const diffHtml = (n) => !Number(n) ? '<span style="color: var(--ok-text);">0đ (khớp)</span>' : `<span style="color: var(--danger-text);">${Number(n) > 0 ? 'thừa ' : 'thiếu '}${vnd(Math.abs(n))}</span>`;
function closeShift() {
  return act(async () => {
    const money = (v) => (/^\d+$/.test(v) ? '' : 'Nhập số tiền từ 0 trở lên');
    const r = await uiDialog({ title: 'Đóng ca ' + BV.board.shift.code, confirmLabel: 'Đóng ca', danger: true, body: 'Đếm tiền trong két (gồm cả tiền đầu ca) và cộng phiếu POS trước khi nhập. Đóng rồi không mở lại được; Kế toán sẽ đối soát.',
      fields: [{ name: 'cash', label: 'Tiền mặt kiểm đếm (đ)', required: true, inputmode: 'numeric', validate: money }, { name: 'pos', label: 'Tổng tiền thẻ trên phiếu POS (đ)', value: '0', required: true, inputmode: 'numeric', validate: money },
        { name: 'note', label: 'Ghi chú (nếu có chênh lệch, ghi lý do)', multiline: true, maxlength: 500 }] });
    if (!r) return CANCEL;
    const { shift } = await post('shift_close', { counted_cash: r.cash, pos_total: r.pos, note: r.note });
    bvResetSale();
    await uiDialog({ title: 'Đã đóng ca ' + shift.code, body: shiftSummary(shift), hideCancel: true, confirmLabel: 'Xong' });
    await initBanVe();
  });
}
function renderShiftOrders() {
  const rows = (BV.board.shift.orders || []).slice().reverse();
  bvId('bv-orders').innerHTML = rows.length ? `<table><thead><tr><th>Giờ</th><th>Mã đơn</th><th>Suất</th><th>Ghế</th><th>Tổng tiền</th><th>Thu bằng</th><th></th></tr></thead><tbody>${rows.map(o => `<tr>
      <td>${esc(new Date(o.at).toLocaleTimeString('vi-VN', { hour12: false, hour: '2-digit', minute: '2-digit' }))}</td><td class="mono">${esc(o.code)}</td><td>${esc(o.show_time)} ${esc(o.show_date)}</td><td>${esc(o.seats.join(', '))}</td><td><b>${vnd(o.total)}</b></td>
      <td>${o.pay_method ? esc(o.pay_method === 'CASH' ? 'Tiền mặt' : 'Thẻ · ' + o.pos_ref) : pill('Chờ thu tiền', 'warn')}${o.pay_method && !['CONFIRMED', 'CONFIRMED_LATE'].includes(o.status) ? '<div>' + pill(o.status_label, 'info') + '</div>' : ''}</td>
      <td>${o.status === 'PENDING' ? `<button type="button" class="btn warn" data-on-click="resumeSale('${esc(o.code)}')">Thu tiền</button>` : ['CONFIRMED', 'CONFIRMED_LATE'].includes(o.status) ? `<button type="button" class="btn" data-on-click="reprintTicket('${esc(o.code)}')"><i class="ph-printer" aria-hidden="true"></i> In lại</button>` : ''}</td></tr>`).join('')}</tbody></table>`
    : '<div class="empty">Chưa bán đơn nào trong ca này.</div>';
  const extra = BV.board.shift.surcharges || [];
  if (extra.length) bvId('bv-orders').innerHTML += `<h3 class="section-title">Thu chênh lệch vé ưu đãi</h3><table><thead><tr><th>Giờ</th><th>Mã đơn</th><th>Ghế</th><th>Số tiền</th><th>Thu bằng</th></tr></thead><tbody>${extra.map(o => `<tr><td>${esc(new Date(o.at).toLocaleTimeString('vi-VN', { hour12: false, hour: '2-digit', minute: '2-digit' }))}</td><td class="mono">${esc(o.code)}</td><td>${esc(o.seats.join(', '))}</td><td><b>${vnd(o.amount)}</b></td><td>${esc(o.method === 'CASH' ? 'Tiền mặt' : 'Thẻ · ' + o.pos_ref)}</td></tr>`).join('')}</tbody></table>`;
}

// ---------------- Chọn suất, ghế ----------------
function bvDate(d) { BV.date = d; if (!BV.sale) { bvResetSale(); renderSale(); } initBanVe(); }
function renderShows() {
  const now = Date.now(), d = BV.board;
  bvId('bv-date').value = d.date; bvId('bv-date').min = d.today;
  const list = d.showtimes.filter(s => new Date(d.date + 'T' + s.time + ':00+07:00').getTime() > now);
  bvId('bv-shows').innerHTML = list.length ? list.map(s => `<button type="button" class="bv-show ${BV.show && BV.show.id === s.id ? 'on' : ''}" aria-pressed="${!!(BV.show && BV.show.id === s.id)}" data-on-click="pickShow('${esc(s.id)}')" ${s.seats_free ? '' : 'disabled'}>
      <b>${esc(s.time)}</b><span>${esc(s.movie)}${s.age ? ' · ' + esc(s.age) : ''}<small>${esc([s.room, s.format].filter(Boolean).join(' · '))}</small></span><em>${s.seats_free ? 'còn ' + s.seats_free : 'hết ghế'}</em></button>`).join('')
    : '<div class="empty">Không còn suất nào mở bán trong ngày này.</div>';
}
async function pickShow(id) {
  if (BV.sale) return toast('Thu tiền hoặc hủy đơn đang chờ trước khi chọn suất khác', 'warn');
  try {
    const r = await api('admin?action=sale_show&id=' + encodeURIComponent(id));
    const { member, phone } = BV;
    bvResetSale();
    Object.assign(BV, { member, phone, last: null, show: { id, st: r.showtime, taken: new Set(r.taken.map(x => x.seat)), types: r.ticket_types, combos: r.combos, point_value: r.point_value, max_share: r.max_share } });
    renderShows(); renderSale();
  } catch (e) { toast(e.message, 'danger'); }
}
// Cập nhật ghế vừa bị khách khác giữ (trong lúc nhân viên chưa bấm lập đơn)
async function bvRefreshSeats() {
  if (!BV.show || BV.sale) return;
  const id = BV.show.id;
  try {
    const r = await api('admin?action=sale_show&id=' + encodeURIComponent(id));
    if (!BV.show || BV.show.id !== id || BV.sale) return;
    BV.show.taken = new Set(r.taken.map(x => x.seat));
    const lost = [...BV.seats].filter(s => BV.show.taken.has(s));
    lost.forEach(s => BV.seats.delete(s));
    renderSeats();
    if (lost.length) { toast('Ghế ' + lost.join(', ') + ' vừa được khách khác giữ', 'warn'); bvQuote(); }
  } catch (e) { /* lượt sau thử lại */ }
}
function renderSeats() {
  const box = bvId('bv-seats'); if (!box) return;
  const L = BV.show.st.layout || BetaCatalog.DEFAULT_LAYOUT, by = {};
  for (const s of BetaCatalog.seatsOf(L)) (by[s.row] = by[s.row] || {})[s.k] = s;
  const focus = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.seat : null;
  box.innerHTML = '<div class="bv-screen">MÀN HÌNH</div>' + L.rows.map(x => {
    let h = `<div class="bv-row"><span class="bv-r">${esc(x.r)}</span>`;
    for (let k = 1; k <= x.n; k++) {
      const s = (by[x.r] || {})[k];
      if (!s) h += '<span class="bv-gap"></span>';
      else {
        const taken = BV.show.taken.has(s.id), on = BV.seats.has(s.id);
        h += `<button type="button" class="bv-seat ${s.type} ${on ? 'on' : ''}" data-seat="${esc(s.id)}" aria-pressed="${on}" aria-label="Ghế ${esc(s.id)}, ${bvSeatClass[s.type]}${taken ? ', đã có người' : ''}" ${taken ? 'disabled' : ''} data-on-click="toggleSaleSeat('${esc(s.id)}')">${esc(s.type === 'sweetbox' ? s.id : k)}</button>`;
      }
      if ((x.gaps || []).includes(k)) h += '<span class="bv-gap"></span>';
    }
    return h + '</div>';
  }).join('');
  if (focus) { const b = box.querySelector(`[data-seat="${focus}"]`); if (b) b.focus(); }
}
function toggleSaleSeat(id) {
  if (BV.sale) return;
  if (BV.seats.has(id)) BV.seats.delete(id);
  else { if (BV.seats.size >= BetaCatalog.MAX_SEATS) return toast('Mỗi đơn tối đa ' + BetaCatalog.MAX_SEATS + ' ghế', 'warn'); BV.seats.add(id); }
  const max = [...BV.seats].filter(s => BetaCatalog.seatType(s, BV.show.st.layout) !== 'sweetbox').length;
  let n = 0; for (const k of Object.keys(BV.types)) { BV.types[k] = Math.max(0, Math.min(BV.types[k], max - n)); n += BV.types[k]; }
  renderSeats(); renderExtras(); bvQuote();
}

// ---------------- Loại vé, combo, thành viên, voucher ----------------
const stepper = (kind, k, n, label) => `<span class="bv-step" role="group" aria-label="${esc(label)}"><button type="button" class="btn" aria-label="Bớt ${esc(label)}" data-on-click="bvStep('${kind}', '${esc(k)}', -1)">−</button><b aria-live="polite">${n}</b><button type="button" class="btn" aria-label="Thêm ${esc(label)}" data-on-click="bvStep('${kind}', '${esc(k)}', 1)">+</button></span>`;
function renderExtras() {
  const box = bvId('bv-extras'); if (!box) return;
  const S = BV.show;
  box.innerHTML = `<h3 class="section-title">Loại vé ưu đãi</h3>${S.st.no_concession ? '<div class="hint">Suất chiếu sớm / đặc biệt không bán vé ưu đãi.</div>' : ''}${Object.entries(S.types).filter(([k]) => k !== 'ADULT').map(([k, x]) => `<div class="bv-line"><span>${esc(x.label)}<small>giảm ${vnd(x.off)}/ghế${x.note ? ' · ' + esc(x.note) : ''}</small></span>${stepper('types', k, BV.types[k] || 0, x.label)}</div>`).join('')}
    ${bvSpecial() ? `<label class="bv-line"><span><b>Đã kiểm tra giấy tờ</b><small>Khách không có giấy tờ hợp lệ thì bỏ vé ưu đãi, tính giá người lớn</small></span><input id="bv-papers" type="checkbox" ${BV.papers ? 'checked' : ''} data-on-change="bvPapers(this.checked)"></label>` : ''}
    <h3 class="section-title">Combo bắp nước</h3>${Object.entries(S.combos).map(([k, c]) => `<div class="bv-line"><span>${esc(c.name)}<small>${vnd(c.price)}</small></span>${stepper('combos', k, BV.combos[k] || 0, c.name)}</div>`).join('') || '<div class="hint">Chưa có combo đang bán.</div>'}`;
}
const bvSpecial = () => Object.values(BV.types).some(n => n > 0);
function bvPapers(on) { BV.papers = on; renderTotals(); }
function bvStep(kind, k, d) {
  const obj = BV[kind], next = (obj[k] || 0) + d;
  if (next < 0) return;
  if (kind === 'combos' && next > BetaCatalog.MAX_COMBO_QTY) return;
  if (kind === 'types' && d > 0) {
    const normal = [...BV.seats].filter(s => BetaCatalog.seatType(s, BV.show.st.layout) !== 'sweetbox').length;
    if (Object.values(BV.types).reduce((a, b) => a + b, 0) >= normal) return toast('Số vé ưu đãi không vượt quá số ghế thường / VIP đã chọn', 'warn');
  }
  obj[k] = next;
  if (kind === 'types') BV.papers = false; // đổi vé ưu đãi thì kiểm tra lại giấy tờ
  renderExtras();
  const b = document.querySelector(`#bv-extras [data-on-click="bvStep('${kind}', '${k}', ${d})"]`); if (b) b.focus();
  bvQuote();
}
async function findSaleMember() {
  const q = val('bv-member'); if (!q) return;
  try { BV.member = (await api('admin?action=sale_member&q=' + encodeURIComponent(q))).member; BV.points = 0; renderCart(); bvQuote(); }
  catch (e) { toast(e.message, 'danger'); }
}
function bvPhone(v) { BV.phone = v.trim(); }
function clearSaleMember() { BV.member = null; BV.points = 0; renderCart(); bvQuote(); }
function setSalePoints(v) { BV.points = Math.max(0, Math.floor(Number(v) || 0)); bvQuote(); }
function applySaleVoucher() { BV.voucher = val('bv-voucher').toUpperCase(); bvQuote(); }
const bvPayload = () => ({ showtime_id: BV.show.id, seats: [...BV.seats], ticket_types: BV.types, combos: BV.combos, voucher: BV.voucher || undefined, customer_id: BV.member ? BV.member.id : undefined, points: BV.points || undefined });
async function bvQuote() {
  const seq = ++BV.qseq;
  BV.quoteErr = '';
  if (!BV.show || !BV.seats.size) { BV.quote = null; return renderTotals(); }
  try { const r = await post('sale_quote', bvPayload()); if (seq !== BV.qseq) return; BV.quote = r.quote; }
  catch (e) { if (seq !== BV.qseq) return; BV.quote = null; BV.quoteErr = e.message; }
  renderTotals();
}

// ---------------- Khung bán vé ----------------
function renderSale() {
  const box = bvId('bv-sale');
  if (BV.sale) return renderPay();
  if (!BV.show) {
    box.innerHTML = BV.last ? `<div class="alert info">Đã xuất vé đơn <span class="mono">${esc(BV.last.code)}</span>${BV.last.change ? ' · tiền thừa trả khách <b>' + vnd(BV.last.change) + '</b>' : ''}. <button type="button" class="btn" data-on-click="reprintTicket('${esc(BV.last.code)}')"><i class="ph-printer" aria-hidden="true"></i> In lại vé</button></div><div class="empty">Chọn suất chiếu để bán đơn tiếp theo.</div>`
      : '<div class="empty">Chọn suất chiếu ở danh sách để bắt đầu bán vé.</div>';
    return;
  }
  const st = BV.show.st;
  box.innerHTML = `<h2>${esc(st.movie ? st.movie.title : st.movie_key)} <small>${esc(st.time)} · ${esc(st.date_label)} · ${esc(st.room || '')} · ${esc(st.format || '')}</small></h2>
    ${st.movie && /^(K|T\d+)$/i.test(st.movie.age || '') ? `<div class="alert warn">Phim ${esc(st.movie.age)}: ${/^K$/i.test(st.movie.age) ? 'khách dưới 13 tuổi phải đi cùng cha, mẹ hoặc người giám hộ' : 'chỉ bán cho khách từ đủ ' + esc(st.movie.age.slice(1)) + ' tuổi, kiểm tra giấy tờ khi cần'}.</div>` : ''}
    <div id="bv-seats" class="bv-seats" role="group" aria-label="Sơ đồ ghế"></div>
    <div class="bv-legend"><span><i class="standard"></i>Thường ${vnd(st.prices.standard)}</span><span><i class="vip"></i>VIP ${vnd(st.prices.vip)}</span><span><i class="sweetbox"></i>Ghế đôi ${vnd(st.prices.sweetbox)}</span><span><i class="on"></i>Đang chọn</span><span><i class="taken"></i>Đã có người</span></div>
    <div class="grid2"><div id="bv-extras"></div><div id="bv-cart"></div></div>`;
  renderSeats(); renderExtras(); renderCart();
}
function renderCart() {
  const box = bvId('bv-cart'); if (!box) return;
  const m = BV.member;
  box.innerHTML = `<h3 class="section-title">Thành viên Beta Club</h3>
    ${m ? `<div class="bv-line"><span><b>${esc(m.full_name)}</b><small>${esc(m.phone)} · ${esc(m.tier)} · ${numTxt(m.points)} điểm</small></span><button type="button" class="btn" data-on-click="clearSaleMember()">Bỏ chọn</button></div>
      <div class="bv-line"><span>Vé HSSV trực tuyến<small>${m.student_until ? 'đã xác minh thẻ, dùng đến ' + esc(dmy(m.student_until)) : 'chưa xác minh thẻ'}</small></span><button type="button" class="btn" data-on-click="verifyStudentCard()">${m.student_until ? 'Xác minh lại' : 'Xác minh thẻ'}</button></div>
      ${m.birthday_gift ? `<div class="bv-line"><span>Combo sinh nhật<small>${m.birthday_gift.taken ? 'đã nhận năm nay' : 'sinh ngày ' + esc(dmy(m.birthday_gift.birthday)) + ', chưa nhận năm nay'}</small></span>${m.birthday_gift.taken ? '' : '<button type="button" class="btn" data-on-click="giveBirthdayCombo()">Tặng combo</button>'}</div>` : ''}
      ${m.points ? `<label class="bv-line"><span>Dùng điểm<small>1 điểm = ${vnd(BV.show.point_value)}, tối đa ${Math.round(BV.show.max_share * 100)}% giá trị đơn</small></span><input id="bv-points" type="number" min="0" max="${m.points}" value="${BV.points || ''}" placeholder="0" style="width: 90px;" data-on-change="setSalePoints(this.value)"></label>` : ''}`
      : `<form class="toolbar" data-on-submit="event.preventDefault(); findSaleMember()"><input id="bv-member" aria-label="Số điện thoại hoặc email thành viên" placeholder="SĐT hoặc email đã đăng ký" style="flex: 1; min-width: 0;" autocomplete="off"><button class="btn">Tìm</button></form>`}
    ${m ? '' : `<label class="bv-line"><span>Số điện thoại khách<small>để gọi báo nếu suất chiếu bị hủy; khách không cho thì để trống</small></span><input id="bv-phone" type="tel" inputmode="tel" value="${esc(BV.phone)}" placeholder="09…" style="width: 140px;" autocomplete="off" data-on-input="bvPhone(this.value)"></label>`}
    <h3 class="section-title">Mã giảm giá</h3>
    <form class="toolbar" data-on-submit="event.preventDefault(); applySaleVoucher()"><input id="bv-voucher" aria-label="Mã giảm giá" value="${esc(BV.voucher)}" placeholder="Nhập mã" style="flex: 1; min-width: 0; text-transform: uppercase;" autocomplete="off"><button class="btn">Áp dụng</button></form>
    <div id="bv-totals"></div>`;
  renderTotals();
}
function renderTotals() {
  const box = bvId('bv-totals'); if (!box) return;
  const q = BV.quote;
  box.innerHTML = `<h3 class="section-title">Tổng tiền</h3>${q ? kvHtml([
    ['Ghế', esc(q.seats.map(s => s.id).join(', '))], ['Tiền vé', vnd(q.seat_total)], q.combo_total && ['Combo', vnd(q.combo_total)],
    q.discount && ['Mã ' + q.voucher, '−' + vnd(q.discount)], q.points_discount && ['Điểm đã dùng (' + numTxt(q.points_used) + ')', '−' + vnd(q.points_discount)]]) : ''}
    ${BV.quoteErr ? `<div class="alert danger" role="alert">${esc(BV.quoteErr)}</div>` : ''}
    <div class="bv-total"><span>Khách phải trả</span><b>${q ? vnd(q.total) : '—'}</b></div>
    <button type="button" class="btn primary lg block" data-on-click="createSale()" ${q && !(bvSpecial() && !BV.papers) ? '' : 'disabled'}>Giữ ghế và thu tiền</button>
    ${q && bvSpecial() && !BV.papers ? '<div class="hint">Đánh dấu "Đã kiểm tra giấy tờ" để bán vé ưu đãi.</div>' : ''}`;
}
function createSale() {
  return act(async () => {
    try { bvStartPay((await post('sale_create', { ...bvPayload(), papers_ok: BV.papers, phone: BV.member ? undefined : BV.phone || undefined, total: BV.quote.total })).sale); }
    catch (e) { bvRefreshSeats(); bvQuote(); throw e; }
    renderSale(); initBanVe();
  });
}
function bvStartPay(sale) { BV.sale = sale; BV.saleEndsAt = Date.now() + sale.seconds_left * 1000; BV.method = 'CASH'; }
async function resumeSale(code) {
  try {
    const { sale } = await api('admin?action=sale_reprint&code=' + encodeURIComponent(code));
    if (sale.status !== 'PENDING') { toast('Đơn ' + code + ': ' + sale.status_label, 'warn'); return initBanVe(); }
    bvResetSale(); bvStartPay(sale); renderShows(); renderSale();
    bvId('bv-sale').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { toast(e.message, 'danger'); initBanVe(); }
}

// ---------------- Thu tiền ----------------
function renderPay() {
  const s = BV.sale;
  bvId('bv-sale').innerHTML = `<h2>Thu tiền đơn <span class="mono">${esc(s.code)}</span> <small>còn giữ ghế <b id="bv-left"></b></small></h2>
    ${kvHtml([['Phim', esc(s.movie)], ['Suất', esc(`${s.show_time} ${s.show_date} · ${s.room || ''}`)], ['Ghế', esc(s.seats.map(x => x.id).join(', '))],
      s.combos.length && ['Combo', esc(s.combos.map(c => c.qty + ' × ' + c.name).join(', '))], ['Khách', esc(s.customer_name || '')]])}
    <div class="bv-total"><span>Khách phải trả</span><b>${vnd(s.total)}</b></div>
    <div class="chips" role="group" aria-label="Hình thức thu">
      <button type="button" class="chip ${BV.method === 'CASH' ? 'on' : ''}" aria-pressed="${BV.method === 'CASH'}" data-on-click="bvMethod('CASH')">Tiền mặt</button>
      <button type="button" class="chip ${BV.method === 'CARD' ? 'on' : ''}" aria-pressed="${BV.method === 'CARD'}" data-on-click="bvMethod('CARD')">Quẹt thẻ POS</button></div>
    <form class="form-grid" data-on-submit="event.preventDefault(); paySale()">
      ${BV.method === 'CASH' ? `<label>Tiền khách đưa (đ)<input id="bv-cash" type="number" min="0" step="1000" inputmode="numeric" value="${s.total}" required data-on-input="bvChange()"></label><div><div class="hint">Tiền thừa trả khách</div><b id="bv-change" style="font-size: 20px;"></b></div>`
        : '<label>Mã chuẩn chi trên phiếu POS<input id="bv-pos" class="mono" maxlength="40" required autocomplete="off"></label>'}
      <button class="btn ok lg">Đã thu đủ – xuất vé</button><button type="button" class="btn danger lg" data-on-click="cancelSale()">Hủy đơn</button>
    </form>`;
  bvChange(); bvTick();
  const f = bvId('bv-cash') || bvId('bv-pos'); if (f) { f.focus(); if (f.select) f.select(); }
}
function bvMethod(m) { BV.method = m; renderPay(); }
function bvChange() { const i = bvId('bv-cash'); if (!i) return; const d = Number(i.value) - BV.sale.total; bvId('bv-change').textContent = d >= 0 ? vnd(d) : 'thiếu ' + vnd(-d); bvId('bv-change').style.color = d >= 0 ? '' : 'var(--danger-text)'; }
function bvTick() {
  if (!BV.sale) return;
  const left = Math.max(0, Math.round((BV.saleEndsAt - Date.now()) / 1000));
  const el = bvId('bv-left'); if (el) el.textContent = bvClock(left);
  if (!left && !acting) { toast('Đơn ' + BV.sale.code + ' hết thời gian giữ ghế. Lập đơn mới.', 'warn', 0); bvResetSale(); renderSale(); initBanVe(); }
}
function paySale() {
  return act(async () => {
    let sale;
    try { sale = (await post('sale_pay', { code: BV.sale.code, method: BV.method, cash_received: BV.method === 'CASH' ? val('bv-cash') : undefined, pos_ref: BV.method === 'CARD' ? val('bv-pos') : undefined })).sale; }
    catch (e) {
      // Mất kết nối giữa chừng: đơn có thể đã xuất vé, hỏi lại máy chủ trước khi cho thu lần nữa
      const again = await api('admin?action=sale_reprint&code=' + encodeURIComponent(BV.sale.code)).catch(() => null);
      if (!again || !again.sale.barcode) throw e;
      sale = again.sale;
    }
    bvResetSale(); BV.last = sale;
    renderSale(); await initBanVe();
    if (!sale.barcode) { toast('Đơn ' + sale.code + ': ' + sale.status_label, 'warn', 0); return; }
    printTicket(sale);
  });
}
function cancelSale() {
  return act(async () => {
    if (!(await uiConfirm({ title: 'Hủy đơn ' + BV.sale.code + '?', body: 'Ghế được nhả ngay để bán cho khách khác.', confirmLabel: 'Hủy đơn', cancelLabel: 'Quay lại', danger: true }))) return CANCEL;
    await post('sale_cancel', { code: BV.sale.code });
    bvResetSale(); renderSale(); await initBanVe();
  }, 'Đã hủy đơn, ghế được nhả');
}

// ---------------- In vé (khổ giấy nhiệt 80mm) ----------------
function ticketHtml(s) {
  const type = (x) => (x.type && x.type !== 'ADULT' && x.type !== 'COUPLE' ? ' (' + ((BetaCatalog.TICKET_TYPES[x.type] || {}).label || x.type) + ')' : '');
  const row = (a, b) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`;
  return `<div class="tk"><h1>BETA CINEMAS</h1><p>${esc(s.cinema)}</p><h2>${esc(s.movie)}${s.age ? ' (' + esc(s.age) + ')' : ''}</h2>
    <p><b>${esc(s.show_time)} · ${esc(s.show_date)}</b><br>${esc([s.room, s.format].filter(Boolean).join(' · '))}</p>
    <p class="tk-seat">Ghế ${esc(s.seats.map(x => x.id).join(', '))}</p>
    <table data-rt="1">${s.seats.map(x => row('Vé ' + x.id + type(x), vnd(x.price))).join('')}${s.combos.map(c => row(c.qty + ' × ' + c.name, vnd(c.amount))).join('')}
      ${s.voucher ? row('Mã giảm giá', s.voucher) : ''}${s.points_used ? row('Điểm đã dùng', numTxt(s.points_used)) : ''}<tr class="tk-sum"><td>Tổng cộng</td><td>${vnd(s.total)}</td></tr>
      ${s.pay_method === 'CASH' ? row('Khách đưa', vnd(s.cash_received)) + row('Tiền thừa', vnd(s.change)) : row('Thẻ, mã POS', s.pos_ref || '')}</table>
    <div class="tk-bar">${BetaBarcode.svg(s.barcode, { height: 60 })}</div><p class="mono">${esc(s.code)}</p>
    <p>${esc(t(s.paid_at))} · ${esc(s.sold_by || '')}</p><p>Đưa mã vạch này cho nhân viên soát vé khi vào phòng chiếu.</p></div>`;
}
function printTicket(sale) {
  bvId('print-area').innerHTML = ticketHtml(sale);
  uiDialog({ title: 'Đã xuất vé ' + sale.code, body: ticketHtml(sale), confirmLabel: 'In vé', cancelLabel: 'Đóng' }).then(r => { if (!r) return; document.body.classList.add('in-ve'); window.print(); document.body.classList.remove('in-ve'); });
}
async function reprintTicket(code) {
  try { printTicket((await api('admin?action=sale_reprint&code=' + encodeURIComponent(code))).sale); }
  catch (e) { toast(e.message, 'danger'); }
}

// ---------------- Giao combo cho đơn mua online ----------------
function deliverComboDialog() {
  return act(async () => {
    const code = await uiPrompt({ title: 'Giao combo cho đơn mua online', label: 'Quét mã vạch hoặc nhập mã đơn', required: true, confirmLabel: 'Kiểm tra' });
    if (!code) return CANCEL;
    const { order: o } = await post('combo_deliver', { code });
    const ok = await uiConfirm({ title: 'Giao combo cho đơn ' + o.code + '?', confirmLabel: 'Đã giao cho khách',
      body: kvHtml([['Món', '<b>' + esc(o.items.map(x => x.qty + ' × ' + x.name).join(', ')) + '</b>'], ['Khách', esc(o.customer_name || '')], o.seats.length && ['Suất / ghế', esc(`${o.show_time} ${o.show_date} · ${o.seats.join(', ')}`)]]) + '<p class="hint">Mỗi đơn chỉ giao một lần.</p>' });
    if (!ok) return CANCEL;
    await post('combo_deliver', { code, confirm: true });
  }, 'Đã ghi nhận giao combo');
}

// ---------------- Đợt 14: thẻ HSSV, chênh lệch vé ưu đãi ----------------
function verifyStudentCard() {
  const m = BV.member;
  return act(async () => {
    const y = new Date().getFullYear();
    const r = await uiDialog({ title: 'Xác minh thẻ học sinh, sinh viên', confirmLabel: 'Xác minh', body: 'Thành viên: <b>' + esc(m.full_name) + '</b>. Xem thẻ thật của khách, không chụp và không lưu ảnh thẻ.', fields: [
      { name: 'match', label: 'Họ tên và ảnh trên thẻ', value: '', options: [['', 'Chọn kết quả đối chiếu'], ['1', 'Đúng khách này'], ['0', 'Không đúng']], validate: (v) => (v === '1' ? '' : v === '0' ? 'Thẻ không đúng người thì không xác minh được' : 'Đối chiếu họ tên và ảnh trước') },
      { name: 'year', label: 'Năm hết hạn in trên thẻ', required: true, inputmode: 'numeric', placeholder: String(y), hint: 'Thẻ không in năm hết hạn: khách vẫn mua vé ưu đãi tại quầy, không mở ưu đãi trực tuyến', validate: (v) => (!/^\d{4}$/.test(v) ? 'Nhập năm gồm 4 số' : Number(v) < y ? 'Thẻ đã hết hạn' : '') }] });
    if (!r) return CANCEL;
    const { member } = await post('student_verify', { customer_id: m.id, name_ok: true, photo_ok: true, card_year: Number(r.year) });
    if (BV.member && BV.member.id === member.id) { BV.member.student_until = member.student_until; renderCart(); }
  }, 'Đã xác minh. Khách mua được vé HSSV trực tuyến.');
}
// Đợt 15 (ĐX-19): không lập đơn, không thu tiền, chỉ ghi đã nhận
function giveBirthdayCombo() {
  const m = BV.member;
  return act(async () => {
    const r = await uiDialog({ title: 'Tặng combo sinh nhật', confirmLabel: 'Đã giao combo', body: 'Thành viên: <b>' + esc(m.full_name) + '</b>, sinh ngày <b>' + esc(dmy(m.birthday_gift.birthday)) + '</b>. Xem giấy tờ có ngày sinh của khách. Quà không lập đơn và không thu tiền.', fields: [
      { name: 'match', label: 'Ngày sinh trên giấy tờ', value: '', options: [['', 'Chọn kết quả đối chiếu'], ['1', 'Đúng'], ['0', 'Không đúng']], validate: (v) => (v === '1' ? '' : v === '0' ? 'Ngày sinh không đúng thì không tặng quà' : 'Đối chiếu ngày sinh trước') },
      { name: 'combo', label: 'Combo giao cho khách', value: '', options: [['', 'Chọn combo'], ...Object.entries(BV.show.combos).map(([k, c]) => [k, c.name])], validate: (v) => (v ? '' : 'Chọn combo') }] });
    if (!r) return CANCEL;
    const { member } = await post('birthday_gift', { customer_id: m.id, id_ok: true, combo: r.combo });
    if (BV.member && BV.member.id === member.id) { BV.member.birthday_gift = member.birthday_gift; renderCart(); }
  }, 'Đã ghi nhận quà sinh nhật năm nay.');
}
function surchargeDialog() {
  return act(async () => {
    const code = await uiPrompt({ title: 'Thu chênh lệch vé ưu đãi', body: 'Dùng khi khách mua vé ưu đãi trực tuyến nhưng không có thẻ. Khách trả phần chênh lệch với giá người lớn rồi vào xem.', label: 'Quét mã vạch hoặc nhập mã đơn', required: true, confirmLabel: 'Kiểm tra' });
    if (!code) return CANCEL;
    const { order: o } = await post('surcharge', { code });
    const r = await uiDialog({ title: 'Thu ' + vnd(o.amount) + ' cho đơn ' + o.code, confirmLabel: 'Đã thu đủ', body: kvHtml([['Suất', esc(o.show_time + ' ' + o.show_date)], ...o.seats.map(s => ['Ghế ' + esc(s.seat) + ' · ' + esc(s.label), vnd(s.amount)])]), fields: [
      { name: 'method', label: 'Thu bằng', value: 'CASH', options: [['CASH', 'Tiền mặt'], ['CARD', 'Quẹt thẻ POS']] },
      { name: 'pos_ref', label: 'Mã chuẩn chi POS (khi quẹt thẻ)', maxlength: 40, validate: (v, f) => (f.elements.method.value === 'CARD' && v.length < 4 ? 'Nhập mã chuẩn chi trên phiếu POS' : '') }] });
    if (!r) return CANCEL;
    await post('surcharge', { code, confirm: true, amount: o.amount, ...r });
    await initBanVe();
  }, 'Đã thu chênh lệch. Khách quét lại vé để vào phòng chiếu.');
}

setInterval(bvTick, 1000);
setInterval(() => { if (TOKEN && ME && tab === 'banve' && !document.hidden && BV.board && BV.board.shift && !acting) { bvRefreshSeats(); if (!BV.sale) initBanVe(); } }, 20000);
