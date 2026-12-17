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

function fire(dom, el, type) {
  el.dispatchEvent(new dom.window.Event(type, { bubbles: true, cancelable: true }));
}

function typeInto(dom, id, value) {
  const el = dom.window.document.getElementById(id);
  el.value = value;
  fire(dom, el, 'input');
  return el;
}

function setDay(dom, day, checked) {
  const el = dom.window.document.getElementById(`day-${day}`);
  el.checked = checked;
  fire(dom, el, 'change');
  return el;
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
  check('workshop counts rendered', doc.querySelector('#workshop-am-options .count')?.textContent === '(1 inscrit)');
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
  // Audit H2: only the leader row carries a reference chip; member
  // rows read the uniform e-mail-sent line.
  const teamRows = [...docTeam.querySelectorAll('#conf-team-list li')].map((li) => li.textContent);
  check('team outcomes: leader reference only, members uniform', (docTeam.getElementById('conf-team-list').textContent.match(/SLW-2027-/g) ?? []).length === 1 && teamRows.slice(1).every((r) => r.includes('E-mail envoyé ✓') && !/SLW-2027-/.test(r)));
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
  // Audit H2: the duplicate member renders exactly like a fresh
  // member — uniform e-mail-sent line, nothing reveals the
  // pre-existing registration.
  check('duplicate member outcome is uniform', docDup.getElementById('confirmation-panel').hidden === false && docDup.getElementById('conf-team-list').textContent.includes('E-mail envoyé ✓') && !docDup.getElementById('conf-team-list').textContent.includes('Déjà inscrit'));
  const dupRows = [...docDup.querySelectorAll('#conf-team-list li')].map((li) => li.textContent);
  check('duplicate member row has no reference or QR marker', dupRows.length === 2 && !/SLW-2027-/.test(dupRows[1]) && !dupRows[1].includes('QR envoyé') && dupRows[1].includes('E-mail envoyé ✓'));
  check('leader row carries reference chip + QR marker', /SLW-2027-/.test(dupRows[0]) && dupRows[0].includes('QR envoyé ✓'));
  domDup.window.close();

  // Direction C behavior: state model, gated error display, recap,
  // chips, day cards, coords collapse.
  const domC = await loadPage('http://127.0.0.1:4174/inscription');
  const docC = domC.window.document;
  check('C: recap blocker hidden on pristine load', docC.getElementById('recap-blocker').hidden === true);
  check('C: no field error shown before interaction', docC.getElementById('err-email').hidden === true);
  check('C: workshops pill hidden before Day 2', docC.getElementById('pill-workshops').hidden === true && docC.getElementById('sec-workshops').hidden === true);
  check('C: team pill hidden before Day 4', docC.getElementById('pill-team').hidden === true);
  check('C: recap team says Sans équipe without Day 4', docC.getElementById('recap-team').textContent === 'Sans équipe');

  const emailC = typeInto(domC, 'f-email', 'not-an-email');
  check('C: typing alone shows no field error yet', docC.getElementById('err-email').hidden === true);
  fire(domC, emailC, 'focusout');
  check('C: blur reveals the field error', docC.getElementById('err-email').hidden === false);
  check('C: blocker appears after touched-invalid blur', docC.getElementById('recap-blocker').hidden === false);
  typeInto(domC, 'f-email', 'camille@example.ma');
  check('C: fixing the field clears its error live', docC.getElementById('err-email').hidden === true);

  typeInto(domC, 'f-first_name', 'Camille');
  typeInto(domC, 'f-last_name', 'Haddad');
  check('C: recap identity follows typing', docC.getElementById('recap-identity').textContent.includes('Camille Haddad'));
  check('C: rail coords sub shows the name', docC.getElementById('rail-coords-sub').textContent === 'Camille Haddad');
  check('C: leader card mirrors name + e-mail', docC.getElementById('leader-name').textContent === 'Camille Haddad' && docC.getElementById('leader-email').textContent === 'camille@example.ma');

  const devChip = docC.querySelector('[data-profile="developer"]');
  devChip.click();
  check('C: profile chip writes the select', docC.getElementById('f-profile').value === 'developer');
  check('C: profile chip pressed state syncs', devChip.getAttribute('aria-pressed') === 'true');

  const day2C = setDay(domC, '2027-04-14', true);
  check('C: Day 2 reveals workshops section + pill', docC.getElementById('sec-workshops').hidden === false && docC.getElementById('pill-workshops').hidden === false);
  check('C: day card marked selected', day2C.closest('.day-card').classList.contains('is-selected'));
  check('C: recap days lists 14 avril', docC.getElementById('recap-days').textContent.includes('14 avril'));
  check('C: days pill complete after a day is chosen', docC.getElementById('pill-days').classList.contains('is-complete'));
  const amPickC = [...docC.querySelectorAll('#workshop-am-options input')].find((r) => r.value === 'w-web');
  amPickC.click();
  check('C: workshop card marked selected', amPickC.closest('.ws-card').classList.contains('is-selected'));
  check('C: recap workshops names the pick', docC.getElementById('recap-workshops').textContent.includes('Développement Web'));

  const pillDays = docC.getElementById('pill-days');
  pillDays.click();
  check('C: pill click activates the step', pillDays.classList.contains('is-active'));
  check('C: pill click does not auto-collapse incomplete coords', docC.getElementById('identity-fields').hidden === false && docC.getElementById('coords-summary').hidden === true);

  typeInto(domC, 'f-phone', '+212600000000');
  typeInto(domC, 'f-city', 'Tanger');
  check('C: coords pill complete when identity valid', docC.getElementById('pill-coords').classList.contains('is-complete'));
  docC.getElementById('coords-collapse-btn').click();
  check('C: coords collapse shows the summary row', docC.getElementById('identity-fields').hidden === true && docC.getElementById('coords-summary').hidden === false);
  check('C: coords summary carries name + contact line', docC.getElementById('coords-summary-name').textContent === 'Camille Haddad' && docC.getElementById('coords-summary-line').textContent.includes('camille@example.ma'));
  docC.getElementById('coords-edit-btn').click();
  check('C: coords Modifier re-expands the fields', docC.getElementById('identity-fields').hidden === false && docC.getElementById('coords-summary').hidden === true);

  // Auto-suggested collapse: complete coords + pill navigation away
  // collapses to the summary row, but never while focus is inside.
  docC.getElementById('f-city').focus();
  pillDays.click();
  check('C: no auto-collapse while focus is inside coords', docC.getElementById('identity-fields').hidden === false);
  docC.getElementById('f-city').blur();
  pillDays.click();
  check('C: pill navigation auto-collapses complete coords', docC.getElementById('identity-fields').hidden === true && docC.getElementById('coords-summary').hidden === false);
  docC.getElementById('pill-coords').click();
  check('C: coords pill re-expands after auto-collapse', docC.getElementById('identity-fields').hidden === false && docC.getElementById('coords-summary').hidden === true);
  domC.window.close();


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
  check('manage identity card chips', doc4.getElementById('manage-status-chip').textContent.includes('Inscrit') && doc4.getElementById('manage-avatar').textContent === 'AE' && doc4.getElementById('manage-reference').textContent === 'SLW-2027-TEST99');
  check('manage prefill phone', doc4.getElementById('f-phone').value === '+212600000000');
  check('manage Day 2 prechecked + fieldset on', doc4.getElementById('day-2027-04-14').checked && !doc4.getElementById('workshops-fieldset').disabled);
  check('manage workshop prechecked', [...doc4.querySelectorAll('#workshop-am-options input')].find((r) => r.value === 'w-web')?.checked === true);
  check('manage contact fields stay editable', doc4.getElementById('identity-fields').hidden === false && doc4.getElementById('f-phone').closest('.field').hidden === false);
  check('manage name/e-mail rows hidden (immutable)', doc4.getElementById('f-first_name').closest('.field').hidden === true && doc4.getElementById('f-email').closest('.field').hidden === true);
  check('manage day card synced selected after prefill', doc4.getElementById('day-2027-04-14').closest('.day-card').classList.contains('is-selected'));
  check('manage profile chip synced after prefill', doc4.querySelector('[data-profile="student"]').getAttribute('aria-pressed') === 'true');
  check('manage nav/rail/recap hidden (save bar anchors)', doc4.getElementById('section-nav').hidden === true && doc4.getElementById('progress-rail').hidden === true && doc4.getElementById('sec-recap').hidden === true);
  check('manage save bar shown with rehomed submit', doc4.getElementById('manage-save-bar').hidden === false && doc4.getElementById('submit-btn').closest('#manage-save-bar') !== null);
  check('manage save bar clean at load', doc4.getElementById('manage-changes-summary').textContent === 'Aucune modification' && doc4.getElementById('submit-btn').disabled === true);
  check('manage days state line', doc4.getElementById('manage-days-state').textContent.includes('13') && doc4.getElementById('manage-days-state').textContent.includes('14'));
  setDay(dom4, '2027-04-14', false);
  check('manage workshops hidden when Day 2 off', doc4.getElementById('sec-workshops').hidden === true);
  setDay(dom4, '2027-04-14', true);
  check('manage workshops back when Day 2 on', doc4.getElementById('sec-workshops').hidden === false);
  check('manage Day 2 cycle cleared the pick (diff names it)', doc4.getElementById('manage-changes-list').textContent.includes('Atelier du matin changé'));
  const amWeb = [...doc4.querySelectorAll('#workshop-am-options input')].find((r) => r.value === 'w-web');
  amWeb.checked = true;
  fire(dom4, amWeb, 'change');
  check('manage re-pick returns the bar to clean', doc4.getElementById('submit-btn').disabled === true);
  typeInto(dom4, 'f-city', 'Rabat');
  check('manage save bar lists the change', doc4.getElementById('manage-changes-list').textContent.includes('Coordonnées modifiées') && doc4.getElementById('submit-btn').disabled === false);
  submitForm(dom4);
  await sleep(1200);
  check('manage save stays on page with saved state', doc4.getElementById('confirmation-panel').hidden === true && doc4.getElementById('manage-changes-summary').textContent.includes('Modifications enregistrées'));
  check('manage diff empty after save (re-snapshot)', doc4.getElementById('submit-btn').disabled === true && doc4.getElementById('manage-days-state').textContent.includes('15'));
  dom4.window.close();

  // manage team UI: leader sees the team card + minimum warning;
  // the rename rides the save-bar diff; unchecking Day 4 opens the
  // leave gate (nothing toggles until confirmed), and leaving saves
  // through to a team-less summary.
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
        if (method === 'GET') return Promise.resolve(jsonResponse(teamSummary));
        teamPostBody = JSON.parse(opts.body);
        const inTeam = teamPostBody.days.includes('2027-04-16');
        return Promise.resolve(
          jsonResponse({
            ...teamSummary,
            days: teamPostBody.days,
            team: inTeam
              ? { ...teamSummary.team, name: teamPostBody.team_name ?? teamSummary.team.name }
              : null,
          }),
        );
      }
      return realFetch(u, opts);
    };
  });
  const docMT = domMT.window.document;
  check('manage team block shown', docMT.getElementById('manage-team').hidden === false && docMT.getElementById('manage-team-line').textContent.includes('Code Atlas'));
  check('manage: register team section (segmented size) stays hidden', docMT.getElementById('sec-team').hidden === true && docMT.getElementById('team-section').hidden === true);
  check('manage team members listed with status chips', docMT.querySelectorAll('#manage-team-members li').length === 2 && docMT.querySelector('#manage-team-members').textContent.includes('Inscrit'));
  check('manage minimum warning at 2 active', docMT.getElementById('manage-team-warning').hidden === false && docMT.getElementById('manage-team-warning').textContent.includes('minimum'));
  check('leader rename field shown + prefilled', docMT.getElementById('team-rename-row').hidden === false && docMT.getElementById('f-team-name-manage').value === 'Code Atlas');
  typeInto(domMT, 'f-team-name-manage', 'Atlas Code');
  check('rename appears in the save-bar diff', docMT.getElementById('manage-changes-list').textContent.includes('Équipe renommée'));
  submitForm(domMT);
  await sleep(1200);
  check('rename rides the manage payload', teamPostBody !== null && teamPostBody.team_name === 'Atlas Code');
  check('team card re-rendered after rename save', docMT.getElementById('manage-team-line').textContent.includes('Atlas Code') && docMT.getElementById('manage-changes-summary').textContent.includes('Modifications enregistrées'));
  setDay(domMT, '2027-04-13', true);
  const day4MT = setDay(domMT, '2027-04-16', false);
  check('leave gate opens and Day 4 stays checked', docMT.getElementById('leave-team-hint').hidden === false && day4MT.checked === true);
  check('leave gate names who would be left alone', docMT.getElementById('leave-gate-text').textContent.includes('Yassine Bennani') && docMT.getElementById('leave-gate-text').textContent.includes('minimum'));
  docMT.getElementById('leave-gate-keep').click();
  check('leave gate keep restores', docMT.getElementById('leave-team-hint').hidden === true && day4MT.checked === true);
  setDay(domMT, '2027-04-16', false);
  docMT.getElementById('leave-gate-confirm').click();
  check('leave gate confirm unchecks Day 4', day4MT.checked === false && docMT.getElementById('leave-team-hint').hidden === true);
  check('save bar names the leave', docMT.getElementById('manage-changes-list').textContent.includes('départ de l’équipe'));
  check('save-bar count matches displayed lines (leave suppresses the Day 4 removal line)', docMT.querySelectorAll('#manage-changes-list li').length === 2 && docMT.getElementById('manage-changes-summary').textContent.includes('2 modification'));
  submitForm(domMT);
  await sleep(1200);
  check('leave rides the manage payload', teamPostBody !== null && !teamPostBody.days.includes('2027-04-16'));
  check('team card gone after leave save', docMT.getElementById('manage-team').hidden === true && docMT.getElementById('manage-changes-summary').textContent.includes('Modifications enregistrées'));
  domMT.window.close();

  // manage team UI, non-leader member: no rename field; the leave
  // gate names the real consequence for their team (Review Focus 2).
  const memberSummary = {
    ...manageSummary(true),
    days: ['2027-04-14', '2027-04-16'],
    workshops: { am: null, pm: null },
    attendee: {
      first_name: 'Yassine',
      last_name: 'Bennani',
      email: 'yassine@example.ma',
      phone: '+212611111111',
      city: 'Tanger',
      profile: 'developer',
      organization: null,
      locale: 'fr',
    },
    team: {
      name: 'Code Atlas',
      is_leader: false,
      members: [
        { name: 'Amina El Amrani', is_leader: true, status: 'active' },
        { name: 'Yassine Bennani', is_leader: false, status: 'active' },
      ],
    },
  };
  const domML = await loadPage('http://127.0.0.1:4174/inscription?manage=tokmember', (window) => {
    const realFetch = window.fetch;
    window.fetch = (u, opts) => {
      const s = String(u);
      if (s.includes('/api/manage/')) return Promise.resolve(jsonResponse(memberSummary));
      return realFetch(u, opts);
    };
  });
  const docML = domML.window.document;
  check('member sees no rename field', docML.getElementById('team-rename-row').hidden === true && docML.getElementById('manage-team-line').textContent.includes('membre'));
  const day4ML = setDay(domML, '2027-04-16', false);
  check('member leave gate names the leader left alone', docML.getElementById('leave-team-hint').hidden === false && day4ML.checked === true && docML.getElementById('leave-gate-text').textContent.includes('Amina El Amrani') && docML.getElementById('leave-gate-text').textContent.includes('minimum'));
  docML.getElementById('leave-gate-keep').click();
  check('member leave gate keep restores', docML.getElementById('leave-team-hint').hidden === true && day4ML.checked === true);
  domML.window.close();

  // trio: the gate says the team continues with 2 active members.
  const trioSummary = {
    ...memberSummary,
    team: {
      ...memberSummary.team,
      members: [
        ...memberSummary.team.members,
        { name: 'Sara Haddad', is_leader: false, status: 'active' },
      ],
    },
  };
  const domTrio = await loadPage('http://127.0.0.1:4174/inscription?manage=toktrio', (window) => {
    const realFetch = window.fetch;
    window.fetch = (u, opts) => {
      const s = String(u);
      if (s.includes('/api/manage/')) return Promise.resolve(jsonResponse(trioSummary));
      return realFetch(u, opts);
    };
  });
  const docTrio = domTrio.window.document;
  check('no minimum warning at 3 active', docTrio.getElementById('manage-team-warning').hidden === true);
  setDay(domTrio, '2027-04-16', false);
  check('trio leave gate says the team continues', docTrio.getElementById('leave-gate-text').textContent.includes('continuerait avec 2'));
  domTrio.window.close();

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
  check('frozen: save bar and danger zone hidden', docF.getElementById('manage-save-bar').hidden === true && docF.getElementById('manage-danger').hidden === true && docF.getElementById('leave-team-hint').hidden === true);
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
  check('availability failure: save bar invents no workshop change', docA.getElementById('manage-changes-summary').textContent === 'Aucune modification');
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

  // manage load race: the save-bar submit stays disabled until the
  // summary prefill lands — a fast edit + save before prefill would
  // POST a partial payload over the real booking.
  const domSlow = await loadPage('http://127.0.0.1:4174/inscription?manage=tokslow', (window) => {
    const realFetch = window.fetch;
    window.fetch = (u, opts) => {
      if (String(u).includes('/api/manage/')) return new Promise(() => {}); // never resolves
      return realFetch(u, opts);
    };
  });
  const docSlow = domSlow.window.document;
  check('manage submit disabled before prefill', docSlow.getElementById('manage-save-bar').hidden === false && docSlow.getElementById('submit-btn').disabled === true);
  domSlow.window.close();
} finally {
  open.kill();
}

