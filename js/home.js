// js/home.js - mã của home.html: slide banner, mua vé nhanh, lịch hôm nay theo giờ, danh sách phim, lọc thể loại, tin và ưu đãi.
// Mọi thông tin phim lấy từ database: Quản lý sửa tên, poster, nhãn tuổi, thể loại, trailer, trạng thái trong admin là trang chủ đổi theo.
const HOME = { movies: [], stats: {}, special: new Set(), tab: 'now', genre: '', cinema: null, cinemas: [] };
const hEl = (id) => document.getElementById(id);
const hEsc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const genresOf = (m) => String(m.genre || String(m.meta || '').split('·')[0]).split(',').map((x) => x.trim()).filter(Boolean);

// Lịch chiếu 7 ngày của một rạp: lịch hôm nay và khung mua vé nhanh dùng chung, mỗi rạp chỉ tải một lần
const homeShows = {};
function showsOf(cinemaId) {
  if (!homeShows[cinemaId]) {
    homeShows[cinemaId] = Pay.catalog('showtimes', { cinema: cinemaId, days: 7 })
      .then((r) => ({ today: r.today || '', list: (r.showtimes || []).slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)) }))
      .catch((e) => { delete homeShows[cinemaId]; throw e; });
  }
  return homeShows[cinemaId];
}

