import { randomBytes, randomUUID } from 'node:crypto';

export const unidades = { REC: 'Recife Centro', OLI: 'Olinda' };
export const canais = ['APP', 'TOTEM', 'BALCAO', 'WEB'];
const produtos = {
  CUS: { nome: 'Cuscuz com queijo', preco: 1250 },
  TAP: { nome: 'Tapioca de coco', preco: 1100 },
  BOL: { nome: 'Bolo de macaxeira', preco: 850 },
};

export class ErroPedido extends Error {
  constructor(status, codigo, mensagem) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
  }
}

export function criarPedidos({ auditar = () => {} } = {}) {
  const estoque = { REC: { CUS: 3, TAP: 2, BOL: 1 }, OLI: { CUS: 0, TAP: 3, BOL: 2 } };
  const porChave = new Map();
  const porId = new Map();
  const porRetirada = new Map();

  function validarUnidade(unidade) {
    if (typeof unidade !== 'string' || !Object.hasOwn(estoque, unidade)) {
      throw new ErroPedido(400, 'UNIDADE_INVALIDA', 'Selecione uma unidade válida.');
    }
  }

  function cardapio(unidade) {
    validarUnidade(unidade);
    return Object.entries(estoque[unidade]).map(([id, disponivel]) => ({
      id, ...produtos[id], disponivel,
    }));
  }

  function pagamento(pedido, requestId) {
    pedido.tentativas += 1;
    const primeiroTimeout = pedido.simulacao === 'TIMEOUT' && pedido.tentativas === 1;

    if (primeiroTimeout) {
      pedido.status = 'PENDENTE_PAGAMENTO';
    } else if (pedido.simulacao === 'RECUSAR') {
      pedido.status = 'RECUSADO';
      estoque[pedido.unidade][pedido.produto] += pedido.quantidade;
    } else {
      pedido.status = 'CONFIRMADO';
      pedido.codigoRetirada = randomBytes(8).toString('hex').toUpperCase();
      porRetirada.set(pedido.codigoRetirada, pedido);
    }

    auditar({ evento: 'pagamento_simulado', requestId, pedidoId: pedido.id,
      unidade: pedido.unidade, canal: pedido.canal, status: pedido.status });
  }

  function resposta(pedido, novo = false) {
    const { id, unidade, canal, status, total, codigoRetirada } = pedido;
    const dados = { id, unidade, canal, status, total };
    if (status === 'RECUSADO') return { status: 422, dados: { ...dados,
      mensagem: 'Pagamento simulado recusado. O estoque foi liberado.' } };
    if (status === 'PENDENTE_PAGAMENTO') return { status: 202, dados: { ...dados,
      mensagem: 'Pagamento pendente. Consulte novamente este mesmo pedido.' } };
    return { status: novo ? 201 : 200, dados: { ...dados, codigoRetirada,
      mensagem: status === 'RETIRADO' ? 'Pedido retirado.' : 'Pedido confirmado para retirada.' } };
  }

  function criar(entrada, chave, requestId) {
    const { unidade, canal, produto, quantidade, simulacao } = entrada;
    if (typeof chave !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(chave)) {
      throw new ErroPedido(400, 'CHAVE_INVALIDA', 'Informe uma chave válida para o pedido.');
    }
    validarUnidade(unidade);
    if (!canais.includes(canal) || typeof produto !== 'string' || !Object.hasOwn(produtos, produto)
        || !Number.isInteger(quantidade) || quantidade < 1 || quantidade > 5
        || !['APROVAR', 'RECUSAR', 'TIMEOUT'].includes(simulacao)) {
      throw new ErroPedido(400, 'PEDIDO_INVALIDO', 'Confira canal, produto, quantidade e pagamento.');
    }
    if (['TOTEM', 'BALCAO'].includes(canal) && unidade !== 'REC') {
      throw new ErroPedido(403, 'CANAL_DE_OUTRA_UNIDADE', 'Este canal de atendimento pertence a Recife Centro.');
    }

    const dadosDaChave = JSON.stringify([unidade, canal, produto, quantidade, simulacao]);
    const anterior = porChave.get(chave);
    if (anterior) {
      if (anterior.dadosDaChave !== dadosDaChave) {
        throw new ErroPedido(409, 'CHAVE_CONFLITANTE', 'Esta chave já corresponde a outro pedido.');
      }
      if (anterior.status === 'PENDENTE_PAGAMENTO') pagamento(anterior, requestId);
      return resposta(anterior);
    }

    if (estoque[unidade][produto] < quantidade) {
      throw new ErroPedido(409, 'SEM_ESTOQUE', 'Produto indisponível nesta unidade para a quantidade solicitada.');
    }

    // A reserva e a atualização do pedido são síncronas no processo único do protótipo.
    estoque[unidade][produto] -= quantidade;
    const pedido = { id: randomUUID(), unidade, canal, produto, quantidade, simulacao,
      total: produtos[produto].preco * quantidade, dadosDaChave, tentativas: 0 };
    porChave.set(chave, pedido);
    porId.set(pedido.id, pedido);
    pagamento(pedido, requestId);
    return resposta(pedido, true);
  }

  function consultar(codigo) {
    const pedido = typeof codigo === 'string' && porRetirada.get(codigo.trim().toUpperCase());
    if (!pedido) throw new ErroPedido(404, 'RETIRADA_NAO_ENCONTRADA', 'Código de retirada não encontrado.');
    const { unidade, status } = pedido;
    return { unidade, status };
  }

  function concluir(id, unidade, requestId) {
    const pedido = porId.get(id);
    if (!pedido) throw new ErroPedido(404, 'PEDIDO_NAO_ENCONTRADO', 'Pedido não encontrado.');
    if (pedido.unidade !== unidade) {
      throw new ErroPedido(403, 'UNIDADE_NAO_AUTORIZADA', 'Sua sessão não tem acesso a esta unidade.');
    }
    if (pedido.status === 'RETIRADO') return { status: pedido.status };
    if (pedido.status !== 'CONFIRMADO') {
      throw new ErroPedido(409, 'RETIRADA_INDISPONIVEL', 'A retirada depende da confirmação do pagamento.');
    }
    pedido.status = 'RETIRADO';
    auditar({ evento: 'retirada_concluida', requestId, pedidoId: pedido.id,
      unidade, canal: pedido.canal, status: pedido.status });
    return { status: pedido.status };
  }

  return { cardapio, criar, consultar, concluir };
}
