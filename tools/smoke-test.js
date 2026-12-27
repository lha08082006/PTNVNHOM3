// tools/smoke-test.js - Kiểm thử nhanh toàn bộ luồng chính ở chế độ bộ nhớ trong (không đụng Supabase thật)
// Chạy: npm test
process.env.DB_MODE = 'mock';
delete process.env.ADMIN_KEY;
delete process.env.SEPAY_WEBHOOK_KEY;
delete process.env.AUTH_SECRET;

const assert = require('assert');
const api = (name) => require('../lib/routes/' + name);

// Gọi handler kiểu Vercel trong cùng tiến trình
async function call(name, { method = 'GET', query = {}, body = {}, token, headers = {} } = {}) {
  if (name === 'auth' && query.action === 'register' && body && !('accept_terms' in body)) body = { ...body, accept_terms: true };
  const req = { method, query, body, headers: { ...headers, ...(token ? { authorization: 'Bearer ' + token } : {}) } };
  let status = null;
  let data;
  const res = {
    statusCode: 200, headers: {}, body: undefined,
    status(c) { status = c; return this; },
    json(d) { data = d; return this; },
    setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; }
  };
  await api(name)(req, res);
  return { status: status == null ? res.statusCode : status, data, headers: res.headers, body: res.body };
}

const results = [];
// Suất thử tính theo giờ đang chạy: tránh phút chia hết cho 5 để không trùng suất mẫu (09:30, 12:15…) ở bất kỳ giờ nào
const offSeed = (ms) => new Date(Math.floor(ms / 60000) % 5 ? ms : ms - 60000);

async function test(name, fn) {
  try { await fn(); results.push(['✓', name]); } catch (e) { results.push(['✗', name + ' → ' + e.message]); }
}

