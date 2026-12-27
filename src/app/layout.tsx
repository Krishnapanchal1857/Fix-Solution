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
  themeColor: "#05070d",
};

/** Applies saved theme (or system preference) before first paint. */
const themeScript = `(function(){try{var t=localStorage.getItem('fs-theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='dark';}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        {/* Ambient midnight aurora — purely decorative, never interactive. */}
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
          <div className="absolute -left-32 -top-44 h-[440px] w-[440px] rounded-full bg-[#8e8bff]/20 blur-[130px]" />
          <div className="absolute -right-28 top-8 h-[400px] w-[400px] rounded-full bg-[#46d7c5]/14 blur-[130px]" />
          <div className="absolute -bottom-40 left-1/3 h-[460px] w-[460px] rounded-full bg-[#ff7a45]/10 blur-[140px]" />
        </div>
        <div className="relative z-10">{children}</div>
      </body>
    </html>
  );
}
