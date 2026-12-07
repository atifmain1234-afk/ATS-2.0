import { describe, it, expect } from "vitest";
import { ROLES, ACTIONS, can, canChangeRole, canRemove, invitableRoles } from "@/lib/auth/permissions";

describe("role permission matrix", () => {
  it("viewer is read-only", () => {
    for (const a of ACTIONS) expect(can("viewer", a), a).toBe(a === "org.view" || a === "members.view");
  });
  it("only owners delete organizations; owners and admins manage members", () => {
    expect(ROLES.filter((r) => can(r, "org.delete"))).toEqual(["owner"]);
    expect(ROLES.filter((r) => can(r, "members.manage"))).toEqual(["owner", "admin"]);
    expect(ROLES.filter((r) => can(r, "members.invite"))).toEqual(["owner", "admin"]);
  });
  it("reviewers can assess and decide but not upload or manage vacancies", () => {
    expect(can("reviewer", "assessments.write")).toBe(true);
    expect(can("reviewer", "decisions.write")).toBe(true);
    expect(can("reviewer", "candidates.upload")).toBe(false);
    expect(can("reviewer", "vacancies.manage")).toBe(false);
  });
  it("a missing role can do nothing", () => {
    for (const a of ACTIONS) expect(can(null, a)).toBe(false);
  });
  it("owners are never invited; admins cannot invite admins", () => {
    expect(invitableRoles("owner")).not.toContain("owner");
    expect(invitableRoles("admin")).toEqual(["recruiter", "reviewer", "viewer"]);
    expect(invitableRoles("recruiter")).toEqual([]);
  });
  it("role changes and removals follow the hierarchy", () => {
    expect(canChangeRole("admin", "viewer", "recruiter")).toBe(true);
    expect(canChangeRole("admin", "viewer", "admin")).toBe(false);
    expect(canChangeRole("admin", "owner", "viewer")).toBe(false);
    expect(canChangeRole("owner", "admin", "owner")).toBe(true);
    expect(canRemove("admin", "owner", false)).toBe(false);
    expect(canRemove("viewer", "viewer", true)).toBe(true);
    expect(canRemove("viewer", "recruiter", false)).toBe(false);
  });
});
