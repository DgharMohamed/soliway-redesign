// Form contract tests (Task 11): both registration pages must carry the
// exact field names the API consumes, the honeypot, Day-2 picker mount
// points, and the shared registration.js script; the EN page must be
// genuinely localized. Pure helpers in registration.js are unit-tested
// here too (payload building, client validation mirroring validate.js,
// check-in URL shape).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const fr = readFileSync(new URL('../frontend/inscription.html', import.meta.url), 'utf8');
const en = readFileSync(new URL('../frontend/en/registration.html', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

const FIELD_NAMES = [
  'first_name',
  'last_name',
  'email',
  'phone',
  'city',
  'profile',
  'organization',
  'days[]',
  'consent',
  'website',
  'locale',
];

for (const [label, html] of [
  ['FR', fr],
  ['EN', en],
]) {
  test(`${label} page contains every API field name`, () => {
    for (const name of FIELD_NAMES) {
      assert.ok(html.includes(`name="${name}"`), `${label} missing field ${name}`);
    }
  });

  test(`${label} page has Day-2 picker mount points and day values`, () => {
    assert.ok(html.includes('id="workshop-am-options"'), `${label} missing am picker`);
    assert.ok(html.includes('id="workshop-pm-options"'), `${label} missing pm picker`);
    for (const day of ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16']) {
      assert.ok(html.includes(`value="${day}"`), `${label} missing day ${day}`);
    }
  });

  test(`${label} page loads registration.js; entry QR is email-only`, () => {
    assert.ok(html.includes('/assets/js/registration.js'), `${label} missing registration.js`);
    // Organizer decision 2026-12-16: no QR rendered on the page.
    assert.ok(!html.includes('id="qr-box"'), `${label} must not render a QR box`);
    assert.ok(html.includes('id="conf-qr-note"'), `${label} missing email-QR note`);
  });

  test(`${label} page keeps canonical + hreflang`, () => {
    assert.ok(html.includes('rel="canonical"'), `${label} missing canonical`);
    assert.ok(html.includes('hreflang="fr"'), `${label} missing hreflang fr`);
    assert.ok(html.includes('hreflang="en"'), `${label} missing hreflang en`);
  });
}

test('EN page labels differ from FR page labels', () => {
  assert.ok(fr.includes('Prénom'));
  assert.ok(en.includes('First name'));
  assert.ok(!en.includes('Prénom'));
  assert.ok(fr.includes('lang="fr"'));
  assert.ok(en.includes('lang="en"'));
});

// --- pure helpers from registration.js ---

function helpers() {
  return require('../frontend/assets/js/registration.js');
}

test('buildRegisterPayload maps form values to the API body', () => {
  const { buildRegisterPayload } = helpers();
  const payload = buildRegisterPayload({
    first_name: ' Amina ',
    last_name: 'El Amrani',
    email: 'AMINA@Example.MA',
    phone: '+212 600 000 000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-14', '2027-04-13'],
    workshop_am: 'w-am-1',
    workshop_pm: '',
    consent: true,
    website: '',
    locale: 'fr',
  });
  assert.equal(payload.first_name, 'Amina');
  assert.equal(payload.email, 'amina@example.ma');
  assert.equal(payload.organization, null);
  assert.deepEqual(payload.days, ['2027-04-13', '2027-04-14']);
  assert.equal(payload.workshop_am, 'w-am-1');
  assert.equal(payload.workshop_pm, null);
  assert.equal(payload.consent, true);
  assert.equal(payload.website, '');
  assert.equal(payload.locale, 'fr');
});

test('buildRegisterPayload attaches the Turnstile token only when provided (audit H7)', () => {
  const { buildRegisterPayload } = helpers();
  const values = {
    first_name: 'Amina',
    last_name: 'El Amrani',
    email: 'amina@example.ma',
    phone: '+212 600 000 000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-13'],
    consent: true,
    website: '',
    locale: 'fr',
  };
  assert.equal('turnstile_token' in buildRegisterPayload(values), false);
  assert.equal(
    buildRegisterPayload(values, { turnstileToken: 'tok-9' }).turnstile_token,
    'tok-9',
  );
});

test('registration pages carry hidden Turnstile slots + config-driven widget (audit H7)', () => {
  for (const [name, html] of [
    ['FR', fr],
    ['EN', en],
  ]) {
    assert.ok(html.includes('id="turnstile-register"'), `${name} missing register slot`);
    assert.ok(html.includes('id="turnstile-resend"'), `${name} missing resend slot`);
    assert.ok(html.includes('captchaFailed'), `${name} missing captchaFailed string`);
  }
  const js = readFileSync(new URL('../frontend/assets/js/registration.js', import.meta.url), 'utf8');
  assert.ok(js.includes("fetch('/api/config')"), 'config probe missing');
  assert.ok(js.includes('challenges.cloudflare.com/turnstile/v0/api.js'), 'widget script missing');
  assert.ok(js.includes("r.body.error === 'captcha_failed'"), 'captcha error branch missing');
});

