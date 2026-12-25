const mongoose = require('mongoose');
/* Ek din ka istemal - key "u:<userId>" ya "g:<device-id>". 3 din baad apne aap delete. */
const schema = new mongoose.Schema({
  key:      { type: String, required: true },
  date:     { type: String, required: true },          // IST YYYY-MM-DD
  quizSets: { type: Number, default: 0 },
  movies:   { type: [String], default: [] },           // title ke hash (wahi video dobara = dobara nahi ginta)
  ocr:      { type: Number, default: 0 },
  createdAt:{ type: Date, default: Date.now, expires: 3 * 86400 },
});
schema.index({ key: 1, date: 1 }, { unique: true });
module.exports = mongoose.model('DailyUsage', schema);
