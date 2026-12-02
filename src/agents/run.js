const prompts = require('../prompts');
const { searchWeb, SCHOLARLY_DOMAINS } = require('../providers/search');
const { complete } = require('../providers/llm');
const MIN_ROUNDS_BEFORE_STOP = 3;

function ensureNextRoundTasks(judge, debatePhase = 'evidence') {
  judge.next_round_tasks = Array.isArray(judge.next_round_tasks) ? judge.next_round_tasks.filter(task => task && typeof task === 'object' && !Array.isArray(task)) : [];
  if (judge.decision !== 'continue' || judge.next_round_tasks.length) return;
  const focus = judge.next_round_focus?.[0] || judge.crux || '目前最重要的未解主張';
  const phaseTarget = debatePhase === 'values' ? '價值排序、成本分配或替代方案' : '事實、因果推論或證據缺口';
  judge.next_round_tasks = [{ target_claim: focus, why_important: '此問題可能改變雙方論證比較與最終裁決。', affirmative_task: `直接回應「${focus}」，提出支持方最強理由並補上可核實依據。`, negative_task: `直接回應「${focus}」，檢驗支持方理由並提出反證或限制條件。`, required_evidence: `針對${phaseTarget}提供原始、官方或方法透明的資料。`, completion_criterion: '雙方都直接回應此主張；裁判能比較其依據、來源品質及對結論的影響。' }];
}

function applyStopPolicy(roundNumber, judge, hasModel, debatePhase = 'evidence') {
  judge.next_round_focus = Array.isArray(judge.next_round_focus) ? judge.next_round_focus.filter(Boolean) : [];
  judge.next_round_tasks = Array.isArray(judge.next_round_tasks) ? judge.next_round_tasks.filter(task => task && typeof task === 'object' && !Array.isArray(task)) : [];
  judge.next_phase = judge.next_phase === 'values' ? 'values' : 'evidence';
  judge.value_question = String(judge.value_question || '');
  if (roundNumber < MIN_ROUNDS_BEFORE_STOP) judge.next_phase = 'evidence';
  if (!hasModel) {
    judge.decision = 'stop';
    judge.next_round_focus = [];
    judge.next_round_tasks = [];
    return;
  }
  if (debatePhase === 'evidence' && judge.next_phase === 'values' && judge.decision !== 'continue') {
    judge.decision = 'continue';
    const valueFocus = `進入價值攻防：${judge.value_question || '比較雙方對政策優先價值、成本分配與替代方案的理由，並以資料佐證經驗前提。'}`;
    if (!judge.next_round_focus.includes(valueFocus)) judge.next_round_focus.unshift(valueFocus);
  }
  const advantageConfirmed = judge.advantage_confirmed === true && ['affirmative', 'negative'].includes(judge.advantage_status);
  if (roundNumber < MIN_ROUNDS_BEFORE_STOP && judge.decision === 'stop' && advantageConfirmed) { judge.next_round_tasks = []; return; }
  if (roundNumber < MIN_ROUNDS_BEFORE_STOP) {
    judge.decision = 'continue';
    const mandatoryFocus = roundNumber === 1
      ? '正方須直接回應反方首輪的核心論點；反方須直接回應正方首輪的核心論點，雙方都要指出推論依據與尚缺證據。'
      : '進入第三輪前，雙方須再檢驗首兩輪最重要的未解事實、因果推論或成本分配，並用新增證據檢驗哪方論據更站得住腳。';
    if (!judge.next_round_focus.includes(mandatoryFocus)) judge.next_round_focus.unshift(mandatoryFocus);
    ensureNextRoundTasks(judge, debatePhase);
    const note = `至少完成三輪攻防，目前第 ${roundNumber} 輪後先繼續交鋒，再判斷哪方較有說服力。`;
    if (!String(judge.summary || '').includes(note)) judge.summary = [judge.summary, note].filter(Boolean).join(' ');
    return;
  }
  if (judge.decision === 'continue' && !judge.next_round_focus.length) {
    judge.next_round_focus = [judge.crux ? `雙方針對核心癥結「${judge.crux}」補充可核實依據並直接回應對方推論。` : '雙方針對目前最重要的未解主張補充依據並直接回應對方。'];
  }
  if (judge.decision === 'continue') { ensureNextRoundTasks(judge, debatePhase); return; }
  const debateExhausted = judge.debate_exhausted === true;
  if (advantageConfirmed || debateExhausted) { judge.next_round_tasks = []; return; }
  judge.decision = 'continue';
  if (!judge.next_round_focus.length) {
    judge.next_round_focus = ['目前尚未確認哪一方的論證較有力。雙方請直接檢驗對手最強證據與推論，補足可查證資料，讓裁判比較優勢。'];
  }
  const note = '目前尚未確認一方佔優，且仍有可檢驗的論點，繼續攻防。';
  if (!String(judge.summary || '').includes(note)) judge.summary = [judge.summary, note].filter(Boolean).join(' ');
  ensureNextRoundTasks(judge, debatePhase);
}

