# iTudoo: Só pedidos e entregas

Para restaurantes que já têm outro programa: mantêm a sua caixa, o stock, a
contabilidade e a equipa onde estão. Esta modalidade funciona sem API externa.

## Como configurar

1. O restaurante precisa de estar registado no iTudoo, com menu e, quando
   oferece entregas, ponto de recolha e configuração logística válidos.
2. O administrador entra em **Administração → Só pedidos e entregas**,
   seleciona o restaurante, informa o e-mail do responsável e define a
   palavra-passe inicial. Use um e-mail que ainda não exista no iTudoo. Não
   envie credenciais por chat de suporte nem as inclua em relatórios.
3. O responsável entra com e-mail e palavra-passe em `/login?mode=email`. O
   iTudoo abre o painel de pedidos; o responsável pode mudar a palavra-passe
   no próprio painel ou recorrer à recuperação normal por e-mail.
4. O administrador pode suspender ou reativar a conta sem transferir o
   restaurante, alterar os pedidos ou trocar a palavra-passe.

O painel recebe apenas os pedidos online daquele restaurante. Permite aceitar,
iniciar a preparação, marcar Pronto, validar o comprovativo pendente de um
pedido online e voltar a solicitar motorista se estiver à espera. O motorista
continua responsável pela confirmação da entrega à porta. A lista diária pode
ser exportada em CSV sem dados pessoais. O CSV não regista uma venda no
software externo e não é um fecho de caixa. Os dados do menu continuam a ser
mantidos pelo fluxo de catálogo já existente, não por esta conta limitada.

## Teste e publicação

- Base do patch: `f9b5847b9484b894ee99dfefdd86091ca4e43840`.
- Num projeto de teste, aplicar a migração
  `20261216160004_restaurant_online_accounts.sql`, disponibilizar a Edge Function
  `admin-provision-restaurant-online`, e executar o frontend contra esse projeto.
- Validar como administrador, responsável limitado e conta sem acesso. Fazer
  um pedido fictício por cada modalidade de pagamento, confirmar o estado no
  cliente e o despacho pela configuração existente de entregas. Testar um
  restaurante distinto, suspensão e reativação já com uma sessão iniciada,
  alteração de palavra-passe e a ausência de contas no painel de gestão completa.
- Testes locais: `npm test`, `npm run build`, `npx tsc -p tsconfig.app.json`.
  O teste extra, `node scripts/test-restaurant-online-access.mjs`, usa PGlite
  (como outros testes do repositório; testado com a versão 0.6.3 instalada
  localmente). Exercita a migração e as permissões com dados fictícios, sem
  substituir um teste de Auth e despacho num projeto Supabase isolado.

A migração alarga de forma restrita apenas os caminhos de atualização dos estados
de pedido e reenvio a motoristas. Não muda as tarifas, as comissões, a seleção de
frota, nem as permissões de contas existentes.
