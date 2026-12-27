// js/betabot-boot.js - Nút BetaBot nổi ở mọi trang khách và bộ nạp trễ của agent.
// Trang mở lần đầu chỉ tải file nhỏ này; phần còn lại (công cụ, bộ não, khung chat) tải khi khách bấm nút,
// hoặc khi đang có việc dở từ trang trước (sessionStorage BETABOT_V2) để BetaBot làm tiếp ngay.
(function () {
  'use strict';
  if (window.BetaBotBoot || /\/admin(\.html)?$/.test(location.pathname)) return;
  var ROOT = (function () { try { return new URL('../', document.currentScript.src).href; } catch (e) { return location.origin + '/'; } })();
  var KEY = 'BETABOT_V2', loading = null;
  var en = !!(window.BetaI18n && window.BetaI18n.lang === 'en');

  function script(src) {
    return new Promise(function (ok, no) {
      var s = document.createElement('script');
      s.src = ROOT + src; s.onload = ok; s.onerror = function () { no(new Error('Không tải được ' + src)); };
      document.head.appendChild(s);
    });
  }
  function css() {
    return new Promise(function (ok) {
      if (document.querySelector('link[href$="css/betabot.css"]')) return ok();
      var l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = ROOT + 'css/betabot.css'; l.onload = ok; l.onerror = ok;
      document.head.appendChild(l);
    });
  }
  // Trang nào thiếu thư viện dùng chung thì nạp thêm, đúng thứ tự phụ thuộc
  function load() {
    if (loading) return loading;
    var need = [];
    if (!window.BetaAuth) need.push('auth-client.js');
    if (!window.BetaCatalog) need.push('catalog.js');
    if (!window.Pay) need.push('pay-client.js');
    need.push('js/betabot-tools-def.js', 'js/betabot-privacy.js', 'js/betabot-tools.js', 'js/betabot-nlu.js', 'js/betabot-plan.js', 'js/betabot-brain.js', 'js/betabot-voice.js', 'js/betabot-agent.js');
    loading = Promise.all([css(), need.reduce(function (p, src) { return p.then(function () { return script(src); }); }, Promise.resolve())])
      .then(function () { return window.BetaBot; });
    loading.catch(function () { loading = null; });
    return loading;
  }
  function open(text) {
    return load().then(function (b) { b.open(text); }).catch(function () { location.href = ROOT + 'betabot.html'; });
  }
  window.BetaBotBoot = { load: load, open: open };

  function saved() { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function start() {
    var inline = document.getElementById('betabot-inline');
    if (!inline) {
      var fab = document.querySelector('.betabot-fab');
      if (!fab) {
        fab = document.createElement('a');
        fab.href = ROOT + 'betabot.html';
        fab.className = 'betabot-fab';
        fab.setAttribute('data-no-i18n', '');
        fab.setAttribute('aria-label', en ? 'Chat with BetaBot' : 'Chat với BetaBot');
        fab.innerHTML = '<img src="' + ROOT + 'images/betabot-avatar.webp" alt="" width="40" height="40"><span class="betabot-fab-label">' + (en ? 'Ask BetaBot' : 'Nhờ BetaBot') + '</span>';
        document.body.appendChild(fab);
      }
      fab.addEventListener('click', function (e) { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); open(); });
    }
    var s = saved();
    if (inline || (s && (s.open || s.phase !== 'idle'))) load().then(function (b) { b.resume(); }).catch(function () { /* mất mạng: nút vẫn dẫn tới trang BetaBot */ });
  }
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
})();
