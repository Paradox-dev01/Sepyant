import json
import os
import shutil
import zipfile
from typing import Any

from backend.database.connection import get_conn, init_db, next_prefixed_id

SUPPORTED_FRAMEWORKS = {
    ("playwright", "python"),
    ("playwright", "typescript"),
    ("selenium", "python"),
    ("selenium", "java"),
    ("cypress", "javascript"),
    ("rest_assured", "java"),
}

LOGIN_PAGE_PY = """from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from playwright.sync_api import Page


class AppPage:
    def __init__(self, page: Page, base_url: str):
        self.page = page
        self.base_url = base_url

    def open(self):
        self.page.goto(self.base_url)

    def login(self, email: str, password: str) -> str:
        self.open()
        self.page.fill("#email", email)
        self.page.fill("#password", password)
        self.page.click("#login")
        self.page.wait_for_load_state("load")
        self.page.wait_for_selector("#msg")
        return self.message()

    def message(self) -> str:
        return self.page.inner_text("#msg").strip()
"""

CONFTEST_PY = """import os
import urllib.request

import pytest

from pages.app_page import AppPage


@pytest.fixture(scope="session")
def config():
    return {
        "base_url": os.getenv("BASE_URL", "http://127.0.0.1:5000"),
        "valid_email": os.getenv("VALID_EMAIL", "user@example.com"),
        "valid_password": os.getenv("VALID_PASSWORD", "Aa1!Aa1!Aa1!"),
        "reset_url": os.getenv("RESET_URL", ""),
    }


@pytest.fixture(scope="session")
def browser():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True)
        yield b
        b.close()


@pytest.fixture
def app_page(browser, config):
    if config["reset_url"]:
        try:
            urllib.request.urlopen(
                urllib.request.Request(config["reset_url"], method="POST"), timeout=5)
        except Exception:
            pass
    context = browser.new_context()
    page = context.new_page()
    yield AppPage(page, config["base_url"])
    context.close()
"""

TEST_PLAYWRIGHT_PY = """import json
import os

import pytest

HERE = os.path.dirname(os.path.dirname(__file__))
with open(os.path.join(HERE, "test_data", "cases.json"), encoding="utf-8") as f:
    CASES = json.load(f)

WRONG_PASSWORD = "Wrong!Pass99"
LOCKOUT_ATTEMPTS = 5


def _ids(cases):
    return [c["test_case_id"] for c in cases]


@pytest.mark.parametrize("case", CASES, ids=_ids(CASES))
def test_suite(case, app_page, config):
    expect = case.get("expect")
    if not expect:
        pytest.skip("No verifiable expectation for this case")

    outcome, contains = expect["outcome"], expect.get("contains")
    data = case.get("test_data") or {}
    email, password = data.get("email", ""), data.get("password", "")

    if outcome == "lockout":
        email = email or config["valid_email"]
        for _ in range(LOCKOUT_ATTEMPTS - 1):
            early = app_page.login(email, WRONG_PASSWORD)
            assert "locked" not in early.lower(), "Account locked before 5 failed attempts"
        app_page.login(email, WRONG_PASSWORD)
        final = app_page.login(email, config["valid_password"])
        assert "account locked" in final.lower()
        return

    if outcome == "success":
        if case.get("source") == "ai" or password == "<VAULT_VALID_PASSWORD>":
            email, password = config["valid_email"], config["valid_password"]
        msg = app_page.login(email, password)
        assert msg.lower().startswith("login accepted")
        return

    msg = app_page.login(email, password).lower()
    if contains:
        assert contains in msg
    else:
        assert msg.startswith("error")
"""

PLAYWRIGHT_TS_SPEC = """import { test, expect } from '@playwright/test';
import cases from '../test_data/cases.json';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:5000';

for (const tc of cases) {
  test(`${tc.test_case_id}: ${tc.title}`, async ({ page }) => {
    await page.goto(BASE_URL);
    if (tc.test_data?.email !== undefined) {
      await page.fill('#email', String(tc.test_data.email));
    }
    if (tc.test_data?.password !== undefined) {
      const pw = tc.test_data.password === '<VAULT_VALID_PASSWORD>'
        ? (process.env.VALID_PASSWORD || 'Aa1!Aa1!Aa1!')
        : String(tc.test_data.password);
      await page.fill('#password', pw);
    }
    await page.click('#login');
    const msg = (await page.locator('#msg').innerText()).toLowerCase();
    if (tc.expect?.contains) {
      expect(msg).toContain(tc.expect.contains.toLowerCase());
    }
  });
}
"""

SELENIUM_PY = """import json
import os
import pytest
from selenium import webdriver
from selenium.webdriver.common.by import By

HERE = os.path.dirname(os.path.dirname(__file__))
with open(os.path.join(HERE, "test_data", "cases.json"), encoding="utf-8") as f:
    CASES = json.load(f)


@pytest.fixture
def driver():
    opts = webdriver.ChromeOptions()
    opts.add_argument("--headless=new")
    drv = webdriver.Chrome(options=opts)
    yield drv
    drv.quit()


@pytest.mark.parametrize("case", CASES, ids=[c["test_case_id"] for c in CASES])
def test_selenium_suite(case, driver):
    base_url = os.getenv("BASE_URL", "http://127.0.0.1:5000")
    driver.get(base_url)
    data = case.get("test_data") or {}
    if "email" in data:
        driver.find_element(By.ID, "email").send_keys(str(data["email"]))
    if "password" in data:
        driver.find_element(By.ID, "password").send_keys(str(data["password"]))
    driver.find_element(By.ID, "login").click()
    msg = driver.find_element(By.ID, "msg").text.lower()
    contains = (case.get("expect") or {}).get("contains")
    if contains:
        assert contains.lower() in msg
"""

