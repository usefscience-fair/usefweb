import './patterns.js';
import './main.js';
import '../app/analytics.js';
import { festive } from '../app/cursors.js';

// New Year garland: ready pictures, nothing moves. Not even loaded after 10 January.
if (festive) {
  const dress = () => import('./festive.js').catch(e => console.warn('festive', e));
  document.fonts.ready.then(() => (window.requestIdleCallback ? requestIdleCallback(dress, { timeout: 1500 }) : setTimeout(dress, 300)));
}
