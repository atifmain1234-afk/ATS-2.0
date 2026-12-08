"use client";
import { useEffect } from "react";
import { resumeProcessing } from "@/app/orgs/[orgId]/pipeline-actions";

/** Resumes any queued or interrupted processing when a staff member opens the workspace. Renders nothing. */
export function ProcessingResumer({ orgId, vacancyId }: { orgId: string; vacancyId?: string }) {
  useEffect(() => { void resumeProcessing(orgId, vacancyId); }, [orgId, vacancyId]);
  return null;
}
