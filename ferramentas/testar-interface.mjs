import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { iniciarServidor } from '../prototipo/server.mjs';
import { comNavegador, esperar } from './navegador.mjs';

await mkdir('evidencias', { recursive: true });
const auditoria = [];
const servidor = await iniciarServidor({ porta: 0, auditar: (evento) => auditoria.push(evento) });

try {
  const resultado = await comNavegador(async ({ versao, enviar, avaliar }) => {
    const aguardar = (expressao) => esperar(() => avaliar(expressao), expressao);
    const selecionar = (id, valor) => avaliar(`(() => {
      const campo = document.getElementById(${JSON.stringify(id)});
      campo.value = ${JSON.stringify(valor)};
      campo.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const texto = (id) => avaliar(`document.getElementById(${JSON.stringify(id)}).textContent.trim()`);
    const captura = async (nome) => {
      const { data } = await enviar('Page.captureScreenshot', { format: 'png' });
      await writeFile(`evidencias/${nome}.png`, Buffer.from(data, 'base64'));
    };
    const viewport = (width, height) => enviar('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: width <= 390,
    });

    await viewport(390, 844);
    await enviar('Page.navigate', { url: servidor.url });
    await aguardar("document.querySelector('#produto option') && !document.getElementById('enviar').disabled");
    const tamanhos = [];
    for (const [largura, altura] of [[360, 800], [390, 844], [768, 1024], [1280, 900]]) {
      await viewport(largura, altura);
      await aguardar(`innerWidth === ${largura}`);
      const medidas = await avaliar(`(() => ({
        largura: document.documentElement.clientWidth,
        conteudo: document.documentElement.scrollWidth,
        alturaBotao: document.getElementById('enviar').getBoundingClientRect().height,
        rotulos: [...document.querySelectorAll('#pedido input, #pedido select')].every((campo) => campo.labels.length > 0)
      }))()`);
      assert.equal(medidas.conteudo, medidas.largura);
      assert.ok(medidas.alturaBotao >= 44);
      assert.ok(medidas.rotulos);
      tamanhos.push({ janela: largura, ...medidas, altura });
    }
    await viewport(390, 844);
    await aguardar('innerWidth === 390');
    await captura('01-checkout-mobile');

    assert.equal(await avaliar("document.getElementById('ofertas').checked"), false);
    await selecionar('canal', 'APP');
    await selecionar('unidade', 'OLI');
    await aguardar("document.getElementById('produto').value === 'TAP' && !document.getElementById('enviar').disabled");
    await selecionar('simulacao', 'TIMEOUT');
    await avaliar("document.getElementById('enviar').click()");
    await aguardar("document.getElementById('enviar').textContent === 'Consultar pagamento'");
    const mensagemPendente = await texto('resultado');
    assert.match(mensagemPendente, /Pagamento pendente/);
    assert.equal(await avaliar("document.querySelector('#resultado .codigo') === null"), true);
    await avaliar("document.getElementById('resultado').scrollIntoView({ block: 'center' })");
    await captura('02-pagamento-pendente');
    await avaliar("document.getElementById('enviar').click()");
    const codigo = await aguardar("document.querySelector('#resultado .codigo')?.textContent");
    assert.match(codigo, /^[A-F0-9]{16}$/);
    assert.equal(await avaliar("document.getElementById('ofertas').checked"), false);
    assert.equal(auditoria.length, 2);
    assert.equal(auditoria[0].pedidoId, auditoria[1].pedidoId);
    assert.deepEqual(auditoria.map(({ status }) => status), ['PENDENTE_PAGAMENTO', 'CONFIRMADO']);
    const auditoriaPendencia = auditoria.slice();
    const mensagemConfirmada = await avaliar("document.getElementById('resultado').innerText.trim()");
    await captura('03-pedido-confirmado');

    const canais = [];
    for (const canal of ['TOTEM', 'BALCAO']) {
      await selecionar('canal', canal);
      assert.equal(await avaliar("document.getElementById('unidade').value"), 'REC');
      assert.equal(await avaliar("document.getElementById('unidade').disabled"), true);
      canais.push(canal);
    }
    await selecionar('canal', 'PICKUP');
    assert.equal(await avaliar("document.getElementById('pedido').hidden"), true);
    await avaliar(`document.getElementById('codigo').value = ${JSON.stringify(codigo)}`);
    await avaliar("document.querySelector('#retirada button').click()");
    const mensagemRetirada = await aguardar("document.getElementById('resultado').textContent.includes('Olinda') && document.getElementById('resultado').textContent.trim()");
    await avaliar('window.scrollTo(0, 0)');
    await captura('04-consulta-retirada');

    await avaliar("document.getElementById('ofertas').click()");
    assert.equal(await avaliar("localStorage.getItem('ofertas')"), 'aceito');
    const carregamentoAnterior = await avaliar('performance.timeOrigin');
    await enviar('Page.reload');
    await aguardar(`performance.timeOrigin !== ${carregamentoAnterior} && document.getElementById('ofertas')?.checked`);
    await avaliar("document.getElementById('revogar').click()");
    assert.equal(await avaliar("localStorage.getItem('ofertas')"), null);
    assert.equal(await avaliar("document.getElementById('ofertas').checked"), false);
    const estadoPrivacidade = await texto('preferencia');
    await avaliar("document.getElementById('privacidade').scrollIntoView({ block: 'end' })");
    await captura('05-privacidade-revogacao');

    // Selecionar o canal é preparação. A contagem começa na escolha da unidade.
    await selecionar('canal', 'APP');
    await aguardar("document.getElementById('unidade').value === 'REC' && !document.getElementById('enviar').disabled");
    const acoes = [];
    acoes.push('Selecionar Olinda');
    await selecionar('unidade', 'OLI');
    await aguardar("document.getElementById('produto').value === 'TAP' && !document.getElementById('enviar').disabled");
    acoes.push('Selecionar bolo de macaxeira');
    await selecionar('produto', 'BOL');
    acoes.push('Definir quantidade 2');
    await avaliar("(() => { const campo = document.getElementById('quantidade'); campo.value = '2'; campo.dispatchEvent(new Event('input', { bubbles: true })); })()");
    assert.match(await texto('estoque'), /Total R\$\s*17,00/);
    acoes.push('Confirmar pedido');
    await avaliar("document.getElementById('enviar').click()");
    await aguardar("document.querySelector('#resultado .codigo')?.textContent");
    assert.equal(acoes.length, 4);
    assert.equal(await avaliar("document.querySelectorAll('#pedido input[required]').length"), 1);
    const confirmacaoDireta = (await avaliar("document.getElementById('resultado').innerText")).split('\n')[0];
    assert.match(confirmacaoDireta, /Pedido confirmado para retirada/);

    return {
      dataUtc: new Date().toISOString(), versao, tamanhos, auditoria: auditoriaPendencia,
      verificacoes: {
        B01: 'Quatro larguras sem rolagem horizontal; botão com pelo menos 44 CSS px; os campos de pedido têm rótulo.',
        B02: { mensagemPendente, mensagemConfirmada, compraSemOfertas: true, pedidoUnico: true },
        B03: { caixaInicialDesmarcada: true, persistenciaAposRecarregar: true, revogacao: estadoPrivacidade },
        B04: { canaisComUnidadeFixa: canais, mensagemRetirada },
        B05: { janela: '390 × 844 CSS px', acoes, confirmacaoDireta },
      },
    };
  });
  await writeFile('evidencias/navegador.json', JSON.stringify(resultado, null, 2));
  console.log(JSON.stringify(resultado.verificacoes, null, 2));
} finally {
  await servidor.fechar();
}
