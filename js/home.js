// js/home.js - mã của home.html (Đợt C giao diện): phim nổi bật, mua vé nhanh, danh sách phim, lọc thể loại, tin và ưu đãi.
// Mọi thông tin phim lấy từ database: Quản lý sửa tên, poster, nhãn tuổi, thể loại, trailer, trạng thái trong admin là trang chủ đổi theo.
const HOME = { movies: [], stats: {}, special: new Set(), tab: 'now', genre: '', pick: 0, featured: [], cinema: null, cinemas: [] };
const hEl = (id) => document.getElementById(id);
const hEsc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const genresOf = (m) => String(m.genre || String(m.meta || '').split('·')[0]).split(',').map((x) => x.trim()).filter(Boolean);

// Lịch chiếu 7 ngày của một rạp: phim nổi bật và khung mua vé nhanh dùng chung, mỗi rạp chỉ tải một lần
const homeShows = {};
function showsOf(cinemaId) {
  if (!homeShows[cinemaId]) {
    homeShows[cinemaId] = Pay.catalog('showtimes', { cinema: cinemaId, days: 7 })
      .then((r) => ({ today: r.today || '', list: (r.showtimes || []).slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)) }))
      .catch((e) => { delete homeShows[cinemaId]; throw e; });
  }
  return homeShows[cinemaId];
}
const homeMovieShows = {};
const showsOfMovie = (key) => (homeMovieShows[key] = homeMovieShows[key] || Pay.catalog('showtimes', { movie: key, days: 7 })
  .then((r) => (r.showtimes || []).slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)))
  .catch(() => { delete homeMovieShows[key]; return []; }));
const dayLabel = (s, today) => (s.date === today ? 'Hôm nay' : s.date_label);


// ===== Giờ chiếu trên thẻ phim (Đợt E): ba suất gần nhất còn ghế ở rạp đang chọn, chạm một lần là tới sơ đồ ghế =====
let timesNo = 0;
async function cardTimes() {
  const no = ++timesNo, c = HOME.cinema;
  if (!c) return;
  const box = (card) => {
    let el = card.querySelector('.mc-times');
    if (!el) { card.querySelector('.movie-actions').insertAdjacentHTML('beforebegin', '<div class="mc-times"></div>'); el = card.querySelector('.mc-times'); }
    return el;
  };
  homeCards().forEach((card) => { const el = box(card); el.className = 'mc-times wait'; el.innerHTML = '<p></p><div aria-hidden="true"><i></i><i></i><i></i></div>'; });
  let r = null;
  try { r = await showsOf(c.id); } catch (e) { /* thẻ phim vẫn dùng được, chỉ không có giờ */ }
  if (no !== timesNo) return;
  homeCards().forEach((card) => {
    const el = box(card);
    el.className = 'mc-times';
    const buy = card.querySelector('.ma-buy'), soon = card.dataset.tab.includes('soon');
    if (!soon) buy.textContent = 'Mua vé';
    if (!r) { el.innerHTML = '<p>Chưa tải được giờ chiếu</p>'; return; }
    const open = r.list.filter((s) => s.movie_key === card.dataset.key && s.seats_free > 0);
    const list = open.filter((s) => s.date === open[0].date).slice(0, 3);
    if (!list.length) { if (!soon) buy.textContent = 'Chọn rạp khác'; el.innerHTML = soon ? '<p>Chưa mở bán</p>' : '<p>Rạp này chưa có suất trong 7 ngày tới</p>'; return; }
    const price = Math.min(...list.map((s) => (s.prices && s.prices.standard) || Infinity));
    el.innerHTML = `<p><span>${hEsc(dayLabel(list[0], r.today))}</span>${isFinite(price) ? ` · <span>từ ${Pay.vnd(price)}</span>` : ''}</p><div>${list.map((s) => `<a href="seats.html?showtime=${encodeURIComponent(s.id)}" title="${hEsc([s.room, s.format].filter(Boolean).join(' · '))}">${hEsc(s.time)}</a>`).join('')}</div>`;
  });
}
// Đổi rạp ở thẻ phim hoặc ở khung mua vé nhanh: phim nổi bật, thẻ phim và khung mua vé cùng đổi theo
function setCinema(id) {
  const c = HOME.cinemas.find((x) => x.id === id);
  if (!c || c === HOME.cinema) return;
  HOME.cinema = c;
  if (window.BetaRememberCinema) window.BetaRememberCinema(id);
  document.querySelectorAll('#mv-cinema, #qb-cinema, select.cinema-select-official').forEach((s) => { s.value = id; });
  qbCinema();
  heroShows();
  cardTimes();
}

