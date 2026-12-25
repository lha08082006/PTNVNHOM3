// catalog.js - Danh mục DÙNG CHUNG cho trình duyệt và máy chủ: phim, rạp, giá ghế, combo, voucher.
// Máy chủ (lib/flow.js) tính lại tổng tiền từ chính file này, nên giá trên giao diện và giá
// khách phải trả luôn khớp nhau, và trình duyệt không thể tự sửa số tiền đơn hàng.
// Đổi giá / thêm phim: sửa file này rồi deploy lại.
(function (root, factory) {
  const C = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  if (typeof window !== 'undefined') root.BetaCatalog = C;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  // trailer, director, cast, synopsis: thông tin mặc định của phim có sẵn; Quản lý nhập nội dung khác ở admin > Danh mục > Phim thì nội dung đó được dùng (lib/catalog-db.js)
  const MOVIES = {
    'an-mang-karaoke': {
      title: 'Án Mạng Karaoke', shortTitle: 'Án Mạng Karaoke', age: 'T16',
      meta: 'Trinh thám, Hài hước, Bí ẩn · 96 phút · Tiếng Việt - Phụ đề Tiếng Anh',
      poster: 'images/an-mang-karaoke-kc-30-10-2026-kt-chuan-114723-300926-76.webp',
      format: '2D Phụ đề Tiếng Anh', badge: '2D PHỤ ĐỀ',
      trailer: 'https://www.youtube.com/watch?v=aV4qtcKmkQo',
      director: 'Hoàng Lê', cast: 'Đoàn Thiên Ân, Vân Dung, Đại Nghĩa',
      synopsis: 'Chuyến nghỉ dưỡng ở homestay biệt lập trên núi thành ác mộng khi bà Thủy, người mê hát karaoke, bị sát hại ngay đêm đầu tiên. Mọi người trên núi đều thành nghi phạm, và mỗi lời khai lại làm lộ thêm một mâu thuẫn giữa những người có mặt.'
    },
    'linh-gioi-dai-chien': {
      title: 'Linh Giới Đại Chiến: Thần Sư Chung Quỳ', shortTitle: 'Linh Giới Đại Chiến', age: 'T18',
      meta: 'Hành động, Giả tưởng, Thần thoại · 128 phút · Tiếng Trung - Phụ đề Tiếng Việt',
      poster: 'images/400x633-145627-230926-40.jpg',
      format: '2D Phụ đề Tiếng Việt', badge: '2D PHỤ ĐỀ',
      trailer: 'https://www.youtube.com/watch?v=mJ2pu6FazEA',synopsis: 'Qua nhiều thế hệ, gia tộc Chung Quỳ gìn giữ hòa bình giữa loài người và yêu quái. Rồi một người trong gia tộc được thợ săn yêu huyền thoại cứu sống và đưa đi.'
    },
    'quy-an-tang-4': {
      title: 'Quỷ Ăn Tạng 4: Lời Nguyền Trở Lại', shortTitle: 'Quỷ Ăn Tạng 4', age: 'T18',
      meta: 'Kinh dị, Bí ẩn, Giật gân · 115 phút · Tiếng Thái - Phụ đề Tiếng Việt',
      poster: 'images/media_images_2026_09_28_091026-quy-an-tang-4-132603-280926-92.webp',
      format: '2D Phụ đề Tiếng Việt', badge: '2D PHỤ ĐỀ',
      trailer: 'https://www.youtube.com/watch?v=7eRbgbj_AfM',
      director: 'Narit Yuvaboon, Thanadet Pradit, Chalit Krileadmongkon', cast: 'Nadech Kugimiya, Bow Maylada Susri, Ongart Cheamcharoenpornkul',
      synopsis: 'Thập niên 1960, người lính trẻ Yak cùng đội cứu hộ tiến vào rừng cấm Khao Khwang tìm một tiểu đội mất tích. Thứ chờ họ là Hổ Tinh, sinh vật biết giả giọng và mạo danh đồng đội, khiến cả đội quay sang nghi ngờ lẫn nhau.'
    },
    'trai-buon-nguoi': {
      title: 'Trại Buôn Người: Vùng Cấm Biên Giới', shortTitle: 'Trại Buôn Người', age: 'T16',
      meta: 'Tâm lý, Tội phạm, Gay cấn · 118 phút · Tiếng Việt - Phụ đề Tiếng Anh',
      poster: 'images/media_images_2026_09_15_official-poster-trai-buon-nguoi-final-142318-150926-62.webp',
      format: '2D Phụ đề Tiếng Anh', badge: '2D PHỤ ĐỀ',
      trailer: 'https://www.youtube.com/watch?v=TUzx32ejTlY',
      director: 'Toni Dương Bảo Anh', cast: 'Steven Nguyễn, Trầm Minh Hoàng, Huỳnh Minh Kiên',
      synopsis: 'Đi cứu em gái bị lừa bán ở vùng biên giới, Ny cùng người bạn thân Báu cũng rơi vào một sào huyệt lừa đảo khép kín. Họ phải cùng những nạn nhân khác tìm cách chống trả và trốn thoát.'
    },
    'blue-lock': {
      title: 'Blue Lock: The Movie - Episode Nagi', shortTitle: 'Blue Lock: Episode Nagi', age: 'P',
      meta: 'Hoạt hình, Thể thao, Anime · 95 phút · Tiếng Nhật - Phụ đề Tiếng Việt',
      poster: 'images/media_images_2026_09_28_091026-blue-lock-170502-280926-25.webp',
      format: '2D Phụ đề Tiếng Việt', badge: '2D PHỤ ĐỀ',
      trailer: 'https://www.youtube.com/watch?v=8VMMDfAYi34',
      cast: 'Nobunaga Shimazaki, Yūma Uchida, Kazuki Ura',
      synopsis: 'Nagi thờ ơ với mọi thứ trừ trò chơi điện tử, cho đến khi Mikage rủ vào đội bóng và nhận ra tài năng hiếm có của cậu. Cả hai được gọi vào Blue Lock, nơi các tiền đạo đánh cược tương lai để trở thành người giỏi nhất.'
    },
    'ut-lan-2': {
      title: 'Út Lan 2', shortTitle: 'Út Lan 2', age: 'T16',
      meta: 'Tâm lý, Tình cảm, Hài kịch · 114 phút · Tiếng Việt - Phụ đề Tiếng Anh',
      poster: 'images/ul2-main-dam-hoi-digital-094550-140926-42.webp',
      format: '2D Phụ đề Tiếng Anh', badge: '2D PHỤ ĐỀ',
      trailer: 'https://www.youtube.com/watch?v=TpwGd81RSKk',
      director: 'Trần Trọng Dần', cast: 'Phương Nam, Kiều Oanh, Kim Phương',
      synopsis: 'Sau khi con rắn hai đầu xuất hiện, một ngôi làng ven sông liên tiếp có người chết bí ẩn. Những bí mật bị chôn vùi dần lộ ra, gắn với tục luyện máu rắn và nghi thức Hà Bá đón dâu của miền sông nước Nam Bộ.'
    },
    'suzume': {
      title: 'Khóa Chặt Cửa Nào Suzume', shortTitle: 'Khóa Chặt Cửa Nào Suzume', age: 'P',
      meta: 'Hoạt hình, Giả tưởng, Anime · 121 phút · Tiếng Nhật - Phụ đề Tiếng Việt',
      poster: 'images/poster-khoa-chat-cua-nao-suzum-1-092028-280926-82.webp',
      format: '2D Phụ đề Tiếng Việt', badge: '2D PHỤ ĐỀ',
      trailer: 'https://www.youtube.com/watch?v=EWLo2IF_NPU',
      director: 'Makoto Shinkai', cast: 'Nanoka Hara, Hokuto Matsumura, Eri Fukatsu',
      synopsis: 'Cô nữ sinh 17 tuổi Suzume gặp chàng trai lạ Souta và cùng cậu đi khắp Nhật Bản để đóng những cánh cửa ở nơi bỏ hoang, ngăn một thế lực siêu nhiên khổng lồ gây ra động đất.'
    },
    'ca-voi-nuot-chung': {
      title: 'Cá Voi Nuốt Chửng', shortTitle: 'Cá Voi Nuốt Chửng', age: 'T13',
      meta: 'Sinh tồn, Hành động, Viễn tưởng · 98 phút · Tiếng Anh - Phụ đề Tiếng Việt',
      poster: 'images/media_images_2026_09_21_ca-voi-nuot-chung-091717-210926-56.webp',
      format: '2D Phụ đề Tiếng Việt', badge: '2D PHỤ ĐỀ',
      trailer: 'https://www.youtube.com/watch?v=ZyGPPlhPI8M',
      cast: 'Austin Abrams, Josh Brolin, Elisabeth Shue',
      synopsis: 'Sau khi cha qua đời, Jay Gardiner lặn xuống vùng biển ngoài khơi California để tìm hài cốt của ông, rồi bị một con cá voi nuốt chửng và phải tìm cách sống sót.'
    },
    'me-min': {
      title: 'Mẹ Mìn: Lời Nguyền Huyết Ngải', shortTitle: 'Mẹ Mìn', age: 'T18',
      meta: 'Kinh dị, Tâm lý, Giật gân · 105 phút · Tiếng Việt - Phụ đề Tiếng Anh',
      poster: 'images/me-min-teaser-poster-dkkc-23102026-132757-170926-76.webp',
      format: '2D Phụ đề Tiếng Anh', badge: '2D PHỤ ĐỀ',
      trailer: 'https://www.youtube.com/watch?v=mTylSVV6zSo',
      director: 'Jack Carry On (Trịnh Tài Việt)', cast: 'Minh Hằng, Rima Thanh Vy, Khương Lê, Nhật Kim Anh',
      synopsis: 'Mẹ Mìn có thể ban điều ước, nhưng mỗi điều ước là một giao kèo có giá phải trả. Zoe, cô gái mồ côi khao khát nổi tiếng, và Hiếu, chàng trai nợ nần chồng chất, cùng tìm đến để đổi đời.'
    },
    'shaun-the-sheep': {
      title: 'Shaun The Sheep: Chuyến Phiêu Lưu Ngoài Hành Tinh', shortTitle: 'Shaun The Sheep', age: 'P',
      meta: 'Hoạt hình, Phiêu lưu, Hài hước · 86 phút · Không thoại - Bản quyền Aardman',
      poster: 'images/media_images_2026_10_05_161026-shaun-the-sheep-152403-051026-14.webp',
      format: '2D Lồng Tiếng', badge: '2D LỒNG TIẾNG',
      cast: 'Justin Fletcher, John Sparkes, Kate Harbour',
      synopsis: 'Đàn cừu đang háo hức chuẩn bị Halloween thì bác chủ trang trại lỡ tay phá hỏng cả vườn bí ngô. Shaun phải tìm cách cứu lấy ngày hội, còn trang trại thì sắp có một vị khách quái lạ.'
    }
  };
  // Mã phim cũ còn nằm trong các liên kết đã chia sẻ -> trỏ về phim tương ứng
  const MOVIE_ALIASES = { 'dia-dao': 'linh-gioi-dai-chien', 'co-dau-hao-mon': 'ut-lan-2' };
  for (const [alias, key] of Object.entries(MOVIE_ALIASES)) MOVIES[alias] = MOVIES[key];

  // Tên ngắn chỉ dùng khi đúng là bản rút gọn của tên đầy đủ (các từ có mặt trong tên đầy đủ, đúng thứ tự).
  // "Suzume No Tojimari" không rút từ "KHÓA CHẶT CỬA NÀO SUZUME" -> trả tên đầy đủ, để một phim chỉ có một tên trên web.
  const titleWords = (s) => String(s || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  // Tên phim trên web chỉ có một cách viết: hoa chữ đầu mỗi từ. Tên nhập TOÀN CHỮ HOA được viết lại, số La Mã giữ nguyên; tên viết thường lẫn hoa thì để đúng như đã nhập.
  function titleOf(title) {
    const t = String(title || '');
    if (t !== t.toUpperCase()) return t;
    return t.toLowerCase().replace(/(^|[\s(\[\-–/"“])(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
      .replace(/(^|\s)(ii|iii|iv|vi|vii|viii|ix|xi|xii)(?=$|[\s:,.!)\-–])/gi, (m) => m.toUpperCase()).replace(/\b\dd(x|)\b/g, (m) => m.toUpperCase());
  }
  function shortTitleOf(title, short) {
    const full = titleWords(title);
    let i = 0;
    const fits = short && titleWords(short).every(w => { const at = full.indexOf(w, i); if (at < 0) return false; i = at + 1; return true; });
    if (fits) return short;
    return titleOf(title);
  }

  const CINEMAS = [
    'Beta Thanh Xuân', 'Beta Trần Quang Khải', 'Beta Giải Phóng', 'Beta Mỹ Đình',
    'Beta Quang Trung', 'Beta Ung Văn Khiêm', 'Beta Thái Nguyên', 'Beta Bắc Giang', 'Beta Nha Trang'
  ];

  // Sơ đồ phòng chiếu: A–E ghế thường, F–G ghế VIP, H ghế đôi (Sweetbox, mã dạng "H1-H2")
  const SEAT_PRICES = { standard: 45000, vip: 50000, sweetbox: 100000 };
  const SEAT_LABEL = { standard: 'Ghế thường', vip: 'Ghế VIP', sweetbox: 'Ghế đôi Sweetbox' };

  // ---- Sơ đồ ghế theo phòng chiếu (Đợt 3) ----
  // layout = { rows: [{ r: 'A', type: 'standard'|'vip'|'sweetbox', n: số ghế (ghế đôi: số cặp), gaps: [vị trí lối đi sau ghế số], off: [ghế bỏ trống] }] }
  // Mã ghế: thường/VIP "A5"; ghế đôi cặp thứ k của hàng H: "H{2k-1}-H{2k}".
  // Dạng chữ để Quản lý sửa nhanh: mỗi dòng "A standard 10 gap 5 off 1,10".
  const ROW_TYPES = ['standard', 'vip', 'sweetbox'];
  const DEFAULT_LAYOUT = {
    rows: 'ABCDE'.split('').map(r => ({ r, type: 'standard', n: 10, gaps: [5], off: [] }))
      .concat('FG'.split('').map(r => ({ r, type: 'vip', n: 10, gaps: [5], off: [] })))
      .concat([{ r: 'H', type: 'sweetbox', n: 4, gaps: [2], off: [] }])
  };
  const ints = (a) => (Array.isArray(a) ? a : String(a || '').split(/[\s,;]+/)).map(Number).filter(x => Number.isInteger(x) && x > 0);
  // Chuẩn hóa + kiểm tra sơ đồ (dùng khi Quản lý lưu phòng và khi đọc từ database)
  function normLayout(l) {
    const rows = (l && Array.isArray(l.rows) ? l.rows : []).map(x => ({
      r: String(x.r || '').trim().toUpperCase(), type: String(x.type || 'standard').toLowerCase(),
      n: Math.round(Number(x.n) || 0), gaps: [...new Set(ints(x.gaps))].sort((a, b) => a - b), off: [...new Set(ints(x.off))].sort((a, b) => a - b)
    }));
    if (!rows.length) throw err('Sơ đồ phải có ít nhất một hàng ghế');
    if (rows.length > 26) throw err('Tối đa 26 hàng ghế');
    const seen = new Set();
    for (const x of rows) {
      if (!/^[A-Z]$/.test(x.r)) throw err('Tên hàng phải là một chữ cái A–Z');
      if (seen.has(x.r)) throw err('Hàng ' + x.r + ' bị trùng');
      seen.add(x.r);
      if (!ROW_TYPES.includes(x.type)) throw err('Hàng ' + x.r + ': loại ghế phải là standard, vip hoặc sweetbox');
      const max = x.type === 'sweetbox' ? 15 : 30;
      if (!(x.n >= 1 && x.n <= max)) throw err('Hàng ' + x.r + ': số ghế phải từ 1 đến ' + max);
      x.gaps = x.gaps.filter(g => g < x.n);
      x.off = x.off.filter(o => o <= x.n);
    }
    if (!seatsOf({ rows }).length) throw err('Sơ đồ không còn ghế nào để bán');
    return { rows };
  }
  const pairId = (r, k) => r + (2 * k - 1) + '-' + r + (2 * k);
  // Danh sách ghế bán được của sơ đồ, theo thứ tự hàng / số ghế
  function seatsOf(layout) {
    const out = [];
    for (const x of (layout || DEFAULT_LAYOUT).rows) {
      for (let k = 1; k <= x.n; k++) {
        if ((x.off || []).includes(k)) continue;
        out.push({ id: x.type === 'sweetbox' ? pairId(x.r, k) : x.r + k, type: x.type, row: x.r, k });
      }
    }
    return out;
  }
  const _maps = new WeakMap();
  function seatType(id, layout) {
    const L = layout || DEFAULT_LAYOUT;
    let m = _maps.get(L);
    if (!m) { m = new Map(seatsOf(L).map(s => [s.id, s.type])); _maps.set(L, m); }
    return m.get(String(id || '').trim().toUpperCase()) || null;
  }
  function layoutToText(layout) {
    return (layout || DEFAULT_LAYOUT).rows.map(x => [x.r, x.type, x.n].concat(x.gaps && x.gaps.length ? ['gap', x.gaps.join(',')] : [], x.off && x.off.length ? ['off', x.off.join(',')] : []).join(' ')).join('\n');
  }
  function layoutFromText(text) {
    const rows = String(text || '').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#')).map((line) => {
      const t = line.split(/\s+/);
      const row = { r: t[0], type: t[1], n: t[2], gaps: [], off: [] };
      for (let i = 3; i < t.length; i += 2) {
        const key = String(t[i]).toLowerCase();
        if (key === 'gap') row.gaps = t[i + 1];
        else if (key === 'off') row.off = t[i + 1];
        else throw err('Dòng "' + line + '": chỉ dùng "gap" hoặc "off"');
      }
      return row;
    });
    return normLayout({ rows });
  }

  // Combo bắp nước: tên, mô tả, ảnh dùng chung cho trang Combo, Thanh toán, Giá vé và máy chủ
  const COMBOS = {
    solo:    { name: 'Combo Solo', price: 69000, desc: '01 bắp ngọt lớn + 01 nước ngọt lớn (Coca / Sprite / Fanta).', img: 'images/combos/combo-solo.webp', badge: 'Tiết kiệm' },
    twin: { name: 'Combo Bắp Hai Vị', price: 79000, desc: '01 bắp lớn nửa phô mai nửa caramel + 01 nước ngọt lớn.', img: 'images/combos/combo-twin.webp', badge: 'Mới' },
    'solo-snack': { name: 'Combo Solo Snack', price: 85000, desc: '01 bắp ngọt lớn + 01 nước ngọt lớn + 01 snack.', img: 'images/combos/combo-solo-snack.webp' },
    couple:  { name: 'Combo Couple', price: 89000, desc: '01 bắp lớn vị phô mai hoặc caramel + 02 nước ngọt lớn. Hợp cho 2 người.', img: 'images/combos/combo-couple.webp', badge: 'Bán chạy nhất' },
    'twin-couple': { name: 'Combo Bắp Hai Vị Đôi', price: 99000, desc: '01 bắp lớn nửa phô mai nửa caramel + 02 nước ngọt lớn. Hợp cho 2 người.', img: 'images/combos/combo-twin-couple.webp', badge: 'Mới' },
    'couple-snack': { name: 'Combo Couple Snack', price: 105000, desc: '01 bắp lớn vị phô mai hoặc caramel + 02 nước ngọt lớn + 01 snack.', img: 'images/combos/combo-couple-snack.webp' },
    party:   { name: 'Combo Party Gold', price: 129000, desc: '02 bắp lớn + 03 nước ngọt lớn + 01 snack. Hợp cho nhóm 3 người.', img: 'images/combos/combo-party.webp' },
    family:  { name: 'Combo Siêu Nhóm (Family)', price: 139000, desc: '02 bắp lớn + 04 nước ngọt lớn. Hợp cho nhóm 4 người hoặc gia đình.', img: 'images/combos/combo-family.webp' },
    'corn-sweet': { name: 'Bắp Rang Vị Ngọt', price: 55000, desc: '01 bắp ngọt lớn.', img: 'images/combos/corn-sweet.webp' },
    'corn-cheese': { name: 'Bắp Rang Phô Mai', price: 65000, desc: '01 bắp phô mai lớn.', img: 'images/combos/corn-cheese.webp' },
    'corn-caramel': { name: 'Bắp Rang Caramel', price: 65000, desc: '01 bắp caramel lớn.', img: 'images/combos/corn-caramel.webp' },
    'drink-soda': { name: 'Nước Ngọt Lớn', price: 35000, desc: '01 ly nước ngọt lớn (Coca / Sprite / Fanta).', img: 'images/combos/drink-soda.webp' },
    'drink-water': { name: 'Nước Suối', price: 15000, desc: '01 chai nước suối.', img: 'images/combos/drink-water.webp' },
    snack: { name: 'Snack Khoai Tây', price: 20000, desc: '01 gói snack khoai tây.', img: 'images/combos/snack-potato.webp' },
    sausage: { name: 'Xúc Xích Nướng Phô Mai', price: 25000, desc: '01 que xúc xích nướng phô mai, sốt mù tạt mật ong.', img: 'images/combos/combo-sausage.webp' }
  };
  // Ảnh dùng chung cũ còn lưu trong database: thay bằng hình riêng của từng món; Quản lý tải ảnh thật lên thì dùng ảnh đó
  const OLD_COMBO_IMG = ['images/combo.webp', 'images/combosieucu-1702x621-115549-081026-63.webp'];
  const COMBO_IMG = Object.fromEntries(Object.entries(COMBOS).map(([k, c]) => [k, c.img]));
  const comboImg = (k, img) => (!img || OLD_COMBO_IMG.includes(img) ? COMBO_IMG[k] || 'images/combos/combo-solo.webp' : img);
  const MAX_COMBO_QTY = 10;
  // Đợt 12: Quản lý sửa combo trong admin (bảng combos). COMBOS chỉ gồm món đang bán; COMBO_ALL giữ cả món đã ngừng bán
  // để đơn cũ vẫn hiện đúng tên. Hai đối tượng được thay nội dung tại chỗ (mọi nơi đang giữ tham chiếu đều thấy bản mới).
  const COMBO_ALL = { ...COMBOS };
  function setCombos(rows) {
    if (!Array.isArray(rows) || !rows.length) return;
    for (const k of Object.keys(COMBOS)) delete COMBOS[k];
    for (const r of rows) {
      const c = { name: r.name, price: Number(r.price), desc: r.desc || r.description || '', img: comboImg(r.id, r.img || r.image), ...(r.badge ? { badge: r.badge } : {}) };
      COMBO_ALL[r.id] = c;
      if (r.active !== false) COMBOS[r.id] = c;
    }
  }
  const comboInfo = (k) => COMBO_ALL[k] || { name: k, price: 0 };
  // Giá combo của một đơn: giá lúc đặt (orders.combo_prices); đơn cũ chưa lưu thì lấy giá hiện tại
  const comboPriceIn = (order, k) => { const p = ((order && order.combo_prices) || {})[k]; return p == null ? Number(comboInfo(k).price) || 0 : Number(p); };
  const comboAmount = (order) => Object.entries((order && order.combos) || {}).reduce((s, [k, q]) => s + comboPriceIn(order, k) * Number(q || 0), 0);

  // Beta Club – điểm thưởng & hạng thành viên (khóa luận v23, Bảng PL1.3, ĐX-16 đến ĐX-19).
  //   min          : tiền thực trả trong một năm dương lịch để đạt hạng (cách xét và giữ hạng: lib/points.js)
  //   ticket / fnb : % tiền thực trả được quy ra điểm cho vé / bắp nước
  //   cancels      : số lần tự hủy vé trực tuyến mỗi tháng
  const LOYALTY = {
    POINT_VALUE: 1,          // 1 điểm = 1 đ; máy chủ lấy theo tham số GIA_TRI_DIEM
    MAX_SHARE: 0.5,          // điểm trả tối đa 50% giá trị đơn (sau voucher)
    EXPIRE_MONTHS: 12,       // điểm hết hạn sau 12 tháng
    REMIND_DAYS: 30,         // nhắc trước khi điểm hết hạn
    RETURN_MIN_DAYS: 30,     // điểm trả lại do hủy / hoàn đơn còn ít nhất 30 ngày sử dụng
    TIERS: [
      { id: 'MEMBER', label: 'Thường', min: 0, ticket: 3, fnb: 10, cancels: 2 },
      { id: 'VIP', label: 'VIP', min: 3000000, ticket: 5, fnb: 15, cancels: 3 },
      { id: 'VVIP', label: 'VVIP', min: 6000000, ticket: 7, fnb: 15, cancels: 4 }
    ]
  };
  const tierOf = (spend) => LOYALTY.TIERS.filter(t => (spend || 0) >= t.min).pop();
  // Số điểm tối đa được dùng cho một đơn có giá trị `amount` (sau voucher)
  const maxPointsFor = (amount) => Math.max(0, Math.floor((amount || 0) * LOYALTY.MAX_SHARE / LOYALTY.POINT_VALUE));
  const MAX_SEATS = 8;

  // Voucher giảm thẳng vào tổng đơn (không giảm quá tổng)
  // Voucher: kind AMOUNT (giảm số tiền) | PERCENT (giảm %, có trần max_discount) | PER_SEAT (giảm mỗi ghế)
  // Điều kiện: min_total (đơn tối thiểu, tính trước giảm), need_combo (phải mua kèm bắp nước),
  // weekdays (chỉ suất chiếu vào các thứ này, 0 = Chủ nhật). Máy chủ lấy bản trong database.
  // Danh sách mã voucher KHÔNG để ở đây (file này trình duyệt tải về, ai cũng đọc được): máy chủ đọc trong database,
  // dữ liệu chạy thử nằm ở lib/catalog-db.js (SEED_VOUCHERS).
  const VOUCHERS = {};
  const DOW_NAME = ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy'];
  const vndText = (n) => Number(n || 0).toLocaleString('vi-VN') + ' đ';

  // Tính tiền giảm của một voucher cho đơn; không đạt điều kiện thì báo lỗi (http 400) nói rõ vì sao
  function voucherDiscount(code, v, { base = 0, combo_total = 0, seat_count = 0, show_dow = null } = {}) {
    if (v.min_total && base < Number(v.min_total)) throw err('Mã ' + code + ' áp dụng cho đơn từ ' + vndText(v.min_total) + ' (đơn hiện tại ' + vndText(base) + ').');
    if (v.need_combo && !(combo_total > 0)) throw err('Mã ' + code + ' chỉ áp dụng khi mua kèm bắp nước.');
    const days = Array.isArray(v.weekdays) ? v.weekdays.map(Number) : [];
    if (days.length && show_dow != null && !days.includes(Number(show_dow))) {
      throw err('Mã ' + code + ' chỉ áp dụng cho suất chiếu vào ' + days.map(d => DOW_NAME[d]).join(', ') + '.');
    }
    const kind = String(v.kind || 'AMOUNT').toUpperCase();
    let d = kind === 'PERCENT' ? Math.round(base * (Number(v.percent) || 0) / 100)
      : kind === 'PER_SEAT' ? (Number(v.discount) || 0) * seat_count
      : (Number(v.discount) || 0);
    if (Number(v.max_discount) > 0) d = Math.min(d, Number(v.max_discount));
    return Math.max(0, Math.min(d, base));
  }

  // Loại vé theo đối tượng: giảm thẳng vào giá ghế (không áp dụng cho ghế đôi Sweetbox).
  // Giá trị mặc định; máy chủ lấy bảng loại vé đang áp dụng trong database (admin > Danh mục > Bảng giá).
  const TICKET_TYPES = {
    ADULT:   { label: 'Người lớn', off: 0, note: '' },
    STUDENT: { label: 'HSSV / U22', off: 10000, note: 'Mang thẻ học sinh, sinh viên hoặc CCCD (dưới 22 tuổi, mua tại quầy)' },
    CHILD:   { label: 'Trẻ em', off: 15000, note: 'Dưới 13 tuổi hoặc cao dưới 1m30; phim phải phù hợp độ tuổi' },
    SENIOR:  { label: 'Người cao tuổi', off: 15000, note: 'Từ 60 tuổi, xuất trình CCCD tại quầy' }
  };

  const err = (msg) => Object.assign(new Error(msg), { http: 400 });

  // Toàn bộ ghế của phòng chiếu (dùng để đếm ghế trống)
  const SEAT_IDS = seatsOf(DEFAULT_LAYOUT).map(s => s.id);

  // Tính tiền một đơn. Ném lỗi (http 400) nếu ghế/combo/voucher không hợp lệ.
  //   prices   : giá ghế của suất chiếu (mặc định SEAT_PRICES)
  //   vouchers : danh sách voucher hợp lệ (mặc định VOUCHERS; máy chủ truyền voucher đã kiểm tra trong DB)
  //   ticket_types : số vé theo loại, vd { STUDENT: 1, CHILD: 1 } (phần còn lại là Người lớn)
  //   types        : bảng loại vé đang áp dụng (mặc định TICKET_TYPES)
  //   show_dow     : thứ trong tuần của suất chiếu (để kiểm tra voucher chỉ áp dụng vài thứ)
  //   points       : số điểm Beta Club khách muốn dùng (máy chủ đã kiểm tra số dư)
  //   fnb          : đơn chỉ mua bắp nước (không có ghế)
  function quote({ seats = [], combos = {}, voucher = null, prices = SEAT_PRICES, vouchers = VOUCHERS, ticket_types = {}, types = TICKET_TYPES, show_dow = null, points = 0, fnb = false, layout = null } = {}) {
    prices = { ...SEAT_PRICES, ...(prices || {}) };
    const list = fnb ? [] : (Array.isArray(seats) ? seats : String(seats).split(','))
      .map(s => String(s).trim().toUpperCase()).filter(Boolean);
    if (!list.length && !fnb) throw err('Chưa chọn ghế');
    if (list.length > MAX_SEATS) throw err(`Mỗi đơn tối đa ${MAX_SEATS} ghế`);
    if (new Set(list).size !== list.length) throw err('Danh sách ghế bị trùng');
    const seatLines = list.map(id => {
      const type = seatType(id, layout);
      if (!type) throw err('Ghế không tồn tại: ' + id);
      return { id, type, price: prices[type] };
    });
    // Gán loại vé ưu đãi cho các ghế thường/VIP (ghế đắt hơn được gán trước, kết quả không phụ thuộc thứ tự chọn)
    const want = [];
    for (const [code, raw] of Object.entries(ticket_types || {})) {
      const n = Number(raw);
      if (!n || code === 'ADULT') continue;
      if (!types[code]) throw err('Loại vé không tồn tại: ' + code);
      if (!Number.isInteger(n) || n < 0) throw err('Số lượng loại vé không hợp lệ');
      for (let i = 0; i < n; i++) want.push(code);
    }
    const eligible = seatLines.filter(x => x.type !== 'sweetbox').sort((a, b) => b.price - a.price || (a.id < b.id ? -1 : 1));
    if (want.length > eligible.length) throw err('Số vé ưu đãi (' + want.length + ') nhiều hơn số ghế thường/VIP đã chọn (' + eligible.length + '). Ghế đôi Sweetbox không áp dụng vé ưu đãi.');
    want.sort((a, b) => (types[b].off || 0) - (types[a].off || 0));
    seatLines.forEach(x => { x.ticket_type = x.type === 'sweetbox' ? 'COUPLE' : 'ADULT'; x.base_price = x.price; });
    want.forEach((code, i) => {
      const x = eligible[i];
      x.ticket_type = code;
      x.price = Math.max(0, x.base_price - (Number(types[code].off) || 0));
    });
    const type_discount = seatLines.reduce((s, x) => s + (x.base_price - x.price), 0);
    const type_counts = {};
    seatLines.forEach(x => { if (x.ticket_type !== 'ADULT' && x.ticket_type !== 'COUPLE') type_counts[x.ticket_type] = (type_counts[x.ticket_type] || 0) + 1; });
    const seat_total = seatLines.reduce((s, x) => s + x.price, 0);

    const comboLines = [];
    for (const [key, raw] of Object.entries(combos || {})) {
      const qty = Number(raw);
      if (!qty) continue;
      if (!COMBOS[key]) throw err('Combo không tồn tại: ' + key);
      if (!Number.isInteger(qty) || qty < 0 || qty > MAX_COMBO_QTY) throw err('Số lượng combo không hợp lệ');
      comboLines.push({ key, name: COMBOS[key].name, qty, price: COMBOS[key].price, amount: qty * COMBOS[key].price });
    }
    const combo_total = comboLines.reduce((s, x) => s + x.amount, 0);
    if (fnb && !combo_total) throw err('Chưa chọn món bắp nước');

    const code = voucher ? String(voucher).trim().toUpperCase() : null;
    if (code && !(vouchers || {})[code]) throw err('Mã giảm giá không hợp lệ hoặc đã hết lượt dùng');
    const discount = code ? voucherDiscount(code, vouchers[code], { base: seat_total + combo_total, combo_total, seat_count: seatLines.length, show_dow }) : 0;

    const after = seat_total + combo_total - discount;
    const want_points = Math.max(0, Math.floor(Number(points) || 0));
    if (want_points > maxPointsFor(after)) throw err('Điểm dùng tối đa ' + maxPointsFor(after).toLocaleString('vi-VN') + ' điểm cho đơn này (không quá ' + Math.round(LOYALTY.MAX_SHARE * 100) + '% giá trị đơn).');
    const points_discount = want_points * LOYALTY.POINT_VALUE;
    return {
      seats: seatLines, combos: comboLines, voucher: code, ticket_types: type_counts, type_discount,
      seat_total, combo_total, discount, points_used: want_points, points_discount, total: after - points_discount
    };
  }

  function getMovie(key) {
    const k = String(key || '').trim().toLowerCase();
    return MOVIES[k] || null;
  }

  return { COMBO_ALL, DEFAULT_LAYOUT, normLayout, seatsOf, layoutToText, layoutFromText, LOYALTY, tierOf, maxPointsFor, voucherDiscount, MOVIES, MOVIE_ALIASES, CINEMAS, SEAT_IDS, SEAT_PRICES, SEAT_LABEL, TICKET_TYPES, seatType, COMBOS, VOUCHERS, MAX_SEATS, MAX_COMBO_QTY, setCombos, comboInfo, comboPriceIn, comboAmount, quote, getMovie, titleOf, shortTitleOf };
});
