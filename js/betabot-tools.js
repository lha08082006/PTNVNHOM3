// js/betabot-tools.js - Thực thi công cụ của BetaBot ngay trong trang, bằng phiên đăng nhập của chính khách
// (khai báo ở js/betabot-tools-def.js; vòng lặp và thẻ xác nhận ở js/betabot-agent.js).
// Mỗi công cụ trả { ok: true, data } hoặc { ok: false, error, code }. Có `go` = địa chỉ cần mở: agent lưu trạng thái rồi mới chuyển trang.
// Không có đường tắt vào máy chủ: mọi việc đi qua đúng API mà nút bấm trên web dùng, nên quyền và giá vẫn do máy chủ quyết.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./betabot-tools-def'));
  else root.BetaBotTools = factory(root.BetaBotToolDefs);
})(typeof self !== 'undefined' ? self : this, function (Defs) {
  'use strict';
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const err = (error, code, extra) => ({ ok: false, error, code: code || 'failed', ...(extra || {}) });
  const ok = (data, extra) => ({ ok: true, data, ...(extra || {}) });
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  // ------------------------------------------------------------------ Phần tính toán thuần (kiểm thử bằng Node)
  const vnToday = (now) => new Date((now || Date.now()) + 7 * 3600e3).toISOString().slice(0, 10);
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const minutes = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? (Number(m[1]) < 5 ? 24 : 0) * 60 + Number(m[1]) * 60 + Number(m[2]) : null; };
  const cityOf = (s) => { const n = norm(s); return /^(hcm|tphcm|tp hcm|sai gon|sg|ho chi minh|tp ho chi minh|thanh pho ho chi minh)$/.test(n) ? 'tp hcm' : n === 'hn' ? 'ha noi' : n; };

  const slim = (s) => ({ id: s.id, movie_key: s.movie_key, movie: (s.movie && (s.movie.shortTitle || s.movie.title)) || s.movie_key, age: (s.movie && s.movie.age) || '', cinema_id: s.cinema_id, cinema: s.cinema,
    date: s.date, date_label: s.date_label, time: s.time, end_time: s.end_time, format: s.format, room: s.room, seats_free: s.seats_free, price: { standard: s.prices.standard, vip: s.prices.vip, sweetbox: s.prices.sweetbox } });

  // Lọc và xếp hạng suất. cinemas: để lọc theo thành phố.
  function filterShows(shows, a, cinemas, now) {
    const from = minutes(a.from_time), to = minutes(a.to_time), near = minutes(a.near_time), city = a.city ? cityOf(a.city) : '';
    const inCity = city ? new Set((cinemas || []).filter(c => cityOf(c.city) === city).map(c => c.id)) : null;
    const start = a.date, end = a.date ? addDays(a.date, (a.days || 1) - 1) : null, fmt = norm(a.format);
    const list = shows.filter(s => {
      const t = minutes(s.time);
      return s.active !== false && !s.paused && !s.cancelled && s.seats_free >= Math.max(1, a.min_seats || 1) && new Date(s.starts_at).getTime() > (now || Date.now()) &&
        (!a.movie_key || s.movie_key === a.movie_key) && (!a.cinema_id || s.cinema_id === a.cinema_id) && (!inCity || inCity.has(s.cinema_id)) &&
        (!start || (s.date >= start && s.date <= end)) && (from == null || t >= from) && (to == null || t <= to) &&
        (!fmt || fmt.split(' ').every(w => norm(s.format).split(' ').includes(w))) && (!a.max_price || s.prices.standard <= a.max_price);
    });
    const far = (s) => (near == null ? 0 : Math.abs(minutes(s.time) - near));
    return list.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : far(x) - far(y) || (x.starts_at < y.starts_at ? -1 : x.starts_at > y.starts_at ? 1 : y.seats_free - x.seats_free)));
  }

  // Nhóm ghế trống liền nhau đẹp nhất: cùng cách chấm điểm với nút "Chọn giúp" ở js/seats.js, thêm vị trí khách muốn.
  // Ghế đôi: hai người một cặp. Không đủ chỗ liền nhau thì tách thành hai nhóm gần nhau nhất.
  function pickSeats(layout, taken, opt) {
    const busy = new Set((taken || []).concat(opt.avoid || []).map(x => String(x).toUpperCase())), rows = layout.rows, type = opt.seat_type || 'any', pos = opt.position || 'best';
    const id = (x, k) => (x.type === 'sweetbox' ? x.r + (2 * k - 1) + '-' + x.r + 2 * k : x.r + k);
    const want = pos === 'back' ? 1 : pos === 'front' ? 0.25 : 0.6;
    const groups = (need) => {
      const out = [];
      rows.forEach((x, ri) => {
        if (opt.row && x.r !== opt.row) return;
        if (type !== 'any' ? x.type !== type : x.type === 'sweetbox' && !opt.row) return;
        const n = x.type === 'sweetbox' ? Math.ceil(need / 2) : need;
        let run = [];
        const flush = () => {
          for (let s = 0; s + n <= run.length; s++) {
            const w = run.slice(s, s + n), mid = (w[0] + w[n - 1]) / 2;
            const edge = Math.min(w[0] - 1, x.n - w[n - 1], ...(x.gaps || []).flatMap(g => [Math.abs(w[n - 1] - g), Math.abs(w[0] - g - 1)]));
            // Chừa một ghế lẻ cạnh nhóm là khó bán và khó ngồi: trừ điểm
            const lone = (s === 1 ? 1 : 0) + (run.length - s - n === 1 ? 1 : 0);
            const score = Math.abs(ri - (rows.length - 1) * want) * 2 + (pos === 'aisle' ? edge * 3 : Math.abs(mid - (x.n + 1) / 2) / Math.max(1, x.n / 6)) + lone * 0.4;
            out.push({ score, ri, mid, seats: w.map(k => id(x, k)), type: x.type });
          }
          run = [];
        };
        for (let k = 1; k <= x.n; k++) {
          if ((x.off || []).includes(k) || busy.has(id(x, k))) flush(); else run.push(k);
          if ((x.gaps || []).includes(k)) flush();
        }
        flush();
      });
      return out.sort((a, b) => a.score - b.score);
    };
    const one = groups(opt.count)[0];
    if (one) return { seats: one.seats, together: true };
    for (let a = Math.ceil(opt.count / 2); a < opt.count; a++) {
      const A = groups(a), B = groups(opt.count - a);
      let best = null;
      for (const x of A.slice(0, 30)) for (const y of B) {
        if (y.seats.some(s => x.seats.includes(s))) continue;
        const d = x.score + y.score + Math.abs(x.ri - y.ri) * 3 + Math.abs(x.mid - y.mid) * 0.5;
        if (!best || d < best.d) best = { d, row: x.ri === y.ri && Math.abs(x.mid - y.mid) <= opt.count / 2 + 0.5, seats: x.seats.concat(y.seats) };
      }
      if (best) return { seats: best.seats.sort((p, q) => p.localeCompare(q, 'en', { numeric: true })), together: best.row };  // cùng hàng, chỉ cách lối đi: vẫn coi là ngồi cùng nhau
    }
    return null;
  }

  const slimOrder = (o) => ({
    code: o.code, status: o.status, status_label: o.status_label, status_sublabel: o.status_sublabel || '', kind: o.kind || 'TICKET',
    movie: (o.movie && (o.movie.shortTitle || o.movie.title)) || o.movie_title || '', cinema: o.cinema || '', show: [o.show_time, o.show_date].filter(Boolean).join(' '), seats: Array.isArray(o.seats) ? o.seats.join(', ') : (o.seats || ''),
    total: o.total, paid_amount: o.paid_amount || 0, remaining_amount: o.remaining_amount || 0, excess_amount: o.excess_amount || 0, has_ticket: !!o.has_ticket, seconds_left: o.seconds_left || 0, cancel_until: o.cancel_until || null, created_at: o.created_at || null, show_at: o.show_at || null,
    refunds: (o.refunds || []).map(r => ({ code: r.code, amount: r.amount, reason: r.reason_label, status: r.status, needs_form: !!r.needs_form, done_at: r.done_at || null, step: ((r.steps || []).filter(s => s.done || s.at).pop() || {}).label || '' }))
  });
  if (typeof document === 'undefined') return { norm, vnToday, addDays, minutes, filterShows, pickSeats, slim, slimOrder, cityOf };

  // ------------------------------------------------------------------ Trình duyệt
  const ROOT_URL = (() => { try { return new URL('../', document.currentScript.src).href; } catch (e) { return location.origin + '/'; } })();
  const url = (rel) => new URL(rel, ROOT_URL).href;
  const vnd = (n) => Pay.vnd(n);
  const loggedIn = () => !!(window.BetaAuth && BetaAuth.token());
  const needLogin = () => err('Khách chưa đăng nhập', 'need_login');
  const fromError = (e) => (e && e.status === 401 ? needLogin() : err((e && e.message) || 'Lỗi không rõ', e && e.data && e.data.need_phone ? 'need_phone' : e && e.status === 409 ? 'conflict' : e && e.status === 429 ? 'busy' : 'failed'));
  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  const memo = {};
  const once = (key, fn) => memo[key] || (memo[key] = fn().catch(e => { delete memo[key]; throw e; }));
  const movies = () => once('movies', () => (window.BetaChrome ? BetaChrome.loadMovies() : Pay.catalog('movies').then(r => r.movies)));
  const cinemas = () => once('cinemas', () => (window.BetaChrome ? BetaChrome.loadCinemas() : Pay.catalog('cinemas').then(r => r.cinemas)));
  const combos = () => once('combos', () => Pay.catalog('combos').then(r => r.combos));

  // ---- Phần tử trên trang: tìm, đọc nhãn, đánh số ref ----
  const HIDE = '#betabot-root, #quick-dock-widget, script, style, noscript, template';
  const ITEMS = 'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], summary';
  let refs = new Map(), nextRef = 1;
  const visible = (el) => { if (el.closest(HIDE) || el.disabled || el.closest('[hidden],[aria-hidden=true],[inert]')) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  function labelOf(el) {
    const by = el.getAttribute('aria-labelledby');
    const own = el.getAttribute('aria-label') || (by && by.split(/\s+/).map(i => (document.getElementById(i) || {}).textContent || '').join(' '));
    if (own) return clip(own, 90);
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      const l = (el.labels && el.labels[0] && el.labels[0].textContent) || el.placeholder || el.title || el.name || el.id;
      if (/^(button|submit)$/.test(el.type)) return clip(el.value || l, 90);
      return clip(l, 90);
    }
    const img = el.querySelector && el.querySelector('img[alt]');
    return clip(el.innerText || el.textContent, 90) || clip((img && img.alt) || el.title, 90);
  }
  const refOf = (el) => { for (const [k, v] of refs) if (v === el) return k; const k = 'e' + nextRef++; refs.set(k, el); return k; };
  const items = () => [...document.querySelectorAll('main ' + ITEMS.split(', ').join(', main '))].concat([...document.querySelectorAll(ITEMS)].filter(e => !e.closest('main'))).filter(visible);
  function find(a, kinds) {
    if (a.ref) { const el = refs.get(a.ref); return el && el.isConnected ? { el } : { error: err('Phần tử ' + a.ref + ' không còn trên trang, hãy đọc lại trang', 'not_found') }; }
    const q = norm(a.label);
    if (!q) return { error: err('Cần ref hoặc label', 'bad_args') };
    const words = q.split(' ');
    let best = null;
    for (const el of items()) {
      if (kinds && !el.matches(kinds)) continue;
      const l = norm(labelOf(el));
      if (!l) continue;
      const hit = words.filter(w => l.split(' ').includes(w)).length;
      const s = l === q ? 100 : l.startsWith(q) ? 80 : l.includes(q) ? 60 : hit === words.length ? 50 : 0;
      const score = s && s - Math.min(20, Math.abs(l.length - q.length) / 4);
      if (score && (!best || score > best.score)) best = { el, score };
    }
    if (best) return { el: best.el };
    return { error: err('Không thấy "' + a.label + '" trên trang này', 'not_found', { nearby: items().filter(e => !kinds || e.matches(kinds)).map(labelOf).filter(Boolean).slice(0, 12) }) };
  }

  // Khoanh phần tử đang thao tác để khách nhìn thấy BetaBot làm gì
  const calm = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let ring = null;
  async function spot(el, ms) {
    if (!el || !el.getBoundingClientRect) return;
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
    if (!calm()) await wait(320);
    if (!ring) { ring = document.createElement('div'); ring.className = 'bb-ring'; ring.setAttribute('aria-hidden', 'true'); document.body.appendChild(ring); }
    const r = el.getBoundingClientRect();
    ring.style.cssText = `left:${r.left - 6}px;top:${r.top - 6}px;width:${r.width + 12}px;height:${r.height + 12}px`;
    ring.hidden = false;
    clearTimeout(ring._t);
    ring._t = setTimeout(() => { ring.hidden = true; }, ms || 1400);
    await wait(calm() ? 120 : 380);
  }

  // Đánh số các nút đang thấy trên màn hình để khách đọc số thay vì đọc tên nút. Cuộn trang thì đánh số lại.
  let marks = null, marked = [];
  function mark() {
    const top = (el, r) => { const x = Math.min(innerWidth - 2, Math.max(1, r.left + r.width / 2)), y = r.top + r.height / 2, h = document.elementFromPoint(x, y); return h && (el.contains(h) || h.contains(el)); };
    marked = items().filter(el => { const r = el.getBoundingClientRect(), y = r.top + r.height / 2; return y > 0 && y < innerHeight && r.right > 8 && r.left < innerWidth - 8 && top(el, r); }).slice(0, 99);
    if (!marks) {
      marks = document.createElement('div'); marks.className = 'bb-marks'; marks.setAttribute('aria-hidden', 'true'); document.body.appendChild(marks);
      let t = 0; const again = () => { if (marks.hidden) return; marks.style.visibility = 'hidden'; clearTimeout(t); t = setTimeout(() => { if (!marks.hidden) mark(); }, 180); };
      addEventListener('scroll', again, { passive: true, capture: true }); addEventListener('resize', again);
    }
    marks.hidden = false; marks.style.visibility = '';
    marks.replaceChildren(...marked.map((el, i) => { const r = el.getBoundingClientRect(), b = document.createElement('b'); b.textContent = i + 1; b.style.left = Math.min(innerWidth - 30, Math.max(2, r.left - 6)) + 'px'; b.style.top = Math.max(2, r.top - 8) + 'px'; return b; }));
    return marked.length;
  }
  function unmark() { if (marks) marks.hidden = true; marked = []; }
  const marking = () => !!(marks && !marks.hidden);
  const markOf = (n) => { const el = marked[n - 1]; return el && el.isConnected ? { ref: refOf(el), label: labelOf(el) } : null; };

  // Nút có hậu quả hoặc thay khách đồng ý điều khoản: phải hỏi khách dù mô hình nghĩ là không cần
  const RISKY = /thanh toan|dat don|dat ve ngay|xac nhan|huy|xoa|gui|dang xuat|doi mat khau|hoan tien|luu thong tin|dong y|quen mat khau|dang ky|danh gia|\bpay\b|cancel|delete|submit|confirm|log ?out|sign ?out|agree|send/;
  const SECRET = /mat khau|password|otp|ma xac thuc|xac minh 2|cvv|cvc|so the|card|so tai khoan|chu tai khoan|account number/;
  const secretField = (el) => el.type === 'password' || el.type === 'file' || SECRET.test(norm([labelOf(el), el.name, el.id, el.autocomplete].join(' ')));
  function isRisky(name, a) {
    if (name !== 'click' && name !== 'fill') return false;
    const f = find(a, name === 'fill' ? 'input, select, textarea' : null);
    if (!f.el) return false;
    const el = f.el, l = norm(labelOf(el));
    if (name === 'fill') return el.type === 'checkbox' && a.value !== 'off' && RISKY.test(l);
    if (el.tagName === 'A' && !el.hasAttribute('data-on-click')) return new URL(el.href, location.href).origin !== location.origin;
    if (el.type === 'checkbox') return RISKY.test(l);
    return RISKY.test(l) || (el.type === 'submit' && !/tra cuu|tim|ap dung|look ?up|search|apply/.test(l));
  }
  const pageInfo = () => ({ title: clip((document.querySelector('main h1, h1') || {}).textContent || document.title, 90), path: location.pathname.replace(/^\//, '') + location.search, logged_in: loggedIn() });

  async function movieOf(key) { const m = (await movies()).find(x => x.key === key); return m || null; }
  const brief = (m) => ({ key: m.key, title: m.title, short: m.shortTitle, age: m.age, genre: m.genre, duration_min: m.duration_min, status: m.status, language: m.language });

  // Số tiền của một đơn dự kiến, dùng chung cho thẻ xác nhận và lúc tạo đơn
  async function quoteOf(a) {
    await Promise.all([Pay.combos(), Pay.pricing()]);
    const st = (await Pay.catalog('showtime', { id: a.showtime_id })).showtime;
    const C = window.BetaCatalog, dow = new Date(new Date(st.starts_at).getTime() + 7 * 3600e3).getUTCDay();
    let v = null;
    if (a.voucher) v = (await Pay.catalog('voucher', { code: a.voucher })).voucher;
    const q = C.quote({ seats: a.seats, combos: a.combos || {}, voucher: v && v.code, vouchers: v ? { [v.code]: v } : {}, prices: st.prices, layout: st.layout, points: a.points || 0, show_dow: dow });
    return { st, q, v };
  }

  const RUN = {
    async search_movies(a) {
      const q = norm(a.query), g = norm(a.genre);
      let list = (await movies()).filter(m => m.status !== 'HIDDEN');
      const minAge = (m) => Number((/\d+/.exec(m.age || '') || [0])[0]);
      if (g) list = list.filter(m => norm(m.genre).includes(g));
      if (a.max_age != null) list = list.filter(m => minAge(m) <= a.max_age);
      if (q) { const w = q.split(' '); list = list.map(m => ({ m, s: w.filter(x => norm([m.title, m.genre, m.director, m.cast].join(' ')).split(' ').includes(x)).length })).filter(x => x.s >= Math.ceil(w.length / 2)).sort((x, y) => y.s - x.s).map(x => x.m); }
      return ok({ count: list.length, movies: list.slice(0, 20).map(brief) });
    },
    async movie_detail(a) {
      const m = await movieOf(a.movie_key);
      return m ? ok({ ...brief(m), director: m.director, cast: m.cast, synopsis: m.synopsis, age_note: m.age_note, has_trailer: !!m.trailer }) : err('Không có phim này', 'not_found');
    },
    async list_cinemas(a) { const c = a.city && cityOf(a.city), l = (await cinemas()).filter(x => !c || cityOf(x.city) === c); return ok({ cinemas: l.map(x => ({ id: x.id, name: x.name, city: x.city, address: x.address || '' })) }); },
    async find_showtimes(a) {
      const today = vnToday(), q = { ...a, date: a.date && a.date >= today ? a.date : today }, cs = await cinemas();
      const load = async (p) => (await Pay.catalog('showtimes', p)).showtimes;
      const base = { date: q.date, days: q.days || 1, ...(q.movie_key ? { movie: q.movie_key } : {}), ...(q.cinema_id ? { cinema: q.cinema_id } : {}) };
      const list = filterShows(await load(base), q, cs);
      if (list.length) {
        // Không nêu phim: đa dạng phim trước, mỗi phim tối đa 2 suất
        let top = list;
        if (!q.movie_key) { const n = {}; top = list.filter(s => (n[s.movie_key] = (n[s.movie_key] || 0) + 1) <= 2); }
        return ok({ total: list.length, date: q.date, showtimes: top.slice(0, 12).map(slim) });
      }
      // Hết suất khớp: nới từng điều kiện, nói rõ đã nới gì
      const rest = { ...q, days: 7 };
      const wide = await load({ date: q.date, days: q.movie_key || q.cinema_id ? 7 : 2, ...(q.movie_key ? { movie: q.movie_key } : q.cinema_id ? { cinema: q.cinema_id } : {}) });
      const tries = [
        ['time', { ...q, from_time: null, to_time: null, near_time: q.near_time || q.from_time || q.to_time }], ['cinema', { ...q, cinema_id: null, city: q.city || (cs.find(c => c.id === q.cinema_id) || {}).city }], ['format', { ...q, format: null, max_price: null }],
        ['date', rest], ['city', { ...q, cinema_id: null, city: null }], ['date', { ...rest, from_time: null, to_time: null, near_time: q.near_time || q.from_time }], ['all', { movie_key: q.movie_key, cinema_id: q.movie_key ? null : q.cinema_id, date: q.date, days: 7 }]
      ];
      for (const [why, t] of tries) { const l = filterShows(wide, t, cs); if (l.length) return ok({ total: 0, date: q.date, showtimes: [], relaxed: why, alternatives: l.slice(0, 6).map(slim) }); }
      return ok({ total: 0, date: q.date, showtimes: [], alternatives: [] });
    },
    async suggest_seats(a) {
      const [st, taken] = await Promise.all([Pay.catalog('showtime', { id: a.showtime_id }).then(r => r.showtime), Pay.call('seats?showtime_key=' + encodeURIComponent(a.showtime_id)).then(r => r.seats)]);
      const C = window.BetaCatalog, layout = st.layout || C.DEFAULT_LAYOUT, busy = taken.map(t => t.seat), free = { standard: 0, vip: 0, sweetbox: 0 };
      C.seatsOf(layout).forEach(s => { if (!busy.includes(s.id)) free[s.type]++; });
      let p = pickSeats(layout, busy, a), note = '';
      if (!p && a.row) { a = { ...a, row: '' }; p = pickSeats(layout, busy, a); note = 'row_full'; }   // hàng khách muốn không còn đủ chỗ: lấy chỗ khác và nói rõ
      if (!p && a.avoid && a.avoid.length) p = pickSeats(layout, busy, { ...a, avoid: [] });
      if (!p && a.seat_type && a.seat_type !== 'any') { p = pickSeats(layout, busy, { ...a, seat_type: 'any' }); note = 'type_full'; }
      if (!p) return err('Suất này không còn đủ ' + a.count + ' ghế', 'sold_out', { free });
      return ok({ showtime: slim(st), seats: p.seats, together: p.together, note, seat_types: [...new Set(p.seats.map(s => C.seatType(s, layout)))], seat_total: p.seats.reduce((s, id) => s + st.prices[C.seatType(id, layout)], 0), free });
    },
    async list_combos() { return ok({ combos: Object.entries(await combos()).map(([key, c]) => ({ key, name: c.name, price: c.price, desc: c.desc })) }); },
    async ticket_prices() { const p = await Pay.catalog('pricing'), t = (x) => (window.BetaI18n ? BetaI18n.t(x) : x); return ok({ rules: p.rules.map(r => ({ ...r, name: t(r.name) })), ticket_types: Object.fromEntries(Object.entries(p.ticket_types).map(([k, x]) => [k, { ...x, label: t(x.label) }])), holidays: p.holidays }); },
    async list_offers() { const p = await Pay.catalog('posts', { limit: 12 }); return ok({ posts: p.posts.map(x => ({ id: x.id, title: x.title, summary: x.summary, type: x.type_label })) }); },
    async check_voucher(a) { const v = (await Pay.catalog('voucher', { code: a.code })).voucher; return ok({ code: v.code, label: v.label || '' }); },
    async my_orders() { if (!loggedIn()) return needLogin(); const l = await Pay.getOrders(); return ok({ count: l.length, orders: l.slice(0, 8).map(slimOrder) }); },
    async order_status(a) { return ok(slimOrder(await Pay.call('order-status?code=' + encodeURIComponent(a.code.trim().toUpperCase())))); },
    async member_points() {
      if (!loggedIn()) return needLogin();
      const p = await Pay.call('member?action=points');
      return ok({ balance: p.balance, value: p.balance_value, expiring_soon: p.expiring_soon, tier: p.tier.label, cancels: p.tier.cancels, cancels_left: p.cancels_left, spend_year: p.spend_year, next_tier: p.next_tier && { label: p.next_tier.label, need: p.next_tier.need } });
    },
    async my_support_tickets() { if (!loggedIn()) return needLogin(); const r = await Pay.call('support'); return ok({ tickets: r.tickets.slice(0, 6).map(t => ({ code: t.code, status: t.status_label, about: t.category_label, last_reply: clip(((t.replies || []).filter(x => x.from === 'STAFF').pop() || {}).message, 300) })) }); },
    async read_page(a) {
      const main = document.querySelector('main') || document.body, q = norm(a.find);
      const text = clip([...main.children].filter(e => !e.matches(HIDE)).map(e => e.innerText).join('\n'), 2600);
      const list = items().filter(e => !q || norm(labelOf(e)).includes(q));
      return ok({ ...pageInfo(), heading: [...main.querySelectorAll('h1,h2,h3')].filter(visible).map(h => clip(h.textContent, 80)).slice(0, 14), text, elements: list.slice(0, 70).map(e => ({ ref: refOf(e), kind: e.tagName === 'A' ? 'link' : /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) ? (e.type || 'select') : 'button', label: labelOf(e),
        ...(e.tagName === 'SELECT' ? { options: [...e.options].slice(0, 20).map(o => clip(o.textContent, 40)) } : {}), ...(/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !secretField(e) && e.type !== 'checkbox' && e.value ? { value: clip(e.value, 60) } : {}), ...(e.type === 'checkbox' ? { checked: e.checked } : {}) })), more: Math.max(0, list.length - 70) });
    },

    async open_page(a) {
      const p = Defs.PAGES[a.page], id = a.id && a.id.trim();
      if (p.need && !id) return err('Trang này cần mã', 'bad_args');
      if (a.page === 'login') return loggedIn() ? ok({ already: true, ...pageInfo() }) : ok({ page: p.vi }, { go: url(window.BetaAuth ? BetaAuth.loginUrl() : p.file) });
      if (a.page === 'movie' && !(await movieOf(id))) return err('Không có phim này', 'not_found');
      const go = url(p.file + (p.param && id ? '?' + p.param + '=' + encodeURIComponent(id) : ''));
      const here = (u) => { const x = new URL(u); return x.pathname.replace(/\.html$/, '').replace(/^\/$/, '/home') + x.search; };
      if (here(go) === here(location.href)) return ok({ already: true, ...pageInfo() });
      return ok({ page: p.vi }, { go });
    },
    async open_booking(a) {
      const st = (await Pay.catalog('showtime', { id: a.showtime_id })).showtime, u = Pay.flowUrls(st, { seats: (a.seats || []).join(','), combos: a.combos || {} });
      if (a.step === 'checkout' && !(a.seats || []).length) return err('Chưa chọn ghế nên chưa sang bước thanh toán được', 'bad_args');
      if (a.step === 'checkout' && !loggedIn()) return needLogin();
      const C = window.BetaCatalog, L = st.layout || C.DEFAULT_LAYOUT, no = (a.seats || []).filter(x => !C.seatType(x, L));
      if (no.length) return err('Phòng này không có ghế ' + no.join(', '), 'no_seat');
      const busy = a.step === 'seats' && (a.seats || []).length ? (await Pay.call('seats?showtime_key=' + encodeURIComponent(st.id))).seats.map(t => t.seat).filter(x => a.seats.includes(x)) : [];
      if (busy.length) return err('Ghế ' + busy.join(', ') + ' đã có người giữ hoặc đã bán', 'conflict');
      return ok({ step: a.step, showtime: slim(st), seats: a.seats || [], seat_total: (a.seats || []).reduce((n, id) => n + st.prices[C.seatType(id, L)], 0) }, { go: url(u[a.step]) });
    },
    async click(a) {
      const f = find(a);
      if (f.error) return f.error;
      const el = f.el, label = labelOf(el);
      await spot(el);
      if (el.tagName === 'A' && !el.hasAttribute('data-on-click') && el.target !== '_blank' && !el.getAttribute('href').startsWith('#') && /^https?:$/.test(el.protocol) && el.origin === location.origin) return ok({ clicked: label }, { go: el.href });
      el.click();
      await wait(600);
      return ok({ clicked: label, ...pageInfo() });
    },
    async fill(a) {
      const f = find(a, 'input, select, textarea');
      if (f.error) return f.error;
      const el = f.el, label = labelOf(el);
      if (secretField(el)) return err('Ô "' + label + '" chứa thông tin riêng, khách cần tự nhập', 'private_field');
      await spot(el);
      if (el.type === 'checkbox') { if (el.checked !== (a.value !== 'off')) el.click(); return ok({ filled: label, value: el.checked ? 'on' : 'off' }); }
      if (el.type === 'radio') { el.click(); return ok({ filled: label }); }
      if (el.tagName === 'SELECT') {
        const q = norm(a.value), o = [...el.options].find(x => norm(x.value) === q || norm(x.textContent) === q) || [...el.options].find(x => norm(x.textContent).includes(q));
        if (!o) return err('Danh sách không có "' + a.value + '"', 'not_found', { options: [...el.options].map(x => clip(x.textContent, 40)).slice(0, 20) });
        el.value = o.value;
      } else el.value = a.value;
      ['input', 'change'].forEach(t => el.dispatchEvent(new Event(t, { bubbles: true })));
      await wait(250);
      return ok({ filled: label, value: el.tagName === 'SELECT' ? clip(el.options[el.selectedIndex].textContent, 60) : el.value });
    },
    async scroll(a) {
      const t = norm(a.to), h = innerHeight * 0.8, b = calm() ? 'auto' : 'smooth';
      if (t === 'up' || t === 'down') scrollBy({ top: t === 'up' ? -h : h, behavior: b });
      else if (t === 'top') scrollTo({ top: 0, behavior: b });
      else if (t === 'bottom') scrollTo({ top: document.documentElement.scrollHeight, behavior: b });
      else {
        const el = [...document.querySelectorAll('main h1, main h2, main h3, main h4, main summary, main label, main p, main li, main button, main a')].filter(visible).find(e => norm(e.textContent).includes(t));
        if (!el) return err('Không thấy "' + a.to + '" trên trang này', 'not_found');
        await spot(el, 2200);
      }
      return ok({ scrolled: a.to });
    },
    async go_back() { if (history.length < 2) return err('Không có trang trước', 'not_found'); return ok({ back: true }, { go: 'back' }); },
    async set_cinema(a) {
      const c = (await cinemas()).find(x => x.id === a.cinema_id);
      if (!c) return err('Không có rạp này', 'not_found');
      try { localStorage.setItem('BETA_CINEMA', c.id); } catch (e) { return err('Trình duyệt không cho lưu'); }
      const sel = document.querySelector('select.cinema-select-official:not([id])');
      if (sel) sel.value = c.id;
      return ok({ cinema: c.name });
    },
    async set_language(a) { if (window.BetaI18n && BetaI18n.lang === a.lang) return ok({ already: true }); try { localStorage.setItem('BETA_LANG', a.lang); } catch (e) { return err('Trình duyệt không cho lưu'); } return ok({ lang: a.lang }, { go: 'reload' }); },
    async favorite_movie(a) { if (!loggedIn()) return needLogin(); await Pay.post('member?action=favorite', { movie: a.movie_key, on: a.on }); return ok({ on: a.on }); },
    async remind_movie(a) { if (!loggedIn()) return needLogin(); await Pay.post('member?action=watch', { movie: a.movie_key, on: a.on }); return ok({ on: a.on }); },

    async create_order(a) {
      if (!loggedIn()) return needLogin();
      const { q, st } = await quoteOf(a);
      const o = await Pay.post('create-order', { showtime_id: a.showtime_id, seats: a.seats, combos: a.combos || {}, ticket_types: {}, voucher: a.voucher || null, points: a.points || 0, total: q.total });
      Pay.saveLocalOrder(o);
      return ok({ code: o.code, total: o.total, seats: a.seats, showtime: slim(st), hold_minutes: 10, note: 'Đơn đã giữ ghế. Khách tự quét mã để chuyển tiền.' }, { go: url('gateway.html?order=' + encodeURIComponent(o.code)) });
    },
    async cancel_order(a, seen) {
      if (!loggedIn()) return needLogin();
      const code = a.code.trim().toUpperCase();
      const o = seen && seen.amount != null ? await Pay.cancelTicket(code, seen.amount) : await Pay.cancelOrder(code);
      return ok(slimOrder(o), { go: url('order.html?code=' + encodeURIComponent(code)) });
    },
    async resend_ticket(a) { if (!loggedIn()) return needLogin(); const r = await Pay.resendTicket(a.code.trim().toUpperCase()); return r.sent ? ok({ email: r.email }) : err('Hệ thống chưa gửi được email. Vé vẫn xem được trên web.', 'not_sent'); },
    async report_payment(a) { const r = await Pay.reconcile({ order_code: a.code.trim().toUpperCase(), bank_ref: a.bank_ref || '' }); return ok({ result: r.status, message: r.message, ticket_code: r.ticket_code, order: r.order && slimOrder(r.order) }); },
    async create_support_ticket(a) {
      let phone = a.phone;
      if (!phone && loggedIn()) phone = ((await BetaAuth.me()) || {}).phone;
      if (!phone) return err('Cần số điện thoại liên hệ', 'need_phone_number');
      const r = await Pay.post('support', { category: a.category, description: a.description, phone, order_code: a.order_code || '' });
      return ok({ ticket_code: r.ticket_code, status: r.status_label || '' });
    }
  };

  // Nội dung thẻ xác nhận, lấy số liệu thật ngay trước khi hỏi. Không xem trước được (vd. hết quyền hủy) thì trả lỗi, không hỏi.
  async function preview(name, a, T) {
    if (['create_order', 'cancel_order', 'resend_ticket'].includes(name) && !loggedIn()) return needLogin();
    if (name === 'create_order') {
      const { st, q } = await quoteOf(a), s = slim(st);
      const lines = [[T('Phim', 'Movie'), s.movie + (s.age ? ' (' + s.age + ')' : '')], [T('Suất', 'Showtime'), s.time + ' ' + s.date_label], [T('Rạp', 'Cinema'), [s.cinema, s.room].filter(Boolean).join(', ')], [T('Ghế', 'Seats'), a.seats.join(', ')]];
      if (q.combos.length) lines.push([T('Bắp nước', 'Snacks'), q.combos.map(c => c.qty + ' × ' + c.name).join(', ')]);
      if (q.discount) lines.push([T('Giảm giá', 'Discount'), '-' + vnd(q.discount)]);
      if (q.points_discount) lines.push([T('Dùng điểm', 'Points'), '-' + vnd(q.points_discount)]);
      lines.push([T('Tổng cộng', 'Total'), vnd(q.total), true]);
      return ok({ title: T('Đặt đơn này?', 'Place this order?'), lines, note: T('Ghế được giữ 10 phút. Bạn tự quét mã để chuyển tiền ở bước sau.', 'Seats are held for 10 minutes. You scan the code to pay in the next step.') + (/\d/.test(s.age) ? ' ' + T('Người xem phải đủ ' + s.age.replace(/\D/g, '') + ' tuổi, nhớ mang giấy tờ.', 'Viewers must be ' + s.age.replace(/\D/g, '') + ' or older; bring ID.') : ''), terms: true, yes: T('Đồng ý và đặt đơn', 'Agree and place order') });
    }
    if (name === 'cancel_order') {
      const code = a.code.trim().toUpperCase(), o = await Pay.call('order-status?code=' + encodeURIComponent(code));
      const base = [[T('Đơn', 'Order'), code]].concat(slimOrder(o).movie ? [[T('Phim', 'Movie'), slimOrder(o).movie]] : []);
      if (o.status === 'PENDING') {
        if (o.paid_amount > 0) return err('Đơn đã nhận một phần tiền nên không tự hủy ở đây được', 'conflict');
        return ok({ title: T('Hủy đơn và nhả ghế?', 'Cancel order and release seats?'), lines: base, note: T('Chỉ hủy khi bạn chưa chuyển khoản.', 'Only cancel if you have not transferred money yet.'), danger: true, yes: T('Hủy đơn', 'Cancel order') });
      }
      const p = (await Pay.cancelTicket(code)).preview;
      return ok({ title: T('Hủy vé và nhận hoàn tiền?', 'Cancel ticket and get a refund?'), lines: base.concat([[T('Tiền hoàn', 'Refund'), vnd(p.amount), true], [T('Lượt hủy còn lại tháng này', 'Cancellations left this month'), String(p.cancels_left)]]), note: p.eta, danger: true, yes: T('Hủy vé', 'Cancel ticket'), seen: { amount: p.amount } });
    }
    if (name === 'resend_ticket') return ok({ title: T('Gửi lại vé qua email?', 'Resend the ticket by email?'), lines: [[T('Đơn', 'Order'), a.code.toUpperCase()]], yes: T('Gửi lại vé', 'Resend') });
    if (name === 'report_payment') return ok({ title: T('Báo đã chuyển tiền mà chưa có vé?', 'Report a payment with no ticket?'), lines: [[T('Đơn', 'Order'), a.code.toUpperCase()]].concat(a.bank_ref ? [[T('Mã giao dịch', 'Bank reference'), a.bank_ref]] : []), note: T('Mình tra lại giao dịch với ngân hàng ngay và gửi phiếu ưu tiên cho nhân viên.', 'I re-check the transfer with the bank now and open a priority request for staff.'), yes: T('Tra lại giao dịch', 'Check payment') });
    if (name === 'create_support_ticket') return ok({ title: T('Gửi yêu cầu cho nhân viên?', 'Send this request to staff?'), lines: [[T('Nội dung', 'Message'), a.description]].concat(a.order_code ? [[T('Đơn', 'Order'), a.order_code]] : [], a.phone ? [[T('Liên hệ', 'Contact'), a.phone]] : []), yes: T('Gửi yêu cầu', 'Send request') });
    const f = find(a, name === 'fill' ? 'input, select, textarea' : null);
    if (f.error) return f.error;
    await spot(f.el, 4000);
    return ok({ title: (name === 'fill' ? T('Tích ô này?', 'Tick this box?') : T('Bấm nút này?', 'Press this button?')), lines: [[T('Trên trang', 'On page'), labelOf(f.el)]], yes: name === 'fill' ? T('Đồng ý', 'Yes') : T('Bấm', 'Press') });
  }

  async function run(name, args, seen) {
    const bad = Defs.validate(name, args);
    if (bad) return err(bad, 'bad_args');
    try { return await RUN[name](args || {}, seen); } catch (e) { return fromError(e); }
  }
  return { run, mark, unmark, marking, markOf, preview: (n, a, T) => preview(n, a, T).catch(fromError), isRisky, pageInfo, movies, cinemas, combos, loggedIn, url, norm, vnToday, addDays, minutes, filterShows, pickSeats, slim, slimOrder };
});
