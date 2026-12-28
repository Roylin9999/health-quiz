# 60 秒健康選品 — 部署說明

架構：一個 Cloudflare Worker（網頁＋API）＋ D1 資料庫（店主資料、顧客測驗紀錄）。

```
public/index.html   網頁本體（問卷、結果頁、店主專區）
src/worker.js       後端 API；第一次使用時會自動建立資料表
wrangler.jsonc      Worker 設定（D1 繫結）
```

## 一、建立 Worker 專案（只要一次）
1. Cloudflare 後台 → Workers 和 Pages → 建立 → 連接 GitHub，選 `health-quiz`。
2. 建置命令留空，部署命令維持 `npx wrangler deploy`，按 Deploy。

## 二、建立 D1 資料庫（只要一次）
1. Cloudflare 後台 → 儲存和資料庫 → D1 → 建立資料庫，名稱 `health-quiz-db`。
2. 複製資料庫 ID，填進 `wrangler.jsonc` 的 `d1_databases`（或把 ID 交給 Claude 處理）。
3. 資料表不用手動建立，網站第一次被使用時會自動建立。

## 三、管理密鑰（選填）
進 Worker 專案 → 設定 → 變數和密鑰，新增**密鑰（Secret）** `ADMIN_KEY`（自己訂一串密碼）。
之後可用 `/api/admin/results`（標頭 `x-admin-key`）查看所有店主與紀錄。

## 之後怎麼更新
改完推上 GitHub，Cloudflare 會自動重新部署，約 1 分鐘生效。

## 資料與權限
- 店主密碼以 PBKDF2 雜湊儲存，不存明碼。
- 顧客端只拿得到店舖的公開資訊（店舖名稱、會員編號、LINE ID），拿不到店主 Email。
- 每位店主登入後只看得到自己顧客的紀錄。
- 寄信服務：FormSubmit。第一次使用請在店主專區按「寄送測試信」，到信箱點 Activate。

## 串接蘇打餅（挑戰計劃）

`wrangler.jsonc` 已經設定好：店舖 `dkstore` 的顧客結果，會在背後送到蘇打餅（`SYNC_STORE`、`SYNC_URL`，並用服務繫結 `PLAN` 連到 challenge-plan）。
只要在兩個 Worker 都新增同一個密鑰 `INBOX_KEY`（設定 → 變數和密鑰 → 類型選「密鑰」）就會開始傳。
沒設定 `INBOX_KEY` 時不會傳，其他功能照常。要讓更多店舖送過去，把 `SYNC_STORE` 改成用逗號隔開，例如 `dkstore,abcstore`。

## 總後台

1. Cloudflare → health-quiz → 設定 → 變數和密鑰 → 新增，類型選「密鑰」：名稱 `ADMIN_KEY`，內容自己訂一串長一點的密碼。
2. 打開 `https://health-quiz.wellstoryhall.com/#admin`，輸入這組密鑰。
3. 可以看到全部店主和顧客紀錄，可以刪除店主（可選擇連同顧客紀錄一起刪）或單筆顧客紀錄。

店主自己在店主專區也能刪除自己的顧客紀錄。刪除不會影響已經送進蘇打餅名單的資料。

## 專題會主題調查

每位店主的後台都有「專題會主題調查」區塊：調查連結是 `?s=店舖代碼&v=forum`，朋友填姓名（LINE／電話選填）並勾選 15 大健康主題（可複選）。
回覆存在資料表 `forum`（第一次使用時自動建立），並寄一份到店主信箱；後台會顯示各主題勾選人數、可複製統計、看每個人的回覆或刪除。
60 秒問卷的最後一題也是這 15 個主題（可不選）：顧客送出結果時會同時存一筆到 `forum`，姓名沿用問卷開頭填的，並產生他的專屬頁 `/me/代碼`；作答也留在顧客紀錄裡。這一題不影響產品推薦。
主題文字在 `public/index.html` 和 `src/worker.js` 的 `FORUM_TOPICS`，資料庫只存編號，改字可以，但不要調換順序。

## 中英雙語（2026-12-08）

- 預設繁體中文。右上角「中／EN」切換整頁語言，選擇記在瀏覽器（`hq:lang`），下次打開維持同一種語言。
  網址加 `?lang=en` 或 `?lang=zh` 也可以直接指定（例如傳給香港、馬來西亞夥伴的連結）。
- 翻譯對照表：`public/i18n/dict.js`
  - `I18N_EN`：中文原文 → 英文。畫面上的中文找到一模一樣的句子就換成英文；`{}` 代表姓名、數字這類會變的字。
  - `I18N_ZH`：中文模式下，把英文小標（例如 PERSONAL WELLNESS CONSULTATION）換成中文。
  - 產品名稱、品牌名稱刻意不放進來，英文版保留原文。
- 切換的程式：`public/i18n.js`（兩個頁面都會載入）。
- 專題會內容英文版：`public/forum/content.en.json`，結構跟 `content.json` 一樣。**改了中文內容，英文版也要一起改。**
- 改了畫面上的中文字，記得在 `dict.js` 補上新的英文，不然英文版會顯示中文。
- 專屬頁的 AI 個人信與小幫手：英文模式會用英文回答（個人信的英文版另外存，不會蓋掉中文版）。
- 寄給店主的 Email、存進資料庫的作答內容一律維持中文。

## 簡體版（給大陸顧客，2026-12-28）

- 連結加 `lang=cn`，例如 `https://health-quiz.wellstoryhall.com/?s=dkstore&lang=cn`；店主後台「顧客看到的語言」選「简体（大陆）」也會產生。**不要給大陸顧客 workers.dev 的網址，那邊打不開。**
- 文字由 `public/i18n.js` 自動繁轉簡，新加的中文不用另外翻；要改成大陸說法就加進 `public/i18n/cn.js`。
- 簡體版不載入 Google 字體，不顯示 LINE、WhatsApp、官網連結、台幣價格；產品圖放在站內 `public/img/p/`；**換產品或換圖後要執行 `python3 tools/fetch-product-images.py`**，沒下載到的會顯示插圖。
- 存進資料庫的作答維持繁體，紀錄裡會多一行「問卷版本：大陸簡體版」。

## 各國版本（台灣、香港、新加坡、馬來西亞、印尼）

- 一個店主帳號可以填多國店名（店主設定 → 各國店舖網址）。登入時選國家＋那一國的店名即可。顧客連結用 `c=` 帶國家、`lang=en` 帶英文，例如 `?s=dkstore&c=my&lang=en`；專題會調查再加 `&v=forum`。沒有 `c=` 的舊連結照舊是台灣。
- 國家設定有兩份，要一起改：前端 `public/regions.js`、後端 `src/worker.js` 的 `REGIONS`。
- 海外註冊的帳號代碼前面會加國碼（`hk.abc`），避免跟台灣同名的店撞在一起。
- 產品清單：台灣在 `public/index.html` 的 `P_TW`；其他國家在 `public/products/<國碼>.json`，由 `tools/products-data.py`（品名、價格、圖）與 `tools/build-products.py`（文案、權重）產生，改完執行 `python3 tools/build-products.py`。
- **價格一律用顧客原價**：官網規格名稱結尾是 `-U` 的是店主價，不要用；沒有 `-U` 的才是顧客價，有折扣時取 `compare_at_price`。更新後也要改 `index.html` 的 `PRICE_DATE`。
- 加新國家（例如澳洲）：上面兩份設定各加一筆、`index.html` 的 `SLUG_RE` 與 `PRICE_DATE` 加上國碼、補產品清單。
