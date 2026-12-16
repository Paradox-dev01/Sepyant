'use client';

// ============================================================================
// [SEPYANT 2.3] Welcome screen — the calm, AI-first landing surface.
//
// A greeting and a composer, nothing else: dashboards moved to /projects/all
// and project creation to /projects/new (both reachable from the sidebar).
// The composer starts a STANDALONE conversation — it is created lazily on the
// first message, so clicking "New chat" never piles empty rows into the
// sidebar Chats section. After the simulated reply lands the thread opens at
// /conversations/<id>, which preserves the full message history.
// ============================================================================

import { useEffect, useRef, useState } from 'react';
import { useConversations } from '@/lib/real-data';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import { useRouter } from 'next/navigation';
import { SendHorizontal, Sparkles } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import AppShell from '@/components/shell/AppShell';
import { Button } from '@/components/shell/bits';
import { toast } from '@/components/shell/Toast';
import { uid, useMockStore } from '@/lib/mock-store';
import { CURRENT_AI_SETUP } from '@/lib/ai/model-info';
import {
  CONVERSATIONS_KEY,
  CONVERSATIONS_SEED,
  STANDALONE_PROJECT,
  mockReply,
  type Conversation,
} from '@/lib/qa-mock/conversations';
import {
  RESOURCES_KEY,
  RESOURCES_SEED,
  type ComposerAttachment,
  type ProjectResource,
} from '@/lib/qa-mock/resources';
import ResourceBar, { createAttachmentsFromFiles } from '@/components/workspace/composer/ResourceBar';

/** Pretty display label for the configured default model (composer pill). */
function modelDisplayLabel(): string {
  const raw = CURRENT_AI_SETUP.model.split('/')[1] || CURRENT_AI_SETUP.model;
  const base = raw.replace(/:free$/i, '').replace(/-/g, ' ');
  return base.charAt(0).toUpperCase() + base.slice(1);
}

