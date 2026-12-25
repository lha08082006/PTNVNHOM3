// tools/a11y-test.js - Kiểm tra tiếp cận (WCAG 2.1 A/AA) bằng axe-core trên các trang khách (Đợt 6)
// Chạy: npm run test:a11y         (lỗi mức "critical" / "serious" -> thất bại)
//       npm run test:a11y -- --all (in cả lỗi mức "moderate" / "minor" để sửa dần)
// Mỗi trang kiểm tra hai lần: máy tính 1280 px và điện thoại 390 px (menu, bảng, thanh dưới khác nhau nên lỗi cũng khác nhau).
// Cần Chrome/Edge (đặt CHROME_PATH nếu không tự tìm thấy – không có thì bỏ qua).
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHOW_ALL = process.argv.includes('--all');
const PAGES = ['home', 'schedule', 'gia-ve', 'tin-tuc', 'tin-tuc?id=bai', 'bap-nuoc', 'thue-rap', 'rap', 'rap?id=beta-my-dinh', 'support', 'auth', 'policy', 'offline', '404', 'betabot', 'account',
  'phim/suzume', 'booking', 'seats', 'combo', 'checkout', 'gateway', 'verify', 'underpay', 'overpay', 'order', 'ticket', 'invoice', 'refund', 'refund-track', 'ticket-cancelled', 'ticket-refunded',
  'admin', 'admin#tongquan', 'admin#banve', 'admin#quay', 'admin#cskh', 'admin#ketoan', 'admin#danhmuc', 'admin#it', 'admin#nhansu'].filter(n => !process.env.A11Y_ONLY || process.env.A11Y_ONLY.split(',').includes(n));
const EXTERNAL = /fonts\.googleapis|fonts\.gstatic|qr\.sepay\.vn|img\.vietqr|youtube\.com|ytimg\.com/;
const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); s.on('error', no); });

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

