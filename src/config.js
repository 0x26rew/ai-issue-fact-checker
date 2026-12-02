const path = require('node:path');

// Tiny .env reader avoids a runtime dependency. Existing process variables win.
try {
  const fs = require('node:fs');
  const envFile = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  }
} catch {}

module.exports = {
  port: Number(process.env.PORT || 3000),
  llmBaseUrl: (process.env.LLM_BASE_URL || '').replace(/\/$/, ''),
  llmApiKey: process.env.LLM_API_KEY || '',
  llmModel: process.env.LLM_MODEL || '',
  searchApiKey: process.env.SEARCH_API_KEY || '',
  searchProvider: process.env.SEARCH_PROVIDER || 'tavily',
  dataDir: path.resolve(process.env.DATA_DIR || './data/reports'),
};
