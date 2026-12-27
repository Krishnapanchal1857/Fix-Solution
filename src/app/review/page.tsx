import type { Metadata } from "next";
import { AccessGate } from "@/components/AccessGate";
import { ReviewApp } from "@/components/review/ReviewApp";
import { getPageViewer, isStaffViewer } from "@/server/page-auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Review queue",
  description:
    "A role-gated queue for recording human reviewer opinions on uncertain model outputs. Opinions are not automatic training truth.",
};

export default async function ReviewPage() {
  const viewer = await getPageViewer();
  if (!isStaffViewer(viewer)) return <AccessGate area="review" viewer={viewer} />;
  return <ReviewApp staff />;
}
