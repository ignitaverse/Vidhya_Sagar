require('dotenv').config();
const HAS_JWT = !!process.env.JWT_SECRET;
const crypto = require('crypto');
// "Server error" ki ek badi wajah: JWT_SECRET set na hona. Tab bhi login chale, isliye
// MONGODB_URI se ek pakka (stable) secret bana lete hain - par Render par JWT_SECRET zaroor set karein.
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = crypto.createHash('sha256').update(`vs-jwt|${process.env.MONGODB_URI || ''}|${process.env.ADMIN_SECRET || ''}`).digest('hex');
  console.warn('⚠️  JWT_SECRET set nahi hai - temporary derived secret use ho raha hai. Environment mein JWT_SECRET daalein.');
}
const express   = require('express');
const mongoose  = require('mongoose');
const jwt       = require('jsonwebtoken');
const cors      = require('cors');
const ai = require('./services/ai');
const { requireAdminSecret } = require('./middleware/adminMiddleware');
const { optionalAuth } = require('./middleware/authMiddleware');
const tg = require('./services/telegram');
const { createClient } = require('@libsql/client');

const app = express();

// ─── TURSO (Quiz DB) ───
const turso = createClient({
  url:       process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
const TABLE_MAP = {
  math:'math_quiz', english:'english_quiz', hindi:'hindi_quiz',
  science:'science_quiz', gk:'gk_quiz', computer:'computer_quiz',
  sanskrit:'sanskrit_quiz', current:'current_quiz',
};

// ─── GEMINI (AI Chat) ───
// FEATURE: pehle Anthropic/Claude tha - iske liye ek paid API key
// chahiye thi jo humare paas nahi thi, isliye AI chat kabhi kaam hi
// nahi karta tha. Gemini (Google AI Studio - https://aistudio.google.com/apikey)
// ka free tier hai, isliye ab wahi use ho raha hai. Model naam env var se
// badla ja sakta hai (agar kabhi 'gemini-2.5-flash' deprecate ho jaaye),
// bina code chhue.
// AI provider: services/ai.js (Gemini free tier -> fallback Groq)

// ─── MIDDLEWARE ───
app.set('trust proxy', 1);   // Render ke peeche asli IP (rate-limit sahi chale)
app.use(cors({
  origin: [
    'https://ignitaverse.github.io',
    'http://localhost:5500',
    'http://127.0.0.1:5500',
    'https://vidhya-sagar.onrender.com',
    /\.github\.io$/,
    ...(process.env.SITE_ORIGIN ? [process.env.SITE_ORIGIN.replace(/\/+$/, '')] : []),
  ],
  credentials: true
}));
app.use(express.json({ limit: '6mb' }));

// Database se judne tak 10s tak intezaar, warna saaf message (pehle sirf "Server error" aata tha)
async function waitForDb(req, res, next) {
  for (let i = 0; i < 50 && mongoose.connection.readyState !== 1; i++) await new Promise(r => setTimeout(r, 200));
  if (mongoose.connection.readyState === 1) return next();
  res.status(503).json({ success: false, reason: 'db', message: 'Database se connection nahi ho pa raha. 1 minute baad try karein. (Owner: /api/health dekhein)' });
}
app.use(['/api/auth', '/api/premium', '/api/limits', '/api/player', '/api/history', '/api/typing', '/api/users',
  '/api/messages', '/api/game', '/api/notifications', '/api/ai'], waitForDb);

// ─── RATE LIMITING (simple in-memory) ───
const rateLimitMap = new Map();
function rateLimit(req, res, next, { max = 20, windowMs = 60000 } = {}) {
  const key = req.ip + req.path;
  const now = Date.now();
  const entry = rateLimitMap.get(key) || { count: 0, reset: now + windowMs };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + windowMs; }
  entry.count++;
  rateLimitMap.set(key, entry);
  if (entry.count > max) return res.status(429).json({ success: false, message: 'Too many requests. Please wait.' });
  next();
}

// ─── AUTH HELPER ───
async function getAuthUser(req) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    const decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
    const User = require('./models/User');
    return await User.findById(decoded.id);
  } catch { return null; }
}

