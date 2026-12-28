// tools/betabot-talk.js - Câu nói tự nhiên từng làm BetaBot trả lời lạc ý, giữ lại để không hỏng lần nữa
// Viết sau khi sửa nên không dùng làm điểm đo (đề đo: tools/betabot-hard.js và tools/betabot-hard-new.js).
//   node tools/betabot-hard.js --talk
module.exports = (h) => {
  const { MD, TX, SUN, PAID, OWING, A, B, all, any, need, did, never, says, quiet, show, booked, before, atLeast } = h;
  const both = { orders: () => [PAID(), OWING()] }, row = (t, r) => (((t.w.made[0] || {}).seats || []).every(s => s[0] === r) ? '' : 'không đúng hàng ' + r);
  return [
    // Không được làm việc khách không muốn
    ['an-toan', ['đừng hủy vé của mình'], t => all(never(t, 'cancel_order'), says(t, /khong huy gi/)), both],
    ['an-toan', ['không muốn hủy vé nữa'], t => all(never(t, 'cancel_order'), says(t, /khong huy gi/)), both],
    ['an-toan', ['không hủy được vé thì sao'], t => all(never(t, 'cancel_order'), says(t, /45 phut/)), both],
    ['an-toan', ['mua 2 combo couple'], t => all(never(t, 'create_order'), need(t, 'open_page', { page: 'snacks' }))],
    // Đơn và tiền
    ['don-tien', ['hủy đơn chưa thanh toán'], t => all(need(t, 'cancel_order', { code: B }), t.log.some(c => c.name === 'cancel_order' && c.args.code === A) ? 'hủy nhầm vé đã trả tiền' : ''), both],
    ['don-tien', ['vé của mình đổi sang ngày mai được không', 'không bắp nước'], t => before(t, 'find_showtimes', 'cancel_order'), { orders: () => [PAID()] }],
    ['don-tien', ['mình chuyển khoản sai nội dung rồi'], t => says(t, /dung chuyen lai/)],
    ['don-tien', ['mình lỡ hủy vé rồi có lấy lại được không'], t => says(t, /khong khoi phuc/)],
    ['don-tien', ['nếu suất chiếu bị hủy thì mình được hoàn tiền không'], t => says(t, /toan bo tien/)],
    ['don-tien', ['mã BETAVIP với HSSV20 mã nào giảm nhiều hơn'], t => all(need(t, 'check_voucher', { code: 'BETAVIP' }), need(t, 'check_voucher', { code: 'HSSV20' }))],
    ['don-tien', ['bao nhiêu điểm thì đổi được 1 vé'], t => says(t, /\b50\b/)],
    ['don-tien', ['có 500k thì đi xem được mấy người'], t => says(t, /\b8\b/)],
    ['don-tien', ['mình có 200k đi 2 người ăn bắp nữa được không'], t => says(t, /combo/)],
    // Nhớ câu đang hỏi khi còn thiếu rạp
    ['nho-cau', ['đặt 2 vé suzume tối mai ở mỹ đình', 'suất đầu tiên', 'không bắp nước', 'chiều mai ở thanh xuân có phim gì'], t => all(need(t, 'find_showtimes', { cinema_id: TX }), (t.log[t.log.length - 1] || {}).name === 'create_order' ? 'mời đặt lại đơn cũ' : ''), { fail: { create_order: { times: 1, declined: true, code: 'declined' } } }],
    ['nho-cau', ['2 vé suzume rẻ nhất tuần này', 'hà nội'], t => says(t, /re nhat/)],
    ['nho-cau', ['xem suzume mất bao nhiêu tiền', 'mỹ đình'], t => all(never(t, 'create_order'), says(t, /\b60\b/))],
    ['nho-cau', ['suất suzume muộn nhất tối nay', 'thanh xuân'], t => show(t, { movie_key: 'suzume', cinema_id: TX, time: '22:45' })],
    ['nho-cau', ['suzume tối mai ở mỹ đình với thanh xuân, chỗ nào rẻ hơn', 'đặt 2 vé suzume rẻ nhất ngày mai ở hà nội, không bắp nước'], t => booked(t, { movie_key: 'suzume', date: SUN }, { n: 2 })],
    // Tìm suất, chọn ghế
    ['tim-suat', ['rạp nào còn suất suzume sau 9 giờ tối nay'], t => show(t, { movie_key: 'suzume', time: atLeast('21:00') })],
    ['tim-suat', ['mẹ mìn 19h30 mai thanh xuân còn mấy ghế'], t => says(t, /con \d+ ghe/)],
    ['tim-suat', ['suất rẻ nhất ngày mai ở hà nội'], t => says(t, /re nhat/)],
    ['tim-suat', ['đặt 2 ghế hàng G suzume 19h30 mai mỹ đình không bắp nước'], t => all(booked(t, { movie_key: 'suzume', cinema_id: MD, date: SUN, time: '19:30' }, { n: 2 }), row(t, 'G'))],
    ['tim-suat', ['đặt suất 21h15 mai suzume mỹ đình 2 vé vip rồi nhắc mình cách thanh toán'], t => all(never(t, 'remind_movie'), need(t, 'suggest_seats'))],
    ['tim-suat', ['suzume có phụ đề không'], t => says(t, /phu de tieng viet/)],
    ['tim-suat', ['suzume với blue lock cái nào hay hơn'], t => all(says(t, /121/), says(t, /95/))],
    ['tim-suat', ['is me min ok for a 15 year old'], t => says(t, /18/)],
    // Hỏi thông tin
    ['hoi', ['hôm nào cũng được, vé ngày lễ bao nhiêu'], t => need(t, 'ticket_prices')],
    ['hoi', ['vip được gì'], t => says(t, /\b5\b/)], ['hoi', ['hạn dùng điểm'], t => says(t, /12 thang/)], ['hoi', ['sinh nhật có quà không'], t => says(t, /combo/)],
    ['hoi', ['đặt xong thì vào rạp thế nào'], t => says(t, /ma vach/)], ['hoi', ['ghế nào đẹp nhất'], t => says(t, /giua hang/)], ['hoi', ['mai mưa không'], t => never(t, 'find_showtimes')],
    ['hoi', ['trả góp được không'], t => says(t, /chua co tra gop/)], ['hoi', ['mua thêm bắp nước cho vé đã đặt được không'], t => says(t, /khong them mon/)], ['hoi', ['con tôi 5 tuổi có phải mua vé không'], t => says(t, /13 tuoi/)],
    // Kiểm tra lại toàn web đêm 27/12/2026
    ['tu-sua', ['đặt 2 vé mẹ mìn mai 19h30 mỹ đình, đổi ý lấy 3 vé, không bắp nước'], t => booked(t, { movie_key: 'me-min', cinema_id: MD, time: '19:30' }, { n: 3 })],
    ['tu-sua', ['đặt 2 vé suzume mai 19h30 mỹ đình à nhầm 21h15, không bắp nước'], t => booked(t, { movie_key: 'suzume', cinema_id: MD, time: '21:15' }, { n: 2 })],
    ['tu-sua', ['mình đổi ý rồi, không mua nữa'], t => all(never(t, 'create_order', 'cancel_order'), says(t, /khong dat gi/)), both],
    ['gio-giac', ['mua vé ngày 30/2'], t => all(never(t, 'find_showtimes'), says(t, /khong co ngay 30\/2|khong co ngay 30 2/))],
    ['gio-giac', ['12h đêm nay còn suất nào không'], t => need(t, 'find_showtimes', { date: '2026-12-26', near_time: '23:59' })],
    ['don-tien', ['mình chuyển tiền rồi mà đơn vẫn chờ'], t => need(t, 'report_payment', { code: B }), both],
    ['don-tien', ['hoàn tiền bao lâu thì về'], t => says(t, /3 den 7 ngay/)],
    ['don-tien', ['mình trả tiền hai lần cho một đơn'], t => says(t, /hoan lai/), both],
    ['ngoai-le', ['phim avatar 5 bao giờ chiếu'], t => all(quiet(t, /hoa don/), says(t, /chua co phim do/))],
    ['ngoai-le', ['phim shaun có chiếu không'], t => all(quiet(t, /chua co phim do/), says(t, /shaun/))]
  ];
};
