/* YJ screens: tax
   GST, TDS, MSME.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ;
  YJ.screen('finance/gst', { title: 'GST', render: YJ.comingSoon });
  YJ.screen('finance/tds', { title: 'TDS', render: YJ.comingSoon });
  YJ.screen('finance/msme', { title: 'MSME', render: YJ.comingSoon });
})();
