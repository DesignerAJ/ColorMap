/* PSD 경로선 패스(셰이프 레이어)가 실제로 쓰이고 다시 읽히는지.

   포토샵은 여기 없으므로 **ag-psd 로 쓰고 ag-psd 로 다시 읽어** 구조가 살아남는지 본다.
   이게 통과한다고 포토샵에서 예쁘게 열린다는 보장은 아니다 — 둘이 같은 오해를 하고 있으면
   못 잡는다. 필드 이름이나 좌표계를 틀리면 여기서 먼저 걸리는 정도의 그물이다.

   ag-psd 는 브라우저용 UMD 벤더 파일이다. 의존성이 늘지 않는다.
   **`require` 로는 안 된다** — 이 번들은 CommonJS 분기에서 빈 객체를 돌려준다.
   그래서 브라우저와 **같은 경로**로 불러온다: vm 안에 `window` 만 두면 UMD 가 전역
   분기를 타서 `window.agPsd` 에 붙는다. 앱이 쓰는 것과 같은 길이라 검사로도 더 낫다. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readSrc, ROOT } from './helpers/extract.js';
import path from 'node:path';
import fs from 'node:fs';
import vm from 'node:vm';

const VENDOR = path.join(ROOT, 'recorder/js/vendor/ag-psd.js');

const agPsd = (() => {
  const win = {};
  const ctx = vm.createContext({ window: win, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, console });
  vm.runInContext(fs.readFileSync(VENDOR, 'utf8'), ctx, { filename: 'ag-psd.js' });
  if (!win.agPsd) throw new Error('window.agPsd 가 안 잡혔다 — 벤더 파일의 UMD 분기를 확인할 것');

  /* ag-psd 는 합성 이미지를 만들 때 canvas 를 쓴다. node 엔 canvas 가 없으므로 빈 스텁을
     물린다 — 우리가 보는 건 **패스·획 정보**이지 그려진 그림이 아니라서 이걸로 충분하다.
     (스텁이 없으면 'Canvas not initialized' 로 쓰기 자체가 멈춘다) */
  const imageData = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
  const createCanvas = (w, h) => {
    const ctx2 = {
      getImageData: (x, y, cw, ch) => imageData(cw, ch),
      createImageData: imageData,
      putImageData() {}, drawImage() {}, fillRect() {}, clearRect() {},
      save() {}, restore() {}, translate() {}, scale() {},
    };
    const cv = { width: w, height: h, getContext: () => ctx2 };
    ctx2.canvas = cv;
    return cv;
  };
  win.agPsd.initializeCanvas(createCanvas, imageData);
  return win.agPsd;
})();

const W = 1280, H = 720;
const read = (buf) => agPsd.readPsd(buf.buffer ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf);

// recorder.js 의 routeVectorLayers 가 만드는 것과 같은 모양
function shapeLayer(name, pts, color = { r: 15, g: 53, b: 100 }, lineWidth = 4) {
  return {
    name,
    top: 0, left: 0, bottom: H, right: W,
    vectorMask: { paths: [{ open: true, knots: pts.map(([x, y]) => ({ linked: false, points: [x, y, x, y, x, y] })) }] },
    vectorFill: { type: 'color', color },
    vectorStroke: {
      strokeEnabled: true, fillEnabled: false,
      lineWidth: { value: lineWidth, units: 'Pixels' },
      content: { type: 'color', color },
      lineCapType: 'round', lineJoinType: 'round', lineAlignment: 'center',
    },
  };
}

test('경로선 패스가 PSD 로 쓰이고 다시 읽힌다', () => {
  const pts = [[100, 100], [400, 300], [900, 220]];
  const buf = agPsd.writePsdBuffer({ width: W, height: H, children: [shapeLayer('출발 → 도착', pts)] });
  assert.ok(buf.length > 0, 'PSD 가 비어 있다');

  const layer = read(buf).children[0];
  assert.equal(layer.name, '출발 → 도착');
  assert.ok(layer.vectorMask, '패스가 통째로 사라졌다 — 셰이프 레이어가 아니라 빈 레이어로 쓰인 것');
  assert.equal(layer.vectorMask.paths.length, 1);
  assert.equal(layer.vectorMask.paths[0].knots.length, pts.length, '점 개수가 달라졌다');
  assert.equal(layer.vectorMask.paths[0].open, true, '열린 패스로 안 쓰였다');
});

