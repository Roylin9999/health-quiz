// 產品論壇搶答（類 Kahoot）後端：/api/play/*。資料存在 D1 的 play_rooms、play_players 兩張表，跟問卷資料分開。
// ================= 可修改設定 =================
const RULES = {
  LAND_PTS: 300,   // 每佔領一格地盤，隊伍加幾分
  LINK_PTS: 100,   // 新佔領的格子和自己隊的格子相鄰（連線），再加幾分
  FULL_PTS: 300,   // 全隊（至少 2 人）都答對，隊伍加幾分
  ITEM_EVERY: 3,   // 連對幾題得到一張道具卡
  ITEM_MAX: 2,     // 每人最多同時拿幾張
  ICE_MS: 3000,    // 冰凍卡讓對手隊伍幾毫秒不能作答
  TEAM_GAP: 1,     // 各隊人數最多只能差幾人
  STREAK_PTS: 100, // 個人戰：連對第 2 題起，每多連對一題多加幾分
  STREAK_MAX: 500, // 個人戰：連對加分最多幾分
  HARD_MULT: 1.5,  // 難題的得分倍數
  READY_MS: 4000,  // 出題後先看題目幾毫秒才開放作答（讓每支手機都收到題目，起跑公平）
};
const ITEMS = ["cut", "dbl", "ice", "shield", "boom", "save", "mirror"];   // 刪去、雙倍、冰凍、護盾、炸彈、救援、反射
const SOLO_ITEMS = ["cut", "dbl"];   // 個人戰只發對自己有用的卡
const KEEP_MS = 2 * 86400000;   // 房間保留兩天
// =============================================
const T4 = [0, 1, 2, 3];
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const E = (code, s = 400, more = {}) => J({ error: code, ...more }, s);   // 錯誤只回代碼，文字在 play.html 依語言顯示
const rid = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, "0")).join("");
const jp = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (e) { return d; } };

