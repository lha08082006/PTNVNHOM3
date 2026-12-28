// tools/betabot-e2e.js - BetaBot trên trình duyệt thật: điều khiển trang, nhớ việc khi chuyển trang, thẻ xác nhận
// Chạy: npm run test:betabot:e2e   (cần Chrome/Edge; đặt CHROME_PATH nếu không tự tìm thấy, không có thì bỏ qua)
// Bốn phần chạy song song, mỗi phần một máy chủ riêng (DB_MODE=mock):
//   A. Bộ não có sẵn    B. Bộ não Claude, với một máy chủ Claude giả kiểm đúng luật ghép lệnh và kết quả    C. Giọng nói, với micro giả    D. Gemini giả: hỏi khách trước, che thông tin riêng
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); s.on('error', no); });
const expect = (c, m) => { if (!c) throw new Error(m); };
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push(['✓', name, Date.now() - t0]); } catch (e) { results.push(['✗', name + ' → ' + e.message]); throw e; }
}
async function server(env) {
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, ANTHROPIC_API_KEY: '', AI_GATEWAY_API_KEY: '', GEMINI_API_KEY: '', ...env, PORT: String(port), DB_MODE: 'mock' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('Server không khởi động được')), 15000); proc.stdout.on('data', d => { if (String(d).includes('ĐANG CHẠY')) { clearTimeout(t); ok(); } }); proc.on('exit', c => no(new Error('Server thoát sớm, mã ' + c))); });
  return { url: 'http://localhost:' + port, stop: () => proc.kill() };
}

