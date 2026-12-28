# VidyaSagar v6 — kya badla aur kaise chalayein

**Video bot (clevra) mein koi badlaav nahi, aur na hi uska koi link chheda gaya.** Saare badlaav sirf website (`docs/`) aur website ke apne server (`backend/`) mein hain.

## Lagane ke steps (isi order mein)
1. **Backend (Render) deploy karein** — `backend/` ka naya code. Kuch bhi naya env var zaroori NAHI hai, sab optional hai:
   - `TELEGRAM_ARCHIVE_CHAT_ID` — signup/login log karne wale naye channel ke liye (steps `.env.example` mein hain). Na bharein to bas ye logging chup rehti hai, baaki sab chalta rehta hai.
2. **Frontend** — `docs/` folder push karein. Sabhi `?v=` cache-busting numbers bump kar diye hain, isliye purana cached JS/CSS nahi atkega.
3. Deploy ke baad ek baar zaroor check karein: Writer ka "📲 Phone se lo", ek DM bhejna (tick dikhna chahiye), aur signup ka naya 2-step.

## Aapke points (dono messages milakar)
| Kya | Kya hua |
|---|---|
| Writer: "phone se lo" | Naya QR-based flow (`docs/receive.html` + `backend/routes/receive.js`) — scan karte hi phone par 2 option: 📷 Photo ya 📝 Text, seedha Writer mein aa jaata hai |
| Premium code Telegram se bhejna | Gift-card request ya "Chat with Owner" message ko reply karke ab `/code 30 wood` likhne se code seedha usi user ko (DM + notification) chala jaata hai |
| Account switch | Naya "🔄 Switch Account" (Profile → Account Actions) — is device se jitni baar bhi login/signup hua hai, sabke beech bina password ke switch |
| Message pe notification | DM + group chat dono ke liye ek badge (🔔) + toast, jab tak app khuli hai. **Ye in-app hai** — app/tab band hone par push nahi aata, uske liye alag "Web Push" system chahiye hoga (abhi nahi banaya, neeche Seemayein mein wajah hai) |
| Triple tick | ✓ sent · ✓✓ delivered · ✓✓✓ read (halka blue) — DM mein |
| Signup/login archive channel | Har signup/login naye channel mein (username, email, time) — **password jaan-bujh kar kabhi nahi bheja jaata**, neeche wajah likhi hai |
| Chat mein swipe | Group chat mein pehle se thi, ab DM (1:1) mein bhi swipe-to-reply |
| Gana 1 se zyada + rotate | `docs/js/config.js` ke `HOME_SONGS` mein jitne gaane jodo, har login/signup par agla gana apne aap |
| Gana "page ke neeche" | Pehle poori SCREEN se fixed/stick tha — ab home PAGE ke andar normal content hai, neeche scroll karke (footer ke theek upar) milta hai |
| Home page par 2 search box | Member/Student search ab **Chat tab** mein (wahi se DM shuru hoga) — home par sirf upar wala "🔍 Quiz, typing exam…" search bacha hai, jo member-search nahi, poore app ka quick-search hai |
| Owner Panel hide + secret unlock | Settings se "Owner Panel" row hamesha ke liye hata diya — ab kholne ka tareeka: Search (🔍) mein **`sagarowner`** shabd likhein → "Owner Panel" option dikhega → tap karke wahi purana secret-code wala unlock |
| Signup — phone/WhatsApp step | Name+email+password ke baad ek naya step (Skip ka option) |

## Zaroori: password archive mein nahi jaata
Point 6 mein username, email, password sab maanga gaya tha. **Username/email/time jaate hain, password nahi** — plain-text password Telegram par bhejna sabhi users ka asli password ek hi jagah (chat history + bot token leak) risk mein daal deta hai, aur bahut log dusri website par bhi wahi password use karte hain, isliye ek leak kai jagah nuksan kar sakta tha. Password already bcrypt-hashed DB mein surakshit hai.

## Owner Panel ka naya "darwaza"
`docs/js/hub.js` mein `SECRET_TRIGGER = 'sagarowner'` — yahi ek line badal kar shabd badal sakte hain. Ye sirf UI mein dhoondhne ka tareeka hai; asli taala wahi purana `ADMIN_SECRET` hai (backend verify karta hai), isliye trigger-shabd kisi ko pata chal bhi jaye to panel nahi khulta.

## Seemayein (jaan lena achha hai)
- **Push notification nahi hai** — abhi jo bana hai wo app khuli hone par hi kaam karta hai (badge + toast). App/browser band hone par bhi alert chahiye to VAPID keys wala "Web Push" system alag se banana padega — bataiye to agli baari bana dete hain.
- Point 9 (home par duplicate jaankari) — aapke doosre message se clear hua ki ye member-search thi; wahi hata ke Chat tab mein daal di hai. Agar koi aur hissa bhi "tab ki jaankari" jaisa lage to naam bata dena, theek kar denge.
- Telegram, asli push aur real users ke saath test nahi ho paya (ye environment mein possible nahi tha) — deploy ke baad ek DM, ek `/code` reply, aur ek naya signup zaroor try karein.
- Account-switch mein saare saved tokens is DEVICE ke localStorage mein hain (kahin bheje nahi jaate) — dusre ke phone/computer se login karein to wahan ki list alag hogi.

## Tests
`cd Tests && npm install && npm test` · player tracks: `npm run test:tracks` (ffmpeg chahiye)
