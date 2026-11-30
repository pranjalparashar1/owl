/**
 * 2.1.2.3: links out of Owl (Wikipedia, Google, OpenStreetMap).
 *
 * In a Home Screen app on iOS, a target=_blank link opens the in-app Safari sheet over Owl, and
 * coming back from it can leave the app frozen: a long-standing WebKit fault in standalone web
 * apps (WebKit bugs 256280 and 259492; Apple forums 658613 and 687531). So on iOS 17 and later,
 * where the x-safari-https scheme exists, the page goes to Safari itself instead. Owl is then
 * simply in the background, like any app switch, and comes back as it was.
 * Everywhere else (a Safari tab, other browsers, older iOS) the link opens a new tab as before.
 */
function iosMajor(): number {
  const m = /OS (\d+)_\d+(?:_\d+)? like Mac OS X/.exec(navigator.userAgent);
  return m ? Number(m[1]) : 0;
}

function isIosHomeScreenApp(): boolean {
  return (navigator as { standalone?: boolean }).standalone === true;
}

export function externalLink(url: string): { href: string; target?: '_blank'; rel?: string } {
  if (isIosHomeScreenApp() && iosMajor() >= 17 && /^https?:\/\//.test(url)) return { href: `x-safari-${url}` };
  return { href: url, target: '_blank', rel: 'noopener noreferrer' };
}
