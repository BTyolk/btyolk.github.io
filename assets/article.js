// 글 페이지(p/글번호.html) 공통 동작: 머리말, 복사 방지, 면책 문구, 태그, 공유, 관련 글, 문의, 이전/다음 글
ready(async function () {
  renderChrome("blog");
  const art = document.getElementById("article");
  const id = art.dataset.id;
  const content = document.getElementById("content");
  if (!isAdmin()) protect(content);
  content.querySelectorAll("a").forEach(a => { if (a.host !== location.host) { a.target = "_blank"; a.rel = "noopener"; } });
  if (isAdmin() || isMyDevice()) document.getElementById("adminSlot").innerHTML = `<a class="btn sm" href="write.html?edit=${encodeURIComponent(id)}">${isAdmin() ? "✎" : "🔒"} 수정</a>`;

  const list = await loadIndex();
  const i = list.findIndex(p => p.id === id);
  const p = list[i] || { title: document.querySelector("h1").textContent, tags: [] };
  const newer = list[i - 1], older = list[i + 1];
  const shareURL = `${SITE.url}/p/${encodeURIComponent(id)}.html`;
  const link = x => `p/${encodeURIComponent(x.id)}.html`;

  // 관련 글: 같은 카테고리 3편, 모자라면 최근 글로 채움
  const others = list.filter(x => x.id !== id);
  const related = others.filter(x => x.category === p.category).slice(0, 3);
  others.forEach(x => { if (related.length < 3 && !related.includes(x)) related.push(x); });

  document.getElementById("after").innerHTML = `
    ${SITE.disclaimer ? `<div class="disclaimer">${esc(SITE.disclaimer)}</div>` : ""}
    ${(p.tags || []).length ? `<div class="tags">${p.tags.map(t => `<a href="blog.html?tag=${encodeURIComponent(t)}">#${esc(t)}</a>`).join("")}</div>` : ""}
    <div class="share-bar"><button class="btn primary" id="share">공유하기</button></div>
    ${related.length ? `<div class="related"><h3>함께 읽으면 좋은 글</h3><ul class="post-list">${related.map(postItemHTML).join("")}</ul></div>` : ""}
    <div class="ask-box">
      <h3>이 글에 대해 이야기 나누고 싶다면</h3>
      <p>궁금한 점이나 투자 고민을 편하게 보내 주세요.</p>
      <div class="contacts">${contactButtonsHTML()}</div>
    </div>
    <nav class="pager">
      ${older ? `<a href="${link(older)}"><small>← 이전 글</small>${esc(older.title)}</a>` : ""}
      ${newer ? `<a class="next" href="${link(newer)}"><small>다음 글 →</small>${esc(newer.title)}</a>` : ""}
    </nav>`;
  document.getElementById("share").onclick = e => sharePage(p.title, shareURL, e.currentTarget);
});
