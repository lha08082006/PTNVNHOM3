// pay-client.js - Module gọi API cho hệ thống thanh toán Beta Cinemas
const Pay = {
  // =========================================================================
  // HELPER NGÀY GIỜ THỜI GIAN THỰC (REAL-TIME)
  // =========================================================================
  getTodayTag() {
    const d = new Date();
    const daysOfWeek = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const dow = daysOfWeek[d.getDay()];
    const day = d.getDate() < 10 ? '0' + d.getDate() : d.getDate();
    const month = (d.getMonth() + 1) < 10 ? '0' + (d.getMonth() + 1) : (d.getMonth() + 1);
    return `${dow} ${day}/${month}`;
  },

  getTodayFullStr() {
    const d = new Date();
    const day = d.getDate() < 10 ? '0' + d.getDate() : d.getDate();
    const month = (d.getMonth() + 1) < 10 ? '0' + (d.getMonth() + 1) : (d.getMonth() + 1);
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  },

  getUpcomingDates(count = 7) {
    const daysOfWeek = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const fullDaysOfWeek = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
    const dates = [];
    const now = new Date();

    for (let i = 0; i < count; i++) {
      const d = new Date(now);
      d.setDate(now.getDate() + i);
      const day = d.getDate() < 10 ? '0' + d.getDate() : d.getDate();
      const month = (d.getMonth() + 1) < 10 ? '0' + (d.getMonth() + 1) : (d.getMonth() + 1);
      const year = d.getFullYear();
      const dow = daysOfWeek[d.getDay()];
      const fullDow = fullDaysOfWeek[d.getDay()];
      dates.push({
        day,
        month,
        year,
        dow,
        fullDow,
        shortDate: `${day}/${month}`,
        fullDate: `${day}/${month}/${year}`,
        tag: `${dow} ${day}/${month}`,
        label: i === 0 ? `Hôm nay - ${fullDow}, ${day}/${month}/${year}` : (i === 1 ? `Ngày mai - ${fullDow}, ${day}/${month}/${year}` : `${fullDow}, ${day}/${month}/${year}`)
      });
    }
    return dates;
  },

  vnd: (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + '\u00a0đ',

  // Phát hiện endpoint API khả dụng:
  // Nếu đang mở trên Live Server (port 5500, 5501...) hoặc file://
  // thử kết nối tới http://localhost:3000/api/ nếu có server chạy nền
  getApiBase() {
    if (typeof window !== 'undefined' && window.location) {
      const port = window.location.port;
      // Mở qua Live Server của VS Code (port 5500, 5501...) hoặc file:// -> gọi API ở server Node port 5000
      if (/^55\d\d$/.test(port) || window.location.protocol === 'file:') {
        return 'http://localhost:5000/api/';
      }
      // Còn lại (server Node ở bất kỳ port nào, Vercel): API cùng nguồn
      return '/api/';
    }
    return '/api/';
  },

  async call(path, opts = {}) {
    const cleanPath = path.replace(/^\/api\//, '').replace(/^\//, '');
    const apiBase = Pay.getApiBase();
    let url = apiBase + cleanPath;
    // Gửi kèm phiên đăng nhập thành viên (auth-client.js) để máy chủ biết đơn của ai
    let token = null;
    try { token = localStorage.getItem('BETA_AUTH_TOKEN'); } catch (e) {}
    if (token && !opts.anonymous) opts = { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + token } };

    try {
      let r = null;
      try {
        r = await fetch(url, opts);
      } catch (networkErr) {
        // Nếu fetch tới server nền bị chặn (CORS / port 5000/3000 chưa bật), thử relative
        if (apiBase.startsWith('http://localhost:5000') || apiBase.startsWith('http://localhost:3000')) {
          url = '/api/' + cleanPath;
          r = await fetch(url, opts);
        } else {
          throw networkErr;
        }
      }

      if (r && r.status === 405) {
        // Live Server trả về 405 Method Not Allowed đối với request POST
        const err = new Error('Static Server 405 Method Not Allowed');
        err.status = 405;
        throw err;
      }

      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const err = new Error(j.error || j.message || 'Lỗi hệ thống (' + r.status + ')');
        err.status = r.status;
        err.data = j;
        throw err;
      }
      Pay._absorb(j);
      return j;
    } catch (err) {
      console.warn('[Pay.call Error]:', err.message);
      throw err;
    }
  },

  post: (path, body) =>
    Pay.call(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }),

  // Chủ đơn (đã đăng nhập): hủy đơn chưa thanh toán để nhả ghế / gửi lại vé qua email
  cancelOrder: (code) => Pay.post('order-action?action=cancel&code=' + encodeURIComponent(code)),
  // Hủy vé đã thanh toán (Đợt 15): không có amount thì chỉ xem trước tiền hoàn; có amount là khách đã xác nhận số đó
  cancelTicket: (code, amount) => Pay.post('order-action?action=cancel-ticket&code=' + encodeURIComponent(code), amount == null ? {} : { confirm: true, amount }),
  resendTicket: (code) => Pay.post('order-action?action=resend-ticket&code=' + encodeURIComponent(code)),

  // Gửi lại vé qua email, báo kết quả ngay trên nút
  async resendTicketUI(code, btn) {
    if (!code) return;
    const label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Đang gửi…'; }
    try {
      const r = await Pay.resendTicket(code);
      const msg = r.sent ? '✓ Đã gửi vé tới ' + r.email : 'Web tạm thời chưa gửi được email. Bạn lưu ảnh vé để dùng nhé.';
      if (btn) btn.textContent = msg;
      setTimeout(() => { if (btn) { btn.disabled = false; btn.textContent = label; } }, 6000);
    } catch (e) {
      alert('Chưa gửi được vé: ' + e.message);
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  },

  // Hủy đơn sau khi khách xác nhận; xong thì mở trang theo dõi đơn
  async confirmCancel(code, btn) {
    if (!code) return;
    if (!confirm('Hủy đơn ' + code + ' và nhả ghế ngay?\n\nChỉ hủy khi bạn CHƯA chuyển khoản. Nếu lỡ đã chuyển, hệ thống sẽ tự hoàn tiền.')) return;
    if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Đang hủy…'; }
    try {
      await Pay.cancelOrder(code);
      location.href = 'order.html?code=' + encodeURIComponent(code);
    } catch (e) {
      alert('Chưa hủy được đơn: ' + e.message);
      if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label; }
    }
  },

  // Bộ nhớ đệm LocalStorage lưu trữ trạng thái đơn hàng (đặc biệt khi mở qua Live Server)
  getLocalOrder(code) {
    if (typeof localStorage === 'undefined' || !code) return null;
    try {
      const raw = localStorage.getItem('BETA_ORDER_' + code);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  },

  saveLocalOrder(ord) {
    if (typeof localStorage === 'undefined' || !ord || !ord.code) return;
    try {
      localStorage.setItem('BETA_ORDER_' + ord.code, JSON.stringify(ord));
    } catch (e) {}
  },

  // Lấy chi tiết đơn hàng từ máy chủ; mất kết nối thì trả trạng thái thật gần nhất đã lưu (nếu có)
  async getOrder(code) {
    if (!code) return null;
    try {
      const res = await Pay.call('order-status?code=' + encodeURIComponent(code));
      if (res && res.code) { Pay.saveLocalOrder(res); return res; }
    } catch (e) {}
    return Pay.getLocalOrder(code);
  },

  // checkout.html: Tạo đơn (khóa ghế 10 phút ở máy chủ) rồi sang trang quét mã VietQR.
  // Không bao giờ tự sinh mã đơn ở trình duyệt: khách chuyển tiền vào mã đơn không tồn tại là mất dấu tiền.
  async createOrderAndGo(payload) {
    const o = await Pay.post('create-order', payload);
    Pay.saveLocalOrder(o);
    location.href = 'gateway.html?order=' + encodeURIComponent(o.code);
    return o;
  },

  // account.html: Danh sách đơn hàng thật từ máy chủ
  async getOrders(query = {}) {
    const q = new URLSearchParams(query).toString();
    const res = await Pay.call('orders' + (q ? '?' + q : ''));
    return (res && res.orders) || [];
  },

  // Mở trang của một đơn: đơn có thật thì theo dõi, không thì mời tra cứu (không để trang chờ mãi)
  async openOrder(code, onUpdate, ms) {
    if (!code) return Pay.missingOrder();
    if (!await Pay.getOrder(code)) return Pay.missingOrder("Chưa mở được đơn này", "Bạn kiểm tra lại mã đơn và kết nối mạng, rồi thử lại.");
    Pay.watch(code, onUpdate, ms);
  },

  // Theo dõi trạng thái đơn (mỗi lần hỏi máy chủ cũng chạy lịch tra cứu Tầng 1/Tầng 2)
  watch(code, onUpdate, ms = 3000) {
    if (!code) return () => {};
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try {
        const data = await Pay.call('order-status?code=' + encodeURIComponent(code));
        if (!stopped && data && data.code) { Pay.saveLocalOrder(data); onUpdate && onUpdate(data); }
      } catch (e) {
        console.warn('Đang kiểm tra giao dịch…', e.message);
      }
    };
    tick();
    const timer = setInterval(tick, ms);
    return () => { stopped = true; clearInterval(timer); };
  },

  // Nút "Báo cáo lỗi: Đã chuyển tiền nhưng chưa có vé" (BR-10)
  reportIssue: (code, extra = {}) => Pay.post('report-issue', { order_code: code, ...extra }),

  // betabot.html: Hỗ trợ đối soát (tạo phiếu CSKH + tra cứu ngay)
  reconcile: (data) => Pay.post('reconcile', data),

  // refund.html: RefundForm (chỉ khi đơn ở trạng thái Chờ xử lý thủ công)
  submitRefund: (data) => Pay.post('refund', data),

  getRefunds: (query) => Pay.call('refund?' + new URLSearchParams(query)),

  // seats.html: ghế đang giữ / đã bán của một suất
  async getTakenSeats(showtimeKey) {
    try {
      const r = await Pay.call('seats?showtime_key=' + encodeURIComponent(showtimeKey));
      return (r && r.seats) || [];
    } catch (e) {
      return [];
    }
  },

  // Sandbox mô phỏng ngân hàng (demo / UAT). Không chuyển tiền thật.
  simulate: (scenario, orderCode, customAmount, extra = {}) =>
    Pay.post('simulate-payment', { scenario, order_code: orderCode, custom_amount: customAmount, ...extra }),

  // Trang nên mở cho một đơn theo trạng thái hiện tại
  routeFor(o) {
    if (!o) return null;
    const c = encodeURIComponent(o.code);
    if (o.has_ticket) {
      const excess = (o.refunds || []).some(r => r.reason === 'EXCESS');
      return excess ? 'overpay.html?order=' + c : 'ticket.html?order=' + c;
    }
    if (o.status === 'PENDING') return o.paid_amount > 0 ? 'underpay.html?order=' + c : 'gateway.html?order=' + c;
    return 'order.html?code=' + c;
  },

  // Màu nhãn trạng thái cho giao diện
  statusTone(status) {
    return ({
      PENDING: 'warn', EXPIRED: 'warn', CONFIRMED: 'ok', CONFIRMED_LATE: 'ok',
      REFUND_REQUESTED: 'info', REFUNDED: 'muted', MANUAL_REVIEW: 'danger', CANCELLED: 'muted', FAILED: 'danger'
    })[status] || 'muted';
  },

  fmtTime(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
  },

  // Danh mục phim lấy từ catalog.js (dùng chung với máy chủ)
  get MOVIES() {
    const C = (typeof window !== "undefined" && window.BetaCatalog) || (typeof require === "function" ? require("./catalog") : null);
    return (C && C.MOVIES) || {};
  },

  // Lấy thông tin phim theo key; mã không có trong danh mục thì trả bản "chưa rõ phim" thay vì đoán sai phim
  getMovie(key) {
    const k = String(key || "").trim().toLowerCase();
    const m = Pay._movies[k] || this.MOVIES[k];
    return m || { title: "Phim đang cập nhật", shortTitle: "Phim đang cập nhật", age: "", meta: "", poster: "images/400x633-145627-230926-40.jpg", format: "2D", badge: "2D" };
  },

  // Đơn bắp nước (Đợt 2) không có phim: trả "phim giả" để các trang hiển thị chung một khung
  FNB_MOVIE: { title: "Đơn bắp nước", shortTitle: "Đơn bắp nước", age: "", meta: "Nhận tại quầy trong 30 ngày", poster: "images/combo.webp", format: "Nhận tại quầy", badge: "BẮP NƯỚC" },
  // Số tiền cỡ lớn: chữ "đ" nhỏ hơn con số
  priceHtml: (n) => Pay.vnd(n).replace("đ", '<small class="vnd">đ</small>'),
  setPrice(el, n) { el.innerHTML = Pay.priceHtml(n); },
  // Nền trang trả tiền: poster của phim phóng to, làm mờ (body.flow.cine). Không có poster thì giữ nền xanh đậm
  backdrop(src) {
    if (!src || document.querySelector(".flow-bg")) return;
    const d = document.createElement("div"), im = new Image();
    d.className = "flow-bg"; d.setAttribute("aria-hidden", "true");
    im.alt = ""; im.src = src; d.append(im);
    document.body.prepend(d);
  },
  movieOf(o) { return o && o.kind === "FNB" ? Pay.FNB_MOVIE : Pay.getMovie(o && o.movie_key); },
  // Nhãn độ tuổi: một mức một màu trên mọi trang (P xanh lá, K xanh đậm, T13 vàng, T16 cam, T18 đỏ)
  ageClass(age) {
    const a = String(age || "").toUpperCase();
    return "badge badge-age-" + (/18/.test(a) ? "18" : /16/.test(a) ? "16" : /13/.test(a) ? "13" : a === "K" ? "k" : "p");
  },
  ageBadge(age) {
    const a = String(age || "").replace(/[^\w]/g, "").toUpperCase();
    return a ? '<span class="' + Pay.ageClass(a) + '">' + a + "</span>" : "";
  },
  setAge(el, age) {
    if (!el) return;
    el.hidden = !age;
    el.textContent = age || "";
    el.className = Pay.ageClass(age);
  },
  // Thẻ phim dùng chung (trang chủ, gợi ý ở trang phim). stat: điểm và thứ hạng từ catalog?action=movie_stats
  // Hàng phim đang chiếu ở cuối các trang ít nội dung (Tài khoản, Tin mới). host: phần tử có [hidden], chứa .movie-grid
  async filmStrip(host, n = 5) {
    try {
      const { movies } = await this.catalog("movies");
      const pick = movies.filter((m) => m.status === "NOW").slice(0, n);
      host.querySelector(".movie-grid").innerHTML = pick.map((m) => this.movieCard(m)).join("");
      host.hidden = !pick.length;
    } catch (e) { /* không tải được thì thôi, phần này chỉ là gợi ý */ }
  },
  movieCard(m, { stat, tab } = {}) {
    const e = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const soon = m.status === "SOON";
    const detail = "phim/" + encodeURIComponent(m.key);
    const genre = m.genre || String(m.meta || "").split("·")[0].trim();
    const mins = m.duration_min || (String(m.meta || "").match(/(\d+) phút/) || [])[1];
    return `<article class="movie-card" data-key="${e(m.key)}" data-genre="${e(genre)}" data-tab="${e(tab || (soon ? "soon" : "now"))}">
      <div class="mc-poster"><a href="${detail}" tabindex="-1" aria-hidden="true"><img src="${e(m.poster)}" alt="" width="400" height="633" loading="lazy" data-fallback="images/400x633-145627-230926-40.jpg"></a>
        ${m.age ? `<span class="mc-age">${Pay.ageBadge(m.age)}</span>` : ""}${Pay.movieStat(stat)}${m.trailer ? `<button type="button" class="ma-trailer" data-trailer="${e(m.trailer)}" data-title="${e(m.title)}" aria-label="Xem trailer ${e(m.title)}" title="Xem trailer"><i class="ph-play" aria-hidden="true"></i></button>` : ""}</div>
      <h3 class="movie-title-official"><a href="${detail}">${e(m.title)}</a></h3>
      <p class="movie-meta-official">${soon && m.release_date ? `<b>Khởi chiếu ${String(m.release_date).split("-").reverse().join("/")}</b>` : ""}${mins ? `<span>${mins} phút</span>` : ""}${genre ? `<span>${e(genre.split(/,\s*/).slice(0, 2).join(", "))}</span>` : ""}</p>
      <div class="movie-actions"><a class="btn btn-outline ma-buy" href="booking.html?movie=${encodeURIComponent(m.key)}">${soon ? "Đặt trước" : "Mua vé"}</a></div>
    </article>`;
  },
  // Khung chờ khi đang tải (Đợt E): vẽ đúng hình của thứ sắp hiện để trang không nhảy. kind: slots | posts | cards | lines
  skel(kind, n = 6, text = "Đang tải…") {
    return `<div class="skel skel-${kind}" role="status"><span class="sr-only">${text}</span>${"<i aria-hidden=\"true\"></i>".repeat(n)}</div>`;
  },
  // Còn bao lâu tới giờ chiếu; đã qua giờ chiếu thì trả chuỗi rỗng
  untilText(iso) {
    const min = Math.ceil((new Date(iso) - Date.now()) / 60000);
    if (!(min > 0)) return "";
    if (min < 60) return `Còn ${min} phút nữa chiếu`;
    if (min < 24 * 60) return `Còn ${Math.floor(min / 60)} giờ${min % 60 ? ` ${min % 60} phút` : ""} nữa chiếu`;
    const day = (t) => Math.floor((t + 7 * 3600e3) / 864e5);   // đếm theo ngày lịch Việt Nam
    return `Còn ${day(+new Date(iso)) - day(Date.now())} ngày nữa chiếu`;
  },
  // Buổi chiếu theo giờ bắt đầu, dùng cho hàng lọc của trang Lịch chiếu
  partOfDay(time) { const h = Number(String(time).slice(0, 2)); return h < 5 || h >= 18 ? "Tối" : h < 12 ? "Sáng" : "Chiều"; },
  // Ô suất chiếu dùng chung (lịch chiếu, trang phim, trang rạp): giờ bắt đầu, giờ kết thúc dự kiến, số ghế trống
  // Ô không ghi giá (lha yêu cầu 25/12/2026): đầu nhóm đã có "vé từ ...", giá từng loại ghế xem ở bước Ghế
  slots(list) { return list.map((s) => Pay.slot(s)).join(""); },
  slot(st) {
    const e = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const time = `<b>${e(st.time)}</b>`;
    if (st.seats_free <= 0) return `<span class="slot off">${time}<span>Hết vé</span></span>`;
    const low = st.seats_free <= 10;
    const tip = [st.end_time ? "Kết thúc " + st.end_time : "", st.room, st.prices && st.prices.standard ? "vé từ " + Pay.vnd(st.prices.standard) : ""].filter(Boolean).join(" · ");
    const cls = `class="slot${low ? " low" : ""}" title="${e(tip)}"`;
    const body = `${time}<span>${low ? "Sắp hết · " + st.seats_free : "Còn " + st.seats_free + " ghế"}</span>`;
    return `<a ${cls} href="seats.html?showtime=${encodeURIComponent(st.id)}">${body}</a>`;
  },
  // Thẻ món bắp nước dùng chung (bước Bắp nước, trang Bắp nước). Trang tự khai báo hàm updateQty(mã, +1 / -1)
  comboQty(k, step) { window.updateQty(k, step); },
  comboCard(k, c, qty) {
    const e = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[x]);
    return `<section class="card combo-card${qty ? " on" : ""}" id="combo-${e(k)}">
      <img class="combo-img" src="${e(c.img)}" alt="" width="320" height="200" loading="lazy" data-fallback="images/combos/combo-solo.webp">
      <div class="combo-body">
        <h2>${e(c.name)}${c.badge ? ` <span class="badge badge-format">${e(c.badge)}</span>` : ""}</h2>
        <p class="m">${e(c.desc || "")}</p>
        <div class="combo-buy">
          <span class="combo-price">${Pay.priceHtml(c.price)}</span>
          <div class="combo-qty" role="group" aria-label="Số lượng ${e(c.name)}">
            <button type="button" class="qty-btn" aria-label="Bớt ${e(c.name)}" data-on-click="Pay.comboQty('${e(k)}', -1)">−</button>
            <b id="qty-${e(k)}" aria-live="polite">${qty}</b>
            <button type="button" class="qty-btn" aria-label="Thêm ${e(c.name)}" data-on-click="Pay.comboQty('${e(k)}', 1)">+</button>
          </div>
        </div>
      </div>
    </section>`;
  },
  // Dải chọn ngày dùng chung. days: mảng 'YYYY-MM-DD'; onPick nhận ngày khách chọn
  // note(ngày): dòng nhỏ dưới số ngày, ví dụ "6 suất"
  dayStrip(el, days, current, today, onPick, note) {
    const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
    const focused = el.contains(document.activeElement);
    el.innerHTML = days.map((date) => {
      const [, m, d] = date.split("-");
      return `<button type="button" class="day-btn" aria-pressed="${date === current}" data-d="${date}"><span>${date === today ? "Hôm nay" : DOW[new Date(date + "T00:00:00Z").getUTCDay()]}</span><b>${d}/${m}</b>${note ? `<small>${note(date)}</small>` : ""}</button>`;
    }).join("");
    el.querySelectorAll("button").forEach((b) => { b.onclick = () => onPick(b.dataset.d); });
    const on = el.querySelector('[aria-pressed="true"]');
    if (!on) return;
    if (el.scrollWidth > el.clientWidth) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
    if (focused) on.focus({ preventScroll: true });
  },
  // Thẻ tin / ưu đãi dùng chung (trang chủ, trang Tin mới). Ảnh banner 1702px có sẵn bản 800px (tools/optimize-images.js)
  postCard(p) {
    const e = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const img = p.image || "images/logo-official.png";
    const small = /^images\/[^/]*1702x621[^/]*\.webp$/.test(img) ? img.replace(/\.webp$/, "-800w.webp") : img;
    return `<a class="post-card" href="tin-tuc.html?id=${encodeURIComponent(p.id)}">
      <span class="post-img"><img class="post-blur" loading="lazy" decoding="async" src="${e(small)}" alt="" data-fallback="${e(img)}"><img loading="lazy" decoding="async" src="${e(small)}" alt="" data-fallback="${e(img)}"></span>
      <div><span class="post-tag ${e(p.type)}">${e(p.type_label)}</span><h3>${e(p.title)}</h3>${p.summary ? `<p>${e(p.summary)}</p>` : ""}${p.ends_at ? `<small>Đến hết ${new Date(p.ends_at).toLocaleDateString("vi-VN")}</small>` : ""}</div>
    </a>`;
  },
  // Điểm khán giả và thứ hạng bán vé 7 ngày, đặt trong khung poster
  movieStat(s) {
    if (!s) return "";
    return (s.rank && s.rank <= 3 ? `<span class="movie-rank" title="Top ${s.rank} bán chạy 7 ngày qua">Top ${s.rank}</span>` : "") +
      (s.avg != null ? `<span class="movie-rating" title="Khán giả chấm ${s.avg.toFixed(1)} trên 5 sao, ${s.count} lượt"><i class="ph-star" aria-hidden="true"></i>${s.avg.toFixed(1)}<span class="sr-only"> trên 5 sao</span></span>` : "");
  },
  // Dòng mô tả suất / ghế (đơn bắp nước: nơi nhận)
  slotText(o) {
    if (o && o.kind === "FNB") return (o.cinema || "") + " · nhận tại quầy trong 30 ngày";
    return [o.cinema, [o.show_time, o.show_date].filter(Boolean).join(" "), "Ghế " + (o.seats || []).join(", ")].filter(Boolean).join(" · ");
  },

  // Phim lấy từ database (qua API) được ghi nhớ để getMovie() dùng, kể cả phim Quản lý mới thêm
  _movies: {},
  _absorb(j) {
    const take = (m, key) => { if (m && (m.key || key)) Pay._movies[String(m.key || key).toLowerCase()] = m; };
    if (!j || typeof j !== "object") return;
    take(j.movie, j.movie_key);
    (j.orders || []).forEach(o => take(o.movie, o.movie_key));
    (j.movies || []).forEach(m => take(m));
    Object.values(j.showtime_movies || {}).forEach(m => take(m));
    (j.showtimes || []).forEach(st => take(st.movie, st.movie_key));
    if (j.showtime) take(j.showtime.movie, j.showtime.movie_key);
  },

  // Danh mục từ database
  // Dữ liệu chung cho mọi khách nên không gửi phiên đăng nhập (có phiên thì CDN không dùng bản lưu sẵn);
  // riêng mã giảm giá tính theo thành viên. Hai nơi trên trang hỏi cùng lúc thì dùng chung một lượt tải.
  _loading: {},
  catalog(action, params = {}) {
    const path = "catalog?" + new URLSearchParams({ action, ...params, ...(action === "showtimes" ? { compact: 1 } : {}) });
    if (action === "voucher") return Pay.call(path);
    if (!Pay._loading[path]) {
      Pay._loading[path] = Pay.call(path, { anonymous: true }).then((r) => {
        if (r.showtime_movies) r.showtimes.forEach((s) => { s.movie = r.showtime_movies[s.movie_key] || null; });
        return r;
      }).finally(() => { delete Pay._loading[path]; });
    }
    return Pay._loading[path];
  },
  // Bảng giá (loại vé, quy tắc giá theo khung giờ, ngày lễ) – tải một lần mỗi trang
  _pricing: null,
  async pricing() {
    if (!Pay._pricing) Pay._pricing = Pay.catalog("pricing").catch(() => null);
    return Pay._pricing;
  },
  // Trang viết sẵn "10 phút" giữ ghế; Quản trị đổi tham số thì sửa lại các câu có đánh dấu data-hold
  showHoldMinutes(n) {
    if (!(n > 0) || Number(n) === 10 || typeof document === "undefined") return;
    document.querySelectorAll("[data-hold]").forEach((el) => {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) w.currentNode.nodeValue = w.currentNode.nodeValue.replace(/\b10 (phút|minutes)/, n + " $1");
    });
  },
  // Combo đang bán và giá trị 1 điểm do Quản lý đặt trong database: nạp vào BetaCatalog trước khi dựng trang / tính tiền.
  // Không tải được thì giữ bản mặc định trong catalog.js (máy chủ vẫn tính lại tiền khi tạo đơn).
  _combos: null,
  async combos() {
    if (!Pay._combos) {
      Pay._combos = Pay.catalog("combos").then((r) => {
        BetaCatalog.setCombos([...Object.entries(r.combos || {}).map(([id, c]) => ({ id, ...c })),
          ...Object.entries(r.retired || {}).map(([id, c]) => ({ id, ...c, active: false }))]);
        Pay.showHoldMinutes(r.hold_minutes);
        if (r.point_value > 0) BetaCatalog.LOYALTY.POINT_VALUE = Number(r.point_value);
        return r;
      }).catch(() => null);
    }
    return Pay._combos;
  },
  // Số vé theo loại khách chọn ở bước Ghế, truyền qua URL: ?types={"STUDENT":1}
  typesFromUrl() {
    try {
      const raw = new URLSearchParams(location.search).get("types");
      const o = raw ? JSON.parse(raw) : {};
      return Object.fromEntries(Object.entries(o).filter(([k, v]) => /^[A-Z_]{3,20}$/.test(k) && Number.isInteger(+v) && +v > 0).map(([k, v]) => [k, +v]));
    } catch (e) { return {}; }
  },
  // Suất chiếu cho các trang đặt vé. Suất ngừng bán: về Lịch chiếu. Mạng lỗi: mời tải lại tại chỗ, không báo nhầm là hết suất
  async requireShowtime(id) {
    let st = null;
    try { st = id ? (await Pay.catalog("showtime", { id })).showtime : null; } catch (e) {
      if (e.status !== 404 && e.status !== 400) {
        if (confirm("Chưa tải được suất chiếu. Kiểm tra kết nối mạng rồi bấm OK để tải lại trang.")) location.reload();
        return null;
      }
    }
    if (st && st.active) return st;
    alert("Suất chiếu không tồn tại hoặc đã ngừng bán. Vui lòng chọn lại suất chiếu.");
    location.replace("schedule.html");
    return null;
  },
  async getShowtime(id) {
    if (!id) return null;
    try { return (await Pay.catalog("showtime", { id })).showtime; } catch (e) { return null; }
  },

  // Lịch sử đơn ghi cho nhân viên (còn hiện ở trang quản trị) -> câu dễ hiểu cho khách ở trang đơn hàng
  historyNote(note) {
    return [
      [/^Webhook SePay/, "Ngân hàng báo có tiền"],
      [/^(?:Short Polling lần \d+|Final Check lần \d+|Tra cứu theo yêu cầu|Tra cứu khi khách bấm hủy)/, "Đã kiểm tra với ngân hàng"],
      [/cổng báo SUCCESS (.+?), khớp mã đơn – xuất vé/, "đã nhận $1, xuất vé"],
      [/nhả ghế, hủy mã QR, đưa vào danh sách quét \(ScanList\) (\d+) giờ/, "nhả ghế, hủy mã QR; hệ thống tiếp tục kiểm tra với ngân hàng trong $1 giờ"],
      [/^Hết cửa sổ đối soát (\d+) giờ/, "Đã kiểm tra với ngân hàng trong $1 giờ"],
      [/^Kiểm tra chéo thất bại: nhận (.+?) nhưng đơn (.+?) – chuyển CSKH kiểm tra/, "Số tiền nhận được ($1) không khớp giá trị đơn ($2), CSKH đang kiểm tra"],
      [/Refund API/, "lệnh hoàn tiền"]
    ].reduce((s, [re, to]) => s.replace(re, to), String(note || ""));
  },

  // Đầu trang từ bước combo tới trang vé: hiện rạp của đơn, không cho đổi rạp giữa chừng
  showOrderCinema(name) {
    if (!name) return;
    document.querySelectorAll("[data-order-cinema]").forEach((el) => {
      el.querySelector("strong").textContent = name;
      el.hidden = false;
    });
  },

  // Luồng đặt vé (Đợt B): đầu trang rút gọn dùng chung. title: tên trang hoặc tên phim; sub: rạp · phòng · ngày giờ;
  // back: nơi nút quay lại dẫn tới; steps: địa chỉ của các bước đã xong [suất, ghế, bắp nước]
  flowHead({ title, sub, age, back, steps } = {}) {
    const $ = (id) => document.getElementById(id);
    if (title && $("flow-title")) $("flow-title").textContent = title;
    if (sub && $("flow-sub")) $("flow-sub").textContent = sub;
    if (age !== undefined) Pay.setAge($("flow-age"), age);
    if (back && $("flow-back")) $("flow-back").href = back;
    document.querySelectorAll(".flow-steps .done a").forEach((a, i) => { if ((steps || [])[i]) a.href = steps[i]; });
  },
  // Địa chỉ ba bước đầu, giữ nguyên ghế, loại vé, bắp nước khách đã chọn khi đi tới đi lui
  flowUrls(st, { seats = "", types = {}, combos = {} } = {}) {
    const q = new URLSearchParams({ showtime: st.id });
    if (seats) q.set("seats", seats);
    if (Object.keys(types).length) q.set("types", JSON.stringify(types));
    if (Object.keys(combos).length) q.set("combos", JSON.stringify(combos));
    return {
      booking: "booking.html?" + new URLSearchParams({ movie: st.movie_key || "", cinema: st.cinema_id || "", date: st.date || "" }),
      seats: "seats.html?" + q, combo: "combo.html?" + q, checkout: "checkout.html?" + q
    };
  },
  // Nút sao chép: báo ngay trên nút, không mở hộp thoại
  async copy(btn, text) {
    try { await navigator.clipboard.writeText(text); } catch (e) { alert("Chưa sao chép được. Bạn giữ tay vào dòng chữ để sao chép: " + text); return; }
    btn.dataset.label = btn.dataset.label || btn.textContent;
    btn.textContent = "Đã sao chép";
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = btn.dataset.label; }, 2000);
  },
  // Số bắp nước khách đã chọn, truyền qua URL: ?combos={"solo":1}
  combosFromUrl() {
    try {
      const o = JSON.parse(new URLSearchParams(location.search).get("combos") || "{}");
      return Object.fromEntries(Object.entries(o).filter(([, v]) => Number.isInteger(+v) && +v > 0).map(([k, v]) => [k, +v]));
    } catch (e) { return {}; }
  },

  // Các dòng tiền thật của đơn: ghế, bắp nước, đã giảm, tổng cộng
  orderLines(o) {
    const e = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const names = (window.BetaCatalog && BetaCatalog.COMBOS) || {}, price = o.combo_prices || {};
    const seats = (o.seats || []).reduce((s, x) => s + ((o.seat_prices || {})[x] || 0), 0);
    const combos = Object.entries(o.combos || {}).filter(([, n]) => n > 0);
    const line = (a, b, cls = "") => `<p class="ln ${cls}"><span class="${cls ? "" : "m"}">${a}</span><span>${b}</span></p>`;
    const off = seats + combos.reduce((s, [k, n]) => s + (price[k] || 0) * n, 0) - o.total;
    return `${seats ? line("Ghế " + e(o.seats.join(", ")), Pay.vnd(seats)) : ""}${combos.map(([k, n]) => line(n + " × " + e((names[k] || {}).name || k), price[k] ? Pay.vnd(price[k] * n) : "")).join("")}${off > 0 && seats ? line("Đã giảm", "-" + Pay.vnd(off), "off") : ""}${line("Tổng cộng", Pay.vnd(o.total), "sum")}`;
  },
  // Thẻ tóm tắt đơn (trang chuyển thiếu, chuyển thừa): chỉ in dữ liệu thật của đơn, thiếu thì bỏ dòng đó
  orderCard(el, o) {
    if (!el || !o || el.dataset.code === o.code) return;
    const e = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const m = Pay.movieOf(o);
    el.innerHTML = `<div class="ord-movie"><img src="${e(m.poster)}" alt="" width="56" height="82"><div><h2>${e(m.shortTitle || m.title)} ${Pay.ageBadge(m.age)}</h2>
        <p class="m">${e(o.cinema)}</p>${o.kind === "FNB" ? '<p class="m">Nhận tại quầy trong 30 ngày</p>' : `<p class="m">${e(o.show_time)} · ${e(o.show_date)}</p>`}</div></div>
      <div class="ord-lines">${Pay.orderLines(o)}</div>`;
    el.dataset.code = o.code;
    el.hidden = false;
  },
  // Cả trang không có nội dung để hiện (phim, rạp không tồn tại): lời báo, nút đi tiếp và hàng phim đang chiếu
  emptyPage(title, text, actions) {
    const main = document.querySelector("main");
    main.classList.remove("container");
    main.innerHTML = '<div class="container empty-page"><h1>' + title + '</h1><p>' + text + '</p><p class="empty-act">' + actions + '</p></div>' +
      '<section class="container empty-films" hidden><div class="sec-head"><h2>Phim đang chiếu</h2></div><div class="movie-grid"></div></section>';
    Pay.filmStrip(document.querySelector(".empty-films"), 5);
  },
  // Trang mở từ một đơn cụ thể mà đường dẫn thiếu mã đơn: mời tra cứu, không hiện số liệu mẫu
  missingOrder(title = "Thiếu mã đơn hàng", text = "Trang này mở từ một đơn hàng cụ thể. Nhập mã đơn (BC…) để tra cứu, hoặc xem lịch sử đặt vé trong tài khoản.") {
    document.querySelectorAll(".flow-clock").forEach((el) => el.remove());
    document.querySelector("main").innerHTML = '<section class="card card-stack" style="max-width: 520px; margin: 24px auto; text-align: center;"><h2>' + title + '</h2><p class="m">' + text + '</p>' +
      '<p style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;"><a class="btn btn-primary" href="order.html">Tra cứu đơn hàng</a><a class="btn btn-outline" href="account.html">Tài khoản của tôi</a></p></section>';
  }
};

// Đưa Pay lên global window
if (typeof window !== 'undefined') {
  window.Pay = Pay;
  document.addEventListener('DOMContentLoaded', () => { if (document.querySelector('[data-hold]')) Pay.combos(); });
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = Pay;
}
