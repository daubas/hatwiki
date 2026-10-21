import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';
import { wikiLoaderOptions } from './lib/wikiLoader.ts';
import { localLibraries } from './lib/localLibraries.ts';

const schema = z.object({
    type: z.string(),
    title: z.string(),
    description: z.string().optional(),
    summary: z.string().optional(),
    okf_version: z.string().optional(),
    id: z.string().optional(),
    status: z.string().optional(),
    stale_after: z.string().optional(),
    resource: z.string().optional(),
    tags: z.array(z.string()).optional(),
    visibility: z.enum(['public', 'private']).optional(),
    pendingCandidates: z.number().int().nonnegative().optional(),
    sources: z.array(z.object({
      id: z.string().optional(),
      resource: z.string().optional(),
      uri: z.string().optional(),
      title: z.string().optional(),
      author: z.string().optional(),
    })).optional(),
  }).transform((data) => ({
    ...data,
    description: data.description ?? data.summary,
  }));

export const collections = process.env.HATWIKI_LOCAL_MULTI === '1'
  ? Object.fromEntries(localLibraries.flatMap((library) => [
    [library.id, defineCollection({ loader: glob(wikiLoaderOptions(library.directory)), schema })],
    [`${library.id}-home`, defineCollection({ loader: glob({ base: library.directory, pattern: '{index,log}.md' }) })],
  ]))
  : { wiki: defineCollection({ loader: glob(wikiLoaderOptions(process.env.HATWIKI_WIKI_DIR)), schema }) };
