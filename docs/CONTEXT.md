# Beta Cinemas – Bối cảnh toàn bộ dự án

> Cập nhật: 2026-11-21 (sau commit `a40df13`).
> Dùng để bàn giao cho thành viên mới hoặc dán vào một AI khác để nó hiểu dự án mà không phải đọc lại toàn bộ mã nguồn.
> File này **không chứa khóa bí mật**: chỉ có tên biến môi trường, không có giá trị.

---

## 1. Tóm tắt

Web đặt vé xem phim cho chuỗi rạp **Beta Cinemas** (đồ án nhóm, mã repo `PTNVNHOM3`). Trọng tâm nghiệp vụ là **quy trình đối soát thanh toán 3 tầng**: khách chuyển khoản VietQR (qua SePay), hệ thống tự khớp tiền với đơn, tự xử lý chuyển thiếu / thừa / trễ / webhook thất lạc, cấp vé bù hoặc hoàn tiền, và có công cụ nội bộ cho CSKH, Kế toán, Quầy, Quản lý.

Định vị sản phẩm: **"Đặt vé Beta: rẻ nhất, nhanh nhất, không bao giờ mất tiền oan."**

Hiện trạng web thật (21/11/2026): đã nối Supabase, đủ 34 bảng, có lịch chiếu 14 ngày cho 9 rạp (tự gia hạn mỗi đêm), đã thanh toán thử bằng tiền thật thành công (webhook SePay khớp đơn), vé dùng **mã vạch Code 128**. Đợt 12 (23/12/2026, bổ sung theo khóa luận) thêm 6 bảng: **phải chạy migration `2026-12-23` trước khi đưa mã lên web thật**.

---

## 2. Địa chỉ và tài nguyên

| Thứ | Giá trị |
|---|---|
| Web thật (đang dùng) | https://ptnvnhom3betacinemas.vercel.app — project Vercel `ptnvnhom3betacinemas` (team lha, gói Hobby) |
| Địa chỉ cũ | https://ptnvnhom3.vercel.app — **project Vercel khác**, không có biến môi trường, đang hiện "bảo trì". Nên xóa hoặc chuyển tên miền sang project đang dùng |
| Mã nguồn | GitHub `lha08082006/PTNVNHOM3`, nhánh mặc định `main` (Vercel tự deploy khi `main` đổi). Nhánh làm việc: `feat/dot-1-nang-cap`, `feat/quy-trinh-doi-soat-3-tang` (đều trùng `main`) |
| Database | Supabase (PostgreSQL + Storage), cùng khu vực châu Á; database ở Tokyo (`ap-northeast-1`) nên hàm Vercel chạy ở `hnd1` (Tokyo) |
| Thanh toán | VietQR qua **SePay**, ngân hàng MSB (tài khoản ảo SePay). Số tài khoản trong mã QR đang ghi cứng ở `gateway.html` và `underpay.html`, trùng `SEPAY_ACCOUNT_NUMBER` |
| Email | Resend (tùy chọn – chưa cấu hình thì chỉ ghi nhận, không gửi) |
| Tài liệu khác | `DEPLOY.md` (triển khai), `specs/001-baseline-he-thong/` (đặc tả Spec Kit: spec, plan, data-model, tasks), `docs/diagrams/*.drawio` (sơ đồ quy trình, sơ đồ lớp) |

---

## 3. Công nghệ và kiến trúc

- **Không dùng framework.** Giao diện là các trang HTML tĩnh + JavaScript thuần; máy chủ là Node.js (cần Node ≥ 18 vì dùng `fetch` có sẵn). Phụ thuộc chạy: `@supabase/supabase-js`, `dotenv`. Phụ thuộc kiểm thử: `puppeteer-core`, `axe-core`.
- **Một Serverless Function duy nhất** trên Vercel: mọi `/api/<tên>` đi qua `api/[route].js` → bảng định tuyến `lib/routes/index.js` → `lib/routes/<tên>.js`. (Gói Hobby giới hạn 12 function; thêm API mới thì tạo file trong `lib/routes/` và khai báo ở `index.js`, **không** tạo file mới trong `api/`.)
- **Máy chủ chạy ở máy:** `server.js` phục vụ file tĩnh + cùng bảng định tuyến API, và tự chạy Job đối soát định kỳ.
- **Tầng dữ liệu `lib/store.js`:** chọn **một lần** lúc khởi động giữa Supabase và bộ nhớ trong (`DB_MODE=mock`). Không bao giờ âm thầm chuyển qua lại.
  - Chốt an toàn: trên Vercel production (hoặc `REQUIRE_DB=1`) mà thiếu / sai cấu hình Supabase thì **không** chạy bộ nhớ tạm. Đặt vé, đăng ký, webhook bị khóa (503), trang khách hiện dải đỏ bảo trì, `/api/health` trả 503.
  - `Store.find` tự đọc theo trang khi cần hơn 1.000 dòng (giới hạn của Supabase) và tự chia nhỏ bộ lọc `in` dài (giữ URL ngắn).
- **Vercel (`vercel.json`):** `regions: ["hnd1"]` (cùng thành phố với database), `cleanUrls` (bỏ `.html` trên đường dẫn), rewrite `/` → `/home`, `/phim/:slug` → `/api/movie-page`, `/sitemap.xml` và `/robots.txt` → `/api/sitemap`; cron `/api/cron` lúc `0 1 * * *` UTC (08:00 giờ VN); header bảo mật (CSP, HSTS, X-Frame-Options…). CSP `script-src` **không có `'unsafe-inline'`**: HTML không được chứa `<script>` viết thẳng hay thuộc tính `onclick=`/`onchange=`/`onerror=`… (xem mục 16). Bản sao CSP cho máy chạy ở `server.js`.
- **PWA:** `sw.js` (phiên bản `beta-v7`) lưu trang và tài nguyên để xem vé khi mất mạng; `js/<trang>.js` lấy mạng trước (đi đôi với HTML), mã của các trang dùng offline được lưu sẵn; `manifest.webmanifest`.
- **Song ngữ:** `lang.js` + từ điển `i18n/en.json` (khóa là câu tiếng Việt), bật bằng nút EN/VI hoặc `?lang=en`.
- **Mã vạch vé:** `barcode.js` tự sinh Code 128 (SVG / canvas), không cần thư viện ngoài.

```
Trình duyệt (HTML tĩnh + pay-client.js / auth-client.js / site-chrome.js / lang.js / barcode.js)
      │  fetch /api/<tên>
      ▼
api/[route].js ──► lib/routes/<tên>.js ──► lib/*.js (flow, gateway, ticket, staff, catalog-db…)
                                                │
                                                ▼
                                    lib/store.js ──► Supabase (thật) │ bộ nhớ trong (DB_MODE=mock)
SePay ──webhook──► /api/sepay-webhook      Vercel Cron ──► /api/cron (Job đối soát, thư nhắc, gia hạn lịch)
```

---

## 4. Cấu trúc thư mục

```
*.html                 33 trang (xem mục 5)
api/[route].js         function duy nhất trên Vercel
lib/                   logic máy chủ
  routes/              22 API (xem mục 6)
  store.js             Supabase hoặc bộ nhớ trong; chẩn đoán cấu hình
  flow.js              bộ máy đối soát 3 tầng (trái tim nghiệp vụ)
  gateway.js           "cổng thanh toán": tra cứu sổ cái + API SePay, đọc mã đơn, lệnh hoàn (mô phỏng)
  ticket.js            mã vé ký số (mã vạch + QR cũ), soát vé tại quầy
  access.js            ai được xem gì của một đơn
  auth.js / throttle.js / ratelimit.js   tài khoản khách, chặn dò mật khẩu, chặn spam theo IP
  bank-account.js      tài khoản ngân hàng khách lưu để nhận hoàn tiền (Đợt 16); danh sách ngân hàng ở banks.js
  counter.js           bán vé tại quầy: ca làm việc, giữ ghế, thu tiền mặt / thẻ, in vé, giao combo, hoàn tại quầy (Đợt 12)
  showtime-cancel.js   rạp hủy suất: hoàn tiền mọi đơn, trả điểm, báo khách, Job làm tiếp nếu dừng giữa chừng (Đợt 12)
  distributors.js      nhà phát hành, hợp đồng, báo cáo chia doanh thu (Đợt 12)
  day-report.js        tổng kết cuối ngày, gắn khoản tiền chưa khớp vào đơn (Đợt 13)
  settings.js          tham số hệ thống và combo lưu trong database, nạp vào flow.js / catalog.js (Đợt 12)
  staff.js / totp.js   tài khoản nhân viên, phân quyền, nhật ký, đăng nhập 2 lớp
  catalog-db.js / catalog-admin.js       phim, rạp, suất, giá, voucher, phòng chiếu (đọc / quản lý)
  backoffice.js / dashboard.js           công cụ Kế toán, CSKH, Quầy; số liệu tổng quan
  points.js / reviews.js / movie-stats.js  Beta Club, đánh giá phim, xếp hạng bán chạy
  payments.js          khung cổng VNPay / MoMo / ZaloPay (bật khi có khóa)
  einvoice.js / events.js / campaigns.js / posts.js / banners.js / media.js
  reminders.js         thư nhắc suất chiếu, mời đánh giá, sinh nhật, điểm sắp hết hạn
  schedule-extend.js   tự gia hạn lịch chiếu mỗi đêm
  schema-check.js + schema-columns.js (tự sinh)   tự kiểm tra database đủ bảng / cột
  pay-diag.js          tự chẩn đoán cấu hình SePay
  ops.js / mailer.js   log lỗi, cảnh báo, trạng thái vận hành; gửi email (Resend)
catalog.js             danh mục dùng chung trình duyệt + máy chủ: giá mặc định, combo, Beta Club, hàm tính tiền
pay-client.js          gọi API từ trình duyệt, lưu vé offline
auth-client.js         phiên đăng nhập khách ở trình duyệt
site-chrome.js         đầu / chân trang dùng chung, menu ☰, tìm kiếm, banner cài app, dải bảo trì
js/<trang>.js          mã riêng của từng trang (vd. js/admin.js cho admin.html) – CSP không cho script viết thẳng trong HTML
js/admin-ban-ve.js, js/admin-nghiep-vu.js   phần admin thêm ở Đợt 12, nạp trước js/admin.js
js/actions.js          trình nghe chung: data-on-click="ham('x')" thay onclick, data-fallback thay onerror của ảnh
schema.sql             cấu trúc đầy đủ (database mới chạy file này)
migrations/            15 migration theo ngày + file gộp + file dữ liệu mẫu (mục 10)
tools/                 kiểm thử, sinh dữ liệu, tối ưu ảnh, sao lưu (mục 12)
css/, images/, vendor/, i18n/, assets/
```

---

## 5. Các trang

Vercel bật `cleanUrls`: `/home.html` phục vụ tại `/home`.

