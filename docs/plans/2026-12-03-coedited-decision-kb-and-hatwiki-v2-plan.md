# 人機共用決策大腦與 HatWiki 極簡協作架構規劃（v2）

- **日期**：2026-12-03
- **狀態**：待跨模型審查與拍板（Draft for Review）
- **適用範圍**：`apps/hatwiki-a2ui`（前端與 WebMCP 協作殼）＋ `knowledge/growth-wiki-hitl`（首波試點知識庫）
- **定位邊界**：本文件整合「人機共用決策大腦（問題驅動＋HITL 判斷）」與「多用戶公開 Branch/PR 協作」兩條目標，取代早期較重的三欄與 A2UI 擴充路線。

---

## §1 背景、雙重目標與核心不變量

### 1.1 雙重目標
1. **內部目標（人機共用決策大腦）**：讓作者與旗下 Agent 共用同一套不斷演進的決策正本，解決 `knowledge/creator-growth-okf-kb` 累積大量 `draft` 卻極少 `stable`（寫多讀少、消化跟不上編譯）的問題。
2. **外部目標（多用戶公開協作）**：未來可將精選知識庫（首波為 `daubas/growth-wiki-hitl`）對外公開，讓外部使用者與其瀏覽器 Agent 在各自的 GitHub 分支上進行人機共編，並透過 GitHub 原生 Pull Request 將經驗與實測合併回主幹。

### 1.2 五項核心不變量（Invariants）
1. **素材池與決策庫分家**：大量抓取的原始資料與逐字稿（如 `creator-growth-okf-kb/raw/`、`channel-transcripts/`）定位為「唯讀證據素材池」，不強迫全部編譯為正式 Wiki 條目；HatWiki 只承載被真實問題觸發的「決策與證據頁面」。
2. **公私分明（公開分支不得混入私密策略）**：對外公開 repo 及其 `contrib/u-<userId>/wiki` 分支在 GitHub 上皆屬公開可見；個人或特定品牌的私密營運規則留在私有 repo 覆寫層，不寫入公開 HatWiki 分支。
3. **`main` 不可由 WebMCP 或一般編輯直寫**：`wrangler.growth-wiki-hitl.jsonc` 目前將 `WIKI_BRANCH_MODE` 設為 `"off"` 且 `WIKI_WRITE_BRANCH` 為 `"main"`；改版後一律啟用 `WIKI_BRANCH_MODE="contributor"`，人類與 WebMCP Agent 的所有寫入只能落在登入者個人分支 `contrib/u-<userId>/wiki`，`main` 僅能透過 GitHub PR 審查後合併更新。
4. **草稿零門檻、進 `main` 才守門**：個人分支與 `draft` 條目允許低摩擦試寫與迭代；只有開 PR 進 `main` 或升格為 `stable` 時，才強制驗證本地來源追溯、證據界線與 `stale_after` 期限。
5. **移除重疊狀態層**：目前 `hatwiki-a2ui` 同時疊了 GitHub Branch、R2 `variant` 覆蓋層、D1 `workspace_drafts`／`ingestion_tasks`、D1 `reading_sessions`（A2UI）四套狀態機制。v2 收斂為單純的 **2 層架構**：`main`（公開投影）vs. `contrib/u-<userId>/wiki`（個人共編分支）。

---

## §2 知識庫內容架構與生命週期（`growth-wiki-hitl` 試點）

### 2.1 首波試點與條目最小單位
- 以 `knowledge/growth-wiki-hitl`（對應 `wrangler.growth-wiki-hitl.jsonc` 中的 `daubas/growth-wiki-hitl`）作為首波試點，目標先產出 **5–10 頁高品質、可被下游 Agent 直接引用的公開頁面**。
- 條目不以「名詞百科」為單位，而以「真實問題或決策」為單位，延續 `knowledge/growth-wiki-hitl/SCHEMA.md` 並補齊演進欄位：
  1. **目前結論與適用條件**（回答了問題的哪一部分、在什麼條件下成立）
  2. **支持證據與可追溯來源**（`sources`，區分第一方公告、觀察關聯或實測結果）
  3. **目前證據還沒證明什麼（Open Gaps）**（作為邀請外部貢獻者開分支補實測的明確鉤子）
  4. **演進與取代紀錄**（若新實測推翻舊結論，明確標記取代關係與 `stale_after` 日期）

