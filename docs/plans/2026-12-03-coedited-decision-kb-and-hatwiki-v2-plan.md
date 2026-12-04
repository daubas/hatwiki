# 人機共用決策大腦與 HatWiki 極簡協作架構規劃（v2.1 定稿）

- **日期**：2026-12-03（2026-12-04 整合跨模型審查與 5 項拍板定稿）
- **狀態**：已拍板定稿（v2.1 — 整合 GPT-6.2 Sol / Claude Opus 5.5 審查裁決與 5 項決策）
- **適用範圍**：`apps/hatwiki-a2ui`（前端與 WebMCP 協作殼）＋ `knowledge/growth-wiki-hitl`（首波試點知識庫）
- **定位邊界**：本文件整合「人機共用決策大腦（問題驅動＋HITL 判斷）」與「多用戶公開 Branch/PR 協作」兩條目標，取代早期較重的三欄與 A2UI 擴充路線。

---

## §0 已拍板決策總表（對應 5 項 Open Questions）

| 項目 | 拍板決策 | 關鍵約束與實作影響 |
| :--- | :--- | :--- |
| **Q1 新增頁面** | **基於 GitHub 帳號，改動與新增一律先開個人分支再要求 merge**。首波開放於個人分支新增 `status: draft` 頁面（支援 ingest）。 | 網頁僅作為操作與預覽模擬介面，完成後所有變更必須落入 GitHub 記錄；鎖死目錄白名單（`questions/`、`cases/`、`platforms/`、`strategies/`）與 `status: draft` 起始狀態，由 PR Gate + `main` 重建部署決定何時正式公開。 |
| **Q2 合併與下一輪分支** | **基於 GitHub 記錄採標準 Merge commit**（保留提交歷史）。 | 合併後透過 GitHub 將最新 `main` 同步回個人 `contrib/u-<userId>/wiki` 分支，或於確認無未合併提交後由最新 `main` 重建分支；**嚴禁**強制 reset 洗掉 PR 開啟後新增的未合併提交（對應 F7）。 |
| **Q3 權限與帳號管理** | **全部權限與結果歸 GitHub 管理，HatWiki 只提供操作介面**。 | 明確區分有寫入權限的協作者（寫入個人 `contrib/u-<userId>/wiki` 分支）與無寫入權限的外部 GitHub 帳號（GitHub fork → cross-repo PR 或依 repo 權限控管）；補齊 installation token 快取重用與限流 `429` 時保留草稿不遺失（對應 F6）。 |
| **Q4 公開抽屜 vs. 私人抽屜** | **公開抽屜給查證與分支修改；私人抽屜只呈現不可用不可改**。 | 公開網址與公開 repo 來源開放外部查證及開分支修改；私人來源與內部 `raw/` **停用 WebMCP 匯入公開分支通道**（F2），在網頁與證據卡僅顯示受控公開標記／摘要，外人只讀無法取用原檔亦無法修改（對應 F2、F5）。 |
| **Q5 草稿開關與預設值** | **整站幫使用者記住開關選擇；預設只顯示已蓋章正式頁（`stable`）**。 | 以持久化偏好（Cookie / `localStorage`，支援 URL `?drafts=` 覆寫）整站記住選擇；預設採用 `status === 'stable'` 白名單（排除 `draft`、`deprecated` 與缺狀態頁），一致套用於首頁、目錄、站內搜尋、圖譜與 WebMCP `search_wiki`（對應 F9）。 |

---

## §1 背景、雙重目標與核心不變量

### 1.1 雙重目標
1. **內部目標（人機共用決策大腦）**：讓作者與旗下 Agent 共用同一套不斷演進的決策正本，解決 `knowledge/creator-growth-okf-kb` 累積大量 `draft` 卻極少 `stable`（寫多讀少、消化跟不上編譯）的問題。
2. **外部目標（多用戶公開協作）**：將精選知識庫（首波 `daubas/growth-wiki-hitl`）對外公開，讓使用者透過 GitHub 帳號登入 HatWiki，在個人分支上進行人機共編（含新增草稿與修改），再透過 GitHub 原生 Pull Request 合併回 `main`。

