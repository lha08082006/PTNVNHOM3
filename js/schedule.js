// js/schedule.js - mã của schedule.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Lịch chiếu thật từ database: chọn rạp + ngày -> danh sách phim và suất (kèm ghế trống)
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const params = new URLSearchParams(location.search);
let currentCinema = params.get('cinema') || (() => { try { return localStorage.getItem('BETA_CINEMA') || ''; } catch (e) { return ''; } })();
let currentDate = '';
let today = '';
const DAYS = 14;          // lịch mở bán 14 ngày (cron tự gia hạn mỗi ngày) – dải ngày khớp dữ liệu thật
let CINEMAS = [];
let partFilter = params.get('buoi') || '';   // lọc theo buổi: Sáng, Chiều, Tối (Đợt E)
let fmtFilter = '';        // lọc định dạng (2D, 3D, phụ đề, lồng tiếng…)
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const favs = () => store.get('BETA_FAV_CINEMAS') || [];

// Rạp yêu thích lên đầu danh sách, có dấu ★
function renderCinemaSelect() {
  const sel = document.getElementById('schedule-cinema-select');
  const f = favs();
  const sorted = [...CINEMAS].sort((a, b) => (f.includes(b.id) - f.includes(a.id)));
  sel.innerHTML = sorted.map(x => `<option value="${esc(x.id)}" ${x.id === currentCinema ? 'selected' : ''}>${f.includes(x.id) ? '★ ' : ''}${esc(x.name)}${x.city ? ' (' + esc(x.city) + ')' : ''}</option>`).join('');
  const on = f.includes(currentCinema);
  const b = document.getElementById('btn-fav');
  b.querySelector('span').textContent = on ? 'Rạp yêu thích' : 'Lưu rạp yêu thích';
  b.setAttribute('aria-pressed', String(on));
  const c = CINEMAS.find(x => x.id === currentCinema);
  document.getElementById('sch-cinema').textContent = c ? [c.name, c.city].filter(Boolean).join(', ') : '';
}
function toggleFavorite() {
  const f = favs();
  store.set('BETA_FAV_CINEMAS', f.includes(currentCinema) ? f.filter(x => x !== currentCinema) : [currentCinema, ...f].slice(0, 5));
  renderCinemaSelect();
}
// Gợi ý rạp gần nhất theo vị trí (chỉ dùng trên máy, không gửi vị trí lên máy chủ)
function findNearest() {
  const msg = document.getElementById('near-msg');
  if (!navigator.geolocation) { msg.textContent = 'Trình duyệt không hỗ trợ định vị.'; return; }
  msg.textContent = 'Đang lấy vị trí…';
  navigator.geolocation.getCurrentPosition((pos) => {
    const { latitude: la, longitude: lo } = pos.coords;
    const km = (c) => { const R = 6371, r = Math.PI / 180, dLa = (c.lat - la) * r, dLo = (c.lng - lo) * r; const a = Math.sin(dLa / 2) ** 2 + Math.cos(la * r) * Math.cos(c.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(a)); };
    const near = CINEMAS.filter(c => c.lat != null && c.lng != null).map(c => ({ c, d: km(c) })).sort((a, b) => a.d - b.d);
    if (!near.length) { msg.textContent = 'Chưa có tọa độ rạp để so sánh.'; return; }
    msg.textContent = 'Gần nhất: ' + near[0].c.name + ' (~' + near[0].d.toFixed(1) + ' km)';
    changeCinema(near[0].c.id);
    renderCinemaSelect();
  }, (e) => { msg.textContent = e.code === 1 ? 'Bạn chưa cho phép truy cập vị trí.' : 'Không lấy được vị trí, vui lòng chọn rạp thủ công.'; }, { timeout: 10000, maximumAge: 600000 });
}
function setFormat(f) { fmtFilter = f; drawShowtimes(); }
function setPart(p) {
  partFilter = p;
  const u = new URL(location.href);
  if (p) u.searchParams.set('buoi', p); else u.searchParams.delete('buoi');
  history.replaceState(null, '', u);
  drawShowtimes();
}

function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

function renderDateBar() {
  const days = Array.from({ length: DAYS }, (_, i) => addDays(today, i));
  Pay.dayStrip(document.getElementById('sch-days'), days, currentDate, today, (d) => { currentDate = d; renderDateBar(); loadShowtimes(); });
}

function changeCinema(id) {
  currentCinema = id;
  if (window.BetaRememberCinema) window.BetaRememberCinema(id);
  const u = new URL(location.href);
  u.searchParams.set('cinema', id);
  history.replaceState(null, '', u);
  if (CINEMAS.length) renderCinemaSelect();
  loadShowtimes();
}

let loadNo = 0;   // khách đổi rạp hoặc ngày nhanh: chỉ hiện kết quả của lần chọn cuối
async function loadShowtimes() {
  const no = ++loadNo;
  const list = document.getElementById('sch-list'), count = document.getElementById('sch-count');
  list.innerHTML = Pay.skel('rows', 4, 'Đang tải lịch chiếu…');
  count.textContent = '';
  try {
    const r = await Pay.catalog('showtimes', { cinema: currentCinema, date: currentDate });
    if (no !== loadNo) return;
    SHOWS = r.showtimes;
    drawShowtimes();
  } catch (e) {
    if (no !== loadNo) return;
    SHOWS = [];
    document.getElementById('part-chips').innerHTML = document.getElementById('fmt-chips').innerHTML = '';
    list.innerHTML = `<p class="m">Không tải được lịch chiếu (${esc(e.message)}). <button type="button" class="btn btn-sm" data-on-click="loadShowtimes()">Thử lại</button></p>`;
  }
}

