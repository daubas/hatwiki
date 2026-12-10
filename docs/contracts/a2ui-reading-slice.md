# A2UI reading slice

This slice adds a declarative Agent-to-User Interface (A2UI) reading and
clarification surface on Wiki pages (`src/pages/wiki/[...slug].astro`),
driven by a browser agent through Chrome's `document.modelContext` (WebMCP).
The surface helps a human and an agent break down complex or `draft` pages,
surface evidence boundaries, record human decisions, and prepare clarified
conclusions for the existing `save_draft` / `inspect_changes` / `edit_page`
write flow.

## WebMCP tools

On pages that mount `[data-reading-surface]`, `registerBrowserReadTools`
registers two additional tools for both anonymous and authenticated sessions:

1. `render_reading_ui`: Accepts a bounded declarative JSON payload (`pageId`,
   `round`, optional `questionContext`, optional `summary`, and `cards[]`),
   validates it against the allowlisted card schema, and renders the round
   into the reading surface using `textContent` only.
2. `get_reading_responses`: Returns the current reading-surface state for the
   page (`status: 'awaiting_submission' | 'submitted'`, `pageId`, `round`,
   `submission`, and `formattedSummary`).

When `[data-reading-surface]` is absent (for example, on non-article routes),
only the existing read/write WebMCP tools are registered.

## Declarative card schema and bounds

Only four allowlisted card kinds are accepted:

- `passage`: Plain-language breakdown of a section with optional `sourceRef` and
  `evidenceLevel` (`first_party`, `observational`, `causal_unestablished`,
  `human_judgment`, `unspecified`).
- `question`: A clarification or decision prompt (`single_choice`,
  `multi_choice`, or `short_text`). Choice prompts require 1..12 `options`.
- `callout`: Highlighted gap, counterexample, or contradiction warning.
- `conclusion_draft`: Proposed clarified Markdown (`draftMarkdown`) with a
  copy/edit handoff to the source editor.

Strict payload bounds enforced on both client and server:

- `cards`: 1..24 items with unique `id` values.
- `options`: 1..12 items per choice question with unique `id` values.
- `title <= 200`, `body <= 4000`, `sourceRef <= 300`, `draftMarkdown <= 20000`,
  `note <= 2000`, `overallNote <= 2000`, `questionContext <= 500`,
  `summary <= 1000` characters.
- Serialized JSON payload `<= 100_000` bytes.

Each card supports optional quick actions (`clarify_deeper`, `show_source`,
`adopt`, `defer_verify`) and a single-line human note.

## Security and persistence boundaries

- **No arbitrary HTML or script execution**: All declarative card fields are
  rendered via DOM `textContent` and allowlisted element creation.
- **No direct Git publication**: Submitting reading responses never commits to
  Git or modifies the public R2 projection. Clarified conclusions must still
  pass through `save_draft` / `inspect_changes` / `edit_page` with GitHub
  authentication and explicit `authorizationConfirmed: true`.
- **Persistence**:
  - Anonymous sessions persist round and response state locally in browser
    `sessionStorage`.
  - Authenticated GitHub sessions additionally persist owner-scoped reading
    sessions in D1 (`reading_sessions` table) via
    `GET` / `PUT /api/reading-sessions/[...pageId]`, fenced by `user_id` and
    optimistic `version`.
