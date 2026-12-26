import type { Metadata } from "next";
import { DemoApp } from "@/components/demo/DemoApp";

export const metadata: Metadata = {
  title: "Demo",
  description:
    "Four fictional scenarios that run the real FixSolution investigation engine in a sandbox. Every action is simulated and nothing is submitted.",
};

export default function DemoPage() {
  return <DemoApp />;
}
