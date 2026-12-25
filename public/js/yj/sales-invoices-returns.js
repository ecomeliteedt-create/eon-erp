/* YJ screens: sales-invoices-returns
   Sales Invoices (Tax Invoice), Sale Returns / Credit Note.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ;
  YJ.screen('sales/invoices', { title: 'Sales Invoices (Tax Invoice)', render: YJ.comingSoon });
  YJ.screen('sales/returns', { title: 'Sale Returns / Credit Note', render: YJ.comingSoon });
})();
