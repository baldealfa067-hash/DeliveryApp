# iTudoo AI — Progresso

Verificação e desenvolvimento local em 7 de dezembro de 2026. O objetivo é um assistente comercial de leitura, com cálculos determinísticos em PostgreSQL e apresentação baseada nos registos de cada restaurante.

## Código e produção

| Componente | Estado |
| --- | --- |
| Vendas e despesas | Publicados no GitHub e presentes no catálogo do Supabase de produção. Funções `itudoo_ai_sales_summary` e `itudoo_ai_expenses_summary`. |
| Stock | Migração original `20261207145908_itudoo_ai_stock_summary.sql` recuperada no commit `316f384`. Aplicada em produção com autorização. Confirmados a função, o bloqueio anónimo e a entrada `itudoo_ai_stock_summary` na versão `20261207201600` atribuída pelo Supabase. O ficheiro no Git mantém a versão `20261207145908`; reconciliar os identificadores antes de executar um `db push` geral. |
| Motores comerciais | Implementados localmente em `20261207200455_itudoo_ai_commercial_reports.sql`. Incluem `itudoo_ai_supplier_summary`, `itudoo_ai_customer_debt_summary`, `itudoo_ai_employee_summary`, `itudoo_ai_cash_summary`, `itudoo_ai_profit_summary` , `itudoo_ai_sales_breakdown` por dia e hora e `itudoo_ai_business_report`. |
| Painel proprietário | Aba **iTudoo AI** local, com perguntas rápidas, datas do dia comercial, perguntas com períodos naturais e seguimento de assunto, cartões de resultados, comparação com vendas anteriores, gráfico diário e histórico da sessão. Usa funções de leitura. |
| Administração | Migração `20261207200908_itudoo_ai_provider_controls.sql` e configuração por restaurante em Administração → Configurações. Ligação externa desativada por padrão e reserva diária atómica para o backend. Nenhum adaptador efetua chamadas externas. |
| Fornecedor de IA | Contrato de análise local, com limite de resposta, timeout, projeção que aceita apenas métricas numéricas e fallback determinístico. Validado com um narrador sintético. |
| WhatsApp | Verificação local de assinatura HMAC sobre os bytes originais, filtro pelo número empresarial configurado e deduplicação dentro do pedido. Associação por código temporário e confirmação no painel implementadas localmente em `20261207201645_itudoo_ai_whatsapp_pairing.sql`. Idempotência persistente para a associação, revogação e ecrã do proprietário disponíveis localmente. O webhook ativo, a consulta conversacional por WhatsApp, a idempotência da entrega de respostas e o envio de mensagens continuam pendentes. |

A cópia de trabalho `/workspace/work/itudoo-ai` partiu do commit `316f384`, numa branch local. A cópia original `/workspace/work/DeliveryApp` conservou todos os ficheiros e alterações locais. A migração original de stock foi a única mudança aplicada em produção nesta etapa. Nenhum commit novo foi enviado e nenhum serviço externo foi ativado. Custo adicional conhecido com serviços de IA: 0 CFA.

## Verificações

- **Passo 47 concluído em PGlite** com a função original, cinco cenários sintéticos independentes e sem dados de produção. Inventário interno 10 × 500 = 5 000 CFA. Stock de menu 8 prevaleceu sobre o interno 20 e foi avaliado em 8 000 CFA. Esgotado com custo conhecido deu 0 CFA. Sem controlo ficou desconhecido. Sem custo manteve a quantidade e devolveu valorização desconhecida. Acesso anónimo e entre restaurantes bloqueados nos testes.
- **Motores comerciais:** teste sintético executa as três migrações originais e a nova migração de relatórios. Valida datas, saldo inicial fora das compras e vendas a crédito do período, pagamentos, salários pendentes, diferenças de caixa, margem, custo desconhecido e isolamento. Os motores subjacentes de vendas, caixa e financeiro são simulados nesse teste; os seus contratos foram verificados no código original.
- **Controlos do fornecedor:** teste sintético verifica o administrador, o acesso bloqueado ao proprietário, o estado inicial desligado, o bloqueio ao atingir o limite e a suspensão.
- **Web:** compilação e testes focados de interface, tradução, segurança e administração. A verificação global TypeScript do repositório já tem erros em `DeliveryRouteLine.tsx` e `BeautyDashboard.tsx`.
- Para correr os testes SQL, instala PGlite num ambiente de teste isolado e aponta `PGLITE_MODULE` para a instalação, ou disponibiliza o pacote no caminho de módulos. Corre `node scripts/itudoo-ai/stock.test.mjs`, `node scripts/itudoo-ai/report.test.mjs` e `node scripts/itudoo-ai/provider-controls.test.mjs` a partir da raiz.

