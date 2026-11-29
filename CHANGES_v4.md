# VidyaSagar v4 - kya badla (Hinglish)

## 1. Player - bahut tez (video ab atakti kam hai)
**Asli wajah:** `<video>` zyadatar `Range: bytes=N-` (open-ended) maangta hai. Purana `sw.js` ise bina chhue network ko de deta tha,
yaani poori video **ek hi HTTP stream** mein aati thi. Ek stream ki speed video ke bitrate se kam ho to buffer khaali -> atakna.

**Ab `docs/sw.js` (v2) ek download-accelerator hai:**
- Har `/stream/` Range request (open-ended bhi) **1MB grid chunks** mein tootti hai (= Telegram ka chunk size), chunks **parallel** aate hain.
- Playhead ke aage ka hissa (`AHEAD`, default 8MB) **read-ahead** se pehle hi cache mein (`CONC` parallel connections, default 3).
- **Fast-start:** jo chunk abhi cache mein nahi, uske liye browser ko seedha *streaming* Range turant milta hai -> pehla frame purane jitna hi jaldi (real-browser test: 1488ms vs 1501ms).
- Ek chunk ke do request (browser + read-ahead) **ek hi network call** mein merge (dedupe). Chunk-index **memory mein** (Cache Storage padhne ka intezaar nahi).
- 2 ghante TTL + max 320 chunks (~320MB); purana `vs-video-cache-v1` apne-aap delete.
- Kisi bhi galti par seedha plain `fetch(request)` - video SW ki wajah se kabhi nahi tootti.
- `player.js` -> `TurboBuffer`: play par warm-up (shuru ke chunks + file ka aakhiri hissa = MP4 moov), `waiting` (atakna) par read-ahead double + connection +1
  (max 32 chunks / 5 conn), Data-Saver ON ho to halka (2 chunks).

**Naapa gaya (asli Chromium, origin ka har connection 380KB/s, video 834KB/s, 26 sec):**

| | pehla frame | atke (baar) | atka hua time | 26s mein chali video | MB download hua |
|---|---|---|---|---|---|
| bina SW | 1503 ms | 23 | 15.9 s | 11.6 s | 10.6 |
| purana SW | 1497 ms | 23 | 15.9 s | 11.6 s | 10.6 |
| **naya SW** | **1492 ms** | **7** | **5.5 s** | **22.0 s** | 44.0 |

**Kharcha (data):** read-ahead ki wajah se naya SW zyada MB kheenchta hai (isi test mein 34MB file ke aage tak, kyunki read-ahead window 8-32MB hai).
Asli kharch `AHEAD` window tak bounded hai, par metered data par ho to: Data-Saver ON par player khud 2 chunks par aa jaata hai;
ya `sw.js` mein `AHEAD` / `CONC` kam kar do.

Server side (clevra bot `web.py`) par bhi parallel chunk pipeline pehle hi laga hai (`WATCH_PARALLEL_CHUNKS`).

## 2. Saari tabs ka audit - jo galtiyan mili aur theek ki
| Jagah | Galti | Fix |
|---|---|---|
| **Typing** | Sirf input ka *aakhiri character* compare hota tha: Ctrl+Backspace, selection-delete, undo, autocorrect aur **Hindi/Gboard IME** par highlight, cursor, WPM, errors galat (test: 10 chars type, word-delete ke baad 20 chars "sahi" dikhte the) | Poori typed string har baar passage se compare (single source of truth), IME composition ke dauran sirf preview, commit par count |
| **Typing** | Timer `setInterval` par tha - mobile par tab background hone par time kam | Timestamp-based timer |
| **Quiz** | Wahi timer-throttle bug (result time + saved `timeTaken` kam) | Timestamp-based, pause ka time alag, result "1m 5s" format |
| **Quiz** | Subject cards ke naam (गणित, English...) dark theme par **kaale text** mein - lagbhag dikhte nahi the (`<button>` ka color kahin set nahi) | Global `button { color: inherit }` (sabse kam specificity, kisi class ka color nahi todta) |
| Home | Bahut lamba, features/about/social sab ek ke neeche | Dashboard (neeche dekho) |
| Player/Watch | Cards screen ke kinaron se chipke | Padding |

