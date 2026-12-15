import { z } from 'zod';
import {
  addUniqueIdIssues,
  BaseProductItemSchema,
  COMPARE_AT_PRICE_ERROR,
  ComponentIdSchema,
  hasValidCompareAtPrice,
} from './shared';

export const ProductGridItemSchema = BaseProductItemSchema.extend({
  rating: z
    .number()
    .min(0)
    .max(5)
    .nullable()
    .default(null)
    .describe('Optional average star rating between 0 and 5'),
  reviewCount: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .default(null)
    .describe('Optional total number of customer reviews'),
}).refine(hasValidCompareAtPrice, COMPARE_AT_PRICE_ERROR);

export const ProductGridColumnsSchema = z.union([z.literal(2), z.literal(3), z.literal(4)]);

export const ProductGridPropsSchema = z.object({
  title: z
    .string()
    .trim()
    .max(60)
    .default('精選商品')
    .describe('Optional section heading above the product grid'),
  columns: ProductGridColumnsSchema.default(2).describe(
    'Number of grid columns on desktop viewports (2, 3, or 4)',
  ),
  ctaText: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .default('加入購物車')
    .describe('Action button label displayed on each product card'),
  items: z
    .array(ProductGridItemSchema)
    .max(12)
    .superRefine((items, ctx) => addUniqueIdIssues(items, ctx, 'product'))
    .default([])
    .describe('List of products to render in the grid (up to 12 items)'),
});

export const ProductGridComponentSchema = z.object({
  id: ComponentIdSchema,
  type: z.literal('ProductGrid').describe('Responsive e-commerce product grid component'),
  props: ProductGridPropsSchema,
});

export type ProductGridItem = z.infer<typeof ProductGridItemSchema>;
export type ProductGridColumns = z.infer<typeof ProductGridColumnsSchema>;
export type ProductGridProps = z.infer<typeof ProductGridPropsSchema>;
export type ProductGridComponent = z.infer<typeof ProductGridComponentSchema>;
