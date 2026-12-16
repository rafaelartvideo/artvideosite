# Uni — agente técnico oficial da Union World

## Distribuição e licenciamento

O Uni é um agente da Union IA e um produto contratável de forma independente (chave de módulo proposta: `uni`). A Union administra o catálogo e a concessão por empresa; habilitar `ai` não habilita automaticamente `uni`. A licença não concede acesso a nenhuma OS. O relatório autenticado apresenta o estado da licença para a organização solicitada e a fase de desenvolvimento. Não existe ainda endpoint de chat nem cobrança pelo agente.

## Próximas entregas

1. Registrar o módulo no catálogo de plataforma, integrar planos e concessões, criar permissões específicas de uso e configuração e testar o isolamento. Não conceder automaticamente a empresas existentes.
2. Estender o ledger e a reserva transacional de consumo para os modelos autorizados e o orçamento contratado, preservando redação e despesas atuais. A empresa não pode aumentar o limite comercial da Union.
3. Criar chat dedicado e contextual na OS com verificação de acesso à OS pelo servidor (incluindo atribuições do Painel do Técnico), histórico isolado por empresa, mídia selecionada e confirmação antes de gravar sugestões. Sem análise automática onerosa ao abrir páginas.
4. Adicionar mascote 3D real (modelo GLB, animações vinculadas ao estado real do agente, fallback acessível e carregamento sob demanda), voz, câmera e galeria.
5. Recuperar conhecimento técnico por categoria, marca, modelo e código de componente; separar documentos técnicos licenciados e compartilháveis de casos privados por empresa. Aprender com diagnósticos confirmados, não com hipóteses não verificadas.

Os modelos, preços e créditos devem ser verificados antes de ativar consumo. O primeiro piloto será a Artvideo. Não há promessa de cobertura infalível de todos os modelos: indicar fontes e lacunas, não inventar medições, e priorizar segurança elétrica.

## Registro do módulo — proposta, não aplicada

```sql
insert into public.system_modules(key,name,description,category,sort_order,is_active)
values ('uni','Uni — Assistente técnico','Agente técnico de IA para equipamentos e ordens de serviço.','operation',335,false)
on conflict(key) do nothing;
```

A migração definitiva depende de validação do catálogo, permissões, contratos e homologação. Não executar a proposta diretamente em produção.
