// js/tin-tuc.js - mã của tin-tuc.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
(async () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('vi-VN') : '';
  const until = (p) => p.ends_at ? 'Đến hết ' + fmtDate(p.ends_at) : '';
  const img = (p) => p.image || 'images/logo-official.png';
  const params = new URLSearchParams(location.search);

  // Chi tiết một bài: ?id=<mã bài>
  const id = params.get('id');
  if (id) {
    $('tt-list-view').hidden = true;
    const box = $('tt-detail-view');
    box.hidden = false;
    try {
      const { post: p } = await Pay.catalog('post', { id });
      document.title = p.title + ' - Beta Cinemas';
      const md = document.querySelector('meta[name="description"]');
      if (md) md.content = p.summary || p.title;
      // Nội dung là chữ thuần: mỗi đoạn (cách nhau dòng trống) thành một <p>, không chèn HTML
      const paras = String(p.body || p.summary || '').split(/\n\s*\n/).map(x => x.trim()).filter(Boolean);
      box.className = 'tt-detail';
      box.innerHTML = `<img src="${esc(img(p))}" alt="" data-fallback="none">
            <div>
              <span class="post-tag ${esc(p.type)}">${esc(p.type_label)}</span>
              <h1 class="page-title">${esc(p.title)}</h1>
              <p class="m"><span>${esc(fmtDate(p.created_at))}</span>${until(p) ? ' · <span>' + esc(until(p)) + '</span>' : ''}</p>
              ${p.summary ? `<p class="tt-sum">${esc(p.summary)}</p>` : ''}
              <div class="body">${paras.map(x => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('')}</div>
              <div class="tt-cta">
                <a class="btn btn-primary" href="${p.movie_id ? 'phim/' + encodeURIComponent(p.movie_id) : p.cinema_id ? 'schedule.html?cinema=' + encodeURIComponent(p.cinema_id) : 'schedule.html'}">Đặt vé</a>
                <a class="btn btn-outline" href="tin-tuc.html">Tất cả tin & ưu đãi</a>
              </div>
            </div>`;
    } catch (e) {
      box.innerHTML = `<h1 class="page-title">Không tìm thấy bài viết</h1><p class="m">Bài viết không tồn tại hoặc ưu đãi đã kết thúc.</p><p style="margin-top: 16px;"><a class="btn btn-outline" href="tin-tuc.html">Xem tin & ưu đãi khác</a></p>`;
    }
    return;
  }

  // Danh sách + lọc theo loại
  let all = [], types = {}, current = (params.get('type') || '').toUpperCase();
  const draw = () => {
    $('tt-tabs').innerHTML = [['', 'Tất cả'], ...Object.entries(types)].map(([k, v]) =>
      `<button type="button" class="chip" aria-pressed="${current === k}" data-k="${k}">${esc(v)}</button>`).join('');
    $('tt-tabs').querySelectorAll('button').forEach(b => b.onclick = () => { current = b.dataset.k; draw(); });
    const list = all.filter(p => !current || p.type === current);
    $('tt-grid').innerHTML = list.length ? list.map(p => Pay.postCard(p)).join('') : '<p class="m">Chưa có bài viết nào trong mục này.</p>';
  };
  try {
    const r = await Pay.catalog('posts');
    all = r.posts; types = r.types;
    draw();
    if (all.length < 7) Pay.filmStrip($('tt-more'), 5);
  } catch (e) {
    $('tt-grid').innerHTML = '<p class="m">Không tải được tin tức. <button type="button" class="btn btn-outline btn-sm" data-on-click="location.reload()">Thử lại</button></p>';
  }
})();