test('buildRegisterPayload drops workshop picks when Day 2 is not selected', () => {
  const { buildRegisterPayload } = helpers();
  const payload = buildRegisterPayload({
    first_name: 'A',
    last_name: 'B',
    email: 'a@b.ma',
    phone: '0600000000',
    city: 'Tanger',
    profile: 'other',
    organization: 'Org',
    days: ['2027-04-13'],
    workshop_am: 'w-am-1',
    workshop_pm: 'w-pm-1',
    consent: true,
    website: '',
    locale: 'en',
  });
  assert.equal(payload.workshop_am, null);
  assert.equal(payload.workshop_pm, null);
});

test('validateClient mirrors server codes for the common failures', () => {
  const { validateClient } = helpers();
  const errors = validateClient({
    first_name: '',
    last_name: 'B',
    email: 'not-an-email',
    phone: '123',
    city: '',
    profile: '',
    days: [],
    consent: false,
  });
  const byField = Object.fromEntries(errors.map((e) => [e.field, e.code]));
  assert.equal(byField.first_name, 'first_name_required');
  assert.equal(byField.email, 'email_invalid');
  assert.equal(byField.phone, 'phone_invalid');
  assert.equal(byField.city, 'city_required');
  assert.equal(byField.profile, 'profile_required');
  assert.equal(byField.days, 'days_required');
  assert.equal(byField.consent, 'consent_required');
});

test('validateClient accepts a complete valid submission', () => {
  const { validateClient } = helpers();
  const errors = validateClient({
    first_name: 'Amina',
    last_name: 'El Amrani',
    email: 'amina@example.ma',
    phone: '+212600000000',
    city: 'Tanger',
    profile: 'developer',
    organization: '',
    days: ['2027-04-14'],
    workshop_am: 'w-am-1',
    workshop_pm: '',
    consent: true,
  });
  assert.deepEqual(errors, []);
});

test('checkinUrl builds the exact door URL', () => {
  const { checkinUrl } = helpers();
  assert.equal(
    checkinUrl('SLW-2027-ABC123', 'tok_en-1'),
    'https://www.soli-ways.online/checkin?t=SLW-2027-ABC123.tok_en-1',
  );
});

test('payloads omit workshop keys when availability never rendered', () => {
  const { buildRegisterPayload, buildManagePayload } = helpers();
  // Availability failed to load: picks were never visible, so the
  // keys must be absent — a manage save with {am:null,pm:null} would
  // silently clear the attendee's existing picks server-side.
  const register = buildRegisterPayload(
    {
      first_name: 'A',
      last_name: 'B',
      email: 'a@b.ma',
      phone: '0600000000',
      city: 'Tanger',
      profile: 'other',
      organization: '',
      days: ['2027-04-14'],
      workshop_am: '',
      workshop_pm: '',
      consent: true,
      website: '',
      locale: 'fr',
    },
    { workshopsReady: false },
  );
  assert.ok(!('workshop_am' in register));
  assert.ok(!('workshop_pm' in register));

  const manage = buildManagePayload(
    {
      phone: '0600000000',
      city: 'Tanger',
      profile: 'student',
      organization: '',
      days: ['2027-04-13', '2027-04-14'],
      workshop_am: '',
      workshop_pm: '',
    },
    { workshopsReady: false },
  );
  assert.ok(!('workshops' in manage));
  assert.deepEqual(manage.days, ['2027-04-13', '2027-04-14']);
});

test('buildManagePayload sends workshops as {am, pm} and omits identity fields', () => {
  const { buildManagePayload } = helpers();
  const payload = buildManagePayload({
    phone: '0600000000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-13', '2027-04-14'],
    workshop_am: 'w-am-2',
    workshop_pm: '',
  });
  assert.deepEqual(payload.workshops, { am: 'w-am-2', pm: null });
  assert.equal(payload.organization, null);
  assert.ok(!('email' in payload));
  assert.ok(!('first_name' in payload));
});

// --- hackathon team mode (Task 8) ---

for (const [label, html] of [
  ['FR', fr],
  ['EN', en],
]) {
  test(`${label} page has the team section with member blocks`, () => {
    for (const id of ['team-section', 'member-1', 'member-2', 'f-team-name', 'conf-team', 'conf-team-name', 'manage-team']) {
      assert.ok(html.includes(`id="${id}"`), `${label} missing #${id}`);
    }
    assert.ok(html.includes('name="team_size"'), `${label} missing team_size radios`);
    for (const prefix of ['m1', 'm2']) {
      for (const field of ['first_name', 'last_name', 'email', 'phone', 'city', 'profile', 'organization']) {
        assert.ok(html.includes(`id="${prefix}-${field}"`), `${label} missing #${prefix}-${field}`);
      }
    }
  });

  test(`${label} page strings cover the team error codes`, () => {
    for (const code of [
      'team_required',
      'team_invalid',
      'team_without_day4',
      'team_name_invalid',
      'team_size_invalid',
      'member_email_duplicate',
      'team_name_leader_only',
    ]) {
      assert.ok(html.includes(`${code}:`), `${label} missing string for ${code}`);
    }
  });
}