export default function WelcomeScreen({
  userEmail,
  projects,
}: {
  userEmail: string;
  projects: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [, setConversations] = useConversations();
  // Standalone attachments can be saved into the "Standalone" resource bucket —
  // the same bucket a standalone conversation thread saves into.
  const [, setResourceMap] = useMockStore<Record<string, ProjectResource[]>>(RESOURCES_KEY, RESOURCES_SEED);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [thinking, setThinking] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const timerRef = useRef<number | null>(null);

  // Cleanup the simulated-reply timer on unmount.
  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const uploading = attachments.some((a) => a.kind === 'file' && a.status === 'uploading');
  const hasContext = draft.trim().length > 0 || attachments.some((a) => a.status !== 'error');
  const canSend = !thinking && !uploading && hasContext;

  function send() {
    const text = draft.trim();
    const ready = attachments.filter((a) => a.status !== 'error');
    if (!canSend || (!text && ready.length === 0)) return;
    const now = new Date().toISOString();
    const attSnapshot = ready.map((a) => ({ name: a.name, kind: a.kind }));
    // Lazily create the standalone conversation here — the first message names
    // it, exactly like the workspace auto-names "New conversation".
    const conv: Conversation = {
      id: uid('conv'),
      projectId: STANDALONE_PROJECT.id,
      projectName: STANDALONE_PROJECT.name,
      title: text ? (text.length > 48 ? `${text.slice(0, 48)}…` : text) : 'New chat',
      category: 'Test Cases',
      pinned: false,
      archived: false,
      locked: false,
      createdAt: now,
      updatedAt: now,
      messages: [
        {
          id: uid('m'),
          role: 'user',
          content: text || 'Generate from the attached context.',
          at: now,
          attachments: attSnapshot.length ? attSnapshot : undefined,
        },
      ],
    };
    if (!DEV_BYPASS) {
      // [BACKEND] Real mode: save the chat with its (sample) reply in one go
      // and open it right away, so leaving the page can't lose the reply.
      const reply = mockReply('Test Cases', conv.title, text, attSnapshot.map((a) => a.name));
      const at = new Date().toISOString();
      setConversations((prev) => [
        { ...conv, messages: [...conv.messages, { id: uid('m'), role: 'assistant' as const, content: reply.content, at, meta: reply.meta }], updatedAt: at },
        ...prev,
      ]);
      setDraft('');
      setAttachments([]);
      router.push(`/conversations/${conv.id}`);
      return;
    }
    setConversations((prev) => [conv, ...prev]);
    setDraft('');
    setAttachments([]);
    setThinking(true);
    // Simulated assistant reply (demo-honest, labeled below the composer);
    // once it lands we open the thread with the full history.
    timerRef.current = window.setTimeout(() => {
      const reply = mockReply('Test Cases', conv.title, text, attSnapshot.map((a) => a.name));
      const at = new Date().toISOString();
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conv.id
            ? { ...c, messages: [...c.messages, { id: uid('m'), role: 'assistant' as const, content: reply.content, at, meta: reply.meta }], updatedAt: at }
            : c
        )
      );
      setThinking(false);
      router.push(`/conversations/${conv.id}`);
    }, 1100);
  }

  function saveAttachmentAsStandalone(localId: string) {
    const att = attachments.find((a) => a.localId === localId);
    if (att && att.kind === 'file') {
      const resource: ProjectResource = {
        id: uid('res'),
        projectId: STANDALONE_PROJECT.id,
        kind: 'file',
        name: att.name,
        category: /require|prd/i.test(att.name) ? 'requirements' : /api/i.test(att.name) ? 'api-doc' : 'other',
        addedAt: new Date().toISOString(),
        addedBy: userEmail,
        mime: att.mime,
        size: att.size,
        excerpt: 'Attached via the welcome composer (demo) — content extraction requires the backend integration.',
      };
      setResourceMap((prev) => ({ ...prev, [STANDALONE_PROJECT.id]: [resource, ...(prev[STANDALONE_PROJECT.id] || [])] }));
      setAttachments((prev) => prev.map((a) => (a.localId === localId && a.kind === 'file' ? { ...a, savedAsResource: true } : a)));
      toast(`“${att.name}” saved to Standalone resources`, 'success');
    }
  }

  return (
    <AppShell activeView="home" userEmail={userEmail} projects={projects} fullHeight>
      <div
        style={{
          height: '100%',
          overflowY: 'auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '32px 20px 10vh',
        }}
      >
        <div style={{ width: 'min(680px, 100%)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          {/* -------------------------------------------- SEPYANT identity mark */}
          <div
            aria-hidden="true"
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              background: `linear-gradient(135deg, ${C.accent}, #7c3aed)`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 18,
              boxShadow: '0 4px 14px rgba(0,0,0,0.25)',
            }}
          >
            <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
            </svg>
          </div>

          {/* ------------------------------------------------------ greeting */}
          <h1 style={{ fontSize: 23, fontWeight: 650, color: C.fg, margin: '0 0 8px', textAlign: 'center', letterSpacing: '-0.02em' }}>
            Hello! What are we working on today?
          </h1>
          <p style={{ fontSize: 12.5, color: C.fgMuted, margin: '0 0 26px', textAlign: 'center', lineHeight: 1.55, maxWidth: 480 }}>
            Ask a question, paste requirements, or describe what you are testing — SEPYANT drafts test plans, test cases, bug reports and QA documents with you.
          </p>

          {/* ------------------------------------------------------ composer */}
          <div
            style={{
              width: '100%',
              background: C.surface,
              border: `1px solid ${C.border}`,
              borderRadius: 14,
              padding: '12px 14px 10px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              boxShadow: '0 10px 32px rgba(0,0,0,0.22)',
              position: 'relative',
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer?.files?.length) {
                void createAttachmentsFromFiles(e.dataTransfer.files).then((created) => setAttachments((prev) => [...prev, ...created]));
              }
            }}
          >
            {dragOver && (
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 30,
                  border: `2px dashed ${C.accent}`,
                  background: alpha(C.accent, 8),
                  borderRadius: 14,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: C.accent,
                  pointerEvents: 'none',
                }}
              >
                Drop files to attach
              </div>
            )}

            {/* Attachment option — reuses the existing resource composer. */}
            <ResourceBar
              projectId={STANDALONE_PROJECT.id}
              projectResources={[]}
              attachments={attachments}
              onAttachmentsChange={setAttachments}
              selectedResourceIds={[]}
              onToggleResource={() => {}}
              onSaveAttachmentAsResource={DEV_BYPASS ? saveAttachmentAsStandalone : undefined /* [BACKEND] a new chat has no project to store files in */}
              compact
            />

            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              disabled={thinking}
              placeholder="Ask anything, or describe what you are testing…"
              aria-label="Message draft"
              rows={3}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                background: 'transparent',
                border: 'none',
                outline: 'none',
                color: C.fg,
                fontSize: 13.5,
                lineHeight: 1.55,
                resize: 'none',
                minHeight: 64,
                maxHeight: 200,
                padding: '4px 4px',
              }}
            />

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {/* Small, non-intrusive active-model indicator (informational only —
                  model/provider configuration stays in Settings). */}
              <span
                title="Configured default route — real generation requires the backend connection; replies in this demo are simulated locally"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 10,
                  fontWeight: 600,
                  color: C.fgDim,
                  background: C.surface2,
                  border: `1px solid ${C.border}`,
                  padding: '2px 9px',
                  borderRadius: 999,
                }}
              >
                <Sparkles size={10} color={C.ai} />
                Default model: {modelDisplayLabel()} · OpenRouter
              </span>
              <a
                href="/settings/gateway"
                title="Change the model/provider configuration in Settings"
                style={{ color: C.fgMuted, fontSize: 10, textDecoration: 'underline', textUnderlineOffset: 2 }}
              >
                Change in Settings
              </a>
              <span style={{ flex: 1 }} />
              <Button variant="primary" onClick={send} disabled={!canSend} ariaLabel="Send message">
                <SendHorizontal size={14} /> Send
              </Button>
            </div>
          </div>

          {/* --------------------------------------------- hint / busy state */}
          <div
            style={{
              marginTop: 12,
              fontSize: 10.5,
              color: C.fgMuted,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
              flexWrap: 'wrap',
              textAlign: 'center',
              minHeight: 16,
            }}
          >
            {thinking ? (
              <span className="animate-pulse-dot" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: C.ai }}>
                <Sparkles size={11} /> SEPYANT is composing a reply…
              </span>
            ) : (
              <span>Enter to send · Shift+Enter for a new line · replies in this demo are simulated locally</span>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
