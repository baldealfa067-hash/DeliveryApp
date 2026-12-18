# iTudoo AI · Auditoria da Fase 0

> Documento histórico de 16 de dezembro. Consultar o [estado atual do piloto](ESTADO.md).

**16 de dezembro de 2026 · Ak House · Base do código: `4dc1848`**
**Resultado:** auditoria e plano para decisão. Nenhuma alteração ao código da aplicação, aos dados ou ao esquema de produção. Nada publicado.

## Decisão recomendada

**Manter uma confirmação antes de cada alteração operacional no piloto.** Texto, voz gravada, voz ao vivo e fotos podem preparar a ação. O dono revê **um único formulário**, com as alterações de antes e depois e o impacto no stock, dinheiro ou menu. Depois de confirmar, recebe um comprovativo. Se uma linha estiver inválida ou tiver mudado entretanto, **nenhuma linha desse lote é aplicada**.

O documento propõe executar algumas operações imediatamente e permitir desfazer, e admite aplicar linhas parciais em alguns lotes. Isso é diferente do combinado na chamada. A proposta desta auditoria é conservar a confirmação e a execução em conjunto. A primeira operação que eventualmente merece execução imediata é criar uma **lista de compras em rascunho**, que não mexe no stock nem gera dívida. Não começar por preços, caixa ou compras registadas.

## 1. O que já existe e o que falta

| Área | Encontrado no código ou em produção | Falta |
|---|---|---|
| Chat e design | `RestaurantAiReport.tsx`: chat, sugestões, relatórios, detalhes, propostas e documentos na conversa. Histórico curto para a IA; estado principal em memória na página. | Histórico e comprovativos após recarregar; sugestões contextuais; mostrar a interpretação («Vendas de 3 a 16 de dezembro») e pôr a resposta principal fora do quadro. |
| Consultas do dono | Vendas por datas e produto, caixa, stock, fornecedores, dívidas, despesas, pessoal agregado e lucro estimado usam dados da base. O dia útil começa às 08:00 de Bissau. | Definir o que conta como pedido, item, oferta, anulação e combo; confirmar comparações, margens por produto e dados incompletos. |
| Voz ao vivo | Após o último lançamento, pode consultar relatórios autorizados, até 31 dias por consulta, e pedir PDF. Espera 3,5 s de silêncio; sessão limitada a 2 min. Não escreve na base. | Confirmar no aparelho do Alfa a resposta histórica, a fluidez e o PDF numa chamada real. Não assumir que os testes simulados reproduzem os cortes de som. |
| Gravações e fotografias | Gravação transcrita quando enviada. Foto JPEG, PNG ou WebP para extração e prévia; a função atual não emite token de gravação e rejeita confirmação de recibo. | Anexar PDF, reconciliar quantidades/unidades/total, resolver produtos e fornecedor, detetar duplicados e usar o fluxo de compras existente após confirmação. |
| Alterações de stock | Está publicado acrescentar quantidade a produto rastreado ou mudar o nome do catálogo interno. Prévia por produto, autorização do dono, expiração, revalidação e proteção contra duplo clique. | Criar produto, mudar preço ou nome do menu público, agrupar várias linhas, comprovativo persistente e reversão segura. A chamada ao vivo ainda não prepara alterações. |
| Operações manuais | Lista de Feira, compras com custo médio, receitas, créditos, caixa, postos de preparação e promoções já têm ecrãs, dados e regras próprias. | Ligar as ferramentas da IA às operações existentes. Evitar criar um segundo caixa, segundo stock ou segundo registo de compras. |
| WhatsApp | Existe pareamento e resposta de consulta legada; `itudoo-ai-whatsapp` pode usar Groq para narrar resultados. | Unificar permissões e ferramentas após validar o painel. Nesta fase, não autorizar escrita nem mensagens externas. |

### O que vi nas perguntas que já testaste