### 2.2 狀態與消費邊界
- `draft`：未完成逐條核對或待驗證假說；人類探索與討論時可透過開關檢視，但下游自動化 Agent **不得**直接當作 SOP 依據。
- `stable`：已通過來源追溯與人工確認，可供下游 Agent 直接引用決策。
- `deprecated`：已被新結論取代或過期失效，保留歷史脈絡但不作為現行依據。

---

## §3 HatWiki 極簡 2 層前端與後端對齊（`apps/hatwiki-a2ui`）

### 3.1 後端分支模式與重疊機制處置
- **啟用既有的 `contributor` 分支模式**：
  - 延用 `src/lib/wikiRepositoryConfig.ts` 的 `isContributorBranchMode` 與 `contributorBranchFor(actor.userId, 'wiki')`（產出 `contrib/u-<userId>/wiki`）。
  - `src/pages/api/edit.ts` 與 `src/pages/api/edit-source/[...pageId].ts` 已具備 `ensureBranch` 與「先讀 `contributorBranch`、無則退回 `publicRef`（`main`）」邏輯；將 `wrangler.growth-wiki-hitl.jsonc` 切換為 `WIKI_BRANCH_MODE="contributor"`、`WIKI_PUBLIC_REF="main"`（不再把 `WIKI_WRITE_BRANCH` 指向 `main`）。
- **既有重疊層處置（凍結／退場，不再擴充）**：
  - 不再擴充 `workspace_drafts`、`reading_sessions`（D1 A2UI 狀態）與 `wiki-live`／R2 `?variant=` 衝突覆蓋流程。
  - 既有 R2 公開投影持續只投影 `main` 的最新公開內容，確保未登入訪客與 `main` 讀取效能。

### 3.2 極簡前端三項核心介面調整
保留既有 Wiki 版面與 D3 關聯圖，不重做重型三欄，只做以下收斂：
1. **頁首輕量共編列（Co-edit Bar）**：
   - **WebMCP 狀態燈**：顯示實際註冊的工具數量與支援狀態（未偵測到 `document.modelContext` 時清楚說明原因）。
   - **草稿過濾開關**：「僅正式條目（`stable`）／含草稿（`draft`）」，取代逐筆來源勾選；此狀態同步套用於頁面瀏覽、搜尋與 WebMCP `search_wiki` 結果。
   - **分支檢視切換**：「正式版（`main`）／我的分支（`contrib/u-<userId>/wiki`）／比對 Diff（`main` vs. 個人分支）」。當個人分支領先 `main` 時，直接提供「前往 GitHub 開 PR」連結，並附極簡公開性提醒（個人分支公開可見，請勿寫入私密資料）。
2. **清理正文區（移走 `<ReadingSurface />`）**：
   - 從 `src/pages/wiki/[...slug].astro` 正文上方移除 `<ReadingSurface />`，讓文章正文第一眼即可閱讀。
3. **右側雙分頁「關聯圖 / 證據與缺口卡」**：
   - 預設分頁為 **關聯圖**（`src/components/GraphView.astro`；修正隱藏分頁初始化寬高為 0 的問題，改於分頁切換時觸發重算或使用 `ResizeObserver`）。
   - 第二分頁為 **證據與缺口（Evidence & Open Gaps）**：**完全不依賴 D1 狀態**，純由該頁 Markdown 與 frontmatter 即時解析顯示 `status`、`stale_after`、`sources` 清單及「目前證據還沒證明什麼」區塊，引導訪客與貢獻者針對缺口提 PR。

### 3.3 本機開發模式對齊（`HATWIKI_LOCAL_DEV=1`）
- 依 `src/lib/localDevMode.ts` 的 `HATWIKI_LOCAL_DEV=1` 路徑，不在本機直接覆寫 `main` 工作樹，改以本機 Git 獨立分支（如 `contrib/local-dev/wiki`）模擬 `contributor` 模式，使本機開發能完整測試「切換 `main` vs. 我的分支、比對 Diff、模擬提 PR」主流程。

### 3.4 GitHub PR 閘門（守住 `main` 品質）
- 在公開知識庫 repo 補上 `.github/pull_request_template.md` 與輕量 CI 檢查（PR Gate），對進入 `main` 的變更強制檢查：
  1. 是否明確寫出回答的問題或補齊的實測缺口；
  2. 正式條目（`stable`）的 `sources` 是否可追溯且標明證據界線（第一方／觀察／實測）；
  3. 含時效性規則或數據的條目是否附帶 `stale_after`（`"YYYY-MM-DD"`）。

---

## §4 WebMCP 工具契約精簡與權限邊界

