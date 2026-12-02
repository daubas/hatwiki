import type { ReadingSurfaceBridge } from './browserWebMcp.ts';
import {
  createReadingSurfaceState,
  type CardResponse,
  type EvidenceLevel,
  type ReadingAction,
  type ReadingCard,
  type ReadingRoundPayload,
  type ReadingSubmission,
} from './readingSurface.ts';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const STORAGE_PREFIX = 'hatwiki:reading:';

const encodedPageId = (pageId: string) => pageId.split('/').map(encodeURIComponent).join('/');

function labelsFor(locale: string) {
  const en = locale === 'en';
  return {
    roundLabel: (round: number) => (en ? `Round ${round}` : `第 ${round} 輪共讀`),
    questionContext: en ? 'Question context' : '本次問題脈絡',
    evidence: {
      first_party: en ? 'First-party claim' : '平台第一方說法',
      observational: en ? 'Observational' : '觀察關聯',
      causal_unestablished: en ? 'Causal unestablished' : '未建立因果',
      human_judgment: en ? 'Human judgment' : '人類判斷',
      unspecified: en ? 'Unspecified' : '未標註證據',
    } as Record<EvidenceLevel, string>,
    actions: [
      { id: 'clarify_deeper' as const, label: en ? 'Too dense — break down' : '這段看不懂，拆更細' },
      { id: 'show_source' as const, label: en ? 'Show source' : '看原文' },
      { id: 'adopt' as const, label: en ? 'Adopt' : '採納' },
      { id: 'defer_verify' as const, label: en ? 'Verify later' : '留待驗證' },
    ],
    notePlaceholder: en ? 'Optional 1-line note for the agent…' : '補充一句你的判斷或疑問（選填）…',
    shortTextPlaceholder: en ? 'Write your answer…' : '輸入你的回答…',
    overallLabel: en ? 'Overall takeaway or next instruction' : '整體結論或下一步指示（選填）',
    overallPlaceholder: en ? 'e.g. Split section B further, keep A as hypothesis…' : '例如：B 段再拆細，A 的會員假說先留著…',
    submit: en ? 'Submit round feedback' : '送出本輪回饋',
    submittedNotice: (round: number) =>
      en
        ? `Round ${round} feedback recorded. Ask your Chrome agent to read responses.`
        : `已記錄第 ${round} 輪回饋，可請 Chrome Agent 讀取回覆。`,
    awaitingNotice: (round: number) =>
      en
        ? `Round ${round} ready for review.`
        : `第 ${round} 輪卡片已就緒，請勾選或補充意見後送出。`,
    copyDraft: en ? 'Copy draft Markdown' : '複製草稿 Markdown',
    copiedDraft: en ? 'Copied ✓' : '已複製 ✓',
    openEditor: en ? 'Open source editor →' : '前往原稿編輯器 →',
    sourceRefPrefix: en ? 'Source: ' : '出處：',
  };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function mountReadingSurface(
  root: HTMLElement,
  fetcher: FetchLike,
  session: 'anonymous' | 'authenticated' = 'anonymous',
): ReadingSurfaceBridge {
  const pageId = root.dataset.pageId?.trim() || '';
  const locale = root.dataset.locale?.trim() || 'zh-Hant';
  const editHref = root.dataset.editHref?.trim() || '';
  const copy = labelsFor(locale);
  const state = createReadingSurfaceState();

  const bodyHost = root.querySelector<HTMLElement>('[data-reading-body]');
  const statusEl = root.querySelector<HTMLElement>('[data-reading-status]');
  const emptyEl = root.querySelector<HTMLElement>('[data-reading-empty]');

  const storageKey = `${STORAGE_PREFIX}${pageId}`;

  function saveLocal() {
    try {
      window.sessionStorage.setItem(storageKey, state.serialize());
    } catch {
      // Ignore storage quota errors.
    }
  }

  async function syncRemote(roundPayload: ReadingRoundPayload, submission: ReadingSubmission | null) {
    if (session !== 'authenticated' || !pageId) return;
    try {
      await fetcher(`/api/reading-sessions/${encodedPageId(pageId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roundPayload, submission }),
      });
    } catch {
      // Keep local state resilient if remote sync fails.
    }
  }

  function setStatus(text: string, stateName: 'idle' | 'ready' | 'submitted' | 'error') {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.dataset.state = stateName;
  }

  function renderUI() {
    const round = state.getCurrentRound();
    if (!bodyHost) return;
    bodyHost.replaceChildren();

    if (!round) {
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;

    const currentResponses = state.getResponses(round.pageId);
    const existingMap = new Map<string, CardResponse>(
      (currentResponses.submission?.responses ?? []).map((item) => [item.cardId, item]),
    );

    const header = el('div', 'rs-round-header');
    header.appendChild(el('span', 'rs-round-badge', copy.roundLabel(round.round)));
    if (round.questionContext) {
      const ctx = el('p', 'rs-context');
      ctx.appendChild(el('strong', undefined, `${copy.questionContext}：`));
      ctx.appendChild(document.createTextNode(round.questionContext));
      header.appendChild(ctx);
    }
    if (round.summary) {
      header.appendChild(el('p', 'rs-summary', round.summary));
    }
    bodyHost.appendChild(header);

    const form = el('form', 'rs-form');
    const selectedActions = new Map<string, ReadingAction | undefined>();
    const noteInputs = new Map<string, HTMLInputElement>();
    const optionInputs = new Map<string, HTMLInputElement[]>();

    for (const card of round.cards) {
      const prev = existingMap.get(card.id);
      selectedActions.set(card.id, prev?.action);

      const cardEl = el('section', `rs-card rs-card--${card.kind}`);
      const cardTop = el('div', 'rs-card-top');
      cardTop.appendChild(el('h3', 'rs-card-title', card.title));
      if ('evidenceLevel' in card && card.evidenceLevel) {
        cardTop.appendChild(el('span', `rs-badge rs-badge--${card.evidenceLevel}`, copy.evidence[card.evidenceLevel]));
      }
      cardEl.appendChild(cardTop);

      if (card.body) {
        cardEl.appendChild(el('p', 'rs-card-body', card.body));
      }
      if ('sourceRef' in card && card.sourceRef) {
        cardEl.appendChild(el('p', 'rs-source-ref', `${copy.sourceRefPrefix}${card.sourceRef}`));
      }

      if (card.kind === 'question') {
        renderQuestionControls(card, prev, cardEl, optionInputs, copy.shortTextPlaceholder);
      } else if (card.kind === 'conclusion_draft') {
        const pre = el('pre', 'rs-draft-pre', card.draftMarkdown);
        cardEl.appendChild(pre);
        const draftBar = el('div', 'rs-draft-actions');
        const copyBtn = el('button', 'rs-btn-secondary', copy.copyDraft);
        copyBtn.type = 'button';
        copyBtn.addEventListener('click', () => {
          navigator.clipboard?.writeText(card.draftMarkdown).then(() => {
            copyBtn.textContent = copy.copiedDraft;
            setTimeout(() => { copyBtn.textContent = copy.copyDraft; }, 1600);
          }).catch(() => {});
        });
        draftBar.appendChild(copyBtn);
        if (editHref) {
          const editLink = el('a', 'rs-btn-link', copy.openEditor);
          editLink.href = editHref;
          draftBar.appendChild(editLink);
        }
        cardEl.appendChild(draftBar);
      }

      const actionBar = el('div', 'rs-card-actions');
      const actionButtons: HTMLButtonElement[] = [];
      for (const act of copy.actions) {
        const btn = el('button', 'rs-action-btn', act.label);
        btn.type = 'button';
        btn.dataset.action = act.id;
        if (prev?.action === act.id) btn.setAttribute('aria-pressed', 'true');
        else btn.setAttribute('aria-pressed', 'false');

        btn.addEventListener('click', () => {
          const next = selectedActions.get(card.id) === act.id ? undefined : act.id;
          selectedActions.set(card.id, next);
          for (const b of actionButtons) {
            b.setAttribute('aria-pressed', b.dataset.action === next ? 'true' : 'false');
          }
        });
        actionButtons.push(btn);
        actionBar.appendChild(btn);
      }
      cardEl.appendChild(actionBar);

      const noteInput = el('input', 'rs-note-input');
      noteInput.type = 'text';
      noteInput.maxLength = 2000;
      noteInput.placeholder = card.kind === 'question' && card.promptType === 'short_text'
        ? copy.shortTextPlaceholder
        : copy.notePlaceholder;
      noteInput.value = prev?.note ?? '';
      noteInputs.set(card.id, noteInput);
      cardEl.appendChild(noteInput);

      form.appendChild(cardEl);
    }

    const overallWrap = el('label', 'rs-overall');
    overallWrap.appendChild(el('span', undefined, copy.overallLabel));
    const overallArea = el('textarea', 'rs-overall-input');
    overallArea.rows = 2;
    overallArea.maxLength = 2000;
    overallArea.placeholder = copy.overallPlaceholder;
    overallArea.value = currentResponses.submission?.overallNote ?? '';
    overallWrap.appendChild(overallArea);
    form.appendChild(overallWrap);

    const submitRow = el('div', 'rs-submit-row');
    const submitBtn = el('button', 'rs-submit-btn', copy.submit);
    submitBtn.type = 'submit';
    submitRow.appendChild(submitBtn);
    form.appendChild(submitRow);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const responses: CardResponse[] = round.cards.map((card) => {
        const action = selectedActions.get(card.id);
        const note = noteInputs.get(card.id)?.value.trim();
        const selectedOptionIds = optionInputs.get(card.id)
          ?.filter((input) => input.checked)
          .map((input) => input.value);
        return {
          cardId: card.id,
          ...(action ? { action } : {}),
          ...(selectedOptionIds && selectedOptionIds.length > 0 ? { selectedOptionIds } : {}),
          ...(note ? { note } : {}),
        };
      });

      const submission = state.submitResponse({
        responses,
        overallNote: overallArea.value.trim(),
      });
      saveLocal();
      setStatus(copy.submittedNotice(round.round), 'submitted');
      await syncRemote(round, submission);
      window.dispatchEvent(new CustomEvent('hatwiki:reading-response-submitted', {
        detail: { pageId: round.pageId, round: round.round, version: submission.version },
      }));
    });

    bodyHost.appendChild(form);
    if (currentResponses.status === 'submitted') {
      setStatus(copy.submittedNotice(round.round), 'submitted');
    } else {
      setStatus(copy.awaitingNotice(round.round), 'ready');
    }
  }

  // Restore saved state on load (sessionStorage first, then D1 if authenticated).
  try {
    const cached = window.sessionStorage.getItem(storageKey);
    if (cached) {
      state.hydrate(cached);
      if (state.getCurrentRound()) renderUI();
    }
  } catch {
    // Ignore invalid cached data.
  }

  if (session === 'authenticated' && pageId) {
    fetcher(`/api/reading-sessions/${encodedPageId(pageId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((remote: { roundPayload?: ReadingRoundPayload; submission?: ReadingSubmission | null; version?: number } | null) => {
        if (!remote?.roundPayload) return;
        const current = state.getCurrentRound();
        if (!current || remote.roundPayload.round > current.round) {
          state.hydrate(JSON.stringify({
            round: remote.roundPayload,
            submission: remote.submission ?? null,
            version: remote.version ?? 0,
          }));
          saveLocal();
          renderUI();
        }
      })
      .catch(() => {});
  }

  return {
    async renderRound(payload) {
      const receipt = state.renderRound(payload);
      saveLocal();
      renderUI();
      const round = state.getCurrentRound();
      if (round) await syncRemote(round, null);
      return receipt;
    },
    async getResponses(requestedPageId) {
      return state.getResponses(requestedPageId ?? pageId);
    },
  };
}

function renderQuestionControls(
  card: Extract<ReadingCard, { kind: 'question' }>,
  prev: CardResponse | undefined,
  cardEl: HTMLElement,
  optionInputs: Map<string, HTMLInputElement[]>,
  _shortTextPlaceholder: string,
) {
  if (card.promptType === 'short_text' || !card.options?.length) return;
  const group = el('div', 'rs-options');
  const inputs: HTMLInputElement[] = [];
  const inputType = card.promptType === 'single_choice' ? 'radio' : 'checkbox';
  const prevSelected = new Set(prev?.selectedOptionIds ?? []);

  for (const option of card.options) {
    const label = el('label', 'rs-option');
    const input = el('input');
    input.type = inputType;
    input.name = `rs-q-${card.id}`;
    input.value = option.id;
    input.checked = prevSelected.has(option.id);
    inputs.push(input);
    label.appendChild(input);
    label.appendChild(el('span', undefined, option.label));
    group.appendChild(label);
  }
  optionInputs.set(card.id, inputs);
  cardEl.appendChild(group);
}
