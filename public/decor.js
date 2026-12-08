'use strict';
// Чимэглэл: неон шугаман зургаар бүжигчин, тайзны гэрэл, коктейль. Касс, нэвтрэх дэлгэц, QR цэсний ард харагдана.
(() => {
  const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Гурван байрлал (A: шонгоос зүүгдсэн, B: хойш гэдийж хөлөө өргөсөн, C: доош суусан) хооронд жигд шилжиж бүжиглэнэ.
  const POSE = {
    hair: ['M138 108 q24 8 26 36 q2 16 -8 28', 'M152 118 q26 14 22 44 q-2 16 -14 24', 'M132 142 q20 2 26 26 q4 16 -2 30'],
    arm1: ['M121 140 Q112 108 101 80', 'M130 146 Q118 112 101 84', 'M116 172 Q108 130 101 96'],
    arm2: ['M124 146 Q150 152 174 130', 'M134 152 Q162 176 178 198', 'M118 178 Q142 176 158 152'],
    body: ['M121 138 Q152 176 134 216', 'M130 144 Q162 182 132 218', 'M116 170 Q142 208 126 246'],
    leg1: ['M134 216 Q114 224 97 242 Q104 268 126 284', 'M132 218 Q112 222 97 236 Q100 262 118 286', 'M126 246 Q104 250 97 268 Q108 296 128 306'],
    leg2: ['M134 216 Q156 272 142 330', 'M132 218 Q170 236 188 192', 'M126 246 Q164 262 148 322'],
  };
  const HEAD = [[128, 116], [141, 126], [122, 150]];
  const seq = a => [a[0], a[1], a[0], a[2], a[0]].join(';');
  const anim = (attr, vals, begin) => still ? '' : `<animate attributeName="${attr}" dur="7s" begin="${begin}" repeatCount="indefinite" values="${seq(vals)}" keyTimes="0;.25;.5;.75;1" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"/>`;
  const part = (k, begin, cls = '') => `<path ${cls ? `class="${cls}"` : ''} d="${POSE[k][0]}">${anim('d', POSE[k], begin)}</path>`;
  const dancer = (cls = '', begin = '0s') => `<svg class="dancer ${cls}" viewBox="0 0 200 420" aria-hidden="true">
    <line class="pole" x1="100" y1="0" x2="100" y2="420"/>
    <g class="bob"><g class="fig">
      ${part('hair', begin, 'hair')}
      <circle cx="128" cy="116" r="13">${anim('cx', HEAD.map(h => h[0]), begin)}${anim('cy', HEAD.map(h => h[1]), begin)}</circle>
      ${part('arm1', begin)}${part('arm2', begin)}${part('body', begin)}${part('leg1', begin)}${part('leg2', begin)}
    </g></g></svg>`;
  window.DANCER = dancer;
  const glass = `<svg class="neon-ic glass" viewBox="0 0 60 80" aria-hidden="true"><path d="M6 8 H54 L30 40 Z M30 40 V70 M16 72 H44 M38 8 L48 0"/><circle cx="36" cy="20" r="3"/></svg>`;
  const heart = `<svg class="neon-ic heart" viewBox="0 0 60 56" aria-hidden="true"><path d="M30 52 C8 36 2 24 6 14 C10 4 24 4 30 16 C36 4 50 4 54 14 C58 24 52 36 30 52 Z"/></svg>`;
  const star = c => `<svg class="neon-ic star ${c}" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 3 L24 16 L37 20 L24 24 L20 37 L16 24 L3 20 L16 16 Z"/></svg>`;
  let el = document.getElementById('decor');
  if (!el) { el = document.createElement('div'); el.id = 'decor'; document.body.insertBefore(el, document.body.firstChild); }
  el.innerHTML = `<i class="beam b1"></i><i class="beam b2"></i><i class="beam b3"></i><i class="floor"></i>${dancer('dl')}${dancer('dr', '-3.5s')}${glass}${heart}${star('s1')}${star('s2')}${star('s3')}`;
})();