Static checks (ESLint no-undef + bug rules, har HTML id, har inline handler, har frontend API call vs backend route): **koi aur galti nahi**.
`ph-email` (profile.js) guarded hai - bug nahi.

## 3. Naya tab: Writer (Learn hub)
Kitaab dekh kar practice karne ke liye. Flow: **1) Likho -> 2) Photo -> 3) Result**
1. **Likho**: kaagaz-jaisa saaf editor (ruled lines + margin), English/हिंदी, optional timer (2/5/10/15 min), **LIVE WPM**, time, words, chars, speed-bar,
   Pause, Focus mode, draft auto-save. Paste/drop/cut band (practice khud type karne ke liye). Clock **pehli key** se chalti hai; 10 sec se lambe gap ko 10 sec hi ginte hain (kitaab dekhne ka pause chalta hai, chai-break nahi).
2. **Photo**: gallery/camera/drag-drop, rotate, **OCR** (Tesseract.js, browser mein; English / हिंदी / हिंदी+English). OCR se pehle photo **auto-enhance** (parchhai hatao + contrast) - hard photo par OCR word-accuracy **63% -> 100%** (measured). OCR text editable; photo na ho to text paste kar sakte ho.
3. **Result**: typed ka **har word** kitaab ke har word se match (word-level edit-distance: sahi / galat / chhoota / extra). Net WPM, Gross WPM, Accuracy, coverage, colour diff.
   Jo hissa type hi nahi hua (kitaab ka tail) galti nahi ginte. Laal word par tap = "ye OCR ki galti thi" -> sahi count. Case / punctuation check toggle. Session history (local + login ho to `typing/save`), Share summary.
- Hindi: NFC (nukta ड़ ek roop), zero-width hatao, devanagari digits = ASCII digits, danda punctuation.
- Logic `docs/js/writer_core.js` (UI se alag, Node mein tested), UI `docs/js/writer.js`.

## 4. UI dobara arrange (kam tabs, zyada exploration)
- **Bottom nav 5 -> 5 par grouped:** Home - **Learn** (Quiz | Typing | Writer ek hub mein, upar segmented bar) - Watch - Play - **Me**. Purane `switchTab('quiz'|'typing'|...)` waise hi chalte hain.
- **Home dashboard:** greeting + streak, **Universal Search**, "Wahin se shuru karo" (last typing/writer/quiz/video + daily goal 3), Explore tiles, About collapsible.
- **Universal Search** (`Ctrl+K`, `/`, ya 🔍): features, quiz subjects, typing exams, videos - ek jagah, keyboard navigation.
- Light theme + desktop (≈960px centre, 3-column tiles) dono check kiye. Real Chromium screenshots se verify.

## 5. Tests (`tests/`)
```
cd tests && npm install
npm run test:unit          # writer_core (21) + service-worker (17) - Node
npm run test:ui            # jsdom: nav/search/home, writer, player turbo, quiz, typing, saari sub-screens (171 checks)
npm run test:ocr           # (optional) asli Tesseract OCR end-to-end
npm run test:player-browser# (optional) asli Chromium + throttled origin: bina SW / purana SW / naya SW
```

## Deploy notes
- Naye files: `docs/js/{writer_core,writer,hub}.js`, `docs/css/style_v4.css`; `docs/sw.js` badla; `?v=20261101` cache-bust laga hai.
- Backend mein koi badlav nahi (Writer sessions `typing/save` mein `examId: "writer-practice"` se jaate hain).
- Writer OCR pehli baar Tesseract.js (CDN, jsDelivr) aur language data download karta hai (~ few MB, browser cache karta hai). Offline ho to "text khud paste karo" fallback hai.
- `sw.js` badalne par users ko naya SW agle visit par apne-aap mil jaata hai (`skipWaiting` + `clients.claim`).
