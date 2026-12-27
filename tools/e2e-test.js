// tools/e2e-test.js - Kiểm thử trọn luồng trên trình duyệt thật (Đợt 6)
// Đăng ký -> trang phim -> chọn suất -> "chọn giúp ghế đẹp" -> thêm combo -> thanh toán VietQR (sandbox)
// -> vé có mã QR -> nhân viên quầy đăng nhập admin và soát vé -> hợp lệ; soát lần 2 -> bị chặn.
// Chạy: npm run test:e2e   (cần Chrome/Edge; đặt CHROME_PATH nếu không tự tìm thấy – không có thì bỏ qua)
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXTERNAL = /fonts\.googleapis|fonts\.gstatic|qr\.sepay\.vn|img\.vietqr|youtube\.com|ytimg\.com/;
const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); s.on('error', no); });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// E2E_SHOTS=<thư mục>: chụp trang vé và trang đặt vé (máy tính + điện thoại) để xem giao diện
const SHOTS = process.env.E2E_SHOTS || '';

async function startServer() {
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DB_MODE: 'mock' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error('Server không khởi động được')), 15000);
    proc.stdout.on('data', d => { if (String(d).includes('ĐANG CHẠY')) { clearTimeout(timer); ok(); } });
    proc.on('exit', c => no(new Error('Server thoát sớm, mã ' + c)));
  });
  return { url: `http://localhost:${port}`, stop: () => proc.kill() };
}

