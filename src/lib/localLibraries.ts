import { normalizeMarkdownTarget, resolveLink } from './wikiLinks.ts';
import type { CollectionEntry } from './collectionProjection.ts';

export const localLibraries = [
  { id: 'aiark', title: 'AI Ark LLM Wiki', description: 'AI、Agent、評測與知識工作流', directory: '../../knowledge/aiark-llm-wiki' },
  { id: 'filmmaking', title: 'AIGC 影視製作', description: '劇本、分鏡、生成模型、聲音與剪輯', directory: '../../knowledge/aigc-filmmaking-okf-kb' },
];

export function libraryForPage(pageId: string) {
  return localLibraries.find((library) => pageId.startsWith(`${library.id}/`));
}

export function namespaceLibraryEntries(libraryId: string, entries: CollectionEntry[]): CollectionEntry[] {
  const pages = entries.map((entry) => ({ pageId: entry.id }));
  const wikiTarget = (target: string) => {
    const resolution = resolveLink(target.replace(/^\//, '').replace(/\.md$/, ''), pages);
    return `${libraryId}/${resolution.pageId ?? target.replace(/^\//, '').replace(/\.md$/, '')}`;
  };
  return entries.map((entry) => ({
    ...entry,
    id: `${libraryId}/${entry.id}`,
    // Keep examples intact; only rewrite links in prose, within their source library.
    body: (entry.body ?? '').split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g).map((part, index) => index % 2 ? part : part
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => `[[${wikiTarget(target.trim())}|${label ?? target}]]`)
      .replace(/(?<!!)\[([^\]]*)\]\(([^\s)]+\.md)([?#][^\s)]*)?\)/g, (match, label, target, suffix = '') => {
        const normalized = normalizeMarkdownTarget(target, entry.id);
        return normalized ? `[${label}](/${libraryId}/${normalized}.md${suffix})` : match;
      })).join(''),
    data: {
      ...entry.data,
      sources: Array.isArray(entry.data.sources) ? entry.data.sources.map((source) => {
        if (!source || typeof source !== 'object') return source;
        const record = source as Record<string, unknown>;
        const resource = record.resource;
        if (typeof resource !== 'string' || !resource.startsWith('/') || !resource.endsWith('.md')) return source;
        const normalized = normalizeMarkdownTarget(resource, entry.id);
        return normalized ? { ...record, resource: `/${libraryId}/${normalized}.md` } : source;
      }) : entry.data.sources,
    },
  }));
}

export function filterLibrary<T extends { id: string }>(pages: T[], library: string): T[] {
  return library ? pages.filter((page) => page.id.startsWith(`${library}/`)) : pages;
}
