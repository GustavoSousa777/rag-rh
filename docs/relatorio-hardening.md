# Relatório de produção da demonstração RAG-RH

A revisão começou em `25c13f7b7c6f5f848d7cf4018c4b1e03aed80a3c`, com a árvore local limpa e a mesma revisão na main remota. A branch de trabalho é `feat/production-hardening`.

## Diagnóstico e correções

| Evidência | Causa | Correção |
| --- | --- | --- |
| Trivy bloqueava a imagem no run 42021560396 | Seis alertas HIGH em `brace-expansion` e `undici` no npm empacotado na imagem Node. A aplicação não precisava do npm no runtime | Runtime Alpine com apenas o Node, bibliotecas de execução e standalone Next.js. Mantidos usuário não root e bloqueio de HIGH/CRITICAL corrigíveis |
| Auditoria de produção no run 47128460405 | `@ai-sdk/react` inclui `@ai-sdk/mcp`, que permitia a resolução de `cross-spawn@7.0.6`. ESLint também dependia dele | Lockfile resolve `cross-spawn@7.1.2` dentro da faixa compatível. Também foram atualizadas dependências afetadas por alertas de desenvolvimento |
| Avaliação scheduled no run 49475077330 | O job chegava à ingestão sem chave válida do Gemini, interrompendo antes de obter métricas | Avaliação real passou a ser manual, com preflight, cotas confirmadas, limite de chamadas e status de relatório explícito |
| CI e publicação acoplados | O workflow de qualidade concedia produção de packages a um job de CI e iniciava deploy em push na main | Separação dos workflows, permissões reduzidas, actions fixadas por SHA, retenção de artifacts e publicação/deploy com opt-in e ambientes separados |
| IP deduzido de cabeçalhos arbitrários e `Map` sem teto efetivo | O backend não autenticava a fronteira do proxy e as instâncias não compartilhavam admissão | Caddy sobrescreve IP, sessão assinada, janelas HMAC, limites globais, memória limitada e Valkey atômico |
| Consumo durante desconexão e saturação | Timeout, lease e cancelamento ausentes, com Caddy em `flush_interval -1` e quatro etapas de modelo | Sinal de abort propagado, timeout global, lease em todos os caminhos, backpressure e retry limitado antes de transmitir |
| Dados não confiáveis no contexto | JSON era carregado integralmente. Respostas anteriores vindas do navegador eram tratadas como mensagens do assistente | Limites de bytes e schema, isolamento do histórico a perguntas e descarte de resultados de ferramentas fornecidos pelo cliente |
| Retrieval e citações inconsistentes | Avaliação buscava dez chunks, interface procurava números livres no texto e tool outputs incluíam trechos completos | Mesmo Top-K da aplicação, métricas por chunk e seção, referências explícitas e metadados validados pelo servidor |
| Disponibilidade e ingestão sem controle de versão | Liveness era usado como readiness e `TRUNCATE` substituía o índice documental | Readiness com dependências, migrations aditivas, versões documentais, reutilização por hash e ativação transacional |

