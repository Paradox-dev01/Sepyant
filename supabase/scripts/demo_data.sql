-- =====================================================================
-- Sepyant demo data
--
-- Adds one demo project, full of realistic data, to ONE existing account.
-- Safe to run again: it replaces that account's previous demo project.
-- Remove it any time with demo_cleanup.sql.
--
-- HOW TO RUN
--   1. Change the email on the line marked  <-- CHANGE THIS
--      (the account must have signed in to Sepyant at least once).
--   2. Supabase Dashboard -> SQL Editor -> New query -> paste -> Run.
--
-- Demo projects are recognised by the name prefix "[DEMO] ".
-- =====================================================================

do $$
declare
  v_email      text := 'your.email@example.com';   -- <-- CHANGE THIS
  v_user_id    uuid;
  v_project_id uuid;
  v_result     jsonb;
begin
  -- ---------- find the account
  select id into v_user_id from auth.users where lower(email) = lower(v_email);
  if v_user_id is null then
    raise exception 'No account found for %. Sign in to Sepyant once with this email, then run again.', v_email;
  end if;

  -- ---------- replace any previous demo project for this account
  delete from public.projects where owner_id = v_user_id and name like '[DEMO] %';

  -- ---------- project
  insert into public.projects (owner_id, name, description)
  values (v_user_id, '[DEMO] ShopEasy Online Store',
          'Demo project with sample requirements, test plans, scenarios and test cases.')
  returning id into v_project_id;

  -- ---------- test plan 1: login & accounts
  v_result := public.save_generated_test_plan(
    v_project_id,
    'As a customer, I want to create an account and log in with my email and password, or with Google, so I can track my orders. Accounts lock for 15 minutes after 5 failed attempts. Users can reset a forgotten password by email.',
    '{
      "overview": "Verify account creation, login (email and Google), lockout after repeated failures, and password reset.",
      "scope": "Sign-up, email/password login, Google login, account lockout, password reset.",
      "out_of_scope": "Two-factor authentication; admin accounts.",
      "testing_approach": "Functional black-box testing with positive, negative and boundary cases.",
      "recommended_case_count": 7,
      "recommendation_reason": "Covers each main flow plus the most likely failure cases.",
      "scenarios": [
        {"title": "Account sign-up", "description": "New customers create an account.", "priority": "high",
         "test_cases": [
          {"title": "Sign up with valid details", "preconditions": "No account exists for the email.", "steps": ["Open the sign-up page", "Enter name, email and a valid password", "Click Sign up"], "test_data": "test.user@shopeasy.dev / Str0ng!Pass", "expected_result": "Account is created and the user is signed in.", "priority": "high", "severity": "high", "test_type": "functional"},
          {"title": "Sign up with an email already in use", "preconditions": "An account exists for the email.", "steps": ["Open the sign-up page", "Enter an existing email", "Click Sign up"], "test_data": "existing@shopeasy.dev", "expected_result": "An error says the email is already registered.", "priority": "medium", "severity": "medium", "test_type": "negative"}
        ]},
        {"title": "Login", "description": "Existing customers sign in.", "priority": "critical",
         "test_cases": [
          {"title": "Log in with correct email and password", "preconditions": "Account exists.", "steps": ["Open the login page", "Enter correct email and password", "Click Log in"], "expected_result": "User lands on the account dashboard.", "priority": "critical", "severity": "critical", "test_type": "functional"},
          {"title": "Log in with Google", "preconditions": "User has a Google account.", "steps": ["Open the login page", "Click Continue with Google", "Choose an account"], "expected_result": "User is signed in and returned to the store.", "priority": "high", "severity": "high", "test_type": "functional"},
          {"title": "Account locks after 5 failed attempts", "preconditions": "Account exists.", "steps": ["Enter a wrong password 5 times", "Enter the correct password"], "expected_result": "Login is blocked for 15 minutes with a clear message.", "priority": "high", "severity": "high", "test_type": "boundary", "needs_verification": true}
        ]},
        {"title": "Password reset", "description": "Customers recover access.", "priority": "medium",
         "test_cases": [
          {"title": "Request a password reset email", "preconditions": "Account exists.", "steps": ["Click Forgot password", "Enter the account email", "Submit"], "expected_result": "A reset link is emailed within 2 minutes.", "priority": "medium", "severity": "medium", "test_type": "functional"},
          {"title": "Use an expired reset link", "preconditions": "Reset link older than 1 hour.", "steps": ["Open the expired link"], "expected_result": "Page explains the link expired and offers a new one.", "priority": "low", "severity": "medium", "test_type": "negative"}
        ]}
      ]
    }'::jsonb
  );

  -- ---------- test plan 2: cart & checkout
  v_result := public.save_generated_test_plan(
    v_project_id,
    'As a customer, I want to add products to a cart, apply a discount code and pay by card, so I can buy items. Totals must include 5% VAT. Out-of-stock items cannot be added.',
    '{
      "overview": "Verify cart management, discount codes, VAT calculation and card payment.",
      "scope": "Add/remove cart items, quantity changes, discount codes, VAT, card payment.",
      "out_of_scope": "Delivery tracking; refunds.",
      "testing_approach": "Functional and calculation checks, with negative payment cases.",
      "recommended_case_count": 6,
      "recommendation_reason": "Money calculations and payment failures carry the highest risk.",
      "scenarios": [
        {"title": "Cart management", "description": "Adding and changing cart items.", "priority": "high",
         "test_cases": [
          {"title": "Add an in-stock product to the cart", "steps": ["Open a product page", "Click Add to cart"], "expected_result": "Cart count increases by 1 and the item is listed.", "priority": "high", "severity": "high", "test_type": "functional"},
          {"title": "Cannot add an out-of-stock product", "preconditions": "Product stock is 0.", "steps": ["Open the out-of-stock product", "Try to add it to the cart"], "expected_result": "Add to cart is disabled and shows Out of stock.", "priority": "medium", "severity": "medium", "test_type": "negative"}
        ]},
        {"title": "Discounts and totals", "description": "Price calculation.", "priority": "critical",
         "test_cases": [
          {"title": "Total includes 5% VAT", "steps": ["Add items worth 1000 BDT", "Open the cart"], "test_data": "Subtotal 1000 BDT", "expected_result": "VAT shows 50 BDT and total shows 1050 BDT.", "priority": "critical", "severity": "critical", "test_type": "functional"},
          {"title": "Apply a valid discount code", "steps": ["Add items to the cart", "Enter code SAVE10", "Click Apply"], "test_data": "SAVE10 = 10% off", "expected_result": "Subtotal drops by 10% before VAT is added.", "priority": "high", "severity": "high", "test_type": "functional"}
        ]},
        {"title": "Card payment", "description": "Paying for the order.", "priority": "critical",
         "test_cases": [
          {"title": "Pay with a valid card", "steps": ["Go to checkout", "Enter valid card details", "Click Pay"], "test_data": "Test card 4242 4242 4242 4242", "expected_result": "Order is confirmed and a confirmation email is sent.", "priority": "critical", "severity": "critical", "test_type": "functional"},
          {"title": "Declined card shows a clear error", "steps": ["Go to checkout", "Enter a card that will be declined", "Click Pay"], "test_data": "Test card 4000 0000 0000 0002", "expected_result": "Payment fails with a readable message; no order is created.", "priority": "high", "severity": "high", "test_type": "negative", "needs_verification": true}
        ]}
      ]
    }'::jsonb
  );

  -- ---------- make the data look "in progress": review and execution states
  update public.test_cases tc set approved = true,  status = 'passed'
  from public.test_scenarios ts join public.test_plans tp on tp.id = ts.test_plan_id
  where tc.test_scenario_id = ts.id and tp.project_id = v_project_id
    and tc.title in ('Sign up with valid details', 'Log in with correct email and password',
                     'Add an in-stock product to the cart', 'Pay with a valid card');

  update public.test_cases tc set approved = true,  status = 'failed'
  from public.test_scenarios ts join public.test_plans tp on tp.id = ts.test_plan_id
  where tc.test_scenario_id = ts.id and tp.project_id = v_project_id
    and tc.title in ('Total includes 5% VAT');

  update public.test_cases tc set approved = true,  status = 'blocked'
  from public.test_scenarios ts join public.test_plans tp on tp.id = ts.test_plan_id
  where tc.test_scenario_id = ts.id and tp.project_id = v_project_id
    and tc.title in ('Log in with Google');

  update public.test_plans set status = 'approved'
  where project_id = v_project_id
    and requirement_id in (select id from public.requirements
                           where project_id = v_project_id and raw_content like 'As a customer, I want to create an account%');

  -- ---------- a Copilot conversation
  insert into public.ai_conversations (project_id, user_id, messages_json)
  values (v_project_id, v_user_id, jsonb_build_array(
    jsonb_build_object('role', 'user',      'content', 'Which login test cases are highest risk?'),
    jsonb_build_object('role', 'assistant', 'content', 'The account lockout case: it is marked as needing verification and protects against password guessing. Run it first.')
  ));

  -- ---------- AI usage history (spread over the last week)
  insert into public.ai_usage_log (project_id, user_id, task_type, model_used, tokens_used, cost_estimate, created_at)
  values
    (v_project_id, v_user_id, 'test_plan_generation', 'openrouter/demo-model', 3120, 0, now() - interval '6 days'),
    (v_project_id, v_user_id, 'test_plan_generation', 'openrouter/demo-model', 2875, 0, now() - interval '3 days'),
    (v_project_id, v_user_id, 'copilot_chat',         'openrouter/demo-model',  640, 0, now() - interval '1 day');

  raise notice 'Demo project created for % (project id %)', v_email, v_project_id;
end;
$$;