function demo(role, claim, sources) {
  const summary = sources.length
    ? `已取得 ${sources.length} 筆搜尋結果。尚未設定模型，因此本次不會自動判斷主張真偽；請於完整報告檢視來源並設定模型後重跑。`
    : '目前是離線示範模式：沒有設定網路搜尋或模型服務，因此不對此主張作事實結論。';
  return { parsed: { role, summary, claims: [], limitations: ['未設定模型，未產生事實判定。', ...(sources.length ? [] : ['未設定搜尋服務，沒有外部證據。'])] }, analysis: summary };
}

async function runAgent(role, question, searchData, context = {}) {
  const prompt = prompts[role];
  const results = role === 'affirmative' ? (searchData.affirmative || searchData.results) : role === 'negative' ? (searchData.negative || searchData.results) : searchData.results;
  const data = JSON.stringify({ question, search_results: results, ...context }, null, 2);
  const result = await complete(prompt, data);
  const fallback = demo(role, question, results);
  return { parsed: result?.parsed || fallback.parsed, analysis: result?.parsed ? JSON.stringify(result.parsed, null, 2) : fallback.analysis, model: result?.model || 'demo' };
}

function mergeUnique(groups = []) {
  return [...new Map(groups.flat().filter(item => item?.url).map(item => [item.url, item])).values()];
}

function searchForRound(checkpoint, roundNumber) {
  const rounds = (checkpoint.rounds || []).slice(0, roundNumber).filter(round => round.search);
  const affirmative = mergeUnique([checkpoint.search?.affirmative || checkpoint.search?.results || [], ...rounds.map(round => round.search.affirmative || [])]);
  const negative = mergeUnique([checkpoint.search?.negative || checkpoint.search?.results || [], ...rounds.map(round => round.search.negative || [])]);
  const academic = {
    affirmative: mergeUnique([checkpoint.search?.academic?.affirmative || [], ...rounds.map(round => round.search.academic?.affirmative || [])]),
    negative: mergeUnique([checkpoint.search?.academic?.negative || [], ...rounds.map(round => round.search.academic?.negative || [])]),
  };
  return { available: Boolean(checkpoint.search?.available || rounds.some(round => round.search.available)), affirmative, negative, academic, results: mergeUnique([affirmative, negative]), rounds: rounds.map(round => ({ number: round.number, affirmative: round.search.affirmative || [], negative: round.search.negative || [], academic: round.search.academic || { affirmative: [], negative: [] }, results: round.search.results || [] })) };
}