| Trang | Mục đích |
|---|---|
| `home.html` (`/`) | Trang chủ: slide banner tự chạy (Quản lý đổi trong admin), **Mua vé nhanh** điền sẵn rạp và suất gần nhất, phim đang / sắp chiếu với nút **Thể loại** mở bảng chọn, tin tức |
| `movie-detail.html` (`/phim/<mã>`) | Chi tiết phim; máy chủ chèn sẵn SEO / Open Graph / schema.org. Chọn rạp → ngày → suất, đánh giá, phim liên quan, "Nhắc tôi khi mở bán" |
| `booking.html` | Chọn suất theo phim: 7 ngày tới + ô "Ngày khác" |
| `schedule.html` | Lịch chiếu theo rạp và ngày, lọc định dạng; mỗi phim một thẻ, giờ chiếu kèm số ghế còn |
| `rap.html` | Danh sách rạp và trang chi tiết rạp (`?id=`): địa chỉ, hotline, ảnh, tiện ích, phòng, suất 7 ngày |
| `seats.html` | Sơ đồ ghế theo phòng (nền tối, nút phóng to), **Chọn giúp tôi** (ghế đẹp nhất), giữ ghế 10 phút khi thanh toán |
| `combo.html`, `bap-nuoc.html` | Chọn combo kèm vé (nơi duy nhất chọn combo trong luồng đặt vé); mua bắp nước riêng (xem menu không cần đăng nhập; điện thoại có thanh tổng tiền ở đáy). Ảnh món nằm trong `images/combos/*.webp` (ảnh chụp ghép, xem Đợt 17), Quản lý thay bằng ảnh thật trong admin |
| `checkout.html` | Tóm tắt đơn (nút **Sửa bắp nước** về trang combo), voucher, điểm Beta Club, đồng ý điều khoản |
| `gateway.html` | Trang VietQR: mã QR, nút **Lưu mã QR**, số tiền, nội dung `BC…`, đồng hồ 10 phút, trạng thái đối soát; bảng **Sandbox** chỉ hiện trên máy (`localhost`) |
| `underpay.html` / `overpay.html` | Chuyển thiếu (chuyển bù) / chuyển thừa (vé đã cấp + hoàn phần thừa) |
| `verify.html` | Đang xác minh giao dịch |
| `ticket.html` | Vé điện tử: **mã vạch soát vé** ở trên cùng, giờ, phòng, ghế, lời nhắc combo chưa nhận, lưu ảnh vé, thêm vào lịch, mời bạn, gửi lại email, in |
| `order.html`, `account.html` | Theo dõi đơn; tài khoản thành viên (đơn, điểm, hạng, yêu thích, dữ liệu cá nhân) |
| `refund.html`, `refund-track.html` | Biểu mẫu nhận hoàn tiền (khi phải xử lý thủ công); theo dõi hoàn tiền |
| `ticket-cancelled.html`, `ticket-refunded.html` | Chi tiết đơn đã hủy / đã hoàn |
| `support.html`, `betabot.html` | Trung tâm hỗ trợ / khiếu nại; trợ lý BetaBot cỡ lớn, cùng cuộc trò chuyện với nút nổi ở mọi trang (mục 17) |
| `auth.html`, `login.html`, `register.html` | Đăng nhập / đăng ký / quên mật khẩu (OTP) |
| `gia-ve.html`, `tin-tuc.html`, `policy.html`, `thue-rap.html` | Bảng giá; tin tức & ưu đãi; chính sách; thuê rạp / vé nhóm / Private Show |
| `invoice.html` | Hóa đơn bán hàng điện tử; tiến trình hoàn tiền (nếu có) lấy từ đơn thật |
| `admin.html` | **Trang nội bộ** (mục 8): menu trái theo nhóm – Tổng quan, Bán vé tại quầy, Quầy soát vé, Chăm sóc khách hàng, Kế toán, Danh mục (8 mục con), IT / Vận hành, Nhân sự & nhật ký; mỗi vai trò mở thẳng tab của mình |
| `offline.html`, `404.html`, `showcase.html` | Vé đã lưu khi mất mạng; trang lỗi; bộ prototype giao diện |

---

## 6. API (`/api/<tên>`)

| API | Việc chính |
|---|---|
| `auth` | `register`, `login` (sai 5 lần / 15 phút → khóa), `forgot` / `reset` (OTP 6 số), `me`, `profile`, `password`, `export` (tải dữ liệu), `delete` (xóa tài khoản, ẩn danh đơn), `unsubscribe`; tài khoản nhận hoàn tiền `bank`, `bank_save` (cần mật khẩu), `bank_delete` |
| `catalog` | Công khai: `movies`, `cinemas`, `cinema`, `showtimes` (`date`, `days` ≤ 31, `cinema`, `movie`), `showtime`, `banners`, `movie_stats`, `posts`, `post`, `pricing`, `price_summary`, `voucher`, `combos` (combo đang bán, giá trị điểm, phút giữ ghế) |
| `create-order` | POST tạo đơn `PENDING`, khóa ghế nguyên tử 10 phút. Bắt buộc đăng nhập; **giá do máy chủ tính** (trình duyệt không sửa được) |
| `order-status` | GET `?code=` trạng thái thời gian thực; mỗi lần hỏi cũng "đẩy" đơn theo lịch Tầng 1 / 2 (cần vì serverless không có tiến trình nền) |
| `order-action` | Chủ đơn: `cancel` (hủy đơn chưa trả tiền, nhả ghế), gửi lại vé qua email |
| `orders` | Lịch sử đơn của khách; người lạ chỉ tra được trạng thái theo `?codes=` |
| `sepay-webhook` | POST từ SePay, header `Authorization: Apikey <SEPAY_WEBHOOK_KEY>`; idempotent theo mã giao dịch ngân hàng |
| `pay` | `methods`, `start`, `ipn`, `return` cho VNPay / MoMo / ZaloPay (chỉ bật khi có khóa) |
| `reconcile` | BetaBot "Hỗ trợ đối soát": ghi nhận báo lỗi, tra cổng ngay, trả lời theo trạng thái |
| `report-issue` | Nút "Đã chuyển tiền nhưng chưa có vé" → phiếu ưu tiên + tra cổng ngay |
| `refund` | Tra cứu hoàn tiền, RefundForm (chỉ mở khi hệ thống không tự hoàn được) |
| `support` | Gửi / xem phiếu hỗ trợ, trả lời phản hồi CSKH |
| `member` | Beta Club `points`, `history`; đánh giá `reviews`, `review_stats`, `can_review`, `review`; `favorite(s)`; `watch` (nhắc mở bán) |
| `events` | Thuê rạp / vé nhóm / Private Show |
| `invoice` | Yêu cầu hóa đơn điện tử |
| `seats` | Ghế đang giữ / đã bán của một suất |
| `movie-page` | Phục vụ `/phim/<mã>` có sẵn thẻ SEO |
| `agent` | Bộ não Claude của BetaBot (mục 17): GET có bật AI không, POST một lượt suy nghĩ. Không có khóa hoặc lỗi trả 503, trang tự dùng bộ não có sẵn |
| `sitemap` | `sitemap.xml`, `robots.txt` |
| `health` | Sống / chết; `?schema=1` thêm **tự kiểm tra database** (42 bảng, 513 cột từ Đợt 16) và **chẩn đoán SePay** (khóa, API, webhook gần nhất) – chỉ đúng/sai, không lộ khóa |
| `cron` | Job hằng ngày (header `Bearer <CRON_SECRET>`): đối soát Tầng 2 / 3, thư nhắc, tự gia hạn lịch chiếu, tổng kết ngày cho Kế toán, kiểm tra vận hành; `?job=quick` chỉ đối soát đơn |
| `simulate-payment` | **Sandbox** mô phỏng ngân hàng (mục 7.5). Tắt trên database thật trừ khi `ALLOW_SANDBOX=1` |
| `admin` | Toàn bộ thao tác nội bộ (khoảng 100 action), mỗi action kiểm tra quyền (mục 8) |

---

## 7. Quy trình thanh toán và đối soát 3 tầng

Logic nằm ở `lib/flow.js`. Mọi hàm **idempotent**: webhook trùng, nhiều tab cùng hỏi trạng thái hay cron chạy chồng không tạo vé trùng hay lệnh hoàn trùng. Đổi trạng thái đơn dùng compare-and-set.

### 7.1 Đơn và mã đơn
- Mã đơn: `BC` + 10 chữ số (ví dụ `BC2610279854`). Khách ghi mã này trong nội dung chuyển khoản.
- Trạng thái đơn: `PENDING` → `CONFIRMED` (đủ tiền trong 10 phút) | `CONFIRMED_LATE` (vé bù cấp trước Đợt 13, không còn phát sinh) | `EXPIRED` | `CANCELLED` | `REFUND_REQUESTED` → `REFUNDED` | `MANUAL_REVIEW` | `FAILED`.
- Ghế: bảng `seat_holds` khóa chính (suất, ghế) → không bao giờ bán trùng (đã kiểm thử 20 khách cùng giành 1 ghế).
- Sổ cái tiền vào: `bank_transactions` (webhook SePay, API tra cứu SePay, cổng ví đều ghi vào đây).

### 7.2 Ba tầng (hằng số trong `CONFIG`)
| Tầng | Khi nào | Làm gì |
|---|---|---|
| **1** | Trong 10 phút giữ ghế (`HOLD_MS`) | Chờ webhook 2 phút → Short Polling 15 giây/lần × 4 → Final Check 2 phút/lần → tra cứu chốt lúc hết 10 phút. Đủ tiền → xuất vé; thiếu → trang chuyển bù; thừa → xuất vé + hoàn phần thừa |
| **2** | Sau khi hết giờ, cửa sổ 24 giờ (`SCAN_WINDOW_MS`) | Quét đơn `EXPIRED` 2 phút/lần trong 30 phút đầu (`EARLY_JOB_MS`), sau đó 30 phút/lần. Tiền về muộn → hoàn ngay (`LATE`), không cấp vé bù. Hết 24 giờ không có tiền → `FAILED` và báo khách |
| **3** | Hoàn tiền | Đơn trả bằng ví: lệnh hoàn có `idempotency_key`, gửi lại mỗi chu kỳ trong 24 giờ. Đơn VietQR: SePay không báo tài khoản người chuyển nên sang xử lý thủ công ngay, không chờ 24 giờ (`Gateway.canAutoRefund`). Quá hạn hoặc không hoàn tự động được → `MANUAL_REVIEW` + RefundForm + phiếu CSKH → CSKH đối chiếu → Kế toán duyệt chi (nguyên tắc 2 người) |

