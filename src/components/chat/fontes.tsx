import type { FontePublica, MensagemChat } from "@/lib/ai/tipos";

export function fontesRecuperadas(mensagem: MensagemChat): FontePublica[] {
  return mensagem.parts.flatMap((parte) => parte.type === "data-fontes" ? parte.data : []);
}

export function Fontes({ fontes }: { fontes: FontePublica[] }) {
  if (fontes.length === 0) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2" aria-label="Fontes no manual">
      <span className="text-[0.8rem] font-medium text-muted">Fontes</span>
      {fontes.map((f) => {
        const paginas = f.paginaFinal > f.pagina ? `${f.pagina}–${f.paginaFinal}` : String(f.pagina);
        return (
          <span
            key={f.id}
            title={`Manual de Políticas · seção ${f.secao} · p. ${paginas} · versão ${f.versao.slice(0, 12)}`}
            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-2.5 py-1 text-[0.8rem] text-brand-strong"
          >
            <span className="font-semibold tabular-nums">{/^\d/.test(f.secao) ? `§ ${f.secao}` : f.secao}</span>
            <span className="truncate text-ink/80">{f.titulo}</span>
            <span className="shrink-0 text-muted tabular-nums">p. {paginas}</span>
          </span>
        );
      })}
    </div>
  );
}
