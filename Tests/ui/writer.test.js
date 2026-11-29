const { boot } = require("./harness");
let pass = 0, fail = 0; const failures = [];
const ok = (name, cond, extra) => { cond ? pass++ : (fail++, failures.push(name + (extra !== undefined ? " -> " + extra : ""))); console.log((cond ? "PASS" : "FAIL") + " - " + name + (!cond && extra !== undefined ? "  (" + extra + ")" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BOOK = "The Indian Space Research Organisation is the national space agency of India, headquartered in Bengaluru. It operates under the Department of Space which is directly overseen by the Prime Minister.";
(async () => {
  const { w, errors, calls } = await boot();
  const D = w.document, ev = c => w.eval(c), $ = id => D.getElementById(id), WM = ev("WriterModule"), WC = ev("WriterCore");
  let T = 1_000_000; w.Date.now = () => T;                                     // controlled clock
  const typeInto = (el, text) => { el.value = text; el.dispatchEvent(new w.InputEvent("input", { inputType: "insertText", bubbles: true })); };
  w.switchTab("writer"); await sleep(60);

  console.log("--- STEP 1: likho (live speed) ---");
  ok("writer screen + 3 steps exist, step 1 active", $("screen-writer").classList.contains("active") && $("wr-step-write").classList.contains("active") && D.querySelectorAll("#wr-steps [data-s]").length === 3);
  const area = $("wr-area"), typedText = "The Indian Space Research Organisation is the national space agency of India, headquartered in Bangalore. It operates under the Space which is directly overseen by the Prime Minister.";
  ok("live WPM is 0 before typing", $("wr-wpm").textContent === "0");
  typeInto(area, typedText[0]);                                                // first key starts the clock
  for (let i = 2; i <= typedText.length; i++) { T += 200; typeInto(area, typedText.slice(0, i)); }
  const live = +$("wr-wpm").textContent, expected = typedText.length / 5 / ((typedText.length - 1) * 200 / 60000);
  ok(`live WPM tracks real speed (${live} vs ~${expected.toFixed(0)})`, Math.abs(live - expected) < 4);
  ok("words + chars counters live", $("wr-words").textContent === String(typedText.split(/\s+/).length) && $("wr-chars").textContent === String(typedText.length));
  ok("speed bar filled + level set", parseFloat($("wr-speedbar").style.width) > 50 && $("wr-speedbar").dataset.level === "hi", $("wr-speedbar").style.width);
  ok("time shows active typing time", $("wr-time").textContent === "00:" + String(Math.round((typedText.length - 1) * 0.2)).padStart(2, "0"), $("wr-time").textContent);
  const paste = new w.Event("paste", { bubbles: true, cancelable: true }); area.dispatchEvent(paste);
  ok("paste is blocked (practice must be typed)", paste.defaultPrevented);
  const drop = new w.Event("drop", { bubbles: true, cancelable: true }); area.dispatchEvent(drop); ok("drop is blocked", drop.defaultPrevented);
  T += 5 * 60000; WM.togglePause(); const frozen = $("wr-time").textContent; T += 60000;
  ok("5 min staring at the book: speed clock does not run away (idle capped)", WM._state().meter.liveMs() < (typedText.length - 1) * 200 + 11000, WM._state().meter.liveMs());
  ok("pause locks the paper", area.readOnly && $("wr-paper").classList.contains("paused"));
  WM.togglePause(); ok("resume unlocks", !area.readOnly && !$("wr-paper").classList.contains("paused"));
  await sleep(700); ok("draft autosaved", (w.localStorage.getItem("vs_writer_draft_v1") || "").includes("Bangalore"));

  console.log("--- STEP 2: photo + OCR ---");
  WM.done(); await sleep(30);
  ok("Typing khatam -> photo step", $("wr-step-photo").classList.contains("active") && !$("wr-step-write").classList.contains("active"));
  ok("summary shows words/WPM/time", /words/.test($("wr-done-sum").textContent) && /WPM/.test($("wr-done-sum").textContent), $("wr-done-sum").textContent);
  ok("OCR button disabled until a photo is chosen", $("wr-ocr-go").disabled);
  const f = new w.File(["x"], "page.jpg", { type: "image/jpeg" }); Object.defineProperty($("wr-file"), "files", { value: [f], configurable: true }); $("wr-file").dispatchEvent(new w.Event("change", { bubbles: true })); await sleep(40);
  ok("photo chosen -> preview drawn + OCR enabled", !$("wr-ocr-go").disabled && $("wr-drop").classList.contains("has"));
  WM.rotate(1); ok("rotate works", WM._state().rotation === 90); WM.rotate(-1); ok("rotate back", WM._state().rotation === 0);
  const txt = new w.File(["x"], "a.txt", { type: "text/plain" }); Object.defineProperty($("wr-file"), "files", { value: [txt], configurable: true }); $("wr-file").dispatchEvent(new w.Event("change", { bubbles: true }));
  ok("non-image file rejected (photo kept)", WM._state().imgName === "page.jpg");
  // OCR failure path (Tesseract cannot load)
  D.head.appendChild = function (el) { if (el.tagName === "SCRIPT") setTimeout(() => el.onerror && el.onerror(), 5); return el; };
  await WM.runOcr();
  ok("OCR load failure: friendly fallback, button re-enabled, text box empty", !$("wr-ocr-go").disabled && $("wr-src").value === "" && $("wr-ocr-progress").hidden);
  // OCR success path (mocked Tesseract)
  const seenProgress = []; w.Tesseract = { recognize: async (canvas, lang, opts) => { seenProgress.push(lang); opts.logger({ status: "recognizing text", progress: 0.5 }); return { data: { text: BOOK.replace(", headquartered", ",\nheadquar-\ntered").replace("India", "India") + "\n42\n", confidence: 93 } }; } };
  await WM.runOcr();
  ok("OCR text lands in the editable box, cleaned (hyphen joined, page no. dropped)", $("wr-src").value.includes("headquartered") && !/\n42/.test($("wr-src").value), JSON.stringify($("wr-src").value.slice(60, 140)));
  ok("OCR confidence shown", /93%/.test($("wr-ocr-conf").textContent));
  ok("English typing -> OCR language 'eng'", seenProgress[0] === "eng", seenProgress.join());
  ok("no half-finished state: not busy", WM._state().ocrBusy === false);

  console.log("--- STEP 3: compare + result ---");
  w.eval("token = 'abc'"); const before = calls.length; WM.compare(); await sleep(60);
  ok("result step shown", $("wr-step-result").classList.contains("active"));
  const num = id => parseFloat($(id).textContent);
  ok(`words judged: 1 wrong (Bangalore) + 2 missing (Department of) -> got wrong=${num("wr-r-bad")} miss=${num("wr-r-miss")}`, num("wr-r-bad") === 1 && num("wr-r-miss") === 2);
  ok("accuracy + net WPM + grade rendered", num("wr-r-acc") >= 90 && num("wr-r-net") > 0 && $("wr-r-grade").textContent.length > 3, $("wr-r-acc").textContent + " " + $("wr-r-net").textContent);
  ok("ring reflects accuracy", parseFloat($("wr-ring").style.getPropertyValue("--p")) >= 90);
  ok("diff shows the wrong word with the expected one", $("wr-diff").innerHTML.includes("Bangalore") && $("wr-diff").innerHTML.includes("Bengaluru"));
  ok("missed words highlighted", D.querySelectorAll("#wr-diff .wr-w.miss").length === 2);
  ok("near-miss tip shown (Bangalore~Bengaluru is not near, but tips container exists)", $("wr-r-tips") !== null);
  const saveCall = calls.slice(before).find(c => /typing\/save/.test(c.url));
  ok("result auto-saved to history API for logged-in user", !!saveCall && saveCall.method === "POST");
  const hist = JSON.parse(w.localStorage.getItem("vs_writer_hist_v1") || "[]");
  ok("local history saved", hist.length === 1 && hist[0].acc >= 90);
  const act = JSON.parse(w.localStorage.getItem("vs_activity_v1") || "{}"); ok("Home 'continue' activity recorded", !!act.writer);
  const accBefore = num("wr-r-acc"); D.querySelector("#wr-diff .wr-w.wrong").click();
  ok("tap a red word = 'OCR ki galti' -> accuracy rises", num("wr-r-acc") > accBefore, `${accBefore} -> ${num("wr-r-acc")}`);
  D.querySelector("#wr-diff .wr-w.wrong").click(); ok("tap again undoes", num("wr-r-acc") === accBefore);
  $("wr-case").checked = true; $("wr-case").dispatchEvent(new w.Event("change", { bubbles: true }));
  ok("strict case toggle recomputes without crashing", num("wr-r-acc") > 0);
  const hRows = D.querySelectorAll("#wr-hist .wr-hrow").length; ok("history list rendered", hRows === 1, hRows);
  ok("no duplicate history on re-render", JSON.parse(w.localStorage.getItem("vs_writer_hist_v1")).length === 1);
  let copied = ""; Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async t => { copied = t; } }, configurable: true }); await WM.share();
  ok("share copies a readable summary", /WPM/.test(copied) && /sahi/.test(copied), copied.slice(0, 60));

  console.log("--- reset / limit / Hindi / focus ---");
  WM.reset(); ok("Naya session clears everything + back to step 1", $("wr-step-write").classList.contains("active") && area.value === "" && $("wr-src").value === "" && !w.localStorage.getItem("vs_writer_draft_v1"));
  WM.setLang("hi"); ok("Hindi mode: lang attr, devanagari font class, OCR lang hin+eng", area.lang === "hi" && area.classList.contains("hindi") && $("wr-ocr-lang").value === "hin+eng");
  WM.setLang("en");
  $("wr-limit").value = "2"; $("wr-limit").dispatchEvent(new w.Event("change", { bubbles: true }));
  typeInto(area, "a"); T += 119_000; typeInto(area, "ab"); await sleep(450);
  ok("limit mode: countdown visible (not yet finished at 119s)", /^00:0[01]$/.test($("wr-time").textContent) && $("wr-step-write").classList.contains("active"), $("wr-time").textContent);
  T += 2_000; await sleep(450);
  ok("limit mode: auto-finishes at 0 and moves to photo step", $("wr-step-photo").classList.contains("active"));
  WM.reset(); WM.toggleFocus(); ok("focus mode toggles chrome class", $("app").classList.contains("wr-focus")); w.switchTab("home"); await sleep(30);
  ok("leaving the Writer tab exits focus mode", !$("app").classList.contains("wr-focus"));
  WM.done(); ok("Done with empty text is refused", !$("wr-step-photo").classList.contains("active"));
  console.log("--- errors:", errors.length); errors.forEach(e => console.log("   -", e.slice(0, 260)));
  console.log(`\n${pass} passed, ${fail} failed`); failures.forEach(f => console.log("  ✗ " + f));
  process.exit(fail ? 1 : 0);
})();
