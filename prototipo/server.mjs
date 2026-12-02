import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { criarPedidos, ErroPedido, unidades } from './pedidos.mjs';

const arquivos = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/estilo.css': ['estilo.css', 'text/css; charset=utf-8'],
  '/app.mjs': ['app.mjs', 'text/javascript; charset=utf-8'],
};
const sessoes = new Map([['Bearer demo-rec', 'REC'], ['Bearer demo-oli', 'OLI']]);

async function lerJson(req) {
  const partes = [];
  let tamanho = 0;
  for await (const parte of req) {
    tamanho += parte.length;
    if (tamanho <= 8192) partes.push(parte);
  }
  if (tamanho > 8192) throw new ErroPedido(413, 'ENTRADA_GRANDE', 'Reduza o tamanho da solicitação.');

  try {
    const objeto = JSON.parse(Buffer.concat(partes).toString());
    if (objeto && typeof objeto === 'object' && !Array.isArray(objeto)) return objeto;
  } catch {
    // O cliente recebe a mesma mensagem para JSON malformado e formato incompatível.
  }
  throw new ErroPedido(400, 'JSON_INVALIDO', 'Envie um objeto JSON válido.');
}

function responder(res, status, dados) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(dados));
}

export async function iniciarServidor({ porta = 3000, auditar } = {}) {
  const pedidos = criarPedidos({ auditar });
  const servidor = createServer(async (req, res) => {
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'");

    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const rota = `${req.method} ${url.pathname}`;
      if (req.method === 'GET' && Object.hasOwn(arquivos, url.pathname)) {
        const [nome, tipo] = arquivos[url.pathname];
        const dados = await readFile(new URL(nome, import.meta.url));
        res.writeHead(200, { 'Content-Type': tipo });
        return res.end(dados);
      }

      switch (rota) {
        case 'GET /api/cardapio': {
          const unidade = url.searchParams.get('unidade');
          const itens = pedidos.cardapio(unidade);
          return responder(res, 200, { unidade, nome: unidades[unidade], itens });
        }
        case 'POST /api/pedidos': {
          const resultado = pedidos.criar(await lerJson(req), req.headers['idempotency-key'], requestId);
          return responder(res, resultado.status, resultado.dados);
        }
        case 'POST /api/retiradas': {
          const { codigo } = await lerJson(req);
          return responder(res, 200, pedidos.consultar(codigo));
        }
        case 'POST /api/operacao/retiradas': {
          const unidade = sessoes.get(req.headers.authorization);
          if (!unidade) throw new ErroPedido(401, 'SESSAO_INVALIDA', 'Sessão fictícia de atendimento necessária.');
          const { pedidoId } = await lerJson(req);
          return responder(res, 200, pedidos.concluir(pedidoId, unidade, requestId));
        }
        default:
          return responder(res, 404, { codigo: 'ROTA_INEXISTENTE', mensagem: 'Recurso não encontrado.' });
      }
    } catch (erro) {
      if (erro instanceof ErroPedido) {
        return responder(res, erro.status, { codigo: erro.codigo, mensagem: erro.message });
      }
      return responder(res, 500, { codigo: 'ERRO_INTERNO', mensagem: 'Não foi possível concluir a operação.' });
    }
  });

  await new Promise((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(porta, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${servidor.address().port}`,
    fechar: () => new Promise((resolve) => servidor.close(resolve)),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { url } = await iniciarServidor({ auditar: (evento) => console.log(JSON.stringify(evento)) });
  console.log(`Protótipo disponível em ${url}`);
}
