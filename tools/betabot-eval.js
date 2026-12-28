// tools/betabot-eval.js - Bộ câu thử của BetaBot ("đề thi" khi huấn luyện bộ não có sẵn)
// Chạy: npm run test:betabot   (npm test cũng chạy bộ này)
//   CASES : một câu -> các ý phải hiểu được (js/betabot-nlu.js)
//   TALKS : cả cuộc trò chuyện -> công cụ phải gọi và tham số (js/betabot-brain.js), công cụ được giả lập
// Gặp câu BetaBot hiểu sai ngoài thực tế: thêm vào đây trước, rồi mới sửa mã cho tới khi đạt.
const NLU = require('../js/betabot-nlu'), Brain = require('../js/betabot-brain'), Defs = require('../js/betabot-tools-def'), C = require('../catalog'), Voice = require('../js/betabot-voice');

const movies = Object.entries(C.MOVIES).filter(([k]) => !['dia-dao', 'co-dau-hao-mon'].includes(k)).map(([key, m]) => ({ key, status: 'NOW', ...m, genre: String(m.meta || '').split('·')[0].trim() }));
const CITY = { 'Beta Thanh Xuân': 'Hà Nội', 'Beta Giải Phóng': 'Hà Nội', 'Beta Mỹ Đình': 'Hà Nội', 'Beta Trần Quang Khải': 'TP.HCM', 'Beta Quang Trung': 'TP.HCM', 'Beta Ung Văn Khiêm': 'TP.HCM', 'Beta Thái Nguyên': 'Thái Nguyên', 'Beta Bắc Giang': 'Bắc Giang', 'Beta Nha Trang': 'Nha Trang' };
const cinemas = C.CINEMAS.map(name => ({ id: NLU.plainOf(name).replace(/ /g, '-'), name, city: CITY[name] }));
// Thứ Bảy 26/12/2026, 16:00
const BASE = { movies, cinemas, combos: C.COMBOS, today: '2026-12-26', nowMin: 960, lang: 'vi', loggedIn: false, name: '', cinema: '', page: {} };
const MD = 'beta-my-dinh', TX = 'beta-thanh-xuan', GP = 'beta-giai-phong';

