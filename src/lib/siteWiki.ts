import { getCollection } from 'astro:content';

import { createCollectionProjection } from './collectionProjection.ts';
import { createPublicWiki } from './publicWiki.ts';

async function getProjection() {
  const entries = await getCollection('wiki');
  return createCollectionProjection(import.meta.env.HATWIKI_BUILD_COMMIT_SHA, entries);
}

export async function getSiteWiki() {
  return createPublicWiki(await getProjection());
}

export async function getSiteSnapshot() {
  return (await getProjection()).readSnapshot();
}
