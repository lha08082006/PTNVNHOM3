# Triển khai Beta Cinemas lên Vercel + Supabase

## 1. Cơ sở dữ liệu (Supabase → SQL Editor)

- **DB mới:** chạy toàn bộ `schema.sql`.
- **DB đang chạy:** chạy lần lượt (mỗi file chạy lại được, an toàn):
  1. `migrations/2026-11-18_quy-trinh-3-tang.sql`
  2. `migrations/2026-11-19_thanh-vien.sql` — bảng `customers`, `orders.user_id`, loại phiếu `GENERAL`
  3. `migrations/2026-11-20_ke-toan-tra-ve.sql` — tài khoản nhân viên (`staff`), nhật ký thao tác (`audit_logs`), trạng thái `ACC_RETURNED` (Kế toán trả hồ sơ về nhân viên)
  4. `migrations/2026-11-21_danh-muc-qr-otp.sql` — phim, rạp, suất chiếu, voucher (kèm dữ liệu khởi tạo), soát vé QR, quên mật khẩu. Sau đó vào **admin.html → Danh mục** tạo suất chiếu.
  5. `migrations/2026-11-22_dot-1-gia-ve-tin-tuc.sql` — loại vé (HSSV/U22, trẻ em, người cao tuổi), giá theo ngày/khung giờ, ngày lễ, tin tức & ưu đãi, thông tin phim chi tiết, tọa độ rạp. **Giá và bài viết trong file là mẫu** – sửa lại ở admin → Danh mục → Bảng giá / Tin tức & ưu đãi trước khi mở bán.
  6. `migrations/2026-11-23_voucher-dieu-kien-phan-hoi-phieu.sql` — voucher có điều kiện (giảm %, đơn tối thiểu, kèm bắp nước, theo thứ), khách xem & trả lời phản hồi CSKH
  7. `migrations/2026-11-24_dot-2-beta-club.sql` — Beta Club (điểm thưởng, hạng, quà sinh nhật), đánh giá phim, mua bắp nước riêng
  8. `migrations/2026-11-25_dot-3-phong-chieu-thue-rap.sql` — phòng chiếu có sơ đồ ghế riêng, thuê rạp / vé nhóm / Private Show, "Nhắc tôi khi mở bán"
  9. `migrations/2026-11-26_dot-4-cong-thanh-toan-hoa-don.sql` — phiên thanh toán VNPay / MoMo / ZaloPay, yêu cầu xuất hóa đơn điện tử
  10. `migrations/2026-11-27_dot-5-van-hanh-yeu-thich.sql` — ghi lỗi máy chủ, cảnh báo, trạng thái vận hành, phim yêu thích
  11. `migrations/2026-11-28_dot-6-du-lieu-ca-nhan-2fa-email.sql` — đồng ý điều khoản, nhận email ưu đãi, xóa tài khoản; đăng nhập 2 lớp cho nhân viên; email ưu đãi theo nhóm khách
  12. `migrations/2026-11-29_dot-7-ke-toan-cskh-quay.sql` — Kế toán chốt sổ ngày; CSKH nhận xử lý phiếu, ghi chú nội bộ; chỉ mục tăng tốc màn hình Quầy
  13. `migrations/2026-11-30_dot-9-trang-rap-xep-hang.sql` — trang Rạp (hotline, ảnh, giới thiệu, tiện ích của từng rạp), chỉ mục tính phim bán chạy
  14. `migrations/2026-12-01_dot-10-banner-kho-anh.sql` — banner trang chủ quản lý trong admin, kho ảnh "media" để tải poster / banner / ảnh rạp lên
  15. `migrations/2026-12-23_dot-12-theo-bai-luan.sql` — bán vé tại quầy, hủy suất, nhà phát hành và hợp đồng, combo, tham số hệ thống
  16. `migrations/2026-12-24_dot-14-theo-khoa-luan-v23.sql` — xác minh thẻ HSSV, chênh lệch vé ưu đãi, nhật ký gọi báo khách khi hủy suất (chạy sau mục 15)
  17. `migrations/2026-12-24_dot-15-thanh-vien-huy-ve.sql` — khách tự hủy vé, combo sinh nhật (chạy sau mục 16)
  18. `migrations/2026-12-25_dot-15b-doi-gia-tri-diem.sql` — đổi 1 điểm từ 1.000 đ về 1 đ và nhân số dư cũ. **Chỉ chạy sau khi web thật đã chạy code mới**; chạy trước thì code cũ hiểu sai số điểm

  > **Database mới chạy tới mục 6 (2026-11-23)?** Dán và chạy một lần file `migrations/GOP-dot-2-den-dot-10.sql` (gộp sẵn mục 7 → 14, chạy lại an toàn) thay vì chạy từng file. Cuối file in bảng **Đã có** – mọi dòng phải là `true`; sau đó mở `<tên-miền>/api/health?schema=1` phải thấy `"schema":{"ok":true`.

