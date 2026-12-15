import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient, createAdminClient } from '@/lib/supabase/server';
import { generateStructured } from '@/lib/ai/orchestrator';
import { buildTestPlanPrompt } from '@/lib/ai/prompts';
import { TestPlanGenerationSchema } from '@/lib/ai/schemas';
import { DEV_BYPASS, buildMockGeneration, getDevProject } from '@/lib/dev-bypass';
import { loadDevStoreOnce, saveDevStore } from '@/lib/dev-store-persistence';

// [BACKEND] Input limits for this route. Requests outside them get a 400
// before any database or AI work happens.
const MAX_REQUIREMENT_CHARS = 20000;
const MAX_REQUESTED_CASES = 50;

const GenerateInputSchema = z.object({
  projectId: z.guid('projectId must be a valid id'),
  requirementText: z
    .string()
    .trim()
    .min(1, 'requirementText is required')
    .max(MAX_REQUIREMENT_CHARS, `requirementText must be at most ${MAX_REQUIREMENT_CHARS} characters`),
  requestedCaseCount: z.number().int().min(1).max(MAX_REQUESTED_CASES).optional(),
});

export async function POST(req: NextRequest) {
  // ===== [FRONTEND-FIRST DEV BYPASS] — dev-only simulated response =====
  // No auth check, no DB writes, no AI call. The response is clearly labeled
  // via devMock:true, "[DEV MOCK]" strings, and the sidebar DEV badge. Remove
  // NEXT_PUBLIC_DEV_BYPASS_AUTH from .env.local to restore the real flow
  // below (auth -> validate -> DB -> AI -> persist).
  if (DEV_BYPASS) {
    let body: { projectId?: string; requirementText?: string };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    const { projectId, requirementText } = body || {};
    if (!projectId || !requirementText?.trim()) {
      return NextResponse.json(
        { error: 'projectId and requirementText are required' },
        { status: 400 }
      );
    }
    loadDevStoreOnce();
    const devProject = getDevProject(projectId);
    if (!devProject) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }
    const mockResponse = buildMockGeneration(projectId, devProject.name, requirementText);
    // [DEV MOCK PERSISTENCE] buildMockGeneration stored the new plan in the
    // mock store — snapshot it so restarts keep the full demo history.
    saveDevStore();
    return NextResponse.json(mockResponse);
  }
  // ===== end dev bypass =====

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  // [BACKEND] Validate the request body (types, id format, size limits).
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = GenerateInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join('; ') },
      { status: 400 }
    );
  }
  const { projectId, requirementText, requestedCaseCount } = parsed.data;

  // Verify the project is accessible (RLS also enforces this; fast-fail check)
  const { data: project, error: projectError } = await supabase
    .from('projects')
    .select('id, name')
    .eq('id', projectId)
    .single();

  if (projectError || !project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  // 1. Call the AI first. Nothing is written to the database until the AI
  //    has returned a valid plan, so a failed AI call leaves no rows behind.
  let result;
  try {
    result = await generateStructured({
      taskType: 'test_plan_generation',
      prompt: buildTestPlanPrompt({
        projectName: project.name,
        requirementText,
        requestedCaseCount,
      }),
      schema: TestPlanGenerationSchema,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'AI generation failed' },
      { status: 502 }
    );
  }

  const generated = result.data;

  // 2. [BACKEND] Save requirement + plan + scenarios + cases in ONE database
  //    transaction (save_generated_test_plan). Either everything is saved or
  //    nothing is, so no manual rollback is needed. Runs as the signed-in
  //    user, so the normal security rules (RLS) still apply.
  const { data: saved, error: saveError } = await supabase.rpc('save_generated_test_plan', {
    p_project_id: projectId,
    p_requirement_text: requirementText,
    p_plan: generated as any,
  });

  if (saveError || !saved) {
    console.error('[sepyant] save_generated_test_plan failed:', saveError?.message);
    return NextResponse.json(
      { error: `Failed to save the generated test plan: ${saveError?.message || 'unknown error'}. Nothing was saved.` },
      { status: 500 }
    );
  }

  const savedResult = saved as unknown as { test_plan: any; scenarios: any[] };

  // 3. Log AI usage (admin client - trusted server-side write), with user_id.
  //    A logging failure must not fail the request, so it is only reported.
  const admin = createAdminClient();
  const { error: usageError } = await admin.from('ai_usage_log').insert({
    project_id: projectId,
    user_id: user.id,
    task_type: 'test_plan_generation',
    model_used: `${result.provider}/${result.modelUsed}`,
    tokens_used: result.tokensUsed,
  });
  if (usageError) {
    console.error('[sepyant] ai_usage_log insert failed:', usageError.message);
  }

  return NextResponse.json({
    testPlan: savedResult.test_plan,
    scenarios: savedResult.scenarios,
    recommendedCaseCount: generated.recommended_case_count,
    recommendationReason: generated.recommendation_reason,
  });
}
