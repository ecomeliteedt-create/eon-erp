/* YJ screens: masters-items
   Item Masters, Ledger & Groups, Other Masters.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ;
  YJ.screen('settings/items', { title: 'Item Masters', render: YJ.comingSoon });
  YJ.screen('settings/ledgers', { title: 'Ledger & Groups', render: YJ.comingSoon });
  YJ.screen('settings/masters', { title: 'Other Masters', render: YJ.comingSoon });
})();
