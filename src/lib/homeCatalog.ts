import { libraryForPage } from './localLibraries.ts';
import type { WikiIndexItem } from './wikiIndex.ts';

function groupKeyOf(id: string): string {
  const library = libraryForPage(id);
  if (library) id = id.slice(library.id.length + 1);
  const slashIndex = id.indexOf('/');
  return slashIndex === -1 ? 'root' : id.slice(0, slashIndex);
}

export function sortByTitle(items: WikiIndexItem[]): WikiIndexItem[] {
  return [...items].sort((a, b) => a.title.localeCompare(b.title, 'zh-Hant'));
}

export function sortByDate(items: WikiIndexItem[]): WikiIndexItem[] {
  return [...items].sort((a, b) => {
    const dateA = a.createdAt ?? '';
    const dateB = b.createdAt ?? '';
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.title.localeCompare(b.title, 'zh-Hant');
  });
}

export function groupWikiIndexByType(
  items: WikiIndexItem[],
  order: string[],
  sortBy: 'title' | 'date' = 'title',
): Array<{ group: string; items: WikiIndexItem[] }> {
  const sorter = sortBy === 'date' ? sortByDate : sortByTitle;
  const buckets = new Map<string, WikiIndexItem[]>();
  for (const item of items) {
    const group = groupKeyOf(item.id);
    const bucket = buckets.get(group);
    if (bucket) bucket.push(item);
    else buckets.set(group, [item]);
  }

  const result: Array<{ group: string; items: WikiIndexItem[] }> = [];
  for (const group of order) {
    const bucket = buckets.get(group);
    if (!bucket) continue;
    result.push({ group, items: sorter(bucket) });
    buckets.delete(group);
  }

  const remaining = [...buckets.keys()].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  for (const group of remaining) {
    result.push({ group, items: sorter(buckets.get(group)!) });
  }

  return result;
}
