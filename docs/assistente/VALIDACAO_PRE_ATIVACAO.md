# Fase 1 · Validação antes de ativar

> Documento histórico de 16 de dezembro. Consultar o [estado atual do piloto](ESTADO.md).

**16 de dezembro de 2026 · Não houve publicação da Fase 1 nem alteração dos dados do Ak House.**

| Gate pedido | Resultado |
|---|---|
| Tirar lock global do catálogo | **Passou.** O lote usa bloqueio por restaurante e índice único por restaurante e nome normalizado. Na API local, a variante com espaços e acento duplicada foi recusada (409/23505), enquanto o mesmo nome noutro restaurante foi aceite. |
| Histórico só de inserção | **Passou.** Gatilho impede UPDATE, DELETE e TRUNCATE, além de revogar acesso direto às tabelas privadas. Ações canceladas, revertidas ou bloqueadas geram eventos novos. |
| Modelo classifica com formato fixo | **Implementado e testado com respostas simuladas.** O schema fechado permite stock, rascunho, relatório, PDF, esclarecimento, recusa ou conversa. A IA recebe o texto e, quando aplicável, a imagem. Palavras-chave são proteção negativa, não o seletor da rota. Alterações pedidas precisam de evidência textual no pedido atual; texto da imagem nunca autoriza uma ação. O lote de stock continua a exigir clique. |
| Repetir RLS em staging integral | **Passou** com PostgreSQL 17.12, GoTrue e PostgREST locais reais, em ambiente descartável sem rota externa. O esquema integral foi construído com 281 ficheiros; um ficheiro histórico só de limpeza de dados ficou não aplicável. A montagem também reproduziu dois pré-requisitos históricos só com dados fictícios (ver README de RLS). Dois donos e uma conta de caixa entraram pela API Auth e usaram JWTs normais. Verificados acesso por tabela e RPC, isolamento entre restaurantes, bloqueio no caixa, rollback de lote, repetição sem duplicar, rascunho e quota. Não é prova de um replay limpo das migrações sem esses pré-requisitos. |
| Correr os 114 casos com a OpenAI de teste | **Bloqueado: não há credencial separada de teste disponível.** 114 casos selecionados e validados estruturalmente, 84 da Fase 1. **0 executados com o modelo**, logo sem taxa de acerto e sem lista de falhas do modelo. O executor de sondagem distingue texto, proxy de transcrição, imagem e casos de interface; não conta proxies como teste real de voz nem respostas do modelo como confirmação de escrita. |
| Custo real | **US$ 0,00 adicionais**, porque não houve chamadas pagas. O custo da corrida pedida continua por medir. O executor recolhe o uso real retornado pelo provedor e calcula um valor às tarifas publicadas; para custo faturado final, cruzar com o painel de utilização do projeto de teste. Não foi usada a chave do Ak House. |

## Bloqueio de aplicação em produção: catálogo do Ak House

A consulta de pré-condição encontrou quatro pares com o mesmo nome normalizado e ambos ligados ao menu: **Atiéké Poisson Alloco**, **Baileys**, **Jus de maracuja naturel** e **Kedjenou poulet africain**. O índice rejeita a instalação se encontrar esses pares. Nenhum registo foi apagado, fundido ou renomeado. Antes da aplicação, é preciso distinguir variantes no catálogo interno ou reconciliar duplicados sem perder ligações, histórico e movimentos. Não inferir que o item é uma cópia apenas pelo nome.

## Evidências complementares

- 32 verificações Node/SQL e 367 testes da aplicação passaram; tipos, lint dos ficheiros alterados e build passaram. Os testes com respostas simuladas não substituem o provedor real.
- Os 114 casos e imagens sintéticas são os mesmos do pacote da Fase 1. A chave e o projeto de teste devem ser fornecidos por um secret do ambiente isolado, nunca pelo chat. O comando sem essa configuração recusou antes do primeiro pedido.
- **Não proponho ativação.** Faltam a avaliação real com o custo, a validação de voz/foto no aparelho e a decisão sobre os quatro pares do catálogo. Não há novo orçamento financeiro ativo em produção.
