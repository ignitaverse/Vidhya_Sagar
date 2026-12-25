# VidyaSagar v5 — kya badla aur kaise chalayein

**Video bot (clevra) mein koi badlaav nahi.** Saare badlaav sirf website (`docs/`) aur website ke server (`backend/`) mein hain.

## Lagane ke steps (isi order mein)
1. **Backend (Render) deploy karein** — `backend/` ka naya code. Environment variables `backend/.env.example` dekh kar bharein.
   - `JWT_SECRET` aur `MONGODB_URI` sabse zaroori (inhi ki wajah se "Server error" aata tha).
   - MongoDB Atlas → Network Access → `0.0.0.0/0` allow karein.
   - Agar `GEMINI_MODEL=gemini-2.5-flash` set hai to hata dein (wo model band ho chuka hai).
2. Browser mein `https://<aapka-backend>/api/health` kholein — `database: connected` aur zaroori cheezein `true` honi chahiye.
3. **Frontend** — `docs/` folder GitHub par push karein (GitHub Pages).
4. **Telegram owner bot** (optional par recommended):
   - @BotFather → `/newbot` → token `TELEGRAM_BOT_TOKEN` mein. **Video bot ka token mat daalna — video band ho jaayega.**
   - Naye bot ko `/id` bhejein → number `TELEGRAM_OWNER_ID` mein → backend restart. Log mein `Telegram bot: on` aana chahiye.
   - Commands: `/pending` `/broadcast Title | Message` `/stats` `/grant email tier days` `/cancel email` `/code 30 wood` · user ke message ko swipe-reply karke jawab.
5. **Daam badalne ho** to `backend/config/plans.js` (abhi: Wood ₹29/7 din, ₹79/30 din · Diamond ₹199/90 din · Elite ₹599/365 din).

## Aapke points
| # | Kya hua |
|---|---|
|1| Download + Copy link sirf Premium (baaki ko 🔒) |
|2| Video chalte hi saare buttons fade; tap se aayein, tap se jaayein |
|3| 🌐 se file ke andar ka doosra audio (MKV/MP4 mein AAC/MP3). Dolby/DTS → VLC |
|4| Subtitle: file ke andar wale (text type) + apni .srt/.vtt/.ass file |
|5| Login/signup fix: chhota password, missing JWT_SECRET, DB band — ab saaf message |
|6, 8, 22, 23| "Gyan ka Sagar" design: 3D samundar, 3D cards, lamba home, gehrai meter, kinaron ki chamak |
|7| Home par apni original dhun + neeche play/stop (`js/config.js` se apna gana laga sakte hain) |
|9| Writer: login wale users ke liye AI se photo→text, warna pehle jaisa OCR |
|10| 📱 Phone par bhejo → QR → phone se Instagram (computer par login nahi) |
|11| Photo pehle do → likhte waqt hari/laal line; + spelling line ka option |
|12–15, 17| Premium tab, Wood/Diamond/Elite plans, tag aur themes, Amazon gift card → owner approve |
|16| Roz: guest 10 quiz set + 1 video · login 30 + 3 · Premium unlimited (1 quiz = 10 sawaal) |
|18, 19| Naya Telegram owner bot; video bot ko chheda nahi |
|21| AI: Gemini 3.8 Flash (free) → 3.5 Flash-Lite → Groq backup |
|24| Watch tab: 3D ghoomta "Recent" ring, wahi se aage chalu |

## Seemayein (jaan lena achha hai)
- Download lock website par hai; bahut technical user stream link nikaal sakta hai. Poori rok ke liye bot mein bhi check chahiye.
- Video limit ab website ginti hai; bot ka apna member-cooldown website users par nahi lagta.
- Photo wale (PGS/VobSub) subtitle browser nahi dikha sakta.
- Asli Gemini, Telegram aur aapke video bot ke saath test nahi ho paya (nakli stand-in se test kiya). Deploy ke baad ek video, ek gift card aur ek AI photo zaroor try karein.

## Tests
`cd Tests && npm install && npm test` · player tracks: `npm run test:tracks` (ffmpeg chahiye)
