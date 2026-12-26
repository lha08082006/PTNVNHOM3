// js/betabot.js - mã của betabot.html: khung chat cỡ lớn, cùng cuộc trò chuyện với nút BetaBot ở các trang khác.
// Vòng lặp agent ở js/betabot-agent.js. Trang chỉ lo nút "Việc hay cần" và liên kết sâu:
//   betabot.html?order=BC...  hỏi ngay về đơn đó     betabot.html?ref=<mã giao dịch>  báo đã chuyển tiền mà chưa có vé
const ASK = {
  book: ['Đặt vé giúp mình', 'Book tickets for me'],
  paid: ['Đã trả tiền mà chưa có vé', 'I paid but have no ticket'],
  refund: ['Tiền hoàn của mình tới đâu rồi?', 'Where is my refund?'],
  cancel: ['Hủy vé giúp mình', 'Cancel my ticket'],
  complaint: ['Mình muốn khiếu nại', 'I want to make a complaint']
};
const isEn = () => !!(window.BetaI18n && BetaI18n.lang === 'en');
function betabotAsk(what) { return BetaBotBoot.load().then(() => BetaBot.open(ASK[what][isEn() ? 1 : 0])); }

window.addEventListener('load', () => {
  const p = new URLSearchParams(location.search), order = (p.get('order') || '').replace(/[^\w-]/g, ''), ref = (p.get('ref') || '').replace(/[^\w-]/g, '');
  if (!order && !ref) return;
  // Bỏ tham số để tải lại trang không hỏi lại lần nữa
  history.replaceState(null, '', location.pathname);
  const text = order ? (isEn() ? 'Check order ' : 'Kiểm tra đơn ') + order : ASK.paid[isEn() ? 1 : 0];
  BetaBotBoot.load().then(() => BetaBot.open(text)).catch(() => { location.href = 'support.html' + (order ? '?order=' + encodeURIComponent(order) : ''); });
});