### 1.2 五項核心不變量（Invariants）
1. **素材池與決策庫分家**：大量抓取的原始資料與逐字稿（如 `creator-growth-okf-kb/raw/`、`channel-transcripts/`）定位為「唯讀證據素材池」，不強迫全部編譯為正式 Wiki 條目；HatWiki 只承載被真實問題觸發的「決策與證據頁面」。
2. **公私分明（私人抽屜不可外洩）**：公開 repo 及其 `contrib/u-<userId>/wiki` 分支在 GitHub 上皆屬公開可見；個人或特定品牌私密營運規則留在私有層。公開試點端停用私人來源／工作區匯入與 `sourceTaskId`（F2），確保私人抽屜內容不會在 PR 審查前被寫入公開分支。
3. **`main` 不可由 WebMCP 或一般編輯直寫（雙重防線）**：
   - **GitHub 端（F1）**：啟用 `main` Branch Ruleset，強制要求 Pull Request、審查與 PR Gate status check，且 GitHub App 不加入 bypass 名單。
   - **伺服器端（F1）**：`wrangler.growth-wiki-hitl.jsonc` 切換為 `WIKI_BRANCH_MODE="contributor"`；`editPageService` 在 `contributor` 模式下直接拒絕 `ref === undefined || ref === 'main'`，所有寫入強制導向 `contrib/u-<userId>/wiki`。
4. **草稿零門檻、進 `main` 才守門**：個人分支與 `status: draft` 條目允許低摩擦新增與試寫；只有開 PR 進 `main` 或升格為 `stable` 時，才由 PR Gate 強制檢查目錄白名單、可公開核對來源、證據界線與 `stale_after`。
5. **移除重疊狀態層**：凍結／退場 D1 `workspace_drafts`、`reading_sessions`（A2UI）與 `wiki-live`／R2 `?variant=` 覆蓋層，收斂為單純的 **2 層架構**：`main`（公開正式站）vs. `contrib/u-<userId>/wiki`（個人 GitHub 共編分支）。

---

## §2 知識庫內容架構與生命週期（`growth-wiki-hitl` 試點）

### 2.1 首波試點與共用資料契約（F5）
- 以 `knowledge/growth-wiki-hitl`（對應 `wrangler.growth-wiki-hitl.jsonc` 中的 `daubas/growth-wiki-hitl`）作為首波試點，目標先產出 **5–10 頁高品質、可被下游 Agent 直接引用的公開頁面**。
- 條目以「真實問題或決策」為單位，目錄鎖定白名單：`questions/`、`cases/`、`platforms/`、`strategies/`（加上根目錄導覽頁 `overview.md`）。
- 訂定 **PR Gate 與證據卡共用資料契約（F5）**：
  1. **目前結論與適用條件**（回答了問題的哪一部分、在什麼條件下成立）
  2. **支持證據與公開可核對來源**（`sources` 必須含 `id`、`resource`、`title` 等欄位以相容 `collectionProjection`；區分第一方公告、觀察關聯、實測結果；私人抽屜來源僅呈現受控摘要或標示為不可取用之私人參考，不放本機絕對路徑或無效 `/raw/` 路徑；導覽頁 `Overview` 另有明確來源例外規則）
  3. **目前證據還沒證明什麼（Open Gaps）**（作為邀請外部貢獻者開分支補實測的明確鉤子）
  4. **演進與取代紀錄**（若新實測推翻舊結論，明確標記取代關係與 `stale_after: "YYYY-MM-DD"` 日期）

### 2.2 狀態與消費邊界（F9）
- `draft`：未完成逐條核對或待驗證假說；預設隱藏，僅在使用者切換「含草稿」開關時顯示，下游自動化 Agent **不得**當作 SOP 依據。
- `stable`：已通過人工核准、來源追溯與證據界線檢查，全站預設顯示，可供下游 Agent 引用決策（建議引用格式固定為 `pageId@commitSha`）。
- `deprecated`：已被新結論取代或過期失效，預設排除於 `stable` 正式視圖之外，保留歷史脈絡供查閱。