const teamValues = (overrides = {}) => ({
  first_name: 'Amina',
  last_name: 'El Amrani',
  email: 'amina@example.ma',
  phone: '+212600000000',
  city: 'Tanger',
  profile: 'developer',
  organization: '',
  days: ['2027-04-16'],
  workshop_am: '',
  workshop_pm: '',
  consent: true,
  website: '',
  locale: 'fr',
  team: {
    name: '  Code Atlas  ',
    size: 3,
    members: [
      { first_name: 'Yassine', last_name: 'Bennani', email: 'YASSINE@Example.MA', phone: '+212611111111', city: 'Tanger', profile: 'student', organization: '' },
      { first_name: 'Sara', last_name: 'Idrissi', email: 'sara@example.ma', phone: '+212622222222', city: 'Rabat', profile: 'designer', organization: 'Studio' },
    ],
  },
  ...overrides,
});

test('buildRegisterPayload includes the team when Day 4 is selected', () => {
  const { buildRegisterPayload } = helpers();
  const payload = buildRegisterPayload(teamValues());
  assert.equal(payload.team.name, 'Code Atlas');
  assert.equal(payload.team.members.length, 2);
  assert.equal(payload.team.members[0].email, 'yassine@example.ma');
  assert.equal(payload.team.members[1].organization, 'Studio');
});

test('buildRegisterPayload slices members to the chosen team size', () => {
  const { buildRegisterPayload } = helpers();
  const values = teamValues();
  values.team.size = 2;
  const payload = buildRegisterPayload(values);
  assert.equal(payload.team.members.length, 1);
  assert.equal(payload.team.members[0].first_name, 'Yassine');
});

test('buildRegisterPayload omits the team without Day 4', () => {
  const { buildRegisterPayload } = helpers();
  const payload = buildRegisterPayload(teamValues({ days: ['2027-04-13'] }));
  assert.ok(!('team' in payload));
});

test('validateClient mirrors the team codes', () => {
  const { validateClient } = helpers();
  const codes = (errors) => errors.map((e) => `${e.field}:${e.code}`);

  const noName = teamValues();
  noName.team.name = '  ';
  assert.ok(codes(validateClient(noName)).includes('team.name:team_name_invalid'));

  const longName = teamValues();
  longName.team.name = 'x'.repeat(61);
  assert.ok(codes(validateClient(longName)).includes('team.name:team_name_invalid'));

  const missingMemberEmail = teamValues();
  missingMemberEmail.team.members[0].email = '';
  assert.ok(codes(validateClient(missingMemberEmail)).includes('team.members[0].email:email_required'));

  const dupMember = teamValues();
  dupMember.team.members[1].email = 'yassine@example.ma';
  assert.ok(codes(validateClient(dupMember)).includes('team.members[1].email:member_email_duplicate'));

  const dupLeader = teamValues();
  dupLeader.team.members[0].email = 'AMINA@example.ma';
  assert.ok(codes(validateClient(dupLeader)).includes('team.members[0].email:member_email_duplicate'));

  const oversize = teamValues();
  oversize.team.size = 4;
  assert.ok(codes(validateClient(oversize)).includes('team.members:team_size_invalid'));

  const teamWithoutDay4 = teamValues({ days: ['2027-04-13'] });
  assert.ok(codes(validateClient(teamWithoutDay4)).includes('team:team_without_day4'));
  const emptyTeamNoDay4 = teamValues({
    days: ['2027-04-13'],
    team: { name: '  ', size: 2, members: [{ first_name: '', last_name: '', email: '', phone: '', city: '', profile: '', organization: '' }] },
  });
  assert.ok(!codes(validateClient(emptyTeamNoDay4)).includes('team:team_without_day4'));

  const malformedTeam = teamValues({ team: 'Code Atlas' });
  assert.ok(codes(validateClient(malformedTeam)).includes('team:team_invalid'));
  assert.ok(!codes(validateClient(malformedTeam)).includes('team:team_required'));

  assert.deepEqual(validateClient(teamValues()), []);
});

test('validateClient requires a team only with Day 4 (register mode)', () => {
  const { validateClient } = helpers();
  const noTeam = teamValues({ team: null });
  assert.ok(validateClient(noTeam).some((e) => e.field === 'team' && e.code === 'team_required'));
  const noDay4 = teamValues({ days: ['2027-04-13'], team: null });
  assert.ok(!validateClient(noDay4).some((e) => e.code === 'team_required'));
});

test('buildManagePayload carries a leader team rename only when changed', () => {
  const { buildManagePayload } = helpers();
  const base = {
    phone: '0600000000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-16'],
    workshop_am: '',
    workshop_pm: '',
    team_name: 'New Name',
  };
  const renamed = buildManagePayload(base, { teamLeader: true, currentTeamName: 'Old Name' });
  assert.equal(renamed.team_name, 'New Name');
  const unchanged = buildManagePayload(base, { teamLeader: true, currentTeamName: 'New Name' });
  assert.ok(!('team_name' in unchanged));
  const member = buildManagePayload(base, { teamLeader: false, currentTeamName: 'Old Name' });
  assert.ok(!('team_name' in member));
});

// --- Direction C structure (UI redesign Task 2) ---

