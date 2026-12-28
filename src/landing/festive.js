/* USEF — New Year decorations of the main page: a garland on two seams, as ready pictures, and snow on the logo.
   Nothing is drawn by the processor, nothing moves and nothing answers to a touch, so even a weak phone does not notice them.
   Loaded by index.js only until 10 January. To remove it for good: delete this file, public/images/garland-*.webp and its lines in index.js. */

const css = document.createElement('style');
css.textContent = `.fest{position:relative;height:0;z-index:5;pointer-events:none}
.fest img{position:absolute;left:0;top:0;width:100%;height:auto;max-width:none;transform:translateY(-71.8%);opacity:0;transition:opacity .8s}.fest img.on{opacity:1}
.fest--turned{transform:scaleX(-1)}
@media (min-width:560px){.fest img{transform:translateY(-72.6%)}}
.hero{padding-bottom:calc(30vw + 24px)}@media (min-width:560px){.hero{padding-bottom:calc(14vw + 24px)}}
.wordmark__logo{overflow:visible;min-width:0}.fest-snow{animation:fest-in .8s both}@keyframes fest-in{from{opacity:0}}
.cta{padding-bottom:calc(max(120px,14vw) + 60px)}`;
document.head.append(css);

// the same picture on both seams, turned the other way on the second one; the second is loaded only when it is near
for (const [before, turned] of [['#intro', ''], ['.ftr', ' fest--turned']]) {
  const box = document.createElement('div'); box.className = 'fest' + turned; box.setAttribute('aria-hidden', 'true');
  box.innerHTML = '<picture><source media="(min-width:560px)" sizes="100vw" srcset="/images/garland-w.webp 1700w,/images/garland-x.webp 2600w"><img alt="" decoding="async" loading="lazy"></picture>';
  const img = box.querySelector('img'); img.onload = () => img.classList.add('on'); img.src = '/images/garland-s.webp';
  document.querySelector(before).before(box);
}

