"use client";
import { useEffect } from "react";

/** Espaço reservado para Google AdSense futuro.
 *  Só carrega script se NEXT_PUBLIC_ADSENSE_CLIENT estiver configurado.
 *  Sem configuração: mostra apenas o espaço reservado, nenhum anúncio real. */
export default function AdSlot({ label }: { label: string }) {
  const client = process.env.NEXT_PUBLIC_ADSENSE_CLIENT;
  useEffect(() => {
    if (!client || document.querySelector("script[data-adsense]")) return;
    const s = document.createElement("script");
    s.async = true;
    s.dataset.adsense = "1";
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${client}`;
    s.crossOrigin = "anonymous";
    document.head.appendChild(s);
  }, [client]);
  return (
    <div className="adslot" aria-label={label}>
      {client ? (
        <ins className="adsbygoogle" style={{ display: "block" }} data-ad-client={client} data-ad-format="auto" data-full-width-responsive="true" />
      ) : (
        <span>Espaço de publicidade — {label}</span>
      )}
    </div>
  );
}
