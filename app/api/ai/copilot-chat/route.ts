import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient, createAdminClient } from '@/lib/supabase/server';
import { generateText } from '@/lib/ai/orchestrator';
import { DEV_BYPASS, buildMockCopilotReply, getDevProject } from '@/lib/dev-bypass';
import { loadDevStoreOnce } from '@/lib/dev-store-persistence';

// [BACKEND] Input limits for this route. Requests outside them get a 400
// before any database or AI work happens.
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 8000;
const MAX_TOTAL_CHARS = 60000;

const CopilotInputSchema = z.object({
  projectId: z.guid('projectId must be a valid id'),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(MAX_MESSAGE_CHARS, `each message must be at most ${MAX_MESSAGE_CHARS} characters`),
      })
    )
    .min(1, 'messages are required')
    .max(MAX_MESSAGES, `at most ${MAX_MESSAGES} messages per request`)
    .refine(
      (msgs) => msgs.reduce((n, m) => n + m.content.length, 0) <= MAX_TOTAL_CHARS,
      `conversation is too long (max ${MAX_TOTAL_CHARS} characters)`
    ),
});

export async function POST(req: NextRequest) {
  // ===== [FRONTEND-FIRST DEV BYPASS] — dev-only simulated reply =====
  // No auth check, no DB reads, no AI call. Clearly labeled via devMock:true
  // and the "[DEV MOCK]" prefix. Remove NEXT_PUBLIC_DEV_BYPASS_AUTH from
  // .env.local to restore the real flow below.
  if (DEV_BYPASS) {
    let body: { projectId?: string; messages?: { role: string; content: string }[] };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    const { projectId, messages } = body || {};
    if (!projectId || !Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ error: 'projectId and messages are required' }, { status: 400 });
    }
    loadDevStoreOnce();
    const devProject = getDevProject(projectId);
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    return NextResponse.json({
      reply: buildMockCopilotReply(devProject?.name, lastUser),
      devMock: true,
    });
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
  const parsed = CopilotInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join('; ') },
      { status: 400 }
    );
  }
  const { projectId, messages } = parsed.data;

  const { data: project } = await supabase
    .from('projects')
    .select('id, name')
    .eq('id', projectId)
    .single();

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  // Pull recent project context so the copilot isn't answering blind
  const { data: recentPlans } = await supabase
    .from('test_plans')
    .select('content_json, created_at')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
    .limit(3);

  const { count: totalCases } = await supabase
    .from('test_cases')
    .select('id', { count: 'exact', head: true });

  const contextSummary = recentPlans?.length
    ? recentPlans.map((p, i) => `Plan ${i + 1} overview: ${p.content_json?.overview || 'N/A'}`).join('\n')
    : 'No test plans generated yet in this project.';

  const conversationText = messages
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
    .join('\n');

  const prompt = `You are an AI QA Copilot embedded in a test management tool. Be concise and practical -
this is a chat sidebar, not a report. Answer in a few sentences unless the user asks for a list.

Project: ${project.name}

Recent project context:
${contextSummary}

Conversation so far:
${conversationText}

Reply to the last user message. [PHASE 1] If the user asks you to generate test cases or a test
plan, briefly explain what you'd generate and tell them to switch the chat toggle (below the
message box) to "Generate" mode and paste the requirement there — actual generation with
review/approval happens in Generate mode, not in Ask mode.`;

  let result;
  try {
    result = await generateText({
      taskType: 'copilot_chat',
      prompt,
      maxTokens: 1000,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'AI request failed' }, { status: 502 });
  }

  const admin = createAdminClient();
  const { error: usageError } = await admin.from('ai_usage_log').insert({
    project_id: projectId,
    user_id: user.id,
    task_type: 'copilot_chat',
    model_used: `${result.provider}/${result.modelUsed}`,
    tokens_used: result.tokensUsed,
  });
  if (usageError) {
    console.error('[sepyant] ai_usage_log insert failed:', usageError.message);
  }

  return NextResponse.json({ reply: result.text });
}