// ===== Vé sắp xem, hoặc đơn đang chờ thanh toán, của khách đã đăng nhập =====
async function myNext() {
  if (!window.BetaAuth || !BetaAuth.isLoggedIn()) return;
  let orders = [];
  try { orders = await Pay.getOrders({ limit: 20 }); } catch (e) { return; }
  const ahead = orders.filter((o) => o.kind !== 'FNB' && o.show_at && new Date(o.show_at) > new Date()).sort((a, b) => new Date(a.show_at) - new Date(b.show_at));
  const wait = ahead.find((o) => o.status === 'PENDING' && o.channel !== 'QUAY'), o = wait || ahead.find((x) => x.has_ticket);
  if (!o) return;
  const m = Pay.movieOf(o), box = hEl('my-next');
  box.innerHTML = `<div class="mn-card${wait ? ' wait' : ''}"><img src="${hEsc(m.poster)}" alt="" width="52" height="78">
    <div><p class="mn-top">${wait ? 'Đơn đang chờ thanh toán' : Pay.untilText(o.show_at)}</p><h2>${hEsc(m.title)}</h2>
      <p><b><span>${hEsc(o.show_time)}</span> <span>${hEsc(o.show_date)}</span></b> · <span>${hEsc(o.cinema)}</span> · <span>Ghế</span> <b>${hEsc((o.seats || []).join(', '))}</b></p></div>
    <a class="btn btn-secondary" href="${wait ? Pay.routeFor(o) : 'ticket.html?order=' + encodeURIComponent(o.code)}">${wait ? 'Thanh toán tiếp' : 'Mở vé'}</a></div>`;
  box.hidden = false;
}

