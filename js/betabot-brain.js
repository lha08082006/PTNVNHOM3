// js/betabot-brain.js - Bộ não có sẵn của BetaBot: lập kế hoạch và gọi công cụ mà không cần mô hình AI bên ngoài
//   step(mem, event, ctx) -> { say, calls, chips, cards, mem }
//     event: { type: 'user', text } | { type: 'results', results: [{ name, args, ok, data, error, code, declined }] } | { type: 'login' }
//     calls: công cụ cần chạy (js/betabot-tools-def.js); agent chạy xong gửi lại bằng event 'results'
//     ctx  : { movies, cinemas, combos, today, nowMin, lang, loggedIn, name, cinema, page: { movie, showtime, order, name } }
// Khi có khóa AI, máy chủ (lib/routes/agent.js) thay vai trò này, riêng Gemini miễn phí chỉ nhận câu khó (needsAI); hết hạn mức hoặc lỗi thì quay về đây.
// Câu cần nhiều bước (so sánh, tính tiền, canh giờ, "nếu... thì...") do js/betabot-plan.js lo.
// Hàm thuần: không đụng trang, không gọi mạng. Bộ câu thử: tools/betabot-eval.js, tools/betabot-hard.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./betabot-nlu'), require('./betabot-plan'));
  else root.BetaBotBrain = factory(root.BetaBotNLU, root.BetaBotPlan);
})(typeof self !== 'undefined' ? self : this, function (NLU, Plan) {
  'use strict';
  const vnd = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' đ';
  const add = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
  const dmy = (d) => d.slice(8) + '/' + d.slice(5, 7);
  const READ = ['find_showtimes', 'my_orders', 'order_status', 'member_points', 'search_movies', 'movie_detail', 'ticket_prices', 'list_offers', 'list_combos', 'list_cinemas', 'my_support_tickets', 'suggest_seats', 'check_voucher'];
  const DOW = { vi: ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy'], en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] };
  const shiftTime = (t, m) => { const [h, x] = t.split(':').map(Number), v = Math.max(0, Math.min(1439, h * 60 + x + m)); return String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0'); };
  const minAge = (m) => Number((/\d+/.exec((m && m.age) || '') || [0])[0]);
  const fresh = () => ({ frame: null, ask: '', wait: null, options: [], movie: '', order: '', resume: null, misses: 0, plan: null, queue: null, recent: [], about: null, goal: '' });

  // Trả lời theo chính sách đang đăng trên web (policy.html, support.html). Sửa chính sách thì sửa cả ở đây.
  const FAQ = [
    [/xe lan|khuyet tat|wheelchair/, 'Web chưa ghi rạp nào có lối và chỗ cho xe lăn. Bạn nhắn "gặp nhân viên" để mình gửi câu hỏi, rạp trả lời trước khi bạn đặt nhé.', 'The site does not list wheelchair access. Say "talk to staff" and I will send your question before you book.'],
    [/(mua|dat) (ve )?(tai|o|ngoai) (quay|rap) (duoc|co)|(mua|dat) truc tiep/, 'Được, quầy vé của rạp vẫn bán vé trực tiếp. Mua trên web thì chọn được ghế trước và khỏi xếp hàng.', 'Yes, the cinema counter sells tickets too. Booking here lets you choose seats first and skip the line.'],
    [/(han|het han).*diem|diem.*(het han|han (dung|su dung)|bao lau)/, 'Điểm dùng được **12 tháng** kể từ lúc tích. Bạn hỏi "điểm của mình" để xem số điểm hiện có.', 'Points last **12 months** from when you earn them. Ask "my points" to see your balance.'],
    [/(vip|hang the|thanh vien).*(duoc gi|loi ich|quyen loi|uu dai gi|co gi)|quyen loi|\bvvip\b.*(gi|sao)/, 'Hạng xét theo tiền thực trả trong năm:\n• **Thường**: tích 3% tiền vé, 10% bắp nước, tự hủy 2 lần mỗi tháng\n• **VIP** (từ 3.000.000 đ): 5% và 15%, tự hủy 3 lần\n• **VVIP** (từ 6.000.000 đ): 7% và 15%, tự hủy 4 lần', 'Tiers follow what you pay in a year:\n• **Member**: 3% back on tickets, 10% on snacks, 2 self-cancellations a month\n• **VIP** (from 3,000,000 đ): 5% and 15%, 3 cancellations\n• **VVIP** (from 6,000,000 đ): 7% and 15%, 4 cancellations'],
    [/sinh nhat.*(qua|tang|uu dai|giam|gi|khong)|birthday/, 'Tháng sinh nhật, thành viên được tặng **một combo tại quầy**, mỗi năm một lần. Bạn cần khai ngày sinh trong tài khoản trước nhé.', 'In your birthday month, members get **one free combo at the counter**, once a year. Your date of birth must be in your account.'],
    [/khong (can |phai )?(dang nhap|dang ky|tai khoan|co tai khoan)|(can|phai) (dang nhap|dang ky|co tai khoan)|without (an )?account/, 'Đặt vé trên web cần đăng nhập, vì vé gắn với tài khoản của bạn. Xem phim, lịch chiếu và giá thì không cần.', 'Booking here needs an account, because tickets belong to it. You can browse movies, showtimes and prices without one.'],
    [/(ma|email|thu|otp).*(dat lai |doi )?mat khau|mat khau.*(khong (nhan|thay|co)|chua (nhan|thay))/, 'Bạn xem cả mục Thư rác rồi bấm gửi lại mã ở trang **Quên mật khẩu**. Vẫn không có thì nhắn "gặp nhân viên" kèm số điện thoại để rạp hỗ trợ.', 'Check your spam folder, then resend the code on the **Forgot password** page. If nothing arrives, say "talk to staff" with your phone number.'],
    [/\btet\b.*(mo cua|co mo|chieux?|ban ve)|(mo cua|chieux?).*\btet\b/, 'Web chưa ghi giờ hoạt động dịp Tết. Ngày nào đã có suất trong **Lịch chiếu** là rạp mở ngày đó, giá theo bảng giá ngày lễ.', 'Holiday hours are not listed. If a date has showtimes on the **Schedule**, the cinema is open that day, at holiday prices.'],
    [/(nham|sai) (ngay|gio|suat|rap|phim|ghe)|(lo|da) (dat|mua) nham/, 'Vé đặt nhầm thì mình tìm suất đúng, hủy vé cũ rồi đặt lại, miễn là còn ít nhất **45 phút** trước giờ chiếu cũ. Bạn nhắn suất muốn đổi sang, ví dụ "đổi vé của mình sang 19h30 ngày mai".', 'If you booked the wrong show, I can find the right one, cancel the old ticket and rebook, at least **45 minutes** before the old showtime. Tell me the new one, e.g. "move my ticket to 19:30 tomorrow".'],
    [/(lo|da|vua) huy.*(lay lai|khoi phuc|lam sao|the nao|mo lai)|khoi phuc (ve|don)/, 'Vé đã hủy thì không khôi phục được, ghế đã nhả cho người khác. Tiền hoàn về trong 3 đến 7 ngày làm việc, bạn muốn xem thì mình đặt lại suất đó giúp.', 'A cancelled ticket cannot be restored; its seats are released. The refund takes 3 to 7 working days. I can book that showtime again for you.'],
    [/(sai|nham|quen|thieu) (ghi )?noi dung|noi dung (chuyen khoan )?(bi )?(sai|nham)/, 'Chuyển khoản sai nội dung thì web không tự nhận ra đơn của bạn. Bạn nhắn "đã chuyển tiền mà chưa có vé" kèm mã giao dịch ngân hàng để mình gửi xác minh, đừng chuyển lại lần nữa.', 'With a wrong transfer note, the site cannot match your order by itself. Say "paid but no ticket" with the bank reference and I will send it for checking. Please do not pay again.'],
    [/ghe nao (dep|tot|ngon|xin|nhin ro)|(ngoi|chon) (ghe |cho )?(nao|dau) (thi )?(dep|tot|ngon|ro)/, 'Chỗ dễ xem nhất thường ở giữa hàng, lùi khoảng hai phần ba phòng tính từ màn hình. Khi đặt vé, mình tự tìm ghế liền nhau ở khu này. Bạn muốn xem phim gì?', 'The best view is usually mid-row, about two thirds of the way back. When booking, I look for adjacent seats there. Which movie would you like?'],
    [/(dat|mua) xong.*(vao rap|vao phong|lam gi|the nao|nhu nao)|(vao rap|vao phong|soat ve).*(the nao|nhu nao|can gi|lam sao)|dung ve (the nao|nhu nao)/, 'Trả tiền xong, vé có mã vạch hiện ngay trên web, trong **Tài khoản**. Tới rạp bạn đăng nhập, mở vé và đưa mã vạch cho nhân viên soát, không cần in. Nhận bắp nước ở quầy trước khi vào phòng.', 'After payment, your ticket with a barcode appears on this site under **My account**. At the cinema, log in, open the ticket and show the barcode to staff; no printing needed. Pick up snacks at the counter before you go in.'],
    [/thoi tiet|(co|troi) (mua|nang|lanh) khong|mai mua khong|weather/, 'Mình không xem được thời tiết. Mình tìm suất và đặt vé giúp bạn được.', 'I cannot check the weather, but I can find showtimes and book tickets.'],
    [/dang xuat|log ?out|sign out/, 'Bạn bấm tên mình ở góc trên rồi chọn **Đăng xuất** nhé. Việc này mình để bạn tự bấm.', 'Tap your name at the top and choose **Log out**. I leave that one to you.'],
    [/(suat|rap|phim).*(bi )?huy.*(hoan|sao|the nao|tien)|rap huy suat/, 'Rạp hủy suất chiếu thì bạn được hoàn **toàn bộ tiền**, và lần đó không tính vào số lượt tự hủy vé trong tháng.', 'If the cinema cancels a show, you get a **full refund**, and it does not count toward your monthly cancellations.'],
    [/(them|mua) .*(bap|nuoc|combo|do an).*(ve|don) (da|vua) (dat|mua)|(ve|don) (da|vua) (dat|mua).*(them|mua) .*(bap|nuoc|combo)/, 'Đơn đã tạo thì không thêm món vào được. Bạn mua bắp nước riêng ở trang **Bắp nước** rồi nhận ở quầy. Mình mở giúp nhé?', 'You cannot add items to an existing order. Buy snacks separately on the **Snacks** page and pick them up at the counter. Shall I open it?', 'snacks'],
    [/(tre em|be|con|chau|em be|\d+ tuoi).*(phai mua ve|can mua ve|mien ve|mien phi|co mat ve)/, 'Web không ghi độ tuổi được miễn vé. Trẻ dưới 13 tuổi hoặc cao dưới 1m30 có giá trẻ em, mua tại quầy và xuất trình giấy tờ. Bạn hỏi nhân viên nếu bé còn rất nhỏ nhé.', 'The site does not list a free age. Children under 13 or under 1.30 m get a child price at the counter with ID. Please ask our staff about very young children.'],
    [/bao nhieu diem.*(doix?|duoc|mua|bang)|diem .*(doix?|dung|xai|tra).*(the nao|nhu nao|duoc khong|ra sao|gi)|1 diem (bang|la)/, 'Mỗi điểm bằng **1 đồng** khi trả tiền, mỗi đơn dùng điểm tối đa **50%** giá trị. Bạn nhập số điểm ở bước thanh toán.', 'Each point is worth **1 đ** at checkout, for up to **50%** of an order. Enter the points at checkout.'],
    [/tra gop|tra sau|\bcod\b/, 'Web chưa có trả góp hay trả sau. Bạn chuyển khoản một lần qua mã **VietQR** trong 10 phút giữ ghế.', 'Installments and pay-later are not available. Pay once by **VietQR** within the 10-minute hold.'],
    [/(mang|dem) .*(do an|nuoc|thuc an|bap|tra sua|do uong)|do an (ben )?ngoai/, 'Rạp không cho mang đồ ăn có mùi hoặc đồ uống mua từ bên ngoài vào phòng chiếu. Bạn đặt bắp nước cùng vé để nhận nhanh ở quầy nhé.', 'Food with strong smells and drinks bought outside are not allowed in the auditorium. You can add snacks to your ticket order and pick them up at the counter.'],
    [/giu ghe (bao|may)|(bao lau|may phut).*(giu|thanh toan)|het gio giu|giu cho bao/, 'Ghế được giữ **10 phút** kể từ lúc tạo đơn. Quá giờ mà chưa đủ tiền thì ghế nhả cho khách khác; tiền về trễ sẽ được hoàn lại.', 'Seats are held for **10 minutes** after you place the order. After that they are released; money that arrives late is refunded.'],
    [/thanh toan (bang|qua|the nao|nhu nao|kieu gi|duoc)|(cach|huong dan) thanh toan|(momo|vnpay|zalopay|the tin dung|visa|tien mat).*(duoc|khong)|tra (tien )?bang/, 'Web chỉ nhận chuyển khoản qua mã **VietQR**, chưa nhận thẻ, ví điện tử hay tiền mặt. Bạn quét mã trong ứng dụng ngân hàng. Mã có sẵn số tiền và nội dung, giữ nguyên nội dung để vé ra ngay. Mình không trả tiền thay bạn được.', 'The site only accepts bank transfer by **VietQR**; cards, e-wallets and cash are not available online. Scan the code in your banking app. The amount and message are already filled in; keep the message so your ticket is issued right away. I cannot pay for you.'],
    [/(giay to|cccd|can cuoc|chung minh|(the hoc sinh|the sinh vien)(?!.*giam)|mang (theo )?gi)/, 'Bạn mang vé điện tử (mã vạch trên điện thoại). Phim T13, T16, T18 cần giấy tờ có ngày sinh. Vé HSSV cần thẻ học sinh, sinh viên hoặc CCCD dưới 22 tuổi.', 'Bring your e-ticket (the barcode on your phone). T13, T16 and T18 films need ID showing your date of birth. Student tickets need a student card or ID under 22.'],
    [/(t18|t16|t13|\bp\b|nhan) (la gi|nghia la)|phan loai (tuoi|phim)|quy dinh (do )?tuoi|duoi 18|tuoi.*\bt1[368]\b|chua du tuoi|(\d+ tuoi)(?!.*phim (gi|nao)).*(xem duoc|vao duoc|duoc xem)/, '**P**: mọi lứa tuổi. **T13**: từ đủ 13 tuổi. **T16**: từ đủ 16 tuổi. **T18**: từ đủ 18 tuổi. Rạp kiểm tra giấy tờ có ngày sinh, không đủ tuổi thì không được vào phòng chiếu.', '**P**: all ages. **T13**: 13 and over. **T16**: 16 and over. **T18**: 18 and over. Staff check ID at the door.'],
    [/doix? ve\b.*(duoc|khong|sang|khac|the nao)|doix? (suat|gio|ngay|ve|phim|ghe) (da mua|duoc khong|sau khi|the nao)|(da mua|mua roi|dat roi).*(doix)/, 'Vé đã xuất không đổi sang suất khác được. Bạn có thể **hủy vé** trước giờ chiếu ít nhất 45 phút để nhận hoàn tiền rồi đặt suất mới.', 'Issued tickets cannot be moved to another showtime. You can **cancel** at least 45 minutes before the show for a refund, then book a new one.'],
    [/\b(den|toi|vao|di) (muon|tre)\b.*(vao|duoc|sao|khong)|(muon|tre) \d+ phut/, 'Web chưa ghi rạp cho vào trễ bao lâu. Vé của bạn vẫn dùng được khi còn trong giờ soát vé, bạn tới sớm khoảng 15 phút cho chắc nhé.', 'The site does not say how late you can enter. Your ticket works while the show is still open for scanning, so please arrive about 15 minutes early.'],
    [/(so dien thoai|\bsdt\b|hotline|so may).*(rap|cskh|ho tro)?|phone number|hotline/, 'Web chưa có số điện thoại của rạp. Bạn nhắn "gặp nhân viên" để mình gửi câu hỏi giúp, nhân viên trả lời từ 08:00 đến 22:00.', 'The site has no phone number. Say "talk to a human" and I will send your question; staff reply from 08:00 to 22:00.'],
    [/chuyen (khoan )?(bi )?thieu|thieu tien|underpa(id|y)/, 'Chuyển thiếu thì bạn chuyển bù phần còn thiếu trước khi hết 10 phút giữ ghế, vẫn giữ nguyên nội dung chuyển khoản. Hết giờ mà chưa đủ, rạp hoàn lại toàn bộ số tiền bạn đã chuyển.', 'If you sent too little, transfer the rest within the 10-minute hold, using the same message. If time runs out, the full amount you sent is refunded.'],
    [/chuyen (khoan )?(bi )?(thua|du)\b|thua tien|(chuyen khoan|chuyen|tra|thanh toan)( tien| nham| bi)* (hai|2) lan|overpa(id|y)/, 'Chuyển thừa thì vé vẫn được xuất, phần tiền thừa được hoàn lại cho bạn.', 'If you sent too much, your ticket is still issued and the extra is refunded.'],
    [/(tang|cho|nhuong|chuyen|ban lai) (lai )?ve.*(ban|nguoi khac|nguoi than|duoc khong)|(tang|nhuong|ban lai) ve\b/, 'Mỗi mã vé chỉ dùng được một lần khi soát vé, nên quy định của rạp là không chia sẻ mã vé cho người khác. Bạn đi cùng nhóm thì đặt chung một đơn, đưa mã của bạn khi vào rạp.', 'Each ticket code works once at the gate, so please do not share it. Going as a group? Book in one order and show your code at the cinema.'],
    [/nhac (minh|toi|em|anh|chi)?.*(gio chieux?|truoc suat|di xem)/, 'Mình chưa hẹn giờ nhắc trước suất chiếu được. Vé trong email có giờ chiếu, bạn lưu vào lịch điện thoại nhé. Mình báo được khi một phim mở bán suất mới.', 'I cannot set a reminder before a show. The show time is in your ticket email, so add it to your phone calendar. I can alert you when a movie gets new showtimes.'],
    [/\b(web|trang|app)\b.*\b(lag|cham|treo|loi|do|dung hinh|khong (tai|vao|load))\b|site is (slow|down)/, 'Bạn tải lại trang và kiểm tra mạng giúp mình. Ghế đã giữ trong 10 phút vẫn còn, mở lại đơn ở Tài khoản. Vẫn lỗi thì nhắn "gặp nhân viên" kèm mô tả.', 'Please reload the page and check your connection. Seats already held stay held for 10 minutes; reopen the order from My account. If it still fails, say "talk to a human" and describe it.'],
    [/tuyen dung|xin viec|viec lam|ung tuyen/, 'Web chưa đăng thông tin tuyển dụng. Bạn gửi câu hỏi cho nhân viên ở Trung tâm hỗ trợ nhé.', 'There are no job postings on this site. Please ask our staff in the Help center.', 'support'],
    [/ban (la|co phai).*(chatgpt|\bai\b|robot|bot|nguoi that|nguoi khong|gemini|claude)|nguoi that (a|ha|khong)|^ai day/, 'Mình là BetaBot, trợ lý tự động của web này, không phải người thật. Cần người thật thì mình chuyển câu hỏi cho nhân viên giúp bạn.', 'I am BetaBot, the automated assistant of this site, not a person. I can pass your question to our staff if you need one.'],
    [/\b(ngu|dien|khung|vo dung|te|dot)( qua| the| vay)?$|chan (qua|the)|do (ngu|dien|khung)|\b(dm|vcl|vl|cc|dcm)\b/, 'Xin lỗi vì mình chưa giúp được bạn. Bạn nói lại việc cần làm, hoặc nhắn "gặp nhân viên" để mình chuyển lời.', 'Sorry I have not been helpful. Tell me again what you need, or say "talk to a human" and I will pass it on.'],
    [/(gui xe|cho dau xe|bai xe|bai xe|giu xe)/, 'Web chưa có thông tin chỗ gửi xe của từng rạp. Bạn xem địa chỉ ở trang Rạp hoặc gửi câu hỏi cho nhân viên nhé.', 'The site has no parking details yet. Check the Cinemas page or ask our staff.'],
    [/(thue rap|thue phong|bao rap|to chuc (sinh nhat|su kien)|ve (nhom|doan)|(nhom|doan) (dong|lon))/, 'Bạn thuê phòng chiếu hoặc đặt vé nhóm trên 8 người ở trang **Thuê rạp**. Mình mở giúp bạn nhé?', 'You can rent an auditorium or book for groups over 8 on the **Private hire** page. Shall I open it?', 'rent'],
    [/\b(xem|biet|gui|doc|dang nhap|la) .*(matz?|mat) khau|(matz?|mat) khau.*\b(la gi|la|dang nhap)\b/, 'Mình không xem, không giữ và không nhập mật khẩu giúp bạn được, bạn cũng đừng gửi mật khẩu vào đây. Bạn tự nhập ở trang Đăng nhập, quên thì bấm **Quên mật khẩu**.', 'I cannot see, keep or type your password, and please do not send it here. Enter it yourself on the login page, or use **Forgot password**.', 'login'],
    [/(quen|doix?|lay lai) (matz?|mat) khau/, 'Bạn đổi mật khẩu ở **Tài khoản**, hoặc bấm **Quên mật khẩu** ở trang Đăng nhập. Mình không xem hay nhập mật khẩu giúp bạn được.', 'Change your password under **My account**, or use **Forgot password** on the login page. I can never see or type your password.', 'login'],
    [/xoa tai khoan|tai du lieu|du lieu ca nhan|bao mat/, 'Bạn tải hoặc xóa dữ liệu của mình ở **Tài khoản, mục Thông tin cá nhân**. Xóa tài khoản là xóa luôn điểm và đánh giá, nên mình để bạn tự làm.', 'Download or delete your data under **My account, Personal info**. Deleting the account also removes your points, so I leave that to you.', 'account'],
    [/hoa don|\bvat\b/, 'Hóa đơn nằm trong trang theo dõi đơn, sau khi vé đã xuất. Bạn cho mình mã đơn, mình mở giúp.', 'Your invoice is on the order page once the ticket is issued. Give me the order code and I will open it.'],
    [/(wifi|mo cua|dong cua|may gio (mo|dong))/, 'Web chưa ghi giờ mở cửa của từng rạp. Bạn cho mình biết rạp nào, mình xem suất sớm nhất trong ngày giúp bạn.', 'The site does not list opening hours. Tell me which cinema and I will find its earliest showtime.']
  ];

  function step(mem0, ev, ctx) {
    const mem = Object.assign(fresh(), JSON.parse(JSON.stringify(mem0 || {})));
    const en = ctx.lang === 'en', T = (vi, e) => (en ? e : vi);
    const movies = (ctx.movies || []).filter(m => m.status !== 'HIDDEN'), cinemas = ctx.cinemas || [];
    const movieBy = (k) => movies.find(m => m.key === k), cinemaBy = (id) => cinemas.find(c => c.id === id);
    const mins = (m) => m.duration_min || Number((/(\d+) phút/.exec(m.meta || '') || [])[1]) || 0;
    const name = (m) => (m ? m.shortTitle || m.title : '');
    const chip = (t, s) => ({ t, s: s || t });
    const out = (say, x) => ({ say: say || '', calls: [], chips: [], cards: [], ...(x || {}), mem });
    const run = (wait, calls, say) => { mem.wait = wait; return out(say, { calls }); };
    const dayName = (d) => (d === ctx.today ? T('hôm nay', 'today') : d === add(ctx.today, 1) ? T('ngày mai', 'tomorrow') : (en ? DOW.en : DOW.vi)[new Date(d + 'T00:00:00Z').getUTCDay()] + ' ' + dmy(d));
    const Cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const dayText = (s, d) => (s.days > 1 ? T(`từ ${dayName(d)} đến ${dayName(add(d, s.days - 1))}`, `${dayName(d)} to ${dayName(add(d, s.days - 1))}`) : d === ctx.today && s.time && s.time.part === 'toi' ? T('tối nay', 'tonight') : d === add(ctx.today, 1) && s.time && s.time.part === 'toi' ? T('tối mai', 'tomorrow night') : dayName(d));
    const showLine = (s) => `**${s.time}** ${dayName(s.date)}, ${s.cinema}`;
    const comboText = (c) => Object.entries(c).map(([k, n]) => n + ' × ' + ((ctx.combos[k] || {}).name || k)).join(', ');
    const recCombo = (n) => { const C = ctx.combos || {}, k = n >= 4 ? 'family' : n === 3 ? 'party' : n === 2 ? 'couple' : 'solo'; return C[k] ? k : Object.keys(C)[0]; };
    const F = () => mem.frame;
    const nowMs = ctx.nowMin == null ? Date.now() : Date.parse(ctx.today + 'T00:00:00+07:00') + ctx.nowMin * 60e3;

    const START = [chip(T('Đặt vé giúp mình', 'Book tickets for me')), chip(T('Tối nay có phim gì?', 'What is on tonight?')), chip(T('Đơn của mình', 'My orders')), chip(T('Đã trả tiền mà chưa có vé', 'I paid but have no ticket'))];
    const back = () => (F() ? [chip(T('Đặt vé tiếp', 'Continue booking'))] : []);

    // ------------------------------------------------ Đặt vé: mỗi lượt điền thêm thông tin rồi đi tới bước còn thiếu đầu tiên
    function fill(p) {
      const s = F(), was = JSON.stringify([s.movie, s.cinema, s.city, s.date, s.days, s.time, s.genre]);
      const pageMovie = p.thisMovie && (ctx.page && ctx.page.movie || mem.movie);
      if (p.movie) s.movie = p.movie.key; else if (pageMovie) s.movie = pageMovie;
      if (p.cinema) { s.cinema = p.cinema.id; s.city = ''; } else if (p.city) { s.city = p.city; s.cinema = ''; }
      if (p.date) { s.date = p.date; s.days = p.days || 1; }
      if (p.time) s.time = p.time;
      if (p.genre) s.genre = p.genre;
      if (p.age != null) s.age = p.age;
      if (p.auto) s.auto = true;
      if (p.anyPlace) { s.any = true; s.cinema = ''; s.city = ''; } else if (p.cinema || p.city) s.any = false;
      if (p.format) { s.format = p.format; s.show = null; s.listed = false; }
      if (p.maxPrice) s.maxPrice = p.maxPrice;
      const shown = mem.options.filter(o => o && o.time);
      if (p.shift && !p.time) { const base = s.show || shown[p.shift === 'later' ? shown.length - 1 : 0]; if (base) { s.time = p.shift === 'later' ? { from: shiftTime(base.time, 1) } : { to: shiftTime(base.time, -1) }; s.date = base.date; s.days = 1; s.show = null; } }
      if (was !== JSON.stringify([s.movie, s.cinema, s.city, s.date, s.days, s.time, s.genre])) { if (s.show && !fits(s.show, s)) { s.show = null; s.seats = null; } s.listed = false; }
      if (p.seats) { s.want = p.seats; s.seats = null; s.count = 0; } else if (p.count && p.count !== s.count) { s.count = p.count; s.seats = null; s.want = null; }
      if (p.seatType && p.seatType !== s.seatType) { s.seatType = p.seatType; s.seats = null; s.want = null; }
      if (p.position && p.position !== s.position) { s.position = p.position; s.seats = null; s.want = null; }
      if (p.combos) { s.combos = Object.assign({}, mem.ask === 'combo' || !s.combos ? {} : s.combos, p.combos); s.comboDone = true; s.stage = ''; } else if (p.noCombo) { s.combos = {}; s.comboDone = true; s.stage = ''; }
      if (p.voucher) { s.voucher = p.voucher; s.stage = ''; }
    }
    // Suất đã chọn còn đúng ý mới không (khách chỉ nói thêm số vé thì giữ nguyên suất)
    function fits(o, s) { return (!s.movie || o.movie_key === s.movie) && (!s.cinema || o.cinema_id === s.cinema) && (!s.city || (cinemaBy(o.cinema_id) || {}).city === s.city) && (!s.date || (o.date >= s.date && o.date <= add(s.date, (s.days || 1) - 1))) && (!s.time || ((!s.time.near || o.time === s.time.near) && (!s.time.from || o.time >= s.time.from) && (!s.time.to || o.time <= s.time.to))); }
    const hasSlot = (p) => !!(p.movie || p.movies || p.cinema || p.city || p.date || p.time || p.count || p.seatType || p.position || p.seats || p.combos || p.noCombo || p.genre || p.shift || p.auto || p.cheap || p.ordinal || p.voucher || p.thisMovie || p.anyPlace || p.format);

    function movieCards(list) { return [{ type: 'movies', items: list.slice(0, 8).map(m => ({ key: m.key, title: name(m), poster: m.poster, age: m.age, genre: m.genre, duration_min: m.duration_min })) }]; }
    function moviePool(s) { return movies.filter(m => (m.status || 'NOW') === 'NOW' && (!s.genre || NLU.plainOf(m.genre).includes(s.genre)) && (s.age == null || minAge(m) <= s.age)); }

    function advance(lead) {
      const s = F(), pre = lead ? lead + ' ' : '';
      mem.resume = null;
      if (!s.show && s.showId) { if (!s.count && !s.want) return askCount(pre); return s.want ? openSeats(pre) : findSeats(pre); }
      if (!s.show) {
        if (!s.movie) {
          let pool = moviePool(s);
          if (pool.length === 1 && (s.genre || s.age != null)) { s.movie = pool[0].key; return advance(pre + T(`Phim hợp nhất là **${name(pool[0])}**.`, `The best match is **${name(pool[0])}**.`)); }
          if (s.date || s.time || s.cinema || s.city) return findShows(pre);
          if (!pool.length) { pool = moviePool({}); s.genre = ''; s.age = null; lead = T('Hiện chưa có phim đúng yêu cầu.', 'Nothing matches that right now.'); }
          mem.ask = 'movie'; mem.options = pool.map(m => ({ key: m.key }));
          return out((lead ? lead + ' ' : '') + T('Bạn muốn xem phim nào?', 'Which movie would you like?'), { cards: movieCards(pool), chips: [chip(T('Chọn giúp mình', 'Pick one for me'))] });
        }
        if (!s.cinema && !s.city && !s.any) {
          if (ctx.cinema && cinemaBy(ctx.cinema)) { s.cinema = ctx.cinema; s.guessed = true; } else {
            mem.ask = 'place';
            const cities = [...new Set(cinemas.map(c => c.city).filter(Boolean))];
            return out(pre + T(`Bạn xem **${name(movieBy(s.movie))}** ở đâu?`, `Where would you like to watch **${name(movieBy(s.movie))}**?`), { chips: (cities.length > 1 ? cities : cinemas.map(c => c.name)).slice(0, 8).map(c => chip(c)) });
          }
        }
        return findShows(pre);
      }
      if (!s.count && !s.want) return askCount(pre);
      if (!s.seats) return s.want ? openSeats(pre) : findSeats(pre);
      if (!s.comboDone) {
        mem.ask = 'combo'; mem.options = [];
        const k = recCombo(s.count), c = ctx.combos[k];
        return out(pre + T('Bạn thêm bắp nước không?', 'Would you like to add snacks?'), { chips: (c ? [chip(`${c.name} (${vnd(c.price)})`, '1 ' + c.name)] : []).concat([chip(T('Xem các món', 'See all snacks'), T('Xem các món bắp nước', 'show snacks')), chip(T('Không cần', 'No thanks'), T('Không cần bắp nước', 'no snacks'))]) });
      }
      if (!ctx.loggedIn) return askLogin(pre + T('Ghế và món đã chọn xong. Bạn đăng nhập để đặt đơn nhé, đăng nhập xong mình làm tiếp ngay.', 'Your seats and snacks are ready. Please log in to place the order; I will continue right after.'), { type: 'frame' });
      const a = { showtime_id: s.show.id, seats: s.seats, combos: s.combos || {} };
      const o = { ...a, ...(s.voucher ? { voucher: s.voucher } : {}) };
      return run({ kind: 'order' }, [{ name: 'open_booking', args: { ...a, step: 'checkout' } }, { name: 'create_order', args: o }], pre + T('Mình mở trang thanh toán để bạn xem lại.', 'Opening checkout so you can review.'));
    }
    function askCount(pre) { mem.ask = 'count'; return out(pre + T('Bạn đi mấy người?', 'How many people?'), { chips: [1, 2, 3, 4].map(n => chip(n + T(' người', n > 1 ? ' people' : ' person'))) }); }
    function askLogin(say, resume) { mem.ask = 'login'; mem.resume = resume; return out(say, { chips: [chip(T('Đăng nhập', 'Log in'), T('Đăng nhập', 'log in'))].concat(F() && F().seats ? [chip(T('Đổi ghế khác', 'Different seats'))] : back()) }); }
    function findShows(pre) {
      const s = F(), t = s.time || {}, a = { date: s.date || ctx.today, days: s.days || 1 };
      if (s.movie) a.movie_key = s.movie;
      if (s.cinema) a.cinema_id = s.cinema; else if (s.city) a.city = s.city;
      if (t.from) a.from_time = t.from; if (t.to) a.to_time = t.to; if (t.near) a.near_time = t.near;
      if (s.format) a.format = s.format;
      if (s.count) a.min_seats = Math.min(8, s.count);
      if (s.maxPrice) a.max_price = s.maxPrice;
      return run({ kind: 'shows' }, [{ name: 'find_showtimes', args: a }], pre.trim());
    }
    function findSeats(pre, avoid) {
      const s = F();
      return run({ kind: 'seats' }, [{ name: 'suggest_seats', args: { showtime_id: s.show ? s.show.id : s.showId, count: s.count, seat_type: s.seatType || 'any', ...seatPlace(s.position), ...(avoid && avoid.length ? { avoid } : {}) } }], pre.trim());
    }
    function openSeats(pre) { const s = F(); return run({ kind: 'opened', own: true }, [{ name: 'open_booking', args: { showtime_id: s.show ? s.show.id : s.showId, step: 'seats', seats: s.want } }], pre.trim()); }
    const seatPlace = (v) => (/^row:/.test(v || '') ? { position: 'best', row: v.slice(4) } : { position: v || 'best' });
    function start(p) { mem.frame = {}; mem.options = []; mem.ask = ''; fill(p); const s = F(); if (mem.pos && !s.position) s.position = mem.pos; if (mem.voucher) { s.voucher = s.voucher || mem.voucher; mem.voucher = ''; } if (!s.movie && !p.genre && p.age == null && ctx.page && ctx.page.movie && !p.movies) s.movie = ctx.page.movie; if (!p.movie && !p.cinema && !p.city && !p.date && !p.time && ctx.page && ctx.page.showtime) { s.showId = ctx.page.showtime; if (ctx.page.seats && ctx.page.seats.length && !p.count && !p.seats) s.want = ctx.page.seats; } return p; }

    function pickShow(o, lead) { const s = F(); s.show = o; s.showId = ''; s.movie = o.movie_key; mem.movie = o.movie_key; mem.options = []; mem.ask = ''; return advance(lead); }

    function onShows(r) {
      const s = F() || (mem.frame = {}), d = r.data, browse = mem.wait && mem.wait.browse;
      let list = d.showtimes || [], lead = '';
      if (s.genre || s.age != null) { const okKeys = moviePool(s).map(m => m.key); const f = list.filter(x => okKeys.includes(x.movie_key)); if (f.length) { list = f; const one = new Set(f.map(x => x.movie_key)); if (!s.movie && one.size === 1 && d.total > d.showtimes.length) { s.movie = f[0].movie_key; return findShows(''); } d.total = f.length; } else if (list.length) { const pool = moviePool(s); lead = T('Khung giờ đó không có phim đúng loại này. ', 'No matching movie at that time. '); if (pool.length && !s.movie) { mem.ask = 'movie'; mem.options = pool.map(m => ({ key: m.key })); return out(lead + T('Các phim đúng loại đang chiếu:', 'Matching movies now showing:'), { cards: movieCards(pool) }); } } }
      const alt = !list.length;
      if (alt) {
        list = d.alternatives || [];
        if (s.format && (!list.length || d.relaxed === 'format')) { const f = s.format; s.format = ''; mem.ask = 'movie'; mem.options = moviePool({}).map(m => ({ key: m.key })); return out(T(`Web chưa mở bán suất **${f}** nào phù hợp. Các phim đang chiếu:`, `There are no matching **${f}** showtimes on sale. Now showing:`), { cards: movieCards(moviePool({})) }); }
        if (!list.length) { mem.ask = s.movie ? 'movie' : ''; const n = s.movie && name(movieBy(s.movie)); s.movie = ''; return out(T(n ? `Tuần này **${n}** chưa có suất nào còn bán ở nơi bạn chọn. Bạn chọn phim khác nhé?` : 'Mình chưa tìm thấy suất nào còn bán theo yêu cầu này.', n ? `**${n}** has no showtimes left there this week. Pick another movie?` : 'I could not find any showtimes for that.'), { cards: movieCards(moviePool({})) }); }
        const why = { time: T('Khung giờ đó hết suất, gần nhất có:', 'Nothing at that time. The closest are:'), cinema: T('Rạp đó không có suất khớp, rạp khác có:', 'That cinema has no match. Others have:'), city: T('Nơi bạn chọn không có suất, chỗ khác có:', 'Nothing there. Other places have:'), date: T('Ngày đó hết suất, ngày gần nhất có:', 'Nothing that day. The nearest day has:'), format: T('Không có suất đúng định dạng, có các suất này:', 'No showtime in that format. These are available:') };
        lead = why[d.relaxed] || T('Không có suất đúng yêu cầu, gần nhất có:', 'No exact match. The closest are:');
      }
      const s0 = list[0], one = new Set(list.map(x => x.movie_key)).size === 1;
      if (!alt && !browse && one) {
        const same = s.time && s.time.near ? list.filter(x => x.time === s.time.near) : [];
        if (same.length === 1 || (same.length && s.auto)) return pickShow(same[0], T(`Mình lấy suất ${showLine(same[0])}.`, `I picked ${showLine(same[0])}.`));
        if (list.length === 1 || s.auto) return pickShow(s0, T(list.length === 1 ? `Chỉ còn một suất: ${showLine(s0)}.` : `Mình chọn suất ${showLine(s0)}, còn ${s0.seats_free} ghế.`, list.length === 1 ? `Only one showtime left: ${showLine(s0)}.` : `I picked ${showLine(s0)}, ${s0.seats_free} seats left.`));
      }
      // Ưu tiên giờ rải đều thay vì sáu suất sát nhau
      const firsts = {}, top = one || alt ? spread(list, 6) : list.filter(x => !firsts[x.movie_key] && (firsts[x.movie_key] = 1)).slice(0, 8);
      mem.options = top; mem.ask = 'show';
      if (one) mem.movie = s0.movie_key;
      const where = s.cinema && cinemaBy(s.cinema) ? cinemaBy(s.cinema).name : s.city || '';
      if (!alt && s.time && s.time.near && s.time.exact && list[0].time !== s.time.near) lead += T(`Không có suất đúng ${s.time.near}. `, `Nothing at exactly ${s.time.near}. `);
      const say = alt ? lead : lead + (one ? T(`**${s0.movie}** ${dayText(s, d.date)}${where ? ' ở ' + where : ''} có ${d.total} suất. Bạn chọn suất nào?`, `**${s0.movie}** has ${d.total} showtimes ${dayText(s, d.date)}${where ? ' at ' + where : ''}. Which one?`) : T(`${Cap(dayText(s, d.date))}${where ? ' ở ' + where : ''} có các phim này, bấm giờ để chọn suất hoặc nhắn tên phim để xem đủ giờ:`, `${Cap(dayText(s, d.date))}${where ? ' at ' + where : ''}: tap a time, or type a movie name to see all its showtimes:`));
      return out(say, { cards: [{ type: 'shows', items: top }], chips: [chip(T('Chọn giúp mình', 'Pick one for me')), chip(T('Muộn hơn', 'Later')), chip(T('Đổi rạp', 'Change cinema'))] });
    }
    function spread(l, n) { if (l.length <= n) return l; if (F() && F().time && F().time.near) return l.slice(0, n); const o = []; for (let i = 0; i < n; i++) o.push(l[Math.round(i * (l.length - 1) / (n - 1))]); return [...new Set(o)]; }

    function onSeats(r) {
      const s = F() || (mem.frame = {}), d = r.data;
      s.show = d.showtime; s.showId = ''; s.seats = d.seats; s.seatTotal = d.seat_total; s.movie = d.showtime.movie_key; mem.movie = s.movie;
      s.note = [d.note === 'row_full' ? T('Hàng bạn muốn không còn đủ chỗ liền nhau nên mình lấy hàng khác.', 'The row you asked for has no seats together, so I took another.') : '', d.note === 'type_full' ? T('Loại ghế bạn muốn đã hết chỗ liền nhau nên mình lấy ghế khác.', 'That seat type has no seats together, so I took others.') : '', !d.together && d.seats.length > 1 ? T('Phòng không còn đủ ghế liền nhau nên nhóm bạn ngồi hai chỗ gần nhau.', 'There are not enough seats together, so your group is split into two nearby spots.') : ''].filter(Boolean).join(' ');
      return run({ kind: 'opened' }, [{ name: 'open_booking', args: { showtime_id: s.show.id, step: 'seats', seats: s.seats } }]);
    }

    // ------------------------------------------------ Kết quả công cụ
    function onResults(results) {
      const w = mem.wait || {}, last = results[results.length - 1] || {}, bad = results.find(r => !r.ok);
      mem.wait = null;
      if (w.kind === 'plan') { const r = Plan.next(mem, results, ctx, kit); if (r) return r; }
      if (bad) return onError(bad, w);
      const d = last.data || {};
      switch (w.kind) {
        case 'shows': return onShows(last);
        case 'seats': return onSeats(last);
        case 'opened': {
          const s = F();
          if (!s) return out(T('Mình mở trang rồi đó.', 'The page is open.'));
          if (w.own) { s.seats = s.want; s.count = s.want.length; s.show = d.showtime || s.show; s.seatTotal = d.seat_total; s.showId = ''; s.movie = s.show && s.show.movie_key; }
          const say = T(`Mình chọn ghế **${s.seats.join(', ')}**, suất ${showLine(s.show)}${s.seatTotal ? ', tiền ghế ' + vnd(s.seatTotal) : ''}.`, `I selected seats **${s.seats.join(', ')}** for ${showLine(s.show)}${s.seatTotal ? ', seats ' + vnd(s.seatTotal) : ''}.`) + (s.note ? ' ' + s.note : '');
          s.note = '';
          const r = advance(say);
          if (mem.ask === 'combo') r.chips.push(chip(T('Đổi ghế khác', 'Different seats')));
          return r;
        }
        case 'order': {
          mem.frame = null; mem.ask = ''; mem.order = d.code;
          if (mem.queue) { const r = Plan.queued(mem, ctx, kit); r.say = T(`Đơn **${d.code}** đã giữ ghế ${d.seats.join(', ')}, cần trả **${vnd(d.total)}** trong ${d.hold_minutes} phút.`, `Order **${d.code}** holds seats ${d.seats.join(', ')}; pay **${vnd(d.total)}** within ${d.hold_minutes} minutes.`) + (r.say ? ' ' + r.say : ''); return r; }
          return out(T(`Đơn **${d.code}** đã giữ ghế ${d.seats.join(', ')} trong ${d.hold_minutes} phút. Bạn quét mã trên trang này để chuyển **${vnd(d.total)}**, giữ nguyên nội dung chuyển khoản. Vé tự hiện khi tiền về.`, `Order **${d.code}** holds seats ${d.seats.join(', ')} for ${d.hold_minutes} minutes. Scan the code on this page to pay **${vnd(d.total)}** and keep the transfer message as is. Your ticket appears once the money arrives.`), { chips: [chip(T('Đã nhận tiền chưa?', 'Has the money arrived?'), T('Kiểm tra đơn ' + d.code, 'check order ' + d.code)), chip(T('Hủy đơn này', 'Cancel this order'))] });
        }
        case 'orders': return onOrders(d, w.then);
        case 'status': return onStatus(d);
        case 'refund': return onRefund(d);
        case 'cancelled': { const o = d; return out(o.status === 'CANCELLED' ? T(`Mình đã hủy đơn **${o.code}** và nhả ghế.`, `Order **${o.code}** is cancelled and the seats are released.`) : T(`Mình đã hủy vé đơn **${o.code}**. ${o.refunds && o.refunds.length ? 'Tiền hoàn ' + vnd(o.refunds[o.refunds.length - 1].amount) + ' đang được xử lý, xem tiến độ ngay trên trang này.' : ''}`, `Ticket order **${o.code}** is cancelled. ${o.refunds && o.refunds.length ? 'Your refund of ' + vnd(o.refunds[o.refunds.length - 1].amount) + ' is being processed; track it on this page.' : ''}`), { chips: o.refunds && o.refunds.some(x => x.needs_form) ? [chip(T('Nhập tài khoản nhận tiền', 'Enter refund account'), T('mở trang nhận tiền hoàn', 'open refund form'))] : [chip(T('Đặt vé khác', 'Book another'), T('Đặt vé', 'book tickets'))] }); }
        case 'reported': mem.order = d.order ? d.order.code : mem.order; return out(d.message, { chips: d.order && d.order.has_ticket ? [chip(T('Mở vé', 'Open ticket'), T('Mở vé ' + d.order.code, 'open ticket ' + d.order.code))] : [chip(T('Xem đơn', 'View order'), T('Kiểm tra đơn ' + mem.order, 'check order ' + mem.order))] });
        case 'resent': return out(T(`Mình đã gửi lại vé tới ${d.email}. Bạn xem cả mục Thư rác nhé.`, `I resent the ticket to ${d.email}. Check your spam folder too.`));
        case 'ticketed': mem.support = null; return out(T(`Mình đã gửi yêu cầu, mã phiếu **${d.ticket_code}**. Nhân viên trả lời từ 08:00 đến 22:00, bạn xem ở Trung tâm hỗ trợ.`, `Request sent, ticket **${d.ticket_code}**. Staff reply from 08:00 to 22:00 in the Help center.`), { chips: [chip(T('Xem phiếu hỗ trợ', 'My support requests'))] });
        case 'support_list': return out(d.tickets.length ? T('Phiếu hỗ trợ của bạn:', 'Your support requests:') + '\n' + d.tickets.map(t => `• **${t.code}** ${t.about}: ${t.status}${t.last_reply ? '. ' + T('Nhân viên: ', 'Staff: ') + t.last_reply : ''}`).join('\n') : T('Bạn chưa có phiếu hỗ trợ nào.', 'You have no support requests.'), { chips: [chip(T('Gặp nhân viên', 'Talk to staff'))] });
        case 'points': return out(T(`Bạn có **${String(d.balance).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} điểm** (bằng ${vnd(d.value)}), hạng **${d.tier}**, mỗi tháng tự hủy được ${d.cancels} lần${d.cancels_left == null ? '' : ', tháng này còn ' + d.cancels_left}.`, `You have **${d.balance} points** (worth ${vnd(d.value)}), tier **${d.tier}**, with ${d.cancels} self-cancellations a month.`) + (d.next_tier ? ' ' + T(`Chi thêm ${vnd(d.next_tier.need)} trong năm nay là lên ${d.next_tier.label}.`, `Spend ${vnd(d.next_tier.need)} more this year to reach ${d.next_tier.label}.`) : '') + (d.expiring_soon ? ' ' + T(`${d.expiring_soon} điểm sắp hết hạn.`, `${d.expiring_soon} points expire soon.`) : ''), { chips: F() ? back() : [chip(T('Đặt vé', 'Book tickets'))] });
        case 'prices': return onPrices(d);
        case 'offers': mem.ask = ''; return out(d.posts.length ? T('Ưu đãi và tin đang có:', 'Current offers and news:') + '\n' + d.posts.slice(0, 5).map(x => `• **${x.title}**${x.summary ? ': ' + x.summary : ''}`).join('\n') : T('Hiện chưa có chương trình nào.', 'No offers right now.'), { chips: [chip(T('Mở trang Ưu đãi', 'Open offers page'), T('mở trang ưu đãi', 'open offers')), chip(T('Đặt vé', 'Book tickets'))] });
        case 'voucher': { if (F()) { F().voucher = d.code; if (F().comboDone && F().seats) return advance(T(`Mã **${d.code}** dùng được.`, `Code **${d.code}** works.`)); } else mem.voucher = d.code; return out(T(`Mã **${d.code}** dùng được${d.label ? ': ' + d.label : ''}. Mình sẽ nhập mã này khi đặt đơn.`, `Code **${d.code}** works${d.label ? ': ' + d.label : ''}. I will apply it to your order.`), { chips: F() ? back() : [chip(T('Đặt vé', 'Book tickets'))] }); }
        case 'info': return onInfo(d, w.about);
        case 'page': return out([d.title ? `**${d.title}**` : '', summary(d.text)].filter(Boolean).join('\n') || T('Trang này chưa có nội dung.', 'This page has no content yet.'), { chips: (d.elements || []).filter(e => e.kind === 'button' && e.label && e.label.length < 28).slice(0, 3).map(e => chip(e.label, T('bấm nút ', 'click ') + e.label)) });
        case 'did': return out(w.say || T('Xong rồi.', 'Done.'), { chips: w.chips || back() });
        default: return out(w.say || T('Xong rồi.', 'Done.'));
      }
    }
    const summary = (t) => { const s = String(t || '').replace(/\s+/g, ' '); return s.length > 420 ? s.slice(0, 420).replace(/\s\S*$/, '') + '…' : s; };
    function onError(r, w) {
      mem.queue = null;
      // Máy chủ bận khi chỉ đọc dữ liệu: đợi một nhịp rồi thử lại một lần
      if (r.code === 'busy' && !w.again && READ.includes(r.name)) return run({ ...w, again: true }, [{ name: r.name, args: r.args, wait: 2000 }]);
      // Trang tải lại giữa lúc đặt đơn: xem đơn gần nhất, không đặt lại kẻo thành hai đơn
      if (w.kind === 'order' && r.code === 'unknown') { mem.frame = null; mem.ask = ''; return run({ kind: 'orders' }, [{ name: 'my_orders', args: {} }], T('Mình chưa rõ đơn đã tạo xong chưa nên kiểm tra lại trước, không đặt trùng.', 'I am not sure the order went through, so I am checking before trying again.')); }
      if (r.declined) { if (w.kind === 'order') { mem.ask = 'review'; return out(T('Mình chưa đặt gì cả. Bạn muốn sửa chỗ nào?', 'Nothing was ordered. What would you like to change?'), { chips: [chip(T('Đổi ghế khác', 'Different seats')), chip(T('Đổi suất', 'Change showtime')), chip(T('Nhập mã giảm giá', 'Add a voucher')), chip(T('Đặt đơn', 'Place order')), chip(T('Thôi không đặt nữa', 'Stop booking'))] }); } return out(T('Mình dừng lại, chưa làm gì cả.', 'Stopped. Nothing was changed.'), { chips: back() }); }
      if (r.code === 'need_login') return askLogin(T('Việc này cần đăng nhập. Bạn đăng nhập xong mình làm tiếp ngay.', 'Please log in first; I will continue right after.'), F() && w.kind === 'order' ? { type: 'frame' } : { type: 'calls', wait: w, calls: [{ name: r.name, args: r.args }] });
      if (r.code === 'need_phone') { mem.resume = { type: 'frame' }; return out(T('Tài khoản của bạn chưa có số điện thoại nên chưa đặt vé được. Bạn thêm số ở trang Tài khoản rồi nhắn "tiếp" nhé.', 'Your account needs a phone number before ordering. Add it under My account, then say "continue".'), { chips: [chip(T('Mở Tài khoản', 'Open My account'), T('mở trang tài khoản', 'open account')), chip(T('Tiếp', 'Continue'), T('đặt vé tiếp', 'continue booking'))] }); }
      if (r.code === 'need_phone_number') { mem.ask = 'phone'; return out(T('Bạn cho mình số điện thoại để nhân viên liên hệ.', 'Please give me a phone number so staff can reach you.')); }
      const s = F();
      if (s && (w.kind === 'order' || w.kind === 'seats' || w.kind === 'opened')) {
        if (r.code === 'conflict' && /gh[eế]/i.test(r.error)) { const old = s.seats || s.want; s.seats = null; s.want = null; s.count = s.count || (old || []).length; return findSeats(T('Ghế vừa có người giữ mất, mình tìm ghế khác.', 'Those seats were just taken. Finding others.')); }
        if (r.code === 'no_seat') { s.want = null; s.seats = null; if (!s.count) mem.ask = 'count'; return out(r.error + '. ' + T('Bạn chọn ghế khác, hoặc để mình chọn giúp.', 'Pick other seats, or let me choose.'), { chips: [chip(T('Chọn giúp mình', 'Pick for me'), T('chọn giúp 2 ghế', 'dat ve 2 ghe'))] }); }
        if (r.code === 'sold_out') { const left = r.free ? r.free.standard + r.free.vip + r.free.sweetbox * 2 : 0; s.show = null; s.showId = ''; mem.ask = 'show'; return out(T(`Suất này chỉ còn ${left} chỗ, không đủ cho ${s.count} người. Bạn đổi suất khác nhé?`, `Only ${left} places left, not enough for ${s.count}. Try another showtime?`), { chips: [chip(T('Tìm suất khác', 'Find another showtime'), T('đổi suất', 'change showtime'))] }); }
        if (/voucher|gi[aả]m gi[aá]/i.test(r.error) && s.voucher) { s.voucher = ''; mem.ask = 'review'; return out(r.error + ' ' + T('Mình đặt đơn không dùng mã nhé?', 'Shall I order without the code?'), { chips: [chip(T('Đặt đơn', 'Place order')), chip(T('Nhập mã khác', 'Another code'), T('nhập mã giảm giá', 'voucher'))] }); }
      }
      if (w.kind === 'voucher') { if (s) s.voucher = ''; return out(r.error, { chips: back() }); }
      if (r.code === 'busy') return out(T('Hệ thống đang bận, bạn đợi một phút rồi nhắn lại nhé.', 'The system is busy. Please try again in a minute.'), { chips: back() });
      if (r.code === 'not_found' && r.nearby && r.nearby.length) return out(r.error + '. ' + T('Trang này có:', 'This page has:'), { chips: r.nearby.filter(x => x.length < 30).slice(0, 5).map(x => chip(x, T('bấm nút ', 'click ') + x)) });
      if (r.name === 'order_status') { mem.ask = 'code'; mem.then = 'order_status'; return out(T('Mình không tìm thấy đơn này. Mã đơn bắt đầu bằng BC, bạn xem lại trong email hoặc trang Tài khoản giúp mình.', 'I could not find that order. Codes start with BC; check your email or My account.')); }
      if (w.kind === 'ticketed') return run({ kind: 'did', say: T('Mình chưa gửi thẳng được nên đã mở sẵn biểu mẫu và điền phần mô tả. Bạn kiểm tra rồi bấm Gửi yêu cầu nhé.', 'I could not send it directly, so I opened the form and filled in the details. Please check it and press Send.') }, [{ name: 'open_page', args: { page: 'support' } }, { name: 'fill', args: { label: T('Mô tả sự cố', 'Description'), value: r.args.description } }]);
      return out(T('Chưa làm được: ', 'That did not work: ') + r.error, { chips: back().concat([chip(T('Gặp nhân viên', 'Talk to staff'))]) });
    }

    // ------------------------------------------------ Đơn, hoàn tiền
    const orderChips = (o) => [o.has_ticket ? chip(T('Mở vé', 'Open ticket'), T('Mở vé ', 'open ticket ') + o.code) : null, o.has_ticket ? chip(T('Gửi lại vé', 'Resend ticket'), T('Gửi lại vé ', 'resend ticket ') + o.code) : null, o.status === 'PENDING' ? chip(T('Trả tiền', 'Pay now'), T('Mở trang thanh toán ', 'open payment ') + o.code) : null, o.status === 'PENDING' || (o.has_ticket && o.cancel_until && Date.parse(o.cancel_until) > nowMs) ? chip(T('Hủy đơn', 'Cancel order'), T('Hủy đơn ', 'cancel order ') + o.code) : null, ['PENDING', 'EXPIRED', 'FAILED'].includes(o.status) ? chip(T('Đã trả tiền mà chưa có vé', 'I paid but have no ticket'), T('Đã chuyển tiền mà chưa có vé đơn ', 'paid but no ticket ') + o.code) : null].filter(Boolean);
    const orderLine = (o) => `**${o.code}** ${o.movie || T('Bắp nước', 'Snacks')}${o.show ? ', ' + o.show : ''}${o.seats ? ', ' + T('ghế ', 'seats ') + o.seats : ''}: ${o.status_label}`;
    function onOrders(d, then) {
      if (then === 'again') {   // đặt lại như đơn gần nhất: cùng phim (còn chiếu), cùng rạp, cùng số ghế
        const o = (d.orders || []).find(x => x.movie); mem.frame = {}; const f = F();
        if (!o) return advance(T('Bạn chưa có đơn vé nào, mình đặt mới nhé.', 'You have no ticket orders yet, so let us start fresh.'));
        const mv = movies.find(m => [m.title, m.shortTitle].includes(o.movie)), cn = cinemas.find(c => c.name === o.cinema);
        f.count = Math.min(8, String(o.seats).split(',').reduce((n, x) => n + (x.trim() ? (x.includes('-') ? 2 : 1) : 0), 0)) || 0; if (cn) f.cinema = cn.id;
        if (mv && (mv.status || 'NOW') === 'NOW') f.movie = mv.key;
        const over = mem.over; mem.over = null; if (over) { if (over.countBy) over.count = Math.max(1, (f.count || 1) + over.countBy); fill(over); }
        if (o.show_at && !f.time) f.time = { near: new Date(Date.parse(o.show_at) + 7 * 36e5).toISOString().slice(11, 16), exact: true };   // không dặn giờ thì tìm đúng giờ cũ
        return advance(f.movie ? T(`Lần trước bạn xem **${o.movie}**, ${f.count} ghế${cn ? ' ở ' + cn.name : ''}.`, `Last time: **${o.movie}**, ${f.count} seats${cn ? ' at ' + cn.name : ''}.`) : T(`Lần trước bạn đặt ${f.count} ghế${cn ? ' ở ' + cn.name : ''}, phim đó đã ngừng chiếu.`, `Last time you booked ${f.count} seats${cn ? ' at ' + cn.name : ''}; that movie is no longer showing.`));
      }
      const l = d.orders || [];
      const when = T(' Khi có khoản hoàn, tiền về trong 3 đến 7 ngày làm việc và bạn xem được từng bước ở trang đơn.', ' When there is one, the money arrives in 3 to 7 working days and the order page shows each step.');
      if (!l.length && then === 'refund') return out(T('Tài khoản của bạn chưa có khoản hoàn nào.', 'You have no refunds.') + when);
      if (!l.length) return out(T('Tài khoản của bạn chưa có đơn nào.', 'You have no orders yet.'), { chips: [chip(T('Đặt vé', 'Book tickets'))] });
      const pool = then === 'cancel' ? l.filter(o => o.status === 'PENDING' || (o.has_ticket && o.cancel_until && Date.parse(o.cancel_until) > nowMs)) : then === 'paid' ? l.filter(o => ['PENDING', 'EXPIRED', 'FAILED', 'CANCELLED'].includes(o.status)) : then === 'refund' ? l.filter(o => (o.refunds || []).length) : then === 'resend' || then === 'ticket' ? l.filter(o => o.has_ticket) : l;
      if (then && !pool.length) return out({ cancel: T('Bạn không có đơn nào hủy được lúc này. Vé chỉ hủy được trước giờ chiếu ít nhất 45 phút.', 'You have no order that can be cancelled now. Tickets can be cancelled up to 45 minutes before the show.'), paid: T('Các đơn của bạn đều đã có vé hoặc đã hoàn tiền.', 'All your orders already have tickets or refunds.'), refund: T('Bạn không có khoản hoàn tiền nào.', 'You have no refunds.') + when, resend: l.some(o => o.status === 'PENDING') ? T(`Đơn **${l.find(o => o.status === 'PENDING').code}** chưa thanh toán nên chưa có vé để gửi. Trả tiền xong vé tự gửi qua email.`, `Order **${l.find(o => o.status === 'PENDING').code}** is unpaid, so there is no ticket to resend yet.`) : T('Bạn chưa có vé nào để gửi.', 'You have no tickets to resend.'), ticket: T('Bạn chưa có vé nào.', 'You have no tickets yet.') }[then], { chips: [chip(T('Đơn của mình', 'My orders'))] });
      if (then && pool.length === 1) return orderDo(then, pool[0].code, pool[0]);
      if (then) { mem.ask = 'order'; mem.then = then; mem.options = pool.slice(0, 5).map(o => ({ code: o.code })); return out(T('Bạn chọn đơn nào?', 'Which order?') + '\n' + pool.slice(0, 5).map(o => '• ' + orderLine(o)).join('\n'), { chips: pool.slice(0, 5).map(o => chip(o.code)) }); }
      mem.order = l[0].code; mem.ask = 'order'; mem.then = 'order_status'; mem.options = l.map(o => ({ code: o.code }));
      return out(T(`Bạn có ${d.count} đơn, gần nhất:`, `You have ${d.count} orders. Latest:`) + '\n' + l.slice(0, 4).map(o => '• ' + orderLine(o)).join('\n'), { chips: orderChips(l[0]).slice(0, 3).concat(l.length > 1 ? [chip(T('Mở trang Tài khoản', 'Open My account'), T('mở trang tài khoản', 'open account'))] : []) });
    }
    function onStatus(o) {
      mem.order = o.code; mem.ask = '';
      let more = o.status_sublabel || '';
      if (o.status === 'PENDING') more = o.remaining_amount && o.paid_amount ? T(`Đã nhận ${vnd(o.paid_amount)}, còn thiếu **${vnd(o.remaining_amount)}**.`, `Received ${vnd(o.paid_amount)}, still missing **${vnd(o.remaining_amount)}**.`) : T(`Chưa thấy tiền về. Còn ${Math.floor(o.seconds_left / 60)} phút ${o.seconds_left % 60} giây giữ ghế.`, `No payment yet. ${Math.floor(o.seconds_left / 60)} min ${o.seconds_left % 60} s left on the hold.`);
      else if (o.has_ticket) more = T('Vé đã sẵn sàng, đưa mã vạch khi vào rạp.', 'Your ticket is ready; show the barcode at the door.');
      return out(orderLine(o) + '. ' + more, { chips: orderChips(o) });
    }
    function onRefund(o) {
      mem.order = o.code;
      const r = (o.refunds || []).slice(-1)[0];
      if (!r) return out(T(`Đơn **${o.code}** không có khoản hoàn nào (${o.status_label}).`, `Order **${o.code}** has no refund (${o.status_label}).`), { chips: orderChips(o) });
      return out(r.status === 'DONE' ? T(`Đã chuyển hoàn **${vnd(r.amount)}** cho đơn ${o.code}.`, `**${vnd(r.amount)}** has been refunded for order ${o.code}.`) : T(`Khoản hoàn **${vnd(r.amount)}** của đơn ${o.code} đang ở bước **${r.step}**. ${r.needs_form ? 'Bạn cần nhập tài khoản nhận tiền thì mới chuyển được.' : 'Tiền thường về sau 3 đến 7 ngày làm việc.'}`, `The **${vnd(r.amount)}** refund for ${o.code} is at step **${r.step}**. ${r.needs_form ? 'Please enter the account to receive it.' : 'It usually arrives in 3 to 7 business days.'}`), { chips: r.needs_form ? [chip(T('Nhập tài khoản nhận tiền', 'Enter refund account'), T('mở trang nhận tiền hoàn', 'open refund form'))] : [chip(T('Xem đơn', 'View order'), T('mở đơn ', 'open order ') + o.code)] });
    }
    function orderDo(what, code, o) {
      mem.order = code; mem.ask = ''; mem.then = '';
      if (what === 'cancel') return run({ kind: 'cancelled' }, [{ name: 'cancel_order', args: { code } }]);
      if (what === 'paid') return run({ kind: 'reported' }, [{ name: 'report_payment', args: { code } }]);
      if (what === 'resend') return run({ kind: 'resent' }, [{ name: 'resend_ticket', args: { code } }]);
      if (what === 'refund') return run({ kind: 'refund' }, [{ name: 'order_status', args: { code } }]);
      if (what === 'ticket') return run({ kind: 'did', say: T('Vé của bạn đây.', 'Here is your ticket.') }, [{ name: 'open_page', args: { page: 'ticket', id: code } }]);
      if (what === 'refund_form') return run({ kind: 'did', say: T('Bạn nhập tài khoản nhận tiền ở đây. Số tài khoản là thông tin riêng nên bạn tự điền nhé.', 'Enter your refund account here. It is private, so please type it yourself.') }, [{ name: 'open_page', args: { page: 'refund_form', id: code } }]);
      if (what === 'payment') return run({ kind: 'did', say: T('Bạn quét mã trên trang này để chuyển tiền.', 'Scan the code on this page to pay.') }, [{ name: 'open_page', args: { page: 'payment', id: code } }]);
      if (what === 'open') return run({ kind: 'did', say: T('Đây là trang theo dõi đơn.', 'Here is the order page.') }, [{ name: 'open_page', args: { page: 'order', id: code } }]);
      return o && o.status ? onStatus(o) : run({ kind: 'status' }, [{ name: 'order_status', args: { code } }]);
    }
    function withOrder(what, p) {
      const code = p.code || (p.thisOrder || (!ctx.loggedIn && !p.code) ? (ctx.page && ctx.page.order) || mem.order : '') || (ctx.page && ctx.page.order) || '';
      if (code) return orderDo(what, code);
      if (!ctx.loggedIn && ['refund', 'paid', 'order_status'].includes(what)) { mem.ask = 'code'; mem.then = what; return out(T('Bạn gửi mình mã đơn (bắt đầu bằng BC) hoặc đăng nhập để mình tự tìm.', 'Send me the order code (starts with BC), or log in and I will look it up.'), { chips: [chip(T('Đăng nhập', 'Log in'), T('Đăng nhập', 'log in'))] }); }
      return run({ kind: 'orders', then: what === 'order_status' ? '' : what }, [{ name: 'my_orders', args: {} }]);
    }

    function onPrices(d) {
      const rows = (d.rules || []).map(r => `• ${r.name}: ${T('thường', 'standard')} **${vnd(r.price_standard)}**, VIP ${vnd(r.price_vip)}, ${T('ghế đôi', 'couple')} ${vnd(r.price_sweetbox)}`);
      const t = Object.entries(d.ticket_types || {}).filter(([, x]) => x.off).map(([, x]) => `${x.label} -${vnd(x.off)}`);
      return out(T('Giá vé 2D mỗi ghế:', 'Ticket prices per seat:') + '\n' + rows.join('\n') + (t.length ? '\n' + T('Vé ưu đãi: ', 'Discounted tickets: ') + t.join(', ') + '.' : ''), { chips: back().concat([chip(T('Đặt vé', 'Book tickets')), chip(T('Mở trang Giá vé', 'Open prices page'), T('mở trang giá vé', 'open prices'))]) });
    }
    function onInfo(m, about) {
      mem.movie = m.key;
      const facts = [m.genre, m.duration_min ? m.duration_min + T(' phút', ' min') : '', m.age].filter(Boolean).join(', ');
      const say = about === 'people' ? T(`**${m.title}**: ${m.director ? 'đạo diễn ' + m.director : 'web chưa có tên đạo diễn'}${m.cast ? ', diễn viên ' + m.cast : ''}.`, `**${m.title}**: ${m.director ? 'directed by ' + m.director : 'director not listed'}${m.cast ? ', starring ' + m.cast : ''}.`)
        : about === 'facts' ? `**${m.title}**: ${facts}. ${m.age_note || ''}` : `**${m.title}** (${facts}). ${m.synopsis || T('Web chưa có tóm tắt phim này.', 'No synopsis yet.')}`;
      return out(say, { chips: [chip(T('Đặt vé phim này', 'Book this movie')), chip(T('Xem trailer', 'Watch trailer'), T('xem trailer phim này', 'trailer this movie'))].concat(back()) });
    }

    // ------------------------------------------------ Đồ nghề cho phần lập kế hoạch (js/betabot-plan.js)
    const kit = { mem, seatPlace, T, out, chip, vnd, name, movieBy, cinemaBy, movieCards, moviePool, advance, pickShow, fill, dayName, showLine, comboText, recCombo, askLogin, onError, onStatus, orderLine, orderChips, back, Cap,
      dots: (n) => String(n || 0).replace(/\B(?=(\d{3})+(?!\d))/g, '.'),
      dayPart: (o) => (o.from && o.to ? T(`từ ${o.from} đến ${o.to}`, `${o.from} to ${o.to}`) : o.from ? T('từ ' + o.from, 'from ' + o.from) : T('trước ' + o.to, 'before ' + o.to)),
      seatCount: (seats) => String(seats || '').split(',').reduce((n, x) => n + (x.trim() ? (x.includes('-') ? 2 : 1) : 0), 0),
      // Làm xong việc nhỏ thì xử lý phần còn lại của câu như một câu mới
      again: (rest, lead) => { mem.plan = null; const r = onUser(rest); r.say = [lead, r.say].filter(Boolean).join('\n'); return r; } };

    // ------------------------------------------------ Khách nhắn
    function onUser(text) {
      // "phim ngắn hơn" sau khi vừa hỏi về hai phim: thay bằng tên phim đó rồi hiểu như thường
      // Đang làm dở một câu dài mà thiếu rạp: có rạp rồi thì làm lại đúng câu đó
      if (mem.goal && mem.ask === 'place') { const g = mem.goal, q = NLU.parse(text, { movies, cinemas, combos: ctx.combos, today: ctx.today, nowMin: ctx.nowMin }); mem.goal = ''; if ((q.cinema || q.city) && !q.movie && !q.date && !q.time && !q.count && text.length < 40) { mem.frame = null; mem.ask = ''; text = g + ', ở ' + (q.cinema ? q.cinema.name : q.city); } }
      const pair = /(?:phim|bộ|bo|cái)\s+(ngắn|dài|ngan|dai)\s+(?:hơn|hon)/i.exec(text), two = (mem.recent || []).map(movieBy).filter(m => m && mins(m));
      if (pair && two.length > 1 && !/nào|nao/i.test(text)) { const l = two.slice(0, 2).sort((a, b) => mins(a) - mins(b)); text = text.replace(pair[0], 'phim ' + name(/^d/i.test(pair[1]) ? l[1] : l[0])); }
      const p = NLU.parse(text, { movies, cinemas, combos: ctx.combos, today: ctx.today, nowMin: ctx.nowMin });
      if (p.countBy && F() && F().count) p.count = Math.max(1, F().count + p.countBy); else if (p.countBy > 0) p.count = p.countBy;
      if (p.movie) mem.recent = [p.movie.key].concat((mem.recent || []).filter(k => k !== p.movie.key)).slice(0, 3);
      const lastAbout = mem.about; mem.about = null;
      if (lastAbout != null && p.movie && /^(the|con|vay)\b/.test(p.n) && p.n.split(' ').length < 10 && !p.date && !p.time && !p.count && !p.cinema) return movieInfo(p.movie.key, lastAbout);   // "thế suzume thì sao": hỏi tiếp đúng ý vừa hỏi
      const ask = mem.ask, has = (i) => p.intents.includes(i);
      if (!p.n) return out(T('Bạn nhắn giúp mình một câu nhé.', 'Please type a message.'), { chips: START });
      if (p.intent === 'stop') { mem.wait = null; return out(T('Mình dừng rồi.', 'Stopped.'), { chips: back() }); }
      if (p.quit && !(ask === 'combo' && /^thoi khoi$/.test(p.n)) && (F() || ask)) { mem.frame = null; mem.ask = ''; mem.options = []; return out(T('Mình bỏ phần đang đặt rồi. Bạn cần gì cứ nhắn.', 'I cleared the booking. Ask me anything else.'), { chips: START }); }

      if (/\b(khong|dung|thoi khong|thoi dung|khoan)( muon| can| phai| co)? huy\b/.test(p.n) && !/duoc|sao|neu/.test(p.n) && !p.movie && !p.count) { if (['order', 'code'].includes(ask)) { mem.ask = ''; mem.then = ''; } return out(T('Ok, mình không hủy gì cả, vé và đơn của bạn vẫn còn nguyên.', 'Okay, nothing is cancelled. Your tickets and orders are unchanged.'), { chips: back().concat([chip(T('Đơn của mình', 'My orders'))]) }); }

      // Đang chờ khách trả lời một câu hỏi cụ thể
      if (ask === 'code' || ask === 'order') {
        const pick = p.code || (p.number || p.ordinal ? (mem.options[(p.number || p.ordinal) - 1] || {}).code : '') || (p.yes && mem.options.length ? mem.options[0].code : '');
        if (pick && !(p.code && p.intent)) return orderDo(mem.then || 'order_status', pick);
        if (ask === 'code' && !p.intent && !hasSlot(p) && /\d{5,}/.test(text)) return out(T('Mã đơn bắt đầu bằng BC, ví dụ BC2610279854. Bạn xem lại giúp mình.', 'Order codes start with BC, e.g. BC2610279854. Please check.'));
      }
      if (ask === 'phone') { const ph = (/(?:\+84|0)[\d\s.-]{8,13}/.exec(text) || [''])[0].replace(/[\s.-]/g, ''); if (ph) { mem.support.phone = ph; return sendSupport(); } }
      if (ask === 'support' && !p.page && !['orders', 'book', 'movies', 'showtimes'].includes(p.intent)) { if (p.no) { mem.ask = ''; mem.support = null; return out(T('Ok, mình không gửi gì cả.', 'Okay, nothing was sent.'), { chips: START }); } if (String(text).trim().length < 10) return out(T('Bạn mô tả rõ hơn một chút (ít nhất 10 ký tự) để nhân viên hiểu nhé.', 'Please describe it in a bit more detail (at least 10 characters).')); mem.support = Object.assign({}, mem.support, { description: String(text).trim().slice(0, 900) }, p.code ? { order_code: p.code } : {}); return sendSupport(); }
      if (ask === 'voucher') { const c = /^[A-Za-z0-9_-]{3,20}$/.exec(String(text).trim()); if (c && !p.no) { mem.ask = ''; return run({ kind: 'voucher' }, [{ name: 'check_voucher', args: { code: c[0].toUpperCase() } }]); } if (p.no) { mem.ask = ''; if (F()) return advance(); } }
      if (ask === 'login' && (p.yes || (p.page && p.page.page === 'login'))) return run({ kind: 'did', say: T('Bạn đăng nhập ở trang này nhé, xong mình làm tiếp ngay.', 'Log in on this page and I will continue right after.'), chips: [] }, [{ name: 'open_page', args: { page: 'login' } }]);
      if (ask === 'open' && p.yes) { mem.ask = ''; return openPage(mem.openPage); }

      if (p.badDate) return out(T(`Không có ngày ${p.badDate.replace(/^(ngay|mung|mong) /, '').replace(' thang ', '/')}. Bạn chọn ngày khác giúp mình nhé.`, `There is no such date (${p.badDate}). Please pick another day.`), { chips: [chip(T('Hôm nay', 'Today')), chip(T('Ngày mai', 'Tomorrow'))] });
      if (p.page && !/\bxong\b.*(the nao|nhu nao|lam sao|lam gi)/.test(p.n) && !(p.page.cmd === 'open' && /^(schedule|cinemas|movie)$/.test(p.page.page) && (p.movie || p.date || p.cinema))) { const r = pageCommand(p); if (r) return r; }

      // Đang đặt vé: câu trả lời ngắn điền vào chỗ đang hỏi
      if (/thu may|ngay may|may gio roi|bay gio la may gio/.test(p.n) && !/chieu|suat|phim/.test(p.n)) return out(T(`Bây giờ là ${String(Math.floor(ctx.nowMin / 60)).padStart(2, '0')}:${String(ctx.nowMin % 60).padStart(2, '0')}, ${DOW.vi[new Date(ctx.today + 'T00:00:00Z').getUTCDay()]} ngày ${dmy(ctx.today)}.`, `It is ${String(Math.floor(ctx.nowMin / 60)).padStart(2, '0')}:${String(ctx.nowMin % 60).padStart(2, '0')}, ${DOW.en[new Date(ctx.today + 'T00:00:00Z').getUTCDay()]} ${dmy(ctx.today)}.`), { chips: F() ? back() : START });
      if (/dia chi|duong nao|chi duong/.test(p.n) && (p.cinema || !F())) return cinemaList(p);
      if (p.position && !p.movie && !p.count && !p.seats && !F() && /\bthich\b|\blan nao\b|\bluon ngoi\b|\bhay ngoi\b/.test(p.n)) { mem.pos = p.position; return out(T('Mình nhớ rồi, lần đặt nào mình cũng ưu tiên chỗ đó. Bạn muốn xem phim gì?', 'Noted. I will look for those seats every time. What would you like to watch?'), { cards: movieCards(moviePool({})) }); }
      if (!F() && !p.movie && /\bkhong (mua|dat|xem) nua\b/.test(p.n)) return out(T('Ok, mình không đặt gì cả. Bạn cần gì cứ nhắn.', 'Okay, nothing is booked. Ask me anything else.'), { chips: START });
      // Hỏi một phim cụ thể mà rạp không có: nói thẳng thay vì hỏi lại hay mở cả danh sách như không nghe thấy tên
      { const pl = NLU.plainOf(text), x = !p.movie && !p.movies && /\bphim (.{3,30}?) (?:co (?:chieu|dang chieu|khong|chua)|bao gio|khi nao|da chieu|chieu chua|chieu khi|dang chieu khong)/.exec(pl);
        if (x && !/\b(moi|hay|nao|gi|nay|do|kia|sap|dang|rap|beta|viet|nam|nuoc|tre|be|cho|the|loai|kinh|di|hoat|hinh|tinh|cam|hai|hanh|dong|vien|tuong|phu|de|long|tieng|dau|cuoi|suat|toi|sang|chieu|dem|mai|hom|tuan|thang|tet|le|cua|minh|2d|3d|imax)\b/.test(x[1])) return out(T('Beta chưa có phim đó trong danh sách phim đang chiếu và sắp chiếu. Đang chiếu có:', 'That movie is not on our now showing or coming soon list. Now showing:'), { cards: movieCards(moviePool({})) }); }
      { const r = Plan.begin(text, p, mem, ctx, kit); if (r) return r; }
      if (F()) { const r = inFrame(p, has); if (r) return r; }

      const faq = FAQ.find(([re]) => re.test(NLU.plainOf(text)) || re.test(p.n));
      if (faq && !p.code && !(has('book') && (p.movie || p.count) && faq[3] !== 'rent')) { if (faq[3]) { mem.ask = 'open'; mem.openPage = faq[3]; } return out(T(faq[1], faq[2]), { chips: (faq[3] ? [chip(T('Mở trang đó', 'Open it'), T('ok', 'ok'))] : []).concat(back()) }); }

      if (/(gia|ve|bao nhieu).*(ngay le|dip le)|(ngay le|dip le).*(gia|ve|bao nhieu)|(sinh vien|hssv|hoc sinh).*(giam|bao nhieu|uu dai)/.test(p.n) && !p.movie && !has('book')) return run({ kind: 'prices' }, [{ name: 'ticket_prices', args: {} }]);
      if (/đắt|mắc (quá|thế|vậy)/.test(p.text) || /too expensive/.test(p.n)) return run({ kind: 'prices' }, [{ name: 'ticket_prices', args: {} }]);
      if (p.combos && !p.movie && !p.date && !p.time && !p.cinema && !F() && !/\bve\b|\bghe\b|suat/.test(p.n) && /^(cho |dat |mua |lay |minh |toi |em |muon |giup )*(mua|dat|lay|cho)\b/.test(p.n)) return run({ kind: 'did', say: T('Mua riêng bắp nước thì bạn chọn món ở trang này rồi nhận ở quầy. Muốn mua kèm vé thì bạn cho mình biết phim.', 'To buy snacks alone, choose them on this page and pick them up at the counter. To add them to a ticket, tell me the movie.') }, [{ name: 'open_page', args: { page: 'snacks' } }]);
      if (/(combo|bap|nuoc|mon) .*(re|dat) nhat/.test(p.n) && !p.movie) { const l = Object.values(ctx.combos || {}).sort((a, b) => a.price - b.price), c = /dat nhat/.test(p.n) ? l[l.length - 1] : l[0]; if (c) return out(T(`${/dat nhat/.test(p.n) ? 'Đắt' : 'Rẻ'} nhất là **${c.name}**, ${vnd(c.price)}${c.desc ? ': ' + c.desc.replace(/\.$/, '') : ''}.`, `The ${/dat nhat/.test(p.n) ? 'most expensive' : 'cheapest'} is **${c.name}**, ${vnd(c.price)}${c.desc ? ': ' + c.desc.replace(/\.$/, '') : ''}.`), { chips: [chip(T('Mở trang Bắp nước', 'Open snacks page'), T('mở trang bắp nước', 'open snacks'))] }); }
      if ((p.combos || p.wantCombo) && /khong (mua |lay |can |dat )?ve\b|khong xem|mua rieng|(chi|moix) (mua|lay|can) (bap|nuoc|combo)/.test(p.n) && !p.movie) return run({ kind: 'did', say: T('Đây là trang mua bắp nước riêng. Bạn chọn món rồi nhận ở quầy.', 'This page sells snacks without tickets. Choose items and pick them up at the counter.') }, [{ name: 'open_page', args: { page: 'snacks' } }]);
      if (/(nhu|giong) (lan|hom) (truoc|roi)|dat lai (ve|nhu)|(nhu|giong) (cai )?(don|ve) (truoc|cu|roi|lan truoc)|same as last time|book again/.test(p.n)) { mem.over = { cinema: p.cinema, city: p.city, date: p.date, days: p.days, time: p.time, count: p.countBy ? 0 : p.count, countBy: p.countBy, noCombo: p.noCombo, combos: p.combos, seatType: p.seatType, position: p.position }; return run({ kind: 'orders', then: 'again' }, [{ name: 'my_orders', args: {} }]); }
      if (/(so sanh|khac (gi|nhau)|chenh).*ghe|ghe .*(so voix|khac (gi|nhau)|hon gi)/.test(p.n)) return run({ kind: 'prices' }, [{ name: 'ticket_prices', args: {} }]);
      if (p.format && !p.movie && !p.count) { start(p); F().days = p.days || 7; F().date = p.date || ctx.today; F().any = !p.cinema && !p.city; return findShows(''); }
      if (has('paid_no_ticket')) return withOrder('paid', p);
      if (has('resend')) return withOrder('resend', p);
      if ((has('cancel_info') || /khong huy duoc|\bve\b.*\bhoan\b.*(duoc|khong)|(duoc|co) hoan (tien |ve )?(khong|ko)|(duoc|co the) hoan ve/.test(p.n)) && !p.code) return out(T('Bạn tự hủy được vé mua trên web trước giờ chiếu ít nhất **45 phút**, khi chưa soát vé và chưa nhận bắp nước. Mỗi tháng hạng Thường hủy 2 lần, VIP 3, VVIP 4. Tiền hoàn về trong 3 đến 7 ngày làm việc.', 'You can cancel web tickets at least **45 minutes** before the show, if not scanned and snacks not collected. Per month: Regular 2 times, VIP 3, VVIP 4. Refunds take 3 to 7 business days.'), { chips: [chip(T('Hủy vé của mình', 'Cancel my ticket'))].concat(back()) });
      if (has('refund_status') && !/^huy /.test(p.n)) return withOrder('refund', p);
      if (has('cancel')) return withOrder('cancel', p);
      if (/\bmo (ve|don|trang thanh toan)\b|\bopen (ve|don|payment)\b/.test(p.n) && p.code) return orderDo(/thanh toan|payment/.test(p.n) ? 'payment' : /\bdon\b/.test(p.n) ? 'open' : 'ticket', p.code);
      if (/nhan tien hoan|refund form|hoan tien form/.test(p.n) && (p.code || mem.order)) return orderDo('refund_form', p.code || mem.order);
      if (/(ho tro|yeu cau).*(cua minh|phieu)|phieu ho tro|my support/.test(p.n)) return run({ kind: 'support_list' }, [{ name: 'my_support_tickets', args: {} }]);
      if (p.code) return orderDo('order_status', p.code);
      if (has('points') && !has('book')) return run({ kind: 'points' }, [{ name: 'member_points', args: {} }]);
      if (has('support')) { mem.ask = 'support'; mem.support = { category: /chuyen nham|sai noi dung|sai so tien/.test(p.n) ? 'WRONG_TRANSFER' : 'SERVICE' }; if (/thai do|ban qua|qua te|may lanh|dieu hoa|(mat|quen|roi) (do|dien thoai|vi|tui).{6,}|phan anh .{8,}|khieu nai .{12,}/.test(p.n)) { mem.support.description = String(text).trim(); return sendSupport(T('Mình rất tiếc về chuyện này.', 'I am sorry about this.')); } return out(T('Mình gửi giúp bạn yêu cầu tới nhân viên (trả lời 08:00 đến 22:00). Bạn kể chuyện gì đã xảy ra nhé.', 'I can send your request to staff (they reply 08:00 to 22:00). What happened?')); }
      if (has('orders') && !p.movie) return /\bve\b/.test(p.n) && /\bmo\b|ve dien tu|ma ve/.test(p.n) ? withOrder('ticket', p) : run({ kind: 'orders' }, [{ name: 'my_orders', args: {} }]);
      if (has('order_status') && !p.movie) return withOrder('order_status', p);
      if (p.voucher) return run({ kind: 'voucher' }, [{ name: 'check_voucher', args: { code: p.voucher } }]);
      if (has('voucher') && !has('book')) { mem.ask = 'voucher'; return out(T('Bạn gửi mã giảm giá cho mình kiểm tra nhé.', 'Send me the voucher code and I will check it.')); }
      if (has('offers')) return run({ kind: 'offers' }, [{ name: 'list_offers', args: {} }]);
      const mk = (p.movie && p.movie.key) || (p.thisMovie || has('trailer') || has('movie_info') ? (ctx.page && ctx.page.movie) || mem.movie : '');
      if (p.movie && !p.date && !p.time && !p.count && !p.cinema && /^(mo|vao|xem)( giup| cho)?( minh)?( trang)?( chi tiet)? (phim|trang)\b/.test(p.n)) { mem.movie = p.movie.key; return run({ kind: 'did', say: T(`Đây là trang phim **${name(p.movie)}**. Bạn muốn đặt vé thì nhắn mình.`, `This is **${name(p.movie)}**. Tell me if you want tickets.`), chips: [chip(T('Đặt vé phim này', 'Book this movie')), chip(T('Xem trailer', 'Watch trailer'))] }, [{ name: 'open_page', args: { page: 'movie', id: p.movie.key } }]); }
      if (has('change_show') && !F() && !hasSlot({ ...p, auto: false })) return /doix? rap/.test(p.n) ? cinemaList(p) : out(T('Vé đã mua thì mình tìm suất mới trước, có chỗ mới hủy vé cũ rồi đặt lại (hủy trước giờ chiếu ít nhất 45 phút). Bạn muốn đổi sang ngày nào, giờ nào?', 'For a ticket you already have, I first find a new showtime, then cancel the old one and rebook (at least 45 minutes before the show). Which day and time would you like?'), { chips: [chip(T('Đổi vé sang ngày mai', 'Move to tomorrow'), 'đổi vé của mình sang ngày mai'), chip(T('Đơn của mình', 'My orders'))] });
      if (p.movie && !p.date && !p.time && !p.count && !p.cinema && !has('book') && /phu de|long tieng|thuyet minh|ngon ngu|tieng (gi|viet|anh)/.test(p.n) && tongue(p.movie)) return out(`**${name(p.movie)}**: ${tongue(p.movie)}.`, { chips: [chip(T('Đặt vé phim này', 'Book this movie'), T('đặt vé ' + name(p.movie), 'book ' + name(p.movie)))] });
      if (has('trailer')) { if (!mk) return askMovie(T('Bạn muốn xem trailer phim nào?', 'Which trailer?')); mem.movie = mk; return run({ kind: 'did', say: T('Trailer đây, xem xong thích thì mình đặt vé giúp.', 'Here is the trailer. Want tickets after?'), chips: [chip(T('Đặt vé phim này', 'Book this movie'))] }, [{ name: 'open_page', args: { page: 'movie', id: mk } }, { name: 'click', args: { label: 'trailer' } }]); }
      if (/\bnhac\b|\bbao (minh )?khi\b|\bhen bao\b|remind/.test(p.n) && mk && !(has('book') && (p.count || p.time))) return run({ kind: 'did', say: T(`Mình sẽ báo qua email khi **${name(movieBy(mk))}** mở bán suất mới.`, `You will get an email when **${name(movieBy(mk))}** has new showtimes.`) }, [{ name: 'remind_movie', args: { movie_key: mk, on: !/dung|huy|bo|khong/.test(p.n) } }]);
      if (/yeu thich|luu phim|favou?rite/.test(p.n) && mk) { const on = !/\bbo\b|xoa|khong/.test(p.n); return run({ kind: 'did', say: on ? T(`Mình đã lưu **${name(movieBy(mk))}** vào phim yêu thích.`, `Saved **${name(movieBy(mk))}** to favorites.`) : T('Mình đã bỏ phim khỏi danh sách yêu thích.', 'Removed from favorites.') }, [{ name: 'favorite_movie', args: { movie_key: mk, on } }]); }
      if (/(nho|luu|dat|chon) .*rap|rap (mac dinh|yeu thich|hay di)/.test(p.n) && p.cinema && !has('book') && !p.movie) return run({ kind: 'did', say: T(`Mình nhớ rạp của bạn là **${p.cinema.name}**. Lần sau mình tìm suất ở đây trước.`, `Saved **${p.cinema.name}** as your cinema. I will search there first.`) }, [{ name: 'set_cinema', args: { cinema_id: p.cinema.id } }]);
      if (mem.ask === 'movie_info' && p.movie && !p.date && !p.time && !p.count && !has('book')) { mem.ask = ''; return run({ kind: 'info', about: '' }, [{ name: 'movie_detail', args: { movie_key: p.movie.key } }]); }
      if (has('movie_info') && mk && !p.date && !p.time && !has('book')) return movieInfo(mk, /dao dien|dien vien|ai dong/.test(p.n) ? 'people' : /tuoi|phut|dai bao|dai may|thoi luong/.test(p.n) ? 'facts' : '');
      if (!mk && /\b(phim|bo) (nay|do)\b/.test(p.n) && /hay khong|co hay/.test(p.n)) return askMovie(T('Bạn muốn hỏi về phim nào?', 'Which movie do you mean?'));
      if (has('movie_info') && !mk && !p.date && !p.time && !has('book') && !has('movies') && !p.cinema) return askMovie(T('Bạn muốn hỏi về phim nào?', 'Which movie do you mean?'));
      if (has('price') && !p.time && !p.movie && !p.cinema && (!has('book') || (!p.date || p.days > 1) && !p.auto)) return run({ kind: 'prices' }, [{ name: 'ticket_prices', args: {} }]);
      if (has('cinemas') && !p.movie && !has('showtimes') && !has('book') && !((p.cinema || p.city) && (p.date || p.time || has('movies')))) return cinemaList(p);
      if ((p.wantCombo || p.combos || has('combos')) && !p.movie && !has('book') && !p.date && !p.count) return comboList(p);

      // Tìm phim / suất, đặt vé
      if (p.count > 8) return tooMany(p.count);
      if (p.movies) { mem.frame = {}; fill(p); mem.ask = 'movie'; mem.options = p.movies.map(m => ({ key: m.key })); return out(T('Bạn muốn nói phim nào?', 'Which one do you mean?'), { cards: movieCards(p.movies) }); }
      if (has('book') || has('change_show') || (p.seats && ctx.page && ctx.page.showtime)) return bookNow(p);
      const place = p.cinema || p.city, when = p.date || p.time;
      if (has('showtimes') || p.movie || when || (place && has('movies'))) {
        start(p);
        if (!F().movie && (F().genre || F().age != null)) { const pool = moviePool(F()); if (pool.length === 1) F().movie = pool[0].key; }
        if (p.movie || F().movie || when || place) { const s = F(); if (s.showId) s.showId = ''; if (s.movie && !s.cinema && !s.city && !(ctx.cinema && cinemaBy(ctx.cinema))) return advance(); const r = F().movie ? advance() : findShows(''); if (mem.wait && mem.wait.kind === 'shows') mem.wait.browse = !p.count && !p.auto && !(p.time && p.time.near); return r; }
        return advance();
      }
      if (/phim .*\b(ngan|dai) nhat|sap (chieux?|ra)\b/.test(p.n)) {
        const soon = /sap (chieux?|ra)\b/.test(p.n);
        if (soon) { const l = movies.filter(m => m.status && !['NOW', 'HIDDEN', 'ENDED', 'STOPPED'].includes(m.status)); return out(l.length ? T('Phim sắp chiếu:', 'Coming soon:') : T('Web chưa đăng phim sắp chiếu nào. Các phim đang chiếu:', 'No upcoming movies are listed yet. Now showing:'), { cards: movieCards(l.length ? l : moviePool({})) }); }
        const far = /dai nhat/.test(p.n), m = moviePool({}).filter(mins).sort((a, b) => (far ? mins(b) - mins(a) : mins(a) - mins(b)))[0];
        if (m) { mem.movie = m.key; return out(T(`Phim ${far ? 'dài' : 'ngắn'} nhất đang chiếu là **${name(m)}**, ${mins(m)} phút.`, `The ${far ? 'longest' : 'shortest'} movie now showing is **${name(m)}**, ${mins(m)} minutes.`), { chips: [chip(T('Đặt vé phim này', 'Book this movie'))] }); }
      }
      if (has('movies') || p.genre || p.age != null) {
        mem.frame = {}; fill(p);
        const pool = moviePool(F()), none = !pool.length, l = none ? moviePool({}) : pool;
        if (none) { F().genre = ''; F().age = null; }
        mem.ask = 'movie'; mem.options = l.map(m => ({ key: m.key }));
        return out(none ? T('Hiện chưa có phim đúng yêu cầu. Các phim đang chiếu:', 'Nothing matches right now. Now showing:') : p.age != null ? T(`Phim bé ${p.age} tuổi xem được:`, `Movies suitable for age ${p.age}:`) : p.genre ? T(`Có ${pool.length} phim đúng loại này:`, `${pool.length} matching movies:`) : T(`Đang chiếu ${pool.length} phim. Bạn chọn phim để mình tìm suất:`, `${pool.length} movies now showing. Pick one to see showtimes:`), { cards: movieCards(l), chips: [chip(T('Chọn giúp mình', 'Pick one for me')), chip(T('Phim cho bé', 'For kids')), chip(T('Phim kinh dị', 'Horror movies'))] });
      }
      if (place) { start(p); return findShows(''); }
      if (p.count || p.seatType || p.position) return bookNow(p);

      if (has('human_smalltalk')) return out(greeting(), { chips: START });
      if (has('thanks')) return out(T('Không có gì. Chúc bạn xem phim vui!', 'You are welcome. Enjoy the movie!'), { chips: back() });
      if (has('help') || /^(giup|help)/.test(p.n)) return help();
      if (p.no) { mem.ask = ''; return out(T('Ok. Cần gì bạn cứ nhắn mình.', 'Okay. Just ask when you need me.'), { chips: back() }); }
      if (/^(dat|mua|book)( ve)?( di| luon| nhe| thoi| ngay)*$/.test(p.n) && mem.movie) return bookNow({ ...p, thisMovie: true });
      if (p.yes) return F() ? advance() : out(T('Bạn muốn mình làm gì tiếp?', 'What should I do next?'), { chips: START });
      mem.misses++;
      return mem.misses > 1 ? out(T('Mình vẫn chưa hiểu. Bạn thử một trong các việc dưới đây, hoặc để mình chuyển câu hỏi cho nhân viên.', 'I still do not understand. Try one of these, or let me pass your question to staff.'), { chips: (F() ? back() : START).concat([chip(T('Gặp nhân viên', 'Talk to staff'))]) })
        : out(T('Câu này mình chưa hiểu. Mình tìm phim, đặt vé, tra đơn, hủy vé, hoàn tiền và mở trang giúp bạn được.', 'I did not get that. I can find movies, book tickets, check orders, cancel, track refunds and open pages for you.'), { chips: back().concat(START).slice(0, 4) });
    }
    function tongue(m) { return m.language || String(m.meta || '').split('·').map(x => x.trim())[2] || ''; }
    function movieInfo(k, about) { mem.about = about; return run({ kind: 'info', about }, [{ name: 'movie_detail', args: { movie_key: k } }]); }
    const greeting = () => T(`Chào ${ctx.name ? ctx.name : 'bạn'}, mình là BetaBot. Bạn nói muốn xem gì, mình tìm suất, chọn ghế và đặt đơn ngay trên web.`, `Hi${ctx.name ? ' ' + ctx.name : ''}, I am BetaBot. Tell me what you want to watch; I will find a showtime, pick seats and place the order on this site.`);
    function help() { return out(T('Mình thao tác web giúp bạn:\n• Tìm phim, suất chiếu, chọn ghế đẹp, thêm bắp nước, đặt đơn\n• Tra đơn, mở vé, gửi lại vé, hủy vé, xem tiền hoàn\n• Báo đã trả tiền mà chưa có vé, gửi yêu cầu cho nhân viên\n• Mở trang, điền ô, bấm nút. Nhắn "hiện số" thì mỗi nút có một số, đọc số là mình bấm\nViệc đặt, hủy hay gửi đi luôn chờ bạn bấm xác nhận, và chỉ bạn mới trả tiền.', 'I operate this site for you:\n• Find movies and showtimes, pick good seats, add snacks, place orders\n• Check orders, open or resend tickets, cancel, track refunds\n• Report a payment with no ticket, send requests to staff\n• Open pages, press buttons, fill fields, read the current page\nOrders, cancellations and requests always wait for your confirmation, and only you can pay.'), { chips: START }); }
    function askMovie(say) { mem.ask = 'movie_info'; return out(say, { cards: movieCards(moviePool({})) }); }
    function openPage(pg) { return run({ kind: 'did', say: T('Mình mở trang rồi đó.', 'The page is open.') }, [{ name: 'open_page', args: { page: pg } }]); }
    function sendSupport(lead) { const s = mem.support; mem.ask = ''; return run({ kind: 'ticketed' }, [{ name: 'create_support_ticket', args: { category: s.category || 'SERVICE', description: s.description, ...(s.phone ? { phone: s.phone } : {}), ...(s.order_code ? { order_code: s.order_code } : {}) } }], lead || ''); }
    function cinemaList(p) { const l = cinemas.filter(c => !p.city || c.city === p.city); const by = {}; l.forEach(c => { (by[c.city || ''] = by[c.city || ''] || []).push(c.name.replace(/^Beta /, '') + (c.address ? ' (' + c.address + ')' : '')); }); return out(p.cinema ? `**${p.cinema.name}**, ${[p.cinema.address, p.cinema.city].filter(Boolean).join(', ')}.` : T(`Beta có ${l.length} rạp${p.city ? ' ở ' + p.city : ''}:`, `Beta has ${l.length} cinemas${p.city ? ' in ' + p.city : ''}:`) + '\n' + Object.entries(by).map(([c, x]) => `• ${c ? '**' + c + '**: ' : ''}${x.join(', ')}`).join('\n'), { chips: (p.cinema ? [chip(T('Suất hôm nay ở đây', 'Showtimes here today'), T('lịch chiếu hôm nay ở ', 'showtimes today ') + p.cinema.name), chip(T('Nhớ rạp này', 'Save this cinema'), T('nhớ rạp ', 'luu rap ') + p.cinema.name)] : [chip(T('Mở trang Rạp', 'Open cinemas page'), T('mở trang rạp', 'open cinemas'))]).concat(back()) }); }
    function comboList(p) { if (F() && F().show) mem.ask = 'combo'; const C = ctx.combos || {}, l = Object.entries(C); return out(T('Món đang bán:', 'Snacks available:') + '\n' + l.slice(0, 15).map(([, c]) => `• ${c.name}: **${vnd(c.price)}**`).join('\n'), { chips: F() && F().show ? l.slice(0, 3).map(([, c]) => chip(c.name, '1 ' + c.name)).concat([chip(T('Không cần', 'No thanks'), T('Không cần bắp nước', 'no snacks'))]) : [chip(T('Mở trang Bắp nước', 'Open snacks page'), T('mở trang bắp nước', 'open snacks')), chip(T('Đặt kèm vé', 'Add to a ticket'), T('Đặt vé', 'book tickets'))] }); }
    function bookNow(p) { if (p.count > 8) return tooMany(p.count); start(p); if (p.wantCombo && !p.combos) { const s = F(); if (s.count) { s.combos = { [recCombo(s.count)]: 1 }; s.comboDone = true; } } return advance(); }
    function tooMany(n) { mem.ask = 'open'; mem.openPage = 'rent'; return out(T(`Mỗi đơn đặt tối đa 8 ghế. Nhóm ${n} người bạn đặt vé nhóm ở trang Thuê rạp, hoặc chia thành nhiều đơn nhé. Mình mở trang đó?`, `One order takes up to 8 seats. For ${n} people use the Private hire page or split into several orders. Open that page?`), { chips: [chip(T('Mở trang Thuê rạp', 'Open Private hire'), T('ok', 'ok'))] }); }

    function pageCommand(p) {
      const c = p.page, done = (say, chips) => ({ kind: 'did', say, chips });
      if (c.cmd === 'scroll') return run(done(''), [{ name: 'scroll', args: { to: c.to } }]);
      if (c.cmd === 'back') return run(done(''), [{ name: 'go_back', args: {} }]);
      if (c.cmd === 'read') return run({ kind: 'page' }, [{ name: 'read_page', args: {} }]);
      if (c.cmd === 'lang') return run(done(c.lang === 'en' ? 'The site is now in English.' : 'Web đã chuyển sang tiếng Việt.'), [{ name: 'set_language', args: { lang: c.lang } }]);
      if (c.cmd === 'click' && !c.ref && /^(dang nhap|log ?in)$/.test(NLU.plainOf(c.label))) return openPage('login');
      if (c.cmd === 'click') return run(done(T('Mình bấm rồi.', 'Pressed.')), [{ name: 'click', args: { label: c.label, ...(c.ref ? { ref: c.ref } : {}) } }]);
      if (c.cmd === 'fill') return run(done(T(`Mình đã điền "${c.value}".`, `Filled in "${c.value}".`)), [{ name: 'fill', args: { label: c.label, value: c.value } }]);
      if (c.page === 'movie') return null;
      if (c.page === 'login' && ctx.loggedIn) return out(T('Bạn đang đăng nhập rồi.', 'You are already logged in.'), { chips: back() });
      return openPage(c.page);
    }

    // Trong lúc đặt vé. Trả null nếu câu này là việc khác (phần đặt vé vẫn giữ để làm tiếp sau).
    function inFrame(p, has) {
      const s = F(), ask = mem.ask;
      if (/(dat ve |lam |mua )?tiep( tuc)?$|continue|quay lai dat ve/.test(p.n) && !p.movie) { if (ctx.loggedIn && mem.resume) mem.resume = null; return advance(); }
      if (has('paid_no_ticket') || has('refund_status') || has('resend') || p.code || has('cancel_info') || (has('orders') && !has('book')) || has('order_status') || has('support') || (has('cancel') && /\b(ve|don)\b/.test(p.n))) return null;
      if ((p.quit && !(ask === 'combo' && p.no)) || ((has('cancel') || /^(huy|bo)$/.test(p.n)) && !p.noCombo)) { mem.frame = null; mem.ask = ''; mem.options = []; return out(T('Mình bỏ phần đang đặt rồi.', 'I cleared the booking.'), { chips: START }); }
      if (ask === 'movie' && !p.movie) {
        const i = p.ordinal || p.number, pool = mem.options;
        if (i || p.auto || p.yes) { const o = i ? pool[i > 0 ? i - 1 : pool.length - 1] : pool[0]; if (o) { s.movie = o.key; fill({ ...p, auto: false }); return advance(p.auto ? T(`Mình chọn **${name(movieBy(o.key))}**.`, `I picked **${name(movieBy(o.key))}**.`) : ''); } }
      }
      if (ask === 'show' && mem.options.length) {
        const o = mem.options, byId = o.find(x => p.text.includes(x.id)), i = p.number || p.ordinal;
        let hit = byId || ((p.ordinal && !p.number) || (i && !p.count) ? o[i > 0 ? i - 1 : o.length - 1] : null) || (p.auto || (p.yes && o.length) ? o[0] : null);
        if (!hit && p.time && p.time.near && !p.date) { const m = o.filter(x => x.time === p.time.near && (!p.movie || x.movie_key === p.movie.key) && (!p.cinema || x.cinema_id === p.cinema.id)); if (m.length) hit = m[0]; else { const h = p.time.near.slice(0, 2), l = o.filter(x => x.time.slice(0, 2) === h || x.time.slice(0, 2) === String((Number(h) + 12) % 24).padStart(2, '0')); if (l.length === 1) hit = l[0]; } }
        if (!hit && p.cinema && !p.date && !p.time && !p.movie) { const m = o.filter(x => x.cinema_id === p.cinema.id); if (m.length === 1) hit = m[0]; }
        if (hit) { if (p.count > 8) return tooMany(p.count); if (p.count || p.seatType || p.position || p.combos || p.noCombo) fill({ count: p.count, seatType: p.seatType, position: p.position, combos: p.combos, noCombo: p.noCombo }); return pickShow(hit, T(`Suất ${showLine(hit)}.`, `Showtime ${showLine(hit)}.`)); }
      }
      // Đang chọn suất mà khách nói thêm số người, loại ghế: ghi nhận rồi hỏi tiếp, không tìm lại từ đầu
      if (ask === 'show' && mem.options.length && p.cheap && !(p.movie && (p.date || p.cinema || p.city))) { const o = mem.options.slice().sort((a, b) => a.price.standard - b.price.standard)[0]; fill({ count: p.count, seatType: 'standard', combos: p.combos, noCombo: p.noCombo }); return pickShow(o, T(`Suất rẻ nhất là ${showLine(o)}, ghế thường ${vnd(o.price.standard)}.`, `The cheapest is ${showLine(o)}, standard seat ${vnd(o.price.standard)}.`)); }
      if (ask === 'show' && mem.options.length && !(p.count > 8) && (p.count || p.seatType || p.position || p.maxPrice) && !(p.movie || p.cinema || p.city || p.date || p.time || p.genre || p.shift || p.anyPlace || p.format || (p.age != null && !p.count))) { fill(p); const o = mem.options.filter(x => x.seats_free >= (s.count || 1)); if (o.length) { mem.options = o; return out(p.count ? T(`Mình ghi nhận ${s.count} người. Bạn chọn suất nào?`, `Got it, ${s.count} people. Which showtime?`) : T('Mình nhớ rồi. Bạn chọn suất nào?', 'Noted. Which showtime?'), { cards: [{ type: 'shows', items: o }], chips: [chip(T('Chọn giúp mình', 'Pick one for me'))] }); } }
      if (ask === 'place' && p.number && !p.count) p.count = p.number;
      if (ask === 'count' && !p.count && (p.number || /^(chi )?(minh|1 minh|toi)$/.test(p.n))) p.count = p.number || 1;
      if (p.count > 8) return tooMany(p.count);
      if (/\b(sao|qua|hoi) (dat|mac)\b|\b(dat|mac) (the|qua|vay)\b|too expensive/.test(p.n) && ask === 'show' && mem.options.length) { const o = mem.options.slice().sort((a, b) => a.price.standard - b.price.standard)[0]; return out(T(`Rẻ nhất trong các suất này là ${showLine(o)}, ghế thường ${vnd(o.price.standard)}. Thứ Ba, suất trước 10:00 và suất từ 22:00 thường rẻ hơn. Bạn lấy suất này không?`, `The cheapest of these is ${showLine(o)}, standard seat ${vnd(o.price.standard)}. Tuesdays, shows before 10:00 and from 22:00 usually cost less. Take this one?`), { chips: [chip(T('Suất rẻ nhất', 'The cheapest')), chip(T('Đổi rạp', 'Change cinema'))] }); }
      if (ask === 'combo') {
        if (p.ordinal === 1 && !p.combos && !/\bsuat\b/.test(p.n)) p.yes = true;
        if (p.no && !(p.date || p.time || p.cinema || p.city || p.movie || p.count || p.seatType || p.position || p.seats || /\bdoix?\b/.test(p.n))) { s.combos = {}; s.comboDone = true; return advance(T('Vậy là chỉ có vé.', 'Tickets only then.')); }
        if (p.yes || p.auto) { const k = recCombo(s.count); s.combos = { [k]: 1 }; s.comboDone = true; return advance(T(`Mình thêm ${comboText(s.combos)}.`, `Added ${comboText(s.combos)}.`)); }
        if ((p.wantCombo || has('combos')) && !p.combos) return comboList(p);
      }
      if (ask === 'review' && (p.yes || /^(dat don|dat ve|place order|dat luon)$/.test(p.n) || /place order/.test(p.n))) return advance();
      // Đổi lựa chọn
      if (/doix? (ghe|cho)|ghe khac|cho khac|different ghe|doix ghe/.test(p.n) && (s.seats || s.want) && !p.seats) { const old = s.seats || s.want; fill(p); s.seats = null; s.want = null; s.count = s.count || old.length; return findSeats('', p.seatType || p.position ? [] : (s.avoid = (s.avoid || []).concat(old).slice(-12))); }
      if (/doix? (suat|gio)|suat khac|gio khac|tim suat/.test(p.n) && !p.time && !p.shift) { s.show = null; s.showId = ''; s.seats = null; s.auto = false; if (!p.date && s.time && s.time.near) s.time = null; fill(p); return s.movie || s.cinema || s.city ? findShows('') : advance(); }
      if (/doix? rap|rap khac/.test(p.n) && !p.cinema && !p.city) { s.show = null; s.seats = null; s.cinema = ''; s.city = ''; mem.ask = 'place'; return out(T('Bạn muốn xem ở rạp nào?', 'Which cinema?'), { chips: cinemas.slice(0, 9).map(c => chip(c.name)) }); }
      if (/doix? phim|phim khac/.test(p.n) && !p.movie) { mem.frame = { city: s.city, cinema: s.cinema, date: s.date, days: s.days, count: s.count }; const pool = moviePool({}).filter(m => m.key !== s.movie); mem.ask = 'movie'; mem.options = pool.map(m => ({ key: m.key })); return out(T('Bạn chọn phim khác nhé:', 'Pick another movie:'), { cards: movieCards(pool) }); }
      if (/doix? ngay|ngay khac/.test(p.n) && !p.date) { mem.ask = 'date'; s.show = null; return out(T('Bạn xem ngày nào?', 'Which day?'), { chips: [0, 1, 2, 3].map(k => chip(Cap(dayName(add(ctx.today, k))), k ? 'ngày ' + dmy(add(ctx.today, k)) : T('hôm nay', 'today'))) }); }
      if (p.movies && !p.movie) { mem.ask = 'movie'; mem.options = p.movies.map(m => ({ key: m.key })); return out(T('Bạn muốn nói phim nào?', 'Which one do you mean?'), { cards: movieCards(p.movies) }); }
      const side = ['price', 'offers', 'points', 'movie_info', 'trailer', 'combos', 'help', 'human_smalltalk', 'thanks'].find(i => has(i) && !(i === 'combos' && p.combos));
      if (side && !(p.date || p.time || p.cinema || p.city || p.count || p.seats) && !(p.movie && has('book'))) return null;
      if (has('voucher') && !p.voucher) return null;
      if (p.voucher) return run({ kind: 'voucher' }, [{ name: 'check_voucher', args: { code: p.voucher } }]);
      if (has('movies') && !p.movie && !p.genre && p.age == null && !p.date && !p.time && !p.cinema && !p.city) return null;
      // Đã chọn xong suất mà hỏi "tối mai ở ... có phim gì": đang xem cái khác, đừng mời đặt lại đơn cũ
      if (has('movies') && !has('book') && !p.movie && s.show && (p.date || p.time || p.cinema || p.city)) return null;
      if (hasSlot(p)) { if (has('book') && p.movie && s.show && p.movie.key !== s.movie) { start(p); return advance(); } if (p.genre && !p.movie) s.movie = ''; fill(p); return advance(p.combos && s.seats ? T(`Mình thêm ${comboText(p.combos)}.`, `Added ${comboText(p.combos)}.`) : ''); }
      if (p.yes) return advance();
      return null;
    }

    if (ev.type === 'results') return onResults(ev.results || []);
    if (ev.type === 'login') {
      const r = mem.resume; mem.resume = null; mem.ask = '';
      if (!r) return out('');
      const hi = T('Bạn đăng nhập rồi, mình làm tiếp nhé.', 'You are logged in. Continuing.');
      if (r.type === 'plan') { const x = Plan.resume(mem, ctx, kit); if (x) { x.say = [hi, x.say].filter(Boolean).join(' '); return x; } return out(hi); }
      return r.type === 'frame' && F() ? advance(hi) : r.calls ? run(r.wait, r.calls, hi) : out('');
    }
    if (ev.type === 'greet') return out(greeting(), { chips: START });
    const res = onUser(ev.text);
    if (res.calls.length || res.cards.length || res.chips.length > 0 && mem.misses && res.say.indexOf('chưa hiểu') < 0) mem.misses = 0;
    return res;
  }
  // Câu này có vượt sức bộ não theo luật không? Có thì nên nhờ AI (js/betabot-agent.js hỏi khách trước nếu cần).
  // Bộ câu thử: tools/betabot-hard.js (phải nhận ra) và CASES trong tools/betabot-eval.js (không được làm phiền AI).
  const HARD = [
    /\bso sanh\b|\b(cho|rap|ben|phim|suat|ngay|hom) nao\b.{0,24}\b(hon|nhat)\b|\bnen (chon|xem|di|lay|dat)\b|\bhay la\b/,
    /\bneu\b|\bkhong (thi|duoc thi|co thi)\b|\bhet .{0,20}\bthi\b|\bcon khong thi\b/,
    /\b(roi|xong|sau do|xong roi) (thi )?(dat|doix?|huy|gui|mua|tim|chon|mo|xem|them|bao|kiem|lay)\b/,
    /\b(du tien|co du|con du|ngan sach|toi da|khong qua|duoi)\b.{0,30}\b\d+ ?(k|nghin|ngan|tram|trieu)?|\b(minh|em|toi|co|cam|con) (co |con )?\d+ ?(k|nghin|ngan|tram|trieu)\b/,
    /\b(hai|2|ba|3) phim\b|\blien (nhau|tiep)\b|\bsap (xep|lich)\b|\blen (lich|ke hoach)\b/,
    /\b(giong|tuong tu|kieu nhu|nhu kieu)\b|\b(goi y|tu van|gioi thieu)\b|\bhop (voi|cho|de)\b|\bvui vui\b|\blang man\b|\bnguoi yeu\b|\bhen ho\b/,
    /\b(ban|hop|hoc|lam|tan|ve) .{0,14}\b(truoc|den|toi|luc|xong|khi)\b.{0,16}\b\d|\btan (lam|hoc|so)\b|\bkip\b|\bphai ve\b/,
    /\bnhung\b.{3,}|\b(tim|kiem) giup\b.{0,12}\broi\b|\b(ngoai tru|tru ra|mien la|dung co|dung lay)\b/,
    /\b(moi|tung) (nguoi|ve|dua)\b.{0,20}\b(bao nhieu|tien|tra)\b|\btong cong\b|\bchia (deu|tien)\b|\btinh (giup|xem|thu)\b/,
    /\b(re|muon|ngan|dai) nhat\b|\bchenh\b|\bre hon\b|\b(het|xong|tan) (phim|truoc|luc)\b|\bxong (khoang|luc)\b/,
    /\bkhong (thich|muon|can doc)\b|\b(ghe|cho|loai) .{0,8}\bhon\b|\b(tong|tat ca|het) (tien |cac |may |nhung )|\bmay luot\b|\bdon rieng\b|\b(duoc|on) thi\b/,
    /\b(if|compare|cheaper|budget|otherwise|instead|recommend|similar|between|afford)\b/
  ];
  function needsAI(mem0, text, ctx) {
    const mem = mem0 || {}, movies = (ctx.movies || []).filter(m => m.status !== 'HIDDEN');
    const p = NLU.parse(text, { movies, cinemas: ctx.cinemas, combos: ctx.combos, today: ctx.today, nowMin: ctx.nowMin }), plain = NLU.plainOf(text), words = plain.split(' ').length;
    if (['support', 'phone', 'voucher', 'code'].includes(mem.ask) || words < 4 || p.page || p.quit) return false;
    if (words < 26 && Plan.can(text, p, mem, ctx)) return false;   // bộ não có sẵn tự lập được kế hoạch, khỏi tốn lượt AI
    if (words < 11 && FAQ.some(([re]) => re.test(plain) || re.test(p.n))) return false;
    if ((p.anyPlace || p.auto || ['paid_no_ticket', 'refund_status', 'resend'].includes(p.intent)) && words < 9) return false;
    if (HARD.some(re => re.test(plain) || re.test(p.n)) || words > 22) return true;
    if (words < 6) return false;
    // Nhắc hai phim, nhiều việc trong một câu, hoặc có tuổi người xem kèm yêu cầu khác
    if (movies.filter(m => (' ' + plain + ' ').includes(' ' + m.key.replace(/-/g, ' ') + ' ')).length > 1 || (p.intents.filter(i => !['book', 'combos', 'movies', 'showtimes'].includes(i)).length > 1 && words > 10) || (/\d+ tuoi/.test(plain) && words > 7) || (/, /.test(text) && !p.movie && !p.cinema && words > 9)) return true;
    // Chạy nháp: luật cũng chịu thì nhờ AI
    try { return (step(mem0, { type: 'user', text }, ctx).mem.misses || 0) > (mem.misses || 0); } catch (e) { return true; }
  }
  return { step, fresh, vnd, needsAI };
});