const CASES = [
  // Đặt vé, đủ ý trong một câu
  ['đặt 2 vé Mẹ Mìn tối mai ở Mỹ Đình ghế VIP giữa, thêm 1 combo couple', { intent: 'book', movie: 'me-min', cinema: MD, date: '2026-12-27', from: '18:00', count: 2, seatType: 'vip', position: 'middle', combos: { couple: 1 } }],
  ['dat 2 ve me min toi mai o my dinh', { intent: 'book', movie: 'me-min', cinema: MD, date: '2026-12-27', from: '18:00', count: 2 }],
  ['cho minh 3 ve blue lock 19h30 thu 7 thanh xuan', { movie: 'blue-lock', cinema: TX, date: '2026-12-26', near: '19:30', count: 3 }],
  ['book giúp mình hai vé suzume chủ nhật tầm 8h tối', { movie: 'suzume', date: '2026-12-27', near: '20:00', count: 2 }],
  ['tôi muốn đi xem út lan với vợ tối nay', { intent: 'book', movie: 'ut-lan-2', date: '2026-12-26', from: '18:00', count: 2 }],
  ['mua vé quỷ ăn tạng 4 cho 4 người', { intent: 'book', movie: 'quy-an-tang-4', count: 4 }],
  ['đặt vé linh giới đại chiến ngày 30/12 lúc 21h15', { movie: 'linh-gioi-dai-chien', date: '2026-12-30', near: '21:15' }],
  ['dat ve ca voi ngay 2/1', { movie: 'ca-voi-nuot-chung', date: '2027-01-02' }],
  ['1 vé trại buôn người sáng mai', { movie: 'trai-buon-nguoi', date: '2026-12-27', from: '05:00', count: 1 }],
  ['mình đi một mình thôi, phim án mạng karaoke', { movie: 'an-mang-karaoke', count: 1 }],
  ['2 người lớn 1 trẻ em xem shaun', { movie: 'shaun-the-sheep', count: 3 }],
  ['đặt 2 vé mẹ mìn mai 19h30 mỹ đình, đổi ý lấy 3 vé', { movie: 'me-min', cinema: MD, date: '2026-12-27', near: '19:30', count: 3 }],
  ['12h đêm nay còn suất nào không', { date: '2026-12-26', near: '23:59' }], ['12h trưa mai có suất nào', { date: '2026-12-27', near: '12:00' }],
  ['mình chuyển tiền rồi mà đơn vẫn chờ', { intent: 'paid_no_ticket' }],
  ['bluelock chieu nay', { movie: 'blue-lock', date: '2026-12-26', from: '12:00' }],
  ['suzumee', { movie: 'suzume' }],
  ['xem phim cho cặp đôi tối thứ 6', { count: 2, date: '2027-01-01', from: '18:00' }],
  ['chon giup 2 ghe', { count: 2, auto: true }],
  // Giờ, ngày
  ['suất nào sau 7h tối', { intent: 'showtimes', from: '19:00' }],
  ['từ 7h đến 9h tối', { from: '19:00', to: '21:00' }],
  ['tầm 7-9h tối t7', { from: '19:00', to: '21:00', date: '2026-12-26' }], ['trước 10h sáng mai', { to: '10:00', date: '2026-12-27' }],
  ['8 rưỡi tối nay', { date: '2026-12-26', near: '20:30' }],
  ['8 giờ rưỡi tối nay', { near: '20:30', date: '2026-12-26' }],
  ['9h', { near: '21:00' }], ['7h', { near: '19:00' }], ['22:45', { near: '22:45' }], ['19g30', { near: '19:30' }],
  ['cuối tuần này có gì xem', { date: '2026-12-26', days: 2 }],
  ['thứ ba tuần sau', { date: '2026-12-29' }],
  ['thứ tư', { date: '2026-12-30' }],
  ['mốt', { date: '2026-12-28' }],
  ['ngày kia chiếu mấy giờ', { intent: 'showtimes', date: '2026-12-28' }],
  ['khuya nay còn suất không', { date: '2026-12-26', from: '21:30' }],
  // Câu có chữ dễ nhầm: không được nhận sai
  ['tôi muốn hỏi chút', { movie: '', date: '', from: '' }],
  ['cả với tôi đi xem suzume', { movie: 'suzume' }],
  ['hai người', { count: 2, movie: '' }],
  ['giá vé sinh viên bao nhiêu', { intent: 'price', movie: '' }],
  ['cho mình 3 ghế hàng cuối', { count: 3, position: 'back', genre: '' }],
  ['phim T18 là phim gì', { seats: '', count: '' }],
  ['mẹ mình muốn xem phim', { movie: '' }],
  ['phim mới về có gì hay', { intent: 'movies', movie: '' }],
  ['thứ 7 này', { date: '2026-12-26', count: '' }],
  ['suất thứ 2', { ordinal: 2, date: '' }], ['cái đầu tiên', { ordinal: 1 }], ['suất cuối', { ordinal: -1 }], ['số 3', { ordinal: 3 }],
  // Rạp, thành phố
  ['rạp nào ở sài gòn', { intent: 'cinemas', city: 'TP.HCM' }], ['co rap nao o hn khong', { intent: 'cinemas', city: 'Hà Nội' }],
  ['lịch chiếu ung văn khiêm ngày mai', { intent: 'showtimes', cinema: 'beta-ung-van-khiem', date: '2026-12-27' }],
  ['thái nguyên', { cinema: 'beta-thai-nguyen' }],
  // Phim
  ['có phim kinh dị nào không', { intent: 'movies', genre: 'kinh di' }], ['phim hài', { genre: 'hai' }], ['phim nào cho bé 7 tuổi', { intent: 'movies', age: 7 }],
  ['tối nay có phim gì hay ở Hà Nội', { intent: 'movies', date: '2026-12-26', city: 'Hà Nội' }], ['đang chiếu phim gì', { intent: 'movies' }],
  ['phim cá voi đạo diễn là ai', { intent: 'movie_info', movie: 'ca-voi-nuot-chung' }], ['nội dung phim mẹ mìn', { intent: 'movie_info', movie: 'me-min' }], ['trailer suzume', { intent: 'trailer', movie: 'suzume' }],
  // Ghế
  ['E5, E6', { seats: ['E5', 'E6'] }], ['lấy H1-H2', { seats: ['H1-H2'] }], ['f7 f8 nhé', { seats: ['F7', 'F8'] }], ['đổi sang ghế đôi', { seatType: 'sweetbox' }], ['gần lối đi', { position: 'aisle' }],
  // Bắp nước
  ['2 bắp phô mai với 2 coca', { combos: { 'corn-cheese': 2, 'drink-soda': 2 } }], ['combo gia đình', { combos: { family: 1 } }], ['không cần bắp nước', { noCombo: true }], ['có bán bắp nước không', { intent: 'combos' }], ['1 combo solo snack', { combos: { 'solo-snack': 1 } }],
  ['xem các món', { intent: 'combos' }],
  // Hỏi thêm về phim, rạp, định dạng (vòng huấn luyện 2)
  ['mẹ mìn có đáng xem không', { intent: 'movie_info', movie: 'me-min' }], ['phim đó dài bao lâu', { intent: 'movie_info', thisMovie: true }], ['rạp có phòng imax không', { format: 'IMAX' }], ['suất lồng tiếng', { format: 'lồng tiếng' }],
  ['bắp ngọt 1 thôi, nước 2', { combos: { 'corn-sweet': 1, 'drink-soda': 2 }, noCombo: false }], ['phim hài tầm chiều mai, thêm 2 combo couple', { from: '12:00', combos: { couple: 2 } }], ['thôi khỏi bắp nước', { noCombo: true }],
  ['ở đâu cũng được', { anyPlace: true }], ['địa chỉ mỹ đình', { intent: 'cinemas', cinema: 'beta-my-dinh' }], ['đổi vé sang ngày khác', { from: '', time: '' }], ['suất sáng mai', { from: '05:00', date: '2026-12-27' }], ['em để quên đồ ở rạp', { intent: 'support' }], ['vé đôi suzume', { count: 2 }],
  // Đơn, tiền
  ['hủy đơn BC2610279854 giúp mình', { intent: 'cancel', code: 'BC2610279854' }], ['huy ve gium minh', { intent: 'cancel' }], ['mình muốn trả vé', { intent: 'cancel' }],
  ['hủy vé có được hoàn tiền không', { intent: 'cancel_info' }], ['chính sách hủy vé', { intent: 'cancel_info' }],
  ['mình chuyển khoản rồi mà chưa có vé', { intent: 'paid_no_ticket' }], ['ck roi ma ko thay ve', { intent: 'paid_no_ticket' }], ['bị trừ tiền mà không nhận được vé', { intent: 'paid_no_ticket' }], ['da thanh toan nhung chua nhan ve', { intent: 'paid_no_ticket' }],
  ['bao giờ nhận được tiền hoàn', { intent: 'refund_status' }], ['hoàn tiền của mình tới đâu rồi', { intent: 'refund_status' }],
  ['xem đơn của tôi', { intent: 'orders' }], ['lịch sử mua vé', { intent: 'orders' }], ['mở vé của mình', { intent: 'orders' }], ['kiểm tra đơn hàng', { intent: 'order_status' }],
  ['gửi lại vé qua email', { intent: 'resend' }], ['chưa nhận được mail vé', { intent: 'resend' }],
  ['mình có bao nhiêu điểm', { intent: 'points' }], ['làm sao lên hạng vip', { intent: 'points', seatType: '' }],
  ['cho gặp nhân viên', { intent: 'support' }], ['nhân viên rạp thái độ quá', { intent: 'support' }], ['khiếu nại', { intent: 'support' }],
  ['có khuyến mãi gì không', { intent: 'offers' }], ['mã BETAVIP dùng được không', { voucher: 'BETAVIP' }], ['mã giảm giá', { intent: 'voucher', voucher: '' }],
  // Điều khiển trang
  ['mở trang bắp nước', { page: 'open:snacks' }], ['vào tài khoản', { page: 'open:account' }], ['chuyển sang trang giá vé', { page: 'open:prices' }], ['về trang chủ', { page: 'open:home' }], ['đăng nhập', { page: 'open:login' }],
  ['bấm nút Trailer', { page: 'click:Trailer' }], ['click vào Thuê rạp', { page: 'click:Thuê rạp' }], ['điền 0901234567 vào ô số điện thoại', { page: 'fill:số điện thoại=0901234567' }],
  ['cuộn xuống', { page: 'scroll:down' }], ['lên đầu trang', { page: 'scroll:top' }], ['trang này có gì', { page: 'read' }], ['quay lại', { page: 'back' }], ['đổi sang tiếng Anh', { page: 'lang:en' }],
  // Trả lời ngắn
  ['ok', { yes: true }], ['đồng ý', { yes: true }], ['chốt luôn', { yes: true }], ['không', { no: true }], ['thôi khỏi', { no: true }], ['thôi không đặt nữa', { quit: true }], ['sao cũng được', { auto: true }], ['rẻ nhất', { cheap: true }],
  ['chào bạn', { intent: 'human_smalltalk' }], ['cảm ơn nha', { intent: 'thanks' }], ['bạn làm được gì', { intent: 'help' }],
  // Tiếng Anh
  ['book 2 tickets for blue lock tomorrow night in Hanoi', { intent: 'book', movie: 'blue-lock', city: 'Hà Nội', date: '2026-12-27', from: '18:00', count: 2 }],
  ['any showtimes after 7pm?', { intent: 'showtimes', from: '19:00' }], ['cancel my ticket', { intent: 'cancel' }], ['I paid but have no ticket', { intent: 'paid_no_ticket' }], ['how much is a ticket', { intent: 'price' }], ['the first one', { ordinal: 1 }], ['I want to see an anime with my girlfriend on Sunday evening', { date: '2026-12-27', from: '18:00', count: 2 }], ['kids movie in Ho Chi Minh city, 2 adults 1 child', { count: 3, city: 'TP.HCM' }], ['where is thanh xuan cinema', { intent: 'cinemas', cinema: 'beta-thanh-xuan' }], ['what is suzume about', { intent: 'movie_info', movie: 'suzume' }], ['which movie do you recommend', { intent: 'movies' }], ['where is my refund', { intent: 'refund_status' }], ['can I get a refund?', { intent: 'cancel_info' }], ['pick one for me', { auto: true }]
];

