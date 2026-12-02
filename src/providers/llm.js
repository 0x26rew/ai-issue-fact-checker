const config = require('../config');

function configured() { return Boolean(config.llmBaseUrl && config.llmApiKey && config.llmModel); }

function parseJsonContent(content) {
  const text = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(text); } catch {}
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
  throw new Error('模型回覆不是有效 JSON，請稍後重試。');
}

async function complete(systemPrompt, userContent) {
  if (!configured()) return null;
  const request = {
    method: 'POST', headers: { authorization: `Bearer ${config.llmApiKey}`, 'content-type': 'application/json' },
    // Some OpenRouter free endpoints, including Nemotron 3 Ultra, do not
    // implement response_format. The independent role prompts request JSON;
    // parse and validate the returned JSON here instead of requiring the API flag.
    body: JSON.stringify({ model: config.llmModel, temperature: 0.2, messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userContent }] }),
    signal: AbortSignal.timeout(120000),
  };
  let response;
  let retries = 0;
  for (; retries <= 2; retries++) {
    response = await fetch(`${config.llmBaseUrl}/chat/completions`, request);
    if (response.status !== 503 || retries === 2) break;
    const retryAfter = response.headers.get('retry-after');
    if (response.body) await response.body.cancel().catch(() => {});
    const retrySeconds = retryAfter ? Number(retryAfter) : NaN;
    const retryDate = retryAfter && Number.isNaN(retrySeconds) ? Date.parse(retryAfter) : NaN;
    const delay = Number.isFinite(retrySeconds) ? Math.min(10000, Math.max(1000, retrySeconds * 1000))
      : Number.isFinite(retryDate) ? Math.min(10000, Math.max(1000, retryDate - Date.now()))
        : (retries + 1) * 2000;
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    const message = detail.error?.message || detail.message || '';
    const retryNote = response.status === 503 && retries > 0 ? `（已自動重試 ${retries} 次）` : '';
    throw new Error(`模型服務回應 ${response.status}${message ? `：${message}` : ''}${retryNote}`);
  }
  const data = await response.json();
  const message = data.choices?.[0]?.message;
  return { parsed: parseJsonContent(message?.content), analysis: message.content, model: data.model || config.llmModel };
}

module.exports = { configured, complete };
