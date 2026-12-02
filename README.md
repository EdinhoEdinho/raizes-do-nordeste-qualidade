# Raízes do Nordeste · Qualidade de Software

Projeto demonstrativo de garantia da qualidade do pedido para retirada. A verificação concentra-se em multicanalidade, estoque por loja, pagamento simulado, autorização, responsividade e preferências de privacidade.

O código e a documentação técnica foram preparados com assistência do OpenAI Codex. As evidências identificadas como observadas foram geradas por execuções do protótipo. A amostra mensal e as sessões de métricas marcadas como simuladas usam dados fictícios.

## Executar o protótipo

Use Node.js 26 ou posterior no Windows para reproduzir o ambiente completo. O protótipo e os ensaios HTTP usam módulos nativos.

~~~sh
node prototipo/server.mjs
~~~

Abra http://127.0.0.1:3000. Escolha a unidade, o canal e o resultado de pagamento. A compra usa estoque em memória e pagamentos fictícios. APP e WEB permitem escolher a loja, TOTEM e BALCÃO usam Recife Centro e PICKUP consulta o pedido pelo código.

## Executar as verificações

Comandos a partir da raiz do repositório.

~~~sh
node --test --test-reporter=tap --test-reporter-destination=evidencias/testes.tap --experimental-test-coverage "--test-coverage-include=prototipo/pedidos.mjs" "--test-coverage-include=prototipo/server.mjs" --test-coverage-lines=80 prototipo/pedidos.test.mjs
node ferramentas/testar-interface.mjs
node ferramentas/validar-prontidao.mjs
node ferramentas/medir-carga.mjs
~~~

O teste de interface usa o Microsoft Edge instalado localmente. A variável PROJETO_EDGE permite indicar outro caminho para o executável. Para regenerar a planilha, use Python com openpyxl e execute python ferramentas/gerar-planilha.py.

## Plano de validação e evidências

| Atributo | Verificação | Artefato |
| --- | --- | --- |
| Resposta sob carga | L01–L03, consulta e pagamento simulado com 50, 100 e 200 usuários virtuais. | [carga.json](evidencias/carga.json) |
| Prontidão | A01, três inicializações locais de cardápio e pedido. A meta mensal requer coleta operacional. | [prontidao.json](evidencias/prontidao.json) |
| Confiabilidade | CT08–CT11, disputa por estoque, recusa, pendência e reenvio. | [testes.tap](evidencias/testes.tap) |
| Segurança | CT05, CT12 e CT16, retirada autorizada pela própria unidade. | [testes.tap](evidencias/testes.tap) |
| Responsividade | B01, quatro larguras de tela, rótulos e tamanho do botão. | [navegador.json](evidencias/navegador.json) |
| Usabilidade objetiva | B05, compra móvel em quatro ações com ajuste de quantidade. Sessões com pessoas estão previstas separadamente. | [navegador.json](evidencias/navegador.json) |
| Privacidade | B02–B03, escolha opcional, persistência, revogação e compra sem consentimento para ofertas. | [captura de privacidade](evidencias/05-privacidade-revogacao.png) |
| Observabilidade | CT09, CT10 e CT15, correlação de eventos de pagamento sem credenciais ou código de retirada nos logs. | [testes.tap](evidencias/testes.tap) |

As evidências completas incluem [capturas do fluxo](evidencias), [planilha de métricas](evidencias/planilha-metricas.xlsx) e [amostra de cálculo simulada](evidencias/metricas-simuladas.json). Os resultados de laboratório se referem ao processo local com dados em memória. A aceitação com representantes e as medições operacionais estão planejadas.