// ---- Câu nói qua micro: đúng chữ bộ nghe tiếng Việt hay trả về ----
const SPOKEN = [
  ['cho tôi hai vé su du mê tối mai ở mỹ đình', { movie: 'suzume', count: 2, cinema: 'beta-my-dinh', date: '2026-12-27' }], ['đặt ba vé blue lốc bảy giờ rưỡi tối mai', { movie: 'blue-lock', count: 3, near: '19:30' }],
  ['suất mười chín giờ ba mươi', { near: '19:30' }], ['suất hai mốt giờ mười lăm', { near: '21:15' }], ['suất chín rưỡi sáng', { near: '09:30' }], ['tám giờ kém mười lăm tối nay', { near: '19:45' }], ['hai mươi mốt giờ', { near: '21:00' }],
  ['ghế e bốn e năm', { seats: ['E4', 'E5'] }], ['ghế ê bốn và ê năm', { seats: ['E4', 'E5'] }], ['đổi sang ghế víp', { seatType: 'vip' }], ['lấy combo cúp bồ', { combos: { couple: 1 } }], ['ngày hai mươi tám tháng mười hai', { date: '2026-12-28' }],
  ['cho mình bốn người đi xem mẹ mìn chủ nhật này ở thanh xuân', { movie: 'me-min', count: 4, date: '2026-12-27' }], ['mai mốt rảnh thì xem', { near: '' }], ['suất thứ hai', { ordinal: 2 }], ['two tickets for blue lock tomorrow', { movie: 'blue-lock', count: 2 }],
  // Nói vấp, tự sửa giữa chừng
  ['ờ cho mình ừm hai vé suzume', { movie: 'suzume', count: 2 }], ['bê ta bót ơi đặt hai vé suzume tối mai', { movie: 'suzume', count: 2, date: '2026-12-27' }], ['hai vé suzume à nhầm ba vé', { movie: 'suzume', count: 3 }], ['đặt hai vé suzume tối mai ở mỹ đình à không blue lốc', { movie: 'blue-lock', count: 2, cinema: 'beta-my-dinh', date: '2026-12-27' }],
  ['hai vé tối nay à nhầm tối mai', { count: 2, date: '2026-12-27' }], ['bảy giờ tối mai à nhầm tám giờ', { near: '20:00', date: '2026-12-27' }], ['ghế e bốn e năm à nhầm ghế d bốn d năm', { seats: ['D4', 'D5'] }], ['hai vé suzume ở mỹ đình nói nhầm ở thanh xuân', { movie: 'suzume', count: 2, cinema: 'beta-thanh-xuan' }]
];
const UNFIXED = ['mình đặt nhầm suất rồi', 'chuyển khoản nhầm tiền thì sao', 'không phải phim này'];   // không phải câu tự sửa: giữ nguyên
// Lọc tiếng vọng khi khách nói chen: [micro nghe thấy, câu BetaBot đang đọc, phần giữ lại]
const ECHO = [
  ['mình tìm được ba suất', 'Mình tìm được ba suất chiếu tối mai, bạn chọn suất nào?', ''], ['bạn chọn xuất nào', 'Mình tìm được ba suất chiếu tối mai, bạn chọn suất nào?', ''], ['dừng lại', 'Mình tìm được ba suất chiếu tối mai', 'dừng lại'],
  ['đổi sang ngày kia đi', 'Mình tìm được ba suất chiếu tối mai', 'đổi sang ngày kia đi'], ['mình tìm được ba suất đổi sang phim khác', 'Mình tìm được ba suất chiếu tối mai', 'đổi sang phim khác']
];