> **Chưa có suất chiếu / rạp chưa có địa chỉ?** Chạy một lần `migrations/DU-LIEU-lich-chieu-va-dia-chi-rap.sql`: điền địa chỉ 9 rạp (rạp đã có địa chỉ giữ nguyên) và tạo lịch 14 ngày tới cho các rạp chưa có suất nào (6 phim × 3 suất / ngày, giá theo bảng giá chung). Chạy lại an toàn. Sau đó cron hằng đêm tự gia hạn (xem `AUTO_SCHEDULE_DAYS`).

> **API = 1 Serverless Function.** Gói Hobby của Vercel cho tối đa 12 function mỗi lần deploy, nên mọi `/api/<tên>` đi qua `api/[route].js` và logic nằm ở `lib/routes/<tên>.js`. Thêm API mới: tạo file trong `lib/routes/` và khai báo trong `lib/routes/index.js` — **không** tạo thêm file trong `api/`.

## 2. Biến môi trường (Vercel → Settings → Environment Variables)

| Biến | Bắt buộc | Ghi chú |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | ✔ | Khóa service role, chỉ dùng phía máy chủ |
| `AUTH_SECRET` | ✔ | Chuỗi ngẫu nhiên ≥ 32 ký tự. Đổi giá trị này = đăng xuất mọi thành viên |
| `ADMIN_KEY` | ✔ | Chỉ dùng **một lần** để tạo tài khoản Quản lý đầu tiên trên `admin.html`; sau đó mỗi người đăng nhập bằng tài khoản riêng |
| `SEPAY_WEBHOOK_KEY` | ✔ | Đặt trùng với API Key trong cấu hình webhook SePay. Thiếu → webhook bị từ chối (503) |
| `SEPAY_API_KEY` | ✔ | Khóa API SePay **mới** (khóa cũ đã lộ trong lịch sử git, phải thu hồi) |
| `CRON_SECRET` | ✔ | Bảo vệ `/api/cron` (thiếu thì Job đối soát tự động bị tắt, trả 503) |
| `RESEND_API_KEY`, `MAIL_FROM` | tùy chọn | Gửi email vé/hoàn tiền thật. Trống → chỉ ghi nhận, không gửi |
| `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` | tùy chọn | Bật nút VNPay. Mặc định gọi **sandbox**; production đặt thêm `VNPAY_PAY_URL`, `VNPAY_API_URL`. Khai báo IPN URL `<SITE_URL>/api/pay?action=ipn&provider=vnpay` trên cổng VNPay |
| `MOMO_PARTNER_CODE`, `MOMO_ACCESS_KEY`, `MOMO_SECRET_KEY` | tùy chọn | Bật nút MoMo (sandbox mặc định; production đặt `MOMO_ENDPOINT=https://payment.momo.vn`) |
| `ZALOPAY_APP_ID`, `ZALOPAY_KEY1`, `ZALOPAY_KEY2` | tùy chọn | Bật nút ZaloPay (sandbox mặc định; production đặt `ZALOPAY_ENDPOINT=https://openapi.zalopay.vn`) |
| `STAFF_REQUIRE_2FA` | nên đặt | `1` = mọi nhân viên phải bật đăng nhập 2 lớp (Google Authenticator) trước khi làm việc. Mất điện thoại: Quản lý bấm "Tắt 2 lớp" ở tab Nhân sự |
| `ALERT_EMAILS` | tùy chọn | Email nhận cảnh báo hệ thống (cách nhau dấu phẩy). Trống → gửi cho mọi tài khoản Quản lý. Cần `RESEND_API_KEY` để gửi thật |
| `MEDIA_BUCKET` | tùy chọn | Tên kho ảnh Supabase Storage cho admin tải ảnh (mặc định `media`, tạo sẵn bởi migration 14) |
| `REQUIRE_DB` | tùy chọn | Chỉ cần khi chạy ngoài Vercel: `1` = bắt buộc có Supabase (giống Vercel production) |
| `AUTO_SCHEDULE_DAYS` | tùy chọn | Cron hằng đêm giữ cho mỗi rạp luôn có lịch bấy nhiêu ngày tới bằng cách chép lịch cùng thứ tuần trước vào ngày còn trống (mặc định 14, tối đa 31; `0` = tắt). Không đụng ngày đã có suất, bỏ phim đã ẩn / suất đã ngưng |
| `MIN_REVIEWS_SHOW` | tùy chọn | Số lượt đánh giá tối thiểu để hiện điểm ★ trên poster (mặc định 3) |
| `INVOICE_REQUEST_HOURS` | tùy chọn | Số giờ sau khi thanh toán khách còn được gửi yêu cầu hóa đơn (mặc định 24 – Kế toán xác nhận theo quy định) |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | tùy chọn | Bật ô "Tôi không phải robot" (Cloudflare Turnstile) cho form Hỗ trợ, Thuê rạp, Đăng ký, Quên mật khẩu. Tạo miễn phí ở dash.cloudflare.com → Turnstile → Add widget (thêm tên miền web). Thiếu một trong hai → tắt |
| `SITE_URL` | chỉ khi chạy ngoài Vercel | Link "Xem đơn hàng" trong email, IPN cổng thanh toán. Trên Vercel web tự dùng tên miền production (`VERCEL_PROJECT_PRODUCTION_URL`), biến này được bỏ qua |
| `ALLOW_SANDBOX` | **không** đặt trên production | `1` = mở `/api/simulate-payment` (vẫn cần `x-admin-key`) cho UAT |

