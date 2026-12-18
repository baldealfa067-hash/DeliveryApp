# iTudoo AI · Inventário do painel da Ak House

**Estado na G1.1 · Proposta para aprovação.** Nenhum dos lotes A a E foi ligado. O arquivo regista conversas e atividade das funcionalidades que já existiam. A seleção do estabelecimento usa o identificador da Ak House e o dono autenticado. A coluna de acesso descreve o painel normal. Ter acesso a uma área do painel não concede acesso à IA.

## Como ler

A referência principal é `src/pages/BusinessDashboard.tsx`, em particular as condições de cada aba. D significa dono. P, F e C são permissões de equipa `orders`, `finance` e `commission`. O painel não tem um papel universal de gerente. A combinação das permissões é que conta. As funções da IA aparecem abaixo com o nome completo quando se trata de RPC. Nos relatórios atuais, o período comercial começa às 08h em Bissau. Para salários existe também um mês civil de referência.

## A · Fornecedores, Compras, Despesas e Lista de Feira

| Área e acesso | Fonte e operação normal | IA atual | Lacuna e proposta |
|---|---|---|---|
| Fornecedores · D | `restaurant_suppliers`, `restaurant_purchases`, `restaurant_supplier_payments`. Inserção e edição na tabela. `pay_restaurant_supplier` regista liquidações. | `itudoo_ai_supplier_summary`, `itudoo_ai_supplier_detail`, `itudoo_ai_supplier_payment_choices` e `itudoo_ai_record_supplier_payment`. Confere fornecedor, compra, saldo e forma de pagamento. | Falta identificar e propor a criação do fornecedor na própria revisão da fatura. As linhas das compras documentam o que foi comprado. Não encontrei um catálogo de fornecimento com preço por unidade por fornecedor. Propor ligação explícita e consulta de preços por data. |
| Compras · D | `restaurant_purchases` guarda o fornecedor e as linhas da compra. `record_restaurant_purchase` trata produtos, stock e pagamento. Em compras por peso, o peso pago e a quantidade recebida são distintos. O custo por unidade é o total da linha dividido pelas unidades. | Prévia por texto e imagem, revisão e `itudoo_ai_record_receipt` com referência única, fotografia opcional e suporte para novos produtos. A compra usa a RPC normal. | Não confundir custo unitário de uma entrada com média ponderada de todo o stock. Confirmar o método de valorização que deve alimentar a margem. Falta resolução conjunta e histórico comparável de unidades. |
| Despesas · D | `restaurant_expenses`, inserção pelo painel. `get_restaurant_monthly_outflows` consulta saídas. Separação entre operacional e pessoal. | `itudoo_ai_expenses_summary` e comprovativo por `itudoo_ai_record_receipt`. Valor inteiro, descrição, data e pagamento em dinheiro ou Orange Money. | Rever campos ilegíveis e duplicados. Uma compra em dívida não deve produzir outra saída de dinheiro. Verificar se um custo já foi tratado como consumível antes de propor uma despesa. |
| Lista de Feira · D | `restaurant_market_lists` guarda linhas, fornecedor preferido, validação e referência de compra. `save_restaurant_market_list_cash` e `validate_restaurant_market_list`. | `itudoo_ai_suggest_market_draft`, `itudoo_ai_create_market_draft`, `itudoo_ai_edit_market_draft`. Revisão prévia e proteção contra edição desatualizada. O painel antigo permite ao dono descartar rascunhos. | Preparar a transformação em compra, validar preços e disponibilidade e impedir dupla conversão. Sem eliminação automática. |

**Fluxo proposto da fotografia**

1. «Analisa» apresenta apenas a leitura. «Regista esta compra» abre uma única proposta. Validar esquema, nome e contactos impressos do fornecedor, identificação fiscal, data, forma e estado de pagamento, quantidades, unidades, preços, subtotais, total e confiança por campo. A imagem nunca autoriza ações.
2. Procurar o fornecedor por correspondência exata e depois por alcunha confirmada, quando existir. Mostrar semelhanças para decisão humana. Permitir criar o fornecedor no mesmo formulário. Para cada produto oferecer associação, novo artigo ou exclusão explícita da linha. Recalcular e bloquear divergências de total.
3. Mostrar miniatura, dúvidas, relações produto–fornecedor, unidade, preço, stock antes e depois e saldo. Detetar duplicação por referência, hash da foto e combinação fornecedor, data e total. Registos parecidos exigem revisão.
4. Depois de um toque, uma transação SQL com o JWT do dono deve confirmar fornecedor, produtos, relações, compra e seus efeitos financeiros segundo as RPCs atuais. Falha numa linha reverte tudo. Repetir o envio devolve o mesmo comprovativo. «Desfazer» só se houver operação inversa segura. Não transferir dinheiro.

