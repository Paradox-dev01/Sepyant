// ============================================================================
// [BACKEND] Remove every stored file of the given projects from both storage
// buckets (paths start with <project_id>/). Uses admin rights — call it only
// after the caller's right to remove those projects has been confirmed.
// ============================================================================

import { createAdminClient } from '@/lib/supabase/server';

const STORAGE_BUCKETS = ['project-files', 'automation-evidence'] as const;
type StorageApi = ReturnType<typeof createAdminClient>['storage'];

async function listAllPaths(storage: StorageApi, bucket: string, prefix: string): Promise<string[]> {
  const paths: string[] = [];
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await storage.from(bucket).list(prefix, { limit: PAGE, offset });
    if (error) throw new Error(`listing ${bucket}/${prefix} failed: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const item of data) {
      const path = `${prefix}/${item.name}`;
      if (item.id === null) paths.push(...(await listAllPaths(storage, bucket, path))); // folder
      else paths.push(path);
    }
    if (data.length < PAGE) break;
  }
  return paths;
}

/** Returns the number of files removed. Throws on the first storage error. */
export async function removeProjectFiles(projectIds: string[]): Promise<number> {
  const storage = createAdminClient().storage;
  let removed = 0;
  for (const projectId of projectIds) {
    for (const bucket of STORAGE_BUCKETS) {
      const paths = await listAllPaths(storage, bucket, projectId);
      for (let i = 0; i < paths.length; i += 100) {
        const batch = paths.slice(i, i + 100);
        const { error } = await storage.from(bucket).remove(batch);
        if (error) throw new Error(`removing files from ${bucket} failed: ${error.message}`);
        removed += batch.length;
      }
    }
  }
  return removed;
}