> **Chốt an toàn (Đợt 10):** trên Vercel production mà thiếu / sai `SUPABASE_URL`, `SUPABASE_SECRET_KEY` thì web **không** chạy bộ nhớ tạm nữa:
> đăng ký, đặt vé, thanh toán, webhook bị khóa (503), trang khách hiện dải đỏ "Đặt vé online đang tạm ngưng", admin hiện hướng dẫn sửa,
> `/api/health` trả 503 `db: "missing"` để dịch vụ giám sát báo động. Kiểm tra nhanh: mở `<tên-miền>/api/health` phải thấy `"mode":"live"`.

## 3. Kiểm tra trước khi deploy

```bash
npm test
```

Chạy toàn bộ luồng chính ở chế độ bộ nhớ trong: đăng ký/đăng nhập, tính giá phía máy chủ, chống trùng ghế,
quyền xem đơn, thanh toán sandbox, phiếu hỗ trợ, đổi mật khẩu, khóa webhook.

## 4. Sau khi deploy

- Đăng ký 1 tài khoản thật → đặt vé giá nhỏ → chuyển khoản VietQR → vé phải tự xuất trong vài giây.
- **Webhook SePay** (my.sepay.vn → Tích hợp WebHooks → Thêm webhook): sự kiện *Có tiền vào*, chọn đúng tài khoản ngân hàng nhận tiền,
  URL `<tên-miền-đang-chạy>/api/sepay-webhook`, *Là WebHooks xác thực thanh toán*: Đúng, *Kiểu chứng thực*: **API Key** với giá trị **trùng `SEPAY_WEBHOOK_KEY`**,
  *Request Content type*: `application/json`, *Bỏ qua nếu nội dung giao dịch không có Code thanh toán*: **Không** (web tự tìm mã đơn `BC…` trong nội dung).
  Kiểm tra: mở `<tên-miền>/api/health?schema=1` → mục `payments` phải `"ok":true`; sau một lần chuyển thử, `last_webhook` có thời điểm và `result: "MATCHED"`.
  Không có webhook web vẫn tự hỏi API SePay (`SEPAY_API_KEY`) mỗi lần trang thanh toán cập nhật, nhưng chậm và phụ thuộc API.
- Hoàn tiền (chuyển thừa / tiền về muộn) là **mô phỏng**: hệ thống tạo hồ sơ và tính đúng số tiền, nhưng tiền thật phải do Kế toán tự chuyển lại rồi bấm *Đã chi*.
- Mở `admin.html` → tạo tài khoản Quản lý đầu tiên bằng `ADMIN_KEY` → vào tab **Nhân sự & nhật ký** tạo tài khoản cho Kế toán, CSKH, Quầy.
- Kiểm tra đơn và nhật ký webhook ở tab IT / Dev.
- Gửi thử form ở `support.html` → phiếu "Yêu cầu hỗ trợ" phải hiện trong admin.

## 5. Checklist trước khi mở bán (Go-live)

Phải tự làm trên các dịch vụ bên ngoài, code không làm thay được:

