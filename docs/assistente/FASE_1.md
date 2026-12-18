# iTudoo AI · Entrega da Fase 1 para validação

> Documento histórico de 16 de dezembro. Consultar o [estado atual do piloto](ESTADO.md).

**16 de dezembro de 2026 · Alterações do piloto preparadas em ambiente isolado, ainda não ativadas no Ak House.**

## O que foi feito

- **Um pedido, um formulário, uma confirmação.** O agente prepara adições e renomeações do catálogo interno. O dono vê os valores antes/depois, corrige linhas incertas e, ao escolher explicitamente «Criar produto no catálogo interno», completa nome, unidade, tipo e quantidade inicial. Nada é gravado pelo modelo. O botão confirma o lote numa só transação. Se uma linha ficar inválida ou desatualizada, não é aplicada nenhuma. Confirmar duas vezes não repete as entradas.
- **Fontes da proposta.** Texto, gravação transcrita e fotografia com instrução explícita passam pela extração; não se inventam campos ilegíveis nem se usa texto da imagem como instrução. Voz ao vivo pode preparar um formulário de stock, mas não grava. Lista automática é criada por texto ou gravação transcrita com pedido explícito; em voz ao vivo, a criação de lista ainda remete para esses modos. A foto com pedido de compras pode preparar a lista em rascunho, não registar a compra.
- **Comprovativos e reversão.** O histórico de lotes confirmados é persistente, com trilho de estados. «Desfazer» foi implementado para entradas simples em stock privado, por 15 minutos e apenas se não houve movimentos intervenientes. Não elimina produtos nem desfaz automaticamente renomeações, lotes mistos, stock pesado ou ligado ao menu onde efeitos colaterais não estão validados.
- **Lista de Feira.** A lista pedida é guardada só como rascunho, sem confirmação extra se estiver completa. Estimativa automática: cobertura de três dias menos stock atual, com vendas dos últimos sete dias completos; apenas revenda rastreada à unidade, com ID e entre os 20 produtos mais vendidos. Não estima ingredientes sem histórico adequado nem inventa custos. A lista manual resolve o produto pelo catálogo e o fornecedor por nome único, mantém custos explicitamente dados e permite corrigir linhas ou deixar custos em branco. «Apagar rascunho» não apaga uma lista validada nem uma compra.
- **Orçamento mensal e travão.** No candidato, a Edge consulta a quota com o JWT normal do dono, sem aceder à credencial privilegiada de quota. O aviso padrão configurável é 80%. A medição usa uma reserva estimada por operação, não a fatura da OpenAI; a política administrativa não pode ser alterada pelo dono. O dono pode pausar ou retomar novas chamadas sem ultrapassar o orçamento nem levantar uma pausa administrativa. A pausa não termina outras sessões já abertas. Não foi configurado um valor real novo nem tocado o teto/créditos da chave; o Ak House conserva a exceção ao limite diário. O RPC legado ainda existe para a função em produção até à troca; não é invocável por JWT normal. WhatsApp e Groq não foram migrados nesta fase.
- **Migrações históricas sincronizadas.** As versões já aplicadas `20261216194725` e `20261216195205` estão no ramo principal desde `ad31793`. Foi uma sincronização de ficheiros, sem repetir o SQL. As três migrações novas de lote, orçamento e rascunho foram executadas **só** nas bases locais de teste.

## O que ficou verificado

- No lote fictício, as quantidades iniciais eram 6 unidades de água e 4,5 kg de arroz numa das fixtures. A proposta não mexeu no stock. Quando a segunda linha ficou desatualizada, a primeira deu rollback. A confirmação válida gravou as alterações uma vez, criou o produto explicitamente selecionado e devolveu um comprovativo. A reversão segura não passou quando o stock mudou entretanto.
- A lista automática propôs 2 unidades no caso sintético de 7 vendidas na semana e 1 em stock. Criar, repetir e apagar um rascunho não registou compra nem mudou o stock. Tentativa de apagar uma lista validada foi recusada.
- **HTTP real em infraestrutura local descartável:** GoTrue e PostgREST reais com dois JWTs de donos e um de caixa; testes pelas tabelas e RPCs confirmaram isolamento, aprovação atómica, repetição segura, comprovativos, rascunho e orçamento. Não foram usados JWTs de serviço nos pedidos. O ambiente reproduz um recorte do esquema, não todas as migrações ou políticas de produção.
- **114 cenários em português**, 84 de Fase 1, oito imagens sintéticas e um avaliador. A validação dos casos e do avaliador passou. Isto **não** é uma taxa de aprovação do modelo: os cenários não foram enviados à OpenAI.
- 367 testes da aplicação e 27 verificações Node/SQL passaram. A verificação de tipos, o lint dos ficheiros trabalhados e o build passaram. Ver notas de reprodução em `tests/ai-rls/README.md` e `tests/ai-evals/README.md`.

## Antes de qualquer ativação

1. Validar os casos de avaliação com o modelo numa conta de teste e sem stock real; usar o limiar acordado antes de alargar o acesso. A confirmação em aparelho real, a voz ao vivo e a leitura de fotos reais não foram dadas por verificadas pelos testes automáticos.
2. Confirmar orçamento e reservas por operação com custos medidos. A política é aplicada só quando configurada. Não há alteração de faturação neste pacote.
3. Rever a sequência de implantação: migrações novas em staging, validar HTTP no esquema completo, publicar a nova função com os dois ficheiros partilhados, publicar o painel e só então ativar `ITUDOO_AI_PHASE1_ENABLED=on` para o piloto. Depois de verificar dependências, retirar o metering legado. Não usar produção para testar contas fictícias.
4. **Preços, caixa, compras registadas, mensagens a terceiros e ampliação do piloto não foram incluídos.** Não foi alterado stock, lista, conta ou orçamento real do Ak House nesta fase.
