'use client';

// ============================================================================
// [BACKEND] Real project resources for the chat composers.
// Outside DEV_BYPASS the composer's "project resources" picker lists the
// files in Supabase Storage plus the saved links, and "Save to project
// resources" on a staged chat file really uploads it.
// ============================================================================

import { useCallback, useEffect, useState } from 'react';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import { guessCategory, type ProjectResource, type ResourceCategory } from '@/lib/qa-mock/resources';
import { stagedFiles } from '@/components/workspace/composer/ResourceBar';

const MAX_BYTES = 10 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a real database project (not the standalone pseudo-project). */
export function isRealProjectId(id: string | null | undefined): id is string {
  return !!id && UUID_RE.test(id);
}

/** Files + saved links of a real project, mapped to ProjectResource. */
export function useServerResources(projectId: string | null | undefined, addedBy: string) {
  const [items, setItems] = useState<ProjectResource[]>([]);
  const enabled = !DEV_BYPASS && isRealProjectId(projectId);

  const reload = useCallback(async () => {
    if (!enabled || !projectId) return;
    try {
      const id = encodeURIComponent(projectId);
      const [fr, lr] = await Promise.all([fetch(`/api/projects/${id}/files`), fetch(`/api/projects/${id}/links`)]);
      const fd = fr.ok ? await fr.json() : { files: [] };
      const ld = lr.ok ? await lr.json() : { links: [] };
      const files: ProjectResource[] = (fd.files || []).map(
        (f: { path: string; name: string; size: number | null; mime: string | null; createdAt: string }) => ({
          id: `srv:${f.path}`,
          projectId,
          kind: 'file' as const,
          name: f.name,
          category: guessCategory(f.name),
          addedAt: f.createdAt,
          addedBy,
          mime: f.mime || undefined,
          size: f.size ?? undefined,
        })
      );
      const links: ProjectResource[] = (ld.links || []).map(
        (l: { id: string; url: string; category: ResourceCategory; note: string | null; created_at: string }) => ({
          id: `lnk:${l.id}`,
          projectId,
          kind: 'url' as const,
          name: l.url,
          url: l.url,
          category: l.category,
          addedAt: l.created_at,
          addedBy,
          note: l.note || undefined,
        })
      );
      setItems([...files, ...links]);
    } catch {
      // keep the previous list on a network error
    }
  }, [enabled, projectId, addedBy]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { enabled, items, reload };
}

/** Upload a staged chat file to the project's storage. Returns an error message, or null on success. */
export async function uploadStagedFile(projectId: string, localId: string): Promise<string | null> {
  const file = stagedFiles.get(localId);
  if (!file) return 'The file is no longer available — attach it again.';
  if (file.size > MAX_BYTES) return 'Files over 10 MB cannot be saved.';
  const form = new FormData();
  form.append('file', file);
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/files`, { method: 'POST', body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return data.error || 'Upload failed.';
    if (data.failed?.length) return data.failed[0].error || 'Upload failed.';
    return null;
  } catch {
    return 'Network error while uploading.';
  }
}
