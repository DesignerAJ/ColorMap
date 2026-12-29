/* regions.js 의 SIDO_META·SIDO_GEO 에 시도 통합(lib/sido-merge.mjs)을 반영한다.

   regions.js 는 첫 화면부터 쓰는 저해상도 시도 경계다 — 시도 탭을 열면 sido-hires.json 으로
   갈아끼우지만, 받기 전에도 색칠이 되고 **색칠 키(시도 이름)를 두 벌이 공유한다.**
   한쪽만 통합하면 고해상도가 도착하는 순간 칠해 둔 '광주광역시' 가 지도에서 사라진다.

   합치는 법: 광역시는 도 안에 박혀 있고 regions.js 에서 도 쪽 구멍과 광역시 외곽이
   **꼭짓점까지 같다**(광주 48점 = 전남 구멍 48점). 그래서 합집합을 구할 필요 없이
   그 구멍을 지우고 광역시 폴리곤을 빼면 된다. 맞는 구멍이 없으면 폴리곤을 그대로 덧붙인다
   (맞닿아 있지 않은 두 시도를 합칠 때 — 그래도 한 색으로 칠해지는 데는 문제가 없다).

   카메라(c·z)는 더 넓게 비추던 쪽(줌이 낮은 쪽)을 물려받는다 — build-kr-admin1 과 같다.
   두 번 돌려도 결과가 같다 (이미 통합 이름이면 건드릴 게 없다).

   실행: node recorder/tools/build-regions-sido.mjs
*/
import fs from 'node:fs';
import { SIDO_MERGE, SIDO_SHORT, SIDO_COUNT, mergedSido } from './lib/sido-merge.mjs';

const FILE = 'recorder/js/data/regions.js';
const src = fs.readFileSync(FILE, 'utf8');

const grab = (name) => {
  const m = src.match(new RegExp(`^const ${name} = (.*);$`, 'm'));
  if (!m) throw new Error(`${name} 를 못 찾음`);
  return { line: m[0], value: JSON.parse(m[1]) };
};
const META = grab('SIDO_META');
const GEO = grab('SIDO_GEO');

// ── SIDO_META ──
const meta = [];
for (const s of META.value) {
  const n = mergedSido(s.n);
  const had = meta.find((m) => m.n === n);
  if (!had) { meta.push(n === s.n ? s : { n, s: SIDO_SHORT[n] || s.s, c: s.c, z: s.z }); continue; }
  if (s.z < had.z) { had.c = s.c; had.z = s.z; }
}

// ── SIDO_GEO ──
const polysOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
const ringKey = (r) => r.slice(0, -1).map((p) => p.join(',')).sort().join(';');

const feats = [];
for (const f of GEO.value.features) {
  const n = mergedSido(f.properties.name);
  if (n === f.properties.name) { feats.push(f); continue; }   // 통합과 무관한 시도는 손대지 않는다
  const had = feats.find((g) => g.properties.name === n);
  const polys = polysOf(f.geometry).map((p) => p.map((r) => r.slice()));
  if (!had) {
    feats.push({ ...f, properties: { name: n, short: SIDO_SHORT[n] || f.properties.short },
                 geometry: { type: 'MultiPolygon', coordinates: polys } });
    continue;
  }
  /* 한쪽 폴리곤의 바깥 링이 다른 쪽의 구멍과 같으면 그 구멍을 메운다 (= 둘 다 지운다) */
  const all = had.geometry.coordinates.concat(polys);
  const outerKeys = new Map(all.map((p, i) => [ringKey(p[0]), i]));
  const drop = new Set();
  let filled = 0;
  for (const p of all) {
    for (let h = p.length - 1; h >= 1; h--) {
      const i = outerKeys.get(ringKey(p[h]));
      if (i === undefined || all[i] === p || all[i].length > 1) continue;   // 구멍 있는 폴리곤은 메울 조각이 아니다
      p.splice(h, 1); drop.add(i); filled++;
    }
  }
  had.geometry.coordinates = all.filter((_, i) => !drop.has(i));
  console.log(`  ${n}: ${f.properties.name} 합침 — 구멍 ${filled}개 메움`);
}
for (const f of feats) {
  const c = f.geometry.coordinates;
  if (f.geometry.type === 'MultiPolygon' && c.length === 1) f.geometry = { type: 'Polygon', coordinates: c[0] };
}

if (meta.length !== SIDO_COUNT) throw new Error(`SIDO_META 가 ${meta.length}개 — ${SIDO_COUNT}개여야 한다`);
if (feats.length !== SIDO_COUNT) throw new Error(`SIDO_GEO 가 ${feats.length}개 — ${SIDO_COUNT}개여야 한다`);
const left = Object.keys(SIDO_MERGE).filter((n) => meta.some((m) => m.n === n) || feats.some((f) => f.properties.name === n));
if (left.length) throw new Error(`통합됐는데 남아 있다: ${left.join(', ')}`);

const out = src
  .replace(META.line, () => `const SIDO_META = ${JSON.stringify(meta)};`)
  .replace(GEO.line, () => `const SIDO_GEO = ${JSON.stringify({ ...GEO.value, features: feats })};`);
fs.writeFileSync(FILE, out);
console.log(`regions.js: 시도 ${meta.length}개`);
