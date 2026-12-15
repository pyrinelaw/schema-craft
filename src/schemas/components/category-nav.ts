import { z } from 'zod';
import {
  ActionHrefSchema,
  addUniqueIdIssues,
  ComponentIdSchema,
  HttpUrlSchema,
  ItemIdSchema,
} from './shared';

export const CategoryIconSchema = z.enum([
  'sparkles',
  'tag',
  'shopping-bag',
  'shirt',
  'footprints',
  'glasses',
  'watch',
  'percent',
]);

export const CategoryNavItemSchema = z.object({
  id: ItemIdSchema,
  label: z
    .string()
    .trim()
    .min(1)
    .max(24)
    .describe('Short category pill or icon label (e.g. New In, Bags, Sale)'),
  href: ActionHrefSchema.default('#').describe(
    'Target link when tapping or clicking the category item',
  ),
  icon: CategoryIconSchema.default('tag').describe(
    'Icon key rendered inside the category chip on mobile layouts',
  ),
  imageUrl: HttpUrlSchema.nullable()
    .default(null)
    .describe('Optional category thumbnail image URL (http or https)'),
});

export const CategoryNavPropsSchema = z.object({
  title: z
    .string()
    .trim()
    .max(40)
    .default('')
    .describe('Optional heading above the category navigation bar'),
  categories: z
    .array(CategoryNavItemSchema)
    .max(10)
    .superRefine((categories, ctx) => addUniqueIdIssues(categories, ctx, 'category'))
    .default([])
    .describe('Ordered list of storefront category shortcuts (up to 10 items)'),
});

export const CategoryNavComponentSchema = z.object({
  id: ComponentIdSchema,
  type: z.literal('CategoryNav').describe('Storefront category navigation strip'),
  props: CategoryNavPropsSchema,
});

export type CategoryIcon = z.infer<typeof CategoryIconSchema>;
export type CategoryNavItem = z.infer<typeof CategoryNavItemSchema>;
export type CategoryNavProps = z.infer<typeof CategoryNavPropsSchema>;
export type CategoryNavComponent = z.infer<typeof CategoryNavComponentSchema>;
