// js/betabot-plan.js - Phần lập kế hoạch của bộ não có sẵn: câu cần nhiều bước (so sánh, tính tiền, canh giờ, "nếu... thì...", nhiều việc một câu)
//   Plan.begin(text, p, mem, ctx, kit) -> câu trả lời / công cụ cần chạy, hoặc null khi câu này bộ não thường làm được
//   Plan.next(mem, results, ctx, kit)  -> chạy tiếp sau khi có kết quả công cụ
// Mỗi kế hoạch là một hàm generator: "yield* tool(...)" để gọi công cụ. mem phải lưu được qua lần chuyển trang nên không giữ generator,
// chỉ giữ câu hỏi và các kết quả đã có (mem.plan.log) rồi chạy lại từ đầu; vì vậy generator không được đổi mem trước khi có đủ kết quả.
// Hàm thuần, không đụng trang. Bộ câu thử: tools/betabot-hard.js, tools/betabot-hard-new.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./betabot-nlu'));
  else root.BetaBotPlan = factory(root.BetaBotNLU);
})(typeof self !== 'undefined' ? self : this, function (NLU) {
  'use strict';
  const add = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)), toTime = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const uniq = (l) => [...new Set(l)];
  const q = (s) => NLU.plain(NLU.fold(s));   // bỏ dấu, viết tắt đổi thành chữ đầy đủ
  const accent = (t) => /[à-ỹđ]/i.test(String(t).normalize('NFC'));   // có gõ dấu thì "sang" là chuyển sang, không phải buổi sáng
  const minAge = (m) => Number((/\d+/.exec((m && m.age) || '') || [0])[0]);
  const runtime = (m) => (m && (m.duration_min || Number((/(\d+) phút/.exec(m.meta || '') || [])[1]))) || 0;
  const NUM = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
  const num = (w) => Number(w) || NUM[w] || 0;

  // ---------------------------------------------------------------- Đọc hết các ý trong câu (bộ hiểu câu thường chỉ lấy ý đầu tiên)
  function allMovies(n, movies) {
    const out = [];
    let words = n.split(' ');
    for (let i = 0; i < 4; i++) {
      const f = NLU.findMovie(words.join(' '), movies.filter(m => !out.some(o => o.m === m)));
      if (!f) break;
      if (f.hit) out.push({ m: f.hit, at: f.span[0] });
      for (let k = f.span[0]; k < f.span[1]; k++) words[k] = 'mvx';   // giữ nguyên số từ để so vị trí
    }
    return out.sort((a, b) => a.at - b.at).map(o => o.m);
  }
  function allCinemas(n, cinemas) {
    const p = ' ' + NLU.plain(n) + ' ';
    return cinemas.map(c => ({ c, at: p.indexOf(' ' + NLU.plainOf(c.name).replace(/^beta /, '') + ' ') })).filter(x => x.at > -1).sort((a, b) => a.at - b.at).map(x => x.c.id);
  }
  function allDates(n, today) {
    const out = [];
    let s = n.replace(/\b(thu (?:hai|ba|tu|nam|sau|bay|\d)|chu nhat) (tuan nay|nay)\b/g, '$1');
    const week = /\btuan (sau|toi|toix)\b/.exec(s);
    if (week && /\b(thu (hai|ba|tu|nam|sau|bay|\d)|chu nhat)\b/.test(s)) s = s.replace(week[0], '').replace(/\b(thu (?:hai|ba|tu|nam|sau|bay|\d)|chu nhat)\b/g, '$1 tuan sau');
    for (let i = 0; i < 4; i++) {
      const d = NLU.findDate(s, today);
      if (!d) break;
      const at = d.at === 'mai' ? /\b(ngay |sang |sangx |trua |chieu |chieuz |toi |toix |dem |khuya )?mai\b|\bhom sau\b/ : d.at === 'nay' ? /\b(hom |bua |sangx? |trua |chieuz? |toix? |dem |khuya |luc )nay\b|\bbay gio\b/ : null;
      const m = at ? at.exec(s) : { index: s.indexOf(d.at), 0: d.at };
      if (!m) break;
      out.push({ date: d.date, days: d.days || 1, at: m.index });
      s = s.slice(0, m.index) + ' '.repeat(m[0].length) + s.slice(m.index + m[0].length);
    }
    return out.sort((a, b) => a.at - b.at).filter((d, i, l) => l.findIndex(x => x.date === d.date) === i);
  }
  // Số tiền: "200 nghìn", "130k", "2 trăm", "một trăm rưỡi", "1 triệu"
  function money(n) {
    const s = n.replace(/\b(\d+|mot|hai|ba|bon|nam|bay|tam|chin) tram ruoi( nghin| ngan)?\b/g, (x, a) => num(a) * 100000 + 50000 + '').replace(/\b(\d+|mot|hai|ba|bon|nam|bay|tam|chin) tram( nghin| ngan)?\b/g, (x, a) => num(a) * 100000 + '')
      .replace(/\b(\d+|mot|hai) (trieu|cu)\b/g, (x, a) => num(a) * 1000000 + '').replace(/\b(\d{2,3}) (nghin|ngan)\b/g, '$1000');
    return [...s.matchAll(/\b(\d{4,8})\b(?! diem)/g)].map(m => Number(m[1])).filter(v => v >= 10000);
  }

  // Khung giờ rảnh: "bận tới 8 giờ", "phải về trước 5 giờ", "rảnh từ 2 tới 6 giờ", "đừng lấy suất khuya"
  const PART = { 'chieu toi': ['15:00', '21:30'], sang: ['05:00', '11:59'], trua: ['10:30', '14:00'], chieu: ['12:00', '18:00'], toi: ['18:00', '23:59'], khuya: ['22:00', '23:59'] };
  function readWindow(n, ctx, isToday) {
    const clean = n.replace(/\b(dung( co)?|khong|tru|ne|tranh|bo|ngoai)( ra)?( lay| chon| xem| dat| muon| thich| can)*( cac| may| cai)? suat (khuya|sangx?|trua|chieuz?|toix?)( muonx)?\b/g, ' ');
    const t = NLU.findTime(n.replace(/\b\d{1,2}\/\d{1,2}(\/\d+)?\b/g, ' '), ctx.nowMin || 0, isToday), H = t.hours || [], w = { avoid: [], hours: [], part: '' };
    let s = t.src || n;
    for (let i = H.length - 1; i >= 0; i--) { const h = H[i], raw = s.slice(h.at, h.at + h.len), cut = h.pre ? raw.indexOf(h.pre) + h.pre.length : /^\s/.test(raw) ? 1 : 0; s = s.slice(0, h.at) + raw.slice(0, cut) + ' @' + i + ' ' + s.slice(h.at + h.len); }
    s = NLU.plain(s.replace(/\s+/g, ' ').trim());
    const used = new Set(), at = (m, k) => { used.add(Number(m[k])); return H[Number(m[k])].v; };
    let m;
    for (m of s.matchAll(/\b(?:dung(?: co)?|khong|tru|ne|tranh|bo|ngoai)(?: ra)?(?: lay| chon| xem| dat| muon| thich| can)*(?: cac| may| cai)? suat(?: luc)? (khuya|sang|trua|chieu|toi|@(\d))/g)) w.avoid.push(m[2] ? { from: at(m, 2), to: H[Number(m[2])].v } : { from: PART[m[1]][0], to: PART[m[1]][1] });
    if ((m = /\b(?:ranh|trong|trong khoang|khoang trong|tu)\b.{0,18}?(?:tu )?@(\d) (?:den|toi) @(\d)/.exec(s)) && /\b(ranh|trong|tron|vua|kip)\b/.test(s)) { w.from = at(m, 1); w.endBy = at(m, 2); }
    if ((m = /\b(?:ve(?: nha| den nha| toi nha)?|co mat|het phim|het|tan|xem xong|xong|ket thuc|don con|di hop|di lam|ngu|di ngu)\b[^@]{0,8}(?:truoc|truoc luc|khong qua|muon nhat) (?:luc )?@(\d)/.exec(s))) w.endBy = at(m, 1);
    else if ((m = /@(\d)[^@]{0,10}\b(?:la )?(?:phai|can) (?:ve|co mat|di|den|toi|don|o nha|xong|ngu)\b/.exec(s)) || (m = /\b(?:phai|can) (?:ve|co mat|di|don|ngu)\b[^@]{0,14}@(\d)/.exec(s))) w.endBy = at(m, 1);
    if ((m = /\b(?:ban|hop|lam|lam viec|hoc|tan|tan lam|tan hoc|tan so|tan ca|xong|xong viec|an toi|ranh|ranh tu)\b[^@]{0,16}?(?:toi|den|luc|khoang|sau|tu)? ?@(\d)/.exec(w.endBy ? s.replace(/\b(phai|can|truoc)\b.*?(@\d|$)|@\d (?:phai|can)\b/g, ' ') : s)) || (!w.endBy && (m = /@(\d)(?: \w+){0,5}? (?:moi (?:xong|di|ve|toi|den|ranh|tan|het|co the|roi)|tan (?:lam|hoc|so|ca)|hoc xong|lam xong|xong viec|het gio lam|ranh)\b/.exec(s)))) {
      const go = /(\d+|mot|nua) (phut|tieng)( nua)? moi (toi|den)|(?:mat|di|them) (?:khoang |mat )?(\d+|mot|nua) (phut|tieng)/.exec(s), a = go && (go[1] || go[5]), u = go && (go[2] || go[6]);
      w.from = toTime(Math.min(1439, toMin(at(m, 1)) + (go ? (a === 'nua' ? 30 : num(a) * (u === 'tieng' ? 60 : 1)) : 0)));
    }
    H.forEach((h, i) => { if (!used.has(i)) w.hours.push(h); });
    w.part = /\bchieuz? toix?\b(?! (nay|mai))/.test(n) ? 'chieu toi' : (clean === n ? t : NLU.findTime(clean, ctx.nowMin || 0, isToday)).part || (/\btoi (nay|mai|thu|chu|t\d)|\bbuoi toi\b/.test(s) ? 'toi' : /\bchieu (nay|mai|thu|chu)/.test(s) ? 'chieu' : '');
    return w;
  }
  // Tuổi người xem: "bé 7 tuổi", "lên 9", "lớp 6"
  function readAge(s) {
    let m;
    if ((m = /\b(\d{1,2}) tuoi\b/.exec(s)) || (m = /\b(?:be|con|chau|em|nha minh)\b.{0,12}\blen (\d{1,2})\b/.exec(s))) return Number(m[1]);
    if ((m = /\blop (\d{1,2})\b/.exec(s)) && m[1] <= 12) return Number(m[1]) + 5;
    return /\b(chua biet (chu|doc)|mau giao)\b/.test(s) ? 5 : /\b(ca nha|gia dinh|ong ba|be|tre em|tre con|con nho|em be|thieu nhi)\b/.test(s) ? 6 : null;
  }
  const TOPIC = [[/dong vat|thu cung|con vat/, /\b(cuu|dong vat|trang trai|cho|meo|gau)\b/], [/bong da|da bong|the thao/, /\b(bong|the thao)\b/], [/\bbien\b|dai duong/, /\b(bien|ca voi|lan)\b/]];
  // Phim nổi tiếng khách hay lấy làm mẫu -> kiểu phim gần giống
  const LIKE = [[/your name|weathering|thoi tiet|totoro|ghibli|vung dat linh hon|a silent voice/, ['hoat hinh', 'gia tuong']], [/conan|doraemon|one piece|naruto|demon slayer|thanh guom/, ['hoat hinh', 'anime']], [/slam dunk|haikyu|captain tsubasa/, ['the thao', 'hoat hinh']], [/conjuring|annabelle|\bma so\b|insidious|valak|tee yod|quy nhap trang/, ['kinh di']], [/avenger|marvel|fast|john wick|mission|transformers/, ['hanh dong']], [/jaws|the meg|ham ca map/, ['sinh ton']], [/lat mat|taken|bo gia/, ['tam ly']], [/minion|zootopia|despicable|toy story|frozen/, ['hoat hinh', 'phieu luu']]];
  const GENRE = [['kinh di', /kinh di|\bma\b(?! \w*\d)|rung (ron|minh)|ghe (ghe|ron)|so (hai|hung)|dang so|kinh kinh|mau me|bao luc|giet choc/], ['hai', /\bhai (huoc|kich)|phim hai\b|\bvui\b|\bcuoi\b|hai huoc/], ['hoat hinh', /hoat hinh|anime|cartoon/], ['tinh cam', /tinh cam|lang man|ngon tinh/], ['hanh dong', /hanh dong|danh nhau|gay can/], ['trinh tham', /trinh tham|pha an/], ['tam ly', /tam ly/], ['the thao', /bong da|the thao/], ['gia tuong', /gia tuong|vien tuong/]];

  function read(text, ctx, base) {
    const movies = ctx.movies || [], cinemas = ctx.cinemas || [], n = accent(text) ? NLU.fold(text).replace(/\bsang\b/g, 'qua') : NLU.fold(text), s = NLU.plain(n), p = NLU.parse(text, ctx), b = base || {}, page = ctx.page || {};
    const u = { text, n, s, p, movies: allMovies(n, movies).map(m => m.key), cinemas: allCinemas(n, cinemas), city: p.cinema ? '' : p.city || '' };
    const free = n.split(' ').join(' ').replace(/\b(hom nay|ngay mai|mai|toix? nay)( (voix|va|cung) (hom nay|ngay mai|mai))? (deu |cung )?ban\b/g, ' ');   // "hôm nay với mai đều bận": không phải ngày xem
    u.dates = allDates(free, ctx.today);
    const isToday = !u.dates.length || u.dates[0].date === ctx.today;
    u.win = readWindow(n, ctx, isToday);
    u.age = readAge(s); u.ageSaid = /\d tuoi|lop \d|len \d/.test(s);
    u.count = p.count || 0; u.seatType = p.seatType || ''; u.combos = p.combos || null; u.noCombo = p.noCombo; u.position = p.position || '';
    if (/\bghe thuong\b|\bve thuong\b/.test(s) && !/\bvip\b|\bghe doi\b/.test(s)) u.seatType = 'standard';
    u.money = money(s);
    u.noBook = /\b(chua|dung|khoan|khong)( can| phai)? (dat|mua|huy)\b(?! duoc)|\bchu chua (mua|dat)|\b(chi|moi) (hoi|xem|tinh)\b|\b(tinh giup|tinh ho|tinh thu)\b/.test(s);
    u.book = !u.noBook && /\b(dat|mua|book|chot|lay)\b/.test(s) && !/\bda (dat|mua)\b/.test(s);
    u.now = u.book && /\b(dat|chot|lam|mua|lay) (luon|ngay)\b|\broi (dat|chot)\b|\bdat luon\b/.test(s);
    u.prefer = /\bre (nhat|hon)\b|\btiet kiem\b/.test(s) ? 'cheap' : /\b(muon|tre|cuoi cung) nhat\b|\bsuat cuoi\b/.test(s) ? 'late' : /\b(som nhat|gan nhat|suat dau|dau tien)\b/.test(s) ? 'early' : '';
    const dur = /\b(duoi|chua (?:toi|den)|khong qua|ngan hon|it hon|toi da|trong vong) (\d+|mot|hai|ba) (phut|tieng)( ruoi)?/.exec(s), long = /\b(tren|hon|dai hon|it nhat) (\d+|mot|hai|ba) (phut|tieng)( ruoi)?/.exec(s), len = (m) => num(m[2]) * (m[3] === 'tieng' ? 60 : 1) + (m[4] ? 30 : 0);
    if (dur) u.maxMin = len(dur); else if (long) u.minMin = len(long);
    // Ý còn thiếu lấy từ phần đang nói dở hoặc trang đang xem
    const here = page.movie || b.movie || '';
    if (!u.movies.length && /\b(phim|bo) (nay|do|ay)\b/.test(s)) u.movies = [here || (ctx.memMovie || '')].filter(Boolean);
    u.base = b;
    return u;
  }

  // ---------------------------------------------------------------- Gọi công cụ
  class Stop { constructor(r) { this.r = r; } }
  function* tool(name, args, say) {
    let r = yield { name, args: args || {}, say };
    if (!r.ok && r.code === 'busy') r = yield { name, args: args || {}, wait: 2000 };   // máy chủ bận: thử lại một lần
    if (!r.ok && r.code === 'need_login') throw new Stop({ login: true });
    return r;
  }
  function* must(name, args, say) { const r = yield* tool(name, args, say); if (!r.ok) throw new Stop({ fail: r }); return r.data; }
  const pack = (r) => { const slim = (l) => l && l.map(({ id, movie_key, movie, cinema_id, cinema, date, time, end_time, format, seats_free, price }) => ({ id, movie_key, movie, cinema_id, cinema, date, time, end_time, format, seats_free, price })); return r.data && r.data.showtimes ? { ...r, data: { ...r.data, showtimes: slim(r.data.showtimes), alternatives: slim(r.data.alternatives) } } : r; };

  // Lấy suất theo điều kiện, lọc thêm những điều công cụ không lọc được (giờ hết phim, giờ cần tránh)
  const okShow = (x, w) => (!w.from || x.time >= w.from) && (!w.to || x.time <= w.to) && (!w.endBy || (x.end_time && x.end_time <= w.endBy && x.end_time > x.time)) && !(w.avoid || []).some(a => x.time >= a.from && x.time <= a.to);
  function* shows(o) {
    const a = { date: o.date, days: o.days || 1 };
    if (o.movie) a.movie_key = o.movie;
    if (o.cinema) a.cinema_id = o.cinema; else if (o.city) a.city = o.city;
    if (o.from) a.from_time = o.from;
    if (o.to || o.endBy) a.to_time = o.to && o.endBy ? (o.to < o.endBy ? o.to : o.endBy) : o.to || o.endBy;
    if (o.near) a.near_time = o.near;
    if (o.count) a.min_seats = Math.min(8, o.count);
    const d = yield* must('find_showtimes', a), good = (d.showtimes || []).filter(x => okShow(x, o));
    return { list: good, alt: (d.showtimes || []).length ? d.showtimes : d.alternatives || [], relaxed: d.relaxed || '' };
  }
  const price = (x, type) => (x.price || {})[type || 'standard'] || 0;
  // Tiền n chỗ: ghế đôi tính theo đôi
  const seatCost = (x, n, type) => (type === 'sweetbox' ? Math.ceil(n / 2) : n) * price(x, type);

  // ================================================================ Các kế hoạch
  function goals(U, K, ctx, P) {
    const { T, vnd, out, chip, name, movieBy, cinemaBy } = K, { s, p } = U, b = U.base;
    const place = (id) => (cinemaBy(id) || {}).name || '', film = (k) => '**' + name(movieBy(k)) + '**';
    const combosOf = () => (ctx.combos || {}), comboSum = (c) => Object.entries(c || {}).reduce((t, [k, n]) => t + ((combosOf()[k] || {}).price || 0) * n, 0);
    const movie = U.movies[0] || b.movie || '', cinema = U.cinemas[0] || (U.city ? '' : b.cinema || (b.city ? '' : ctx.cinema || '')), city = U.city || (U.cinemas[0] ? '' : b.city || '');
    const W = U.win, near = (W.hours[0] && !/^(sau|tux|tu|hon|qua|truoc|den)$/.test(W.hours[0].pre) && W.hours[0].v) || '';
    const bt = b.time || {}, day0 = U.dates[0] || (b.date ? { date: b.date, days: b.days || 1 } : null), partOf = (x) => (x && PART[x]) || [];
    const range = (() => {
      const r = { avoid: W.avoid, endBy: W.endBy, from: W.from, to: '' }, h = W.hours[0];
      if (h && /^(sau|tux|tu|hon|qua)$/.test(h.pre) && !r.from) r.from = h.v;
      if (h && /^(truoc|den)$/.test(h.pre)) r.to = h.v;
      if (W.hours[1] && r.from === h.v && /^(den|toi)$/.test(W.hours[1].pre)) r.to = W.hours[1].v;
      if (!near && !r.from && !r.to && W.part && W.part !== 'khuya') { r.from = partOf(W.part)[0]; r.to = r.endBy ? '' : partOf(W.part)[1]; } else if (!near && !r.from && !r.to && W.part === 'khuya' && !W.avoid.length) r.from = '21:30';
      if (!near && !r.from && !r.to && !W.part && !W.endBy && !W.hours.length && !U.dates.length) { r.from = bt.from || ''; r.to = bt.to || ''; }
      return r;
    })();
    const when = (x) => `${x.time} ${K.dayName(x.date)}`, line = (x) => `**${x.time}** ${K.dayName(x.date)}, ${x.cinema}`;

    // ------------------------------------------------ Đặt suất đã chọn: giao cho luồng đặt vé (ghế, bắp nước, đăng nhập, thẻ xác nhận)
    function frameOf(x, o) {
      const f = { movie: x.movie_key, cinema: x.cinema_id, city: '', date: x.date, days: 1, show: x, count: o.count || 0 };
      if (o.seatType) f.seatType = o.seatType;
      if (o.position) f.position = o.position;
      if (o.voucher) f.voucher = o.voucher;
      if (o.combos) { f.combos = o.combos; f.comboDone = true; } else if (o.noCombo) { f.combos = {}; f.comboDone = true; }
      if (o.want) { f.want = o.want; f.count = 0; }
      return f;
    }
    const wants = () => ({ count: U.count || b.count || 0, seatType: U.seatType || b.seatType, position: U.position || b.position || K.mem.pos || '', combos: U.combos || (b.comboDone && Object.keys(b.combos || {}).length ? b.combos : null), noCombo: U.noCombo || b.comboDone, voucher: U.voucher || p.voucher || b.voucher || K.mem.voucher || '', want: p.seats });
    function order(x, lead, o) { K.mem.frame = frameOf(x, { ...wants(), ...(o || {}) }); K.mem.movie = x.movie_key; K.mem.ask = ''; K.mem.options = []; K.mem.voucher = ''; return K.advance(lead); }
    // Đưa danh sách suất để khách chọn, vẫn nhớ để nói tiếp
    function present(l, lead, one) {
      const x = l[0], w = wants();
      K.mem.frame = { movie: l.every(y => y.movie_key === x.movie_key) ? x.movie_key : '', cinema: l.every(y => y.cinema_id === x.cinema_id) ? x.cinema_id : '', city: '', any: true, date: x.date, days: 1, count: w.count, seatType: w.seatType, position: w.position, ...(U.noCombo ? { combos: {}, comboDone: true } : U.combos ? { combos: U.combos, comboDone: true } : {}), ...(w.voucher ? { voucher: w.voucher } : {}) };
      K.mem.options = l.slice(0, 6); K.mem.ask = 'show'; if (K.mem.frame.movie) K.mem.movie = K.mem.frame.movie;
      return out(lead, { cards: [{ type: 'shows', items: K.mem.options }], chips: [chip(one ? T('Lấy suất này', 'Take this one') : T('Chọn giúp mình', 'Pick one for me')), chip(T('Đổi rạp', 'Change cinema'))] });
    }
    const wantBook = U.book && !!(U.count || b.count || p.seats);
    const done = (x, l, lead) => (U.book ? order(x, lead) : present(l || [x], lead, !l || l.length === 1));
    const none = (alt, lead) => { const l = alt.slice(0, 6); return l.length ? present(l, lead + ' ' + T('Gần nhất có:', 'The closest are:')) : out(lead, { cards: K.movieCards(K.moviePool({})) }); };
    const askPlace = () => { K.mem.frame = { movie, date: day0 ? day0.date : '', days: 1, count: U.count, seatType: U.seatType, ...(range.from || range.to ? { time: { from: range.from || undefined, to: range.to || undefined } } : near ? { time: { near, exact: true } } : {}), ...(U.noCombo ? { combos: {}, comboDone: true } : U.combos ? { combos: U.combos, comboDone: true } : {}) }; K.mem.goal = P.full || P.text; return K.advance(''); };
    const say = (t, x) => out(t, x || { chips: K.back() });
    const dayOf = (d) => (d || { date: ctx.today }).date;
    // Mọi rạp phải xét khi khách chưa chốt rạp
    const places = () => (U.cinemas.length ? U.cinemas : cinema ? [cinema] : (ctx.cinemas || []).filter(c => !city || c.city === city).map(c => c.id).slice(0, 9));
    const steps = (l) => l.map(x => '• ' + x).join('\n');

    // ------------------------------------------------ Đơn hàng
    const mineRe = /\b(cua (minh|toi|em|anh|chi)|gan (nhat|day)|sap toi|da (dat|mua)|chua (tra|thanh toan)|dang no)\b/;
    const isMovie = (o, k) => { const m = movieBy(k); return !!m && [m.title, m.shortTitle].map(NLU.plainOf).includes(NLU.plainOf(o.movie)); };
    const nowMs = Date.parse(ctx.today + 'T00:00:00+07:00') + (ctx.nowMin || 0) * 60e3;
    const canCancel = (o) => o.status === 'PENDING' || (o.has_ticket && o.cancel_until && Date.parse(o.cancel_until) > nowMs);
    const unpaidAsked = /\b(chua|chua duoc) (tra|thanh toan|chuyen|dong)|\bdang (no|cho)\b|\bcon no\b/.test(s);
    function* orders() { const d = yield* must('my_orders'); return d.orders || []; }
    const mine = (l) => { let r = U.movies.length ? l.filter(o => U.movies.some(k => isMovie(o, k))) : l; if (p.code) r = l.filter(o => o.code === p.code); return r; };
    const noOrder = () => say(U.movies.length ? T(`Tài khoản của bạn không có đơn ${film(U.movies[0])}.`, `You have no order for ${film(U.movies[0])}.`) : T('Tài khoản của bạn chưa có đơn nào.', 'You have no orders yet.'), { chips: [chip(T('Đơn của mình', 'My orders'))] });
    const seeOrder = (o, t, x) => { K.mem.order = o.code; K.mem.ask = ''; return out(t, { chips: K.orderChips(o).slice(0, 3), ...(x || {}) }); };
    const refundLine = (o) => (!o.has_ticket ? T(`Đơn **${o.code}** chưa trả tiền nên hủy không có tiền hoàn.`, `Order **${o.code}** is unpaid, so there is nothing to refund.`) : canCancel(o) ? T(`Vé **${o.movie}** (${o.show}) còn hủy được, bạn được hoàn **${vnd(o.paid_amount || o.total)}**. Nếu đơn có tích hoặc dùng điểm, thẻ xác nhận ghi số tiền cuối cùng.`, `Your **${o.movie}** ticket (${o.show}) can still be cancelled for a refund of **${vnd(o.paid_amount || o.total)}**. The confirmation card shows the final amount if points are involved.`) : T(`Vé **${o.movie}** (${o.show}) quá hạn hủy: chỉ hủy được trước giờ chiếu ít nhất 45 phút.`, `It is too late to cancel **${o.movie}** (${o.show}): cancellations close 45 minutes before the show.`));
    const doneCancel = (o) => (o.refunds && o.refunds.length ? T(`Đã hủy vé đơn **${o.code}**, tiền hoàn ${vnd(o.refunds[o.refunds.length - 1].amount)}.`, `Order **${o.code}** is cancelled, refund ${vnd(o.refunds[o.refunds.length - 1].amount)}.`) : T(`Đã hủy đơn **${o.code}** và nhả ghế.`, `Order **${o.code}** is cancelled and its seats released.`));
    function* act(what, o) {   // một việc trên một đơn, trả câu báo kết quả
      if (what === 'cancel') { const r = yield* tool('cancel_order', { code: o.code }); return r.ok ? { t: doneCancel(r.data) } : { bad: true, t: r.declined ? T(`Mình dừng lại, đơn **${o.code}** vẫn còn nguyên.`, `Stopped. Order **${o.code}** is unchanged.`) : r.error }; }
      if (what === 'resend') { if (!o.has_ticket) return { bad: true, t: T(`Đơn **${o.code}** (${o.movie}) chưa thanh toán nên chưa có vé để gửi.`, `Order **${o.code}** (${o.movie}) is unpaid, so there is no ticket to send.`) }; const r = yield* tool('resend_ticket', { code: o.code }); return r.ok ? { t: T(`Mình đã gửi lại vé **${o.movie}** tới ${r.data.email || 'email của bạn'}.`, `I resent the **${o.movie}** ticket to ${r.data.email || 'your email'}.`) } : { bad: true, t: r.declined ? T('Mình chưa gửi vé.', 'The ticket was not sent.') : r.error }; }
      if (what === 'ticket') { if (!o.has_ticket) return { bad: true, t: T(`Đơn **${o.code}** chưa có vé.`, `Order **${o.code}** has no ticket yet.`) }; yield* must('open_page', { page: 'ticket', id: o.code }); return { t: T('Vé của bạn đang mở trên trang.', 'Your ticket is open on the page.') }; }
      yield* must('open_page', { page: 'payment', id: o.code }); return { t: T(`Bạn quét mã trên trang này để chuyển **${vnd(o.remaining_amount || o.total)}** cho đơn **${o.code}**, giữ nguyên nội dung chuyển khoản.`, `Scan the code on this page to pay **${vnd(o.remaining_amount || o.total)}** for order **${o.code}**; keep the transfer message as is.`) };
    }
    const ACT = [['cancel', /\bhuy\b|\bbo (don|ve)\b/], ['resend', /\bgui (lai )?(ve|email|mail|qua)|\bgui lai\b/], ['ticket', /\bmo (lai )?ve\b|\bxem ve\b/], ['payment', /\b(mo|quet|toi) .{0,12}(quet|ma|thanh toan)|\btra (tien|luon)\b|\bthanh toan luon\b/]];
    const actOf = (t) => (ACT.find(([, re]) => re.test(t)) || [''])[0];

    const G = {
      // "đơn gần nhất trả tiền chưa, chưa thì hủy, rồi thì gửi lại vé"
      *ifPaid() {
        const l = mine((yield* orders()).filter(o => U.movies.length || p.code || !['CANCELLED', 'EXPIRED', 'REFUNDED'].includes(o.status))), o = l[0];
        if (!o) return noOrder();
        const paid = o.has_ticket || o.status === 'CONFIRMED', todo = paid ? P.a.paid : P.a.unpaid, state = paid ? T(`Đơn **${o.code}** (${o.movie}) đã thanh toán.`, `Order **${o.code}** (${o.movie}) is paid.`) : T(`Đơn **${o.code}** (${o.movie}) chưa thanh toán.`, `Order **${o.code}** (${o.movie}) is unpaid.`);
        if (!todo) return seeOrder(o, state + ' ' + T('Mình để nguyên, không làm gì thêm.', 'I left it as is.'));
        const r = yield* act(todo, o);
        return seeOrder({ ...o, ...(todo === 'cancel' && !r.bad ? { status: 'CANCELLED', has_ticket: false } : {}) }, state + ' ' + r.t);
      },
      *cancelMany() {
        const all = mine(yield* orders()).filter(canCancel), l = all.filter(o => !unpaidAsked || o.status === 'PENDING'), said = [];
        if (!l.length) return say(unpaidAsked ? T('Bạn không có đơn nào chưa trả tiền.', 'You have no unpaid orders.') : T('Bạn không có đơn nào hủy được lúc này.', 'You have no order that can be cancelled now.'));
        for (const o of l.slice(0, 5)) { const r = yield* act('cancel', o); said.push(r.t); if (r.bad) break; }
        const kept = unpaidAsked ? all.filter(o => o.has_ticket) : [];
        return say(said.join('\n') + (kept.length ? '\n' + T(`Đơn đã trả tiền giữ nguyên: ${kept.map(o => '**' + o.code + '**').join(', ')}.`, `Paid orders kept: ${kept.map(o => '**' + o.code + '**').join(', ')}.`) : ''));
      },
      *twoActs() {   // gửi lại vé rồi mở vé
        const l = mine(yield* orders()), o = l.find(x => x.has_ticket) || l[0], said = [];
        if (!o) return noOrder();
        for (const a of P.a.acts) { const r = yield* act(a, o); said.push(r.t); if (r.bad) break; }
        return seeOrder(o, said.join(' '));
      },
      *payIt() {
        const o = mine(yield* orders()).find(x => x.status === 'PENDING');
        if (!o) return say(T('Bạn không có đơn nào đang chờ trả tiền.', 'You have no order waiting for payment.'), { chips: [chip(T('Đơn của mình', 'My orders'))] });
        const r = yield* act('payment', o);
        return seeOrder(o, (P.a.forMe ? T('Mình không chuyển tiền thay bạn được, bạn tự trả giúp mình nhé. ', 'I cannot pay for you, so please do this step yourself. ') : '') + K.orderLine(o) + '. ' + r.t);
      },
      *refundAsk() {
        const l = mine(yield* orders()), o = l.find(canCancel) || l.find(x => x.has_ticket) || l[0];
        if (!o) return noOrder();
        if (!P.a.go || !canCancel(o)) return seeOrder(o, refundLine(o) + (canCancel(o) ? ' ' + T('Mình chưa hủy gì cả.', 'Nothing has been cancelled.') : ''));
        const r = yield* tool('cancel_order', { code: o.code }, refundLine(o));
        return r.ok ? say(doneCancel(r.data)) : seeOrder(o, r.declined ? T('Mình dừng lại, vé vẫn còn nguyên.', 'Stopped. Your ticket is unchanged.') : r.error);
      },
      *cancelOne() {   // hủy theo tên phim, khách không đồng ý thì thôi
        const l = mine(yield* orders()).filter(canCancel);
        if (!l.length) return say(T(`Bạn không có đơn ${film(U.movies[0])} nào hủy được lúc này. Vé chỉ hủy được trước giờ chiếu ít nhất 45 phút.`, `You have no ${film(U.movies[0])} order that can be cancelled now. Tickets can be cancelled up to 45 minutes before the show.`), { chips: [chip(T('Đơn của mình', 'My orders'))] });
        if (l.length > 1) { K.mem.ask = 'order'; K.mem.then = 'cancel'; K.mem.options = l.map(o => ({ code: o.code })); return out(T('Bạn chọn đơn nào?', 'Which order?') + '\n' + steps(l.map(K.orderLine)), { chips: l.slice(0, 5).map(o => chip(o.code)) }); }
        return seeOrder({ ...l[0], has_ticket: false, status: '' }, (yield* act('cancel', l[0])).t);
      },
      *paidNoTicket() {
        const l = mine(yield* orders()), o = l.find(x => !x.has_ticket) || l[0];
        if (!o) return noOrder();
        if (o.has_ticket) return seeOrder(o, T(`Đơn **${o.code}** đã có vé rồi, bạn mở xem ngay được.`, `Order **${o.code}** already has its ticket.`));
        const r = yield* tool('report_payment', { code: o.code });
        return r.ok ? say(r.data.message + (r.data.ticket_code ? ' ' + T(`Mã phiếu **${r.data.ticket_code}**.`, `Request **${r.data.ticket_code}**.`) : ''), { chips: [chip(T('Xem đơn', 'View order'), T('Kiểm tra đơn ', 'check order ') + o.code)] }) : seeOrder(o, r.declined ? T('Mình chưa gửi báo cáo nào.', 'Nothing was reported.') : r.error);
      },
      *aboutOrders() {
        const list = yield* orders(), live = mine(list).filter(o => !['CANCELLED', 'EXPIRED', 'REFUNDED', 'FAILED'].includes(o.status)), byShow = live.filter(o => o.show_at).sort((x, y) => (x.show_at < y.show_at ? -1 : 1));
        if (!live.length) return noOrder();
        if (P.a.ask === 'sum') { const l = unpaidAsked ? live.filter(o => o.status === 'PENDING') : live, t = l.reduce((x, o) => x + (o.total || 0), 0); return say(T(`${l.length} đơn ${unpaidAsked ? 'chưa trả' : 'còn hiệu lực'} của bạn cộng lại **${vnd(t)}**:`, `Your ${l.length} ${unpaidAsked ? 'unpaid' : 'active'} orders add up to **${vnd(t)}**:`) + '\n' + steps(l.map(o => K.orderLine(o) + ', ' + vnd(o.total)))); }
        if (P.a.ask === 'unpaid') { const l = live.filter(o => o.status === 'PENDING'); return l.length ? seeOrder(l[0], T(`Bạn có ${l.length} đơn chưa trả tiền:`, `You have ${l.length} unpaid order${l.length > 1 ? 's' : ''}:`) + '\n' + steps(l.map(o => K.orderLine(o) + ', ' + vnd(o.remaining_amount || o.total)))) : say(T('Bạn không có đơn nào chưa trả tiền.', 'You have no unpaid orders.')); }
        const up = byShow.filter(o => Date.parse(o.show_at) > nowMs), l = up.length ? up : byShow, o = l[0] || live[0];
        if (P.a.ask === 'first') { const x = P.a.last ? l[l.length - 1] : o; return seeOrder(x, T(`Đơn **${x.code}**, phim **${x.movie}**, chiếu ${P.a.last ? 'sau' : 'trước'}: ${x.show}.`, `Order **${x.code}**, **${x.movie}**, is ${P.a.last ? 'last' : 'first'}: ${x.show}.`) + (l.length > 1 ? '\n' + steps(l.filter(y => y !== x).map(K.orderLine)) : '')); }
        const lead = T(`**${o.movie}**, suất **${o.show}** ở **${o.cinema}**, ghế **${o.seats}**.`, `**${o.movie}**, **${o.show}** at **${o.cinema}**, seats **${o.seats}**.`);
        return seeOrder(o, lead + ' ' + (o.has_ticket ? T('Vé đã sẵn sàng.', 'Your ticket is ready.') : T('Đơn này chưa trả tiền.', 'This order is unpaid.')) + (l.length > 1 ? ' ' + T(`Bạn còn ${l.length - 1} đơn khác.`, `You have ${l.length - 1} more.`) : ''));
      },
      *codeElse() {
        const r = yield* tool('order_status', { code: p.code });
        if (r.ok) return K.onStatus(r.data);
        const l = yield* orders();
        return l.length ? seeOrder(l[0], T(`Không có đơn **${p.code}**. Đơn gần nhất của bạn: `, `There is no order **${p.code}**. Your latest: `) + K.orderLine(l[0]) + '.') : noOrder();
      },
      *cancelsLeft() {
        const d = yield* must('member_points'), left = d.cancels_left == null ? d.cancels : d.cancels_left;
        return say(d.cancels_left == null ? T(`Hạng **${d.tier}** được tự hủy vé ${d.cancels} lần mỗi tháng.`, `Tier **${d.tier}** allows ${d.cancels} self-cancellations a month.`) : T(`Tháng này bạn còn **${left} lượt** hủy vé (hạng ${d.tier}, tối đa ${d.cancels} lượt mỗi tháng).`, `You have **${left}** cancellations left this month (tier ${d.tier}, up to ${d.cancels} a month).`));
      },
      // Đổi vé = tìm suất mới trước, có rồi mới hủy vé cũ, sau đó đặt suất mới
      *exchange() {
        const list = yield* orders(), l = (U.movies.length > 1 || P.a.keepMovie ? mine(list) : U.movies.length && list.some(o => isMovie(o, U.movies[0])) ? mine(list) : list).filter(o => o.movie && canCancel(o)), o = l[0];
        if (!o) return say(T('Bạn không có vé nào đổi được lúc này. Vé chỉ hủy được trước giờ chiếu ít nhất 45 phút.', 'You have no ticket that can be changed now. Tickets can be cancelled up to 45 minutes before the show.'), { chips: [chip(T('Đơn của mình', 'My orders'))] });
        const old = new Date(Date.parse(o.show_at) + 7 * 36e5).toISOString(), oldDate = old.slice(0, 10), oldTime = old.slice(11, 16), cn = (ctx.cinemas || []).find(c => c.name === o.cinema);
        const mv = (U.movies.find(k => !isMovie(o, k))) || ((ctx.movies || []).find(m => isMovie(o, m.key)) || {}).key, n = U.count || K.seatCount(o.seats) || 1;
        const sameTime = /\bcung (khung )?(gio|suat)\b|\bgiu nguyen (gio|suat)\b/.test(s), date = U.dates[0] ? U.dates[0].date : oldDate, w = { avoid: W.avoid, endBy: W.endBy, from: range.from, to: range.to }, lateMin = /\bmuon hon\b|\btre hon\b/.test(s), early = /\bsom hon\b/.test(s);
        if (lateMin) w.from = toTime(toMin(oldTime) + 1); if (early) w.to = toTime(toMin(oldTime) - 1);
        const at = near || (sameTime || (!lateMin && !early && !w.from && !w.to) ? oldTime : ''), f = yield* shows({ movie: mv, cinema: U.cinemas[0] || (city && !U.cinemas.length && U.city ? '' : cn && cn.id), city: U.city, date, count: n, near: at, ...w });
        const cand = f.list.filter(x => x.id !== undefined && !(x.date === oldDate && x.time === oldTime && x.cinema === o.cinema)), x = (sameTime ? cand.filter(y => y.time === oldTime) : cand)[0];
        if (!x) return none(cand.length ? cand : f.alt.filter(y => y.seats_free >= n), T(`${K.Cap(K.dayName(date))} không còn suất ${film(mv)} đúng ý, nên mình chưa hủy vé cũ.`, `There is no matching ${film(mv)} showtime ${K.dayName(date)}, so I kept your old ticket.`));
        const c = yield* tool('cancel_order', { code: o.code }, T(`Có suất ${line(x)}, còn ${x.seats_free} ghế. Vé đã xuất không đổi thẳng được nên mình hủy vé cũ rồi đặt suất này.`, `${line(x)} is available with ${x.seats_free} seats left. Issued tickets cannot be moved, so I will cancel the old one and book this showtime.`));
        if (!c.ok) return seeOrder(o, c.declined ? T('Mình dừng lại, vé cũ vẫn còn nguyên.', 'Stopped. Your old ticket is unchanged.') : c.error);
        return order(x, doneCancel(c.data), { count: n, noCombo: !U.combos });   // đổi vé: chỉ lấy lại ghế, khách nói thì mới thêm món
      },

      // ------------------------------------------------ Nhiều việc nhỏ trong một câu
      *tasks() {
        const said = [], chips = [];
        for (const t of P.a.list) {
          if (t.k === 'points') { const d = yield* must('member_points'); said.push(T(`Bạn có **${K.dots(d.balance)} điểm** (bằng ${vnd(d.value)}), hạng **${d.tier}**.`, `You have **${K.dots(d.balance)} points** (worth ${vnd(d.value)}), tier **${d.tier}**.`)); }
          if (t.k === 'unpaid' || t.k === 'orders') { const l = (yield* orders()), x = t.k === 'unpaid' ? l.filter(o => o.status === 'PENDING') : l; said.push(x.length ? (t.k === 'unpaid' ? T('Đơn chưa trả tiền: ', 'Unpaid: ') : T('Đơn gần nhất: ', 'Latest orders: ')) + x.slice(0, 3).map(K.orderLine).join('; ') + '.' : t.k === 'unpaid' ? T('Không có đơn nào chưa trả tiền.', 'No unpaid orders.') : T('Bạn chưa có đơn nào.', 'No orders yet.')); if (x[0]) chips.push(...K.orderChips(x[0]).slice(0, 2)); }
          if (t.k === 'support') { const d = yield* must('my_support_tickets'); said.push(d.tickets.length ? T('Phiếu hỗ trợ: ', 'Support: ') + d.tickets.slice(0, 3).map(x => `**${x.code}** ${x.about}, ${x.status}${x.last_reply ? ' (' + x.last_reply + ')' : ''}`).join('; ') + '.' : T('Bạn chưa có phiếu hỗ trợ nào.', 'No support requests.')); }
          if (t.k === 'favorite') { yield* must('favorite_movie', { movie_key: t.m, on: t.on }); said.push(t.on ? T(`Đã lưu ${film(t.m)} vào phim yêu thích.`, `Saved ${film(t.m)} to favorites.`) : T(`Đã bỏ ${film(t.m)} khỏi phim yêu thích.`, `Removed ${film(t.m)} from favorites.`)); }
          if (t.k === 'remind') { yield* must('remind_movie', { movie_key: t.m, on: t.on }); said.push(t.on ? T(`Có suất ${film(t.m)} mới thì bạn nhận email.`, `You will get an email when ${film(t.m)} has new showtimes.`) : T(`Đã tắt báo suất ${film(t.m)}.`, `Alerts for ${film(t.m)} are off.`)); }
          if (t.k === 'cinema') { yield* must('set_cinema', { cinema_id: t.c }); said.push(T(`Đã nhớ rạp **${place(t.c)}**.`, `Saved **${place(t.c)}** as your cinema.`)); }
          if (t.k === 'offers') { const d = yield* must('list_offers'); said.push(d.posts.length ? T('Ưu đãi: ', 'Offers: ') + d.posts.slice(0, 3).map(x => `**${x.title}**`).join('; ') + '.' : T('Hiện chưa có ưu đãi nào.', 'No offers right now.')); }
          if (t.k === 'open') { yield* must('open_page', { page: t.page }); said.push(T('Trang bạn cần đang mở.', 'The page you asked for is open.')); }
          if (['cancel', 'resend', 'ticket', 'payment'].includes(t.k)) {
            const l = (yield* orders()).filter(o => (!t.m || isMovie(o, t.m)) && (t.k !== 'cancel' || canCancel(o)) && (!t.unpaid || o.status === 'PENDING') && (t.k !== 'payment' || o.status === 'PENDING')), o = l[0];
            if (!o) { said.push(T('Không thấy đơn nào hợp với yêu cầu này.', 'I found no matching order.')); if (t.k === 'cancel') return say(said.join('\n')); continue; }
            if (t.k === 'cancel' && l.length > 1 && !t.unpaid) return say(said.concat(T('Bạn có nhiều đơn hủy được, bạn nói rõ đơn nào nhé:', 'Several orders can be cancelled. Which one?')).join('\n') + '\n' + steps(l.map(K.orderLine)), { chips: l.slice(0, 4).map(x => chip(x.code, T('hủy đơn ', 'cancel order ') + x.code)) });
            const r = yield* act(t.k, o); said.push(r.t); if (r.bad && t.k === 'cancel') return say(said.join('\n'));
          }
        }
        if (P.a.rest) return K.again(P.a.rest, said.join('\n'), P.a.frame);
        return say(said.join('\n'), { chips: chips.slice(0, 3) });
      },

      *versus() {
        const l = U.movies.map(movieBy).filter(Boolean);
        K.mem.ask = 'movie'; K.mem.frame = K.mem.frame || {}; K.mem.options = l.map(m => ({ key: m.key }));
        return out(T('Hay hay không tùy gu của bạn nên mình không chấm thay, mình nêu điểm khác nhau để bạn chọn:', 'Taste is personal, so here is how they differ:') + '\n' + steps(l.map(m => `**${name(m)}**: ${m.genre}, ${runtime(m)} ${T('phút', 'min')}, ${m.age}${m.synopsis ? '. ' + String(m.synopsis).split(/(?<=[.!?])\s/)[0] : ''}`)), { cards: K.movieCards(l) });
      },
      *howMany() {
        const d = yield* must('ticket_prices'), l = (d.rules || []).map(r => r.price_standard).filter(Boolean), lo = Math.min(...l), hi = Math.max(...l), n = (v) => Math.floor(U.money[0] / v);
        if (!l.length) return null;
        if (U.count) {   // "200k đi 2 người ăn bắp nữa được không"
          const low = lo * U.count, top = hi * U.count, left = U.money[0] - top, c = Object.values(ctx.combos || {}).filter(x => x.price <= left).sort((x, y) => y.price - x.price)[0];
          const t = low === top ? vnd(low) : vnd(low) + T(' đến ', ' to ') + vnd(top);
          return say(U.money[0] < low ? T(`Chưa đủ: ${U.count} vé thường từ ${vnd(low)}.`, `Not enough: ${U.count} standard tickets start at ${vnd(low)}.`) : left < 0 ? T(`Tùy ngày: ${U.count} vé thường ${t}. Bạn chọn ngày giá thấp thì đủ tiền vé.`, `It depends on the day: ${U.count} standard tickets cost ${t}.`) : T(`Đủ. ${U.count} vé thường ${t}, còn ít nhất ${vnd(left)}`, `Yes. ${U.count} standard tickets cost ${t}, leaving at least ${vnd(left)}`) + (c ? T(`, thêm được **${c.name}** ${vnd(c.price)}.`, `, enough for **${c.name}** at ${vnd(c.price)}.`) : T(', chưa đủ mua thêm combo.', ', not enough for a combo.')), { chips: [chip(T('Đặt vé', 'Book tickets'))] });
        }
        return say(T(`Vé thường từ ${vnd(lo)} đến ${vnd(hi)}, nên ${vnd(U.money[0])} mua được ${n(hi) === n(lo) ? n(lo) : 'từ ' + n(hi) + ' đến ' + n(lo)} vé, tùy ngày và giờ chiếu. Chưa tính bắp nước.`, `Standard tickets cost ${vnd(lo)} to ${vnd(hi)}, so ${vnd(U.money[0])} buys ${n(hi) === n(lo) ? n(lo) : n(hi) + ' to ' + n(lo)} tickets, before snacks.`), { chips: [chip(T('Đặt vé', 'Book tickets'))] });
      },

      // ------------------------------------------------ Mã giảm giá: thử lần lượt
      *vouchers() {
        let codes = P.a.codes;
        const said = [];
        if (!codes.length) { const d = yield* must('list_offers'), post = d.posts.find(x => /sinh vien|hoc sinh|hssv/.test(NLU.plainOf(x.title + ' ' + x.summary))); codes = post ? (String(post.title + ' ' + post.summary).match(/\b[A-Z][A-Z0-9]{3,19}\b/g) || []).filter(c => /\d/.test(c)) : []; if (!codes.length) return say(T('Mình không thấy mã giảm giá cho học sinh, sinh viên lúc này. Vé HSSV có giá riêng, bạn chọn loại vé ở quầy hoặc bước đặt vé.', 'I found no student code right now.'), { chips: [chip(T('Xem ưu đãi', 'See offers'), T('có khuyến mãi gì không', 'offers'))] }); said.push(T(`Mã cho học sinh, sinh viên là **${codes[0]}** (cần thẻ khi soát vé).`, `The student code is **${codes[0]}** (bring your card).`)); }
        if (P.a.all) { for (const c of codes) { const r = yield* tool('check_voucher', { code: c }); said.push(r.ok ? T(`**${c}** dùng được${r.data.label ? ': ' + r.data.label : ''}.`, `**${c}** works${r.data.label ? ': ' + r.data.label : ''}.`) : T(`**${c}** không dùng được.`, `**${c}** does not work.`)); } return say(said.join('\n') + '\n' + T('Mỗi đơn dùng một mã.', 'One code per order.'), { chips: [chip(T('Đặt vé', 'Book tickets'))] }); }
        for (const c of codes) {
          const r = yield* tool('check_voucher', { code: c });
          if (!r.ok) { said.push(T(`Mã **${c}** không dùng được.`, `Code **${c}** does not work.`)); continue; }
          said.push(T(`Mã **${c}** dùng được${r.data.label ? ': ' + r.data.label : ''}.`, `Code **${c}** works${r.data.label ? ': ' + r.data.label : ''}.`));
          K.mem.voucher = c; if (K.mem.frame) K.mem.frame.voucher = c;
          return P.a.rest ? K.again(P.a.rest, said.join(' '), null) : say(said.join(' '), { chips: [chip(T('Đặt vé', 'Book tickets'))] });
        }
        return say(said.join(' ') + ' ' + T('Bạn có mã khác không, hay mình đặt không dùng mã?', 'Do you have another code, or shall I book without one?'), { chips: [chip(T('Xem ưu đãi', 'See offers'), T('có khuyến mãi gì không', 'offers'))] });
      },

      // ------------------------------------------------ So sánh
      *runtimes() {
        const l = P.a.keys.map(movieBy).filter(runtime).sort((x, y) => runtime(x) - runtime(y)), w = P.a.long ? l[l.length - 1] : l[0];
        if (!w) return null;
        K.mem.movie = w.key;
        return out(T(`**${name(w)}** ${P.a.long ? 'dài' : 'ngắn'} ${l.length > 2 ? 'nhất' : 'hơn'}: ${runtime(w)} phút. `, `**${name(w)}** is ${P.a.long ? 'longer' : 'shorter'}: ${runtime(w)} minutes. `) + l.filter(m => m !== w).map(m => `${name(m)} ${runtime(m)}`).join(', ') + T(' phút.', ' minutes.'), { chips: [chip(T('Đặt vé phim này', 'Book this movie'))].concat(K.back()) });
      },
      *snacks() {
        const C = combosOf(), keys = Object.keys(U.combos || {}), single = (k) => /^(corn|drink|snack$|sausage)/.test(k), box = keys.filter(k => !single(k)), bits = keys.filter(single), nm = (k) => '**' + C[k].name + '**';
        if (P.a.budget) {
          const l = Object.entries(C).filter(([, c]) => c.price <= P.a.budget).sort((x, y) => y[1].price - x[1].price), only = /\bcombo\b/.test(s) ? l.filter(([k]) => !single(k)) : l, r = only.length ? only : l;
          if (!r.length) return say(T(`Với ${vnd(P.a.budget)} chưa mua được món nào.`, `Nothing is available for ${vnd(P.a.budget)}.`));
          return out(/\b(to|lon|nhieu|dat) nhat\b/.test(s) ? T(`Lớn nhất trong ${vnd(P.a.budget)} là **${r[0][1].name}**, ${vnd(r[0][1].price)}. ${r[0][1].desc || ''}`, `The biggest for ${vnd(P.a.budget)} is **${r[0][1].name}**, ${vnd(r[0][1].price)}.`) : T(`Trong ${vnd(P.a.budget)} có:`, `For ${vnd(P.a.budget)}:`) + '\n' + steps(r.slice(0, 7).map(([, c]) => `${c.name}: **${vnd(c.price)}**`)), { chips: r.slice(0, 3).map(([, c]) => chip(c.name, '1 ' + c.name)).concat(K.back()) });
        }
        const A = box.map(k => ({ t: (U.combos[k] > 1 ? U.combos[k] + ' × ' : '') + nm(k), v: C[k].price * U.combos[k] }));
        if (bits.length) A.push({ t: T('mua lẻ ', 'separately: ') + bits.map(k => U.combos[k] + ' ' + C[k].name).join(' + '), v: comboSum(Object.fromEntries(bits.map(k => [k, U.combos[k]]))) });
        A.sort((x, y) => x.v - y.v);
        const d = A[A.length - 1].v - A[0].v;
        return say(d ? T(`${K.Cap(A[0].t)} rẻ hơn ${vnd(d)}: ${vnd(A[0].v)}, còn ${A.slice(1).map(x => x.t + ' ' + vnd(x.v)).join(', ')}.`, `${K.Cap(A[0].t)} is ${vnd(d)} cheaper: ${vnd(A[0].v)} against ${A.slice(1).map(x => x.t + ' ' + vnd(x.v)).join(', ')}.`) : T('Hai lựa chọn bằng tiền nhau: ', 'They cost the same: ') + vnd(A[0].v) + '.');
      },
      *seatGap() {
        const f = yield* shows({ movie, cinema, city, date: dayOf(day0), near, ...(near ? {} : range) }), x = f.list.filter(y => !near || y.time === near)[0] || f.list[0] || f.alt[0];
        if (!x) return none([], T('Mình không tìm thấy suất này.', 'I could not find that showtime.'));
        const N = { standard: T('ghế thường', 'standard'), vip: 'VIP', sweetbox: T('ghế đôi (2 người)', 'couple seat (2 people)') }, l = P.a.types.map(k => ({ k, v: price(x, k) })).sort((c, d) => c.v - d.v);
        return present([x], T(`Suất ${line(x)}: ${l.map(y => N[y.k] + ' **' + vnd(y.v) + '**').join(', ')}, chênh nhau **${vnd(l[l.length - 1].v - l[0].v)}**.`, `${line(x)}: ${l.map(y => N[y.k] + ' **' + vnd(y.v) + '**').join(', ')}, a difference of **${vnd(l[l.length - 1].v - l[0].v)}**.`), true);
      },
      *compare() {
        const by = P.a.by, days = by === 'date' ? (U.dates.length > 1 ? U.dates.map(d => d.date) : Array.from({ length: 7 }, (_, i) => add(dayOf(day0), i))) : [dayOf(day0)], opts = [];
        const at = by === 'part' ? partsIn(U.n) : by === 'time' ? W.hours.map(h => h.v) : [near];
        const cs = by === 'cinema' ? places() : [cinema], ms = by === 'movie' ? U.movies : [movie];
        if (by !== 'cinema' && !cinema && !city) return askPlace();
        for (const m of ms) for (const c of cs) for (const d of days) for (const t of at) {
          const f = yield* shows({ movie: m, cinema: c, city: c ? '' : city, date: d, near: by === 'part' ? '' : t, count: U.count, ...(by === 'part' ? { from: PART[t][0], to: PART[t][1] } : t ? { avoid: W.avoid } : range) }), l = f.list.filter(x => by !== 'time' || x.time === t);
          const x = l.slice().sort((y, z) => price(y, U.seatType) - price(z, U.seatType) || (y.time < z.time ? -1 : 1))[0];
          opts.push({ x, t: by === 'cinema' ? place(c) : by === 'date' ? K.Cap(K.dayName(d)) : by === 'time' ? T('Suất ', 'The ') + t : by === 'part' ? T('Buổi ' + { sang: 'sáng', trua: 'trưa', chieu: 'chiều', toi: 'tối', khuya: 'khuya' }[t], { sang: 'Morning', trua: 'Midday', chieu: 'Afternoon', toi: 'Evening', khuya: 'Late night' }[t]) : name(movieBy(m)) });
        }
        const ok = opts.filter(o => o.x).sort((y, z) => price(y.x, U.seatType) - price(z.x, U.seatType)), w = ok[0];
        if (!w) return none([], T(`Không còn suất${movie ? ' ' + film(movie) : ''} nào để so sánh ${K.dayName(days[0])}.`, `There are no showtimes to compare ${K.dayName(days[0])}.`));
        const v = price(w.x, U.seatType), tie = ok.filter(o => price(o.x, U.seatType) === v), top = ok[ok.length - 1], gap = price(top.x, U.seatType) - v;
        const lead = (ok.length === 1 ? T(`Chỉ **${w.t}** còn suất, vé từ **${vnd(v)}**.`, `Only **${w.t}** has showtimes, from **${vnd(v)}**.`) : !gap ? T(`Giá bằng nhau, vé từ **${vnd(v)}**.`, `They cost the same, from **${vnd(v)}**.`) : T(`**${tie.map(o => o.t).join('**, **')}** rẻ ${ok.length > 2 ? 'nhất' : 'hơn'}: vé từ **${vnd(v)}**, ${ok.length > 2 ? 'chênh tới' : 'rẻ hơn'} ${vnd(gap)}.`, `**${tie.map(o => o.t).join('**, **')}** ${ok.length > 2 ? 'is cheapest' : 'is cheaper'}: from **${vnd(v)}**, a difference of ${vnd(gap)}.`)) + (opts.length > 1 ? '\n' + steps(opts.map(o => o.t + ': ' + (o.x ? T('từ ', 'from ') + vnd(price(o.x, U.seatType)) + ' (' + o.x.time + ')' : T('không còn suất', 'no showtimes')))) : '');
        return wantBook ? order(w.x, lead) : present([w.x], lead, true);
      },
      *cheapest() {
        const days = Math.min(7, P.a.days || (day0 ? day0.days : 7)), from = dayOf(day0), cs = cinema ? [cinema] : places(), found = [];
        if (!cinema && !city) return askPlace();
        const plan = cinema ? Array.from({ length: days }, (_, i) => [cinema, add(from, i)]) : days > 1 ? Array.from({ length: days }, (_, i) => ['', add(from, i)]) : cs.map(c => [c, from]);
        for (const [c, d] of plan.slice(0, 9)) { const f = yield* shows({ movie, cinema: c, city: c ? '' : city, date: d, count: U.count, ...range }); found.push(...f.list); }
        if (!found.length) return none([], T(`Không còn suất ${movie ? film(movie) : ''} nào trong khoảng này.`, 'No showtimes left in that range.'));
        const low = Math.min(...found.map(x => price(x, U.seatType))), l = found.filter(x => price(x, U.seatType) === low);
        if (U.budget && !/moi|mot ve/.test(s) && low * (U.count || 1) + comboSum(U.combos) > U.budget) return none(l, T(`Rẻ nhất cũng **${vnd(low * (U.count || 1) + comboSum(U.combos))}**, vượt ${vnd(U.budget)}.`, `The cheapest total is **${vnd(low * (U.count || 1) + comboSum(U.combos))}**, above ${vnd(U.budget)}.`));
        const lead = T(`Rẻ nhất là **${vnd(low)}** một ${U.seatType === 'sweetbox' ? 'ghế đôi' : 'vé'}, ${line(l[0])}.`, `The cheapest is **${vnd(low)}** a ${U.seatType === 'sweetbox' ? 'couple seat' : 'ticket'}, ${line(l[0])}.`) + (movie ? '' : ' ' + T(`Phim ${film(l[0].movie_key)}.`, `Movie: ${film(l[0].movie_key)}.`));
        return wantBook ? order(l[0], lead) : present(l, lead + (l.length > 1 ? ' ' + T('Cùng giá đó có:', 'Also at that price:') : ''));
      },

      // ------------------------------------------------ Tính tiền
      *total() {
        if (!movie) return null;
        if (!cinema && !city) return askPlace();
        const n = U.count || b.count || 1, f = yield* shows({ movie, cinema, city, date: dayOf(day0), near, count: n, ...(near ? { avoid: W.avoid } : range) }), l = f.list.filter(x => !near || x.time === near), exact = l.length > 0;
        const x = (exact ? l : f.alt).slice().sort((y, z) => (near ? 0 : price(y, U.seatType) - price(z, U.seatType)))[0];
        if (!x) return none([], T(`Không còn suất ${film(movie)} nào ${K.dayName(dayOf(day0))}.`, `No ${film(movie)} showtimes left ${K.dayName(dayOf(day0))}.`));
        const prices = uniq((exact ? l : [x]).map(y => price(y, U.seatType))).sort((c, d) => c - d), hi = prices[prices.length - 1], type = U.seatType === 'vip' ? 'VIP' : U.seatType === 'sweetbox' ? T('ghế đôi', 'couple seat') : T('ghế thường', 'standard'), seats = U.seatType === 'sweetbox' ? Math.ceil(n / 2) : n;
        // Khách chưa chốt suất thì tính theo giá phổ biến của khung giờ đó, nói thêm suất rẻ hơn
        const show1 = near ? x : l.find(y => price(y, U.seatType) === hi) || x, tick = seatCost(show1, n, U.seatType), extra = comboSum(U.combos), sum = tick + extra;
        const math = `${seats} ${type} × ${vnd(price(show1, U.seatType))}` + (extra ? ` + ${K.comboText(U.combos)} ${vnd(extra)}` : '');
        const cheaper = prices.length > 1 ? ' ' + T(`Suất ${x.time} rẻ hơn, còn ${vnd(seatCost(x, n, U.seatType) + extra)}.`, `The ${x.time} show is cheaper: ${vnd(seatCost(x, n, U.seatType) + extra)}.`) : '';
        const lead = exact ? '' : T(`Không có đúng suất bạn hỏi, gần nhất là ${line(x)}. `, `No exact match; the closest is ${line(x)}. `);
        if (P.a.points) {
          const d = yield* must('member_points'), share = ctx.pointShare || 0.5, use = Math.min(Math.floor(sum * share), d.value || 0);
          return present([show1], lead + T(`Vé ${line(show1)}: ${math}${extra ? ' = **' + vnd(sum) + '**' : ''}. Bạn có ${K.dots(d.balance)} điểm bằng ${vnd(d.value)}, mỗi đơn dùng điểm tối đa ${Math.round(share * 100)}% nên dùng được ${vnd(use)}, trả thêm **${vnd(sum - use)}**. Bạn nhập số điểm ở bước thanh toán.`, `${line(show1)}: ${math}. Your ${K.dots(d.balance)} points are worth ${vnd(d.value)}, and an order can use up to ${Math.round(share * 100)}%: ${vnd(use)} here, so you pay **${vnd(sum - use)}** more. Enter the points at checkout.`), true);
        }
        const each = n > 1 ? T(` Chia đều mỗi người **${vnd(Math.ceil(sum / n))}**.`, ` That is **${vnd(Math.ceil(sum / n))}** each.`) : '';
        if (U.budget) {
          const low = seatCost(x, n, U.seatType) + extra, ok = sum <= U.budget, tight = !ok && low <= U.budget;
          return present(exact ? l : [x], lead + (ok ? T(`Đủ, còn dư **${vnd(U.budget - sum)}**. ${math} = **${vnd(sum)}**.`, `Yes, with **${vnd(U.budget - sum)}** left. ${math} = **${vnd(sum)}**.`) : tight ? T(`Đủ nếu chọn suất ${x.time}: **${vnd(low)}**. Suất khác hết ${vnd(sum)}, thiếu ${vnd(sum - U.budget)}.`, `Yes, if you take the ${x.time} show: **${vnd(low)}**. Others come to ${vnd(sum)}, ${vnd(sum - U.budget)} too much.`) : T(`Không đủ, thiếu **${vnd(low - U.budget)}**. ${math} = **${vnd(sum)}**.${extra ? ' Bỏ bớt bắp nước thì tiền vé là ' + vnd(tick) + '.' : ''}`, `Not enough: **${vnd(low - U.budget)}** short. ${math} = **${vnd(sum)}**.${extra ? ' Tickets alone are ' + vnd(tick) + '.' : ''}`)));
        }
        const snack = /\b(bap|nuoc|combo|popcorn)\b/.test(q(P.text)) && !U.combos && !U.noCombo ? [' Chưa tính bắp nước, bạn cho mình tên combo nhé.', ' Snacks not included; tell me which combo.'] : ['', ''];
        return present([show1], lead + T(`Suất ${line(show1)}: ${math} = **${vnd(sum)}**.${each}${cheaper}${snack[0]} Mình chưa đặt gì.`, `${line(show1)}: ${math} = **${vnd(sum)}**.${each}${cheaper}${snack[1]} Nothing is booked.`), true);
      },
      *within() {   // đặt trong ngân sách
        const n = U.count || 1, from = dayOf(day0), found = [];
        if (!cinema && !city) return askPlace();
        for (const c of cinema ? [cinema] : places().slice(0, 6)) { const f = yield* shows({ movie, cinema: c, date: from, near, count: n, ...(near ? { avoid: W.avoid } : range) }); found.push(...f.list); }
        const extra = comboSum(U.combos), l = found.filter(x => seatCost(x, n, U.seatType) + extra <= U.budget), low = found.slice().sort((x, y) => price(x, U.seatType) - price(y, U.seatType));
        if (!l.length) return none(low, found.length ? T(`Không có suất nào trong ${vnd(U.budget)}: rẻ nhất là ${vnd(seatCost(low[0], n, U.seatType) + extra)}.`, `Nothing fits ${vnd(U.budget)}: the cheapest is ${vnd(seatCost(low[0], n, U.seatType) + extra)}.`) : T('Không còn suất nào đúng ý bạn.', 'No matching showtimes left.'));
        const x = l[0], left = U.budget - seatCost(x, n, U.seatType) - extra, pick = P.a.snack && !U.combos ? Object.entries(combosOf()).filter(([, c]) => c.price <= left).sort((c, d) => d[1].price - c[1].price)[0] : null;
        const best = pick && (K.recCombo(n) && combosOf()[K.recCombo(n)].price <= left ? K.recCombo(n) : pick[0]);
        const sum = seatCost(x, n, U.seatType) + extra + (best ? combosOf()[best].price : 0);
        return order(x, T(`Mình chọn suất ${line(x)}${best ? ' và ' + combosOf()[best].name : ''}, tổng ${vnd(sum)}, trong ${vnd(U.budget)}.`, `I picked ${line(x)}${best ? ' and ' + combosOf()[best].name : ''}: ${vnd(sum)} in total, within ${vnd(U.budget)}.`), best ? { combos: { [best]: 1 } } : {});
      },
      *endTime() {
        if (!cinema && !city) return askPlace();
        const f = yield* shows({ movie, cinema, city, date: dayOf(day0), near, ...(near ? {} : range) }), l = f.list.filter(x => !near || x.time === near), x = l[0] || f.list[0] || f.alt[0];
        if (!x) return none([], T('Mình không tìm thấy suất này.', 'I could not find that showtime.'));
        const many = !near && l.length > 1 ? l.slice(0, 6) : [x];
        return present(many, many.length > 1 ? T(`${film(x.movie_key)} dài ${runtime(movieBy(x.movie_key))} phút:`, `${film(x.movie_key)} runs ${runtime(movieBy(x.movie_key))} minutes:`) + '\n' + steps(many.map(y => T(`${y.time} hết lúc **${y.end_time}**`, `${y.time} ends at **${y.end_time}**`))) : (l.length ? '' : T('Không có đúng giờ bạn hỏi. ', 'No show at that exact time. ')) + T(`Suất ${line(x)} hết phim khoảng **${x.end_time}**.`, `${line(x)} ends around **${x.end_time}**.`), many.length === 1);
      },

      // ------------------------------------------------ Tìm suất có điều kiện, có phương án dự phòng
      *trip() {
        if (P.a.maxMin || P.a.minMin) {
          const r = runtime(movieBy(movie)), ok = (!P.a.maxMin || r < P.a.maxMin) && (!P.a.minMin || r > P.a.minMin);
          if (!ok) { K.mem.movie = movie; return say(T(`${film(movie)} dài **${r} phút**, ${P.a.maxMin ? 'dài hơn mức ' + P.a.maxMin : 'ngắn hơn mức ' + P.a.minMin} phút bạn đặt ra nên mình không đặt.`, `${film(movie)} runs **${r} minutes**, ${P.a.maxMin ? 'longer than your ' + P.a.maxMin : 'shorter than your ' + P.a.minMin}-minute limit, so I did not book.`), { chips: [chip(T('Phim ngắn hơn', 'Shorter movies'), 'phim nào dưới ' + (P.a.maxMin || 100) + ' phút'), chip(T('Đặt vé phim này', 'Book this movie'))] }); }
        }
        if (!cinema && !city) return askPlace();
        const main = { movie, cinema, city, date: dayOf(day0), days: day0 ? day0.days : 1, near, count: U.count || b.count, ...(near ? { avoid: W.avoid } : range) };
        const pickFrom = (f, o) => { const l = f.list.filter(x => !o.near || x.time === o.near || P.a.loose); return U.prefer === 'late' ? l.slice().reverse() : U.prefer === 'cheap' ? l.slice().sort((x, y) => price(x) - price(y)) : l; };
        const f = yield* shows(main), l = pickFrom(f, main);
        const told = (o) => [o.near || (o.from || o.to ? K.dayPart(o) : ''), o.date ? K.dayName(o.date) : '', o.cinema ? place(o.cinema) : ''].filter(Boolean).join(', ');
        if (l.length) {
          const x = l[0], why = main.endBy ? T(`, hết phim ${x.end_time}`, `, ends ${x.end_time}`) : '';
          if (U.book) return order(x, T(`Mình chọn suất ${line(x)}${why}.`, `I picked ${line(x)}${why}.`));
          if (U.prefer) return present([x], T(`${U.prefer === 'late' ? 'Muộn nhất' : U.prefer === 'cheap' ? 'Rẻ nhất' : 'Gần nhất'} là suất ${line(x)}${why}, còn ${x.seats_free} ghế.`, `The ${U.prefer === 'late' ? 'latest' : U.prefer === 'cheap' ? 'cheapest' : 'earliest'} is ${line(x)}${why}, ${x.seats_free} seats left.`), true);
          return present(l, l.length === 1 ? T(`Hợp với bạn là suất ${line(x)}${why}, còn ${x.seats_free} ghế.`, `The one that fits is ${line(x)}${why}, ${x.seats_free} seats left.`) : T(`**${x.movie}** có ${l.length} suất hợp với giờ của bạn${main.endBy ? ', xem xong trước ' + main.endBy : ''}:`, `**${x.movie}** has ${l.length} showtimes that fit${main.endBy ? ', ending before ' + main.endBy : ''}:`));
        }
        const e = P.a.else;
        if (e) {
          const x = { ...main, ...(e.movie ? { movie: e.movie } : {}), ...(e.cinema ? { cinema: e.cinema, city: '' } : {}), ...(e.date ? { date: e.date, days: 1 } : {}), ...(e.near ? { near: e.near, from: '', to: '' } : {}), ...(e.from ? { near: '', from: e.from, to: e.to || '' } : {}) };
          const g = yield* shows(x), k = pickFrom(g, x), lead = T(`${film(main.movie)} ${told(main)} hết suất, mình chuyển sang phương án dự phòng.`, `${film(main.movie)} ${told(main)} is not available, so I used your fallback.`);
          if (k.length) return U.book ? order(k[0], lead + ' ' + T(`Mình chọn suất ${line(k[0])}.`, `I picked ${line(k[0])}.`)) : present(k, lead);
          return none(g.alt.concat(f.alt).filter(y => y.seats_free >= (U.count || 1)), T('Cả hai phương án của bạn đều không còn suất, mình chưa đặt gì.', 'Neither of your options is available. Nothing is booked.'));
        }
        const alt = f.alt.filter(y => y.seats_free >= (U.count || 1));
        return none(main.endBy ? alt.filter(y => okShow(y, { ...main, from: '' })) : alt, P.a.strict ? T(`${film(movie)} ${told(main)} không còn suất trống, nên mình không đặt.`, `${film(movie)} ${told(main)} is not available, so I did not book.`) : main.endBy ? T(`Không có suất ${film(movie)} nào xem xong trước ${main.endBy}.`, `No ${film(movie)} showtime ends before ${main.endBy}.`) : T(`Không còn suất ${film(movie)} đúng ý bạn (${told(main)}).`, `No ${film(movie)} showtime matches (${told(main)}).`));
      },
      *seatElse() {   // "còn ghế đôi thì lấy, không thì ghế VIP"
        if (!cinema && !city) return askPlace();
        const f = yield* shows({ movie, cinema, city, date: dayOf(day0), near, count: U.count, ...(near ? {} : range) }), x = f.list.filter(y => !near || y.time === near)[0];
        if (!x) return none(f.alt, T('Không còn suất đúng ý bạn.', 'No matching showtime left.'));
        const [one, two] = P.a.types, N = { standard: T('ghế thường', 'standard seats'), vip: T('ghế VIP', 'VIP seats'), sweetbox: T('ghế đôi', 'couple seats') }, r = yield* tool('suggest_seats', { showtime_id: x.id, count: U.count || 2, seat_type: one, ...K.seatPlace(U.position) });
        const has = r.ok && r.data.note !== 'type_full';
        return order(x, has ? T(`Suất ${line(x)} còn ${N[one]}.`, `${line(x)} still has ${N[one]}.`) : T(`Suất ${line(x)} hết ${N[one]}, mình lấy ${N[two]}.`, `${line(x)} has no ${N[one]} left, so I will take ${N[two]}.`), { seatType: has ? one : two, count: U.count || 2 });
      },
      *two() {   // xem hai phim liền nhau
        if (!cinema) return askPlace();
        const date = dayOf(day0), days = [];
        for (const k of U.movies.slice(0, 3)) { const f = yield* shows({ movie: k, cinema, date, from: near || range.from, avoid: W.avoid }); days.push(f.list); }
        const chain = (i, after) => { if (i === days.length) return []; for (const x of days[i]) { if (after && x.time < after) continue; const end = x.end_time > x.time ? toTime(Math.min(1439, toMin(x.end_time) + 10)) : '24:00', rest = chain(i + 1, end); if (rest) return [x].concat(rest); } return null; };
        const l = chain(0, ''), who = U.movies.map(k => name(movieBy(k))).join(', ');
        if (!l) return none(days[0] || [], T(`${K.Cap(K.dayName(date))} ở ${place(cinema)} không xếp được ${who} liền nhau.`, `${who} cannot be watched back to back at ${place(cinema)} ${K.dayName(date)}.`));
        const gap = l.slice(1).map((x, i) => toMin(x.time) - toMin(l[i].end_time));
        return present(l, T(`Lịch ${K.dayName(date)} ở **${place(cinema)}**:`, `Plan for ${K.dayName(date)} at **${place(cinema)}**:`) + '\n' + steps(l.map(x => `**${x.time}** ${T('đến', 'to')} ${x.end_time}: ${x.movie}`)) + '\n' + T(`Giữa hai phim nghỉ ${gap.join(' và ')} phút. Mỗi phim là một đơn riêng, mình chưa đặt gì.`, `That leaves ${gap.join(' and ')} minutes between them. Each movie is a separate order; nothing is booked.`));
      },
      *many() {   // nhiều phim, mỗi phim một đơn
        const o = P.a.list[P.a.i || 0], f = yield* shows({ movie: o.m, cinema, city, date: dayOf(day0), near, count: o.n, ...(near ? { avoid: W.avoid } : range) }), x = f.list.filter(y => !near || y.time === near)[0];
        const more = P.a.list.slice((P.a.i || 0) + 1);
        if (!x) return none(f.alt, T(`Không còn suất ${film(o.m)} đúng ý bạn${(P.a.i || 0) ? '; đơn trước đã giữ chỗ' : ', mình chưa đặt gì'}.`, `No matching ${film(o.m)} showtime.`));
        K.mem.queue = more.length ? { ...P.a, i: (P.a.i || 0) + 1, text: P.text } : null;
        return order(x, T(`Đơn ${(P.a.i || 0) + 1}/${P.a.list.length}: ${film(o.m)}, suất ${line(x)}.`, `Order ${(P.a.i || 0) + 1} of ${P.a.list.length}: ${film(o.m)}, ${line(x)}.`), { count: o.n });
      },

      // ------------------------------------------------ Tư vấn phim
      *advise() {
        const a = P.a, pool = K.moviePool({}).filter(m => fitsFilm(m, a)), l = pool.sort((x, y) => (a.score ? score(y, a) - score(x, a) : 0) || (a.short ? runtime(x) - runtime(y) : 0));
        const top = a.topic ? l.filter(m => a.topic.some(i => TOPIC[i][1].test(NLU.plainOf(m.title + ' ' + (m.synopsis || '') + ' ' + m.genre)))) : l, list = top.length ? top : l;
        if (!list.length) return out((a.lead ? a.lead + ' ' : '') + T('Hiện chưa có phim nào đúng hết yêu cầu này. Các phim đang chiếu:', 'Nothing now showing matches all of that. Now showing:'), { cards: K.movieCards(K.moviePool({ age: a.age })) });
        if (a.book && (cinema || city)) {   // chọn phim rồi chọn suất luôn
          const f = yield* shows({ cinema, city, date: dayOf(day0), near, count: U.count, ...(near ? {} : range) }), keys = list.map(m => m.key), x = f.list.filter(y => keys.includes(y.movie_key)).sort((y, z) => keys.indexOf(y.movie_key) - keys.indexOf(z.movie_key) || (y.time < z.time ? -1 : 1))[0];
          if (x) return order(x, T(`Hợp nhất là ${film(x.movie_key)} (${movieBy(x.movie_key).age}, ${runtime(movieBy(x.movie_key))} phút), suất ${line(x)}.`, `The best fit is ${film(x.movie_key)} (${movieBy(x.movie_key).age}, ${runtime(movieBy(x.movie_key))} min), ${line(x)}.`));
        }
        const best = (a.like || a.topic || a.short ? list.slice(0, a.short ? 1 : 3) : list).slice(0, 6);
        K.mem.frame = { ...(U.count ? { count: U.count } : {}), ...(a.age != null ? { age: a.age } : {}), ...(day0 ? { date: day0.date, days: day0.days } : {}), ...(cinema ? { cinema } : city ? { city } : {}), ...(range.from || range.to ? { time: { from: range.from || undefined, to: range.to || undefined } } : {}) }; K.mem.ask = 'movie'; K.mem.options = best.map(m => ({ key: m.key })); if (best.length === 1) K.mem.movie = best[0].key;
        const why = [a.age != null ? T(`người ${a.age} tuổi xem được`, `suitable for age ${a.age}`) : '', a.maxMin ? T(`dưới ${a.maxMin} phút`, `under ${a.maxMin} minutes`) : '', a.not && a.not.length ? T('không có thể loại bạn muốn tránh', 'without the genres you avoid') : ''].filter(Boolean).join(', ');
        return out((a.lead ? a.lead + ' ' : '') + (best.length === 1 ? T(`Hợp nhất là **${name(best[0])}**, ${runtime(best[0])} phút, ${best[0].age}. ${best[0].genre}.`, `The best fit is **${name(best[0])}**, ${runtime(best[0])} minutes, ${best[0].age}.`) : T(`Mình gợi ý ${best.length} phim${why ? ' ' + why : ''}:`, `${best.length} suggestions${why ? ' ' + why : ''}:`) + '\n' + steps(best.map(m => `**${name(m)}**: ${m.genre}, ${runtime(m)} ${T('phút', 'min')}, ${m.age}`))), { cards: K.movieCards(best), chips: [chip(T('Chọn giúp mình', 'Pick one for me'))] });
      },
      *aboutFilm() {
        const d = yield* must('movie_detail', { movie_key: movie }), m = movieBy(movie), r = d.duration_min || runtime(m), said = [];
        K.mem.movie = movie;
        if (P.a.people) said.push(d.cast || d.director ? [d.cast ? T('diễn viên ', 'cast: ') + d.cast : '', d.director ? T('đạo diễn ', 'directed by ') + d.director : ''].filter(Boolean).join(', ') : T('web chưa ghi diễn viên', 'the cast is not listed'));
        if (P.a.time) said.push(T(`dài ${r} phút`, `${r} minutes`));
        if (U.age != null && U.ageSaid) said.push(minAge(m) <= U.age ? T(`nhãn ${m.age} nên ${U.age} tuổi xem được`, `rated ${m.age}, fine for age ${U.age}`) : T(`nhãn ${m.age} nên ${U.age} tuổi chưa xem được`, `rated ${m.age}, not for age ${U.age}`));
        return out(film(movie) + ': ' + said.join('; ') + '.', { chips: [chip(T('Đặt vé phim này', 'Book this movie'))].concat(K.back()) });
      }
    };
    return G;
  }
  const inGenre = (m, g) => NLU.plainOf(m.genre).includes(g);
  const isViet = (m) => /^\s*tiếng việt/i.test(String(m.language || '')) || /·\s*Tiếng Việt/i.test(m.meta || ''), isMute = (m) => /không thoại/i.test((m.language || '') + (m.meta || ''));
  const fitsFilm = (m, a) => (a.age == null || minAge(m) <= a.age) && !(a.not || []).some(g => inGenre(m, g)) && (!a.any || !a.any.length || a.any.some(g => inGenre(m, g))) && (!a.maxMin || (runtime(m) && runtime(m) < a.maxMin)) && (!a.minMin || runtime(m) > a.minMin) && (!a.viet || isViet(m)) && (!a.noRead || isMute(m) || isViet(m)) && (!a.skip || !a.skip.includes(m.key));
  const score = (m, a) => (a.score || []).filter(g => inGenre(m, g)).length;

  // ================================================================ Chọn kế hoạch
  // Trả { kind, a: dữ kiện, text: câu chính để đọc lại } hoặc null
  function choose(text, p, mem, ctx) {
    const base = mem.frame || {}, U = read(text, ctx, base), { s } = U, hit = (kind, a, t) => ({ kind, a: a || {}, text: t || text });
    const movies = ctx.movies || [], has = (i) => p.intents.includes(i), W = U.win;
    if (!s || s.split(' ').length < 3) return null;
    const shown = mem.ask === 'show' && (mem.options || []).length && !(p.movie && (p.date || p.cinema || p.city)) ? mem.options : null;   // nêu lại cả phim lẫn ngày, rạp: việc mới, không phải chọn trong thẻ

    // Đang hiện danh sách suất hoặc phim: "suất nào rẻ nhất trong đó", "lấy suất đó", "phim nào ngắn hơn trong hai phim đó"
    if (shown && !U.movies.length && !U.cinemas.length && !U.dates.length && !W.hours.length) {
      const m = /\bsuat (?:nao )?(?:la )?(re|som|muon|tre|cuoi|dau)( nhat)?\b/.exec(s);
      if (m && /\b(gia|bao nhieu|nao|may tien|may gio)\b/.test(s) && !U.book) return hit('shownBest', { by: m[1] });
      // Chỉ còn một suất trên màn hình: "lấy chỗ đó, 2 vé" là suất này
      if (shown.length === 1 && (U.count || U.noCombo || U.combos) && !/\b(khac|doi|muon hon|som hon)\b/.test(s)) return hit('shownTake', { id: shown[0].id });
      if (mem.hint && /\b(suat|cai) (do|day|nay|ay|kia)\b/.test(s) && shown.some(x => x.id === mem.hint)) return hit('shownTake', { id: mem.hint });
    }
    if ((mem.options || []).length > 1 && mem.options.every(o => o.key) && /\b(ngan|dai) (nhat|hon)\b/.test(s) && !U.movies.length) return hit('runtimes', { keys: mem.options.map(o => o.key), long: /\bdai (nhat|hon)\b/.test(s) && !/\bngan (nhat|hon)\b/.test(s) });

    // ---- Tuổi người xem không đủ: từ chối trước khi làm gì khác
    const ageSaid = U.ageSaid ? U.age : null, tooYoung = ageSaid != null && U.movies.find(k => minAge(movies.find(m => m.key === k)) > ageSaid);
    if (tooYoung && !/\bT\d/.test(text)) return hit('tooYoung', { movie: tooYoung, age: ageSaid });

    // ---- Nơi chưa có rạp, phim không chiếu, ngày đã qua
    const city = !U.cinemas.length && !U.city && /\b(hai phong|da nang|can tho|hue|vinh|nghe an|quang ninh|ha long|bien hoa|dong nai|binh duong|vung tau|da lat|quy nhon|thanh hoa|nam dinh|hai duong|bac ninh|buon ma thuot|phu quoc|long an|tay ninh|hung yen|ha tinh|quang binh|pleiku|ca mau|viet tri|lao cai|sapa)\b/.exec(s);
    if (city && /\b(rap|beta|ve|suat|xem|chieu|chi nhanh|co)\b/.test(s)) return hit('noCity', { city: city[1] });
    if (!U.cinemas.length && /\b(cgv|lotte|galaxy|bhd|cinestar|mega gs|platinum)\b/.test(s)) return hit('otherBrand');
    if (/\b(hom qua|hom kia|tuan truoc|toi qua|dem qua)\b/.test(s) && (has('book') || has('showtimes') || U.movies.length) && !/\b(don|hoan|chuyen|da (dat|mua|xem)|nhu|giong|lan truoc|chua)\b/.test(s)) return hit('past');
    if (!U.movies.length && !p.movies && !p.genre && p.age == null && !U.cinemas.length) {
      const m = /^(?:(?:tim|kiem|xem|dat(?: \d+)? ve|mua(?: \d+)? ve|muon xem|minh muon xem|cho minh xem)(?: giup| ho)?(?: minh)? phim|(?:web |rap |beta |ben minh |minh )?co (?:dang )?(?:chieu |ban ve )(?:phim )?)(.+?)(?: (?:khong|chua|nhe|di|voi|ban|a|vay|toi nay|toi mai|ngay mai|hom nay))*$/.exec(s), t = m && m[1].trim();
      if (t && !/^(gi|nao|hay|moi|hot|vui|cho|voi|khac|chieu|dang|sap|o|tai|cuoi|toi|sang|mai|nay|ngay|hom|luc|gio|viet|nuoc|le|rap|som|muon|khuya|2d|3d|imax|long|phu|tieng|ngan|dai|duoi|tren|re|bao|may|the|do|ay)\b/.test(t) && t.split(' ').length <= 5 && t.length > 2) return hit('noFilm', { words: t.split(' ').length, tail: t });
    }

    // ---- Đơn hàng
    const aboutMine = /\b(don|ve)\b/.test(s) && /\b(cua (minh|toi|em|anh|chi)|gan nhat|sap toi|chua (tra|thanh toan)|dang no|da (dat|mua))\b/.test(s), acts = ['cancel', 'resend', 'ticket', 'payment'];
    const actOf = (t) => (/\bhuy\b|\bbo (don|ve)\b/.test(t) ? 'cancel' : /\bgui\b/.test(t) ? 'resend' : /\bmo\b.*\bve\b|\bxem ve\b/.test(t) ? 'ticket' : /\b(tra tien|thanh toan|quet)\b/.test(t) ? 'payment' : '');
    if (p.code && /\b(khong (thay|co|duoc)|neu khong)\b.*\b(thi|xem)\b/.test(s)) return hit('codeElse');
    if (/\b(don|ve)\b/.test(s) && !U.count) {
      const no = /(?:\bchua(?: (?:tra|tra tien|thanh toan|chuyen))?|\bneu chua (?:tra tien|tra|thanh toan)) thi ([^,]{2,30}?)(?=$| roi thi| con | da )/.exec(s), yes = /(?:\broi|\btra roi|\bthanh toan roi|\bda (?:tra|thanh toan)(?: tien| roi)?) thi (.{2,30})/.exec(s);
      const a = { unpaid: no ? actOf(no[1]) : '', paid: yes ? actOf(yes[1]) : '' };
      if ((a.unpaid || a.paid) && !/\b(het|cac|tat ca|nhung|toan bo)\b.*\bdon\b/.test(s)) return hit('ifPaid', a);
    }
    if (/\bhuy (het|tat ca|toan bo|cac|nhung|may|moi)\b.*\b(don|ve)\b|\bhuy .*\bdon\b.*\bhet\b/.test(s) || (/\bhuy\b.*\bdon\b/.test(s) && unpaidRe.test(s) && !U.count && split(text).length < 2)) return hit('cancelMany');
    const money1 = /\b(hoan|lay lai|nhan lai|tra lai|duoc lai)\b.{0,20}\b(bao nhieu|may tien|may|duoc nhieu)\b/.test(s);
    if (money1 && /\b(huy|bo|tra|ve|don)\b/.test(s) && (U.movies.length || /\bve\b|\bdon\b/.test(s)) && !has('refund_status')) return hit('refundAsk', { go: /\bhuy\b.*\b(di|giup|luon)\b/.test(s) && !/\b(khoan|moi hoi|chua huy|dung huy|neu|kip khong|hoi thoi)\b/.test(s) });
    if (/\b(con|duoc)\b.{0,14}\b(may|bao nhieu)?\b.{0,8}\b(lan|luot)\b/.test(s) && /\bhuy\b/.test(s)) return hit('cancelsLeft');
    if (/\bhuy\b.*\b(kip|duoc) khong\b/.test(s) && U.movies.length) return hit('refundAsk', {});
    const moving = /(?<!ghe )\b(doix?|chuyen|lui|dich) (lai |giup |ho |gium )?(minh )?(ve|don|suat|lich)\b|\bhuy\b.*\b(dat|mua) lai\b|\bve\b.{0,20}\bdoix (qua|voix|thanh)\b/.test(U.n) && !/\bdat ve\b.*\bchua\b/.test(s);
    if (moving && (aboutMine || /\bhuy\b/.test(s) || !mem.frame) && (U.dates.length || U.cinemas.length || W.hours.length || W.part || /\b(muon|tre|som) hon\b/.test(s) || U.movies.length > 1) && !/\bnhu (don|lan)\b/.test(s)) return hit('exchange');
    if (has('paid_no_ticket') && U.movies.length && ctx.loggedIn) return hit('paidNoTicket');
    if (/\b(chuyen khoan|tra tien|thanh toan|chuyen tien)\b.{0,8}\b(giup|ho|dum|thay|gium)\b/.test(s) && /\bdon\b|\bve\b/.test(s)) return hit('payIt', { forMe: true });
    if (/\bdon\b/.test(s) && unpaidRe.test(s) && /\b(mo|quet|de (minh )?tra|thanh toan luon|cho minh tra)\b/.test(s)) return hit('payIt');

    if (U.movies.length && pointsPay(s)) return hit('total', { points: true });

    // ---- Nhiều việc nhỏ: tách câu thành từng việc
    const segs = split(text), jobs = segs.map(t => job(t, ctx, U)), simple = jobs.filter(Boolean);
    if (segs.length > 1 && simple.length && (simple.length > 1 || jobs.some((j, i) => !j && /\b(dat|tim|mua|suat|xem|ve)\b/.test(q(segs[i])) && q(segs[i]).split(' ').length > 2))) {
      const order = simple.filter(j => ['resend', 'ticket', 'cancel', 'payment'].includes(j.k));
      if (simple.length === segs.length && order.length === simple.length && !order.some(j => j.k === 'cancel')) return hit('twoActs', { acts: order.map(j => j.k) });
      // Việc nhỏ nằm trước, phần tìm hoặc đặt vé làm sau cùng
      if (!simple.every(j => ['orders'].includes(j.k))) {
        const rest = segs.filter((t, i) => !jobs[i]).join(', '), cin = (simple.find(j => j.k === 'cinema') || {}).c, cn = cin && (ctx.cinemas || []).find(c => c.id === cin);
        return hit('tasks', { list: simple, rest: rest ? rest.replace(/(ở|tại)\s+(đó|đấy|rạp đó|rạp này)/i, cn ? 'ở ' + cn.name : '$&') + (cn && !/(ở|tại)\s+(đó|đấy|rạp đó|rạp này)/i.test(rest) && !allCinemas(NLU.fold(rest), ctx.cinemas || []).length ? ' ở ' + cn.name : '') : '' });
      }
    }
    if (/\b(don|ve)\b/.test(s) && (aboutMine || /\b(hai|2|may|cac) don\b/.test(s)) && !U.book) {
      if (/\b(tong|cong lai|tat ca het|het bao nhieu)\b/.test(s)) return hit('aboutOrders', { ask: 'sum' });
      if (/\bdon nao\b.*\b(chieu|xem|toi) (truoc|som)|\bdon nao\b.*\b(truoc|som)\b/.test(s)) return hit('aboutOrders', { ask: 'first' });
      if (/\bdon nao\b.*\b(sau|muon)\b/.test(s)) return hit('aboutOrders', { ask: 'first', last: true });
      if (unpaidRe.test(s) && !has('paid_no_ticket')) return hit('aboutOrders', { ask: 'unpaid' });
      if (/\b(phim gi|may gio|o dau|ghe nao|rap nao|sap toi)\b/.test(s)) return hit('aboutOrders', { ask: 'next' });
    }
    if (/\b(minh|toi|em) (ngoi|xem|dat) (ghe|rap|suat|phim) (nao|gi|may)\b/.test(s) && /\b(rap nao|may gio|ghe nao|o dau)\b/.test(s) && !mem.frame) return hit('aboutOrders', { ask: 'next' });
    if (/\bhuy\b/.test(s) && /\bve\b|\bdon\b/.test(s) && U.movies.length === 1 && !U.count && !p.code && ctx.loggedIn) return hit('cancelOne');

    // ---- Mã giảm giá có dự phòng, hoặc hỏi mã rồi dùng luôn
    const codes = uniq((text.match(/\b[A-Z][A-Z0-9_-]{3,19}\b/g) || []).filter(c => /\d/.test(c) || /VIP|SALE|BETA|HSSV/.test(c)));
    if (/\bma\b|\bvoucher\b/.test(s) && (codes.length > 1 || (!codes.length && /\b(sinh vien|hoc sinh|hssv)\b/.test(s) && /\b(la gi|co ma|dung|ap)\b/.test(s)))) {
      const rest = clauses(text).map(t => (/\b(ma|voucher)\b|\bthi\b/.test(q(t)) || codes.some(c => t.includes(c))) ? tail(t, ctx) : t).filter(Boolean).join(', ');
      return hit('vouchers', { codes, all: /\b(ma nao|cai nao|hon|so sanh)\b/.test(s), rest: U.count || U.movies.length ? rest : '' });
    }

    // ---- So sánh
    if (U.movies.length > 1 && !U.book && /\bhay hon\b|\bnen (xem|coi|chon)\b|\bkhac nhau\b|\bkhac gi\b/.test(s)) return hit('versus');
    const cmp = /\b(so sanh|hon|nhat|chenh|khac nhau|hay la|hay)\b/.test(s), cheap = /\b(re|tiet kiem|dat|mac) (hon|nhat)\b|\bso sanh\b.*\bgia\b|\bchenh\b|\btiet kiem\b/.test(s);
    if (U.movies.length > 1 && /\b(ngan|dai|lau) (hon|nhat)\b/.test(s)) return hit('runtimes', { keys: U.movies, long: /\b(dai|lau) (hon|nhat)\b/.test(s) });
    const packs = Object.keys(U.combos || {});
    if (packs.length > 1 && !U.movies.length && (cmp || /\bmua le\b/.test(s))) return hit('snacks');
    const types = [/\bghe thuong\b|\bthuong\b/.test(s) && 'standard', /\bvip\b/.test(s) && 'vip', /\bghe doi\b|sweet ?box/.test(s) && 'sweetbox'].filter(Boolean);
    if (types.length > 1 && U.movies.length && /\b(chenh|hon|khac|so sanh)\b/.test(s) && !U.book) return hit('seatGap', { types });
    if (types.length > 1 && U.movies.length && /\bkhong (con |co |duoc )?thi\b|\bhet thi\b/.test(s)) { const pos = { standard: s.search(/ghe thuong/), vip: s.search(/\bvip\b/), sweetbox: s.search(/ghe doi|sweet/) }; return hit('seatElse', { types: types.sort((x, y) => pos[x] - pos[y]) }); }
    if (cheap && !U.money.length) {
      const by = U.cinemas.length > 1 || /\b(rap|cho|ben|o dau) nao\b|\bo dau\b/.test(s) ? 'cinema' : U.dates.length > 1 || /\b(ngay|hom|thu) (nao|may)\b/.test(s) ? 'date' : W.hours.length > 1 && !W.endBy ? 'time' : partsIn(U.n).length > 1 ? 'part' : '';
      if (by) return hit('compare', { by });
      if (/\bre nhat\b/.test(s) && (U.movies.length || base.movie || (U.dates.length && (U.cinemas.length || U.city) && !p.genre && /\b(suat|ve)\b/.test(s))) && (U.dates.length || /\btuan nay\b/.test(s) || U.cinemas.length || U.city) && !shown) return hit('cheapest', { days: /\btuan nay\b/.test(s) ? 7 : 0 });
    }

    // ---- Tiền
    if (U.money.length && !U.movies.length && !U.combos && /\b(may|bao nhieu) (nguoi|ve|dua)\b|\b(du|duoc) (khong|ko|chua)\b|\bdu tien\b/.test(s)) return hit('howMany');
    const enough = /\b(co du|du (tien|mua|khong)|con du|du khong|co du|kip tien|dư)\b/.test(s), sumAsk = /\b(tong|het|tat ca|cong|cong lai|la|bao nhieu tien|thi) ?(cong |tien |la |het )*(bao nhieu|may tien)\b|\bbao nhieu (tien)?\b|\bnhieu tien\b|\bhet (tam |khoang )?nhieu\b|\bmoi (nguoi|dua|ban)\b|\bchia deu\b|\btinh (giup|ho|thu)\b/.test(s), budget = U.money[0] || 0;
    if (budget && !U.movies.length && !base.movie && /\b(combo|mon|bap|nuoc)\b/.test(s) && !U.count) return hit('snacks', { budget });
    if (U.movies.length || (base.movie && (U.count || base.count) && (enough || /\bmoi (nguoi|dua)\b|\btong\b/.test(s)))) {
      if (budget && (enough || !U.book)) return hit('total', { budget }, text);
      if (budget && U.book && (U.count || base.count) && !/\b(moi|mot|1) ve\b/.test(s)) return hit('within', { budget, snack: /\b(bap|nuoc|combo)\b/.test(s) && !U.noCombo });
      if (sumAsk && (U.count || W.hours.length || U.seatType || U.combos || /\b(het|mat|ton) (khoang |tam )?bao nhieu\b|\bbao nhieu tien\b/.test(s)) && (U.noBook || !U.book || /\bbao nhieu\b/.test(s)) && !/\bbao nhieu (phut|tuoi|suat|ghe|lau)\b/.test(s) && !/\b(may gio|khi nao)\b/.test(s)) return hit('total');
    }

    // ---- Giờ kết thúc, hai phim liền nhau, nhiều đơn
    if (U.movies.length === 1 && /\b(may gio|khi nao|luc nao|bao gio)\b.{0,12}\b(het|tan|xong|ket thuc|ra ve)\b|\b(het|tan|ket thuc) (phim )?(luc )?(may gio|khi nao)\b/.test(s)) return hit('endTime');
    if (U.movies.length > 1 && /\b(lien (nhau|tiep|mach)|xem tiep|hai phim|2 phim|ba phim|sap lich|len lich|xep lich)\b/.test(s) && !U.book) return hit('two');
    if (U.movies.length > 1 && U.book && U.count) {
      const list = text.split(/\s+(?:và|va|với|cùng|cộng)\s+|,/i).map(t => ({ m: allMovies(NLU.fold(t), movies)[0], n: NLU.parse(t, ctx).count })).filter(x => x.m).map(x => ({ m: x.m.key, n: x.n || U.count }));
      if (list.length > 1 && !/\bthi\b|\bhoac\b|\bhay\b/.test(s)) return hit('many', { list: list.slice(0, 3) });
    }

    // ---- Điều kiện và phương án dự phòng
    const c = conditions(text, ctx);
    if (U.maxMin || U.minMin) { if (U.movies.length && /\bneu\b/.test(s)) return hit('trip', { maxMin: U.maxMin || 0, minMin: U.minMin || 0 }, c.main); }
    if ((c.else || c.strict) && (read(c.main, ctx, base).movies.length || base.movie)) return hit('trip', { else: c.else, strict: c.strict }, c.main);

    // ---- Tư vấn phim
    const adv = advice(s, U, p, mem, ctx);
    if (adv) return hit('advise', adv);
    if (U.movies.length === 1 && !U.book && [/\b(ai dong|dien vien|dao dien)\b/, /\b(dai (bao|may)|bao nhieu phut|bao lau|thoi luong)\b/, /\b(hop|xem duoc|lop \d|tuoi)\b/].filter(re => re.test(s)).length > (U.ageSaid && /\b(xem|coi|vao) (duoc|chua|noi)\b|\bduoc (khong|xem|chua)\b/.test(s) ? 0 : 1)) return hit('aboutFilm', { people: /\b(ai dong|dien vien|dao dien)\b/.test(s), time: /\b(dai|phut|bao lau|thoi luong)\b/.test(s) });

    // ---- Canh giờ, hoặc đủ ý và bảo đặt luôn
    if ((U.movies.length === 1 || base.movie) && (W.endBy || W.from || W.avoid.length) && !p.code) return hit('trip', { loose: false });
    const spot = U.cinemas.length || U.city || base.cinema || base.city || ctx.cinema;
    if (U.movies.length === 1 && !shown && !W.hours.length && /^(late|early)$/.test(U.prefer) && /\bsuat\b/.test(s)) return hit('trip');
    if (U.movies.length === 1 && !U.book && spot && /\bcon (may|bao nhieu|nhieu) (ghe|cho|ve)\b|\bcon (ghe|cho|ve) (khong|nao)\b/.test(s)) return hit('trip');
    if (U.movies.length === 1 && U.book && U.count && (U.now || /\b(lech|xe xich|xap xi|gan do)\b/.test(s)) && (U.cinemas.length || U.city || ctx.cinema)) return hit('trip', { loose: /\b(lech|xe xich|xap xi|gan do|khoang|tam)\b/.test(s) });
    return null;
  }
  const partsIn = (n) => uniq((n.match(/\b(sangx|trua|chieuz|toix|khuya)\b/g) || []).map(NLU.plain));
  const pointsPay = (s) => /\bdiem\b/.test(s) && /\b(tra them|con (phai )?tra|bu them|them bao nhieu)\b/.test(s);
  const unpaidRe = /\b(chua (duoc )?(tra|thanh toan|chuyen|dong)|dang no|con no|cho (tra|thanh toan))\b/;
  const clauses = (t) => String(t).split(/[,;?!\n]+|\.(?=\s|$)/).map(x => x.trim()).filter(Boolean);
  // Phần sau "thì" / tên mã trong một vế có nói tới mã giảm giá: giữ lại ý đặt vé
  function tail(t, ctx) { const u = read(t, ctx, {}); return u.movies.length || u.count ? t.replace(/\b[A-Z][A-Z0-9_-]{3,19}\b/g, ' ').replace(/^.*?(?=\d+\s+vé|\d+\s+ve\b)/i, 'đặt ').trim() : ''; }
  // Tách câu thành từng việc: dấu phẩy, "rồi", "xong", "sau đó", "và"
  const split = (t) => String(t).split(/[,;?!\n]+|\.(?=\s|$)|\s+(?:rồi|xong|sau đó|và|roi|sau do)\s+(?!thì|thi\b)/i).map(x => x.replace(/^(xong|rồi|và)\s+/i, '').trim()).filter(Boolean);
  function job(t, ctx, U) {
    const s = q(t), m = allMovies(NLU.fold(t), ctx.movies || []).map(x => x.key)[0] || '', c = allCinemas(NLU.fold(t), ctx.cinemas || [])[0], off = /\b(bo|xoa|tat|dung|huy)\b/.test(s);
    if (/\byeu thich\b/.test(s) && m) return { k: 'favorite', m, on: !off };
    if (/\b(bao|nhac)\b.*\b(khi|co suat|mo ban)\b/.test(s) && m) return { k: 'remind', m, on: !off };
    if (/\b(nho|luu|chon) (giup )?rap\b|\bnho\b.*\brap\b/.test(s) && c) return { k: 'cinema', c };
    if (/\b(diem|hang thanh vien)\b/.test(s) && !/\bdiem danh\b/.test(s)) return { k: 'points' };
    if (/\bphieu( ho tro)?\b/.test(s)) return { k: 'support' };
    if (/\bhuy\b/.test(s) && /\b(don|ve)\b/.test(s)) return { k: 'cancel', m, unpaid: unpaidRe.test(s) };
    if (/\bgui (lai )?(ve|email|mail|qua)\b/.test(s)) return { k: 'resend', m };
    if (/\bmo\b.*\bve\b/.test(s)) return { k: 'ticket', m };
    if (/\bdon\b/.test(s) && unpaidRe.test(s)) return { k: 'unpaid' };
    if (/\b(xem|kiem tra|mo)\b.*\bdon\b/.test(s)) return { k: 'orders' };
    if (/\b(mo|vao|xem)\b.*\b(uu dai|khuyen mai|tin moi)\b/.test(s)) return /\btrang\b/.test(s) ? { k: 'open', page: 'news' } : { k: 'offers' };
    const pg = /\bmo (?:giup )?(?:minh )?trang (gia ve|bap nuoc|lich chieu|rap|tai khoan|thue rap|chinh sach)\b/.exec(s);
    if (pg) return { k: 'open', page: { 'gia ve': 'prices', 'bap nuoc': 'snacks', 'lich chieu': 'schedule', rap: 'cinemas', 'tai khoan': 'account', 'thue rap': 'rent', 'chinh sach': 'policy' }[pg[1]] };
    return null;
  }
  // "nếu hết thì lấy X", "không còn thì thôi", "nếu còn suất ... thì đặt"
  function conditions(text, ctx) {
    const keep = [], res = { else: null, strict: false };
    for (const t of clauses(text)) {
      const w = t.split(/\s+/), f = w.map(x => q(x) || '_'), s = f.join(' '), i = f.indexOf('thi');
      const gone = /\b(het|kin|khong con|khong co|khong chieu|ban het|day|mat|chay ve|khong duoc|khong thi|neu khong)\b/;
      if (i > 0 && /\b(thoi|khoi|dung dat|khong dat|bo qua)\b/.test(f.slice(i + 1).join(' '))) { res.strict = true; continue; }
      if (i > 0 && gone.test(f.slice(0, i).join(' ') + (f[i - 1] === 'khong' ? ' khong thi' : ''))) {
        const e = read(w.slice(i + 1).join(' '), ctx, {}), h = e.win.hours[0], x = { movie: e.movies[0] || '', cinema: e.cinemas[0] || '', date: e.dates[0] ? e.dates[0].date : '', near: h ? h.v : '', ...(e.win.part && !h ? { from: PART[e.win.part][0], to: PART[e.win.part][1] } : {}) };
        if (x.movie || x.cinema || x.date || x.near || x.from) res.else = x;
        const cut = f.slice(0, i), at = cut.findIndex((y, k) => /^(het|kin|khong|day|mat|chay|ban)$/.test(y) && gone.test(cut.slice(k, k + 3).join(' ')));
        const drop = new Set(['neu', 'truong', 'hop', 'lo', 'nho']);
        keep.push(w.slice(0, i).filter((y, k) => !drop.has(f[k]) && !(at > -1 && k >= at && k < at + (f[at] === 'khong' ? 2 : 1))).filter((y) => !/^(chỗ|vé|suất|ghế|cho|ve|suat|ghe)$/i.test(y)).join(' '));
        continue;
      }
      if (i > 0 && /\bneu\b/.test(s) && /\b(con|co)\b/.test(f.slice(0, i).join(' '))) { res.strict = true; keep.push(w.filter((y, k) => f[k] !== 'neu' && k !== i).join(' ')); continue; }
      if (i > 0 && /^(duoc|on|ok|co|co suat|con)( suat| cho| ve)?$/.test(f.slice(0, i).join(' ')) ) { keep.push(w.slice(i + 1).join(' ')); continue; }
      keep.push(t);
    }
    res.main = keep.filter(Boolean).join(', ');
    return res;
  }
  // Xin gợi ý phim theo tuổi, thể loại muốn và không muốn, thời lượng, tiếng nói, phim mẫu
  function advice(s, U, p, mem, ctx) {
    if (!/\bphim\b|\bxem\b|\bbo nao\b|\bcoi\b/.test(s) || /\b(gia ve|don cua|ve cua)\b/.test(s) || (U.movies.length && !/\bgiong\b/.test(s))) return null;
    const like = /\b(giong|tuong tu|kieu nhu|nhu kieu|the loai nhu|gan giong)\b/.test(s) ? LIKE.find(([re]) => re.test(s)) : null, a = { any: [], not: [] };
    const NOT = /\b(?:khong (?:thich|muon xem|muon|phai|xem|can)|so|ghet|ngan|tru|dung|chan|khong chiu duoc|khong co)\s+(?:canh )?(?:xem |coi |the loai |phim |may |cac |la )*/g;
    let t = s, m;
    while ((m = NOT.exec(s))) { const rest = s.slice(m.index + m[0].length).split(' ').slice(0, 3).join(' '), g = GENRE.find(([, re]) => re.test(rest.split(' ').slice(0, 2).join(' '))); if (g) { a.not.push(g[0]); t = t.replace(rest.split(' ').slice(0, 2).join(' '), ' '); } }
    if (/\bso ma\b|\byeu tim\b|\byeu bong via\b/.test(s)) a.not.push('kinh di', 'giat gan');
    GENRE.forEach(([g, re]) => { if (re.test(t) && !a.not.includes(g) && !/so hai|so ma/.test(g)) a.any.push(g); });
    if (/\bvui\b/.test(t)) a.any.push('hai');
    if (like) { a.like = true; a.score = like[1]; a.any = [like[1][0]]; } else if (/\blang man\b|\bnguoi yeu\b|\bhen ho\b/.test(s) && !a.any.length) a.any = ['tinh cam'];
    a.any = uniq(a.any);
    if (/\b(phim|tieng) viet\b/.test(s)) a.viet = true;
    if (/\bkhong (can|phai|muon|thich) doc\b|\bchua biet (chu|doc)\b/.test(s)) a.noRead = true;
    if (U.maxMin) a.maxMin = U.maxMin; if (U.minMin) a.minMin = U.minMin;
    const topic = TOPIC.map((x, i) => (x[0].test(s) ? i : -1)).filter(i => i > -1); if (topic.length) { a.topic = topic; a.any = []; }
    if (/\b(ngan ngan|ngan thoi|ngan nhat)\b/.test(s)) a.short = /\bngan nhat\b/.test(s);
    if (U.age != null) a.age = U.age;
    const extra = a.not.length || a.viet || a.noRead || a.maxMin || a.minMin || like || topic.length || a.short || (U.ageSaid && (U.age >= 13 || a.any.length)) || (a.age != null && /\b(ca nha|ong ba|hop)\b/.test(s)) || (a.any.length && !p.genre), book = U.book && U.count && U.age != null;
    if (!extra && !book) return null;
    a.book = !!(U.book && U.count);
    return a;
  }

  // ================================================================ Chạy kế hoạch
  const EXTRA = (K, ctx, P, U) => ({
    *shownBest() { const l = K.mem.options.slice(), by = P.a.by, x = l.sort((y, z) => (by === 're' ? y.price.standard - z.price.standard || (y.time < z.time ? -1 : 1) : (y.date + y.time < z.date + z.time ? -1 : 1) * (/muon|tre|cuoi/.test(by) ? -1 : 1)))[0]; K.mem.hint = x.id; return K.out(K.T(`Suất ${by === 're' ? 'rẻ nhất' : /muon|tre|cuoi/.test(by) ? 'muộn nhất' : 'sớm nhất'} là ${K.showLine(x)}, ghế thường **${K.vnd(x.price.standard)}**, VIP ${K.vnd(x.price.vip)}, còn ${x.seats_free} ghế.`, `That is ${K.showLine(x)}: standard **${K.vnd(x.price.standard)}**, VIP ${K.vnd(x.price.vip)}, ${x.seats_free} seats left.`), { cards: [{ type: 'shows', items: [x] }], chips: [K.chip(K.T('Lấy suất đó', 'Take that one'))] }); },
    *shownTake() { const x = K.mem.options.find(y => y.id === P.a.id); K.fill({ count: U.count, seatType: U.seatType, position: U.position, combos: U.combos, noCombo: U.noCombo }); K.mem.hint = ''; return K.pickShow(x, K.T(`Suất ${K.showLine(x)}.`, `Showtime ${K.showLine(x)}.`)); },
    *tooYoung() {
      const m = K.movieBy(P.a.movie), g = NLU.plainOf(m.genre), l = K.moviePool({ age: P.a.age }).sort((x, y) => NLU.plainOf(y.genre).split(' ').filter(w => g.includes(w)).length - NLU.plainOf(x.genre).split(' ').filter(w => g.includes(w)).length).slice(0, 4);
      K.mem.frame = { age: P.a.age, ...(U.count ? { count: U.count } : {}), ...(U.dates[0] ? { date: U.dates[0].date, days: 1 } : {}), ...(U.cinemas[0] ? { cinema: U.cinemas[0] } : {}), ...(U.win.part ? { time: { from: PART[U.win.part][0], to: PART[U.win.part][1], part: U.win.part } } : {}) }; K.mem.ask = 'movie'; K.mem.options = l.map(x => ({ key: x.key }));
      return K.out(K.T(`**${K.name(m)}** dán nhãn ${m.age}, chỉ dành cho người từ đủ ${minAge(m)} tuổi. Rạp kiểm tra giấy tờ nên ${P.a.age} tuổi không vào được, mình không đặt phim này. Phim hợp với ${P.a.age} tuổi:`, `**${K.name(m)}** is rated ${m.age}, for ages ${minAge(m)} and over. Staff check ID, so I will not book it for age ${P.a.age}. Suitable movies:`), { cards: K.movieCards(l) });
    },
    *noCity() { const l = [...new Set((ctx.cinemas || []).map(c => c.city).filter(Boolean))], nm = P.a.city.replace(/\b\w/g, c => c.toUpperCase()), raw = realWords(P.text || U.text, P.a.city) || nm; if (U.movies.length || U.count) { K.mem.frame = { movie: U.movies[0] || '', count: U.count, ...(U.dates[0] ? { date: U.dates[0].date, days: 1 } : {}) }; K.mem.ask = 'place'; } return K.out(K.T(`Beta chưa có rạp ở ${raw}. Hiện có rạp ở ${l.join(', ')}. Bạn xem ở đâu?`, `Beta has no cinema in ${nm}. We are in ${l.join(', ')}. Where would you like to go?`), { chips: l.slice(0, 5).map(c => K.chip(c)) }); },
    *otherBrand() { const l = [...new Set((ctx.cinemas || []).map(c => c.city).filter(Boolean))]; if (U.movies.length || U.count) { K.mem.frame = { movie: U.movies[0] || '', count: U.count, ...(U.dates[0] ? { date: U.dates[0].date, days: 1 } : {}) }; K.mem.ask = 'place'; } return K.out(K.T('Web này chỉ bán vé rạp Beta, không đặt được ở rạp hãng khác. Bạn chọn nơi có rạp Beta nhé:', 'This site only sells tickets for Beta cinemas. Pick a place with a Beta cinema:'), { chips: l.slice(0, 5).map(c => K.chip(c)) }); },
    *noFilm() { const t = realWords(U.text, P.a.tail) || P.a.tail; K.mem.ask = 'movie'; K.mem.frame = {}; const l = K.moviePool({}); K.mem.options = l.map(m => ({ key: m.key })); return K.out(K.T(`Beta không có phim "${t}" lúc này. Các phim đang chiếu:`, `"${t}" is not showing at Beta now. Now showing:`), { cards: K.movieCards(l) }); },
    *past() { K.mem.frame = { movie: U.movies[0] || '', cinema: U.cinemas[0] || '', count: U.count, days: 1 }; K.mem.ask = 'date'; return K.out(K.T('Ngày đó đã qua rồi nên không đặt được nữa. Bạn xem hôm nay hay ngày mai?', 'That day has passed. Would you like today or tomorrow?'), { chips: [K.chip(K.T('Hôm nay', 'Today'), K.T('hôm nay', 'today')), K.chip(K.T('Ngày mai', 'Tomorrow'), K.T('ngày mai', 'tomorrow'))] }); }
  });
  // Lấy lại chữ có dấu khách đã gõ
  function realWords(text, plain) { const w = String(text).split(/\s+/), k = plain.split(' ').length; for (let i = 0; i + k <= w.length; i++) { const t = w.slice(i, i + k).join(' ').replace(/[.,?!"]+$/, ''); if (q(t) === plain || NLU.plainOf(t) === plain) return t; } return ''; }

  function drive(mem, ctx, K) {
    const P = mem.plan, view = { ...ctx, today: P.today, nowMin: P.nowMin, page: P.page, cinema: P.cinema, memMovie: P.movie }, U = read(P.text, view, P.base);
    if (P.a.budget) U.budget = P.a.budget;
    const all = { ...goals(U, K, view, P), ...EXTRA(K, view, P, U) }, it = all[P.kind]();
    let i = 0;
    try {
      let r = it.next();
      while (!r.done) {
        if (i < P.log.length) { r = it.next(P.log[i++]); continue; }
        const c = r.value;
        mem.wait = { kind: 'plan' };
        return K.out(c.say || '', { calls: [{ name: c.name, args: c.args, ...(c.wait ? { wait: c.wait } : {}) }] });
      }
      if (mem.plan === P) mem.plan = null;
      return r.value;
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      if (e.r.login) { P.log = P.log.slice(0, -1); return K.askLogin(K.T('Việc này cần đăng nhập. Bạn đăng nhập xong mình làm tiếp ngay.', 'Please log in first; I will continue right after.'), { type: 'plan' }); }
      mem.plan = null;
      return K.onError(e.r.fail, { kind: 'did' });
    }
  }
  function start(mem, ctx, K, x, full) {
    const page = ctx.page || {};
    mem.plan = { kind: x.kind, a: x.a, text: x.text, full: full || x.text, base: mem.frame ? JSON.parse(JSON.stringify(mem.frame)) : page.movie ? { movie: page.movie } : {}, movie: mem.movie, log: [], today: ctx.today, nowMin: ctx.nowMin, page: { movie: page.movie || '' }, cinema: ctx.cinema || '' };
    return drive(mem, ctx, K);
  }
  return {
    begin(text, p, mem, ctx, K) { mem.plan = null; const x = choose(text, p, mem, { ...ctx, memMovie: mem.movie }); return x ? start(mem, ctx, K, x, text) : null; },
    next(mem, results, ctx, K) { if (!mem.plan) return null; mem.plan.log.push(pack(results[results.length - 1] || { ok: false, error: '' })); return drive(mem, ctx, K); },
    resume(mem, ctx, K) { return mem.plan ? drive(mem, ctx, K) : null; },
    queued(mem, ctx, K) { const w = mem.queue; mem.queue = null; mem.frame = null; return start(mem, ctx, K, { kind: 'many', a: { list: w.list, i: w.i }, text: w.text }); },
    can(text, p, mem, ctx) { try { return !!choose(text, p, mem || {}, { ...ctx, memMovie: (mem || {}).movie }); } catch (e) { return false; } },
    choose
  };
});
