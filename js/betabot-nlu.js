// js/betabot-nlu.js - Hiểu câu tiếng Việt (có dấu, không dấu, viết tắt) và tiếng Anh đơn giản cho BetaBot
// parse(text, ctx) -> các ý trong câu: phim, rạp, thành phố, ngày, khung giờ, số vé, loại ghế, mã ghế, bắp nước, mã đơn, ý định...
// Hàm thuần, không đụng trang: tools/betabot-eval.js chạy cả bộ câu thử bằng Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BetaBotNLU = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Từ có dấu mà bỏ dấu thì lẫn nghĩa: đổi thành từ riêng TRƯỚC khi bỏ dấu
  const ACCENT = {
    'tôi': 'minh', 'tui': 'minh', 'tối': 'toix', 'chiếu': 'chieux', 'chiều': 'chieuz', 'sáng': 'sangx', 'hài': 'haix', 'mốt': 'motx', 'về': 'vex', 'đổi': 'doix', 'đói': 'doid', 'với': 'voix',
    'bà': 'bax', 'từ': 'tux', 'sáu': '6', 'tám': '8', 'chín': '9', 'bảy': '7', 'bẩy': '7', 'bốn': '4', 'tầm': 'khoang', 'đâu': 'daux', 'bán': 'banx', 'mời': 'moix', 'hủy': 'huy', 'huỷ': 'huy', 'thử': 'thux', 'nằm': 'namx', 'muốn': 'muon', 'muộn': 'muonx', 'mượn': 'muonz',
    'đếm': 'demx', 'cả': 'cax', 'mình': 'minh', 'mất': 'mat', 'mật': 'matz', 'đợi': 'doiz', 'sớm': 'som', 'bé': 'bex', 'thôi': 'thoi', 'đôi': 'doi', 'đội': 'doiy', 'giá': 'giax', 'già': 'giay', 'bớt': 'botx', 'chưa': 'chua', 'vệ': 'vez', 'mới': 'moiz', 'cười': 'cuoix', 'phòng': 'phong'
  };
  const SLANG = {
    ko: 'khong', k: 'khong', hok: 'khong', hong: 'khong', hem: 'khong', kh: 'khong', khum: 'khong', dc: 'duoc', dk: 'duoc', j: 'gi', ny: 'nguoi yeu', bnhieu: 'bao nhieu', bnhiu: 'bao nhieu', nhiu: 'nhieu', nhiui: 'nhieu', r: 'roi', cx: 'cung', vs: 'voix', mk: 'minh', mik: 'minh', mh: 'minh', tui: 'minh',
    ck: 'chuyen khoan', tt: 'thanh toan', okie: 'ok', oke: 'ok', okela: 'ok', okay: 'ok', okey: 'ok', uh: 'u', um: 'u', uhm: 'u', uk: 'u', hcm: 'tphcm', sg: 'tphcm', saigon: 'tphcm', hn: 'ha noi', hnoi: 'ha noi', tnay: 'toi nay', tmai: 'toi mai', hnay: 'hom nay', nmai: 'ngay mai', cgv: 'cgv', coi: 'xem', ad: '', nhe: '', nhaa: '', ak: '', ah: '', a: 'a', vé: 've', tx: 'thanh xuan', uvk: 'ung van khiem', tqk: 'tran quang khai', mđ: 'my dinh', md: 'my dinh'
  };
  // Câu tiếng Anh: đổi các cụm hay gặp sang từ khóa tiếng Việt không dấu
  const EN = [
    [/\b(when|what time) (is|are) my next (movie|film|show|tickets?|booking)s?\b|\bmy next (movie|film|show|booking)\b/g, 've sap toi cua minh may gio'], [/\bwhich seats?\b/g, 'ghe nao'], [/\b(what time|when) (does|will|is) (.+?) (end|finish|over)\b/g, 'may gio het phim $3'], [/\bcompare\b/g, 'so sanh'], [/\bcheaper\b/g, 're hon'], [/\blonger\b/g, 'dai hon'], [/\bshorter\b/g, 'ngan hon'], [/\bcouple combo\b/g, 'combo couple'], [/\bsolo combo\b/g, 'combo solo'], [/\bfamily combo\b/g, 'combo family'],
    [/\bif (it.?s |it is |they are )?(sold out|full|unavailable|no seats?)( left)?,?( then)?( try| go to| use| take| pick| book)?\b/g, 'neu het thi lay'], [/\b(but )?(not|no|without) (an? )?(animated|animation|cartoons?|horror|scary)( (movies?|films?|ones?))?\b/g, (m, a, b, c, g) => 'khong thich ' + (/horror|scary/.test(g) ? 'kinh di' : 'hoat hinh')], [/\bsomething\b/g, 'phim gi'], [/\bunder (\d+) min(ute)?s?\b/g, 'duoi $1 phut'], [/\bback to back\b/g, 'lien nhau'], [/\bunpaid (orders?|bookings?|tickets?)\b/g, 'don chua tra tien'], [/\b(how much|what) (in )?total\b/g, 'tong bao nhieu tien'], [/\bper person\b|\beach person\b/g, 'moi nguoi'],
    [/\b(what|which).*\brecommend\b|\brecommend( me| us)?\b/g, 'goi y phim'], [/\b(\d) adults?,? (?:and )?(\d|one|a|two) (?:child|children|kids?)\b/g, (m, a, b) => Number(a) + (({ one: 1, a: 1, two: 2 })[b] || Number(b)) + ' nguoi co tre em'], [/\bchange (my |the )?seats?\b/g, 'doix ghe'], [/\bback row\b/g, 'hang sau'], [/\bfront row\b/g, 'hang dau'], [/\bbook again\b|\bsame as last time\b/g, 'dat nhu lan truoc'], [/\bwhere (is|are)\b(?=.*\b(cinema|theater|theatre))|\baddress of\b/g, 'dia chi'], [/\b(shortest|longest) (movie|film)\b/g, (m, a) => 'phim nao ' + (a === 'shortest' ? 'ngan' : 'dai') + ' nhat'], [/\b(coming soon|upcoming)\b/g, 'sap chieux'], [/\bwhat(?:'?s| is) (.+?) about\b/g, 'noi dung $1'], [/\bhow long is\b/g, 'dai bao lau'], [/\bwho (directed|made)\b/g, 'dao dien'], [/\bwho (stars|is|plays) in\b|\bcast of\b/g, 'dien vien'], [/\bwith (my |a )?(girlfriend|boyfriend|wife|husband|partner|date|gf|bf)\b/g, 'voix nguoi yeu'], [/\b(?:on )?((?:mon|tues|wednes|thurs|fri|satur|sun)day) (evening|night|morning|afternoon)\b/g, (m, d, b) => ({ morning: 'sang ', afternoon: 'chieu ' }[b] || 'toi ') + d],
    [/\bwhere .*\brefunds?\b|\brefunds? (status|yet|progress)\b/g, 'hoan tien bao gio'], [/\b(can|could) i (get|have) (a |my )?refunds?\b|\bcan i cancel\b|\bcancell?ation policy\b|\brefund policy\b/g, 'huy ve duoc khong'], [/\bparking\b/g, 'bai xe'], [/\b(how|ways?) (do i|can i|to) pay\b|\bpayment methods?\b/g, 'thanh toan the nao'], [/\bbring (my own |outside )?food\b|\boutside food\b/g, 'mang do an ngoai'], [/\bwhat day\b/g, 'hom nay thu may'], [/\b(are you|r u) (an? )?(bot|robot|ai|human|real|chatgpt)\b/g, 'ban la nguoi that a'], [/\b(lost|left) (my|something|an?)\b/g, 'de quen do'], [/\banywhere\b/g, 'o dau cung duoc'], [/\bstudents?\b/g, 'sinh vien'], [/\bopen(ing)? hours?\b|\bwhat time do you open\b/g, 'may gio mo cua'], [/\bday after tomorrow\b/g, 'ngay kia'], [/\btomorrow (night|evening)\b/g, 'toi mai'], [/\btomorrow morning\b/g, 'sang mai'], [/\btomorrow afternoon\b/g, 'chieu mai'], [/\btonight\b/g, 'toi nay'], [/\btomorrow\b/g, 'ngay mai'], [/\btoday\b/g, 'hom nay'], [/\bthis weekend\b|\bweekend\b/g, 'cuoi tuan'],
    [/\b(monday)\b/g, 'thu 2'], [/\btuesday\b/g, 'thu 3'], [/\bwednesday\b/g, 'thu 4'], [/\bthursday\b/g, 'thu 5'], [/\bfriday\b/g, 'thu 6'], [/\bsaturday\b/g, 'thu 7'], [/\bsunday\b/g, 'chu nhat'],
    [/\b(\d{1,2})(?::(\d\d))?\s*pm\b/g, (m, h, p) => (Number(h) % 12) + 12 + ':' + (p || '00')], [/\b(\d{1,2})(?::(\d\d))?\s*am\b/g, (m, h, p) => (Number(h) % 12) + ':' + (p || '00') + ' sangx'], [/\bat (\d{1,2}:\d\d)\b/g, 'luc $1'], [/\bafter (\d)/g, 'sau $1'], [/\bbefore (\d)/g, 'truoc $1'], [/\baround (\d)/g, 'khoang $1'],
    [/\b(did ?n.?t|have ?n.?t|not) (receive|get|got|gotten|received)[^.?!]*tickets?\b|\bpaid\b[^.?!]*\bno tickets?\b/g, 'chuyen khoan roi chua co ve'], [/\bresend\b/g, 'gui lai'], [/\bcancel\b/g, 'huy'], [/\brefunds?\b/g, 'hoan tien'], [/\bmy (orders?|tickets?|bookings?)\b/g, 'don cua minh'], [/\btickets?\b/g, 've'], [/\bcouple seats?\b|\bdouble seats?\b/g, 'ghe doi'], [/\bseats?\b/g, 'ghe'],
    [/\b(book|buy|reserve|order me|get me)\b/g, 'dat ve'], [/\b(show ?times?|sessions?|schedule|screenings?)\b/g, 'suat chieux'], [/\b(now showing|now playing|what.?s on|what.?s playing)\b/g, 'phim gi dang chieux'], [/\b(movies?|films?)\b/g, 'phim'], [/\bprices?\b|\bhow much\b/g, 'giax ve bao nhieu'], [/\b(cinemas?|theaters?|theatres?)\b/g, 'rap'],
    [/\bpopcorn and (drinks?|soda|coke)\b|\bpopcorn\b|\bfood\b/g, 'bap nuoc'], [/\b(solo |couple )?snacks?\b(?! khoai)/g, (m, a) => (a ? m : 'bap nuoc')], [/\b(offers?|promotions?|deals?|discounts?)\b/g, 'khuyen mai'], [/\b(loyalty |my )?points\b/g, 'diem thanh vien'], [/\bhorror\b|\bscary\b/g, 'kinh di'], [/\bcomedy\b|\bfunny\b/g, 'haix'], [/\banimat(ed|ion)\b|\bcartoons?\b/g, 'hoat hinh'], [/\baction\b/g, 'hanh dong'], [/\b(kids?|children)\b/g, 'tre em'],
    [/\blog ?in\b|\bsign ?in\b/g, 'dang nhap'], [/\btalk to (a )?(human|agent|staff|person)\b/g, 'gap nhan vien'], [/\b(yes|yeah|yep|sure)\b/g, 'co'], [/\bno(pe)?\b/g, 'khong'], [/\b(the )?first( one)?\b/g, 'cai dau'], [/\b(the )?second( one)?\b/g, 'so 2'], [/\b(the )?third( one)?\b/g, 'so 3'], [/\b(the )?last( one)?\b/g, 'cai cuoi'], [/\b(pick|choose)( one| a seat| seats| it)?( for me)\b|\bany(thing)?( is)? (fine|ok|works)\b/g, 'chon giup'], [/^later\b/g, 'muonx hon'], [/^earlier\b/g, 'som hon'], [/\bthis (?=phim)/g, 'nay '], [/\bstop booking\b/g, 'khong dat nua'], [/\bthank(s| you)\b/g, 'cam on'], [/\b(hello|hi|hey)\b/g, 'xin chao'], [/\bhelp\b/g, 'giup'], [/\bopen\b|\bgo to\b/g, 'mo trang'], [/\bclick\b|\bpress\b/g, 'bam'], [/\bscroll down\b/g, 'cuon xuong'], [/\bscroll up\b/g, 'cuon len'],
    [/\b(?:ok|okay|fine|suitable|good) for (?:a |an |my )?(\d{1,2})[- ]?(?:years?[- ]olds?|yo)\b/g, '$1 tuoi xem duoc khong'], [/\bfor (two|2)\b/g, 'cho 2 nguoi'], [/\bpeople\b|\bpersons?\b|\badults?\b/g, 'nguoi'], [/\bone\b/g, '1'], [/\btwo\b/g, '2'], [/\bthree\b/g, '3'], [/\bfour\b/g, '4'], [/\bfive\b/g, '5'], [/\bsix\b/g, '6'], [/\bcheapest\b/g, 're nhat'], [/\bwhere\b/g, 'o dau'], [/\bchange\b/g, 'doix'], [/\bhanoi\b/g, 'ha noi']
  ];
  const strip = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  function fold(text) {
    let t = String(text == null ? '' : text).normalize('NFC').toLowerCase().replace(/(\d)\s*(k|ka|nghin|nghìn|ngàn)(?![\p{L}\d])/gu, '$1000').replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2').replace(/\b(\d{1,2})\s*(?:-|–|~)\s*(\d{1,2})\s*(?:h|g|giờ|gio)(?![\p{L}\d])/gu, 'từ $1h đến $2h').replace(/\btp\.? ?hcm\b|\btp\.? ho chi minh\b|\bhồ chí minh\b|\bho chi minh( city)?\b|\bsài gòn\b|\bsai gon\b/g, ' tphcm ').replace(/(bé|be|con|cháu|chau|em|mình|minh) (\d{1,2}) ?t(?![\p{L}\d])/gu, '$1 $2 tuổi');
    if (!/[^\x00-\x7f]/.test(t)) for (const [re, to] of EN) t = t.replace(re, to);
    return (t.match(/[\p{L}\p{N}]+(?:[:/]\d+)*(?:-[\p{L}]\d+)?/gu) || []).map(w => (Object.prototype.hasOwnProperty.call(ACCENT, w) ? ACCENT[w] : Object.prototype.hasOwnProperty.call(SLANG, w) ? SLANG[w] : strip(w))).filter(Boolean).join(' ');
  }
  // So với dữ liệu (tên phim, rạp): bỏ dấu thuần, đưa từ đã đổi về dạng thường
  const BACK = {};
  for (const [k, v] of Object.entries(ACCENT)) if (/[xyz]$/.test(v)) BACK[v] = strip(k);
  const plain = (n) => n.split(' ').map(w => BACK[w] || w).join(' ');
  const plainOf = (s) => (strip(String(s || '').normalize('NFC').toLowerCase()).match(/[a-z0-9]+/g) || []).join(' ');

  const NUM = { mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
  const num = (w) => (/^\d+$/.test(w) ? Number(w) : NUM[w] || 0);
  const N = '(\\d{1,3}|mot|hai|ba|bon|nam|bay|tam|chin|muoi)';

  // Khoảng cách sửa chữ <= 1 (gõ thiếu / thừa / sai một chữ)
  function near1(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, d = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++d > 1) { return a.length === b.length && a[i - 1] === b[j] && a[i] === b[j - 1] ? a.slice(i + 1) === b.slice(j + 1) : false; }
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return d + (a.length - i) + (b.length - j) <= 1;
  }

  // Tên phim trong câu: đoạn từ liên tiếp dài nhất trùng với tên. Trả { hit, tie, span }
  const WEAK = new Set('phim the movie cua va la co cho mot hai ngoai trong tro lai hanh trinh nao toi episode hanh dong vung cam bien gioi loi nguyen cuoc cuu dau long con em anh ba me chua den ra di ve khi mua gia lan am ga vui dem ngay chuyen sinh the gioi hom nay mai noi ha minh nguoi phieu luu hanh tinh chien linh thang duong nhung tieng thanh trang chong khoa chat cua lock blue nao dai quy trai buon rap tuoi thich thuong'.split(' '));
  function findMovie(n, movies) {
    const words = plain(n).split(' '), raw = n.split(' ');
    const df = {};
    const list = (movies || []).filter(m => m.status !== 'HIDDEN').map(m => { const t = [...new Set([m.title, m.shortTitle].concat(m.aliases || []).map(plainOf).filter(Boolean))].map(x => x.split(' ')); if (t[0] && t[0].length > 1) t.push([t[0][0] + t[0][1]].concat(t[0].slice(2))); new Set(t.flat()).forEach(w => { df[w] = (df[w] || 0) + 1; }); return { m, t }; });
    let best = [];
    for (const { m, t } of list) {
      let top = null;
      for (const title of t) for (let i = 0; i < words.length; i++) for (let j = 0; j < title.length; j++) {
        let k = 0, fuzzy = 0;
        while (i + k < words.length && j + k < title.length) {
          const a = words[i + k], b = title[j + k];
          if (a === b && !(BACK[raw[i + k]] && raw[i + k] === 'voix')) { k++; continue; }
          if (a.length >= 5 && b.length >= 5 && near1(a, b)) { fuzzy++; k++; continue; }
          break;
        }
        if (!k) continue;
        const part = title.slice(j, j + k), strong = part.filter(w => !WEAK.has(w) && !/^\d+$/.test(w));
        // Một từ chỉ đủ khi từ đó riêng của đúng phim này; hai từ trở lên phải có từ mang nghĩa
        const good = k >= 2 ? strong.length >= 1 || k >= 3 || (j === 0 && part.join('').length >= 7) : strong.length === 1 && df[part[0]] === 1 && part[0].length >= (fuzzy ? 6 : 5);
        if (!good) continue;
        const score = part.join('').length + k * 2 - fuzzy * 2 + (k === title.length ? 4 : 0) + (j === 0 ? 2 : 0);
        if (!top || score > top.score) top = { score, m, span: [i, i + k] };
      }
      if (top) best.push(top);
    }
    best.sort((a, b) => b.score - a.score);
    if (!best.length) return null;
    const tie = best.filter(b => b.score >= best[0].score - 0.5);
    return { hit: tie.length === 1 ? best[0].m : null, tie: tie.map(b => b.m), span: best[0].span };
  }
  function findCinema(n, cinemas) {
    const p = ' ' + plain(n) + ' ';
    let best = null;
    for (const c of cinemas || []) {
      const name = plainOf(c.name).replace(/^beta /, ''), at = p.indexOf(' ' + name + ' ');
      if (at > -1 && (!best || name.length > best.name.length)) best = { c, name };
    }
    return best;
  }
  const CITY = [['ha noi', /\bha noi\b|\bthu do\b/], ['tp hcm', /\btphcm\b|\btp ho chi minh\b/]];
  function findCity(n, cinemas) {
    const p = plain(n);
    for (const [c, re] of CITY) if (re.test(p)) return (cinemas || []).map(x => x.city).find(x => plainOf(x).replace(/ /g, '') === c.replace(/ /g, '')) || c;
    for (const c of cinemas || []) if (c.city && new RegExp('\\b' + plainOf(c.city) + '\\b').test(p)) return c.city;
    return '';
  }

  const day = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
  const add = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
  const pad = (x) => String(x).padStart(2, '0');
  const real = (d) => { const t = Date.parse(d + 'T00:00:00Z'); return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; };   // 30/2 không có thật
  function findDate(n, today) {
    let m;
    if ((m = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(n)) && m[2] >= 1 && m[2] <= 12 && m[1] >= 1 && m[1] <= 31) {
      const y = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : Number(today.slice(0, 4));
      let d = y + '-' + pad(m[2]) + '-' + pad(m[1]);
      if (!real(d)) return { bad: m[0] };
      if (!m[3] && d < add(today, -60)) d = y + 1 + d.slice(4);
      return { date: d, at: m[0] };
    }
    if ((m = /\b(?:ngay|mung|mong) (\d{1,2})(?: thang (\d{1,2}))?\b/.exec(n)) && m[1] >= 1 && m[1] <= 31) {
      let y = Number(today.slice(0, 4)), mo = Number(m[2] || today.slice(5, 7));
      if (!m[2] && Number(m[1]) < Number(today.slice(8))) mo++;
      if (mo > 12) { mo = 1; y++; }
      let d = y + '-' + pad(mo) + '-' + pad(m[1]);
      if (!real(d)) return { bad: m[0] };
      if (m[2] && d < add(today, -60)) d = y + 1 + d.slice(4);
      return { date: d, at: m[0] };
    }
    if ((m = /\b(ngay kia|ngay motx|motx|ngay mot)\b/.exec(n))) return { date: add(today, 2), at: m[0] };
    if ((m = /\b(cuoi tuan)( nay| sau)?\b/.exec(n))) {
      const w = day(today), sat = add(today, w === 0 ? -1 : 6 - w), next = m[2] === ' sau' ? 7 : 0;
      const d = add(sat, next);
      return d < today ? { date: today, days: 1, at: m[0] } : { date: d, days: 2, at: m[0] };
    }
    if ((m = /\b(?:thu (hai|ba|tu|nam|sau|bay|[2-7])|t([2-7])|(chu nhat|cn))\b( tuan (?:sau|toi|toix))?/.exec(n))) {
      const w = m[3] ? 0 : (m[2] ? Number(m[2]) : num(m[1])) - 1;
      let k = (w - day(today) + 7) % 7;
      if (m[4]) { const mon = (8 - day(today)) % 7 || 7; k = mon + ((w + 6) % 7); }
      return { date: add(today, k), at: m[0] };
    }
    if ((m = /\btuan (sau|toi|toix)\b/.exec(n))) { const mon = (8 - day(today)) % 7 || 7; return { date: add(today, mon), days: 7, at: m[0] }; }
    if ((m = /\b(tuan nay|may ngay toi|may hom nua)\b/.exec(n))) return { date: today, days: 7, at: m[0] };
    if ((m = /\b(ngay mai|hom sau|sang mai|sangx mai|trua mai|chieu mai|chieuz mai|toi mai|toix mai|dem mai|khuya mai|mai)\b/.exec(n))) return { date: add(today, 1), at: 'mai' };
    if ((m = /\b(hom nay|bay gio|luc nay|ngay bay gio|(?:sang|sangx|trua|chieu|chieuz|toi|toix|dem|khuya|bua) nay)\b/.exec(n))) return { date: today, at: 'nay' };
    return null;
  }

  const PARTS = { sang: ['05:00', '11:59'], trua: ['10:30', '14:00'], chieu: ['12:00', '18:00'], toi: ['18:00', '23:59'], khuya: ['21:30', '26:00'] };
  const DAYREF = '(?:nay|mai|hom|thu|t[2-7]|cn|chu nhat|cuoi tuan|motx|ngay)';
  function findTime(n, nowMin, isToday) {
    const out = {};
    const part = /\b(sangx|buoi sang|sang som)\b/.test(n) || new RegExp('\\bsang ' + DAYREF).test(n) ? 'sang' : /\btrua\b/.test(n) ? 'trua'
      : /\b(chieuz|buoi chieu)\b/.test(n) || new RegExp('\\bchieu ' + DAYREF).test(n) ? 'chieu' : /\b(khuya|dem muonx|dem khuya)\b/.test(n) ? 'khuya'
        : /\b(toix|buoi toi|dem)\b/.test(n) || new RegExp('\\btoi ' + DAYREF).test(n) ? 'toi' : '';
    const hours = [];
    n = n.replace(/\b(\d{1,2}|mot|hai|ba|nam|muoi) ruoi\b(?! (nghin|trieu|tram|phut|tieng))/g, (x, h) => num(h) + ' gio ruoi');
    const re = /\b(?:(sau|tux|tu|truoc|den|toi|khoang|luc|gan|hon|qua)\s+)?(?:khoang |luc )?(\d{1,2})(?::(\d{2})|\s?(?:h|gio|g)\s?(\d{2}|ruoi|kem \d{1,2})?)(?:\s?(phut))?(?:\s(sangx?|trua|chieu[xz]?|toix?(?! \d)|dem|khuya))?(?=\s|$)/g;
    let m;
    const s = n.replace(/(\d{1,2})(h|g)(\d{2})\b/g, '$1:$3').replace(/(\d{1,2})(h|g)\b/g, '$1 gio');
    while ((m = re.exec(s))) {
      let h = Number(m[2]), mi = m[3] || m[4] || '0';
      if (h > 24) continue;
      if (/^kem/.test(mi)) { h -= 1; mi = 60 - Number(mi.slice(4)); } else mi = mi === 'ruoi' ? 30 : Number(mi);
      if (mi > 59) continue;
      // Buổi đứng ngay trước giờ cũng tính: "chiều 5 giờ", "tối mai 10 giờ"
      const lead = /\b(sangx|trua|chieu[xz]?|toix|khuya)(?: (?:nay|mai|qua|thu \S+|chu nhat))?(?: (?:luc|khoang))? ?$/.exec(s.slice(0, m.index) + (/^\s/.test(m[0]) ? ' ' : ''));
      const tail = (m[6] || (lead && lead[1]) || '').replace(/[xz]$/, ''), p = tail || part;
      if (h < 12 && !(!tail && p === 'chieu' && h > 7) && (p === 'toi' || p === 'chieu' || p === 'khuya' || p === 'dem' || (p === 'trua' && h < 5)) && !(h < 3 && /khuya|dem|toi/.test(p))) h += 12;
      else if (!p && h >= 1 && h <= 7) h += 12;                                    // rạp không mở lúc 1h đến 7h sáng
      else if (!p && h < 12 && isToday && h * 60 + mi < nowMin) h += 12;             // "9h" khi đã 10h sáng: là 21h
      const midnight = h === 24 || (h === 12 && /^(toi|khuya|dem)$/.test(p));       // "12h đêm": cuối ngày đó, không phải 12h trưa
      hours.push({ pre: m[1] || (midnight ? 'gan' : ''), at: m.index, len: m[0].length, v: midnight ? '23:59' : pad(h) + ':' + pad(mi) });
      re.lastIndex -= 0;
    }
    if (hours.length === 2 && /^(den|toi|truoc)$/.test(hours[1].pre || 'x')) { out.from = hours[0].v; out.to = hours[1].v; } else if (hours.length) {
      const h = hours[0];
      if (/^(sau|tux|tu|hon|qua)$/.test(h.pre) || /\b(tro di|tro len)\b/.test(n)) out.from = h.v;
      else if (/^(truoc|den)$/.test(h.pre) || /\btro (vex|ve|xuong)\b/.test(n)) out.to = h.v;
      else { out.near = h.v; if (!/^(khoang|gan)$/.test(h.pre)) out.exact = true; }
    }
    if (part && !hours.length) { out.part = part; out.from = PARTS[part][0]; out.to = PARTS[part][1] === '26:00' ? undefined : PARTS[part][1]; }
    if (hours.length) { out.raw = hours.length; out.hours = hours; out.src = s; }
    return out;
  }

  function findCount(n) {
    let m, c = 0;
    if ((m = new RegExp('\\b' + N + ' nguoi lon(?:.*?)\\b' + N + ' (?:tre em|dua|be|bex|tre)\\b').exec(n))) return num(m[1]) + num(m[2]);
    if ((m = new RegExp('\\b' + N + ' ?(?:cai |chiec |tam |cap )?(?:ve|ghe|nguoi|dua|slot|cho ngoi|thanh vien|vo chong|me con|bo con|ban|anh em|chi em|suat ve)\\b').exec(n)) && !new RegExp('\\b(?:suat|phim|thu|hang|tang) ' + m[1] + ' ').test(n.slice(Math.max(0, m.index - 6), m.index + m[0].length))) {
      c = num(m[1]);
      if (/ cap /.test(' ' + m[0] + ' ') || /^.{0,3} ?cap/.test(m[0])) c *= 2;
      return c;
    }
    if ((m = new RegExp('\\b' + N + ' cap\\b').exec(n))) return num(m[1]) * 2;
    if ((m = new RegExp('\\bcho ' + N + '(?= |$)(?! gio)').exec(n))) return num(m[1]);
    if (/\b(1|mot) minh\b|\bminh minh\b|\bdi le\b/.test(n)) return 1;
    if (/\b(voix|voi|cung|va|dan|cho) (?:minh va |minh voix |toi voi )?(ban gai|ban trai|nguoi yeu|vo|chong|crush|gau|bo|me|em gai|em trai|anh trai|chi gai|ban than|1 nguoi ban|con trai|con gai)\b|\bhen ho\b|\bcap doi\b|\bdoi minh\b|\b(2|hai) (dua|vc)\b|\bcouple\b/.test(n)) return 2;
    return 0;
  }
  function findSeats(text) {
    const out = [];
    const s = String(text).toUpperCase();
    // Ghế viết "E5", "E5-E6" (hai ghế thường), "H1-H2" (một ghế đôi; loại ghế do sơ đồ quyết định nên giữ cặp lại)
    for (const m of s.matchAll(/(^|[^A-Z0-9À-Ỹ])([A-Z])\s?(\d{1,2})(?:\s?-\s?([A-Z])(\d{1,2}))?(?![A-Z0-9:/])/g)) { if (/^[TKP]$/.test(m[2]) && !m[4] && (Number(m[3]) >= 13 || /^[2-7]$/.test(m[3]))) continue; out.push(m[4] ? m[2] + m[3] + '-' + m[4] + m[5] : m[2] + m[3]); }
    return [...new Set(out)];
  }

  const COMBO_WORDS = {
    'solo-snack': /combo solo snack/, 'couple-snack': /combo couple snack/, 'twin-couple': /bap hai vi doi|combo hai vi doi|bap 2 vi doi/, twin: /(bap|combo)( rang)? (hai|2) vi/, solo: /combo solo|combo don|combo (1|mot) nguoi/, couple: /combo couple|combo cap doi|combo doi|combo (2|hai) nguoi/, party: /combo party( gold)?|combo (3|ba) nguoi/, family: /combo (sieu nhom|family|gia dinh|nhom|(4|bon) nguoi)/,
    'corn-cheese': /bap( rang)?( vi)? pho ?mai/, 'corn-caramel': /bap( rang)?( vi)? caramel/, 'corn-sweet': /bap( rang)?( vi)? ngot/, 'drink-water': /nuoc suoi|nuoc loc/, 'drink-soda': /nuoc ngot|coca|pepsi|sprite|fanta|coke/, sausage: /xuc xich/, snack: /snack( khoai tay)?|khoai tay/
  };
  function findCombos(n, combos) {
    const out = {};
    let s = n;   // giữ dấu phân biệt (chieuz, toix) để phần còn lại vẫn đọc được giờ chiếu
    const take = (key, re) => {
      const after = new RegExp('(?:' + re.source + ') (?:x ?)?(\\d)(?! ?(?:nguoi|ve|ghe|dua|gio|vi|h)\\b)(?= |$)').exec(s), before = new RegExp('\\b' + N + '\\s(?:phan |cai |ly |chai |goi |que |suat |hop |set )?(?:' + re.source + ')').test(s);
      if (after && !before && (!combos || combos[key])) { out[key] = Math.max(1, Number(after[after.length - 1])); s = s.replace(after[0], ' | '); return; }
      const m = new RegExp('(?:\\b' + N + '\\s(?:phan |cai |ly |chai |goi |que |suat |hop |set )?)?(?:' + re.source + ')').exec(s);
      if (!m) return;
      if (combos && !combos[key]) return;
      out[key] = Math.min(10, (m[1] && num(m[1])) || 1);
      s = s.replace(m[0], ' | ');
    };
    for (const [k, re] of Object.entries(COMBO_WORDS)) take(k, re);
    if (!out['drink-soda'] && !out['drink-water'] && /(^| )(\d|mot|hai|ba|bon) (ly |chai |coc )?nuoc(?= |$)(?! (suoi|ngoai))|\bnuoc \d(?= |$)/.test(s)) take('drink-soda', /nuoc/);
    // Món Quản lý mới thêm: nhận theo tên đang bán
    for (const [k, c] of Object.entries(combos || {})) if (!COMBO_WORDS[k]) take(k, new RegExp(plainOf(c.name)));
    return Object.keys(out).length ? { combos: out, rest: s } : { combos: null, rest: s };
  }

  const GENRES = [['kinh di', /kinh di|phim ma|rung ron|dang so/], ['hoat hinh', /hoat hinh|anime|cartoon/], ['hai', /\bhaix\b|phim hai\b|haix huoc|hai huoc|vui nhon|cuoix/], ['tinh cam', /tinh cam|lang man|ngon tinh/], ['hanh dong', /hanh dong|danh nhau/], ['trinh tham', /trinh tham|pha an/], ['tam ly', /tam ly/], ['gia tuong', /gia tuong|vien tuong|phep thuat/], ['phieu luu', /phieu luu/], ['the thao', /the thao|bong da/], ['toi pham', /toi pham|hinh su/], ['giat gan', /giat gan/]];
  const findGenre = (n) => (GENRES.find(([, re]) => re.test(n)) || [''])[0];

  const YES = /^(co|ok|u|vang|da|duoc|dong y|dung|dung roi|chuan|chot|chot don|tiep|tiep tuc|lam di|dat di|dat luon|dat don|phai|nhat tri|duyet|xac nhan|uh u|co chu|co a|ok ban|ok luon|ok dat|ok chot|lay|lay di|duoc do|on|hop ly|the di|the cung duoc|chuyen luon|giu ghe nay|ung|giu di|lam luon)( .{0,12})?$/;
  const NO = /^(khong|thoi|khoi|khoi can|chua|khong can|khong phai|khong lay|bo qua|khong mua|khong them|de sau|nope?)( .{0,24})?$/;
  const LAST = /\b(cai cuoi|cuoi cung|suat cuoi|muonx nhat|tre nhat)\b/, FIRST = /\b(cai dau|dau tien|suat dau|som nhat|gan nhat|sap chieux nhat)\b/;

  // Tên trang khách hay gọi
  const PAGE_WORDS = [
    ['login', /dang nhap|dang ky/], ['schedule', /lich chieux?|suat chieux?/], ['prices', /(bang )?giax? ve|bang gia/], ['snacks', /bap nuoc|bap rang|do an/], ['news', /uu dai|khuyen mai|tin tuc|tin moi/], ['account', /tai khoan|thanh vien|ho so|thong tin ca nhan|don cua minh|ve cua minh/], ['support', /ho tro|khieu nai|cskh/], ['policy', /chinh sach|dieu khoan|quy dinh/], ['rent', /thue rap|thue phong/], ['cinemas', /(danh sach |trang )?rap/], ['home', /(trang )?chux?$|home/]
  ];

  // Ý định, xếp theo độ chắc chắn. in: tên; re trên câu đã gọn
  const INTENTS = [
    ['stop', /^(dung lai|dung|stop|ngung|khoan|im|tat di)$/],
    ['paid_no_ticket', /(chuyen khoan|chuyen tien|thanh toan|tra tien|chuyen) (roi|xong).*\bdon (hang )?(van|cu|chua)\b|(chuyen khoan|chuyen tien|thanh toan|tra tien) .*\bve (van )?(chua|khong) (ra|co|thay|den|vex|toi)\b|(chuyen khoan|chuyen tien|thanh toan|tru tien|bi tru|quet ma|tra tien|chuyen roi|mua)( .*)?(chua|khong|ma khong|van chua|chang)( .*)?(thay ve|co ve|nhan( duoc)? ve|xuat ve|ra ve|ve daux|nhan duoc gi|thay gi|co gi|duoc ve)|(chua|khong) (thay|co|nhan duoc|nhan) ve .*(tru tien|chuyen khoan|chuyen tien|thanh toan)|mat tien|bi tru tien|tru tien (roi )?ma|tien .*(tru|mat) .*(khong|chua)/],
    ['resend', /gui lai (ve|email|mail)|(chua|khong) (nhan|thay)( duoc)? (email|mail)|mat (email|mail) ve|gui ve (qua|vao|vex) (email|mail)/],
    ['refund_status', /hoan tien .*(chua|den daux|bao gio|khi nao|toi daux|the nao|may ngay|bao lau|sao roi|tien do|trang thai)|(bao gio|khi nao|bao lau|may ngay).*(hoan|nhan lai) ?tien|tien hoan|tien do hoan|(chua|khong) (nhan|thay)( duoc)? tien hoan|(kiem tra|tra cuu|xem) .*hoan tien|(chua|khong) .*hoan tien/],
    ['cancel_info', /(huy|tra|hoan) ve .*(duoc khong|the nao|nhu nao|truoc bao|mat phi|co mat|chinh sach|dieu kien|may lan|bao lau)|(chinh sach|dieu kien|quy dinh).*(huy|hoan|doix? tra)|co (duoc|the) (huy|hoan|tra)|cach huy|huy (truoc|duoc) may/],
    ['cancel', /\bhuy( giup| ho| gium| dum)?( minh| cho minh)?( cai| nhung| het| toan bo)?( ve| don| dat| booking| bc\d+)|\btra( lai)? ve\b|xin hoan tien|muon hoan tien|muon hoan ve|hoan ve\b|hoan tien (giup|cho|don|ve)|huy .*bc\d+/],
    ['change_show', /doix? (suat|gio|ngay|phim|lich|ve|ghe|rap)|chuyen (suat|sang suat|gio)|doix sang/],
    ['points', /\bdiem\b(?! danh)|hang (the|thanh vien)|len (hang|vip|vvip)|tich diem|beta club|the thanh vien|quyen loi thanh vien/],
    ['orders', /(don|ve|lich su|giao dich)( hang)? (cua (minh|toi|em|anh|chi)|gan (day|nhat)|da (dat|mua)|dat|mua)|(minh|toi|em) (da|co) (dat|mua) (nhung )?(ve|don|gi)|lich su (dat|mua)|xem lai ve|(tim|mo|cho xem|xem|hien|lay) (ve|don)( da mua| dien tu| cua minh)|ve dien tu|ma ve\b|don nao|ve sap (xem|toi)/],
    ['order_status', /(kiem tra|tra cuu|xem|tinh trang|trang thai|sao roi|the nao roi|toi daux|den daux).*(don|giao dich|thanh toan)|don .*(sao roi|the nao|toi daux|den daux|trang thai|chua)|(don|giao dich) (nay|do)|da nhan (duoc )?tien chua|thanh toan (xong|thanh cong) chua/],
    ['support', /(gap|noi chuyen|chat|lien he|goi|ket noi)( voix?| cho)? ?(nhan vien|tong dai|nguoi that|cskh|quan ly|admin|tu van)|khieu nai|phan anh|phan nan|gop y|to cao|hotline|so dien thoai (ho tro|cskh|rap)|gui (yeu cau|phieu) ho tro|(mat|quen|roi|bo quen|de quen) (do|dien thoai|vi|tui|o rap|ao)\b|that lac|phieu ho tro|thai do|ban qua|qua te|may lanh|dieu hoa hong|nhan vien (thai do|coc|khong)/],
    ['voucher', /\b(ma giam gia|ma giam|voucher|ma khuyen mai|code giam|nhap ma|ap ma|dung ma|co ma)\b/],
    ['offers', /khuyen mai|uu dai|giam giax?\b|\bsale\b|chuong trinh gi|tin (moiz|moi|tuc)|su kien|co gi (hot|moiz|moi)/],
    ['price', /(giax?|bang giax?|tien) (ve|ghe|xem phim|suat|bao nhieu|the nao)|(ve|ghe|suat)( nay| do| vip| doi| thuong)? (giax? )?(bao nhieu|nhieu tien|may tien|het may)|bao nhieu (tien )?(1|mot)? ?(ve|ghe)|giax? (hssv|sinh vien|hoc sinh|tre em|cuoi tuan|thu ba)|ve (re|dat) nhat|nhieu tien (1|mot) ve|bao nhieu tien$|hoc sinh .*giam|sinh vien .*(giam|giax?|uu)|ve (sinh vien|hssv|tre em|hoc sinh|nguoi giay)/],
    ['trailer', /trailer/],
    ['movie_info', /(noi dung|noi vex|ke vex|cot truyen|tom tat|review|dao dien|dien vien|ai dong|dai bao|dai may|bao nhieu phut|may phut|thoi luong|may tuoi|do tuoi|gioi han tuoi|bao nhieu tuoi|co hay khong|hay khong|thong tin|gioi thieu|chi tiet|dang (xem|tien)|co hay|co dang so|dai (bao|may))/],
    ['cinemas', /(rap|chi nhanh|cum rap) (nao|gi|o daux|o dau|gan|co)|(co|nhung|cac|danh sach|may|bao nhieu) rap\b|dia chi|(o|cho) (dau|daux) (co )?rap|rap .*(o daux|o dau|dia chi|duong nao)|\bgan (day|minh|nhat|toi)( nhat)?$|chi duong/],
    ['showtimes', /(suat|lich) ?(chieux?|nao|gi|som|muonx?|cuoi|dau)|may gio (chieux?|co)|(chieux?|co) (luc )?may gio|gio (nao|chieux?)|(con|co) suat|lich (phim|hom|toi|mai|tuan)|chieux (o daux|luc nao|khi nao|ngay nao)|khi nao (chieux?|co)/],
    ['book', /\b(dat|mua|book|lay|chot|giu)( giup| ho| gium| dum| them| luon| ngay)*( cho| minh| toi| em)*( |$).*\b(ve|ghe|cho|suat|phim)\b|\b(muon|di|cho|dinh|ru|thich) (di )?(xem|ngo) |\bxem phim\b.*\b(voix|cung|toi|toix|mai)\b|\bdat ve\b|\bmua ve\b|\bchon (giup |ho )?(ghe|cho)\b|^(cho (minh |toi |em )?)?\d+ (ve|ghe|cho|suat)\b/],
    ['combos', /bap (nuoc|rang)|\bcombo\b|do an|nuoc uong|an vat|\bdoid\b|bap va nuoc|mua bap|(co|ban|banx) (gi )?(bap|nuoc)|(xem|co|cac|nhung) (cac |nhung )?mon\b/],
    ['movies', /phim (gi|nao|hay|moiz?|hot|dang|sap|cho|kinh|hoat|tinh|hanh|haix)|(co|xem|chieux|nhung|cac|danh sach|may) phim|goi y( phim)?|(nen )?xem gi|dang chieux|sap chieux|tu van phim|\bphim\b.*\b(hay|gi|nao)\b/],
    ['human_smalltalk', /^(xin chao|chao|hello|alo|hi|hey|chao ban|chao bot|e bot|bot oi|betabot oi|ban oi|em oi|ad oi|oi)( .{0,14})?$/],
    ['thanks', /cam on|\btks\b|\bthank|\btuyet( voi)?\b|gioi qua|xin cam on|\bbye\b|tam biet/],
    ['help', /(ban|bot|em|may) (lam|giup|biet|co the|la) (duoc |lam )?(gi|ai|nhung gi)|^(giup|tro giup|huong dan|menu|help|giup minh|giup voix?)$|lam duoc (gi|nhung gi)|co the (lam|giup) (gi|minh)|ban la ai|biet lam gi/]
  ];

  // Lệnh thao tác trên trang
  function findPageCommand(n, text) {
    let m;
    // Khách đọc số trên nút ("hiện số"): js/betabot-agent.js đổi thành câu này, kèm mã phần tử
    if ((m = /^(?:Bấm|Press) “(.*)” \((e\d+)\)$/.exec(String(text).trim()))) return { cmd: 'click', label: m[1], ref: m[2] };
    if (/\b(cuon|keo|luot)( trang| man hinh)?( di| giup)? (xuong|len)( cuoi| dau)?/.test(n) || /\b(vex|len|ve|toi|xuong) (dau|cuoi) trang\b/.test(n)) return { cmd: 'scroll', to: /cuoi trang|xuong cuoi/.test(n) ? 'bottom' : /dau trang|len dau/.test(n) ? 'top' : /xuong/.test(n) ? 'down' : 'up' };
    if (/^(quay lai|tro lai|back|lui lai|vex trang truoc|quay vex)( trang truoc| di)?$/.test(n)) return { cmd: 'back' };
    if (/\b(trang nay|man hinh nay)( .*)?(co gi|noi gi|la gi|lam gi|dung de|viet gi|the nao)|\bdoc (giup |ho )?(minh )?(trang|noi dung trang)|\btom tat trang|dang o (trang|daux|dau)/.test(n)) return { cmd: 'read' };
    if ((m = /\b(?:bam|nhan|click|an|chon)(?: giup| ho| gium)?(?: minh)?(?: vao| vo)? (?:cai |cho )?(?:nut|muc|o|link|chu|tab) (.+)$/.exec(n)) || (m = /^(?:bam|click|nhan vao|an vao|bam vao)(?: giup| ho)?(?: vao)? (.+)$/.exec(n))) {
      const label = plain(m[1]).replace(/ (giup|di|minh|ho)( minh)?$/, ''), k = label.split(' ').length, w = String(text).trim().split(/\s+/);
      // Giữ chữ gốc có dấu để hiện cho khách và khớp đúng nút
      for (let i = w.length - k; i >= 0; i--) { const t = w.slice(i, i + k).join(' ').replace(/^["“']|["”'.!?]+$/g, ''); if (plainOf(t) === label) return { cmd: 'click', label: t }; }
      return { cmd: 'click', label };
    }
    const f = /(?:điền|nhập|gõ|ghi|dien|nhap)\s+["“']?(.+?)["”']?\s+(?:vào|vô|vao|vo)\s+(?:ô|o|mục|muc|chỗ|cho|phần|phan)?\s*(.+)$/i.exec(String(text).trim());
    if (f) return { cmd: 'fill', value: f[1].trim(), label: f[2].trim() };
    if ((m = /\b(mo|vao|den|toi|sang|chuyen den|chuyen sang|dua minh den|dua minh toi|dan minh den|xem|qua|vex|di den|di toi)( giup| ho| cho minh)?( trang| muc| phan)? (.+)$/.exec(n))) {
      const strong = /^(mo|vao|den|chuyen den|chuyen sang|sang|qua|vex|di den|di toi|dua minh den|dua minh toi|dan minh den)$/.test(m[1]) || m[3];
      const rest = m[4].replace(/^trang /, ''), p = strong && PAGE_WORDS.find(([, re]) => new RegExp('^(?:cac |danh sach )?(?:' + re.source + ')').test(rest));
      if (p) return { cmd: 'open', page: p[0] };
      if (strong && /^(mo|vao)$/.test(m[1]) && /\btrang phim\b/.test(n)) return { cmd: 'open', page: 'movie' };
    }
    if (/^dang nhap( giup| di| cho minh)?$|^(minh )?(muon|can) dang nhap$|^dang ky( tai khoan)?$/.test(n)) return { cmd: 'open', page: 'login' };
    if (/\b(tieng anh|english)\b/.test(n) && /doix|chuyen|sang|switch|language|dung|in english/.test(n)) return { cmd: 'lang', lang: 'en' };
    if (/\btieng viet\b|\bvietnamese\b/.test(n) && /doix|chuyen|sang|switch|vex|dung/.test(n)) return { cmd: 'lang', lang: 'vi' };
    return null;
  }

  function parse(text, ctx) {
    ctx = ctx || {};
    const n = fold(text), out = { text: String(text || ''), n };
    const code = /\bBC[-_]?[A-Z0-9_-]{4,}\b/i.exec(out.text);
    if (code) out.code = code[0].toUpperCase();
    let rest = code ? n.replace(fold(code[0]), 'bc0') : n;
    out.page = findPageCommand(n, out.text);

    const mv = findMovie(rest, ctx.movies);
    if (mv) { if (mv.hit) out.movie = mv.hit; else out.movies = mv.tie; const w = rest.split(' '); w.splice(mv.span[0], mv.span[1] - mv.span[0], 'mvx'); rest = w.join(' '); }
    const cn = findCinema(rest, ctx.cinemas);
    if (cn) { out.cinema = cn.c; rest = (' ' + rest + ' ').replace(new RegExp(' ' + cn.name.split(' ').map(w => '(?:' + [w].concat(Object.keys(BACK).filter(b => BACK[b] === w)).join('|') + ')').join(' ') + ' '), ' cnx ').trim(); } else { const c = findCity(rest, ctx.cinemas); if (c) { out.city = c; rest = rest.replace(/\bha noi\b|\btphcm\b/, 'ctx'); } }

    const seats = findSeats(out.text.replace(code ? code[0] : '\u0000', ' '));
    if (seats.length) out.seats = seats;
    const cb = findCombos(rest, ctx.combos);
    if (cb.combos) out.combos = cb.combos;
    out.rest = rest = cb.combos ? cb.rest : rest;
    out.noCombo = /(\b(khong|khoi|khong can)( .{0,10})? (bap|nuoc|combo|do an|an uong)|\bkhong (an|uong|an uong) gi\b|(?<!\d )\bthoi (khoi |khong )?(bap|nuoc|combo|do an|an uong))/.test(n);
    if (out.noCombo) delete out.combos;
    out.wantCombo = !out.noCombo && !out.combos && /\bbap (va )?nuoc\b|\bcombo\b|\bbap rang\b|\bdo an\b|\bbap\b/.test(n);

    // Thứ tự trong danh sách vừa hiện ("suất thứ 2", "số 3", "cái đầu")
    const ord = /\b(?:suat|phim|cai|so|lua chon|phuong an|don|dong)(?: thu| so)? (\d|mot|hai|ba|bon|nam)\b(?!:| (?:gio|ruoi|h|ve|ghe|nguoi|suat|phim))/.exec(rest);
    if (ord) out.ordinal = num(ord[1]);
    else if (FIRST.test(rest)) out.ordinal = 1;
    else if (LAST.test(rest)) out.ordinal = -1;
    const dateText = (ord ? rest.replace(ord[0], ' ') : rest).replace(/\bsang\b/g, /[à-ỹđ]/i.test(out.text.normalize('NFC')) ? 'qua' : 'sang').replace(/\b(doix?|chuyen)( ve| suat| ghe| phim| lich)? sang\b/g, '$1');   // "đổi vé sang ngày khác": sang, không phải sáng

    // "2 vé... đổi ý lấy 3 vé": phần nói sau thay phần nói trước
    const fix = (/\b(?:doix? y|a nham|nham roi|a quen|a khong)\b(.*)$/.exec(rest) || [])[1] || '';
    const fixDate = fix && findDate(fix, ctx.today), d = fixDate && !fixDate.bad ? fixDate : findDate(dateText, ctx.today);
    if (d && d.bad) out.badDate = d.bad;
    else if (d) { out.date = d.date; if (d.days) out.days = d.days; }
    const isToday = !d || d.date === ctx.today;
    const t = findTime((/\d ?(h|g|gio|:\d)/.test(fix) ? fix : dateText).replace(/\b\d{1,2}\/\d{1,2}(\/\d+)?\b/g, ' '), ctx.nowMin == null ? 0 : ctx.nowMin, isToday);
    if (t.raw || t.part) out.time = { from: t.from, to: t.to, near: t.near, exact: t.exact, part: t.part };
    if (/\b(muonx hon|tre hon|gio khac muonx|suat sau|tre xiu|muonx xiu)\b/.test(n)) out.shift = 'later';
    else if (/\b(som hon|suat truoc|som xiu)\b/.test(n)) out.shift = 'earlier';
    const kid = /\b(\d) (?:nguoi )?lon(?: va| voix)? (\d) (?:nho|be|bex|tre em|tre)\b/.exec(rest); if (kid) out.count = Number(kid[1]) + Number(kid[2]);
    if (/\bve doi\b/.test(rest)) out.count = 2;
    const more = new RegExp('\\b(them|botx|bot|giam)\\s' + N + '\\s(nguoi|ghe|ve|dua|cho)\\b').exec(rest);
    if (more) out.countBy = (more[1] === 'them' ? 1 : -1) * num(more[2]);
    else if (/\b(ban|vo|chong|em|anh|chi|con|bo|me|nguoi yeu)( minh| em| anh)? (di them|di cung nua|cung di nua)\b|\b(them|co them) (ban|vo|chong|em|anh|chi|con|bo|me)( minh| em)? (di|nua)\b/.test(rest)) out.countBy = 1;
    const noDow = (x) => x.replace(/\bthu (hai|ba|tu|nam|sau|bay|\d)\b|\bt[2-7]\b/g, ' ');
    const cnt = (fix && findCount(noDow(fix))) || findCount(noDow(rest));
    if (cnt && !out.countBy) out.count = cnt;
    if (/\bghe (doi|cap)\b|\bsweet ?box\b|\bghe tinh nhan\b/.test(rest)) out.seatType = 'sweetbox';
    else if ((/\bvip\b/.test(rest) && !/len vip|hang vip|the vip/.test(rest)) || /\bghe (xin|xinx|ngon|tot|em|xix?n so) hon\b|\bnang (cap|hang) ghe\b/.test(rest)) out.seatType = 'vip';
    else if (/\bghe thuong\b|\bre (nhat|thoi)\b|\bloai re\b/.test(rest)) out.seatType = 'standard';
    const row = /\bhang ([a-l])\b(?! ?\d)|\brow ([a-l])\b/.exec(rest);   // "ghế hàng G"
    if (row) out.position = 'row:' + (row[1] || row[2]).toUpperCase();
    const wish = rest.replace(/\b(khong|dung|tranh|ne)( (thich|muon|lay|ngoi|chon|o))* (hang dau|hang truoc|gan man hinh|hang cuoi|hang sau|phia sau|phia truoc|loi di)\b/g, ' ');   // "không thích hàng đầu" không phải là muốn hàng đầu
    if (row) { /* đã rõ hàng */ } else if (/\b(hang|ghe|ngoi|o)? ?(phia sau|hang cuoi|hang sau|cuoi phong|sau cung|tren cao)\b/.test(wish)) out.position = 'back';
    else if (/\b(gan man hinh|hang dau|hang truoc|phia truoc)\b/.test(wish)) out.position = 'front';
    else if (/\b(gan loi di|canh loi di|sat loi di|ngoai bia|sat bia)\b/.test(wish)) out.position = 'aisle';
    else if (/\b(o giua|chinh giua|ghe giua|hang giua|giua phong|giua rap|trung tam|vip giua|thuong giua|giua)\b/.test(wish)) out.position = 'middle';
    const price = /\b(?:duoi|toi da|khong qua|khoang|tam|re hon)\s(\d{4,7})\b/.exec(rest);
    if (price) out.maxPrice = Number(price[1]);
    out.genre = findGenre(rest);
    const age = /\b(?:be|bex|con|chau|em|con trai|con gai|nguoi)?\s?(\d{1,2}) tuoi\b/.exec(rest);
    if (age) out.age = Number(age[1]); else if (/\b(tre em|tre con|cho be|cho bex|em be|em bex|bex nha|be nha|gia dinh co|con nho|cac bex|thieu nhi|ca gia dinh|cax gia dinh|cax nha)\b/.test(rest)) out.age = 6;
    if (/\b(nao cung duoc|gi cung duoc|sao cung duoc|tuy (ban|bot|em)|(chon|dat|lay) (giup|ho|dai|dum|bua)|tu chon|ban chon|bot chon|bat ky|de bot|cho nao cung|ghe nao cung|chon di)\b/.test(n)) out.auto = true;
    if (/\b(o |cho |rap )?(dau|daux|rap nao|cho nao) cung (duoc|ok)\b|\brap (bat ky|nao gan)\b|\brap nao\b.*\b(con|co|chieux?)\b.*\bsuat\b/.test(n)) out.anyPlace = true;
    const fm = /\b(3d|imax|4dx|long tieng|phu de|thuyet minh)\b/.exec(rest);
    if (fm) out.format = { 'long tieng': 'lồng tiếng', 'phu de': 'phụ đề', 'thuyet minh': 'lồng tiếng' }[fm[1]] || fm[1].toUpperCase();
    if (/\b(re nhat|gia re|giax re|re thoi|tiet kiem nhat)\b/.test(rest)) out.cheap = true;
    if (/\b(phim nay|phim do|phim ay|bo nay|bo do|nay phim)\b/.test(rest)) out.thisMovie = true;
    if (/\b(don nay|don do|ve nay|ve do|no)\b/.test(rest)) out.thisOrder = true;
    const v = /(?:\bmã|\bma|voucher|code)(?:\s+(?:giảm giá|giam gia|voucher|là|la|này|nay|khuyến mãi|:))*\s*[:"']?\s*([A-Za-z][A-Za-z0-9_-]{3,19})\b/i.exec(out.text);
    if (v && !/^BC\d/i.test(v[1]) && /^[A-Z0-9_-]+$/.test(v[1]) && (/\d/.test(v[1]) || v[1] === v[1].toUpperCase())) out.voucher = v[1].toUpperCase();

    out.yes = YES.test(n) && !/khong/.test(n);
    out.no = NO.test(n) && !/khong (thay|co|nhan|duoc)/.test(n);
    out.quit = /\b(khong dat nua|thoi khong (dat|xem|mua)|bo di|huy bo|khong xem nua|khong mua nua|de khi khac|de hom khac|thoi khoi|ket thuc|lam lai tu dau|dat lai tu dau)\b/.test(n);
    out.number = /^(\d{1,2}|mot|hai|ba|bon|nam|bay|tam)$/.test(n) ? num(n) : 0;
    out.intents = INTENTS.filter(([, re]) => re.test(rest) || (rest !== n && re.test(n))).map(x => x[0]);
    out.intent = out.intents[0] || '';
    return out;
  }
  return { parse, fold, plain, plainOf, findMovie, findCinema, findDate, findTime, findGenre, findCombos, near1 };
});