(async () => {
  if (!exe) { console.log('Bỏ qua kiểm tra tiếp cận: không tìm thấy Chrome/Edge (đặt CHROME_PATH).'); return; }
  const puppeteer = require('puppeteer-core');
  const AXE = require.resolve('axe-core/axe.min.js');
  const srv = await startServer();
  const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
  let bad = 0, ctx = null;
  const open = async (viewport) => {
    const p = await browser.newPage();
    await p.setBypassCSP(true); // axe-core nạp bằng addScriptTag = script inline; CSP đã bỏ 'unsafe-inline' (208dbec) nên phải bỏ qua CSP khi kiểm thử
    await p.setViewport(viewport);
    await p.setRequestInterception(true);
    p.on('request', r => EXTERNAL.test(r.url()) ? r.abort() : r.continue());
    p.on('dialog', d => d.dismiss());
    return p;
  };
  try {
    const p = await open({ width: 1280, height: 900 });
    // Dữ liệu mẫu: tài khoản + một đơn đã thanh toán để các trang đơn / vé / chọn ghế có nội dung
    await p.goto(srv.url + '/home.html', { waitUntil: 'networkidle2' });
    ctx = await p.evaluate(async () => {
      const j = (u, o) => fetch(u, o).then(r => r.json());
      const reg = await j('/api/auth?action=register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ full_name: 'Khach A11y', email: 'a11y@x.vn', phone: '0908000111', password: 'Matkhau2026', accept_terms: true }) });
      localStorage.setItem('BETA_AUTH_TOKEN', reg.token); localStorage.setItem('BETA_AUTH_USER', JSON.stringify(reg.user));
      const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + reg.token };
      const sts = (await j('/api/catalog?action=showtimes&days=7')).showtimes; const st = sts[sts.length - 1];
      const o = await j('/api/create-order', { method: 'POST', headers: H, body: JSON.stringify({ showtime_id: st.id, seats: ['D4'] }) });
      await j('/api/simulate-payment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scenario: 'OK', order_code: o.code }) });
      const o2 = await j('/api/create-order', { method: 'POST', headers: H, body: JSON.stringify({ showtime_id: st.id, seats: ['E4'] }) }); // chưa thanh toán: trang VietQR, trang xác minh
      const kind = async (seat, ...sc) => { const x = await j('/api/create-order', { method: 'POST', headers: H, body: JSON.stringify({ showtime_id: st.id, seats: [seat] }) }); for (const scenario of sc) await j('/api/simulate-payment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scenario, order_code: x.code, ...(scenario === 'SHORT' ? { custom_amount: 10000 } : {}) }) }); return x.code; };
      const short = await kind('A1', 'SHORT'), over = await kind('A3', 'EXCESS'), late = await kind('B1', 'NO_SOURCE', 'LATE');
      const staff = await j('/api/admin?action=login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'quanly@beta.local', password: 'beta-admin' }) });
      return { staff: staff.token, st: st.id, code: o.code, pend: o2.code, short, over, late, movie: st.movie_key, cinema: st.cinema_id };
    });
    const url = (name) => name === 'booking' ? `/booking.html?movie=${ctx.movie}&cinema=${ctx.cinema}` : name === 'combo' ? `/combo.html?showtime=${ctx.st}&seats=D6`
      : name === 'gateway' || name === 'verify' ? `/${name}.html?order=${ctx.pend}` : name === 'seats' ? '/seats.html?showtime=' + ctx.st : name === 'checkout' ? `/checkout.html?showtime=${ctx.st}&seats=D6` : name === 'order' ? '/order.html?code=' + ctx.code
      : ['ticket', 'invoice', 'refund-track', 'ticket-cancelled', 'ticket-refunded'].includes(name) ? `/${name}.html?order=${ctx.code}` : name === 'underpay' ? '/underpay.html?order=' + ctx.short : name === 'overpay' ? '/overpay.html?order=' + ctx.over : name === 'refund' ? '/refund.html?order=' + ctx.late
      : name.startsWith('phim/') ? '/' + name : name.includes('?') ? '/' + name.replace('?', '.html?') : '/' + name.split('#')[0] + '.html';
    const check = async (p, name, size) => {
      await p.goto(srv.url + url(name), { waitUntil: 'networkidle2' });
      if (name.startsWith('admin#')) {   // trang nội bộ: vào bằng tài khoản Quản lý rồi mở từng mục
        await p.evaluate(t => sessionStorage.setItem('beta_staff_token', t), ctx.staff);
        await p.reload({ waitUntil: 'networkidle2' });
        await p.$eval(`[data-tab="${name.split('#')[1]}"]`, b => b.click());
      }
      await new Promise(r => setTimeout(r, 700));
      await p.addScriptTag({ path: AXE });
      const res = await p.evaluate(async () => {
        const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
        return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, n: v.nodes.length, sample: v.nodes.slice(0, 2).map(x => x.target.join(' ')).join(' | '),
          detail: v.id === 'color-contrast' ? v.nodes.map(x => { const d = (x.any[0] || {}).data || {}; return x.target.join(' ') + ' ' + d.fgColor + '/' + d.bgColor + ' ' + d.contrastRatio + ':1 (' + d.fontSize + (d.fontWeight >= 700 ? ' bold' : '') + ')'; }) : [] }));
      });
      const serious = res.filter(v => v.impact === 'critical' || v.impact === 'serious');
      bad += serious.length;
      const shown = SHOW_ALL ? res : serious;
      console.log(`${serious.length ? '✗' : '✓'} ${name} [${size}]${res.length - serious.length ? ` (${res.length - serious.length} lỗi nhẹ${SHOW_ALL ? '' : ', xem bằng --all'})` : ''}`);
      for (const v of shown) {
        console.log(`    [${v.impact}] ${v.id} ×${v.n}: ${v.help}\n      ${v.sample}`);
        // --detail: màu chữ / nền và tỷ lệ tương phản của từng phần tử (để biết sửa màu nào)
        if (process.argv.includes('--detail')) (v.detail || []).forEach(d => console.log('        ' + d));
      }
      if (name.startsWith('admin')) await p.evaluate(() => sessionStorage.clear());
    };
    const phone = await open({ width: 390, height: 844, isMobile: true, hasTouch: true });
    for (const name of PAGES) {
      await p.bringToFront(); await check(p, name, 'máy tính');
      await phone.bringToFront(); await check(phone, name, 'điện thoại');
    }
  } finally {
    await browser.close();
    srv.stop();
  }
  console.log(bad ? `\n${bad} nhóm lỗi tiếp cận nghiêm trọng` : '\n✓ Không có lỗi tiếp cận mức nghiêm trọng (WCAG 2.1 AA)');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
