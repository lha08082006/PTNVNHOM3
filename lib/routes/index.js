// lib/routes/index.js - Bảng định tuyến API dùng chung cho Vercel (api/[route].js) và server local (server.js).
// Gói Hobby của Vercel chỉ cho tối đa 12 Serverless Function mỗi lần deploy, nên toàn bộ API
// được gom vào MỘT function: /api/<tên> → ROUTES[<tên>]. Thêm API mới: tạo lib/routes/<tên>.js rồi khai báo ở đây.
const ROUTES = {
  'auth': require('./auth'),
  'catalog': require('./catalog'),
  'orders': require('./orders'),
  'create-order': require('./create-order'),
  'order-status': require('./order-status'),
  'order-action': require('./order-action'),
  'sepay-webhook': require('./sepay-webhook'),
  'reconcile': require('./reconcile'),
  'refund': require('./refund'),
  'report-issue': require('./report-issue'),
  'support': require('./support'),
  'member': require('./member'),
  'events': require('./events'),
  'pay': require('./pay'),
  'invoice': require('./invoice'),
  'health': require('./health'),
  'movie-page': require('./movie-page'),
  'seats': require('./seats'),
  'cron': require('./cron'),
  'admin': require('./admin'),
  'simulate-payment': require('./simulate-payment'),
  'sitemap': require('./sitemap'),
  'agent': require('./agent')
};

// Nạp tham số hệ thống và combo (Đợt 12) trước mỗi API; có bộ nhớ đệm 30 giây nên hầu như không thêm thời gian chờ
const wrapped = new Map();
function withSettings(handler) {
  if (!wrapped.has(handler)) wrapped.set(handler, async (req, res) => { await require('../settings').ensure(); return handler(req, res); });
  return wrapped.get(handler);
}

const routeOf = (name) => (Object.prototype.hasOwnProperty.call(ROUTES, name) ? withSettings(ROUTES[name]) : null);

module.exports = { ROUTES, routeOf };
