-- 2026-12-25_dot-17-phim-va-bap-nuoc-moi.sql
-- Đợt 17: thêm 15 phim (8 đang chiếu, 7 sắp chiếu), suất chiếu tới 07/01/2027 và 10 món bắp nước.
-- CHỈ THÊM: không sửa, không xóa phim, suất chiếu, món đang có (trừ thứ tự hiển thị của 5 món cũ). Chạy lại nhiều lần không bị trùng.
-- Chạy SAU khi web đã có ảnh images/posters/ và images/combos/ của đợt này.
-- Phim, thời lượng, nhãn tuổi, ngày khởi chiếu: theo Moveek và MoMo ngày 25/12/2026. Phim chưa có nhãn tuổi / thời lượng thì để trống, Quản lý bổ sung ở admin > Danh mục > Phim.
-- Suất chiếu mới nằm ở Phòng 07 đến Phòng 10 nên không trùng giờ với Phòng 01 đến 06; giá theo bảng giá chung. Từ 08/01 lịch tự gia hạn mỗi đêm (lib/schedule-extend.js).

begin;

insert into movies (id, title, short_title, age, meta, poster, format, badge, duration_min, trailer, status, genre, language, director, cast_list, release_date, synopsis) values
  ('avengers-ngay-tan-the', 'Avengers: Ngày Tận Thế', 'Avengers: Ngày Tận Thế', 'T13', 'Hành động, Phiêu lưu, Viễn tưởng · 152 phút · Tiếng Anh - Phụ đề Tiếng Việt', 'images/posters/avengers-ngay-tan-the.webp', '2D Phụ đề Tiếng Việt', '2D PHỤ ĐỀ', 152, 'https://www.youtube.com/watch?v=MJzaecLQyEQ', 'NOW', 'Hành động, Phiêu lưu, Viễn tưởng', 'Tiếng Anh - Phụ đề Tiếng Việt', 'Anthony Russo, Joe Russo', 'Robert Downey Jr., Chris Evans, Chris Hemsworth, Anthony Mackie, Florence Pugh, Sebastian Stan, Pedro Pascal, Vanessa Kirby', '2026-12-18', 'Những siêu anh hùng đến từ ba vũ trụ khác nhau bị đẩy vào cùng một cuộc va chạm. Muốn thế giới của mình còn tồn tại, họ phải đối mặt với Doctor Doom, mối đe dọa lớn hơn mọi kẻ thù từng gặp.'),
  ('dune-phan-ba', 'Dune: Hành Tinh Cát - Phần Ba', 'Dune: Phần Ba', 'T16', 'Phiêu lưu, Viễn tưởng · 151 phút · Tiếng Anh - Phụ đề Tiếng Việt', 'images/posters/dune-phan-ba.webp', '2D Phụ đề Tiếng Việt', '2D PHỤ ĐỀ', 151, 'https://www.youtube.com/watch?v=CrDDatdCtUk', 'NOW', 'Phiêu lưu, Viễn tưởng', 'Tiếng Anh - Phụ đề Tiếng Việt', 'Denis Villeneuve', 'Timothée Chalamet, Zendaya, Florence Pugh, Anya Taylor-Joy, Jason Momoa, Rebecca Ferguson, Robert Pattinson', '2026-12-18', 'Gần hai thập kỷ sau khi lên ngôi, Hoàng đế Paul Atreides phải trả giá cho chính sự cai trị của mình. Bị ám ảnh bởi viễn cảnh đế chế sụp đổ, anh sa vào một âm mưu xoay quanh Chani và vận mệnh của những người thân cận.'),
  ('jumanji-the-gioi-dao-chieu', 'Jumanji: Thế Giới Đảo Chiều', 'Jumanji: Thế Giới Đảo Chiều', 'T13', 'Hài hước, Phiêu lưu, Giả tưởng · 121 phút · Tiếng Anh - Phụ đề Tiếng Việt', 'images/posters/jumanji-the-gioi-dao-chieu.webp', '2D Phụ đề Tiếng Việt', '2D PHỤ ĐỀ', 121, 'https://www.youtube.com/watch?v=-citDl5XHLE', 'NOW', 'Hài hước, Phiêu lưu, Giả tưởng', 'Tiếng Anh - Phụ đề Tiếng Việt', 'Jake Kasdan', 'Dwayne Johnson, Kevin Hart, Jack Black, Karen Gillan, Awkwafina', '2026-12-25', 'Sau nhiều lần thoát khỏi khu rừng chết chóc, nhóm bạn tưởng đã yên thân. Lần này Jumanji vượt ra khỏi màn hình trò chơi và gây náo loạn ngay giữa đời thực.'),
  ('huyet-thong', 'Huyết Thống', 'Huyết Thống', 'T18', 'Kinh dị · 106 phút · Tiếng Việt', 'images/posters/huyet-thong.webp', '2D', '2D', 106, null, 'NOW', 'Kinh dị', 'Tiếng Việt', 'Đinh Đức Thiện', 'Quách Ngọc Ngoan, Quang Tuấn, Lan Phương, Kim Phương, Phùng Nhã Khanh', '2026-12-25', 'Bác sĩ Tâm chỉ tin vào y học, thầy pháp Liêm chỉ tin vào nhân quả. Hai người buộc phải cùng nhau cứu một bé gái bị vong nhập, và chạm tới tội lỗi mà gia đình em đã giấu suốt 12 năm.'),
  ('muong-thu-banh-quy', 'Muông Thú Bánh Quy', 'Muông Thú Bánh Quy', 'P', 'Hoạt hình, Gia đình · 90 phút · Tiếng Nhật - Lồng tiếng Việt', 'images/posters/muong-thu-banh-quy.webp', '2D Lồng Tiếng', '2D LỒNG TIẾNG', 90, 'https://www.youtube.com/watch?v=CH0tZDBExcw', 'NOW', 'Hoạt hình, Gia đình', 'Tiếng Nhật - Lồng tiếng Việt', 'Hitoshi Takekiyo', 'Genta Matsuda, Koji Mizukami, Akari Takaishi, Shingo Fujimori, Shouta Aoi', '2026-12-25', 'Ở Sweetland, nơi người và bánh kẹo sống cùng nhau, nhóm thần tượng muông thú bánh quy phải lên đường cứu cô bạn Pegasus khỏi đội quân kẹo bông gòn.'),
  ('phi-vu-bong-tuyet-vang', 'Phi Vụ Bông Tuyết Vàng', 'Phi Vụ Bông Tuyết Vàng', 'T16', 'Hài hước, Hành động, Tình cảm · 85 phút · Tiếng Việt - Phụ đề Tiếng Anh', 'images/posters/phi-vu-bong-tuyet-vang.webp', '2D Phụ đề Tiếng Anh', '2D PHỤ ĐỀ', 85, 'https://www.youtube.com/watch?v=4Ta9GmNdJc4', 'NOW', 'Hài hước, Hành động, Tình cảm', 'Tiếng Việt - Phụ đề Tiếng Anh', 'Dương Khắc Linh', 'Steven Nguyễn, Vân Trang, Peter Phạm, Kim Xuân, Tùng Yuki', '2026-12-11', 'Đêm Giáng sinh, một doanh nhân kim hoàn đưa gia đình lên du thuyền dự buổi đấu giá để giành lại báu vật Bông Tuyết Vàng. Một toán cướp bất ngờ chiếm tàu và khóa mọi lối thoát.'),
  ('nguoi-mot-nha', 'Người Một Nhà', 'Người Một Nhà', 'T16', 'Tâm lý, Tội phạm · 110 phút · Tiếng Hàn - Phụ đề Tiếng Việt', 'images/posters/nguoi-mot-nha.webp', '2D Phụ đề Tiếng Việt', '2D PHỤ ĐỀ', 110, 'https://www.youtube.com/watch?v=HFHxucHJMWg', 'NOW', 'Tâm lý, Tội phạm', 'Tiếng Hàn - Phụ đề Tiếng Việt', 'Lee Ji-won', 'Ryu Seung-ryong, Ha Ji-won, Kim Si-a, Kim Hae-sook, Kim Sun-young', '2026-12-11', 'Người cha góa vợ phát hiện con gái bị bắt nạt ở trường, rồi em lại bị nghi giết chính bạn thân của mình. Trên đường minh oan cho con, ông lần ra một bí mật đáng sợ trong quá khứ gia đình.'),
  ('pororo-lau-dai-banh-keo', 'Pororo: Giải Cứu Lâu Đài Bánh Kẹo', 'Pororo: Giải Cứu Lâu Đài Bánh Kẹo', 'P', 'Hoạt hình, Phiêu lưu, Gia đình · 67 phút · Tiếng Hàn - Lồng tiếng Việt', 'images/posters/pororo-lau-dai-banh-keo.webp', '2D Lồng Tiếng', '2D LỒNG TIẾNG', 67, 'https://www.youtube.com/watch?v=q_BVzkiv7Wg', 'NOW', 'Hoạt hình, Phiêu lưu, Gia đình', 'Tiếng Hàn - Lồng tiếng Việt', 'Cheon Yu-rim', 'Lee Sun, Lee Mi-ja, Kim Hyeon-ji, Hong So-young, Jung Mi-sook', '2026-12-11', 'Pororo và các bạn lạc vào một vương quốc làm toàn bằng bánh kẹo, gặp những người bạn mới và cùng nhau giải cứu tòa lâu đài ngay trong mùa Giáng sinh.'),
  ('nguoi-me-xau', 'Người Mẹ Xấu', 'Người Mẹ Xấu', 'T18', 'Hành động, Tâm lý · 126 phút · Tiếng Việt', 'images/posters/nguoi-me-xau.webp', '2D', '2D', 126, 'https://www.youtube.com/watch?v=QLm7mOWij8s', 'SOON', 'Hành động, Tâm lý', 'Tiếng Việt', 'Hoàng Tuấn Cường', 'Hồng Đào, Steven Nguyễn, Doãn Quốc Đam, Kiều Trinh, Hạnh Thúy', '2026-12-31', 'Lạc là đại ca giang hồ muốn hoàn lương, còn bà Hồng, mẹ nuôi của anh, sống bất cần và luôn gây chuyện. Một món nợ ân oán của bà kéo cả hai mẹ con vào trận chiến khốc liệt.'),
  ('tren-con-duong-moi', 'Trên Con Đường Mới', 'Trên Con Đường Mới', 'T18', 'Hành động, Tình cảm · 119 phút · Tiếng Việt', 'images/posters/tren-con-duong-moi.webp', '2D', '2D', 119, 'https://www.youtube.com/watch?v=ralYWYYsD0I', 'SOON', 'Hành động, Tình cảm', 'Tiếng Việt', 'Trần Bảo Sơn', 'Trần Bảo Sơn, Juliet Bảo Ngọc Doling, Doãn Quốc Đam, Huỳnh Kiến An, Quang Sự', '2027-01-01', 'Mang theo một quá khứ nhiều biến động, Trung đi tìm lối sống mới cho mình giữa thế giới của tiền bạc, quyền lực, tội phạm và những ràng buộc gia đình.'),
  ('angry-birds-3', 'Phim Angry Birds 3', 'Angry Birds 3', 'P', 'Hoạt hình, Hài hước, Gia đình · 98 phút · Tiếng Anh - Lồng tiếng Việt', 'images/posters/angry-birds-3.webp', '2D Lồng Tiếng', '2D LỒNG TIẾNG', 98, 'https://www.youtube.com/watch?v=gOQeu1NoJKE', 'SOON', 'Hoạt hình, Hài hước, Gia đình', 'Tiếng Anh - Lồng tiếng Việt', 'John Rice', 'Jason Sudeikis, Rachel Bloom, Josh Gad, Danny McBride, Emma Myers', '2027-01-01', 'Red nay đã có gia đình riêng. Vừa tập làm cha, chú vừa phải cùng vợ con và hội bạn cứu Đảo Chim khỏi nguy cơ bị hủy diệt.'),
  ('vien-dan-cuoi-cung', 'Viên Đạn Cuối Cùng', 'Viên Đạn Cuối Cùng', '', 'Thể thao, Tâm lý · Tiếng Việt', 'images/posters/vien-dan-cuoi-cung.webp', '2D', '2D', null, 'https://www.youtube.com/watch?v=PkV8LHT1acU', 'SOON', 'Thể thao, Tâm lý', 'Tiếng Việt', 'Đinh Tuấn Vũ', 'Nhan Phúc Vinh, Jung Il-woo, Lương Gia Huy, Thanh Hương', '2027-01-08', 'Lấy cảm hứng từ xạ thủ Hoàng Xuân Vinh: một vận động viên nhiều lần vấp ngã ở phát súng quyết định phải vượt qua chính mình để chạm tới đỉnh vinh quang.'),
  ('lai-chi-vao-tim-em', 'Lái Chị Vào Tim Em', 'Lái Chị Vào Tim Em', '', 'Hài hước, Tình cảm · Tiếng Việt', 'images/posters/lai-chi-vao-tim-em.webp', '2D', '2D', null, null, 'SOON', 'Hài hước, Tình cảm', 'Tiếng Việt', 'Quản Phương Thanh', 'Lamoon, Đỗ Nhật Hoàng, Steven Nguyễn', '2027-01-08', 'Chuyện tình tay ba giữa thành phố: cô gái phải chọn giữa một tổng tài giàu có và một chàng thư sinh hiền lành đi xe điện, nhỏ tuổi hơn mình.'),
  ('nhat-quy-nhi-ma', 'Nhất Quỷ Nhì Ma', 'Nhất Quỷ Nhì Ma', '', 'Kinh dị, Tâm lý · Tiếng Việt', 'images/posters/nhat-quy-nhi-ma.webp', '2D', '2D', null, 'https://www.youtube.com/watch?v=U_xpAHr-8Nw', 'SOON', 'Kinh dị, Tâm lý', 'Tiếng Việt', null, null, '2027-01-15', 'Ở một ngôi trường cũ, học sinh lớp 11A6 vô tình lập giao ước với ma quỷ. Lời nguyền thức dậy, và phải có người trả giá.'),
  ('chuyen-di-nho-doi', 'Chuyến Đi Nhớ Đời', 'Chuyến Đi Nhớ Đời', '', 'Gia đình, Tâm lý · Tiếng Việt', 'images/posters/chuyen-di-nho-doi.webp', '2D', '2D', null, 'https://www.youtube.com/watch?v=6unk48ZhfXM', 'SOON', 'Gia đình, Tâm lý', 'Tiếng Việt', 'Lê Nhựt Phạm Huy', 'Phương Nam, Lê Bảo Nam', '2027-01-22', 'Chuyến đi biển của ông bố đơn thân Hoàng và cậu con trai nghịch ngợm An gặp bão, hai cha con dạt vào hoang đảo. Họ phải tìm đường về nhà, và tìm lại nhau.')
