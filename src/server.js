const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('./config');
const { research } = require('./agents/run');
const { configured } = require('./providers/llm');

const publicDir = path.resolve(__dirname, '../public');
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
async function saveReport(report) {
  await fs.mkdir(config.dataDir, { recursive: true });
  await fs.writeFile(path.join(config.dataDir, `${report.id}.json`), JSON.stringify(report, null, 2), { mode: 0o600 });
}
function send(res, status, data) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); }
async function readSubmission(req) {
  let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 25000) throw Object.assign(new Error('輸入內容過長。'), { status: 413 }); }
  const body = JSON.parse(raw);
  const inputMode = body.mode === 'positions' ? 'positions' : 'question';
  const claim = String(body.claim || '').trim();
  const affirmativeOpinion = String(body.affirmative_opinion || '').trim();
  const negativeOpinion = String(body.negative_opinion || '').trim();
  if (inputMode === 'question' && claim.length < 8) throw Object.assign(new Error('請輸入至少 8 個字元的政策問題。'), { status: 400 });
  if (inputMode === 'positions' && (affirmativeOpinion.length < 8 || negativeOpinion.length < 8)) throw Object.assign(new Error('請分別提供正方與反方意見（各至少 8 個字元）。'), { status: 400 });
  return { inputMode, claim: claim || '依正反方提交意見整理辯題', affirmativeOpinion, negativeOpinion };
}
function streamEvent(res, event) { res.write(`data: ${JSON.stringify(event)}\n\n`); }
const activeRuns = new Set();
async function executeStream(checkpoint, res) {
  activeRuns.add(checkpoint.id);
  try {
    const replay = (stage, message, summary, content) => streamEvent(res, { type: 'progress', stage, status: 'done', message, summary, content });
    if (checkpoint.refinement) replay('refine', '裁判已整理問題。', checkpoint.refinement.refined_question, checkpoint.refinement);
    if (checkpoint.search) replay('search', `搜尋完成：正方 ${checkpoint.search.affirmative?.length ?? checkpoint.search.results.length} 筆、反方 ${checkpoint.search.negative?.length ?? checkpoint.search.results.length} 筆。`, '', { affirmative: checkpoint.search.affirmative || checkpoint.search.results, negative: checkpoint.search.negative || checkpoint.search.results, results: checkpoint.search.results });
    for (const round of (checkpoint.rounds || []).slice(-1)) {
      if (round.search) replay(`round${round.number}_search`, `第 ${round.number} 輪補充搜尋已完成。`, '', round.search);
      for (const role of ['affirmative', 'negative', 'judge']) if (round[role]) replay(`round${round.number}_${role}`, `第 ${round.number} 輪：${role === 'affirmative' ? '正方' : role === 'negative' ? '反方' : '裁判'}已完成。`, round[role].parsed?.summary, round[role].parsed);
    }
    streamEvent(res, { type: 'progress', stage: 'checkpoint', status: 'active', checkpointId: checkpoint.id, message: checkpoint.rounds?.length ? `已載入檢查點，從第 ${checkpoint.rounds.length} 輪未完成處繼續。` : '已載入檢查點，從未完成步驟繼續。' });
    const result = await research(checkpoint, event => streamEvent(res, { type: 'progress', ...event }), saveReport);
    const report = { ...checkpoint, ...result, status: 'completed', mode: configured() && result.search.available ? 'live' : 'demo', completedAt: new Date().toISOString() };
    await saveReport(report);
    streamEvent(res, { type: 'complete', report });
  } catch (error) {
    streamEvent(res, { type: 'error', error: error.message || '討論暫停。', checkpointId: checkpoint.id, canResume: true });
  } finally { activeRuns.delete(checkpoint.id); res.end(); }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/status') return send(res, 200, { llm: configured(), search: Boolean(config.searchApiKey), mode: configured() && config.searchApiKey ? 'live' : 'demo' });
    if (req.method === 'POST' && (url.pathname === '/api/check/stream' || /^\/api\/check\/[0-9a-f-]{36}\/resume\/stream$/i.test(url.pathname))) {
      let submission;
      const resumeMatch = url.pathname.match(/^\/api\/check\/([0-9a-f-]{36})\/resume\/stream$/i);
      let checkpoint;
      if (resumeMatch) {
        const id = resumeMatch[1];
        try { checkpoint = JSON.parse(await fs.readFile(path.join(config.dataDir, `${id}.json`), 'utf8')); }
        catch { return send(res, 404, { error: '找不到可繼續的檢查點。' }); }
        if (checkpoint.status === 'completed') return send(res, 409, { error: '這場討論已完成。' });
        if (activeRuns.has(id)) return send(res, 409, { error: '這場討論目前仍在執行。' });
      } else {
        try { submission = await readSubmission(req); } catch (error) { return send(res, error.status || 400, { error: error.message }); }
        checkpoint = { id: crypto.randomUUID(), ...submission, createdAt: new Date().toISOString(), status: 'running', rounds: [] };
        await saveReport(checkpoint);
      }
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.flushHeaders?.();
      await executeStream(checkpoint, res);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/check') {
      const submission = await readSubmission(req);
      const checkpoint = { id: crypto.randomUUID(), ...submission, createdAt: new Date().toISOString(), status: 'running', rounds: [] };
      await saveReport(checkpoint);
      const result = await research(checkpoint, () => {}, saveReport);
      const report = { ...checkpoint, ...result, status: 'completed', mode: configured() && result.search.available ? 'live' : 'demo', completedAt: new Date().toISOString() };
      await saveReport(report); return send(res, 200, report);
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/report/')) {
      const id = url.pathname.slice('/api/report/'.length);
      if (!/^[0-9a-f-]{36}$/i.test(id)) return send(res, 400, { error: '報告識別碼格式錯誤。' });
      try { return send(res, 200, JSON.parse(await fs.readFile(path.join(config.dataDir, `${id}.json`), 'utf8'))); }
      catch { return send(res, 404, { error: '找不到此報告。' }); }
    }
    if (req.method === 'GET') {
      const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
      const target = path.resolve(publicDir, relative);
      if (!target.startsWith(publicDir + path.sep)) return send(res, 403, { error: '禁止存取。' });
      try { const data = await fs.readFile(target); res.writeHead(200, { 'content-type': mime[path.extname(target)] || 'application/octet-stream' }); return res.end(data); }
      catch { return send(res, 404, { error: '找不到檔案。' }); }
    }
    send(res, 404, { error: '找不到路徑。' });
  } catch (error) { console.error(error); send(res, 500, { error: error.message || '伺服器發生錯誤。' }); }
});

server.listen(config.port, '127.0.0.1', () => console.log(`AI Political Fact Checker running at http://localhost:${config.port}`));
