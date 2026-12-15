// =====================================================
//  기술 설정 — 저장소 정보만 담습니다.
//  프로필·경력·책·강의·이야기 등은 글쓰기 화면의 [⚙ 홈페이지 관리]에서 고치세요.
//  (실제 내용은 data/site.json 에 저장됩니다)
// =====================================================
window.SITE = {
  owner: "btyolk",
  repo: "btyolk.github.io",
  branch: "main",
  url: "https://btyolk.github.io",

  title: "방탄노른자",
  tagline: "그대여, 걱정 말아요!",

  // 방문자 통계 — goatcounter.com 가입 후 만든 코드 입력 (예: "bangtanyolk"). 비우면 통계 끔
  goatcounter: "",

  // 글쓰기 도우미 기준
  titleMax: 25,
  bodyTarget: [1500, 2000],

  // 아래는 data/site.json 을 불러오지 못했을 때만 쓰는 최소 기본값
  profile: { name: "방탄노른자", logo: "images/logo.jpg", role: "", intro: [], keywords: [], stats: [] },
  lectures: [], talks: [], books: [], career: [], certificates: [],
  contacts: [], categories: ["일상"], story: "", disclaimer: ""
};