- **Ai "đẩy" quy trình chạy:** ở máy, `server.js` tự chạy Job định kỳ. Trên Vercel không có tiến trình nền và gói Hobby chỉ cho cron **1 lần/ngày**, nên đơn còn được đẩy mỗi khi có người mở trạng thái đơn (`/api/order-status`, trang thanh toán hỏi liên tục), khi webhook về, và khi nhân viên mở đơn trong admin. Muốn đúng 2 phút/lần thì chạy `docs/lich-doi-soat-supabase.sql` trong Supabase (gọi `/api/cron?job=quick`).
- **Tổng kết ngày** (`lib/day-report.js`, chạy trong cron hằng ngày): so bảng kê SePay của hôm qua với sổ cái, bổ sung khoản mất webhook, ghi khoản lệch, gửi báo cáo cho Kế toán. Kế toán gắn khoản chưa khớp vào đơn hoặc ghi kết quả xử lý; ngoại lệ chưa đóng có mặt trong mọi báo cáo sau.
- Lý do hoàn: `LATE` (tiền về muộn), `SEAT_TAKEN` và `NEAR_SHOWTIME` (chỉ ở hồ sơ trước Đợt 13), `SHORT`, `EXCESS`, `DUPLICATE`, `MISMATCH`.
- **Tài khoản nhận hoàn khách lưu sẵn (Đợt 16, `lib/bank-account.js`):** hồ sơ vừa chuyển sang thủ công thì `Flow.useSavedAccount` chép tài khoản này vào và chuyển thẳng `FORM_SUBMITTED`, khách không phải điền RefundForm hay gửi biên lai; CSKH cần biên lai thì bấm "Yêu cầu khách bổ sung". Khách chưa lưu thì vẫn điền biểu mẫu. Lệnh hoàn tự động không dùng tài khoản này, vì đó là lệnh mô phỏng: hệ thống sẽ báo đã hoàn mà chưa ai chuyển tiền.
- **Giới hạn số tiền hoàn (`lib/refund-limit.js`):** tối đa = tiền thực nhận − phần rạp được giữ − các khoản hoàn khác đã gửi Kế toán, đã chi hoặc đã xong. Hồ sơ ghi nhiều hơn thì không gửi, không chi được; CSKH bấm "Sửa về …" hoặc "Đóng hồ sơ" (`refund_adjust`).
- Trạng thái hồ sơ hoàn: `REQUESTED` → `RETRYING` → `DONE` | `MANUAL_REVIEW` → `FORM_SUBMITTED` → `CS_APPROVED` → `PAID_OUT` (Kế toán có thể trả về: `ACC_RETURNED`).
- **Lưu ý:** VietQR là chuyển khoản một chiều nên "Refund API" là **mô phỏng**. Hệ thống tính đúng số tiền, lập hồ sơ, giữ tài khoản nguồn của khách; tiền thật do Kế toán chuyển trả rồi bấm "Đã chi".

### 7.3 Webhook SePay và đường dự phòng
- Webhook: SePay → `/api/sepay-webhook`, kiểu chứng thực **API Key** (giá trị = `SEPAY_WEBHOOK_KEY`). Không có khóa → 401 (trên DB thật mà chưa đặt khóa → 503).
- Chỉ ghép tiền vào đơn khi nội dung chứa đúng mã `BC…` (đọc được cả khi ngân hàng viết dính chữ). Tiền không khớp đơn nào → mục "Tiền vào không khớp đơn" cho CSKH, **không** tự ghép vào đơn gần nhất.
- Đường dự phòng: mỗi lần tra cứu, máy chủ gọi API SePay (`SEPAY_API_KEY`) lấy 100 giao dịch gần nhất, **khớp theo mã đơn** (không lọc theo số tài khoản vì tài khoản ảo MSB được ghi dưới số tài khoản chính).
- Cấu hình SePay đang dùng: webhook trỏ `https://ptnvnhom3betacinemas.vercel.app/api/sepay-webhook`, JSON, tự gửi lại khi lỗi, **Bảo mật: API Key**. Không cần cài "nhận diện mã thanh toán" bên SePay.
- Kiểm tra nhanh: `/api/health?schema=1` → `payments.ok`, `last_webhook` (thời điểm + `MATCHED`), `last_rejected`.

### 7.4 Vé và soát vé
- Mã vạch Code 128: `BC<10 số mã đơn><8 số chữ ký HMAC>` (khóa từ `AUTH_SECRET`). Sửa 1 chữ số → "vé có thể bị làm giả".
- QR cũ `BETA1.<mã đơn>.<chữ ký 16 ký tự>` vẫn được nhận (vé đã lưu trước đây).
- Quầy (admin → Quầy): camera đọc `code_128` + `qr_code` (Chrome Android / macOS), máy quét USB gõ thẳng vào ô, hoặc gõ mã đơn (ghi là nhập tay). Mỗi vé soát **một lần**; chỉ mở soát **từ 30 phút trước đến 3 giờ sau** giờ chiếu; phim T13 trở lên hỏi kiểm tra độ tuổi. Phiếu bắp nước dùng trong 30 ngày.
- Quầy chọn **rạp làm việc**: vé của rạp khác bị chặn ("VÉ CỦA RẠP KHÁC") **trước khi** ghi nhận nên vé không bị "đốt"; nhân viên có thể bấm "Vẫn cho vào" (ghi vào nhật ký thao tác). Kết quả hiện 5 trạng thái màu + âm báo + rung: hợp lệ / đã soát / rạp khác / chưa tới giờ / không hợp lệ. Camera không gửi lại cùng mã trong 20 giây, cùng một mã đang kiểm tra thì không gửi trùng; "Chế độ quầy" ẩn menu, toàn màn hình, giữ màn hình sáng.

### 7.5 Sandbox (diễn tình huống không cần tiền thật)
`/api/simulate-payment` – chỉ chạy ở bộ nhớ trong (`DB_MODE=mock`) hoặc khi `ALLOW_SANDBOX=1`. Bảng nút nằm cuối `gateway.html` ("Chế độ kiểm thử – Sandbox dành cho Hội đồng chấm điểm") và `underpay.html`.

| Kịch bản | Ý nghĩa |
|---|---|
| `OK` (TC-01) | Chuyển đủ, webhook về ngay |
| `NETWORK_LAG` (TC-03) | Đã trừ tiền nhưng webhook thất lạc → Short Polling bắt |
| `SLOW_BANK` (TC-04/05/06) | Ngân hàng xử lý chậm, cổng báo PENDING |
| `SHORT` / `TOPUP` | Chuyển thiếu / chuyển bù nốt |
| `EXCESS` | Chuyển thừa → xuất vé + tự hoàn phần thừa |
| `LATE` (TC-08) | Chuyển sau khi hết 10 phút |
| `SEAT_TAKEN` (TC-07) | Khách khác mua mất ghế của đơn đã hết hạn |
| `MISMATCH`, `DUP_WEBHOOK` (TC-15) | Sai số tiền; webhook gửi lại |
| `UNMATCHED` | Tiền vào không ghi mã đơn |
| `REFUND_FAIL` (TC-09/10), `NO_SOURCE` | Lệnh hoàn thất bại; không truy được tài khoản nguồn |
| `SHOWTIME`, `SHIFT` | Đặt giờ chiếu gần; "tua nhanh" thời gian của đơn |

---

## 8. Tài khoản và phân quyền

- **Khách (Beta Club):** đăng ký bằng email / SĐT, mật khẩu băm scrypt, phiên là token ký HMAC (`AUTH_SECRET`, đổi khóa = đăng xuất mọi người). Đặt vé bắt buộc đăng nhập.
- **Ai xem được gì của đơn (`lib/access.js`):** chủ đơn và nhân viên xem đầy đủ (kể cả mã vạch); người chỉ biết mã đơn chỉ thấy **trạng thái** (không tên, SĐT, email, mã vạch, lịch sử, tài khoản nhận hoàn).
- **Tài khoản ngân hàng của khách (`customer_bank_accounts`):** chỉ chính khách đọc được bản đã lưu; nhân viên có `refund.view` chỉ thấy số đã chép vào hồ sơ hoàn tiền. Lưu hoặc đổi phải nhập mật khẩu và có email báo. Khách xóa tài khoản web thì dòng này bị xóa.
- **Nhân viên (`lib/staff.js`):** tài khoản riêng, phiên 12 giờ, nhật ký mọi thao tác ghi (`audit_logs`), đăng nhập 2 lớp TOTP (bắt buộc nếu `STAFF_REQUIRE_2FA=1`).

| Vai trò | Quyền |
|---|---|
| `MANAGER` – Quản lý | Theo Bảng 3.40 của khóa luận: danh mục, giá, khuyến mãi, hủy suất, báo cáo, soát vé, mở lại sổ ngày; hoàn tiền, đối soát, phiếu hỗ trợ **chỉ xem**. Việc của Quản trị, Kế toán, CSKH, Bán vé thì Quản lý chỉ làm khi chưa có tài khoản đúng vai trò đang hoạt động (`DELEGATED` trong `lib/staff.js`) |
| `ADMIN` – Quản trị hệ thống | `staff.manage`, `params.manage`, `audit.view`, `system`; không làm nghiệp vụ bán vé / tiền |
| `ACCOUNTANT` – Kế toán | `order.view`, `refund.view`, `refund.pay` (duyệt chi, bảng kê, chốt sổ, hóa đơn), `refund.return`, `report.view`, `shift.view/reconcile` (đối soát ca), `share.view` (chia doanh thu), `catalog.view` (xem danh mục) |
| `CS` – CSKH | `order.view`, `refund.view/decide/send/remind/confirm`, `ticket.view`, `ticket.resolve` (phiếu, khách 360°, đánh giá, thuê rạp), `catalog.view`, `promo.view` (xem danh mục, voucher) |
| `SELLER` – Bán vé | `order.view`, `counter.sell` |
| `USHER` – Soát vé | `order.view`, `ticket.checkin` |
| `COUNTER` – Quầy | Kiêm bán vé và soát vé (tài khoản tạo trước Đợt 12 giữ nguyên vai trò) |

- Tài khoản Quản lý đầu tiên: tạo một lần bằng `ADMIN_KEY` trên `admin.html` (đã tạo trên web thật; `ADMIN_KEY` giờ không còn tác dụng).
- Chế độ bộ nhớ trong tự tạo tài khoản demo `quanly@ / quantri@ / ketoan@ / cskh@ / banve@ / soatve@ / quay@beta.local` (mật khẩu demo trong `lib/staff.js`, hàm `seedDemo`). **Không** tạo trên database thật.

---

## 9. Giá vé, Beta Club, voucher

