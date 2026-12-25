/* YJ screens: purchase-bills
   Pending Weaver Bills, Grey Return / Debit Note.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ;
  YJ.screen('purchase/bills', { title: 'Pending Weaver Bills', render: YJ.comingSoon });
  YJ.screen('purchase/returns', { title: 'Grey Return / Debit Note', render: YJ.comingSoon });
})();
