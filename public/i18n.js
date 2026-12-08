/* 中／EN 雙語切換
   - 預設繁體中文；使用者選的語言記在 localStorage "hq:lang"，下次打開維持同一種語言。
   - 網頁本身仍用中文產生畫面；英文模式時，這支程式依照 /i18n-en.js 的對照表，把畫面上的中文換成英文
     （文字、placeholder、alt、title、aria-label、alert/confirm、網頁標題）。資料庫與寄給店主的內容維持中文。
   - 對照表的 key 是原本的中文；含變數的句子用 {} 代表變數，英文裡用 {1} {2}… 指定順序（只寫 {} 就照原順序）。
   - 新增中文文字時，記得在 /i18n-en.js 補上英文，不然英文模式會顯示中文。 */
(function(){
  var KEY="hq:lang", q=new URLSearchParams(location.search), forced=q.get("lang");
  var lang="zh";
  try{ lang=localStorage.getItem(KEY)||"zh"; }catch(e){}
  if(forced==="en"||forced==="zh"){ lang=forced; try{ localStorage.setItem(KEY,lang); }catch(e){} }
  if(lang!=="en") lang="zh";
  var root=document.documentElement;
  var I={ lang:lang, dict:null, pats:null, v:"20261208" };   /* 改了 i18n-en.js 記得換這個版本號 */
  window.I18N=I;
  function setHtmlLang(){ root.lang = I.lang==="en" ? "en" : "zh-Hant"; root.classList.toggle("lang-en", I.lang==="en"); }
  setHtmlLang();

  /* ---------- 對照表 ---------- */
  var CJK=/[㐀-鿿　-〿！-～]/;
  var norm=function(s){ return String(s).replace(/[ \t\r\f\v\u00a0]*\n[ \t\r\f\v\u00a0]*/g,"\n").replace(/[ \t\r\f\v\u00a0]+/g," ").trim(); };
  var flat=function(s){ return String(s).replace(/\s+/g," ").trim(); };
  function build(){
    if(I.dict||!window.I18N_EN) return !!I.dict;
    var src=window.I18N_EN, d=Object.create(null), pats=[];
    Object.keys(src).forEach(function(k){
      var v=src[k], nk=norm(k);
      if(nk.indexOf("{}")<0){ d[nk]=v; return; }
      var parts=nk.split("{}").map(function(p){ return p.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"); });
      pats.push({ re:new RegExp("^"+parts.join("([\\s\\S]*?)")+"$"), en:v, lit:nk.replace(/\{\}/g,"").length });
    });
    pats.sort(function(a,b){ return b.lit-a.lit; });   /* 字面越長越優先，避免短句型吃掉長句 */
    I.dict=d; I.pats=pats; return true;
  }
  function fill(en,args){
    var k=0;
    return en.replace(/\{(\d*)\}/g,function(_,n){ var v=n?args[+n-1]:args[k++]; return v==null?"":tr(v,true); });
  }
  function look(core){
    var hit=I.dict[core];
    if(hit!=null) return hit;
    for(var i=0;i<I.pats.length;i++){ var m=core.match(I.pats[i].re); if(m) return fill(I.pats[i].en,m.slice(1)); }
    /* 「A、B、C」這種用頓號串起來的清單：逐項翻 */
    if(core.indexOf("、")>0 && core.length<300){
      var items=core.split("、");
      if(items.every(function(x){ return I.dict[x.trim()]!=null; })) return items.map(function(x){ return I.dict[x.trim()]; }).join(", ");
    }
    return null;
  }
  /* 翻一段文字；找不到就回傳原文 */
  function tr(s,inner){
    if(I.lang!=="en"||s==null) return s;
    s=String(s); if(!CJK.test(s)) return s;
    if(!build()) return s;
    var lead=s.match(/^\s*/)[0], tail=s.slice(lead.length).match(/\s*$/)[0], core=norm(s);
    var hit=look(core);
    if(hit==null && core.indexOf("\n")>=0){
      hit=look(flat(core));
      if(hit==null){ /* 多行文字：逐行翻 */
        var any=false, lines=core.split("\n").map(function(l){ var t=l.trim()?tr(l,true):l; if(t!==l) any=true; return t; });
        if(any) hit=lines.join("\n");
      }
    }
    if(hit==null) return s;
    return inner ? hit : lead+hit+tail;
  }
  I.t=tr;
  window.TR=tr;

  /* ---------- 畫面上的文字 ---------- */
  var ATTRS=["placeholder","alt","title","aria-label"];
  var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEXTAREA:1,CODE:1};
  function skipEl(el){ return !el || SKIP[el.nodeName] || (el.closest && el.closest("[data-noi18n],[contenteditable]")); }
  function skipAttr(el){ return !el || el.nodeName==="SCRIPT" || el.nodeName==="STYLE" || (el.closest && el.closest("[data-noi18n],[contenteditable]")); }
  function doText(n){
    if(I.lang!=="en") return;
    var v=n.nodeValue; if(!v||!CJK.test(v)||skipEl(n.parentNode)) return;
    var t=tr(v); if(t!==v){ if(n.__zh==null) n.__zh=v; n.__en=t; n.nodeValue=t; }
  }
  function doAttrs(el){
    if(I.lang!=="en"||skipAttr(el)) return;
    for(var i=0;i<ATTRS.length;i++){ var a=ATTRS[i], v=el.getAttribute&&el.getAttribute(a);
      if(v&&CJK.test(v)){ var t=tr(v); if(t!==v){ el.__zhA=el.__zhA||{}; if(el.__zhA[a]==null) el.__zhA[a]=v; el.setAttribute(a,t); } } }
    if(el.nodeName==="META"&&/description|title/.test((el.getAttribute("name")||"")+(el.getAttribute("property")||""))){
      var c=el.getAttribute("content"); if(c&&CJK.test(c)){ var t2=tr(c); if(t2!==c){ el.__zhA=el.__zhA||{}; if(el.__zhA.content==null) el.__zhA.content=c; el.setAttribute("content",t2); } } }
  }
  function walk(node){
    if(!node) return;
    if(node.nodeType===3){ doText(node); return; }
    if(node.nodeType!==1&&node.nodeType!==9&&node.nodeType!==11) return;
    if(node.nodeType===1){ doAttrs(node); if(SKIP[node.nodeName]) return; }
    var tw=document.createTreeWalker(node,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,null), n;
    while((n=tw.nextNode())){ if(n.nodeType===3) doText(n); else doAttrs(n); }
  }
  function title(){
    if(I.lang!=="en") { if(document.__zhTitle!=null && document.title===document.__enTitle) document.title=document.__zhTitle; return; }
    var t=document.title; if(CJK.test(t)){ var e=tr(t); if(e!==t){ document.__zhTitle=t; document.__enTitle=e; document.title=e; } }
  }
  var mo=new MutationObserver(function(list){
    if(I.lang!=="en") return;
    for(var i=0;i<list.length;i++){ var r=list[i];
      if(r.type==="childList"){ for(var j=0;j<r.addedNodes.length;j++) walk(r.addedNodes[j]); if(r.target.nodeName==="TITLE") title(); }
      else if(r.type==="characterData"){ if(r.target.nodeValue!==r.target.__en) { r.target.__zh=null; doText(r.target); } if(r.target.parentNode&&r.target.parentNode.nodeName==="TITLE") title(); }
      else if(r.type==="attributes"){ var el=r.target, a=r.attributeName, v=el.getAttribute(a);
        if(v&&CJK.test(v)){ if(el.__zhA) el.__zhA[a]=null; doAttrs(el); } }
    }
  });
  mo.observe(root,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:ATTRS.concat(["content"])});

  /* alert / confirm / prompt 也要翻 */
  ["alert","confirm","prompt"].forEach(function(k){ var f=window[k]; if(!f) return;
    window[k]=function(m){ var a=[].slice.call(arguments); a[0]=tr(m); return f.apply(window,a); }; });

  /* ---------- 切換 ---------- */
  /* 斷行整理會把中文切成很多 <nobr class="nw">；切換前先還原成整段文字，再整段翻譯 */
  function unwrapNobr(){
    var list=document.querySelectorAll("nobr.nw");
    for(var i=0;i<list.length;i++){ var e=list[i], p=e.parentNode; if(!p) continue; while(e.firstChild) p.insertBefore(e.firstChild,e); p.removeChild(e); }
    var marks=document.querySelectorAll("[data-nw],[data-ph]");
    for(var j=0;j<marks.length;j++){ delete marks[j].dataset.nw; delete marks[j].dataset.ph; }
    document.body && document.body.normalize();
  }
  function restoreZh(){
    var tw=document.createTreeWalker(document.documentElement,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,null), n;
    while((n=tw.nextNode())){
      if(n.nodeType===3){ if(n.__zh!=null&&n.nodeValue===n.__en) n.nodeValue=n.__zh; n.__zh=null; n.__en=null; }
      else if(n.__zhA){ for(var a in n.__zhA) if(n.__zhA[a]!=null) n.setAttribute(a,n.__zhA[a]); n.__zhA=null; }
    }
    title();
  }
  function loadDict(cb){
    if(window.I18N_EN) return cb();
    var s=document.createElement("script"); s.src="/i18n-en.js?v="+(I.v||""); s.onload=cb; s.onerror=function(){ alert("English text failed to load. Please check your connection."); }; document.head.appendChild(s);
  }
  I.set=function(l){
    if(l===I.lang) return;
    try{ localStorage.setItem(KEY,l); }catch(e){}
    if(l==="en"){
      loadDict(function(){ unwrapNobr(); I.lang="en"; setHtmlLang(); paintBtn(); walk(document.documentElement); title(); fire(); });
    } else {
      I.lang="zh"; setHtmlLang(); paintBtn(); restoreZh(); unwrapNobr(); fire();
      /* 輕碰一下 DOM，讓中文的斷行整理重新跑一次 */
      var k=document.createComment(""); document.body.appendChild(k); k.remove();
    }
  };
  function fire(){ try{ window.dispatchEvent(new CustomEvent("hq:lang",{detail:I.lang})); }catch(e){} }

  /* 右上角「中／EN」按鈕：放在 header.top 的最右邊 */
  var btn=null;
  function paintBtn(){ if(!btn) return;
    btn.querySelector('[data-l="zh"]').setAttribute("aria-current",String(I.lang==="zh"));
    btn.querySelector('[data-l="en"]').setAttribute("aria-current",String(I.lang==="en"));
    btn.setAttribute("aria-label", I.lang==="en" ? "語言：English。切換成中文" : "Language: 中文. Switch to English");
    btn.title = I.lang==="en" ? "切換成中文" : "Switch to English";
  }
  function mount(){
    if(btn) return; var h=document.querySelector("header.top"); if(!h) return;
    btn=document.createElement("button"); btn.type="button"; btn.className="langtg"; btn.setAttribute("data-noi18n","");
    btn.innerHTML='<span data-l="zh">中</span><i aria-hidden="true">／</i><span data-l="en">EN</span>';
    btn.onclick=function(){ I.set(I.lang==="en"?"zh":"en"); };
    h.appendChild(btn); paintBtn();
  }
  var css=document.createElement("style");
  css.textContent=
    "header.top>.timer,header.top>.crumb{margin-left:auto;white-space:nowrap}"+
    "header.top .brand{white-space:nowrap}"+
    "@media (max-width:440px){header.top .brand em{display:none}header.top{gap:8px}.langtg{padding:0 9px;min-height:34px;font-size:12.5px}html.lang-en header.top>.timer{letter-spacing:.06em}html.lang-en header.top .brand{letter-spacing:.02em}}"+
    ".langtg{flex:none;display:inline-flex;align-items:center;gap:2px;min-height:36px;padding:0 12px;border:1px solid rgba(156,122,69,.55);border-radius:999px;background:rgba(252,248,238,.75);color:var(--muted,#55513F);font:600 13px/1 var(--f-sans,sans-serif);letter-spacing:.06em;cursor:pointer;-webkit-tap-highlight-color:transparent;white-space:nowrap}"+
    ".langtg i{font-style:normal;opacity:.45;padding:0 2px}"+
    ".langtg [aria-current=true]{color:var(--ink,#2B2A22);text-decoration:underline;text-decoration-color:var(--gold,#9C7A45);text-decoration-thickness:2px;text-underline-offset:4px}"+
    ".langtg:hover{border-color:var(--gold,#9C7A45)}"+
    ".langtg:focus-visible{outline:2px solid var(--gold,#9C7A45);outline-offset:2px}"+
    "html.lang-en body{text-wrap:pretty;overflow-wrap:break-word}"+
    "html.lang-en h1,html.lang-en h2,html.lang-en h3{text-wrap:balance}"+
    "html.lang-en .label{letter-spacing:.16em}"+
    "html.lang-en .opts.two .opt .tx{font-size:15px;letter-spacing:0;hyphens:auto}"+
    "html.lang-en .spk>div{min-width:0}html.lang-en .spk .nm{font-size:19px;line-height:1.3}"+
    "@media (max-width:440px){html.lang-en header.top a.brand{white-space:normal;line-height:1.2;font-size:16px}html.lang-en .crumb{letter-spacing:.04em;white-space:nowrap}}"+
    "html.lang-en .nb{white-space:normal}html.lang-en h1{letter-spacing:.01em}html.lang-en .tag{letter-spacing:.06em}"+
    "html.lang-en .btn,html.lang-en .back,html.lang-en .textlink{letter-spacing:.03em;line-height:1.3}";
  document.head.appendChild(css);
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",function(){ mount(); if(I.lang==="en"){ walk(document.documentElement); title(); } });
  else { mount(); }
  /* 英文模式：一開始就同步載入對照表，畫面不會先閃中文 */
  if(I.lang==="en" && !window.I18N_EN) document.write('<script src="/i18n-en.js?v='+(I.v||"")+'"><\/script>');
})();
