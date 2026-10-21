import { getCollection } from 'astro:content';
import { localLibraries, namespaceLibraryEntries } from './localLibraries.ts';

export const isLocalMultiWiki = import.meta.env.HATWIKI_LOCAL_MULTI === '1';

export async function getWikiEntries() {
  if (!isLocalMultiWiki) return getCollection('wiki');
  return (await Promise.all(localLibraries.map(async (library) => {
    const entries = await getCollection(library.id);
    return namespaceLibraryEntries(library.id, entries);
  }))).flat();
}
