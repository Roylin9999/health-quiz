// 60 秒健康選品 — Worker：網頁（public/）＋ API（/api/*）＋ D1 資料庫
// 資料庫繫結名稱：DB。沒有綁定時，網頁照常運作，只是不會存雲端紀錄。

import { playApi } from "./play.js";   // 產品論壇搶答遊戲（/play）

// 各國／地區官網（跟 public/regions.js 一致；新增國家兩邊都要改）
const REGIONS = {
  tw: { zh: "台灣", host: "www.markettaiwan.com.tw" },
  hk: { zh: "香港", host: "www.markethongkong.com.hk" },
  sg: { zh: "新加坡", host: "www.marketsingapore.com.sg" },
  my: { zh: "馬來西亞", host: "www.marketmalaysia.com.my" },
  id: { zh: "印尼", host: "www.marketindonesia.id" }
};
const isRegion = k => Object.hasOwn(REGIONS, k);
const STORE_RE = /^[A-Za-z0-9_-]{2,40}$/;   // 官網上的店名
// 帳號代碼（資料庫的 slug）：台灣店＝店名（dkstore）；其他國家註冊的店＝國碼.店名（hk.abc），避免不同國家同名的店撞在一起
const SLUG_RE = /^(?:(?:hk|sg|my|id)\.)?[A-Za-z0-9_-]{2,40}$/;
const accountKey = (rg, store) => (rg === "tw" ? "" : rg + ".") + store.toLowerCase();
const homeOf = slug => { const k = String(slug).match(/^([a-z]{2})\./)?.[1]; return isRegion(k) ? k : "tw"; };
const bareOf = slug => String(slug).replace(/^[a-z]{2}\./, "");
const WA_RE = /^[1-9]\d{7,14}$/;   // WhatsApp：國碼開頭的純數字，例如 60123456789
const UID_RE = /^[A-Za-z0-9]{2,20}$/;
const MAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LINE_RE = /^@?[A-Za-z0-9._-]{2,30}$/;

// 專題會 15 大健康主題（順序＝編號，資料庫只存編號；改字不影響舊資料，但不要調換順序）
const FORUM_TOPICS = ["年紀漸長，怎麼保有體力？", "常忘東忘西、容易分心？", "保健食品怎麼挑？", "上下樓梯，膝蓋卡卡？", "排便總是不順？", "常聽到的「抗氧化」是什麼？", "瘦下來，怎麼維持？", "平常怎麼照顧心臟？", "吃飽了，營養就夠嗎？", "看手機看到眼睛累？", "什麼是慢性發炎？", "更年期會有什麼變化？", "壓力大，晚上睡不好？", "年紀變了，皮膚怎麼顧？", "我需要補充營養品嗎？"];