- **Giá do máy chủ tính** từ `catalog.js` + bảng giá trong database; trình duyệt không sửa được số tiền.
- Giá mặc định ghế: thường 45.000 đ, VIP 50.000 đ, ghế đôi (sweetbox) 100.000 đ.
- Quy tắc giá theo thứ / ngày lễ / khung giờ (`price_rules`, ưu tiên cao áp sau). Mẫu: T2–T5 45k / 50k / 100k; T6–CN 55k / 60k / 120k; ngày lễ 65k / 70k / 140k; suất sớm trước 10:00 40k / 45k / 90k. Mỗi suất có thể đặt **giá riêng**.
- Loại vé theo đối tượng (HSSV / U22, trẻ em, người cao tuổi) giảm thẳng vào giá ghế (không áp ghế đôi). **Đợt 14:** trực tuyến chỉ bán vé HSSV cho tài khoản đã xác minh thẻ tại quầy (`customers.student_card_year`, hiệu lực đến 31/12 năm đó), một vé mỗi suất; loại khác mua tại quầy và nhân viên phải xác nhận đã xem giấy tờ. Suất `no_concession` (chiếu sớm / đặc biệt) không bán vé ưu đãi.
- **Chênh lệch vé ưu đãi:** khách có vé HSSV trực tuyến mà không có thẻ trả phần chênh lệch tại quầy (`orders.surcharge_*`), tính vào ca đã thu; hủy suất thì phần này hoàn tại quầy. Báo cáo doanh thu cộng qua `Flow.withSurcharge`.
- Suất chỉ được mở bán khi mọi loại ghế của phòng có giá từ quy tắc hoặc giá riêng (`CatalogDB.missingPrices`).
- Combo bắp nước (ví dụ Combo Solo 69.000 đ) lưu ở bảng `combos`, Quản lý sửa trong admin; `catalog.js` giữ bản mặc định. Đơn cũ giữ giá lúc mua (`orders.combo_prices`).
- **Beta Club (Đợt 15, Bảng PL1.3 khóa luận):** Thường (3% vé, 10% bắp nước), VIP từ 3 triệu (5% / 15%), VVIP từ 6 triệu (7% / 15%). Chi tiêu = tiền thực trả trong năm dương lịch. Lên hạng ngay, giữ đến hết năm sau; hết hạn mà năm đó không đủ ngưỡng thì xuống một hạng. Hạng **không lưu trong database**: `Points.tierFrom` dựng lại từ các đơn đã xuất vé, nên đơn bị hoàn thì thẻ tự về đúng hạng cũ.
- **Điểm:** 1 điểm = 1 đ (`GIA_TRI_DIEM`), dùng tối đa 50% đơn ở cả hai kênh, hết hạn sau 12 tháng, điểm cũ dùng trước, nhắc trước 30 ngày. Sổ điểm chỉ ghi thêm, có `ref` duy nhất; `Points.replay` chạy lại sổ để biết từng lô còn bao nhiêu. Điểm trả lại giữ hạn cũ nhưng còn ít nhất 30 ngày.
- **Combo sinh nhật:** nhận tại quầy trong tháng sinh nhật, mỗi năm một lần (`customers.birthday_gift_*`), không lập đơn, không tính doanh thu. Khách khai ngày sinh một lần, sau đó chỉ CSKH sửa.
- **Khách tự hủy vé (`lib/customer-cancel.js`):** đơn vé trực tuyến, trước giờ chiếu ít nhất `HAN_HUY_VE_PHUT` (45) phút, chưa soát, chưa nhận combo, chưa thu chênh lệch; 2 / 3 / 4 lần mỗi tháng theo hạng. `orders.customer_cancel_at` là khóa, `cancel_reason = KHACH_HUY` chỉ ghi khi hủy xong, `cancel_deduct` là tiền giữ lại do điểm tích từ đơn đã được dùng (tính là doanh thu trong đối soát). Hoàn tiền đi tiếp như đơn bị rạp hủy suất.
- Voucher: giới hạn tổng lượt, lượt mỗi khách (phải nhập ít nhất một trong hai), thời hạn, điều kiện (đơn tối thiểu, kèm combo, theo thứ, giảm %).
- **Phim ẩn, rạp tạm đóng** thì mọi suất của phim, rạp đó thôi bán ngay ở web và quầy (`CatalogDB.offReason`); vé đã bán vẫn dùng được, muốn hoàn tiền thì dùng "Hủy suất". Suất đã có khách vẫn ngừng bán được nhưng không đổi phòng được.
- Trùng phòng: so theo mã phòng khi cả hai suất đều có, còn lại so theo tên phòng trong cùng rạp (`sameRoom` trong `lib/catalog-admin.js`).

---

## 10. Database

42 bảng, định nghĩa đầy đủ trong `schema.sql`:

| Nhóm | Bảng |
|---|---|
| Đơn & tiền | `orders`, `seat_holds`, `bank_transactions`, `refunds`, `gateway_logs`, `payment_attempts` |
| Khách | `customers`, `customer_bank_accounts`, `password_resets`, `auth_throttle`, `point_ledger`, `movie_reviews`, `favorites`, `movie_watches` |
| Danh mục | `movies`, `cinemas`, `rooms`, `showtimes`, `vouchers`, `ticket_types`, `price_rules`, `holidays`, `posts`, `banners`, `combos`, `distributors`, `distribution_contracts` |
| Vận hành nội bộ | `staff`, `audit_logs`, `support_tickets`, `notifications`, `ticket_checkins`, `day_closings`, `invoice_requests`, `event_requests`, `campaigns`, `shifts`, `ticket_scans` |
| Hệ thống | `error_logs`, `system_state`, `system_params` |

Storage: kho ảnh công khai `media` (poster, banner, ảnh rạp tải lên từ admin; JPG / PNG / WebP ≤ 2,5 MB, kiểm tra "chữ ký" đầu tệp).

**Migration** (chạy trong Supabase → SQL Editor, theo thứ tự; file nào cũng chạy lại an toàn):
1. `2026-11-18_quy-trinh-3-tang.sql` – phiếu hỗ trợ, thông báo, nhật ký cổng
2. `2026-11-19_thanh-vien.sql` – khách hàng
3. `2026-11-20_ke-toan-tra-ve.sql` – nhân viên, nhật ký thao tác
4. `2026-11-21_danh-muc-qr-otp.sql` – phim, rạp, suất, voucher (kèm dữ liệu khởi tạo), soát vé, OTP
5. `2026-11-22_dot-1-gia-ve-tin-tuc.sql` – loại vé, quy tắc giá, ngày lễ, tin tức, tọa độ rạp
6. `2026-11-23_voucher-dieu-kien-phan-hoi-phieu.sql`
7. → 14. `2026-11-24` … `2026-12-01` (Đợt 2 → Đợt 10)
15. `2026-12-23_dot-12-theo-bai-luan.sql` (Đợt 12): 6 bảng mới, cột cho bán tại quầy, hủy suất, hợp đồng. Đã chạy trên web thật 24/12/2026.
16. `2026-12-24_dot-14-theo-khoa-luan-v23.sql` (Đợt 14): cột xác minh HSSV, chênh lệch vé ưu đãi, bảng `show_cancel_calls`. Đã chạy trên web thật 24/12/2026.
17. `2026-12-24_dot-15-thanh-vien-huy-ve.sql` (Đợt 15): cột hủy vé, combo sinh nhật, lý do hoàn `KHACH_HUY`; giữ `GIA_TRI_DIEM` = 1000 cho tới file 18. Đã chạy trên web thật 24/12/2026.
18. `2026-12-25_dot-15b-doi-gia-tri-diem.sql`: đổi 1 điểm về 1 đ và nhân số dư cũ. Đã chạy trên web thật 24/12/2026. Với database khác: chạy SAU khi web đã có code Đợt 15, không chạy trước.
19. `2026-12-25_dot-16-tai-khoan-nhan-hoan.sql` (Đợt 16): bảng `customer_bank_accounts`. Đã chạy trên web thật 24/12/2026. Chưa có bảng thì hoàn tiền vẫn chạy như cũ, chỉ mục "Tài khoản nhận hoàn tiền" báo lỗi.
20. `2026-12-25_dot-17-phim-va-bap-nuoc-moi.sql` (Đợt 17): chỉ thêm dữ liệu, không đổi cấu trúc: 15 phim (8 đang chiếu, 7 sắp chiếu), suất chiếu 26/12 đến 07/01 ở Phòng 07 đến 10, 10 món bắp nước. Chạy SAU khi web đã có ảnh `images/posters/`, `images/combos/`. Chạy lại không bị trùng.

- `migrations/GOP-dot-2-den-dot-10.sql`: gộp sẵn 7 → 14, không có lệnh xóa, cuối file in bảng **"Đã có"** để tự kiểm tra.
- `migrations/DU-LIEU-lich-chieu-va-dia-chi-rap.sql`: dữ liệu mẫu – địa chỉ 9 rạp + lịch 14 ngày cho rạp chưa có suất (chạy lại an toàn).
- Database mới: chạy `schema.sql`. Sau khi sửa `schema.sql` phải chạy `node tools/gen-schema-columns.js` (kiểm thử báo lỗi nếu quên).
- Web thật hiện có **42 bảng / 513 cột** (kiểm tra bằng `/api/health?schema=1`).

---

## 11. Biến môi trường (Vercel → Settings → Environment Variables)

Chỉ ghi tên. Giá trị nằm trên Vercel, **không bao giờ** đưa vào mã nguồn hay tài liệu.

| Biến | Bắt buộc | Ghi chú |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | ✔ | Khóa secret / service_role, chỉ dùng phía máy chủ (khóa publishable / anon bị từ chối) |
| `AUTH_SECRET` | ✔ | ≥ 32 ký tự ngẫu nhiên; ký phiên đăng nhập và chữ ký vé |
| `SEPAY_WEBHOOK_KEY` | ✔ | Trùng API Key trong cấu hình webhook SePay |
| `SEPAY_API_KEY` | ✔ | Token API SePay (đường dự phòng + chẩn đoán) |
| `SEPAY_ACCOUNT_NUMBER` | nên đặt | Tài khoản nhận tiền (MSB, tài khoản ảo); chẩn đoán dùng để đối chiếu với giao dịch thật |
| `SEPAY_BANK_CODE` | tùy chọn | Tên ngân hàng, chỉ hiện trong chẩn đoán |
| `CRON_SECRET` | ✔ | Bảo vệ `/api/cron` |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | tùy chọn | Ô "Tôi không phải robot" (Cloudflare Turnstile) cho form Hỗ trợ / Thuê rạp / Đăng ký / Quên mật khẩu; trống = tắt |
| `SITE_URL` | không cần trên Vercel | Trên Vercel link trong email / IPN tự theo tên miền production (`lib/site-url.js`); chỉ dùng khi chạy ngoài Vercel |
| `ADMIN_KEY` | một lần | Tạo Quản lý đầu tiên; đã dùng xong, có thể xóa |
| `RESEND_API_KEY`, `MAIL_FROM` | tùy chọn | Gửi email thật |
| `STAFF_REQUIRE_2FA`, `ALERT_EMAILS` | tùy chọn | Bắt buộc 2 lớp cho nhân viên; email nhận cảnh báo |
| `AUTO_SCHEDULE_DAYS` | tùy chọn | Số ngày lịch chiếu cron giữ sẵn (mặc định 14, `0` = tắt) |
| `MIN_REVIEWS_SHOW`, `INVOICE_REQUEST_HOURS`, `MEDIA_BUCKET` | tùy chọn | Ngưỡng hiện ★ (3); hạn yêu cầu hóa đơn (24 giờ); tên kho ảnh (`media`) |
| `EINVOICE_PROVIDER` | tùy chọn | Nhà cung cấp hóa đơn điện tử (mặc định: Kế toán xuất CSV và nhập số hóa đơn tay) |
| `VNPAY_*`, `MOMO_*`, `ZALOPAY_*` | tùy chọn | Bật cổng ví / thẻ (cần hợp đồng merchant; chưa có) |
| `ALLOW_SANDBOX` | **không** đặt trên production | Mở sandbox thanh toán |
| `DB_MODE`, `REQUIRE_DB`, `PORT` | chạy ở máy | `DB_MODE=mock` = bộ nhớ trong |

