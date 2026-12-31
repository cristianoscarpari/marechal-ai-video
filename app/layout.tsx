import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MARECHAL AI VIDEO — Vídeo de produto 9:16",
  description: "Transforme a foto do seu produto em vídeo publicitário vertical 9:16.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
