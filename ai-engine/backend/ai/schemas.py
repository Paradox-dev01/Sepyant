from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator


GroundingTag = Literal["observed", "derived", "assumed"]


class UserStory(BaseModel):
    as_a: str
    i_want: str
    so_that: str


class AcceptanceCriterion(BaseModel):
    given: str
    when: str
    then: str


class RequirementAnalysisOutput(BaseModel):
    actors: list[str] = Field(default_factory=list)
    business_rules: list[str] = Field(default_factory=list)
    validation_rules: list[str] = Field(default_factory=list)
    dependencies: list[str] = Field(default_factory=list)
    ambiguities: list[str] = Field(default_factory=list)
    missing_acceptance_criteria: list[str] = Field(default_factory=list)
    risk_areas: list[str] = Field(default_factory=list)
    user_stories: list[UserStory] = Field(default_factory=list)
    acceptance_criteria: list[AcceptanceCriterion] = Field(default_factory=list)
    grounding_tag: GroundingTag = "derived"


class TestPlanOutput(BaseModel):
    title: str
    objective: str
    scope_in: list[str] = Field(default_factory=list)
    scope_out: list[str] = Field(default_factory=list)
    test_types: list[str] = Field(default_factory=list)
    entry_criteria: list[str] = Field(default_factory=list)
    exit_criteria: list[str] = Field(default_factory=list)
    environments: list[str] = Field(default_factory=list)
    risks_mitigations: list[dict[str, str]] = Field(default_factory=list)
    recommended_case_count: int = Field(default=12, ge=1, le=200)
    grounding_tag: GroundingTag = "derived"


class FrontendTestCaseSchema(BaseModel):
    """Matches Paradox-dev01/Sepyant Next.js TestCaseSchema."""
    title: str
    preconditions: str = ""
    steps: list[str] = Field(min_length=1)
    test_data: str = ""
    expected_result: str
    priority: Literal["low", "medium", "high", "critical"] = "medium"
    severity: Literal["low", "medium", "high", "critical"] = "medium"
    test_type: str = "functional"
    needs_verification: bool = False

    @field_validator("priority", "severity", mode="before")
    @classmethod
    def _lower_enum(cls, v: Any) -> str:
        s = str(v or "medium").strip().lower()
        return s if s in {"low", "medium", "high", "critical"} else "medium"

    @field_validator("test_data", mode="before")
    @classmethod
    def _coerce_test_data(cls, v: Any) -> str:
        if isinstance(v, str):
            return v
        if isinstance(v, dict):
            import json
            return json.dumps(v, ensure_ascii=False)
        return str(v or "")


class FrontendTestScenarioSchema(BaseModel):
    """Matches Paradox-dev01/Sepyant Next.js TestScenarioSchema."""
    title: str
    description: str = ""
    priority: Literal["low", "medium", "high", "critical"] = "medium"
    test_cases: list[FrontendTestCaseSchema] = Field(min_length=1)

    @field_validator("priority", mode="before")
    @classmethod
    def _lower_enum(cls, v: Any) -> str:
        s = str(v or "medium").strip().lower()
        return s if s in {"low", "medium", "high", "critical"} else "medium"


class FrontendTestPlanGenerationSchema(BaseModel):
    """Exact contract for Paradox-dev01/Sepyant app/api/ai/generate-test-plan/route.ts."""
    overview: str
    scope: str
    out_of_scope: str = ""
    testing_approach: str
    scenarios: list[FrontendTestScenarioSchema] = Field(min_length=1)
    recommended_case_count: int | None = None
    recommendation_reason: str | None = None


class TestStrategyOutput(BaseModel):
    strategy_type: str = "risk_based"
    test_pyramid: dict[str, str] = Field(default_factory=dict)
    design_techniques: list[str] = Field(default_factory=list)
    automation_approach: str = ""
    defect_triage_policy: str = ""
    quality_gates: list[str] = Field(default_factory=list)
    grounding_tag: GroundingTag = "derived"


