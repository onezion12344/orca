import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** `botSidebarView` in ui.set: the Bots section's sort, display and filters. */
export const BotSidebarViewParam = lazyZodSchema(() =>
  z.object({
    sortBy: z.enum(['manual', 'smart', 'recent', 'name']),
    hidePausedBots: z.boolean(),
    // Optional: a client from before it sends none.
    hideSleepingBots: z.boolean().optional(),
    hideSharedBots: z.boolean().optional(),
    hidePoppedOutBots: z.boolean().optional(),
    workerDisplay: z
      .object({
        projectBadge: z.boolean(),
        projectName: z.boolean(),
        agentIcon: z.boolean(),
        timestamp: z.boolean(),
        status: z.boolean()
      })
      .optional(),
    hideSleepingWorkers: z.boolean()
  })
)

/** `botListLayout` in ui.set: the Bots section's sidebar-only groups, folds and hidden bots. */
export const BotListLayoutParam = lazyZodSchema(() =>
  z.object({
    groups: z
      .array(
        z.object({
          id: z.string().min(1),
          name: z.string().min(1),
          // Optional: a client from before folds sends none.
          collapsed: z.boolean().optional()
        })
      )
      .max(50),
    // Optional: a client from before groups sends neither.
    botGroups: z.record(z.string(), z.string()).optional(),
    hiddenBotKeys: z.array(z.string()).optional(),
    showHidden: z.boolean().optional()
  })
)

/** `botItemActivityMarks` in ui.set: Activity's per-item marks, in each bot's event-id space. */
export const BotItemActivityMarksParam = lazyZodSchema(() =>
  z.record(
    z.string(),
    z
      .object({
        seen: z.number().optional(),
        cleared: z.number().optional(),
        unread: z.number().optional()
      })
      .strict()
  )
)
