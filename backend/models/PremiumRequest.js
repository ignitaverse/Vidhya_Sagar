const mongoose = require('mongoose');
/* Amazon gift card se Premium ki request. Code AES se band (encrypted) rehta hai aur
   owner ke Approve/Reject karte hi mita diya jaata hai (sirf aakhri 4 akshar bachte hain). */
const schema = new mongoose.Schema({
  user:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  planId:    { type: String, required: true },
  tier:      { type: String, required: true },
  days:      { type: Number, required: true },
  price:     { type: Number, required: true },
  codeEnc:   { type: String, default: '' },
  codeLast4: { type: String, default: '' },
  codeHash:  { type: String, required: true },
  status:    { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  reason:    { type: String, default: '', maxlength: 200 },
  decidedAt: { type: Date, default: null },
  decidedBy: { type: String, default: '' },
  tgMessageId: { type: Number, default: null },
}, { timestamps: true });
schema.index({ codeHash: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
module.exports = mongoose.model('PremiumRequest', schema);