- [ ] **Thu hồi khóa SePay cũ** (đã lộ trong lịch sử git), tạo khóa mới, đặt vào `SEPAY_API_KEY` / `SEPAY_WEBHOOK_KEY`.
- [ ] `AUTH_SECRET` ngẫu nhiên ≥ 32 ký tự; `ADMIN_KEY` mạnh, xóa đi sau khi đã tạo tài khoản Quản lý đầu tiên.
- [ ] **Không** đặt `ALLOW_SANDBOX`, **không** đặt `DB_MODE` trên production.
- [ ] (Tùy chọn) Chống bot: tạo widget Turnstile cho tên miền web, đặt `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY`, Redeploy; mở /support thấy ô xác minh phía trên nút Gửi.
- [ ] Trên Vercel không cần `SITE_URL` (link trong email tự theo tên miền production). Chạy ở nơi khác thì đặt `SITE_URL` (vd `https://beta.example.vn`).
- [ ] Xác minh tên miền gửi mail trên Resend, đặt `RESEND_API_KEY`, `MAIL_FROM`; thử "Quên mật khẩu" phải nhận được mã OTP.
- [ ] Chạy đủ các migration (mục 1), vào admin.html → Danh mục: kiểm tra phim, rạp, giá; tạo suất chiếu 7 ngày tới.
- [ ] **UAT bằng tiền thật, số tiền nhỏ** (mỗi ca một đơn):
  - [ ] Chuyển đủ → vé xuất trong vài giây, có email, QR soát được 1 lần ở tab Quầy.
  - [ ] Chuyển thiếu, chờ hết 10 phút → hồ sơ hoàn tiền SHORT, tiền về trong 24 giờ.
  - [ ] Chuyển thừa → vẫn có vé + hồ sơ hoàn EXCESS.
  - [ ] Chuyển sau khi hết 10 phút → tự hoàn tiền, không xuất vé.
  - [ ] Hồ sơ hoàn tiền thủ công: CSKH gửi → Kế toán trả về → gửi lại → chi → hoàn tất.
- [ ] Rà lại nội dung `policy.html` (điều khoản, bảo mật, hoàn tiền) với người phụ trách pháp lý/kế toán trước khi công bố.
- [ ] Gửi `https://<tên-miền>/sitemap.xml` lên Google Search Console.

### Trang Rạp (Đợt 9)

- admin.html → Danh mục → Cụm rạp: nhập **địa chỉ, hotline, ảnh, giới thiệu, tiện ích** cho từng rạp – trang `/rap` và `/rap?id=<mã-rạp>` hiện các thông tin này (còn trống thì hiện "Địa chỉ đang cập nhật" và tổng đài chung 1900 636 807).
- Nhập **tọa độ** (vĩ độ / kinh độ) để nút "Rạp gần tôi" và "Chỉ đường" chính xác.

### Giám sát & sao lưu (Đợt 5)

- Đăng ký một dịch vụ giám sát miễn phí (UptimeRobot, Better Stack…) gọi `https://<tên-miền>/api/health` mỗi 5 phút: trả 503 = database không trả lời.
- Hệ thống tự gửi email cảnh báo cho Quản lý khi: lỗi máy chủ dồn dập, webhook / IPN bị từ chối liên tục (sai khóa), Job hằng ngày lỗi, hồ sơ hoàn tiền thủ công quá 24 giờ. Xem lại ở admin.html → IT / Dev → Tình trạng hệ thống.
- Sao lưu: admin.html → IT / Dev → **Tải bản sao lưu dữ liệu**, hoặc trên máy có `.env`: `npm run backup` (file vào thư mục `backups/`). Nên làm mỗi tuần, cất ở nơi an toàn (file có dữ liệu khách hàng).
- Ảnh mới: chạy `node tools/optimize-images.js --write` để tạo bản WebP + bản 800px cho điện thoại. Đo tốc độ: `node tools/perf.js http://localhost:5000`.

### Theo dõi hằng ngày sau khi mở bán

- admin.html → IT / Dev: nhật ký webhook. Webhook lỗi 401/503 liên tục = sai khóa SePay.
- admin.html → CSKH, bộ lọc **Cần xử lý**: hồ sơ `MANUAL_REVIEW` (quá 24 giờ chưa tự hoàn được) phải xử lý trong ngày.
- Vercel → Cron: `/api/cron` phải chạy thành công mỗi ngày.

## Ghi chú

- Vai trò nội bộ: **Quản lý** (toàn quyền, nhân sự, nhật ký, IT), **Kế toán** (duyệt chi / trả về, báo cáo), **CSKH** (phiếu hỗ trợ, đối chiếu & gửi hồ sơ hoàn tiền), **Quầy** (tra cứu đơn). Người gửi hồ sơ sang Kế toán không được tự duyệt chi hồ sơ đó.

- Giá vé, combo, voucher, danh sách phim nằm ở `catalog.js` (dùng chung cho trình duyệt và máy chủ). Sửa giá = sửa file này rồi deploy.
- Thanh điều hướng thiết kế (⚡ quick-dock) và bảng sandbox trên trang VietQR chỉ hiện ở `localhost` (hoặc thêm `?dev=1` / `?sandbox=1`).
