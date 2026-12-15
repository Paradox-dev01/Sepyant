'use client';

// ============================================================================
// [SEPYANT 2.0] Automation & script generator (Phase 4 — automation framework
// support). Turns QA test cases into framework-ready automation scripts
// (Playwright, Selenium, Appium, Cypress, Postman) in four steps: pick a
// project, pick a framework, pick a case, pick a language — then Generate.
//
// Case sources: without a project the built-in SEPYANT demo cases are used;
// with a project selected (dev bypass only) the view fetches that project's
// APPROVED test cases from the dev-only /api/dev/test-cases route and feeds
// them through the same local template pipeline. Unapproved cases are never
// offered for script generation.
//
// Honesty: scripts are assembled locally from deterministic templates in
// lib/qa-mock/automation.ts — they are never executed. Project cases come
// from the dev demo store ("dev demo data"); the generated output keeps its
// demo/not-executed labeling either way. Selections persist client-side via
// the mock store ("automation.prefs.v2") so the last setup survives a
// refresh.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Copy, Download, FileCode2, Loader2, Sparkles } from 'lucide-react';
import { C, alpha } from '@/lib/theme';
import { DEV_BYPASS } from '@/lib/dev-bypass';
import AppShell from '@/components/shell/AppShell';
import { Button, Card, Chip, EmptyState, FilterChips, IconBtn, PageHeader, Select } from '@/components/shell/bits';
import { toast } from '@/components/shell/Toast';
import { copyText, downloadText, useMockStore } from '@/lib/mock-store';
import {
  AUTOMATION_TEST_CASES,
  CONFIG_STEPS,
  FRAMEWORKS,
  SCRIPT_EXT,
  generateScript,
  runCommandFor,
  scriptFilename,
  type AutomationPriority,
  type AutomationTestCase,
  type FrameworkId,
  type GeneratedScript,
  type ScriptLang,
} from '@/lib/qa-mock/automation';
import { CodeBlock, highlightCode, type CodeLang } from '@/components/automation/highlight';

// ------------------------------------------------------------------- setup

type AutomationPrefs = { projectId: string; framework: FrameworkId; caseId: string; language: ScriptLang };
type OutputState = {
  framework: FrameworkId;
  language: ScriptLang;
  caseId: string;
  /** Snapshot of the case title at generation time — the case list may
   *  change source (project switch) after the script was generated. */
  caseTitle: string;
  generated: GeneratedScript;
};

const PREFS_KEY = 'automation.prefs.v2';
const PREFS_SEED: AutomationPrefs = {
  projectId: '',
  framework: 'playwright',
  caseId: AUTOMATION_TEST_CASES[0].id,
  language: 'typescript',
};

// --------------------------------------------------- project case source

const AUTOMATION_PRIORITIES: AutomationPriority[] = ['low', 'medium', 'high', 'critical'];

/** One case as returned by GET /api/dev/test-cases (dev bypass only). */
type ProjectCaseJson = {
  id: string;
  title: string;
  preconditions: string;
  steps: string[];
  expected: string;
  priority: string;
  approved: boolean;
};

type ProjectCasesResponse = {
  cases: ProjectCaseJson[];
  project: { id: string; name: string };
  devMock: boolean;
};

/** A project case mapped into the exact AutomationTestCase shape the local
 *  script templates already consume, plus the approval flag used for
 *  filtering. `data` stays empty — project cases carry no fixture values, so
 *  the templates fall back to their demo placeholders. */
type ProjectCase = AutomationTestCase & { approved: boolean };

type ProjectCasesState = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  projectId: string | null;
  projectName: string | null;
  cases: ProjectCase[];
};

const PROJECT_CASES_IDLE: ProjectCasesState = { status: 'idle', projectId: null, projectName: null, cases: [] };

/** Defensively map the dev-route JSON into ProjectCase objects — the dev
 *  store is mock data, never trust its shape blindly. */