---

## 12. Chạy ở máy và kiểm thử

```powershell
# Bản thử (bộ nhớ trong, có sẵn phim / rạp / lịch 14 ngày / 4 nhân viên demo, có bảng Sandbox)
$env:DB_MODE="mock"; $env:PORT="3000"; npm start      # mở http://localhost:3000
```

| Lệnh | Kiểm tra |
|---|---|
| `npm test` | 101 kiểm thử nghiệp vụ (3 tầng, phân quyền, giá, ghế, Beta Club, cổng ví, Supabase giả 1.000 dòng…) |
| `npm run test:e2e` | 15 bước trên trình duyệt thật: đăng ký → phim → ghế → combo → VietQR (sandbox) → vé mã vạch → quầy soát → điện thoại / mua vé nhanh / admin. `E2E_SHOTS=<thư mục>` để chụp màn hình |
| `npm run test:pages` | 33 trang × 2 cỡ màn hình: lỗi JS, tràn ngang, CSP; quét mã nguồn trang khách tìm màu, cỡ chữ, bo góc viết thẳng và chữ kỹ thuật còn hiện cho khách. `PAGE_LANG=en` cho tiếng Anh; `PAGE_BASE=https://…` chạy thẳng trên web thật (chỉ xem) |
| `npm run test:a11y -- --all` | Trợ năng (axe-core): 41 màn hình, gồm hoàn tiền, hóa đơn và 8 mục quản trị, ở cỡ máy tính và điện thoại; `A11Y_ONLY=home,admin` để chạy riêng vài trang |
| `node tools/i18n-extract.js <url> en` | Liệt kê câu chưa dịch (chỉ chạy ở máy) |
| `npm run backup` | Sao lưu dữ liệu |

---

## 13. Triển khai và vận hành

- **Quy trình:** sửa trên nhánh làm việc → `npm test` (+ e2e / pages khi đụng giao diện) → commit → `git fetch` + kiểm tra `origin/main` là tổ tiên → **đẩy thẳng** lên `feat/dot-1-nang-cap`, `feat/quy-trinh-doi-soat-3-tang` và `main` (không dùng pull request) → Vercel tự deploy (~30–60 giây).
- **Sau mỗi lần đẩy `main`:** kiểm tra web thật ngay; lỗi thì sửa và đẩy lại.
- **Đợt có migration:** chờ người dùng chạy migration trên Supabase rồi mới đẩy `main` (trừ bản sửa lỗi deploy).
- **Kiểm tra nhanh web thật:**
  - `/api/health` → `"mode":"live"`
  - `/api/health?schema=1` → `schema.ok` và `payments.ok` đều `true`
  - `/api/admin?action=status` → `live_db: true`, `needs_bootstrap: false`
- **Cron hằng ngày (08:00 VN):** đối soát Tầng 2 / 3, thư nhắc, Beta Club, **tự gia hạn lịch chiếu**, kiểm tra hồ sơ hoàn thủ công quá 24 giờ.
- **Admin → IT / Dev:** tình trạng hệ thống, lần chạy cron / webhook gần nhất, log lỗi; cảnh báo email khi lỗi dồn dập hoặc webhook bị từ chối liên tục.
- Hiệu năng đo trên web thật (sau khi chuyển hàm về `sin1`): lịch 7 ngày ~0,8 s, trang Giá vé ~2 s, trang chủ ~1,8 s (desktop).

---

## 14. Lịch sử phát triển

| Giai đoạn | Nội dung |
|---|---|
| Prototype | Giao diện mô phỏng, trang hoàn tiền, đơn hủy / hoàn |
| Giai đoạn 1–6 | Quy trình 3 tầng thật; đăng nhập thành viên; giá / combo / voucher dùng chung, máy chủ tự tính tiền; hóa đơn, vé, chatbot dùng dữ liệu thật; email Resend, phiếu hỗ trợ; nhân viên + phân quyền + nhật ký; danh mục trong database, soát vé, OTP, tổng quan doanh thu |
| Đợt 1 | Loại vé theo đối tượng, giá theo ngày / khung giờ, tin tức & ưu đãi, gom API thành 1 function, icon SVG thay emoji |
| Đợt 2 | Beta Club, đánh giá phim, PWA, mua bắp nước riêng, thư nhắc |
| Đợt 3 | Phòng chiếu có sơ đồ ghế, thuê rạp / vé nhóm, báo cáo Quản lý, nhắc mở bán, SEO |
| Đợt 4 | Khung cổng VNPay / MoMo / ZaloPay, hóa đơn điện tử, song ngữ |
| Đợt 5 | Vận hành & an toàn (log lỗi, cảnh báo, health, sao lưu, chặn spam), `/phim/<mã>`, phim yêu thích |
| Đợt 6 | Dữ liệu cá nhân (đồng ý điều khoản, tải / xóa dữ liệu), 2FA nhân viên, sao chép lịch, email ưu đãi, kiểm thử e2e |
| Đợt 7 | Nâng cấp công cụ Kế toán (bảng kê, chốt sổ), CSKH (nhận phiếu, khách 360°), Quầy |
| Đợt 8 + 9 | Giao diện điện thoại (menu ☰), tìm phim / rạp không dấu, mua vé nhanh 4 bước, trang Rạp, xếp hạng bán chạy, điểm ★ |
| Đợt 10 | Chốt an toàn database, banner & tải ảnh trong admin, thẻ phim theo admin, sửa lỗi giao diện; nối Supabase thật, file migration gộp, tự kiểm tra database, chuyển hàm về Singapore, tạo suất hàng loạt nhanh, đọc Supabase quá 1.000 dòng, lịch mẫu + cron tự gia hạn, chẩn đoán SePay, đường dự phòng SePay không lọc tài khoản |
| Đợt 11 (đầu) | Vé dùng **mã vạch Code 128** thay QR; dải chọn ngày đặt vé gọn 7 ngày |
| Đợt 11 (admin) | Làm lại giao diện `admin.html` sau khi khảo sát các trang quản trị cùng loại: menu trái theo nhóm (điện thoại: menu trượt), đường dẫn chia sẻ được `admin.html#ketoan`, `#danhmuc/lich-chieu`; hộp thoại + thông báo trong trang thay `alert/confirm/prompt`; ngăn kéo chi tiết có "Quay lại". Quầy: 5 trạng thái, chặn vé rạp khác, chế độ quầy. Tổng quan: ô "việc cần xử lý", chọn nhanh kỳ, so với kỳ trước, doanh thu thuần chỉ trừ tiền hoàn do hủy / sự cố. Kế toán: nhắc nguyên tắc 2 người, giữ mã GD đang gõ, gom ngày không phát sinh. Danh mục chia 6 mục con + thanh "Đang sửa". IT: đèn trạng thái từ `/api/health`. Nhân sự: cột bảo mật 2 lớp, lọc nhật ký |
| Đợt 12 (theo khóa luận) | Bổ sung các màn hình mà Bảng 3.42 (mục 3.4.3) ghi "Một phần" / "Chưa có": bán vé tại quầy theo ca, giao combo, đối soát ca, hủy suất và hoàn tiền, nhà phát hành và chia doanh thu, combo và tham số trong admin, tách vai trò Quản trị / Bán vé / Soát vé, kiểm tra độ tuổi và nhật ký quét vé. Đổi theo khóa luận: cửa soát vé mở trước 30 phút (trước là 2 giờ), Final Check 2 phút/lần (trước là 3), lịch phòng tính thêm 10 phút quảng cáo |
| Đợt 13 (khóa luận v23, ĐX-07, 12, 13, 14) | Bỏ cấp vé bù, tiền về muộn hoàn ngay; đơn quá 24 giờ thành `FAILED` và báo khách; đối soát 2 phút/lần trong 30 phút đầu; tổng kết ngày và xử lý ngoại lệ cho Kế toán; không bán trùng ghế khi đơn được xử lý trễ. Không đổi cấu trúc database |
| Đợt 14 (khóa luận v23, ĐX-02, 03, 04, 08, 09, 15, 20) | Xác minh thẻ HSSV tại quầy; quầy xác nhận giấy tờ và lưu số điện thoại; soát vé nhắc thẻ và combo chưa nhận, thu chênh lệch vào ca; CSKH gọi báo khách khi hủy suất và ghi nhật ký; chặn mở bán suất thiếu giá; cảnh báo độ tuổi ở trang chọn ghế |
| Đợt 15 (khóa luận v23, ĐX-10, 16, 17, 18, 19, 21) | Ba hạng thẻ xét theo năm, tỷ lệ tích điểm mới, 1 điểm = 1 đ, combo sinh nhật tại quầy; khách tự hủy vé trực tuyến, trả và thu hồi điểm, trừ phần điểm thiếu vào tiền hoàn |
| Đợt A giao diện (24/12/2026) | Trang khách dùng chung một bộ biến màu, 7 cỡ chữ, 3 mức bo góc và một kiểu nút, nhãn tuổi, thẻ, ô nhập, thanh bước (trước đó trang đặt vé, chọn ghế, thanh toán có bộ màu đỏ riêng); từ trang combo tới trang vé, đầu trang hiện đúng rạp của đơn; câu chữ dễ hiểu ở trang xác minh và lịch sử đơn; bỏ dấu Bộ Công Thương vì web là đồ án. Không đổi database và nghiệp vụ |
| Đợt B giao diện (24/12/2026) | Luồng đặt vé trên điện thoại: bảy trang từ chọn suất đến vé dùng chung đầu trang rút gọn, thanh 4 bước Suất / Ghế / Bắp nước / Thanh toán (bấm bước đã xong để quay lại, không mất lựa chọn) và nút đi tiếp luôn ở đáy màn hình; sơ đồ ghế nền tối, ghế đã bán có dấu ×, phóng to 44 px; combo chỉ chọn ở một trang; VietQR lưu được mã, sao chép bằng nút 44 px; vé để mã vạch lên đầu, bỏ dữ liệu mẫu trong HTML. Không đổi database và nghiệp vụ |
| Đợt C giao diện (24/12/2026) | Trang chủ mở đầu bằng phim nổi bật có giờ chiếu gần nhất (vào sơ đồ ghế sau 1 lần bấm); hàng nút thể loại dài bị cắt trên điện thoại đổi thành một nút mở bảng chọn; trang phim nền poster, trailer lấy từ dữ liệu phim (`js/trailer.js`); lịch chiếu và trang rạp gọn; mỗi món bắp nước một hình riêng |
| Đợt D giao diện (24/12/2026) | Tài khoản, theo dõi đơn, hóa đơn, hỗ trợ, BetaBot, giá vé, tin tức, thuê rạp, chính sách dùng chung một khung; điện thoại có thanh điều hướng 5 mục ở đáy, bảng xếp thành thẻ. Sửa: đơn chờ thanh toán từng bị tính là đã hủy; hóa đơn từng hiện tiến trình hoàn tiền viết sẵn; mua vé nhanh có thể vào nhầm suất khi vừa đổi rạp; mạng chập chờn bị báo nhầm là suất ngừng bán |
| Đợt E giao diện (25/12/2026) | Trang khách, theo nghiên cứu đặt vé của Baymard và bốn bộ quy tắc giao diện (Vercel Web Interface Guidelines, Impeccable, Refactoring UI, Emil Kowalski). Thẻ phim ở trang chủ có ba giờ chiếu gần nhất của rạp đang chọn, chạm là tới sơ đồ ghế; nhắc vé sắp xem và đơn chờ thanh toán; chọn số ghế rồi bấm một ghế là đủ dãy liền nhau, có góc nhìn mô phỏng từ ghế; lịch chiếu lọc theo buổi, giá ghi trên ô suất khi khác nhau; trang rạp gom tỉnh một rạp và ghi số suất còn lại hôm nay; khung chờ thay chữ "Đang tải", chuyển trang mượt |
| Đợt F giao diện (25/12/2026) | Soát lại 31 trang khách. Ba trang về tiền làm lại: `underpay.html`, `overpay.html` theo khung luồng đặt vé (`body.flow`, `.pay-frame`), `refund.html` theo khung `.page`. Bỏ số mẫu viết sẵn trong HTML (đã nhận 100.000 đ, combo 89.000 đ, "Phòng 01"), biểu mẫu nhận tiền không chọn sẵn ngân hàng và ô xác nhận. Bước chọn suất dùng chung dải ngày và ô suất với Lịch chiếu, có giá từng suất. Thẻ phim ghi hai thể loại đầu; rạp chưa có suất thì nút là "Chọn rạp khác" |
| Đợt 17 (25/12/2026) | Thêm phim và bắp nước. Phim nằm trong bảng `movies` (không đưa vào `catalog.js`), thông tin theo Moveek và MoMo. Phim "Sắp chiếu" tới ngày khởi chiếu tự thành "Đang chiếu" nếu đã có nhãn tuổi (`statusOf()` trong `lib/catalog-db.js`). Danh sách phim: mới khởi chiếu lên đầu, phim sắp chiếu xếp theo ngày gần nhất. Giá món lẻ theo mức Beta Cinemas niêm yết; combo mới đặt cho khớp thang giá sẵn có, Quản lý sửa ở admin. Ảnh 15 món (`images/combos/*.webp`, 960×720) ghép từ ảnh chụp trên Unsplash (popcorn CkgqmxCRh5g, chai nước, gói snack) và Pexels (7234380 ly nước, 24738516 xúc xích), giấy phép miễn phí, đổi màu theo Beta; không phải ảnh món thật của rạp, Quản lý thay ở admin |
| Đợt 18 (26/12/2026) | BetaBot thành agent điều khiển web: 29 công cụ, bộ não có sẵn và bộ não Claude, thẻ xác nhận, làm tiếp khi chuyển trang (mục 17) |
| Đợt 19 (26/12/2026) | BetaBot nghe giọng nói tiếng Việt và đọc câu trả lời, rảnh tay như trợ lý giọng nói (mục 17) |
| Đợt 22 (27/12/2026) | BetaBot tự lập kế hoạch nhiều bước không cần AI: so sánh, ngân sách, đổi vé, nhiều việc một câu (mục 17) |
| Kiểm tra web (27/12/2026) | Hàm máy chủ chuyển từ Singapore về Tokyo cho cùng nơi với database; phim, rạp, lịch chiếu được CDN giữ 15 đến 30 giây; `Pay.catalog('showtimes')` xin bản gọn (`compact=1`, mỗi phim gửi một lần) rồi tự ghép lại, không gửi phiên đăng nhập, hai nơi hỏi cùng lúc thì chung một lượt tải. Quên mật khẩu báo rõ khi web chưa nối dịch vụ gửi thư (`RESEND_API_KEY`, `MAIL_FROM`) |
| Kiểm tra lần 2 (28/12/2026) | Kiểm tra lại toàn web sau PR 18 và PR 19. Sửa BetaBot: câu đổi ý giữa chừng lấy phần nói sau, 12h đêm không hiểu thành 12h trưa, báo ngày không có thật, đơn đã chuyển tiền mà vẫn chờ, thời gian hoàn tiền khi chưa có đơn, phim rạp không có (mục 17; câu thử ở `tools/betabot-talk.js`). Sửa bài thử "Mua vé nhanh" trong `tools/e2e-test.js` hay hỏng lúc gần nửa đêm vì chọn trúng rạp không chiếu phim cần thử |
| Đợt 23 (28/12/2026) | Luyện lại giọng nói BetaBot: tên phim, tên rạp nghe nhầm vần, ngừng giữa câu, hỏi lại khi nghe không rõ, đọc danh sách ngắn (mục 17) |

