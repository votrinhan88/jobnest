import type { Metadata } from "next";
import localFont from "next/font/local";
import { Nav } from "@/shared/ui/nav";
import { ToastProvider } from "@/shared/ui/toast";
import { getActiveProfile } from "@/server/profile";
import { THEME_INIT_SCRIPT } from "@/shared/lib/theme";
import "./globals.css";

const inter = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter",
});

const jetbrainsMono = localFont({
  src: "../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  display: "swap",
  variable: "--font-jetbrains-mono",
});

export const metadata: Metadata = {
  title: "JobNest",
  description: "Job search campaign manager",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const activeProfile = await getActiveProfile();

  return (
    <html lang="en" className={`h-full ${inter.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <ToastProvider>
          <div className="app-shell">
            <Nav activeProfile={activeProfile} />
            <main className="app-main">{children}</main>
          </div>
        </ToastProvider>
      </body>
    </html>
  );
}
