// DOM smoke test for the registration pages (Task 11). DEV-ONLY:
// drives the real FR/EN pages in jsdom against scripts/dev-api.mjs
// (fake db, no Supabase, no email). Not wired into `npm test` —
// jsdom is not a project dependency.
//
// How to run:
//   npm install --no-save jsdom
//   node scripts/smoke-registration.mjs
// (A jsdom installed under /tmp/node_modules is also picked up.)
//
// Covers: open/closed/test states, full registration + QR, duplicate
// neutral panel, client validation, manage prefill/save/401, the
// frozen read-only state when availability resolves AFTER the manage
// prefill, manage save omitting workshop keys when availability
// failed, and test-PIN field clearing after a 403.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let JSDOM;
let VirtualConsole;
try {
  ({ JSDOM, VirtualConsole } = await import('jsdom'));
} catch {
  const fallback = await import('/tmp/node_modules/jsdom/lib/api.js');
  ({ JSDOM, VirtualConsole } = fallback.default ?? fallback);
}

const vc = new VirtualConsole();
vc.on('jsdomError', (e) => console.log('JSDOMERR', e.detail?.message ?? e.message));
vc.on('error', (...a) => console.log('PAGEERR', ...a));

const WT = fileURLToPath(new URL('..', import.meta.url));
let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`);
  if (!cond) failures += 1;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(port, open) {
  const child = spawn('node', ['scripts/dev-api.mjs', String(port)], {
    cwd: WT,
    env: { ...process.env, REGISTRATION_OPEN: open ? '1' : '0' },
    stdio: 'pipe',
  });
  return new Promise((resolve) => {
    child.stdout.on('data', () => resolve(child));
    setTimeout(() => resolve(child), 1500);
  });
}

async function loadPage(url, beforeParseExtra) {
  const dom = await JSDOM.fromURL(url, {
    resources: 'usable',
    runScripts: 'dangerously',
    virtualConsole: vc,
    pretendToBeVisual: true,
    beforeParse(window) {
      window.confirm = () => true;
      window.fetch = (u, opts) => fetch(new URL(u, url), opts);
      if (beforeParseExtra) beforeParseExtra(window);
    },
  });
  await sleep(2500);
  return dom;
}

function fillMember(doc, n, first, last, email) {
  doc.getElementById(`m${n}-first_name`).value = first;
  doc.getElementById(`m${n}-last_name`).value = last;
  doc.getElementById(`m${n}-email`).value = email;
  doc.getElementById(`m${n}-phone`).value = '+212611111111';
  doc.getElementById(`m${n}-city`).value = 'Tanger';
  doc.getElementById(`m${n}-profile`).value = 'student';
}

function fillTeam(doc, name, memberEmail) {
  doc.getElementById('f-team-name').value = name;
  fillMember(doc, 1, 'Yassine', 'Bennani', memberEmail);
}

function fillForm(doc, email) {
  doc.getElementById('f-first_name').value = 'Amina';
  doc.getElementById('f-last_name').value = 'El Amrani';
  doc.getElementById('f-email').value = email;
  doc.getElementById('f-phone').value = '+212600000000';
  doc.getElementById('f-city').value = 'Tanger';
  doc.getElementById('f-profile').value = 'student';
  doc.getElementById('f-consent').checked = true;
}

function submitForm(dom) {
  dom.window.document
    .getElementById('registration-form')
    .dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

const manageSummary = (editable) => ({
  reference: 'SLW-2027-TEST99',
  status: 'active',
  days: ['2027-04-13', '2027-04-14'],
  workshops: { am: 'w-web', pm: null },
  attendee: {
    first_name: 'Amina',
    last_name: 'El Amrani',
    email: 'amina@example.ma',
    phone: '+212600000000',
    city: 'Tanger',
    profile: 'student',
    organization: null,
    locale: 'fr',
  },
  editable,
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// --- open server: full registration flow ---
const open = await startServer(4174, true);
try {
  const dom = await loadPage('http://127.0.0.1:4174/inscription');
  const doc = dom.window.document;
  check('form visible when open', doc.getElementById('registration-form-wrap').hidden === false);
  check('closed panel hidden when open', doc.getElementById('closed-panel').hidden === true);
  check('body has reg-open', doc.body.classList.contains('reg-open'));
  const amRadios = doc.querySelectorAll('#workshop-am-options input[type=radio]');
  check('am picker rendered (none + 3)', amRadios.length === 4);
  check('workshop counts rendered', doc.querySelector('#workshop-am-options .count')?.textContent.includes('inscrits'));
  check('fieldset disabled before Day 2', doc.getElementById('workshops-fieldset').disabled === true);

  const day2 = doc.getElementById('day-2027-04-14');
  day2.checked = true;
  day2.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  check('fieldset enabled after Day 2', doc.getElementById('workshops-fieldset').disabled === false);
  const amPick = [...amRadios].find((r) => r.value === 'w-web');
  amPick.checked = true;

  fillForm(doc, 'amina@example.ma');
  doc.getElementById('day-2027-04-13').checked = true;
  submitForm(dom);
  await sleep(1500);
  check('confirmation panel shown', doc.getElementById('confirmation-panel').hidden === false);
  const ref = doc.getElementById('conf-reference').textContent;
  check('reference shown', /^SLW-2027-/.test(ref));
  check('no QR rendered on page (email-only)', doc.querySelector('#qr-box svg') === null && doc.getElementById('conf-qr-note').hidden === false);
  check('summary lists Day 1 + workshop', doc.getElementById('conf-summary').textContent.includes('Jour 1') && doc.getElementById('conf-summary').textContent.includes('Développement Web'));
  dom.window.close();

  // duplicate -> neutral panel
  const dom2 = await loadPage('http://127.0.0.1:4174/inscription');
  const doc2 = dom2.window.document;
  fillForm(doc2, 'amina@example.ma');
  doc2.getElementById('day-2027-04-13').checked = true;
  submitForm(dom2);
  await sleep(1500);
  check('duplicate shows neutral panel', doc2.getElementById('neutral-panel').hidden === false);
  dom2.window.close();

  // hackathon team mode: Day 4 reveals the team section; a team of 3
  // registers with per-member outcomes on the confirmation panel.
  const domTeam = await loadPage('http://127.0.0.1:4174/inscription');
  const docTeam = domTeam.window.document;
  check('team section hidden before Day 4', docTeam.getElementById('team-section').hidden === true);
  const day4 = docTeam.getElementById('day-2027-04-16');
  day4.checked = true;
  day4.dispatchEvent(new domTeam.window.Event('change', { bubbles: true }));
  check('team section shown after Day 4', docTeam.getElementById('team-section').hidden === false);
  check('member-2 hidden at size 2', docTeam.getElementById('member-2').hidden === true);
  const size3 = docTeam.querySelector('input[name="team_size"][value="3"]');
  size3.checked = true;
  size3.dispatchEvent(new domTeam.window.Event('change', { bubbles: true }));
  check('member-2 shown at size 3', docTeam.getElementById('member-2').hidden === false);
  fillForm(docTeam, 'leader@example.ma');
  submitForm(domTeam);
  await sleep(800);
  check('Day 4 without team name blocked client-side', docTeam.getElementById('form-error-summary').hidden === false && docTeam.getElementById('confirmation-panel').hidden === true);
  check('team name error slot shown', docTeam.getElementById('err-team_name').hidden === false);
  fillTeam(docTeam, 'Code Atlas', 'yassine@example.ma');
  fillMember(docTeam, 2, 'Sara', 'Idrissi', 'sara@example.ma');
  submitForm(domTeam);
  await sleep(1500);
  check('team registration confirmed', docTeam.getElementById('confirmation-panel').hidden === false);
  check('team outcomes listed', docTeam.getElementById('conf-team').hidden === false && docTeam.querySelectorAll('#conf-team-list li').length === 3);
  check('team name shown on confirmation', docTeam.getElementById('conf-team-name').textContent === 'Code Atlas');
  check('team outcomes carry references', (docTeam.getElementById('conf-team-list').textContent.match(/SLW-2027-/g) ?? []).length === 3);
  domTeam.window.close();

  // duplicate member: already-registered outcome, no duplicate row
  const domDup = await loadPage('http://127.0.0.1:4174/inscription');
  const docDup = domDup.window.document;
  fillForm(docDup, 'leader2@example.ma');
  const day4Dup = docDup.getElementById('day-2027-04-16');
  day4Dup.checked = true;
  day4Dup.dispatchEvent(new domDup.window.Event('change', { bubbles: true }));
  fillTeam(docDup, 'Second Team', 'amina@example.ma');
  submitForm(domDup);
  await sleep(1500);
  check('duplicate member outcome shown', docDup.getElementById('confirmation-panel').hidden === false && docDup.getElementById('conf-team-list').textContent.includes('déjà inscrit'));
  domDup.window.close();

  // client validation errors
  const dom3 = await loadPage('http://127.0.0.1:4174/en/registration');
  const doc3 = dom3.window.document;
  submitForm(dom3);
  await sleep(800);
  check('EN validation summary shown', doc3.getElementById('form-error-summary').hidden === false);
  check('EN field error localized', doc3.getElementById('err-email').textContent.includes('required'));
  dom3.window.close();

  // manage mode with stubbed manage API (availability passes through)
  const summary = manageSummary(true);
  const dom4 = await loadPage('http://127.0.0.1:4174/inscription?manage=tok123', (window) => {
    const realFetch = window.fetch;
    window.fetch = (u, opts) => {
      const s = String(u);
      if (s.includes('/api/manage/')) {
        const method = opts?.method ?? 'GET';
        const body = method === 'GET' ? summary : { ...summary, days: ['2027-04-15'] };
        return Promise.resolve(jsonResponse(body));
      }
      return realFetch(u, opts);
    };
  });
  const doc4 = dom4.window.document;
  check('manage identity shown', doc4.getElementById('manage-identity').hidden === false && doc4.getElementById('manage-identity-email').textContent === 'amina@example.ma');
  check('manage prefill phone', doc4.getElementById('f-phone').value === '+212600000000');
  check('manage Day 2 prechecked + fieldset on', doc4.getElementById('day-2027-04-14').checked && !doc4.getElementById('workshops-fieldset').disabled);
  check('manage workshop prechecked', [...doc4.querySelectorAll('#workshop-am-options input')].find((r) => r.value === 'w-web')?.checked === true);
  submitForm(dom4);
  await sleep(1200);
  check('manage save shows confirmation without QR', doc4.getElementById('confirmation-panel').hidden === false && doc4.querySelector('#qr-box svg') === null);
  dom4.window.close();

  // manage team UI: leader sees the team line + rename field; removing
  // Day 4 reveals the leave-team hint; a rename rides the save payload.
  const teamSummary = {
    ...manageSummary(true),
    days: ['2027-04-16'],
    workshops: { am: null, pm: null },
    team: {
      name: 'Code Atlas',
      is_leader: true,
      members: [
        { name: 'Amina El Amrani', is_leader: true, status: 'active' },
        { name: 'Yassine Bennani', is_leader: false, status: 'active' },
      ],
    },
  };
  let teamPostBody = null;
  const domMT = await loadPage('http://127.0.0.1:4174/inscription?manage=tokteam', (window) => {
    const realFetch = window.fetch;
    window.fetch = (u, opts) => {
      const s = String(u);
      if (s.includes('/api/manage/')) {
        const method = opts?.method ?? 'GET';
        if (method !== 'GET') teamPostBody = JSON.parse(opts.body);
        return Promise.resolve(jsonResponse(teamSummary));
      }
      return realFetch(u, opts);
    };
  });
  const docMT = domMT.window.document;
  check('manage team block shown', docMT.getElementById('manage-team').hidden === false && docMT.getElementById('manage-team-line').textContent.includes('Code Atlas'));
  check('manage team members listed', docMT.querySelectorAll('#manage-team-members li').length === 2);
  check('leader rename field shown + prefilled', docMT.getElementById('team-rename-row').hidden === false && docMT.getElementById('f-team-name-manage').value === 'Code Atlas');
  const day4MT = docMT.getElementById('day-2027-04-16');
  day4MT.checked = false;
  day4MT.dispatchEvent(new domMT.window.Event('change', { bubbles: true }));
  check('leave-team hint on Day 4 uncheck', docMT.getElementById('leave-team-hint').hidden === false);
  day4MT.checked = true;
  day4MT.dispatchEvent(new domMT.window.Event('change', { bubbles: true }));
  docMT.getElementById('f-team-name-manage').value = 'Atlas Code';
  submitForm(domMT);
  await sleep(1200);
  check('rename rides the manage payload', teamPostBody !== null && teamPostBody.team_name === 'Atlas Code');
  domMT.window.close();

  // frozen manage mode, availability resolves AFTER the manage GET:
  // the late render must not re-enable the workshop radios.
  const frozenSummary = manageSummary(false);
  const domF = await loadPage('http://127.0.0.1:4174/inscription?manage=tokfrozen', (window) => {
    const realFetch = window.fetch;
    window.fetch = (u, opts) => {
      const s = String(u);
      if (s.includes('/api/manage/')) {
        return Promise.resolve(jsonResponse(frozenSummary));
      }
      if (s.includes('/api/availability')) {
        return sleep(1500).then(() => realFetch(u, opts));
      }
      return realFetch(u, opts);
    };
  });
  await sleep(1500);
  const docF = domF.window.document;
  const frozenRadios = [...docF.querySelectorAll('#workshop-am-options input, #workshop-pm-options input')];
  check('frozen: late availability rendered radios', frozenRadios.length === 8);
  check('frozen: all workshop radios disabled after late render', frozenRadios.every((r) => r.disabled === true));
  check('frozen: workshops fieldset disabled', docF.getElementById('workshops-fieldset').disabled === true);
  check('frozen: pick preserved (w-web checked)', frozenRadios.find((r) => r.value === 'w-web')?.checked === true);
  check('frozen: day checkboxes disabled', [...docF.querySelectorAll('input[name="days[]"]')].every((el) => el.disabled === true));
  check('frozen: note visible, submit hidden', docF.getElementById('frozen-note').hidden === false && docF.getElementById('submit-btn').hidden === true);
  const otherRadio = frozenRadios.find((r) => r.value === 'w-ai');
  otherRadio.click();
  check('frozen: clicking a disabled radio changes nothing', otherRadio.checked === false && frozenRadios.find((r) => r.value === 'w-web').checked === true);
  domF.window.close();

  // availability failure: manage save must omit the workshops key
  // (never send {am:null,pm:null} and silently clear unseen picks).
  let managePostBody = null;
  const domA = await loadPage('http://127.0.0.1:4174/inscription?manage=tok123', (window) => {
    const realFetch = window.fetch;
    window.fetch = (u, opts) => {
      const s = String(u);
      if (s.includes('/api/availability')) {
        return Promise.resolve(jsonResponse({ error: 'server_config' }, 500));
      }
      if (s.includes('/api/manage/')) {
        const method = opts?.method ?? 'GET';
        if (method !== 'GET') managePostBody = JSON.parse(opts.body);
        return Promise.resolve(jsonResponse(summary));
      }
      return realFetch(u, opts);
    };
  });
  const docA = domA.window.document;
  check('availability failure: workshops unavailable note', docA.getElementById('workshop-am-options').textContent.length > 0 && docA.querySelectorAll('#workshop-am-options input').length === 0);
  submitForm(domA);
  await sleep(1200);
  check('availability failure: manage save omits workshops key', managePostBody !== null && !('workshops' in managePostBody));
  domA.window.close();

  // manage 401 -> invalid link panel
  const dom5 = await loadPage('http://127.0.0.1:4174/inscription?manage=bad', (window) => {
    const realFetch = window.fetch;
    window.fetch = (u, opts) => {
      if (String(u).includes('/api/manage/')) {
        return Promise.resolve(jsonResponse({ error: 'invalid_token' }, 401));
      }
      return realFetch(u, opts);
    };
  });
  check('invalid manage link panel', dom5.window.document.getElementById('invalid-link-panel').hidden === false);
  dom5.window.close();
} finally {
  open.kill();
}

// --- closed server ---
const closed = await startServer(4175, false);
try {
  const dom = await loadPage('http://127.0.0.1:4175/inscription');
  const doc = dom.window.document;
  check('closed: form hidden', doc.getElementById('registration-form-wrap').hidden === true);
  check('closed: notify panel visible', doc.getElementById('closed-panel').hidden === false);
  dom.window.close();

  const domT = await loadPage('http://127.0.0.1:4175/inscription?test=1');
  const docT = domT.window.document;
  check('test mode: banner + form visible', docT.getElementById('test-mode-banner').hidden === false && docT.getElementById('registration-form-wrap').hidden === false);
  fillForm(docT, 'test@example.ma');
  docT.getElementById('f-test-pin').value = '1234';
  docT.getElementById('day-2027-04-16').checked = true;
  fillTeam(docT, 'Test Team', 'testmate@example.ma');
  submitForm(domT);
  await sleep(1500);
  check('test mode: registration succeeds with PIN', docT.getElementById('confirmation-panel').hidden === false);
  domT.window.close();

  // wrong test PIN: 403 clears the PIN field instead of looping
  // into the closed panel; correcting it lets the submit succeed.
  const domP = await loadPage('http://127.0.0.1:4175/inscription?test=1');
  const docP = domP.window.document;
  fillForm(docP, 'pin@example.ma');
  docP.getElementById('f-test-pin').value = '9999';
  docP.getElementById('day-2027-04-16').checked = true;
  fillTeam(docP, 'Pin Team', 'pinmate@example.ma');
  submitForm(domP);
  await sleep(1200);
  check('test PIN rejected: form stays, error shown', docP.getElementById('registration-form-wrap').hidden === false && docP.getElementById('form-error-summary').hidden === false);
  check('test PIN rejected: closed panel not shown', docP.getElementById('closed-panel').hidden === true);
  check('test PIN rejected: field cleared', docP.getElementById('f-test-pin').value === '');
  docP.getElementById('f-test-pin').value = '1234';
  submitForm(domP);
  await sleep(1500);
  check('test PIN corrected: registration succeeds', docP.getElementById('confirmation-panel').hidden === false);
  domP.window.close();
} finally {
  closed.kill();
}

console.log(failures === 0 ? 'SMOKE OK' : `SMOKE ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
