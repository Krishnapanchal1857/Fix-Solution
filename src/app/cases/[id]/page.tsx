import type { Metadata } from "next";
import { WorkspaceApp } from "@/components/workspace/WorkspaceApp";

export const metadata: Metadata = {
  title: "Investigation",
  description:
    "A persistent case page: watch the live investigation canvas, inspect evidence, findings, sources and the draft, and approve any handoff yourself.",
};

/**
 * Persistent case URL (/cases/<id>). Ownership is enforced by the API: a case
 * belonging to another session or account resolves to “not found”, never 403.
 */
export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WorkspaceApp initialCaseId={decodeURIComponent(id)} />;
}
