/* YJ screens: receipts-payments
   Receipts, Payments, PDC / Cheque Register.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ;
  YJ.screen('finance/receipts', { title: 'Receipts', render: YJ.comingSoon });
  YJ.screen('finance/payments', { title: 'Payments', render: YJ.comingSoon });
  YJ.screen('finance/cheques', { title: 'PDC / Cheque Register', render: YJ.comingSoon });
})();