function check([text, want]) {
  const p = NLU.parse(text, BASE), bad = [];
  const g = { intent: p.intents, movie: p.movie && p.movie.key, cinema: p.cinema && p.cinema.id, from: p.time && p.time.from, to: p.time && p.time.to, near: p.time && p.time.near, page: p.page && (p.page.cmd === 'fill' ? 'fill:' + p.page.label + '=' + p.page.value : [p.page.cmd, p.page.page || p.page.label || p.page.to || p.page.lang].filter(Boolean).join(':')) };
  for (const [k, v] of Object.entries(want)) {
    const got = k in g ? g[k] : p[k];
    const same = k === 'intent' ? got[0] === v : v === '' ? !got : JSON.stringify(got) === JSON.stringify(v);
    if (!same) bad.push(k + ' = ' + JSON.stringify(got) + ', cần ' + JSON.stringify(v));
  }
  return bad.length ? '"' + text + '": ' + bad.join('; ') : '';
}

// ---- Trò chuyện nhiều lượt với công cụ giả lập ----
const TIMES = ['12:15', '17:00', '19:30', '21:15', '22:45'];
const show = (movie, cinema, date, time) => ({ id: [movie, cinema, date, time].join('_'), movie_key: movie, movie: (movies.find(m => m.key === movie) || {}).shortTitle, age: '', cinema_id: cinema, cinema: (cinemas.find(c => c.id === cinema) || {}).name, date, date_label: date, time, format: '2D', room: 'Phòng 01', seats_free: 70, price: { standard: 55000, vip: 60000, sweetbox: 120000 } });
function fakeTool(name, a, w) {
  const bad = Defs.validate(name, a);
  if (bad) return { ok: false, code: 'bad_args', error: bad };
  if (w.fail && w.fail[name]) { const f = w.fail[name]; if (!f.keep) delete w.fail[name]; return { ok: false, ...f }; }
  if (name === 'find_showtimes') {
    const ms = a.movie_key ? [a.movie_key] : ['suzume', 'me-min', 'blue-lock'], cs = cinemas.filter(c => (!a.cinema_id || c.id === a.cinema_id) && (!a.city || c.city === a.city)).slice(0, 3);
    let l = ms.flatMap(m => cs.flatMap(c => TIMES.map(t => show(m, c.id, a.date, t)))).filter(s => (!a.from_time || s.time >= a.from_time) && (!a.to_time || s.time <= a.to_time) && (a.date !== BASE.today || s.time > '16:00'));
    const min = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    if (a.near_time) l = l.sort((x, y) => Math.abs(min(x.time) - min(a.near_time)) - Math.abs(min(y.time) - min(a.near_time)));
    return { ok: true, data: { total: l.length, date: a.date, showtimes: l.slice(0, 12), alternatives: [] } };
  }
  const st = () => { const [m, c, d, t] = a.showtime_id.split('_'); return show(m, c, d, t); };
  if (name === 'suggest_seats') { const p = require('../js/betabot-tools').pickSeats(C.DEFAULT_LAYOUT, [], a); return { ok: true, data: { showtime: st(), seats: p.seats, together: p.together, note: '', seat_total: 1000 } }; }
  if (name === 'open_booking') return { ok: true, data: { step: a.step, showtime: st(), seats: a.seats || [] } };
  if (name === 'create_order') return { ok: true, data: { code: 'BC2612260001', total: 199000, seats: a.seats, hold_minutes: 10 } };
  const order = { code: a.code || 'BC2612260001', status: 'CONFIRMED', status_label: 'Đã xuất vé', movie: 'Khóa Chặt Cửa Nào Suzume', cinema: 'Beta Mỹ Đình', show: '19:30', seats: 'E4', total: 55000, has_ticket: true, cancel_until: '2999-01-01T00:00:00Z', refunds: [] };
  if (name === 'my_orders') return { ok: true, data: { count: 1, orders: [order] } };
  if (name === 'order_status') return { ok: true, data: order };
  if (name === 'cancel_order') return { ok: true, data: { ...order, status: 'REFUND_REQUESTED', refunds: [{ amount: 55000 }] } };
  if (name === 'report_payment') return { ok: true, data: { message: 'Đang xác minh', ticket_code: 'CS-1', order } };
  if (name === 'create_support_ticket') return { ok: true, data: { ticket_code: 'CS-2' } };
  if (name === 'movie_detail') return { ok: true, data: movies.find(m => m.key === a.movie_key) };
  if (name === 'list_offers') return { ok: true, data: { posts: [] } };
  if (name === 'ticket_prices') return { ok: true, data: { rules: [], ticket_types: {} } };
  return { ok: true, data: { code: 'BETAVIP', email: 'a@b.c', tickets: [], tier: '', balance: 0, message: 'ok' } };
}
function talk(lines, opt = {}) {
  const ctx = { ...BASE, page: {}, ...(opt.ctx || {}) }, w = { fail: opt.fail || {} }, log = [];
  let mem = null, last = null;
  for (const line of lines) {
    let ev = line === '#login' ? { type: 'login' } : { type: 'user', text: line };
    if (line === '#login') ctx.loggedIn = true;
    for (let i = 0; ; i++) {
      if (i > 8) throw new Error('lặp quá nhiều bước ở "' + line + '"');
      last = Brain.step(mem, ev, ctx); mem = last.mem;
      if (/undefined|NaN|\[object/.test(last.say)) throw new Error('câu trả lời lỗi: ' + last.say);
      if (!last.calls.length) break;
      const results = [];
      for (const c of last.calls) { const r = fakeTool(c.name, c.args, w); log.push({ line, ...c, ...r }); if (r.code === 'bad_args') throw new Error(c.name + ' sai tham số: ' + r.error); results.push({ name: c.name, args: c.args, ...r }); if (!r.ok) break; }
      ev = { type: 'results', results };
    }
    if (!last.say && !last.cards.length && !/^(cuộn|quay|đăng nhập)/.test(line)) throw new Error('không trả lời câu "' + line + '"');
  }
  return { log, mem, last, calls: log.map(x => x.name) };
}
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ' nhận ' + JSON.stringify(a) + ', cần ' + JSON.stringify(b)); };
const lastCall = (t, n) => { const c = t.log.filter(x => x.name === n).pop(); if (!c) throw new Error('chưa gọi ' + n); return c.args; };

