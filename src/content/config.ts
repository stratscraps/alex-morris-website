import { defineCollection, z } from 'astro:content';

// Newsletter issues mirrored from Substack by scripts/sync-substack.mjs.
const writing = defineCollection({
  type: 'content',
  schema: z.object({
    title: z.string(),
    subtitle: z.string().default(''),
    date: z.coerce.date(),
    updated: z.coerce.date(),
    description: z.string().default(''),
    cover: z.string().nullable().default(null),
    tags: z.array(z.string()).default([]),
    wordcount: z.number().default(0),
    images: z.number().default(0),
    distinctImages: z.number().default(0),
    attachments: z.number().default(0),
    substackId: z.number(),
    substackUrl: z.string().url(),
  }),
});

export const collections = { writing };
