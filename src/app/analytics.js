// Google Analytics, only for the public pages (landing and privacy policy). Do not import it on /kirish/,
// /kabinet/, /jamoalar/, /taklif/ or /admin/: their addresses can hold an access token or an invite code,
// and the pages show students' personal data. /maxfiylik/ promises this to visitors.
const ID = 'G-DY1KJEK5MY';

// Addresses are sent without the query and the #fragment. Only the utm_* labels of our own posts stay.
export function cleanUrl(address) {
  const u = new URL(address);
  const kept = [...u.searchParams].filter(([k]) => k.startsWith('utm_'));
  return u.origin + u.pathname + (kept.length ? '?' + new URLSearchParams(kept) : '');
}

export function startAnalytics() {
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); } // gtag.js reads `arguments`, not an array
  gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  // `set` and before `js`: this stream ignores settings given in `config` ("ignore duplicate instances of
  // on-page configuration"), and Google would then receive the full address.
  gtag('set', {
    page_location: cleanUrl(location.href),
    page_referrer: document.referrer ? cleanUrl(document.referrer) : '',
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  gtag('js', new Date());
  gtag('config', ID);

  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
  document.head.append(s);

  // How many visitors go on to register. For those already signed in the same buttons lead to /kabinet/.
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a[href="/kirish/"]');
    if (a) gtag('event', 'register_click', { button: a.id || a.className.split(' ')[0] });
  });
}

// Not on localhost or Vercel previews, so our own work does not count as visits.
if (location.hostname === 'usefscience.org') startAnalytics();
