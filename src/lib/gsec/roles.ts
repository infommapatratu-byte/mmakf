// KIN Global Security roles and what each may do. Separate from src/lib/rbac.ts
// on purpose: no federation or KIN role, SUPER_ADMIN included, appears here or
// implies anything here. A title in the organisation chart confers nothing
// either; only a binding in gsec_bindings does (src/db/gsec.ts).
//
// Actions are added as modules are built. A role listed with only overview and
// research actions is one whose module has not been built yet.

export const GSEC_ROLES = [
  'GSEC_DIRECTOR', 'GSEC_ADMIN', 'GSEC_COMMERCIAL', 'GSEC_CASE_MANAGER', 'GSEC_INVESTIGATOR',
  'GSEC_ANALYST', 'GSEC_COMPLIANCE', 'GSEC_FINANCE', 'GSEC_RECRUITER', 'GSEC_AUDITOR',
] as const;
export type GsecRole = (typeof GSEC_ROLES)[number];

export const GSEC_ACTIONS = [
  'overview:read',  // the executive overview's counts
  'staff:read',     // the directory and its roles
  'staff:write',    // enrol a person in the directory, offboard them
  'access:grant',   // grant and revoke roles
  'audit:read',     // the audit chain and its verification
  'settings:read',  // the configuration in force
] as const;
export type GsecAction = (typeof GSEC_ACTIONS)[number];

export const GSEC_ROLE_ACTIONS: Record<GsecRole, readonly GsecAction[]> = {
  GSEC_DIRECTOR: ['overview:read', 'staff:read', 'staff:write', 'access:grant', 'audit:read', 'settings:read'],
  GSEC_ADMIN: ['overview:read', 'staff:read', 'settings:read'],
  GSEC_AUDITOR: ['overview:read', 'audit:read', 'staff:read'],
  GSEC_COMMERCIAL: ['overview:read'],
  GSEC_CASE_MANAGER: ['overview:read'],
  GSEC_INVESTIGATOR: ['overview:read'],
  GSEC_ANALYST: ['overview:read'],
  GSEC_COMPLIANCE: ['overview:read'],
  GSEC_FINANCE: ['overview:read'],
  GSEC_RECRUITER: ['overview:read'],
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
