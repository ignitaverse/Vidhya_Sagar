// Poore site ka audit: har sub-screen, quiz flow, games sub-tabs, profile, theme/font/zoom, login-less aur login ke saath
const { boot } = require("./harness");
let pass = 0, fail = 0; const failures = [];
const ok = (name, cond, extra) => { cond ? pass++ : (fail++, failures.push(name + (extra !== undefined ? " -> " + extra : ""))); console.log((cond ? "PASS" : "FAIL") + " - " + name + (!cond && extra !== undefined ? "  (" + extra + ")" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const { w, errors } = await boot(); const D = w.document, ev = c => w.eval(c);
  const errAt = () => errors.length;
  console.log("--- every sub-screen opens and closes cleanly (logged out) ---");
  const subs = [...D.querySelectorAll(".sub-screen")].map(s => s.id);
  for (const id of subs) {
    const b = errAt(); try { w.openSubScreen(id); } catch (e) { errors.push("THROW open " + id + ": " + e.message); }
    await sleep(40); const opened = D.getElementById(id).classList.contains("open");
    try { w.closeSubScreen(id); } catch (e) { errors.push("THROW close " + id + ": " + e.message); }
    await sleep(20);
    ok(`sub-screen ${id}: opens, closes, no JS errors`, opened && !D.getElementById(id).classList.contains("open") && errAt() === b, errors.slice(b).join(" | ").slice(0, 200));
  }
  console.log("--- QUIZ flow ---");
  w.switchTab("quiz"); await sleep(250);
  const subjCards = D.querySelectorAll("#screen-quiz [onclick], #screen-quiz .subject-card, #screen-quiz .quiz-cat");
  ok("quiz tab lists subjects", subjCards.length >= 4 || D.getElementById("screen-quiz").textContent.length > 200, subjCards.length);
  const subj = JSON.parse(require("fs").readFileSync(require("path").join(require("./harness").ROOT, "docs/data/subjects.json"), "utf8")).subjects;
  const b0 = errAt(); const QM = ev("QuizModule"); await QM.openCategory(subj[0]); await sleep(300);
  ok("openCategory shows category screen (no errors)", errAt() === b0, errors.slice(b0).join(" | ").slice(0, 200));
  console.log("--- GAMES tab sub-tabs ---");
  w.switchTab("games"); await sleep(150);
  for (const g of ["solo", "online", "ranks"]) { const b = errAt(); try { w.switchGameTab(g); } catch (e) { errors.push("THROW switchGameTab " + g + ": " + e.message); } await sleep(150); ok(`games sub-tab '${g}' renders without errors`, errAt() === b, errors.slice(b).join(" | ").slice(0, 200)); }
  for (const fn of ["openNumberGame", "openWordGame"]) { const b = errAt(); try { w[fn](); } catch (e) { errors.push("THROW " + fn + ": " + e.message); } await sleep(150); ok(`${fn}() starts without errors`, errAt() === b, errors.slice(b).join(" | ").slice(0, 200)); try { w.closeSubScreen(fn === "openNumberGame" ? "screen-number-game" : "screen-word-game"); } catch (_) {} }
  console.log("--- PROFILE / settings (logged out and logged in) ---");
  const b1 = errAt(); const PF = ev("ProfileModule"); try { await PF.render(); } catch (e) { errors.push("THROW profile render " + e.message); } ok("profile render (logged out) no errors", errAt() === b1, errors.slice(b1).join(" | ").slice(0, 200));
  w.eval(`token='tok'; userData={id:'u1',name:'Test User',username:'testuser',email:'t@x.com',avatar:'🙂'}`);
  const b2 = errAt(); try { await PF.render(); } catch (e) { errors.push("THROW profile render(login) " + e.message); } await sleep(150);
  ok("profile render (logged in) no errors", errAt() === b2, errors.slice(b2).join(" | ").slice(0, 200));
  for (const id of ["screen-theme", "screen-font", "screen-zoom", "screen-chat-bg", "screen-account-info", "screen-history", "screen-typing-history", "screen-notifications", "screen-dm-inbox"]) {
    const b = errAt(); try { w.openSubScreen(id); } catch (e) { errors.push("THROW " + id + e.message); } await sleep(120); try { w.closeSubScreen(id); } catch (_) {}
    ok(`logged-in: ${id} opens without errors`, errAt() === b, errors.slice(b).join(" | ").slice(0, 200));
  }
  console.log("--- chat / social ---");
  for (const [name, fn] of [["openChatList", () => w.openChatList()], ["openAIChat", () => w.openAIChat()], ["openGroupChat", () => w.openGroupChat()], ["openDMInbox", () => w.openDMInbox()]]) {
    const b = errAt(); try { await fn(); } catch (e) { errors.push("THROW " + name + e.message); } await sleep(150); ok(`${name}() without errors`, errAt() === b, errors.slice(b).join(" | ").slice(0, 200));
    D.querySelectorAll(".sub-screen.open").forEach(s => { try { w.closeSubScreen(s.id); } catch (_) {} });
  }
  console.log("--- browser back button behaviour ---");
  w.switchTab("typing"); await sleep(60); w.openSubScreen("screen-theme"); await sleep(60);
  w.dispatchEvent(new w.PopStateEvent("popstate", { state: { tab: "typing", type: "sub" } })); await sleep(60);
  ok("back closes the sub-screen first", !D.getElementById("screen-theme").classList.contains("open"));
  console.log("--- total uncaught/console errors:", errors.length); errors.forEach(e => console.log("   -", e.slice(0, 260)));
  console.log(`\n${pass} passed, ${fail} failed`); failures.forEach(f => console.log("  ✗ " + f));
  process.exit(0);
})();
