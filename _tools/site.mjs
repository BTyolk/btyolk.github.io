// 사이트의 브라우저용 공통 함수(config.js, common.js)를 Node에서 그대로 불러와 씁니다.
// 예약 작업(검색엔진용 파일 갱신)과 일괄 발행에서 사용. Jekyll이 _로 시작하는 폴더는 사이트에 올리지 않습니다.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

export function loadSite() {
  const noop = () => {};
  const fakeEl = new Proxy(noop, { get: () => fakeEl, apply: () => fakeEl, set: () => true });
  const window = {
    location: { host: "btyolk.github.io", pathname: "/", search: "" },
    navigator: {}, matchMedia: () => ({ matches: false }),
    localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null, removeItem: noop },
    addEventListener: noop
  };
  const ctx = { window, document: fakeEl, console, setTimeout, clearTimeout, URLSearchParams, Date, JSON, Math, String, Array, Object, Promise, RegExp, encodeURIComponent, fetch: async () => ({ ok: false }) };
  ctx.self = ctx.window;
  vm.createContext(ctx);
  // 브라우저처럼 window.* 가 전역에서도 보이도록
  vm.runInContext("var globalThis_ = this;", ctx);
  for (const f of ["assets/config.js", "assets/common.js"]) {
    const code = fs.readFileSync(path.join(ROOT, f), "utf8");
    vm.runInContext(`with (window) { ${code} }`, ctx, { filename: f });
  }
  const W = ctx.window;
  Object.assign(W.SITE, JSON.parse(fs.readFileSync(path.join(ROOT, "data/site.json"), "utf8")));
  return W;
}

export const readJSON = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
export const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");
export const write = (p, s) => { fs.mkdirSync(path.dirname(path.join(ROOT, p)), { recursive: true }); fs.writeFileSync(path.join(ROOT, p), s); };
