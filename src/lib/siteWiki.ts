import { getCollection } from 'astro:content';

import { createCollectionProjection } from './collectionProjection.ts';
import { createPublicWiki } from './publicWiki.ts';

async function getProjection() {
  const entries = await getCollection('wiki');
  return createCollectionProjection('local-fixture', entries);
}

export async function getSiteWiki() {
  return createPublicWiki(await getProjection());
}

export async function getSiteSnapshot() {
  return (await getProjection()).readSnapshot();
}
