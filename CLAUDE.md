# Notes for developers

## Company menu bar rule

Owner's standing rule: every company's module uses the same second menu bar and the same Search / notification bell / Sign out
buttons as EDP, in the same position, size, colours and behaviour, on laptop and phone. Do not build a new header, bar or
button style for a company.

Reuse:

- Search, bell, Sign out: `.topbar .who` in `public/index.html` (`#searchBtn`, `#bell`, `#outBtn`). They are global: never copy them.
- Menu bar: build one element with your items, then your tools (period dropdown, one Settings button) and call
  `companyBar('<company>', element)` (`public/js/core.js`). It puts it in the second row with the classes `tabs card comenu`;
  the look comes from `.tabs`, `.setbtn` and `.comenu` in `public/css/app.css`. Third row (sub-menu): `.stknav`.
  Example: `build()` in `public/js/yj/shell.js`.
- Search: add `PAL_CO.<company> = async q => [{ ic, t, s, go }]` (the window is in `public/js/extras.js`). Return only what that
  company's user may see. Example: `public/js/yj-boot.js` and `YJ.find` in `shell.js`, with `GET /api/yj/search` in `yj/index.js`.
- Phone: add the company's bottom-bar button in `#bnav` and list it in the hook in `public/js/edp.js` (same rule as EDP's).
- A company that has no screens yet gets the top buttons only; do not invent a menu for it.

Check: `node tests/yj-menubar.browser.mjs`.
