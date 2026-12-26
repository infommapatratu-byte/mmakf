// KIN Global Security roles and what each may do. Separate from src/lib/rbac.ts
// on purpose: no federation or KIN role, SUPER_ADMIN included, appears here or
// implies anything here. A title in the organisation chart confers nothing
// either; only a binding in gsec_bindings does (src/db/gsec.ts).
//
// Every action is named "gsec.<area>:<verb>", so none can be mistaken for, or
// passed to, a shared action such as content:publish or audit:read
// (src/lib/rbac.ts): the two vocabularies never share a word.
//
// Actions are added as modules are built. A role listed with only overview and
// read actions is one whose module has not been built yet.

export const GSEC_ROLES = [
  'GSEC_DIRECTOR', 'GSEC_ADMIN', 'GSEC_COMMERCIAL', 'GSEC_CASE_MANAGER', 'GSEC_INVESTIGATOR',
  'GSEC_ANALYST', 'GSEC_COMPLIANCE', 'GSEC_FINANCE', 'GSEC_RECRUITER', 'GSEC_AUDITOR',
] as const;
export type GsecRole = (typeof GSEC_ROLES)[number];

export const GSEC_ACTIONS = [
  'gsec.overview:read',   // the executive overview's counts
  'gsec.staff:read',      // the directory and its roles
  'gsec.staff:write',     // enrol a person in the directory, offboard them
  'gsec.access:grant',    // grant and revoke roles
  'gsec.audit:read',      // the audit chain and its verification
  'gsec.settings:read',   // the configuration in force
  'gsec.services:read',   // the catalogue and where each service stands
  'gsec.services:write',  // change a service's status in a place
  'gsec.copy:read',       // the public pages' approval states, and previews
  'gsec.copy:publish',    // approve a public page's exact text for publication
  'gsec.copy:withdraw',   // take a published page down, with a reason
] as const;
export type GsecAction = (typeof GSEC_ACTIONS)[number];

export const GSEC_ROLE_ACTIONS: Record<GsecRole, readonly GsecAction[]> = {
  GSEC_DIRECTOR: [
    'gsec.overview:read', 'gsec.staff:read', 'gsec.staff:write', 'gsec.access:grant', 'gsec.audit:read', 'gsec.settings:read',
    'gsec.services:read', 'gsec.services:write', 'gsec.copy:read', 'gsec.copy:publish', 'gsec.copy:withdraw',
  ],
  // Runs the administration; reads the catalogue and the pages, and can take a page down.
  GSEC_ADMIN: ['gsec.overview:read', 'gsec.staff:read', 'gsec.settings:read', 'gsec.services:read', 'gsec.copy:read', 'gsec.copy:withdraw'],
  GSEC_AUDITOR: ['gsec.overview:read', 'gsec.audit:read', 'gsec.staff:read', 'gsec.services:read', 'gsec.copy:read'],
  // Where a service stands is a compliance claim: compliance sets it, and can take a page down.
  GSEC_COMPLIANCE: ['gsec.overview:read', 'gsec.services:read', 'gsec.services:write', 'gsec.copy:read', 'gsec.copy:withdraw'],
  GSEC_COMMERCIAL: ['gsec.overview:read', 'gsec.services:read', 'gsec.copy:read'],
  GSEC_CASE_MANAGER: ['gsec.overview:read', 'gsec.services:read'],
  GSEC_INVESTIGATOR: ['gsec.overview:read', 'gsec.services:read'],
  GSEC_ANALYST: ['gsec.overview:read', 'gsec.services:read'],
  GSEC_FINANCE: ['gsec.overview:read', 'gsec.services:read'],
  GSEC_RECRUITER: ['gsec.overview:read', 'gsec.services:read'],
};

export const GSEC_ROLE_LABEL: Record<GsecRole, string> = {
  GSEC_DIRECTOR: 'Director', GSEC_ADMIN: 'Administrator', GSEC_COMMERCIAL: 'Commercial', GSEC_CASE_MANAGER: 'Case manager',
  GSEC_INVESTIGATOR: 'Investigator', GSEC_ANALYST: 'Analyst', GSEC_COMPLIANCE: 'Compliance', GSEC_FINANCE: 'Finance',
  GSEC_RECRUITER: 'Recruiter', GSEC_AUDITOR: 'Auditor',
};

export const isGsecRole = (r: unknown): r is GsecRole => typeof r === 'string' && (GSEC_ROLES as readonly string[]).includes(r);

export function actionsOf(roles: readonly GsecRole[]): Set<GsecAction> {
  const out = new Set<GsecAction>();
  for (const r of roles) for (const a of GSEC_ROLE_ACTIONS[r] ?? []) out.add(a);
  return out;
}