// ===== Lịch hôm nay của rạp đang chọn: phim xếp hàng, giờ xếp cột; điện thoại xếp theo từng giờ. Chạm một suất là tới sơ đồ ghế =====
const hourOf = (t) => { const [h, m] = String(t).split(':').map(Number); return h + m / 60 + (h < 5 ? 24 : 0); };   // suất sau nửa đêm thuộc đêm hôm trước
const TL_ROWS = 8;   // số phim hiện sẵn trên máy tính, còn lại nằm sau nút Xem cả ... phim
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
    box.innerHTML = `<p class="tl-none">${r ? 'Rạp này chưa có suất chiếu nào trong 7 ngày tới. Bạn chọn rạp khác ở đầu trang nhé.' : 'Chưa tải được giờ chiếu. Kiểm tra kết nối mạng rồi tải lại trang.'}</p>`;
    return;
  }
  // Cuống vé ngắn nhất 88px để chữ không bị cắt: đổi ra giờ theo bề rộng của lịch
  const span = (hourOf(list[list.length - 1].time) - hourOf(list[0].time)) + 3, min = 88 * span / Math.max(box.clientWidth - 276, 600);
  const shows = list.map((s) => { const a = hourOf(s.time); let b = s.end_time ? hourOf(s.end_time) : a + 2; if (b <= a) b += 24; return { s, a, b: Math.max(b, a + min) }; }).sort((x, y) => x.a - y.a);
  const lo = Math.floor(shows[0].a), hi = Math.ceil(Math.max(...shows.map((x) => x.b))), h = hi - lo;
  const films = new Map();
  shows.forEach((x) => { const k = x.s.movie_key; if (!films.has(k)) films.set(k, []); films.get(k).push(x); });
  const rows = [...films].map(([key, xs], i) => {
    const ends = [];   // hai phòng chiếu cùng phim gần giờ nhau thì cuống vé xếp hai tầng
    xs.forEach((x) => { let l = ends.findIndex((e) => e <= x.a); if (l < 0) l = ends.length; ends[l] = x.b; x.l = l; });
    const m = HOME.movies.find((f) => f.key === key) || xs[0].s.movie || {}, price = Math.min(...xs.map((x) => (x.s.prices && x.s.prices.standard) || Infinity));
    return `<div class="tl-row"${i >= TL_ROWS && films.size > TL_ROWS + 1 ? ' hidden' : ''}><a class="tl-film" href="phim/${encodeURIComponent(key)}"><img src="${hEsc(m.poster)}" alt="" width="44" height="64" loading="lazy"><b>${hEsc(m.title)}</b><small>${isFinite(price) ? `<span>từ ${Pay.vnd(price)}</span>` : ''}</small></a>
      <div class="tl-lane stack" style="--n:${ends.length}">${xs.map((x) => Pay.slot(x.s, true).replace('<a ', `<a style="--x:${((x.a - lo) / h).toFixed(4)};--w:${((x.b - x.a) / h).toFixed(4)};--l:${x.l}" `)).join('')}</div></div>`;
  }).join('');
  const nowD = new Date(Date.now() + 7 * 3600e3), now = nowD.getUTCHours() + nowD.getUTCMinutes() / 60;
  const isNow = day === r.today && now >= lo && now <= hi;
  const line = isNow ? `<div class="tl-now" style="--x:${((now - lo) / h).toFixed(4)}" aria-hidden="true"><span>Bây giờ</span></div>` : '';
  // Nhãn "Bây giờ" nằm trên hàng giờ: mốc giờ bị nhãn che thì bỏ chữ
  const under = (t) => isNow && t > now - 0.3 && t < now + 0.95;
  const hours = Array.from({ length: h }, (_, i) => `<span style="--x:${(i / h).toFixed(4)}">${under(lo + i) ? '' : String((lo + i) % 24).padStart(2, '0') + ':00'}</span>`).join('');
  const byHour = new Map();
  shows.forEach((x) => { const k = Math.floor(x.a); if (!byHour.has(k)) byHour.set(k, []); byHour.get(k).push(x.s); });
  let n = 0;
  const phone = [...byHour].map(([k, ss]) => { const first = n; n += ss.length; return `<li class="tl-hour"${first >= 6 ? ' hidden' : ''}><h3>${String(k % 24).padStart(2, '0')}<span aria-hidden="true">h</span></h3><ul>${ss.map((s) => {
    const m = HOME.movies.find((f) => f.key === s.movie_key) || s.movie || {}, low = s.seats_free <= 10;
    return `<li><a href="seats.html?showtime=${encodeURIComponent(s.id)}"><img src="${hEsc(m.poster)}" alt="" width="40" height="58" loading="lazy"><b>${hEsc(m.title)}</b><small${low ? ' class="low"' : ''}><span>${hEsc(s.time)}${s.end_time ? ' → ' + hEsc(s.end_time) : ''}</span>, <span>${low ? 'chỉ còn' : 'còn'} ${s.seats_free} ghế</span></small></a></li>`;
  }).join('')}</ul></li>`; }).join('');
  box.innerHTML = `<div class="tl-board" style="--h:${h}"><div class="tl-hours" aria-hidden="true"><i></i><div>${hours}</div></div>${rows}${line}</div>${/tl-row" hidden/.test(rows) ? `<button type="button" class="btn tl-all" data-on-click="moreFilms()">Xem cả ${films.size} phim hôm nay</button>` : ''}
    <div class="tl-list"><ul>${phone}</ul>${n > 6 && /hidden/.test(phone) ? `<button type="button" class="btn tl-more" data-on-click="moreShows()">Xem cả ${n} suất</button>` : ''}</div>`;
}
function moreFilms() {
  const rest = [...document.querySelectorAll('#timeline .tl-row[hidden]')];
  rest.forEach((x) => { x.hidden = false; });
  document.querySelector('.tl-all').hidden = true;
  rest[0].querySelector('a').focus({ preventScroll: true });
}
function moreShows() {
  document.querySelectorAll('#timeline .tl-hour[hidden]').forEach((x) => { x.hidden = false; });
  document.querySelector('.tl-more').hidden = true;
}
// Trang chủ chỉ có một ô chọn rạp, ở đầu trang (site-chrome.js gọi BetaPickCinema khi khách đổi): lịch hôm nay và khung mua vé nhanh cùng đổi theo
function setCinema(id) {
  const c = HOME.cinemas.find((x) => x.id === id);
  if (!c || c === HOME.cinema) return;
  HOME.cinema = c;
  if (window.BetaRememberCinema) window.BetaRememberCinema(id);
  atCinema();
  qbCinema();
  timeline();
}
const atCinema = () => document.querySelectorAll('.at-cinema').forEach((x) => { x.textContent = HOME.cinema.name; });
window.BetaPickCinema = (id) => {
  setCinema(id);
  // Lịch còn nằm dưới mép màn hình thì cuộn tới, để khách thấy việc đổi rạp có tác dụng; đang chọn dở ở khung mua vé thì đứng yên
  const today = hEl('today');
  if (!hEl('qb-movie').value && today.getBoundingClientRect().top > innerHeight * 0.7) today.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
};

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

