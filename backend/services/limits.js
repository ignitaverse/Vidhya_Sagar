/* Roz ki free limits (quiz sets, movies, AI OCR) - sab kuch SERVER par ginte hain. */
const DailyUsage = require('../models/DailyUsage');
const { LIMITS, AI_OCR_PER_DAY, QUIZ_SET_SIZE } = require('../config/plans');

const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const validVid = v => typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v);

/** Kaun hai? login user, ya guest (device-id se). */
function identity(user, visitorId) {
  if (user) return { key: `u:${user._id}`, role: user.isPremiumActive() ? 'premium' : 'free', tier: user.activeTier(), visitorId };
  if (!validVid(visitorId)) return null;
  return { key: `g:${visitorId}`, role: 'guest', tier: '', visitorId };
}

async function seedFromGuest(id, date) {
  // Sign-up se limit "3 guna" hoti hai, "+3" nahi: aaj is device par guest ne jo use kiya, wo account mein bhi gina jaata hai
  if (id.role !== 'free' || !validVid(id.visitorId)) return {};
  const g = await DailyUsage.findOne({ key: `g:${id.visitorId}`, date });
  return g ? { quizSets: g.quizSets, movies: g.movies.slice() } : {};
}

async function usageDoc(id, date = istDay()) {
  const found = await DailyUsage.findOne({ key: id.key, date });
  if (found) return found;
  try { return await DailyUsage.create({ key: id.key, date, ...(await seedFromGuest(id, date)) }); }
  catch (e) { if (e.code !== 11000) throw e; return DailyUsage.findOne({ key: id.key, date }); }
}

async function consumeQuiz(id) {
  if (id.role === 'premium') return { ok: true, used: 0, limit: null };
  const limit = LIMITS[id.role].quiz;
  const doc = await usageDoc(id);
  const r = await DailyUsage.findOneAndUpdate({ _id: doc._id, quizSets: { $lt: limit } }, { $inc: { quizSets: 1 } }, { new: true });
  return r ? { ok: true, used: r.quizSets, limit } : { ok: false, used: limit, limit };
}

async function consumeMovie(id, titleKey) {
  if (id.role === 'premium') return { ok: true, counted: false, used: 0, limit: null };
  const limit = LIMITS[id.role].movie;
  const doc = await usageDoc(id);
  if (doc.movies.includes(titleKey)) return { ok: true, counted: false, used: doc.movies.length, limit };
  const r = await DailyUsage.findOneAndUpdate(
    { _id: doc._id, movies: { $ne: titleKey }, [`movies.${limit - 1}`]: { $exists: false } },
    { $push: { movies: titleKey } }, { new: true });
  if (r) return { ok: true, counted: true, used: r.movies.length, limit, docId: doc._id };
  const fresh = await DailyUsage.findById(doc._id);
  if (fresh.movies.includes(titleKey)) return { ok: true, counted: false, used: fresh.movies.length, limit };
  return { ok: false, used: limit, limit };
}

async function refundMovie(r, titleKey) {
  if (r && r.counted) await DailyUsage.updateOne({ _id: r.docId }, { $pull: { movies: titleKey } });
}

async function consumeOcr(id) {
  const limit = AI_OCR_PER_DAY[id.role === 'premium' ? id.tier : 'free'] || AI_OCR_PER_DAY.free;
  const doc = await usageDoc(id);
  const r = await DailyUsage.findOneAndUpdate({ _id: doc._id, ocr: { $lt: limit } }, { $inc: { ocr: 1 } }, { new: true });
  return r ? { ok: true, used: r.ocr, limit } : { ok: false, used: limit, limit };
}

/** Sirf dekhne ke liye (ginti nahi badhti). */
async function status(id) {
  const base = { role: id.role, tier: id.tier || '', quizSetSize: QUIZ_SET_SIZE };
  if (id.role === 'premium') return { ...base, quiz: { used: 0, limit: null }, movie: { used: 0, limit: null } };
  const date = istDay();
  const doc = (await DailyUsage.findOne({ key: id.key, date })) || (await seedFromGuest(id, date));
  const L = LIMITS[id.role];
  return { ...base,
    quiz:  { used: Math.min(doc.quizSets || 0, L.quiz),  limit: L.quiz },
    movie: { used: Math.min((doc.movies || []).length, L.movie), limit: L.movie } };
}

module.exports = { istDay, validVid, identity, consumeQuiz, consumeMovie, refundMovie, consumeOcr, status };