---

## §3 HatWiki 極簡 2 層前端與後端對齊（`apps/hatwiki-a2ui`）

### 3.1 後端分支模式、合併後重建部署與衝突處理
- **啟用 `contributor` 分支模式與權限控管（F6）**：
  - 延用 `src/lib/wikiRepositoryConfig.ts` 的 `isContributorBranchMode` 與 `contributorBranchFor(actor.userId, 'wiki')`（`contrib/u-<userId>/wiki`）。
  - 將 `wrangler.growth-wiki-hitl.jsonc` 切換為 `WIKI_BRANCH_MODE="contributor"`、`WIKI_PUBLIC_REF="main"`（移除 `WIKI_WRITE_BRANCH="main"`）。
  - 明定 GitHub installation token 快取重用策略與 GitHub API `429` 限流回應（保留前端未送出稿件不遺失，提示稍後重試）。
- **合併進 `main` 後的公開站更新流程（修正 F3）**：
  - 說明：`contributor` 分支寫入回傳 `pending_live` 且**不寫入 R2**；公開站（`siteWiki.ts`）讀取的是 build 時快照加 R2 覆蓋層，且切換至 `contributor` 後 R2 namespace 會由 `daubas/growth-wiki-hitl` 變為 `daubas/growth-wiki-hitl@main`。
  - 正式做法：在 `daubas/growth-wiki-hitl` 設定 `push: main` GitHub Actions workflow，PR 合併進 `main` 後自動觸發 `apps/hatwiki-a2ui` 的 `fetch-wiki` → `build` → `wrangler deploy --config wrangler.growth-wiki-hitl.jsonc` 重建部署，並於公開頁與搜尋介面可查驗實際發布的 `commitSha`。切換模式前須先核對並清理舊 R2 namespace 覆蓋，避免舊版殘留。
- **編輯衝突與部分成功復原（F8）**：
  - `contributor` 模式遇 `baseSha` 過時衝突時，**直接回傳 `409 Conflict` 並保留使用者未送出的稿件**，引導取得最新 `baseSha` 比對後重試；**停止**把完整候選稿 commit 進分支的 `candidates/` 目錄。
  - 明定部分成功（`recovery_head_advanced`：Git 已寫入但 D1 收據失敗且 head 前進）的可操作復原路徑。

### 3.2 一致的分支讀取與 Diff 契約（F4）
- 由伺服器依登入者與選擇檢視（`main` vs. `contrib/u-<userId>/wiki`），從**單一固定 commit** 產生正文、中繼資料（`status`、`staleAfter`、`citations`）與兩分支 Diff：
  - API 一律回傳實際來源 `ref`、`commitSha`、`baseSha`（含 `Cache-Control: no-store`）。
  - 支援讀取個人分支中**新建但尚未合併進 `main` 的 `status: draft` 頁面**，不再要求該頁必須先存在於公開投影；不再混用公開頁與 `/api/edit-source` 回應。

### 3.3 極簡前端三項核心介面調整
保留既有 Wiki 版面與 D3 關聯圖，不重做重型三欄，只做以下收斂：
1. **頁首輕量共編列（Co-edit Bar）**：
   - **WebMCP 狀態燈（F13）**：`registerBrowserReadTools` 回傳實際註冊的工具數量與名稱（`toolCount`、`toolNames`），頁首顯示實際數值；不支援時清楚提示原因。
   - **草稿過濾開關（F9）**：「僅正式條目（`stable`，預設）／含草稿（`draft`）」，整站持久化記住選擇，並一致套用於首頁、目錄、站內搜尋、圖譜與 WebMCP `search_wiki`。
   - **分支檢視與新建草稿入口（Q1 / Q2 / F4 / F7）**：「正式版（`main`）／我的分支（`contrib/u-<userId>/wiki`）／比對 Diff（`main` vs. 個人分支）」；提供在個人分支白名單目錄新增 `status: draft` 頁面的入口；當個人分支領先 `main` 時顯示「前往 GitHub 開 PR」連結，並標註公開分支提醒與合併後同步說明。
