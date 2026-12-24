// js/admin-nghiep-vu.js - Đợt 12: phần nghiệp vụ theo khóa luận trong trang quản trị
//   Kế toán : đối soát ca bán vé, hoàn tiền tại quầy, chia doanh thu với nhà phát hành, hóa đơn điều chỉnh
//   Danh mục: nhà phát hành và hợp đồng, combo, hủy suất chiếu
//   CSKH    : suất đã hủy và khách cần liên hệ       Quản trị: tham số hệ thống
//   Tổng quan: doanh thu theo kênh bán, theo suất chiếu, đổi điểm
// Nạp TRƯỚC js/admin.js: chỉ khai báo hàm, dùng api / post / act / esc / uiDialog… của admin.js lúc chạy.
const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const nvTable = (head, rows, empty) => (rows.length ? `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>` : `<div class="empty">${empty}</div>`);
const nvErr = (id, e, retry) => { document.getElementById(id).innerHTML = `<div class="alert danger">${esc(e.message)} <button type="button" class="btn" data-on-click="nvRetry('${retry}')">Thử lại</button></div>`; };
function nvRetry(name) { window[name](); } // tên hàm truyền dạng chuỗi: data-on-* chỉ nhận tên hàm viết sẵn
const PAY_VI = { CASH: 'Tiền mặt', CARD: 'Thẻ' };

// ===================== KẾ TOÁN: ca bán vé =====================
const SHIFT_ST = { OPEN: ['Đang mở', 'info'], CLOSED: ['Chờ đối soát', 'warn'], RECONCILED: ['Đã đối soát', 'ok'] };
async function loadShifts() {
  if (!can('shift.view')) return;
  try {
    const st = val('sh-status');
    const r = await api('admin?action=shift_list&days=31' + (st ? '&status=' + st : ''));
    document.getElementById('kt-shifts').innerHTML = nvTable(['Ca', 'Nhân viên', 'Rạp', 'Mở / đóng', 'Tiền mặt (hệ thống / kiểm đếm)', 'Thẻ (hệ thống / POS)', 'Trạng thái', ''], r.shifts.map(s => `<tr class="${Number(s.cash_diff) || Number(s.card_diff) ? 'flag' : ''}">
        <td class="mono">${esc(s.code)}<div class="hint">${s.order_count || 0} đơn</div></td><td>${esc(s.staff_name)}</td><td>${esc(s.cinema_name)}</td><td>${esc(t(s.opened_at))}<div class="hint">${s.closed_at ? '→ ' + esc(t(s.closed_at)) : 'chưa đóng'}</div></td>
        <td>${vnd(s.system_cash)}${s.counted_cash != null ? ` / ${vnd(s.counted_cash)}<div>${diffHtml(s.cash_diff)}</div>` : ''}</td><td>${vnd(s.card_sales)}${s.pos_total != null ? ` / ${vnd(s.pos_total)}<div>${diffHtml(s.card_diff)}</div>` : ''}</td>
        <td>${pill(...SHIFT_ST[s.status])}${s.reconciled_by_name ? `<div class="hint">${esc(s.reconciled_by_name)}</div>` : ''}</td>
        <td><button type="button" class="btn ${s.status === 'CLOSED' ? 'primary' : ''}" data-on-click="openShiftDetail('${esc(s.code)}')">${s.status === 'CLOSED' && can('shift.reconcile') && s.staff_id !== r.me_id ? 'Đối soát' : 'Xem'}</button></td></tr>`),
      st === 'CLOSED' ? 'Không có ca nào chờ đối soát.' : 'Chưa có ca bán vé nào trong 31 ngày qua.');
  } catch (e) { nvErr('kt-shifts', e, 'loadShifts'); }
}
function openShiftDetail(code) {
  return act(async () => {
    const { shift: s } = await api('admin?action=shift_get&code=' + encodeURIComponent(code));
    const canDo = s.status === 'CLOSED' && can('shift.reconcile') && s.staff_id !== ME.id, off = Number(s.cash_diff) || Number(s.card_diff);
    const orders = (s.orders || []).filter(o => o.pay_method);
    const r = await uiDialog({
      title: (canDo ? 'Đối soát ca ' : 'Ca ') + s.code, hideCancel: !canDo, confirmLabel: canDo ? 'Xác nhận đối soát' : 'Đóng',
      body: `<div class="hint">${esc(s.staff_name)} · ${esc(s.cinema_name)} · ${esc(t(s.opened_at))}${s.closed_at ? ' → ' + esc(t(s.closed_at)) : ''}</div>${shiftSummary(s)}
        ${s.close_note ? `<p>Ghi chú của nhân viên: ${esc(s.close_note)}</p>` : ''}${s.explanation ? `<p>Giải trình: ${esc(s.explanation)}</p>` : ''}${s.status === 'CLOSED' && s.staff_id === ME.id ? '<p class="ret-note">Bạn là người đóng ca này, cần người khác đối soát.</p>' : ''}
        <details class="table-view"><summary>${orders.length} đơn trong ca</summary><div style="max-height: 240px; overflow: auto;">${nvTable(['Mã đơn', 'Thu bằng', 'Số tiền'], orders.map(o => `<tr><td class="mono">${esc(o.code)}</td><td>${esc(PAY_VI[o.pay_method])}${o.pos_ref ? ' · ' + esc(o.pos_ref) : ''}</td><td>${vnd(o.total)}</td></tr>`), 'Không có đơn.')}</div></details>`,
      fields: canDo ? [{ name: 'x', label: off ? 'Giải trình chênh lệch (bắt buộc)' : 'Ghi chú (tùy chọn)', multiline: true, required: !!off, minlength: off ? 5 : 0, maxlength: 500 }] : []
    });
    if (!r || !canDo) return CANCEL;
    await post('shift_reconcile', { code: s.code, explanation: r.x });
    await loadShifts(); loadAccSummary();
  }, 'Đã đối soát ca');
}

