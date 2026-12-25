/* YJ screens: inventory
   Raw Material, Finish Stock, Sample / Approval, Physical Stock Check.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ;
  YJ.screen('inventory/raw', { title: 'Raw Material', render: YJ.comingSoon });
  YJ.screen('inventory/finish', { title: 'Finish Stock', render: YJ.comingSoon });
  YJ.screen('inventory/samples', { title: 'Sample / Approval', render: YJ.comingSoon });
  YJ.screen('inventory/stock-check', { title: 'Physical Stock Check', render: YJ.comingSoon });
})();
