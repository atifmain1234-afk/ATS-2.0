/**
 * Single source of truth for what each organization role may do.
 * The server checks this before every mutation, and the database enforces the same rules with RLS,
 * so hiding a button is never the only protection.
 */
export const ROLES = ["owner", "admin", "recruiter", "reviewer", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const isRole = (x: unknown): x is Role => typeof x === "string" && (ROLES as readonly string[]).includes(x);

export const ACTIONS = [
  "org.view", "org.rename", "org.delete",
  "members.view", "members.invite", "members.manage",
  // Used from Phase 2 onwards; defined now so the matrix is reviewed once.
  "vacancies.manage", "candidates.upload", "candidates.delete", "evaluations.run", "evaluations.refresh", "assessments.write", "decisions.write", "audit.view", "reports.export",
] as const;
export type Action = (typeof ACTIONS)[number];

const MATRIX: Record<Action, readonly Role[]> = {
  "org.view": ROLES,
  "org.rename": ["owner", "admin"],
  "org.delete": ["owner"],
  "members.view": ROLES,
  "members.invite": ["owner", "admin"],
  "members.manage": ["owner", "admin"],
  "vacancies.manage": ["owner", "admin", "recruiter"],
  "candidates.upload": ["owner", "admin", "recruiter"],
  "candidates.delete": ["owner", "admin"],
  "evaluations.run": ["owner", "admin", "recruiter"],
  // Recalculating the deterministic assessment after one's own reviewer score (signed and validated by the database).
  "evaluations.refresh": ["owner", "admin", "recruiter", "reviewer"],
  "assessments.write": ["owner", "admin", "recruiter", "reviewer"],
  "decisions.write": ["owner", "admin", "recruiter", "reviewer"],
  "audit.view": ["owner", "admin"],
  "reports.export": ["owner", "admin", "recruiter"],
};

export function can(role: Role | null | undefined, action: Action): boolean {
  return !!role && MATRIX[action].includes(role);
}

const ADMIN_MANAGEABLE: readonly Role[] = ["recruiter", "reviewer", "viewer"];

/** Roles an actor may hand out through an invitation. Owners are never invited; they are promoted. */
export function invitableRoles(actor: Role | null): Role[] {
  if (actor === "owner") return ["admin", "recruiter", "reviewer", "viewer"];
  if (actor === "admin") return [...ADMIN_MANAGEABLE];
  return [];
}

/** May `actor` change a member whose role is `from` into `to`? Mirrors the organization_members UPDATE policy. */
export function canChangeRole(actor: Role | null, from: Role, to: Role): boolean {
  if (from === to) return false;
  if (actor === "owner") return true;
  if (actor === "admin") return ADMIN_MANAGEABLE.includes(from) && ADMIN_MANAGEABLE.includes(to);
  return false;
}

/** May `actor` remove a member with role `target`? Anyone may remove themselves (leave). */
export function canRemove(actor: Role | null, target: Role, isSelf: boolean): boolean {
  if (isSelf) return actor !== null;
  if (actor === "owner") return true;
  if (actor === "admin") return ADMIN_MANAGEABLE.includes(target);
  return false;
}

export const SOLE_OWNER_MESSAGE =
  "An organization must keep at least one owner. Make another member an owner first, or delete the organization.";

/** Why `actor` may not change a member from `from` to `to`, in words; null when the change is allowed. */
export function roleChangeDenial(actor: Role | null, from: Role, to: Role): string | null {
  if (from === to || canChangeRole(actor, from, to)) return null;
  if (actor === "admin") return "Admins can only move members between Recruiter, Reviewer and Viewer. Ask an owner to change owners or admins.";
  return "Only owners and admins can change member roles.";
}

export type MemberControls = { roleOptions: Role[]; removable: boolean; note?: string };

/**
 * What the members list may offer `actor` for one member, so the UI never presents an action the
 * server and database would refuse. A sole owner can be neither demoted nor removed (the database
 * trigger enforces the same rule).
 */
export function memberControls(actor: Role | null, target: Role, isSelf: boolean, ownerCount: number): MemberControls {
  if (target === "owner" && ownerCount <= 1) {
    return {
      roleOptions: [],
      removable: false,
      note: isSelf ? "You are the only owner. To step down or leave, first make another member an owner." : undefined,
    };
  }
  return {
    roleOptions: ROLES.filter((r) => r !== target && canChangeRole(actor, target, r)),
    removable: canRemove(actor, target, isSelf),
  };
}

export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", admin: "Admin", recruiter: "Recruiter", reviewer: "Reviewer", viewer: "Viewer" };
export const ROLE_HELP: Record<Role, string> = {
  owner: "Full control, including deleting the organization",
  admin: "Manages members (except owners and admins) and organization settings",
  recruiter: "Creates vacancies, uploads candidates, runs evaluations",
  reviewer: "Assesses candidates and records decisions",
  viewer: "Read-only access",
};