以 `src/lib/browserWebMcp.ts` 現有工具為基礎做減法：
- **匿名 Session（僅讀 `main` 公開投影）**：
  - `search_wiki`：支援全域「含草稿／僅正式條目」過濾參數。
  - `read_page`：讀取公開投影內容與中繼資料。
- **已登入 GitHub Session（僅寫個人 `contrib/u-<userId>/wiki` 分支）**：
  - `read_page`：回傳個人分支優先（無則 `main`）的 canonical Markdown 與對應 `baseSha`，確保與實際寫入分支的基準 SHA 一致。
  - `edit_page`：寫入目標強制綁定登入者的 `contrib/u-<userId>/wiki`（伺服器端以 `WIKI_BRANCH_MODE="contributor"` 強制導向，不接受跨用戶或 `main` 的覆寫）；仍保留 `authorizationConfirmed: true` 聲明。
  - `inspect_changes`：在送出或開 PR 前摘要變更的引用、`[[WikiLinks]]`、證據邊界與未解決標記。
- **退場工具**：不再把 `render_reading_ui`、`get_reading_responses`、`save_draft`（D1 A2UI／工作區草稿）作為預設協作路徑。

---

## §5 分階段交付與驗收標準

| 階段 | 交付內容 | 可量化驗收標準 |
| :--- | :--- | :--- |
| **Phase 0：邊界鎖定** | 修正 `wrangler.growth-wiki-hitl.jsonc` 為 `contributor` 模式；確定 `main` PR Gate 規範。 | 未透過 PR 時，任何 WebMCP `edit_page` 請求皆無法寫入 `main`；測試覆蓋率通過。 |
| **Phase 1：試點內容與 PR Gate** | 在 `knowledge/growth-wiki-hitl` 完成 5–10 頁問題驅動頁面與 PR Template / CI 檢查；下游 Agent 實際引用至少 1 頁 `stable` 結論。 | 至少 5 頁通過來源與證據界線檢查；下游任務引用紀錄可追溯。 |
| **Phase 2：HatWiki 極簡前端收斂** | 實作頁首共編列（WebMCP 狀態、草稿開關、分支切換與 Diff）、移除 `<ReadingSurface />`、右側改為「關聯圖 / 純 Markdown 證據與缺口卡」、對齊 `HATWIKI_LOCAL_DEV=1` 分支模擬。 | 現有 `npm test` 與 `npm run build` 全數通過；隱藏分頁切換後 GraphView 尺寸正常渲染；無 D1 讀寫錯誤。 |
| **Phase 3：跨帳號端到端實測** | 使用非維護者 GitHub 帳號登入實測：**看公開頁證據缺口 → 切個人分支由 WebMCP Agent 補一筆實測 → 看 Diff → 送 PR → 維護者合併進 `main` → R2 更新公開頁**。 | 完整走通 1 筆外部帳號 PR 並成功合併投影至公開站，全程無 `baseSha` 錯位或誤改 `main`。 |

---

## §6 明確排除範圍（Non-Goals）與待確認事項

### 6.1 本階段不做（Non-Goals）
- 不將 `knowledge/creator-growth-okf-kb` 的 800+ 頁 `draft` 批次搬入或強制人工升格。
- 不實作自訂伺服器端人類確認憑證狀態機來讓 `edit_page` 直寫 `main`（改由 GitHub 原生 PR 承擔）。
- 不實作獨立的網頁端 PR 審核與 Merge 按鈕（開 PR 後直接導向 GitHub 原生介面處理）。
- 不重做三欄式 NotebookLM 逐筆來源勾選器或 D1 段落級標記同步。

### 6.2 待跨模型審查聚焦的潛在風險
1. **讀取分支與 R2 投影一致性**：`contributor` 分支寫入後，目前 `src/pages/api/edit.ts` 仍會呼叫 `publisher.publish(...)`；需確認個人分支寫入是否會污染 `main` 的 R2 公開投影，以及切換「看我的分支／看 Diff」時如何安全讀取未合併進 R2 的分支內容。
2. **GitHub 權限與速率限制**：多用戶透過同一 GitHub App 讀寫各自的 `contrib/u-<userId>/wiki` 與比對 Diff，需評估 GitHub App Installation Token 的權限邊界、私有/公開 repo 風險與 API rate limit。
3. **`HATWIKI_LOCAL_DEV=1` 本機分支模擬**：在 Cloudflare Workers / Vite dev 環境中操作本機 Git 分支的實作可行性與安全邊界。