2. **清理正文區與舊協作退場（F10）**：
   - 從 `src/pages/wiki/[...slug].astro` 移除 `<ReadingSurface />` 與 `#reading-surface` 頁籤，恢復正文第一眼可讀性。
   - 關閉或封存舊寫入入口（`/api/reading-sessions/[...pageId]`、`/api/workspaces/[taskId]`、`/workbench` 與 `?variant=` 覆寫檢視），保留 D1 `edit_receipts` 稽核收據，並同步更新 `growth-wiki-hitl/SCHEMA.md` 與 `overview.md` 改為 GitHub PR 寫回流程。
3. **右側雙分頁「關聯圖 / 證據與缺口卡」**：
   - 預設分頁為 **關聯圖**（`src/components/GraphView.astro`；於分頁切換顯示及 `ResizeObserver` 觸發時呼叫既有 `resize()`，修正隱藏狀態初始化為 `760×560` 備援尺寸後不重算的問題 — F12）。
   - 第二分頁為 **證據與缺口（Evidence & Open Gaps）**：不依賴 D1，純由當前檢視 commit 的 Markdown 與 frontmatter 即時解析，清楚區分「公開抽屜（可點開查證與分支修改）」與「私人抽屜（僅呈現受控摘要／不可取用標記，外人只讀不可改）」，並列出 Open Gaps 引導開分支補實測。

### 3.4 本機開發模式對齊（`HATWIKI_LOCAL_DEV=1` — F11）
- 使用隔離的本機測試 repo 或 Git worktree 模擬兩層分支語義：
  - 對應 `LOCAL_DEV_ACTOR.userId = 1`，本機分支命名為符合 `isContributorBranch` 格式的 `contrib/u-1/wiki`（取代原本不合規的 `contrib/local-dev/wiki`）。
  - `GET /api/edit-source` 與 `POST /api/edit` 的本機 handler 明確傳入目標 `ref`（讀 `contrib/u-1/wiki` 退回 `main`，寫入 `contrib/u-1/wiki`），寫入個人分支時**略過 R2 publisher**，確保本機可直接驗證切換分支與比對 Diff 主流程。

### 3.5 GitHub PR 閘門（PR Gate）
- 在 `daubas/growth-wiki-hitl` 補上 `.github/pull_request_template.md` 與 CI Workflow（設為 `main` ruleset 必要檢查）：
  1. 拒收 `candidates/**` 衝突殘留檔（F8）；
  2. 檢查目錄白名單（`questions/`、`cases/`、`platforms/`、`strategies/` 與允許的根導覽頁）；
  3. 檢查 frontmatter 契約：`status` 為 `stable` 時必須具備可公開核對之 `sources`、證據界線段落與人類核准紀錄，具時效性條目必須含 `stale_after: "YYYY-MM-DD"`（F5）。

---

## §4 WebMCP 工具契約精簡與權限邊界

以 `src/lib/browserWebMcp.ts` 現有工具為基礎做減法，回傳 `{ supported, toolCount, toolNames, dispose }`（F13）：
- **匿名 Session（僅讀公開投影）**：
  - `search_wiki`：支援與全站一致的 `includeDrafts`（預設 `false`，僅查 `status === 'stable'`）。
  - `read_page`：讀取公開投影內容與中繼資料。