on conflict (id) do nothing;

insert into combos (id, name, price, description, image, badge, active, sort) values
  ('solo-snack', 'Combo Solo Snack', 85000, '01 bắp ngọt lớn + 01 nước ngọt lớn + 01 snack.', 'images/combos/combo-solo-snack.webp', null, true, 2),
  ('twin', 'Combo Bắp Hai Vị', 79000, '01 bắp lớn nửa phô mai nửa caramel + 01 nước ngọt lớn.', 'images/combos/combo-twin.webp', 'Mới', true, 1),
  ('twin-couple', 'Combo Bắp Hai Vị Đôi', 99000, '01 bắp lớn nửa phô mai nửa caramel + 02 nước ngọt lớn. Hợp cho 2 người.', 'images/combos/combo-twin-couple.webp', 'Mới', true, 4),
  ('couple-snack', 'Combo Couple Snack', 105000, '01 bắp lớn vị phô mai hoặc caramel + 02 nước ngọt lớn + 01 snack.', 'images/combos/combo-couple-snack.webp', null, true, 5),
  ('corn-sweet', 'Bắp Rang Vị Ngọt', 55000, '01 bắp ngọt lớn.', 'images/combos/corn-sweet.webp', null, true, 8),
  ('corn-cheese', 'Bắp Rang Phô Mai', 65000, '01 bắp phô mai lớn.', 'images/combos/corn-cheese.webp', null, true, 9),
  ('corn-caramel', 'Bắp Rang Caramel', 65000, '01 bắp caramel lớn.', 'images/combos/corn-caramel.webp', null, true, 10),
  ('drink-soda', 'Nước Ngọt Lớn', 35000, '01 ly nước ngọt lớn (Coca / Sprite / Fanta).', 'images/combos/drink-soda.webp', null, true, 11),
  ('drink-water', 'Nước Suối', 15000, '01 chai nước suối.', 'images/combos/drink-water.webp', null, true, 12),
  ('snack', 'Snack Khoai Tây', 20000, '01 gói snack khoai tây.', 'images/combos/snack-potato.webp', null, true, 13)