function toProjectCase(raw: ProjectCaseJson, projectName: string): ProjectCase {
  const priority = AUTOMATION_PRIORITIES.includes(raw.priority as AutomationPriority)
    ? (raw.priority as AutomationPriority)
    : 'medium';
  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Untitled test case',
    project: projectName,
    preconditions: typeof raw.preconditions === 'string' ? raw.preconditions : '',
    steps: Array.isArray(raw.steps) ? raw.steps.filter((s): s is string => typeof s === 'string') : [],
    expected: typeof raw.expected === 'string' ? raw.expected : '',
    priority,
    data: {},
    approved: raw.approved === true,
  };
}

/** Honest one-line status for Step 1 (case source), covering every state:
 *  demo fallback, no backend connection, loading, fetch error, project with
 *  approved cases, project without approved cases. */
function projectStatusCopy(
  state: ProjectCasesState,
  selected: boolean,
  loading: boolean,
  using: boolean,
  approvedCount: number
): string {
  if (!selected) {
    return 'SEPYANT demo cases are used. Select a project to generate scripts from its approved test cases instead.';
  }
  if (!DEV_BYPASS) {
    return 'Per-project case fetching requires the backend connection, which is not available here — SEPYANT demo cases are shown instead.';
  }
  if (loading) return "Reading this project's test cases from the dev store…";
  if (state.status === 'error') return "Could not load this project's cases — SEPYANT demo cases are shown instead.";
  if (using) {
    return `${approvedCount} of ${state.cases.length} cases in this project are approved — only approved cases are offered for script generation (dev demo data).`;
  }
  return 'No approved test cases in this project yet — approve cases in a project workspace first, or use demo cases.';
}

const LANGUAGE_LABEL: Record<ScriptLang, string> = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  python: 'Python',
  java: 'Java',
  csharp: 'C#',
  json: 'Collection JSON',
};

/** C# shares the C-like tokenizer (comments/strings/keywords are identical). */
const HIGHLIGHT_LANG: Record<ScriptLang, CodeLang> = {
  typescript: 'ts',
  javascript: 'js',
  python: 'python',
  java: 'java',
  csharp: 'java',
  json: 'json',
};

const PRIORITY_COLOR: Record<AutomationPriority, string> = {
  critical: C.danger,
  high: C.warning,
  medium: C.ai,
  low: C.fgMuted,
};

const SECTION_LABEL: React.CSSProperties = {
  margin: '0 0 10px',
  fontSize: 10,
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.07em',
  color: C.fgMuted,
  fontFamily: 'var(--font-mono)',
};

const TH_STYLE: React.CSSProperties = {
  textAlign: 'left',
  fontSize: 10.5,
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  color: C.fgMuted,
  fontFamily: 'var(--font-mono)',
  padding: '6px 10px 8px',
  borderBottom: `1px solid ${C.border}`,
};

const TD_STYLE: React.CSSProperties = { padding: '12px 10px', verticalAlign: 'top' };

// --------------------------------------------------------- framework card

function FrameworkCard({
  name,
  tagline,
  description,
  focus,
  Icon,
  selected,
  onSelect,
}: {
  name: string;
  tagline: string;
  description: string;
  focus: string;
  Icon: (typeof FRAMEWORKS)[number]['icon'];
  selected: boolean;
  onSelect: () => void;
}) {
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      title={description}
      onClick={onSelect}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 8,
        textAlign: 'left',
        padding: '14px 14px 12px',
        borderRadius: 10,
        cursor: 'pointer',
        minHeight: 118,
        background: selected ? alpha(C.accent, 5) : hover ? C.surface2 : C.surface,
        border: `1px solid ${selected ? C.accent : C.border}`,
        transition: 'background 120ms ease, border-color 120ms ease',
        fontFamily: 'inherit',
      }}
    >
      <span style={{ display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Icon size={18} color={selected ? C.accent : C.fgMuted} />
        <Chip color={selected ? C.accent : C.fgMuted}>{focus}</Chip>
      </span>
      <span style={{ fontSize: 13.5, fontWeight: 600, color: C.fg }}>{name}</span>
      <span style={{ fontSize: 11, color: C.fgMuted, lineHeight: 1.45 }}>{tagline}</span>
    </button>
  );
}