---

## 15. Tình trạng hiện tại và việc còn lại

**Đã chạy trên web thật:** đặt vé, thanh toán SePay tiền thật (webhook `MATCHED`), vé mã vạch, quầy soát, lịch 14 ngày 9 rạp (2.151 suất), địa chỉ rạp, tài khoản Quản lý. 33 trang × 2 cỡ màn hình không lỗi.

**Việc dọn dẹp nhỏ (chưa làm):**
- Xóa / ngắt project Vercel cũ `ptnvnhom3.vercel.app`.
- Đổi khóa Supabase secret (đã từng lộ trong chat) và cập nhật Vercel.
- Xóa `ADMIN_KEY` (không gấp).
- Rạp chưa có hotline, ảnh, tiện ích; chưa có phòng chiếu riêng; chưa có banner riêng (đang dùng ảnh mặc định).

**Giới hạn đã biết:**
- Hoàn tiền là mô phỏng (Kế toán chuyển tay).
- VNPay / MoMo / ZaloPay chỉ là khung, chưa có khóa merchant.
- Email chỉ gửi thật khi có `RESEND_API_KEY`.
- Số tài khoản QR ghi cứng trong 2 trang (đổi tài khoản phải sửa code).
- Thông tin phim trong mỗi suất chiếu được trả kèm đầy đủ (payload lớn khi lấy lịch nhiều rạp – trang Giá vé đã chuyển sang `price_summary`).

**Kế hoạch tiếp (theo định vị "rẻ nhất, nhanh nhất, không mất tiền oan"):**
- **Đợt 11 – rẻ & nhanh:** đặt vé không cần tài khoản, ưu đãi chỉ có trên web, đặt lại 1 chạm, đo phễu chuyển đổi. Chờ chốt 3 chính sách: (1) có cho đặt không cần tài khoản? (2) mức ưu đãi riêng web? (3) đã có từ Đợt 15: hủy vé hoàn tiền trước giờ chiếu 45 phút.
- **An tâm (trước ghi là Đợt 16):** hiện cam kết hoàn tiền, nút chat Zalo, trang theo dõi hoàn tiền rõ hơn, bật ví khi có hợp đồng.
- **Nội dung (trước ghi là Đợt 17):** Góc điện ảnh (bài bình luận phim), popup khuyến mãi, SEO, dịch nốt tiếng Anh.

**So với đối thủ (khảo sát 21/11/2026 – Beta, CGV, Galaxy, Lotte, CineStar, BHD):** mình hơn ở đối soát / hoàn tiền tự động, giờ kết thúc + ghế trống trên suất, chọn giúp ghế, vé offline, song ngữ, công cụ nội bộ, tốc độ (trang chủ ~1,8 s so với Beta 6,0 s, CGV 4,0 s, Galaxy 3,8 s). Còn thiếu: Góc điện ảnh, chat Zalo / Messenger, eGift, ví điện tử.

---

## 16. Quy ước làm việc

