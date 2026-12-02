import { mkdir, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { iniciarServidor } from '../prototipo/server.mjs';

await mkdir('evidencias', { recursive: true });
const servidor = await iniciarServidor({ porta: 0 });

function arredondar(valor) { return Number(valor.toFixed(2)); }

async function etapa(usuarios, repeticoes, nome) {
  const tempos = [];
  const contagens = {};
  const inicio = performance.now();
  let inesperadas = 0;
  await Promise.all(Array.from({ length: usuarios }, async (_, usuario) => {
    for (let i = 0; i < repeticoes; i += 1) {
      const compra = (i + usuario) % 5 === 0;
      const marca = performance.now();
      let status = 'erro de transporte';
      try {
        const url = compra ? '/api/pedidos' : `/api/cardapio?unidade=${usuario % 2 ? 'OLI' : 'REC'}`;
        const opcoes = compra ? {
          method: 'POST',
          headers: { 'Idempotency-Key': `carga-${nome}-${usuario}-${i}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ unidade: 'REC', canal: 'WEB', produto: 'TAP', quantidade: 1, simulacao: 'RECUSAR' }),
        } : {};
        const resposta = await fetch(servidor.url + url, { ...opcoes, signal: AbortSignal.timeout(10_000) });
        status = resposta.status;
        await resposta.text();
      } catch {
        status = 'erro de transporte';
      }
      if (status !== (compra ? 422 : 200)) inesperadas += 1;
      contagens[status] = (contagens[status] || 0) + 1;
      tempos.push(performance.now() - marca);
    }
  }));
  const segundos = (performance.now() - inicio) / 1000;
  tempos.sort((a, b) => a - b);
  return { nome, usuarios, repeticoes, total: tempos.length, contagens, inesperadas,
    mediaMs: arredondar(tempos.reduce((soma, tempo) => soma + tempo, 0) / tempos.length),
    p95Ms: arredondar(tempos[Math.ceil(tempos.length * 0.95) - 1]),
    maxMs: arredondar(tempos.at(-1)), reqPorSegundo: arredondar(tempos.length / segundos) };
}

try {
  await etapa(5, 10, 'aquecimento');
  const etapas = [];
  for (const usuarios of [50, 100, 200]) {
    etapas.push(await etapa(usuarios, 10, `v${usuarios}`));
  }
  const relatorio = { dataUtc: new Date().toISOString(), ambiente: `Windows ${release()}, Node ${process.version}, loopback`, etapas };
  await writeFile('evidencias/carga.json', JSON.stringify(relatorio, null, 2));
  console.table(etapas.map(({ contagens, ...etapa }) => ({ ...etapa, http200: contagens[200], http422: contagens[422] })));
  if (etapas[0].inesperadas || etapas[0].p95Ms > 2000) process.exitCode = 1;
} finally {
  await servidor.fechar();
}
