/* YJ screens: jobwork
   Job Out, Job Receive, Jobber Bills.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ;
  YJ.screen('job/out', { title: 'Job Out', render: YJ.comingSoon });
  YJ.screen('job/receive', { title: 'Job Receive', render: YJ.comingSoon });
  YJ.screen('job/bills', { title: 'Jobber Bills', render: YJ.comingSoon });
})();