- Trả lời và viết giao diện **bằng tiếng Việt**; chữ trên web viết cho khách hiểu (tránh thuật ngữ kỹ thuật).
- **Đẩy thẳng lên GitHub, không dùng pull request.** Người dùng tự quản lý Vercel; máy làm việc không có `gh`.
- Sau khi đẩy `main` phải kiểm tra web thật ngay; hỏng thì chẩn đoán, sửa, đẩy lại.
- Trên web thật chỉ dùng GET để kiểm tra; **không** tạo đơn, không đăng nhập bằng mật khẩu thay người dùng.
- Không bao giờ đưa khóa bí mật vào mã nguồn, commit hay tài liệu.
- Commit message tiếng Việt, mô tả lý do; kết thúc bằng dòng `Co-Authored-By` theo quy ước của trợ lý.
- **Không viết script / sự kiện thẳng trong HTML** (CSP chặn): mã trang để ở `js/<trang>.js` (script thường, đúng thứ tự như cũ); nút gọi hàm bằng `data-on-click="tenHam('a', this)"` (cả `data-on-change` / `-input` / `-submit` / `-keydown`), ảnh lỗi dùng `data-fallback="images/x.png"` (hoặc `hide` / `none` / `badge`). Giá trị `data-on-*` chỉ là lời gọi hàm (không gán biến, không `if`) – cần phức tạp hơn thì viết một hàm có tên. Hàm khai báo bằng `const`/`let` phải gán thêm lên `window`. `npm run test:pages` quét mã nguồn và báo mọi vi phạm.
- **Giao diện trang khách lấy màu, cỡ chữ, bo góc từ biến trong `css/prototype-theme.css`** (`--beta-*`, `--slate-*`, `--color-*`, `--fs-*`, `--radius-*`), không viết `#mã-màu` hay `px` cỡ chữ vào trang. Thành phần dùng chung: nút `.btn` + `-primary` (cam, một nút chính mỗi màn hình) / `-secondary` / `-outline` / `-on-dark` / `-danger`, cỡ `-lg` / `-sm`; thẻ `.card`; ô nhập `.form-input`; nút số lượng `.qty-btn`; nhãn tuổi luôn gọi `Pay.ageBadge()` / `Pay.setAge()`. `npm run test:pages` báo lỗi khi vi phạm. `admin.html` có bộ biến riêng; `404.html`, `offline.html` tự chứa CSS.
- **Trang trong luồng đặt vé** (`booking`, `seats`, `combo`, `checkout`, `gateway`, `verify`, `ticket`) dùng `<body class="flow">` (nền xanh nhạt, khối trắng không viền; riêng trang vé nền xanh Beta); đầu trang `.flow-head` viết sẵn trong HTML và điền bằng `Pay.flowHead({ title, sub, age, back, steps })`; liên kết giữa các bước lấy từ `Pay.flowUrls(suất, { seats, types, combos })` để không mất lựa chọn; hai cột `.flow-cols` (điện thoại: `.flow-pay` bám đáy), thanh đáy `.flow-foot`, hai thẻ `.pay-frame`; màu ghế `--seat-*`; nút sao chép gọi `Pay.copy(nút, chữ)`. Ảnh vẽ bằng canvas (Lưu ảnh vé) không đọc được `var(--…)`, phải ghi mã màu.
- **Trang nội dung** (tài khoản, đơn hàng, giá vé, tin tức, hỗ trợ, thuê rạp, chính sách) dùng khung `.page` + `.page-title` + `.page-lead` + `.panel`; bộ lọc `.chip-row` / `.chip` với `aria-pressed`; ô nhập `.form-group` + `.form-label` + `.form-input`. Bảng dài dùng `<table class="rtable">`, mỗi `td` có `data-label` (điện thoại xếp thành thẻ; `td.wide` / `.half` / `.num` chỉnh bề rộng). Thẻ dựng bằng hàm chung trong `pay-client.js`: `Pay.movieCard`, `Pay.postCard`, `Pay.slot`, `Pay.dayStrip`, `Pay.comboCard`.
- **Thanh đáy trên điện thoại và chân trang gấp** do `site-chrome.js` dựng (`tabBar()`, `footerFold()`), trang trong luồng đặt vé không có. Nút mở trailer: thêm `data-trailer="<link>"` và `data-title`. Trang đặt vé lấy suất bằng `Pay.requireShowtime(id)` (tự báo suất ngừng bán hoặc mời tải lại khi mất mạng).
- **Phong cách từ 25/12/2026 ("mặt tiền rạp"):** mảng xanh Beta phẳng ở đầu mọi trang (`.page-title` + `.page-lead` tự tràn hết chiều ngang; cần chứa thêm nút hay ảnh thì bọc `.page-band`; đường quay lại là `.crumb`), nội dung trên nền trắng ngăn bằng đường kẻ (`.panel`), không bọc thẻ quanh từng mục. Cả web chỉ dùng một font Be Vietnam Pro (lha yêu cầu 25/12/2026, bỏ Phudu và chữ đơn cách); `--font-display` và class `.display` dành cho chữ lớn (tên trang, tên mục, tên phim, giờ chiếu, giá tiền). Font này rộng hơn Phudu và không có chữ số đều nhau (`tabular-nums` không có tác dụng), nên ô giờ, ô ngày, đồng hồ đếm ngược phải chừa bề ngang; chữ lớn xuống dòng thì giãn dòng từ 1.2 để dấu chồng không chạm dòng trên. Suất chiếu là cuống vé `.slot`. Cam chỉ cho nút chính và thứ khách đang chọn. Góc bo 4 hoặc 6 px, không dùng viên tròn, không đổ bóng, không gradient. Trang mới nạp font bằng thẻ `<link>` Google Fonts giống `home.html`.
- **Bo mềm (25/12/2026, lha yêu cầu "nhìn cứ vuông vuông", thay quy ước góc 4 đến 6 px và đường kẻ ngăn ở dòng trên):** góc dùng `--radius-xs` 8, `--radius-sm` 12, `--radius-md` 20, `--radius-lg` 32 (24 trên điện thoại); nút, nhãn lọc và các bước đặt vé là viên tròn (`--radius-full`). Nội dung trên trang trắng nằm trong thẻ nền nhạt không viền: `.panel` hoặc `.tile` (nền `--tile`), không ngăn bằng đường kẻ. Không đổ bóng, trừ kính lỏng và thanh bám đáy. Poster ở danh sách để lớn: Lịch chiếu 216 px, trang Rạp 132 px, bước chọn suất 240 px. Bước chọn suất có khung giới thiệu phim (nền là poster làm mờ), mỗi ngày ghi số suất, ô suất ở mọi trang chỉ có giờ và số ghế trống, không ghi giá hay giờ kết thúc (`Pay.slots(list)`; lớp `stack` xếp giờ trên ghế dưới, `m-stack` ba ô một hàng trên điện thoại; giờ kết thúc, phòng, giá nằm ở chú thích khi rê chuột); bấm ô suất là sang thẳng bước Ghế, giá từng loại ghế xem ở đó. Bước này không có thẻ Tóm tắt (lha: phần đó thừa, 25/12/2026), đừng thêm lại. Trang ít nội dung thì thêm hàng phim đang chiếu bằng `Pay.filmStrip()`. Trang chủ hiện 8 phim trong lịch hôm nay và hai hàng phim, còn lại sau nút "Xem cả N phim". Phim, rạp không tồn tại dùng `Pay.emptyPage()`; trang mở thiếu mã đơn dùng `Pay.missingOrder()`. Không hiện dữ liệu mẫu cho khách. Bước chọn suất mở sẵn rạp đang chọn ở đầu trang (`BETA_CINEMA`).
- **Thang cỡ chữ và thành phần dùng chung (cân đối lại 25/12/2026):** tên trang `--fs-3xl` (44), tên mục ở trang chủ và trang phim `--fs-2xl` (32), tên mục ở trang khác `--fs-xl` (24), tên từng món (phim, rạp, đơn) `--fs-lg` (20) hoặc `--fs-md` (16), chữ đọc 16 hoặc 14, chú thích 12. Chữ đậm nhất là 700, không dùng 800. Mọi `<select>` ở trang khách lấy chung một kiểu trong `prototype-theme.css`: danh sách mở ra chữ 14, hàng cao 40, có dấu chọn (`appearance: base-select`, Chrome và Edge từ bản 135; trình duyệt khác và điện thoại dùng danh sách của máy); không đặt lại `background` hay `height` cho ô chọn ở từng trang. Phần bấm để mở thêm dùng `<details class="fold">` (thêm `big` khi tiêu đề là tên mục). Tên phim đi qua `titleOf()` trong `catalog.js`: admin gõ chữ hoa thì web vẫn hiện "Khóa Chặt Cửa Nào Suzume". Chân trang là một khối HTML giống hệt nhau ở mọi trang khách: sửa thì sửa đủ các trang.
- **Slide banner ở đầu trang chủ** (`setupSlides()`, `applyBanners()` trong `js/home.js`): khổ 1702 x 621, rộng hết màn hình, tự chuyển sau 4 giây. Quản lý đặt ở admin > Danh mục > Banner; chưa đặt thì dùng hai ảnh viết sẵn trong `home.html`.
- **Góc nhìn từ ghế** (`roomSpace()`, `drawView()`, `openView3D()` trong `js/seats.js`): phòng chiếu dựng từ sơ đồ ghế, dùng chung cho hình nhỏ và bản 3D. Hình nhỏ: `sketch()` vẽ SVG hiện ngay, rồi `seatShot3D()` chụp một ảnh tĩnh từ đúng phòng 3D phủ lên; máy không có WebGL hoặc bật tiết kiệm dữ liệu thì giữ SVG. Chưa chọn ghế (máy tính) thì hiện ảnh mẫu từ ghế giữa phòng. Bản 3D (`js/seat-3d.js`, WebGL thuần, không thư viện) tải lúc máy rảnh khi cần hình nhỏ, chỉ vẽ khi góc nhìn đổi, phòng dựng một lần cho mỗi suất. Chú giải loại ghế và trạng thái nằm ngay dưới sơ đồ (lha yêu cầu 26/12/2026). Trong phòng 3D: bấm ghế khác (hoặc sơ đồ nhỏ, hoặc Shift + mũi tên) để ngồi thử, "Chọn ghế này" gọi `pick()` đi đúng đường bấm ghế trên sơ đồ, "Xem cả phòng" nhìn từ ngoài và bỏ mảng tường che mắt, "Bật đèn" đổi ánh sáng phòng. Mỗi loại ghế có một mẫu, vẽ lại ở từng vị trí. Kích thước là mô phỏng, không phải số đo thật; chữ "chính giữa" chỉ dùng cho ghế sát trục giữa phòng.
- **Trang trả tiền** (`checkout.html`, `gateway.html`, `body.flow.cine`): nền là poster làm mờ (`Pay.backdrop()`), tấm vé `.bill` có đường xé, các dòng tiền `Pay.orderLines()`. Trang Thanh toán xếp vé, mã giảm giá, cách trả tiền bên trái, cột bắp nước dọc bên phải gợi ý bốn món theo số người (điện thoại hiện hai), thanh trả tiền luôn thấy ở đáy (`pickMore()` trong `js/checkout.js`), thêm món thì địa chỉ trang đổi theo. Trang VietQR có thanh thời gian giữ ghế (`showClock()`). Mã QR luôn nằm trên nền trắng.
- **Số tiền cỡ lớn** dùng `Pay.setPrice()` hoặc `Pay.priceHtml()`: chữ "đ" nhỏ hơn con số.
- **Tấm kính lỏng ở trang phim** (`.glass` trong `movie-detail.html`, `liquidGlass()` trong `js/movie-detail.js`): nền là poster của phim làm mờ. Nửa trên là poster, thông tin phim và các nút; nửa dưới là lịch chiếu cỡ lớn: máy tính xếp ngày thành hàng 7 ô (mỗi hàng một tuần), điện thoại vuốt ngang, rồi các suất của ngày đó. Giới thiệu, đạo diễn, diễn viên mặc định nằm ở `catalog.js`, admin nhập thì dùng nội dung admin. Chrome và Edge bẻ cong nền ở mép kính bằng bộ lọc SVG; Safari, Firefox chỉ làm mờ. Kính chỉ dùng ở đây (ngoại lệ của quy ước bo góc `--radius-glass` và không đổ bóng). Đổi độ sáng, độ tối của kính thì đo lại tương phản chữ trắng với mọi poster, tối thiểu 4,5:1.
- **Lịch hôm nay ở trang chủ** (`timeline()` trong `js/home.js`): máy tính xếp phim theo hàng, giờ theo cột; điện thoại xếp theo giờ. Trang chủ chỉ có một ô chọn rạp, ở đầu trang (lha yêu cầu 25/12/2026): `site-chrome.js` gọi `BetaPickCinema()` của `js/home.js`, lịch và khung Mua vé nhanh đổi theo tại chỗ (`setCinema()`), không thêm ô chọn rạp thứ hai. Trang không khai báo `BetaPickCinema` thì chọn rạp là sang lịch chiếu.
- **Dùng chung từ Đợt E:** danh sách ô suất gọi `Pay.slots(list)` (không map `Pay.slot`); khung chờ `Pay.skel('slots'|'posts'|'cards'|'lines', số ô, câu đọc)`; đếm giờ `Pay.untilText(show_at)`; buổi chiếu `Pay.partOfDay(giờ)`. Mỗi màn hình một nút cam đặc, trên thẻ lặp lại dùng nút viền. Hiệu ứng chỉ chạy dưới 0,2 giây, đặt trong `prefers-reduced-motion: no-preference`, không dùng `transition: all`. Góc nhìn từ ghế là hình mô phỏng, phải ghi rõ như vậy.
- **Dùng chung từ Đợt F:** trang mở từ một đơn gọi `Pay.openOrder(mã, hàm vẽ, ms)` (tự báo khi thiếu mã hoặc không mở được đơn); thẻ tóm tắt đơn `Pay.orderCard(thẻ, đơn)`; ô suất dạng nút chọn `Pay.slots(list, true)`. Không viết số tiền, ghế, phòng mẫu vào HTML: chưa có dữ liệu thì để "—".
- Chữ mới trên trang khách phải có bản tiếng Anh trong `i18n/en.json` (`strings`, hoặc `patterns` khi câu có số).
- Mỗi tính năng có kiểm thử trong `tools/smoke-test.js` (và e2e khi đụng luồng giao diện); chạy `npm test` trước khi đẩy.

