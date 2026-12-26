import type { Metadata } from "next";
import { SafetyApp } from "@/components/safety/SafetyApp";

export const metadata: Metadata = {
  title: "Safety",
  description:
    "Emergency numbers first — 112 and 181 — followed by private, on-device safety tools. FixSolution does not dispatch help or contact anyone.",
};

export default function SafetyPage() {
  return <SafetyApp />;
}
