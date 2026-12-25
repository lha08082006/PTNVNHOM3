// js/home.js - mã của home.html: phim nổi bật (nền kính lỏng), mua vé nhanh, lịch hôm nay theo giờ, danh sách phim, lọc thể loại, tin và ưu đãi.
// Mọi thông tin phim lấy từ database: Quản lý sửa tên, poster, nhãn tuổi, thể loại, trailer, trạng thái trong admin là trang chủ đổi theo.
const HOME = { movies: [], stats: {}, special: new Set(), tab: 'now', genre: '', hero: null, cinema: null, cinemas: [] };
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


// ===== Lịch hôm nay của rạp đang chọn: phim xếp hàng, giờ xếp cột; điện thoại xếp theo từng giờ. Chạm một suất là tới sơ đồ ghế =====
const hourOf = (t) => { const [h, m] = String(t).split(':').map(Number); return h + m / 60 + (h < 5 ? 24 : 0); };   // suất sau nửa đêm thuộc đêm hôm trước
const TL_MIN = 2.2;   // cuống vé ngắn nhất, tính theo giờ, để chữ trong cuống không bị cắt
let tlNo = 0;
async function timeline() {
  const no = ++tlNo, c = HOME.cinema, box = hEl('timeline');
  if (!c) return;
  box.classList.add('wait');
  let r = null;
  try { r = await showsOf(c.id); } catch (e) { /* báo bên dưới */ }
  if (no !== tlNo) return;
  box.classList.remove('wait');
  const open = r ? r.list.filter((s) => s.seats_free > 0) : [];
  const day = open.length ? open[0].date : '', list = open.filter((s) => s.date === day);
  hEl('today-title').textContent = !day || day === r.today ? 'Hôm nay ở' : 'Suất sắp tới ở';
  if (!list.length) {
    box.innerHTML = `<p class="tl-none">${r ? 'Rạp này chưa có suất chiếu nào trong 7 ngày tới. Bạn chọn rạp khác ở trên nhé.' : 'Chưa tải được giờ chiếu. Kiểm tra kết nối mạng rồi chọn lại rạp.'}</p>`;
    return;
  }
  const shows = list.map((s) => { const a = hourOf(s.time); let b = s.end_time ? hourOf(s.end_time) : a + 2; if (b <= a) b += 24; return { s, a, b: Math.max(b, a + TL_MIN) }; }).sort((x, y) => x.a - y.a);
  const lo = Math.floor(shows[0].a), hi = Math.ceil(Math.max(...shows.map((x) => x.b))), h = hi - lo;
  const films = new Map();
  shows.forEach((x) => { const k = x.s.movie_key; if (!films.has(k)) films.set(k, []); films.get(k).push(x); });
  const rows = [...films].map(([key, xs]) => {
    const ends = [];   // hai phòng chiếu cùng phim gần giờ nhau thì cuống vé xếp hai tầng
    xs.forEach((x) => { let l = ends.findIndex((e) => e <= x.a); if (l < 0) l = ends.length; ends[l] = x.b; x.l = l; });
    const m = HOME.movies.find((f) => f.key === key) || xs[0].s.movie || {}, price = Math.min(...xs.map((x) => (x.s.prices && x.s.prices.standard) || Infinity));
    return `<div class="tl-row"><a class="tl-film" href="phim/${encodeURIComponent(key)}"><img src="${hEsc(m.poster)}" alt="" width="44" height="64" loading="lazy"><b>${hEsc(m.title)}</b><small>${isFinite(price) ? `<span>từ ${Pay.vnd(price)}</span>` : ''}</small></a>
      <div class="tl-lane" style="--n:${ends.length}">${xs.map((x) => Pay.slot(x.s).replace('<a ', `<a style="--x:${((x.a - lo) / h).toFixed(4)};--w:${((x.b - x.a) / h).toFixed(4)};--l:${x.l}" `)).join('')}</div></div>`;
  }).join('');
  const nowD = new Date(Date.now() + 7 * 3600e3), now = nowD.getUTCHours() + nowD.getUTCMinutes() / 60;
  const line = day === r.today && now >= lo && now <= hi ? `<div class="tl-now" style="--x:${((now - lo) / h).toFixed(4)}" aria-hidden="true"><span>Bây giờ</span></div>` : '';
  const hours = Array.from({ length: h }, (_, i) => `<span style="--x:${(i / h).toFixed(4)}">${String((lo + i) % 24).padStart(2, '0')}:00</span>`).join('');
  const byHour = new Map();
  shows.forEach((x) => { const k = Math.floor(x.a); if (!byHour.has(k)) byHour.set(k, []); byHour.get(k).push(x.s); });
  let n = 0;
  const phone = [...byHour].map(([k, ss]) => { const first = n; n += ss.length; return `<li class="tl-hour"${first >= 6 ? ' hidden' : ''}><h3>${String(k % 24).padStart(2, '0')}<span aria-hidden="true">h</span></h3><ul>${ss.map((s) => {
    const m = HOME.movies.find((f) => f.key === s.movie_key) || s.movie || {}, low = s.seats_free <= 10;
    return `<li><a href="seats.html?showtime=${encodeURIComponent(s.id)}"><img src="${hEsc(m.poster)}" alt="" width="40" height="58" loading="lazy"><b>${hEsc(m.title)}</b><small${low ? ' class="low"' : ''}><span>${hEsc(s.time)}${s.end_time ? ' → ' + hEsc(s.end_time) : ''}</span>, <span>${low ? 'chỉ còn' : 'còn'} ${s.seats_free} ghế</span></small></a></li>`;
  }).join('')}</ul></li>`; }).join('');
  box.innerHTML = `<div class="tl-board" style="--h:${h}"><div class="tl-hours" aria-hidden="true"><i></i><div>${hours}</div></div>${rows}${line}</div>
    <div class="tl-list"><ul>${phone}</ul>${n > 6 && /hidden/.test(phone) ? `<button type="button" class="btn tl-more" data-on-click="moreShows()">Xem cả ${n} suất</button>` : ''}</div>`;
}
function moreShows() {
  document.querySelectorAll('#timeline .tl-hour[hidden]').forEach((x) => { x.hidden = false; });
  document.querySelector('.tl-more').hidden = true;
}
// Đổi rạp ở lịch hôm nay hoặc ở khung mua vé nhanh: phim nổi bật, lịch và khung mua vé cùng đổi theo
function setCinema(id) {
  const c = HOME.cinemas.find((x) => x.id === id);
  if (!c || c === HOME.cinema) return;
  HOME.cinema = c;
  if (window.BetaRememberCinema) window.BetaRememberCinema(id);
  document.querySelectorAll('#mv-cinema, #qb-cinema, select.cinema-select-official').forEach((s) => { s.value = id; });
  qbCinema();
  heroShows();
  timeline();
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
  box.classList.toggle('wait', !!wait);
  box.innerHTML = `<div class="container mn-card"><img src="${hEsc(m.poster)}" alt="" width="52" height="78">
    <div><p class="mn-top">${wait ? 'Đơn đang chờ thanh toán' : Pay.untilText(o.show_at)}</p><h2>${hEsc(m.title)}</h2>
      <p><b><span>${hEsc(o.show_time)}</span> <span>${hEsc(o.show_date)}</span></b> · <span>${hEsc(o.cinema)}</span> · <span>Ghế</span> <b>${hEsc((o.seats || []).join(', '))}</b></p></div>
    <a class="btn btn-secondary" href="${wait ? Pay.routeFor(o) : 'ticket.html?order=' + encodeURIComponent(o.code)}">${wait ? 'Thanh toán tiếp' : 'Mở vé'}</a></div>`;
  box.hidden = false;
}

