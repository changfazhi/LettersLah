import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LetterLah — Voice Mail Companion for Singapore Seniors",
  description:
    "Hands-free voice and video companion that reads English mail for Singapore seniors in their own language, verifies every number, and remembers what is due.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#fbf8f3] text-[#1c1917] antialiased">
        {children}
      </body>
    </html>
  );
}
