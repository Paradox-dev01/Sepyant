'use client';

// ============================================================================
// [BACKEND] One place that decides where each list comes from:
//   - DEV_BYPASS (npm run dev with NEXT_PUBLIC_DEV_BYPASS_AUTH=1): the
//     original browser mock store, exactly as before.
//   - Normal sign-in: the real database through the API routes.
// Screens call these hooks instead of useMockStore(<KEY>, <SEED>).
// ============================================================================

import { DEV_BYPASS } from '@/lib/dev-bypass';
import { useMockStore } from '@/lib/mock-store';
import { useSyncedList } from '@/lib/synced-list';
import { DOCUMENTS_KEY, DOCUMENTS_SEED, type QaDocument } from '@/lib/qa-mock/documents';
import { NOTIFICATIONS_KEY, NOTIFICATIONS_SEED, type MockNotification } from '@/lib/qa-mock/notifications';
import { CONVERSATIONS_KEY, CONVERSATIONS_SEED, type Conversation } from '@/lib/qa-mock/conversations';

type Setter<T> = (update: T[] | ((prev: T[]) => T[])) => void;

/** QA documents (bug reports, reports, generated docs, and real test plans). */
export function useDocuments(): [QaDocument[], Setter<QaDocument>, { loaded: boolean }] {
  const [mock, setMock] = useMockStore<QaDocument[]>(DOCUMENTS_KEY, DOCUMENTS_SEED);
  const [real, setReal, meta] = useSyncedList<QaDocument>('/api/documents', { enabled: !DEV_BYPASS, itemsKey: 'documents' });
  return DEV_BYPASS ? [mock, setMock, { loaded: true }] : [real, setReal, { loaded: meta.loaded }];
}

/** The signed-in user's notifications (sidebar bell). */
export function useNotifications(): [MockNotification[], Setter<MockNotification>] {
  const [mock, setMock] = useMockStore<MockNotification[]>(NOTIFICATIONS_KEY, NOTIFICATIONS_SEED);
  const [real, setReal] = useSyncedList<MockNotification>('/api/notifications', { enabled: !DEV_BYPASS, itemsKey: 'notifications', refreshMs: 30000 });
  return DEV_BYPASS ? [mock, setMock] : [real, setReal];
}

/** Saved chat history (project chats and standalone chats). */
export function useConversations(): [Conversation[], Setter<Conversation>, { loaded: boolean }] {
  const [mock, setMock] = useMockStore<Conversation[]>(CONVERSATIONS_KEY, CONVERSATIONS_SEED);
  const [real, setReal, meta] = useSyncedList<Conversation>('/api/conversations', { enabled: !DEV_BYPASS, itemsKey: 'conversations' });
  return DEV_BYPASS ? [mock, setMock, { loaded: true }] : [real, setReal, { loaded: meta.loaded }];
}