function followupQuery(side, question, previousRound, englishQuestion, debatePhase = 'evidence') {
  const own = previousRound?.[side]?.parsed || {};
  const otherSide = side === 'affirmative' ? 'negative' : 'affirmative';
  const opposing = previousRound?.[otherSide]?.parsed || {};
  const name = side === 'affirmative' ? '正方' : '反方';
  const opposingName = side === 'affirmative' ? '反方' : '正方';
  const ownClaims = (Array.isArray(own.claims) ? own.claims : []).map(item => item.text).filter(Boolean).slice(0, 3).join('；');
  const opposingClaims = (Array.isArray(opposing.claims) ? opposing.claims : []).map(item => item.text).filter(Boolean).slice(0, 3).join('；');
  const attacks = (Array.isArray(opposing.responses) ? opposing.responses : []).map(item => `${item.to || ''} ${item.response || ''}`).filter(Boolean).slice(0, 2).join('；');
  const judgment = previousRound?.judge?.parsed || {};
  const judgeFocus = Array.isArray(judgment.next_round_focus) ? judgment.next_round_focus.join('；') : '';
  const taskFocus = (Array.isArray(judgment.next_round_tasks) ? judgment.next_round_tasks : []).map(task => `${task.target_claim || ''} ${side === 'affirmative' ? task.affirmative_task || '' : task.negative_task || ''} ${task.required_evidence || ''} ${task.completion_criterion || ''}`).filter(Boolean).join('；');
  const valueQuestion = previousRound?.judge?.parsed?.value_question || '';
  const phaseTerms = debatePhase === 'values' ? '價值排序 規範依據 公平 正義 分配影響 成本效益 受益與風險承擔 替代方案 policy values normative justification equity justice distributional impact cost benefit' : '官方統計 直接研究 因果效果 政策成效 風險 成本 evidence empirical research causal effects policy evaluation';
  return `${question} ${phaseTerms} ${debatePhase === 'values' ? valueQuestion : ''}。${name}依裁判指定的待解問題補充新資料：${judgeFocus} ${taskFocus}。同時針對${opposingName}上一輪提出的主張與質疑搜尋資料：${opposing.summary || ''} ${opposingClaims} ${attacks}。英文研究檢索主題：${englishQuestion}。`;
}

function academicQuery(side, englishQuestion, previousRound = null, debatePhase = 'evidence') {
  const pro = side === 'affirmative';
  const roleFocus = pro ? 'benefits effectiveness positive outcomes' : 'risks harms costs null effects unintended consequences';
  const previousClaims = previousRound?.[side]?.parsed?.claims;
  const claims = Array.isArray(previousClaims) ? previousClaims.map(item => item.text).filter(Boolean).slice(0, 2).join('; ') : '';
  const judgment = previousRound?.judge?.parsed || {};
  const valueQuestion = judgment.value_question || '';
  const taskFocus = (Array.isArray(judgment.next_round_tasks) ? judgment.next_round_tasks : []).map(task => `${task.target_claim || ''} ${side === 'affirmative' ? task.affirmative_task || '' : task.negative_task || ''} ${task.required_evidence || ''}`).filter(Boolean).join('; ');
  const phaseTerms = debatePhase === 'values' ? 'distributional impacts equity justice cost benefit public values policy preferences risk perception' : 'empirical policy effects causal inference benefits risks';
  return `${englishQuestion} ${roleFocus} ${phaseTerms} ${debatePhase === 'values' ? valueQuestion : ''} ${taskFocus} peer-reviewed original empirical research study systematic review meta-analysis policy evaluation causal effect ${claims}`;
}

