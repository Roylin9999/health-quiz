/* 各國／地區設定（問卷 index.html、專題會 forum.html 共用；src/worker.js 的 REGIONS 也要一起改）
   host   官網網域：店舖網址 = https://<host>/<店名>，產品頁 = https://<host>/<店名>/products/<handle>
   cur    幣別符號
   single「先試單品」的價格上限、kitMax 超過就算高價組合（用顧客原價比）
   data   產品清單檔；台灣的產品直接寫在 index.html
   uid    店舖連結有沒有會員編號（credit_user=），目前只有台灣用到 */
window.REGIONS = {
  tw: { zh: "台灣", en: "Taiwan", site: "MarketTaiwan.com.tw", host: "www.markettaiwan.com.tw", cur: "NT$ ", single: 2000, kitMax: 4500, uid: true,
        catalog: "https://marketamerica.dcatalog.com/v/twn_catalog/?agentid=" },
  hk: { zh: "香港", en: "Hong Kong", site: "MarketHongKong.com.hk", host: "www.markethongkong.com.hk", cur: "HK$ ", single: 500, kitMax: 1100, data: "/products/hk.json" },
  sg: { zh: "新加坡", en: "Singapore", site: "MarketSingapore.com.sg", host: "www.marketsingapore.com.sg", cur: "S$ ", single: 90, kitMax: 190, data: "/products/sg.json" },
  my: { zh: "馬來西亞", en: "Malaysia", site: "MarketMalaysia.com.my", host: "www.marketmalaysia.com.my", cur: "RM ", single: 270, kitMax: 570, data: "/products/my.json" },
  id: { zh: "印尼", en: "Indonesia", site: "MarketIndonesia.id", host: "www.marketindonesia.id", cur: "Rp ", single: 1000000, kitMax: 2100000, data: "/products/id.json" }
};
/* 店舖代碼：台灣店直接用店名（dkstore）；其他國家註冊的店前面加國碼（hk.abc），避免跟台灣同名的店撞在一起 */
window.regionOf = function (slug) { var m = String(slug || "").match(/^([a-z]{2})\./i); var k = m && m[1].toLowerCase(); return k && window.REGIONS[k] ? k : "tw"; };
window.bareSlug = function (slug) { return String(slug || "").replace(/^[a-z]{2}\./i, ""); };
window.shopUrl = function (rg, store, handle, uid) {
  var R = window.REGIONS[rg] || window.REGIONS.tw;
  return "https://" + R.host + "/" + (store ? encodeURIComponent(store) + (handle ? "/" : "") : "") + (handle ? "products/" + handle : "") + (R.uid && store && handle && uid ? "?credit_user=" + encodeURIComponent(uid) : "");
};
/* 使用者可能貼整串網址：只留店名 */
window.cleanStore = function (v) { return String(v || "").trim().replace(/^https?:\/\//i, "").replace(/^(www\.)?market[a-z]+\.[a-z.]+\//i, "").replace(/[\/?#].*$/, ""); };