const DIRECTION_C_IDS = [
  'section-nav',
  'pill-coords',
  'pill-days',
  'pill-workshops',
  'pill-team',
  'pill-recap',
  'progress-rail',
  'rail-coords',
  'rail-days',
  'rail-workshops',
  'rail-team',
  'rail-recap',
  'sec-coords',
  'sec-days',
  'sec-workshops',
  'sec-team',
  'sec-recap',
  'coords-summary',
  'coords-edit-btn',
  'coords-collapse-btn',
  'profile-chips',
  'leader-card',
  'leader-name',
  'leader-email',
  'team-add-member',
  'member-1-card',
  'member-2-card',
  'm1-card-status',
  'm2-card-status',
  'm2-remove-btn',
  'team-name-count',
  'recap-identity',
  'recap-days',
  'recap-workshops',
  'recap-team',
  'recap-blocker',
  'conf-next-steps',
];

const DIRECTION_C_CLASSES = [
  '.day-card',
  '.ws-card',
  '.chip',
  '.ref-chip',
  '.avatar',
  '.roster-card',
  '.add-slot',
  '.pill',
  '.rail-step',
  '.recap-card',
  '.status-ok',
  '.status-warn',
  '.status-bad',
  '.status-neutral',
  '.status-test',
];

for (const [label, html] of [
  ['FR', fr],
  ['EN', en],
]) {
  test(`${label} page carries every Direction C structure ID`, () => {
    for (const id of DIRECTION_C_IDS) {
      assert.ok(html.includes(`id="${id}"`), `${label} missing #${id}`);
    }
  });

  test(`${label} page defines every Direction C component class`, () => {
    for (const cls of DIRECTION_C_CLASSES) {
      assert.ok(html.includes(cls), `${label} missing CSS class ${cls}`);
    }
    // Rail hidden on narrow screens; pills remain.
    assert.ok(html.includes('@media(max-width:680px)'), `${label} missing 680px breakpoint`);
  });

  test(`${label} day checkboxes keep their IDs inside day-card labels`, () => {
    for (const day of ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16']) {
      const pattern = new RegExp(`<label class="day-card">\\s*<input id="day-${day}"`);
      assert.ok(pattern.test(html), `${label} day ${day} not wrapped in a day-card label`);
    }
  });

  test(`${label} identity fieldset contains phone/city/profile/organization`, () => {
    const fieldsetAt = html.indexOf('id="identity-fields"');
    const daysAt = html.indexOf('id="day-2027-04-13"');
    assert.ok(fieldsetAt !== -1 && daysAt !== -1);
    for (const id of ['f-phone', 'f-city', 'f-profile', 'f-organization']) {
      const at = html.indexOf(`id="${id}"`);
      assert.ok(at > fieldsetAt && at < daysAt, `${label} #${id} not inside the identity fieldset region`);
    }
  });

  test(`${label} profile select keeps its values and chips mirror them`, () => {
    assert.ok(html.includes('id="f-profile"'), `${label} missing profile select`);
    for (const value of ['student', 'developer', 'designer', 'startup', 'other']) {
      assert.ok(html.includes(`<option value="${value}">`), `${label} missing profile option ${value}`);
      assert.ok(html.includes(`data-profile="${value}"`), `${label} missing profile chip ${value}`);
    }
  });

  test(`${label} hidden attribute wins over component display rules`, () => {
    assert.ok(html.includes('[hidden]{display:none!important}'), `${label} missing [hidden] CSS rule`);
  });

  test(`${label} team_size radios are out of the tab order`, () => {
    for (const value of ['2', '3']) {
      const pattern = new RegExp(`<input type="radio" name="team_size" value="${value}"[^>]*tabindex="-1"`);
      assert.ok(pattern.test(html), `${label} team_size=${value} radio missing tabindex="-1"`);
    }
  });

  test(`${label} input surfaces read against the dark panels`, () => {
    // Owner phone test 2026-12-16: inputs blended into the panels
    // (#0d182a on rgba(10,20,36,.7), 1px #20334a border). The
    // surface + border + placeholder + focus ring are pinned so
    // the contrast fix cannot silently regress.
    assert.ok(html.includes('--input-bg:#1b2d4a'), `${label} missing input surface var`);
    assert.ok(html.includes('--input-line:#3a5a86'), `${label} missing input line var`);
    assert.ok(html.includes('border:1.5px solid var(--input-line)'), `${label} input border not raised`);
    assert.ok(html.includes('background:var(--input-bg)'), `${label} input surface not raised`);
    assert.ok(html.includes('::placeholder{color:#8fa6c4'), `${label} placeholder color missing`);
    assert.ok(html.includes('box-shadow:0 0 0 3px rgba(66,213,207,.25)'), `${label} focus ring missing`);
    assert.ok(html.includes(':disabled{'), `${label} disabled input state missing`);
  });

  test(`${label} team size chip control drives the radios`, () => {
    for (const n of ['2', '3']) {
      assert.ok(html.includes(`id="team-size-seg-${n}"`), `${label} missing segmented button ${n}`);
      assert.ok(html.includes(`id="team-size-${n}"`), `${label} missing radio id team-size-${n}`);
    }
    assert.ok(html.includes('team-size-chips'), `${label} missing segmented container`);
    assert.ok(html.includes('aria-pressed="true"'), `${label} segmented pressed state missing`);
    const segText = label === 'FR' ? ['2 membres', '3 membres'] : ['2 members', '3 members'];
    for (const t of segText) assert.ok(html.includes(t), `${label} missing segmented label ${t}`);
  });

  test(`${label} phone fields use the tel keypad, e-mail fields stay e-mail`, () => {
    for (const id of ['f-phone', 'm1-phone', 'm2-phone']) {
      const pattern = new RegExp(`<input id="${id}"[^>]*inputmode="tel"`);
      assert.ok(pattern.test(html), `${label} #${id} missing inputmode="tel"`);
    }
    for (const id of ['f-email', 'm1-email', 'm2-email']) {
      const pattern = new RegExp(`<input id="${id}"[^>]*type="email"`);
      assert.ok(pattern.test(html), `${label} #${id} not type="email"`);
    }
  });

  test(`${label} profile select carries an accessible name`, () => {
    const pattern = /<select[^>]*id="f-profile"[^>]*aria-label="[^"]+"/;
    assert.ok(pattern.test(html), `${label} f-profile select missing aria-label`);
  });

  test(`${label} member blocks sit inside roster cards`, () => {
    const card1 = html.indexOf('id="member-1-card"');
    const block1 = html.indexOf('id="member-1"');
    const card2 = html.indexOf('id="member-2-card"');
    const block2 = html.indexOf('id="member-2"');
    assert.ok(card1 !== -1 && block1 > card1, `${label} member-1 not inside member-1-card`);
    assert.ok(card2 > block1 && block2 > card2, `${label} member-2 not inside member-2-card`);
    assert.ok(html.includes('class="roster-card"'), `${label} missing roster-card class`);
    assert.ok(html.includes('name="team_size"'), `${label} missing team_size radios`);
    assert.ok(html.includes('value="2"') && html.includes('value="3"'), `${label} missing team_size values`);
  });

  test(`${label} recap section holds the submit button`, () => {
    const recapAt = html.indexOf('id="sec-recap"');
    const submitAt = html.indexOf('id="submit-btn"');
    assert.ok(recapAt !== -1 && submitAt > recapAt, `${label} submit-btn not inside sec-recap`);
  });
}

