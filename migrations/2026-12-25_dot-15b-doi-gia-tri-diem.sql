-- =====================================================================
-- Đợt 15b (ĐX-18): đổi giá trị một điểm về 1 đ và nhân số dư cũ tương ứng, khách không bị thiệt.
-- Ví dụ: 50 điểm x 1.000 đ -> 50.000 điểm x 1 đ.
-- Chạy trong Supabase > SQL Editor SAU KHI web thật đã chạy code Đợt 15 (merge xong, Vercel báo Ready), lúc vắng khách.
-- Chạy lại an toàn: giá trị đã là 1 thì không làm gì. Tất cả nằm trong một giao dịch, lỗi giữa chừng thì không đổi gì.
-- =====================================================================
do $$
declare v int;
begin
  -- Khóa ghi trong lúc đổi, để không có dòng điểm nào chen vào với đơn vị cũ
  lock table orders, point_ledger, system_params in share row exclusive mode;
  select value into v from system_params where id = 'GIA_TRI_DIEM';
  if v is null then raise exception 'Chưa chạy 2026-12-24_dot-15-thanh-vien-huy-ve.sql'; end if;
  if v = 1 then raise notice 'Đã đổi trước đó, không làm gì'; return; end if;
  update point_ledger set points = points * v where points <> 0;
  update orders set points_used = points_used * v where points_used > 0;
  update system_params set value = 1, updated_by = 'Migration Đợt 15b', updated_at = now() where id = 'GIA_TRI_DIEM';
end $$;
