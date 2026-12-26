import type { Metadata } from "next";
import { WorkspaceApp } from "@/components/workspace/WorkspaceApp";

export const metadata: Metadata = {
  title: "Workspace",
  description:
    "Start an investigation, watch each real agent step, inspect evidence, findings, sources and the verified draft, and approve any handoff yourself.",
};

export default function WorkspacePage() {
  return <WorkspaceApp />;
}