Fontes principais em `RestaurantOperations.tsx`, `RestaurantMarketLists.tsx`, `RestaurantAiPurchaseReview.tsx`, `RestaurantAiExpenseReview.tsx`, `AiSupplierPaymentConversationCard.tsx` e migrações de compras por peso, listas e comprovativos.

## B · Funcionários, salários e comissões

| Área e acesso | Fonte e regra | IA atual | Lacuna e proposta |
|---|---|---|---|
| Funcionários e salários · D | `restaurant_employees`, `restaurant_employee_categories`, `restaurant_payroll_months`, `restaurant_payroll_payments`. `record_restaurant_payroll_payment`. Prevalece o valor mensal definido, depois o salário do primeiro mês ou o regular. | `itudoo_ai_create_staff_profile` cria ficha salarial sem login. `itudoo_ai_payroll_pending_month`, `itudoo_ai_payroll_payment_choices` e `itudoo_ai_record_payroll_payment` cobrem pendências e registo do que já foi pago. | Folha mensal com salário, pago, adiantamentos identificados, saldo, última data e estado. Não inferir adiantamento de um pagamento parcial. Confirmar como classificar o adiantamento antes de o gravar. PDF local. Sem ficha completa, mostrar o dado em falta. |
| Comissões · D ou C | `get_business_commission`, `commission_payments`, `platform_settings`. A plataforma recebe pedidos de validação e o administrador valida via `validate_commission_payment`. | Não identifiquei ferramenta específica de gestão de comissões. | Esta aba trata da comissão da plataforma. Confirmar se também se pretende comissão de funcionário, que exigiria outra regra. Começar por consulta. Um comprovativo submetido não equivale a pagamento validado. |

Fontes em `RestaurantPayroll.tsx`, `useCommission.ts`, `BusinessDashboard.tsx` e migrações de salários e comissões.

## C · Financeiro, vendas, caixa e crédito

| Área e acesso | Fonte e regra | IA atual | Lacuna e proposta |
|---|---|---|---|
| Financeiro · D | `orders`, `restaurant_order_costs`, despesas, pagamentos e créditos. `get_restaurant_finance_period`, `get_restaurant_station_finance`, `get_restaurant_product_sales`. | `itudoo_ai_profit_summary` e `itudoo_ai_business_report` mostram estimativas e falhas de custo. | Reconciliar por período e por bar/cozinha com o painel. PDF com custos desconhecidos, lucro estimado, valores a pagar e a receber. |
| Vendas · D ou F | `orders` e recibos. `get_business_sales_stats`, `get_business_daily_sales`, `get_restaurant_pos_sales`. A venda vem do pedido. | `itudoo_ai_sales_summary`, `itudoo_ai_sales_breakdown`, `itudoo_ai_product_sales`, `itudoo_ai_sales_export` e PDF local. | Uniformizar filtros de produto, funcionário, método e período. Reconciliar ofertas, créditos e pagamentos posteriores sem contar vendas duas vezes. |
| Caixa · D ou P | `restaurant_cashier_sessions`, `restaurant_cashier_counts`, `restaurant_cashier_settings`, `restaurant_receipt_orders`. `get_restaurant_cashier_day`, `get_restaurant_cashier_sessions`, `get_restaurant_cashier_queue`, `get_restaurant_cashier_receipts`. Contagem e fecho são operações próprias. | `itudoo_ai_cash_summary` e consulta de turno. | Relatório por sessão com esperado, contado e diferença por método. Manter abertura, cobrança e fecho fora da IA nesta entrega. |
| A crédito · D ou P. Histórico manual só D | `restaurant_customer_credit`, `restaurant_customer_credit_orders`, `restaurant_customer_credit_payments`, `restaurant_order_credit_settlements`. `record_restaurant_historical_credit`, `settle_restaurant_order_with_credit` e `pay_restaurant_customer_credit`. | `itudoo_ai_customer_debt_summary` com totais e vencidos. | Extrato e antiguidade por cliente. Distinguir dívida importada de nova venda. Lembrete apenas em rascunho. Registar recebimento somente após aprovação específica futura. |
| Conta Corrente · D e parte da frota também F | `BusinessCurrentAccount` combina vendas e comissões da plataforma. `BusinessCashSettlements` usa `cash_settlements` e `get_business_cash_settlements` para cobranças de motoristas por entregar. | Não identifiquei ferramenta dedicada. | Manter os dois extratos separados. Confirmar se entra no lote C. Sem compensações, transferências ou alteração de liquidações. |

