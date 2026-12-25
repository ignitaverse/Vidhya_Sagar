# Tests

| Command | Kya check karta hai | Zaroorat |
|---|---|---|
| `npm run test:unit` | `writer_core.js` (alignment, stats, Hindi, OCR safai, photo-enhance, live speed) + `sw.js` (Range, read-ahead, fast-start, dedupe, TTL, safety) | Node 18+ |
| `npm run test:ui` | Poori site jsdom mein: nav groups, search palette, home dashboard, Writer ka poora flow, player turbo hints, quiz (scoring + timer), typing engine (IME/word-delete/timer), har sub-screen | `npm install` (jsdom) |
| `npm run test:tracks` | Player ke audio-language + subtitle engine ko asli MKV/MP4 par | `ffmpeg` |
| `npm run test:ocr` | Asli Tesseract OCR: book-page image -> text -> compare | optional deps |
| `npm run test:player-browser` | Asli Chromium: throttled origin par `<video>` bina SW / purana SW / naya SW | optional deps + `ffmpeg` |

Network/Firebase/Supabase sab stub hain - tests offline chalte hain.
