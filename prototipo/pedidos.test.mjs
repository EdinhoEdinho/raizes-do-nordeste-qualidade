import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarPedidos } from './pedidos.mjs';
import { iniciarServidor } from './server.mjs';

const padrao = { unidade: 'REC', canal: 'WEB', produto: 'CUS', quantidade: 1, simulacao: 'APROVAR' };

async function preparar(t) {
  const auditoria = [];
  const servidor = await iniciarServidor({ porta: 0, auditar: (evento) => auditoria.push(evento) });
  t.after(servidor.fechar);

  async function chamar(caminho, dados, headers = {}) {
    const opcoes = dados === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof dados === 'string' ? dados : JSON.stringify(dados),
    };
    const resposta = await fetch(servidor.url + caminho, opcoes);
    return { http: resposta.status, corpo: await resposta.json(), requestId: resposta.headers.get('X-Request-Id') };
  }

  async function estoque(unidade = 'REC', produto = 'CUS') {
    const { http, corpo } = await chamar(`/api/cardapio?unidade=${unidade}`);
    assert.equal(http, 200);
    return corpo.itens.find(({ id }) => id === produto).disponivel;
  }

  return {
    chamar, estoque, auditoria,
    pedir: (dados = {}, chave = 'teste-pedido-01') => chamar('/api/pedidos', { ...padrao, ...dados }, { 'Idempotency-Key': chave }),
    acompanhar: (codigo) => chamar('/api/retiradas', { codigo }),
    retirar: (pedidoId, credencial) => chamar('/api/operacao/retiradas', { pedidoId }, credencial ? { Authorization: `Bearer ${credencial}` } : {}),
  };
}

test('CT01 WEB confirma pedido e baixa estoque', async (t) => {
  const api = await preparar(t);
  const antes = await api.estoque();
  const pedido = await api.pedir();
  assert.equal(pedido.http, 201);
  assert.equal(pedido.corpo.status, 'CONFIRMADO');
  assert.equal(pedido.corpo.total, 1250);
  assert.match(pedido.corpo.codigoRetirada, /^[A-F0-9]{16}$/);
  const depois = await api.estoque();
  assert.equal(depois, antes - 1);
  t.diagnostic(`HTTP ${pedido.http}; ${pedido.corpo.status}; total em centavos ${pedido.corpo.total}; estoque ${antes} para ${depois}.`);
});

test('CT02 APP compra dois itens de Olinda', async (t) => {
  const api = await preparar(t);
  const pedido = await api.pedir({ canal: 'APP', unidade: 'OLI', produto: 'TAP', quantidade: 2 });
  assert.equal(pedido.http, 201);
  assert.equal(pedido.corpo.canal, 'APP');
  assert.equal(pedido.corpo.unidade, 'OLI');
  assert.equal(pedido.corpo.total, 2200);
  const estoque = await api.estoque('OLI', 'TAP');
  assert.equal(estoque, 1);
  assert.equal(await api.estoque('REC', 'TAP'), 2);
  t.diagnostic(`HTTP ${pedido.http}; APP/OLI; total em centavos ${pedido.corpo.total}; estoque Olinda ${estoque}, Recife 2.`);
});

test('CT03 TOTEM confirma e emite código de retirada', async (t) => {
  const api = await preparar(t);
  const pedido = await api.pedir({ canal: 'TOTEM' });
  assert.equal(pedido.http, 201);
  assert.equal(pedido.corpo.canal, 'TOTEM');
  assert.match(pedido.corpo.codigoRetirada, /^[A-F0-9]{16}$/);
  assert.equal(api.auditoria[0].canal, 'TOTEM');
  t.diagnostic(`HTTP ${pedido.http}; canal ${pedido.corpo.canal}; código de 16 caracteres e evento registrado.`);
});

test('CT04 BALCAO registra pedido e baixa o último bolo', async (t) => {
  const api = await preparar(t);
  const pedido = await api.pedir({ canal: 'BALCAO', produto: 'BOL' });
  assert.equal(pedido.http, 201);
  assert.equal(pedido.corpo.canal, 'BALCAO');
  assert.equal(await api.estoque('REC', 'BOL'), 0);
  t.diagnostic(`HTTP ${pedido.http}; canal ${pedido.corpo.canal}; estoque de bolo em Recife 0.`);
});

test('CT05 PICKUP consulta e confirma retirada na loja correta', async (t) => {
  const api = await preparar(t);
  const { corpo: pedido } = await api.pedir();
  const antes = await api.acompanhar(pedido.codigoRetirada.toLowerCase());
  assert.equal(antes.http, 200);
  assert.deepEqual(antes.corpo, { unidade: 'REC', status: 'CONFIRMADO' });
  const retirada = await api.retirar(pedido.id, 'demo-rec');
  assert.equal(retirada.http, 200);
  const depois = await api.acompanhar(pedido.codigoRetirada);
  assert.deepEqual(depois.corpo, { unidade: 'REC', status: 'RETIRADO' });
  await api.retirar(pedido.id, 'demo-rec');
  assert.equal(api.auditoria.filter(({ evento }) => evento === 'retirada_concluida').length, 1);
  t.diagnostic(`Consulta HTTP ${antes.http}; ${antes.corpo.status} para ${depois.corpo.status}; um único evento de retirada.`);
});