Proposta de `export_report(module, period, filters, format)` com verificação de autorização e valores SQL iguais aos do ecrã. Gerar PDF e, onde fizer sentido, CSV ou XLSX no aparelho. Tabelas completas e gráficos ficam no aparelho. O modelo só recebe agregados necessários. Fontes em `RestaurantOperations.tsx`, `RestaurantCashier*.tsx`, `RestaurantCredit.tsx`, `useBusinessSales.ts`, `useCashClosing.ts` e `itudoo-ai-sales-pdf.ts`.

## D · Produtos, receitas, menu e preços

| Área e acesso | Fonte e regra | IA atual | Lacuna e proposta |
|---|---|---|---|
| Produtos · D | `restaurant_products` e ligação a `menu_items`. Nome normalizado único por restaurante. O catálogo de compra é distinto do menu de venda. | Há criação e renomeação em propostas de stock. | Completar custos, unidade e disponibilidade com origem explícita. Confirmar variantes, incluindo «(2)». |
| Stock · D | `restaurant_inventory_movements`, `restaurant_products`, `menu_items`, `stock_adjustments`. `adjust_restaurant_inventory` e `set_menu_item_stock`. | `itudoo_ai_stock_summary` e lote de stock com preparação, confirmação, cancelamento, comprovativo e reversão condicionada. | Dias de cobertura e contagem com revisão. Preservar saída manual de ingredientes e evitar dupla baixa de artigos ligados ao menu. Articular com A sem ativar novo lote. |
| Receitas · D | `restaurant_recipe_ingredients`, `get_restaurant_recipe`, `save_restaurant_recipe`. Custo por ingrediente e quantidade. | Não identifiquei edição de receitas pela IA. | Propor linhas a partir de texto ou foto. Assinalar ingredientes sem custo em vez de os considerar gratuitos. |
| Menu e preços · D em gestão. P usa a carta na venda | `menu_items` inclui preço, disponibilidade, promoção e destino de preparação. A edição verifica o estado anterior. | `itudoo_ai_price_advice_context` para itens elegíveis e proposta atual de nome ou preço, revista pelo dono. | Simular margem e promoções com limites, rever disponibilidade e apresentar diferenças. Nenhum preço muda automaticamente. |

Fontes em `RestaurantProducts.tsx`, `RestaurantRecipes.tsx`, `RestaurantAiMenuReview.tsx`, `RestaurantAiPhase1.tsx` e migrações de stock e receitas.

## E · Pedidos e mesas em consulta

| Área e acesso | Fonte e regra | IA atual | Lacuna e proposta |
|---|---|---|---|
| Pedidos · D ou P | `orders` contém estado, artigos em `items`, origem e número de mesa. A caixa também consulta `get_restaurant_cashier_queue`. Cozinha e bar têm acesso próprio e separado. | Existem agregados de venda. | Consulta de abertos e passados por data, mesa ou cliente autorizado. Não cancelar, aceitar, alterar ou reembolsar pedidos. |
| Mesas · D | `restaurant_tables`, `orders`, `get_restaurant_tables` e `restaurant_table_occupied`. Vários pedidos podem pertencer à mesma mesa. | Não identifiquei ferramenta específica. | Mostrar ocupação, contas abertas e totais reconciliados. Não expor o token QR nem alterar a mesa. |

## Sistema e limites comuns

- **Equipa e acessos** · D. `restaurant_team`, `list_restaurant_team` e `update_restaurant_team_member`. Não há ferramenta de atribuição de permissões. Propor apenas consulta autorizada, sem expor PIN ou credenciais.
- **Perfil e configurações** · D. `profiles`, definições próprias de caixa e preparação e a política privada do piloto. O assistente já permite pausar novas chamadas. Faltam preferências de IA e leitura seletiva de configuração. Não alterar os dados de acesso.
- **Ativação proposta** por lote com `supplies_enabled`, `payroll_enabled`, `reports_enabled`, `catalog_enabled` e `order_lookup_enabled`, todos desligados inicialmente e verificados no servidor. Estes nomes são propostas. A G1.1 acrescenta apenas `history_enabled`.
- Para cada lote, exigir teste do dono antes de prosseguir, uma confirmação por lote, uma transação com idempotência, auditoria e isolamento por HTTP. Nunca executar instruções de uma foto ou texto guardado. Não enviar mensagens a terceiros, transferir dinheiro, apagar registos ou processar reembolsos.
- Prever avaliações em português para duplicação de fatura, imagem hostil, homónimos, salários, exportações e isolamento. Medir tokens e custo por função. A memória de preferências e os botões de avaliação ainda não foram ligados.

**Decisões pendentes** — aprovação do lote A, definição de adiantamento, alcance de comissões e inclusão de Conta Corrente. As últimas três decisões podem esperar pelos respetivos lotes.
