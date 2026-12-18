# Fase 1 · RLS em HTTP com JWT normal

O teste `node scripts/ai-phase1-rls-http.mjs` usa **GoTrue Auth e PostgREST reais** para testar o isolamento, tanto na API de tabelas como nas RPCs. Os quatro JWTs vêm de signup e login locais. Há dois donos de empresas homónimas, um gerente e um caixa. O estabelecimento A usa o identificador permitido apenas na base descartável. O segundo está inscrito para provar que a inscrição sozinha não autoriza o acesso. O script recusa URLs externas, redirecionamentos e uma base que já contenha utilizadores/perfis. **Não executar em produção.** O psql é usado só para instalar e limpar dados sintéticos. Nunca se envia `service_role` nos pedidos.

## Em Supabase local descartável

1. Usa uma cópia local separada, sem seed e sem ligação a produção. Ativa autoconfirmação de e-mail local em `[auth.email]`, corre as migrações nessa instalação e assegura as portas locais 54321/54322.
2. Define `AI_RLS_ISOLATED=yes`, `AI_RLS_API_URL=http://127.0.0.1:54321`, `AI_RLS_DB_URL` para o Postgres local e `AI_RLS_ANON_KEY` para o JWT anónimo local (não a chave de serviço).
3. Corre `node scripts/ai-phase1-rls-http.mjs`.

## Sem Docker: variante que foi executada

Ambiente local separado: PostgreSQL 19 beta via distribuição binária embedded-postgres, GoTrue v2.199.0 e PostgREST v16.8. No Postgres de teste, criámos as roles `anon`, `authenticated`, `authenticator` (que pode fazer SET ROLE para as duas), `postgres` (referenciada pelas migrações do GoTrue) e `supabase_auth_admin` (schema `auth`, search_path `auth,public,extensions`). A role placeholder `service_role` existe apenas porque as migrações revogam os seus privilégios. Não tem login nem é usada no teste.

- Inicia GoTrue escutando `127.0.0.1:9999`, com uma chave JWT aleatória **só local**, schema `auth`, migrações do release, autoconfirmação de e-mail e URL externa local `http://127.0.0.1:54321/auth/v1`. Depois de `/health` responder, corre `python3 tests/ai-rls/bootstrap.py "$PWD" | psql "$AI_RLS_DB_URL" -v ON_ERROR_STOP=1` **na base descartável**.
- Inicia PostgREST em `127.0.0.1:3009` com a role `authenticator`, schema `public`, role anónima `anon` e a mesma chave JWT local. Inicia `python3 tests/ai-rls/loopback-gateway.py`; apenas encaminha `/auth/v1` e `/rest/v1` para os dois servidores reais no loopback. Gera o JWT anónimo local HS256 com essa chave, claim `role:anon`, e usa-o no passo anterior.
- O bootstrap traz as migrações do stock, os grants das RPCs em causa, a política real do catálogo e o fluxo real de rascunhos. Perfis/saldos são fictícios; é um **recorte do esquema**, não a aplicação integral. O relatório base de vendas é um stub vazio só neste recorte; a estimativa automática foi verificada separadamente na fixture PGlite com sete unidades vendidas. Nenhuma reivindicação de RLS integral de produção.

## Asserções executadas

Isolamento da tabela de produtos e listas por REST; isolamento entre dois donos mesmo com um ID válido do outro lote; conta de caixa e anónimo sem acesso à gestão do piloto; prévia não altera stock; repetir confirmação não duplica; uma segunda linha desatualizada reverte a primeira; comprovativos filtrados; rascunho pode ser apagado pelo dono sem mexer no stock; orçamento mensal com aviso/recusa e travão do dono; metering legado inacessível ao JWT normal. A instalação descartável deve ser eliminada por inteiro após a execução.


## Segundo teste: esquema completo (endurecimento)

Executado num namespace Linux só com loopback. Usámos os pacotes nativos oficiais
Supabase/PostgreSQL 17.12, GoTrue 2.199.0, Storage 1.111.0 e PostgREST 16.8.
Não foram obtidas cópias de dados de produção. O ficheiro `full-native-replay.sh`
arranca a base oficial por TCP local, prepara Storage, aplica em ordem as
migrações da aplicação e chama o teste HTTP em modo `FULL_SCHEMA`. Dá a
`AI_RLS_NATIVE_LAB` uma pasta descartável com `home/.supabase/cache/stack`
preparada pelo CLI oficial (artefactos nativos, nunca configurações da tua conta)
e `auth-release/` com o binário e as migrações GoTrue v2.199.0 do release oficial.
Exporta `AI_RLS_REPO` para a cópia da aplicação e executa:

```bash
unshare -Un --map-current-user --keep-caps env AI_RLS_OFFLINE_NAMESPACE=yes   bash "$AI_RLS_REPO/tests/ai-rls/full-native-replay.sh"
```

Foram aplicados 281 ficheiros de 282 e passou o HTTP real sobre o esquema integral.
O ficheiro restante era uma limpeza histórica **só de dados**, condicionada à
presença de 34 pedidos e contas fictícias antigas que a base vazia não tinha;
nenhuma alteração de esquema foi omitida. Como pré-requisitos apenas locais,
reproduzimos a remoção histórica de quatro perfis fictícios e oito avaliações, e
criámos seis mensagens fictícias para satisfazer a contagem histórica antes da
migração que elimina essa tabela. Nenhum SQL histórico foi alterado.
O replay limpo, sem esses pré-requisitos, não é possível com o histórico atual.

No teste endurecido, um dono com JWT normal também tentou criar diretamente um
nome igual depois de retirar acentos/espaços: recebeu 409/23505 no seu restaurante;
o mesmo nome no outro restaurante foi aceite. UPDATE, DELETE e TRUNCATE foram
recusados pelo gatilho de auditoria em testes locais da base.
Depois de cada execução, descarta a **instalação isolada** por inteiro, nunca
tentes apagar as linhas de auditoria para voltar a usar a mesma base.

Na G1.1 o recorte inclui as RPCs de IA e o histórico. A simulação de cron guarda os comandos da migração para execução manual no teste. O proxy também encaminha PATCH para exercitar a edição de um preço fictício com RLS. A política da tabela de menu deste recorte é uma fixture mínima.
