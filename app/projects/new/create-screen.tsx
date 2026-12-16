'use client';

// ============================================================================
// [SEPYANT 2.3] Project creation experience — lives in the MAIN CONTENT AREA
// (never in the sidebar). Minimal form per the UX brief:
//
//   1. Create the project (dev store API in bypass mode / Supabase otherwise).
//   2. Automatically associate a first conversation with it (browser mock
//      store — the same store the sidebar tree and threads read).
//   3. Open the project workspace with ?chat=<conversationId> so the AI
//      conversation interface is ready immediately; the project name shows in
//      the workspace header, the conversation nests under the project in the
//      sidebar.
// ============================================================================

import { useState } from 'react';
import { useConversations } from '@/lib/real-data';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Plus } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import { C, alpha } from '@/lib/theme';
import AppShell from '@/components/shell/AppShell';
import { Button, Field, Select, inputStyle } from '@/components/shell/bits';
import { toast } from '@/components/shell/Toast';
import { uid, useMockStore } from '@/lib/mock-store';
import { CONVERSATIONS_KEY, CONVERSATIONS_SEED, type Conversation } from '@/lib/qa-mock/conversations';

export default function CreateProjectScreen({
  userEmail,
  projects,
  workspaces = [],
}: {
  userEmail: string;
  projects: { id: string; name: string }[];
  /** [BACKEND] workspaces where the user may create projects (editor or above) */
  workspaces?: { id: string; name: string; isPersonal: boolean }[];
}) {
  const router = useRouter();
  // [FRONTEND-FIRST DEV BYPASS] don't build a Supabase browser client while
  // auth is bypassed; creation goes through the dev-only API route instead.
  const supabase = DEV_BYPASS ? null : createClient();
  const [, setConversations] = useConversations();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [workspaceId, setWorkspaceId] = useState(workspaces[0]?.id || '');
  const [loading, setLoading] = useState(false);
  const [createError, setCreateError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || loading) return;
    setLoading(true);
    setCreateError('');

    let projectId: string | null = null;
    let projectName = trimmedName;

    // [FRONTEND-FIRST DEV BYPASS] create the project in the in-memory dev
    // store (clearly mock) instead of Supabase.
    if (DEV_BYPASS) {
      try {
        const res = await fetch('/api/dev/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: trimmedName, description: description.trim() || undefined }),
        });
        const data = await res.json();
        if (res.ok && data.project?.id) {
          projectId = data.project.id as string;
          projectName = (data.project.name as string) || projectName;
        } else {
          setCreateError(data.error || 'Could not create the project.');
          setLoading(false);
          return;
        }
      } catch {
        setCreateError('Network error while creating the project.');
        setLoading(false);
        return;
      }
    } else {
      if (!supabase) {
        setLoading(false);
        return;
      }
      const {
        data: { user },
      } = await supabase.auth.getUser();

      const { data, error } = await supabase
        .from('projects')
        .insert({ name: trimmedName, description: description.trim() || null, owner_id: user!.id, ...(workspaceId ? { workspace_id: workspaceId } : {}) })
        .select()
        .single();

      if (error || !data) {
        // Surface failures instead of failing silently.
        setCreateError(error?.message || 'Could not create the project.');
        setLoading(false);
        return;
      }
      projectId = data.id;
      projectName = data.name || projectName;
    }

    // First conversation, automatically associated with the new project
    // (browser mock store — the sidebar nests it under the project).
    if (!projectId) {
      setCreateError('Could not create the project.');
      setLoading(false);
      return;
    }
    const now = new Date().toISOString();
    const conv: Conversation = {
      id: uid('conv'),
      projectId,
      projectName,
      title: 'New conversation',
      category: 'Test Cases',
      pinned: false,
      archived: false,
      locked: false,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    setConversations((prev) => [conv, ...prev]);

    toast(`Project “${projectName}” created`, 'success');
    // Open the workspace with the conversation active in the AI panel
    // (?chat= is applied by the workspace after hydration).
    router.push(`/projects/${projectId}?chat=${conv.id}`);
    router.refresh();
  }

  return (
    <AppShell activeView="home" userEmail={userEmail} projects={projects}>
      <div style={{ maxWidth: 560, margin: '0 auto', padding: '40px 8px 56px' }}>
        <button
          onClick={() => router.push('/projects')}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            background: 'none',
            border: 'none',
            color: C.fgMuted,
            fontSize: 12,
            cursor: 'pointer',
            padding: '4px 6px',
            borderRadius: 6,
            marginBottom: 18,
          }}
          onMouseEnter={(e) => (e.currentTarget.style.color = C.fg)}
          onMouseLeave={(e) => (e.currentTarget.style.color = C.fgMuted)}
        >
          <ArrowLeft size={14} /> Back
        </button>

        <h1 style={{ fontSize: 19, fontWeight: 650, color: C.fg, margin: '0 0 6px', letterSpacing: '-0.01em' }}>
          Create a new project
        </h1>
        <p style={{ fontSize: 12.5, color: C.fgMuted, lineHeight: 1.55, margin: '0 0 22px' }}>
          Give your QA project a name and start working with SEPYANT AI.
        </p>

        <form
          onSubmit={handleSubmit}
          style={{
            background: C.surface,
            border: `1px solid ${C.border}`,
            borderRadius: 12,
            padding: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <Field label="Project name">
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Checkout rework"
              aria-label="Project name"
              style={{ ...inputStyle, fontSize: 13.5 }}
            />
          </Field>
          {workspaces.length > 1 && (
            <Field label="Workspace">
              <Select
                ariaLabel="Workspace"
                value={workspaceId}
                onChange={setWorkspaceId}
                options={workspaces.map((w) => ({ value: w.id, label: w.isPersonal ? `${w.name} (personal)` : w.name }))}
              />
            </Field>
          )}
          <Field label="Short description (optional)">
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this project testing?"
              aria-label="Project description (optional)"
              style={inputStyle}
            />
          </Field>

          {createError && (
            <p role="alert" style={{ fontSize: 11.5, color: C.danger, background: alpha(C.danger, 7), border: `1px solid ${alpha(C.danger, 27)}`, borderRadius: 8, padding: '8px 11px', margin: 0, lineHeight: 1.5 }}>
              {createError}
            </p>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 2 }}>
            <Button type="button" onClick={() => router.push('/projects')} disabled={loading}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={loading || !name.trim()} ariaLabel="Create project">
              <Plus size={13} /> {loading ? 'Creating…' : 'Create project'}
            </Button>
          </div>
        </form>

        <p style={{ fontSize: 11, color: C.fgMuted, lineHeight: 1.6, margin: '14px 2px 0' }}>
          After creating, SEPYANT opens the project workspace with a fresh conversation in the AI panel —
          you can start discussing requirements and generating QA outputs right away. The project and its
          conversation appear in the sidebar under Projects.
        </p>
      </div>
    </AppShell>
  );
}
