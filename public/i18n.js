/* 中英雙語（2026-12-08）
   - 預設繁體中文；右上角「中／EN」切換，選擇存在 localStorage（hq:lang），下次打開維持。
   - 英文模式：畫面上新出現的中文文字，依 /i18n/en.js 的對照表換成英文（產品名、品牌名不翻）。
   - 中文模式：把畫面上的英文小標換成中文（ZH 對照表）。
   - 切換時重新整理頁面（網址與店家參數不變）。
   要改翻譯：改 /i18n/en.js（中文原文 → 英文）。{} 代表會變動的字（姓名、數字…），英文裡依序填入；
   需要換順序時寫 {1}、{2}。 */
(function(){
  "use strict";
  var KEY = "hq:lang";
  var lang = "zh";
  try { var q = new URLSearchParams(location.search).get("lang"); if (q === "en" || q === "zh") localStorage.setItem(KEY, q); } catch (e) {}
  try { lang = localStorage.getItem(KEY) === "en" ? "en" : "zh"; } catch (e) {}
  window.LANG = lang;
  document.documentElement.lang = lang === "en" ? "en" : "zh-Hant";
  document.documentElement.setAttribute("data-lang", lang);

  var CJK = /[㐀-鿿！-～　-〿]/;
  var EXACT = Object.create(null), PATS = [];
  function addEntry(k, v){
    k = String(k).trim(); if (!k) return;
    if (k.indexOf("{}") < 0) { EXACT[k] = v; return; }
    /* 前後的 {} 常是圖示，畫面上的文字不含它：多放一份沒有 {} 的版本 */
    var ks = k.replace(/^\{\}\s*|\s*\{\}$/g, "").trim();
    var vs = String(v).replace(/^\{\d*\}\s*|\s*\{\d*\}$/g, "").trim();
    if (ks && ks !== k && ks.indexOf("{}") < 0 && !(ks in EXACT) && vs.indexOf("{") < 0) EXACT[ks] = vs;
    else if (ks && ks !== k && ks.indexOf("{}") >= 0 && /\{\}\s*$/.test(k) && /\s*\{\d*\}$/.test(String(v))) pat(ks, String(v).replace(/\s*\{\d*\}$/, ""));
    pat(k, v);
  }
  function pat(k, v){
    var parts = k.split("{}").map(function(s){ return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); });
    var re = new RegExp("^" + parts.join("([\\s\\S]*?)") + "$");
    PATS.push({ re: re, v: v, n: k.length });
  }
  var src = lang === "en" ? (window.I18N_EN || {}) : (window.I18N_ZH || {});
  Object.keys(src).forEach(function(k){ addEntry(k, src[k]); });
  PATS.sort(function(a, b){ return b.n - a.n; });

  function fill(v, args){
    var i = 0;
    return String(v).replace(/\{(\d*)\}/g, function(_, n){ var a = n ? args[+n - 1] : args[i++]; if (a == null) return ""; a = String(a).trim(); var t = tr(a, true); return t == null ? a : t; });
  }
  /* 回傳翻好的字；查不到回傳 null */
  function tr(s, loose){
    if (s == null) return null;
    s = String(s);
    var m = s.match(/^(\s*)([\s\S]*?)(\s*)$/), pre = m[1], core = m[2], post = m[3];
    if (!core) return null;
    if (core in EXACT) return pre + EXACT[core] + post;
    if (lang === "en" && !CJK.test(core)) return loose ? s : null;
    for (var i = 0; i < PATS.length; i++) {
      var r = core.match(PATS[i].re);
      if (r) return pre + fill(PATS[i].v, r.slice(1)) + post;
    }
    if (lang === "zh") return loose ? s : null;
    /* 前面有項目符號「・」的，拿掉再查一次 */
    var bm = core.match(/^([・•·]\s*)([\s\S]+)$/);
    if (bm) { var bt = tr(bm[2]); if (bt != null) return pre + "• " + bt.trim() + post; }
    /* 前後有引號「」“”的，拿掉引號再查一次 */
    var qm = core.match(/^([「“『"])([\s\S]+)([」”』"])$/);
    if (qm) { var qt = tr(qm[2]); if (qt != null) return pre + "“" + qt.trim() + "”" + post; }
    /* 多項以「、」或換行連在一起 */
    var seps = [["\n", "\n"], ["、", ", "], ["，", ", "], ["・", " · "], ["：", ": "], [":", ": "]];
    for (var j = 0; j < seps.length; j++) {
      var sp = seps[j];
      if (core.indexOf(sp[0]) > 0) {
        var bits = core.split(sp[0]), ok = true;
        var out = bits.map(function(b){ var t = tr(b); if (t == null) { if (CJK.test(b)) ok = false; return b; } return t; });
        if (ok) return pre + out.join(sp[1]).replace(/ +\n/g, "\n") + post;
      }
    }
    return loose ? s : null;
  }
  window.L = function(s){ if (s == null) return s; var t = tr(s); return t == null ? s : t; };
  window.L.tr = tr;
  window.i18t = window.L;

  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, CODE: 1 };
  var ATTRS = ["placeholder", "title", "aria-label", "alt", "content", "data-hint"];
  function doText(n){
    var p = n.parentNode; if (!p || SKIP[p.nodeName] || (p.closest && p.closest("[data-noi18n]"))) return;
    var v = n.nodeValue; if (!v || !v.trim()) return;
    if (lang === "en" && !CJK.test(v) && !(v.trim() in EXACT)) return;
    var t = tr(v); if (t == null || t === v) return;
    if (lang === "en") t = spaced(n, t);
    n.nodeValue = t;
  }
  /* 中文前後不用空格，英文要：跟旁邊的字黏在一起時補一個空格 */
  var BLOCK = /^(P|DIV|LI|UL|OL|H[1-6]|SECTION|ARTICLE|HEADER|FOOTER|BUTTON|LABEL|TD|TH|BLOCKQUOTE|FIGCAPTION|BR|BODY|FORM|NAV|DD|DT|SUMMARY|DETAILS)$/;
  function near(n, dir){
    var cur = n;
    while (cur) {
      var s = dir < 0 ? cur.previousSibling : cur.nextSibling;
      if (s) {
        if (s.nodeType === 1 && (BLOCK.test(s.nodeName) || s.nodeName === "IMG" || s.nodeName === "SVG" || s.nodeName === "svg")) return null;
        var tx = s.textContent;
        if (tx) return tx;
        cur = s; continue;
      }
      cur = cur.parentNode;
      if (!cur || cur.nodeType !== 1 || BLOCK.test(cur.nodeName)) return null;
      if (cur.nodeName === "SPAN" && /^(flex|grid|block|inline-block|inline-flex)/.test((getComputedStyle(cur).display) || "")) return null;
    }
    return null;
  }
  function spaced(n, t){
    var nx = near(n, 1), pv = near(n, -1);
    if (nx && /^[^\s,.!?;:)\]」』”’%·…]/.test(nx) && /[^\s(“‘「]$/.test(t)) t = t + " ";
    if (pv && /[^\s(\[「『“‘]$/.test(pv) && /^[^\s,.!?;:)%·…'’]/.test(t)) t = " " + t;
    return t;
  }
  function doAttrs(el){
    if (el.closest && el.closest("[data-noi18n]")) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i]; if (!el.hasAttribute(a)) continue;
      if (a === "content" && el.nodeName !== "META") continue;
      var v = el.getAttribute(a), t = tr(v); if (t != null && t !== v) el.setAttribute(a, t);
    }
    if (el.nodeName === "INPUT" && (el.type === "button" || el.type === "submit") && el.value) { var t2 = tr(el.value); if (t2 != null) el.value = t2; }
  }
  function walk(root){
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) { doAttrs(root); if (SKIP[root.nodeName]) return; }
    var tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null), n;
    while ((n = tw.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }
  window.L.walk = walk;
  var mo = new MutationObserver(function(list){
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.type === "characterData") doText(r.target);
      else if (r.type === "attributes") doAttrs(r.target);
      else for (var j = 0; j < r.addedNodes.length; j++) walk(r.addedNodes[j]);
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  /* 跳出的提示框、複製到剪貼簿的文字 */
  if (lang === "en") {
    ["alert", "confirm", "prompt"].forEach(function(f){ var o = window[f]; if (!o) return; window[f] = function(m){ var a = [].slice.call(arguments); a[0] = window.L(m); return o.apply(window, a); }; });
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        var ow = navigator.clipboard.writeText.bind(navigator.clipboard);
        navigator.clipboard.writeText = function(t){ return ow(window.L(t)); };
      }
    } catch (e) {}
    try {
      var d = Object.getOwnPropertyDescriptor(Document.prototype, "title");
      Object.defineProperty(document, "title", { configurable: true, get: function(){ return d.get.call(document); }, set: function(v){ d.set.call(document, window.L(v)); } });
    } catch (e) {}
  }

  /* 切換鈕 */
  function addToggle(){
    if (document.getElementById("langTg")) return;
    var h = document.querySelector("header.top"); if (!h) return;
    var b = document.createElement("button");
    b.id = "langTg"; b.type = "button"; b.className = "lang-tg"; b.setAttribute("data-noi18n", "");
    b.setAttribute("aria-label", lang === "en" ? "切換成中文" : "Switch to English");
    b.innerHTML = '<span class="' + (lang === "zh" ? "on" : "") + '">中</span><i>／</i><span class="' + (lang === "en" ? "on" : "") + '">EN</span>';
    b.addEventListener("click", function(){
      try { localStorage.setItem(KEY, lang === "en" ? "zh" : "en"); } catch (e) {}
      var u = new URL(location.href); u.searchParams.delete("lang"); location.replace(u.toString());
    });
    var box = h.querySelector(".tools"); if (!box) { box = document.createElement("div"); box.className = "tools"; h.appendChild(box); }
    box.appendChild(b);
  }
  var css = document.createElement("style");
  css.textContent =
    "header.top .tools{display:flex;align-items:center;gap:12px;margin-left:auto;flex:none}" +
    ".lang-tg{display:inline-flex;align-items:center;gap:1px;min-height:34px;padding:0 12px;border:1px solid rgba(156,122,69,.45);border-radius:999px;background:rgba(255,255,255,.55);color:#8A8470;font:500 13px/1 'Noto Sans TC',system-ui,sans-serif;letter-spacing:.04em;cursor:pointer;-webkit-tap-highlight-color:transparent;white-space:nowrap}" +
    ".lang-tg i{font-style:normal;opacity:.5;margin:0 2px}.lang-tg span.on{color:#2B2A22;font-weight:700}" +
    ".lang-tg:focus-visible{outline:2px solid #9C7A45;outline-offset:2px}" +
    "html[data-lang=en] body{word-break:normal;overflow-wrap:break-word;hyphens:manual}" +
    "html[data-lang=en] .nb,html[data-lang=en] nobr{white-space:normal!important}" +
    "header.top .brand{white-space:nowrap;flex:none}" +
    "@media (max-width:440px){header.top .brand em{display:none}header.top{gap:8px}.lang-tg{min-height:32px;padding:0 10px}}";
  (document.head || document.documentElement).appendChild(css);
  function start(){ addToggle(); walk(document.documentElement); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
