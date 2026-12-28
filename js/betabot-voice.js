// js/betabot-voice.js - Tai và miệng của BetaBot: nghe khách nói, đọc câu trả lời.
// Dùng bộ nghe có sẵn của trình duyệt (SpeechRecognition), web không ghi âm, không gửi âm thanh về máy chủ của mình.
// Trình duyệt có thể gửi âm thanh tới Google hoặc Apple để đổi thành chữ (đã ghi trong policy.html).
//   spoken(text, ctx): đổi câu nói thành câu dễ hiểu cho bộ não ("mười chín giờ ba mươi" -> "19:30"). Chạy được trong Node để kiểm thử.
//     ctx = { movies, cinemas }: sửa tên phim, tên rạp nghe nhầm theo cách phát âm (names)
//   dangling(text): câu còn dở ("đặt hai vé ở"), chờ khách nói tiếp rồi ghép lại
//   fix(text, parse): câu tự sửa giữa chừng; beyond(heard, said): lọc tiếng vọng khi khách nói chen
//   create(on): bộ điều khiển micro; on = { interim, final, state, error, score, barge, clean, unsure }
//     barge(): true thì vẫn nghe trong lúc đọc để khách nói chen (máy tính); điện thoại phải chạm micro để ngắt lời
//     state: off | listening | speaking | blocked (trình duyệt đòi chạm micro lại, hay gặp sau khi chuyển trang)
(function (g) {
  'use strict';
  // ------------------------------------------------ Câu nói -> câu viết
  const DIG = { 'không': 0, 'một': 1, 'hai': 2, 'ba': 3, 'bốn': 4, 'tư': 4, 'năm': 5, 'lăm': 5, 'sáu': 6, 'bảy': 7, 'bẩy': 7, 'tám': 8, 'chín': 9 };
  const D = '(?:một|hai|ba|bốn|năm|sáu|bảy|bẩy|tám|chín)', B = '(?<![\\p{L}\\d])', E = '(?![\\p{L}\\d])';
  const re = (s) => new RegExp(B + s + E, 'giu');
  const UNIT = '(?=\\s+(?:giờ|phút|rưỡi|tháng|tuổi|người|vé|ghế|ly|phần|hộp|cái|combo))';
  // Tên riêng bộ nghe tiếng Việt hay viết theo âm. Phim mới có tên nước ngoài thì thêm một dòng ở đây.
  const SOUND = [
    ['(?:su|xu|sư|xư|sứ|sú|sô)\\s?(?:du|dư|giu|dzu|zu|ju|dù|dụ|rư|ru)\\s?(?:mê|me|mi|mì|mề|mế|mẹ)', 'suzume'], ['(?:sushi|su si|xu xi|su shi)\\s?(?:mê|me|mi)', 'suzume'], ['(?:blue|blu|bờ lu|bu lu|bơ lu|lu)\\s(?:lốc|lóc|lọc|lộc|lót|lốt|look|log|luck|lock)', 'blue lock'], ['(?:sao|sô|sóc|son|sean|shawn|xôn)\\s(?:the|đờ|dờ|thơ)\\s(?:síp|ship|xíp|sheep)', 'shaun the sheep'],
    ['(?:com|cơm|công|còm|cam)\\s(?:bo|bô|bồ|pô)', 'combo'], ['(?:cúp|cắp|cặp|khắp)\\s(?:bồ|pồ|bô|pô)', 'couple'], ['(?:xô|sô|so)\\s(?:lô|lo)', 'solo'], ['(?:víp|vi ai pi|vê i pê)', 'VIP'], ['(?:trai|trây|chây|chai|tray)\\s(?:lơ|lờ)', 'trailer'], ['(?:cô|co)\\s(?:ca|ka)', 'coca'], ['bê ta', 'Beta'], ['(?:i mắc|ai mắc|ai mác|i mác)', 'IMAX']
  ].map(([a, b]) => [re(a), b]);
  const LETTER = { a: 'A', b: 'B', 'bê': 'B', 'bờ': 'B', c: 'C', 'xê': 'C', 'cê': 'C', d: 'D', 'đê': 'D', 'dê': 'D', e: 'E', 'ê': 'E', f: 'F', 'ép': 'F', 'ép phờ': 'F', g: 'G', 'giê': 'G', 'gờ': 'G', h: 'H', 'hát': 'H', 'hắt': 'H' };
  const SEAT = '(?:' + Object.keys(LETTER).sort((a, b) => b.length - a.length).join('|') + ')\\s?(?:\\d{1,2}|' + D + ')';
  const val = (w) => (w == null ? 0 : /^\d+$/.test(w) ? Number(w) : DIG[w.toLowerCase()]);
  // Tên phim, tên rạp nghe nhầm vần: so theo cách phát âm chứ không theo mặt chữ, phim mới nhập cũng dùng được ngay.
  // Gộp các âm hay lẫn giữa các vùng miền (tr/ch, s/x, d/gi/r/v, l/n) và phụ âm cuối (n/ng/nh, t/c/ch); dấu thanh bỏ qua.
  const bare = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/đ/g, '₫').replace(/[\u0300-\u036f]/g, '');
  function sound(w) {
    const m = /^(ngh|ng|nh|gh|gi(?=[aeouy])|ph|th|tr|ch|kh|qu|[bcdghklmnprstvx₫])?(.*)$/.exec(bare(w)), a = m[1] || '';
    const on = { ngh: 'ng', gh: 'g', gi: 'z', d: 'z', r: 'z', v: 'z', tr: 'ch', s: 'x', k: 'c', n: 'l' }[a] || a;
    return [on, m[2].replace(/y/g, 'i').replace(/(ng|nh)$/, 'n').replace(/(ch|c)$/, 't')];
  }
  const NUM = { '1': 'một', '2': 'hai', '3': 'ba', '4': 'bốn', '5': 'năm', '6': 'sáu', '7': 'bảy', '8': 'tám', '9': 'chín' };
  const off1 = (r, q) => { if (Math.abs(r.length - q.length) > 1 || Math.max(r.length, q.length) < 2) return false; let i = 0, j = 0; while (i < r.length && r[i] === q[i]) i++; while (j < Math.min(r.length, q.length) - i && r[r.length - 1 - j] === q[q.length - 1 - j]) j++; return Math.max(r.length, q.length) - i - j <= 1; };
  function gap(a, b) {   // 0: cùng chữ, 0.35: phát âm lẫn nhau được, 0.7: lệch một chút, 9: khác hẳn
    a = NUM[a] || a; b = NUM[b] || b;
    if (bare(a) === bare(b)) return 0;
    const [x, r] = sound(a), [y, q] = sound(b);
    if (x === y && r === q) return 0.35;
    return (x === y && off1(r, q)) || (r === q && r.length > 1) ? 0.7 : 9;
  }
  const COMMON = /^(me minh)$/;   // trùng âm với tên phim nhưng là lời nói thường ngày
  function names(t, ctx) {
    const list = [];
    ((ctx && ctx.movies) || []).forEach(m => { if (m.status !== 'HIDDEN') [m.shortTitle, m.title].forEach(x => { if (!x) return; const s = String(x).split(':')[0], w = s.split(' '); list.push(s); if (w.length > 4) list.push(w.slice(0, 4).join(' ')); }); });
    ((ctx && ctx.cinemas) || []).forEach(c => list.push(String(c.name || '').replace(/^Beta\s+/i, '')));
    const wordsIn = (s) => String(s).match(/[\p{L}\d]+/gu) || [];
    for (const name of [...new Set(list)].sort((a, b) => b.length - a.length)) {
      const want = wordsIn(name), n = want.length, have = [...t.matchAll(/[\p{L}\d]+/gu)];
      if (n < 2) continue;
      let best = null;
      for (let i = 0; i + n <= have.length; i++) {
        const part = have.slice(i, i + n).map(x => x[0]), cost = part.reduce((s, w, k) => s + gap(w, want[k]), 0);
        if (cost <= (n < 3 ? 0.36 : 0.35 * n + 0.01) && !COMMON.test(part.map(bare).join(' ')) && (!best || cost < best.cost)) best = { cost, a: have[i].index, b: have[i + n - 1].index + part[n - 1].length };
      }
      if (best && best.cost) t = t.slice(0, best.a) + name.trim() + t.slice(best.b);
    }
    // "hai vé mẹ mình": đứng ngay sau "vé", "phim" và không phải đang kể về mẹ
    if (list.some(x => /^mẹ mìn$/i.test(x.trim()))) t = t.replace(/((?:vé|phim|suất|xem)\s)mẹ mình(?!\s(?:đi|xem|muốn|thích|nữa|với|và|bị|già|cần))(?![\p{L}])/giu, '$1Mẹ Mìn');
    return t;
  }
  function numbers(t) {
    return t
      .replace(re('(hai|ba)\\s(một|mốt|' + D.slice(3, -1) + ')(?=\\s+tháng)'), (m, a, b) => String(val(a) * 10 + (/^mốt$/i.test(b) ? 1 : val(b))))
      .replace(re('(' + D + ')\\s(?:mươi|chục)(?:\\s(mốt|một|hai|ba|bốn|tư|năm|lăm|sáu|bảy|bẩy|tám|chín))?'), (m, a, b) => String(val(a) * 10 + (/^mốt$/i.test(b || '') ? 1 : val(b))))
      .replace(re('(hai|ba|bốn|năm)\\s(mốt|tư|lăm)'), (m, a, b) => String(val(a) * 10 + (/^mốt$/i.test(b) ? 1 : val(b))))
      .replace(re('mười(?:\\s(một|hai|ba|bốn|tư|lăm|sáu|bảy|bẩy|tám|chín))?'), (m, a) => String(10 + val(a)))
      .replace(new RegExp(B + '(' + D + ')' + UNIT, 'giu'), (m, a) => String(val(a)))
      .replace(new RegExp('((?:giờ|giờ kém|tháng|ngày|mùng|mồng)\\s)(' + D + ')' + E, 'giu'), (m, a, b) => a + val(b));
  }
  // Tiếng đệm khi nói và lời gọi tên bot ở đầu câu
  const FILLER = re('(?:ờ|ờm|ừm|ưm|um|uh|umm|hmm)[,.]?'), CALL = /^\s*(?:à |này |ê |hey |ok(?:ay)? )?(?:bê ta|beta)\s?(?:bot|bốt|bót|bóp)(?: ơi)?[,.!]?\s+(?=\S)/iu;
  const MORE = /(?:^|\s)(?:ờ|ờm|ừm|ưm|ở|và|với|cho|cho mình|lúc|vào|của|là|thì|mà|nhưng|nếu|từ|đến|khoảng|tầm|rồi|hoặc|hay là|không phải|à nhầm|ủa|at|and|for|on|with|the)[,.…]?$/iu, OPEN = /(?:^|\s)(?:đặt|mua|lấy|thêm|cho mình|cho em|cho tôi)(?:\s(?:một|hai|ba|bốn|năm|sáu|bảy|tám|\d)(?:\s(?:vé|ghế|combo)(?:\s(?:phim|suất|rạp|ngày)))?|\své\s(?:phim|suất|rạp|ngày))?$/iu;
  const dangling = (s) => { const t = String(s || '').normalize('NFC').trim(); return MORE.test(t) && t.split(/\s+/).length > 1 || OPEN.test(t); };
  function spoken(text, ctx) {
    let t = ' ' + String(text || '').normalize('NFC').replace(FILLER, ' ').replace(CALL, ' ').replace(/\s+/g, ' ').trim() + ' ';
    for (const [a, b] of SOUND) t = t.replace(a, b);
    t = names(t, ctx);
    t = t.replace(re('(' + D + '|\\d{1,2})\\s(?:về|vẽ|vẻ|vè|vế|vẹ)(?!\\s(?:nhà|sớm|muộn|trước|sau|quê))'), '$1 vé');
    t = t.replace(re('(?:h|hát|hắt)\\s?(một hai|ba bốn|năm sáu|bảy tám|1 2|3 4|5 6|7 8)'), (m, a) => { const [x, y] = a.split(' ').map(val); return 'H' + x + '-H' + y; });   // ghế đôi
    t = numbers(t);
    t = t.replace(new RegExp('(hàng\\s(?:ghế\\s)?)(' + Object.keys(LETTER).sort((a, b) => b.length - a.length).join('|') + ')' + E, 'giu'), (m, a, l) => a + LETTER[l.toLowerCase()]);
    t = t.replace(new RegExp('((?:suất|lúc|chiếu|tầm|khoảng)\\s)(\\d{1,2})\\s(00|15|30|45)(?!\\s?(?:vé|người|ghế|tuổi|phút|nghìn|ngàn|k)|[\\p{L}\\d:])', 'giu'), (m, a, h, p) => (Number(h) < 24 ? a + h + ':' + p : m));
    t = t.replace(/(\d{1,2}) giờ rưỡi/giu, '$1:30').replace(/(\d{1,2}) rưỡi(?![\p{L}\d])/giu, '$1:30')
      .replace(/(\d{1,2}) giờ (\d{1,2})(?: phút)?(?! ?(?:người|vé|ghế|tuổi)|[\p{L}\d:])/giu, (m, h, p) => (Number(p) < 60 ? h + ':' + p.padStart(2, '0') : m));
    // "ghế e bốn e năm", "ghế ê bốn và năm"
    t = t.replace(new RegExp('(ghế\\s)(' + SEAT + '(?:(?:\\s|,|\\svà\\s|\\svới\\s)+(?:' + SEAT + '))*)' + E, 'giu'), (m, a, list) => a + (list.match(new RegExp(SEAT, 'giu')) || []).map(s => { const x = /^(.+?)\s?(\d{1,2}|[\p{L}]+)$/u.exec(s); return (LETTER[x[1].toLowerCase()] || x[1].toUpperCase()) + val(x[2]); }).join(', '));
    return t.replace(/\s+/g, ' ').trim();
  }
  // Câu tự sửa giữa chừng: "hai vé tối nay, à nhầm, tối mai" -> "hai vé tối mai". parse là bộ hiểu câu (js/betabot-nlu.js).
  // Phần nói sau thắng: tìm cụm từ ngắn nhất ở phần trước mang cùng loại thông tin rồi bỏ cụm đó.
  const OOPS = re('[,.]?\\s*(?:(?:à|ấy|ý|í|ơ|ôi|ủa)[,]?\\s(?:không|nhầm|lộn|quên)(?:\\srồi)?|(?:mình |tôi |em )?nói (?:nhầm|lộn)(?:\\srồi)?|(?:ý|í) (?:mình|tôi|em) là|no wait|i mean|sorry i meant)[,.]?');
  const FIELDS = ['movie', 'cinema', 'city', 'date', 'time', 'count', 'seats', 'combos', 'seatType', 'position', 'ordinal'];
  function fix(text, parse) {
    const parts = String(text || '').split(OOPS).map(s => s.trim());
    return parts.slice(1).reduce((a, b) => (a && b ? merge(a, b, parse) : b || a), parts[0]) || text;
  }
  function merge(a, b, parse) {
    const pb = parse(b), eq = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    let w = a.split(/\s+/);
    for (const f of FIELDS.filter(k => pb[k])) {
      const pa = parse(w.join(' ')), same = f === 'cinema' && !pa.cinema ? 'city' : f === 'city' && !pa.city ? 'cinema' : f;
      if (!pa[same]) continue;
      // "bảy giờ tối mai, à nhầm, tám giờ": giữ chữ "tối", chỉ bỏ "bảy giờ"
      const gone = (p) => !p[same] || (f === 'time' && !p.time.near && pb.time.near && !pb.time.part);
      const keep = FIELDS.filter(k => k !== same && !pb[k]);
      find: for (let n = 1; n <= Math.min(7, w.length); n++) for (let i = 0; i + n <= w.length; i++) {
        const left = w.slice(0, i).concat(w.slice(i + n)), p = parse(left.join(' '));
        if (gone(p) && keep.every(k => eq(p[k], pa[k]))) { w = left; break find; }
      }
    }
    return (w.join(' ') + ' ' + b).trim();
  }
  // Micro mở lúc BetaBot đang đọc sẽ nghe lại chính giọng BetaBot. Trả phần khách nói thêm, rỗng nếu chỉ là tiếng vọng.
  const wordsOf = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').split(/[^a-z0-9]+/).filter(Boolean);
  function beyond(heard, said) {
    const own = new Set(wordsOf(said)), list = String(heard || '').trim().split(/\s+/), mine = (w) => wordsOf(w).every(x => own.has(x));
    if (/^(dừng|dừng lại|khoan|khoan đã|thôi|im|stop|wait)( .{0,12})?$/iu.test(list.join(' '))) return list.join(' ');
    const fresh = list.filter(w => !mine(w)).length;
    if (fresh < 2 || fresh / list.length < 0.25) return '';
    let i = 0; while (i < list.length && mine(list[i])) i++;   // bỏ đoạn vọng ở đầu, từ 3 chữ trở lên mới chắc là vọng
    return list.slice(i >= 3 ? i : 0).join(' ');
  }

  // Câu trả lời trên màn hình -> câu đọc thành tiếng: bỏ ký hiệu, đọc giờ và tiền tự nhiên, không đọc cả danh sách dài
  function readable(text, en) {
    // Danh sách: đọc tối đa ba dòng đầu, còn lại mời khách nhìn màn hình
    const lines = String(text || '').split('\n'), dots = lines.filter(l => /^\s*•/.test(l)), rest = dots.length - 3;
    let k = 0;
    let t = lines.filter(l => !/^\s*•/.test(l) || k++ < 3).map(l => l.replace(/^\s*•\s*(?:\*\*BC\d{6,}\*\*[:,]?\s*)?/, '')).concat(rest > 0 ? [en ? `And ${rest} more on the screen` : `Còn ${rest} mục nữa trên màn hình`] : []).join('. ').replace(/\*\*/g, '').replace(/\bBC\d{6,}\b/g, en ? 'your order' : 'của bạn');
    if (!en) t = t.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y, a, b) => 'ngày ' + Number(b) + ' tháng ' + Number(a)).replace(/\b([A-Z])(\d{1,2})-\1(\d{1,2})\b/g, '$1 $2 $1 $3').replace(/\b([A-L])(\d{1,2})\b/g, '$1 $2').replace(/\b[TP](1[368])\b/g, 'từ $1 tuổi').replace(/\b(\d{1,2}):(\d{2})\b/g, (m, h, p) => Number(h) + ' giờ' + (p === '00' ? '' : ' ' + Number(p))).replace(/(\d{1,3})\.(\d{3})\.000 đ/g, (m, a, b) => a + ' triệu ' + (Number(b) ? Number(b) + ' nghìn ' : '') + 'đồng').replace(/(\d{1,3})\.000 đ/g, '$1 nghìn đồng').replace(/ đ(?![\p{L}])/gu, ' đồng').replace(/(ngày )?\b(\d{1,2})\/(\d{1,2})\b/g, (m, n, a, b) => 'ngày ' + Number(a) + ' tháng ' + Number(b)).replace(/(\d)\s?%/g, '$1 phần trăm');
    t = t.replace(/[:.]\s*\./g, '.').replace(/\s+/g, ' ').trim();
    if (t.length <= 320) return t;
    const cut = t.slice(0, 320), i = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '));
    return i > 60 ? cut.slice(0, i + 1) : cut.slice(0, cut.lastIndexOf(' '));
  }

  // Giọng đọc qua mạng của Chrome tự ngắt sau khoảng 15 giây: đọc từng đoạn ngắn, ngắt ở cuối câu
  function pieces(t) {
    const out = [];
    for (const s of t.match(/[^.!?]+[.!?]*(?=\s|$)|\S+/g) || []) { const x = s.trim(), i = out.length - 1; if (!x) continue; if (i >= 0 && (out[i] + ' ' + x).length <= 140) out[i] += ' ' + x; else out.push(x); }
    return out;
  }

  // ------------------------------------------------ Micro
  const SR = g.SpeechRecognition || g.webkitSpeechRecognition, synth = g.speechSynthesis;
  const QUIET = 90e3;   // không ai nói trong 90 giây thì tự tắt micro
  function create(on) {
    let rec = null, want = false, talking = false, state = 'off', lang = 'vi-VN', fails = 0, began = 0, heard = 0, timer = 0, turn = 0, said = '', held = '', wait = 0, vague = 0;
    const clean = (t) => (on.clean ? on.clean(t) : spoken(t));
    const set = (s) => { if (s !== state) { state = s; on.state(s); } };
    // Máy có nhiều giọng thì lấy giọng tự nhiên hơn
    const GOOD = /natural|neural|premium|enhanced|google|online/i, POOR = /compact|espeak/i;
    const voiceOf = () => (synth ? synth.getVoices().filter(v => v.lang.replace('_', '-').toLowerCase().startsWith(lang.slice(0, 2))).sort((a, b) => rank(b) - rank(a))[0] : null);
    const rank = (v) => (GOOD.test(v.name) ? 1 : 0) - (POOR.test(v.name) ? 1 : 0);
    // Khách ngừng giữa câu ("đặt hai vé ở..."): giữ lại, chờ nói tiếp rồi ghép thành một câu
    function send() { clearTimeout(wait); wait = 0; const t = held; held = ''; if (t) on.final(clean(t)); }
    function hold(t, open) { clearTimeout(wait); held = t; if (!open) return send(); on.interim(t); wait = setTimeout(send, 1800); }
    if (synth && synth.addEventListener) synth.addEventListener('voiceschanged', () => on.state(state));   // danh sách giọng đọc tải trễ
    function drop() { clearTimeout(timer); const r = rec; rec = null; if (r) { r.onend = r.onresult = r.onerror = null; try { r.abort(); } catch (e) { /* đã dừng */ } } }
    function off(why) { want = false; clearTimeout(wait); held = ''; hush(); drop(); set('off'); if (why) on.error(why); }
    function again(ms) { clearTimeout(timer); timer = setTimeout(open, ms); }
    // Mỗi câu một phiên nghe rồi mở phiên mới: chế độ nghe liên tục của Android và iPhone hay lặp chữ
    function open() {
      if (!want || (talking && !on.barge()) || rec || document.hidden) return;
      if (Date.now() - heard > QUIET) return off('quiet');
      const r = rec = new SR();
      r.lang = lang; r.interimResults = true; r.continuous = false; r.maxAlternatives = 4;
      let done = false, error = '', over = null;   // over: câu BetaBot đang đọc lúc phiên này bắt đầu nghe thấy tiếng
      r.onstart = () => { began = Date.now(); if (!talking) set('listening'); };
      r.onresult = (e) => {
        fails = 0;
        const all = Array.from(e.results), last = all[all.length - 1], now = all.map(x => x[0].transcript).join(' ').trim();
        if (over == null) over = talking ? said : '';
        if (over) {
          if (!beyond(now, over)) { if (last.isFinal) done = true; return; }
          if (talking) { hush(); set('listening'); }   // khách nói chen: im ngay, nghe tiếp
        }
        heard = Date.now(); clearTimeout(wait);
        if (!last.isFinal) return on.interim((held ? held + ' ' : '') + (over ? beyond(now, over) : now));
        if (done) return;
        done = true;
        const alts = Array.from(last).map(a => ({ raw: over ? beyond(a.transcript, over) : a.transcript, sure: a.confidence || 0 })).map(a => ({ ...a, t: clean((held ? held + ' ' : '') + a.raw) })).filter(a => a.t);
        // Trong các cách nghe, lấy cách bộ não hiểu được nhiều nhất; ngang nhau thì tin trình duyệt
        const best = alts.map((a, i) => ({ ...a, n: on.score(a.t), s: on.score(a.t) - i * 0.5 })).sort((a, b) => b.s - a.s)[0];
        if (!best) return held ? send() : undefined;
        // Tiếng ồn hoặc nói quá nhỏ: chẳng hiểu gì và trình duyệt cũng không chắc thì hỏi lại, đừng làm bừa
        if (!held && !best.n && best.sure > 0 && best.sure < 0.5 && on.unsure) { on.interim(''); if (++vague < 3) on.unsure(best.t); return; }
        vague = 0;
        hold(best.t, dangling(best.raw));
      };
      r.onerror = (e) => { error = e.error; };
      r.onend = () => {
        rec = null; if (!done && !talking) { if (held) { clearTimeout(wait); wait = setTimeout(send, 900); } else on.interim(''); }
        if (!want) return;
        if (error === 'not-allowed' || error === 'service-not-allowed') { if (began && Date.now() - began > 60e3 || on.resumed()) { want = false; return set('blocked'); } return off(error === 'not-allowed' ? 'denied' : 'unsupported'); }
        if (error === 'audio-capture') return off('nomic');
        if (error === 'language-not-supported') return off('unsupported');
        if (error === 'network' && ++fails >= 3) return off('network');
        if (error !== 'no-speech' && !done && Date.now() - began < 400 && ++fails >= 6) return off('unsupported');
        again(error === 'network' ? 1200 : 200);
      };
      try { r.start(); } catch (e) { rec = null; again(600); }
    }
    function hush() { turn++; talking = false; if (synth) synth.cancel(); }
    function resumeListening() { talking = false; if (want) { heard = Date.now(); if (rec) set('listening'); else open(); } }
    if (g.document) document.addEventListener('visibilitychange', () => { if (document.hidden) { if (want) { hush(); drop(); } } else if (want) again(300); });
    return {
      state: () => state,
      canSpeak: () => !!voiceOf(),
      start(l, touched) {
        lang = l; want = true; fails = 0; heard = Date.now(); began = 0;
        // iPhone chỉ cho đọc thành tiếng nếu lần đầu gọi ngay trong lúc khách chạm
        if (touched && synth) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; synth.speak(u); }
        open();
      },
      stop: () => off(),
      hush() { if (!talking) return false; hush(); resumeListening(); return true; },
      // Đọc xong mới nghe tiếp, để micro không nghe lại chính giọng BetaBot
      // Máy tính: vẫn nghe trong lúc đọc, lọc tiếng vọng bằng beyond()
      speak(text, rate) {
        const v = voiceOf(), t = readable(text, lang.startsWith('en'));
        if (!want || !v || !t) return;
        hush(); drop(); talking = true; said = t; set('speaking');
        const me = turn, all = pieces(t), end = () => { if (me === turn && talking) { clearTimeout(guard); setTimeout(() => { if (me === turn) resumeListening(); }, 250); } };
        // Có trình duyệt không báo khi đọc xong: tự nghe lại sau thời gian đọc ước tính
        const guard = setTimeout(end, 3000 + t.length * 110 / Math.min(1, rate || 1));
        all.forEach((x, i) => { const u = new SpeechSynthesisUtterance(x); u.voice = v; u.lang = v.lang; u.rate = rate || 1.1; u.onerror = end; if (i === all.length - 1) u.onend = end; synth.speak(u); });
        if (on.barge()) again(300);
      }
    };
  }
  const api = { supported: !!SR, spoken, fix, beyond, readable, dangling, pieces, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else g.BetaBotVoice = api;
})(typeof window !== 'undefined' ? window : globalThis);