let SHOWS = [];
const PARTS = [['Sáng', 'trước 12:00'], ['Chiều', '12:00 đến 18:00'], ['Tối', 'từ 18:00']];
function drawShowtimes() {
  const list = document.getElementById('sch-list'), count = document.getElementById('sch-count');
  const formats = [...new Set(SHOWS.map(s => s.format))].sort();
  if (fmtFilter && !formats.includes(fmtFilter)) fmtFilter = '';
  document.getElementById('fmt-chips').innerHTML = formats.length > 1 ? ['', ...formats].map(f =>
    `<button type="button" class="chip" aria-pressed="${fmtFilter === f}" data-on-click="setFormat('${esc(f)}')">${f ? esc(f) : 'Tất cả định dạng'}</button>`).join('') : '';
  const inFmt = SHOWS.filter(st => !fmtFilter || st.format === fmtFilter);
  const has = (p) => inFmt.filter(st => Pay.partOfDay(st.time) === p).length;
  if (partFilter && !PARTS.some(([p]) => p === partFilter)) partFilter = '';
  document.getElementById('part-chips').innerHTML = !SHOWS.length ? '' : [['', ''], ...PARTS].map(([p, note]) =>
    `<button type="button" class="chip" aria-pressed="${partFilter === p}" ${p ? `title="${note}"` : ''} ${p && !has(p) && partFilter !== p ? 'disabled' : ''} data-on-click="setPart('${p}')">${p || 'Cả ngày'}</button>`).join('');
  const shows = inFmt.filter(st => !partFilter || Pay.partOfDay(st.time) === partFilter);
  const byMovie = {};
  shows.forEach(st => { (byMovie[st.movie_key] = byMovie[st.movie_key] || []).push(st); });
  const keys = Object.keys(byMovie);
  if (!keys.length) {
    count.textContent = '';
    list.innerHTML = SHOWS.length ? '<div class="sch-none"><p>Không còn suất nào hợp với bộ lọc.</p><button type="button" class="btn" data-on-click="clearFilters()">Xem cả ngày</button></div>'
      : `<div class="sch-none"><p>Rạp không còn suất chiếu trong ngày này.</p><button type="button" class="btn" data-on-click="nextDay()">${currentDate < addDays(today, DAYS - 1) ? 'Xem ngày kế tiếp' : 'Về lịch hôm nay'}</button></div>`;
    return;
  }
  count.innerHTML = `<span>${keys.length} phim</span> · <span>${shows.length} suất chiếu</span>`;
  list.innerHTML = keys.map((k, i) => {
    const sts = byMovie[k], m = sts[0].movie, detail = 'phim/' + encodeURIComponent(k);
    const byFormat = {};
    sts.forEach(st => { (byFormat[st.format] = byFormat[st.format] || []).push(st); });
    return `<article class="sch-card${sts.length < 3 ? ' few' : ''}">
      <div class="sch-poster"><a href="${detail}" tabindex="-1" aria-hidden="true"><img ${i < 4 ? '' : 'loading="lazy"'} decoding="async" src="${esc(m.poster)}" alt="" width="400" height="633" data-fallback="images/400x633-145627-230926-40.jpg"></a>${Pay.ageBadge(m.age)}${m.trailer ? `<button type="button" class="ma-trailer" data-trailer="${esc(m.trailer)}" data-title="${esc(m.title)}" aria-label="Xem trailer ${esc(m.title)}" title="Xem trailer"><i class="ph-play" aria-hidden="true"></i></button>` : ''}</div>
      <div class="sch-info"><div class="sch-text"><h2><a href="${detail}">${esc(m.title)}</a></h2>
        <p class="sch-meta">${m.meta ? `<span>${esc(m.meta.split('·')[0].trim())}</span>` : ''}${m.duration_min ? ` · <span>${m.duration_min} phút</span>` : ''}</p>
        ${m.synopsis ? `<p class="sch-syn">${esc(m.synopsis)}</p>` : ''}</div>
      <div class="sch-times">${Object.entries(byFormat).map(([fmt, x]) => {
        const p = x.map(s => s.prices && s.prices.standard).filter(Boolean);
        return `<h3 class="slot-kind">${esc(fmt)}${p.length ? ` <span>· vé từ ${Pay.vnd(Math.min(...p))}</span>` : ''}</h3><div class="slots stack m-stack">${Pay.slots(x)}</div>`;
      }).join('')}</div></div>
    </article>`;
  }).join('');
}
function clearFilters() { fmtFilter = ''; setPart(''); }
function nextDay() {
  const d = currentDate < addDays(today, DAYS - 1) ? addDays(currentDate, 1) : today;
  currentDate = d; renderDateBar(); loadShowtimes();
}

(async function init() {
  try {
    const [c, first] = await Promise.all([Pay.catalog('cinemas'), Pay.catalog('showtimes', { days: 1 })]);
    today = first.today;
    currentDate = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date') : today;
    CINEMAS = c.cinemas;
    if (!CINEMAS.some(x => x.id === currentCinema)) currentCinema = (favs().find(id => CINEMAS.some(x => x.id === id))) || (CINEMAS[0] ? CINEMAS[0].id : '');
    renderCinemaSelect();
    renderDateBar();
    await loadShowtimes();
  } catch (e) {
    document.getElementById('sch-list').innerHTML = `<p class="m">Không tải được dữ liệu rạp (${esc(e.message)}). <button type="button" class="btn btn-sm" data-on-click="location.reload()">Thử lại</button></p>`;
  }
})();
