import type { Metadata } from "next";
import { RequestResetForm, ResetPasswordForm } from "@/components/auth/ResetPasswordForms";

export const metadata: Metadata = {
  title: "Reset password",
  description: "Request a single-use password reset link for your FixSolution account, or choose a new password from an emailed link.",
};

/**
 * Better Auth's emailed reset link first hits /api/auth/reset-password/<token>,
 * which redirects here as /reset-password?token=<token>. Render the "choose a
 * new password" form when a token is present, otherwise the request form.
 */
export default async function ResetPasswordRequestPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  const value = Array.isArray(token) ? token[0] : token;
  if (value && value.trim().length > 0) {
    return <ResetPasswordForm token={value.trim()} />;
  }
  return <RequestResetForm />;
}
