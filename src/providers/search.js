const config = require('../config');

const EXCLUDED_DOMAINS = [
  'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'threads.net', 'tiktok.com',
  'youtube.com', 'youtu.be', 'linkedin.com', 'discord.com', 'discord.gg', 't.me', 'telegram.me',
  'reddit.com', 'quora.com', 'dcard.tw', 'ptt.cc', 'mobile01.com',
];
const SCHOLARLY_DOMAINS = [
  'pubmed.ncbi.nlm.nih.gov', 'pmc.ncbi.nlm.nih.gov', 'cochranelibrary.com', 'jamanetwork.com',
  'bmj.com', 'thelancet.com', 'nejm.org', 'nature.com', 'science.org', 'pnas.org', 'plos.org',
  'frontiersin.org', 'sciencedirect.com', 'springer.com', 'wiley.com', 'academic.oup.com',
  'journals.sagepub.com', 'tandfonline.com', 'cambridge.org', 'jstor.org', 'nber.org', 'aeaweb.org',
];

function isExcludedDomain(url) {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return EXCLUDED_DOMAINS.some(domain => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch { return false; }
}

async function searchWeb(query, limit = 8, options = {}) {
  if (!config.searchApiKey || config.searchProvider !== 'tavily') return { available: false, results: [] };
  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ api_key: config.searchApiKey, query, search_depth: options.searchDepth || 'advanced', max_results: limit, include_answer: false, include_raw_content: false, exclude_domains: EXCLUDED_DOMAINS, ...(options.includeDomains?.length ? { include_domains: options.includeDomains } : {}) }),
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error(`搜尋服務回應 ${response.status}`);
  const data = await response.json();
  return { available: true, results: (data.results || []).filter(r => !isExcludedDomain(r.url)).map(r => ({ title: r.title || '', url: r.url || '', publisher: (() => { try { return new URL(r.url).hostname; } catch { return ''; } })(), published_at: r.published_date || '', content: r.content || '', score: r.score ?? null, source_track: options.track || 'web' })) };
}

module.exports = { searchWeb, SCHOLARLY_DOMAINS };
