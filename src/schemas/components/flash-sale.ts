import { z } from 'zod';
import {
  ActionHrefSchema,
  addUniqueIdIssues,
  BaseProductItemSchema,
  COMPARE_AT_PRICE_ERROR,
  ComponentIdSchema,
  DEFAULT_ENDS_AT,
  hasValidCompareAtPrice,
  IsoDateTimeSchema,
} from './shared';

export const FlashSaleProductSchema = BaseProductItemSchema.refine(
  hasValidCompareAtPrice,
  COMPARE_AT_PRICE_ERROR,
);

export const FlashSalePropsSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .default('限時特賣')
    .describe('Section heading for the live flash sale strip'),
  badgeText: z
    .string()
    .trim()
    .min(1)
    .max(24)
    .default('FLASH SALE')
    .describe('Short urgency badge text displayed in the sale header'),
  endsAt: IsoDateTimeSchema.default(DEFAULT_ENDS_AT).describe(
    'ISO 8601 timestamp when the flash sale ends',
  ),
  claimedPercent: z
    .number()
    .min(0)
    .max(100)
    .default(0)
    .describe('Percentage of flash sale inventory already claimed (0-100)'),
  ctaText: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .default('立即搶購')
    .describe('Primary action button label for the flash sale offer'),
  ctaHref: ActionHrefSchema.default('#').describe(
    'Destination link when clicking the flash sale action button',
  ),
  products: z
    .array(FlashSaleProductSchema)
    .max(8)
    .superRefine((products, ctx) => addUniqueIdIssues(products, ctx, 'flash-sale product'))
    .default([])
    .describe('Featured discounted products included in the flash sale (up to 8 items)'),
});

export const FlashSaleComponentSchema = z.object({
  id: ComponentIdSchema,
  type: z.literal('FlashSale').describe('Live flash sale banner with countdown and featured deals'),
  props: FlashSalePropsSchema,
});

export type FlashSaleProduct = z.infer<typeof FlashSaleProductSchema>;
export type FlashSaleProps = z.infer<typeof FlashSalePropsSchema>;
export type FlashSaleComponent = z.infer<typeof FlashSaleComponentSchema>;
