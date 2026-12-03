import { z } from 'zod';
import type { LayoutLeaf, LayoutNode, LayoutSplit } from './layout.js';
import { MAX_LAYOUT_DEPTH, MAX_SPLIT_RATIO, MIN_SPLIT_RATIO } from './layout.js';

export const paneIdSchema = z.string().regex(/^p_[0-9a-f]{12}$/);
export const workspaceIdSchema = z.string().regex(/^w_[0-9a-f]{12}$/);
export const splitIdSchema = z.string().regex(/^s_[0-9a-f]{12}$/);
export const paneIdListSchema = z.array(paneIdSchema).max(64);

export const workspaceNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(64, 'Name must be at most 64 characters')
  .regex(/^[^\u0000-\u001f\u007f]+$/, 'Name must not contain control characters');

export const layoutLeafSchema: z.ZodType<LayoutLeaf> = z.strictObject({
  type: z.literal('leaf'),
  paneId: paneIdSchema,
});

export const layoutSplitSchema: z.ZodType<LayoutSplit> = z.strictObject({
  type: z.literal('split'),
  id: splitIdSchema,
  axis: z.enum(['row', 'column']),
  ratio: z.number().min(MIN_SPLIT_RATIO).max(MAX_SPLIT_RATIO),
  children: z.tuple([z.lazy(() => layoutNodeSchema), z.lazy(() => layoutNodeSchema)]),
});

export const layoutNodeSchema: z.ZodType<LayoutNode> = z
  .lazy(() => z.union([layoutLeafSchema, layoutSplitSchema]))
  .refine((node) => {
    let depth = 0;
    const visit = (current: LayoutNode, currentDepth: number): number => {
      depth = Math.max(depth, currentDepth);
      if (current.type === 'leaf') {
        return currentDepth;
      }
      return Math.max(visit(current.children[0], currentDepth + 1), visit(current.children[1], currentDepth + 1));
    };
    visit(node, 1);
    return depth <= MAX_LAYOUT_DEPTH;
  }, 'Layout is too deeply nested');

export const workspaceSchema = z.strictObject({
  id: workspaceIdSchema,
  name: workspaceNameSchema,
  layout: layoutNodeSchema,
  focusedPaneId: paneIdSchema,
});

export type Workspace = z.infer<typeof workspaceSchema>;

export const sessionStatusSchema = z.enum(['running', 'exited', 'stopped']);
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

export const paneSessionStateSchema = z.strictObject({
  status: sessionStatusSchema,
  exitCode: z.number().int().nullable(),
  signal: z.number().int().nullable(),
});
export type PaneSessionState = z.infer<typeof paneSessionStateSchema>;

export const persistedStateSchema = z.strictObject({
  version: z.literal(1),
  workspaceSeq: z.number().int().min(1),
  activeWorkspaceId: workspaceIdSchema,
  workspaces: z.array(workspaceSchema).min(1).max(50),
});
export type PersistedState = z.infer<typeof persistedStateSchema>;

export const paneStatesSchema = z.record(paneIdSchema, paneSessionStateSchema);

export const stateResponseSchema = z.strictObject({
  workspaces: z.array(workspaceSchema).min(1),
  activeWorkspaceId: workspaceIdSchema,
  paneStates: paneStatesSchema,
});
export type StateResponse = z.infer<typeof stateResponseSchema>;

export const loginRequestSchema = z.strictObject({
  secret: z.string().min(1).max(512),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const loginResponseSchema = z.strictObject({
  csrfToken: z.string().min(16),
  expiresAt: z.number().int(),
});
export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const sessionInfoSchema = z.discriminatedUnion('authenticated', [
  z.strictObject({ authenticated: z.literal(false) }),
  z.strictObject({ authenticated: z.literal(true), csrfToken: z.string().min(16) }),
]);
export type SessionInfo = z.infer<typeof sessionInfoSchema>;

export const errorResponseSchema = z.strictObject({ error: z.string() });
export const okResponseSchema = z.strictObject({ ok: z.literal(true) });

export const createWorkspaceRequestSchema = z.strictObject({
  name: workspaceNameSchema.optional(),
});
export type CreateWorkspaceRequest = z.infer<typeof createWorkspaceRequestSchema>;

export const renameWorkspaceRequestSchema = z.strictObject({
  name: workspaceNameSchema,
});
export type RenameWorkspaceRequest = z.infer<typeof renameWorkspaceRequestSchema>;

export const splitPaneRequestSchema = z.strictObject({
  paneId: paneIdSchema,
  axis: z.enum(['row', 'column']),
});
export type SplitPaneRequest = z.infer<typeof splitPaneRequestSchema>;

export const closePaneRequestSchema = z.strictObject({
  focusedPaneId: paneIdSchema.optional(),
});
export type ClosePaneRequest = z.infer<typeof closePaneRequestSchema>;

export const focusPaneRequestSchema = z.strictObject({
  paneId: paneIdSchema,
});
export type FocusPaneRequest = z.infer<typeof focusPaneRequestSchema>;

export const setRatioRequestSchema = z.strictObject({
  splitId: splitIdSchema,
  ratio: z.number().min(MIN_SPLIT_RATIO).max(MAX_SPLIT_RATIO),
});
export type SetRatioRequest = z.infer<typeof setRatioRequestSchema>;

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('takeover') }),
  z.strictObject({ type: z.literal('attach'), paneId: paneIdSchema }),
  z.strictObject({ type: z.literal('detach'), paneId: paneIdSchema }),
  z.strictObject({
    type: z.literal('input'),
    paneId: paneIdSchema,
    data: z.string().min(1).max(16_384),
  }),
  z.strictObject({
    type: z.literal('resize'),
    paneId: paneIdSchema,
    cols: z.number().int().min(20).max(500),
    rows: z.number().int().min(5).max(300),
  }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

export const snapshotMessageSchema = z.strictObject({
  type: z.literal('snapshot'),
  paneId: paneIdSchema,
  data: z.string().max(8_000_000),
  cols: z.number().int().min(20).max(500),
  rows: z.number().int().min(5).max(300),
  state: paneSessionStateSchema,
});

export const serverMessageSchema = z.discriminatedUnion('type', [
  snapshotMessageSchema,
  z.strictObject({ type: z.literal('output'), paneId: paneIdSchema, data: z.string().max(2_000_000) }),
  z.strictObject({ type: z.literal('exit'), paneId: paneIdSchema, state: paneSessionStateSchema }),
  z.strictObject({ type: z.literal('session-closed'), paneId: paneIdSchema }),
  z.strictObject({ type: z.literal('controller'), token: z.string().min(16).max(256) }),
  z.strictObject({ type: z.literal('takeover-required') }),
  z.strictObject({
    type: z.literal('error'),
    code: z.string().max(64),
    message: z.string().max(500),
    paneId: paneIdSchema.optional(),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

export interface SnapshotMessage {
  type: 'snapshot';
  paneId: string;
  data: string;
  cols: number;
  rows: number;
  state: PaneSessionState;
}

export interface OutputMessage {
  type: 'output';
  paneId: string;
  data: string;
}

export interface ExitMessage {
  type: 'exit';
  paneId: string;
  state: PaneSessionState;
}