const TALKS = [
  ['Đặt vé từng bước tới lúc tạo đơn', () => {
    const t = talk(['đặt vé', 'suzume', 'mỹ đình', '19h30', '2 người', 'có', '#login']);
    eq(t.calls, ['find_showtimes', 'suggest_seats', 'open_booking', 'open_booking', 'create_order']);
    const a = lastCall(t, 'create_order'); eq(a.seats.length, 2); eq(a.combos, { couple: 1 }); eq(t.mem.frame, null, 'đặt xong phải kết thúc');
  }],
  ['Một câu đủ ý: chạy thẳng tới bước đăng nhập', () => {
    const t = talk(['đặt 2 vé Mẹ Mìn 19h30 tối mai ở Mỹ Đình ghế VIP, thêm 1 combo couple']);
    eq(lastCall(t, 'suggest_seats').seat_type, 'vip'); eq(lastCall(t, 'open_booking').seats, ['F4', 'F5']); eq(t.mem.ask, 'login');
  }],
  ['Đã đăng nhập thì tới thẳng thẻ đặt đơn', () => { const t = talk(['đặt 2 vé Mẹ Mìn 19h30 tối mai ở Mỹ Đình không cần bắp nước'], { ctx: { loggedIn: true } }); eq(t.calls.slice(-1), ['create_order']); eq(lastCall(t, 'create_order').combos, {}); }],
  ['Không hỏi lại rạp đã nhớ', () => { const t = talk(['đặt vé suzume tối nay'], { ctx: { cinema: TX } }); eq(lastCall(t, 'find_showtimes').cinema_id, TX); }],
  ['Đổi ý giữa chừng: đổi ghế, đổi số người, đổi suất, đổi rạp', () => {
    const t = talk(['2 vé suzume tối nay mỹ đình', 'suất đầu', 'đổi ghế khác', '3 người', 'không cần bắp', 'đổi suất', '21h15', 'đổi rạp', 'giải phóng']);
    eq(lastCall(t, 'find_showtimes').cinema_id, GP); eq(lastCall(t, 'suggest_seats').count, 3);
    const swap = t.log.filter(x => x.line === 'đổi ghế khác')[0].args; eq(swap.avoid.length, 2, 'phải tránh ghế cũ');
  }],
  ['Khách tự chọn ghế', () => { const t = talk(['suzume 19h30 mỹ đình', 'cho mình E5 E6']); eq(lastCall(t, 'open_booking').seats, ['E5', 'E6']); eq(t.mem.frame.count, 2); }],
  ['Ghế vừa mất: tự tìm ghế khác', () => { const t = talk(['suzume 19h30 mỹ đình 2 vé', 'không'], { ctx: { loggedIn: true }, fail: { create_order: { code: 'conflict', error: 'Ghế E4 vừa có người giữ' } } }); eq(t.calls.filter(x => x === 'suggest_seats').length, 2); eq(t.calls.pop(), 'create_order'); }],
  ['Khách không xác nhận đơn: không đặt, còn sửa được', () => { const t = talk(['suzume 19h30 mỹ đình 2 vé', 'không'], { ctx: { loggedIn: true }, fail: { create_order: { code: 'declined', declined: true, error: 'x' } } }); eq(t.mem.ask, 'review'); if (!t.mem.frame) throw new Error('mất phần đang đặt'); }],
  ['Hỏi chen ngang rồi đặt tiếp', () => { const t = talk(['suzume 19h30 mỹ đình 2 vé', 'giá vé sinh viên bao nhiêu', 'mang nước ngoài vào được không', 'đặt vé tiếp', 'không cần']); eq(t.mem.ask, 'login'); eq(t.mem.frame.seats.length, 2); }],
  ['Phim theo thể loại rồi chọn', () => { const t = talk(['có phim kinh dị nào không', 'cái thứ 2', 'hà nội', 'mai']); eq(lastCall(t, 'find_showtimes'), { date: '2026-12-27', days: 1, movie_key: 'me-min', city: 'Hà Nội' }); }],
  ['Hỏi lịch chiếu không tự chọn suất thay khách', () => { const t = talk(['lịch chiếu suzume tối nay ở mỹ đình']); eq(t.calls, ['find_showtimes']); eq(t.mem.ask, 'show'); }],
  ['Thêm số người khi đang chọn suất, không tìm lại', () => { const t = talk(['suzume tối nay ở mỹ đình', '4 đứa', 'rẻ nhất']); eq(t.calls.filter(x => x === 'find_showtimes').length, 1); eq(lastCall(t, 'suggest_seats').count, 4); }],
  ['Quá 8 người thì chỉ sang vé nhóm', () => { const t = talk(['12 vé suzume', 'ok']); eq(t.log[0].args, { page: 'rent' }); }],
  ['Đang xem trang phim: "đặt 2 vé" là phim đó', () => { const t = talk(['đặt 2 vé tối nay ở mỹ đình'], { ctx: { page: { movie: 'ut-lan-2' } } }); eq(lastCall(t, 'find_showtimes').movie_key, 'ut-lan-2'); }],
  ['Đang ở sơ đồ ghế: chọn ghế cho suất đang mở', () => { const t = talk(['chọn giúp 2 ghế đẹp'], { ctx: { page: { showtime: ['suzume', MD, '2026-12-27', '19:30'].join('_') } } }); eq(t.calls.slice(0, 2), ['suggest_seats', 'open_booking']); }],
  ['Hủy vé: tìm đơn rồi gọi hủy (thẻ xác nhận do trang hiện)', () => { const t = talk(['hủy vé giúp mình'], { ctx: { loggedIn: true } }); eq(t.calls, ['my_orders', 'cancel_order']); }],
  ['Hủy khi chưa đăng nhập: đăng nhập xong làm tiếp', () => { const t = talk(['hủy đơn BC2612260001', '#login'], { fail: { cancel_order: { code: 'need_login', error: 'x' } } }); eq(t.calls, ['cancel_order', 'cancel_order']); }],
  ['Chuyển tiền chưa có vé: hỏi mã đơn rồi tra', () => { const t = talk(['ck rồi mà chưa thấy vé', 'BC2612260001']); eq(t.calls, ['report_payment']); eq(t.log[0].args, { code: 'BC2612260001' }); }],
  ['Khiếu nại: hỏi nội dung, thiếu số điện thoại thì hỏi thêm', () => { const t = talk(['khiếu nại', 'phòng 2 âm thanh bị rè cả buổi', '0901 234 567'], { fail: { create_support_ticket: { code: 'need_phone_number', error: 'x' } } }); eq(lastCall(t, 'create_support_ticket').phone, '0901234567'); eq(lastCall(t, 'create_support_ticket').description, 'phòng 2 âm thanh bị rè cả buổi'); }],
  ['Mã giảm giá đi cùng đơn', () => { const t = talk(['mã BETAVIP', 'đặt 2 vé suzume 19h30 mỹ đình không bắp nước'], { ctx: { loggedIn: true } }); eq(lastCall(t, 'create_order').voucher, 'BETAVIP'); }],
  ['Hỏi giá không biến thành đặt vé; hỏi rạp chiếu gì thì ra lịch', () => { eq(talk(['bao nhiêu tiền 1 vé cuối tuần']).calls, ['ticket_prices']); const t = talk(['rạp giải phóng tối mai chiếu gì']); eq(t.log[0].args.cinema_id, GP); eq(t.log[0].args.date, '2026-12-27'); }],
  ['"Ở đâu cũng được": tìm mọi rạp', () => { const t = talk(['2 vé suzume tối nay', 'ở đâu cũng được']); eq(lastCall(t, 'find_showtimes'), { date: '2026-12-26', days: 1, movie_key: 'suzume', from_time: '18:00', to_time: '23:59', min_seats: 2 }); }],
  ['Đang chọn suất mà nói loại ghế: nhớ, không tìm lại', () => { const t = talk(['suzume tối nay ở mỹ đình', 'ghế vip', 'suất đầu', '2']); eq(t.calls.filter(x => x === 'find_showtimes').length, 1); eq(lastCall(t, 'suggest_seats').seat_type, 'vip'); }],
  ['Thêm món khi đã chọn ghế', () => { const t = talk(['suzume 19h30 mỹ đình 2 vé', 'thêm 1 combo couple'], { ctx: { loggedIn: true } }); eq(lastCall(t, 'create_order').combos, { couple: 1 }); }],
  ['Thêm, bớt người', () => { const t = talk(['suzume 19h30 mỹ đình 3 vé', 'bớt 1 người', 'thêm 2 người']); eq(t.log.filter(x => x.name === 'suggest_seats').map(x => x.args.count), [3, 2, 4]); }],
  ['Đặt như lần trước', () => { const t = talk(['đặt như lần trước'], { ctx: { loggedIn: true, cinema: TX } }); eq(t.calls, ['my_orders', 'find_showtimes']); eq(lastCall(t, 'find_showtimes').movie_key, 'suzume'); eq(t.mem.frame.count, 1); }],
  ['Chỉ mua bắp nước', () => { eq(talk(['mua 1 combo solo thôi không mua vé']).log[0].args, { page: 'snacks' }); }],
  ['Hỏi về phim chưa nói tên: hỏi tên rồi trả lời, không nhảy sang đặt vé', () => { eq(talk(['bộ phim này dành cho mấy tuổi', 'suzume']).calls, ['movie_detail']); }],
  ['Vừa chọn suất vừa nói số vé', () => { const t = talk(['blue lock ngày mai ở mỹ đình', '2 vé cho suất cuối, không bắp nước']); eq(lastCall(t, 'suggest_seats').count, 2); eq(t.mem.frame.combos, {}); }],
  ['Đang hỏi bắp nước mà đổi ngày: đổi ngày, không hiểu là không cần bắp nước', () => { const t = talk(['suzume 19h30 mỹ đình 2 vé', 'thôi đổi sang mai đi']); eq(lastCall(t, 'find_showtimes').date, '2026-12-27'); eq(!!t.mem.frame.comboDone, false); }],
  ['Kêu đắt: đưa suất rẻ nhất trong danh sách, không tìm lại', () => { const t = talk(['suzume tối nay ở mỹ đình', 'sao đắt thế']); eq(t.calls, ['find_showtimes']); }],
  ['Chê vé đắt khi chưa đặt: xem bảng giá', () => { eq(talk(['vé đắt quá']).calls, ['ticket_prices']); }],
  ['Chuyển thiếu, chuyển thừa, tặng vé: trả lời theo chính sách, không gọi công cụ', () => { const t = talk(['chuyển khoản thiếu tiền thì sao', 'chuyển thừa thì sao', 'tặng vé cho bạn được không']); eq(t.calls, []); eq(t.mem.misses, 0); }],
  ['Phim cho bé rồi đặt luôn', () => { const t = talk(['con mình 10 tuổi xem được phim gì', 'đặt đi 1 lớn 1 nhỏ']); eq(t.mem.frame.count, 2); }],
  ['Bỏ đặt giữa chừng', () => { const t = talk(['đặt vé suzume mỹ đình', 'thôi không đặt nữa']); eq(t.mem.frame, null); }],
  ['Không hiểu hai lần thì mời gặp nhân viên', () => { const t = talk(['asdkjh', 'qwe rty']); if (!t.last.chips.some(c => /nhân viên/i.test(c.t))) throw new Error('chưa mời gặp nhân viên'); }],
  ['Tiếng Anh trọn luồng', () => { const t = talk(['book 2 tickets for suzume tonight in Hanoi', 'the first one', 'no', '#login'], { ctx: { lang: 'en' } }); eq(t.calls.pop(), 'create_order'); if (/[ạảãàáâậầấẩẫăắằặẳẵ]/.test(t.last.say.replace(/Beta [^,.*]+/g, ''))) throw new Error('còn tiếng Việt: ' + t.last.say); }],
  ['Mọi nút gợi ý đều được hiểu', () => {
    // Bấm gợi ý là gửi đúng câu đó: không câu nào được rơi vào "chưa hiểu"
    for (const lang of ['vi', 'en']) for (const first of [['chào'], ['đặt vé suzume 19h30 mỹ đình 2 vé'], ['tối nay có phim gì'], ['giá vé'], ['rạp nào'], ['bắp nước'], ['nội dung phim suzume'], ['khuyến mãi'], ['xem đơn của tôi'], ['đặt vé suzume mỹ đình tối nay'], ['suzume 19h30 mỹ đình 2 vé', 'không'], ['suzume mỹ đình 19h30 2 vé', 'đổi ngày']]) {
      const o = { ctx: { lang, loggedIn: true } }, f = first.length > 1 && first[1] === 'không' ? { create_order: { declined: true, code: 'declined', error: 'x', keep: true } } : {};
      const t = talk(first, { ...o, fail: { ...f } });
      for (const c of t.last.chips) { const r = talk(first.concat(c.s), { ...o, fail: { ...f } }); if (/chưa hiểu|did not get that|still do not/.test(r.last.say)) throw new Error(lang + ' gợi ý "' + c.t + '" (sau "' + first.join(' / ') + '") không được hiểu'); }
    }
  }]
];

