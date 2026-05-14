import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sentinelle Jobs",
  description: "Dashboard quotidien des offres en technologies de l'information détectées depuis les pages carrières."
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr">
      {/* Layout minimal: l'interface principale vit dans le dashboard client. */}
      <body>{children}</body>
    </html>
  );
}
