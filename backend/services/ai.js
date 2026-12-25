/* AI: pehle Gemini (free tier), limit/error par agla model, phir (agar key ho) Groq. */
const { GoogleGenAI } = require('@google/genai');
let _g = null;
const genai = () => _g || (_g = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));
const models = () => [...new Set([process.env.GEMINI_MODEL || 'gemini-3.8-flash', process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite'])];
const TRY_NEXT = /429|RESOURCE_EXHAUSTED|500|INTERNAL|503|UNAVAILABLE|404|NOT_FOUND|overloaded|deadline|empty/i;
const clean = t => String(t || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
const configured = () => !!(process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY);

async function gemini(contents, config) {
  let lastErr;
  for (const model of models()) {
    try {
      const r = await genai().models.generateContent({ model, contents, config });
      const text = clean(r.text);
      if (text) return { text, model };
      lastErr = new Error('empty reply');
    } catch (e) { lastErr = e; if (!TRY_NEXT.test(`${e.status || ''} ${e.message}`)) break; }
  }
  throw lastErr;
}

async function groq(messages, model) {
  const r = await fetch(`${process.env.GROQ_API_BASE || 'https://api.groq.com/openai/v1'}/chat/completions`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, max_completion_tokens: 4096 }), signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error(`groq ${r.status}`);
  const text = clean((await r.json()).choices?.[0]?.message?.content);
  if (!text) throw new Error('groq empty');
  return { text, model };
}

async function withFallback(primary, secondary) {
  if (process.env.GEMINI_API_KEY) {
    try { return await primary(); }
    catch (e) { console.warn('[ai] gemini:', e.message); if (!process.env.GROQ_API_KEY) throw e; }
  }
  return secondary();
}

/** history = Gemini format [{role:'user'|'model', parts:[{text}]}] */
const chat = (history, system) => withFallback(
  () => gemini(history, { maxOutputTokens: 4096, systemInstruction: system }),
  () => groq([{ role: 'system', content: system }, ...history.map(h => ({ role: h.role === 'model' ? 'assistant' : 'user', content: h.parts.map(p => p.text || '').join('') }))],
    process.env.GROQ_MODEL || 'openai/gpt-oss-120b'));

/** photo -> text */
const ocr = ({ mime, data }, prompt) => withFallback(
  () => gemini([{ role: 'user', parts: [{ inlineData: { mimeType: mime, data } }, { text: prompt }] }], { maxOutputTokens: 8192 }),
  () => groq([{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:${mime};base64,${data}` } }] }],
    process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b'));

module.exports = { chat, ocr, configured };
