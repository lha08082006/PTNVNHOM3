-- =====================================================================
-- Đợt 12: bổ sung theo khóa luận – hủy suất kèm hoàn tiền, bán vé tại quầy và ca bán vé, kiểm tra độ tuổi khi soát vé,
-- nhà phát hành + hợp đồng + chia doanh thu, quản lý combo, tham số hệ thống, vai trò Bán vé / Soát vé / Quản trị.
-- Chạy MỘT LẦN trong Supabase > SQL Editor (sau 2026-12-01) TRƯỚC khi đưa code Đợt 12 lên web thật. Chạy lại an toàn.
-- =====================================================================
begin;

-- Vai trò nhân viên: thêm Bán vé (SELLER), Soát vé (USHER), Quản trị hệ thống (ADMIN); COUNTER = kiêm bán + soát vé
alter table staff drop constraint if exists staff_role_check;
alter table staff add constraint staff_role_check check (role in ('MANAGER','ACCOUNTANT','CS','COUNTER','SELLER','USHER','ADMIN'));

-- Nhà phát hành và hợp đồng phát hành phim
create table if not exists distributors (
  id         uuid primary key default gen_random_uuid(),
  name       text unique not null,
  tax_code   text,
  email      text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists distribution_contracts (
  id             uuid primary key default gen_random_uuid(),
  distributor_id uuid not null references distributors(id),
  number         text unique not null,
  signed_at      date not null,
  valid_from     date not null,
  valid_to       date not null,
  share_rate     numeric(5,4) not null check (share_rate between 0 and 1),   -- phần nhà phát hành được chia (0–1)
  status         text not null default 'HIEU_LUC' check (status in ('HIEU_LUC','HET_HAN','HUY')),
  created_at     timestamptz not null default now(),
  check (signed_at <= valid_from and valid_from <= valid_to)
);
create index if not exists distribution_contracts_distributor_idx on distribution_contracts(distributor_id);
alter table movies add column if not exists distributor_id uuid references distributors(id);
alter table movies add column if not exists contract_id uuid references distribution_contracts(id);
alter table movies add column if not exists share_rate numeric(5,4);           -- trống = tỷ lệ mặc định của hợp đồng
alter table movies add column if not exists show_from date;                    -- thời gian được phép chiếu
alter table movies add column if not exists show_to date;

-- Phòng hỗ trợ 3D
alter table rooms add column if not exists supports_3d boolean not null default false;

-- Hủy suất chiếu (một chiều): cancelled_at khác null = đã hủy. Suất hủy không chiếm chỗ của suất lập lại cùng giờ.
alter table showtimes add column if not exists cancelled_at timestamptz;
alter table showtimes add column if not exists cancelled_by uuid;
alter table showtimes add column if not exists cancelled_by_name text;
alter table showtimes add column if not exists cancel_reason text;
alter table showtimes drop constraint if exists showtimes_movie_id_cinema_id_starts_at_key;
create unique index if not exists showtimes_open_slot_idx on showtimes(movie_id, cinema_id, starts_at) where cancelled_at is null;
create index if not exists showtimes_cancelled_idx on showtimes(cancelled_at) where cancelled_at is not null;

-- Hoàn tiền do hủy suất; đơn bán tại quầy hoàn ngoài cổng thanh toán (counter_method = CASH / CARD)
alter table refunds drop constraint if exists refunds_reason_check;
alter table refunds add constraint refunds_reason_check check (reason in ('LATE','SEAT_TAKEN','NEAR_SHOWTIME','SHORT','EXCESS','DUPLICATE','MISMATCH','HUY_SUAT'));
alter table refunds add column if not exists counter_method text check (counter_method in ('CASH','CARD'));

-- Hóa đơn của đơn bị hủy suất: cần lập hóa đơn điều chỉnh
alter table invoice_requests drop constraint if exists invoice_requests_status_check;
alter table invoice_requests add constraint invoice_requests_status_check check (status in ('PENDING','ISSUED','CANCELLED','NEEDS_ADJUST','ADJUSTED'));
alter table invoice_requests add column if not exists adjust_no text;
alter table invoice_requests add column if not exists adjusted_at timestamptz;

-- Ca bán vé: mỗi nhân viên tối đa một ca đang mở; OPEN -> CLOSED -> RECONCILED
create table if not exists shifts (
  id                 uuid primary key default gen_random_uuid(),
  code               text unique not null,
  staff_id           uuid not null references staff(id),
  staff_name         text,
  cinema_id          text not null references cinemas(id),
  cinema_name        text,
  status             text not null default 'OPEN' check (status in ('OPEN','CLOSED','RECONCILED')),
  opened_at          timestamptz not null default now(),
  opening_cash       bigint not null default 0 check (opening_cash >= 0),
  closed_at          timestamptz,
  counted_cash       bigint check (counted_cash >= 0),    -- tiền mặt nhân viên kiểm đếm
  pos_total          bigint check (pos_total >= 0),       -- tổng tiền thẻ trên phiếu kết toán POS
  cash_sales         bigint,
  card_sales         bigint,
  system_cash        bigint,                              -- tiền đầu ca + tiền mặt bán vé
  cash_diff          bigint,                              -- kiểm đếm - hệ thống
  card_diff          bigint,                              -- phiếu POS - hệ thống
  order_count        int,
  close_note         text,
  explanation        text,                                -- giải trình chênh lệch do Kế toán ghi
  reconciled_at      timestamptz,
  reconciled_by      uuid references staff(id),
  reconciled_by_name text,
  created_at         timestamptz not null default now()
);
create unique index if not exists shifts_one_open_idx on shifts(staff_id) where status = 'OPEN';
create index if not exists shifts_status_idx on shifts(status, opened_at desc);

-- Đơn bán tại quầy, giá combo lúc bán, giao combo
alter table orders add column if not exists channel text not null default 'ONLINE' check (channel in ('ONLINE','QUAY'));
alter table orders add column if not exists shift_id uuid references shifts(id);
alter table orders add column if not exists sold_by_name text;
alter table orders add column if not exists pay_method text check (pay_method in ('CASH','CARD'));
alter table orders add column if not exists pos_ref text;
alter table orders add column if not exists cash_received bigint;
alter table orders add column if not exists combo_prices jsonb not null default '{}';
alter table orders add column if not exists points_amount bigint;            -- tiền trả bằng điểm (theo giá trị điểm lúc bán)
alter table orders add column if not exists combo_delivered_at timestamptz;
alter table orders add column if not exists combo_delivered_by text;
create index if not exists orders_shift_idx on orders(shift_id) where shift_id is not null;

-- Lịch sử mọi lượt soát vé (kể cả lượt bị từ chối)
create table if not exists ticket_scans (
  id         uuid primary key default gen_random_uuid(),
  order_code text,
  result     text not null check (result in ('HOP_LE','DA_SOAT_TRUOC','KHONG_HOP_LE','NGOAI_GIO','TU_CHOI_DO_TUOI')),
  note       text,
  cinema_id  text,
  staff_id   uuid references staff(id),
  staff_name text,
  created_at timestamptz not null default now()
);
create index if not exists ticket_scans_created_idx on ticket_scans(created_at desc);
create index if not exists ticket_scans_order_idx on ticket_scans(order_code);

-- Combo bắp nước do Quản lý sửa
create table if not exists combos (
  id          text primary key,
  name        text unique not null,
  price       bigint not null check (price > 0),
  description text,
  image       text,
  badge       text,
  active      boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now()
);

-- Tham số vận hành do Quản trị hệ thống sửa; không có dòng = giá trị mặc định trong lib/settings.js
create table if not exists system_params (
  id         text primary key,
  value      int not null,
  updated_by text,
  updated_at timestamptz,
  created_at timestamptz not null default now()
);

alter table distributors           enable row level security;
alter table distribution_contracts enable row level security;
alter table shifts                 enable row level security;
alter table ticket_scans           enable row level security;
alter table combos                 enable row level security;
alter table system_params          enable row level security;

-- Combo đang bán (đúng tên và giá trong catalog.js trước Đợt 12)
insert into combos (id, name, price, description, image, badge, active, sort) values
  ('solo', 'Combo Solo', 69000, '01 bắp ngọt lớn + 01 nước ngọt lớn (Coca / Sprite / Fanta).', 'images/combo.webp', 'Tiết kiệm', true, 0),
  ('couple', 'Combo Couple', 89000, '01 bắp lớn vị phô mai hoặc caramel + 02 nước ngọt lớn. Hợp cho 2 người.', 'images/combosieucu-1702x621-115549-081026-63.webp', 'Bán chạy nhất', true, 1),
  ('party', 'Combo Party Gold', 129000, '02 bắp lớn + 03 nước ngọt lớn + 01 snack. Hợp cho nhóm 3 người.', 'images/combo.webp', null, true, 2),
  ('family', 'Combo Siêu Nhóm (Family)', 139000, '02 bắp lớn + 04 nước ngọt lớn. Hợp cho nhóm 4 người hoặc gia đình.', 'images/combosieucu-1702x621-115549-081026-63.webp', null, true, 3),
  ('sausage', 'Xúc Xích Nướng Phô Mai', 25000, '01 que xúc xích nướng phô mai, sốt mù tạt mật ong.', 'images/combo.webp', null, true, 4)
on conflict do nothing;

-- Phòng đang có suất 3D sắp chiếu hoặc loại phòng ghi 3D: đánh dấu hỗ trợ 3D để lịch hiện tại không bị chặn
update rooms r set supports_3d = true
where not r.supports_3d and (r.kind ilike '%3D%' or r.name ilike '%3D%'
  or exists (select 1 from showtimes s where s.room_id = r.id and s.format ilike '%3D%' and s.starts_at > now()));

commit;

notify pgrst, 'reload schema';
