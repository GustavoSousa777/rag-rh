import type { UIMessage } from "ai";

export type FontePublica = {
  id: string;
  documento: string;
  versao: string;
  secao: string;
  titulo: string;
  pagina: number;
  paginaFinal: number;
};

export type DadosChat = { fontes: FontePublica[] };
export type MensagemChat = UIMessage<never, DadosChat>;
