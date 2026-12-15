'use client';

// ============================================================================
// [SEPYANT 2.2] Shared project management — the project three-dot menu
// (Open workspace / Rename / Archive / Lock / Delete) used by the sidebar
// tree and the projects dashboard, plus the API-backed actions.
//
// In DEV_BYPASS mode the actions mutate the dev store through the dev-only
// /api/dev/projects PATCH/DELETE endpoints. In real Supabase mode they call
// /api/projects/:id (PATCH rename/archive/lock, DELETE incl. storage files).
// ============================================================================

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { C } from '@/lib/theme';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import { Button, Field, Menu, Modal, inputStyle } from '@/components/shell/bits';
import { toast } from '@/components/shell/Toast';
import { ThreeDotsTrigger, useConversationActions } from '@/components/conversations/ConversationManage';

export type ProjectRef = {
  id: string;
  name: string;
  archived?: boolean;
  locked?: boolean;
};

export function useProjectActions() {
  const router = useRouter();
  const { detachProjectConversations, renameProjectConversations } = useConversationActions();

  async function patchProject(
    id: string,
    patch: { name?: string; description?: string | null; archived?: boolean; locked?: boolean },
    successMsg?: string
  ): Promise<boolean> {
    try {
      const res = await fetch(DEV_BYPASS ? '/api/dev/projects' : `/api/projects/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(DEV_BYPASS ? { id, ...patch } : patch),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data.error || 'Could not update the project.', 'error');
        return false;
      }
      router.refresh();
      if (successMsg) toast(successMsg, 'success');
      return true;
    } catch {
      toast('Network error while updating the project.', 'error');
      return false;
    }
  }

  return {
    /** Renames the project and keeps conversation group labels in sync. */
    async renameProject(id: string, oldName: string, newName: string): Promise<boolean> {
      const ok = await patchProject(id, { name: newName }, 'Project renamed');
      if (ok) renameProjectConversations(id, oldName, newName);
      return ok;
    },
    async setProjectArchived(id: string, archived: boolean): Promise<boolean> {
      return patchProject(id, { archived }, archived ? 'Project archived — find it under Archived on the Projects page' : 'Project restored');
    },
    async setProjectLocked(id: string, locked: boolean): Promise<boolean> {
      return patchProject(id, { locked }, locked ? 'Project locked — read-only until unlocked' : 'Project unlocked');
    },
    /** Deletes the project; its conversations are detached to standalone
     *  Chats first so no message history is lost. */
    async deleteProject(id: string): Promise<boolean> {
      try {
        const res = await fetch(
          DEV_BYPASS ? `/api/dev/projects?id=${encodeURIComponent(id)}` : `/api/projects/${encodeURIComponent(id)}`,
          { method: 'DELETE' }
        );
        const data = await res.json();
        if (!res.ok) {
          toast(data.error || 'Could not delete the project.', 'error');
          return false;
        }
        detachProjectConversations(id);
        router.refresh();
        toast('Project deleted — its conversations were kept and moved to Chats', 'info');
        return true;
      } catch {
        toast('Network error while deleting the project.', 'error');
        return false;
      }
    },
  };
}

/** The full project three-dot menu with its modals. */
export function ProjectMenu({ project, onOpen, align = 'right' }: { project: ProjectRef; onOpen: () => void; align?: 'left' | 'right' }) {
  const actions = useProjectActions();
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [deleting, setDeleting] = useState(false);
  const canManage = true; // real endpoints exist now (see useProjectActions)
  const locked = project.locked === true;

  return (
    <>
      <Menu
        align={align}
        trigger={() => <ThreeDotsTrigger label={`Actions for ${project.name}`} />}
        items={[
          { label: 'Open workspace', onSelect: onOpen },
          {
            label: 'Rename…',
            disabled: !canManage || locked,
            onSelect: () => {
              setRenameValue(project.name);
              setRenaming(true);
            },
          },
          project.archived
            ? { label: 'Restore from archive', disabled: !canManage, onSelect: () => void actions.setProjectArchived(project.id, false) }
            : { label: 'Archive', disabled: !canManage, onSelect: () => void actions.setProjectArchived(project.id, true) },
          locked
            ? { label: 'Unlock', disabled: !canManage, onSelect: () => void actions.setProjectLocked(project.id, false) }
            : { label: 'Lock', disabled: !canManage, onSelect: () => void actions.setProjectLocked(project.id, true) },
          {
            label: 'Delete…',
            danger: true,
            disabled: !canManage || locked,
            onSelect: () => setDeleting(true),
          },
        ]}
      />
      {renaming && (
        <Modal title="Rename project" onClose={() => setRenaming(false)} width={430}>
          <Field label="Project name">
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && renameValue.trim()) {
                  void actions.renameProject(project.id, project.name, renameValue.trim());
                  setRenaming(false);
                }
              }}
              aria-label="Project name"
              style={inputStyle}
            />
          </Field>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => setRenaming(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!renameValue.trim()}
              onClick={() => {
                void actions.renameProject(project.id, project.name, renameValue.trim());
                setRenaming(false);
              }}
            >
              Save
            </Button>
          </div>
        </Modal>
      )}
      {deleting && (
        <Modal title="Delete project?" onClose={() => setDeleting(false)} width={440}>
          <p style={{ fontSize: 12.5, color: C.fgDim, lineHeight: 1.55, margin: '0 0 10px' }}>
            “{project.name}” and its stored test plans will be removed from this demo workspace. This cannot be undone.
          </p>
          <p style={{ fontSize: 12, color: C.fgMuted, lineHeight: 1.5, margin: '0 0 16px' }}>
            Its conversations are kept — they will move to the standalone Chats section with their full history.
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => setDeleting(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                void actions.deleteProject(project.id);
                setDeleting(false);
              }}
            >
              Delete project
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