// ===================== KẾ TOÁN: hoàn tiền tại quầy (suất bị hủy) =====================
async function loadCounterRefunds() {
  if (!can('report.view')) return;
  try {
    const { refunds } = await api('admin?action=counter_refund_list');
    const wait = refunds.filter(r => r.status !== 'DONE'), done = refunds.filter(r => r.status === 'DONE');
    const row = (r) => `<tr><td class="mono">${esc(r.code)}</td><td class="mono"><a href="#" data-on-click="openOrder('${esc(r.order_code)}'); return false;">${esc(r.order_code)}</a><div class="hint">${esc(r.customer_name || '')}</div></td>
      <td>${esc(r.show_time)} ${esc(r.show_date)}<div class="hint">${esc(r.cinema)} · ghế ${esc(r.seats.join(', '))}</div></td><td><b>${vnd(r.amount)}</b></td><td>${esc(PAY_VI[r.counter_method])}${r.pos_ref ? `<div class="hint mono">POS ${esc(r.pos_ref)}</div>` : ''}</td>
      <td>${r.status === 'DONE' ? pill('Đã hoàn', 'ok') + `<div class="hint">${esc(r.refund_ref || '')} · ${esc(t(r.done_at))}</div>` : !can('refund.pay') ? pill('Chờ Kế toán hoàn', 'warn') : `<button type="button" class="btn ok" data-on-click="payCounterRefund('${esc(r.code)}', '${r.counter_method}', ${Number(r.amount)})">Xác nhận đã hoàn</button>`}</td></tr>`;
    const head = ['Hồ sơ', 'Đơn', 'Suất đã hủy', 'Số tiền', 'Đã thu bằng', ''];
    document.getElementById('kt-counter-refunds').innerHTML = nvTable(head, wait.map(row), 'Không có khoản nào chờ hoàn tại quầy.') + (done.length ? `<details class="table-view"><summary>Đã hoàn (${done.length})</summary>${nvTable(head, done.map(row), '')}</details>` : '');
  } catch (e) { nvErr('kt-counter-refunds', e, 'loadCounterRefunds'); }
}
function payCounterRefund(code, method, amount) {
  return act(async () => {
    const ref = await uiPrompt({ title: 'Xác nhận đã hoàn ' + vnd(amount), body: method === 'CASH' ? 'Khách mang vé đến quầy, nhận tiền mặt và ký phiếu chi. Tiền chi từ quỹ riêng, không lấy từ két của ca bán vé.' : 'Hoàn theo giao dịch gốc trên máy POS về đúng thẻ khách đã quẹt.',
      label: method === 'CASH' ? 'Số phiếu chi có chữ ký khách' : 'Mã giao dịch hoàn trên POS', required: true, minlength: 2, confirmLabel: 'Đã hoàn tiền' });
    if (ref === null) return CANCEL;
    await post('counter_refund_paid', { refund_code: code, refund_ref: ref });
    await loadCounterRefunds(); loadAccSummary();
  }, 'Đã ghi nhận hoàn tiền tại quầy');
}
function adjustInvoice(code) {
  return act(async () => {
    const no = await uiPrompt({ title: 'Hóa đơn điều chỉnh · ' + code, body: 'Suất chiếu bị hủy sau khi đã xuất hóa đơn. Lập hóa đơn điều chỉnh trên phần mềm hóa đơn, rồi nhập số tại đây; khách nhận email thông báo.', label: 'Số hóa đơn điều chỉnh', required: true, confirmLabel: 'Lưu' });
    if (no === null) return CANCEL;
    await post('invoice_adjust', { order_code: code, adjust_no: no });
    await loadInvoices(); loadAccSummary();
  }, 'Đã lưu hóa đơn điều chỉnh');
}

