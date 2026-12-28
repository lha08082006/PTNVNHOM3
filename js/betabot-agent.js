// js/betabot-agent.js - Khung chat và vòng lặp agent của BetaBot
//   khách nhắn -> bộ não chọn công cụ -> chạy công cụ ngay trên trang -> trả kết quả cho bộ não -> ... -> trả lời
// Bộ não: AI (Gemini hoặc Claude) qua /api/agent khi máy chủ có khóa; không có khóa, hết hạn mức hoặc lỗi thì dùng js/betabot-brain.js.
// Toàn bộ trạng thái nằm trong sessionStorage nên BetaBot làm tiếp được sau khi chuyển trang:
//   phase: idle | thinking (đang chờ bộ não, giữ ev) | running (đang chạy calls[i]) | confirm (chờ khách bấm đồng ý)
// Hai chốt an toàn, bộ não nào cũng phải qua:
//   1. Công cụ risk 'confirm' và nút có hậu quả chỉ chạy khi khách bấm nút trên thẻ xác nhận.
//   2. Công cụ 'confirm' đang chạy mà trang tải lại thì coi là chưa rõ kết quả, không bao giờ tự chạy lần hai.
(function () {
  'use strict';
  const Tools = window.BetaBotTools, Defs = window.BetaBotToolDefs, Brain = window.BetaBotBrain;
  const KEY = 'BETABOT_V2', MAX_STEPS = 14, STALE = 30 * 60e3, MAX_LOG = 70;
  const Voice = window.BetaBotVoice, Privacy = window.BetaBotPrivacy;
  const lang = () => (window.BetaI18n && BetaI18n.lang === 'en' ? 'en' : 'vi');
  const T = (vi, en) => (lang() === 'en' ? en : vi);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  // ------------------------------------------------ Trạng thái
  const blank = () => ({ v: 2, open: false, size: 'norm', log: [], mem: null, chips: [], phase: 'idle', ev: null, calls: [], i: 0, results: [], steps: 0, confirm: null, ai: null, gate: false, aiOff: 0, pending: '', vault: {}, api: [], owed: [], last: '', voice: false, mute: false, needLogin: false, acted: false, at: 0 });
  let S = (() => { try { const s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return s && s.v === 2 ? { ...blank(), ...s } : blank(); } catch (e) { return blank(); } })();
  let run = 0;   // tăng lên là vòng lặp cũ tự dừng (khách bấm Dừng, nhắn câu mới, xóa cuộc trò chuyện)
  let leaving = false;
  function save() {
    S.at = Date.now();
    S.log = S.log.slice(-MAX_LOG);
    try { sessionStorage.setItem(KEY, JSON.stringify(S)); }
    catch (e) { S.api = []; S.owed = []; S.log = S.log.slice(-20); try { sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (e2) { /* trình duyệt chặn lưu: vẫn chat được trong trang này */ } }
  }

  // ------------------------------------------------ Ngữ cảnh gửi cho bộ não
  function pageContext() {
    const q = new URLSearchParams(location.search), path = location.pathname, m = /\/phim\/([^/?]+)/.exec(path), p = {};
    if (m) p.movie = decodeURIComponent(m[1]); else if (/movie-detail/.test(path)) p.movie = q.get('movie') || q.get('id') || '';
    if (/\/(seats|combo|checkout)(\.html)?$/.test(path) && q.get('showtime')) {
      p.showtime = q.get('showtime');
      const picked = [...document.querySelectorAll('.r i.s[data-id]')].map(e => e.dataset.id);
      p.seats = picked.length ? picked : (q.get('seats') || '').split(',').filter(Boolean);
    }
    if (/\/(order|ticket|gateway|refund|underpay|overpay|invoice)/.test(path)) p.order = q.get('code') || q.get('order') || '';
    return p;
  }
  async function context() {
    const [movies, cinemas, combos] = await Promise.all([Tools.movies(), Tools.cinemas(), Tools.combos()]);
    const now = new Date(Date.now() + 7 * 3600e3);
    let cinema = ''; try { cinema = localStorage.getItem('BETA_CINEMA') || ''; } catch (e) { /* không nhớ rạp */ }
    const u = (window.BetaAuth && Tools.loggedIn() && BetaAuth.cachedUser()) || {};
    return { movies, cinemas, combos, today: Tools.vnToday(), nowMin: now.getUTCHours() * 60 + now.getUTCMinutes(), pointShare: window.BetaCatalog && BetaCatalog.LOYALTY ? BetaCatalog.LOYALTY.MAX_SHARE : 0, lang: lang(), loggedIn: Tools.loggedIn(), name: String(u.full_name || '').trim().split(/\s+/).pop() || '', cinema, page: pageContext() };
  }

  // ------------------------------------------------ Bộ não
  async function api(body) {
    const r = await fetch(Tools.url('api/agent'), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status });
    return j;
  }
  async function useAI() {
    if (S.aiOff > Date.now()) return false;
    if (S.ai == null) { try { const r = await api(); S.ai = !!r.ai; S.gate = !!r.gate; } catch (e) { S.ai = false; S.aiOff = Date.now() + 10 * 60e3; } }
    return S.ai;
  }
  // Gemini gói miễn phí (gate): chỉ dùng khi khách từ đủ 18 tuổi bấm đồng ý, và chỉ cho câu mà bộ não có sẵn làm không trọn.
  // Nhờ vậy câu dễ vẫn trả lời ngay, lượt miễn phí để dành cho câu khó. Đã nói chuyện với AI rồi thì câu sau đi tiếp với AI để không mất mạch.
  const AI_KEY = 'BETA_AI_OK';
  const aiOk = () => { try { return localStorage.getItem(AI_KEY) || ''; } catch (e) { return ''; } };
  const setAiOk = (v) => { try { localStorage.setItem(AI_KEY, v); } catch (e) { /* trình duyệt chặn lưu: lần sau hỏi lại */ } S.aiSaid = v; };
  const plainReply = (say, chips) => ({ say, calls: [], chips: chips || [], cards: [] });
  // Trả { ai: có dùng AI cho lượt này không, ev: sự kiện (có thể là câu khách hỏi trước đó), r: câu trả lời ngay nếu phải hỏi khách }
  async function route(ev, ctx) {
    const text = ev.type === 'user' ? ev.text.trim() : '', cmd = /^(tắt|bật) ai$|^turn (off|on) ai$/i.exec(text.replace(/[.!]+$/, ''));
    if (cmd && await useAI() && S.gate) {
      const on = /bật|on/i.test(cmd[1] || cmd[2]);
      S.api = []; S.owed = []; S.vault = {};
      if (!on) { setAiOk('no'); return { ev, r: plainReply(T('Mình tắt AI rồi, từ giờ chỉ dùng cách có sẵn của web. Muốn bật lại thì nhắn "bật AI".', 'AI is off. I will only use the site\'s built-in rules. Say "turn on AI" to bring it back.')) }; }
      S.pending = '-'; return { ev, r: askConsent() };
    }
    if (S.pending && ev.type === 'user') {
      const yes = /^(đồng ý|dong y|mình đủ 18|i agree)/i.test(text), no = /^(không|khong|no\b)/i.test(text), was = S.pending;
      S.pending = '';
      if (yes || no) {
        setAiOk(yes ? 'yes' : 'no');
        if (was === '-') return { ev, r: plainReply(yes ? T('AI đã bật. Bạn cần mình làm gì?', 'AI is on. What can I do for you?') : T('Vậy mình làm bằng cách có sẵn nhé.', 'I will use the built-in rules, then.')) };
        S.last = was; ev = { type: 'user', text: was };
      }
    }
    if (!(await useAI())) return { ev, ai: false };
    if (!S.gate || S.api.length) return { ev, ai: true };
    const said = S.aiSaid || aiOk();
    if (ev.type !== 'user' || said === 'no' || !Brain.needsAI(S.mem, ev.text, ctx)) return { ev, ai: false };
    if (said === 'yes') return { ev, ai: true };
    S.pending = ev.text;
    return { ev, r: askConsent() };
  }
  const askConsent = () => plainReply(T('Câu này cần suy luận nên mình nhờ AI Gemini của Google. Google có thể đọc và dùng nội dung chat để cải thiện sản phẩm. Mình che số điện thoại, email, mã đơn trước khi gửi, bạn đừng nhắn thông tin riêng khác nhé. Bạn **từ đủ 18 tuổi** và đồng ý chứ?', 'This one needs reasoning, so I would use Google\'s Gemini AI. Google may read chats and use them to improve its products. I hide phone numbers, emails and order codes first; please do not share other private details. Are you **18 or older** and do you agree?'),
    [{ t: T('Đồng ý, mình đủ 18 tuổi', 'I agree, I am 18+'), s: T('Đồng ý, mình đủ 18 tuổi', 'I agree, I am 18+') }, { t: T('Không dùng AI', 'No AI'), s: T('Không dùng AI', 'No AI') }]);

  // Một lượt của AI. Lịch sử chỉ thêm vào cuối, không sửa: khối suy nghĩ gắn với đúng cuộc trò chuyện đã sinh ra nó.
  const recap = (log) => log.filter(x => x.r === 'u' || x.r === 'b').slice(-12).map(x => (x.r === 'u' ? 'Khách: ' : 'BetaBot: ') + x.t).join('\n').slice(0, 4000);
  async function askAI(ev, ctx) {
    const body = { context: { today: ctx.today, now: String(Math.floor(ctx.nowMin / 60)).padStart(2, '0') + ':' + String(ctx.nowMin % 60).padStart(2, '0'), lang: ctx.lang, logged_in: ctx.loggedIn, cinema: ctx.cinema, page: { ...Tools.pageInfo(), ...ctx.page } } };
    body.event = ev.type === 'user' ? { text: ev.text } : ev.type === 'login' ? { login: true } : {};
    if (S.owed.length) body.event.results = S.owed.map((o, i) => { const r = (ev.results || S.results)[i]; return { id: o.id, ...(r ? { ok: r.ok, data: r.data, error: r.error, code: r.code, declined: r.declined } : { ok: false, error: 'Chưa chạy: khách đã dừng hoặc bước trước không xong' }) }; });
    if (JSON.stringify(S.api).length > 220000) {   // quá dài: mở cuộc trò chuyện mới, mang theo tóm tắt phần khách nhìn thấy
      S.api = []; delete body.event.results;
      body.recap = recap(S.log);
      if (!body.event.text && !body.event.login) body.event.text = S.last;
    }
    if (!S.api.length && !body.recap && S.log.filter(x => x.r === 'u').length > 1) body.recap = recap(S.log.slice(0, -1));
    const u = (window.BetaAuth && ctx.loggedIn && BetaAuth.cachedUser()) || {}, hidden = Privacy.veil(body, S.vault, u.full_name);
    hidden.messages = S.api;
    if (S.gate) hidden.adult_ok = true;
    const r = await api(hidden);
    S.api = S.api.concat(r.append);
    r.text = Privacy.unveil(r.text, S.vault); r.calls = Privacy.unveil(r.calls || [], S.vault);
    S.owed = (r.calls || []).map(c => ({ id: c.id }));
    const show = (r.calls || []).find(c => c.name === 'show_choices'), a = (show && show.args) || {}, cards = [];
    const mv = (a.movie_keys || []).map(k => ctx.movies.find(m => m.key === k)).filter(Boolean);
    if (mv.length) cards.push({ type: 'movies', items: mv.map(m => ({ key: m.key, title: m.shortTitle || m.title, poster: m.poster, age: m.age, genre: m.genre, duration_min: m.duration_min })) });
    const st = (a.showtime_ids || []).map(id => (S.shows || {})[id]).filter(Boolean);
    if (st.length) cards.push({ type: 'shows', items: st });
    // Chỉ còn lệnh hiện lựa chọn thì hết lượt: kết quả của nó gửi kèm câu tiếp theo của khách
    const calls = (r.calls || []).filter(c => c.name !== 'show_choices');
    S.results = [];
    if (show && !calls.length) S.results = [{ ok: true, data: { shown: true } }];
    return { say: r.text, calls: (r.calls || []).length && calls.length ? r.calls : [], chips: (a.buttons || []).map(t => ({ t, s: t })), cards };
  }

  async function think(ev) {
    const me = ++run;
    S.phase = 'thinking'; S.ev = ev; S.calls = []; S.confirm = null;
    if (ev.type === 'user') { S.steps = 0; S.acted = false; S.last = ev.text; }
    save(); paint();
    let r, ctx;
    try {
      ctx = await context();
      if (me !== run) return;
      const way = await route(ev, ctx);
      if (me !== run) return;
      if (way.ev !== ev) { ev = way.ev; S.ev = ev; save(); }
      r = way.r;
      if (way.ai) {
        try { r = await askAI(ev, ctx); } catch (e) {
          if (me !== run) return;
          // Máy chủ AI bận hoặc hết hạn mức: chuyển sang bộ não có sẵn, 10 phút sau thử lại
          S.aiOff = Date.now() + 10 * 60e3; S.api = []; S.owed = [];
          if (ev.type === 'results') ev = S.acted ? null : { type: 'user', text: S.last };
        }
      }
      if (me !== run) return;
      if (!r && ev && ev.type === 'user' && Voice) ev = { ...ev, text: Voice.fix(ev.text, t => window.BetaBotNLU.parse(t, ctx)) };
      if (!r) r = ev ? Brain.step(S.mem, ev, ctx) : { say: T('Mình làm xong các bước ở trên rồi. Bạn cần gì tiếp không?', 'The steps above are done. Anything else?'), calls: [], chips: [], cards: [], mem: S.mem };
    } catch (e) {
      if (me !== run) return;
      r = { say: T('Mình chưa tải được dữ liệu, có thể mạng đang yếu. Bạn thử lại nhé.', 'I could not load the data; the connection may be weak. Please try again.'), calls: [], chips: S.last ? [{ t: T('Thử lại', 'Try again'), s: S.last }] : [], cards: [] };
    }
    if (r.mem) S.mem = r.mem;
    if (S.voice && phone()) S.size = r.cards.length ? 'norm' : 'mini';   // đang nói chuyện: chừa chỗ cho khách nhìn trang
    if (r.say || r.cards.length) S.log.push({ r: 'b', t: r.say, cards: r.cards });
    S.chips = r.chips || [];
    S.ev = null;
    if (r.calls.length && S.steps + r.calls.length > MAX_STEPS) {
      S.log.push({ r: 'b', t: T('Việc này nhiều bước quá nên mình tạm dừng ở đây. Bạn nói rõ hơn một chút, hoặc gặp nhân viên nhé.', 'This is taking many steps, so I paused. Please be more specific, or talk to our staff.') });
      r.calls = [];
    }
    if (!r.calls.length) { S.phase = 'idle'; S.calls = []; save(); paint(true); readOut(S.log[S.log.length - 1]); return; }
    S.phase = 'running'; S.calls = r.calls; S.i = 0; S.results = [];
    save(); paint(true);
    return exec(me);
  }

  // ------------------------------------------------ Chạy công cụ
  const defOf = (c) => Defs.byName[c.name] || {};
  function stepLabel(c) {
    const d = defOf(c), a = c.args || {}, base = T(d.vi, d.en) || c.name;
    if (c.name === 'open_page') { const p = Defs.PAGES[a.page]; return p ? T('Mở ' + p.vi, 'Opening ' + p.en) : base; }
    if (c.name === 'open_booking') return a.step === 'checkout' ? T('Mở bước thanh toán', 'Opening checkout') : a.step === 'combo' ? T('Mở bước bắp nước', 'Opening snacks') : T('Chọn ghế ', 'Selecting ') + (a.seats || []).join(', ');
    if (c.name === 'click' || c.name === 'fill') return base + (a.label ? ' “' + a.label + '”' : '');
    return base;
  }
  async function exec(me) {
    while (S.i < S.calls.length) {
      const c = S.calls[S.i], d = defOf(c);
      if (c.name === 'show_choices') { S.results.push({ name: c.name, args: c.args, ok: true, data: { shown: true } }); S.i++; continue; }
      if (d.risk === 'confirm' || Tools.isRisky(c.name, c.args)) {
        const bad = Defs.validate(c.name, c.args);
        const p = bad ? { ok: false, code: 'bad_args', error: bad } : await Tools.preview(c.name, c.args, T);
        if (me !== run) return;
        if (!p.ok) { if (finish(c, p)) return next(me); continue; }
        S.phase = 'confirm'; S.confirm = p.data; if (S.size === 'mini') S.size = 'norm';
        save(); paint(true);
        const b = $('.bb-confirm .bb-yes'); if (b) b.focus({ preventScroll: true });
        const sum = S.confirm.lines.find(l => l[2]);
        speak(S.confirm.title + (sum ? ' ' + sum[0] + ' ' + sum[1] + '. ' : ' ') + T('Bạn xem lại rồi bấm nút trên màn hình để đồng ý.', 'Please check, then press the button on the screen to agree.'));
        return;
      }
      if (await act(c, d, me)) return;
    }
    return next(me);
  }
  // Chạy một lệnh. Trả true khi vòng lặp phải dừng ở đây (đang chuyển trang, khách đã dừng, hoặc đã báo kết quả)
  async function act(c, d, me, seen) {
    const s = { r: 's', t: stepLabel(c), st: 'run' };
    S.log.push(s); S.steps++; S.phase = 'running'; S.running = d.risk || 'act';
    if (d.risk !== 'read') { S.acted = true; if (phone()) S.size = 'mini'; }
    save(); paint(true);
    if (c.wait) await wait(Math.min(c.wait, 5000));   // máy chủ vừa báo bận: nghỉ một chút rồi thử lại
    if (me !== run) return true;
    const r = await Tools.run(c.name, c.args, seen);
    if (me !== run) return true;
    if (r.ok && r.data && r.data.showtimes) { S.shows = {}; r.data.showtimes.concat(r.data.alternatives || []).forEach(x => { S.shows[x.id] = x; }); }
    s.st = r.ok ? 'ok' : 'bad';
    const stop = finish(c, r);
    if (r.go) { S.navigated = true; save(); paint(true); if (await go(r.go)) return true; S.navigated = false; }
    if (stop) { next(me); return true; }
    return false;
  }
  // Ghi kết quả; lệnh lỗi thì bỏ các lệnh sau (chúng dựa vào lệnh này)
  function finish(c, r) {
    S.results.push({ name: c.name, args: c.args, ok: !!r.ok, data: r.data, error: r.error, code: r.code, ...(r.declined ? { declined: true } : {}), ...(r.nearby ? { data: { nearby: r.nearby } } : {}) });
    S.i++; S.running = '';
    if (r.code === 'need_login') S.needLogin = true;
    if (!r.ok) S.i = S.calls.length;
    save();
    return !r.ok;
  }
  function next(me) { if (me !== run) return; return think({ type: 'results', results: S.results }); }
  // Trả true khi trang sắp được thay; chỉ đổi phần # thì trang vẫn ở lại
  async function go(to) {
    if (to === 'back' || to === 'reload') { leaving = true; await wait(250); if (to === 'back') history.back(); else location.reload(); return true; }
    const u = new URL(to, location.href), here = new URL(location.href);
    if (u.pathname + u.search === here.pathname + here.search) { location.hash = u.hash; await wait(200); return false; }
    leaving = true;
    await wait(250);   // đủ để khách đọc bước vừa làm
    location.href = u.href;
    return true;
  }
  async function answer(yes) {
    if (S.phase !== 'confirm') return;
    const me = ++run, c = S.calls[S.i], d = defOf(c), seen = S.confirm && S.confirm.seen;
    S.confirm = null;
    if (!yes) { S.log.push({ r: 's', t: stepLabel(c) + T(': bạn chưa đồng ý', ': not confirmed'), st: 'bad' }); finish(c, { ok: false, declined: true, code: 'declined', error: 'Khách không đồng ý' }); return next(me); }
    if (await act(c, d, me, seen)) return;
    return exec(me);
  }

  // Trang mới vừa mở (hoặc khách tải lại trang): làm tiếp việc đang dở
  async function resume() {
    render();
    if (S.voice && (S.open || inline) && !tucked) voiceOn(false);   // không nghe ở trang đăng nhập
    if (S.phase !== 'idle' && Date.now() - S.at > STALE) { S.phase = 'idle'; S.confirm = null; S.calls = []; }
    const me = ++run;
    if (inline && !S.log.length) greet();
    if (S.phase === 'running') {
      const c = S.calls[S.i];
      if (S.navigated) { S.navigated = false; const last = S.results[S.results.length - 1]; if (last && last.data) last.data = { ...last.data, now_on: Tools.pageInfo() }; }
      else if (c && S.running) {
        // Trang đổi trong lúc lệnh đang chạy
        const s = S.log.filter(x => x.r === 's').pop();
        if (S.running === 'confirm') { if (s) s.st = 'bad'; finish(c, { ok: false, code: 'unknown', error: T('Trang tải lại giữa chừng nên mình chưa rõ việc này đã xong chưa. Bạn xem lại trong Tài khoản, mục Lịch sử đơn trước khi thử lại', 'The page reloaded midway, so I am not sure this went through. Check My account, Orders before trying again') }); }
        else if (S.running === 'act') { if (s) s.st = 'ok'; finish(c, { ok: true, data: { page_changed: true, now_on: Tools.pageInfo() } }); }
      }
      save(); paint(true);
      await wait(500);   // trang tự tải dữ liệu, đợi nội dung lên rồi mới đọc hoặc bấm tiếp
      if (me !== run) return;
      const seat = document.querySelector('.r i.s[data-id]');   // đang ở sơ đồ ghế: cho khách thấy ghế vừa chọn
      if (seat && !inline) seat.scrollIntoView({ block: 'center', inline: 'center' });
      return exec(me);
    }
    if (S.phase === 'thinking' && S.ev) return think(S.ev);
    if (Tools.loggedIn() && (S.needLogin || (S.mem && S.mem.ask === 'login'))) {
      S.needLogin = false;
      if (S.api.length || (S.mem && S.mem.resume)) return think({ type: 'login' });
    }
    save(); paint();
  }

  // ------------------------------------------------ Giọng nói (js/betabot-voice.js)
  // Bật micro là trò chuyện rảnh tay: nói xong BetaBot làm luôn, nói chen vào để sửa, sang trang khác vẫn nghe tiếp.
  // Lệnh có hậu quả vẫn phải bấm nút trên thẻ: nghe nhầm hoặc người bên cạnh nói không thể đặt hay hủy vé.
  let ears = null, back = false, heardCtx = null;
  const WHY = {
    denied: ['Trình duyệt đang chặn micro. Bạn bấm biểu tượng ổ khóa cạnh địa chỉ web, cho phép Micro rồi thử lại, hoặc gõ chữ như bình thường.', 'Your browser is blocking the microphone. Allow it from the lock icon next to the address, or just type.'],
    nomic: ['Máy của bạn chưa có micro nào dùng được. Bạn gõ chữ giúp mình nhé.', 'No working microphone was found. Please type instead.'],
    network: ['Mạng yếu nên mình chưa nghe được. Bạn thử lại sau hoặc gõ chữ nhé.', 'The connection is too weak for voice. Try again later or type.'],
    unsupported: ['Trình duyệt này chưa nghe được giọng nói. Bạn mở web bằng Chrome hoặc Safari, hoặc gõ chữ nhé.', 'This browser cannot recognize speech. Open the site in Chrome or Safari, or type.'],
    quiet: ['Lâu không nghe bạn nói nên mình tắt micro rồi. Muốn nói tiếp thì bấm nút micro.', 'I turned the microphone off after a while of silence. Press it to talk again.']
  };
  function hear(text) {
    const t = text.toLowerCase().replace(/[.!?,]/g, '').trim(), busy = S.phase === 'thinking' || S.phase === 'running';
    if (t.length < 2 && !/\d/.test(t)) return;
    if (/^(đọc|nói|nhắc) lại( đi| giúp mình| câu vừa rồi| xem nào)?$|^(repeat( that)?|say (that|it) again)$/.test(t)) return readOut(S.log.filter(x => x.r === 'b').pop(), true);
    const pace = /^(?:nói|đọc) (chậm|nhanh)(?: lại| lên| hơn| thôi| một chút| chút)*(?: đi)?$|^(?:speak )?(slower|faster)$/.exec(t);
    if (pace) { const slow = /chậm|slower/.test(pace[0]); setRate(rate() + (slow ? -0.2 : 0.2)); return speak(slow ? T('Mình nói chậm lại rồi nhé.', 'Speaking slower now.') : T('Mình nói nhanh hơn rồi nhé.', 'Speaking faster now.')); }
    if (/^(tắt tiếng|im lặng|(đừng|không cần|khỏi) (đọc|nói)( nữa)?|mute)( đi)?$/.test(t)) { S.mute = true; ears.hush(); save(); return paint(); }
    if (/^(bật tiếng|đọc (tiếp|to lên)|nói tiếp|unmute)( đi)?$/.test(t)) { S.mute = false; save(); paint(); return speak(T('Mình đọc câu trả lời tiếp nhé.', 'I will read replies again.')); }
    if (/^(tắt|ngừng|dừng) (mic|micro|nghe|giọng nói)( đi)?$|^(stop listening|turn off (the )?mic(rophone)?)$/.test(t)) return voiceOff();
    if (busy && /^(dừng|dừng lại|khoan|khoan đã|thôi dừng( lại)?|stop|wait)( đi)?$/.test(t)) return stop();
    if (S.phase === 'confirm') {
      if (/^(không|chưa|thôi|để sau|khoan|không đồng ý|no|not now)(?: (?:đâu|đi|nhé|nha|ạ|em|bạn|cần|muốn|đặt|hủy|đơn|vé|này|nữa|đã|vội|đồng ý|thanks?|thank you))*$/.test(t)) return answer(false);
      if (/^(có|ok|ừ|đồng ý|được|đúng|chốt|đặt|hủy|xác nhận|yes|agree|confirm)(?: (?:đi|nhé|nha|ạ|em|bạn|rồi|luôn|mà|vậy|đặt|hủy|chốt|đơn|vé|này|ok|đồng ý|đúng|xác nhận|please|order|it|this))*$/.test(t)) return speak(T('Việc này cần bạn tự bấm nút trên màn hình.', 'Please press the button on the screen for this one.'));
    }
    send(text);
  }
  // Điểm hiểu được của một cách nghe: nhận ra phim, rạp, giờ, số người thì nhiều điểm
  function score(text) {
    if (!heardCtx) return 0;
    const p = window.BetaBotNLU.parse(text, heardCtx);
    return (p.movie ? 4 : 0) + (p.cinema || p.city ? 2 : 0) + (p.time ? 1 : 0) + (p.date ? 1 : 0) + (p.count ? 1 : 0) + (p.seats ? 2 : 0) + (p.intents.length ? 1 : 0) + (p.yes || p.no || p.page || p.number || p.ordinal ? 1 : 0) + (p.combos || p.noCombo ? 1 : 0) + (p.seatType || p.position ? 1 : 0) + (p.genre || p.code ? 1 : 0);
  }
  function voiceOn(touched) {
    if (!Voice || !Voice.supported) return;
    if (!ears) ears = Voice.create({
      interim: (t) => { const q = $('#bb-q'); if (t || q.dataset.heard) { q.value = t; q.dataset.heard = t ? '1' : ''; q.scrollLeft = q.scrollWidth; } },
      final: (t) => { const q = $('#bb-q'); q.value = ''; q.dataset.heard = ''; hear(t); },
      state: () => paint(),
      error: (why) => { S.voice = false; S.log.push({ r: 'b', t: T(...WHY[why]) }); save(); paint(true); },
      resumed: () => back,
      barge: () => !matchMedia('(pointer: coarse)').matches,
      score,
      clean: (t) => Voice.spoken(t, heardCtx),
      unsure: () => speak(T('Mình nghe chưa rõ, bạn nói lại giúp mình nhé.', 'I did not catch that. Please say it again.'))
    });
    back = !touched;   // tự nghe lại sau khi chuyển trang: trình duyệt có thể đòi chạm micro lần nữa
    S.voice = true;
    if (touched && phone()) S.size = 'mini';
    try { if (touched && !localStorage.getItem('BETA_VOICE_NOTE')) { localStorage.setItem('BETA_VOICE_NOTE', '1'); S.log.push({ r: 'b', t: T('Mình đang nghe, bạn cứ nói tự nhiên, ví dụ "đặt hai vé tối mai ở Mỹ Đình", hoặc "hiện số" để bấm nút bằng số. Trình duyệt đổi giọng nói thành chữ, có thể qua máy chủ của Google hoặc Apple. Web không lưu âm thanh.', 'I am listening. Say something like "two tickets tomorrow night", or "show numbers" to press buttons by number. Your browser turns speech into text, possibly through Google or Apple servers. This site stores no audio.') }); } } catch (e) { /* trình duyệt chặn lưu */ }
    context().then(c => { heardCtx = c; }).catch(() => { /* chưa chấm điểm được: dùng cách nghe đầu tiên */ });
    save(); paint(true);
    ears.start(lang() === 'en' ? 'en-US' : 'vi-VN', touched);
  }
  function voiceOff() { S.voice = false; if (ears) ears.stop(); save(); paint(); }
  function mic() {
    if (!S.voice || !ears || ears.state() === 'blocked' || ears.state() === 'off') return voiceOn(true);
    if (ears.hush()) return;   // đang đọc: chạm để ngắt lời và nói luôn
    voiceOff();
  }
  const rate = () => { try { return Number(localStorage.getItem('BETA_VOICE_RATE')) || 1.1; } catch (e) { return 1.1; } };
  const setRate = (v) => { try { localStorage.setItem('BETA_VOICE_RATE', String(Math.round(Math.min(1.7, Math.max(0.7, v)) * 10) / 10)); } catch (e) { /* trình duyệt chặn lưu */ } };
  function speak(t, force) { if (S.voice && (!S.mute || force) && ears) ears.speak(t, rate()); }
  function readOut(x, force) {
    if (!x || x.r !== 'b') return;
    const shows = ((x.cards || []).find(c => c.type === 'shows') || { items: [] }).items.slice(0, 3), movies = ((x.cards || []).find(c => c.type === 'movies') || { items: [] }).items.slice(0, 3);
    speak(x.t + (shows.length ? ' ' + shows.map(s => s.time + ' ' + s.cinema).join(', ') + '.' : movies.length ? ' ' + movies.map(m => m.title).join(', ') + '.' : ''), force);
  }

  function stop() {
    if (S.phase === 'idle') return;
    run++;
    S.log.filter(x => x.st === 'run').forEach(x => { x.st = 'bad'; });
    S.phase = 'idle'; S.confirm = null; S.calls = []; S.ev = null; S.running = '';
    if (S.mem) S.mem.wait = null;
    S.log.push({ r: 'b', t: T('Mình dừng rồi. Bạn muốn làm gì tiếp?', 'Stopped. What next?') });
    S.chips = [{ t: T('Đặt vé tiếp', 'Continue booking'), s: T('Đặt vé tiếp', 'Continue booking') }].filter(() => S.mem && S.mem.frame);
    save(); paint(true); focus();
  }
  // "Hiện số": mỗi nút đang thấy trên trang có một số, khách nói hoặc gõ số là BetaBot bấm nút đó.
  // Nút có hậu quả vẫn qua thẻ xác nhận như khi khách nhờ bấm bằng tên. Trả câu thay thế, '' nếu đã xử lý xong, null nếu không liên quan.
  const NUM = { 'một': 1, 'hai': 2, 'ba': 3, 'bốn': 4, 'tư': 4, 'năm': 5, 'sáu': 6, 'bảy': 7, 'tám': 8, 'chín': 9, 'mười': 10 };
  function byNumber(text) {
    const t = text.toLowerCase().replace(/[.!?,]/g, '').trim(), say = (a) => { S.log.push({ r: 'u', t: text }, { r: 'b', t: a }); S.chips = []; save(); paint(true); speak(a); return ''; };
    if (/^(hiện|hiển thị|đánh|cho (mình )?(xem|hiện)|bật)( các| mấy)? số( lên| đi| ra)?( các nút| nút)?$|^show (the )?numbers$/.test(t)) {
      if (inline) return say(T('Ở trang này mình không có nút nào để đánh số. Bạn mở trang khác rồi nói "hiện số" nhé.', 'There is nothing to number on this page. Open another page, then say "show numbers".'));
      if (phone()) { S.size = 'mini'; paint(); }
      const n = Tools.mark();
      return say(n ? T('Mỗi nút trên trang có một số rồi. Bạn đọc số nào mình bấm nút đó, nói "ẩn số" để tắt.', 'Every button now has a number. Say one and I will press it, or "hide numbers".') : T('Mình chưa thấy nút nào trên màn hình.', 'I see no buttons on the screen.'));
    }
    if (!Tools.marking()) return null;
    if (/^(ẩn|tắt|bỏ)( các| mấy)? số( đi)?$|^hide (the )?numbers$/.test(t)) { Tools.unmark(); return say(T('Mình ẩn số rồi.', 'Numbers hidden.')); }
    const m = /^(?:(?:bấm|chọn|nhấn|mở|press|click)(?: vào)? )?(?:(?:nút |cái )?(?:số|number) )?(\d{1,2}|[a-zăâêôơưđà-ỹ]+)(?: đi)?$/.exec(t), n = m && (Number(m[1]) || NUM[m[1]]);
    if (!n) { if (!/^(cuộn|kéo|lướt|lên|xuống|scroll)/.test(t)) Tools.unmark(); return null; }
    const x = Tools.markOf(n);
    if (!x) return say(T('Không có số ' + n + ' trên màn hình.', 'There is no number ' + n + ' on the screen.'));
    Tools.unmark();
    return T('Bấm', 'Press') + ' “' + x.label.replace(/[“”]/g, '"') + '” (' + x.ref + ')';
  }
  // id: mã suất khi khách bấm thẻ suất chiếu, chỉ bộ não thấy
  function send(text, id) {
    text = String(text || '').trim().slice(0, 600);
    if (!text || leaving) return;
    const num = S.phase === 'confirm' ? null : byNumber(text);
    if (num === '') return;
    if (num) { const ref = / \((e\d+)\)$/.exec(num); text = num.slice(0, ref.index); id = ref[1]; }
    S.log.filter(x => x.st === 'run').forEach(x => { x.st = 'bad'; });
    if (S.phase === 'confirm' && S.mem) S.mem.wait = null;
    if (S.size === 'mini' && !S.voice) S.size = 'norm';
    S.log.push({ r: 'u', t: text });
    // Gõ "thử lại" sau khi mất mạng: làm lại câu trước, giống bấm nút
    const again = /^(thử lại|thu lai|try again|retry)[\s.!]*$/i.test(text) && S.chips.find(c => c.s && c.t === T('Thử lại', 'Try again'));
    if (again) return think({ type: 'user', text: again.s });
    return think({ type: 'user', text: id ? text + ' (' + id + ')' : text });
  }
  function greet() { const r = Brain.step(null, { type: 'greet' }, { movies: [], cinemas: [], combos: {}, today: Tools.vnToday(), nowMin: 0, lang: lang(), loggedIn: Tools.loggedIn(), name: '', page: pageContext() }); S.log.push({ r: 'b', t: r.say, cards: [] }); S.chips = r.chips; }
  function reset() { run++; const { open: o, voice, mute } = S; S = blank(); Object.assign(S, { open: o, voice, mute }); greet(); save(); paint(); focus(); }

  // ------------------------------------------------ Khung chat
  // Trang đăng nhập: thu khung chat về nút nổi để không che ô nhập; đăng nhập xong khung tự hiện lại ở trang sau
  let tucked = /\/(auth|login|register)(\.html)?$/.test(location.pathname);
  let root = null, inline = null, shown = 0;
  const $ = (q) => root && root.querySelector(q);
  const phone = () => !inline && matchMedia('(max-width: 640px)').matches;
  const rich = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  const icon = (n) => '<i class="' + n + '" aria-hidden="true"></i>';

  function render() {
    if (root) return;
    inline = document.getElementById('betabot-inline');
    root = document.createElement('section');
    root.id = 'betabot-root';
    root.className = 'bb' + (inline ? ' bb-inline' : '');
    root.setAttribute('data-no-i18n', '');
    root.setAttribute('aria-label', T('Trò chuyện với BetaBot', 'Chat with BetaBot'));
    const btn = (cls, ic, l) => `<button type="button" class="bb-ic ${cls}" aria-label="${l}" title="${l}">${icon(ic)}</button>`;
    root.innerHTML = `<div class="bb-head"><img src="${Tools.url('images/betabot-avatar.webp')}" alt="" width="36" height="36">
        <div class="bb-who">${inline ? '<h1>BetaBot</h1>' : '<b>BetaBot</b>'}<span class="bb-state" role="status"></span></div>
        ${btn('bb-mute', 'ph-speaker-high', T('Tắt đọc câu trả lời', 'Mute replies'))}
        <button type="button" class="bb-stop" hidden>${T('Dừng', 'Stop')}</button>
        ${btn('bb-new', 'ph-arrows-clockwise', T('Bắt đầu lại', 'Start over'))}${inline ? '' : btn('bb-size', 'ph-caret-down', T('Phóng to, thu nhỏ', 'Resize')) + btn('bb-close', 'ph-x', T('Đóng', 'Close'))}</div>
      <div class="bb-log" role="log" aria-live="polite" tabindex="0" aria-label="${T('Nội dung trò chuyện', 'Conversation')}"></div>
      <div class="bb-chips"></div>
      <form class="bb-in"><label class="sr-only" for="bb-q">${T('Nhắn BetaBot', 'Message BetaBot')}</label>
        <input id="bb-q" type="text" autocomplete="off" maxlength="600" enterkeyhint="send" placeholder="${T('Nhờ BetaBot việc gì đó', 'Ask BetaBot to do something')}">
        ${Voice && Voice.supported ? `<button type="button" class="bb-mic" aria-pressed="false">${icon('ph-microphone')}</button>` : ''}
        <button type="submit" aria-label="${T('Gửi', 'Send')}">${icon('ph-paper-plane-right')}</button></form>`;
    (inline || document.body).appendChild(root);
    if (inline) S.open = true;
    $('form').onsubmit = (e) => { e.preventDefault(); const q = $('#bb-q'), t = q.value; q.value = ''; send(t); };
    $('.bb-stop').onclick = stop;
    if ($('.bb-mic')) $('.bb-mic').onclick = mic;
    $('.bb-mute').onclick = () => { S.mute = !S.mute; if (S.mute && ears) ears.hush(); save(); paint(); };
    $('#bb-q').addEventListener('input', (e) => { e.target.dataset.heard = ''; });
    $('.bb-new').onclick = reset;
    if (!inline) {
      $('.bb-close').onclick = close;
      $('.bb-size').onclick = () => { S.size = S.size === 'tall' ? 'norm' : S.size === 'mini' ? 'norm' : 'tall'; save(); paint(); toEnd(); };
      root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
      $('#bb-q').addEventListener('focus', () => { if (S.size === 'mini') { S.size = 'norm'; save(); paint(); } });
      // Bàn phím điện thoại đẩy lên: khung chat nằm ngay trên bàn phím
      if (window.visualViewport) { const fit = () => { const v = visualViewport, up = Math.max(0, innerHeight - v.height - v.offsetTop); root.style.setProperty('--bb-kb', (up > 80 ? up : 0) + 'px'); root.style.setProperty('--bb-vh', v.height + 'px'); }; visualViewport.addEventListener('resize', fit); visualViewport.addEventListener('scroll', fit); fit(); }
    }
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-say]'); if (b) return send(b.dataset.say, b.dataset.id);
      const y = e.target.closest('.bb-yes,.bb-no'); if (y) return answer(y.classList.contains('bb-yes'));
    });
    paint();
  }

  function cardHtml(c) {
    if (c.type === 'movies') return '<div class="bb-movies">' + c.items.map(m => `<button type="button" data-say="${esc(m.title)}"><img src="${esc(Tools.url(m.poster || 'images/logo-official.png'))}" alt="" loading="lazy" width="96" height="136"><b>${esc(m.title)}</b><small>${esc([m.age, m.duration_min ? m.duration_min + T(' phút', ' min') : ''].filter(Boolean).join(', '))}</small></button>`).join('') + '</div>';
    const many = new Set(c.items.map(s => s.movie_key)).size > 1, days = new Set(c.items.map(s => s.date)).size > 1;
    return '<div class="bb-shows">' + c.items.map(s => `<button type="button" data-say="${esc(sayShow(s))}" data-id="${esc(s.id)}"><b>${esc(s.time)}</b><span>${many ? '<em>' + esc(s.movie) + '</em>' : ''}${esc(s.cinema)}${days ? ', ' + esc(s.date.slice(8) + '/' + s.date.slice(5, 7)) : ''}</span><small>${s.seats_free} ${T('ghế trống', 'seats left')}</small></button>`).join('') + '</div>';
  }
  const sayShow = (s) => T(`Suất ${s.time} ngày ${s.date.slice(8)}/${s.date.slice(5, 7)}, ${s.movie}, ${s.cinema}`, `${s.time} on ${s.date.slice(8)}/${s.date.slice(5, 7)}, ${s.movie}, ${s.cinema}`);
  function confirmHtml(c) {
    return `<div class="bb-confirm" role="group" aria-label="${esc(c.title)}"><b>${esc(c.title)}</b><dl>${c.lines.map(l => `<div${l[2] ? ' class="sum"' : ''}><dt>${esc(l[0])}</dt><dd>${esc(l[1])}</dd></div>`).join('')}</dl>${c.note ? `<p>${esc(c.note)}</p>` : ''}${c.terms ? `<p>${T('Bấm đồng ý là bạn chấp nhận', 'By agreeing you accept the')} <a href="${Tools.url('policy.html')}" target="_blank" rel="noopener">${T('điều khoản và chính sách hủy vé', 'terms and cancellation policy')}</a>.</p>` : ''}
      <div class="bb-row"><button type="button" class="bb-yes${c.danger ? ' danger' : ''}">${esc(c.yes)}</button><button type="button" class="bb-no">${T('Chưa, để sau', 'Not now')}</button></div></div>`;
  }
  function itemHtml(x) {
    if (x.r === 'u') return `<div class="bb-u">${esc(x.t)}</div>`;
    if (x.r === 's') return `<div class="bb-s ${x.st}">${icon(x.st === 'ok' ? 'ph-check' : x.st === 'bad' ? 'ph-x' : 'ph-circle')}<span>${esc(x.t)}</span></div>`;
    return `<div class="bb-b">${x.t ? '<p>' + rich(x.t) + '</p>' : ''}${(x.cards || []).map(cardHtml).join('')}</div>`;
  }
  function paint(end) {
    if (!root) return;
    const busy = S.phase === 'thinking' || S.phase === 'running', open = (S.open && !tucked) || !!inline;
    root.hidden = !open;
    root.dataset.size = S.size;
    document.body.classList.toggle('bb-open', open && !inline);
    const ear = S.voice && ears ? ears.state() : 'off', mc = $('.bb-mic');
    if (mc) {
      const l = ear === 'blocked' ? T('Chạm để nói tiếp', 'Tap to keep talking') : ear === 'speaking' ? T('Ngắt lời và nói', 'Interrupt and talk') : S.voice ? T('Tắt micro', 'Turn microphone off') : T('Nói với BetaBot', 'Talk to BetaBot');
      mc.dataset.ear = ear; mc.title = l; mc.setAttribute('aria-label', l); mc.setAttribute('aria-pressed', String(ear === 'listening' || ear === 'speaking'));
    }
    $('#bb-q').placeholder = ear === 'listening' ? T('Đang nghe, bạn nói đi', 'Listening, go ahead') : ear === 'blocked' ? T('Chạm micro để nói tiếp', 'Tap the mic to keep talking') : T('Nhờ BetaBot việc gì đó', 'Ask BetaBot to do something');
    const mu = $('.bb-mute'), ml = S.mute ? T('Bật đọc câu trả lời', 'Read replies aloud') : T('Tắt đọc câu trả lời', 'Mute replies');
    mu.hidden = !(S.voice && ears && ears.canSpeak()); mu.title = ml; mu.setAttribute('aria-label', ml); mu.firstElementChild.className = S.mute ? 'ph-speaker-slash' : 'ph-speaker-high';
    $('.bb-state').textContent = S.phase === 'confirm' ? T('Chờ bạn đồng ý', 'Waiting for you') : S.phase === 'running' && S.running !== 'read' ? T('Đang thao tác trên trang', 'Working on the page') : busy ? T('Đang xử lý', 'Working') : ear === 'speaking' ? T('Đang trả lời', 'Speaking') : ear === 'listening' ? T('Đang nghe bạn nói', 'Listening') : S.ai && !(S.aiOff > Date.now()) ? T('Trợ lý AI, có thể nhầm', 'AI assistant, can make mistakes') : T('Trợ lý tự động 24/7', '24/7 assistant');
    $('.bb-stop').hidden = !busy;
    $('.bb-new').hidden = busy;
    const list = S.log.slice(-MAX_LOG);
    $('.bb-log').innerHTML = list.map(itemHtml).join('') + (S.phase === 'confirm' && S.confirm ? confirmHtml(S.confirm) : '') + (S.phase === 'thinking' ? `<div class="bb-dots" aria-label="${T('Đang xử lý', 'Working')}"><i></i><i></i><i></i></div>` : '');
    $('.bb-chips').innerHTML = busy || S.phase === 'confirm' ? '' : S.chips.map(c => `<button type="button" data-say="${esc(c.s)}">${esc(c.t)}</button>`).join('');
    if (end || list.length !== shown || busy) toEnd();
    shown = list.length;
  }
  // Câu trả lời dài hơn khung thì dừng ở đầu câu, không kéo tuột xuống cuối
  function toEnd() {
    const l = $('.bb-log'); if (!l) return;
    l.scrollTop = l.scrollHeight;
    const last = l.lastElementChild;
    if (last && last.classList.contains('bb-b') && last.offsetHeight > l.clientHeight) l.scrollTop = last.offsetTop - l.offsetTop - 8;
  }
  const focus = () => { const q = $('#bb-q'); if (q && !matchMedia('(pointer: coarse)').matches) q.focus({ preventScroll: true }); };
  function close() { if (S.voice) voiceOff(); Tools.unmark(); S.open = false; save(); paint(); const f = document.querySelector('.betabot-fab'); if (f) f.focus({ preventScroll: true }); }
  function open(text) {
    render();
    S.open = true; tucked = false;
    if (S.size === 'mini') S.size = 'norm';
    if (!S.log.length) greet();
    save(); paint(true); focus();
    if (text) send(text);
  }

  // Chuyển trang thì trang cũ ngừng ghi trạng thái; quay lại bằng nút Back thì đọc trạng thái mới nhất
  window.addEventListener('pageshow', (e) => { if (!e.persisted) return; leaving = false; try { S = { ...blank(), ...JSON.parse(sessionStorage.getItem(KEY)) }; } catch (x) { /* giữ trạng thái đang có */ } resume(); });
  window.BetaBot = { open, close, resume, send, stop, state: () => S };
})();
