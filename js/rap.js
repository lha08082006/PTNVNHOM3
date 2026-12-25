// js/rap.js - mã của rap.html (tách khỏi <script> inline: CSP không cho chạy script viết thẳng trong HTML)
// Trang Rạp (Đợt 9): danh sách theo tỉnh / thành, rạp gần tôi; trang chi tiết có hotline, chỉ đường,
// giới thiệu, tiện ích, phòng chiếu, giá tham khảo và suất chiếu 7 ngày.
(async () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const favs = () => store.get('BETA_FAV_CINEMAS') || [];
  const mapUrl = (c) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(c.lat != null && c.lng != null ? c.lat + ',' + c.lng : [c.name, c.address, c.city].filter(Boolean).join(', '));
  const tel = (p) => 'tel:' + String(p).replace(/[^0-9+]/g, '');
  const photo = (c) => `<img src="${esc(c.image)}" alt="Rạp ${esc(c.name)}" loading="lazy" data-fallback="hide">`;
  const id = new URLSearchParams(location.search).get('id');

  let cinemas = [];
  try { cinemas = (await Pay.catalog('cinemas')).cinemas || []; }
  catch (e) { $('rap-count').textContent = 'Không tải được danh sách rạp. Vui lòng thử lại sau.'; return; }

  if (id) return detail(id);
  list();

  // ---------------------------------------------------------------------
  function list() {
    let city = '', dist = null, low = {}, now = null;
    const cities = [...new Set(cinemas.map(c => c.city || 'Khác'))].sort((a, b) => a.localeCompare(b, 'vi'));
    $('rap-count').textContent = cinemas.length + ' rạp tại ' + cities.length + ' tỉnh / thành phố. Chọn rạp để xem địa chỉ, chỉ đường và suất chiếu.';
    const chips = () => {
      $('rap-cities').innerHTML = ['', ...cities].map(c => `<button type="button" class="chip" aria-pressed="${city === c}" data-c="${esc(c)}">${c ? esc(c) : 'Tất cả'}</button>`).join('');
      $('rap-cities').querySelectorAll('button').forEach(b => b.onclick = () => { city = b.dataset.c; chips(); draw(); });
    };
    // Địa chỉ, điện thoại, ảnh chỉ hiện khi Quản lý đã nhập ở admin > Danh mục > Rạp
    const nowText = (list) => (list.length ? `<span>Hôm nay còn ${list.length} suất, sớm nhất ${esc(list[0].time)}</span>` : '<span class="none">Hôm nay đã hết suất</span>');
    const card = (c, withCity) => `<article class="rap-card">
        ${c.image ? `<a href="rap.html?id=${encodeURIComponent(c.id)}" tabindex="-1" aria-hidden="true">${photo(c)}</a>` : ''}
        <div class="rap-body">
          ${c.image ? '' : '<span class="rap-pin" aria-hidden="true"><i class="ph-map-pin"></i></span>'}
          <h3><a href="rap.html?id=${encodeURIComponent(c.id)}">${esc(c.name)}</a></h3>
          ${withCity && c.city ? `<p class="rap-city">${esc(c.city)}</p>` : ''}
          ${dist && dist[c.id] != null ? `<span class="rap-dist">Cách bạn ~${dist[c.id].toFixed(1)} km</span>` : ''}
          ${c.address ? `<p class="rap-line"><i class="ph-map-pin" aria-hidden="true"></i><span>${esc(c.address)}</span></p>` : ''}
          ${c.phone ? `<p class="rap-line"><i class="ph-phone" aria-hidden="true"></i><a href="${tel(c.phone)}">${esc(c.phone)}</a></p>` : ''}
          <p class="rap-now">${now ? nowText(now.filter((s) => s.cinema_id === c.id && s.seats_free > 0)) : ''}</p>
          ${low[c.id] ? `<p class="m">Ghế thường từ ${Pay.vnd(low[c.id])}</p>` : ''}
        </div>
          <div class="rap-acts">
            <a class="btn btn-secondary" href="schedule.html?cinema=${encodeURIComponent(c.id)}"><i class="ph-calendar" aria-hidden="true"></i> Lịch chiếu</a>
            <a class="btn" href="${esc(mapUrl(c))}" target="_blank" rel="noopener" aria-label="Chỉ đường tới ${esc(c.name)} (mở Google Maps)"><i class="ph-map-pin" aria-hidden="true"></i> Chỉ đường</a>
          </div>
      </article>`;
    const draw = () => {
      const rows = cinemas.filter(c => !city || (c.city || 'Khác') === city);
      if (dist) {   // đã biết vị trí khách: một danh sách, gần trước xa sau
        const near = rows.slice().sort((a, b) => (dist[a.id] ?? 1e9) - (dist[b.id] ?? 1e9));
        $('rap-grid').innerHTML = `<div class="rap-sec"><h2 class="rap-group">Gần bạn nhất</h2><div>${near.map((c) => card(c, true)).join('')}</div></div>`;
        return;
      }
      const groups = {};
      rows.forEach(c => (groups[c.city || 'Khác'] = groups[c.city || 'Khác'] || []).push(c));
      // Tỉnh thành chỉ có một rạp gom chung một nhóm, tên tỉnh ghi trên thẻ: không còn mỗi hàng một thẻ
      const names = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length || a.localeCompare(b, 'vi'));
      const big = names.filter((g) => groups[g].length > 1), solo = names.filter((g) => groups[g].length === 1).flatMap((g) => groups[g]);
      const block = (title, arr, withCity) => `<div class="rap-sec"><h2 class="rap-group"><span>${esc(title)}</span> <small>${arr.length} rạp</small></h2><div>${arr.map((c) => card(c, withCity)).join('')}</div></div>`;
      $('rap-grid').innerHTML = big.map((g) => block(g, groups[g])).join('') + (!solo.length ? '' : block(solo.length === 1 ? solo[0].city || 'Khác' : 'Tỉnh thành khác', solo, solo.length > 1));
    };
    // Vị trí chỉ dùng trên máy để tính khoảng cách, không gửi lên máy chủ
    $('rap-near').onclick = () => {
      const msg = $('rap-msg');
      if (!navigator.geolocation) { msg.textContent = 'Trình duyệt không hỗ trợ định vị.'; return; }
      msg.textContent = 'Đang lấy vị trí của bạn…';
      navigator.geolocation.getCurrentPosition((pos) => {
        const { latitude: la, longitude: lo } = pos.coords;
        const km = (c) => { const R = 6371, r = Math.PI / 180, dLa = (c.lat - la) * r, dLo = (c.lng - lo) * r; const a = Math.sin(dLa / 2) ** 2 + Math.cos(la * r) * Math.cos(c.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(a)); };
        dist = Object.fromEntries(cinemas.filter(c => c.lat != null && c.lng != null).map(c => [c.id, km(c)]));
        if (!Object.keys(dist).length) { dist = null; msg.textContent = 'Các rạp chưa có tọa độ để so sánh khoảng cách.'; return; }
        city = ''; chips(); draw();
        const near = cinemas.filter(c => dist[c.id] != null).sort((a, b) => dist[a.id] - dist[b.id])[0];
        msg.textContent = 'Đã sắp xếp theo khoảng cách. Gần nhất: ' + near.name + ' (~' + dist[near.id].toFixed(1) + ' km).';
      }, (e) => { msg.textContent = e.code === 1 ? 'Bạn chưa cho phép truy cập vị trí.' : 'Không lấy được vị trí, vui lòng chọn rạp theo thành phố.'; }, { timeout: 10000, maximumAge: 600000 });
    };
    chips(); draw();
    Pay.catalog('showtimes', { days: 1 }).then((r) => { now = (r.showtimes || []).filter((s) => s.date === r.today).sort((a, b) => a.time.localeCompare(b.time)); draw(); }).catch(() => { /* không có số suất: thẻ rạp vẫn đủ nút */ });
    Pay.catalog('price_summary').then((r) => { (r.cinemas || []).forEach((x) => { if (x.standard) low[x.cinema_id] = x.standard[0]; }); draw(); }).catch(() => { /* không có giá: thẻ rạp vẫn đủ nút */ });
    // Dữ liệu có cấu trúc: danh sách rạp chiếu phim
    addLd({ '@context': 'https://schema.org', '@type': 'ItemList', name: 'Hệ thống rạp Beta Cinemas',
      itemListElement: cinemas.map((c, i) => ({ '@type': 'ListItem', position: i + 1, url: location.origin + '/rap.html?id=' + encodeURIComponent(c.id), name: c.name })) });
  }

  // ---------------------------------------------------------------------
  async function detail(cid) {
    $('rap-list-view').hidden = true;
    $('rap-detail-view').hidden = false;
    let c = cinemas.find(x => x.id === cid), rooms = [];
    try { const r = await Pay.catalog('cinema', { id: cid }); c = r.cinema; rooms = r.rooms || []; } catch (e) { /* dùng dữ liệu danh sách */ }
    if (!c) {
      $('rap-detail-view').innerHTML = '<div class="card-stack rap-404"><h1>Không tìm thấy rạp</h1><p>Rạp này không tồn tại hoặc đã tạm đóng.</p><p><a class="btn btn-primary" href="rap.html">Xem danh sách rạp</a></p></div>';
      return;
    }
    if (window.BetaRememberCinema) window.BetaRememberCinema(c.id);
    document.title = c.name + ' - Địa chỉ, hotline, lịch chiếu | Beta Cinemas';
    const md = document.querySelector('meta[name="description"]');
    if (md) md.setAttribute('content', ('Rạp ' + c.name + (c.address ? ', ' + c.address : '') + (c.city ? ', ' + c.city : '') + ': lịch chiếu hôm nay, giá vé, hotline và chỉ đường.').slice(0, 160));
    $('rd-crumb').textContent = c.name;
    $('rd-name').textContent = c.name;
    if (c.image) { $('rd-img').innerHTML = photo(c); $('rd-img').hidden = false; $('rd-head').classList.add('has-img'); }
    $('rd-address').textContent = [c.address, c.city].filter(Boolean).join(', ');
    $('rd-phone').innerHTML = c.phone ? `<a href="${tel(c.phone)}">${esc(c.phone)}</a>` : '<a href="support.html">Trung tâm hỗ trợ</a>';
    $('rd-schedule').href = 'schedule.html?cinema=' + encodeURIComponent(c.id);
    $('rd-map').href = mapUrl(c);
    $('rd-map').setAttribute('aria-label', 'Chỉ đường tới ' + c.name + ' (mở Google Maps)');
    const fav = () => {
      const on = favs().includes(c.id);
      $('rd-fav').querySelector('span').textContent = on ? 'Rạp yêu thích' : 'Lưu rạp yêu thích';
      $('rd-fav').setAttribute('aria-pressed', String(on));
    };
    $('rd-fav').onclick = () => { const f = favs(); store.set('BETA_FAV_CINEMAS', f.includes(c.id) ? f.filter(x => x !== c.id) : [c.id, ...f].slice(0, 5)); fav(); };
    fav();
    $('rd-intro').innerHTML = c.intro ? esc(c.intro).replace(/\n/g, '<br>') : `${esc(c.name)} thuộc hệ thống Beta Cinemas. Đặt vé online, thanh toán VietQR và nhận vé điện tử trong vài giây; đến rạp chỉ cần đưa mã QR cho nhân viên soát vé.`;
    $('rd-amen').innerHTML = (c.amenities || []).map(a => `<span>${esc(a)}</span>`).join('');
    if (rooms.length) {
      $('rd-rooms-card').hidden = false;
      $('rd-rooms').innerHTML = rooms.map(r => `<li><b>${esc(r.name)}</b><span>${esc(r.kind || '2D')} · ${r.seats} ghế</span></li>`).join('');
    }
    addLd({ '@context': 'https://schema.org', '@type': 'MovieTheater', name: c.name, url: location.href,
      ...(c.phone ? { telephone: c.phone } : {}), ...(c.image ? { image: new URL(c.image, location.href).href } : {}),
      address: { '@type': 'PostalAddress', streetAddress: c.address || undefined, addressLocality: c.city || undefined, addressCountry: 'VN' },
      ...(c.lat != null && c.lng != null ? { geo: { '@type': 'GeoCoordinates', latitude: c.lat, longitude: c.lng } } : {}) });

    // Suất chiếu 7 ngày
    let sts = [], today = '', loadErr = false;
    try { const r = await Pay.catalog('showtimes', { cinema: c.id, days: 7 }); sts = r.showtimes || []; today = r.today || ''; }
    catch (e) { loadErr = true; $('rd-shows').innerHTML = '<p class="m">Không tải được suất chiếu. Vui lòng thử lại.</p>'; }
    // Giá tham khảo: giá thấp nhất từng loại ghế trong các suất sắp tới (đã áp quy tắc ngày / khung giờ)
    const min = (t) => { const v = sts.map(s => s.prices && s.prices[t]).filter(Boolean); return v.length ? Math.min(...v) : null; };
    const rowsP = [['Ghế thường', min('standard')], ['Ghế VIP', min('vip')], ['Ghế đôi (2 người)', min('sweetbox')]].filter(([, v]) => v);
    $('rd-prices').innerHTML = '<tbody>' + (rowsP.length ? rowsP.map(([k, v]) => `<tr><td>${k}</td><td>từ ${Pay.vnd(v)}</td></tr>`).join('') : '<tr><td colspan="2" class="m">Chưa có suất chiếu để tính giá.</td></tr>') + '</tbody>';
    const days = [...new Set(sts.map(s => s.date))].sort();
    let day = days[0] || '';
    const drawDays = () => Pay.dayStrip($('rd-days'), days, day, today, (d) => { day = d; drawDays(); drawShows(); });
    const drawShows = () => {
      const list = sts.filter(s => s.date === day);
      if (!list.length) { $('rd-shows').innerHTML = '<p class="m">Rạp chưa có suất chiếu trong 7 ngày tới.</p>'; return; }
      const byMovie = {};
      list.forEach(s => (byMovie[s.movie_key] = byMovie[s.movie_key] || []).push(s));
      $('rd-shows').innerHTML = Object.values(byMovie).map(arr => {
        const m = arr[0].movie || { key: arr[0].movie_key, title: arr[0].movie_key };
        return `<div class="rd-movie">
              <a href="phim/${encodeURIComponent(m.key)}" tabindex="-1" aria-hidden="true"><img src="${esc(m.poster)}" alt="" loading="lazy" data-fallback="hide"></a>
              <div><h3><a href="phim/${encodeURIComponent(m.key)}">${esc(m.title)}</a></h3>
                <p class="m rd-meta">${Pay.ageBadge(m.age)} ${[m.duration_min ? m.duration_min + ' phút' : '', ...new Set(arr.map(s => s.format))].filter(Boolean).map(x => '<span>' + esc(x) + '</span>').join(' · ')}</p></div>
              <div class="slots rd-times">${Pay.slots(arr)}</div></div>`;
      }).join('');
    };
    if (days.length) { drawDays(); drawShows(); } else if (!loadErr) $('rd-shows').innerHTML = '<p class="m">Rạp chưa có suất chiếu trong 7 ngày tới.</p>';
  }

  function addLd(obj) {
    const s = document.createElement('script');
    s.type = 'application/ld+json';
    s.textContent = JSON.stringify(obj).replace(/</g, '\\u003c');
    document.head.appendChild(s);
  }
})();
