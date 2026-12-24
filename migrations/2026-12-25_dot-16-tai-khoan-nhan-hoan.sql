-- =====================================================================
-- Đợt 16: khách lưu sẵn tài khoản ngân hàng để nhận tiền hoàn khi không hoàn được về nguồn thanh toán.
-- Chạy MỘT LẦN trong Supabase > SQL Editor, TRƯỚC khi đưa code lên web thật. Chạy lại an toàn, không đổi dữ liệu cũ.
-- =====================================================================
begin;

-- Bảng riêng, không nằm trong customers: chỗ nào đọc hồ sơ khách cũng không vô tình lấy kèm số tài khoản.
-- Bật RLS và không tạo policy: trình duyệt không đọc được, chỉ máy chủ web đọc.
create table if not exists customer_bank_accounts (
  id          uuid primary key default gen_random_uuid(),
  customer_id uuid unique not null references customers(id),   -- mỗi khách một tài khoản
  bank_name   text not null,
  acc_number  text not null check (acc_number ~ '^[0-9]{6,20}$'),
  acc_name    text not null,
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now()
);
alter table customer_bank_accounts enable row level security;

commit;

notify pgrst, 'reload schema';
