const { boot, ROOT } = require("./harness");
let pass = 0, fail = 0; const failures = [];
const ok = (name, cond, extra) => { cond ? pass++ : (fail++, failures.push(name + (extra !== undefined ? " -> " + extra : ""))); console.log((cond ? "PASS" : "FAIL") + " - " + name + (!cond && extra !== undefined ? "  (" + extra + ")" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const { w, errors } = await boot(); const D = w.document, $ = id => D.getElementById(id);
  let T = 5_000_000; w.Date.now = () => T;
  const subj = JSON.parse(require("fs").readFileSync(require("path").join(ROOT, "docs/data/subjects.json"), "utf8")).subjects.find(s => s.id === "math");
  w.switchTab("quiz"); await sleep(200);
  await w.eval("QuizModule").openCategory(subj); await sleep(200);
  $("btn-all-cat").click(); await sleep(300);                                   // "All" -> startQuiz
  ok("quiz screen opens with first question", $("screen-quiz-active").classList.contains("open") && $("q-text").textContent === "2+2=?", $("q-text").textContent);
  const opt = i => D.querySelector(`.opt-btn[data-i="${i}"]`);
  T += 10_000; await sleep(1100);
  ok("timer follows the wall clock (10s -> 00:10)", $("q-timer").textContent === "00:10", $("q-timer").textContent);
  T += 50_000; await sleep(600);                                                // browser throttled the timer for 50s in background
  ok("background-throttled timer catches up (60s -> 01:00, old code would say 00:11)", $("q-timer").textContent === "01:00", $("q-timer").textContent);
  opt(1).click(); ok("correct answer counts + green", $("qs-correct").textContent === "1" && opt(1).classList.contains("correct"));
  ok("buttons locked after answering", opt(0).disabled);
  $("btn-q-next").click(); await sleep(60); ok("next question shown", $("q-text").textContent === "3*3=?");
  $("btn-qpause").click(); T += 120_000; await sleep(600); const pausedShown = $("q-timer").textContent;
  $("btn-qpause").click(); T += 5_000; await sleep(600);
  ok(`pause time is excluded (paused 120s: timer 01:00 -> ~01:05, got ${$("q-timer").textContent})`, $("q-timer").textContent === "01:05" && pausedShown === "01:00", pausedShown + " -> " + $("q-timer").textContent);
  opt(0).click(); ok("wrong answer counts + shows correct one", $("qs-wrong").textContent === "1" && opt(0).classList.contains("wrong") && opt(1).classList.contains("correct"));
  $("btn-q-next").click(); await sleep(60); opt(2).click(); $("btn-q-next").click(); await sleep(400);
  ok("after the last question the result screen opens", $("screen-quiz-result").classList.contains("open"));
  ok("result: 2 correct / 1 wrong / 3 done, 67%", $("rs-correct").textContent === "2" && $("rs-wrong").textContent === "1" && $("rs-done").textContent === "3" && $("ring-pct").textContent === "67%", [$("rs-correct").textContent, $("rs-wrong").textContent, $("ring-pct").textContent].join("/"));
  ok("result time formatted as minutes (1m 5s)", $("rs-time").textContent === "1m 5s", $("rs-time").textContent);
  const act = JSON.parse(w.localStorage.getItem("vs_activity_v1") || "{}");
  ok("Home 'continue' knows the quiz result", act.quiz && act.quiz.score === 2 && act.quiz.total === 3, JSON.stringify(act.quiz));
  ok("logged out -> 'sign in to save' hint", /Sign in/.test($("result-save-msg").textContent));
  console.log("--- errors:", errors.length); errors.forEach(e => console.log("   -", e.slice(0, 220)));
  console.log(`\n${pass} passed, ${fail} failed`); failures.forEach(f => console.log("  ✗ " + f));
  process.exit(fail ? 1 : 0);
})();
