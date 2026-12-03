// ============================================================================
// Zod schemas for the gateway HTTP API
// ============================================================================
// Hard caps here are generous sanity bounds; the gateway's configurable
// InputLimits enforce the deployment-specific limits (mapped to 400/413).
// ============================================================================

import { z } from 'zod';
import { AI_TASK_TYPES } from '../core/types';

/** Generous transport-level sanity caps (gateway limits refine these). */
const MAX_PROMPT = 200_000;
const MAX_SYSTEM = 100_000;
const MAX_IMAGE_BASE64 = 20_000_000;

export const taskTypeSchema = z.enum(AI_TASK_TYPES);

export const imageInputSchema = z.object({
  base64: z.string().min(1).max(MAX_IMAGE_BASE64),
  mediaType: z.string().regex(/^image\/[a-z0-9.+-]+$/i, 'must be an image/* media type').max(100),
});

export const routingOverrideSchema = z.object({
  providerId: z.string().min(1).max(200),
  model: z.string().min(1).max(200),
});

const baseRequest = {
  taskType: taskTypeSchema,
  prompt: z.string().min(1, 'prompt is required').max(MAX_PROMPT),
  systemPrompt: z.string().max(MAX_SYSTEM).optional(),
  image: imageInputSchema.optional(),
  temperature: z.number().min(0).max(2).optional(),
  override: routingOverrideSchema.optional(),
  /** Convenience field; the Idempotency-Key header takes precedence. */
  idempotencyKey: z.string().min(8).max(200).optional(),
};

export const chatRequestSchema = z.object(baseRequest);

export const generateRequestSchema = z.object({
  ...baseRequest,
  /** Short shape description embedded into the prompt (max 4k chars). */
  schemaHint: z.string().max(4_000).optional(),
});

export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type GenerateRequest = z.infer<typeof generateRequestSchema>;

/** Flatten a ZodError into safe, client-presentable validation details. */
export function zodIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
}
