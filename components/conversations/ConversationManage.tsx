'use client';

// ============================================================================
// [SEPYANT 2.2] Shared conversation management — the single implementation of
// the conversation three-dot menu (Open / Pin / Archive / Lock / Rename /
// Move to project / Delete) plus the move-to-project picker. Reused by the
// sidebar tree, the projects dashboard, the AI panel history and (for the
// new actions) the existing conversations pages, so every surface behaves
// identically.
//
// All state lives in the client mock store (localStorage) — no backend calls.
// ============================================================================

import { useMemo, useState } from 'react';
import { useConversations } from '@/lib/real-data';
import { useRouter } from 'next/navigation';
import { C, alpha } from '@/lib/theme';
import { Button, Field, IconBtn, Menu, Modal, Select, inputStyle } from '@/components/shell/bits';
import { toast } from '@/components/shell/Toast';
import { useMockStore } from '@/lib/mock-store';
import {
  CONVERSATIONS_KEY,
  CONVERSATIONS_SEED,
  STANDALONE_PROJECT,
  isStandalone,
  type Conversation,
} from '@/lib/qa-mock/conversations';

export type ProjectOption = { id: string; name: string };

// ------------------------------------------------------------- three dots
export function ThreeDotsTrigger({ label }: { label: string }) {
  return (
    <IconBtn label={label}>
      <svg width={15} height={15} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="5" cy="12" r="1.6" />
        <circle cx="12" cy="12" r="1.6" />
        <circle cx="19" cy="12" r="1.6" />
      </svg>
    </IconBtn>
  );
}

// ------------------------------------------------------------- mutations
export function useConversationActions() {
  const [, setConversations] = useConversations();

  return useMemo(
    () => ({
      patch(id: string, fields: Partial<Conversation>) {
        setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, ...fields } : c)));
      },
      setPinned(conv: Conversation, pinned: boolean) {
        setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, pinned } : c)));
        toast(pinned ? 'Pinned to top' : 'Unpinned', 'info');
      },
      setArchived(conv: Conversation, archived: boolean) {
        setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, archived, pinned: archived ? false : c.pinned } : c)));
        toast(archived ? 'Moved to archive' : 'Restored from archive', 'info');
      },
      setLocked(conv: Conversation, locked: boolean) {
        setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, locked } : c)));
        toast(locked ? 'Conversation locked — read-only until unlocked' : 'Conversation unlocked', 'info');
      },
      rename(conv: Conversation, title: string) {
        setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, title } : c)));
        toast('Conversation renamed', 'success');
      },
      remove(conv: Conversation) {
        setConversations((prev) => prev.filter((c) => c.id !== conv.id));
        toast('Conversation deleted', 'info');
      },
      /** Move a conversation (project → project, standalone → project). */
      moveToProject(conv: Conversation, project: ProjectOption) {
        setConversations((prev) =>
          prev.map((c) => (c.id === conv.id ? { ...c, projectId: project.id, projectName: project.name } : c))
        );
        toast(`Moved to ${project.name}`, 'success');
      },
      /** [Project management] All conversations of a deleted project become
       *  standalone chats so no message history is ever lost. */
      detachProjectConversations(projectId: string) {
        setConversations((prev) =>
          prev.map((c) =>
            c.projectId === projectId
              ? { ...c, projectId: STANDALONE_PROJECT.id, projectName: STANDALONE_PROJECT.name }
              : c
          )
        );
      },
      /** [Project management] Keep the denormalised display name in sync when
       *  a project is renamed, so grouping keeps working everywhere. */
      renameProjectConversations(projectId: string, oldName: string, newName: string) {
        setConversations((prev) =>
          prev.map((c) =>
            !isStandalone(c) && (c.projectId === projectId || c.projectName === oldName)
              ? { ...c, projectName: newName }
              : c
          )
        );
      },
    }),
    [setConversations]
  );
}