test('registration.js renders workshop options as ws-cards with counts', () => {
  const js = readFileSync(new URL('../frontend/assets/js/registration.js', import.meta.url), 'utf8');
  assert.ok(js.includes('ws-card'), 'renderWorkshopOptions must emit ws-card markup');
  assert.ok(js.includes("className = 'count'"), 'workshop counts keep the .count span');
});

// --- Direction C behavior helpers (UI redesign Task 3) ---

test('sectionCompleteness derives per-section state from errors', () => {
  const { sectionCompleteness } = helpers();
  const valid = teamValues({ days: ['2027-04-14', '2027-04-16'] });
  assert.deepEqual(sectionCompleteness(valid), {
    coords: true,
    days: true,
    workshops: true,
    team: true,
    recap: true,
  });

  const badEmail = sectionCompleteness({ ...valid, email: 'nope' });
  assert.equal(badEmail.coords, false);
  assert.equal(badEmail.days, true);
  assert.equal(badEmail.recap, false);

  assert.equal(sectionCompleteness({ ...valid, days: [] }).days, false);

  // Workshops are optional preferences: complete whenever Day 2 is on,
  // even with no picks at all.
  const day2NoPicks = teamValues({ days: ['2027-04-14'], workshop_am: '', workshop_pm: '', team: null });
  assert.equal(sectionCompleteness(day2NoPicks).workshops, true);

  // Team incomplete when Day 4 is on and a member e-mail is missing.
  const missing = teamValues();
  missing.team.members[0].email = '';
  assert.equal(sectionCompleteness(missing).team, false);

  // Team complete when Day 4 is off and the section is untouched.
  const noDay4 = teamValues({
    days: ['2027-04-13'],
    team: {
      name: '',
      size: 2,
      members: [{ first_name: '', last_name: '', email: '', phone: '', city: '', profile: '', organization: '' }],
    },
  });
  assert.equal(sectionCompleteness(noDay4).team, true);

  // Stray team data without Day 4 (team_without_day4) is incomplete.
  const stray = teamValues({ days: ['2027-04-13'] });
  assert.equal(sectionCompleteness(stray).team, false);

  // A consent error blocks only the recap (submit) section.
  const noConsent = sectionCompleteness({ ...valid, consent: false });
  assert.equal(noConsent.coords, true);
  assert.equal(noConsent.team, true);
  assert.equal(noConsent.recap, false);

  // An explicit errors argument (e.g. server 422) wins over client rules.
  const fromServer = sectionCompleteness(valid, [
    { field: 'team.members[0].email', code: 'member_email_duplicate' },
  ]);
  assert.equal(fromServer.team, false);
  assert.equal(fromServer.coords, true);
});

