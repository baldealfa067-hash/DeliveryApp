# iTudoo AI — Progresso

Verificação e desenvolvimento local em 7 de dezembro de 2026. O objetivo é um assistente comercial de leitura, com cálculos determinísticos em PostgreSQL e apresentação baseada nos registos de cada restaurante.

## Código e produção

| Componente | Estado |
| --- | --- |
| Vendas e despesas | Publicados no GitHub e presentes no catálogo do Supabase de produção. Funções `itudoo_ai_sales_summary` e `itudoo_ai_expenses_summary`. |
| Stock | Migração original `20261207145908_itudoo_ai_stock_summary.sql` recuperada no commit `316f384`. O catálogo e o histórico de migrações de produção não registam esta instalação. |
| Motores comerciais | Implementados localmente em `20261207200455_itudoo_ai_commercial_reports.sql`. Incluem `itudoo_ai_supplier_summary`, `itudoo_ai_customer_debt_summary`, `itudoo_ai_employee_summary`, `itudoo_ai_cash_summary`, `itudoo_ai_profit_summary` , `itudoo_ai_sales_breakdown` por dia e hora e `itudoo_ai_business_report`. |
| Painel proprietário | Aba **iTudoo AI** local, com perguntas rápidas, datas do dia comercial, pesquisa por termos, cartões de resultados, comparação com vendas anteriores, gráfico diário e histórico da sessão. Usa funções de leitura. |
| Administração | Migração `20261207200908_itudoo_ai_provider_controls.sql` e configuração por restaurante em Administração → Configurações. Ligação externa desativada por padrão e reserva diária atómica para o backend. Nenhum adaptador efetua chamadas externas. |
| Fornecedor de IA | Contrato de análise local, com limite de resposta, timeout, projeção que aceita apenas métricas numéricas e fallback determinístico. Validado com um narrador sintético. |
| WhatsApp | Verificação local de assinatura HMAC sobre os bytes originais, filtro pelo número empresarial configurado e deduplicação dentro do pedido. Associação de proprietário, idempotência persistente, webhook ativo e entrega de mensagens continuam pendentes. |

A cópia de trabalho `/workspace/work/itudoo-ai` partiu do commit `316f384`, numa branch local. A cópia original `/workspace/work/DeliveryApp` conservou todos os ficheiros e alterações locais. Nenhuma migração nova foi aplicada à produção, nenhum commit foi enviado e nenhum serviço foi ativado. Custo adicional conhecido com serviços de IA: 0 CFA.

## Verificações

- **Passo 47 concluído em PGlite** com a função original, cinco cenários sintéticos independentes e sem dados de produção. Inventário interno 10 × 500 = 5 000 CFA. Stock de menu 8 prevaleceu sobre o interno 20 e foi avaliado em 8 000 CFA. Esgotado com custo conhecido deu 0 CFA. Sem controlo ficou desconhecido. Sem custo manteve a quantidade e devolveu valorização desconhecida. Acesso anónimo e entre restaurantes bloqueados nos testes.
- **Motores comerciais:** teste sintético executa as três migrações originais e a nova migração de relatórios. Valida datas, saldo inicial fora das compras e vendas a crédito do período, pagamentos, salários pendentes, diferenças de caixa, margem, custo desconhecido e isolamento. Os motores subjacentes de vendas, caixa e financeiro são simulados nesse teste; os seus contratos foram verificados no código original.
- **Controlos do fornecedor:** teste sintético verifica o administrador, o acesso bloqueado ao proprietário, o estado inicial desligado, o bloqueio ao atingir o limite e a suspensão.
- **Web:** compilação e testes focados de interface, tradução, segurança e administração. A verificação global TypeScript do repositório já tem erros em `DeliveryRouteLine.tsx` e `BeautyDashboard.tsx`.
- Para correr os testes SQL, instala PGlite num ambiente de teste isolado e aponta `PGLITE_MODULE` para a instalação, ou disponibiliza o pacote no caminho de módulos. Corre `node scripts/itudoo-ai/stock.test.mjs`, `node scripts/itudoo-ai/report.test.mjs` e `node scripts/itudoo-ai/provider-controls.test.mjs` a partir da raiz.

## Decisões e limitações

- A valorização do stock é um retrato atual, com listas detalhadas limitadas a 100 entradas. O documento original descreve cobertura do inventário, não uma previsão de reposição.
- Compras e recebimentos usam o período escolhido. Dívidas vencidas e saldos em aberto são valores atuais, não reconstruções históricas da data final.
- O resumo de caixa distingue recebimentos e fechos do operador ligado dos pagamentos da empresa. A abertura e a consolidação de todos os operadores não são inferidas.
- As obrigações salariais são as competências registadas no sistema. Vendas atribuídas e pedidos processados são atividade por operador, sem métricas de presença ou produtividade.
- O lucro depende da cobertura de custos do motor financeiro existente. Dados ausentes ficam indisponíveis. Consultas individuais continuam acessíveis mesmo se o relatório consolidado falhar.
- O histórico web é mantido na sessão da vista. A pergunta em texto seleciona um relatório por termos, sem envio a um fornecedor externo. Guardar conversas e suportar perguntas complexas continuam pendentes.
- Os adaptadores externos devem usar apenas métricas permitidas. A autorização do restaurante deve resultar da identidade da sessão e da função de leitura, antes de qualquer pedido externo. Chaves ficam no servidor. Não se enviam nomes, telefones, identificadores, títulos comerciais ou texto livre de origem comercial.
- A validação inicial do WhatsApp usa o protocolo oficial da Meta. Ainda não foram configurados números, webhooks ou envio. Antes de ligar, confirmar a associação dentro do iTudoo, implementar reserva persistente por ID de mensagem, revogação, consentimento e limite de pedidos e custos. A configuração real requer autorização.

## Próximos passos

1. Com aprovação, aplicar primeiro a migração de stock original e confirmar o registo no histórico. Aplicar os módulos comerciais e controlos depois de verificar as dependências no ambiente de destino.
2. Completar análise de vendas por produto e categoria, cancelamentos e descontos, e a visão de caixa de todos os operadores, cobertura da folha salarial, relatórios tabulares e gráficos. Validar a primeira versão web com proprietários em ambiente de teste.
3. Ligar um adaptador externo em ambiente de testes usando apenas dados sintéticos. Completar registo de tokens, erros, custos e modelo; validar preços atuais e autorização antes de usar dados comerciais reais.
4. Implementar associação e revogação do WhatsApp, receção idempotente, interface de consentimento e piloto. Preparar alertas e relatórios configuráveis antes de ativar qualquer mensagem automática.
