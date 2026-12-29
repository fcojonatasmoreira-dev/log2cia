# Padrão permanente para listagens de policiais

Toda listagem ou seletor de policiais deve reutilizar `src/utils/hierarquiaPolicial.js` para ordenação e pesquisa.

- Ordene por posto ou graduação, do maior para o menor.
- Dentro do mesmo posto ou graduação, use a regra de antiguidade existente: numeral menor primeiro; em seguida, nome de guerra e identificador estável.
- Pesquise sem diferenciar maiúsculas, minúsculas ou acentos, incluindo matrícula, nome de guerra, nome completo e numeral.
- Preserve filtros próprios do módulo, como situação funcional, modalidade, unidade, período e elegibilidade.
- Mantenha a ordem cronológica, contábil ou operacional quando ela for necessária à finalidade da listagem; em agrupamentos cronológicos, use hierarquia somente como desempate dentro do grupo.
- Ordenação de apresentação não determina prioridade de seleção, designação ou concessão.
- Evite comparadores e normalizadores locais duplicados. Para registros que representam um policial, use `filtrarRegistrosPoliciais` ou `ordenarRegistrosPorAntiguidade` e informe explicitamente como obter o policial associado.
- Teste os postos, o desempate por numeral, busca de matrícula, nome com acento e numeral antes de ampliar um seletor.

As APIs e componentes devem aplicar esse padrão ao efetivo interno e externo, sem remover restrições de autorização nem incluir pessoas fora do contexto permitido.