test('recapModel summarizes identity, days, workshops, team and blocker', () => {
  const { recapModel } = helpers();
  const model = recapModel(teamValues({ days: ['2027-04-16', '2027-04-14'], workshop_am: 'w-web' }));
  assert.equal(model.identity, 'Amina El Amrani — amina@example.ma');
  assert.deepEqual(model.days, ['2027-04-14', '2027-04-16']);
  assert.deepEqual(model.workshops, { am: 'w-web', pm: '' });
  assert.deepEqual(model.team, { name: 'Code Atlas', size: 3 });
  assert.equal(model.blocker, null);

  const noDay4 = recapModel(teamValues({ days: ['2027-04-13'], team: null }));
  assert.equal(noDay4.team, null);
  assert.equal(noDay4.workshops, null);

  const empty = recapModel({ first_name: '', last_name: '', email: '', days: [] });
  assert.equal(empty.identity, '');
  assert.deepEqual(empty.days, []);

  // Blocker is the first error in section order: team beats consent,
  // coords beats days.
  const teamBeatsConsent = teamValues({ consent: false });
  teamBeatsConsent.team.name = '';
  assert.equal(recapModel(teamBeatsConsent).blocker.code, 'team_name_invalid');
  const coordsFirst = recapModel({ ...teamValues(), email: 'bad', days: [] });
  assert.equal(coordsFirst.blocker.field, 'email');
  assert.equal(coordsFirst.blocker.code, 'email_invalid');
});

test('rosterState reports size and per-member completeness', () => {
  const { rosterState } = helpers();
  assert.deepEqual(rosterState(teamValues()), { size: 3, member1Complete: true, member2Complete: true });

  const incomplete = teamValues();
  incomplete.team.members[0].phone = '';
  assert.equal(rosterState(incomplete).member1Complete, false);
  assert.equal(rosterState(incomplete).member2Complete, true);

  const dup = teamValues();
  dup.team.members[1].email = 'yassine@example.ma';
  assert.equal(rosterState(dup).member2Complete, false);

  const dupLeader = teamValues();
  dupLeader.team.members[0].email = 'AMINA@example.ma';
  assert.equal(rosterState(dupLeader).member1Complete, false);

  const size2 = teamValues();
  size2.team.size = 2;
  assert.deepEqual(rosterState(size2), { size: 2, member1Complete: true, member2Complete: false });

  assert.deepEqual(rosterState({ team: null, email: '' }), {
    size: 2,
    member1Complete: false,
    member2Complete: false,
  });
});

for (const [label, html] of [
  ['FR', fr],
  ['EN', en],
]) {
  test(`${label} page strings cover Direction C behavior copy`, () => {
    for (const key of [
      'qrSent',
      'memberComplete',
      'memberIncomplete',
      'memberCollapse',
      'memberExpand',
      'recapTeam',
      'recapNoTeam',
      'recapMorning',
      'recapAfternoon',
      'dayShort',
      'andWord',
      'recapReady',
      'railTeamSize',
    ]) {
      assert.ok(html.includes(`${key}:`), `${label} missing string ${key}`);
    }
  });
}

test('team confirmation copy is uniform for every member (audit H2)', () => {
  // No wording may distinguish a duplicate member from a fresh one:
  // every member row reads the same e-mail-sent line.
  assert.ok(fr.includes("teamEmailSent: 'E-mail envoyé ✓'"));
  assert.ok(en.includes("teamEmailSent: 'E-mail sent ✓'"));
  assert.equal(fr.includes('teamAlreadyRegistered'), false);
  assert.equal(en.includes('teamAlreadyRegistered'), false);
  assert.ok(fr.includes("qrSent: 'QR envoyé ✓'"));
  assert.ok(en.includes("qrSent: 'QR sent ✓'"));
});

test('registration.js guards IntersectionObserver and exports the state helpers', () => {
  const js = readFileSync(new URL('../frontend/assets/js/registration.js', import.meta.url), 'utf8');
  assert.ok(
    js.includes("typeof IntersectionObserver !== 'undefined'"),
    'scroll-spy must be guarded where IntersectionObserver is unavailable',
  );
  const h = helpers();
  for (const fn of ['sectionCompleteness', 'recapModel', 'rosterState']) {
    assert.equal(typeof h[fn], 'function', `missing exported helper ${fn}`);
  }
});

test('validateClient manage mode: Day 4 without a team and bad renames', () => {
  const { validateClient } = helpers();
  const base = {
    phone: '0600000000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-16'],
  };
  const noTeam = validateClient(base, { manage: true, hasTeam: false });
  assert.ok(noTeam.some((e) => e.field === 'team' && e.code === 'team_required'));
  const badRename = validateClient(
    { ...base, team_name: 'x' },
    { manage: true, hasTeam: true, teamLeader: true },
  );
  assert.ok(badRename.some((e) => e.field === 'team_name' && e.code === 'team_name_invalid'));
});

// --- Manage mode redesign (UI redesign Task 4) ---

const MANAGE_IDS = [
  'manage-save-bar',
  'manage-changes',
  'leave-gate-keep',
  'leave-gate-confirm',
  'manage-team-warning',
  'manage-days-state',
  'manage-danger',
  'manage-avatar',
  'manage-status-chip',
];