// ══════════════════════════════════════════
// QUIZ ROUTES (Turso)
// ══════════════════════════════════════════
app.get('/quiz/states', async (req, res) => {
  try {
    const { state, exclude, batch } = req.query;
    if (!state) return res.status(400).json({ success: false, message: 'state required' });
    const batchSize  = Math.min(parseInt(batch) || 10, 50);
    const excludeIds = exclude ? exclude.split(',').map(x => parseInt(x.trim())).filter(n => !isNaN(n)) : [];
    const args = [state]; let w = `WHERE category = ?`;
    if (excludeIds.length) {
      w += ` AND rowid NOT IN (${excludeIds.map(() => '?').join(',')})`;
      excludeIds.forEach(id => args.push(id));
    }
    const total = Number((await turso.execute({
      sql: `SELECT COUNT(*) as cnt FROM "states_quiz" ${w}`, args: [...args]
    })).rows[0]?.cnt ?? 0);
    if (!total) return res.json({ success: true, data: [], remaining: 0, exhausted: true });
    const result = await turso.execute({
      sql: `SELECT rowid, * FROM "states_quiz" ${w} ORDER BY RANDOM() LIMIT ${batchSize}`,
      args
    });
    const questions = result.rows.map(r => ({
      id: r.rowid, q: r.question,
      opts: typeof r.options === 'string' ? JSON.parse(r.options) : r.options,
      ans: Number(r.answer), description: r.description || '',
      // Optional bilingual columns — only present if the table has them. When absent these
      // are simply undefined and the frontend falls back to the single-language fields above.
      q_en: r.question_en || undefined,
      opts_en: r.options_en ? (typeof r.options_en === 'string' ? JSON.parse(r.options_en) : r.options_en) : undefined,
    }));
    res.json({ success: true, data: questions, remaining: total - questions.length });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

app.get('/quiz/states/categories', async (req, res) => {
  try {
    const r = await turso.execute({
      sql: `SELECT DISTINCT category FROM "states_quiz" WHERE category IS NOT NULL AND category!='' ORDER BY category`,
      args: []
    });
    res.json({ success: true, categories: r.rows.map(x => x.category) });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

app.get('/quiz/:subject/categories', async (req, res) => {
  try {
    const table = TABLE_MAP[req.params.subject];
    if (!table) return res.status(400).json({ success: false, message: 'Invalid subject' });
    const r = await turso.execute({
      sql: `SELECT DISTINCT category FROM "${table}" WHERE category IS NOT NULL AND category!='' ORDER BY category`,
      args: []
    });
    res.json({ success: true, categories: r.rows.map(x => x.category) });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

app.get('/quiz/:subject', async (req, res) => {
  try {
    const { subject } = req.params;
    const { category, exclude, batch } = req.query;
    const table = TABLE_MAP[subject];
    if (!table) return res.status(400).json({ success: false, message: 'Invalid subject' });
    const batchSize  = Math.min(parseInt(batch) || 10, 50);
    const excludeIds = exclude ? exclude.split(',').map(x => parseInt(x.trim())).filter(n => !isNaN(n)) : [];
    const args = [], where = [];
    if (category && category !== 'all') { where.push(`category = ?`); args.push(category); }
    if (excludeIds.length) {
      where.push(`rowid NOT IN (${excludeIds.map(() => '?').join(',')})`);
      excludeIds.forEach(id => args.push(id));
    }
    const w = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const total = Number((await turso.execute({
      sql: `SELECT COUNT(*) as cnt FROM "${table}"${w}`, args: [...args]
    })).rows[0]?.cnt ?? 0);
    if (!total) return res.json({ success: true, data: [], remaining: 0, exhausted: true });
    const result = await turso.execute({
      sql: `SELECT rowid, * FROM "${table}"${w} ORDER BY RANDOM() LIMIT ${batchSize}`,
      args
    });
    const questions = result.rows.map(r => ({
      id: r.rowid, q: r.question,
      opts: typeof r.options === 'string' ? JSON.parse(r.options) : r.options,
      ans: Number(r.answer), description: r.description || '',
      q_en: r.question_en || undefined,
      opts_en: r.options_en ? (typeof r.options_en === 'string' ? JSON.parse(r.options_en) : r.options_en) : undefined,
    }));
    res.json({ success: true, data: questions, remaining: total - questions.length });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

// ══════════════════════════════════════════
// USER SEARCH (Public)
// ══════════════════════════════════════════
app.get('/api/users/search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q || q.length < 2) return res.json({ success: true, users: [] });
    if (q.length > 50) return res.status(400).json({ success: false, message: 'Query too long' });
    const User = require('./models/User');
    const users = await User.find({
      name: { $regex: q, $options: 'i' },
      isPublic: true,
      isDeactivated: false
    })
    .select('name username avatar bio examPrep joinedAt premiumUntil premiumTier')
    .limit(10)
    .lean();
    res.json({
      success: true,
      users: users.map(u => ({
        id: u._id,
        name: u.name,
        username: u.username || '',
        avatar: u.avatar || '🎓',
        bio: u.bio || '',
        examPrep: u.examPrep || '',
        joinedAt: u.joinedAt,
        isPremium: !!(u.premiumUntil && u.premiumUntil > new Date()),
        tier: u.premiumUntil && u.premiumUntil > new Date() ? (u.premiumTier || 'diamond') : '',
      }))
    });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

// ══════════════════════════════════════════
// STATS
// ══════════════════════════════════════════
const guestPings = new Map();
app.get('/api/stats', async (req, res) => {
  try {
    const User = require('./models/User');
    const QH   = require('./models/QuizHistory');
    const fiveAgo = Date.now() - 5 * 60 * 1000;
    for (const [id, ts] of guestPings) { if (ts < fiveAgo) guestPings.delete(id); }
    const [totalUsers, totalQuizzes] = await Promise.all([
      User.countDocuments({ isDeactivated: false }),
      QH.countDocuments()
    ]);
    res.json({ success: true, totalUsers, liveGuests: guestPings.size, totalQuizzes });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

app.post('/api/stats/ping', (req, res) => {
  const { sessionId } = req.body;
  if (sessionId) guestPings.set(sessionId, Date.now());
  const fiveAgo = Date.now() - 5 * 60 * 1000;
  for (const [id, ts] of guestPings) { if (ts < fiveAgo) guestPings.delete(id); }
  res.json({ success: true, liveGuests: guestPings.size });
});

// ══════════════════════════════════════════
// AI CHAT (with conversation history support)
// ══════════════════════════════════════════
const aiConversations = new Map(); // sessionId → messages[]
const AI_MAX_HISTORY = 12; // keep last 12 messages

app.post('/api/ai/chat', async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Login required' });
    const { message, sessionId } = req.body;
    if (!message?.trim()) return res.status(400).json({ success: false, message: 'Message required' });
    if (message.length > 800) return res.status(400).json({ success: false, message: 'Message too long (max 800 chars)' });

    // Rate limit AI chat
    const uid = String(user._id);
    const rlKey = `ai_${uid}`;
    const rl = rateLimitMap.get(rlKey) || { count: 0, reset: Date.now() + 60000 };
    if (Date.now() > rl.reset) { rl.count = 0; rl.reset = Date.now() + 60000; }
    rl.count++;
    rateLimitMap.set(rlKey, rl);
    if (rl.count > 15) return res.status(429).json({ success: false, message: 'Too many AI requests. Please wait a minute.' });

    // Build conversation history
    const sid = sessionId || uid;
    const history = aiConversations.get(sid) || [];
    // FIX: Gemini ka format Anthropic se thoda alag hai - role 'assistant'
    // nahi 'model' hota hai, aur content seedhi string nahi, `parts`
    // array ke andar hoti hai. Isliye history yahan SEEDHE Gemini ke
    // shape mein rakhi jaati hai (dusri jagah convert karne ki zaroorat
    // nahi padti).
    history.push({ role: 'user', parts: [{ text: message.trim() }] });

    let reply;
    if (!ai.configured()) {
      // FIX: pehle API key na hone par Anthropic SDK ka apna, confusing
      // auth-error aata tha (500 + cryptic stack trace) - ab saaf, samajh
      // aane waala message milta hai, jab tak owner GEMINI_API_KEY set
      // nahi kar deta.
      return res.status(503).json({ success: false, message: 'AI chat abhi set up nahi hua hai - GEMINI_API_KEY missing hai.' });
    }
    try {
      const r = await ai.chat(history.slice(-AI_MAX_HISTORY), `You are VidyaSagar AI Study Buddy — a friendly and helpful assistant for Indian Government Exam students.
Answer in Hinglish (natural mix of Hindi and English). Keep answers concise, practical, and encouraging.
Focus on: GK, Maths, Reasoning, English, Hindi, Computer, Current Affairs, Typing practice, and exam strategies.
Use simple language. Add emojis occasionally for friendliness. The student's name is ${user.name}.`);
      reply = r.text;
    } catch (aiErr) {
      console.error('AI error:', aiErr.message);
      history.pop();
      return res.status(502).json({ success: false, message: 'AI se abhi jawab nahi mil paaya, thodi der baad try karein.' });
    }

    history.push({ role: 'model', parts: [{ text: reply }] });

    // Keep only last N messages to prevent memory leak
    if (history.length > AI_MAX_HISTORY + 2) history.splice(0, 2);
    aiConversations.set(sid, history);

    // Auto-clean old sessions (keep max 1000)
    if (aiConversations.size > 1000) {
      const firstKey = aiConversations.keys().next().value;
      aiConversations.delete(firstKey);
    }

    res.json({ success: true, reply });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

// ══════════════════════════════════════════
// GROUP CHAT (MongoDB fallback)
// ══════════════════════════════════════════
app.get('/api/chat', async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Login required' });
    const ChatMessage = require('./models/ChatMessage');
    const msgs = await ChatMessage.find().sort({ createdAt: -1 }).limit(60);
    res.json({ success: true, messages: msgs.reverse() });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

// FEATURE (naya): naya-message badge/notification ke liye - poora /api/chat
// (60 messages) baar-baar poll karna mehenga hai, isliye sirf aakhri
// message ka id/time, jisse frontend compare kar sake ki naya aaya ki nahi.
app.get('/api/chat/latest', async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Login required' });
    const ChatMessage = require('./models/ChatMessage');
    const last = await ChatMessage.findOne().sort({ createdAt: -1 }).select('_id createdAt').lean();
    res.json({ success: true, lastId: last?._id || null, lastAt: last?.createdAt || null });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

app.post('/api/chat', async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Login required' });
    const { message } = req.body;
    if (!message?.trim()) return res.status(400).json({ success: false, message: 'Message required' });
    if (message.length > 500) return res.status(400).json({ success: false, message: 'Max 500 chars' });
    const ChatMessage = require('./models/ChatMessage');
    const msg = await ChatMessage.create({
      user: user._id, userName: user.name, userAvatar: user.avatar || '🎓',
      message: message.trim()
    });
    res.status(201).json({ success: true, message: msg });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

// ══════════════════════════════════════════
// NOTIFICATIONS
// ══════════════════════════════════════════
app.get('/api/notifications', optionalAuth, async (req, res) => {
  try {
    const Notif = require('./models/Notification');
    const mine = [{ user: null }, { user: { $exists: false } }, ...(req.user ? [{ user: req.user._id }] : [])];
    const items = await Notif.find({ $or: mine }).sort({ pinned: -1, createdAt: -1 }).limit(20);
    res.json({ success: true, notifications: items });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

app.put('/api/notifications/read', async (req, res) => {
  res.json({ success: true }); // tracked in client localStorage
});

// Admin: create notification
app.post('/api/notifications', requireAdminSecret, async (req, res) => {
  try {
    const { title, body, type, pinned } = req.body;
    if (!title || !body) return res.status(400).json({ success: false, message: 'title and body required' });
    const Notif = require('./models/Notification');
    const n = await Notif.create({ title, body, type: type || 'announcement', pinned: !!pinned });
    res.status(201).json({ success: true, notification: n });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

// Admin: delete notification
app.delete('/api/notifications/:id', requireAdminSecret, async (req, res) => {
  try {
    const Notif = require('./models/Notification');
    await Notif.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

// ══════════════════════════════════════════
// FEEDBACK
// ══════════════════════════════════════════
app.get('/api/feedback', async (req, res) => {
  try {
    const FB = require('./models/Feedback');
    res.json({ success: true, feedback: await FB.find().sort({ postedAt: -1 }).limit(20) });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

app.post('/api/feedback', async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Login required' });
    const { message, rating } = req.body;
    if (!message?.trim() || message.length < 3) return res.status(400).json({ success: false, message: 'Message too short' });
    if (message.length > 400) return res.status(400).json({ success: false, message: 'Message too long' });
    const FB = require('./models/Feedback');
    const fb = await FB.create({ userId: user._id, name: user.name, message: message.trim(), rating: Number(rating) || 5 });
    res.status(201).json({ success: true, feedback: fb });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

app.delete('/api/feedback/:id', async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Login required' });
    const FB = require('./models/Feedback');
    const fb = await FB.findById(req.params.id);
    if (!fb) return res.status(404).json({ success: false, message: 'Not found' });
    if (fb.userId?.toString() !== user._id.toString()) return res.status(403).json({ success: false, message: 'Forbidden' });
    await fb.deleteOne();
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ success: false, message: 'Server error' }); }
});

// ══════════════════════════════════════════
// AUTH + HISTORY + TYPING ROUTES
// ══════════════════════════════════════════
app.use('/api/auth',    require('./routes/auth'));
app.use('/api/history', require('./routes/history'));
app.use('/api/typing',  require('./routes/typing'));
app.use('/api/premium', require('./routes/premium'));
app.use('/api/game',    require('./routes/game'));
app.use('/api/users',   require('./routes/users'));
app.use('/api/messages',require('./routes/messages'));
app.use('/api/player',  require('./routes/player'));
app.use('/api/limits',  require('./routes/limits'));
app.use('/api/share',   require('./routes/share'));
app.use('/api/receive', require('./routes/receive'));
app.use('/api/ai',      require('./routes/ocr'));
app.use('/api/telegram',require('./routes/telegram'));

// Kya set hai, kya nahi - sirf haan/na (koi secret nahi dikhta)
app.get('/api/health', (req, res) => res.json({
  ok: mongoose.connection.readyState === 1,
  database: mongoose.connection.readyState === 1 ? 'connected' : 'not connected',
  env: Object.fromEntries(['MONGODB_URI', 'JWT_SECRET_SET', 'ADMIN_SECRET', 'TURSO_DATABASE_URL', 'GEMINI_API_KEY',
    'GROQ_API_KEY', 'WATCH_API_KEY', 'OWNER_USER_ID', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_OWNER_ID']
    .map(k => [k, k === 'JWT_SECRET_SET' ? HAS_JWT : !!process.env[k]])),
}));

// ══════════════════════════════════════════
// MONGODB
// ══════════════════════════════════════════
const connectDb = () => mongoose.connect(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 10000,
  socketTimeoutMS: 45000,
})
.then(() => {
  console.log('✅ MongoDB connected');

  // Auto-delete inactive users (1 year of inactivity)
  // NOTE: this used to be 10 days, which meant a student who simply took a couple of
  // weeks off (exam break, holidays, etc.) would have their entire account and history
  // permanently deleted. Changed to match the 1-year policy shown in the profile screen.
  async function cleanInactiveUsers() {
    try {
      const User = require('./models/User');
      const QH   = require('./models/QuizHistory');
      const TH   = require('./models/TypingHistory');
      const CM   = require('./models/ChatMessage');
      const FB   = require('./models/Feedback');
      const cutoff = new Date();
      cutoff.setFullYear(cutoff.getFullYear() - 1); // 1 year — handles leap years correctly
      const inactive = await User.find({ lastActive: { $lt: cutoff } });
      for (const u of inactive) {
        await Promise.all([
          QH.deleteMany({ user: u._id }),
          TH.deleteMany({ user: u._id }),
          CM.deleteMany({ user: u._id }),
          FB.deleteMany({ userId: u._id }),
          User.findByIdAndDelete(u._id)
        ]);
      }
      if (inactive.length) console.log(`[AutoClean] Removed ${inactive.length} inactive users (1+ year)`);
    } catch(e) { console.error('[AutoClean]', e.message); }
  }

  cleanInactiveUsers();
  setInterval(cleanInactiveUsers, 24 * 60 * 60 * 1000); // daily
})
.catch(e => {
  console.error('❌ MongoDB error:', e.message, '- 10s baad dobara. (Atlas > Network Access mein 0.0.0.0/0 allow karein)');
  setTimeout(connectDb, 10000);
});
if (process.env.MONGODB_URI) connectDb();
else console.error('❌ MONGODB_URI set nahi hai - login/signup nahi chalenge.');

// ══════════════════════════════════════════
// HEALTH + 404
// ══════════════════════════════════════════
app.get('/', (req, res) => res.json({
  status: '✅ VidyaSagar v5',
  mongodb: mongoose.connection.readyState === 1 ? 'Connected' : 'Disconnected',
  routes: {
    quiz: '/quiz/:subject', states: '/quiz/states',
    userSearch: '/api/users/search?q=name',
    users: '/api/users/:id', friends: '/api/users/:id/friends',
    messages: '/api/messages/conversations',
    ai: '/api/ai/chat', chat: '/api/chat',
    notif: '/api/notifications', auth: '/api/auth',
    history: '/api/history', typing: '/api/typing', game: '/api/game'
  }
}));

app.use((req, res) => res.status(404).json({ success: false, message: 'Not found' }));
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ success: false, message: 'File bahut badi hai' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ success: false, message: 'Galat request' });
  console.error(err);
  res.status(500).json({ success: false, message: 'Server error' });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, async () => {
  console.log(`🚀 VidyaSagar v5 on port ${PORT}`);
  console.log('🤖 Telegram bot:', await tg.setup().catch(e => e.message));
});
