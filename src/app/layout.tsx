import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";

export const metadata: Metadata = {
  title: "DocsChat — ask your own documents",
  description:
    "Upload documents and ask questions in plain language. Every answer quotes the passage it came from.",
};

/**
 * Chooses the theme before the browser paints.
 *
 * It has to run here, inline and synchronously, rather than in a component:
 * a React effect runs after the first paint, so the page would flash the
 * light palette before switching. It writes to <html>, which React does not
 * own, so there is nothing for hydration to disagree about.
 *
 * A stored choice wins. With no stored choice the system setting is followed
 * live, so changing the OS theme changes the page without a reload.
 */
const themeScript = `
(function () {
  var root = document.documentElement;
  var query = window.matchMedia("(prefers-color-scheme: dark)");
  function stored() {
    try { return localStorage.getItem("docschat-theme"); } catch (e) { return null; }
  }
  function apply() {
    var choice = stored();
    root.dataset.theme = choice || (query.matches ? "dark" : "light");
  }
  apply();
  query.addEventListener("change", function () { if (!stored()) apply(); });
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <Script id="theme" strategy="beforeInteractive">
          {themeScript}
        </Script>
      </head>
      <body className="h-full antialiased">{children}</body>
    </html>
  );
}
