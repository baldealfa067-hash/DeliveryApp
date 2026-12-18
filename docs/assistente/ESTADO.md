# Piloto Ak House · 18 de dezembro de 2026

Os relatórios de 16 de dezembro descrevem a situação nessa data. Este ponto de situação cobre o código até `68d8546` e as correções de interface desta entrega. Este relatório regista a etapa 0. Ver [G1.1](G1.1.md) para a versão seguinte e [inventário](MODULOS.md) para os lotes ainda por aprovar.

## O que existe

- A consulta de produção foi só de leitura. O par dono e restaurante do piloto tem `enabled` e `phase1_enabled` ativos. A Edge Function `itudoo-ai-ledger` está ativa na versão 24, verifica JWT e exige também `ITUDOO_AI_PHASE1_ENABLED=on` para a Fase 1. Não se verificou a configuração secreta nem se fez uma operação em nome do dono.
- Texto e gravações transcritas permitem consultar relatórios, preparar PDF de vendas e propor ações. Há prévias para stock em lote, Lista de Feira, compras e despesas de talões, preços e registo de pagamentos já efetuados a fornecedores ou trabalhadores. A voz ao vivo dispõe de ferramentas de relatório, PDF e proposta de stock. As modalidades ainda têm capacidades diferentes. Não há transferência monetária pela IA.
- A proposta de lista é local até à confirmação. Painéis anteriores a `batch-v2` recebem instruções para atualizar. Mantêm-se a confirmação por lote e a validação pelo servidor com JWT do dono. Esta entrega não altera funções, permissões, modelos, chaves ou dados de negócio.
- `itudoo_ai_pilot_private.text_threads` guarda até seis trocas recentes de texto filtrado por dono e restaurante, com expiração em sete dias e identificação da geração para reinício. Já há comprovativos e eventos de lotes e registos próprios de listas, compras e pagamentos. Ainda falta um histórico comum de conversas e resultados das ações.

## Catálogo verificado

O piloto tem 244 produtos e zero nomes repetidos pela normalização de `stock_key`. O índice único por restaurante e nome normalizado está válido. Os pares Atiéké Poisson Alloco, Baileys, Jus de maracuja naturel e Kedjenou poulet africain têm o nome original e uma versão com «(2)». Os oito produtos continuam ligados ao menu. A colisão técnica está resolvida. O sufixo por si só não explica a diferença comercial. Não se juntaram produtos nem se alteraram movimentos.

## Correções e teste no telefone

1. Na Lista de Feira, pedir «Quero comprar sumo». Quando faltar a quantidade, responder «duas unidades» ou «quero dois sumos». Conferir a quantidade e escolher a variante pelo nome. Verificar a secção e o botão «Confirmar e guardar rascunho». Para um teste sem escrita, parar antes de confirmar. O seletor consulta só nomes do catálogo do restaurante com a sessão atual. Não atribui uma marca por semelhança. O caso é uma reconstrução, pois não havia a frase original nem a alteração local mencionada no pedido.
2. Na voz ao vivo, pedir um relatório perto de 1 min 55 s. O limite de dois minutos fecha a entrada de novos turnos e deixa terminar a pergunta já iniciada, a consulta e a reprodução. O evento de fim da geração pode chegar antes do fim do som. Há 500 ms para escoamento e um limite de segurança de mais dois minutos se a sessão ficar presa. Confirmar o fim audível, a libertação do microfone e o botão de parar. Falta verificação física.

## Testes e limites

- Passaram 55 testes Vitest da IA e voz e 41 testes Node de scripts da IA e do avaliador. Compilação e TypeScript passaram. ESLint dos ficheiros alterados sem erros, com dois avisos de Fast Refresh.
- Passou `scripts/ai-phase1-rls-http.mjs` por HTTP local com GoTrue, PostgREST e JWTs reais de dois donos, um membro com as três permissões disponíveis no esquema de teste (gerente), um caixa e pedidos anónimos. Verificaram-se tabelas e RPCs, isolamento, repetição, atomicidade, variante do sumo e pausa. Base descartável com o subconjunto de migrações de `tests/ai-rls/bootstrap.py`, sem cobertura do esquema completo ou da futura G1.
- `grade.mjs --check` validou a estrutura de 114 casos, incluindo 85 críticos. `run-provider.mjs --dry-run` simulou a execução. Sem credencial de avaliação separada, não houve avaliação real do modelo, taxa de aprovação ou prova da classificação da frase inicial. O áudio WebRTC foi simulado.
- Custo de IA dos testes e do seletor local de sumos igual a zero tokens. Completar a voz usa a mesma sessão e pode consumir áudio adicional. Sem medição real não há estimativa diária fiável por restaurante. Na política do piloto, o limite diário está dispensado e não está definido orçamento mensal nem reserva por sessão de voz. Não se alteraram estes limites.
- O dono pode usar «Pausar novas chamadas à IA». Para desativar só a voz, a configuração existente é `ITUDOO_OPENAI_REALTIME_MODEL=off`. Para suspender as propostas da Fase 1 existe `phase1_enabled` no piloto. A interface pode ser revertida sem migração.
