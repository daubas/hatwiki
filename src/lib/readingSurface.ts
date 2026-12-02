import { isCanonicalPageId } from './editPageService.ts';

export const MAX_READING_PAYLOAD_BYTES = 100_000;
export const MAX_CARDS_PER_ROUND = 24;
export const MAX_OPTIONS_PER_QUESTION = 12;

export const EVIDENCE_LEVELS = [
  'first_party',
  'observational',
  'causal_unestablished',
  'human_judgment',
  'unspecified',
] as const;

export const READING_ACTIONS = [
  'clarify_deeper',
  'show_source',
  'adopt',
  'defer_verify',
] as const;

export const QUESTION_PROMPT_TYPES = [
  'single_choice',
  'multi_choice',
  'short_text',
] as const;

export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];
export type ReadingAction = (typeof READING_ACTIONS)[number];
export type QuestionPromptType = (typeof QUESTION_PROMPT_TYPES)[number];

export type ReadingOption = {
  id: string;
  label: string;
};

export type PassageCard = {
  id: string;
  kind: 'passage';
  title: string;
  body: string;
  sourceRef?: string;
  evidenceLevel?: EvidenceLevel;
};

export type QuestionCard = {
  id: string;
  kind: 'question';
  title: string;
  body?: string;
  promptType: QuestionPromptType;
  options?: ReadingOption[];
};

export type CalloutCard = {
  id: string;
  kind: 'callout';
  title: string;
  body: string;
  sourceRef?: string;
  evidenceLevel?: EvidenceLevel;
};

export type ConclusionDraftCard = {
  id: string;
  kind: 'conclusion_draft';
  title: string;
  body?: string;
  draftMarkdown: string;
};

export type ReadingCard = PassageCard | QuestionCard | CalloutCard | ConclusionDraftCard;

export type ReadingRoundPayload = {
  pageId: string;
  round: number;
  questionContext?: string;
  summary?: string;
  cards: ReadingCard[];
};

export type CardResponse = {
  cardId: string;
  action?: ReadingAction;
  selectedOptionIds?: string[];
  note?: string;
};

export type ReadingSubmissionInput = {
  responses: CardResponse[];
  overallNote?: string;
};

export type ReadingSubmission = ReadingSubmissionInput & {
  round: number;
  version: number;
  submittedAt: string;
};

export type ReadingRenderReceipt = {
  status: 'rendered';
  pageId: string;
  round: number;
  cardCount: number;
};

export type ReadingResponsesResult = {
  status: 'idle' | 'awaiting_submission' | 'submitted';
  pageId: string;
  round: number;
  submission: ReadingSubmission | null;
  formattedSummary: string;
};

const encoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requiredBoundedString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') throw new Error('invalid_input');
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) throw new Error('invalid_input');
  return trimmed;
}

function optionalBoundedString(value: unknown, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('invalid_input');
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLength) throw new Error('invalid_input');
  return trimmed;
}

function optionalEvidenceLevel(value: unknown): EvidenceLevel | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !(EVIDENCE_LEVELS as readonly string[]).includes(value)) {
    throw new Error('invalid_input');
  }
  return value as EvidenceLevel;
}

function validateOptions(raw: unknown): ReadingOption[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_OPTIONS_PER_QUESTION) {
    throw new Error('invalid_input');
  }
  const seen = new Set<string>();
  return raw.map((item) => {
    if (!isRecord(item)) throw new Error('invalid_input');
    const id = requiredBoundedString(item.id, 100);
    if (seen.has(id)) throw new Error('invalid_input');
    seen.add(id);
    return {
      id,
      label: requiredBoundedString(item.label, 300),
    };
  });
}

