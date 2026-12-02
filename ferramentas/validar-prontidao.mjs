import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { iniciarServidor } from '../prototipo/server.mjs';

const ciclos = [];
let porta = 0;
for (let ciclo = 1; ciclo <= 3; ciclo += 1) {
  const inicio = performance.now();
  const servidor = await iniciarServidor({ porta });
  try {
    porta = Number(new URL(servidor.url).port);
    const sinal = AbortSignal.timeout(2000);
    const menu = await fetch(servidor.url + '/api/cardapio?unidade=REC', { signal: sinal });
    const cardapio = await menu.json();
    assert.equal(menu.status, 200);
    assert.equal(cardapio.itens.find(({ id }) => id === 'CUS').disponivel, 3);
    const pedido = await fetch(servidor.url + '/api/pedidos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `prontidao-${ciclo}` },
      body: JSON.stringify({ unidade: 'REC', canal: 'WEB', produto: 'CUS', quantidade: 1, simulacao: 'APROVAR' }),
      signal: sinal,
    });
    const confirmado = await pedido.json();
    assert.equal(pedido.status, 201);
    assert.equal(confirmado.status, 'CONFIRMADO');
    const tempoMs = Number((performance.now() - inicio).toFixed(2));
    assert.ok(tempoMs <= 2000);
    ciclos.push({ ciclo, cardapio: menu.status, pedido: pedido.status, tempoMs });
  } finally {
    await servidor.fechar();
  }
  await assert.rejects(fetch(servidor.url + '/api/cardapio?unidade=REC', {
    signal: AbortSignal.timeout(1000),
  }), { name: 'TypeError' });
}

await mkdir('evidencias', { recursive: true });
const dados = { dataUtc: new Date().toISOString(), ciclos, indisponibilidadeObservadaEntreCiclos: true };
await writeFile('evidencias/prontidao.json', JSON.stringify(dados, null, 2));
console.table(ciclos);