test('CT06 troca de unidade respeita a indisponibilidade local', async (t) => {
  const api = await preparar(t);
  assert.equal(await api.estoque('REC'), 3);
  assert.equal(await api.estoque('OLI'), 0);
  const erro = await api.pedir({ unidade: 'OLI' });
  assert.equal(erro.http, 409);
  assert.equal(erro.corpo.codigo, 'SEM_ESTOQUE');
  assert.match(erro.corpo.mensagem, /Produto indisponível nesta unidade/);
  assert.equal(api.auditoria.length, 0);
  t.diagnostic(`HTTP ${erro.http}; ${erro.corpo.mensagem}; nenhum pagamento solicitado.`);
});

test('CT07 quantidades inválidas retornam mensagem sem reservar item', async (t) => {
  const api = await preparar(t);
  for (const quantidade of [0, -1, 6, 1.5, '2']) {
    const erro = await api.pedir({ quantidade });
    assert.equal(erro.http, 400);
    assert.equal(erro.corpo.codigo, 'PEDIDO_INVALIDO');
    assert.match(erro.corpo.mensagem, /Confira canal, produto, quantidade e pagamento/);
  }
  assert.equal(await api.estoque(), 3);
  t.diagnostic('HTTP 400 em 5 entradas inválidas; estoque permaneceu em 3.');
});

test('CT08 dois canais concorrem pela última unidade', async (t) => {
  const api = await preparar(t);
  const pedidos = await Promise.all([
    api.pedir({ produto: 'BOL', canal: 'TOTEM' }, 'teste-concorrente-1'),
    api.pedir({ produto: 'BOL', canal: 'APP' }, 'teste-concorrente-2'),
  ]);
  assert.deepEqual(pedidos.map(({ http }) => http).sort(), [201, 409]);
  assert.equal(pedidos.find(({ http }) => http === 409).corpo.codigo, 'SEM_ESTOQUE');
  assert.equal(await api.estoque('REC', 'BOL'), 0);
  assert.equal(await api.estoque('OLI', 'BOL'), 2);
  assert.equal(api.auditoria.length, 1);
  t.diagnostic('HTTP 201 e 409; Recife 0; Olinda 2; uma confirmação.');
});

test('CT09 recusa libera a reserva uma única vez', async (t) => {
  const api = await preparar(t);
  const primeiro = await api.pedir({ simulacao: 'RECUSAR' });
  const segundo = await api.pedir({ simulacao: 'RECUSAR' });
  assert.equal(primeiro.http, 422);
  assert.equal(segundo.http, 422);
  assert.equal(primeiro.corpo.id, segundo.corpo.id);
  assert.match(primeiro.corpo.mensagem, /Pagamento simulado recusado/);
  assert.equal(await api.estoque(), 3);
  assert.deepEqual(api.auditoria, [{ evento: 'pagamento_simulado', requestId: primeiro.requestId,
    pedidoId: primeiro.corpo.id, unidade: 'REC', canal: 'WEB', status: 'RECUSADO' }]);
  t.diagnostic('HTTP 422 em ambos os envios; mesmo ID; estoque voltou a 3; um evento de recusa.');
});

test('CT10 demora e reenvio recuperam o mesmo pedido', async (t) => {
  const api = await preparar(t);
  const pendente = await api.pedir({ simulacao: 'TIMEOUT' });
  assert.equal(pendente.http, 202);
  assert.equal(pendente.corpo.status, 'PENDENTE_PAGAMENTO');
  assert.equal(pendente.corpo.codigoRetirada, undefined);
  assert.match(pendente.corpo.mensagem, /Pagamento pendente/);
  assert.equal(await api.estoque(), 2);
  const confirmado = await api.pedir({ simulacao: 'TIMEOUT' });
  const repetido = await api.pedir({ simulacao: 'TIMEOUT' });
  assert.equal(confirmado.http, 200);
  assert.equal(confirmado.corpo.id, pendente.corpo.id);
  assert.equal(confirmado.corpo.status, 'CONFIRMADO');
  assert.match(confirmado.corpo.codigoRetirada, /^[A-F0-9]{16}$/);
  assert.deepEqual(confirmado.corpo, repetido.corpo);
  assert.equal(await api.estoque(), 2);
  assert.deepEqual(api.auditoria, [
    { evento: 'pagamento_simulado', requestId: pendente.requestId, pedidoId: pendente.corpo.id,
      unidade: 'REC', canal: 'WEB', status: 'PENDENTE_PAGAMENTO' },
    { evento: 'pagamento_simulado', requestId: confirmado.requestId, pedidoId: confirmado.corpo.id,
      unidade: 'REC', canal: 'WEB', status: 'CONFIRMADO' },
  ]);
  t.diagnostic('HTTP 202, 200 e 200; mesmo ID; código estável; estoque 2; um evento pendente e um confirmado.');
});