A auditoria inicial reproduziu oito alertas. Um era crítico em `cross-spawn`. Os sete moderados envolviam `minimatch` e sua cadeia de `typescript-eslint`. A inspeção dos logs do Actions incluiu a execução mais recente disponível, o agendamento de 15/12/2026. [Scanner de imagem](https://github.com/GustavoSousa777/rag-rh/actions/runs/42021560396) · [Auditoria bloqueante](https://github.com/GustavoSousa777/rag-rh/actions/runs/47128460405) · [Avaliação interrompida](https://github.com/GustavoSousa777/rag-rh/actions/runs/49475077330) · [Advisory cross-spawn](https://github.com/advisories/GHSA-ghv9-86vm-4v8m).

## Implementação e decisões

- A API usa o AI SDK 7 para dois estágios limitados. O primeiro reescreve a consulta com a ferramenta de leitura. O segundo transmite uma resposta fundamentada. Uma consulta sem trechos admite recusa predefinida. Cumprimentos reconhecidos ficam locais.
- O Valkey permite rate limiting, semáforo com TTL e reservas de consumo entre réplicas. Cada tentativa externa é contabilizada antes de começar. Cancelamentos preservam a reserva para evitar recuperar um saldo cujo consumo é desconhecido.
- A versão documental é ativada após gravação dos embeddings compatíveis. A busca exata ordena por distância e identificador estável.
- O aplicativo registra as medidas em logs e, quando configurado, exporta spans OTLP com atributos explícitos. Não é necessário contratar ou autohospedar Langfuse para usar a demonstração. A avaliação real permanece manual.
- O escopo funcional continua sendo o manual fictício. Autenticação privada, busca híbrida, cache de consultas, MCP e webhooks dependem de requisitos ou medições futuros. [ADRs](decisoes.md).

## Evidências e aceite

| Validação | Estado | Evidência |
| --- | --- | --- |
| Instalação reproduzível e dependências bloqueantes | APROVADA | npm ci no Linux Alpine com Node 24 e instalação limpa no Windows com Node 22. Auditorias npm de produção e completa com zero alertas |
| Vitest unitário | APROVADA | 40 testes em 6 arquivos, incluindo API SSE, timeout, cancelamento, orçamento, chunking e citações |
| ESLint, TypeScript e build nativo no Windows | APROVADA | Verificações locais concluídas. O `npm run build` também foi executado dentro do Docker |
| Gitleaks | APROVADA | Histórico local e alterações até `6ab04fe` escaneados sem vazamentos detectados |
| Build Docker e smoke | APROVADA | Imagem de aproximadamente 76 MB, usuário app, Node 24.24.0 e sem npm. Liveness 200 e readiness 503 sem dependências, confirmadas novamente após o patch do Alpine |
| Trivy da primeira imagem reconstruída | REPROVADA | Sete ocorrências HIGH corrigíveis, referentes a três CVEs do BusyBox e do OpenSSL do Alpine. As ocorrências do npm empacotado deixaram de aparecer |
| Trivy após atualização de pacotes Alpine | APROVADA | Trivy 0.77.0, zero HIGH e CRITICAL corrigíveis na imagem `23b7a7849b97`. O inventário com todas as severidades também retornou zero ocorrências detectadas |
| Caddy | APROVADA | Configuração validada. SSE com TTFT de 282 ms e duração de 392 ms em uma amostra local com cancelamento e retomada |
| Integração | APROVADA | Seis testes em PostgreSQL, pgvector, Valkey e coletor OTLP local. Inclui transações, concorrência, readiness, indisponibilidade do cache e exportação OTLP v4 com atributos pseudonimizados |
| Playwright | APROVADA | Três testes em Chromium com os contratos SSE e HTTP simulados sobre a imagem local. Cobrem envio, fontes, acompanhamento, regeneração, 429, desconexão, cancelamento e viewport móvel |
| Métricas de avaliação determinística | APROVADA | Quatro fixtures testaram Top-K, múltiplas fontes e caso sem fonte. Hit@5 de 2/3 no exemplo sintético esperado |
| Carga com IA simulada | APROVADA | Perfis de 1, 5, 10, 20 e 50 VUs, todos com zero requisições inesperadas nos thresholds adotados |
| Sintaxe dos workflows | APROVADA | Actionlint 1.7.12 verificou os três workflows |
| Qualidade de retrieval com Gemini | BLOQUEADA | Sem confirmação de cota e autorização para consumo real |
| Fidelidade, julgamento e qualidade da geração real | BLOQUEADA | Sem autorização e configuração de Gemini para avaliação real |
| Exportação Langfuse em conta externa | PENDENTE | Sem credenciais disponibilizadas |
| CI remoto e PR | BLOQUEADA | A revisão automática impediu o push sem autorização explícita para publicar o código no repositório público. Workflows validados com actionlint e descrição do PR preparada localmente |
| Deploy em produção | PENDENTE | Pipeline preparado e dependente de ambiente autorizado, configuração e revisão |
| Autenticação corporativa | NÃO APLICÁVEL | A versão é uma demonstração pública de um manual fictício |
| Restrições financeiras | APROVADA | R$ 0,00 em serviços contratados e consumo pago. Execução de IA determinística local |

## Carga local com IA simulada

k6 1.8.0 no Windows, Intel Core i7-1165G7 com oito CPUs lógicas. A fixture em Node 22 usou controles em memória, sem rede externa e com duas pausas de 80 ms por geração. O pool PostgreSQL não participa desse ensaio. Cada perfil teve 15 s de rampa e patamar planejados, mais setup e recuperação. Limites deste ensaio de 10 gerações globais, duas por sessão, e 5.000 requisições por IP e global por minuto. Houve outras validações locais em paralelo. A latência HTTP inclui respostas de admissão e não descreve somente os streams aceitos.

| VUs | HTTP 200 | HTTP 429 | HTTP 503 esperado | Iterações/s | p50 HTTP | p95 HTTP | p99 HTTP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 38 | 0 | 0 | 2,22 | 228 ms | 412 ms | 461 ms |
| 5 | 46 | 0 | 0 | 2,77 | 919 ms | 2.230 ms | 2.260 ms |
| 10 | 241 | 0 | 0 | 13,89 | 245 ms | 381 ms | 426 ms |
| 20 | 350 | 0 | 146 | 28,79 | 242 ms | 472 ms | 632 ms |
| 50 | 69 | 0 | 208 | 14,65 | 1.470 ms | 4.010 ms | 5.090 ms |

Os perfis validaram recuperação após a carga. O perfil adicional com cinco VUs e cookie persistente produziu 75 respostas 200, 99 respostas 429 com Retry-After e zero erros inesperados. Medições de SSE separadas confirmaram primeiro evento de texto, stream completo e retomada após cancelamento. A amostra direta demorou 1.114 ms até o primeiro evento e 1.293 ms até o encerramento. A execução via Caddy foi uma amostra posterior, com processo já aquecido. Não foram coletadas séries de CPU, memória ou pool durante o ensaio.

## Operação e limitações

A validação local cobriu limitação por identidade e global, proxy, payload, histórico sem autoridade factual, timeout e cancelamento, streaming, readiness positiva e negativa, ingestão concorrente, versões e citações. O limite de similaridade de 0,35, os limites de carga e a reserva de tokens são parâmetros de partida. A janela de consumo é local à aplicação e não corresponde necessariamente ao horário de reset do provedor. O resultado de fixtures não mede qualidade de Gemini. O juiz estruturado acompanha fidelidade, correção, relevância, completude e recusas, sem substituir revisão humana. As referências verificam a presença de chunks recuperados. Elas não comprovam semanticamente cada afirmação já transmitida.

A aplicação requer `DATABASE_URL` e `GOOGLE_GENERATIVE_AI_API_KEY` para geração real. Em produção via Compose são necessários `DATABASE_URL_DOCKER`, `POSTGRES_PASSWORD`, `SESSION_SECRET`, `DOMAIN` e `APP_IMAGE`. Langfuse usa `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY` e `LANGFUSE_SECRET_KEY` quando configurado. Os secrets do SSH são restritos ao job de deploy. Os procedimentos de execução, testes, restauração e publicação estão no runbook. [Operação e deploy](operacao.md).

## Dependências e inventário

Adições diretas de runtime incluem `ioredis`, `@opentelemetry/api`, `@opentelemetry/sdk-trace` e `@opentelemetry/exporter-trace-otlp-http`. A dependência de desenvolvimento adicionada é `@playwright/test`. Nenhuma dependência direta de funcionalidade foi removida. O Next.js e seu preset ESLint receberam patch compatível.

O primeiro commit, `8d96e6b`, implementa o hardening, a ingestão versionada, as suítes determinísticas e os workflows. O commit `185947c` ajusta o contrato OTLP v4, as verificações de navegador e a inicialização do smoke test. O commit `6ab04fe` corrige os pacotes Alpine e torna o upload de artifacts opt-in para respeitar a franquia. Consulte a lista exata de arquivos criados e modificados com `git diff --name-status 25c13f7...HEAD` e o histórico com `git log --oneline 25c13f7..HEAD`. A release `v1.0.0` depende da validação dos critérios essenciais.
