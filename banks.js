// banks.js - Danh sách ngân hàng nhận tiền hoàn, DÙNG CHUNG cho trình duyệt (account.html, refund.html) và máy chủ (lib/bank-account.js).
// Đối chiếu danh sách của Ngân hàng Nhà nước tháng 6/2026 (đã đổi tên: LPBank, MBV, VCBNeo, Vikki Bank).
(function (root) {
  const BANKS = [
    'Vietcombank (Ngoại Thương Việt Nam)', 'VietinBank (Công Thương Việt Nam)', 'BIDV (Đầu Tư & Phát Triển)', 'Agribank (Nông Nghiệp & Phát Triển Nông Thôn)',
    'MB Bank (Ngân hàng Quân Đội)', 'Techcombank (Kỹ Thương Việt Nam)', 'VPBank (Việt Nam Thịnh Vượng)', 'ACB (Á Châu)', 'TPBank (Tiên Phong)',
    'Sacombank (Sài Gòn Thương Tín)', 'ABBank (An Bình)', 'BacABank (Bắc Á)', 'BAOVIET Bank (Bảo Việt)', 'BVBank (Bản Việt)', 'CIMB (CIMB Việt Nam)',
    'Co-opBank (Hợp Tác Xã Việt Nam)', 'Eximbank (Xuất Nhập Khẩu Việt Nam)', 'GPBank', 'HDBank (Phát Triển TP. Hồ Chí Minh)', 'HSBC (HSBC Việt Nam)',
    'Indovina Bank', 'KienlongBank (Kiên Long)', 'LPBank (Lộc Phát Việt Nam)', 'MBV (Việt Nam Hiện Đại)', 'MSB (Hàng Hải Việt Nam)', 'Nam A Bank (Nam Á)',
    'NCB (Quốc Dân)', 'OCB (Phương Đông)', 'PGBank (Thịnh Vượng & Phát Triển)', 'Public Bank Việt Nam', 'PVcomBank (Đại Chúng Việt Nam)',
    'SAIGONBANK (Sài Gòn Công Thương)', 'SCB (Sài Gòn)', 'SeABank (Đông Nam Á)', 'SHB (Sài Gòn - Hà Nội)', 'Shinhan Bank Việt Nam', 'Standard Chartered Việt Nam',
    'UOB Việt Nam', 'VCBNeo (Ngoại Thương Công Nghệ Số)', 'VIB (Quốc Tế Việt Nam)', 'VietABank (Việt Á)', 'Vietbank (Việt Nam Thương Tín)',
    'Vikki Bank (Ngân hàng số Vikki)', 'VRB (Việt - Nga)', 'Woori Bank Việt Nam'
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = BANKS;
  else root.BETA_BANKS = BANKS;
})(typeof window !== 'undefined' ? window : globalThis);