// ===================== KẾ TOÁN: chia doanh thu với nhà phát hành =====================
const shareQuery = () => `&from=${val('ds-from')}&to=${val('ds-to')}&distributor=${encodeURIComponent(val('ds-dist'))}`;
async function loadShare() {
  if (!can('share.view')) return;
  const f = document.getElementById('ds-from'), to = document.getElementById('ds-to');
  if (!to.value) { to.value = dbToday(); f.value = to.value.slice(0, 8) + '01'; }
  if (f.value > to.value) return toast('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc', 'warn');
  try {
    const r = await api('admin?action=share_report' + shareQuery()), S = r.summary, sel = document.getElementById('ds-dist'), keep = sel.value;
    sel.innerHTML = '<option value="">Tất cả nhà phát hành</option>' + r.distributors.map(d => `<option value="${esc(d.id)}" ${d.id === keep ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
    document.getElementById('ds-kpis').innerHTML = [[numTxt(S.tickets), 'Vé đã bán'], [vnd(S.revenue), 'Doanh thu vé'], [vnd(S.share), 'Phần nhà phát hành'], [vnd(S.keep), 'Phần rạp giữ lại']].map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join('');
    const pct = (x) => (x.rate == null ? '—' : pctTxt(x.rate * 100));
    document.getElementById('ds-table').innerHTML = (S.no_contract ? `<div class="alert warn">${S.no_contract} phim chưa gắn hợp đồng nên chưa tính được phần chia. Quản lý gắn hợp đồng ở Danh mục, mục Phim.</div>` : '')
      + nvTable(['Phim', 'Nhà phát hành / hợp đồng', 'Suất', 'Vé', 'Doanh thu vé', 'Tỷ lệ', 'Phần nhà phát hành', 'Phần rạp'], r.rows.map(x => `<tr>
        <td><b>${esc(x.title)}</b><details class="table-view"><summary>Chi tiết ${x.show_count} suất</summary>${x.shows.map(s => `<details><summary>${esc(s.time)} ${esc(dmy(s.date))} · ${esc(s.cinema)} · ${s.tickets} vé · ${vnd(s.revenue)}</summary><div class="hint">${s.orders.map(o => `<span class="mono">${esc(o.code)}</span> (${o.channel === 'QUAY' ? 'quầy' : 'online'}): ${o.seats.map(k => esc(k.id) + (k.price != null ? ' ' + vnd(k.price) : '')).join(', ')}`).join('<br>')}</div></details>`).join('')}</details></td>
        <td>${esc(x.distributor || 'Chưa gán')}<div class="hint">${esc(x.contract || 'chưa có hợp đồng')}</div></td><td>${x.show_count}</td><td>${numTxt(x.tickets)}</td><td>${vnd(x.revenue)}</td><td>${pct(x)}</td><td>${x.rate == null ? '—' : '<b>' + vnd(x.share) + '</b>'}</td><td>${x.rate == null ? '—' : vnd(x.revenue - x.share)}</td></tr>`), 'Không có vé nào có ngày chiếu trong kỳ.');
  } catch (e) { nvErr('ds-table', e, 'loadShare'); }
}
function downloadShare() { return downloadFile('admin?action=share_report&format=csv' + shareQuery(), 'chia-doanh-thu.csv'); }

// ===================== DANH MỤC: nhà phát hành, hợp đồng =====================
let DIST = { distributors: [], contracts: [], contract_statuses: {} };
const distName = (id) => (DIST.distributors.find(d => d.id === id) || {}).name || '';
async function loadDist() {
  try { DIST = await api('admin?action=dist_list'); } catch (e) { return nvErr('nph-table', e, 'loadDist'); }
  document.getElementById('nph-table').innerHTML = nvTable(['Nhà phát hành', 'Mã số thuế', 'Email', 'Trạng thái', ''], DIST.distributors.map(d => `<tr class="${d.active ? '' : 'inactive'}"><td><b>${esc(d.name)}</b></td><td class="mono">${esc(d.tax_code || '')}</td><td>${esc(d.email || '')}</td><td>${d.active ? pill('Đang hợp tác', 'ok') : pill('Ngừng', 'muted')}</td>
    <td><button type="button" class="btn" data-on-click="editDistributor('${esc(d.id)}')">Sửa</button></td></tr>`), 'Chưa có nhà phát hành. Thêm nhà phát hành trước, rồi thêm hợp đồng.');
  document.getElementById('hd-table').innerHTML = nvTable(['Số hợp đồng', 'Nhà phát hành', 'Ngày ký', 'Hiệu lực', 'Tỷ lệ chia', 'Trạng thái', ''], DIST.contracts.map(c => `<tr class="${c.status === 'HUY' ? 'inactive' : ''}"><td class="mono"><b>${esc(c.number)}</b></td><td>${esc(distName(c.distributor_id))}</td><td>${dmy(c.signed_at)}</td><td>${dmy(c.valid_from)} → ${dmy(c.valid_to)}</td><td>${pctTxt(c.share_rate * 100)}</td>
    <td>${pill(DIST.contract_statuses[c.status] || c.status, c.status === 'HIEU_LUC' ? 'ok' : 'muted')}${c.status === 'HIEU_LUC' && c.expired ? '<div class="ret-note">đã quá ngày hiệu lực</div>' : ''}</td><td>${c.status === 'HUY' ? '' : `<button type="button" class="btn" data-on-click="editContract('${esc(c.id)}')">Sửa</button>`}</td></tr>`), 'Chưa có hợp đồng phát hành.');
  fillMovieContract();
}
function editDistributor(id) {
  const d = DIST.distributors.find(x => x.id === id) || {};
  return act(async () => {
    const r = await uiDialog({ title: d.id ? 'Sửa nhà phát hành' : 'Thêm nhà phát hành', confirmLabel: 'Lưu', fields: [
      { name: 'name', label: 'Tên nhà phát hành', value: d.name, required: true, maxlength: 160 }, { name: 'tax_code', label: 'Mã số thuế', value: d.tax_code, inputmode: 'numeric', hint: '10 số, chi nhánh 10 số-3 số' },
      { name: 'email', label: 'Email nhận báo cáo', type: 'email', value: d.email }, { name: 'active', label: 'Trạng thái', value: String(d.active !== false), options: [['true', 'Đang hợp tác'], ['false', 'Ngừng']] }] });
    if (!r) return CANCEL;
    await post('distributor_save', { id: d.id, ...r }); await loadDist();
  }, 'Đã lưu nhà phát hành');
}
const pctField = (v, required) => ({ label: 'Tỷ lệ chia cho nhà phát hành (%)', value: v == null ? '' : Math.round(v * 1e4) / 100, required, inputmode: 'decimal', validate: (x) => (x === '' && !required ? '' : /^\d+([.,]\d{1,2})?$/.test(x) && Number(x.replace(',', '.')) <= 100 ? '' : 'Tỷ lệ chia từ 0 đến 100%, tối đa 2 số lẻ') });
const pctToRate = (x) => (x === '' ? '' : Number(x.replace(',', '.')) / 100);
function editContract(id) {
  const c = DIST.contracts.find(x => x.id === id) || {};
  const ds = DIST.distributors.filter(d => d.active || d.id === c.distributor_id);
  if (!ds.length) return toast('Thêm nhà phát hành trước', 'warn');
  return act(async () => {
    const r = await uiDialog({ title: c.id ? 'Sửa hợp đồng ' + c.number : 'Thêm hợp đồng phát hành', confirmLabel: 'Lưu', fields: [
      { name: 'distributor_id', label: 'Nhà phát hành', value: c.distributor_id, options: ds.map(d => [d.id, d.name]) }, { name: 'number', label: 'Số hợp đồng', value: c.number, required: true, maxlength: 30 },
      { name: 'signed_at', label: 'Ngày ký', type: 'date', value: (c.signed_at || '').slice(0, 10), required: true }, { name: 'valid_from', label: 'Hiệu lực từ', type: 'date', value: (c.valid_from || '').slice(0, 10), required: true },
      { name: 'valid_to', label: 'Hiệu lực đến', type: 'date', value: (c.valid_to || '').slice(0, 10), required: true }, { name: 'rate', ...pctField(c.share_rate, true) },
      ...(c.id ? [{ name: 'status', label: 'Trạng thái', value: c.status, options: Object.entries(DIST.contract_statuses), hint: 'Hủy hợp đồng là một chiều' }] : [])] });
    if (!r) return CANCEL;
    const { rate, ...row } = r;
    await post('contract_save', { id: c.id, ...row, share_rate: pctToRate(rate) }); await loadDist();
  }, 'Đã lưu hợp đồng');
}
// Ô hợp đồng trong form phim: chọn hợp đồng thì điền sẵn khoảng được phép chiếu theo hiệu lực
function fillMovieContract(sel) {
  const el = document.getElementById('mv-contract'), keep = sel !== undefined ? sel || '' : el.value;
  el.innerHTML = '<option value="">Chưa gắn hợp đồng</option>' + DIST.contracts.filter(c => c.status === 'HIEU_LUC' || c.id === keep).map(c => `<option value="${esc(c.id)}" ${c.id === keep ? 'selected' : ''}>${esc(c.number + ' · ' + distName(c.distributor_id))}</option>`).join('');
  document.getElementById('mv-from').disabled = document.getElementById('mv-to').disabled = document.getElementById('mv-rate').disabled = !el.value;
}
function pickMovieContract() {
  const c = DIST.contracts.find(x => x.id === val('mv-contract'));
  document.getElementById('mv-from').value = c ? String(c.valid_from).slice(0, 10) : '';
  document.getElementById('mv-to').value = c ? String(c.valid_to).slice(0, 10) : '';
  document.getElementById('mv-rate').value = '';
  document.getElementById('mv-rate').placeholder = c ? 'theo hợp đồng: ' + Math.round(c.share_rate * 1e4) / 100 : '';
  fillMovieContract();
}
function setMovieContract(m) {
  fillMovieContract((m && m.contract_id) || '');
  document.getElementById('mv-from').value = (m && m.show_from ? String(m.show_from) : '').slice(0, 10);
  document.getElementById('mv-to').value = (m && m.show_to ? String(m.show_to) : '').slice(0, 10);
  document.getElementById('mv-rate').value = m && m.share_rate != null ? Math.round(m.share_rate * 1e4) / 100 : '';
}
function movieContractPayload() {
  const rate = val('mv-rate'), c = DIST.contracts.find(x => x.id === val('mv-contract'));
  const bad = pctField(null, false).validate(rate);
  if (bad) throw new Error(bad);
  return { contract_id: c ? c.id : '', distributor_id: c ? c.distributor_id : '', show_from: val('mv-from'), show_to: val('mv-to'), share_rate: pctToRate(rate) };
}

// ===================== DANH MỤC: combo =====================
let COMBO_LIST = [];
async function loadCombos() {
  try { COMBO_LIST = (await api('admin?action=combo_list')).combos; } catch (e) { return nvErr('cb-table', e, 'loadCombos'); }
  document.getElementById('cb-table').innerHTML = nvTable(['Combo', 'Mô tả', 'Giá', 'Thứ tự', 'Trạng thái', ''], COMBO_LIST.map(c => `<tr class="${c.active === false ? 'inactive' : ''}"><td><b>${esc(c.name)}</b><div class="hint mono">${esc(c.id)}</div>${c.badge ? pill(c.badge, 'info') : ''}</td><td>${esc(c.description || '')}</td><td><b>${vnd(c.price)}</b></td><td>${c.sort}</td>
    <td>${c.active === false ? pill('Ngừng bán', 'muted') : pill('Đang bán', 'ok')}</td><td><button type="button" class="btn" data-on-click="editCombo('${esc(c.id)}')">Sửa</button></td></tr>`), 'Chưa có combo.');
}
function editCombo(id) {
  const c = COMBO_LIST.find(x => x.id === id) || {};
  return act(async () => {
    const r = await uiDialog({ title: c.id ? 'Sửa combo' : 'Thêm combo', confirmLabel: 'Lưu', body: c.id ? 'Giá mới chỉ áp dụng cho đơn đặt sau khi lưu.' : '', fields: [
      { name: 'name', label: 'Tên combo', value: c.name, required: true, maxlength: 80 }, { name: 'price', label: 'Giá bán (đ)', value: c.price, required: true, inputmode: 'numeric', validate: (v) => (/^[1-9]\d*$/.test(v) ? '' : 'Giá phải là số lớn hơn 0') },
      { name: 'description', label: 'Mô tả', value: c.description, multiline: true, rows: 2, maxlength: 300 }, { name: 'image', label: 'Ảnh', value: c.image, placeholder: 'https://… hoặc images/…' }, { name: 'badge', label: 'Nhãn nổi bật', value: c.badge, maxlength: 40 },
      { name: 'sort', label: 'Thứ tự hiển thị', value: c.sort == null ? COMBO_LIST.length : c.sort, inputmode: 'numeric' }, { name: 'active', label: 'Trạng thái', value: String(c.active !== false), options: [['true', 'Đang bán'], ['false', 'Ngừng bán']] }] });
    if (!r) return CANCEL;
    await post('combo_save', { id: c.id, ...r }); await loadCombos();
  }, 'Đã lưu combo');
}

// ===================== HỦY SUẤT CHIẾU =====================
const CALL_ST = { CAN_GOI: ['Cần gọi', 'danger'], GOI_LAI: ['Gọi lại', 'warn'], SAI_SO: ['Sai số', 'muted'], KHONG_CO_SO: ['Không có số', 'muted'], DA_BAO: ['Đã báo khách', 'ok'] };
const callCell = (o) => pill(...CALL_ST[o.call_state]) + o.calls.map(c => `<div class="hint">${esc(t(c.at))} · ${esc(c.label)} · ${esc(c.by || '')}${c.note ? ' · ' + esc(c.note) : ''}</div>`).join('')
  + (can('ticket.resolve') && ['CAN_GOI', 'GOI_LAI', 'SAI_SO'].includes(o.call_state) ? `<div class="row-actions" style="margin-top: 6px;">${o.call_state === 'SAI_SO' ? '' : `<a class="btn" href="tel:${esc(o.phone)}">Gọi ${esc(o.phone)}</a>`}<button type="button" class="btn" data-on-click="logCancelCall('${esc(o.code)}')">Ghi kết quả gọi</button></div>` : '');
function logCancelCall(code) {
  return act(async () => {
    const r = await uiDialog({ title: 'Kết quả gọi khách · ' + code, confirmLabel: 'Lưu', body: 'Báo lý do hủy và cách nhận tiền hoàn: đơn trực tuyến hoàn về ví hoặc tài khoản ngân hàng (khách chưa lưu tài khoản thì điền theo đường dẫn trong thông báo), đơn tại quầy hoàn tại quầy. Khách không nghe máy hoặc sai số thì hệ thống gửi thêm email và thông báo.', fields: [
      { name: 'result', label: 'Kết quả', value: 'DA_BAO', options: [['DA_BAO', 'Đã báo khách'], ['KHONG_NGHE', 'Không nghe máy'], ['SAI_SO', 'Sai số']] }, { name: 'note', label: 'Ghi chú', multiline: true, maxlength: 300 }] });
    if (!r) return CANCEL;
    await post('showcancel_call', { order_code: code, ...r });
    await loadShowCancels();
  }, 'Đã lưu kết quả gọi');
}
const cancelOrdersTable = (orders, calls) => nvTable(['Đơn', 'Khách', 'Ghế', 'Tiền hoàn', 'Trạng thái', ...(calls ? ['Gọi báo khách'] : [])], orders.map(o => `<tr><td class="mono">${esc(o.code)}<div class="hint">${o.channel === 'QUAY' ? 'tại quầy' : 'trực tuyến'}</div></td><td>${esc(o.customer_name || '')}<div class="hint">${esc([o.phone, o.email].filter(Boolean).join(' · '))}</div></td><td>${esc(o.seats.join(', '))}</td><td>${vnd(o.amount)}</td>
  <td>${o.refunded ? pill('Đã hoàn', 'ok') : pill(o.pay_method ? 'Chờ hoàn tại quầy' : 'Đang hoàn', 'warn')}</td>${calls ? `<td>${callCell(o)}</td>` : ''}</tr>`), 'Suất này không có đơn nào phải hoàn tiền.');
function cancelShowtime(id) {
  const x = SL.find(s => s.id === id) || {};
  return act(async () => {
    const reason = await uiPrompt({ title: 'Hủy suất ' + x.time + ' ' + dmy(x.date) + '?', danger: true, confirmLabel: 'Hủy suất và hoàn tiền', cancelLabel: 'Không hủy',
      body: kvHtml([['Phim', esc((x.movie || {}).title || '')], ['Phòng', esc(x.room || '')], ['Ghế đã bán / đang giữ', String(x.seats_total - x.seats_free)]]) + '<p>Mọi vé của suất hết hiệu lực. Đơn trực tuyến được hoàn về ví hoặc tài khoản ngân hàng của khách; đơn mua tại quầy chờ Kế toán hoàn. Khách nhận thông báo. <b>Không hoàn tác được.</b></p>',
      label: 'Lý do hủy (gửi kèm nhật ký)', multiline: true, required: true, minlength: 5 });
    if (reason === null) return CANCEL;
    const r = await post('showtime_cancel', { id, reason });
    await loadShowtimeList();
    await uiDialog({ title: 'Đã hủy suất chiếu', hideCancel: true, confirmLabel: 'Đóng', body: `<p><b>${r.refund_orders}</b> đơn chuyển hoàn tiền, tổng <b>${vnd(r.refund_amount)}</b>.${r.refund_orders ? ' CSKH phải gọi báo từng khách theo danh sách ở tab Chăm sóc khách hàng.' : ''}</p><div style="max-height: 300px; overflow: auto;">${cancelOrdersTable(r.orders)}</div>` });
  });
}
async function loadShowCancels() {
  if (!can('showcancel.view')) return;
  try {
    const { shows } = await api('admin?action=showcancel_list');
    document.getElementById('cs-cancels').innerHTML = shows.length ? shows.map(s => `<details class="board-past" ${s.to_call || s.orders.some(o => !o.refunded) ? 'open' : ''}><summary>${esc(s.time)} ${esc(dmy(s.date))} · ${esc(s.movie)} · ${esc(s.cinema)} · ${s.refund_orders} đơn, ${vnd(s.refund_amount)}${s.to_call ? ' · <b>còn ' + s.to_call + ' khách cần gọi</b>' : ''}</summary>
      <p class="hint">Lý do: ${esc(s.reason)} · ${esc(s.by || '')} hủy lúc ${esc(t(s.at))}</p>${cancelOrdersTable(s.orders, true)}</details>`).join('') : '<div class="empty">Không có suất nào bị hủy trong 30 ngày qua.</div>';
  } catch (e) { nvErr('cs-cancels', e, 'loadShowCancels'); }
}

// ===================== SOÁT VÉ: lịch sử lưu trên máy chủ =====================
const SCAN_VI = { HOP_LE: ['Hợp lệ', 'ok'], DA_SOAT_TRUOC: ['Đã soát trước đó', 'danger'], NGOAI_GIO: ['Ngoài giờ soát', 'warn'], TU_CHOI_DO_TUOI: ['Từ chối độ tuổi', 'warn'], KHONG_HOP_LE: ['Không hợp lệ', 'danger'] };
async function loadScans() {
  try {
    const { scans } = await api('admin?action=scan_list&cinema=' + encodeURIComponent(val('qc-cinema')));
    document.getElementById('qc-scans').innerHTML = nvTable(['Giờ', 'Mã đơn', 'Kết quả', 'Nhân viên', 'Ghi chú'], scans.map(s => `<tr><td>${esc(ckTime(s.created_at))}</td><td class="mono">${esc(s.order_code || '')}</td><td>${pill(...(SCAN_VI[s.result] || [s.result, 'muted']))}</td><td>${esc(s.staff_name || '')}</td><td class="hint">${esc(s.note || '')}</td></tr>`), 'Hôm nay chưa có lượt soát nào tại rạp này.');
  } catch (e) { nvErr('qc-scans', e, 'loadScans'); }
}

// ===================== QUẢN TRỊ: tham số hệ thống =====================
let PARAM_LIST = [];
async function loadParams() {
  if (!can('params.manage')) return;
  try { PARAM_LIST = (await api('admin?action=param_list')).params; } catch (e) { return nvErr('params', e, 'loadParams'); }
  document.getElementById('params').innerHTML = `<form class="form-grid" id="param-form" data-on-submit="event.preventDefault(); saveParams()">${PARAM_LIST.map(p => `<label>${esc(p.label)} (${esc(p.unit)})<input name="${esc(p.id)}" type="number" step="1" min="${p.min}" max="${p.max}" value="${p.value}" required><span class="hint">Mặc định ${numTxt(p.default)}, cho phép ${numTxt(p.min)}–${numTxt(p.max)}${p.updated_by ? ' · ' + esc(p.updated_by) + ' sửa ' + esc(t(p.updated_at)) : ''}</span></label>`).join('')}
    <button class="btn primary">Lưu tham số</button></form>`;
}
function saveParams() {
  return act(async () => {
    const f = document.getElementById('param-form'), diff = PARAM_LIST.filter(p => f.elements[p.id].value !== String(p.value));
    if (!diff.length) { toast('Chưa có thay đổi nào', 'info'); return CANCEL; }
    if (!(await uiConfirm({ title: 'Lưu ' + diff.length + ' tham số?', confirmLabel: 'Lưu', body: kvHtml(diff.map(p => [p.label, `${numTxt(p.value)} → ${numTxt(f.elements[p.id].value)} ${esc(p.unit)}`])) + '<p class="hint">Áp dụng cho đơn mới trên toàn hệ thống trong khoảng 30 giây.</p>' }))) return CANCEL;
    await post('param_save', { values: Object.fromEntries(diff.map(p => [p.id, f.elements[p.id].value])) });
    await loadParams();
  }, 'Đã lưu tham số hệ thống');
}

// ===================== TỔNG QUAN: theo kênh, theo suất =====================
function renderDashboardExtra(d) {
  document.getElementById('db-channels').innerHTML = nvTable(['Kênh', 'Đơn', 'Vé', 'Tiền vé', 'Combo', 'Thực thu'], d.by_channel.map(x => `<tr><td><b>${esc(x.label)}</b></td><td>${numTxt(x.orders)}</td><td>${numTxt(x.tickets)}</td><td>${vnd(x.ticket_revenue)}</td><td>${vnd(x.combo_revenue)}</td><td><b>${vnd(x.revenue)}</b></td></tr>`), '');
  const head = ['Suất', 'Phim', 'Rạp', 'Vé', 'Tiền vé', 'Combo', 'Thực thu', 'Lấp đầy'];
  const row = (x) => `<tr><td><b>${esc(x.time)}</b> <span class="hint">${esc(/^\d{4}-/.test(x.date) ? dmy(x.date) : x.date)}</span></td><td>${esc(x.movie)}</td><td>${esc(x.cinema)}</td><td>${numTxt(x.tickets)}</td><td>${vnd(x.ticket_revenue)}</td><td>${vnd(x.combo_revenue)}</td><td><b>${vnd(x.revenue)}</b></td><td>${x.fill == null ? '—' : pctTxt(x.fill)}</td></tr>`;
  const s = d.by_showtime;
  document.getElementById('db-shows').innerHTML = nvTable(head, s.slice(0, 10).map(row), 'Chưa có suất nào có doanh thu trong kỳ.') + (s.length > 10 ? `<details class="table-view"><summary>Xem thêm ${s.length - 10} suất${d.by_showtime_total > s.length ? ' (200 suất gần nhất trong tổng ' + d.by_showtime_total + ')' : ''}</summary>${nvTable(head, s.slice(10).map(row), '')}</details>` : '');
}
