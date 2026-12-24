// js/account-bank.js - Đợt 16: mục "Tài khoản nhận hoàn tiền" của account.html (API: /api/auth?action=bank…)
// Số tài khoản chỉ nằm trên trang này lúc đang mở, không ghi vào localStorage.
let BANK = null;
const bk = (id) => document.getElementById(id);
const maskNumber = (s) => '•••• ' + String(s).slice(-4);

function showBank() {
  bk('bank-loading').hidden = true;
  bk('bank-saved').hidden = !BANK;
  bk('bank-form').hidden = !!BANK;
  bk('btn-cancel-bank').hidden = true;
  if (!BANK) return;
  bk('bk-v-bank').textContent = BANK.bank_name;
  bk('bk-v-number').textContent = maskNumber(BANK.acc_number);
  bk('bk-v-name').textContent = BANK.acc_name;
  bk('bk-v-at').textContent = new Date(BANK.updated_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}

function editBank() {
  hideMsg('bank-msg');
  bk('bk-bank').value = BANK.bank_name;
  bk('bk-number').value = BANK.acc_number;
  bk('bk-name').value = BANK.acc_name;
  bk('bk-password').value = '';
  bk('bank-saved').hidden = true;
  bk('bank-form').hidden = false;
  bk('btn-cancel-bank').hidden = false;
  bk('bk-bank').focus();
}

async function saveBank() {
  const btn = bk('btn-save-bank');
  const number = bk('bk-number').value.replace(/[\s.-]/g, '');
  if (!/^\d{6,20}$/.test(number)) { showMsg('bank-msg', 'Số tài khoản chỉ gồm 6–20 chữ số', false); return bk('bk-number').focus(); }
  btn.disabled = true;
  try {
    const r = await BetaAuth.call('bank_save', { method: 'POST', body: { bank_name: bk('bk-bank').value, acc_number: number, acc_name: bk('bk-name').value, password: bk('bk-password').value } });
    BANK = r.account;
    bk('bank-form').reset();
    showBank();
    showMsg('bank-msg', 'Đã lưu tài khoản nhận hoàn tiền.' + (r.applied.length ? ' Khoản hoàn của đơn ' + r.applied.join(', ') + ' sẽ được chuyển vào tài khoản này.' : ''), true);
    if (r.applied.length) loadOrders();
  } catch (e) {
    showMsg('bank-msg', e.message, false);
  } finally {
    btn.disabled = false;
  }
}

async function deleteBank() {
  if (!confirm('Xóa tài khoản nhận hoàn tiền? Khoản hoàn đang xử lý vẫn được chuyển vào tài khoản đã ghi trong hồ sơ.')) return;
  try {
    await BetaAuth.call('bank_delete', { method: 'POST' });
    BANK = null;
    showBank();
    showMsg('bank-msg', 'Đã xóa tài khoản nhận hoàn tiền.', true);
  } catch (e) { showMsg('bank-msg', e.message, false); }
}

(async function () {
  bk('bk-bank').append(...BETA_BANKS.map((b) => new Option(b, b)));
  bk('bank-form').addEventListener('input', () => hideMsg('bank-msg'));
  if (!BetaAuth.isLoggedIn()) return; // js/account.js chuyển sang trang đăng nhập
  try {
    BANK = (await BetaAuth.call('bank')).account;
    showBank();
  } catch (e) { bk('bank-loading').textContent = 'Chưa tải được tài khoản nhận hoàn tiền: ' + e.message; }
})();
