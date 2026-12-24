-- =====================================================================
-- Đợt 15: quy tắc đề xuất ĐX-10, 16, 17, 18, 19, 21 của khóa luận v23 – khách tự hủy vé, hạng thẻ, điểm, combo sinh nhật.
-- Chạy MỘT LẦN trong Supabase > SQL Editor, SAU 2026-12-24_dot-14-theo-khoa-luan-v23.sql và TRƯỚC khi đưa code lên web thật.
-- Chạy lại an toàn. Sau khi web thật đã chạy code mới, chạy tiếp 2026-12-25_dot-15b-doi-gia-tri-diem.sql.
-- =====================================================================
begin;

-- Khách tự hủy vé: customer_cancel_at khóa đơn lúc khách xác nhận, cancel_reason ghi khi hủy xong,
-- cancel_deduct là tiền giữ lại do điểm tích từ đơn đã được dùng
alter table orders add column if not exists customer_cancel_at timestamptz;
alter table orders add column if not exists cancel_reason text check (cancel_reason in ('KHACH_HUY'));
alter table orders add column if not exists cancel_deduct bigint check (cancel_deduct >= 0);
create index if not exists orders_customer_cancel_idx on orders(user_id, customer_cancel_at) where customer_cancel_at is not null;
alter table refunds drop constraint if exists refunds_reason_check;
alter table refunds add constraint refunds_reason_check check (reason in ('LATE','SEAT_TAKEN','NEAR_SHOWTIME','SHORT','EXCESS','DUPLICATE','MISMATCH','HUY_SUAT','KHACH_HUY'));

-- Combo tháng sinh nhật: năm đã nhận gần nhất, lúc giao, người giao, món và ca
alter table customers add column if not exists birthday_gift_year int;
alter table customers add column if not exists birthday_gift_at timestamptz;
alter table customers add column if not exists birthday_gift_by text;
alter table customers add column if not exists birthday_gift_note text;

-- Code mới mặc định 1 điểm = 1 đ. Giữ nguyên 1.000 đ (giá trị của số dư hiện có) cho đến khi file 15b đổi cả hai cùng lúc.
insert into system_params (id, value, updated_by, updated_at) values ('GIA_TRI_DIEM', 1000, 'Migration Đợt 15', now()) on conflict (id) do nothing;

commit;

notify pgrst, 'reload schema';
