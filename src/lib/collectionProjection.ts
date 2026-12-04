import type { PublicPage, PublicProjection } from './contracts.ts';

export type CollectionEntry = {
  id: string;
  body?: string;
  data: {
    title?: string;
    description?: string;
    resource?: unknown;
    sources?: unknown;
    pendingCandidates?: unknown;
    visibility?: unknown;
    status?: unknown;
    stale_after?: unknown;
  };
};

function pageIdFor(id: string): string {
  return id.replaceAll('\\', '/').replace(/^\/+/, '').replace(/\.md$/i, '');
}

function isPublicEntry(pageId: string, visibility: unknown): boolean {
  const parts = pageId.split('/');
  const lowerParts = parts.map((part) => part.toLowerCase());
  const leaf = lowerParts[lowerParts.length - 1];

  return pageId.length > 0
    && !lowerParts.some((part) => part.startsWith('_'))
    && lowerParts[0] !== 'raw'
    && lowerParts[0] !== 'extracted'
    // 舊衝突流程的殘留候選稿（F8），PR Gate 會拒收，也不得出現在公開投影或寫入目標。
    && lowerParts[0] !== 'candidates'
    && leaf !== 'schema'
    && leaf !== 'log'
    && String(visibility || '').trim().toLowerCase() !== 'private';
}

/** 只看路徑（不看 visibility）是否落在公開投影規則內。 */
export function isPublicPagePath(pageId: string): boolean {
  return isPublicEntry(pageId, undefined);
}

export function isPublicMarkdown(pageId: string, content: string): boolean {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1];
  if (!frontmatter) return false;
  const field = (name: string) => frontmatter.match(new RegExp(`^${name}:\\s*["']?(.+?)["']?\\s*$`, 'mi'))?.[1].trim();
  return Boolean(field('type') && field('title')) && isPublicEntry(pageId, field('visibility'));
}

function publicCitations(sources: unknown): PublicPage['citations'] {
  if (!Array.isArray(sources)) return undefined;

  const citations = sources.flatMap((source) => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return [];
    const record = source as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const resource = typeof record.resource === 'string' ? record.resource.trim() : '';
    if (!id || !resource) return [];

    const citation: NonNullable<PublicPage['citations']>[number] = { id, resource };
    for (const field of ['title', 'access', 'summary'] as const) {
      const value = record[field];
      if (typeof value === 'string' && value.trim()) citation[field] = value.trim();
    }
    return [citation];
  });

  return citations.length > 0 ? citations : undefined;
}

export function createCollectionProjection(
  revision: string,
  entries: CollectionEntry[],
): PublicProjection {
  const pages = entries
    .map((entry) => ({ entry, pageId: pageIdFor(entry.id) }))
    .filter(({ entry, pageId }) => isPublicEntry(pageId, entry.data.visibility))
    .map(({ entry, pageId }) => {
      const citations = publicCitations(entry.data.sources);
      const resource = typeof entry.data.resource === 'string' && /^https?:\/\//i.test(entry.data.resource.trim())
        ? entry.data.resource.trim()
        : undefined;
      const pendingCandidates = typeof entry.data.pendingCandidates === 'number'
        && Number.isFinite(entry.data.pendingCandidates)
        && entry.data.pendingCandidates >= 0
        ? entry.data.pendingCandidates
        : undefined;
      const status = typeof entry.data.status === 'string' && entry.data.status.trim() ? entry.data.status.trim() : undefined;
      const staleAfter = typeof entry.data.stale_after === 'string' && entry.data.stale_after.trim() ? entry.data.stale_after.trim() : undefined;
      return {
        pageId,
        title: entry.data.title || pageId,
        ...(entry.data.description ? { description: entry.data.description } : {}),
        markdown: entry.body || '',
        ...(resource ? { resource } : {}),
        ...(citations ? { citations } : {}),
        ...(pendingCandidates !== undefined ? { pendingCandidates } : {}),
        ...(status ? { status } : {}),
        ...(staleAfter ? { staleAfter } : {}),
      };
    });

  return {
    async readSnapshot() {
      return { revision, pages };
    },
  };
}
