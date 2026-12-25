// js/movie-detail.js - mã của movie-detail.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Chi tiết phim: phim, rạp, suất chiếu lấy từ /api/catalog. Bấm suất -> seats.html?showtime=<id>
(async () => {
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const params = new URLSearchParams(location.search);
  // Đường dẫn đẹp /phim/<mã-phim> (Đợt 3) hoặc kiểu cũ movie-detail.html?movie=<mã>
  let key = params.get('movie') || (location.pathname.match(/^\/phim\/([a-z0-9-]+)\/?$/) || [])[1] || '';
  let week = [], today = '';

  // SEO (Đợt 3): đường dẫn chuẩn, mô tả, ảnh chia sẻ, dữ liệu có cấu trúc schema.org (Movie + lịch chiếu)
  const setMeta = (sel, attr, val) => {
    let el = document.head.querySelector(sel);
    if (!el) { el = document.createElement(sel.startsWith('link') ? 'link' : 'meta'); const mm = /\[(\w+)="([^"]+)"\]/.exec(sel); el.setAttribute(mm[1], mm[2]); document.head.appendChild(el); }
    el.setAttribute(attr, val);
  };
  function seo(m) {
    const url = location.origin + '/phim/' + encodeURIComponent(m.key);
    if (location.protocol.startsWith('http') && !/^\/phim\//.test(location.pathname)) {
      try { history.replaceState(null, '', '/phim/' + encodeURIComponent(m.key) + location.hash); } catch (e) { /* bỏ qua */ }
    }
    const desc = (m.synopsis || m.meta || ('Lịch chiếu và đặt vé phim ' + m.title + ' tại Beta Cinemas.')).replace(/\s+/g, ' ').slice(0, 160);
    const img = m.poster ? new URL(m.poster, location.origin + '/').href : location.origin + '/images/logo-official.png';
    setMeta('link[rel="canonical"]', 'href', url);
    setMeta('meta[name="description"]', 'content', desc);
    setMeta('meta[property="og:title"]', 'content', m.title + ' - Beta Cinemas');
    setMeta('meta[property="og:description"]', 'content', desc);
    setMeta('meta[property="og:image"]', 'content', img);
    setMeta('meta[property="og:url"]', 'content', url);
    const ld = {
      '@context': 'https://schema.org', '@type': 'Movie', name: m.title, url, image: img, description: desc,
      ...(m.duration_min ? { duration: 'PT' + m.duration_min + 'M' } : {}),
      ...(m.genre ? { genre: String(m.genre).split(/,\s*/) } : {}),
      ...(m.director ? { director: { '@type': 'Person', name: m.director } } : {}),
      ...(m.cast ? { actor: String(m.cast).split(/,\s*/).slice(0, 6).map((n) => ({ '@type': 'Person', name: n })) } : {}),
      ...(m.release_date ? { datePublished: m.release_date } : {}),
      ...(m.age ? { contentRating: m.age } : {})
    };
    let s = document.getElementById('ld-movie');
    if (!s) { s = document.createElement('script'); s.type = 'application/ld+json'; s.id = 'ld-movie'; document.head.appendChild(s); }
    s.textContent = JSON.stringify(ld);
  }
  // Lịch chiếu dạng ScreeningEvent (Google có thể hiện giờ chiếu trong kết quả tìm kiếm)
  function seoShowtimes(m, list) {
    const ev = list.slice(0, 20).map((st) => ({
      '@context': 'https://schema.org', '@type': 'ScreeningEvent', name: m.title, startDate: st.starts_at,
      location: { '@type': 'MovieTheater', name: st.cinema }, workPresented: { '@type': 'Movie', name: m.title },
      videoFormat: st.format || '2D', inLanguage: 'vi',
      offers: { '@type': 'Offer', price: (st.prices && st.prices.standard) || 0, priceCurrency: 'VND', availability: st.seats_free > 0 ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut', url: location.origin + '/seats.html?showtime=' + st.id }
    }));
    let s = document.getElementById('ld-shows');
    if (!s) { s = document.createElement('script'); s.type = 'application/ld+json'; s.id = 'ld-shows'; document.head.appendChild(s); }
    s.textContent = JSON.stringify(ev);
  }
  // Có <base href="/">: liên kết "#mục" phải cuộn trong trang, không nhảy về trang chủ
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || a.getAttribute('href').length < 2) return;
    const t = document.querySelector(a.getAttribute('href'));
    if (!t) return;
    e.preventDefault();
    t.scrollIntoView({ behavior: 'smooth' });
    if (t.tabIndex < 0) t.setAttribute('tabindex', '-1');
    t.focus({ preventScroll: true });
  });

  // Mép kính bẻ cong hình nền như thấu kính. Chỉ Chromium nhận bộ lọc SVG trong backdrop-filter; Safari, Firefox dùng kính mờ thường
  function liquidGlass(el) {
    if (!window.ResizeObserver || !(navigator.userAgentData || /Chrome\//.test(navigator.userAgent))) return;
    let was = '';
    const draw = () => {
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      if (!w || !h || was === w + 'x' + h) return;
      was = w + 'x' + h;
      // Bản đồ lệch hình tính ở nửa độ phân giải: kênh R lệch ngang, G lệch dọc, 128 là đứng yên
      const cw = Math.ceil(w / 2), ch = Math.ceil(h / 2), r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) / 2 || 0, cw / 2, ch / 2), rim = 22;
      const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
      const g = cv.getContext('2d'), px = g.createImageData(cw, ch), d = px.data;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const qx = Math.abs(x + 0.5 - cw / 2) - (cw / 2 - r), qy = Math.abs(y + 0.5 - ch / 2) - (ch / 2 - r);
        const ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy);
        const depth = r - len - Math.min(Math.max(qx, qy), 0);   // khoảng cách từ điểm này vào tới mép kính
        let nx = 0, ny = 0;
        if (len > 0) { nx = ox / len; ny = oy / len; } else if (qx > qy) nx = 1; else ny = 1;
        const bend = Math.pow(Math.max(0, 1 - depth / rim), 2) * 127, i = (y * cw + x) * 4;
        d[i] = 128 - Math.sign(x + 0.5 - cw / 2) * nx * bend; d[i + 1] = 128 - Math.sign(y + 0.5 - ch / 2) * ny * bend; d[i + 2] = 128; d[i + 3] = 255;
      }
      g.putImageData(px, 0, 0);
      const map = $('liquid-map');
      map.setAttribute('href', cv.toDataURL()); map.setAttribute('width', w); map.setAttribute('height', h);
      el.classList.add('liquid');
    };
    new ResizeObserver(draw).observe(el);
  }

  const fmtDate = (d) => d ? d.split('-').reverse().join('/') : '';
  const renderMovie = (m) => {
    document.title = (m.shortTitle || m.title) + ' - Lịch chiếu & đặt vé | Beta Cinemas';
    $('md-title').textContent = m.title;
    const poster = m.poster || 'images/logo.png';
    $('md-poster').src = poster;
    $('md-bg').innerHTML = `<img src="${esc(poster)}" alt="">`;
    liquidGlass($('md-card'));
    $('md-poster').alt = 'Poster phim ' + (m.shortTitle || m.title);
    Pay.setAge($('md-age'), m.age);
    if (m.badge) { $('md-format').hidden = false; $('md-format').textContent = m.badge; }
    if (m.status === 'SOON') $('md-soon').hidden = false;
    document.dispatchEvent(new CustomEvent('md:movie', { detail: m }));
    seo(m);
    // Dòng tóm tắt dưới tên phim, rồi tới nội dung và các thông tin Quản lý đã nhập (mục trống thì không hiện)
    $('md-pills').innerHTML = [m.genre, m.duration_min ? m.duration_min + ' phút' : ''].filter(Boolean).map((x) => '<span>' + esc(x) + '</span>').join(' · ');
    const rows = [['Khởi chiếu', fmtDate(m.release_date)], ['Ngôn ngữ', m.language], ['Đạo diễn', m.director], ['Diễn viên', m.cast], ['Phân loại', m.age ? m.age + (m.age_note ? ' – ' + m.age_note : '') : '']].filter(([, v]) => v);
    $('md-meta').innerHTML = (m.synopsis ? '<p class="md-syn">' + esc(m.synopsis) + '</p>' : '') +
      (rows.length ? '<dl class="md-facts">' + rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' : '');
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.content = 'Xem lịch chiếu và đặt vé ' + (m.shortTitle || m.title) + ' tại Beta Cinemas. ' + (m.meta || '');
    Pay.catalog('posts', { movie: m.key, type: 'PROMO', limit: 3 }).then(r => {
      if (!r.posts.length) return;
      $('md-meta').insertAdjacentHTML('beforeend', '<div class="md-offers">' + r.posts.map(p =>
        '<a href="tin-tuc.html?id=' + encodeURIComponent(p.id) + '">' + esc(p.title) + '</a>').join('') + '</div>');
    }).catch(() => {});
    if (m.trailer) {
      const b = $('md-trailer-btn');
      b.hidden = false;
      b.dataset.trailer = m.trailer;   // js/trailer.js mở khung xem
      b.dataset.title = m.title;
    }
  };

  let day = '';
  const cinemaShows = () => week.filter((s) => s.cinema_id === $('md-cinema').value);
  const renderSlots = () => {
    const list = cinemaShows().filter((s) => s.date === day);
    $('md-note').hidden = !list.length;
    if (!list.length) { $('md-slots').innerHTML = '<p class="m">Rạp chưa có suất chiếu phim này trong ngày đã chọn. Hãy chọn ngày hoặc rạp khác.</p>'; return; }
    const byFormat = {};
    list.forEach((s) => (byFormat[s.format || ''] = byFormat[s.format || ''] || []).push(s));
    $('md-slots').innerHTML = Object.keys(byFormat).map((f) => {
      const p = byFormat[f].map((s) => s.prices && s.prices.standard).filter(Boolean);
      return '<h3 class="slot-kind">' + esc(f) + (p.length ? ' <span>· vé từ ' + Pay.vnd(Math.min(...p)) + '</span>' : '') + '</h3><div class="slots stack m-stack">' + Pay.slots(byFormat[f]) + '</div>';
    }).join('');
  };
  const renderDays = () => {
    const days = [...new Set(cinemaShows().map((s) => s.date))].sort();
    if (!days.includes(day)) day = days[0] || '';
    Pay.dayStrip($('md-date'), days, day, today, (d) => { day = d; renderDays(); });
    renderSlots();
  };

  try {
    const [mv, cn] = await Promise.all([Pay.catalog('movies'), Pay.catalog('cinemas')]);
    const movies = mv.movies || [];
    const m = movies.find((x) => x.key === key) || (!key && movies[0]);
    if (!m) {
      Pay.emptyPage('Không tìm thấy phim', 'Phim không tồn tại hoặc đã ngừng chiếu.', '<a class="btn btn-primary" href="schedule.html">Xem lịch chiếu</a>');
      return;
    }
    key = m.key;
    renderMovie(m);
    const wk = await Pay.catalog('showtimes', { movie: key, days: 30 });
    week = wk.showtimes || []; today = wk.today || '';
    seoShowtimes(m, week);
    const has = new Set(week.map((s) => s.cinema_id));
    const cinemas = (cn.cinemas || []).filter((c) => has.has(c.id));
    if (!cinemas.length) {
      $('md-card').classList.add('noshow');
      $('md-slots').innerHTML = '<p class="m" style="margin-bottom: 12px;">' + (m.status === 'SOON' ? 'Phim sắp khởi chiếu, lịch chiếu sẽ được cập nhật sớm.' : 'Phim chưa có suất chiếu trong 30 ngày tới.') + '</p><div id="md-watch"></div>';
      document.dispatchEvent(new CustomEvent('md:noshow', { detail: m }));
      return;
    }
    // Mở sẵn rạp khách đang chọn ở đầu trang nếu rạp đó chiếu phim này
    let saved = null; try { saved = localStorage.getItem('BETA_CINEMA'); } catch (e) { /* bỏ qua */ }
    $('md-cinema').innerHTML = cinemas.map((c) => '<option value="' + esc(c.id) + '"' + (c.id === saved ? ' selected' : '') + '>' + esc(c.name + (c.city ? ' (' + c.city + ')' : '')) + '</option>').join('');
    $('md-cinema').onchange = renderDays;
    renderDays();
  } catch (e) {
    if ($('md-title').textContent === 'Đang tải phim…') return Pay.emptyPage('Không tải được thông tin phim', 'Không kết nối được máy chủ.', '<button type="button" class="btn btn-primary" data-on-click="location.reload()">Thử lại</button>');
    $('md-slots').innerHTML = '<p class="m">Không kết nối được máy chủ. <button type="button" class="btn btn-outline btn-sm" data-on-click="location.reload()">Thử lại</button></p>';
  }
})();