test('CT11 chave reutilizada com outro pedido é rejeitada', async (t) => {
  const api = await preparar(t);
  assert.equal((await api.pedir()).http, 201);
  const erro = await api.pedir({ produto: 'TAP' });
  assert.equal(erro.http, 409);
  assert.equal(erro.corpo.codigo, 'CHAVE_CONFLITANTE');
  assert.match(erro.corpo.mensagem, /chave já corresponde a outro pedido/);
  assert.equal(await api.estoque('REC', 'TAP'), 2);
  t.diagnostic(`HTTP ${erro.http}; ${erro.corpo.mensagem}; estoque da tapioca 2.`);
});

test('CT12 impede retirada sem sessão ou por outra unidade', async (t) => {
  const api = await preparar(t);
  const { corpo: pedido } = await api.pedir();
  const semSessao = await api.retirar(pedido.id);
  const outraUnidade = await api.retirar(pedido.id, 'demo-oli');
  assert.equal(semSessao.http, 401);
  assert.equal(semSessao.corpo.codigo, 'SESSAO_INVALIDA');
  assert.equal(outraUnidade.http, 403);
  assert.equal(outraUnidade.corpo.codigo, 'UNIDADE_NAO_AUTORIZADA');
  assert.equal((await api.acompanhar(pedido.codigoRetirada)).corpo.status, 'CONFIRMADO');
  t.diagnostic('HTTP 401 sem sessão e 403 com credencial de Olinda; estado CONFIRMADO preservado.');
});

test('CT13 código inexistente e retirada com pagamento pendente', async (t) => {
  const api = await preparar(t);
  const codigoInexistente = await api.acompanhar('0000000000000000');
  const { corpo: pendente } = await api.pedir({ simulacao: 'TIMEOUT' });
  const retirada = await api.retirar(pendente.id, 'demo-rec');
  assert.equal(codigoInexistente.http, 404);
  assert.match(codigoInexistente.corpo.mensagem, /Código de retirada não encontrado/);
  assert.equal(retirada.http, 409);
  assert.match(retirada.corpo.mensagem, /depende da confirmação do pagamento/);
  t.diagnostic('HTTP 404 para código inexistente e 409 para retirada antes da confirmação.');
});

test('CT14 valida formato, unidade e chave na fronteira da API', async (t) => {
  const api = await preparar(t);
  const resultados = await Promise.all([
    api.chamar('/api/pedidos', '{'), api.pedir({ unidade: 'NAO_EXISTE' }), api.pedir({}, 'x'),
    api.chamar('/api/pedidos', 'x'.repeat(8193)), api.chamar('/api/inexistente'),
  ]);
  assert.deepEqual(resultados.map(({ http }) => http), [400, 400, 400, 413, 404]);
  assert.deepEqual(resultados.map(({ corpo }) => corpo.codigo),
    ['JSON_INVALIDO', 'UNIDADE_INVALIDA', 'CHAVE_INVALIDA', 'ENTRADA_GRANDE', 'ROTA_INEXISTENTE']);
  assert.equal(await api.estoque(), 3);
  assert.equal(api.auditoria.length, 0);
  t.diagnostic('HTTP 400/400/400/413/404; códigos específicos e nenhum efeito no pedido.');
});

test('CT15 correlaciona o resultado do pagamento sem expor dados extras', async (t) => {
  const api = await preparar(t);
  const pedido = await api.pedir();
  assert.equal(api.auditoria.length, 1);
  assert.deepEqual(api.auditoria[0], { evento: 'pagamento_simulado', requestId: pedido.requestId,
    pedidoId: pedido.corpo.id, unidade: 'REC', canal: 'WEB', status: 'CONFIRMADO' });
  assert.ok(!JSON.stringify(api.auditoria[0]).includes(pedido.corpo.codigoRetirada));
  t.diagnostic(JSON.stringify(api.auditoria[0]));
});

test('CT16 totem e balcão também respeitam a loja vinculada na API', async (t) => {
  const api = await preparar(t);
  for (const canal of ['TOTEM', 'BALCAO']) {
    const erro = await api.pedir({ canal, unidade: 'OLI', produto: 'TAP' });
    assert.equal(erro.http, 403);
    assert.equal(erro.corpo.codigo, 'CANAL_DE_OUTRA_UNIDADE');
    assert.match(erro.corpo.mensagem, /pertence a Recife Centro/);
  }
  assert.equal(await api.estoque('OLI', 'TAP'), 3);
  assert.equal(api.auditoria.length, 0);
  t.diagnostic('HTTP 403 nos dois canais; estoque de Olinda preservado; nenhuma chamada ao gateway.');
});

test('UT01 compra isolada calcula total e atualiza apenas o estoque associado', () => {
  const pedidos = criarPedidos();
  const { dados } = pedidos.criar({ ...padrao, quantidade: 3 }, 'unitario-chave-1', 'unitario-01');
  assert.equal(dados.total, 3750);
  assert.equal(pedidos.cardapio('REC').find(({ id }) => id === 'CUS').disponivel, 0);
  assert.equal(pedidos.cardapio('OLI').find(({ id }) => id === 'TAP').disponivel, 3);
});
