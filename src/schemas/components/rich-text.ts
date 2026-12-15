import { z } from 'zod';
import { ActionHrefSchema, ComponentIdSchema, TextAlignSchema } from './shared';

export const RichTextPropsSchema = z.object({
  eyebrow: z
    .string()
    .trim()
    .max(40)
    .default('')
    .describe('Optional uppercase eyebrow badge rendered above the main heading'),
  title: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .default('精選系列故事')
    .describe('Editorial section headline'),
  body: z
    .string()
    .trim()
    .max(600)
    .default('')
    .describe('Editorial body copy supporting campaign storytelling'),
  textAlign: TextAlignSchema.default('center').describe(
    'Horizontal text alignment for the editorial block',
  ),
  primaryCtaText: z
    .string()
    .trim()
    .max(24)
    .default('')
    .describe('Optional primary button label; leave empty to hide the button'),
  primaryCtaHref: ActionHrefSchema.default('#').describe('Destination link for the primary button'),
  secondaryCtaText: z
    .string()
    .trim()
    .max(24)
    .default('')
    .describe('Optional secondary button label; leave empty to hide the button'),
  secondaryCtaHref: ActionHrefSchema.default('#').describe(
    'Destination link for the secondary button',
  ),
});

export const RichTextComponentSchema = z.object({
  id: ComponentIdSchema,
  type: z.literal('RichText').describe('Editorial copy and announcement section'),
  props: RichTextPropsSchema,
});

export type RichTextProps = z.infer<typeof RichTextPropsSchema>;
export type RichTextComponent = z.infer<typeof RichTextComponentSchema>;
