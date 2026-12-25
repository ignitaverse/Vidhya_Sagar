/* Premium dene/lene ka EK hi raasta - website ka Owner Panel aur Telegram bot dono yahi use karte hain. */
const mongoose = require('mongoose');
const crypto = require('crypto');
const PremiumCode = require('../models/PremiumCode');
const User = require('../models/User');
const Notification = require('../models/Notification');
const PremiumRequest = require('../models/PremiumRequest');
const { TIERS, PLANS } = require('../config/plans');

const rank = t => (TIERS[t] ? TIERS[t].rank : 0);
const planById = id => PLANS.find(p => p.id === id) || null;
const tierLabel = t => (TIERS[t] ? `${TIERS[t].emoji} ${TIERS[t].name}` : t);

/** Chalte plan se NEECHE ka plan abhi nahi kharid sakte (warna Elite ke din sasta ho jaate) */
function canBuy(user, tier) { const cur = user.activeTier(); return !cur || rank(tier) >= rank(cur); }

/** Bache din aage jud jaate hain; tier upar wala hi rehta hai. */
function grant(user, tier, days) {
  const cur = user.activeTier();
  const base = user.isPremiumActive() ? user.premiumUntil.getTime() : Date.now();
  user.premiumUntil = new Date(base + days * 86400000);
  user.premiumTier = rank(tier) >= rank(cur) ? tier : cur;
}

const notifyUser = (userId, title, body) =>
  Notification.create({ user: userId, title: title.slice(0, 120), body: body.slice(0, 600), type: 'premium' });

const fmtDate = d => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

async function findUser(identifier) {
  const id = String(identifier || '').trim().toLowerCase().replace(/^@/, '');
  if (!id) return null;
  return User.findOne({ $or: [{ email: id }, { username: id }] });
}

/** approve=true/false. Atomic: ek request sirf ek hi baar decide hoti hai. */
async function decide(requestId, approve, { by = 'owner', reason = '' } = {}) {
  if (!mongoose.isValidObjectId(requestId)) return { ok: false, message: 'Galat request id' };
  const before = await PremiumRequest.findOneAndUpdate(
    { _id: requestId, status: 'pending' },
    { $set: { status: approve ? 'approved' : 'rejected', decidedAt: new Date(), decidedBy: by, reason: String(reason).slice(0, 200), codeEnc: '' } },
    { new: false });
  if (!before) return { ok: false, message: 'Ye request pehle hi decide ho chuki hai (ya mili nahi)' };
  const user = await User.findById(before.user);
  if (!user) return { ok: true, request: before, user: null };
  if (approve) {
    grant(user, before.tier, before.days);
    await user.save({ validateBeforeSave: false });
    await notifyUser(user._id, `🎉 ${tierLabel(user.premiumTier)} Premium chalu ho gaya!`,
      `Aapka gift card confirm ho gaya. Premium ${fmtDate(user.premiumUntil)} tak active hai. Unlimited quiz, movie aur download ab aapke liye khule hain.`);
  } else {
    await notifyUser(user._id, '❌ Premium request reject hui',
      `Gift card (…${before.codeLast4}) confirm nahi ho paaya. ${reason ? 'Wajah: ' + reason : 'Code dobara check karke bhejein ya Owner se baat karein.'}`);
  }
  return { ok: true, request: before, user };
}

// "VS-XXXX-XXXX" - 0/O, 1/I jaise confusing akshar nahi
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
async function createCode(durationDays, tier, note = '', redeemWithinDays = 30) {
  const part = () => Array.from({ length: 4 }, () => ABC[crypto.randomInt(ABC.length)]).join('');
  let code;
  for (let i = 0; i < 5; i++) { code = `VS-${part()}-${part()}`; if (!(await PremiumCode.exists({ code }))) break; }
  return PremiumCode.create({ code, durationDays, tier: TIERS[tier] ? tier : 'diamond', note: String(note).slice(0, 200),
    redeemBy: new Date(Date.now() + redeemWithinDays * 86400000) });
}

module.exports = { createCode, rank, planById, tierLabel, canBuy, grant, notifyUser, findUser, decide, fmtDate };