- **Conversa e associação:** os testes locais cobrem perguntas de seguimento, validação do código pelo backend de confiança, expiração, confirmação do telefone correto, bloqueio de repetição e revogação. O teste SQL adicional corre com `node scripts/itudoo-ai/whatsapp-pairing.test.mjs`.

## Decisões e limitações

- A valorização do stock é um retrato atual, com listas detalhadas limitadas a 100 entradas. O documento original descreve cobertura do inventário, não uma previsão de reposição.
- Compras e recebimentos usam o período escolhido. Dívidas vencidas e saldos em aberto são valores atuais, não reconstruções históricas da data final.
- O resumo de caixa distingue recebimentos e fechos do operador ligado dos pagamentos da empresa. A abertura e a consolidação de todos os operadores não são inferidas.
- As obrigações salariais são as competências registadas no sistema. Vendas atribuídas e pedidos processados são atividade por operador, sem métricas de presença ou produtividade.
- O lucro depende da cobertura de custos do motor financeiro existente. Dados ausentes ficam indisponíveis. Consultas individuais continuam acessíveis mesmo se o relatório consolidado falhar.
- O histórico web é mantido na sessão da vista. A pergunta em texto seleciona um relatório e reconhece períodos como ontem, esta semana e mês passado, sem envio a um fornecedor externo. Guardar conversas e suportar perguntas complexas continuam pendentes.
- Os adaptadores externos devem usar apenas métricas permitidas. A autorização do restaurante deve resultar da identidade da sessão e da função de leitura, antes de qualquer pedido externo. Chaves ficam no servidor. Não se enviam nomes, telefones, identificadores, títulos comerciais ou texto livre de origem comercial.
- A validação inicial do WhatsApp usa o protocolo oficial da Meta. A associação exige prova através de um código de dez minutos enviado pelo número que será ligado e confirmação na sessão do proprietário. Cada número corresponde a um estabelecimento de cada vez. A interface só aparece com o número comercial público definido em `VITE_ITUDOO_AI_WHATSAPP_NUMBER`. A Meta, o webhook e o envio não estão configurados. Antes do piloto, completar a entrega idempotente, limites, retenção, e a rota que lê os relatórios com a identidade verificada.

## Próximos passos

1. Confirmar o número comercial na Meta e montar o piloto num ambiente de testes. Validar o registo da migração de stock e preparar a reconciliação dos identificadores para futuras publicações. Aplicar os novos módulos, controlos e associação em produção apenas com autorização.
2. Completar análise de vendas por produto e categoria, cancelamentos e descontos, e a visão de caixa de todos os operadores, cobertura da folha salarial, relatórios tabulares e gráficos. Validar a primeira versão web com proprietários em ambiente de teste.
3. Ligar um adaptador externo em ambiente de testes usando apenas dados sintéticos. Completar registo de tokens, erros, custos e modelo; validar preços atuais e autorização antes de usar dados comerciais reais.
4. Ligar o webhook oficial num ambiente de testes, validar a associação e revogação com um número de teste, completar respostas idempotentes e preparar o piloto. Preparar alertas e relatórios configuráveis antes de ativar qualquer mensagem automática.

### Piloto Meta

O utilizador confirmou a receção da mensagem de teste da Meta. A função Edge `itudoo-ai-whatsapp` foi preparada localmente para responder ao desafio de verificação da Meta e processar mensagens assinadas de associação. A conversa automática e o envio pelo iTudoo ainda não estão ativos. A publicação do endpoint e a instalação da migração de associação aguardam autorização. A configuração do servidor usa `ITUDOO_WHATSAPP_VERIFY_TOKEN`, `ITUDOO_WHATSAPP_APP_SECRET` e `ITUDOO_WHATSAPP_PHONE_NUMBER_ID`. Os segredos devem ser configurados no servidor, sem os incluir nas capturas ou no Git.