// ===== Phim nổi bật: một phim, nền là poster của chính phim đó, thông tin nằm trên tấm kính lỏng =====
function renderHero() {
  const m = HOME.hero, st = HOME.stats[m.key], detail = 'phim/' + encodeURIComponent(m.key);
  // Mục nào Quản lý chưa nhập trong admin thì không hiện
  const facts = [['Khởi chiếu', m.release_date ? m.release_date.split('-').reverse().join('/') : ''], ['Đạo diễn', m.director], ['Diễn viên', m.cast], ['Ngôn ngữ', m.language]].filter(([, v]) => v);
  hEl('hero-bg').innerHTML = `<img src="${hEsc(m.poster)}" alt="">`;
  hEl('hero-card').innerHTML = `<a class="fac-poster" href="${detail}" tabindex="-1" aria-hidden="true"><img src="${hEsc(m.poster)}" alt="" width="400" height="633" fetchpriority="high"></a>
    <div class="fac-main"><div class="fac-head"><div class="fac-top">${Pay.ageBadge(m.age)}${m.status === 'SOON' ? '<b>Sắp chiếu</b>' : st && st.rank && st.rank <= 3 ? `<b>Bán chạy thứ ${st.rank} tuần này</b>` : ''}</div>
      <h2${m.title.length > 26 ? ' class="long"' : ''}><a href="${detail}">${hEsc(m.title)}</a></h2>
      <p class="fac-meta">${[genresOf(m).join(', '), m.duration_min ? m.duration_min + ' phút' : ''].filter(Boolean).map((x) => '<span>' + hEsc(x) + '</span>').join(', ')}</p></div>
      ${m.synopsis ? `<p class="fac-syn">${hEsc(m.synopsis)}</p>` : ''}
      ${facts.length ? `<dl class="fac-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${hEsc(v)}</dd></div>`).join('')}</dl>` : ''}
      <div class="fac-cta"><a class="btn btn-primary btn-lg" href="booking.html?movie=${encodeURIComponent(m.key)}">${m.status === 'SOON' ? 'Đặt trước' : 'Mua vé'}</a>${m.trailer ? `<button type="button" class="btn btn-lg" data-trailer="${hEsc(m.trailer)}" data-title="${hEsc(m.title)}">Xem trailer</button>` : ''}</div></div>
    <div class="fac-shows" id="hero-shows"></div>`;
  HOME.heroDay = '';
  hEl('hero').classList.remove('loading');
  heroShows();
  liquidGlass(hEl('hero-card'));
}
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
    const map = hEl('liquid-map');
    map.setAttribute('href', cv.toDataURL()); map.setAttribute('width', w); map.setAttribute('height', h);
    el.classList.add('liquid');
  };
  new ResizeObserver(draw).observe(el);
}
// Lịch chiếu của phim nổi bật ở rạp đang chọn: chọn ngày trước, rồi tới các suất của ngày đó. Rạp đó chưa chiếu phim này thì gợi ý rạp khác
async function heroShows() {
  const m = HOME.hero, c = HOME.cinema;
  if (!m || !c) return;
  let list = [], today = '', other = false;
  try {
    const r = await showsOf(c.id), mine = (s) => s.movie_key === m.key;
    today = r.today; list = r.list.filter(mine);
    if (!list.length && m.status !== 'SOON') { list = await showsOfMovie(m.key); other = true; }
  } catch (e) { return; }
  const box = hEl('hero-shows');
  if (HOME.cinema !== c || HOME.hero !== m || !box) return;   // khách đã đổi rạp trong lúc tải
  if (!list.length) {
    box.innerHTML = m.status === 'SOON' ? '<p>Phim sắp khởi chiếu, lịch chiếu sẽ được cập nhật sớm.</p>' : '<p>Phim chưa có suất chiếu trong 7 ngày tới.</p>';
    return;
  }
  box.innerHTML = `<p>${other ? 'Lịch chiếu ở các rạp khác' : `<span>Lịch chiếu tại</span> <b>${hEsc(c.name)}</b>`}</p><div class="day-row" role="group" aria-label="Chọn ngày chiếu"></div><div class="slots" aria-live="polite"></div>`;
  const days = [...new Set(list.map((s) => s.date))].sort();
  const pick = (d) => {
    HOME.heroDay = d;   // đổi rạp thì vẫn giữ ngày khách đã chọn
    Pay.dayStrip(box.querySelector('.day-row'), days, d, today, pick);
    const of = list.filter((s) => s.date === d), first = new Map();
    of.forEach((s) => { if (s.seats_free > 0 && !first.has(s.cinema_id)) first.set(s.cinema_id, s); });
    box.querySelector('.slots').innerHTML = !other ? Pay.slots(of)
      : [...first.values()].map((s) => `<a class="slot" href="seats.html?showtime=${encodeURIComponent(s.id)}"><b>${hEsc(s.time)}</b><small>${hEsc(s.cinema.replace(/^Beta /, ''))}</small><span>Còn ${s.seats_free} ghế</span></a>`).join('') || '<p>Ngày này đã hết vé. Bạn chọn ngày khác nhé.</p>';
  };
  const free = list.find((s) => s.seats_free > 0);
  pick(days.includes(HOME.heroDay) ? HOME.heroDay : (free || list[0]).date);
}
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
    empty.innerHTML = `<p>${msg}</p>` + (HOME.genre ? '<button type="button" class="btn" data-on-click="pickGenre(\'\')">Xem mọi thể loại</button>'
      : HOME.tab !== 'now' ? '<button type="button" class="btn" data-on-click="switchMovieTab(\'now\')">Xem phim đang chiếu</button>' : '');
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
    if (HOME.cinema) { qbSetup(cinemas); timeline(); }
    myNext();

    // Phim nổi bật: bán chạy trước, sau đó theo thứ tự danh sách. Chờ bảng xếp hạng tối đa 0,8 giây để không đổi phim trước mắt khách
    HOME.stats = await Promise.race([stats, new Promise((r) => setTimeout(() => r({}), 800))]);
    const rank = (m) => (HOME.stats[m.key] && HOME.stats[m.key].rank) || 99;
    const now = movies.filter((m) => m.status !== 'SOON');
    HOME.hero = (now.length ? now : movies).map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).map((x) => x.m)[0];
    if (HOME.hero) renderHero(); else hEl('hero').hidden = true;
    stats.then((s) => homeCards().forEach((c) => {
      const box = c.querySelector('.mc-poster');
      if (s[c.dataset.key] && !box.querySelector('.movie-rank, .movie-rating')) box.insertAdjacentHTML('beforeend', Pay.movieStat(s[c.dataset.key]));
    }));
  } catch (e) {
    console.warn('Không tải được danh sách phim:', e.message);
    clearTimeout(slow); done();
    hEl('hero').classList.remove('loading');
    hEl('hero-card').innerHTML = '<div class="fac-fail"><h2>Đặt vé xem phim tại Beta Cinemas</h2><p>Chưa tải được lịch chiếu mới nhất. Kiểm tra kết nối mạng rồi thử lại.</p><button type="button" class="btn btn-primary btn-lg" data-on-click="location.reload()">Tải lại</button></div>';
    hEl('today').hidden = true;
    hEl('quick-buy').hidden = true;
  }
})();