function validateCard(raw: unknown, seenIds: Set<string>): ReadingCard {
  if (!isRecord(raw)) throw new Error('invalid_input');
  const id = requiredBoundedString(raw.id, 100);
  if (seenIds.has(id)) throw new Error('invalid_input');
  seenIds.add(id);

  const kind = raw.kind;
  const title = requiredBoundedString(raw.title, 200);

  if (kind === 'passage' || kind === 'callout') {
    const body = requiredBoundedString(raw.body, 4000);
    const sourceRef = optionalBoundedString(raw.sourceRef, 300);
    const evidenceLevel = optionalEvidenceLevel(raw.evidenceLevel);
    return {
      id,
      kind,
      title,
      body,
      ...(sourceRef ? { sourceRef } : {}),
      ...(evidenceLevel ? { evidenceLevel } : {}),
    };
  }

  if (kind === 'question') {
    if (typeof raw.promptType !== 'string' || !(QUESTION_PROMPT_TYPES as readonly string[]).includes(raw.promptType)) {
      throw new Error('invalid_input');
    }
    const promptType = raw.promptType as QuestionPromptType;
    const body = optionalBoundedString(raw.body, 4000);
    const options = promptType === 'short_text'
      ? (raw.options === undefined ? undefined : validateOptions(raw.options))
      : validateOptions(raw.options);
    return {
      id,
      kind,
      title,
      ...(body ? { body } : {}),
      promptType,
      ...(options ? { options } : {}),
    };
  }

  if (kind === 'conclusion_draft') {
    const body = optionalBoundedString(raw.body, 4000);
    const draftMarkdown = requiredBoundedString(raw.draftMarkdown, 20_000);
    return {
      id,
      kind,
      title,
      ...(body ? { body } : {}),
      draftMarkdown,
    };
  }

  throw new Error('invalid_input');
}

export function assertPayloadSizeWithinLimit(value: unknown): void {
  const bytes = encoder.encode(JSON.stringify(value)).length;
  if (bytes > MAX_READING_PAYLOAD_BYTES) {
    throw new Error('payload_too_large');
  }
}

export function validateReadingRound(input: unknown): ReadingRoundPayload {
  if (!isRecord(input)) throw new Error('invalid_input');
  if (!isCanonicalPageId(input.pageId)) throw new Error('invalid_input');
  if (!Number.isSafeInteger(input.round) || (input.round as number) < 1) {
    throw new Error('invalid_input');
  }
  if (!Array.isArray(input.cards) || input.cards.length === 0 || input.cards.length > MAX_CARDS_PER_ROUND) {
    throw new Error('invalid_input');
  }

  const questionContext = optionalBoundedString(input.questionContext, 500);
  const summary = optionalBoundedString(input.summary, 1000);
  const seenIds = new Set<string>();
  const cards = input.cards.map((card) => validateCard(card, seenIds));

  const payload: ReadingRoundPayload = {
    pageId: input.pageId.trim(),
    round: input.round as number,
    ...(questionContext ? { questionContext } : {}),
    ...(summary ? { summary } : {}),
    cards,
  };
  assertPayloadSizeWithinLimit(payload);
  return payload;
}

export function validateReadingResponse(
  round: ReadingRoundPayload,
  input: unknown,
): ReadingSubmissionInput {
  if (!isRecord(input) || !Array.isArray(input.responses)) {
    throw new Error('invalid_input');
  }

  const cardMap = new Map(round.cards.map((card) => [card.id, card]));
  const seenCardIds = new Set<string>();
  const responses: CardResponse[] = [];

  for (const item of input.responses) {
    if (!isRecord(item)) throw new Error('invalid_input');
    const cardId = requiredBoundedString(item.cardId, 100);
    const card = cardMap.get(cardId);
    if (!card || seenCardIds.has(cardId)) throw new Error('invalid_input');
    seenCardIds.add(cardId);

    let action: ReadingAction | undefined;
    if (item.action !== undefined && item.action !== null) {
      if (typeof item.action !== 'string' || !(READING_ACTIONS as readonly string[]).includes(item.action)) {
        throw new Error('invalid_input');
      }
      action = item.action as ReadingAction;
    }

    let selectedOptionIds: string[] | undefined;
    if (item.selectedOptionIds !== undefined) {
      if (!Array.isArray(item.selectedOptionIds) || card.kind !== 'question' || !card.options) {
        throw new Error('invalid_input');
      }
      const optionIds = new Set(card.options.map((opt) => opt.id));
      const deduped = new Set<string>();
      for (const optionId of item.selectedOptionIds) {
        if (typeof optionId !== 'string' || !optionIds.has(optionId)) {
          throw new Error('invalid_input');
        }
        deduped.add(optionId);
      }
      if (card.promptType === 'single_choice' && deduped.size > 1) {
        throw new Error('invalid_input');
      }
      if (deduped.size > 0) {
        selectedOptionIds = [...deduped];
      }
    }

    const note = optionalBoundedString(item.note, 2000);
    if (!action && !selectedOptionIds && !note) continue;

    responses.push({
      cardId,
      ...(action ? { action } : {}),
      ...(selectedOptionIds ? { selectedOptionIds } : {}),
      ...(note ? { note } : {}),
    });
  }

  const overallNote = optionalBoundedString(input.overallNote, 2000);
  const result: ReadingSubmissionInput = {
    responses,
    ...(overallNote ? { overallNote } : {}),
  };
  assertPayloadSizeWithinLimit(result);
  return result;
}