const cleanTopics = v => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= FORUM_TOPICS.length))].sort((a, c) => a - c);
// 存一筆主題調查回覆（主題調查表單、60 秒問卷最後一題共用），回傳編號與專屬頁代碼
async function saveForum(env, owner, { name, topics, note, region }) {
  const token = newMeToken();
  const ins = await env.DB.prepare("INSERT INTO forum (store, name, contact, topics, note, created_at, token, region) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(owner.slug, name, null, JSON.stringify(topics), note || null, Date.now(), token, pickRegion(owner, region)).run();
  return { id: ins.meta?.last_row_id, token };
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS owners (
     slug TEXT PRIMARY KEY COLLATE NOCASE,
     credit_user TEXT, email TEXT NOT NULL, line_id TEXT,
     pw_salt TEXT NOT NULL, pw_hash TEXT NOT NULL,
     token_hash TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS results (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     store TEXT COLLATE NOCASE, customer TEXT NOT NULL,
     focus TEXT, recommendations TEXT, answers TEXT,
     emailed INTEGER DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS results_store ON results (store, created_at)`,
  // 專題會主題調查：朋友勾選想聽的主題（可複選）
  `CREATE TABLE IF NOT EXISTS forum (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     store TEXT COLLATE NOCASE, name TEXT NOT NULL, contact TEXT,
     topics TEXT, note TEXT, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS forum_store ON forum (store, created_at)`,
  // 店舖名稱一律用小寫（官網網址是小寫，例如 dkstore），舊資料也順手轉成小寫
  `UPDATE owners SET slug = lower(slug) WHERE slug <> lower(slug) COLLATE BINARY`,
  `UPDATE results SET store = lower(store) WHERE store <> lower(store) COLLATE BINARY`
];
let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map(s => db.prepare(s)));
  // 新欄位：顧客看到的稱呼（例如 Roy）；已經有這個欄位時會報錯，忽略即可
  await db.prepare("ALTER TABLE owners ADD COLUMN display_name TEXT").run().catch(() => {});
  await db.prepare("ALTER TABLE results ADD COLUMN ai_follow TEXT").run().catch(() => {});   // AI 跟進建議（存起來，不用每次重算）
  await db.prepare("UPDATE forum SET contact = NULL WHERE contact IS NOT NULL").run().catch(() => {});   // 主題調查已不收聯絡方式：清掉舊資料（Roy 2026-12-04 同意）
  // 專題會個人專屬頁：每筆調查回覆一個隨機代碼（網址 /me/代碼）、AI 寫的個人信、問答紀錄
  await db.prepare("ALTER TABLE forum ADD COLUMN token TEXT").run().catch(() => {});
  await db.prepare("ALTER TABLE forum ADD COLUMN ai_letter TEXT").run().catch(() => {});
  await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS forum_token ON forum (token)").run().catch(() => {});
  await db.prepare(`CREATE TABLE IF NOT EXISTS forum_chat (
     id INTEGER PRIMARY KEY AUTOINCREMENT, forum_id INTEGER NOT NULL,
     role TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL)`).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS forum_chat_f ON forum_chat (forum_id, created_at)").run();
  // 跨國店舖（2026-12-22）：stores＝其他國家的店名 {"hk":"roylin99"}、whatsapp、每筆紀錄來自哪一國的連結
  await db.prepare("ALTER TABLE owners ADD COLUMN stores TEXT").run().catch(() => {});
  await db.prepare("ALTER TABLE owners ADD COLUMN whatsapp TEXT").run().catch(() => {});
  await db.prepare("ALTER TABLE results ADD COLUMN region TEXT").run().catch(() => {});
  await db.prepare("ALTER TABLE forum ADD COLUMN region TEXT").run().catch(() => {});
  const { results: noTok } = await db.prepare("SELECT id FROM forum WHERE token IS NULL LIMIT 2000").all();
  if (noTok.length) await db.batch(noTok.map(r => db.prepare("UPDATE forum SET token = ? WHERE id = ?").bind(newMeToken(), r.id)));
  schemaReady = true;
}

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const err = (status, message) => json({ ok: false, error: message }, status);

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const randHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
async function pbkdf2(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g).map(h => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256));
}
const B62 = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";   // 拿掉容易看錯的 0 O 1 l I
const newMeToken = () => [...crypto.getRandomValues(new Uint8Array(10))].map(b => B62[b % B62.length]).join("");
const ME_RE = /^[A-Za-z0-9]{8,16}$/;
const sha256 = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function readJson(request, max = 20000) {
  const text = await request.text();
  if (text.length > max) throw new Error("too_large");
  return JSON.parse(text || "{}");
}
const clip = (v, n) => String(v ?? "").trim().slice(0, n);

// 這位店主在各國的店名（含註冊時的那一國）
function storesOf(o) {
  let j = {}; try { j = JSON.parse(o.stores || "{}") || {}; } catch (e) {}
  const out = {};
  for (const k of Object.keys(REGIONS)) if (typeof j[k] === "string" && STORE_RE.test(j[k])) out[k] = j[k];
  out[homeOf(o.slug)] = bareOf(o.slug);
  return out;
}
// 店主沒有填那一國的店時，退回註冊的那一國
const pickRegion = (o, want) => { const st = storesOf(o), k = String(want || "").toLowerCase(); return st[k] ? k : homeOf(o.slug); };
const ownerName = o => o.display_name || bareOf(o.slug);
function ownerPublic(o) { return { slug: o.slug, home: homeOf(o.slug), stores: storesOf(o), credit_user: o.credit_user || "", line: o.line_id || "", wa: o.whatsapp || "", name: o.display_name || "" }; }
// 檢查店主送來的欄位；有問題回傳錯誤文字
function readContact(b, home) {
  const f = { credit: clip(b.credit_user, 20).toUpperCase(), email: clip(b.email, 120), line: clip(b.line, 31), name: clip(b.name, 20),
    wa: b.wa === undefined ? undefined : clip(b.wa, 30).replace(/[\s()+-]/g, "") };
  if (f.credit && !UID_RE.test(f.credit)) return { bad: "會員編號格式不正確" };
  if (!MAIL_RE.test(f.email)) return { bad: "Email 格式不正確" };
  if (f.line && !LINE_RE.test(f.line)) return { bad: "LINE ID 格式不正確" };
  if (f.wa && !WA_RE.test(f.wa)) return { bad: "WhatsApp 號碼要從國碼開始，例如 60123456789" };
  if (b.stores !== undefined) {
    if (!b.stores || typeof b.stores !== "object" || Array.isArray(b.stores)) return { bad: "店舖資料格式不正確" };
    const st = {};
    for (const k of Object.keys(REGIONS)) {
      const v = clip(b.stores[k], 41).toLowerCase();
      if (!v || k === home) continue;
      if (!STORE_RE.test(v)) return { bad: `${REGIONS[k].zh}的店舖名稱格式不正確` };
      st[k] = v;
    }
    f.stores = JSON.stringify(st);
  }
  return f;
}
function ownerPrivate(o) { return { ...ownerPublic(o), email: o.email }; }


/* ---------- AI 跟進建議：MiniMax（中國站 api.minimaxi.com），金鑰放在 Cloudflare 秘密變數 MINIMAX_KEY ---------- */
const AI_MODELS = ["MiniMax-M2.5", "MiniMax-M2.1", "MiniMax-M2"];
const AI_BANNED = /治療|治癒|根治|療效|療程|預防|防止|疾病|病症|藥效|保證|一定會|改善.{0,4}(症|病)|\b(cures?|cured|curing|treat(s|ed|ing|ment|ments)?|therap(y|ies|eutic)|prevent(s|ed|ing|ion)?|diseases?|guarantee(s|d)?|heal(s|ed|ing)?)\b/i;
/* 英文版（2026-12-08）：專屬頁的個人信與小幫手改用英文回答，給香港、馬來西亞的朋友看 */
const EN_RULE = `\n\nLANGUAGE: Write everything in natural, friendly, everyday English that readers in Hong Kong and Malaysia understand easily (short sentences, no slang). Address the reader as "you". Keep product names and brand names exactly as given. Use only gentle wellness wording such as "support", "maintain", "everyday care", "routine" and "eating habits"; never use words like treat, cure, heal, prevent, disease or guarantee. JSON keys stay the same; only the values are in English.`;
const AI_SYSTEM = `你是台灣美安夥伴的健康保養跟進教練，幫店主規劃如何關心做過「60 秒健康選品」問卷的顧客。
規則：
1. 一律使用繁體中文、台灣用語，語氣溫暖、真誠、不推銷感。
2. 只能用「保養、維持、舒緩、日常照顧、補充營養、作息」這類說法。絕對不可以出現治療、治癒、療效、預防疾病、改善疾病、保證效果等字眼，也不可以暗示產品能處理任何疾病。
3. 顧客提到心跳不規則或明顯不適時，只建議先請醫師看看，不要用產品回應。
4. 不要捏造產品功效，只能提到產品名稱。
5. 不要假設顧客的性別，提到顧客時用姓名或「對方」。
6. 開場訊息用「您」稱呼顧客，60 到 110 個字，像 LINE 私訊。
只輸出一個 JSON 物件，不要任何其他文字，格式：
{"summary":"一句話描述這位顧客的狀態與在意的事（30 字內）","steps":[{"d":"今天","t":"..."},{"d":"第 3 天","t":"..."},{"d":"第 7 天","t":"..."},{"d":"第 14 天","t":"..."},{"d":"第 21 天","t":"..."}],"notes":["聊天時可以留意的地方，2 到 4 點，每點 40 字內"],"opener":"開場訊息"}
每個 steps 的 t 寫成店主要做的事或可以問的一句話，50 字內。`;
async function aiCall(env, model, user, system = AI_SYSTEM, maxTokens = 2000) {
  const ctl = AbortSignal.timeout(55000);
  const r = await fetch(env.MINIMAX_URL || "https://api.minimaxi.com/v1/chat/completions", {
    method: "POST", signal: ctl,
    headers: { "content-type": "application/json", authorization: "Bearer " + env.MINIMAX_KEY },
    body: JSON.stringify({ model, temperature: 0.7, max_tokens: maxTokens,
      messages: [{ role: "system", content: system }, ...(Array.isArray(user) ? user : [{ role: "user", content: user }])] })
  });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
  const out = j?.choices?.[0]?.message?.content;
  if (!r.ok || !out) throw new Error(`${model}: HTTP ${r.status} ${(j?.base_resp?.status_msg || j?.error?.message || t).slice(0, 160)}`);
  return out;
}
function aiParse(txt) {
  const clean = String(txt).replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(?:json)?/g, "");
  const a = clean.indexOf("{"), b = clean.lastIndexOf("}");
  const j = JSON.parse(clean.slice(a, b + 1));
  const ok = x => typeof x === "string" && x.trim() && !AI_BANNED.test(x);
  const steps = (Array.isArray(j.steps) ? j.steps : []).filter(x => x && ok(x.t)).slice(0, 6).map(x => ({ d: String(x.d || "").slice(0, 12), t: String(x.t).slice(0, 120) }));
  const notes = (Array.isArray(j.notes) ? j.notes : []).filter(ok).slice(0, 5).map(x => String(x).slice(0, 90));
  if (steps.length < 3 || !ok(j.opener)) throw new Error("AI 回覆格式不符或用詞不合規");
  return { summary: ok(j.summary) ? String(j.summary).slice(0, 60) : "", steps, notes, opener: String(j.opener).slice(0, 260) };
}
async function aiFollow(env, owner, row) {
  const J = v => { try { return JSON.parse(v || "null"); } catch (e) { return null; } };
  const an = J(row.answers) || {}, rc = J(row.recommendations) || [], f = J(row.focus) || [];
  const user = `店主稱呼：${ownerName(owner)}
顧客姓名：${row.customer}${row.region && row.region !== "tw" && isRegion(row.region) ? `\n顧客所在地：${REGIONS[row.region].zh}（開場訊息像 WhatsApp 私訊，不要提到台灣或 LINE）` : ""}
保養重點（依序）：${f.join("、") || "無"}
系統推薦產品：${rc.map((x, i) => `${i + 1}. ${x.name}`).join("；") || "無"}
問卷作答：
${Object.entries(an).map(([k, v]) => `- ${k}：${[].concat(v).join("、")}`).join("\n") || "（沒有作答紀錄）"}
請依照這位顧客的作答，規劃今天、第 3、7、14、21 天的跟進。`;
  const errs = [];
  for (const model of [env.MINIMAX_MODEL, ...AI_MODELS].filter(Boolean)) {
    try { const plan = aiParse(await aiCall(env, model, user)); plan.model = model; return plan; }
    catch (e) { errs.push(e.message); if (/HTTP (401|403|429)/.test(e.message)) break; }   // 金鑰錯或額度用完就不要再試別的模型
  }
  throw new Error(errs.join(" | "));
}

/* ---------- 分享預覽卡（LINE／FB 不跑 JS）：依網址改寫 og 標籤 ---------- */
function withMeta(res, m) {
  const set = v => ({ element(e) { e.setAttribute("content", v); } });
  let rw = new HTMLRewriter();
  if (m.title) rw = rw.on("title", { element(e) { e.setInnerContent(m.title); } }).on('meta[property="og:title"]', set(m.title));
  if (m.desc) rw = rw.on('meta[name="description"]', set(m.desc)).on('meta[property="og:description"]', set(m.desc));
  if (m.image) rw = rw.on('meta[property="og:image"]', set(m.image));
  return rw.transform(res);
}
async function forumMeta(env, url, fp) {
  const m = { image: url.origin + "/img/og-topics.jpg" };
  const tm = fp.match(/^\/topic\/(\d{1,2})$/);
  if (tm) {
    const c = await forumContent(env, url.origin);
    const t = c && (c.topics || []).find(x => x.no === +tm[1]);
    if (t) {
      m.title = `主題 ${t.no}｜${t.title}`;
      m.desc = [t.sub, t.speaker && t.speaker.name ? "講師：" + t.speaker.name : ""].filter(Boolean).join("・") + "｜醫學專題論壇";
    }
  }
  return m;
}

/* ---------- 專題會個人專屬頁（/me/代碼）：主題內容放在 public/forum/content.json ---------- */
async function forumContent(env, origin) {
  try { const r = await env.ASSETS.fetch(new Request(origin + "/forum/content.json")); return r.ok ? await r.json() : null; } catch (e) { return null; }
}
const LETTER_RULE_V = "L2";   // 改了 AI 信寫法規則就換這個，舊信會重寫
const ATTEND_RE = /(歡迎|想來|來)參加|現場見|見面聊|到場|welcome to the|see you at|thanks for (joining|attending|coming)|you('ll| will) (join|attend)/i;
const stripThink = t => String(t).replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(?:json)?/g, "").trim();
const topicBrief = (t, full) => {
  if (!t) return "";
  const pts = (t.points || []).map(x => typeof x === "string" ? x : `${x.h || ""}${x.p ? "：" + x.p : ""}`).filter(Boolean).map(x => x.replace(/\*\*/g, ""));
  const sp = t.speaker && t.speaker.name ? `講師：${t.speaker.name}${t.speaker.title ? "（" + t.speaker.title + "）" : ""}` : "講師：（尚未公布）";
  return `【主題 ${t.no}】${t.title}（${t.sub}）` + (t.talk ? `\n專題會講題：${t.talk}` : "") + `\n${sp}` + (t.intro ? `\n導言：${t.intro}` : "") +
    (pts.length ? `\n分享重點：\n- ${pts.slice(0, full ? 12 : 5).join("\n- ")}` : "\n分享重點：（講師內容整理中，請不要自己編造講師說過的話）") +
    (full && t.tips && t.tips.length ? `\n生活小練習：${t.tips.join("；")}` : "");
};
const LETTER_SYSTEM = `你是台灣美安夥伴（店主）的寫作助手。店主自己去參加了「醫學專題論壇」產品專題會（已經舉辦完畢）。這位朋友沒有到現場，只是事先在線上勾選了想聽的主題；店主在現場幫朋友聽了這些主題，並把講師重點整理在朋友的專屬網頁。請用店主的口吻，寫一封給這位朋友的個人化短信，放在專屬網頁最上方。
規則：
1. 繁體中文、台灣用語，像朋友之間的 LINE 訊息，溫暖、真誠、不推銷。用「您」稱呼對方，不要假設性別。
2. 只能用「保養、維持、舒緩、日常照顧、作息、飲食習慣」這類說法。絕對不可以出現治療、治癒、療效、預防、疾病、保證效果等字眼。
3. 只能引用提供給你的講師重點；重點寫「整理中」的主題，不要編造講師說了什麼，只要說專題會後會把重點整理在這頁。
4. 不要提任何產品名稱或價格。
5. 朋友沒有來參加，也不會來參加：絕對不要寫「歡迎參加」「想來參加」「現場見」「期待見面聊」這類說法。要寫成「謝謝您勾選想聽的主題，我去聽了，幫您把重點整理好了」的意思。英文也一樣：never say the friend attended, joined or will attend; say the host attended and noted the key points for them.
6. 店主稱呼是兩個人（名字裡有「和」「與」「、」「&」）時用「我們」，一個人時用「我」。
只輸出一個 JSON 物件，不要任何其他文字，格式：
{"hello":"開頭稱呼與問候，20 字內","letter":"信件本文 100 到 180 字，提到對方勾選的主題與對方的留言","topics":[{"no":主題編號,"line":"針對這個主題給對方的一句話，40 字內"}],"ask":"一個輕鬆、開放式的問題，例如看完重點後最有感的是哪一點，邀請對方回覆，40 字內"}`;
const CHAT_SYSTEM = `你是「專題會小幫手」，代替店主回答朋友對「醫學專題論壇」主題內容的提問。
規則：
1. 繁體中文、台灣用語，口氣親切，每次回答 60 到 160 字，必要時用 2 到 4 個短點列。用「您」稱呼對方，不要假設性別。
2. 以下面提供的主題與講師重點為主要依據；重點寫「整理中」時，只能給一般的生活保養觀念，並說明講師重點會再補上。
3. 只能用「保養、維持、舒緩、日常照顧、作息、飲食習慣」這類說法。絕對不可以出現治療、治癒、療效、預防、疾病、保證效果等字眼，也不可以做任何診斷或建議用藥、停藥。
4. 對方描述明顯不舒服、正在看醫生或吃藥，請溫和地建議先跟醫師或藥師討論。
5. 不要推薦或比較任何產品品牌與價格；想了解產品時，請對方直接問店主。
6. 不要捏造數字、研究或講師沒說過的話。只輸出回答本身。`;
const CHAT_SAFE_EN = "This question involves your own health, so it's best to talk it over with a doctor or pharmacist first. All the forum notes are on this page, and you're welcome to ask the adviser who invited you — they'll help you find an everyday wellness routine that suits you.";
const CHAT_SAFE = "這個問題牽涉到個人的身體狀況，建議先跟醫師或藥師聊聊會比較安心。專題會的重點整理都在這一頁，也歡迎直接問邀請您的顧問，他會陪您一起找到適合的日常保養方式。";

async function meRow(env, token) {
  if (!ME_RE.test(token)) return null;
  return env.DB.prepare("SELECT f.*, o.display_name AS host_name, o.line_id AS host_line, o.whatsapp AS host_wa, o.stores AS host_stores FROM forum f LEFT JOIN owners o ON o.slug = f.store WHERE f.token = ?").bind(token).first();
}
// 專屬頁上的店主資訊：依朋友當初點的連結，帶那一國的店舖
function meHost(row) {
  const o = { slug: row.store, stores: row.host_stores }, region = pickRegion(o, row.region);
  return { name: row.host_name || bareOf(row.store), line: row.host_line || "", wa: row.host_wa || "", slug: row.store, region, shop: storesOf(o)[region] };
}
async function aiFirst(env, fn) {
  const errs = [];
  for (const model of [env.MINIMAX_MODEL, ...AI_MODELS].filter(Boolean)) {
    try { return await fn(model); }
    catch (e) { errs.push(e.message); if (/HTTP (401|403|429)/.test(e.message)) break; }
  }
  throw new Error(errs.join(" | "));
}
async function meLetter(env, row, content, lang) {
  const picks = JSON.parse(row.topics || "[]"), T = content?.topics || [];
  const user = `店主稱呼：${row.host_name || bareOf(row.store)}
朋友姓名：${row.name}
朋友勾選的主題：
${picks.map(n => topicBrief(T.find(t => t.no === n) || { no: n, title: "主題 " + n, sub: "" })).join("\n\n")}
朋友留言「還想多聽」：${row.note || "（沒有留言）"}`;
  return aiFirst(env, async model => {
    const j = JSON.parse((s => s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1))(stripThink(await aiCall(env, model, user, LETTER_SYSTEM + (lang === "en" ? EN_RULE + " The letter value should be 70 to 130 words; hello under 8 words; each topic line under 25 words; ask under 25 words." : ""), 1500))));
    const ok = x => typeof x === "string" && x.trim() && !AI_BANNED.test(x) && !ATTEND_RE.test(x);
    if (!ok(j.letter)) throw new Error("AI 回覆格式不符或用詞不合規");
    const k = lang === "en" ? 4 : 1;
    return { hello: ok(j.hello) ? String(j.hello).slice(0, 40 * k) : "", letter: String(j.letter).slice(0, 400 * (lang === "en" ? 3 : 1)),
      topics: (Array.isArray(j.topics) ? j.topics : []).filter(x => x && picks.includes(Number(x.no)) && ok(x.line)).map(x => ({ no: Number(x.no), line: String(x.line).slice(0, 80 * k) })),
      ask: ok(j.ask) ? String(j.ask).slice(0, 80 * k) : "", model, v: (content?.version || "") + "|" + LETTER_RULE_V, lang: lang === "en" ? "en" : "zh" };
  });
}

async function authOwner(request, env, slug) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  const o = await env.DB.prepare("SELECT * FROM owners WHERE slug = ?").bind(slug).first();
  if (!o || !o.token_hash) return null;
  return safeEqual(await sha256(token), o.token_hash) ? o : null;
}
async function newToken(env, slug) {
  const token = randHex(24);
  await env.DB.prepare("UPDATE owners SET token_hash = ?, updated_at = ? WHERE slug = ?")
    .bind(await sha256(token), Date.now(), slug).run();
  return token;
}

// 把顧客結果送到店主的挑戰計劃網站（例如蘇打餅）的收件匣，在背後進行、顧客看不到
// 讀取／刪除同步紀錄的鑰匙：
//   SYNC_STORE 裡的店舖（Roy 的 dkstore）用 INBOX_KEY；
//   其他店舖各自一把密鑰 SYNC_KEY_<店舖代碼大寫>，例：ygrekhuang → SYNC_KEY_YGREKHUANG（達爾文網站用）
function syncKeyOk(env, store, key) {
  if (!store) return err(400, "缺少店舖");
  const stores = String(env.SYNC_STORE || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
  const own = env["SYNC_KEY_" + store.toUpperCase().replace(/[^A-Z0-9]/g, "_")];
  if (own && safeEqual(key, own)) return true;
  if (stores.includes(store) && env.INBOX_KEY && safeEqual(key, env.INBOX_KEY)) return true;
  return err(401, own || stores.includes(store) ? "收件鑰匙不正確" : "這個店舖沒有開放同步");
}
// 設定：wrangler.jsonc 的 vars（SYNC_STORE 店舖、SYNC_URL 網址）、services 的 PLAN ＋ 密鑰 INBOX_KEY（兩邊設成一樣）
async function syncToPlan(env, slug, r) {
  if (!env.SYNC_URL || !env.INBOX_KEY) return false;
  const stores = String(env.SYNC_STORE || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
  if (!stores.includes(String(slug).toLowerCase())) return false;
  const a = r.answers || {}, pick = re => { const k = Object.keys(a).find(k => re.test(k)); return k == null || a[k] == null ? [] : [].concat(a[k]).map(x => clip(x, 30)); };   // 用關鍵字找題目，題目文字改了也對得上
  const t = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  // 同一個 Cloudflare 帳號的 Worker 互相呼叫要走服務繫結 PLAN（直接 fetch workers.dev 會被擋）
  const go = env.PLAN ? (u, o) => env.PLAN.fetch(u, o) : fetch;
  const res = await go(String(env.SYNC_URL).replace(/\/+$/, "") + "/api/inbox", {
    method: "POST", signal: AbortSignal.timeout(6000),
    headers: { "content-type": "application/json", "x-inbox-key": env.INBOX_KEY },
    body: JSON.stringify({ id: `hq-${slug}-${r.id || Date.now()}`, store: slug, name: r.customer, date: t,
      age: pick(/年齡/)[0] || "", focus: r.focus, symptoms: pick(/變化/),
      products: r.recs.map(x => x.name) })
  });
  return res.ok;
}

async function sendMail(to, data, origin) {
  const r = await fetch("https://formsubmit.co/ajax/" + encodeURIComponent(to), {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { "content-type": "application/json", accept: "application/json", origin, referer: origin + "/" },
    body: JSON.stringify(data)
  });
  const j = await r.json().catch(() => ({}));
  return String(j.success) === "true";
}
// 伺服器寄信失敗時（FormSubmit 常擋掉伺服器發出的請求），把信件內容交給瀏覽器改從前端寄
const mailJob = (to, data) => ({ to, data });

// 推薦連結只收各國美安官網
const isShopUrl = u => { try { const x = new URL(String(u || "")); return x.protocol === "https:" && Object.values(REGIONS).some(r => r.host === x.host); } catch (e) { return false; } };

function isAdmin(request, env) {
  const key = request.headers.get("x-admin-key") || "";
  return !!env.ADMIN_KEY && safeEqual(key, env.ADMIN_KEY);
}

async function api(request, env, url, ctx) {
  if (!env.DB) return err(503, "資料庫尚未設定");
  await ensureSchema(env.DB);
  const p = url.pathname.replace(/\/+$/, "");
  const m = request.method;
  let mm;

  // 公開：顧客端讀取店主的店舖資訊（不含 Email）
  if (m === "GET" && (mm = p.match(/^\/api\/store\/([^/]+)$/))) {
    const o = await env.DB.prepare("SELECT * FROM owners WHERE slug = ?").bind(decodeURIComponent(mm[1])).first();
    return o ? json({ ok: true, store: ownerPublic(o) }) : err(404, "找不到這個店舖");
  }

  // 建立店主
  if (m === "POST" && p === "/api/owners") {
    const b = await readJson(request);
    const rg = b.region === undefined ? "tw" : String(b.region).toLowerCase(), store = clip(b.slug, 41), pw = String(b.password || "");
    if (!isRegion(rg)) return err(400, "請選擇國家／地區");
    if (!STORE_RE.test(store)) return err(400, "店舖名稱格式不正確");
    const f = readContact(b, rg);
    if (f.bad) return err(400, f.bad);
    if (pw.length < 6) return err(400, "密碼至少 6 個字");
    const slug = accountKey(rg, store);
    const exists = await env.DB.prepare("SELECT slug FROM owners WHERE slug = ?").bind(slug).first();
    if (exists) return err(409, "這個店舖已經建立過了，請直接登入");
    const salt = randHex(16), now = Date.now();
    await env.DB.prepare(`INSERT INTO owners (slug, credit_user, email, line_id, display_name, whatsapp, stores, pw_salt, pw_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(slug, f.credit || null, f.email, f.line || null, f.name || null, f.wa || null, f.stores || null, salt, await pbkdf2(pw, salt), now, now).run();
    const o = await env.DB.prepare("SELECT * FROM owners WHERE slug = ?").bind(slug).first();
    return json({ ok: true, owner: ownerPrivate(o), token: await newToken(env, o.slug) });
  }

  // 店主登入
  if (m === "POST" && p === "/api/owners/login") {
    const b = await readJson(request);
    const rg = b.region === undefined ? "tw" : String(b.region).toLowerCase(), store = clip(b.slug, 41).toLowerCase();
    if (!isRegion(rg) || !STORE_RE.test(store)) return err(401, "店舖名稱或密碼不正確");
    // 先找在這一國註冊的帳號，再找把這一國的店填進設定裡的帳號（例如用香港店名登入台灣註冊的帳號）
    const key = accountKey(rg, store);
    const { results: cand } = await env.DB.prepare(
      "SELECT * FROM owners WHERE slug = ?1 OR (json_valid(stores) AND json_extract(stores, ?2) = ?3) ORDER BY (slug = ?1) DESC, created_at LIMIT 4").bind(key, "$." + rg, store).all();
    let o = null;
    for (const c of cand) if (safeEqual(await pbkdf2(String(b.password || ""), c.pw_salt), c.pw_hash)) { o = c; break; }
    if (!o) return err(401, "店舖名稱或密碼不正確");
    return json({ ok: true, owner: ownerPrivate(o), token: await newToken(env, o.slug) });
  }

  // 店主：讀取／修改自己的資料
  if ((mm = p.match(/^\/api\/owners\/([^/]+)$/)) && (m === "GET" || m === "PUT")) {
    const o = await authOwner(request, env, decodeURIComponent(mm[1]));
    if (!o) return err(401, "請重新登入");
    if (m === "GET") return json({ ok: true, owner: ownerPrivate(o) });
    const b = await readJson(request);
    const f = readContact(b, homeOf(o.slug));
    if (f.bad) return err(400, f.bad);
    let sql = "UPDATE owners SET credit_user = ?, email = ?, line_id = ?, display_name = ?, updated_at = ?", args = [f.credit || null, f.email, f.line || null, f.name || null, Date.now()];
    // 舊版頁面不會送這兩欄：沒送就不動，避免把資料清掉
    if (f.wa !== undefined) { sql += ", whatsapp = ?"; args.push(f.wa || null); }
    if (f.stores !== undefined) { sql += ", stores = ?"; args.push(f.stores); }
    if (b.password) {
      if (String(b.password).length < 6) return err(400, "密碼至少 6 個字");
      const salt = randHex(16); sql += ", pw_salt = ?, pw_hash = ?"; args.push(salt, await pbkdf2(String(b.password), salt));
    }
    await env.DB.prepare(sql + " WHERE slug = ?").bind(...args, o.slug).run();
    const n = await env.DB.prepare("SELECT * FROM owners WHERE slug = ?").bind(o.slug).first();
    return json({ ok: true, owner: ownerPrivate(n) });
  }

  // 店主：自己的顧客紀錄
  if (m === "GET" && (mm = p.match(/^\/api\/owners\/([^/]+)\/results$/))) {
    const o = await authOwner(request, env, decodeURIComponent(mm[1]));
    if (!o) return err(401, "請重新登入");
    const { results } = await env.DB.prepare(
      "SELECT id, customer, focus, recommendations, answers, emailed, created_at, region FROM results WHERE store = ? ORDER BY created_at DESC LIMIT 500"
    ).bind(o.slug).all();
    return json({ ok: true, results });
  }

  // 店主：專題會主題調查的回覆
  if (m === "GET" && (mm = p.match(/^\/api\/owners\/([^/]+)\/forum$/))) {
    const o = await authOwner(request, env, decodeURIComponent(mm[1]));
    if (!o) return err(401, "請重新登入");
    const { results } = await env.DB.prepare(
      "SELECT id, name, topics, note, created_at, token, region FROM forum WHERE store = ? ORDER BY created_at DESC LIMIT 1000"
    ).bind(o.slug).all();
    const { results: qs } = await env.DB.prepare(
      "SELECT c.forum_id, c.text, c.created_at FROM forum_chat c JOIN forum f ON f.id = c.forum_id WHERE f.store = ? AND c.role = 'q' ORDER BY c.created_at DESC LIMIT 3000"
    ).bind(o.slug).all();
    const byF = {}; qs.forEach(q => (byF[q.forum_id] ||= []).push({ text: q.text, at: q.created_at }));
    results.forEach(r => r.questions = byF[r.id] || []);
    return json({ ok: true, results });
  }
  if (m === "DELETE" && (mm = p.match(/^\/api\/owners\/([^/]+)\/forum\/(\d+)$/))) {
    const o = await authOwner(request, env, decodeURIComponent(mm[1]));
    if (!o) return err(401, "請重新登入");
    const r = await env.DB.prepare("DELETE FROM forum WHERE id = ? AND store = ?").bind(+mm[2], o.slug).run();
    if (r.meta?.changes) await env.DB.prepare("DELETE FROM forum_chat WHERE forum_id = ?").bind(+mm[2]).run();
    return json({ ok: true, deleted: r.meta?.changes || 0 });
  }

  // 朋友的專屬頁：基本資料（姓名、勾選主題、邀請人）＋問答紀錄
  if (m === "GET" && (mm = p.match(/^\/api\/me\/([^/]+)$/))) {
    const row = await meRow(env, mm[1]);
    if (!row) return err(404, "找不到這個專屬頁");
    const { results: chat } = await env.DB.prepare("SELECT role, text, created_at FROM forum_chat WHERE forum_id = ? ORDER BY id LIMIT 200").bind(row.id).all();
    const J = v => { try { return JSON.parse(v || "null"); } catch (e) { return null; } };
    return json({ ok: true, me: { name: row.name, topics: J(row.topics) || [], note: row.note || "", created_at: row.created_at },
      host: meHost(row), letter: J(row.ai_letter), chat, ai: !!env.MINIMAX_KEY });
  }
  // AI 個人信：第一次打開時寫，存起來；主題內容 version 或 LETTER_RULE_V 改了才重寫
  if (m === "POST" && (mm = p.match(/^\/api\/me\/([^/]+)\/letter$/))) {
    const row = await meRow(env, mm[1]);
    if (!row) return err(404, "找不到這個專屬頁");
    const content = await forumContent(env, url.origin);
    const en = url.searchParams.get("lang") === "en";
    const old = (() => { try { return JSON.parse(row.ai_letter || "null"); } catch (e) { return null; } })();
    const cur = en ? old?.en : old;   // 英文信存在同一筆的 en 欄位裡
    if (cur && cur.letter && cur.v === (content?.version || "") + "|" + LETTER_RULE_V) return json({ ok: true, letter: cur, cached: true });
    if (!env.MINIMAX_KEY) return err(503, "還沒有設定 AI 金鑰（MINIMAX_KEY）");
    try {
      const letter = await meLetter(env, row, content, en ? "en" : "zh");
      const save = en ? { ...(old || {}), en: letter } : { ...letter, ...(old?.en ? { en: old.en } : {}) };
      await env.DB.prepare("UPDATE forum SET ai_letter = ? WHERE id = ?").bind(JSON.stringify(save), row.id).run();
      return json({ ok: true, letter });
    } catch (e) { return err(502, "AI 暫時無法產生：" + String(e.message).slice(0, 300)); }
  }
  // 朋友在專屬頁提問：AI 依他勾選的主題內容回答；每人每天最多 20 題
  if (m === "POST" && (mm = p.match(/^\/api\/me\/([^/]+)\/chat$/))) {
    const row = await meRow(env, mm[1]);
    if (!row) return err(404, "找不到這個專屬頁");
    const b = await readJson(request, 3000);
    const q = clip(b.q, 300);
    if (!q) return err(400, "請輸入問題");
    const used = await env.DB.prepare("SELECT COUNT(*) AS n FROM forum_chat WHERE forum_id = ? AND role = 'q' AND created_at > ?").bind(row.id, Date.now() - 864e5).first();
    if ((used?.n || 0) >= 20) return err(429, "今天的提問次數用完了，明天再來問，或直接問邀請您的顧問喔");
    if (!env.MINIMAX_KEY) return err(503, "小幫手還在準備中，請直接問邀請您的顧問");
    const content = await forumContent(env, url.origin);
    const picks = JSON.parse(row.topics || "[]"), T = content?.topics || [];
    const focus = Number(b.topic) || 0;
    const ctxTopics = [...new Set([focus, ...picks].filter(n => n >= 1 && n <= 15))];
    const sys = CHAT_SYSTEM + (b.lang === "en" ? EN_RULE + " Each answer 40 to 110 words." : "") + `\n\n店主稱呼：${row.host_name || bareOf(row.store)}\n朋友姓名：${row.name}\n朋友勾選的主題與講師重點：\n\n` +
      ctxTopics.map(n => topicBrief(T.find(t => t.no === n), n === focus || ctxTopics.length <= 3)).filter(Boolean).join("\n\n");
    const { results: hist } = await env.DB.prepare("SELECT role, text FROM forum_chat WHERE forum_id = ? ORDER BY id DESC LIMIT 6").bind(row.id).all();
    const msgs = hist.reverse().map(h => ({ role: h.role === "q" ? "user" : "assistant", content: h.text })).concat({ role: "user", content: q });
    let answer;
    try {
      answer = await aiFirst(env, async model => {
        const a = stripThink(await aiCall(env, model, msgs, sys, 1200)).slice(0, 600);
        if (!a) throw new Error("空白回覆");
        return a;
      });
    } catch (e) { return err(502, "小幫手暫時沒有回應，請稍後再試"); }
    if (AI_BANNED.test(answer)) answer = b.lang === "en" ? CHAT_SAFE_EN : CHAT_SAFE;
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO forum_chat (forum_id, role, text, created_at) VALUES (?, 'q', ?, ?)").bind(row.id, q, now),
      env.DB.prepare("INSERT INTO forum_chat (forum_id, role, text, created_at) VALUES (?, 'a', ?, ?)").bind(row.id, answer, now + 1)
    ]);
    return json({ ok: true, answer, left: 19 - (used?.n || 0) });
  }

  // 朋友：送出專題會主題調查（主題用編號 1–15 存）
  if (m === "POST" && p === "/api/forum") {
    const b = await readJson(request, 4000);
    const name = clip(b.name, 30);
    if (!name) return err(400, "缺少姓名");
    const store = SLUG_RE.test(String(b.store || "")) ? String(b.store).toLowerCase() : "";
    const owner = store ? await env.DB.prepare("SELECT * FROM owners WHERE slug = ?").bind(store).first() : null;
    if (!owner) return err(404, "找不到這個店舖");
    const topics = cleanTopics(b.topics);
    if (!topics.length) return err(400, "請至少勾選 1 個主題");
    const note = clip(b.note, 300);   // 不再收聯絡方式（Roy 2026-12-04）
    const { id, token } = await saveForum(env, owner, { name, topics, note, region: b.region });
    const data = { _subject: `【專題會調查｜${ownerName(owner)}】${name} 想聽的主題`, _template: "table", _captcha: "false",
      "姓名": name,
      "填寫時間": new Date().toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }),
      "有興趣的主題": topics.map(n => `${n}. ${FORUM_TOPICS[n - 1]}`).join("\n"), "想多聽的內容": note || "（未填）" };
    const emailed = await sendMail(owner.email, data, url.origin).catch(() => false);
    return json({ ok: true, id, token, emailed, mail: emailed ? undefined : mailJob(owner.email, data) });
  }

  // 店主：寄測試信
  if (m === "POST" && (mm = p.match(/^\/api\/owners\/([^/]+)\/test-mail$/))) {
    const o = await authOwner(request, env, decodeURIComponent(mm[1]));
    if (!o) return err(401, "請重新登入");
    const data = { _subject: `【健康選品｜${ownerName(o)}】測試信`, _template: "table", _captcha: "false",
      "店主": ownerName(o), "店舖": Object.entries(storesOf(o)).map(([k, v]) => REGIONS[k].host.replace("www.", "") + "/" + v).join("、"), "說明": "這是測試信。收到這封信代表顧客的測驗結果可以正常寄到您的信箱。" };
    const ok = await sendMail(o.email, data, url.origin).catch(() => false);
    return json({ ok: true, sent: ok, mail: ok ? undefined : mailJob(o.email, data) });
  }

  // 前端代寄成功後回報，標記這筆已寄出
  if (m === "POST" && (mm = p.match(/^\/api\/results\/(\d+)\/emailed$/))) {
    await env.DB.prepare("UPDATE results SET emailed = 1 WHERE id = ? AND created_at > ?").bind(+mm[1], Date.now() - 36e5).run();
    return json({ ok: true });
  }

  // 顧客：送出測驗結果
  if (m === "POST" && p === "/api/results") {
    const b = await readJson(request);
    const customer = clip(b.customer, 30);
    if (!customer) return err(400, "缺少姓名");
    const store = SLUG_RE.test(String(b.store || "")) ? String(b.store).toLowerCase() : null;
    const owner = store ? await env.DB.prepare("SELECT * FROM owners WHERE slug = ?").bind(store).first() : null;
    const focus = Array.isArray(b.focus) ? b.focus.slice(0, 6).map(x => clip(x, 20)) : [];
    const recs = Array.isArray(b.recommendations) ? b.recommendations.slice(0, 3).map(r => ({
      name: clip(r.name, 80), url: isShopUrl(r.url) ? clip(r.url, 300) : "", match: Number(r.match) || 0
    })) : [];
    const region = owner ? pickRegion(owner, b.region) : (isRegion(b.region) ? b.region : "tw");
    const answers = b.answers && typeof b.answers === "object" ? b.answers : {};
    const ins = await env.DB.prepare(
      "INSERT INTO results (store, customer, focus, recommendations, answers, created_at, region) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(owner ? owner.slug : store, customer, JSON.stringify(focus), JSON.stringify(recs), JSON.stringify(answers).slice(0, 8000), Date.now(), region).run();
    const id = ins.meta?.last_row_id;
    // 最後一題勾選的健康主題：同時存進「專題會調查」，顧客不用再填一次
    const topics = cleanTopics(b.topics);
    const me = owner && topics.length
      ? await saveForum(env, owner, { name: customer, topics, note: clip(b.note, 300), region }).then(x => x.token, () => undefined) : undefined;
    let emailed = false, mailData = null;
    if (owner) {
      const data = mailData = { _subject: `【健康選品｜${ownerName(owner)}】${customer} 的測驗結果`, _template: "table", _captcha: "false",
        "店主": ownerName(owner), "國家／地區": REGIONS[region].zh, "店舖": REGIONS[region].host.replace("www.", "") + "/" + storesOf(owner)[region], "顧客姓名": customer,
        "測驗時間": new Date().toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }),
        "保養重點": focus.join("、") };
      recs.forEach((r, i) => data[`推薦 ${i + 1}`] = `${r.name}（符合 ${r.match}%） ${r.url}`);
      for (const [k, v] of Object.entries(answers).slice(0, 15)) data["作答｜" + clip(k, 40)] = Array.isArray(v) ? v.map(x => clip(x, 40)).join("、") : clip(v, 300);
      emailed = await sendMail(owner.email, data, url.origin).catch(() => false);
      if (emailed && id) await env.DB.prepare("UPDATE results SET emailed = 1 WHERE id = ?").bind(id).run();
    }
    const synced = owner ? await syncToPlan(env, owner.slug, { id, customer, focus, recs, answers }).catch(() => false) : false;
    return json({ ok: true, id, emailed, synced, me, store: owner ? owner.slug : null,
      mail: owner && !emailed ? mailJob(owner.email, mailData) : undefined });
  }

  // 挑戰計劃網站（蘇打餅）讀取同步店舖的完整問卷紀錄，用收件鑰匙 INBOX_KEY；只讀，不能改
  if (m === "GET" && p === "/api/sync/results") {
    const stores = String(env.SYNC_STORE || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
    const store = String(url.searchParams.get("store") || stores[0] || "").toLowerCase();
    const ok = syncKeyOk(env, store, request.headers.get("x-inbox-key") || "");
    if (ok !== true) return ok;
    const { results } = await env.DB.prepare(
      "SELECT id, customer, focus, recommendations, answers, created_at FROM results WHERE store = ? ORDER BY created_at DESC LIMIT 300"
    ).bind(store).all();
    const parse = (s, d) => { try { return JSON.parse(s || "") ?? d; } catch (e) { return d; } };
    return json({ ok: true, store, results: results.map(r => ({ id: `hq-${store}-${r.id}`, name: r.customer, at: r.created_at,
      focus: parse(r.focus, []), recs: parse(r.recommendations, []), answers: parse(r.answers, {}) })) });
  }

  // 店主：刪除自己的一筆顧客紀錄
  // 店主：AI 跟進建議（第一次產生後存起來；?again=1 重新產生）
  if (m === "POST" && (mm = p.match(/^\/api\/owners\/([^/]+)\/results\/(\d+)\/ai-follow$/))) {
    const o = await authOwner(request, env, decodeURIComponent(mm[1]));
    if (!o) return err(401, "請重新登入");
    const row = await env.DB.prepare("SELECT id, customer, focus, recommendations, answers, ai_follow, region FROM results WHERE id = ? AND store = ?").bind(+mm[2], o.slug).first();
    if (!row) return err(404, "找不到這筆紀錄");
    if (row.ai_follow && !url.searchParams.get("again")) return json({ ok: true, plan: JSON.parse(row.ai_follow), cached: true });
    if (!env.MINIMAX_KEY) return err(503, "還沒有設定 AI 金鑰（MINIMAX_KEY）");
    try {
      const plan = await aiFollow(env, o, row);
      await env.DB.prepare("UPDATE results SET ai_follow = ? WHERE id = ?").bind(JSON.stringify(plan), row.id).run();
      return json({ ok: true, plan });
    } catch (e) { return err(502, "AI 暫時無法產生：" + String(e.message).slice(0, 300)); }
  }

  if (m === "DELETE" && (mm = p.match(/^\/api\/owners\/([^/]+)\/results\/(\d+)$/))) {
    const o = await authOwner(request, env, decodeURIComponent(mm[1]));
    if (!o) return err(401, "請重新登入");
    const r = await env.DB.prepare("DELETE FROM results WHERE id = ? AND store = ?").bind(+mm[2], o.slug).run();
    return json({ ok: true, deleted: r.meta?.changes || 0 });
  }

  // 挑戰計劃網站刪除一筆問卷（測試資料等），同樣用收件鑰匙 INBOX_KEY，只能刪同步店舖的
  if (m === "DELETE" && (mm = p.match(/^\/api\/sync\/results\/hq-([A-Za-z0-9_-]+)-(\d+)$/))) {
    const store = mm[1].toLowerCase();
    const ok = syncKeyOk(env, store, request.headers.get("x-inbox-key") || "");
    if (ok !== true) return ok;
    const r = await env.DB.prepare("DELETE FROM results WHERE id = ? AND store = ?").bind(+mm[2], store).run();
    return json({ ok: true, deleted: r.meta?.changes || 0 });
  }

  // 管理者（Roy）：看全部店主與紀錄，需要密鑰 ADMIN_KEY
  if (m === "GET" && p === "/api/admin/results") {
    if (!isAdmin(request, env)) return err(401, "管理密鑰不正確");
    const { results } = await env.DB.prepare(
      "SELECT id, store, customer, focus, recommendations, answers, emailed, created_at, region FROM results ORDER BY created_at DESC LIMIT 1000").all();
    const owners = (await env.DB.prepare("SELECT slug, display_name, credit_user, email, line_id, stores, whatsapp, created_at FROM owners ORDER BY created_at").all()).results;
    return json({ ok: true, owners, results });
  }

  // 管理者：刪除店主（?results=1 連同他的顧客紀錄一起刪）
  if (m === "DELETE" && (mm = p.match(/^\/api\/admin\/owners\/([^/]+)$/))) {
    if (!isAdmin(request, env)) return err(401, "管理密鑰不正確");
    const slug = decodeURIComponent(mm[1]);
    const r = await env.DB.prepare("DELETE FROM owners WHERE slug = ?").bind(slug).run();
    let removed = 0;
    if (url.searchParams.get("results") === "1") removed = (await env.DB.prepare("DELETE FROM results WHERE store = ?").bind(slug).run()).meta?.changes || 0;
    return json({ ok: true, deleted: r.meta?.changes || 0, results: removed });
  }
  // 管理者：刪除一筆顧客紀錄
  if (m === "DELETE" && (mm = p.match(/^\/api\/admin\/results\/(\d+)$/))) {
    if (!isAdmin(request, env)) return err(401, "管理密鑰不正確");
    const r = await env.DB.prepare("DELETE FROM results WHERE id = ?").bind(+mm[1]).run();
    return json({ ok: true, deleted: r.meta?.changes || 0 });
  }

  return err(404, "找不到這個 API");
}

