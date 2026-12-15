// =====================================================
//  글쓰기 — GitHub API로 저장소에 직접 글을 저장합니다.
//  토큰은 이 브라우저(localStorage)에만 보관됩니다.
// =====================================================
(function () {
  const S = window.SITE;
  const API = `https://api.github.com/repos/${S.owner}/${S.repo}`;
  const RAW = `https://raw.githubusercontent.com/${S.owner}/${S.repo}/${S.branch}/`;
  const app = document.getElementById("app");

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  let token = store.get("gh_token");
  let editor = null, editing = null, posts = [], dirty = false, saveTimer = null;

  // ---------- 유틸 ----------
  function toast(html, ms = 3500) {
    const t = document.createElement("div");
    t.className = "toast"; t.innerHTML = html;
    document.body.append(t);
    setTimeout(() => t.remove(), ms);
  }
  const b64encode = str => {
    const bytes = new TextEncoder().encode(str);
    let bin = ""; bytes.forEach(b => bin += String.fromCharCode(b));
    return btoa(bin);
  };
  const b64decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), c => c.charCodeAt(0)));
  const pad = n => String(n).padStart(2, "0");
  const newId = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const toLocalInput = iso => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

  // 본문의 이미지 경로: 저장은 상대경로(images/…), 편집기에서는 바로 보이도록 raw 주소
  const toEditor = md => md.replace(/\]\((images\/)/g, "](" + RAW + "$1");
  const toRepo = md => md.split(RAW).join("");

  function plainText(md) {
    return md.replace(/```[\s\S]*?```/g, "").replace(/!\[[^\]]*]\([^)]*\)/g, "").replace(/\[([^\]]*)]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, "").replace(/[#>*_`~|-]/g, "").replace(/\s+/g, " ").trim();
  }

  // ---------- GitHub API ----------
  async function gh(path, opts = {}) {
    const r = await fetch(API + path, {
      ...opts,
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", ...(opts.headers || {}) }
    });
    if (r.status === 404 && (!opts.method || opts.method === "GET")) return null;
    if (!r.ok) {
      let msg = r.status + "";
      try { msg += " " + (await r.json()).message; } catch (e) {}
      throw new Error(msg);
    }
    return r.status === 204 ? {} : r.json();
  }
  const getFile = p => gh(`/contents/${p}?ref=${S.branch}&t=${Date.now()}`);
  async function putFile(p, contentB64, message) {
    const cur = await getFile(p);
    return gh(`/contents/${p}`, {
      method: "PUT",
      body: JSON.stringify({ message, content: contentB64, branch: S.branch, ...(cur ? { sha: cur.sha } : {}) })
    });
  }
  async function deleteFile(p, message) {
    const cur = await getFile(p);
    if (!cur) return;
    return gh(`/contents/${p}`, { method: "DELETE", body: JSON.stringify({ message, sha: cur.sha, branch: S.branch }) });
  }
  async function readIndex() {
    const f = await getFile("posts/index.json");
    return f ? JSON.parse(b64decode(f.content)) : [];
  }
  // 검색엔진용 사이트 지도
  function sitemapXML(list) {
    const fixed = ["", "blog.html", "about.html", "principles.html"];
    const today = new Date().toISOString().slice(0, 10);
    const urls = fixed.map(u => `  <url><loc>${S.url}/${u}</loc><lastmod>${today}</lastmod></url>`)
      .concat(list.filter(p => !p.hidden).map(p =>
        `  <url><loc>${S.url}/p/${encodeURIComponent(p.id)}.html</loc><lastmod>${(p.updated || p.date).slice(0, 10)}</lastmod></url>`));
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
  }
  const writeSitemap = list => putFile("sitemap.xml", b64encode(sitemapXML(list)), "사이트 지도 갱신");

  const writeIndex = (list, msg) =>
    putFile("posts/index.json", b64encode(JSON.stringify(list, null, 2) + "\n"), msg);

  // ---------- 1) 토큰 설정 화면 ----------
  function showSetup(err) {
    app.innerHTML = `
      <div class="panel">
        <h2>글쓰기 연결하기 (처음 한 번만)</h2>
        <p style="color:var(--muted);margin-top:0">글을 GitHub 저장소 <b>${esc(S.owner)}/${esc(S.repo)}</b>에 바로 저장하려면 '토큰'이 필요합니다.
        토큰은 이 기기의 브라우저에만 저장되고, 사이트 방문자에게는 보이지 않습니다.</p>
        <ol>
          <li><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub 토큰 만들기 페이지</a>를 엽니다.</li>
          <li>Token name: <code>homepage-writer</code>, Expiration: 원하는 기간(예: 1년)</li>
          <li>Repository access → <b>Only select repositories</b> → <code>${esc(S.repo)}</code> 선택</li>
          <li>Permissions → Repository permissions → <b>Contents: Read and write</b></li>
          <li><b>Generate token</b>을 누르고 나온 값(github_pat_…)을 아래에 붙여 넣습니다.</li>
        </ol>
        <input class="field" id="tok" type="password" placeholder="github_pat_로 시작하는 토큰" autocomplete="off">
        ${err ? `<p style="color:#c0392b;font-size:14px">${esc(err)}</p>` : ""}
        <div class="actions"><button class="btn primary" id="saveTok">연결</button></div>
      </div>`;
    document.getElementById("saveTok").onclick = async () => {
      const v = document.getElementById("tok").value.trim();
      if (!v) return;
      token = v;
      try {
        const repo = await gh("");
        if (!repo) throw new Error("저장소를 찾을 수 없습니다. config.js의 owner/repo를 확인하세요.");
        if (repo.permissions && !repo.permissions.push) throw new Error("이 토큰에는 쓰기 권한이 없습니다. Contents: Read and write를 확인하세요.");
        store.set("gh_token", v);
        start();
      } catch (e) { token = null; showSetup("연결 실패: " + e.message); }
    };
  }

  // ---------- 2) 메인 화면 ----------
  async function start() {
    app.innerHTML = `
      <div class="tabs">
        <button class="btn on" id="tabWrite">✎ 새 글 쓰기</button>
        <button class="btn" id="tabManage">글 관리</button>
        <button class="btn" id="tabSite">⚙ 홈페이지 관리</button>
        <span class="who">${esc(S.owner)}/${esc(S.repo)} 연결됨 · <a href="#" id="logout">연결 해제</a></span>
      </div>
      <div id="view"></div>`;
    document.getElementById("tabWrite").onclick = () => openEditor(null);
    document.getElementById("tabManage").onclick = showManage;
    document.getElementById("tabSite").onclick = showSiteAdmin;
    document.getElementById("logout").onclick = e => {
      e.preventDefault();
      if (confirm("이 브라우저에서 글쓰기 연결을 해제할까요?")) { store.del("gh_token"); token = null; showSetup(); }
    };
    try { posts = await readIndex(); }
    catch (e) {
      if (/^401/.test(e.message)) { store.del("gh_token"); return showSetup("토큰이 만료되었거나 올바르지 않습니다. 다시 연결해 주세요."); }
      toast("글 목록을 불러오지 못했습니다: " + esc(e.message));
    }
    const editId = new URLSearchParams(location.search).get("edit");
    openEditor(editId ? posts.find(p => p.id === editId) || null : null);
  }

  function setTab(name) {
    document.getElementById("tabWrite").classList.toggle("on", name === "write");
    document.getElementById("tabManage").classList.toggle("on", name === "manage");
    document.getElementById("tabSite").classList.toggle("on", name === "site");
    document.getElementById("tabWrite").textContent = editing && name === "write" ? "✎ 글 수정 중" : "✎ 새 글 쓰기";
  }

  // ---------- 글쓰기 편집기 ----------
  async function openEditor(post) {
    if (dirty && !confirm("작성 중인 내용이 있습니다. 이동할까요? (자동 임시저장은 남아 있습니다)")) return;
    editing = post; dirty = false;
    setTab("write");
    const view = document.getElementById("view");
    const draftKey = "draft_" + (post ? post.id : "new");
    view.innerHTML = `
      <div class="panel">
        <input class="title-input" id="title" placeholder="제목을 입력하세요" value="${esc(post ? post.title : "")}">
        <div class="counter" id="titleCount"></div>
        <div class="row">
          <div><label>카테고리</label><select class="field" id="cat">${S.categories.map(c => `<option ${post && post.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
          <div><label>발행 날짜</label><input class="field" id="date" type="datetime-local" value="${toLocalInput(post ? post.date : new Date().toISOString())}"></div>
          <div><label>태그 (쉼표로 구분)</label><input class="field" id="tags" placeholder="예: 투자심리, ETF" value="${esc(post ? (post.tags || []).join(", ") : "")}"></div>
        </div>
        <label class="feat"><input type="checkbox" id="featured" ${post && post.featured ? "checked" : ""}> 대표글로 지정 (홈 화면 '처음 오셨나요?'에 표시, 최대 3편)</label>
        <div id="editor"></div>
        <div class="counter" id="bodyCount"></div>
        <div class="actions">
          <span class="status" id="status"></span>
          ${post ? `<a class="btn" href="p/${encodeURIComponent(post.id)}.html" target="_blank">현재 글 보기</a>` : ""}
          <button class="btn" id="preview">미리보기</button>
          <button class="btn primary" id="publish">${post ? "수정 저장" : "발행하기"}</button>
        </div>
      </div>`;

    let body = "";
    if (post) {
      document.getElementById("status").textContent = "본문 불러오는 중…";
      const f = await getFile(`posts/${post.id}.md`).catch(() => null);
      body = f ? b64decode(f.content) : "";
      document.getElementById("status").textContent = "";
    }
    const draft = store.get(draftKey);
    if (draft) {
      try {
        const d = JSON.parse(draft);
        if (d.body && d.body !== body && confirm(`${new Date(d.at).toLocaleString()}에 자동 저장된 내용이 있습니다. 불러올까요?`)) {
          body = d.body;
          if (d.title) document.getElementById("title").value = d.title;
        }
      } catch (e) {}
    }

    editor = new toastui.Editor({
      el: document.getElementById("editor"),
      height: "560px",
      initialEditType: "wysiwyg",
      previewStyle: window.innerWidth > 900 ? "vertical" : "tab",
      language: "ko-KR",
      placeholder: "본문을 입력하세요. 사진은 끌어다 놓거나 붙여 넣을 수 있습니다.",
      initialValue: toEditor(body),
      usageStatistics: false,
      hooks: { addImageBlobHook: uploadImage }
    });

    const titleEl = document.getElementById("title");
    const update = () => {
      const t = titleEl.value.trim().length;
      document.getElementById("titleCount").innerHTML =
        `제목 <span class="${t > S.titleMax ? "over" : ""}">${t}</span> / ${S.titleMax}자`;
      const txt = plainText(editor.getMarkdown());
      const n = txt.length, [lo, hi] = S.bodyTarget;
      const cls = n > hi ? "over" : n >= lo ? "good" : "";
      document.getElementById("bodyCount").innerHTML =
        `본문 <span class="${cls}">${n.toLocaleString()}</span>자 (공백 포함) · 목표 ${lo.toLocaleString()}~${hi.toLocaleString()}자`;
    };
    const autosave = () => {
      dirty = true; update();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        store.set(draftKey, JSON.stringify({ title: titleEl.value, body: editor.getMarkdown(), at: Date.now() }));
        document.getElementById("status").textContent = "자동 임시저장됨 " + new Date().toLocaleTimeString().slice(0, -3);
      }, 1200);
    };
    editor.on("change", autosave);
    titleEl.oninput = autosave;
    update();

    document.getElementById("preview").onclick = () => {
      const w = window.open("", "_blank");
      w.document.write(`<html><head><meta charset="utf-8"><title>미리보기</title><link rel="stylesheet" href="${location.href.replace(/write\.html.*$/, "")}assets/style.css"></head>
        <body><article class="article"><div class="cat" style="color:#f4a81d;font-weight:700">${esc(document.getElementById("cat").value)}</div>
        <h1>${esc(titleEl.value)}</h1><div class="content">${editor.getHTML()}</div></article></body></html>`);
      w.document.close();
    };
    document.getElementById("publish").onclick = () => publish(draftKey);
  }

  // 사진 업로드: 큰 사진은 줄여서 images/연/월/ 폴더에 저장
  async function uploadImage(blob, callback) {
    const status = document.getElementById("status");
    status.textContent = "사진 올리는 중…";
    try {
      const { data, ext } = await shrink(blob);
      const d = new Date();
      const path = `images/${d.getFullYear()}/${pad(d.getMonth() + 1)}/${newId(d)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
      await putFile(path, data, "사진 업로드");
      callback(RAW + path, "");
      status.textContent = "사진 업로드 완료";
    } catch (e) {
      status.textContent = "";
      toast("사진 업로드 실패: " + esc(e.message));
    }
  }
  function shrink(blob) {
    return new Promise((resolve, reject) => {
      const readB64 = b => {
        const fr = new FileReader();
        fr.onload = () => resolve({ data: fr.result.split(",")[1], ext: (b.type.split("/")[1] || "png").replace("jpeg", "jpg").replace("svg+xml", "svg") });
        fr.onerror = reject; fr.readAsDataURL(b);
      };
      if (!/image\/(jpeg|png|webp)/.test(blob.type)) return readB64(blob); // gif 등은 그대로
      const img = new Image();
      img.onload = () => {
        const max = 1600, s = Math.min(1, max / img.width);
        if (s === 1 && blob.size < 700 * 1024) return readB64(blob);
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(b => readB64(b), "image/jpeg", 0.85);
      };
      img.onerror = () => readB64(blob);
      img.src = URL.createObjectURL(blob);
    });
  }

  // 발행 / 수정 저장
  async function publish(draftKey) {
    const title = document.getElementById("title").value.trim();
    if (!title) return toast("제목을 입력해 주세요.");
    const md = toRepo(editor.getMarkdown()).trim();
    if (!md) return toast("본문을 입력해 주세요.");
    const btn = document.getElementById("publish");
    btn.disabled = true;
    const status = document.getElementById("status");
    status.textContent = "저장 중…";

    try {
      const dateVal = document.getElementById("date").value;
      const date = dateVal ? new Date(dateVal).toISOString() : new Date().toISOString();
      const id = editing ? editing.id : newId(new Date());
      const firstImg = (md.match(/!\[[^\]]*]\(([^)\s]+)/) || [])[1] || "";
      const meta = {
        id, title,
        category: document.getElementById("cat").value,
        date,
        updated: new Date().toISOString(),
        tags: document.getElementById("tags").value.split(",").map(s => s.trim()).filter(Boolean),
        summary: plainText(md).slice(0, 120),
        thumbnail: firstImg,
        featured: document.getElementById("featured").checked
      };

      await putFile(`posts/${id}.md`, b64encode(md + "\n"), (editing ? "글 수정: " : "새 글: ") + title);
      const bodyHTML = toRepo(editor.getHTML());
      await putFile(`p/${id}.html`, b64encode(articlePageHTML(meta, bodyHTML)), "글 페이지: " + title);
      status.textContent = "목록 갱신 중…";
      const list = await readIndex();
      const i = list.findIndex(p => p.id === id);
      if (i >= 0) list[i] = meta; else list.unshift(meta);
      list.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
      await writeIndex(list, "목록 갱신: " + title);
      status.textContent = "검색용 사이트 지도 갱신 중…";
      await writeSitemap(list);
      posts = list;

      store.del(draftKey);
      dirty = false;
      editing = meta;
      setTab("write");
      btn.textContent = "수정 저장";
      status.textContent = "저장 완료";
      toast(`저장되었습니다. 사이트 반영까지 1~2분 걸립니다. <a href="p/${encodeURIComponent(id)}.html" target="_blank">글 보기</a>`, 7000);
    } catch (e) {
      status.textContent = "";
      toast("저장 실패: " + esc(e.message) + " — 내용은 자동 임시저장되어 있습니다.", 7000);
    } finally { btn.disabled = false; }
  }

  // ---------- 글 관리 ----------
  async function showManage() {
    if (dirty && !confirm("작성 중인 내용이 있습니다. 이동할까요? (자동 임시저장은 남아 있습니다)")) return;
    dirty = false; editing = null;
    setTab("manage");
    const view = document.getElementById("view");
    view.innerHTML = `<div class="panel"><p class="empty">불러오는 중…</p></div>`;
    try { posts = await readIndex(); } catch (e) { toast("목록을 불러오지 못했습니다: " + esc(e.message)); }
    view.innerHTML = `<div class="panel">
      <h2>내 글 ${posts.length}편</h2>
      ${posts.length ? posts.map(p => `
        <div class="manage-item">
          <div class="t"><b>${esc(p.title)}</b><small>${esc(p.category || "")} · ${fmtDate(p.date)}</small></div>
          <a class="btn" href="p/${encodeURIComponent(p.id)}.html" target="_blank">보기</a>
          <button class="btn" data-edit="${esc(p.id)}">수정</button>
          <button class="btn danger" data-del="${esc(p.id)}">삭제</button>
        </div>`).join("") : `<p class="empty">아직 글이 없습니다.</p>`}
    </div>`;
    view.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => openEditor(posts.find(p => p.id === b.dataset.edit)));
    view.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      const p = posts.find(x => x.id === b.dataset.del);
      if (!confirm(`「${p.title}」을(를) 삭제할까요?\n저장소에서 지워지며, GitHub 기록(커밋)으로만 되살릴 수 있습니다.`)) return;
      b.disabled = true;
      try {
        await deleteFile(`posts/${p.id}.md`, "글 삭제: " + p.title);
        await deleteFile(`p/${p.id}.html`, "글 페이지 삭제: " + p.title).catch(() => {});
        const list = (await readIndex()).filter(x => x.id !== p.id);
        await writeIndex(list, "목록 갱신(삭제): " + p.title);
        await writeSitemap(list).catch(() => {});
        toast("삭제되었습니다.");
        showManage();
      } catch (e) { b.disabled = false; toast("삭제 실패: " + esc(e.message)); }
    });
  }

  window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

  // ---------- 홈페이지 관리 ----------
  async function showSiteAdmin() {
    if (dirty && !confirm("작성 중인 내용이 있습니다. 이동할까요? (자동 임시저장은 남아 있습니다)")) return;
    dirty = false; editing = null;
    setTab("site");
    const view = document.getElementById("view");
    view.innerHTML = `<div class="panel"><p class="empty">불러오는 중…</p></div>`;
    let d;
    try {
      const f = await getFile("data/site.json");
      d = f ? JSON.parse(b64decode(f.content)) : {};
    } catch (e) { view.innerHTML = `<div class="panel"><p class="empty">불러오지 못했습니다: ${esc(e.message)}</p></div>`; return; }
    const P = d.profile || {}, L = (d.lectures || [])[0] || { button: {} };
    const insta = (d.contacts || []).find(c => c.kind === "insta") || {};
    const kakao = (d.contacts || []).find(c => c.kind === "kakao") || {};
    let books = JSON.parse(JSON.stringify(d.books || []));
    const lines = a => (a || []).join("\n");
    const fresh = new Set();   // 방금 올린 표지는 아직 사이트에 반영 전이라 GitHub 원본 주소로 미리보기
    const imgSrc = path => !path ? "" : /^https?:/.test(path) ? path : fresh.has(path) ? RAW + path : path;

    view.innerHTML = `
      <div class="panel admin">
        <p class="hint">여기서 바꾼 내용은 [저장]을 누르면 1~2분 뒤 홈페이지에 반영됩니다. 목록 칸은 <b>한 줄에 하나씩</b> 적으면 됩니다. 줄을 지우면 삭제, 줄 순서를 바꾸면 순서가 바뀝니다.</p>

        <h3>프로필</h3>
        <label>노란 문구</label><input class="field" id="a_role" value="${esc(P.role)}">
        <label>소개 (한 줄에 한 문장)</label><textarea class="field" id="a_intro" rows="2">${esc(lines(P.intro))}</textarea>
        <label>키워드 (쉼표로 구분)</label><input class="field" id="a_kw" value="${esc((P.keywords || []).join(", "))}">
        <label>숫자 (한 줄에 하나, <code>숫자 | 설명</code>)</label>
        <textarea class="field" id="a_stats" rows="3">${esc((P.stats || []).map(x => x.num + " | " + x.label).join("\n"))}</textarea>

        <h3>경력 · 자격</h3>
        <label>경력</label><textarea class="field" id="a_career" rows="4">${esc(lines(d.career))}</textarea>
        <label>자격</label><textarea class="field" id="a_cert" rows="3">${esc(lines(d.certificates))}</textarea>

        <h3>책</h3>
        <div id="a_books"></div>
        <button class="btn" id="a_addBook">+ 책 추가</button>

        <h3>강의 (드림주스)</h3>
        <label>이름</label><input class="field" id="a_lt" value="${esc(L.title)}">
        <label>부제</label><input class="field" id="a_ls" value="${esc(L.sub)}">
        <label>소개글 (문단 사이는 빈 줄)</label><textarea class="field" id="a_ll" rows="9">${esc((L.lines || []).join("\n\n"))}</textarea>
        <label>다루는 내용</label><textarea class="field" id="a_ltp" rows="4">${esc(lines(L.topics))}</textarea>
        <div class="two"><div><label>버튼 글자</label><input class="field" id="a_lbl" value="${esc(L.button && L.button.label)}"></div>
        <div><label>신청 링크</label><input class="field" id="a_lurl" value="${esc(L.button && L.button.url)}"></div></div>
        <label>출강 · 강연 주제</label><textarea class="field" id="a_talks" rows="4">${esc(lines(d.talks))}</textarea>

        <h3>문의 링크</h3>
        <div class="two"><div><label>인스타그램 주소</label><input class="field" id="a_iu" value="${esc(insta.url)}"></div>
        <div><label>인스타그램 아이디 표시</label><input class="field" id="a_is" value="${esc(insta.sub)}"></div></div>
        <div class="two"><div><label>카카오톡 오픈채팅 주소</label><input class="field" id="a_ku" value="${esc(kakao.url)}"></div>
        <div><label>오픈채팅 설명</label><input class="field" id="a_ks" value="${esc(kakao.sub)}"></div></div>

        <h3>나의 투자 이야기</h3>
        <label>본문 — <code>## 제목</code>은 중간 제목, 빈 줄은 문단 나눔, <code>**글자**</code>는 굵게</label>
        <textarea class="field" id="a_story" rows="16">${esc(d.story)}</textarea>
        <div class="counter" id="a_storyCount"></div>

        <h3>기타</h3>
        <label>투자 면책 문구 (모든 글 아래·홈 하단)</label><textarea class="field" id="a_disc" rows="2">${esc(d.disclaimer)}</textarea>
        <label>블로그 카테고리</label><textarea class="field" id="a_cats" rows="5">${esc(lines(d.categories))}</textarea>

        <div class="actions sticky"><span class="status" id="a_status"></span><a class="btn" href="index.html" target="_blank">홈 보기</a><button class="btn primary" id="a_save">저장</button></div>
      </div>`;

    const storyEl = document.getElementById("a_story");
    const countStory = () => {
      const n = storyEl.value.replace(/^## .*$/gm, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim().length;
      document.getElementById("a_storyCount").textContent = `${n.toLocaleString()}자 (공백 포함, 제목 제외)`;
    };
    storyEl.oninput = countStory; countStory();

    function drawBooks() {
      document.getElementById("a_books").innerHTML = books.map((b, i) => `
        <div class="book-edit" data-i="${i}">
          <div class="cover">${b.cover ? `<img src="${esc(imgSrc(b.cover))}" alt="">` : `<span>표지 없음</span>`}
            <label class="btn sm">표지 바꾸기<input type="file" accept="image/*" data-cover="${i}" hidden></label></div>
          <div class="fields">
            <input class="field" data-k="title" placeholder="제목" value="${esc(b.title)}">
            <input class="field" data-k="sub" placeholder="부제" value="${esc(b.sub)}">
            <input class="field" data-k="note" placeholder="예: 저서 · 드림벙커" value="${esc(b.note)}">
            <textarea class="field" data-k="desc" rows="2" placeholder="한두 줄 소개">${esc(b.desc)}</textarea>
            <input class="field" data-k="link" placeholder="판매 링크 (없으면 비움)" value="${esc(b.link)}">
            <div class="row-btns"><button class="btn sm" data-up="${i}">↑ 위로</button><button class="btn sm" data-down="${i}">↓ 아래로</button><button class="btn sm danger" data-del="${i}">삭제</button></div>
          </div>
        </div>`).join("");
      const box = document.getElementById("a_books");
      box.querySelectorAll(".book-edit").forEach(el => {
        const i = +el.dataset.i;
        el.querySelectorAll("[data-k]").forEach(inp => inp.oninput = () => { books[i][inp.dataset.k] = inp.value; });
      });
      box.querySelectorAll("[data-up]").forEach(b => b.onclick = () => { const i = +b.dataset.up; if (i > 0) { [books[i - 1], books[i]] = [books[i], books[i - 1]]; drawBooks(); } });
      box.querySelectorAll("[data-down]").forEach(b => b.onclick = () => { const i = +b.dataset.down; if (i < books.length - 1) { [books[i + 1], books[i]] = [books[i], books[i + 1]]; drawBooks(); } });
      box.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { const i = +b.dataset.del; if (confirm(`「${books[i].title || "이 책"}」을 목록에서 뺄까요?`)) { books.splice(i, 1); drawBooks(); } });
      box.querySelectorAll("[data-cover]").forEach(inp => inp.onchange = async () => {
        const file = inp.files[0]; if (!file) return;
        const i = +inp.dataset.cover, st = document.getElementById("a_status");
        st.textContent = "표지 올리는 중…";
        try {
          const { data, ext } = await shrink(file);
          const path = `images/books/${newId(new Date())}.${ext}`;
          await putFile(path, data, "책 표지 업로드");
          books[i].cover = path; fresh.add(path);
          st.textContent = "표지 업로드 완료 — [저장]을 눌러야 홈페이지에 반영됩니다";
          drawBooks();
        } catch (e) { st.textContent = ""; toast("표지 업로드 실패: " + esc(e.message)); }
      });
    }
    drawBooks();
    document.getElementById("a_addBook").onclick = () => { books.push({ title: "", sub: "", note: "", desc: "", cover: "", link: "" }); drawBooks(); };

    document.getElementById("a_save").onclick = async () => {
      const v = id => document.getElementById(id).value;
      const list = id => v(id).split("\n").map(x => x.trim()).filter(Boolean);
      const out = {
        ...d,
        profile: {
          ...P,
          role: v("a_role").trim(),
          intro: list("a_intro"),
          keywords: v("a_kw").split(",").map(x => x.trim()).filter(Boolean),
          stats: list("a_stats").map(x => { const [num, ...rest] = x.split("|"); return { num: num.trim(), label: rest.join("|").trim() }; })
        },
        career: list("a_career"),
        certificates: list("a_cert"),
        books: books.filter(b => (b.title || "").trim()),
        lectures: [{
          ...L,
          title: v("a_lt").trim(), sub: v("a_ls").trim(),
          lines: v("a_ll").split(/\n\s*\n/).map(x => x.trim()).filter(Boolean),
          topics: list("a_ltp"),
          button: { label: v("a_lbl").trim() || "강의 신청하기", url: v("a_lurl").trim() }
        }, ...(d.lectures || []).slice(1)],
        talks: list("a_talks"),
        contacts: [
          { label: "인스타그램 DM", sub: v("a_is").trim(), url: v("a_iu").trim(), kind: "insta" },
          { label: "카카오톡 오픈채팅", sub: v("a_ks").trim(), url: v("a_ku").trim(), kind: "kakao" }
        ].filter(c => c.url),
        story: v("a_story").trim(),
        disclaimer: v("a_disc").trim(),
        categories: list("a_cats")
      };
      const btn = document.getElementById("a_save"), st = document.getElementById("a_status");
      btn.disabled = true; st.textContent = "저장 중…";
      try {
        await putFile("data/site.json", b64encode(JSON.stringify(out, null, 2) + "\n"), "홈페이지 정보 수정");
        d = out; Object.assign(S, out);
        st.textContent = "저장 완료";
        toast(`저장되었습니다. 1~2분 뒤 반영됩니다. <a href="index.html" target="_blank">홈 보기</a>`, 6000);
      } catch (e) { st.textContent = ""; toast("저장 실패: " + esc(e.message), 6000); }
      finally { btn.disabled = false; }
    };
  }

  ready(() => {
    renderChrome("write");
    token ? start() : showSetup();
  });
})();
