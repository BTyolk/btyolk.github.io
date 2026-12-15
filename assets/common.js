// 공통 기능: 머리말/꼬리말, 문의 버튼, 글 목록, 공유, 복사 방지, 통계
(function () {
  const S = window.SITE;

  window.esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  window.nl2br = s => esc(s).replace(/\n/g, "<br>");
  window.fmtDate = iso => { if (!iso) return ""; const d = new Date(iso); return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`; };
  window.isAdmin = () => { try { return !!localStorage.getItem("gh_token"); } catch (e) { return false; } };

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
      return list.filter(p => !p.hidden).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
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
          ${isAdmin() || active === "write" ? `<a href="write.html" class="write-link">✎ 글쓰기</a>` : ""}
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
    }

    const footer = document.createElement("footer");
    footer.className = "site-footer";
    footer.innerHTML = `<div class="wrap">
      <div>© ${new Date().getFullYear()} ${esc(S.profile.name)} · ${esc(S.tagline)}</div>
      <div class="foot-links">${S.contacts.map(c => `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.label)}</a>`).join(" · ")}
        · <a href="write.html" title="관리자">✎</a></div>
      ${S.disclaimer ? `<div class="copy-note">${esc(S.disclaimer)}</div>` : ""}
      <div class="copy-note">이 사이트의 글과 이미지는 저작권 보호를 받습니다. 무단 복제·전재를 금합니다.</div>
    </div>`;
    document.body.append(footer);
  };
})();
