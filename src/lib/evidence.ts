import { isStale } from './contracts.ts';
import { isPublicPagePath } from './collectionProjection.ts';

/**
 * F5／F12：「證據與缺口」卡。只吃目前檢視版本的 Markdown 與 frontmatter，不依賴 D1。
 * 分抽屜採 fail closed：看不出可公開查證的來源一律當私人抽屜，且不輸出原始 `resource` 字串。
 */
export type EvidenceInputSource = {
  id: string;
  resource: string;
  title?: string;
  access?: string;
  summary?: string;
};

export type EvidenceSource =
  | { drawer: 'public'; id: string; title: string; href: string; external: boolean; summary?: string }
  | { drawer: 'private'; id: string; title: string; summary?: string };

export type EvidenceCard = {
  status?: string;
  staleAfter?: string;
  stale: boolean;
  publicSources: EvidenceSource[];
  privateSources: EvidenceSource[];
  /** Open Gaps 區塊的 Markdown（不含標題）；沒有這個區塊時是空字串。 */
  openGaps: string;
};

const WIKI_DIRECTORIES = new Set([
  'concepts', 'entities', 'methods', 'guides', 'comparisons', 'experiments', 'models', 'prompts',
  'workflows', 'cases', 'facts', 'sources', 'research', 'questions', 'platforms', 'metrics', 'strategies',
]);

const PUBLIC_ACCESS = new Set(['', 'public', 'open']);

const LOCAL_HOST = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)|\.(local|internal|lan|ts\.net)$/i;

function canonicalResourceKey(resource: string): string {
  const trimmed = resource.trim();
  try {
    return new URL(trimmed).toString();
  } catch {
    return trimmed;
  }
}

function externalUrl(resource: string): string | undefined {
  if (!/^https?:\/\//i.test(resource)) return undefined;
  try {
    const url = new URL(resource);
    if (url.username || url.password || LOCAL_HOST.test(url.hostname)) return undefined;
    return url.toString() === `${resource}/` ? resource : url.toString();
  } catch {
    return undefined;
  }
}

function wikiPageHref(resource: string): string | undefined {
  if (!resource.startsWith('/') || !resource.endsWith('.md')) return undefined;
  const pageId = resource.slice(1, -3);
  const segments = pageId.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return undefined;
  const known = segments.length === 1 ? segments[0] === 'overview' : WIKI_DIRECTORIES.has(segments[0]);
  return known && isPublicPagePath(pageId) ? `/wiki/${segments.map(encodeURIComponent).join('/')}` : undefined;
}

/** 本機路徑與 `file:` 之類的字串不能經由標題或摘要漏出去。 */
function controlledText(value: string | undefined): string | undefined {
  const text = value?.trim();
  if (!text || text === '>' || text === '|') return undefined;
  return /~\/|\bfile:|\/(Users|home|raw|extracted)\/|(^|[^A-Za-z])[A-Za-z]:\\/i.test(text) ? undefined : text;
}

export function classifyEvidenceSource(source: EvidenceInputSource): EvidenceSource {
  const resource = source.resource.trim();
  const summary = controlledText(source.summary);
  if (PUBLIC_ACCESS.has(source.access?.trim().toLowerCase() ?? '')) {
    const external = externalUrl(resource);
    const href = external ?? wikiPageHref(resource);
    if (href) {
      return {
        drawer: 'public',
        id: source.id,
        title: source.title?.trim() || (external ? resource : source.id),
        href,
        external: Boolean(external),
        ...(summary ? { summary } : {}),
      };
    }
  }
  return { drawer: 'private', id: source.id, title: controlledText(source.title) ?? source.id, ...(summary ? { summary } : {}) };
}

const GAP_HEADING = /還沒(有)?證明|尚未證明|證據缺口|open\s+gaps?/i;

/** 取出「目前證據還沒證明什麼／Open Gaps」標題底下的內容，到同級或更高級標題為止。 */
export function extractOpenGaps(markdown: string): string {
  const collected: string[] = [];
  let fence: string | null = null;
  let capturing = 0;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^\s*(```|~~~)/.exec(line)?.[1];
    if (marker) fence = fence === null ? marker : fence === marker ? null : fence;
    const heading = fence === null && !marker ? /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line) : null;
    if (heading) {
      const level = heading[1].length;
      if (capturing && level <= capturing) capturing = 0;
      if (!capturing && level >= 2 && GAP_HEADING.test(heading[2])) {
        capturing = level;
        if (collected.length) collected.push('');
        continue;
      }
    }
    if (capturing) collected.push(line);
  }
  return collected.join('\n').trim();
}

export function buildEvidenceCard(
  page: {
    markdown: string;
    status?: string;
    staleAfter?: string;
    citations?: EvidenceInputSource[];
    /** 頁面本身的公開 canonical URL。 */
    resource?: string;
  },
  today?: string,
): EvidenceCard {
  const citations = [...(page.citations ?? [])];
  if (page.resource) {
    const pageKey = canonicalResourceKey(page.resource);
    if (!citations.some((source) => source.resource && canonicalResourceKey(source.resource) === pageKey)) {
      citations.unshift({ id: 'canonical', resource: page.resource });
    }
  }
  const sources = citations.map(classifyEvidenceSource);
  return {
    ...(page.status ? { status: page.status } : {}),
    ...(page.staleAfter ? { staleAfter: page.staleAfter } : {}),
    stale: isStale(page.staleAfter, today),
    publicSources: sources.filter((source) => source.drawer === 'public'),
    privateSources: sources.filter((source) => source.drawer === 'private'),
    openGaps: extractOpenGaps(page.markdown),
  };
}
