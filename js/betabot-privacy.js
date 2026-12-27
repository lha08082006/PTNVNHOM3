// js/betabot-privacy.js - Che thông tin riêng trước khi câu chuyện rời khỏi web để tới mô hình AI bên ngoài
//   veil(value, vault, name)  thay số điện thoại, email, mã đơn, dãy số dài và tên khách bằng nhãn (SDT_1, MA_DON_1...); vault giữ bản thật
//   unveil(value, vault)      trả nhãn về bản thật, dùng cho câu trả lời và tham số lệnh của AI ngay trên máy khách
//   strip(value)              máy chủ gọi thêm một lần: thứ gì lọt lưới thì xóa hẳn
// Vault chỉ nằm trong sessionStorage của khách, không gửi lên máy chủ. Hàm thuần, kiểm thử bằng Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BetaBotPrivacy = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const RULES = [
    ['EMAIL', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
    ['MA_DON', /\bBC[-_]?[A-Z0-9_-]{4,}\b/gi],
    ['SDT', /(?<![\w.])(?:\+?84|0)(?:[ .-]?\d){9}(?!\d)/g],
    ['SO_RIENG', /(?<![\w.-])\d{4}(?:[ -]\d{4}){2}(?:[ -]\d{1,7})?(?![\w-])|(?<!\w)\d{9,}(?!\w)/g]
  ];
  const LABEL = /\b(?:EMAIL|MA_DON|SDT|SO_RIENG|TEN_KHACH)_\d+\b/g;
  // Đi qua mọi chữ trong một giá trị lồng nhau; số, đúng sai và tên trường giữ nguyên
  const walk = (v, fn) => (typeof v === 'string' ? fn(v) : Array.isArray(v) ? v.map(x => walk(x, fn)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, fn)])) : v);
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function veil(value, vault, name) {
    const put = (kind, raw) => {
      const real = kind === 'MA_DON' ? raw.toUpperCase() : raw;
      const had = Object.keys(vault).find(k => vault[k] === real);
      if (had) return had;
      const label = kind + '_' + (Object.keys(vault).filter(k => k.startsWith(kind + '_')).length + 1);
      vault[label] = real;
      return label;
    };
    const who = String(name || '').trim(), rules = who.length > 3 ? [['TEN_KHACH', new RegExp(escRe(who), 'giu')]].concat(RULES) : RULES;
    return walk(value, s => rules.reduce((t, [kind, re]) => t.replace(re, m => put(kind, m)), s));
  }
  const unveil = (value, vault) => walk(value, s => s.replace(LABEL, k => (vault && vault[k]) || k));
  const strip = (value) => walk(value, s => RULES.reduce((t, [kind, re]) => t.replace(re, '(đã che)'), s));
  return { veil, unveil, strip };
});
