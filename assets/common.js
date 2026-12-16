// 공통 기능: 머리말/꼬리말, 문의 버튼, 글 목록, 공유, 복사 방지, 통계
(function () {
  const S = window.SITE;

  window.esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  window.nl2br = s => esc(s).replace(/\n/g, "<br>");
  window.fmtDate = iso => { if (!iso) return ""; const d = new Date(iso); return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`; };
  // 관리자 상태: 글쓰기 화면에서 비밀번호로 잠금을 푼 같은 탭에서만, 30분 동안 유효
  window.LOCK_MS = 30 * 60 * 1000;
  // 글쓰기를 연결해 둔 본인 기기인지 (방문자 기기에는 없음)
  window.isMyDevice = () => { try { return !!localStorage.getItem("gh_vault"); } catch (e) { return false; } };
  // 홈 화면에 추가한 앱으로 열었는지 (아이폰·안드로이드)
  window.isHomeApp = () => { try { return window.navigator.standalone === true || matchMedia("(display-mode: standalone)").matches; } catch (e) { return false; } };
  window.isAdmin = () => {
    try {
      const t = sessionStorage.getItem("gh_token"), last = +sessionStorage.getItem("gh_last") || 0;
      if (!t) return false;
      if (Date.now() - last > LOCK_MS) { sessionStorage.removeItem("gh_token"); return false; }
      return true;
    } catch (e) { return false; }
  };

  // 아이콘
  const I = {
    insta: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>`,
    kakao: `<svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M12 4C7 4 3 7.1 3 11c0 2.5 1.7 4.7 4.2 6l-1 3.6c-.1.3.3.6.6.4l4.2-2.8c.3 0 .7.1 1 .1 5 0 9-3.1 9-7S17 4 12 4z"/></svg>`,
    chat: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>`
  };
  window.ICON = I;

  window.contactButtonsHTML = () => S.contacts.map(c => `
    <a class="contact-btn ${c.kind}" href="${esc(c.url)}" target="_blank" rel="noopener">
      <span class="ic">${I[c.kind] || ""}</span><span><b>${esc(c.label)}</b><small>${esc(c.sub || "")}</small></span>
    </a>`).join("");

  // 홈페이지 내용(data/site.json) 불러오기 — 모든 페이지가 이걸 먼저 실행
  let siteLoaded = null;
  window.loadSite = function () {
    if (!siteLoaded) siteLoaded = fetch("data/site.json?t=" + Date.now(), { cache: "no-store" })
      .then(r => r.ok ? r.json() : {}).then(d => Object.assign(S, d)).catch(() => S);
    return siteLoaded;
  };
  window.ready = fn => loadSite().then(fn);

  // 간단한 글 형식(## 제목, 빈 줄로 문단, **굵게**)을 HTML로
  window.simpleText = function (txt) {
    return String(txt || "").split(/\n\s*\n/).map(b => b.trim()).filter(Boolean).map(b => {
      const bold = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");
      return b.startsWith("## ") ? `<h2>${bold(b.slice(3))}</h2>` : `<p>${bold(b)}</p>`;
    }).join("\n");
  };

  // 글 목록(posts/index.json)
  window.loadIndex = async function () {
    try {
      const r = await fetch("posts/index.json?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return [];
      const list = await r.json();
      const now = new Date().toISOString(), admin = isAdmin();
      // 예약 발행: 발행 시각 전에는 방문자에게 보이지 않음
      return list.filter(p => !p.hidden && (admin || !p.date || p.date <= now))
        .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    } catch (e) { return []; }
  };

  window.postItemHTML = p => `
    <li class="post-item ${p.thumbnail ? "" : "nothumb"}">
      <a href="p/${encodeURIComponent(p.id)}.html">
        <div>
          <div class="cat">${esc(p.category || "")}</div>
          <h3>${esc(p.title)}</h3>
          <p class="sum">${esc(p.summary || "")}</p>
          <div class="meta">${fmtDate(p.date)}</div>
        </div>
        ${p.thumbnail ? `<img class="thumb" src="${esc(p.thumbnail)}" alt="" loading="lazy">` : ""}
      </a></li>`;

  // 공유: 휴대폰은 공유창(카톡·인스타 등), PC는 링크 복사
  window.sharePage = async (title, url, btn) => {
    if (navigator.share) { try { await navigator.share({ title, url }); return; } catch (e) { if (e.name === "AbortError") return; } }
    try { await navigator.clipboard.writeText(url); if (btn) { const t = btn.innerHTML; btn.textContent = "링크 복사됨 ✓"; setTimeout(() => btn.innerHTML = t, 1800); } }
    catch (e) { prompt("아래 주소를 복사하세요", url); }
  };

  // 복사 방지 (본문 영역)
  window.protect = el => {
    el.classList.add("no-copy");
    ["copy", "cut", "contextmenu", "dragstart", "selectstart"].forEach(ev => el.addEventListener(ev, e => e.preventDefault()));
  };

  // 글 페이지 보안 정책: 허용한 곳의 코드·글꼴·영상만 사용
  const ARTICLE_CSP = "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net https://gc.zgo.at; " +
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; " +
    "font-src 'self' data: https://cdn.jsdelivr.net https://fonts.gstatic.com; img-src 'self' data: https:; " +
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com; connect-src 'self' https://*.goatcounter.com; " +
    "object-src 'none'; base-uri 'self'; form-action 'none'";

  // ---------- 홈 화면 각 칸의 내용 (화면 표시와 검색용 정적 저장에 같이 사용) ----------
  window.renderHomeSections = function (list) {
    const P = S.profile || {};
    const startFixed = [
      { href: "about.html", t: "나의 투자 이야기", s: "금융문맹 군인에서 건강하고 행복한 투자자로" },
      { href: "principles.html", t: "나의 투자 원칙", s: "믿음 & 간단, 투자 10계명" }
    ];
    const featured = list.filter(p => p.featured).slice(0, 3)
      .map(p => ({ href: `p/${encodeURIComponent(p.id)}.html`, t: p.title, s: "대표글 · " + (p.category || "") }));
    const startCard = c => `<a class="start-card" href="${c.href}"><b>${esc(c.t)}</b><small>${esc(c.s)}</small><span>→</span></a>`;
    return {
      hero: `
    <img class="logo-img" src="${esc(P.logo || "images/logo.jpg")}" alt="방탄노른자 로고 — 그대여, 걱정 말아요!">
    <div>
      <h1 class="sr-only">${esc(P.name)} — ${esc(P.role)}</h1>
      <div class="role">${esc(P.role)}</div>
      <p class="intro">${(P.intro || []).map(esc).join("<br>")}</p>
      <div class="chips">${(P.keywords || []).map(k => `<span class="chip">${esc(k)}</span>`).join("")}</div>
      <div class="stats">${(P.stats || []).map(x => `<div><b>${esc(x.num)}</b><span>${esc(x.label)}</span></div>`).join("")}</div>
      <div class="hero-btns">
        <a class="btn primary" href="blog.html">글 읽기</a>
        <button class="btn" data-contact>문의하기</button>
      </div>
    </div>`,
      startList: [...startFixed, ...featured].map(startCard).join(""),
      recent: list.length ? list.slice(0, 5).map(postItemHTML).join("") : `<li class="empty">아직 글이 없습니다.</li>`,
      careerList: (S.career || []).map(c => `<li>${esc(c)}</li>`).join(""),
      certList: (S.certificates || []).map(c => `<li>${esc(c)}</li>`).join(""),
      bookList: (S.books || []).map(b => {
        const tag = b.link ? "a" : "div";
        return `<${tag} class="book" ${b.link ? `href="${esc(b.link)}" target="_blank" rel="noopener"` : ""}>
      <img src="${esc(b.cover)}" alt="${esc(b.title)} 표지" loading="lazy">
      <div>
        <h3>${esc(b.title)}</h3>
        ${b.sub ? `<div class="bsub">${esc(b.sub)}</div>` : ""}
        <div class="note">${esc(b.note)}</div>
        <p class="desc">${esc(b.desc)}</p>
        ${b.link ? `<span class="buy">교보문고에서 보기 ↗</span>` : ""}
      </div></${tag}>`;
      }).join(""),
      lectureList: (S.lectures || []).map(l => `
    <div class="lecture">
      <h3>${esc(l.title)}</h3>
      <div class="sub">${esc(l.sub)}</div>
      ${(l.lines || []).map(t => `<p>${nl2br(t)}</p>`).join("")}
      <ul>${(l.topics || []).map(t => `<li>${esc(t)}</li>`).join("")}</ul>
      ${l.button && l.button.url ? `<a class="btn dark" href="${esc(l.button.url)}" target="_blank" rel="noopener">${esc(l.button.label)} ↗</a>` : ""}
    </div>`).join("") + ((S.talks || []).length ? `
    <div class="lecture talk">
      <h3>출강 · 강연</h3>
      <div class="sub">부대·기관·모임 어디든 찾아갑니다</div>
      <ul>${S.talks.map(t => `<li>${esc(t)}</li>`).join("")}</ul>
      <button class="btn" data-contact>출강 문의하기</button>
    </div>` : ""),
      contactList: contactButtonsHTML()
    };
  };
  // 소개·원칙 페이지 내용
  window.renderAboutSections = function () {
    const A = S.about || {};
    return {
      aboutLead: esc(A.lead || ""),
      story: simpleText(S.story),
      aboutBook: A.bookTitle || A.bookText ? `<h2>${esc(A.bookTitle || "")}</h2>${simpleText(A.bookText)}` : ""
    };
  };
  window.renderPrinciplesSections = function () {
    const R = S.principles || {};
    return {
      prLead: esc(R.lead || ""),
      prHealthy: `<h2>${esc(R.healthyTitle || "")}</h2>${simpleText(R.healthyText)}
    <div class="def">
      <div><b>건강한 투자</b><br>${esc(R.healthyDef || "")}</div>
      <div><b>행복한 투자</b><br>${esc(R.happyDef || "")}</div>
    </div>`,
      prSimple: `<h2>${esc(R.simpleTitle || "")}</h2>${simpleText(R.simpleText)}`,
      prRules: `<h2>${esc(R.rulesTitle || "")}</h2>
    <ol class="rules">${(R.rules || []).map(x => `<li>${esc(x)}</li>`).join("")}</ol>`
    };
  };
  // 정적 내용 채우기(검색엔진용) + 화면에서 최신 내용으로 다시 채우기
  window.applySections = sec => Object.keys(sec).forEach(k => { const el = document.getElementById(k); if (el) el.innerHTML = sec[k]; });

  // index.html 의 <!--S:이름--> … <!--/S:이름--> 사이를 채움
  window.fillHomeHTML = (html, sec) => Object.keys(sec).reduce((h, k) =>
    h.replace(new RegExp(`(<!--S:${k}-->)[\\s\\S]*?(<!--/S:${k}-->)`), (_, a, b) => a + sec[k] + b), html);

  // ---------- 검색엔진용 사이트 지도·RSS ----------
  const visible = list => { const now = new Date().toISOString(); return list.filter(p => !p.hidden && (!p.date || p.date <= now)); };
  const xmlEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
  window.sitemapXML = function (list) {
    const today = new Date().toISOString().slice(0, 10);
    const urls = ["", "blog.html", "about.html", "principles.html"].map(u => `  <url><loc>${S.url}/${u}</loc><lastmod>${today}</lastmod></url>`)
      .concat(visible(list).map(p => `  <url><loc>${S.url}/p/${encodeURIComponent(p.id)}.html</loc><lastmod>${(p.updated || p.date).slice(0, 10)}</lastmod></url>`));
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
  };
  window.rssXML = function (list) {
    const items = visible(list).slice(0, 30).map(p => {
      const link = `${S.url}/p/${encodeURIComponent(p.id)}.html`;
      return `    <item>
      <title>${xmlEsc(p.title)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <category>${xmlEsc(p.category)}</category>
      <description>${xmlEsc(p.summary)}</description>
      <pubDate>${new Date(p.date).toUTCString()}</pubDate>
    </item>`;
    }).join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${xmlEsc(S.title)} 블로그</title>
    <link>${S.url}/</link>
    <atom:link href="${S.url}/rss.xml" rel="self" type="application/rss+xml"/>
    <description>${xmlEsc((S.profile && S.profile.role) || "")}</description>
    <language>ko</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>
`;
  };

  // 글 한 편의 정적 페이지 (검색엔진·카톡 미리보기용, 본문 포함) — 글쓰기에서 발행할 때 생성
  window.articlePageHTML = function (m, bodyHTML) {
    const url = `${S.url}/p/${encodeURIComponent(m.id)}.html`;
    const img = !m.thumbnail ? S.url + "/images/og-default.jpg"
      : /^https?:/.test(m.thumbnail) ? m.thumbnail : S.url + "/" + m.thumbnail;
    const ld = {
      "@context": "https://schema.org", "@type": "BlogPosting", headline: m.title, description: m.summary,
      datePublished: m.date, dateModified: m.updated || m.date, image: img, url,
      author: { "@type": "Person", name: S.profile.name, url: S.url + "/about.html" },
      keywords: (m.tags || []).join(", ")
    };
    return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${ARTICLE_CSP}">
<base href="../">
<title>${esc(m.title)} · ${esc(S.title)}</title>
<meta name="description" content="${esc(m.summary)}">
<meta name="keywords" content="${esc([m.category, ...(m.tags || [])].join(", "))}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="${esc(S.title)}">
<meta property="og:title" content="${esc(m.title)}">
<meta property="og:description" content="${esc(m.summary)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
<link rel="stylesheet" href="assets/style.css">
<script src="assets/config.js"></script>
<script src="assets/common.js"></script>
</head>
<body>
<article class="article" id="article" data-id="${esc(m.id)}">
  <a class="cat" href="blog.html?cat=${encodeURIComponent(m.category || "")}">${esc(m.category || "")}</a>
  <h1>${esc(m.title)}</h1>
  <div class="meta"><span>${esc(S.profile.name)}</span><time datetime="${esc(m.date)}">${fmtDate(m.date)}</time><span class="sp"></span><span id="adminSlot"></span></div>
  <div class="content" id="content">
${bodyHTML}
  </div>
  <div id="after"></div>
</article>
<script src="assets/article.js"></script>
</body>
</html>
`;
  };

  window.renderChrome = function (active) {
    // 아이콘·통계
    const head = document.head;
    head.insertAdjacentHTML("beforeend", `<link rel="icon" href="images/favicon.png"><link rel="apple-touch-icon" href="images/apple-touch-icon.png"><meta name="theme-color" content="#fffdf8">`);
    if (S.goatcounter) {
      const g = document.createElement("script");
      g.async = true; g.src = "https://gc.zgo.at/count.js"; g.dataset.goatcounter = `https://${S.goatcounter}.goatcounter.com/count`;
      head.append(g);
    }

    const header = document.createElement("header");
    header.className = "site-header";
    header.innerHTML = `
      <div class="wrap">
        <a class="brand" href="index.html"><img src="images/favicon.png" alt="">${esc(S.title)}</a>
        <nav>
          <a href="blog.html" class="${active === "blog" ? "on" : ""}">블로그</a>
          <a href="about.html" class="${active === "about" ? "on" : ""}">소개</a>
          <a href="principles.html" class="${active === "principles" ? "on" : ""}">원칙</a>
          <a href="index.html#lectures">강의</a>
          ${isAdmin() || isMyDevice() || isHomeApp() || active === "write" ? `<a href="write.html" class="write-link" title="${isAdmin() ? "글쓰기" : "잠금 해제 후 글쓰기"}">${isAdmin() ? "✎" : "🔒"}<span> 글쓰기</span></a>` : ""}
        </nav>
      </div>`;
    document.body.prepend(header);

    if (active !== "write") {
      const fab = document.createElement("div");
      fab.innerHTML = `
        <button class="fab" id="fab">${I.chat}<span>문의하기</span></button>
        <div class="sheet-bg" id="sheetBg"></div>
        <div class="sheet" id="sheet">
          <div class="sheet-handle"></div>
          <h3>방탄노른자에게 문의하기</h3>
          <p>투자 고민, 강의·스터디 문의 모두 편하게 남겨 주세요.</p>
          ${contactButtonsHTML()}
        </div>`;
      document.body.append(fab);
      const open = v => document.body.classList.toggle("sheet-open", v);
      document.getElementById("fab").onclick = () => open(true);
      document.getElementById("sheetBg").onclick = () => open(false);
      window.openContact = () => open(true);
      document.addEventListener("click", e => { if (e.target.closest && e.target.closest("[data-contact]")) open(true); });
    }

    const footer = document.createElement("footer");
    footer.className = "site-footer";
    footer.innerHTML = `<div class="wrap">
      <div>© ${new Date().getFullYear()} ${esc(S.profile.name)} · ${esc(S.tagline)}</div>
      <div class="foot-links">${S.contacts.map(c => `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.label)}</a>`).join(" · ")}
</div>
      ${S.disclaimer ? `<div class="copy-note">${esc(S.disclaimer)}</div>` : ""}
      <div class="copy-note">이 사이트의 글과 이미지는 저작권 보호를 받습니다. 무단 복제·전재를 금합니다.</div>
    </div>`;
    document.body.append(footer);
  };
})();