class TestScenarioItem(BaseModel):
    scenario_id: str
    title: str
    module: str = "Core"
    description: str
    priority: Literal["High", "Medium", "Low"] = "Medium"
    risk_level: Literal["Critical", "High", "Medium", "Low"] = "Medium"
    techniques: list[str] = Field(default_factory=list)
    recommended_cases: int = Field(default=3, ge=1, le=50)
    grounding_tag: GroundingTag = "derived"


class TestScenarioListOutput(BaseModel):
    scenarios: list[TestScenarioItem] = Field(min_length=1)


class ExpectSpec(BaseModel):
    outcome: Literal["success", "failure", "lockout", "redirect", "status", "element_visible"]
    contains: str | None = None
    status_code: int | None = None
    selector: str | None = None


class TestCaseItem(BaseModel):
    test_case_id: str
    title: str
    module: str = "General"
    type: str = "functional"
    technique: str = "functional"
    priority: Literal["High", "Medium", "Low"] = "Medium"
    severity: Literal["Critical", "High", "Medium", "Low"] = "Medium"
    precondition: str = ""
    steps: list[str] = Field(min_length=1)
    test_data: dict[str, Any] = Field(default_factory=dict)
    expected_result: str
    expect: ExpectSpec | None = None
    grounding_tag: GroundingTag = "derived"
    needs_verification: bool = False

    @field_validator("type")
    @classmethod
    def _norm_type(cls, v: str) -> str:
        allowed = {
            "positive", "negative", "boundary", "equivalence", "decision_table",
            "state_transition", "pairwise", "error_guessing", "functional",
            "security", "accessibility", "cross_browser", "mobile", "api", "performance",
        }
        val = v.strip().lower().replace(" ", "_").replace("-", "_")
        return val if val in allowed else "functional"

    @field_validator("priority", mode="before")
    @classmethod
    def _norm_priority(cls, v: Any) -> str:
        s = str(v or "Medium").strip().capitalize()
        return s if s in {"High", "Medium", "Low"} else "Medium"

    @field_validator("severity", mode="before")
    @classmethod
    def _norm_severity(cls, v: Any) -> str:
        s = str(v or "Medium").strip().capitalize()
        return s if s in {"Critical", "High", "Medium", "Low"} else "Medium"


class TestCaseListOutput(BaseModel):
    test_cases: list[TestCaseItem] = Field(min_length=1)


class BugRcaOutput(BaseModel):
    possible_cause: str
    suggested_checks: list[str] = Field(min_length=1, max_length=6)
    affected_layer: Literal["frontend", "backend", "validation", "auth", "network", "database", "unknown"] = "unknown"
    confidence: float = Field(default=0.65, ge=0.0, le=1.0)

    @field_validator("possible_cause")
    @classmethod
    def _must_hedge(cls, v: str) -> str:
        text = v.strip()
        if not text:
            raise ValueError("possible_cause cannot be empty")
        hedges = ("possible", "possibly", "may", "might", "could", "likely", "hypothesis", "appears")
        if not any(h in text.lower() for h in hedges):
            text = "Possible cause: " + text
        return text


class AiReviewOutput(BaseModel):
    overall_quality_score: int = Field(ge=0, le=100)
    duplicates: list[dict[str, Any]] = Field(default_factory=list)
    coverage_gaps: list[str] = Field(default_factory=list)
    weak_assertions: list[dict[str, str]] = Field(default_factory=list)
    naming_improvements: list[dict[str, str]] = Field(default_factory=list)
    missing_scenarios: list[str] = Field(default_factory=list)


class MindMapNode(BaseModel):
    label: str
    category: str = "node"
    children: list["MindMapNode"] = Field(default_factory=list)


MindMapNode.model_rebuild()


class MindMapOutput(BaseModel):
    root: MindMapNode
    mermaid: str = ""