// ===== Phim nổi bật =====
function renderHero(i, byUser) {
  const list = HOME.featured;
  if (!list.length) return;
  HOME.pick = (i + list.length) % list.length;
  const m = list[HOME.pick];
  const st = HOME.stats[m.key];
  const detail = 'phim/' + encodeURIComponent(m.key);
  const poster = `<img src="${hEsc(m.poster)}" alt="" width="400" height="633" fetchpriority="high">`;
  hEl('hero').classList.remove('loading');
  hEl('hero-text').innerHTML =
    `<a class="hero-mini" href="${detail}" tabindex="-1" aria-hidden="true">${poster}</a>
    <div class="hero-head">
      <div class="hero-tags">${Pay.ageBadge(m.age)}${st && st.rank && st.rank <= 3 ? `<span class="badge hero-top">Top ${st.rank} tuần này</span>` : ''}${m.status === 'SOON' ? '<span class="badge badge-format">Sắp chiếu</span>' : ''}</div>
      <h2${m.title.length > 26 ? ' class="long"' : ''}><a href="${detail}">${hEsc(m.title)}</a></h2>
      <p class="hero-meta">${[genresOf(m).join(', '), m.duration_min ? m.duration_min + ' phút' : ''].filter(Boolean).map((x) => '<span>' + hEsc(x) + '</span>').join(' · ')}</p>
    </div>
    ${m.synopsis ? `<p class="hero-syn">${hEsc(m.synopsis)}</p>` : ''}
    <div class="hero-shows" id="hero-shows"></div>
    <div class="hero-cta"><a class="btn btn-primary btn-lg" href="booking.html?movie=${encodeURIComponent(m.key)}">${m.status === 'SOON' ? 'Đặt trước' : 'Mua vé'}</a>${m.trailer ? `<button type="button" class="btn btn-on-dark btn-lg" data-trailer="${hEsc(m.trailer)}" data-title="${hEsc(m.title)}"><i class="ph-play" aria-hidden="true"></i> Xem trailer</button>` : ''}</div>`;
  const big = hEl('hero-poster');
  big.href = detail;
  big.innerHTML = poster;
  const bg = hEl('hero-bg');
  bg.style.backgroundImage = 'url("' + String(m.poster || '').replace(/["\\]/g, '') + '")';
  bg.classList.add('on');
  if (byUser) hEl('hero-pick').querySelectorAll('button').forEach((b, n) => b.setAttribute('aria-pressed', String(n === HOME.pick)));
  else hEl('hero-pick').innerHTML = list.length < 2 ? '' : list.map((x, n) => `<button type="button" aria-pressed="${n === HOME.pick}" aria-label="${hEsc(x.title)}" title="${hEsc(x.title)}" data-on-click="renderHero(${n}, true)"><img src="${hEsc(x.poster)}" alt="" width="60" height="90"><i></i></button>`).join('');
  heroShows();
}
// Suất gần nhất còn ghế ở rạp khách đang chọn: chạm một lần là tới sơ đồ ghế. Rạp đó chưa chiếu phim này thì gợi ý rạp khác
async function heroShows() {
  const m = HOME.featured[HOME.pick], c = HOME.cinema;
  if (!m || !c) return;
  const open = (s) => s.movie_key === m.key && s.seats_free !== 0;
  let title = `<span>Suất gần nhất tại</span> <b>${hEsc(c.name)}</b>`, list = [], today = '', other = false;
  try {
    const r = await showsOf(c.id);
    today = r.today; list = r.list.filter(open).slice(0, 4);
    if (!list.length && m.status !== 'SOON') {
      const all = await showsOfMovie(m.key);
      const near = new Map();
      all.filter(open).forEach((s) => { if (!near.has(s.cinema_id)) near.set(s.cinema_id, s); });
      list = [...near.values()].slice(0, 3); other = true;
      title = 'Suất gần nhất ở các rạp';
    }
  } catch (e) { return; }
  const box = hEl('hero-shows');
  if (HOME.featured[HOME.pick] !== m || !box) return;   // khách đã chuyển sang phim khác
  box.innerHTML = list.length
    ? `<p>${title}</p><div class="hero-times">${list.map((s) => `<a href="seats.html?showtime=${encodeURIComponent(s.id)}"><b>${hEsc(s.time)}</b><small>${other ? `<span>${hEsc(s.cinema.replace(/^Beta /, ''))}</span> · ` : ''}<span>${hEsc(dayLabel(s, today))}</span></small></a>`).join('')}</div>`
    : m.status === 'SOON' && m.release_date ? `<p>Khởi chiếu <b>${hEsc(m.release_date.split('-').reverse().join('/'))}</b></p>`
      : '<p>Phim chưa có suất chiếu trong 7 ngày tới.</p>';
}
// Điện thoại: vuốt ngang để đổi phim (vẫn có nút chấm tròn)
(function heroSwipe() {
  const el = hEl('hero');
  let x = null, y = 0;
  el.addEventListener('touchstart', (e) => { x = e.touches[0].clientX; y = e.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x === null) return;
    const dx = e.changedTouches[0].clientX - x, dy = e.changedTouches[0].clientY - y;
    x = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) renderHero(HOME.pick + (dx < 0 ? 1 : -1), true);
  }, { passive: true });
})();

// ===== Danh sách phim: nhóm phim và thể loại =====
const inTab = (card, tab) => (card.dataset.tab || 'now').split(' ').includes(tab);
const hasGenre = (card, g) => !g || (card.dataset.genre || '').split(',').some((x) => x.trim() === g);
const homeCards = () => [...document.querySelectorAll('#movie-grid .movie-card')];

