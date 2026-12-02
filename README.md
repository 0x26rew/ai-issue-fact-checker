# AI Issue Fact Checker

以辯論會形式進行議題查核的繁體中文本機 Web 應用。可提出一個問題，或提交正反方開篇意見。正反方輪流蒐證、陳述與駁斥；裁判先評估事實與推論，只有在價值排序成為主要癥結時才啟動價值攻防，並判斷是否續辯與哪一方較有說服力。

MVP 使用 Node.js 內建模組，不必安裝 npm 套件。沒有設定模型與搜尋金鑰時以示範模式啟動，不會呼叫外部服務或虛構查核結論。接上服務後，API 使用量及費用依你選的供應商與方案而定。

## 功能

- 繁體中文 Web UI，支援「提出議題」及「提供正反方意見」兩種輸入方式。
- 三個獨立角色：正方、反方及裁判；各自使用獨立 System Prompt。
- 正反方可逐輪回應對手、針對裁判任務補充資料，並各自搜尋新來源。
- 先查事實與推論；裁判認為核心問題轉為價值排序時，再啟動價值攻防。價值論述中的可查證前提仍須附資料。
- 裁判提供逐項主張證據清單、來源評估、結論理由及雙方下一輪任務；不強迫選出勝方。
- 查核進度即時更新；每輪完成後儲存檢查點，失敗時可接續討論。
- 報告首屏精簡呈現裁決、核心主張與證據；完整評估、來源及攻防可展開查看。支援透過列印對話框另存 PDF。
- 專業、研究及官方來源可使用中文或外文。搜尋排除常見社群平台、論壇及討論區網域。

## 專案架構

```text
.
├── public/
│   ├── index.html       # 議題輸入與繁中 Web UI
│   ├── styles.css       # 響應式版面與列印樣式
│   └── app.js           # 即時進度、報告與 PDF 列印
├── src/
│   ├── agents/run.js    # 三個 Agent、輪次控制、蒐證與檢查點
│   ├── providers/
│   │   ├── llm.js       # OpenAI 相容 Chat Completions 介面
│   │   └── search.js    # Tavily 搜尋介面
│   ├── config.js        # 環境變數載入
│   ├── prompts.js       # 各 Agent 的 System Prompt 與輸出規格
│   └── server.js        # 本機 HTTP API、SSE 與報告儲存
├── desktop/main.js      # Electron 桌面版入口與本機服務啟動
├── .github/workflows/
│   └── release.yml      # macOS、Windows 建置與 GitHub Release
├── .env.example
├── .gitignore
└── package.json
```

報告及可續跑檢查點以 JSON 存在 `data/reports/`，可用網址參數 `?report=<報告 ID>` 重開已儲存報告。系統保存 Agent 的發言、結構化判斷、引用與搜尋資料，不會保存模型內部隱藏思維鏈。

## 安裝與啟動

需求：Node.js 20 或更新版本。

```bash
cd /path/to/ai-issue-fact-checker
cp .env.example .env
npm start
```

開啟 <http://localhost:3000>。`npm run dev` 可使用 Node.js watch 模式。若 3000 連接埠已被使用，在 `.env` 設定 `PORT=3001`，再開啟 <http://localhost:3001>。

預設 `.env.example` 的模型金鑰與搜尋金鑰是空白，因此啟動後不會呼叫模型或搜尋服務。要進行即時查核，依下方說明建立金鑰並填入 `.env`；設定完成後重啟伺服器。

## 桌面版 Release（Windows／macOS）

