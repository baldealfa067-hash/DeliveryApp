# Chamada de apoio à entrega

- **Restaurante:** abrir o detalhe de um pedido online de entrega já pronto e ainda sem motorista. Escolher um motorista livre que autorizou a partilha e clicar em **Preparar chamada**, depois em **Ligar**. Preparar a chamada abre ou prolonga a oferta antes de mostrar o telefone; não atribui o pedido. Uma oferta ativa de outro motorista não é substituída.
- **Motorista:** autorizar a partilha no painel de motorista. Continuar a usar o fluxo normal de aceitação no telemóvel. Retirar a autorização impede novas divulgações do número e não cancela uma oferta já emitida.
- **Cliente:** a página de acompanhamento não ganha contactos ou chamadas antes da aceitação.
- **Prazo:** até 30 minutos desde a criação da entrega ao marcar o pedido pronto, ou desde **Voltar a chamar motorista**. Não altera o prazo normal da fila. Depois do prazo, o painel indica que ninguém aceitou e permite tentar novamente sem cancelar.
- **Ativação:** disponível automaticamente para os restaurantes aprovados (atuais e futuros). Perfis comerciais ainda não aprovados não têm acesso; mantém-se a autorização individual de cada motorista.
- **Validação:** executar `node scripts/restaurant-driver-callback-test.mjs` e os testes da interface. No ambiente de teste, usar contas fictícias de restaurante, motorista e cliente; confirmar que a oferta aparece no telemóvel do motorista, que a chamada abre o marcador e que só o aceite atualiza o acompanhamento do cliente.
