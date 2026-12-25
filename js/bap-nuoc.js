// js/bap-nuoc.js - mã của bap-nuoc.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
(async () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const C = BetaCatalog;
  const qty = {};
  let VDEF = null, HAVE = 0;

  const LOGGED = BetaAuth.isLoggedIn();
  // Giữ chỗ bằng danh mục có sẵn trong lúc chờ, để trang không nhảy khi danh sách thật về
  $('items').innerHTML = Object.entries(C.COMBOS).map(([k, c]) => Pay.comboCard(k, c, 0)).join('');
  $('items').inert = true;
  await Pay.combos(); // combo đang bán và giá trị điểm hiện hành
  $('items').inert = false;
  // Đặt lại từ đơn cũ: ?combos={"solo":2}
  try {
    const pre = JSON.parse(new URLSearchParams(location.search).get('combos') || '{}');
    for (const [k, n] of Object.entries(pre)) if (C.COMBOS[k] && Number.isInteger(n) && n > 0) qty[k] = Math.min(C.MAX_COMBO_QTY, n);
  } catch (e) { /* tham số sai: bỏ qua */ }
  $('items').innerHTML = Object.entries(C.COMBOS).map(([k, c]) => Pay.comboCard(k, c, qty[k] || 0)).join('');
  window.updateQty = (k, d) => {
    qty[k] = Math.max(0, Math.min(C.MAX_COMBO_QTY, (qty[k] || 0) + d));
    $('qty-' + k).textContent = qty[k];
    $('combo-' + k).classList.toggle('on', qty[k] > 0);
    calc();
  };
  $('bn-bar-go').onclick = () => $('bn-side').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

  function calc() {
    const sub = Object.entries(qty).reduce((s, [k, n]) => s + C.COMBOS[k].price * n, 0);
    let disc = 0;
    $('bn-vmsg').textContent = '';
    if (VDEF && sub) {
      try { disc = C.voucherDiscount(VDEF.code, VDEF, { base: sub, combo_total: sub, seat_count: 0, show_dow: new Date(Date.now() + 7 * 3600e3).getUTCDay() }); $('bn-vmsg').textContent = '✓ Mã ' + VDEF.code + ': giảm ' + Pay.vnd(disc); $('bn-vmsg').style.color = 'var(--color-success)'; }
      catch (e) { $('bn-vmsg').textContent = e.message; $('bn-vmsg').style.color = 'var(--color-danger)'; }
    }
    const after = Math.max(0, sub - disc);
    let pts = 0;
    if (HAVE > 0) {
      const cap = Math.min(HAVE, C.maxPointsFor(after));
      $('bn-phint').textContent = 'Tối đa ' + cap.toLocaleString('vi-VN') + ' điểm cho đơn này';
      $('bn-pinput').max = cap;
      if ($('bn-puse').checked) { pts = Math.floor(Number($('bn-pinput').value) || 0) || cap; pts = Math.max(0, Math.min(cap, pts)); $('bn-pinput').value = pts; }
    }
    $('bn-sub').textContent = Pay.vnd(sub);
    $('bn-drow').hidden = !disc; $('bn-disc').textContent = '-' + Pay.vnd(disc);
    $('bn-prow').hidden = !pts; $('bn-pts').textContent = '-' + Pay.vnd(pts * C.LOYALTY.POINT_VALUE) + ' (' + pts.toLocaleString('vi-VN') + ' điểm)';
    const total = after - pts * C.LOYALTY.POINT_VALUE;
    $('bn-total').textContent = Pay.vnd(total);
    const picked = Object.entries(qty).filter(([, n]) => n > 0);
    $('bn-lines').innerHTML = picked.length ? picked.map(([k, n]) => `<div class="ln"><span>${n} × ${esc(C.COMBOS[k].name)}</span><span>${Pay.vnd(C.COMBOS[k].price * n)}</span></div>`).join('') : '<p class="m">Chưa chọn món nào.</p>';
    $('bn-bar').classList.toggle('on', !!sub);
    $('bn-bar-n').textContent = picked.reduce((a, [, n]) => a + n, 0) + ' món';
    $('bn-bar-t').textContent = Pay.vnd(total);
    $('bn-pay').disabled = !sub;
    return { sub, disc, pts, total };
  }
  $('bn-puse').onchange = calc;
  $('bn-pinput').oninput = calc;
  $('bn-vbtn').onclick = async () => {
    const code = $('bn-voucher').value.trim();
    if (!code) { VDEF = null; return calc(); }
    try { VDEF = (await Pay.catalog('voucher', { code })).voucher; calc(); }
    catch (e) { VDEF = null; calc(); $('bn-vmsg').textContent = e.message; $('bn-vmsg').style.color = 'var(--color-danger)'; }
  };

  try {
    const cn = (await Pay.catalog('cinemas')).cinemas || [];
    let saved = null;
    try { saved = localStorage.getItem('BETA_CINEMA'); } catch (e) {}
    $('bn-cinema').innerHTML = cn.map((c) => `<option value="${esc(c.id)}" ${c.id === saved ? 'selected' : ''}>${esc(c.name + (c.city ? ' (' + c.city + ')' : ''))}</option>`).join('');
  } catch (e) { $('bn-msg').textContent = 'Không tải được danh sách rạp. Vui lòng thử lại.'; }
  if (LOGGED) {
    try {
      const p = await Pay.call('member?action=points');
      HAVE = p.balance || 0;
      if (HAVE > 0) { $('bn-points').hidden = false; $('bn-phave').textContent = HAVE.toLocaleString('vi-VN'); }
    } catch (e) { /* không có điểm */ }
  } else {
    $('bn-pay').innerHTML = 'Đăng nhập để thanh toán';
    $('bn-login-hint').hidden = false;
  }
  calc();

  $('bn-pay').onclick = async () => {
    const c = calc();
    const combos = Object.fromEntries(Object.entries(qty).filter(([, n]) => n > 0));
    // Chưa đăng nhập: giữ giỏ trong đường dẫn, đăng nhập xong quay lại đúng các món đã chọn
    if (!BetaAuth.isLoggedIn()) { location.href = BetaAuth.loginUrl('bap-nuoc.html?combos=' + encodeURIComponent(JSON.stringify(combos))); return; }
    $('bn-pay').disabled = true;
    $('bn-msg').textContent = '';
    try {
      await Pay.createOrderAndGo({ kind: 'FNB', cinema_id: $('bn-cinema').value, combos, voucher: c.disc ? VDEF.code : null, points: c.pts, total: c.total });
    } catch (e) {
      $('bn-msg').textContent = e.message;
      $('bn-pay').disabled = false;
    }
  };
})();