const MANAGE_STRING_KEYS = [
  'manageRegistered',
  'manageCancelledChip',
  'manageQrSent',
  'manageNoChanges',
  'manageSaved',
  'manageChangesCount',
  'changeDayAdded',
  'changeDayRemoved',
  'changeDay4Leave',
  'changeWorkshopAm',
  'changeWorkshopPm',
  'changeTeamRenamed',
  'changeContact',
  'teamMinWarning',
  'teamBelowMinWarning',
  'leaveGateLead',
  'leaveGateAlone',
  'leaveGateContinues',
  'leaveGateSole',
  'memberActive',
];

for (const [label, html] of [
  ['FR', fr],
  ['EN', en],
]) {
  test(`${label} page carries every manage-redesign ID`, () => {
    for (const id of MANAGE_IDS) {
      assert.ok(html.includes(`id="${id}"`), `${label} missing #${id}`);
    }
    // One submit button only: manage mode rehomes it into the save bar.
    assert.equal(html.split('id="submit-btn"').length - 1, 1, `${label} must have exactly one submit-btn`);
    const recapAt = html.indexOf('id="sec-recap"');
    const barAt = html.indexOf('id="manage-save-bar"');
    assert.ok(barAt > recapAt, `${label} manage-save-bar must follow the recap section`);
  });

  test(`${label} leave gate lives in the days section with both actions`, () => {
    const day4At = html.indexOf('id="day-2027-04-16"');
    const gateAt = html.indexOf('id="leave-team-hint"');
    const keepAt = html.indexOf('id="leave-gate-keep"');
    const confirmAt = html.indexOf('id="leave-gate-confirm"');
    const workshopsAt = html.indexOf('id="sec-workshops"');
    assert.ok(gateAt > day4At && gateAt < workshopsAt, `${label} leave gate not in the days section`);
    assert.ok(keepAt > gateAt && confirmAt > keepAt, `${label} leave gate actions out of order`);
  });

  test(`${label} page defines every manage-redesign string`, () => {
    for (const key of MANAGE_STRING_KEYS) {
      assert.ok(html.includes(`${key}:`), `${label} missing string ${key}`);
    }
  });
}

test('registration.js exports the manage helpers', () => {
  const h = helpers();
  for (const fn of ['manageDiff', 'leaveGateModel', 'manageSnapshotFromSummary', 'manageSnapshotFromValues']) {
    assert.equal(typeof h[fn], 'function', `missing exported helper ${fn}`);
  }
});

const snap = (over = {}) => ({
  days: ['2027-04-13', '2027-04-14'],
  workshop_am: 'w-web',
  workshop_pm: '',
  team_name: 'Code Atlas',
  inTeam: true,
  phone: '+212600000000',
  city: 'Tanger',
  profile: 'student',
  organization: '',
  ...over,
});

test('manageDiff reports no change for identical snapshots', () => {
  const { manageDiff } = helpers();
  assert.deepEqual(manageDiff(snap(), snap()), []);
});

test('manageDiff names day additions and removals in event order', () => {
  const { manageDiff } = helpers();
  assert.deepEqual(
    manageDiff(snap({ days: ['2027-04-13', '2027-04-14', '2027-04-15'] }), snap()),
    ['day_removed:2027-04-15'],
  );
  assert.deepEqual(
    manageDiff(snap({ days: ['2027-04-14'] }), snap({ days: ['2027-04-13'] })),
    ['day_added:2027-04-13', 'day_removed:2027-04-14'],
  );
});

test('manageDiff flags leaving the team only when Day 4 drops in a team', () => {
  const { manageDiff } = helpers();
  const inTeam = manageDiff(
    snap({ days: ['2027-04-14', '2027-04-16'] }),
    snap({ days: ['2027-04-14'] }),
  );
  assert.deepEqual(inTeam, ['day_removed:2027-04-16', 'day4_removed_leave']);
  const noTeam = manageDiff(
    snap({ days: ['2027-04-14', '2027-04-16'], inTeam: false }),
    snap({ days: ['2027-04-14'], inTeam: false }),
  );
  assert.deepEqual(noTeam, ['day_removed:2027-04-16']);
});

test('manageDiff counts a rename only when the trimmed name changes', () => {
  const { manageDiff } = helpers();
  assert.deepEqual(manageDiff(snap(), snap({ team_name: 'Atlas Code' })), ['team_renamed']);
  assert.deepEqual(manageDiff(snap(), snap({ team_name: '  Code Atlas ' })), []);
});

test('manageDiff counts workshop changes only while Day 2 is on', () => {
  const { manageDiff } = helpers();
  assert.deepEqual(manageDiff(snap(), snap({ workshop_am: 'w-ai' })), ['workshop_am_changed']);
  assert.deepEqual(manageDiff(snap(), snap({ workshop_pm: 'w-n8n' })), ['workshop_pm_changed']);
  // Day 2 dropped: the cleared picks are covered by the day removal.
  assert.deepEqual(
    manageDiff(snap({ days: ['2027-04-14'] }), snap({ days: ['2027-04-13'], workshop_am: '' })),
    ['day_added:2027-04-13', 'day_removed:2027-04-14'],
  );
});

