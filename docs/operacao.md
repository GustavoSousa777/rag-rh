# Operação da demonstração RAG-RH

## Configuração pública e setup

1. Confirme plano e cotas gratuitas no AI Studio. Configure a chave do modelo e o limite de embeddings e conserve `.env` fora do Git e do contexto Docker.
2. Configure `DOMAIN`, `APP_IMAGE` por digest e `SESSION_SECRET` aleatório com pelo menos 32 caracteres. Use uma senha de banco forte e mantenha `DATABASE_URL_DOCKER` consistente com o banco. Restrinja a rede interna e exponha somente o Caddy.
3. Use a mesma revisão para rodar a ingestão de ferramentas. O container de runtime não inclui o manual nem o npm.
4. Aguarde `/api/ready` com HTTP 200 e verifique streaming e cancelamento. Para testar indisponibilidade, interrompa somente dependências de um ambiente descartável.

```bash
docker compose run --rm app-tools
docker compose up -d --wait
curl -fsS "https://$DOMAIN/api/ready"
```

O nome da imagem publicada é `ghcr.io/gustavosousa777/rag-rh` e o workflow publica uma tag por SHA. O deploy usa o digest resultante em `.env.deploy`. Configure os ambientes GitHub `release` e `production` com revisores, quando disponíveis, e habilite `ENABLE_RELEASE` e `ENABLE_DEPLOY` explicitamente. Secrets do ambiente `production` incluem `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS` e `DEPLOY_PATH`. Valide a chave pública do host SSH por canal confiável. O host de deploy precisa do Compose e acesso prévio para obter a imagem do GHCR.

O CI usa runners Ubuntu padrão no repositório público. Para persistir relatórios como artifacts, defina a variável de repositório `CI_UPLOAD_ARTIFACTS=true` após confirmar a franquia de armazenamento do plano. As verificações continuam ativas e registram resultados nos logs quando o upload fica desabilitado. [Faturamento do GitHub Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions).

Em caso de falha da readiness após atualização, o workflow restaura a configuração de imagem anterior quando disponível. Para rollback manual, use o digest previamente validado, verifique a compatibilidade da versão ativa no banco e execute `docker compose --env-file .env --env-file .env.deploy up -d --wait`. Na primeira publicação não há imagem anterior para restaurar.

## Backup e restauração

Antes de atualizar schema ou modelos, gere um backup e valide a restauração em um banco descartável. Comandos abaixo destinam-se a Bash. O dump inclui metadados de versões, chunks e vetores.

```bash
docker compose exec -T db pg_dump -U postgres -Fc postgres > rag-rh.dump
docker compose exec -T db pg_restore -l < rag-rh.dump
docker compose exec -T db createdb -U postgres rag_restore_test
docker compose exec -T db pg_restore -U postgres -d rag_restore_test --exit-on-error < rag-rh.dump
```

O papel que cria o banco de teste precisa de permissão para instalar a extensão incluída no dump. Use uma instância separada para testar a aplicação sobre o backup. Se houver versões anteriores ao versionamento, a migração as mantém no banco. Reingira o PDF com o modelo confirmado para disponibilizar a nova versão ativa. Guarde backups em lugar protegido.

## Avaliação real

Configure o ambiente GitHub `eval-free` com o secret `GOOGLE_GENERATIVE_AI_API_KEY` e as variáveis `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL`, `EVAL_MAX_CALLS` e `INGEST_MAX_EMBEDDINGS`. Para o modo completo, `EVAL_JUDGE_MODEL` pode identificar um avaliador independente cuja cota também foi confirmada. Execute manualmente na main revisada, marque a confirmação de cota e mantenha o tamanho da amostra pequeno.

A ingestão e a avaliação têm limites separados. O relatório aponta quando a avaliação não começou ou foi interrompida. O fluxo real pode voltar a executar a ingestão em um banco vazio em cada execução. Revise manualmente fidelidade, citações e recusas em uma amostra antes de interpretar o juiz. Limites de similaridade começam como hipóteses e podem ser calibrados usando apenas o conjunto de calibração.

## Testes locais de carga

Use a fixture isolada e o binário k6 open source. A fixture injeta a implementação de modelo determinístico e ouve apenas em loopback. O runtime Docker da aplicação não inclui a fixture.

```bash
npx --no-install tsx --conditions=react-server tests/carga/servidor.ts
```

Em outro terminal, teste a leitura incremental e a recuperação após cancelamento e execute o perfil de carga escolhido.

```bash
node tests/carga/stream.mjs
k6 run -e RAG_VUS=1 tests/carga/chat.k6.js
k6 run -e RAG_VUS=5 tests/carga/chat.k6.js
k6 run -e RAG_VUS=10 tests/carga/chat.k6.js
k6 run -e RAG_VUS=20 tests/carga/chat.k6.js
```

Use `RAG_VUS=50` se houver recursos. Execute com `-e RAG_PRESERVAR_SESSAO=true` para reutilizar o cookie por VU e exercitar o limite por sessão. Reinicie a fixture entre campanhas de carga para limpar as janelas. Configure `RAG_TEST_DELAY_MS` para duração das pausas do modelo e `RAG_TEST_REDIS_URL` para usar o Valkey local. O k6 mede a resposta HTTP completa. O script Node mede o primeiro evento de texto e o encerramento do SSE separadamente. Para observar CPU e memória sob carga, combine com métricas do processo e `docker stats` dos serviços. Os números dessa fixture não estimam latência de Gemini nem capacidade produtiva.
