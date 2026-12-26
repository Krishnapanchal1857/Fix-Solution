import type { Metadata } from "next";
import { ReviewApp } from "@/components/review/ReviewApp";

export const metadata: Metadata = {
  title: "Review queue",
  description:
    "A token-gated queue for recording human reviewer opinions on uncertain model outputs. Opinions are not automatic training truth.",
};

export default function ReviewPage() {
  return <ReviewApp />;
}
