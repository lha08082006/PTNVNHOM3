// js/trailer.js - khung xem trailer dùng chung cho trang chủ và trang phim (Đợt C giao diện).
// Link lấy từ dữ liệu phim: Quản lý sửa ở admin > Danh mục > Phim > Trailer; phim có sẵn trong catalog.js đã có link mặc định.
// Nút mở trailer chỉ cần data-trailer="<link YouTube>" và data-title="<tên phim>", không phải gắn sự kiện riêng.
(function () {
  'use strict';
  let dlg = null;

  // Nhận mọi dạng link YouTube hoặc mã video 11 ký tự
  function videoId(input) {
    const s = String(input || '').trim();
    if (/^[\w-]{11}$/.test(s)) return s;
    const m = s.match(/(?:youtu\.be\/|(?:[a-zA-Z0-9-]+\.)?youtube(?:-nocookie)?\.com\/(?:embed\/|v\/|shorts\/|watch\?v=|watch\?.+&v=))([\w-]{11})/);
    return m ? m[1] : '';
  }

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'trailer';
    dlg.setAttribute('aria-labelledby', 'trailer-title');
    dlg.innerHTML = '<div class="trailer-head"><h2 id="trailer-title"></h2><button type="button" class="trailer-close" aria-label="Đóng trailer"><i class="ph-x" aria-hidden="true"></i></button></div>' +
      '<div class="trailer-video"></div>' +
      '<div class="trailer-foot"><span>Video không phát được?</span><a target="_blank" rel="noopener noreferrer">Xem trên YouTube</a></div>';
    dlg.querySelector('.trailer-close').onclick = () => dlg.close();
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });   // bấm ra ngoài khung
    dlg.addEventListener('close', () => { dlg.querySelector('.trailer-video').innerHTML = ''; });   // gỡ video để tắt tiếng ngay
    document.body.appendChild(dlg);
  }

  window.openTrailer = function (url, title) {
    const id = videoId(url);
    if (!id) return;
    if (!dlg) build();
    dlg.querySelector('#trailer-title').textContent = title || 'Trailer';
    dlg.querySelector('.trailer-foot a').href = 'https://www.youtube.com/watch?v=' + id;
    const f = document.createElement('iframe');
    f.src = 'https://www.youtube.com/embed/' + id + '?autoplay=1&rel=0&playsinline=1' + (/^http/.test(location.protocol) ? '&origin=' + encodeURIComponent(location.origin) : '');
    f.title = 'Trailer ' + (title || '');
    f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    dlg.querySelector('.trailer-video').replaceChildren(f);
    dlg.showModal();
  };

  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-trailer]');
    if (b) window.openTrailer(b.getAttribute('data-trailer'), b.getAttribute('data-title'));
  });
})();
