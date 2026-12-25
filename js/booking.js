// js/booking.js - mã của booking.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Đặt vé theo phim: chọn rạp + ngày -> suất chiếu thật (database) -> seats.html?showtime=<id>
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const params = new URLSearchParams(location.search);
const movieKey = params.get('movie') || '';
let cinemaId = params.get('cinema') || '';
let CINEMAS = [];
let today = '';
let selectedDate = '';
let selected = null;

const addDays = (date, n) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const cinemaName = () => (CINEMAS.find(c => c.id === cinemaId) || {}).name || '';

function renderMovie(m) {
  document.getElementById('detail-movie-title').textContent = m.shortTitle || m.title;
  Pay.setAge(document.getElementById('detail-movie-age'), m.age);
  document.getElementById('detail-movie-meta').textContent = m.meta;
  document.getElementById('detail-movie-poster').src = m.poster;
  document.getElementById('summary-movie').textContent = m.shortTitle || m.title;
  Pay.flowHead({ back: '/phim/' + encodeURIComponent(movieKey) });
}

// Chỉ hiện ngày rạp đang chọn có suất: ngày nào trên dải cũng bấm được, không có ngày trống
let WEEK = [];
function renderDates() {
  const days = [...new Set(WEEK.filter(s => s.cinema_id === cinemaId).map(s => s.date))].sort();
  Pay.dayStrip(document.getElementById('date-selector'), days, selectedDate, today, (d) => { selectedDate = d; renderDates(); loadShowtimes(); });
}

function updateSummary() {
  document.getElementById('summary-cinema').textContent = cinemaName();
  const btn = document.getElementById('btn-submit-seats');
  if (selected) {
    document.getElementById('summary-showtime').textContent = selected.date_label + ' · ' + selected.time;
    document.getElementById('summary-format').textContent = selected.format;
    document.getElementById('summary-available-count').textContent = selected.seats_free;
    document.getElementById('summary-price').textContent = selected.prices && selected.prices.standard ? 'từ ' + Pay.vnd(selected.prices.standard) : '—';
    btn.href = 'seats.html?showtime=' + encodeURIComponent(selected.id);
    btn.removeAttribute('aria-disabled');
    btn.textContent = 'Chọn ghế';
  } else {
    document.getElementById('summary-showtime').textContent = 'Chưa chọn suất';
    document.getElementById('summary-format').textContent = '—';
    document.getElementById('summary-available-count').textContent = '—';
    document.getElementById('summary-price').textContent = '—';
    btn.removeAttribute('href');
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = 'Chọn suất chiếu trước';
  }
}

async function loadShowtimes() {
  const box = document.getElementById('showtime-groups');
  box.innerHTML = Pay.skel('slots', 6, 'Đang tải suất chiếu…');
  selected = null;
  updateSummary();
  try {
    const r = await Pay.catalog('showtimes', { movie: movieKey, cinema: cinemaId, date: selectedDate });
    if (!r.showtimes.length) { box.innerHTML = '<p class="m">Rạp chưa có suất chiếu phim này trong ngày đã chọn. Vui lòng chọn ngày hoặc rạp khác.</p>'; return; }
    const byFormat = {};
    r.showtimes.forEach(st => { (byFormat[st.format] = byFormat[st.format] || []).push(st); });
    box.innerHTML = Object.entries(byFormat).map(([fmt, list]) => `<div><h3>${esc(fmt)}</h3><div class="slots">${Pay.slots(list, true)}</div></div>`).join('');
    window.__showtimes = r.showtimes;
  } catch (e) {
    box.innerHTML = `<p class="m" style="color: var(--color-danger);">Không tải được suất chiếu (${esc(e.message)}).</p>`;
  }
}

function pickShowtime(id) {
  selected = (window.__showtimes || []).find(s => s.id === id) || null;
  document.querySelectorAll('#showtime-groups .slot[data-id]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.id === id)));
  updateSummary();
}

(async function init() {
  try {
    const [mv, cn, week] = await Promise.all([Pay.catalog('movies'), Pay.catalog('cinemas'), Pay.catalog('showtimes', { movie: movieKey, days: 30 })]);
    const m = mv.movies.find(x => x.key === movieKey);
    if (!m) { location.replace('home.html'); return; }
    renderMovie(m);
    WEEK = week.showtimes || [];
    // Chỉ liệt kê các rạp có chiếu phim này trong khoảng lịch đã mở bán
    const showing = new Set(week.showtimes.map(x => x.cinema_id));
    // Rạp yêu thích (đã lưu ở trang Lịch chiếu) lên đầu danh sách
    let fav = []; try { fav = JSON.parse(localStorage.getItem('BETA_FAV_CINEMAS') || '[]'); } catch (e) {}
    CINEMAS = cn.cinemas.filter(c => showing.has(c.id)).sort((a, b) => fav.includes(b.id) - fav.includes(a.id));
    if (!params.get('cinema') && CINEMAS[0] && fav.includes(CINEMAS[0].id)) cinemaId = CINEMAS[0].id;
    if (!CINEMAS.length) {
      document.getElementById('showtime-groups').innerHTML = '<p class="m">Phim chưa có lịch chiếu sắp tới. Lịch được mở bán dần, bạn quay lại sau nhé.</p>';
      updateSummary();
      return;
    }
    if (!CINEMAS.some(c => c.id === cinemaId)) cinemaId = CINEMAS[0] ? CINEMAS[0].id : '';
    const sel = document.getElementById('cinema-select');
    sel.innerHTML = CINEMAS.map(c => `<option value="${esc(c.id)}" ${c.id === cinemaId ? 'selected' : ''}>${esc(c.name)}${c.city ? ' (' + esc(c.city) + ')' : ''}</option>`).join('');
    sel.onchange = () => {
      cinemaId = sel.value;
      const f = week.showtimes.find(x => x.cinema_id === cinemaId);
      if (f) selectedDate = f.date;
      renderDates();
      loadShowtimes();
    };
    today = week.today;
    // Ngày mặc định: ngày gần nhất rạp đang chọn có suất
    const firstAtCinema = week.showtimes.find(x => x.cinema_id === cinemaId);
    selectedDate = firstAtCinema ? firstAtCinema.date : today;
    // Quay lại từ bước Ghế: mở đúng ngày khách đang xem
    const wanted = params.get('date');
    if (WEEK.some(x => x.cinema_id === cinemaId && x.date === wanted)) selectedDate = wanted;
    renderDates();
    await loadShowtimes();
  } catch (e) {
    document.getElementById('showtime-groups').innerHTML = `<p class="m" style="color: var(--color-danger);">Không tải được dữ liệu (${esc(e.message)}).</p>`;
  }
})();