export function formatResponsesAsFeedback(
  round: ReadingRoundPayload,
  submission: ReadingSubmission,
): string {
  const cardMap = new Map(round.cards.map((card) => [card.id, card]));
  const lines: string[] = [`### A2UI 共讀回饋（${round.pageId} · Round ${submission.round}）`];
  if (round.questionContext) {
    lines.push(`- **問題脈絡**：${round.questionContext}`);
  }

  for (const item of submission.responses) {
    const card = cardMap.get(item.cardId);
    if (!card) continue;
    const parts: string[] = [];
    if (item.action) parts.push(`動作=${item.action}`);
    if (item.selectedOptionIds && card.kind === 'question' && card.options) {
      const labels = item.selectedOptionIds
        .map((id) => card.options?.find((opt) => opt.id === id)?.label ?? id);
      parts.push(`選擇=${labels.join('、')}`);
    }
    if (item.note) parts.push(`意見：「${item.note}」`);
    lines.push(`- **${card.title}**（\`${card.id}\`）：${parts.join('；')}`);
  }

  if (submission.overallNote) {
    lines.push(`- **整體結論／補充**：${submission.overallNote}`);
  }

  return lines.join('\n');
}

export function createReadingSurfaceState() {
  let activeRound: ReadingRoundPayload | null = null;
  let activeSubmission: ReadingSubmission | null = null;
  let version = 0;

  return {
    getCurrentRound(): ReadingRoundPayload | null {
      return activeRound;
    },

    renderRound(input: unknown): ReadingRenderReceipt {
      const validated = validateReadingRound(input);
      activeRound = validated;
      activeSubmission = null;
      return {
        status: 'rendered',
        pageId: validated.pageId,
        round: validated.round,
        cardCount: validated.cards.length,
      };
    },

    submitResponse(
      input: unknown,
      submittedAt: string = new Date().toISOString(),
    ): ReadingSubmission {
      if (!activeRound) throw new Error('no_active_round');
      const validated = validateReadingResponse(activeRound, input);
      version += 1;
      activeSubmission = {
        ...validated,
        round: activeRound.round,
        version,
        submittedAt,
      };
      return activeSubmission;
    },

    getResponses(pageId?: string): ReadingResponsesResult {
      if (!activeRound) {
        return {
          status: 'idle',
          pageId: pageId?.trim() || '',
          round: 0,
          submission: null,
          formattedSummary: '',
        };
      }
      if (pageId && pageId.trim() !== activeRound.pageId) {
        throw new Error('page_mismatch');
      }
      if (!activeSubmission) {
        return {
          status: 'awaiting_submission',
          pageId: activeRound.pageId,
          round: activeRound.round,
          submission: null,
          formattedSummary: '',
        };
      }
      return {
        status: 'submitted',
        pageId: activeRound.pageId,
        round: activeRound.round,
        submission: activeSubmission,
        formattedSummary: formatResponsesAsFeedback(activeRound, activeSubmission),
      };
    },

    serialize(): string {
      return JSON.stringify({
        round: activeRound,
        submission: activeSubmission,
        version,
      });
    },

    hydrate(raw: string): void {
      const parsed = JSON.parse(raw) as {
        round?: unknown;
        submission?: unknown;
        version?: unknown;
      };
      if (!parsed.round) {
        activeRound = null;
        activeSubmission = null;
        version = 0;
        return;
      }
      const round = validateReadingRound(parsed.round);
      let submission: ReadingSubmission | null = null;
      let nextVersion = Number.isSafeInteger(parsed.version) && (parsed.version as number) >= 0
        ? (parsed.version as number)
        : 0;
      if (parsed.submission && isRecord(parsed.submission)) {
        const validatedSubmission = validateReadingResponse(round, parsed.submission);
        const subVersion = Number.isSafeInteger(parsed.submission.version) && (parsed.submission.version as number) > 0
          ? (parsed.submission.version as number)
          : Math.max(1, nextVersion);
        const submittedAt = typeof parsed.submission.submittedAt === 'string' && parsed.submission.submittedAt.trim()
          ? parsed.submission.submittedAt
          : new Date().toISOString();
        submission = {
          ...validatedSubmission,
          round: round.round,
          version: subVersion,
          submittedAt,
        };
        nextVersion = Math.max(nextVersion, subVersion);
      }
      activeRound = round;
      activeSubmission = submission;
      version = nextVersion;
    },
  };
}