const steps = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try { await fn(); steps.push(['✓', name, Date.now() - t0]); }
  catch (e) { steps.push(['✗', name + ' → ' + e.message]); throw e; }
};
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  if (!exe) { console.log('Bỏ qua kiểm thử e2e: không tìm thấy Chrome/Edge (đặt CHROME_PATH).'); return; }
  const puppeteer = require('puppeteer-core');
  const srv = await startServer();
  const B = srv.url;
  const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
  const errors = [];
  let ok = false;
  try {
    const p = await browser.newPage();
    await p.setViewport({ width: 1280, height: 900 });
    await p.setRequestInterception(true);
    p.on('request', r => EXTERNAL.test(r.url()) ? r.abort() : r.continue());
    p.on('pageerror', e => errors.push(e.message));
    p.on('dialog', d => d.accept());
    const api = (pathname, opts) => p.evaluate(async (u, o) => { const r = await fetch(u, o); return { status: r.status, data: await r.json().catch(() => null) }; }, pathname, opts || {});
    const st = { id: null, code: null, qr: null };

    await step('Quản lý tạo suất chiếu 25 phút nữa (cửa soát vé mở trước giờ chiếu 30 phút)', async () => {
      await p.goto(B + '/home.html', { waitUntil: 'networkidle2' });
      const lg = await api('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'login', email: 'quanly@beta.local', password: 'beta-admin' }) });
      expect(lg.status === 200, 'Quản lý không đăng nhập được');
      let ms = Date.now() + 7 * 3600e3 + 25 * 60000; if (Math.floor(ms / 60000) % 5 === 0) ms -= 60000; // tránh trùng suất mẫu (09:30, 12:15…)
      const soon = new Date(ms);
      const date = soon.toISOString().slice(0, 10), time = soon.toISOString().slice(11, 16);
      const r = await api('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + lg.data.token }, body: JSON.stringify({ action: 'showtime_create', movie_id: 'suzume', cinema_id: 'beta-thanh-xuan', room: 'Phòng thử', date, times: time }) });
      expect(r.status === 200 && r.data.created === 1, 'Không tạo được suất: ' + JSON.stringify(r.data));
      const list = await api('/api/catalog?action=showtimes&movie=suzume&cinema=beta-thanh-xuan&date=' + date);
      st.id = list.data.showtimes.find(s => s.time === time && s.room === 'Phòng thử').id;
      st.date = date;
    });

    await step('Khách đăng ký tài khoản trên trang (đồng ý điều khoản)', async () => {
      await p.goto(B + '/auth.html#register', { waitUntil: 'networkidle2' });
      await p.evaluate(() => typeof switchToView === 'function' && switchToView('register'));
      await p.type('#reg-name', 'Khach Thu Nghiem');
      await p.type('#reg-phone', '0907' + String(Date.now()).slice(-6));
      await p.type('#reg-email', 'e2e' + Date.now() + '@x.vn');
      await p.type('#reg-password', 'Matkhau2026');
      await p.type('#reg-password2', 'Matkhau2026');
      await p.click('#reg-terms');
      await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), p.click('#btn-register')]);
      expect(/account\.html/.test(p.url()), 'Không vào được trang tài khoản sau khi đăng ký: ' + p.url());
    });

    await step('Trang phim /phim/suzume: chọn rạp, ngày, bấm suất', async () => {
      await p.goto(B + '/phim/suzume', { waitUntil: 'networkidle2' });
      expect(/SUZUME/i.test(await p.title()), 'Tiêu đề trang phim sai');
      await p.select('#md-cinema', 'beta-thanh-xuan');
      await p.waitForSelector(`#md-date button[data-d="${st.date}"]`, { timeout: 8000 });
      await p.click(`#md-date button[data-d="${st.date}"]`);
      await sleep(300);
      const link = await p.$(`#md-slots a[href*="${st.id}"]`);
      expect(link, 'Không thấy suất vừa tạo trên trang phim');
      await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), link.click()]);
      expect(p.url().includes('seats.html?showtime=' + st.id), 'Không sang trang chọn ghế');
    });

    await step('Cần 3 ghế: bấm một ghế là chọn đủ 3 ghế liền nhau, có góc nhìn từ ghế; bấm lại thì bỏ từng ghế', async () => {
      await sleep(800);
      const picked = () => p.$eval('#checkout-selected-seats', el => el.textContent.trim());
      await p.select('#ap-count', '3');
      await p.$eval('.r i[data-id="C2"]', el => el.click());
      expect(await picked() === 'C2, C3, C4', 'Bấm C2 chọn ra: ' + await picked());
      expect(await p.$eval('#seat-view', el => !el.hidden && /C2/.test(el.textContent)), 'Không thấy góc nhìn từ ghế C2');
      await p.waitForSelector('#sv-open canvas.on', { timeout: 15000 }); // ảnh chụp từ phòng 3D thay cho hình vẽ
      // Bấm vào hình: mở phòng chiếu 3D đúng ghế, xem cả phòng rồi đóng lại
      await p.click('#sv-open');
      await p.waitForSelector('dialog.s3[open]', { timeout: 10000 });
      expect(await p.$eval('#s3-title', el => /3D/.test(el.textContent)) && await p.$eval('#s3-title', el => el.textContent.includes('C')), 'Khung 3D không ghi tên ghế');
      // Sang ghế kế bên bằng phím, chọn rồi bỏ chọn ngay trong phòng 3D: sơ đồ ghế đổi theo
      const at = await p.$eval('#s3-title', el => el.textContent);
      await p.focus('.s3 canvas');
      await p.keyboard.down('Shift'); await p.keyboard.press('ArrowDown'); await p.keyboard.up('Shift');
      expect(await p.$eval('#s3-title', el => el.textContent) !== at, 'Không sang được ghế khác trong phòng 3D');
      const before = await picked();
      await p.click('[data-s3="pick"]');
      expect(await picked() !== before && await p.$eval('.s3-say', el => !el.hidden && !!el.textContent), 'Chọn ghế trong 3D không vào đơn');
      await p.click('[data-s3="pick"]');
      expect(await picked() === before, 'Bỏ chọn ghế trong 3D còn: ' + await picked());
      await p.click('[data-s3="whole"]');
      expect(await p.$eval('[data-s3="whole"]', el => el.getAttribute('aria-pressed')) === 'true', 'Không chuyển sang xem cả phòng');
      await p.click('[data-s3="close"]');
      expect(await p.$eval('dialog.s3', el => !el.open), 'Khung 3D không đóng');
      await p.$eval('.r i[data-id="C3"]', el => el.click());
      expect(await picked() === 'C2, C4', 'Bỏ C3 còn: ' + await picked());
      for (const s of ['C2', 'C4']) await p.$eval('.r i[data-id="' + s + '"]', el => el.click());
      expect(await p.$eval('#seat-view', el => el.hidden) && await picked() === 'Chưa chọn ghế', 'Bỏ hết ghế nhưng vẫn còn: ' + await picked());
    });

    await step('Chọn giúp 2 ghế VIP đẹp nhất', async () => {
      await p.select('#ap-type', 'vip');
      await p.select('#ap-count', '2');
      await p.click('#ap-go');
      const seats = await p.$eval('#checkout-selected-seats', el => el.textContent.trim());
      expect(await p.$eval('.flow-steps .now', el => el.textContent.trim()) === 'Ghế', 'Thanh 4 bước không ở bước Ghế');
      expect(/^[FG]\d+, [FG]\d+$/.test(seats), 'Ghế được chọn: ' + seats);
      await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), p.click('#btn-next-checkout')]);
      expect(/combo\.html/.test(p.url()), 'Không sang bước combo');
    });

    await step('Thêm 1 Combo Solo, sang thanh toán', async () => {
      await sleep(600);
      const add = await p.$('button[aria-label="Thêm Combo Solo"]');
      expect(add, 'Không thấy nút thêm combo');
      await add.click();
      await sleep(200);
      await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), p.click('#btn-next-checkout')]);
      expect(/checkout\.html/.test(p.url()), 'Không sang trang thanh toán');
    });

    await step('Quay lại sửa bắp nước rồi sang thanh toán: giữ ghế, giữ số combo; trang thanh toán không có ô chọn combo', async () => {
      await sleep(500);
      expect(await p.$$eval('main .qty-btn', l => l.length) === 0, 'Trang thanh toán vẫn còn ô chọn combo');
      await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), p.click('#btn-edit-combos')]);
      await sleep(500);
      expect(/combo\.html/.test(p.url()) && await p.$eval('#qty-solo', el => el.textContent) === '1', 'Mất số combo đã chọn khi quay lại');
      await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), p.click('#btn-next-checkout')]);
      expect(/checkout\.html/.test(p.url()) && /solo/.test(decodeURIComponent(p.url())), 'Không quay lại được trang thanh toán');
    });

    await step('Điện thoại 390×844: nút Thanh toán nằm trong màn hình, chưa tích ô đồng ý thì nhắc ngay tại chỗ', async () => {
      await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await sleep(500);
      const box = await p.$eval('#btn-submit-pay', el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, y: scrollY }; });
      expect(box.y === 0 && box.top > 0 && box.bottom <= 844, 'Nút Thanh toán không nằm trong màn hình: ' + JSON.stringify(box));
      await p.click('#btn-submit-pay');
      await sleep(200);
      expect(/đồng ý/.test(await p.$eval('#terms-msg', el => el.textContent)) && /checkout\.html/.test(p.url()), 'Không nhắc tích ô đồng ý');
      await p.setViewport({ width: 1280, height: 900 });
      await sleep(300);
    });

    await step('Đồng ý điều khoản, bấm Thanh toán -> trang VietQR', async () => {
      await sleep(800);
      const total = await p.$eval('#summary-total-amount', el => el.textContent);
      expect(/\d/.test(total), 'Chưa có tổng tiền');
      await p.click('#terms-checkbox');
      await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), p.click('#btn-submit-pay')]);
      expect(/gateway\.html\?order=BC\d{10}/.test(p.url()), 'Không sang trang VietQR: ' + p.url());
      st.code = new URL(p.url()).searchParams.get('order');
      await p.waitForFunction(() => /download=true/.test(document.getElementById('btn-save-qr').href), { timeout: 8000 });
      const save = await p.$eval('#btn-save-qr', a => a.href);
      expect(save.includes('des=' + st.code) && /amount=\d+/.test(save), 'Liên kết lưu mã QR sai: ' + save);
    });

    await step('Ngân hàng báo đã nhận tiền (sandbox) -> tự sang trang vé có mã vạch', async () => {
      const r = await api('/api/simulate-payment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scenario: 'OK', order_code: st.code }) });
      expect(r.status === 200, 'Sandbox lỗi: ' + JSON.stringify(r.data));
      await p.waitForFunction(() => /ticket\.html/.test(location.href), { timeout: 15000 });
      await p.waitForSelector('#ticket-barcode svg', { timeout: 10000 });
      await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await p.waitForFunction(() => document.getElementById('ticket-hall-name').textContent !== '—', { timeout: 5000 });
      const tk = await p.evaluate(() => { const b = document.querySelector('#ticket-cells').getBoundingClientRect(); return { bar: document.querySelector('#ticket-barcode svg').getBoundingClientRect().bottom, cells: b.bottom, text: document.querySelector('#ticket-cells').textContent.replace(/\s+/g, ' '), combo: document.querySelector('#ticket-combo-row').textContent }; });
      expect(tk.bar < 844 && tk.cells < 844, 'Mã vạch, giờ, phòng, ghế phải thấy ngay không cần cuộn: ' + JSON.stringify(tk));
      expect(/Combo Solo/.test(tk.combo) && /Chưa nhận/.test(tk.combo), 'Thiếu lời nhắc combo chưa nhận');
      await p.setViewport({ width: 1280, height: 900 });
      if (SHOTS) { await sleep(500); await p.screenshot({ path: path.join(SHOTS, 'e2e-ticket.png'), fullPage: true }); }
      const tok = await p.evaluate(() => localStorage.getItem('BETA_AUTH_TOKEN'));
      const v = await api('/api/order-status?code=' + st.code, { headers: { Authorization: 'Bearer ' + tok } });
      expect(v.data.status === 'CONFIRMED' && v.data.combos.solo === 1 && v.data.seats.length === 2, 'Đơn sai: ' + JSON.stringify({ s: v.data.status, c: v.data.combos }));
      st.qr = v.data.ticket_barcode;
      expect(/^BC\d{18}$/.test(st.qr || ''), 'Mã vạch sai dạng: ' + st.qr);
    });

    await step('Nhân viên quầy đăng nhập admin, soát vé: hợp lệ; soát lần 2: bị chặn', async () => {
      const a = await browser.newPage();
      await a.setViewport({ width: 1280, height: 900 });
      a.on('pageerror', e => errors.push('admin: ' + e.message));
      if (process.env.DEBUG_E2E) a.on('response', async r => { if (r.url().includes('/api/admin')) console.log('  [admin]', r.status(), (r.request().postData() || r.url()).slice(0, 70), (await r.text().catch(() => '')).slice(0, 120)); });
      await a.goto(B + '/admin.html', { waitUntil: 'networkidle2' });
      await a.type('#lg-email', 'quay@beta.local');
      await a.type('#lg-pass', 'beta-admin');
      await a.$eval('#login-form button', el => el.click());
      // Chờ đăng nhập xong hẳn (thanh tài khoản hiện, danh sách tab đã lọc theo vai trò)
      await a.waitForFunction(() => !document.getElementById('who').hidden && document.getElementById('tabs').style.display === 'flex', { timeout: 10000 });
      await a.$eval('#tabs button[data-tab="quay"]', el => el.click());
      await a.waitForSelector('#ck-input', { visible: true, timeout: 5000 });
      // Quầy đang chọn rạp khác: báo "VÉ CỦA RẠP KHÁC", vé chưa bị đánh dấu đã soát
      await a.waitForFunction(() => document.querySelectorAll('#qc-cinema option').length > 1, { timeout: 5000 });
      const other = await a.$eval('#qc-cinema', s => [...s.options].map(o => o.value).find(v => v !== 'beta-thanh-xuan'));
      await a.select('#qc-cinema', other);
      await a.type('#ck-input', st.qr);
      await a.keyboard.press('Enter');
      await a.waitForFunction(() => /RẠP KHÁC/.test(document.getElementById('ck-result').innerText), { timeout: 10000 });
      if (SHOTS) await a.screenshot({ path: path.join(SHOTS, 'e2e-quay-rap-khac.png') });
      // Chọn đúng rạp rồi quét lại: hợp lệ
      await a.select('#qc-cinema', 'beta-thanh-xuan');
      await a.type('#ck-input', st.qr);
      await a.keyboard.press('Enter');
      // Đơn có combo chưa nhận: nhắc trước, vé chưa bị đánh dấu đã soát; nhân viên xác nhận rồi mới vào
      await a.waitForFunction(() => /Combo chưa nhận/.test(document.getElementById('ck-result').innerText), { timeout: 10000 });
      await a.$eval('#ck-result .ck-actions button', el => el.click());
      await a.waitForFunction(() => /HỢP LỆ – MỜI VÀO|KHÔNG HỢP LỆ/.test(document.getElementById('ck-result').innerText), { timeout: 10000 });
      if (SHOTS) await a.screenshot({ path: path.join(SHOTS, 'e2e-quay-hop-le.png') });
      const first = await a.$eval('#ck-result', el => el.innerText);
      expect(/HỢP LỆ – MỜI VÀO/.test(first), 'Lần 1: ' + first.slice(0, 120));
      expect(/1 × Combo Solo|Ghế/.test(first), 'Thiếu thông tin ghế');
      await a.type('#ck-input', st.qr);
      await a.keyboard.press('Enter');
      await a.waitForFunction(() => /ĐÃ ĐƯỢC SOÁT/.test(document.getElementById('ck-result').innerText), { timeout: 10000 });
    });

    // ===== Đợt 12: bán vé tại quầy, hủy suất chiếu =====
    let quay = null;
    await step('Nhân viên quầy mở ca, bán vé tiền mặt, in được vé', async () => {
      const a = await browser.newPage();
      await a.setViewport({ width: 1280, height: 900 });
      a.on('pageerror', e => errors.push('bán vé: ' + e.message));
      const click = async (sel) => { await a.waitForSelector(sel, { visible: true, timeout: 8000 }); await a.$eval(sel, el => el.click()); };
      await a.goto(B + '/admin.html#banve', { waitUntil: 'networkidle2' });
      if (await a.$eval('body', b => !b.classList.contains('authed'))) {
        await a.type('#lg-email', 'quay@beta.local');
        await a.type('#lg-pass', 'beta-admin');
        await click('#login-form button');
      }
      await a.waitForSelector('#os-cinema option[value="beta-thanh-xuan"]', { timeout: 8000 });
      await a.select('#os-cinema', 'beta-thanh-xuan');
      await a.type('#os-cash', '500000');
      await click('#bv-noshift button.primary');
      await a.waitForSelector('#bv-date', { visible: true, timeout: 8000 });
      const next = new Date(Date.now() + 31 * 3600e3).toISOString().slice(0, 10);
      const listed = a.waitForResponse(r => r.url().includes('date=' + next), { timeout: 8000 });
      await a.$eval('#bv-date', (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, next);
      await listed;
      await click('.bv-show');
      await click('[data-seat=C3]');
      await click('[data-seat=C4]');
      await a.waitForFunction(() => [...document.querySelectorAll('button')].some(b => /Giữ ghế và thu tiền/.test(b.textContent) && !b.disabled), { timeout: 8000 });
      await a.evaluate(() => [...document.querySelectorAll('button')].find(b => /Giữ ghế và thu tiền/.test(b.textContent)).click());
      await a.waitForSelector('#bv-cash', { visible: true, timeout: 8000 });
      await a.type('#bv-cash', '1000000');
      await a.evaluate(() => [...document.querySelectorAll('button')].find(b => /Đã thu đủ/.test(b.textContent)).click());
      await a.waitForSelector('dialog[open] .tk', { visible: true, timeout: 8000 });
      const tk = await a.$eval('dialog[open]', d => d.innerText);
      if (SHOTS) await a.screenshot({ path: path.join(SHOTS, 'e2e-ban-tai-quay.png') });
      quay = (tk.match(/BC\d{10}/) || [])[0];
      expect(quay && /C3/.test(tk) && /C4/.test(tk), 'Vé in thiếu mã đơn hoặc ghế: ' + tk.slice(0, 200));
      await a.close();
    });

    await step('Quản lý hủy suất: vé quầy hết hiệu lực, trang đơn hàng hướng dẫn nhận lại tiền tại quầy', async () => {
      const lg = await api('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'login', email: 'quanly@beta.local', password: 'beta-admin' }) });
      const o = await api('/api/order-status?code=' + quay);
      const r = await api('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + lg.data.token }, body: JSON.stringify({ action: 'showtime_cancel', id: o.data.showtime_id, reason: 'Máy chiếu hỏng' }) });
      expect(r.status === 200, 'Không hủy được suất: ' + JSON.stringify(r.data));
      const k = await browser.newPage();
      await k.setRequestInterception(true);
      k.on('request', q => EXTERNAL.test(q.url()) ? q.abort() : q.continue());
      k.on('pageerror', e => errors.push('đơn hàng: ' + e.message));
      await k.goto(B + '/order.html?code=' + quay, { waitUntil: 'networkidle2' });
      const t = await k.$eval('#od-root', el => el.innerText);
      if (SHOTS) await k.screenshot({ path: path.join(SHOTS, 'e2e-suat-huy.png'), fullPage: true });
      expect(/đã bị rạp hủy/.test(t) && /quầy vé của rạp để nhận lại tiền/.test(t), 'Trang đơn hàng thiếu hướng dẫn: ' + t.slice(0, 400));
      expect(!/Điền biểu mẫu/.test(t), 'Đơn quầy không được yêu cầu điền biểu mẫu');
      await k.close();
    });

    // ===== Đợt 8 + 9: điện thoại – menu ☰, tìm rạp không dấu, trang Rạp; Mua vé nhanh 4 bước =====
    await step('Điện thoại: mở menu ☰, tìm "my dinh" ra Beta Mỹ Đình (máy chủ báo bận một lần thì tự tải lại), mở trang rạp có suất chiếu', async () => {
      const m = await browser.newPage(); let busy = false;
      await m.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await m.setRequestInterception(true);
      m.on('request', r => {
        if (busy && /action=cinemas$/.test(r.url())) { busy = false; return r.respond({ status: 429, contentType: 'application/json', body: '{"ok":false}' }); }
        return EXTERNAL.test(r.url()) ? r.abort() : r.continue();
      });
      m.on('pageerror', e => errors.push(e.message));
      await m.goto(B + '/home.html', { waitUntil: 'networkidle2' });
      await m.waitForSelector('.hdr-burger', { visible: true });
      await m.$eval('.hdr-burger', el => el.click());
      await m.waitForFunction(() => document.body.classList.contains('drawer-open'));
      const items = await m.$$eval('#site-drawer .sd-nav a', as => as.map(a => a.getAttribute('href')));
      expect(items.includes('rap.html') && items.includes('schedule.html'), 'Menu thiếu mục: ' + items.join(','));
      await m.keyboard.press('Escape');
      await m.waitForFunction(() => !document.body.classList.contains('drawer-open'));
      await m.evaluate(() => sessionStorage.clear()); busy = true;   // quên danh sách rạp đã nhớ để phải hỏi máy chủ
      await m.$eval('.hdr-search', el => el.click());
      await m.waitForSelector('#ss-q', { visible: true });
      await m.type('#ss-q', 'my dinh');
      expect(await m.$eval('#ss-q', el => el.value) === 'my dinh', 'Ô tìm kiếm làm mất chữ khi khách gõ ngay sau khi mở');
      expect(!busy, 'Ô tìm kiếm chưa hỏi danh sách rạp');
      const stuck = (at) => async (e) => { throw new Error(at + ': ' + e.message + ' – ' + await m.evaluate(() => [location.href, 'con trỏ ở ' + ((document.activeElement || {}).id || (document.activeElement || {}).className), ((document.getElementById('ss-list') || {}).innerText || '').slice(0, 160)].join(' | '))); };
      await m.waitForFunction(() => /Mỹ Đình/.test(document.getElementById('ss-list').innerText), { timeout: 8000 }).catch(stuck('chờ kết quả tìm'));
      await m.keyboard.press('Enter');
      await m.waitForFunction(() => /rap\.html\?id=beta-my-dinh/.test(location.href), { timeout: 8000 }).catch(stuck('bấm Enter mở trang rạp'));
      await m.waitForFunction(() => document.querySelectorAll('#rd-shows .rd-times a').length > 0, { timeout: 10000 });
      const over = await m.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(over <= 2, 'Trang rạp tràn ngang ' + over + 'px');
      await m.close();
    });

    await step('Trang chủ: một ô chọn rạp ở đầu trang, đổi rạp thì lịch và khung mua vé đổi theo; Mua vé nhanh Phim → Ngày → Suất vào thẳng trang chọn ghế', async () => {
      await p.bringToFront(); // tab nền không chạy requestAnimationFrame -> waitForFunction treo
      await p.goto(B + '/home.html', { waitUntil: 'networkidle2' });
      await p.waitForFunction(() => document.querySelectorAll('#qb-movie option[value]:not([value=""])').length > 0, { timeout: 8000 });
      // Giờ chiếu hôm nay theo rạp đang chọn, dẫn thẳng tới sơ đồ ghế; đổi rạp thì giờ và khung mua vé cùng đổi
      await p.waitForSelector('#timeline a[href^="seats.html?showtime="]', { timeout: 8000 });
      const TOP = 'select.cinema-select-official';
      const pickers = await p.$$eval('select', ss => ss.filter(s => [...s.options].some(o => o.value === 'beta-my-dinh')).map(s => s.className));
      expect(pickers.length === 1 && /cinema-select-official/.test(pickers[0]), 'Trang chủ phải có đúng một ô chọn rạp, ở đầu trang: ' + pickers.join(' | '));
      // Rạp khác phải có chiếu phim sẽ chọn bên dưới: rạp đang nhớ tùy suất đã mua ở bước trước, chạy lúc gần nửa đêm là khác
      const showing = await p.evaluate(async () => [...new Set((await (await fetch('/api/catalog?action=showtimes&days=7&movie=suzume')).json()).showtimes.map(s => s.cinema_id))]);
      const [other, otherName] = await p.$eval(TOP, (s, ids) => { const o = [...s.options].find(x => x.value !== s.value && ids.includes(x.value)); return [o.value, o.textContent.replace(/ \(.*/, '')]; }, showing);
      await p.select(TOP, other);
      expect(/\/home/.test(p.url()), 'Đổi rạp ở trang chủ không được rời trang: ' + p.url());
      await p.waitForFunction((name) => [...document.querySelectorAll('.at-cinema')].every(x => x.textContent === name) && !document.querySelector('#timeline.wait') && document.querySelector('#timeline a[href^="seats.html?showtime="]'), { timeout: 8000 }, otherName);
      const own = await p.evaluate(async (id) => { const r = await (await fetch('/api/catalog?action=showtimes&days=7&cinema=' + id)).json(); const ids = new Set(r.showtimes.map(s => s.id)); return [...document.querySelectorAll('#timeline a[href^="seats.html?showtime="]')].every(a => ids.has(new URL(a.href).searchParams.get('showtime'))); }, other);
      expect(own, 'Giờ chiếu trên trang chủ không thuộc rạp vừa chọn');
      await p.select('#qb-movie', 'suzume');
      const qbState = () => p.evaluate(() => ['qb-movie', 'qb-date', 'qb-time'].map(id => { const e = document.getElementById(id); return id + '=' + e.value + (e.disabled ? '(khóa)' : '') + '[' + e.options.length + ': ' + (e.options[0] || {}).textContent + ']'; }).join(' '));
      await p.waitForFunction(() => [...document.querySelectorAll('#qb-time option')].some(o => o.value && !o.disabled), { timeout: 8000 }).catch(async (e) => { throw new Error('suất: ' + e.message + ' – ' + await qbState()); });
      const t = await p.$$eval('#qb-time option', os => (os.find(o => o.value && !o.disabled) || {}).value);
      expect(t, 'Không có suất còn ghế');
      await p.select('#qb-time', t);
      await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2' }), p.$eval('#qb-go', el => el.click())]);
      expect(p.url().includes('seats.html?showtime=' + t), 'Sai trang: ' + p.url());
      await p.waitForSelector('.r i[data-id]', { timeout: 8000 });
    });

    // ===== Đợt F: các trang về tiền chỉ in số thật của đơn, biểu mẫu nhận tiền không chọn sẵn thay khách =====
    await step('Chuyển thiếu, chuyển thừa, khai tài khoản nhận tiền: đúng số của đơn, không có số mẫu', async () => {
      await p.goto(B + '/404.html');
      const x = await p.evaluate(async () => {
        const J = { 'Content-Type': 'application/json' }, j = (u, o) => fetch('/api/' + u, o).then(r => r.json());
        const reg = await j('auth?action=register', { method: 'POST', headers: J, body: JSON.stringify({ full_name: 'Khach Dot F', email: 'dotf' + Date.now() + '@x.vn', phone: '09' + String(Date.now()).slice(-8), password: 'Matkhau2026', accept_terms: true }) });
        localStorage.setItem('BETA_AUTH_TOKEN', reg.token); localStorage.setItem('BETA_AUTH_USER', JSON.stringify(reg.user));
        const sts = (await j('catalog?action=showtimes&days=7&movie=suzume')).showtimes, st = sts[sts.length - 1];
        const mk = async (seat, ...sc) => {
          const o = await j('create-order', { method: 'POST', headers: { ...J, Authorization: 'Bearer ' + reg.token }, body: JSON.stringify({ showtime_id: st.id, seats: [seat] }) });
          for (const [scenario, custom_amount] of sc) await j('simulate-payment', { method: 'POST', headers: J, body: JSON.stringify({ scenario, order_code: o.code, custom_amount }) });
          return o;
        };
        const a = await mk('A1', ['SHORT', 15000]), b = await mk('A3', ['EXCESS']), c = await mk('B1', ['NO_SOURCE'], ['LATE']);
        return { short: a.code, over: b.code, late: c.code, total: a.total, movie: st.movie_key };
      });
      const num = (s) => Number(String(s).replace(/\D/g, ''));
      await p.goto(B + '/underpay.html?order=' + x.short, { waitUntil: 'networkidle2' });
      await p.waitForSelector('#order-card:not([hidden])', { timeout: 8000 });
      const u = await p.evaluate(() => ({ paid: document.getElementById('underpay-paid-amount').textContent, left: document.getElementById('underpay-remaining-amount').textContent, qr: document.getElementById('underpay-qr-img').src, card: document.getElementById('order-card').textContent }));
      expect(num(u.paid) === 15000 && num(u.left) === x.total - 15000 && u.qr.includes('amount=' + (x.total - 15000) + '&'), 'Sai số còn thiếu: ' + JSON.stringify(u));
      expect(/A1/.test(u.card) && !/Combo/.test(u.card), 'Đơn không có bắp nước mà vẫn in combo: ' + u.card);
      await p.goto(B + '/overpay.html?order=' + x.over, { waitUntil: 'networkidle2' });
      await p.waitForSelector('#over-money:not([hidden])', { timeout: 8000 });
      const o = await p.evaluate(() => ['overpay-paid-amount', 'overpay-total-amount', 'overpay-excess-amount'].map(id => document.getElementById(id).textContent));
      expect(num(o[0]) - num(o[1]) === num(o[2]) && num(o[2]) > 0, 'Sai phần chuyển thừa: ' + o.join(' / '));
      await p.goto(B + '/refund.html?order=' + x.late, { waitUntil: 'networkidle2' });
      await p.waitForFunction(() => /\d/.test(document.getElementById('refund-amount-display').textContent), { timeout: 8000 });
      const r = await p.evaluate(() => ({ bank: document.getElementById('bank-select').value, agree: document.getElementById('confirm-agree').checked, name: document.getElementById('acc-name').value, amount: document.getElementById('refund-amount-display').textContent }));
      expect(r.bank === '' && !r.agree && r.name === '' && num(r.amount) === x.total, 'Biểu mẫu nhận tiền chọn sẵn thay khách: ' + JSON.stringify(r));
      await p.goto(B + '/underpay.html?order=BC0000000001', { waitUntil: 'networkidle2' });
      await p.waitForFunction(() => /Chưa mở được đơn này/.test(document.querySelector('main').textContent), { timeout: 8000 });
      // Bước chọn suất: ngày nào trên dải cũng có suất, bấm ô suất là sang thẳng bước Ghế, không có thẻ tóm tắt
      await p.goto(B + '/booking.html?movie=' + x.movie, { waitUntil: 'networkidle2' });
      await p.waitForSelector('#showtime-groups a.slot', { timeout: 8000 });
      await p.$eval('#date-selector .day-btn:last-child', el => el.click());
      await p.waitForFunction(() => document.querySelector('#date-selector .day-btn:last-child').getAttribute('aria-pressed') === 'true' && document.querySelector('#showtime-groups a.slot'), { timeout: 8000 });
      expect(await p.evaluate(() => !document.getElementById('btn-submit-seats') && !/\d đ/.test(document.getElementById('showtime-groups').textContent)), 'Bước chọn suất còn thẻ tóm tắt hoặc còn ghi giá');
      await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.$eval('#showtime-groups a.slot', el => el.click())]);
      expect(/\/seats(\.html)?\?showtime=/.test(p.url()), 'Bấm suất không sang bước Ghế: ' + p.url());
    });

    // ===== Đợt 10: Quản lý sửa phim + thêm banner trong admin -> trang chủ hiện đúng =====
    await step('Quản lý đổi tên phim, thêm banner -> trang chủ hiện tên mới và banner mới', async () => {
      // Ngày khởi chiếu phải ở tương lai: tới ngày thì phim "Sắp chiếu" tự thành "Đang chiếu" (Đợt 17)
      const release = new Date(Date.now() + 7 * 3600e3 + 7 * 864e5).toISOString().slice(0, 10);
      const releaseVn = release.split('-').reverse().join('/');
      await p.bringToFront();
      await p.goto(B + '/home.html', { waitUntil: 'networkidle2' });
      const r = await p.evaluate(async (release) => {
        const j = (u, o) => fetch(u, o).then(x => x.json());
        const lg = await j('/api/admin?action=login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'quanly@beta.local', password: 'beta-admin' }) });
        const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + lg.token };
        const cat = await j('/api/admin?action=catalog', { headers: H });
        const m = cat.movies.find(x => x.id === 'suzume');
        const a = await j('/api/admin', { method: 'POST', headers: H, body: JSON.stringify({ action: 'movie_save', ...m, id: 'suzume', title: 'SUZUME BẢN CHIẾU LẠI', cast: m.cast_list, status: 'SOON', release_date: release }) });
        const b = await j('/api/admin', { method: 'POST', headers: H, body: JSON.stringify({ action: 'banner_save', title: 'Banner kiểm thử Đợt 10', image: 'images/t3.webp', link: 'phim/suzume' }) });
        return { a: a.ok, b: b.ok, err: a.error || b.error };
      }, release);
      expect(r.a && r.b, 'Lưu không được: ' + r.err);
      await p.goto(B + '/home.html', { waitUntil: 'networkidle2' });
      await p.waitForFunction(() => [...document.querySelectorAll('#movie-grid .movie-title-official')].some(t => t.textContent.includes('Suzume Bản Chiếu Lại')), { timeout: 8000 }).catch(async (e) => { throw new Error('thẻ phim: ' + e.message + ' – ' + await p.evaluate(() => [...document.querySelectorAll('#movie-grid .movie-title-official')].map(t => t.textContent.trim()).join(' | '))); });
      const card = await p.evaluate(() => { const c = document.querySelector('#movie-grid .movie-card[data-key="suzume"]'); return { tab: c.dataset.tab, buy: c.querySelector('.ma-buy').textContent.trim(), meta: c.querySelector('.movie-meta-official').textContent }; });
      expect(/soon/.test(card.tab) && /Đặt trước/.test(card.buy) && card.meta.includes(releaseVn), 'Thẻ phim chưa theo admin: ' + JSON.stringify(card));
      await p.waitForFunction(() => [...document.querySelectorAll('.slider-item img')].some(i => i.alt === 'Banner kiểm thử Đợt 10'), { timeout: 8000 }).catch(async (e) => { throw new Error('banner: ' + e.message + ' – ' + await p.evaluate(async () => [...document.querySelectorAll('.slider-item img')].map(i => i.alt).join(' | ') + ' / API: ' + JSON.stringify(await (await fetch('/api/catalog?action=banners')).json()))); });
      const href = await p.$eval('.slider-item a', a => a.getAttribute('href'));
      expect(href === 'phim/suzume', 'Banner chưa có link: ' + href);
    });

    expect(!errors.length, 'Lỗi JavaScript: ' + errors.join(' | '));
    if (SHOTS) {
      for (const [w, h, name] of [[1280, 900, 'desktop'], [390, 844, 'mobile']]) {
        await p.setViewport({ width: w, height: h });
        await p.goto(B + '/booking.html?movie=suzume&cinema=beta-thanh-xuan', { waitUntil: 'networkidle2' });
        await p.waitForSelector('#date-selector .day-btn', { timeout: 10000 });
        await p.screenshot({ path: path.join(SHOTS, 'e2e-booking-' + name + '.png') });
      }
    }
    ok = true;
  } catch (e) {
    if (errors.length) console.log('Lỗi JavaScript trên trang:', errors.join(' | '));
  } finally {
    await browser.close();
    srv.stop();
  }
  for (const [s, name, ms] of steps) console.log(s, name, ms != null ? `(${ms} ms)` : '');
  console.log(ok ? '\n✓ Luồng đặt vé trọn vẹn chạy đúng trên trình duyệt' : '\n✗ Kiểm thử e2e LỖI');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