// ------------------------------------------------------------------- view

export default function AutomationView({
  userEmail,
  projects,
}: {
  userEmail: string;
  projects: { id: string; name: string }[];
}) {
  const [prefs, setPrefs] = useMockStore<AutomationPrefs>(PREFS_KEY, PREFS_SEED);
  const [generating, setGenerating] = useState(false);
  const [output, setOutput] = useState<OutputState | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [projectState, setProjectState] = useState<ProjectCasesState>(PROJECT_CASES_IDLE);
  const timerRef = useRef<number | null>(null);
  const fetchSeqRef = useRef(0);

  // Clear a pending "generating" timer if the view unmounts mid-generation.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  // ---------------------------------------------------------------- derived
  // Defensive lookups keep stale persisted prefs from ever crashing the view.

  const framework = FRAMEWORKS.find((f) => f.id === prefs.framework) ?? FRAMEWORKS[0];
  const language: ScriptLang = framework.languages.includes(prefs.language)
    ? prefs.language
    : framework.languages[0];

  // A persisted projectId may reference a project that no longer exists
  // (deleted in another view) — normalize back to demo cases in that case.
  const selectedProjectId = projects.some((p) => p.id === prefs.projectId) ? prefs.projectId : '';
  const projectSelected = selectedProjectId !== '';
  const projectReady = projectState.status === 'ready' && projectState.projectId === selectedProjectId;
  const projectLoading =
    DEV_BYPASS &&
    projectSelected &&
    (projectState.status === 'loading' ||
      projectState.status === 'idle' ||
      (projectState.status === 'ready' && projectState.projectId !== selectedProjectId));
  const approvedProjectCases = projectReady ? projectState.cases.filter((c) => c.approved) : [];
  const usingProjectCases = projectReady && approvedProjectCases.length > 0;

  // The effective case list: approved cases from the selected project (dev
  // bypass only) or the built-in demo list. Never empty, so activeCase always
  // resolves. Both entries share the AutomationTestCase shape the local
  // template pipeline (generateScript) expects.
  const caseList: AutomationTestCase[] = usingProjectCases ? approvedProjectCases : AUTOMATION_TEST_CASES;
  const activeCase = caseList.find((c) => c.id === prefs.caseId) ?? caseList[0];

  const outputFramework = output ? FRAMEWORKS.find((f) => f.id === output.framework) : undefined;
  const stale =
    output !== null && (output.framework !== framework.id || output.language !== language || output.caseId !== activeCase.id);

  const statusCopy = projectStatusCopy(projectState, projectSelected, projectLoading, usingProjectCases, approvedProjectCases.length);

  const runCommand = runCommandFor(framework.id, language);
  const downloadExt = SCRIPT_EXT[framework.id][language] ?? 'txt';

  const outputCodeLines = useMemo(() => (output ? output.generated.code.split('\n') : []), [output]);

  // Fetch the selected project's cases (dev bypass only — the dev-only route
  // serves them from the local dev store). Any failure falls back to the demo
  // list; in non-bypass mode no client-side backend queries are attempted.
  // Resetting to idle uses the React-approved "adjust state when a prop
  // changes" render pattern; the loading display is derived from status
  // 'idle' above, so the fetch effect itself never calls setState sync-wise.
  const [prevSelectedProject, setPrevSelectedProject] = useState(selectedProjectId);
  if (prevSelectedProject !== selectedProjectId) {
    setPrevSelectedProject(selectedProjectId);
    if ((!selectedProjectId || !DEV_BYPASS) && projectState !== PROJECT_CASES_IDLE) {
      setProjectState(PROJECT_CASES_IDLE);
    }
  }

  useEffect(() => {
    if (!selectedProjectId || !DEV_BYPASS) return;
    const seq = fetchSeqRef.current + 1;
    fetchSeqRef.current = seq;
    fetch(`/api/dev/test-cases?projectId=${encodeURIComponent(selectedProjectId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as ProjectCasesResponse;
        if (!data || !Array.isArray(data.cases) || !data.project) throw new Error('Unexpected response shape');
        return data;
      })
      .then((data) => {
        if (fetchSeqRef.current !== seq) return; // a newer selection superseded this response
        setProjectState({
          status: 'ready',
          projectId: data.project.id,
          projectName: data.project.name,
          cases: data.cases.map((raw) => toProjectCase(raw, data.project.name)).filter((c) => c.id !== ''),
        });
      })
      .catch(() => {
        if (fetchSeqRef.current !== seq) return;
        setProjectState({ status: 'error', projectId: null, projectName: null, cases: [] });
      });
  }, [selectedProjectId]);

  function updatePrefs(patch: Partial<AutomationPrefs>) {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }

  function handleProjectChange(next: string) {
    if (!next) {
      // Back to the demo list — keep the demo selection when it still exists.
      const keepDemo = AUTOMATION_TEST_CASES.some((c) => c.id === prefs.caseId);
      updatePrefs({ projectId: '', caseId: keepDemo ? prefs.caseId : AUTOMATION_TEST_CASES[0].id });
      return;
    }
    // The case list changes with the project, so clear the case selection;
    // the first approved case of the fetched list becomes active once loading
    // finishes. Language is deliberately kept — it only resets when the
    // framework changes (existing behavior).
    updatePrefs({ projectId: next, caseId: '' });
  }

  function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    setFocusLine(null);
    timerRef.current = window.setTimeout(() => {
      setOutput({
        framework: framework.id,
        language,
        caseId: activeCase.id,
        caseTitle: activeCase.title,
        generated: generateScript(framework.id, language, activeCase),
      });
      setGenerating(false);
      toast('Script generated locally — demo output, not executed', 'info');
    }, 600);
  }

  async function handleCopy() {
    if (!output) return;
    const ok = await copyText(output.generated.code);
    if (ok) toast('Script copied to clipboard', 'success');
    else toast('Copy failed — select the code manually', 'error');
  }

  function handleDownload() {
    if (!output) return;
    const filename = scriptFilename(output.framework, output.language, output.caseId);
    const mime = output.language === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8';
    downloadText(filename, output.generated.code, mime);
    toast(`Saved ${filename} (demo file — not executed)`, 'success');
  }

  function jumpToLine(line: number) {
    setFocusLine(line);
    const el = document.getElementById(`auto-line-${line}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  return (
    <AppShell activeView="automation" userEmail={userEmail} projects={projects}>
      <style>{`
        @keyframes sepyant-sparkle-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.35; transform: scale(0.88); } }
        .sepyant-sparkle { animation: sepyant-sparkle-pulse 900ms ease-in-out infinite; }
        @keyframes sepyant-fade-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
        .sepyant-fade-in { animation: sepyant-fade-in 240ms ease; }
        .sepyant-scroll::-webkit-scrollbar { width: 8px; height: 8px; }
        .sepyant-scroll::-webkit-scrollbar-thumb { background: ${C.muted}; border-radius: 4px; }
        .sepyant-scroll::-webkit-scrollbar-track { background: transparent; }
      `}</style>

      <PageHeader
        icon={<Code2 size={17} />}
        title="Automation & script generator"
        description={
          DEV_BYPASS
            ? 'Turn QA test cases into framework-ready automation scripts. Scripts are assembled locally from SEPYANT templates — they are not executed. With a project selected, cases come from its approved test cases (dev demo data).'
            : 'Turn QA test cases into framework-ready automation scripts. Scripts are assembled locally from SEPYANT templates — they are not executed, and nothing leaves your browser.'
        }
        right={
          <>
            <Chip color={C.fgMuted}>{FRAMEWORKS.length} frameworks</Chip>
            {usingProjectCases ? (
              <Chip
                color={C.accent}
                title={`Approved cases from ${projectState.projectName} (dev demo data) — scripts are still assembled locally`}
              >
                {caseList.length} approved cases
              </Chip>
            ) : (
              <Chip color={C.fgDim}>{AUTOMATION_TEST_CASES.length} demo cases</Chip>
            )}
          </>
        }
      />

      {/* ------------------------------------------------ step 1 — project */}
      <section aria-label="Step 1 — pick a project" style={{ marginBottom: 18 }}>
        <p style={SECTION_LABEL}>Step 1 — Project</p>
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Select
              value={selectedProjectId}
              onChange={handleProjectChange}
              options={[
                { value: '', label: 'Demo cases (no project)' },
                ...projects.map((p) => ({ value: p.id, label: p.name })),
              ]}
              ariaLabel="Project supplying the test cases"
              width={280}
            />
            {usingProjectCases && (
              <Chip color={C.accent} title="Approved cases read from this project (dev demo data)">
                {projectState.projectName}
              </Chip>
            )}
            {projectLoading && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: C.fgMuted }}>
                <Loader2 size={13} className="sepyant-sparkle" />
                Loading project cases…
              </span>
            )}
          </div>
          <p style={{ margin: '10px 0 0', fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>{statusCopy}</p>
        </Card>
      </section>

      {/* ---------------------------------------------- step 2 — framework */}
      <section aria-label="Step 2 — pick a framework" style={{ marginBottom: 18 }}>
        <p style={SECTION_LABEL}>Step 2 — Framework</p>
        <div
          role="radiogroup"
          aria-label="Automation framework"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}
        >
          {FRAMEWORKS.map((f) => (
            <FrameworkCard
              key={f.id}
              name={f.name}
              tagline={f.tagline}
              description={f.description}
              focus={f.focus}
              Icon={f.icon}
              selected={f.id === framework.id}
              onSelect={() => updatePrefs({ framework: f.id, language: f.languages.includes(prefs.language) ? prefs.language : f.languages[0] })}
            />
          ))}
        </div>
      </section>

      {/* ---------------------------------------------- step 3 — test case */}
      <Card style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <p style={SECTION_LABEL}>Step 3 — Test case</p>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: C.fgMuted }}>
            {usingProjectCases
              ? `${caseList.length} approved of ${projectState.cases.length} project cases (dev demo data)`
              : `${caseList.length} demo cases`}
          </span>
        </div>
        {usingProjectCases && (
          <p style={{ margin: '0 0 10px', fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>
            Cases come from your project&apos;s approved test cases (dev demo data). Cases still pending approval stay hidden here until they are approved in the project workspace.
          </p>
        )}
        {projectLoading ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 2px', fontSize: 12, color: C.fgMuted }}>
            <Loader2 size={14} className="sepyant-sparkle" />
            Loading project cases…
          </div>
        ) : (
          <>
            <div
              role="radiogroup"
              aria-label="Test case"
              className="sepyant-scroll"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 302, overflowY: 'auto', paddingRight: 2 }}
            >
              {caseList.map((c) => {
                const selected = c.id === activeCase.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => updatePrefs({ caseId: c.id })}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      width: '100%',
                      minHeight: 44,
                      padding: '9px 12px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      textAlign: 'left',
                      background: selected ? alpha(C.accent, 5) : 'transparent',
                      border: `1px solid ${selected ? C.accent : 'transparent'}`,
                      fontFamily: 'inherit',
                    }}
                  >
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span
                        style={{
                          display: 'block',
                          fontSize: 12.5,
                          fontWeight: 500,
                          color: selected ? C.fg : C.fgDim,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {c.title}
                      </span>
                      <span style={{ display: 'block', fontSize: 10.5, color: C.fgMuted, marginTop: 2 }}>
                        {c.project} · {c.steps.length} steps
                      </span>
                    </span>
                    <Chip color={PRIORITY_COLOR[c.priority]}>{c.priority}</Chip>
                  </button>
                );
              })}
            </div>
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.border}`, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <p style={{ margin: 0, fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>
                <span style={{ color: C.fgDim, fontWeight: 600 }}>Preconditions — </span>
                {activeCase.preconditions || 'None recorded.'}
              </p>
              <p style={{ margin: 0, fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>
                <span style={{ color: C.success, fontWeight: 600 }}>Expected — </span>
                {activeCase.expected}
              </p>
            </div>
          </>
        )}
      </Card>

      {/* ---------------------------------- step 4 — language and generate */}
      <Card style={{ marginBottom: 18 }}>
        <p style={SECTION_LABEL}>Step 4 — Language</p>
        <FilterChips
          value={language}
          onChange={(v) => updatePrefs({ language: v as ScriptLang })}
          options={framework.languages.map((l) => ({ value: l, label: LANGUAGE_LABEL[l] }))}
          ariaLabel="Script language"
        />
        <p style={{ margin: '10px 0 0', fontFamily: 'var(--font-mono)', fontSize: 10.5, color: C.fgMuted }}>
          Downloads as sepyant-{framework.id}-{activeCase.id}.{downloadExt}
        </p>
        <div
          style={{
            marginTop: 14,
            paddingTop: 14,
            borderTop: `1px solid ${C.border}`,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <Button variant="primary" onClick={handleGenerate} disabled={generating} ariaLabel="Generate automation script">
            <Sparkles size={14} className={generating ? 'sepyant-sparkle' : undefined} />
            {generating ? 'Generating…' : 'Generate script'}
          </Button>
          <span style={{ fontSize: 11.5, color: C.fgMuted, lineHeight: 1.45, flex: '1 1 220px' }}>
            Template-based output generated in your browser — never executed.
          </span>
          {stale && (
            <Chip color={C.warning} title="The current selection differs from the generated script">
              Selection changed — regenerate
            </Chip>
          )}
        </div>
      </Card>

      {/* --------------------------------------------- generated script */}
      {output && outputFramework ? (
        <section aria-label="Generated script" className="sepyant-fade-in" style={{ marginBottom: 18 }}>
          <p style={SECTION_LABEL}>Generated script</p>
          <Card>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                marginBottom: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <outputFramework.icon size={16} color={C.accent} style={{ flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: C.fg }}>
                    {outputFramework.name} · {LANGUAGE_LABEL[output.language]}
                  </div>
                  <div style={{ fontSize: 11, color: C.fgMuted, marginTop: 2 }}>{output.caseTitle}</div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant="ghost" small onClick={handleCopy} ariaLabel="Copy script to clipboard">
                  <Copy size={13} /> Copy
                </Button>
                <Button variant="ghost" small onClick={handleDownload} ariaLabel="Download script file">
                  <Download size={13} /> Download
                </Button>
              </div>
            </div>
            <CodeBlock
              code={output.generated.code}
              lang={HIGHLIGHT_LANG[output.language]}
              lineIdPrefix="auto-line"
              focusLine={focusLine}
            />
            <p style={{ margin: '10px 0 0', fontSize: 11, color: C.fgMuted, fontStyle: 'italic' }}>
              Generated locally from templates — demo output, not executed.
            </p>
          </Card>
        </section>
      ) : (
        <div style={{ marginBottom: 18 }}>
          <EmptyState
            icon={<FileCode2 size={22} />}
            title="No script generated yet"
            body="Pick a project (or stay on demo cases), a framework, a test case and a language, then hit Generate. The script is assembled locally from SEPYANT templates — nothing is executed."
          />
        </div>
      )}

      {/* ---------------------------------- test case to script mapping */}
      {output && (
        <section aria-label="Test case to script mapping" style={{ marginBottom: 18 }}>
          <p style={SECTION_LABEL}>Test-case-to-script mapping</p>
          <Card>
            <p style={{ margin: '0 0 12px', fontSize: 11.5, color: C.fgMuted, lineHeight: 1.5 }}>
              Each step of the test case maps to the generated lines below. Click a row to jump to that step in the script.
            </p>
            <div className="sepyant-scroll" style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 560 }}>
                <thead>
                  <tr>
                    <th style={{ ...TH_STYLE, width: '38%' }}>Test case step</th>
                    <th style={TH_STYLE}>Generated code</th>
                  </tr>
                </thead>
                <tbody>
                  {output.generated.mapping.map((m, i) => {
                    const snippet = outputCodeLines.slice(m.lines[0] - 1, m.lines[1]).join('\n');
                    return (
                      <tr
                        key={`${m.anchor}-${i}`}
                        tabIndex={0}
                        title="Jump to this step in the script"
                        onClick={() => jumpToLine(m.lines[0])}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            jumpToLine(m.lines[0]);
                          }
                        }}
                        style={{ cursor: 'pointer', borderTop: `1px solid ${C.border}` }}
                      >
                        <td style={TD_STYLE}>
                          <span
                            style={{
                              display: 'block',
                              fontFamily: 'var(--font-mono)',
                              fontSize: 10.5,
                              fontWeight: 700,
                              color: C.accent,
                              marginBottom: 3,
                            }}
                          >
                            Step {i + 1}
                          </span>
                          <span style={{ fontSize: 12, color: C.fg, lineHeight: 1.45 }}>{m.step}</span>
                        </td>
                        <td style={TD_STYLE}>
                          <pre
                            className="sepyant-scroll"
                            style={{
                              margin: '0 0 4px',
                              background: C.bg,
                              border: `1px solid ${C.border}`,
                              borderRadius: 6,
                              padding: '8px 10px',
                              fontFamily: 'var(--font-mono)',
                              fontSize: 11,
                              lineHeight: 1.6,
                              overflowX: 'auto',
                            }}
                          >
                            <code style={{ fontFamily: 'inherit' }}>{highlightCode(snippet, HIGHLIGHT_LANG[output.language])}</code>
                          </pre>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: C.fgMuted }}>
                            lines {m.lines[0]}–{m.lines[1]}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </section>
      )}

      {/* ---------------------------------- configuration instructions */}
      <section aria-label="Configuration instructions">
        <p style={SECTION_LABEL}>Configuration instructions</p>
        <Card>
          <div style={{ fontSize: 13, fontWeight: 600, color: C.fg, marginBottom: 10 }}>{CONFIG_STEPS[framework.id].title}</div>
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {CONFIG_STEPS[framework.id].steps.map((s, i) => (
              <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <span
                  style={{
                    flexShrink: 0,
                    width: 18,
                    height: 18,
                    borderRadius: 5,
                    background: alpha(C.accent, 11),
                    border: `1px solid ${alpha(C.accent, 27)}`,
                    color: C.accent,
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginTop: 1,
                  }}
                >
                  {i + 1}
                </span>
                <span style={{ fontSize: 12, color: C.fgDim, lineHeight: 1.5 }}>{s}</span>
              </li>
            ))}
          </ol>
          <div
            style={{
              marginTop: 14,
              paddingTop: 12,
              borderTop: `1px solid ${C.border}`,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, fontWeight: 700, letterSpacing: '0.07em', color: C.fgMuted }}>
              RUN
            </span>
            <code
              style={{
                background: C.surface2,
                border: `1px solid ${C.border}`,
                borderRadius: 6,
                padding: '5px 9px',
                fontFamily: 'var(--font-mono)',
                fontSize: 11.5,
                color: C.success,
              }}
            >
              {runCommand}
            </code>
            <IconBtn
              label="Copy run command"
              onClick={async () => {
                const ok = await copyText(runCommand);
                if (ok) toast('Run command copied', 'success');
              }}
            >
              <Copy size={13} />
            </IconBtn>
          </div>
        </Card>
      </section>
    </AppShell>
  );
}
