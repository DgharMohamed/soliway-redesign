// Shared CSV rendering for the admin export and the nightly backup.
// The same builder feeds both so the file an organizer downloads and the
// file the cron archives can never drift apart.

export const REGISTRATIONS_CSV_HEADER = [
  'reference',
  'first_name',
  'last_name',
  'email',
  'phone',
  'city',
  'profile',
  'organization',
  'locale',
  'status',
  'is_test',
  'days',
  'workshop_am',
  'workshop_pm',
  'consent_at',
  'created_at',
  'checked_in_days',
  'team_name',
  'team_role',
];

function csvField(value) {
  const text = value == null ? '' : String(value);
  // Spreadsheet formula-injection guard: registrant-controlled text that
  // starts (after optional whitespace) with =, +, -, or @ would otherwise
  // be interpreted as a formula when an organizer opens the export. The
  // leading apostrophe forces text interpretation without hiding content.
  const guarded = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replaceAll('"', '""')}"` : guarded;
}

function workshopSlug(row, slot, workshopsById) {
  const choice = (row.workshops ?? []).find((c) => c.slot === slot);
  if (!choice) return '';
  const workshop =
    workshopsById instanceof Map
      ? workshopsById.get(String(choice.workshop_id))
      : workshopsById?.[String(choice.workshop_id)];
  return workshop?.slug ?? '';
}

function sortedUnique(values) {
  return [...new Set(values ?? [])].sort();
}

// rows: exportRows() output enriched with checked_in_days (array).
// workshopsById: Map or plain object keyed by String(workshop.id).
export function buildRegistrationsCsv(rows, workshopsById) {
  const lines = [REGISTRATIONS_CSV_HEADER.join(',')];
  for (const row of rows ?? []) {
    lines.push(
      [
        row.reference,
        row.first_name,
        row.last_name,
        row.email,
        row.phone,
        row.city,
        row.profile,
        row.organization,
        row.locale,
        row.status,
        row.is_test === true ? 'true' : 'false',
        sortedUnique(row.days).join(';'),
        workshopSlug(row, 'am', workshopsById),
        workshopSlug(row, 'pm', workshopsById),
        row.consent_at,
        row.created_at,
        sortedUnique(row.checked_in_days).join(';'),
        row.team_name ?? '',
        row.team_id ? (row.is_team_leader === true ? 'leader' : 'member') : '',
      ]
        .map(csvField)
        .join(','),
    );
  }
  // UTF-8 BOM so Excel renders accented names correctly; CRLF line ends.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