test('manageDiff counts contact edits so they can be saved', () => {
  const { manageDiff } = helpers();
  assert.deepEqual(manageDiff(snap(), snap({ city: 'Rabat' })), ['contact_changed']);
  assert.deepEqual(manageDiff(snap(), snap({ organization: 'SOLICODE' })), ['contact_changed']);
});

test('manage snapshots normalize summary and form values', () => {
  const { manageSnapshotFromSummary, manageSnapshotFromValues, manageDiff } = helpers();
  const summary = {
    days: ['2027-04-14', '2027-04-13'],
    workshops: { am: 'w-web', pm: null },
    attendee: { phone: '+212600000000', city: 'Tanger', profile: 'student', organization: null },
    team: { name: 'Code Atlas', is_leader: true, members: [] },
  };
  const fromSummary = manageSnapshotFromSummary(summary);
  assert.deepEqual(fromSummary.days, ['2027-04-13', '2027-04-14']);
  assert.equal(fromSummary.workshop_pm, '');
  assert.equal(fromSummary.organization, '');
  assert.equal(fromSummary.inTeam, true);
  const fromValues = manageSnapshotFromValues(
    {
      days: ['2027-04-13', '2027-04-14'],
      workshop_am: 'w-web',
      workshop_pm: '',
      team_name: 'Code Atlas',
      phone: ' +212600000000 ',
      city: 'Tanger',
      profile: 'student',
      organization: '',
    },
    { inTeam: true },
  );
  assert.deepEqual(manageDiff(fromSummary, fromValues), []);
});

test('leaveGateModel names who would be left alone (leader leaves a pair)', () => {
  const { leaveGateModel } = helpers();
  const team = {
    name: 'Code Atlas',
    is_leader: true,
    members: [
      { name: 'Amina El Amrani', is_leader: true, status: 'active' },
      { name: 'Yassine Bennani', is_leader: false, status: 'active' },
    ],
  };
  const model = leaveGateModel(team, 'Amina El Amrani');
  assert.equal(model.activeAfter, 1);
  assert.equal(model.belowMinimum, true);
  assert.equal(model.aloneName, 'Yassine Bennani');
});

test('leaveGateModel: non-leader member leaves a trio, team continues', () => {
  const { leaveGateModel } = helpers();
  const team = {
    name: 'Code Atlas',
    is_leader: false,
    members: [
      { name: 'Amina El Amrani', is_leader: true, status: 'active' },
      { name: 'Yassine Bennani', is_leader: false, status: 'active' },
      { name: 'Sara Haddad', is_leader: false, status: 'active' },
    ],
  };
  const model = leaveGateModel(team, 'Yassine Bennani');
  assert.equal(model.activeAfter, 2);
  assert.equal(model.belowMinimum, false);
  assert.equal(model.aloneName, null);
  assert.deepEqual(model.othersActive, ['Amina El Amrani', 'Sara Haddad']);
});

test('leaveGateModel: sole active member and cancelled teammates', () => {
  const { leaveGateModel } = helpers();
  const team = {
    name: 'Code Atlas',
    is_leader: false,
    members: [
      { name: 'Amina El Amrani', is_leader: true, status: 'cancelled' },
      { name: 'Yassine Bennani', is_leader: false, status: 'active' },
    ],
  };
  const model = leaveGateModel(team, 'Yassine Bennani');
  assert.equal(model.activeAfter, 0);
  assert.equal(model.belowMinimum, true);
  assert.deepEqual(model.othersActive, []);
});

// --- visual-proof fixes (Task 7 Step 2) ---

test('registeredCountText pluralizes FR and EN workshop counts', () => {
  const { registeredCountText } = helpers();
  const frStrings = { one: '{count} inscrit', many: '{count} inscrits' };
  assert.equal(registeredCountText(1, frStrings), '1 inscrit');
  assert.equal(registeredCountText(0, frStrings), '0 inscrits');
  assert.equal(registeredCountText(12, frStrings), '12 inscrits');
  const enStrings = { one: '{count} registered', many: '{count} registered' };
  assert.equal(registeredCountText(1, enStrings), '1 registered');
  assert.equal(registeredCountText(3, enStrings), '3 registered');
});

for (const [label, html] of [
  ['FR', fr],
  ['EN', en],
]) {
  test(`${label} consent row is a flex row with the checkbox left of its text`, () => {
    assert.ok(html.includes('class="choice consent-choice"'), `${label} consent label missing consent-choice class`);
    assert.ok(html.includes('.choice.consent-choice{display:flex'), `${label} missing consent flex rule`);
    assert.ok(html.includes('.choice.consent-choice input{flex:0 0 auto;width:22px;height:22px'), `${label} missing consent checkbox sizing`);
  });

  test(`${label} day/workshop/roster grids collapse to one column at 860px`, () => {
    assert.ok(
      html.includes('@media(max-width:860px){.day-grid,.ws-grid,.roster-grid{grid-template-columns:1fr}}'),
      `${label} missing 860px single-column grid rule`,
    );
  });

  test(`${label} page carries the singular workshop count string`, () => {
    const expected = label === 'FR' ? "registeredCountOne: '{count} inscrit'" : "registeredCountOne: '{count} registered'";
    assert.ok(html.includes(expected), `${label} missing ${expected}`);
  });
}
