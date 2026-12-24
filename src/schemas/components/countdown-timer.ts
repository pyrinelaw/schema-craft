import { z } from 'zod';
import { ComponentIdSchema, DEFAULT_ENDS_AT, IsoDateTimeSchema } from './shared';

export const CountdownTimerPropsSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .default('SALE ENDS SOON')
    .describe('Short headline rendered above the countdown digits'),
  subtitle: z
    .string()
    .trim()
    .max(120)
    .default('')
    .describe('Optional supporting caption below the timer'),
  endsAt: IsoDateTimeSchema.default(DEFAULT_ENDS_AT).describe(
    'Target ISO 8601 end timestamp for the countdown',
  ),
  expiredText: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .default('活動已結束')
    .describe('Fallback message displayed once the countdown reaches zero'),
  showSeconds: z
    .boolean()
    .default(true)
    .describe('Whether to display the seconds counter unit'),
});

export const CountdownTimerComponentSchema = z.object({
  id: ComponentIdSchema,
  type: z.literal('CountdownTimer').describe('Standalone campaign countdown timer block'),
  props: CountdownTimerPropsSchema,
});

export type CountdownTimerProps = z.infer<typeof CountdownTimerPropsSchema>;
export type CountdownTimerComponent = z.infer<typeof CountdownTimerComponentSchema>;