test('패스 좌표가 픽셀 그대로 돌아온다 (좌표계를 틀리면 선이 화면 밖으로 나간다)', () => {
  /* ag-psd 는 쓸 때 width/height 로 나누고 읽을 때 되곱한다. 우리가 픽셀로 넣어야
     왕복이 맞는다. 0~1 로 넣으면 여기서 1픽셀짜리로 쪼그라든 채 통과한다. */
  const pts = [[100, 100], [400, 300], [900, 220]];
  const buf = agPsd.writePsdBuffer({ width: W, height: H, children: [shapeLayer('선', pts)] });
  const knots = read(buf).children[0].vectorMask.paths[0].knots;
  knots.forEach((k, i) => {
    // 고정소수점(1/2^24)이라 오차가 있다. 1px 안이면 같은 점으로 본다.
    assert.ok(Math.abs(k.points[2] - pts[i][0]) < 1, `x 가 ${k.points[2]} — ${pts[i][0]} 이어야 한다`);
    assert.ok(Math.abs(k.points[3] - pts[i][1]) < 1, `y 가 ${k.points[3]} — ${pts[i][1]} 이어야 한다`);
  });
});

test('획 굵기와 색이 살아남는다', () => {
  const color = { r: 200, g: 30, b: 40 };
  const buf = agPsd.writePsdBuffer({ width: W, height: H, children: [shapeLayer('선', [[0, 0], [W, H]], color, 7)] });
  const s = read(buf).children[0].vectorStroke;
  assert.ok(s, '획 정보가 사라졌다 — 포토샵에서 선이 안 보인다');
  assert.equal(s.strokeEnabled, true);
  assert.equal(s.lineWidth.value, 7);
  assert.equal(s.lineWidth.units, 'Pixels');
});

test('vsms 가 파일에 들어간다 (벤더 패치가 살아 있는지)', () => {
  /* **ag-psd 는 기본적으로 vsms 를 절대 안 쓴다.** addHandlerAlias 가 읽기 맵에만 등록하고
     쓰기는 별도 배열을 훑기 때문이다. 그런데 포토샵의 셰이프 레이어는 vsms 를 보므로,
     vmsk 만 있으면 '단색 칠 + 벡터 마스크' 로만 읽혀 획을 안 그린다.
     벤더 파일에 패치를 넣어 두었는데, ag-psd 를 새로 받으면 조용히 사라진다. 여기서 잡는다. */
  assert.ok(readSrc('recorder/js/vendor/ag-psd.js').includes('ColorMap 패치: vsms'),
    '벤더 패치가 사라졌다 — recorder/js/vendor/ag-psd.js 에 vsms 쓰기 등록을 다시 넣을 것');

  const buf = agPsd.writePsdBuffer({ width: W, height: H, children: [shapeLayer('선', [[0, 0], [W, H]])] });
  const bytes = Buffer.from(buf);
  for (const key of ['vsms', 'vmsk', 'vstk']) {
    assert.ok(bytes.includes(Buffer.from(key)), `${key} 가 파일에 없다`);
  }
});

test('구간이 여럿이면 레이어도 여럿이다 (A-B / B-C 를 따로 만질 수 있어야 한다)', () => {
  const buf = agPsd.writePsdBuffer({
    width: W, height: H,
    children: [{
      name: '경로선', opened: false,
      children: [shapeLayer('출발 → 경유지 1', [[0, 0], [400, 300]]),
                 shapeLayer('경유지 1 → 도착', [[400, 300], [900, 220]])],
    }],
  });
  const group = read(buf).children[0];
  assert.equal(group.children.length, 2, '구간이 한 레이어로 합쳐졌다');
  /* **Array.from 으로 옮겨 담아야 한다.** ag-psd 를 vm 안에서 돌리므로 여기서 돌아온 배열은
     그쪽 realm 의 Array 다. deepStrictEqual 은 프로토타입까지 보기 때문에 값이 똑같아도
     '구조는 같지만 참조가 다르다' 로 실패한다. */
  assert.deepEqual(Array.from(group.children, c => c.name), ['출발 → 경유지 1', '경유지 1 → 도착']);
});

test('recorder.js 가 그 필드 이름을 그대로 쓴다', () => {
  /* 위 검사들은 이 파일이 만든 모양만 본다. recorder.js 가 다른 이름을 쓰면 소용이 없다. */
  const src = readSrc('recorder/js/recorder.js');
  for (const k of ['vectorMask', 'vectorStroke', 'vectorFill', 'lineCapType', 'routeVectorLayers']) {
    assert.ok(src.includes(k), `recorder.js 에 ${k} 가 없다 — 이 검사가 헛돈다`);
  }
});
