(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const toggle = byId("toggle");
  const state = byId("state");
  const hint = byId("hint");
  const query = byId("query");
  const list = byId("terms");
  const clean = s => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  const rows = NAI_KO.terms.map(([jp, ko, note]) => ({jp, ko, note, key: clean(jp + " " + ko)}));
  const label = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  function draw() {
    const term = clean(query.value);
    const visible = rows.filter(row => row.key.includes(term));
    const result = document.createDocumentFragment();
    for (const {jp, ko, note} of visible) {
      const line = document.createElement("li");
      const pair = document.createElement("div");
      pair.className = "term";
      const original = label("span", jp);
      original.lang = "ja";
      pair.append(original, label("strong", ko));
      line.append(pair);
      if (note) line.append(label("p", note));
      result.append(line);
    }
    if (!visible.length) {
      const empty = label("li", "일치하는 메뉴가 없어요. 짧은 단어로 검색해 보세요.");
      empty.className = "empty";
      result.append(empty);
    }
    list.replaceChildren(result);
    list.scrollTop = 0;
    byId("count").textContent = term ? visible.length + "개 검색됨" : "전체 " + rows.length + "개";
  }
  query.addEventListener("input", draw);
  draw();

  // Ask only our content script for a boolean. No URL, title or prompt is needed.
  async function imageTab() {
    try {
      const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
      const res = await chrome.tabs.sendMessage(tab.id, {type:"menu-status"});
      return res?.image === true;
    } catch { return false; }
  }
  let here = false;
  let saved = true;
  function show(enabled) {
    saved = enabled;
    toggle.checked = enabled;
    toggle.disabled = false;
    state.removeAttribute("data-error");
    state.textContent = enabled
      ? (here ? "이 탭에서 일본어 메뉴를 한국어로 표시해요." : "노벨AI 이미지 생성 화면에서 자동으로 켜져요.")
      : "원래 메뉴를 표시해요. 사전은 계속 쓸 수 있어요.";
    hint.hidden = here || !enabled;
  }
  function error(message) {
    state.setAttribute("data-error", "");
    state.textContent = message;
  }
  toggle.addEventListener("change", async () => {
    const next = toggle.checked;
    toggle.disabled = true;
    try {
      await chrome.storage.local.set({enabled: next});
      show(next);
    } catch {
      show(saved);
      error("설정을 저장하지 못했어요. 잠시 후 다시 시도하세요.");
    }
  });
  Promise.all([imageTab(), chrome.storage.local.get({enabled:true})])
    .then(([open, config]) => {
      here = open;
      show(config.enabled !== false);
    }).catch(() => error("설정을 읽지 못했어요. 확장 메뉴를 다시 여세요."));
})();
