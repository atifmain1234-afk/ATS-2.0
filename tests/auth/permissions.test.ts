import { describe, it, expect } from "vitest";
import { ROLES, ACTIONS, can, canChangeRole, canRemove, invitableRoles, memberControls, roleChangeDenial } from "@/lib/auth/permissions";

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

describe("member controls offered by the UI", () => {
  it("a sole owner is offered no role change and no leave, with an explanation on their own row", () => {
    expect(memberControls("owner", "owner", true, 1)).toEqual({ roleOptions: [], removable: false, note: expect.stringMatching(/only owner/) });
    expect(memberControls("admin", "owner", false, 1)).toEqual({ roleOptions: [], removable: false, note: undefined });
  });
  it("never offers the current role as a change, and with two owners an owner may step down", () => {
    const c = memberControls("owner", "owner", true, 2);
    expect(c.roleOptions).toEqual(["admin", "recruiter", "reviewer", "viewer"]);
    expect(c.removable).toBe(true);
  });
  it("offers exactly what canChangeRole/canRemove allow for every actor and target", () => {
    for (const actor of ROLES) for (const target of ROLES) for (const self of [true, false]) {
      const c = memberControls(actor, target, self, 2);
      expect(c.roleOptions).toEqual(ROLES.filter((r) => r !== target && canChangeRole(actor, target, r)));
      expect(c.removable).toBe(canRemove(actor, target, self));
    }
  });
  it("explains denials in words and allows permitted changes", () => {
    expect(roleChangeDenial("owner", "viewer", "admin")).toBeNull();
    expect(roleChangeDenial("admin", "viewer", "admin")).toMatch(/Admins can only/);
    expect(roleChangeDenial("recruiter", "viewer", "reviewer")).toMatch(/Only owners and admins/);
  });
});
