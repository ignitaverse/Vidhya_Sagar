const express = require('express');
const User = require('../models/User');
const PremiumCode = require('../models/PremiumCode');
const PremiumRequest = require('../models/PremiumRequest');
const { protect } = require('../middleware/authMiddleware');
const { requireAdminSecret } = require('../middleware/adminMiddleware');
const premium = require('../services/premium');
const box = require('../services/cryptoBox');
const tg = require('../services/telegram');
const plans = require('../config/plans');
const router = express.Router();

const fail = (res, code, message, extra) => res.status(code).json({ success: false, message, ...extra });
const oops = res => e => { console.error(e); fail(res, 500, 'Server error'); };
const publicReq = r => ({ id: r._id, planId: r.planId, tier: r.tier, days: r.days, price: r.price, status: r.status,
  codeLast4: r.codeLast4, reason: r.reason, createdAt: r.createdAt, decidedAt: r.decidedAt });

// ── Sabke liye: plans, limits ──
router.get('/plans', (req, res) => res.json({ success: true, plans: plans.PLANS, tiers: plans.TIERS, limits: plans.LIMITS,
  quizSetSize: plans.QUIZ_SET_SIZE, aiOcrPerDay: plans.AI_OCR_PER_DAY }));

router.get('/status', protect, (req, res) => res.json({ success: true, isPremium: req.user.isPremiumActive(),
  tier: req.user.activeTier(), premiumUntil: req.user.premiumUntil }));

// ── User: Amazon gift card bhejna (owner confirm karega tab Premium) ──
router.post('/giftcard', protect, async (req, res) => {
  try {
    const plan = premium.planById(req.body?.planId);
    if (!plan) return fail(res, 400, 'Plan chunein');
    const code = String(req.body.code || '').toUpperCase().replace(/[\s-]/g, '');
    if (!/^[A-Z0-9]{13,16}$/.test(code))
      return fail(res, 400, 'Code galat lag raha hai. Amazon gift card ka claim code 14-15 akshar ka hota hai, jaise XXXX-XXXXXX-XXXX.');
    if (!premium.canBuy(req.user, plan.tier))
      return fail(res, 409, `Aapka ${premium.tierLabel(req.user.activeTier())} plan chal raha hai - usse neeche ka plan uske khatam hone ke baad lein.`);
    if (await PremiumRequest.countDocuments({ user: req.user._id, status: 'pending' }) >= 3)
      return fail(res, 429, 'Aapki 3 requests pehle se pending hain. Owner ke jawab ka intezaar karein.');
    const hash = box.codeHash(code);
    if (await PremiumRequest.exists({ codeHash: hash, status: { $in: ['pending', 'approved'] } }))
      return fail(res, 409, 'Ye code pehle hi bheja ja chuka hai');
    let r;
    try {
      r = await PremiumRequest.create({ user: req.user._id, planId: plan.id, tier: plan.tier, days: plan.days, price: plan.price,
        codeEnc: box.seal(code), codeLast4: code.slice(-4), codeHash: hash });
    } catch (e) { if (e.code === 11000) return fail(res, 409, 'Ye code pehle hi bheja ja chuka hai'); throw e; }
    tg.notifyGiftCard(r, req.user, code).catch(e => console.warn('[tg]', e.message));
    res.status(201).json({ success: true, request: publicReq(r) });
  } catch (e) { oops(res)(e); }
});

router.get('/my-requests', protect, async (req, res) => {
  try {
    const list = await PremiumRequest.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(10);
    res.json({ success: true, requests: list.map(publicReq) });
  } catch (e) { oops(res)(e); }
});

// ── Owner: gift card requests ──
router.get('/requests', requireAdminSecret, async (req, res) => {
  try {
    const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
    const list = await PremiumRequest.find({ status }).sort({ createdAt: -1 }).limit(50).populate('user', 'name username email');
    res.json({ success: true, requests: list.map(r => ({ ...publicReq(r), user: r.user,
      code: r.status === 'pending' ? box.open(r.codeEnc) : undefined })) });
  } catch (e) { oops(res)(e); }
});

for (const [action, approve] of [['approve', true], ['reject', false]]) {
  router.post(`/requests/:id/${action}`, requireAdminSecret, async (req, res) => {
    try {
      const out = await premium.decide(req.params.id, approve, { by: 'web', reason: req.body?.reason });
      if (!out.ok) return fail(res, 409, out.message);
      tg.closeGiftCard(out.request, approve, 'Website').catch(() => {});
      res.json({ success: true, message: approve ? 'Premium chalu kar diya ✅' : 'Request reject kar di' });
    } catch (e) { oops(res)(e); }
  });
}

router.post('/grant', requireAdminSecret, async (req, res) => {
  try {
    const user = await premium.findUser(req.body?.user);
    const tier = String(req.body?.tier || ''), days = Number(req.body?.days);
    if (!user) return fail(res, 404, 'User not found');
    if (!plans.TIERS[tier] || !(days > 0 && days <= 3650)) return fail(res, 400, 'tier/days galat');
    premium.grant(user, tier, days); await user.save({ validateBeforeSave: false });
    res.json({ success: true, message: `${user.name}: ${premium.tierLabel(user.premiumTier)} ${premium.fmtDate(user.premiumUntil)} tak` });
  } catch (e) { oops(res)(e); }
});

// ── User: owner ka diya redeem code ──
// Atomic: `redeemedBy: null` condition se ek code sirf EK baar chalta hai.
router.post('/redeem', protect, async (req, res) => {
  try {
    const raw = String(req.body.code || '').trim().toUpperCase();
    if (!raw) return fail(res, 400, 'Code required');
    const codeDoc = await PremiumCode.findOneAndUpdate(
      { code: raw, redeemedBy: null, redeemBy: { $gte: new Date() } },
      { redeemedBy: req.user._id, redeemedAt: new Date() }, { new: true });
    if (!codeDoc) return fail(res, 400, 'Ye code valid nahi hai ya pehle istemal ho chuka hai');
    premium.grant(req.user, codeDoc.tier || 'diamond', codeDoc.durationDays);
    await req.user.save({ validateBeforeSave: false });
    res.json({ success: true, premiumUntil: req.user.premiumUntil, tier: req.user.premiumTier, durationDays: codeDoc.durationDays });
  } catch (e) { oops(res)(e); }
});

router.post('/generate', requireAdminSecret, async (req, res) => {
  try {
    const days = Number(req.body.durationDays);
    if (!days || days <= 0) return fail(res, 400, 'durationDays required (subscription kitne din ki)');
    const code = await premium.createCode(days, req.body.tier, req.body.note, Number(req.body.redeemWithinDays) || 30);
    res.status(201).json({ success: true, code });
  } catch (e) { oops(res)(e); }
});

router.get('/list', requireAdminSecret, async (req, res) => {
  try {
    const codes = await PremiumCode.find().sort({ createdAt: -1 }).limit(200).populate('redeemedBy', 'name username email');
    res.json({ success: true, codes });
  } catch (e) { oops(res)(e); }
});

router.post('/cancel', requireAdminSecret, async (req, res) => {
  try {
    const identifier = String(req.body.user || '').trim();
    if (!identifier) return fail(res, 400, 'user (email/username) required');
    const user = await premium.findUser(identifier);
    if (!user) return fail(res, 404, 'User not found');
    user.premiumUntil = null; user.premiumTier = '';
    await user.save({ validateBeforeSave: false });
    res.json({ success: true, message: `${user.name} ka subscription cancel kar diya gaya` });
  } catch (e) { oops(res)(e); }
});

module.exports = router;
