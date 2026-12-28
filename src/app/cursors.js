/* USEF — New Year cursors on every page, and the date when all New Year decorations switch themselves off: after 10 January (Tashkent).
   To remove them for good: delete this file, src/styles/cursors.css, src/cursors and the lines that load this file
   (src/app/ui.js, maxfiylik/index.html); the garland is src/landing/festive.js with its lines in src/landing/index.js. */
export const festive = Date.now() < Date.parse('2027-01-11T00:00:00+05:00');

if (festive && matchMedia('(any-pointer: fine)').matches) import('../styles/cursors.css').catch(e => console.warn('cursors', e));
