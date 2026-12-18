"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const read = path => readFileSync(join(__dirname, "..", path), "utf8");
const dictionary = read("dictionary.js");
const { terms, translate } = vm.runInNewContext(dictionary + "\nNAI_KO");

test("all glossary items have unique labels and round-trip through the translator", () => {
  assert.ok(terms.length >= 171);
  assert.equal(new Set(terms.map(([source]) => source)).size, terms.length);
  for (const [source, ko] of terms) {
    assert.match(ko, /[가-힣]/);
    assert.equal(translate(source), ko);
    assert.equal(translate(ko), ko);
  }
});

test("numbers, surrounding whitespace, presets and attribute-only labels", () => {
  assert.equal(translate("  ２枚のみ生成\n"), "  2장만 생성\n");
  assert.equal(translate("キャラクター １２"), "캐릭터 12");
  assert.equal(translate("UC Preset：標準"), "네거티브: 표준");
  assert.equal(translate("menu"), "menu");
  assert.equal(translate("menu", true), "메뉴");
  assert.equal(translate("設定, other text"), "設定, other text");
});

test("only the expected permission and image routes are requested", () => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.deepEqual(manifest.permissions, ["storage"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts.length, 1);
  const [script] = manifest.content_scripts;
  assert.equal(script.all_frames, false);
  assert.deepEqual(script.js, ["dictionary.js", "content.js"]);
  assert.deepEqual(script.matches, [
    "https://novelai.net/image", "https://novelai.net/image?*", "https://novelai.net/image/*"
  ]);
  for (const path of [...script.js, manifest.background.service_worker, manifest.action.default_popup]) {
    assert.ok(read(path).length > 0);
  }
});

test("popup and worker share all four bundled icon sizes", () => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.equal(manifest.background.service_worker, "icons.js");
  assert.match(read("popup.html"), /<script defer src="icons.js"><\/script>/);
  const logo = {};
  const source = read("icons.js");
  const icons = vm.runInNewContext(source + "\nicons", {
    document: {getElementById: id => id === "logo" && logo}
  });
  assert.equal(logo.src, "data:image/png;base64," + icons[48]);
  assert.deepEqual(Object.keys(icons), ["16", "32", "48", "128"]);
  for (const [size, png] of Object.entries(icons)) {
    const bytes = Buffer.from(png, "base64");
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(bytes.readUInt32BE(16), Number(size));
    assert.equal(bytes.readUInt32BE(20), Number(size));
  }
});

// A small DOM fixture for the nodes and events used by content.js.
function element(tagName, attributes, ...children) {
  const node = {
    tagName, nodeType: 1, isConnected: true, childNodes: [],
    getAttribute: key => attributes[key] ?? null,
    hasAttribute: key => Object.hasOwn(attributes, key),
    setAttribute: (key, value) => { attributes[key] = value; },
    matches: selectors => selectors.split(",").some(s =>
      s === tagName.toLowerCase() || (s === "[contenteditable]" && node.hasAttribute("contenteditable"))),
    closest: selectors => node.matches(selectors) ? node : node.parentElement?.closest(selectors)
  };
  node.childNodes = children.map(child => Object.assign(
    typeof child === "string" ? {nodeType: 3, isConnected: true, data: child} : child,
    {parentElement: node, parentNode: node}
  ));
  return node;
}

async function page(pathname = "/image") {
  const button = element("BUTTON", {title: "設定", "aria-label": "menu"}, "  生成  ");
  const editor = element("DIV", {contenteditable: "true"}, "設定");
  const textarea = element("TEXTAREA", {}, "生成");
  const input = element("INPUT", {placeholder: "シード", value: "生成"});
  const body = element("BODY", {}, button, editor, textarea, input);
  const document = {body, documentElement: element("HTML", {}, body)};
  const location = {hostname: "novelai.net", protocol: "https:", pathname};
  const events = {};
  const chrome = {
    runtime: {},
    storage: {
      local: {get: async () => ({enabled: true})},
      onChanged: {addListener: fn => { events.storage = fn; }}
    }
  };
  vm.runInNewContext(dictionary + "\n" + read("content.js"), {
    location, document, chrome,
    window: {addEventListener: (name, fn) => { events[name] = fn; }},
    MutationObserver: class {
      constructor(fn) { events.mutate = fn; }
      observe() {}
    }
  });
  await new Promise(resolve => setImmediate(resolve));
  const toggle = value => events.storage({enabled: {newValue: value}}, "local");
  return {button, editor, textarea, input, events, toggle, location};
}

test("the switch restores exact text and labels without editing prompt values", async () => {
  const {button, editor, textarea, input, toggle, events} = await page();
  assert.equal(button.childNodes[0].data, "  생성  ");
  assert.equal(button.getAttribute("title"), "설정");
  assert.equal(button.getAttribute("aria-label"), "메뉴");
  assert.equal(input.getAttribute("placeholder"), "시드");
  events.mutate([{type: "characterData", target: editor.childNodes[0]}]);
  assert.equal(editor.childNodes[0].data, "設定");
  assert.equal(textarea.childNodes[0].data, "生成");
  assert.equal(input.getAttribute("value"), "生成");
  toggle(false);
  assert.equal(button.childNodes[0].data, "  生成  ");
  assert.equal(button.getAttribute("aria-label"), "menu");
  assert.equal(input.getAttribute("placeholder"), "シード");
});

test("app changes survive toggling and translation stops on other routes", async () => {
  const {button, events, toggle, location} = await page("/image/settings");
  const target = button.childNodes[0];
  target.data = "保存";
  events.mutate([{type: "characterData", target}]);
  assert.equal(target.data, "저장");
  toggle(false);
  assert.equal(target.data, "保存");
  toggle(true);
  location.pathname = "/stories";
  events.popstate();
  assert.equal(target.data, "保存");
  const other = await page("/image-preview");
  assert.equal(other.events.storage, undefined);
  assert.equal(other.button.getAttribute("title"), "設定");
});

test("popup searches in both languages while disabled and stores only the toggle", async () => {
  function node() {
    return {
      value: "", children: [], events: {},
      append(...items) { this.children.push(...items); },
      replaceChildren(fragment) { this.children = fragment.children; },
      addEventListener(name, fn) { this.events[name] = fn; },
      removeAttribute() {}
    };
  }
  const ids = ["toggle", "state", "hint", "query", "terms", "count"];
  const ui = Object.fromEntries(ids.map(id => [id, node()]));
  const document = {
    getElementById: id => ui[id], createElement: node, createDocumentFragment: node
  };
  const writes = [];
  const chrome = {
    tabs: {query: async () => []},
    storage: {local: {
      get: async () => ({enabled: false}),
      set: async data => writes.push({...data})
    }}
  };
  vm.runInNewContext(dictionary + "\n" + read("popup.js"), {chrome, document});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.toggle.checked, false);
  assert.equal(ui.terms.children.length, terms.length);
  for (const keyword of ["시드 값", "シード値"]) {
    ui.query.value = keyword;
    ui.query.events.input();
    const results = ui.terms.children.map(row => row.children[0].children[1].textContent);
    assert.ok(results.includes("시드값"));
    assert.ok(results.length < terms.length);
  }
  assert.equal(writes.length, 0);
  ui.toggle.checked = true;
  await ui.toggle.events.change();
  assert.deepEqual(writes, [{enabled: true}]);
});