// ---- Đọc thành tiếng, câu nói còn dở ----
const READ = [
  ['ghế **G4, G5**, suất **19:30**, 100.000 đ', 'ghế G 4, G 5, suất 19 giờ 30, 100 nghìn đồng'], ['thứ Bảy 02/01, giảm 50%', 'thứ Bảy ngày 2 tháng 1, giảm 50 phần trăm'], ['17:00 2026-12-27', '17 giờ ngày 27 tháng 12'],
  ['Có 5 món:\n• A: 1.000 đ\n• B\n• C\n• D\n• E', 'Có 5 món. A: 1 nghìn đồng. B. C. Còn 2 mục nữa trên màn hình'], ['Bạn có 1 đơn:\n• **BC2612260001** Suzume', 'Bạn có 1 đơn. Suzume']
];
const OPEN = ['đặt hai vé ở', 'đặt hai', 'suzume với', 'đặt hai vé suzume ờ', 'đặt vé phim', 'cho mình'], SHUT = ['hai', 'đổi ngày', 'đồng ý', 'không cần bắp nước', 'đặt vé', 'đặt hai vé', 'ở mỹ đình', 'để sau', 'thôi', 'hai người'];
const HEARD = require('./betabot-spoken').CASES;
const aloud = () => READ.map(([t, w]) => { const g = Voice.readable(t); return g === w ? '' : 'đọc "' + t + '" thành "' + g + '"'; })
  .concat(OPEN.concat(SHUT).map((t, i) => (Voice.dangling(t) === i < OPEN.length ? '' : 'câu dở / trọn: "' + t + '"')), HEARD.map(([t, w]) => hear(t, w)),
    [Voice.pieces('Câu một rất dài. '.repeat(30)).every(x => x.length <= 140) ? '' : 'đoạn đọc quá dài']);