on conflict do nothing;

-- Thứ tự thực đơn: combo trước, món lẻ sau
update combos c set sort = v.sort from (values ('solo', 0), ('couple', 3), ('party', 6), ('family', 7), ('sausage', 14)) v(id, sort) where c.id = v.id;

-- Suất chiếu: mỗi rạp lệch giờ 0, 10 hoặc 20 phút
with chuong_trinh(tu, den, phong, gio, phim) as (values
  (date '2026-12-26', date '2026-12-30', 'Phòng 07', time '09:00', 'avengers-ngay-tan-the'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 07', time '12:00', 'avengers-ngay-tan-the'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 07', time '15:00', 'avengers-ngay-tan-the'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 07', time '18:00', 'avengers-ngay-tan-the'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 07', time '21:00', 'avengers-ngay-tan-the'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 08', time '09:00', 'pororo-lau-dai-banh-keo'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 08', time '10:40', 'dune-phan-ba'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 08', time '13:45', 'muong-thu-banh-quy'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 08', time '15:50', 'dune-phan-ba'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 08', time '19:00', 'dune-phan-ba'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 08', time '22:05', 'huyet-thong'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 09', time '09:15', 'muong-thu-banh-quy'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 09', time '11:20', 'jumanji-the-gioi-dao-chieu'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 09', time '14:00', 'jumanji-the-gioi-dao-chieu'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 09', time '16:40', 'phi-vu-bong-tuyet-vang'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 09', time '18:45', 'jumanji-the-gioi-dao-chieu'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 09', time '21:20', 'jumanji-the-gioi-dao-chieu'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 10', time '09:30', 'pororo-lau-dai-banh-keo'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 10', time '11:15', 'nguoi-mot-nha'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 10', time '13:45', 'huyet-thong'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 10', time '16:10', 'phi-vu-bong-tuyet-vang'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 10', time '18:10', 'huyet-thong'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 10', time '20:30', 'nguoi-mot-nha'),
  (date '2026-12-26', date '2026-12-30', 'Phòng 10', time '22:50', 'huyet-thong'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 07', time '09:00', 'avengers-ngay-tan-the'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 07', time '12:00', 'avengers-ngay-tan-the'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 07', time '15:00', 'avengers-ngay-tan-the'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 07', time '18:00', 'avengers-ngay-tan-the'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 07', time '21:00', 'avengers-ngay-tan-the'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 08', time '09:00', 'pororo-lau-dai-banh-keo'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 08', time '10:40', 'dune-phan-ba'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 08', time '13:45', 'muong-thu-banh-quy'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 08', time '15:50', 'dune-phan-ba'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 08', time '19:00', 'dune-phan-ba'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 08', time '22:05', 'huyet-thong'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 09', time '09:15', 'muong-thu-banh-quy'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 09', time '11:20', 'jumanji-the-gioi-dao-chieu'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 09', time '14:00', 'jumanji-the-gioi-dao-chieu'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 09', time '16:40', 'phi-vu-bong-tuyet-vang'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 09', time '18:45', 'jumanji-the-gioi-dao-chieu'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 09', time '21:20', 'jumanji-the-gioi-dao-chieu'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 10', time '09:30', 'pororo-lau-dai-banh-keo'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 10', time '11:15', 'nguoi-mot-nha'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 10', time '13:45', 'nguoi-me-xau'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 10', time '16:20', 'phi-vu-bong-tuyet-vang'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 10', time '18:20', 'nguoi-me-xau'),
  (date '2026-12-31', date '2026-12-31', 'Phòng 10', time '21:00', 'nguoi-me-xau'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 07', time '09:00', 'avengers-ngay-tan-the'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 07', time '12:00', 'avengers-ngay-tan-the'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 07', time '15:00', 'avengers-ngay-tan-the'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 07', time '18:00', 'avengers-ngay-tan-the'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 07', time '21:00', 'avengers-ngay-tan-the'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 08', time '09:00', 'angry-birds-3'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 08', time '11:10', 'dune-phan-ba'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 08', time '14:15', 'angry-birds-3'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 08', time '16:30', 'dune-phan-ba'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 08', time '19:35', 'dune-phan-ba'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 08', time '22:40', 'huyet-thong'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 09', time '09:15', 'muong-thu-banh-quy'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 09', time '11:20', 'jumanji-the-gioi-dao-chieu'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 09', time '14:00', 'angry-birds-3'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 09', time '16:10', 'nguoi-mot-nha'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 09', time '18:45', 'jumanji-the-gioi-dao-chieu'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 09', time '21:20', 'huyet-thong'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 10', time '09:30', 'pororo-lau-dai-banh-keo'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 10', time '11:15', 'nguoi-me-xau'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 10', time '14:00', 'tren-con-duong-moi'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 10', time '16:35', 'phi-vu-bong-tuyet-vang'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 10', time '18:55', 'nguoi-me-xau'),
  (date '2027-01-01', date '2027-01-07', 'Phòng 10', time '21:35', 'tren-con-duong-moi')
)
, rap as (select id, ((row_number() over (order by id) - 1) % 3) * 10 as lech from cinemas where active is not false)
insert into showtimes (movie_id, cinema_id, starts_at, format, room, active)
select c.phim, r.id, ((n.ngay::date + c.gio) + make_interval(mins => r.lech::int)) at time zone 'Asia/Ho_Chi_Minh', m.badge, c.phong, true
from chuong_trinh c
cross join lateral generate_series(c.tu, c.den, interval '1 day') n(ngay)
cross join rap r
join movies m on m.id = c.phim
where ((n.ngay::date + c.gio) + make_interval(mins => r.lech::int)) at time zone 'Asia/Ho_Chi_Minh' > now()
on conflict do nothing;

commit;