// Khung chat nhìn từ ngoài: nhắn, chờ rảnh, đọc nhật ký
async function newChat(browser, B, start, vw = 1280, boot) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(), errs = [];
  await p.setViewport({ width: vw, height: 820, isMobile: vw < 700, hasTouch: vw < 700 });
  if (boot) await p.evaluateOnNewDocument(boot);
  await p.setRequestInterception(true);
  p.on('request', r => (r.url().startsWith(B) || r.url().startsWith('data:') ? r.continue() : r.abort()));
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (/Content Security Policy|data-on-/.test(m.text())) errs.push(m.text()); });
  await p.goto(B + start, { waitUntil: 'load' });
  const st = () => p.evaluate(() => { try { return { ...JSON.parse(sessionStorage.getItem('BETABOT_V2')), live: !!window.BetaBot }; } catch (e) { return null; } }).catch(() => null);
  const idle = async (ms = 15000) => {
    for (let t = 0, same = 0; t < ms; t += 150) {
      const s = await st();
      same = s && s.live && (s.phase === 'idle' || s.phase === 'confirm') ? same + 1 : 0;
      if (same > 2) return s;
      await sleep(150);
    }
    throw new Error('BetaBot kẹt: ' + JSON.stringify(((await st()) || {}).log || []).slice(-400));
  };
  const c = {
    p, errs, st, idle, close: () => ctx.close(),
    open: async () => { await p.waitForSelector('.betabot-fab', { timeout: 8000 }); await p.click('.betabot-fab'); await p.waitForSelector('#bb-q', { visible: true, timeout: 8000 }); return idle(); },
    say: async (t) => { await p.$eval('#bb-q', (q, v) => { q.value = v; q.form.requestSubmit(); }, t); await sleep(60); return idle(); },
    tap: async (sel) => { await p.$eval(sel, b => b.click()); await sleep(60); return idle(); },
    path: () => { const u = new URL(p.url()); return u.pathname + u.search; }
  };
  return c;
}
const lastBot = (s) => (s.log.filter(x => x.r === 'b').pop() || {}).t || '';
async function register(p) {
  return p.evaluate(async () => {
    const id = String(Date.now()).slice(-8), r = await fetch('/api/auth?action=register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ full_name: 'Khach BetaBot', email: 'bb' + id + '@x.vn', phone: '09' + id, password: 'Matkhau2026', accept_terms: true }) });
    if (!r.ok) throw new Error('Đăng ký lỗi: ' + (await r.text()));
    return 'bb' + id + '@x.vn';
  });
}
async function signIn(c, email) {
  await c.p.waitForSelector('#input-login-id', { visible: true, timeout: 8000 });
  await c.p.type('#input-login-id', email); await c.p.type('#input-login-password', 'Matkhau2026');
  await Promise.all([c.p.waitForNavigation({ waitUntil: 'load', timeout: 10000 }), c.p.keyboard.press('Enter')]);
}

async function partLocal(browser) {
  const S = await server({}), B = S.url;
  try {
    const c = await newChat(browser, B, '/home.html');
    let s, seats;
    await step('Mở khung chat từ nút nổi, trang không tải agent khi chưa bấm', async () => {
      expect(!(await c.p.evaluate(() => !!window.BetaBotBrain)), 'agent tải ngay khi mở trang');
      s = await c.open(); expect(/BetaBot/.test(lastBot(s)) && s.chips.length >= 3, 'thiếu lời chào hoặc gợi ý');
    });
    await step('Một câu: tìm suất, chọn ghế thật trên sơ đồ', async () => {
      s = await c.say('đặt 2 vé suzume ngày mai ở hà nội, chọn giúp mình');
      expect(/^\/seats/.test(c.path()), 'chưa sang trang chọn ghế: ' + c.path());
      seats = s.mem.frame.seats; expect(seats && seats.length === 2, 'chưa chọn đủ 2 ghế');
      const on = await c.p.$$eval('.r i.s[data-id]', l => l.map(e => e.dataset.id)); expect(on.sort().join() === seats.slice().sort().join(), 'sơ đồ sáng ghế ' + on + ', BetaBot nói ' + seats);
    });
    await step('Đổi ghế, bỏ bắp nước, sang đăng nhập; khung chat không che ô đăng nhập', async () => {
      s = await c.say('đổi ghế khác'); expect(!s.mem.frame.seats.some(x => seats.includes(x)), 'vẫn ghế cũ');
      s = await c.say('không cần'); expect(s.mem.ask === 'login', 'chưa mời đăng nhập');
      const email = await register(c.p);
      s = await c.say('đăng nhập'); expect(/^\/auth/.test(c.path()), 'chưa mở trang đăng nhập');
      expect(await c.p.$eval('#betabot-root', e => e.hidden), 'khung chat che ô đăng nhập');
      await signIn(c, email); s = await c.idle();
      expect(/^\/checkout/.test(c.path()) && s.phase === 'confirm', 'đăng nhập xong không làm tiếp: ' + c.path() + ' ' + s.phase);
    });
    const orders = () => c.p.evaluate(async () => (await Pay.getOrders()).length);
    await step('Thẻ xác nhận: chưa bấm thì chưa có đơn, tải lại trang vẫn còn hỏi', async () => {
      expect((await orders()) === 0, 'đơn tạo trước khi khách đồng ý');
      await c.p.reload({ waitUntil: 'load' }); s = await c.idle();
      expect(s.phase === 'confirm' && (await c.p.$('.bb-confirm .bb-yes')), 'mất thẻ xác nhận sau khi tải lại'); expect((await orders()) === 0, 'tải lại trang tự đặt đơn');
      s = await c.tap('.bb-no'); expect(s.phase === 'idle' && (await orders()) === 0, 'từ chối mà vẫn đặt'); expect(s.mem.frame, 'từ chối thì mất phần đang đặt');
    });
    let code;
    await step('Đồng ý: đặt đúng một đơn, sang trang quét mã, BetaBot vẫn ở đó', async () => {
      s = await c.say('đặt đơn'); expect(s.phase === 'confirm', 'không hỏi lại');
      s = await c.tap('.bb-yes'); expect(/^\/gateway/.test(c.path()), 'chưa sang trang quét mã: ' + c.path());
      expect((await orders()) === 1, 'số đơn: ' + (await orders())); code = s.mem.order; expect(lastBot(s).includes(code), 'không nói mã đơn');
    });
    await step('Lệnh có hậu quả đang chạy mà trang tải lại thì không chạy lần hai', async () => {
      await c.p.evaluate((k) => { BetaBot.stop(); const x = JSON.parse(sessionStorage.BETABOT_V2); Object.assign(x, { phase: 'running', running: 'confirm', calls: [{ name: 'cancel_order', args: { code: k } }], i: 0, results: [], at: Date.now(), open: true }); sessionStorage.BETABOT_V2 = JSON.stringify(x); }, code);
      await c.p.reload({ waitUntil: 'load' }); s = await c.idle();
      expect(/chưa rõ/.test(lastBot(s)), 'không báo chưa rõ kết quả: ' + lastBot(s)); expect((await c.p.evaluate(async (k) => (await Pay.call('order-status?code=' + k)).status, code)) === 'PENDING', 'đơn bị đổi trạng thái');
    });
    await step('Hủy đơn: hỏi trước, đồng ý thì hủy', async () => {
      s = await c.say('hủy đơn ' + code); expect(s.phase === 'confirm', 'không hỏi trước khi hủy');
      await c.tap('.bb-yes'); expect((await c.p.evaluate(async (k) => (await Pay.call('order-status?code=' + k)).status, code)) === 'CANCELLED', 'đơn chưa hủy');
    });
    const status = (k) => c.p.evaluate(async (x) => (await Pay.call('order-status?code=' + x)).status, k);
    await step('Kế hoạch: so sánh hai rạp rồi mới trả lời, không tự đặt', async () => {
      const n = await orders(), k = (await c.st()).log.length;
      s = await c.say('suzume tối mai ở mỹ đình với thanh xuân, chỗ nào rẻ hơn'); const did = s.log.slice(k).filter(x => x.r === 's');
      expect(did.length >= 2 && did.every(x => x.st === 'ok'), 'chưa tra đủ hai rạp: ' + JSON.stringify(did)); expect(/[Rr]ẻ hơn|[Bb]ằng nhau|còn suất/.test(lastBot(s)), 'không trả lời so sánh: ' + lastBot(s));
      expect((await orders()) === n && s.phase === 'idle', 'tự đặt khi khách mới hỏi');
    });
    await step('Kế hoạch: tìm suất rẻ nhất rồi đặt, qua lần chuyển trang vẫn làm tiếp', async () => {
      s = await c.say('đặt 2 vé suzume rẻ nhất ngày mai ở hà nội, không bắp nước'); expect(s.phase === 'confirm', 'chưa tới thẻ xác nhận: ' + c.path() + ' ' + lastBot(s));
      s = await c.tap('.bb-yes'); expect(/^\/gateway/.test(c.path()), 'chưa sang trang quét mã'); code = s.mem.order; expect((await status(code)) === 'PENDING', 'đơn chưa tạo');
    });
    await step('Kế hoạch: hủy đơn chưa thanh toán, vẫn hỏi trước; "đừng hủy" thì không hủy', async () => {
      s = await c.say('đừng hủy đơn nhé'); expect(s.phase === 'idle' && (await status(code)) === 'PENDING', 'hiểu nhầm thành hủy');
      s = await c.say('hủy đơn chưa thanh toán'); expect(s.phase === 'confirm', 'hủy mà không hỏi: ' + lastBot(s)); await c.tap('.bb-yes'); s = await c.idle();
      expect((await status(code)) === 'CANCELLED', 'đơn chưa hủy'); expect(/[Đđ]ã hủy/.test(lastBot(s)), 'không báo kết quả: ' + lastBot(s));
    });
    await step('Kế hoạch: ghế đúng hàng khách muốn', async () => {
      s = await c.say('đặt 2 ghế hàng G suzume tối mai mỹ đình, suất đầu tiên'); const f = s.mem.frame || {}; expect((f.seats || []).length === 2 && f.seats.every(x => x[0] === 'G'), 'ghế ' + f.seats + ' ở ' + c.path());
    });
    await step('Bấm và điền trên trang; nút có hậu quả phải hỏi; không điền mật khẩu', async () => {
      await c.p.goto(B + '/support.html', { waitUntil: 'load' }); await c.idle();
      s = await c.say('điền 0912345678 vào ô số điện thoại'); expect(await c.p.evaluate(() => [...document.querySelectorAll('main input')].some(e => e.value === '0912345678')), 'chưa điền ô');
      s = await c.say('bấm nút gửi yêu cầu'); expect(s.phase === 'confirm', 'bấm nút gửi mà không hỏi');
      await c.tap('.bb-no');
      const r = await c.p.evaluate(async () => { const i = document.createElement('input'); i.type = 'password'; i.setAttribute('aria-label', 'Mật khẩu thử'); document.querySelector('main').prepend(i); const x = await BetaBotTools.run('fill', { label: 'Mật khẩu thử', value: 'abc' }); const v = i.value; i.remove(); return [x.code, v]; });
      expect(r[0] === 'private_field' && r[1] === '', 'điền được ô mật khẩu');
    });
    await step('Chữ khách nhắn không thành HTML', async () => {
      await c.say('<img src=x onerror="window.__hack=1"> **đậm**'); expect(!(await c.p.evaluate(() => window.__hack || document.querySelector('.bb-log img[src=x]'))), 'chèn được HTML');
    });
    await step('Không có lỗi JavaScript hay CSP', async () => { expect(!c.errs.length, c.errs.slice(0, 3).join(' | ')); });
    await c.close();

    const m = await newChat(browser, B, '/phim/suzume', 375);
    await step('Điện thoại: khung chat không tràn ngang, thu gọn khi thao tác, thấy ghế vừa chọn', async () => {
      await m.open(); s = await m.say('đặt 2 vé phim này ngày mai ở hà nội, chọn giúp mình');
      expect(/^\/seats/.test(m.path()), 'chưa sang trang chọn ghế'); expect(s.size === 'mini', 'khung chat chưa thu gọn');
      const v = await m.p.evaluate(() => { const b = document.querySelector('#betabot-root').getBoundingClientRect(), g = document.querySelector('.r i.s').getBoundingClientRect(); return { wide: document.documentElement.scrollWidth - innerWidth, left: b.left, right: innerWidth - b.right, seat: g.bottom <= b.top + 1 && g.top >= 0 }; });
      expect(v.wide <= 0 && v.left >= 0 && v.right >= 0, 'tràn ngang ' + JSON.stringify(v)); expect(v.seat, 'ghế đang chọn bị khung chat che');
    });
    await step('Trang BetaBot: cùng cuộc trò chuyện, liên kết ?order= tự tra đơn', async () => {
      const n = (await m.st()).log.length;
      await m.p.goto(B + '/betabot.html?order=' + code, { waitUntil: 'load' }); await sleep(300); s = await m.idle();
      expect(s.log.length > n && s.log.some(x => x.r === 'u' && x.t.includes(code)), 'không nối tiếp cuộc trò chuyện'); expect(!m.path().includes('order='), 'tải lại sẽ hỏi lại');
      expect(await m.p.$('#betabot-inline #betabot-root h1'), 'khung chat không nằm trong trang'); expect(!(await m.p.$('.betabot-fab')), 'thừa nút nổi');
      expect(!m.errs.length, m.errs.slice(0, 3).join(' | '));
    });
    await m.close();
  } finally { S.stop(); }
}

// Máy chủ Claude giả: trả lời theo kịch bản và kiểm các luật mà API thật sẽ báo lỗi 400
async function fakeClaude() {
  const seen = { n: 0, bad: [], down: false, prev: null }, port = await freePort();
  const srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
      const b = JSON.parse(raw || '{}'), send = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (seen.down) return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } });
      seen.n++;
      const M = b.messages, last = M[M.length - 1], prev = M[M.length - 2];
      M.forEach((m, i) => { if (m.role !== (i % 2 ? 'assistant' : 'user')) seen.bad.push('sai thứ tự vai'); });
      const uses = prev ? prev.content.filter(x => x.type === 'tool_use').map(x => x.id) : [], got = last.content.filter(x => x.type === 'tool_result').map(x => x.tool_use_id);
      if (uses.join() !== got.join()) seen.bad.push('thiếu kết quả lệnh: ' + uses + ' / ' + got);
      if (got.length && last.content.findIndex(x => x.type === 'text') === 0) seen.bad.push('kết quả lệnh phải đứng trước chữ');
      if (seen.prev && M.length > 1 && JSON.stringify(M.slice(0, seen.prev.length)) !== JSON.stringify(seen.prev)) seen.bad.push('lịch sử bị sửa');
      seen.prev = M; seen.body = b;
      const data = last.content.filter(x => x.type === 'tool_result').map(x => JSON.parse(x.content)), text = (last.content.find(x => x.type === 'text') || {}).text || '', id = 'tu_' + seen.n;
      const use = (name, input) => ({ type: 'tool_use', id: id + '_' + name, name, input }), think = { type: 'thinking', thinking: '', signature: 'sig' + seen.n };
      let content;
      if (/suzume/.test(text)) content = [think, use('find_showtimes', { movie_key: 'suzume', city: 'Hà Nội', days: 5 })];
      else if (data[0] && data[0].showtimes) content = [{ type: 'text', text: 'Có mấy suất này, bạn chọn **suất nào**?' }, use('show_choices', { showtime_ids: data[0].showtimes.slice(0, 2).map(x => x.id), buttons: ['Suất đầu'] })];
      else if (/\([\w-]{8,}\)|Suất đầu/.test(text)) { const sid = (/\(([\w-]{8,})\)/.exec(text.split('</boi_canh>')[1]) || [])[1]; content = [use('open_booking', { showtime_id: sid, step: 'seats', seats: ['C3'] }), use('read_page', {})]; }
      else if (data[0] && data[0].step === 'seats') content = [{ type: 'text', text: 'Ghế C3 xong. Đang ở ' + data[0].now_on.path.split('?')[0] + ', đọc được ' + data[1].elements.length + ' phần tử.' }];
      else content = [{ type: 'text', text: 'Mình nghe đây.' }];
      send(200, { id: 'msg_' + seen.n, type: 'message', role: 'assistant', model: b.model, content, stop_reason: content.some(x => x.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
    });
  });
  await new Promise(r => srv.listen(port, r));
  return { url: 'http://localhost:' + port, seen, stop: () => srv.close() };
}
// Micro và giọng đọc giả: thử vòng nghe, làm, đọc, nghe tiếp mà không cần âm thanh thật
function fakeVoice() {
  window.__ear = { on: 0, said: [], deny: sessionStorage.getItem('__deny') === '1' };
  window.SpeechRecognition = window.webkitSpeechRecognition = class {
    start() { const e = window.__ear; if (e.rec) throw new Error('đang nghe rồi'); e.rec = this; setTimeout(() => { if (e.rec !== this) return; if (e.deny) { this.onerror && this.onerror({ error: 'not-allowed' }); return this.end(); } e.on++; this.onstart && this.onstart(); }, 20); }
    end() { window.__ear.rec = null; this.onend && this.onend(); }
    abort() { this.end(); }
  };
  window.__hear = (...a) => { const alts = a.map(x => x.t || x), r = window.__ear.rec, part = Object.assign([{ transcript: alts[0] }], { isFinal: false }), done = Object.assign(a.map(x => ({ transcript: x.t || x, confidence: x.c || 0 })), { isFinal: true }); r.onresult({ results: [part] }); const seen = document.querySelector('#bb-q').value; r.onresult({ results: [done] }); r.end(); return seen; };
  const synth = Object.assign(new EventTarget(), { getVoices: () => [{ lang: 'vi-VN', name: 'Thử' }], cancel() { }, speak(u) { if (u.text.trim()) { window.__ear.said.push(u.text); window.__ear.hot = !!window.__ear.rec; setTimeout(() => u.onend && u.onend(), window.__ear.slow || 60); } } });
  Object.defineProperty(window, 'speechSynthesis', { value: synth });
  window.SpeechSynthesisUtterance = function (t) { this.text = t; };
}
async function partVoice(browser) {
  const S = await server({});
  try {
    const c = await newChat(browser, S.url, '/home.html', 390, fakeVoice); let s;
    const listening = async () => { for (let i = 0; i < 60; i++) { if (await c.p.evaluate(() => !!(window.__ear && window.__ear.rec) && document.querySelector('.bb-mic').dataset.ear === 'listening').catch(() => false)) return; await sleep(100); } throw new Error('micro không nghe lại'); };
    const hear = async (...alts) => { await listening(); const seen = await c.p.evaluate((a) => window.__hear(...a), alts); await sleep(60); await c.idle(); return seen; };
    await step('Giọng nói: bấm micro, nói là làm, thấy chữ đang nghe, đọc câu trả lời rồi nghe tiếp', async () => {
      await c.open(); await c.tap('.bb-mic'); await listening();
      const seen = await hear('hai vé xu xu mê tối mai ở mỹ đình', 'hai vé su du mê tối mai ở mỹ đình'); s = await c.st();
      expect(/^hai vé/.test(seen), 'không hiện chữ đang nghe'); expect(s.log.some(x => x.r === 'u' && x.t === '2 vé suzume tối mai ở mỹ đình'), 'không chọn cách nghe hiểu được: ' + JSON.stringify(s.log.filter(x => x.r === 'u')));
      const ear = await c.p.evaluate(() => ({ ...window.__ear, rec: 0 })); expect(ear.said.length && !/\*\*|\d:\d\d/.test(ear.said.join(' ')), 'câu đọc còn ký hiệu: ' + ear.said.join(' | ')); expect(!ear.hot, 'micro còn mở lúc BetaBot đọc');
    });
    await step('Giọng nói: chuyển trang vẫn nghe tiếp', async () => {
      await hear('suất đầu tiên'); expect(/^\/seats/.test(c.path()), 'chưa mở sơ đồ ghế: ' + c.path()); await hear('không cần bắp nước'); s = await c.st(); expect(s.mem.frame.comboDone, 'không nghe được ở trang mới');
    });
    await step('Giọng nói: không nghe ở trang đăng nhập; đặt đơn phải bấm nút, nói "đồng ý" không đủ', async () => {
      await hear('đăng nhập'); await sleep(500); expect(/^\/auth/.test(c.path()), 'chưa mở trang đăng nhập'); expect(!await c.p.evaluate(() => window.__ear.rec), 'micro mở ở trang đăng nhập');
      await signIn(c, await register(c.p)); s = await c.idle(); expect(s.phase === 'confirm', 'chưa hiện thẻ xác nhận: ' + lastBot(s));
      await hear('đồng ý'); s = await c.st(); expect(s.phase === 'confirm' && !/gateway/.test(c.path()), 'nói đồng ý mà đã đặt đơn');
      await hear('để sau'); s = await c.st(); expect(s.phase === 'idle' && !s.confirm, 'nói để sau mà thẻ còn');
    });
    await step('Giọng nói: ngừng giữa câu thì chờ rồi ghép; nghe không rõ thì hỏi lại, không làm bừa', async () => {
      const lines = async () => (await c.st()).log.filter(x => x.r === 'u').map(x => x.t), n = (await lines()).length;
      await hear('tối mai ở'); expect((await lines()).length === n, 'gửi câu còn dở'); await hear('mĩ đình có phim gì'); let l = await lines(); expect(l.length === n + 1 && /tối mai ở mỹ đình có phim gì/i.test(l[n]), 'không ghép câu: ' + l.slice(n));
      await hear('có suất nào lúc'); await sleep(2300); await c.idle(); l = await lines(); expect(l.length === n + 2, 'câu dở không được gửi sau khi chờ: ' + n + ' ' + JSON.stringify(l.slice(-4)) + ' ' + (await c.p.evaluate(() => document.querySelector('#bb-q').value + ' ' + document.querySelector('.bb-mic').dataset.ear)));
      await hear({ t: 'xẹt xẹt rè rè', c: 0.2 }); expect((await lines()).length === n + 2, 'gửi tiếng ồn'); expect(/nghe chưa rõ/.test((await c.p.evaluate(() => window.__ear.said)).join(' ')), 'không hỏi lại');
    });
    await step('Giọng nói: trình duyệt đòi chạm lại sau khi chuyển trang; chặn micro thì chỉ cách mở', async () => {
      await c.p.evaluate(() => sessionStorage.setItem('__deny', '1')); await c.p.reload({ waitUntil: 'load' }); await c.idle(); await sleep(300);
      expect(await c.p.$eval('.bb-mic', b => b.dataset.ear) === 'blocked', 'không báo chạm lại'); await c.tap('.bb-mic'); await sleep(200); s = await c.st(); expect(!s.voice && /ổ khóa/.test(lastBot(s)), 'không chỉ cách mở micro: ' + lastBot(s));
    });
    expect(!c.errs.length, c.errs.join(' | '));
    await c.close();

    const d = await newChat(browser, S.url, '/home.html', 1280, fakeVoice);
    const ear = (state) => d.p.waitForFunction((x) => window.__ear.rec && document.querySelector('.bb-mic').dataset.ear === x, { timeout: 5000 }, state);
    const part = (t, end) => d.p.evaluate((x, f) => { const r = window.__ear.rec; r.onresult({ results: [Object.assign([{ transcript: x }], { isFinal: f })] }); if (f) r.end(); }, t, !!end);
    await step('Giọng nói trên máy tính: nói chen lúc BetaBot đang đọc, không tự nghe lại giọng mình', async () => {
      await d.open(); await d.tap('.bb-mic'); await ear('listening'); await d.p.evaluate(() => { window.__ear.slow = 6000; });
      await part('tối mai có phim gì', true); await d.idle(); await ear('speaking'); const n = (await d.st()).log.length, said = await d.p.evaluate(() => window.__ear.said.slice(-1)[0]);
      await part(said.split(' ').slice(0, 6).join(' '), true); await sleep(200); expect((await d.st()).log.length === n, 'tự nghe giọng mình'); await ear('speaking');
      await part('đổi sang suất chiều hôm nay', false); await ear('listening'); await part('đổi sang suất chiều hôm nay', true); s = await d.idle(); expect(s.log.some(x => x.r === 'u' && /chiều hôm nay/.test(x.t)), 'nói chen không được nghe');
    });
    await step('"Hiện số": đánh số nút, đọc số là bấm, nút có hậu quả vẫn hỏi, tự ẩn sau khi bấm', async () => {
      await d.p.goto(S.url + '/support.html', { waitUntil: 'load' }); await d.idle(); s = await d.say('hiện số');
      const m = await d.p.$$eval('.bb-marks b', e => e.length); expect(m > 3, 'thiếu số: ' + m);
      s = await d.say('số 99'); expect(/Không có số 99/.test(lastBot(s)), 'không báo số sai');
      await d.p.evaluate(() => [...document.querySelectorAll('main button')].find(b => /gửi yêu cầu/i.test(b.textContent)).scrollIntoView({ block: 'center' })); await sleep(400);
      const k = await d.p.evaluate(() => { for (let i = 1; i < 99; i++) { const x = BetaBotTools.markOf(i); if (x && /^gửi yêu cầu/i.test(x.label)) return i; } return 0; }); expect(k, 'nút Gửi yêu cầu không có số');
      s = await d.say('bấm số ' + k); expect(s.phase === 'confirm', 'bấm bằng số mà không hỏi'); expect(await d.p.$eval('.bb-marks', e => e.hidden), 'số còn hiện'); await d.tap('.bb-no');
      await d.say('hiện số'); const q = await d.p.evaluate(() => { for (let i = 1; i < 99; i++) { const x = BetaBotTools.markOf(i); if (x && /lịch chiếu/i.test(x.label)) return i; } return 0; }); expect(q, 'menu không có số');
      await d.say('số ' + q); expect(/lich-chieu|showtimes|schedule/.test(d.path()), 'đọc số mà không mở trang: ' + d.path());
    });
    expect(!d.errs.length, d.errs.join(' | '));
    await d.close();
  } finally { S.stop(); }
}
async function partClaude(browser) {
  const F = await fakeClaude(), S = await server({ ANTHROPIC_API_KEY: 'khoa-thu', ANTHROPIC_BASE_URL: F.url });
  try {
    const c = await newChat(browser, S.url, '/home.html'); let s;
    await step('Claude: gọi công cụ, hiện thẻ suất, khách bấm thẻ', async () => {
      await c.open(); s = await c.say('tìm suất suzume ở hà nội'); expect(s.ai === true, 'chưa dùng Claude');
      expect((await c.p.$$('.bb-shows button')).length === 2, 'thiếu thẻ suất: ' + lastBot(s)); expect(s.chips[0].t === 'Suất đầu', 'thiếu nút trả lời nhanh');
    });
    await step('Claude: hai lệnh nối nhau qua lần chuyển trang', async () => {
      s = await c.tap('.bb-shows button'); expect(/^\/seats/.test(c.path()), 'chưa mở sơ đồ ghế'); expect(/^Ghế C3 xong\. Đang ở seats(\.html)?, đọc được [1-9]\d* phần tử/.test(lastBot(s)), 'mất kết quả khi chuyển trang: ' + lastBot(s));
    });
    await step('Claude: đúng luật ghép lệnh, lịch sử chỉ thêm vào cuối', async () => {
      await c.say('cảm ơn'); expect(!F.seen.bad.length, F.seen.bad.join(' | '));
      const b = F.seen.body; expect(b.model === 'claude-opus-5-6' && b.system[0].cache_control && b.tools.length === 30 && !b.thinking && !b.tool_choice, 'yêu cầu gửi Claude sai');
    });
    await step('Claude hết tiền hoặc lỗi: khách vẫn được trả lời bằng bộ não có sẵn', async () => {
      F.seen.down = true; s = await c.say('rạp nào ở hà nội'); expect(/Mỹ Đình/.test(lastBot(s)), 'không chuyển bộ não: ' + lastBot(s)); expect(s.aiOff > Date.now(), 'chưa tạm ngưng gọi AI');
    });
    expect(!c.errs.length, c.errs.join(' | '));
    await c.close();
  } finally { S.stop(); F.stop(); }
}