let ready = false;
async function init(db) {
  if (ready) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS play_rooms(code TEXT PRIMARY KEY, key TEXT NOT NULL, cfg TEXT, phase TEXT, qi INTEGER, total INTEGER,
      q TEXT, answer INTEGER, cell TEXT, qstart INTEGER, dur INTEGER, land TEXT, shield TEXT, tb TEXT, frz TEXT, mir TEXT, ev TEXT, cap TEXT, rq INTEGER DEFAULT -1, created INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS play_players(code TEXT, seat INTEGER, token TEXT NOT NULL, name TEXT, team INTEGER, score INTEGER DEFAULT 0, streak INTEGER DEFAULT 0,
      aq INTEGER DEFAULT -1, choice INTEGER, pts INTEGER DEFAULT 0, ok INTEGER DEFAULT 0, items TEXT, dbl INTEGER DEFAULT -1, cut INTEGER DEFAULT -1, gq INTEGER DEFAULT -1, gi TEXT, PRIMARY KEY(code, seat))`),
  ]);
  ready = true;
}
// 刪去卡：固定刪掉兩個錯的選項（同一人同一題結果固定）
const cutOf = (answer, seat, qi) => { const w = T4.filter(i => i !== answer); w.splice((seat + qi) % 3, 1); return w; };
async function teamCounts(db, code, exceptSeat = -1) {
  const r = (await db.prepare("SELECT team, COUNT(*) AS c FROM play_players WHERE code=? AND seat<>? GROUP BY team").bind(code, exceptSeat).all()).results;
  const c = [0, 0, 0, 0]; r.forEach(x => { if (x.team >= 0 && x.team < 4) c[x.team] = x.c; }); return c;
}
const isSolo = room => !!jp(room.cfg, {}).solo;   // 個人戰：沒有隊伍和地盤，team 一律存 -1
const rankOf = (ps, score) => ps.filter(x => x.score > score).length + 1;
const canPick = (cnt, t) => cnt[t] + 1 - Math.min(...cnt) <= RULES.TEAM_GAP;
const smallest = cnt => { const m = Math.min(...cnt), a = T4.filter(t => cnt[t] === m); return a[Math.floor(Math.random() * a.length)]; };
const streakPts = n => Math.min(RULES.STREAK_MAX, Math.max(0, n - 1) * RULES.STREAK_PTS);
// 地盤格依序排成 cols 欄，上下左右算相鄰
const adj = (cfg, a, b) => { const i = cfg.cells.indexOf(a), j = cfg.cells.indexOf(b), c = cfg.cols; return i >= 0 && j >= 0 && Math.abs(i % c - j % c) + Math.abs(Math.floor(i / c) - Math.floor(j / c)) === 1; };
// 隊伍分數 = 隊員平均分 + 地盤 + 加成
function teamTotals(room, players) {
  const land = jp(room.land, {}), tb = jp(room.tb, [0, 0, 0, 0]);
  return T4.map(k => {
    const ms = players.filter(p => p.team === k), n = ms.length;
    const avg = n ? Math.round(ms.reduce((s, p) => s + p.score, 0) / n) : 0;
    const cells = Object.values(land).filter(t => t === k).length;
    return { n, avg, cells, bonus: tb[k] || 0, total: avg + cells * RULES.LAND_PTS + (tb[k] || 0) };
  });
}

export async function playApi(req, env, url) {
  const db = env.DB;
  if (!db) return E("nodb", 500);
  await init(db);
  const path = url.pathname.replace(/^\/api\/play\//, "");
  const get = req.method === "GET", post = req.method === "POST";
  let body = {};
  if (post) {
    const raw = await req.text();
    if (raw.length > 20000) return E("big", 413);
    body = jp(raw, {}) || {};
  }
  const now = Date.now();
  const getRoom = code => db.prepare("SELECT * FROM play_rooms WHERE code=?").bind(String(code || "")).first();
  const getPlayer = (code, seat) => db.prepare("SELECT * FROM play_players WHERE code=? AND seat=?").bind(code, Math.floor(+seat) || 0).first();
  const allPlayers = async code => (await db.prepare("SELECT * FROM play_players WHERE code=? ORDER BY seat").bind(code).all()).results;
  const frzLeft = room => jp(room.frz, [0, 0, 0, 0]).map(t => Math.max(0, t - now));

  /* ---------- 主持人開房 ---------- */
  if (path === "create" && post) {
    const old = now - KEEP_MS;
    await db.batch([
      db.prepare("DELETE FROM play_players WHERE code IN (SELECT code FROM play_rooms WHERE created<?)").bind(old),
      db.prepare("DELETE FROM play_rooms WHERE created<?").bind(old),
    ]);
    const cells = [...new Set((Array.isArray(body.cells) ? body.cells : []).map(String))].filter(s => /^\d{1,2}(-\d{1,2})?$/.test(s)).slice(0, 30);
    const topics = [...new Set((Array.isArray(body.topics) ? body.topics : []).map(Number))].filter(n => n >= 1 && n <= 15);
    if (!cells.length || !topics.length) return E("bad");
    const cfg = { cells, topics, cols: Math.max(2, Math.min(8, Math.floor(+body.cols) || 4)), solo: body.solo === true };
    const total = Math.max(1, Math.min(50, Math.floor(+body.total) || 10)), key = rid(12);
    for (let i = 0; i < 20; i++) {
      const code = String(1000 + Math.floor(Math.random() * 9000));
      const r = await db.prepare(`INSERT OR IGNORE INTO play_rooms(code,key,cfg,phase,qi,total,created,land,shield,tb,frz,mir,ev,rq) VALUES(?,?,?,'lobby',-1,?,?,'{}','{}','[0,0,0,0]','[0,0,0,0]','[-1,-1,-1,-1]','[]',-1)`)
        .bind(code, key, JSON.stringify(cfg), total, now).run();
      if (r.meta.changes) return J({ code, key, rules: RULES });
    }
    return E("full", 503);
  }

  /* ---------- 玩家加入、換隊（暱稱＋隊伍，號碼由伺服器發） ---------- */
  if (path === "join" && post) {
    const room = await getRoom(body.code); if (!room) return E("noroom", 404);
    const name = [...String(body.name || "").replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e<>]/g, "").trim()].slice(0, 10).join("");
    if (!name) return E("noname");
    const solo = isSolo(room);
    if (solo) {
      const old = body.token ? await db.prepare("SELECT * FROM play_players WHERE code=? AND token=?").bind(room.code, String(body.token)).first() : null;
      // 個人戰看名字認人：同名的人自動加上數字
      const used = new Set((await db.prepare("SELECT name FROM play_players WHERE code=? AND seat<>?").bind(room.code, old ? old.seat : -1).all()).results.map(x => x.name));
      let nm = name; for (let i = 2; used.has(nm); i++) nm = [...name].slice(0, 10 - String(i).length).join("") + i;
      if (old) {
        await db.prepare("UPDATE play_players SET name=? WHERE code=? AND seat=?").bind(nm, room.code, old.seat).run();
        return J({ token: old.token, team: -1, seat: old.seat, name: nm });
      }
      if (room.phase === "end") return E("ended", 409);
      if (used.size >= 200) return E("full", 409);
      const token = rid(10);
      const r = await db.prepare("INSERT INTO play_players(code,seat,token,team,name,items) SELECT ?1, COALESCE(MAX(seat),0)+1, ?2, -1, ?3, '[]' FROM play_players WHERE code=?1 RETURNING seat").bind(room.code, token, nm).first();
      return J({ token, team: -1, seat: r.seat, name: nm });
    }
    const auto = body.team === "auto", pick = auto ? -1 : Math.floor(+body.team);
    if (!auto && !T4.includes(pick)) return E("noteam");
    const p = body.token ? await db.prepare("SELECT * FROM play_players WHERE code=? AND token=?").bind(room.code, String(body.token)).first() : null;
    const cnt = await teamCounts(db, room.code, p ? p.seat : -1);
    if (p) {
      const team = room.phase !== "lobby" ? p.team : auto ? smallest(cnt) : pick;   // 開始後就不能換隊
      if (team !== p.team && !canPick(cnt, team)) return E("teamfull", 409, { ok: T4.map(t => canPick(cnt, t)) });
      await db.prepare("UPDATE play_players SET name=?, team=? WHERE code=? AND seat=?").bind(name, team, room.code, p.seat).run();
      return J({ token: p.token, team, seat: p.seat, name });
    }
    if (room.phase === "end") return E("ended", 409);
    if (cnt.reduce((a, b) => a + b, 0) >= 200) return E("full", 409);
    // 選隊檢查和寫入放在同一句 SQL：很多人同時掃碼加入時，各隊人數還是會平均
    const token = rid(10);
    const r = await db.prepare(`WITH c(t,n) AS (SELECT column1, (SELECT COUNT(*) FROM play_players WHERE code=?1 AND team=column1) FROM (VALUES (0),(1),(2),(3)))
      INSERT INTO play_players(code,seat,token,team,name,items)
      SELECT ?1, (SELECT COALESCE(MAX(seat),0)+1 FROM play_players WHERE code=?1), ?2, t, ?3, '[]' FROM c
      WHERE (?4 = -1 OR t = ?4) AND n + 1 - (SELECT MIN(n) FROM c) <= ?5 ORDER BY n, RANDOM() LIMIT 1 RETURNING seat, team`)
      .bind(room.code, token, name, pick, RULES.TEAM_GAP).first();
    if (!r) return E("teamfull", 409, { ok: T4.map(t => canPick(cnt, t)) });
    return J({ token, team: r.team, seat: r.seat, name });
  }

  // 加入頁面用：各隊人數和現在可以選的隊
  if (path === "teams" && get) {
    const room = await getRoom(url.searchParams.get("code")); if (!room) return E("noroom", 404);
    const cnt = await teamCounts(db, room.code);
    return J({ solo: isSolo(room), counts: cnt, ok: T4.map(t => canPick(cnt, t)), phase: room.phase, topics: jp(room.cfg, {}).topics || [] });
  }

  /* ---------- 玩家手機輪詢 ---------- */
  if (path === "state" && get) {
    const room = await getRoom(url.searchParams.get("code")); if (!room) return E("gone", 404);
    const p = await getPlayer(room.code, url.searchParams.get("seat"));
    if (!p || p.token !== url.searchParams.get("token")) return E("kicked", 403);
    const answered = p.aq === room.qi && room.qi >= 0;
    const solo = isSolo(room), out = { solo, phase: room.phase, qi: room.qi, total: room.total, team: p.team, answered, choice: answered ? p.choice : null, items: jp(p.items, []), rules: RULES };
    if (room.phase === "lobby") {
      if (!solo) { const c = await teamCounts(db, room.code, p.seat); out.pickOk = T4.map(t => t === p.team || canPick(c, t)); }
      out.topics = jp(room.cfg, {}).topics;
    } else if (room.phase === "question") {
      out.q = jp(room.q, {}); out.wait = Math.max(0, room.qstart - now); out.remain = Math.max(0, room.qstart + room.dur - now); out.dur = room.dur;
      out.frozen = frzLeft(room)[p.team] || 0;
      out.dbl = p.dbl === room.qi; out.cut = p.cut === room.qi ? cutOf(room.answer, p.seat, room.qi) : null;
      if (out.items.length) { out.land = jp(room.land, {}); out.shield = jp(room.shield, {}); }
    } else {
      out.score = p.score;
      if (room.qi >= 0) {
        out.q = jp(room.q, {}); out.answer = room.answer; out.ok = answered ? !!p.ok : false; out.pts = answered ? p.pts : 0; out.streak = answered && p.ok ? p.streak : 0;
        out.gain = p.gq === room.qi ? p.gi : null; out.cap = jp(room.cap, null);
      }
      const ps = await allPlayers(room.code);
      out.rank = rankOf(ps, p.score); out.n = ps.length;
      if (solo) {
        const by = [...ps].sort((a, b) => b.score - a.score), up = by.filter(x => x.score > p.score).pop();
        out.top = by.slice(0, 3).map(x => ({ seat: x.seat, name: x.name, score: x.score, rank: rankOf(ps, x.score) }));
        out.ahead = up ? { name: up.name, gap: up.score - p.score } : null;   // 前一名是誰、差幾分
        out.sb = out.ok ? streakPts(p.streak) : 0;
      } else out.teams = teamTotals(room, ps);
      if (room.phase === "end") out.topics = jp(room.cfg, {}).topics;
    }
    return J(out);
  }

  /* ---------- 作答：伺服器算分、發道具 ---------- */
  if (path === "answer" && post) {
    const room = await getRoom(body.code); if (!room) return E("gone", 404);
    if (room.phase !== "question" || room.qi !== +body.qi) return E("closed", 409);
    const p = await getPlayer(room.code, body.seat);
    if (!p || p.token !== body.token) return E("kicked", 403);
    if (p.aq === room.qi) return J({ ok: true, dup: true });
    const elapsed = now - room.qstart;
    if (elapsed < -300) return E("early", 409);
    if (elapsed > room.dur + 1500) return E("closed", 409);
    const fz = frzLeft(room)[p.team]; if (fz > 300) return E("frozen", 409, { frozen: fz });
    const choice = Math.floor(+body.choice); if (!T4.includes(choice)) return E("bad");
    const ok = choice === room.answer, t = Math.min(1, Math.max(0, elapsed) / room.dur);
    const streak = ok ? p.streak + 1 : 0, solo = isSolo(room), pool = solo ? SOLO_ITEMS : ITEMS;
    const pts = ok ? Math.round((500 + 500 * (1 - t)) * (p.dbl === room.qi ? 2 : 1) * (jp(room.q, {}).hard ? RULES.HARD_MULT : 1)) + (solo ? streakPts(streak) : 0) : 0;
    let items = jp(p.items, []), gq = p.gq, gi = p.gi;
    if (ok && streak % RULES.ITEM_EVERY === 0 && items.length < RULES.ITEM_MAX) { gi = pool[Math.floor(Math.random() * pool.length)]; items = [...items, gi]; gq = room.qi; }
    await db.prepare("UPDATE play_players SET aq=?, choice=?, pts=?, ok=?, score=score+?, streak=?, items=?, gq=?, gi=? WHERE code=? AND seat=? AND aq<>?")
      .bind(room.qi, choice, pts, ok ? 1 : 0, pts, streak, JSON.stringify(items), gq, gi, room.code, p.seat, room.qi).run();
    return J({ ok: true });
  }

  /* ---------- 使用道具卡（作答前） ---------- */
  if (path === "use" && post) {
    const room = await getRoom(body.code); if (!room) return E("gone", 404);
    if (room.phase !== "question" || room.qi !== +body.qi) return E("closed", 409);
    const p = await getPlayer(room.code, body.seat);
    if (!p || p.token !== body.token) return E("kicked", 403);
    if (p.aq === room.qi) return E("answered", 409);
    const items = jp(p.items, []), it = String(body.item), i = items.indexOf(it);
    if (i < 0) return E("noitem");
    if ((it === "cut" && p.cut === room.qi) || (it === "dbl" && p.dbl === room.qi)) return E("used", 409);
    const ev = jp(room.ev, []), e0 = { qi: room.qi, item: it, seat: p.seat, name: p.name, team: p.team };
    const land = jp(room.land, {}), shield = jp(room.shield, {}), mir = jp(room.mir, [-1, -1, -1, -1]);
    const ups = [];
    if (it === "ice") {
      const t = Math.floor(+body.target);
      if (!T4.includes(t) || t === p.team) return E("badtarget");
      const frz = jp(room.frz, [0, 0, 0, 0]);
      if (frz[t] > now) return E("iced", 409);
      let hit = t;
      if (mir[t] === room.qi) { hit = p.team; mir[t] = -1; e0.reflected = true; ups.push(["mir", mir]); }   // 反射卡：冰凍彈回去
      frz[hit] = Math.max(now, room.qstart) + RULES.ICE_MS; ups.push(["frz", frz]); e0.target = t;
    } else if (it === "shield") {
      const c = String(body.target || "");
      if (land[c] !== p.team) return E("badtarget");
      if (shield[c]) return E("shielded", 409);
      shield[c] = 1; ups.push(["shield", shield]); e0.cell = c;
    } else if (it === "boom") {
      const c = String(body.target || ""), owner = land[c];
      if (owner == null || owner === p.team) return E("badtarget");
      if (shield[c]) return E("shielded", 409);
      e0.cell = c; e0.target = owner;
      if (mir[owner] === room.qi) { mir[owner] = -1; e0.blocked = true; ups.push(["mir", mir]); }
      else { delete land[c]; ups.push(["land", land]); }
    } else if (it === "mirror") {
      if (mir[p.team] === room.qi) return E("used", 409);
      mir[p.team] = room.qi; ups.push(["mir", mir]);
    }
    ev.push(e0); items.splice(i, 1);
    const extra = it === "cut" ? ", cut=?" : it === "dbl" ? ", dbl=?" : "";
    await db.batch([
      db.prepare(`UPDATE play_players SET items=?${extra} WHERE code=? AND seat=?`).bind(JSON.stringify(items), ...(extra ? [room.qi] : []), room.code, p.seat),
      db.prepare("UPDATE play_rooms SET ev=? WHERE code=?").bind(JSON.stringify(ev.slice(-30)), room.code),
      ...ups.map(([k, v]) => db.prepare(`UPDATE play_rooms SET ${k}=? WHERE code=?`).bind(JSON.stringify(v), room.code)),
    ]);
    return J({ ok: true, cut: it === "cut" ? cutOf(room.answer, p.seat, room.qi) : null, ev: e0 });
  }

  /* ---------- 主持台：讀全房狀態、推進流程 ---------- */
  if (path === "host") {
    const code = get ? url.searchParams.get("code") : body.code, key = get ? url.searchParams.get("key") : body.key;
    const room = await getRoom(code); if (!room) return E("gone", 404);
    if (room.key !== key) return E("forbidden", 403);
    if (post) {
      const a = body.action;
      if (a === "question") {
        const qi = Math.floor(+body.qi), ans = Math.floor(+body.answer), q = JSON.stringify(body.q || {});
        if (q.length > 6000) return E("big");
        if (!T4.includes(ans) || !(qi >= 0 && qi < room.total)) return E("bad");
        if (qi === room.qi + 1 && room.phase !== "question" && room.phase !== "end")   // 連點「下一題」不會重複出題
          await db.prepare("UPDATE play_rooms SET phase='question', qi=?, q=?, answer=?, cell=?, qstart=?, dur=?, frz='[0,0,0,0]', cap=NULL WHERE code=? AND qi=?")
            .bind(qi, q, ans, String(body.cell || ""), now + RULES.READY_MS, Math.max(5000, Math.min(90000, +body.dur || 20000)), room.code, room.qi).run();
      } else if (a === "reveal") {
        if (room.phase === "question") {
          if (room.rq !== room.qi) await settle(db, room);   // 只結算一次
          await db.prepare("UPDATE play_rooms SET phase='reveal' WHERE code=? AND phase='question'").bind(room.code).run();
        }
      } else if (a === "board" || a === "end") {
        if (room.phase === "question" && room.rq !== room.qi) await settle(db, room);
        await db.prepare("UPDATE play_rooms SET phase=? WHERE code=?").bind(a, room.code).run();
      } else if (a === "kick") {
        await db.prepare("DELETE FROM play_players WHERE code=? AND seat=?").bind(room.code, Math.floor(+body.seat) || 0).run();
      } else return E("bad");
    }
    const r2 = post ? await getRoom(code) : room, ps = await allPlayers(room.code), open = r2.phase === "question";
    return J({
      solo: isSolo(r2), phase: r2.phase, qi: r2.qi, total: r2.total, wait: open ? Math.max(0, r2.qstart - now) : 0, remain: open ? Math.max(0, r2.qstart + r2.dur - now) : 0, dur: r2.dur,
      rules: RULES, land: jp(r2.land, {}), shield: jp(r2.shield, {}), teams: teamTotals(r2, ps), frozen: frzLeft(r2), ev: jp(r2.ev, []).filter(e => e.qi === r2.qi), cap: jp(r2.cap, null),
      players: ps.map(p => { const an = p.aq === r2.qi && r2.qi >= 0; return { seat: p.seat, name: p.name || "", team: p.team, score: p.score - (open && an ? p.pts : 0), answered: an, choice: !open && an ? p.choice : null, ok: !open && an ? !!p.ok : null, pts: !open && an ? p.pts : 0, streak: !open && an && p.ok ? p.streak : 0 }; }),
    });
  }
  return E("notfound", 404);
}

// 公布答案時結算：佔領地盤、全隊答對加成
async function settle(db, room) {
  if (isSolo(room)) { await db.prepare("UPDATE play_rooms SET rq=? WHERE code=?").bind(room.qi, room.code).run(); return; }
  const ps = (await db.prepare("SELECT * FROM play_players WHERE code=?").bind(room.code).all()).results;
  const cfg = jp(room.cfg, { cells: [], cols: 4 }), land = jp(room.land, {}), tb = jp(room.tb, [0, 0, 0, 0]), shield = jp(room.shield, {}), cell = room.cell;
  const saves = jp(room.ev, []).filter(e => e.qi === room.qi && e.item === "save");
  const stat = T4.map(k => {
    const ms = ps.filter(p => p.team === k), n = ms.length, on = ms.filter(p => p.aq === room.qi);
    const c0 = on.filter(p => p.ok).length, c = Math.min(n, c0 + saves.filter(e => e.team === k).length), pts = on.reduce((s, p) => s + p.pts, 0);
    return { k, n, c, c0, rate: n ? c / n : 0, avg: n ? pts / n : 0 };
  });
  // 答對率最高的隊佔領這題的格子；同分比這題平均得分
  const best = stat.filter(s => s.c > 0).sort((a, b) => b.rate - a.rate || b.avg - a.avg)[0];
  const cap = { qi: room.qi, cell, team: null, from: null, link: 0, full: [], rate: stat.map(s => ({ n: s.n, c: s.c, saved: s.c - s.c0 })) };
  if (best && cfg.cells.includes(cell)) {
    cap.team = best.k; cap.from = land[cell] ?? null;
    if (cap.from === best.k) cap.same = true;
    else if (cap.from != null && shield[cell]) cap.blocked = true;   // 護盾保護，搶不走
    else {
      land[cell] = best.k;
      cap.link = Object.keys(land).some(e => e !== cell && land[e] === best.k && adj(cfg, e, cell)) ? RULES.LINK_PTS : 0;
      tb[best.k] += cap.link;
    }
  }
  stat.forEach(s => { if (s.n >= 2 && s.c === s.n) { tb[s.k] += RULES.FULL_PTS; cap.full.push(s.k); } });
  await db.prepare("UPDATE play_rooms SET land=?, tb=?, cap=?, rq=? WHERE code=? AND rq<>?").bind(JSON.stringify(land), JSON.stringify(tb), JSON.stringify(cap), room.qi, room.code, room.qi).run();
}