- **Água:** a apresentação separa unidades avulsas de combinados com «+», mas `itudoo_ai_product_sales` ainda procura por palavras nos nomes históricos. Isso não prova quantas garrafas havia dentro de um combo. Primeiro resolver o produto com um ID e declarar a regra adotada. **Também falta testar uma anulação parcial:** a consulta monetária aplica o saldo de anulações ao recibo; a consulta por produto lê as linhas do recibo sem aplicar essa mesma regra. Não assumir que ambas contam exatamente o mesmo após anulações.
- **Valor de stock indisponível:** não equivale a zero, e «esgotado» não é o mesmo que «sem controlo». Mostrar quantos produtos têm custo registado e oferecer «Preencher custos» ou «Contar o stock». Não sugerir margem quando faltam custos ou unidades comparáveis.
- **Vendas não são caixa:** mostrar número de pedidos e FCFA registados; separar dinheiro recebido, vendas a crédito e saldo físico. Não usar uma leitura da sessão do caixa como total financeiro do restaurante.

## 2. Como a IA funciona hoje

- **OpenAI no piloto:** `itudoo-ai-ledger` usa defaults configuráveis para chat/foto (`gpt-5.4-mini`), transcrição (`gpt-4o-mini-transcribe`) e voz ao vivo (`gpt-realtime-2.1-mini`). São os defaults do código, não uma inspeção do valor dos secrets. O chat envia contexto recente limitado; o PDF de vendas é gerado localmente a partir da consulta autorizada. O chat e a foto usam `store:false` na Responses API; isso não basta, sozinho, para prometer retenção zero de ponta a ponta.
- **Duas rotas de IA coexistem:** `itudoo-ai-explain` e WhatsApp ainda têm chamadas Groq; texto e voz do novo piloto usam OpenAI. **Não retirar a chave antiga** até validar todos os caminhos, incluindo o comportamento sem ela. O bloqueio anterior de oito usos veio do iTudoo, não da concorrência entre chaves.
- **Quota e travão:** o padrão interno é oito utilizações por dia. A exceção verificada do Ak House retira o corte diário, mas mantém o contador. O limite de US$2 é o definido na chave que Alfa mostrou, distinto do saldo carregado; não revi faturação nesta auditoria. Recomendo orçamento mensal com aviso, travão de emergência e proteção para rajadas; não reintroduzir um corte diário no Ak House sem acordo. A voz pode ser desligada separadamente; confirmar também o comportamento de uma chamada já iniciada quando se desliga o piloto.
- **Informação enviada:** a nova chamada recebe áudio e resultados limitados dos relatórios pedidos, não acesso livre à base. O cliente não escolhe o restaurante efetivo a partir de uma resposta da IA: o servidor verifica a associação com o dono. Antes de gravar conversas ou anexos, decidir prazo de retenção, exclusão e quem pode abrir ficheiros.
- **Infraestrutura:** a função de produção `itudoo-ai-ledger` foi verificada ativa, versão 10, com validação de JWT. Encontrei duas migrações de quota aplicadas em produção (`20261216194725` e `20261216195205`), preparadas no checkout, mas ausentes da versão atual do ramo principal. **Sincronizar antes da próxima migração**, sem correr de novo SQL já aplicado. A documentação anterior ainda descreve um piloto apenas de leitura e um resumo fixo do dia; deve ser atualizada na próxima fase.

## 3. Segurança e arquitetura para a próxima fase