// Máy chủ Gemini giả: kiểm chữ ký suy nghĩ, thứ tự kết quả lệnh, và không có thông tin riêng nào lọt ra
async function partGemini(browser) {
  const seen = { n: 0, bad: [], raw: '' }, port = await freePort();
  const srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
      seen.n++; seen.raw += raw;
      const C = JSON.parse(raw).contents, last = C[C.length - 1], got = last.parts.filter(p => p.functionResponse), text = last.parts.map(p => p.text || '').join(' ');
      if (req.headers['x-goog-api-key'] !== 'khoa-thu') seen.bad.push('thiếu khóa');
      C.forEach((c, i) => { const calls = c.parts.filter(p => p.functionCall); if (!calls.length) return; if (!calls[0].thoughtSignature) seen.bad.push('thiếu chữ ký'); const back = (C[i + 1] || { parts: [] }).parts.map(p => p.functionResponse && p.functionResponse.id); if (calls.map(p => p.functionCall.id).join() !== back.join()) seen.bad.push('thiếu kết quả lệnh'); });
      const call = (name, args) => [{ functionCall: { id: 'g' + seen.n, name, args }, thoughtSignature: 'S' + seen.n }];
      const code = (/MA_DON_\d+/.exec(text) || [])[0];
      const parts = got.length ? [{ text: 'Xong: ' + (got[0].functionResponse.response.code || got[0].functionResponse.response.error) }] : code ? call('order_status', { code }) : /so sánh/.test(text.split('</boi_canh>')[1]) ? call('list_cinemas', { city: 'Hà Nội' }) : [{ text: 'Mình nghe đây.' }];
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }));
    });
  });
  await new Promise(r => srv.listen(port, r));
  const S = await server({ GEMINI_API_KEY: 'khoa-thu', GEMINI_BASE_URL: 'http://localhost:' + port + '/' });
  try {
    const c = await newChat(browser, S.url, '/home.html', 390); let s;
    await step('Gemini: câu dễ không gọi AI; câu khó thì hỏi khách trước, chưa đồng ý chưa gửi gì', async () => {
      await c.open(); s = await c.say('rạp nào ở hà nội'); expect(/Mỹ Đình/.test(lastBot(s)) && seen.n === 0, 'câu dễ mà gọi AI');
      s = await c.say('so sánh giúp mình nội dung suzume với tâm trạng của người vừa chia tay rồi viết lời mời thật khéo'); expect(/Gemini/.test(lastBot(s)) && /18 tuổi/.test(lastBot(s)), 'không hỏi trước: ' + lastBot(s)); expect(seen.n === 0, 'gửi trước khi khách đồng ý');
      const r = await c.p.evaluate(() => fetch('/api/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [], event: { text: 'x' }, context: {} }) }).then(x => x.status)); expect(r === 403 && seen.n === 0, 'máy chủ nhận câu chưa có đồng ý: ' + r);
      if (process.env.SHOT) await c.p.screenshot({ path: process.env.SHOT });
    });
    await step('Gemini: đồng ý thì làm tiếp đúng câu đã hỏi; chuyển trang không hỏi lại', async () => {
      s = await c.tap('.bb-chips button'); expect(seen.n === 2 && /^Xong/.test(lastBot(s)), 'không làm tiếp câu cũ: ' + lastBot(s) + ' ' + seen.n);
      await c.p.reload({ waitUntil: 'load' }); await c.idle(); s = await c.say('cảm ơn'); expect(/nghe đây/.test(lastBot(s)), 'mất mạch sau khi chuyển trang: ' + lastBot(s));
    });
    await step('Gemini: số điện thoại, email, mã đơn không rời khỏi web, lệnh vẫn nhận mã thật', async () => {
      s = await c.say('số mình 0901234567, mail ab@x.vn, xem đơn BC2612269999'); const args = s.log.concat(s.results || []); expect(!/0901234567|ab@x\.vn|BC2612269999/i.test(seen.raw), 'lọt thông tin riêng'); expect(/MA_DON_1/.test(seen.raw) && Object.values(s.vault).includes('BC2612269999'), 'mã đơn không được đổi nhãn: ' + JSON.stringify(args).slice(-200));
      expect(!seen.bad.length, seen.bad.join(' | '));
    });
    await step('Gemini: nhắn "tắt AI" thì không gửi nữa', async () => {
      const n = seen.n; s = await c.say('tắt AI'); expect(/tắt AI/.test(lastBot(s)), lastBot(s)); await c.say('so sánh giúp mình nội dung suzume với tâm trạng của người vừa chia tay rồi viết lời mời thật khéo'); expect(seen.n === n, 'đã tắt mà vẫn gửi');
    });
    expect(!c.errs.length, c.errs.join(' | '));
    await c.close();
  } finally { S.stop(); srv.close(); }
}

(async () => {
  if (!exe) { console.log('Bỏ qua kiểm thử BetaBot trên trình duyệt: không tìm thấy Chrome/Edge (đặt CHROME_PATH).'); return; }
  const browser = await require('puppeteer-core').launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
  const done = await Promise.allSettled([partLocal(browser), partClaude(browser), partVoice(browser), partGemini(browser)]);
  await browser.close();
  results.forEach(r => console.log(r[0], r[1], r[2] ? `(${r[2]} ms)` : ''));
  done.filter(d => d.status === 'rejected').forEach(d => { console.log('LỖI:', d.reason.message); process.exitCode = 1; });
  if (!process.exitCode) console.log('BetaBot trên trình duyệt: tất cả ' + results.length + ' bước đạt');
})().catch(e => { console.error(e); process.exit(1); });
