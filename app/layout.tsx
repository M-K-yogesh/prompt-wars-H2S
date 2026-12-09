import type { Metadata } from "next";
import { AppShell } from "@/src/components/AppShell";
import "./globals.css";

export const metadata: Metadata = {
  title: "FindIt — AI Lost & Found Platform",
  description: "AI-powered Lost & Found platform for campuses, public spaces, and events.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