1. **Uma lista fechada de operações**, reutilizada pela conversa escrita e pela voz. Começar no fluxo existente antes de decidir se é preciso um novo serviço. A IA escolhe a intenção e propõe; não aprova, não escreve SQL e não recebe uma chave administrativa. Textos de produtos, faturas e mensagens são dados, não instruções.
2. **Uma confirmação autenticada e um lote atómico.** Usar o JWT do dono e resolver IDs no servidor. Guardar o autor, as linhas, o antes e o prazo. Ao confirmar, verificar permissões, versões e chaves de repetição; bloquear o lote se alguma linha estiver diferente. O comprovativo deve indicar o que a base realmente gravou. Não tratar o reenvio como uma nova venda.
3. **Reaproveitar regras existentes.** Lista: `save_restaurant_market_list_cash` e `validate_restaurant_market_list`. Compra concluída: `record_restaurant_purchase`. Stock: `adjust_restaurant_inventory` e regras de stock ligado ao menu. Preços e promoções: validar dependências das receitas e promoções antes de criar ferramentas de escrita. «Vou comprar» é planeamento; «comprei» é registo. Se não for claro, perguntar.
4. **Desfazer é outra ação, não apagar histórico.** Guardar relação com a ação original e uma razão. Para stock, não desfazer automaticamente se já houve movimentos dependentes; para preços, não repor se o preço voltou a mudar. Devoluções, anulações e pagamentos ficam nos fluxos normais, fora do primeiro piloto.
5. **Resolver a exceção de credenciais antes de autorizar mais escritas.** O código atual ainda usa credencial privilegiada no servidor para reservar/validar a quota do piloto e em rotas legadas do WhatsApp. O executor novo deve usar o JWT do dono; revisar como separar a medição de uso sem expor rotina privilegiada a um pedido comum. As operações atuais de stock têm guardas de dono e restaurante; validar essas guardas com HTTP real antes de as generalizar.
6. **Manter permissões explícitas.** A auditoria confirmou RLS ativado nas tabelas examinadas e ausência de execução anónima nas RPCs de IA inventariadas. Há funções que executam com os privilégios do criador, pelo que os testes precisam tanto da API direta das tabelas como das RPCs. Estes metadados **não provam isolamento** na execução real.

## 4. Plano de entrega e condições para continuar

| Fase | Entrega e critério de saída |
|---|---|
| **0 · Atual** | Diagnóstico e decisão; nenhuma alteração de esquema ou publicação. |
| **1 · Fundação** | Sincronizar as migrações, alinhar documentação, catálogo de operações, confirmação em lote, comprovativo, auditoria e política de reversão. Primeiro lote de stock com produtos fictícios. Se uma linha falhar, nenhuma muda. Validar duas contas separadas e uma conta de caixa com JWT normal. |
| **2 · Comandos** | Primeiro Lista de Feira em rascunho; depois compra planeada versus recebida; depois stock, despesas, vendas e preços com as permissões e confirmações aprovadas. Não ativar todas de uma vez. |
| **3 · Fotografias** | Fatura primeiro: campos, fornecedor, itens, unidades, soma e duplicado; revisão antes de gravar. Depois quadro de preços e contagem de stock. Não usar fotos reais em testes. |
| **4 · Análise** | Comparar períodos, explicar margens e custos em falta; sugestões só aplicadas após decisão. Alertas apenas se ativados. |
| **5 · Extras** | Lotes maiores, promoções e WhatsApp. Mensagens externas só com a autorização correspondente. |

**Testes da auditoria:** 28 verificações Node/isoladas e 23 testes de interface e funções auxiliares passaram. Foi executado o conjunto focado, não a suíte completa. Um aviso de áudio do JSDOM não afetou o resultado. Não foram criadas contas, escritas vendas, gastos créditos da OpenAI ou corridos testes reais de RLS nesta fase. Também não há avaliação de 80 casos com taxa verificada; preparar esse conjunto antes de alargar o piloto. O critério de 90% do plano é uma meta, não um resultado já obtido.

**Decisão pedida a Alfa:** aprovar a Fase 1 mantendo **um formulário, uma confirmação e nenhuma alteração parcial** no primeiro lote. Decidir mais tarde se alguma ação reversível pode dispensar a confirmação, quem pode confirmar além do dono e que orçamento usar. Não escolher novos modelos nem limites financeiros nesta auditoria.
