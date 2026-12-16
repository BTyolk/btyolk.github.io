// =====================================================
//  글쓰기 — GitHub API로 저장소에 직접 글을 저장합니다.
//  보안: GitHub 토큰은 관리자 비밀번호로 암호화해 이 브라우저에 보관하고,
//        잠금을 푼 탭에서만 30분 동안 쓸 수 있습니다.
// =====================================================
(function () {
  const S = window.SITE;
  const API = `https://api.github.com/repos/${S.owner}/${S.repo}`;
  const RAW = `https://raw.githubusercontent.com/${S.owner}/${S.repo}/${S.branch}/`;
  const app = document.getElementById("app");

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
    keys() { try { return Object.keys(localStorage); } catch (e) { return []; } }
  };
  const sess = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { sessionStorage.removeItem(k); } catch (e) {} }
  };

  // 무료(OFL) 글꼴 — 화면 이름과 실제 글꼴 이름
  const FONTS = [
    { css: "Pretendard", label: "프리텐다드 (기본)" },
    { css: "Nanum Myeongjo", label: "나눔명조" },
    { css: "Nanum Gothic", label: "나눔고딕" },
    { css: "Nanum Pen Script", label: "나눔손글씨 펜" },
    { css: "Gowun Batang", label: "고운바탕" },
    { css: "Gowun Dodum", label: "고운돋움" }
  ];

  let token = null;
  let editor = null, editing = null, posts = [], dirty = false, saveTimer = null, draftKey = null, lockTimer = null;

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
  const textOf = html => { const d = document.createElement("div"); d.innerHTML = html || ""; return (d.textContent || "").replace(/\s+/g, " ").trim(); };
  const isFuture = iso => iso && new Date(iso) > new Date();

  // ---------- 암호화 (토큰을 관리자 비밀번호로 잠금) ----------
  const enc = new TextEncoder(), dec = new TextDecoder();
  const u8b64 = u8 => { let s = ""; u8.forEach(b => s += String.fromCharCode(b)); return btoa(s); };
  const b64u8 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function keyFrom(pw, salt) {
    const base = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 250000, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function seal(tok, pw) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(pw, salt), enc.encode(tok)));
    return JSON.stringify({ v: 1, s: u8b64(salt), i: u8b64(iv), c: u8b64(c) });
  }
  async function unseal(vault, pw) {
    const o = JSON.parse(vault);
    const p = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64u8(o.i) }, await keyFrom(pw, b64u8(o.s)), b64u8(o.c));
    return dec.decode(p);
  }
  const pwProblem = (pw, pw2) =>
    pw.length < 8 ? "비밀번호는 8자 이상이어야 합니다." :
    !(/[A-Za-z]/.test(pw) && /[0-9]/.test(pw)) ? "영문과 숫자를 함께 넣어 주세요." :
    pw !== pw2 ? "두 비밀번호가 서로 다릅니다." : "";

  // 활동 기록과 자동 잠금
  const touch = () => sess.set("gh_last", String(Date.now()));
  function startLockWatch() {
    let last = 0;
    ["keydown", "mousedown", "touchstart", "scroll"].forEach(ev => addEventListener(ev, () => {
      if (token && Date.now() - last > 15000) { last = Date.now(); touch(); }
    }, { passive: true }));
    clearInterval(lockTimer);
    lockTimer = setInterval(() => {
      if (token && Date.now() - (+sess.get("gh_last") || 0) > LOCK_MS) lock("30분 동안 사용하지 않아 자동으로 잠겼습니다. 작성 중인 글은 임시저장되어 있습니다.");
    }, 20000);
  }
  function lock(msg) {
    if (editor && draftKey) saveDraftNow();
    token = null; sess.del("gh_token"); sess.del("gh_last");
    dirty = false;
    showUnlock(msg);
  }

  // ---------- GitHub API ----------
  async function gh(path, opts = {}) {
    if (!token) throw new Error("잠겨 있습니다. 비밀번호로 잠금을 풀어 주세요.");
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
    touch();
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
  const writeIndex = (list, msg) => putFile("posts/index.json", b64encode(JSON.stringify(list, null, 2) + "\n"), msg);
  // 글 목록이 바뀌면 검색엔진용 파일(사이트 지도·RSS·홈 화면)도 함께 갱신
  async function writeSearchFiles(list, status) {
    const say = t => { if (status) status.textContent = t; };
    say("사이트 지도 갱신 중…");
    await putFile("sitemap.xml", b64encode(sitemapXML(list)), "사이트 지도 갱신");
    say("RSS 갱신 중…");
    await putFile("rss.xml", b64encode(rssXML(list)), "RSS 갱신");
    say("홈 화면 갱신 중…");
    await writeHome(list);
  }
  async function writeStaticPage(path, sec) {
    const f = await getFile(path);
    if (!f) return;
    const html = b64decode(f.content);
    if (!html.includes("<!--S:")) return;
    const out = fillHomeHTML(html, sec);
    if (out !== html) await putFile(path, b64encode(out), path + " 갱신(검색용)");
  }
  async function writeHome(list) {
    const f = await getFile("index.html");
    if (!f) return;
    const html = b64decode(f.content);
    if (!html.includes("<!--S:hero-->")) return;
    const now = new Date().toISOString();
    const vis = (list || []).filter(p => !p.hidden && (!p.date || p.date <= now)).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const out = fillHomeHTML(html, renderHomeSections(vis));
    if (out !== html) await putFile("index.html", b64encode(out), "홈 화면 갱신(검색용)");
  }

  // ---------- 1) 처음 연결 (토큰 + 관리자 비밀번호) ----------
  function showSetup(err, presetToken) {
    app.innerHTML = `
      <div class="panel">
        <h2>${presetToken ? "보안 강화: 관리자 비밀번호 정하기" : "글쓰기 연결하기 (기기마다 처음 한 번)"}</h2>
        ${presetToken ? `<p style="color:var(--muted);margin-top:0">이제 GitHub 토큰을 <b>관리자 비밀번호로 암호화</b>해서 보관합니다. 비밀번호를 정하면 이 기기에서 쓰던 연결이 그대로 이어집니다.</p>` : `
        <p style="color:var(--muted);margin-top:0">글을 GitHub 저장소 <b>${esc(S.owner)}/${esc(S.repo)}</b>에 저장하려면 토큰이 필요합니다.
        토큰은 아래에서 정하는 <b>관리자 비밀번호로 암호화</b>되어 이 기기에만 보관됩니다.</p>
        <ol>
          <li><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub 토큰 만들기 페이지</a>를 엽니다.</li>
          <li>Repository access → <b>Only select repositories</b> → <code>${esc(S.repo)}</code></li>
          <li>Permissions → <b>+ Add permissions</b> → <b>Contents</b> → <b>Read and write</b></li>
          <li><b>Generate token</b> 후 나온 값(github_pat_…)을 아래에 붙여 넣습니다.</li>
        </ol>
        <input class="field" id="tok" type="password" placeholder="github_pat_로 시작하는 토큰" autocomplete="off">`}
        <h3 style="font-size:16px;margin:18px 0 6px">관리자 비밀번호</h3>
        <input class="field" id="pw1" type="password" placeholder="비밀번호 (영문+숫자 8자 이상)" autocomplete="new-password">
        <input class="field" id="pw2" type="password" placeholder="비밀번호 확인" autocomplete="new-password" style="margin-top:6px">
        <p class="pw-rule">글쓰기 화면을 열 때마다 이 비밀번호를 입력합니다. 잊으면 토큰을 새로 만들어 다시 연결하면 됩니다. GitHub 비밀번호와는 다르게 정하세요.</p>
        ${err ? `<p style="color:#c0392b;font-size:14px">${esc(err)}</p>` : ""}
        <div class="actions"><button class="btn primary" id="saveTok">${presetToken ? "저장" : "연결"}</button></div>
      </div>`;
    document.getElementById("saveTok").onclick = async () => {
      const v = presetToken || document.getElementById("tok").value.trim();
      const pw = document.getElementById("pw1").value, pw2 = document.getElementById("pw2").value;
      if (!v) return;
      const prob = pwProblem(pw, pw2);
      if (prob) return showSetup(prob, presetToken);
      token = v;
      try {
        const repo = await gh("");
        if (!repo) throw new Error("저장소를 찾을 수 없습니다. 토큰에서 저장소를 올바르게 골랐는지 확인하세요.");
        if (repo.permissions && !repo.permissions.push) throw new Error("이 토큰에는 쓰기 권한이 없습니다. Contents: Read and write를 확인하세요.");
        store.set("gh_vault", await seal(v, pw));
        store.del("gh_token");                       // 예전 방식(암호화 안 된 토큰) 삭제
        sess.set("gh_token", v); touch();
        start();
      } catch (e) { token = null; showSetup("연결 실패: " + e.message, presetToken); }
    };
  }

  // ---------- 2) 잠금 해제 ----------
  function showUnlock(msg) {
    app.innerHTML = `
      <div class="panel lock-box">
        <div class="ic">🔒</div>
        <h2>관리자 잠금 해제</h2>
        ${msg ? `<p style="color:var(--muted);font-size:14px">${esc(msg)}</p>` : ""}
        <input class="field" id="pw" type="password" placeholder="관리자 비밀번호" autocomplete="current-password">
        <div class="actions" style="justify-content:center"><button class="btn primary" id="unlock">잠금 해제</button></div>
        <p style="font-size:13px;margin-top:18px"><a href="#" id="forgot">비밀번호를 잊었어요</a></p>
      </div>`;
    const pwEl = document.getElementById("pw");
    pwEl.focus();
    const go = async () => {
      const f = JSON.parse(store.get("gh_fail") || '{"n":0,"until":0}');
      if (Date.now() < f.until) return showUnlock(`잠시 후 다시 시도하세요 (${Math.ceil((f.until - Date.now()) / 1000)}초).`);
      try {
        const t = await unseal(store.get("gh_vault"), pwEl.value);
        store.del("gh_fail");
        token = t; sess.set("gh_token", t); touch();
        start();
      } catch (e) {
        f.n += 1;
        if (f.n >= 5) { f.until = Date.now() + 60000 * Math.pow(2, f.n - 5); }
        store.set("gh_fail", JSON.stringify(f));
        showUnlock(f.n >= 5 ? `비밀번호가 ${f.n}번 틀렸습니다. 잠시 후 다시 시도하세요.` : `비밀번호가 맞지 않습니다. (${f.n}/5)`);
      }
    };
    document.getElementById("unlock").onclick = go;
    pwEl.onkeydown = e => { if (e.key === "Enter") go(); };
    document.getElementById("forgot").onclick = e => {
      e.preventDefault();
      if (confirm("이 기기의 글쓰기 연결을 지우고 처음부터 다시 연결할까요?\n(GitHub에서 토큰을 새로 만들어야 합니다. 예전 토큰은 GitHub 설정에서 폐기하세요.)")) {
        store.del("gh_vault"); store.del("gh_fail"); showSetup();
      }
    };
  }

  // ---------- 3) 메인 화면 ----------
  async function start() {
    startLockWatch();
    app.innerHTML = `
      <div class="tabs">
        <button class="btn on" id="tabWrite">✎ 새 글 쓰기</button>
        <button class="btn" id="tabManage">글 관리</button>
        <button class="btn" id="tabDrafts">📝 임시저장</button>
        <button class="btn" id="tabSite">⚙ 홈페이지 관리</button>
        <span class="who">${esc(S.repo)} · <a href="#" id="lockNow">🔒 잠그기</a> · <a href="#" id="logout">연결 해제</a></span>
      </div>
      <div id="view"></div>`;
    document.getElementById("tabWrite").onclick = () => openEditor(null);
    document.getElementById("tabManage").onclick = showManage;
    document.getElementById("tabDrafts").onclick = showDrafts;
    document.getElementById("tabSite").onclick = showSiteAdmin;
    document.getElementById("lockNow").onclick = e => { e.preventDefault(); lock("잠갔습니다."); };
    document.getElementById("logout").onclick = e => {
      e.preventDefault();
      if (confirm("이 기기에서 글쓰기 연결을 완전히 해제할까요?\n다시 쓰려면 토큰과 비밀번호를 새로 입력해야 합니다.")) {
        store.del("gh_vault"); token = null; sess.del("gh_token"); showSetup();
      }
    };
    try { posts = await readIndex(); }
    catch (e) {
      if (/^401/.test(e.message)) { store.del("gh_vault"); token = null; sess.del("gh_token"); return showSetup("토큰이 만료되었거나 폐기되었습니다. 새 토큰으로 다시 연결해 주세요."); }
      toast("글 목록을 불러오지 못했습니다: " + esc(e.message));
    }
    updateDraftCount();
    const editId = new URLSearchParams(location.search).get("edit");
    openEditor(editId ? posts.find(p => p.id === editId) || null : null);
  }

  function setTab(name) {
    ["Write", "Manage", "Drafts", "Site"].forEach(n => document.getElementById("tab" + n).classList.toggle("on", name === n.toLowerCase()));
    document.getElementById("tabWrite").textContent = editing && name === "write" ? "✎ 글 수정 중" : "✎ 새 글 쓰기";
  }
  const leaveOK = () => !dirty || confirm("작성 중인 내용이 있습니다. 이동할까요? (임시저장에 남아 있습니다)");

  // ---------- 임시저장 (여러 개) ----------
  const draftKeys = () => store.keys().filter(k => k.startsWith("draft_"));
  function updateDraftCount() {
    const b = document.getElementById("tabDrafts");
    if (b) { const n = draftKeys().length; b.textContent = "📝 임시저장" + (n ? ` ${n}` : ""); }
  }
  function collectForm() {
    return {
      title: document.getElementById("title").value,
      cat: document.getElementById("cat").value,
      date: document.getElementById("date").value,
      tags: document.getElementById("tags").value,
      featured: document.getElementById("featured").checked,
      body: editor ? editor.getContents() : "",
      postId: editing ? editing.id : null,
      at: Date.now()
    };
  }
  function saveDraftNow() {
    try {
      const f = collectForm();
      if (!f.title.trim() && !textOf(f.body)) return;
      store.set(draftKey, JSON.stringify(f));
      const st = document.getElementById("status");
      if (st) st.textContent = "임시저장됨 " + new Date().toLocaleTimeString().slice(0, -3);
      updateDraftCount();
    } catch (e) {}
  }
  function showDrafts() {
    if (!leaveOK()) return;
    if (editor && draftKey && dirty) saveDraftNow();
    dirty = false; editing = null;
    setTab("drafts");
    const items = draftKeys().map(k => { try { return { k, ...JSON.parse(store.get(k)) }; } catch (e) { return null; } })
      .filter(Boolean).sort((a, b) => b.at - a.at);
    const view = document.getElementById("view");
    view.innerHTML = `<div class="panel"><h2>임시저장 ${items.length}편</h2>
      <p style="color:var(--muted);font-size:14px;margin-top:0">이 기기에만 저장됩니다. 발행하면 목록에서 자동으로 지워집니다.</p>
      ${items.length ? items.map(d => `
        <div class="draft-item">
          <div class="t"><b>${esc(d.title || "(제목 없음)")}</b><small>${d.postId ? "기존 글 수정 중 · " : ""}${new Date(d.at).toLocaleString()} · ${textOf(d.body).length.toLocaleString()}자</small></div>
          <button class="btn sm" data-open="${esc(d.k)}">이어 쓰기</button>
          <button class="btn sm danger" data-del="${esc(d.k)}">삭제</button>
        </div>`).join("") : `<p class="empty">임시저장된 글이 없습니다.</p>`}</div>`;
    view.querySelectorAll("[data-open]").forEach(b => b.onclick = () => {
      const d = JSON.parse(store.get(b.dataset.open));
      openEditor(d.postId ? posts.find(p => p.id === d.postId) || null : null, b.dataset.open);
    });
    view.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
      if (confirm("이 임시저장 글을 삭제할까요?")) { store.del(b.dataset.del); updateDraftCount(); showDrafts(); }
    });
  }

  // ---------- 글쓰기 편집기 ----------
  async function loadBody(post) {
    if (post.format === "html") {
      const f = await getFile(`posts/${post.id}.html`);
      return f ? b64decode(f.content) : "";
    }
    const f = await getFile(`posts/${post.id}.md`);   // 예전 형식 글은 변환해서 엶
    return f ? marked.parse(b64decode(f.content), { breaks: true, gfm: true }) : "";
  }

  async function openEditor(post, fromDraft) {
    if (!fromDraft && !leaveOK()) return;
    if (editor && draftKey && dirty) saveDraftNow();
    editing = post; dirty = false;
    draftKey = fromDraft || (post ? "draft_post_" + post.id : "draft_new_" + Date.now());
    setTab("write");
    const draft = fromDraft ? JSON.parse(store.get(fromDraft) || "{}") : null;
    const view = document.getElementById("view");
    const v = (k, dflt) => draft && draft[k] != null ? draft[k] : dflt;
    view.innerHTML = `
      <div class="panel">
        <input class="title-input" id="title" placeholder="제목을 입력하세요" value="${esc(v("title", post ? post.title : ""))}">
        <div class="counter" id="titleCount"></div>
        <div class="row">
          <div><label>카테고리</label><select class="field" id="cat">${S.categories.map(c => `<option ${v("cat", post && post.category) === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
          <div><label>발행 날짜 (미래로 정하면 예약 발행)</label><input class="field" id="date" type="datetime-local" value="${esc(v("date", toLocalInput(post ? post.date : new Date().toISOString())))}"></div>
          <div><label>태그 (쉼표로 구분)</label><input class="field" id="tags" placeholder="예: 투자심리, ETF" value="${esc(v("tags", post ? (post.tags || []).join(", ") : ""))}"></div>
        </div>
        <label class="feat"><input type="checkbox" id="featured" ${v("featured", post && post.featured) ? "checked" : ""}> 대표글로 지정 (홈 화면 '처음 오셨나요?'에 표시, 최대 3편)</label>
        <div class="meta-row" id="schedNote"></div>
        <textarea id="editor"></textarea>
        <div class="counter" id="bodyCount"></div>
        <div class="actions">
          <span class="status" id="status"></span>
          ${post ? `<a class="btn" href="p/${encodeURIComponent(post.id)}.html" target="_blank">현재 글 보기</a>` : ""}
          <button class="btn" id="saveDraft">임시저장</button>
          <button class="btn" id="preview">미리보기</button>
          <button class="btn primary" id="publish">${post ? "수정 저장" : "발행하기"}</button>
        </div>
      </div>`;

    if (typeof SUNEDITOR === "undefined") {
      document.getElementById("status").textContent = "편집기를 불러오지 못했습니다. 새로고침해 주세요.";
      return;
    }
    let body = draft ? draft.body || "" : "";
    if (post && !draft) {
      document.getElementById("status").textContent = "본문 불러오는 중…";
      body = await loadBody(post).catch(() => "");
      document.getElementById("status").textContent = "";
    }

    editor = SUNEDITOR.create(document.getElementById("editor"), {
      lang: window.SUNEDITOR_LANG && SUNEDITOR_LANG.ko,
      width: "100%", height: "560px", minHeight: "320px",
      placeholder: "본문을 입력하세요. 사진은 끌어다 놓거나 붙여 넣을 수 있습니다.",
      defaultStyle: "font-family: Pretendard, sans-serif; font-size: 16px; line-height: 1.9;",
      font: FONTS.map(f => f.css),
      fontSize: [11, 13, 15, 16, 19, 24, 28, 34], fontSizeUnit: "px",
      lineHeights: [{ text: "좁게 1.5", value: 1.5 }, { text: "보통 1.9", value: 1.9 }, { text: "넓게 2.3", value: 2.3 }],
      paragraphStyles: [
        { name: "인용구 · 노른자", class: "__se__q1" },
        { name: "인용구 · 큰따옴표", class: "__se__q2" },
        { name: "인용구 · 테두리 상자", class: "__se__q3" }
      ],
      imageMultipleFile: true, imageResizing: true, imageWidth: "100%", imageFileInput: true, imageUrlInput: false,
      videoFileInput: false, videoWidth: "100%", youtubeQuery: "rel=0",
      linkTargetNewWindow: true, linkProtocol: "https://",
      charCounter: false, showPathLabel: false, resizingBar: false,
      buttonList: [
        ["undo", "redo"],
        ["font", "fontSize", "formatBlock"],
        ["bold", "italic", "underline", "strike", "fontColor", "hiliteColor", "removeFormat"],
        ["align", "lineHeight", "list"],
        ["paragraphStyle", "blockquote", "horizontalRule"],
        ["link", "image", "video", "table"],
        ["fullScreen", "preview"]
      ]
    });
    editor.setContents(body || "");
    // 글꼴 목록을 한글 이름으로 표시
    try {
      document.querySelectorAll(".se-list-font-family .se-btn-list").forEach(b => {
        const f = FONTS.find(x => (b.getAttribute("data-value") || b.textContent).trim() === x.css);
        if (f) b.textContent = f.label;
      });
    } catch (e) {}

    editor.onImageUploadBefore = function (files, info, core, uploadHandler) {
      uploadImages(files).then(result => uploadHandler({ result }))
        .catch(e => { toast("사진 업로드 실패: " + esc(e.message)); uploadHandler({ errorMessage: "사진 업로드 실패" }); });
      return undefined;
    };

    const titleEl = document.getElementById("title");
    const dateEl = document.getElementById("date");
    const update = () => {
      const t = titleEl.value.trim().length;
      document.getElementById("titleCount").innerHTML = `제목 <span class="${t > S.titleMax ? "over" : ""}">${t}</span> / ${S.titleMax}자`;
      const n = textOf(editor.getContents()).length, [lo, hi] = S.bodyTarget;
      const cls = n > hi ? "over" : n >= lo ? "good" : "";
      document.getElementById("bodyCount").innerHTML =
        `본문 <span class="${cls}">${n.toLocaleString()}</span>자 (공백 포함) · 목표 ${lo.toLocaleString()}~${hi.toLocaleString()}자`;
      const iso = dateEl.value ? new Date(dateEl.value).toISOString() : "";
      document.getElementById("schedNote").innerHTML = isFuture(iso)
        ? `<span class="badge sched">예약 발행</span><small style="color:var(--muted)">${new Date(iso).toLocaleString()}부터 방문자에게 보입니다. 주소를 정확히 아는 사람은 그 전에도 볼 수 있습니다.</small>` : "";
      document.getElementById("publish").textContent = editing ? "수정 저장" : isFuture(iso) ? "예약 발행" : "발행하기";
    };
    const autosave = () => {
      dirty = true; update();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveDraftNow, 1200);
    };
    editor.onChange = autosave;
    editor.onInput = autosave;
    [titleEl, dateEl, document.getElementById("tags"), document.getElementById("cat")].forEach(el => el.addEventListener("input", autosave));
    update();

    document.getElementById("saveDraft").onclick = () => { saveDraftNow(); toast("임시저장했습니다. [📝 임시저장] 탭에서 이어 쓸 수 있습니다."); };
    document.getElementById("preview").onclick = () => {
      const w = window.open("", "_blank");
      const base = location.href.replace(/write\.html.*$/, "");
      w.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>미리보기</title><base href="${base}"><link rel="stylesheet" href="assets/style.css"></head>
        <body><article class="article"><div class="cat">${esc(document.getElementById("cat").value)}</div>
        <h1>${esc(titleEl.value)}</h1><div class="content">${DOMPurify.sanitize(editor.getContents(), { ADD_TAGS: ["iframe"], ADD_ATTR: ["allow", "allowfullscreen", "frameborder"] })}</div></article></body></html>`);
      w.document.close();
    };
    document.getElementById("publish").onclick = publish;
  }

  // 사진 업로드: 큰 사진은 줄여서 images/연/월/ 폴더에 저장
  async function uploadImages(files) {
    const st = document.getElementById("status");
    const out = [];
    for (let i = 0; i < files.length; i++) {
      if (st) st.textContent = `사진 올리는 중… (${i + 1}/${files.length})`;
      const { data, ext } = await shrink(files[i]);
      const d = new Date();
      const path = `images/${d.getFullYear()}/${pad(d.getMonth() + 1)}/${newId(d)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
      await putFile(path, data, "사진 업로드");
      out.push({ url: RAW + path, name: files[i].name || path, size: files[i].size || 0 });
    }
    if (st) st.textContent = "사진 업로드 완료";
    return out;
  }
  function dataURLtoBlob(u) {   // 붙여 넣은 사진(data: 주소)을 파일로 바꿈 (보안 정책상 fetch 대신 직접 변환)
    const [head, data] = u.split(",");
    const type = (head.match(/data:([^;]+)/) || [])[1] || "image/png";
    return new Blob([b64u8(data)], { type });
  }

  // 발행 전 안전 처리: 위험 코드 제거, 유튜브 외 삽입 제거, 붙여넣은 사진 업로드, 사진 설명 자동 입력
  async function cleanHTML(html, title) {
    const clean = DOMPurify.sanitize(html.split(RAW).join(""), {
      ADD_TAGS: ["iframe"], ADD_ATTR: ["allow", "allowfullscreen", "frameborder", "target"],
      FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "object", "embed"]
    });
    const box = document.createElement("div");
    box.innerHTML = clean;
    box.querySelectorAll("iframe").forEach(f => {
      if (!/^https:\/\/(www\.)?(youtube\.com|youtube-nocookie\.com)\/embed\//.test(f.getAttribute("src") || "")) f.closest(".se-component") ? f.closest(".se-component").remove() : f.remove();
      else { f.setAttribute("loading", "lazy"); f.setAttribute("title", "동영상"); }
    });
    const pasted = [...box.querySelectorAll('img[src^="data:"]')];
    if (pasted.length) {
      const res = await uploadImages(await Promise.all(pasted.map(i => dataURLtoBlob(i.getAttribute("src")))));
      pasted.forEach((img, i) => img.setAttribute("src", res[i].url.split(RAW).join("")));
    }
    box.querySelectorAll("img").forEach((img, i) => {
      if (!(img.getAttribute("alt") || "").trim()) img.setAttribute("alt", i ? `${title} (${i + 1})` : title);
      img.setAttribute("loading", "lazy");
    });
    box.querySelectorAll("a[href]").forEach(a => { if (/^https?:/.test(a.getAttribute("href")) && a.host !== location.host) { a.target = "_blank"; a.rel = "noopener"; } });
    return box.innerHTML.trim();
  }

  // 발행 / 수정 저장
  async function publish() {
    const title = document.getElementById("title").value.trim();
    if (!title) return toast("제목을 입력해 주세요.");
    if (!textOf(editor.getContents()) && !/<img|<iframe/.test(editor.getContents())) return toast("본문을 입력해 주세요.");
    const btn = document.getElementById("publish");
    btn.disabled = true;
    const status = document.getElementById("status");
    status.textContent = "저장 준비 중…";
    try {
      saveDraftNow();
      const dateVal = document.getElementById("date").value;
      const date = dateVal ? new Date(dateVal).toISOString() : new Date().toISOString();
      const id = editing ? editing.id : newId(new Date());
      const html = await cleanHTML(editor.getContents(), title);
      const firstImg = (html.match(/<img[^>]+src="([^"]+)"/) || [])[1] || "";
      const meta = {
        id, title, format: "html",
        category: document.getElementById("cat").value,
        date,
        updated: new Date().toISOString(),
        tags: document.getElementById("tags").value.split(",").map(s => s.trim()).filter(Boolean),
        summary: textOf(html).slice(0, 120),
        thumbnail: /^https?:/.test(firstImg) ? "" : firstImg,
        featured: document.getElementById("featured").checked
      };

      status.textContent = "본문 저장 중…";
      await putFile(`posts/${id}.html`, b64encode(html + "\n"), (editing ? "글 수정: " : "새 글: ") + title);
      await putFile(`p/${id}.html`, b64encode(articlePageHTML(meta, html)), "글 페이지: " + title);
      if (editing && editing.format !== "html") await deleteFile(`posts/${id}.md`, "예전 형식 원고 정리").catch(() => {});
      status.textContent = "목록 갱신 중…";
      const list = await readIndex();
      const i = list.findIndex(p => p.id === id);
      if (i >= 0) list[i] = meta; else list.unshift(meta);
      list.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
      await writeIndex(list, "목록 갱신: " + title);
      posts = list;
      await writeSearchFiles(list, status);

      store.del(draftKey);
      updateDraftCount();
      dirty = false;
      editing = meta;
      draftKey = "draft_post_" + id;
      setTab("write");
      btn.textContent = "수정 저장";
      status.textContent = isFuture(date) ? "예약 발행 완료" : "저장 완료";
      toast(`${isFuture(date) ? "예약 발행되었습니다." : "저장되었습니다."} 사이트 반영까지 1~2분 걸립니다. <a href="p/${encodeURIComponent(id)}.html" target="_blank">글 보기</a>`, 7000);
    } catch (e) {
      status.textContent = "";
      toast("저장 실패: " + esc(e.message) + " — 내용은 임시저장되어 있습니다.", 7000);
    } finally { btn.disabled = false; }
  }

  // ---------- 글 관리 ----------
  async function showManage() {
    if (!leaveOK()) return;
    if (editor && draftKey && dirty) saveDraftNow();
    dirty = false; editing = null;
    setTab("manage");
    const view = document.getElementById("view");
    view.innerHTML = `<div class="panel"><p class="empty">불러오는 중…</p></div>`;
    try { posts = await readIndex(); } catch (e) { toast("목록을 불러오지 못했습니다: " + esc(e.message)); }
    posts.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    view.innerHTML = `<div class="panel">
      <h2>내 글 ${posts.length}편</h2>
      ${posts.length ? posts.map(p => `
        <div class="manage-item">
          <div class="t"><b>${esc(p.title)}</b><small>${isFuture(p.date) ? `<span class="badge sched">예약 ${new Date(p.date).toLocaleString()}</span> ` : ""}${p.featured ? `<span class="badge">대표글</span> ` : ""}${esc(p.category || "")} · ${fmtDate(p.date)}</small></div>
          <a class="btn sm" href="p/${encodeURIComponent(p.id)}.html" target="_blank">보기</a>
          <button class="btn sm" data-edit="${esc(p.id)}">수정</button>
          <button class="btn sm danger" data-del="${esc(p.id)}">삭제</button>
        </div>`).join("") : `<p class="empty">아직 글이 없습니다.</p>`}
    </div>`;
    view.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => openEditor(posts.find(p => p.id === b.dataset.edit)));
    view.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      const p = posts.find(x => x.id === b.dataset.del);
      if (!confirm(`「${p.title}」을(를) 삭제할까요?\n저장소에서 지워지며, GitHub 기록(커밋)으로만 되살릴 수 있습니다.`)) return;
      b.disabled = true;
      try {
        await deleteFile(`posts/${p.id}.${p.format === "html" ? "html" : "md"}`, "글 삭제: " + p.title);
        await deleteFile(`p/${p.id}.html`, "글 페이지 삭제: " + p.title).catch(() => {});
        const list = (await readIndex()).filter(x => x.id !== p.id);
        await writeIndex(list, "목록 갱신(삭제): " + p.title);
        await writeSearchFiles(list).catch(() => {});
        toast("삭제되었습니다.");
        showManage();
      } catch (e) { b.disabled = false; toast("삭제 실패: " + esc(e.message)); }
    });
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
    const AB = d.about || {}, PR = d.principles || {};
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

        <h3>소개 페이지</h3>
        <label>맨 위 부제</label><input class="field" id="a_alead" value="${esc(AB.lead)}">
        <label>아래 안내 — 제목</label><input class="field" id="a_abt" value="${esc(AB.bookTitle)}">
        <label>아래 안내 — 내용 (문단 사이는 빈 줄)</label><textarea class="field" id="a_abx" rows="3">${esc(AB.bookText)}</textarea>

        <h3>나의 투자 이야기 (소개 페이지 본문)</h3>
        <label>본문 — <code>## 제목</code>은 중간 제목, 빈 줄은 문단 나눔, <code>**글자**</code>는 굵게</label>
        <textarea class="field" id="a_story" rows="16">${esc(d.story)}</textarea>
        <div class="counter" id="a_storyCount"></div>

        <h3>원칙 페이지</h3>
        <label>맨 위 부제</label><input class="field" id="r_lead" value="${esc(PR.lead)}">
        <label>첫째 칸 — 제목</label><input class="field" id="r_ht" value="${esc(PR.healthyTitle)}">
        <label>첫째 칸 — 설명 (문단 사이는 빈 줄)</label><textarea class="field" id="r_hx" rows="3">${esc(PR.healthyText)}</textarea>
        <div class="two"><div><label>'건강한 투자' 뜻</label><input class="field" id="r_hd" value="${esc(PR.healthyDef)}"></div>
        <div><label>'행복한 투자' 뜻</label><input class="field" id="r_pd" value="${esc(PR.happyDef)}"></div></div>
        <label>둘째 칸 — 제목</label><input class="field" id="r_st" value="${esc(PR.simpleTitle)}">
        <label>둘째 칸 — 내용 (문단 사이는 빈 줄)</label><textarea class="field" id="r_sx" rows="4">${esc(PR.simpleText)}</textarea>
        <label>셋째 칸 — 제목</label><input class="field" id="r_rt" value="${esc(PR.rulesTitle)}">
        <label>셋째 칸 — 원칙 목록 (한 줄에 하나, 번호는 자동)</label><textarea class="field" id="r_rules" rows="10">${esc((PR.rules || []).join("\n"))}</textarea>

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
        about: { ...AB, lead: v("a_alead").trim(), bookTitle: v("a_abt").trim(), bookText: v("a_abx").trim() },
        principles: {
          ...PR, lead: v("r_lead").trim(),
          healthyTitle: v("r_ht").trim(), healthyText: v("r_hx").trim(), healthyDef: v("r_hd").trim(), happyDef: v("r_pd").trim(),
          simpleTitle: v("r_st").trim(), simpleText: v("r_sx").trim(),
          rulesTitle: v("r_rt").trim(), rules: list("r_rules")
        },
        disclaimer: v("a_disc").trim(),
        categories: list("a_cats")
      };
      const btn = document.getElementById("a_save"), st = document.getElementById("a_status");
      btn.disabled = true; st.textContent = "저장 중…";
      try {
        await putFile("data/site.json", b64encode(JSON.stringify(out, null, 2) + "\n"), "홈페이지 정보 수정");
        d = out; Object.assign(S, out);
        st.textContent = "홈 화면(검색용) 갱신 중…";
        await writeHome(posts.length ? posts : await readIndex());
        st.textContent = "소개·원칙 페이지(검색용) 갱신 중…";
        await writeStaticPage("about.html", renderAboutSections());
        await writeStaticPage("principles.html", renderPrinciplesSections());
        st.textContent = "저장 완료";
        toast(`저장되었습니다. 1~2분 뒤 반영됩니다. <a href="index.html" target="_blank">홈 보기</a>`, 6000);
      } catch (e) { st.textContent = ""; toast("저장 실패: " + esc(e.message), 6000); }
      finally { btn.disabled = false; }
    };
  }

  ready(() => {
    renderChrome("write");
    const s = sess.get("gh_token");
    if (s && Date.now() - (+sess.get("gh_last") || 0) < LOCK_MS) { token = s; touch(); start(); }
    else if (store.get("gh_vault")) showUnlock();
    else if (store.get("gh_token")) showSetup("", store.get("gh_token"));   // 예전 방식 연결 → 비밀번호 설정으로 전환
    else showSetup();
  });
})();