- **已登入 GitHub Session（僅寫個人 `contrib/u-<userId>/wiki` 分支）**：
  - `read_page`：從一致的伺服器來源讀取個人分支優先（無則 `main`）之完整 Markdown、`ref`、`commitSha` 與 `baseSha`（含個人分支新建的 `draft` 頁）。
  - `edit_page`：支援編輯既有頁或於白名單目錄新增 `status: draft` 頁；寫入目標由伺服器強制鎖定為登入者的 `contrib/u-<userId>/wiki`（拒絕 `ref: 'main'` 或跨用戶分支）；**停用 `sourceTaskId` 私人來源通道**（F2），保留 `authorizationConfirmed: true`。
  - `inspect_changes`：在送出或開 PR 前摘要變更的引用、`[[WikiLinks]]`、證據邊界與未解決標記。
- **退場工具**：移除或停用 `render_reading_ui`、`get_reading_responses`、`add_source`、`get_ingestion_status`、`get_workspace`、`save_draft`。

---

## §5 分階段交付與驗收標準

| 階段 | 交付內容 | 可量化驗收標準 |
| :--- | :--- | :--- |
| **Phase 0：邊界與安全鎖定** | 設定 GitHub `main` ruleset（強制 PR + status check，App 不進 bypass）；`wrangler.growth-wiki-hitl.jsonc` 切換 `contributor`；`editPageService` 拒絕直寫 `main`；停用私人 `sourceTaskId`／`add_source` 匯入；核對並清理舊 R2 namespace。 | 用一般協作者與 GitHub App installation token 直接 PUT `main` 皆遭拒；帶私有來源測試素材無法透過 WebMCP 寫入公開分支。 |
| **Phase 1：試點內容、PR Gate 與重建管線** | 修正 `growth-wiki-hitl` 現有試點頁本機／`/raw/` 引用；完成 5–10 頁問題驅動頁面；補齊 `.github/pull_request_template.md`、PR Gate CI 與 `push: main` 自動重建部署 workflow；更新 `SCHEMA.md` / `overview.md`。 | 試點頁全數通過 PR Gate（含 `candidates/**` 拒收）；合併進 `main` 後自動觸發部署（覆蓋新增頁、刪頁、重試與舊更新晚到）；下游 Agent 可引用 `pageId@commitSha`。 |
| **Phase 2：HatWiki 極簡前端與本機模擬** | 實作一致的分支讀取／Diff API、頁首共編列（WebMCP 實際工具數、整站記憶 `stable` 預設開關、分支切換／新建草稿入口與 PR 連結）、移除 `<ReadingSurface />` 並退場舊寫入端點、右側改為「關聯圖（含 `resize()` 修復）／純 Markdown 證據與缺口卡」、對齊 `HATWIKI_LOCAL_DEV=1`（`contrib/u-1/wiki`）。 | `npm test` 與 `npm run build` 全數通過；隱藏分頁切換後 GraphView 尺寸正確；`409 Conflict` 與 `recovery_head_advanced` 復原測試通過；舊 A2UI / workspace 寫入端點已關閉。 |
| **Phase 3：多帳號與連續兩輪 PR 端到端實測** | 使用至少 2 組非維護者 GitHub 帳號實測：帳號 A 在個人分支新建 `draft` 頁並補公開來源 → 看 Diff → 送 PR → 合併後公開站可讀；帳號 A 緊接著進行第 2 輪編輯（含 PR 開啟期間新增未合併提交）驗證分支同步；驗證帳號 B 跨帳號隔離與限流 `429` 草稿保留。 | 完成 2 組帳號跨分支隔離測試與同帳號連續兩輪 Merge PR 實測，公開站顯示最新 `commitSha`，全程無私人抽屜外洩或未合併提交遺失。 |

---

## §6 明確排除範圍（Non-Goals）

- 不將 `knowledge/creator-growth-okf-kb` 的 800+ 頁 `draft` 批次搬入或強制人工升格。
- 不實作自訂伺服器端核准憑證來讓 `edit_page` 直寫 `main`（一律走 GitHub 原生 PR）。
- 不在 HatWiki 網頁內重造 GitHub PR 審核／Merge 按鈕（開 PR 與審核合併導向 GitHub 原生介面）。
- 不重做三欄式 NotebookLM 逐筆來源勾選器或 D1 段落級標記同步。
