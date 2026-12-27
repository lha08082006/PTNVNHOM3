// js/betabot-tools-def.js - Danh sách công cụ của BetaBot (dùng chung: trình duyệt thực thi, máy chủ gửi cho mô hình AI)
// risk: read    chỉ xem dữ liệu, chạy ngay
//       act     thao tác nhìn thấy được trên trang và lấy lại được (mở trang, chọn ghế, điền ô), chạy ngay
//       confirm tạo / hủy đơn, gửi yêu cầu... luôn hiện thẻ xác nhận, chỉ khách bấm mới chạy (js/betabot-agent.js)
// Máy chủ chỉ đọc file này; mọi công cụ chạy trong trang bằng phiên đăng nhập của chính khách (js/betabot-tools.js).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BetaBotToolDefs = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const str = (description, extra) => ({ type: 'string', description, ...(extra || {}) });
  const int = (description, minimum, maximum) => ({ type: 'integer', description, minimum, maximum });
  const obj = (properties, required) => ({ type: 'object', properties: properties || {}, required: required || [], additionalProperties: false });
  const COMBOS = { type: 'object', description: 'Món kèm số lượng, ví dụ {"couple": 1}. Mã món lấy từ list_combos.', additionalProperties: { type: 'integer', minimum: 1, maximum: 10 } };
  const SEATS = { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Mã ghế, ví dụ ["E5","E6"]; ghế đôi là một mã "H1-H2".' };

  // Trang được phép mở. need: tham số bắt buộc.
  const PAGES = {
    home: { file: 'home.html', vi: 'Trang chủ', en: 'Home' },
    schedule: { file: 'schedule.html', vi: 'Lịch chiếu', en: 'Showtimes', param: 'cinema' },
    movie: { file: 'movie-detail.html', vi: 'Trang phim', en: 'Movie page', param: 'movie', need: true },
    cinemas: { file: 'rap.html', vi: 'Rạp', en: 'Cinemas', param: 'id' },
    prices: { file: 'gia-ve.html', vi: 'Giá vé', en: 'Ticket prices' },
    snacks: { file: 'bap-nuoc.html', vi: 'Bắp nước', en: 'Popcorn & drinks' },
    news: { file: 'tin-tuc.html', vi: 'Ưu đãi và tin tức', en: 'Offers & news', param: 'id' },
    account: { file: 'account.html', vi: 'Tài khoản', en: 'My account', param: 'tab' },
    support: { file: 'support.html', vi: 'Trung tâm hỗ trợ', en: 'Help center', param: 'order' },
    policy: { file: 'policy.html', vi: 'Chính sách', en: 'Policies' },
    rent: { file: 'thue-rap.html', vi: 'Thuê rạp', en: 'Private hire' },
    login: { file: 'auth.html#login', vi: 'Đăng nhập', en: 'Log in' },
    order: { file: 'order.html', vi: 'Theo dõi đơn', en: 'Order tracking', param: 'code', need: true },
    ticket: { file: 'ticket.html', vi: 'Vé điện tử', en: 'E-ticket', param: 'order', need: true },
    payment: { file: 'gateway.html', vi: 'Thanh toán VietQR', en: 'VietQR payment', param: 'order', need: true },
    refund_form: { file: 'refund.html', vi: 'Nhận tiền hoàn', en: 'Refund form', param: 'order', need: true },
    betabot: { file: 'betabot.html', vi: 'BetaBot', en: 'BetaBot' }
  };

  const TOOLS = [
    // ---- Xem dữ liệu ----
    { name: 'search_movies', risk: 'read', vi: 'Tìm phim', en: 'Searching movies', description: 'Tìm phim đang chiếu và sắp chiếu. Bỏ trống mọi tham số để lấy cả danh sách.',
      input_schema: obj({ query: str('Tên phim, gõ không dấu cũng được'), genre: str('Thể loại, ví dụ "kinh dị"'), max_age: int('Tuổi của người xem nhỏ nhất: chỉ lấy phim người đó được xem', 0, 99) }) },
    { name: 'movie_detail', risk: 'read', vi: 'Xem thông tin phim', en: 'Reading movie info', description: 'Nội dung, đạo diễn, diễn viên, thời lượng, độ tuổi của một phim.', input_schema: obj({ movie_key: str('Mã phim lấy từ search_movies') }, ['movie_key']) },
    { name: 'list_cinemas', risk: 'read', vi: 'Xem danh sách rạp', en: 'Listing cinemas', description: 'Danh sách rạp đang hoạt động, kèm thành phố và địa chỉ.', input_schema: obj({ city: str('Lọc theo thành phố') }) },
    { name: 'find_showtimes', risk: 'read', vi: 'Tìm suất chiếu', en: 'Finding showtimes', description: 'Tìm suất còn bán theo phim, rạp, thành phố, ngày, khung giờ. Trả về tối đa 12 suất hợp nhất và tổng số suất. Không có suất thì trả gợi ý nới điều kiện.',
      input_schema: obj({ movie_key: str('Mã phim'), cinema_id: str('Mã rạp'), city: str('Thành phố, ví dụ "Hà Nội"'), date: str('Ngày YYYY-MM-DD, mặc định hôm nay'), days: int('Số ngày kể từ date, mặc định 1', 1, 14), from_time: str('Giờ sớm nhất HH:MM'), to_time: str('Giờ muộn nhất HH:MM'), near_time: str('Giờ mong muốn HH:MM: xếp suất gần giờ này lên đầu'), format: str('Định dạng, ví dụ "2D lồng tiếng"'), min_seats: int('Số ghế trống tối thiểu', 1, 8), max_price: int('Giá ghế thường tối đa (đồng)', 0, 1000000) }) },
    { name: 'suggest_seats', risk: 'read', vi: 'Chọn ghế đẹp', en: 'Picking good seats', description: 'Đọc sơ đồ ghế thật của suất, chọn nhóm ghế trống liền nhau đẹp nhất. Trả mã ghế, tiền ghế và số ghế trống theo loại.',
      input_schema: obj({ showtime_id: str('Mã suất chiếu'), count: int('Số người', 1, 8), seat_type: str('Loại ghế', { enum: ['any', 'standard', 'vip', 'sweetbox'] }), position: str('Vị trí mong muốn', { enum: ['best', 'back', 'front', 'middle', 'aisle'] }), row: str('Hàng ghế khách muốn, một chữ cái, ví dụ "G"'), avoid: { ...SEATS, description: 'Ghế không muốn lấy lại (khi khách đòi đổi ghế)' } }, ['showtime_id', 'count']) },
    { name: 'list_combos', risk: 'read', vi: 'Xem bắp nước', en: 'Checking snacks', description: 'Món bắp nước đang bán, kèm mã món và giá.', input_schema: obj() },
    { name: 'ticket_prices', risk: 'read', vi: 'Xem bảng giá', en: 'Checking prices', description: 'Giá vé theo loại ghế, ngày, giờ và ưu đãi học sinh, trẻ em, người cao tuổi.', input_schema: obj() },
    { name: 'list_offers', risk: 'read', vi: 'Xem ưu đãi', en: 'Checking offers', description: 'Các chương trình ưu đãi và tin đang đăng trên web.', input_schema: obj() },
    { name: 'check_voucher', risk: 'read', vi: 'Kiểm tra mã giảm giá', en: 'Checking voucher', description: 'Kiểm tra một mã giảm giá khách đưa.', input_schema: obj({ code: str('Mã giảm giá') }, ['code']) },
    { name: 'my_orders', risk: 'read', vi: 'Xem đơn của bạn', en: 'Reading your orders', description: 'Các đơn gần đây của khách đang đăng nhập.', input_schema: obj() },
    { name: 'order_status', risk: 'read', vi: 'Tra cứu đơn', en: 'Checking order', description: 'Trạng thái một đơn: thanh toán, vé, hoàn tiền và việc khách cần làm tiếp.', input_schema: obj({ code: str('Mã đơn, dạng BC...') }, ['code']) },
    { name: 'member_points', risk: 'read', vi: 'Xem điểm thành viên', en: 'Checking points', description: 'Điểm Beta Club, hạng thẻ và điều kiện lên hạng của khách đang đăng nhập.', input_schema: obj() },
    { name: 'my_support_tickets', risk: 'read', vi: 'Xem phiếu hỗ trợ', en: 'Reading support tickets', description: 'Phiếu hỗ trợ của khách và trả lời của nhân viên.', input_schema: obj() },
    { name: 'read_page', risk: 'read', vi: 'Đọc trang này', en: 'Reading this page', description: 'Đọc trang đang mở: tiêu đề, nội dung chính, và danh sách nút, liên kết, ô nhập kèm mã ref để bấm hoặc điền.', input_schema: obj({ find: str('Chỉ lấy phần tử có chữ này') }) },
    // ---- Thao tác trên trang ----
    { name: 'open_page', risk: 'act', vi: 'Mở trang', en: 'Opening page', description: 'Mở một trang của web. movie cần mã phim, order/ticket/payment/refund_form cần mã đơn; schedule nhận mã rạp; account nhận tab.',
      input_schema: obj({ page: str('Tên trang', { enum: Object.keys(PAGES) }), id: str('Mã phim, mã rạp, mã đơn hoặc tab tùy trang') }, ['page']) },
    { name: 'open_booking', risk: 'act', vi: 'Mở bước đặt vé', en: 'Opening booking step', description: 'Đưa khách tới một bước đặt vé với lựa chọn đã điền sẵn: seats = sơ đồ ghế, combo = bắp nước, checkout = thanh toán. Chưa giữ ghế và chưa tạo đơn.',
      input_schema: obj({ showtime_id: str('Mã suất chiếu'), step: str('Bước cần mở', { enum: ['seats', 'combo', 'checkout'] }), seats: SEATS, combos: COMBOS }, ['showtime_id', 'step']) },
    { name: 'click', risk: 'act', vi: 'Bấm', en: 'Clicking', description: 'Bấm một phần tử theo ref từ read_page. Nút có hậu quả (thanh toán, hủy, xóa, gửi) sẽ hỏi khách xác nhận.', input_schema: obj({ ref: str('Mã ref từ read_page'), label: str('Chữ trên nút, dùng khi không có ref') }) },
    { name: 'fill', risk: 'act', vi: 'Điền', en: 'Filling in', description: 'Điền chữ vào ô nhập, chọn giá trị trong danh sách, hoặc tích ô. Không điền mật khẩu, mã xác thực, số thẻ, số tài khoản.', input_schema: obj({ ref: str('Mã ref từ read_page'), label: str('Nhãn của ô, dùng khi không có ref'), value: str('Giá trị cần điền; ô tích thì "on" hoặc "off"') }, ['value']) },
    { name: 'scroll', risk: 'act', vi: 'Cuộn trang', en: 'Scrolling', description: 'Cuộn trang lên, xuống, tới đầu, tới cuối, hoặc tới đoạn có chữ cho trước.', input_schema: obj({ to: str('up, down, top, bottom hoặc chữ cần tìm') }, ['to']) },
    { name: 'go_back', risk: 'act', vi: 'Quay lại', en: 'Going back', description: 'Quay lại trang trước.', input_schema: obj() },
    { name: 'set_cinema', risk: 'act', vi: 'Nhớ rạp của bạn', en: 'Saving your cinema', description: 'Đặt rạp mặc định của khách trên máy này.', input_schema: obj({ cinema_id: str('Mã rạp') }, ['cinema_id']) },
    { name: 'set_language', risk: 'act', vi: 'Đổi ngôn ngữ', en: 'Switching language', description: 'Đổi ngôn ngữ của web.', input_schema: obj({ lang: str('Ngôn ngữ', { enum: ['vi', 'en'] }) }, ['lang']) },
    { name: 'favorite_movie', risk: 'act', vi: 'Lưu phim yêu thích', en: 'Saving favorite', description: 'Thêm hoặc bỏ phim yêu thích (cần đăng nhập).', input_schema: obj({ movie_key: str('Mã phim'), on: { type: 'boolean', description: 'true để thêm, false để bỏ' } }, ['movie_key', 'on']) },
    { name: 'remind_movie', risk: 'act', vi: 'Hẹn báo suất chiếu', en: 'Setting reminder', description: 'Đăng ký hoặc bỏ email báo khi phim mở bán suất mới (cần đăng nhập).', input_schema: obj({ movie_key: str('Mã phim'), on: { type: 'boolean', description: 'true để đăng ký, false để bỏ' } }, ['movie_key', 'on']) },
    // ---- Luôn hỏi khách xác nhận ----
    { name: 'create_order', risk: 'confirm', vi: 'Đặt đơn', en: 'Placing order', description: 'Tạo đơn và giữ ghế 10 phút rồi mở trang quét mã thanh toán. Khách tự chuyển tiền. Cần đăng nhập. Hệ thống tự hiện thẻ xác nhận có tổng tiền.',
      input_schema: obj({ showtime_id: str('Mã suất chiếu'), seats: SEATS, combos: COMBOS, voucher: str('Mã giảm giá'), points: int('Số điểm muốn dùng', 0, 100000000) }, ['showtime_id', 'seats']) },
    { name: 'cancel_order', risk: 'confirm', vi: 'Hủy đơn', en: 'Cancelling order', description: 'Hủy đơn: chưa thanh toán thì nhả ghế, đã có vé thì hủy vé và hoàn tiền theo chính sách. Thẻ xác nhận hiện đúng số tiền hoàn.', input_schema: obj({ code: str('Mã đơn') }, ['code']) },
    { name: 'resend_ticket', risk: 'confirm', vi: 'Gửi lại vé', en: 'Resending ticket', description: 'Gửi lại vé điện tử qua email của khách.', input_schema: obj({ code: str('Mã đơn') }, ['code']) },
    { name: 'report_payment', risk: 'confirm', vi: 'Báo đã chuyển tiền', en: 'Reporting payment', description: 'Khách đã chuyển tiền nhưng chưa có vé: tra lại giao dịch với ngân hàng ngay và tạo phiếu ưu tiên.', input_schema: obj({ code: str('Mã đơn'), bank_ref: str('Mã giao dịch ngân hàng nếu khách có') }, ['code']) },
    { name: 'create_support_ticket', risk: 'confirm', vi: 'Gửi yêu cầu hỗ trợ', en: 'Sending support request', description: 'Gửi yêu cầu cho nhân viên chăm sóc khách hàng.',
      input_schema: obj({ category: str('Loại vấn đề', { enum: ['PAYMENT_NO_TICKET', 'WRONG_TRANSFER', 'REFUND', 'CHANGE_SHOWTIME', 'SERVICE'] }), description: str('Mô tả sự cố, ít nhất 10 ký tự, theo lời khách'), phone: str('Số điện thoại liên hệ; bỏ trống thì dùng số trong tài khoản'), order_code: str('Mã đơn liên quan') }, ['category', 'description']) }
  ];
  const byName = Object.fromEntries(TOOLS.map(t => [t.name, t]));

  // Kiểm tra tham số trước khi chạy (mô hình có thể gửi thiếu / sai kiểu). Trả '' nếu hợp lệ.
  function validate(name, args) {
    const t = byName[name];
    if (!t) return 'Không có công cụ ' + name;
    const s = t.input_schema, a = args || {};
    if (typeof a !== 'object' || Array.isArray(a)) return 'Tham số không hợp lệ';
    for (const k of s.required) if (a[k] == null || a[k] === '') return 'Thiếu tham số ' + k;
    for (const [k, v] of Object.entries(a)) {
      const p = s.properties[k];
      if (!p) return 'Tham số lạ: ' + k;
      if (v == null) continue;
      if (p.type === 'string' && typeof v !== 'string') return k + ' phải là chữ';
      if (p.type === 'boolean' && typeof v !== 'boolean') return k + ' phải là true hoặc false';
      if (p.type === 'integer' && (!Number.isInteger(v) || v < p.minimum || v > p.maximum)) return k + ' phải là số nguyên từ ' + p.minimum + ' đến ' + p.maximum;
      if (p.type === 'array' && (!Array.isArray(v) || v.length > p.maxItems || v.some(x => typeof x !== 'string'))) return k + ' phải là danh sách mã ghế';
      if (p.type === 'object' && (typeof v !== 'object' || Array.isArray(v) || Object.values(v).some(n => !Number.isInteger(n) || n < 1 || n > 10))) return k + ' phải là mã món kèm số lượng';
      if (p.enum && !p.enum.includes(v)) return k + ' phải là một trong: ' + p.enum.join(', ');
    }
    return '';
  }
  return { TOOLS, PAGES, byName, validate };
});