A migração de associação foi aplicada em produção com autorização explícita, e a função Edge de associação foi publicada (versão 1). A consulta de metadados confirmou que a função de associação existe e que a validação reservada ao webhook não pode ser executada pelo papel autenticado. O endpoint devolve HTTP 503 enquanto faltar a configuração dos segredos da Meta. O teste de verificação na Meta e a publicação do painel de associação ainda estão pendentes.

Em 8 de dezembro, a Meta confirmou a receção do evento de teste `messages` v27.0. As migrações dos relatórios e dos controlos foram aplicadas com autorização, e foi confirmada uma consulta de leitura ao relatório e ao estado de associação no contexto do proprietário da AK House. O painel utiliza o número público de teste da Meta por predefinição em produção, com opção de substituição através de `VITE_ITUDOO_AI_WHATSAPP_NUMBER`. A associação com uma mensagem real e as respostas automáticas ainda não foram validadas.

### Respostas pelo WhatsApp

- A associação com um número real foi confirmada no painel da AK House após a inscrição do app na conta de teste da Meta.
- Implementação local de respostas em português usando os relatórios comerciais existentes, o número confirmado e a titularidade atual do restaurante. O contexto do último tema dura 30 minutos e permite perguntas como «E ontem?».
- A função só envia respostas quando `ITUDOO_WHATSAPP_ACCESS_TOKEN` estiver configurado no Supabase. A migração, a publicação da função e a validação com a Meta estão pendentes. A deduplicação reserva o ID antes de enviar. Se o envio falhar após a reserva, a mesma mensagem não é reenviada automaticamente.

- Migração de respostas aplicada no Supabase e função `itudoo-ai-whatsapp` publicada na versão 5. Verificado que os papéis anónimo e autenticado não podem executar a função de relatórios do WhatsApp e que um número sem associação não obtém resposta. A configuração do token de envio e o teste de uma resposta real continuam por confirmar.
- A Meta recusou tentativas de envio com HTTP 400. A versão 7 em produção regista também os códigos numéricos de erro e suberro para diagnosticar a próxima tentativa.
- O diagnóstico confirmou o código Meta 131030. O piloto tem uma diferença entre o número associado recebido no webhook e o formato aceite na lista de destinatários. A correção local admite um único par explicitamente verificado em `ITUDOO_WHATSAPP_TEST_RECIPIENT` (formato `associado:destinatário`, só dígitos), restrito ao número de teste e aplicado apenas depois da autorização comercial. Publicação e teste real pendentes.
- Versão 8 da função publicada com suporte ao par de números do piloto. A configuração de `ITUDOO_WHATSAPP_TEST_RECIPIENT` e a validação de resposta pelo WhatsApp continuam pendentes.
- O proprietário confirmou que recebeu respostas no piloto. Foram preparadas localmente respostas em português, francês e inglês, com saudações, títulos e valores localizados e perguntas de seguimento nos três idiomas. Publicação pendente.
- Integração Groq local no painel e no WhatsApp. A base continua a calcular os totais e só os agregados permitidos são enviados à Groq. As explicações usam a autorização e a quota diária por restaurante. Se a Groq estiver desativada ou falhar, o relatório existente continua disponível. Faltam autorização de publicação, configuração da chave e teste real.
- Migração de quota aplicada, funções publicadas e painel publicado na revisão `07d3b42`. Groq ativada para a AK House com a quota existente de 20 pedidos por dia. A validação de uma explicação real no painel e no WhatsApp continua pendente.
- Pedidos de conselhos e melhorias em português, francês e inglês agora abrem o relatório geral quando não indicam um tema específico. No WhatsApp, uma sugestão de reposição é apresentada quando o relatório indica rupturas e a Groq não devolve uma explicação. Alteração local, publicação pendente.
- A versão 13 do webhook está publicada com reconhecimento de pedidos de sugestões. O suporte no painel segue a mesma lógica de interpretação. A resposta real da Groq a este pedido continua por validar.