// ===== Danh sách phim: nhóm phim và thể loại =====
const inTab = (card, tab) => (card.dataset.tab || 'now').split(' ').includes(tab);
const hasGenre = (card, g) => !g || (card.dataset.genre || '').split(',').some((x) => x.trim() === g);
const homeCards = () => [...document.querySelectorAll('#movie-grid .movie-card')];

function switchMovieTab(tab) {
  HOME.tab = tab;
  HOME.all = false;
  document.querySelectorAll('.movie-tab-btn').forEach((b) => {
    const on = b.id === 'tab-' + tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  drawMovies();
}
function drawMovies() {
  // Hiện sẵn hai hàng (điện thoại bốn hàng), phần còn lại sau nút Xem cả ... phim; chỉ dư một hàng lẻ dưới nửa thì vẫn gập
  const cols = getComputedStyle(hEl('movie-grid')).gridTemplateColumns.split(' ').length, first = cols * (cols < 3 ? 4 : 2);
  const fit = homeCards().filter((c) => inTab(c, HOME.tab) && hasGenre(c, HOME.genre)), shown = fit.length, cut = !HOME.all && shown > first;
  homeCards().forEach((c) => { const i = fit.indexOf(c); c.hidden = i < 0 || (cut && i >= first); });
  hEl('mv-all').hidden = !cut;
  hEl('mv-all').textContent = `Xem cả ${shown} phim`;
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
function allMovies() {
  const next = homeCards().find((c, i, a) => i && !a[i - 1].hidden && c.hidden && inTab(c, HOME.tab) && hasGenre(c, HOME.genre));
  HOME.all = true;
  drawMovies();
  if (next) next.querySelector('a').focus({ preventScroll: true });
}
let mvWide = innerWidth;
addEventListener('resize', () => { if (innerWidth !== mvWide) { mvWide = innerWidth; drawMovies(); } });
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

// ===== Slide banner đầu trang: tự chuyển sau 4 giây; dừng khi rê chuột, khi dùng bàn phím, khi bấm nút dừng và khi máy bật giảm chuyển động =====
const SLIDE = { at: 0, timer: null, paused: matchMedia('(prefers-reduced-motion: reduce)').matches, held: false, wrap: hEl('banners') };
const slideItems = () => [...SLIDE.wrap.querySelectorAll('.slider-item')];
function showSlide(n) {
  const items = slideItems();
  SLIDE.at = (n + items.length) % items.length;
  items.forEach((x, i) => { x.classList.toggle('active', i === SLIDE.at); x.setAttribute('aria-hidden', String(i !== SLIDE.at)); });
  SLIDE.wrap.querySelectorAll('.slider-dot').forEach((d, i) => { d.classList.toggle('active', i === SLIDE.at); if (i === SLIDE.at) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); });
}
function runSlides() {
  clearInterval(SLIDE.timer);
  if (!SLIDE.paused && !SLIDE.held && slideItems().length > 1) SLIDE.timer = setInterval(() => showSlide(SLIDE.at + 1), 4000);
}
function setSlide(n) { showSlide(n); runSlides(); }
function changeSlide(step) { setSlide(SLIDE.at + step); }
function toggleAutoSlide(on) {
  SLIDE.paused = typeof on === 'boolean' ? on : !SLIDE.paused;
  hEl('slider-pause').setAttribute('aria-label', SLIDE.paused ? 'Tiếp tục tự chuyển banner' : 'Tạm dừng tự chuyển banner');
  hEl('slider-pause').firstElementChild.className = SLIDE.paused ? 'ph-play' : 'ph-pause';
  runSlides();
}
function setupSlides() {
  const items = slideItems(), dots = SLIDE.wrap.querySelector('.slider-dots');
  dots.innerHTML = items.map((x, i) => `<button type="button" class="slider-dot" data-on-click="setSlide(${i})" aria-label="Banner ${i + 1}"></button>`).join('');
  SLIDE.wrap.querySelectorAll('.slider-btn, .slider-dots').forEach((x) => { x.hidden = items.length < 2; });
  showSlide(0);
  toggleAutoSlide(SLIDE.paused);
}
function applyBanners(list) {
  if (!Array.isArray(list) || !list.length) return;   // chưa có banner: giữ hai ảnh mặc định
  slideItems().forEach((x) => x.remove());
  SLIDE.wrap.insertAdjacentHTML('afterbegin', list.map((b, i) => {
    const pic = `<picture>${b.image_mobile ? `<source media="(max-width: 640px)" srcset="${hEsc(b.image_mobile)}">` : ''}<img src="${hEsc(b.image)}" alt="${hEsc(b.title)}" width="1702" height="621" ${i ? 'loading="lazy" decoding="async"' : 'fetchpriority="high"'}></picture>`;
    return `<div class="slider-item">${b.link ? `<a href="${hEsc(b.link)}">${pic}</a>` : pic}</div>`;
  }).join(''));
  setupSlides();
}
const holdSlides = (on) => { SLIDE.held = on; runSlides(); };
SLIDE.wrap.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') holdSlides(true); });
SLIDE.wrap.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') holdSlides(false); });
SLIDE.wrap.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) holdSlides(true); });
SLIDE.wrap.addEventListener('focusout', (e) => { if (!SLIDE.wrap.contains(e.relatedTarget)) holdSlides(false); });
// Điện thoại: vuốt ngang để đổi banner
let slideX = null;
SLIDE.wrap.addEventListener('touchstart', (e) => { slideX = e.touches[0].clientX; }, { passive: true });
SLIDE.wrap.addEventListener('touchend', (e) => {
  const d = slideX === null ? 0 : e.changedTouches[0].clientX - slideX;
  slideX = null;
  if (Math.abs(d) > 40) changeSlide(d < 0 ? 1 : -1);
}, { passive: true });
setupSlides();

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
  if (!list.length) qbHint(`Rạp này chưa có suất chiếu phim bạn chọn. Hãy đổi rạp ở đầu trang hoặc <a href="phim/${encodeURIComponent(movie)}">xem lịch của phim ở các rạp</a>.`);
}
async function qbCinema() {
  const id = HOME.cinema.id;
  // Khóa Ngày, Suất trong lúc tải: bấm Mua vé sớm sẽ không vào nhầm suất của rạp vừa đổi
  QB.list = [];
  for (const k of ['qb-date', 'qb-time']) { hEl(k).disabled = true; hEl(k).innerHTML = qbOpt('', 'Đang tải…'); }
  try {
    const r = await showsOf(id);
    if (HOME.cinema.id !== id) return;
    QB.today = r.today; QB.list = r.list;
    qbDates();
  } catch (e) { qbHint('Không tải được lịch chiếu. Kiểm tra kết nối mạng rồi tải lại trang.', true); }
}
function qbSetup() {
  const now = HOME.movies.filter((m) => m.status !== 'SOON');
  hEl('qb-movie').innerHTML = qbOpt('', now.length ? 'Chọn phim' : 'Chưa có phim đang chiếu') + now.map((m) => qbOpt(m.key, m.title)).join('');
  atCinema();
  qbCinema();
}
hEl('qb-movie').onchange = qbDates;
hEl('qb-date').onchange = qbTimes;
hEl('qb-go').onclick = () => {
  const miss = !hEl('qb-movie').value ? 'qb-movie' : !hEl('qb-time').value ? 'qb-time' : '';
  if (miss === 'qb-time' && hEl(miss).disabled) { document.querySelector('select.cinema-select-official').focus(); return; }   // rạp này không chiếu phim đã chọn: câu nhắc nằm sẵn bên dưới
  if (miss) {
    hEl(miss).classList.add('need');
    hEl(miss).focus();
    if (miss === 'qb-movie') qbHint('Hãy chọn phim bạn muốn xem.', true);
    return;
  }
  if (window.BetaRememberCinema) window.BetaRememberCinema(HOME.cinema.id);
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
    if (HOME.cinema) { qbSetup(); timeline(); }
    myNext();

    stats.then((s) => homeCards().forEach((c) => {
      const box = c.querySelector('.mc-poster');
      if (s[c.dataset.key] && !box.querySelector('.movie-rank, .movie-rating')) box.insertAdjacentHTML('beforeend', Pay.movieStat(s[c.dataset.key]));
    }));
  } catch (e) {
    console.warn('Không tải được danh sách phim:', e.message);
    clearTimeout(slow); done();
    hEl('movie-empty').innerHTML = '<p>Chưa tải được lịch chiếu mới nhất. Kiểm tra kết nối mạng rồi thử lại.</p><button type="button" class="btn btn-primary" data-on-click="location.reload()">Tải lại</button>';
    hEl('movie-empty').hidden = false;
    hEl('today').hidden = true;
    hEl('quick-buy').hidden = true;
  }
})();
