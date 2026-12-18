// 검색엔진용 파일 갱신: sitemap.xml, rss.xml, index.html(검색용 홈 화면)
// 예약 발행한 글은 발행 시각이 지나야 들어갑니다. 글쓰기 화면의 writeSearchFiles와 같은 결과를 만듭니다.
// 실행: TZ=Asia/Seoul node _tools/refresh-seo.mjs
import { loadSite, readJSON, read, write } from "./site.mjs";

const W = loadSite();
const list = readJSON("posts/index.json");
const now = new Date().toISOString();
const vis = list.filter(p => !p.hidden && (!p.date || p.date <= now)).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
const strip = (s, tag) => s.replace(new RegExp(`<${tag}>[^<]*</${tag}>`, "g"), "");

const changed = [];
const sm = W.sitemapXML(list);
if (strip(sm, "lastmod") !== strip(read("sitemap.xml"), "lastmod")) { write("sitemap.xml", sm); changed.push("sitemap.xml"); }
const rss = W.rssXML(list);
if (strip(rss, "lastBuildDate") !== strip(read("rss.xml"), "lastBuildDate")) { write("rss.xml", rss); changed.push("rss.xml"); }
const home = read("index.html");
if (home.includes("<!--S:hero-->")) {
  const out = W.fillHomeHTML(home, W.renderHomeSections(vis));
  if (out !== home) { write("index.html", out); changed.push("index.html"); }
}
const pending = list.filter(p => !p.hidden && p.date && p.date > now).length;
console.log(JSON.stringify({ changed, visible: vis.length, pending }));