## 17. BetaBot (agent)

Khách nhắn một câu, BetaBot tự tìm suất, chọn ghế, mở trang, điền ô, đặt đơn, hủy vé ngay trên trang đang mở, bằng phiên đăng nhập của chính khách và đúng các API mà nút trên web dùng.

| Tệp | Việc |
|---|---|
| `js/betabot-boot.js` | Nút nổi ở mọi trang khách (`site-chrome.js` nạp; `gateway.html`, `betabot.html` nạp thẳng). Phần còn lại chỉ tải khi khách bấm hoặc đang có việc dở |
| `js/betabot-agent.js`, `css/betabot.css` | Khung chat và vòng lặp: bộ não chọn công cụ, trang chạy, trả kết quả, lặp lại (tối đa 14 bước một câu). Trạng thái ở `sessionStorage` `BETABOT_V2` |
| `js/betabot-tools-def.js` | Khai báo 29 công cụ và các trang được mở, dùng chung cho trình duyệt và máy chủ |
| `js/betabot-tools.js` | Chạy công cụ trên trang; nội dung thẻ xác nhận (`preview`) |
| `js/betabot-nlu.js`, `js/betabot-brain.js` | Bộ não có sẵn: hiểu tiếng Việt có dấu, không dấu, viết tắt và tiếng Anh; lập kế hoạch theo luật. Không cần khóa, không tốn tiền |
| `js/betabot-plan.js` | Kế hoạch nhiều bước cho câu khó: so sánh rạp, ngày, giờ; tính tiền trong ngân sách; "nếu hết thì"; đổi vé; hủy có điều kiện; nhiều việc trong một câu |
| `js/betabot-voice.js` | Tai và miệng: nghe bằng `SpeechRecognition` của trình duyệt, đọc bằng `speechSynthesis`; `spoken()` đổi câu nói thành câu viết (số đọc bằng chữ, giờ, ghế, tên phim đọc kiểu Việt ở `SOUND`) |
| `js/betabot-privacy.js` | Che số điện thoại, email, mã đơn, dãy số dài và tên khách trước khi gửi cho AI, trả lại bản thật ngay trên máy khách |
| `lib/gemini.js` | Đổi khuôn trò chuyện sang Gemini API và ngược lại; hết lượt thì thử mô hình dự phòng |
| `lib/routes/agent.js` | Bộ não AI: lời dặn hệ thống, gọi API, hạn mức ngày (bảng `auth_throttle`, dòng `agent-all` và `agent-ip:…`) |
| `tools/betabot-hard.js`, `tools/betabot-hard-new.js`, `tools/betabot-talk.js` | Chấm trên dữ liệu giả lập: 100 tình huống khó, 100 câu đề kiểm tra riêng (`-- --new`), câu nói tự nhiên từng sai (`-- --talk`) |
| `tools/betabot-spoken.js` | Đề nghe: câu nói bị máy nghe sai vần, `node tools/betabot-spoken.js` (`npm run test:betabot` cũng chạy) |
| `tools/betabot-eval.js`, `tools/betabot-e2e.js` | Bộ câu thử (`npm run test:betabot`, `npm test` cũng chạy) và thử trên trình duyệt (`npm run test:betabot:e2e`) |

- **Quyền của công cụ (`risk`):** `read` xem dữ liệu; `act` thao tác thấy được và lấy lại được, chạy ngay; `confirm` (đặt đơn, hủy, gửi lại vé, báo lỗi thanh toán, gửi phiếu) chỉ chạy khi khách bấm nút trên thẻ xác nhận. `click` vào nút có hậu quả cũng phải hỏi (`isRisky`). Bộ não nào cũng qua chốt này, vì chốt nằm ở `js/betabot-agent.js`.
- Không điền mật khẩu, mã xác thực, số thẻ, số tài khoản. Không mở trang nội bộ. BetaBot không trả tiền thay khách.
- Trang tải lại khi lệnh `confirm` đang chạy: báo chưa rõ kết quả, không tự chạy lần hai.
- **Giọng nói (Đợt 19):** bấm micro là nghe liên tục, nói chen để sửa, sang trang khác nghe tiếp; tắt khi đóng khung chat hoặc 90 giây im lặng; không nghe ở trang đăng nhập. Lệnh `confirm` vẫn phải bấm nút, nói "đồng ý" không đủ. Cần `microphone=(self)` trong `Permissions-Policy`. Trình duyệt không có bộ nghe (Firefox) thì nút micro không hiện; máy không có giọng đọc tiếng Việt thì chỉ hiện chữ. Phim mới có tên nước ngoài: thêm cách đọc vào `SOUND` và một câu vào `SPOKEN` của `tools/betabot-eval.js`.
- **Giọng nói, phần rảnh tay:** `fix()` xử lý câu tự sửa ("hai vé, à nhầm, ba vé"), phần nói sau thắng. Máy tính vẫn mở micro lúc BetaBot đọc để khách nói chen, `beyond()` lọc tiếng vọng; điện thoại thì chạm micro để ngắt lời. "Hiện số" đánh số các nút đang thấy (`mark()` trong `betabot-tools.js`), đọc số là bấm, nút có hậu quả vẫn qua thẻ xác nhận. Còn có "đọc lại", "nói chậm lại", "nói nhanh lên", "tắt tiếng", "tắt micro". Trên điện thoại khung chat thu gọn khi đang nói.
- **Nghe nhầm vần (Đợt 23):** `names()` trong `js/betabot-voice.js` so câu nghe được với tên phim, tên rạp đang có theo cách phát âm (gộp tr/ch, s/x, d/gi/r/v, l/n, n/ng, t/c, bỏ dấu thanh), nên phim mới tên Việt không cần thêm vào `SOUND`; `SOUND` chỉ còn cho tên nước ngoài đọc kiểu Việt. "Mẹ mình" chỉ hiểu là phim Mẹ Mìn khi đứng ngay sau "vé", "phim", "suất", "xem". `dangling()` nhận ra câu còn dở ("đặt hai vé ở…"): chờ 1,8 giây rồi ghép với câu sau. Trình duyệt chấm độ chắc dưới 0,5 mà BetaBot cũng không hiểu gì thì hỏi lại, không làm bừa. Đọc: tối đa ba dòng của danh sách, bỏ mã đơn, chia đoạn ngắn (`pieces()`) vì Chrome tự ngắt đoạn dài.
- **Điểm nghe (28/12):** `tools/betabot-spoken.js` giả lập chữ máy nghe sai. 83 câu đầu viết trước khi luyện: 56/83 (một câu là đề ghi sai đáp án, đã sửa). 44 câu viết thêm sau vòng một: 43/44 ở lần chấm đầu. Nay đạt cả 127. Đây là chữ giả lập, chưa phải tiếng thật qua micro.
- **Bật Claude:** đặt `ANTHROPIC_API_KEY` hoặc `AI_GATEWAY_API_KEY` trên Vercel rồi deploy lại. Mặc định `claude-opus-5-6` (Anthropic giữ dữ liệu 30 ngày), đổi bằng `BETABOT_MODEL`. Mặc định 600 lượt gọi một ngày cho cả web, 120 cho một địa chỉ mạng. Lỗi hoặc hết hạn mức thì trang tự dùng bộ não có sẵn 10 phút rồi thử lại.
- **Bật Gemini miễn phí (Đợt 20, lha chọn 27/12/2026):** đặt `GEMINI_API_KEY` trên Vercel rồi deploy lại, không đặt khóa Claude. Mặc định `gemini-3.8-flash`, hết lượt thì `gemini-3.5-flash-lite`; Google không công bố số lượt miễn phí, xem ở AI Studio. Điều khoản Google: gói miễn phí dùng nội dung chat để cải thiện sản phẩm, cấm gửi thông tin cá nhân, cấm dùng cho web mà người dưới 18 tuổi dễ vào, cấm với khách ở châu Âu. Vì vậy (`gate`): chỉ câu khó mới gọi AI (`needsAI` trong `js/betabot-brain.js`), khách phải bấm "đủ 18 tuổi và đồng ý" (`localStorage` `BETA_AI_OK`), nhắn "tắt AI" / "bật AI" để đổi, máy chủ từ chối khi thiếu `adult_ok` hoặc khách ở châu Âu. Che được mẫu số và tên trong tài khoản, không che được thông tin riêng khách tự kể bằng lời.
- **Kế hoạch nhiều bước (Đợt 22):** mỗi kế hoạch trong `js/betabot-plan.js` là một generator, `yield* tool(tên, tham số)` để gọi công cụ. `mem.plan` chỉ giữ câu gốc và kết quả đã có; mỗi lần có kết quả mới, generator chạy lại từ đầu với kết quả cũ, nên sang trang khác vẫn làm tiếp. Vì vậy generator không được sửa `mem` trước khi có đủ kết quả. `choose()` trả `null` thì câu đi theo luồng thường. Lệnh đọc gặp máy chủ bận thì nghỉ 2 giây (`wait`) rồi thử lại một lần. Đổi vé: tìm được suất mới rồi mới hủy vé cũ, cả hủy và đặt đều qua thẻ xác nhận.
- **Điểm của bộ não có sẵn (27/12):** 100 tình huống khó từ 33 lên 100. Đề kiểm tra riêng: câu 1 đến 60 viết trước khi luyện, 11/60 trước và 55/60 ở lần chấm đầu sau khi luyện; câu 61 đến 100 lần chấm đầu 26/40. Sửa xong thì đạt cả 100, nên hai đề này giờ chỉ để giữ không tụt; muốn đo thật thì viết câu mới trước. Người viết đề cũng là người viết luật, nên điểm với khách thật sẽ thấp hơn.
- **Chấm điểm AI:** `npm run test:betabot:hard` chạy 100 tình huống khó trên dữ liệu giả lập. Thêm `-- --ai` để chấm mô hình thật bằng khóa trong `.env`; dùng `--from`, `--max`, `--wait` khi hạn mức ít. Điểm của AI phụ thuộc mô hình nên chấm lại sau mỗi lần đổi mô hình hoặc sửa `SYSTEM`.
- **Huấn luyện thêm:** gặp câu BetaBot hiểu sai thì thêm câu đó vào `CASES` hoặc `TALKS` của `tools/betabot-eval.js` (câu cần tra dữ liệu thì vào `tools/betabot-talk.js`), rồi sửa `js/betabot-nlu.js` / `js/betabot-brain.js` tới khi đạt.
- Đổi chính sách ở `policy.html` thì sửa cả `FAQ` trong `js/betabot-brain.js` và `SYSTEM` trong `lib/routes/agent.js`.