function run() {
  const errs = CASES.concat(SPOKEN.map(([t, w]) => [Voice.fix(Voice.spoken(t, BASE), x => NLU.parse(x, BASE)), w])).map(check).concat(UNFIXED.map(t => (Voice.fix(t, x => NLU.parse(x, BASE)) === t ? '' : 'sửa nhầm câu "' + t + '"')), ECHO.map(([h, s, w]) => { const g = Voice.beyond(h, s); return g === w ? '' : 'tiếng vọng "' + h + '": còn "' + g + '", cần "' + w + '"'; }), aloud()).filter(Boolean);
  for (const [name, fn] of TALKS) { try { fn(); } catch (e) { errs.push(name + ' → ' + e.message); } }
  return { errs, total: CASES.length + SPOKEN.length + UNFIXED.length + ECHO.length + TALKS.length + READ.length + OPEN.length + SHUT.length + HEARD.length + 1 };
}
// Câu khách nói, đi đúng đường của trang: chữ nghe được -> câu viết -> bỏ phần tự sửa -> hiểu
const hear = (t, w) => { const x = check([Voice.fix(Voice.spoken(t, BASE), y => NLU.parse(y, BASE)), w]); return x && 'nói "' + t + '" -> ' + x; };
module.exports = { run, talk, hear, BASE };
if (require.main === module) {
  const { errs, total } = run();
  errs.forEach(e => console.log('✗', e));
  console.log(errs.length ? `\n${errs.length}/${total} câu thử LỖI` : `Tất cả ${total} câu thử của BetaBot đều đạt`);
  process.exit(errs.length ? 1 : 0);
}