function switchMovieTab(tab) {
  HOME.tab = tab;
  document.querySelectorAll('.movie-tab-btn').forEach((b) => {
    const on = b.id === 'tab-' + tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  drawMovies();
}
function drawMovies() {
  let shown = 0;
  homeCards().forEach((c) => {
    c.hidden = !(inTab(c, HOME.tab) && hasGenre(c, HOME.genre));
    if (!c.hidden) shown++;
  });
  hEl('mv-count').textContent = shown + ' phim';
  hEl('genre-now').textContent = HOME.genre || 'Thể loại';
  hEl('genre-btn').classList.toggle('on', !!HOME.genre);
  hEl('genre-clear').hidden = !HOME.genre;
  drawGenres();
  const empty = hEl('movie-empty');
  if (hEl('movie-grid').classList.contains('syncing')) return;   // đang tải danh sách thật
  empty.hidden = shown > 0;
  if (!shown) {
    const msg = HOME.genre ? 'Chưa có phim thể loại này ở mục đang xem.' : HOME.tab === 'soon' ? 'Chưa có phim sắp chiếu.' : HOME.tab === 'special' ? 'Chưa có suất chiếu đặc biệt nào.' : 'Chưa có phim nào.';
    empty.innerHTML = `<p>${msg}</p>` + (HOME.genre ? '<button type="button" class="btn btn-outline" data-on-click="pickGenre(\'\')">Xem mọi thể loại</button>'
      : HOME.tab !== 'now' ? '<button type="button" class="btn btn-outline" data-on-click="switchMovieTab(\'now\')">Xem phim đang chiếu</button>' : '');
  }
}
// Chỉ hiện thể loại có phim ở mục đang xem, kèm số phim; nhiều phim đứng trước
function drawGenres() {
  const count = {};
  homeCards().filter((c) => inTab(c, HOME.tab)).forEach((c) => (c.dataset.genre || '').split(',').map((x) => x.trim()).filter(Boolean).forEach((g) => { count[g] = (count[g] || 0) + 1; }));
  const all = homeCards().filter((c) => inTab(c, HOME.tab)).length;
  const list = Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b, 'vi'));
  hEl('genre-chips').innerHTML = [['', 'Tất cả', all], ...list.map((g) => [g, g, count[g]])].map(([g, label, n]) =>
    `<button type="button" class="chip" aria-pressed="${HOME.genre === g}" data-genre="${hEsc(g)}" data-on-click="pickGenre(this.dataset.genre)"><span>${hEsc(label)}</span><small>${n}</small></button>`).join('');
  hEl('mv-filter').hidden = list.length < 2 && !HOME.genre;
}
function pickGenre(g) {
  HOME.genre = g;
  toggleGenre(false);
  drawMovies();
}
function toggleGenre(open) {
  const btn = hEl('genre-btn'), panel = hEl('genre-panel');
  const was = !panel.hidden;
  const on = typeof open === 'boolean' ? open : !was;
  if (on === was) return;
  panel.hidden = !on;
  hEl('genre-back').hidden = !on;
  btn.setAttribute('aria-expanded', String(on));
  if (on && innerWidth > 640) panel.scrollIntoView({ block: 'nearest' });
  if (on) (panel.querySelector('[aria-pressed="true"]') || panel.querySelector('button')).focus({ preventScroll: true });
  else btn.focus({ preventScroll: true });
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !hEl('genre-panel').hidden) toggleGenre(false); });
document.addEventListener('click', (e) => { if (!hEl('genre-panel').hidden && !hEl('mv-filter').contains(e.target) && document.contains(e.target)) toggleGenre(false); });
hEl('mv-filter').addEventListener('focusout', (e) => { if (e.relatedTarget && !hEl('mv-filter').contains(e.relatedTarget) && !hEl('genre-panel').hidden) { hEl('genre-panel').hidden = true; hEl('genre-back').hidden = true; hEl('genre-btn').setAttribute('aria-expanded', 'false'); } });

