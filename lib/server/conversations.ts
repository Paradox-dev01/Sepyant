// ============================================================================
// [BACKEND] Shared helpers for the conversations API (saved chat history).
// The frontend works with Conversation objects (lib/qa-mock/conversations.ts);
// each one is a row in public.ai_conversations (id = client_id).
// Standalone chats use projectId 'proj-standalone' in the frontend and
// project_id = null in the database.
// ============================================================================

import { z } from 'zod';

export const STANDALONE_ID = 'proj-standalone';

export const ConversationInput = z.object({
  id: z.string().trim().min(1).max(100),
  projectId: z.string().max(100),
  projectName: z.string().max(300).optional(),
  title: z.string().trim().min(1).max(300),
  category: z.string().max(60).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  locked: z.boolean().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  messages: z.array(z.any()).max(2000),
});
export type ConversationInputT = z.infer<typeof ConversationInput>;

/** 'proj-standalone' -> null; a real project id -> itself; anything else -> invalid */
export function toProjectId(projectId: string): { ok: true; value: string | null } | { ok: false } {
  if (projectId === STANDALONE_ID) return { ok: true, value: null };
  return z.guid().safeParse(projectId).success ? { ok: true, value: projectId } : { ok: false };
}

/** Drops repeated messages (same id), keeping the first one. */
export function uniqueMessages(messages: any[]): any[] {
  const seen = new Set<string>();
  return messages.filter((m) => {
    const id = m && typeof m.id === 'string' ? m.id : null;
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function toRow(c: ConversationInputT) {
  return {
    title: c.title,
    messages_json: uniqueMessages(c.messages),
    data: {
      category: c.category ?? 'Test Cases',
      pinned: !!c.pinned,
      archived: !!c.archived,
      locked: !!c.locked,
      projectName: c.projectName ?? '',
    },
  };
}

export function rowToConversation(row: any, projectNames: Map<string, string>) {
  const d = row.data || {};
  return {
    id: row.client_id,
    projectId: row.project_id ?? STANDALONE_ID,
    projectName: row.project_id ? projectNames.get(row.project_id) || d.projectName || 'Project' : 'Standalone',
    title: row.title,
    category: d.category || 'Test Cases',
    pinned: !!d.pinned,
    archived: !!d.archived,
    locked: !!d.locked,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messages: Array.isArray(row.messages_json) ? uniqueMessages(row.messages_json) : [],
  };
}
