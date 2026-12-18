# RAG-RH

Assistente de RH em português que responde perguntas sobre o **manual fictício** da G.Sousa Consultoria em IA. A interface exibe fontes por seção e página e permite interromper uma resposta. O projeto foi desenvolvido para demonstração e portfólio profissional. A operação privada com documentos de colaboradores exigiria autenticação, autorização sobre os documentos e revisão das condições de tratamento de dados.

![Interface da demonstração](docs/visual.png)

## Arquitetura

```mermaid
flowchart LR
    B["Navegador · useChat"] -->|POST JSON / SSE| C["Caddy"]
    C --> A["Next.js · API de chat"]
    A --> R["Valkey ou controle em memória"]
    A -->|planejamento e tool calling| G["Gemini · Vercel AI SDK"]
    A --> T["buscarPolitica"]
    T -->|embedding de consulta| G
    T -->|cosseno e versão ativa| P["PostgreSQL · pgvector"]
    A -.->|OTLP opcional| L["Langfuse"]
```

```mermaid
flowchart LR
    P["PDF fictício"] --> E["Extração por página"]
    E --> S["Chunks por seção com hash"]
    S --> K["Reutilizar embeddings compatíveis"]
    K --> V["Validar e gravar nova versão"]
    V --> A["Ativar em uma transação"]
```

Next.js mantém frontend e APIs REST no mesmo projeto TypeScript. O AI SDK 7 integra tool calling e preserva o protocolo SSE utilizado por `useChat`. Cada consulta primeiro passa por admissão, validação e um planejamento que força a ferramenta de leitura. Sem evidência recuperada, uma resposta predefinida encaminha ao RH. Cumprimentos e agradecimentos simples têm resposta local. Em uma resposta fundamentada, a geração recebe os trechos e o navegador recebe somente metadados das referências reconhecidas pelo servidor.

| Caminho | Responsabilidade |
| --- | --- |
| `src/app/api` | Transporte HTTP e endpoints de saúde |
| `src/lib/security` | Identidade, validação, rate limiting, orçamento e concorrência |
| `src/lib/ai` | Modelos, tool calling, composição e streaming |
| `src/lib/rag` e `src/lib/db` | PDF, ingestão, versões, embeddings, pgvector e pool |
| `src/components/chat` | Interface React, SSE, Markdown e fontes |
| `eval` e `tests` | Avaliação, Vitest, Playwright e k6 |
| `.github/workflows` | Qualidade, segurança, avaliação manual e release |

## Execução local

Use Node.js 22 ou superior e Docker Compose. O CI e a imagem usam Node.js 24.

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run eval:deterministico
npx --no-install playwright install chromium
npm run test:e2e
```

Os comandos acima funcionam sem uma conta de IA. Para a integração com banco e cache, copie `.env.example` para `.env`, inicie os serviços abaixo e exporte `DATABASE_URL` e `REDIS_URL` para o processo de teste. Use um banco local descartável. Caso as portas padrão estejam ocupadas, ajuste `POSTGRES_PORT`, `REDIS_PORT` e as URLs.

```bash
docker compose -f docker-compose.dev.yml up -d --wait
npm run test:integration
```

Para a demonstração com Gemini, confirme os modelos e as cotas da sua conta gratuita, configure a chave, `GEMINI_FREE_TIER_CONFIRMED=true` e um limite aprovado em `INGEST_MAX_EMBEDDINGS`. Use apenas o manual fictício e perguntas sem dados pessoais. [Preços do Gemini](https://ai.google.dev/gemini-api/docs/pricing) · [Cotas por projeto](https://ai.google.dev/gemini-api/docs/rate-limits).

```bash
npm run db:migrate
npm run ingest
npm run dev
```

Abra `http://localhost:3000`. A CLI preserva variáveis já exportadas e carrega, em ordem, `.env.<ambiente>.local`, `.env.local`, `.env.<ambiente>` e `.env`. Em testes, `.env.local` é dispensado.

### Contrato HTTP

| Endpoint ou status | Comportamento |
| --- | --- |
| `GET /api/health` | Liveness do processo |
| `GET /api/ready` | PostgreSQL, pgvector, versão documental compatível e cache quando configurado. Usa timeout curto |
| `POST /api/chat` | JSON com mensagens do AI SDK e resposta SSE no formato UI Message Stream |
| 400, 413, 415 | Mensagens inválidas, mais de 64 KiB ou formato diferente de JSON |
| 403 | Origem de navegador rejeitada |
| 429 | Limite por janela ou capacidade individual. Inclui `Retry-After` |
| 503 | Saturação global, limite de consumo, timeout antes do stream, configuração ou dependência indisponível |
| 401 e 500 | 401 reservado para um futuro modo privado. Falhas inesperadas do framework podem retornar 500 |

O JSON de erro do chat contém `error.code`, `error.message` e `error.requestId`. O request ID também aparece no cabeçalho `X-Request-ID`. Depois de iniciado o SSE, erros usam o protocolo do AI SDK e a interface oferece nova tentativa.

## Segurança e capacidade