// ===== Tin và ưu đãi: banner Quản lý đặt ở admin > Danh mục > Banner =====
function bannerNav() {
  const wrap = hEl('banners'), track = wrap.querySelector('.banner-track');
  const n = track.querySelectorAll('.slider-item').length;
  track.classList.toggle('one', n === 1);
  const max = track.scrollWidth - track.clientWidth;
  wrap.querySelector('.prev').hidden = max < 8 || track.scrollLeft < 8;
  wrap.querySelector('.next').hidden = max < 8 || track.scrollLeft > max - 8;
}
function moveBanner(step) {
  const track = hEl('banners').querySelector('.banner-track'), item = track.querySelector('.slider-item');
  if (item) track.scrollBy({ left: step * (item.offsetWidth + 20), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function applyBanners(list) {
  if (!Array.isArray(list) || !list.length) return;   // chưa có banner: giữ hai ảnh mặc định
  hEl('banners').querySelector('.banner-track').innerHTML = list.map((b) => {
    const pic = `<picture>${b.image_mobile ? `<source media="(max-width: 640px)" srcset="${hEsc(b.image_mobile)}">` : ''}<img src="${hEsc(b.image)}" alt="${hEsc(b.title)}" width="1702" height="621" loading="lazy" decoding="async"></picture>`;
    return `<div class="slider-item">${b.link ? `<a href="${hEsc(b.link)}">${pic}</a>` : pic}</div>`;
  }).join('');
  bannerNav();
}
hEl('banners').querySelector('.banner-track').addEventListener('scroll', bannerNav, { passive: true });
window.addEventListener('resize', bannerNav);
bannerNav();

// ===== Mua vé nhanh =====
const QB = { today: '', list: [] };
const qbOpt = (v, t, dis) => `<option value="${hEsc(v)}"${dis ? ' disabled' : ''}>${hEsc(t)}</option>`;
function toggleQuickBuy() {
  const on = hEl('quick-buy').classList.toggle('open');
  hEl('qb-toggle').setAttribute('aria-expanded', String(on));
}
function qbHint(html, bad) {
  const p = hEl('qb-hint');
  p.innerHTML = html || '';
  p.hidden = !html;
  p.classList.toggle('bad', !!bad);
}
// Ngày: chỉ ngày còn suất. Suất: tự chọn suất gần nhất còn ghế, khách đổi lại nếu muốn
function qbDates() {
  const movie = hEl('qb-movie').value, dSel = hEl('qb-date'), keep = dSel.value;
  const list = QB.list.filter((s) => !movie || s.movie_key === movie);
  const days = [...new Map(list.map((s) => [s.date, s.date === QB.today ? 'Hôm nay ' + s.date_label.replace(/^\S+ /, '') : s.date_label])).entries()];
  dSel.disabled = !days.length;
  dSel.innerHTML = days.length ? days.map(([d, l]) => qbOpt(d, l)).join('') : qbOpt('', 'Chưa có suất');
  if (days.some(([d]) => d === keep)) dSel.value = keep;
  qbTimes();
}
function qbTimes() {
  const movie = hEl('qb-movie').value, tSel = hEl('qb-time');
  qbHint('');
  hEl('quick-buy').querySelectorAll('.need').forEach((x) => x.classList.remove('need'));
  if (!movie) { tSel.disabled = true; tSel.innerHTML = qbOpt('', 'Chọn phim trước'); return; }
  const list = QB.list.filter((s) => s.movie_key === movie && s.date === hEl('qb-date').value);
  tSel.disabled = !list.length;
  const fmts = new Set(list.map((s) => s.format)).size;   // chỉ ghi định dạng khi ngày đó có từ hai loại trở lên
  tSel.innerHTML = list.length ? list.map((s) => qbOpt(s.id, s.time + (fmts > 1 ? ' · ' + s.format : '') + (s.seats_free ? ' · còn ' + s.seats_free + ' ghế' : ' · hết vé'), !s.seats_free)).join('') : qbOpt('', 'Chưa có suất');
  const first = list.find((s) => s.seats_free);
  if (first) tSel.value = first.id;
  if (!list.length) qbHint(`Rạp này chưa có suất chiếu phim bạn chọn. Hãy đổi rạp hoặc <a href="phim/${encodeURIComponent(movie)}">xem lịch của phim ở các rạp</a>.`);
}
async function qbCinema() {
  const id = hEl('qb-cinema').value;
  // Khóa Ngày, Suất trong lúc tải: bấm Mua vé sớm sẽ không vào nhầm suất của rạp vừa đổi
  QB.list = [];
  for (const k of ['qb-date', 'qb-time']) { hEl(k).disabled = true; hEl(k).innerHTML = qbOpt('', 'Đang tải…'); }
  try {
    const r = await showsOf(id);
    if (hEl('qb-cinema').value !== id) return;
    QB.today = r.today; QB.list = r.list;
    qbDates();
  } catch (e) { qbHint('Không tải được lịch chiếu. Kiểm tra kết nối mạng rồi chọn lại rạp.', true); }
}
function qbSetup(cinemas) {
  const now = HOME.movies.filter((m) => m.status !== 'SOON');
  hEl('qb-movie').innerHTML = qbOpt('', now.length ? 'Chọn phim' : 'Chưa có phim đang chiếu') + now.map((m) => qbOpt(m.key, m.title)).join('');
  hEl('qb-cinema').innerHTML = cinemas.map((c) => qbOpt(c.id, c.name)).join('');
  hEl('mv-cinema').innerHTML = hEl('qb-cinema').innerHTML;
  hEl('mv-cinema').value = HOME.cinema.id;
  hEl('mv-cinema-box').hidden = false;
  hEl('qb-cinema').disabled = false;
  hEl('qb-cinema').value = HOME.cinema.id;
  qbCinema();
}
hEl('qb-movie').onchange = qbDates;
hEl('qb-cinema').onchange = () => setCinema(hEl('qb-cinema').value);
hEl('mv-cinema').onchange = () => setCinema(hEl('mv-cinema').value);
hEl('qb-date').onchange = qbTimes;
hEl('qb-go').onclick = () => {
  const miss = !hEl('qb-movie').value ? 'qb-movie' : !hEl('qb-time').value ? (hEl('qb-time').disabled ? 'qb-cinema' : 'qb-time') : '';
  if (miss) {
    hEl(miss).classList.add('need');
    hEl(miss).focus();
    if (miss === 'qb-movie') qbHint('Hãy chọn phim bạn muốn xem.', true);
    return;
  }
  if (window.BetaRememberCinema) window.BetaRememberCinema(hEl('qb-cinema').value);
  location.href = 'seats.html?showtime=' + encodeURIComponent(hEl('qb-time').value);
};

// ===== Tải dữ liệu =====
(async function loadHome() {
  const grid = hEl('movie-grid');
  // "Suất chiếu đặc biệt" đánh dấu trong thẻ viết sẵn (data-tab="now special")
  homeCards().forEach((c) => { if (inTab(c, 'special')) HOME.special.add(c.dataset.key); });
  const done = () => { grid.classList.remove('syncing'); drawMovies(); };
  const slow = setTimeout(done, 4000);   // mạng chậm: không giữ khung trống quá 4 giây

  Pay.catalog('banners').then((r) => applyBanners(r.banners)).catch(() => { /* giữ ảnh mặc định */ });
  Pay.catalog('posts', { limit: 3 }).then(({ posts }) => {
    hEl('home-posts').innerHTML = posts.length ? '<div class="post-grid">' + posts.map((p) => Pay.postCard(p)).join('') + '</div>' : '<p class="m">Hiện chưa có ưu đãi nào.</p>';
  }).catch(() => { hEl('home-posts').innerHTML = '<p class="m">Không tải được ưu đãi. <a class="link" href="tin-tuc.html">Mở trang Tin mới và ưu đãi</a></p>'; });
  const stats = Pay.catalog('movie_stats').then((r) => r.stats || {}).catch(() => ({}));

  try {
    const [{ movies }, { cinemas }] = await Promise.all([Pay.catalog('movies'), Pay.catalog('cinemas')]);
    HOME.movies = movies;
    let saved = null; try { saved = localStorage.getItem('BETA_CINEMA'); } catch (e) { /* bỏ qua */ }
    HOME.cinema = cinemas.find((c) => c.id === saved) || cinemas[0] || null;

    grid.innerHTML = movies.map((m) => Pay.movieCard(m, { tab: (m.status === 'SOON' ? 'soon' : 'now') + (HOME.special.has(m.key) ? ' special' : '') })).join('');
    clearTimeout(slow); done();
    ['now', 'soon', 'special'].forEach((t) => { hEl('tab-' + t).querySelector('small').textContent = homeCards().filter((c) => inTab(c, t)).length; });
    HOME.cinemas = cinemas;
    if (HOME.cinema) { qbSetup(cinemas); cardTimes(); }
    myNext();

    // Phim nổi bật: bán chạy trước, sau đó theo thứ tự danh sách. Chờ bảng xếp hạng tối đa 0,8 giây để không đổi phim trước mắt khách
    HOME.stats = await Promise.race([stats, new Promise((r) => setTimeout(() => r({}), 800))]);
    const rank = (m) => (HOME.stats[m.key] && HOME.stats[m.key].rank) || 99;
    const now = movies.filter((m) => m.status !== 'SOON');
    HOME.featured = (now.length ? now : movies).map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).slice(0, 5).map((x) => x.m);
    if (HOME.featured.length) renderHero(0); else hEl('hero').hidden = true;
    stats.then((s) => homeCards().forEach((c) => {
      const box = c.querySelector('.mc-poster');
      if (s[c.dataset.key] && !box.querySelector('.movie-rank, .movie-rating')) box.insertAdjacentHTML('beforeend', Pay.movieStat(s[c.dataset.key]));
    }));
  } catch (e) {
    console.warn('Không tải được danh sách phim:', e.message);
    clearTimeout(slow); done();
    hEl('hero').classList.remove('loading');
    hEl('hero-text').innerHTML = '<div class="hero-head"><h2>Đặt vé xem phim tại Beta Cinemas</h2><p class="hero-meta">Chưa tải được lịch chiếu mới nhất. Kiểm tra kết nối mạng rồi thử lại.</p></div><div class="hero-cta"><button type="button" class="btn btn-primary btn-lg" data-on-click="location.reload()">Tải lại</button></div>';
    hEl('quick-buy').hidden = true;
  }
})();
