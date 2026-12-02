import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as pausa } from 'node:timers/promises';

export async function esperar(verificar, descricao, limiteMs = 10_000) {
  const inicio = performance.now();
  do {
    const valor = await verificar();
    if (valor) return valor;
    await pausa(75);
  } while (performance.now() - inicio < limiteMs);
  throw new Error(`Tempo esgotado: ${descricao}`);
}

async function conectar(url) {
  const socket = new WebSocket(url);
  await once(socket, 'open');
  let id = 0;
  const pendentes = new Map();
  socket.addEventListener('message', ({ data }) => {
    const mensagem = JSON.parse(data);
    const chamada = pendentes.get(mensagem.id);
    if (!chamada) return;
    pendentes.delete(mensagem.id);
    if (mensagem.error) chamada.reject(new Error(mensagem.error.message));
    else chamada.resolve(mensagem.result);
  });
  socket.addEventListener('close', () => {
    for (const { reject } of pendentes.values()) reject(new Error('Navegador desconectado.'));
    pendentes.clear();
  });
  return {
    enviar(method, params = {}) {
      id += 1;
      const atual = id;
      return new Promise((resolve, reject) => {
        pendentes.set(atual, { resolve, reject });
        socket.send(JSON.stringify({ id: atual, method, params }));
      });
    },
    fechar: () => socket.close(),
  };
}

export async function comNavegador(usar) {
  const edge = process.env.PROJETO_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const raiz = await realpath(resolve('evidencias'));
  const perfil = await mkdtemp(join(raiz, '.edge-'));
  const processo = spawn(edge, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${perfil}`, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  let falha;
  processo.once('error', (erro) => { falha = erro; });
  const saiu = new Promise((resolve) => processo.once('close', resolve));
  let pagina;
  let navegador;

  try {
    const ativo = await esperar(async () => {
      if (falha) throw falha;
      return readFile(join(perfil, 'DevToolsActivePort'), 'utf8').catch(() => null);
    }, 'inicialização do Edge');
    const [porta, caminho] = ativo.trim().split(/\r?\n/);
    const base = `127.0.0.1:${porta}`;
    navegador = await conectar(`ws://${base}${caminho}`);
    const versao = await navegador.enviar('Browser.getVersion');
    const paginas = await (await fetch(`http://${base}/json/list`)).json();
    const principal = paginas.find(({ type }) => type === 'page');
    if (!principal) throw new Error('O Edge não disponibilizou uma página para validação.');
    pagina = await conectar(principal.webSocketDebuggerUrl);
    await pagina.enviar('Page.enable');
    const avaliar = async (expression) => {
      const retorno = await pagina.enviar('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (retorno.exceptionDetails) throw new Error(retorno.exceptionDetails.exception?.description || retorno.exceptionDetails.text);
      return retorno.result.value;
    };
    return await usar({ versao: versao.product, enviar: pagina.enviar, avaliar });
  } finally {
    pagina?.fechar();
    if (navegador) {
      await Promise.race([navegador.enviar('Browser.close').catch(() => {}), pausa(1000)]);
      navegador.fechar();
    }
    await Promise.race([saiu, pausa(2500)]);
    if (processo.exitCode === null && processo.signalCode === null) processo.kill();
    if (dirname(await realpath(perfil)) === raiz) {
      await rm(perfil, { recursive: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}
