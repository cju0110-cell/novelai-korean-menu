(() => {
  "use strict";

  const onImagePage = () => location.protocol === "https:" && location.hostname === "novelai.net"
    && (location.pathname === "/image" || location.pathname.startsWith("/image/"));
  if (!onImagePage()) return;

  // Never traverse a prompt editor, even while the app changes tabs or mounts a portal.
  const skip = [
    "head", "script", "style", "noscript", "template", "textarea", "pre", "code", "kbd",
    "svg", "canvas", "iframe", "select", "option", "datalist", "output", "samp",
    "[contenteditable]", '[role="textbox"]', '[role="searchbox"]', '[translate="no"]',
    ".notranslate", ".ProseMirror", ".cm-editor", ".monaco-editor", ".CodeMirror",
    "[data-slate-editor]", "[data-lexical-editor]", "[data-slate-node]", "[data-prompt]"
  ].join(",");
  const attrs = ["aria-label", "title", "placeholder"];
  const history = new WeakMap();
  let enabled = false;
  let active = false;
  let initialized = false;
  let storageChanged = false;

  // Keep the exact source attached to each DOM node. A React update wins over a stale translation.
  function update(node, key) {
    let entries = history.get(node);
    const old = entries?.get(key);
    if (!active && !old) return;
    const raw = key ? node.getAttribute(key) : node.data;
    const ours = old && old.result === raw;
    if (ours && active) return;
    if (old) entries.delete(key);
    if (!raw) return;
    const result = active ? NAI_KO.translate(raw, !!key) : (ours ? old.source : raw);
    if (raw === result) return;
    if (active) {
      if (!entries) history.set(node, entries = new Map());
      entries.set(key, {source: raw, result});
    }
    if (key) node.setAttribute(key, result);
    else node.data = result;
  }

  function blocked(el) {
    return el && el !== document.body && el !== document.documentElement;
  }
  function walk(node) {
    if (node.nodeType === 3) {
      update(node, "");
      return;
    }
    if (node.nodeType !== 1 || (blocked(node) && node.matches(skip))) return;
    for (const name of attrs) if (node.hasAttribute(name)) update(node, name);
    if (node.tagName === "INPUT") return; // Only its display labels above are eligible.
    for (const child of node.childNodes) walk(child);
  }

  function sync() {
    const next = enabled && onImagePage();
    if (active === next) return false;
    active = next;
    walk(document.documentElement);
    return true;
  }

  const observer = new MutationObserver(records => {
    if (!initialized || sync()) return;
    for (const record of records) {
      const t = record.target;
      if (!t.isConnected) continue;
      const container = t.nodeType === 1 ? t : t.parentElement;
      if (!container || blocked(container.closest(skip))) continue;
      if (record.type === "characterData") update(t, "");
      else if (record.type === "attributes") update(t, record.attributeName);
      else for (const child of record.addedNodes) {
        if (child.parentNode === t) walk(child);
      }
    }
  });

  function configure(value) {
    enabled = value !== false;
    if (!initialized) {
      initialized = true;
      observer.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: attrs
      });
    }
    sync();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.enabled) {
      storageChanged = true;
      configure(changes.enabled.newValue);
    }
  });
  chrome.storage.local.get({enabled: true}).then(({enabled}) => {
    if (!storageChanged) configure(enabled);
  }).catch(() => { if (!storageChanged) configure(true); });

  // SPA navigation and restoration from the back/forward cache.
  window.addEventListener("popstate", sync);
  window.navigation?.addEventListener("currententrychange", sync);
  window.addEventListener("pageshow", sync);
  chrome.runtime.onMessage?.addListener((message, sender, reply) => {
    if (message?.type === "menu-status" && sender.id === chrome.runtime.id) {
      reply({image: onImagePage(), active});
    }
  });
})();
