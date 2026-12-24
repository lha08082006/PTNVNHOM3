-- =====================================================================
-- Đợt 14: quy tắc đề xuất ĐX-02, 09, 20 của khóa luận v23 – xác minh thẻ HSSV, gọi báo khách khi hủy suất,
-- thu chênh lệch vé ưu đãi tại quầy, suất không áp dụng vé ưu đãi.
-- Chạy MỘT LẦN trong Supabase > SQL Editor, SAU 2026-12-23_dot-12-theo-bai-luan.sql và TRƯỚC khi đưa code lên web thật.
-- Chạy lại an toàn. Chỉ thêm cột, bảng và cập nhật vài dòng mô tả vé ưu đãi còn giữ nguyên bản mẫu.
-- =====================================================================
begin;

-- Thẻ học sinh, sinh viên đã xác minh tại quầy: ưu đãi trực tuyến có hiệu lực đến 31/12 của năm này. Không lưu ảnh thẻ.
alter table customers add column if not exists student_card_year int;
alter table customers add column if not exists student_verified_at timestamptz;
alter table customers add column if not exists student_verified_by text;

-- Suất chiếu sớm / đặc biệt: không bán vé ưu đãi theo đối tượng
alter table showtimes add column if not exists no_concession boolean not null default false;

-- Khoản chênh lệch vé ưu đãi thu tại quầy (mỗi đơn một lần), tính vào ca đã thu
alter table orders add column if not exists surcharge_at timestamptz;
alter table orders add column if not exists surcharge_amount bigint check (surcharge_amount > 0);
alter table orders add column if not exists surcharge_seats jsonb;
alter table orders add column if not exists surcharge_method text check (surcharge_method in ('CASH','CARD'));
alter table orders add column if not exists surcharge_pos_ref text;
alter table orders add column if not exists surcharge_shift_id uuid references shifts(id);
alter table orders add column if not exists surcharge_by text;
create index if not exists orders_surcharge_shift_idx on orders(surcharge_shift_id) where surcharge_shift_id is not null;

-- Nhật ký gọi báo khách của suất bị hủy
create table if not exists show_cancel_calls (
  id          uuid primary key default gen_random_uuid(),
  showtime_id uuid not null references showtimes(id),
  order_code  text not null,
  result      text not null check (result in ('DA_BAO','KHONG_NGHE','SAI_SO')),
  note        text,
  staff_id    uuid references staff(id),
  staff_name  text,
  created_at  timestamptz not null default now()
);
create index if not exists show_cancel_calls_show_idx on show_cancel_calls(showtime_id, created_at);
alter table show_cancel_calls enable row level security;

-- Nội dung hiển thị: chỉ sửa khi vẫn là bản mẫu ban đầu, không ghi đè nội dung Quản lý đã tự sửa
update ticket_types set note = 'Mang thẻ học sinh, sinh viên hoặc CCCD (dưới 22 tuổi, mua tại quầy)'
  where id = 'STUDENT' and note = 'Xuất trình thẻ học sinh, sinh viên hoặc CCCD (dưới 22 tuổi) khi soát vé';
update ticket_types set note = 'Từ 60 tuổi, xuất trình CCCD tại quầy' where id = 'SENIOR' and note = 'Từ 60 tuổi, xuất trình CCCD khi soát vé';
update posts set summary = 'Xác minh thẻ một lần tại quầy để mua vé HSSV trực tuyến, giảm 10.000 đ cho vé ghế thường hoặc VIP.',
  body = E'Mua tại quầy: học sinh, sinh viên hoặc khách dưới 22 tuổi xuất trình thẻ hoặc CCCD.\n\nMua trực tuyến: mang thẻ học sinh, sinh viên đến quầy xác minh một lần, ưu đãi dùng đến hết năm hết hạn in trên thẻ. Mỗi tài khoản mua một vé cho mỗi suất.\n\nMang theo thẻ khi vào rạp. Không áp dụng cho ghế đôi Sweetbox và suất chiếu sớm, suất đặc biệt.'
  where id = 've-hssv-u22' and summary = 'Chọn loại vé "HSSV / U22" ở bước chọn ghế, giảm 10.000 đ mỗi vé ghế thường hoặc VIP.';

commit;

notify pgrst, 'reload schema';
