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

export async function getLibraryHome(libraryId: string) {
  const entries = await getCollection(`${libraryId}-home`);
  return {
    index: entries.find((entry) => entry.id === 'index')?.body ?? '',
    log: entries.find((entry) => entry.id === 'log')?.body ?? '',
  };
}
