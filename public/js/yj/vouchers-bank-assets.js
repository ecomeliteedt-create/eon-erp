/* YJ screens: vouchers-bank-assets
   Journal / Contra / Expense, Bank Import, Fixed Assets.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ;
  YJ.screen('finance/vouchers', { title: 'Journal / Contra / Expense', render: YJ.comingSoon });
  YJ.screen('finance/bank', { title: 'Bank Import', render: YJ.comingSoon });
  YJ.screen('finance/assets', { title: 'Fixed Assets', render: YJ.comingSoon });
})();