(async () => {
  let tokA, tokB, code, ST;

  await test('Đăng ký + đăng nhập', async () => {
    const r = await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Khach A', email: 'a@test.vn', phone: '0901000001', password: 'Matkhau2026' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    tokA = r.data.token;
    const dup = await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Khach Trung', email: 'A@test.vn', phone: '0901000009', password: 'Matkhau2026' } });
    assert.strictEqual(dup.status, 409);
    const bad = await call('auth', { method: 'POST', query: { action: 'login' }, body: { login: 'a@test.vn', password: 'sai' } });
    assert.strictEqual(bad.status, 401);
    const ok = await call('auth', { method: 'POST', query: { action: 'login' }, body: { login: '0901000001', password: 'Matkhau2026' } });
    assert.strictEqual(ok.status, 200);
    const b = await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Khach B', email: 'b@test.vn', phone: '0901000002', password: 'Matkhau2026' } });
    tokB = b.data.token;
  });

  await test('Đặt vé bắt buộc đăng nhập', async () => {
    const r = await call('create-order', { method: 'POST', body: { movie_key: 'suzume', seats: ['A1'] } });
    assert.strictEqual(r.status, 401);
  });

  await test('Danh mục: lịch chiếu thật từ database', async () => {
    const mv = await call('catalog', { query: { action: 'movies' } });
    assert.ok(mv.data.movies.length >= 10);
    const r = await call('catalog', { query: { action: 'showtimes', days: 7 } });
    assert.ok(r.data.showtimes.length > 0);
    // Bản gọn cho trình duyệt: mỗi phim gửi một lần, ghép lại phải ra đúng bản đầy đủ; CDN được giữ 15 giây
    const lite = await call('catalog', { query: { action: 'showtimes', days: 7, compact: '1' } });
    assert.ok(lite.data.showtimes.every(s => !('movie' in s)));
    assert.deepStrictEqual(lite.data.showtimes.map(s => ({ ...s, movie: lite.data.showtime_movies[s.movie_key] })), r.data.showtimes);
    assert.ok(JSON.stringify(lite.data).length < JSON.stringify(r.data).length * 0.7);
    assert.match(lite.headers['Cache-Control'], /s-maxage=15/);
    // Chọn suất còn xa giờ chiếu nhất (để không bị "đã bắt đầu") VÀ có giá ngày thường chuẩn 45k / 50k / 100k,
    // để kết quả không đổi theo ngày chạy kiểm thử (cuối tuần, "Thứ Ba vui vẻ", suất sớm / khuya có giá khác)
    const std = r.data.showtimes.filter(s => s.prices.standard === 45000 && s.prices.vip === 50000 && s.prices.sweetbox === 100000);
    assert.ok(std.length > 0, 'cần ít nhất một suất giá ngày thường trong 7 ngày tới');
    ST = std[std.length - 1];
    assert.strictEqual(ST.seats_free, ST.seats_total);
    const one = await call('catalog', { query: { action: 'showtime', id: ST.id } });
    assert.strictEqual(one.data.showtime.id, ST.id);
    assert.strictEqual((await call('catalog', { query: { action: 'showtime', id: 'khong-co' } })).status, 404);
  });

  await test('Máy chủ tự tính giá, chặn sửa giá', async () => {
    const base = { showtime_id: ST.id };
    assert.strictEqual((await call('create-order', { method: 'POST', token: tokA, body: { showtime_id: 'sai', seats: ['A1'] } })).status, 400);
    const cheat = await call('create-order', { method: 'POST', token: tokA, body: { ...base, seats: ['A1'], total: 1000 } });
    assert.strictEqual(cheat.status, 409);
    const fake = await call('create-order', { method: 'POST', token: tokA, body: { ...base, seats: ['Z99'] } });
    assert.strictEqual(fake.status, 400);
    const r = await call('create-order', { method: 'POST', token: tokA, body: { ...base, seats: ['A1', 'F2', 'H1-H2'], combos: { couple: 1 }, voucher: 'betavip' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.total, 45000 + 50000 + 100000 + 89000 - 20000);
    code = r.data.code;
  });

  await test('Không bán trùng ghế', async () => {
    const r = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: ST.id, seats: ['F2'] } });
    assert.strictEqual(r.status, 409);
    const after = await call('catalog', { query: { action: 'showtime', id: ST.id } });
    assert.strictEqual(after.data.showtime.seats_free, ST.seats_total - 3);
  });

  await test('Lịch sử đơn chỉ thấy đơn của mình', async () => {
    const a = await call('orders', { token: tokA });
    assert.strictEqual(a.data.orders.length, 1);
    const b = await call('orders', { token: tokB });
    assert.strictEqual(b.data.orders.length, 0);
    const anon = await call('orders');
    assert.strictEqual(anon.status, 401);
  });

  await test('Thanh toán (sandbox) -> xuất vé', async () => {
    const r = await call('simulate-payment', { method: 'POST', body: { scenario: 'OK', order_code: code } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const s = await call('order-status', { query: { code }, token: tokA }); // chủ đơn xem đầy đủ
    assert.strictEqual(s.data.status, 'CONFIRMED');
    assert.strictEqual(s.data.has_ticket, true);
    assert.strictEqual(s.data.customer_name, 'Khach A');
  });

  await test('Gửi lại vé qua email: chỉ chủ đơn, giới hạn số lần', async () => {
    const q = { action: 'resend-ticket', code };
    assert.strictEqual((await call('order-action', { method: 'POST', query: q })).status, 401);
    assert.strictEqual((await call('order-action', { method: 'POST', query: q, token: tokB })).status, 404); // đơn của người khác
    for (let i = 0; i < 3; i++) {
      const r = await call('order-action', { method: 'POST', query: q, token: tokA });
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.match(r.data.email, /\*\*\*@/); // không trả lại email đầy đủ
    }
    assert.strictEqual((await call('order-action', { method: 'POST', query: q, token: tokA })).status, 429);
  });

  await test('Khách tự hủy đơn chờ thanh toán: nhả ghế ngay, không hủy được đơn đã có vé', async () => {
    const before = (await call('catalog', { query: { action: 'showtime', id: ST.id } })).data.showtime.seats_free;
    const r = await call('create-order', { method: 'POST', token: tokA, body: { showtime_id: ST.id, seats: ['B5', 'B6'] } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const held = (await call('catalog', { query: { action: 'showtime', id: ST.id } })).data.showtime.seats_free;
    assert.strictEqual(held, before - 2);
    const q = { action: 'cancel', code: r.data.code };
    assert.strictEqual((await call('order-action', { method: 'POST', query: q, token: tokB })).status, 404);
    const c = await call('order-action', { method: 'POST', query: q, token: tokA });
    assert.strictEqual(c.status, 200, JSON.stringify(c.data));
    assert.ok(['CANCELLED', 'EXPIRED'].includes(c.data.status), c.data.status);
    assert.strictEqual(c.data.has_ticket, false);
    const after = (await call('catalog', { query: { action: 'showtime', id: ST.id } })).data.showtime.seats_free;
    assert.strictEqual(after, before); // ghế đã nhả
    assert.strictEqual((await call('order-action', { method: 'POST', query: q, token: tokA })).status, 409); // hủy lại
    assert.strictEqual((await call('order-action', { method: 'POST', query: { action: 'cancel', code }, token: tokA })).status, 409); // đơn đã xuất vé
    // Người khác đặt lại được đúng ghế vừa nhả
    const again = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: ST.id, seats: ['B5'] } });
    assert.strictEqual(again.status, 200, JSON.stringify(again.data));
    await call('order-action', { method: 'POST', query: { action: 'cancel', code: again.data.code }, token: tokB });
  });

  await test('Phiếu hỗ trợ', async () => {
    const r = await call('support', { method: 'POST', body: { category: 'SERVICE', phone: '0901000001', description: 'Điều hòa phòng chiếu quá lạnh' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.ticket_code, /^CS-\d{6}$/);
    const bad = await call('support', { method: 'POST', body: { category: 'SERVICE', phone: '123', description: 'Điều hòa phòng chiếu quá lạnh' } });
    assert.strictEqual(bad.status, 400);
  });

  await test('Đổi mật khẩu làm phiên cũ hết hạn', async () => {
    const r = await call('auth', { method: 'POST', query: { action: 'password' }, token: tokA, body: { current_password: 'Matkhau2026', new_password: 'matkhaumoi1' } });
    assert.strictEqual(r.status, 200);
    const old = await call('auth', { query: { action: 'me' }, token: tokA });
    assert.strictEqual(old.status, 401);
    const fresh = await call('auth', { query: { action: 'me' }, token: r.data.token });
    assert.strictEqual(fresh.status, 200);
  });

  await test('Webhook SePay kiểm tra khóa khi có đặt', async () => {
    process.env.SEPAY_WEBHOOK_KEY = 'khoa-test';
    const no = await call('sepay-webhook', { method: 'POST', body: {} });
    assert.strictEqual(no.status, 401);
    const yes = await call('sepay-webhook', { method: 'POST', headers: { authorization: 'Apikey khoa-test' }, body: { id: 1, transferType: 'in', transferAmount: 1000, content: 'khong co ma', referenceCode: 'FTTEST1' } });
    assert.strictEqual(yes.status, 200, JSON.stringify(yes.data));
    delete process.env.SEPAY_WEBHOOK_KEY;
  });

  // --- Đối soát Tầng 2/3: tiền về muộn, ghế đã bán, gần giờ chiếu, thừa, trùng ---
  const Store = require('../lib/store');
  const sim = async (scenario, order_code, extra = {}) => {
    const r = await call('simulate-payment', { method: 'POST', body: { scenario, order_code, ...extra } });
    assert.strictEqual(r.status, 200, scenario + ': ' + JSON.stringify(r.data));
    return r.data.order;
  };
  const newOrder = async (seats) => {
    const r = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: ST.id, seats } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    return r.data.code;
  };
  const refundsOf = (c) => Store.find('refunds', { order_code: c });
  // Ngân hàng đã trừ tiền trong 10 phút nhưng cổng chỉ báo SUCCESS sau 12 phút, webhook thất lạc
  // -> hết giờ giữ ghế đơn thành EXPIRED (chưa rõ kết quả), chờ Job 30 phút đối soát.
  const paidButExpired = async (seats) => {
    const c = await newOrder(seats);
    await sim('SLOW_BANK', c, { delay_min: 12 });
    const o = await sim('SHIFT', c, { minutes: 11 });
    assert.strictEqual(o.status, 'EXPIRED', JSON.stringify(o));
    return c;
  };

  await test('Đợt 13 (ĐX-13): tiền về khi đơn không còn giữ ghế -> hoàn ngay, không cấp vé bù, ghế bán lại được', async () => {
    const c = await paidButExpired(['B1']);
    const o = await sim('SHIFT', c, { minutes: 30 }); // cổng đã báo SUCCESS, ghế B1 vẫn trống
    assert.strictEqual(o.status, 'REFUNDED', JSON.stringify(o));
    assert.strictEqual(o.has_ticket, false);
    const rf = await refundsOf(c);
    assert.deepStrictEqual(rf.map(r => [r.reason, r.status]), [['LATE', 'DONE']]);
    assert.strictEqual(Number(rf[0].amount), Number(o.total));
    assert.ok(o.notifications.some(n => n.title === 'Đã nhận được tiền sau thời gian giữ ghế – tiền đang được hoàn' && /3–7 ngày/.test(n.message)), JSON.stringify(o.notifications));
    assert.strictEqual((await sim('OK', await newOrder(['B1']))).status, 'CONFIRMED');
    // Ghế đã bán cho khách khác: cũng hoàn đúng một lần
    const c2 = await paidButExpired(['B2']);
    assert.strictEqual((await sim('OK', await newOrder(['B2']))).status, 'CONFIRMED');
    assert.strictEqual((await sim('SHIFT', c2, { minutes: 30 })).status, 'REFUNDED');
    assert.strictEqual((await refundsOf(c2)).length, 1);
  });

  await test('Đợt 13 (ĐX-07): đơn vừa hết hạn được đối soát 2 phút/lần, sau 30 phút thì 30 phút/lần', async () => {
    const c = await newOrder(['B3']);
    await Store.update('orders', { code: c }, { reported_at: new Date().toISOString() }); // khách đã báo lỗi -> chưa rõ kết quả
    assert.strictEqual((await sim('SHIFT', c, { minutes: 11 })).status, 'EXPIRED');
    const scans = async () => (await Store.find('gateway_logs', { order_code: c, phase: 'JOB_30M' }, { limit: 100 })).length;
    const at = async (min) => { const n = await scans(); const o = await Store.one('orders', { code: c }); await require('../lib/flow').tick(o, {}, new Date(new Date(o.expired_at).getTime() + min * 60000)); return (await scans()) - n; };
    assert.strictEqual(await at(1), 0);
    assert.strictEqual(await at(2.1), 1);
    assert.strictEqual(await at(3), 0);
    assert.strictEqual(await at(4.2), 1);
    assert.strictEqual(await at(32), 0); // hết 30 phút đầu: chờ đủ chu kỳ 30 phút
    assert.strictEqual(await at(35), 1);
  });

  await test('Đợt 13 (ĐX-12): quá 24 giờ không có tiền -> FAILED, báo khách; tiền đến sau đó vẫn được hoàn', async () => {
    const c = await newOrder(['B6']);
    await Store.update('orders', { code: c }, { reported_at: new Date().toISOString() });
    assert.strictEqual((await sim('SHIFT', c, { minutes: 11 })).status, 'EXPIRED');
    const o = await sim('SHIFT', c, { minutes: 24 * 60 + 1 });
    assert.strictEqual(o.status, 'FAILED', JSON.stringify(o));
    assert.strictEqual(o.notifications.filter(n => n.event === 'FAILED').length, 1);
    assert.strictEqual((await sim('LATE', c)).status, 'REFUNDED');
    assert.deepStrictEqual((await refundsOf(c)).map(r => r.reason), ['LATE']);
  });

  await test('Đợt 13: đơn chờ thanh toán đã mất ghế mà tiền mới về -> hoàn tiền, không bán trùng ghế', async () => {
    const c = await newOrder(['C1']);
    const o = await Store.one('orders', { code: c });
    // Máy chủ không ai gọi tới lúc hết hạn: đơn vẫn PENDING, ghế quá hạn đã sang tay khách khác
    await Store.remove('seat_holds', { order_id: o.id });
    const other = await newOrder(['C1']);
    assert.strictEqual((await sim('OK', other)).status, 'CONFIRMED');
    assert.strictEqual((await sim('OK', c)).status, 'REFUNDED');
    const held = await Store.find('seat_holds', { showtime_key: o.showtime_key, seat_id: 'C1' }, { order: null });
    assert.deepStrictEqual(held.map(h => [h.order_id, h.status]), [[(await Store.one('orders', { code: other })).id, 'SOLD']]);
  });

  await test('Tầng 2: chuyển tiền sau khi hết giờ giữ ghế -> hoàn tiền LATE', async () => {
    const c = await newOrder(['B4']);
    const o = await sim('LATE', c);
    assert.strictEqual(o.status, 'REFUNDED', JSON.stringify(o));
    assert.deepStrictEqual((await refundsOf(c)).map(r => r.reason), ['LATE']);
  });

  await test('Khách đã hủy đơn rồi vẫn chuyển tiền -> tự hoàn, không mất tiền', async () => {
    const cancel = async (c) => {
      const x = await call('order-action', { method: 'POST', query: { action: 'cancel', code: c }, token: tokB });
      assert.strictEqual(x.status, 200, JSON.stringify(x.data));
    };
    // Chuyển đủ ngay trong 10 phút giữ ghế ban đầu, ghế còn trống -> vẫn hoàn tiền vì đơn không còn giữ ghế
    const c1 = await newOrder(['B7']);
    await cancel(c1);
    const o1 = await sim('LATE', c1);
    assert.strictEqual(o1.status, 'REFUNDED', JSON.stringify(o1.history));
    assert.strictEqual(o1.has_ticket, false);
    // Ghế đã bị người khác mua sau khi hủy -> cũng hoàn tiền
    const c2 = await newOrder(['B8']);
    await cancel(c2);
    await sim('SEAT_TAKEN', c2);
    await sim('LATE', c2);
    const o2 = (await call('order-status', { query: { code: c2 } })).data;
    assert.ok(['REFUNDED', 'REFUND_REQUESTED'].includes(o2.status), o2.status);
    assert.strictEqual((await refundsOf(c2)).length, 1);
  });

  await test('Chuyển thừa -> xuất vé + hoàn phần thừa; webhook trùng không xử lý lại', async () => {
    const c = await newOrder(['B5']);
    const o = await sim('EXCESS', c, { custom_amount: 0 });
    assert.strictEqual(o.status, 'CONFIRMED', JSON.stringify(o));
    let rf = await refundsOf(c);
    assert.deepStrictEqual(rf.map(r => [r.reason, Number(r.amount), r.status]), [['EXCESS', 21000, 'DONE']]);

    // SePay gửi lại đúng webhook cũ (2 lần): không thêm giao dịch, vé hay lệnh hoàn
    for (let i = 0; i < 2; i++) {
      const r = await call('simulate-payment', { method: 'POST', body: { scenario: 'DUP_WEBHOOK', order_code: c } });
      assert.strictEqual(r.data.webhook.duplicate, true, JSON.stringify(r.data));
    }
    assert.strictEqual((await Store.find('bank_transactions', { code: c })).length, 1);
    assert.strictEqual((await refundsOf(c)).length, 1);
    const after = await Store.one('orders', { code: c });
    assert.strictEqual(after.status, 'CONFIRMED');
    assert.strictEqual(after.history.filter(h => h.from !== 'CONFIRMED' && h.to === 'CONFIRMED').length, 1); // xuất vé đúng một lần

    // Khách chuyển thêm một giao dịch MỚI cho đơn đã xuất vé -> hoàn toàn bộ khoản đó (DUPLICATE)
    await sim('OK', c, { custom_amount: after.total });
    rf = await refundsOf(c);
    const dup = rf.filter(r => r.reason === 'DUPLICATE');
    assert.strictEqual(dup.length, 1);
    assert.strictEqual(Number(dup[0].amount), Number(after.total));
    assert.strictEqual(dup[0].status, 'DONE');
    assert.strictEqual((await Store.one('orders', { code: c })).status, 'CONFIRMED');
  });

  // Đăng nhập nhân viên demo (chế độ bộ nhớ trong tự tạo 4 tài khoản, mật khẩu beta-admin)
  const staffLogin = async (email) => {
    const r = await call('admin', { method: 'POST', query: { action: 'login' }, body: { email, password: 'beta-admin' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    return r.data.token;
  };
  const asStaff = (tok) => ({
    token: tok,
    post: (body) => call('admin', { method: 'POST', token: tok, body }),
    get: (action) => call('admin', { token: tok, query: { action } })
  });

  await test('Nhân viên: đăng nhập riêng và phân quyền theo vai trò', async () => {
    const wrong = await call('admin', { method: 'POST', query: { action: 'login' }, body: { email: 'cskh@beta.local', password: 'sai' } });
    assert.strictEqual(wrong.status, 401);
    const anon = await call('admin', { query: { action: 'overview' } });
    assert.strictEqual(anon.status, 401);
    // Token khách hàng không dùng được cho trang nội bộ
    const customer = await call('admin', { token: tokB, query: { action: 'overview' } });
    assert.strictEqual(customer.status, 401);

    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const kt = asStaff(await staffLogin('ketoan@beta.local'));
    const quay = asStaff(await staffLogin('quay@beta.local'));
    assert.strictEqual((await cs.get('overview')).status, 200);
    assert.strictEqual((await quay.get('overview')).status, 403);
    assert.strictEqual((await quay.get('staff_list')).status, 403);
    assert.strictEqual((await kt.get('staff_list')).status, 403);
    assert.strictEqual((await cs.post({ action: 'accounting_paid', refund_code: 'X', refund_ref: 'FT' })).status, 403);
    assert.strictEqual((await kt.post({ action: 'send_to_accounting', refund_codes: ['X'] })).status, 403);

    // Quản lý tạo nhân viên mới, khóa tài khoản thì phiên của người đó hết hiệu lực
    // Đợt 12: rạp đã có tài khoản Quản trị thì việc quản lý nhân sự tách khỏi Quản lý
    assert.strictEqual((await asStaff(await staffLogin('quanly@beta.local')).get('staff_list')).status, 403);
    const ql = asStaff(await staffLogin('quantri@beta.local'));
    const created = await ql.post({ action: 'staff_create', full_name: 'NV Tam Thoi', email: 'tam@beta.local', role: 'CS', password: 'Matkhau2026' });
    assert.strictEqual(created.status, 200, JSON.stringify(created.data));
    const r = await call('admin', { method: 'POST', query: { action: 'login' }, body: { email: 'tam@beta.local', password: 'Matkhau2026' } });
    const tam = asStaff(r.data.token);
    assert.strictEqual((await tam.get('me')).status, 200);
    await ql.post({ action: 'staff_update', id: created.data.staff.id, active: false });
    assert.strictEqual((await tam.get('me')).status, 401);
    const self = await ql.post({ action: 'staff_update', id: (await ql.get('me')).data.staff.id, active: false });
    assert.strictEqual(self.status, 400);
  });

  await test('Hoàn tiền thủ công: gửi Kế toán → trả về → gửi lại → chi → hoàn tất', async () => {
    const Store = require('../lib/store');
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const kt = asStaff(await staffLogin('ketoan@beta.local'));
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const order = await Store.one('orders', { code });
    const mk = async (c) => Store.insert('refunds', {
      code: c, order_id: order.id, order_code: code, amount: 50000, reason: 'MISMATCH', status: 'FORM_SUBMITTED',
      idempotency_key: 'test-' + c, deadline_at: new Date().toISOString(), is_manual: true,
      bank_name: 'MB Bank', acc_number: '0123456789', acc_name: 'KHACH A', receipt_url: 'data:image/png;base64,AA==', form_submitted_at: new Date().toISOString()
    });
    await Store.insert('bank_transactions', { gateway: 'MB', transaction_date: new Date().toISOString(), content: code, code, transfer_type: 'in', amount: 150000, reference_code: 'FT-T-THUA', result: 'MATCHED' });
    await mk('REF-T1'); await mk('REF-T2'); await mk('REF-T3');

    const sent = await cs.post({ action: 'send_to_accounting', refund_codes: ['REF-T1', 'REF-T2', 'REF-KHONGCO'] });
    assert.strictEqual(sent.data.sent, 2, JSON.stringify(sent.data));
    assert.strictEqual(sent.data.results.find(r => r.code === 'REF-KHONGCO').ok, false);

    const noReason = await kt.post({ action: 'accounting_reject', refund_code: 'REF-T1' });
    assert.strictEqual(noReason.status, 400);
    const rej = await kt.post({ action: 'accounting_reject', refund_code: 'REF-T1', reason: 'WRONG_ACCOUNT', note: 'STK sai 1 số' });
    assert.strictEqual(rej.status, 200, JSON.stringify(rej.data));
    assert.strictEqual(rej.data.refund.status, 'ACC_RETURNED');
    assert.strictEqual(rej.data.refund.returned_count, 1);
    // Hồ sơ đã trả về thì Kế toán không chi được nữa
    assert.strictEqual((await kt.post({ action: 'accounting_paid', refund_code: 'REF-T1', refund_ref: 'FT1' })).status, 409);

    const resend = await cs.post({ action: 'send_to_accounting', refund_codes: ['REF-T1'], note: 'Đã sửa STK theo khách xác nhận' });
    assert.strictEqual(resend.data.sent, 1);
    const pay = await kt.post({ action: 'accounting_paid', refund_code: 'REF-T1', refund_ref: 'FT999' });
    assert.strictEqual(pay.data.refund.status, 'PAID_OUT');
    const done = await cs.post({ action: 'confirm_done', refund_code: 'REF-T1' });
    assert.strictEqual(done.data.refund.status, 'DONE');
    const log = done.data.refund.review_log.map(l => `${l.action} (${l.actor})`);
    assert.deepStrictEqual(log, ['Gửi Kế toán (CSKH Demo)', 'Trả về nhân viên (Kế Toán Demo)', 'Gửi lại Kế toán (CSKH Demo)', 'Đạt – đã chi (Kế Toán Demo)']);

    // Bảng 3.40: đã có CSKH và Kế toán thì Quản lý chỉ xem hồ sơ hoàn tiền
    assert.strictEqual((await ql.post({ action: 'send_to_accounting', refund_codes: ['REF-T3'] })).status, 403);
    assert.strictEqual((await ql.post({ action: 'accounting_paid', refund_code: 'REF-T2', refund_ref: 'FT2' })).status, 403);
    assert.strictEqual((await ql.get('overview')).status, 200);
    // Chưa có ai đúng vai trò (tài khoản bị khóa) thì Quản lý tạm làm; vẫn giữ nguyên tắc 2 người: tự gửi thì không tự duyệt chi được
    for (const email of ['cskh@beta.local', 'ketoan@beta.local']) await Store.update('staff', { email }, { active: false });
    assert.strictEqual((await ql.post({ action: 'send_to_accounting', refund_codes: ['REF-T3'] })).data.sent, 1);
    const self = await ql.post({ action: 'accounting_paid', refund_code: 'REF-T3', refund_ref: 'FT3' });
    assert.strictEqual(self.status, 403); assert.ok(/người gửi hồ sơ/.test(self.data.error), self.data.error);
    for (const email of ['cskh@beta.local', 'ketoan@beta.local']) await Store.update('staff', { email }, { active: true });
    assert.strictEqual((await kt.post({ action: 'accounting_paid', refund_code: 'REF-T3', refund_ref: 'FT3' })).status, 200);

    const ov = await cs.get('overview');
    assert.ok(ov.data.refunds.some(r => r.code === 'REF-T2' && r.status === 'CS_APPROVED' && r.received > 0));
    assert.ok(ov.data.refunds.some(r => r.code === 'REF-T1' && r.status === 'DONE'));

    // Mọi thao tác đều có trong nhật ký
    const au = await ql.get('audit');
    const acts = au.data.logs.map(l => l.action);
    for (const a of ['login', 'send_to_accounting', 'accounting_reject', 'accounting_paid', 'confirm_done', 'staff_create', 'staff_update']) assert.ok(acts.includes(a), 'thiếu nhật ký ' + a);
  });

  await test('Danh mục (Quản lý): tạo phim, suất chiếu, voucher giới hạn lượt', async () => {
    const CatalogDB = require('../lib/catalog-db');
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    assert.strictEqual((await cs.post({ action: 'movie_save', title: 'Phim Cam' })).status, 403);
    const mv = await ql.post({ action: 'movie_save', title: 'Phim Thử Nghiệm', age: 'T13', duration_min: 100, status: 'NOW' });
    assert.strictEqual(mv.status, 200, JSON.stringify(mv.data));
    assert.strictEqual(mv.data.movie.id, 'phim-thu-nghiem');
    // Suất chiếu 25 phút nữa (giờ VN, đã mở soát vé), giá riêng
    const soon = CatalogDB.vnParts(offSeed(Date.now() + 25 * 60000).toISOString());
    const sc = await ql.post({ action: 'showtime_create', movie_id: 'phim-thu-nghiem', cinema_id: 'beta-thanh-xuan', room: 'Phòng thử', date: soon.date, times: soon.time, price_standard: 60000 });
    assert.strictEqual(sc.data.created, 1, JSON.stringify(sc.data));
    const dup = await ql.post({ action: 'showtime_create', movie_id: 'phim-thu-nghiem', cinema_id: 'beta-thanh-xuan', room: 'Phòng thử', date: soon.date, times: soon.time });
    assert.strictEqual(dup.data.created, 0);
    const list = await call('catalog', { query: { action: 'showtimes', movie: 'phim-thu-nghiem', date: soon.date } });
    globalThis.SOON = list.data.showtimes[0];
    assert.strictEqual(SOON.prices.standard, 60000);

    // Voucher 1 lượt / khách, tối đa 2 lượt
    await ql.post({ action: 'voucher_save', code: 'THU2', discount: 10000, max_uses: 2, per_customer: 1 });
    const v1 = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: SOON.id, seats: ['A1'], voucher: 'thu2', total: 50000 } });
    assert.strictEqual(v1.status, 200, JSON.stringify(v1.data));
    globalThis.SOON_CODE = v1.data.code;
    const again = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: SOON.id, seats: ['A2'], voucher: 'THU2' } });
    assert.strictEqual(again.status, 400); // đã dùng 1 lượt
    const check = await call('catalog', { token: tokB, query: { action: 'voucher', code: 'THU2' } });
    assert.strictEqual(check.status, 400);
    // Ngừng bán suất đã có khách giữ ghế: không ai đặt thêm được, đơn đang giữ vẫn trả tiền và soát vé bình thường (kiểm thử kế tiếp)
    assert.strictEqual((await ql.post({ action: 'showtime_update', id: SOON.id, active: false })).status, 200);
    const late = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: SOON.id, seats: ['A3'] } });
    assert.strictEqual(late.status, 400); assert.ok(/ngừng bán/.test(late.data.error), late.data.error);
    // Suất đã có người giữ ghế thì không đổi phòng (QT-22)
    assert.strictEqual((await ql.post({ action: 'showtime_update', id: SOON.id, room: 'Phòng 08' })).status, 409);
  });

  await test('Soát vé bằng mã vạch (QR cũ vẫn nhận): hợp lệ một lần, chặn vé giả và vé đã soát', async () => {
    const quay = asStaff(await staffLogin('quay@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    // Đơn chưa thanh toán thì không soát được
    const unpaid = await quay.post({ action: 'checkin', qr: SOON_CODE });
    assert.strictEqual(unpaid.status, 409);
    await call('simulate-payment', { method: 'POST', body: { scenario: 'OK', order_code: SOON_CODE } });
    const view = await call('order-status', { query: { code: SOON_CODE }, token: tokB }); // chủ vé mới thấy mã QR
    assert.match(view.data.ticket_qr, /^BETA1\.BC\d{10}\.[A-Za-z0-9_-]{16}$/);
    const bar = view.data.ticket_barcode;
    assert.ok(/^BC\d{18}$/.test(bar) && bar.startsWith(SOON_CODE), 'mã vạch: ' + bar);
    assert.strictEqual((await cs.post({ action: 'checkin', qr: bar })).status, 403);
    const forged = await quay.post({ action: 'checkin', qr: bar.slice(0, -2) + String((Number(bar.slice(-2)) + 1) % 100).padStart(2, '0') });
    assert.strictEqual(forged.status, 400);
    assert.ok(/làm giả/.test(forged.data.error), forged.data.error);
    assert.strictEqual((await quay.post({ action: 'checkin', qr: view.data.ticket_qr.slice(0, -2) + 'xx' })).status, 400);
    // Phim T13: phải xác nhận độ tuổi; từ chối thì vé vẫn còn hiệu lực
    const ask = await quay.post({ action: 'checkin', qr: bar });
    assert.strictEqual(ask.status, 409); assert.strictEqual(ask.data.needs_age, true, JSON.stringify(ask.data));
    const young = await quay.post({ action: 'checkin', qr: bar, age_ok: false });
    assert.strictEqual(young.status, 409); assert.strictEqual(young.data.age_refused, true);
    const ok = await quay.post({ action: 'checkin', qr: bar, age_ok: true });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
    assert.deepStrictEqual(ok.data.summary.seats, ['A1']);
    const twice = await quay.post({ action: 'checkin', qr: view.data.ticket_qr }); // QR cũ vẫn đọc được -> báo đã soát
    assert.strictEqual(twice.status, 409);
    assert.strictEqual(twice.data.already, true);
    const byCode = await quay.post({ action: 'checkin', code: SOON_CODE });
    assert.strictEqual(byCode.status, 409);
    // Vé của suất còn xa (hơn 30 phút) thì chưa mở soát
    const far = await quay.post({ action: 'checkin', code });
    assert.strictEqual(far.status, 409);
    // Mọi lượt có kết quả đều nằm trong lịch sử soát vé (lượt hỏi tuổi chưa phải kết quả)
    const scans = (await Store.find('ticket_scans', { order_code: SOON_CODE }, { order: null })).map(s => s.result);
    assert.deepStrictEqual(scans, ['KHONG_HOP_LE', 'TU_CHOI_DO_TUOI', 'HOP_LE', 'DA_SOAT_TRUOC', 'DA_SOAT_TRUOC']);
    assert.ok((await call('order-status', { query: { code: SOON_CODE } })).data.checked_in_at);
  });

  await test('Nhật ký: mỗi thao tác ghi thành công tạo đúng 1 dòng, lỗi ghi không bị nuốt', async () => {
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const quay = asStaff(await staffLogin('quay@beta.local'));
    const logs = () => Store.find('audit_logs', {}, { limit: 10000 });
    // Mỗi phản hồi trả về khi nhật ký đã ghi xong (không ghi "chạy ngầm" sau phản hồi)
    const expectOne = async (who, body) => {
      const before = (await logs()).length;
      const r = await who.post(body);
      assert.strictEqual(r.status, 200, body.action + ': ' + JSON.stringify(r.data));
      const after = await logs();
      assert.strictEqual(after.length, before + 1, 'số dòng nhật ký sau ' + body.action);
      assert.ok(after.some(l => l.action === body.action), 'thiếu nhật ký ' + body.action);
      assert.strictEqual(r.data.audit_warning, undefined);
    };
    await expectOne(ql, { action: 'movie_save', title: 'Phim Nhật Ký', status: 'SOON' });
    await expectOne(ql, { action: 'cinema_save', id: 'beta-thanh-xuan', name: 'Beta Thanh Xuân' });
    await expectOne(ql, { action: 'voucher_save', code: 'NHATKY', discount: 5000, max_uses: 1 });
    await expectOne(asStaff(await staffLogin('quantri@beta.local')), { action: 'staff_create', full_name: 'NV Nhat Ky', email: 'nhatky@beta.local', role: 'COUNTER', password: 'Matkhau2026' });
    await expectOne(ql, { action: 'run_job' });
    await expectOne(cs, { action: 'send_to_accounting', refund_codes: ['REF-T2'] });

    // Thao tác bị từ chối (sai quyền / lỗi nghiệp vụ) không ghi nhật ký
    const before = (await logs()).length;
    assert.strictEqual((await cs.post({ action: 'movie_save', title: 'Cam' })).status, 403);
    assert.strictEqual((await quay.post({ action: 'checkin', code })).status, 409);
    assert.strictEqual((await logs()).length, before);

    // DB lỗi khi ghi nhật ký -> thao tác vẫn xong nhưng phản hồi có cảnh báo
    const insert = Store.insert;
    const errLog = console.error;
    const errs = [];
    Store.insert = async (table, row) => { if (table === 'audit_logs') throw new Error('mất kết nối'); return insert.call(Store, table, row); };
    console.error = (...a) => errs.push(a.join(' '));
    try {
      const r = await ql.post({ action: 'movie_save', id: 'phim-nhat-ky', title: 'Phim Nhật Ký', age: 'P', status: 'NOW' });
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.match(r.data.audit_warning || '', /chưa ghi được nhật ký/);
      assert.ok(errs.some(e => e.includes('movie_save')), 'không có log lỗi phía máy chủ');
    } finally { Store.insert = insert; console.error = errLog; }
  });

  await test('Tổng quan: doanh thu, vé bán, lấp đầy', async () => {
    const kt = asStaff(await staffLogin('ketoan@beta.local'));
    const quay = asStaff(await staffLogin('quay@beta.local'));
    assert.strictEqual((await quay.get('dashboard')).status, 403);
    const d = await kt.get('dashboard');
    assert.strictEqual(d.status, 200, JSON.stringify(d.data));
    assert.ok(d.data.kpi.revenue >= 264000 + 50000);
    assert.ok(d.data.kpi.tickets >= 4);
    assert.strictEqual(d.data.days.length, 14);
    assert.ok(d.data.by_movie.length >= 2);
    assert.ok(d.data.upcoming.some(x => x.sold > 0));
  });

  await test('Đợt 11c: Tổng quan – tiền hoàn chưa từng là doanh thu không bị trừ, tỷ lệ hoàn tính trên tổng tiền nhận, có kỳ trước', async () => {
    const kt = asStaff(await staffLogin('ketoan@beta.local'));
    const d = (await kt.get('dashboard')).data;
    const k = d.kpi;
    // Mọi hồ sơ hoàn trong bộ thử là chuyển thừa / trễ / mất ghế… -> không làm giảm doanh thu thuần
    assert.ok(k.refunded > 0, 'bộ thử phải có tiền đã hoàn');
    assert.strictEqual(k.reversal, 0);
    assert.strictEqual(k.net, k.revenue);
    assert.ok(k.owed >= k.refunded, 'tiền phải hoàn trong kỳ gồm cả hồ sơ chưa hoàn xong');
    assert.strictEqual(k.received, k.revenue + k.owed);
    assert.strictEqual(k.refund_rate, Math.round(k.owed / (k.revenue + k.owed) * 1000) / 10);
    assert.ok(k.refund_rate < 100);
    assert.ok(typeof d.upcoming_total === 'number' && d.upcoming_total >= d.upcoming.length);
    assert.ok(d.occupancy_from && d.occupancy_to && d.occupancy_from <= d.occupancy_to);
    assert.ok(d.kpi_prev && typeof d.kpi_prev.revenue === 'number' && typeof d.kpi_prev.tickets === 'number');
    // Lấp đầy giữ 1 chữ số thập phân (không làm tròn 0,4% thành 0%)
    assert.ok(Number.isFinite(k.occupancy_3d) && Math.round(k.occupancy_3d * 10) === k.occupancy_3d * 10);
  });

  await test('Đợt 11c: soát vé – vé của rạp khác bị chặn và KHÔNG bị đốt; xác nhận vẫn cho vào; kết quả có phòng chiếu', async () => {
    const CatalogDB = require('../lib/catalog-db');
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const quay = asStaff(await staffLogin('quay@beta.local'));
    const soon = CatalogDB.vnParts(offSeed(Date.now() + 28 * 60000).toISOString());
    const mk = await ql.post({ action: 'showtime_create', movie_id: 'suzume', cinema_id: 'beta-my-dinh', date: soon.date, times: soon.time, room: 'Phòng 09' });
    assert.strictEqual(mk.data.created, 1, JSON.stringify(mk.data));
    const st = (await call('catalog', { query: { action: 'showtimes', cinema: 'beta-my-dinh', movie: 'suzume', date: soon.date } })).data.showtimes.find(s => s.time === soon.time);
    const o = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: st.id, seats: ['C5'] } });
    assert.strictEqual(o.status, 200, JSON.stringify(o.data));
    await call('simulate-payment', { method: 'POST', body: { scenario: 'OK', order_code: o.data.code } });
    const bar = (await call('order-status', { query: { code: o.data.code }, token: tokB })).data.ticket_barcode;
    // Quầy đang chọn Beta Thanh Xuân -> chặn, chưa ghi nhận soát
    const wrong = await quay.post({ action: 'checkin', qr: bar, cinema_id: 'beta-thanh-xuan' });
    assert.strictEqual(wrong.status, 409);
    assert.strictEqual(wrong.data.wrong_cinema, true);
    assert.ok(/RẠP KHÁC/.test(wrong.data.error) && /Mỹ Đình/.test(wrong.data.error), wrong.data.error);
    assert.strictEqual(wrong.data.summary.room, 'Phòng 09');
    // Đúng rạp -> vào được (chứng tỏ lần chặn trên không đốt vé), có phòng chiếu
    const ok = await quay.post({ action: 'checkin', qr: bar, cinema_id: 'beta-my-dinh' });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
    assert.strictEqual(ok.data.summary.room, 'Phòng 09');
    assert.strictEqual(ok.data.summary.cinema_id, 'beta-my-dinh');
    // Lần 2 vẫn báo đã soát
    const twice = await quay.post({ action: 'checkin', qr: bar, cinema_id: 'beta-my-dinh' });
    assert.strictEqual(twice.status, 409); assert.strictEqual(twice.data.already, true);
    // Vé rạp khác + nhân viên xác nhận "vẫn cho vào"
    const o2 = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: st.id, seats: ['C6'] } });
    await call('simulate-payment', { method: 'POST', body: { scenario: 'OK', order_code: o2.data.code } });
    const bar2 = (await call('order-status', { query: { code: o2.data.code }, token: tokB })).data.ticket_barcode;
    const forced = await quay.post({ action: 'checkin', qr: bar2, cinema_id: 'beta-thanh-xuan', force: true });
    assert.strictEqual(forced.status, 200, JSON.stringify(forced.data));
    assert.strictEqual(forced.data.forced, true);
    const o4 = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: st.id, seats: ['C8'] } });
    await call('simulate-payment', { method: 'POST', body: { scenario: 'OK', order_code: o4.data.code } });
    const bar4 = (await call('order-status', { query: { code: o4.data.code }, token: tokB })).data.ticket_barcode;
    const same = await quay.post({ action: 'checkin', qr: bar4, cinema_id: 'beta-my-dinh', force: true });
    assert.strictEqual(same.status, 200, JSON.stringify(same.data));
    assert.strictEqual(same.data.forced, false, 'đúng rạp thì không phải ngoại lệ dù có cờ force');
    // Quầy xem đơn: chỉ dữ liệu tối thiểu, SĐT che trên máy chủ
    const qv = await call('admin', { token: quay.token, query: { action: 'order', code: o4.data.code } });
    assert.strictEqual(qv.status, 200, JSON.stringify(qv.data));
    assert.ok(!qv.data.context.order.email && /•••/.test(qv.data.context.order.phone || '•••'), JSON.stringify(qv.data.context.order));
    assert.deepStrictEqual([qv.data.refunds, qv.data.tickets, qv.data.logs, qv.data.transactions, qv.data.notifications].map(x => x.length), [0, 0, 0, 0, 0]);
    assert.ok(qv.data.view.status && 'checked_in_at' in qv.data.view);
    // Không gửi rạp (máy quét cũ / API cũ) -> vẫn như trước
    const o3 = await call('create-order', { method: 'POST', token: tokB, body: { showtime_id: st.id, seats: ['C7'] } });
    await call('simulate-payment', { method: 'POST', body: { scenario: 'OK', order_code: o3.data.code } });
    const bar3 = (await call('order-status', { query: { code: o3.data.code }, token: tokB })).data.ticket_barcode;
    assert.strictEqual((await quay.post({ action: 'checkin', qr: bar3 })).status, 200);
  });

  await test('Quên mật khẩu bằng mã OTP + khóa khi đăng nhập sai nhiều lần', async () => {
    for (let i = 0; i < 5; i++) await call('auth', { method: 'POST', query: { action: 'login' }, body: { login: 'b@test.vn', password: 'sai-' + i } });
    const locked = await call('auth', { method: 'POST', query: { action: 'login' }, body: { login: 'b@test.vn', password: 'Matkhau2026' } });
    assert.strictEqual(locked.status, 429); // đúng mật khẩu nhưng đang bị khóa
    const unknown = await call('auth', { method: 'POST', query: { action: 'forgot' }, body: { email: 'khongco@test.vn' } });
    assert.strictEqual(unknown.status, 200);
    assert.strictEqual(unknown.data.dev_code, undefined); // không lộ email chưa đăng ký
    const f = await call('auth', { method: 'POST', query: { action: 'forgot' }, body: { email: 'b@test.vn' } });
    assert.match(f.data.dev_code, /^\d{6}$/);
    const wrong = await call('auth', { method: 'POST', query: { action: 'reset' }, body: { email: 'b@test.vn', code: '000000' === f.data.dev_code ? '111111' : '000000', new_password: 'matkhaumoi9' } });
    assert.strictEqual(wrong.status, 400);
    const r = await call('auth', { method: 'POST', query: { action: 'reset' }, body: { email: 'b@test.vn', code: f.data.dev_code, new_password: 'matkhaumoi9' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual((await call('auth', { query: { action: 'me' }, token: tokB })).status, 401); // phiên cũ hết hạn
    const reuse = await call('auth', { method: 'POST', query: { action: 'reset' }, body: { email: 'b@test.vn', code: f.data.dev_code, new_password: 'matkhaukhac1' } });
    assert.strictEqual(reuse.status, 400); // mã chỉ dùng một lần
    const login = await call('auth', { method: 'POST', query: { action: 'login' }, body: { login: 'b@test.vn', password: 'matkhaumoi9' } });
    assert.strictEqual(login.status, 200); // đặt lại mật khẩu cũng mở khóa đăng nhập
    // Web thật chưa nối dịch vụ gửi thư: báo rõ là chưa gửi được, không hứa sẽ có mã
    const S = require('../lib/store'), live = S.isLive;
    const mailKey = process.env.RESEND_API_KEY; delete process.env.RESEND_API_KEY;
    try {
      S.isLive = () => true;
      await assert.rejects(require('../lib/auth').forgotPassword('khongco@test.vn'), (e) => e.http === 503 && /chưa gửi được email/.test(e.message));
    } finally { S.isLive = live; if (mailKey) process.env.RESEND_API_KEY = mailKey; }
    // Nhân viên cũng bị khóa khi sai nhiều lần
    for (let i = 0; i < 5; i++) await call('admin', { method: 'POST', query: { action: 'login' }, body: { email: 'quay@beta.local', password: 'sai' } });
    assert.strictEqual((await call('admin', { method: 'POST', query: { action: 'login' }, body: { email: 'quay@beta.local', password: 'beta-admin' } })).status, 429);
  });

  await test('Chỉ biết mã đơn thì không xem được thông tin cá nhân / mã QR, không khai được tài khoản nhận hoàn', async () => {
    const Store = require('../lib/store');
    const login = async (l, p) => (await call('auth', { method: 'POST', query: { action: 'login' }, body: { login: l, password: p } })).data.token;
    const tokA2 = await login('a@test.vn', 'matkhaumoi1');
    const tokB = await login('b@test.vn', 'matkhaumoi9');
    assert.ok(tokA2 && tokB, 'không đăng nhập lại được tài khoản test');
    // Người lạ (không đăng nhập) và khách khác (tokB) chỉ thấy trạng thái
    for (const tok of [undefined, tokB]) {
      const v = (await call('order-status', { query: { code }, token: tok })).data;
      assert.strictEqual(v.limited, true);
      for (const k of ['phone', 'email', 'customer_name', 'ticket_qr', 'ticket_barcode', 'history', 'notifications']) assert.strictEqual(v[k], undefined, k + ' bị lộ');
      assert.ok(v.status && v.code === code);
    }
    const g = await call('orders', { query: { codes: code } });
    assert.strictEqual(g.data.orders[0].ticket_qr, undefined);
    assert.strictEqual(g.data.orders[0].ticket_barcode, undefined);
    assert.strictEqual(g.data.orders[0].email, undefined);
    const rep = await call('report-issue', { method: 'POST', body: { order_code: code } });
    assert.strictEqual(rep.data.phone, undefined);
    const rec = await call('reconcile', { method: 'POST', body: { order_code: code } });
    assert.strictEqual(rec.data.order.ticket_qr, undefined);
    assert.strictEqual(rec.data.order.ticket_barcode, undefined);
    // Chủ đơn và nhân viên vẫn xem đầy đủ
    const own = (await call('order-status', { query: { code }, token: tokA2 })).data;
    assert.ok(own.ticket_qr && own.email && !own.limited);
    const cs = await staffLogin('cskh@beta.local');
    assert.ok((await call('order-status', { query: { code }, token: cs })).data.ticket_qr);

    // Form nhận hoàn tiền: chỉ chủ đơn
    const order = await Store.one('orders', { code });
    await Store.insert('refunds', { code: 'REF-ACC1', order_id: order.id, order_code: code, amount: 10000, reason: 'MISMATCH', status: 'MANUAL_REVIEW',
      idempotency_key: 'test-acc1', deadline_at: new Date().toISOString(), is_manual: true });
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const form = { order_code: code, bank_name: 'MB', acc_number: '0123456789', acc_name: 'KE GIAN', receipt: PNG };
    assert.strictEqual((await call('refund', { method: 'POST', body: form })).status, 401);
    assert.strictEqual((await call('refund', { method: 'POST', body: form, token: tokB })).status, 404);
    const ok = await call('refund', { method: 'POST', body: { ...form, acc_name: 'KHACH A' }, token: tokA2 });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
  });

  // ===================== Đợt 1 =====================
  await test('Đợt 1: giá theo ngày / khung giờ, Quản lý đổi giá là áp dụng ngay', async () => {
    const CatalogDB = require('../lib/catalog-db');
    const all = (await call('catalog', { query: { action: 'showtimes', days: 14 } })).data.showtimes;
    const pr = await CatalogDB.pricing();
    // Mỗi suất: giá trả về đúng bằng giá tính lại từ quy tắc
    for (const s of all.slice(0, 200).filter(x => !x.prices.rules.includes('Giá riêng của suất'))) {
      const p = CatalogDB.priceOf({ starts_at: s.starts_at }, pr);
      assert.strictEqual(s.prices.standard, p.standard, s.date_label + ' ' + s.time);
    }
    const norm = all.filter(x => !x.prices.rules.includes('Giá riêng của suất'));
    const weekend = norm.find(s => /^(T6|T7|CN)/.test(s.date_label) && s.time >= '10:00' && s.time < '22:00');
    const tuesday = norm.find(s => /^T3/.test(s.date_label));
    const early = norm.find(s => s.time < '10:00' && !/^T3/.test(s.date_label));
    if (weekend) assert.strictEqual(weekend.prices.standard, 55000);
    if (tuesday) assert.strictEqual(tuesday.prices.standard, 40000);
    if (early) assert.strictEqual(early.prices.standard, 40000);
    assert.ok(all.every(s => !s.movie || !s.movie.duration_min || /^\d\d:\d\d$/.test(s.end_time)), 'thiếu giờ kết thúc');

    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    assert.strictEqual((await cs.post({ action: 'price_rule_save', name: 'X', days: [1], price_standard: 1 })).status, 403);
    // Ngày lễ: thêm ngày của một suất -> suất đó tính giá lễ
    const target = norm.find(s => s.time >= '10:00' && s.time < '22:00' && !/^T3/.test(s.date_label));
    assert.strictEqual((await ql.post({ action: 'holiday_save', date: target.date, name: 'Ngày lễ thử' })).status, 200);
    const after = (await call('catalog', { query: { action: 'showtime', id: target.id } })).data.showtime;
    assert.strictEqual(after.prices.standard, 65000);
    assert.strictEqual(after.prices.holiday, 'Ngày lễ thử');
    await ql.post({ action: 'holiday_delete', date: target.date });
    const bad = await ql.post({ action: 'price_rule_save', name: 'Sai giờ', days: [1], start_time: '23:00', end_time: '10:00', price_standard: 1000 });
    assert.strictEqual(bad.status, 400);
    const pub = (await call('catalog', { query: { action: 'pricing' } })).data;
    assert.ok(pub.rules.length >= 6 && pub.ticket_types.STUDENT.off === 10000);
  });

  await test('Đợt 1: vé HSSV / trẻ em – máy chủ tính đúng, lưu loại vé & giá từng ghế, quầy được nhắc', async () => {
    const login = async (l, p) => (await call('auth', { method: 'POST', query: { action: 'login' }, body: { login: l, password: p } })).data.token;
    const tok = await login('a@test.vn', 'matkhaumoi1');
    const sts = (await call('catalog', { query: { action: 'showtimes', days: 3 } })).data.showtimes;
    const kidOk = (s) => !['T13', 'T16', 'T18'].includes(String((s.movie || {}).age || '').toUpperCase());
    const st = sts.filter(kidOk).slice(-3)[0];
    const st18 = sts.filter(s => !kidOk(s)).slice(-3)[0];
    const P = st.prices;
    // Chưa xác minh thẻ thì không mua được vé HSSV trực tuyến; trẻ em mua tại quầy (Đợt 14)
    const body = { showtime_id: st.id, seats: ['D7', 'D8', 'H7-H8'], ticket_types: { STUDENT: 1 } };
    const no = await call('create-order', { method: 'POST', token: tok, body });
    assert.strictEqual(no.status, 400); assert.ok(/xác minh/.test(no.data.error), no.data.error);
    await require('../lib/store').update('customers', { email: 'a@test.vn' }, { student_card_year: 2099 });
    const expect = (P.standard - 10000) + P.standard + P.sweetbox;
    const wrong = await call('create-order', { method: 'POST', token: tok, body: { ...body, total: P.standard * 2 + P.sweetbox } });
    assert.strictEqual(wrong.status, 409); // trình duyệt tự tính sai -> bị chặn
    const tooMany = await call('create-order', { method: 'POST', token: tok, body: { ...body, ticket_types: { CHILD: 3 } } });
    assert.ok(/chỉ bán tại quầy/.test(tooMany.data.error), tooMany.data.error);
    assert.throws(() => require('../catalog').quote({ seats: ['D7', 'D8'], ticket_types: { CHILD: 3 } }), /nhiều hơn số ghế/);
    // Phim từ T13 trở lên: không bán vé Trẻ em, vé HSSV vẫn được
    const kid = await call('create-order', { method: 'POST', token: tok, body: { showtime_id: st18.id, seats: ['D7'], ticket_types: { CHILD: 1 } } });
    assert.strictEqual(kid.status, 400, JSON.stringify(kid.data));
    assert.ok(/không bán vé Trẻ em/.test(kid.data.error), kid.data.error);
    assert.ok(!require('../lib/catalog-db').typesForMovie({ ADULT: {}, CHILD: {}, STUDENT: {} }, st18.movie).CHILD);
    assert.ok(require('../lib/catalog-db').typesForMovie({ ADULT: {}, CHILD: {}, STUDENT: {} }, st18.movie).STUDENT);
    const r = await call('create-order', { method: 'POST', token: tok, body: { ...body, total: expect } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.total, expect);
    assert.deepStrictEqual(Object.values(r.data.ticket_types).sort(), ['ADULT', 'COUPLE', 'STUDENT']);
    assert.strictEqual(Object.values(r.data.seat_prices).reduce((a, b) => a + b, 0), expect);
    // Soát vé: nhắc kiểm tra thẻ đúng ghế HSSV, xác nhận rồi mới ghi nhận
    const Store = require('../lib/store');
    const o = await Store.one('orders', { code: r.data.code });
    await Store.update('orders', { id: o.id }, { status: 'CONFIRMED', show_at: new Date(Date.now() + 30 * 60000).toISOString() });
    const quay = asStaff(await staffLogin('quay@beta.local').catch(() => null) || (await staffLogin('quanly@beta.local')));
    const ask = await quay.post({ action: 'checkin', code: r.data.code });
    assert.strictEqual(ask.status, 409); assert.ok(ask.data.needs.includes('card'), JSON.stringify(ask.data));
    const ck = await quay.post({ action: 'checkin', code: r.data.code, card_ok: true, age_ok: true });
    assert.strictEqual(ck.status, 200, JSON.stringify(ck.data));
    assert.deepStrictEqual(ck.data.summary.special.map(x => x.code), ['STUDENT']);
  });

  await test('Đợt 1: thông tin phim chi tiết, tọa độ rạp', async () => {
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const r = await ql.post({ action: 'movie_save', id: 'suzume', title: 'KHÓA CHẶT CỬA NÀO SUZUME', age: 'P', status: 'NOW', director: 'Makoto Shinkai',
      cast: 'Nanoka Hara, Hokuto Matsumura', release_date: '2026-11-01', genre: 'Hoạt hình, Phiêu lưu', synopsis: 'Đoạn 1.\n\nĐoạn 2.' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const m = (await call('catalog', { query: { action: 'movies' } })).data.movies.find(x => x.key === 'suzume');
    assert.strictEqual(m.director, 'Makoto Shinkai');
    assert.strictEqual(m.release_date, '2026-11-01');
    assert.ok(m.age_note.includes('mọi độ tuổi'));
    const c = (await call('catalog', { query: { action: 'cinemas' } })).data.cinemas;
    assert.ok(c.filter(x => x.lat != null && x.lng != null).length >= 9);
    assert.strictEqual((await ql.post({ action: 'cinema_save', id: 'beta-my-dinh', name: 'Beta Mỹ Đình', lat: 999 })).status, 400);
  });

  await test('Đợt 1: tin tức & ưu đãi – bản nháp không hiện, hết hạn không hiện, chặn ảnh lạ', async () => {
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const pub = (await call('catalog', { query: { action: 'posts' } })).data;
    assert.ok(pub.posts.length >= 3 && pub.posts[0].pinned, 'bài ghim phải lên đầu');
    const draft = await ql.post({ action: 'post_save', title: 'Bài nháp bí mật', type: 'NEWS', published: false, body: 'x' });
    assert.strictEqual(draft.status, 200);
    const expired = await ql.post({ action: 'post_save', title: 'Ưu đãi đã hết', type: 'PROMO', published: true, ends_at: new Date(Date.now() - 3600e3).toISOString() });
    const forMovie = await ql.post({ action: 'post_save', title: 'Ưu đãi riêng phim Suzume', type: 'PROMO', published: true, movie_id: 'suzume' });
    const list = (await call('catalog', { query: { action: 'posts', limit: 50 } })).data.posts.map(p => p.id);
    assert.ok(!list.includes(draft.data.post.id) && !list.includes(expired.data.post.id));
    assert.strictEqual((await call('catalog', { query: { action: 'post', id: draft.data.post.id } })).status, 404);
    const sz = (await call('catalog', { query: { action: 'posts', movie: 'suzume', type: 'PROMO' } })).data.posts.map(p => p.id);
    const other = (await call('catalog', { query: { action: 'posts', movie: 'me-min', type: 'PROMO' } })).data.posts.map(p => p.id);
    assert.ok(sz.includes(forMovie.data.post.id) && !other.includes(forMovie.data.post.id));
    assert.strictEqual((await ql.post({ action: 'post_save', title: 'Ảnh độc hại', type: 'NEWS', image: 'javascript:alert(1)' })).status, 400);
    assert.strictEqual((await call('admin', { query: { action: 'post_list' } })).status, 401);
  });

  // Khách mới cho các kiểm thử hợp nhất (token cũ có thể đã hết hạn do đổi / quên mật khẩu)
  const newCustomer = async (n) => (await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Khach ' + n, email: n + '@hopnhat.vn', phone: '0937' + String(n.length).padStart(3, '0') + String(n.charCodeAt(0)).padStart(3, '0'), password: 'Matkhau2026' } })).data.token;
  const tokC = await newCustomer('c'), tokD = await newCustomer('dd');

  await test('Hợp nhất GitHub: voucher có điều kiện (đơn tối thiểu, kèm combo, theo thứ, giảm %)', async () => {
    const Catalog = require('../catalog');
    const vd = Catalog.voucherDiscount;
    assert.strictEqual(vd('P', { kind: 'PERCENT', percent: 20, max_discount: 50000 }, { base: 100000 }), 20000);
    assert.strictEqual(vd('P', { kind: 'PERCENT', percent: 20, max_discount: 50000 }, { base: 400000 }), 50000);
    assert.strictEqual(vd('S', { kind: 'PER_SEAT', discount: 10000 }, { base: 200000, seat_count: 3 }), 30000);
    assert.throws(() => vd('N', { discount: 50000, min_total: 150000 }, { base: 90000 }), /150\.000/);
    assert.throws(() => vd('C', { discount: 30000, need_combo: true }, { base: 90000, combo_total: 0 }), /bắp nước/);
    assert.throws(() => vd('T', { kind: 'PERCENT', percent: 15, weekdays: [2] }, { base: 90000, show_dow: 3 }), /thứ Ba/);

    // Máy chủ: kiểm tra điều kiện theo suất chiếu thật
    const dowOf = (s) => new Date(new Date(s.starts_at).getTime() + 7 * 3600e3).getUTCDay();
    const all = (await call('catalog', { query: { action: 'showtimes', days: 7 } })).data.showtimes.filter(s => new Date(s.starts_at) > Date.now() + 3600e3);
    const notTue = all.filter(s => dowOf(s) !== 2).pop();
    const tue = all.filter(s => dowOf(s) === 2).pop();
    const free = Catalog.SEAT_IDS.filter(id => Catalog.seatType(id) === 'standard').slice(-6);
    const order = (st, seats, extra) => call('create-order', { method: 'POST', token: tokC, body: { showtime_id: st.id, seats, ...extra } });
    const noCombo = await order(notTue, [free[0]], { voucher: 'COMBO30' });
    assert.strictEqual(noCombo.status, 400);
    assert.ok(/bắp nước/.test(noCombo.data.error), noCombo.data.error);
    const withCombo = await order(notTue, [free[0]], { voucher: 'combo30', combos: { couple: 1 } });
    assert.strictEqual(withCombo.status, 200, JSON.stringify(withCombo.data));
    assert.strictEqual(withCombo.data.discount !== undefined ? withCombo.data.discount : 30000, 30000);
    const wrongDay = await order(notTue, [free[1]], { voucher: 'T3VUIVE' });
    assert.strictEqual(wrongDay.status, 400);
    assert.ok(/thứ Ba/.test(wrongDay.data.error));
    if (tue) {
      const ok = await order(tue, [free[2], free[3]], { voucher: 'T3VUIVE' });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
    }
    const small = await order(notTue, [free[4]], { voucher: 'NEWMEMBER' });
    assert.strictEqual(small.status, 400); // đơn dưới 150.000 đ

    // Quản lý tạo voucher giảm % chỉ cuối tuần
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    assert.strictEqual((await ql.post({ action: 'voucher_save', code: 'SAIPHAN', kind: 'PERCENT', percent: 150 })).status, 400);
    const sv = await ql.post({ action: 'voucher_save', code: 'CUOITUAN', kind: 'PERCENT', percent: 10, max_discount: 30000, weekdays: [0, 6], max_uses: 100 });
    assert.strictEqual(sv.status, 200, JSON.stringify(sv.data));
    assert.deepStrictEqual(sv.data.voucher.weekdays, [0, 6]);
    const ck = await call('catalog', { token: tokC, query: { action: 'voucher', code: 'cuoituan' } });
    const thu2 = await ql.post({ action: 'voucher_save', code: 'MOINGAY', discount: 5000, max_uses: 100 });
    assert.deepStrictEqual(thu2.data.voucher.weekdays, [], 'không chọn thứ = mọi ngày');
    assert.strictEqual(ck.data.voucher.kind, 'PERCENT');
    assert.strictEqual(ck.data.voucher.percent, 10);
  });

  await test('Hợp nhất GitHub: khách xem & trả lời phản hồi CSKH trên phiếu hỗ trợ', async () => {
    assert.strictEqual((await call('support')).status, 401);
    const sent = await call('support', { method: 'POST', token: tokC, body: { category: 'SERVICE', phone: '0902000003', description: 'Phòng chiếu số 3 quá lạnh' } });
    assert.strictEqual(sent.status, 200, JSON.stringify(sent.data));
    const code = sent.data.ticket_code;
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const rep = await cs.post({ action: 'ticket_reply', ticket_code: code, message: 'Rạp đã chỉnh nhiệt độ, cảm ơn bạn.' });
    assert.strictEqual(rep.status, 200, JSON.stringify(rep.data));
    const mine = await call('support', { token: tokC });
    const t = mine.data.tickets.find(x => x.code === code);
    assert.strictEqual(t.status, 'WAITING_CUSTOMER');
    assert.strictEqual(t.replies[0].name, 'CSKH Beta');
    assert.ok(!('note' in t) && !('context' in t), 'không lộ dữ liệu nội bộ');
    assert.strictEqual((await call('support', { token: tokD })).data.tickets.some(x => x.code === code), false);
    assert.strictEqual((await call('support', { method: 'POST', token: tokD, query: { action: 'reply' }, body: { ticket_code: code, message: 'chen ngang' } })).status, 404);
    const back = await call('support', { method: 'POST', token: tokC, query: { action: 'reply' }, body: { ticket_code: code, message: 'Cảm ơn rạp!' } });
    assert.strictEqual(back.status, 200);
    assert.strictEqual(back.data.ticket.status, 'OPEN');
    assert.strictEqual(back.data.ticket.replies.length, 2);
  });

  // ======================= Đợt 2: Beta Club, đánh giá phim, PWA, bắp nước, thư nhắc =======================
  const tokE = await newCustomer('eee');
  await require('../lib/throttle').reset('s:quay@beta.local'); // kiểm thử trước đã cố tình khóa tài khoản quầy
  const payOK = async (c) => { const r = await call('simulate-payment', { method: 'POST', body: { scenario: 'OK', order_code: c } }); assert.strictEqual(r.status, 200, JSON.stringify(r.data)); };
  const freeSeats = async (st, n) => {
    const taken = new Set((await call('seats', { query: { showtime_key: st.id } })).data.seats.map(x => x.seat));
    return require('../catalog').SEAT_IDS.filter(id => require('../catalog').seatType(id) === 'standard' && !taken.has(id)).slice(0, n);
  };
  const ST2 = (await call('catalog', { query: { action: 'showtimes', days: 7 } })).data.showtimes.filter(s => new Date(s.starts_at) > Date.now() + 3 * 3600e3).pop();

  await test('Đợt 2: Beta Club – tích điểm khi xuất vé, dùng điểm tối đa 50%, hoàn điểm khi đơn hủy', async () => {
    const Points = require('../lib/points');
    const me = (await call('auth', { token: tokE, query: { action: 'me' } })).data.user;
    const seats = await freeSeats(ST2, 4);
    const o1 = await call('create-order', { method: 'POST', token: tokE, body: { showtime_id: ST2.id, seats: seats.slice(0, 2), combos: { couple: 1 } } });
    assert.strictEqual(o1.status, 200, JSON.stringify(o1.data));
    await payOK(o1.data.code);
    const v1 = (await call('order-status', { token: tokE, query: { code: o1.data.code } })).data;
    // Hạng Thường: 3% tiền vé + 10% bắp nước, 1 điểm = 1 đ (Đợt 15)
    const seatT = Object.values(v1.seat_prices).reduce((s, x) => s + x, 0);
    assert.strictEqual(v1.points_earned, Math.floor((seatT * 3 + 89000 * 10) / 100));
    await payOK(o1.data.code); // webhook trùng không cộng lại
    let p = (await call('member', { token: tokE, query: { action: 'points' } })).data;
    assert.strictEqual(p.balance, v1.points_earned);
    assert.strictEqual(p.cancels_left, p.tier.cancels);
    assert.strictEqual(p.tier.id, 'MEMBER');
    // Cộng thêm điểm để thử dùng điểm
    await require('../lib/store').insert('point_ledger', { ref: 'ADJ:test:' + me.id, customer_id: me.id, kind: 'ADJUST', points: 200000, expires_at: new Date(Date.now() + 90 * 864e5).toISOString() });
    const have = await Points.balance(me.id);
    // Vượt 50% giá trị đơn -> từ chối
    const tooMany = await call('create-order', { method: 'POST', token: tokE, body: { showtime_id: ST2.id, seats: [seats[2]], points: 100000 } });
    assert.strictEqual(tooMany.status, 400);
    assert.ok(/tối đa/.test(tooMany.data.error), tooMany.data.error);
    const used = Math.floor(ST2.prices.standard * 0.5);
    const o2 = await call('create-order', { method: 'POST', token: tokE, body: { showtime_id: ST2.id, seats: [seats[2]], points: used, total: ST2.prices.standard - used } });
    assert.strictEqual(o2.status, 200, JSON.stringify(o2.data));
    assert.strictEqual(o2.data.points_used, used);
    assert.strictEqual(await Points.balance(me.id), have - used);
    // Khách hủy đơn chưa thanh toán -> trả lại điểm (một lần)
    const cancel = await call('order-action', { method: 'POST', token: tokE, query: { action: 'cancel', code: o2.data.code } });
    assert.strictEqual(cancel.status, 200, JSON.stringify(cancel.data));
    assert.strictEqual(await Points.balance(me.id), have);
    // Không đủ điểm
    const poor = await call('create-order', { method: 'POST', token: tokC, body: { showtime_id: ST2.id, seats: [seats[3]], points: 5 } });
    assert.strictEqual(poor.status, 400);
    p = (await call('member', { token: tokE, query: { action: 'points' } })).data;
    assert.ok(p.history.some(h => h.kind === 'RETURN') && p.history.some(h => h.kind === 'REDEEM'));
    assert.strictEqual((await call('member', { query: { action: 'points' } })).status, 401);
  });

  await test('Đợt 2: điểm hết hạn (dùng điểm sắp hết hạn trước, điểm đã quá hạn không dùng được)', async () => {
    const Points = require('../lib/points');
    const day = 864e5, now = Date.now(), at = (d) => new Date(now - d * day).toISOString();
    const rows = [
      { points: 100, created_at: at(400), expires_at: new Date(now - day).toISOString() },      // đã hết hạn
      { points: 50, created_at: at(300), expires_at: new Date(now + 10 * day).toISOString() },  // sắp hết hạn
      { points: 70, created_at: at(100), expires_at: new Date(now + 200 * day).toISOString() },
      { ref: 'R', points: -120, created_at: at(20) }                                             // đã dùng 120
    ];
    // 120 điểm đã dùng trừ vào 100 (hết hạn) + 20 (sắp hết hạn) -> không mất điểm nào, còn 30 sắp hết hạn
    assert.deepStrictEqual(Points.summarize(rows, new Date(now)), { balance: 100, pendingExpire: 0, expiringSoon: 30 });
    assert.deepStrictEqual(Points.summarize(rows.slice(0, 3), new Date(now)), { balance: 120, pendingExpire: 100, expiringSoon: 50 });
    // Lô 100 đã quá hạn thì dòng dùng điểm sau đó không lấy vào được; dòng EXPIRE chỉ dọn đúng lô đó
    const late = rows.slice(0, 3).concat({ ref: 'R2', points: -30, created_at: at(0) });
    assert.deepStrictEqual(Points.summarize(late, new Date(now)), { balance: 90, pendingExpire: 100, expiringSoon: 20 });
    assert.deepStrictEqual(Points.summarize(late.concat({ ref: 'E', kind: 'EXPIRE', points: -100, created_at: at(0) }), new Date(now)), { balance: 90, pendingExpire: 0, expiringSoon: 20 });
  });

  await test('Đợt 2: đánh giá phim – chỉ khách đã soát vé, mỗi đơn 1 lần, CSKH ẩn được', async () => {
    const Store = require('../lib/store');
    const seats = await freeSeats(ST2, 1);
    const o = await call('create-order', { method: 'POST', token: tokE, body: { showtime_id: ST2.id, seats } });
    await payOK(o.data.code);
    const body = { order_code: o.data.code, rating: 5, content: 'Phim rất hay, âm thanh tốt' };
    const early = await call('member', { method: 'POST', token: tokE, query: { action: 'review' }, body });
    assert.strictEqual(early.status, 403); // chưa soát vé
    assert.deepStrictEqual((await call('member', { token: tokE, query: { action: 'can_review', movie: ST2.movie_key } })).data.orders, []);
    const row = await Store.one('orders', { code: o.data.code });
    await Store.insert('ticket_checkins', { order_id: row.id, order_code: row.code, staff_name: 'Quầy', method: 'QR' });
    assert.strictEqual((await call('member', { token: tokE, query: { action: 'can_review', movie: ST2.movie_key } })).data.orders.length, 1);
    assert.strictEqual((await call('member', { method: 'POST', token: tokC, query: { action: 'review' }, body })).status, 404); // đơn của người khác
    assert.strictEqual((await call('member', { method: 'POST', token: tokE, query: { action: 'review' }, body: { ...body, rating: 6 } })).status, 400);
    const ok = await call('member', { method: 'POST', token: tokE, query: { action: 'review' }, body });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
    assert.ok(!('customer_id' in ok.data.review) && !('order_code' in ok.data.review), 'không lộ khách / mã đơn');
    assert.strictEqual((await call('member', { method: 'POST', token: tokE, query: { action: 'review' }, body })).status, 409);
    let list = (await call('member', { query: { action: 'reviews', movie: ST2.movie_key } })).data;
    assert.strictEqual(list.count, 1);
    assert.strictEqual(list.avg, 5);
    assert.strictEqual(list.reviews[0].name, 'eee K.'); // tên rút gọn, không lộ họ tên đầy đủ
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const quay = asStaff(await staffLogin('quay@beta.local'));
    assert.strictEqual((await quay.post({ action: 'review_hide', id: ok.data.review.id })).status, 403);
    assert.strictEqual((await cs.post({ action: 'review_hide', id: ok.data.review.id, hidden: true })).status, 200);
    list = (await call('member', { query: { action: 'reviews', movie: ST2.movie_key } })).data;
    assert.strictEqual(list.count, 0);
  });

  await test('Đợt 2: mua bắp nước riêng – thanh toán, tích điểm, quầy soát 1 lần và hiện món', async () => {
    const cin = (await call('catalog', { query: { action: 'cinemas' } })).data.cinemas[0];
    assert.strictEqual((await call('create-order', { method: 'POST', token: tokE, body: { kind: 'FNB', cinema_id: cin.id, combos: {} } })).status, 400);
    assert.strictEqual((await call('create-order', { method: 'POST', token: tokE, body: { kind: 'FNB', cinema_id: 'khong-co', combos: { solo: 1 } } })).status, 400);
    const r = await call('create-order', { method: 'POST', token: tokE, body: { kind: 'FNB', cinema_id: cin.id, combos: { solo: 2, sausage: 1 }, total: 2 * 69000 + 25000 } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.kind, 'FNB');
    assert.deepStrictEqual(r.data.seats, []);
    await payOK(r.data.code);
    const v = (await call('order-status', { token: tokE, query: { code: r.data.code } })).data;
    assert.strictEqual(v.has_ticket, true);
    assert.strictEqual(v.points_earned, Math.floor(163000 * 10 / 100));
    const quay = asStaff(await staffLogin('quay@beta.local'));
    const ck = await quay.post({ action: 'checkin', qr: v.ticket_qr });
    assert.strictEqual(ck.status, 200, JSON.stringify(ck.data));
    assert.strictEqual(ck.data.summary.kind, 'FNB');
    assert.deepStrictEqual(ck.data.summary.items.map(x => x.qty + 'x' + x.key).sort(), ['1xsausage', '2xsolo']);
    assert.strictEqual((await quay.post({ action: 'checkin', qr: v.ticket_qr })).status, 409);
    // Bắp nước không được để lại đánh giá phim
    assert.strictEqual((await call('member', { method: 'POST', token: tokE, query: { action: 'review' }, body: { order_code: r.data.code, rating: 4 } })).status, 400);
  });

  await test('Đợt 11d: phiếu bắp nước – soát được trên database thật (không so khóa "FNB:" với cột uuid), so rạp theo mã rạp', async () => {
    const Store11 = require('../lib/store');
    const cins = (await call('catalog', { query: { action: 'cinemas' } })).data.cinemas;
    const r = await call('create-order', { method: 'POST', token: tokE, body: { kind: 'FNB', cinema_id: cins[0].id, combos: { solo: 1 } } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    await payOK(r.data.code);
    const v = (await call('order-status', { token: tokE, query: { code: r.data.code } })).data;
    const quay = asStaff(await staffLogin('quay@beta.local'));
    // Giả lập Postgres: so cột uuid showtimes.id với chuỗi không phải uuid -> lỗi 22P02 (bộ nhớ thử không tự báo lỗi này)
    const realFind = Store11.find;
    Store11.find = async function (table, filter, opts) {
      if (table === 'showtimes' && filter && typeof filter.id === 'string' && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(filter.id)) throw new Error('invalid input syntax for type uuid: "' + filter.id + '"');
      return realFind.call(Store11, table, filter, opts);
    };
    try {
      const code = v.ticket_barcode || v.ticket_qr;
      const wrong = await quay.post({ action: 'checkin', qr: code, cinema_id: cins[1].id });
      assert.strictEqual(wrong.status, 409, JSON.stringify(wrong.data));
      assert.strictEqual(wrong.data.wrong_cinema, true);
      const ok = await quay.post({ action: 'checkin', qr: code, cinema_id: cins[0].id });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
      assert.strictEqual(ok.data.summary.kind, 'FNB');
      assert.strictEqual(ok.data.summary.cinema_id, cins[0].id);
    } finally { Store11.find = realFind; }
  });

  await test('Đợt 2: thư nhắc suất chiếu hôm nay & mời đánh giá – mỗi loại gửi 1 lần', async () => {
    const Store = require('../lib/store');
    const Reminders = require('../lib/reminders');
    // Suất chiếu hôm nay (giờ VN) 1 giờ nữa; nếu đã gần nửa đêm thì bỏ qua phần nhắc
    const soonAt = new Date(Date.now() + 3600e3);
    const sameDay = new Date(soonAt.getTime() + 7 * 3600e3).toISOString().slice(0, 10) === new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
    const today = await Store.insert('orders', { code: 'BC9000000001', user_id: null, email: 'nhac@test.vn', kind: 'TICKET', movie_key: 'suzume', cinema: 'Beta Thanh Xuân', show_date: 'Hôm nay', show_time: '20:00', show_at: soonAt.toISOString(), seats: ['A1'], combos: {}, total: 50000, status: 'CONFIRMED', history: [] });
    const me = (await call('auth', { token: tokE, query: { action: 'me' } })).data.user;
    const past = await Store.insert('orders', { code: 'BC9000000002', user_id: me.id, email: me.email, kind: 'TICKET', movie_key: 'suzume', cinema: 'Beta Thanh Xuân', show_date: 'Hôm qua', show_time: '20:00', show_at: new Date(Date.now() - 20 * 3600e3).toISOString(), seats: ['A2'], combos: {}, total: 50000, status: 'CONFIRMED', history: [] });
    await Store.insert('ticket_checkins', { order_id: past.id, order_code: past.code, staff_name: 'Quầy', method: 'QR' });
    const r1 = await Reminders.run();
    const r2 = await Reminders.run();
    const n = async (code, ev) => (await Store.find('notifications', { order_code: code, event: ev })).length;
    if (sameDay) assert.ok(await n(today.code, 'SHOW_REMINDER') > 0);
    assert.ok(await n(past.code, 'REVIEW_INVITE') > 0);
    assert.strictEqual(r2.show_reminders, 0);
    assert.strictEqual(r2.review_invites, 0);
    assert.ok(r1.review_invites >= 1);
    // Job cron trả kết quả thư nhắc kèm đối soát
    const cron = await call('cron');
    assert.strictEqual(cron.status, 200);
    assert.ok(cron.data.reminders && !cron.data.reminders.error, JSON.stringify(cron.data.reminders));
  });

  // ======================= Đợt 3: phòng chiếu, thuê rạp, báo cáo, nhắc mở bán, SEO =======================
  const CatalogDB3 = require('../lib/catalog-db');
  const tomorrow = CatalogDB3.addDays(CatalogDB3.vnToday(), 1);

  await test('Đợt 3: phòng chiếu có sơ đồ ghế riêng – đặt đúng ghế của phòng, chặn ghế không tồn tại, chặn chồng giờ', async () => {
    const C = require('../catalog');
    assert.throws(() => C.layoutFromText('A standard 0'), /số ghế/);
    assert.throws(() => C.layoutFromText('A standard 10\nA vip 5'), /trùng/);
    assert.throws(() => C.layoutFromText('A ghe 10'), /loại ghế/);
    assert.strictEqual(C.SEAT_IDS.length, 74); // sơ đồ chuẩn không đổi
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const layout_text = 'A standard 12 gap 6 off 1,12\nB vip 10\nK sweetbox 3';
    assert.strictEqual((await cs.post({ action: 'room_save', cinema_id: 'beta-thanh-xuan', name: 'IMAX', layout_text })).status, 403);
    const room = await ql.post({ action: 'room_save', cinema_id: 'beta-thanh-xuan', name: 'Phòng 05 – IMAX', kind: 'IMAX', layout_text });
    assert.strictEqual(room.status, 200, JSON.stringify(room.data));
    const rid = room.data.room.id;
    const mk = await ql.post({ action: 'showtime_create', movie_id: 'suzume', cinema_id: 'beta-thanh-xuan', date: tomorrow, times: '10:00', room_id: rid });
    assert.strictEqual(mk.data.created, 1, JSON.stringify(mk.data));
    // Suất khác chồng giờ trong cùng phòng -> bỏ qua; phòng của rạp khác -> từ chối
    const clash = await ql.post({ action: 'showtime_create', movie_id: 'me-min', cinema_id: 'beta-thanh-xuan', date: tomorrow, times: '10:30', room_id: rid });
    assert.strictEqual(clash.data.created, 0);
    assert.ok(/Phòng 05/.test(clash.data.skipped[0]), JSON.stringify(clash.data));
    assert.strictEqual((await ql.post({ action: 'showtime_create', movie_id: 'me-min', cinema_id: 'beta-my-dinh', date: tomorrow, times: '10:30', room_id: rid })).status, 400);
    const list = (await call('catalog', { query: { action: 'showtimes', movie: 'suzume', date: tomorrow } })).data.showtimes;
    const st = list.find(s => s.room_id === rid);
    assert.strictEqual(st.room, 'Phòng 05 – IMAX');
    assert.strictEqual(st.seats_total, 10 + 10 + 3);
    const one = (await call('catalog', { query: { action: 'showtime', id: st.id } })).data.showtime;
    assert.deepStrictEqual(one.layout.rows.map(r => r.r), ['A', 'B', 'K']);
    // Ghế A1 bị bỏ trống (off), C1 không có trong phòng -> từ chối; K3-K4 (ghế đôi hàng K) hợp lệ
    assert.strictEqual((await call('create-order', { method: 'POST', token: tokE, body: { showtime_id: st.id, seats: ['A1'] } })).status, 400);
    assert.strictEqual((await call('create-order', { method: 'POST', token: tokE, body: { showtime_id: st.id, seats: ['C1'] } })).status, 400);
    const ok = await call('create-order', { method: 'POST', token: tokE, body: { showtime_id: st.id, seats: ['A2', 'B10', 'K3-K4'] } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
    assert.strictEqual(ok.data.total, st.prices.standard + st.prices.vip + st.prices.sweetbox);
    // Sửa sơ đồ làm mất ghế khách đang giữ -> chặn
    const shrink = await ql.post({ action: 'room_save', id: rid, cinema_id: 'beta-thanh-xuan', name: 'Phòng 05 – IMAX', layout_text: 'A standard 12\nB vip 9\nK sweetbox 3' });
    assert.strictEqual(shrink.status, 409);
    assert.ok(/B10/.test(shrink.data.error));
    const rename = await ql.post({ action: 'room_save', id: rid, cinema_id: 'beta-thanh-xuan', name: 'Phòng 05 – IMAX Laser', layout_text: layout_text + '\nL standard 8' });
    assert.strictEqual(rename.status, 200, JSON.stringify(rename.data));
    assert.strictEqual((await call('catalog', { query: { action: 'showtime', id: st.id } })).data.showtime.seats_total, 31);
  });

  await test('Đợt 3: thuê rạp / vé nhóm – khách gửi, tra cứu bằng mã + SĐT, CSKH báo giá → chốt → đã tổ chức', async () => {
    const base = { kind: 'PRIVATE_SHOW', cinema_id: 'beta-thanh-xuan', date: tomorrow, time: '19:00', guests: 40, movie_id: 'suzume', contact_name: 'Công ty ABC', phone: '0912345678', email: 'abc@congty.vn', company: 'ABC' };
    assert.strictEqual((await call('events', { method: 'POST', body: { ...base, kind: 'GROUP', guests: 5 } })).status, 400);
    assert.strictEqual((await call('events', { method: 'POST', body: { ...base, phone: '123' } })).status, 400);
    assert.strictEqual((await call('events', { method: 'POST', body: { ...base, date: '2020-01-01' } })).status, 400);
    const r = await call('events', { method: 'POST', body: base });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const code = r.data.request.code;
    assert.match(code, /^EV-\d{6}$/);
    assert.strictEqual((await call('events', { query: { code, phone: '0999999999' } })).status, 404);
    assert.strictEqual((await call('events', { query: { code, phone: '0912345678' } })).data.request.status, 'NEW');
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const quay = asStaff(await staffLogin('quay@beta.local'));
    assert.strictEqual((await quay.post({ action: 'event_update', code, status: 'QUOTED', quote_amount: 1 })).status, 403);
    assert.strictEqual((await cs.post({ action: 'event_update', code, status: 'QUOTED' })).status, 400); // thiếu số tiền
    assert.strictEqual((await cs.post({ action: 'event_update', code, status: 'DONE' })).status, 409); // chưa chốt
    assert.strictEqual((await cs.post({ action: 'event_update', code, status: 'QUOTED', quote_amount: 6500000, quote_note: 'Phòng 05, 2 giờ, kèm 40 combo' })).status, 200);
    let v = (await call('events', { query: { code, phone: '0912345678' } })).data.request;
    assert.strictEqual(v.quote_amount, 6500000);
    assert.ok(!('staff_note' in v) && !('phone' in v), 'khách không thấy ghi chú nội bộ');
    assert.strictEqual((await cs.post({ action: 'event_update', code, status: 'CONFIRMED' })).status, 200);
    assert.strictEqual((await cs.post({ action: 'event_update', code, status: 'DONE' })).status, 200);
    const all = (await cs.get('event_list')).data.requests.find(x => x.code === code);
    assert.deepStrictEqual(all.history.map(h => h.status), ['NEW', 'QUOTED', 'CONFIRMED', 'DONE']);
  });

  await test('Đợt 3: báo cáo Quản lý – khung giờ, cơ cấu doanh thu, voucher, Beta Club, xuất CSV', async () => {
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const d = (await ql.get('dashboard')).data;
    assert.strictEqual(d.by_slot.length, 4);
    assert.ok(d.mix.ticket > 0 && d.mix.fnb_only > 0, JSON.stringify(d.mix));
    assert.ok(d.loyalty.earned > 0);
    assert.ok(Array.isArray(d.vouchers) && Array.isArray(d.refunds_by_reason) && Array.isArray(d.occupancy_by_movie));
    assert.ok(d.by_movie.some(x => x.title === 'Bắp nước mua riêng'));
    const Dashboard = require('../lib/dashboard');
    const csv = Dashboard.toCsv(d);
    assert.strictEqual(csv.charCodeAt(0), 0xfeff); // Excel đọc đúng tiếng Việt
    assert.ok(csv.includes('THEO KHUNG GIỜ SUẤT CHIẾU') && csv.includes('BETA CLUB'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    assert.strictEqual((await cs.get('dashboard')).status, 403);
  });

  await test('Đợt 3: "Nhắc tôi khi mở bán" – báo 1 lần khi phim có suất chiếu', async () => {
    const Store = require('../lib/store');
    const Reminders = require('../lib/reminders');
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    await ql.post({ action: 'movie_save', id: 'phim-sap-chieu', title: 'Phim Sắp Chiếu', age: 'P', status: 'SOON', duration_min: 95 });
    assert.strictEqual((await call('member', { method: 'POST', token: tokE, query: { action: 'watch' }, body: { movie: 'khong-co' } })).status, 404);
    const w = await call('member', { method: 'POST', token: tokE, query: { action: 'watch' }, body: { movie: 'phim-sap-chieu' } });
    assert.strictEqual(w.data.watching, true);
    assert.strictEqual((await Reminders.run()).on_sale, 0); // chưa có suất
    await ql.post({ action: 'showtime_create', movie_id: 'phim-sap-chieu', cinema_id: 'beta-my-dinh', date: tomorrow, times: '20:00', room: 'Phòng 09' });
    assert.strictEqual((await Reminders.run()).on_sale, 1);
    assert.strictEqual((await Reminders.run()).on_sale, 0);
    assert.strictEqual((await call('member', { token: tokE, query: { action: 'watch', movie: 'phim-sap-chieu' } })).data.watching, false);
    const me = (await call('auth', { token: tokE, query: { action: 'me' } })).data.user;
    assert.strictEqual((await Store.find('notifications', { order_code: 'CUS:' + me.id, event: 'MOVIE_ON_SALE' })).length, 1);
  });

  await test('Đợt 3: SEO – sitemap dùng đường dẫn /phim/, lịch chiếu mở bán tới 30 ngày', async () => {
    const r = { headers: {}, statusCode: 0, body: '', setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
    await require('../lib/routes/sitemap')({ query: {}, headers: { host: 'beta.test' } }, r);
    assert.ok(/<loc>http:\/\/beta\.test\/phim\/suzume<\/loc>/.test(r.body) || /\/phim\/suzume</.test(r.body), r.body.slice(0, 300));
    assert.ok(!/movie-detail\?movie=/.test(r.body));
    const far = await call('catalog', { query: { action: 'showtimes', days: 30 } });
    assert.strictEqual(far.status, 200);
  });

  // ======================= Đợt 4: cổng VNPay / MoMo / ZaloPay, hóa đơn điện tử =======================
  const Payments = require('../lib/payments');
  const crypto4 = require('crypto');
  const H = (alg, key, s) => crypto4.createHmac(alg, key).update(Buffer.from(s, 'utf-8')).digest('hex');
  const order4 = async (tok, seats) => {
    const r = await call('create-order', { method: 'POST', token: tok, body: { showtime_id: ST2.id, seats: seats || await freeSeats(ST2, 1) } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    return r.data;
  };

  await test('Turnstile: chưa có khóa thì bỏ qua; có khóa thì Hỗ trợ / Thuê rạp / Đăng ký / Quên mật khẩu cần mã hợp lệ, đúng form', async () => {
    const TS = require('../lib/turnstile');
    assert.strictEqual((await call('catalog', { query: { action: 'turnstile' } })).data.site_key, null);
    const realFetch = global.fetch, realWarn = console.warn;
    Object.assign(process.env, { TURNSTILE_SITE_KEY: 'site-test', TURNSTILE_SECRET_KEY: 'secret-test' });
    global.fetch = async (url, opts) => {
      if (String(url) !== TS.VERIFY_URL) return realFetch(url, opts);
      const p = new URLSearchParams(String(opts.body));
      assert.strictEqual(p.get('secret'), 'secret-test');
      const tok = p.get('response');
      return { json: async () => (tok.startsWith('ok-') ? { success: true, action: tok.slice(3) } : { success: false, 'error-codes': ['invalid-input-response'] }) };
    };
    const H = (t) => ({ 'x-turnstile-token': t });
    try {
      assert.strictEqual((await call('catalog', { query: { action: 'turnstile' } })).data.site_key, 'site-test');
      const sup = { category: 'SERVICE', phone: '0912345678', description: 'Máy lạnh phòng 3 quá lạnh, mong rạp điều chỉnh giúp.' };
      const s0 = await call('support', { method: 'POST', body: sup });
      assert.strictEqual(s0.status, 400);
      assert.ok(/không phải robot/.test(s0.data.error), s0.data.error);
      assert.strictEqual((await call('support', { method: 'POST', body: sup, headers: H('sai') })).status, 400);
      const sx = await call('support', { method: 'POST', body: sup, headers: H('ok-register') });
      assert.strictEqual(sx.status, 400);
      assert.ok(/không khớp/.test(sx.data.error), sx.data.error); // mã của form Đăng ký không dùng cho form Hỗ trợ
      const s1 = await call('support', { method: 'POST', body: sup, headers: H('ok-support') });
      assert.strictEqual(s1.status, 200, JSON.stringify(s1.data));
      assert.strictEqual((await call('events', { method: 'POST', body: {} })).status, 400);
      assert.strictEqual((await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Robot' } })).status, 400);
      assert.strictEqual((await call('auth', { method: 'POST', query: { action: 'forgot' }, body: { email: 'turnstile@test.vn' } })).status, 400);
      const f1 = await call('auth', { method: 'POST', query: { action: 'forgot' }, body: { email: 'turnstile@test.vn' }, headers: H('ok-forgot') });
      assert.strictEqual(f1.status, 200, JSON.stringify(f1.data));
      // Cloudflare không trả lời: cho qua (vẫn còn giới hạn tần suất) để khách không bị kẹt
      console.warn = () => {};
      global.fetch = async (url, opts) => { if (String(url) === TS.VERIFY_URL) throw new Error('ECONNRESET'); return realFetch(url, opts); };
      const s2 = await call('support', { method: 'POST', body: sup, headers: H('bat-ky') });
      assert.strictEqual(s2.status, 200, JSON.stringify(s2.data));
    } finally {
      global.fetch = realFetch; console.warn = realWarn;
      delete process.env.TURNSTILE_SITE_KEY; delete process.env.TURNSTILE_SECRET_KEY;
    }
  });

  await test('Link trong email / IPN: trên Vercel lấy tên miền production, ngoài Vercel dùng SITE_URL', async () => {
    const { envSiteUrl } = require('../lib/site-url');
    assert.strictEqual(envSiteUrl({ SITE_URL: 'https://cu.vercel.app/', VERCEL_PROJECT_PRODUCTION_URL: 'moi.vercel.app' }), 'https://moi.vercel.app');
    assert.strictEqual(envSiteUrl({ SITE_URL: 'https://beta.example.vn/' }), 'https://beta.example.vn');
    assert.strictEqual(envSiteUrl({}), '');
  });

  await test('Đợt 4: cổng chỉ bật khi có khóa; VNPay – ký đúng, IPN xuất vé, IPN trùng / sai chữ ký bị chặn', async () => {
    assert.deepStrictEqual((await call('pay', { query: { action: 'methods' } })).data.methods.map(m => m.id), ['VIETQR']);
    Object.assign(process.env, { VNPAY_TMN_CODE: 'BETATEST', VNPAY_HASH_SECRET: 'vnp-secret-test', MOMO_PARTNER_CODE: 'MOMOBETA', MOMO_ACCESS_KEY: 'momo-ak', MOMO_SECRET_KEY: 'momo-sk', ZALOPAY_APP_ID: '2553', ZALOPAY_KEY1: 'zp-k1', ZALOPAY_KEY2: 'zp-k2', SITE_URL: 'https://beta.test' });
    assert.deepStrictEqual((await call('pay', { query: { action: 'methods' } })).data.methods.map(m => m.id), ['VIETQR', 'VNPAY', 'MOMO', 'ZALOPAY']);
    const o = await order4(tokE);
    assert.strictEqual((await call('pay', { method: 'POST', token: tokC, query: { action: 'start' }, body: { order_code: o.code, provider: 'vnpay' } })).status, 404); // đơn người khác
    const s = await call('pay', { method: 'POST', token: tokE, query: { action: 'start' }, body: { order_code: o.code, provider: 'vnpay' } });
    assert.strictEqual(s.status, 200, JSON.stringify(s.data));
    const u = new URL(s.data.pay_url);
    assert.strictEqual(u.origin, 'https://sandbox.vnpayment.vn');
    const p = Object.fromEntries(u.searchParams);
    assert.strictEqual(p.vnp_Amount, String(o.total * 100));
    assert.strictEqual(p.vnp_ReturnUrl, 'https://beta.test/api/pay?action=return&provider=vnpay');
    // Chữ ký theo đúng công thức VNPay: sắp xếp khóa, encode, HMAC-SHA512
    const { vnpSignData } = Payments._test;
    assert.strictEqual(p.vnp_SecureHash, H('sha512', 'vnp-secret-test', vnpSignData(p)));
    const ipn = { vnp_TmnCode: 'BETATEST', vnp_Amount: p.vnp_Amount, vnp_TxnRef: p.vnp_TxnRef, vnp_ResponseCode: '00', vnp_TransactionStatus: '00', vnp_TransactionNo: '14000001', vnp_BankCode: 'NCB', vnp_PayDate: p.vnp_CreateDate, vnp_OrderInfo: p.vnp_OrderInfo };
    ipn.vnp_SecureHash = H('sha512', 'vnp-secret-test', vnpSignData(ipn));
    const bad = await call('pay', { query: { action: 'ipn', provider: 'vnpay', ...ipn, vnp_Amount: '100' } });
    assert.strictEqual(bad.data.RspCode, '97'); // sửa số tiền -> sai chữ ký
    const r1 = await call('pay', { query: { action: 'ipn', provider: 'vnpay', ...ipn } });
    assert.strictEqual(r1.data.RspCode, '00', JSON.stringify(r1.data));
    assert.strictEqual((await call('order-status', { token: tokE, query: { code: o.code } })).data.status, 'CONFIRMED');
    assert.strictEqual((await call('pay', { query: { action: 'ipn', provider: 'vnpay', ...ipn } })).data.RspCode, '02');
    // Khách quay về từ VNPay -> chuyển tới trang đơn
    const back = await call('pay', { query: { action: 'return', provider: 'vnpay', ...ipn } });
    assert.strictEqual(back.status, 302);
    assert.strictEqual(back.headers.Location, '/gateway.html?order=' + o.code);
    // Đơn đã xuất vé không bắt đầu thanh toán lại được
    assert.strictEqual((await call('pay', { method: 'POST', token: tokE, query: { action: 'start' }, body: { order_code: o.code, provider: 'vnpay' } })).status, 409);
  });

  await test('Đợt 4: MoMo – tạo phiên, IPN có chữ ký; chuyển thừa -> tự hoàn phần thừa về ví MoMo', async () => {
    const sent = [];
    Payments.net.fetch = async (url, opt) => {
      const b = JSON.parse(opt.body); sent.push({ url, b });
      const json = url.endsWith('/create') ? { resultCode: 0, payUrl: 'https://test-payment.momo.vn/pay/x' } : { resultCode: 0, transId: 9988 };
      return { status: 200, text: async () => JSON.stringify(json) };
    };
    try {
      const o = await order4(tokE);
      const s = await call('pay', { method: 'POST', token: tokE, query: { action: 'start' }, body: { order_code: o.code, provider: 'momo' } });
      assert.strictEqual(s.status, 200, JSON.stringify(s.data));
      const c = sent[0].b;
      const raw = `accessKey=momo-ak&amount=${c.amount}&extraData=&ipnUrl=${c.ipnUrl}&orderId=${c.orderId}&orderInfo=${c.orderInfo}&partnerCode=MOMOBETA&redirectUrl=${c.redirectUrl}&requestId=${c.requestId}&requestType=captureWallet`;
      assert.strictEqual(c.signature, H('sha256', 'momo-sk', raw));
      // Khách trả nhiều hơn (vd ví trừ hai lần) -> vẫn xuất vé và hoàn phần thừa qua API hoàn tiền của MoMo
      const n = { partnerCode: 'MOMOBETA', orderId: c.orderId, requestId: c.requestId, amount: o.total + 10000, orderInfo: c.orderInfo, orderType: 'momo_wallet', transId: 4100001, resultCode: 0, message: 'Thành công.', payType: 'qr', responseTime: Date.now(), extraData: '' };
      n.signature = H('sha256', 'momo-sk', `accessKey=momo-ak&amount=${n.amount}&extraData=&message=${n.message}&orderId=${n.orderId}&orderInfo=${n.orderInfo}&orderType=${n.orderType}&partnerCode=MOMOBETA&payType=qr&requestId=${n.requestId}&responseTime=${n.responseTime}&resultCode=0&transId=4100001`);
      assert.strictEqual((await call('pay', { method: 'POST', query: { action: 'ipn', provider: 'momo' }, body: { ...n, signature: 'sai' } })).status, 400);
      const r = await call('pay', { method: 'POST', query: { action: 'ipn', provider: 'momo' }, body: n });
      assert.strictEqual(r.status, 204);
      const v = (await call('order-status', { token: tokE, query: { code: o.code } })).data;
      assert.strictEqual(v.status, 'CONFIRMED');
      const rf = (await require('../lib/store').find('refunds', { order_code: o.code }))[0];
      assert.strictEqual(rf.reason, 'EXCESS');
      assert.strictEqual(rf.amount, 10000);
      assert.strictEqual(rf.status, 'DONE', JSON.stringify(rf));
      assert.match(rf.refund_ref, /^MOMO-RF:/);
      const rq = sent.find(x => x.url.endsWith('/refund')).b;
      assert.strictEqual(rq.transId, 4100001);
      assert.strictEqual(rq.amount, 10000);
    } finally { Payments.net.fetch = (...a) => fetch(...a); }
  });

  await test('Đợt 4: ZaloPay – callback có MAC đúng mới ghi tiền', async () => {
    Payments.net.fetch = async (url, opt) => ({ status: 200, text: async () => JSON.stringify({ return_code: 1, order_url: 'https://qcgateway.zalopay.vn/openinapp?x=1', _sent: JSON.parse(opt.body) }) });
    try {
      const o = await order4(tokE);
      const s = await call('pay', { method: 'POST', token: tokE, query: { action: 'start' }, body: { order_code: o.code, provider: 'zalopay' } });
      assert.strictEqual(s.status, 200, JSON.stringify(s.data));
      const att = await require('../lib/store').one('payment_attempts', { order_code: o.code, provider: 'ZALOPAY' });
      const data = JSON.stringify({ app_id: 2553, app_trans_id: att.provider_ref, amount: o.total, zp_trans_id: 250000001, server_time: Date.now() });
      assert.strictEqual((await call('pay', { method: 'POST', query: { action: 'ipn', provider: 'zalopay' }, body: { data, mac: 'sai' } })).data.return_code, -1);
      const ok = await call('pay', { method: 'POST', query: { action: 'ipn', provider: 'zalopay' }, body: { data, mac: H('sha256', 'zp-k2', data) } });
      assert.strictEqual(ok.data.return_code, 1);
      assert.strictEqual((await call('order-status', { token: tokE, query: { code: o.code } })).data.status, 'CONFIRMED');
      assert.strictEqual((await require('../lib/store').one('payment_attempts', { order_code: o.code })).status, 'PAID');
    } finally {
      Payments.net.fetch = (...a) => fetch(...a);
      for (const k of ['VNPAY_TMN_CODE', 'VNPAY_HASH_SECRET', 'MOMO_PARTNER_CODE', 'MOMO_ACCESS_KEY', 'MOMO_SECRET_KEY', 'ZALOPAY_APP_ID', 'ZALOPAY_KEY1', 'ZALOPAY_KEY2', 'SITE_URL']) delete process.env[k];
    }
  });

  await test('Đợt 4: hóa đơn điện tử – khách gửi MST trong hạn, Kế toán xuất CSV và nhập số hóa đơn', async () => {
    const o = await order4(tokE);
    const body = { order_code: o.code, buyer_type: 'COMPANY', tax_code: '0106633482', company_name: 'Công ty TNHH Thử Nghiệm', address: '1 Lê Văn Thiêm, Hà Nội', email: 'ketoan@thunghiem.vn' };
    assert.strictEqual((await call('invoice', { method: 'POST', token: tokE, body })).status, 409); // chưa thanh toán
    await payOK(o.code);
    assert.strictEqual((await call('invoice', { method: 'POST', token: tokE, body: { ...body, tax_code: '12345' } })).status, 400);
    assert.strictEqual((await call('invoice', { method: 'POST', token: tokC, body })).status, 404);
    const r = await call('invoice', { method: 'POST', token: tokE, body });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.request.status, 'PENDING');
    assert.strictEqual(r.data.request.amount, o.total);
    // Sửa thông tin khi còn chờ
    assert.strictEqual((await call('invoice', { method: 'POST', token: tokE, body: { ...body, company_name: 'Công ty TNHH Thử Nghiệm Mới' } })).data.request.company_name, 'Công ty TNHH Thử Nghiệm Mới');
    const kt = asStaff(await staffLogin('ketoan@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    assert.strictEqual((await cs.get('invoice_list')).status, 403);
    const list = await kt.get('invoice_list');
    assert.ok(list.data.requests.some(x => x.order_code === o.code));
    assert.strictEqual(list.data.provider, 'MANUAL');
    const csv = await call('admin', { query: { action: 'invoice_list', format: 'csv' }, headers: { authorization: 'Bearer ' + kt.token } });
    assert.ok(csv.body && csv.body.charCodeAt(0) === 0xfeff && csv.body.includes('0106633482'), String(csv.body).slice(0, 80));
    assert.strictEqual((await kt.post({ action: 'invoice_issue', order_code: o.code, invoice_no: '0000123', lookup_url: 'http://sai' })).status, 400);
    assert.strictEqual((await kt.post({ action: 'invoice_issue', order_code: o.code, invoice_no: '0000123', invoice_series: '1C26TBC', lookup_url: 'https://tracuu.example.vn/123' })).status, 200);
    const g = (await call('invoice', { token: tokE, query: { code: o.code } })).data;
    assert.strictEqual(g.request.status, 'ISSUED');
    assert.strictEqual(g.request.invoice_no, '0000123');
    assert.strictEqual(g.can_request, false);
    assert.strictEqual((await call('invoice', { method: 'POST', token: tokE, body })).status, 409); // đã xuất thì không sửa
  });

  await test('Đợt 4: song ngữ – từ điển tiếng Anh hợp lệ, mẫu câu dịch đúng', async () => {
    const en = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '../i18n/en.json'), 'utf8'));
    assert.ok(Object.keys(en.strings).length > 500);
    for (const [k, v] of Object.entries(en.strings)) assert.ok(typeof v === 'string' && v.trim(), 'thiếu bản dịch: ' + k);
    const pats = en.patterns.map(([re, rep]) => [new RegExp(re), rep]);
    const tr = (s) => { if (en.strings[s]) return en.strings[s]; for (const [re, rep] of pats) { const m = s.match(re); if (m) return rep.replace(/\{(\d)\}/g, (_, k) => en.strings[m[k]] || m[k]).replace(/\$(\d)/g, (_, k) => m[k] || ''); } return null; };
    assert.strictEqual(tr('Ghế C5 thường, Đang có người giữ'), 'Seat C5 standard, held by another customer');
    assert.strictEqual(tr('Bớt vé Trẻ em'), 'Remove Child ticket');
    assert.strictEqual(tr('118 phút'), '118 min');
    assert.strictEqual(tr('/11 - T6'), '/11 - Fri');
    assert.strictEqual(tr('Mã COMBO30 chỉ áp dụng khi mua kèm bắp nước.'), 'Code COMBO30 requires a popcorn & drinks combo.');
    assert.strictEqual(tr('Thanh toán ngay'), 'Pay now');
  });

  // ======================= Đợt 5: vận hành, chặn spam, SEO trang phim, phim yêu thích =======================
  await test('Đợt 5: lỗi 5xx được ghi log, không lộ chi tiết; lỗi dồn dập -> cảnh báo 1 lần / giờ', async () => {
    const Store = require('../lib/store');
    const Ops = require('../lib/ops');
    const { fail } = require('../lib/api-util');
    let out;
    const res = { __route: 'thu-nghiem', status(c) { this.code = c; return this; }, json(d) { out = d; return this; } };
    await fail(res, new Error('connection reset by peer at db:5432'));
    assert.strictEqual(res.code, 500);
    assert.ok(!/5432/.test(out.error), 'không lộ lỗi kỹ thuật cho khách');
    await fail(res, Object.assign(new Error('Ghế đã bán'), { http: 409 }));
    assert.strictEqual(out.error, 'Ghế đã bán');
    for (let i = 0; i < 5; i++) await Ops.error('api:thu-nghiem', new Error('lỗi ' + i));
    const alerts = (await Store.find('notifications', { order_code: 'ALERT', event: 'ALERT:error-burst' }));
    assert.strictEqual(alerts.length, 1, 'chỉ gửi 1 cảnh báo dù nhiều lỗi');
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const s = (await ql.get('system_status')).data;
    assert.ok(s.errors_24h >= 6 && s.recent_alerts.length >= 1);
    assert.strictEqual((await asStaff(await staffLogin('ketoan@beta.local')).get('system_status')).status, 403);
  });

  await test('Đợt 5: health, sao lưu chỉ Quản lý, cron ghi lần chạy, chặn spam theo IP', async () => {
    assert.strictEqual((await call('health')).data.db, 'ok');
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const bk = await call('admin', { query: { action: 'backup' }, headers: { authorization: 'Bearer ' + ql.token } });
    assert.strictEqual(bk.status, 200);
    const data = JSON.parse(bk.body);
    assert.ok(Array.isArray(data.tables.orders) && data.tables.orders.length > 0 && Array.isArray(data.tables.customers));
    assert.strictEqual((await asStaff(await staffLogin('cskh@beta.local')).get('backup')).status, 403);
    await call('cron');
    assert.ok((await ql.get('system_status')).data.last_cron);
    // Dispatcher: 31 lần POST liên tiếp cùng IP vào cùng API -> lần thứ 31 bị chặn 429
    const dispatch = require('../api/[route].js');
    let last;
    for (let i = 0; i < 31; i++) {
      const res = { headers: {}, status(c) { this.code = c; return this; }, json(d) { this.data = d; return this; }, setHeader(k, v) { this.headers[k] = v; }, end() {} };
      await dispatch({ method: 'POST', query: { route: 'events' }, body: {}, headers: { 'x-forwarded-for': '203.0.113.9' } }, res);
      last = res;
    }
    assert.strictEqual(last.code, 429);
    assert.ok(Number(last.headers['Retry-After']) > 0);
    // IP khác không bị ảnh hưởng; webhook không bị giới hạn
    const other = { headers: {}, status(c) { this.code = c; return this; }, json(d) { this.data = d; return this; }, setHeader() {}, end() {} };
    await dispatch({ method: 'POST', query: { route: 'events' }, body: {}, headers: { 'x-forwarded-for': '198.51.100.7' } }, other);
    assert.strictEqual(other.code, 400);
  });

  await test('Đợt 5: trang /phim/<mã> có sẵn tiêu đề, mô tả, ảnh chia sẻ, dữ liệu có cấu trúc', async () => {
    const r = await call('movie-page', { query: { slug: 'suzume' }, headers: { host: 'beta.test', 'x-forwarded-proto': 'https' } });
    assert.strictEqual(r.status, 200);
    assert.ok(/<title>Khóa Chặt Cửa Nào Suzume - Lịch chiếu &amp; đặt vé \| Beta Cinemas<\/title>/.test(r.body));
    assert.ok(r.body.includes('<link rel="canonical" href="https://beta.test/phim/suzume">'));
    assert.ok(r.body.includes('property="og:image" content="https://beta.test/images/'));
    const ld = JSON.parse(r.body.match(/<script type="application\/ld\+json" id="ld-movie">(.*?)<\/script>/)[1]);
    assert.strictEqual(ld['@type'], 'Movie');
    assert.strictEqual(ld.director.name, 'Makoto Shinkai');
    assert.strictEqual((await call('movie-page', { query: { slug: 'khong-co' } })).status, 404);
    assert.strictEqual((await call('movie-page', { query: { slug: '<script>' } })).status, 404);
  });

  await test('Đợt 5: phim yêu thích & phim đã xem', async () => {
    assert.strictEqual((await call('member', { method: 'POST', token: tokE, query: { action: 'favorite' }, body: { movie: 'khong-co' } })).status, 404);
    const f = await call('member', { method: 'POST', token: tokE, query: { action: 'favorite' }, body: { movie: 'suzume' } });
    assert.deepStrictEqual(f.data.favorites.map(x => x.key), ['suzume']);
    await call('member', { method: 'POST', token: tokE, query: { action: 'favorite' }, body: { movie: 'suzume' } }); // bấm lại không trùng
    assert.strictEqual((await call('member', { token: tokE, query: { action: 'favorites' } })).data.favorites.length, 1);
    assert.strictEqual((await call('member', { method: 'POST', token: tokE, query: { action: 'favorite' }, body: { movie: 'suzume', on: false } })).data.favorites.length, 0);
    const h = (await call('member', { token: tokE, query: { action: 'history' } })).data.history;
    assert.ok(h.length >= 1, 'đơn đã soát vé ở kiểm thử đánh giá phải hiện là đã xem');
    assert.ok(h.every(x => x.order_code && x.title));
    assert.ok(h.some(x => x.my_rating === 5));
  });

  // ======================= Đợt 6: dữ liệu cá nhân, 2 lớp, lịch chiếu, email ưu đãi, tranh ghế =======================
  await test('Đợt 6: đăng ký phải đồng ý điều khoản; tải dữ liệu; xóa tài khoản ẩn danh đơn hàng; hủy nhận email', async () => {
    const Store = require('../lib/store');
    const Auth = require('../lib/auth');
    const no = await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Khong Dong Y', email: 'kdy@x.vn', phone: '0904000001', password: 'Matkhau2026', accept_terms: false } });
    assert.strictEqual(no.status, 400);
    const r = await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Nguyen Xoa Thu', email: 'xoa@x.vn', phone: '0904000002', password: 'Matkhau2026', marketing_opt_in: true } });
    assert.strictEqual(r.data.user.marketing_opt_in, true);
    assert.ok(r.data.user.terms_accepted_at && r.data.user.terms_version);
    const tok = r.data.token;
    const seats = await freeSeats(ST2, 2);
    const paid = (await call('create-order', { method: 'POST', token: tok, body: { showtime_id: ST2.id, seats: [seats[0]] } })).data;
    await payOK(paid.code);
    const pending = (await call('create-order', { method: 'POST', token: tok, body: { showtime_id: ST2.id, seats: [seats[1]] } })).data;
    const ex = await call('auth', { token: tok, query: { action: 'export' } });
    const data = JSON.parse(ex.body);
    assert.strictEqual(data.profile.email, 'xoa@x.vn');
    assert.ok(!('password_hash' in data.profile));
    assert.strictEqual(data.orders.length, 2);
    // Còn đơn chờ thanh toán -> chưa cho xóa; sai mật khẩu / thiếu XOA -> chặn
    assert.strictEqual((await call('auth', { method: 'POST', token: tok, query: { action: 'delete' }, body: { password: 'Matkhau2026', confirm: 'XOA' } })).status, 409);
    await call('order-action', { method: 'POST', token: tok, query: { action: 'cancel', code: pending.code } });
    assert.strictEqual((await call('auth', { method: 'POST', token: tok, query: { action: 'delete' }, body: { password: 'sai', confirm: 'XOA' } })).status, 400);
    assert.strictEqual((await call('auth', { method: 'POST', token: tok, query: { action: 'delete' }, body: { password: 'Matkhau2026', confirm: 'xoa nhe' } })).status, 400);
    const del = await call('auth', { method: 'POST', token: tok, query: { action: 'delete' }, body: { password: 'Matkhau2026', confirm: 'XOA' } });
    assert.strictEqual(del.status, 200, JSON.stringify(del.data));
    assert.strictEqual((await call('auth', { token: tok, query: { action: 'me' } })).status, 401); // phiên cũ hết hiệu lực
    assert.strictEqual((await call('auth', { method: 'POST', query: { action: 'login' }, body: { login: 'xoa@x.vn', password: 'Matkhau2026' } })).status, 401);
    const o = await Store.one('orders', { code: paid.code });
    assert.strictEqual(o.status, 'CONFIRMED'); // đơn vẫn còn (chứng từ kế toán) nhưng không còn thông tin cá nhân
    assert.ok(!o.email && !o.phone && !o.customer_name);
    // Đăng ký lại bằng email cũ được (email đã được giải phóng)
    assert.strictEqual((await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Nguyen Xoa Thu', email: 'xoa@x.vn', phone: '0904000002', password: 'Matkhau2026' } })).status, 200);
    // Link hủy nhận email: đúng chữ ký mới được
    const c2 = await Store.one('customers', { email: 'xoa@x.vn' });
    await Store.update('customers', { id: c2.id }, { marketing_opt_in: true });
    assert.strictEqual((await call('auth', { query: { action: 'unsubscribe', u: c2.id, t: 'sai' } })).status, 400);
    assert.strictEqual((await call('auth', { query: { action: 'unsubscribe', u: c2.id, t: Auth.unsubToken(c2.id) } })).status, 200);
    assert.strictEqual((await Store.one('customers', { id: c2.id })).marketing_opt_in, false);
  });

  await test('Đợt 6: nhân viên đăng nhập 2 lớp – bật bằng mã đúng, đăng nhập cần mã, chống dùng lại mã, Quản lý đặt lại', async () => {
    const TOTP = require('../lib/totp');
    await require('../lib/throttle').reset('s:ketoan@beta.local');
    const kt = asStaff(await staffLogin('ketoan@beta.local'));
    const s = await kt.post({ action: 'totp_setup' });
    assert.strictEqual(s.status, 200);
    assert.ok(/^otpauth:\/\/totp\//.test(s.data.otpauth));
    assert.strictEqual((await kt.post({ action: 'totp_enable', code: '000000' === TOTP.codeAt(s.data.secret, TOTP.counterNow()) ? '111111' : '000000' })).status, 400);
    const now = Date.now();
    // Bật bằng mã của bước thời gian TRƯỚC (vẫn hợp lệ do cho lệch ±30 giây) để mã hiện tại dùng cho đăng nhập
    const prev = TOTP.codeAt(s.data.secret, TOTP.counterNow(now) - 1);
    assert.strictEqual((await kt.post({ action: 'totp_enable', code: prev })).data.staff.totp_enabled, true);
    const Store = require('../lib/store');
    assert.ok(!/^[A-Z2-7]+$/.test((await Store.one('staff', { email: 'ketoan@beta.local' })).totp_secret), 'khóa bí mật phải được mã hóa');
    const noOtp = await call('admin', { method: 'POST', query: { action: 'login' }, body: { email: 'ketoan@beta.local', password: 'beta-admin' } });
    assert.strictEqual(noOtp.status, 401);
    assert.strictEqual(noOtp.data.need_otp, true);
    const code = TOTP.codeAt(s.data.secret, TOTP.counterNow());
    const ok = await call('admin', { method: 'POST', query: { action: 'login' }, body: { email: 'ketoan@beta.local', password: 'beta-admin', otp: code } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
    const replay = await call('admin', { method: 'POST', query: { action: 'login' }, body: { email: 'ketoan@beta.local', password: 'beta-admin', otp: code } });
    assert.strictEqual(replay.status, 401); // mã đã dùng
    const audits = await Store.find('audit_logs', { action: 'totp_enable' });
    assert.ok(audits.every(a => !String(a.target || '').match(/^\d{6}$/)), 'không ghi mã OTP vào nhật ký');
    const ql = asStaff(await staffLogin('quantri@beta.local'));
    const staffId = (await Store.one('staff', { email: 'ketoan@beta.local' })).id;
    assert.strictEqual((await kt.post({ action: 'staff_reset_2fa', id: staffId })).status, 403);
    assert.strictEqual((await ql.post({ action: 'staff_reset_2fa', id: staffId })).data.staff.totp_enabled, false);
    await require('../lib/throttle').reset('s:ketoan@beta.local');
    assert.strictEqual((await call('admin', { method: 'POST', query: { action: 'login' }, body: { email: 'ketoan@beta.local', password: 'beta-admin' } })).status, 200);
    // Bắt buộc 2 lớp: chưa bật thì chỉ được thiết lập
    process.env.STAFF_REQUIRE_2FA = '1';
    try {
      const kt2 = asStaff(await staffLogin('ketoan@beta.local'));
      const blocked = await kt2.get('invoice_list');
      assert.strictEqual(blocked.status, 403);
      assert.strictEqual(blocked.data.need_2fa_setup, true);
      assert.strictEqual((await kt2.get('me')).data.staff.require_2fa, true);
      assert.strictEqual((await kt2.post({ action: 'totp_setup' })).status, 200);
    } finally { delete process.env.STAFF_REQUIRE_2FA; }
  });

  await test('Đợt 6: sao chép lịch chiếu sang tuần sau, gợi ý suất theo lấp đầy', async () => {
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const from = CatalogDB3.addDays(CatalogDB3.vnToday(), 1);
    const to = CatalogDB3.addDays(from, 14);
    const before = (await call('catalog', { query: { action: 'showtimes', cinema: 'beta-thanh-xuan', date: to } })).data.showtimes.length;
    const r = await ql.post({ action: 'showtime_copy', cinema_id: 'beta-thanh-xuan', from, to, days: 1 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.created > 0);
    const after = (await call('catalog', { query: { action: 'showtimes', cinema: 'beta-thanh-xuan', date: to } })).data.showtimes;
    assert.strictEqual(after.length, before + r.data.created);
    assert.ok(after.some(s => s.room === 'Phòng 05 – IMAX Laser'), 'giữ đúng phòng có sơ đồ riêng');
    const again = await ql.post({ action: 'showtime_copy', cinema_id: 'beta-thanh-xuan', from, to, days: 1 });
    assert.strictEqual(again.data.created, 0); // chạy lại không nhân đôi
    assert.strictEqual((await ql.post({ action: 'showtime_copy', cinema_id: 'beta-thanh-xuan', from, to: from })).status, 400);
    const ins = await ql.get('schedule_insights');
    assert.strictEqual(ins.status, 200);
    assert.ok(Array.isArray(ins.data.rows) && ins.data.rows.length > 0 && 'advice' in ins.data.rows[0]);
  });

  await test('Đợt 6: email ưu đãi chỉ tới khách đồng ý nhận, gửi theo đợt, bỏ qua người vừa hủy', async () => {
    const Store = require('../lib/store');
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const mk = async (n, opt) => (await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Khach Mkt ' + 'ABCDEFGHIJ'[n], email: 'mkt' + n + '@x.vn', phone: '090500000' + n, password: 'Matkhau2026', marketing_opt_in: opt } })).data.user;
    const users = [];
    for (let i = 1; i <= 9; i++) users.push(await mk(i, i <= 6)); // 6 người đồng ý, 3 người không
    const pv = await ql.post({ action: 'campaign_preview', segment: 'ALL' });
    const optIn = (await Store.find('customers', { marketing_opt_in: true })).filter(c => !c.deleted_at).length;
    assert.strictEqual(pv.data.count, optIn);
    assert.strictEqual((await ql.post({ action: 'campaign_create', subject: 'Ngắn', message: 'x', segment: 'ALL' })).status, 400);
    const cr = await ql.post({ action: 'campaign_create', subject: 'Thứ Ba vui vẻ giảm 15%', message: 'Chào {ten}, suất chiếu thứ Ba giảm 15% với mã T3VUIVE.', segment: 'ALL' });
    assert.strictEqual(cr.status, 200, JSON.stringify(cr.data));
    assert.strictEqual(cr.data.total, optIn);
    assert.strictEqual((await ql.post({ action: 'campaign_create', subject: 'Thứ Ba vui vẻ giảm 15%', message: 'Chào {ten}, suất chiếu thứ Ba giảm 15% với mã T3VUIVE.', segment: 'ALL' })).status, 409);
    // Một người hủy đăng ký giữa chừng
    await Store.update('customers', { id: users[0].id }, { marketing_opt_in: false });
    let c;
    for (let i = 0; i < 50; i++) { c = (await ql.post({ action: 'campaign_step', id: cr.data.id })).data.campaign; if (c.status === 'DONE') break; }
    assert.strictEqual(c.status, 'DONE');
    assert.strictEqual(c.cursor, optIn);
    assert.strictEqual(c.sent + c.failed + c.skipped, optIn); // chưa cấu hình email -> bỏ qua, không lỗi
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    assert.strictEqual((await cs.post({ action: 'campaign_create', subject: 'abcdef', message: 'x'.repeat(30), segment: 'ALL' })).status, 403);
  });

  await test('Đợt 6: 20 khách cùng giành 1 ghế cùng lúc -> đúng 1 người giữ được', async () => {
    const seat = (await freeSeats(ST2, 1))[0];
    const toks = [];
    for (let i = 0; i < 20; i++) toks.push((await call('auth', { method: 'POST', query: { action: 'register' }, body: { full_name: 'Tranh Ghe ' + String.fromCharCode(65 + i), email: 'tranh' + i + '@x.vn', phone: '09060000' + String(i).padStart(2, '0'), password: 'Matkhau2026' } })).data.token);
    const rs = await Promise.all(toks.map(t => call('create-order', { method: 'POST', token: t, body: { showtime_id: ST2.id, seats: [seat] } })));
    assert.strictEqual(rs.filter(r => r.status === 200).length, 1, rs.map(r => r.status).join(','));
    assert.ok(rs.filter(r => r.status !== 200).every(r => r.status === 409));
    const holds = await require('../lib/store').find('seat_holds', { showtime_key: ST2.id, seat_id: seat });
    assert.strictEqual(holds.length, 1);
  });

  // ======================= Đợt 7: Kế toán / CSKH / Quầy =======================
  const Store7 = require('../lib/store');
  const CDB7 = require('../lib/catalog-db');

  await test('Đợt 7: Kế toán – chỉ số, bảng kê chuyển khoản, đã chi hàng loạt (giữ nguyên tắc 2 người)', async () => {
    const kt = asStaff(await staffLogin('ketoan@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const csId = (await Store7.one('staff', { email: 'cskh@beta.local' })).id;
    const ktId = (await Store7.one('staff', { email: 'ketoan@beta.local' })).id;
    const o = (await Store7.find('orders', { status: 'CONFIRMED' }, { limit: 1 }))[0];
    const mk = async (code, sender, name) => Store7.insert('refunds', { code, order_id: o.id, order_code: o.code, amount: 30000, reason: 'MISMATCH', status: 'CS_APPROVED', idempotency_key: 'k7:' + code,
      bank_name: 'Vietcombank', acc_number: '0011223344', acc_name: 'Nguyễn Văn Đức', is_manual: true, review_log: [{ at: new Date().toISOString(), role: 'NHÂN VIÊN', actor: name, actor_id: sender, action: 'Gửi Kế toán' }] });
    await Store7.insert('bank_transactions', { gateway: 'MB', transaction_date: new Date().toISOString(), content: o.code, code: o.code, transfer_type: 'in', amount: 90000, reference_code: 'FT-K7-THUA', result: 'MATCHED' });
    await mk('REF-K7A', csId, 'CSKH Demo'); await mk('REF-K7B', csId, 'CSKH Demo'); await mk('REF-K7C', ktId, 'Kế Toán Demo');
    const s = (await kt.get('acc_summary')).data;
    assert.ok(s.pending_count >= 3 && s.pending_amount >= 90000, JSON.stringify(s));
    assert.ok(Array.isArray(s.days_unclosed));
    assert.strictEqual((await cs.get('acc_summary')).status, 403);
    const csv = await call('admin', { query: { action: 'payout_csv', codes: 'REF-K7A,REF-K7B' }, headers: { authorization: 'Bearer ' + kt.token } });
    assert.strictEqual(csv.body.charCodeAt(0), 0xfeff);
    assert.ok(csv.body.includes('NGUYEN VAN DUC') && csv.body.includes('HOAN TIEN REF-K7A DON ' + o.code), csv.body.slice(0, 300));
    assert.ok(!csv.body.includes('REF-K7C'));
    const all = await call('admin', { query: { action: 'payout_csv' }, headers: { authorization: 'Bearer ' + kt.token } });
    assert.ok(all.body.includes('REF-K7A') && !all.body.includes('REF-K7C'), 'Bảng kê "tất cả" không được gồm hồ sơ do chính Kế toán này gửi (nguyên tắc 2 người)');
    assert.strictEqual((await cs.post({ action: 'accounting_paid_batch', items: [{ refund_code: 'REF-K7A', refund_ref: 'FT1' }] })).status, 403);
    const r = await kt.post({ action: 'accounting_paid_batch', items: [{ refund_code: 'REF-K7A', refund_ref: 'FT7001' }, { refund_code: 'REF-K7B' }, { refund_code: 'REF-K7C', refund_ref: 'FT7003' }] });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.paid, 1);
    assert.ok(/mã giao dịch/.test(r.data.results.find(x => x.code === 'REF-K7B').error));
    assert.ok(/người gửi/.test(r.data.results.find(x => x.code === 'REF-K7C').error), 'Kế toán không tự duyệt hồ sơ mình gửi');
    // Mã lô dùng chung
    const lot = await kt.post({ action: 'accounting_paid_batch', batch_ref: 'LO-2026-11-20', items: [{ refund_code: 'REF-K7B' }] });
    assert.strictEqual(lot.data.paid, 1);
    assert.strictEqual((await Store7.one('refunds', { code: 'REF-K7B' })).refund_ref, 'LO-2026-11-20');
    assert.strictEqual((await Store7.one('refunds', { code: 'REF-K7A' })).status, 'PAID_OUT');
  });

  await test('Đợt 7: Kế toán – chốt sổ ngày, phát sinh sau chốt, chỉ Quản lý mở lại; tiền vào không khớp đơn', async () => {
    const kt = asStaff(await staffLogin('ketoan@beta.local'));
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const today = CDB7.vnToday(), y = CDB7.addDays(today, -1);
    const list = (await kt.get('day_list')).data;
    assert.strictEqual(list.days.length, 14);
    assert.strictEqual(list.days[0].date, today);
    assert.strictEqual(list.can_reopen, false);
    assert.strictEqual((await kt.post({ action: 'day_close', date: today })).status, 400); // hôm nay chưa kết thúc
    const c = await kt.post({ action: 'day_close', date: y, note: 'Đã đối chiếu sao kê' });
    assert.strictEqual(c.status, 200, JSON.stringify(c.data));
    assert.strictEqual((await kt.post({ action: 'day_close', date: y })).status, 409);
    let d = (await kt.get('day_list')).data.days.find(x => x.date === y);
    assert.strictEqual(d.status, 'CLOSED');
    // Webhook về trễ cho ngày đã chốt -> phát sinh sau chốt
    await Store7.insert('bank_transactions', { gateway: 'MB', transaction_date: CDB7.vnIso(y, '15:00'), content: 'CHUYEN TIEN KHONG RO', code: null, transfer_type: 'in', amount: 77000, reference_code: 'FT-LATE-K7', result: 'UNMATCHED', raw: {} });
    await Store7.insert('support_tickets', { code: 'CS-K70001', type: 'UNMATCHED_TX', priority: 'HIGH', status: 'OPEN', summary: 'Tiền vào 77.000đ không khớp đơn', context: { transaction: { reference_code: 'FT-LATE-K7', amount: 77000 } } });
    d = (await kt.get('day_list')).data.days.find(x => x.date === y);
    assert.strictEqual(d.status, 'CHANGED');
    assert.ok(d.changed.includes('received') && d.changed.includes('unmatched'));
    const um = (await kt.get('unmatched_list')).data.rows.find(x => x.reference_code === 'FT-LATE-K7');
    assert.strictEqual(um.ticket_code, 'CS-K70001');
    assert.strictEqual(um.resolved, false);
    assert.strictEqual((await kt.post({ action: 'day_reopen', date: y, note: 'Sai số liệu' })).status, 403);
    assert.strictEqual((await ql.post({ action: 'day_reopen', date: y, note: 'x' })).status, 400); // phải ghi lý do
    assert.strictEqual((await ql.post({ action: 'day_reopen', date: y, note: 'Webhook về trễ, chốt lại' })).status, 200);
    assert.strictEqual((await kt.get('day_list')).data.days.find(x => x.date === y).status, 'OPEN');
    const csv = await call('admin', { query: { action: 'day_list', format: 'csv' }, headers: { authorization: 'Bearer ' + kt.token } });
    assert.ok(csv.body.includes('Phát sinh sau chốt') || csv.body.includes('Chưa chốt'));
  });

  await test('Đợt 7: CSKH – nhận xử lý phiếu, ghi chú nội bộ, tra cứu khách 360°, gửi lại vé', async () => {
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const quay = asStaff(await staffLogin('quay@beta.local'));
    const a = await cs.post({ action: 'ticket_assign', ticket_code: 'CS-K70001' });
    assert.strictEqual(a.data.ticket.assigned_name, 'CSKH Demo');
    assert.strictEqual((await ql.post({ action: 'ticket_assign', ticket_code: 'CS-K70001' })).status, 403); // đã có CSKH: Quản lý chỉ xem phiếu
    await Store7.update('staff', { email: 'cskh@beta.local' }, { active: false });
    assert.strictEqual((await ql.post({ action: 'ticket_assign', ticket_code: 'CS-K70001' })).status, 409); // người khác đang xử lý
    await Store7.update('staff', { email: 'cskh@beta.local' }, { active: true });
    await cs.post({ action: 'ticket_note', ticket_code: 'CS-K70001', note: 'Đã gọi khách, chờ biên lai' });
    const g = (await call('admin', { query: { action: 'ticket_get', code: 'CS-K70001' }, headers: { authorization: 'Bearer ' + cs.token } })).data.ticket;
    assert.strictEqual(g.internal_notes[0].note, 'Đã gọi khách, chờ biên lai');
    assert.strictEqual((await cs.post({ action: 'ticket_assign', ticket_code: 'CS-K70001', release: true })).data.ticket.assigned_to, null);
    // Tra cứu khách: theo mã đơn, email, SĐT, tên không dấu
    const me = (await call('auth', { token: tokE, query: { action: 'me' } })).data.user;
    const anyOrder = (await Store7.find('orders', { user_id: me.id, status: 'CONFIRMED' }, { limit: 1 }))[0];
    const q = (s) => call('admin', { query: { action: 'customer_search', q: s }, headers: { authorization: 'Bearer ' + cs.token } });
    assert.ok((await q(anyOrder.code)).data.customers.some(c => c.id === me.id));
    assert.ok((await q(me.email)).data.customers.some(c => c.id === me.id));
    assert.ok((await q(me.phone)).data.customers.some(c => c.id === me.id));
    assert.ok((await q('khach eee')).data.customers.some(c => c.id === me.id));
    assert.strictEqual((await q('ab')).status, 400);
    assert.strictEqual((await call('admin', { query: { action: 'customer_search', q: me.email }, headers: { authorization: 'Bearer ' + quay.token } })).status, 403);
    const det = (await call('admin', { query: { action: 'customer_detail', id: me.id }, headers: { authorization: 'Bearer ' + cs.token } })).data;
    assert.ok(det.stats.paid_orders >= 1 && det.orders.length >= det.stats.paid_orders);
    assert.ok(det.points && typeof det.points.balance === 'number');
    const rs = await cs.post({ action: 'staff_resend_ticket', code: anyOrder.code });
    assert.strictEqual(rs.status, 200, JSON.stringify(rs.data));
    assert.ok((await Store7.find('notifications', { order_code: anyOrder.code, event: 'TICKET_RESENT' })).length >= 1);
    const pend = (await Store7.find('orders', { status: 'CANCELLED' }, { limit: 1 }))[0];
    if (pend) assert.strictEqual((await cs.post({ action: 'staff_resend_ticket', code: pend.code })).status, 409);
  });

  await test('Đợt 7: Quầy – bảng suất hôm nay có tiến độ soát vé, bắp nước chờ nhận, số vé đã soát trong ca', async () => {
    await require('../lib/throttle').reset('s:quay@beta.local');
    const quay = asStaff(await staffLogin('quay@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    // Suất 29 phút nữa (nếu vẫn trong hôm nay theo giờ VN)
    const startsAt = new Date(Date.now() + 29 * 60000).toISOString();
    const st = await Store7.insert('showtimes', { movie_id: 'suzume', cinema_id: 'beta-giai-phong', starts_at: startsAt, format: '2D', room: 'Phòng 07', active: true });
    const seats = ['C1', 'C2'];
    const o = await call('create-order', { method: 'POST', token: tokE, body: { showtime_id: st.id, seats } });
    assert.strictEqual(o.status, 200, JSON.stringify(o.data));
    await payOK(o.data.code);
    const qr = (await call('order-status', { token: tokE, query: { code: o.data.code } })).data.ticket_qr;
    assert.strictEqual((await quay.post({ action: 'checkin', qr })).status, 200);
    const cin = (await call('catalog', { query: { action: 'cinemas' } })).data.cinemas.find(c => c.id === 'beta-giai-phong');
    const fnb = await call('create-order', { method: 'POST', token: tokE, body: { kind: 'FNB', cinema_id: cin.id, combos: { couple: 1 } } });
    await payOK(fnb.data.code);
    const b = await call('admin', { query: { action: 'counter_board', cinema: 'beta-giai-phong' }, headers: { authorization: 'Bearer ' + quay.token } });
    assert.strictEqual(b.status, 200, JSON.stringify(b.data));
    assert.ok(b.data.my_checkins_today >= 1);
    assert.ok(b.data.pickups.some(p => p.code === fnb.data.code && /Combo Couple/.test(p.items)));
    if (CDB7.vnParts(startsAt).date === b.data.date) {
      const row = b.data.showtimes.find(s => s.id === st.id);
      assert.strictEqual(row.sold_seats, 2);
      assert.strictEqual(row.checked_seats, 2);
      assert.strictEqual(row.phase, 'SOON');
    }
    assert.strictEqual((await call('admin', { query: { action: 'counter_board', cinema: 'beta-giai-phong' }, headers: { authorization: 'Bearer ' + cs.token } })).status, 403);
    assert.strictEqual((await call('admin', { query: { action: 'counter_board', cinema: 'khong-co' }, headers: { authorization: 'Bearer ' + quay.token } })).status, 400);
  });

  // ======================= Đợt 9: xếp hạng / điểm phim, trang Rạp =======================
  await test('Đợt 9: xếp hạng bán chạy 7 ngày, điểm ★ chỉ khi đủ lượt đánh giá, không lộ số vé', async () => {
    const S9 = require('../lib/store');
    const MS = require('../lib/movie-stats');
    const seats8 = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'];
    for (let i = 0; i < 10; i++) await S9.insert('orders', { code: 'BC9RANK' + i, kind: 'TICKET', movie_key: 'ut-lan-2', seats: seats8, status: 'CONFIRMED', total: 1, hold_expires_at: new Date().toISOString() });
    // Đơn cũ hơn 7 ngày không được tính, dù rất nhiều vé
    await S9.insert('orders', { code: 'BC9OLD', kind: 'TICKET', movie_key: 'ca-voi-nuot-chung', seats: Array.from({ length: 200 }, (_, i) => 'Z' + i), status: 'CONFIRMED', total: 1, hold_expires_at: new Date().toISOString(), created_at: new Date(Date.now() - 8 * 864e5).toISOString() });
    // Đơn chưa thanh toán không được tính
    await S9.insert('orders', { code: 'BC9PEND', kind: 'TICKET', movie_key: 'me-min', seats: Array.from({ length: 150 }, (_, i) => 'Y' + i), status: 'PENDING', total: 1, hold_expires_at: new Date().toISOString() });
    await S9.insert('movie_reviews', { movie_id: 'ut-lan-2', customer_id: 'r1', order_code: 'R1', rating: 5, content: '', hidden: false });
    await S9.insert('movie_reviews', { movie_id: 'ut-lan-2', customer_id: 'r2', order_code: 'R2', rating: 4, content: '', hidden: false });
    MS._reset();
    let r = await call('catalog', { query: { action: 'movie_stats' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.stats['ut-lan-2'].rank, 1);
    assert.strictEqual(r.data.stats['ut-lan-2'].avg, null, 'mới 2 đánh giá -> chưa công bố điểm');
    assert.ok(!r.data.stats['ca-voi-nuot-chung'] || r.data.stats['ca-voi-nuot-chung'].rank !== 1);
    assert.ok(!r.data.stats['me-min'] || r.data.stats['me-min'].rank !== 1);
    assert.ok(!/sold|seats/i.test(JSON.stringify(r.data)), 'không trả số vé đã bán');
    assert.ok(r.data.top.length <= 5 && r.data.top[0] === 'ut-lan-2');
    await S9.insert('movie_reviews', { movie_id: 'ut-lan-2', customer_id: 'r3', order_code: 'R3', rating: 3, content: '', hidden: false });
    await S9.insert('movie_reviews', { movie_id: 'ut-lan-2', customer_id: 'r4', order_code: 'R4', rating: 1, content: 'spam', hidden: true });
    MS._reset();
    r = await call('catalog', { query: { action: 'movie_stats' } });
    assert.strictEqual(r.data.stats['ut-lan-2'].avg, 4, 'đủ 3 đánh giá (bỏ đánh giá bị ẩn) -> 4.0');
    assert.strictEqual(r.data.stats['ut-lan-2'].count, 3);
  });

  await test('Đợt 9: trang Rạp – hotline, ảnh, giới thiệu, tiện ích, phòng chiếu; kiểm tra dữ liệu nhập; sitemap', async () => {
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const base = { action: 'cinema_save', id: 'beta-my-dinh', name: 'Beta Mỹ Đình', city: 'Hà Nội' };
    assert.strictEqual((await cs.post({ ...base, phone: '0866 154 610' })).status, 403);
    let s = await ql.post({ ...base, address: 'Tầng 4, TTTM The Garden', phone: '0866 154 610', image: 'images/rap-my-dinh.webp', intro: 'Rạp 6 phòng chiếu.', amenities: 'Bãi gửi xe, Thang máy,  Ghế đôi ' });
    assert.strictEqual(s.status, 200, JSON.stringify(s.data));
    assert.strictEqual((await ql.post({ ...base, phone: 'goi-toi-di' })).status, 400);
    assert.strictEqual((await ql.post({ ...base, image: 'javascript:alert(1)' })).status, 400);
    assert.strictEqual((await ql.post({ ...base, image: 'http://khong-an-toan.vn/a.jpg' })).status, 400);
    // Lưu lại không gửi các trường mới (như form cũ) -> giữ nguyên hotline, ảnh, tiện ích
    assert.strictEqual((await ql.post({ ...base, address: 'Tầng 4, TTTM The Garden' })).status, 200);
    await require('../lib/store').insert('rooms', { cinema_id: 'beta-my-dinh', name: 'Phòng 09', kind: 'IMAX', layout: require('../catalog').DEFAULT_LAYOUT, active: true });
    const r = await call('catalog', { query: { action: 'cinema', id: 'beta-my-dinh' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.cinema.phone, '0866 154 610');
    assert.strictEqual(r.data.cinema.address, 'Tầng 4, TTTM The Garden');
    assert.deepStrictEqual(r.data.cinema.amenities, ['Bãi gửi xe', 'Thang máy', 'Ghế đôi']);
    const room = r.data.rooms.find(x => x.name === 'Phòng 09');
    assert.ok(room && room.kind === 'IMAX' && room.seats > 0 && !room.layout, JSON.stringify(r.data.rooms));
    assert.strictEqual((await call('catalog', { query: { action: 'cinema', id: 'khong-co-rap' } })).status, 404);
    const list = (await call('catalog', { query: { action: 'cinemas' } })).data.cinemas;
    assert.ok(list.every(c => Array.isArray(c.amenities) && 'phone' in c));
    const sm = { headers: {}, statusCode: 0, body: '', setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
    await require('../lib/routes/sitemap')({ query: {}, headers: { host: 'beta.test' } }, sm);
    assert.ok(sm.body.includes('/rap</loc>') && sm.body.includes('/rap?id=beta-my-dinh</loc>'), sm.body.slice(0, 400));
  });

  // ======================= Đợt 10: chốt an toàn database, banner, tải ảnh =======================
  await test('Đợt 10: web thật chưa nối database -> khóa đặt vé / đăng ký / webhook, health 503, admin báo, không có khóa demo', async () => {
    const dispatch = require('../api/[route]');
    const S10 = require('../lib/store');
    const via = async (route, { method = 'GET', query = {}, body = {} } = {}) => {
      let status = 200, data;
      const res = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, status(c) { status = c; return this; }, json(d) { data = d; return this; }, end() {} };
      await dispatch({ method, query: { route, ...query }, body, headers: { 'x-forwarded-for': '10.9.9.' + Math.floor(Math.random() * 200) } }, res);
      return { status, data, headers: res.headers };
    };
    const saved = { DB_MODE: process.env.DB_MODE, VERCEL_ENV: process.env.VERCEL_ENV };
    try {
      assert.strictEqual(S10.dbMissing(), false, 'chạy thử ở máy không bị khóa');
      process.env.DB_MODE = ''; process.env.VERCEL_ENV = 'production';
      assert.strictEqual(S10.dbMissing(), true);
      for (const [route, opt] of [['create-order', { method: 'POST', body: { showtime_id: 'x', seats: ['A1'] } }], ['auth', { method: 'POST', query: { action: 'register' } }],
        ['sepay-webhook', { method: 'POST', body: {} }], ['cron', {}], ['admin', { method: 'POST', query: { action: 'login' } }]]) {
        const r = await via(route, opt);
        assert.strictEqual(r.status, 503, route + ' ' + JSON.stringify(r.data));
        assert.strictEqual(r.data.code, 'DB_MISSING');
      }
      const h = await via('health');
      assert.strictEqual(h.status, 503); assert.strictEqual(h.data.db, 'missing');
      assert.strictEqual((await via('catalog', { query: { action: 'movies' } })).status, 200, 'vẫn xem được lịch chiếu');
      const st = await via('admin', { query: { action: 'status' } });
      assert.strictEqual(st.status, 200); assert.strictEqual(st.data.db_missing, true); assert.strictEqual(st.data.live_db, false);
      assert.strictEqual(require('../lib/api-util').adminKey(), null, 'không có khóa demo beta-admin trên web thật');
    } finally {
      process.env.DB_MODE = saved.DB_MODE; if (saved.VERCEL_ENV === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved.VERCEL_ENV;
    }
    assert.strictEqual(S10.dbMissing(), false);
    assert.strictEqual((await call('health')).data.mode, 'mock');
  });

  await test('Đợt 10: banner trang chủ – lưu, kiểm tra dữ liệu, thời hạn, thứ tự, xóa, phân quyền', async () => {
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const ok = (r) => { assert.strictEqual(r.status, 200, JSON.stringify(r.data)); return r.data.banner; };
    assert.strictEqual((await cs.post({ action: 'banner_save', title: 'Cấm', image: 'images/a.webp' })).status, 403);
    const b2 = ok(await ql.post({ action: 'banner_save', title: 'Banner hai', image: 'images/t3.webp', link: 'tin-tuc.html?id=thu-ba-vui-ve', sort: 2 }));
    const b1 = ok(await ql.post({ action: 'banner_save', title: 'Banner một', image: 'https://cdn.example.vn/b1.webp', image_mobile: 'images/b1-m.webp', link: 'phim/suzume', sort: 1 }));
    ok(await ql.post({ action: 'banner_save', title: 'Chưa tới ngày', image: 'images/x.webp', starts_at: '2099-01-01' }));
    ok(await ql.post({ action: 'banner_save', title: 'Đã hết hạn', image: 'images/x.webp', starts_at: '2020-01-01', ends_at: '2020-01-31' }));
    ok(await ql.post({ action: 'banner_save', title: 'Đang tắt', image: 'images/x.webp', active: false }));
    for (const bad of [{ image: 'javascript:alert(1)' }, { image: 'http://khong-an-toan.vn/a.jpg' }, { link: 'javascript:alert(1)' }, { link: 'https://x.vn/"><script>' },
      { starts_at: '2026-12-10', ends_at: '2026-12-01' }, { title: 'A' }, { starts_at: 'ngay-mai' }]) {
      const r = await ql.post({ action: 'banner_save', title: 'Banner lỗi', image: 'images/x.webp', ...bad });
      assert.strictEqual(r.status, 400, JSON.stringify(bad) + ' -> ' + JSON.stringify(r.data));
    }
    let pub = (await call('catalog', { query: { action: 'banners' } })).data.banners;
    assert.deepStrictEqual(pub.map(b => b.title), ['Banner một', 'Banner hai'], 'chỉ banner đang bật, trong hạn, theo thứ tự');
    assert.strictEqual(pub[0].image_mobile, 'images/b1-m.webp');
    // Ngày theo giờ Việt Nam: "đến hết ngày" = 23:59:59 +07:00
    const e = ok(await ql.post({ action: 'banner_save', id: b2.id, title: 'Banner hai', image: 'images/t3.webp', ends_at: '2099-12-31' }));
    assert.strictEqual(e.ends_at, new Date('2099-12-31T23:59:59+07:00').toISOString());
    assert.strictEqual((await ql.get('banner_list')).data.banners.length, 5);
    assert.strictEqual((await ql.post({ action: 'banner_delete', id: b1.id })).status, 200);
    pub = (await call('catalog', { query: { action: 'banners' } })).data.banners;
    assert.deepStrictEqual(pub.map(b => b.title), ['Banner hai']);
  });

  await test('Đợt 10: tải ảnh lên – chỉ nhận ảnh thật, giới hạn dung lượng, chỉ Quản lý danh mục', async () => {
    const fs10 = require('fs'), path10 = require('path');
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const cs = asStaff(await staffLogin('cskh@beta.local'));
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    assert.strictEqual((await cs.post({ action: 'media_upload', kind: 'poster', data: PNG })).status, 403);
    const r = await ql.post({ action: 'media_upload', kind: 'poster', data: PNG });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.ok(/^images\/uploads\/poster\/\d{6}\/[a-f0-9]{16}\.png$/.test(r.data.url), r.data.url);
    const file = path10.join(__dirname, '..', r.data.url);
    assert.ok(fs10.existsSync(file));
    fs10.unlinkSync(file);
    // Đổi tên đuôi không lừa được: nội dung không phải ảnh
    const fake = 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
    assert.strictEqual((await ql.post({ action: 'media_upload', kind: 'poster', data: fake })).status, 400);
    const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2.6 * 1024 * 1024)]);
    assert.strictEqual((await ql.post({ action: 'media_upload', kind: 'poster', data: 'data:image/png;base64,' + big.toString('base64') })).status, 413);
    assert.strictEqual((await ql.post({ action: 'media_upload', kind: 'virus', data: PNG })).status, 400);
    assert.strictEqual((await ql.post({ action: 'media_upload', kind: 'poster', data: 'khong-phai-anh' })).status, 400);
    // Ảnh vừa tải dùng được ngay cho phim / banner
    const r2 = await ql.post({ action: 'media_upload', kind: 'banner', data: PNG });
    const bn = await ql.post({ action: 'banner_save', title: 'Banner ảnh tải lên', image: r2.data.url });
    assert.strictEqual(bn.status, 200, JSON.stringify(bn.data));
    await ql.post({ action: 'banner_delete', id: bn.data.banner.id });
    fs10.unlinkSync(path10.join(__dirname, '..', r2.data.url));
  });

  await test('Đợt 10b: đọc cấu hình Supabase chịu lỗi nhập, từ chối khóa công khai, chẩn đoán không lộ giá trị', async () => {
    const S = require('../lib/store');
    const R = S.resolveConfig;
    const jwt = (role) => 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.chuky';
    let r = R({ SUPABASE_URL: ' "https://abc.supabase.co/" ', SUPABASE_SECRET_KEY: '"sb_secret_abc"\n' });
    assert.strictEqual(r.url, 'https://abc.supabase.co'); assert.strictEqual(r.key, 'sb_secret_abc');
    r = R({ SUPABASE_URL: 'abc.supabase.co/rest/v1', SUPABASE_SERVICE_ROLE_KEY: jwt('service_role') });
    assert.strictEqual(r.url, 'https://abc.supabase.co'); assert.strictEqual(r.diag.key_kind, 'service_role');
    r = R({ NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_SERVICE_KEY: 'sb_secret_x' });
    assert.ok(r.url && r.key, 'nhận tên biến của tích hợp Supabase trên Vercel');
    for (const bad of [{ SUPABASE_SECRET_KEY: jwt('anon') }, { SUPABASE_SECRET_KEY: 'sb_publishable_x' }, { SUPABASE_ANON_KEY: jwt('anon') }]) {
      r = R({ SUPABASE_URL: 'https://abc.supabase.co', ...bad });
      assert.strictEqual(r.key, '', 'không dùng khóa công khai: ' + Object.keys(bad)[0]);
      assert.ok(r.diag.other_key_vars.length === 1 && /:(anon|publishable)$/.test(r.diag.other_key_vars[0]));
    }
    r = R({ SUPABASE_URL: 'ftp://sai', SUPABASE_SECRET_KEY: 'sb_secret_x' });
    assert.strictEqual(r.url, ''); assert.strictEqual(r.diag.url_ok, false);
    // Chẩn đoán + lời khuyên chỉ có tên biến, không có giá trị
    const saved = { DB_MODE: process.env.DB_MODE, VERCEL_ENV: process.env.VERCEL_ENV, K: process.env.SUPABASE_ANON_KEY };
    try {
      process.env.DB_MODE = ''; process.env.VERCEL_ENV = 'production'; process.env.SUPABASE_ANON_KEY = jwt('anon');
      const h = await call('health');
      assert.strictEqual(h.status, 503);
      assert.ok(Array.isArray(h.data.hints) && h.data.hints.some(x => /SUPABASE_URL/.test(x)), JSON.stringify(h.data.hints));
      const st = await call('admin', { query: { action: 'status' } });
      assert.ok(st.data.diag && Array.isArray(st.data.diag.hints));
      assert.ok(!JSON.stringify(st.data).includes(process.env.SUPABASE_ANON_KEY), 'không lộ giá trị khóa');
    } finally {
      process.env.DB_MODE = saved.DB_MODE;
      if (saved.VERCEL_ENV === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved.VERCEL_ENV;
      if (saved.K === undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY = saved.K;
    }
  });

  await test('Đợt 10g: tạo suất hàng loạt nhiều ngày – bỏ trùng, chặn chồng giờ trong cùng phòng kể cả suất vừa xếp', async () => {
    const CatalogDB = require('../lib/catalog-db');
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const room = await ql.post({ action: 'room_save', cinema_id: 'beta-giai-phong', name: 'Phòng 09 – Lô', layout_text: 'A standard 10' });
    assert.strictEqual(room.status, 200, JSON.stringify(room.data));
    const d0 = CatalogDB.addDays(CatalogDB.vnToday(), 20);
    await ql.post({ action: 'movie_save', id: 'phim-lo', title: 'Phim Lô', age: 'P', duration_min: 100, status: 'NOW' });
    // 10 phút quảng cáo + 100 phút phim + 15 phút dọn: 09:00 chiếm tới 11:05 -> 10:00 chồng giờ; 13:00 được
    const t0 = Date.now();
    const r = await ql.post({ action: 'showtime_create', movie_id: 'phim-lo', cinema_id: 'beta-giai-phong', date: d0, days: 3, times: '09:00, 10:00, 13:00', room_id: room.data.room.id });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.created, 6, JSON.stringify(r.data));
    assert.strictEqual(r.data.skipped.filter(x => /Phòng 09 – Lô đang có suất 09:00/.test(x)).length, 3, JSON.stringify(r.data.skipped));
    // Chạy lại: tất cả đã có
    const again = await ql.post({ action: 'showtime_create', movie_id: 'phim-lo', cinema_id: 'beta-giai-phong', date: d0, days: 3, times: '09:00, 13:00', room_id: room.data.room.id });
    assert.strictEqual(again.data.created, 0);
    assert.strictEqual(again.data.skipped.filter(x => /đã có/.test(x)).length, 6, JSON.stringify(again.data.skipped));
    const list = (await call('catalog', { query: { action: 'showtimes', movie: 'phim-lo', date: d0, days: 3 } })).data.showtimes;
    assert.deepStrictEqual(list.map(s => s.time), ['09:00', '13:00', '09:00', '13:00', '09:00', '13:00']);
    assert.ok(Date.now() - t0 < 5000);
  });

  await test('Đợt 10h: đọc Supabase quá 1.000 dòng theo trang, chia nhỏ bộ lọc "in" dài (URL không vượt giới hạn)', async () => {
    const S = require('../lib/store');
    // Supabase giả: tối đa 1.000 dòng / lần, danh sách "in" > 150 giá trị -> lỗi URL quá dài
    const calls = [];
    const data = {
      showtimes: Array.from({ length: 2500 }, (_, i) => ({ id: 's' + String(i).padStart(5, '0'), cinema_id: i % 2 ? 'a' : 'b', starts_at: new Date(Date.UTC(2030, 0, 1) + (2500 - i) * 60000).toISOString() })),
      seat_holds: Array.from({ length: 1800 }, (_, i) => ({ showtime_key: 's' + String(i % 450).padStart(5, '0'), seat_id: 'A' + (i % 12), status: 'SOLD' }))
    };
    const fake = { from(t) {
      const st = { f: [], o: [], r: null, long: false };
      const b = {
        select: () => b,
        in: (c, v) => { if (v.length > 150) st.long = true; st.f.push(r => v.includes(r[c])); return b; },
        eq: (c, v) => { st.f.push(r => r[c] === v); return b; },
        neq: (c, v) => { st.f.push(r => r[c] !== v); return b; },
        lt: (c, v) => { st.f.push(r => r[c] < v); return b; }, lte: (c, v) => { st.f.push(r => r[c] <= v); return b; },
        gt: (c, v) => { st.f.push(r => r[c] > v); return b; }, gte: (c, v) => { st.f.push(r => r[c] >= v); return b; },
        is: (c, v) => { st.f.push(r => r[c] === v); return b; },
        order: (c, o) => { st.o.push([c, o && o.ascending]); return b; },
        limit: (n) => { st.r = [0, n - 1]; return b; },
        range: (a, z) => { st.r = [a, z]; return b; },
        then(res, rej) {
          calls.push({ t, r: st.r, long: st.long });
          if (st.long) return Promise.resolve({ data: null, error: { message: 'URI Too Long' } }).then(res, rej);
          let rows = data[t].filter(r => st.f.every(fn => fn(r)));
          rows.sort((x, y) => { for (const [c, asc] of st.o) { if (x[c] !== y[c]) return (x[c] > y[c] ? 1 : -1) * (asc ? 1 : -1); } return 0; });
          const [a, z] = st.r || [0, Infinity];
          return Promise.resolve({ data: rows.slice(a, Math.min(z + 1, a + 1000)), error: null }).then(res, rej);
        }
      };
      return b;
    } };
    const old = S._useClient(fake);
    try {
      const all = await S.find('showtimes', {}, { order: 'starts_at', asc: true, limit: 3000 });
      assert.strictEqual(all.length, 2500, 'đọc đủ 2.500 dòng qua 3 trang');
      assert.strictEqual(new Set(all.map(r => r.id)).size, 2500, 'không trùng dòng giữa các trang');
      assert.ok(all.every((r, i) => i === 0 || all[i - 1].starts_at <= r.starts_at), 'giữ thứ tự');
      assert.strictEqual(calls.filter(c => c.t === 'showtimes').length, 3);
      assert.strictEqual((await S.find('showtimes', { cinema_id: 'a' }, { order: 'starts_at', asc: true, limit: 1500 })).length, 1250);
      assert.strictEqual((await S.find('showtimes', {}, { limit: 1200 })).length, 1200);
      calls.length = 0;
      assert.strictEqual((await S.find('showtimes', {})).length, 500, 'mặc định 500 dòng, một lần hỏi');
      assert.strictEqual(calls.length, 1);
      // 450 mã suất -> 5 nhóm ≤ 100, không nhóm nào quá dài; đếm đủ 1.800 ghế
      calls.length = 0;
      const ids = Array.from({ length: 450 }, (_, i) => 's' + String(i).padStart(5, '0'));
      const holds = await S.find('seat_holds', { showtime_key: { in: ids } }, { order: null, limit: 20000 });
      assert.strictEqual(holds.length, 1800);
      assert.ok(!calls.some(c => c.long), 'không có URL quá dài');
      assert.strictEqual(calls.length, 5);
      assert.strictEqual((await S.one('showtimes', { id: 's00042' })).id, 's00042');
    } finally {
      S._useClient(old);
    }
  });

  await test('Đợt 10h: cron tự gia hạn lịch chiếu – chép lịch tuần trước vào ngày trống, giữ giờ / phòng / giá, bỏ phim ẩn & suất ngưng', async () => {
    const CatalogDB = require('../lib/catalog-db');
    const Ext = require('../lib/schedule-extend');
    const Store = require('../lib/store');
    const ql = asStaff(await staffLogin('quanly@beta.local'));
    const cn = await ql.post({ action: 'cinema_save', name: 'Beta Lịch Tự Động', city: 'Hà Nội', address: 'Số 1' });
    assert.strictEqual(cn.status, 200, JSON.stringify(cn.data));
    const cid = cn.data.cinema.id;
    const today = CatalogDB.vnToday();
    const d1 = CatalogDB.addDays(today, 1);
    // Ngày +1 … +7: 10:00 và 15:00, phòng 07, giá riêng 55.000đ
    const mk = await ql.post({ action: 'showtime_create', movie_id: 'suzume', cinema_id: cid, date: d1, days: 7, times: '10:00, 15:00', room: 'Phòng 07', price_standard: 55000 });
    assert.strictEqual(mk.data.created, 14, JSON.stringify(mk.data));
    // Phim sẽ bị ẩn + một suất bị ngưng -> không được chép
    await ql.post({ action: 'movie_save', id: 'phim-se-an', title: 'Phim Sẽ Ẩn', age: 'P', duration_min: 90, status: 'NOW' });
    await ql.post({ action: 'showtime_create', movie_id: 'phim-se-an', cinema_id: cid, date: d1, times: '20:00' });
    await ql.post({ action: 'movie_save', id: 'phim-se-an', title: 'Phim Sẽ Ẩn', duration_min: 90, status: 'HIDDEN' });
    const d2rows = await Store.find('showtimes', { cinema_id: cid, starts_at: { gte: CatalogDB.vnIso(CatalogDB.addDays(today, 2), '00:00'), lt: CatalogDB.vnIso(CatalogDB.addDays(today, 3), '00:00') } }, { order: 'starts_at', asc: true });
    await Store.update('showtimes', { id: d2rows[0].id }, { active: false }); // ngày +2 10:00 ngưng bán
    const count = async (from, to) => (await Store.find('showtimes', { cinema_id: cid, starts_at: { gte: CatalogDB.vnIso(CatalogDB.addDays(today, from), '00:00'), lt: CatalogDB.vnIso(CatalogDB.addDays(today, to), '00:00') } }, { order: 'starts_at', asc: true, limit: 1000 }));
    assert.strictEqual((await Ext.extend({ days: 0 })).enabled, false);
    const r = await Ext.extend({ days: 14 });
    assert.ok(r.enabled && r.created >= 11 && !r.errors.length, JSON.stringify(r));
    // Ngày +8 … +13 chép từ +1 … +6: 6 ngày × 2 suất, trừ suất 10:00 ngày +9 (nguồn +2 đã ngưng) = 11
    const added = await count(8, 14);
    assert.strictEqual(added.length, 11, JSON.stringify(added.map(s => s.starts_at)));
    assert.ok(added.every(s => s.movie_id === 'suzume' && s.room === 'Phòng 07' && Number(s.price_standard) === 55000 && s.active !== false));
    assert.deepStrictEqual([...new Set(added.map(s => CatalogDB.vnParts(s.starts_at).time))].sort(), ['10:00', '15:00']);
    assert.strictEqual((await count(9, 10)).length, 1, 'ngày +9 chỉ còn 15:00');
    assert.strictEqual((await count(0, 1)).length, 0, 'hôm nay không có lịch tuần trước -> để trống');
    // Chạy lại: không thêm gì cho rạp này
    await Ext.extend({ days: 14 });
    assert.strictEqual((await count(8, 14)).length, 11);
    // Giá / phòng hiện đúng trên lịch công khai
    const pub = (await call('catalog', { query: { action: 'showtimes', cinema: cid, date: CatalogDB.addDays(today, 8) } })).data.showtimes;
    assert.ok(pub.length === 2 && pub.every(s => s.prices.standard === 55000 && s.room === 'Phòng 07'), JSON.stringify(pub));
  });

  await test('Đợt 10h: price_summary (trang Giá vé) khớp số suất và khoảng giá tính từ lịch 14 ngày', async () => {
    const full = (await call('catalog', { query: { action: 'showtimes', days: '14' } })).data.showtimes;
    const sum = await call('catalog', { query: { action: 'price_summary' } });
    assert.strictEqual(sum.status, 200);
    assert.ok(sum.data.cinemas.length > 0);
    for (const x of sum.data.cinemas) {
      const list = full.filter(s => s.cinema_id === x.cinema_id);
      assert.strictEqual(x.count, list.length, x.cinema_id);
      const v = list.map(s => s.prices.standard).filter(n => n > 0);
      assert.deepStrictEqual(x.standard, v.length ? [Math.min(...v), Math.max(...v)] : null);
    }
    assert.ok(JSON.stringify(sum.data).length * 5 < JSON.stringify(full).length, 'nhẹ hơn nhiều so với cả lịch');
  });

  await test('Đợt 10i: SePay – đọc mã đơn trong nội dung ngân hàng, đường dự phòng không lọc theo số tài khoản (tài khoản ảo MSB)', async () => {
    const G = require('../lib/gateway');
    const S = require('../lib/store');
    assert.strictEqual(G.extractOrderCode('-6320IBTlk2HGCE3C-BC4612345678-NGUYEN VAN A chuyen tien'), 'BC4612345678');
    assert.strictEqual(G.extractOrderCode('bc 4612345678'), 'BC4612345678');
    assert.strictEqual(G.extractOrderCode('CHUYENTIENBC4612345678NGUYENVANA'), 'BC4612345678');
    assert.strictEqual(G.extractOrderCode('FT26ABC123 BC4612345678'), 'BC4612345678', 'ưu tiên mã đứng riêng');
    assert.strictEqual(G.extractOrderCode('BC46123456789'), null, '11 chữ số không phải mã đơn');
    assert.strictEqual(G.extractOrderCode('chuyen tien ve'), null);
    const saved = { live: S.isLive, fetch: global.fetch, key: process.env.SEPAY_API_KEY, acc: process.env.SEPAY_ACCOUNT_NUMBER };
    const urls = [];
    try {
      S.isLive = () => true;
      process.env.SEPAY_API_KEY = 'khoa-api-thu';
      process.env.SEPAY_ACCOUNT_NUMBER = '96886693088500';
      global.fetch = async (u) => { urls.push(String(u)); return { ok: true, status: 200, json: async () => ({ transactions: [
        { id: 9100001, account_number: '4208082006', sub_account: '96886693088500', amount_in: '90000.00', transaction_content: '-6320IBTlk2HGCE3C-BC4699990001-NGUYEN VAN A', reference_number: 'FT26-THU-1', transaction_date: '2026-11-21 20:00:00', bank_brand_name: 'MSB' },
        { id: 9100002, account_number: '4208082006', amount_in: '50000.00', transaction_content: 'BC4699990002 khac don', reference_number: 'FT26-THU-2', transaction_date: '2026-11-21 20:01:00' }] }) }; };
      const g = await G.queryStatus({ code: 'BC4699990001' });
      assert.strictEqual(g.status, 'SUCCESS'); assert.strictEqual(g.amount, 90000);
      assert.ok(urls.length && !/account_number=/.test(urls[0]), 'không lọc theo số tài khoản: ' + urls[0]);
      const tx = await S.one('bank_transactions', { reference_code: 'FT26-THU-1' });
      assert.strictEqual(tx.result, 'PULLED'); assert.strictEqual(tx.account_number, '96886693088500');
      // Gọi lại không ghi trùng
      assert.strictEqual((await G.queryStatus({ code: 'BC4699990001' })).amount, 90000);
      // Chẩn đoán: chỉ đếm, thấy tài khoản ảo
      const D = require('../lib/pay-diag'); D._reset();
      const p = await D.check({ headers: { host: 'beta.test' } });
      assert.strictEqual(p.sepay_api.recent, 2); assert.strictEqual(p.sepay_api.recent_with_order_code, 2); assert.strictEqual(p.sepay_api.account_seen, true);
      assert.ok(!JSON.stringify(p).includes('NGUYEN') && !JSON.stringify(p).includes('khoa-api-thu'));
      D._reset();
    } finally {
      S.isLive = saved.live; global.fetch = saved.fetch;
      if (saved.key === undefined) delete process.env.SEPAY_API_KEY; else process.env.SEPAY_API_KEY = saved.key;
      if (saved.acc === undefined) delete process.env.SEPAY_ACCOUNT_NUMBER; else process.env.SEPAY_ACCOUNT_NUMBER = saved.acc;
    }
  });

  await test('Đợt 10h: health?schema=1 kèm chẩn đoán thanh toán SePay – chỉ đúng/sai, không lộ khóa', async () => {
    const saved = { w: process.env.SEPAY_WEBHOOK_KEY, a: process.env.SEPAY_API_KEY };
    try {
      process.env.SEPAY_WEBHOOK_KEY = 'khoa-webhook-bi-mat-123';
      delete process.env.SEPAY_API_KEY;
      require('../lib/pay-diag')._reset();
      const h = await call('health', { query: { schema: '1' }, headers: { host: 'beta.test', 'x-forwarded-proto': 'https' } });
      assert.strictEqual(h.status, 200);
      const p = h.data.payments;
      assert.ok(p && p.webhook_key === true && p.api_key === false && p.ok === false, JSON.stringify(p));
      assert.ok(p.hints.some(x => /SEPAY_API_KEY/.test(x)));
      assert.ok(!JSON.stringify(h.data).includes('khoa-webhook-bi-mat-123'), 'không lộ khóa');
    } finally {
      if (saved.w === undefined) delete process.env.SEPAY_WEBHOOK_KEY; else process.env.SEPAY_WEBHOOK_KEY = saved.w;
      if (saved.a !== undefined) process.env.SEPAY_API_KEY = saved.a;
    }
  });

  await test('Đợt 10f: tự kiểm tra database – đủ mọi bảng / cột của schema.sql, báo đúng file migration còn thiếu', async () => {
    const Schema = require('../lib/schema-check');
    const Cols = require('../lib/schema-columns');
    // File sinh sẵn phải khớp schema.sql hiện tại (quên chạy node tools/gen-schema-columns.js là báo)
    const fresh = require('./gen-schema-columns').build().replace(/\r\n/g, '\n');
    const disk = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'schema-columns.js'), 'utf8').replace(/\r\n/g, '\n');
    assert.strictEqual(disk, fresh, 'lib/schema-columns.js cũ – chạy: node tools/gen-schema-columns.js');
    // Bảng nào code dùng (bộ nhớ trong) cũng có trong schema.sql và ngược lại
    const S = require('../lib/store');
    assert.deepStrictEqual(Object.keys(S.mem).filter(t => t !== 'complaints').sort(), Object.keys(Cols.COLUMNS).sort()); // complaints: bảng cũ, đã chuyển sang support_tickets
    assert.ok(Cols.COLUMNS.showtimes.includes('price_standard') && Cols.COLUMNS.cinemas.includes('lng'));
    // Giả lập web thật thiếu cả bảng banners, thiếu cột cinemas.phone / amenities và showtimes.room_id
    const saved = { isLive: S.isLive, probe: S.probe, bucket: S.bucketExists };
    const gone = { banners: '*', cinemas: ['phone', 'amenities'], showtimes: ['room_id'] };
    try {
      S.isLive = () => true;
      S.bucketExists = async () => true;
      S.probe = async (t, cols) => {
        const g = gone[t];
        if (!g) return { ok: true };
        if (g === '*' || cols.split(',').some(c => g.includes(c))) return { ok: false, kind: 'missing', code: '42703', message: 'x' };
        return { ok: true };
      };
      Schema._reset();
      const r = await Schema.check({ fresh: true });
      assert.strictEqual(r.ok, false);
      const m = Object.fromEntries(r.missing.map(x => [x.file, x.items]));
      assert.deepStrictEqual(m['2026-12-01_dot-10-banner-kho-anh.sql'], ['banners']);
      assert.deepStrictEqual(m['2026-11-30_dot-9-trang-rap-xep-hang.sql'], ['cinemas(phone,amenities)']);
      assert.deepStrictEqual(m['2026-11-25_dot-3-phong-chieu-thue-rap.sql'], ['showtimes(room_id)']);
      assert.strictEqual(r.missing.length, 3);
      assert.ok(/SQL Editor/.test(r.hint));
    } finally {
      S.isLive = saved.isLive; S.probe = saved.probe; S.bucketExists = saved.bucket;
    }
    Schema._reset();
    const r = await Schema.check();
    assert.strictEqual(r.ok, true); assert.deepStrictEqual(r.missing, []);
    const h = await call('health', { query: { schema: '1' } });
    assert.strictEqual(h.status, 200); assert.strictEqual(h.data.schema.ok, true);
    const st = await call('admin', { query: { action: 'status' } });
    assert.strictEqual(st.status, 200); assert.strictEqual(st.data.schema_missing, undefined);
  });

  await test('Mã suất chiếu sai định dạng (không phải UUID) -> 404/400, không hỏi database (Supabase báo lỗi uuid = 500)', async () => {
    const S = require('../lib/store');
    const CDB = require('../lib/catalog-db');
    const saved = S.one;
    const asked = [];
    S.one = async (table, filter) => { if (table === 'showtimes') asked.push(filter.id); return saved.call(S, table, filter); };
    try {
      for (const bad of ['khong-co', "' OR 1=1--", '123', 'c2b3a6a6-d518-4b06-b834']) assert.strictEqual(await CDB.getShowtime(bad), null);
      assert.deepStrictEqual(asked, []);
      const r = await call('catalog', { query: { action: 'showtime', id: 'khong-co' } });
      assert.strictEqual(r.status, 404);
      const sts = (await call('catalog', { query: { action: 'showtimes', days: '2' } })).data.showtimes;
      const ok = await call('catalog', { query: { action: 'showtime', id: sts[0].id } });
      assert.strictEqual(ok.status, 200, 'mã suất đúng vẫn tra được');
      assert.deepStrictEqual(asked, [sts[0].id]);
    } finally { S.one = saved; }
  });

  // ===================================================================== Đợt 12 – theo khóa luận
  const S12 = require('../lib/store');
  const C12 = require('../lib/catalog-db');
  const as12 = async (who) => { await require('../lib/throttle').reset('s:' + who + '@beta.local'); return asStaff(await staffLogin(who + '@beta.local')); };
  const regis12 = async (n) => (await call('auth', { method: 'POST', headers: { 'x-forwarded-for': '10.12.0.' + n }, query: { action: 'register' }, body: { full_name: 'Khach Muoi Hai', email: `d12${n}@test.vn`, phone: '09120000' + String(n).padStart(2, '0'), password: 'Matkhau2026' } })).data;
  const show12 = (extra = {}) => S12.insert('showtimes', { movie_id: 'suzume', cinema_id: 'beta-nha-trang', starts_at: offSeed(Date.now() + 26 * 3600e3).toISOString(), format: '2D', room: 'Phòng 21', active: true, ...extra });
  const buy12 = async (token, st, seats, body = {}) => { const r = await call('create-order', { method: 'POST', token, body: { showtime_id: st.id, seats, ...body } }); assert.strictEqual(r.status, 200, JSON.stringify(r.data)); return r.data; };
  const sim12 = (c, scenario = 'OK', extra = {}) => call('simulate-payment', { method: 'POST', body: { scenario, order_code: c, ...extra } });
  const ok12 = (r) => { assert.strictEqual(r.status, 200, JSON.stringify(r.data)); return r.data; };
  await require('../lib/settings').ensure({ fresh: true });

  await test('Đợt 12: vai trò – bán vé, soát vé, quản trị tách quyền đúng ma trận; Quản lý làm lại nhân sự khi không còn Quản trị', async () => {
    const [banve, soatve, qt, ql, kt] = [await as12('banve'), await as12('soatve'), await as12('quantri'), await as12('quanly'), await as12('ketoan')];
    assert.strictEqual((await banve.post({ action: 'checkin', code: 'BC1234567890' })).status, 403);
    assert.strictEqual((await banve.get('sale_board')).status, 200);
    assert.strictEqual((await soatve.get('sale_board')).status, 403);
    assert.strictEqual((await soatve.post({ action: 'checkin', code: 'BC1234567890' })).status, 404);
    for (const a of ['param_list', 'staff_list']) { assert.strictEqual((await qt.get(a)).status, 200, a); assert.strictEqual((await ql.get(a)).status, 403, a); }
    for (const a of ['dashboard', 'catalog', 'shift_list', 'share_report']) assert.strictEqual((await qt.get(a)).status, 403, a);
    assert.strictEqual((await kt.get('share_report')).status, 200);
    assert.strictEqual((await kt.post({ action: 'showtime_cancel', id: 'x', reason: 'khong duoc phep' })).status, 403);
    const me = await S12.one('staff', { email: 'quantri@beta.local' });
    assert.strictEqual((await qt.post({ action: 'staff_update', id: me.id, role: 'MANAGER' })).status, 400, 'không tự đổi quyền của mình');
    await S12.update('staff', { id: me.id }, { active: false });
    try { assert.strictEqual((await ql.get('staff_list')).status, 200); } finally { await S12.update('staff', { id: me.id }, { active: true }); }
  });

  await test('Đợt 12: hủy suất – hoàn đủ tiền kể cả combo và tiền thừa, trả điểm, thu hồi điểm, tiền đến muộn vẫn hoàn, hủy một chiều', async () => {
    const ql = await as12('quanly');
    const a = await regis12(1), b = await regis12(2);
    const st = await show12();
    await S12.insert('point_ledger', { ref: 'TEST:D12A', customer_id: a.user ? a.user.id : a.customer.id, kind: 'ADJUST', points: 50 });
    const uid = (a.user || a.customer).id;
    const paid = await buy12(a.token, st, ['C5', 'C6'], { combos: { couple: 1 }, points: 20 });
    await sim12(paid.code, 'EXCESS');
    const bal = await require('../lib/points').balance(uid);
    assert.ok(bal > 30, 'đã tích điểm: ' + bal);
    const waiting = await buy12(b.token, st, ['D1']);
    const partial = await buy12(b.token, st, ['D2']);
    await sim12(partial.code, 'SHORT', { custom_amount: 11000 });
    assert.strictEqual((await ql.post({ action: 'showtime_cancel', id: st.id, reason: 'hư' })).status, 400, 'bắt buộc có lý do');
    const r = ok12(await ql.post({ action: 'showtime_cancel', id: st.id, reason: 'Hỏng máy chiếu phòng 21' }));
    assert.strictEqual(r.refund_orders, 2, JSON.stringify(r));
    assert.strictEqual(r.refund_amount, paid.total + 11000);
    assert.ok(r.orders.every(o => o.phone), 'có liên hệ để CSKH gọi');
    const v = (await call('order-status', { token: a.token, query: { code: paid.code } })).data;
    assert.strictEqual(v.status, 'REFUNDED'); assert.strictEqual(v.show_cancelled, true); assert.strictEqual(v.has_ticket, false);
    const rf = await S12.find('refunds', { order_code: paid.code }, { order: null });
    assert.deepStrictEqual(rf.map(x => x.reason).sort(), ['EXCESS', 'HUY_SUAT']);
    assert.strictEqual(rf.reduce((s, x) => s + x.amount, 0), paid.total + 21000, 'hoàn đúng tổng tiền đã nhận, không hơn');
    assert.strictEqual(await require('../lib/points').balance(uid), 50, 'điểm về như trước khi mua');
    // Đơn chưa trả tiền: ngừng chờ, tiền đến muộn vẫn được hoàn, không cấp vé bù
    assert.strictEqual((await S12.one('orders', { code: waiting.code })).status, 'EXPIRED');
    await sim12(waiting.code, 'OK');
    const w = await S12.one('orders', { code: waiting.code });
    assert.strictEqual(w.status, 'REFUNDED', w.status);
    assert.deepStrictEqual((await S12.find('refunds', { order_code: waiting.code }, { order: null })).map(x => [x.reason, x.amount]), [['HUY_SUAT', waiting.total]]);
    assert.strictEqual((await S12.find('seat_holds', { showtime_key: st.id }, { order: null })).length, 0);
    // Một chiều, bấm lại không hoàn hai lần, không đặt được, lập suất mới cùng giờ được
    const again = ok12(await ql.post({ action: 'showtime_cancel', id: st.id, reason: 'Bấm lại lần nữa' }));
    assert.strictEqual(again.showtime.reason, 'Hỏng máy chiếu phòng 21');
    assert.strictEqual((await S12.find('refunds', { order_code: paid.code }, { order: null })).length, 2);
    assert.strictEqual((await ql.post({ action: 'showtime_update', id: st.id, active: true })).status, 409);
    assert.strictEqual((await call('create-order', { method: 'POST', token: b.token, body: { showtime_id: st.id, seats: ['A1'] } })).status, 400);
    assert.ok((await call('catalog', { query: { action: 'showtimes', cinema: 'beta-nha-trang', days: 3 } })).data.showtimes.every(s => s.id !== st.id));
    const p = C12.vnParts(st.starts_at);
    assert.strictEqual(ok12(await ql.post({ action: 'showtime_create', movie_id: 'suzume', cinema_id: 'beta-nha-trang', date: p.date, times: p.time, room: 'Phòng 22' })).created, 1);
    // Quét vé của suất đã hủy
    const scan = await (await as12('soatve')).post({ action: 'checkin', code: paid.code });
    assert.strictEqual(scan.status, 409); assert.ok(/đã bị rạp hủy/.test(scan.data.error), scan.data.error);
    // Suất đã chiếu xong thì không hủy được
    const old = await show12({ starts_at: new Date(Date.now() - 6 * 3600e3).toISOString() });
    assert.strictEqual((await ql.post({ action: 'showtime_cancel', id: old.id, reason: 'Quá muộn rồi' })).status, 409);
    assert.ok(ok12(await (await as12('cskh')).get('showcancel_list')).shows.some(s => s.id === st.id && s.orders.length === 3));
  });

  await test('Đợt 12: hủy suất dừng giữa chừng – Job làm tiếp; hai người hủy cùng lúc chỉ hoàn một lần; hóa đơn đã xuất chờ điều chỉnh', async () => {
    const [ql, kt] = [await as12('quanly'), await as12('ketoan')];
    const c = await regis12(3);
    const st = await show12({ room: 'Phòng 23' });
    const o1 = await buy12(c.token, st, ['A1']), o2 = await buy12(c.token, st, ['A2']);
    await sim12(o1.code); await sim12(o2.code);
    ok12(await call('invoice', { method: 'POST', token: c.token, body: { order_code: o1.code, buyer_type: 'PERSONAL', buyer_name: 'Khach Ba', email: 'd123@test.vn' } }));
    ok12(await kt.post({ action: 'invoice_issue', order_code: o1.code, invoice_no: '0001' }));
    // Mô phỏng máy chủ dừng ngay sau khi đánh dấu hủy và đổi trạng thái đơn 1, chưa kịp lập lệnh hoàn
    await S12.update('showtimes', { id: st.id }, { active: false, cancelled_at: new Date().toISOString(), cancel_reason: 'Mất điện' });
    await S12.update('orders', { code: o1.code }, { status: 'REFUND_REQUESTED' });
    await Promise.all([require('../lib/showtime-cancel').sweep(), require('../lib/showtime-cancel').sweep()]);
    for (const o of [o1, o2]) {
      assert.strictEqual((await S12.one('orders', { code: o.code })).status, 'REFUNDED');
      assert.deepStrictEqual((await S12.find('refunds', { order_code: o.code }, { order: null })).map(x => x.amount), [o.total]);
    }
    assert.strictEqual(await require('../lib/showtime-cancel').sweep(), 0, 'xong rồi thì không làm lại');
    assert.strictEqual((await S12.one('invoice_requests', { order_code: o1.code })).status, 'NEEDS_ADJUST');
    assert.strictEqual((await kt.post({ action: 'invoice_adjust', order_code: o1.code })).status, 400, 'phải có số hóa đơn điều chỉnh');
    assert.strictEqual(ok12(await kt.post({ action: 'invoice_adjust', order_code: o1.code, adjust_no: '0002' })).request.status, 'ADJUSTED');
    assert.strictEqual((await ql.get('showcancel_list')).status, 200);
  });

  await test('Đợt 12: ca bán vé GD-06 – đầu ca 500.000, tiền mặt 239.000, thẻ 72.000, kiểm đếm 738.000 → lệch −1.000; Kế toán giải trình', async () => {
    const [bv, kt, ql] = [await as12('banve'), await as12('ketoan'), await as12('quanly')];
    await ql.post({ action: 'voucher_save', code: 'GIAM10', kind: 'PERCENT', percent: 10, max_uses: 100 });
    const st = await show12({ price_standard: 80000, price_vip: 80000, room: 'Phòng 24' });
    assert.strictEqual((await bv.post({ action: 'sale_create', showtime_id: st.id, seats: ['A1'] })).status, 409, 'chưa mở ca thì không bán');
    ok12(await bv.post({ action: 'shift_open', cinema_id: 'beta-nha-trang', opening_cash: 500000 }));
    assert.strictEqual((await bv.post({ action: 'shift_open', cinema_id: 'beta-nha-trang', opening_cash: 0 })).status, 409, 'mỗi người một ca');
    const Cat = require('../catalog');
    const key = Object.keys(Cat.COMBOS).find(k => Cat.COMBOS[k].price === 79000) || Object.keys(Cat.COMBOS)[0], price = Cat.COMBOS[key].price;
    const s1 = ok12(await bv.post({ action: 'sale_create', showtime_id: st.id, seats: ['E5', 'E6'], combos: { [key]: 1 } })).sale;
    assert.strictEqual(s1.total, 160000 + price); assert.strictEqual(s1.barcode, null, 'chưa thu tiền thì chưa có vé');
    // Ghế đang giữ ở quầy thì web không đặt được
    const web = await regis12(4);
    assert.strictEqual((await call('create-order', { method: 'POST', token: web.token, body: { showtime_id: st.id, seats: ['E5'] } })).status, 409);
    assert.strictEqual((await bv.post({ action: 'shift_close', counted_cash: 0, pos_total: 0 })).status, 409, 'còn đơn chờ thu tiền');
    assert.strictEqual((await bv.post({ action: 'sale_pay', code: s1.code, method: 'CASH', cash_received: 1000 })).status, 400, 'đưa thiếu');
    const p1 = ok12(await bv.post({ action: 'sale_pay', code: s1.code, method: 'CASH', cash_received: 300000 })).sale;
    assert.strictEqual(p1.change, 300000 - s1.total); assert.ok(/^BC\d{18}$/.test(p1.barcode));
    assert.strictEqual((await bv.post({ action: 'sale_pay', code: s1.code, method: 'CASH', cash_received: 300000 })).status, 409, 'không thu hai lần');
    const s2 = ok12(await bv.post({ action: 'sale_create', showtime_id: st.id, seats: ['E7'], voucher: 'GIAM10' })).sale;
    assert.strictEqual(s2.total, 72000);
    assert.strictEqual((await bv.post({ action: 'sale_pay', code: s2.code, method: 'CARD' })).status, 400, 'thẻ phải có mã POS');
    ok12(await bv.post({ action: 'sale_pay', code: s2.code, method: 'CARD', pos_ref: 'POS0001' }));
    const s3 = ok12(await bv.post({ action: 'sale_create', showtime_id: st.id, seats: ['E8'] })).sale;
    ok12(await bv.post({ action: 'sale_cancel', code: s3.code }));
    assert.ok(!(await S12.one('seat_holds', { showtime_key: st.id, seat_id: 'E8' })), 'bỏ đơn thì nhả ghế');
    const cash = s1.total, closed = ok12(await bv.post({ action: 'shift_close', counted_cash: 500000 + cash - 1000, pos_total: 72000 })).shift;
    assert.deepStrictEqual([closed.system_cash, closed.cash_diff, closed.card_diff, closed.order_count], [500000 + cash, -1000, 0, 2]);
    assert.strictEqual((await bv.post({ action: 'shift_reconcile', code: closed.code })).status, 403);
    assert.strictEqual((await kt.post({ action: 'shift_reconcile', code: closed.code })).status, 400, 'lệch thì phải giải trình');
    assert.strictEqual(ok12(await kt.post({ action: 'shift_reconcile', code: closed.code, explanation: 'Thối nhầm khách 1.000 đ' })).shift.status, 'RECONCILED');
    assert.strictEqual((await kt.post({ action: 'shift_reconcile', code: closed.code, explanation: 'Làm lại lần nữa' })).status, 409);
    // Doanh thu theo kênh, sổ quỹ có tiền tại quầy, báo cáo đối soát không báo lệch
    const d = ok12(await ql.get('dashboard'));
    assert.strictEqual(d.by_channel.find(x => x.key === 'QUAY').revenue, cash + 72000);
    assert.strictEqual(d.by_showtime.find(x => x.id === st.id).tickets, 3);
    const today = ok12(await kt.get('day_list')).days.find(x => x.is_today);
    assert.deepStrictEqual([today.by_channel.CASH, today.by_channel.CARD], [cash, 72000]);
    const row = ok12(await kt.get('report')).rows.find(x => x.code === s1.code);
    assert.deepStrictEqual([row.received, row.diff, row.flag], [cash, 0, '']);
    // Hủy suất: đơn quầy hoàn ngoài cổng, người hủy không tự xác nhận, ca không đổi
    ok12(await ql.post({ action: 'showtime_cancel', id: st.id, reason: 'Sự cố phòng chiếu' }));
    const cr = ok12(await kt.get('counter_refund_list')).refunds.filter(x => [s1.code, s2.code].includes(x.order_code));
    assert.deepStrictEqual(cr.map(x => [x.counter_method, x.status]).sort(), [['CARD', 'MANUAL_REVIEW'], ['CASH', 'MANUAL_REVIEW']]);
    assert.strictEqual((await ql.post({ action: 'counter_refund_paid', refund_code: cr[0].code, refund_ref: 'PC01' })).status, 403);
    assert.strictEqual((await kt.post({ action: 'counter_refund_paid', refund_code: cr[0].code })).status, 400);
    for (const x of cr) ok12(await kt.post({ action: 'counter_refund_paid', refund_code: x.code, refund_ref: 'PC-' + x.counter_method }));
    assert.strictEqual((await S12.one('orders', { code: s1.code })).status, 'REFUNDED');
    assert.strictEqual(ok12(await kt.get('report')).rows.find(x => x.code === s1.code).diff, 0);
    const o = ok12(await call('admin', { query: { action: 'overview' }, token: (await staffLogin('cskh@beta.local')) }));
    assert.ok(!o.refunds.some(x => x.counter_method), 'không đòi khách điền biểu mẫu');
    const after = await S12.one('shifts', { code: closed.code });
    assert.strictEqual(after.cash_diff, -1000);
  });

  await test('Đợt 12: bán tại quầy cho thành viên – đổi điểm; hết giờ giữ ghế thì hủy, trả điểm; giao combo đơn trực tuyến một lần', async () => {
    const bv = await as12('banve');
    const m = await regis12(5), id = (m.user || m.customer).id;
    await S12.insert('point_ledger', { ref: 'TEST:D12M', customer_id: id, kind: 'ADJUST', points: 30000 });
    const st = await show12({ room: 'Phòng 25', price_standard: 80000 });
    const sh = ok12(await bv.post({ action: 'shift_open', cinema_id: 'beta-nha-trang', opening_cash: 0 })).shift;
    assert.strictEqual((await call('admin', { token: bv.token, query: { action: 'sale_member', q: '0912' } })).status, 404, 'phải nhập đủ số điện thoại');
    const mem = ok12(await call('admin', { token: bv.token, query: { action: 'sale_member', q: '0912000005' } })).member;
    assert.strictEqual(mem.points, 30000); assert.ok(/•••/.test(mem.phone));
    assert.strictEqual((await bv.post({ action: 'sale_create', showtime_id: st.id, seats: ['A1'], points: 5 })).status, 400, 'khách lẻ không có điểm');
    assert.strictEqual((await bv.post({ action: 'sale_quote', showtime_id: st.id, seats: ['A1'], customer_id: id, points: 30001 })).status, 400);
    const s = ok12(await bv.post({ action: 'sale_create', showtime_id: st.id, seats: ['A1'], customer_id: id, points: 20000 })).sale;
    assert.strictEqual(s.total, 60000);
    assert.strictEqual(await require('../lib/points').balance(id), 10000);
    // Khách không tự hủy đơn quầy; quá giờ thì hủy và trả điểm, không vào danh sách đối soát
    assert.strictEqual((await call('order-action', { method: 'POST', token: m.token, query: { action: 'cancel' }, body: { order_code: s.code } })).status, 409);
    await S12.update('orders', { code: s.code }, { hold_expires_at: new Date(Date.now() - 1000).toISOString() });
    assert.strictEqual((await bv.post({ action: 'sale_pay', code: s.code, method: 'CASH', cash_received: 60000 })).status, 409);
    assert.strictEqual((await S12.one('orders', { code: s.code })).status, 'CANCELLED');
    assert.strictEqual(await require('../lib/points').balance(id), 30000);
    const s2 = ok12(await bv.post({ action: 'sale_create', showtime_id: st.id, seats: ['A1'], customer_id: id })).sale;
    ok12(await bv.post({ action: 'sale_pay', code: s2.code, method: 'CASH', cash_received: s2.total }));
    assert.ok(await require('../lib/points').balance(id) > 30000, 'mua tại quầy vẫn tích điểm');
    // Combo của đơn trực tuyến
    const web = await buy12(m.token, st, ['B1'], { combos: { couple: 1 } });
    assert.strictEqual((await bv.post({ action: 'combo_deliver', code: web.code, confirm: true })).status, 409, 'chưa thanh toán');
    await sim12(web.code);
    assert.strictEqual(ok12(await bv.post({ action: 'combo_deliver', code: web.code })).order.delivered, false, 'xem trước chưa ghi nhận');
    assert.strictEqual(ok12(await bv.post({ action: 'combo_deliver', code: web.code, confirm: true })).order.delivered, true);
    const twice = await bv.post({ action: 'combo_deliver', code: web.code, confirm: true });
    assert.strictEqual(twice.status, 409); assert.ok(/ĐÃ GIAO/.test(twice.data.error));
    ok12(await bv.post({ action: 'shift_close', counted_cash: s2.total, pos_total: 0 }));
    assert.strictEqual((await S12.one('shifts', { code: sh.code })).cash_diff, 0);
  });

  await test('Đợt 12: nhà phát hành, hợp đồng – ràng buộc ngày, chặn lịch ngoài hợp đồng, phòng 3D, chia doanh thu tới từng vé', async () => {
    const [ql, kt] = [await as12('quanly'), await as12('ketoan')];
    const today = C12.vnToday(), D = (n) => C12.addDays(today, n);
    const d1 = ok12(await ql.post({ action: 'distributor_save', name: 'NPH Một', tax_code: '0101234567', email: 'a@nph.vn' })).distributor;
    const d2 = ok12(await ql.post({ action: 'distributor_save', name: 'NPH Hai' })).distributor;
    assert.strictEqual((await ql.post({ action: 'distributor_save', name: 'NPH Một' })).status, 409);
    const base = { action: 'contract_save', distributor_id: d1.id, number: 'HD-01', signed_at: D(-3), valid_from: D(-1), valid_to: D(20), share_rate: 0.45 };
    assert.strictEqual((await ql.post({ ...base, signed_at: D(2) })).status, 400);
    assert.strictEqual((await ql.post({ ...base, share_rate: 45 })).status, 400);
    const hd = ok12(await ql.post(base)).contract;
    assert.strictEqual((await ql.post(base)).status, 409, 'số hợp đồng trùng');
    const film = { action: 'movie_save', id: 'phim-hd', title: 'Phim Hợp Đồng', duration_min: 100, age: 'P', status: 'NOW' };
    assert.strictEqual((await ql.post({ ...film, distributor_id: d2.id, contract_id: hd.id })).status, 400, 'khác nhà phát hành');
    assert.strictEqual((await ql.post({ ...film, contract_id: hd.id, show_from: D(0), show_to: D(25) })).status, 400, 'ngoài hiệu lực');
    ok12(await ql.post({ ...film, contract_id: hd.id, show_from: D(0), show_to: D(10) }));
    const room = ok12(await ql.post({ action: 'room_save', cinema_id: 'beta-nha-trang', name: 'Phòng 30', layout_text: 'A standard 10', supports_3d: false })).room;
    const mk = { action: 'showtime_create', movie_id: 'phim-hd', cinema_id: 'beta-nha-trang', room_id: room.id, times: '10:00', price_standard: 100000 };
    const r = ok12(await ql.post({ ...mk, date: D(9), days: 4 }));
    assert.strictEqual(r.created, 2, JSON.stringify(r)); assert.ok(r.skipped.every(x => /chỉ được phép chiếu đến/.test(x)));
    assert.strictEqual((await ql.post({ ...mk, date: D(5), format: '3D' })).status, 400, 'phòng không hỗ trợ 3D');
    assert.strictEqual((await ql.post({ ...film, contract_id: hd.id, show_from: D(0), show_to: D(8) })).status, 409, 'còn suất ngoài khoảng mới');
    assert.strictEqual((await ql.post({ ...base, id: hd.id, valid_to: D(5) })).status, 409, 'phim còn chiếu ngoài hiệu lực mới');
    assert.strictEqual((await ql.post({ ...base, id: hd.id, status: 'HUY' })).status, 409, 'còn suất mở bán');
    // Form phim cũ không gửi phần hợp đồng thì giữ nguyên
    ok12(await ql.post(film)); assert.strictEqual((await S12.one('movies', { id: 'phim-hd' })).contract_id, hd.id);
    // 3 vé 100.000 có giảm giá và combo: chia trên tổng giá vé, không tính combo
    const st = (await call('catalog', { query: { action: 'showtimes', movie: 'phim-hd', date: D(9) } })).data.showtimes[0];
    const u = await regis12(6);
    const o1 = await buy12(u.token, st, ['A1', 'A2'], { combos: { solo: 1 }, voucher: 'GIAM10' }), o2 = await buy12(u.token, st, ['A3']);
    await sim12(o1.code); await sim12(o2.code);
    const q = { action: 'share_report', from: D(9), to: D(9), distributor: d1.id };
    const rep = ok12(await call('admin', { token: kt.token, query: q }));
    assert.deepStrictEqual([rep.summary.tickets, rep.summary.revenue, rep.summary.share, rep.summary.keep], [3, 300000, 135000, 165000]);
    assert.strictEqual(rep.rows[0].shows[0].orders.reduce((s, o) => s + o.seats.length, 0), 3);
    const csv = await call('admin', { token: kt.token, query: { ...q, format: 'csv' } });
    assert.ok(csv.body.includes('NPH Một') && csv.body.includes('135000'));
    // Tỷ lệ riêng của phim thắng tỷ lệ hợp đồng; hủy suất thì không còn chia
    ok12(await ql.post({ ...film, contract_id: hd.id, share_rate: 0.5, show_from: D(0), show_to: D(10) }));
    assert.strictEqual(ok12(await call('admin', { token: kt.token, query: q })).summary.share, 150000);
    for (const n of [9, 10]) { const s = (await call('catalog', { query: { action: 'showtimes', movie: 'phim-hd', date: D(n) } })).data.showtimes[0]; ok12(await ql.post({ action: 'showtime_cancel', id: s.id, reason: 'Nhà phát hành rút phim' })); }
    assert.strictEqual(ok12(await call('admin', { token: kt.token, query: q })).summary.tickets, 0);
    const promo = ok12(await ql.get('dashboard')).vouchers.find(x => x.code === 'GIAM10');
    assert.ok(promo.cancelled >= 1, 'khuyến mãi đếm đơn bị hủy để hoàn tiền');
    assert.strictEqual(ok12(await ql.post({ ...base, id: hd.id, status: 'HUY' })).contract.status, 'HUY');
    assert.strictEqual(ok12(await ql.post({ ...mk, date: D(3), days: 1 })).created, 0, 'hợp đồng hủy thì không xếp lịch được');
  });

  await test('Đợt 12: combo và tham số – sửa là áp dụng ngay, đơn cũ giữ giá lúc mua, chặn giá trị vô lý', async () => {
    const [ql, qt] = [await as12('quanly'), await as12('quantri')];
    const Set12 = require('../lib/settings'), Flow12 = require('../lib/flow'), Cat = require('../catalog');
    const u = await regis12(7);
    const st = await show12({ room: 'Phòng 26', price_standard: 80000 });
    const before = Cat.COMBOS.solo;
    const o = await buy12(u.token, st, ['A1'], { combos: { solo: 1 } });
    assert.strictEqual((await ql.post({ action: 'combo_save', id: 'solo', name: before.name, price: 0 })).status, 400);
    ok12(await ql.post({ action: 'combo_save', id: 'solo', name: before.name, price: before.price + 10000, description: before.desc, image: before.img }));
    assert.strictEqual(o.combo_prices.solo, before.price);
    assert.strictEqual((await call('order-status', { token: u.token, query: { code: o.code } })).data.combo_prices.solo, before.price);
    const o2 = await buy12(u.token, st, ['A2'], { combos: { solo: 1 } });
    assert.strictEqual(o2.total, 80000 + before.price + 10000);
    ok12(await ql.post({ action: 'combo_save', id: 'solo', name: before.name, price: before.price, active: false }));
    assert.ok(!ok12(await call('catalog', { query: { action: 'combos' } })).combos.solo, 'ngừng bán');
    assert.strictEqual((await call('create-order', { method: 'POST', token: u.token, body: { showtime_id: st.id, seats: ['A3'], combos: { solo: 1 } } })).status, 400);
    assert.strictEqual(Cat.comboInfo('solo').name, before.name, 'đơn cũ vẫn hiện tên món');
    ok12(await ql.post({ action: 'combo_save', id: 'solo', name: before.name, price: before.price, description: before.desc, image: before.img }));

    assert.strictEqual((await ql.post({ action: 'param_save', values: { GIU_GHE_PHUT: 8 } })).status, 403);
    assert.strictEqual((await qt.post({ action: 'param_save', values: { GIU_GHE_PHUT: 0 } })).status, 400);
    assert.strictEqual((await qt.post({ action: 'param_save', values: { GIU_GHE_PHUT: 3, CHO_WEBHOOK_GIAY: 600 } })).status, 400);
    assert.strictEqual((await qt.post({ action: 'param_save', values: { KHONG_CO: 3 } })).status, 400);
    try {
      const r = ok12(await qt.post({ action: 'param_save', values: { GIU_GHE_PHUT: 8, GIA_TRI_DIEM: 500 } }));
      assert.strictEqual(r.changed.length, 2);
      const o3 = await buy12(u.token, st, ['A4']);
      assert.ok(o3.seconds_left <= 480 && o3.seconds_left > 470, String(o3.seconds_left));
      assert.strictEqual(ok12(await call('catalog', { query: { action: 'combos' } })).point_value, 500);
      assert.ok(Flow12.TIER1_SCHEDULE.every(x => x.at < 8 * 60000));
    } finally { ok12(await qt.post({ action: 'param_save', values: { GIU_GHE_PHUT: 10, GIA_TRI_DIEM: 1 } })); }
    assert.strictEqual(Set12.get('GIU_GHE_PHUT'), 10);
  });

  await test('Đợt 13 (ĐX-14): tổng kết ngày – bổ sung khoản mất webhook, khoản lệch, ngoại lệ; Kế toán gắn đơn / ghi kết quả', async () => {
    const [kt, cs] = [await as12('ketoan'), await as12('cskh')];
    const Gw = require('../lib/gateway'), DR = require('../lib/day-report');
    const u = await regis12(8);
    const st = await show12({ room: 'Phòng 27', price_standard: 80000 });
    const mk = async (seat) => (await call('create-order', { method: 'POST', token: u.token, body: { showtime_id: st.id, seats: [seat] } })).data;
    const y = CDB7.addDays(CDB7.vnToday(), -1);
    const row = (ref, amount, content, hh) => ({ referenceCode: ref, transferAmount: amount, content, transferType: 'in', transactionDate: y + ' ' + hh, gateway: 'MB', accountNumber: '1' });
    const lost = await mk('A1'); // khách hủy đơn, webhook bị mất
    await call('order-action', { method: 'POST', token: u.token, query: { action: 'cancel', code: lost.code } });
    await Store.insert('bank_transactions', { gateway: 'MB', transaction_date: CDB7.vnIso(y, '09:00'), content: 'x', code: null, transfer_type: 'in', amount: 50000, reference_code: 'DR-LECH', result: 'MATCHED', raw: {} });
    const real = Gw.statement;
    Gw.statement = async () => [row('DR-MAT', lost.total, lost.code, '10:00:00'), row('DR-LA', 80000, 'tien ve xem phim', '11:00:00'), row('DR-LA2', 33000, 'chuyen nham', '12:00:00'), row('DR-LECH', 55000, 'x', '09:00:00')];
    let rep;
    try { rep = ok12(await kt.post({ action: 'day_report_run' })).report; } finally { Gw.statement = real; }
    assert.strictEqual(rep.date, y);
    assert.deepStrictEqual(rep.statement, { total: 4, recovered: 3 });
    assert.deepStrictEqual(rep.mismatched.map(m => m.reference_code), ['DR-LECH']);
    assert.ok(rep.message.includes('DR-LA:'), rep.message);
    assert.ok(['REFUNDED', 'REFUND_REQUESTED', 'MANUAL_REVIEW'].includes((await Store.one('orders', { code: lost.code })).status), 'khoản mất webhook được hoàn');
    assert.strictEqual((await DR.run()).skipped, true, 'mỗi ngày một báo cáo');
    assert.strictEqual(ok12(await kt.get('day_report_list')).reports[0].date, y);

    // Gắn vào đơn còn giữ ghế -> xuất vé; gắn lần hai bị chặn
    const o = await mk('A2');
    assert.strictEqual((await cs.post({ action: 'unmatched_attach', reference_code: 'DR-LA', order_code: o.code })).status, 403);
    assert.strictEqual((await kt.post({ action: 'unmatched_attach', reference_code: 'DR-LA', order_code: 'BC0000000000' })).status, 404);
    assert.strictEqual(ok12(await kt.post({ action: 'unmatched_attach', reference_code: 'DR-LA', order_code: o.code })).status, 'CONFIRMED');
    assert.strictEqual((await kt.post({ action: 'unmatched_attach', reference_code: 'DR-LA', order_code: o.code })).status, 409);
    // Không tìm được đơn -> phải ghi kết quả mới đóng được
    assert.strictEqual((await kt.post({ action: 'unmatched_close', reference_code: 'DR-LA2', note: 'x' })).status, 400);
    ok12(await kt.post({ action: 'unmatched_close', reference_code: 'DR-LA2', note: 'Đã trả lại người chuyển, chứng từ PC-01' }));
    assert.strictEqual(ok12(await kt.get('unmatched_list')).rows.find(x => x.reference_code === 'DR-LA2').resolved, true);
    const again = await DR.run({ force: true });
    assert.ok(!/DR-LA2?:/.test(again.message), 'ngoại lệ đã đóng không còn trong báo cáo');
  });

  // ===================================================================== Đợt 14 – khóa luận v23 (ĐX-02, 03, 04, 08, 09, 15, 20)
  const soon14 = (extra = {}) => show12({ starts_at: new Date(Date.now() + 20 * 60000).toISOString(), price_standard: 80000, price_vip: 90000, price_sweetbox: 160000, ...extra });
  const shift14 = async (bv) => { if (!ok12(await bv.get('sale_board')).shift) ok12(await bv.post({ action: 'shift_open', cinema_id: 'beta-nha-trang', opening_cash: 0 })); };

  await test('Đợt 14 (ĐX-02): xác minh thẻ HSSV tại quầy; trực tuyến một vé mỗi suất, đến 31/12 năm hết hạn; suất đặc biệt không bán', async () => {
    const [bv, sv] = [await as12('banve'), await as12('soatve')];
    const m = await regis12(41), id = m.user.id, st = await show12({ room: 'Phòng 41' });
    const want = (s, seats, types) => call('create-order', { method: 'POST', token: m.token, body: { showtime_id: s.id, seats, ticket_types: types } });
    const verify = (b) => bv.post({ action: 'student_verify', customer_id: id, name_ok: true, photo_ok: true, ...b });
    const year = Number(C12.vnToday().slice(0, 4));
    assert.strictEqual((await want(st, ['A1'], { STUDENT: 1 })).status, 400);
    assert.strictEqual((await sv.post({ action: 'student_verify', customer_id: id, name_ok: true, photo_ok: true, card_year: year })).status, 403);
    assert.strictEqual((await verify({ card_year: year, photo_ok: false })).status, 400);
    assert.strictEqual((await verify({ card_year: year - 1 })).status, 400, 'thẻ hết hạn');
    assert.strictEqual((await verify({})).status, 400, 'thẻ không in năm');
    // Thẻ còn hạn đến hết năm nay: suất năm sau không áp dụng
    assert.strictEqual(ok12(await verify({ card_year: year })).member.student_until, year + '-12-31');
    const next = await show12({ room: 'Phòng 42', starts_at: C12.vnIso((year + 1) + '-01-05', '19:00') });
    assert.ok(/hết hiệu lực/.test((await want(next, ['A1'], { STUDENT: 1 })).data.error));
    ok12(await verify({ card_year: year + 2 }));
    assert.strictEqual((await call('auth', { token: m.token, query: { action: 'me' } })).data.user.student_until, (year + 2) + '-12-31');
    assert.ok(/chỉ bán tại quầy/.test((await want(st, ['A1'], { SENIOR: 1 })).data.error));
    assert.strictEqual((await want(st, ['A1', 'A2'], { STUDENT: 2 })).status, 400);
    const special = await show12({ room: 'Phòng 43', no_concession: true });
    assert.ok(/không áp dụng vé ưu đãi/.test((await want(special, ['A1'], { STUDENT: 1 })).data.error));
    // Hai tab cùng lúc: nhiều nhất một đơn còn giữ ghế
    const two = await Promise.all([want(st, ['A1'], { STUDENT: 1 }), want(st, ['A2'], { STUDENT: 1 })]);
    assert.ok(two.filter(r => r.status === 200).length <= 1, two.map(r => r.status).join());
    const live = (await S12.find('orders', { user_id: id, status: 'PENDING' }, { order: null })).length;
    assert.ok(live <= 1);
    if (!live) ok12(await want(st, ['A3'], { STUDENT: 1 }));
    assert.ok(/một vé HSSV/.test((await want(st, ['A4'], { STUDENT: 1 })).data.error));
    ok12(await want(st, ['A5'], {}));
  });

  await test('Đợt 14 (ĐX-03, ĐX-09): quầy phải xác nhận giấy tờ, lưu số điện thoại khách; đơn trực tuyến phải có số điện thoại', async () => {
    const bv = await as12('banve'); await shift14(bv);
    const st = await show12({ room: 'Phòng 44', price_standard: 80000 });
    const sale = { action: 'sale_create', showtime_id: st.id, seats: ['A1'], ticket_types: { SENIOR: 1 } };
    const no = await bv.post(sale);
    assert.strictEqual(no.status, 400); assert.ok(/giấy tờ/.test(no.data.error), no.data.error);
    assert.strictEqual((await bv.post({ ...sale, papers_ok: true, phone: '123' })).status, 400);
    const s = ok12(await bv.post({ ...sale, papers_ok: true, phone: '0987 654 321' })).sale;
    const o = await S12.one('orders', { code: s.code });
    assert.strictEqual(o.phone, '0987654321'); assert.ok(o.history.some(h => /kiểm tra giấy tờ/.test(h.note)));
    ok12(await bv.post({ action: 'sale_cancel', code: s.code }));
    const m = await regis12(42);
    await S12.update('customers', { id: m.user.id }, { phone: null });
    const r = await call('create-order', { method: 'POST', token: m.token, body: { showtime_id: st.id, seats: ['A2'] } });
    assert.strictEqual(r.status, 400); assert.strictEqual(r.data.need_phone, true);
  });

  await test('Đợt 14 (ĐX-04): suất thiếu giá của một loại ghế thì không mở bán, nêu rõ loại ghế', async () => {
    const ql = await as12('quanly');
    const rules = await S12.find('price_rules', {}, { order: null });
    for (const r of rules) await S12.update('price_rules', { id: r.id }, { price_vip: null });
    try {
      const date = C12.addDays(C12.vnToday(), 3), base = { action: 'showtime_create', movie_id: 'suzume', cinema_id: 'beta-nha-trang', date, times: '13:35', room: 'Phòng 45' };
      const no = ok12(await ql.post(base));
      assert.strictEqual(no.created, 0); assert.ok(/chưa có giá cho ghế VIP/.test(no.skipped[0]), no.skipped[0]);
      assert.strictEqual(ok12(await ql.post({ ...base, price_vip: 95000, no_concession: true })).created, 1, 'giá riêng của suất là đủ');
      assert.ok((await S12.find('showtimes', { room: 'Phòng 45' }, { order: null }))[0].no_concession);
    } finally { for (const r of rules) await S12.update('price_rules', { id: r.id }, { price_vip: r.price_vip }); }
  });

  await test('Đợt 14 (ĐX-15, ĐX-20): soát vé nhắc thẻ và combo, vé còn hiệu lực; thu chênh lệch vào ca, hủy suất hoàn phần đó tại quầy', async () => {
    const [bv, sv, kt, ql] = [await as12('banve'), await as12('soatve'), await as12('ketoan'), await as12('quanly')]; await shift14(bv);
    const m = await regis12(43);
    await S12.update('customers', { id: m.user.id }, { student_card_year: 2099 });
    const st = await soon14({ room: 'Phòng 46' }), combo = Object.keys(require('../catalog').COMBOS)[0];
    const o = await buy12(m.token, st, ['A1'], { ticket_types: { STUDENT: 1 }, combos: { [combo]: 1 } });
    await sim12(o.code);
    const scan = (b = {}) => sv.post({ action: 'checkin', code: o.code, ...b });
    const ask = await scan();
    assert.strictEqual(ask.status, 409); assert.deepStrictEqual(ask.data.needs, ['card', 'combo']);
    assert.ok(/Vé ưu đãi, kiểm tra thẻ/.test(ask.data.error) && /Combo chưa nhận/.test(ask.data.error), ask.data.error);
    const before = ok12(await bv.get('sale_board')).shift;
    const due = ok12(await bv.post({ action: 'surcharge', code: o.code })).order;
    assert.deepStrictEqual([due.amount, due.paid], [10000, false]);
    assert.strictEqual((await bv.post({ action: 'surcharge', code: o.code, confirm: true, amount: 5000, method: 'CASH' })).status, 409);
    ok12(await bv.post({ action: 'surcharge', code: o.code, confirm: true, amount: 10000, method: 'CASH' }));
    assert.strictEqual((await bv.post({ action: 'surcharge', code: o.code, confirm: true, amount: 10000, method: 'CASH' })).status, 409, 'chỉ thu một lần');
    const after = ok12(await bv.get('sale_board')).shift;
    assert.strictEqual(after.system_cash - before.system_cash, 10000); assert.strictEqual(after.surcharges.length, 1);
    // Đã trả chênh lệch: không hỏi thẻ nữa, còn nhắc combo; nhận combo xong thì vào
    assert.deepStrictEqual((await scan()).data.needs, ['combo']);
    ok12(await bv.post({ action: 'combo_deliver', code: o.code, confirm: true }));
    // Doanh thu và đối soát gồm phần chênh lệch
    const row = ok12(await kt.get('report')).rows.find(x => x.code === o.code);
    assert.deepStrictEqual([row.received, row.revenue, row.diff], [o.total + 10000, o.total + 10000, 0]);
    const entered = ok12(await scan());
    assert.strictEqual(entered.summary.surcharge_paid, 10000);
    // Hủy suất: tiền vé về nguồn thanh toán, phần chênh lệch hoàn tại quầy
    ok12(await ql.post({ action: 'showtime_cancel', id: st.id, reason: 'Mất điện toàn rạp' }));
    const rf = await S12.find('refunds', { order_code: o.code }, { order: 'amount', asc: true });
    assert.deepStrictEqual(rf.map(r => [r.amount, r.counter_method || null]), [[10000, 'CASH'], [o.total, null]]);
    assert.notStrictEqual((await S12.one('orders', { code: o.code })).status, 'REFUNDED', 'còn khoản hoàn tại quầy');
    ok12(await kt.post({ action: 'counter_refund_paid', refund_code: rf[0].code, refund_ref: 'PC-14' }));
    assert.strictEqual((await S12.one('orders', { code: o.code })).status, 'REFUNDED');
    assert.strictEqual(ok12(await kt.get('report')).rows.find(x => x.code === o.code).diff, 0);
    // Khách chưa nhận combo mà nhân viên vẫn cho vào: ghi chú trong nhật ký quét
    const st2 = await soon14({ room: 'Phòng 47' }), o2 = await buy12(m.token, st2, ['A1'], { combos: { [combo]: 1 } });
    await sim12(o2.code);
    ok12(await sv.post({ action: 'checkin', code: o2.code, combo_ok: true }));
    assert.ok(/chưa nhận combo/.test((await S12.find('ticket_scans', { order_code: o2.code }, { order: null }))[0].note));
  });

  await test('Đợt 14 (ĐX-09): danh sách gọi báo khách của suất hủy – gọi lại khi không nghe máy, có nhật ký', async () => {
    const [cs, kt, ql] = [await as12('cskh'), await as12('ketoan'), await as12('quanly')];
    const m = await regis12(44), st = await show12({ room: 'Phòng 48' }), o = await buy12(m.token, st, ['A1']);
    await sim12(o.code);
    const log = (b, who = cs) => who.post({ action: 'showcancel_call', order_code: o.code, ...b });
    assert.strictEqual((await log({ result: 'DA_BAO' })).status, 404, 'suất chưa hủy');
    ok12(await ql.post({ action: 'showtime_cancel', id: st.id, reason: 'Hỏng máy chiếu' }));
    const mine = async () => { const s = ok12(await cs.get('showcancel_list')).shows.find(x => x.id === st.id); return [s.to_call, s.orders[0].call_state]; };
    assert.deepStrictEqual(await mine(), [1, 'CAN_GOI']);
    assert.strictEqual((await log({ result: 'DA_BAO' }, kt)).status, 403);
    assert.strictEqual((await log({ result: 'LINH_TINH' })).status, 400);
    ok12(await log({ result: 'KHONG_NGHE', note: 'gọi lúc 9 giờ' }));
    assert.deepStrictEqual(await mine(), [1, 'GOI_LAI']);
    assert.ok((await S12.find('notifications', { order_code: o.code, event: 'SHOW_CANCEL_CALL' }, { order: null })).length);
    ok12(await log({ result: 'DA_BAO' }));
    assert.deepStrictEqual(await mine(), [0, 'DA_BAO']);
  });
  // ===================================================================== Đợt 15 – khóa luận v23 (ĐX-10, 16, 17, 18, 19, 21)
  const P15 = require('../lib/points');
  const cancel15 = (u, code, body = {}) => call('order-action', { method: 'POST', token: u.token, query: { action: 'cancel-ticket', code }, body });
  const bought15 = async (u, st, seats, extra = {}) => { const o = await buy12(u.token, st, seats, extra); await sim12(o.code); return S12.one('orders', { code: o.code }); };

  await test('Đợt 15 (ĐX-16): hạng theo chi tiêu năm dương lịch – lên ngay, giữ hết năm sau, thiếu thì xuống một hạng, hoàn đơn thì về hạng cũ', async () => {
    const o = (at, total, status = 'CONFIRMED') => ({ status, total, confirmed_at: at + 'T05:00:00Z' });
    const on = (list, day) => { const t = P15.tierFrom(list, new Date(day + 'T05:00:00Z')); return [t.tier.id, t.tier_until, t.spend_year]; };
    const a = [o('2026-03-01', 2999999)];
    assert.deepStrictEqual(on(a, '2026-03-02'), ['MEMBER', null, 2999999]);
    a.push(o('2026-04-01', 1));
    assert.deepStrictEqual(on(a, '2026-04-02'), ['VIP', '2027-12-31', 3000000]);
    const v = a.concat(o('2026-05-01', 3000000));
    assert.deepStrictEqual(on(v, '2026-05-02'), ['VVIP', '2027-12-31', 6000000]);
    // Năm 2027 không chi: 2028 xuống VIP và giữ một năm, 2029 xuống Thường
    assert.deepStrictEqual(on(v, '2027-12-31'), ['VVIP', '2027-12-31', 0]);
    assert.deepStrictEqual(on(v, '2028-01-01'), ['VIP', '2028-12-31', 0]);
    assert.deepStrictEqual(on(v, '2029-01-01'), ['MEMBER', null, 0]);
    // Năm hết hạn vẫn đủ ngưỡng: giữ thêm một năm
    assert.deepStrictEqual(on(v.concat(o('2027-06-01', 6000000)), '2028-01-01'), ['VVIP', '2028-12-31', 0]);
    // Ranh giới năm theo giờ Việt Nam: 31/12 18:00 UTC là 01/01 năm sau
    assert.deepStrictEqual(P15.tierFrom([{ status: 'CONFIRMED', total: 5000000, confirmed_at: '2026-12-31T18:00:00Z' }], new Date('2027-02-01')).tier_until, '2028-12-31');
    // Đơn đưa thẻ lên hạng bị hoàn: trở về hạng và hạn giữ hạng trước đó
    assert.deepStrictEqual(on(a.concat(o('2026-05-01', 3000000, 'REFUNDED')), '2026-05-02'), ['VIP', '2027-12-31', 3000000]);
  });

  await test('Đợt 15 (ĐX-17, ĐX-21): trả điểm giữ hạn cũ, còn dưới 30 ngày hoặc đã hết hạn thì đủ 30 ngày; gọi lại không trả hai lần', async () => {
    const u = await regis12(51), id = u.user.id, D = 864e5, now = new Date();
    const lot = (ref, points, days) => S12.insert('point_ledger', { ref, customer_id: id, kind: 'ADJUST', points, created_at: new Date(now - 20 * D).toISOString(), expires_at: new Date(now.getTime() + days * D).toISOString() });
    await lot('D15A', 1000, -1); await lot('D15B', 2000, 5); await lot('D15C', 4000, 200);
    await S12.insert('point_ledger', { ref: 'REDEEM:BC15', customer_id: id, order_code: 'BC15', kind: 'REDEEM', points: -5000, created_at: new Date(now - 10 * D).toISOString() });
    assert.strictEqual(await P15.balance(id, now), 2000);
    const order = { code: 'BC15', user_id: id, points_used: 5000 };
    await P15.restore(order, now); await P15.restore(order, now);
    const back = (await S12.find('point_ledger', { customer_id: id, kind: 'RETURN' }, { order: 'points', asc: true })).map(r => [r.points, Math.round((new Date(r.expires_at) - now) / D)]);
    assert.deepStrictEqual(back, [[1000, 30], [2000, 30], [2000, 200]]);
    assert.strictEqual(await P15.balance(id, now), 7000);
  });

  await test('Đợt 15 (ĐX-10, ĐX-21): khách tự hủy vé – xem trước, trừ điểm thiếu vào tiền hoàn (200.000 → 195.000), ghế bán lại ngay', async () => {
    const [kt, sv] = [await as12('ketoan'), await as12('soatve')];
    const u = await regis12(52), other = await regis12(53), id = u.user.id;
    const st = await show12({ room: 'Phòng 51', price_standard: 100000 });
    const o = await bought15(u, st, ['A1', 'A2']);
    assert.strictEqual(await P15.balance(id), 6000);
    await S12.insert('point_ledger', { ref: 'D15:SPENT', customer_id: id, kind: 'ADJUST', points: -5000 });
    assert.strictEqual((await call('order-action', { method: 'POST', query: { action: 'cancel-ticket', code: o.code } })).status, 401);
    assert.strictEqual((await cancel15(other, o.code)).status, 404);
    const p = ok12(await cancel15(u, o.code)).preview;
    assert.deepStrictEqual([p.received, p.amount, p.deduct, p.points_returned, p.points_clawed, p.cancels_left, p.cancels_limit], [200000, 195000, 5000, 0, 1000, 2, 2]);
    assert.strictEqual((await S12.one('orders', { code: o.code })).status, 'CONFIRMED', 'xem trước không hủy');
    const stale = await cancel15(u, o.code, { confirm: true, amount: 200000 });
    assert.strictEqual(stale.status, 409); assert.strictEqual(stale.data.preview.amount, 195000);
    // Bấm hai lần cùng lúc: hoàn đúng một lần
    const two = await Promise.all([1, 2].map(() => cancel15(u, o.code, { confirm: true, amount: 195000 })));
    assert.deepStrictEqual(two.map(r => r.status).sort(), [200, 409]);
    const v = two.find(r => r.status === 200).data;
    assert.deepStrictEqual([v.customer_cancelled, v.has_ticket, v.cancel_deduct], [true, false, 5000]);
    assert.deepStrictEqual((await S12.find('refunds', { order_code: o.code }, { order: null })).map(r => [r.reason, r.amount]), [['KHACH_HUY', 195000]]);
    assert.strictEqual(await P15.balance(id), 0);
    // Báo cáo: phần giữ lại là doanh thu, không còn chênh lệch; suất bị rạp hủy sau đó không hoàn thêm
    const row = ok12(await kt.get('report')).rows.find(x => x.code === o.code);
    assert.deepStrictEqual([row.received, row.refunded, row.revenue, row.diff], [200000, 195000, 5000, 0]);
    ok12(await (await as12('quanly')).post({ action: 'showtime_cancel', id: st.id, reason: 'Hỏng máy lạnh phòng 51' }));
    assert.strictEqual((await S12.find('refunds', { order_code: o.code }, { order: null })).length, 1);
    assert.strictEqual((await sv.post({ action: 'checkin', code: o.code })).status, 409);
    // Ghế trống ngay cho khách khác
    const st2 = await show12({ room: 'Phòng 52', price_standard: 80000 });
    const o2 = await bought15(u, st2, ['B1']);
    await S12.insert('point_ledger', { ref: 'D15:GIFT', customer_id: id, kind: 'ADJUST', points: 9000 });
    const q = ok12(await cancel15(u, o2.code)).preview;
    assert.deepStrictEqual([q.amount, q.cancels_left], [80000, 1]);
    ok12(await cancel15(u, o2.code, { confirm: true, amount: 80000 }));
    ok12(await call('create-order', { method: 'POST', token: other.token, body: { showtime_id: st2.id, seats: ['B1'] } }));
    // Hết lượt của tháng (hạng Thường: 2)
    const o3 = await bought15(u, st2, ['B2']);
    const no = await cancel15(u, o3.code);
    assert.strictEqual(no.status, 409); assert.ok(/hết 2 lượt/.test(no.data.error), no.data.error);
  });

  await test('Đợt 15 (ĐX-10): từ chối hủy khi sát giờ, đã soát, đã nhận combo; đơn đang hủy thì không soát được; Job làm tiếp khi dừng giữa chừng', async () => {
    const [bv, sv] = [await as12('banve'), await as12('soatve')]; await shift14(bv);
    const u = await regis12(54), combo = Object.keys(require('../catalog').COMBOS)[0];
    const at = (min) => new Date(Date.now() + min * 60000).toISOString();
    const near = await bought15(u, await show12({ room: 'Phòng 53', starts_at: at(44) }), ['A1']);
    assert.ok(/ít nhất 45 phút/.test((await cancel15(u, near.code)).data.error));
    const st = await show12({ room: 'Phòng 54', starts_at: at(300), price_standard: 80000 });
    const ate = await bought15(u, st, ['A1'], { combos: { [combo]: 1 } });
    ok12(await bv.post({ action: 'combo_deliver', code: ate.code, confirm: true }));
    assert.ok(/Combo/.test((await cancel15(u, ate.code)).data.error));
    const seen = await bought15(u, st, ['A2']);
    await S12.insert('ticket_checkins', { order_id: seen.id, order_code: seen.code, staff_name: 'Quầy', method: 'QR' });
    assert.ok(/đã được soát/.test((await cancel15(u, seen.code)).data.error));
    // Máy chủ dừng ngay sau khi khóa đơn: quầy không soát, không giao combo; Job hoàn tất việc hủy
    const stop = await bought15(u, await show12({ room: 'Phòng 55', starts_at: at(60), price_standard: 80000 }), ['A1'], { combos: { [combo]: 1 } });
    await S12.update('orders', { id: stop.id }, { customer_cancel_at: at(-5) });
    assert.strictEqual((await sv.post({ action: 'checkin', code: stop.code, combo_ok: true })).status, 409);
    assert.strictEqual((await bv.post({ action: 'combo_deliver', code: stop.code, confirm: true })).status, 409);
    const CC = require('../lib/customer-cancel');
    assert.strictEqual(await CC.sweep(), 1); assert.strictEqual(await CC.sweep(), 0);
    assert.strictEqual((await S12.one('orders', { id: stop.id })).cancel_reason, 'KHACH_HUY');
    assert.deepStrictEqual((await S12.find('refunds', { order_code: stop.code }, { order: null })).map(r => r.amount), [stop.total]);
    // Khóa rồi mới thấy vé đã soát: mở khóa, vé giữ nguyên hiệu lực
    await S12.update('orders', { id: seen.id }, { customer_cancel_at: at(-5) });
    await CC.sweep();
    const s = await S12.one('orders', { id: seen.id });
    assert.deepStrictEqual([s.status, s.customer_cancel_at], ['CONFIRMED', null]);
  });

  await test('Đợt 15 (ĐX-19): combo sinh nhật tại quầy mỗi năm một lần; ngày sinh khai một lần, sau đó chỉ CSKH sửa', async () => {
    const [bv, sv, cs] = [await as12('banve'), await as12('soatve'), await as12('cskh')]; await shift14(bv);
    const u = await regis12(55), id = u.user.id, combo = Object.keys(require('../catalog').COMBOS)[0], today = C12.vnToday();
    await S12.update('customers', { id }, { birthday: null });
    const gift = (b = {}) => bv.post({ action: 'birthday_gift', customer_id: id, id_ok: true, combo, ...b });
    assert.ok(/chưa khai ngày sinh/.test((await gift()).data.error));
    const profile = (birthday) => call('auth', { method: 'POST', token: u.token, query: { action: 'profile' }, body: { birthday } });
    const other = today.slice(5, 7) === '03' ? '2000-04-10' : '2000-03-10', mine = '2000-' + today.slice(5, 7) + '-15';
    ok12(await profile(other)); ok12(await profile(other));
    assert.ok(/không phải tháng sinh nhật/.test((await gift()).data.error));
    assert.strictEqual((await profile(mine)).status, 409); assert.strictEqual((await profile('')).status, 409);
    assert.strictEqual((await bv.post({ action: 'customer_birthday', customer_id: id, birthday: mine, note: 'Đã xem CCCD' })).status, 403);
    assert.strictEqual((await cs.post({ action: 'customer_birthday', customer_id: id, birthday: mine, note: '' })).status, 400);
    ok12(await cs.post({ action: 'customer_birthday', customer_id: id, birthday: mine, note: 'Đã xem CCCD' }));
    assert.ok((await P15.daily()).birthdays.some(c => c.id === id));
    assert.strictEqual((await sv.post({ action: 'birthday_gift', customer_id: id, id_ok: true, combo })).status, 403);
    assert.strictEqual((await gift({ id_ok: false })).status, 400); assert.strictEqual((await gift({ combo: 'x' })).status, 400);
    const before = (await S12.find('orders', {}, { order: null, limit: 50000 })).length;
    const two = await Promise.all([gift(), gift()]);
    assert.deepStrictEqual(two.map(r => r.status).sort(), [200, 409]);
    assert.strictEqual((await S12.find('orders', {}, { order: null, limit: 50000 })).length, before, 'không lập đơn');
    assert.ok(!(await P15.daily()).birthdays.some(c => c.id === id));
    await S12.update('customers', { id }, { birthday_gift_year: Number(today.slice(0, 4)) - 1 });
    ok12(await gift());
  });

  // ===== Rà soát trang quản trị 24/12: mỗi kiểm thử ứng với một nhóm lỗi đã sửa =====
  const code17 = (r, status, re) => { assert.strictEqual(r.status, status, JSON.stringify(r.data)); if (re) assert.ok(re.test(r.data.error), r.data.error); };
  const tx17 = (code, amount, ref, extra = {}) => S12.insert('bank_transactions', { gateway: 'MB', transaction_date: new Date().toISOString(), content: code || 'CK', code: code || null, transfer_type: 'in', amount, reference_code: ref, result: code ? 'MATCHED' : 'UNMATCHED', ...extra });
  const rf17 = async (order, code, amount, extra = {}) => S12.insert('refunds', { code, order_id: order.id, order_code: order.code, amount, reason: 'EXCESS', status: 'FORM_SUBMITTED', is_manual: true, idempotency_key: code, deadline_at: new Date().toISOString(),
    bank_name: 'MB Bank', acc_number: '0123456789', acc_name: 'KHACH A', form_submitted_at: new Date().toISOString(), ...extra });

  await test('Rà admin: Quản lý theo Bảng 3.40 – sửa danh mục, soát vé, xem hoàn tiền và đối soát; Kế toán, CSKH xem danh mục nhưng không sửa', async () => {
    const [ql, kt, cs, bv, sv] = [await as12('quanly'), await as12('ketoan'), await as12('cskh'), await as12('banve'), await as12('soatve')];
    const me = ok12(await ql.get('me')).staff;
    for (const p of ['staff.manage', 'params.manage', 'refund.pay', 'refund.return', 'shift.reconcile', 'share.view', 'refund.send', 'refund.decide', 'refund.confirm', 'ticket.resolve', 'counter.sell']) assert.ok(me.perms.includes('-' + p), 'Quản lý còn quyền ' + p);
    for (const a of ['overview', 'dashboard', 'shift_list', 'acc_summary', 'day_list', 'unmatched_list', 'counter_refund_list', 'invoice_list', 'showcancel_list', 'event_list', 'catalog', 'audit']) ok12(await ql.get(a));
    for (const a of ['share_report', 'sale_board', 'staff_list', 'param_list', 'payout_csv']) code17(await ql.get(a), 403);
    for (const a of ['accounting_paid', 'accounting_reject', 'day_close', 'unmatched_close', 'shift_reconcile', 'shift_open', 'confirm_done', 'refund_adjust', 'ticket_reply', 'resolve_ticket', 'showcancel_call', 'invoice_issue']) code17(await ql.post({ action: a }), 403, /không có quyền/);
    // Khóa mọi tài khoản bán vé thì Quản lý bán được; mở lại thì thôi. Đang mở dở ca thì được đóng nốt ca đó
    const sellers = ['banve@beta.local', 'quay@beta.local', 'nhatky@beta.local'];
    for (const email of sellers) await S12.update('staff', { email }, { active: false });
    const others = (await S12.find('staff', { role: { in: ['SELLER', 'COUNTER'] } }, { order: null })).filter(s => s.active !== false);
    for (const s of others) await S12.update('staff', { id: s.id }, { active: false });
    const shift = ok12(await ql.post({ action: 'shift_open', cinema_id: 'beta-nha-trang', opening_cash: 0 })).shift;
    for (const email of sellers) await S12.update('staff', { email }, { active: true });
    for (const s of others) await S12.update('staff', { id: s.id }, { active: true });
    ok12(await ql.post({ action: 'shift_close', code: shift.code, counted_cash: 0, pos_total: 0 }));
    code17(await ql.get('sale_board'), 403);
    // Danh mục: Kế toán, CSKH chỉ xem; voucher chỉ CSKH thấy; bán vé và soát vé không vào
    for (const s of [kt, cs]) {
      for (const a of ['catalog', 'pricing', 'showtime_list', 'combo_list', 'dist_list']) ok12(await s.get(a));
      for (const a of ['movie_save', 'showtime_create', 'showtime_cancel', 'price_rule_save', 'voucher_save', 'combo_save', 'post_save']) code17(await s.post({ action: a }), 403);
    }
    assert.ok(ok12(await cs.get('catalog')).vouchers.length > 0); assert.strictEqual(ok12(await kt.get('catalog')).vouchers.length, 0);
    code17(await bv.get('catalog'), 403); code17(await sv.get('catalog'), 403);
  });

  await test('Rà admin: hồ sơ hoàn ghi nhiều hơn tiền khách còn được nhận thì không gửi, không chi; CSKH sửa về đúng số hoặc đóng hồ sơ', async () => {
    const [u, cs, kt] = [await regis12(71), await as12('cskh'), await as12('ketoan')], st = await show12({ room: 'Phòng 71' });
    const { code } = await buy12(u.token, st, 'A1'); await sim12(code);
    const o = await S12.one('orders', { code });
    assert.strictEqual(o.status, 'CONFIRMED');
    await tx17(code, 90000, 'FT17-THUA'); // khách chuyển dư 90.000
    await rf17(o, 'REF-17A', 180000);
    const row = ok12(await cs.get('overview')).refunds.find(r => r.code === 'REF-17A');
    assert.strictEqual(row.max_amount, 90000);
    const send = await cs.post({ action: 'send_to_accounting', refund_codes: ['REF-17A'] });
    assert.strictEqual(send.data.sent, 0, JSON.stringify(send.data)); assert.ok(/90\.000/.test(send.data.results[0].error), send.data.results[0].error);
    await S12.update('refunds', { code: 'REF-17A' }, { status: 'CS_APPROVED' });
    assert.notStrictEqual((await kt.post({ action: 'accounting_paid', refund_code: 'REF-17A', refund_ref: 'FT17' })).status, 200);
    await S12.update('refunds', { code: 'REF-17A' }, { status: 'FORM_SUBMITTED' });
    code17(await cs.post({ action: 'refund_adjust', refund_code: 'REF-17A' }), 400, /lý do/);
    assert.strictEqual(ok12(await cs.post({ action: 'refund_adjust', refund_code: 'REF-17A', note: 'Khách chỉ chuyển dư một lần' })).refund.amount, 90000);
    code17(await cs.post({ action: 'refund_adjust', refund_code: 'REF-17A', note: 'Khách chỉ chuyển dư một lần' }), 409);
    // Hồ sơ thứ hai cho cùng khoản tiền: khoản đầu đã gửi Kế toán thì không còn gì để hoàn, đóng hồ sơ
    await rf17(o, 'REF-17B', 90000);
    assert.strictEqual(ok12(await cs.post({ action: 'send_to_accounting', refund_codes: ['REF-17A'] })).sent, 1);
    assert.strictEqual((await cs.post({ action: 'send_to_accounting', refund_codes: ['REF-17B'] })).data.sent, 0);
    ok12(await cs.post({ action: 'refund_adjust', refund_code: 'REF-17B', note: 'Trùng với hồ sơ REF-17A' }));
    assert.strictEqual(await S12.one('refunds', { code: 'REF-17B' }), null);
    ok12(await kt.post({ action: 'accounting_paid', refund_code: 'REF-17A', refund_ref: 'FT17' }));
    ok12(await cs.post({ action: 'confirm_done', refund_code: 'REF-17A' }));
    // Vé vẫn còn hiệu lực: hoàn khoản dư không làm mất vé, báo cáo đối soát hết lệch
    assert.strictEqual((await S12.one('orders', { code })).status, 'CONFIRMED');
    const day = C12.vnToday(), rep = ok12(await call('admin', { token: kt.token, query: { action: 'report', from: day, to: day } }));
    assert.strictEqual(rep.rows.find(r => r.code === code).flag, '');
  });

  await test('Rà admin: báo cáo đối soát – chờ hoàn đúng số thì "CHỜ HOÀN", hồ sơ ghi thừa thì "LỆCH"; tiền không khớp hiện tới khi xử lý xong', async () => {
    const [u, cs, kt] = [await regis12(72), await as12('cskh'), await as12('ketoan')], st = await show12({ room: 'Phòng 72' }), day = C12.vnToday();
    const { code } = await buy12(u.token, st, 'A1'); await sim12(code);
    const o = await S12.one('orders', { code }), flag = async () => ok12(await call('admin', { token: kt.token, query: { action: 'report', from: day, to: day } })).rows.find(r => r.code === code);
    assert.strictEqual((await flag()).flag, '');
    await tx17(code, 90000, 'FT17-C'); assert.strictEqual((await flag()).flag, 'LỆCH');
    await rf17(o, 'REF-17C', 90000); assert.strictEqual((await flag()).flag, 'CHỜ HOÀN');
    await S12.update('refunds', { code: 'REF-17C' }, { amount: 180000 }); assert.strictEqual((await flag()).flag, 'LỆCH');
    await S12.remove('refunds', { code: 'REF-17C' });
    // Khoản không khớp từ 45 ngày trước, chưa ai xử lý
    await tx17(null, 66000, 'FT17-CU', { transaction_date: new Date(Date.now() - 45 * 864e5).toISOString() });
    await S12.insert('support_tickets', { code: 'CS-K17001', type: 'UNMATCHED_TX', priority: 'HIGH', status: 'OPEN', summary: 'Tiền vào 66.000đ không khớp đơn', context: { transaction: { reference_code: 'FT17-CU', amount: 66000 } } });
    const has = async () => ok12(await kt.get('unmatched_list')).rows.some(r => r.reference_code === 'FT17-CU');
    assert.ok(await has());
    code17(await cs.post({ action: 'resolve_ticket', ticket_code: 'CS-K17001', note: 'Đã xong việc này' }), 409);
    ok12(await kt.post({ action: 'unmatched_close', reference_code: 'FT17-CU', note: 'Đã trả lại người chuyển, UNC 17' }));
    assert.ok(!(await has()));
    // Phiếu hỗ trợ thường: phải ghi kết quả mới đóng được
    await S12.insert('support_tickets', { code: 'CS-K17002', type: 'GENERAL', status: 'OPEN', summary: 'Góp ý phòng chiếu', order_code: code, context: { category: 'FEEDBACK' } });
    code17(await cs.post({ action: 'resolve_ticket', ticket_code: 'CS-K17002' }), 400, /kết quả/i);
    ok12(await cs.post({ action: 'resolve_ticket', ticket_code: 'CS-K17002', note: 'Đã chuyển rạp khắc phục' }));
  });

  await test('Rà admin: phim ẩn, rạp tạm đóng thì web và quầy thôi bán ngay, Quản lý được báo số suất; mở lại thì bán tiếp', async () => {
    const [u, ql] = [await regis12(73), await as12('quanly')], day = C12.addDays(C12.vnToday(), 3);
    const cid = ok12(await ql.post({ action: 'cinema_save', name: 'Beta Rà Soát', city: 'Hà Nội', address: 'Số 17' })).cinema.id;
    const film = { title: 'Phim Rà Soát', age: 'P', duration_min: 90, status: 'NOW' };
    const mid = ok12(await ql.post({ action: 'movie_save', ...film })).movie.id;
    ok12(await ql.post({ action: 'showtime_create', movie_id: mid, cinema_id: cid, date: day, times: '10:00', room: 'Phòng A' }));
    const shows = async () => ok12(await call('catalog', { query: { action: 'showtimes', cinema: cid, date: day } })).showtimes;
    const st = (await shows())[0]; assert.ok(st);
    const order = (seats) => call('create-order', { method: 'POST', token: u.token, body: { showtime_id: st.id, seats } });
    const hidden = ok12(await ql.post({ action: 'movie_save', id: mid, ...film, status: 'HIDDEN' }));
    assert.ok(/1 suất/.test(hidden.warning), hidden.warning);
    assert.strictEqual((await shows()).length, 0); assert.notStrictEqual((await order('A1')).status, 200);
    code17(await ql.post({ action: 'showtime_create', movie_id: mid, cinema_id: cid, date: day, times: '15:00' }), 409, /đang ẩn/);
    ok12(await ql.post({ action: 'movie_save', id: mid, ...film }));
    const cin = { id: cid, name: 'Beta Rà Soát', city: 'Hà Nội', address: 'Số 17' };
    ok12(await ql.post({ action: 'cinema_save', ...cin, active: false }));
    assert.strictEqual((await shows()).length, 0); assert.notStrictEqual((await order('A1')).status, 200);
    code17(await ql.post({ action: 'showtime_create', movie_id: mid, cinema_id: cid, date: day, times: '15:00' }), 409, /tạm đóng/);
    const adm = ok12(await call('admin', { token: ql.token, query: { action: 'showtime_list', cinema: cid, date: day } })).showtimes[0];
    assert.deepStrictEqual([adm.active, adm.paused], [false, false]); assert.ok(adm.off_reason);
    ok12(await ql.post({ action: 'cinema_save', ...cin, active: true }));
    assert.strictEqual((await order('A1')).status, 200);
  });

  await test('Rà admin: chồng giờ theo tên phòng, giờ và ngày không có thật, trùng mã khi thêm mới, nhãn tuổi, voucher, loại vé, ngày lễ', async () => {
    const ql = await as12('quanly'), day = C12.addDays(C12.vnToday(), 40), base = { action: 'showtime_create', movie_id: 'suzume', cinema_id: 'beta-nha-trang', date: day };
    const a = ok12(await ql.post({ ...base, times: '10:00, 10:30', room: 'Phòng Chữ' }));
    assert.deepStrictEqual([a.created, a.skipped.length], [1, 1], JSON.stringify(a));
    assert.strictEqual(ok12(await ql.post({ ...base, movie_id: 'phim-ra-soat', times: '11:00', room: ' phòng  chữ ' })).created, 0, 'tên phòng khác hoa thường, dấu cách vẫn là một phòng');
    for (const bad of [{ times: '25:00' }, { times: '10:75' }, { times: '10:00', date: '2027-02-30' }]) code17(await ql.post({ ...base, room: 'Phòng Chữ', ...bad }), 400);
    const film = { action: 'movie_save', is_new: true, id: 'suzume', title: 'Ghi Đè', age: 'P', duration_min: 90, status: 'NOW' };
    code17(await ql.post(film), 409, /Đã có phim/);
    assert.notStrictEqual((await S12.one('movies', { id: 'suzume' })).title, 'Ghi Đè');
    for (const bad of [{ age: 'T15' }, { age: '' }, { duration_min: 0 }, { duration_min: 9000 }, { release_date: '2027-02-30' }]) code17(await ql.post({ ...film, id: 'phim-sai', ...bad }), 400);
    const vc = { action: 'voucher_save', code: 'RASOAT', kind: 'AMOUNT', discount: 5000, max_uses: 10, is_new: true };
    code17(await ql.post({ ...vc, max_uses: '' }), 400, /số lượt/);
    code17(await ql.post({ ...vc, starts_at: 'xxx' }), 400);
    code17(await ql.post({ ...vc, starts_at: '2027-02-02T00:00', ends_at: '2027-02-01T00:00' }), 400, /kết thúc/);
    ok12(await ql.post(vc)); code17(await ql.post(vc), 409, /Đã có voucher/); ok12(await ql.post({ ...vc, is_new: undefined, active: false }));
    code17(await ql.post({ action: 'ticket_type_save', id: 'CHILD', label: 'Trẻ em', off: 40000 }), 400, /thấp nhất/);
    code17(await ql.post({ action: 'holiday_save', date: '2027-13-45', name: 'Sai' }), 400);
  });

  await test('Rà admin: báo giá lại có email, tìm khách bằng +84, bấm gửi hai lần vẫn một email, vé in mang tên loại vé trong admin', async () => {
    const Mailer = require('../lib/mailer'), Camp = require('../lib/campaigns'), send = Mailer.send, sent = [];
    const [u, cs, ql, bv] = [await regis12(74), await as12('cskh'), await as12('quanly'), await as12('banve')];
    for (const q of ['+84912000074', '0084912000074', '0912 000 074']) assert.ok(ok12(await call('admin', { token: cs.token, query: { action: 'customer_search', q } })).customers.some(c => c.id === u.user.id), q);
    Mailer.send = async (m) => { sent.push(m); return { sent: true }; };
    try {
      await S12.insert('event_requests', { code: 'EV-17', kind: 'GROUP', status: 'NEW', contact_name: 'Khach Doan', phone: '0912000074', email: 'doan17@test.vn', guests: 30 });
      const quote = (amount) => cs.post({ action: 'event_update', code: 'EV-17', status: 'QUOTED', quote_amount: amount });
      ok12(await quote(3000000)); ok12(await quote(2500000)); ok12(await quote(2500000));
      const mails = sent.filter(m => JSON.stringify(m).includes('EV-17'));
      assert.strictEqual(mails.length, 2, 'lưu lại đúng báo giá cũ thì không gửi thêm'); assert.ok(/2\.500\.000/.test(JSON.stringify(mails[1])));
      sent.length = 0;
      const row = await S12.insert('campaigns', { subject: 'Rà soát', message: 'Chào {ten}', segment: 'ALL', status: 'SENDING', recipients: [u.user.id], cursor: 0, sent: 0, failed: 0, skipped: 0 });
      await S12.update('customers', { id: u.user.id }, { marketing_opt_in: true });
      await Promise.all([Camp.step(row.id), Camp.step(row.id)]);
      assert.strictEqual(sent.length, 1);
      const c = await S12.one('campaigns', { id: row.id }); assert.deepStrictEqual([c.status, c.sent], ['DONE', 1]);
    } finally { Mailer.send = send; }
    const old = await S12.one('ticket_types', { id: 'SENIOR' });
    ok12(await ql.post({ action: 'ticket_type_save', id: 'SENIOR', label: 'Cô chú 60+', off: old.off, note: old.note }));
    await shift14(bv);
    const st = await soon14({ room: 'Phòng 74' });
    const o = ok12(await bv.post({ action: 'sale_create', showtime_id: st.id, seats: ['A1'], ticket_types: { SENIOR: 1 }, papers_ok: true })).sale;
    assert.strictEqual(o.seats[0].type_label, 'Cô chú 60+');
    // Tắt loại vé rồi thì vé đã bán vẫn đọc đúng tên
    await S12.update('ticket_types', { id: 'SENIOR' }, { active: false });
    ok12(await bv.post({ action: 'sale_pay', code: o.code, method: 'CASH', cash_received: 200000 }));
    assert.strictEqual(ok12(await call('admin', { token: bv.token, query: { action: 'sale_reprint', code: o.code } })).sale.seats[0].type_label, 'Cô chú 60+');
    await S12.update('ticket_types', { id: 'SENIOR' }, { label: old.label, active: true });
  });

  // ===================================================================== Đợt 16 – tài khoản nhận hoàn tiền
  const bank16 = (u, body, action = 'bank_save') => call('auth', { method: 'POST', token: u.token, query: { action }, body });
  const ACC16 = { bank_name: 'MB Bank (Ngân hàng Quân Đội)', acc_number: '0987 654 321', acc_name: 'Nguyễn Văn Đức', password: 'Matkhau2026' };
  // Tiền về muộn, không truy được tài khoản nguồn (web thật: SePay không báo tài khoản người chuyển) -> hoàn thủ công ngay, không chờ 24 giờ
  const manual16 = async (u, st, seat) => {
    const o = await buy12(u.token, st, [seat]);
    ok12(await sim12(o.code, 'NO_SOURCE')); ok12(await sim12(o.code, 'SHIFT', { minutes: 11 })); ok12(await sim12(o.code, 'LATE'));
    const rf = await S12.one('refunds', { order_code: o.code });
    assert.ok(['MANUAL_REVIEW', 'FORM_SUBMITTED'].includes(rf.status) && rf.attempts <= 1, 'sang xử lý thủ công ngay, chưa báo đã hoàn: ' + rf.status);
    return o.code;
  };
  const rf16 = (code) => S12.one('refunds', { order_code: code });

  await test('Đợt 16: khách lưu, đổi, xóa tài khoản nhận hoàn – cần mật khẩu, chỉ mình khách đọc được, có trong file tải dữ liệu', async () => {
    const [u, other] = [await regis12(61), await regis12(62)], q = { action: 'bank' };
    assert.strictEqual((await call('auth', { query: q })).status, 401);
    assert.strictEqual(ok12(await call('auth', { token: u.token, query: q })).account, null);
    for (const [bad, re] of [[{ bank_name: 'Ngân hàng lạ' }, /trong danh sách/], [{ acc_number: '12345' }, /6–20/], [{ acc_number: '12345678x' }, /6–20/], [{ acc_name: '123' }, /tên chủ tài khoản/], [{ password: 'saibet123' }, /Mật khẩu không đúng/]]) {
      const r = await bank16(u, { ...ACC16, ...bad });
      assert.strictEqual(r.status, 400); assert.ok(re.test(r.data.error), r.data.error);
    }
    const s = ok12(await bank16(u, ACC16)).account;
    assert.deepStrictEqual([s.bank_name, s.acc_number, s.acc_name], [ACC16.bank_name, '0987654321', 'NGUYEN VAN DUC']);
    ok12(await bank16(u, { ...ACC16, acc_number: '111122223333' }));
    assert.strictEqual((await S12.find('customer_bank_accounts', { customer_id: u.user.id })).length, 1, 'mỗi khách một dòng');
    const mine = await call('auth', { token: u.token, query: q });
    assert.strictEqual(mine.data.account.acc_number, '111122223333'); assert.strictEqual(mine.headers['Cache-Control'], 'no-store');
    assert.strictEqual(ok12(await call('auth', { token: other.token, query: q })).account, null);
    // Hồ sơ khách trả cho trình duyệt và trang tra cứu khách của CSKH, quầy không kèm số tài khoản
    const cs = await as12('cskh'), bv = await as12('banve');
    for (const r of [await call('auth', { token: u.token, query: { action: 'me' } }), await call('admin', { token: cs.token, query: { action: 'customer_detail', id: u.user.id } }), await bv.post({ action: 'sale_member', q: 'd1261@test.vn' })]) assert.ok(!JSON.stringify(r.data).includes('111122223333'));
    assert.ok((await call('auth', { token: u.token, query: { action: 'export' } })).body.includes('111122223333'));
    // Dò mật khẩu ở đây bị khóa như ở trang đăng nhập
    for (let i = 0; i < 5; i++) await bank16(u, { ...ACC16, password: 'saibet' + i });
    assert.strictEqual((await bank16(u, ACC16)).status, 429);
    await require('../lib/throttle').reset('c:' + u.user.id);
    ok12(await bank16(u, {}, 'bank_delete'));
    assert.strictEqual(ok12(await call('auth', { token: u.token, query: q })).account, null);
    ok12(await bank16(u, ACC16));
    ok12(await call('auth', { method: 'POST', token: u.token, query: { action: 'delete' }, body: { password: 'Matkhau2026', confirm: 'XOA' } }));
    assert.strictEqual((await S12.find('customer_bank_accounts', { customer_id: u.user.id })).length, 0, 'xóa tài khoản web thì xóa luôn');
  });

  await test('Đợt 16: hoàn thủ công lấy tài khoản khách lưu – CSKH, Kế toán thấy ngay, người lạ và quầy không thấy, tiền chưa chi thì chưa báo xong', async () => {
    const [u, cs, kt, bv] = [await regis12(63), await as12('cskh'), await as12('ketoan'), await as12('banve')];
    const st = await show12({ room: 'Phòng 61' });
    ok12(await bank16(u, ACC16));
    const code = await manual16(u, st, 'A1'), rf = await rf16(code);
    assert.deepStrictEqual([rf.status, rf.bank_name, rf.acc_number, rf.acc_name, rf.receipt_url || null], ['FORM_SUBMITTED', ACC16.bank_name, '0987654321', 'NGUYEN VAN DUC', null]);
    const v = ok12(await call('order-status', { token: u.token, query: { code } }));
    assert.deepStrictEqual([v.refund.needs_form, v.refund.payout_account], [false, { bank_name: ACC16.bank_name, acc_masked: '••••••4321' }]);
    assert.ok(v.notifications.some(n => /đã lưu/.test(n.message) && /4321/.test(n.message)) && !JSON.stringify(v).includes('0987654321'));
    const pub = await call('order-status', { query: { code } });
    assert.strictEqual(pub.data.refund.payout_account, null); assert.ok(!JSON.stringify(pub.data).includes('4321'));
    assert.ok(!JSON.stringify((await call('admin', { token: bv.token, query: { action: 'order', code } })).data).includes('4321'));
    assert.strictEqual(ok12(await cs.get('overview')).refunds.find(r => r.code === rf.code).acc_number, '0987654321');
    // Đổi tài khoản khi CSKH chưa gửi: hồ sơ theo tài khoản mới. Đã sang Kế toán thì giữ nguyên
    assert.deepStrictEqual(ok12(await bank16(u, { ...ACC16, acc_number: '222233334444' })).applied, [code]);
    assert.strictEqual((await rf16(code)).acc_number, '222233334444');
    assert.strictEqual(ok12(await cs.post({ action: 'send_to_accounting', refund_codes: [rf.code] })).sent, 1);
    assert.deepStrictEqual(ok12(await bank16(u, { ...ACC16, acc_number: '555566667777' })).applied, []);
    assert.strictEqual((await rf16(code)).acc_number, '222233334444');
    ok12(await kt.post({ action: 'accounting_paid', refund_code: rf.code, refund_ref: 'FT16' }));
    assert.strictEqual((await S12.one('orders', { code })).status, 'MANUAL_REVIEW');
    ok12(await cs.post({ action: 'confirm_done', refund_code: rf.code }));
    assert.strictEqual((await S12.one('orders', { code })).status, 'REFUNDED');
  });

  await test('Đợt 16: chưa lưu thì vẫn điền biểu mẫu; lưu lúc đang chờ thì hồ sơ chạy tiếp; CSKH cần biên lai thì phải gửi biểu mẫu; hoàn tại quầy không đổi', async () => {
    const [u, cs] = [await regis12(64), await as12('cskh')], st = await show12({ room: 'Phòng 62' });
    const code = await manual16(u, st, 'A1');
    assert.strictEqual((await rf16(code)).status, 'MANUAL_REVIEW');
    assert.strictEqual(ok12(await call('order-status', { token: u.token, query: { code } })).refund.needs_form, true);
    assert.deepStrictEqual(ok12(await bank16(u, ACC16)).applied, [code]);
    const rf = await rf16(code);
    assert.strictEqual(rf.status, 'FORM_SUBMITTED');
    ok12(await cs.post({ action: 'decide', refund_code: rf.code, decision: 'NGOAI_LE', note: 'Gửi thêm ảnh biên lai' }));
    assert.deepStrictEqual(ok12(await bank16(u, { ...ACC16, acc_number: '888899990000' })).applied, []);
    assert.strictEqual((await rf16(code)).status, 'MANUAL_REVIEW');
    ok12(await call('refund', { method: 'POST', token: u.token, body: { order_code: code, ...ACC16, acc_number: '888899990000', receipt: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' } }));
    // Khoản hoàn tại quầy không nhận qua ngân hàng
    const o = await S12.one('orders', { code });
    await S12.insert('refunds', { code: 'REF-D16Q', order_id: o.id, order_code: code, amount: 1000, reason: 'HUY_SUAT', status: 'MANUAL_REVIEW', counter_method: 'CASH', idempotency_key: 'd16q', deadline_at: new Date().toISOString() });
    assert.deepStrictEqual(ok12(await bank16(u, ACC16)).applied, []);
    // Database chưa chạy migration: quy trình hoàn tiền vẫn như cũ
    const find = S12.find;
    S12.find = async (t, ...a) => { if (t === 'customer_bank_accounts') throw new Error('Could not find the table'); return find(t, ...a); };
    let c2; try { c2 = await manual16(u, st, 'A2'); } finally { S12.find = find; }
    assert.strictEqual((await rf16(c2)).status, 'MANUAL_REVIEW');
  });


  await test('Giao diện: tên phim ngắn phải là một phần của tên đầy đủ (không hiện tên khác giữa các trang)', async () => {
    const C = require('../catalog');
    assert.strictEqual(C.shortTitleOf('KHÓA CHẶT CỬA NÀO SUZUME', 'Suzume No Tojimari'), 'Khóa Chặt Cửa Nào Suzume');
    // Admin gõ tên phim bằng chữ hoa thì web vẫn hiện một cách viết; số La Mã, 3D, 4DX giữ nguyên; tên đã viết thường thì không đụng tới
    assert.strictEqual(C.titleOf('ROCKY III: BẢN CHIẾU 3D'), 'Rocky III: Bản Chiếu 3D');
    assert.strictEqual(C.titleOf('Blue Lock: The Movie'), 'Blue Lock: The Movie');
    assert.strictEqual(C.shortTitleOf('BLUE LOCK: THE MOVIE - EPISODE NAGI', 'Blue Lock: Episode Nagi'), 'Blue Lock: Episode Nagi');
    const films = (await call('catalog', { query: { action: 'movies' } })).data.movies;
    const words = (s) => s.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    assert.ok(films.length >= 5);
    for (const m of films) { const full = words(m.title); let i = 0; for (const w of words(m.shortTitle)) { i = full.indexOf(w, i) + 1; assert.ok(i, m.title + ' / ' + m.shortTitle); } }
  });

  await test('Giao diện: nhãn tuổi mỗi mức một màu; lịch sử đơn hiện cho khách không còn chữ kỹ thuật', async () => {
    const Pay = require('../pay-client');
    assert.deepStrictEqual(['P', 'K', 'T13', 'C16', 'T18', ''].map(a => Pay.ageClass(a).replace('badge badge-age-', '')), ['p', 'k', '13', '16', '18', 'p']);
    assert.strictEqual(Pay.ageBadge('T18'), '<span class="badge badge-age-18">T18</span>');
    assert.strictEqual(Pay.ageBadge(''), '');
    const notes = (await S12.find('orders', {}, { order: null, limit: 50000 })).flatMap(o => (o.history || []).map(h => h.note)).filter(Boolean);
    assert.ok(notes.length > 50);
    const bad = [...new Set(notes.map(n => Pay.historyNote(n)).filter(n => /webhook|polling|final check|scanlist|SUCCESS|\bAPI\b|đối soát 3 tầng/i.test(n)))];
    assert.deepStrictEqual(bad, []);
  });

  await test('Giao diện (Đợt B): các trang mua vé cùng một đầu trang, đúng bước; đi tới đi lui không mất ghế, loại vé, bắp nước', async () => {
    const Pay = require('../pay-client');
    const page = (n) => require('fs').readFileSync(require('path').join(__dirname, '..', n + '.html'), 'utf8');
    const now = { booking: 'Suất', seats: 'Ghế', combo: 'Bắp nước', checkout: 'Thanh toán', gateway: 'Thanh toán', verify: 'Thanh toán' };
    for (const [n, step] of Object.entries(now)) {
      const html = page(n);
      assert.ok(html.includes('id="flow-title"') && html.includes('id="flow-back"'), n + ': thiếu đầu trang rút gọn');
      assert.ok(html.includes(`<li class="now" aria-current="step"><span>${step}</span></li>`), n + ': sai bước hiện tại');
      assert.ok(!html.includes('header-main-official') && !html.includes('footer-official'), n + ': còn menu hoặc chân trang đầy đủ');
    }
    // Trang thanh toán không lặp lại cả thực đơn của bước Bắp nước, chỉ gợi ý hai món (js/checkout.js: pickMore)
    assert.ok(!page('checkout').includes('combo-grid') && page('checkout').includes('id="more-list"'), 'Trang thanh toán chỉ gợi ý món, không có cả thực đơn');
    assert.match(require('fs').readFileSync(require('path').join(__dirname, '..', 'js', 'checkout.js'), 'utf8'), /MORE = .*slice\(0, 4\)/, 'Gợi ý tối đa bốn món');
    const tk = page('ticket');
    assert.ok(tk.indexOf('id="ticket-barcode"') < tk.indexOf('id="ticket-movie-title"'), 'Mã vạch phải ở trên cùng của vé');
    assert.ok(!/Dolby Atmos|180\.000|F07/.test(tk), 'Trang vé không được chứa dữ liệu mẫu');

    const u = Pay.flowUrls({ id: 'st1', movie_key: 'suzume', cinema_id: 'beta-my-dinh', date: '2026-12-25' }, { seats: 'F6,F7', types: { F6: 'STUDENT' }, combos: { solo: 2 } });
    const q = (s) => new URLSearchParams(s.split('?')[1]);
    assert.deepStrictEqual([q(u.booking).get('movie'), q(u.booking).get('cinema'), q(u.booking).get('date')], ['suzume', 'beta-my-dinh', '2026-12-25']);
    for (const k of ['seats', 'combo', 'checkout']) {
      assert.deepStrictEqual([q(u[k]).get('showtime'), q(u[k]).get('seats'), JSON.parse(q(u[k]).get('types')), JSON.parse(q(u[k]).get('combos'))], ['st1', 'F6,F7', { F6: 'STUDENT' }, { solo: 2 }]);
    }
  });

  await test('Giao diện (Đợt C): trailer lấy từ dữ liệu phim, mỗi món bắp nước một hình riêng, ảnh thật của Quản lý được giữ', async () => {
    const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
    const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
    const C = require('../catalog'), DB = require('../lib/catalog-db');
    const withTrailer = Object.entries(C.MOVIES).find(([, m]) => m.trailer);
    assert.ok(withTrailer, 'catalog.js phải có trailer mặc định');
    assert.strictEqual(DB.publicMovie({ id: withTrailer[0], title: 'A' }).trailer, withTrailer[1].trailer);
    assert.strictEqual(DB.publicMovie({ id: withTrailer[0], title: 'A', trailer: 'https://youtu.be/abcdefghijk' }).trailer, 'https://youtu.be/abcdefghijk', 'link Quản lý nhập phải thắng');

    const combos = Object.entries(C.COMBOS), imgs = combos.map(([, c]) => c.img);
    assert.strictEqual(new Set(imgs).size, combos.length, 'hai món không được dùng chung một hình');
    for (const i of imgs) assert.ok(fs.existsSync(path.join(root, i)), 'thiếu tệp ' + i);

    // Trang chủ và trang phim không còn đọc các tệp cũ đã xóa
    for (const f of fs.readdirSync(root).filter(f => /\.(html|js)$/.test(f)).concat(fs.readdirSync(path.join(root, 'js')).map(f => 'js/' + f))) {
      const src = read(f);
      for (const m of src.matchAll(/["'(]\/?(js\/[\w.-]+\.js)/g)) assert.ok(fs.existsSync(path.join(root, m[1])), f + ' gọi tệp không có: ' + m[1]);
    }
  });

  await test('Giao diện (Đợt D): đơn chờ thanh toán không nằm chung với đơn đã hủy; hóa đơn chỉ hiện tiến trình hoàn tiền thật', async () => {
    const read = (f) => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8');
    const src = read('js/account.js');
    const body = src.slice(src.indexOf('const ST = {') >= 0 ? src.indexOf('const ST = {') : 0);
    assert.match(body, /PENDING:\s*\{ group: 'pending'/, 'đơn chờ thanh toán phải có nhóm riêng');
    assert.ok(!/PENDING:\s*\{ group: 'cancelled'/.test(body));
    const inv = read('invoice.html') + read('js/invoice.js');
    assert.ok(!/BƯỚC \d\/\d|Phòng chiếu 01/.test(inv), 'hóa đơn không được có dữ liệu mẫu');
    assert.ok(inv.includes('o.refund.steps'), 'tiến trình hoàn tiền phải lấy từ đơn');
  });

  await test('Đợt 17: phim sắp chiếu tới ngày khởi chiếu thì thành đang chiếu (khi đã có nhãn tuổi); phim mới lên đầu; SQL khớp ảnh và thực đơn', async () => {
    const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
    const C = require('../catalog'), DB = require('../lib/catalog-db'), Store = require('../lib/store');
    const today = DB.vnToday(), st = (m) => DB.publicMovie({ id: 'x', title: 'A', age: 'P', status: 'SOON', ...m }).status;
    assert.strictEqual(st({ release_date: today }), 'NOW');
    assert.strictEqual(st({ release_date: DB.addDays(today, 1) }), 'SOON');
    assert.strictEqual(st({ release_date: today, age: '' }), 'SOON', 'chưa có nhãn tuổi thì chưa mở bán như phim đang chiếu');
    assert.strictEqual(st({ release_date: today, status: 'HIDDEN' }), 'HIDDEN');

    const ids = ['t17-cu', 't17-moi', 't17-xa', 't17-gan'];
    const row = (id, status, d) => ({ id, title: id, short_title: id, age: 'P', status, release_date: DB.addDays(today, d) });
    for (const r of [row(ids[0], 'NOW', -9), row(ids[1], 'NOW', -1), row(ids[2], 'SOON', 9), row(ids[3], 'SOON', 2)]) await Store.insert('movies', r);
    const keys = (await DB.movies()).map(m => m.key), at = (k) => keys.indexOf(k);
    assert.ok(at('t17-moi') === 0 && at('t17-cu') === 1 && at('suzume') > 1 && at('t17-gan') > at('suzume') && at('t17-xa') === at('t17-gan') + 1, keys.join());
    for (const id of ids) await Store.update('movies', { id }, { status: 'HIDDEN' });

    // Tệp SQL trỏ tới ảnh có thật; món mới trùng tên, giá với catalog.js (dùng khi chạy thử)
    const sql = fs.readFileSync(path.join(root, 'migrations/2026-12-25_dot-17-phim-va-bap-nuoc-moi.sql'), 'utf8');
    for (const [f] of sql.matchAll(/images\/[\w/.-]+\.(webp|svg)/g)) assert.ok(fs.existsSync(path.join(root, f)), 'thiếu ảnh ' + f);
    for (const [, id, name, price] of sql.matchAll(/^  \('([\w-]+)', '([^']+)', (\d+),/gm)) assert.ok(C.COMBO_ALL[id] && C.COMBO_ALL[id].name === name && C.COMBO_ALL[id].price === Number(price), 'lệch món ' + id);
  });

  await test('Giao diện (Đợt E): đếm tới giờ chiếu, lọc theo buổi, ô suất chỉ có giờ và số ghế, thẻ phim một nút mua', async () => {
    const Pay = require('../pay-client');
    const at = (min) => new Date(Date.now() + min * 60000 - 500).toISOString();
    assert.strictEqual(Pay.untilText(at(-5)), '', 'đã qua giờ chiếu thì không đếm');
    assert.strictEqual(Pay.untilText(at(45)), 'Còn 45 phút nữa chiếu');
    assert.strictEqual(Pay.untilText(at(120)), 'Còn 2 giờ nữa chiếu');
    assert.strictEqual(Pay.untilText(at(135)), 'Còn 2 giờ 15 phút nữa chiếu');
    assert.strictEqual(Pay.untilText(at(5 * 1440)), 'Còn 5 ngày nữa chiếu');
    assert.deepStrictEqual(['08:00', '11:59', '12:00', '17:59', '18:00', '23:30', '00:15'].map(Pay.partOfDay), ['Sáng', 'Sáng', 'Chiều', 'Chiều', 'Tối', 'Tối', 'Tối']);
    const st = (id, standard) => ({ id, time: '09:30', seats_free: 50, prices: { standard } });
    const cell = Pay.slots([{ ...st('a', 45000), end_time: '11:30' }, st('b', 55000)]).replace(/title="[^"]*"/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    assert.strictEqual(cell, '09:30 Còn 50 ghế 09:30 Còn 50 ghế', 'ô suất chỉ ghi giờ chiếu và số ghế trống, không ghi giá');
    const card = Pay.movieCard({ key: 'x', title: 'X', age: 'P', poster: 'p.webp', trailer: 'https://youtu.be/abcdefghijk', genre: 'Hài', duration_min: 90 });
    assert.strictEqual((card.match(/class="btn/g) || []).length, 1, 'thẻ phim chỉ có một nút lớn');
    assert.ok(card.indexOf('ma-trailer') < card.indexOf('<h3'), 'nút trailer nằm trên poster');
  });

  await test('BetaBot: bộ câu thử (js/betabot-nlu.js, js/betabot-brain.js) đều hiểu đúng và gọi đúng công cụ', async () => {
    const { errs } = require('./betabot-eval').run();
    assert.deepStrictEqual(errs, []);
  });

  await test('BetaBot: lệnh có hậu quả đều thuộc loại phải hỏi khách; tham số sai bị chặn trước khi chạy', async () => {
    const D = require('../js/betabot-tools-def'), fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
    assert.deepStrictEqual(D.TOOLS.filter(t => t.risk === 'confirm').map(t => t.name).sort(), ['cancel_order', 'create_order', 'create_support_ticket', 'report_payment', 'resend_ticket']);
    for (const p of Object.values(D.PAGES)) assert.ok(fs.existsSync(path.join(root, p.file.split('#')[0])), 'thiếu trang ' + p.file);
    assert.ok(D.validate('suggest_seats', { showtime_id: 'x', count: 9 }), 'quá 8 ghế phải bị chặn');
    assert.ok(D.validate('open_page', { page: 'admin' }), 'không được mở trang nội bộ');
    assert.ok(D.validate('xoa_het', {}), 'công cụ lạ phải bị chặn');
    assert.ok(!D.validate('suggest_seats', { showtime_id: 'x', count: 2 }));
  });

  await test('BetaBot: ghế gợi ý liền nhau, không chừa ghế lẻ, tránh ghế cũ, tách nhóm khi phòng gần đầy', async () => {
    const C = require('../catalog'), { pickSeats } = require('../js/betabot-tools'), L = C.DEFAULT_LAYOUT, all = C.seatsOf(L).filter(s => s.type !== 'sweetbox').map(s => s.id);
    const two = pickSeats(L, [], { count: 2 });
    assert.strictEqual(two.seats.length, 2); assert.strictEqual(two.together, true);
    assert.strictEqual(Math.abs(Number(two.seats[0].slice(1)) - Number(two.seats[1].slice(1))), 1);
    assert.ok(!pickSeats(L, [], { count: 2, avoid: two.seats }).seats.some(s => two.seats.includes(s)));
    assert.ok(pickSeats(L, [], { count: 2, seat_type: 'vip' }).seats.every(s => C.seatType(s, L) === 'vip'));
    assert.deepStrictEqual(pickSeats(L, [], { count: 2, seat_type: 'sweetbox' }).seats.length, 1, 'hai người ngồi một ghế đôi');
    const free = ['A1', 'A2', 'C5'], split = pickSeats(L, all.filter(s => !free.includes(s)), { count: 3 });
    assert.deepStrictEqual(split.seats, free); assert.strictEqual(split.together, false);
    assert.strictEqual(pickSeats(L, all, { count: 1 }), null);
  });

  await test('BetaBot + Claude: không có khóa thì tắt; ghép kết quả lệnh đúng luật; câu trả lời bị cắt thì không chạy lệnh; có hạn mức ngày', async () => {
    const A = require('../lib/routes/agent');
    assert.strictEqual(A.provider({}), null);
    assert.strictEqual(A.provider({ ANTHROPIC_API_KEY: 'k', BETABOT_AI: 'off' }), null);
    assert.strictEqual(A.provider({ ANTHROPIC_API_KEY: 'k' }).model, 'claude-opus-5-6');
    assert.strictEqual(A.provider({ AI_GATEWAY_API_KEY: 'k' }).options.baseURL, 'https://ai-gateway.vercel.sh');
    const body = { messages: [], event: { results: [{ id: 't1', ok: false, code: 'declined', error: 'x', declined: true }], text: 'đổi ghế' }, context: { today: '2026-12-26', now: '10:00', page: {} } };
    const u = A.userTurn(body).content;
    assert.deepStrictEqual(u.map(x => x.type), ['tool_result', 'text']); assert.strictEqual(u[0].is_error, true);
    const call = { type: 'tool_use', id: 'a', name: 'create_order', input: {} };
    const r = await A.turn({}, body, async () => ({ stop_reason: 'tool_use', content: [call] }));
    assert.deepStrictEqual(r.calls, [{ id: 'a', name: 'create_order', args: {} }]); assert.strictEqual(r.append.length, 2);
    for (const stop_reason of ['max_tokens', 'refusal', 'schema_enforcement_failed']) await assert.rejects(A.turn({}, body, async () => ({ stop_reason, content: [call] })));
    await assert.rejects(A.turn({}, { ...body, messages: [{ role: 'system', content: [] }] }, async () => ({})), /không hợp lệ/);
    assert.deepStrictEqual([await A.spend('thu-han-muc', 2), await A.spend('thu-han-muc', 2), await A.spend('thu-han-muc', 2)], [true, true, false]);
    assert.strictEqual(await A.spend('thu-han-muc', 2, Date.now() + 864e5), true, 'sang ngày mới đếm lại');
  });

  await test('BetaBot + Gemini: đổi khuôn đúng luật, che thông tin riêng, phải có khách đồng ý, hết lượt thì đổi mô hình', async () => {
    const A = require('../lib/routes/agent'), G = require('../lib/gemini'), P = require('../js/betabot-privacy');
    const p = A.provider({ GEMINI_API_KEY: 'k' });
    assert.deepStrictEqual([p.kind, p.gate, p.model], ['gemini', true, 'gemini-3.8-flash']);
    assert.strictEqual(A.provider({ GEMINI_API_KEY: 'k', BETABOT_AI: 'off' }), null);
    assert.strictEqual(A.allowed(p, { headers: { 'x-vercel-ip-country': 'VN' } }), true); assert.strictEqual(A.allowed(p, { headers: { 'x-vercel-ip-country': 'DE' } }), false);
    // Che rồi trả lại
    const v = {}, raw = { text: 'Lan Anh, 0901 234 567, a.b@x.vn, đơn bc2612260001, thẻ 4111 1111 1111 1111', id: 'suzume_beta-my-dinh_2026-12-27_19:30', n: 199000, say: 'vé 1.250.000 đ' };
    const hid = P.veil(raw, v, 'Lan Anh');
    assert.ok(!/Lan Anh|0901|a\.b@|2612260001|4111/i.test(JSON.stringify(hid)), JSON.stringify(hid)); assert.deepStrictEqual([hid.id, hid.n, hid.say], [raw.id, raw.n, raw.say]);
    assert.deepStrictEqual(P.unveil({ code: 'MA_DON_1' }, v), { code: 'BC2612260001' }); assert.strictEqual(P.veil('BC2612260001', v), 'MA_DON_1', 'cùng mã phải cùng nhãn');
    assert.ok(!/0901234567/.test(P.strip('gọi 0901234567 nhé')));
    // Hai lệnh song song: chỉ lệnh đầu có chữ ký; kết quả về một khối riêng, đứng trước chữ
    const sent = [], body = { messages: [], event: { text: 'gọi 0901234567' }, context: { page: {} }, adult_ok: true }, real = global.fetch;
    const reply = (parts, finishReason = 'STOP') => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { role: 'model', parts }, finishReason }] }) });
    let next = () => reply([{ text: 'nghĩ', thought: true }, { functionCall: { id: 'f1', name: 'my_orders', args: {} }, thoughtSignature: 'S1' }, { functionCall: { id: 'f2', name: 'member_points', args: {} } }]);
    global.fetch = async (url, o) => { sent.push({ url, h: o.headers, b: JSON.parse(o.body) }); return next(url); };
    try {
      const r = await A.turn(p, body);
      assert.deepStrictEqual(r.calls.map(c => [c.id, c.name]), [['f1', 'my_orders'], ['f2', 'member_points']]); assert.strictEqual(r.text, '');
      assert.ok(!sent[0].url.includes('k=') && sent[0].h['x-goog-api-key'] === 'k'); assert.ok(!JSON.stringify(sent[0].b).includes('0901234567')); assert.strictEqual(sent[0].b.tools[0].functionDeclarations.length, 30);
      const two = { messages: r.append, event: { results: [{ id: 'f1', ok: true, data: [1] }, { id: 'f2', ok: false, error: 'x', code: 'need_login' }], text: 'tiếp' }, context: { page: {} } };
      let n = 0; next = () => (n++ ? reply([{ text: 'xong' }]) : { ok: false, status: 429, json: async () => ({ error: { status: 'RESOURCE_EXHAUSTED', message: 'hết lượt' } }) });
      const r2 = await A.turn(p, two); assert.strictEqual(r2.text, 'xong');
      const [a, b] = sent.slice(-2); assert.ok(a.url.includes('gemini-3.8-flash:') && b.url.includes('gemini-3.5-flash-lite:'), 'hết lượt phải thử mô hình dự phòng');
      const sig = (x) => x.b.contents[1].parts.map(q => q.thoughtSignature); assert.deepStrictEqual(sig(a), ['S1', undefined]); assert.deepStrictEqual(sig(b), ['skip_thought_signature_validator', undefined], 'chữ ký của mô hình khác không dùng lại được');
      assert.deepStrictEqual(a.b.contents.map(c => c.role), ['user', 'model', 'user', 'user']); assert.deepStrictEqual(a.b.contents[2].parts.map(q => [q.functionResponse.id, q.functionResponse.name, Array.isArray(q.functionResponse.response)]), [['f1', 'my_orders', false], ['f2', 'member_points', false]]);
      for (const why of ['MAX_TOKENS', 'SAFETY', 'MALFORMED_FUNCTION_CALL']) { next = () => reply([{ functionCall: { name: 'my_orders' } }], why); await assert.rejects(A.turn(p, body), undefined, why + ' mà vẫn chạy lệnh'); }
      next = () => ({ ok: true, status: 200, json: async () => ({ promptFeedback: { blockReason: 'SAFETY' } }) }); await assert.rejects(A.turn(p, body));
    } finally { global.fetch = real; }
  });

  await test('BetaBot: câu dễ không gọi AI, câu khó thì có; bộ não có sẵn không tụt điểm ở 100 tình huống khó', async () => {
    const B = require('../js/betabot-brain'), H = require('./betabot-hard'), { BASE } = require('./betabot-eval');
    for (const t of ['đặt 2 vé Mẹ Mìn tối mai ở Mỹ Đình ghế VIP giữa, thêm 1 combo couple', 'tối nay có phim gì', 'hủy đơn BC2610279854 giúp mình', 'mang nước ngoài vào được không', 'cuộn xuống', 'ở đâu cũng được', 'suất đầu tiên']) assert.ok(!B.needsAI(null, t, BASE), 'câu dễ mà gọi AI: ' + t);
    const out = await H.grade({ brain: H.rules }), bad = out.filter(x => x.why), ok = out.length - bad.length;
    assert.strictEqual(out.length, 100); assert.ok(ok >= 97, 'bộ não có sẵn chỉ đạt ' + ok + '/100: ' + bad.map(x => x.i));
    for (const [k, l, min] of [['đề kiểm tra riêng', H.NEW, 97], ['câu nói tự nhiên', H.TALK, H.TALK.length]]) { const r = await H.grade({ cases: l, brain: H.rules }), b = r.filter(x => x.why); assert.ok(r.length - b.length >= min, k + ' chỉ đạt ' + (r.length - b.length) + '/' + r.length + ': ' + b.map(x => x.i + ' ' + x.why).join('; ')); }
    const missed = bad.filter(x => !x.lines.some(l => B.needsAI(null, l, { ...BASE, loggedIn: true }))); assert.ok(missed.length <= 8, 'câu khó không chuyển cho AI: ' + missed.map(x => x.i));
  });

  for (const [ok, name] of results) console.log(ok, name);
  const failed = results.filter(r => r[0] === '✗').length;
  console.log(failed ? `\n${failed} kiểm thử LỖI` : `\nTất cả ${results.length} kiểm thử đều đạt`);
  process.exit(failed ? 1 : 0);
})();
