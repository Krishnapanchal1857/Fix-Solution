import type { Metadata } from "next";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForms";

export const metadata: Metadata = {
  title: "Choose a new password",
  description: "Complete a FixSolution password reset from your single-use email link.",
};

export default async function ResetPasswordTokenPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ResetPasswordForm token={decodeURIComponent(token)} />;
}