A API ignora encaminhamentos fornecidos pelo cliente e, no modo público, recebe o IP do cabeçalho sobrescrito pelo Caddy. O app está em redes internas do Compose, sem porta publicada. Um cookie assinado identifica a sessão, com validade de um dia. IPv6 é agrupado por /64 e IPs são pseudonimizados com HMAC. O navegador envia o histórico recente, e apenas perguntas anteriores do usuário entram no contexto.

O controle por janelas atende identidade, IP e volume global. O semáforo limita quantas gerações ficam abertas, com liberação em sucesso, erro e cancelamento e prazo de expiração em caso de falha do processo. Valkey, compatível com Redis, compartilha operações atômicas entre réplicas. A instância pública falha com 503 quando o cache deixa de responder. No desenvolvimento, a implementação em memória limita o número de chaves.

| Variáveis centrais | Padrão ou finalidade |
| --- | --- |
| `DATABASE_URL`, `DATABASE_URL_DOCKER`, `DB_POOL_MAX` | URLs do banco e pool de cinco conexões por processo |
| `REDIS_URL`, `APP_PUBLIC`, `TRUST_CADDY`, `APP_ORIGIN`, `SESSION_SECRET` | Admissão, fronteira proxy e assinatura da sessão |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_HOUR`, `RATE_LIMIT_IP`, `RATE_LIMIT_GLOBAL` | Hipóteses iniciais de 15 por minuto, 100 por hora, 45 por IP por minuto e 90 globais por minuto |
| `CHAT_CONCURRENCY_IDENTITY`, `CHAT_CONCURRENCY_GLOBAL`, `CHAT_TIMEOUT_MS` | Duas gerações por identidade, dez globais e 45 segundos |
| `AI_DAILY_CALLS`, `AI_DAILY_TOKEN_RESERVATION` | Tetos compartilhados de chamadas e unidades conservadoras de reserva em uma janela de 24 horas |
| `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL`, `EMBEDDING_DIMENSIONS` | Identificam modelos e compatibilidade do vetor |
| `RETRIEVAL_TOP_K`, `RETRIEVAL_MIN_SIMILARITY` | Até cinco chunks e similaridade inicial de 0,35, a validar no dataset |
| `LANGFUSE_*` | Exportação opcional, amostragem e credenciais somente no servidor |

Os limites de requisição e de concorrência precisam ser ajustados à infraestrutura e às cotas. A reserva de consumo usa unidades conservadoras por tentativa, continua debitada se o consumo final for desconhecido e protege apenas esta aplicação. O painel do provedor permanece a referência para quotas e faturamento. Para operação local gratuita, mantenha o projeto do Gemini sem faturamento habilitado.

## Avaliação e observabilidade

`npm run eval:deterministico` verifica o cálculo de métricas sobre fixtures e grava `eval/results/deterministico.json`. O runner real exige autorização explícita, limite de chamadas, banco ingerido e confirmação de cota. Compara busca direta com ferramenta no modo de geração e mantém Hit@5 mínimo de 85% como meta. O dataset original de 35 casos é o conjunto de avaliação. O arquivo de calibração tem 25 casos adicionais. Alguns casos de calibração são paráfrases das mesmas políticas, portanto os conjuntos não fornecem uma estimativa independente de generalização.

```bash
npm run eval -- --mode retrieval --limit 5 --split avaliacao
npm run eval -- --mode full --strategy tool --limit 5
```

A avaliação real reporta resultados por chunk e por seção dentro do Top-K e pode usar um juiz com saída estruturada. Limiares e resultados da geração real dependem de medição. O código registra latência, TTFT, uso de tokens, resultado e versão documental. A integração opcional exporta spans OpenTelemetry com atributos construídos no servidor. Textos, credenciais, trechos e IPs brutos ficam fora da exportação. [OpenTelemetry no Langfuse](https://langfuse.com/integrations/frameworks/vercel-ai-sdk) · [Protocolo SSE do AI SDK](https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol).

## Docker, CI e deploy

O CI executa qualidade, integração real com pgvector e Valkey, Playwright, auditoria npm, Gitleaks, Docker e Trivy. O workflow de avaliação externa é manual, com configuração no ambiente `eval-free`. Publicação e deploy ficam em `release.yml` e exigem opt-in explícito. O runtime Docker usa apenas o binário do Node e a saída standalone do Next.js, com usuário sem privilégios.

Para executar a imagem localmente, use `docker build --pull -t rag-rh:local .`. Para operação pública, configure o Compose com domínio HTTPS, chave confirmada no plano gratuito e imagem GHCR por digest. Consulte o runbook para configuração, rollback, backup e restauração. A versão de demonstração tem custo de desenvolvimento de R$ 0,00 em serviços contratados na execução desta entrega.

- [Operação, backups, testes e deploy](docs/operacao.md)
- [Decisões arquiteturais](docs/decisoes.md)
- [Evidências e checklist da entrega](docs/relatorio-hardening.md)

O repositório não contém arquivo de licença. A disponibilização deste código não concede uma licença nova.
