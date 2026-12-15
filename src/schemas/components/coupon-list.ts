import { z } from 'zod';
import { addUniqueIdIssues, ComponentIdSchema, ItemIdSchema } from './shared';

const COUPON_CODE_PATTERN = /^[A-Z0-9_-]+$/;

export const CouponItemSchema = z.object({
  id: ItemIdSchema,
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .regex(COUPON_CODE_PATTERN, 'Coupon code must contain uppercase letters, numbers, "_" or "-"')
    .describe('Uppercase promotional code customers copy or claim (e.g. SUMMER20)'),
  discountText: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .describe('Primary discount badge text (e.g. $20 OFF or 15% OFF)'),
  conditionText: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .describe('Minimum spend or eligibility rule (e.g. Min $100)'),
});

export const CouponListPropsSchema = z.object({
  title: z
    .string()
    .trim()
    .max(60)
    .default('領取優惠券')
    .describe('Optional heading displayed above the coupon cards'),
  ctaText: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .default('立即領取')
    .describe('Button label shown on each coupon card'),
  coupons: z
    .array(CouponItemSchema)
    .max(6)
    .superRefine((coupons, ctx) => addUniqueIdIssues(coupons, ctx, 'coupon'))
    .default([])
    .describe('List of claimable promotional coupons (up to 6 items)'),
});

export const CouponListComponentSchema = z.object({
  id: ComponentIdSchema,
  type: z.literal('CouponList').describe('Promotional coupon strip or list component'),
  props: CouponListPropsSchema,
});

export type CouponItem = z.infer<typeof CouponItemSchema>;
export type CouponListProps = z.infer<typeof CouponListPropsSchema>;
export type CouponListComponent = z.infer<typeof CouponListComponentSchema>;