// --- Direction C roster/recovery flows on a fresh server ---
// (The register endpoint allows 5 POSTs/hour/IP in memory; the open
// block above already spends its budget, so these flows get their
// own dev-api process with a fresh limiter.)
const dirC = await startServer(4176, true);
try {
  // Roster add/remove through the buttons (radios stay the size state).
  const domR = await loadPage('http://127.0.0.1:4176/inscription');
  const docR = domR.window.document;
  setDay(domR, '2027-04-16', true);
  check('C: roster add slot shown at size 2', docR.getElementById('team-add-member').hidden === false && docR.getElementById('member-2-card').hidden === true);
  check('C: segmented starts at 2 membres', docR.getElementById('team-size-seg-2').getAttribute('aria-pressed') === 'true' && docR.getElementById('team-size-seg-3').getAttribute('aria-pressed') === 'false');
  docR.getElementById('team-size-seg-3').click();
  check('C: segmented 3 reveals member 3 + focuses its first field', docR.querySelector('input[name="team_size"][value="3"]').checked === true && docR.getElementById('member-2-card').hidden === false && docR.getElementById('member-2').hidden === false && docR.activeElement === docR.getElementById('m2-first_name'));
  // Member profile is chips like the leader's (owner remark 2026-12-16):
  // tapping a member chip drives the hidden select + pressed state.
  const m1chip = docR.querySelector('[data-profile-for="m1-profile"] [data-profile="developer"]');
  check('C: member profile chips exist', Boolean(m1chip) && docR.getElementById('m1-profile').classList.contains('visually-hidden'));
  if (m1chip) m1chip.click();
  check('C: member chip sets hidden select + pressed', docR.getElementById('m1-profile').value === 'developer' && m1chip.getAttribute('aria-pressed') === 'true');
  check('C: segmented 3 pressed state syncs', docR.getElementById('team-size-seg-3').getAttribute('aria-pressed') === 'true' && docR.getElementById('team-size-seg-2').getAttribute('aria-pressed') === 'false');
  docR.getElementById('team-size-seg-2').click();
  check('C: segmented 2 hides member 3, payload size back to 2', docR.querySelector('input[name="team_size"][value="2"]').checked === true && docR.getElementById('member-2-card').hidden === true && docR.getElementById('team-size-seg-2').getAttribute('aria-pressed') === 'true');
  docR.getElementById('team-add-member').click();
  check('C: add member checks size 3 + reveals card', docR.querySelector('input[name="team_size"][value="3"]').checked === true && docR.getElementById('member-2-card').hidden === false && docR.getElementById('member-2').hidden === false);
  check('C: add slot syncs segmented state', docR.getElementById('team-size-seg-3').getAttribute('aria-pressed') === 'true');
  check('C: add slot hidden at size 3', docR.getElementById('team-add-member').hidden === true);
  fillForm(docR, 'roster@example.ma');
  fillTeam(docR, 'Roster Team', 'r1@example.ma');
  fillMember(docR, 2, 'Lina', 'Berrada', 'r2@example.ma');
  fire(domR, docR.getElementById('f-team-name'), 'input');
  check('C: team name counter tracks length', docR.getElementById('team-name-count').textContent === '11/60');
  check('C: recap team names size 3', docR.getElementById('recap-team').textContent.includes('Roster Team') && docR.getElementById('recap-team').textContent.includes('3 personnes'));
  check('C: member card status complete', docR.getElementById('m1-card-status').textContent.includes('complet'));
  submitForm(domR);
  await sleep(1500);
  check('C: roster team of 3 registers with 3 outcomes', docR.getElementById('confirmation-panel').hidden === false && docR.querySelectorAll('#conf-team-list li').length === 3);
  // Audit H2: leader row keeps the QR marker; member rows carry
  // role + the uniform e-mail-sent line (no per-member QR marker).
  check('C: member rows carry role + uniform e-mail line', docR.getElementById('conf-team-list').textContent.includes('(membre)') && (docR.getElementById('conf-team-list').textContent.match(/QR envoyé ✓/g) ?? []).length === 1 && (docR.getElementById('conf-team-list').textContent.match(/E-mail envoyé ✓/g) ?? []).length === 2);
  domR.window.close();

  const domR2 = await loadPage('http://127.0.0.1:4176/inscription');
  const docR2 = domR2.window.document;
  setDay(domR2, '2027-04-16', true);
  docR2.getElementById('team-add-member').click();
  fillMember(docR2, 2, 'Ghost', 'Member', 'ghost@example.ma');
  docR2.getElementById('m2-toggle-btn').click();
  check('C: member 3 card collapses', docR2.getElementById('member-2').hidden === true && docR2.getElementById('m2-toggle-btn').getAttribute('aria-expanded') === 'false');
  docR2.getElementById('m2-remove-btn').click();
  check('C: remove member returns to size 2', docR2.querySelector('input[name="team_size"][value="2"]').checked === true && docR2.getElementById('member-2-card').hidden === true && docR2.getElementById('team-add-member').hidden === false);
  docR2.getElementById('team-add-member').click();
  check('C: re-added member 3 card expanded (collapse reset)', docR2.getElementById('member-2').hidden === false && docR2.getElementById('m2-toggle-btn').getAttribute('aria-expanded') === 'true');
  docR2.getElementById('m2-remove-btn').click();
  fillForm(docR2, 'roster2@example.ma');
  fillTeam(docR2, 'Duo Team', 'duo@example.ma');
  submitForm(domR2);
  await sleep(1500);
  check('C: removed member excluded from outcomes', docR2.getElementById('confirmation-panel').hidden === false && docR2.querySelectorAll('#conf-team-list li').length === 2 && !docR2.getElementById('conf-team-list').textContent.includes('Ghost'));
  domR2.window.close();

  // Pill taps focus the first incomplete field of the section
  // (mobile remark: inputs were not auto-selected). The scrollspy
  // only repaints the active pill — it must never move focus.
  const domP = await loadPage('http://127.0.0.1:4176/inscription', (window) => {
    window.__spyCallbacks = [];
    window.IntersectionObserver = class {
      constructor(cb) {
        window.__spyCallbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    };
  });
  const docP = domP.window.document;
  setDay(domP, '2027-04-16', true);
  docP.getElementById('pill-team').click();
  check('C: Équipe pill focuses the empty team name', docP.activeElement === docP.getElementById('f-team-name'));
  typeInto(domP, 'f-team-name', 'Focus Team');
  docP.getElementById('pill-team').click();
  check('C: Équipe pill then focuses first incomplete member field', docP.activeElement === docP.getElementById('m1-first_name'));
  docP.getElementById('pill-recap').click();
  check('C: Récap pill focuses the unchecked consent', docP.activeElement === docP.getElementById('f-consent'));
  docP.getElementById('pill-coords').click();
  check('C: Coordonnées pill focuses first incomplete field', docP.activeElement === docP.getElementById('f-first_name'));
  docP.getElementById('f-email').focus();
  docP.getElementById('pill-days').click();
  check('C: Journées pill does not steal focus (cards need none)', docP.activeElement === docP.getElementById('f-email'));
  const spyCb = domP.window.__spyCallbacks[0];
  spyCb([{ isIntersecting: true, target: docP.getElementById('sec-team') }]);
  check('C: scrollspy repaints active pill without moving focus', docP.getElementById('pill-team').classList.contains('is-active') && docP.activeElement === docP.getElementById('f-email'));
  domP.window.close();

  // Review Focus 1: Day 4 unchecked after filling the team blocks
  // with team_without_day4, values intact; re-checking recovers.
  const domW = await loadPage('http://127.0.0.1:4176/inscription');
  const docW = domW.window.document;
  fillForm(docW, 'without@example.ma');
  setDay(domW, '2027-04-13', true);
  setDay(domW, '2027-04-16', true);
  fillTeam(docW, 'Recovery Team', 'recovery@example.ma');
  setDay(domW, '2027-04-16', false);
  submitForm(domW);
  await sleep(800);
  check('C: team_without_day4 blocks submit', docW.getElementById('confirmation-panel').hidden === true && docW.getElementById('err-team').hidden === false);
  check('C: team_without_day4 message visible', docW.getElementById('err-team').textContent.includes('Jour 4'));
  check('C: team values intact after uncheck', docW.getElementById('f-team-name').value === 'Recovery Team' && docW.getElementById('m1-email').value === 'recovery@example.ma');
  setDay(domW, '2027-04-16', true);
  check('C: re-checking Day 4 clears the team error live', docW.getElementById('err-team').hidden === true && docW.getElementById('form-error-summary').hidden === true);
  submitForm(domW);
  await sleep(1500);
  check('C: re-checking Day 4 recovers the registration', docW.getElementById('confirmation-panel').hidden === false);
  domW.window.close();

  // Review Focus 5: a server 422 member_email_duplicate lands on the
  // roster e-mail slot and marks the Équipe pill incomplete.
  const domS = await loadPage('http://127.0.0.1:4176/inscription', (window) => {
    const realFetch = window.fetch;
    window.fetch = (u, opts) => {
      if (String(u).includes('/api/register')) {
        return Promise.resolve(
          jsonResponse(
            { error: 'validation_failed', errors: [{ field: 'team.members[0].email', code: 'member_email_duplicate' }] },
            422,
          ),
        );
      }
      return realFetch(u, opts);
    };
  });
  const docS = domS.window.document;
  fillForm(docS, 'server422@example.ma');
  setDay(domS, '2027-04-16', true);
  fillTeam(docS, 'Server Team', 'member422@example.ma');
  submitForm(domS);
  await sleep(1200);
  check('C: server 422 lands on the roster e-mail slot', docS.getElementById('err-m1-email').hidden === false && docS.getElementById('err-m1-email').textContent.includes('déjà utilisée'));
  check('C: server 422 marks Équipe pill incomplete', docS.getElementById('pill-team').classList.contains('is-complete') === false);
  check('C: server 422 blocker names the problem', docS.getElementById('recap-blocker').hidden === false && docS.getElementById('recap-blocker').textContent.includes('déjà utilisée'));
  domS.window.close();
} finally {
  dirC.kill();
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
  docT.getElementById('f-test-pin').value = 'dev-test-pin-1234';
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
  docP.getElementById('f-test-pin').value = 'dev-test-pin-1234';
  submitForm(domP);
  await sleep(1500);
  check('test PIN corrected: registration succeeds', docP.getElementById('confirmation-panel').hidden === false);
  domP.window.close();
} finally {
  closed.kill();
}

console.log(failures === 0 ? 'SMOKE OK' : `SMOKE ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