// snow on the letters, in the units of the logo, so it follows the logo at every width: [upper edge, lower edge, outline]
const CAPS = [
  [-40, 77, 'M2 57Q14 15 20 3Q26 -9 32 -18Q38 -27 45 -32Q51 -37 57 -37Q63 -38 69 -37Q75 -37 81 -38Q87 -40 94 -39Q100 -38 106 -35Q112 -33 118 -29Q124 -26 131 -19L137 -12L137 7Q124 9 118 9Q112 9 106 8Q100 7 94 6Q87 5 81 6Q75 6 69 7Q63 7 57 10Q51 12 45 16Q38 20 32 26Q26 31 20 38Q14 45 8 59L2 73Z'],
  [436, 500, 'M143 436Q155 441 161 442Q167 442 174 443Q180 443 186 445Q192 447 198 451Q204 454 210 455Q216 456 223 457Q229 458 235 458Q241 458 247 455Q253 451 260 445L266 438L266 447Q253 470 247 477Q241 483 235 488Q229 492 223 495Q216 497 210 499Q204 500 198 498Q192 496 186 493Q180 490 174 486Q167 482 161 478Q155 473 149 464L143 454Z'],
  [-31, 12, 'M272 -7Q284 -17 290 -20Q296 -24 302 -26Q308 -29 315 -30Q321 -31 327 -30Q333 -29 339 -28Q345 -27 352 -26Q358 -25 364 -22Q370 -20 376 -18Q382 -16 388 -13Q394 -11 398 -7L401 -4L401 8Q394 9 388 9Q382 9 376 8Q370 6 364 5Q358 4 352 4Q345 3 339 4Q333 4 327 6Q321 7 315 8Q308 9 302 9Q296 9 290 9Q284 8 278 6L272 3Z'],
  [-33, 99, 'M493 133Q505 86 511 73Q517 59 523 49Q529 38 536 29Q542 19 548 10Q554 1 560 -3Q566 -7 573 -12Q579 -18 585 -20Q591 -23 597 -26Q603 -29 609 -31Q615 -33 622 -33Q628 -33 634 -32Q640 -32 646 -29Q652 -27 659 -25Q665 -23 671 -21Q677 -20 683 -20Q689 -21 695 -21Q701 -21 708 -20Q714 -20 720 -21Q726 -22 732 -23Q738 -24 744 -23Q750 -22 757 -20Q763 -19 769 -17Q775 -15 781 -12Q787 -10 794 -7Q800 -5 806 -1Q812 2 818 5Q824 8 830 11Q836 13 843 16Q849 19 855 20Q861 21 867 26Q873 31 880 39Q886 46 892 56Q898 66 904 78Q910 89 916 105Q922 121 924 128L925 135L925 155Q922 145 916 132Q910 118 904 108Q898 98 892 91Q886 84 880 79Q873 74 867 69Q861 64 855 61Q849 58 843 53Q836 48 830 44Q824 39 818 35Q812 31 806 28Q800 25 794 24Q787 23 781 23Q775 23 769 22Q763 21 757 20Q750 18 744 16Q738 13 732 12Q726 10 720 10Q714 9 708 8Q701 7 695 8Q689 9 683 12Q677 15 671 15Q665 15 659 15Q652 14 646 13Q640 11 634 12Q628 13 622 15Q615 16 609 20Q603 24 597 28Q591 32 585 35Q579 37 573 41Q566 45 560 47Q554 49 548 54Q542 59 536 65Q529 71 523 79Q517 87 511 99Q505 111 499 132L493 152Z'],
  [-49, 12, 'M1027 -12Q1039 -26 1045 -30Q1051 -35 1058 -37Q1064 -39 1070 -39Q1076 -39 1082 -36Q1088 -34 1094 -32Q1100 -30 1107 -28Q1113 -26 1119 -24Q1125 -23 1131 -23Q1137 -23 1144 -23Q1150 -23 1156 -24Q1162 -25 1168 -26Q1174 -28 1180 -29Q1186 -30 1193 -31Q1199 -32 1205 -32Q1211 -32 1217 -31Q1223 -31 1229 -30Q1235 -30 1242 -29Q1248 -28 1254 -28Q1260 -28 1266 -28Q1272 -28 1279 -29Q1285 -30 1291 -32Q1297 -34 1303 -36Q1309 -38 1315 -40Q1321 -43 1328 -45Q1334 -47 1340 -48Q1346 -49 1352 -46Q1358 -43 1365 -38Q1371 -33 1377 -27Q1383 -21 1386 -15L1389 -9L1389 11Q1383 7 1377 6Q1371 4 1365 4Q1358 3 1352 4Q1346 4 1340 5Q1334 6 1328 7Q1321 8 1315 9Q1309 9 1303 9Q1297 8 1291 7Q1285 6 1279 5Q1272 4 1266 4Q1260 3 1254 4Q1248 5 1242 6Q1235 7 1229 8Q1223 9 1217 9Q1211 9 1205 8Q1199 7 1193 6Q1186 4 1180 4Q1174 3 1168 4Q1162 4 1156 5Q1150 6 1144 7Q1137 8 1131 9Q1125 9 1119 9Q1113 8 1107 7Q1100 5 1094 4Q1088 3 1082 3Q1076 3 1070 4Q1064 5 1058 6Q1051 7 1045 8Q1039 9 1033 9L1027 8Z'],
  [-42, 12, 'M1466 -8Q1478 -25 1484 -29Q1490 -33 1497 -35Q1503 -38 1509 -38Q1515 -38 1521 -36Q1527 -34 1533 -32Q1539 -30 1546 -28Q1552 -26 1558 -24Q1564 -23 1570 -22Q1576 -21 1582 -21Q1588 -22 1595 -23Q1601 -24 1607 -25Q1613 -27 1619 -28Q1625 -29 1632 -30Q1638 -32 1644 -32Q1650 -33 1656 -33Q1662 -33 1668 -32Q1674 -32 1681 -31Q1687 -31 1693 -30Q1699 -30 1705 -30Q1711 -30 1718 -31Q1724 -32 1730 -33Q1736 -34 1742 -36Q1748 -38 1754 -40Q1760 -42 1767 -41Q1773 -40 1779 -37Q1785 -34 1791 -28Q1797 -23 1800 -18L1803 -13L1803 4Q1797 5 1791 7Q1785 8 1779 9Q1773 9 1767 9Q1760 9 1754 8Q1748 6 1742 5Q1736 4 1730 4Q1724 3 1718 4Q1711 4 1705 5Q1699 6 1693 8Q1687 9 1681 9Q1674 9 1668 9Q1662 8 1656 7Q1650 5 1644 4Q1638 3 1632 3Q1625 3 1619 4Q1613 5 1607 7Q1601 8 1595 9Q1588 9 1582 9Q1576 9 1570 8Q1564 6 1558 5Q1552 4 1546 4Q1539 3 1533 4Q1527 4 1521 6Q1515 7 1509 8Q1503 9 1497 9Q1490 9 1484 9Q1478 8 1472 8L1466 8Z'],
];
document.querySelector('.wordmark__logo').insertAdjacentHTML('beforeend', `<g class="fest-snow">${CAPS.map(([y, to, d], i) =>
  `<linearGradient id="fest-${i}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y}" y2="${to}"><stop stop-color="#fff"/><stop offset=".45" stop-color="#eaf1f8"/><stop offset="1" stop-color="#b4c5d8"/></linearGradient>
  <path d="${d}" transform="translate(0 7)" fill="rgba(70,92,120,.38)"/><path d="${d}" fill="url(#fest-${i})"/>`).join('')}</g>`);
