import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MARECHAL AI VIDEO — Vídeo de produto 9:16",
  description: "Cole o link ou envie a foto do produto e receba vídeo publicitário 9:16, roteiro e legenda prontos — grátis.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
