# Recuperação do PIN da equipa do iTudoo

## Limites de entrada

A equipa entra através do Supabase Auth. O repositório não contém o valor efetivo do limite de pedidos ao endpoint de autenticação com palavra-passe no projeto alojado. A documentação do Supabase descreve limites por IP para esse endpoint; são valores configuráveis e não confirmam os valores do iTudoo. Também não demonstram uma proteção por conta. Não foram enviadas tentativas repetidas ao serviço.

**Verificação sem tentativas:** em Authentication → Rate Limits do projeto de produção, consultar a definição do endpoint de tokens; guardar apenas o valor e a data. Não alterar limites globais antes de testar entradas, recuperação e renovação de sessão num projeto de teste. Confirmar, com o responsável do projeto, se as proteções atuais cobrem suficientemente as contas com PIN; recomenda-se tornar a entrada da equipa mais forte, para além de limitar tentativas.

Referência: https://supabase.com/docs/guides/auth/rate-limits

## Recuperação no painel da equipa

O dono seleciona um funcionário ativo do seu restaurante, volta a iniciar sessão se necessário, confirma com a aplicação autenticadora e pede um PIN novo. O servidor valida a sessão e a confirmação recente do dono, confirma o funcionário na lista desse restaurante e gera um PIN aleatório. Apresentar o PIN uma só vez num diálogo, não em notificações, registos ou mensagens automáticas. Uma conta com login por e-mail continua a usar a recuperação por e-mail. A recuperação não altera o login normal da equipa.

**Validação no dispositivo:** no painel da equipa, clicar em «Repor PIN», configurar a aplicação autenticadora se necessário, confirmar o funcionário e verificar a entrada com o PIN novo. Testar a invalidação das sessões anteriores, incluindo a duração residual dos tokens. Não prometer revogação imediata sem esse teste. O primeiro registo no autenticador pode terminar outras sessões do dono; a entrada normal da equipa continua sem alteração.

**Teste executado:** 12 casos isolados, incluindo sessão inválida, conta de outro restaurante, funcionário desativado, autenticação recente do dono e mudança autorizada sem registar o PIN. O teste não usa utilizadores reais nem confirma o limite de entrada de produção.

Referência sobre autenticação multifator: https://supabase.com/docs/guides/auth/auth-mfa