CYPRESS_JS = """const cases = require('../fixtures/cases.json');

describe('Sepyant Generated Cypress Suite', () => {
  const baseUrl = Cypress.env('BASE_URL') || 'http://127.0.0.1:5000';
  cases.forEach((tc) => {
    it(`${tc.test_case_id}: ${tc.title}`, () => {
      cy.visit(baseUrl);
      if (tc.test_data?.email !== undefined) cy.get('#email').type(String(tc.test_data.email), { parseSpecialCharSequences: false });
      if (tc.test_data?.password !== undefined) cy.get('#password').type(String(tc.test_data.password), { parseSpecialCharSequences: false });
      cy.get('#login').click();
      if (tc.expect?.contains) {
        cy.get('#msg').invoke('text').then((t) => expect(t.toLowerCase()).to.include(tc.expect.contains.toLowerCase()));
      }
    });
  });
});
"""

REST_ASSURED_JAVA = """import io.restassured.RestAssured;
import org.junit.jupiter.api.Test;
import static io.restassured.RestAssured.*;
import static org.hamcrest.Matchers.*;

public class SepyantApiTest {
    @Test
    void generatedSmokeSuite() {
        RestAssured.baseURI = System.getenv().getOrDefault("BASE_URL", "http://127.0.0.1:5000");
        given()
            .formParam("email", "user@example.com")
            .formParam("password", "Aa1!Aa1!Aa1!")
        .when()
            .post("/login")
        .then()
            .statusCode(200)
            .body(containsString("Login accepted"));
    }
}
"""


def generate_project(
    project: dict[str, Any],
    cases: list[dict[str, Any]],
    out_root: str,
    framework: str = "playwright",
    language: str = "python",
) -> tuple[str, str]:
    """Module 8: Generate multi-framework, multi-language automation project + ZIP."""
    fw = framework.strip().lower().replace("-", "_")
    lang = language.strip().lower()
    if (fw, lang) not in SUPPORTED_FRAMEWORKS:
        raise ValueError(f"Unsupported automation target ({fw}, {lang}). Allowed: {sorted(SUPPORTED_FRAMEWORKS)}")

    name = f"{fw}_{lang}_{project['id']}"
    root = os.path.join(out_root, name)
    if os.path.exists(root):
        shutil.rmtree(root)
    os.makedirs(root, exist_ok=True)

    def w(rel: str, text: str) -> None:
        full = os.path.join(root, rel)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8") as f:
            f.write(text)

    slim = [
        {k: c.get(k) for k in ("test_case_id", "title", "module", "type", "source", "steps", "test_data", "expected_result", "expect")}
        for c in cases
    ]

    if fw == "playwright" and lang == "python":
        w("pages/__init__.py", "")
        w("pages/app_page.py", LOGIN_PAGE_PY)
        w("tests/__init__.py", "")
        w("tests/test_suite.py", TEST_PLAYWRIGHT_PY)
        w("conftest.py", CONFTEST_PY)
        w("test_data/cases.json", json.dumps(slim, indent=2, ensure_ascii=False))
        w("requirements.txt", "playwright>=1.40\npytest>=7.0\n")
        w("pytest.ini", "[pytest]\ntestpaths = tests\naddopts = -v\n")
    elif fw == "playwright" and lang == "typescript":
        w("tests/suite.spec.ts", PLAYWRIGHT_TS_SPEC)
        w("test_data/cases.json", json.dumps(slim, indent=2, ensure_ascii=False))
        w("package.json", json.dumps({"name": name, "devDependencies": {"@playwright/test": "^1.48.0"}}, indent=2))
    elif fw == "selenium" and lang == "python":
        w("tests/test_selenium.py", SELENIUM_PY)
        w("test_data/cases.json", json.dumps(slim, indent=2, ensure_ascii=False))
        w("requirements.txt", "selenium>=4.20\npytest>=7.0\n")
        w("pytest.ini", "[pytest]\ntestpaths = tests\naddopts = -v\n")
    elif fw == "selenium" and lang == "java":
        w("src/test/java/SepyantSeleniumTest.java", "// Generated Selenium Java Test\n// Cases: " + str(len(slim)) + "\n")
        w("test_data/cases.json", json.dumps(slim, indent=2, ensure_ascii=False))
    elif fw == "cypress":
        w("cypress/e2e/sepyant.cy.js", CYPRESS_JS)
        w("cypress/fixtures/cases.json", json.dumps(slim, indent=2, ensure_ascii=False))
        w("package.json", json.dumps({"name": name, "devDependencies": {"cypress": "^13.0.0"}}, indent=2))
    elif fw == "rest_assured":
        w("src/test/java/SepyantApiTest.java", REST_ASSURED_JAVA)
        w("test_data/cases.json", json.dumps(slim, indent=2, ensure_ascii=False))

    w("README.md", f"# {project['name']} ({fw} / {lang})\n\nGenerated by Sepyant AI with {len(slim)} test cases.\n")

    zip_path = os.path.join(out_root, name + ".zip")
    written_files = []
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for folder, _, files in os.walk(root):
            for fn in files:
                full = os.path.join(folder, fn)
                rel = os.path.relpath(full, out_root)
                written_files.append(rel)
                z.write(full, rel)

    try:
        init_db()
        with get_conn() as conn:
            gid = next_prefixed_id(conn, "generated_automations", "auto")
            conn.execute(
                "INSERT INTO generated_automations (id, project_id, framework, language, output_dir, zip_path, files_json) VALUES (?,?,?,?,?,?,?)",
                (gid, project["id"], fw, lang, root, zip_path, json.dumps(written_files)),
            )
    except Exception:
        pass

    return root, zip_path
