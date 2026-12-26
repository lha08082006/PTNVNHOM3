// lib/gemini.js - Gọi Gemini API (Google) cho BetaBot, nói cùng "ngôn ngữ" với lib/routes/agent.js
// Lịch sử trò chuyện luôn giữ theo khuôn khối của Claude (text, tool_use, tool_result); file này đổi sang khuôn Gemini lúc gửi
// và đổi ngược lúc nhận, nên trang của khách không cần biết đang dùng mô hình nào.
// Khối nhận từ Gemini có thêm: gid (mã lệnh do Gemini cấp, phải trả lại đúng) và sig { m: mô hình, v: chữ ký suy nghĩ }.
// Gemini 3 trả lỗi 400 nếu lệnh đầu tiên của mỗi bước trong lượt hiện tại thiếu chữ ký suy nghĩ.
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const SKIP_SIG = 'skip_thought_signature_validator';   // giá trị Google cho phép khi lệnh cũ do mô hình khác sinh ra
const CUT = { MAX_TOKENS: 'max_tokens', STOP: 'end_turn' };
const REFUSED = ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'LANGUAGE'];

const asObject = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : { result: v }; } catch (e) { return { result: String(text) }; } };

function toContents(messages, model) {
  const out = [], calls = {};
  for (const m of messages) {
    if (m.role === 'assistant') {
      let first = true;
      const parts = m.content.map(b => {
        const own = b.sig && b.sig.m === model;
        if (b.type === 'text') return { text: b.text, ...(own ? { thoughtSignature: b.sig.v } : {}) };
        if (b.type !== 'tool_use') return null;
        calls[b.id] = b;
        const p = { functionCall: { name: b.name, args: b.input || {}, ...(b.gid ? { id: b.id } : {}) }, ...(own ? { thoughtSignature: b.sig.v } : first ? { thoughtSignature: SKIP_SIG } : {}) };
        first = false;
        return p;
      }).filter(Boolean);
      if (parts.length) out.push({ role: 'model', parts });
      continue;
    }
    const done = m.content.filter(b => b.type === 'tool_result' && calls[b.tool_use_id]), text = m.content.filter(b => b.type === 'text');
    if (done.length) out.push({ role: 'user', parts: done.map(b => { const c = calls[b.tool_use_id]; return { functionResponse: { name: c.name, response: asObject(b.content), ...(c.gid ? { id: c.id } : {}) } }; }) });
    if (text.length) out.push({ role: 'user', parts: text.map(b => ({ text: b.text })) });
  }
  return out;
}

function fromReply(j, model) {
  const c = (j.candidates || [])[0];
  if (!c) return { stop_reason: 'refusal', content: [] };   // câu hỏi bị chặn ngay từ đầu (promptFeedback)
  const content = [];
  for (const p of (c.content && c.content.parts) || []) {
    if (p.thought) continue;
    const sig = p.thoughtSignature ? { sig: { m: model, v: p.thoughtSignature } } : {};
    if (p.functionCall) content.push({ type: 'tool_use', id: p.functionCall.id || 'g' + Date.now().toString(36) + '_' + content.length, name: p.functionCall.name, input: p.functionCall.args || {}, ...(p.functionCall.id ? { gid: true } : {}), ...sig });
    else if (p.text) content.push({ type: 'text', text: p.text, ...sig });
  }
  const why = c.finishReason || 'STOP';
  let stop = CUT[why] || (REFUSED.includes(why) ? 'refusal' : 'schema_enforcement_failed');
  if (stop === 'end_turn') stop = !content.length ? 'schema_enforcement_failed' : content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  return { stop_reason: stop, content };
}

async function once(p, model, body, timeout) {
  const r = await fetch((p.baseURL || BASE) + encodeURIComponent(model) + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': p.key }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j.error && (j.error.status + ': ' + j.error.message)) || 'Gemini lỗi'), { name: 'GeminiError', status: r.status });
  return j;
}

// p: { key, model, spare, effort }. Mô hình chính hết lượt hoặc quá tải thì thử mô hình dự phòng một lần (mỗi mô hình có hạn mức riêng).
async function ask(p, messages, { system, tools }) {
  const models = [p.model, p.spare].filter((m, i, l) => m && l.indexOf(m) === i);
  for (let i = 0; i < models.length; i++) {
    const body = {
      systemInstruction: { parts: [{ text: system }] }, contents: toContents(messages, models[i]),
      tools: [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })) }],
      generationConfig: { maxOutputTokens: 6000, thinkingConfig: { thinkingLevel: String(p.effort || 'low').toUpperCase() } }
    };
    try { return fromReply(await once(p, models[i], body, 25e3), models[i]); } catch (e) {
      const busy = !e.status || e.status === 429 || e.status >= 500 || e.status === 404;
      if (!busy || i === models.length - 1) throw e;
    }
  }
}
module.exports = { ask, toContents, fromReply };
