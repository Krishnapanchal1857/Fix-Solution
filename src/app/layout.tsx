import type { Metadata, Viewport } from "next";
import "@fontsource-variable/manrope";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource/instrument-serif";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "FixSolution — investigation workspace",
    template: "%s · FixSolution",
  },
  description:
    "FixSolution is an investigation workspace for civic, food-label and women's-safety problems: it checks sources, drafts, and hands off only with your explicit approval. It never submits complaints for you.",
  applicationName: "FixSolution",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0c0f11",
};

/** Applies saved theme (or system preference) before first paint. */
const themeScript = `(function(){try{var t=localStorage.getItem('fs-theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='dark';}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
