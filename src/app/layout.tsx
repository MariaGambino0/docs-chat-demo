import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DocsChat — ask your own documents",
  description:
    "Upload documents and ask questions in plain language. Every answer quotes the passage it came from.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="h-full antialiased">{children}</body>
    </html>
  );
}
