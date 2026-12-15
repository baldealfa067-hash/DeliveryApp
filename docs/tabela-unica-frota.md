# Tabela única de preços de entrega

A tabela individual por motorista não faz parte desta versão. Qualquer frota ativa, atual ou futura, pode preparar a sua tabela. Só a conta
responsável de cada frota pode registar os seus bairros e criar, alterar ou pausar
os seus trajetos. A designação da frota operacional fica para uma publicação separada. Um par origem → destino tem um preço em FCFA. O trajeto inverso é
independente e também pode existir preço para uma entrega dentro do mesmo bairro.

## O que este pacote faz

- Painel da frota: cria bairros privados da frota, regista e edita preços, pausa e reativa trajetos.
- Servidor: valida permissões e valores, impede alterações por motoristas ou por
  outras frotas. A cobrança por quilómetro e o encaminhamento não foram modificados.
- A seleção não é configuração de cobrança. A lista de trajetos começa vazia e
  nenhum preço ou bairro fictício será colocado no ambiente real.

## Antes de ativar no fluxo de pedidos

1. Confirmar a frota que opera entregas e preencher a tabela real. Mapear a
   recolha de cada restaurante a um bairro do catálogo da frota operacional. Também é preciso expor os bairros publicados da frota operacional nas escolhas do cliente, sem publicar os bairros das outras frotas. A tabela `profiles` de
   produção não tem campo de bairro. Envio de encomendas já recolhe os dois
   bairros. No balcão, usar a localização de origem do estabelecimento.
2. Ligar a cotação aos três fluxos (app, balcão e encomenda). O servidor deve
   validar o bairro de origem, destino e a sessão; fixar a tarifa, a frota e os
   bairros na confirmação e obrigar a rever um preço alterado antes de gravar.
   Um trajeto sem tarifa não deve cobrar por km de forma silenciosa.
3. Usar a frota gravada no pedido ao distribuir e aceitar novas ofertas.
   Preservar entregas já aceites e as regras existentes de comissão, repasse e
   código da entrega. O mapa continua a indicar e acompanhar o percurso.
4. Testar com dados fictícios, verificar cobertura e motoristas disponíveis,
   preparar a reversão e obter autorização antes de publicar.

## Verificação local

- `node scripts/fleet-shared-route-prices-test.mjs`
- `npx vitest run src/components/FleetRoutePrices.test.tsx src/pages/FleetDashboard.test.tsx src/i18n/locales.test.ts`
