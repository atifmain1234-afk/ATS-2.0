import { redirect } from "next/navigation";

/** Comparison is automatic on the vacancy page; the old manual-selection page forwards there. */
export default async function Compare({ params }: { params: Promise<{ orgId: string; vacancyId: string }> }) {
  const { orgId, vacancyId } = await params;
  redirect(`/orgs/${orgId}/vacancies/${vacancyId}#comparison`);
}
