import { z } from 'zod';
import {
  ActionHrefSchema,
  ComponentIdSchema,
  DEFAULT_BANNER_IMAGE_URL,
  HttpUrlSchema,
  IsoDateTimeSchema,
  TextAlignSchema,
} from './shared';

export const BannerPropsSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .default('SUMMER FLASH SALE')
    .describe('Main hero headline text (1-60 characters)'),
  subtitle: z
    .string()
    .trim()
    .max(120)
    .default('')
    .describe('Optional supporting copy displayed beneath the headline'),
  imageUrl: HttpUrlSchema.default(DEFAULT_BANNER_IMAGE_URL).describe(
    'Hero background image URL (http or https)',
  ),
  ctaText: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .default('立即選購')
    .describe('Primary call-to-action button label'),
  ctaHref: ActionHrefSchema.default('#').describe(
    'Destination URL or anchor when clicking the CTA button',
  ),
  textAlign: TextAlignSchema.default('center').describe(
    'Horizontal alignment of headline and CTA content',
  ),
  endsAt: IsoDateTimeSchema.nullable()
    .default(null)
    .describe('Optional ISO 8601 end timestamp to show a live countdown badge on the banner'),
});

export const BannerComponentSchema = z.object({
  id: ComponentIdSchema,
  type: z.literal('Banner').describe('Hero promotional banner component'),
  props: BannerPropsSchema,
});

export type BannerProps = z.infer<typeof BannerPropsSchema>;
export type BannerComponent = z.infer<typeof BannerComponentSchema>;
