// js/thue-rap.js - mã của thue-rap.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
(async () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const DESC = {
    PRIVATE_SHOW: 'Cả phòng chiếu cho riêng bạn: sinh nhật, cầu hôn, họp lớp, xem phim cùng công ty.',
    GROUP: 'Từ 20 người trở lên, giá ưu đãi theo số lượng, ngồi cùng khu vực.',
    EVENT: 'Hội nghị, ra mắt phim / sản phẩm, đào tạo với màn hình lớn và âm thanh rạp.',
    ADS: 'Quảng cáo trước suất chiếu, standee, sampling tại sảnh rạp.'
  };
  // thue-rap.html đã viết sẵn 4 thẻ loại (nhãn như lib/events.js) để khung không nhảy khi API trả về (CLS);
  // vẽ lại theo máy chủ – nguồn chính – cùng cấu trúc nên không đổi chiều cao
  const drawKinds = (kinds) => { $('kinds').innerHTML = Object.entries(kinds).map(([id, label]) => `<button type="button" class="kind" data-kind="${esc(id)}"><b>${esc(label)}</b><span>${esc(DESC[id] || '')}</span></button>`).join(''); };
  const markKind = () => $('kinds').querySelectorAll('.kind').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === $('ev-kind').value)));
  $('kinds').onclick = (e) => { const b = e.target.closest('[data-kind]'); if (b) { $('ev-kind').value = b.dataset.kind; markKind(); } };
  $('ev-kind').onchange = markKind;
  const params = new URLSearchParams(location.search);
  // Ngày sớm nhất: hôm nay (giờ VN)
  $('ev-date').min = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  try {
    const [k, cn, mv] = await Promise.all([Pay.call('events?action=kinds'), Pay.catalog('cinemas'), Pay.catalog('movies')]);
    drawKinds(k.kinds);
    $('ev-kind').innerHTML = Object.entries(k.kinds).map(([id, label]) => `<option value="${id}" ${params.get('kind') === id ? 'selected' : ''}>${esc(label)}</option>`).join('');
    markKind();
    $('ev-cinema').innerHTML += (cn.cinemas || []).map((c) => `<option value="${esc(c.id)}">${esc(c.name + (c.city ? ' (' + c.city + ')' : ''))}</option>`).join('');
    $('ev-movie').innerHTML += (mv.movies || []).filter((m) => m.status !== 'HIDDEN').map((m) => `<option value="${esc(m.key)}">${esc(m.title)}</option>`).join('');
  } catch (e) { $('ev-msg').textContent = 'Không tải được dữ liệu. Vui lòng tải lại trang.'; }

  // Giới hạn giống máy chủ: đặt trước tối đa 12 tháng, giờ 08:00 – 23:00, ghi chú tối đa 1.000 ký tự
  (function () {
    const vnToday = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
    const max = new Date(vnToday + 'T00:00:00Z'); max.setUTCMonth(max.getUTCMonth() + 12);
    $('ev-date').min = vnToday; $('ev-date').max = max.toISOString().slice(0, 10);
    const cnt = () => { $('ev-note-count').textContent = $('ev-note').value.length + '/1000 ký tự'; };
    $('ev-note').addEventListener('input', cnt); cnt();
  })();
  $('ev-form').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('ev-msg');
    // Form đặt novalidate để tự hiện lỗi đẹp hơn – vẫn dùng kiểm tra có sẵn của trình duyệt trước khi gọi máy chủ
    if (!$('ev-form').reportValidity()) return;
    $('ev-submit').disabled = true;
    try {
      const r = await Pay.post('events', {
        kind: $('ev-kind').value, cinema_id: $('ev-cinema').value, date: $('ev-date').value, time: $('ev-time').value,
        guests: $('ev-guests').value, movie_id: $('ev-movie').value, contact_name: $('ev-name').value, phone: $('ev-phone').value,
        email: $('ev-email').value, company: $('ev-company').value, note: $('ev-note').value
      });
      msg.style.color = 'var(--color-success)';
      msg.innerHTML = '✓ Đã gửi yêu cầu <b>' + esc(r.request.code) + '</b>. Ghi lại mã này để tra cứu; CSKH sẽ gọi cho bạn trong 1 ngày làm việc.';
      $('lk-code').value = r.request.code; $('lk-phone').value = $('ev-phone').value;
      $('ev-note').value = '';
    } catch (err) {
      msg.style.color = 'var(--color-danger)';
      msg.textContent = err.message;
    } finally { $('ev-submit').disabled = false; }
  };

  $('lk-form').onsubmit = async (e) => {
    e.preventDefault();
    const out = $('lk-out');
    try {
      const r = (await Pay.call('events?code=' + encodeURIComponent($('lk-code').value.trim()) + '&phone=' + encodeURIComponent($('lk-phone').value.trim()))).request;
      out.style.color = 'var(--slate-900)';
      out.innerHTML = `<div style="border: 1px solid var(--slate-200); border-radius: var(--radius-sm); padding: 12px; margin-top: 10px; line-height: 1.6;">
            <b>${esc(r.code)}</b> · ${esc(r.kind_label)}<br>Trạng thái: <b style="color: var(--beta-navy);">${esc(r.status_label)}</b><br>
            ${r.cinema ? esc(r.cinema) + ' · ' : ''}${r.date ? esc(r.date.split('-').reverse().join('/')) : ''} ${esc(r.time || '')} · ${r.guests} khách
            ${r.quote_amount ? `<br>Báo giá: <b>${Pay.vnd(r.quote_amount)}</b>${r.quote_note ? '<br><span style="color:var(--slate-600)">' + esc(r.quote_note) + '</span>' : ''}` : ''}</div>`;
    } catch (err) { out.style.color = 'var(--color-danger)'; out.textContent = err.message; }
  };
})();
