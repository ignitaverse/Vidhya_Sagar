/* ═══════════════════════════════════════════════════════════════
   OWNER: Premium ke daam, din aur free-limits SIRF yahin badlein.
   (Badalne ke baad backend ko dobara deploy karein.)
═══════════════════════════════════════════════════════════════ */
const TIERS = {
  wood:    { id: 'wood',    name: 'Wood',    emoji: '🪵', rank: 1 },
  diamond: { id: 'diamond', name: 'Diamond', emoji: '💎', rank: 2 },
  elite:   { id: 'elite',   name: 'Elite',   emoji: '👑', rank: 3 },
};

const PLANS = [
  { id: 'wood-7',      tier: 'wood',    days: 7,   price: 29,  label: 'Wood Mini' },
  { id: 'wood-30',     tier: 'wood',    days: 30,  price: 79,  label: 'Wood' },
  { id: 'diamond-90',  tier: 'diamond', days: 90,  price: 199, label: 'Diamond', popular: true },
  { id: 'elite-365',   tier: 'elite',   days: 365, price: 599, label: 'Elite' },
];

/* Roz ki limit (din India time se badalta hai). Premium = unlimited.
   "1 quiz" = QUIZ_SET_SIZE sawaalon ka ek set. */
const LIMITS = {
  guest: { quiz: 10, movie: 1 },
  free:  { quiz: 30, movie: 3 },   // login karte hi 3 guna
};
const QUIZ_SET_SIZE = 10;

/* Writer ka AI photo-se-text (roz). Gemini free quota sabka saajha hai, isliye limit zaroori. */
const AI_OCR_PER_DAY = { free: 15, wood: 40, diamond: 80, elite: 200 };

module.exports = { TIERS, PLANS, LIMITS, QUIZ_SET_SIZE, AI_OCR_PER_DAY };