// ------------------------------------------------------ move-to-project
export function MoveToProjectModal({
  conversation,
  projects,
  onClose,
}: {
  conversation: Conversation;
  projects: ProjectOption[];
  onClose: () => void;
}) {
  const { moveToProject } = useConversationActions();
  const options = projects.filter((p) => p.id !== conversation.projectId);
  const [dest, setDest] = useState(options[0]?.id || '');

  return (
    <Modal title="Move to project" onClose={onClose} width={430}>
      {options.length === 0 ? (
        <p style={{ fontSize: 12.5, color: C.fgDim, lineHeight: 1.55, margin: '0 0 14px' }}>
          No projects available yet. Create a project first — the conversation keeps its messages and history either way.
        </p>
      ) : (
        <>
          <p style={{ fontSize: 12, color: C.fgMuted, lineHeight: 1.5, margin: '0 0 12px' }}>
            “{conversation.title}” will appear nested under the selected project and disappear from{' '}
            {isStandalone(conversation) ? 'the Chats section' : 'its current project'}. Messages and history are preserved.
          </p>
          <Field label="Destination project">
            <Select value={dest} onChange={setDest} ariaLabel="Destination project" options={options.map((p) => ({ value: p.id, label: p.name }))} width="100%" />
          </Field>
        </>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={options.length === 0 || !dest}
          onClick={() => {
            const target = options.find((p) => p.id === dest);
            if (!target) return;
            moveToProject(conversation, target);
            onClose();
          }}
        >
          Move
        </Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------- conversation menu
/** The full conversation three-dot menu with its modals. */
export function ConversationMenu({
  conversation,
  projects,
  onOpen,
  onChanged,
  align = 'right',
}: {
  conversation: Conversation;
  projects: ProjectOption[];
  /** Custom open behaviour (e.g. open inside the workspace AI panel). */
  onOpen?: () => void;
  /** Called after any mutation so parents can refresh derived state. */
  onChanged?: () => void;
  align?: 'left' | 'right';
}) {
  const router = useRouter();
  const actions = useConversationActions();
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const locked = conversation.locked;

  function done() {
    onChanged?.();
  }

  return (
    <>
      <Menu
        align={align}
        trigger={(open) => (
          <span style={{ display: 'inline-flex', color: open ? C.fg : undefined }}>
            <ThreeDotsTrigger label={`Actions for ${conversation.title}`} />
          </span>
        )}
        items={[
          {
            label: 'Open',
            onSelect: () => {
              if (onOpen) onOpen();
              else router.push(`/conversations/${conversation.id}`);
            },
          },
          conversation.pinned
            ? { label: 'Unpin', onSelect: () => { actions.setPinned(conversation, false); done(); } }
            : { label: 'Pin to top', onSelect: () => { actions.setPinned(conversation, true); done(); } },
          conversation.archived
            ? { label: 'Restore from archive', onSelect: () => { actions.setArchived(conversation, false); done(); } }
            : { label: 'Archive', onSelect: () => { actions.setArchived(conversation, true); done(); } },
          conversation.locked
            ? { label: 'Unlock', onSelect: () => { actions.setLocked(conversation, false); done(); } }
            : { label: 'Lock', onSelect: () => { actions.setLocked(conversation, true); done(); } },
          {
            label: 'Rename…',
            disabled: locked,
            onSelect: () => {
              setRenameValue(conversation.title);
              setRenaming(true);
            },
          },
          {
            label: 'Move to project…',
            disabled: locked,
            onSelect: () => setMoving(true),
          },
          {
            label: 'Delete…',
            danger: true,
            disabled: locked,
            onSelect: () => setDeleting(true),
          },
        ]}
      />
      {renaming && (
        <Modal title="Rename conversation" onClose={() => setRenaming(false)} width={430}>
          <Field label="Title">
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && renameValue.trim()) {
                  actions.rename(conversation, renameValue.trim());
                  setRenaming(false);
                  done();
                }
              }}
              aria-label="Conversation title"
              style={inputStyle}
            />
          </Field>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => setRenaming(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!renameValue.trim()}
              onClick={() => {
                actions.rename(conversation, renameValue.trim());
                setRenaming(false);
                done();
              }}
            >
              Save
            </Button>
          </div>
        </Modal>
      )}
      {moving && <MoveToProjectModal conversation={conversation} projects={projects} onClose={() => setMoving(false)} />}
      {deleting && (
        <Modal title="Delete conversation?" onClose={() => setDeleting(false)} width={420}>
          <p style={{ fontSize: 12.5, color: C.fgDim, lineHeight: 1.55, margin: '0 0 16px' }}>
            “{conversation.title}” and its {conversation.messages.length} message{conversation.messages.length === 1 ? '' : 's'} will be removed from this demo workspace. This cannot be undone.
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => setDeleting(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                actions.remove(conversation);
                setDeleting(false);
                done();
              }}
            >
              Delete
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
