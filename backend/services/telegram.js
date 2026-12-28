/* Website ka Telegram bot (OWNER ke liye): gift card approve/reject, broadcast, stats, user-chat reply.
   ⚠️ ZAROORI: @BotFather se NAYA bot banayein. Clevra (video) bot ka token yahan KABHI mat daalein -
   ek token par do server nahi chal sakte, video bot band ho jaayega. */
const crypto = require('crypto');
const User = require('../models/User');
const Notification = require('../models/Notification');
const PremiumRequest = require('../models/PremiumRequest');
const PremiumCode = require('../models/PremiumCode');
const DirectMessage = require('../models/DirectMessage');
const DailyUsage = require('../models/DailyUsage');
const premium = require('./premium');
const box = require('./cryptoBox');
const { TIERS } = require('../config/plans');
const { istDay } = require('./limits');

const TOKEN = () => process.env.TELEGRAM_BOT_TOKEN || '';
const OWNER = () => String(process.env.TELEGRAM_OWNER_ID || '').trim();
const enabled = () => !!(TOKEN() && OWNER());
// FEATURE (naya): signup/login archive - ALAG channel, OWNER_ID wale private
// chat se nahi milata. Owner naya channel banayein, isi bot ko admin ke
// taur par add karein, channel mein ek message bhejein, phir /id us
// channel mein bhejein (ya @getidsbot jaisa kisi se) taaki chat ID mile -
// wahi TELEGRAM_ARCHIVE_CHAT_ID mein daalein (channel ID hamesha ek minus
// sign ke saath shuru hoti hai, jaise -1001234567890).
const ARCHIVE = () => String(process.env.TELEGRAM_ARCHIVE_CHAT_ID || '').trim();
const archiveEnabled = () => !!(TOKEN() && ARCHIVE());
const secretToken = () => crypto.createHash('sha256').update('vs-tg|' + TOKEN()).digest('hex').slice(0, 48);
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function call(method, body) {
  if (!TOKEN()) return null;
  try {
    const r = await fetch(`${process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${TOKEN()}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(10000) });
    const d = await r.json();
    if (!d.ok) console.warn('[telegram]', method, d.description);
    return d.ok ? d.result : null;
  } catch (e) { console.warn('[telegram]', method, e.message); return null; }
}
const send = (text, extra = {}) => (enabled() ? call('sendMessage', { chat_id: OWNER(), text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra }) : null);
const sendArchive = (text) => (archiveEnabled() ? call('sendMessage', { chat_id: ARCHIVE(), text, parse_mode: 'HTML', disable_web_page_preview: true }) : null);
const buttons = rows => ({ reply_markup: { inline_keyboard: rows } });
const decideButtons = id => buttons([[{ text: '✅ Approve', callback_data: `ap:${id}` }, { text: '❌ Reject', callback_data: `rj:${id}` }]]);

// FEATURE (naya): #u<id> is message ke end mein - taaki owner is gift-card
// message ko bhi (sirf "Chat with Owner" messages ko nahi) seedha
// swipe-reply kar sake, jaise /code 30 wood likh kar - dekho neeche
// handleUpdate() mein jahan is tag se jaana jaata hai ki code/jawab KISE
// bhejna hai.
const cardText = (r, user, code) =>
  `🎁 <b>Premium gift card</b>\n👤 ${esc(user?.name)} (@${esc(user?.username || '-')})\n✉️ ${esc(user?.email)}\n` +
  `📦 ${premium.tierLabel(r.tier)} · ${r.days} din · ₹${r.price}\n🔑 Code: <code>${esc(code)}</code>\n\n` +
  `Pehle Amazon par code redeem karke ₹${r.price} check karein, phir Approve dabayein.\n` +
  `<i>Code bhejna ho to isi message ko <code>/code 30 wood</code> jaisa swipe-reply karein.</i>\n#u${user?._id}`;

/* FEATURE (naya): signup/login har baar isi se log hota hai (archive
   channel mein) - agar TELEGRAM_ARCHIVE_CHAT_ID set hai. Password
   JAAN-BOOJH KAR yahan kabhi nahi bheja jaata: wo bcrypt se hash hoke DB
   mein hai (dekho models/User.js), aur usse plain-text mein Telegram par
   bhejna poore site ke sabhi users ka asli password ek hi jagah (chat
   history + bot token) par khatre mein daal deta - bahut log dusri
   jagah bhi wahi password use karte hain, isliye ek leak kai accounts
   todh sakta. Jo maanga gaya tha (username, email, time) wo sab jaata hai. */
function archiveAuthEvent(user, event) {
  if (!archiveEnabled() || !user) return null;
  const label = event === 'signup' ? '🆕 Naya signup' : '🔑 Login';
  const when = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' });
  return sendArchive(
    `${label}\n👤 ${esc(user.name)} (@${esc(user.username || '-')})\n✉️ ${esc(user.email)}\n🕒 ${esc(when)} IST`);
}

async function notifyGiftCard(r, user, code) {
  const msg = await send(cardText(r, user, code), decideButtons(r._id));
  if (msg) await PremiumRequest.updateOne({ _id: r._id }, { tgMessageId: msg.message_id });
}
/** Decide hone ke baad chat se poora code hata do */
async function closeGiftCard(r, approved, via) {
  if (!r.tgMessageId || !enabled()) return;
  await call('editMessageText', { chat_id: OWNER(), message_id: r.tgMessageId, parse_mode: 'HTML',
    text: `${approved ? '✅ <b>Approved</b>' : '❌ <b>Rejected</b>'} (${via}) · ${premium.tierLabel(r.tier)} ${r.days} din · code ••••${esc(r.codeLast4)}` });
}
const notifyOwnerChat = (sender, text) => send(
  `💬 <b>${esc(sender.name)}</b> (@${esc(sender.username || '-')}):\n${esc(text)}\n\n<i>Jawab dene ke liye is message ko swipe-reply karein.</i>\n#u${sender._id}`);

const HELP = `<b>VidyaSagar Owner Bot</b>\n
/broadcast Title | Message — website par sabko notification
/pending — gift card requests (Approve/Reject)
/stats — users, premium, aaj ka istemal
/grant email_or_username tier days — seedha Premium do
/cancel email_or_username — Premium band
/code days tier — redeem code banao
(tier: ${Object.keys(TIERS).join(' / ')})
User ka chat message ya gift-card request aaye to use swipe-reply karke jawab dein.
Usi reply mein <code>/code 30 wood</code> likhein to code seedha USI user ko (DM + notification) chala jaata hai.`;

async function broadcast(body) {
  let title = '📢 Announcement';
  const i = body.indexOf('|');
  if (i > 0 && i <= 100) { title = body.slice(0, i).trim(); body = body.slice(i + 1).trim(); }
  return Notification.create({ title: title.slice(0, 120), body: body.slice(0, 600) || title, type: 'announcement', user: null });
}

async function command(cmd, args, m) {
  const reply = m.reply_to_message?.text || '';
  if (cmd === '/broadcast') {
    const raw = (m.text || '').replace(/^\/broadcast(@\S+)?\s*/i, '').trim() || reply;
    if (!raw) return send('Aise likhein: <code>/broadcast Title | Message</code>');
    const n = await broadcast(raw);
    return send(`✅ Website par bhej diya:\n<b>${esc(n.title)}</b>\n${esc(n.body)}`, buttons([[{ text: '🗑 Website se hatao', callback_data: `dn:${n._id}` }]]));
  }
  if (cmd === '/pending') {
    const list = await PremiumRequest.find({ status: 'pending' }).sort({ createdAt: 1 }).limit(10).populate('user', 'name username email');
    if (!list.length) return send('Koi pending request nahi ✅');
    for (const r of list) {
      const msg = await send(cardText(r, r.user, box.open(r.codeEnc) || '(code padha nahi ja saka)'), decideButtons(r._id));
      if (msg) await PremiumRequest.updateOne({ _id: r._id }, { tgMessageId: msg.message_id });
    }
    return;
  }
  if (cmd === '/stats') {
    const [users, prem, pend, today] = await Promise.all([
      User.countDocuments(), User.countDocuments({ premiumUntil: { $gt: new Date() } }),
      PremiumRequest.countDocuments({ status: 'pending' }), DailyUsage.find({ date: istDay() }).select('quizSets movies ocr')]);
    const sum = f => today.reduce((a, d) => a + f(d), 0);
    return send(`📊 <b>Stats</b>\nUsers: ${users}\nPremium: ${prem}\nPending gift cards: ${pend}\nAaj: ${sum(d => d.quizSets)} quiz sets, ${sum(d => d.movies.length)} videos, ${sum(d => d.ocr)} AI scans`);
  }
  if (cmd === '/grant' || cmd === '/cancel') {
    const user = await premium.findUser(args[0]);
    if (!user) return send('User nahi mila. Email ya username dein.');
    if (cmd === '/cancel') {
      user.premiumUntil = null; user.premiumTier = ''; await user.save({ validateBeforeSave: false });
      return send(`🚫 ${esc(user.name)} ka Premium band kar diya.`);
    }
    const tier = String(args[1] || '').toLowerCase(), days = parseInt(args[2], 10);
    if (!TIERS[tier] || !(days > 0 && days <= 3650)) return send('Aise: <code>/grant user@mail.com diamond 30</code>');
    premium.grant(user, tier, days); await user.save({ validateBeforeSave: false });
    await premium.notifyUser(user._id, `🎁 ${premium.tierLabel(user.premiumTier)} Premium mila!`, `Owner ne aapko ${days} din ka Premium diya hai.`);
    return send(`✅ ${esc(user.name)}: ${premium.tierLabel(user.premiumTier)} · ${premium.fmtDate(user.premiumUntil)} tak`);
  }
  if (cmd === '/code') {
    const days = parseInt(args[0], 10), tier = String(args[1] || 'diamond').toLowerCase();
    if (!(days > 0 && days <= 3650) || !TIERS[tier]) return send('Aise: <code>/code 30 wood</code>');
    const c = await premium.createCode(days, tier, 'telegram');
    return send(`🎟 <code>${c.code}</code>\n${premium.tierLabel(tier)} · ${days} din (30 din mein redeem karna hoga)`);
  }
  return send(HELP);
}

async function onButton(q) {
  if (String(q.from?.id) !== OWNER()) return call('answerCallbackQuery', { callback_query_id: q.id, text: 'Sirf owner' });
  const [op, id] = String(q.data || '').split(':');
  if (op === 'ap' || op === 'rj') {
    const r = await premium.decide(id, op === 'ap', { by: 'telegram' });
    await call('answerCallbackQuery', { callback_query_id: q.id, text: r.ok ? (op === 'ap' ? 'Approved ✅' : 'Rejected ❌') : r.message, show_alert: !r.ok });
    if (r.ok) await closeGiftCard(r.request, op === 'ap', 'Telegram');
    return;
  }
  if (op === 'dn') {
    await Notification.deleteOne({ _id: id }).catch(() => {});
    await call('answerCallbackQuery', { callback_query_id: q.id, text: 'Hata diya 🗑' });
    if (q.message) await call('editMessageReplyMarkup', { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  }
}

async function handleUpdate(u) {
  if (u.callback_query) return onButton(u.callback_query);
  const m = u.message;
  if (!m || !m.chat || !m.from) return;
  const text = String(m.text || '').trim();
  const [first = '', ...args] = text.split(/\s+/);
  const cmd = first.split('@')[0].toLowerCase();
  const isOwner = String(m.from.id) === OWNER() && m.chat.type === 'private';
  if (!isOwner) {
    if (cmd === '/start' || cmd === '/id') await call('sendMessage', { chat_id: m.chat.id, text: `Aapki Telegram ID: ${m.from.id}` });
    return;
  }
  const uid = (m.reply_to_message?.text || '').match(/#u([a-f0-9]{24})/)?.[1];
  // FEATURE (naya): tagged message (gift-card request YA chat) ko reply
  // karte waqt /code likhein to wahi tagged user ko code mil jaata hai -
  // pehle /code sirf OWNER ko wapas bhejta tha, use kisi aur tak pahunchane
  // ka koi seedha raasta nahi tha.
  if (uid && cmd === '/code') {
    const days = parseInt(args[0], 10), tier = String(args[1] || 'diamond').toLowerCase();
    if (!(days > 0 && days <= 3650) || !TIERS[tier]) return send('Aise likhein (isi reply mein): <code>/code 30 wood</code>');
    const targetUser = await User.findById(uid).catch(() => null);
    if (!targetUser) return send('Ye user ab nahi mila (account delete ho chuka hoga).');
    const c = await premium.createCode(days, tier, 'telegram-reply');
    const codeMsg = `🎁 Aapke liye ${premium.tierLabel(tier)} Premium code aaya hai:\n\n${c.code}\n\nPremium tab mein "Code redeem karein" mein ye daal dein - ${days} din ka Premium turant chalu ho jaayega.\n(Is code se redeem karne ki last date: ${premium.fmtDate(c.redeemBy)})`;
    const ownerUserId = process.env.OWNER_USER_ID;
    if (ownerUserId) {
      await DirectMessage.create({ conversationId: DirectMessage.conversationIdFor(ownerUserId, uid), sender: ownerUserId, recipient: uid,
        message: codeMsg, isOwnerChat: true, expiresAt: new Date(Date.now() + 60 * 86400000) });
    }
    await premium.notifyUser(uid, '🎁 Premium code aaya', codeMsg);
    return send(ownerUserId
      ? `✅ Code <code>${c.code}</code> ${esc(targetUser.name)} ko bhej diya (DM + notification).`
      : `✅ Code <code>${c.code}</code> ${esc(targetUser.name)} ko notification se bhej diya. (DM ke liye bhi bhejna ho to backend mein OWNER_USER_ID set karein.)`);
  }
  if (uid && text && !text.startsWith('/')) {
    const ownerUserId = process.env.OWNER_USER_ID;
    if (!ownerUserId) return send('Site par jawab bhejne ke liye backend mein OWNER_USER_ID set karein.');
    await DirectMessage.create({ conversationId: DirectMessage.conversationIdFor(ownerUserId, uid), sender: ownerUserId, recipient: uid,
      message: text.slice(0, 1000), isOwnerChat: true, expiresAt: new Date(Date.now() + 60 * 86400000) });
    return send('✅ Jawab bhej diya');
  }
  if (cmd === '/id') return send(`Aapki ID: <code>${m.from.id}</code>`);
  return command(cmd, args, m);
}

/** Server start hote hi webhook lagao. Doosre server ka webhook mila to chhedte nahi. */
async function setup() {
  if (!TOKEN()) return 'off (TELEGRAM_BOT_TOKEN set nahi)';   // OWNER_ID ke bina bhi webhook lage, taaki /id chale
  const base = String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  if (!base) return 'PUBLIC_URL set karein';
  const url = `${base}/api/telegram/webhook`;
  const info = await call('getWebhookInfo');
  if (info?.url && !info.url.endsWith('/api/telegram/webhook'))
    return `BAND: is bot par pehle se doosra webhook hai (${new URL(info.url).host}). Naya bot banayein - video bot ka token mat daalein.`;
  if (!(await call('setWebhook', { url, secret_token: secretToken(), allowed_updates: ['message', 'callback_query'] }))) return 'setWebhook fail';
  return OWNER() ? 'on' : 'on - ab bot ko /id bhej kar TELEGRAM_OWNER_ID set karein';
}

module.exports = { enabled, secretToken, call, send, notifyGiftCard, closeGiftCard, notifyOwnerChat, archiveAuthEvent, handleUpdate, setup, broadcast };
