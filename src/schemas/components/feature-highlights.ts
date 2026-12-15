import { z } from 'zod';
import { addUniqueIdIssues, ComponentIdSchema, ItemIdSchema } from './shared';

export const FeatureHighlightIconSchema = z.enum([
  'truck',
  'rotate-ccw',
  'headphones',
  'shield-check',
  'credit-card',
  'award',
]);

export const FeatureHighlightItemSchema = z.object({
  id: ItemIdSchema,
  icon: FeatureHighlightIconSchema.default('shield-check').describe(
    'Trust icon identifier displayed alongside the highlight title',
  ),
  title: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .describe('Short value proposition label (e.g. Free Shipping, 30-Day Returns)'),
  description: z
    .string()
    .trim()
    .max(80)
    .default('')
    .describe('Optional short supporting note under the highlight title'),
});

export const FeatureHighlightsPropsSchema = z.object({
  items: z
    .array(FeatureHighlightItemSchema)
    .max(6)
    .superRefine((items, ctx) => addUniqueIdIssues(items, ctx, 'feature highlight'))
    .default([])
    .describe('List of store trust and service guarantees (up to 6 items)'),
});

export const FeatureHighlightsComponentSchema = z.object({
  id: ComponentIdSchema,
  type: z.literal('FeatureHighlights').describe('Store trust badges and service guarantees strip'),
  props: FeatureHighlightsPropsSchema,
});

export type FeatureHighlightIcon = z.infer<typeof FeatureHighlightIconSchema>;
export type FeatureHighlightItem = z.infer<typeof FeatureHighlightItemSchema>;
export type FeatureHighlightsProps = z.infer<typeof FeatureHighlightsPropsSchema>;
export type FeatureHighlightsComponent = z.infer<typeof FeatureHighlightsComponentSchema>;
