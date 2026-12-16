# Decisões arquiteturais

## ADR 1 · Next.js, Vercel AI SDK e SSE

Mantemos o app e as APIs REST no mesmo projeto TypeScript. O SDK implementa o protocolo `useChat` e o streaming unidirecional usa SSE sobre o POST. Preservamos o cancelamento pelo transporte e limitamos a duração do upstream. Em Caddy, respostas SSE já recebem flush imediato. Desabilitamos a configuração que mantém a conexão upstream após a saída antecipada do cliente. [Diretiva reverse_proxy do Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming).

## ADR 2 · PostgreSQL, pgvector e chunks por seção

Uma base compacta se beneficia de busca exata por cosseno e armazenamento transacional no mesmo PostgreSQL. O manual organiza benefícios e condições por seções, que também identificam as fontes para o leitor. A ingestão reutiliza embeddings por hash compatível e ativa uma versão de forma atômica. A faixa de páginas registrada corresponde à seção original.

Full Text Search em português combinado com vetores via Reciprocal Rank Fusion é uma hipótese para consultas com siglas e termos exatos. Uma comparação válida deve usar os mesmos Top-K, casos e métricas, após calibração com embeddings reais. O padrão permanece semântico até haver evidência a favor de uma alternativa. HNSW, IVFFlat e reranking dependeriam de ganho mensurável. Cache de embeddings depende de repetição observada, com chave baseada em HMAC, modelo, dimensão e versão. A aplicação deixa respostas e conversas fora de cache compartilhado.

## ADR 3 · Rate limiting e concorrência em Valkey

Janelas limitam frequência e o semáforo limita trabalho ativo. Scripts Lua tornam admissão e reservas atômicas entre réplicas. O timeout limita o tempo de serviço e o lease expira após uma margem de recuperação. Valkey persiste em AOF e usa `noeviction` para evitar descarte silencioso dos limites. Quando indisponível, o gateway retorna 503. O total de conexões PostgreSQL deve considerar o número de réplicas multiplicado por `DB_POOL_MAX`, além de conexões de manutenção e ingestão.

## ADR 4 · Demonstração, observabilidade e avaliação

A única modalidade implementada é a demonstração pública com documento fictício. Um modo privado exigiria identidade integrada, por exemplo Auth.js, sessões seguras e autorização por documento no backend. O navegador recebe metadados da versão e de chunks citados, e o modelo recebe trechos como dados. O servidor força retrieval antes da geração sobre políticas. A correspondência de referências reduz citações inventadas e não atesta que toda alegação seja correta. Texto já emitido pelo stream não pode ser validado retroativamente.

Traces OTLP são opcionais e os atributos são preenchidos pela aplicação para excluir conteúdo individual. A avaliação determinística testa o contrato das métricas. O modo real coleta retrieval e qualidade de geração separadamente, com quota, orçamento e juiz estruturado. Compare a saída do juiz com julgamento humano em uma amostra antes de usar os escores para decisões.

## ADR 5 · Escopo das integrações

`buscarPolitica` é uma ferramenta interna somente de leitura. MCP só é justificável se outro cliente precisar consultar a base sob autorização. Webhooks são uma extensão para um futuro emissor conhecido de atualizações documentais, com verificação de assinatura, validade, replay e idempotência. O caso de uso já se resolve em um fluxo determinístico de recuperação e geração, sem necessidade de coordenação multiagente.