async function research(checkpoint, onProgress = () => {}, persist = async () => {}) {
  const question = checkpoint.claim;
  checkpoint.status = 'running'; checkpoint.error = null;
  const save = async () => { checkpoint.updatedAt = new Date().toISOString(); await persist(checkpoint); };
  const progress = (event) => onProgress(event);
  try {
    if (!checkpoint.refinement || !checkpoint.refinement.english_search_query) {
      progress({ stage: 'refine', status: 'active', message: '裁判正在整理問題並準備英文研究搜尋式。' });
      const result = await complete(prompts.refine, JSON.stringify({ original_question: question, input_mode: checkpoint.inputMode || 'question', affirmative_opening: checkpoint.affirmativeOpinion || '', negative_opening: checkpoint.negativeOpinion || '' }));
      checkpoint.refinement = {
        refined_question: question, scope: '沿用原問題範圍', assumptions: ['未執行模型改寫。'], reason: '保留原始輸入。',
        ...(checkpoint.refinement || {}), ...(result?.parsed || {}),
      };
      checkpoint.refinement.refined_question = String(checkpoint.refinement.refined_question || question).trim() || question;
      checkpoint.refinement.english_search_query = String(checkpoint.refinement.english_search_query || '').trim();
      await save(); progress({ stage: 'refine', status: 'done', message: '裁判已整理問題與英文搜尋式。', summary: checkpoint.refinement.refined_question, content: checkpoint.refinement });
    }
    const researchQuestion = checkpoint.refinement.refined_question;
    const englishResearchQuestion = checkpoint.refinement.english_search_query || researchQuestion;
    if (checkpoint.search && !checkpoint.search.affirmative) {
      // Upgrade checkpoints created before the two-sided source split.
      checkpoint.search.affirmative = checkpoint.search.results || [];
      checkpoint.search.negative = checkpoint.search.results || [];
      await save();
    }
    if (!checkpoint.search) {
      progress({ stage: 'search', status: 'active', message: '正反方搜尋官方資料，並另外搜尋英文學術研究。' });
      const [pro, con, proStudies, conStudies] = await Promise.all([
        searchWeb(`${researchQuestion} ${checkpoint.affirmativeOpinion || ''} 支持理由 政策效益 法規 政府統計 預算 審計 官方原始資料`, 5),
        searchWeb(`${researchQuestion} ${checkpoint.negativeOpinion || ''} 反對理由 風險 成本 替代方案 法規 政府統計 預算 審計 官方原始資料`, 5),
        searchWeb(academicQuery('affirmative', englishResearchQuestion), 4, { searchDepth: 'basic', includeDomains: SCHOLARLY_DOMAINS, track: 'academic' }),
        searchWeb(academicQuery('negative', englishResearchQuestion), 4, { searchDepth: 'basic', includeDomains: SCHOLARLY_DOMAINS, track: 'academic' }),
      ]);
      const affirmative = mergeUnique([pro.results, proStudies.results]);
      const negative = mergeUnique([con.results, conStudies.results]);
      const all = [...affirmative, ...negative];
      checkpoint.search = { available: pro.available || con.available || proStudies.available || conStudies.available, affirmative, negative, academic: { affirmative: proStudies.results, negative: conStudies.results }, results: mergeUnique([all]) };
      await save(); progress({ stage: 'search', status: 'done', message: `雙方蒐證完成：正方 ${affirmative.length} 筆、反方 ${negative.length} 筆（各含專門學術搜尋）。`, content: { affirmative, negative, results: checkpoint.search.results } });
    }
    if (checkpoint.search && !checkpoint.search.academic) {
      progress({ stage: 'search', status: 'active', message: '正在補查英文原始研究與系統性回顧。' });
      const [proStudies, conStudies] = await Promise.all([
        searchWeb(academicQuery('affirmative', englishResearchQuestion), 4, { searchDepth: 'basic', includeDomains: SCHOLARLY_DOMAINS, track: 'academic' }),
        searchWeb(academicQuery('negative', englishResearchQuestion), 4, { searchDepth: 'basic', includeDomains: SCHOLARLY_DOMAINS, track: 'academic' }),
      ]);
      checkpoint.search.academic = { affirmative: proStudies.results, negative: conStudies.results };
      checkpoint.search.affirmative = mergeUnique([checkpoint.search.affirmative || checkpoint.search.results || [], proStudies.results]);
      checkpoint.search.negative = mergeUnique([checkpoint.search.negative || checkpoint.search.results || [], conStudies.results]);
      checkpoint.search.results = mergeUnique([checkpoint.search.affirmative, checkpoint.search.negative]);
      checkpoint.search.available = Boolean(checkpoint.search.available || proStudies.available || conStudies.available);
      await save(); progress({ stage: 'search', status: 'done', message: `已補入英文研究搜尋：正方 ${proStudies.results.length} 筆、反方 ${conStudies.results.length} 筆。`, content: checkpoint.search });
    }
    if (!checkpoint.rounds) checkpoint.rounds = [];
    for (let roundNumber = 1; !checkpoint.completed; roundNumber++) {
      if (checkpoint.completed) break;
      const round = checkpoint.rounds[roundNumber - 1] ||= { number: roundNumber };
      const previousRound = roundNumber > 1 ? checkpoint.rounds[roundNumber - 2] : null;
      const debatePhase = previousRound?.judge?.parsed?.next_phase === 'values' ? 'values' : 'evidence';
      const valueQuestion = previousRound?.judge?.parsed?.value_question || '';
      if (roundNumber > 1 && (!round.search || !round.search.academic)) {
        progress({ stage: `round${roundNumber}_search`, status: 'active', message: `第 ${roundNumber} 輪・正反雙方分別搜尋新資料。` });
        const [pro, con, proStudies, conStudies] = await Promise.all([
          searchWeb(followupQuery('affirmative', researchQuestion, previousRound, englishResearchQuestion, debatePhase), 3),
          searchWeb(followupQuery('negative', researchQuestion, previousRound, englishResearchQuestion, debatePhase), 3),
          searchWeb(academicQuery('affirmative', englishResearchQuestion, previousRound, debatePhase), 4, { searchDepth: 'basic', includeDomains: SCHOLARLY_DOMAINS, track: 'academic' }),
          searchWeb(academicQuery('negative', englishResearchQuestion, previousRound, debatePhase), 4, { searchDepth: 'basic', includeDomains: SCHOLARLY_DOMAINS, track: 'academic' }),
        ]);
        const affirmative = mergeUnique([pro.results, proStudies.results]);
        const negative = mergeUnique([con.results, conStudies.results]);
        const previousSearch = round.search || {};
        round.search = {
          available: previousSearch.available || pro.available || con.available || proStudies.available || conStudies.available,
          affirmative: mergeUnique([previousSearch.affirmative || [], affirmative]),
          negative: mergeUnique([previousSearch.negative || [], negative]),
          academic: { affirmative: mergeUnique([previousSearch.academic?.affirmative || [], proStudies.results]), negative: mergeUnique([previousSearch.academic?.negative || [], conStudies.results]) },
        };
        round.search.results = mergeUnique([round.search.affirmative, round.search.negative]);
        checkpoint.search.rounds = (checkpoint.rounds || []).filter(item => item.search).map(item => ({ number: item.number, affirmative: item.search.affirmative, negative: item.search.negative, results: item.search.results }));
        await save();
        progress({ stage: `round${roundNumber}_search`, status: 'done', message: `第 ${roundNumber} 輪補充搜尋完成：正方 ${affirmative.length} 筆、反方 ${negative.length} 筆（含英文研究）。`, content: round.search });
      }
      const roundSearch = searchForRound(checkpoint, roundNumber);
      const openingContext = role => ({
        opening_position: role === 'affirmative' ? checkpoint.affirmativeOpinion || '' : checkpoint.negativeOpinion || '',
        opposing_opening: role === 'affirmative' ? checkpoint.negativeOpinion || '' : checkpoint.affirmativeOpinion || '',
        input_mode: checkpoint.inputMode || 'question',
        previous_judgment: previousRound?.judge?.parsed || null,
        debate_phase: debatePhase,
        value_question: valueQuestion,
      });
      if (!round.affirmative) {
        const phase = roundNumber === 1 ? '開篇陳詞' : '攻防回應';
        const phaseLabel = debatePhase === 'values' ? '價值攻防' : '事實與推論攻防';
        progress({ stage: `round${roundNumber}_affirmative`, status: 'active', message: `第 ${roundNumber} 輪・${phaseLabel}・${phase}：正方發言中。` });
        round.affirmative = await runAgent('affirmative', researchQuestion, roundSearch, { ...openingContext('affirmative'), round: roundNumber, previous_round: previousRound || null, new_search_results: round.search?.affirmative || [] });
        await save(); progress({ stage: `round${roundNumber}_affirmative`, status: 'done', message: `第 ${roundNumber} 輪・${phaseLabel}：正方${phase}完成。`, summary: round.affirmative.parsed.summary, content: round.affirmative.parsed });
      }
      if (!round.negative) {
        const phase = roundNumber === 1 ? '開篇陳詞與初次質詢' : '攻防回應';
        const phaseLabel = debatePhase === 'values' ? '價值攻防' : '事實與推論攻防';
        progress({ stage: `round${roundNumber}_negative`, status: 'active', message: `第 ${roundNumber} 輪・${phaseLabel}・${phase}：反方發言中。` });
        round.negative = await runAgent('negative', researchQuestion, roundSearch, { ...openingContext('negative'), round: roundNumber, affirmative: round.affirmative, previous_round: previousRound || null, new_search_results: round.search?.negative || [] });
        await save(); progress({ stage: `round${roundNumber}_negative`, status: 'done', message: `第 ${roundNumber} 輪・${phaseLabel}：反方${phase}完成。`, summary: round.negative.parsed.summary, content: round.negative.parsed });
      }
      if (!round.judge) {
        progress({ stage: `round${roundNumber}_judge`, status: 'active', message: `裁判正在評估第 ${roundNumber} 輪${debatePhase === 'values' ? '價值攻防' : '事實與推論攻防'}，並決定是否進入下一階段。` });
        round.judge = await runAgent('judge', researchQuestion, roundSearch, { round: roundNumber, original_question: question, input_mode: checkpoint.inputMode || 'question', opening_positions: { affirmative: checkpoint.affirmativeOpinion || '', negative: checkpoint.negativeOpinion || '' }, refinement: checkpoint.refinement, debate_phase: debatePhase, value_question: valueQuestion, previous_judgment: previousRound?.judge?.parsed || null, rounds_so_far: checkpoint.rounds.slice(-3).map(r => ({ number: r.number, affirmative: r.affirmative?.parsed, negative: r.negative?.parsed })), new_search_results: round.search?.results || [] });
        round.judge.parsed.debate_phase = debatePhase;
        applyStopPolicy(roundNumber, round.judge.parsed, round.judge.model !== 'demo', debatePhase);
        await save(); progress({ stage: `round${roundNumber}_judge`, status: 'done', message: round.judge.parsed.decision === 'continue' ? (roundNumber < MIN_ROUNDS_BEFORE_STOP ? `至少完成三輪攻防，進入第 ${roundNumber + 1} 輪。` : '裁判認為仍需確認優勢，進入下一輪。') : '裁判認為可以停止討論。', summary: round.judge.parsed.summary, content: round.judge.parsed });
      }
      // Apply the same rule to checkpoints created before this phase policy.
      round.judge.parsed.debate_phase ||= debatePhase;
      applyStopPolicy(roundNumber, round.judge.parsed, round.judge.model !== 'demo', debatePhase);
      await save();
      if (round.judge.parsed.decision !== 'continue') {
        checkpoint.completed = true;
        checkpoint.stopReason = round.judge.parsed.stop_reason || '裁判認為沒有新爭點或證據需要繼續。';
        checkpoint.final = { refinement: checkpoint.refinement, search: searchForRound(checkpoint, roundNumber), debate: checkpoint.rounds, agents: { affirmative: round.affirmative, negative: round.negative, judge: round.judge } };
        await save(); break;
      }
    }
    checkpoint.status = 'completed'; await save();
    return checkpoint.final;
  } catch (error) {
    checkpoint.status = 'paused'; checkpoint.error = error.message || '執行失敗，可從檢查點繼續。';
    await save(); throw error;
  }
}

module.exports = { research };