桌面版把應用程式、Node.js 執行環境及瀏覽器一起打包，使用者不必另外安裝 Node.js。正式發佈後，可從[最新 Release](https://github.com/0x26rew/ai-issue-fact-checker/releases/latest)下載：

- **Windows x64 安裝版**：`AI Issue Fact Checker-Setup-0.1.0-x64.exe`
- **Windows x64 免安裝版**：`AI Issue Fact Checker-Portable-0.1.0-x64.exe`
- **Apple Silicon Mac 磁碟映像檔**：`AI Issue Fact Checker-0.1.0-arm64.dmg`，開啟後將 App 拖到 Applications。
- **Apple Silicon Mac 壓縮檔**：`AI Issue Fact Checker-0.1.0-arm64.zip`

本專案以 GitHub Actions 建置安裝檔。推送到 `main` 會建立暫存 30 天的建置成果；推送符合 `package.json` 版本的 `v*` 標籤（目前版本為 `v0.1.0`）才會在 Actions 建置成功後建立正式 GitHub Release，並附上上述檔案。若最新 Release 頁面尚未出現附件，請到 GitHub Actions 查看該次建置狀態。

發佈檔目前沒有開發者簽章。Windows 可能顯示 SmartScreen 提示；macOS 可能提示無法驗證開發者。請只從本專案 GitHub Releases 下載。Windows 可在確認來源後選擇「仍要執行」；macOS 可在 Finder 對 App 按右鍵選「打開」。

首次啟動會以示範模式開啟。要使用模型與搜尋服務，從應用程式選單開啟「API 設定資料夾」，編輯其中的 `.env`，填入下方所述金鑰後重新啟動。報告會保存在同一個應用資料夾下的 `reports` 目錄。macOS 使用者資料夾位於 `~/Library/Application Support/ai-issue-fact-checker`；Windows 位於 `%APPDATA%\ai-issue-fact-checker`。

### 建立新版本

更新 `package.json` 的版本後，建立並推送相同版本的標籤：

```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

GitHub Actions 會自動建置 macOS 和 Windows 安裝檔，建置成功後建立 GitHub Release 並附上檔案。

## API Key 申請位置

建議先建立模型服務金鑰及 Tavily 搜尋金鑰。模型與搜尋是獨立設定：只設定模型可以分析已有資料；只設定搜尋會搜尋資料，但不會自動產生裁決。

### OpenRouter 模型金鑰

1. 前往 [OpenRouter API Keys](https://openrouter.ai/settings/keys) 登入或建立帳號。
2. 建立 API Key 並立即複製。可在 OpenRouter 選擇模型，將模型識別名稱填入 `LLM_MODEL`；免費模型通常以 `:free` 結尾，實際名稱及供應狀況以 OpenRouter 頁面為準。
3. `.env` 範例：

```dotenv
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_API_KEY=sk-or-v1-請換成你的金鑰
LLM_MODEL=provider/model:free
```

免費模型可能有速率限制、排隊或暫時無法使用。選用免費模型不代表服務可用性固定；請留意帳號與 API Key 的費用／使用額度設定。

### Tavily 搜尋金鑰

1. 前往 [Tavily Platform](https://app.tavily.com/home) 登入或建立帳號。
2. 從 Dashboard 的 API Keys 區域建立或複製金鑰。Tavily 的[官方說明](https://help.tavily.com/articles/9170796666-how-can-i-create-an-api-key)列出建立步驟及金鑰管理方式。
3. `.env` 設定：

```dotenv
SEARCH_PROVIDER=tavily
SEARCH_API_KEY=tvly-請換成你的金鑰
```

方案、用量與額度可能變動，請在 Tavily Dashboard 查看目前資訊。

### OpenAI API 金鑰（可選）

在 [OpenAI Platform API Keys](https://platform.openai.com/api-keys) 建立金鑰。使用 OpenAI 時設定：

```dotenv
LLM_BASE_URL=https://api.openai.com/v1
LLM_API_KEY=請換成你的金鑰
LLM_MODEL=請填入帳號可用的模型名稱
```

### Google Gemini API 金鑰（可選）

在 [Google AI Studio API Keys](https://aistudio.google.com/apikey) 建立 Gemini API 金鑰。此專案使用 Gemini 的 OpenAI 相容端點，設定方式如下；完整格式請見 [Google Gemini OpenAI 相容文件](https://ai.google.dev/gemini-api/docs/openai)。

```dotenv
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_API_KEY=請換成你的Gemini金鑰
LLM_MODEL=請填入Gemini相容端點提供的模型名稱
```

本程式會在 `LLM_BASE_URL` 後接上 `/chat/completions`，因此只填 API 根網址，不要把 `/chat/completions` 一併貼進 `LLM_BASE_URL`。程式會用 `Authorization: Bearer` 傳送金鑰；請勿將金鑰填入前端程式碼。

### 金鑰安全

`.env` 已列入 `.gitignore`，不應提交到 Git、貼在問題回報或分享給他人。若金鑰外洩，請立即到供應商控制台撤銷並建立新金鑰。API Key 請只放在本機伺服器 `.env`。

## 環境變數

| 變數 | 必要性 | 說明 |
| --- | --- | --- |
| `LLM_BASE_URL` | 使用模型時 | OpenAI 相容 Chat Completions API 根網址；程式會加上 `/chat/completions`。 |
| `LLM_API_KEY` | 使用模型時 | OpenRouter、OpenAI、Gemini 相容端點或其他相容服務提供的金鑰。 |
| `LLM_MODEL` | 使用模型時 | 你選用的模型服務所接受的模型名稱。 |
| `SEARCH_PROVIDER` | 否 | 目前只支援 `tavily`，預設 `tavily`。 |
| `SEARCH_API_KEY` | 使用搜尋時 | Tavily API 金鑰；留空則停用網路搜尋。 |
| `PORT` | 否 | 本機 Web 連接埠，預設 `3000`。 |
| `DATA_DIR` | 否 | 報告 JSON 目錄，預設 `./data/reports`。 |

模型呼叫需要 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL` 三項都有值。搜尋金鑰可單獨設定。沒有設定金鑰時，應用仍可啟動示範模式。

## Agent 與討論流程

詳細 Prompt 與 JSON 欄位見 [`src/prompts.js`](src/prompts.js)。

- **正方 Agent**：建構支持方論證，直接回應對方主張並搜尋支持資料。
- **反方 Agent**：提出反證、限制條件或替代方案，直接回應正方論證並搜尋新資料。
- **裁判 Agent**：逐項評估事實、推論、來源可信度與反駁狀況；辨認未解事實問題或價值癥結，設定下一輪雙方任務，最後說明結論理由。

所有 Agent 都須以繁體中文輸出、區分客觀事實／推論／價值判斷，不能捏造來源。事實主張盡可能附原始來源。若裁判認為目前主要未解問題已轉為價值排序，才進入價值攻防；可查證的成本、風險、成效和分配影響仍要用資料支持。

## 手動確認

目前沒有設定模型與搜尋金鑰時，可確認本機示範模式能啟動且不會假裝已完成查核：開啟頁面、提交一個議題，確認報告清楚顯示未啟用外部模型／搜尋。設定金鑰後，可確認進度即時更新、來源可點開、主張清單列出證據及對方回應，且逾時後可從檢查點繼續。

常用 API：

- `GET /api/status`：檢查服務狀態。
- `POST /api/check/stream`：建立查核並以 Server-Sent Events 串流進度。
- `POST /api/check/<id>/resume/stream`：從檢查點繼續。
- `GET /api/report/<id>`：讀取報告或檢查點。

## 常見問題

- **3000 埠已在使用中**：在 `.env` 設 `PORT=3001`，並確認瀏覽器開啟同一個連接埠。
- **401 / Missing Authentication header**：確認 `LLM_API_KEY` 有值，`LLM_BASE_URL` 是正確的相容端點根網址；Gemini 請使用上方 OpenAI 相容端點設定。
- **429 或 503**：通常是服務端額度、速率限制、佇列或供應商暫時不可用。確認模型名稱與帳號用量，稍後再試；重試不保證可用。
- **搜尋結果為空**：確認 `SEARCH_API_KEY`、`SEARCH_PROVIDER=tavily` 及網路連線；也可能是搜尋服務暫時失敗或議題缺少明確搜尋詞。
- **分析逾時**：每個模型請求最多等待 120 秒。完成的步驟已保存，可用頁面上的「繼續討論」接續。

## 範圍與限制

- 搜尋服務目前只接 Tavily；模型需支援 OpenAI 相容的 Chat Completions 介面。
- AI 對來源可信度與主張的評估是輔助判讀，請點開原始資料覆核。
- 本機報告以 JSON 儲存；目前沒有登入、多使用者隔離或資料加密功能。
- 服務只綁定 `127.0.0.1`，未設定公開部署。不要將未受保護的本機服務暴露到公開網路。