// 簡體版的產品圖：由本站代抓美安官網（Shopify）的圖，大陸顧客不用連到 cdn.shopify.com。只收這幾家官網的商店編號，寬度固定
const PIMG_RE = /^\/pimg\/(s\/files\/1\/(?:0658\/9546\/5054|0745\/3566\/5819|0813\/4239\/8678|0945\/2850\/4109|1000\/9804\/8283)\/files\/[\w.-]+\.(?:jpe?g|png|webp))$/i;
async function productImage(request, url, ctx) {
  const m = url.pathname.match(PIMG_RE);
  if (!m || request.method !== "GET") return new Response("Not found", { status: 404 });
  const key = new Request(url.origin + url.pathname), hit = await caches.default.match(key);
  if (hit) return hit;
  const r = await fetch(`https://cdn.shopify.com/${m[1]}?width=480`, { headers: { accept: "image/webp,image/*" }, signal: AbortSignal.timeout(10000) }).catch(() => null);
  const type = r?.headers.get("content-type") || "";
  if (!r?.ok || !type.startsWith("image/")) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const res = new Response(r.body, { headers: { "content-type": type, "cache-control": "public, max-age=2592000" } });
  ctx.waitUntil(caches.default.put(key, res.clone()));
  return res;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/pimg/")) return productImage(request, url, ctx);
    if (url.pathname.startsWith("/api/play/")) {
      try { return await playApi(request, env, url); }
      catch (e) { console.error("play", e); return new Response('{"error":"server"}', { status: 500, headers: { "content-type": "application/json" } }); }
    }
    if (url.pathname.startsWith("/api/")) {
      try { return await api(request, env, url, ctx); }
      catch (e) {
        if (e && e.message === "too_large") return err(413, "資料太大");
        if (e instanceof SyntaxError) return err(400, "資料格式不正確");
        return err(500, "伺服器發生錯誤");
      }
    }
    // 專題會頁面：/topics（主題總覽）、/topic/3（主題介紹）、/me/代碼（個人專屬頁）都用 public/forum.html
    const fp = url.pathname.replace(/\/+$/, "");
    if (/^\/(topics|topic\/\d{1,2}|me\/[A-Za-z0-9]{8,16})$/.test(fp)) {
      const page = await env.ASSETS.fetch(new Request(url.origin + "/forum.html", { headers: request.headers }));
      if (page.status >= 300 && page.status < 400 && page.headers.get("location")) {
        const r2 = await env.ASSETS.fetch(new Request(new URL(page.headers.get("location"), url.origin), { headers: request.headers }));
        return withMeta(new Response(r2.body, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } }), await forumMeta(env, url, fp));
      }
      return withMeta(new Response(page.body, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } }), await forumMeta(env, url, fp));
    }
    let res = await env.ASSETS.fetch(request);
    // 主題調查連結（?s=店舖&v=forum）用專題論壇自己的預覽卡，不顯示「60 秒健康選品」
    if ((fp === "" || fp === "/index.html") && url.searchParams.get("s") && url.searchParams.get("v") === "forum" && res.status === 200) {
      res = withMeta(res, { title: "醫學專題論壇｜主題調查", desc: "勾選您想聽的健康主題，填完馬上產生專屬圖卡，回傳給邀請您的夥伴。", image: url.origin + "/img/og-forum.jpg" });
    }
    else if ((fp === "" || fp === "/index.html") && url.searchParams.get("lang") === "cn" && res.status === 200) {
      res = withMeta(res, { title: "60 秒健康小测验", desc: "回答 10 个小问题，马上看到适合您的日常保养建议。" });
    }
    const ct = res.headers.get("content-type") || "";
    if (/^text\/(html|css|plain)|javascript/.test(ct) && !/charset/i.test(ct)) {
      const r = new Response(res.body, res);
      r.headers.set("content-type", ct + "; charset=utf-8");
      return r;
    }
    return res;
  }
};
