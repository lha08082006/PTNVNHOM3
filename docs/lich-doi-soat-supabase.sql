-- Lịch đối soát 2 phút/lần cho đơn vừa hết hạn giữ ghế (Đợt 13, quy tắc ĐX-07)
-- Vì sao: gói Vercel đang dùng chỉ chạy lịch 1 lần/ngày, nên để Supabase gọi web đều đặn.
-- Tùy chọn: không chạy file này thì web vẫn đúng, chỉ là tiền về muộn được phát hiện chậm hơn
-- (khi webhook về, khi khách mở lại đơn, hoặc ở lần chạy hằng ngày).
--
-- Cách chạy: Supabase > SQL Editor, thay CRON_SECRET_CUA_BAN bằng đúng giá trị biến CRON_SECRET trên Vercel, bấm Run.
-- Không lưu file đã điền khóa vào repo.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

delete from vault.secrets where name = 'web_cron_secret';
select vault.create_secret('CRON_SECRET_CUA_BAN', 'web_cron_secret');

-- Chạy lại file sẽ ghi đè lịch cùng tên, không tạo lịch thứ hai
select cron.schedule('web-doi-soat-2-phut', '*/2 * * * *', $$
  select net.http_get(
    url := 'https://ptnvnhom3betacinemas.vercel.app/api/cron?job=quick',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'web_cron_secret')),
    timeout_milliseconds := 55000
  );
$$);

-- Kiểm tra sau vài phút (status_code phải là 200):
--   select status_code, error_msg, created from net._http_response order by created desc limit 5;
-- Tắt lịch:
--   select cron.unschedule('web-doi-soat-2-phut');
